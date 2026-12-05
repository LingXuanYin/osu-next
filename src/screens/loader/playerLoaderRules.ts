// 16b S1：游玩前过渡屏（官方 `PlayerLoader`）的「推进」与「就绪」规则——纯函数，不读时钟、不碰 DOM、
// 不认识 Svelte。调用方每帧把同一份事实（now / 已装配 / 窗口是否激活 / 指针在哪 / 是否闲置 / 浮层）
// 传进来，本模块只回答两个问题：现在算不算就绪，以及该不该往下一相位走。
//
// 官方出处（`pinned-b11b274d`，除另注外都是 `osu.Game/Screens/Play/PlayerLoader.cs`）：
//   - `:57`   `PlayerPushDelay => 1800 + disclaimers.Count * 500`
//   - `:387`  进场时 `Scheduler.Add(new ScheduledDelegate(pushWhenLoaded, Clock.CurrentTime + PlayerPushDelay, 0))`；
//             第三个参数 `repeat=0` 在框架里是「每帧重复」而不是「只跑一次」
//             （`osu.Framework/Threading/Scheduler.cs:150-155`）。
//   - `:672-690` 每帧查一次；`!playerConsumed && LoadState == Ready && ReadyForGameplay` 三个都成立才算就绪，
//             否则 `cancelLoad()`（`:737-741`）。**去抖进行中变不就绪也会被取消**，所以去抖起点必须清零。
//   - `:702-734` 就绪后 `Scheduler.AddDelayed(..., QuickRestart && content.Alpha == 0 ? 0 : 500)`——500 ms 去抖。
//   - `:136-145` `ReadyForGameplay` 的四项。
//   - `:306`  `idleTracker = new IdleTracker(1500)`；`IdleTracker.cs:54-58` 严格大于；`IdleTracker.cs:48-52`
//             初次记录发生在 `LoadComplete`（也就是进场那一刻）；`IdleTracker.cs:71-77` 窗口不激活时的输入不重置。
//   - `:775,784` 静音警告：`Precision.AlmostBigger(0.01, Volume * VolumeTrack)`。
//
// 快速重开（16d 段 2）：去抖按「内容还没开始淡入」取 0（`:734`）；黑层、内容、返回钮的时刻函数见文件后半。
// `quickRestart` 缺省 false，普通进场不传。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { t } from '../../i18n/index.ts'
import { LoaderStrings } from '../../i18n/strings/loader.ts'

/** `:57`：无卡片时首次就绪检查的时刻（进场后毫秒）。 */
export const PLAYER_PUSH_DELAY_MS = 1800

/** `:57`：每张提示卡给停留时长加的量。卡片是**列表**，不是「有没有警告」的二值分支。 */
export const CARD_STEP_MS = 500

/** `:702-734`：就绪之后的去抖时长。 */
export const PUSH_DEBOUNCE_MS = 500

/** `:306`：`new IdleTracker(1500)`。 */
export const IDLE_MS = 1500

/** `:55`：`CONTENT_OUT_DURATION = 300`（退场淡出、以及退场时滤镜回落的时长）。 */
export const CONTENT_OUT_MS = 300

/** `:775`：`volume_requirement = 0.01`。 */
export const MUTE_WARNING_VOLUME_THRESHOLD = 0.01

/** 静音判据里的容差，取自框架 `Precision.DOUBLE_EPSILON`
 *  （`osu.Framework/Utils/Precision.cs:23`）；官方用的是 `Precision.AlmostBigger`（`:59`）。 */
export const VOLUME_EPSILON = 1e-7

/**
 * 停留时长 = `1800 + 卡片数 × 500`（`:57`）。
 *
 * `cardCount` 非有限数或负数时按 0 处理，不抛异常：这个值来自 `buildCards().length`，正常永远是非负整数，
 * 但它是跨模块边界传进来的数，S1 不在这里信任调用方。
 */
