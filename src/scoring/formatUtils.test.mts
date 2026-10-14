// 官方 `FormatUtils`（`osu.Game/Utils/FormatUtils.cs`，`pinned-b11b274d`）的显示函数。
// 期望值都是**按官方源码手推**的：`FormatAccuracy` 是 `Math.Floor(x · 10^4) / 10^4` 再按 `0.00%` 输出，
// `FormatRank` 是 Humanizer 2.14.1 `ToMetric(decimals)`（银行家舍入、`G15`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { floorToDecimalDigits, formatAccuracy, formatRank } from './formatUtils.ts'

test('floorToDecimalDigits：向下取整，不是四舍五入（FormatUtils.cs:16-20）', () => {
  assert.equal(floorToDecimalDigits(0.99999, 4), 0.9999)
  assert.equal(floorToDecimalDigits(0.12349, 4), 0.1234)
  assert.equal(floorToDecimalDigits(1, 4), 1)
  assert.equal(floorToDecimalDigits(0, 4), 0)
})

test('formatAccuracy：永不进位——89.99999% 不能显示成 90%（官方注释的原例）', () => {
  assert.equal(formatAccuracy(0.8999999), '89.99%')
  assert.equal(formatAccuracy(0.9), '90.00%')
  assert.equal(formatAccuracy(0.99995), '99.99%')
  assert.equal(formatAccuracy(0.999999), '99.99%')
  assert.equal(formatAccuracy(1), '100.00%')
  assert.equal(formatAccuracy(0), '0.00%')
})

test('formatAccuracy：旧写法 (x*100).toFixed(2) 会进位的几个值，现在不进位', () => {
  // 旧写法对这些输入给出 90.00% / 100.00% / 96.00%，评级门槛在整数百分比上，显示与评级会对不上。
  assert.equal((0.899999 * 100).toFixed(2), '90.00')
  assert.equal(formatAccuracy(0.899999), '89.99%')
  assert.equal((0.999951 * 100).toFixed(2), '100.00')
  assert.equal(formatAccuracy(0.999951), '99.99%')
  assert.equal((0.9599999 * 100).toFixed(2), '96.00')
  assert.equal(formatAccuracy(0.9599999), '95.99%')
})

test('formatAccuracy：官方自己的浮点尾巴同样复现（0.57 × 10000 = 5699.999999999999 → 56.99%）', () => {
  // C# 与 JS 的 double 乘法逐位相同，官方会把 0.57 显示成 56.99%；不加容差才是 parity。
  assert.equal(0.57 * 10000, 5699.999999999999)
  assert.equal(formatAccuracy(0.57), '56.99%')
})

test('formatAccuracy：四位小数以内的值原样显示', () => {
  assert.equal(formatAccuracy(0.9876), '98.76%')
  assert.equal(formatAccuracy(0.9601), '96.01%')
  assert.equal(formatAccuracy(0.9301), '93.01%')
  assert.equal(formatAccuracy(0.8854), '88.54%')
})

test('formatRank：< 1000 原样；0 → "0"', () => {
  assert.equal(formatRank(0), '0')
  assert.equal(formatRank(1), '1')
  assert.equal(formatRank(7), '7')
  assert.equal(formatRank(999), '999')
})

test('formatRank：1000 ≤ rank < 10000 保留 1 位小数（银行家舍入）', () => {
  assert.equal(formatRank(1000), '1k')
  assert.equal(formatRank(1234), '1.2k')
  assert.equal(formatRank(1250), '1.2k') // 1.25 恰为中点 → 取偶 1.2
  assert.equal(formatRank(1350), '1.4k') // 13.5 为中点 → 取偶 14
  assert.equal(formatRank(1450), '1.4k') // 14.5 为中点 → 取偶 14
  assert.equal(formatRank(9999), '10k')
})

test('formatRank：rank ≥ 10000 不留小数', () => {
  assert.equal(formatRank(10_000), '10k')
  assert.equal(formatRank(12_345), '12k')
  assert.equal(formatRank(12_500), '12k')
  assert.equal(formatRank(13_500), '14k')
})

test('formatRank：进位到下一个千位时的官方行为（999999 → "1000k"，不修）', () => {
  assert.equal(formatRank(999_999), '1000k')
  assert.equal(formatRank(1_000_000), '1M')
  // 小数位数只看 rank 本身（rank < 10_000 才留 1 位），所以 150 万是 0 位小数：1.5 → 取偶 2。
  assert.equal(formatRank(1_500_000), '2M')
  assert.equal(formatRank(2_500_000), '2M') // 2.5 中点 → 取偶 2
})
