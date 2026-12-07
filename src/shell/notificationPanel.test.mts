// #76 第 2 项：通知面板（官方 `NotificationOverlay`）的数据层。
// 官方出处：`osu.Game/Overlays/NotificationOverlay.cs`（`Post` :175-203、`addPermanently` :205-218、`PopIn`/`PopOut` :230-248、`updateCounts` :278-281）、
// `NotificationSection.cs`（`clearAll` :120-124）、`NotificationOverlayToastTray.cs`（`FlushAllToasts` :91-99、到期转走 :114-161）、`ToolbarNotificationButton.cs`（角标 :44）。

import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  activate,
  clearSection,
  completeProgress,
  endCancelledProgress,
  forwardToast,
  getAll,
  getLive,
  getPanelItems,
  isPanelOpen,
  PANEL_ITEM_LIMIT,
  pushError,
  pushInfo,
  pushProgress,
  requestClose,
  resetNotificationsForTest,
  sectionOf,
  setHovered,
  setNotificationsProcessing,
  setPanelOpen,
  subscribeLive,
  subscribePanelOpen,
  takeRemovalReason,
  togglePanel,
  unreadCount,
} from './notifications.ts'
import { hotkeysAllowedFor, isOverlayOpen, resetOverlayGateForTest, screenHotkeysEnabled } from './overlayGate.ts'

beforeEach(() => {
  resetOverlayGateForTest()
  resetNotificationsForTest()
})

const ids = (items: readonly { readonly id: string }[]): string[] => items.map((i) => i.id)

test('开局：面板收着，没有登记进浮层门（登记了就会屏蔽全部屏幕热键）', () => {
  assert.equal(isPanelOpen(), false)
  assert.equal(isOverlayOpen('notifications'), false)
  assert.equal(screenHotkeysEnabled(), true)
  assert.deepEqual(getPanelItems(), [])
  assert.equal(unreadCount(), 0)
})

test('开着才登记进浮层门，收起撤销（官方是焦点浮层：`OsuFocusedOverlayContainer.cs:26`）；重置也撤', () => {
  setPanelOpen(true)
  assert.equal(isOverlayOpen('notifications'), true)
  assert.equal(screenHotkeysEnabled(), false)
  assert.equal(hotkeysAllowedFor(new Set(['notifications'])), false)
  setPanelOpen(false)
  assert.equal(isOverlayOpen('notifications'), false)
  setPanelOpen(true)
  resetNotificationsForTest()
  assert.equal(isOverlayOpen('notifications'), false, '重置之后门里不能残留')
})

test('togglePanel / subscribePanelOpen：翻一次通知一次，同值不重复通知', () => {
  const seen: boolean[] = []
  const off = subscribePanelOpen((open) => seen.push(open))
  togglePanel()
  setPanelOpen(true)
  togglePanel()
  assert.deepEqual(seen, [true, false])
  off()
  togglePanel()
  assert.deepEqual(seen, [true, false])
})

test('面板收着：新通知进 toast 托盘；到期（12 s）转进面板而不是消失，退场原因是 forwarded', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const id = pushError('出错了')
  assert.deepEqual(ids(getAll()), [id])
  assert.deepEqual(getPanelItems(), [])
  t.mock.timers.tick(12000)
  assert.deepEqual(getAll(), [], '托盘里没了')
  assert.deepEqual(ids(getPanelItems()), [id], '在面板里')
  assert.deepEqual(ids(getLive()), [id])
  assert.equal(takeRemovalReason(id), 'forwarded')
})

test('到期那一刻指针停在卡上：延期（官方 `IsHovered` 再排一轮），不转走', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const id = pushError('悬停')
  setHovered(id, true)
  t.mock.timers.tick(12000)
  assert.deepEqual(ids(getAll()), [id])
  assert.deepEqual(getPanelItems(), [])
  setHovered(id, false)
  t.mock.timers.tick(12000)
  assert.deepEqual(ids(getPanelItems()), [id])
})

test('打开面板：托盘里剩下的全部转进面板，包括进行中的进度卡（官方 `PopIn` 的 `FlushAllToasts(true)`，NotificationOverlay.cs:236）', () => {
  const e = pushError('错', { autoDismissMs: null })
  pushProgress('imp', '导入中', { current: 1, total: 3 })
  assert.equal(getAll().length, 2)
  setPanelOpen(true)
  assert.deepEqual(getAll(), [])
  assert.deepEqual(ids(getPanelItems()).sort(), [e, 'imp'].sort())
  assert.equal(takeRemovalReason(e), 'forwarded')
})

