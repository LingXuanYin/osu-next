// 统一通知通道：单一队列（无历史）、进度/错误/提示三类的生命周期、待处理角标计数。
// 用 `node:test` 内置的 `mock.timers` 控制自动消失的计时器，不真的等墙钟时间。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  pushProgress,
  completeProgress,
  pushError,
  pushInfo,
  dismiss,
  getAll,
  pendingCount,
  subscribe,
  resetNotificationsForTest,
  pauseAutoDismiss,
  resumeAutoDismiss,
  setNotificationsProcessing,
} from './notifications.ts'

test('pushProgress 创建一条进行中的通知，pendingCount 计入', (t) => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 3/共 10 个', { current: 3, total: 10 })
  assert.equal(getAll().length, 1)
  assert.equal(pendingCount(), 1)
  assert.deepEqual(getAll()[0], {
    id: 'import-1',
    kind: 'progress',
    message: '正在导入 3/共 10 个',
    progress: { current: 3, total: 10 },
    done: false,
  })
})

test('用同一个 id 再次 pushProgress 是更新，不会在队列里堆出第二条', () => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 10 个', { current: 1, total: 10 })
  pushProgress('import-1', '正在导入 5/共 10 个', { current: 5, total: 10 })
  assert.equal(getAll().length, 1)
  assert.equal(getAll()[0]?.message, '正在导入 5/共 10 个')
})

test('completeProgress 标记完成态，退出 pendingCount，并在停留时间后自动从队列移除', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 9/共 10 个', { current: 9, total: 10 })
  completeProgress('import-1', '导入完成：10/10')

  assert.equal(getAll().length, 1)
  assert.equal(getAll()[0]?.done, true)
  assert.equal(getAll()[0]?.message, '导入完成：10/10')
  assert.equal(pendingCount(), 0, '已完成的进度通知不算待处理')

  // 12000ms——核实方证伪第二轮 #6：完成态对应官方 `ProgressNotification.Complete()`
  // （`ProgressNotification.cs:170-184`）另外 `new` 出的一条 `ProgressCompletionNotification`
  // （`ProgressNotification.cs:189`，继承 `SimpleNotification`，未覆写 `IsImportant`，因此是
  // `Notification.cs:40` 的默认值 `true`），走 `NotificationOverlayToastTray.cs:133` 的
  // `IsImportant ? 12000 : 2500` 里的 12000ms 分支——不是进度通知本身"进行中"时的 2500ms 那档
  // （那对应 `ProgressNotification` 构造函数把 `IsImportant` 设为 `false`，管的是完全不同的
  // "从 toast 区 forward 到持久列表"时机，本项目没有持久列表，这一档无处安放）。
  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1, '停留时长未到，还不该消失')

  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0, '停留时长到了，自动移除')
})

test('completeProgress 对不存在的 id 是安全的空操作', () => {
  resetNotificationsForTest()
  assert.doesNotThrow(() => completeProgress('nonexistent', '不存在'))
  assert.equal(getAll().length, 0)
})

test('pushError 计入待处理，默认在超时后自动消失（官方 IsImportant 默认 true → 12000ms，' +
  '`NotificationOverlayToastTray.cs:133` + `Notification.cs:40`）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('IndexedDB 写入失败：配额已耗尽')
  assert.equal(pendingCount(), 1)
  assert.equal(getAll()[0]?.kind, 'error')

  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(2)
  assert.equal(getAll().length, 0)
  assert.equal(dismiss(id), undefined) // 已经消失，再 dismiss 是空操作，不抛
})

test('pauseAutoDismiss/resumeAutoDismiss：悬停期间暂停倒计时，离开后用完整时长重新开始' +
  '（官方 NotificationOverlayToastTray.cs:124-129「IsHovered 时不 forward、重新排一次」）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushError('存储错误')

  t.mock.timers.tick(11000) // 快到期了
  pauseAutoDismiss('notif-error-0')
  t.mock.timers.tick(60_000) // 暂停期间无论过多久都不该消失
  assert.equal(getAll().length, 1, '暂停中不应该自动消失')

  resumeAutoDismiss('notif-error-0')
  t.mock.timers.tick(11999) // 恢复后重新走满整个 12000ms，不是恢复"剩余 1000ms"
  assert.equal(getAll().length, 1, '恢复后应该是完整的 12000ms，不是剩余时间')
  t.mock.timers.tick(2)
  assert.equal(getAll().length, 0)
})

test('resumeAutoDismiss 对没有排过自动消失（autoDismissMs: null）或不存在的 id 是安全的空操作', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('不会自动消失的错误', { autoDismissMs: null })
  assert.doesNotThrow(() => {
    pauseAutoDismiss(id)
    resumeAutoDismiss(id)
    pauseAutoDismiss('nonexistent')
    resumeAutoDismiss('nonexistent')
  })
  t.mock.timers.tick(60_000)
  assert.equal(getAll().length, 1, '本来就没有自动消失时长，resumeAutoDismiss 不应该凭空给它安一个')
})

