// 39e 段 2：连击信息（src/beatmap/comboInformation.ts）。osu 与 catch 共用。
//
// 期望值全部来自独立出处，不从实现倒推：
//   - ppy 自己的测试向量：LegacyBeatmapDecoderTest.cs:455-476（hitobject-combo-offset.osu）与 :1191-1230
//     （spinner-between-objects.osu），断言的是 ComboIndexWithOffsets，osu 与 catch 两个模式同一组数；
//   - 官方 OsuHitObject.UpdateComboInformation（OsuHitObject.cs:185-209）/ CatchHitObject.cs:158-182 手算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from './parser.ts'
import { computeComboInformation, type ComboSequenceObject } from './comboInformation.ts'

function parseFixture(name: string) {
  const text = readFileSync(new URL(`./fixtures/legacy-decoder/${name}`, import.meta.url), 'utf8')
  return parseBeatmap(text, { applyOffsets: false, onWarning: () => {} })
}

const circle = (newCombo: boolean, comboColourSkip = 0): ComboSequenceObject => ({ kind: 'circle', newCombo, comboColourSkip })
const spinner = (newCombo: boolean): ComboSequenceObject => ({ kind: 'spinner', newCombo, comboColourSkip: 0 })

const inCombo = (objects: readonly ComboSequenceObject[]) => computeComboInformation(objects).map((c) => c.indexInCurrentCombo)
const withOffsets = (objects: readonly ComboSequenceObject[]) => computeComboInformation(objects).map((c) => c.comboIndexWithOffsets)
const comboIndex = (objects: readonly ComboSequenceObject[]) => computeComboInformation(objects).map((c) => c.comboIndex)

// ---------------------------------------------------------------------------
// ppy 的测试向量（D378）
// ---------------------------------------------------------------------------

test('ppy TestDecodeBeatmapComboOffsetsOsu/Catch（hitobject-combo-offset.osu）：第 0、2、4、6、8、11 个物件的 ComboIndexWithOffsets = 1、2、3、4、8、9', () => {
  const objects = parseFixture('hitobject-combo-offset.osu').hitObjects
  const got = withOffsets(objects)
  for (const [at, expected] of [[0, 1], [2, 2], [4, 3], [6, 4], [8, 8], [11, 9]] as const) {
    assert.equal(got[at], expected, `第 ${at} 个物件`)
  }
})

test('ppy TestSpinnerNewComboBetweenObjects（spinner-between-objects.osu）：第 0、2、3、5、6、8、9、11、12、14、15、17 个物件的 ComboIndexWithOffsets', () => {
  const objects = parseFixture('spinner-between-objects.osu').hitObjects
  const got = withOffsets(objects)
  for (const [at, expected] of [[0, 1], [2, 2], [3, 2], [5, 3], [6, 3], [8, 4], [9, 4], [11, 5], [12, 6], [14, 7], [15, 8], [17, 9]] as const) {
    assert.equal(got[at], expected, `第 ${at} 个物件`)
  }
})

// ---------------------------------------------------------------------------
// 官方算法手算（逐物件）
// ---------------------------------------------------------------------------

test('谱面第一个物件按 ComboOffset + 1 计：第一个物件带偏移 3 → ComboIndexWithOffsets = 4，ComboIndex = 1（:189-201）', () => {
  const objects = [circle(true, 3), circle(false), circle(true, 2)]
  assert.deepEqual(withOffsets(objects), [4, 4, 7]) // 0+3+1；沿用；4+2+1
  assert.deepEqual(comboIndex(objects), [1, 1, 2]) // ComboIndex 不含偏移：每次新连击 +1
})

test('谱面第一个物件没有偏移：ComboIndex = 1、ComboIndexWithOffsets = 1（官方首个连击从 1 起）', () => {
  assert.deepEqual(withOffsets([circle(false), circle(false)]), [1, 1])
  assert.deepEqual(comboIndex([circle(false), circle(false)]), [1, 1])
})

test('转盘带新连击位也不推进连击序号与颜色序号（:196 this is not Spinner）', () => {
  const objects = [circle(true), circle(false), spinner(true), circle(true)]
  // 转盘沿用 1；转盘之后的 circle 开新连击 → 2
  assert.deepEqual(withOffsets(objects), [1, 1, 1, 2])
  assert.deepEqual(comboIndex(objects), [1, 1, 1, 2])
})

test('转盘之后的第一个物件强制新连击，即使它自己没有新连击位（:196 lastObj is Spinner）', () => {
  assert.deepEqual(withOffsets([circle(true), spinner(false), circle(false), circle(false)]), [1, 1, 2, 2])
  assert.deepEqual(inCombo([circle(true), spinner(false), circle(false), circle(false)]), [0, 1, 0, 1])
})

test('转盘不重置连击内序号：接着前一个物件往下数', () => {
  // 转盘接在第 1 个后面 → 序号 2（仍属前一个连击）；其后的 circle 重新从 0 起
  assert.deepEqual(inCombo([circle(true), circle(false), spinner(true), circle(false)]), [0, 1, 2, 0])
})

test('谱面以转盘开头：转盘不开新连击（ComboIndex 保持 0），其后的第一个物件才开第一个连击', () => {
  const objects = [spinner(true), circle(false), circle(false)]
  assert.deepEqual(comboIndex(objects), [0, 1, 1])
  assert.deepEqual(withOffsets(objects), [0, 1, 1])
  assert.deepEqual(inCombo(objects), [0, 0, 1])
})

test('偏移只在新连击处累加：不开新连击的物件带偏移位也不改颜色序号', () => {
  // 解析器只给「自己带新连击位」的物件设 comboColourSkip，这里直接喂一个不会出现的组合，确认算法只在开新连击时读偏移
  assert.deepEqual(withOffsets([circle(true), circle(false, 5)]), [1, 1])
})

// ---------------------------------------------------------------------------
// 连击内序号（命中圈数字 = 序号 + 1，LegacyMainCirclePiece.cs:151）
// ---------------------------------------------------------------------------

test('新连击从 0 重新计（OsuHitObject.cs:196-198）', () => {
  assert.deepEqual(inCombo([circle(true), circle(false), circle(false), circle(true), circle(false)]), [0, 1, 2, 0, 1])
})

test('谱面开头的第一个物件是 0，即使它没有新连击位（:196 lastObj == null）', () => {
  assert.deepEqual(inCombo([circle(false), circle(false)]), [0, 1])
})

test('同一连击超过 9 个：序号一直增到 11，不回到 0', () => {
  const objects = Array.from({ length: 12 }, (_, i) => circle(i === 0))
  assert.deepEqual(inCombo(objects), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})

test('超过 9 个之后又开新连击：从 0 重新计', () => {
  const objects = [...Array.from({ length: 12 }, (_, i) => circle(i === 0)), circle(true), circle(false)]
  assert.deepEqual(inCombo(objects), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1])
})

test('空序列返回空数组', () => {
  assert.deepEqual(computeComboInformation([]), [])
})
