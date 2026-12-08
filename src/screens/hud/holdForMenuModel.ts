// 13hm：右下「按住以暂停」按钮（官方 `HoldForMenuButton`）的纯逻辑：文字、按键分流、靠近淡入、确认动画与按住控制器。不碰 DOM、不读时钟（时刻都由调用方传 `now`，毫秒）。
//
// 出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，以下行号都是 `osu.Game/Screens/Play/HUD/HoldForMenuButton.cs`，另注的除外）：
//   · 文字：激活时长 > 0 是 `HoldForMenu`（"hold for menu"），否则 `PressForMenu`（"press for menu"）（`:94-99`；字串在 `Localisation/UserInterfaceStrings.cs:180、:185`）。
//   · 按键（`HoldButton.OnPressed`，`:302-336`）：`Back`、`PauseGameplay`（回放里它归回放播放器，`:320-322`，由调用方判）都是「危险动作或设置要求按住 → BeginConfirm，否则 Confirm」，
//     `pendingAnimation` 期间不处理（`:310`、`:324`）；重复键不处理（`:304-305`）。松开 `Back` 或 `PauseGameplay` 任何一个都 AbortConfirm（`OnReleased`，`:338-351`），
//     不看是哪个键开的头：Esc 与中键一起按着，松开其中任意一个都中止。鼠标按下无条件 BeginConfirm，但只在 `pendingAnimation` 为假且恰好一个键按着时（`:354-358`），
//     全部松开才 AbortConfirm（`:361-365`）。
//     本仓没有 `isDangerousAction` 的使用者（官方只有联机与旁观传 `AllowRestart = false`，`MultiplayerPlayer.cs:59`、`SoloSpectatorPlayer.cs:28`），所以只做非危险档：
//     激活时长走设置 `uiHoldActivationDelay`，不带红色与抖动（`:229-261`）。
//   · 触发（`Confirm`，`:263-288`）：`Action` 之后立刻 `AbortConfirm`（`AllowMultipleFires`，`:160`；`Confirm` 里的调用在 `:273`），再进入 700 ms 的 `pendingAnimation`（`:271`），其间按键与鼠标都不处理。
//   · 淡入淡出（`Update`，`:127-148`）：悬停 / 按住进度 > 0 / 文字还没淡完 → 1（`:132-133`）；触屏 → 0.5（`:135-136`）；设置「始终显示」→ 朝 `clamp(1 − 距离 / 100, 0, 1)` 走 `OutQuint`（`:138-144`；
//     距离是指针到按钮中心、以按钮的父级空间量的官方单位，`:119-123`）；否则 0（`:146-147`）。注意 `PropagatePositionalInputSubTree => alwaysShow || touchActive`（`:34`）：两者都不成立时按钮不接指针，没有悬停也点不了。

import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { createHoldToConfirm, type HoldToConfirm } from '../../scores/holdToConfirm.ts'
import { PLACEMENTS, type Placement } from './hudLayout.ts'
import type { HudFamily } from '../../skin/layout/skinLayoutInfo.ts'

/** 按钮直径（`:182` `Size = new Vector2(60)`）。 */
export const HOLD_FOR_MENU_BUTTON_SIZE = 60
/** 按钮与文字之间的间距（`:55` `Spacing = new Vector2(20, 0)`）。 */
export const HOLD_FOR_MENU_SPACING = 20
/** 按钮自己的外边距（`:56` `Margin = new MarginPadding(10)`）与右下元素组的外边距（`HUDOverlay.cs:158` `Margin = new MarginPadding(10)`）。 */
export const HOLD_FOR_MENU_MARGIN = 10
export const HOLD_FOR_MENU_GROUP_MARGIN = 10
/** 悬停时文字淡入淡出的时长（`:74-75` 的 `FadeIn(500, OutQuint)` / `FadeOut(500, OutQuint)`）。 */
export const HOLD_FOR_MENU_TEXT_FADE_MS = 500
/** 靠近淡入把距离除以它（`:123`）。 */
export const HOLD_FOR_MENU_PROXIMITY_UNITS = 100
/** 触屏时的恒定透明度（`:135-136`）。 */
export const HOLD_FOR_MENU_TOUCH_ALPHA = 0.5
/** 确认动画总长，也是 `pendingAnimation` 为真的时长：100（圆盖缩到 0）+ 500（淡入）+ 100（图标与进度环）（`:275-287`）。 */
export const HOLD_FOR_MENU_CONFIRM_ANIMATION_MS = 700

