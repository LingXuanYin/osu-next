import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argonColumnSlot, type ArgonSlot } from './argonPalette.ts'

// 期望值一律写字面量。槽位表逐行照官方 ManiaArgonSkinTransformer.cs（pinned-b11b274d）的 getColourForLayout 转录，
// 只看结构不看色值：S 特殊列，Y 黄，O 橙，P 粉，Pu 紫，C 青，G 绿。行号写在测试名里。
// 回落（列数不在 1–10）：先按 :344-345 判特殊列得 S，否则按序号 % 6 取 [Y, O, P, Pu, C, G]（:347-361）。

function slotsOf(columns: number): ArgonSlot[] {
  return Array.from({ length: columns }, (_, i) => argonColumnSlot(columns, i))
}

test('1 列 [Y]（:176-177）', () => {
  assert.deepEqual(slotsOf(1), ['Y'])
})

test('2 列 [G, C]（:179-187）', () => {
  assert.deepEqual(slotsOf(2), ['G', 'C'])
})

test('3 列 [G, S, C]（:189-199）：序号 1 是 S', () => {
  assert.deepEqual(slotsOf(3), ['G', 'S', 'C'])
})

test('4 列 [Y, O, P, Pu]（:201-213）', () => {
  assert.deepEqual(slotsOf(4), ['Y', 'O', 'P', 'Pu'])
})

test('5 列 [P, O, Y, G, C]（:215-229）：没有 S（序号 2 是 Y，虽然它是特殊列）', () => {
  assert.deepEqual(slotsOf(5), ['P', 'O', 'Y', 'G', 'C'])
})

test('6 列 [P, O, G, C, O, P]（:231-247）', () => {
  assert.deepEqual(slotsOf(6), ['P', 'O', 'G', 'C', 'O', 'P'])
})

test('7 列 [P, O, P, S, P, O, P]（:249-267）：中间一项（序号 3）是 S', () => {
  assert.deepEqual(slotsOf(7), ['P', 'O', 'P', 'S', 'P', 'O', 'P'])
})

test('8 列 [Pu, P, O, G, C, O, P, Pu]（:269-289）', () => {
  assert.deepEqual(slotsOf(8), ['Pu', 'P', 'O', 'G', 'C', 'O', 'P', 'Pu'])
})

test('9 列 [Pu, P, O, Y, S, Y, O, P, Pu]（:291-313）：序号 4 是 S', () => {
  assert.deepEqual(slotsOf(9), ['Pu', 'P', 'O', 'Y', 'S', 'Y', 'O', 'P', 'Pu'])
})

test('10 列 [Pu, P, O, Y, G, C, Y, O, P, Pu]（:315-339）：没有 S', () => {
  assert.deepEqual(slotsOf(10), ['Pu', 'P', 'O', 'Y', 'G', 'C', 'Y', 'O', 'P', 'Pu'])
})

test('检查点：(4,0)=Y，(4,3)=Pu，(3,1)=S，(9,4)=S，(10,4)=G，(10,9)=Pu', () => {
  assert.equal(argonColumnSlot(4, 0), 'Y')
  assert.equal(argonColumnSlot(4, 3), 'Pu')
  assert.equal(argonColumnSlot(3, 1), 'S')
  assert.equal(argonColumnSlot(9, 4), 'S')
  assert.equal(argonColumnSlot(10, 4), 'G')
  assert.equal(argonColumnSlot(10, 9), 'Pu')
})

test('回落 11 列：(11,5)=S（11 为奇数，floor(11/2)=5）；(11,6)=Y（6 % 6 = 0）', () => {
  assert.equal(argonColumnSlot(11, 5), 'S')
  assert.equal(argonColumnSlot(11, 6), 'Y')
})

test('回落：13 列 (13,6)=S（floor(13/2)=6）；12 列 (12,6)=Y（偶数无特殊列，6 % 6 = 0）', () => {
  assert.equal(argonColumnSlot(13, 6), 'S')
  assert.equal(argonColumnSlot(12, 6), 'Y')
})

test('回落边界 0 列与 1 列：(0,0)=Y（不取余，无特殊列，0 % 6 = 0）；(1,0)=Y（表）', () => {
  assert.equal(argonColumnSlot(0, 0), 'Y')
  assert.equal(argonColumnSlot(1, 0), 'Y')
})

test('序号越界按列数取余：(4,4)=Y（4 % 4 = 0），(4,7)=Pu（7 % 4 = 3），(10,12)=O（12 % 10 = 2），(11,17)=Y（17 % 11 = 6，再 % 6 = 0）', () => {
  assert.equal(argonColumnSlot(4, 4), 'Y')
  assert.equal(argonColumnSlot(4, 7), 'Pu')
  assert.equal(argonColumnSlot(10, 12), 'O')
  assert.equal(argonColumnSlot(11, 17), 'Y')
})

test('负序号按正模取余：(4,-1)=Pu（(-1) 正模 4 = 3）', () => {
  assert.equal(argonColumnSlot(4, -1), 'Pu')
})
