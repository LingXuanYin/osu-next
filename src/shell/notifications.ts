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
  /** `progress` 通知的「已完成」态——完成后不立即消失，短暂展示这句话再自动移除
   *  （draft §2.5「完成后自动移除或短暂显示"已完成"态再消失」）。 */
  readonly done?: boolean
}

type Listener = (items: readonly NotificationItem[]) => void

const items = new Map<string, NotificationItem>()
const listeners = new Set<Listener>()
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
// **没有实现的那一半（官方 `FlushAllToasts()`）**：进入 Disabled 时，官方会把**已经在 toast 区
// 展示中**的通知立刻强制转发/关闭。本模块不单独实现这一半——`App.svelte` 把 `<NotificationTray>`
// 整个从 DOM 卸载来对应"游玩判定中不展示"这一半可见效果，卸载期间已存在的通知的自动消失计时器
// 仍在背景走（不像官方那样被强制清空/转发到持久列表），这是一处已知的、比官方更宽松的近似——
// 官方那条路径最终去向是一个本项目没有的持久历史列表（Q25 裁定不做），"直接消失"与"转发到一个
// 不存在的地方"在用户可见结果上没有实质差别，因此没有为它专门搭一套"暂停/恢复计时器"机制。 */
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
 *  （`playState === 'playing' && !replay` 时为 `Disabled`）调用。关闸立即生效；开闸有 250ms
 *  延迟后才补跑排队中的动作（头注释已解释为什么本项目里这个延迟恒为 250，不是 0）。 */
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
  }
}
/** 每条通知最近一次 `scheduleAutoDismiss` 用的原始时长——`resumeAutoDismiss`（悬停结束）用它
 *  重新排一次**完整**的倒计时，而不是"剩余时间"。这与官方 `NotificationOverlayToastTray.
 *  scheduleDismissal()` 的形状一致：悬停期间发现的那一次到期检查会整段重新 `AddDelayed`，
 *  不是做一个精确到毫秒的剩余时间倒计时（`NotificationOverlayToastTray.cs:124-129`）。 */
const autoDismissDurations = new Map<string, number>()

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
 *  本模块用 `pauseAutoDismiss`/`resumeAutoDismiss` 提供等价能力，由 `NotificationTray.svelte`
 *  在 `pointerenter`/`pointerleave` 时调用（本模块不知道"悬停"这个 DOM 概念，只提供暂停/恢复
 *  计时器的原语）。 */
const DEFAULT_AUTO_DISMISS_MS = 12000

let nextId = 0
/** 供测试注入可控 id 生成器；生产环境用自增计数器即可（同一个 tab 内单调递增，够用）。 */
export function resetNotificationsForTest(): void {
  items.clear()
  listeners.clear()
  for (const timer of autoDismissTimers.values()) clearTimeout(timer)
  autoDismissTimers.clear()
  autoDismissDurations.clear()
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

function scheduleAutoDismiss(id: string, ms: number): void {
  clearAutoDismiss(id)
  autoDismissDurations.set(id, ms)
  autoDismissTimers.set(
    id,
    setTimeout(() => {
      autoDismissTimers.delete(id)
      dismiss(id)
    }, ms),
  )
}

/** 悬停/拖动开始——暂停一条通知的自动消失倒计时，不影响它是否已经存在于队列里。对没有排过
 *  自动消失（`autoDismissMs: null`）或不存在的 `id` 调用是安全的空操作。官方对应
 *  `NotificationOverlayToastTray.cs:124-129`「`IsHovered || IsDragged` 时不 forward，重新排一次
 *  检查」。 */
export function pauseAutoDismiss(id: string): void {
  clearAutoDismiss(id)
}

/** 悬停/拖动结束——用暂停前的**完整**时长重新开始倒计时（不是恢复剩余时间，见 `autoDismissDurations`
 *  头注释）。对没有暂停过、或那条通知本来就没有自动消失时长的 `id` 调用是安全的空操作。 */
export function resumeAutoDismiss(id: string): void {
  if (!items.has(id)) return
  const ms = autoDismissDurations.get(id)
  if (ms === undefined) return
  scheduleAutoDismiss(id, ms)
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
 *  调用是更新同一条通知，不会在队列里堆出第二条。 */
export function pushProgress(id: string, message: string, progress?: ProgressDetail): void {
  post(() => {
    clearAutoDismiss(id)
    items.set(id, { id, kind: 'progress', message, progress, done: false })
    emit()
  })
}

/** 把一条进行中的进度通知标记为完成——展示 `message`（通常是"已完成"一类的收尾文案），
 *  `DEFAULT_AUTO_DISMISS_MS`（12000ms）后自动从队列移除，见上面常量头注释的核实方证伪第二轮
 *  #6：完成态对应官方另开的 `ProgressCompletionNotification`，默认 `IsImportant=true`。
 *  对不存在的 `id` 调用是安全的空操作（防守调用方的竞态：操作在通知还没来得及创建前就已经
 *  结束）。 */
export function completeProgress(id: string, message: string): void {
  post(() => {
    if (!items.has(id)) return
    items.set(id, { id, kind: 'progress', message, done: true })
    emit()
    scheduleAutoDismiss(id, DEFAULT_AUTO_DISMISS_MS)
  })
}

/** 一次性错误通知。默认 `DEFAULT_AUTO_DISMISS_MS` 后自动消失，也可以被用户手动 `dismiss()`。
 *  `id` 缺省时自动生成——错误通知一般不需要被「同一个 id 再次更新」，每次调用都是新的一条。 */
export function pushError(message: string, options: { id?: string; autoDismissMs?: number | null } = {}): string {
  const id = options.id ?? `notif-error-${nextId++}`
  const ms = options.autoDismissMs === undefined ? DEFAULT_AUTO_DISMISS_MS : options.autoDismissMs
  post(() => {
    items.set(id, { id, kind: 'error', message })
    emit()
    if (ms !== null) scheduleAutoDismiss(id, ms)
  })
  return id
}

/** 一次性提示（非错误）。形状与 `pushError` 一致，语义上区分开（例如首次引导中途关闭的提醒，
 *  draft §2.6），供 UI 层选择不同的视觉强调级别。 */
export function pushInfo(message: string, options: { id?: string; autoDismissMs?: number | null } = {}): string {
  const id = options.id ?? `notif-info-${nextId++}`
  const ms = options.autoDismissMs === undefined ? DEFAULT_AUTO_DISMISS_MS : options.autoDismissMs
  post(() => {
    items.set(id, { id, kind: 'info', message })
    emit()
    if (ms !== null) scheduleAutoDismiss(id, ms)
  })
  return id
}

/** 手动移除一条通知（用户点击关闭，或调用方确定它已经不再相关）。对不存在的 `id` 是安全的空操作。 */
export function dismiss(id: string): void {
  clearAutoDismiss(id)
  autoDismissDurations.delete(id)
  if (!items.has(id)) return
  items.delete(id)
  emit()
}
