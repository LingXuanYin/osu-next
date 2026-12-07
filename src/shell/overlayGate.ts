// 32c 第一阶段（「要建什么」5）：浮层门。记下现在开着哪些浮层，给出「屏幕自己的热键该不该响应」的判断。
//
// 只管屏幕的热键（选歌页、主菜单、选择器这些挂在 window 上的 keydown 监听）。壳层的全局动作（Ctrl+T 等，`App.svelte` 的
// `handleGlobalKeydown`）不经过这里——官方 `GlobalActionContainer` 是 Prioritised 的，全局动作照样生效（`GlobalActionContainer.cs:17`）。
//
// 已登记的浮层：
//   · 'settings'  设置抽屉（`App.svelte` 的 `settingsOpen`）；
//   · 'jukebox'   点唱机浮层（`Toolbar.svelte` 的 `jukeboxOpen`，经 `onJukeboxOpenChange` 镜像到 `App.svelte`）；
//   · 'listing'   谱面列表浮层（#31，`Toolbar.svelte` 的 `listingOpen`，经 `onListingOpenChange` 镜像到 `App.svelte`）：官方 `BeatmapListingOverlay` 是焦点浮层（`OsuFocusedOverlayContainer`），开着时背后的屏幕收不到键；
//   · 'login'     登录浮层（#50，`Toolbar.svelte` 的 `loginOpen`，经 `onLoginOpenChange` 镜像到 `App.svelte`）：官方 `LoginOverlay` 是焦点浮层（`OsuFocusedOverlayContainer`）；
//   · 'notifications' 通知面板（#76，`src/shell/NotificationTray.svelte` 里的面板，状态在 `notifications.ts` 的 `isPanelOpen()`）：官方 `NotificationOverlay` 是焦点浮层
//     （`OsuFocusedOverlayContainer`，`BlockNonPositionalInput => true`，`NotificationOverlay.cs:30`），开着时背后的屏幕收不到键，Esc 先被它收下（`:109-111`）。
//     由 `setPanelOpen` 在面板**开着**时登记、收起时撤销；缺省（收着）不占着门。
//     旧注释记着的那次踩坑仍然成立：此前的 `trayVisible` 默认 true（toast 托盘「是否展开」），若把它计入，开局就会屏蔽全部屏幕热键，`mainMenuOverlayOpen` 就是这样彻底停摆的。
//     现在登记的是「面板开着」，缺省是关；toast 托盘本身（不抢焦点、`pointer-events: none`）从来不登记。
//   · 'offsetWizard' 偏移向导（09b，`App.svelte` 的 `offsetWizardOpen`，`src/settings/OffsetWizard.svelte`）：整屏叠在当前屏幕之上，敲击用的键归向导。
//   · 'firstRunSetup' 首次运行向导（41，`App.svelte` 的 `firstRunState.open`，`src/shell/FirstRunSetup.svelte`）：官方是 `OsuFocusedOverlayContainer`（`WizardOverlay` → `ShearedOverlayContainer.cs:62`
//     `BlockNonPositionalInput => true`），开着时背后的屏幕收不到键；Enter、Esc 归向导。
//   · 'contextMenu' 右键菜单（43r，`src/shell/ContextMenu.svelte`）。官方菜单打开时持有焦点（`Menu.RequestsFocus`，framework `Menu.cs:651`），
//     方向键 / Enter / Esc 归菜单，不再落到下面的选歌页上；`ContextMenu.svelte` 打开时登记、关闭或卸载时撤销。
//   · 'sheet'     手机竖屏的 Bottom Sheet（#192，`src/shell/mobile/BottomSheet.svelte`）：模态抽屉，开着时背后的屏幕不响应自己的热键。
//     可能叠开不止一个，由 `src/shell/mobile/sheetGate.ts` 计数，至少一个开着时登记、最后一个关上时撤销。
//   · 'popover'   带文本框的弹层（22j，`src/screens/ModPresetPopover.svelte`）。官方弹层打开时持有焦点；框里的 Backspace 是删字，
//     不能落到选歌页上变成「全部取消」，Esc 只收弹层。弹层打开时登记、关闭或卸载时撤销。

