// 33 段 D：结算页（`Results.svelte`、`results/statisticGrid.ts`）的文案，含两张统计图的读屏摘要。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs` 与 `Screens/Ranking/` 里的字面量（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/results.ts'
import ko from '../locales/ko/results.ts'
import zh from '../locales/zh/results.ts'

export const ResultsStrings = {
  /** 视觉上隐藏的 `<h1>`。 */
  heading: msg('results.heading', 'Results'),

  // ---- 成绩卡 ----
  noMods: msg('results.card.no_mods', 'No mods'),
  /** 官方 `ExpandedPanelMiddleContent.cs:184` 的 `mapped by `，名字接在后面。 */
  mappedBy: msg('results.card.mapped_by', 'mapped by'),
  /** 官方 `PlayedOnText.cs:50`：`Played on {0}`。 */
  playedOn: msg('results.card.played_on', 'Played on {date}'),
  /** #17 PR-2：玩家信息条（官方 V2 `ArgonPlayerInfoPanel` 的用户名位置）：本仓没有账号，写「本地成绩」。 */
  localScore: msg('results.card.local_score', 'Local score'),
  accuracy: msg('results.card.accuracy', 'Accuracy'),
  /** 官方 `ComboStatistic` 的表头来自 `BeatmapsetsStrings.ShowScoreboardHeadersCombo`（`Max Combo`）。 */
  maxCombo: msg('results.card.max_combo', 'Max Combo'),

  // ---- 统计区 ----
  statisticsHeading: msg('results.stats.heading', 'Statistics'),
  /** 17q（Refs #17，方案 1.8）：统计面板右上角的「收起」按钮。官方没有这个按钮（只能点卡片或按返回键，`ResultsScreen.cs:425-434`），本仓补的入口，英文自写。 */
  collapseStatistics: msg('results.stats.collapse', 'Collapse'),
  collapseStatisticsTitle: msg('results.stats.collapse_title', 'Collapse the statistics panel and go back to the score card'),
  hitDistributionHeading: msg('results.stats.hit_distribution', 'Hit distribution'),
  /** 官方 `RankingStatisticsStrings.AverageHitErrorTitle` / `UnstableRateTitle`（`RankingStatisticsStrings.cs:15`、`:20`，`latest-20261126`）：官方是本地化字符串，英文原文是缺省，各语言补译文。 */
  averageHitErrorTitle: msg('results.stats.average_hit_error_title', 'Average Hit Error'),
  unstableRateTitle: msg('results.stats.unstable_rate_title', 'Unstable Rate'),
  /** 标题旁的缩写与下面一行说明是本仓的补充（官方没有），可见，不放进悬停提示。 */
  urGloss: msg('results.stats.ur_gloss', 'Standard deviation of hit timing errors x10; lower is steadier'),
  averageErrorAbbr: msg('results.stats.average_error_abbr', 'Mean error'),
  averageErrorGloss: msg('results.stats.average_error_gloss', 'Mean of the hit errors: negative is early, positive is late'),
  timingEmpty: msg('results.stats.timing_empty', 'No timed judgements to count in this run.'),
  heatmapHeading: msg('results.stats.heatmap_heading', 'Hit position heatmap'),
  heatmapEmpty: msg('results.stats.heatmap_empty', 'No circle hit positions to count in this run.'),
  /** #17 PR-3：catch 的接盘位置分布（本仓补的，官方 catch 的统计面板只有 pp 构成图）。 */
  catchHeading: msg('results.stats.catch_heading', 'Catch positions'),
  catchEmpty: msg('results.stats.catch_empty', 'No catch positions to count in this run.'),
  catchCaught: msg('results.stats.catch_caught', 'Caught'),
  catchDropped: msg('results.stats.catch_dropped', 'Dropped'),
  catchAxisCentre: msg('results.stats.catch_axis_centre', 'centre'),
  catchLabel: msg('results.stats.catch_label', 'Catch positions: {caught} of {total} caught{worst}'),
  /** 摘要里跟在后面的一句：漏接最集中的那三分之一。 */
  catchWorst: msg('results.stats.catch_worst', ', most drops on the {side}'),

  // ---- #17 PR-3：评级阶梯与同谱面的本地成绩（本仓补的；个人最佳取自官方 V2 `ArgonTotalScorePanel.cs:136-141`，文字是官方 `ResultsScreenStrings.PersonalBest`） ----
  personalBest: msg('results.context.personal_best', 'Personal best'),
  ladderLabel: msg('results.context.ladder_label', 'Rank ladder: {parts}'),
  ladderReached: msg('results.context.ladder_reached', '{grade} reached'),
  ladderNotReached: msg('results.context.ladder_not_reached', '{grade} not reached'),
  ladderNextAccuracy: msg('results.context.ladder_next_accuracy', '{percent}% more accuracy for {grade}'),
  ladderNextMisses: msg('results.context.ladder_next_misses', 'Accuracy is enough for {grade} - the misses held it back'),
  ladderTop: msg('results.context.ladder_top', 'Top grade'),
  ladderFailed: msg('results.context.ladder_failed', 'Run failed - no grade'),
  historyHeading: msg('results.context.history_heading', 'Other scores on this beatmap'),
  historyMore: msg('results.context.history_more', '+{count} more'),
  historyFirst: msg('results.context.history_first', 'First local score on this beatmap'),
  historyFailed: msg('results.context.history_failed', 'Could not read the local scores'),

  // ---- #17 PR-B：V8 结算页（评级牌、个人最佳增量条、本地成绩卡、命中时序刻度条、全曲连击条；本仓补的，英文自写） ----
  carouselHeading: msg('results.v8.carousel_heading', 'Local scores on this beatmap'),
  standing: msg('results.v8.standing', 'Local #{rank} / {total}'),
  standingUnranked: msg('results.v8.standing_unranked', 'Failed - not ranked'),
  thisPlay: msg('results.v8.this_play', 'This play'),
  newRecord: msg('results.v8.new_record', 'New best'),
  pbPrevious: msg('results.v8.pb_previous', 'Previous best {score}'),
  pbGain: msg('results.v8.pb_gain', '+{delta} new best'),
  pbBelow: msg('results.v8.pb_below', '{delta} to best'),
  pbEqual: msg('results.v8.pb_equal', 'Tied with best'),
  pbFirst: msg('results.v8.pb_first', 'First local score'),
  pbFailed: msg('results.v8.pb_failed', 'Failed run - not compared'),
  statusPerfect: msg('results.v8.status_perfect', 'Perfect'),
  statusFullCombo: msg('results.v8.status_full_combo', 'Full combo'),
  statusMisses: msg('results.v8.status_misses', '{count} MISS'),
  gaugeHeading: msg('results.v8.gauge_heading', 'Hit timing'),
  gaugeWindow: msg('results.v8.gauge_window', '300 window ±{ms} ms'),
  gaugeMean: msg('results.v8.gauge_mean', 'mean {value}'),
  gaugeEarly: msg('results.v8.gauge_early', 'early'),
  gaugeLate: msg('results.v8.gauge_late', 'late'),
  gaugeOnTime: msg('results.v8.gauge_on_time', 'on time'),
  gaugeEdgeEarly: msg('results.v8.gauge_edge_early', '{value} early'),
  gaugeEdgeLate: msg('results.v8.gauge_edge_late', '{value} late'),
  gaugeEmpty: msg('results.v8.gauge_empty', 'No timed hits'),
  gaugeLabel: msg('results.v8.gauge_label', 'Hit timing: UR {ur}, mean {mean}, 300 window ±{window} ms'),
  comboNoBreaks: msg('results.v8.combo_no_breaks', 'No combo breaks'),
  comboBreaks: msg('results.v8.combo_breaks', '{count} breaks'),
  comboFailedAt: msg('results.v8.combo_failed_at', 'Failed at {time}'),
  comboLabel: msg('results.v8.combo_label', 'Combo across the song: {parts}'),
  aimLabel: msg('results.v8.aim_label', 'Hit spread'),
  moreStatistics: msg('results.v8.more_statistics', 'More statistics'),

  // ---- 命中偏差的文字（官方 `RankingStatisticsStrings.Early` / `Late`：`{0:N2} ms early` / `{0:N2} ms late`）----
  offsetEarly: msg('results.offset.early', '{offset} ms early'),
  offsetLate: msg('results.offset.late', '{offset} ms late'),

  // ---- 判定分布图的读屏摘要 ----
  histogramLabel: msg('results.histogram.label', 'Hit distribution: {parts}'),
  histogramTotal: msg('results.histogram.total', '{total} hits'),
  histogramEarlyLate: msg('results.histogram.early_late', '{early}% early, {late}% late'),
  histogramUr: msg('results.histogram.ur', 'UR {value}'),
  histogramAverageError: msg('results.histogram.average_error', 'mean error {value}'),
  /** 摘要里各项之间的分隔。 */
  listSeparator: msg('results.list_separator', ', '),

  // ---- 命中位置热力图的读屏摘要 ----
  heatmapLabelEmpty: msg('results.heatmap.label_empty', 'Hit position heatmap: no circle hits to count'),
  heatmapLabel: msg(
    'results.heatmap.label',
    'Hit position heatmap: {total} circle hits, {percent}% inside the hit zone, densest {where}',
  ),
  heatmapCentre: msg('results.heatmap.centre', 'in the centre'),
  /** 竖向与横向两个方向词各占一个槽，任一为空；句式决定先后与连接（英文 `towards the top left`，中文 `偏上左`，日文 `左上寄り`）。多余的空白由调用方折叠。 */
  heatmapOffCentre: msg('results.heatmap.off_centre', 'towards the {vertical} {horizontal}'),
  directionTop: msg('results.direction.top', 'top'),
  directionBottom: msg('results.direction.bottom', 'bottom'),
  directionLeft: msg('results.direction.left', 'left'),
  directionRight: msg('results.direction.right', 'right'),

  // ---- 数据带小条的判定名（#17 PR-B）：官方 `GetDisplayNameForHitResult` 的显示名（`resultsBreakdown.ts` 的 NAME_OVERRIDES，英文小写）本地化；英文用正常大小写，不转大写 ----
  statSliderTick: msg('results.stat.slider_tick', 'Slider tick'),
  statSliderEnd: msg('results.stat.slider_end', 'Slider end'),
  statSpinnerSpin: msg('results.stat.spinner_spin', 'Spinner spin'),
  statSpinnerBonus: msg('results.stat.spinner_bonus', 'Spinner bonus'),
  statDrumTick: msg('results.stat.drum_tick', 'Drum tick'),
  statBonus: msg('results.stat.bonus', 'Bonus'),
  statLargeDroplet: msg('results.stat.large_droplet', 'Large droplet'),
  statSmallDroplet: msg('results.stat.small_droplet', 'Small droplet'),
  statBanana: msg('results.stat.banana', 'Banana'),

  // ---- 底栏 ----
  replay: msg('results.bar.replay', 'Replay'),
  replayTitle: msg('results.bar.replay_title', 'Watch the replay of this run'),
  replayUnavailableTitle: msg('results.bar.replay_unavailable_title', 'This run has no replay to watch'),
  retry: msg('results.bar.retry', 'Retry'),
  retryTitle: msg('results.bar.retry_title', 'Start over with the same beatmap and the same mods'),
  back: msg('results.bar.back', 'Back to song select'),
}

registerTranslations({ zh, ja, ko })
