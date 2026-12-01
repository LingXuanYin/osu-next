// 按住确认的「按住」进度：官方 `HoldToConfirmContainer`（`osu.Game/Graphics/Containers/HoldToConfirmContainer.cs`）。
// 危险档（`isDangerousAction: true`，42 号票第一段）与非危险档（16d：快速重开、快速退出）共用这一份曲线，差别只在激活时长。
//
// 纯逻辑，不碰 DOM、不读时钟：所有时刻都由调用方以 `now`（毫秒，与 `performance.now()` 同一时钟）传进来，
// 所以单测可以注入时钟。组件 `ConfirmDialog.svelte` 每帧用 `progressAt` 画进度条、用 `takeFire` 检查触发。
//
// 出处（参照树 `$OW_REF_ROOT/osu` @ pinned-b11b274d）：
//   · `DANGEROUS_HOLD_ACTIVATION_DELAY = 500`：`HoldToConfirmContainer.cs:27`，危险按钮固定用它（`:79-80`）。
//   · 非危险：激活时长取设置 `UIHoldActivationDelay`（`:81-82`），缺省 200、范围 0–500、步长 50（`OsuConfigManager.cs:191`）。
//     本仓还没有这个设置项（16d D-SET），16d 的调用方直接传 `UI_HOLD_ACTIVATION_DELAY_DEFAULT`。
//   · `fadeout_delay = 200`：同文件 `:29`，松开后回落的时长。
//   · 按下：进度补间到 1，时长 `激活时长 × (1 − 当前进度)`，`Easing.Out`（`:91-97`）。
//   · 松开：`AbortConfirm`（`:103-114`）先停住 200 ms（`.Delay(200)`，`:112`），再 `Easing.InSine` 回到 0（`:113`）。
//     停住期间再按下，新补间从停住的值接着走：框架里新变换替换同属性上未完成的旧变换（语义同 `skipOverlayModel.ts` 头注）。
//   · 只触发一次：`AllowMultipleFires => false`（`:61`）。已 Fired 时 `BeginConfirm`、`AbortConfirm` 直接返回（`:93`、`:105`），
//     所以触发之后松开，进度停在 1，不回落。
//   · 进度到 1 的那一刻 `Confirm` 就执行了（补间的 `OnComplete`，`:97`），所以「到 1 还没被逐帧取走就松开」也算已触发。
//
// 覆盖层的不透明度与音量压低（`HoldToConfirmOverlay.cs:54-61`）是进度的纯函数，见 `holdOverlayAlpha`、`holdVolumeMultiplier`。
//
// 「按着移出按钮中止、移回继续」不在这里：组件在按钮的 pointerleave 里调 `abort`，在 pointerenter 里调 `begin`。

import { Easing, applyEasing } from '../storyboard/easing.ts'

/** 危险按钮的按住激活延迟（毫秒）：`HoldToConfirmContainer.cs:27`。 */
export const DANGEROUS_HOLD_ACTIVATION_DELAY = 500
/** 非危险按住的激活延迟缺省（毫秒）：`OsuConfigManager.cs:191`（`SetDefault(UIHoldActivationDelay, 200.0, 0.0, 500.0, 50.0)`）。 */
export const UI_HOLD_ACTIVATION_DELAY_DEFAULT = 200
/** 松开后回落到 0 的时长（毫秒）：`HoldToConfirmContainer.cs:29`（`fadeout_delay`）。 */
export const HOLD_FADEOUT_DELAY = 200
/** 松开后先停住的时长（毫秒）：`HoldToConfirmContainer.cs:112`（`.Delay(200)`）。 */
export const HOLD_RELEASE_PAUSE_MS = 200
/** `HoldToConfirmOverlay.cs:31` 的 `finalFillAlpha` 缺省。`HotkeyRetryOverlay`、`HotkeyExitOverlay` 都不传参，取 1。 */
export const HOLD_OVERLAY_FINAL_FILL_ALPHA = 1

export interface HoldToConfirmOptions {
  /**
   * 按住激活时长（毫秒）。缺省 `DANGEROUS_HOLD_ACTIVATION_DELAY`（500，危险档）：`ConfirmDialog.svelte` 不传参，按下的曲线与改之前一样。
   * 非危险动作传 `UI_HOLD_ACTIVATION_DELAY_DEFAULT`（200），或一个读设置的函数：官方 `HoldActivationDelay` 是绑定值，
   * `BeginConfirm` 在按下时读它（`:91-97`），所以函数在每次 `begin` 补间建立时取一次。
   */
  activationDelayMs?: number | (() => number)
  /**
   * 官方 `AllowMultipleFires`（`HoldToConfirmContainer.cs:58-61`，默认 false）。为真时触发之后不停在 1：随即按「松开」处理（`HoldForMenuButton.cs:273` 的 `Confirm` 里立刻 `AbortConfirm()`，
   * 先停 200 ms 再 InSine 回 0），`begin` 可以再次触发。回落从补间走满的那一刻起算，不从轮询到它的那一刻起算。
   */
  allowMultipleFires?: boolean
}