/** Argon 按键计数器每键的高（`ArgonKeyCounter.cs:88-89`，`KeyCounter.svelte` 头注释）。 */
const ARGON_KEY_COUNTER_HEIGHT = 45

/**
 * 右下元素组被抬高的官方单位（`HUDOverlay.Update`，`HUDOverlay.cs:280-283`；挑件的循环在 `:323-329`）：官方把组抬到「主件层里锚在右下（或锚在底边且宽度相对）的皮肤件」里最靠上那一件的上沿之上
 * （`processDrawable` 取 `ScreenSpaceDrawQuad.AABBFloat.TopLeft`，不读透明度）。Argon 默认布局里这样的件是按键计数器（锚右下，`ArgonSkin.cs:239-241`，位置 Y −66）与歌曲进度
 * （锚底中、宽度相对，`ArgonSkin.cs:234-235`；Y −10，高不超过 46，上沿总在 −66 之下，所以只算按键计数器）。
 *
 * 按键计数器的高取决于它此刻显不显示：`KeyCounterDisplay` 把内容放进 `Content`（`Alpha = 0`、`AutoSizeAxes = Both`，`KeyCounterDisplay.cs:32-36`），隐藏时 `AlwaysPresent = false`
 * （`:70-80`），自动尺寸不计不在场的子件，整个计数器是 0 × 0，上沿就是锚点处的 −66；显示时高 45（`ArgonKeyCounter.cs:88-89`，`Height = 30 × 1.5`），上沿在 −66 − 45。
 * 所以实况默认（计数器隐藏）抬 66，回放或开了「始终显示按键计数器」抬 111。
 * #158：默认位置上换成 Flow 按键计数器（设置「按键计数器样式」）时，`height` 传它的整排高 200（`FlowKeyCounterDisplay.cs:32-47`），同一条规则。
 * 旧版布局的件都不在右下，不抬（偏离：旧版布局里官方会按那些件的位置抬，本仓没有对应的右下件）。
 */
export function bottomRightLiftUnits(keyCounter: { readonly family: HudFamily; readonly visible: boolean; readonly placement: Placement | null; readonly shown: boolean; readonly height?: number }): number {
  if (!keyCounter.visible || keyCounter.family !== 'builtin') return 0
  const placement = keyCounter.placement ?? PLACEMENTS.keyCounter
  if (placement.anchor.x !== 1 || placement.anchor.y !== 1) return 0
  const height = keyCounter.shown ? (keyCounter.height ?? ARGON_KEY_COUNTER_HEIGHT) * Math.abs(placement.scale.y) * placement.origin.y : 0
  return Math.max(0, -placement.position.y + height)
}

export type HoldForMenuLabel = 'hold' | 'press'

export function holdForMenuLabel(activationDelayMs: number): HoldForMenuLabel {
  return activationDelayMs > 0 ? 'hold' : 'press'
}

/** `Back` / `PauseGameplay` 按下：设置「必须按住」开着开始按住，关着立即触发（`:309-316`、`:324-331`）。 */
export function holdForMenuPressAction(alwaysRequireHold: boolean): 'begin' | 'confirm' {
  return alwaysRequireHold ? 'begin' : 'confirm'
}

/** 靠近淡入的目标透明度（`:142-144`）：`clamp(1 − 距离 / 100, 0, 1)`。 */
export function proximityTarget(distanceUnits: number): number {
  return Math.min(1, Math.max(0, 1 - distanceUnits / HOLD_FOR_MENU_PROXIMITY_UNITS))
}

