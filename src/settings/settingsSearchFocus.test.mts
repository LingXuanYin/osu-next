// 32c 第二阶段（第一阶段审查裁定 4）：设置抽屉搜索框的常驻焦点，按键时交还的判断（纯函数）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldHandBackToDrawerSearch, type DrawerSearchContext } from './settingsSearchFocus.ts'

const ev = (key: string, extra: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; defaultPrevented: boolean; isComposing: boolean }> = {}) => ({
  key,
  code: `Key${key.toUpperCase()}`,
  ctrlKey: extra.ctrlKey ?? false,
  shiftKey: false,
  altKey: extra.altKey ?? false,
  metaKey: extra.metaKey ?? false,
  defaultPrevented: extra.defaultPrevented ?? false,
  isComposing: extra.isComposing ?? false,
})

/** 焦点在 body 上、抽屉开着、搜索框可用：转发的基准情形。 */
const onBody: DrawerSearchContext = {
  searchAvailable: true,
  coarsePointer: false,
  targetInScope: true,
  targetIsSearch: false,
  targetKind: 'other',
}

test('焦点在 body 上按下可打印字母：交还搜索框', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), onBody), true)
})

test('焦点在抽屉里的按钮上按下可打印字符：交还（按钮不收文字）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('k'), { ...onBody, targetKind: 'other' }), true)
})

test('焦点在复选框、滑块、下拉等原生部件上：交还', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('k'), { ...onBody, targetKind: 'widget' }), true)
})

test('焦点已经在搜索框里：不转发（字本来就进去）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), { ...onBody, targetIsSearch: true, targetKind: 'text' }), false)
})

test('焦点在别的文本框里：不转发（文本框自己收字）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), { ...onBody, targetKind: 'text' }), false)
})

test('目标不在抽屉范围内（比如贴左的工具栏设置按钮）：不转发', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), { ...onBody, targetInScope: false }), false)
})

test('键已被改键录入等处理过（defaultPrevented）：不转发——录入期间打的字不进搜索框', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a', { defaultPrevented: true }), onBody), false)
})

test('Ctrl / Alt / Meta 组合：不转发（全局快捷键自己处理）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('t', { ctrlKey: true }), onBody), false)
  assert.equal(shouldHandBackToDrawerSearch(ev('t', { altKey: true }), onBody), false)
  assert.equal(shouldHandBackToDrawerSearch(ev('t', { metaKey: true }), onBody), false)
})

test('空格：不转发（它是按钮、复选框的原生激活键）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev(' '), onBody), false)
})

test('输入法组合中的键：不转发', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('n', { isComposing: true }), onBody), false)
})

test('功能键与方向键不是可打印字符：不转发', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('F8'), onBody), false)
  assert.equal(shouldHandBackToDrawerSearch(ev('ArrowRight'), onBody), false)
  assert.equal(shouldHandBackToDrawerSearch(ev('Tab'), onBody), false)
  assert.equal(shouldHandBackToDrawerSearch(ev('Escape'), onBody), false)
})

test('Backspace 在 body 上：转发（搜索框里有字时，玩家的删除应该落到搜索框）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('Backspace'), onBody), true)
})

test('触屏指针：不转发（官方对粗指针设备不常驻焦点）', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), { ...onBody, coarsePointer: true }), false)
})

test('搜索框不可用：不转发', () => {
  assert.equal(shouldHandBackToDrawerSearch(ev('a'), { ...onBody, searchAvailable: false }), false)
})
