// 危险确认的「按住」进度：官方 `HoldToConfirmContainer`，`isDangerousAction: true` 的那一档（42 号票第一段）。
//
// 纯逻辑，不碰 DOM、不读时钟：所有时刻都由调用方以 `now`（毫秒，与 `performance.now()` 同一时钟）传进来，
// 所以单测可以注入时钟。组件 `ConfirmDialog.svelte` 每帧用 `progressAt` 画进度条、用 `takeFire` 检查触发。
//
// 出处（参照树 `$OW_REF_ROOT/osu` @ pinned-b11b274d）：
//   · `DANGEROUS_HOLD_ACTIVATION_DELAY = 500`：`osu.Game/Graphics/Containers/HoldToConfirmContainer.cs:27`。
//     危险按钮固定用它，不读用户设置 `UIHoldActivationDelay`（`OsuConfigManager.cs:191`，只给非危险的按住确认用）。
//   · `fadeout_delay = 200`：同文件 `:29`。
//   · 按下：进度补间到 1，时长 `500 × (1 − 当前进度)`，`Easing.Out`；到 1 触发（同文件 `:93-113`）。
//   · 松开：进度补间到 0，时长 200 ms，`Easing.InSine`（同文件 `:93-113`）。
//   · 只触发一次：官方 `AllowMultipleFires => false`。
//
// 「按着移出按钮中止、移回继续」不在这里：组件在按钮的 pointerleave 里调 `abort`，在 pointerenter 里调 `begin`。

import { applyEasing } from '../storyboard/easing.ts'

/** 危险按钮的按住激活延迟（毫秒）：`HoldToConfirmContainer.cs:27`。 */
export const DANGEROUS_HOLD_ACTIVATION_DELAY = 500
/** 松开后回到 0 的时长（毫秒）：`HoldToConfirmContainer.cs:29`（`fadeout_delay`）。 */
export const HOLD_FADEOUT_DELAY = 200

/** `Easing` 枚举的序号，对应 `src/storyboard/easing.ts` 的数组下标（序号逐字取自 `osu.Framework/Graphics/Easing.cs`）。 */
const EASING_OUT = 1
const EASING_IN_SINE = 15

export interface HoldToConfirm {
  /** 按下，或按着移回按钮：从当前进度朝 1 补间。已经朝 1 走着时不动（重复按下不改节奏）。 */
  begin(now: number): void
  /** 松开，或按着移出按钮：从当前进度朝 0 补间（200 ms）。已经朝 0 走着时不动。 */
  abort(now: number): void
  /** 当前进度，取值 [0, 1]。 */
  progressAt(now: number): number
  /**
   * 进度到 1 的那一刻返回 true，之后永远返回 false。松开时如果进度已经到过 1、还没被取走，也照常返回 true
   * 一次：「到 1 的那一刻」以进度为准，不以轮询的时机为准。
   */
  takeFire(now: number): boolean
  /** 还需要逐帧检查吗：补间还在走，或者按着而且还没触发。 */
  pending(now: number): boolean
  /** 回到空闲：进度 0，未触发过。 */
  reset(): void
}

interface Tween {
  readonly from: number
  readonly to: number
  readonly start: number
  readonly duration: number
  readonly easing: number
}

const IDLE: Tween = { from: 0, to: 0, start: 0, duration: 0, easing: EASING_OUT }

export function createHoldToConfirm(): HoldToConfirm {
  let tween: Tween = IDLE
  let fired = false
  let firePending = false

  function progressAt(now: number): number {
    const { from, to, start, duration, easing } = tween
    if (duration <= 0) return to
    const t = (now - start) / duration
    if (t >= 1) return to
    if (t <= 0) return from
    return from + (to - from) * applyEasing(easing, t)
  }

  // 补间即将被替换之前调用：进度已经到 1、还没触发过，就记下来，之后 takeFire 照样返回 true。
  function settle(now: number): void {
    if (!fired && tween.to === 1 && progressAt(now) >= 1) firePending = true
  }

  return {
    begin(now: number): void {
      if (tween.to === 1) return
      const p0 = progressAt(now)
      tween = { from: p0, to: 1, start: now, duration: DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - p0), easing: EASING_OUT }
    },
    abort(now: number): void {
      if (tween.to === 0) return
      settle(now)
      const p0 = progressAt(now)
      tween = { from: p0, to: 0, start: now, duration: HOLD_FADEOUT_DELAY, easing: EASING_IN_SINE }
    },
    progressAt,
    takeFire(now: number): boolean {
      settle(now)
      if (!firePending) return false
      firePending = false
      fired = true
      return true
    },
    pending(now: number): boolean {
      if (firePending) return true
      if (tween.to === 1 && !fired) return true
      return now < tween.start + tween.duration
    },
    reset(): void {
      tween = IDLE
      fired = false
      firePending = false
    },
  }
}
