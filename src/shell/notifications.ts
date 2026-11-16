// 38 号票：统一通知通道。draft `12-shell-navigation.md` §2.5 + spec.md Q25：
//   - **单一队列模型，不是历史列表**——没有已读/未读，处理完/关闭就从队列里消失，不残留。
//   - 只有两类：`progress`（随后台操作更新文本，可选完成态）与 `error`（一次性错误，需要用户关闭
//     或超时自动消失）。`info` 额外留了一档给非错误的一次性提示（例如首次引导中途关闭的提醒，
//     draft §2.6），同样是一次性、超时消失。
//   - 与音量/设置变更的 OSD 是两条独立通道（那是单槽位新提示顶掉旧提示，这里是可堆叠队列），
//     本模块不做 OSD，那属于 10/11 号区域。
//
// 单例（跟 `src/settings/store.ts` 同一个「模块级 Map + 订阅者集合」形状，本仓约定的单例写法），
// 不用 Svelte store 包装——`.ts` 文件里保持零框架依赖，`.svelte` 消费方自己用 `$state` + `onMount`
// 订阅（见 `NotificationTray.svelte`）。

import { uiSounds } from '../audio/ui/uiSounds.ts'
import type { UiSoundHub } from '../audio/ui/uiSoundHub.ts'
import { NotificationSounds } from './notificationSounds.ts'

export type NotificationKind = 'progress' | 'error' | 'info'

export interface ProgressDetail {
  readonly current: number
  readonly total: number
}

export interface NotificationItem {
  readonly id: string
  readonly kind: NotificationKind
  readonly message: string
  /** 仅 `kind === 'progress'` 时有意义。 */
  readonly progress?: ProgressDetail
  /** `progress` 通知已经结束：完成（有成功），或以取消态外观结束（零成功的取消、全部失败）。结束后不再进行中，
   *  12 s 后自动从队列移除（裁定 R4；完成态的「已完成」尾巴同理）。 */
  readonly done?: boolean
  /** `progress` 通知的取消态外观（官方 `ProgressNotificationState.Cancelled`，`ProgressNotification.cs:133-155`）。
   *  请求取消被接受后即为真（导入可能还在收尾，此时卡片已不算进行中）；结束为零成功的取消或全部失败时仍为真。 */
  readonly cancelled?: boolean
}

/** 左键点击一张通知时执行的动作，对应官方 `Notification.Activated`（`Notification.cs:52-55`）。
 *  返回 `false` ⇒ 点击被消费、卡片不关；返回 `true` / 无返回值 ⇒ 执行完关闭。 */
export type ActivationAction = () => boolean | void

export interface PushOptions {
  id?: string
  autoDismissMs?: number | null
  onActivate?: ActivationAction
}

type Listener = (items: readonly NotificationItem[]) => void

const items = new Map<string, NotificationItem>()

/** 118 E-06：一张卡为什么离开托盘，决定它的退场动画（`NotificationTray.svelte`）：
 *   · `closed`：`Close(false)`——左键点卡片执行完动作后关（`Notification.cs:247-255`），`FadeOut(100)`（`:280-283`）；
 *   · `flung`：`Close(true)`——× 钮与非左键（`:192-197`、`:235-245`），在 toast 区里总是甩出（`DragContainer.FlingLeft`，`:377-391`），`FadeOut(600, In)`；
 *   · `forwarded`：到期与关闸收走（`NotificationOverlayToastTray.cs:91-99`、`:132`），`MoveToOffset(400, 0)` + `FadeOut`，各 600 ms OutQuint（`:143-161`）。
 *  调用方以外的 `dismiss(id)`（导入流程等收掉不再相关的卡）按 `closed` 算。 */
export type RemovalReason = 'closed' | 'flung' | 'forwarded'
const removalReasons = new Map<string, RemovalReason>()

/** 取出并清掉这张卡离开的原因（没有记录时是 `closed`）。托盘在看到它从快照里消失的那一刻读一次。 */
export function takeRemovalReason(id: string): RemovalReason {
  const reason = removalReasons.get(id) ?? 'closed'
  removalReasons.delete(id)
  return reason
}
const listeners = new Set<Listener>()
/** 44 段 E（E10）：通知的弹出 / 关闭 / 取消音。弹出与关闭共用一个节流时间戳，所以整个通道一个实例。规则与官方出处见 `notificationSounds.ts`。 */
let sounds = new NotificationSounds(uiSounds)
const autoDismissTimers = new Map<string, ReturnType<typeof setTimeout>>()

