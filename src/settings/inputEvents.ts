// 32 号票：DOM 事件 → `PhysicalKey`（`keybinds.ts` 定义的归一化物理键标识）的唯一换算点。
//
// 现状（本票落地前）：`src/engine/InputCapture.ts`、`src/modes/taiko/TaikoPlayfieldRenderer.ts`、
// `src/modes/catch/input.ts` 各自手写一套 `e.key.toLowerCase()` 归一化，且都用的是
// `KeyboardEvent.key`（受键盘布局与 Shift 状态影响的"字符"）而不是 `KeyboardEvent.code`（物理按键
// 位置，与布局无关）。官方 `InputKey` 的语义是物理键，所以这里统一改用 `code`——两个不同键盘布局
// 按下同一个物理位置应该产生同一个 `PhysicalKey`。三处的接线替换点见本票最终报告，本文件不改动
// 那三个文件（`InputCapture.ts`/`TaikoPlayfieldRenderer.ts` 分属其它票的文件所有权；
// `catch/input.ts` 虽然内容上属于 catch 模式，但文件本身也不在本票所有权范围）。
//
// 修饰键（Ctrl/Alt/Shift）不区分左右——`keybinds.ts` 的默认表本来就只用 `control`/`alt`/`shift`
// 这三个不分侧的名字（例如 `chord('control', 'alt', 'r')`），与官方 `InputKey.Control` 同样不分
// 左右 Ctrl 键的语义一致。

import type { PhysicalKey } from './keybinds.ts'

const CODE_TO_PHYSICAL: Readonly<Record<string, PhysicalKey>> = {
  Semicolon: 'semicolon',
  Backquote: 'backquote',
  Comma: 'comma',
  Period: 'period',
  Equal: 'equal',
  Minus: 'minus',
  Space: 'space',
  Enter: 'enter',
  NumpadEnter: 'numpadenter',
  Escape: 'escape',
  Tab: 'tab',
  Backspace: 'backspace',
  ArrowUp: 'arrowup',
  ArrowDown: 'arrowdown',
  ArrowLeft: 'arrowleft',
  ArrowRight: 'arrowright',
  ControlLeft: 'control',
  ControlRight: 'control',
  AltLeft: 'alt',
  AltRight: 'alt',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  Home: 'home',
  MediaTrackPrevious: 'mediatrackprevious',
  MediaTrackNext: 'mediatracknext',
  MediaPlayPause: 'mediaplaypause',
}

const LETTER_CODE = /^Key([A-Z])$/
const DIGIT_CODE = /^Digit([0-9])$/
const FUNCTION_CODE = /^F([0-9]{1,2})$/

function letterDigitOrFunctionKey(code: string): PhysicalKey | null {
  const letter = LETTER_CODE.exec(code)
  if (letter) return letter[1].toLowerCase()
  const digit = DIGIT_CODE.exec(code)
  if (digit) return digit[1]
  const fn = FUNCTION_CODE.exec(code)
  if (fn) return `f${fn[1]}`
  return null
}

/**
 * 键盘事件 → 物理键。识别不了的 `code`（本仓默认表与全局快捷键表用不到的键，比如小键盘数字）
 * 返回 `null`，调用方应当据此判断"这次按键不对应任何已知物理键"而直接忽略。
 * `e.repeat` 由调用方自己过滤——各处已有这个判断（"系统按键重复不是玩家的新一次输入"），
 * 不在这个纯换算函数里重复内置副作用式的状态。
 */
export function physicalKeyFromKeyboardEvent(e: { code: string }): PhysicalKey | null {
  return CODE_TO_PHYSICAL[e.code] ?? letterDigitOrFunctionKey(e.code)
}

const BUTTON_TO_PHYSICAL: Readonly<Record<number, PhysicalKey>> = {
  0: 'mouseleft',
  1: 'mousemiddle',
  2: 'mouseright',
  3: 'mouseback',
  4: 'mouseforward',
}

/** 鼠标按键事件 → 物理键。传 `MouseEvent.button`（按下/释放时的 0-based 按钮索引，
 *  不是 `buttons` 位掩码）。"主鼠标键"（左右键）与"侧键"（`mouseback`/`mouseforward`）的区分
 *  见 `keybinds.ts` 头注释 `MAIN_MOUSE_BUTTONS` 的出处。 */
export function physicalKeyFromMouseButton(button: number): PhysicalKey | null {
  return BUTTON_TO_PHYSICAL[button] ?? null
}

/**
 * 滚轮事件 → 物理键（四方向之一）。触控板的对角滚动会同时产生非零 `deltaX`/`deltaY`——
 * 官方 `banned_keys` 把四个方向都禁在游玩动作里，这里只需要给出"当前这一次滚动主要是哪个方向"，
 * 竖直分量优先（多数鼠标滚轮只有竖直，触控板对角滚动时"哪个方向优先"本身没有官方定义可对齐，
 * 竖直优先是本仓选择，不是照抄的官方常量）。
 */
export function physicalKeyFromWheelEvent(e: { deltaX: number; deltaY: number }): PhysicalKey | null {
  if (e.deltaY < 0) return 'wheelup'
  if (e.deltaY > 0) return 'wheeldown'
  if (e.deltaX < 0) return 'wheelleft'
  if (e.deltaX > 0) return 'wheelright'
  return null
}
