// 303：结算页统计面板的数值。官方出处均在参照树 `pinned-b11b274d`：
//   - `osu.Game/Screens/Ranking/Statistics/StatisticsPanel.cs`：默认隐藏 `:45`、内距 `:66-81`、项目流间距 `:159`、淡入 350 / 淡出 250（OutQuint，`:315`、`:323`）；
//   - `osu.Game/Screens/Ranking/ScorePanel.cs`：成绩卡宽 `:41`、顶层高 53 `:51`；
//   - `osu.Game/Screens/Ranking/ResultsScreen.cs`：展开 / 收起 `:440-492`（卡 400 / 250 ms OutElasticQuarter，背景 Gray 0.5 ↔ 0.4）；
//   - `osu.Game/Screens/Ranking/Statistics/StatisticItemContainer.cs`、`StatisticItemHeader.cs`：项目的外框、标题与下划线。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outElasticQuarter, outQuint } from '../../design/officialEasing.ts'
import {
  BACKGROUND_DIM_ALPHA,
  BACKGROUND_DIM_CLOSE_MS,
  BACKGROUND_DIM_OPEN_MS,
  CARD_COLLAPSE_MS,
  CARD_EASE_CSS,
  CARD_EXPAND_MS,
  EXPANDED_WIDTH_U,
  ITEM_GAP_U,
  ITEM_OUTER_MARGIN_U,
  ITEM_PADDING_U,
  ITEM_RADIUS_U,
  OUT_QUINT_CSS,
  PANEL_FADE_IN_MS,
  PANEL_FADE_OUT_MS,
  SIDE_PADDING_U,
  STATISTICS_PANEL_PADDING_U,
  STATISTIC_HEADER,
} from './statisticsPanel.ts'

test('面板内距：左 = 成绩卡宽 + 两侧内距（420），右 = 两侧内距（30），上 = 顶层高（53），下 = 15', () => {
  assert.equal(EXPANDED_WIDTH_U, 360)
  assert.equal(SIDE_PADDING_U, 30)
  assert.deepEqual(STATISTICS_PANEL_PADDING_U, { left: 420, right: 30, top: 53, bottom: 15 })
  assert.equal(STATISTICS_PANEL_PADDING_U.left, EXPANDED_WIDTH_U + SIDE_PADDING_U * 2)
})

test('时长：面板淡入 350、淡出 250；卡展开 400、收起 250；背景压暗 400、恢复 250', () => {
  assert.equal(PANEL_FADE_IN_MS, 350)
  assert.equal(PANEL_FADE_OUT_MS, 250)
  assert.equal(CARD_EXPAND_MS, 400)
  assert.equal(CARD_COLLAPSE_MS, 250)
  assert.equal(BACKGROUND_DIM_OPEN_MS, 400)
  assert.equal(BACKGROUND_DIM_CLOSE_MS, 250)
})

test('背景：Gray 0.5 → 0.4 相当于再乘 0.8，即黑色遮罩 0.2', () => {
  assert.ok(Math.abs(BACKGROUND_DIM_ALPHA - (1 - 0.4 / 0.5)) < 1e-9)
})

test('缓动：卡用 OutElasticQuarter（`linear()` 采样值对得上官方公式），面板用 OutQuint', () => {
  assert.equal(OUT_QUINT_CSS, 'cubic-bezier(0.23, 1, 0.32, 1)')
  assert.ok(CARD_EASE_CSS.startsWith('linear(') && CARD_EASE_CSS.endsWith(', 1)'))
  // 40 段：下标 20 是 t = 0.5 的取样点（`linearEasingCss` 按段均分，首尾固定 0 与 1）。
  const points = CARD_EASE_CSS.slice('linear('.length, -1).split(', ').map(Number)
  assert.equal(points.length, 41)
  assert.ok(Math.abs(points[20]! - outElasticQuarter(0.5)) < 1e-3, `t=0.5 的取样 ${points[20]} 应等于官方公式 ${outElasticQuarter(0.5)}`)
  assert.ok(Math.abs(outQuint(0.5) - 0.96875) < 1e-9, 'OutQuint(0.5) 的参照值')
})

test('项目：流间距竖向 10（官方 Spacing (30, 10)），外框内距 5、圆角 10；标题内距 左右 10 / 上 5 / 下 20，下划线高 2、距文字 4', () => {
  assert.equal(ITEM_GAP_U, 10)
  assert.equal(ITEM_OUTER_MARGIN_U, 5, '外框之间实际的距离是 5 + 10 + 5 = 20')
  assert.equal(ITEM_PADDING_U, 5)
  assert.equal(ITEM_RADIUS_U, 10)
  assert.deepEqual(STATISTIC_HEADER, { marginHorizontal: 10, marginTop: 5, marginBottom: 20, underlineHeight: 2, underlineGap: 4 })
})
