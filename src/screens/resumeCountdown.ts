// 121（C-03、C-07）：恢复确认门的时间线与版式，纯函数（单测 `resumeCountdown.test.mts`）。`ResumeGate.svelte` 每帧读它，只负责画。
//
// 倒数门（taiko / catch / mania）照官方 `DelayedResumeOverlay`（pinned-b11b274d，`osu.Game/Screens/Play/DelayedResumeOverlay.cs`）：
//   - 尺寸：外圆 200、内圆 150、进度环线宽 7（`:30-33`）；数字 Torus 70 Light（`:105`）。
//   - PopIn（`:115-135`）：整门立即可见；外圆 0→1（200 OutQuint），内圆 0→1（400 OutElasticHalf）；数字与进度环 50 ms 后线性 100 ms 淡入；
//     `countdownStartTime = now + 200`，开始之前数字为空。
//   - 每帧（`:160-199`）：进度 = (now − start) / 2000，count = 3 − floor(进度 × 3)（钳到 0..3）；整门 Alpha = 0.2 + 0.8 × count / 3；
//     count 变化且 > 0 时：数字 0.25→1（200 OutQuint），外圆 `Delay(25)` 后线性 100 ms 涨到 1.05、再 200 ms Easing.Out 回 1，底色 `FlashColour(Background3, 400, Out)`。
//     count 到 0 即放行（`Resume()`）。
//   - PopOut（`:137-152`）：外圆、底色、数字立即消失；数完的情况下进度环 300 ms OutQuint 放大到 2 并淡出，整门 300 ms 后隐藏。
//     这里的 `resumeCountdownPopOut` 只描述数完的那一种；中途取消（再按 Esc）时官方的环也是立即消失，整门不再有任何可见内容。
//
// 版式：门挂在各模式自己的 `CreatePlayfieldAdjustmentContainer()` 里（`DrawableRuleset.cs:192-196`），所以单位与中心随模式不同：
//   - mania：`DrawSizePreservingFillContainer(1024×768, Minimum)`（`ManiaPlayfieldAdjustmentContainer.cs`，横屏分支），1 单位 = s1 = min(W/1024, H/768)，屏幕居中；
//   - taiko：游玩带 `Y = 135/480`、高 200、`Scale = H/768 × 相对高度修正`（`TaikoPlayfieldAdjustmentContainer.cs`，宽高比钳在 5:4..16:9 之外按比例放大，封顶 1/3）；门在带里居中；
//   - catch：可玩区 1024×768 × 0.8 的游戏单位、`ScalingContainer` 按 512 宽缩放 = 1.6 s1（`CatchPlayfieldAdjustmentContainer.cs`），门再 × 0.65（`DrawableCatchRuleset.cs:58`）；
//     可玩区中心在 H/2 + 38.4 s1（可视区高 968、下移 100，可玩区再下移 768 × 0.15）。
// 点击门（osu!）：`OsuPlayfieldAdjustmentContainer` 把 512×384 的游玩区放进 4:3、0.8 倍的框里，1 单位 = min(W, 4H/3) × 0.8 / 512；
//   提示字在游玩区 Y = 0.4 处（`ResumeOverlay.cs:56-68`），字号 30、字距 5 都是这个单位。

import { Easing, applyEasing } from '../storyboard/easing.ts'
import type { RulesetId } from '../beatmap/types.ts'

/** `countdownStartTime = Time.Current + 200`（`:134`）。 */
export const RESUME_COUNTDOWN_LEAD_IN_MS = 200
/** `countdown_time`（`:35`）。 */
export const RESUME_COUNTDOWN_MS = 2000
/** `total_count`（`:37`）。 */
export const RESUME_COUNTDOWN_STEPS = 3
/** 数到 0、放行的时刻（自出现起）。 */
export const RESUME_COUNTDOWN_COMPLETE_MS = RESUME_COUNTDOWN_LEAD_IN_MS + RESUME_COUNTDOWN_MS
/** 数完后进度环放大淡出的时长（`:147-148`），也是整门隐藏前的延迟（`:139`）。 */
export const RESUME_COUNTDOWN_POP_OUT_MS = 300

/** 外圆、内圆、进度环（外径）与线宽，单位是门所在容器的单位（`:30-33`）。 */
export const RESUME_COUNTDOWN_OUTER_SIZE = 200
export const RESUME_COUNTDOWN_INNER_SIZE = 150
export const RESUME_COUNTDOWN_PROGRESS_STROKE = 7
/** 数字字号（`:105`）。 */
export const RESUME_COUNTDOWN_FONT_SIZE = 70

