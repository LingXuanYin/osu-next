// 303：结算页统计面板的数值。出处都在参照树 `pinned-b11b274d`（`osu.Game/Screens/Ranking/`）：
//   - `Statistics/StatisticsPanel.cs`：内距 `:66-81`（左 = 成绩卡宽 + 两侧内距，右 = 两侧内距，上 = 顶层高，下 15）、项目流间距 `:159`（30, 10）、
//     淡入 350 `:315`、淡出 250 `:323`（都是 OutQuint）、`:34` SIDE_PADDING；
//   - `ScorePanel.cs`：成绩卡宽 `:41`、顶层高 `:51`；
//   - `ResultsScreen.cs:440-492`：展开 卡移到 `SIDE_PADDING` 用 400 ms OutElasticQuarter（`:457`），背景 Gray 0.5 → 0.4 用 400 ms OutQuint（`:465`）；
//     收起 卡回位 250 ms OutElasticQuarter（`:481`），背景恢复 250 ms OutQuint（`:489`）；
//   - `Statistics/StatisticItemContainer.cs`：外框内距 5（`:28`）、圆角 10（`:35`）、内容内距 20、上 45（`:60`）；
//     `Statistics/StatisticItemHeader.cs`：标题左右外边距 10、上 5、下 20（`:43-48`），下划线高 2、距文字 4（`:58-62`）。
// 卡与面板的缓动写成 CSS：OutQuint 用 `--ease-out-quint` 同一条三次贝塞尔（`app.css`），OutElasticQuarter 按官方公式取 40 段（`design/officialEasing.ts`）。

import { outElasticQuarter, linearEasingCss } from '../../design/officialEasing.ts'

/** 成绩卡宽（`ScorePanel.cs:41` EXPANDED_WIDTH）。 */
export const EXPANDED_WIDTH_U = 360

/** 统计面板两侧内距（`StatisticsPanel.cs:34` SIDE_PADDING）。卡展开后停在这个左缘。 */
export const SIDE_PADDING_U = 30

/** 统计面板的内距（单位 u）：左 = 成绩卡宽 + 两侧内距（`:71`），右 = 两侧内距（`:72`），上 = 顶层高 53（`:73`），下 15（`:74`）。 */
export const STATISTICS_PANEL_PADDING_U = { left: 420, right: 30, top: 53, bottom: 15 } as const

/** 项目之间的间距：官方 `FillFlowContainer.Spacing = (30, 10)`（`:159`），竖向 10；项目是整行宽，横向不生效。 */
export const ITEM_GAP_U = 10

/** 项目外框的外边距（官方 `StatisticItemContainer` 的 `Padding = 5`，`:28`）：外框之间实际的距离是 5 + 10 + 5。 */
export const ITEM_OUTER_MARGIN_U = 5

/** 项目外框的内距（官方内层 `Container` 的 `Padding = 5`，`StatisticItemContainer.cs:50`）。 */
export const ITEM_PADDING_U = 5

/** 项目外框的圆角（官方 `CornerRadius = 10`，`:35`）。 */
export const ITEM_RADIUS_U = 10

/** 项目内容的内距（官方 `Padding = new MarginPadding(20) { Top = 45 }`，`:60`）。 */
export const ITEM_CONTENT_PADDING_U = { top: 45, sides: 20, bottom: 20 } as const

/** 标题（官方 `StatisticItemHeader.cs:43-48`、`:58-62`）：左右外边距 10、上 5、下 20；下划线高 2、距文字 4。 */
export const STATISTIC_HEADER = { marginHorizontal: 10, marginTop: 5, marginBottom: 20, underlineHeight: 2, underlineGap: 4 } as const

/** 面板淡入 350 ms、淡出 250 ms（OutQuint）。 */
export const PANEL_FADE_IN_MS = 350
export const PANEL_FADE_OUT_MS = 250

/** 卡展开 400 ms、收起 250 ms（OutElasticQuarter）。 */
export const CARD_EXPAND_MS = 400
export const CARD_COLLAPSE_MS = 250

/** 背景压暗：展开时 400 ms 到 Gray 0.4，收起时 250 ms 回到 Gray 0.5（OutQuint）。Gray 0.4 相当于 Gray 0.5 再乘 0.8，即黑色遮罩 0.2。 */
export const BACKGROUND_DIM_OPEN_MS = 400
export const BACKGROUND_DIM_CLOSE_MS = 250
export const BACKGROUND_DIM_ALPHA = 1 - 0.4 / 0.5

/** OutQuint 的 CSS 写法（与 `app.css` 的 `--ease-out-quint` 同一条）。 */
export const OUT_QUINT_CSS = 'cubic-bezier(0.23, 1, 0.32, 1)'

/** OutElasticQuarter 的 CSS 写法：40 段的 `linear()`。 */
export const CARD_EASE_CSS = linearEasingCss(outElasticQuarter, 40)
