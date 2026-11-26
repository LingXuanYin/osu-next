import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARGON_COLUMN_WIDTHS, argonIsSpecialColumn, argonStageGeometry } from './argonStage.ts'

// 期望值一律写字面量，算式写在旁边的注释里；不 import 生产模块的常数来算期望。
// 官方数值（pinned-b11b274d）：舞台上下各留 30；判定线回落 110；框架高 768；列宽 60，特殊列 ×2；列距左右各 1。
// 舞台内容框 [30, 738]：Down 判定线 738 − 110 = 628；Up 判定线 30 + 110 = 140（镜像轴 384）；滚动长度 738 − 30 − 110 = 598。
// 判定热区高 42 × 0.82 = 34.44。

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: got ${actual}, want ${expected}`)
}

test('特殊列：偶数列数没有；奇数列数取 floor(列数 / 2)', () => {
  assert.equal(argonIsSpecialColumn(8, 4), false) // 8 为偶数
  assert.equal(argonIsSpecialColumn(10, 5), false) // 10 为偶数
  assert.equal(argonIsSpecialColumn(4, 2), false) // 4 为偶数
  assert.equal(argonIsSpecialColumn(1, 0), true) // 1 列时唯一的一列
  assert.equal(argonIsSpecialColumn(3, 1), true) // floor(3 / 2) = 1
  assert.equal(argonIsSpecialColumn(5, 2), true) // floor(5 / 2) = 2
  assert.equal(argonIsSpecialColumn(7, 3), true) // floor(7 / 2) = 3
  assert.equal(argonIsSpecialColumn(7, 2), false) // 2 ≠ 3
  assert.equal(argonIsSpecialColumn(9, 4), true) // floor(9 / 2) = 4
  assert.equal(argonIsSpecialColumn(11, 5), true) // floor(11 / 2) = 5
  assert.equal(argonIsSpecialColumn(0, 0), false) // 0 为偶数
})

test('4 列、Down：判定线 628，滚动长度 598，列宽全 60，舞台宽 248', () => {
  const g = argonStageGeometry({ columns: 4, direction: 'down' })
  near(g.stageTop, 30, 'stageTop') // 舞台顶 30
  near(g.stageBottom, 738, 'stageBottom') // 768 − 30 = 738
  near(g.hitLineY, 628, 'hitLineY') // 738 − 110 = 628
  near(g.scrollLength, 598, 'scrollLength') // 738 − 30 − 110 = 598
  assert.deepEqual(g.columnWidths, [60, 60, 60, 60]) // 普通列 60
  near(g.columnSpacing, 1, 'columnSpacing') // 列距左右各 1
  near(g.stageWidth, 248, 'stageWidth') // 4 × 60 + 4 × 2 = 248
  near(g.hitTargetHeight, 34.44, 'hitTargetHeight') // 42 × 0.82 = 34.44
})

test('4 列、Up：判定线镜像到 140，滚动长度仍是 598', () => {
  const g = argonStageGeometry({ columns: 4, direction: 'up' })
  near(g.hitLineY, 140, 'hitLineY') // 30 + 110 = 140；镜像：30 + 738 − 628 = 140
  near(g.scrollLength, 598, 'scrollLength') // 738 − 140 = 598
  near(g.stageWidth, 248, 'stageWidth') // 与 Down 同
  near(g.hitTargetHeight, 34.44, 'hitTargetHeight') // 42 × 0.82 = 34.44
})

test('7 列、Down：中间一列（第 3 个，序号 3）是特殊列，宽 120，舞台宽 494', () => {
  const g = argonStageGeometry({ columns: 7, direction: 'down' })
  assert.deepEqual(g.columnWidths, [60, 60, 60, 120, 60, 60, 60]) // 序号 3 为 60 × 2
  near(g.stageWidth, 494, 'stageWidth') // 6 × 60 + 120 + 7 × 2 = 494
  near(g.hitLineY, 628, 'hitLineY') // 738 − 110
  near(g.scrollLength, 598, 'scrollLength') // 738 − 30 − 110
})

test('7 列、Up：判定线 140，特殊列仍在序号 3', () => {
  const g = argonStageGeometry({ columns: 7, direction: 'up' })
  assert.deepEqual(g.columnWidths, [60, 60, 60, 120, 60, 60, 60]) // 序号 3 为 120
  near(g.hitLineY, 140, 'hitLineY') // 30 + 110
  near(g.stageWidth, 494, 'stageWidth') // 6 × 60 + 120 + 7 × 2
})

test('3 列、Down：中间列 120，舞台宽 246', () => {
  const g = argonStageGeometry({ columns: 3, direction: 'down' })
  assert.deepEqual(g.columnWidths, [60, 120, 60]) // 序号 1 为特殊列
  near(g.stageWidth, 246, 'stageWidth') // 2 × 60 + 120 + 3 × 2 = 246
})

test('1 列、Down：唯一一列是特殊列，宽 120，舞台宽 122', () => {
  const g = argonStageGeometry({ columns: 1, direction: 'down' })
  assert.deepEqual(g.columnWidths, [120]) // 1 列时序号 0 为特殊列
  near(g.stageWidth, 122, 'stageWidth') // 120 + 1 × 2 = 122
})

test('10 列、Down：没有特殊列，全 60，舞台宽 620，判定线 628', () => {
  const g = argonStageGeometry({ columns: 10, direction: 'down' })
  assert.deepEqual(g.columnWidths, [60, 60, 60, 60, 60, 60, 60, 60, 60, 60]) // 偶数列数无特殊列
  near(g.stageWidth, 620, 'stageWidth') // 10 × 60 + 10 × 2 = 620
  near(g.hitLineY, 628, 'hitLineY') // 738 − 110
})

test('10 列、Up：判定线 140，舞台宽 620', () => {
  const g = argonStageGeometry({ columns: 10, direction: 'up' })
  near(g.hitLineY, 140, 'hitLineY') // 30 + 110
  near(g.stageWidth, 620, 'stageWidth') // 10 × 60 + 10 × 2
})

test('hitPosition 参数化（builtin 不用）：124.8 时 Down 判定线 613.2，Up 判定线 154.8', () => {
  const down = argonStageGeometry({ columns: 4, direction: 'down', hitPosition: 124.8 })
  near(down.hitLineY, 613.2, 'down hitLineY') // 738 − 124.8 = 613.2
  near(down.scrollLength, 583.2, 'down scrollLength') // 708 − 124.8 = 583.2
  const up = argonStageGeometry({ columns: 4, direction: 'up', hitPosition: 124.8 })
  near(up.hitLineY, 154.8, 'up hitLineY') // 30 + 124.8 = 154.8
})

// 350：烘焙在装配期预先做完内置外观的全部纹理，覆盖的列宽必须包含几何给出的每一种列宽（否则开局之后还会在第一次 render 时补烘）。
test('350：内置外观的列宽只有两种（普通列 60、特殊列 120），预烘的列宽覆盖任何列数、任何方向下的每一列', () => {
  assert.deepEqual([...ARGON_COLUMN_WIDTHS], [60, 120])
  for (const direction of ['down', 'up'] as const) {
    for (let columns = 1; columns <= 18; columns++) {
      for (const width of argonStageGeometry({ columns, direction }).columnWidths) {
        assert.ok(ARGON_COLUMN_WIDTHS.includes(width), `${columns} 列 ${direction}：宽 ${width} 不在预烘的列宽里`)
      }
    }
  }
})
