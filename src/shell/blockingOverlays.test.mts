// 118 A-05：屏幕压暗的登记表（官方 `IOverlayManager.ShowBlockingOverlay / HideBlockingOverlay`，`OsuGame.cs:276-277`、`OsuFocusedOverlayContainer.cs:144,154`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anyBlockingOverlay, resetBlockingOverlaysForTest, showBlockingOverlay, subscribeBlockingOverlays } from './blockingOverlays.ts'

test('登记一个就压暗，全部撤掉才恢复；同一个撤两次不会多撤别人的', () => {
  resetBlockingOverlaysForTest()
  const seen: boolean[] = []
  const unsub = subscribeBlockingOverlays((v) => seen.push(v))
  const a = showBlockingOverlay()
  const b = showBlockingOverlay()
  assert.equal(anyBlockingOverlay(), true)
  a()
  a()
  assert.equal(anyBlockingOverlay(), true, '还有 b')
  b()
  assert.equal(anyBlockingOverlay(), false)
  unsub()
  assert.deepEqual(seen, [true, false], '只在有无变化时通知')
})
