// 43i：给「跟随 mods 的星级」按需取原始谱面。
//
// 这是本票最贵的一步（一次 IndexedDB 读 + 解压一个 `.osu` + 解析），所以它单独成模块、自带两条
// 保命的性质：
//   1. **同一份难度的在途读取只发一次**——同一个谱面集下多个难度共用同一份归档字节，列表里同时
//      十几行、楔形也在读同一个难度时，不重复读 IndexedDB、不重复解压；
//   2. **结果在本次会话内常驻**（`Map`）——`loadOszDifficulty` 刻意不 memoize（`osz.ts` 的文档），
//      但选歌页的同一难度会被反复读取（切回来、切 mods 再切回来），这里缓存这一层。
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

    const promise = (async (): Promise<Beatmap | null> => {
      this.loads.value += 1
      const raw = await this.store.get(setId)
      if (!raw) return null
      await this.yield()
      const beatmap = await loadOszDifficulty(raw.data, difficultyFilename)
      if (beatmap) this.resolved.set(key, beatmap)
      return beatmap
    })().finally(() => {
      this.inFlight.delete(key)
    })

    this.inFlight.set(key, promise)
    return promise
  }

  /** 重导入/删除一份集合后丢弃它的解析缓存——内容身份变了，旧对象不该再被复用。 */
  forget(contentHash: string): void {
    for (const key of [...this.resolved.keys()]) {
      if (key.startsWith(`${contentHash}|`)) this.resolved.delete(key)
    }
  }
}
