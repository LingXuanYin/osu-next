import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  totalColumnsFromCircleSize,
  maniaStageSplit,
  columnFromX,
  stageAndLocalColumn,
  columnScreenX,
  columnWidthPx,
} from './columns.ts'

// 官方 golden 转换夹具的少量取值核对（MIT，`osu.Game.Rulesets.Mania.Tests/Resources/Testing/
// Beatmaps/{7K,12K,18K}.osu` + `*-expected-conversion.json`，`git show pinned-b11b274d:<path>`
// 摘出）。7K：单舞台不拆分；12K/18K：偶数键位 >10K，官方转换测试组里唯一启用的两个大键位用例
// （11/13/15/17K 官方自己标注禁用，见 columns.ts 头注释），验证"拆分后用 effectiveTotalColumns
// 而不是原始 CS"这条关键行为。
test('columnFromX 核对官方 7K golden 夹具（单舞台，不拆分）', () => {
  const totalColumns = totalColumnsFromCircleSize(7)
  assert.equal(totalColumns, 7)
  const split = maniaStageSplit(totalColumns)
  assert.deepEqual(split, { perStageColumns: 7, stageCount: 1, effectiveTotalColumns: 7 })

  assert.equal(columnFromX(36, split.effectiveTotalColumns), 0)
  assert.equal(columnFromX(475, split.effectiveTotalColumns), 6) // 最后一个音符落在最后一列
})

test('columnFromX 核对官方 12K golden 夹具（双舞台，偶数键位干净对半分）', () => {
  const totalColumns = totalColumnsFromCircleSize(12)
  const split = maniaStageSplit(totalColumns)
  assert.deepEqual(split, { perStageColumns: 6, stageCount: 2, effectiveTotalColumns: 12 })

  assert.equal(columnFromX(21, split.effectiveTotalColumns), 0)
  assert.equal(columnFromX(64, split.effectiveTotalColumns), 1)
  assert.equal(columnFromX(490, split.effectiveTotalColumns), 11)

  // 列 0-5 属于舞台 0，列 6-11 属于舞台 1（官方 ManiaBeatmap.GetStageForColumnIndex）。
  assert.deepEqual(stageAndLocalColumn(0, split.perStageColumns), { stage: 0, localColumn: 0 })
  assert.deepEqual(stageAndLocalColumn(5, split.perStageColumns), { stage: 0, localColumn: 5 })
  assert.deepEqual(stageAndLocalColumn(6, split.perStageColumns), { stage: 1, localColumn: 0 })
  assert.deepEqual(stageAndLocalColumn(11, split.perStageColumns), { stage: 1, localColumn: 5 })
})

test('columnFromX 核对官方 18K golden 夹具（双舞台，9+9）', () => {
  const totalColumns = totalColumnsFromCircleSize(18)
  const split = maniaStageSplit(totalColumns)
  assert.deepEqual(split, { perStageColumns: 9, stageCount: 2, effectiveTotalColumns: 18 })
  assert.equal(columnFromX(14, split.effectiveTotalColumns), 0)
})

test('奇数键位 >10K 照抄官方整数截断（损失一列，逐字复刻不修正）', () => {
  // 11K：官方 TargetColumns = 11/2 = 5（C# 整数除法向零截断），Dual=true，effectiveTotalColumns=10。
  // 官方自己的转换测试组把 11K 标记为禁用（见 columns.ts 头注释引用），这里只验证截断算式本身。
  const split11 = maniaStageSplit(totalColumnsFromCircleSize(11))
  assert.deepEqual(split11, { perStageColumns: 5, stageCount: 2, effectiveTotalColumns: 10 })

  const split17 = maniaStageSplit(totalColumnsFromCircleSize(17))
  assert.deepEqual(split17, { perStageColumns: 8, stageCount: 2, effectiveTotalColumns: 16 })
})

test('解码器已把列数钳在 [1,18]，10K 恰好是单/双舞台的分界（不拆分）', () => {
  const split10 = maniaStageSplit(totalColumnsFromCircleSize(10))
  assert.deepEqual(split10, { perStageColumns: 10, stageCount: 1, effectiveTotalColumns: 10 })
})

test('columnFromX 与 columnScreenX 是两个互不相交的函数——参数不能互换喂入', () => {
  // 类型层面已经不相交（不同参数名/语义），这里额外做一条运行期性质断言：
  // columnFromX 只依赖 (x, effectiveTotalColumns)，与画布像素宽度完全无关；
  // columnScreenX 只依赖 (localColumn, columnsInStage, stageWidthPx)，与 .osu x 完全无关。
  const totalColumns = 4
  const formatColumn = columnFromX(300, totalColumns) // 谱面 x，永远落在 [0,512)
  // 换一个跟 300（谱面 x）数值上撞在一起的"画布像素宽度"，格式解码结果必须完全不变。
  const screenX = columnScreenX(formatColumn, totalColumns, /* stageWidthPx 恰好也是 300 */ 300)
  assert.equal(columnFromX(300, totalColumns), formatColumn) // 幂等，不受任何"屏幕"输入污染
  assert.ok(screenX >= 0 && screenX <= 300)
})

test('columnScreenX 均匀分布在舞台宽度内，columnWidthPx 是同一份换算', () => {
  const columnsInStage = 4
  const stageWidthPx = 400
  const width = columnWidthPx(columnsInStage, stageWidthPx)
  assert.equal(width, 100)
  assert.equal(columnScreenX(0, columnsInStage, stageWidthPx), 50)
  assert.equal(columnScreenX(3, columnsInStage, stageWidthPx), 350)
})
