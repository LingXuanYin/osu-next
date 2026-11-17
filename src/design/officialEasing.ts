// 43u：osu-framework 的几条缓动（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`，`pinned-framework-2026.629.0`）。
// CSS 的三次贝塞尔画不出会过冲振荡的 OutElastic 系（见 `design/_tokens.css` 缓动一节的说明），这里按官方公式取样，
// 由 `linearEasingCss` 写成 CSS `linear()` 缓动函数交给过渡使用（Chromium 113+）。公式是机制，不是素材，可抄。

const ELASTIC_CONST = (2 * Math.PI) / 0.3 // `:13`
const ELASTIC_CONST2 = 0.3 / 4 // `:14`
const ELASTIC_OFFSET_FULL = Math.pow(2, -10) * Math.sin((1 - ELASTIC_CONST2) * ELASTIC_CONST)
const ELASTIC_OFFSET_HALF = Math.pow(2, -10) * Math.sin((0.5 - ELASTIC_CONST2) * ELASTIC_CONST) // `:24`

/** `Easing.OutElastic`（`:126-127`）。 */
export function outElastic(t: number): number {
  return Math.pow(2, -10 * t) * Math.sin((t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_FULL * t
}

/** `Easing.OutElasticHalf`（`:129-130`）。 */
export function outElasticHalf(t: number): number {
  return Math.pow(2, -10 * t) * Math.sin((0.5 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_HALF * t
}

// `:25`（49k：集合面板折角宽度，`PanelBeatmapSet.cs:182`）。
const ELASTIC_OFFSET_QUARTER = Math.pow(2, -10) * Math.sin((0.25 - ELASTIC_CONST2) * ELASTIC_CONST)

/** `Easing.OutElasticQuarter`（`:132-133`）。 */
export function outElasticQuarter(t: number): number {
  return Math.pow(2, -10 * t) * Math.sin((0.25 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_QUARTER * t
}

/** `Easing.OutQuint`。 */
export function outQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

/** `Easing.Out` / `Easing.OutQuad`（`:50-52`）。 */
export function outQuad(t: number): number {
  return t * (2 - t)
}

/** `Easing.In` / `Easing.InQuad`（`:46-48`）。 */
export function inQuad(t: number): number {
  return t * t
}

/** `Easing.OutCubic`（`DefaultEasingFunction.cs:62-63`：`--time * time * time + 1`）。 */
export function outCubic(t: number): number {
  return Math.pow(t - 1, 3) + 1
}

/** `Easing.OutQuart`（`:73-74`）。 */
export function outQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4)
}

/** `Easing.InQuint`（`:81-82`）。 */
export function inQuint(t: number): number {
  return t * t * t * t * t
}

/** `Easing.None`。 */
export function linearEase(t: number): number {
  return t
}

/** 把缓动函数取 `segments` 段（`segments + 1` 个点，首尾固定 0 与 1）写成 CSS `linear(...)`。 */
export function linearEasingCss(easing: (t: number) => number, segments: number): string {
  const points: string[] = ['0']
  for (let i = 1; i < segments; i++) points.push(String(Number(easing(i / segments).toFixed(4))))
  points.push('1')
  return `linear(${points.join(', ')})`
}