export interface ResumeCountdownFrame {
  /** 当前数字；开始数之前为 `null`（数字为空）。 */
  readonly count: number | null
  /** 进度环 0..1。 */
  readonly progress: number
  /** 整门透明度。 */
  readonly gateAlpha: number
  readonly outerScale: number
  readonly innerScale: number
  /** 数字与进度环（`countdownComponents`）的透明度。 */
  readonly componentsAlpha: number
  readonly textScale: number
  /** 底色里 Background3 的权重（1 = 闪色起点，0 = 回到 Background4）。 */
  readonly flash: number
  /** 数到 0：该放行了。 */
  readonly complete: boolean
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** 自 `start` 起、时长 `duration` 的一段补间在 `t` 时刻的进度（已套缓动，钳在 0..1）。 */
function tween(t: number, start: number, duration: number, easing: Easing): number {
  return applyEasing(easing, clamp01((t - start) / duration))
}

/** 第 k 档（k = 0, 1, 2 对应 3, 2, 1）出现的时刻。 */
function stepStart(k: number): number {
  return RESUME_COUNTDOWN_LEAD_IN_MS + (k * RESUME_COUNTDOWN_MS) / RESUME_COUNTDOWN_STEPS
}

/** 出现 `elapsedMs` 毫秒之后倒数门的全部可见参数。 */
export function resumeCountdownFrame(elapsedMs: number): ResumeCountdownFrame {
  const t = Math.max(0, elapsedMs)
  const popOuter = tween(t, 0, 200, Easing.OutQuint)
  const innerScale = tween(t, 0, 400, Easing.OutElasticHalf)
  const componentsAlpha = tween(t, 50, 100, Easing.None)

  if (t < RESUME_COUNTDOWN_LEAD_IN_MS) {
    return { count: null, progress: 0, gateAlpha: 1, outerScale: popOuter, innerScale, componentsAlpha, textScale: 1, flash: 0, complete: false }
  }

  const amount = (t - RESUME_COUNTDOWN_LEAD_IN_MS) / RESUME_COUNTDOWN_MS
  const count = Math.min(RESUME_COUNTDOWN_STEPS, Math.max(0, RESUME_COUNTDOWN_STEPS - Math.floor(amount * RESUME_COUNTDOWN_STEPS)))
  const gateAlpha = 0.2 + (0.8 * count) / RESUME_COUNTDOWN_STEPS

  // 当前档（count > 0）出现的时刻；数到 0 之后沿用最后一档（「1」）的动画，它们早已走完。
  const k = RESUME_COUNTDOWN_STEPS - Math.max(1, count)
  const c = stepStart(k)
  const textScale = 0.25 + 0.75 * tween(t, c, 200, Easing.OutQuint)
  let pulse = 1
  if (t >= c + 25 && t < c + 125) pulse = 1 + 0.05 * tween(t, c + 25, 100, Easing.None)
  else if (t >= c + 125) pulse = 1.05 - 0.05 * tween(t, c + 125, 200, Easing.Out)
  // 外圆的弹出（0..200）与第一档的脉冲（225 起）不重叠，取两者之积即可。
  const outerScale = popOuter * pulse
  const flash = 1 - tween(t, c, 400, Easing.Out)

  return {
    count,
    progress: clamp01(amount),
    gateAlpha,
    outerScale,
    innerScale,
    componentsAlpha,
    textScale,
    flash,
    complete: count === 0,
  }
}

/** 数完 `sinceCompleteMs` 毫秒之后进度环的缩放与透明度（`:147-148`）。外圆、底色、数字此时已经消失。 */
export function resumeCountdownPopOut(sinceCompleteMs: number): { readonly ringScale: number; readonly ringAlpha: number } {
  const p = tween(sinceCompleteMs, 0, RESUME_COUNTDOWN_POP_OUT_MS, Easing.OutQuint)
  return { ringScale: 1 + p, ringAlpha: 1 - p }
}

/** 倒数门的中心（px，相对游玩屏左上）与 1 个容器单位的像素数。 */
export interface ResumeCountdownLayout {
  readonly cx: number
  readonly cy: number
  readonly unit: number
}

/** taiko 游玩带高（`TaikoPlayfield.BASE_HEIGHT`）。 */
const TAIKO_BASE_HEIGHT = 200

export function resumeCountdownLayout(mode: RulesetId, widthPx: number, heightPx: number): ResumeCountdownLayout {
  const s1 = Math.min(widthPx / 1024, heightPx / 768)
  switch (mode) {
    case 'taiko': {
      const base = TAIKO_BASE_HEIGHT / 768
      const aspect = widthPx / heightPx
      let relative = base
      if (aspect > 16 / 9) relative *= aspect / (16 / 9)
      else if (aspect < 5 / 4) relative *= aspect / (5 / 4)
      relative = Math.min(relative, 1 / 3)
      const unit = (heightPx / 768) * (relative / base)
      return { cx: widthPx / 2, cy: heightPx * (135 / 480) + (TAIKO_BASE_HEIGHT / 2) * unit, unit }
    }
    case 'catch':
      return { cx: widthPx / 2, cy: heightPx / 2 + 38.4 * s1, unit: 1.6 * s1 * 0.65 }
    default:
      return { cx: widthPx / 2, cy: heightPx / 2, unit: s1 }
  }
}

/** 点击门：osu! 游玩区的单位（px）与提示字的顶（px）。 */
export function osuResumeLayout(widthPx: number, heightPx: number): { readonly unit: number; readonly messageTop: number } {
  const unit = (Math.min(widthPx, (heightPx * 4) / 3) * 0.8) / 512
  // 游玩区高 384 单位、垂直居中；提示字顶在它的 0.4 处。
  return { unit, messageTop: heightPx / 2 - 192 * unit + 0.4 * 384 * unit }
}
