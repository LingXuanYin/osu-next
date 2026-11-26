// 137：选歌页全部筛选条件共用的 250 ms 防抖（官方 `SongSelect.cs:870` `filter_delay = 250`、`:874-885` `criteriaChanged`）。
//
// 官方每个条件（搜索文字、排序、分组、收藏、星级……）一变，`FilterControl.updateCriteria` 都发同一个 `CriteriaChanged`；`criteriaChanged` 先取消上一次待决的筛选，
// 再排一次 250 ms 之后的 `carousel.Filter`——窗口里连改几项只筛一次，以最后那份条件为准，计时从最后一次改动起重排。第一次筛选立即执行（`isFirstFilter`，
// 那一下触发轮播的初次装载）；本仓的第一次就是进页时的初值，页面一挂载就已经是生效值，所以这里只管之后的改动。
// 星级滑块在这之前还有它自己的 50 ms 去抖（`FilterControl.cs:248-259`），那一段仍在 `SongSelect.svelte` 的 `changeStarRange`，这里收到的是它去抖之后的两端。
//
// 控件（下拉、开关、搜索框）显示的永远是实时值，只有「喂给筛选 / 排序 / 分组管线的那一份」走这里。

import type { GroupMode, SortMode } from './songSelectFilter.ts'
import type { StarRange } from './songSelectStarRange.ts'

/** `SongSelect.cs:870`。 */
export const FILTER_DEBOUNCE_MS = 250

/** 参与筛选管线的全部条件（对应官方 `FilterCriteria` 里本仓有的那几项）。 */
export interface FilterInputs {
  readonly searchQuery: string
  readonly sortMode: SortMode
  readonly sortReversed: boolean
  readonly groupMode: GroupMode
  readonly starRange: StarRange
  /** 150：「仅看这一集」限定的集合 id（官方 `FilterCriteria.SelectedBeatmapSet`，`FilterControl.cs:302`），没处于该状态时 null。进入、退出都走同一条防抖（`:281` → `criteriaChanged`）。 */
  readonly scopedSetId: string | null
}

export function filterInputsEqual(a: FilterInputs, b: FilterInputs): boolean {
  return (
    a.searchQuery === b.searchQuery &&
    a.sortMode === b.sortMode &&
    a.sortReversed === b.sortReversed &&
    a.groupMode === b.groupMode &&
    a.starRange.lower === b.starRange.lower &&
    a.starRange.upper === b.starRange.upper &&
    a.scopedSetId === b.scopedSetId
  )
}

export interface FilterDebounceOptions {
  /** 此刻已经生效的那一份。 */
  readonly current: () => FilterInputs
  /** 防抖到点：让这一份生效。 */
  readonly apply: (next: FilterInputs) => void
  readonly schedule?: (callback: () => void, delayMs: number) => unknown
  readonly cancel?: (handle: unknown) => void
}

export class FilterDebounce {
  private pending: unknown = null
  private readonly options: FilterDebounceOptions

  // 不用构造函数参数属性：`erasableSyntaxOnly` 与 `node --test` 的类型擦除都不认它。
  constructor(options: FilterDebounceOptions) {
    this.options = options
  }

  /** 条件有变时调（输入是此刻的实时值）。取消上一次待决；与已生效的相同就不排。 */
  request(next: FilterInputs): void {
    this.cancelPending()
    if (filterInputsEqual(next, this.options.current())) return
    const schedule = this.options.schedule ?? ((callback, ms) => setTimeout(callback, ms))
    this.pending = schedule(() => {
      this.pending = null
      this.options.apply(next)
    }, FILTER_DEBOUNCE_MS)
  }

  dispose(): void {
    this.cancelPending()
  }

  private cancelPending(): void {
    if (this.pending === null) return
    const cancel = this.options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    cancel(this.pending)
    this.pending = null
  }
}
