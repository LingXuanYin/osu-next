// 39e 段 1：连击内序号（src/modes/osu/osuComboIndex.ts）。
// 期望值照官方 OsuHitObject.UpdateComboInformation（OsuHitObject.cs:185-209）手算，不从本模块实现倒推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { osuIndexInCurrentCombo, type ComboSequenceObject } from './osuComboIndex.ts'

const circle = (newCombo: boolean): ComboSequenceObject => ({ kind: 'circle', newCombo })
const spinner = (newCombo: boolean): ComboSequenceObject => ({ kind: 'spinner', newCombo })

test('新连击从 0 重新计（OsuHitObject.cs:196-198）', () => {
  assert.deepEqual(
    osuIndexInCurrentCombo([circle(true), circle(false), circle(false), circle(true), circle(false)]),
    [0, 1, 2, 0, 1],
  )
})

test('谱面开头的第一个物件是 0，即使它没有 NewCombo 位（:196 lastObj == null）', () => {
  assert.deepEqual(osuIndexInCurrentCombo([circle(false), circle(false)]), [0, 1])
})

test('转盘之后的物件强制开新连击（:196 lastObj is Spinner），转盘本身不重置', () => {
  // 0 | 转盘接在第 0 个后面 → 1（仍属于前一个连击）| 转盘之后的 circle → 0 | 1
  assert.deepEqual(
    osuIndexInCurrentCombo([circle(false), spinner(false), circle(false), circle(false)]),
    [0, 1, 0, 1],
  )
})

test('转盘带 NewCombo 位也不开新连击（:196 this is not Spinner），之后的物件照常强制新连击', () => {
  assert.deepEqual(
    osuIndexInCurrentCombo([circle(true), circle(false), spinner(true), circle(false)]),
    [0, 1, 2, 0],
  )
})

test('谱面以转盘开头：转盘为 0，紧随其后的物件也为 0', () => {
  assert.deepEqual(osuIndexInCurrentCombo([spinner(false), circle(false), circle(false)]), [0, 0, 1])
})

test('同一连击超过 9 个：序号一直增到 11，不回到 0', () => {
  const objects = Array.from({ length: 12 }, (_, i) => circle(i === 0))
  assert.deepEqual(osuIndexInCurrentCombo(objects), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})

test('超过 9 个之后又开新连击：从 0 重新计', () => {
  const objects = [...Array.from({ length: 12 }, (_, i) => circle(i === 0)), circle(true), circle(false)]
  assert.deepEqual(osuIndexInCurrentCombo(objects), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1])
})

test('空序列返回空数组', () => {
  assert.deepEqual(osuIndexInCurrentCombo([]), [])
})
