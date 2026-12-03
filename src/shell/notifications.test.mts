// 统一通知通道：进度/错误/提示三类的生命周期、toast 托盘、角标（没读的数）。面板（#76）的行为在 `notificationPanel.test.mts`。
// 用 `node:test` 内置的 `mock.timers` 控制自动消失的计时器，不真的等墙钟时间。

import test from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import {
  pushProgress,
  completeProgress,
  endCancelledProgress,
  pushError,
  pushInfo,
  dismiss,
  getAll,
  unreadCount,
  subscribe,
  resetNotificationsForTest,
  setHovered,
  activate,
  requestClose,
  setNotificationsProcessing,
  togglePanel,
  takeRemovalReason,
} from './notifications.ts'

test('pushProgress 创建一条进行中的通知，计入角标（没读的）', (t) => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 3/共 10 个', { current: 3, total: 10 })
  assert.equal(getAll().length, 1)
  assert.equal(unreadCount(), 1)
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

test('completeProgress 标记完成态，并在停留时间后自动从托盘移走（转进面板，见 notificationPanel.test.mts）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 9/共 10 个', { current: 9, total: 10 })
  completeProgress('import-1', '导入完成：10/10')

  assert.equal(getAll().length, 1)
  assert.equal(getAll()[0]?.done, true)
  assert.equal(getAll()[0]?.message, '导入完成：10/10')
  assert.equal(unreadCount(), 1, '完成通知是官方另发的一条新通知（`ProgressCompletionNotification`），没读就计入')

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

test('completeProgress 对不存在的 id：新建完成卡（原值 → 新值：原先空操作。官方 ProgressNotification.cs:169-185 的 CompletionTarget 不看进度卡还在不在，卡被关掉后导入照样有成功结束）', () => {
  resetNotificationsForTest()
  completeProgress('nonexistent', '不存在')
  assert.equal(getAll().length, 1, '完成通知照样出现')
  assert.equal(getAll()[0]?.id, 'nonexistent')
  assert.equal(getAll()[0]?.message, '不存在')
  assert.equal(getAll()[0]?.done, true)
})

test('pushError 计入角标，默认在超时后自动离开托盘（官方 IsImportant 默认 true → 12000ms，' +
  '`NotificationOverlayToastTray.cs:133` + `Notification.cs:40`）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('IndexedDB 写入失败：配额已耗尽')
  assert.equal(unreadCount(), 1)
  assert.equal(getAll()[0]?.kind, 'error')

  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(2)
  assert.equal(getAll().length, 0)
  assert.equal(dismiss(id), undefined) // 已经消失，再 dismiss 是空操作，不抛
})

// ---- 38b（DEBTS D85 ①）：悬停只在「到期检查」那一刻起作用 -------------------------------------------
// 官方 `NotificationOverlayToastTray.cs:114-133`：插入时排一次 `IsImportant ? 12000 : 2500` 的检查；
// 检查到点时 `IsHovered || IsDragged`（:124-129）才再排一次**完整**延时，否则 forward（= 本项目里的消失）。
// 计时从插入起一刻不停，指针离开**不**重排——所以到期时刻永远是 插入 + 12000×k，k 是第一个「检查那一刻
// 指针不在卡片上」的整数。本组测试原值（38b 之前）是「悬停暂停计时器、离开后重排满 12000ms」
// （`pauseAutoDismiss`/`resumeAutoDismiss`），那个律下反复划过可以一直续命；新值照官方，理由见
// `notifications.ts` 的 `setHovered` 注释。本项目卡片不能拖拽，官方的 `IsDragged` 没有对应物。

test('悬停 2–4 秒后离开：到期时刻仍是插入后 12000ms，不是离开后重排的 16000ms' +
  '（官方 ToastTray.cs:124-133，检查那一刻不在悬停就 forward）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('存储错误')

  t.mock.timers.tick(2000)
  setHovered(id, true)
  t.mock.timers.tick(2000)
  setHovered(id, false)
  assert.equal(getAll().length, 1, '悬停期间与离开瞬间都不该消失')

  t.mock.timers.tick(7999) // 到 11999ms
  assert.equal(getAll().length, 1, '12000ms 的检查点还没到')
  t.mock.timers.tick(1) // 12000ms
  assert.equal(getAll().length, 0, '离开后不重排满 12000ms：检查点（12000ms）那一刻不在悬停，当场消失')
})

