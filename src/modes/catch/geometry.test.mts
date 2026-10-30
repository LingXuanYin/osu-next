// 19i 段 A：catch 的 CS 换算（`geometry.ts` 的 `csScaleNoFudge` / `catcherScale`，以及 `difficulty/catch/scale.ts` 的 `calculateCatchWidth`）。
// 期望值是官方算式逐步 float32 的结果：`LegacyRulesetExtensions.CalculateScaleFromCircleSize(cs, applyFudge: false)`
// （LegacyRulesetExtensions.cs:46-58）、`Catcher.calculateScale`（Catcher.cs:495）、`Catcher.CalculateCatchWidth`
// （Catcher.cs:184、:190）。CS 3.9 是 0.7 的舍入（f(0.7) 与 0.7）使结论不同的输入。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculateCatchWidth } from '../../difficulty/catch/scale.ts'
import { catcherScale, csScaleNoFudge } from './geometry.ts'

test('csScaleNoFudge(3.9) = 0.5769999623298645：(float)(1.0f − 0.7f × (3.9f−5)/5) / 2，applyFudge = false（LegacyRulesetExtensions.cs:58）', () => {
  assert.equal(csScaleNoFudge(3.9), 0.5769999623298645)
})

test('catcherScale(3.9) = 1.153999924659729：Catcher.calculateScale = new Vector2(CalculateScaleFromCircleSize(cs) × 2)（Catcher.cs:495）', () => {
  assert.equal(catcherScale(3.9), 1.153999924659729)
})

test('calculateCatchWidth(3.9) = 98.55159759521484：BASE_SIZE × |scale.X| × ALLOWED_CATCH_RANGE，三步乘法各舍入一次（Catcher.cs:184、:190）', () => {
  assert.equal(calculateCatchWidth(3.9), 98.55159759521484)
})
