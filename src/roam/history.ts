// #87 漫游历史：最近 200 条，同一难度再出现就移到最前，存 IndexedDB（`createIdbStore`，库名见 `appRoam.ts`）。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `record` ← `Services/ArchiveStore.cs:11`（`MaximumEntries`，上游 50 条，这里 200 条）与 `:46-57`（`Add`：同一难度再次被推荐，用新记录替换旧记录并移到最前）
//   · 上游存 `history.json`，这里存 IndexedDB。
// 新增：`viaRoam` 标记「这一集是漫游下载的」（只标记，不自动删；以后批量清理用），后来的记录不会把它冲掉。

import type { RulesetId } from '../beatmap/types.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { RoamAssistStats } from './types.ts'

export interface RoamHistoryEntry {
  /** 在线难度号的字符串形式。 */
  readonly id: string
  readonly beatmapId: number
  readonly setId: number
  readonly md5: string
  readonly title: string
  readonly artist: string
  readonly version: string
  readonly stars: number
  readonly mode: RulesetId
  /** epoch 毫秒。 */
  readonly at: number
  /** #87 D5：`assisted` 电台自动接过手、有手打段的一局（带 `assist`）；`auto` 一个物件都没手打的一局。两者都不进成绩库。 */
  readonly outcome: 'recommended' | 'played' | 'skipped' | 'listened' | 'assisted' | 'auto'
  /** 这一集是漫游下载进库的（不是本来就在库里）。 */
  readonly viaRoam: boolean
  /** 这一局的 mod 缩写（玩过的三类 `played` / `assisted` / `auto` 带）。 */
  readonly mods?: readonly string[]
  /** `assisted` 的手打段：手打 X / 总 Y 物件与手打段的准确率。 */
  readonly assist?: RoamAssistStats
}

export type RoamHistoryInput = Omit<RoamHistoryEntry, 'id'>

export interface RoamHistory {
  record(entry: RoamHistoryInput): Promise<void>
  /** 新的在前。 */
  list(): Promise<RoamHistoryEntry[]>
  clear(): Promise<void>
}

export const ROAM_HISTORY_LIMIT = 200

export function createRoamHistory(store: KvStore<RoamHistoryEntry>, limit: number = ROAM_HISTORY_LIMIT): RoamHistory {
  const sorted = (entries: RoamHistoryEntry[]): RoamHistoryEntry[] => entries.sort((a, b) => b.at - a.at)
  return {
    async record(input) {
      const id = String(input.beatmapId)
      const previous = await store.get(id)
      await store.set(id, { ...input, id, viaRoam: input.viaRoam || previous?.viaRoam === true })
      const all = sorted(await store.values())
      for (const old of all.slice(limit)) await store.del(old.id)
    },
    list: async () => sorted(await store.values()),
    async clear() {
      for (const key of await store.keys()) await store.del(key)
    },
  }
}
