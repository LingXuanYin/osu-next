// 250：从归档字节直接算一个难度的属性，谱面对象只活在算它的那个线程里。
//
// 官方 `BeatmapDifficultyCache.cs:39,187-200`：取谱面与计算都在后台线程（`ThreadedTaskScheduler`），Update / Draw 线程不碰谱面对象；
// 谱面解析一次之后由 `WorkingBeatmap` 留着（`WorkingBeatmap.cs:228-253`），换 mods 重算不重新解析。
// 改前本仓为了选歌页的星级，把 oszWorker 解析出的整份 `Beatmap` 克隆回主线程、缓存在主线程，再整份克隆发给星级 Worker：
// 20 万行的 mania 难度各几百毫秒（复查 F N-1）。现在主线程只发归档字节（或只发键），星级 Worker 自己解压、解析、缓存、计算，只回属性。
//
// `ArchiveBeatmapCache` 是这件事的全部状态：解析过的谱面按「内容身份|难度文件名」留着。星级 Worker（`worker.ts`）里有一份；
// 没有 Worker 的环境（Node 单测）与 Worker 坏掉之后，`workerClient.ts` 在主线程上用另一份，走的是同一段代码。
//
// 顺序保证：`calculate` 在第一个 `await` 之前同步做完查缓存、解析、落缓存，所以同一线程上先到的 `calculate` 与后到的 `forget`
// （Worker 里是消息顺序）之间不会交错：先算后忘 ⇒ 解析结果被忘掉；先忘后算 ⇒ 按请求里的 `retain` 决定留不留。

import { parseArchiveEntry } from '../beatmap/oszWorkerProtocol.ts'
import { NEVER_YIELD_GATE, type ChunkGate } from './chunkYield.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'
import { calculateTaikoDifficulty } from './taiko/calculator.ts'
import { calculateCatchDifficulty } from './catch/calculator.ts'
import { calculateManiaDifficulty } from './mania/calculator.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { DifficultyAttributes, RulesetId } from './types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

export interface ArchiveDifficultyRequest {
  /** 解析缓存的键：`内容身份|难度文件名`（与 `songSelectStarRating.ts` 的缓存键同一个难度身份）。 */
  readonly key: string
  /** 归档里的难度文件名（比较时忽略大小写与斜杠方向）。 */
  readonly entry: string
  /** 整份归档的字节。null = 调用方认为这个键已经解析过，只发键；缓存里没有时回 `not-cached`，调用方带上字节再发一次。 */
  readonly archive: Uint8Array | null
  /** 解析结果要不要留下。调用方在这期间 `forget` 过这个内容身份（集合已删除 / 已被替换）时传 false：照常算，但不留（D162）。 */
  readonly retain: boolean
  readonly mode: RulesetId
  readonly mods: readonly string[]
  readonly modSettings?: SelectedModSettings
}

export type ArchiveDifficultyOutcome =
  | { readonly kind: 'computed'; readonly attributes: DifficultyAttributes }
  /** 归档里没有这个难度。 */
  | { readonly kind: 'missing-entry' }
  /** 只发了键，但这里没有它的解析结果（Worker 重建过、或被忘掉了）。 */
  | { readonly kind: 'not-cached' }

/** 四个模式的计算器（同 `registry.ts`），`gate` 决定要不要在物件之间让出（Worker 里传真闸门，见 `chunkYield.ts`）。 */
export async function computeDifficulty(beatmap: Beatmap, mode: RulesetId, mods: readonly string[], gate: ChunkGate, settings?: SelectedModSettings): Promise<DifficultyAttributes> {
  switch (mode) {
    case 'osu':
      return calculateOsuDifficulty(beatmap, mods, gate, settings)
    case 'taiko':
      return calculateTaikoDifficulty(beatmap, mods, gate, settings)
    case 'catch':
      return calculateCatchDifficulty(beatmap, mods, gate, settings)
    case 'mania':
      return calculateManiaDifficulty(beatmap, mods, gate, settings)
  }
}

export class ArchiveBeatmapCache {
  private readonly parsed = new Map<string, Beatmap>()

  /** 见文件头的顺序保证：查缓存、解析、落缓存都在第一个 `await` 之前。 */
  async calculate(request: ArchiveDifficultyRequest, gate: ChunkGate = NEVER_YIELD_GATE): Promise<ArchiveDifficultyOutcome> {
    let beatmap = this.parsed.get(request.key)
    if (beatmap === undefined) {
      if (request.archive === null) return { kind: 'not-cached' }
      const parsed = parseArchiveEntry(request.archive, request.entry)
      if (parsed === null) return { kind: 'missing-entry' }
      if (request.retain) this.parsed.set(request.key, parsed)
      beatmap = parsed
    }
    return { kind: 'computed', attributes: await computeDifficulty(beatmap, request.mode, request.mods, gate, request.modSettings) }
  }

  /** 丢掉键以 `prefix` 开头的解析结果（调用方传 `内容身份|`）。 */
  forget(prefix: string): void {
    for (const key of [...this.parsed.keys()]) {
      if (key.startsWith(prefix)) this.parsed.delete(key)
    }
  }

  /** 诊断：留着几份解析结果。 */
  get size(): number {
    return this.parsed.size
  }
}
