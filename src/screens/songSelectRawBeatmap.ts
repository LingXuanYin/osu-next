// 43i：给「跟随 mods 的星级」按需取原始谱面。
//
// 这是本票最贵的一步（一次 IndexedDB 读 + 解压一个 `.osu` + 解析），所以它单独成模块、自带两条
// 保命的性质：
//   1. **同一份难度的在途读取只发一次**——同一个谱面集下多个难度共用同一份归档字节，列表里同时
//      十几行、楔形也在读同一个难度时，不重复读 IndexedDB、不重复解压；
//   2. **结果在本次会话内常驻**（`Map`）——`loadOszDifficulty` 刻意不 memoize（`osz.ts` 的文档），
//      但选歌页的同一难度会被反复读取（切回来、切 mods 再切回来），这里缓存这一层；
//   3. **但"常驻"不等于"永不回收"**（DEBTS D162）：集合被删除、或被重导入替换时，它的内容身份不可能
//      再被读取（`SongSelect.svelte` 里那条内容身份已经没有行指向它），缓存必须按身份丢弃，否则旧对象
//      一直留到会话结束。`forget` 因此是这套缓存的生命周期出口，删除与替换两条路径都接上了它。
//
// 与 43d 的 `SongSelect.svelte` 里那个「选中难度详情」的读取并**不冲突、也不共用**：那个读的是
// "详情面板要显示的统计"，生命周期跟着选中项；这里读的是"算星级要的原始谱面"，生命周期跟着跟随者。
// 两者可能对同一难度各读一次——代价可接受（同一次事件循环里的两次 IndexedDB 读会被 IDB 层合并），
// 强行合并会把两块生命周期的所有权搅在一起。

import type { Beatmap } from '../beatmap/types.ts'
import { loadOszDifficulty } from '../beatmap/osz.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSet } from '../storage/library.ts'

export interface RawBeatmapLoaderOptions {
  readonly store: KvStore<StoredBeatmapSet>
  /** 让出主线程——解析一个难度可能占几百毫秒，见 `osz.ts` 的 `LOAD_OSZ_CHUNK_BYTES` 文档。 */
  readonly yieldToEventLoop?: () => Promise<void>
}

const DEFAULT_YIELD = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

export class RawBeatmapLoader {
  private readonly store: KvStore<StoredBeatmapSet>
  private readonly yield: () => Promise<void>
  /** 已解析的难度——键与跟随器的缓存键同构（内容身份 + 难度文件名）。 */
  private readonly resolved = new Map<string, Beatmap>()
  /** 在途读取——同一键的并发请求共用同一个 promise。 */
  private readonly inFlight = new Map<string, Promise<Beatmap | null>>()
  /**
   * 每个内容身份的「代次」（D162）：`forget` 把它 +1。读取在**开始时**记下代次，解析完工**落缓存前**再比一次——
   * 期间被 `forget` 过就不写回。
   *
   * 为什么必须有它：`get` 里有一段 `await`（IndexedDB 读 + 让出主线程 + 解压解析，几百毫秒），
   * 而删除集合 / 导入替换正是可能发生在这段时间里的事。没有代次时，`forget` 会在解析完成的
   * 那次 `resolved.set` 上被**静默撤销**，旧身份的解析结果继续留在缓存里到会话结束——正是 D162 要消掉的那半个泄漏。
   * 代次**按内容身份**记（不是全局一个数字）：别的身份的读取不该被这次 forget 影响。
   */
  private readonly generation = new Map<string, number>()

  /** 诊断：真正发起过的读取次数（性能与覆盖用）。 */
  readonly loads = { value: 0 }

  constructor(options: RawBeatmapLoaderOptions) {
    this.store = options.store
    this.yield = options.yieldToEventLoop ?? DEFAULT_YIELD
  }

  /**
   * 取一个难度的原始谱面。`setId` 是存储层的归档主键，`contentHash` 是"重新导入就会变"的内容身份
   * （缓存键用它，官方的 `DifficultyCacheLookup` 用 `BeatmapInfo` 的身份，等价）。
   * 归档缺失或难度不在归档里时返回 `null`——调用方按"近似值保留"处理，不抛错。
   */
  async get(setId: string, contentHash: string, difficultyFilename: string): Promise<Beatmap | null> {
    const key = `${contentHash}|${difficultyFilename}`
    const cached = this.resolved.get(key)
    if (cached !== undefined) return cached
    const existing = this.inFlight.get(key)
    if (existing) return existing

    const startedGeneration = this.generationOf(contentHash)
    const promise = (async (): Promise<Beatmap | null> => {
      this.loads.value += 1
      const raw = await this.store.get(setId)
      if (!raw) return null
      await this.yield()
      const beatmap = await loadOszDifficulty(raw.data, difficultyFilename)
      // D162：读取期间这个身份被 `forget` 过（集合已删除 / 已被替换）⇒ 调用方照常拿到解析结果，但不再落缓存。
      if (beatmap && this.generationOf(contentHash) === startedGeneration) this.resolved.set(key, beatmap)
      return beatmap
    })().finally(() => {
      // 只摘自己：`forget` 已经把旧的在途读取摘掉，之后同一个键可能已经有了新的在途读取，别连它一起删。
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key)
    })

    this.inFlight.set(key, promise)
    return promise
  }

  /**
   * 集合被删除、或被导入替换之后，丢弃它的解析缓存——内容身份没人再用，旧对象不该留到会话结束（D162）。
   * 三件事缺一不可：① 丢已解析的条目；② 摘掉在途读取（之后再来同一个键要重新读，不能并进一个注定不落缓存的旧读取）；
   * ③ 代次 +1，让**已经在飞**的读取完工时不再写回（见 `generation`）。
   */
  forget(contentHash: string): void {
    this.generation.set(contentHash, this.generationOf(contentHash) + 1)
    const prefix = `${contentHash}|`
    for (const key of [...this.resolved.keys()]) {
      if (key.startsWith(prefix)) this.resolved.delete(key)
    }
    for (const key of [...this.inFlight.keys()]) {
      if (key.startsWith(prefix)) this.inFlight.delete(key)
    }
  }

  /** 诊断（只读，不暴露谱面内容）：某个内容身份下目前缓存了几个难度。端到端用它证明 `forget` 真的被接上了。 */
  cachedCount(contentHash: string): number {
    const prefix = `${contentHash}|`
    let count = 0
    for (const key of this.resolved.keys()) if (key.startsWith(prefix)) count += 1
    return count
  }

  /** 诊断（只读）：缓存里出现过的内容身份（去重）。内容身份是 `computeSetContentHash` 的摘要，不是内容。 */
  cachedContentHashes(): string[] {
    const hashes = new Set<string>()
    for (const key of this.resolved.keys()) hashes.add(key.slice(0, key.indexOf('|')))
    return [...hashes]
  }

  private generationOf(contentHash: string): number {
    return this.generation.get(contentHash) ?? 0
  }
}
