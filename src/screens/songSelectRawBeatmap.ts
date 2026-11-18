// 43i / 250：选歌页「跟随当前 mods 的星级」按难度算属性，谱面对象不进主线程。
//
// 250 之前这里取回整份解析好的 `Beatmap` 缓存在主线程，再交给星级 Worker——一个 20 万行的 mania 难度，
// 取回（结构化克隆反序列化）与发出（结构化克隆）各占主线程几百毫秒（复查 F N-1）。官方取谱面与计算都在后台线程
// （`BeatmapDifficultyCache.cs:39,187-200`），Update / Draw 线程不碰谱面对象。现在主线程只读归档字节交给星级 Worker，
// Worker 自己解压、解析、留着解析结果、计算，只回属性（`difficulty/archiveDifficulty.ts`）。
//
// 这一层保留原先的三条性质，只是缓存的东西从「主线程上的谱面」变成「Worker 那边留着解析结果」这件事的账：
//   1. **解析一次，换 mods 只重算**：解析过的难度（`parsedKeys`）下次只发键，不再读 IndexedDB、不再发字节、不再解析
//      （官方 `WorkingBeatmap` 留着解析结果，`WorkingBeatmap.cs:228-253`）。Worker 那边没有了（重建过）就回 `not-cached`，这里带上字节再发一次。
//   2. **结果在本次会话内常驻**，直到 `forget`。
//   3. **「常驻」不等于「永不回收」**（DEBTS D162）：集合被删除、或被重导入替换时，它的内容身份不会再被读取，`forget` 按身份丢掉
//      这边的账，并让 Worker 丢掉解析结果；`SongSelect.svelte` 的删除与替换两条路径都接上了它。
//
// 同一个难度的两个并发请求各读各的（250 之前有在途合并）：选歌页的跟随器同时只有一条计算在飞（`songSelectStarRating.ts` 的
// `maxConcurrent` 默认 1），第二条开始时第一条已经落了账，走第 1 条只发键。

import { calculateDifficultyFromArchive, forgetArchiveDifficulties } from '../difficulty/workerClient.ts'
import type { ArchiveDifficultyOutcome, ArchiveDifficultyRequest } from '../difficulty/archiveDifficulty.ts'
import type { DifficultyAttributes, RulesetId } from '../difficulty/types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSet } from '../storage/library.ts'

/** 选歌页向跟随器交的「难度」：存储层的归档主键 + 内容身份 + 集内哪一个难度。没有谱面内容。 */
export interface ArchiveDifficultyRef {
  readonly setId: string
  /** 「重新导入就会变」的内容身份（官方 `DifficultyCacheLookup` 用 `BeatmapInfo` 的身份，等价）。 */
  readonly contentHash: string
  readonly difficultyFilename: string
  /** 难度名（`[Version]`）。与 `Beatmap.metadata.version` 同形：43i 的测试覆盖钩子（`__ow43iCalculateStarRating`）按难度名认难度，
   *  导入与过渡屏交给它的是 `Beatmap`、选歌页交的是这个引用，两种来源用同一个读法。 */
  readonly metadata: { readonly version: string }
}

export interface RawBeatmapLoaderOptions {
  readonly store: KvStore<StoredBeatmapSet>
  /** 归档直算。默认星级 Worker（没有 Worker 时就地算）；单测注入一份 `ArchiveBeatmapCache`。 */
  readonly calculate?: (request: ArchiveDifficultyRequest) => Promise<ArchiveDifficultyOutcome>
  /** 让算的那一侧丢掉键以 `prefix` 开头的解析结果。默认星级 Worker 那一份。 */
  readonly forgetParsed?: (prefix: string) => void
}