export interface AlphaInput {
  /** 文字当前的透明度（悬停后 500 ms 淡入，离开后 500 ms 淡出）。 */
  textAlpha: number
  /** 按住进度 0..1。 */
  progress: number
  hovered: boolean
  touchActive: boolean
  /** 设置「始终显示该按钮」。 */
  alwaysShow: boolean
  /** 上一帧的透明度。 */
  alpha: number
  /** 距上一帧的毫秒。 */
  elapsedMs: number
  /** 指针到按钮中心的距离，官方单位（没收到过指针移动时传 100 以上，官方初值 `positionalAdjust = 1`，`:119`）。 */
  distanceUnits: number
}

/** `Update()`（`:127-148`）：下一帧的整体透明度。 */
export function nextHoldForMenuAlpha(input: AlphaInput): number {
  if (input.textAlpha > 0 || input.progress > 0 || input.hovered) return 1
  if (input.touchActive) return HOLD_FOR_MENU_TOUCH_ALPHA
  if (input.alwaysShow) {
    const t = Math.min(200, Math.max(0, input.elapsedMs)) / 200
    return input.alpha + (proximityTarget(input.distanceUnits) - input.alpha) * applyEasing(Easing.OutQuint, t)
  }
  return 0
}

export interface ConfirmAnimation {
  /** 圆盖（盖在进度环里面的深色圆，直径 0.9）的缩放。 */
  overlayScale: number
  overlayAlpha: number
  iconScale: number
  /** 进度环的透明度。 */
  ringAlpha: number
  /** `pendingAnimation`：为真时按键与鼠标按下都被吞。 */
  pending: boolean
}

/**
 * 触发之后 `ageMs` 毫秒时的动画（`:275-287`）：
 *   圆盖 `ScaleTo(0, 100)` → `.Then().FadeOut().ScaleTo(1).FadeIn(500)`（0–100 缩到 0，100 时立即复位并从透明淡入到 500 ms 后的不透明，线性）→ 600 时 `icon.ScaleTo(1, 100)` 与
 *   `circularProgress.FadeOut(100)`（线性），700 时进度环 `FadeIn()` 零时长恢复、`pendingAnimation = false`。
 * `iconScaleAtConfirm` 是触发那一刻图标的缩放：`Progress.UnbindAll()` 把它冻住了（`:268`），按住触发时是 `1 + 进度 × 0.2`（`:233`），立即触发时进度为 0，是 1。
 */
export function confirmAnimationAt(ageMs: number, iconScaleAtConfirm: number): ConfirmAnimation {
  if (ageMs >= HOLD_FOR_MENU_CONFIRM_ANIMATION_MS) return { overlayScale: 1, overlayAlpha: 1, iconScale: 1, ringAlpha: 1, pending: false }
  const age = Math.max(0, ageMs)
  const overlayScale = age < 100 ? 1 - age / 100 : 1
  const overlayAlpha = age < 100 ? 1 : Math.min(1, (age - 100) / 500)
  const tail = age < 600 ? 0 : (age - 600) / 100
  return {
    overlayScale,
    overlayAlpha,
    iconScale: iconScaleAtConfirm + (1 - iconScaleAtConfirm) * tail,
    ringAlpha: 1 - tail,
    pending: true,
  }
}

export interface HoldForMenuView {
  /** 按住进度 0..1。 */
  progress: number
  /** 触发之后的 `pendingAnimation`。 */
  pending: boolean
  /** 触发之后经过的毫秒；没触发过为 null。 */
  confirmAgeMs: number | null
  /** 触发那一刻的图标缩放（冻结值）。 */
  iconScaleAtConfirm: number
}