test('反复划过（三次悬停都在第一个检查点之前）续不了命：仍在 12000ms 消失', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('存储错误')

  let now = 0
  const advanceTo = (ms: number): void => {
    t.mock.timers.tick(ms - now)
    now = ms
  }
  for (const [enterAt, leaveAt] of [[1000, 3000], [4000, 6000], [7000, 10_000]] as const) {
    advanceTo(enterAt)
    setHovered(id, true)
    advanceTo(leaveAt)
    setHovered(id, false)
  }
  advanceTo(11_999)
  assert.equal(getAll().length, 1, '最后一次离开在 10000ms，仍要等 12000ms 的检查点')
  advanceTo(12_000)
  assert.equal(getAll().length, 0, '旧律（离开即重排满 12000ms）下这里要到 22000ms 才消失——反复划过可以一直续命')
})

test('检查点那一刻仍在悬停：再排一个完整的 12000ms（到期延到 24000ms）；离开瞬间不消失，' +
  '也不重排（官方 ToastTray.cs:125-128）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('存储错误')

  t.mock.timers.tick(11_000)
  setHovered(id, true)
  t.mock.timers.tick(1000) // 12000ms 检查点：悬停中 ⇒ 重排
  assert.equal(getAll().length, 1, '检查点那一刻悬停中，不消失')

  t.mock.timers.tick(1000) // 13000ms 离开
  setHovered(id, false)
  assert.equal(getAll().length, 1, '离开瞬间不消失——计时不是由离开触发的')

  t.mock.timers.tick(10_999) // 23999ms
  assert.equal(getAll().length, 1, '下一个检查点是 24000ms，不是离开后重排的 25000ms，也不是更早')
  t.mock.timers.tick(1) // 24000ms
  assert.equal(getAll().length, 0, '24000ms 检查点不在悬停：消失')
})

test('跨过多个检查点一直悬停：每个检查点都延一个完整周期，离开后到下一个检查点才消失', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('存储错误')

  setHovered(id, true)
  t.mock.timers.tick(36_000) // 12000 / 24000 / 36000 三个检查点都在悬停
  assert.equal(getAll().length, 1, '一直悬停就一直不消失')

  t.mock.timers.tick(1000) // 37000ms 离开
  setHovered(id, false)
  t.mock.timers.tick(10_999) // 47999ms
  assert.equal(getAll().length, 1, '下一个检查点是 48000ms')
  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0)
})

test('setHovered 对没有排过自动消失（autoDismissMs: null）或不存在的 id 是安全的空操作，不会凭空给它安一个到期', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('不会自动消失的错误', { autoDismissMs: null })
  assert.doesNotThrow(() => {
    setHovered(id, true)
    setHovered(id, false)
    setHovered('nonexistent', true)
    setHovered('nonexistent', false)
  })
  t.mock.timers.tick(60_000)
  assert.equal(getAll().length, 1, '本来就没有自动消失时长，悬停/离开都不该让它消失')
})

test('setHovered 对不存在的 id 不留标记：之后才出现的同 id 通知不会一出生就被当成正在悬停', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  setHovered('late-id', true) // 此刻没有这条通知
  pushError('后来才出现', { id: 'late-id' })
  t.mock.timers.tick(12_000)
  assert.equal(getAll().length, 0, '12000ms 检查点没有悬停，照常消失')
})

test('dismiss 清掉悬停标记：同一个 id 之后再发的通知不会一出生就被当成「正在悬停」而永远不到期', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const id = pushError('第一条', { id: 'reused-id' })
  setHovered(id, true)
  dismiss(id) // 卡片被拆掉，浏览器不会补发 pointerleave
  pushError('第二条', { id: 'reused-id' })

  t.mock.timers.tick(12_000)
  assert.equal(getAll().length, 0, '残留的悬停标记会让第二条在 12000ms 检查点被误判为悬停，从而不消失')
})

test('进度通知完成时指针正停在卡片上：完成态的第一个检查点（完成后 12000ms）看到悬停就延期' +
  '（官方完成态是另 new 的一条通知，同样走 ToastTray.cs:124-129）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 1 个', { current: 1, total: 1 })
  setHovered('import-1', true)
  completeProgress('import-1', '导入完成')

  t.mock.timers.tick(12_000)
  assert.equal(getAll().length, 1, '完成态的检查点那一刻悬停中，不消失')
  setHovered('import-1', false)
  t.mock.timers.tick(11_999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0)
})

