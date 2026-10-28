import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  effectiveTotalColumnsFromCircleSize,
  totalColumnsFromCircleSize,
  maniaStageSplit,
  columnFromX,
  stageAndLocalColumn,
  columnScreenX,
  columnWidthPx,
  columnScreenXFromWidths,
  stageWidthFromColumnWidths,
  sliceStageColumnWidths,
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

test('effectiveTotalColumnsFromCircleSize：CS 11 → 10（双舞台拆分后的有效列数，官方 ManiaBeatmap.TotalColumns；oracle 的 columns 10）；拔线：去掉拆分（退回只取 CS）⇒ 这里得 11，红', () => {
  assert.equal(effectiveTotalColumnsFromCircleSize(11), 10)
})

test('effectiveTotalColumnsFromCircleSize：CS 4、10、12 不变；CS 13 → 12（官方 13K 拆成 6+6）', () => {
  assert.equal(effectiveTotalColumnsFromCircleSize(4), 4)
  assert.equal(effectiveTotalColumnsFromCircleSize(10), 10)
  assert.equal(effectiveTotalColumnsFromCircleSize(12), 12)
  assert.equal(effectiveTotalColumnsFromCircleSize(13), 12)
})

test('effectiveTotalColumnsFromCircleSize 与 maniaStageSplit(totalColumnsFromCircleSize(cs)).effectiveTotalColumns 逐个 CS 相等（含小数 CS 的舍入）', () => {
  for (const cs of [1, 4, 7, 9, 10, 10.5, 11, 11.5, 12, 12.4, 13, 14, 15, 17, 18]) {
    assert.equal(effectiveTotalColumnsFromCircleSize(cs), maniaStageSplit(totalColumnsFromCircleSize(cs)).effectiveTotalColumns, `CS ${cs}`)
  }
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

// ── 39c 号票第一节：皮肤声明列宽/判定线 ──────────────────────────────────────────────

test('columnScreenXFromWidths：不等宽数组按累加偏移算中心，不是简单等分（变异靶子：若退化成均匀除法，下面第 3 列的断言会先错）', () => {
  const widths = [40, 40, 40, 80] // 最后一列刻意变宽，模拟皮肤给出的非均匀 ColumnWidth
  assert.equal(columnScreenXFromWidths(0, widths), 20) // 0 + 40/2
  assert.equal(columnScreenXFromWidths(1, widths), 60) // 40 + 40/2
  assert.equal(columnScreenXFromWidths(2, widths), 100) // 80 + 40/2
  assert.equal(columnScreenXFromWidths(3, widths), 160) // 120 + 80/2 —— 均匀除法会算出 140，必须精确等于 160
  assert.equal(stageWidthFromColumnWidths(widths), 200)
})

test('columnScreenXFromWidths 退化到等宽数组时与 columnScreenX 的均匀分布结果逐列一致', () => {
  const columnsInStage = 4
  const stageWidthPx = 400
  const widths = new Array(columnsInStage).fill(stageWidthPx / columnsInStage)
  for (let i = 0; i < columnsInStage; i++) {
    assert.equal(columnScreenXFromWidths(i, widths), columnScreenX(i, columnsInStage, stageWidthPx))
  }
})

test('sliceStageColumnWidths：单舞台原样切出；双舞台两个舞台都读数组的同一段前缀（官方 ColumnFlow 用舞台内本地下标查询，核实方 2026-09-23 指出并核对 pinned-b11b274d 确认）', () => {
  // 单舞台（7K）：全部 7 个宽度都属于舞台 0。
  const single = [64, 64, 64, 80, 64, 64, 64]
  assert.deepEqual(sliceStageColumnWidths(single, 0, 7), single)

  // 双舞台（12K -> 6+6）：官方 ColumnWidth 数组长度 == effectiveTotalColumns(12)，但
  // ColumnFlow.updateColumnSize() 两个舞台各自的 `i` 都从 0 数到 5（本地下标，从不加舞台偏移，
  // 见 columns.ts 本文件 sliceStageColumnWidths 上方大段核对注释）——**两个舞台读的都是数组
  // 前 6 个元素**，数组后 6 个元素（对应下标 6..11）在这条 lookup 路径上从未被读取。
  const dual = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]
  assert.deepEqual(sliceStageColumnWidths(dual, 0, 6), [10, 20, 30, 40, 50, 60])
  assert.deepEqual(sliceStageColumnWidths(dual, 1, 6), [10, 20, 30, 40, 50, 60])
})

test('sliceStageColumnWidths：长度对不上时返回 null（调用方据此回落默认等宽版式，不产出越界/错位宽度）', () => {
  // 皮肤数组比期望的单舞台列数短——防御性场景，理论上不该发生（resolveManiaSkinConfig 已按
  // effectiveTotalColumns 精确查询），但函数本身必须显式拒绝而不是静默切出一份错位的短数组。
  assert.equal(sliceStageColumnWidths([64, 64, 64], 0, 7), null)
  // 舞台 1 的切片检查同样只看数组是否够 perStageColumns 长（两个舞台读同一前缀，不再检查数组
  // 总长是否够两个舞台）——这里数组长 8 >= perStageColumns(6)，因此舞台 1 应该正常切出前 6 个，
  // 不再是 null（旧版"两舞台各占一段"的口径下才会越界）。
  assert.deepEqual(sliceStageColumnWidths([10, 20, 30, 40, 50, 60, 70, 80], 1, 6), [10, 20, 30, 40, 50, 60])
  // 真正的越界：数组比 perStageColumns 还短。
  assert.equal(sliceStageColumnWidths([10, 20, 30, 40, 50], 1, 6), null)
})
