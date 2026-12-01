// 13rk：结算页的两个全局动作（官方 `osu.Game/Screens/Ranking/ResultsScreen.cs:493-514`，`OnPressed(KeyBindingPressEvent<GlobalAction>)`）：
//   - `QuickExit`（缺省 Ctrl+`，`GlobalActionContainer.cs:176`）：屏幕还是当前屏时直接 `this.Exit()`，按下即退，不是游玩里的按住确认（那是 `HotkeyExitOverlay`，只挂在 `Player` 上）；
//     也不先收统计面板（只有 Back 才先收，`:427-436`）。
//   - `Select`（缺省 Space / Enter / 小键盘 Enter，`GlobalActionContainer.cs:92-94`）：切换统计面板，吞掉按键；不要求焦点在任何控件上（官方没有焦点这个概念）。
//   两者开头都是 `if (e.Repeat) return false`。键位读改键表（`keybinds.ts`：`select` 在 general 槽，`quickExit` 在 inGame 槽），修饰键精确相等，不写死。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../../settings/keybinds.ts'
import { classifyKeyTarget } from '../textBoxKeys.ts'
import { isNativeActivationTarget, type GateTarget } from '../songSelectKeys.ts'

export type ResultsKeyAction = 'quickExit' | 'select'

/** 这一下按下是不是结算页的 QuickExit / Select。按键重复不算。 */
export function resultsKeyAction(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides, repeat: boolean): ResultsKeyAction | null {
  if (repeat) return null
  const bound = (category: 'general' | 'inGame', action: string): boolean =>
    resolveGlobalBindings(category, overrides).get(action)?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
  if (bound('inGame', 'quickExit')) return 'quickExit'
  if (bound('general', 'select')) return 'select'
  return null
}

/**
 * Select 该不该让给事件目标：文本框、下拉等原生部件自己要这个键（打字、选项），真正的按钮 / 链接的 Enter、Space 是原生激活，抢了就双触发。
 * 成绩卡本身是 `role="button"` 的 div，浏览器不替它激活，由本屏处理（`isCard`）。官方没有焦点这回事，所以其余位置（body、卡、面板）一律响应。
 */
export function resultsSelectYieldsTo(target: GateTarget | null, isCard: boolean): boolean {
  if (!target) return false
  if (classifyKeyTarget(target) !== 'other') return true
  return !isCard && isNativeActivationTarget(target)
}
