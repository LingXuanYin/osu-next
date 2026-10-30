// 39h 第一阶段：皮肤 `ColumnSpacing` 进版式的纯函数单测（`columns.ts` 的 `columnMarginsFromSpacing` 等）。不起 Pixi。
// 期望值由官方规则手写，出处见各 `test(...)` 标题与注释。
//   - `LegacySkin.cs:263-275`（`lookupForMania`）：LeftColumnSpacing(i) = i==0 ? 0 : ColumnSpacing[i-1]/2；
//     RightColumnSpacing(i) = i==ColumnSpacing.Length ? 0 : ColumnSpacing[i]/2。
//   - `ColumnFlow.cs:125-146`：每列 Margin = {Left, Right}，`i` 是舞台内局部下标，列水平排布。
//   - `LegacyManiaSkinConfiguration.cs:72`：ColumnSpacing 长度 = 键位数 - 1。
//   - 解码时已乘 `POSITION_SCALE_FACTOR = 1.6`（`LegacyManiaSkinDecoder.cs:82`、`:211-212`），本文件的输入就是解码后的逻辑单位。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columnMarginsFromSpacing, columnScreenXWithMargins, columnSpanWithMargins, stageWidthWithMargins, type ColumnMarginLogical } from './columns.ts'

function approx(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} expected ${expected}, got ${actual}`)
}

test('列距边际：4K 的 Left/Right 按官方 LegacySkin.cs:263-275 逐列取值（解码后的 16、32、48）', () => {
  // ColumnSpacing = [16, 32, 48]（即皮肤写的 10、20、30 乘 1.6）。
  // 列 0：Left 0（i==0），Right 16/2 = 8。
  // 列 1：Left 16/2 = 8，Right 32/2 = 16。
  // 列 2：Left 32/2 = 16，Right 48/2 = 24。
  // 列 3：Left 48/2 = 24，Right 0（i == 长度 3）。
  const margins = columnMarginsFromSpacing([16, 32, 48], 4)
  assert.deepEqual(margins, [
    { left: 0, right: 8 },
    { left: 8, right: 16 },
    { left: 16, right: 24 },
    { left: 24, right: 0 },
  ])
})

test('列距：相邻两列的空隙 = 右列 Left + 左列 Right = ColumnSpacing[i]（官方 ColumnFlow 的 Margin 相加）', () => {
  const spacing = [16, 32, 48]
  const margins = columnMarginsFromSpacing(spacing, 4)
  for (let i = 0; i < spacing.length; i++) {
    const gap = margins[i]!.right + margins[i + 1]!.left
    approx(gap, spacing[i]!, `列 ${i} 与列 ${i + 1} 之间的空隙`)
  }
})

test('列距：x 位置是列宽与间距的累加（4K，列宽 48，列距 16/32/48）', () => {
  // 列宽 48（皮肤写 30 乘 1.6）。列起点：列 0 从 0 开始；列 1 = 48 + 16 = 64；列 2 = 64 + 48 + 32 = 144；列 3 = 144 + 48 + 48 = 240。
  // 列中心 = 列起点 + 24：24、88、168、264。
  const widths = [48, 48, 48, 48]
  const margins = columnMarginsFromSpacing([16, 32, 48], 4)
  const centres = [0, 1, 2, 3].map((i) => columnScreenXWithMargins(i, widths, margins))
  assert.deepEqual(centres, [24, 88, 168, 264])
  // 列区间：列 2 是 [144, 192]。
  assert.deepEqual(columnSpanWithMargins(2, widths, margins), { left: 144, right: 192 })
  // 舞台总宽 = 4×48 + (16+32+48) = 288。
  approx(stageWidthWithMargins(widths, margins), 288)
})

test('列距：没有列距（空数组）时，列中心与改之前的连续排布一致（手算：宽 40、30、50 → 中心 20、55、95）', () => {
  const widths = [40, 30, 50]
  const zero: ColumnMarginLogical[] = columnMarginsFromSpacing([], 3)
  assert.deepEqual(zero, [
    { left: 0, right: 0 },
    { left: 0, right: 0 },
    { left: 0, right: 0 },
  ])
  assert.deepEqual([0, 1, 2].map((i) => columnScreenXWithMargins(i, widths, zero)), [20, 55, 95])
  approx(stageWidthWithMargins(widths, zero), 120)
})

test('列距：双舞台（12K 切成两段 6 列）时，舞台内最右一列的 Right 取 ColumnSpacing[5]/2，不为 0（官方 LegacySkin.cs:272 用的是整谱长度）', () => {
  // 12K 的 ColumnSpacing 长度为 11（LegacyManiaSkinConfiguration.cs:72）。两段都用各自的局部下标 0..5 去查它。
  // 局部下标 5 不等于长度 11，所以 Right(5) = ColumnSpacing[5]/2，不是 0。
  const spacing = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]
  const margins = columnMarginsFromSpacing(spacing, 6)
  assert.equal(margins[0]!.left, 0)
  approx(margins[5]!.right, spacing[5]! / 2)
  assert.notEqual(margins[5]!.right, 0)
})