// ---- 38b（DEBTS D85 ②③）：点击 -------------------------------------------------------------------
// 官方 `Notification.OnClick`（`Notification.cs:247-255`）：左键且有 `Activated` 时先执行它，返回 `false`
// ⇒ 点击被消费、不关；否则（没有 `Activated`、或返回 true）`Close(false)`。`OnMouseDown`（`:235-245`）：
// 非左键按下直接 `Close(true)`，**不**执行 `Activated`（`:249` 注释）。进度通知构造函数里
// `Activated = () => false`（`ProgressNotification.cs:231`）⇒ 左键点不关；它的 `Close()` 被覆写
// （`:266-281`）：进行中 / 排队中的 `Close` 是「请求取消」（`CancelRequested`），已完成 / 已取消才真关。
// 本项目的进度操作（`.osz` 批量导入）没有取消通道，所以「请求取消」这一档对进行中的
// 进度卡**不响应**（DEBTS 登记缺的通道），不能谎称取消了——操作其实还在跑。

test('activate（左键）：没有动作的普通卡直接关（官方 Notification.cs:253）', () => {
  resetNotificationsForTest()
  const id = pushError('存储错误', { autoDismissMs: null })
  activate(id)
  assert.equal(getAll().length, 0)
})

test('activate：有动作的先执行动作；返回 false ⇒ 点击被消费、不关；返回 true 或 undefined ⇒ 关' +
  '（官方 Notification.cs:250-253，`Activated?.Invoke() == false` 才不关）', () => {
  resetNotificationsForTest()
  let calls = 0
  const keep = pushInfo('保留', { autoDismissMs: null, onActivate: () => { calls++; return false } })
  const closeOnTrue = pushInfo('返回 true', { autoDismissMs: null, onActivate: () => { calls++; return true } })
  const closeOnVoid = pushInfo('无返回值', { autoDismissMs: null, onActivate: () => { calls++ } })

  activate(keep)
  assert.equal(calls, 1, '动作执行了一次')
  assert.ok(getAll().some((n) => n.id === keep), '返回 false：卡片还在')

  activate(closeOnTrue)
  activate(closeOnVoid)
  assert.equal(calls, 3)
  assert.deepEqual(getAll().map((n) => n.id), [keep], '返回 true / undefined 的两张都关了')
})

test('activate 对进行中的进度卡：不关、不执行任何动作（官方 ProgressNotification.cs:231 `Activated = () => false`）；' +
  '完成态是另一张普通卡，左键即关，且带上 completeProgress 给的动作（官方 CompletionClickAction）', () => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 })
  activate('import-1')
  assert.equal(getAll().length, 1, '进行中的进度卡左键点不关')
  assert.equal(getAll()[0]?.done, false)

  let completionClicks = 0
  completeProgress('import-1', '导入完成', { onActivate: () => { completionClicks++ } })
  activate('import-1')
  assert.equal(completionClicks, 1, '完成态的点击动作执行了')
  assert.equal(getAll().length, 0, '完成态左键即关')
})

test('activate 对不存在的 id 是安全的空操作', () => {
  resetNotificationsForTest()
  assert.doesNotThrow(() => activate('nonexistent'))
})

test('requestClose（非左键按下）：普通卡直接关，且不执行点击动作（官方 Notification.cs:238-241、:249 注释）', () => {
  resetNotificationsForTest()
  let calls = 0
  const id = pushInfo('带动作的卡', { autoDismissMs: null, onActivate: () => { calls++; return false } })
  requestClose(id)
  assert.equal(getAll().length, 0, '即使动作会返回 false，非左键也照关')
  assert.equal(calls, 0, '非左键「dismiss but not perform the activation action」')
})

