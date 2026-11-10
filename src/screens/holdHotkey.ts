// 16d：按住型快捷键（quickRetry / quickExit）的按下与松开跟踪，游玩屏与结算页共用。纯逻辑：不读时钟、不碰 DOM。
//
// 官方出处（`pinned-b11b274d`）：`HotkeyRetryOverlay.cs` / `HotkeyExitOverlay.cs` 的 `OnPressed` 开始确认、`OnReleased` 中止
// （`HoldToConfirmContainer` 的 `BeginConfirm` / `AbortConfirm`）；全局快捷键的匹配模式是修饰键精确相等
// （`GlobalActionContainer.cs:22`，本仓 `slotMatchesExactModifiers`）。动作在槽位里任一键松开时即松开（`KeyBindingContainer` 的释放语义）。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'

export type HoldHotkeyAction = 'quickRetry' | 'quickExit'

export interface HoldHotkeysOptions {
  /** 改键表，每次按下现取，改键即时生效。 */
  overrides: () => GlobalShortcutOverrides
  /** 这个宿主关心哪些动作：游玩屏两个都要，结算页只要 `quickRetry`。 */
  actions: readonly HoldHotkeyAction[]
  onPress: (action: HoldHotkeyAction) => void
  onRelease: (action: HoldHotkeyAction) => void
}

export interface HoldHotkeys {
  /**
   * 一次 keydown。命中返回动作 id（自动重复也返回，调用方据此吞掉浏览器默认行为，如 Ctrl+R 刷新页面），没命中返回 null。
   * 只有第一次命中（非重复、且该动作还没按着）才调 `onPress`。
   */
  keydown(key: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, repeat: boolean): HoldHotkeyAction | null
  /** 一次 keyup：按着的动作里，槽位含这个键的都松开。 */
  keyup(key: PhysicalKey): void
  /** 全部松开（窗口失焦、宿主卸载）。 */
  releaseAll(): void
}

export function createHoldHotkeys(options: HoldHotkeysOptions): HoldHotkeys {
  /** 按着的动作 → 触发它的槽位里的键。 */
  const held = new Map<HoldHotkeyAction, readonly PhysicalKey[]>()

  function release(action: HoldHotkeyAction): void {
    if (!held.delete(action)) return
    options.onRelease(action)
  }

  return {
    keydown(key, pressed, repeat) {
      const bindings = resolveGlobalBindings('inGame', options.overrides())
      for (const action of options.actions) {
        const slot = bindings.get(action)?.find((s) => slotMatchesExactModifiers(s, pressed, key))
        if (!slot) continue
        if (!repeat && !held.has(action)) {
          held.set(action, slot.keys)
          options.onPress(action)
        }
        return action
      }
      return null
    },
    keyup(key) {
      for (const [action, chordKeys] of [...held]) {
        if (chordKeys.includes(key)) release(action)
      }
    },
    releaseAll() {
      for (const action of [...held.keys()]) release(action)
    },
  }
}