// -----------------------------------------------------------------------------------------------
// 处理门（第三修复轮 gap1，核实方 probe P3）：游玩判定中发出的通知被静默丢失。
//
// 官方 `NotificationOverlay.cs` 的 `Post(Notification)`（`git show pinned-b11b274d:osu.Game/
// Overlays/NotificationOverlay.cs`）把"真正插入 toast 区、开始倒计时"这一步包进
// `postScheduler.Add(() => { ... toastTray.Post(notification); ... })`，而 `Update()` 只在
// `processingPosts` 为真时才 `postScheduler.Update()`（跑排队的任务）：
//   `updateProcessingMode()`：`OverlayActivationMode.Value != Disabled` 时
//   `notificationsEnabler = Scheduler.AddDelayed(() => processingPosts = true, 250)`
//   （本项目没有官方那个可展开的历史面板，`State.Value == Visibility.Visible` 恒为假，
//   因此官方式子里 `State.Value == Visible ? 0 : 250` 这条分支恒走 250）；否则立即
//   `processingPosts = false`。
// `NotificationOverlayToastTray.Post()`（同一次 `git show`，`osu.Game/Overlays/
// NotificationOverlayToastTray.cs`）里 12000/2500 的倒计时是在**这次被 postScheduler 真正执行**
// 时才 `Scheduler.AddDelayed` 排上的——也就是说，Disabled 期间 `Post()` 过的通知既不出现在
// toast 区，倒计时也根本没开始；直到重新可用才"补跑"，此时才真正显示、才开始倒计时。
//
// 本模块的等价物：`pendingPosts` 是那个被搁置的 `postScheduler` 队列；`post()` 包住四个会创建/
// 更新一条通知的入口（`pushError`/`pushInfo`/`pushProgress`/`completeProgress`）——`scheduleAutoDismiss`
// 必须在闭包**内部**调用，这样倒计时确实是在真正执行（=真正显示）那一刻才排上，不是调用方喊
// `pushError()` 那一刻。`setNotificationsProcessing(false)` 立即关闸（`processingPosts = false`
// 没有延迟）；`setNotificationsProcessing(true)` 复刻 250ms 的 `AddDelayed`，到时把整段队列按入队
// 顺序依次执行一遍。
//
// **关闸收走（官方 `FlushAllToasts()`，D251）**：关闸的同时把正在显示的卡里除进行中的进度卡以外的全部移出
// （`flushToasts`）。官方 `NotificationOverlay.cs:143-144` 关闸即 `FlushAllToasts()`，非关键的 toast 转进持久列表
// （`NotificationOverlayToastTray.cs:91-99`）；本模块没有那个列表（Q25 不做历史），转走就是移出。进行中的进度卡留下
// （裁定 R1）：官方它转进 RunningTasks 分区，暂停时仍看得到、仍能取消，本仓的托盘就是它的替身。
let processingEnabled = true
let processingEnablerTimer: ReturnType<typeof setTimeout> | undefined
const pendingPosts: Array<() => void> = []
const PROCESSING_ENABLE_DELAY_MS = 250

/** 包住一次"新建/更新一条通知"的动作——处理门开着就立即执行，关着就排进队列，
 *  等 `setNotificationsProcessing(true)` 的延迟到期后按入队顺序依次补跑。 */
function post(action: () => void): void {
  if (processingEnabled) {
    action()
  } else {
    pendingPosts.push(action)
  }
}

/** 对应官方 `updateProcessingMode()`——由 `App.svelte` 按 `OverlayActivationMode` 的等价判据
 *  （`playState === 'playing' && !replay` 时为 `Disabled`）调用。关闸立即生效，并收走正在显示的卡（见
 *  `flushToasts`）；开闸有 250ms 延迟后才补跑排队中的动作（头注释已解释为什么本项目里这个延迟恒为 250，不是 0）。 */
