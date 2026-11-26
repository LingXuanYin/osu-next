// 43l（DEBTS D104、D180）：选歌页搜索框「常驻焦点」的纯决策。DOM 的读取与 `focus()` 调用留在 `SongSelect.svelte`，
// 这里只放可以脱离浏览器测的判断，规则与官方出处集中写在这一处（脚本里只引用函数名）。
//
// 官方模型（`pinned-b11b274d` 游戏仓、`pinned-framework-2026.629.0` 框架仓）：
//   · 选歌页搜索框 `HoldFocus = true`（`Screens/Select/FilterControl.cs:132`），`RequestsFocus => HoldFocus`（`FocusedTextBox.cs:103`）：
//     框架每帧在 `FocusedDrawable == null` 时把焦点交给第一个 `RequestsFocus` 的 drawable（框架 `InputManager.cs:506-507,1085-1098`）。
//     所以点了不接受焦点的东西、关掉浮层之后，焦点下一帧就回到搜索框。键入因此「在选歌页任何地方」都进搜索框。
//   · 点击后焦点的归属：`MouseButtonEventManager.cs:150-174` + `InputManager.cs:1051-1083`；右键、中键不改焦点（`:1114-1126`）。
//   · 浮层打开时挡住搜索框：`OverlayContainer.BlockNonPositionalInput`（框架 `OverlayContainer.cs:32-42`）。
//   · 屏幕键盘遮窗口时不常驻焦点（`FocusedTextBox.cs:22,29-35` 的 `allowImmediateFocus`）⇒ 本仓对应粗指针设备。
//
// DOM 不同于官方的地方（设计 D-1…D-9 见 `.scratch/rebuild/lane-reports-2026-10-01/43l-evidence/phase1-design.md` §4）：
// DOM 没有「每帧仲裁」，只能在离散时机把焦点还回去（入口、一次鼠标点击落定、选择框 `change`、面板关闭），
// 其余情形（键盘把焦点停在按钮 / 下拉 / 行上）由「按下可打印键时把焦点挪进搜索框」兜住：同一次按键的字符随焦点落进去。

import { classifyKeyTarget, focusedControlHandlesKey, type KeyTargetKind, type KeyTargetLike, type TextKeyEventLike } from './textBoxKeys.ts'

/** 页脚面板（Mods / Options）是被谁打开的：键盘激活触发按钮，还是别的（鼠标 / 笔 / 热键 / 程序）。 */
export type OpenOrigin = 'keyboard' | 'other'

export interface ClickLike {
  readonly detail: number
  readonly pointerType?: string
}

/**
 * 一次 `click` 是不是「键盘激活了那个按钮」。依据是 43l P0 探针在 Chromium 里的实测：
 *   真鼠标 `detail=1, pointerType='mouse'`；键盘 Enter / Space `detail=0, pointerType=''`；
 *   程序 `el.click()` 也是 `detail=0, pointerType=''`，所以必须再要求「此刻按钮就是焦点元素」——键盘激活一定发生在焦点元素上，
 *   而程序调用通常不会先把焦点放过去。
 */
export function openOriginOfClick(click: ClickLike, buttonIsFocused: boolean): OpenOrigin {
  return click.detail === 0 && (click.pointerType ?? '') === '' && buttonIsFocused ? 'keyboard' : 'other'
}

/**
 * 页脚面板关闭之后焦点去哪（leader 裁定 2026-10-16 Q1）：只有面板是被键盘激活页脚按钮打开的，才还给那个按钮；
 * 其余一律是搜索框（官方：`FocusedOverlayContainer.cs:23-25` 隐藏时 `ChangeFocus(null)`，随后由框架交还搜索框）。关闭方式不参与判断。
 */
export function focusDestinationAfterClose(origin: OpenOrigin): 'opener' | 'search' {
  return origin === 'keyboard' ? 'opener' : 'search'
}

// ---- T4：键盘停放时，按下可打印键把焦点挪进搜索框 ----

export interface ForwardEventLike extends TextKeyEventLike {
  readonly defaultPrevented: boolean
}

