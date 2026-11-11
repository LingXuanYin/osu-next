// D181（43l）：「焦点在输入控件里时，全局快捷键要不要让路」的唯一判断。
//
// 此前 `App.svelte` 的 `handleGlobalKeydown`、选歌页的几处热键处理器、主菜单各写一份「目标是 INPUT / TEXTAREA / SELECT 就整体返回」。
// 选歌页搜索框常驻焦点（D104，43l）以后，整体守卫会让选歌页上的全局动作（Ctrl+T 等）全部失效。官方没有这个问题：
// 文本框只截下**它自己处理的键**，其余键交给全局动作。
//
// 官方依据（游戏仓 `pinned-b11b274d`，框架仓 `pinned-framework-2026.629.0`）：
//   · 焦点持有者最先收到键盘事件，没处理的键才往后传：框架 `InputManager.cs:616-625`。
//   · 文本框处理的键有三类（框架 `TextBox.cs`）：
//     ① 会产生文字的键：`:1245` `return base.OnKeyDown(e) || textInputBlocking`，凡是本帧产生过文字的键，
//        在所有键松开之前都被挡住（`:1171-1190`、`:1523-1543`）；
//     ② 输入法组合中的一切键：`:1210-1211`；
//     ③ `PlatformAction` 编辑动作：`OnPressed(KeyBindingPressEvent<PlatformAction>)`（`:263-426`）逐个 `case`，
//        按键组合来自 `GameHost.cs:1454-1502` 的 `PlatformKeyBindings`（修饰键必须一致才算匹配，`PlatformActionContainer`）。
//   · Ctrl+T 的平台绑定是 `PlatformAction.TabNew`（`GameHost.cs:1487`），`TextBox` 不处理，所以它照常落到
//     `GlobalAction.ToggleToolbar`；Undo / Redo / Save / 缩放等同理：文本框不处理，不算「文本框吃掉」。
//   · 不同文本框各有例外，用 `TextBoxProfile` 表示：
//     - `search`（游戏仓 `SearchTextBox.cs:21-35`）：Home / End（`MoveBackwardLine` / `MoveForwardLine`）与 Delete（`DeleteForwardChar`）返回 false；
//       Enter 在 `AllowCommit=false` 时只终结输入法（`:51-64`，组合中已按 ② 吃掉）；Esc 不吃（`FocusedTextBox.cs:73-74`）。
//     - `songSelectSearch`（`FilterControl.cs:390,400-411`）：在 `search` 之上，`HandleLeftRightArrows=false`（Left / Right 的 `MoveChar` 不吃），
//       Shift+Left / Shift+Right（`SelectBackwardChar` / `SelectForwardChar`）与 Shift+Delete（Cut）也让位，分别给分组导航与删除谱面集。
//     - `generic`：普通 `TextBox`，编辑动作全吃，Enter（`:1222-1231`，Alt+Enter 除外）与 Esc（`:1215-1220`）也吃。
//
// DOM 与官方不同的地方：
//   · 浏览器自己做文字编辑，这里的「吃」只用来决定**页面上的全局热键该不该让路**，不替代原生行为，调用方也不该因此 `preventDefault`。
//   · macOS 官方宿主换了一张绑定表（Cmd 代替 Ctrl 等）；这里把 Ctrl 与 Meta 都当主修饰键，二者同按不算。
//   · `<select>`、滑块、复选框、文件框这些原生部件官方里没有对应物：它们原生吃掉的键（字母预选、方向键、空格、回车……）
//     这里按「无 Ctrl / Alt / Meta 的键一律让路」处理，带这些修饰键的组合键放行。改动前对这些控件是整体守卫，无修饰键时一致。
//     例外：F1–F12（含 Shift）。原生下拉、复选框从不消费功能键，所以放行（43m，leader 裁定 2026-10-18 第 5 条）：
//     选歌页的 F1 / F2 / Shift+F2 / F3 是屏幕级热键，焦点停在排序下拉框上也要生效（`tests/43h-songselect-random.spec.ts` 的 `sort-select` 聚焦时 Shift+F2）。

export type KeyTargetKind = 'text' | 'widget' | 'other'

/** 只要求这几个字段，`HTMLElement` 与测试里的普通对象都满足。 */
export interface KeyTargetLike {
  readonly tagName?: string
  readonly type?: string
  readonly isContentEditable?: boolean
  readonly dataset?: { readonly [key: string]: string | undefined }
}

export interface TextKeyEventLike {
  readonly key: string
  readonly code: string
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
  readonly isComposing?: boolean
  readonly keyCode?: number
  /** `event.getModifierState('AltGraph')`：Windows 上 AltGr 同时报 Ctrl + Alt，但它产生的是文字。 */
  readonly altGraph?: boolean
}