export function setNotificationsProcessing(enabled: boolean): void {
  if (processingEnablerTimer !== undefined) {
    clearTimeout(processingEnablerTimer)
    processingEnablerTimer = undefined
  }
  if (enabled) {
    if (processingEnabled) return
    processingEnablerTimer = setTimeout(() => {
      processingEnablerTimer = undefined
      processingEnabled = true
      const queued = pendingPosts.splice(0, pendingPosts.length)
      for (const action of queued) action()
    }, PROCESSING_ENABLE_DELAY_MS)
  } else {
    processingEnabled = false
    flushToasts()
  }
}

/** 关闸时收走正在显示的卡（D251）：除进行中的进度卡以外的全部移出，只 `emit` 一次。 */
function flushToasts(): void {
  const flushed = getAll().filter((item) => !isOngoingProgress(item))
  if (flushed.length === 0) return
  for (const item of flushed) {
    removalReasons.set(item.id, 'forwarded')
    clearAutoDismiss(item.id)
    hoveredIds.delete(item.id)
    activationActions.delete(item.id)
    cancelHandlers.delete(item.id)
    items.delete(item.id)
  }
  emit()
}

/** 指针此刻停在哪些通知卡上——只在「到期检查」那一刻被读（见 `scheduleAutoDismiss`），不参与计时。
 *  键是通知 `id`；`setHovered` 写，`dismiss` 与 `resetNotificationsForTest` 清。 */
const hoveredIds = new Set<string>()

/** 通知被左键点击（或键盘 Enter/Space）时要执行的动作，键是通知 `id`——官方 `Notification.Activated`
 *  （`Notification.cs:55`）。不放进 `NotificationItem` 快照：函数不该随订阅推给 UI。`dismiss` 清。 */
const activationActions = new Map<string, ActivationAction>()

/** 进度通知「请求取消」时的回调，键是通知 `id`——官方 `ProgressNotification.CancelRequested`（`ProgressNotification.cs:28`）。
 *  返回 `false` ⇒ 不取消；其它（含没有返回值）⇒ 取消（官方 `CancelRequested?.Invoke() != false`，`:277`）。
 *  同 `activationActions`，不放进快照。`pushProgress` 省略回调时保留它，给了就替换：导入过程只改 Text 与 Progress
 *  （官方 `RealmArchiveModelImporter.cs:137-140`），不碰 `CancelRequested`。`dismiss`、关闸收走、`completeProgress`、
 *  `endCancelledProgress` 与测试重置时清。 */
export type CancelHandler = () => boolean | void
const cancelHandlers = new Map<string, CancelHandler>()

function setActivationAction(id: string, action: ActivationAction | undefined): void {
  if (action) activationActions.set(id, action)
  else activationActions.delete(id)
}

/** error/info 的默认自动消失时长；progress 通知从不自动消失（只有 `completeProgress` 之后的
 *  「已完成」尾巴才会计时）,来源：draft §2.5——进度类通知的生命周期由调用方的操作进度驱动，
 *  不是一个固定计时器。
 *
 *  **核实方证伪 #5 修复**：这两个数字曾经是编造的 6000/2000，引用的"草稿 §2.5"里根本没有具体
 *  数字。官方真正的出处是 `NotificationOverlayToastTray.cs:133`（`git show
 *  pinned-b11b274d:osu.Game/Overlays/NotificationOverlayToastTray.cs`）：
 *  `Scheduler.AddDelayed(..., notification.IsImportant ? 12000 : 2500)`——
 *  `Notification.cs:40` 的 `IsImportant` 默认 `true`。
 *
 *  **核实方证伪第二轮 #6 修复**：上一轮把"完成态"直接映射成官方那条 2500ms（`IsImportant=false`）
 *  分支——依据错了。回参照树核对 `ProgressNotification.cs:170-184`（`Complete()`）：
 *  一条进度通知完成时，**不是自己在原地把 `IsImportant` 改真、继续留在 toast 区倒计时**，而是
 *  `Close(false)`（这条通知本身立刻从 toast 区消失）+ `CompletionTarget.Invoke(
 *  CreateCompletionNotification())`——`CreateCompletionNotification()` 另外 `new` 出一条
 *  **全新的** `ProgressCompletionNotification`（`ProgressNotification.cs:189`，继承
 *  `SimpleNotification`，没有覆写 `IsImportant`，因此是 `Notification.cs:40` 的默认值 `true`）。
 *  这条全新通知走的正是 `IsImportant ? 12000 : 2500` 里的 **12000ms** 分支，不是 2500ms——
 *  2500ms 那一档只属于"进度通知本身在还没完成、仍在进行中时"（`ProgressNotification` 构造函数
 *  `IsImportant = false`，`ProgressNotification.cs:210`）从 toast 区被 forward 到持久列表的时机，
 *  与"完成态该展示多久"是两件不同的事——本项目没有持久列表（Q25），这条 forward 语义无处安放，
 *  但完成态本身对应的正是"新开一条 `IsImportant=true` 的通知，走 12000ms"这一支。
 *  `completeProgress()` 因此直接复用 `DEFAULT_AUTO_DISMISS_MS`，不再单独维护一个 2500ms 常量。
 *
 *  官方那一行还有"悬停/拖动中会不断推迟"这个机制（`NotificationOverlayToastTray.cs:124-129`），
 *  由 `setHovered` + `scheduleAutoDismiss` 的到期检查提供等价能力，见它们的注释（38b / D85）。 */
