// 342：判定线的动效（宽度与透明度随时间的曲线）。逐点照改前的画面算，改前的画面是线性的。
// 替换掉的是 `HitErrorMeter.svelte` 原来的三组 CSS 关键帧：
//   `line-width`（5100 ms）：0% scaleX(0)；1.9608%（≈100 ms）scaleX(1)；100% scaleX(0)。
//   `line-alpha`（5100 ms）：0% opacity 0；1.9608% opacity 0.6；100% opacity 0。
//   `line-quick`（100 ms）：opacity 0.6 → 0，宽度不动（被挤掉的线）。
// 关键帧里写的是 `animation-timing-function: var(--ease-out-quint)` / `var(--ease-in-quint)`，但浏览器里这两段实际按线性走（`tests/342-hit-error-canvas.spec.ts` 的 B 用同样的关键帧量过，读数在报告里）。
// 官方 `Easing.OutQuint` / `InQuint` 与 app.css 的本意是那两条四次方的缓动：改成它们会改变画面，取哪一种由所有者定，这一步不改。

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
    const p = age / LINE_IN_MS
    out.scaleX = p
    out.alpha = LINE_PEAK_ALPHA * p
    return out
  }
  const p = (age - LINE_IN_MS) / (LINE_LIFE_MS - LINE_IN_MS)
  out.scaleX = 1 - p
  out.alpha = LINE_PEAK_ALPHA * (1 - p)
  return out
}
