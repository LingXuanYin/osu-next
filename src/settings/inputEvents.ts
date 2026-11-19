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
  // 官方键位表可绑定 End：`InputKey.End`；改键界面的按键捕获靠这张表。
  End: 'end',
  MediaTrackPrevious: 'mediatrackprevious',
  MediaTrackNext: 'mediatracknext',
  MediaPlayPause: 'mediaplaypause',
  // 25c 号票第 6 条：双舞台 mania 舞台 0 的最后一列（16K/17K/18K）绑在这个物理键上
  // （`DualStageVariantGenerator.cs` `stage1RightKeys` 含 `InputKey.BracketLeft`，`keybinds.ts`
  // 头注释同一处 `git show` 出处），此前这张表没登记，导致这一列在键盘上永远按不到——
  // 由本票新增的键位可达性结构测试（见 `inputEvents.test.mts`）发现。
  BracketLeft: 'bracketleft',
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

// ---------------------------------------------------------------------------------------------
// 25c 号票第 1 条：`PointerEvent.buttons` 位掩码 ↔ `PointerEvent.button` 索引——两套编号刻意不同
// （W3C Pointer Events，只读核对。`https://www.w3.org/TR/pointerevents/` 现在指向 **Level 4 工作草案**，
// 下文的 §3.1.1.1–§3.1.1.3 是该版章节号；同样的条文在 **Level 2 Recommendation**
// （`https://www.w3.org/TR/pointerevents2/`）里是 §5.1.1.1–§5.1.1.3。此前一版把 Level 4 的章节号挂在
// Level 2 名下，25c 核实方指出后改正）：
//   §3.1.1.3 "The buttons property"：primary(左)=1、secondary(右)=2、auxiliary(中)=4、
//   X1(back)=8、X2(forward)=16——是"当前仍按住的全部按键"位掩码，可以同时有多位为 1。
//   §3.1.1.2 "The button property"：primary=0、auxiliary=1、secondary=2、X1=3、X2=4——是
//   "这一次事件里发生变化的那一个按键"的索引，`button`=1(中键)与 `buttons` 位 4 对应、
//   `button`=2(右键)与 `buttons` 位 2 对应——索引 1/2 与位 2/4 是交叉的，不能凭直觉假定顺序一致。
//   本文件不需要"索引→位"的换算：`InputCapture.ts` 的 `PointerButtonsTracker` 全程只读 `buttons`
//   位掩码本身（`pointerdown`/`pointermove`/`pointerup` 都携带），不需要 `button` 索引参与。
// §3.1.1.1 "Chorded button interactions"：同一指针上第二个按键的按下/松开不会触发重叠的
// `pointerdown`/`pointerup`（"Pointer Events do not fire overlapping pointerdown and pointerup
// events for chorded button presses"），而是通过 `pointermove` 表达（"chorded button presses can
// be detected by inspecting changes to the button and buttons properties"）——`pointerdown` 只在
// 从零个按键过渡到至少一个时触发，`pointerup` 只在从至少一个过渡到零个时触发。`InputCapture.ts`
// 的 `PointerButtonsTracker` 正是靠对比连续事件的 `buttons` 位掩码（而不是信任单次 `button`/
// 松开-按下配对）来发现这类"和弦"按键变化。
// ---------------------------------------------------------------------------------------------

const BUTTONS_BIT_TO_PHYSICAL: Readonly<Record<number, PhysicalKey>> = {
  1: 'mouseleft',
  2: 'mouseright',
  4: 'mousemiddle',
  8: 'mouseback',
  16: 'mouseforward',
}
const ALL_BUTTONS_BITS: readonly number[] = [1, 2, 4, 8, 16]

/** `buttons` 位掩码 → 这一刻按住的全部物理键（按位从低到高排序，保证多位同时置位时的确定性）。 */
export function physicalKeysFromButtonsBitmask(mask: number): PhysicalKey[] {
  const out: PhysicalKey[] = []
  for (const bit of ALL_BUTTONS_BITS) if ((mask & bit) !== 0) out.push(BUTTONS_BIT_TO_PHYSICAL[bit]!)
  return out
}

/** `button`（W3C §3.1.1.2 索引：primary=0/auxiliary=1/secondary=2/X1=3/X2=4）→ `buttons`
 *  （W3C §3.1.1.3 位掩码）的**逆映射**（索引 1/2 与位 4/2 交叉，不能假设顺序一致，见本文件上方
 *  §3.1.1.2/§3.1.1.3 引注）。
 *
 *  **只用于 `pointerdown` 事件的一个防御性兜底**：真实浏览器派发的 `pointerdown` 里 `buttons`
 *  永远不可能是 0（这次事件的定义就是"从零个按键过渡到至少一个"，W3C §3.1.1.1）——但全站测试套件
 *  历史上大量用 `new PointerEvent('pointerdown', { button: 0, ... })` 这种只填 `button` 不填
 *  `buttons` 的写法合成事件（`tests/gameplay-osu-tracer.spec.ts` 等至少 5 个文件，`button`
 *  的构造函数默认值是 0，不是"和 `button` 保持一致"），`buttons` 因此在这些合成事件上恒为 0。
 *  `PointerButtonsTracker` 完全按 `buttons` 位掩码判按下/松开（25c 号票第 1 条），若不做这个兜底，
 *  这些历史用例会在切换到位掩码追踪后回归失效——见 `InputCapture.ts`/`modes/catch/input.ts`/
 *  `TaikoPlayfieldRenderer.attachInput` 的 `onPointerDown`。 */
export function buttonIndexToButtonsBit(button: number): number {
  const key = BUTTON_TO_PHYSICAL[button]
  if (key === undefined) return 0
  for (const [bit, physical] of Object.entries(BUTTONS_BIT_TO_PHYSICAL)) if (physical === key) return Number(bit)
  return 0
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