test('requestClose 对进行中的进度卡：没有回调即取消——卡片进入取消态外观并留着，不结束、不排自动消失' +
  '（原值 → 新值：旧断言「不响应」「不能假装已取消」，38h 的取消通道已接上；官方 ProgressNotification.cs:266-281）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 })
  requestClose('import-1')
  assert.equal(getAll().length, 1, '取消被接受后卡片留着，等导入收尾再结束')
  assert.equal(getAll()[0]?.cancelled, true, '进入取消态外观')
  assert.equal(getAll()[0]?.done, false, '还没结束')
  assert.equal(getAll()[0]?.message, '正在导入 1/共 3 个', '取消不改文字')
  t.mock.timers.tick(60000)
  assert.equal(getAll().length, 1, '取消中不排自动消失')
})

test('requestClose 对进行中的进度卡：回调返回 false ⇒ 不取消；返回 true 或没有返回值 ⇒ 取消' +
  '（官方 CancelRequested?.Invoke() != false，ProgressNotification.cs:277）', () => {
  resetNotificationsForTest()
  let asked = 0
  pushProgress('keep', '正在导入 1/共 3 个', undefined, () => {
    asked++
    return false
  })
  requestClose('keep')
  assert.equal(asked, 1, '回调被问了一次')
  assert.equal(getAll()[0]?.cancelled, undefined, '返回 false：不取消，卡片照旧')

  pushProgress('yes', '正在导入 1/共 3 个', undefined, () => true)
  requestClose('yes')
  assert.equal(getAll().find((n) => n.id === 'yes')?.cancelled, true, '返回 true：取消')

  pushProgress('void', '正在导入 1/共 3 个', undefined, () => undefined)
  requestClose('void')
  assert.equal(getAll().find((n) => n.id === 'void')?.cancelled, true, '没有返回值：取消')
})

test('pushProgress 省略 onCancel：保留卡上已有的取消回调，进度更新只改文字；之后请求取消照常调用它一次' +
  '（官方 CancelRequested 由创建通知的一方设定，导入的进度更新只改 Text 与 Progress，RealmArchiveModelImporter.cs:137-140）', () => {
  resetNotificationsForTest()
  let cancels = 0
  pushProgress('import-1', '正在导入 0/共 2 个', { current: 0, total: 2 }, () => {
    cancels++
  })
  pushProgress('import-1', '正在导入 1/共 2 个', { current: 1, total: 2 })
  requestClose('import-1')
  assert.equal(cancels, 1, '回调恰好被调一次')
  assert.equal(getAll()[0]?.cancelled, true, '回调没有返回 false：进入取消态')
  assert.equal(getAll()[0]?.message, '正在导入 1/共 2 个', '取消不改文字')
})

test('pushProgress 带新的 onCancel：替换卡上的旧回调，请求取消只调新的', () => {
  resetNotificationsForTest()
  let oldCancels = 0
  let newCancels = 0
  pushProgress('import-1', '正在导入 0/共 2 个', { current: 0, total: 2 }, () => {
    oldCancels++
  })
  pushProgress('import-1', '正在导入 1/共 2 个', { current: 1, total: 2 }, () => {
    newCancels++
  })
  requestClose('import-1')
  assert.equal(oldCancels, 0, '旧回调不再被调')
  assert.equal(newCancels, 1, '新回调被调一次')
})

test('取消态的进度卡：左键不响应（官方同一对象 Activated = () => false，ProgressNotification.cs:231）；' +
  '再次非左键即移出（官方 Cancelled 的 Close 走 base.Close，:270-272）；回调只被问一次', () => {
  resetNotificationsForTest()
  let cancels = 0
  pushProgress('import-1', '正在导入 1/共 3 个', undefined, () => {
    cancels++
  })
  requestClose('import-1')
  activate('import-1')
  assert.equal(getAll().length, 1, '取消态左键不关')
  requestClose('import-1')
  assert.equal(getAll().length, 0, '取消态非左键移出')
  assert.equal(cancels, 1)
})

test('取消中的卡收到进度文字：仍是取消态，不会因为一句进度文字变回进行中', () => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 }, () => undefined)
  requestClose('import-1')
  pushProgress('import-1', '正在导入 2/共 3 个', { current: 2, total: 3 })
  assert.equal(getAll()[0]?.cancelled, true)
  assert.equal(getAll()[0]?.done, false)
  assert.equal(getAll()[0]?.message, '正在导入 2/共 3 个')
})