export function pushDelayMs(cardCount: number): number {
  const count = Number.isFinite(cardCount) && cardCount > 0 ? Math.floor(cardCount) : 0
  return PLAYER_PUSH_DELAY_MS + count * CARD_STEP_MS
}

/** 推进的三个相位。`released` 之后不再回退（官方 `consumePlayer()` 之后 `playerConsumed` 恒真，`:545`）。 */
export type LoaderPhase = 'waiting' | 'debouncing' | 'released'

/**
 * 每帧喂给状态机的一份事实。全部由调用方测量，本模块不自己去取。
 *
 * - `pushDelayMs`：`pushDelayMs(cards.length)` 的结果（由调用方算好，避免本模块依赖卡片模块）。
 * - `assembled`：官方 `CurrentPlayer?.LoadState == LoadState.Ready`（`:681`），即游玩屏装配完成。
 * - `windowActiveRequired`：官方 `WindowShouldBeActiveForGameplayStart`（`:95`），由 `windowActiveRequiredFor` 算。
 * - `hoveringPane`：指针**在**一个会拦截悬停的窗格上。官方 `IsHovered` 是「不在拦截窗格上」，
 *   拦截悬停的只有 `PlayerLoaderDisclaimer`（`PlayerLoaderDisclaimer.cs:117-123`）与
 *   `PlayerSettingsGroup`（`PlayerSettingsGroup.cs:17-22`）；`BeatmapMetadataDisplay` 不拦。
 *   悬停传递规则见框架 `InputManager.cs:657-707`（某元素 `OnHover` 返回 true 就截住，下层收不到）。
 * - `logoHovered`：官方 `osuLogo?.IsHovered == true`（`:139`，注释原话 "logo is excluded"）。
 * - `idle`：`IdleTracker.IsIdle`，见下面的 `isIdle()`。
 * - `dragging`：官方还有一项 `inputManager.DraggedDrawable == null || ... is OsuLogo`（`:141`）——
 *   拖 logo 允许，拖别的拦截。本仓的 logo 是静态的，没有可拖的东西，所以只留一个布尔。
 * - `overlayFocused`：官方的两项合成一个（`:143-145`）：焦点在自己身上或是 `OsuFocusedOverlayContainer`，
 *   或者焦点在某个 `OsuFocusedOverlayContainer` 的子元素里（设置里的搜索框）。
 * - `quickRestart`：本次是快速重开（官方 `prepareForRestart` 的 `QuickRestart = …`，`:572`）。缺省 false。
 * - `restarted`：本次是重开（`OnResuming`，`:393-409`）。`:387` 只在首次进场排一次检查，重开后它继续每帧跑，
 *   所以重开时停留时长不再等（时间门已开）。缺省 false。
 * - `sinceRestartMs`：重开以来的毫秒数（调用方算 `now − 重开时刻`）。快速重开的内容淡入（`:604-607`）与去抖（`:734`）按它算。
 *   普通进场不传。
 */
export interface LoaderInput {
  now: number
  enteredAt: number
  pushDelayMs: number
  assembled: boolean
  windowActive: boolean
  windowActiveRequired: boolean
  hoveringPane: boolean
  logoHovered: boolean
  idle: boolean
  dragging: boolean
  overlayFocused: boolean
  quickRestart?: boolean
  restarted?: boolean
  sinceRestartMs?: number
}

/**
 * 状态机的全部状态。`debounceStart` 与 `debounceMs` 在进入去抖的那一帧一起填上，回到等待时清空。
 */
export interface LoaderState {
  phase: LoaderPhase
  debounceStart: number | null
  /** 进入去抖那一帧定下的去抖时长（`:702` 排程时算一次，之后不变）。 */
  debounceMs: number | null
}

/** 进场时的初始状态：等待首次检查。 */
export function initialLoaderState(): LoaderState {
  return { phase: 'waiting', debounceStart: null, debounceMs: null }
}

