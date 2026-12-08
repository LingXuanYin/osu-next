// 29 号票：本地成绩的数据形状。
//
// **不直接存 `ModeRulesetScoreState`**：`hitEvents[].hitObject`/`lastHitObject` 是各 ruleset 内部
// 状态的不透明循环引用（`Gameplay.svelte` "23b 号票测试专用只读钩子" 一节的原话——只挑可序列化字段
// 摘出来才安全带出组件）。塞进 IndexedDB 会触发 `structuredClone` 在循环引用/不可克隆对象上抛
// `DataCloneError`，让保存静默失败。成绩记录因此只摘 UI/排行榜真正需要展示的标量字段，
// 完整判定明细留给 30 号票的成绩详情页从 `replay` 重放现算，不在这里冗余存一份。
//
// **record 与 replay 是两个独立 IndexedDB store**（`scoreStore.ts`），不是同一条记录里的两个字段：
// 排行榜标签只需要列出 `StoredScoreRecord`（标量，轻），回放的 `frames` 数组随谱面长度线性增长，
// 每次打开排行榜标签都要 `values()` 整个 store——内嵌只会让"列出这张难度的历史成绩"这个高频操作
// 顺带把所有历史回放的每一帧都反序列化进内存。跟 `storage/library.ts` 的 raw/meta 拆分同一个理由。
//
// **判定计数（48o，所有者 2026-11-14 裁定 C）**：上面「完整判定明细留给 30 号票从 replay 重放现算」的口径在这一点上改了：
// 每种判定结果的计数（官方 `ScoreInfo.Statistics` / `MaximumStatistics`，十几个小整数）照官方存进记录，详情页的判定计数一律读它，
// 回放缺失或放不下去时也能显示。命中事件（分布、UR、热力图）仍不存，仍由回放现算。旧记录没有这两个字段，不迁移。

import type { RulesetId } from '../beatmap/types.ts'
import type { ArcadeModeId } from '../arcade/core/types.ts'
import type { ScoreRank } from '../scoring/rank.ts'

export interface StoredScoreRecord {
  id: string
  /** 打这一局时谱面的官方式身份哈希（`beatmapHash.computeBeatmapMd5`，官方 `ScoreInfo.BeatmapHash`）。排行榜只列与难度现在的 md5 相同的成绩
   *  （`scoresOfDifficulty.ts`，官方 `LeaderboardManager.cs:74-81`）：重导入后内容变了，旧成绩就不再列出，记录本身留着。 */
  beatmapMd5: string
  mode: RulesetId
  /** 打这一局时的谱面身份快照（标题/艺术家/难度名）。谱面读不到时，结算页拿它当元数据兜底（`App.svelte` 的 `handleOpenScore`）。 */
  title: string
  artist: string
  /** 33 段 B：原文标题 / 艺术家（`.osu` 的 `TitleUnicode` / `ArtistUnicode`）。从排行榜进详情页时，谱面读不到就走这里的快照，
   *  「优先显示原始语言元数据」开关才生效（`metadataText`，官方 `RomanisableString`）。旧版本写的记录没有这两个字段，读的一侧当作「没有原文」回落拉丁版。 */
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
  /** #160: the arcade mode this score was played in; `mode` then holds the source mode of the beatmap. Official records never have it
   *  (no migration), and arcade records live in their own store (`src/arcade/scores/arcadeScoreStore.ts`). */
  arcade?: ArcadeModeId
}