const DEFAULT_AUTO_DISMISS_MS = 12000

let nextId = 0
/** 供测试注入可控 id 生成器；生产环境用自增计数器即可（同一个 tab 内单调递增，够用）。 */
export function resetNotificationsForTest(soundHub: UiSoundHub = uiSounds): void {
  sounds = new NotificationSounds(soundHub)
  items.clear()
  removalReasons.clear()
  listeners.clear()
  for (const timer of autoDismissTimers.values()) clearTimeout(timer)
  autoDismissTimers.clear()
  hoveredIds.clear()
  activationActions.clear()
  cancelHandlers.clear()
  if (processingEnablerTimer !== undefined) {
    clearTimeout(processingEnablerTimer)
    processingEnablerTimer = undefined
  }
  processingEnabled = true
  pendingPosts.length = 0
  nextId = 0
  resetTrayVisibilityForTest()
}

function emit(): void {
  const snapshot = getAll()
  for (const listener of listeners) listener(snapshot)
}

function clearAutoDismiss(id: string): void {
  const timer = autoDismissTimers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    autoDismissTimers.delete(id)
  }
}

/** 排一次「到期检查」，照官方 `NotificationOverlayToastTray.Post()` 里的 `scheduleDismissal()`
 *  （`NotificationOverlayToastTray.cs:114-133`）：
 *    - 通知已被用户关掉（`:117` `WasClosed`）⇒ 什么也不做；
 *    - 检查那一刻指针停在卡片上（`:125` `IsHovered`，`IsDragged` 在本项目没有对应物——卡片不能拖）
 *      ⇒ **再排一次完整的 `ms`**（`:127`），不消失；
 *    - 否则消失（`:132` `forwardNotification`，官方 forward 到常驻列表，本项目没有它——Q25，见头注释）。
 *
 *  **38b / D85 ① 的取舍**：到期检查自己重排（官方原样），不保留「悬停暂停计时器、离开重排」的原语。
 *  备选是保留暂停原语，离开时按「距上次检查还剩多少」结算——那要自己记每张卡的插入时刻与周期、
 *  算下一个检查点，等于把官方的 `AddDelayed` 链手工重写一遍；让计时器一刻不停、检查那一刻读一次
 *  悬停标记，结构上就是官方那段代码，也没有「暂停后忘了恢复」这类状态要维护。
 *
 *  **玩家看得到的差别**（旧律 = 离开即重排满 `ms`；新律 = 官方）：到期时刻永远是 插入 + `ms`×k，
 *  k 是第一个「检查那一刻指针不在卡片上」的整数。
 *    - 在第一个检查点之前划过卡片（哪怕反复划）：旧律每次离开都把到期推到「离开 + 12 秒」，
 *      卡片能被一直续命；新律不受影响，12 秒整消失。
 *    - 检查点那一刻指针正压着卡片：两律都延期，但新律延到下一个检查点（插入后 24 秒），
 *      旧律延到「离开 + 12 秒」。离开时刻在周期里均匀分布时，新律离开后平均再留约 6 秒（0–12 秒），
 *      旧律恒为 12 秒。 */
function scheduleAutoDismiss(id: string, ms: number): void {
  clearAutoDismiss(id)
  autoDismissTimers.set(
    id,
    setTimeout(() => {
      autoDismissTimers.delete(id)
      if (!items.has(id)) return
      if (hoveredIds.has(id)) {
        scheduleAutoDismiss(id, ms)
        return
      }
      removalReasons.set(id, 'forwarded')
      dismiss(id)
    }, ms),
  )
}

