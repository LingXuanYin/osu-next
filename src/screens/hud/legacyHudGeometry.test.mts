// 39i：旧版 HUD 各件的位置、缩放、边距与文字格式（官方 `LegacyScoreCounter.cs`、`LegacyAccuracyCounter.cs`、`LegacyDefaultComboCounter.cs`、`LegacyKeyCounterDisplay.cs`，
// 默认布局在 `LegacySkin.cs:426-470`、`OsuLegacySkinTransformer.cs:63-118`、`ManiaLegacySkinTransformer.cs:99-129`，`pinned-b11b274d`）。
// 期望值由官方常量独立手算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_ACCURACY,
  LEGACY_COMBO,
  LEGACY_SCORE,
  comboTextPivots,
  formatLegacyScore,
  keyCounterPlacement,
  LEGACY_KEY_COUNTER,
  legacyAccuracyPlacement,
  legacyLeaderboardLayout,
  legacySongProgressPlacement,
  maniaComboPlacement,
} from './legacyHudGeometry.ts'

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('分数文字：补零到 6 位（Standardised，GameplayScoreCounter.cs:30-38），不加千分位；超过 6 位原样', () => {
  assert.equal(formatLegacyScore(0), '000000')
  assert.equal(formatLegacyScore(123), '000123')
  assert.equal(formatLegacyScore(999999), '999999')
  assert.equal(formatLegacyScore(1234567), '1234567')
  assert.equal(formatLegacyScore(42.6), '000043', '取整后显示')
})

test('分数计数器：右上锚点与原点、缩放 0.96、水平边距 10（LegacyScoreCounter.cs:20-24）', () => {
  assert.deepEqual(LEGACY_SCORE.placement, { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: 0 }, scale: { x: 0.96, y: 0.96 } })
  assert.deepEqual(LEGACY_SCORE.margin, { top: 0, right: 10, bottom: 0, left: 10 })
})

test('准确率计数器：缩放 0.6 × 0.96，边距竖 9 / 横 17（LegacyAccuracyCounter.cs:17-21）；Y = 分数计数器绘制盒的下沿（LegacySkin.cs:431-434）', () => {
  assert.deepEqual(LEGACY_ACCURACY.margin, { top: 9, right: 17, bottom: 9, left: 17 })
  const placement = legacyAccuracyPlacement(48)
  near(placement.scale.x, 0.576)
  near(placement.scale.y, 0.576)
  assert.deepEqual(placement.anchor, { x: 1, y: 0 })
  assert.deepEqual(placement.origin, { x: 1, y: 0 })
  // 分数一行高 48，缩放 0.96：绘制盒的下沿在 46.08
  near(placement.position.y, 46.08)
  assert.equal(placement.position.x, 0)
})

test('连击计数器（osu / taiko）：左下锚点与原点、缩放 1.28、四边边距 10（LegacyDefaultComboCounter.cs:52-57）', () => {
  assert.deepEqual(LEGACY_COMBO.placement, { anchor: { x: 0, y: 1 }, origin: { x: 0, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1.28, y: 1.28 } })
  assert.deepEqual(LEGACY_COMBO.margin, { top: 10, right: 10, bottom: 10, left: 10 })
})

test('连击数字的缩放支点：显示值在 (0, 0.625 × 高 + 9)，大弹出副本在 (3, 同) —— 官方为了对齐 stable（LegacyDefaultComboCounter.cs:127-134）', () => {
  const p = comboTextPivots(40)
  assert.deepEqual(p.displayed, { x: 0, y: 0.625 * 40 + 9 })
  assert.deepEqual(p.popOut, { x: 3, y: 0.625 * 40 + 9 })
})

test('mania 连击：顶部居中锚点、中心原点、Y = ComboPosition；上行滚动换成底边锚点、Y 取反（LegacyManiaComboCounter.cs:107-125、ManiaLegacySkinTransformer.cs:105-110）', () => {
  assert.deepEqual(maniaComboPlacement(111, 'down'), { anchor: { x: 0.5, y: 0 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: 111 }, scale: { x: 1, y: 1 } })
  assert.deepEqual(maniaComboPlacement(111, 'up'), { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: -111 }, scale: { x: 1, y: 1 } })
  // Y 取绝对值再按方向定号：皮肤里写负数也一样
  assert.equal(maniaComboPlacement(-50, 'down').position.y, 50)
  assert.equal(maniaComboPlacement(-50, 'up').position.y, -50)
})

