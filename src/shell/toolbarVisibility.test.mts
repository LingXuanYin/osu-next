// 118 A-03：工具栏显隐的状态机（官方 `Toolbar.cs:274-315`、`ButtonSystem.cs:462-505`、`MainMenu.cs:56`、`OsuGame.cs:1812-1815`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_TOOLBAR_VISIBILITY, hideToolbar, menuStageToolbarStep, showToolbar, toggleToolbarByUser } from './toolbarVisibility.ts'

test('起始是收起的（官方 Toolbar 初始 State = Hidden，启动屏期间不显示）', () => {
  assert.deepEqual(INITIAL_TOOLBAR_VISIBILITY, { visible: false, hiddenByUser: false })
})

test('Show / Hide：用户用 Ctrl+T 收起之后，自动的 Show 不生效（Toolbar.cs:276-282 blockShow）', () => {
  const shown = showToolbar(INITIAL_TOOLBAR_VISIBILITY)
  assert.deepEqual(shown, { visible: true, hiddenByUser: false })
  const byUser = toggleToolbarByUser(shown)
  assert.deepEqual(byUser, { visible: false, hiddenByUser: true })
  assert.deepEqual(showToolbar(byUser), byUser, '用户收起的不被自动展开')
  assert.deepEqual(hideToolbar(shown), { visible: false, hiddenByUser: false })
})

test('Ctrl+T：hiddenByUser = 按下前是否可见，再翻转（Toolbar.cs:308-310）；自动收起时（Initial 态）按一下会展开', () => {
  const hidden = hideToolbar(showToolbar(INITIAL_TOOLBAR_VISIBILITY))
  assert.deepEqual(toggleToolbarByUser(hidden), { visible: true, hiddenByUser: false })
  const byUser = toggleToolbarByUser(showToolbar(INITIAL_TOOLBAR_VISIBILITY))
  assert.deepEqual(toggleToolbarByUser(byUser), { visible: true, hiddenByUser: false }, '再按一次恢复，之后自动 Show 照常')
})

test('主菜单按钮系统的状态变化对工具栏的要求', () => {
  // 第一次到达（Intro 之后）是 Initial：MainMenu.HideOverlaysOnEnter 为真 → CloseAllOverlays → Toolbar.Hide()（MainMenu.cs:56、OsuGame.cs:1812-1813、:339）。
  assert.deepEqual(menuStageToolbarStep(null, 'initial'), { action: 'hide', delayMs: 0 })
  // 从别的屏返回是 TopLevel：HideOverlaysOnEnter 为假 → Toolbar.Show()（OsuGame.cs:1815）。
  assert.deepEqual(menuStageToolbarStep(null, 'topLevel'), { action: 'show', delayMs: 0 })
  // Initial → TopLevel：200 ms 后（与 logo Impact 同时）Show（ButtonSystem.cs:498-505）。
  assert.deepEqual(menuStageToolbarStep('initial', 'topLevel'), { action: 'show', delayMs: 200 })
  // TopLevel → Initial：延迟 buttonArea.Alpha × 150 ms 后 Hide；TopLevel 时按钮区不透明度是 1（ButtonSystem.cs:462-475）。
  assert.deepEqual(menuStageToolbarStep('topLevel', 'initial'), { action: 'hide', delayMs: 150 })
  assert.equal(menuStageToolbarStep('topLevel', 'topLevel'), null)
  assert.equal(menuStageToolbarStep('initial', 'initial'), null)
})

test('#87 Play 子菜单：TopLevel 与 Play 互换不动工具栏；Play 闲置回 Initial 时照 TopLevel → Initial 收起', () => {
  assert.equal(menuStageToolbarStep('topLevel', 'play'), null)
  assert.equal(menuStageToolbarStep('play', 'topLevel'), null)
  assert.deepEqual(menuStageToolbarStep('play', 'initial'), { action: 'hide', delayMs: 150 })
  assert.deepEqual(menuStageToolbarStep(null, 'play'), { action: 'show', delayMs: 0 })
})
