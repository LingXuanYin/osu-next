// #17 PR-B：结算页底栏三个按钮后面的快捷键提示。键名读真实键位表（`keybinds.ts` 的缺省 + 玩家的改键），不写死字面量：
//   返回钮 = `general.back`（缺省 Esc）、回放 = `inGame.saveReplay`（缺省 F1，`Results.svelte` 的 `onWindowKeydown`）、
//   重试 = `inGame.quickRetry`（缺省 ` 或 Ctrl-R，**按住**才触发，不是单击）。
// 只取键盘键（鼠标侧键 / 滚轮不适合当按钮后的提示）；动作没有键盘绑定时返回 null，页面就不画提示。
// 两种写法：`footerShortcutHint` 是显示名（`Esc`、`Ctrl-R`），`footerAriaShortcut` 是 ARIA 键名（`Escape`、`Control+R`，给 `aria-keyshortcuts`）。

import { formatSlot } from '../../settings/keybindEditorLogic.ts'
import { resolveGlobalBindings, type GlobalCategory, type GlobalShortcutOverrides, type Slot } from '../../settings/keybinds.ts'

type KeySlot = NonNullable<Slot>

function isKeyboardSlot(slot: Slot): slot is KeySlot {
  return slot !== null && slot.keys.every((k) => !k.startsWith('mouse') && !k.startsWith('wheel'))
}

function pickSlot(category: GlobalCategory, action: string, overrides: GlobalShortcutOverrides, prefer: number): KeySlot | null {
  const slots = (resolveGlobalBindings(category, overrides).get(action) ?? []).filter(isKeyboardSlot)
  return slots[prefer] ?? slots[0] ?? null
}

/** `category` 里 `action` 的第一个键盘绑定的可读名；`prefer` 是想优先取的第几个键盘绑定（越界回到第一个）。 */
export function footerShortcutHint(category: GlobalCategory, action: string, overrides: GlobalShortcutOverrides, prefer = 0): string | null {
  const slot = pickSlot(category, action, overrides, prefer)
  return slot ? formatSlot(slot) : null
}

/** 本仓物理键名（`KeyboardEvent.code` 归一化后的小写）→ ARIA 键名（WAI-ARIA 1.2 `aria-keyshortcuts`：修饰键写全名、其余按 `KeyboardEvent.key` 的值）。 */
const ARIA_KEY_NAMES: Readonly<Record<string, string>> = {
  control: 'Control',
  shift: 'Shift',
  alt: 'Alt',
  super: 'Meta',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  enter: 'Enter',
  tab: 'Tab',
  space: 'Space',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  backquote: '`',
  minus: '-',
  equal: '=',
  bracketleft: '[',
  bracketright: ']',
  semicolon: ';',
  quote: "'",
  comma: ',',
  period: '.',
  slash: '/',
  backslash: String.fromCharCode(92),
}

const MODIFIER_ORDER = ['Control', 'Alt', 'Shift', 'Meta']

function ariaKeyName(key: string): string {
  const named = ARIA_KEY_NAMES[key]
  if (named !== undefined) return named
  // 字母、数字、F 键：单个字符大写（`r` → `R`），其余首字母大写（`f1` → `F1`，`numpad1` → `Numpad1`）。
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1)
}

export function footerAriaShortcut(category: GlobalCategory, action: string, overrides: GlobalShortcutOverrides, prefer = 0): string | null {
  const slot = pickSlot(category, action, overrides, prefer)
  if (!slot) return null
  const rank = (n: string): number => {
    const i = MODIFIER_ORDER.indexOf(n)
    return i < 0 ? MODIFIER_ORDER.length : i
  }
  return slot.keys
    .map(ariaKeyName)
    .sort((a, b) => rank(a) - rank(b))
    .join('+')
}
