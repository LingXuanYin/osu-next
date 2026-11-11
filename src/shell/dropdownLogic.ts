// 46i：共用下拉（`Dropdown.svelte`）的键盘导航、预选与菜单落点。纯函数，不碰 DOM；规则表与出处在
// `.scratch/rebuild/lane-reports-2026-10-01/46i-evidence/official-rules.md`。
//
// 官方两层（`osu-framework` @ `pinned-framework-2026.629.0`）：
//   · 闭合的头部：↑ ↓ Home End 直接改选（`DropdownHeader.cs:153-191` → `Dropdown.cs:287-315`，到头停住），只在鼠标悬停头部时处理（`:151`）；
//   · 展开后的菜单：↑ ↓ PageUp PageDown（`Dropdown.cs:700-737`）、Home End（`:747-760`）移动「预选项」，Enter 提交预选项（`DropdownSearchBar.cs:127-131`），
//     Esc 先清搜索词、再关闭（`Dropdown.cs:207-219`）；键入文字进搜索条、过滤列表，过滤完预选第一项、词清空则不预选（`:279-285`）。
// 网页的偏离（brief 写明，原因是读屏与键盘用户必须能用、不能比原生 `<select>` 退步）：
//   · 「悬停头部」换成「触发器持有焦点」；闭合时 Enter / 空格 / Alt+↓ 展开；
//   · 展开后词为空时空格也提交预选项（官方里空格是敲进搜索条的字符）；Tab 关闭且不提交；
//   · Home / End 在有搜索词时落在「可见项」的首 / 末（官方是整张列表的首 / 末项，可能是被过滤掉的那一项）。

export interface DropdownItem {
  readonly value: string
  readonly label: string
}

export interface DropdownKeyState {
  readonly open: boolean
  readonly items: readonly DropdownItem[]
  /** 当前值在 `items` 里的下标；当前值不在选项里（占位「请选择」）时为 null。 */
  readonly selected: number | null
  /** 展开后的预选项下标（键盘或悬停），没有为 null。 */
  readonly preselected: number | null
  /** 搜索词。 */
  readonly term: string
}

export interface DropdownKeyInput {
  readonly key: string
  readonly altKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
}

export type DropdownKeyResult =
  /** 不处理：事件原样放行。 */
  | { readonly kind: 'none' }
  /** 闭合时直接改选到这一项。 */
  | { readonly kind: 'select'; readonly index: number }
  | { readonly kind: 'open' }
  /** 关闭，不改值。 */
  | { readonly kind: 'close' }
  /** 关闭，不改值，且不拦下这个键（Tab：焦点照常移走）。 */
  | { readonly kind: 'close-pass' }
  /** 提交并关闭；`index` 为 null 表示没有可提交的项，只关闭。 */
  | { readonly kind: 'commit'; readonly index: number | null }
  | { readonly kind: 'preselect'; readonly index: number | null }
  | { readonly kind: 'term'; readonly term: string; readonly preselected: number | null }

/** 搜索词匹配可见项：子串、不分大小写（框架 `SearchContainer` 的默认连续匹配，`AllowNonContiguousMatching = false`）。 */
export function visibleIndices(items: readonly DropdownItem[], term: string): number[] {
  const needle = term.toLowerCase()
  const out: number[] = []
  items.forEach((item, index) => {
    if (needle === '' || item.label.toLowerCase().includes(needle)) out.push(index)
  })
  return out
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max)

/** `Dropdown.DropdownMenu.PreselectedItem`：可见项里先找预选的，没有再找选中的。 */
function currentOf(state: DropdownKeyState, visible: readonly number[]): number | null {
  if (state.preselected !== null && visible.includes(state.preselected)) return state.preselected
  if (state.selected !== null && visible.includes(state.selected)) return state.selected
  return null
}

export function dropdownKey(state: DropdownKeyState, input: DropdownKeyInput): DropdownKeyResult {
  if (input.ctrlKey || input.metaKey) return { kind: 'none' }
  const { key } = input
  if (!state.open) return closedKey(state, input)

  const visible = visibleIndices(state.items, state.term)
  const count = visible.length
  const current = currentOf(state, visible)
  const position = current === null ? -1 : visible.indexOf(current)
  const at = (position0: number): number | null => (count === 0 ? null : visible[clamp(position0, 0, count - 1)])

  if (!input.altKey) {
    switch (key) {
      case 'ArrowUp':
        return { kind: 'preselect', index: at(position - 1) }
      case 'ArrowDown':
        return { kind: 'preselect', index: at(position + 1) }
      case 'PageUp':
      case 'Home':
        return { kind: 'preselect', index: at(0) }
      case 'PageDown':
      case 'End':
        return { kind: 'preselect', index: at(count - 1) }
      case 'Enter':
        return { kind: 'commit', index: current }
      case 'Tab':
        return { kind: 'close-pass' }
      case 'Escape':
        return state.term !== '' ? termResult(state.items, '') : { kind: 'close' }
      case 'Backspace':
        return state.term === '' ? { kind: 'none' } : termResult(state.items, [...state.term].slice(0, -1).join(''))
      case ' ':
        return state.term === '' ? { kind: 'commit', index: current } : termResult(state.items, `${state.term} `)
    }
    if ([...key].length === 1) return termResult(state.items, state.term + key)
  }
  return { kind: 'none' }
}

