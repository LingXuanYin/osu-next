// #192 Bottom Sheet 登记成浮层门的 'sheet'：开着时屏幕热键不响应、算作模态浮层；叠开时最后一个关上才恢复。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOverlayOpen, resetOverlayGateForTest, screenHotkeysEnabled } from '../overlayGate.ts'
import { resetBlockingOverlaysForTest } from '../blockingOverlays.ts'
import { modalOverlayOpen } from '../modalOverlay.ts'
import { registerOpenSheet, resetSheetGateForTest } from './sheetGate.ts'

function reset(): void {
  resetOverlayGateForTest()
  resetBlockingOverlaysForTest()
  resetSheetGateForTest()
}

test('登记一个抽屉：屏幕热键不响应、算作模态浮层；撤销后恢复', () => {
  reset()
  assert.equal(screenHotkeysEnabled(), true)
  assert.equal(modalOverlayOpen(), false)
  const off = registerOpenSheet()
  assert.equal(isOverlayOpen('sheet'), true)
  assert.equal(screenHotkeysEnabled(), false)
  assert.equal(modalOverlayOpen(), true)
  off()
  assert.equal(isOverlayOpen('sheet'), false)
  assert.equal(screenHotkeysEnabled(), true)
  assert.equal(modalOverlayOpen(), false)
})

test('叠开两个：先关的那个不撤登记，两个都关上才恢复；同一个撤两次不多撤', () => {
  reset()
  const a = registerOpenSheet()
  const b = registerOpenSheet()
  a()
  a()
  assert.equal(screenHotkeysEnabled(), false, '还有 b')
  assert.equal(modalOverlayOpen(), true)
  b()
  assert.equal(screenHotkeysEnabled(), true)
  assert.equal(modalOverlayOpen(), false)
})
