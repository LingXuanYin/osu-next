
import type { RulesetId } from '../beatmap/types.ts'
import type { ScoreRank } from '../scoring/rank.ts'

export interface StoredScoreRecord {
  id: string
  beatmapMd5: string
  mode: RulesetId
  title: string
  artist: string
  titleUnicode?: string
  artistUnicode?: string
  version: string
  totalScore: number
  accuracy: number
  highestCombo: number
  /** `ScoreProcessor` 算出的原始评级（未做 HD/FL 银色升级——升级是展示层职责，见
   *  `src/screens/resultsRank.ts` 的 `computeRankDisplay`，本模块的消费方按同一份 `mods` 现算，
   *  不重复存一份"已经银色化"的值）。 */
  rank: ScoreRank
  mods: readonly string[]
  /** epoch 毫秒，`Date.now()`（测试可注入）。 */
  playedAt: number
  /**
   * 48o（所有者 2026-11-14 裁定 C）：每种判定结果的计数，照官方 `ScoreInfo.Statistics`——键是 `HitResult` 的名字（`Great`、`Ok`……），值是计数。
   * 详情页的判定计数一律读它；命中事件相关的统计（分布、UR、热力图）仍由回放现算。可选：此前存下的记录没有它，读的一侧当作没有（`storedStatistics.ts`），
   * 不迁移、不回写。
   */
  statistics?: Readonly<Record<string, number>>
  /** 48o：满分模拟计数，照官方 `ScoreInfo.MaximumStatistics`（结算页的「x / 满数」与可达最大连击用它）。同上，可选。 */
  maximumStatistics?: Readonly<Record<string, number>>
}