test('pushError 传 autoDismissMs: null 时不会自动消失，只能手动 dismiss', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('皮肤加载失败：不是合法的 .osk 压缩包', { autoDismissMs: null })
  t.mock.timers.tick(60_000)
  assert.equal(getAll().length, 1, '不该被自动计时器清掉')
  dismiss(id)
  assert.equal(getAll().length, 0)
})

test('pushInfo 与 pushError 形状一致，kind 不同', () => {
  resetNotificationsForTest()
  pushInfo('随时可以从设置页重新打开引导', { autoDismissMs: null })
  assert.equal(getAll()[0]?.kind, 'info')
})

test('dismiss 手动移除，从待处理计数里退出；重复 dismiss 不抛', () => {
  resetNotificationsForTest()
  const id = pushError('测试错误', { autoDismissMs: null })
  assert.equal(pendingCount(), 1)
  dismiss(id)
  assert.equal(pendingCount(), 0)
  assert.doesNotThrow(() => dismiss(id))
})

test('subscribe 在每次变更后收到完整快照；取消订阅后不再收到', () => {
  resetNotificationsForTest()
  const seen: number[] = []
  const unsub = subscribe((snapshot) => seen.push(snapshot.length))

  pushError('a', { autoDismissMs: null })
  pushError('b', { autoDismissMs: null })
  assert.deepEqual(seen, [1, 2])

  unsub()
  pushError('c', { autoDismissMs: null })
  assert.deepEqual(seen, [1, 2], '取消订阅后不应该再收到通知')
})

test('多条通知可以同时存在（可堆叠队列，不是单槽位 OSD）', () => {
  resetNotificationsForTest()
  pushProgress('import-1', '导入中…')
  pushError('存储错误', { autoDismissMs: null })
  assert.equal(getAll().length, 2)
  assert.equal(pendingCount(), 2)
})

// ---- 第三修复轮 gap1（核实方 probe P3）：处理门 -------------------------------------------------
// 官方 `NotificationOverlay.updateProcessingMode()`/`processingPosts`/`postScheduler` 的移植——
// 见 `notifications.ts` 头注释引用的行号。这里不测 `App.svelte` 的门控接线（那部分在
// `shell-toolbar-jukebox.spec.ts` 走真实浏览器时序），只测 `notifications.ts` 自己这道闸门的
// 契约：关闸期间新建的通知既不出现在 `getAll()` 里，也不会开始倒计时；开闸 250ms 后才补跑，
// 倒计时从补跑那一刻算起，不是从当初调用 `pushError()` 那一刻算起。

test('处理门关闭期间 pushError 不进入队列；开闸 250ms 后才真正出现，且倒计时从那时开始算', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  setNotificationsProcessing(false)

  const id = pushError('判定中发出的错误')
  assert.equal(getAll().length, 0, '关闸期间不应该出现在队列里——对应官方 postScheduler 还没跑')

  t.mock.timers.tick(13000)
  assert.equal(getAll().length, 0, '关闸期间倒计时根本没开始，不应该在关闸期间"过期消失"')

  setNotificationsProcessing(true)
  t.mock.timers.tick(249)
  assert.equal(getAll().length, 0, '开闸有 250ms 延迟，不是立即补跑')

  t.mock.timers.tick(1)
  assert.equal(getAll().length, 1, '250ms 延迟到期后才真正显示')
  assert.equal(getAll()[0]?.id, id)

  // 倒计时是从"真正显示"这一刻（也就是上面 tick(1) 那一刻）才排上的 12000ms——不是从最初调用
  // `pushError()` 那一刻，所以再走 11999ms 还在，凑满 12000ms 才消失。
  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0)
})

test('处理门关闭期间连续 pushError 两条，开闸后按入队顺序依次补跑', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  setNotificationsProcessing(false)

  const idA = pushError('第一条', { autoDismissMs: null })
  const idB = pushError('第二条', { autoDismissMs: null })
  assert.equal(getAll().length, 0)

  setNotificationsProcessing(true)
  t.mock.timers.tick(250)
  assert.deepEqual(
    getAll().map((n) => n.id),
    [idA, idB],
  )
})

test('处理门开着时 pushError 立即生效（不经过补跑延迟）——门控不应该拖慢正常路径', () => {
  resetNotificationsForTest()
  setNotificationsProcessing(true) // 已经是开着的，不应该产生任何延迟状态
  const id = pushError('正常路径', { autoDismissMs: null })
  assert.equal(getAll().length, 1)
  assert.equal(getAll()[0]?.id, id)
})

test('先关闸再原地重新开闸（同一帧内）——不应该残留一个已取消的补跑定时器导致重复插入', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  setNotificationsProcessing(false)
  const id = pushError('抖动期间发出的错误', { autoDismissMs: null })
  setNotificationsProcessing(true)
  setNotificationsProcessing(false) // 250ms 内又关上——之前排的那次"开闸"必须被取消
  t.mock.timers.tick(250)
  assert.equal(getAll().length, 0, '重新关闸后不应该被之前那次开闸的定时器补跑')

  setNotificationsProcessing(true)
  t.mock.timers.tick(250)
  assert.deepEqual(
    getAll().map((n) => n.id),
    [id],
    '真正开闸后应该补跑且只跑一次，不重复',
  )
})
