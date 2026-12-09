<script lang="ts">
  // #87 PR-C 漫游台：主菜单 Play → Roam（键 R）进来的全屏屏幕，选歌页的同级屏。官方没有漫游，这一整屏是有意偏离官方，见 #87；
  // 推荐引擎在 `src/roam/`（移植自 lEttEr93/OsuRoam，MIT），这里只是界面。
  //
  // 版式（自上而下）：工具栏下一行状态条（左「漫游」+ 副标题，右「本趟 X 首 · 平均」|「下一首」）；当前卡的封面铺满全屏，左 0→48% 一层石墨压暗（唯一的渐变，只为字可读）；
  // 左下一组编辑式信息（推荐理由 + 试听、大标题、艺术家 · 谱师 · 年份 / 状态、星级 + 难度名 + 时长 / BPM、镜像真给了的数值、试听进度线、开始游玩 / 换一首）；
  // 页脚是与选歌页共用的底栏（`../footer/ScreenFooter.svelte`，官方 `ScreenFooter`，#199）：左「返回」，按钮流里三个石墨按钮（Mods / 漫游调谐 / 巡航记录，各一条 3px 色条），右下共享 logo（点击 = 开始游玩）。
  // 调谐（T）、巡航记录（H）、Mods 是右侧 360 单位的抽屉，停在页脚之上；抽屉开着时左侧照样看得到时长、BPM 与试听进度。
  //
  // 开始游玩：库里没有就先下载（来源 `roam`，按钮里显示进度），导入完由引擎的 `present` 交给 `App.svelte` 的 `startRoamPlay` 直接进过渡屏（不经选歌页），用当前选中的 mods。
  // 换一首（→）：当前卡标「跳过」，立即换到下一张。
  // 漫游电台（#87 PR ②）：在播的卡经工具栏的点唱机放完整首（标题、艺术家、完整进度都在点唱机上），放完按「听过」换下一张；还没下好时官方试听顶着（循环），
  // 这一行显示「缓冲中 x%」。暂停、拖动、下一首与点唱机浮层是同一个点唱机。控制器在 `src/roam/radio.ts`，这里只读状态、转发操作。

  import { onMount, setContext, untrack } from 'svelte'
  import ScreenFooter from '../footer/ScreenFooter.svelte'
  import { t, metadataText } from '../../i18n/index.ts'
  import { RoamStrings } from '../../i18n/strings/roam.ts'
  import { osuAccount } from '../../online/appAccount.ts'
  import { osuApi } from '../../online/appOsuApi.ts'
  import { ListingStrings } from '../../i18n/strings/listing.ts'
  import { hoverClickSounds } from '../../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { screenHotkeysEnabled } from '../../shell/overlayGate.ts'
  import { releaseButtonFocusWithin, releasePointerFocus } from '../../shell/pointerFocus.ts'
  import { songSelectCssVars, songSelectMetrics, LOGO_SCALE } from '../songSelectLayout.ts'
  import { claimSharedLogo } from '../sharedLogo/logoLayerHost.ts'
  import { formatStarRating } from '../songSelectStarRating.ts'
  import { starColour, starTextBand, starTextCss } from '../songSelectStarColour.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import { SvelteSet } from 'svelte/reactivity'
  import { ADAPTERS } from '../../mirror/adapters.ts'
  import { getArchiveFile } from '../../beatmap/osz.ts'
  import { guessImageMime } from '../../engine/backdrop/imageTexture.ts'
  import { library } from '../../storage/library.ts'
  import { loadArchiveUncached } from '../jukeboxTrack.ts'
  import { currentDownloadMirrorSetting, currentLocalSetIds, downloads, previews, relayStateOf, storedBrowseMirrorSetting, subscribeLocalSetIds } from '../../mirror/appMirror.ts'
  import type { DownloadView } from '../../mirror/downloadManager.ts'
  import { effectiveBrowseSetting } from '../../mirror/policy.ts'
  import type { BrowseSetting, ListingStatus } from '../../mirror/types.ts'
  import { activeModsStore } from '../../mods/activeMods.ts'
  import { globalRuleset } from '../../modes/globalRuleset.ts'
  // #160 S3：工具栏选了街机模式时，漫游台的「开始游玩」用它开局；状态条、Mods 抽屉、调谐抽屉跟着它（同选歌页的街机行为）。
  import { playMode } from '../../arcade/shell/playModeStore.ts'
  import { roamChannelLabel, roamRadioAutoOffered } from '../../arcade/shell/roamArcade.ts'
  import { isArcadeMode } from '../../modes/playMode.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import { getSetting, setSetting } from '../../settings/store.ts'
  import { OSUROAM_REPO_URL } from '../../settings/projectLinks.ts'
  import {
    appRoam,
    currentRoamFilters,
    currentTripAccuracies,
    currentTripPosition,
    setIdForOnline,
    listingCardOfHistory,
    requestRoamStart,
    subscribeRoamReset,
    subscribeRoamTrip,
    suggestRoamStars,
    saveRoamSetToLibrary,
    type AppRoam,
  } from '../../roam/appRoam.ts'
  import { applyRoamCacheLimit, currentRoamCacheLimit, roamCache } from '../../roam/appRoamCache.ts'
  import { enterRoam, noteRoamStartPress, roamRadio, roamStageHidden } from '../../roam/appRadio.ts'
  import { radioTrackId } from '../../roam/radio.ts'
  import { jukebox } from '../../shell/jukebox.ts'
  import { pushError } from '../../shell/notifications.ts'
  import type { RoamHistoryEntry } from '../../roam/history.ts'
  import type { WaterResult } from '../../roam/pool.ts'
  import type { RulesetId } from '../../beatmap/types.ts'
  import { DEFAULT_ROAM_FILTERS, sanitizeRoamFilters, type RoamCard, type RoamFilters } from '../../roam/types.ts'
  import RoamTuningDrawer from './RoamTuningDrawer.svelte'
  import { classifyRoamGesture } from './roamGesture.ts'
  import { phoneLayout, touchTargets } from '../../shell/phoneLayout.ts'
  import RoamHistoryDrawer from './RoamHistoryDrawer.svelte'
  import RoamModsDrawer from './RoamModsDrawer.svelte'
  import {
    autoStarsPatch,
    formatClock,
    formatLength,
    metricsOf,
    modePatch,
    roamSaveStateOf,
    stageCardsOf,
    localBackgroundPick,
    stageCoverCandidates,
    stageCoverUrl,
    stageStatusKey,
    starRowOf,
    tripLogOf,
    tripSummaryOf,
    tuningSummaryOf,
    ROAM_HOST_VARS,
    type MetricKey,
  } from './roamStageModel.ts'
  import {
    INITIAL_STAGE_COVER,
    coverExhausted,
    isCurrentFull,
    stageCoverBase,
    stageCoverBaseFailed,
    stageCoverDecoded,
    stageCoverRevealed,
    stageCoverView,
    syncStageCover,
    type StageCoverInputs,
    type StageCoverState,
  } from './roamCover.ts'

  interface Props {
    onBack: () => void
    /** 设置抽屉、点唱机、谱面列表这类全局浮层开着：本屏不收键。 */
    overlayOpen?: boolean
  }
  let { onBack, overlayOpen = false }: Props = $props()

  // ---- 度量：同选歌页（官方两层缩放链，`songSelectLayout.ts`），写到根节点上，页脚、返回钮、抽屉、logo 占位都读它 -----------------
  let viewportW = $state(typeof window === 'undefined' ? 1280 : window.innerWidth)
  let viewportH = $state(typeof window === 'undefined' ? 720 : window.innerHeight)
  const metrics = $derived(songSelectMetrics(viewportW, viewportH))
  const cssVars = $derived(songSelectCssVars(metrics))
  // #192 U2：竖屏的底部抽屉挂在 body 下，继承不到根节点上的这串变量，经 context 交给它（`RoamDrawer.svelte`）。
  setContext(ROAM_HOST_VARS, () => cssVars)

  // ---- 会话 ------------------------------------------------------------------------------------------------------------------
  let cards = $state<readonly RoamCard[]>([])
  /** #87：开过局、没打到结算就退出的集合（卡上标「试过」）。 */
  let tried = $state<ReadonlySet<number>>(new Set())
  let filling = $state(false)
  let lastWater = $state<WaterResult | null>(null)
  let attached: AppRoam | null = null
  let unsubscribeSession: (() => void) | null = null

  function attachSession(): boolean {
    const roam = appRoam()
    if (roam === attached) return false
    unsubscribeSession?.()
    attached = roam
    lastWater = null
    cards = roam.session.list()
    tried = new Set(roam.session.triedSetIds())
    unsubscribeSession = roam.session.subscribe(() => {
      cards = roam.session.list()
      tried = new Set(roam.session.triedSetIds())
    })
    return true
  }

  /** #216：正在补的那一轮开始之后条件又变了（画像重读过）：这一轮完了再补一轮，按新条件翻。 */
  let fillAgain = false
  /** `again`：正在补时不丢掉这次请求，排到这一轮之后。 */
  async function fill(again = false): Promise<void> {
    if (filling) {
      if (again) fillAgain = true
      return
    }
    attachSession()
    filling = true
    try {
      lastWater = await appRoam().session.fill()
    } catch (error) {
      // #87：离开漫游时漫游的联网闸门关上（`appRadio.ts` 的 `leaveRoam`），还在翻页的那一轮随之中止：这是预期的收尾，不是故障。
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.error('[roam] filling the list failed', error)
      lastWater = 'failed'
    } finally {
      filling = false
      if (fillAgain) {
        fillAgain = false
        void fill()
      }
    }
  }

  async function arrive(): Promise<void> {
    const fresh = attachSession()
    const { session } = appRoam()
    if (fresh) {
      await session.restore()
      // 快照可能是别的模式的（上次离开后在工具栏换了模式）：摆回来之后同样撤掉别的模式的卡。
      session.retainMode()
    }
    // #216：台上的卡是按另一位主人的画像挑的（游客时期的快照、上次离开后在主菜单登录 / 退出了）：先按此刻的画像换掉。
    // #217：在播的 `list[0]` 只在它就是此刻点唱机还在放的那首（#199 离开漫游时接着放的）时留着；刷新页面后摆回的、或那首已经停了 / 换了，不合新画像也撤。
    if (session.profileOutdated()) {
      const onAir = session.list()[0]
      await syncProfile(false, onAir !== undefined && (await stillSounding(onAir.set.setId)))
    }
    if (lastWater === null || lastWater === 'failed' || session.list().length < currentRoamFilters().listSize) void fill()
  }

  function onRoamReset(): void {
    unsubscribeSession?.()
    unsubscribeSession = null
    attached = null
    cards = []
    tried = new Set()
    lastWater = null
    void arrive()
    enterRoam() // 删全部之后电台跟着新会话重新进来
  }

  const stage = $derived(stageCardsOf(cards))
  const card = $derived(stage.current)
  const nextCard = $derived(stage.next)

  // ---- 过滤条件（调谐抽屉）：改动立即写进设置；#218 起接下来的几张随即按新条件重排（在播的、开局的、开局时预下载的不动，`session.retune`） ----------
  let filters = $state<RoamFilters>(currentRoamFilters())
  let suggestion = $state<readonly [number, number] | null>(null)
  /** #50 D2：建议里用上的官方 Best 条数（调谐抽屉那行说明只在登录且 > 0 时出现）。 */
  let officialSamples = $state(0)
  let refillTimer: ReturnType<typeof setTimeout> | null = null

  function writeFilters(next: RoamFilters): void {
    filters = next
    setSetting(SETTINGS_SCHEMA.roamFilters, next)
  }

  function updateFilters(patch: Partial<RoamFilters>): void {
    const before = filters
    writeFilters(sanitizeRoamFilters({ ...filters, ...patch }))
    if (before.mode !== filters.mode) {
      // 换了模式：别的模式的卡立即撤下、马上补（模式是漫游台的「频道」）。
      appRoam().session.retainMode()
      void refreshSuggestion().then(() => fill())
      return
    }
    if (before.maniaKeys !== filters.maniaKeys || before.autoStars !== filters.autoStars) void refreshSuggestion()
    // #216：来源在仅本地与在线 / 混合之间换档：已登录时画像的主人跟着换（仅本地不读官方 Best），重读画像。
    if (before.source !== filters.source) void syncProfile()
    if (refillTimer !== null) clearTimeout(refillTimer)
    refillTimer = setTimeout(() => {
      refillTimer = null
      // #218：接下来的几张立即按新条件重排（只钉在播的、开局的、开局时预下载的），池重新翻，再补（正在补的那一轮之后再补一轮）。
      appRoam().session.retune()
      void fill(true)
    }, 600)
  }

  /** 自动星级：按本地成绩（当前模式、键数）算建议区间；开着且有建议时写进过滤条件。#50 D2：登录后也读官方 Best（24 小时一拉，平时只读缓存）。 */
  async function refreshSuggestion(): Promise<void> {
    const next = await suggestRoamStars()
    suggestion = next.stars
    officialSamples = next.officialSamples
    const patch = autoStarsPatch(filters, suggestion)
    if (patch !== null) writeFilters(sanitizeRoamFilters({ ...filters, stars: patch }))
  }

  /**
   * #216：画像的主人换了（登录、启动时恢复登录、退出、来源在仅本地与在线之间切换）或登录浮层点了刷新（`force`）：
   * 先重算建议星级（自动星级开着就写进过滤条件），再让会话重读画像、撤掉不合的旧卡、池重新翻，最后补满（正在补的那一轮之后再补一轮）。
   */
  async function syncProfile(force = false, keepOnAir = true): Promise<void> {
    attachSession()
    if (!force && !appRoam().session.profileOutdated()) return
    await refreshSuggestion()
    await appRoam().session.reprofile({ keepOnAir })
    void fill(true)
  }

  /**
   * #217：进漫游台这一刻（电台接手之前）点唱机在放什么。读的是 #199 的接续状态：`jukebox.currentTrack` 与 `jukebox.sounding()`——
   * 离开漫游时还在响的电台曲目留在点唱机里接着放（`exitRadio` 的 `keepSounding`），id 是 `radioTrackId(在线集合号)`；库里也有这一集时认回库队列，
   * id 是库里那一集的 id。电台回来时按同样两个 id 接过去（`jukebox.adoptRadio`）。挂载时读一次：之后电台对台会把当前曲目换成台上的卡。
   */
  const heardAtMount = { trackId: jukebox.currentTrack?.id ?? null, sounding: jukebox.sounding() }
  /** #217：这张卡（在线集合号）就是进漫游台时点唱机还在放的那首。 */
  async function stillSounding(onlineSetId: number): Promise<boolean> {
    if (!heardAtMount.sounding || heardAtMount.trackId === null) return false
    if (heardAtMount.trackId === radioTrackId(onlineSetId)) return true
    return heardAtMount.trackId === (await setIdForOnline(onlineSetId))
  }

  const starRow = $derived(starRowOf(filters, suggestion))
  const officialNote = $derived($osuAccount.phase === 'signedIn' && officialSamples > 0 ? t(RoamStrings.officialNote, { count: officialSamples }) : null)

  // #50 D2：在漫游台上登录 / 退出（或登录在进漫游台之后才恢复好）：重算一次建议，画像吃上（或丢掉）官方 Best。
  // #216：不止重算建议：会话重读画像、撤掉登录前按游客画像挑的卡、按新条件重新翻池（`syncProfile`）。
  // 看的是「已登录的是谁」而不只是阶段：没有缓存的资料时，阶段先到 signedIn、用户 id 晚一步才到（`osuAccount.ts` 的 `#restore`）。
  let lastAccountId: number | null = $osuAccount.phase === 'signedIn' ? ($osuAccount.user?.id ?? null) : null
  $effect(() => {
    const id = $osuAccount.phase === 'signedIn' ? ($osuAccount.user?.id ?? null) : null
    untrack(() => {
      if (id === lastAccountId) return
      lastAccountId = id
      void syncProfile()
    })
  })
  const tuning = $derived(tuningSummaryOf(filters))

  // 工具栏的 4 个模式图标切换漫游的模式（全局模式就是漫游台的模式）。
  $effect(() => {
    const mode = $globalRuleset
    untrack(() => {
      const patch = modePatch(filters, mode)
      if (patch !== null) updateFilters(patch)
    })
  })

  function resetFilters(): void {
    updateFilters({ ...DEFAULT_ROAM_FILTERS, mode: filters.mode })
  }

  // ---- 本趟 ------------------------------------------------------------------------------------------------------------------
  let trip = $state(tripSummaryOf(currentTripAccuracies()))
  /** #87：流的位置（本趟第几首，玩过、跳过都算）。 */
  let position = $state(currentTripPosition())

  // ---- 库里已有、下载状态 --------------------------------------------------------------------------------------------------
  let localIds = $state<ReadonlySet<number>>(currentLocalSetIds())
  let views = $state<Record<number, DownloadView | null>>({})
  const viewOf = (setId: number): DownloadView | null => views[setId] ?? downloads.viewOf(setId)

  // ---- 漫游缓存与保存到曲库（#87）-------------------------------------------------------------------------------------------
  /** 漫游缓存里的在线集合号与在搬的集合（订阅缓存）。 */
  let cacheIds = $state<ReadonlySet<number>>(roamCache.ids())
  let savingIds = $state<ReadonlySet<number>>(new Set())
  let cacheLimit = $state(currentRoamCacheLimit())
  function readCache(): void {
    cacheIds = roamCache.ids()
    savingIds = new Set([...cacheIds, ...localIds].filter((id) => roamCache.saving(id)))
  }
  const saveState = $derived(card === null ? 'none' : roamSaveStateOf(card.set.setId, localIds, cacheIds, savingIds.has(card.set.setId)))
  async function saveToLibrary(onlineSetId: number): Promise<void> {
    const result = await saveRoamSetToLibrary(onlineSetId)
    if (result === 'failed') void pushError(t(RoamStrings.saveFailed))
  }
  function setCacheLimit(next: number): void {
    cacheLimit = next
    setSetting(SETTINGS_SCHEMA.roamCacheLimit, next)
    applyRoamCacheLimit()
  }
  /** #87 Q10：「手打结算后自动下一首」（设置 `roamAutoNextAfterHuman`，结算时 `App.handleFinish` 读）。 */
  let autoNextAfterHuman = $state(getSetting(SETTINGS_SCHEMA.roamAutoNextAfterHuman))
  function setAutoNextAfterHuman(next: boolean): void {
    autoNextAfterHuman = next
    setSetting(SETTINGS_SCHEMA.roamAutoNextAfterHuman, next)
  }
  /** #135：「从电台当前位置开打」（设置 `roamResumeFromRadio`，放行时 `App.handleLoaderRelease` 读）。 */
  let resumeFromRadio = $state(getSetting(SETTINGS_SCHEMA.roamResumeFromRadio))
  function setResumeFromRadio(next: boolean): void {
    resumeFromRadio = next
    setSetting(SETTINGS_SCHEMA.roamResumeFromRadio, next)
  }

  // ---- 开始游玩 / 换一首 -----------------------------------------------------------------------------------------------------
  /** 按了开始、还在下载或导入的那张（在线难度号）。 */
  let pending = $state<number | null>(null)
  let failed = $state<number | null>(null)

  type StartState = { kind: 'idle' | 'downloading' | 'importing' | 'failed' | 'starting'; progress: number | null }
  const startState = $derived.by((): StartState => {
    if (card === null) return { kind: 'idle', progress: null }
    const view = viewOf(card.set.setId)
    // #87：上台就在后台预下载（电台与预下载窗口）。玩家没按开始时按钮照常可按（按下去等同一次下载，不另起），进度显示在电台那一行；按了才把进度挪到按钮上。
    const pressed = pending === card.diff.beatmapId
    if (pressed && (view?.phase === 'queued' || view?.phase === 'downloading')) return { kind: 'downloading', progress: view.progress }
    if (pressed && view?.phase === 'importing') return { kind: 'importing', progress: 1 }
    if (failed === card.diff.beatmapId || view?.phase === 'failed') return { kind: 'failed', progress: null }
    if (pending === card.diff.beatmapId) return { kind: 'starting', progress: null }
    return { kind: 'idle', progress: null }
  })
  const startLabel = $derived.by(() => {
    switch (startState.kind) {
      case 'downloading':
        return startState.progress === null ? t(RoamStrings.startDownloadingUnknown) : t(RoamStrings.startDownloading, { percent: Math.round(startState.progress * 100) })
      case 'importing':
        return t(RoamStrings.startImporting)
      case 'failed':
        return t(RoamStrings.startFailed)
      default:
        return t(RoamStrings.start)
    }
  })
  const busy = $derived(startState.kind === 'downloading' || startState.kind === 'importing' || startState.kind === 'starting')

  async function start(): Promise<void> {
    const c = card
    if (c === null || pending !== null) return
    pending = c.diff.beatmapId
    failed = null
    // #135：按下这一刻点唱机在放什么（整曲还是缓冲中的试听），开局时据此决定要不要从电台当前位置接续。
    noteRoamStartPress(c.set.setId)
    try {
      const result = await appRoam().session.play(c.diff.beatmapId)
      // 玩家在通知卡上取消了下载（`cancelled`）：按钮回到「开始游玩」，不报失败。
      if (result === 'failed') failed = c.diff.beatmapId
    } catch (error) {
      console.error('[roam] starting the card failed', error)
      failed = c.diff.beatmapId
    } finally {
      pending = null
    }
  }

  async function another(): Promise<void> {
    const c = card
    if (c === null) return
    if (failed === c.diff.beatmapId) failed = null
    const { session } = appRoam()
    await session.skip(c.diff.beatmapId)
    if (session.list().length < currentRoamFilters().listSize && !filling) void fill()
  }

  // ---- 漫游电台（#87）：在播的卡经点唱机放完整首；还没下好时官方试听顶着（循环），这一行显示缓冲进度（Q8）--------------------------------
  // 放什么、什么时候换由电台控制器管（`src/roam/radio.ts`，装配在 `appRadio.ts`）；这里只读状态、转发暂停与拖动。点唱机浮层的暂停、拖动、下一首与这里是同一个点唱机，两边自然同步。
  type AirKind = 'none' | 'buffering' | 'playing' | 'paused' | 'failed'
  /** `sounding`：此刻在出声（放完整首没暂停，或缓冲中试听没暂停）。 */
  let air = $state<{ kind: AirKind; timeMs: number; lengthMs: number; percent: number | null; progress: number; sounding: boolean }>({ kind: 'none', timeMs: 0, lengthMs: 0, percent: null, progress: 0, sounding: false })
  /** 每帧读一次电台、点唱机与试听（只在本屏挂着时跑）。 */
  function readAir(): void {
    const c = card
    const state = roamRadio()?.state()
    if (c === null || state === undefined || state.beatmapId !== c.diff.beatmapId) {
      if (air.kind !== 'none') air = { kind: 'none', timeMs: 0, lengthMs: 0, percent: null, progress: 0, sounding: false }
      return
    }
    if (state.phase === 'failed') {
      air = { kind: 'failed', timeMs: 0, lengthMs: 0, percent: null, progress: 0, sounding: false }
      return
    }
    if (state.phase === 'buffering') {
      const p = previews.position()
      const ofThis = p !== null && p.setId === c.set.setId
      air = {
        kind: 'buffering',
        timeMs: ofThis ? p.time * 1000 : 0,
        lengthMs: ofThis && p.duration !== null ? p.duration * 1000 : 0,
        percent: state.progress === null ? null : Math.round(state.progress * 100),
        progress: ofThis && p.duration !== null && p.duration > 0 ? Math.min(1, p.time / p.duration) : 0,
        sounding: previews.sounding(),
      }
      return
    }
    const snap = jukebox.getSnapshot()
    const current = snap.currentIndex >= 0 ? snap.queue[snap.currentIndex] : undefined
    if (state.phase !== 'playing' || current?.id !== radioTrackId(c.set.setId)) {
      if (air.kind !== 'none') air = { kind: 'none', timeMs: 0, lengthMs: 0, percent: null, progress: 0, sounding: false }
      return
    }
    const timeMs = jukebox.currentTimeMs()
    const lengthMs = jukebox.currentLengthMs()
    air = { kind: snap.playing ? 'playing' : 'paused', timeMs, lengthMs, percent: null, progress: lengthMs > 0 ? Math.min(1, timeMs / lengthMs) : 0, sounding: snap.playing }
  }
  const airSeekable = $derived(air.kind === 'playing' || air.kind === 'paused')
  const airText = $derived.by(() => {
    switch (air.kind) {
      case 'buffering':
        return air.percent === null ? t(RoamStrings.bufferingUnknown) : t(RoamStrings.buffering, { percent: air.percent })
      case 'playing':
        return t(RoamStrings.onAir, { time: formatClock(air.timeMs / 1000), length: formatClock(air.lengthMs / 1000) })
      case 'paused':
        return t(RoamStrings.onAirPaused, { time: formatClock(air.timeMs / 1000), length: formatClock(air.lengthMs / 1000) })
      case 'failed':
        return t(RoamStrings.radioFailed)
      default:
        return null
    }
  })
  /** 暂停 / 接着放：同点唱机浮层的播放键（缓冲中暂停的是顶着的试听）。 */
  function toggleAir(): void {
    jukebox.togglePlayPause()
  }
  /** 拖动 / 点进度条：同点唱机浮层的进度条（只在放完整曲目时可拖）。 */
  let airBarEl = $state<HTMLDivElement | null>(null)
  let airDragging = false
  function seekAirAt(clientX: number): void {
    if (!airSeekable || airBarEl === null) return
    const r = airBarEl.getBoundingClientRect()
    if (r.width <= 0) return
    const fraction = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
    jukebox.seekTo(fraction * jukebox.currentLengthMs())
  }
  function onAirBarDown(e: PointerEvent): void {
    if (e.button !== 0 || !airSeekable) return
    airDragging = true
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    seekAirAt(e.clientX)
  }
  function onAirBarMove(e: PointerEvent): void {
    if (airDragging) seekAirAt(e.clientX)
  }
  function onAirBarUp(): void {
    airDragging = false
  }
  function onAirBarKey(e: KeyboardEvent): void {
    if (!airSeekable) return
    const step = e.key === 'ArrowLeft' ? -5000 : e.key === 'ArrowRight' ? 5000 : 0
    if (step === 0) return
    e.preventDefault()
    e.stopPropagation()
    jukebox.seekTo(Math.min(jukebox.currentLengthMs(), Math.max(0, jukebox.currentTimeMs() + step)))
  }

  // ---- 抽屉 ------------------------------------------------------------------------------------------------------------------
  type Drawer = 'tuning' | 'history' | 'mods'
  let drawer = $state<Drawer | null>(null)
  let history = $state<readonly RoamHistoryEntry[]>([])
  /** #192 U2：竖屏底部抽屉里画的是哪一个：关上（`drawer` 变 null）之后仍是刚才那个，收起动画才走得完；下次打开别的再换。 */
  let sheetDrawer = $state<Drawer | null>(null)
  const shownDrawer = $derived($phoneLayout === 'portrait' ? (drawer ?? sheetDrawer) : drawer)
  function toggleDrawer(d: Drawer): void {
    drawer = drawer === d ? null : d
    if (drawer !== null) sheetDrawer = drawer
    uiSounds.play({ sample: drawer === null ? 'overlayPopOut' : 'overlayPopIn', tag: `roam-${d}` })
    if (drawer === 'history') void loadHistory()
  }
  /** #120：巡航记录只列人亲手打完的局（历史本身照记每一种结局）。 */
  async function loadHistory(): Promise<void> {
    history = tripLogOf(await appRoam().session.listHistory())
  }
  async function replayHistory(e: RoamHistoryEntry): Promise<void> {
    const lib = await setIdForOnline(e.setId)
    if (lib !== null) requestRoamStart(lib, { beatmapId: e.beatmapId, md5: e.md5 })
  }
  /** 巡航记录里库里、缓存里都没有的那一集：重新下载（来源 `roam`，进缓存）再保存到曲库。 */
  async function redownloadHistory(e: RoamHistoryEntry): Promise<void> {
    await downloads.request(listingCardOfHistory(e), 'roam')
    if (roamCache.has(e.setId)) await saveToLibrary(e.setId)
  }

  // ---- 文案 ------------------------------------------------------------------------------------------------------------------
  const mods = $derived($activeModsStore.acronyms)
  /** 调谐抽屉底部的镜像提示（谱面列表顶部那条的短版）：点名这次会用到的镜像（自动 = Mino 与 osu.direct 两家），#122 起是浏览源与下载源的并集。
   *  #133：搜索走官方（自动且已登录，或锁定官方）时换成官方的写法：搜索写官方（失败时用镜像 / 只用官方 / 需先登录），下载点名镜像。 */
  const notice = $derived.by(() => {
    const signedIn = $osuAccount.phase === 'signedIn'
    const browse = effectiveBrowseSetting(storedBrowseMirrorSetting(), relayStateOf($osuAccount.phase) !== 'disabled')
    const uses = (setting: BrowseSetting, mirror: 'mino' | 'osudirect'): boolean => setting === 'auto' || setting === mirror
    const labels = (pred: (m: 'mino' | 'osudirect') => boolean): string =>
      (['mino', 'osudirect'] as const)
        .filter(pred)
        .map((m) => ADAPTERS[m].label)
        .join(' / ')
    if (browse === 'official' || (browse === 'auto' && signedIn)) {
      const search = browse === 'auto' ? ListingStrings.searchOfficialAuto : signedIn ? ListingStrings.searchOfficialOnly : ListingStrings.searchOfficialSignIn
      return t(RoamStrings.stageNoticeOfficial, { search: t(search), mirrors: labels((m) => uses(currentDownloadMirrorSetting(), m)) })
    }
    return t(RoamStrings.stageNotice, { mirrors: labels((m) => uses(browse, m) || uses(currentDownloadMirrorSetting(), m)) })
  })
  const STATUS_TEXT: Record<ListingStatus | 'local', () => string> = {
    local: () => t(RoamStrings.stageLocalStatus),
    ranked: () => t(ListingStrings.statusRanked),
    approved: () => t(ListingStrings.statusRanked),
    qualified: () => t(ListingStrings.statusQualified),
    loved: () => t(ListingStrings.statusLoved),
    pending: () => t(ListingStrings.statusPending),
    wip: () => t(ListingStrings.statusWip),
    graveyard: () => t(ListingStrings.statusGraveyard),
  }
  function reasonText(c: RoamCard): string {
    switch (c.reason) {
      case 'stars':
        return t(RoamStrings.reasonStars)
      case 'mapper':
        return t(RoamStrings.reasonMapper)
      case 'length':
        return t(RoamStrings.reasonLength)
      case 'tags':
        return t(RoamStrings.reasonTags)
      case 'explore':
        return t(RoamStrings.reasonExplore)
    }
  }
  /** 状态条里的模式名（官方四个 ruleset 的显示名）。 */
  const MODE_NAME: Record<RulesetId, string> = { osu: 'osu!', taiko: 'osu!taiko', catch: 'osu!catch', mania: 'osu!mania' }
  const METRIC_LABEL: Record<MetricKey, () => string> = {
    keys: () => t(RoamStrings.metricKeys),
    ln: () => t(RoamStrings.metricLn),
    cs: () => 'CS',
    ar: () => 'AR',
    od: () => 'OD',
    hp: () => 'HP',
  }
  const starText = (stars: number): string => starTextCss(stars) ?? (starTextBand(stars) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)')
  const titleOf = (c: RoamCard): string => metadataText(c.set.title, c.set.titleUnicode)
  const artistOf = (c: RoamCard): string => metadataText(c.set.artist, c.set.artistUnicode)

  const tripText = $derived(
    trip.averageAccuracy === null
      ? t(RoamStrings.trip, { count: trip.played })
      : `${t(RoamStrings.trip, { count: trip.played })} · ${t(RoamStrings.tripAverage, { accuracy: formatAccuracy(trip.averageAccuracy) })}`,
  )
  const showLoading = $derived(card === null && (filling || lastWater === null))
  const showEmpty = $derived(card === null && !filling && lastWater === 'exhausted')
  const showFailed = $derived(card === null && !filling && lastWater === 'failed')
  const listState = $derived(card !== null ? 'card' : showFailed ? 'failed' : showEmpty ? 'empty' : 'loading')

  // ---- 封面：模糊的小图先铺，大图加载解码完淡入（#199）；全失败停在小图上 ------------------------------------------------------------------------------
  // #170：回退链在 `roamStageModel.ts` 的 `stageCoverCandidates`（本地背景 → fullsize → cover@2x → #122 的镜像背景图），每个地址失败一次就记下、不再试。
  // 地址里有集合号（本地图是这张卡专属的 blob 地址），换卡不用清。
  const failedCovers = new SvelteSet<string>()
  /** 当前卡的本地背景：`pending` 时还在库里取（这时不发网络请求，免得库里明明有图还先去拉官方）；`null` = 库里没有这一集或集里没有背景。 */
  let localCover = $state<{ readonly setId: number; readonly url: string | null } | 'pending' | null>(null)
  $effect(() => {
    const current = card
    const inLibrary = current !== null && localIds.has(current.set.setId)
    if (current === null || !inLibrary) {
      localCover = null
      return
    }
    let cancelled = false
    let objectUrl: string | null = null
    localCover = 'pending'
    void loadLocalBackground(current.set.setId, current.diff.beatmapId).then((blob) => {
      if (cancelled) return
      objectUrl = blob === null ? null : URL.createObjectURL(blob)
      localCover = { setId: current.set.setId, url: objectUrl }
    })
    return () => {
      cancelled = true
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl)
    }
  })
  async function loadLocalBackground(onlineSetId: number, beatmapId: number): Promise<Blob | null> {
    try {
      const pick = localBackgroundPick(await library.meta.values(), onlineSetId, beatmapId)
      if (pick === null) return null
      const archive = await loadArchiveUncached(pick.librarySetId, [pick.file])
      const bytes = archive ? getArchiveFile(archive, pick.file) : undefined
      return bytes ? new Blob([bytes as BlobPart], { type: guessImageMime(pick.file) }) : null
    } catch (error) {
      // 取不到本地图不是故障可见的地方：照常走网络回退链（官方封面），只留一条日志。
      console.error('[roam] loading the local stage background failed', error)
      return null
    }
  }
  /** 这张卡自己的本地背景：`pending` 还在取，`null` 没有，字符串是 blob 地址。 */
  const localForCard = $derived(card === null || localCover === null ? null : localCover === 'pending' ? 'pending' : localCover.setId === card.set.setId ? localCover.url : null)
  const coverUrl = $derived(
    card === null || localForCard === 'pending' ? null : stageCoverUrl(card.set, localForCard, failedCovers),
  )

  // #199 渐进加载（`roamCover.ts`）：先铺模糊的小图（卡片封面 `covers/card.jpg`），大图透明地挂着加载，`load` 与 `decode()` 都完成才淡入；
  // 换卡、换回退地址时 `token` 加一，旧一轮的加载结果对不上就丢掉。回退链走到头时停在小图上，记一条错误。
  let cover = $state<StageCoverState>(INITIAL_STAGE_COVER)
  const coverView = $derived(stageCoverView(cover))
  $effect(() => {
    const c = card
    const next: StageCoverInputs = {
      key: c === null ? null : `${c.set.setId}:${c.diff.beatmapId}`,
      base: c === null ? null : stageCoverBase(c.set, localForCard),
      full: coverUrl,
      localPending: localForCard === 'pending',
    }
    untrack(() => {
      const synced = syncStageCover(cover, next)
      if (synced === cover) return
      // 本地曲库来的卡没有本地背景时链本来就是空的（#199，没有封面的兜底），不算失败。
      if (coverExhausted(cover, synced) && c !== null && stageCoverCandidates(c.set, localForCard === 'pending' ? null : localForCard).length > 0) console.error('[roam] every stage cover failed to load; staying on the blurred card cover', { setId: c?.set.setId, tried: [...failedCovers].filter((u) => u.includes(`/${c?.set.setId}`)) })
      cover = synced
    })
  })
  /** 大图元素与它发起时的那一轮（`data-token`）、地址。 */
  function fullCoverOf(e: Event): { img: HTMLImageElement; token: number; url: string } {
    const img = e.currentTarget as HTMLImageElement
    return { img, token: Number(img.dataset['token']), url: img.getAttribute('src') ?? '' }
  }
  function onFullCoverLoad(e: Event): void {
    const f = fullCoverOf(e)
    void f.img.decode().then(
      () => (cover = stageCoverDecoded(cover, f.token, f.url)),
      // 解码失败与加载失败一样：回退链换下一个地址（`load` 之后解码失败少见，图本身坏了）。
      () => onFullCoverError(f),
    )
  }
  function onFullCoverError(f: { token: number; url: string }): void {
    if (isCurrentFull(cover, f.token, f.url)) failedCovers.add(f.url)
  }

  /** 台的根元素（→ 换卡时放掉台上按钮的焦点）。 */
  let stageEl = $state<HTMLElement | null>(null)

  // ---- 键盘：Enter 开始、→ 换一首、T 调谐、H 巡航记录、Esc 先关抽屉再返回 ---------------------------------------------------------
  function handleKeydown(e: KeyboardEvent): void {
    if (overlayOpen || !screenHotkeysEnabled() || e.defaultPrevented) return
    const target = e.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      if (e.key !== 'Escape') return
      const input = target as HTMLInputElement
      if (input.type !== 'range') return
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return
    // 抽屉里的控件（星级区间的手柄、分段单选、标签）自己吃方向键与 Enter：焦点在抽屉里时不换卡、不开局。
    const inDrawer = target?.closest('[data-roam-drawer]') != null
    switch (e.code) {
      case 'Escape':
        e.preventDefault()
        if (drawer !== null) toggleDrawer(drawer)
        else onBack()
        return
      case 'Enter':
      case 'NumpadEnter':
        if (target?.tagName === 'BUTTON' || inDrawer) return
        e.preventDefault()
        void start()
        return
      case 'ArrowRight':
        if (target?.getAttribute('type') === 'range' || inDrawer) return
        e.preventDefault()
        // #87：换了卡，台上按钮（鼠标点过的「换一首」等）的焦点不留着接下一次 Enter（下一次 Enter 是开始游玩）。
        releaseButtonFocusWithin(stageEl)
        void another()
        return
      case 'KeyT':
        e.preventDefault()
        toggleDrawer('tuning')
        return
      case 'KeyH':
        e.preventDefault()
        toggleDrawer('history')
        return
    }
  }

  // ---- #159 触屏手势：滑动换歌、点按开局（判定在 `roamGesture.ts`，语义见那里的头注释）---------------------------------------
  // 只认手指与笔（`pointerType` 为 touch / pen），鼠标照旧，桌面行为不变。按在按钮、链接、进度条、页脚、状态条、抽屉上的不算（它们有自己的点击与拖动）；
  // 抽屉开着、全局浮层开着、台上没有卡时都不收。第二根手指按下就作废这一次（双指不是滑动）。
  // 台的根节点 `touch-action: none`：浏览器不拿这一划去平移、下拉刷新或缩放（台本身不滚动；抽屉里的滚动列表是滚动容器，平移在它们那里照常）。
  const GESTURE_IGNORE = 'button, a, input, select, textarea, [role="slider"], [data-roam-drawer], [data-screen-footer], .rs-strip'
  let gesture: { id: number; x: number; y: number; t: number } | null = null
  function onGestureDown(e: PointerEvent): void {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return
    if (!e.isPrimary) {
      gesture = null
      return
    }
    gesture = null
    if (drawer !== null || overlayOpen || card === null || !screenHotkeysEnabled()) return
    const target = e.target instanceof Element ? e.target : null
    if (target?.closest(GESTURE_IGNORE)) return
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp }
  }
  function onGestureUp(e: PointerEvent): void {
    const g = gesture
    if (g === null || e.pointerId !== g.id) return
    gesture = null
    if (drawer !== null || overlayOpen || card === null) return
    switch (classifyRoamGesture({ dx: e.clientX - g.x, dy: e.clientY - g.y, durationMs: e.timeStamp - g.t })) {
      case 'next':
        releaseButtonFocusWithin(stageEl)
        void another()
        return
      case 'previous':
        jukebox.prev()
        return
      case 'tap':
        void start()
        return
    }
  }
  function onGestureCancel(e: PointerEvent): void {
    if (gesture !== null && e.pointerId === gesture.id) gesture = null
  }
  // 监听挂在台的根节点上（台不是交互元素，手势只是触屏的快捷方式，键盘与读屏照旧用台上的按钮）。
  $effect(() => {
    const el = stageEl
    if (el === null) return
    el.addEventListener('pointerdown', onGestureDown)
    el.addEventListener('pointerup', onGestureUp)
    el.addEventListener('pointercancel', onGestureCancel)
    return () => {
      el.removeEventListener('pointerdown', onGestureDown)
      el.removeEventListener('pointerup', onGestureUp)
      el.removeEventListener('pointercancel', onGestureCancel)
    }
  })

  // ---- 共享 logo：右下角的占位（同选歌页：页脚右下的 facade，缩到 0.4），点击 = 开始游玩 ----------------------------------------
  let logoFacadeEl = $state<HTMLDivElement | null>(null)
  // #192：竖屏不认领 logo（同选歌页）：页脚右下放不下整颗，只会露出半个裁出屏的圆；开始游玩由台上的「开始游玩」钮担当。转回横屏时重新认领。
  const logoWanted = $derived($phoneLayout !== 'portrait')
  $effect(() => {
    if (!logoWanted) return
    const claim = untrack(() =>
      claimSharedLogo({
        // 漫游台与选歌页同级（紧挨主菜单之上），logo 的交接按选歌页那一档走。
        owner: 'select',
        input: 'click',
        get disabled() {
          return card === null || busy
        },
        get ariaLabel() {
          return t(RoamStrings.logoStart)
        },
        geometry() {
          if (!logoFacadeEl) return null
          const r = logoFacadeEl.getBoundingClientRect()
          return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, restScale: LOGO_SCALE, visualDiameterAtRest: r.width }
        },
        onActivate: () => void start(),
      }),
    )
    return () => claim.release()
  })

  onMount(() => {
    // 漫游台不按年份筛（调谐里没有年份）：旧设置里收窄过的年份放回全范围，不留玩家看不见的过滤。
    const f = currentRoamFilters()
    if (f.years[0] !== DEFAULT_ROAM_FILTERS.years[0] || f.years[1] !== DEFAULT_ROAM_FILTERS.years[1]) writeFilters({ ...f, years: DEFAULT_ROAM_FILTERS.years })
    void refreshSuggestion().then(() => arrive())
    const offDownloads = downloads.subscribe((setId, view) => {
      views = { ...views, [setId]: view }
    })
    const offLocal = subscribeLocalSetIds((ids) => (localIds = ids))
    void roamCache.load().then(readCache)
    const offCache = roamCache.subscribe(readCache)
    const offReset = subscribeRoamReset(onRoamReset)
    // #216：登录浮层的「刷新」重拉了官方 Best：重读画像。
    const offBestRefreshed = osuApi.subscribeRefreshed(() => void syncProfile(true))
    const offTrip = subscribeRoamTrip(() => {
      trip = tripSummaryOf(currentTripAccuracies())
      position = currentTripPosition()
    })
    // #87：电台上台（点唱机进电台模式、预下载窗口开始），从结算页回来时重新对台。电台的进度每帧读（只在本屏挂着时跑）。
    enterRoam()
    let raf = 0
    const tick = (): void => {
      readAir()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      offDownloads()
      offLocal()
      offCache()
      offReset()
      offBestRefreshed()
      offTrip()
      if (refillTimer !== null) clearTimeout(refillTimer)
      unsubscribeSession?.()
      unsubscribeSession = null
      // 开局、离开：电台不再跟会话换台（离开漫游由 `App.svelte` 的 `leaveRoam` 收尾：点唱机换回库、停试听、取消漫游的下载）。
      roamStageHidden()
    }
  })