export type TextBoxProfile = 'generic' | 'search' | 'songSelectSearch'

/** 在元素上写 `data-text-box-profile="songSelectSearch"` 等，让无关的调用方（`App.svelte`）也能按该文本框的官方例外判断。 */
export const TEXT_BOX_PROFILE_ATTRIBUTE = 'textBoxProfile'

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number'])

/** 目标元素属于哪一类输入控件：文本框 / 原生部件（下拉、滑块、复选框……）/ 其他（按钮、body、普通元素）。 */
export function classifyKeyTarget(target: KeyTargetLike | null | undefined): KeyTargetKind {
  if (!target) return 'other'
  if (target.isContentEditable === true) return 'text'
  const tag = (target.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA') return 'text'
  if (tag === 'SELECT') return 'widget'
  // 46i：共用下拉（`src/shell/Dropdown.svelte`）的触发器是 `<button role="combobox">`，方向键、字母由它自己处理，等同原生下拉。
  if (target.dataset?.keyWidget !== undefined) return 'widget'
  if (tag === 'INPUT') {
    const type = (target.type ?? 'text').toLowerCase()
    return TEXT_INPUT_TYPES.has(type) ? 'text' : 'widget'
  }
  return 'other'
}

export function textBoxProfileOf(target: KeyTargetLike | null | undefined): TextBoxProfile {
  const declared = target?.dataset?.[TEXT_BOX_PROFILE_ATTRIBUTE]
  return declared === 'search' || declared === 'songSelectSearch' ? declared : 'generic'
}

type EditAction =
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'moveCharBack'
  | 'moveCharForward'
  | 'deleteCharBack'
  | 'deleteCharForward'
  | 'selectCharBack'
  | 'selectCharForward'
  | 'moveWordBack'
  | 'moveWordForward'
  | 'deleteWordBack'
  | 'deleteWordForward'
  | 'selectWordBack'
  | 'selectWordForward'
  | 'moveLineStart'
  | 'moveLineEnd'
  | 'selectLineStart'
  | 'selectLineEnd'

interface EditChord {
  readonly action: EditAction
  /** `KeyboardEvent.key` 的小写形式。 */
  readonly key: string
  /** 字母键额外按 `KeyboardEvent.code` 认（非拉丁布局下 `key` 不是那个字母）。 */
  readonly code?: string
  /** 主修饰键（Ctrl，Mac 上是 Cmd）。 */
  readonly primary: boolean
  readonly shift: boolean
}

/**
 * `TextBox.OnPressed` 实际处理的那些动作的按键组合，逐行对应 `GameHost.cs:1454-1502`（行号写在每行末尾）。
 * `DeleteBackwardLine` / `DeleteForwardLine` 在默认绑定里没有键，所以没有对应按键；
 * `MoveToListStart/End`、`Delete`、`Undo` 等 `TextBox` 不处理，不在这里。
 */
const EDIT_CHORDS: readonly EditChord[] = [
  { action: 'cut', key: 'x', code: 'KeyX', primary: true, shift: false }, // :1456
  { action: 'copy', key: 'c', code: 'KeyC', primary: true, shift: false }, // :1457
  { action: 'paste', key: 'v', code: 'KeyV', primary: true, shift: false }, // :1458
  { action: 'cut', key: 'delete', primary: false, shift: true }, // :1459
  { action: 'copy', key: 'insert', primary: true, shift: false }, // :1460
  { action: 'paste', key: 'insert', primary: false, shift: true }, // :1461
  { action: 'selectAll', key: 'a', code: 'KeyA', primary: true, shift: false }, // :1462
  { action: 'moveCharBack', key: 'arrowleft', primary: false, shift: false }, // :1463
  { action: 'moveCharForward', key: 'arrowright', primary: false, shift: false }, // :1464
  { action: 'deleteCharBack', key: 'backspace', primary: false, shift: false }, // :1465
  { action: 'deleteCharForward', key: 'delete', primary: false, shift: false }, // :1466
  { action: 'selectCharBack', key: 'arrowleft', primary: false, shift: true }, // :1467
  { action: 'selectCharForward', key: 'arrowright', primary: false, shift: true }, // :1468
  { action: 'deleteCharBack', key: 'backspace', primary: false, shift: true }, // :1469
  { action: 'moveWordBack', key: 'arrowleft', primary: true, shift: false }, // :1470
  { action: 'moveWordForward', key: 'arrowright', primary: true, shift: false }, // :1471
  { action: 'deleteWordBack', key: 'backspace', primary: true, shift: false }, // :1472
  { action: 'deleteWordForward', key: 'delete', primary: true, shift: false }, // :1473
  { action: 'selectWordBack', key: 'arrowleft', primary: true, shift: true }, // :1474
  { action: 'selectWordForward', key: 'arrowright', primary: true, shift: true }, // :1475
  { action: 'moveLineStart', key: 'home', primary: false, shift: false }, // :1476
  { action: 'moveLineEnd', key: 'end', primary: false, shift: false }, // :1477
  { action: 'selectLineStart', key: 'home', primary: false, shift: true }, // :1478
  { action: 'selectLineEnd', key: 'end', primary: false, shift: true }, // :1479
]

/** `SearchTextBox.OnPressed`（`SearchTextBox.cs:21-35`）返回 false 的动作。 */
const SEARCH_PASSES: ReadonlySet<EditAction> = new Set<EditAction>(['moveLineStart', 'moveLineEnd', 'deleteCharForward'])
/** 选歌页搜索框再多让出的：`HandleLeftRightArrows=false`（`FilterControl.cs:390`）与 `:400-411`。 */
const SONG_SELECT_SEARCH_PASSES: ReadonlySet<EditAction> = new Set<EditAction>([
  ...SEARCH_PASSES,
  'moveCharBack',
  'moveCharForward',
  'selectCharBack',
  'selectCharForward',
])

function isComposing(event: TextKeyEventLike): boolean {
  return event.isComposing === true || event.keyCode === 229 || event.key === 'Process' || event.key === 'Dead'
}

/** 会产生文字的键：单个字符（含空格），且没有 Ctrl / Alt / Meta（AltGr 例外）。Shift 不影响。 */
function producesText(event: TextKeyEventLike): boolean {
  if (event.metaKey) return false
  if ((event.ctrlKey || event.altKey) && event.altGraph !== true) return false
  return [...event.key].length === 1
}

function matchedEditAction(event: TextKeyEventLike): EditAction | null {
  if (event.altKey || (event.ctrlKey && event.metaKey)) return null
  const primary = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  for (const chord of EDIT_CHORDS) {
    if (chord.primary !== primary || chord.shift !== event.shiftKey) continue
    if (chord.key === key || (chord.code !== undefined && chord.code === event.code)) return chord.action
  }
  return null
}

/**
 * 这个键会不会被一个有焦点的文本框自己处理掉（⇒ 全局动作不该再响应它）。
 * 不是「文本框里能不能打这个键」：Undo、Redo 这些键浏览器会原生处理，但官方 `TextBox` 不处理，所以这里返回 false。
 */
export function textBoxHandlesKey(event: TextKeyEventLike, profile: TextBoxProfile = 'generic'): boolean {
  if (isComposing(event)) return true
  if (producesText(event)) return true

  if (profile === 'generic') {
    if (event.code === 'Escape' || event.key === 'Escape') return true
    if (event.key === 'Enter') return !event.altKey
  }

  const action = matchedEditAction(event)
  if (action === null) return false
  if (profile === 'generic') return true
  const passes = profile === 'search' ? SEARCH_PASSES : SONG_SELECT_SEARCH_PASSES
  if (passes.has(action)) return false
  // 选歌页搜索框的 Shift+Delete（Cut）让位给删除谱面集（`FilterControl.cs:407`）。
  if (profile === 'songSelectSearch' && action === 'cut' && event.key.toLowerCase() === 'delete') return false
  return true
}

/**
 * 键盘事件的目标是 `target` 时，这个键是否已被它自己处理。
 * 文本框按它声明的 profile（默认 `generic`）判；原生部件处理无 Ctrl / Alt / Meta 的键（功能键 F1–F12 除外）；其他目标（body、按钮、行）什么都不处理。
 */
export function focusedControlHandlesKey(target: KeyTargetLike | null | undefined, event: TextKeyEventLike): boolean {
  const kind = classifyKeyTarget(target)
  if (kind === 'text') return textBoxHandlesKey(event, textBoxProfileOf(target))
  if (kind === 'widget') return !isFunctionKey(event) && !event.ctrlKey && !event.altKey && !event.metaKey
  return false
}

/** F1–F12（`KeyboardEvent.key` 是 `F1` … `F12`，Shift 不改变它）。原生部件不消费它们。 */
function isFunctionKey(event: TextKeyEventLike): boolean {
  return /^F(?:[1-9]|1[0-2])$/.test(event.key)
}

/** 把真实的 `KeyboardEvent` 变成上面几个函数吃的形状（补上 `getModifierState('AltGraph')`）。 */
export function textKeyEventOf(event: KeyboardEvent): TextKeyEventLike {
  return {
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    isComposing: event.isComposing,
    keyCode: event.keyCode,
    altGraph: typeof event.getModifierState === 'function' && event.getModifierState('AltGraph'),
  }
}