test('面板开着：新通知直接进面板，不经托盘（官方 `Post` 在 `State != Hidden` 时 `addPermanently`，:194-200）', () => {
  setPanelOpen(true)
  const id = pushInfo('提示')
  assert.deepEqual(getAll(), [])
  assert.deepEqual(ids(getPanelItems()), [id])
})

test('面板里最新的在最前（官方 `DisplayOnTop`，Notification.cs:62）', () => {
  setPanelOpen(true)
  const a = pushInfo('一')
  const b = pushInfo('二')
  const c = pushInfo('三')
  assert.deepEqual(ids(getPanelItems()), [c, b, a])
})

test('角标是没读的数：新通知没读；面板收起时全部置已读（官方 `PopOut` 的 `markAllRead`，:243），再来的又是没读', () => {
  pushInfo('一', { autoDismissMs: null })
  pushInfo('二', { autoDismissMs: null })
  assert.equal(unreadCount(), 2)
  setPanelOpen(true)
  assert.equal(unreadCount(), 2, '开着的时候还不算读完')
  setPanelOpen(false)
  assert.equal(unreadCount(), 0)
  pushInfo('三', { autoDismissMs: null })
  assert.equal(unreadCount(), 1)
})

test('分区：进度（含取消态）进「运行中的任务」，完成态与 error / info 进「通知」（官方按类型分，NotificationOverlay.cs:119-120）', () => {
  pushProgress('run', '进行中', { current: 1, total: 2 })
  pushProgress('can', '取消中', { current: 1, total: 2 }, () => undefined)
  requestClose('can')
  pushProgress('fin', '要完成', { current: 1, total: 2 })
  completeProgress('fin', '完成了')
  pushProgress('end', '要结束', { current: 1, total: 2 }, () => undefined)
  requestClose('end')
  endCancelledProgress('end')
  const bySection = (id: string) => sectionOf(getLive().find((i) => i.id === id)!)
  assert.equal(bySection('run'), 'running')
  assert.equal(bySection('can'), 'running')
  assert.equal(bySection('end'), 'running', '取消态结束的仍是那个 ProgressNotification')
  assert.equal(bySection('fin'), 'notifications')
  assert.equal(sectionOf({ id: 'x', kind: 'error', message: '' }), 'notifications')
  assert.equal(sectionOf({ id: 'x', kind: 'info', message: '' }), 'notifications')
})

test('全部清除：只清这个分区、只清面板里的，进行中的进度卡不清（官方 `NotificationSection.clearAll`，:120-124）', () => {
  pushProgress('run', '进行中', { current: 1, total: 2 })
  pushProgress('can', '取消中', { current: 1, total: 2 }, () => undefined)
  requestClose('can')
  const e = pushError('错', { autoDismissMs: null })
  const i = pushInfo('提示', { autoDismissMs: null })
  setPanelOpen(true)
  const later = pushInfo('面板开着时来的', { autoDismissMs: null })
  assert.equal(getPanelItems().length, 5)

  clearSection('notifications')
  assert.deepEqual(ids(getPanelItems()).sort(), ['can', 'run'].sort(), '通知分区清空，运行分区不动')
  for (const gone of [e, i, later]) assert.equal(getLive().some((x) => x.id === gone), false)

  clearSection('running')
  assert.deepEqual(ids(getPanelItems()), ['run'], '取消态的清掉，进行中的留下')
  assert.equal(getLive().find((x) => x.id === 'run')?.done, false)
})

test('全部清除不碰托盘里的 toast（它们还不在分区里）', () => {
  setPanelOpen(true)
  setPanelOpen(false)
  const toast = pushError('托盘里的', { autoDismissMs: null })
  clearSection('notifications')
  assert.deepEqual(ids(getAll()), [toast])
})

test('面板里的卡：左键执行动作后关闭，非左键直接关；进行中的进度卡非左键是请求取消', () => {
  let ran = 0
  const a = pushInfo('可点', { autoDismissMs: null, onActivate: () => void ran++ })
  const b = pushError('关掉', { autoDismissMs: null })
  pushProgress('run', '进行中', { current: 1, total: 2 }, () => undefined)
  setPanelOpen(true)
  activate(a)
  assert.equal(ran, 1, '转进面板后点击动作还在')
  requestClose(b)
  assert.deepEqual(ids(getPanelItems()), ['run'])
  requestClose('run')
  assert.equal(getLive().find((x) => x.id === 'run')?.cancelled, true, '请求取消：进入取消态，卡还在')
})

