// 43v：轮播面板右键菜单的内容规则（官方 `IHasContextMenu.ContextMenuItems`）。菜单组件本身（外观、落点、键盘、关闭条件）是 43r 建的 `src/shell/ContextMenu.svelte`，
// 这里只决定「这一种面板、此刻的状态下，菜单里有哪些项」；纯函数，`SongSelect.svelte` 只接线（打开、选中后调既有的数据层）。
//
// 官方规则表（`pinned-b11b274d`，目录 `osu.Game/Screens/Select/`）与本站做法：
//
// 集合面板 `PanelBeatmapSet.cs:228-284`
//   :239-250  展开着：「编辑」（`ButtonSystemStrings.Edit`，进编辑器）+ 分隔线      ⇒ 本站无对应：没有谱面编辑器（spec Out of Scope「谱面编辑器」）。「编辑」与它带的那条分隔线整对去掉。
//   :251-255  没展开：「展开」（`ButtonsExpand`，Highlighted，动作 `TriggerClick()`）+ 分隔线      ⇒ 做。动作 = 点这个面板（`activate`）。
//   :257-266  有在线 ID（`OnlineID > 0`）：「详情」「复制链接」+ 分隔线      ⇒ 本站无对应：本站没有联机，谱面集没有在线 ID（spec Out of Scope「一切需要 ppy 服务器的功能」）。
//   :268-276  「收藏集」子菜单（`CommonStrings.Collections`，每个收藏集一个三态勾选）与「管理」      ⇒ 本站无对应：spec Out of Scope「收藏夹命名分组」。本站收藏只到难度级，
//             开关只放在难度菜单里（见下 `:80`），集合菜单不加。
//   :278-279  集合里有被隐藏的难度（`Beatmaps.Any(b => b.Hidden)`）：「恢复所有隐藏」（Standard）      ⇒ 做，只在此时出现。动作 = 既有的 `restoreAllHiddenInSet`（官方 `SongSelect.RestoreAllHidden`，`SongSelect.cs:1254-1258` 逐个 `Restore`）。
//   :281      「删除」（`DeleteWithConfirmation`，Destructive，动作 `songSelect.Delete`，推 `BeatmapDeleteDialog`）      ⇒ 做。动作 = 既有的整份删除（`requestDeleteSet`，42 号票的按住确认框）。
//
// 难度面板（集内 `PanelBeatmap.cs:305-322` 与单独成行 `PanelBeatmapStandalone.cs:319-333` 都只是 `songSelect.GetForwardActions(beatmap)`）→ `SoloSongSelect.cs:63-95`
//   :65       「开始游玩」（`ButtonSystemStrings.Play`，Highlighted，`SelectAndRun(beatmap, OnStart)`：先强设全局选中再开局，`SongSelect.cs:546-566`）      ⇒ 做。动作 = 既有的 `start(row)`，先选中这一行。
//   :66       「编辑」（`Edit(beatmap)`）      ⇒ 本站无对应：同上，没有编辑器。
//   :68       分隔线      ⇒ 保留：它跟在「开始游玩」后面，「编辑」去掉后仍隔开下面的一组。
//   :70-78    有在线 ID：「详情」「复制链接」+ 分隔线      ⇒ 本站无对应：同上，没有在线 ID。
//   :80       收藏集子菜单（`CreateCollectionMenuActions`）      ⇒ 收藏集子菜单位置放一个收藏开关（293）：没收藏 ⇒ 「收藏」（id `favourite`），已收藏 ⇒ 「取消收藏」（id `unfavourite`），
//             二选一，Standard。命名收藏集本身是 Out of Scope；动作 = 既有的本地收藏库开关（`songSelectFavorites.ts`）。
//   :82-86    `LastPlayed == null` ⇒ 「标记为已游玩」（`MarkAsPlayed`），否则「标记为未游玩」（`RemoveFromPlayed`），二选一，Standard      ⇒ 做。动作 = 既有的 `markPlayed` / `markNotPlayed`。
//   :88-91    「清空本地成绩」（`ClearAllLocalScores`，推 `BeatmapClearScoresDialog`），**恒列出**、没有成绩时也列出      ⇒ 做。#10 A19（latest-20261126 的 48c4800）：改 Destructive（清成绩比隐藏更不可逆），「隐藏」同时从 Destructive 改回 Standard（`SoloSongSelect.cs:90-95`）。动作 = 既有的清空确认框（按住确认）。
//   :93-94    「隐藏」（`ButtonsHide`，pinned 时 Destructive，48c4800 起 Standard）只在 `beatmaps.CanHide(beatmap)` 时列出（`BeatmapManager.cs:250`：隐藏后集合里至少还剩一个可见难度）      ⇒ 做。判据 = 既有的 `canHideDifficulty`，动作 = 既有的 `hideDifficulty`。
//
// 分组标题 `PanelGroup.cs:164-175`：只有一项，展开着 ⇒ 「收起」（`WebCommonStrings.ButtonsCollapse`），收起着 ⇒ 「展开」（`ButtonsExpand`），Highlighted，动作 `TriggerClick()`      ⇒ 做（49n）。
//   动作 = 点这个标题（`activate`，切换展开）；没有分隔线（只有一项）。43v 当时没有列它。
//
// 文案：官方 `ToSentence()` 之后的文字，随界面语言（`SongSelectStrings.menu*`；zh 是本站原有的中文）。条目的 `id` 是调用方认项的稳定键，也是测试钩子的后缀（`context-menu-item-<id>`）。

