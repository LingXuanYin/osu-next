// #10 A15：旧版横条误差条（官方 `LegacyBarHitErrorMeter.cs`，de07bcf、b45c1a2、06f2949 之后，`2026.1204.0-tachyon`）的模型。期望值从官方常量手算：
//   - 高 = 3 × 4 × 1.6 = 19.2；色带高 3 × 1.6 = 4.8、每档宽 = 单侧窗 × 1.6；中线 1.5 × 1.6 = 2.4 宽、19.2 高；箭头 (17, 8) × 0.6 = 10.2 × 4.8（`:21`、`:39-75`、`:79-87`）；
//   - 判定线：x = clamp(偏差 / 最大窗 / 2, −0.5, 0.5)（相对宽度，`:115`）；宽 3 / |Scale.X|（`:105`）；透明度 0.4，随后 10000 ms 淡出（`:145-148`）；
//   - 只画命中且有判定窗的（`:94-98`）；浮动误差 = 旧 × 0.8 + x × 0.2，箭头 800 ms `Easing.Out` 移过去（`:111-112`）；seek 清线（`:117-124`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { LEGACY_BAR, LegacyBarFeed, legacyBarSpecs, legacyLineAlpha, legacyLineWidth, legacyRelativeX } from './legacyBarHitErrorMeterModel.ts'

const OSU = [
  { result: HitResult.Meh, lengthMs: 150 },
  { result: HitResult.Ok, lengthMs: 100 },
  { result: HitResult.Great, lengthMs: 50 },
]

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('常数（官方单位）', () => {
  near(LEGACY_BAR.height, 19.2)
  near(LEGACY_BAR.colourBarHeight, 4.8)
  near(LEGACY_BAR.centreMarker.width, 2.4)
  near(LEGACY_BAR.centreMarker.height, 19.2)
  near(LEGACY_BAR.arrow.width, 10.2)
  near(LEGACY_BAR.arrow.height, 4.8)
  assert.equal(LEGACY_BAR.lineWidth, 3)
  assert.equal(LEGACY_BAR.lineAlpha, 0.4)
  assert.equal(LEGACY_BAR.lineFadeMs, 10000)
  assert.equal(LEGACY_BAR.arrowMoveMs, 800)
  assert.equal(LEGACY_BAR.backgroundAlpha, 0.6)
})

test('色带：每档宽 = 单侧窗 × 1.6，从宽到窄叠放；整条宽 = 最大窗 × 1.6', () => {
  const specs = legacyBarSpecs(OSU)
  assert.deepEqual(
    specs.bars.map((b) => [b.result, Math.round(b.width * 1e6) / 1e6]),
    [
      [HitResult.Meh, 240],
      [HitResult.Ok, 160],
      [HitResult.Great, 80],
    ],
  )
  near(specs.width, 240)
  assert.equal(specs.maxWindowMs, 150)
  assert.equal(legacyBarSpecs([]).maxWindowMs, 1, '最大窗至少 1（官方初值 1）')
})

test('判定线的位置、宽度与透明度', () => {
  near(legacyRelativeX(37.5, 150), 0.125)
  near(legacyRelativeX(-75, 150), -0.25)
  assert.equal(legacyRelativeX(400, 150), 0.5)
  assert.equal(legacyRelativeX(-400, 150), -0.5)
  assert.equal(legacyLineWidth(1), 3)
  assert.equal(legacyLineWidth(-2), 1.5, '缩放 2 时宽 1.5，屏上仍是 3')
  assert.equal(legacyLineAlpha(0), 0.4)
  near(legacyLineAlpha(5000), 0.2)
  assert.equal(legacyLineAlpha(10000), 0)
})

test('数据流：只收命中且有判定窗的；浮动误差 × 0.8 + x × 0.2；10 s 后摘线；clear 清线不动浮动误差', () => {
  const feed = new LegacyBarFeed(OSU)
  const events = [
    { result: HitResult.Great, timeOffsetMs: 75, hasHitWindows: true },
    { result: HitResult.Miss, timeOffsetMs: 0, hasHitWindows: true },
    { result: HitResult.Great, timeOffsetMs: 10, hasHitWindows: false },
    { result: HitResult.Ok, timeOffsetMs: -150, hasHitWindows: true },
  ]
  assert.equal(feed.feed(events, 1000), true)
  assert.deepEqual(
    feed.lines.map((l) => [l.result, l.x, l.startMs]),
    [
      [HitResult.Great, 0.25, 1000],
      [HitResult.Ok, -0.5, 1000],
    ],
  )
  near(feed.floatingError, (0 * 0.8 + 0.25 * 0.2) * 0.8 + -0.5 * 0.2)
  feed.feed(events, 10999)
  assert.equal(feed.lines.length, 2)
  feed.feed(events, 11000)
  assert.equal(feed.lines.length, 0)
  const before = feed.floatingError
  feed.feed([...events, { result: HitResult.Meh, timeOffsetMs: 150, hasHitWindows: true }], 12000)
  feed.clear()
  assert.equal(feed.lines.length, 0)
  near(feed.floatingError, before * 0.8 + 0.5 * 0.2)
})

test('数据流：startAt 之前的判定不补画', () => {
  const feed = new LegacyBarFeed(OSU, 1)
  feed.feed(
    [
      { result: HitResult.Great, timeOffsetMs: 0, hasHitWindows: true },
      { result: HitResult.Ok, timeOffsetMs: 75, hasHitWindows: true },
    ],
    0,
  )
  assert.deepEqual(
    feed.lines.map((l) => l.x),
    [0.25],
  )
})
