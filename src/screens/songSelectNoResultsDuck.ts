// D344：选歌页筛选从有结果变成没结果时压低音乐（官方 `SongSelect.updateNoResultsPlaceholder`，`pinned-b11b274d`：`SongSelect.cs:908-927`）。
//
// 官方的条件是「`count == 0` 且占位当前隐藏」，占位在 `Show()` 之前调 `DuckMomentarily`。占位初始隐藏，每次有结果时 `Hide()`，
// 所以「有结果 → 没结果」是其中一种。另一种是进场时第一次筛选就没有结果：占位从初始的隐藏变成显示，官方也会压一次。
// 本仓只认前一种：进选歌页时列表还没有结果（还在加载、或库是空的）不压，之后一直没结果也不压。
//
// 纯函数，不碰 Web Audio；调用方（`SongSelect.svelte`）自己记着「上一次有没有结果」，初值为 false。

/**
 * 这一次是不是「从有结果变成没结果」的那一刻（官方占位从隐藏变成显示）：只有这一刻为真。
 * `hadResults`：上一次看到的有没有结果；`hasResults`：这一次的。
 */
export function isNoResultsEdge(hadResults: boolean, hasResults: boolean): boolean {
  return hadResults && !hasResults
}
