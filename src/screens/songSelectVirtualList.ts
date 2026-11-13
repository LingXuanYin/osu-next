// 大库（数百张图）滚动虚拟化——34 号票验收面 5「大库下滚动流畅、不阻塞主线程」的机制层；43o 起面板高度按种类变
// （分组 54 / 集合 72 / 集内难度 45 / 单独难度 72），固定行高的 `floor(scrollTop / rowHeight)` 不再成立。
//
// 纯函数：输入是 `carouselLayout`（`songSelectLayout.ts`，全仓唯一一份内容坐标的前缀和）与滚动位置，
// 对 `tops` 做二分，算出「哪一段项需要真的挂载 DOM 节点」。选歌页组件只对这段范围内的项渲染真实面板，
// 其余用两段 spacer 顶住滚动条长度。不依赖任何框架自带的虚拟化库（本仓没有引入这类依赖）。
//
// 坐标约定：`scrollTop` 是「相对第一项顶」的滚动量，即 DOM 的 scrollTop **减去首部留白 `head`**（调用方减，
// 这里不认识 head）。第一项顶 = 0，最后一项底 = `layout.total`。
//
// 与 34 号票旧公式的差别（等高时的退化）：start = 第一个与视口相交的项 − overscan（与旧式相同）；
// end = 最后一个与视口相交的项 + 2 + overscan，旧式 `floor(st/h) + ceil(vh/h) + 1 + overscan` 与它相等，
// 或者比它小 1（`ceil(a + b)` 比 `floor(a) + ceil(b)` 至多大 1）。多挂的那一项是「视口底之下的预留一项」，
// 变高度时无法用「视口高 / 行高」估计，所以改为按「相交」精确定义。
// 没有任何项与视口相交（`scrollTop` 超出内容，DOM 事件滞后于筛选时会出现）：范围落在末尾的 overscan 项上，
// `start ≤ end ≤ count` 恒成立（旧式在这种情形下给出空范围 `{count, count}`）。
//
// 本文件只验证"机制是否存在、边界是否算对"；渲染节点数是否真的随之收窄、滚动是否流畅，要在浏览器里截图 / 用 Performance 面板确认
// （本机有 GPU，但 `--gpu` 下 rAF 只有约 32 fps，引用帧率先读 `tools/local/README.md`），不在本文件的职责内。

import type { CarouselLayout } from './songSelectLayout.ts'

export interface VisibleRange {
  /** 第一个应该挂载真实 DOM 的项下标（含），已经应用过 overscan 与边界裁剪。 */
  start: number
  /** 最后一个应该挂载真实 DOM 的项下标（不含）。 */
  end: number
}

export interface VirtualListInput {
  /** 相对第一项顶的滚动量（DOM scrollTop − head）。负数按 0 处理。 */
  scrollTop: number
  viewportHeight: number
  layout: CarouselLayout
  /** 视口外额外多渲染的项数（视口上下各留一段，减少快速滚动时的白屏/闪烁）。默认 4。 */
  overscan?: number
}

/** 第一个满足「底 > y」的项下标；没有则 `count`。底单调不减（高度 > 0），二分成立。 */
function firstItemEndingAfter(layout: CarouselLayout, y: number): number {
  let lo = 0
  let hi = layout.count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (layout.tops[mid]! + layout.heights[mid]! > y) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** 第一个满足「顶 ≥ y」的项下标；没有则 `count`。 */
function firstItemStartingAtOrAfter(layout: CarouselLayout, y: number): number {
  let lo = 0
  let hi = layout.count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (layout.tops[mid]! >= y) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** 核心计算：纯数学，不读写任何 DOM。空表返回空范围（`start === end`），调用方据此直接跳过渲染，不需要另外判空。 */
export function computeVisibleRange(input: VirtualListInput): VisibleRange {
  const { layout, overscan = 4 } = input
  const count = layout.count
  if (count <= 0) return { start: 0, end: 0 }

  const top = Math.max(0, input.scrollTop)
  const bottom = top + Math.max(0, input.viewportHeight)
  // 与视口 [top, bottom) 相交的第一项 / 最后一项（最后一项 = 第一个「顶 ≥ bottom」的项的前一项）。
  const first = firstItemEndingAfter(layout, top)
  const last = firstItemStartingAtOrAfter(layout, bottom) - 1

  // `start` 与 `end` 都裁剪到 [0, count] 且 start ≤ end：滚动位置来自 DOM 事件，可能在一次筛选/展开/收起让内容骤短之后
  // 仍然带着旧的、更大的 `scrollTop`（浏览器还没来得及触发新的 scroll 事件去收缩它）。
  const start = Math.min(count, Math.max(0, first - overscan))
  const end = Math.max(start, Math.min(count, last + 2 + overscan))
  return { start, end }
}

/** 总内容高度（不含首部与尾部留白）——spacer 撑起滚动条长度用。 */
export function totalContentHeight(layout: CarouselLayout): number {
  return layout.total
}

/** `start` 之前那段 spacer 的高度 = 第 start−1 项的底（撑住「上面还有多少项没渲染」）。第 `start` 项之前的间距（`gaps[start]`）
 *  属于第 `start` 项自己（43n 的 `gap` 回调），不在这里。 */
export function leadingSpacerHeight(layout: CarouselLayout, range: VisibleRange): number {
  if (range.start <= 0 || layout.count === 0) return 0
  const i = Math.min(range.start, layout.count) - 1
  return layout.tops[i]! + layout.heights[i]!
}

/** `end` 之后那段 spacer 的高度 = 内容总高 − 第 end−1 项的底。 */
export function trailingSpacerHeight(layout: CarouselLayout, range: VisibleRange): number {
  if (range.end >= layout.count || layout.count === 0) return 0
  if (range.end <= 0) return layout.total
  const i = range.end - 1
  return layout.total - (layout.tops[i]! + layout.heights[i]!)
}
