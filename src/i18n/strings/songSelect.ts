// 33 段 B：选歌页（`src/screens/SongSelect.svelte`、`songSelect*.ts`、`StarRangeSlider.svelte`）的文案。形状见 `strings/shell.ts`；本地成绩（排行榜、确认框、成绩菜单）在 `strings/scores.ts`。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/SongSelectStrings.cs`、`BeatmapCarouselFilterGroupingStrings.cs`、`BeatmapStatisticStrings.cs`、`LeaderboardStrings.cs`
// （出处写在条目上），没有的自写。单复数：见 `strings/scores.ts` 头注释（`…One` / `…Many` 两条 key）。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/songSelect.ts'
import ko from '../locales/ko/songSelect.ts'
import zh from '../locales/zh/songSelect.ts'

export const SongSelectStrings = {
  pageTitle: msg('songSelect.page.title', 'Song Select'),
  importOszAria: msg('songSelect.page.import_osz_aria', 'Import local .osz beatmaps'),
  importFolderAria: msg('songSelect.page.import_folder_aria', 'Import a local beatmap folder'),
  closeFooterPanel: msg('songSelect.page.close_footer_panel', 'Close footer panel'),
  logoStartAria: msg('songSelect.page.logo_start_aria', 'Start the selected difficulty'),
  unknown: msg('songSelect.page.unknown', 'Unknown'), // 官方 `SongSelectStrings.StatusUnknown`
  back: msg('songSelect.page.back', 'Back'), // 官方 `CommonStrings.Back`
  close: msg('songSelect.page.close', 'Close'),
  // #192：手机版式的筛选钮与筛选抽屉、竖屏页脚的「开始游玩」钮、Mods 钮上的数量角标。
  filterToggle: msg('songSelect.page.filter_toggle', 'Filter'),
  filterSheetTitle: msg('songSelect.page.filter_sheet_title', 'Sort & filter'),
  footerPlay: msg('songSelect.page.footer_play', 'Play'),
  modsCountAria: msg('songSelect.page.mods_count_aria', '{count} mods selected'),

  // ---- 排序 / 分组下拉（官方 `SortMode` / `GroupMode` 的 `LocalisableDescription`：`SongSelectStrings.Title` 等）----
  sortAria: msg('songSelect.filter.sort_aria', 'Sort'), // 官方 `SongSelectStrings.Sort`
  groupAria: msg('songSelect.filter.group_aria', 'Group'), // 官方 `SongSelectStrings.Group`
  sortTitle: msg('songSelect.filter.sort_title', 'Title'),
  sortArtist: msg('songSelect.filter.sort_artist', 'Artist'),
  sortCreator: msg('songSelect.filter.sort_creator', 'Author'),
  sortSource: msg('songSelect.filter.sort_source', 'Source'),
  sortDifficulty: msg('songSelect.filter.sort_difficulty', 'Difficulty'),
  sortBpm: msg('songSelect.filter.sort_bpm', 'BPM'),
  sortLength: msg('songSelect.filter.sort_length', 'Length'),
  sortDateAdded: msg('songSelect.filter.sort_date_added', 'Date Added'),
  sortLastPlayed: msg('songSelect.filter.sort_last_played', 'Last Played'),
  groupNone: msg('songSelect.filter.group_none', 'None'),
  groupArtist: msg('songSelect.filter.group_artist', 'Artist'),
  groupCreator: msg('songSelect.filter.group_creator', 'Author'),
  groupDifficulty: msg('songSelect.filter.group_difficulty', 'Difficulty'),
  groupBpm: msg('songSelect.filter.group_bpm', 'BPM'),
  groupLength: msg('songSelect.filter.group_length', 'Length'),
  groupTitle: msg('songSelect.filter.group_title', 'Title'),
  groupFavourites: msg('songSelect.filter.group_favourites', 'Favourites'),
  groupLastPlayed: msg('songSelect.filter.group_last_played', 'Last Played'),
  groupSource: msg('songSelect.filter.group_source', 'Source'),
  groupDateAdded: msg('songSelect.filter.group_date_added', 'Date Added'),
  // 官方 `SongSelectStrings.RankAchieved`（"Rank Achieved"）；「Keys」是 mania 的 `VariantDescription`（`ManiaRuleset.cs:332`），官方就是不翻译的字面量。
  groupRankAchieved: msg('songSelect.filter.group_rank_achieved', 'Rank Achieved'),
  groupKeyCount: msg('songSelect.filter.group_key_count', 'Keys'),
  sortAscending: msg('songSelect.filter.sort_ascending', 'Ascending'),
  sortDescending: msg('songSelect.filter.sort_descending', 'Descending'),

  // ---- 分组标题（`songSelectFilter.ts`；官方 `BeatmapCarouselFilterGroupingStrings`）----
  groupNever: msg('songSelect.group.never', 'Never'),
  groupToday: msg('songSelect.group.today', 'Today'),
  groupYesterday: msg('songSelect.group.yesterday', 'Yesterday'),
  groupLastWeek: msg('songSelect.group.last_week', 'Last week'),
  groupLastMonth: msg('songSelect.group.last_month', 'Last month'),
  groupMonthsAgoOne: msg('songSelect.group.months_ago_one', '{count} month ago'),
  groupMonthsAgoMany: msg('songSelect.group.months_ago_many', '{count} months ago'),
  groupOverMonthsAgo: msg('songSelect.group.over_months_ago', 'Over {count} months ago'),
  groupBelowStars: msg('songSelect.group.below_stars', 'Below 1 star'), // 官方 `BeatmapCarouselFilterGroupingStrings.BelowStars(1)`
  groupOverStars: msg('songSelect.group.over_stars', 'Over {count} stars'), // 官方 `OverStars(15)`；N 星用下面 `starRangeStarsOne/Many`
  groupOtherSymbols: msg('songSelect.group.other_symbols', 'Other'),
  groupUnsourced: msg('songSelect.group.unsourced', 'Unsourced'), // 官方 `BeatmapCarouselFilterGroupingStrings.Unsourced`
  groupFavourited: msg('songSelect.group.favourited', 'Favourites'),
  groupUnplayed: msg('songSelect.group.unplayed', 'Unplayed'), // 官方 `BeatmapCarouselFilterGroupingStrings.Unplayed`
  // 评级组标题（官方 `RankDisplayGroupDefinition` 标题 = 评级的本地化描述，`BeatmapCarousel.cs:1208`）：字母（SS / S / A…）取 `rankLetter`，不翻译；银色两档的前缀是本仓自写的措辞。
  groupRankSilverSs: msg('songSelect.group.rank_silver_ss', 'Silver SS'),
  groupRankSilverS: msg('songSelect.group.rank_silver_s', 'Silver S'),

  // ---- 筛选栏 ----
  searchLoading: msg('songSelect.filter.search_loading', 'Loading…'),
  searchEmptyLibrary: msg('songSelect.filter.search_empty_library', 'The library is empty; filtering is unavailable'),
  // 49g：占位符照官方只是一句通用的搜索提示（`ShearedSearchTextBox.cs:119`；官方文案在 osu-resources 里，不抄，措辞自写）。键值语法（star>5、bpm:180）不放进占位符：1024×768 下长句会在斜边之前被截。
  searchPlaceholder: msg('songSelect.filter.search_placeholder', 'Search beatmaps'),
  matchesOne: msg('songSelect.filter.matches_one', '{count} match'), // 官方 `SongSelectStrings.MatchesCount`：`{0:#,0} match|{0:#,0} matches`
  matchesMany: msg('songSelect.filter.matches_many', '{count} matches'),
  // 「仅看这一集」提示条：集合名（粗体）夹在前后两段文字之间；两段文字自带与集合名之间的空格（zh / en 有，日文、韩文没有）。官方 `SongSelectStrings.TemporarilyShowingAllBeatmapsIn`。
  scopeBannerPrefix: msg('songSelect.filter.scope_banner_prefix', 'Temporarily showing all difficulties in '),
  scopeBannerSuffix: msg('songSelect.filter.scope_banner_suffix', ''),

  // ---- 星级范围滑块（`StarRangeSlider.svelte`、`songSelectStarRange.ts`；官方 `SongSelectStrings.Stars`、`NoLimit`）----
  starRangeGroup: msg('songSelect.star_range.group', 'Star rating range'),
  starRangeLabel: msg('songSelect.star_range.label', 'Stars'),
  starRangeLower: msg('songSelect.star_range.lower', 'Minimum star rating'),
  starRangeUpper: msg('songSelect.star_range.upper', 'Maximum star rating'),
  starRangeNoLimit: msg('songSelect.star_range.no_limit', 'No limit'),
  starRangeStarsOne: msg('songSelect.star_range.stars_one', '{value} star'),
  starRangeStarsMany: msg('songSelect.star_range.stars_many', '{value} stars'),

  // ---- 轮播（列表状态、面板） ----
  listLoading: msg('songSelect.list.loading', 'Loading beatmap list'),
  emptyLibrary: msg('songSelect.list.empty_library', 'No beatmaps imported yet.'),
  emptyLibraryHint: msg('songSelect.list.empty_library_hint', 'In the footer, open “{options}” and choose “{importOsz}” to pick beatmaps.'),
  // #192：手机版式空库时的首选出路（在线找谱、漫游），导入 .osz 退为次要。
  emptyLibraryHintPhone: msg('songSelect.list.empty_library_hint_phone', 'Find beatmaps online or head to Roam. You can also import .osz files.'),
  emptyLibraryBrowse: msg('songSelect.list.empty_library_browse', 'Browse online beatmaps'),
  emptyLibraryRoam: msg('songSelect.list.empty_library_roam', 'Open Roam'),
  noResults: msg('songSelect.list.no_results', 'No beatmaps match your filter criteria!'), // 官方 `SongSelectStrings.NoMatchingBeatmapsDescription`
  // 120 / B-09：无结果占位（官方 `NoResultsPlaceholder.cs`）。标题 = `SongSelectStrings.NoMatchingBeatmaps`；两条建议照 `:153-182` 的英文原句，`{link}` 是句中可点的那个词。
  noResultsTitle: msg('songSelect.list.no_results_title', 'No matching beatmaps'),
  noResultsTryClearSearch: msg('songSelect.list.no_results_try_clear_search', 'Try {link} your current search criteria.'),
  noResultsClearSearchLink: msg('songSelect.list.no_results_clear_search_link', 'clearing'),
  noResultsTryRemoveStars: msg('songSelect.list.no_results_try_remove_stars', 'Try {link} the {lower} - {upper} star difficulty filter.'),
  noResultsRemoveStarsLink: msg('songSelect.list.no_results_remove_stars_link', 'removing'),
  // 301（本仓自加，官方没有）：当前模式没有谱面、库里有别的模式时的建议。版式照上面的建议段。
  noResultsTrySwitchMode: msg('songSelect.list.no_results_try_switch_mode', 'Try {link} to another game mode.'),
  noResultsSwitchModeLink: msg('songSelect.list.no_results_switch_mode_link', 'switching'),
  spreadAria: msg('songSelect.panel.spread_aria', 'Show only this set'),
  spreadTitle: msg('songSelect.panel.spread_title', 'Show only all difficulties of this beatmap set'),
  favourite: msg('songSelect.panel.favourite', 'Add to favourites'),
  unfavourite: msg('songSelect.panel.unfavourite', 'Remove from favourites'),
  deleteSet: msg('songSelect.panel.delete_set', 'Delete entire beatmap set'),
  panelMenuLabel: msg('songSelect.panel.menu_label', 'Panel actions'),

  // ---- 面板右键菜单（`songSelectPanelMenu.ts`；官方 `SongSelectStrings.RestoreAllHidden` / `MarkAsPlayed` / `RemoveFromPlayed` / `ClearAllLocalScores`、`ButtonSystemStrings.Play`、osu-resources 的 `ButtonsExpand` / `ButtonsHide` / `ButtonsDelete`）----
  menuExpand: msg('songSelect.panel_menu.expand', 'Expand'),
  menuCollapse: msg('songSelect.panel_menu.collapse', 'Collapse'), // 49n：分组标题展开时的菜单项（`WebCommonStrings.ButtonsCollapse`，`PanelGroup.cs:173`）
  menuRestoreAllHidden: msg('songSelect.panel_menu.restore_all_hidden', 'Restore all hidden'),
  menuDelete: msg('songSelect.panel_menu.delete', 'Delete'),
  menuPlay: msg('songSelect.panel_menu.play', 'Play'),
  menuMarkPlayed: msg('songSelect.panel_menu.mark_played', 'Mark as played'),
  menuMarkNotPlayed: msg('songSelect.panel_menu.mark_not_played', 'Remove from played'),
  menuClearScores: msg('songSelect.panel_menu.clear_scores', 'Clear all local scores'),
  menuHide: msg('songSelect.panel_menu.hide', 'Hide'),

  // ---- 详情楔形 ----
  localBadge: msg('songSelect.wedge.local_badge', 'Local beatmap · {mode}'),
  drainTitle: msg('songSelect.wedge.drain_title', 'Playing time {length}'),
  lengthLabel: msg('songSelect.wedge.length_label', 'Length {length}'), // 官方 `SongSelectStrings.Length`
  mapperLabel: msg('songSelect.wedge.mapper_label', 'Mapper {creator}'),
  detailsUnavailable: msg('songSelect.wedge.details_unavailable', 'Details unavailable'),
  detailsLoading: msg('songSelect.wedge.details_loading', 'Loading details…'),
  tabsLabel: msg('songSelect.wedge.tabs_label', 'Beatmap details'),
  tabDetails: msg('songSelect.wedge.tab_details', 'Details'), // 官方 `SongSelectStrings.Details`
  tabRanking: msg('songSelect.wedge.tab_ranking', 'Ranking'), // 官方 `SongSelectStrings.Ranking`
  scopeLocal: msg('songSelect.wedge.scope_local', 'Local'), // 官方 `LeaderboardStrings.Local`
  scopeLocalTitle: msg('songSelect.wedge.scope_local_title', 'This site has no online leaderboard; only scores on this device are shown'),
  selectedMods: msg('songSelect.wedge.selected_mods', 'Selected Mods'),
  selectedModsTitle: msg('songSelect.wedge.selected_mods_title', 'Only show local scores that match the currently selected mods exactly (with no mods selected, only scores without mods are shown)'),
  metaMapper: msg('songSelect.wedge.meta_mapper', 'Mapper'), // 官方 `CommonStrings.Mapper`
  metaSource: msg('songSelect.wedge.meta_source', 'Source'), // 官方 `SongSelectStrings.Source`
  metaUnavailable: msg('songSelect.wedge.meta_unavailable', 'Unavailable'),
  metaLoading: msg('songSelect.wedge.meta_loading', 'Loading…'),
  metaTags: msg('songSelect.wedge.meta_tags', 'Mapper tags'),
  tagsLess: msg('songSelect.wedge.tags_less', 'Show less'),
  tagsMore: msg('songSelect.wedge.tags_more', '{count} more'),
  selectDifficultyHint: msg('songSelect.wedge.select_difficulty_hint', 'Select a difficulty to see its details.'),
  /** 物件统计（`songSelectDetails.ts`）：官方 `BeatmapStatisticStrings`。 */
  statCircles: msg('songSelect.stat.circles', 'Circles'),
  statSliders: msg('songSelect.stat.sliders', 'Sliders'),
  statSpinners: msg('songSelect.stat.spinners', 'Spinners'),
  statHits: msg('songSelect.stat.hits', 'Hits'),
  statDrumrolls: msg('songSelect.stat.drumrolls', 'Drumrolls'),
  statSwells: msg('songSelect.stat.swells', 'Swells'),
  statFruits: msg('songSelect.stat.fruits', 'Fruits'),
  statJuiceStreams: msg('songSelect.stat.juice_streams', 'Juice Streams'),
  statBananaShowers: msg('songSelect.stat.banana_showers', 'Banana Showers'),
  statNotes: msg('songSelect.stat.notes', 'Notes'),
  statHoldNotes: msg('songSelect.stat.hold_notes', 'Hold Notes'),
  /** BPM 区间文字里的「主要」：官方 `SongSelectStrings.MostlyBPM`（`mostly {0}`）。 */
  bpmMostly: msg('songSelect.stat.bpm_mostly', '{low}–{high} (mostly {common})'),

  // ---- 页脚：Mods / Random / Options ----
  mods: msg('songSelect.footer.mods', 'Mods'), // 官方 `SongSelectStrings.Mods`
  random: msg('songSelect.footer.random', 'Random'), // 官方 `SongSelectStrings.Random`
  rewind: msg('songSelect.footer.rewind', 'Rewind'), // 官方 `SongSelectStrings.Rewind`
  options: msg('songSelect.footer.options', 'Options'), // 官方 `SongSelectStrings.Options`
  /** Options 浮层的标题与读屏名称：zh 界面里一直是这段英文，页脚按钮才是「选项」。 */
  optionsHeading: msg('songSelect.footer.options_heading', 'Options'),
  modsHotkeySequential: msg('songSelect.mods.hotkey_sequential', 'Sequential'),
  modsHotkeyClassic: msg('songSelect.mods.hotkey_classic', 'Classic'),
  modsSearchPlaceholder: msg('songSelect.mods.search_placeholder', 'Search mod name / acronym…'),
  modsNoMatch: msg('songSelect.mods.no_match', 'No matching mods.'),
  modsDeselectAll: msg('songSelect.mods.deselect_all', 'Deselect All'), // 官方 `CommonStrings.DeselectAll`
  modsRanked: msg('songSelect.mods.ranked', 'Ranked'), // 官方 `ModSelectOverlayStrings` 的 Ranked / Unranked
  modsUnranked: msg('songSelect.mods.unranked', 'Unranked'),
  modsUnrankedBadge: msg('songSelect.mods.unranked_badge', 'UNRANKED'),
  modsRankedTitle: msg('songSelect.mods.ranked_title', 'Ranked: all of the selected mods can award performance points.'),
  modsUnrankedTitle: msg('songSelect.mods.unranked_title', 'Unranked: some of the selected mods do not award performance points (scores with this mod combination are not recognised officially).'),
  modsScoreMultiplier: msg('songSelect.mods.score_multiplier', 'Score multiplier'),
  modsAttributes: msg('songSelect.mods.attributes', 'Beatmap attributes'),
  /** 49h：页脚 Mods 摘要条放不下 mod 文字时叠在上面的计数（官方 `ModSelectOverlayStrings.Mods`：`{0} mods`，再 `ToUpper()`，`FooterButtonMods.cs:340`）；显示时整串转大写。 */
  modsCount: msg('songSelect.mods.count', '{count} mods'),

  // ---- Options 浮层（官方 `FooterButtonOptions.Popover.cs`、`SoloSongSelect.cs:63-95`）----
  optionsGeneral: msg('songSelect.options.general', 'General'), // 官方 `CommonStrings.General`
  optionsImportOsz: msg('songSelect.options.import_osz', 'Import .osz'),
  optionsImportFolder: msg('songSelect.options.import_folder', 'Import folder'),
  optionsForAllDifficulties: msg('songSelect.options.for_all_difficulties', 'For all difficulties'), // 官方 `SongSelectStrings.ForAllDifficulties`
  optionsForSelectedDifficulty: msg('songSelect.options.for_selected_difficulty', 'For selected difficulty'), // 官方 `SongSelectStrings.ForSelectedDifficulty`
  optionsStartSelected: msg('songSelect.options.start_selected', 'Start selected difficulty'),
  optionsClearCurrentScores: msg('songSelect.options.clear_current_scores', 'Clear all local scores'),
  optionsHideSelected: msg('songSelect.options.hide_selected', 'Hide selected difficulty'),
  optionsNoSelection: msg('songSelect.options.no_selection', 'No difficulty is selected; the general entries are still available.'),

  // ---- 确认框 ----
  clearDialogMessage: msg('songSelect.dialog.clear_message', 'This will delete all local scores for [{version}] ({count} in total). This cannot be undone.'),
  deleteSetTitle: msg('songSelect.dialog.delete_set_title', 'Delete the entire beatmap set?'),
  deleteSetMessage: msg('songSelect.dialog.delete_set_message', '“{filename}”: all of its difficulties will be removed.'),

  // ---- 错误与通知（经通知、错误行显示给玩家的文案）----
  errorCannotHideLast: msg('songSelect.error.cannot_hide_last', "Can't hide the last visible difficulty in this beatmap set"),
  errorReplayMissing: msg('songSelect.error.replay_missing', 'The replay data for this score cannot be found'),
  errorBeatmapRawMissing: msg('songSelect.error.beatmap_raw_missing', 'The raw data of this beatmap cannot be found; it may have been deleted'),
  errorDifficultyNotInArchive: msg('songSelect.error.difficulty_not_in_archive', 'This difficulty is no longer in the archive'),
  errorAudioMissing: msg('songSelect.error.audio_missing', 'The audio file referenced by this beatmap cannot be found'),
  errorNoPlayableObjects: msg('songSelect.error.no_playable_objects', 'This difficulty has no judgeable objects and cannot be played'),
  errorWatchFailed: msg('songSelect.error.watch_failed', 'Failed to replay this score: {error}'),
  errorOpenFailed: msg('songSelect.error.open_failed', 'Failed to open this score: {error}'),
  noAutoplayMod: msg('songSelect.notice.no_autoplay_mod', "The current ruleset doesn't have an autoplay mod available!"), // 官方 `NotificationsStrings.NoAutoplayMod`
}

registerTranslations({ zh, ja, ko })
