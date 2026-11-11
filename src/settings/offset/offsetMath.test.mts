// 音频偏移数值部分的单测（09b 甲段）。期望值是字面量，手算写在注释里，不用被测模块的常数来算期望。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { medianOf, offsetTickPosition, roundHalfEven, settleOffsetMs, toClockUserOffsetMs } from './offsetMath.ts'

test('roundHalfEven：中点取偶（C# Math.Round 默认）；2.5→2、3.5→4、-2.5→-2、-3.5→-4', () => {
  assert.equal(roundHalfEven(2.5), 2)
  assert.equal(roundHalfEven(3.5), 4)
  assert.equal(roundHalfEven(-2.5), -2)
  assert.equal(roundHalfEven(-3.5), -4)
})

test('roundHalfEven：官方向量 Round(-0.5)=0（TestSceneAudioOffsetAdjustControl.cs:110 的期望值）；结果是 +0 不是 -0', () => {
  assert.equal(roundHalfEven(-0.5), 0)
  assert.ok(Object.is(roundHalfEven(-0.5), 0))
})

test('roundHalfEven：非中点照常四舍五入；-0.6→-1（官方 :92 的 Round(-0.6)）', () => {
  assert.equal(roundHalfEven(0.4), 0)
  assert.equal(roundHalfEven(0.6), 1)
  assert.equal(roundHalfEven(-0.6), -1)
  assert.equal(roundHalfEven(7.2), 7)
})

test('toClockUserOffsetMs：设置的 +20 → 时钟的 -20（票面裁定 1，u = -o）', () => {
  assert.equal(toClockUserOffsetMs(20), -20)
})

test('toClockUserOffsetMs：反过来 -20 → +20；0 → +0（不是 -0）', () => {
  assert.equal(toClockUserOffsetMs(-20), 20)
  assert.ok(Object.is(toClockUserOffsetMs(0), 0))
})

test('settleOffsetMs：夹到 [-500, 500]：600→500，-600→-500，500→500', () => {
  assert.equal(settleOffsetMs(600), 500)
  assert.equal(settleOffsetMs(-600), -500)
  assert.equal(settleOffsetMs(500), 500)
})

test('settleOffsetMs：步进 1，中点取偶：12.5→12、13.5→14、7.2→7', () => {
  assert.equal(settleOffsetMs(12.5), 12)
  assert.equal(settleOffsetMs(13.5), 14)
  assert.equal(settleOffsetMs(7.2), 7)
})

test('settleOffsetMs：非有限值回到默认 0', () => {
  assert.equal(settleOffsetMs(Number.NaN), 0)
})

test('offsetTickPosition：-500→0，0→0.5，500→1（与滑条值的位置一致）', () => {
  assert.equal(offsetTickPosition(-500), 0)
  assert.equal(offsetTickPosition(0), 0.5)
  assert.equal(offsetTickPosition(500), 1)
})

test('offsetTickPosition：越界夹住：-600→0，600→1；20→(20+500)/1000=0.52', () => {
  assert.equal(offsetTickPosition(-600), 0)
  assert.equal(offsetTickPosition(600), 1)
  assert.ok(Math.abs(offsetTickPosition(20) - 0.52) < 1e-12)
})

test('medianOf：空数组是 null', () => {
  assert.equal(medianOf([]), null)
})

test('medianOf：奇数个取中间值（[3,1,2]→2）', () => {
  assert.equal(medianOf([3, 1, 2]), 2)
})

test('medianOf：偶数个取中间两个的平均（[1,2,3,4]→2.5；[-20,-10,0,10]→-5）', () => {
  assert.equal(medianOf([1, 2, 3, 4]), 2.5)
  assert.equal(medianOf([10, -20, 0, -10]), -5)
})

test('medianOf：不是平均——[0,0,0,100] 的中位数是 0（平均是 25）', () => {
  assert.equal(medianOf([0, 0, 0, 100]), 0)
})
