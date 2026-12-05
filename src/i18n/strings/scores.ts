// 33 段 B：本地成绩（`src/scores/`：排行榜卡片与清单、确认框、右键菜单、评级小牌、成绩详情的说明、成绩卡的日期文字）的文案。
// 形状见 `strings/shell.ts`。英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs`（出处写在条目上），没有的自写。
// 单复数：官方用 `{0} match|{0} matches` 这种 `PluralisableString`；本仓的 `msg` 没有复数，就是两条 key（`…One` / `…Many`），调用方按个数挑，
// zh / ja / ko 没有单复数，两条写成同一句。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/scores.ts'
import ko from '../locales/ko/scores.ts'
import zh from '../locales/zh/scores.ts'

export const ScoresStrings = {
  // ---- 确认框（`ConfirmDialog.svelte`；缺省的确认 / 取消钮，调用方不传 `confirmLabel` / `cancelLabel` 时用）----
  confirmOk: msg('scores.confirm.ok', 'OK'),
  confirmCancel: msg('scores.confirm.cancel', 'Cancel'),
  /** 危险钮的文字：确认钮标签接「按住确认」（官方 `HoldToConfirmContainer`）。 */
  confirmHold: msg('scores.confirm.hold_to_confirm', '{label} (hold to confirm)'),

  // ---- 排行榜（`LeaderboardPanel.svelte`；官方 `LeaderboardStrings`、`BeatmapLeaderboardWedge`）----
  sortCaption: msg('scores.leaderboard.sort_caption', 'Sort'), // 官方 `LeaderboardStrings.Sort`
  sortLabel: msg('scores.leaderboard.sort_label', 'Score sort'),
  sortDate: msg('scores.leaderboard.sort_date', 'Date'), // 官方 `LeaderboardStrings.Date`
  sortScore: msg('scores.leaderboard.sort_score', 'Score'), // 官方 `LeaderboardStrings.Score`
  statCombo: msg('scores.leaderboard.stat_combo', 'COMBO'), // 官方 `BeatmapLeaderboardScore.cs:327`：`BeatmapsetsStrings.ShowScoreboardHeadersCombo.ToUpper()`
  statAccuracy: msg('scores.leaderboard.stat_accuracy', 'ACCURACY'), // 官方 `:329`
  retrieving: msg('scores.leaderboard.retrieving', 'Retrieving local scores'),
  emptyTitle: msg('scores.leaderboard.empty_title', 'No records yet!'), // 官方 `LeaderboardStrings.NoRecordsYet`
  emptyCaption: msg('scores.leaderboard.empty_caption', 'Finished plays appear here, sorted by date or score'),
  cardTitle: msg('scores.leaderboard.card_title', '{date} · Click to view the details of this score'),
  // 选歌页「清空本地成绩」确认框（`SongSelect.svelte`）使用，不属于排行榜面板。
  clearTitle: msg('scores.leaderboard.clear_title', 'Clear local scores?'),
  clearConfirm: msg('scores.leaderboard.clear_confirm', 'Clear'),
  menuLabel: msg('scores.leaderboard.menu_label', 'Score actions'),
  deleteTitle: msg('scores.leaderboard.delete_title', 'Delete this score?'),
  deleteMessage: msg('scores.leaderboard.delete_message', 'This will delete this local score ({score} points, {accuracy}). This cannot be undone.'),
  deleteConfirm: msg('scores.leaderboard.delete_confirm', 'Delete'),

  // ---- 成绩卡右键菜单（`scoreContextMenu.ts`；官方 `SongSelectStrings.UseTheseMods` / `WatchReplay`，删除是 osu-resources 的 `ButtonsDelete`）----
  menuUseMods: msg('scores.menu.use_mods', 'Use these mods'),
  menuWatchReplay: msg('scores.menu.watch_replay', 'Watch replay'),
  menuDelete: msg('scores.menu.delete', 'Delete'),

  // ---- 评级小牌的可读名称（`rankBadgeStyle.ts`；银色的 XH、SH 字母与普通的一样，只靠颜色区分，所以名称里写出来）----
  rankAria: msg('scores.rank.aria', 'Rank {letter}'),
  rankAriaSilver: msg('scores.rank.aria_silver', 'Rank {letter} (silver)'),

  // ---- 成绩详情页算不出统计时的说明（`scoreDetail.ts`；本项目自写，官方那句「看回放后可用」在回放缺失或放不下去时不成立）----
  statsUnavailable: msg(
    'scores.detail.stats_unavailable',
    '{reason}, so judgement counts, hit distribution, UR and hit positions cannot be calculated. Score, accuracy, max combo, rank and mods are the values stored with the record.',
  ),
  // 48o：记录里存了判定计数时的版本（判定计数照常显示，只有靠命中事件的统计算不出来）。
  statsUnavailableCountsStored: msg(
    'scores.detail.stats_unavailable_counts_stored',
    '{reason}, so hit distribution, UR and hit positions cannot be calculated. Judgement counts, score, accuracy, max combo, rank and mods are the values stored with the record.',
  ),
  // #50 D2：官方成绩的版本（数值来自 osu!，不是本机存档）。
  statsUnavailableOnline: msg(
    'scores.detail.stats_unavailable_online',
    '{reason}, so hit distribution, UR and hit positions cannot be calculated. Judgement counts, score, accuracy, max combo, rank and mods come from osu!.',
  ),
  reasonBeatmapMissing: msg('scores.detail.reason_beatmap_missing', 'The original data of this difficulty cannot be found in the library, so it cannot be re-simulated'),
  reasonReplayMissing: msg('scores.detail.reason_replay_missing', 'The replay data of this score cannot be found, so it cannot be re-simulated'),
  reasonResimFailed: msg('scores.detail.reason_resim_failed', 'The replay of this score does not match the beatmap, so re-simulation failed'),
  /** #50 D2：从官方榜点开的成绩，本机没有它的回放（自写）。 */
  reasonOnlineScore: msg('scores.detail.reason_online_score', 'This is an osu! online score and there is no replay of it on this device'),

  // ---- #50 D2：选歌页官方榜（范围「全球」）。官方有原文的照官方英文（出处写在条目上），其余自写 ----
  scopeCaption: msg('scores.leaderboard.scope_caption', 'Scope'), // 官方 `BeatmapLeaderboardWedgeStrings.Scope`
  scopeLabel: msg('scores.leaderboard.scope_label', 'Leaderboard scope'),
  scopeGlobal: msg('scores.leaderboard.scope_global', 'Global'), // 官方 `BeatmapLeaderboardWedgeStrings.Global`
  onlineRetrieving: msg('scores.online.retrieving', 'Retrieving scores'),
  onlineSignIn: msg('scores.online.sign_in', 'Please sign in to view online leaderboards!'), // 官方 `LeaderboardStrings.PleaseSignInToViewOnlineLeaderboards`
  onlineSignInCaption: msg('scores.online.sign_in_caption', 'Click to open the sign-in panel'),
  onlineBeatmapUnavailable: msg('scores.online.beatmap_unavailable', 'Leaderboards are not available for this beatmap!'), // 官方 `LeaderboardStrings.LeaderboardsAreNotAvailableForThisBeatmap`
  onlineBeatmapUnavailableCaption: msg('scores.online.beatmap_unavailable_caption', 'This difficulty has no osu! beatmap id (imported locally or not submitted)'),
  onlineNotSupporter: msg('scores.online.not_supporter', 'Please invest in an osu!supporter tag to view this leaderboard!'), // 官方 `LeaderboardStrings.PleaseInvestInAnOsuSupporterTagToViewThisLeaderboard`
  onlineNotSupporterCaption: msg('scores.online.not_supporter_caption', 'Filtering the global leaderboard by mods needs osu!supporter. Turn off Selected Mods to see all scores.'),
  onlineUnavailable: msg('scores.online.unavailable', "Couldn't fetch scores!"), // 官方 `LeaderboardStrings.CouldntFetchScores`
  onlineUnavailableCaption: msg('scores.online.unavailable_caption', 'osu! is temporarily unavailable. Select the beatmap again later to retry.'),
  onlineEmptyTitle: msg('scores.online.empty_title', 'No records yet!'), // 官方 `LeaderboardStrings.NoRecordsYet`
  onlineEmptyCaption: msg('scores.online.empty_caption', 'Nobody has set a score on this beatmap yet'),
  personalBest: msg('scores.online.personal_best', 'Personal Best'), // 官方 `BeatmapLeaderboardWedgeStrings.PersonalBest`
  personalBestWithPosition: msg('scores.online.personal_best_position', 'Personal Best (#{position} of {total})'), // 官方 `BeatmapLeaderboardWedgeStrings.PersonalBestWithPosition`

  // ---- 成绩卡的日期文字（`scoreTimeLabel.ts`；官方 `TimeDisplayExtensions.ToShortRelativeTime` 的英文简写：`5 secs` / `3 mins` / `2 hrs` / `2dys` / `3mos` / `2yrs`）----
  timeJustNow: msg('scores.time.just_now', 'just now'),
  timeSecondsOne: msg('scores.time.seconds_one', '{count} sec'),
  timeSecondsMany: msg('scores.time.seconds_many', '{count} secs'),
  timeMinutesOne: msg('scores.time.minutes_one', '{count} min'),
  timeMinutesMany: msg('scores.time.minutes_many', '{count} mins'),
  timeHoursOne: msg('scores.time.hours_one', '{count} hr'),
  timeHoursMany: msg('scores.time.hours_many', '{count} hrs'),
  timeDaysOne: msg('scores.time.days_one', '{count}dy'),
  timeDaysMany: msg('scores.time.days_many', '{count}dys'),
  timeMonthsOne: msg('scores.time.months_one', '{count}mo'),
  timeMonthsMany: msg('scores.time.months_many', '{count}mos'),
  timeYearsOne: msg('scores.time.years_one', '{count}yr'),
  timeYearsMany: msg('scores.time.years_many', '{count}yrs'),

  // ---- 绝对日期（官方悬停提示 `d MMMM yyyy HH:mm`，24 小时制开关为假时 `d MMMM yyyy h:mm tt`，`BeatmapLeaderboardScore.Tooltip.cs:230`、`PlayedOnText.cs:50`）----
  dateLong: msg('scores.date.long', '{day} {month} {year}'),
  dateTime24: msg('scores.date.time_24', '{date} {hour}:{minute}'),
  dateTime12: msg('scores.date.time_12', '{date} {hour}:{minute} {period}'),
  dateAm: msg('scores.date.am', 'AM'),
  datePm: msg('scores.date.pm', 'PM'),
  month1: msg('scores.date.month_1', 'January'),
  month2: msg('scores.date.month_2', 'February'),
  month3: msg('scores.date.month_3', 'March'),
  month4: msg('scores.date.month_4', 'April'),
  month5: msg('scores.date.month_5', 'May'),
  month6: msg('scores.date.month_6', 'June'),
  month7: msg('scores.date.month_7', 'July'),
  month8: msg('scores.date.month_8', 'August'),
  month9: msg('scores.date.month_9', 'September'),
  month10: msg('scores.date.month_10', 'October'),
  month11: msg('scores.date.month_11', 'November'),
  month12: msg('scores.date.month_12', 'December'),
}

registerTranslations({ zh, ja, ko })
