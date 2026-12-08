// #31 谱面列表浮层（`src/shell/BeatmapListingOverlay.svelte`）与镜像下载（`src/mirror/`）的文案。
// 官方有同名界面元素的取自官方英文（`NamedOverlayComponentStrings.BeatmapListingDescription` 等），其余自写；术语沿用官方：Has Leaderboard、Pending、WIP……

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/listing.ts'
import ko from '../locales/ko/listing.ts'
import zh from '../locales/zh/listing.ts'

export const ListingStrings = {
  // ---- 工具栏按钮与悬停说明（官方 `ToolbarBeatmapListingButton`：标题 beatmap listing，说明 `NamedOverlayComponentStrings.cs:13`）----
  toolbarListingTooltip: msg('listing.toolbar.tooltip', 'beatmap listing'),
  toolbarListingTooltipSub: msg('listing.toolbar.tooltip_sub', 'browse for new beatmaps'),

  // ---- 浮层头部与提示条 ----
  title: msg('listing.title', 'beatmap listing'),
  description: msg('listing.description', 'browse for new beatmaps'),
  close: msg('listing.close', 'Close'),
  /** 常驻提示条：说明这是非官方的第三方镜像，并点名正在用的那一个。 */
  notice: msg('listing.notice', 'Unofficial third-party beatmap mirrors, not run by osu! or ppy. Search: {mirror}. Downloads: {downloads}. The mirrors can see your search text and IP address.'),
  /** 还没发出第一次搜索时提示条里「正在用的镜像」的写法。 */
  noticeUndecided: msg('listing.notice_undecided', 'Mino (catboy.best) or osu.direct'),
  /** #133：搜索走 osu! 官方（经本站中转）时的提示条：`{search}` 是下面两种写法之一，下载仍点名镜像并说明非官方。 */
  noticeOfficial: msg('listing.notice_official', "Search: {search}, through this site's relay. Downloads: {downloads}, unofficial third-party beatmap mirrors not run by osu! or ppy; the mirrors can see your IP address."),
  searchOfficialAuto: msg('listing.search_official_auto', 'osu! official (mirrors if it fails)'),
  searchOfficialOnly: msg('listing.search_official_only', 'osu! official'),
  /** 漫游调谐抽屉：锁定官方但没登录。 */
  searchOfficialSignIn: msg('listing.search_official_sign_in', 'osu! official (sign in first)'),

  // ---- 搜索与筛选 ----
  searchPlaceholder: msg('listing.search_placeholder', 'type in keywords...'),
  /** #192：手机竖屏收起筛选行的开关。 */
  filterToggle: msg('listing.filter_toggle', 'Filters'),
  filterMode: msg('listing.filter.mode', 'Mode'),
  filterStatus: msg('listing.filter.status', 'Status'),
  filterAny: msg('listing.filter.any', 'Any'),
  statusLeaderboard: msg('listing.status.leaderboard', 'Has Leaderboard'),
  statusRanked: msg('listing.status.ranked', 'Ranked'),
  statusQualified: msg('listing.status.qualified', 'Qualified'),
  statusLoved: msg('listing.status.loved', 'Loved'),
  statusPending: msg('listing.status.pending', 'Pending'),
  statusWip: msg('listing.status.wip', 'WIP'),
  statusGraveyard: msg('listing.status.graveyard', 'Graveyard'),
  /** 卡片上的状态药丸（官方 `BeatmapSetOnlineStatus` 的写法，approved 与 ranked 同属 Ranked 一族，单列一档）。 */
  pillApproved: msg('listing.pill.approved', 'Approved'),

  // ---- 镜像与下载偏好 ----
  /** #122：浏览源（搜索 / 列表）与下载源分开设。 */
  browseMirrorLabel: msg('listing.mirror.browse_label', 'Search'),
  downloadMirrorLabel: msg('listing.mirror.download_label', 'Download'),
  mirrorAuto: msg('listing.mirror.auto', 'Automatic (random)'),
  /** #136：浏览源的「自动」在中转启用且已登录时先走官方、失败退回镜像（`browseAutoLabel`）。 */
  mirrorAutoOfficialFirst: msg('listing.mirror.auto_official_first', 'Automatic (osu! first)'),
  mirrorMino: msg('listing.mirror.mino', 'Mino (catboy.best)'),
  mirrorOsuDirect: msg('listing.mirror.osudirect', 'osu.direct'),
  /** #133：锁定官方搜索（只在中转启用时出现在浏览源下拉框里）。 */
  mirrorOfficial: msg('listing.mirror.official', 'osu! (official)'),
  noVideo: msg('listing.no_video', 'Download without video'),
  /** 锁定了 osu.direct 又选了「无视频」：它没有无视频版，明说。 */
  lockedNoVideoUnavailable: msg('listing.locked_no_video_unavailable', 'osu.direct has no no-video version, so sets with a video download with it included.'),

  // ---- 结果区状态 ----
  searching: msg('listing.searching', 'Searching…'),
  noResults: msg('listing.no_results', 'No beatmaps found'),
  loadingMore: msg('listing.loading_more', 'Loading more…'),
  offline: msg('listing.offline', 'You appear to be offline. Local play is not affected.'),
  retry: msg('listing.retry', 'Retry'),
  /** 搜索换了镜像：`{failed}` 没连上，已换成 `{next}`。 */
  searchSwitched: msg('listing.search_switched', '{failed} did not respond, switched to {next}.'),
  /** 搜索：所有候选镜像都没回应。 */
  searchFailed: msg('listing.search_failed', 'No mirror answered ({mirrors}). Local play is not affected.'),
  /** #133 锁定官方时官方没有响应。 */
  searchFailedOfficial: msg('listing.search_failed_official', 'osu! search did not answer. Local play is not affected.'),
  /** #133 锁定官方、没登录：官方 `OnlineOverlay` 的登录占位（`OnlineOverlay.cs:31` 的 "Sign in to view the {title}"），点了打开登录浮层。 */
  signInRequired: msg('listing.sign_in_required', 'Sign in to view the beatmap listing'),
  signInRequiredCaption: msg('listing.sign_in_required_caption', 'Search is set to osu! (official). Click to open the sign-in panel.'),
  /** 只剩 SayoBot 的最小搜索：没有难度与星级。 */
  searchMinimal: msg('listing.search_minimal', 'Showing SayoBot results only: no difficulty list or star rating.'),

  // ---- 卡片 ----
  byArtist: msg('listing.card.by_artist', 'by {artist}'),
  mappedBy: msg('listing.card.mapped_by', 'mapped by {creator}'),
  video: msg('listing.card.video', 'Video'),
  coverAlt: msg('listing.card.cover_alt', 'Cover of {title}'),
  difficulties: msg('listing.card.difficulties', '{count} difficulties'),
  download: msg('listing.card.download', 'Download'),
  downloadNoVideo: msg('listing.card.download_no_video', 'Download without video'),
  downloadVideo: msg('listing.card.download_video', 'Download with video'),
  queued: msg('listing.card.queued', 'Waiting for the previous download…'),
  downloading: msg('listing.card.downloading', 'Downloading…'),
  importing: msg('listing.card.importing', 'Importing…'),
  inLibrary: msg('listing.card.in_library', 'Already in your library'),
  /** 卡片上按钮下面的一行小字：已经在库里（下完之后、或本来就有）。 */
  inLibraryShort: msg('listing.card.in_library_short', 'In library'),
  /** 库里已有卡片上那个按钮的名字：既说明状态，也说明点了去哪（官方 `CommonStrings.GoToBeatmap`，`CommonStrings.cs:225`）。 */
  inLibraryGoTo: msg('listing.card.in_library_go_to', 'Already in your library, go to beatmap'),
  /** 试听按钮的固定名称（播放状态由 aria-pressed 表达）。 */
  previewLabel: msg('listing.card.preview_label', 'Preview'),
  previewPlay: msg('listing.card.preview_play', 'Play preview'),
  previewStop: msg('listing.card.preview_stop', 'Stop preview'),
  previewFailed: msg('listing.card.preview_failed', 'The preview could not be played'),

  // ---- 下载通知与卡片上的说明（`src/mirror/downloadManager.ts`）----
  notifyDownloading: msg('listing.notify.downloading', 'Downloading {name}'),
  /** 换了镜像：`{failed}` 失败了，正在试 `{next}`。 */
  switching: msg('listing.notify.switching', '{failed} failed, trying {next}.'),
  /** #199：瞬时失败后自动重试的等待说明（`{seconds}` 秒后开始第 `{attempt}` 轮，共 `{total}` 轮）。 */
  retrying: msg('listing.notify.retrying', 'The connection was interrupted. Retrying in {seconds}s ({attempt}/{total}).'),
  noteIncludesVideo: msg('listing.notify.note_includes_video', '{mirror} has no no-video version, so this download includes the video and is larger.'),
  noteVerySlow: msg('listing.notify.note_very_slow', '{mirror} is very slow, this may take several minutes.'),
  noteNoVideoUnavailable: msg('listing.notify.note_no_video_unavailable', '{mirror} has no no-video version, so this download includes the video.'),
  /** 卡片上那一行的短版（完整的在通知卡里）。 */
  downloadFailedShort: msg('listing.notify.download_failed_short', '{mirrors} did not respond'),
  downloadFailed: msg('listing.notify.download_failed', 'Could not download {name}: {mirrors} did not respond.'),
}

registerTranslations({ zh, ja, ko })
