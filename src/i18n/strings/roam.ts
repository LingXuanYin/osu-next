// #87 漫游（Roam）：主菜单 Play → Roam 的漫游台（`src/screens/roam/RoamStage.svelte`）与结算页的 Next Roam Map。官方没有这个功能，文案全部自写；
// 镜像说明沿用谱面列表的 `listing.notice`（同一批镜像、同样的隐私说明），放在调谐抽屉底部。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/roam.ts'
import ko from '../locales/ko/roam.ts'
import zh from '../locales/zh/roam.ts'

export const RoamStrings = {
  title: msg('roam.title', 'roam'),
  description: msg('roam.description', 'beatmaps picked for you from the mirrors, one after another'),
  close: msg('roam.close', 'Close'),
  endSession: msg('roam.end_session', 'End roam'),
  /** 顶栏里「这几局会带上的 mod」：`{mods}` 是缩写，空格分隔。 */
  modsActive: msg('roam.mods_active', 'Mods: {mods}'),

  // ---- 列表状态 ----
  loading: msg('roam.loading', 'Looking for beatmaps on the mirrors…'),
  loadingMore: msg('roam.loading_more', 'Looking for more…'),
  empty: msg('roam.empty', 'Nothing matched these filters. Try a wider star or length range.'),
  emptyDiagnosis: msg('roam.empty_diagnosis', 'Checked {sets} beatmap sets: {status} had the wrong status, {tags} missed the tags, {diffs} difficulties qualified.'),
  failed: msg('roam.failed', 'The mirrors are not responding right now. Try again in a minute.'),
  retry: msg('roam.retry', 'Try again'),

  // ---- 卡片 ----
  mappedBy: msg('roam.card.mapped_by', 'mapped by {creator}'),
  keys: msg('roam.card.keys', '{keys}K'),
  lnPercent: msg('roam.card.ln', 'LN {percent}%'),
  bpm: msg('roam.card.bpm', '{bpm} BPM'),
  reasonStars: msg('roam.reason.stars', 'Fits your star range'),
  reasonMapper: msg('roam.reason.mapper', 'A mapper you play often'),
  /** #218：没命中谱师和 tag、时长贴着画像里的偏好曲长。 */
  reasonLength: msg('roam.reason.length', 'Matches your usual length'),
  reasonTags: msg('roam.reason.tags', 'Matches your tags'),
  reasonExplore: msg('roam.reason.explore', 'Something new'),
  relaxed: msg('roam.card.relaxed', 'Tags relaxed'),
  stateInLibrary: msg('roam.card.in_library', 'In library'),
  stateSpent: msg('roam.card.spent', 'Played before'),
  stateDownloading: msg('roam.card.downloading', 'Downloading {percent}%'),
  stateDownloadingUnknown: msg('roam.card.downloading_unknown', 'Downloading'),
  stateImporting: msg('roam.card.importing', 'Importing'),
  stateFailed: msg('roam.card.failed', 'Download failed'),
  play: msg('roam.card.play', 'Play'),
  skip: msg('roam.card.skip', 'Skip'),

  // ---- 过滤区 ----
  tabBasic: msg('roam.tab.basic', 'Basic'),
  tabTags: msg('roam.tab.tags', 'Tags'),
  tabPattern: msg('roam.tab.pattern', 'Long notes'),
  tabHistory: msg('roam.tab.history', 'History'),
  filterMode: msg('roam.filter.mode', 'Mode'),
  filterKeys: msg('roam.filter.keys', 'Keys'),
  filterKeysAny: msg('roam.filter.keys_any', 'Any'),
  filterStars: msg('roam.filter.stars', 'Stars'),
  filterSuggest: msg('roam.filter.suggest', 'Suggest from my scores'),
  filterSuggestNone: msg('roam.filter.suggest_none', 'Not enough scores in this mode yet'),
  filterYears: msg('roam.filter.years', 'Years'),
  filterLength: msg('roam.filter.length', 'Length (s)'),
  filterIncludeTags: msg('roam.filter.include_tags', 'Include tags (any one)'),
  filterExcludeTags: msg('roam.filter.exclude_tags', 'Exclude tags'),
  filterTagsPlaceholder: msg('roam.filter.tags_placeholder', 'space-separated, e.g. vocaloid jazz'),
  filterLn: msg('roam.filter.ln', 'Long note ratio'),
  filterLnAny: msg('roam.filter.ln_any', 'Any'),
  filterLnHeavy: msg('roam.filter.ln_heavy', 'Long notes ≥ 20%'),
  filterLnLight: msg('roam.filter.ln_light', 'Long notes ≤ 30%'),
  filterLnOnlyMania: msg('roam.filter.ln_only_mania', 'Long note filters apply to osu!mania only.'),
  filterExploration: msg('roam.filter.exploration', 'Exploration'),
  filterNote: msg('roam.filter.note', 'Changes apply to cards added from now on; cards already shown stay.'),

  // ---- 历史 ----
  historyEmpty: msg('roam.history.empty', 'Nothing yet. Beatmaps you finish by hand show up here.'),
  historyPlayed: msg('roam.history.played', 'Played'),
  historySkipped: msg('roam.history.skipped', 'Skipped'),
  /** #87：漫游电台把它整首放完了。 */
  historyListened: msg('roam.history.listened', 'Listened'),
  historyRecommended: msg('roam.history.recommended', 'Recommended'),
  historyViaRoam: msg('roam.history.via_roam', 'Downloaded by roam'),
  historyOpen: msg('roam.history.open', 'Open in song select'),
  historyRedownload: msg('roam.history.redownload', 'Download again'),

  // ---- 结算页 ----
  nextReady: msg('roam.next.ready', 'Next roam map'),
  nextPreparing: msg('roam.next.preparing', 'Preparing {percent}%'),
  nextPreparingUnknown: msg('roam.next.preparing_unknown', 'Preparing'),
  nextWaiting: msg('roam.next.waiting', 'Starts when ready'),
  nextFailed: msg('roam.next.failed', 'Unavailable, skip it'),
  playFailed: msg('roam.play_failed', 'Could not get this beatmap. It was not added to your library.'),

  // ---- #87 PR-C 漫游台 ----
  stageAutoSubtitle: msg('roam.stage.auto_subtitle', 'stars matched to your scores'),
  previewing: msg('roam.stage.previewing', 'Previewing {time}'),
  previewUnavailable: msg('roam.stage.preview_unavailable', 'Preview unavailable'),
  /** #87 电台：在播的卡还在下载，试听顶着（Q8）。 */
  buffering: msg('roam.stage.buffering', 'Buffering {percent}%'),
  bufferingUnknown: msg('roam.stage.buffering_unknown', 'Buffering'),
  /** #87 电台：整首在放 / 暂停（时间 / 总长）。 */
  onAir: msg('roam.stage.on_air', 'On air {time} / {length}'),
  onAirPaused: msg('roam.stage.on_air_paused', 'Paused {time} / {length}'),
  /** #87 电台：在播的卡下载失败（随后自动换下一张）。 */
  radioFailed: msg('roam.stage.radio_failed', 'Download failed'),
  /** #87 电台的暂停 / 继续按钮（无障碍名）。 */
  radioPause: msg('roam.stage.radio_pause', 'Pause'),
  radioResume: msg('roam.stage.radio_resume', 'Play'),
  /** #87 电台的进度条（无障碍名）。 */
  radioSeek: msg('roam.stage.radio_seek', 'Seek'),
  length: msg('roam.stage.length', 'Length'),
  metricKeys: msg('roam.stage.metric_keys', 'Keys'),
  metricLn: msg('roam.stage.metric_ln', 'Long notes'),
  start: msg('roam.stage.start', 'Play'),
  startDownloading: msg('roam.stage.start_downloading', 'Downloading {percent}%'),
  startDownloadingUnknown: msg('roam.stage.start_downloading_unknown', 'Downloading'),
  startImporting: msg('roam.stage.start_importing', 'Importing'),
  startFailed: msg('roam.stage.start_failed', 'Download failed, try again'),
  another: msg('roam.stage.another', 'Another one'),
  trip: msg('roam.stage.trip', '{count} this trip'),
  tripAverage: msg('roam.stage.trip_average', 'avg {accuracy}'),
  /** #87：状态条上流的位置（本趟玩过、跳过的都算）。 */
  position: msg('roam.stage.position', 'Track {n}'),
  /** #87：开过局、没打到结算就退出的卡（留在台上）。 */
  tried: msg('roam.stage.tried', 'Tried'),
  /** #87：池耗尽时的空状态按钮（打开调谐抽屉）。 */
  relaxFilters: msg('roam.stage.relax_filters', 'Widen the filters'),
  // ---- #87 漫游缓存与保存到曲库 ----
  saveToLibrary: msg('roam.save.to_library', 'Save to library'),
  saving: msg('roam.save.saving', 'Saving…'),
  inLibrary: msg('roam.save.in_library', 'In library'),
  /** 暂停菜单里：导入等到结算页才跑。 */
  saveAfterResults: msg('roam.save.after_results', 'Save after results'),
  saveQueued: msg('roam.save.queued', 'Saves after results'),
  saveFailed: msg('roam.save.failed', 'Could not save this beatmap to your library.'),
  // ---- #87 电台自动（漫游实况局里 Autoplay ↔ 真人）----
  /** 暂停菜单页脚的开关，显示此刻的状态。 */
  radioAutoOn: msg('roam.radio_auto.on', 'Radio auto: on'),
  radioAutoOff: msg('roam.radio_auto.off', 'Radio auto: off'),
  /** RX / AP / AS / CN 下（官方 `ModAutoplay.cs:26` 与这几个 mod 不兼容）。 */
  radioAutoBlocked: msg('roam.radio_auto.blocked', 'Radio auto is unavailable with the current mods'),
  /** 自动在打时游玩区顶部的提示。 */
  radioAutoHint: msg('roam.radio_auto.hint', 'AUTO · press a play key to take over'),
  /** #121：失败演出中、失败层上的提示（按键名 Backspace 另外显示在它前面）。 */
  rewindHint: msg('roam.rewind.hint', 'rewind 10 s and keep playing'),
  /** #121：结算页：这一局回退过（或电台自动在手时 seek 过），不进成绩库。 */
  resultsRewound: msg('roam.results.rewound', 'Rewound · not recorded'),
  /** #135 结算页：从电台当前位置接续开的一局。 */
  resultsResumed: msg('roam.results.resumed', 'Resumed mid-song · not recorded'),
  // ---- #87 D5 / D4：电台自动接过手的一局（结算页、巡航记录）与自动下一张 ----
  /** 结算页页头：混合局的统计只算手打段。 */
  resultsMixed: msg('roam.results.mixed', 'Hand-played {human} / {total} objects (hand-played part only)'),
  /** 结算页页头：整局都是电台自动。 */
  resultsAuto: msg('roam.results.auto', 'Radio · auto'),
  historyAssisted: msg('roam.history.assisted', 'Assisted'),
  historyAuto: msg('roam.history.auto', 'Radio auto'),
  /** 巡航记录里混合局的手打段：手打 X / 总 Y 物件与手打段的准确率。 */
  historyAssist: msg('roam.history.assist', 'hand-played {human}/{total} · {accuracy}'),
  /** 调谐抽屉的开关（Q10）：真人打完的一局，结算页也倒数后自动开下一张。 */
  autoNextAfterHuman: msg('roam.stage.auto_next_after_human', 'Auto next after hand-played results'),
  autoNextAfterHumanHint: msg('roam.stage.auto_next_after_human_hint', 'Runs that end under radio auto always count down 2.5 s; a click stays.'),
  /** #135 调谐抽屉的开关：整曲播放中开始游玩，从电台当前位置接着打。 */
  resumeFromRadio: msg('roam.stage.resume_from_radio', 'Start from where the radio is'),
  resumeFromRadioHint: msg('roam.stage.resume_from_radio_hint', 'While the full song plays, Start picks up at the current position with radio auto in control; press any play key to take over. Such runs are not recorded.'),
  historyRedownloadSave: msg('roam.history.redownload_save', 'Download again and save'),
  cacheLimit: msg('roam.cache.limit', 'Roam cache'),
  cacheLimitValue: msg('roam.cache.limit_value', '{count} sets'),
  cacheLimitNote: msg('roam.cache.limit_note', 'Roam downloads stay here, outside your library, until you save them. The least recently used set goes first.'),
  upNext: msg('roam.stage.up_next', 'Up next'),
  modsNone: msg('roam.stage.mods_none', 'none'),
  tuning: msg('roam.stage.tuning', 'Roam tuning'),
  tuningAuto: msg('roam.stage.tuning_auto', 'auto'),
  tripLog: msg('roam.stage.trip_log', 'Trip log'),
  logoStart: msg('roam.stage.logo_start', 'Play this beatmap'),
  resetDefaults: msg('roam.stage.reset_defaults', 'Reset'),
  closeDrawer: msg('roam.stage.close_drawer', 'Esc'),
  autoStars: msg('roam.stage.auto_stars', 'Match stars to my local scores'),
  autoStarsHint: msg('roam.stage.auto_stars_hint', 'turn auto off to drag the range'),
  autoStarsNoSample: msg('roam.stage.auto_stars_no_sample', 'not enough local scores yet'),
  starRange: msg('roam.stage.star_range', 'Star range'),
  explorationClose: msg('roam.stage.exploration_close', 'Closer to my taste'),
  explorationFar: msg('roam.stage.exploration_far', 'Something different'),
  maniaKeys: msg('roam.stage.mania_keys', 'Mania keys'),
  lnRatio: msg('roam.stage.ln_ratio', 'Long note ratio (LN)'),
  lnHeavy: msg('roam.stage.ln_heavy', 'LN heavy ≥ 20%'),
  lnLight: msg('roam.stage.ln_light', 'Few LNs ≤ 30%'),
  any: msg('roam.stage.any', 'Any'),
  /** #199 调谐抽屉：谱面来源（在线 / 在线加本地 / 仅本地），每一档下面一行说明。 */
  source: msg('roam.stage.source', 'Beatmap source'),
  sourceOnline: msg('roam.stage.source_online', 'Online'),
  sourceMixed: msg('roam.stage.source_mixed', 'Online + local'),
  sourceLocal: msg('roam.stage.source_local', 'Local only'),
  sourceOnlineHint: msg('roam.stage.source_online_hint', 'Beatmaps from the mirrors. Ones already in your library go to the back.'),
  sourceMixedHint: msg('roam.stage.source_mixed_hint', 'Mirror results plus your library. Library beatmaps play right away, no download.'),
  sourceLocalHint: msg('roam.stage.source_local_hint', 'Only beatmaps in your library, with no network requests. Beatmaps never submitted online are left out.'),
  duration: msg('roam.stage.duration', 'Song length'),
  durationShort: msg('roam.stage.duration_short', 'Short'),
  durationMid: msg('roam.stage.duration_mid', '2–4 min'),
  durationLong: msg('roam.stage.duration_long', 'Long'),
  durationShortHint: msg('roam.stage.duration_short_hint', 'up to 2:00'),
  durationLongHint: msg('roam.stage.duration_long_hint', '4:00 and longer'),
  tags: msg('roam.stage.tags', 'Tag leanings'),
  addTag: msg('roam.stage.add_tag', 'Add'),
  addTagPlaceholder: msg('roam.stage.add_tag_placeholder', 'a tag, then Enter'),
  removeTag: msg('roam.stage.remove_tag', 'Remove tag {tag}'),
  tuningNote: msg('roam.stage.tuning_note', 'Saved right away; applies from the next beatmap.'),
  /** #50 D2：登录且官方 Best 进了画像时，调谐抽屉里的一行说明（自写）。 */
  officialNote: msg('roam.stage.official_note', 'Recommendations also draw on {count} of your osu! best scores.'),
  /** #153：漫游台左下常驻的上游引用（LICENSE 第 2 节要求原样保留 OsuRoam 地址）。后面接地址原文与「(MIT)」，都不进翻译表。 */
  upstreamCredit: msg('roam.stage.upstream_credit', 'Recommendation algorithm based on'),
  /** #87 PR-C：漫游台调谐抽屉底部的镜像提示（谱面列表顶部那条的短版：点名镜像、非官方、看得到搜索词与 IP）。 */
  stageNotice: msg('roam.stage.notice', 'Beatmaps come from {mirrors}, unofficial third-party mirrors not run by osu! or ppy. They see your search text and IP address.'),
  /** #133：搜索走 osu! 官方（经本站中转）时的版本。`{search}` 取谱面列表的 `listing.search_official_*` 三种写法之一，`{mirrors}` 是下载会用到的镜像。 */
  stageNoticeOfficial: msg('roam.stage.notice_official', "Search: {search}, through this site's relay. Beatmaps download from {mirrors}, unofficial third-party mirrors not run by osu! or ppy that see your IP address."),
  historyReplay: msg('roam.stage.history_replay', 'Play again'),
  /** #199：本地曲库来的卡在元信息行状态位置的标签（本地没有在线状态）。 */
  stageLocalStatus: msg('roam.stage.local_status', 'Local'),
  modsTitle: msg('roam.stage.mods_title', 'Mods'),
  modsNote: msg('roam.stage.mods_note', 'The same mods as song select; customisation and presets live there.'),
}

registerTranslations({ zh, ja, ko })
