// 43o（2b）：难度面板上的星级计数器 `StarCounter`（缩放 0.4）的纯函数部分。
//
// 官方 `osu.Game/Graphics/UserInterface/StarCounter.cs`（`pinned-b11b274d`）：
//   · 10 颗星（`StarCount = 10`），每颗 20 单位，间距 `star_spacing = 4`（`:29,141`）；难度面板里整体 `Scale = 0.4`（`PanelBeatmap.cs:158-163`）。
//   · 第 i 颗星的显示量 `getStarScale(i, value)`（`:99`）：`i + 1 <= value` ⇒ 1，否则在 [i, i+1] 上从 0 到 1 线性（`Interpolation.ValueAt(value, 0, 1, i, i + 1)`，
//     value < i 时夹到 0）。`DefaultStar.DisplayAt`（`:134-139`）：`scale = Lerp(min_star_scale = 0.4, 1, clamp(scale, 0, 1))`，**同一个值**既是
//     淡入的不透明度（`FadeTo(scale)`）又是图标的缩放（`Icon.ScaleTo(scale)`）。
// 动画（`AnimationDelay = 80` ms 的逐颗延迟、1000 ms OutElasticHalf）是像素层的时序，归 43n；这里只给终态。

export const STAR_COUNTER_COUNT = 10
/** 单颗星的边长（单位）、星间距（单位）、整体缩放：`StarCounter.cs:29,141`、`PanelBeatmap.cs:163`。 */
export const STAR_COUNTER_STAR_SIZE_UNITS = 20
export const STAR_COUNTER_SPACING_UNITS = 4
export const STAR_COUNTER_SCALE = 0.4
const MIN_STAR_SCALE = 0.4

/** 第 `index` 颗星（0 起）在计数值 `value` 下的显示量 ∈ [0.4, 1]（同时是不透明度与缩放）。 */
export function starCounterDisplay(index: number, value: number): number {
  let raw: number
  if (index + 1 <= value) raw = 1
  else raw = Math.max(0, Math.min(1, value - index)) // `Interpolation.ValueAt(value, 0, 1, index, index + 1)`，夹到 [0, 1]
  return MIN_STAR_SCALE + (1 - MIN_STAR_SCALE) * raw
}

/** 全部 `count` 颗星的显示量。非有限值（NaN）按 0 处理——不画出未定义的东西。 */
export function starCounterDisplays(value: number, count: number = STAR_COUNTER_COUNT): number[] {
  const v = Number.isFinite(value) ? value : 0
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push(starCounterDisplay(i, v))
  return out
}
