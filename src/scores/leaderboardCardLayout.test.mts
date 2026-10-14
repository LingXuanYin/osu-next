// 43p（DEBTS D80）：排行榜成绩卡的版式数字与四档响应规则。官方出处逐条见 `leaderboardCardLayout.ts` 头注释
// （`BeatmapLeaderboardWedge.cs`、`BeatmapLeaderboardScore.cs`，`pinned-b11b274d`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CARD_CORNER_RADIUS_UNITS,
  CARD_HEIGHT_UNITS,
  CARD_SPACING_UNITS,
  COMPACT_STATISTICS_SCALE,
  ENTRANCE_DURATION_MS,
  ENTRANCE_FIRST_DELAY_MS,
  ENTRANCE_START_OFFSET_UNITS,
  ENTRANCE_STEP_MS,
  EXIT_DURATION_MS,
  EXIT_SHIFT_UNITS,
  EXIT_STEP_MS,
  EXPANDED_RIGHT_CONTENT_WIDTH_UNITS,
  FADE_BOTTOM_EDGE_ALPHA,
  FADE_BOTTOM_LENGTH_UNITS,
  FADE_TOP_LENGTH_UNITS,
  GRADE_WIDTH_UNITS,
  HIT_SLOP_UNITS,
  HOVER_TRANSITION_MS,
  LIST_PADDING_BOTTOM_UNITS,
  LIST_PADDING_LEFT_UNITS,
  LIST_SHEAR,
  LIST_PADDING_TOP_UNITS,
  LOADING_SHOW_DELAY_MS,
  PLACEHOLDER_FADE_MS,
  PLACEHOLDER_SCALE_MS,
  PLACEHOLDER_START_SCALE,
  RANK_LABEL_WIDTH_UNITS,
  RIGHT_CONTENT_WIDTH_UNITS,
  STATISTICS_COMPACT_MIN_WIDTH_UNITS,
  STATISTICS_REGULAR_MIN_WIDTH_UNITS,
  USERNAME_MIN_WIDTH_UNITS,
  WEDGE_FADE_MS,
  bottomFadeActive,
  bottomPaddingUnits,
  cardDisplayMode,
  cardTopUnits,
  cardWidthUnits,
  entranceDelayMs,
  exitDelayMs,
  leaderboardCssVars,
  scrollContentHeightUnits,
} from './leaderboardCardLayout.ts'

test('版式数字逐个等于官方常量（出处见头注释）', () => {
  assert.equal(CARD_HEIGHT_UNITS, 50) // BeatmapLeaderboardScore.cs:46
  assert.equal(CARD_SPACING_UNITS, 4) // BeatmapLeaderboardWedge.cs:44
  assert.equal(LIST_PADDING_TOP_UNITS, 5) // BeatmapLeaderboardWedge.cs:123
  assert.equal(LIST_PADDING_LEFT_UNITS, 80) // BeatmapLeaderboardWedge.cs:125
  assert.equal(LIST_PADDING_BOTTOM_UNITS, 150) // BeatmapLeaderboardWedge.cs:128 = HEIGHT * 3
  assert.equal(CARD_CORNER_RADIUS_UNITS, 10) // BeatmapLeaderboardScore.cs:91
  assert.equal(RANK_LABEL_WIDTH_UNITS, 40) // :89
  assert.equal(GRADE_WIDTH_UNITS, 35) // :85
  assert.equal(RIGHT_CONTENT_WIDTH_UNITS, 170) // :493
  assert.equal(EXPANDED_RIGHT_CONTENT_WIDTH_UNITS, 200) // :84
  assert.equal(USERNAME_MIN_WIDTH_UNITS, 120) // :86
  assert.equal(STATISTICS_REGULAR_MIN_WIDTH_UNITS, 165) // :87
  assert.equal(STATISTICS_COMPACT_MIN_WIDTH_UNITS, 90) // :88
  assert.equal(HOVER_TRANSITION_MS, 200) // :92
  assert.equal(ENTRANCE_FIRST_DELAY_MS, 200) // BeatmapLeaderboardWedge.cs:322
  assert.equal(ENTRANCE_STEP_MS, 30) // :358
  assert.equal(ENTRANCE_DURATION_MS, 300) // :338-339
  assert.equal(ENTRANCE_START_OFFSET_UNITS, -20) // :336
  assert.equal(WEDGE_FADE_MS, 300) // :208-216
  assert.equal(LOADING_SHOW_DELAY_MS, 250) // :429
  assert.equal(PLACEHOLDER_FADE_MS, 300) // :450
  assert.equal(PLACEHOLDER_SCALE_MS, 900) // :449
  assert.equal(PLACEHOLDER_START_SCALE, 0.8) // :449
  assert.equal(COMPACT_STATISTICS_SCALE, 0.8) // BeatmapLeaderboardScore.cs:588
  assert.equal(HIT_SLOP_UNITS, 2) // BeatmapLeaderboardScore.cs:126 = SPACING_BETWEEN_SCORES / 2
  assert.equal(EXIT_DURATION_MS, 120) // BeatmapLeaderboardWedge.cs:395-396
  assert.equal(EXIT_SHIFT_UNITS, -10) // :395
  assert.equal(EXIT_STEP_MS, 20) // :401-402
  assert.equal(FADE_TOP_LENGTH_UNITS, 50) // :459,464 = HEIGHT
})

