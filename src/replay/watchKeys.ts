// 27-3a-1：回放控制面的键位解析。
// 复用全局快捷键的槽位匹配（keybinds.ts 的 slotMatchesExactModifiers），修饰键精确相等，
// 对应官方 GlobalActionContainer.cs:22 的 KeyCombinationMatchingMode.Modifiers。做法照 Gameplay.svelte:1047 的 skipBindingHit。
// 官方出处（pinned-b11b274d）：
//   - osu.Game/Input/Bindings/GlobalActionContainer.cs:190-200（replayKeyBindings）；
//   - osu.Game/Screens/Play/ReplayPlayer.cs:174-199（OnPressed 的分支；只有快进查 e.Repeat，:198）；
//   - osu.Game/Screens/Play/HUD/ReplayOverlay.cs:62-65（Ctrl+H 查 e.Repeat）。

import { resolveGlobalBindings, slotMatchesExactModifiers } from '../settings/keybinds.ts'
import type { GlobalShortcutOverrides, PhysicalKey } from '../settings/keybinds.ts'

/** 回放动作。与改键表的 replay 分类同名（keybinds.ts:320-326）。 */
export type WatchAction =
  | 'togglePauseReplay'
  | 'fastForwardReplay'
  | 'seekReplayBackward'
  | 'seekReplayForward'
  | 'stepReplayBackward'
  | 'stepReplayForward'
  | 'toggleReplaySettings'

/**
 * 把一次按键解析成回放动作。trigger 是这一次新按下的物理键；pressed 是当前仍按住的全部物理键（含 trigger）。
 * 只查改键表（replay 分类，槽位精确修饰键匹配，同 Gameplay.svelte 的 skipBindingHit）。
 * 重复键由调用方按 watchActionAcceptsRepeat 过滤。
 */
export function watchActionFor(
  trigger: PhysicalKey,
  pressed: ReadonlySet<PhysicalKey>,
  overrides: GlobalShortcutOverrides,
): WatchAction | null {
  const bindings = resolveGlobalBindings('replay', overrides)
  for (const [action, slots] of bindings) {
    if (slots.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger))) return action as WatchAction
  }
  return null
}

/**
 * 按住期间是否接受系统重复键（每次重复再发一次按下）。
 *  - fastForwardReplay 为假：ReplayPlayer.cs:198 `if (e.Repeat) return false`。
 *  - toggleReplaySettings 为假：ReplayOverlay.cs:64-65 `if (e.Repeat) return false`。
 *  - 其余为真：ReplayPlayer.cs:174-196 的分支不查 e.Repeat，按住时每次重复都执行（暂停切换、逐帧、seek）。
 */
export function watchActionAcceptsRepeat(action: WatchAction): boolean {
  switch (action) {
    case 'fastForwardReplay':
    case 'toggleReplaySettings':
      return false
    default:
      return true
  }
}
