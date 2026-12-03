// #87 漫游（Roam）：主菜单 Play → Roam 的推荐浮层（`src/shell/RoamOverlay.svelte`）与结算页的 Next Roam Map。官方没有这个功能，文案全部自写；
// 镜像提示条沿用谱面列表的 `listing.notice`（同一批镜像、同样的隐私说明）。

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
  historyEmpty: msg('roam.history.empty', 'Nothing yet. Played and skipped beatmaps show up here.'),
  historyPlayed: msg('roam.history.played', 'Played'),
  historySkipped: msg('roam.history.skipped', 'Skipped'),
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
}

registerTranslations({ zh, ja, ko })