export interface ForwardContext {
  /** 搜索框存在且可用（库非空、已加载）。 */
  readonly searchAvailable: boolean
  /** `(pointer: coarse)`：触屏设备上官方也不常驻焦点（`allowImmediateFocus`）。 */
  readonly coarsePointer: boolean
  /** 页脚面板、确认框、壳层浮层（设置页、点唱机）任一开着。 */
  readonly overlayOpen: boolean
  /** 键盘事件的目标：`document.body`，或选歌页根节点之内的元素。 */
  readonly targetInScope: boolean
  readonly targetIsSearch: boolean
  readonly targetKind: KeyTargetKind
}

/** 值得转发的键：单个可打印字符（含 AltGr 产生的），或 Backspace；Space 不转发（它是按钮、复选框、行的原生激活键）；任何 Ctrl / Meta / Alt 组合都不转发。 */
export function isForwardableKey(event: TextKeyEventLike): boolean {
  if (event.metaKey) return false
  if (event.key === 'Backspace') return !event.ctrlKey && !event.altKey
  if ((event.ctrlKey || event.altKey) && event.altGraph !== true) return false
  if (event.key === ' ') return false
  return [...event.key].length === 1
}

export function shouldForwardKey(event: ForwardEventLike, ctx: ForwardContext): boolean {
  if (!ctx.searchAvailable || ctx.coarsePointer || ctx.overlayOpen) return false
  if (event.defaultPrevented) return false
  // 输入法组合中的键属于输入法：不挪焦点（官方 `TextBox.cs:1210-1211`）。
  if (event.isComposing === true || event.keyCode === 229 || event.key === 'Process' || event.key === 'Dead') return false
  if (ctx.targetIsSearch || ctx.targetKind === 'text') return false
  if (!ctx.targetInScope) return false
  return isForwardableKey(event)
}

// ---- T2 / T3：一次鼠标点击（或鼠标选好下拉项）落定之后收回焦点 ----

export interface RestoreContext {
  readonly searchAvailable: boolean
  readonly coarsePointer: boolean
  readonly overlayOpen: boolean
  /** 来自鼠标或笔：`pointerType` 是 `mouse` / `pen`。键盘激活、程序调用、触屏都不收回。 */
  readonly pointerType: string
  readonly targetInScope: boolean
  readonly targetKind: KeyTargetKind
  /** 点的是 `<select>`：弹层开着，在 click 里挪焦点会把弹层关掉，留给 T3。复选框、滑块等其他原生部件照常收回（官方点它们同样丢焦点、搜索框收回）。 */
  readonly targetIsSelect: boolean
  /** `event.defaultPrevented`（落定时读）：点唱机打开时 `Toolbar` 吞掉的外部点击就是这样。 */
  readonly defaultPrevented: boolean
  /** 页面上有没有非折叠的文字选区：有就不抢，免得毁掉玩家刚拖出来的选区。 */
  readonly hasTextSelection: boolean
  /** 落定后焦点仍在 body、被点元素，或被点元素的祖先：说明没有被应用逻辑挪到别处（例如面板关闭后还给页脚按钮）。 */
  readonly focusIsBodyOrClicked: boolean
}

export function shouldRestoreAfterClick(ctx: RestoreContext): boolean {
  if (!ctx.searchAvailable || ctx.coarsePointer || ctx.overlayOpen) return false
  if (ctx.pointerType !== 'mouse' && ctx.pointerType !== 'pen') return false
  if (!ctx.targetInScope) return false
  // 点文本框是玩家自己选定焦点；点 `<select>` 由 T3 在 `change` 后处理。
  if (ctx.targetKind === 'text' || ctx.targetIsSelect) return false
  if (ctx.defaultPrevented || ctx.hasTextSelection) return false
  return ctx.focusIsBodyOrClicked
}

export interface SelectChangeContext {
  readonly searchAvailable: boolean
  readonly coarsePointer: boolean
  readonly overlayOpen: boolean
  /** 这个 `<select>` 是被鼠标 / 笔的 `pointerdown` 打开的，且之后没有任何 keydown。 */
  readonly openedByPointerWithoutKeys: boolean
  readonly changedTargetKind: KeyTargetKind
}