/**
 * 过渡屏放行要不要等窗口聚焦：官方 `WindowShouldBeActiveForGameplayStart`（`PlayerLoader.cs:91-95`，缺省 true），
 * 回放入口置 false（`ReplayPlayerLoader.cs:21`：这一局的输入不来自玩家，没理由等玩家回到窗口）。
 * #134：漫游电台自动开的一局（开局输入归电台自动，判据是 `radioAuto.ts` 的 `radioAutoAtStart`）输入同样不来自玩家，归这一类：
 * 窗口在别处（页面仍可见）时电台照样连播。官方没有电台自动（#87 有意偏离），本地 Autoplay 局走的是普通 `PlayerLoader`（`SoloSongSelect.cs:127`），照旧要等。
 */
export function windowActiveRequiredFor(entry: { readonly replay: boolean; readonly radioAutoAtStart: boolean }): boolean {
  return !entry.replay && !entry.radioAutoAtStart
}

/**
 * `ReadyForGameplay`（`:136-145`），逐字对应：
 *
 * ```
 * (!WindowShouldBeActiveForGameplayStart || host.IsActive.Value)
 * && (IsHovered || osuLogo?.IsHovered == true || idleTracker.IsIdle.Value)
 * && (inputManager.DraggedDrawable == null || inputManager.DraggedDrawable is OsuLogo)
 * && inputManager.FocusedDrawable is not OsuFocusedOverlayContainer
 * && inputManager.FocusedDrawable?.FindClosestParent<OsuFocusedOverlayContainer>() == null
 * ```
 *
 * 第二项里 `IsHovered` 的语义是「指针不在拦截悬停的窗格上」，所以这里写成 `!hoveringPane`；
 * 官方注释原话：*not ready if the user is hovering one of the panes (logo is excluded), unless they are idle*。
 */
export function readyForGameplay(input: LoaderInput): boolean {
  const windowReady = !input.windowActiveRequired || input.windowActive
  const pointerReady = !input.hoveringPane || input.logoHovered || input.idle
  return windowReady && pointerReady && !input.dragging && !input.overlayFocused
}

/**
 * 推进状态机。每帧调一次，传上一帧的状态。
 *
 * 与官方的对应：
 *  - `now < enteredAt + pushDelayMs`：`pushWhenLoaded` 还没开始跑（`:387` 的首次执行时刻），一直 `waiting`。
 *  - 到点后每次调用：`!assembled || !readyForGameplay` ⇒ `cancelLoad()`（`:685-690`）⇒ 回 `waiting`、
 *    `debounceStart` 清零。**这会打断已经在跑的去抖**，官方注释原话：*as the pushDebounce below has a delay,
 *    we need to keep checking and cancel a future debounce if we become unready for push during the delay.*
 *  - 就绪且没有去抖起点 ⇒ 记下起点，进 `debouncing`（对应 `scheduledPushPlayer = Scheduler.AddDelayed(...)`）。
 *  - 去抖时长走满 ⇒ `released`（对应 `consumePlayer()` + `ContentOut()`）。
 *  - 已经 `released` ⇒ 原样返回。官方在 `consumePlayer()` 之后 `playerConsumed` 恒真，后续每帧检查
 *    都会走「不就绪」分支，但那时 `ContentOut` 已经在跑了，状态不会再变。
 */
export function stepLoader(state: LoaderState, input: LoaderInput): LoaderState {
  if (state.phase === 'released') return state

  // 停留时长不是有限数时退回无卡的 1800：NaN 不能让 `now < …` 变成假，否则会在首次检查前就放行。
  const delayMs = Number.isFinite(input.pushDelayMs) ? Math.max(0, input.pushDelayMs) : PLAYER_PUSH_DELAY_MS

  // 首次就绪检查的时刻之前，一切保持 waiting。重开时这个时刻已经过了（`:387` 只排一次，之后每帧检查），不再等。
  if (input.restarted !== true && input.now < input.enteredAt + delayMs) return initialLoaderState()

  if (!input.assembled || !readyForGameplay(input)) return initialLoaderState()

  if (state.debounceStart === null || state.debounceMs === null) {
    // 进入去抖的这一帧取值（`:702` 排程时算一次，之后不变）。
    const debounceMs = debounceMsFor({
      quickRestart: input.quickRestart === true,
      contentAlpha: quickContentAlphaAt(input.sinceRestartMs ?? 0),
    })
    return { phase: 'debouncing', debounceStart: input.now, debounceMs }
  }

  if (input.now - state.debounceStart >= state.debounceMs) {
    return { phase: 'released', debounceStart: state.debounceStart, debounceMs: state.debounceMs }
  }

  return state
}