test('零成功的取消：以取消态外观结束，文字保留最后的进度文字，12 s 后移除（裁定 R3、R4；官方 RealmArchiveModelImporter.cs:162-165 不改文案）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 }, () => undefined)
  requestClose('import-1')
  endCancelledProgress('import-1')

  assert.equal(getAll()[0]?.cancelled, true)
  assert.equal(getAll()[0]?.done, true)
  assert.equal(getAll()[0]?.message, '正在导入 1/共 3 个')
  assert.equal(unreadCount(), 1, '结束的取消卡仍是一条没读的通知')
  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0, '12 s 后移除')
})

test('全部失败：取消态外观、文案「导入失败」，12 s 后移除（裁定 R3、R4；官方 RealmArchiveModelImporter.cs:166-170）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 0/共 2 个', { current: 0, total: 2 })
  endCancelledProgress('import-1', '导入失败')

  assert.equal(getAll()[0]?.message, '导入失败')
  assert.equal(getAll()[0]?.cancelled, true)
  assert.equal(getAll()[0]?.done, true)
  t.mock.timers.tick(12000)
  assert.equal(getAll().length, 0)
})

test('有成功的取消：完成态（裁定 R6）——取消中的卡变回完成态外观，cancelled 清掉，文案换成新的，12 s 后移除', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 }, () => undefined)
  requestClose('import-1')
  completeProgress('import-1', '已导入 1 个（共 3 个）')

  assert.equal(getAll()[0]?.cancelled, undefined)
  assert.equal(getAll()[0]?.done, true)
  assert.equal(getAll()[0]?.message, '已导入 1 个（共 3 个）')
  t.mock.timers.tick(12000)
  assert.equal(getAll().length, 0)
})

test('endCancelledProgress 对不存在的 id 与非进度通知是安全的空操作：不存在的卡不会因为结束而凭空出现（官方关掉的卡进取消态，看不见，:162-170 不新建通知）', () => {
  resetNotificationsForTest()
  const id = pushError('错误卡', { autoDismissMs: null })
  assert.doesNotThrow(() => endCancelledProgress('nonexistent', '导入失败'))
  assert.equal(getAll().length, 1, '没有新卡')
  endCancelledProgress(id, '导入失败')
  assert.equal(getAll()[0]?.message, '错误卡', '错误卡不被改写')
  assert.equal(getAll()[0]?.cancelled, undefined)
})

test('取消后进度卡被右键关掉，导入随后以有成功结束：照样弹出完成通知（官方 ProgressNotification.cs:169-185，CompletionTarget 与进度卡在不在无关）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 }, () => undefined)
  requestClose('import-1') // 请求取消：进入取消态
  requestClose('import-1') // 取消态非左键：移出（官方 Cancelled 的 Close 走 base.Close）
  assert.equal(getAll().length, 0, '进度卡已经关掉')

  completeProgress('import-1', '导入完成')
  assert.equal(getAll().length, 1, '完成通知照样出现')
  assert.equal(getAll()[0]?.message, '导入完成')
  assert.equal(getAll()[0]?.done, true)
  t.mock.timers.tick(11999)
  assert.equal(getAll().length, 1)
  t.mock.timers.tick(1)
  assert.equal(getAll().length, 0, '完成通知 12 s 后移除')
})

test('取消中的卡被关闸收走，导入随后以有成功完成：开闸 250 ms 后照样出现完成通知（关闸期间的完成照旧排队）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', undefined, () => undefined)
  requestClose('import-1')
  setNotificationsProcessing(false) // 取消中的卡不算进行中，随关闸收走
  assert.equal(getAll().length, 0)

  completeProgress('import-1', '导入完成') // 关闸期间：排队
  assert.equal(getAll().length, 0, '关闸期间不显示')
  setNotificationsProcessing(true)
  t.mock.timers.tick(250)
  assert.deepEqual(
    getAll().map((n) => [n.id, n.message]),
    [['import-1', '导入完成']],
    '开闸后补跑：完成通知出现',
  )
})