export interface HoldForMenuOptions {
  /** 激活时长（毫秒），每次按下现取（设置 `uiHoldActivationDelay`）。 */
  activationDelayMs: () => number
  /** 设置「必须按住键才能暂停游玩」，每次按键现取（`HoldButton` 持有的是绑定值）。 */
  alwaysRequireHold: () => boolean
  /** 触发：官方是 `HUDOverlay.HoldToQuit.Action`，即 `Player.PerformExitWithConfirmation`（`Player.cs:488`）。 */
  onConfirm: () => void
}

export interface HoldForMenu {
  /** `Back` / `PauseGameplay` 按下（非重复）。`source` 标明是哪个键；按着的键都记进集合。返回 true 表示这次按下被按钮收下（官方恒返回 true，包括被 `pendingAnimation` 吞掉的）。 */
  keyDown(source: string, now: number): boolean
  /** 松开一个 `Back` / `PauseGameplay` 键：中止按住，不论开头的是哪个键（官方 `OnReleased`，`:338-351`）。返回这个键是不是之前按下过的（不是的话什么也没发生，调用方不必叫醒帧循环）。 */
  keyUp(source: string, now: number): boolean
  /** 鼠标在按钮上按下；`buttonsDown` 是此刻按着的鼠标键数（含这一下）。 */
  pointerDown(buttonsDown: number, now: number): void
  /** 鼠标松开；`anyStillPressed` 是松开之后还有没有鼠标键按着。 */
  pointerUp(anyStillPressed: boolean, now: number): void
  /** 全部松开（窗口失焦：框架失焦时释放全部按键）。 */
  releaseAll(now: number): void
  /** 逐帧调：进度走满就触发。 */
  tick(now: number): void
  view(now: number): HoldForMenuView
  /** 还需要逐帧驱动吗：进度补间在走，或确认动画没走完。 */
  busy(now: number): boolean
}

export function createHoldForMenu(options: HoldForMenuOptions): HoldForMenu {
  const hold: HoldToConfirm = createHoldToConfirm({ activationDelayMs: options.activationDelayMs, allowMultipleFires: true })
  const keysDown = new Set<string>()
  let confirmedAt: number | null = null
  let iconScaleAtConfirm = 1

  const pendingAt = (now: number): boolean => confirmedAt !== null && now - confirmedAt < HOLD_FOR_MENU_CONFIRM_ANIMATION_MS

  function confirm(now: number): void {
    // `Confirm`（`:263-288`）：先 `Action`（`base.Confirm()`），再冻住图标缩放、进入 `pendingAnimation`。
    iconScaleAtConfirm = 1 + hold.progressAt(now) * 0.2
    confirmedAt = now
    options.onConfirm()
  }

  function fireIfDue(now: number): void {
    // 「按下 + 激活时长 0」这类一步走满的情形，`takeFire` 在同一时刻就为真。
    if (hold.takeFire(now)) {
      iconScaleAtConfirm = 1 + 0.2 // 触发时进度正好是 1
      confirmedAt = now
      options.onConfirm()
    }
  }

  return {
    keyDown(source, now) {
      keysDown.add(source)
      if (pendingAt(now)) return true
      if (holdForMenuPressAction(options.alwaysRequireHold()) === 'confirm') {
        confirm(now)
        return true
      }
      hold.begin(now)
      fireIfDue(now)
      return true
    },
    keyUp(source, now) {
      if (!keysDown.delete(source)) return false
      hold.abort(now)
      return true
    },
    pointerDown(buttonsDown, now) {
      if (pendingAt(now) || buttonsDown !== 1) return
      hold.begin(now)
      fireIfDue(now)
    },
    pointerUp(anyStillPressed, now) {
      if (!anyStillPressed) hold.abort(now)
    },
    releaseAll(now) {
      keysDown.clear()
      hold.abort(now)
    },
    tick(now) {
      fireIfDue(now)
    },
    view(now) {
      return {
        progress: hold.progressAt(now),
        pending: pendingAt(now),
        confirmAgeMs: confirmedAt === null ? null : now - confirmedAt,
        iconScaleAtConfirm,
      }
    },
    busy(now) {
      return hold.pending(now) || pendingAt(now)
    },
  }
}