test('按键计数器（osu / catch）：中右锚点、右上原点、位置 (0, −40 × 1.6)（OsuLegacySkinTransformer.cs:65-73）', () => {
  assert.deepEqual(keyCounterPlacement(), { anchor: { x: 1, y: 0.5 }, origin: { x: 1, y: 0 }, position: { x: 0, y: -64 }, scale: { x: 1, y: 1 } })
})

test('旧版歌曲进度的位置：右上锚点、右中原点，X = −准确率盒宽 − 18，Y = 准确率盒上沿 + 盒高 / 2（LegacySkin.cs:436-444）', () => {
  // 手算：准确率盒（缩放后）宽 122.112、上沿 51.264、高 27.648 → X = −140.112，Y = 51.264 + 13.824 = 65.088
  const placement = legacySongProgressPlacement({ top: 51.264, width: 122.112, height: 27.648 })
  assert.deepEqual(placement.anchor, { x: 1, y: 0 })
  assert.deepEqual(placement.origin, { x: 1, y: 0.5 })
  near(placement.position.x, -140.112, 1e-9)
  near(placement.position.y, 65.088, 1e-9)
  assert.deepEqual(placement.scale, { x: 1, y: 1 })
})

test('排行榜（旧版容器）：catch / mania 是中左 X = 10，与连击高度无关（Catch…cs:69-73、Mania…cs:119-123）', () => {
  const centreLeft = { anchor: { x: 0, y: 0.5 }, origin: { x: 0, y: 0.5 }, position: { x: 10, y: 0 }, scale: { x: 1, y: 1 } }
  for (const mode of ['catch', 'mania'] as const) assert.deepEqual(legacyLeaderboardLayout({ mode, rulesetProvided: true, comboHeight: null }), { placement: centreLeft, height: null })
})

test('排行榜：玩法的旧版容器没被提供（`IsProvidingLegacyResources` 为假）时四个玩法的变换器都返回 null——旧版皮肤不给这个容器，调用方保留 Argon 的位置', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) assert.equal(legacyLeaderboardLayout({ mode, rulesetProvided: false, comboHeight: 40 }), null)
})

test('排行榜（osu 旧版容器）：左下锚点与原点，Y = −(连击高 × 1.56 + 20) × 1.28 − 185（观众名单的 185 先加）（OsuLegacySkinTransformer.cs:90-105）', () => {
  // 连击高 40：−(62.4 + 20) × 1.28 = −105.472，再 −185
  const layout = legacyLeaderboardLayout({ mode: 'osu', rulesetProvided: true, comboHeight: 40 })!
  assert.deepEqual(layout.placement.anchor, { x: 0, y: 1 })
  assert.deepEqual(layout.placement.origin, { x: 0, y: 1 })
  assert.equal(layout.placement.position.x, 10)
  near(layout.placement.position.y, -290.472, 1e-9)
  assert.equal(layout.height, null)
})

test('排行榜（taiko 旧版容器）：左下锚点，Y = −(连击高 × 1.56 + 20) × 1.28，高度改成 170（TaikoLegacySkinTransformer.cs:58-74）', () => {
  const layout = legacyLeaderboardLayout({ mode: 'taiko', rulesetProvided: true, comboHeight: 40 })!
  assert.equal(layout.placement.position.x, 10)
  near(layout.placement.position.y, -105.472, 1e-9)
  assert.equal(layout.height, 170)
})

test('排行榜：osu / taiko 的位置要连击的高；连击还是内置外观（没有高）返回 null，由调用方保留 Argon 的位置', () => {
  assert.equal(legacyLeaderboardLayout({ mode: 'osu', rulesetProvided: true, comboHeight: null }), null)
  assert.equal(legacyLeaderboardLayout({ mode: 'taiko', rulesetProvided: true, comboHeight: null }), null)
})

test('旧版按键计数器的几何（#10 A15，官方 f06789b、f5f9e91、3fe1c05 之后的 `LegacyKeyCounterDisplay.cs:31-47`、`LegacyKeyCounter.cs:18`、`:90`、`:106`）', () => {
  // 背景图 X = 1（原来没有 X）；键列 Y 7 → 7.35、间距 1.8 → 1.2、去掉 X = −1.5；按下缩放 0.75 → 0.8；每键 46 × 46；变换 160 ms
  assert.deepEqual(LEGACY_KEY_COUNTER, { backgroundX: 1, flowX: 0, flowY: 7.35, spacing: 1.2, keySize: 46, pressedScale: 0.8, transitionMs: 160 })
})