</script>

<svelte:window bind:innerWidth={viewportW} bind:innerHeight={viewportH} onkeydown={handleKeydown} />

<main
  class="roam-stage"
  bind:this={stageEl}
  data-testid="roam-stage"
  data-state={listState}
  data-drawer={drawer ?? 'none'}
  data-phone-layout={$phoneLayout ?? undefined}
  data-touch={$touchTargets ? '' : undefined}
  style={cssVars}
>
  <!-- 封面铺满全屏（封面代表这张谱面；没有、加载失败时只剩石墨底）。 -->
  <div class="rs-backdrop" aria-hidden="true">
    {#if coverView.base !== null}
      {#key coverView.base}
        <img class="rs-cover-base" src={coverView.base} alt="" decoding="async" onerror={(e) => (cover = stageCoverBaseFailed(cover, (e.currentTarget as HTMLImageElement).getAttribute('src') ?? ''))} data-testid="roam-cover-base" />
      {/key}
    {/if}
    {#if coverView.full !== null}
      {#key `${cover.token}|${coverView.full}`}
        <img
          class="rs-cover"
          class:is-visible={coverView.fullVisible}
          src={coverView.full}
          alt=""
          decoding="async"
          data-token={cover.token}
          onload={onFullCoverLoad}
          onerror={(e) => onFullCoverError(fullCoverOf(e))}
          ontransitionend={(e) => {
            const f = fullCoverOf(e)
            if (e.propertyName === 'opacity') cover = stageCoverRevealed(cover, f.token, f.url)
          }}
          data-testid="roam-cover"
        />
      {/key}
    {/if}
    <div class="rs-dim"></div>
    <div class="rs-scrim"></div>
    <div class="rs-topscrim"></div>
  </div>

  <!-- 状态条：工具栏下一行。 -->
  <div class="rs-strip" data-testid="roam-strip">
    <div class="rs-strip-left">
      <span class="rs-strip-bar" aria-hidden="true"></span>
      <span class="rs-strip-title">{t(RoamStrings.title)}</span>
      <span class="rs-strip-sub" class:is-arcade={isArcadeMode($playMode)} data-testid="roam-channel" data-play-mode={$playMode}>{filters.autoStars ? `${roamChannelLabel($playMode, MODE_NAME[filters.mode])} · ${t(RoamStrings.stageAutoSubtitle)}` : roamChannelLabel($playMode, MODE_NAME[filters.mode])}</span>
    </div>
    <div class="rs-strip-right">
      {#if card !== null}
        <span class="rs-position" data-testid="roam-position" data-position={position}>{t(RoamStrings.position, { n: position })}</span>
        {#if trip.played > 0 || nextCard !== null}<span class="rs-strip-sep" aria-hidden="true"></span>{/if}
      {/if}
      {#if trip.played > 0}
        <span class="rs-trip" data-testid="roam-trip">{tripText}</span>
        {#if nextCard !== null}<span class="rs-strip-sep" aria-hidden="true"></span>{/if}
      {/if}
      {#if nextCard !== null}
        <button type="button" class="rs-next" onclick={(e) => {
            releasePointerFocus(e)
            void another()
          }} data-testid="roam-next" use:hoverClickSounds={{ tag: 'roam-next' }}>
          <span class="rs-next-label">{t(RoamStrings.upNext)}</span>
          <span class="rs-next-title">{titleOf(nextCard)}</span>
          <span class="rs-next-stars" style:color={starColour(nextCard.diff.stars)}>★ {formatStarRating(nextCard.diff.stars)}</span>
          <span class="rs-next-chevron" aria-hidden="true">›</span>
        </button>
      {/if}
    </div>
  </div>

  <!-- 左下的编辑式信息块。 -->
  <section class="rs-editorial" aria-live="polite" class:is-narrow={drawer !== null}>
    {#if card !== null}
      {#key card.diff.beatmapId}
        <div class="rs-info" data-testid="roam-card" data-set-id={card.set.setId} data-beatmap-id={card.diff.beatmapId}>
          <p class="rs-reason">
            <span class="rs-reason-bar" aria-hidden="true"></span>
            <span class="rs-reason-text" data-testid="roam-reason">{reasonText(card)}</span>
            {#if tried.has(card.set.setId)}<span class="rs-tried" data-testid="roam-tried">{t(RoamStrings.tried)}</span>{/if}
            {#if airText !== null}
              {#if air.sounding}<span class="rs-levels" aria-hidden="true"><i></i><i></i><i></i><i></i></span>{/if}
              <span class="rs-previewing" class:is-buffering={air.kind === 'buffering'} data-testid="roam-air" data-kind={air.kind}>{airText}</span>
            {/if}
          </p>
          <h1 class="rs-title" data-testid="roam-title">{titleOf(card)}</h1>
          <p class="rs-byline">
            <span class="rs-artist">{artistOf(card)}</span>
            <span class="rs-dot" aria-hidden="true">·</span>
            <span>{t(RoamStrings.mappedBy, { creator: card.set.creator })}</span>
            {#if card.set.year !== null}<span class="rs-dot" aria-hidden="true">·</span><span>{card.set.year} {STATUS_TEXT[stageStatusKey(card.set)]()}</span>{:else}<span class="rs-dot" aria-hidden="true">·</span><span>{STATUS_TEXT[stageStatusKey(card.set)]()}</span>{/if}
          </p>
          <div class="rs-primary-metrics">
            <span class="rs-star" style:background={starColour(card.diff.stars)} style:color={starText(card.diff.stars)} data-testid="roam-stars"><span class="rs-star-text">★ {formatStarRating(card.diff.stars)}</span></span>
            <span class="rs-version">{card.diff.version}</span>
            <span class="rs-rule" aria-hidden="true"></span>
            <span class="rs-pair"><span class="rs-pair-label">{t(RoamStrings.length)}</span> {formatLength(card.diff.lengthSec)}</span>
            {#if card.diff.bpm > 0}<span class="rs-pair"><span class="rs-pair-label">BPM</span> {Math.round(card.diff.bpm)}</span>{/if}
          </div>
          {#if metricsOf(card).length > 0}
            <div class="rs-secondary-metrics" data-testid="roam-metrics">
              {#each metricsOf(card) as m (m.key)}
                <span class="rs-pair" data-metric={m.key}><span class="rs-pair-label">{METRIC_LABEL[m.key]()}</span> {m.value}</span>
              {/each}
            </div>
          {/if}
          <div class="rs-air">
            <button
              type="button"
              class="rs-air-toggle"
              aria-label={air.sounding ? t(RoamStrings.radioPause) : t(RoamStrings.radioResume)}
              disabled={air.kind === 'none' || air.kind === 'failed'}
              data-testid="roam-air-toggle"
              onclick={toggleAir}
              use:hoverClickSounds={{ tag: 'roam-air-toggle', enabled: air.kind !== 'none' && air.kind !== 'failed' }}
            >
              {#if !air.sounding && air.kind !== 'none' && air.kind !== 'failed'}
                <svg viewBox="0 0 12 14" aria-hidden="true" focusable="false"><path d="M1 1.2v11.6a.6.6 0 0 0 .9.5l9.6-5.8a.6.6 0 0 0 0-1L1.9.7a.6.6 0 0 0-.9.5z" fill="currentColor" /></svg>
              {:else}
                <svg viewBox="0 0 12 14" aria-hidden="true" focusable="false"><rect x="1.5" y="1" width="3" height="12" rx="0.6" fill="currentColor" /><rect x="7.5" y="1" width="3" height="12" rx="0.6" fill="currentColor" /></svg>
              {/if}
            </button>
            <div
              class="rs-progress"
              class:is-seekable={airSeekable}
              class:is-buffering={air.kind === 'buffering'}
              bind:this={airBarEl}
              role="slider"
              tabindex={airSeekable ? 0 : -1}
              aria-label={t(RoamStrings.radioSeek)}
              aria-disabled={!airSeekable}
              aria-valuemin={0}
              aria-valuemax={Math.round(air.lengthMs / 1000)}
              aria-valuenow={Math.round(air.timeMs / 1000)}
              data-testid="roam-air-progress"
              onpointerdown={onAirBarDown}
              onpointermove={onAirBarMove}
              onpointerup={onAirBarUp}
              onpointercancel={onAirBarUp}
              onkeydown={onAirBarKey}
            >
              <span class="rs-progress-fill" style:width="{air.progress * 100}%"></span>
            </div>
          </div>
        </div>
      {/key}
      <div class="rs-actions">
        <button
          type="button"
          class="rs-start"
          class:is-busy={busy}
          class:is-failed={startState.kind === 'failed'}
          disabled={busy}
          aria-keyshortcuts="Enter"
          data-testid="roam-start"
          data-phase={startState.kind}
          onclick={() => void start()}
          use:hoverClickSounds={{ tag: 'roam-start', enabled: !busy }}
        >
          {#if startState.progress !== null}<span class="rs-start-progress" style:width="{startState.progress * 100}%" aria-hidden="true"></span>
          {:else if startState.kind === 'downloading'}<span class="rs-start-progress is-indeterminate" aria-hidden="true"></span>{/if}
          <span class="rs-start-face">
            <svg class="rs-start-icon" viewBox="0 0 12 14" aria-hidden="true" focusable="false"><path d="M1 1.2v11.6a.6.6 0 0 0 .9.5l9.6-5.8a.6.6 0 0 0 0-1L1.9.7a.6.6 0 0 0-.9.5z" fill="currentColor" /></svg>
            <span class="rs-start-label">{startLabel}</span>
            {#if !busy}<kbd class="rs-key">Enter</kbd>{/if}
          </span>
        </button>
        <button type="button" class="rs-another" aria-keyshortcuts="ArrowRight" data-testid="roam-another" onclick={(e) => {
            releasePointerFocus(e)
            void another()
          }} use:hoverClickSounds={{ tag: 'roam-another' }}>
          <span class="rs-another-face"><span>{t(RoamStrings.another)}</span><kbd class="rs-key is-light" aria-hidden="true">→</kbd></span>
        </button>
      </div>
      <!-- #87：在漫游缓存里的这一集保存到曲库（不重新下载）；已在曲库时只是一行说明。
           #120：这一行一直占着位置（这一块从下往上排，行出现时上面的标题、数值、按钮会整体上跳）：还不在缓存里时只留一个看不见的同尺寸占位，不可点、不可聚焦、读屏跳过。 -->
      <div class="rs-save-row" class:is-empty={saveState === 'none'} aria-hidden={saveState === 'none' ? 'true' : undefined} data-testid="roam-save-row" data-state={saveState}>
        {#if saveState === 'none'}
          <span class="rs-save is-placeholder">{t(RoamStrings.saveToLibrary)}</span>
        {:else if saveState === 'already'}
            <span class="rs-save is-done" data-testid="roam-save" data-state="already">{t(RoamStrings.inLibrary)}</span>
          {:else}
            <button type="button" class="rs-save" data-testid="roam-save" data-state={saveState} disabled={saveState === 'saving'} onclick={(e) => {
                releasePointerFocus(e)
                if (card !== null) void saveToLibrary(card.set.setId)
              }} use:hoverClickSounds={{ tag: 'roam-save', enabled: saveState === 'save' }}>
              {saveState === 'saving' ? t(RoamStrings.saving) : t(RoamStrings.saveToLibrary)}
            </button>
          {/if}
      </div>
    {:else}
      <div class="rs-state" data-testid="roam-{listState}">
        {#if showFailed}
          <p class="rs-state-text">{t(RoamStrings.failed)}</p>
          <button type="button" class="rs-another" onclick={() => void fill()} data-testid="roam-retry"><span class="rs-another-face">{t(RoamStrings.retry)}</span></button>
        {:else if showEmpty}
          <p class="rs-state-text">{t(RoamStrings.empty)}</p>
          <button type="button" class="rs-another" onclick={() => toggleDrawer('tuning')} data-testid="roam-open-tuning"><span class="rs-another-face">{t(RoamStrings.relaxFilters)}</span></button>
        {:else}
          <p class="rs-state-text rs-loading">{t(RoamStrings.loading)}</p>
        {/if}
      </div>
    {/if}
  </section>

  <!-- #153：推荐算法的上游引用（LICENSE 第 2 节：用到漫游就要原样保留 OsuRoam 的地址）。常驻在左下、页脚之上，不随当前卡与抽屉变化；
       官方没有漫游，这一行也没有对应物（`PRODUCT.md` 偏离登记）。可见文字就是地址原文，后接许可证名。 -->
  <p class="rs-credit" data-testid="roam-upstream-credit">
    {t(RoamStrings.upstreamCredit)}
    <a class="rs-credit-link" href={OSUROAM_REPO_URL} target="_blank" rel="noopener noreferrer" data-testid="roam-upstream-link">{OSUROAM_REPO_URL}</a>
    (MIT)
  </p>

  <!-- #192 U2：竖屏上抽屉是底部抽屉，关上之后还挂着（`open` 为假）走完收起动画；其余版式关上就撤。 -->
  {#if shownDrawer === 'tuning'}
    <RoamTuningDrawer open={drawer === 'tuning'} {filters} {starRow} {notice} {officialNote} {cacheLimit} onCacheLimit={setCacheLimit} radioAutoOffered={roamRadioAutoOffered($playMode)} {autoNextAfterHuman} onAutoNextAfterHuman={setAutoNextAfterHuman} {resumeFromRadio} onResumeFromRadio={setResumeFromRadio} onChange={updateFilters} onReset={resetFilters} onClose={() => toggleDrawer('tuning')} />
  {:else if shownDrawer === 'history'}
    <RoamHistoryDrawer
      open={drawer === 'history'}
      entries={history}
      {localIds}
      {cacheIds}
      {savingIds}
      onReplay={(e) => void replayHistory(e)}
      onSave={(e) => void saveToLibrary(e.setId)}
      onRedownload={(e) => void redownloadHistory(e)}
      onClose={() => toggleDrawer('history')}
    />
  {:else if shownDrawer === 'mods'}
    <RoamModsDrawer open={drawer === 'mods'} mode={filters.mode} playMode={$playMode} onClose={() => toggleDrawer('mods')} />
  {/if}

  <!-- #199 页脚：与选歌页是同一个共享底栏（`../footer/ScreenFooter.svelte`，官方 `ScreenFooter`）：左返回、按钮流里三个石墨按钮、右下 logo 占位（竖屏不放 logo）。 -->
  <ScreenFooter backTestid="roam-back" onBack={onBack} testid="roam-footer" placement="overlay" logoTestid="roam-logo" bind:logoEl={logoFacadeEl}>
    {#snippet buttons()}
      <button type="button" class="rs-fbtn is-mods" aria-expanded={drawer === 'mods'} data-testid="roam-footer-mods" onclick={() => toggleDrawer('mods')} use:hoverClickSounds={{ tag: 'roam-footer-mods' }}>
        <span class="rs-fbtn-face"><span class="rs-fbtn-label">Mods</span><span class="rs-fbtn-summary" class:is-mods={mods.length > 0} data-testid="roam-footer-mods-summary">{mods.length > 0 ? mods.join(' ') : t(RoamStrings.modsNone)}</span></span>
      </button>
      <button type="button" class="rs-fbtn is-tuning" aria-expanded={drawer === 'tuning'} aria-keyshortcuts="T" data-testid="roam-footer-tuning" onclick={() => toggleDrawer('tuning')} use:hoverClickSounds={{ tag: 'roam-footer-tuning' }}>
        <span class="rs-fbtn-face"
          ><span class="rs-fbtn-label">{t(RoamStrings.tuning)}</span><span class="rs-fbtn-summary" data-testid="roam-footer-tuning-summary"
            >{tuning.keys ?? ''}{tuning.keys !== null ? ' · ' : ''}{tuning.stars}{tuning.auto ? ` · ${t(RoamStrings.tuningAuto)}` : ''}</span
          ></span
        >
      </button>
      <button type="button" class="rs-fbtn is-history" aria-expanded={drawer === 'history'} aria-keyshortcuts="H" data-testid="roam-footer-history" onclick={() => toggleDrawer('history')} use:hoverClickSounds={{ tag: 'roam-footer-history' }}>
        <span class="rs-fbtn-face"><span class="rs-fbtn-label">{t(RoamStrings.tripLog)}</span><span class="rs-fbtn-summary">{trip.played}</span></span>
      </button>
    {/snippet}
  </ScreenFooter>
</main>

<style>
  .roam-stage {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: clip;
    /* #159：触屏手势（脚本里的 `onGestureDown`）。台本身不滚动，抽屉里的列表是滚动容器、平移在那里照常。 */
    touch-action: none;
    color: var(--text-primary);
    background: var(--surface-1);
  }

  /* ---- 封面与压暗 -------------------------------------------------------------------------------------------------------- */
  .rs-backdrop {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .rs-cover,
  .rs-cover-base {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* #199 底层：卡片小图（400 × 140）拉满全屏，模糊掉放大后的像素块；放大 1.08 倍，模糊在四边带进来的透明边推到屏外。
   * 换卡时淡入（同原先整张封面的进场），省得从石墨底硬切到一张图。 */
  .rs-cover-base {
    filter: blur(calc(var(--ss-u) * 18));
    transform: scale(1.08);
    animation: rs-cover-in 300ms var(--ease-out-quint) backwards;
  }

  /* 大图透明地挂着加载；加载并解码完（`.is-visible`）才淡入。 */
  .rs-cover {
    opacity: 0;
    transition: opacity 500ms var(--ease-out-quint);
  }

  .rs-cover.is-visible {
    opacity: 1;
  }

  @keyframes rs-cover-in {
    from {
      opacity: 0;
    }
  }

  /* 整幅轻压一层平的石墨（不是渐变），让右侧留给画面的那一半也不至于盖过工具栏与页脚。 */
  .rs-dim {
    position: absolute;
    inset: 0;
    background: rgb(13 14 19 / 0.28);
  }

  /* 唯一允许的渐变：左 0 → 48% 宽的石墨压暗（0.90 → 0），只为左下的字可读。 */
  .rs-scrim {
    position: absolute;
    inset: 0 52% 0 0;
    background: linear-gradient(to right, rgb(13 14 19 / 0.9), rgb(13 14 19 / 0));
  }

  /* 第二道可读性压暗（不是装饰）：工具栏正下方 84 单位高，石墨（`--surface-1`）72% → 0，亮封面上状态条的字照样读得清。 */
  .rs-topscrim {
    position: absolute;
    top: var(--toolbar-height, 2.5rem);
    left: 0;
    right: 0;
    height: calc(var(--ss-u) * 84);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--surface-1) 72%, transparent), transparent);
  }

  /* ---- 状态条 ------------------------------------------------------------------------------------------------------------ */
  .rs-strip {
    position: absolute;
    top: var(--toolbar-height, 2.5rem);
    left: 0;
    right: 0;
    height: calc(var(--ss-u) * 34);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 calc(var(--ss-u) * 24);
    font-size: calc(var(--ss-u) * 13.5);
  }

  .roam-stage[data-drawer='tuning'] .rs-strip,
  .roam-stage[data-drawer='history'] .rs-strip,
  .roam-stage[data-drawer='mods'] .rs-strip {
    right: calc(var(--ss-u) * 360);
  }

  .rs-strip-left,
  .rs-strip-right {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 10);
    min-width: 0;
  }

  .rs-strip-bar {
    width: calc(var(--ss-u) * 3);
    height: calc(var(--ss-u) * 13);
    background: var(--accent);
    transform: var(--shear-skew);
  }

  .rs-strip-title {
    font-weight: var(--font-weight-bold);
  }

  .rs-strip-sub {
    color: var(--text-primary);
    font-weight: var(--font-weight-medium);
  }

  /* #160 S3：街机模式的副标题多了模式名，抽屉开着把状态条挤窄时收成一行省略，不折成一栏。 */
  .rs-strip-sub.is-arcade {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rs-trip {
    color: var(--text-primary);
    font-weight: var(--font-weight-semibold);
    white-space: nowrap;
  }

  .rs-position {
    color: var(--text-primary);
    font-weight: var(--font-weight-semibold);
    white-space: nowrap;
  }

  .rs-strip-sep {
    width: 1px;
    height: calc(var(--ss-u) * 12);
    background: var(--border-default);
  }

  .rs-next {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 7);
    min-width: 0;
    padding: calc(var(--ss-u) * 4) 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
  }

  .rs-next-label {
    color: var(--text-primary);
    font-weight: var(--font-weight-semibold);
    white-space: nowrap;
  }

  .rs-next-title {
    overflow: hidden;
    max-width: calc(var(--ss-u) * 260);
    font-weight: var(--font-weight-semibold);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rs-next-stars {
    font-weight: var(--font-weight-bold);
    white-space: nowrap;
  }

  .rs-next-chevron {
    display: inline-flex;
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 18);
    line-height: 1;
    transition: translate 200ms var(--ease-out-quint);
  }

  .rs-next:hover .rs-next-chevron {
    translate: calc(var(--ss-u) * 3) 0;
    color: var(--text-primary);
  }

  /* ---- 编辑式信息块 ------------------------------------------------------------------------------------------------------ */
  .rs-editorial {
    position: absolute;
    left: calc(var(--ss-u) * 60);
    bottom: calc(var(--ss-footer-h) + var(--ss-u) * 54);
    width: min(calc(var(--ss-u) * 520), calc(100% - var(--ss-u) * 120));
  }

  .rs-editorial.is-narrow {
    width: min(calc(var(--ss-u) * 520), calc(100% - var(--ss-u) * 480));
  }

  /* #153 上游引用：左沿与编辑式信息块对齐（60u），底在页脚之上 26u。信息块离页脚 54u、返回钮高出页脚约 12u，
   * 这一行（16u）放在两者正中，上下各空约 12u，不挤「保存到曲库」与返回钮。
   * 字号 12u、`--text-secondary`，链接 `--accent-text` 带下划线：落在左侧的石墨压暗层里（`.rs-scrim`），与信息块的小字同一底。 */
  .rs-credit {
    position: absolute;
    left: calc(var(--ss-u) * 60);
    bottom: calc(var(--ss-footer-h) + var(--ss-u) * 26);
    max-width: calc(100% - var(--ss-u) * 120);
    margin: 0;
    font-size: calc(var(--ss-u) * 12);
    line-height: calc(var(--ss-u) * 16);
    color: var(--text-secondary);
  }

  .rs-credit-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    overflow-wrap: anywhere;
  }

  .rs-info {
    animation: rs-info-in 400ms var(--ease-out-quint) backwards;
  }

  @keyframes rs-info-in {
    from {
      opacity: 0;
      translate: calc(var(--ss-u) * -16) 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rs-info,
    .rs-cover-base {
      animation: none;
    }

    /* 不淡入就没有 `transitionend`：底层留在大图下面（被不透明的大图整个盖住，看不见）。 */
    .rs-cover {
      transition: none;
    }
  }

  .rs-reason {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 9);
    margin: 0 0 calc(var(--ss-u) * 6);
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-semibold);
  }

  .rs-reason-bar {
    width: calc(var(--ss-u) * 3);
    height: calc(var(--ss-u) * 14);
    background: var(--accent-text);
    transform: var(--shear-skew);
  }

  .rs-levels {
    display: inline-flex;
    align-items: flex-end;
    gap: calc(var(--ss-u) * 2);
    height: calc(var(--ss-u) * 12);
    margin-left: calc(var(--ss-u) * 10);
  }

  .rs-levels i {
    width: calc(var(--ss-u) * 2.5);
    height: 100%;
    background: hsl(331 74% 63%);
    transform-origin: bottom;
    animation: rs-level 900ms ease-in-out infinite alternate;
  }

  .rs-levels i:nth-child(2) {
    animation-delay: -300ms;
  }

  .rs-levels i:nth-child(3) {
    animation-delay: -600ms;
  }

  .rs-levels i:nth-child(4) {
    animation-delay: -150ms;
  }

  @keyframes rs-level {
    from {
      transform: scaleY(0.3);
    }
    to {
      transform: scaleY(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rs-levels i {
      animation: none;
      transform: scaleY(0.7);
    }
  }

  /* 「试过」：开过局、没打到结算的卡。小徽标（`--radius-badge`），石墨底、次级文字，不抢推荐理由的色条。 */
  .rs-tried {
    padding: 0 calc(var(--ss-u) * 6);
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 11.5);
    font-weight: var(--font-weight-semibold);
    line-height: calc(var(--ss-u) * 18);
  }

  .rs-previewing {
    color: var(--text-muted);
    font-weight: var(--font-weight-medium);
    font-variant-numeric: tabular-nums;
  }

  .rs-previewing.is-buffering {
    color: var(--text-secondary);
  }

  .rs-title {
    margin: 0;
    overflow: hidden;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    font-size: calc(var(--ss-u) * 52);
    font-weight: var(--font-weight-extrabold);
    line-height: 1.12;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
    /* #136：两行截断（line-clamp）的标题，裁切边上下各让出一截、负外边距收回，版面不变。上缘让满 `--glyph-bleed`；
     * 下缘只让 0.12em：下面是被截掉的第三行，它的字形墨迹从行顶往下约 0.15em 才开始（中文；拉丁大写更低），让得更多第三行的顶就露出来了。
     * 0.12em 盖住第二行字形盒的下缘超出（审计读数 0.115em）。 */
    padding-block: var(--glyph-bleed) 0.12em;
    margin-block: calc(var(--glyph-bleed) * -1) -0.12em;
  }

  .rs-byline {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 calc(var(--ss-u) * 8);
    margin: calc(var(--ss-u) * 6) 0 0;
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 17);
  }

  .rs-artist {
    color: var(--text-primary);
    font-weight: var(--font-weight-medium);
  }

  .rs-dot {
    color: var(--text-tertiary);
  }

  .rs-primary-metrics {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(var(--ss-u) * 6) calc(var(--ss-u) * 14);
    margin-top: calc(var(--ss-u) * 18);
    font-size: calc(var(--ss-u) * 15);
    font-weight: var(--font-weight-bold);
  }

  /* 斜切的星级徽标：宿主本身是平行四边形（`clip-path`），里面的字不转（`docs/design-system.md`「斜切的三种做法」第一种）。 */
  .rs-star {
    display: inline-flex;
    align-items: center;
    height: calc(var(--ss-u) * 30);
    padding: 0 calc(var(--ss-u) * 16);
    clip-path: polygon(calc(var(--ss-u) * 6) 0, 100% 0, calc(100% - var(--ss-u) * 6) 100%, 0 100%);
    font-size: calc(var(--ss-u) * 17);
    font-weight: var(--font-weight-extrabold);
  }

  .rs-version {
    font-size: calc(var(--ss-u) * 18);
    font-weight: var(--font-weight-semibold);
  }

  .rs-rule {
    width: 1px;
    height: calc(var(--ss-u) * 18);
    background: var(--border-default);
  }

  .rs-pair {
    white-space: nowrap;
  }

  .rs-pair-label {
    color: var(--text-secondary);
    font-weight: var(--font-weight-medium);
  }

  .rs-secondary-metrics {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--ss-u) * 4) calc(var(--ss-u) * 22);
    margin-top: calc(var(--ss-u) * 10);
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-bold);
  }

  /* #87 电台一行：左边一颗小的暂停 / 播放，右边 3px 的进度线（放完整首时可点、可拖；缓冲中是顶着的试听的进度，不可拖）。 */
  .rs-air {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 12);
    margin-top: calc(var(--ss-u) * 14);
  }

  .rs-air-toggle {
    flex: none;
    display: grid;
    place-items: center;
    width: calc(var(--ss-u) * 26);
    height: calc(var(--ss-u) * 26);
    padding: 0;
    border: 1px solid rgb(255 255 255 / 0.22);
    border-radius: 50%;
    background: rgb(0 0 0 / 0.25);
    color: var(--text-primary);
    cursor: pointer;
    transition:
      background var(--duration-fast) var(--ease-out-quint),
      border-color var(--duration-fast) var(--ease-out-quint);
  }

  .rs-air-toggle svg {
    width: calc(var(--ss-u) * 9);
    height: calc(var(--ss-u) * 10.5);
  }

  .rs-air-toggle:hover:not(:disabled) {
    background: rgb(255 255 255 / 0.12);
    border-color: rgb(255 255 255 / 0.4);
  }

  .rs-air-toggle:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .rs-progress {
    flex: 1;
    height: 3px;
    background: rgb(255 255 255 / 0.16);
    transition: height var(--duration-fast) var(--ease-out-quint);
  }

  /* 可拖时点击区上下各扩 8px（线本身仍是 3px），悬停变粗一点。 */
  .rs-progress.is-seekable {
    position: relative;
    cursor: pointer;
  }

  .rs-progress.is-seekable::before {
    content: '';
    position: absolute;
    inset: -8px 0;
  }

  .rs-progress.is-seekable:hover,
  .rs-progress.is-seekable:focus-visible {
    height: 5px;
  }

  .rs-progress.is-buffering .rs-progress-fill {
    opacity: 0.55;
  }

  .rs-progress-fill {
    display: block;
    height: 100%;
    background: hsl(331 74% 63%);
  }

  /* ---- 开始游玩 / 换一首 ---------------------------------------------------------------------------------------------------- */
  .rs-actions {
    display: grid;
    grid-template-columns: 3fr 2fr;
    gap: calc(var(--ss-u) * 16);
    margin-top: calc(var(--ss-u) * 26);
  }

  /* 保存到曲库：开始 / 换一首下面一行安静的文字钮（下划线，同巡航记录的行内动作），不和两颗主按钮抢。 */
  /* #120：行一直在（占位时不可见），flex 去掉行框的支柱，行高只由里面这一颗决定：占位与按钮、说明同一套字号、内边距、下划线，高度逐像素相同。 */
  .rs-save-row {
    display: flex;
    align-items: flex-start;
    margin-top: calc(var(--ss-u) * 14);
  }

  .rs-save-row.is-empty {
    visibility: hidden;
    pointer-events: none;
  }

  .rs-save {
    display: inline-block;
    padding: calc(var(--ss-u) * 4) 0;
    border: 0;
    border-bottom: 1px solid var(--border-strong);
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-u) * 14);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .rs-save:hover:not(:disabled) {
    border-bottom-color: var(--accent);
  }

  .rs-save:disabled {
    color: var(--text-secondary);
    cursor: default;
  }

  .rs-save.is-done {
    display: inline-block;
    border-bottom-color: transparent;
    color: var(--text-secondary);
    cursor: default;
  }

  .rs-start,
  .rs-another {
    position: relative;
    height: calc(var(--ss-u) * 56);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    isolation: isolate;
  }

  /* 斜的只是底（`::before` + `--shear-skew`），字直立。 */
  .rs-start::before,
  .rs-another::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -2;
    border-radius: var(--radius-xs);
    transform: var(--shear-skew);
    transition: background-color 150ms var(--ease-out-quint);
  }

  .rs-start::before {
    background: hsl(331 74% 63%);
  }

  .rs-start:hover:not(:disabled)::before {
    background: hsl(331 80% 69%);
  }

  .rs-start.is-busy::before {
    background: hsl(331 32% 32%);
  }

  .rs-start.is-failed::before {
    background: var(--danger-strong);
  }

  .rs-start:disabled {
    cursor: progress;
  }

  .rs-start-progress {
    position: absolute;
    inset: 0 auto 0 0;
    z-index: -1;
    border-radius: var(--radius-xs);
    background: hsl(331 74% 63%);
    transform: var(--shear-skew);
    /* #199：斜切的支点与按钮的底（`::before`，缺省支点在正中）同在半高处：`skewX` 只按到支点的竖直距离平移，两者支点同高、左缘同在 x = 0，
     * 左缘就逐行重合。原先这里是 `bottom left`，比底低了半个按钮高，填充整体右移 (h / 2)·tan 11.31°，左边露出一道斜缝。 */
    transform-origin: 0 50%;
    transition: width 200ms linear;
  }

  /* 不知道总大小（镜像没给 Content-Length、或还没收到第一个字节）：一段 30% 宽的填充来回走，按钮里照样看得出在下。 */
  .rs-start-progress.is-indeterminate {
    width: 30%;
    animation: rs-start-sweep 1100ms ease-in-out infinite alternate;
  }

  @keyframes rs-start-sweep {
    from {
      left: 0;
    }
    to {
      left: 70%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rs-start-progress.is-indeterminate {
      animation: none;
      left: 35%;
    }
  }

  .rs-start-face,
  .rs-another-face {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--ss-u) * 12);
    height: 100%;
    padding: 0 calc(var(--ss-u) * 18);
    white-space: nowrap;
  }

  .rs-start-face {
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 21);
    font-weight: var(--font-weight-extrabold);
  }

  .rs-start.is-busy .rs-start-face,
  .rs-start.is-failed .rs-start-face {
    color: var(--text-primary);
  }

  .rs-start-icon {
    flex: none;
    width: calc(var(--ss-u) * 13);
    height: calc(var(--ss-u) * 15);
  }

  .rs-key {
    padding: calc(var(--ss-u) * 3) calc(var(--ss-u) * 7);
    border-radius: var(--radius-badge);
    background: color-mix(in srgb, var(--surface-0) 38%, transparent);
    color: var(--text-primary);
    font-family: inherit;
    font-size: calc(var(--ss-u) * 11.5);
    font-weight: var(--font-weight-bold);
  }

  .rs-key.is-light {
    border: 1px solid var(--border-default);
    background: none;
    color: var(--text-secondary);
  }

  .rs-another::before {
    background: rgb(30 33 43 / 0.72);
  }

  .rs-another:hover::before {
    background: rgb(39 43 56 / 0.86);
  }

  .rs-another-face {
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 18);
    font-weight: var(--font-weight-bold);
  }

  .rs-state {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: calc(var(--ss-u) * 16);
  }

  .rs-state .rs-another {
    width: calc(var(--ss-u) * 200);
  }

  .rs-state-text {
    max-width: calc(var(--ss-u) * 440);
    margin: 0;
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 18);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-normal);
  }

  .rs-loading {
    animation: rs-pulse 1200ms ease-in-out infinite alternate;
  }

  @keyframes rs-pulse {
    from {
      opacity: 0.55;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rs-loading {
      animation: none;
    }
  }

  /* ---- 页脚：共享底栏（`../footer/ScreenFooter.svelte`）的按钮流里的三个按钮；底栏本身、返回钮、按钮槽的起点与间距（官方 7 单位）、logo 占位都在组件里 ---- */
  .rs-fbtn {
    position: relative;
    min-width: var(--ss-slot-w);
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    isolation: isolate;
  }

  /* 石墨斜切底 + 底边 3px 色条（色条随底一起斜）。 */
  .rs-fbtn::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: var(--surface-3);
    box-shadow: inset 0 -3px 0 var(--rs-bar, var(--border-strong));
    transform: var(--shear-skew);
    transform-origin: bottom left;
    transition: background-color 150ms var(--ease-out-quint);
  }

  .rs-fbtn:hover::before {
    background: var(--surface-4);
  }

  .rs-fbtn[aria-expanded='true']::before {
    background: var(--surface-5);
  }

  .rs-fbtn.is-mods {
    --rs-bar: hsl(86 68% 64%);
  }

  .rs-fbtn.is-tuning {
    --rs-bar: var(--accent);
  }

  .rs-fbtn.is-history {
    --rs-bar: hsl(204 78% 66%);
  }

  .rs-fbtn-face {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 10);
    height: 100%;
    padding: 0 calc(var(--ss-u) * 22) calc(var(--ss-u) * 4);
    white-space: nowrap;
  }

  .rs-fbtn-label {
    font-size: calc(var(--ss-u) * 16);
    font-weight: var(--font-weight-bold);
  }

  .rs-fbtn-summary {
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 13);
    font-weight: var(--font-weight-semibold);
  }

  .rs-fbtn-summary.is-mods {
    color: var(--warning);
  }

  /* #159 安全区：台的底边（页脚）让开手势条，左右让开横屏的刘海。台里都是按台的边绝对定位的，所以缩的是台本身，底下露出的是屏幕底色
   * （`app.css` 根上的 `--safe-*`，没有这类区域的设备上为 0）。 */
  .roam-stage[data-phone-layout] {
    height: calc(100% - var(--safe-bottom));
    margin-left: var(--safe-left);
    width: calc(100% - var(--safe-left) - var(--safe-right));
  }

  /* #159 点按目标：手机上开始 / 换一首不矮于 44 CSS px（官方单位换算下来横屏只有约 42）。返回钮的 44 px 在共享底栏里（两屏同一条规则）。 */
  .roam-stage[data-phone-layout] .rs-start,
  .roam-stage[data-phone-layout] .rs-another {
    height: max(calc(var(--ss-u) * 56), 44px);
  }

  /* ---- #159 手机竖屏（排版区约 470 × 980 单位）--------------------------------------------------------------------------- */
  /* 状态条：放不下一行时折成两行，「漫游」两个字不再被挤成竖排；下一首的标题照旧省略。 */
  /* 竖屏顶上（工具栏之下）可能有一条模式提示横幅；横幅显示时把自己的高写在根上的 `--mode-fit-banner-h`，状态条排在它下面（没写时为 0，位置不变）。 */
  .roam-stage[data-phone-layout='portrait'] .rs-strip {
    top: calc(var(--toolbar-height, 2.5rem) + var(--rs-touch-toolbar-extra, 0px) + var(--mode-fit-banner-h, 0px));
    height: auto;
    min-height: calc(var(--ss-u) * 34);
    flex-wrap: wrap;
    row-gap: calc(var(--ss-u) * 4);
    padding: calc(var(--ss-u) * 6) calc(var(--ss-u) * 16);
  }
  /* #192 U2：竖屏的抽屉是底部抽屉（`RoamDrawer.svelte`），不占右侧一栏，状态条不让位。 */
  .roam-stage[data-phone-layout='portrait'][data-drawer] .rs-strip {
    right: 0;
  }
  .roam-stage[data-phone-layout='portrait'] .rs-strip-title {
    flex: none;
    white-space: nowrap;
  }
  .roam-stage[data-phone-layout='portrait'] .rs-next-title {
    max-width: calc(var(--ss-u) * 150);
  }
  /* 自下而上：页脚（只有返回）→ 三个抽屉按钮一行（占满宽）→ 上游引用 → 编辑式信息块。
   * #192：竖屏不放共享 logo（同选歌页竖屏的干净底栏），开始游玩是台上的「开始游玩」钮；按钮行排在返回钮之上 10 单位（返回钮离台底 `--ss-edge`、不矮于 44 px，见 `ScreenBackButton.svelte`）。 */
  .roam-stage[data-phone-layout='portrait'] {
    --rs-phone-edge: calc(var(--ss-u) * 16);
    --rs-phone-buttons-h: calc(var(--ss-u) * 56);
    --rs-phone-buttons-bottom: calc(var(--ss-edge) + max(var(--ss-footer-h), 44px) + var(--ss-u) * 10);
  }
  .roam-stage[data-phone-layout='portrait'] .rs-editorial,
  .roam-stage[data-phone-layout='portrait'] .rs-editorial.is-narrow {
    left: var(--rs-phone-edge);
    width: calc(100% - var(--rs-phone-edge) * 2);
    bottom: calc(var(--rs-phone-buttons-bottom) + var(--rs-phone-buttons-h) + var(--ss-u) * 64);
  }
  .roam-stage[data-phone-layout='portrait'] .rs-credit {
    left: var(--rs-phone-edge);
    max-width: calc(100% - var(--rs-phone-edge) * 2);
    bottom: calc(var(--rs-phone-buttons-bottom) + var(--rs-phone-buttons-h) + var(--ss-u) * 18);
  }
  .roam-stage[data-phone-layout='portrait'] .rs-title {
    font-size: calc(var(--ss-u) * 44);
  }
  /* 竖屏的按钮流（共享底栏里的 `[data-screen-footer-buttons]`）从槽起点挪到返回钮上方、占满宽。 */
  .roam-stage[data-phone-layout='portrait'] :global([data-screen-footer-buttons]) {
    left: var(--rs-phone-edge);
    right: var(--rs-phone-edge);
    bottom: var(--rs-phone-buttons-bottom);
    height: var(--rs-phone-buttons-h);
    gap: calc(var(--ss-u) * 8);
  }
  .roam-stage[data-phone-layout='portrait'] .rs-fbtn {
    flex: 1 1 0;
    min-width: 0;
  }
  .roam-stage[data-phone-layout='portrait'] .rs-fbtn-face {
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: calc(var(--ss-u) * 2);
    padding: 0 calc(var(--ss-u) * 12) calc(var(--ss-u) * 3);
  }
  .roam-stage[data-phone-layout='portrait'] .rs-fbtn-label,
  .roam-stage[data-phone-layout='portrait'] .rs-fbtn-summary {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* ---- #159 手机横屏（排版区约 1024 × 470 单位）：信息块压紧，免得顶到状态条 ------------------------------------------------- */
  /* 上游引用放在返回钮（贴底 12 单位、手机上不矮于 44 px）之上 4 单位，信息块在引用之上。 */
  .roam-stage[data-phone-layout='landscape'] {
    --rs-landscape-credit-bottom: calc(var(--ss-edge) + max(var(--ss-footer-h), 44px) + var(--ss-u) * 4);
  }
  .roam-stage[data-phone-layout='landscape'] .rs-editorial {
    bottom: calc(var(--rs-landscape-credit-bottom) + var(--ss-u) * 26);
  }
  .roam-stage[data-phone-layout='landscape'] .rs-credit {
    bottom: var(--rs-landscape-credit-bottom);
  }
  .roam-stage[data-phone-layout='landscape'] .rs-title {
    font-size: calc(var(--ss-u) * 40);
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .roam-stage[data-phone-layout='landscape'] .rs-primary-metrics {
    margin-top: calc(var(--ss-u) * 10);
  }
  .roam-stage[data-phone-layout='landscape'] .rs-actions {
    margin-top: calc(var(--ss-u) * 14);
  }
  .roam-stage[data-phone-layout='landscape'] .rs-save-row {
    margin-top: calc(var(--ss-u) * 6);
  }
  /* #160 S3：横屏顶上有模式提示条时（它在场时根上写着 `--mode-fit-banner-h`），状态条排到它下面（见下面 `[data-touch]` 那条），
   * 信息块让出同样的高：收起推荐理由与电台那一行、次要数值，标题缩小、行距收紧；标题、星级、开始 / 换一首都还在。提示条关掉、不在时版式一字不变。 */
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-reason,
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-secondary-metrics,
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-air {
    display: none;
  }
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-title {
    font-size: calc(var(--ss-u) * 30);
  }
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-primary-metrics {
    margin-top: calc(var(--ss-u) * 6);
  }
  :global(html[style*='--mode-fit-banner-h']) .roam-stage[data-phone-layout='landscape'] .rs-actions {
    margin-top: calc(var(--ss-u) * 8);
  }

  /* #159 触屏点按目标（`data-touch`）：「保存到曲库」、电台的暂停 / 继续、状态条的「下一首」点击热区（`::after`）不小于 44 × 44 px，版式不变。 */
  /* 工具栏按钮的点击热区在触屏下往下伸到 44 px（`Toolbar.svelte`）：状态条排在热区之下，不让两者抢同一块。 */
  .roam-stage[data-touch] {
    --rs-touch-toolbar-extra: max(0px, calc(44px - var(--toolbar-height, 2.5rem)));
  }
  /* #160 S3：横屏顶上也可能有模式提示条（靠左、最宽半屏）：同竖屏，状态条排在它下面（`--mode-fit-banner-h`，没写时为 0，位置不变）。 */
  .roam-stage[data-touch]:not([data-phone-layout='portrait']) .rs-strip {
    top: calc(var(--toolbar-height, 2.5rem) + var(--rs-touch-toolbar-extra) + var(--mode-fit-banner-h, 0px));
  }
  .roam-stage[data-touch] .rs-save,
  .roam-stage[data-touch] .rs-air-toggle,
  .roam-stage[data-touch] .rs-next {
    position: relative;
    z-index: 1; /* 热区盖过紧挨着的、文档顺序在后的兄弟（状态条的其余部分） */
  }
  /* 出处一行只有里面的链接可点；横屏它紧贴在「保存到曲库」下面，文字本身让点按穿过去，落到保存钮的热区上。 */
  .roam-stage[data-touch] .rs-credit {
    pointer-events: none;
  }
  .roam-stage[data-touch] .rs-credit-link {
    pointer-events: auto;
  }
  .roam-stage[data-touch] .rs-save::after,
  .roam-stage[data-touch] .rs-air-toggle::after,
  .roam-stage[data-touch] .rs-next::after {
    content: '';
    position: absolute;
    top: min(0px, calc((100% - 44px) / 2));
    bottom: min(0px, calc((100% - 44px) / 2));
    left: min(0px, calc((100% - 44px) / 2));
    right: min(0px, calc((100% - 44px) / 2));
  }
  /* 「下一首」在状态条上，状态条贴着工具栏点击热区的下沿；「保存到曲库」紧挨在开始钮下面：两者的热区只往下伸，不和上面的工具栏、开始钮抢那截。
   * 电台的暂停 / 继续紧挨在开始钮上面：热区只往上伸。 */
  .roam-stage[data-touch] .rs-next::after,
  .roam-stage[data-touch] .rs-save::after {
    top: 0;
    bottom: auto;
    height: max(100%, 44px);
  }
  .roam-stage[data-touch] .rs-air-toggle::after {
    top: auto;
    bottom: 0;
    height: max(100%, 44px);
  }
</style>
