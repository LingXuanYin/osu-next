// 39h 第一阶段：逐列贴图的纯规则单测（`maniaColumnTextures.ts`）。不起 Pixi。
// 期望值由官方规则手写，出处见各 `test(...)` 标题与注释；不从实现里反推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maniaColumnKind, pickManiaColumnTexture, type ManiaColumnKind } from './maniaColumnTextures.ts'

/** 把一列的列类型表按列排开。官方 `LegacyManiaColumnElement.load`（`LegacyManiaColumnElement.cs:33-40`）。 */
function kindsOf(perStageColumns: number): string[] {
  return Array.from({ length: perStageColumns }, (_, c) => maniaColumnKind(c, perStageColumns))
}

test('列类型：奇数键位的中间列是 S，其余按到边缘的距离奇偶取 1 / 2（官方 StageDefinition.cs:32 与 LegacyManiaColumnElement.cs:33-40）', () => {
  // 4K：距边缘 0,1,1,0 → 1,2,2,1；无中间列。
  assert.deepEqual(kindsOf(4), ['1', '2', '2', '1'])
  // 5K：中间列 2 是 S；距边缘 0,1,_,1,0 → 1,2,_,2,1。
  assert.deepEqual(kindsOf(5), ['1', '2', 'S', '2', '1'])
  // 7K：中间列 3 是 S；0,1,2,_,2,1,0 → 1,2,1,_,1,2,1。
  assert.deepEqual(kindsOf(7), ['1', '2', '1', 'S', '1', '2', '1'])
  // 9K：中间列 4 是 S；0,1,2,3,_,3,2,1,0 → 1,2,1,2,_,2,1,2,1。
  assert.deepEqual(kindsOf(9), ['1', '2', '1', '2', 'S', '2', '1', '2', '1'])
  // 3K、1K 的边界：1K 唯一的一列就是中间列（1 % 2 == 1 且 0 == 1/2）。
  assert.deepEqual(kindsOf(3), ['1', 'S', '1'])
  assert.deepEqual(kindsOf(1), ['S'])
})

test('列类型：偶数键位没有中间特殊列（StageDefinition.IsSpecialColumn 的 Columns % 2 == 1 条件）', () => {
  // 6K：0,1,2,2,1,0 → 1,2,1,1,2,1，无 S。
  assert.deepEqual(kindsOf(6), ['1', '2', '1', '1', '2', '1'])
  assert.ok(!kindsOf(6).includes('S'))
  assert.ok(!kindsOf(8).includes('S'))
})

test('逐列贴图：没有声明时，每级回落到 mania-note{F}（官方 LegacyNotePiece.cs:82-102）', () => {
  const exists = (n: string): boolean => n === 'mania-note2'
  const pick = pickManiaColumnTexture('note', 2, '2', {}, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'mania-note2' })
})

test('逐列贴图：NoteImageN 声明了且文件存在，盖过回落名（官方 LegacyNotePiece.cs:99-100 的 ?? 只看声明）', () => {
  const exists = (n: string): boolean => n === 'custom' || n === 'mania-note2'
  const pick = pickManiaColumnTexture('note', 2, '2', { NoteImage2: 'custom' }, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'custom' })
})

test('逐列贴图：NoteImageN 声明了但文件缺失，单级链得到官方的空（hidden），不回落到 mania-note{F}', () => {
  // 官方 `GetAnimationFromLookup`：`cfg ?? "mania-note2"` 取到 `custom`，`skin.GetAnimation("custom")` 为 null，
  // 外层 `GetAnimation(skin) ?? Empty()` 得到空；`??` 不会因为文件缺失而改用回落名。
  const exists = (n: string): boolean => n === 'mania-note2'
  const pick = pickManiaColumnTexture('note', 2, '2', { NoteImage2: 'custom' }, exists)
  assert.deepEqual(pick, { kind: 'hidden' })
})

test('逐列贴图：没声明也没有任何回落文件，得到内置图（builtin）', () => {
  const pick = pickManiaColumnTexture('note', 0, '1', {}, () => false)
  assert.deepEqual(pick, { kind: 'builtin' })
})

