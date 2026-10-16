// 36c 2a：背景 / 故事板共用的「dim 与模糊过渡」数值模型（纯函数，无 Pixi、无 DOM）。
//
// 官方对照（`pinned-b11b274d`）：
//   - `osu.Game/Graphics/Containers/UserDimContainer.cs:101-106`
//       `dimContent.FadeColour(OsuColour.Gray(1f - DimLevel), BACKGROUND_FADE_DURATION, Easing.OutQuint)`
//     dim 是对内容的**颜色相乘**（灰阶标量），不是叠一层黑色，也不是缓冲组。
//   - `osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs:202`
//       `Background?.BlurTo(blurTarget, BACKGROUND_FADE_DURATION, Easing.OutQuint)`
//   - 缓动是 osu-framework 的 `Easing.OutQuint`，本仓 `src/storyboard/easing.ts` 已逐字移植（序号 13），
//     这里复用 `applyEasing(13, t)`，不再写第二份。
//   - 新的过渡从**当前值**起步（官方 `TransformTo` 的起点是该成员在新过渡开始那一刻的值）。
//
// 时间轴只由调用方传入的 `nowMs` 决定，本文件不读任何时钟。

import { applyEasing } from '../../storyboard/easing.ts'

/** `Easing.OutQuint` 在 `easing.ts` 里的序号（`osu.Framework/Graphics/Easing.cs` 声明顺序）。 */
export const EASING_OUT_QUINT = 13

/** 一个会按官方 OutQuint 过渡的标量。 */
export class Tween {
  #from: number
  #to: number
  #startMs = 0
  #durationMs = 0

  constructor(initial: number) {
    this.#from = initial
    this.#to = initial
  }

  /** 当前过渡的目标值（没有过渡时就是当前值）。 */
  get target(): number {
    return this.#to
  }

  /** `nowMs` 这一刻的值。过渡结束后**恰好**等于目标值（不是「近似等于」），缓存键可以直接比相等。 */
  valueAt(nowMs: number): number {
    if (this.#durationMs <= 0) return this.#to
    const t = (nowMs - this.#startMs) / this.#durationMs
    if (t >= 1) return this.#to
    if (t <= 0) return this.#from
    return this.#from + (this.#to - this.#from) * applyEasing(EASING_OUT_QUINT, t)
  }

  /** 这一刻过渡是否还没走完。 */
  isRunning(nowMs: number): boolean {
    return this.#durationMs > 0 && nowMs - this.#startMs < this.#durationMs
  }

  /**
   * 以 `nowMs` 的当前值为起点，向 `to` 过渡 `durationMs`。目标不变时什么也不做（官方只在
   * 绑定值**变化**时才发起过渡，`UpdateVisuals` 不会被逐帧调用）。`durationMs <= 0` 等价于立即到位。
   */
  retarget(to: number, nowMs: number, durationMs: number): void {
    if (to === this.#to) return
    this.#from = this.valueAt(nowMs)
    this.#to = to
    this.#startMs = nowMs
    this.#durationMs = durationMs // ≤ 0 在 valueAt / isRunning 里都按「立即到位」处理
  }

  /** 立即到位（官方首次 `BlurTo(…, 0, …)` / 不带过渡的初值）。 */
  snap(value: number): void {
    this.#to = value
    this.#durationMs = 0
  }
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/**
 * dim 值（0..1，= `DimLevel`）→ Pixi `tint`（0xRRGGBB）。灰阶 = `1 - dim`，逐通道相同，
 * 对应官方 `OsuColour.Gray(1f - DimLevel)`。8 位量化：乘数误差 ≤ 0.5/255，输出误差 ≤ 0.5 LSB。
 */
export function dimToTint(dim: number): number {
  const g = Math.round((1 - clamp01(dim)) * 255)
  return (g << 16) | (g << 8) | g
}
