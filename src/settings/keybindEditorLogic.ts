// 32 号票：改键 UI 用的应用层逻辑——纯函数，把 `keybinds.ts` 的数据模型接到"用户点了一个槽位、
// 按了一个新键"这个交互序列上。UI 组件（`KeybindsPanel.svelte`）只负责 DOM 事件与弹窗展示，
// 真正"这次输入该怎么处理"的判断都在这里，方便脱离 DOM 单独测试。

import { chordEquals, findConflict, validateBinding, type BindValidation, type Conflict, type KeyChord, type PhysicalKey, type Slot } from './keybinds.ts'
import { t } from '../i18n/index.ts'
import { ActionStrings } from '../i18n/strings/actions.ts'

/**
 * 捕获一次组合键：从"第一个键按下"到"任意一个键释放"之间，记录**曾经同时按住过的最大物理键
 * 集合**作为最终 chord。这一套状态机同时覆盖两种情况，不需要为"纯修饰键"单独开分支：
 *   - 单独按 Control 再松开（modifier-only chord，比如官方 `holdForHud` 默认就是纯 Control）；
 *   - 按住 Control 不放、再按下 F4（多键 chord，比如 `toggleMute` 默认 Ctrl+F4）。
 * 纯状态机、不碰 DOM，鼠标点击（`pointerdown`/`pointerup`）与键盘按键可以路由进同一个实例——
 * "按下"与"释放"对两者是同一个概念。滚轮没有按下/释放语义，调用方对滚轮应该同一帧内
 * 连续调用 `press()` 紧接 `release()`，等价于"瞬间点击"。
 */
export class ChordCapture {
  private readonly peak = new Set<PhysicalKey>()
  private started = false

  press(key: PhysicalKey): void {
    this.started = true
    this.peak.add(key)
  }

  /** 第一次释放即宣告本次捕获完成，返回捕获到的 chord（顺序不保证，`chordEquals` 本就顺序无关）。
   *  调用方应在收到非 `null` 返回值后结束捕获会话；在"完全没按过任何键就直接释放"这个不应该
   *  发生的边界情况下返回 `null`，避免捕获出一个空 chord。 */
  release(): KeyChord | null {
    if (!this.started || this.peak.size === 0) return null
    const finished: KeyChord = { keys: [...this.peak] }
    this.started = false
    this.peak.clear()
    return finished
  }

  reset(): void {
    this.started = false
    this.peak.clear()
  }
}

/** 可读键名表：官方 `ReadableKeyCombinationProvider.GetReadableString`（osu-framework `Input/ReadableKeyCombinationProvider.cs`，`pinned-framework-2026.629.0`）
 *  里的名字，键是本仓 `PhysicalKey`（`KeyboardEvent.code` 归一化后的小写名，`inputEvents.ts`）。表里没有的键（字母、数字、F 键、其余）走 `readableKeyName` 的兜底。
 *  方向键官方走基础库的 `InputKey.ToString()`，读出来是 `Left` / `Right` / `Up` / `Down`；`equal` 在官方是 `Plus`，`minus` 是 `Minus`。 */
const READABLE_KEY_NAMES: Readonly<Record<string, string>> = {
  control: 'Ctrl',
  shift: 'Shift',
  alt: 'Alt',
  super: 'Win',
  escape: 'Esc',
  backspace: 'Backsp',
  insert: 'Ins',
  delete: 'Del',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  capslock: 'Caps',
  numpadenter: 'NumpadEnter',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  backquote: '~',
  minus: 'Minus',
  equal: 'Plus',
  bracketleft: '[',
  bracketright: ']',
  semicolon: ';',
  quote: '"',
  comma: ',',
  period: '.',
  slash: '/',
  backslash: '\\',
  mediatrackprevious: 'Media Previous',
  mediatracknext: 'Media Next',
  mediaplaypause: 'Media Play',
  mouseleft: 'M1',
  mousemiddle: 'M3',
  mouseright: 'M2',
  mouseback: 'M4',
  mouseforward: 'M5',
  wheelup: 'Wheel Up',
  wheeldown: 'Wheel Down',
  wheelleft: 'Wheel Left',
  wheelright: 'Wheel Right',
}

