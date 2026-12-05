// #87 D5：漫游的实况局里电台自动接过手之后，这一局怎么归类、结算页的统计从哪些判定来。官方没有（官方的 Autoplay 只能整局开，
// `ModAutoplay`；Autoplay 的成绩从不入库，`ReplayPlayer.cs:158`），手打段统计是本仓新增，有意偏离官方，见 #87。
//
// 归类（结算那一刻）：
//   · `human`：自动从没接过手（`everAuto` 为假）。照常入库、进本趟平均、写「最近游玩」、历史记 `played`。
//   · `auto`：没有一个手打的物件（`humanJudged === 0`）。不入库、不进平均，结算页标「电台 · 自动」，历史记 `auto`。
//   · `mixed`：其余。不入库、不进平均；结算页的准确率、判定计数、连击、UR / 命中误差、osu! 热力图只算手打的判定，
//     页头写「手打 X / 总 Y 物件（仅计手打段）」，历史记 `assisted` 带 `{ humanJudged, total, humanAccuracy }`。
//
// 「物件」的口径：最高判定是基础判定的那些（`isBasic(maxResult)`：圆圈、滑条头、转盘、taiko 的咚咔、mania 的音符与长条头尾、catch 的水果），
// 不数 tick、滑条尾、bonus。X 与 Y 用同一个口径数，所以 X 不会大于 Y。
//
// 手打段的计数与准确率：把手打的判定按原顺序重放进一个新的同模式 `ScoreProcessor`（同一套公式，不另写数学）。
// 连击只在连续的手打段里累计：中间夹着自动打的判定就断开（自动续上的连击不是玩家的）。
// 满数（`maximumResultCounts`，结算页的「/N」与 PERFECT 标记读它）也只数手打的判定的最高判定。
// 时序统计（UR、命中误差、热力图、catch 的接盘分布）直接筛 `hitEvents` 里不带 `autoAssisted` 的。

import type { RulesetId } from '../beatmap/types.ts'
import type { HitEvent } from '../scoring/hitEvent.ts'
import { isBasic, type HitResult } from '../scoring/hitResult.ts'
import type { JudgementResult } from '../scoring/judgementResult.ts'
import type { ScoreRank } from '../scoring/rank.ts'
import { CatchScoreProcessor, ManiaScoreProcessor, OsuScoreProcessor, ScoreProcessor, TaikoScoreProcessor } from '../scoring/scoreProcessor.ts'

export type RadioRunKind = 'human' | 'mixed' | 'auto'

/** 判定里这里用到的部分（`JudgementResult`，带 `autoAssisted` 标记）。 */
export type TaggedJudgement = JudgementResult

export interface HumanSegmentStats {
  /** 手打的物件数（`isBasic(maxResult)` 口径）。 */
  readonly humanJudged: number
  /** 判定了的物件数（同一口径）。 */
  readonly total: number
  readonly accuracy: number
  readonly scoreResultCounts: ReadonlyMap<HitResult, number>
  readonly maximumResultCounts: ReadonlyMap<HitResult, number>
  readonly highestCombo: number
  /** 手打段的评级（不含失败 F 与 HD / FL 的银色升级，那两层由结算页做）。 */
  readonly rank: ScoreRank
  readonly hitEvents: readonly HitEvent[]
}

/** 一局电台自动可用的漫游实况局在结算时交给 `App.handleFinish` 的摘要。 */
export interface RadioRunSummary {
  /** 这一局自动接过手（与 #115 的 `everAuto` 同一个量）。 */
  readonly everAuto: boolean
  readonly kind: RadioRunKind
  /** 结束的那一刻自动在手（裁决状态是 `auto`）：结算页倒数后自动开下一张（D4）。 */
  readonly endedUnderAuto: boolean
  /** `mixed` 与 `auto` 的手打段统计；`human` 为 `null`（照整局的数）。 */
  readonly human: HumanSegmentStats | null
  /** #121：自动在手时 seek 过（方向键或进度条）。 */
  readonly everSeeked: boolean
  /** #121：按 Backspace 回退过（游玩中、失败演出中或失败层上）。 */
  readonly rewound: boolean
  /** #135：从电台当前位置接续开的局（接续点之前由电台自动判定，`roam/resumeFromRadio.ts`）。 */
  readonly resumed: boolean
}

/** #121：这一局能不能进成绩库：自动接过手、seek 过、回退过的都不能（seek 要先切自动，这里仍显式查它）。不是漫游的一局（`undefined`）照旧。
 *  #135：中段接续的一局同样不能（接续开局就交给自动，这里仍显式查它）。 */