export function shouldRestoreAfterSelectChange(ctx: SelectChangeContext): boolean {
  if (!ctx.searchAvailable || ctx.coarsePointer || ctx.overlayOpen) return false
  return ctx.openedByPointerWithoutKeys && ctx.changedTargetKind === 'widget'
}

// ---- Delete（leader 裁定 2026-10-16 Q2） ----

export interface DeleteEventLike extends TextKeyEventLike {
  readonly repeat?: boolean
}

export interface CaretLike {
  readonly selectionStart: number | null
  readonly selectionEnd: number | null
  readonly value: string
}

/** 光标折叠且在文本末尾（空框也算）。 */
export function caretAtEnd(input: CaretLike): boolean {
  const { selectionStart, selectionEnd, value } = input
  return selectionStart !== null && selectionStart === selectionEnd && selectionEnd === value.length
}

/**
 * Delete 键要不要弹「删除整份谱面集」确认框。
 *   · Shift+Delete：官方 `SongSelect.cs:1061-1079`，从任何焦点触发；搜索框特意放行（`SearchTextBox.cs:67-74`、`FilterControl.cs:407`）。
 *     其他文本框里 Shift+Delete 是剪切（`GameHost.cs:1459`，`TextBox` 处理）⇒ 不弹。
 *   · 无修饰 Delete：本仓扩展（spec 故事 197），官方没有。非文本控件（按钮、行、body）上照旧弹；原生部件（下拉、复选框）上照旧不弹；
 *     搜索框里只在光标折叠且在末尾（含空框）时弹——这时原生 Delete 本来是空操作，不抢文字编辑；其他文本框永远是原生。
 *   · Ctrl / Alt / Meta、输入法组合中、按键重复：不弹（官方 `SongSelect.cs:1062` `if (e.Repeat) return false`）。
 */
export function shouldOpenDeleteDialog(event: DeleteEventLike, target: KeyTargetLike | null, caret: CaretLike | null): boolean {
  if (event.key !== 'Delete') return false
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat === true) return false
  if (event.isComposing === true || event.keyCode === 229) return false
  const kind = classifyKeyTarget(target)
  if (kind === 'other') return true
  if (kind === 'widget') return event.shiftKey
  // 文本框：它自己处理的键（其他文本框的 Delete / Shift+Delete）不弹。
  if (focusedControlHandlesKey(target, event)) return false
  if (event.shiftKey) return true
  return caret !== null && caretAtEnd(caret)
}

// ---- Mods 热键（leader 裁定 2026-10-16 第 7 条） ----

/**
 * mod 字母热键要不要响应。官方只在 Mods 浮层里有这些热键（`ModColumn.cs:346-351`，列在浮层树里），所以必须 `footerPanel === 'mods'`；
 * `:348-349`：按住 Ctrl / Alt / Super 或按键重复都不处理。焦点在文本框里（Mods 搜索框）时字母是文字，由 `focusedControlHandlesKey` 挡掉。
 */
export function shouldHandleModHotkey(event: DeleteEventLike, target: KeyTargetLike | null, modsPanelOpen: boolean): boolean {
  if (!modsPanelOpen) return false
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat === true) return false
  if (event.isComposing === true || event.keyCode === 229) return false
  return !focusedControlHandlesKey(target, event)
}

// ---- Mods 浮层打开时的焦点（D180） ----

/**
 * 官方 `ModSelectOverlay.cs:536`：`PopIn` 末尾 `setTextBoxFocus(textSearchStartsActive)`（默认 true，`OsuConfigManager.cs:57`）。
 * 搜索框常显（`:189-193`，43u），设置只管打开时聚不聚焦：为真时焦点进 `mod-panel-search`，否则放在关闭钮。
 */
export function modsOpenFocusTarget(textSearchStartsActive: boolean): 'search' | 'close' {
  return textSearchStartsActive ? 'search' : 'close'
}

/** 文本框 profile 的声明值，供模板里 `data-text-box-profile` 用（单一出处，免得字符串散落）。 */
export const SONG_SELECT_SEARCH_PROFILE = 'songSelectSearch'
export const MOD_SEARCH_PROFILE = 'search'