test('四档阈值：525 / 485 / 410 是官方四个常数相加的结果，边界两侧各取一点', () => {
  // :598 120 + 165 + 200 + 40 = 525；:601 120 + 165 + 200 = 485；:604 120 + 90 + 200 = 410
  assert.equal(cardDisplayMode(525), 'full')
  assert.equal(cardDisplayMode(524.99), 'regular')
  assert.equal(cardDisplayMode(485), 'regular')
  assert.equal(cardDisplayMode(484.99), 'compact')
  assert.equal(cardDisplayMode(410), 'compact')
  assert.equal(cardDisplayMode(409.99), 'minimal')
  assert.equal(cardDisplayMode(0), 'minimal')
  assert.equal(cardDisplayMode(10_000), 'full')
})

test('阈值用的是 200（Classic 宽），不是本站默认的 170：官方 getCurrentDisplayMode 就是这样写的', () => {
  // 若误用 170，Regular 的下界会变成 455。
  assert.equal(cardDisplayMode(470), 'compact')
})

test('卡片宽 = 列表宽 − 左内边距 80；没有可靠的单位就是 NaN 而不是瞎猜', () => {
  assert.equal(cardWidthUnits(675, 1), 595)
  assert.equal(cardWidthUnits(540, 0.9), 520)
  assert.ok(Number.isNaN(cardWidthUnits(540, 0)))
  assert.ok(Number.isNaN(cardWidthUnits(540, -1)))
  assert.ok(Number.isNaN(cardWidthUnits(Number.NaN, 1)))
})

test('进场延迟：首张 200 ms，每张 +30 ms（BeatmapLeaderboardWedge.cs:322,358）', () => {
  assert.equal(entranceDelayMs(0), 200)
  assert.equal(entranceDelayMs(1), 230)
  assert.equal(entranceDelayMs(9), 470)
})

test('卡片纵向间距：d.Y = (50 + 4) * i（BeatmapLeaderboardWedge.cs:327）', () => {
  assert.equal(cardTopUnits(0), 0)
  assert.equal(cardTopUnits(1), 54)
  assert.equal(cardTopUnits(10), 540)
})

test('滚动内容总高：上 5 + 卡片 + 下 150；末尾不留间距', () => {
  assert.equal(scrollContentHeightUnits(0), 155)
  assert.equal(scrollContentHeightUnits(1), 5 + 50 + 150)
  assert.equal(scrollContentHeightUnits(3), 5 + (54 * 2 + 50) + 150)
})

test('CSS 自定义属性：每个数字都写出来，且与常量同值', () => {
  const css = leaderboardCssVars()
  const map = new Map(css.split(';').map((entry) => entry.split(':') as [string, string]))
  assert.equal(map.get('--lb-card-h'), '50')
  assert.equal(map.get('--lb-card-gap'), '4')
  assert.equal(map.get('--lb-pad-top'), '5')
  assert.equal(map.get('--lb-pad-left'), '80')
  assert.equal(map.get('--lb-pad-bottom'), '150')
  assert.equal(map.get('--lb-radius'), '10')
  assert.equal(map.get('--lb-rank-w'), '40')
  assert.equal(map.get('--lb-grade-w'), '35')
  assert.equal(map.get('--lb-right-w'), '170')
  assert.equal(map.get('--lb-hover-ms'), '200ms')
  assert.equal(map.get('--lb-in-delay0'), '200ms')
  assert.equal(map.get('--lb-in-step'), '30ms')
  assert.equal(map.get('--lb-in-ms'), '300ms')
  assert.equal(map.get('--lb-in-dx'), '-20')
  assert.equal(map.get('--lb-out-ms'), '120ms')
  assert.equal(map.get('--lb-out-step'), '20ms')
  assert.equal(map.get('--lb-out-dx'), '-10')
  assert.equal(map.get('--lb-hit-slop'), '2')
  assert.equal(map.get('--lb-fade-top-len'), '50')
  assert.equal(map.get('--lb-fade-bottom-len'), '25')
  assert.equal(map.get('--lb-fade-bottom-alpha'), '0.75')
  assert.equal(map.get('--lb-pop-ms'), '300ms')
  assert.equal(map.get('--lb-ph-fade-ms'), '300ms')
  assert.equal(map.get('--lb-ph-scale-ms'), '900ms')
  assert.equal(map.get('--lb-ph-scale0'), '0.8')
  assert.equal(map.get('--lb-compact-scale'), '0.8')
  assert.ok(!css.includes('undefined') && !css.includes('NaN'))
})

test('退场延迟：视口内第 i 张旧卡 +20 ms 递增（BeatmapLeaderboardWedge.cs:395,401-402）', () => {
  assert.equal(exitDelayMs(0), 0)
  assert.equal(exitDelayMs(1), 20)
  assert.equal(exitDelayMs(7), 140)
})

