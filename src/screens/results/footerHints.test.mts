import assert from 'node:assert/strict'
import test from 'node:test'
import { chord, globalOverrideKey } from '../../settings/keybinds.ts'
import { footerAriaShortcut, footerShortcutHint } from './footerHints.ts'

test('缺省键位：返回 Esc、回放 F1、重试取 Ctrl-R（按住）', () => {
  assert.equal(footerShortcutHint('general', 'back', {}), 'Esc')
  assert.equal(footerShortcutHint('inGame', 'saveReplay', {}), 'F1')
  assert.equal(footerShortcutHint('inGame', 'quickRetry', {}, 1), 'Ctrl-R')
})

test('玩家改键后跟着变；越界的 prefer 回到第一个；没有键盘绑定返回 null', () => {
  assert.equal(footerShortcutHint('inGame', 'saveReplay', { [globalOverrideKey('inGame', 'saveReplay')]: [chord('f2')] }), 'F2')
  assert.equal(footerShortcutHint('inGame', 'saveReplay', {}, 5), 'F1')
  assert.equal(footerShortcutHint('inGame', 'saveReplay', { [globalOverrideKey('inGame', 'saveReplay')]: [chord('mouseback')] }), null)
})

test('ARIA 键名：Escape、F1、Control+R（修饰键在前、写全名），改键后跟着变', () => {
  assert.equal(footerAriaShortcut('general', 'back', {}), 'Escape')
  assert.equal(footerAriaShortcut('inGame', 'saveReplay', {}), 'F1')
  assert.equal(footerAriaShortcut('inGame', 'quickRetry', {}, 1), 'Control+R')
  assert.equal(footerAriaShortcut('inGame', 'saveReplay', { [globalOverrideKey('inGame', 'saveReplay')]: [chord('r', 'shift')] }), 'Shift+R')
  assert.equal(footerAriaShortcut('inGame', 'saveReplay', { [globalOverrideKey('inGame', 'saveReplay')]: [chord('mouseback')] }), null)
})
