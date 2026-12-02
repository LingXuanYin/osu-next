// 133：外壳的「当前有模态浮层」状态——选歌页读它，不再探 DOM 里有没有 `[role="alertdialog"]` / 设置抽屉 / 点唱机节点。
// 口径：确认框（`blockingOverlays` 登记表）、设置抽屉、点唱机浮层；收起中的框已撤销登记，所以不算。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resetBlockingOverlaysForTest, showBlockingOverlay } from './blockingOverlays.ts'
import { resetOverlayGateForTest, setOverlayOpen } from './overlayGate.ts'
import { modalOverlayOpen, subscribeModalOverlay } from './modalOverlay.ts'

function reset(): void {
  resetBlockingOverlaysForTest()
  resetOverlayGateForTest()
}

test('什么都没开：不算模态浮层', () => {
  reset()
  assert.equal(modalOverlayOpen(), false)
})

test('确认框开着算；撤销登记（关闭动画开始的那一刻）就不算', () => {
  reset()
  const release = showBlockingOverlay()
  assert.equal(modalOverlayOpen(), true)
  release()
  assert.equal(modalOverlayOpen(), false, '收起中的 500 ms 里不算')
})

test('设置抽屉、点唱机浮层各自算', () => {
  reset()
  setOverlayOpen('settings', true)
  assert.equal(modalOverlayOpen(), true)
  setOverlayOpen('settings', false)
  assert.equal(modalOverlayOpen(), false)
  setOverlayOpen('jukebox', true)
  assert.equal(modalOverlayOpen(), true)
  setOverlayOpen('jukebox', false)
  assert.equal(modalOverlayOpen(), false)
})

test('通知面板开着算（官方 `NotificationOverlay` 是焦点浮层，`BlockNonPositionalInput`；选歌页开着面板时打字不能漏进搜索框）', () => {
  reset()
  setOverlayOpen('notifications', true)
  assert.equal(modalOverlayOpen(), true)
  setOverlayOpen('notifications', false)
  assert.equal(modalOverlayOpen(), false)
})

test('右键菜单、下拉、弹层不算模态浮层（它们归浮层门管热键，不归「对话框开着」）', () => {
  reset()
  setOverlayOpen('contextMenu', true)
  setOverlayOpen('dropdown', true)
  setOverlayOpen('popover', true)
  assert.equal(modalOverlayOpen(), false)
})

test('订阅：只在有无变化时通知；多个来源叠着不重复通知', () => {
  reset()
  const seen: boolean[] = []
  const unsub = subscribeModalOverlay((v) => seen.push(v))
  const release = showBlockingOverlay()
  setOverlayOpen('settings', true)
  setOverlayOpen('settings', true)
  release()
  assert.deepEqual(seen, [true], '设置还开着，不通知「关了」')
  setOverlayOpen('settings', false)
  assert.deepEqual(seen, [true, false])
  setOverlayOpen('contextMenu', true)
  assert.deepEqual(seen, [true, false], '右键菜单不触发')
  unsub()
  setOverlayOpen('jukebox', true)
  assert.deepEqual(seen, [true, false], '退订之后不再通知')
})
