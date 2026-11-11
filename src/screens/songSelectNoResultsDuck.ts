// D344：选歌页没有结果占位时压低音乐（官方 `SongSelect.updateNoResultsPlaceholder`，`pinned-b11b274d`：`SongSelect.cs:908-927`）。
//
// 官方的规则：占位初始隐藏（`NoResultsPlaceholder.cs:40`，`StartHidden => true`）。每次筛选完成（`newItemsPresented`）时，结果数为 0
// 且占位当前隐藏，就在 `Show()` 之前压一次（`:912-926`）；结果数不为 0 就 `Hide()`（`:936`）。占位只有一个：库是空的时它显示的是
// 「还没有谱面」那一套文字（`NoResultsPlaceholder.cs:141`），筛选没有结果时显示的是「没有匹配的谱面」，两者是同一个占位，压低的条件相同。
// 第一次筛选之前 `newItemsPresented` 直接返回（`:889-890`），所以加载中占位不动。
//
// 本仓的占位就是 `SongSelect.svelte` 里的两个分支：`empty-library`（库是空的）与 `no-search-results`（可见项为 0）。
// `list-loading`（加载中）时两者都不渲染，对应官方「筛选完成之前不更新占位」。三个输入与三个分支的对应见 `SongSelect.svelte:3757-3790`。
//
// 所以「占位显示中」从假变真的那一刻压一次。占位初始隐藏，因此进场时库是空的、或第一次筛选就没有结果，都是加载完成那一刻从隐藏变成显示，压一次。
//
// 43y（D347 连带）：从游玩、结算回到选歌页时，官方是同一个实例恢复，占位保持离开前的显示 / 隐藏，所以回来时仍无结果不会再压一次。本站回来是新挂载的实例，
// 占位状态的初值要用离开前的值（进场 = false）；而加载中（`loading`）占位不更新（对应官方第一次筛选之前 `newItemsPresented` 直接返回，`:889-890`），
// 状态原样带着，不能被「加载中 = 不显示」盖成 false，否则读完库那一刻又会算成隐藏变显示。`stepNoResultsPlaceholder` 是这一步的唯一出处。
//
// 纯函数，不碰 Web Audio；调用方（`SongSelect.svelte`）自己记着「上一次占位显示着没有」，初值是离开前的值（进场为 false）。

/**
 * 这一次占位是不是显示着：不在加载中，且库是空的（`setCount`，即 `sets.length`）或可见项为 0（`visibleCount`，即 `visible.length`）。
 */
export function isNoResultsPlaceholderShown(loading: boolean, setCount: number, visibleCount: number): boolean {
  return !loading && (setCount === 0 || visibleCount === 0)
}

/**
 * 占位这一次是不是从隐藏变成显示的那一刻（官方占位 `Hide()` 之后又 `Show()`，`SongSelect.cs:912-927`）：只有这一刻为真。
 * `wasShown`：上一次占位显示着没有；`isShown`：这一次的。调用方要把 `isShown` 记下来，作为下一次的 `wasShown`。
 */
export function isNoResultsPlaceholderAppearing(wasShown: boolean, isShown: boolean): boolean {
  return !wasShown && isShown
}

/**
 * 看到一次输入之后占位的下一个状态，以及这一次是不是该压低：加载中不动（状态原样、不压）；加载完用 `isNoResultsPlaceholderShown` 算出这一次，
 * 与 `wasShown` 比，隐藏变显示才压。调用方把返回的 `shown` 记下来，作为下一次的 `wasShown`。
 */
export function stepNoResultsPlaceholder(
  wasShown: boolean,
  loading: boolean,
  setCount: number,
  visibleCount: number,
): { shown: boolean; appearing: boolean } {
  if (loading) return { shown: wasShown, appearing: false }
  const shown = isNoResultsPlaceholderShown(loading, setCount, visibleCount)
  return { shown, appearing: isNoResultsPlaceholderAppearing(wasShown, shown) }
}