import type { GameplayPlayState } from '../screens/gameplayPlayState.ts'

export type OverlayKind = 'settings' | 'jukebox' | 'listing' | 'login' | 'notifications' | 'contextMenu' | 'offsetWizard' | 'popover' | 'dropdown' | 'firstRunSetup' | 'sheet'

/** 纯判断：没有任何浮层开着 ⇒ 屏幕热键响应；开着任何一个 ⇒ 不响应。 */
export function hotkeysAllowedFor(openOverlays: ReadonlySet<OverlayKind>): boolean {
  return openOverlays.size === 0
}

export type LocalPlayingStateLike = 'notPlaying' | 'break' | 'playing'

/**
 * 258 纯判断：设置里的「偏移向导」此刻能不能开。官方没有这个向导（只有一个没接上的字符串，`AudioSettingsStrings.cs:90`），没有官方开关状态可对；
 * 官方对应物是同一块里的偏移滑条（`AudioOffsetAdjustControl.cs`），随设置抽屉在暂停 / 休息时可用（257，`Player.cs:547-559`）。
 * 向导自带节拍轨与时钟、不碰游玩的时钟，但它是整屏模态：游玩的时钟还在走（休息、失败动画、结算延迟）时开着它，歌在放、局在走，背后会掉血丢连击，节拍器也会和歌叠在一起。
 * 所以只在不在游玩相位、或游玩的时钟停着（暂停、恢复确认门、回放暂停、失败层）时放行；否则按钮置灰并写明原因，不是点了没反应。
 */
export function offsetWizardBlockedFor(inGameplay: boolean, playState: GameplayPlayState): boolean {
  if (!inGameplay) return false
  return !(playState === 'paused' || playState === 'resumeGate' || playState === 'replayPaused' || playState === 'failed')
}

/**
 * 257 纯判断：壳层浮层（设置抽屉、工具栏快捷键）此刻是不是 `OverlayActivation.Disabled`。
 * 官方 `Player.cs:547-559`：只有 `playingState == Playing` 才是 `Disabled`，暂停、休息（含开场前与计分完成后）、失败、通过、看回放都回到 `UserTriggered`，
 * 用户能主动打开浮层；`Toolbar.cs:303` 与 `OsuFocusedOverlayContainer.cs:131` 也只在 `Disabled` 时拦。
 * `inGameplay` 是「游玩相位」（过渡屏期间为假，壳层照常可用，`PlayerLoader.cs:59`），`playingState` 是 `Gameplay.svelte` 交出的官方三态。
 */
export function overlayActivationDisabledFor(inGameplay: boolean, playingState: LocalPlayingStateLike): boolean {
  return inGameplay && playingState === 'playing'
}

/**
 * 纯判断：设置抽屉是否必须被关掉。`Disabled`（`overlayActivationDisabledFor`）时抽屉开着就是不变量被破坏——抽屉不渲染，但屏幕隔离与压暗还在。
 * `App.svelte` 的 `$effect` 读它，一为真就把 `settingsOpen` 置假（官方 `OsuGame.cs:1299-1302`：模式变化即 `CloseAllOverlays()`）。
 */
export function drawerMustCloseFor(settingsOpen: boolean, overlaysDisabled: boolean): boolean {
  return settingsOpen && overlaysDisabled
}

/**
 * 38h（D391）纯判断：通知处理门此刻该不该开。官方 `NotificationOverlay.updateProcessingMode()`（`NotificationOverlay.cs:132-146`）看当前屏幕的
 * `OverlayActivationMode`，`Disabled` 时不处理 Post、并收走正在显示的 toast；两处是 `Disabled`：
 *   · 启动屏——`Loader` 与 `IntroScreen` 都是 `StartupScreen`，`InitialOverlayActivationMode => Disabled`（`StartupScreen.cs:19`）；
 *   · 判定中——`Player.cs:547-559`：只有 `playingState == Playing`，休息与暂停回到 `UserTriggered`。
 * 过渡屏（`PlayerLoader`）期间 `inGameplay` 为假，壳层照常可用（`PlayerLoader.cs:59`）。`App.svelte` 的 `$effect` 读它调 `setNotificationsProcessing`。
 */
