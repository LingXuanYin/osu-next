// 325：滑条体的蛇形出现与收回，照官方 `SnakingSliderBody.UpdateProgress`（pinned-b11b274d 的 `osu.Game.Rulesets.Osu/Skinning/SnakingSliderBody.cs:73-100`）。
// 结果是路径进度的一段 [start, end]（0..1，按路径弧长）：`engine/smoothPath.ts` 的 `smoothPathSubPath` 把它切成子路径，画的就是这一段。
// 进度换算照 `IHasPathWithRepeats.cs:33-48`（`ProgressAt` / `SpanAt`）。纯计算，不碰 Pixi，node 单测直接测。

/** 命中后滑条体的淡出时长（`DrawableSlider.cs:361` 的 `Body.FadeOut(40)`，只在头打中且开着 SnakingOut 时）。 */
export const SLIDER_BODY_HIT_FADE_MS = 40

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/** `IHasPathWithRepeats.SpanAt`：`(int)(progress × SpanCount)`，不夹紧（progress = 1 时等于程数）。 */
export function spanAt(progress: number, spanCount: number): number {
  return Math.trunc(progress * spanCount)
}

/** `IHasPathWithRepeats.ProgressAt`：`progress × SpanCount` 的小数部分；第奇数程（往回走的那几程）翻过来取 `1 − p`。 */
export function progressAt(progress: number, spanCount: number): number {
  const p = (progress * spanCount) % 1
  return spanAt(progress, spanCount) % 2 === 1 ? 1 - p : p
}

export interface SliderSnakeInput {
  /** 谱面时刻（ms）。 */
  readonly timeMs: number
  readonly startTime: number
  readonly endTime: number
  /** `TimePreempt`：蛇形出现从 `startTime − preemptMs` 开始，时长 `preemptMs / 3`。 */
  readonly preemptMs: number
  /** 程数（官方 `SpanCount()`）。 */
  readonly spanCount: number
  /** 滑条头是否已打中（`HeadCircle.IsHit`）：没打中时完成度记 0，所以不收回。 */
  readonly headHit: boolean
  /** 设置 `sliderSnakingIn`（`OsuRulesetConfigManager.cs:20`，默认开）：关掉时出现瞬间全画。 */
  readonly snakingIn: boolean
  /** 设置 `sliderSnakingOut`（`OsuRulesetConfigManager.cs:21`，默认开）：关掉时收回不发生。 */
  readonly snakingOut: boolean
}

/** 蛇形的可见段，路径进度 [0, 1]，`start ≤ end`。 */
export interface SliderSnakeRange {
  start: number
  end: number
}

/**
 * 蛇形可见段（官方 `UpdateProgress`）。完成度 = 头打中才按时间算（`UpdateAfterChildren`），否则 0。
 * 蛇形出现：`end` 自 `startTime − preemptMs` 起按 `preemptMs / 3` 线性长到 1。
 * 最后一程（`span ≥ spanCount − 1`）：奇数程（往回走）留下 `[0, 球的进度]`，偶数程（往前走）留下 `[球的进度, 1]`，收回关掉时取整段。
 */
export function sliderSnakeRangeInto(out: SliderSnakeRange, o: SliderSnakeInput): void {
  const duration = o.endTime - o.startTime
  const completion = !o.headHit ? 0 : duration > 0 ? clamp01((o.timeMs - o.startTime) / duration) : 1

  let start = 0
  let end = !o.snakingIn ? 1 : o.preemptMs > 0 ? clamp01((o.timeMs - (o.startTime - o.preemptMs)) / (o.preemptMs / 3)) : 1

  const span = spanAt(completion, o.spanCount)
  if (span >= o.spanCount - 1) {
    const spanProgress = progressAt(completion, o.spanCount)
    if (Math.min(span, o.spanCount - 1) % 2 === 1) {
      start = 0
      end = o.snakingOut ? spanProgress : 1
    } else {
      start = o.snakingOut ? spanProgress : 0
    }
  }
  // 官方 `setRange`：p0 > p1 时交换。
  if (start > end) {
    const t = start
    start = end
    end = t
  }
  out.start = start
  out.end = end
}

/**
 * 命中后滑条体的额外淡出（官方 `DrawableSlider.UpdateHitStateTransforms`：`HeadCircle.IsHit && SnakingOut` 时 `Body.FadeOut(40)`，线性）。
 * 与整体的 240 ms 淡出（`missAlphaAt('sliderBody')`）相乘：体自己的 alpha 是两者之积。`hitAtMs` 取滑条结束时刻（结果的判定时刻）。
 */
export function sliderBodyHitFadeAlpha(timeMs: number, hitAtMs: number, headHit: boolean, snakingOut: boolean): number {
  if (!headHit || !snakingOut) return 1
  return 1 - clamp01((timeMs - hitAtMs) / SLIDER_BODY_HIT_FADE_MS)
}