/** 指针进入/离开一张通知卡——只记一个标记，**不碰计时器**；计时器每次到期自己读它（见
 *  `scheduleAutoDismiss`）。`NotificationTray.svelte` 在卡片的 `pointerenter`/`pointerleave` 里调用，
 *  卡片被拆掉（浏览器不补发 `pointerleave`）时也要补一次 `setHovered(id, false)`，否则标记会残留，
 *  检查点永远判成悬停、卡片永远不消失。本模块不知道「悬停」是 DOM 概念。
 *  对不存在的 `id` 调用是安全的空操作（不会为它留标记）；对没有排过到期的通知（`autoDismissMs:
 *  null`）只改标记，不会给它安上到期。 */
export function setHovered(id: string, hovered: boolean): void {
  if (hovered) {
    if (items.has(id)) hoveredIds.add(id)
  } else {
    hoveredIds.delete(id)
  }
}

/** 当前全部通知，按创建顺序（`Map` 的插入序）。 */
export function getAll(): readonly NotificationItem[] {
  return Array.from(items.values())
}

// -----------------------------------------------------------------------------------------------
// 托盘可见性——核实方证伪 #8：工具栏的通知入口曾经是一个不可交互的 `div role=status`。
//
// 官方点击这个入口打开的是 `NotificationOverlay`——一个**持久历史列表**（`OverlayColourProvider`
// 侧栏 + 分区滚动列表）。本项目 draft `12-shell-navigation.md` §2.5 明确裁定"没有已读/未读区分，
// 因为没有可回看的历史存在"——这条通知通道整体上就是官方的"toast 层"（`NotificationOverlayToastTray`，
// 一次性弹出、到时自动消失），没有对应官方那个"历史列表"的东西可以点开。
//
// 因此这里没有照搬"点击打开一个新的历史面板"，而是给这个入口一个诚实、可测试、真的会改变界面的
// 交互：点击收起/展开当前正在显示的 toast 集合（角标计数不受影响，收起状态下仍然继续在背景
// 累积/自动过期）——最接近官方按钮"有事要看/不想看了先收起"这个使用场景的等价物，在不重新发明
// 一套历史存储的前提下。 */
let trayVisible = true
const trayVisibilityListeners = new Set<(visible: boolean) => void>()

export function isTrayVisible(): boolean {
  return trayVisible
}

export function toggleTrayVisible(): void {
  trayVisible = !trayVisible
  sounds.trayToggled(trayVisible)
  for (const l of trayVisibilityListeners) l(trayVisible)
}

export function subscribeTrayVisible(listener: (visible: boolean) => void): () => void {
  trayVisibilityListeners.add(listener)
  return () => {
    trayVisibilityListeners.delete(listener)
  }
}

/** 仅供测试：把托盘可见性重置为默认展开态。 */
export function resetTrayVisibilityForTest(): void {
  trayVisible = true
  trayVisibilityListeners.clear()
}

/** 「待处理」计数——角标用（F-SHELL-010，Q25：角标计数待处理，不是未读历史）。已完成的 progress
 *  通知（`done: true`，正在做退场倒计时）不算待处理，它已经没有需要用户处理的内容了。 */