export interface HoldToConfirm {
  /** 按下，或按着移回按钮：从当前进度朝 1 补间。已经朝 1 走着、或已经触发，则不动。 */
  begin(now: number): void
  /** 松开，或按着移出按钮：先停住 `HOLD_RELEASE_PAUSE_MS`，再朝 0 补间（`HOLD_FADEOUT_DELAY`）。已经朝 0 走着、或已经触发，则不动。 */
  abort(now: number): void
  /** 当前进度，取值 [0, 1]。 */
  progressAt(now: number): number
  /**
   * 进度到 1 的那一刻返回 true，之后永远返回 false。松开时如果进度已经到过 1、还没被取走，也照常返回 true
   * 一次：「到 1 的那一刻」以进度为准，不以轮询的时机为准。
   */
  takeFire(now: number): boolean
  /** 还需要逐帧检查吗：补间还在走（含松开后停住的那段），或者按着而且还没触发。 */
  pending(now: number): boolean
  /** 回到空闲：进度 0，未触发过。 */
  reset(): void
}

interface Tween {
  readonly from: number
  readonly to: number
  readonly start: number
  /** 开始移动之前先停住的时长（毫秒）：松开为 `HOLD_RELEASE_PAUSE_MS`，按下为 0。 */
  readonly hold: number
  readonly duration: number
  readonly easing: Easing
}

const IDLE: Tween = { from: 0, to: 0, start: 0, hold: 0, duration: 0, easing: Easing.Out }

export function createHoldToConfirm(options: HoldToConfirmOptions = {}): HoldToConfirm {
  const activationDelay = options.activationDelayMs ?? DANGEROUS_HOLD_ACTIVATION_DELAY
  const allowMultipleFires = options.allowMultipleFires === true
  const activationDelayMs = (): number => (typeof activationDelay === 'function' ? activationDelay() : activationDelay)
  let tween: Tween = IDLE
  let fired = false
  let firePending = false

  function progressAt(now: number): number {
    const { from, to, start, hold, duration, easing } = tween
    const elapsed = now - start - hold
    if (elapsed < 0) return from
    if (duration <= 0) return to
    const t = elapsed / duration
    if (t >= 1) return to
    return from + (to - from) * applyEasing(easing, t)
  }

  // 补间即将被替换之前调用：进度已经到 1、还没触发过，就记下来，之后 takeFire 照样返回 true。
  function settle(now: number): void {
    if (!fired && tween.to === 1 && progressAt(now) >= 1) firePending = true
  }

  return {
    begin(now: number): void {
      if (tween.to === 1 || fired) return
      const p0 = progressAt(now)
      tween = { from: p0, to: 1, start: now, hold: 0, duration: activationDelayMs() * (1 - p0), easing: Easing.Out }
    },
    abort(now: number): void {
      if (tween.to === 0) return
      settle(now)
      // 已经触发，或者进度已经到 1、还没被取走（官方在补间完成时就 Confirm 了）：进度停在 1，不回落。
      if (fired || firePending) return
      const p0 = progressAt(now)
      tween = { from: p0, to: 0, start: now, hold: HOLD_RELEASE_PAUSE_MS, duration: HOLD_FADEOUT_DELAY, easing: Easing.InSine }
    },
    progressAt,
    takeFire(now: number): boolean {
      settle(now)
      if (!firePending) return false
      firePending = false
      if (allowMultipleFires) {
        tween = { from: 1, to: 0, start: tween.start + tween.hold + tween.duration, hold: HOLD_RELEASE_PAUSE_MS, duration: HOLD_FADEOUT_DELAY, easing: Easing.InSine }
        return true
      }
      fired = true
      return true
    },
    pending(now: number): boolean {
      if (firePending) return true
      if (tween.to === 1 && !fired) return true
      return now < tween.start + tween.hold + tween.duration
    },
    reset(): void {
      tween = IDLE
      fired = false
      firePending = false
    },
  }
}

/**
 * 覆盖层的不透明度（`HoldToConfirmOverlay.cs:54-57`）：`progress × finalFillAlpha`。
 * 两个 Hotkey 覆盖层都取缺省 1，所以不透明度就是进度。
 */
export function holdOverlayAlpha(progress: number, finalFillAlpha: number = HOLD_OVERLAY_FINAL_FILL_ALPHA): number {
  return progress * finalFillAlpha
}

/**
 * 音量乘数（`HoldToConfirmOverlay.cs:54-56`）：`1 − progress × finalFillAlpha`。官方把同一个值挂在
 * Tracks 与 Samples 的 Volume 上（`:60-61`），所以音轨与音效一起压。
 */
export function holdVolumeMultiplier(progress: number, finalFillAlpha: number = HOLD_OVERLAY_FINAL_FILL_ALPHA): number {
  return 1 - progress * finalFillAlpha
}