test('关闸收走正在显示的卡（D251）：完成的、取消态的、错误与提示卡移出；进行中的进度卡留下（裁定 R1、R2；官方 NotificationOverlay.cs:143-144）', () => {
  resetNotificationsForTest()
  pushError('错误卡', { autoDismissMs: null })
  pushInfo('提示卡', { autoDismissMs: null })
  pushProgress('import-done', '正在导入 1/共 1 个', { current: 1, total: 1 })
  completeProgress('import-done', '导入完成')
  pushProgress('import-cancelled', '正在导入 0/共 2 个', undefined, () => undefined)
  requestClose('import-cancelled')
  pushProgress('import-running', '正在导入 1/共 3 个', { current: 1, total: 3 })

  setNotificationsProcessing(false)
  assert.deepEqual(
    getAll().map((n) => n.id),
    ['import-running'],
    '只剩进行中的进度卡：它对应的操作还在跑，托盘挂回来时仍要看得到、仍能取消',
  )
})

test('关闸期间留下的进行中进度卡：开闸后照常结束；关闸期间新发的通知照旧排队，开闸 250 ms 后才出现', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  pushProgress('import-running', '正在导入 1/共 3 个', { current: 1, total: 3 })
  setNotificationsProcessing(false)
  const errId = pushError('判定中发出的错误', { autoDismissMs: null })
  completeProgress('import-running', '导入完成')
  assert.deepEqual(
    getAll().map((n) => n.id),
    ['import-running'],
    '关闸期间的错误与完成都排队，不进队列',
  )

  setNotificationsProcessing(true)
  t.mock.timers.tick(249)
  assert.equal(getAll()[0]?.done, false, '开闸有 250 ms 延迟，这期间完成还没生效')
  t.mock.timers.tick(1)
  assert.deepEqual(
    getAll().map((n) => [n.id, n.done === true]),
    [
      ['import-running', true],
      [errId, false],
    ],
  )
})

test('requestClose 对完成态与不存在的 id：完成态非左键即关，不存在的 id 空操作', () => {
  resetNotificationsForTest()
  pushProgress('import-1', '正在导入 1/共 3 个', { current: 1, total: 3 })
  completeProgress('import-1', '导入完成')
  requestClose('import-1')
  assert.equal(getAll().length, 0)
  assert.doesNotThrow(() => requestClose('nonexistent'))
})

for (const [name, push] of [['pushError', pushError], ['pushInfo', pushInfo]] as const) {
  test(`点击动作不会残留到后来复用同一个 id 的通知上（${name}：dismiss 清掉；同 id 重发按新参数覆盖）`, () => {
    resetNotificationsForTest()
    let calls = 0
    push('旧', { id: 'reused', autoDismissMs: null, onActivate: () => { calls++; return false } })
    dismiss('reused')
    push('新', { id: 'reused', autoDismissMs: null })
    activate('reused')
    assert.equal(calls, 0, '旧动作已随 dismiss 清掉')
    assert.equal(getAll().length, 0, '新卡没有动作，左键即关')

    push('旧二', { id: 'reused2', autoDismissMs: null, onActivate: () => { calls++; return false } })
    push('新二', { id: 'reused2', autoDismissMs: null }) // 同 id 重发、不带动作
    activate('reused2')
    assert.equal(calls, 0, '重发时不带动作，就不该还执行上一次的')
    assert.equal(getAll().length, 0, '没有动作了，左键即关')
  })
}

