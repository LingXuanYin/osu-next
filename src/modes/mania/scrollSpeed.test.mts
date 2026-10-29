import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actualTimeRangeMs, adjustScrollSpeed, normaliseScrollSpeed, targetTimeRangeMs } from './scrollSpeed.ts'

// 期望值一律写成字面量。手算过程写在每条注释里，不 import 被测模块的常数来算期望。
const EPS = 1e-6

test('速度 8 的目标跨度是 11485 / 8 = 1435.625 ms', () => {
  assert.ok(Math.abs(targetTimeRangeMs(8) - 1435.625) < EPS)
})

test('速度 1 的目标跨度是 11485 ms（下界边界，无夹取）', () => {
  assert.equal(targetTimeRangeMs(1), 11485)
})

test('速度 40 的目标跨度是 11485 / 40 = 287.125 ms（上界边界）', () => {
  assert.equal(targetTimeRangeMs(40), 287.125)
})

test('速度 8、倍速 1、滚动长度 558 的实际跨度 ≈ 1245.4582556 ms', () => {
  // 手算：1435.625 × 1 × 558 / (768 − 124.8) = 801078.75 / 643.2 = 5340525 / 4288 ≈ 1245.4582556
  // 643.2 = 768 − (480 − 402) × 1.6，即官方 DEFAULT_HIT_POSITION 的分母（LegacyManiaSkinConfiguration.cs:24）。
  const got = actualTimeRangeMs({ speed: 8, rate: 1, scrollLength: 558 })
  assert.ok(Math.abs(got - 1245.4582556) < 1e-6, `got ${got}`)
})

test('速度 1、滚动长度 558 的实际跨度 ≈ 9963.66604478 ms（未夹取）', () => {
  // 手算：11485 × 558 / 643.2 = 6408630 / 643.2 ≈ 9963.666
  const got = actualTimeRangeMs({ speed: 1, rate: 1, scrollLength: 558 })
  assert.ok(Math.abs(got - 9963.66604478) < 1e-6, `got ${got}`)
})

test('速度 40、滚动长度 558 的实际跨度 ≈ 249.091651119 ms（未夹取）', () => {
  // 手算：287.125 × 558 / 643.2 ≈ 249.0917
  const got = actualTimeRangeMs({ speed: 40, rate: 1, scrollLength: 558 })
  assert.ok(Math.abs(got - 249.091651119) < 1e-6, `got ${got}`)
})

test('倍速 2 且结果超过 11485 时夹到上界 11485', () => {
  // 手算：11485 × 2 × 558 / 643.2 ≈ 19927.33 > 11485 → 11485
  assert.equal(actualTimeRangeMs({ speed: 1, rate: 2, scrollLength: 558 }), 11485)
})

test('结果低于 1 时夹到下界 1', () => {
  // 手算：287.125 × 0.001 × 558 / 643.2 ≈ 0.249 < 1 → 1
  assert.equal(actualTimeRangeMs({ speed: 40, rate: 0.001, scrollLength: 558 }), 1)
})

test('滚动长度是参数：长度翻倍，实际跨度也翻倍（不写死 558）', () => {
  const a = actualTimeRangeMs({ speed: 8, rate: 1, scrollLength: 558 })
  const b = actualTimeRangeMs({ speed: 8, rate: 1, scrollLength: 1116 })
  assert.ok(Math.abs(b - 2 * a) < 1e-6, `a=${a} b=${b}`)
})

test('落值：1.25 中点取偶 → 1.2', () => {
  // 1.25 / 0.1 = 12.5，中点取偶 → 12 → 1.2
  assert.equal(normaliseScrollSpeed(1.25), 1.2)
})

test('落值：1.35 中点取偶 → 1.4', () => {
  // 1.35 / 0.1 = 13.5，中点取偶 → 14 → 1.4
  assert.equal(normaliseScrollSpeed(1.35), 1.4)
})

test('落值：1.45 中点取偶 → 1.4', () => {
  // 1.45 / 0.1 = 14.5，中点取偶 → 14 → 1.4
  assert.equal(normaliseScrollSpeed(1.45), 1.4)
})

test('落值：1.26 非中点，四舍五入 → 1.3', () => {
  // 1.26 / 0.1 = 12.6 → 13 → 1.3
  assert.equal(normaliseScrollSpeed(1.26), 1.3)
})

test('落值：7.99 四舍五入 → 8', () => {
  // 7.99 / 0.1 = 79.9 → 80 → 8.0
  assert.equal(normaliseScrollSpeed(7.99), 8)
})

test('落值结果不带浮点漂移：3 × 0.1 那种 0.30000000000000004 不会出现', () => {
  // 落值结果是 n / 10，13 → 1.3 精确相等，不会是 1.3000000000000003
  assert.equal(normaliseScrollSpeed(1.3), 1.3)
  assert.equal(normaliseScrollSpeed(0.3 + 3), 3.3)
})

test('夹到 [1, 40]：0.5 → 1，41 → 40', () => {
  assert.equal(normaliseScrollSpeed(0.5), 1)
  assert.equal(normaliseScrollSpeed(41), 40)
})

test('热键：40 上加 1 仍是 40', () => {
  assert.equal(adjustScrollSpeed(40, 1), 40)
})

test('热键：1 上减 1 仍是 1', () => {
  assert.equal(adjustScrollSpeed(1, -1), 1)
})

test('热键：8 加 1 → 9', () => {
  assert.equal(adjustScrollSpeed(8, 1), 9)
})

test('热键：8.3 加 1 → 9.3（落值后）', () => {
  assert.equal(adjustScrollSpeed(8.3, 1), 9.3)
})
