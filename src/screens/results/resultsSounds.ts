// 44 段 D（E7）：结算入场音的时刻表。纯函数：给定评级、准确率与截断，列出入场时间线上每一声的时刻、样本、音高与音量。
//
// 时间零点与 `resultsAccuracyTimeline.ts` 相同（官方 `AccuracyCircle.LoadComplete`）。官方这些声音全部只在 `withFlair` 时出现
// （`AccuracyCircle.cs:199-209`），本仓的 `withFlair` 就是结算页的 `playTimeline`：时间线不播，这里的时刻表就不会被取用，所以「只在入场时间线播放时出声」
// 靠调用方只在时间线里取用这份表来保证（见 `AccuracyCircle.svelte`）。
//
// 官方 `AccuracyCircle.cs`（pinned-b11b274d）：
//   · swoosh  `:218-227`：`Delay(443).Schedule`，音量 0.4；
//   · 徽章 dink `:299-312`：与 `badge.Appear()` 在同一个 `BeginDelayedSequence` 里，所以时刻 = 该徽章出现的时刻；音高 `1 + badgeNum × 0.05`，
//     `badgeNum` 只数出现过的徽章；`badgeNum < badges.Count - 1`（六枚徽章，即前五枚）用 dink，最后一枚（只有 X / XH 才会走到）用 dink-max；
//   · impact  `:318-327`：评级字母出现（`TEXT_APPEAR_DELAY` 之后）的那一刻，样本按评级选（`:375-399`）；
//   · 掌声    `:330-333`：impact 之后再 545 ms，经 `ResultsScreen.PlayApplause`（`ResultsScreen.cs:261-313`：音量 0.8，样本按评级选）。
// 官方 B 以上会再叠一个 `applause`（只有旧皮肤才有这个样本，默认皮肤取不到、落到后一个），本仓没有这条皮肤查找，不叠。
// 填环期间的打点音（`scoreTickSound`，`:204`、`:271-288`、`:368-372`；#17 PR-1 推翻 Q31 后加）不是静态时刻：官方在 `Update` 里去抖
// （`isTicking && now - lastTick >= tickPlaybackRate`），所以放在下面的 `nextScoreTick`，由调用方每帧问一次。

import type { UiSampleId } from '../../audio/ui/uiSamples.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import {
  ACCURACY_TRANSFORM_DELAY,
  ACCURACY_TRANSFORM_DURATION,
  TEXT_APPEAR_AT,
  badgeStates,
  type AccuracyTimelineInput,
} from '../resultsAccuracyTimeline.ts'

/** swoosh 的延迟与音量（`AccuracyCircle.cs:220-221` 的 `swoosh_pre_delay`、`swoosh_volume`）。 */
export const SWOOSH_DELAY_MS = 443
export const SWOOSH_VOLUME = 0.4
/** 掌声相对评级字母出现的延迟（`AccuracyCircle.cs:330`）与音量（`ResultsScreen.cs:263`）。 */
export const APPLAUSE_DELAY_MS = 545
export const APPLAUSE_VOLUME = 0.8
/** 徽章 dink 的音高步长（`AccuracyCircle.cs:310`）与徽章总数（`:177-192` 的六枚）。 */
export const BADGE_DINK_PITCH_STEP = 0.05
const BADGE_COUNT = 6

export type ResultsSoundKind = 'swoosh' | 'dink' | 'impact' | 'applause'

export interface ResultsSoundCue {
  readonly kind: ResultsSoundKind
  /** 相对时间线零点的时刻（毫秒）。 */
  readonly atMs: number
  readonly sample: UiSampleId
  readonly pitch: number
  readonly volume: number
}

/** `AccuracyCircle.impactSampleName`（`:375-399`）：D 与 default（含 F）一档，C / B 一档，A / S / SH 一档，X / XH 一档。 */
function impactSample(rank: ScoreRank): UiSampleId {
  switch (rank) {
    case ScoreRank.C:
    case ScoreRank.B:
      return 'resultsRankImpactFail'
    case ScoreRank.A:
    case ScoreRank.S:
    case ScoreRank.SH:
      return 'resultsRankImpactPass'
    case ScoreRank.X:
    case ScoreRank.XH:
      return 'resultsRankImpactPassSS'
    default:
      return 'resultsRankImpactFailD'
  }
}

/** `ResultsScreen.PlayApplause`（`:276-301`）：D 与 default（含 F）、C、B、A 各一档，S 及以上同一档。 */
function applauseSample(rank: ScoreRank): UiSampleId {
  switch (rank) {
    case ScoreRank.C:
      return 'resultsApplauseC'
    case ScoreRank.B:
      return 'resultsApplauseB'
    case ScoreRank.A:
      return 'resultsApplauseA'
    case ScoreRank.S:
    case ScoreRank.SH:
    case ScoreRank.X:
    case ScoreRank.XH:
      return 'resultsApplauseS'
    default:
      return 'resultsApplauseD'
  }
}

