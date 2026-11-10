// 39j：旧版皮肤的 kiai 表现（`legacyKiai.ts`）与右条光步进（`legacyPlayfield.ts` 的 `kiaiGlowAlphaAfterFrame`）。期望值取官方公式的字面结果
// （`LegacyKiaiGlow.cs`、`LegacyKiaiFlashingDrawable.cs`、`TaikoLegacyPlayfieldBackgroundRight.cs`，pinned-b11b274d）：OutQuad(x) = 1 − (1 − x)²；OutSine(x) = sin(x·π/2)。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kiaiGlowAlphaAfterFrame } from './legacyPlayfield.ts'
import { kiaiGlowScaleAt, kiaiGlowSpriteAlphaAfterFrame, KIAI_GLOW_COLOUR, latestKiaiHitMs, legacyKiaiFlashAlpha, legacyKiaiFlashFadeMs } from './legacyKiai.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoObjectState } from './TaikoRuleset.ts'

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol

test('39j 右条光：kiai 中 200 ms 线性淡入（每帧 + |dt| / 200），出 kiai 后 200 ms 线性淡出', () => {
  let a = 0
  a = kiaiGlowAlphaAfterFrame(a, true, 100)
  assert.ok(near(a, 0.5))
  a = kiaiGlowAlphaAfterFrame(a, true, 100)
  assert.ok(near(a, 1))
  a = kiaiGlowAlphaAfterFrame(a, true, 100)
  assert.ok(near(a, 1), '封顶 1')
  a = kiaiGlowAlphaAfterFrame(a, false, 50)
  assert.ok(near(a, 0.75))
  a = kiaiGlowAlphaAfterFrame(a, false, 150)
  assert.ok(near(a, 0))
  assert.ok(near(kiaiGlowAlphaAfterFrame(0.5, true, -100), 1), '回退时同样按 |dt|')
})

test('39j taiko-glow：kiai 中 100 ms 淡入（每帧 + |dt| / 100），出 kiai 600 ms 淡出（每帧 − |dt| / 600）', () => {
  assert.ok(near(kiaiGlowSpriteAlphaAfterFrame(0, true, 50), 0.5))
  assert.ok(near(kiaiGlowSpriteAlphaAfterFrame(0.5, true, 50), 1))
  assert.ok(near(kiaiGlowSpriteAlphaAfterFrame(1, false, 300), 0.5))
  assert.ok(near(kiaiGlowSpriteAlphaAfterFrame(0.5, false, 600), 0))
  assert.ok(near(kiaiGlowSpriteAlphaAfterFrame(1, true, 500), 1))
})

test('39j taiko-glow：着色 (255, 228, 0)；静止缩放 0.8；kiai 中命中瞬间放大到 0.95，80 ms OutQuad 收回', () => {
  assert.equal(KIAI_GLOW_COLOUR, (255 << 16) | (228 << 8) | 0)
  assert.equal(kiaiGlowScaleAt(1000, null), 0.8)
  assert.ok(near(kiaiGlowScaleAt(5000, 5000), 0.95), '命中那一刻 0.95')
  // 40 ms：p = 0.5，OutQuad = 0.75 ⇒ 0.8 + 0.15 × 0.25
  assert.ok(near(kiaiGlowScaleAt(5040, 5000), 0.8 + 0.15 * 0.25))
  assert.ok(near(kiaiGlowScaleAt(5080, 5000), 0.8))
  assert.ok(near(kiaiGlowScaleAt(9000, 5000), 0.8))
  assert.equal(kiaiGlowScaleAt(4000, 5000), 0.8, '回退到命中之前：静止')
})

test('39j 旧版音符圈 kiai 闪：kiai 拍上 FadeTo(0.3)，接 FadeOut(max(80, 拍长 − 80), OutSine)；起点是拍时刻本身（提前量 0）', () => {
  const beat = { timeMs: 10_000, beatLengthMs: 500, kiai: true }
  const at = (t: number): number => legacyKiaiFlashAlpha({ trackTimeMs: t, appearAtMs: 0, latestBeat: beat })
  assert.ok(near(at(10_000), 0.3), '拍上 0.3')
  // 淡出 420 ms：τ = 210 ⇒ OutSine(0.5) = sin(π/4) ⇒ 0.3 × (1 − 0.70710678…)
  assert.ok(near(at(10_210), 0.3 * (1 - Math.sin(Math.PI / 4)), 1e-9))
  assert.ok(near(at(10_420), 0))
  assert.equal(at(9_999), 0, '拍之前没有')
  assert.equal(legacyKiaiFlashFadeMs(500), 420)
  assert.equal(legacyKiaiFlashFadeMs(100), 80, '拍长很短时至少 80 ms')
})

