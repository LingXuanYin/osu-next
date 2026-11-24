// 342：判定线的动效（宽度与透明度随时间的曲线）。按官方 `BarHitErrorMeter.cs`（b11b274）的缓动与时长写：
//   - 淡入 100 ms：透明度 `FadeTo(0.6, 100, OutQuint)`（:479）、宽度 `ResizeWidthTo(1, 100, OutQuint)`（:480）；
//   - 淡出 5000 ms：透明度 `FadeOut(5000)`（:482）未给缓动，框架默认 `Easing.None`，即线性
//     （`osu.Framework/Graphics/TransformSequenceExtensions.cs:67`）；宽度 `ResizeWidthTo(0, 5000, InQuint)`（:483）；
//   - 挤掉（超出 `max_concurrent_judgements` = 50，:52）：`ClearTransforms()`（:417）之后 `FadeOut(100)`（:418）：
//     宽度冻结在挤掉那一刻，透明度从那一刻的值线性淡到 0（`osu.Framework/Graphics/TransformableExtensions.cs:307`，默认线性）。
// OutQuint = 1 − (1 − t)⁵，InQuint = t⁵：`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:81-85`。
// 改前是 CSS 关键帧，写的是 `var(--ease-out-quint)` / `var(--ease-in-quint)`，但本机浏览器里这两段实际按线性走（见 B 的报告）；这里改成官方的曲线。

/** 淡入时长（`:472`）。 */
export const LINE_IN_MS = 100
/** 完整寿命：淡入 100 ms + 淡出 5000 ms（`:473`，`.Expire()` 在序列之后，`:484`）。 */
export const LINE_LIFE_MS = 5100
/** 挤掉之后的快淡时长（`:410`）。 */
export const QUICK_FADE_MS = 100
/** 峰值透明度（`:479`，`FadeTo(0.6f, …)`）。 */
export const LINE_PEAK_ALPHA = 0.6

/** 一条线这一刻的宽度（相对列宽的倍数）与透明度。 */
export interface LineLook {
  scaleX: number
  alpha: number
}

/** OutQuint（`DefaultEasingFunction.cs:84-85`）：`--t⁵ + 1` 即 1 − (1 − t)⁵。 */
function outQuint(t: number): number {
  return 1 - (1 - t) ** 5
}

/** InQuint（`DefaultEasingFunction.cs:81-82`）：t⁵。 */
function inQuint(t: number): number {
  return t ** 5
}

/** 正常寿命里，年龄 `age`（ms，从线出现算起）时的宽度与透明度。 */
function lookAtAge(out: LineLook, age: number): LineLook {
  if (age <= 0 || age >= LINE_LIFE_MS) {
    out.scaleX = 0
    out.alpha = 0
    return out
  }
  if (age < LINE_IN_MS) {
    const q = outQuint(age / LINE_IN_MS)
    out.scaleX = q
    out.alpha = LINE_PEAK_ALPHA * q
    return out
  }
  const p = (age - LINE_IN_MS) / (LINE_LIFE_MS - LINE_IN_MS)
  out.scaleX = 1 - inQuint(p)
  out.alpha = LINE_PEAK_ALPHA * (1 - p)
  return out
}

/** 挤掉那一刻的值：临时用，不建对象（一帧里每条线都要算）。 */
const frozen: LineLook = { scaleX: 0, alpha: 0 }

/**
 * 把这一刻一条线的 `scaleX` 与 `alpha` 写进 `out`。
 * `evictedMs` 缺省：正常寿命，宽度与透明度按官方曲线走。有值：这条线在那一刻被挤掉（`:417-418`）：宽度冻结在那一刻的值，
 * 透明度从那一刻的值线性淡到 0，共 `QUICK_FADE_MS`；不从满宽、0.6 重开。
 */
export function lineLookInto(out: LineLook, nowMs: number, startMs: number, evictedMs?: number): LineLook {
  if (evictedMs === undefined || nowMs < evictedMs) return lookAtAge(out, nowMs - startMs)
  lookAtAge(frozen, evictedMs - startMs)
  const q = (nowMs - evictedMs) / QUICK_FADE_MS
  out.scaleX = frozen.scaleX
  out.alpha = q >= 1 ? 0 : frozen.alpha * (1 - q)
  return out
}
