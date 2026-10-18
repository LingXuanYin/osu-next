// 43m（43m-a 第一段）：选歌页键盘遍历的纯函数。不碰 DOM、不读时间、不做滚动——结果交给 `SongSelect.svelte`，
// 居中统一走 43g 的 `requestScrollToSelection`（官方每个操作的居中都是动画，见 `Carousel.cs:965-973`）。
//
// 官方出处（`pinned-b11b274d`，目录省略 `osu.Game/`；行号逐条亲验）：
//   · `Graphics/Carousel/Carousel.cs:602-637`  `traverseKeyboardSelection`：↑/↓ 在**全部项**里取模找下一个可见项。
//     `Index == null` 时 ↓ 从列表末尾起、↑ 从开头起（`:608-613`）；落到难度面板且「不同项、且要激活」时 `Activate`（`:626-627`），
//     否则只 `setKeyboardSelection`（`:629-632`）——同一个项也会被重新设一次（`Index` 存在、只剩自己一个可见项时同样重新居中）。
//   · `Graphics/Carousel/Carousel.cs:643-690`  `traverseKeyboardPage`：页大小 `max(1, Scroll.Panels.Count / 2)`（`:652`，不激活）。
//   · `Graphics/Carousel/Carousel.cs:696-711`  `traverseKeyboardEdge`：首/末可见项（不激活）。
//   · `Graphics/Carousel/Carousel.cs:727-740`  `traverseSetSelection`：键盘选中项 ≠ 选中项时先 `Activate` 键盘选中项再返回；否则走 `traverseSelection`。
//   · `Graphics/Carousel/Carousel.cs:719`      `traverseGroupSelection`。
//   · `Graphics/Carousel/Carousel.cs:742-784`  `traverseSelection`：**不过滤可见性**，遇到 `!IsExpanded && 谓词` 就 `Activate`。
//   · `Graphics/Carousel/Carousel.cs:514-541`  `ToggleCurrentGroup`。
//   · `Graphics/Carousel/Carousel.cs:591-600`  `activateSelection`：没有键盘选中项时返回 false ⇒ `SongSelect.cs:1038-1045` 用全局选中开局。
//   · `Screens/Select/BeatmapCarousel.cs:306-307` `ShouldActivateOnKeyboardSelection` = 集合成组 && 目标是 `GroupedBeatmap`。
//   · `Screens/Select/BeatmapCarousel.cs:567-584` 集合 / 分组的谓词（`:569-583` 集合；`:567` 分组）。
//   · `Graphics/Carousel/Carousel.cs:1052-1082`  显示范围（页大小的 `N` 的来源），`:1082` 先剔掉不可见项。
//   · `Graphics/Carousel/Carousel.cs:436-457`  各项的 Y：不可见项高 0、与上一项之间不加间距（`spacing = 0`），位置取当时的累计值。
//   · `Screens/Select/BeatmapCarousel.cs:98`   `DistanceOffscreenToPreload = 100`。
//
// 本仓的对应关系：
//   · 「全部项」= `CarouselModel.items`（43o）；显示顺序、`diffIndexByKey` / `indexByKey` / `groupIndexByKey` 都由它给出。
//   · 「可见」= `visibleIndices(model, expansion)`（43o）；`IsExpanded` 由 `expansion` 派生（同一份状态，不另存）。
//   · 「选中项」= `SelectionState.diffKey`（本仓选中只能是难度）；「键盘选中」= `ScrollFocus | null`，`null` 表示跟着选中项
//     （43o 的约定：选中一变就清空，正是官方 `Carousel.cs:115-139` 的重置）。
//   · 页大小按 leader 裁定 2026-10-18 第 2 条：`Scroll.Panels.Count` 是窗口内**可见**项的个数（`:1082` 先剔不可见），
//     位置在全部项上按官方规则累加，可见项的高度取自 `songSelectLayout.ts` 的几何。
//     官方还把淡出中的面板算进 `Scroll.Panels`（`:1148-1164` 的 `expirePanel` 不立刻移除），那一份无法确定地复刻，登记为偏离。

import { scrollFocusIndex } from './songSelectCarousel.ts'
import type { CarouselItem, CarouselModel, Expansion, ScrollFocus, SelectionState } from './songSelectCarousel.ts'
import type { CarouselGeometry, CarouselLayout } from './songSelectLayout.ts'

export type TraversalDir = -1 | 1

