// 43v：「仅看这一集」（官方 `ISongSelect.ScopeToBeatmapSet` / `UnscopeBeatmapSet`）的纯规则；`SongSelect.svelte` 只接线。
//
// 官方规则表（`pinned-b11b274d`，目录 `osu.Game/Screens/Select/`）与本站做法：
//   `SongSelect.cs:1262-1282`
//     :1265-1270  `ScopeToBeatmapSet(set)`：先记 `beforeScopedSelection = carousel.CurrentGroupedBeatmap`，再 `scopedBeatmapSet.Value = set`      ⇒ 做（`enterScope`）。
//     :1272-1282  `UnscopeBeatmapSet()`：没处于该状态就 return；有记下的选中项就 `queueBeatmapSelection` 排队恢复；然后清集合与记录      ⇒ 做（`exitScope`，恢复由调用方走既有的防抖选中）。
//   `PanelBeatmapSet.SpreadDisplay.cs`（集合面板的色块条，`OsuAnimatedButton`）
//     :212-215    可点 = `Expanded && !scopedBeatmapSet.Disabled && scopedBeatmapSet.Value == null`      ⇒ 做（`setSpreadEnabled`）。`Disabled` 是 `SupportScoping == false`（联机选歌 `OnlinePlayFreestyleSelect.cs:39`），本站没有。
//     :208        动作 `ScopeToBeatmapSet(BeatmapSet.Value)`。
//     :217-230,239-258 不可点时 `OnMouseDown` / `OnClick` / `OnHover` 返回 false，点击落到面板上（= 激活面板）；`:260-266` 悬停时底色白 0.1、眼睛图标淡入（200 ms OutQuint）。
//                                                  ⇒ 做底色与手形光标；眼睛图标 49n 补上：`shell/icons.ts` 的 `eye` 逐字取自 `@fortawesome/free-solid-svg-icons@5.15.4` 的 `faEye.js`（`icons.test.mts` 钉住读数）。
//   `PanelBeatmapStandalone.SpreadDisplay.cs`（单独难度面板的前后色块）
//     :60-64,260-263  可点 = `Selected && !Disabled`；动作 `ScopeToBeatmapSet(Beatmap.BeatmapSet)`。
//     :152-155    已处于该状态（`scopedBeatmapSet.Value != null`）时整个色块淡出（不可点也不显示）      ⇒ 做（`standaloneSpreadEnabled`；显示与否由调用方按 `scoped` 隐藏）。
//   `FilterControl.cs`
//     :302        `CreateCriteria` 把 `ScopedBeatmapSet.Value` 写进 `FilterCriteria.SelectedBeatmapSet`      ⇒ 做，对应 `FilterCriteria.scopedSetId`（`songSelectFilter.ts`）。
//     :281,328-338 任何控件改动引起的 `updateCriteria()` 默认 `clearScopedSet: true` ⇒ 先 `UnscopeBeatmapSet()` 再返回（退出本身经 `:281` 再触发一次不清理的 `updateCriteria`）。
//                 触发源：规则集（`:229`）、搜索框文字（`:246`）、星级滑块两端（`:252-259`，防抖 50 ms）、排序（`:262`）、分组（`:263`）、收藏集（`:264-271`）、用户（`:279`）、在线收藏（`:280`）。
//                                                  ⇒ 本站对应：搜索文字、排序方式、排序方向、分组方式、星级滑块两端（同样防抖）。没有规则集切换 / 转谱 / 收藏集 / 账号。
//                 时序（150）：退出（横幅收起、色块条恢复可点、进入前选中项排队恢复）在条件改动的那一刻立即发生；只有列表重新筛选走 `SongSelect.cs:870-885` 的 250 ms 防抖。
//                 进入同理：横幅立即出现，列表 250 ms 之后才收窄（`:281` → `criteriaChanged`）。本站：`scopeFilterSignature` 读实时值，`filteredRows` 读防抖快照里的 `scopedSetId`。
//   `FilterControl.ScopedBeatmapSetDisplay.cs`（筛选栏的提示条）
//     :96,126-133  整条可点（`Action = UnscopeBeatmapSet`），里面的「返回」钮（`:76-84`）同一动作；按 Back 且 `!e.Repeat` ⇒ `TriggerClick()` 并吞掉按键。
//     :106-123    文字「Temporarily showing all difficulties in」+ 空格 + 集合显示名（粗体，`GetDisplayTitleRomanisable()`，`:114-116`）；进入时 `Margin.Top` 0 → 5（`:110`）、内容自适应高度（`:45`），300 ms OutQuint（`:31`）；退出时 `Margin` 回 0、闪光层从 1 淡出（`:120-121`）。
//   `FilterControl.cs:394-395`（`InnerTextBox.OnPressed`）搜索框在该状态下不处理 Back（返回 false）：Esc 先退出，不先清空搜索文字。
//
// 偏离：官方 `UnscopeBeatmapSet` 退出时恢复的是 `CurrentGroupedBeatmap`（分组 + 难度）；本站恢复的是难度（分组由展开状态跟着选中项推出）。

/** 处于「仅看这一集」：限定的集合 id，以及进入前的选中项（`rowIdentityKey`，没有选中时 null）。 */
export interface ScopeState {
  readonly setId: string
  readonly before: string | null
}

/** 进入。已经处于该状态时原样返回（再点无效：不换集合，也不覆盖第一次记下的选中项）。 */
export function enterScope(current: ScopeState | null, setId: string, beforeSelectionKey: string | null): ScopeState {
  return current ?? { setId, before: beforeSelectionKey }
}

/** 退出。`restore` = 要恢复的进入前的选中项；没处于该状态、或进入时没有选中项时为 null。 */
export function exitScope(current: ScopeState | null): { next: null; restore: string | null } {
  return { next: null, restore: current?.before ?? null }
}

/** 集合面板的色块条可不可点。 */
export function setSpreadEnabled(input: { readonly expanded: boolean; readonly scoped: boolean }): boolean {
  return input.expanded && !input.scoped
}

/** 单独难度面板的色块可不可点（已处于该状态时这个色块整个不显示）。 */
export function standaloneSpreadEnabled(input: { readonly selected: boolean; readonly scoped: boolean }): boolean {
  return input.selected && !input.scoped
}