export class RawBeatmapLoader {
  private readonly store: KvStore<StoredBeatmapSet>
  private readonly calculate: (request: ArchiveDifficultyRequest) => Promise<ArchiveDifficultyOutcome>
  private readonly forgetParsed: (prefix: string) => void
  /** 算的那一侧留着解析结果的难度——键与跟随器的缓存键同一个难度身份（内容身份 + 难度文件名）。 */
  private readonly parsedKeys = new Set<string>()
  /**
   * 每个内容身份的「代次」（D162）：`forget` 把它 +1。读取在**开始时**记下代次；发出请求时代次变了 ⇒ 请对方算完不留（`retain: false`）；
   * 结果回来时代次变了 ⇒ 不记账（对方按消息顺序先留后忘，已经丢了）。
   *
   * 为什么必须有它：读 IndexedDB 与计算之间有 `await`，删除集合 / 导入替换正是可能发生在这段时间里的事。没有代次时，`forget` 会在
   * 结果回来那一刻被**静默撤销**，旧身份的解析结果留到会话结束——正是 D162 要消掉的泄漏。代次**按内容身份**记：别的身份不受这次 forget 影响。
   */
  private readonly generation = new Map<string, number>()

  /** 诊断：真正读过 IndexedDB 的次数（性能与覆盖用）。 */
  readonly loads = { value: 0 }

  constructor(options: RawBeatmapLoaderOptions) {
    this.store = options.store
    this.calculate = options.calculate ?? calculateDifficultyFromArchive
    this.forgetParsed = options.forgetParsed ?? forgetArchiveDifficulties
  }

  /**
   * 一个难度在某组 mods 下的难度属性。归档缺失、难度不在归档里、计算出错时 reject——跟随器按「失败保留原值」处理（BDC `:274-275`）。
   */
  async attributes(ref: ArchiveDifficultyRef, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): Promise<DifficultyAttributes> {
    const key = `${ref.contentHash}|${ref.difficultyFilename}`
    const base = { key, entry: ref.difficultyFilename, mode, mods, ...(settings === undefined ? {} : { modSettings: settings }) }
    if (this.parsedKeys.has(key)) {
      const outcome = await this.calculate({ ...base, archive: null, retain: true })
      if (outcome.kind === 'computed') return outcome.attributes
      // 对方没有了（Worker 重建过）：账作废，带上字节再来。
      this.parsedKeys.delete(key)
    }

    const startedGeneration = this.generationOf(ref.contentHash)
    this.loads.value += 1
    const raw = await this.store.get(ref.setId)
    if (!raw) throw new Error('Missing local archive')
    const retain = this.generationOf(ref.contentHash) === startedGeneration
    const outcome = await this.calculate({ ...base, archive: new Uint8Array(raw.data), retain })
    if (outcome.kind !== 'computed') throw new Error(outcome.kind === 'missing-entry' ? 'Missing difficulty in archive' : 'Archive difficulty was not parsed')
    if (retain && this.generationOf(ref.contentHash) === startedGeneration) this.parsedKeys.add(key)
    return outcome.attributes
  }

  /** 跟随器要的那个数。 */
  async starRating(ref: ArchiveDifficultyRef, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): Promise<number> {
    return (await this.attributes(ref, mode, mods, settings)).starRating
  }

  /**
   * 集合被删除、或被导入替换之后，丢掉它的解析结果——内容身份没人再用，旧对象不该留到会话结束（D162）。
   * 三件事：① 这边的账丢掉；② 让算的那一侧丢掉解析结果（Worker 按消息顺序，已经发出的请求留下的也一并丢）；③ 代次 +1，让在途的请求不再留、不再记账。
   */
  forget(contentHash: string): void {
    this.generation.set(contentHash, this.generationOf(contentHash) + 1)
    const prefix = `${contentHash}|`
    for (const key of [...this.parsedKeys]) {
      if (key.startsWith(prefix)) this.parsedKeys.delete(key)
    }
    this.forgetParsed(prefix)
  }

  /** 诊断（只读，不暴露谱面内容）：某个内容身份下目前留着几个难度的解析结果。端到端用它证明 `forget` 真的被接上了。 */
  cachedCount(contentHash: string): number {
    const prefix = `${contentHash}|`
    let count = 0
    for (const key of this.parsedKeys) if (key.startsWith(prefix)) count += 1
    return count
  }

  /** 诊断（只读）：留着解析结果的内容身份（去重）。内容身份是 `computeSetContentHash` 的摘要，不是内容。 */
  cachedContentHashes(): string[] {
    const hashes = new Set<string>()
    for (const key of this.parsedKeys) hashes.add(key.slice(0, key.indexOf('|')))
    return [...hashes]
  }

  private generationOf(contentHash: string): number {
    return this.generation.get(contentHash) ?? 0
  }
}