test('completeProgress 重复调用：后一次不带动作就覆盖掉前一次的；pushProgress 重新发起会清掉完成态的动作', () => {
  resetNotificationsForTest()
  let calls = 0
  pushProgress('p', '进行中')
  completeProgress('p', '完成', { onActivate: () => { calls++; return false } })
  completeProgress('p', '完成（再次）')
  activate('p')
  assert.equal(calls, 0, '第二次 completeProgress 没带动作，不该执行第一次的')
  assert.equal(getAll().length, 0)

  pushProgress('q', '进行中')
  completeProgress('q', '完成', { onActivate: () => { calls++; return false } })
  pushProgress('q', '又开始了一轮') // 同 id 重新进入进行中
  activate('q')
  requestClose('q')
  assert.equal(calls, 0, '重新进入进行中后，点击动作不再有效')
  assert.equal(getAll().length, 1, '进行中的卡左键、非左键都不关')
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

test('118 E-06：卡片为什么离开——左键点 = 关闭（Close(false)，淡出），× 钮 / 非左键 = 甩出（Close(true)），到期与关闸收走 = 转走（forward）；读一次即清', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  const clicked = pushError('a')
  const flung = pushError('b')
  const expired = pushError('c', { autoDismissMs: 1000 })
  const flushed = pushInfo('d')
  activate(clicked)
  requestClose(flung)
  t.mock.timers.tick(1000)
  setNotificationsProcessing(false)
  assert.equal(takeRemovalReason(clicked), 'closed', 'Notification.OnClick → Close(false)（Notification.cs:247-255）')
  assert.equal(takeRemovalReason(flung), 'flung', 'OnMouseDown 非左键 / CloseButton → Close(true)（Notification.cs:192-197、:235-245）')
  assert.equal(takeRemovalReason(expired), 'forwarded', '到期 forwardNotification（NotificationOverlayToastTray.cs:132）')
  assert.equal(takeRemovalReason(flushed), 'forwarded', '关闸 FlushAllToasts（NotificationOverlayToastTray.cs:91-99）')
  assert.equal(takeRemovalReason(clicked), 'closed', '读过就清，缺省是关闭')
  setNotificationsProcessing(true)
})

test('pushInfo 与 pushError 形状一致，kind 不同', () => {
  resetNotificationsForTest()
  pushInfo('随时可以从设置页重新打开引导', { autoDismissMs: null })
  assert.equal(getAll()[0]?.kind, 'info')
})

test('dismiss 手动移除，从角标计数里退出；重复 dismiss 不抛', () => {
  resetNotificationsForTest()
  const id = pushError('测试错误', { autoDismissMs: null })
  assert.equal(unreadCount(), 1)
  dismiss(id)
  assert.equal(unreadCount(), 0)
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
  assert.equal(unreadCount(), 2)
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

// ---- 44 段 E：E10 通知的声音接线（规则与出处见 `notificationSounds.ts`；这里测的是 `notifications.ts` 在哪些时刻、对哪种卡触发）----

function soundHub(): { hub: UiSoundHub; clock: { now: number } } {
  const output: UiSoundOutput = {
    canPlay: () => true,
    play: (_req: ResolvedUiSound) => {},
    startLoop: (): UiLoopVoice => ({ setVolume: () => undefined, stop: () => undefined }),
  }
  const clock = { now: 1000 }
  return { hub: new UiSoundHub(output, () => clock.now, () => 0.5), clock }
}
const played = (hub: UiSoundHub): string[] => hub.events().map((e) => e.sample)

test('E10 弹出：error → 错误样本，info → 默认样本，新进度卡 → 默认样本；进度更新（同 id）不再响', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  pushError('boom', { autoDismissMs: null })
  assert.deepEqual(played(a.hub), ['notificationError'])

  const b = soundHub()
  resetNotificationsForTest(b.hub)
  pushInfo('hi', { autoDismissMs: null })
  assert.deepEqual(played(b.hub), ['notificationDefault'])

  const c = soundHub()
  resetNotificationsForTest(c.hub)
  pushProgress('imp', '正在导入 0/共 2 个', { current: 0, total: 2 })
  c.clock.now += 100
  pushProgress('imp', '正在导入 1/共 2 个', { current: 1, total: 2 })
  assert.deepEqual(played(c.hub), ['notificationDefault'], '只有第一次是「发出」，之后只是改文字')
})

test('E10 完成：completeProgress 是官方另发一张完成通知 → 完成样本；进度卡原来在不在都一样（ProgressNotification.cs:169-185）', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  pushProgress('imp', '正在导入', { current: 1, total: 1 })
  a.clock.now += 100
  completeProgress('imp', '导入完成')
  assert.deepEqual(played(a.hub), ['notificationDefault', 'notificationDone'])

  const b = soundHub()
  resetNotificationsForTest(b.hub)
  completeProgress('gone', '导入完成')
  assert.deepEqual(played(b.hub), ['notificationDone'])
})

test('E10 处理门：关闸期间发出的通知到补跑那一刻才响（官方 Post 里的 playDebouncedSample 在 postScheduler 里，NotificationOverlay.cs:179-186）', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  setNotificationsProcessing(false)
  pushError('关闸期间', { autoDismissMs: null })
  assert.deepEqual(played(a.hub), [])
  setNotificationsProcessing(true)
  t.mock.timers.tick(250)
  assert.deepEqual(played(a.hub), ['notificationError'])
})

