// 32c 第二阶段 H3：屏幕热键的作用域（工具栏按钮算屏幕的，按钮自己处理的 Enter、空格除外；工具栏外的其它控件不算）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keyInScreenScope, type KeyTargetPlace } from './screenKeyScope.ts'

const inScreenControl: KeyTargetPlace = { inScreen: true, inToolbar: false, isButton: false }
const toolbarButton: KeyTargetPlace = { inScreen: false, inToolbar: true, isButton: true }
const toolbarNonButton: KeyTargetPlace = { inScreen: false, inToolbar: true, isButton: false }
const outsideButton: KeyTargetPlace = { inScreen: false, inToolbar: false, isButton: true }
const outsideNothing: KeyTargetPlace = { inScreen: false, inToolbar: false, isButton: false }

test('屏幕自己的目标：任何键都归屏幕（Enter 在屏幕的按钮上也由屏幕的门去判）', () => {
  for (const key of ['ArrowRight', 'a', 'Enter', ' ', 'Escape', 'Tab']) {
    assert.equal(keyInScreenScope(inScreenControl, key), true, key)
  }
})

test('工具栏按钮上的方向键、打字、Escape、Tab 归屏幕（抽屉关掉后焦点还给「设置」按钮的情形）', () => {
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'a', 'F2', 'Escape', 'Tab', 'Backspace']) {
    assert.equal(keyInScreenScope(toolbarButton, key), true, key)
  }
})

test('工具栏按钮上的 Enter、空格交给按钮（浏览器把它们翻译成 click）', () => {
  assert.equal(keyInScreenScope(toolbarButton, 'Enter'), false, 'Enter')
  assert.equal(keyInScreenScope(toolbarButton, ' '), false, '空格')
})

test('工具栏里的非按钮（例如点唱机浮层里的滑块）不算：方向键不归屏幕', () => {
  assert.equal(keyInScreenScope(toolbarNonButton, 'ArrowRight'), false)
  assert.equal(keyInScreenScope(toolbarNonButton, 'a'), false)
})

test('工具栏外的其它浮层控件不算（通知托盘、设置抽屉里的控件）：任何键都不归屏幕', () => {
  for (const key of ['ArrowRight', 'a', 'Enter', ' ']) {
    assert.equal(keyInScreenScope(outsideButton, key), false, `按钮 ${key}`)
    assert.equal(keyInScreenScope(outsideNothing, key), false, `其它 ${key}`)
  }
})