export function pendingCount(): number {
  let count = 0
  for (const item of items.values()) {
    if (item.kind === 'progress' && item.done) continue
    count++
  }
  return count
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 开始/更新一条进度通知。`id` 由调用方指定（例如「本次批量导入」的操作 id）——同一个 `id` 重复
 *  调用是更新同一条通知，不会在队列里堆出第二条。`onCancel`：请求取消时调用，返回 `false` 表示不取消；卡上没有回调时，
 *  请求取消直接取消（官方 `CancelRequested`，见 `CancelHandler`）。省略 `onCancel` 时保留卡上已有的回调，
 *  进度更新只改文字；给了就替换。取消被接受之后的进度更新照常改文字，卡片保持取消态，直到结束。 */
export function pushProgress(id: string, message: string, progress?: ProgressDetail, onCancel?: CancelHandler): void {
  post(() => {
    clearAutoDismiss(id)
    activationActions.delete(id)
    const prev = items.get(id)
    // 官方只在 `Post` 时播一次弹出音；之后的进度更新只改文字。
    if (!prev) sounds.popIn('progress')
    // 取消一旦被接受就持续到卡片结束：取消中的卡收到进度文字，不会变回进行中。
    const cancelling = prev?.kind === 'progress' && prev.cancelled === true && prev.done !== true
    items.set(id, { id, kind: 'progress', message, progress, done: false, ...(cancelling ? { cancelled: true } : {}) })
    // 省略 onCancel 时不动卡上已有的回调（进度更新不碰它）；清理点见 CancelHandler。
    if (onCancel) cancelHandlers.set(id, onCancel)
    emit()
  })
}

/** 把一条进度通知标记为完成——展示 `message`（通常是"已完成"一类的收尾文案），`DEFAULT_AUTO_DISMISS_MS`（12000ms）
 *  后自动从队列移除，见上面常量头注释的核实方证伪第二轮 #6：完成态对应官方另开的 `ProgressCompletionNotification`，
 *  默认 `IsImportant=true`。有成功的取消也走这里（裁定 R6）：取消中的卡在这里变回完成态的外观。
 *
 *  进度卡已经不在（取消后被关掉，或关闸时被收走）也照样出现完成通知：官方完成时调用 `CompletionTarget` 发一张新的
 *  完成通知（`ProgressNotification.cs:169-185`），与进度卡在不在无关。`post()` 按调用顺序执行，调用方先
 *  `pushProgress` 再 `completeProgress` 时卡一定先建好，所以这里不再拿「卡不在」当作空操作。 */
export function completeProgress(id: string, message: string, options: { onActivate?: ActivationAction } = {}): void {
  post(() => {
    // 官方完成时另发一张 `ProgressCompletionNotification`（完成样本），进度卡自己的 `Close` 没有收起样本（`ProgressNotification.cs:37`）。
    sounds.popIn('done')
    items.set(id, { id, kind: 'progress', message, done: true })
    cancelHandlers.delete(id)
    setActivationAction(id, options.onActivate)
    emit()
    scheduleAutoDismiss(id, DEFAULT_AUTO_DISMISS_MS)
  })
}

/** 以取消态外观结束一条进度通知（官方 `ProgressNotification` 的 `Cancelled` 状态，`ProgressNotification.cs:133-155`）。
 *  两种结束共用这一条：零成功的取消（`message` 缺省，保留最后的进度文字；官方 `RealmArchiveModelImporter.cs:162-165`
 *  不改文案）、全部失败（`message` 传「导入失败」；官方 `:166-170`）。寿命 `DEFAULT_AUTO_DISMISS_MS`（裁定 R4）。
 *  对不存在的 `id`、以及不是进度通知的，是安全的空操作。 */
export function endCancelledProgress(id: string, message?: string): void {
  post(() => {
    const prev = items.get(id)
    if (!prev || prev.kind !== 'progress') return
    // 进入取消态才响取消音；请求取消时已经响过的，官方 `State` 没变不再响（`ProgressNotification.cs:93-95`）。
    if (!prev.cancelled) sounds.cancel()
    items.set(id, { id, kind: 'progress', message: message ?? prev.message, progress: prev.progress, done: true, cancelled: true })
    cancelHandlers.delete(id)
    activationActions.delete(id)
    emit()
    scheduleAutoDismiss(id, DEFAULT_AUTO_DISMISS_MS)
  })
}

/** 一次性错误通知。默认 `DEFAULT_AUTO_DISMISS_MS` 后自动消失，也可以被用户手动 `dismiss()`。
 *  `id` 缺省时自动生成——错误通知一般不需要被「同一个 id 再次更新」，每次调用都是新的一条。 */
export function pushError(message: string, options: PushOptions = {}): string {
  const id = options.id ?? `notif-error-${nextId++}`
  const ms = options.autoDismissMs === undefined ? DEFAULT_AUTO_DISMISS_MS : options.autoDismissMs
  post(() => {
    sounds.popIn('error')
    items.set(id, { id, kind: 'error', message })
    setActivationAction(id, options.onActivate)
    emit()
    if (ms !== null) scheduleAutoDismiss(id, ms)
  })
  return id
}

/** 一次性提示（非错误）。形状与 `pushError` 一致，语义上区分开（例如首次引导中途关闭的提醒，
 *  draft §2.6），供 UI 层选择不同的视觉强调级别。 */
export function pushInfo(message: string, options: PushOptions = {}): string {
  const id = options.id ?? `notif-info-${nextId++}`
  const ms = options.autoDismissMs === undefined ? DEFAULT_AUTO_DISMISS_MS : options.autoDismissMs
  post(() => {
    sounds.popIn('info')
    items.set(id, { id, kind: 'info', message })
    setActivationAction(id, options.onActivate)
    emit()
    if (ms !== null) scheduleAutoDismiss(id, ms)
  })
  return id
}

/** 手动移除一条通知（用户点击关闭，或调用方确定它已经不再相关）。对不存在的 `id` 是安全的空操作。 */
export function dismiss(id: string): void {
  clearAutoDismiss(id)
  hoveredIds.delete(id)
  activationActions.delete(id)
  cancelHandlers.delete(id)
  if (!items.has(id)) return
  items.delete(id)
  emit()
}

/** 一条进度通知是否还在进行中：没有结束（`done`），也没有取消态（`cancelled`）。官方 `ProgressNotification.Ongoing`
 *  （`ProgressNotification.cs:33`）：Completed 与 Cancelled 都不算进行中。进行中的进度卡左键点不关（`:231`
 *  `Activated = () => false`），非左键对它是「请求取消」（`:266-281`）。 */
export function isOngoingProgress(item: NotificationItem): boolean {
  return item.kind === 'progress' && !item.done && !item.cancelled
}

/** 左键点击（键盘 Enter/Space 等价）——官方 `Notification.OnClick`（`Notification.cs:247-255`）：
 *  先执行点击动作，返回 `false` ⇒ 点击被消费、不关；否则关闭。进度卡在进行中与取消态都什么也不做，动作也不执行
 *  （官方构造函数里就把 `Activated` 换成了 `() => false`，`ProgressNotification.cs:231`，取消态是同一个对象）；
 *  完成态的点击动作属于完成态那条卡，见 `completeProgress` 的 `onActivate`。对不存在的 `id` 是安全的空操作。 */
export function activate(id: string): void {
  const item = items.get(id)
  if (!item || isOngoingProgress(item)) return
  if (item.kind === 'progress' && item.cancelled) return
  if (activationActions.get(id)?.() === false) return
  close(id, 'closed')
}

/** 用户关掉一张卡（官方 `Close` → `Closed` → 收起音，`NotificationOverlay.cs:250-257`）。自动到期、关闸收走是「转走」不是关闭，不走这里。 */
function close(id: string, reason: RemovalReason): void {
  const item = items.get(id)
  if (item) sounds.popOut(item)
  if (item) removalReasons.set(id, reason)
  dismiss(id)
}

/** 非左键按下——官方 `Notification.OnMouseDown`（`Notification.cs:235-245`）：直接 `Close(true)`，
 *  **不**执行点击动作（`:249`「dismiss but not perform the activation action」）。
 *
 *  进行中的进度卡：官方 `ProgressNotification.Close()`（`:266-281`）把它当成「请求取消这项操作」：
 *  `CancelRequested` 不返回 `false` 时进入取消态（`:277-278`），`CancellationToken` 随之触发（`:134`）。
 *  本项目：有回调且返回 `false` 就不取消；没有回调即取消——卡片进入取消态外观并留着，等导入收尾后由
 *  `completeProgress` / `endCancelledProgress` 结束它。取消态的卡（官方 `Cancelled`，`Close` 走 `base.Close`，
 *  `:270-272`）再次非左键就移出。对不存在的 `id` 是安全的空操作。 */
export function requestClose(id: string): void {
  const item = items.get(id)
  if (!item) return
  if (isOngoingProgress(item)) {
    const onCancel = cancelHandlers.get(id)
    if (onCancel && onCancel() === false) return
    markCancelled(id)
    return
  }
  close(id, 'flung')
}

/** 请求取消被接受：卡片进入取消态外观，但不结束（导入还在收尾），不排自动消失——结束时由 `completeProgress` /
 *  `endCancelledProgress` 决定。 */
function markCancelled(id: string): void {
  const item = items.get(id)
  if (!item) return
  sounds.cancel()
  items.set(id, { ...item, cancelled: true })
  emit()
}