function closedKey(state: DropdownKeyState, input: DropdownKeyInput): DropdownKeyResult {
  const { key } = input
  if (key === 'ArrowDown' && input.altKey) return { kind: 'open' }
  if (input.altKey) return { kind: 'none' }
  const last = state.items.length - 1
  const from = state.selected ?? -1
  switch (key) {
    case 'ArrowUp':
      return last < 0 ? { kind: 'none' } : { kind: 'select', index: clamp(from - 1, 0, last) }
    case 'ArrowDown':
      return last < 0 ? { kind: 'none' } : { kind: 'select', index: clamp(from + 1, 0, last) }
    case 'Home':
      return last < 0 ? { kind: 'none' } : { kind: 'select', index: 0 }
    case 'End':
      return last < 0 ? { kind: 'none' } : { kind: 'select', index: last }
    case 'Enter':
    case ' ':
      return { kind: 'open' }
  }
  return { kind: 'none' }
}

/** 词变了之后：有词就预选第一个匹配项，词空了就不预选（`Dropdown.filterCompleted`）。 */
function termResult(items: readonly DropdownItem[], term: string): DropdownKeyResult {
  const visible = visibleIndices(items, term)
  return { kind: 'term', term, preselected: term !== '' && visible.length > 0 ? visible[0] : null }
}

export interface DropdownPlacementInput {
  /** 触发器的视口坐标（`getBoundingClientRect()`）。 */
  readonly triggerTop: number
  readonly triggerBottom: number
  /** 触发器与菜单的间距（Osu 形态 4、斜切 5、Form 展开后 5）。 */
  readonly gap: number
  /** 菜单内容的自然高度（含边框、内边距）。 */
  readonly contentHeight: number
  /** 菜单最大高度（官方 `FormDropdown.MaxHeight` 默认 200；`OsuDropdown` 不限，传 Infinity）。 */
  readonly maxHeight: number
  readonly viewportHeight: number
  /** 菜单离视口边缘至少留这么多。 */
  readonly margin: number
}

export interface DropdownPlacement {
  readonly side: 'below' | 'above'
  /** 菜单上沿的视口 y。 */
  readonly top: number
  readonly height: number
}

/** 原生弹出层不会被视口截断：下方放得下就贴在触发器下面；放不下而上方放得下就翻上去；都放不下取宽的一侧并把高度封到可用高度（菜单内部滚动）。 */
export function placeDropdownMenu(input: DropdownPlacementInput): DropdownPlacement {
  const want = Math.min(input.contentHeight, input.maxHeight)
  const below = input.viewportHeight - input.margin - (input.triggerBottom + input.gap)
  const above = input.triggerTop - input.gap - input.margin
  if (want <= below) return { side: 'below', top: input.triggerBottom + input.gap, height: want }
  if (want <= above) return { side: 'above', top: input.triggerTop - input.gap - want, height: want }
  if (below >= above) return { side: 'below', top: input.triggerBottom + input.gap, height: Math.max(0, below) }
  const height = Math.max(0, above)
  return { side: 'above', top: input.triggerTop - input.gap - height, height }
}

/**
 * 菜单打开后收到滚动事件时，要不要收起：只有触发器相对菜单排版时的位置真的动了（超过半个像素）才收起。
 * 浏览器的 scroll 事件在下一帧才派发，点击前刚滚过的触发器（点远处的控件，浏览器先滚进视野再发鼠标事件）会让刚打开的菜单收到一个迟到的 scroll，
 * 那时菜单没有和触发器脱节，不该关。`anchor` 为 null 表示还没排过版。
 */
export function triggerMoved(anchor: { readonly top: number; readonly left: number } | null, now: { readonly top: number; readonly left: number }): boolean {
  if (anchor === null) return false
  return Math.abs(now.top - anchor.top) > 0.5 || Math.abs(now.left - anchor.left) > 0.5
}

export type DropdownVariant = 'osu' | 'sheared' | 'form'

/**
 * 给 44 号票（界面音效）的出口：官方 `OsuDropdown` 的样本挂在这几个时刻——菜单打开 / 关闭（`OsuDropdown.cs:83-84`、`:95`、`:103`，关闭只在打开过之后才响），
 * 条目悬停（`HoverSounds`，`:244`），头部悬停与点击（`HoverClickSounds`，`:404`；斜切头部同，`ShearedDropdown.cs:194`）。
 * 组件在这些时刻调 `onevent`；音效的样本与播放归 44，本票不播。`select` 是值真的变了的那一次（官方没有这个样本，给将来用）。
 */
export type DropdownEvent =
  | { readonly type: 'open' }
  | { readonly type: 'close' }
  | { readonly type: 'header-hover' }
  | { readonly type: 'header-click' }
  | { readonly type: 'item-hover'; readonly value: string }
  | { readonly type: 'select'; readonly value: string }

/**
 * 值真的变了时，触发器上冒出的 `dropdowncommit`（`CustomEvent`）的 `detail`；选歌页据 `source` 判断是不是鼠标选的（收回搜索框焦点，43l 的 T3）。
 * `source`：点选项 = 'pointer'；展开着时按键提交（Enter / 空格）= 菜单是怎么打开的（鼠标点开 = 'pointer'，键盘展开 = 'keyboard'，
 * 沿用原生 `<select>` 时代的契约：鼠标点开、弹层里用方向键 + Enter 选定仍算鼠标操作）；闭合触发器上 ↑ ↓ Home End 直接改选 = 'keyboard'。
 */
export interface DropdownCommitDetail {
  readonly source: 'pointer' | 'keyboard'
  readonly value: string
}

export const DROPDOWN_COMMIT_EVENT = 'dropdowncommit'