/** 一次遍历操作。`dir` 的正负与官方一致：+1 向下 / 向后，−1 向上 / 向前。`pageSize` 由 `pageSizeOf` 算好传进来。 */
export type TraversalOp =
  | { readonly kind: 'keyboard'; readonly dir: TraversalDir }
  | { readonly kind: 'page'; readonly dir: TraversalDir; readonly pageSize: number }
  | { readonly kind: 'edge'; readonly dir: TraversalDir }
  | { readonly kind: 'set'; readonly dir: TraversalDir }
  | { readonly kind: 'group'; readonly dir: TraversalDir }
  | { readonly kind: 'toggleGroup' }
  | { readonly kind: 'select' }

/**
 * 进每帧合并槽的请求（`songSelectKeys.ts` 的 `routeOf`）：翻页的页大小要等**执行时**按当时的滚动位置算（官方在 `traverseKeyboardPage` 里读 `Scroll.Panels.Count`，
 * `Carousel.cs:652`），所以入槽时不带 `pageSize`。`select`、`toggleGroup` 官方同步执行，不进槽。
 */
export type QueuedTraversal = Exclude<TraversalOp, { kind: 'page' | 'toggleGroup' | 'select' }> | { readonly kind: 'page'; readonly dir: TraversalDir }

/** 槽里取出的请求 + 执行那一刻算出的页大小 ⇒ 可以交给 `traverse` 的操作。 */
export function bindPageSize(request: QueuedTraversal, pageSize: number): TraversalOp {
  return request.kind === 'page' ? { kind: 'page', dir: request.dir, pageSize } : request
}

/**
 * 一次遍历的结论。与 `songSelectCarousel.ts` 的 `Activation` 分工：这里是「键盘做了什么」，那里是「激活一个项意味着什么」。
 *   · `none`：官方那条路径什么都没做（也吞键）。
 *   · `focus`：只移动键盘光标（官方 `setKeyboardSelection`）。调用方写 `scrollFocus` 并请求居中——同一个项也照样重新居中。
 *   · `activate`：官方 `Activate`（`Carousel.cs:147-158`）——光标移到该项并执行它的激活（走 43o 的 `activateItem`）。
 *   · `startAmbient`：没有键盘选中项时的 `Select`（`SongSelect.cs:1038-1045`）：用全局选中开局。
 */
export type TraversalResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'focus'; readonly focus: ScrollFocus }
  | { readonly kind: 'activate'; readonly item: CarouselItem }
  | { readonly kind: 'startAmbient' }

const NONE: TraversalResult = { kind: 'none' }

/** 面板的键盘光标身份（官方 `currentKeyboardSelection.Model` 的三种模型）。 */
export function focusOfItem(item: CarouselItem): ScrollFocus {
  switch (item.kind) {
    case 'group':
      return { kind: 'group', groupKey: item.groupKey }
    case 'set':
      return { kind: 'set', setKey: item.key }
    case 'beatmap':
    case 'standalone':
      return { kind: 'diff', diffKey: item.diffKey }
  }
}

function isDiffItem(item: CarouselItem): item is Extract<CarouselItem, { kind: 'beatmap' | 'standalone' }> {
  return item.kind === 'beatmap' || item.kind === 'standalone'
}

/** 官方 `CarouselItem.IsExpanded`：只有分组标题与集合面板有展开状态，且都从本仓的 `expansion` 派生。 */
function isExpanded(item: CarouselItem, expansion: Expansion): boolean {
  switch (item.kind) {
    case 'group':
      return expansion.groupKey !== null && item.groupKey === expansion.groupKey
    case 'set':
      return expansion.setKey !== null && item.key === expansion.setKey
    default:
      return false
  }
}

/** `BeatmapCarousel.cs:569-583` `CheckValidForSetSelection`：集合面板恒真；难度面板只在**不成组**时为真；分组标题为假。 */
function validForSetSelection(item: CarouselItem, setsTogether: boolean): boolean {
  if (item.kind === 'set') return true
  if (item.kind === 'group') return false
  return !setsTogether
}

/** `BeatmapCarousel.cs:567` `CheckValidForGroupSelection`：只有分组标题为真。 */
function validForGroupSelection(item: CarouselItem): boolean {
  return item.kind === 'group'
}

/** 每个项是否可见。`visible` 升序（`visibleIndices` 的输出），这里换成 O(1) 查询。 */
function visibleFlagsOf(model: CarouselModel, visible: readonly number[]): Uint8Array {
  const flags = new Uint8Array(model.items.length)
  for (const index of visible) if (index >= 0 && index < flags.length) flags[index] = 1
  return flags
}

function firstVisibleIndex(flags: Uint8Array): number {
  for (let i = 0; i < flags.length; i++) if (flags[i] === 1) return i
  return -1
}

function lastVisibleIndex(flags: Uint8Array): number {
  for (let i = flags.length - 1; i >= 0; i--) if (flags[i] === 1) return i
  return -1
}