test('E10 取消：请求取消被接受 → 取消音一次；卡片已是取消态时以取消态结束不再响；对没取消过的卡以取消态结束（全部失败）→ 响一次', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  pushProgress('imp', '正在导入', { current: 0, total: 2 })
  a.clock.now += 100
  requestClose('imp')
  assert.deepEqual(played(a.hub), ['notificationDefault', 'notificationCancel'])
  a.clock.now += 100
  endCancelledProgress('imp')
  assert.deepEqual(played(a.hub), ['notificationDefault', 'notificationCancel'], '已经是取消态：State 没变，官方不会再播 cancelSample')

  const b = soundHub()
  resetNotificationsForTest(b.hub)
  pushProgress('imp', '正在导入', { current: 0, total: 2 })
  b.clock.now += 100
  endCancelledProgress('imp', '导入失败')
  assert.deepEqual(played(b.hub), ['notificationDefault', 'notificationCancel'], '全部失败也是官方的 Cancelled 状态')
})

test('E10 取消回调返回 false（没取消成）不响取消音', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  pushProgress('imp', '正在导入', { current: 0, total: 2 }, () => false)
  a.clock.now += 100
  requestClose('imp')
  assert.deepEqual(played(a.hub), ['notificationDefault'])
})

test('E10 关闭：用户关一张卡（左键点、非左键 / × 钮）→ 收起样本；自动到期与手动 dismiss 是「转走」不是关闭，无声', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  const e1 = pushError('一', { autoDismissMs: null })
  a.clock.now += 100
  activate(e1)
  assert.deepEqual(played(a.hub), ['notificationError', 'overlayPopOut'])

  const b = soundHub()
  resetNotificationsForTest(b.hub)
  const e2 = pushInfo('二', { autoDismissMs: null })
  b.clock.now += 100
  requestClose(e2)
  assert.deepEqual(played(b.hub), ['notificationDefault', 'overlayPopOut'])

  const c = soundHub()
  resetNotificationsForTest(c.hub)
  pushError('三', { autoDismissMs: 1000 })
  c.clock.now += 100
  t.mock.timers.tick(1000)
  assert.equal(getAll().length, 0)
  assert.deepEqual(played(c.hub), ['notificationError'], '到期是官方的 forwardNotification，不触发 Closed')

  const d = soundHub()
  resetNotificationsForTest(d.hub)
  const e4 = pushError('四', { autoDismissMs: null })
  d.clock.now += 100
  dismiss(e4)
  assert.deepEqual(played(d.hub), ['notificationError'])
})

test('E22 通知面板开合（工具栏通知按钮）：打开 / 收起各响一次 overlay 样本，声像 +0.6；重置回缺省收起态（测试用）无声', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  togglePanel()
  togglePanel()
  assert.deepEqual(a.hub.events().map((e) => [e.sample, e.pan]), [['overlayPopIn', 0.6], ['overlayPopOut', 0.6]])
  togglePanel()
  resetNotificationsForTest(a.hub)
  assert.equal(a.hub.events().length, 3, '重置不响')
})

test('E10 关闭：进行中的进度卡点 × / 左键什么都不关；取消态的进度卡被关时才响收起样本', () => {
  const a = soundHub()
  resetNotificationsForTest(a.hub)
  pushProgress('imp', '正在导入', { current: 0, total: 2 }, () => false)
  a.clock.now += 100
  activate('imp')
  requestClose('imp')
  assert.deepEqual(played(a.hub), ['notificationDefault'])

  const b = soundHub()
  resetNotificationsForTest(b.hub)
  pushProgress('imp', '正在导入', { current: 0, total: 2 })
  b.clock.now += 100
  requestClose('imp') // 取消态
  b.clock.now += 100
  requestClose('imp') // 取消态再关 → 移出
  assert.deepEqual(played(b.hub), ['notificationDefault', 'notificationCancel', 'overlayPopOut'])
})

test('#87 关闸期间先发进度卡、再关掉它、再发错误：开闸补跑后只剩错误卡，不留下没人收的进行中进度卡', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  resetNotificationsForTest()
  setNotificationsProcessing(false)
  pushProgress('download-1', '正在下载', { current: 10, total: 100 })
  dismiss('download-1')
  const errId = pushError('无法下载', { autoDismissMs: null })
  setNotificationsProcessing(true)
  t.mock.timers.tick(250)
  assert.deepEqual(
    getAll().map((n) => n.id),
    [errId],
  )
})