test('39j 旧版音符圈 kiai 闪：非 kiai 拍不闪；拍早于音符入场时这一拍收不到', () => {
  const nonKiai = { timeMs: 10_000, beatLengthMs: 500, kiai: false }
  assert.equal(legacyKiaiFlashAlpha({ trackTimeMs: 10_050, appearAtMs: 0, latestBeat: nonKiai }), 0)
  assert.equal(legacyKiaiFlashAlpha({ trackTimeMs: 10_050, appearAtMs: 0, latestBeat: null }), 0)
  const beat = { timeMs: 10_000, beatLengthMs: 500, kiai: true }
  assert.equal(legacyKiaiFlashAlpha({ trackTimeMs: 10_050, appearAtMs: 10_001, latestBeat: beat }), 0)
  assert.ok(legacyKiaiFlashAlpha({ trackTimeMs: 10_050, appearAtMs: 9_000, latestBeat: beat }) > 0)
})

// ── 光圈的「kiai 中的命中」：每个 IsHit 的判定都算 ─────────────────────────────────────────────────

const alwaysKiai = (): boolean => true

function hit(overrides: Record<string, unknown>): TaikoObjectState {
  return { kind: 'hit', index: 0, time: 1000, hitType: 'centre', isStrong: false, scrollPxPerMs: 0.1, judged: false, result: null, strongJudged: false, strongResult: null, heldAction: null, firstHitTimeMs: null, samples: [], ...overrides } as TaikoObjectState
}

test('39j 光圈命中：打击音符的 Great / Ok、大音符第二击、鼓卷 tick 命中、摇铃的每一次有效击打都算；Miss、未判定、80 ms 以前的不算', () => {
  assert.equal(latestKiaiHitMs([hit({ judged: true, result: HitResult.Great, judgedAtMs: 2000 })], 2030, alwaysKiai), 2000)
  assert.equal(latestKiaiHitMs([hit({ judged: true, result: HitResult.Miss, judgedAtMs: 2000 })], 2030, alwaysKiai), null, 'Miss 不算')
  assert.equal(latestKiaiHitMs([hit({ judged: false })], 2030, alwaysKiai), null, '未判定不算')
  assert.equal(latestKiaiHitMs([hit({ judged: true, result: HitResult.Great, judgedAtMs: 2000 })], 2081, alwaysKiai), null, '80 ms 以前的放大早已收回')
  assert.equal(latestKiaiHitMs([hit({ judged: true, result: HitResult.Great, judgedAtMs: 2000 })], 1990, alwaysKiai), null, '回退到判定之前不算')
  const strong = hit({ judged: true, result: HitResult.Great, judgedAtMs: 1900, strongJudged: true, strongResult: HitResult.LargeBonus, strongJudgedAtMs: 2000 })
  assert.equal(latestKiaiHitMs([strong], 2020, alwaysKiai), 2000, '第二击更晚，取它')
  const roll = { kind: 'drumroll', index: 1, time: 1500, endTime: 3000, isStrong: false, scrollPxPerMs: 0.1, containerJudged: false, samples: [], ticks: [{ time: 2000, hitWindowMs: 50, judged: true, result: HitResult.SmallBonus, judgedAtMs: 2010 }, { time: 2100, hitWindowMs: 50, judged: true, result: HitResult.IgnoreMiss, judgedAtMs: 2150 }] } as unknown as TaikoObjectState
  assert.equal(latestKiaiHitMs([roll], 2040, alwaysKiai), 2010, 'tick 命中算，tick 漏判不算')
  const swell = { kind: 'swell', index: 2, time: 1500, endTime: 3000, requiredHits: 10, scrollPxPerMs: 0.1, hitsSoFar: 2, lastWasCentre: false, judged: false, result: null, samples: [], pressLog: [{ timeMs: 2000, deliveredAtMs: 2000, isCentre: true }, { timeMs: 2040, deliveredAtMs: 2040, isCentre: false }] } as unknown as TaikoObjectState
  assert.equal(latestKiaiHitMs([swell], 2060, alwaysKiai), 2040, '摇铃每一次有效击打都算')
})

test('39j 光圈命中：判定那一刻不在 kiai 中不算（kiaiAt 回答 false）', () => {
  const notKiai = (): boolean => false
  assert.equal(latestKiaiHitMs([hit({ judged: true, result: HitResult.Great, judgedAtMs: 2000 })], 2030, notKiai), null)
  const kiaiOnlyAfter1950 = (t: number): boolean => t >= 1950
  const objs = [hit({ index: 0, judged: true, result: HitResult.Great, judgedAtMs: 1940 }), hit({ index: 1, judged: true, result: HitResult.Great, judgedAtMs: 1960 })]
  assert.equal(latestKiaiHitMs(objs, 2000, kiaiOnlyAfter1950), 1960)
})
