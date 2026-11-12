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
}