test('逐列贴图：长条头，声明的 NoteImageNH 缺文件时继续下一级 NoteImageN（官方 LegacyHoldNoteHeadPiece.cs:49-50）', () => {
  const exists = (n: string): boolean => n === 'n2'
  const pick = pickManiaColumnTexture('head', 2, '1', { NoteImage2H: 'hd', NoteImage2: 'n2' }, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'n2' })
})

test('逐列贴图：长条头，没声明 H 时先试 mania-note{F}H（官方 LegacyNotePiece.cs:90-91 的回落名带后缀 H）', () => {
  const exists = (n: string): boolean => n === 'mania-note1H'
  const pick = pickManiaColumnTexture('head', 0, '1', {}, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'mania-note1H' })
})

test('逐列贴图：长条头，没声明 H 且 mania-note{F}H 缺失时，退到 mania-note{F}（第二级）', () => {
  const exists = (n: string): boolean => n === 'mania-note1'
  const pick = pickManiaColumnTexture('head', 0, '1', {}, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'mania-note1' })
})

test('逐列贴图：长条尾，三级链的末级是回落名时得到 mania-note{F}，前面声明的缺文件不影响（官方 LegacyHoldNoteTailPiece.cs:55-60）', () => {
  const exists = (n: string): boolean => n === 'mania-note1'
  const pick = pickManiaColumnTexture('tail', 0, '1', { NoteImage0T: 't', NoteImage0H: 'h' }, exists)
  assert.deepEqual(pick, { kind: 'texture', name: 'mania-note1' })
})

test('逐列贴图：长条尾，三级都声明且都缺文件，末级是声明的，得到 hidden', () => {
  const pick = pickManiaColumnTexture('tail', 0, '1', { NoteImage0T: 't', NoteImage0H: 'h', NoteImage0: 'n' }, () => false)
  assert.deepEqual(pick, { kind: 'hidden' })
})

test('逐列贴图：长条身只有一级 NoteImageNL → mania-note{F}L（官方 LegacyBodyPiece.cs:45-46）', () => {
  assert.deepEqual(pickManiaColumnTexture('body', 3, '2', { NoteImage3L: 'b' }, (n) => n === 'b'), { kind: 'texture', name: 'b' })
  assert.deepEqual(pickManiaColumnTexture('body', 3, '2', {}, (n) => n === 'mania-note2L'), { kind: 'texture', name: 'mania-note2L' })
})

test('逐列贴图：按键的 KeyImageN 与按下态 KeyImageND，回落 mania-key{F} / mania-key{F}D（官方 LegacyKeyArea.cs:38-42）', () => {
  const exists = (n: string): boolean => n === 'k1' || n === 'mania-key2D'
  assert.deepEqual(pickManiaColumnTexture('key', 1, '2', { KeyImage1: 'k1' }, exists), { kind: 'texture', name: 'k1' })
  assert.deepEqual(pickManiaColumnTexture('keyDown', 1, '2', {}, exists), { kind: 'texture', name: 'mania-key2D' })
})

test('逐列贴图：按键的 KeyImageN 声明了缺文件 → hidden；没声明且回落文件也没有 → builtin', () => {
  assert.deepEqual(pickManiaColumnTexture('key', 1, '2', { KeyImage1: 'k1' }, () => false), { kind: 'hidden' })
  assert.deepEqual(pickManiaColumnTexture('key', 1, '2', {}, () => false), { kind: 'builtin' })
})

test('逐列贴图：中间特殊列 S 的回落名是 mania-noteS / mania-keyS（官方 LegacyManiaColumnElement.cs:34）', () => {
  const kind: ManiaColumnKind = 'S'
  assert.deepEqual(pickManiaColumnTexture('note', 3, kind, {}, (n) => n === 'mania-noteS'), { kind: 'texture', name: 'mania-noteS' })
  assert.deepEqual(pickManiaColumnTexture('key', 3, kind, {}, (n) => n === 'mania-keyS'), { kind: 'texture', name: 'mania-keyS' })
})
