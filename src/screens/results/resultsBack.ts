// 121（C-01、F-07）：结算页的返回键判定。官方 `GlobalAction.Back`（`GlobalActionContainer.cs:96-97`：Escape、ExtraMouseButton1）→
// `OsuGame.cs:1379-1386` handleBackButton → `ResultsScreen.OnBackButton()`（`ResultsScreen.cs:427-436`）只在统计面板开着时先收面板。
// 303 起本仓的统计面板可收起、先收面板再退出；2026-12-03（#17）抽屉拿掉后结算页没有可收的面板，返回键直接退出（`Results.svelte` 的 `exitNow`）。这里只判断这一下按键是不是返回键。
// 键位读 `keybinds.ts` 的 general 槽 `back`（与暂停层的返回键同一份），修饰键精确相等。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../../settings/keybinds.ts'

/** 这一下按下是不是结算页的返回键。按住不放的自动重复不算（结算页只退出一次）。 */
export function resultsBackHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides, repeat: boolean): boolean {
  if (repeat) return false
  const slots = resolveGlobalBindings('general', overrides).get('back')
  return slots?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
}