/** 官方 `Carousel.cs:602-637`。 */
function traverseKeyboard(model: CarouselModel, flags: Uint8Array, keyboardIndex: number | undefined, selectedDiffKey: string | null, dir: TraversalDir): TraversalResult {
  const items = model.items
  const count = items.length
  if (count === 0) return NONE

  // `:608-613`：没有键盘选中项时 ↓ 从末尾、↑ 从开头起，第一步就走到另一端的第一个项。
  const originalIndex = keyboardIndex ?? (dir > 0 ? count - 1 : 0)
  let newIndex = originalIndex

  do {
    newIndex = (newIndex + dir + count) % count
    const item = items[newIndex]!
    if (flags[newIndex] !== 1) continue
    // `:626-627` + `BeatmapCarousel.cs:306-307`：只有「集合成组、目标是难度面板、且不是当前选中项」才顺带激活。
    const activate = model.setsTogether && isDiffItem(item) && item.diffKey !== selectedDiffKey
    return activate ? { kind: 'activate', item } : { kind: 'focus', focus: focusOfItem(item) }
  } while (newIndex !== originalIndex)

  // `:634`：绕回起点都没有可见项 ⇒ 什么都不做。
  return NONE
}

/** 官方 `Carousel.cs:643-690`。`pageSize` = `max(1, Scroll.Panels.Count / 2)`（`pageSizeOf` 给出）。 */
function traversePage(model: CarouselModel, flags: Uint8Array, keyboardIndex: number | undefined, dir: TraversalDir, pageSize: number): TraversalResult {
  const items = model.items
  const count = items.length
  if (count === 0) return NONE

  const page = Math.max(1, Math.trunc(pageSize))
  const startIndex = keyboardIndex ?? (dir > 0 ? count - 1 : 0)
  let visibleCount = 0
  let i = startIndex

  while (i >= 0 && i < count) {
    i += dir
    if (i < 0 || i >= count) break
    if (flags[i] !== 1) continue
    visibleCount++
    if (visibleCount >= page) return { kind: 'focus', focus: focusOfItem(items[i]!) }
  }

  // `:681-689`：剩下的可见项不够一页 ⇒ 落到最后一个 / 第一个可见项（与当前相同就不动）。
  const fallback = dir > 0 ? lastVisibleIndex(flags) : firstVisibleIndex(flags)
  if (fallback >= 0 && fallback !== keyboardIndex) return { kind: 'focus', focus: focusOfItem(items[fallback]!) }
  return NONE
}

/** 官方 `Carousel.cs:696-711`。 */
function traverseEdge(model: CarouselModel, flags: Uint8Array, keyboardIndex: number | undefined, dir: TraversalDir): TraversalResult {
  if (model.items.length === 0) return NONE
  const index = dir > 0 ? lastVisibleIndex(flags) : firstVisibleIndex(flags)
  if (index >= 0 && index !== keyboardIndex) return { kind: 'focus', focus: focusOfItem(model.items[index]!) }
  return NONE
}

/**
 * 官方 `Carousel.cs:742-784` `traverseSelection`。**不检查 `IsVisible`**（`:769-783`）：←/→ 会跨过折叠分组里的项。
 * `keyboardIndex` 为 null 的两种起法照 `:749-753`：向后从末尾、向前从开头，第一步就走到另一端。
 */
function traverseSelection(
  model: CarouselModel,
  expansion: Expansion,
  keyboardIndex: number | undefined,
  dir: TraversalDir,
  predicate: (item: CarouselItem) => boolean,
): TraversalResult {
  const items = model.items
  const count = items.length
  if (count === 0) return NONE

  let originalIndex: number
  let newIndex: number

  if (keyboardIndex === undefined) {
    newIndex = originalIndex = dir > 0 ? count - 1 : 0
  } else {
    newIndex = originalIndex = keyboardIndex
    // `:758-765`：向后找一个满足谓词的项作起点（当前项不满足时先退回它所在的分组 / 集合头），免得下面的循环过早停在范围边上。
    if (dir < 0) while (newIndex > 0 && !predicate(items[newIndex]!)) newIndex--
  }

  for (;;) {
    newIndex = (newIndex + dir + count) % count
    if (newIndex === originalIndex) return NONE
    const item = items[newIndex]!
    // `:778-781`：展开着的项跳过——它已经在展开状态里，激活它等于收起。
    if (!isExpanded(item, expansion) && predicate(item)) return { kind: 'activate', item }
  }
}