// ── 快速重开的去抖与画面（16d 段 2）─────────────────────────────────────────────────────────

/** `:121`：`quick_restart_initial_delay`。快速重开时内容与返回钮都等这么久。 */
export const QUICK_RESTART_INITIAL_DELAY_MS = 500
/** `:598-600`：黑层 `Delay(50)` 之后才开始淡出。 */
export const QUICK_RESTART_BLACK_HOLD_MS = 50
/** `:600`：黑层 `FadeOut(5000, Easing.OutQuint)`。 */
export const QUICK_RESTART_BLACK_FADE_MS = 5000
/** `:607`：内容 `FadeInFromZero(500, Easing.OutQuint)`。 */
export const QUICK_RESTART_CONTENT_FADE_MS = 500

/**
 * 黑层不透明度（`:591-600`）：`new Box` 初始 alpha 1，`Delay(50).FadeOut(5000, OutQuint)`。
 * 取值 `1 − OutQuint((t − 50) / 5000)`，即 `(1 − p)^5`。`sinceRestartMs` 以重开为 0。
 */
export function quickBlackAlphaAt(sinceRestartMs: number): number {
  const t = sinceRestartMs - QUICK_RESTART_BLACK_HOLD_MS
  if (!(t > 0)) return 1
  return 1 - applyEasing(Easing.OutQuint, Math.min(1, t / QUICK_RESTART_BLACK_FADE_MS))
}

/** `:415`：放行时（`OnSuspending`）黑层 `FadeOut(500, OutQuint)`。 */
export const QUICK_RESTART_BLACK_RELEASE_FADE_MS = 500
/** `:434`：Esc 退出时（`OnExiting`）黑层 `FadeOut(100)`；本仓统一按 OutQuint 取形（见报告）。 */
export const QUICK_RESTART_BLACK_EXIT_FADE_MS = 100

/**
 * 放行或退出之后的黑层不透明度：新过渡从**那一刻的当前值**起步（框架 `TransformTo` 语义），
 * `releaseSinceRestartMs` 是放行时刻（以重开为 0），`sinceReleaseMs` 是放行以来的毫秒数。
 */
export function quickBlackAlphaAfterReleaseAt(
  releaseSinceRestartMs: number,
  sinceReleaseMs: number,
  fadeMs: number = QUICK_RESTART_BLACK_RELEASE_FADE_MS,
): number {
  const atRelease = quickBlackAlphaAt(releaseSinceRestartMs)
  if (!(sinceReleaseMs > 0)) return atRelease
  return atRelease * (1 - applyEasing(Easing.OutQuint, Math.min(1, sinceReleaseMs / fadeMs)))
}

/**
 * 快速重开的内容不透明度（`:604-607`）：`Delay(500)` 后 `FadeInFromZero(500, OutQuint)`。
 * 500 ms 之前是 0；`FadeInFromZero` 在 500 处先写 0 再补间，所以 500 那一刻就是 0。
 */
export function quickContentAlphaAt(sinceRestartMs: number): number {
  const t = sinceRestartMs - QUICK_RESTART_INITIAL_DELAY_MS
  if (!(t > 0)) return 0
  return applyEasing(Easing.OutQuint, Math.min(1, t / QUICK_RESTART_CONTENT_FADE_MS))
}

/** 快速重开的返回钮（`:588` 先藏，`:609-610` 在 500 ms 后恢复）。 */
export function quickBackButtonVisibleAt(sinceRestartMs: number): boolean {
  return sinceRestartMs >= QUICK_RESTART_INITIAL_DELAY_MS
}