test('进度更新留在原处：转进面板的进度卡继续在面板里更新，不回托盘', () => {
  pushProgress('imp', '1/3', { current: 1, total: 3 })
  setPanelOpen(true)
  setPanelOpen(false)
  pushProgress('imp', '2/3', { current: 2, total: 3 })
  assert.deepEqual(getAll(), [])
  assert.equal(getPanelItems()[0]?.message, '2/3')
  assert.equal(getPanelItems().length, 1, '没有堆出第二条')
})

test('完成：面板里的进度卡完成时，面板收着就像官方另发一张完成通知——重新出现在托盘（没读），12 s 后转进面板；面板开着直接留在面板', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  pushProgress('imp', '2/3', { current: 2, total: 3 })
  setPanelOpen(true)
  setPanelOpen(false)
  assert.equal(unreadCount(), 0)
  completeProgress('imp', '导入完成')
  assert.deepEqual(ids(getAll()), ['imp'])
  assert.deepEqual(getPanelItems(), [])
  assert.equal(unreadCount(), 1)
  t.mock.timers.tick(12000)
  assert.deepEqual(getAll(), [])
  assert.deepEqual(ids(getPanelItems()), ['imp'])

  resetNotificationsForTest()
  pushProgress('imp2', '2/3', { current: 2, total: 3 })
  setPanelOpen(true)
  completeProgress('imp2', '导入完成')
  assert.deepEqual(getAll(), [])
  assert.deepEqual(ids(getPanelItems()), ['imp2'])
})

test('处理门关闸：除进行中的进度卡以外的 toast 转进面板（官方 `FlushAllToasts()`，:143-144）；进行中的留在托盘（裁定 R1）', () => {
  const e = pushError('错', { autoDismissMs: null })
  pushProgress('imp', '导入中', { current: 1, total: 3 })
  setNotificationsProcessing(false)
  assert.deepEqual(ids(getAll()), ['imp'])
  assert.deepEqual(ids(getPanelItems()), [e])
  assert.equal(takeRemovalReason(e), 'forwarded')
})

test('subscribeLive：托盘、面板、已读的任何变化都通知；取消订阅后不再收到', () => {
  let calls = 0
  const off = subscribeLive(() => calls++)
  const id = pushInfo('一', { autoDismissMs: null })
  const afterPush = calls
  assert.ok(afterPush >= 1)
  setPanelOpen(true)
  assert.ok(calls > afterPush, '转进面板是一次变化')
  const afterOpen = calls
  clearSection('notifications')
  assert.ok(calls > afterOpen, '清除是一次变化')
  assert.equal(getLive().some((x) => x.id === id), false)
  off()
  const frozen = calls
  pushInfo('二', { autoDismissMs: null })
  assert.equal(calls, frozen)
})

test('面板条目上限 100（有意偏离官方：官方不设上限）：超出先丢最早的、已结束的；进行中的进度卡不丢', () => {
  setPanelOpen(true)
  pushProgress('running-1', '导入中', { current: 0, total: 3 })
  const first = pushInfo('最早的提示')
  for (let i = 0; i < PANEL_ITEM_LIMIT; i++) pushInfo(`提示 ${i}`)
  const panel = getPanelItems()
  assert.equal(panel.length, PANEL_ITEM_LIMIT)
  assert.ok(!ids(panel).includes(first), '最早的已结束条目先丢')
  assert.ok(ids(panel).includes('running-1'), '进行中的进度卡留着')
  assert.equal(panel[0]!.message, `提示 ${PANEL_ITEM_LIMIT - 1}`, '最新的在最前')
})

test('面板条目上限：从托盘转进来的也受限', () => {
  for (let i = 0; i < PANEL_ITEM_LIMIT + 5; i++) pushInfo(`提示 ${i}`)
  setPanelOpen(true)
  assert.equal(getPanelItems().length, PANEL_ITEM_LIMIT)
})

test('#192 forwardToast（手机横幅上滑）：卡离开托盘、进面板，原因是转走；进行中的进度卡不被取消；不在托盘里的 id 不动', () => {
  resetNotificationsForTest()
  const id = pushError('banner')
  pushProgress('p1', 'importing', { current: 1, total: 4 })
  forwardToast(id)
  assert.equal(takeRemovalReason(id), 'forwarded')
  assert.deepEqual(getAll().map((n) => n.id), ['p1'])
  assert.equal(getPanelItems()[0]?.id, id)
  forwardToast('p1')
  assert.deepEqual(getAll(), [])
  const progress = getPanelItems().find((n) => n.id === 'p1')
  assert.equal(progress?.kind === 'progress' && progress.cancelled === true, false)
  forwardToast(id)
  forwardToast('missing')
  assert.equal(getPanelItems().length, 2)
})