export function radioRunStorable(run: (Pick<RadioRunSummary, 'everAuto' | 'everSeeked' | 'rewound'> & { readonly resumed?: boolean }) | undefined): boolean {
  return run === undefined || (!run.everAuto && !run.everSeeked && !run.rewound && run.resumed !== true)
}

function processorFor(mode: RulesetId): ScoreProcessor {
  switch (mode) {
    case 'osu':
      return new OsuScoreProcessor()
    case 'taiko':
      return new TaikoScoreProcessor()
    case 'catch':
      return new CatchScoreProcessor()
    case 'mania':
      return new ManiaScoreProcessor()
  }
}

/** 物件口径的手打数与总数。 */
export function countObjects(judgements: readonly TaggedJudgement[]): { humanJudged: number; total: number } {
  let humanJudged = 0
  let total = 0
  for (const j of judgements) {
    if (!isBasic(j.maxResult)) continue
    total++
    if (j.autoAssisted !== true) humanJudged++
  }
  return { humanJudged, total }
}

/** 归类：自动没接过手是 `human`；接过手而一个物件都没手打是 `auto`；其余 `mixed`。 */
export function classifyRadioRun(everAuto: boolean, judgements: readonly TaggedJudgement[]): RadioRunKind {
  if (!everAuto) return 'human'
  return countObjects(judgements).humanJudged === 0 ? 'auto' : 'mixed'
}

/** 手打段的统计（见文件头）。`hitEvents` 是整局的命中事件（`ScoreProcessor.hitEvents`，带 `autoAssisted`）。 */
export function humanSegmentStats(mode: RulesetId, judgements: readonly TaggedJudgement[], hitEvents: readonly HitEvent[]): HumanSegmentStats {
  const processor = processorFor(mode)
  const maximum = new Map<HitResult, number>()
  for (const j of judgements) {
    if (j.autoAssisted === true) {
      processor.combo = 0
      continue
    }
    // 重放会写回判定上的连击快照（`applyResultInternal`），拷一份，不动这一局的原件。
    processor.applyResult({ ...j })
    maximum.set(j.maxResult, (maximum.get(j.maxResult) ?? 0) + 1)
  }
  const { humanJudged, total } = countObjects(judgements)
  return {
    humanJudged,
    total,
    accuracy: processor.accuracy,
    scoreResultCounts: new Map(processor.scoreResultCounts),
    maximumResultCounts: maximum,
    highestCombo: processor.highestCombo,
    rank: processor.getRank(),
    hitEvents: hitEvents.filter((e) => e.autoAssisted !== true),
  }
}

export function summarizeRadioRun(input: {
  readonly mode: RulesetId
  readonly everAuto: boolean
  readonly endedUnderAuto: boolean
  readonly judgements: readonly TaggedJudgement[]
  readonly hitEvents: readonly HitEvent[]
  readonly everSeeked?: boolean
  readonly rewound?: boolean
  readonly resumed?: boolean
}): RadioRunSummary {
  const kind = classifyRadioRun(input.everAuto, input.judgements)
  return {
    everAuto: input.everAuto,
    kind,
    endedUnderAuto: input.endedUnderAuto,
    human: kind === 'human' ? null : humanSegmentStats(input.mode, input.judgements, input.hitEvents),
    everSeeked: input.everSeeked === true,
    rewound: input.rewound === true,
    resumed: input.resumed === true,
  }
}

/** 结算页的成绩状态：混合局把准确率、判定计数、满数、连击、评级、命中事件换成手打段的；其余原样。总分照整局（手打段没有自己的满分基准）。 */
export function resultsStateForRun<S extends { accuracy: number; scoreResultCounts: ReadonlyMap<HitResult, number>; maximumResultCounts: ReadonlyMap<HitResult, number>; highestCombo: number; rank: ScoreRank; hitEvents: readonly HitEvent[] }>(
  state: S,
  run: RadioRunSummary | undefined,
): S {
  if (run === undefined || run.kind !== 'mixed' || run.human === null) return state
  const h = run.human
  return {
    ...state,
    accuracy: h.accuracy,
    scoreResultCounts: h.scoreResultCounts,
    maximumResultCounts: h.maximumResultCounts,
    highestCombo: h.highestCombo,
    rank: h.rank,
    hitEvents: h.hitEvents,
  }
}