test('底部渐隐的取值由官方公式在最坏情形下导出：视口下沿透明度 1 - (d/H)(H-d)/H，d = H/2 时最小 0.75，渐隐带高 H/2', () => {
  const h = CARD_HEIGHT_UNITS
  const edgeAlpha = (d: number): number => 1 - (d / h) * ((h - d) / h) // Wedge.cs:490 的底顶点透明度沿卡片线性插值，取视口下沿那一点
  let minimum = 1
  let argmin = 0
  for (let d = 0; d <= h; d += 0.5) {
    const alpha = edgeAlpha(d)
    if (alpha < minimum) {
      minimum = alpha
      argmin = d
    }
  }
  assert.equal(minimum, FADE_BOTTOM_EDGE_ALPHA)
  assert.equal(argmin, FADE_BOTTOM_LENGTH_UNITS) // 渐隐带 = 此时露出的那半张卡
})

test('底部渐隐开关：最后一张卡的下沿到达或越过视口下沿就启用（Wedge.cs:471 的 >=）；滚到底（落进 150 留白）关闭', () => {
  // 8 张卡：最后一张下沿 = 5 + 54 · 7 + 50 = 433；视口 400。
  assert.equal(5 + cardTopUnits(7) + CARD_HEIGHT_UNITS, 433)
  assert.equal(bottomFadeActive(0, 400, 8), true) // 滚动中途之前：一开始就有一张被视口下沿截断
  assert.equal(bottomFadeActive(32, 400, 8), true) // 32 + 400 = 432 < 433
  assert.equal(bottomFadeActive(33, 400, 8), true) // 恰好 433 >= 433：官方是 >=，仍然启用
  assert.equal(bottomFadeActive(34, 400, 8), false) // 最后一张完整进入视口
  const maxScroll = scrollContentHeightUnits(8) - 400 // 滚到底
  assert.equal(maxScroll, 5 + 54 * 7 + 50 + 150 - 400)
  assert.equal(bottomFadeActive(maxScroll, 400, 8), false)
  // 卡少、一屏装得下：从不启用。
  assert.equal(bottomFadeActive(0, 400, 3), false)
  assert.equal(bottomFadeActive(0, 400, 0), false)
})

test('列表高度上限与底部留白由斜切位移反算（官方注释 BeatmapLeaderboardWedge.cs:124-128）', () => {
  const shear = 0.2 // OsuGame.cs:113
  // 卡片左沿 x(y) = 左内边距 - 0.2 · y（斜切原点在列表左上角）。要让视口内最低的那张卡的左沿不出列表左缘：y <= 80 / 0.2 = 400。
  const flushHeight = LIST_PADDING_LEFT_UNITS / shear
  assert.equal(flushHeight, 400)
  // 选歌页左列左边还有 12 个单位的屏幕边距（`--ss-edge`，OsuGame.cs:118）可以吃掉一部分位移：上限放宽到 (80 + 12) / 0.2。
  const maxViewportUnits = (LIST_PADDING_LEFT_UNITS + 12) / shear
  assert.equal(maxViewportUnits, 460)
  // 滚到底时最后一张的下沿在 H - P：其左沿不出缘要求 P >= H - 400。上限 460 时只需要 60，官方的 3 × 50 = 150 绰绰有余；
  // 官方这个留白保证到 H <= 400 + 150 = 550。
  assert.equal(maxViewportUnits - flushHeight, 60)
  assert.ok(maxViewportUnits - flushHeight <= LIST_PADDING_BOTTOM_UNITS)
  assert.equal(flushHeight + LIST_PADDING_BOTTOM_UNITS, 550)
})

test('下边距反算：官方 150 是下限；视口高到 (80 + edge) / 0.2 + 150 之前它够用，再高才按斜切位移加大', () => {
  assert.equal(LIST_SHEAR, 0.2) // OsuGame.cs:113
  // 没有宿主边距：视口 ≤ 400 + 150 = 550 时 150 够。
  assert.equal(bottomPaddingUnits(300, 0), 150)
  assert.equal(bottomPaddingUnits(550, 0), 150)
  assert.equal(bottomPaddingUnits(600, 0), 200)
  // 选歌页左列有 12 单位屏幕边距：视口 ≤ (80 + 12) / 0.2 + 150 = 610 时 150 够。
  assert.equal(bottomPaddingUnits(460, 12), 150)
  assert.equal(bottomPaddingUnits(610, 12), 150)
  assert.equal(bottomPaddingUnits(660, 12), 200)
  // 反过来验证：滚到底时最后一张卡的左沿落在 -edge 上（不被裁）。
  const viewport = 800
  const padding = bottomPaddingUnits(viewport, 12)
  const leftEdgeOfLastCard = LIST_PADDING_LEFT_UNITS - LIST_SHEAR * (viewport - padding)
  assert.ok(Math.abs(leftEdgeOfLastCard - -12) < 1e-9)
  // 非有限入参（还没量出来）退回官方常数。
  assert.equal(bottomPaddingUnits(Number.NaN, 12), 150)
  // 边距为负当 0。
  assert.equal(bottomPaddingUnits(600, -5), 200)
})
