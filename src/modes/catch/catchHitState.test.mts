// `catchHitState.ts` 单测（19f-a，DEBTS D65，裁定 A / B）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MISS_FADE_MS, MISS_OUTER_ROTATION_RAD, hitStateAlpha, hitStateEndMs, hitStateVisible } from './catchHitState.ts'

test('常量：Miss 淡出 250 ms（DrawableCatchHitObject.cs:79）；Miss 外层旋转目标恒 0（裁定 A）', () => {
  assert.equal(MISS_FADE_MS, 250)
  assert.equal(MISS_OUTER_ROTATION_RAD, 0)
})

test('未判定：alpha 1', () => {
  assert.equal(hitStateAlpha(null, true, 1000), 1)
  assert.equal(hitStateAlpha(null, false, 1000), 1)
})

test('Hit：判定时刻起瞬时为 0（FadeOut() 零时长），之后恒 0', () => {
  assert.equal(hitStateAlpha(1000, true, 1000), 0)
  assert.equal(hitStateAlpha(1000, true, 1001), 0)
  assert.equal(hitStateAlpha(1000, true, 5000), 0)
})

test('Miss：线性 1 → 0 共 250 ms', () => {
  assert.equal(hitStateAlpha(1000, false, 1000), 1)
  assert.equal(hitStateAlpha(1000, false, 1125), 0.5)
  assert.equal(hitStateAlpha(1000, false, 1062.5), 0.75)
  assert.equal(hitStateAlpha(1000, false, 1250), 0)
  assert.equal(hitStateAlpha(1000, false, 9999), 0)
})

test('向后 seek 到判定时刻之前：alpha 回到 1（Hit 与 Miss 都是）', () => {
  assert.equal(hitStateAlpha(1000, true, 999.9), 1)
  assert.equal(hitStateAlpha(1000, false, 500), 1)
})

test('可见区间：Hit 到判定时刻为止；Miss 到判定后 250 ms；未判定无上界；出现前不可见', () => {
  assert.equal(hitStateEndMs(null, true), Number.POSITIVE_INFINITY)
  assert.equal(hitStateEndMs(null, false), Number.POSITIVE_INFINITY)
  assert.equal(hitStateEndMs(1000, true), 1000)
  assert.equal(hitStateEndMs(1000, false), 1250)
  assert.equal(hitStateVisible(400, null, true, 399), false)
  assert.equal(hitStateVisible(400, null, true, 400), true)
  assert.equal(hitStateVisible(400, 1000, true, 999.9), true)
  assert.equal(hitStateVisible(400, 1000, true, 1000), false)
  assert.equal(hitStateVisible(400, 1000, false, 1249.9), true)
  assert.equal(hitStateVisible(400, 1000, false, 1250), false)
})