/** 入场时间线上的全部声音，按时刻升序（同一时刻保持官方 `LoadComplete` 里排队的先后：swoosh、徽章、impact、掌声）。 */
export function resultsSoundCues(input: AccuracyTimelineInput): ResultsSoundCue[] {
  const { rank, accuracy, silver, cutoffs } = input
  const cues: ResultsSoundCue[] = [{ kind: 'swoosh', atMs: SWOOSH_DELAY_MS, sample: 'resultsSwooshUp', pitch: 1, volume: SWOOSH_VOLUME }]

  let badgeNum = 0
  for (const badge of badgeStates(rank, accuracy, silver, 0, cutoffs)) {
    if (!Number.isFinite(badge.appearAt)) continue
    cues.push({
      kind: 'dink',
      atMs: badge.appearAt,
      sample: badgeNum < BADGE_COUNT - 1 ? 'resultsBadgeDink' : 'resultsBadgeDinkMax',
      pitch: 1 + badgeNum * BADGE_DINK_PITCH_STEP,
      volume: 1,
    })
    badgeNum++
  }

  cues.push({ kind: 'impact', atMs: TEXT_APPEAR_AT, sample: impactSample(rank), pitch: 1, volume: 1 })
  cues.push({ kind: 'applause', atMs: TEXT_APPEAR_AT + APPLAUSE_DELAY_MS, sample: applauseSample(rank), pitch: 1, volume: APPLAUSE_VOLUME })

  return cues.map((cue, order) => ({ cue, order })).sort((a, b) => a.cue.atMs - b.cue.atMs || a.order - b.order).map((e) => e.cue)
}

/** 时间线走到 `elapsedMs` 时该触发的声音：从下标 `fired` 起、时刻已到的那些；返回它们与新的 `fired`。 */
export function cuesDue(cues: readonly ResultsSoundCue[], fired: number, elapsedMs: number): { due: ResultsSoundCue[]; fired: number } {
  let next = fired
  while (next < cues.length && cues[next]!.atMs <= elapsedMs) next++
  return { due: cues.slice(fired, next), fired: next }
}

// ---- 填环打点音（`AccuracyCircle.cs:271-288`、`:318-322`） ----

/** 打点间隔（官方 `tickPlaybackRate`，起 18 ms、止 300 ms，`:274-275`、`:280`）。 */
export const TICK_INTERVAL_START_MS = 18
export const TICK_INTERVAL_END_MS = 300
/** 打点音量（`:276-277`、`:284`）。 */
export const TICK_VOLUME_START = 0.6
export const TICK_VOLUME_END = 1

export interface ScoreTickParams {
  /** 此刻的去抖间隔（毫秒）。 */
  readonly intervalMs: number
  /** 此刻的音高（播放速率倍数）：1 → 1 + 填充目标（`:283`）。 */
  readonly pitch: number
  readonly volume: number
}

/**
 * `elapsed`（相对时间线零点）时的打点参数；不在打点期内返回 `null`。
 * 打点期 = `[450, 1950)`：准确率圈起填时 `isTicking = true`（`:271-288`），评级字母出现那一刻 `isTicking = false`（`:318-322`）。
 * 三条曲线都是 3000 ms（`ACCURACY_TRANSFORM_DURATION`）的 OutSine，所以到 1950 ms 评级落下时只走了前半段（间隔约 18 → 217 ms）。
 * `fillTarget` 是准确率圈的填充目标（官方 `targetAccuracy`，`:283` 的 `1 + targetAccuracy`，即 `accuracyFillTarget`，不是原始准确率）。
 */
export function scoreTickParams(elapsed: number, fillTarget: number): ScoreTickParams | null {
  if (!(elapsed >= ACCURACY_TRANSFORM_DELAY && elapsed < TEXT_APPEAR_AT)) return null
  const eased = applyEasing(Easing.OutSine, (elapsed - ACCURACY_TRANSFORM_DELAY) / ACCURACY_TRANSFORM_DURATION)
  return {
    intervalMs: TICK_INTERVAL_START_MS + (TICK_INTERVAL_END_MS - TICK_INTERVAL_START_MS) * eased,
    pitch: 1 + fillTarget * eased,
    volume: TICK_VOLUME_START + (TICK_VOLUME_END - TICK_VOLUME_START) * eased,
  }
}

export interface ScoreTick extends ScoreTickParams {
  readonly atMs: number
}

/**
 * 这一帧要不要响一声打点音（官方 `AccuracyCircle.Update`，`:360-366`：`isTicking && now - lastTick >= tickPlaybackRate`）。
 * 每帧至多一声：一帧很长时只补一声，不连发。`lastTickMs` 是上一声的时刻（还没响过传 `-Infinity`，官方 `lastTickPlaybackTime` 初值 0 等价）。
 */
export function nextScoreTick(elapsed: number, lastTickMs: number, fillTarget: number): ScoreTick | null {
  const params = scoreTickParams(elapsed, fillTarget)
  if (params === null || elapsed - lastTickMs < params.intervalMs) return null
  return { ...params, atMs: elapsed }
}

// ---- 入场的两声（#17 PR-1） ----

export interface ResultsEntryCue {
  readonly sample: UiSampleId
  readonly pitch: number
  readonly volume: number
}

/**
 * 结算页成绩卡出现时的两声：
 *   - panel-focus（`ScorePanel.cs:218-236` 的 `playAppearSample`）：音高 `0.99 + RNG.NextDouble(0.2)`；
 *   - top-appear（`ExpandedPanelTopContent.cs:46` 在 `LoadComplete` 里播，首个展开的面板 `playAppearanceSound = firstLoad`）。
 * 偏离（需要标出）：官方 panel-focus 只在面板已加载后「收起 → 展开」时响（`ScorePanel.State` 的 setter 判 `IsLoaded`）；结算页的首个面板在
 * `ScorePanelList.selectedScoreChanged` 里被设成展开时多半还没加载完，官方这一声很可能不响（没在官方客户端上核对）。本仓只有这一张卡、没有「收起」的状态，
 * 这一声没有别的出场位置，所以与 top-appear 同在卡出现的那一刻播。随机源由调用方注入（单测与种子化的端到端用例固定它）。
 */
export function resultsEntryCues(random: () => number): ResultsEntryCue[] {
  return [
    { sample: 'resultsPanelFocus', pitch: 0.99 + 0.2 * random(), volume: 1 },
    { sample: 'resultsTopAppear', pitch: 1, volume: 1 },
  ]
}
