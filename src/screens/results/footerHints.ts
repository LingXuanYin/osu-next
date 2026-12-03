// #17 PR-B：结算页底栏三个按钮后面的快捷键提示。键名读真实键位表（`keybinds.ts` 的缺省 + 玩家的改键），不写死字面量：
//   返回钮 = `general.back`（缺省 Esc）、回放 = `inGame.saveReplay`（缺省 F1，`Results.svelte` 的 `onWindowKeydown`）、
//   重试 = `inGame.quickRetry`（缺省 ` 或 Ctrl-R，**按住**才触发，不是单击）。
// 只取键盘键（鼠标侧键 / 滚轮不适合当按钮后的提示）；动作没有键盘绑定时返回 null，页面就不画提示。

import { formatSlot } from '../../settings/keybindEditorLogic.ts'
import { resolveGlobalBindings, type GlobalCategory, type GlobalShortcutOverrides, type Slot } from '../../settings/keybinds.ts'

function isKeyboardSlot(slot: Slot): slot is NonNullable<Slot> {
  return slot !== null && slot.keys.every((k) => !k.startsWith('mouse') && !k.startsWith('wheel'))
}

/** `category` 里 `action` 的第一个键盘绑定的可读名；`prefer` 是想优先取的第几个键盘绑定（越界回到第一个）。 */
export function footerShortcutHint(category: GlobalCategory, action: string, overrides: GlobalShortcutOverrides, prefer = 0): string | null {
  const slots = (resolveGlobalBindings(category, overrides).get(action) ?? []).filter(isKeyboardSlot)
  const slot = slots[prefer] ?? slots[0]
  return slot ? formatSlot(slot) : null
}
