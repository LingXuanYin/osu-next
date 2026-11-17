// 154：结算页背景的进场过渡——从「游玩屏结束那一刻背景的实际状态」走到结算页的目标值。纯函数，不碰 DOM 与时钟。
//
// 官方（`pinned-b11b274d`）背景是**同一个实例**从游玩屏连续过来（`BackgroundScreenStack.Push` 见到同一张谱面的背景就沿用旧实例，`BackgroundScreenBeatmap.Equals`），
// 结算页 `OnEntering`（`ResultsScreen.cs:395-406`）只改两个值：
//   - `b.BlurAmount.Value = BACKGROUND_BLUR`（10）：`BlurAmount` 的 `ValueChanged` 走 `DimmableBackground.UpdateVisuals`，`BlurTo(目标, 800, OutQuint)`
//     （`BackgroundScreenBeatmap.cs:202`，`BACKGROUND_FADE_DURATION = 800`，`UserDimContainer.cs:19`），起点是 `BlurTo` 发起那一刻的当前值（游玩里 = 玩家的模糊等级 × 25）。
//   - `b.FadeColour(OsuColour.Gray(0.5f), 250)`：背景屏幕自己的颜色乘数，缓动缺省 `Easing.None`（线性）；`Player.OnEntering` 把它设回白色（`Player.cs:1127-1131`），
//     游玩期间它就是白色，所以进场的亮度起点只取决于背景的压暗层（`UserDimContainer` 的 `dimContent`，= 游玩里的 `1 − DimLevel`）。
//     颜色插值走 `Interpolation.ValueAt(Color4)`（osu-framework `Interpolation.cs:258-278`）：两端转线性光、按 t 线性混合、再转回 sRGB——不是对 sRGB 数值直接插值。
//
// 本仓每个屏幕各画各的背景，起点由调用方交来（游玩屏 `Gameplay` 在交结算页的那一刻读 Pixi 背景当前的压暗与模糊；从选歌页直接进成绩详情页则是选歌页的值，
// `backgroundVisuals.ts` 的 `selectBackgroundVisual`）。终点仍是 99 的目标（模糊 10、亮度 0.5）。
// （官方压暗层在结算页还会因 `IgnoreUserSettings = true` 转到 `DimWhenUserSettingsIgnored`：见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-auto.md` 的旁支；
// 本文件不改 99 钉下的终点。）

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { linearToSrgb, srgbToLinear } from '../songSelectStarColour.ts'
import { BACKGROUND_FADE_DURATION_MS, RESULTS_BACKGROUND_BLUR, RESULTS_BACKGROUND_BRIGHTNESS, RESULTS_BACKGROUND_FADE_MS } from './backgroundVisuals.ts'

/** 结算页进场时背景的起点：亮度（`1 − 压暗`，1 = 原样）与模糊（官方 sigma，直接当 CSS px）。 */
export interface ResultsBackgroundState {
  readonly brightness: number
  readonly blurPx: number
}

/** 模糊的过渡时长：官方 `BlurTo(…, 800, OutQuint)`。 */
export const RESULTS_BACKGROUND_BLUR_FADE_MS = BACKGROUND_FADE_DURATION_MS

function clamp01(v: number): number {
  return Number.isNaN(v) ? 0 : Math.min(1, Math.max(0, v))
}

/** 进场后 `elapsedMs` 这一刻的亮度：`FadeColour(Gray(0.5), 250)`，线性时间、线性光插值。起点等于终点时原样。 */
export function resultsBackgroundBrightnessAt(fromBrightness: number, elapsedMs: number): number {
  const from = clamp01(fromBrightness)
  const to = RESULTS_BACKGROUND_BRIGHTNESS
  const t = clamp01(elapsedMs / RESULTS_BACKGROUND_FADE_MS)
  if (from === to || t >= 1) return to
  if (t <= 0) return from
  const a = srgbToLinear(from)
  const b = srgbToLinear(to)
  return linearToSrgb(a + t * (b - a))
}

/** 进场后 `elapsedMs` 这一刻的模糊：`BlurTo(10, 800, OutQuint)`。 */
export function resultsBackgroundBlurAt(fromBlurPx: number, elapsedMs: number): number {
  const from = Math.max(0, fromBlurPx)
  const to = RESULTS_BACKGROUND_BLUR
  const t = clamp01(elapsedMs / RESULTS_BACKGROUND_BLUR_FADE_MS)
  if (from === to || t >= 1) return to
  if (t <= 0) return from
  return from + (to - from) * applyEasing(Easing.OutQuint, t)
}

export function resultsBackgroundAt(from: ResultsBackgroundState, elapsedMs: number): ResultsBackgroundState {
  return { brightness: resultsBackgroundBrightnessAt(from.brightness, elapsedMs), blurPx: resultsBackgroundBlurAt(from.blurPx, elapsedMs) }
}

/** 过渡走完了吗（亮度与模糊都到了终点）。 */
export function resultsBackgroundDone(elapsedMs: number): boolean {
  return elapsedMs >= Math.max(RESULTS_BACKGROUND_FADE_MS, RESULTS_BACKGROUND_BLUR_FADE_MS)
}

// ---- 交接 ------------------------------------------------------------------------------------------------------------------
// 游玩屏在交出成绩（`finishRun` → `onFinish`）之前把背景此刻的实际状态发布在这里，结算页挂载时取走一次。不走 `App.svelte` 的 `screen` 状态：那条路要给每个进结算页的入口
// （实况、重看、成绩详情）都带上这份数据，而它只在「从游玩屏过来」时有意义；没有发布（或发布已过期）时结算页取选歌页的背景作起点（成绩详情页是从选歌页点开的）。

/** 发布之后多久之内还算「刚从游玩屏过来」：`finishRun` 到结算页挂载同属一次点击 / 一帧的事，3 s 只是给卡顿留余量；超过它的旧值是没被取走的残留，不能漏给后来的成绩详情页。 */
const HANDOFF_MAX_AGE_MS = 3000

let handoff: { state: ResultsBackgroundState; at: number } | null = null

export function publishResultsBackgroundHandoff(state: ResultsBackgroundState, nowMs: number): void {
  handoff = { state, at: nowMs }
}

/** 取走一次（取走即清空）；没有、或已过期返回 null。 */
export function consumeResultsBackgroundHandoff(nowMs: number): ResultsBackgroundState | null {
  const h = handoff
  handoff = null
  if (h === null || nowMs - h.at > HANDOFF_MAX_AGE_MS) return null
  return h.state
}
