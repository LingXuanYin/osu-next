// 303：结算页统计面板的动效数值。出处都在参照树 `pinned-b11b274d`（`osu.Game/Screens/Ranking/`）：
//   - `Statistics/StatisticsPanel.cs`：淡入 350 `:315`、淡出 250 `:323`（都是 OutQuint）；
//   - `ResultsScreen.cs`：展开时卡移到 `SIDE_PADDING` 用 400 ms OutElasticQuarter（`:457`），背景 Gray 0.5 → 0.4 用 400 ms OutQuint（`:465`）；
//     收起时卡回位 250 ms OutElasticQuarter（`:481`），背景恢复 250 ms OutQuint（`:489`）。
// 几何（内距、项目间距、外框、标题与下划线）写在 `Results.svelte` 的 CSS 里，由 `tests/303-results-statistics.spec.ts` 的等值断言守着，这里不重复。
// 缓动写成 CSS：卡用 OutElasticQuarter，面板与压暗用 OutQuint，都是 `linear()` 采样（`design/officialEasing.ts` 的 `linearEasingCss`）。

import { linearEasingCss, outElasticQuarter, outQuint } from '../../design/officialEasing.ts'

/** 面板淡入 350 ms、淡出 250 ms。 */
export const PANEL_FADE_IN_MS = 350
export const PANEL_FADE_OUT_MS = 250

/** 卡展开 400 ms、收起 250 ms。 */
export const CARD_EXPAND_MS = 400
export const CARD_COLLAPSE_MS = 250

/** 背景压暗：展开 400 ms 到 Gray 0.4，收起 250 ms 回到 Gray 0.5。Gray 0.4 = Gray 0.5 × 0.8，即黑色遮罩 0.2。 */
export const BACKGROUND_DIM_OPEN_MS = 400
export const BACKGROUND_DIM_CLOSE_MS = 250
export const BACKGROUND_DIM_ALPHA = 0.2

/** OutElasticQuarter 的 CSS 写法：40 段的 `linear()`。 */
export const CARD_EASE_CSS = linearEasingCss(outElasticQuarter, 40)

/** OutQuint 的 CSS 写法（面板淡入淡出、背景压暗）：40 段的 `linear()`，与卡的写法一致。 */
export const FADE_EASE_CSS = linearEasingCss(outQuint, 40)
