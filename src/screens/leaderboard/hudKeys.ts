// 游玩里由 HUD 接的三个全局键（官方 `HUDOverlay.OnPressed`），出处见 `hudKeys.test.mts` 头注释。绑定按当前覆盖现取，修饰键精确相等（`slotMatchesExactModifiers`）。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../../settings/keybinds.ts'

export type HudKeyAction = 'toggleInGameInterface' | 'toggleInGameLeaderboard' | 'holdForHud'

/** 这次按下是不是上面三个动作之一。`pressedKeys` 含触发键本身。 */
export function hudKeyActionFor(triggerKey: PhysicalKey, pressedKeys: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): HudKeyAction | null {
  const bindings = resolveGlobalBindings('inGame', overrides)
  for (const action of ['toggleInGameInterface', 'toggleInGameLeaderboard', 'holdForHud'] as const) {
    if (bindings.get(action)?.some((slot) => slotMatchesExactModifiers(slot, pressedKeys, triggerKey))) return action
  }
  return null
}

/** 官方 `OnReleased(HoldForHUD)`：按住键组合里的任一个键松开，这个动作就结束。 */
export function releasesHoldForHud(releasedKey: PhysicalKey, overrides: GlobalShortcutOverrides): boolean {
  return resolveGlobalBindings('inGame', overrides).get('holdForHud')?.some((slot) => slot?.keys.includes(releasedKey) ?? false) ?? false
}
