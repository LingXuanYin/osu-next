<script lang="ts">
  // #31 谱面列表浮层：官方 `BeatmapListingOverlay`（`osu.Game/Overlays/BeatmapListingOverlay.cs`，`pinned-b11b274d`）的最小子集。
  // 数据来自第三方镜像站（Mino、osu.direct、SayoBot，`src/mirror/`），不是 osu! 官方 API；这是本项目自己加的功能（偏离登记见 `PRODUCT.md`）。
  //
  // 照官方的地方（`file:line`）：
  //   · 浮层是 `FullscreenOverlay`：宽 0.85、顶部对齐、在工具栏下面（`FullscreenOverlay.cs:36-40`）；内容从下方滑入 `MoveToY(0, 800, OutQuint)`、
  //     滑出 `MoveToY(2, 500, In)`（`WaveContainer.cs:15-16,109-125`），浮层本身 `FadeIn(100, OutQuint)`、`FadeOut(500, InQuint)`（`WaveOverlayContainer.cs:37-47`）。
  //     四条斜波浪（`WaveContainer.cs:78-107`）是装饰，第一版不画。
  //   · 搜索区：背景深色、上下内边距 20、左右 50（`WaveOverlayContainer.HORIZONTAL_PADDING`）、文本框与筛选行间距 20、行间距 5、行左右内边距 10
  //     （`BeatmapListingSearchControl.cs:104-143`）；状态行缺省 Leaderboard（`:149`）；输入 500 ms 防抖，其余筛选改变 100 ms（`BeatmapListingFilterControl.cs:211-224`）。
  //   · 结果区：左右内边距 20；卡片间距 10、顶部外边距 15（`BeatmapListingOverlay.cs:80-97,209-218`）；滚到距底 500 以内、且距上次显示超过 500 ms 才取下一页
  //     （`:362-378`）；开始新搜索时停掉试听（`:134`）；没有结果显示 not-found 文案（`:260-293`）。
  //   · 卡片 Normal：345×80、圆角 8、左边 80×80 封面、标题 18 / 艺术家 14 / 谱师 11，底部是状态药丸 + 难度谱，下载时换成 5 高的进度条（`BeatmapCardNormal.cs:30,57-58,71-90`、
  //     `BeatmapCard.cs:24-27`）；下载按钮四态（`DownloadButton.cs:47-90`）；进度条下载是高亮色、导入是黄色（`BeatmapCardDownloadProgressBar.cs:62-77`）。
  //   · 73c 难度谱：每个模式一个图标加一串 5×10 的圆点，点按星级上色（`DifficultySpectrumDisplay.cs:91-211`，取色 `OsuColour.ForStarDifficulty`，即 `songSelectStarColour.ts`）；整套超过 12 个难度就收成图标加个数（`:36,70,168`）。
  //     悬停在底行上 100 ms 后卡片展开（`BeatmapCardExtraInfoRow.cs:48-52`、`BeatmapCardContent.cs:119-133`）：放大 1.03、加高亮边框与阴影（`:135-162`），下面接难度列表（`BeatmapCardNormal.cs:218-225`）：
  //     模式分组、组内星级升序、组间空 4、行里是模式图标 16 + 小号星级胶囊 + 难度名 14（`BeatmapCardDifficultyList.cs:26-100`，胶囊 `StarRatingDisplay.cs:79-139`），高度封顶 200（`ExpandedContentScrollContainer.cs:15`）。
  //     官方的 Normal 卡片和展开内容里都没有曲长，镜像虽然给了 `total_length`，这里也不加。
  //   · 头部：官方的头部在滚动容器里、随内容滚走（`OnlineOverlay.cs:57`，`BeatmapListingOverlay.cs:130` 的注释写着「临时：直到文本框 / 头部改成始终留在屏幕上」），自带一个回到顶部的按钮（`OverlayScrollContainer.cs:46-54`）。
  //     所有者 2026-12-02 要头部与关闭钮一直可达，所以这里用 sticky 头部：偏离官方，但照的是它注释里写的方向。
  //
  // 偏离官方的地方：官方这个浮层要登录才能用（`OnlineOverlay.cs:27-31`、`BeatmapListingFilterControl.cs:217-218`），镜像不要账号，门槛去掉；
  // 没有排序条（两家镜像都没有排序参数）、没有展开卡片 / 其它尺寸、没有 Genre / Language / Extra 等筛选行；常驻提示条、镜像与「无视频」两项偏好是本项目自己加的。
  // #133：登录了 osu! 账号时搜索可以走官方 `beatmapsets/search`（经本站中转；自动 = 先官方、失败走镜像，或在浏览源里锁定官方），规则见 `src/mirror/policy.ts` 头注释。
  //   锁定官方又没登录时，结果区换成官方的登录占位（`OnlineOverlay.cs:31` 的 `OnlineViewContainer` → `LoginPlaceholder`），点了打开登录浮层，不偷偷走镜像。
  //   官方搜索的缺省排序照官方（`officialSearch.ts`）；下载不变，仍只走镜像。

  import { onMount, tick, untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import Dropdown from './Dropdown.svelte'
  import OverlayHeader from './mobile/OverlayHeader.svelte'
  import { phoneLayout } from './phoneLayout.ts'
  import { decidePagination, TIME_BETWEEN_FETCHES_MS } from './listingPagination.ts'
  import RulesetIcon, { RULESET_LABEL } from '../screens/RulesetIcon.svelte'
  import { t, metadataText } from '../i18n/index.ts'
  import { ListingStrings } from '../i18n/strings/listing.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { markKeyConsumedByOverlay } from './overlayGate.ts'
  import { followToolbarTop } from './toolbarFollow.ts'
  import { tweenTo } from './overlayMotion.ts'
  import { inQuad, inQuint, outQuint } from '../design/officialEasing.ts'
  import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { RULESET_IDS } from '../modes/globalRuleset.ts'
  import type { RulesetId } from '../beatmap/types.ts'
  import { SvelteSet } from 'svelte/reactivity'
  import { ADAPTERS, nextCoverUrl, sourceLabel } from '../mirror/adapters.ts'
  import {
    currentDownloadMirrorSetting,
    currentLocalSetIds,
    downloads,
    mirrorClient,
    previews,
    relayStateOf,
    setBrowseMirrorSetting,
    setDownloadMirrorSetting,
    storedBrowseMirrorSetting,
    subscribeLocalSetIds,
  } from '../mirror/appMirror.ts'
  import { browseAutoLabel, effectiveBrowseSetting } from '../mirror/policy.ts'
  import { osuAccount } from '../online/appAccount.ts'
  import { requestLoginOverlay } from './loginOverlayRequest.ts'
  import type { DownloadView } from '../mirror/downloadManager.ts'
  import { presentLocalSet } from '../mirror/appPresent.ts'
  import { difficultyRows, spectrumGroups } from '../mirror/difficultySpectrum.ts'
  import { formatStarRating } from '../screens/songSelectStarRating.ts'
  import { starColour, starTextBand, starTextCss } from '../screens/songSelectStarColour.ts'
  import {
    AllMirrorsFailedError,
    type BrowseSetting,
    type ListingCard,
    type ListingCategory,
    type ListingStatus,
    type MirrorId,
    type MirrorSetting,
    type OfficialCursor,
    type SearchSourceId,
  } from '../mirror/types.ts'

  interface Props {
    /** 开着（官方 `State.Value == Visible`）。关掉之后收起动画走完才从 DOM 撤掉，收起期间 `inert`。 */
    open: boolean
    onClose: () => void
  }
  let { open, onClose }: Props = $props()

  const PAGE_SIZE = 30
  /** 官方：滚到距底 500 以内才取下一页，且距上次显示结果超过 500 ms（`BeatmapListingOverlay.cs:362-378`；常量与判定在 `listingPagination.ts`）。 */
  const TYPING_DEBOUNCE_MS = 500
  const FILTER_DEBOUNCE_MS = 100

  // ---- 查询与结果 ----------------------------------------------------------------------------------------------------
  let text = $state('')
  let ruleset = $state<RulesetId | 'any'>('any')
  let category = $state<ListingCategory>('leaderboard')
  let cards = $state<ListingCard[]>([])
  /** 已向镜像要到的条数（按条数翻页；与去重后的卡片数可能不同）。#133：只算镜像给的，官方给的不算（官方靠游标）。 */
  let fetched = 0
  /** #133 官方源的下一页游标（换查询条件时清零）。 */
  let officialCursor: OfficialCursor | null = null
  /** #133 当前这串结果的第一页 / 上一页来自谁：来自镜像时续页不回到官方（官方的第一页会和镜像结果混在一起）。 */
  let pageSource: SearchSourceId | null = null
  let hasMore = $state(false)
  let searching = $state(false)
  let loadingMore = $state(false)
  let searchMirror = $state<SearchSourceId | null>(null)
  /** #133 锁定官方、没登录：结果区显示登录占位，不发任何请求。 */
  let signInRequired = $state(false)
  let switchedNote = $state<string | null>(null)
  let minimalNote = $state(false)
  let failureText = $state<string | null>(null)
  let controller: AbortController | null = null
  let seq = 0
  let hasSearched = $state(false)
  let lastDisplayedAt = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  /** 翻页重判计时器：冷却内被挡下的翻页条件，到期时再判一次（官方逐帧判，网页补上这两个时刻）。同一时刻至多一个。 */
  let paginationTimer: ReturnType<typeof setTimeout> | null = null

  const mirrorName = (id: MirrorId): string => {
    const a = ADAPTERS[id]
    return a.label === a.host ? a.label : `${a.label} (${a.host})`
  }
  const noticeMirror = $derived(searchMirror === null || searchMirror === 'official' ? t(ListingStrings.noticeUndecided) : mirrorName(searchMirror))

  // ---- #133 账号：中转是否启用、是否已登录（自动模式据此先试官方；浏览源下拉框据此列出官方） ------------------------------
  let accountPhase = $state(osuAccount.snapshot.phase)
  onMount(() => osuAccount.subscribe((snapshot) => (accountPhase = snapshot.phase)))
  const relayState = $derived(relayStateOf(accountPhase))
  const signedIn = $derived(accountPhase === 'signedIn')

  let online = $state(typeof navigator === 'undefined' ? true : navigator.onLine)

  async function search(reset: boolean): Promise<void> {
    // 防抖计时器还在等：text / 筛选已经改了、列表还是旧查询的，这时的偏移接不上，不翻页（等计时器到点，重新从头搜）。
    if (!reset && (searching || loadingMore || !hasMore || failureText !== null || debounceTimer !== null)) return
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    clearPaginationTimer()
    controller?.abort()
    const mine = ++seq
    const ctl = (controller = new AbortController())
    hasSearched = true
    if (reset) {
      previews.stop() // 官方：开始新搜索时停掉试听（`BeatmapListingOverlay.cs:149`）
      collapseNow()
      searching = true
      loadingMore = false
      failureText = null
      switchedNote = null
      minimalNote = false
      signInRequired = false
      fetched = 0
      officialCursor = null
      pageSource = null
    } else {
      loadingMore = true
    }
    // #133 锁定官方、没登录：不发请求（列表不偷偷走镜像）。账号还在探测 / 恢复时先停在「搜索中」，等账号状态定下来再搜（见下面的账号 effect）。
    if (reset && setting === 'official' && !signedIn) {
      if (accountPhase === 'unknown' || accountPhase === 'connecting') return
      cards = []
      hasMore = false
      searching = false
      searchMirror = 'official'
      signInRequired = true
      return
    }
    try {
      const outcome = await mirrorClient.search(
        { text: text.trim(), ruleset, category, offset: fetched, limit: PAGE_SIZE, officialCursor },
        {
          setting,
          signedIn,
          skipOfficial: !reset && pageSource !== 'official',
          signal: ctl.signal,
          onAttempt: (event) => {
            if (mine === seq) searchMirror = event.mirror
          },
        },
      )
      if (mine !== seq) return
      searchMirror = outcome.mirror
      const last = outcome.failures.at(-1)
      switchedNote = last ? t(ListingStrings.searchSwitched, { failed: [...new Set(outcome.failures.map((f) => sourceLabel(f.mirror)))].join(', '), next: sourceLabel(outcome.mirror) }) : null
      minimalNote = outcome.mirror === 'sayobot'
      if (outcome.mirror === 'official') {
        // 官方翻页靠游标：响应没给游标（或这一页是空的）就是到底了（官方 `BeatmapListingFilterControl.cs:249-251`）。
        officialCursor = outcome.officialCursor ?? null
        hasMore = officialCursor !== null && outcome.cards.length > 0
      } else {
        fetched += outcome.cards.length
        hasMore = outcome.cards.length >= PAGE_SIZE
      }
      pageSource = outcome.mirror
      // 新结果里可能有上一页出现过的谱面，镜像也这样（官方同样去重，`BeatmapListingOverlay.cs:129-131`）。
      const known = new Set(reset ? [] : cards.map((c) => c.setId))
      const fresh = outcome.cards.filter((c) => !known.has(c.setId))
      cards = reset ? fresh : [...cards, ...fresh]
      lastDisplayedAt = performance.now()
      // 这一页显示后用户可能已经停在底部、不会再有 scroll 事件：冷却到期时重判一次。
      schedulePaginationCheck(TIME_BETWEEN_FETCHES_MS + 1)
    } catch (error) {
      if (mine !== seq || ctl.signal.aborted) return
      console.error('[listing] search failed', error)
      const failures = error instanceof AllMirrorsFailedError ? error.failures : []
      // #133：锁定官方时会话中途没了（续期被拒）：和没登录一样显示登录占位。
      if (failures.length > 0 && failures.every((f) => f.mirror === 'official' && f.kind === 'signedOut') && cards.length === 0) {
        signInRequired = true
        return
      }
      const official = failures.length > 0 && failures.every((f) => f.mirror === 'official')
      failureText = official ? t(ListingStrings.searchFailedOfficial) : t(ListingStrings.searchFailed, { mirrors: [...new Set(failures.map((f) => sourceLabel(f.mirror)))].join(', ') })
    } finally {
      if (mine === seq) {
        searching = false
        loadingMore = false
      }
    }
  }

  function scheduleSearch(delayMs: number): void {
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void search(true)
    }, delayMs)
  }

  function clearPaginationTimer(): void {
    if (paginationTimer !== null) clearTimeout(paginationTimer)
    paginationTimer = null
  }
  function schedulePaginationCheck(afterMs: number): void {
    clearPaginationTimer()
    paginationTimer = setTimeout(() => {
      paginationTimer = null
      checkPagination()
    }, afterMs)
  }
  /** 判一次要不要翻页（scroll 时、冷却到期时、每页显示后都走这里）。条件见 `decidePagination`。 */
  function checkPagination(): void {
    const el = scrollEl
    if (!open || !el) return
    const decision = decidePagination({
      busy: searching || loadingMore,
      hasMore,
      failed: failureText !== null,
      debouncing: debounceTimer !== null,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: el.scrollTop,
      sinceDisplayedMs: performance.now() - lastDisplayedAt,
    })
    if (decision.kind === 'fetch') void search(false)
    else if (decision.kind === 'later') schedulePaginationCheck(decision.afterMs)
  }
  const onScroll = checkPagination

  // ---- 设置：镜像与「无视频」 -----------------------------------------------------------------------------------------
  // #122：浏览源（搜索）与下载源分开设；下载源没存过时跟着浏览源（`policy.ts` 的 `resolveDownloadMirrorSetting`）。
  // #133：浏览源存的值可以是 `official`；确认没有中转时按自动处理（`effectiveBrowseSetting`）。
  let storedBrowse = $state<BrowseSetting>(storedBrowseMirrorSetting())
  const setting = $derived(effectiveBrowseSetting(storedBrowse, relayState !== 'disabled'))
  let downloadMirrorSetting = $state<MirrorSetting>(currentDownloadMirrorSetting())
  let noVideo = $state(getSetting(SETTINGS_SCHEMA.listingNoVideo))
  /** 下载会用哪些镜像：锁定时只有那一个；自动时在 Mino 与 osu.direct 之间分配（`policy.ts` 的 `planDownload`）。 */
  const noticeDownloads = $derived(downloadMirrorSetting === 'auto' ? `${mirrorName('mino')} / ${mirrorName('osudirect')}` : mirrorName(downloadMirrorSetting))
  onMount(() => {
    const syncMirrors = (): void => {
      storedBrowse = storedBrowseMirrorSetting()
      downloadMirrorSetting = currentDownloadMirrorSetting()
    }
    const offMirror = subscribeSetting(SETTINGS_SCHEMA.listingMirror, syncMirrors)
    const offDownloadMirror = subscribeSetting(SETTINGS_SCHEMA.listingDownloadMirror, syncMirrors)
    const offVideo = subscribeSetting(SETTINGS_SCHEMA.listingNoVideo, (v) => (noVideo = v))
    const setOnline = (): void => {
      online = navigator.onLine
    }
    window.addEventListener('online', setOnline)
    window.addEventListener('offline', setOnline)
    return () => {
      offMirror()
      offDownloadMirror()
      offVideo()
      window.removeEventListener('online', setOnline)
      window.removeEventListener('offline', setOnline)
      if (debounceTimer !== null) clearTimeout(debounceTimer)
      clearPaginationTimer()
      controller?.abort()
      previews.stop()
      clearExpandTimer()
    }
  })

  function onMirrorChange(next: BrowseSetting): void {
    setBrowseMirrorSetting(next)
    scheduleSearch(FILTER_DEBOUNCE_MS)
  }
  function onDownloadMirrorChange(next: MirrorSetting): void {
    setDownloadMirrorSetting(next)
  }
  const MIRROR_OPTIONS = $derived([
    { value: 'auto' as MirrorSetting, label: t(ListingStrings.mirrorAuto) },
    { value: 'mino' as MirrorSetting, label: t(ListingStrings.mirrorMino) },
    { value: 'osudirect' as MirrorSetting, label: t(ListingStrings.mirrorOsuDirect) },
  ])
  /** #133 浏览源多一个「osu!（官方）」，只在中转启用时出现（存着 official、账号还在探测时也列出，免得下拉框头部空着）。下载源没有它：官方下载第三方用不了。 */
  /** #136：浏览源的「自动」在中转启用且已登录时写「官方优先」（`browseAutoLabel`）；下载源的「自动」不变。 */
  const BROWSE_MIRROR_OPTIONS = $derived(
    MIRROR_OPTIONS.map((o) =>
      o.value === 'auto' && browseAutoLabel(relayState === 'enabled', signedIn) === 'officialFirst' ? { ...o, label: t(ListingStrings.mirrorAutoOfficialFirst) } : o,
    ),
  )
  const BROWSE_OPTIONS = $derived<{ value: BrowseSetting; label: string }[]>(
    relayState === 'enabled' || setting === 'official' ? [...BROWSE_MIRROR_OPTIONS, { value: 'official', label: t(ListingStrings.mirrorOfficial) }] : BROWSE_MIRROR_OPTIONS,
  )

  /** #133：账号状态变了（登录、退出、探测完）而列表开着时重新搜一次（自动模式的首选源变了）；关着时作废旧结果，下次打开重搜。 */
  let lastAccountKey = untrack(() => `${signedIn}|${relayState}`)
  $effect(() => {
    const key = `${signedIn}|${relayState}`
    untrack(() => {
      if (key === lastAccountKey) return
      lastAccountKey = key
      if (open && hasSearched) scheduleSearch(FILTER_DEBOUNCE_MS)
      else hasSearched = false
    })
  })

  /** 提示条：搜索此刻走官方（正在试、刚给出结果、或锁定官方）时换成官方的写法，下载仍点名镜像；否则是镜像那一条。 */
  const noticeText = $derived.by(() => {
    const officialNow = searchMirror === 'official' || (searchMirror === null && (setting === 'official' || (setting === 'auto' && signedIn)))
    if (!officialNow) return t(ListingStrings.notice, { mirror: noticeMirror, downloads: noticeDownloads })
    const search = setting === 'official' ? t(ListingStrings.searchOfficialOnly) : t(ListingStrings.searchOfficialAuto)
    return t(ListingStrings.noticeOfficial, { search, downloads: noticeDownloads })
  })

  // ---- 库里已有、下载状态、试听 ---------------------------------------------------------------------------------------------
  /** #122：加载失败过的封面地址（`nextCoverUrl` 据此换回退地址；地址里有集合号，各卡片互不影响）。 */
  const failedCovers = new SvelteSet<string>()
  let localIds = $state<ReadonlySet<number>>(currentLocalSetIds())
  let views = $state<Record<number, DownloadView | null>>({})
  let preview = $state(previews.state())
  onMount(() => {
    const offDownloads = downloads.subscribe((setId, view) => {
      views = { ...views, [setId]: view }
      restorePanelFocusIfLost()
    })
    const offPreview = previews.subscribe((s) => (preview = s))
    return () => {
      offDownloads()
      offPreview()
    }
  })
  $effect(() => {
    if (!open) return
    return subscribeLocalSetIds((ids) => {
      localIds = ids
      restorePanelFocusIfLost()
    })
  })

  type CardState = 'idle' | 'downloading' | 'importing' | 'local'
  function cardState(card: ListingCard): CardState {
    const view = views[card.setId] ?? downloads.viewOf(card.setId)
    if (view?.phase === 'queued' || view?.phase === 'downloading') return 'downloading'
    if (view?.phase === 'importing') return 'importing'
    return localIds.has(card.setId) ? 'local' : 'idle'
  }
  const viewOf = (card: ListingCard): DownloadView | null => views[card.setId] ?? downloads.viewOf(card.setId)

  /** 73a：库里已有的卡片点一下 = 去选歌页并选中它（官方卡片的「去谱面」，`GoToBeatmapButton.cs:31` → `OsuGame.PresentBeatmap`）。浮层由屏幕路由收起（`App.svelte` 的 `routePresentRequest`）。
   *  卡片里的按钮（试听、去谱面钮）自己处理点击，卡片层只接空白处。 */
  function onCardClick(e: MouseEvent, card: ListingCard, state: CardState): void {
    if (state !== 'local') return
    if (e.target instanceof Element && e.target.closest('button')) return
    void presentLocalSet(card.setId)
  }

  function downloadTitle(card: ListingCard, state: CardState): string {
    if (state === 'local') return t(ListingStrings.inLibrary)
    if (state === 'importing') return t(ListingStrings.importing)
    if (state === 'downloading') return viewOf(card)?.phase === 'queued' ? t(ListingStrings.queued) : t(ListingStrings.downloading)
    // 官方 `DownloadButton.cs:79-83`：没有视频写 download，有视频按偏好写「不带视频 / 带视频」。
    if (card.hasVideo === false) return t(ListingStrings.download)
    return noVideo ? t(ListingStrings.downloadNoVideo) : t(ListingStrings.downloadVideo)
  }

  const STATUS_LABEL = (s: ListingStatus): string => {
    switch (s) {
      case 'ranked':
        return t(ListingStrings.statusRanked)
      case 'approved':
        return t(ListingStrings.pillApproved)
      case 'qualified':
        return t(ListingStrings.statusQualified)
      case 'loved':
        return t(ListingStrings.statusLoved)
      case 'pending':
        return t(ListingStrings.statusPending)
      case 'wip':
        return t(ListingStrings.statusWip)
      case 'graveyard':
        return t(ListingStrings.statusGraveyard)
    }
  }

  /** 卡片展开（官方 `BeatmapCardContent`）：悬停在底行上 100 ms 后展开；指针离开整张卡（含下面的难度列表）100 ms 后收起；键盘焦点落在难度谱按钮上立刻展开。同一时刻只有一张展开。 */
  const EXPAND_DELAY_MS = 100
  let expandedSet = $state<number | null>(null)
  let expandTimer: ReturnType<typeof setTimeout> | null = null
  function clearExpandTimer(): void {
    if (expandTimer !== null) clearTimeout(expandTimer)
    expandTimer = null
  }
  function queueExpanded(setId: number | null, delay: number): void {
    clearExpandTimer()
    if (delay <= 0) {
      expandedSet = setId
      return
    }
    expandTimer = setTimeout(() => {
      expandTimer = null
      expandedSet = setId
    }, delay)
  }
  function collapseNow(): void {
    clearExpandTimer()
    expandedSet = null
  }
  /** 底行悬停：展开前的 100 ms 里指针走开就取消（官方 `BeatmapCardExtraInfoRow.OnHoverLost` → `CancelExpand`）。 */
  const onRowEnter = (setId: number): void => queueExpanded(setId, EXPAND_DELAY_MS)
  const onRowLeave = (setId: number): void => {
    if (expandedSet !== setId) clearExpandTimer()
  }
  const onContentEnter = (setId: number): void => {
    if (expandedSet === setId) clearExpandTimer()
  }
  const onContentLeave = (setId: number): void => {
    if (expandedSet === setId) queueExpanded(null, EXPAND_DELAY_MS)
    else clearExpandTimer()
  }
  function onContentFocusOut(e: FocusEvent, setId: number): void {
    const next = e.relatedTarget
    if (expandedSet === setId && !(next instanceof Node && e.currentTarget instanceof Node && e.currentTarget.contains(next))) queueExpanded(null, 0)
  }
  /** 星级胶囊的字色：同选歌页（`SongSelect.svelte` 的 `ss-star-pill`）。 */
  const starTextColour = (stars: number): string => starTextCss(stars) ?? (starTextBand(stars) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)')

  const CATEGORIES: readonly { id: ListingCategory; label: () => string }[] = [
    { id: 'any', label: () => t(ListingStrings.filterAny) },
    { id: 'leaderboard', label: () => t(ListingStrings.statusLeaderboard) },
    { id: 'ranked', label: () => t(ListingStrings.statusRanked) },
    { id: 'qualified', label: () => t(ListingStrings.statusQualified) },
    { id: 'loved', label: () => t(ListingStrings.statusLoved) },
    { id: 'pending', label: () => t(ListingStrings.statusPending) },
    { id: 'wip', label: () => t(ListingStrings.statusWip) },
    { id: 'graveyard', label: () => t(ListingStrings.statusGraveyard) },
  ]

  // ---- 进出场（`WaveContainer.cs` / `WaveOverlayContainer.cs`）与焦点 ----------------------------------------------------------
  let present = $state(false)
  let rootEl: HTMLDivElement | null = $state(null)
  let panelEl: HTMLDivElement | null = $state(null)
  let scrollEl: HTMLDivElement | null = $state(null)
  let noticeEl: HTMLDivElement | null = $state(null)
  let headerEl: HTMLElement | null = $state(null)
  /** 提示条与头部此刻的高度（px）：头部是 sticky 的，`scroll-padding-top` 要等于它的高度；toast 托盘开着列表时要让到它们下面。 */
  let noticeH = $state(0)
  let headerH = $state(0)
  let searchInputEl: HTMLInputElement | null = $state(null)
  let poseOpen = false
  let opener: HTMLElement | null = null

  // 焦点不掉出列表：下载开始时下载钮变成 `disabled`（Chromium 会把焦点从它身上拿走），下完后它又被「已入库」钮换掉；下载完成的自动跳转还会让背后的屏幕换掉，
  // 列表却保持开着（`presentRequestKeepsOverlays`）。这几步之后焦点落到 `body`，键盘用户就掉出了还开着的列表。
  // 记下列表里最后拿过焦点的元素；列表开着、焦点落在 `body` 时，还给它，它没了（被换掉、被禁用）就退到搜索框。只在焦点真的落空时介入：焦点在别处（列表外的输入）不抢。
  let lastFocusedInPanel: HTMLElement | null = null
  function rememberPanelFocus(e: FocusEvent): void {
    if (e.target instanceof HTMLElement) lastFocusedInPanel = e.target
  }
  function restorePanelFocusIfLost(): void {
    // 两帧之后再看：禁用引起的失焦在渲染更新里才发生，`tick()` 时焦点还在那颗按钮上。
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!open || !panelEl || lastFocusedInPanel === null) return
        const active = document.activeElement
        if (active && active !== document.body && active !== document.documentElement) return
        const prev = lastFocusedInPanel
        const target = prev.isConnected && panelEl.contains(prev) && !prev.matches(':disabled') ? prev : searchInputEl
        target?.focus({ preventScroll: true })
      }),
    )
  }

  $effect(() => {
    const o = open
    const root = rootEl
    const panel = panelEl
    untrack(() => {
      if (o && !present) {
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
        present = true
        return
      }
      if (!root || !panel) return
      if (o && !poseOpen) {
        poseOpen = true
        void tweenTo(root, 'opacity', '1', 100, outQuint)
        void tweenTo(panel, 'translate', '0 0', 800, outQuint)
        void tick().then(() => searchInputEl?.focus({ preventScroll: true })) // 官方 `OnFocus` → `TakeFocus`（`BeatmapListingOverlay.cs:117-122`）
      } else if (!o && poseOpen) {
        poseOpen = false
        void Promise.all([tweenTo(root, 'opacity', '0', 500, inQuint), tweenTo(panel, 'translate', '0 100%', 500, inQuad)]).then((done) => {
          if (done.every(Boolean) && !open) {
            present = false
            rootEl = null
            panelEl = null
            scrollEl = null
            searchInputEl = null
          }
        })
      }
    })
  })

  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o === wasOpen) return
      wasOpen = o
      uiSounds.play(o ? { sample: 'overlayPopIn', tag: 'listing-pop-in' } : { sample: 'overlayPopOut', tag: 'listing-pop-out' })
      if (o) {
        // 第一次打开、上次被关闭打断、或上次失败了：重新搜。
        if (!hasSearched || failureText !== null || (cards.length === 0 && !searching)) void search(true)
      } else {
        // 关着时不再发请求：防抖计时器里排着的搜索也撤掉；搜到一半被关掉、或还没发出的，下次打开重来。
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer)
          debounceTimer = null
          hasSearched = false
        }
        if (searching || loadingMore) hasSearched = false
        clearPaginationTimer()
        controller?.abort()
        seq++
        searching = false
        loadingMore = false
        previews.stop()
        collapseNow()
        const back = opener
        opener = null
        if (back?.isConnected) back.focus({ preventScroll: true })
      }
    })
  })

  /** 开着列表时 toast 托盘的顶边让到提示条与头部下面，不盖住关闭钮（`NotificationTray.svelte` 读这个变量，没有时是 0）。 */
  $effect(() => {
    const notice = noticeEl
    const header = headerEl
    if (!notice || !header || !open) return
    const root = document.documentElement
    const measure = (): void => {
      noticeH = notice.offsetHeight
      headerH = header.offsetHeight
      root.style.setProperty('--toast-tray-listing-offset', `${noticeH + headerH}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(notice)
    observer.observe(header)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--toast-tray-listing-offset')
    }
  })

  /** 下载完、卡片变成「已入库」时（右边的按钮换了、卡片宽度分配变了）收起展开：之后是新的一张卡，重新悬停再展开。 */
  let prevLocalIds: ReadonlySet<number> = untrack(() => localIds)
  $effect(() => {
    const ids = localIds
    untrack(() => {
      const e = expandedSet
      if (e !== null && ids.has(e) && !prevLocalIds.has(e)) collapseNow()
      prevLocalIds = ids
    })
  })

  // 顶边跟着工具栏让位（同点唱机浮层，`toolbarFollow.ts`）。
  $effect(() => {
    const root = rootEl
    if (!root) return
    return followToolbarTop(root)
  })

  /** 官方 `OsuFocusedOverlayContainer`：Back 键收起浮层（`OsuFocusedOverlayContainer.cs:109-111`）。 */
  function handleWindowKeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    markKeyConsumedByOverlay(e)
    onClose()
  }

  /** 官方全屏浮层：点浮层以外（两侧的空白）收起。 */
  function onRootClick(e: MouseEvent): void {
    if (e.target === rootEl) onClose()
  }

  /** Tab 圈在浮层里。 */
  function handleTab(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || !panelEl) return
    const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    const focusable = Array.from(panelEl.querySelectorAll<HTMLElement>(selector)).filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (focusable.length === 0) return
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !panelEl.contains(active)) {
      e.preventDefault()
      first.focus()
    } else if (e.shiftKey && active === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  function onSearchKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      e.preventDefault()
      scheduleSearch(0)
    }
  }

  function pickRuleset(next: RulesetId | 'any'): void {
    if (ruleset === next) return
    ruleset = next
    scheduleSearch(FILTER_DEBOUNCE_MS)
  }
  function pickCategory(next: ListingCategory): void {
    if (category === next) return
    category = next
    scheduleSearch(FILTER_DEBOUNCE_MS)
  }

  const lockedNoVideoNote = $derived(downloadMirrorSetting === 'osudirect' && noVideo)

  // #192 手机竖屏：浮层铺满宽，顶上是手机浮层的标题栏（`OverlayHeader`，标题 + 44 px 的 ×），常驻提示条在它下面；
  // 模式、状态、镜像、无视频几行筛选默认收在「筛选」钮后面，打开浮层第一眼就能看到可下载的卡片。
  const portrait = $derived($phoneLayout === 'portrait')
  let filtersExpanded = $state(false)
  const filtersShown = $derived(!portrait || filtersExpanded)
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if present}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="listing-root"
    bind:this={rootEl}
    data-testid="beatmap-listing"
    data-open={open}
    inert={!open}
    style="opacity: 0"
    onclick={onRootClick}
    onkeydown={handleTab}
    onfocusin={rememberPanelFocus}
  >
    <div class="listing-panel" class:is-portrait={portrait} bind:this={panelEl} role="dialog" aria-modal="true" aria-label={t(ListingStrings.title)} style="translate: 0 100%">
      {#if portrait}
        <div class="listing-phone-header" bind:this={headerEl}>
          <OverlayHeader title={t(ListingStrings.title)} closeLabel={t(ListingStrings.close)} onclose={onClose} safeTop={false} testid="listing" />
        </div>
      {/if}
      <!-- 常驻提示条：说明这是非官方的第三方镜像，并点名正在用的那一个（所有者 2026-12-01 裁定：不弹首次确认，用这一条代替）。 -->
      <div class="listing-notice" bind:this={noticeEl} data-testid="listing-notice" role="note">
        <span class="notice-icon"><Icon name="info-circle" /></span>
        <span class="notice-text">{noticeText}</span>
      </div>

      <div class="listing-scroll" bind:this={scrollEl} onscroll={onScroll} style:scroll-padding-top="{portrait ? 0 : headerH}px" data-testid="listing-scroll">
        {#if !portrait}
        <header class="listing-header" bind:this={headerEl}>
          <div class="header-titles">
            <h2 class="header-title">{t(ListingStrings.title)}</h2>
            <p class="header-description">{t(ListingStrings.description)}</p>
          </div>
          <button type="button" class="close-btn" onclick={onClose} aria-label={t(ListingStrings.close)} title={t(ListingStrings.close)} data-testid="listing-close" use:hoverClickSounds={{ tag: 'listing-close' }}>
            <Icon name="times" />
          </button>
        </header>
        {/if}

        <section class="search-control">
          <div class="search-row">
          <input
            class="search-box"
            type="search"
            bind:this={searchInputEl}
            bind:value={text}
            oninput={() => scheduleSearch(TYPING_DEBOUNCE_MS)}
            onkeydown={onSearchKeydown}
            placeholder={t(ListingStrings.searchPlaceholder)}
            aria-label={t(ListingStrings.searchPlaceholder)}
            autocomplete="off"
            spellcheck="false"
            data-testid="listing-search"
          />
          {#if portrait}
            <button
              type="button"
              class="filter-toggle"
              aria-expanded={filtersExpanded}
              aria-controls="listing-filter-rows"
              data-testid="listing-filter-toggle"
              onclick={() => (filtersExpanded = !filtersExpanded)}
              use:hoverClickSounds={{ tag: 'listing-filter-toggle' }}
            ><span class="filter-toggle-icon"><Icon name="bars" /></span>{t(ListingStrings.filterToggle)}</button>
          {/if}
          </div>

          {#if filtersShown}
          <div class="filter-rows" id="listing-filter-rows">
            <div class="filter-row" role="radiogroup" aria-label={t(ListingStrings.filterMode)} data-testid="listing-filter-mode">
              <span class="filter-label">{t(ListingStrings.filterMode)}</span>
              <div class="filter-items">
                <button type="button" role="radio" aria-checked={ruleset === 'any'} class="filter-item" class:is-active={ruleset === 'any'} onclick={() => pickRuleset('any')} data-testid="listing-mode-any">{t(ListingStrings.filterAny)}</button>
                {#each RULESET_IDS as mode (mode)}
                  <button type="button" role="radio" aria-checked={ruleset === mode} class="filter-item mode-item" class:is-active={ruleset === mode} onclick={() => pickRuleset(mode)} aria-label={RULESET_LABEL[mode]} title={RULESET_LABEL[mode]} data-testid="listing-mode-{mode}">
                    <span class="mode-icon"><RulesetIcon {mode} /></span>
                  </button>
                {/each}
              </div>
            </div>
            <div class="filter-row" role="radiogroup" aria-label={t(ListingStrings.filterStatus)} data-testid="listing-filter-status">
              <span class="filter-label">{t(ListingStrings.filterStatus)}</span>
              <div class="filter-items">
                {#each CATEGORIES as c (c.id)}
                  <button type="button" role="radio" aria-checked={category === c.id} class="filter-item" class:is-active={category === c.id} onclick={() => pickCategory(c.id)} data-testid="listing-status-{c.id}">{c.label()}</button>
                {/each}
              </div>
            </div>
            <!-- 本项目自己加的两项偏好（官方的「偏好无视频」在设置里，`BeatmapCard.cs:40`）。 -->
            <div class="filter-row prefs-row">
              <span class="filter-label" id="listing-mirror-label">{t(ListingStrings.browseMirrorLabel)}</span>
              <div class="filter-items">
                <div class="mirror-dropdown">
                  <Dropdown variant="osu" testid="listing-mirror-select" labelledby="listing-mirror-label" unit="var(--s1)" value={setting} options={BROWSE_OPTIONS} onchange={onMirrorChange} />
                </div>
              </div>
            </div>
            <div class="filter-row prefs-row">
              <span class="filter-label" id="listing-download-mirror-label">{t(ListingStrings.downloadMirrorLabel)}</span>
              <div class="filter-items">
                <div class="mirror-dropdown">
                  <Dropdown
                    variant="osu"
                    testid="listing-download-mirror-select"
                    labelledby="listing-download-mirror-label"
                    unit="var(--s1)"
                    value={downloadMirrorSetting}
                    options={MIRROR_OPTIONS}
                    onchange={onDownloadMirrorChange}
                  />
                </div>
                <label class="no-video">
                  <input type="checkbox" checked={noVideo} onchange={(e) => setSetting(SETTINGS_SCHEMA.listingNoVideo, e.currentTarget.checked)} data-testid="listing-no-video" />
                  <span>{t(ListingStrings.noVideo)}</span>
                </label>
              </div>
            </div>
            {#if lockedNoVideoNote}
              <p class="pref-note" data-testid="listing-locked-note">{t(ListingStrings.lockedNoVideoUnavailable)}</p>
            {/if}
          </div>
          {/if}
        </section>

        <section class="results" aria-live="polite" data-testid="listing-results" aria-busy={searching || loadingMore}>
          {#if switchedNote !== null}
            <p class="status-line" data-testid="listing-switched">{switchedNote}</p>
          {/if}
          {#if minimalNote}
            <p class="status-line" data-testid="listing-minimal">{t(ListingStrings.searchMinimal)}</p>
          {/if}
          {#if !online}
            <p class="status-line is-warning" data-testid="listing-offline">{t(ListingStrings.offline)}</p>
          {/if}
          {#if signInRequired}
            <!-- #133：官方 `LoginPlaceholder`（`Online/Placeholders/LoginPlaceholder.cs`：锁图标 + 一行字，点了 `login.Show()`），同选歌页官方榜的登录占位。 -->
            <button type="button" class="sign-in-prompt" data-testid="listing-sign-in" onclick={requestLoginOverlay} use:hoverClickSounds={{ tag: 'listing-sign-in' }}>
              <span class="sign-in-line">
                <svg class="sign-in-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="5" y="10.5" width="14" height="10" rx="2" />
                  <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
                </svg>
                <span>{t(ListingStrings.signInRequired)}</span>
              </span>
              <span class="sign-in-caption">{t(ListingStrings.signInRequiredCaption)}</span>
            </button>
          {/if}
          {#if failureText !== null}
            <div class="failure" data-testid="listing-failure">
              <p class="status-line is-warning">{failureText}</p>
              <button type="button" class="retry-btn" onclick={() => void search(cards.length === 0)} data-testid="listing-retry">{t(ListingStrings.retry)}</button>
            </div>
          {/if}

          {#if searching && cards.length === 0}
            <p class="searching" data-testid="listing-searching">{t(ListingStrings.searching)}</p>
          {:else if cards.length === 0 && failureText === null && !signInRequired && hasSearched && !searching}
            <p class="not-found" data-testid="listing-empty">{t(ListingStrings.noResults)}</p>
          {/if}

          {#if cards.length > 0}
            <ul class="card-grid" class:is-loading={searching} data-testid="listing-cards">
              {#each cards as card (card.setId)}
                {@const state = cardState(card)}
                {@const view = viewOf(card)}
                {@const groups = card.difficulties === null ? [] : spectrumGroups(card.difficulties)}
                {@const rows = card.difficulties === null ? [] : difficultyRows(card.difficulties)}
                {@const expanded = expandedSet === card.setId && (state === 'idle' || state === 'local') && rows.length > 0}
                {@const title = metadataText(card.title, card.titleUnicode)}
                {@const coverSrc = nextCoverUrl(card, failedCovers)}
                <!-- 键盘与读屏走卡片里的「去谱面」按钮（`listing-in-library`），这里只接鼠标点卡片本体。 -->
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                <li class="card" class:is-local={state === 'local'} class:is-expanded={expanded} data-testid="listing-card" data-set-id={card.setId} data-state={state} onclick={(e) => onCardClick(e, card, state)}>
                  <!-- 展开时这一块向下长（盖住下面一行卡片），格子本身的高度不变（官方 `BeatmapCardContent` 同样压在下一行上，`BeatmapCardContent.cs:40-43,68-72`）。 -->
                  <div class="card-content" role="presentation" onpointerenter={() => onContentEnter(card.setId)} onpointerleave={() => onContentLeave(card.setId)} onfocusout={(e) => onContentFocusOut(e, card.setId)}>
                    <div class="card-main">
                      <div class="thumb">
                        <!-- #122：官方封面失败换回退地址一次，再失败就只剩底色（框的尺寸固定，换地址不挪版式）。 -->
                        {#if coverSrc !== null}
                          <img src={coverSrc} alt="" loading="lazy" decoding="async" draggable="false" onerror={() => failedCovers.add(coverSrc)} data-testid="listing-cover" />
                        {/if}
                        <div class="thumb-shade"></div>
                        {#if card.hasVideo}
                          <span class="video-pill">{t(ListingStrings.video)}</span>
                        {/if}
                        <button
                          type="button"
                          class="preview-btn"
                          class:is-playing={preview.playing === card.setId}
                          onclick={() => void previews.toggle(card.setId, card.previewUrl)}
                          aria-label={t(ListingStrings.previewLabel)}
                          aria-pressed={preview.playing === card.setId}
                          title={preview.failed === card.setId ? t(ListingStrings.previewFailed) : preview.playing === card.setId ? t(ListingStrings.previewStop) : t(ListingStrings.previewPlay)}
                          data-testid="listing-preview"
                        >
                          <Icon name={preview.playing === card.setId ? 'pause-circle' : 'play-circle'} />
                        </button>
                      </div>
                      <div class="body">
                        <div class="text">
                          <div class="card-title" title={title}>{title}</div>
                          <div class="card-artist">{t(ListingStrings.byArtist, { artist: metadataText(card.artist, card.artistUnicode) })}</div>
                          {#if view?.message}
                            <!-- 换了镜像、含视频更大、很慢、失败原因：占谱师那一行（卡片高度固定 80，放不下第四行），全文在悬停说明与通知卡里。 -->
                            <div class="card-mapper card-message" class:is-failed={view.phase === 'failed'} data-testid="listing-card-message" title={view.message}>{view.summary ?? view.message}</div>
                          {:else}
                            <div class="card-mapper">{t(ListingStrings.mappedBy, { creator: card.creator })}</div>
                          {/if}
                        </div>
                        <div class="bottom">
                          {#if state === 'downloading' || state === 'importing'}
                            {@const indeterminate = state === 'downloading' && (view?.progress ?? null) === null}
                            <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={indeterminate || view === null ? undefined : Math.round((view.progress ?? 0) * 100)} aria-label={downloadTitle(card, state)} data-testid="listing-progress" data-phase={state} data-indeterminate={indeterminate}>
                              <div class="progress-fill" class:is-importing={state === 'importing'} class:is-indeterminate={indeterminate} style:width={indeterminate ? undefined : `${Math.round((state === 'importing' ? 1 : (view?.progress ?? 0)) * 100)}%`}></div>
                            </div>
                          {:else}
                            <!-- 官方 `BeatmapCardExtraInfoRow`：状态药丸 + 难度谱，悬停这一行展开（`BeatmapCardExtraInfoRow.cs:23-60`）。 -->
                            <div class="meta-row" role="presentation" onpointerenter={() => onRowEnter(card.setId)} onpointerleave={() => onRowLeave(card.setId)}>
                              <span class="status-pill status-{card.status}" data-testid="listing-status">{STATUS_LABEL(card.status)}</span>
                              {#if groups.length > 0}
                                <button
                                  type="button"
                                  class="spectrum"
                                  aria-expanded={expanded}
                                  aria-controls={expanded ? `listing-diffs-${card.setId}` : undefined}
                                  aria-label={t(ListingStrings.difficulties, { count: card.difficulties?.length ?? 0 })}
                                  onfocus={() => queueExpanded(card.setId, 0)}
                                  data-testid="listing-spectrum"
                                >
                                  {#each groups as g (g.mode)}
                                    <span class="spectrum-group" title="{RULESET_LABEL[g.mode]} × {g.count}">
                                      <span class="mode-icon"><RulesetIcon mode={g.mode} /></span>
                                      {#each g.dots as stars, i (i)}
                                        <span class="dot" data-stars={stars} style:background-color={starColour(stars)}></span>
                                      {/each}
                                      {#if g.collapsed}<span class="spectrum-count">{g.count}</span>{/if}
                                    </span>
                                  {/each}
                                </button>
                              {/if}
                            </div>
                          {/if}
                        </div>
                      </div>
                      <div class="actions" class:is-local={state === 'local'}>
                        {#if state === 'local'}
                          <!-- 73c：下完 / 库里已有：绿色按钮去谱面（官方 `GoToBeatmapButton`，`GoToBeatmapButton.cs:31-33`）+ 一行字明说「已入库」。 -->
                          <button
                            type="button"
                            class="local-badge"
                            onclick={() => void presentLocalSet(card.setId)}
                            aria-label={t(ListingStrings.inLibraryGoTo)}
                            title={t(ListingStrings.inLibraryGoTo)}
                            data-testid="listing-in-library"
                            use:hoverClickSounds={{ tag: 'listing-go-to-beatmap' }}
                          >
                            <Icon name="forward" />
                          </button>
                          <span class="local-caption" data-testid="listing-in-library-label">{t(ListingStrings.inLibraryShort)}</span>
                        {:else}
                          <button
                            type="button"
                            class="download-btn"
                            class:is-busy={state !== 'idle'}
                            disabled={state !== 'idle'}
                            onclick={() => void downloads.request(card, 'listing')}
                            aria-label={downloadTitle(card, state)}
                            title={downloadTitle(card, state)}
                            data-testid="listing-download"
                            use:hoverClickSounds={{ enabled: state === 'idle', tag: 'listing-download' }}
                          >
                            <Icon name="download" />
                          </button>
                        {/if}
                      </div>
                    </div>
                    {#if expanded}
                      <div class="card-dropdown" id="listing-diffs-{card.setId}" data-testid="listing-difficulty-list">
                        {#each rows as row, i (i)}
                          <div class="diff-row" class:is-group-start={row.groupStart && i > 0} data-testid="listing-difficulty-row">
                            <span class="mode-icon diff-mode"><RulesetIcon mode={row.mode} /></span>
                            <span class="star-pill" data-testid="listing-difficulty-stars" style:background-color={starColour(row.stars)} style:color={starTextColour(row.stars)}><span class="star-icon"><Icon name="star" /></span>{formatStarRating(row.stars)}</span>
                            <span class="diff-name" title={row.version}>{row.version}</span>
                          </div>
                        {/each}
                      </div>
                    {/if}
                  </div>
                </li>
              {/each}
            </ul>
          {/if}

          {#if loadingMore}
            <p class="searching" data-testid="listing-loading-more">{t(ListingStrings.loadingMore)}</p>
          {/if}
        </section>
      </div>
    </div>
  </div>
{/if}

<style>
  /* 全屏浮层的外壳：顶边由脚本跟着工具栏写（`followToolbarTop`），其余三边贴屏幕。点两侧空白收起。 */
  .listing-root {
    --dropdown-form-bg: var(--surface-3);
    --dropdown-form-bg-hover: linear-gradient(to bottom, var(--surface-4), var(--surface-3));
    --dropdown-form-bg-focus: linear-gradient(to bottom, var(--surface-5), var(--surface-4));
    --dropdown-header-bg: var(--surface-4);
    --dropdown-header-hover: var(--surface-5);
    --dropdown-menu-bg: var(--surface-4);
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    top: var(--toolbar-height);
    z-index: 48;
    display: flex;
    justify-content: center;
    overflow: hidden;
    color: var(--text-primary);
    font-family: var(--font-family-base);
  }
  .listing-root[inert] {
    pointer-events: none;
  }

  /* 官方 `FullscreenOverlay`：宽 0.85、居中、顶部对齐（`FullscreenOverlay.cs:36-40`）。 */
  .listing-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 85%;
    height: 100%;
    background: var(--surface-1);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  /* 73c：提示条放软。原来是一整条黄底深字，像警告；现在是跟列表同一色系的暗底、次要文字色，只有图标淡一点。
   * `text-wrap: balance` 让折成两行时各占一半，不会剩下孤零零的一两个字。 */
  .listing-notice {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: calc(var(--s1) * 8);
    padding: calc(var(--s1) * 6) calc(var(--s1) * 20);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border-default);
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 12);
    line-height: 1.4;
  }
  .notice-icon {
    flex: 0 0 auto;
    padding-top: 0.1em;
    color: var(--text-muted);
  }
  .notice-text {
    min-width: 0;
    text-wrap: balance;
  }

  .listing-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    background: var(--surface-1);
  }

  /* 73c：头部与关闭钮留在滚动容器顶上（官方的头部随内容滚走，见文件头注释；这里按所有者要求偏离）。 */
  .listing-header {
    position: sticky;
    top: 0;
    z-index: 8; /* 高于展开的卡片（`.card.is-expanded` 是 6），右列卡片展开时不盖住头部 */
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: calc(var(--s1) * 10) calc(var(--s1) * 50);
    background: var(--surface-3);
    border-bottom: 1px solid var(--border-default);
    box-shadow: 0 1px 3px hsl(0 0% 0% / 0.25);
  }
  /* 标题左边一条斜切色条（与选歌列表的面板左缘色条同一做法：平行四边形、4px），不用 box-shadow 光晕。 */
  .header-titles {
    position: relative;
    padding-left: calc(var(--s1) * 16);
  }
  .header-titles::before {
    content: '';
    position: absolute;
    left: 0;
    top: calc(var(--s1) * 2);
    bottom: calc(var(--s1) * 2);
    width: calc(var(--s1) * 4 + var(--s1) * 38 * var(--shear-factor));
    clip-path: polygon(calc(var(--s1) * 38 * var(--shear-factor)) 0, 100% 0, calc(var(--s1) * 4) 100%, 0 100%);
    background: var(--accent);
  }
  .header-title {
    margin: 0;
    font-size: calc(var(--s1) * 24);
    font-weight: var(--font-weight-bold);
    line-height: 1.1;
  }
  .header-description {
    margin: calc(var(--s1) * 2) 0 0;
    font-size: calc(var(--s1) * 14);
    color: var(--text-muted);
  }
  .close-btn {
    appearance: none;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 20);
    padding: calc(var(--s1) * 8) calc(var(--s1) * 12);
    cursor: pointer;
  }
  .close-btn:hover {
    background: var(--surface-4);
    color: var(--text-primary);
  }

  /* `BeatmapListingSearchControl.cs:104-143`：上下 20、左右 50，文本框与行间距 20、行间距 5、行左右 10。 */
  .search-control {
    padding: calc(var(--s1) * 20) calc(var(--s1) * 50);
    background: var(--surface-2);
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 20);
  }
  .search-box {
    box-sizing: border-box;
    width: 100%;
    height: calc(var(--s1) * 40);
    padding: 0 calc(var(--s1) * 14);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: var(--surface-0);
    color: var(--text-primary);
    font-family: inherit;
    font-size: calc(var(--s1) * 16);
  }
  .search-box::placeholder {
    color: var(--text-placeholder);
  }
  .search-box:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .filter-rows {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 5);
    padding: 0 calc(var(--s1) * 10);
  }
  .filter-row {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 12);
    min-height: calc(var(--s1) * 28);
  }
  .filter-label {
    flex: 0 0 calc(var(--s1) * 80);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold);
    color: var(--text-muted);
  }
  .filter-items {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(var(--s1) * 4) calc(var(--s1) * 10);
  }
  /* 筛选芯片：底是斜切的平行四边形（`::before` 转 `--shear-skew`），字保持直立；选中 = 石墨高亮底 + 左侧 3px 斜切色条（inset 阴影随底一起斜）。 */
  .filter-item {
    appearance: none;
    position: relative;
    z-index: 0;
    border: 0;
    border-radius: var(--radius-badge);
    background: transparent;
    color: var(--text-secondary);
    font-family: inherit;
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold);
    padding: calc(var(--s1) * 3) calc(var(--s1) * 8);
    cursor: pointer;
  }
  .filter-item::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-badge);
    background: transparent;
    transform: var(--shear-skew);
    transition: background-color 150ms var(--ease-out-quint);
  }
  .filter-item:hover {
    color: var(--text-primary);
  }
  .filter-item:hover::before {
    background: var(--surface-4);
  }
  .filter-item.is-active {
    color: var(--text-primary);
  }
  .filter-item.is-active::before {
    background: var(--surface-5);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .filter-item:focus-visible,
  .close-btn:focus-visible,
  .retry-btn:focus-visible,
  .download-btn:focus-visible,
  .local-badge:focus-visible,
  .preview-btn:focus-visible,
  .no-video input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .mode-item {
    padding: calc(var(--s1) * 4) calc(var(--s1) * 8);
  }
  .mode-icon {
    display: inline-block;
    width: calc(var(--s1) * 14);
    height: calc(var(--s1) * 14);
    vertical-align: middle;
  }

  /* 下拉要放得下最长的选项文字（英文「Automatic (random)」在 200 里被截成「Automatic (rando…」）：宽 260，窄屏封顶到可用宽。 */
  .mirror-dropdown {
    width: calc(var(--s1) * 260);
    max-width: 100%;
  }
  .no-video {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 6);
    font-size: calc(var(--s1) * 13);
    color: var(--text-secondary);
    cursor: pointer;
  }
  .pref-note {
    margin: 0 0 0 calc(var(--s1) * 92);
    font-size: calc(var(--s1) * 12);
    color: var(--warning);
  }

  /* 结果区：左右内边距 20（`BeatmapListingOverlay.cs:60-66`），卡片间距 10、顶部外边距 15（`:209-218`）。 */
  .results {
    padding: 0 calc(var(--s1) * 20) calc(var(--s1) * 40);
    background: var(--surface-1);
    min-height: calc(var(--s1) * 250);
  }
  .status-line {
    margin: calc(var(--s1) * 12) 0 0;
    font-size: calc(var(--s1) * 13);
    color: var(--text-secondary);
    text-align: center;
  }
  .status-line.is-warning {
    color: var(--warning);
  }
  .failure {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--s1) * 8);
  }
  .retry-btn {
    appearance: none;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-3);
    color: var(--text-primary);
    font-family: inherit;
    font-size: calc(var(--s1) * 13);
    padding: calc(var(--s1) * 5) calc(var(--s1) * 14);
    cursor: pointer;
  }
  .retry-btn:hover {
    background: var(--surface-4);
  }
  /* #133 登录占位：照选歌页官方榜的 `LoginPlaceholder`（`LeaderboardPanel.svelte` 的 `.lb-empty-action`），放在结果区中间。 */
  .sign-in-prompt {
    appearance: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--s1) * 6);
    margin: calc(var(--s1) * 60) auto;
    padding: calc(var(--s1) * 12) calc(var(--s1) * 20);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-family: inherit;
    cursor: pointer;
    transition: color 200ms var(--ease-out-quint);
  }
  .sign-in-prompt:hover {
    color: var(--text-primary);
  }
  .sign-in-prompt:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .sign-in-line {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 8);
    font-size: calc(var(--s1) * 16);
  }
  .sign-in-icon {
    width: calc(var(--s1) * 18);
    height: calc(var(--s1) * 18);
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sign-in-caption {
    font-size: calc(var(--s1) * 12);
    color: var(--text-muted);
  }
  .searching,
  .not-found {
    margin: calc(var(--s1) * 60) 0;
    text-align: center;
    font-size: calc(var(--s1) * 16);
    color: var(--text-muted);
  }

  .card-grid {
    list-style: none;
    margin: calc(var(--s1) * 15) 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, calc(var(--s1) * 345));
    justify-content: center;
    gap: calc(var(--s1) * 10);
    transition: opacity 200ms var(--ease-out-quint);
  }
  .card-grid.is-loading {
    opacity: 0.5;
  }

  /* 官方 `BeatmapCardNormal`：345 × 80、圆角 8（`BeatmapCard.cs:24-27`、`BeatmapCardNormal.cs:30`）。 */
  .card {
    position: relative;
    width: calc(var(--s1) * 345);
    height: calc(var(--s1) * 80);
  }
  /* 73c：展开时这一块向下长、盖住下一行（官方 `BeatmapCardContent.cs:40-43,68-72`），格子的高度不变；放大 1.03、高亮边框、阴影（`:135-162`）。 */
  .card-content {
    position: absolute;
    inset: 0 0 auto 0;
    border-radius: calc(var(--s1) * 8);
    overflow: hidden;
    background: var(--surface-3);
    box-shadow: var(--shadow-sm);
    transform-origin: 50% calc(var(--s1) * 40);
    transition:
      transform 500ms var(--ease-out-quint),
      box-shadow 360ms var(--ease-out-quint);
  }
  .card-content::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    border: calc(var(--s1) * 3) solid var(--accent);
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms var(--ease-out-quint);
  }
  .card.is-expanded {
    z-index: 6;
  }
  /* 已入库：一圈绿色内描边（outline 画在子元素之上，封面压不住它）。 */
  .card.is-local .card-content {
    outline: 1px solid color-mix(in srgb, var(--success) 55%, transparent);
    outline-offset: -1px;
  }
  .card.is-expanded .card-content {
    transform: scale(1.03);
    background: var(--surface-2);
    box-shadow: 0 2px 10px hsl(0 0% 0% / 0.3);
  }
  .card.is-expanded .card-content::after {
    opacity: 1;
    transition-duration: 360ms;
  }
  .card-main {
    display: flex;
    height: calc(var(--s1) * 80);
  }
  .thumb {
    position: relative;
    flex: 0 0 calc(var(--s1) * 80);
    height: 100%;
    background: var(--surface-4);
    overflow: hidden;
  }
  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .thumb-shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, hsl(0 0% 0% / 0), hsl(0 0% 0% / 0.35));
    pointer-events: none;
  }
  .video-pill {
    position: absolute;
    left: calc(var(--s1) * 4);
    top: calc(var(--s1) * 4);
    padding: 0 calc(var(--s1) * 5);
    border-radius: calc(var(--s1) * 6);
    background: hsl(0 0% 0% / 0.6);
    font-size: calc(var(--s1) * 10);
    font-weight: var(--font-weight-semibold);
  }
  .preview-btn {
    appearance: none;
    position: absolute;
    inset: 0;
    margin: auto;
    width: calc(var(--s1) * 36);
    height: calc(var(--s1) * 36);
    border: 0;
    border-radius: 50%;
    background: hsl(0 0% 0% / 0.45);
    color: var(--text-primary);
    font-size: calc(var(--s1) * 24);
    line-height: 1;
    display: grid;
    place-items: center;
    cursor: pointer;
    opacity: 0.85;
  }
  .preview-btn:hover,
  .preview-btn.is-playing {
    opacity: 1;
    background: hsl(0 0% 0% / 0.65);
  }

  .body {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: calc(var(--s1) * 6) calc(var(--s1) * 4) calc(var(--s1) * 7) calc(var(--s1) * 8);
  }
  .text {
    min-width: 0;
  }
  .card-title {
    font-size: calc(var(--s1) * 18);
    font-weight: var(--font-weight-semibold);
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }
  .card-artist {
    font-size: calc(var(--s1) * 14);
    font-weight: var(--font-weight-semibold);
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }
  .card-mapper {
    margin-top: calc(var(--s1) * 1);
    font-size: calc(var(--s1) * 11);
    font-weight: var(--font-weight-semibold);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bottom {
    min-height: calc(var(--s1) * 16);
  }
  .meta-row {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 3);
    height: calc(var(--s1) * 16);
    overflow: hidden;
  }
  .status-pill {
    flex: 0 0 auto;
    padding: 0 calc(var(--s1) * 7);
    border-radius: calc(var(--s1) * 8);
    font-size: calc(var(--s1) * 11);
    font-weight: var(--font-weight-bold);
    line-height: calc(var(--s1) * 16);
    text-transform: uppercase;
    background: var(--surface-5);
    color: var(--text-primary);
  }
  .status-ranked,
  .status-approved {
    background: var(--success-strong);
  }
  .status-qualified {
    background: var(--accent-strong);
  }
  .status-loved {
    background: hsl(335 65% 42%);
  }
  .status-pending,
  .status-wip {
    background: var(--warning-strong);
  }
  /* 压在 `--surface-3` 的卡片底上：`--gray-500` 压暗 8%，对卡片底 3.3:1、`--text-primary` 的字压在它上面 5.0:1（直接用 `--gray-500` 字只有 4.4:1）；
   * 旧的 `--gray-600` 与卡片底只差 1.3:1（`graySeparation.test.mts` 钉住）。 */
  .status-graveyard {
    background: color-mix(in srgb, var(--gray-500), black 8%);
  }
  /* 难度谱（官方 `DifficultySpectrumDisplay.cs:43-48,125-149,180-210`）：组间空 10，组内图标 14 + 5x10 的圆点、间距 1；个数是 Caption1。按钮只为了键盘可达，外观不带按钮样。 */
  .spectrum {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 10);
    min-width: 0;
    margin: 0;
    padding: 0 calc(var(--s1) * 2);
    border: 0;
    border-radius: calc(var(--s1) * 4);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    cursor: default;
  }
  .spectrum:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .spectrum-group {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 1);
  }
  .dot {
    flex: 0 0 auto;
    width: calc(var(--s1) * 5);
    height: calc(var(--s1) * 10);
    border-radius: 999px;
  }
  .spectrum-count {
    margin-left: calc(var(--s1) * 2);
    font-size: calc(var(--s1) * 11);
    line-height: 1;
    color: var(--text-secondary);
  }

  /* 展开的难度列表（`BeatmapCardNormal.cs:218-225`、`BeatmapCardDifficultyList.cs:26-100`）：左右 8、上下 10；行距 3、组间多空 4；高度封顶 200（`ExpandedContentScrollContainer.cs:15`）。 */
  .card-dropdown {
    box-sizing: border-box;
    max-height: calc(var(--s1) * 200);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: calc(var(--s1) * 10) calc(var(--s1) * 8);
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 3);
    animation: listing-dropdown-in 360ms var(--ease-out-quint);
  }
  @keyframes listing-dropdown-in {
    from {
      opacity: 0;
    }
  }
  .diff-row {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 4);
    min-width: 0;
  }
  .diff-row.is-group-start {
    margin-top: calc(var(--s1) * 4);
  }
  .diff-mode {
    flex: 0 0 auto;
    width: calc(var(--s1) * 16);
    height: calc(var(--s1) * 16);
  }
  /* 小号星级胶囊（`StarRatingDisplay.cs:79-80,92-139`）：左右 7、星 8、数字 14.4 粗体；底色是星级色，字色同选歌页。 */
  .star-pill {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 3);
    padding: 0 calc(var(--s1) * 7);
    height: calc(var(--s1) * 18);
    border-radius: 999px;
    font-size: calc(var(--s1) * 14.4);
    font-weight: var(--font-weight-bold);
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  /* `Icon` 的高是 1em，所以星的大小（官方 8）靠字号定。 */
  .star-icon {
    display: inline-flex;
    align-items: center;
    font-size: calc(var(--s1) * 8);
    line-height: 1;
  }
  .diff-name {
    min-width: 0;
    font-size: calc(var(--s1) * 14);
    font-weight: var(--font-weight-semibold);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* 进度条：高 5、胶囊形（`BeatmapCardNormal.cs:174`、`BeatmapCardDownloadProgressBar.cs:35-49`）；下载是高亮色，导入渐变到黄色，宽度 360 ms OutQuint（`BeatmapCard.cs:24`、`:62-77`）。 */
  .progress {
    height: calc(var(--s1) * 5);
    margin: calc(var(--s1) * 5) 0;
    border-radius: 999px;
    background: var(--surface-1);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    border-radius: 999px;
    transition:
      width 360ms var(--ease-out-quint),
      background-color 360ms var(--ease-out-quint);
  }
  .progress-fill.is-importing {
    background: var(--gameplay-menu-title);
  }
  /* 没有 Content-Length（排队中、或镜像不给大小）：进度未知，一段窄条来回滑，不停在 0%。 */
  .progress-fill.is-indeterminate {
    width: 30%;
    animation: listing-indeterminate 1200ms ease-in-out infinite alternate;
  }
  @keyframes listing-indeterminate {
    from {
      translate: 0 0;
    }
    to {
      translate: 233% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .progress-fill.is-indeterminate {
      width: 100%;
      animation: none;
      opacity: 0.5;
    }
  }
  .card-message {
    color: var(--warning);
  }
  .card-message.is-failed {
    color: var(--danger-text);
  }

  .actions {
    flex: 0 0 calc(var(--s1) * 36);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: calc(var(--s1) * 2);
  }
  /* 已入库的卡片多留一点宽度放「已入库」三个字。 */
  .actions.is-local {
    flex-basis: calc(var(--s1) * 52);
  }
  .download-btn {
    appearance: none;
    width: calc(var(--s1) * 30);
    height: calc(var(--s1) * 30);
    border: 0;
    border-radius: 50%;
    background: var(--surface-4);
    color: var(--text-primary);
    font-size: calc(var(--s1) * 14);
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .download-btn:hover:not(:disabled) {
    background: var(--accent-strong);
  }
  .download-btn.is-busy {
    cursor: progress;
    opacity: 0.55;
  }
  .card.is-local {
    cursor: pointer;
  }
  .local-badge {
    appearance: none;
    width: calc(var(--s1) * 30);
    height: calc(var(--s1) * 30);
    border: 0;
    border-radius: 50%;
    background: var(--success-strong);
    color: var(--text-primary);
    font-size: calc(var(--s1) * 14);
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .local-badge:hover {
    background: var(--success);
  }
  .local-caption {
    font-size: calc(var(--s1) * 10);
    font-weight: var(--font-weight-bold);
    line-height: 1.1;
    color: var(--success);
    text-align: center;
    white-space: nowrap;
  }

  /* ---- #192 手机竖屏 ------------------------------------------------------------------------------------------------
   * 浮层铺满宽（不再是居中的 85%），顶上是 `OverlayHeader`（不在滚动容器里，一直在顶上），提示条在它下面；
   * 搜索框右边一颗「筛选」钮，筛选行默认收起；卡片单列占满宽。热区按触屏放大到 44 px。 */
  .listing-panel.is-portrait {
    width: 100%;
    box-shadow: none;
  }
  .listing-phone-header {
    flex: 0 0 auto;
    background: var(--surface-3);
  }
  .listing-panel.is-portrait .listing-notice {
    padding: 6px 12px;
    font-size: 12px;
  }
  .search-row {
    display: flex;
    align-items: stretch;
    gap: 8px;
  }
  .search-row .search-box {
    flex: 1 1 auto;
    min-width: 0;
  }
  .listing-panel.is-portrait .search-control {
    padding: 10px 12px;
    gap: 10px;
  }
  .listing-panel.is-portrait .search-box {
    height: 44px;
    font-size: 16px;
  }
  .filter-toggle {
    position: relative;
    z-index: 0;
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 44px;
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 14px;
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }
  .filter-toggle::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-badge);
    background: var(--surface-3);
    transform: var(--shear-skew);
    transition: background-color 150ms var(--ease-out-quint);
  }
  .filter-toggle[aria-expanded='true'] {
    color: var(--text-primary);
  }
  .filter-toggle[aria-expanded='true']::before {
    background: var(--surface-5);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .filter-toggle:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .filter-toggle-icon {
    display: inline-flex;
  }
  .listing-panel.is-portrait .filter-rows {
    padding: 0;
    gap: 8px;
  }
  .listing-panel.is-portrait .filter-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }
  .listing-panel.is-portrait .filter-label {
    flex: none;
    font-size: 12px;
  }
  .listing-panel.is-portrait .filter-items {
    gap: 4px 6px;
  }
  .listing-panel.is-portrait .filter-item {
    min-height: 44px;
    min-width: 44px;
    padding: 0 12px;
    font-size: 14px;
  }
  .listing-panel.is-portrait .mode-icon {
    width: 18px;
    height: 18px;
  }
  .listing-panel.is-portrait .results {
    padding: 0 10px 24px;
  }
  .listing-panel.is-portrait .card-grid {
    grid-template-columns: minmax(0, 1fr);
    margin-top: 10px;
  }
  .listing-panel.is-portrait .card {
    width: auto;
  }
  /* #192 触屏：卡片上的下载钮与试听钮不小于 44 CSS px 的点按目标。 */
  :global(:root[data-input='touch']) .download-btn {
    width: max(calc(var(--s1) * 30), 44px);
    height: max(calc(var(--s1) * 30), 44px);
  }
  :global(:root[data-input='touch']) .preview-btn {
    width: max(calc(var(--s1) * 36), 44px);
    height: max(calc(var(--s1) * 36), 44px);
  }
</style>
