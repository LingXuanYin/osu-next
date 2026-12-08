// #198「对齐 stable」档 3：休息段中途的 section-pass / section-fail。纯函数：每帧的透明度、通过与否、哪一帧出声。
//
// 只在 `stableLegacyActive` 为真时用。官方 lazer 没有这个元素，行为照 stable：
//   - wiki「Skinning/Interface」：`section-pass` / `section-fail` 居中，「血量大约高于 / 低于 50%、休息段足够长」时出现；
//     wiki「Skinning/Sounds」：`sectionpass` / `sectionfail`「在休息段的一半」响；wiki「Beatmap/Break」：除 osu!mania 外的模式都有。
//   - 出现时刻与闪烁：ppy/osu PR 37680「Implement legacy break overlay」（MIT，未合并，head `5a43deee`）的 `LegacyBreakOverlay`：
//     中点起亮 100、灭 100、亮 100、灭 100、亮 1000，再 200 ms 线性淡出；判据 `Health >= 0.5`；休息段结束（收窄终点 + 325）之后不再显示。
//   - 「足够长」：wiki 没给数，PR 37680 不另设门槛，凡是休息段覆盖层会显示的段（`BreakPeriod.HasEffect`，≥ 650 ms）都走这一套；这里照它。
//     短于约 3.2 s 的段，闪烁表的最后一段会被段尾截掉（PR 37680 同样如此）。
// 时间是谱面时间，暂停时停住。

import { BREAK_FADE_DURATION_MS } from '../localPlayingState.ts'
import { displayPeriodAt, type BreakDisplayPeriod } from './breakOverlayModel.ts'
import { MAX_CUE_STEP_MS } from '../stablePlay/stableCountdown.ts'
import { isPassingHealth } from '../../storyboard/index.ts'

/** PR 37680 `pass_blink_interval`。 */
const BLINK_MS = 100
/** PR 37680 `pass_last_blink_duration`。 */
const LAST_BLINK_MS = 1000
/** PR 37680 `pass_last_fade_out_duration`。 */
const LAST_FADE_MS = 200

function halfOf(period: BreakDisplayPeriod): number {
  return period.start + period.duration / 2
}

/** 此刻 section 图的透明度（0..1）。 */
export function stableSectionAt(periods: readonly BreakDisplayPeriod[], timeMs: number): number {
  const period = displayPeriodAt(periods, timeMs)
  if (period === null || timeMs < period.start || timeMs > period.end + BREAK_FADE_DURATION_MS) return 0
  let vs = halfOf(period)
  if (timeMs > vs && timeMs < vs + BLINK_MS) return 1
  vs += BLINK_MS * 2
  if (timeMs > vs && timeMs < vs + BLINK_MS) return 1
  vs += BLINK_MS * 2
  if (timeMs > vs && timeMs < vs + LAST_BLINK_MS) return 1
  vs += LAST_BLINK_MS
  if (timeMs > vs && timeMs < vs + LAST_FADE_MS) return 1 - (timeMs - vs) / LAST_FADE_MS
  return 0
}

/** section 图从中点起亮到彻底淡出的整段时长（亮灭四段 100、长亮 1000、淡出 200）。 */
const SECTION_SPAN_MS = BLINK_MS * 4 + LAST_BLINK_MS + LAST_FADE_MS

/**
 * 原生休息段中间的三样（剩余秒数、剩余时间条、信息块：进度、准确率、评级）给 section 图让位时的淡出、淡回时长。stable 的休息段中间没有这三样。值是本仓选的：与 section 图末段的淡出同长（200 ms）。
 * 淡出排在中点之前走完，section 图一亮时它们已经看不见，不压在图上。
 */
export const SECTION_INFO_FADE_MS = LAST_FADE_MS

/**
 * 对齐 stable 时原生休息段中间三样的透明度乘数（0..1）：中点前 200 ms 线性淡到 0；section 图显示期间（含闪烁的灭段）保持 0；
 * 图彻底消失（中点 + 1600，或被休息段结束截断的那一刻，同 `stableSectionAt`）后 200 ms 线性淡回 1。其余时候 1。
 * 只在 section 图真的会画出来时用（宿主判断皮肤有没有这张图），没有图就不让位。
 */
export function stableSectionInfoAlpha(periods: readonly BreakDisplayPeriod[], timeMs: number): number {
  const period = displayPeriodAt(periods, timeMs)
  if (period === null) return 1
  const half = halfOf(period)
  const end = Math.min(half + SECTION_SPAN_MS, period.end + BREAK_FADE_DURATION_MS)
  if (timeMs < half - SECTION_INFO_FADE_MS) return 1
  if (timeMs < half) return (half - timeMs) / SECTION_INFO_FADE_MS
  if (timeMs <= end) return 0
  if (timeMs < end + SECTION_INFO_FADE_MS) return (timeMs - end) / SECTION_INFO_FADE_MS
  return 1
}

/** 原生休息段中间三样此刻的 CSS 透明度。`null` = 不写行内透明度（让位乘数为 1 时，样子与之前逐字相同，交给样式表的 `--break-fade`）。 */
export interface BreakCentreOpacity {
  readonly counter: number | null
  readonly remaining: number | null
  readonly info: number | null
}

/** 覆盖层整体淡入淡出 `fadeAlpha` 乘上让位乘数 `yieldAlpha`；三样同时、同一个值（同一段淡出、同一段淡回）。 */
export function breakCentreOpacity(fadeAlpha: number, yieldAlpha: number): BreakCentreOpacity {
  if (yieldAlpha >= 1) return { counter: null, remaining: null, info: null }
  const v = fadeAlpha * yieldAlpha
  return { counter: v, remaining: v, info: v }
}

/** 通过（显示 section-pass、放 sectionpass）还是失败：血量 ≥ 0.5（PR 37680；与故事板 Pass 层的判据同一个函数）。 */
export function stableSectionPassing(health: number): boolean {
  return isPassingHealth(health)
}

/** 谱面时间从 `prevMs` 走到 `nowMs`（左开右闭）有没有跨过某个休息段的中点（出声的那一刻）。没动、往回走、一步太远（seek）都不报。 */
export function stableSectionCueBetween(periods: readonly BreakDisplayPeriod[], prevMs: number, nowMs: number): boolean {
  if (!(nowMs > prevMs) || nowMs - prevMs > MAX_CUE_STEP_MS) return false
  return periods.some((p) => {
    const h = halfOf(p)
    return h > prevMs && h <= nowMs
  })
}
