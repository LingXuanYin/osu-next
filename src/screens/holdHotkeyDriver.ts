// 16d：按住快捷键的驱动，游玩屏与结算页共用。把键位跟踪（`holdHotkey.ts`）、按住进度（`scores/holdToConfirm.ts`，与 `ConfirmDialog` 同一条曲线）
// 与逐帧循环接在一起，向宿主报两个量：覆盖层不透明度、音量乘数；进度到 1 时报触发。纯逻辑，时钟与帧调度可注入。
//
// 官方出处（`pinned-b11b274d`）：
//   - `HoldToConfirmOverlay.cs:54-61`：覆盖层是全屏黑块，alpha = `progress × finalFillAlpha`；音量乘数 `1 − 它`，同时乘在音轨与音效上。
//     两个 Hotkey 覆盖层各管一个动作、各有各的进度；两块黑层叠起来是 `1 − Π(1 − aᵢ)`，两个音量调整相乘正好是 `1 − 那个 alpha`，所以只报合成后的一个数。
//   - `HotkeyRetryOverlay.Confirm`：触发时 `RemoveAudioAdjustments()`——音量调整立刻撤掉，黑层不撤（进度停在 1，等宿主离开本屏）。
//   - `HoldToConfirmContainer.BeginConfirm`：按下时读 `HoldActivationDelay`，所以激活时长每次按下现取。

import { createHoldToConfirm, holdOverlayAlpha, holdVolumeMultiplier, type HoldToConfirm } from '../scores/holdToConfirm.ts'
import type { GlobalShortcutOverrides, PhysicalKey } from '../settings/keybinds.ts'
import { createHoldHotkeys, type HoldHotkeyAction } from './holdHotkey.ts'

export interface HoldDriverState {
  /** 全屏黑层的不透明度（合成后）。 */
  overlayAlpha: number
  /** 音轨与音效的音量乘数（合成后，已触发的动作不再计）。 */
  volumeMultiplier: number
}

export interface HoldDriverOptions {
  overrides: () => GlobalShortcutOverrides
  actions: readonly HoldHotkeyAction[]
  /** 按住确认的激活时长（毫秒），每次按下现取（设置 `uiHoldActivationDelay`）。 */
  activationDelayMs: () => number
  /** 两个量有变化时调用（只在变化时）。 */
  onChange: (state: HoldDriverState) => void
  /** 进度到 1：每个动作按住一次只触发一次。 */
  onFire: (action: HoldHotkeyAction) => void
  now?: () => number
  requestFrame?: (cb: () => void) => unknown
  cancelFrame?: (handle: unknown) => void
}

export interface HoldDriver {
  /** 键盘按下。返回命中的动作（含自动重复），没命中为 null；调用方据此 `preventDefault`。 */
  keydown(key: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, repeat: boolean): HoldHotkeyAction | null
  keyup(key: PhysicalKey): void
  /** 全部松开（窗口失焦）。 */
  releaseAll(): void
  /** 宿主卸载：取消帧、撤掉音量调整，之后不再触发。 */
  dispose(): void
}

export function createHoldDriver(options: HoldDriverOptions): HoldDriver {
  const now = options.now ?? (() => performance.now())
  const requestFrame = options.requestFrame ?? ((cb: () => void) => requestAnimationFrame(cb))
  const cancelFrame = options.cancelFrame ?? ((handle: unknown) => cancelAnimationFrame(handle as number))

  const holds = new Map<HoldHotkeyAction, HoldToConfirm>(
    options.actions.map((action) => [action, createHoldToConfirm({ activationDelayMs: options.activationDelayMs })]),
  )
  const fired = new Set<HoldHotkeyAction>()
  let frameHandle: unknown = null
  let disposed = false
  let lastState: HoldDriverState = { overlayAlpha: 0, volumeMultiplier: 1 }

  function emit(t: number): void {
    let keepFraction = 1
    let volume = 1
    for (const [action, hold] of holds) {
      const progress = hold.progressAt(t)
      keepFraction *= 1 - holdOverlayAlpha(progress)
      if (!fired.has(action)) volume *= holdVolumeMultiplier(progress)
    }
    const next: HoldDriverState = { overlayAlpha: 1 - keepFraction, volumeMultiplier: volume }
    if (next.overlayAlpha === lastState.overlayAlpha && next.volumeMultiplier === lastState.volumeMultiplier) return
    lastState = next
    options.onChange(next)
  }

  function tick(): void {
    frameHandle = null
    if (disposed) return
    const t = now()
    for (const [action, hold] of holds) {
      if (hold.takeFire(t)) {
        fired.add(action)
        emit(t)
        options.onFire(action)
        if (disposed) return
      }
    }
    emit(t)
    for (const hold of holds.values()) {
      if (hold.pending(t)) {
        frameHandle = requestFrame(tick)
        return
      }
    }
  }

  const hotkeys = createHoldHotkeys({
    overrides: options.overrides,
    actions: options.actions,
    onPress: (action) => {
      holds.get(action)!.begin(now())
      // 立刻跑一次：激活时长为 0 时按下即触发；否则给出这一刻的进度并排下一帧。
      if (frameHandle !== null) cancelFrame(frameHandle)
      tick()
    },
    onRelease: (action) => {
      holds.get(action)!.abort(now())
      if (frameHandle !== null) cancelFrame(frameHandle)
      tick()
    },
  })

  return {
    keydown: (key, pressed, repeat) => (disposed ? null : hotkeys.keydown(key, pressed, repeat)),
    keyup: (key) => {
      if (!disposed) hotkeys.keyup(key)
    },
    releaseAll: () => {
      if (!disposed) hotkeys.releaseAll()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (frameHandle !== null) cancelFrame(frameHandle)
      frameHandle = null
      if (lastState.volumeMultiplier !== 1) {
        lastState = { overlayAlpha: lastState.overlayAlpha, volumeMultiplier: 1 }
        options.onChange(lastState)
      }
    },
  }
}
