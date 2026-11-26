// 43y（DEBTS D347）：从游玩、结算回到选歌页时，搜索与筛选照官方保留。
//
// 官方：游玩时选歌页只是被盖住（`SongSelect.OnSuspending`，`SongSelect.cs:691-698`），回来时同一个实例恢复（`OnResuming`，`:671-689`），
// 不碰筛选控件，所以搜索文字与筛选原样还在；从主菜单进来每次都是新实例（`MainMenu.cs:486` `Push(new SoloSongSelect())`，走 `OnEntering`），搜索文字从空开始。
// 本站游玩、结算时选歌页被整个卸载，回来是新挂载的实例（`App.svelte` 的 `screen = { name: 'select', arrival: 'resume' }`），组件里的状态全回到初值。
//
// 做法：离开（卸载）时把「官方在挂起、恢复之间原样保留」的那几项记在模块里，回来（`arrival === 'resume'`）时读回去。只在内存里，不写 IndexedDB，
// 刷新页面就没了（官方实例也随进程结束而没了）。排序方式、分组方式、星级滑块两端不在这里：官方存在设置里（`OsuConfigManager.cs:48-53`），本站在 34d 已经存进设置，
// 进入与恢复两种到达方式都从设置读，这里不重复存。
//
// 本站每一项组件本地状态在挂起、恢复之间的取舍（官方的依据与本站现状）见 `.scratch/rebuild/issues/43y-songselect-resume-keeps-filters.md` 文末「实现说明」。
// 记在这里的五项：搜索文字、排序方向、详情区的标签与成绩排序（官方这几处控件随实例一并保留）、没有结果的占位当时是否显示着（D344，官方占位只在
// 隐藏变显示时压低音乐，回来时实例没重建，不会再压一次）。

import type { ScoreSortMode } from '../scores/scoreSort.ts'

export interface SongSelectSession {
  searchQuery: string
  /** 本站自有的开关（43o 裁定 6），官方没有对应设置，所以只在会话内保留。 */
  sortReversed: boolean
  /** 详情区当前标签（官方 `BeatmapDetailsArea` 随实例保留；官方另存了设置，本站 43d 裁定只要求会话内）。 */
  detailsTab: 'details' | 'ranking'
  /** 成绩排序（同上，官方 `BeatmapLeaderboardSortMode`）。 */
  scoreSortMode: ScoreSortMode
  /** 离开时「没有结果」占位是否显示着（`songSelectNoResultsDuck.ts`）。 */
  noResultsPlaceholderShown: boolean
}

/** 新实例的初值：搜索为空、正序、详情标签、成绩按分数、占位隐藏（官方占位初始隐藏，`NoResultsPlaceholder.cs:40`）。 */
const INITIAL: SongSelectSession = {
  searchQuery: '',
  sortReversed: false,
  detailsTab: 'details',
  scoreSortMode: 'score',
  noResultsPlaceholderShown: false,
}

let remembered: SongSelectSession = INITIAL

/** 选歌页卸载时调用：记下离开前的值，供紧接着的 `'resume'` 读。 */
export function rememberSongSelectSession(session: SongSelectSession): void {
  remembered = { ...session }
}

/** 选歌页挂载时调用：`'resume'`（从游玩 / 结算回来）读离开前记下的；`'enter'`（从主菜单进来）是新实例，一律初值。返回副本。 */
export function loadSongSelectSession(arrival: 'enter' | 'resume'): SongSelectSession {
  return { ...(arrival === 'resume' ? remembered : INITIAL) }
}
