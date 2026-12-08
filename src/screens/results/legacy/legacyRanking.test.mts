// #198 档 2：旧版皮肤结算页的版式、计数文本与入场时间线（官方 tag 2026.1117.0-lazer 的 `osu.Game/Screens/RankingV2/Legacy/*` 与 `LegacySkin.cs:478-583`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../../scoring/hitResult.ts'
import { ScoreRank } from '../../../scoring/rank.ts'
import {
  ELEMENT_TEXT_DELAY_MS,
  ELEMENT_TRANSITION_MS,
  GRADE_FLASH_MS,
  GRADE_TRANSITION_MS,
  STABLE_MAGIC_SCALE_FACTOR,
  elementStateAt,
  formatLegacyTotalScore,
  gradeStateAt,
  legacyButtonLift,
  legacyButtonsInRow,
  legacyUnitPx,
  legacyRankingCounts,
  legacyRankingPanel,
  legacyRankingScreenLayout,
  legacyRankingTimeline,
  legacyScoreTextAt,
  perfectStateAt,
  usesNewRankingLayout,
} from './legacyRanking.ts'

const near = (actual: number, expected: number, message?: string): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} ${actual} != ${expected}`)

function counts(entries: [HitResult, number][]): Map<HitResult, number> {
  return new Map(entries)
}

test('skin.ini Version 大于 1 用新版式；没写 skin.ini（查不到 Version）按最新版 2.7 算（LegacySkin.cs:343）', () => {
  assert.equal(STABLE_MAGIC_SCALE_FACTOR, 1.6)
  assert.equal(usesNewRankingLayout(undefined), true)
  assert.equal(usesNewRankingLayout(1), false)
  assert.equal(usesNewRankingLayout(1.0001), true)
  assert.equal(usesNewRankingLayout(2.7), true)
})

test('整屏的摆放照 LegacySkin.cs:498-566（stable 坐标 × 1.6；新旧版式只差几处 y）', () => {
  const fresh = legacyRankingScreenLayout(true)
  const old = legacyRankingScreenLayout(false)
  near(fresh.panel.y, 64 * 1.6)
  near(old.panel.y, 46 * 1.6)
  near(fresh.grade.x, -120 * 1.6)
  near(fresh.grade.y, 200 * 1.6)
  near(old.grade.y, 170 * 1.6)
  near(fresh.backgroundOverlay.x, -180 * 1.6)
  near(fresh.backgroundOverlay.y, 200 * 1.6)
  near(fresh.graph.x, 160 * 1.6)
  near(fresh.graph.y, 380 * 1.6)
  near(old.graph.y, 360 * 1.6)
  near(fresh.perfect.x, 260 * 1.6)
  near(old.perfect.x, 200 * 1.6)
  near(fresh.perfect.y, 430 * 1.6)
  near(fresh.title.x, -20 * 1.6)
  near(fresh.retry.y, 360 * 1.6)
  near(fresh.replay.y, 420 * 1.6)
  near(fresh.header.height, 60 * 1.6 + 5)
  near(fresh.artistTitle.fontSize, 22 * 1.6)
  near(fresh.creator.y, 20 * 1.6)
  near(fresh.creator.fontSize, 16 * 1.6)
  near(fresh.playedBy.y, 34 * 1.6)
})

test('osu：四个判定图与计数照 LegacyRankingPanel.cs:150-178；位置减去面板基线再乘 1.6', () => {
  const c = legacyRankingCounts('osu', counts([[HitResult.Great, 120], [HitResult.Ok, 7], [HitResult.Meh, 2], [HitResult.Miss, 1]]))
  const panel = legacyRankingPanel('osu', c, 345, 0.98765, true)
  assert.deepEqual(
    panel.elements.map((e) => [e.name, e.text]),
    [
      ['hit300', '120x'],
      ['hit100', '7x'],
      ['hit50', '2x'],
      ['hit0', '1x'],
    ],
  )
  const [h300, , , h0] = panel.elements
  near(h300!.position.x, 40 * 1.6)
  near(h300!.position.y, (160 - 64) * 1.6)
  near(h0!.position.x, 240 * 1.6)
  near(h0!.position.y, (280 - 64) * 1.6)
  assert.equal(h300!.finalScale, 0.5)
  assert.equal(h300!.origin, 'centre')
  // 计数文字：元素原点右 40、上 16（新版式；旧版式上 25），乘 1.6（:552-555）
  near(h300!.textPosition.x, 40 * 1.6)
  near(h300!.textPosition.y, -16 * 1.6)
  assert.equal(panel.maxCombo.text, '345x')
  assert.equal(panel.accuracy.text, '98.76%')
  assert.equal(panel.maxCombo.origin, 'topLeft')
  // 最大连击：图在 (40-35, 320-20)，文字在 (80-65, 320+10)，都减基线（:103-121）
  near(panel.maxCombo.position.x, 5 * 1.6)
  near(panel.maxCombo.position.y, (300 - 64) * 1.6)
  near(panel.maxCombo.textPosition.x, (15 - 5) * 1.6)
  near(panel.maxCombo.textPosition.y, (330 - 300) * 1.6)
  near(panel.accuracy.position.x, (240 - 58) * 1.6)
  near(panel.accuracy.textPosition.x, (280 - 86 - (240 - 58)) * 1.6)
  // 总分：中心原点 (220, 94) 减基线；新版式放大 1.3、字距 2（:89-97、:127-128）
  near(panel.score.position.x, 220 * 1.6)
  near(panel.score.position.y, (94 - 64) * 1.6)
  assert.equal(panel.score.scale, 1.3)
  assert.equal(panel.score.spacing, 2)
  const old = legacyRankingPanel('osu', c, 345, 0.98765, false)
  assert.equal(old.score.scale, 1.05)
  assert.equal(old.score.spacing, null)
  near(old.elements[0]!.textPosition.y, -25 * 1.6)
  near(old.maxCombo.position.y, (320 - 8 - 46) * 1.6)
})

test('taiko 的 geki 取 LargeBonus；catch 的失误含 LargeTickMiss、100 / 50 取大小水滴；mania 六格（ScoreInfoExtensions.cs）', () => {
  const taiko = legacyRankingPanel('taiko', legacyRankingCounts('taiko', counts([[HitResult.Great, 50], [HitResult.Ok, 4], [HitResult.Miss, 3], [HitResult.LargeBonus, 9]])), 10, 0.9, true)
  assert.deepEqual(
    taiko.elements.map((e) => [e.name, e.text]),
    [
      ['taiko-hit300', '50x'],
      ['taiko-hit100', '4x'],
      ['taiko-hit0', '3x'],
      ['taiko-hit300g', '9x'],
    ],
  )
  const catchPanel = legacyRankingPanel(
    'catch',
    legacyRankingCounts('catch', counts([[HitResult.Great, 80], [HitResult.LargeTickHit, 6], [HitResult.SmallTickHit, 30], [HitResult.Miss, 2], [HitResult.LargeTickMiss, 1]])),
    10,
    0.9,
    true,
  )
  assert.deepEqual(
    catchPanel.elements.map((e) => [e.name, e.overlay, e.text]),
    [
      ['fruit-orange-overlay', true, null],
      ['fruit-orange', false, '80x'],
      ['fruit-drop', false, '6x'],
      ['fruit-drop', false, '30x'],
      ['fruit-orange-overlay', true, null],
      ['hit0', true, null],
      ['fruit-orange', false, '3x'],
    ],
  )
  assert.equal(catchPanel.elements[1]!.colour, '#ffa500') // Colour4.Orange
  assert.equal(catchPanel.elements[2]!.finalScale, 0.6)
  assert.equal(catchPanel.elements[3]!.finalScale, 0.4)
  near(catchPanel.elements[3]!.rotationDeg, (4 * 180) / Math.PI)
  assert.equal(catchPanel.elements[5]!.initialScale, 0.7)
  assert.equal(catchPanel.elements[5]!.finalScale, 0.2)
  near(catchPanel.elements[5]!.position.x, (240 - 20) * 1.6)
  near(catchPanel.elements[5]!.position.y, (160 - 20 - 64) * 1.6)

  const mania = legacyRankingPanel(
    'mania',
    legacyRankingCounts('mania', counts([[HitResult.Perfect, 70], [HitResult.Great, 20], [HitResult.Good, 5], [HitResult.Ok, 3], [HitResult.Meh, 2], [HitResult.Miss, 1]])),
    10,
    0.9,
    true,
  )
  assert.deepEqual(
    mania.elements.map((e) => [e.name, e.text]),
    [
      ['mania-hit300', '20x'],
      ['mania-hit200', '5x'],
      ['mania-hit50', '2x'],
      ['mania-hit300g', '70x'],
      ['mania-hit100', '3x'],
      ['mania-hit0', '1x'],
    ],
  )
})

test('计数里没出现过的判定写 0x（stable 的写法；lazer 对缺键写空，那是它把 null 插进字符串）', () => {
  const c = legacyRankingCounts('osu', counts([[HitResult.Great, 4]]))
  assert.deepEqual(
    legacyRankingPanel('osu', c, 4, 1, true).elements.map((e) => e.text),
    ['4x', '0x', '0x', '0x'],
  )
})

test('入场时间线：判定图依次 300 ms，覆盖层与下一个同时起、不占时间；然后最大连击、准确率；评级与完美在下一组（IAnimatableSkinnable.cs:70-92）', () => {
  const osu = legacyRankingPanel('osu', legacyRankingCounts('osu', new Map()), 0, 1, true)
  const t = legacyRankingTimeline(osu)
  assert.deepEqual(t.elementStarts, [0, 300, 600, 900])
  assert.equal(t.maxComboStart, 1200)
  assert.equal(t.accuracyStart, 1500)
  assert.equal(t.gradeStart, 1800)
  assert.equal(t.perfectStart, 1800)

  const fruits = legacyRankingPanel('catch', legacyRankingCounts('catch', new Map()), 0, 1, true)
  const c = legacyRankingTimeline(fruits)
  assert.deepEqual(c.elementStarts, [0, 0, 300, 600, 900, 900, 900])
  assert.equal(c.gradeStart, 1800)
  assert.equal(ELEMENT_TRANSITION_MS, 300)
  assert.equal(ELEMENT_TEXT_DELAY_MS, 200)
})

test('判定图：起点前不可见、放在起始缩放；300 ms In 到终值；计数文字晚 200 ms 从左 64 处滑回（RankingElement 的 StartAnimating）', () => {
  const spec = legacyRankingPanel('catch', legacyRankingCounts('catch', new Map()), 0, 1, true).elements[2]! // fruit-drop 1 → 0.6
  const before = elementStateAt(500, 1000, spec)
  assert.equal(before.opacity, 0)
  assert.equal(before.scale, 1)
  assert.equal(before.textOpacity, 0)
  near(before.textOffsetX, -40 * 1.6)
  const mid = elementStateAt(1150, 1000, spec)
  near(mid.opacity, 0.25) // InQuad(0.5)
  near(mid.scale, 1 - 0.4 * 0.25)
  assert.equal(mid.textOpacity, 0)
  const textMid = elementStateAt(1350, 1000, spec)
  near(textMid.textOpacity, 0.75) // OutQuad(0.5)
  near(textMid.textOffsetX, -64 * 0.25)
  const done = elementStateAt(Number.POSITIVE_INFINITY, 1000, spec)
  assert.deepEqual(done, { opacity: 1, scale: 0.6, textOpacity: 1, textOffsetX: 0 })
})

test('大评级：1000 ms 由 2 倍缩到 1 倍并淡入（In）；高于 C 才在落定后闪一下（2400 ms Out，放大到 1.05、淡出）', () => {
  assert.equal(GRADE_TRANSITION_MS, 1000)
  assert.equal(GRADE_FLASH_MS, 2400)
  const start = gradeStateAt(0, 0, ScoreRank.S)
  assert.deepEqual(start, { scale: 2, opacity: 0, flashScale: 1, flashOpacity: 0 })
  const half = gradeStateAt(500, 0, ScoreRank.S)
  near(half.scale, 2 - 0.25)
  near(half.opacity, 0.25)
  const flash = gradeStateAt(1000, 0, ScoreRank.S)
  assert.equal(flash.flashOpacity, 1)
  assert.equal(flash.flashScale, 1)
  const flashMid = gradeStateAt(2200, 0, ScoreRank.B)
  near(flashMid.flashOpacity, 1 - 0.75)
  near(flashMid.flashScale, 1 + 0.05 * 0.75)
  assert.equal(gradeStateAt(1000, 0, ScoreRank.C).flashOpacity, 0)
  assert.equal(gradeStateAt(1000, 0, ScoreRank.D).flashOpacity, 0)
  assert.deepEqual(gradeStateAt(Number.POSITIVE_INFINITY, 0, ScoreRank.X), { scale: 1, opacity: 1, flashScale: 1.05, flashOpacity: 0 })
})

test('完美标记：满连才出现，300 ms Out 由 1.1 缩到 1 并淡入（LegacyRankingPerfectIndicator.cs:68-87）', () => {
  assert.deepEqual(perfectStateAt(100, 0, false), { scale: 1.1, opacity: 0 })
  assert.deepEqual(perfectStateAt(Number.POSITIVE_INFINITY, 0, false), { scale: 1, opacity: 0 })
  const mid = perfectStateAt(150, 0, true)
  near(mid.opacity, 0.75)
  near(mid.scale, 1.1 - 0.1 * 0.75)
  assert.deepEqual(perfectStateAt(Number.POSITIVE_INFINITY, 0, true), { scale: 1, opacity: 1 })
})

test('总分：至少 7 位补零（标准化计分的模板，LegacyRankingPanel.cs:372-374）；揭晓时每 500 ms 定下一位，没定的位是随机数字', () => {
  assert.equal(formatLegacyTotalScore(0), '0000000')
  assert.equal(formatLegacyTotalScore(987654.4), '0987654')
  assert.equal(formatLegacyTotalScore(1_000_000), '1000000')
  assert.equal(formatLegacyTotalScore(12_345_678), '12345678')
  const zeros = (): number => 0.999
  assert.equal(legacyScoreTextAt('0987654', 0, zeros), '9999999')
  assert.equal(legacyScoreTextAt('0987654', 1200, zeros), '0989999')
  assert.equal(legacyScoreTextAt('0987654', 3500, zeros), '0987654')
  assert.equal(legacyScoreTextAt('0987654', Number.POSITIVE_INFINITY, zeros), '0987654')
})

test('竖屏手机：按钮按官方缩放后矮于 44 px 才改成底部一行；横屏、桌面照官方', () => {
  assert.equal(legacyButtonsInRow({ portrait: true, unitPx: 0.38, buttonHeights: [55, 55] }), true)
  assert.equal(legacyButtonsInRow({ portrait: true, unitPx: 1, buttonHeights: [55, 60] }), false)
  assert.equal(legacyButtonsInRow({ portrait: false, unitPx: 0.38, buttonHeights: [55] }), false)
  assert.equal(legacyButtonsInRow({ portrait: true, unitPx: 0.38, buttonHeights: [] }), false)
})

test('单位：宽 / 1024 与视口高 / 768 取小（同暂停层），16:9 的 1280 × 720 是 0.9375', () => {
  near(legacyUnitPx({ widthPx: 1280, viewportHeightPx: 720 }), 0.9375)
  near(legacyUnitPx({ widthPx: 390, viewportHeightPx: 844 }), 390 / 1024)
  near(legacyUnitPx({ widthPx: 844, viewportHeightPx: 390 }), 390 / 768)
  assert.equal(legacyUnitPx({ widthPx: 0, viewportHeightPx: 720 }), 0)
})

test('按钮上让：按官方坐标落进底栏（含触屏 44 px 命中区）时整体上移，正好让开；落不进去就不动', () => {
  const buttons = [
    { y: 576, height: 50 },
    { y: 672, height: 50 },
  ]
  // 1280 × 720：舞台从工具栏下沿（38）到屏底，高 682；底栏 44。回放钮下缘 672 × 0.9375 + 25 × 0.9375 = 653.4375，可用到 682 − 44 = 638。
  near(legacyButtonLift({ unitPx: 0.9375, areaHeightPx: 682, bottomInsetPx: 44, minHitPx: 0, buttons }), 653.4375 - 638)
  // 同一场景、触屏：图高 46.875 px 已经超过 44，命中区就是图本身，让开的量相同。
  near(legacyButtonLift({ unitPx: 0.9375, areaHeightPx: 682, bottomInsetPx: 44, minHitPx: 44, buttons }), 653.4375 - 638)
  // 矮按钮在触屏上按 44 px 的命中区算：中线 672 × 0.5 = 336，命中区下缘 358，可用到 346 − 44 = 302。
  near(legacyButtonLift({ unitPx: 0.5, areaHeightPx: 346, bottomInsetPx: 44, minHitPx: 44, buttons }), 358 - 302)
  // 4:3 的 1024 × 768（舞台 730、底栏 50、单位约 0.95）：回放钮下缘 697 × 0.95 ≈ 662，够不到 680，不动。
  assert.equal(legacyButtonLift({ unitPx: 0.95, areaHeightPx: 730, bottomInsetPx: 50, minHitPx: 0, buttons }), 0)
  assert.equal(legacyButtonLift({ unitPx: 1, areaHeightPx: 800, bottomInsetPx: 44, minHitPx: 0, buttons: [] }), 0)
})