/**
 * 去抖时长（`:734`）：`QuickRestart && content.Alpha == 0 ? 0 : 500`。
 */
function debounceMsFor(input: { quickRestart: boolean; contentAlpha: number }): number {
  return input.quickRestart && input.contentAlpha === 0 ? 0 : PUSH_DEBOUNCE_MS
}


/**
 * 闲置判定所需的唯一状态：最后一次交互的时刻。
 *
 * 官方 `IdleTracker` 在 `LoadComplete` 里记一次（`IdleTracker.cs:48-52`），所以初值就是**进场时刻**，
 * 而不是「指针开始悬停的时刻」。
 */
export interface IdleTrackerState {
  lastInteraction: number
}

/**
 * 记一次交互。窗口不激活时**不记**（`IdleTracker.cs:71-77`：`if (!host.IsActive.Value) return base.Handle(e);`，
 * 注释解释后台窗口的 `MouseMoveEvent` 也会送到，不能算作用户交互），原样返回。
 *
 * 官方把 `KeyDown/KeyUp/MouseDown/MouseUp/MouseMove`（`:81-86`）与 `PlatformAction`/`GlobalAction`
 * 的按下与松开（`:60-66`）都算交互；本仓只需要一个「有输入发生」的布尔，取哪一类由调用方决定。
 */
export function noteInteraction(state: IdleTrackerState, now: number, windowActive: boolean): IdleTrackerState {
  if (!windowActive) return state
  return { lastInteraction: now }
}

/**
 * 是否已闲置：`Clock.CurrentTime - lastInteractionTime > timeToIdle`（`IdleTracker.cs:24,57`）——
 * **严格大于**，1500 ms 整不算闲置。
 */
export function isIdle(lastInteraction: number, now: number): boolean {
  return now - lastInteraction > IDLE_MS
}

/**
 * 静音警告判据（`:777-790`）：主音量 × 音乐音量 ≤ 0.01 时提醒一次。
 *
 * 官方原式是 `volumeOverlay?.IsMuted.Value == true || Precision.AlmostBigger(volume_requirement, aggregateVolumeTrack)`，
 * 其中 `AlmostBigger(a, b)` 的定义是 `a > b - 1e-7`（`Precision.cs:59`），即 `aggregate < 0.01 + 1e-7`。
 * 本仓没有静音开关（R7 裁定），所以只判音量这一项。
 *
 * 官方在一个会话内只提醒一次（`muteWarningShownOnce`，`:779`），那个「只一次」由调用方持有状态，
 * 本函数只回答「此刻该不该提醒」。
 */
export function shouldShowMuteWarning(volumes: { volumeMaster: number; volumeMusic: number }): boolean {
  const aggregate = volumes.volumeMaster * volumes.volumeMusic
  if (!Number.isFinite(aggregate)) return false
  return aggregate < MUTE_WARNING_VOLUME_THRESHOLD + VOLUME_EPSILON
}

/** `:813-814`：点击静音警告后，主音量与音乐音量各恢复到**至少** 0.5（已经更高的值不压低）。 */
export const MUTE_RESTORE_MIN_VOLUME = 0.5

export function volumesAfterMuteWarning(volumes: { volumeMaster: number; volumeMusic: number }): { volumeMaster: number; volumeMusic: number } {
  return {
    volumeMaster: Math.max(volumes.volumeMaster, MUTE_RESTORE_MIN_VOLUME),
    volumeMusic: Math.max(volumes.volumeMusic, MUTE_RESTORE_MIN_VOLUME),
  }
}

/**
 * 静音通知的文案（`NotificationsStrings.cs:40` 原文：*Your game volume is too low to hear anything! Click here to restore it.*）。
 * 点击动作由 S2 用 38b 的 `onActivate` 接，调用 `volumesAfterMuteWarning`。
 */
export function muteWarningText(): string {
  return t(LoaderStrings.muteWarning)
}