export function notificationsProcessingFor(input: {
  screenName: string
  inGameplay: boolean
  playingState: LocalPlayingStateLike
}): boolean {
  if (input.screenName === 'intro') return false
  return !overlayActivationDisabledFor(input.inGameplay, input.playingState)
}

/** 官方 `singleDisplaySideOverlays` 的五个成员此刻是否开着（`OsuGame.cs:1269`：Settings、Notifications、FirstRunOverlay、loginOverlay、nowPlayingOverlay）。 */
export interface SideOverlayStates {
  readonly settings: boolean
  readonly notifications: boolean
  readonly firstRun: boolean
  readonly login: boolean
  readonly jukebox: boolean
}

/**
 * 官方「侧边浮层互相取消」（`OsuGame.cs:1268-1279`，点唱机 `NowPlayingOverlay` 自 ppy/osu PR 38604 起也在名单里）：
 * 其中任何一个由隐藏变成显示，名单里其余的全部 `Hide()`。本函数只管与点唱机有关的两个方向（登录与点唱机的互斥已在 `Toolbar.svelte`，
 * 设置、通知与首次运行向导之间的互斥在 `App.svelte`），按「上一次与这一次的状态」找出刚打开的那个，返回要收的。
 * 同一刻点唱机与别的浮层一起变成打开（理论上不会出现）时，收点唱机、保留别的。
 */
export function jukeboxSideOverlayClosures(prev: SideOverlayStates, next: SideOverlayStates): { closeJukebox: boolean; closeSettings: boolean; closeNotifications: boolean } {
  const othersOpened = (next.settings && !prev.settings) || (next.notifications && !prev.notifications) || (next.firstRun && !prev.firstRun) || (next.login && !prev.login)
  const jukeboxOpened = next.jukebox && !prev.jukebox
  return {
    closeJukebox: next.jukebox && othersOpened,
    closeSettings: jukeboxOpened && !othersOpened && next.settings,
    closeNotifications: jukeboxOpened && !othersOpened && next.notifications,
  }
}

// 257：被浮层先吃掉的按键。设置抽屉里的 Esc 在自己的处理函数里 `preventDefault` 并关抽屉，事件随后冒泡到 `window` 上游玩屏的监听；
// 那时浮层门的登记还没撤（`$effect` 在微任务里翻），但保险起见不靠时序：抽屉把这次事件记在这里，游玩屏看到就不再当返回键处理。
// 官方对应：焦点浮层挡住它下面的非位置输入（`OsuFocusedOverlayContainer.cs:26`），Back 先被浮层收下（`:109-111`）。
const keysConsumedByOverlay = new WeakSet<Event>()

export function markKeyConsumedByOverlay(e: Event): void {
  keysConsumedByOverlay.add(e)
}

export function keyConsumedByOverlay(e: Event): boolean {
  return keysConsumedByOverlay.has(e)
}

const openOverlays = new Set<OverlayKind>()

const gateListeners = new Set<() => void>()

export function setOverlayOpen(kind: OverlayKind, isOpen: boolean): void {
  const had = openOverlays.has(kind)
  if (isOpen) openOverlays.add(kind)
  else openOverlays.delete(kind)
  // 133：登记有变才通知（`modalOverlay.ts` 订阅它，合成「当前有模态浮层」）。
  if (had !== isOpen) for (const l of [...gateListeners]) l()
}

/** 133：浮层登记有增减时通知（不带参数，读 `isOverlayOpen`）。返回退订函数。 */
export function subscribeOverlayGate(listener: () => void): () => void {
  gateListeners.add(listener)
  return () => {
    gateListeners.delete(listener)
  }
}

export function isOverlayOpen(kind: OverlayKind): boolean {
  return openOverlays.has(kind)
}

/** 屏幕各 keydown 监听开头调这一行：`if (!screenHotkeysEnabled()) return`。 */
export function screenHotkeysEnabled(): boolean {
  return hotkeysAllowedFor(openOverlays)
}

/** 单测用：清空记录。 */
export function resetOverlayGateForTest(): void {
  openOverlays.clear()
  gateListeners.clear()
}