import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import type { ContextMenuEntry } from '../shell/contextMenuLayout.ts'
import { extraDifficultyMenuEntries } from '../channel/hooks.ts'

/** 菜单项的文字（33 段 B：getter，每次读都按当前语言；官方英文值见 `SongSelectStrings` 的条目注释）。 */
export const PANEL_MENU_LABELS = {
  get expand(): string {
    return t(SongSelectStrings.menuExpand)
  },
  get collapse(): string {
    return t(SongSelectStrings.menuCollapse)
  },
  get restoreAllHidden(): string {
    return t(SongSelectStrings.menuRestoreAllHidden)
  },
  get delete(): string {
    return t(SongSelectStrings.menuDelete)
  },
  get play(): string {
    return t(SongSelectStrings.menuPlay)
  },
  get favourite(): string {
    return t(SongSelectStrings.favourite)
  },
  get unfavourite(): string {
    return t(SongSelectStrings.unfavourite)
  },
  get markPlayed(): string {
    return t(SongSelectStrings.menuMarkPlayed)
  },
  get markNotPlayed(): string {
    return t(SongSelectStrings.menuMarkNotPlayed)
  },
  get clearScores(): string {
    return t(SongSelectStrings.menuClearScores)
  },
  get hide(): string {
    return t(SongSelectStrings.menuHide)
  },
}

export interface SetPanelMenuInput {
  /** 这个集合面板此刻是不是展开着（官方 `Expanded.Value`）。 */
  readonly expanded: boolean
  /** 该集合里是否有被隐藏的难度（官方 `Beatmaps.Any(b => b.Hidden)`）。 */
  readonly hasHidden: boolean
}

export function setPanelMenuEntries(input: SetPanelMenuInput): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = []
  if (!input.expanded) {
    entries.push({ kind: 'item', id: 'expand', label: PANEL_MENU_LABELS.expand, tone: 'highlighted' })
    entries.push({ kind: 'spacer' })
  }
  if (input.hasHidden) entries.push({ kind: 'item', id: 'restore-all-hidden', label: PANEL_MENU_LABELS.restoreAllHidden, tone: 'standard' })
  entries.push({ kind: 'item', id: 'delete', label: PANEL_MENU_LABELS.delete, tone: 'destructive' })
  return entries
}

export interface GroupPanelMenuInput {
  /** 这个分组标题此刻是不是展开着（官方 `Expanded.Value`）。 */
  readonly expanded: boolean
}

/** 49n：分组标题的菜单，只有一项，随展开状态换文字与 id（调用方都当作「点这个标题」）。 */
export function groupPanelMenuEntries(input: GroupPanelMenuInput): ContextMenuEntry[] {
  return input.expanded
    ? [{ kind: 'item', id: 'collapse', label: PANEL_MENU_LABELS.collapse, tone: 'highlighted' }]
    : [{ kind: 'item', id: 'expand', label: PANEL_MENU_LABELS.expand, tone: 'highlighted' }]
}

export interface DifficultyPanelMenuInput {
  /** 这个难度在不在本地收藏库里（`songSelectFavorites.ts`）。 */
  readonly favourited: boolean
  /** 这个难度有没有「已游玩」标记（官方 `LastPlayed != null`）。 */
  readonly played: boolean
  /** 官方 `beatmaps.CanHide(beatmap)`：隐藏后集合里至少还剩一个可见难度。 */
  readonly canHide: boolean
}

export function difficultyPanelMenuEntries(input: DifficultyPanelMenuInput): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [
    { kind: 'item', id: 'play', label: PANEL_MENU_LABELS.play, tone: 'highlighted' },
    { kind: 'spacer' },
    input.favourited
      ? { kind: 'item', id: 'unfavourite', label: PANEL_MENU_LABELS.unfavourite, tone: 'standard' }
      : { kind: 'item', id: 'favourite', label: PANEL_MENU_LABELS.favourite, tone: 'standard' },
    input.played
      ? { kind: 'item', id: 'mark-not-played', label: PANEL_MENU_LABELS.markNotPlayed, tone: 'standard' }
      : { kind: 'item', id: 'mark-played', label: PANEL_MENU_LABELS.markPlayed, tone: 'standard' },
    { kind: 'item', id: 'clear-scores', label: PANEL_MENU_LABELS.clearScores, tone: 'destructive' },
  ]
  if (input.canHide) entries.push({ kind: 'item', id: 'hide', label: PANEL_MENU_LABELS.hide, tone: 'standard' })
  entries.push(...extraDifficultyMenuEntries()) // 渠道扩展点（src/channel/hooks.ts）；没有渠道时为空
  return entries
}
