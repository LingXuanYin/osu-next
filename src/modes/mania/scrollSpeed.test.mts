import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actualTimeRangeMs, adjustScrollSpeed, normaliseScrollSpeed, scrollSpeedLabel, targetTimeRangeMs } from './scrollSpeed.ts'

// 期望值一律写成字面量。手算过程写在每条注释里，不 import 被测模块的常数来算期望。
// 分母 643.2 = 768 − (480 − 402) × 1.6，即官方 DEFAULT_HIT_POSITION 的 124.8 对应的 768 − 124.8
// （LegacyManiaSkinConfiguration.cs:24）。分子 768 − hitPosition：判定线取 124.8 时分子分母相同。
const EPS = 1e-6

test('速度 8 的目标跨度是 11485 / 8 = 1435.625 ms', () => {
  assert.ok(Math.abs(targetTimeRangeMs(8) - 1435.625) < EPS)
})

test('速度 1（速度域下界）的目标跨度是 11485 ms', () => {
  assert.equal(targetTimeRangeMs(1), 11485)
})

test('速度 40（速度域上界）的目标跨度是 11485 / 40 = 287.125 ms', () => {
  assert.equal(targetTimeRangeMs(40), 287.125)
})

test('速度 8、倍速 1、判定线 124.8（官方默认）→ 正好 1435.625 ms', () => {
  // 手算：1435.625 × (768 − 124.8) / (768 − 124.8) = 1435.625。
  const got = actualTimeRangeMs({ speed: 8, rate: 1, hitPosition: 124.8 })
  assert.ok(Math.abs(got - 1435.625) < EPS, `got ${got}`)
})

test('速度 8、倍速 1、判定线 150 → 1435.625 × 618 / 643.2 ≈ 1379.37849813 ms', () => {
  // 手算：768 − 150 = 618；1435.625 × 618 = 887216.25；887216.25 / 643.2 ≈ 1379.37849813。
  const got = actualTimeRangeMs({ speed: 8, rate: 1, hitPosition: 150 })
  assert.ok(Math.abs(got - 1379.37849813) < EPS, `got ${got}`)
})

test('速度 8、倍速 1、判定线 110 → 1435.625 × 658 / 643.2 ≈ 1468.65865983 ms', () => {
  // 手算：768 − 110 = 658；1435.625 × 658 = 944641.25；944641.25 / 643.2 ≈ 1468.65865983。
  // 110 是官方 Stage.HIT_TARGET_POSITION（Stage.cs:38），皮肤没给判定线位置时的回落值。
  const got = actualTimeRangeMs({ speed: 8, rate: 1, hitPosition: 110 })
  assert.ok(Math.abs(got - 1468.65865983) < EPS, `got ${got}`)
})

test('速度 8、倍速 1.5、判定线 124.8 → 1435.625 × 1.5 = 2153.4375 ms', () => {
  // 手算：1435.625 × 1.5 × (643.2 / 643.2) = 2153.4375。
  const got = actualTimeRangeMs({ speed: 8, rate: 1.5, hitPosition: 124.8 })
  assert.ok(Math.abs(got - 2153.4375) < EPS, `got ${got}`)
})

test('速度 1（下界）、判定线 124.8 → 正好 11485 ms，恰在上界，夹取不改它', () => {
  // 手算：11485 × 643.2 / 643.2 = 11485。
  assert.ok(Math.abs(actualTimeRangeMs({ speed: 1, rate: 1, hitPosition: 124.8 }) - 11485) < EPS)
})

test('速度 40（上界）、判定线 124.8 → 正好 287.125 ms', () => {
  // 手算：287.125 × 643.2 / 643.2 = 287.125。
  assert.ok(Math.abs(actualTimeRangeMs({ speed: 40, rate: 1, hitPosition: 124.8 }) - 287.125) < EPS)
})

test('速度 1、判定线 150 → 11485 × 618 / 643.2 ≈ 11035.02798507 ms（未夹取）', () => {
  // 手算：11485 × 618 = 7097730；7097730 / 643.2 ≈ 11035.02798507。
  const got = actualTimeRangeMs({ speed: 1, rate: 1, hitPosition: 150 })
  assert.ok(Math.abs(got - 11035.02798507) < EPS, `got ${got}`)
})

test('速度 40、判定线 150 → 287.125 × 618 / 643.2 ≈ 275.87569963 ms（未夹取）', () => {
  // 手算：287.125 × 618 = 177443.25；177443.25 / 643.2 ≈ 275.87569963。
  const got = actualTimeRangeMs({ speed: 40, rate: 1, hitPosition: 150 })
  assert.ok(Math.abs(got - 275.87569963) < EPS, `got ${got}`)
})

test('倍速 2 且结果超过 11485 时夹到上界 11485', () => {
  // 手算：11485 × 2 × 618 / 643.2 ≈ 22070.06 > 11485 → 11485
  assert.equal(actualTimeRangeMs({ speed: 1, rate: 2, hitPosition: 150 }), 11485)
})

test('结果低于 1 时夹到下界 1', () => {
  // 手算：287.125 × 0.001 × 618 / 643.2 ≈ 0.2759 < 1 → 1
  assert.equal(actualTimeRangeMs({ speed: 40, rate: 0.001, hitPosition: 150 }), 1)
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

// 20b B 段：滑块与提示条的标签（官方 `RulesetSettingsStrings.ScrollSpeedTooltip((int)ComputeScrollTime(speed), speed)`，英文 "{0}ms (speed {1:N1})"，
// `ManiaSettingsSubsection.cs:44`、`ManiaRulesetConfigManager.cs:50`）。毫秒是 (int) 截断，不是四舍五入。
test('标签：速度 8 → 1435ms（11485 / 8 = 1435.625，截断）、速度 8.0', () => {
  assert.equal(scrollSpeedLabel(8), '1435ms（速度 8.0）')
})

test('标签：速度 40 → 287ms（287.125）、速度 1 → 11485ms；7.3 → 1573ms（11485 / 7.3 = 1573.28…）', () => {
  assert.equal(scrollSpeedLabel(40), '287ms（速度 40.0）')
  assert.equal(scrollSpeedLabel(1), '11485ms（速度 1.0）')
  assert.equal(scrollSpeedLabel(7.3), '1573ms（速度 7.3）')
})
