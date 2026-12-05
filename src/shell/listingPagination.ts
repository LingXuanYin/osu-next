// 谱面列表翻页判定。官方每帧在 `Update()` 里判断（`BeatmapListingOverlay.cs:366-378`）：
//   上一页面板加载完、距上一页显示 > `time_between_fetches`（500 ms）、`ScrollableExtent > 0` 且 `IsScrolledToEnd(500)`。
// 网页没有逐帧回调，只在 scroll 事件里判会漏掉「滚到底那一下落在冷却里、之后再没有 scroll 事件」的情形；
// 所以冷却内被挡下时返回「多久后再判一次」，由调用方排定时器。

/** 官方：滚到距底 500 以内才取下一页。 */
export const PAGINATION_SCROLL_DISTANCE = 500
/** 官方 `time_between_fetches`：距上一页显示超过这么久才取下一页。 */
export const TIME_BETWEEN_FETCHES_MS = 500

export interface PaginationInput {
  /** 正在搜索或正在加载下一页。 */
  readonly busy: boolean
  readonly hasMore: boolean
  /** 上一次请求失败、列表显示着失败提示。 */
  readonly failed: boolean
  /** 输入防抖计时器在等（新查询马上要来）。 */
  readonly debouncing: boolean
  readonly scrollHeight: number
  readonly clientHeight: number
  readonly scrollTop: number
  /** 距上一页显示过去了多久。 */
  readonly sinceDisplayedMs: number
}

export type PaginationDecision =
  | { readonly kind: 'fetch' }
  /** 条件满足但还在冷却里：`afterMs` 之后再判一次。 */
  | { readonly kind: 'later'; readonly afterMs: number }
  | { readonly kind: 'none' }

export function decidePagination(s: PaginationInput): PaginationDecision {
  if (s.busy || !s.hasMore || s.failed || s.debouncing) return { kind: 'none' }
  // 官方的条件含 `ScrollableExtent > 0`（`BeatmapListingOverlay.cs:373`）：内容不足一屏、没有滚动条时不翻页。
  if (!(s.scrollHeight > s.clientHeight)) return { kind: 'none' }
  if (!(s.scrollHeight - s.scrollTop - s.clientHeight < PAGINATION_SCROLL_DISTANCE)) return { kind: 'none' }
  if (s.sinceDisplayedMs <= TIME_BETWEEN_FETCHES_MS) return { kind: 'later', afterMs: TIME_BETWEEN_FETCHES_MS + 1 - s.sinceDisplayedMs }
  return { kind: 'fetch' }
}
