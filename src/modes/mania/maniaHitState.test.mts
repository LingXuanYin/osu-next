// 77：判定之后的不透明度（纯函数）。期望值手写：Miss = 1 − (Δ/150)²，Hit 当即为 0（官方 `DrawableManiaHitObject.cs:73-85`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MANIA_MISS_FADE_MS, maniaHitAlpha, maniaHitVisible } from './maniaHitState.ts'

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: got ${actual}, want ${expected}`)
}

test('Miss 淡出 150 ms（官方 FadeOut(150, Easing.In)）', () => {
  assert.equal(MANIA_MISS_FADE_MS, 150)
})

test('未判（判定时刻为 null）：恒为 1、可见', () => {
  assert.equal(maniaHitAlpha(null, false, 5000), 1)
  assert.equal(maniaHitAlpha(null, true, 5000), 1)
  assert.equal(maniaHitVisible(null, false, 5000), true)
})

test('Hit：判定时刻起当即为 0、不可见；判定之前（往回 seek 的残留）为 1', () => {
  assert.equal(maniaHitAlpha(1000, true, 999), 1)
  assert.equal(maniaHitAlpha(1000, true, 1000), 0)
  assert.equal(maniaHitAlpha(1000, true, 1100), 0)
  assert.equal(maniaHitVisible(1000, true, 999), true)
  assert.equal(maniaHitVisible(1000, true, 1000), false)
})

test('Miss：1 − (Δ/150)²：Δ = 0 → 1，75 → 0.75，149 → 1 − (149/150)²；150 起为 0、不可见', () => {
  near(maniaHitAlpha(2000, false, 2000), 1, 'Δ=0')
  near(maniaHitAlpha(2000, false, 2075), 0.75, 'Δ=75')
  near(maniaHitAlpha(2000, false, 2149), 1 - (149 / 150) ** 2, 'Δ=149')
  assert.equal(maniaHitAlpha(2000, false, 2150), 0)
  assert.equal(maniaHitAlpha(2000, false, 9000), 0)
  assert.equal(maniaHitVisible(2000, false, 2149), true)
  assert.equal(maniaHitVisible(2000, false, 2150), false)
})

test('Miss：判定之前（Δ < 0）为 1', () => {
  near(maniaHitAlpha(2000, false, 1900), 1, 'Δ=-100')
})
