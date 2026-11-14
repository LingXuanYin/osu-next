// 48v：滑条方向键步长（`sliderKeyboardStep.ts`）。官方未设 `KeyboardStep` 时步长 = (Max − Min) / 20（osu-framework `SliderBar.cs:193`），夹在 [Min, Max]。
// 期望值是手算的字面量：百分比滑条（0–100）一步 5，不对齐到 5 的倍数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEYBOARD_STEP_DIVISIONS, keyboardSteppedValue } from './sliderKeyboardStep.ts'

test('分母是 20（官方 SliderBar.cs:193）', () => {
  assert.equal(KEYBOARD_STEP_DIVISIONS, 20)
})

test('0–100：37 → 42，再两次 ← 到 32；不对齐到 5 的倍数', () => {
  assert.equal(keyboardSteppedValue(37, 1, 0, 100), 42)
  assert.equal(keyboardSteppedValue(42, -1, 0, 100), 37)
  assert.equal(keyboardSteppedValue(37, -1, 0, 100), 32)
})

test('夹在端点：98 → 100、100 不再增、3 → 0、0 不再减', () => {
  assert.equal(keyboardSteppedValue(98, 1, 0, 100), 100)
  assert.equal(keyboardSteppedValue(100, 1, 0, 100), 100)
  assert.equal(keyboardSteppedValue(3, -1, 0, 100), 0)
  assert.equal(keyboardSteppedValue(0, -1, 0, 100), 0)
})

test('步长随范围走：0–1 的滑条一步 0.05', () => {
  assert.ok(Math.abs(keyboardSteppedValue(0.37, 1, 0, 1) - 0.42) < 1e-12)
})
