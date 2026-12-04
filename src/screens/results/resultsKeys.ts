// 13rk：结算页的全局动作 QuickExit（官方 `osu.Game/Screens/Ranking/ResultsScreen.cs:493-514`，`OnPressed(KeyBindingPressEvent<GlobalAction>)`）：
//   屏幕还是当前屏时直接 `this.Exit()`（缺省 Ctrl+`，`GlobalActionContainer.cs:176`），按下即退，不是游玩里的按住确认（那是 `HotkeyExitOverlay`，只挂在 `Player` 上）；
//   也不先收什么面板（官方只有 Back 才先收统计面板，`:427-436`）。开头是 `if (e.Repeat) return false`。键位读改键表（`keybinds.ts`：`quickExit` 在 inGame 槽），修饰键精确相等，不写死。
// 官方同一处还有 `Select`（缺省 Space / Enter）切换统计面板；本仓的统计面板（「更多统计」抽屉）已经拿掉（所有者 2026-12-03），没有可切的东西，这个键不再接，
// Space / Enter 回到浏览器的原生行为（激活有焦点的按钮）。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalActionId, type GlobalCategory, type GlobalShortcutOverrides, type PhysicalKey } from '../../settings/keybinds.ts'

export type ResultsKeyAction = 'quickExit'

/** 这一下按下是不是结算页的 QuickExit。按键重复不算。 */
/** #87 D4：结算页上仍然生效的全局快捷键（浮层、音量与音乐控制、通用）。「选择」与上下选择不算：Enter / Space 在结算页就是「下一张」。 */
const AUTO_NEXT_GLOBAL_CATEGORIES: readonly GlobalCategory[] = ['general', 'overlays', 'audioControl']
const AUTO_NEXT_ADVANCE_ACTIONS: ReadonlySet<GlobalActionId> = new Set<GlobalActionId>(['select', 'selectPrevious', 'selectNext'])

/** #87 D4：这一下按下是不是一个此刻生效的全局快捷键（倒数遇到它就停，键照它原来的意思走，见 `autoNextCountdown.ts` 的 `autoNextKeyEffect`）。 */
export function globalShortcutHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): boolean {
  for (const category of AUTO_NEXT_GLOBAL_CATEGORIES) {
    for (const [action, slots] of resolveGlobalBindings(category, overrides)) {
      if (AUTO_NEXT_ADVANCE_ACTIONS.has(action)) continue
      if (slots.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger))) return true
    }
  }
  return false
}

export function resultsKeyAction(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides, repeat: boolean): ResultsKeyAction | null {
  if (repeat) return null
  const bound = resolveGlobalBindings('inGame', overrides).get('quickExit')?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
  return bound ? 'quickExit' : null
}
