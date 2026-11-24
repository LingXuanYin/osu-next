// 342：判定线的动效（宽度与透明度随时间的曲线）。替换掉的是 `HitErrorMeter.svelte` 原来的三组 CSS 关键帧，逐点照它们算：
//   `line-width`（5100 ms）：0% scaleX(0) 缓动 --ease-out-quint；1.9608%（≈100 ms）scaleX(1) 缓动 --ease-in-quint；100% scaleX(0)。
//   `line-alpha`（5100 ms）：0% opacity 0 缓动 --ease-out-quint；1.9608% opacity 0.6 线性；100% opacity 0。
//   `line-quick`（100 ms，线性）：opacity 0.6 → 0，宽度不动（被挤掉的线）。
// 缓动取 `app.css` 里的三次贝塞尔（`cubicBezier` 与浏览器的解法一致：先解 x 得到 s，再取 y(s)），不取 `officialEasing.ts` 的多项式：
// 这次改写的验收是「与改前一致」，改前的曲线就是这两条贝塞尔。官方 `Easing.OutQuint` / `InQuint` 与它们的差写在报告里。

/** CSS `cubic-bezier(x1, y1, x2, y2)` 的 y(x)：先解 x(s) = x 得到 s，再取 y(s)（二分，精度远高于画面需要）。 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sampleX = (s: number): number => ((ax * s + bx) * s + cx) * s
  const sampleY = (s: number): number => ((ay * s + by) * s + cy) * s
  return (x: number): number => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    let s = x
    for (let i = 0; i < 60; i++) {
      const err = sampleX(s) - x
      if (Math.abs(err) < 1e-9) break
      if (err > 0) hi = s
      else lo = s
      s = (lo + hi) / 2
    }
    return sampleY(s)
  }
}

/** `app.css` 的 `--ease-out-quint`。 */
export const EASE_OUT_QUINT = cubicBezier(0.23, 1, 0.32, 1)
/** `app.css` 的 `--ease-in-quint`。 */
export const EASE_IN_QUINT = cubicBezier(0.755, 0.05, 0.855, 0.06)

/** 淡入时长（`--duration-judgement-line-in`，同模型的 `LINE_FADE_IN_MS`）。 */
export const LINE_IN_MS = 100
/** 完整寿命（淡入 + 淡出，同模型的 `LINE_FADE_IN_MS + LINE_FADE_OUT_MS`）。 */
export const LINE_LIFE_MS = 5100
/** 快淡时长（模型的 `QUICK_FADE_MS`）。 */
export const QUICK_FADE_MS = 100
/** 峰值透明度（`line-alpha` 的 1.9608% 关键帧）。 */
export const LINE_PEAK_ALPHA = 0.6

/** 一条线这一刻的宽度（相对列宽的倍数）与透明度。 */
export interface LineLook {
  scaleX: number
  alpha: number
}

/**
 * 把这一刻一条线的 `scaleX` 与 `alpha` 写进 `out`。不建对象：一帧里每条线都要算一遍。
 * 快淡的判断与模型一致：寿命短于完整寿命（`endMs − startMs < LINE_LIFE_MS`）就是快淡；快淡从 `endMs − QUICK_FADE_MS` 开始（`pushLine` 把 `endMs` 设成「挤掉的那一刻 + 100」）。
 * 快淡不重新从当前透明度接着淡，而是从 0.6 起算、宽度回到 1：CSS 里换了动画名就从头开始，这里照做（改前的画面就是这样）。
 */
export function lineLookInto(out: LineLook, nowMs: number, startMs: number, endMs: number): LineLook {
  if (endMs - startMs < LINE_LIFE_MS) {
    const p = (nowMs - (endMs - QUICK_FADE_MS)) / QUICK_FADE_MS
    out.scaleX = 1
    out.alpha = p <= 0 ? LINE_PEAK_ALPHA : p >= 1 ? 0 : LINE_PEAK_ALPHA * (1 - p)
    return out
  }
  const age = nowMs - startMs
  if (age <= 0 || age >= LINE_LIFE_MS) {
    out.scaleX = 0
    out.alpha = 0
    return out
  }
  if (age < LINE_IN_MS) {
    const e = EASE_OUT_QUINT(age / LINE_IN_MS)
    out.scaleX = e
    out.alpha = LINE_PEAK_ALPHA * e
    return out
  }
  const p = (age - LINE_IN_MS) / (LINE_LIFE_MS - LINE_IN_MS)
  out.scaleX = 1 - EASE_IN_QUINT(p)
  out.alpha = LINE_PEAK_ALPHA * (1 - p)
  return out
}