/** 官方 `Carousel.cs:727-740`。 */
function traverseSet(model: CarouselModel, expansion: Expansion, keyboardIndex: number | undefined, selectionIndex: number | undefined, dir: TraversalDir): TraversalResult {
  const items = model.items
  // `:733-737`：键盘光标不在选中项上时，先把光标那一项激活（集合面板 ⇒ 选推荐难度；分组标题 ⇒ 展开），本次不再遍历。
  // 判据是「两项不是同一个项」——官方比的是 `CarouselItem` 引用，选中的那一项被筛掉时为 null，同样算不同。
  if (keyboardIndex !== undefined && keyboardIndex !== selectionIndex) return { kind: 'activate', item: items[keyboardIndex]! }
  return traverseSelection(model, expansion, keyboardIndex, dir, (item) => validForSetSelection(item, model.setsTogether))
}

/** 官方 `Carousel.cs:514-541` `ToggleCurrentGroup`。 */
function toggleCurrentGroup(model: CarouselModel, keyboardIndex: number | undefined): TraversalResult {
  const items = model.items
  if (items.length === 0) return NONE
  if (keyboardIndex === undefined) return NONE
  if (validForGroupSelection(items[keyboardIndex]!)) return { kind: 'activate', item: items[keyboardIndex]! }
  // 否则向上找最近的分组标题；找不到就什么都不做（键照样被吞）。
  for (let i = keyboardIndex; i >= 0; i--) {
    if (validForGroupSelection(items[i]!)) return { kind: 'activate', item: items[i]! }
  }
  return NONE
}

/**
 * 一次遍历。`focus` 是显式的键盘光标（`null` = 跟着选中项）；`selection` 是选中项。
 * 读的都是传入的状态，函数本身没有副作用——调用方按 `TraversalResult` 决定写哪个状态、要不要开局。
 */
export function traverse(
  model: CarouselModel,
  expansion: Expansion,
  visible: readonly number[],
  selection: SelectionState,
  focus: ScrollFocus | null,
  op: TraversalOp,
): TraversalResult {
  // 官方 `currentKeyboardSelection.Index`：显式光标在项表里才有；没有显式光标时它等于选中项（`refreshAfterSelection` 的映射）。
  // 显式光标指向已经被筛掉的项时官方也当成「没有键盘选中项」，所以这里不回落到选中项。
  const keyboardIndex = focus !== null ? scrollFocusIndex(model, focus) : selection.diffKey !== null ? model.diffIndexByKey.get(selection.diffKey) : undefined
  const selectionIndex = selection.diffKey !== null ? model.diffIndexByKey.get(selection.diffKey) : undefined

  switch (op.kind) {
    case 'keyboard':
      return traverseKeyboard(model, visibleFlagsOf(model, visible), keyboardIndex, selection.diffKey, op.dir)
    case 'page':
      return traversePage(model, visibleFlagsOf(model, visible), keyboardIndex, op.dir, op.pageSize)
    case 'edge':
      return traverseEdge(model, visibleFlagsOf(model, visible), keyboardIndex, op.dir)
    case 'set':
      return traverseSet(model, expansion, keyboardIndex, selectionIndex, op.dir)
    case 'group':
      return traverseSelection(model, expansion, keyboardIndex, op.dir, validForGroupSelection)
    case 'toggleGroup':
      return toggleCurrentGroup(model, keyboardIndex)
    case 'select':
      // `Carousel.cs:591-600`：有键盘选中项就激活它；没有就落到 `SongSelect.cs:1038-1045`（全局选中开局）。
      return keyboardIndex === undefined ? { kind: 'startAmbient' } : { kind: 'activate', item: model.items[keyboardIndex]! }
  }
}

// ---- 页大小（Q2 / leader 裁定第 2 条）---------------------------------------------------------------------

/** `getDisplayRange` 的结果（官方 `DisplayRange`，`Carousel.cs:1052-1082`）。`EMPTY` 用 `first = last = -1` 表示。 */
export interface DisplayRange {
  readonly first: number
  readonly last: number
}

/**
 * 全部项在内容坐标里的顶（px，第一项顶 = 0）。可见项取 `layout`（`carouselLayout(geometry, visibleKinds)`）里对应的那一格；
 * 不可见项高 0、与前后都不加间距（官方 `Carousel.cs:436-457`：`spacing = previousVisible == null || !item.IsVisible ? 0 : …`，
 * 且只有可见项才 `offset += DrawHeight`），所以它落在**下一个可见项**的顶（尾部那批落在内容末尾）。
 */
