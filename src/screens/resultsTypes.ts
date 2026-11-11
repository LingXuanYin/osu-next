// 结算页需要、但 `ModeRulesetScoreState`（`src/modes/types.ts`）目前还不提供的数据契约。
// 票 31 明确不得修改 `src/modes/`，这里把"结算页需要什么形状"独立定义成自己的类型——
// `Results.svelte` 的 `state` prop 接受 `ModeRulesetScoreState & Partial<ResultsExtraState>`，
// 三个新字段全部可选，所以：
//   1. 今天不改 `src/modes/types.ts`/任何 Ruleset/`Gameplay.svelte`/`App.svelte`，工程仍然编译
//      通过，结算页照常显示评级/分数/准确率/连击/判定进度（跟 16 号票落地的最小版一致）；
//   2. 一旦 leader 把这三个字段接进真实 `getScoreState()`，判定分布/时间分布/UR/热力图这些
//      面板自动跟着有数据——不需要再改 `Results.svelte` 本身。
// 具体的接线代码（`src/modes/types.ts` 加什么字段、四个 Ruleset 的 `getScoreState()` 怎么改、
// `App.svelte` 怎么把 `mode`/`circleSize`/`hasHiddenOrFlashlight` 传下来）见本票最终报告的
// wiringForLeader，不在这里重复。

import type { HitResult } from '../scoring/hitResult.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'

export interface ResultsExtraState {
  /** 各判定档次当前计数（`ScoreProcessor.scoreResultCounts`），供判定分布明细面板使用。
   *  四模式恒可提供（含 catch——catch 的判定分布明细本身"有"，只是没有时间分布/UR/热力图，
   *  见 draft 07-scoring-hp-results.md §2.8 表格与本票报告对 taiko/catch/mania 官方
   *  `CreateStatisticsForScore` 源码核实结果）。 */
  readonly scoreResultCounts: ReadonlyMap<HitResult, number>
  /** 满分模拟计数（`ScoreProcessor.maximumResultCounts`），用来让"实际 0 次"的档次仍然显示
   *  一行"0 次/0%"而不是整行消失。缺省时判定分布面板退化为只显示出现过的档次。 */
  readonly maximumResultCounts?: ReadonlyMap<HitResult, number>
  /** 命中事件序列（`ScoreProcessor.hitEvents`），供时间分布直方图 / UR / 平均偏差 / （osu!）
   *  热力图使用；catch 传空数组即可（无需 catch 调用方特殊处理，`Results.svelte` 见"空数组"会
   *  自然渲染成没有可展示的直方图）。**26b 号票更新**：`CatchRuleset` 内部的
   *  `ScoreProcessor.trackHitEvents` 已经改回默认 `true`——`seekTo()` 的 `revertResult()` 在
   *  `trackHitEvents=false` 时无条件抛错，回退需要它（见 `CatchRuleset.ts` 该字段头注释）。
   *  这不影响本字段的对外契约：`CatchRuleset.getScoreState().hitEvents` 仍然硬编码返回 `[]`
   *  （`get hitEvents()`），`trackHitEvents=true` 只是内部记账，两者是分开的两条路径。 */
  readonly hitEvents?: readonly HitEvent[]
}

/**
 * 结算页头部的谱面信息（46e，官方 `ExpandedPanelMiddleContent` 的标题、艺术家、谱师、难度名，`:289`、`:297`、`:170`）。
 * 由 `App.svelte` 从 `beatmap.metadata` 取；标题与艺术家显示哪一版由「优先显示原始语言元数据」开关决定（33 段 A，与选歌页同一规则，官方 `RomanisableString`）。
 */
export interface ResultsBeatmapInfo {
  /** 拉丁版标题 / 艺术家（`Title` / `Artist`）；原文版在下面两项（可缺）。显示时一起过 `metadataText()`（「优先显示原始语言元数据」开关，33 段 A）。 */
  readonly title: string
  readonly titleUnicode?: string
  readonly artist: string
  readonly artistUnicode?: string
  readonly creator: string
  readonly version: string
}

/** `Results.svelte` 实际接受的 `state` prop 形状。 */
export type ResultsScoreState = import('../modes/types.ts').ModeRulesetScoreState & Partial<ResultsExtraState>