/** 一个物理键的可读名：表里有就用表，没有就首字母大写（`a` → `A`、`f4` → `F4`、`space` → `Space`）。 */
export function readableKeyName(key: string): string {
  return READABLE_KEY_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1)
}

/** 官方用 '-' 把一个组合里的键连起来（`ReadableKeyCombinationProvider.cs:36`）。 */
export function formatSlot(slot: Slot): string {
  if (!slot) return t(ActionStrings.noKeyBinding)
  return slot.keys.map(readableKeyName).join('-')
}

export type ApplyOutcome =
  | { readonly kind: 'invalid'; readonly reason: NonNullable<BindValidation['reason']> }
  | { readonly kind: 'conflict'; readonly conflict: Conflict }
  | { readonly kind: 'applied' }
  | { readonly kind: 'unchanged' }

/**
 * 判断"把 `newChord` 绑给 `bindings` 里 `(actionId, slotIndex)` 这一格"应该发生什么，但**不**
 * 直接改写任何状态——调用方（UI 组件）根据返回值决定：`invalid` 就地报错；`conflict` 弹确认弹窗，
 * 用户选择后调用方自己决定是否连带清空冲突方；`applied`/`unchanged` 由调用方真正写入 `setSetting`。
 */
export function evaluateBinding(
  scopeKind: 'ruleset' | 'global',
  bindings: ReadonlyMap<string, readonly Slot[]>,
  actionId: string,
  slotIndex: number,
  newChord: KeyChord,
): ApplyOutcome {
  const currentSlot = bindings.get(actionId)?.[slotIndex] ?? null
  if (currentSlot && chordEquals(currentSlot, newChord)) return { kind: 'unchanged' }

  const validation = validateBinding(scopeKind, newChord)
  if (!validation.ok) return { kind: 'invalid', reason: validation.reason! }

  const conflict = findConflict(bindings, newChord, actionId, slotIndex)
  if (conflict) return { kind: 'conflict', conflict }

  return { kind: 'applied' }
}

/** 把 `bindings`（`action -> slots`）里某一格替换成新值，返回一份新的 `action -> slots` 浅拷贝——
 *  用于生成写回差量存储前的"这个作用域改键后的全表"，再由调用方抽出真正变化的动作写进
 *  `RulesetKeyBindingOverrides`/`GlobalShortcutOverrides`（差量只记录"整条动作的当前槽位数组"，
 *  见 `keybinds.ts` 头注释）。 */
export function withSlotReplaced(
  bindings: ReadonlyMap<string, readonly Slot[]>,
  actionId: string,
  slotIndex: number,
  value: Slot,
): Map<string, Slot[]> {
  const out = new Map<string, Slot[]>()
  for (const [action, slots] of bindings) {
    if (action === actionId) {
      const next = [...slots]
      next[slotIndex] = value
      out.set(action, next)
    } else {
      out.set(action, [...slots])
    }
  }
  return out
}

/** 清空 `bindings` 里某个动作在某个槽位的绑定（冲突弹窗"应用新绑定"分支：原冲突方这一格清空）。 */
export function withSlotCleared(bindings: ReadonlyMap<string, readonly Slot[]>, actionId: string, slotIndex: number): Map<string, Slot[]> {
  return withSlotReplaced(bindings, actionId, slotIndex, null)
}

/** 录入期间指针按下落在哪（32c 第二阶段，D302）：`slot` 是正在录入的那一格，`control` 是录入行上的「取消 / 清除」，`elsewhere` 是其余一切。 */
export type CapturePointerTarget = 'slot' | 'control' | 'elsewhere'

/**
 * 录入期间的指针怎么办（D302）。`record`：这一格的鼠标键录成绑定；`pass`：交给按钮自己的点击；`blur`：失焦，结束录入、什么都不录。
 * 官方 `KeyBindingRow.OnMouseDown`（`KeyBindingRow.cs:301-323`）只在 `bindTarget.IsHovered` 时录鼠标键；
 * 点到别处焦点离开了这一行，`OnFocusLost`（`:542-545`）调 `finalise(false)`，即取消。
 */
export function capturePointerEffect(target: CapturePointerTarget): 'record' | 'pass' | 'blur' {
  if (target === 'slot') return 'record'
  if (target === 'control') return 'pass'
  return 'blur'
}