function itemTops(model: CarouselModel, visible: readonly number[], layout: Pick<CarouselLayout, 'tops' | 'heights'>): Float64Array {
  const out = new Float64Array(model.items.length)
  let y = 0
  let v = 0
  for (let i = 0; i < out.length; i++) {
    if (v < visible.length && visible[v] === i) {
      y = layout.tops[v]!
      out[i] = y
      y += layout.heights[v]!
      v++
    } else {
      out[i] = y
    }
  }
  return out
}

/**
 * .NET `List<T>.BinarySearch(item)`（`Carousel.cs:1057-1065`，按 `CarouselYPosition` 比较）：命中返回命中的下标，未命中返回插入点的按位取反。
 * 命中重复值时返回哪一个由二分的路径决定，所以逐行照 `ArraySortHelper` 的写法来，免得边界恰好等于某个顶时差一项。
 */
function binarySearch(sorted: Float64Array, value: number): number {
  let lo = 0
  let hi = sorted.length - 1
  while (lo <= hi) {
    const i = lo + ((hi - lo) >> 1)
    const order = sorted[i]! < value ? -1 : sorted[i]! > value ? 1 : 0
    if (order === 0) return i
    if (order < 0) lo = i + 1
    else hi = i - 1
  }
  return ~lo
}

/** 官方 `DistanceOffscreenToPreload = 100`（`BeatmapCarousel.cs:98`），单位同面板高度（选歌页单位）；调用方传 `CAROUSEL_PRELOAD_UNITS × u` 作 `preloadPx`。 */
export const CAROUSEL_PRELOAD_UNITS = 100

export interface DisplayRangeInput {
  readonly model: CarouselModel
  readonly visible: readonly number[]
  readonly layout: Pick<CarouselLayout, 'tops' | 'heights'>
  /** 只要 `vhh`、`head`、`centre`：`head − centre` = 官方 `BleedTop`（`songSelectLayout.ts` 的 `carouselGeometry`）。 */
  readonly geometry: Pick<CarouselGeometry, 'vhh' | 'head' | 'centre'>
  /** 列表的滚动位置（= 官方 `Scroll.Current`）。 */
  readonly scrollTop: number
  /** 官方 `DistanceOffscreenToPreload = 100`（`BeatmapCarousel.cs:98`）换成 px：`100 × u`。 */
  readonly preloadPx: number
}

/**
 * 官方 `getDisplayRange`（`Carousel.cs:1052-1072`）：
 *   `visibleUpperBound = Scroll.Current − BleedTop`、`visibleBottomBound = Scroll.Current + DrawHeight + BleedBottom`，
 *   两头各外扩 `DistanceOffscreenToPreload`，二分出第一个越过上界 / 下界的项，再各退一项（`:1068-1069`）。
 * 换成内容坐标的顶（本仓 `layout` 的坐标）：`DrawHeight + BleedBottom − vhh = vhh − BleedTop`，
 * 所以窗口 = `[scrollTop − BleedTop − vhh − preload, scrollTop − BleedTop + vhh + preload]`。
 *
 * 重复的顶来自不可见项（与下一个可见项的顶相同）；`binarySearch` 照 .NET 的路径取命中的那一个，所以边界恰好等于某个顶时也与官方一致。
 */
export function displayRange(input: DisplayRangeInput): DisplayRange {
  const { model, visible, layout, geometry, scrollTop, preloadPx } = input
  if (model.items.length === 0) return { first: -1, last: -1 }
  const bleedTop = geometry.head - geometry.centre
  const upperBound = scrollTop - bleedTop - geometry.vhh - preloadPx
  const bottomBound = scrollTop - bleedTop + geometry.vhh + preloadPx
  const tops = itemTops(model, visible, layout)
  let firstIndex = binarySearch(tops, upperBound)
  if (firstIndex < 0) firstIndex = ~firstIndex
  let lastIndex = binarySearch(tops, bottomBound)
  if (lastIndex < 0) lastIndex = ~lastIndex
  return { first: Math.max(0, firstIndex - 1), last: Math.max(0, lastIndex - 1) }
}

/**
 * 页大小 = `max(1, Scroll.Panels.Count / 2)`（`Carousel.cs:652`）。
 * `Scroll.Panels.Count` 是显示窗口里**可见**面板的个数（`updateDisplayedRange` 先 `RemoveAll(i => !i.IsVisible)`，`:1082`）。
 * 窗口外扩的 preload 与 `N` 一并由 `displayRange` 给出，不另算。
 */
export function pageSizeOf(input: DisplayRangeInput): number {
  const { first, last } = displayRange(input)
  if (first < 0) return 1
  const flags = visibleFlagsOf(input.model, input.visible)
  let count = 0
  for (let i = first; i <= last; i++) if (flags[i] === 1) count++
  return Math.max(1, Math.trunc(count / 2))
}
