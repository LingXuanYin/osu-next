// 大库（数百张图）滚动虚拟化——34 号票验收面 5「大库下滚动流畅、不阻塞主线程」的机制层。
//
// 纯函数：给定滚动位置、可视区高度、行高与总行数，算出"哪一段行需要真的挂载 DOM 节点"。选歌页
// 组件只对这段范围内的行渲染真实卡片，其余行用一段等高的占位 spacer 顶住滚动条长度——这是标准的
// 固定行高虚拟列表手法，不依赖任何框架自带的虚拟化库（本仓没有引入这类依赖）。
//
// 无 GPU 开发机做不了帧率/滚动流畅度的真实验证（CLAUDE.md 记录的既有事实）：这里能验证、也应该
// 验证的只是"机制是否存在、边界是否算对"——渲染节点数是否真的随之收窄需要在有 GPU 的机器上截图/
// 用 Performance 面板确认，不在本文件的职责内。

export interface VisibleRange {
  /** 第一个应该挂载真实 DOM 的行下标（含），已经应用过 overscan 与边界裁剪。 */
  start: number
  /** 最后一个应该挂载真实 DOM 的行下标（不含）。 */
  end: number
}

export interface VirtualListInput {
  scrollTop: number
  viewportHeight: number
  rowHeight: number
  totalRows: number
  /** 视口外额外多渲染的行数（视口上下各留一段，减少快速滚动时的白屏/闪烁）。默认 4。 */
  overscan?: number
}

/** 核心计算：纯数学，不读写任何 DOM。`rowHeight<=0` 或 `totalRows<=0` 时返回空范围
 *  （`start === end`），调用方据此直接跳过渲染，不需要另外判空。 */
export function computeVisibleRange(input: VirtualListInput): VisibleRange {
  const { scrollTop, viewportHeight, rowHeight, totalRows, overscan = 4 } = input
  if (totalRows <= 0 || rowHeight <= 0) return { start: 0, end: 0 }

  const safeScrollTop = Math.max(0, scrollTop)
  const firstVisible = Math.floor(safeScrollTop / rowHeight)
  const visibleCount = Math.ceil(Math.max(0, viewportHeight) / rowHeight) + 1

  // `start` 也要裁剪到 `totalRows`：滚动位置来自 DOM 事件，可能在一次筛选/分组让 `totalRows`
  // 骤减之后仍然带着旧的、更大的 `scrollTop`（下一次筛选结果变短，但浏览器还没来得及触发新的
  // scroll 事件去收缩它）。没有这一步时 `start` 可以比 `end`（已裁剪到 totalRows）更大，
  // 产出一段负长度的"可见范围"，且 `leadingSpacerHeight` 会算出比实际内容高得多的错误占位高度。
  const start = Math.min(totalRows, Math.max(0, firstVisible - overscan))
  const end = Math.min(totalRows, firstVisible + visibleCount + overscan)
  return { start, end }
}

/** 总内容高度——spacer 撑起滚动条长度用。 */
export function totalContentHeight(totalRows: number, rowHeight: number): number {
  return Math.max(0, totalRows) * Math.max(0, rowHeight)
}

/** `start` 之前那段 spacer 的高度（撑住"上面还有多少行没渲染"这段空间）。 */
export function leadingSpacerHeight(range: VisibleRange, rowHeight: number): number {
  return range.start * rowHeight
}

/** `end` 之后那段 spacer 的高度。 */
export function trailingSpacerHeight(range: VisibleRange, rowHeight: number, totalRows: number): number {
  return Math.max(0, totalRows - range.end) * rowHeight
}
