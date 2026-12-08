<script lang="ts" module>
  // 静音警告「同一页面会话只发一次」（官方 `sessionStatics Static.MutedAudioNotificationShownOnce`，`PlayerLoader.cs:200-203,779`）：
  // 模块级，所以跨过渡屏实例保持；刷新页面才重置（与官方「一次游戏会话」同一个粒度）。
  let muteWarningShown = false

  /** 仅供测试复位。 */
  export function resetMuteWarningForTest(): void {
    muteWarningShown = false
  }
</script>

<script lang="ts">
  // 16b S2：游玩前过渡屏（官方 `osu.Game/Screens/Play/PlayerLoader.cs` 的等价物）。
  //
  // 结构（官方 `load()`，`:196-310`）：居中的内容层（logo、标题、艺术家、300×60 缩略图、难度名 + 星级胶囊、Source / Mapper、
  // mod 展示）、左上角的提示卡列表（`disclaimers`）、右上角的侧栏（`sideContent`，游玩前设置组：视觉 / 音频 / 输入，16e，`LoaderSettingsColumn.svelte`）；
  // 返回钮不在侧栏里，而是官方全局页脚上的那一个（实况入口的 `ShowFooter => !QuickRestart`，
  // `SoloSongSelect.cs:181-189`；`ReplayPlayerLoader` 不覆盖它，重看没有页脚）：左下角，与选歌页的页脚返回钮是同一个共享组件（`src/shell/ScreenBackButton.svelte`）。
  //
  // 全部动画是**可注入时钟**的纯函数（`loaderTimeline.ts`）：每帧读 `loaderNow()`，算一次 `loaderVisualAt(t, {releaseAtMs})`，
  // 把结果写进根元素上的 CSS 自定义属性，由样式消费。不用 CSS keyframes——注入的时钟管不到文档时间线，快进时钟下退场就不会
  // 瞬间收尾（S3 的既有 spec 依赖这一点）。
  // 140：左列提示卡与右栏例外——它们的横移与淡入落在主线程装配游玩屏的那几百毫秒里，所以由同一条曲线采成 Web Animation 跑在合成器上
  // （`loaderSideTracks.ts`）；变量照写（测试读它们），注入了时钟时动画暂停、每帧定位到时钟给的时刻，快进与定格照旧。
  // 266：内容层里的元数据块淡入（500 ms 起）同样走那里，与两侧卡片同一条时间线（主线程停住时不再「卡片出来了、元数据还冻着」）。
  //
  // 推进与就绪是 S1 的状态机（`playerLoaderRules.ts`），本组件只负责收集事实：装配完成（prop）、窗口激活、指针在拦截悬停的
  // 窗格上（提示卡、右栏的设置组与右栏的滚动条）、是否在拖右栏里的滑条（16e）、闲置（`IdleTracker`，从进场起算，严格大于 1500 ms）、浮层是否打开。
  //
  // **不做点击 / Enter / Space 跳过**（票面红线；官方全文没有 `OnClick`/`OnKeyDown`）。退出只有两条：Esc 与鼠标侧键
  // （官方 `GlobalAction.Back` 同绑 `ExtraMouseButton1`），以及实况入口的返回钮（与 Esc 同一个处理函数，裁定 R6）。
  // 浮层（设置、点唱机）打开时先让浮层吃 Back，本屏不动。
  //
  // 背景压暗（官方 `:123-134`）不在本组件的文字层里：真背景在 `Gameplay` 的 Pixi 画布里，压暗层与 Player 入场动画一起在
  // `playerEntryLayers.ts`（只压背景、不压玩法内容）。本组件只在 `Gameplay` 还没装配出来的那段（进场后 650 ms 才开始挂）盖一张
  // 同样模糊、同样亮度的背景替身（`.loader-backdrop`），装配完成后 200 ms 交给 Pixi 里真正的背景——否则那段时间整屏是黑的。
  //
  // 悬停预览（16e，官方 `:514-537`）：指针在右栏的视觉组上、或快速重开时，背景改用用户的压暗与模糊、撤掉 0.8 的压暗；取值在 `loaderSettingsRules.ts` 的 `previewPlan`。
  // 替身这一份由本组件每帧算（压暗与模糊 800 ms OutQuint，亮度 200 ms 线性，都从当前值起步）；Pixi 那一份由 `Gameplay` 按 `onPreviewChange` 报上去的状态各算各的。
  import { onMount, untrack } from 'svelte'
  import type { Beatmap } from '../../beatmap/types.ts'
  // 32c 第一阶段（D109）：浮层打开时屏幕热键不响应（`overlayGate.ts`）。
  import { screenHotkeysEnabled } from '../../shell/overlayGate.ts'
  // 343：星幕喷泉的两段发射音在加载页就合成、解码好（全应用只一次，挂载之后的空闲时段，见 `schedulePrewarm`），游玩里第一次进 kiai 的那一帧不再付这笔主线程成本。
  import { prewarmStarFountainSounds } from '../../audio/starFountainSoundOutput.ts'
  import { buildCards } from './loaderCards.ts'
  import { buildLoaderDisplay } from './loaderDisplay.ts'
  import type { SelectedModSettings } from '../../mods/modSettings.ts'
  import { formatStarRating } from '../songSelectStarRating.ts'
  import { displayedLoaderStars, followLoaderStars, type LoaderStarIdentity } from './loaderStars.ts'
  // 16b S4：星级结果缓存是全局唯一一份，与选歌页共用（官方 `BeatmapDifficultyCache` 由 `OsuGameBase.cs:323` 注册一次）。
  import { beatmapDifficultyCache, calculateStarRatingForDisplay } from '../../shell/beatmapDifficultyCache.ts'
  import { starColour, starTextBand, starTextCss } from '../songSelectStarColour.ts'
  import { FOOTER_HEIGHT_UNITS, SCREEN_EDGE_MARGIN_UNITS } from '../songSelectLayout.ts'
  // 43q 段 1：背景替身与选歌页的大背景共用同一个组件；无图时缩略图的兜底渐变与游玩画面 Pixi 背景同一份常量。
  import BackgroundImageLayer from '../background/BackgroundImageLayer.svelte'
  import { BACKGROUND_FADE_DURATION_MS, LOADING_BLUR_AMOUNT } from '../background/backgroundVisuals.ts'
  import { fallbackGradientCss } from '../background/fallbackGradient.ts'
  // 16e：右栏（游玩前设置组）、悬停预览的取值与亮度跟随。
  import LoaderSettingsColumn from './LoaderSettingsColumn.svelte'
  import { brightnessAt, initialBrightness, pointOnVerticalScrollbar, previewPlan, retargetBrightness } from './loaderSettingsRules.ts'
  import { Tween } from '../../engine/backdrop/dimTransition.ts'
  import {
    initialLoaderState,
    isIdle,
    noteInteraction,
    pushDelayMs,
    quickBackButtonVisibleAt,
    quickBlackAlphaAfterReleaseAt,
    quickBlackAlphaAt,
    readyForGameplay,
    shouldShowMuteWarning,
    stepLoader,
    volumesAfterMuteWarning,
    windowActiveRequiredFor,
    muteWarningText,
    QUICK_RESTART_BLACK_EXIT_FADE_MS,
    QUICK_RESTART_BLACK_RELEASE_FADE_MS,
    CONTENT_OUT_MS,
    type LoaderInput,
    type LoaderState,
  } from './playerLoaderRules.ts'
  import { loaderClockInjected, loaderNow } from './loaderClock.ts'
  // 140（C-06 剩余）：左列提示卡与右栏的滑入 / 淡入 / 退场跑在合成器上（主线程装配游玩屏时照样走），见 `loaderSideTracks.ts`。
  import { LoaderSideTracks } from './loaderSideTracks.ts'
  import { contentInDelayMs, loaderVisualAt, restartBackdropAlphaAt, starPillAlphaAt, footerPopOutAt, LOGO_SCALE, FOOTER_POP_OUT_UNITS } from './loaderTimeline.ts'
  import { OFFICIAL_TOOLBAR_UNITS, screenLayerUnit, screenUnits, subscribeToolbarShownFraction, toolbarShownFraction } from '../../design/screenUnits.ts'
  import { samplePlayer } from '../../audio/SamplePlayer.ts'
  import { blockedLayerAlphaAt, blockedLayerFadeOutAlpha } from './loaderBlocked.ts'
  import { attachBeatSync, type BeatSyncHandle } from '../../shell/beatSync.ts'
  import type { LoadingSpinnerBeat } from '../../shell/LoadingSpinner.svelte'
  import { jukebox } from '../../shell/jukebox.ts'
  import { pushInfo } from '../../shell/notifications.ts'
  import { getSetting, setSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import LoadingSpinner from '../../shell/LoadingSpinner.svelte'
  // 16b S4：返回钮与选歌页的页脚返回钮是同一个官方元素，共享组件。
  import ScreenBackButton from '../../shell/ScreenBackButton.svelte'
  import { claimSharedLogo } from '../sharedLogo/logoLayerHost.ts'
  import type { LogoClaim } from '../sharedLogo/logoSlot.ts'
  import { beginLoaderSweep, exitLoaderSweep, tickLoaderSweep } from './loaderSweep.ts'
  import { preferOriginalMetadata, t } from '../../i18n/index.ts'
  import { LoaderStrings } from '../../i18n/strings/loader.ts'

  interface Props {
    /** **生谱面**（未烤 mods），与 `PlayContext` 同一个约定。 */
    beatmap: Beatmap
    mods: readonly string[]
    /** 22i：`mods` 的设置值（星级读它）；缺省全取默认。 */
    modSettings?: SelectedModSettings
    backgroundBytes: Uint8Array | null
    /** 真 = 这是从成绩列表点开的重看（官方 `ReplayPlayerLoader`）：不等窗口焦点（`:21`），也没有返回钮。 */
    replay?: boolean
    /** #134：这一局开局时输入归电台自动（`radioAuto.ts` 的 `radioAutoAtStart`）：同回放入口不等窗口焦点，其余（页脚、返回钮、右栏）照实况局。 */
    radioAutoAtStart?: boolean
    /** 装配完成（`Gameplay` 的 `onAssembled`）。 */
    assembled: boolean
    /**
     * 谱面库里存下的这份难度的无 mod 星级（导入时算的，`StoredDifficultyMeta.starRating`）。官方 `GetBindableDifficulty` 用它做初值（近似值，
     * `BeatmapDifficultyCache.cs:134-138`），所以胶囊一出现就有数；缺省 / ≤ 0 = 库里没有可用的值（导入时没算出来），那就等算出来再显示。
     */
    initialStars?: number | null
    /**
     * 这份难度在谱面库里的身份（整个谱面集的内容身份 + 集内难度文件名）：星级结果缓存的键里有它，所以选歌页算过的 `(难度, mods)` 在这里是缓存命中。
     * `undefined` = 还在查（App 异步读谱面库，与 `initialStars` 同时到），过渡屏先不去算；`null` = 查不到 / 读失败，改用私有缓存自己跟随 mods（不碰全局缓存，见 `loaderStars.ts`）。
     */
    starIdentity?: LoaderStarIdentity | null
    /** 浮层（设置 / 点唱机）开着：先让浮层吃 Back，且不就绪（`:143-145`）。 */
    overlayOpen: boolean
    /**
     * 放行（去抖走满，官方 `consumePlayer()` + `ContentOut()`）。**只调用一次**。App 在这里做
     * 「`jukebox.pause()` → 摘滤镜 → 兑现 `startGate`」（裁定 R5 的放行顺序）。
     */
    onRelease: (lastInteractionMs: number) => void
    /**
     * 16d：这是重开（官方 `OnResuming`，`PlayerLoader.cs:393-409`）。`'normal'` = 暂停与失败菜单的「重试」，`'quick'` = 按住 `quickRetry` / 失败即重开（`prepareForRestart(quick)`，`:567-575`）。
     * 缺省 / null = 首次进场。每次重开 App 都新挂一个过渡屏（`{#key}`），所以这个 prop 在一个实例的生命周期里不变；`enteredAt` 就是重开的零点。
     */
    restart?: 'normal' | 'quick' | null
    /** 16d：上一个过渡屏放行时记下的「最后一次交互时刻」（`onRelease` 的参数）：闲置计时跨重开沿用，不归零（官方 `IdleTracker` 活在同一个 `PlayerLoader` 里）。 */
    idleCarryMs?: number | null
    /**
     * 退场动画走完（`t >= 退场起点 + CONTENT_OUT_MS`）。**只调用一次**。
     * `'released'`：放行之后，App 卸载本覆盖层；`'back'`：Esc / 侧键 / 返回钮之后，App 回选歌页。
     */
    onExited: (reason: 'released' | 'back') => void
    /**
     * 251 / B-N2：Esc / 侧键 / 返回钮，退场**开始**的那一刻（官方 `OnExiting`，`PlayerLoader.cs:429-438`；栈在同一帧恢复选歌页，`SongSelect.cs:671-689`）。
     * App 在这里就切回选歌页，本覆盖层留着播完退场（`onExited('back')` 才卸载），两者交叉。
     */
    onBack?: () => void
    /** 进场后满 650 ms（官方 `:616-620`：内容缩放结束才开始加载 Player）。**只调用一次**，App 据此挂 `Gameplay`。 */
    onContentIn: () => void
    /**
     * 16e：背景是否在预览用户的压暗与模糊（指针在右栏视觉组上，官方 `PlayerLoader.cs:516`；快速重开不在这里报，App 自己知道）。
     * 只在变化时调用；卸载时报一次 false。`Gameplay` 的 Pixi 背景据此做同一件事。
     */
    onPreviewChange?: (previewing: boolean) => void
  }

  let { beatmap, mods, modSettings, backgroundBytes, replay = false, radioAutoAtStart = false, assembled, initialStars = null, starIdentity = undefined, overlayOpen, onRelease, restart = null, idleCarryMs = null, onExited, onBack, onContentIn, onPreviewChange }: Props = $props()

  const restarted = $derived(restart !== null)
  /** 与样式里的 `@media (max-width: 720px)` 同一个断点（16b2 的窄视口纵向版式）。 */
  const NARROW_MAX_WIDTH = 720
  const quickRestart = $derived(restart === 'quick')

  let viewportW = $state(typeof window === 'undefined' ? 1280 : window.innerWidth)
  let viewportH = $state(typeof window === 'undefined' ? 720 : window.innerHeight)
  /** 151：工具栏此刻显示的比例（`App.svelte` 每帧写，`screenUnits.ts`）。过渡屏不在屏幕舞台的映射里（同一个游玩包装里挂着按整屏排的游玩画面），
   *  所以自己跟着它换单位与让出的高度：官方过渡屏在屏幕栈里，区域 = 工具栏以下（`OsuGame.cs:183`、`:1722`），在过渡屏里按 Ctrl+T 区域就跟着变。
   *  订阅在写入的同一个 rAF 回调里同步收到新值，这一帧就能跟上工具栏。 */
  let toolbarFraction = $state(toolbarShownFraction())
  $effect(() => subscribeToolbarShownFraction((f) => (toolbarFraction = f)))
  /** 工具栏此刻占的高度（外层 px）= 比例 × 40·s1：从选歌页进来全显，重开回来（`PlayerLoader.cs:570-573` 隐藏）为 0，滑动中连续变。 */
  const toolbarPx = $derived(toolbarFraction * OFFICIAL_TOOLBAR_UNITS * screenUnits(viewportW, viewportH).s1)
  /** 46c / 151：本屏一个官方单位的像素，写成根节点的 `--loader-u`：min(W/1024, (H − 工具栏此刻的高)/768)，全显时 = u、收起时 = s1；
   *  公式在 `screenUnits.ts` 的 `screenLayerUnit`（桌面即上式）。窄视口（≤ 720 宽，16b2 的纵向版式）是 1 px（样式表里的媒体查询给，脚本不写）。logo 占位的边长要用 px 数写进样式。 */
  const loaderUnitPx = $derived.by(() => {
    if (viewportW <= NARROW_MAX_WIDTH) return 1
    return screenLayerUnit(viewportW, viewportH, toolbarPx) // #159：与屏幕层同一份公式（手机视口按长边 1024 单位）
  })
  /** 球径 = 占位边长 × `SCALE_ADJUST` 0.94（`OsuLogo.cs:42`、`:177`；与 134 主菜单、`SharedLogo.svelte` 的 `LOCAL_BALL_UNITS` 同一换算）。
   *  占位边长本身是 `SizeForFlow × Scale`（`LogoTrackingContainer.cs:94`），不含 0.94。 */
  const LOGO_SCALE_ADJUST = 0.94
  /** 页脚（官方 `ScreenFooter`，与屏幕栈同在屏幕层的 `ScalingContainer` 里，`OsuGame.cs:1108-1130`）一个单位的像素：与本屏同一个单位，
   *  所以从选歌页进来（工具栏全显）与选歌页页脚逐位相同（= u），在过渡屏里按 Ctrl+T、重开回来（工具栏收起）时跟着换成 s1（151）。
   *  窄视口内容区钉成 1 px，页脚仍按 u（16b2 以来的做法）。 */
  const footerUnitPx = $derived(viewportW <= NARROW_MAX_WIDTH ? screenUnits(viewportW, viewportH).u : loaderUnitPx)
  const footerPx = $derived(FOOTER_HEIGHT_UNITS * footerUnitPx)

  /** 140：窄视口里左列进纵向流、不横移（样式里 `transform: none`），合成器动画也只淡入。 */
  const cardsTranslate = $derived(viewportW > NARROW_MAX_WIDTH)

  /** 背景替身淡掉的时长（装配完成之后）。 */
  const BACKDROP_FADE_MS = 200

  /** 官方 `WindowShouldBeActiveForGameplayStart`（`:95`）；回放入口（`ReplayPlayerLoader.cs:21`）与电台自动开局（#134）为 false。 */
  const windowActiveRequired = $derived(windowActiveRequiredFor({ replay, radioAutoAtStart }))

  // 停留时长 = 1800 + 卡片数 × 500；隐藏的卡也要计（`loaderCards.ts`）。
  // 37b：癫痫卡跟「故事板与视频」总开关走（官方 `PlayerLoader.cs:206`、`:345-346`）：进入时按当前值直接定位，开关在过渡屏上变化时 250 ms OutQuint 淡出或淡回
  // （过渡写在 `.loader-card` 的 `transition` 上；首次渲染没有前一个状态，所以进入时不播动画）。过渡屏右栏（16e）里的同名条目写的是同一个键。
  let showStoryboard = $state(getSetting(SETTINGS_SCHEMA.showStoryboard))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.showStoryboard, (v) => (showStoryboard = v)))
  const cards = $derived(buildCards({ epilepsyWarning: beatmap.general.epilepsyWarning, showStoryboard }))
  const pushDelay = $derived(pushDelayMs(cards.length))

  /**
   * 星级跟随 mods（官方 `BeatmapDifficultyCache.GetBindableDifficulty`，设计报告 §3.4）：初值是库里存下的无 mod 星级（近似值），
   * 跟随器拿到跟随 mods 的值（算出来，或命中全局缓存里选歌页刚算过的）后覆盖它；算失败时保留当前值（`BeatmapDifficultyCache.cs:274-275`）。
   * 两者都没有（库里没存、也还没算出来）时为 `null`，胶囊不显示，不拿 0 冒充结果。规则与出处在 `loaderStars.ts`。
   */
  let followedStars = $state<number | null>(null)
  const stars = $derived(displayedLoaderStars(followedStars, initialStars))
  const display = $derived(
    buildLoaderDisplay({
      title: beatmap.metadata.title,
      titleUnicode: beatmap.metadata.titleUnicode,
      artist: beatmap.metadata.artist,
      artistUnicode: beatmap.metadata.artistUnicode,
      difficultyName: beatmap.metadata.version,
      source: beatmap.metadata.source,
      mapper: beatmap.metadata.creator,
      stars: stars ?? 0,
      preferOriginal: preferOriginalMetadata(),
    }),
  )
  const starsText = $derived(stars === null ? '' : formatStarRating(stars))
  const starsBand = $derived(starTextBand(stars ?? 0))
  /** ≥ 9 星的字色走文字谱（官方 `StarRatingDisplay.cs:162-165` 的 `ForStarDifficultyText`，`OsuColour.cs:67-76`），与选歌页楔形胶囊同一规则；低于 9 星为 null，走上面的两档。 */
  const starsTextSpectrum = $derived(stars === null ? null : starTextCss(stars))

  // ---- 根元素：每帧直接写 CSS 自定义属性，不经过响应式重渲染 ----
  let rootEl: HTMLDivElement | undefined = $state()
  let beatHandle: BeatSyncHandle | null = null

  // ---- 状态机（S1）：非响应式的本地值，每帧推进 ----
  let enteredAt = 0
  let loaderState: LoaderState = initialLoaderState()
  let idleState = { lastInteraction: 0 }
  let windowActive = true
  let hoveringPane = false
  /** 悬停 logo 视同就绪（官方 `PlayerLoader.cs:139` 的 `osuLogo.IsHovered`）。logo 在共享层里，悬停由层每帧量、变了才通知（`onHoverChange`，见 `onMount`）。 */
  let logoHovered = false
  /** 标题上方的 logo 占位（官方 `LogoFacade` 的对应物）：只占位，不画任何东西；共享层的 logo 每帧追踪它。 */
  let logoBoxEl: HTMLSpanElement | undefined = $state()
  /** 占位的边长（单位数）= 官方 logo 参照尺寸 460 单位 × `LOGO_SCALE`（`LogoVisualiser` 的参照尺寸，与选歌页同一来源）；乘 `loaderUnitPx` 得像素。 */
  const LOGO_BOX_UNITS = 460 * LOGO_SCALE
  let logoClaim: LogoClaim | null = null
  /** 16e：正在拖右栏里的滑条（官方 `inputManager.DraggedDrawable != null`，`PlayerLoader.cs:141`）。 */
  let dragging = false
  /** 16e：最近一次指针位置（视口坐标），用来分出「在右栏滚动条上」；指针离开窗口为 null。 */
  let pointer: { x: number; y: number } | null = null
  /** 16e：背景预览状态（见文件头注释）。亮度跟随器 / 压暗与模糊的过渡每帧推进；`previewing` 变了才往上报。 */
  let brightness = initialBrightness()
  const dimTween = new Tween(0)
  const blurTween = new Tween(LOADING_BLUR_AMOUNT)
  let backdropInitialised = false
  let previewing = false
  /** 背景替身的模糊 σ（响应式，每帧在过渡期间变化；`BackgroundImageLayer` 的 `blurPx`）。 */
  let backdropBlurPx = $state(LOADING_BLUR_AMOUNT)
  /** 退场起点（放行或 Esc 同一个时刻，`:431-432` 与 `:668`）。 */
  let exitAt: number | null = null
  let exitReason: 'released' | 'back' | null = null
  let exited = false
  let contentIn = false
  let blockedSince: number | null = null
  /** 121（C-09）：最近一次撤掉「加载已暂停」层的时刻与那一刻的透明度（官方 `FadeOut(500, OutQuint)` 从当前值起，`BeatmapMetadataDisplay.cs:76-77`）。 */
  let unblockedAt: number | null = null
  let unblockedFromAlpha = 0
  /** 首次看到「游玩屏装配完成」的时刻：背景替身从这里起 200 ms 淡掉。 */
  let assembledAt: number | null = null
  /** 星级第一次有值的时刻：胶囊从这里起 300 ms InQuint 淡入（官方 `BeatmapMetadataDisplay.cs:253-258`）。 */
  let starsShownAt: number | null = null
  let rafHandle = 0
  let fallbackTimer = 0
  /** 140：左列（提示卡）的根元素与左右两列的合成器动画；266：元数据块也在其中。 */
  let cardsEl: HTMLDivElement | undefined = $state()
  let metadataEl: HTMLDivElement | undefined = $state()
  let sideTracks: LoaderSideTracks | null = null

  /** 140：按此刻的阶段（入场 / 放行或 Esc 之后的退场）与窄宽重建两列的合成器动画，并定位到 `nowMs`。 */
  function retargetSideTracks(nowMs: number): void {
    sideTracks?.retarget({ releaseAtMs: exitAt === null ? null : exitAt - enteredAt, restarted, quickRestart }, { cardsTranslate }, nowMs - enteredAt, loaderClockInjected())
  }

  /** 相位以响应式状态供 `data-loader-phase` 读取（一局只变两三次，不会每帧重渲染）。 */
  let loaderPhase = $state<'waiting' | 'debouncing' | 'released'>('waiting')
  let blocked = $state(false)
  /** 返回钮（全局页脚）是否显示：快速重开时先藏，500 ms 后恢复（官方 `BackButtonVisibility`，`:588`、`:609-610`）。 */
  let backVisible = $state(true)

  // ---- 静音警告（裁定 R7）：同一页面会话只发一次 ----
  function showMuteWarningIfNeeded(): void {
    if (muteWarningShown) return
    const volumes = { volumeMaster: getSetting(SETTINGS_SCHEMA.volumeMaster), volumeMusic: getSetting(SETTINGS_SCHEMA.volumeMusic) }
    if (!shouldShowMuteWarning(volumes)) return
    muteWarningShown = true
    // 官方 `NotificationsStrings.cs:40` 原文 "Your game volume is too low to hear anything! Click here to restore it."
    pushInfo(muteWarningText(), {
      onActivate: () => {
        // 点击把两项各恢复到至少 0.5（`:813-814`），已经更高的不压低。
        const restored = volumesAfterMuteWarning({ volumeMaster: getSetting(SETTINGS_SCHEMA.volumeMaster), volumeMusic: getSetting(SETTINGS_SCHEMA.volumeMusic) })
        setSetting(SETTINGS_SCHEMA.volumeMaster, restored.volumeMaster)
        setSetting(SETTINGS_SCHEMA.volumeMusic, restored.volumeMusic)
      },
    })
  }

  // ---- 退场 ----
  function beginExit(reason: 'released' | 'back', nowMs: number): void {
    if (exitReason !== null) return
    exitReason = reason
    exitAt = nowMs
    retargetSideTracks(nowMs)
    // 05e：放行进游玩（没有后继屏幕持有 logo）：释放共享 logo，它原地 150 ms 淡出、缩放 ×0.8 用 600 ms（官方 `LogoExiting`，`PlayerLoader.cs:479-487`）。
    // Esc 回选歌页（'back'）不在这里放：logo 留在占位上，等选歌页认领、从这一帧接手（H3），本屏卸载时的释放是空操作。
    if (reason === 'released') logoClaim?.release()
    // 与动画同一个时钟判退场走完（`frame()`）；计时器只兜底 `loaderNow` 被冻结的情形，不影响正常路径。
    fallbackTimer = window.setTimeout(() => finishExit(), 2300)
  }

  function finishExit(): void {
    if (exited || exitReason === null) return
    exited = true
    window.clearTimeout(fallbackTimer)
    onExited(exitReason)
  }

  /** Esc / 鼠标侧键 / 返回钮共用的出口（官方 `GlobalAction.Back` → `OnExiting`，`PlayerLoader.cs:429-448`）。 */
  function requestBack(): void {
    if (exitReason !== null) return
    beginExit('back', loaderNow())
    // 滤镜 300 ms 回到不生效，**不停轨**（点唱机继续播）。
    exitLoaderSweep()
    onBack?.()
  }

  function readInput(nowMs: number): LoaderInput {
    return {
      now: nowMs,
      enteredAt,
      pushDelayMs: pushDelay,
      assembled,
      windowActive,
      windowActiveRequired,
      hoveringPane,
      logoHovered,
      idle: isIdle(idleState.lastInteraction, nowMs),
      dragging,
      overlayFocused: overlayOpen,
      quickRestart,
      restarted,
      sinceRestartMs: nowMs - enteredAt,
    }
  }

  /** 指针在右栏的滚动条上（滚动条与滚动容器是同一个元素，只能靠坐标分，`pointOnVerticalScrollbar`）。 */
  function pointerOnSideScrollbar(root: HTMLElement): boolean {
    if (!pointer) return false
    const scroll = root.querySelector<HTMLElement>('.loader-side-scroll')
    if (!scroll) return false
    // 350：滚动条是滚动容器盒子的一部分，指针不在容器上（`:hover` 不含它）就不在它的滚动条上：先看 `:hover`，免得每帧都为这一问量布局。
    if (!scroll.matches(':hover')) return false
    return pointOnVerticalScrollbar(scroll.getBoundingClientRect(), scroll.offsetWidth - scroll.clientWidth, pointer.x, pointer.y)
  }

  /**
   * 悬停预览（官方 `PlayerLoader.Update()`，`:514-537`）：指针在视觉组上或快速重开时背景改用用户的压暗与模糊、撤掉 0.8 的压暗。
   * 官方注释说明判据放在 `Update` 里查 `HoveredDrawables`、不放在 `OnHover` 里（视觉组的子控件也可能在处理悬停），这里同样每帧查：视觉组或它的子元素在 `:hover`。
   * 压暗与模糊 800 ms OutQuint、亮度 200 ms 线性，都从当前值起步；第一帧直接取值不过渡（快速重开时背景从一开始就是预览状态，官方没有 0.8 → 1 的那一下，`:127-128` 值没变就不动）。
   */
  function updateBackdropPreview(root: HTMLElement, nowMs: number): void {
    const visualHovered = root.querySelector('.loader-settings-group[data-group="visual"]')?.matches(':hover') === true
    const plan = previewPlan({
      visualHovered,
      quickRestart,
      leaving: exitReason !== null,
      userDim: getSetting(SETTINGS_SCHEMA.dimLevel),
      userBlur: getSetting(SETTINGS_SCHEMA.blurLevel),
    })
    if (!backdropInitialised) {
      backdropInitialised = true
      dimTween.snap(plan.dim)
      blurTween.snap(plan.blurPx)
    }
    if (plan.previewing !== previewing) {
      previewing = plan.previewing
      onPreviewChange?.(previewing)
    }
    dimTween.retarget(plan.dim, nowMs, BACKGROUND_FADE_DURATION_MS)
    blurTween.retarget(plan.blurPx, nowMs, BACKGROUND_FADE_DURATION_MS)
    brightness = retargetBrightness(brightness, plan.brightness, nowMs)
    const blur = blurTween.valueAt(nowMs)
    if (blur !== backdropBlurPx) backdropBlurPx = blur
    // 压暗是 `(1 − dim)` 的灰阶相乘，与亮度乘数合成一个滤镜值（替身是一张图，不另叠黑层）。
    root.style.setProperty('--loader-backdrop-brightness', (brightnessAt(brightness, nowMs) * (1 - dimTween.valueAt(nowMs))).toFixed(4))
  }

  function frame(): void {
    rafHandle = requestAnimationFrame(frame)
    const el = rootEl
    if (!el) return
    const nowMs = loaderNow()
    sideTracks?.sync(nowMs - enteredAt, loaderClockInjected())
    windowActive = document.hasFocus()
    // 悬停：只有会拦截悬停的窗格（提示卡、右栏的设置组，`PlayerLoaderDisclaimer.cs:117-123`、`PlayerSettingsGroup.cs:17-22`）与 logo 算（`:139`）；
    // 右栏滚动条上也算（`OsuScrollbar.OnHover` 返回 true，`OsuScrollContainer.cs:138-141`），滚动容器的空白处不算。
    const hoveringCard = Array.from(el.querySelectorAll('.loader-card')).some((card) => card.matches(':hover'))
    const hoveringGroup = Array.from(el.querySelectorAll('.loader-settings-group')).some((group) => group.matches(':hover'))
    hoveringPane = hoveringCard || hoveringGroup || pointerOnSideScrollbar(el)
    // 拖右栏里的滑条（组自己在 `data-dragging` 上记着，`LoaderSettingsGroup.svelte`）。
    dragging = el.querySelector('.loader-settings-group[data-dragging="true"]') !== null

    if (exitReason === null) {
      const input = readInput(nowMs)
      loaderState = stepLoader(loaderState, input)
      if (loaderState.phase !== loaderPhase) loaderPhase = loaderState.phase
      if (loaderState.phase === 'released') {
        beginExit('released', nowMs)
        onRelease(idleState.lastInteraction)
      }

      // 「加载已暂停…」：装配完成但没就绪（官方 `UserBlocked`，`:512`）。
      const shouldBlock = assembled && !readyForGameplay(input)
      if (shouldBlock && blockedSince === null) blockedSince = nowMs
      else if (!shouldBlock && blockedSince !== null) unblock(nowMs)
      if (blocked !== shouldBlock) blocked = shouldBlock
    } else if (blockedSince !== null) {
      unblock(nowMs)
      blocked = false
    }

    // 内容缩放结束（650 ms）才开始装配 Player（官方 `:616-620`）；快速重开立刻装配（`:602`）。
    if (!contentIn && nowMs - enteredAt >= contentInDelayMs({ restarted, quickRestart })) {
      contentIn = true
      onContentIn()
    }

    // 放行那一帧也要把「离场」带进去（亮度从那一刻起回升），所以排在上面的放行判断之后。
    updateBackdropPreview(el, nowMs)

    const releaseAtMs = exitAt === null ? null : exitAt - enteredAt
    const visual = loaderVisualAt(nowMs - enteredAt, { releaseAtMs, restarted, quickRestart })
    if (exitReason !== null && visual.exited) finishExit()

    if (assembled && assembledAt === null) assembledAt = nowMs
    const assembledBackdrop = assembledAt === null ? 1 : 1 - Math.min(1, Math.max(0, (nowMs - assembledAt) / BACKDROP_FADE_MS))
    // 普通重开：旧一局停在最后一帧，背景替身 250 ms 线性盖上它（官方旧 Player 的 `FadeOut(250)`）；首次进场与快速重开恒为 1。
    // 251 / B-N2：Esc 回选歌页时替身随内容一起 300 ms OutQuint 淡掉（官方没有替身：背景是与选歌页共用的那一个，`BackgroundScreenStack` 同一张图不重推），
    // 否则这 300 ms 里它整屏盖在同时淡入的选歌页上面。
    const backAlpha = exitReason === 'back' && exitAt !== null ? (1 - Math.min(1, Math.max(0, (nowMs - exitAt) / CONTENT_OUT_MS))) ** 5 : 1
    const backdropAlpha = assembledBackdrop * restartBackdropAlphaAt(nowMs - enteredAt, { restarted, quickRestart }) * backAlpha
    el.style.setProperty('--loader-backdrop-alpha', backdropAlpha.toFixed(4))
    if (quickRestart) {
      // 快速重开的黑层（`:591-600`）：放行后从那一刻的 alpha 起 500 ms 淡出（`OnSuspending`，`:415`）；Esc 退出 100 ms（`:434`）。
      const sinceRestart = nowMs - enteredAt
      const blackAlpha =
        exitAt === null
          ? quickBlackAlphaAt(sinceRestart)
          : quickBlackAlphaAfterReleaseAt(exitAt - enteredAt, nowMs - exitAt, exitReason === 'back' ? QUICK_RESTART_BLACK_EXIT_FADE_MS : QUICK_RESTART_BLACK_RELEASE_FADE_MS)
      el.style.setProperty('--loader-quick-black-alpha', blackAlpha.toFixed(4))
      const shouldShowBack = quickBackButtonVisibleAt(sinceRestart)
      if (backVisible !== shouldShowBack) backVisible = shouldShowBack
    }
    el.dataset.loaderT = String(Math.round(nowMs - enteredAt))
    el.style.setProperty('--loader-content-scale', visual.contentScale.toFixed(4))
    el.style.setProperty('--loader-content-alpha', visual.contentAlpha.toFixed(4))
    el.style.setProperty('--loader-metadata-alpha', visual.metadataAlpha.toFixed(4))
    el.style.setProperty('--loader-card-offset', visual.cardOffset.toFixed(4))
    el.style.setProperty('--loader-card-alpha', visual.cardAlpha.toFixed(4))
    el.style.setProperty('--loader-side-offset', visual.sideOffset.toFixed(4))
    el.style.setProperty('--loader-side-alpha', visual.sideAlpha.toFixed(4))
    if (stars !== null && starsShownAt === null) {
      starsShownAt = nowMs
      el.dataset.loaderStarsT = String(Math.round(nowMs - enteredAt)) // 端到端用它定位胶囊淡入的起点（过渡屏时钟下的毫秒数）
    }
    el.style.setProperty('--loader-stars-alpha', (starsShownAt === null ? 0 : starPillAlphaAt(nowMs - starsShownAt)).toFixed(4))
    // 页脚：进场时不动（官方页脚从选歌页一路留到这里）；放行进游玩时下沉（`ScreenFooter.PopOut`）；Esc 回选歌页时不动。
    const footerSlide = exitReason === 'released' && exitAt !== null ? footerPopOutAt(nowMs - exitAt) : 0
    el.style.setProperty('--loader-footer-slide', (footerSlide * FOOTER_POP_OUT_UNITS).toFixed(4))
    // 121（C-09）：撤掉后的淡出与（再次被挡时）延迟 500 ms 才开始的淡入取较大者：官方再次被挡时新的淡入排在 500 ms 之后，期间淡出照常走完。
    const blockedAlpha = Math.max(
      blockedSince === null ? 0 : blockedLayerAlphaAt(nowMs - blockedSince),
      unblockedAt === null ? 0 : blockedLayerFadeOutAlpha(unblockedFromAlpha, nowMs - unblockedAt),
    )
    el.style.setProperty('--loader-blocked-alpha', blockedAlpha.toFixed(4))
    tickLoaderSweep()
  }

  /** 121（C-09）：撤掉「加载已暂停」层：记下此刻的透明度，之后 500 ms OutQuint 淡到 0（`blockedLayerFadeOutAlpha`）。 */
  function unblock(nowMs: number): void {
    if (blockedSince === null) return
    unblockedFromAlpha = Math.max(blockedLayerAlphaAt(nowMs - blockedSince), unblockedAt === null ? 0 : blockedLayerFadeOutAlpha(unblockedFromAlpha, nowMs - unblockedAt))
    unblockedAt = nowMs
    blockedSince = null
  }

  // ---- 输入（官方 `IdleTracker`，`IdleTracker.cs:60-97`）与 Back ----
  function markInteraction(): void {
    idleState = noteInteraction(idleState, loaderNow(), windowActive)
  }

  function handleKeydown(e: KeyboardEvent): void {
    // 32c 第一阶段（D109）：浮层打开时，过渡屏自己的键（如 Esc 退出）不响应（`overlayGate.ts`）；Esc 由抽屉自己关闭它。
    if (!screenHotkeysEnabled()) return
    if (exitReason !== null) return
    markInteraction()
    if (e.key !== 'Escape') return
    // 浮层先吃 Back（`OsuFocusedOverlayContainer.cs:109`）：设置 / 点唱机自己处理 Esc，本屏不动。
    if (overlayOpen) return
    e.preventDefault()
    requestBack()
  }

  function handlePointerDown(e: PointerEvent): void {
    pointer = { x: e.clientX, y: e.clientY }
    if (exitReason !== null) return
    markInteraction()
    // 鼠标侧键：官方 `GlobalAction.Back` 同绑 `ExtraMouseButton1`（`GlobalActionContainer.cs:96-97`）。
    if ((e.button === 3 || e.button === 4) && !overlayOpen) {
      e.preventDefault()
      requestBack()
    }
  }

  /** 缩略图上加载指示的拍来源：点唱机在播才跟拍（`beatSyncSource()` 为空时用指示自己的 1000 ms 缺省拍）。 */
  function spinnerBeat(): LoadingSpinnerBeat | null {
    const source = jukebox.beatSyncSource()
    if (!source) return null
    const timingPoint = beatmap.controlPoints.timingPointAt(source.trackTimeMs)
    return { timeMs: source.trackTimeMs, timingPointTimeMs: timingPoint.time, beatLengthMs: timingPoint.beatLength }
  }

  /** 343 预热的超时（ms）：空闲时段一直等不到，也在这之前执行（早于进场后 650 ms 的装配）。 */
  const PREWARM_IDLE_TIMEOUT_MS = 300

  /**
   * 343 预热放到空闲时段（247-2）：两段音源的合成是约 40–70 ms 的同步主线程工作，若在挂载里做，就压进过渡屏的第一帧，那一帧的画面晚出来。
   * 空闲回调在这一帧画完之后才跑；没有 `requestIdleCallback` 的浏览器退到 `setTimeout`。不取消：预热只写全应用的缓存，卸载后做完也无妨（下次进场还会再调）。
   */
  function schedulePrewarm(): void {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => prewarmStarFountainSounds(), { timeout: PREWARM_IDLE_TIMEOUT_MS })
    else window.setTimeout(() => prewarmStarFountainSounds(), 0)
  }

  onMount(() => {
    enteredAt = loaderNow()
    schedulePrewarm()
    // 重开：闲置计时沿用上一个过渡屏放行时的值，不从进场归零（官方 `IdleTracker` 是同一个 `PlayerLoader` 的子节点，重开时没有重建）。
    idleState = { lastInteraction: restarted && idleCarryMs !== null ? idleCarryMs : enteredAt }
    windowActive = document.hasFocus()
    if (quickRestart) backVisible = false
    // 重开音效：官方在 `OnResuming` 里播（`:406`）。
    if (restarted) samplePlayer.playRestartSound()
    showMuteWarningIfNeeded()
    try {
      beginLoaderSweep()
    } catch (err) {
      // 滤镜只影响听感，装配与放行都不依赖它：失败就不扫频、过渡屏照常走（恢复路径 = 无扫频）。
      console.warn('[PlayerLoader] Entry sweep failed to attach, no sweep this time:', err)
    }

    const onMove = (e: PointerEvent): void => {
      pointer = { x: e.clientX, y: e.clientY }
      markInteraction()
    }
    const onLeaveWindow = (): void => {
      pointer = null
    }
    const onBlur = (): void => {
      windowActive = false
    }
    const onFocus = (): void => {
      windowActive = document.hasFocus()
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    document.documentElement.addEventListener('mouseleave', onLeaveWindow)
    window.addEventListener('pointerdown', handlePointerDown)
    // 捕获阶段：先于任何浮层自己的 Esc 处理，这样 `overlayOpen` 读到的还是按键之前的值（浮层关掉之后同一次 Esc 不会再退出本屏）。
    window.addEventListener('keydown', handleKeydown, true)
    window.addEventListener('keyup', markInteraction)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)

    const el = rootEl
    if (el) beatHandle = attachBeatSync(el, () => ({ controlPoints: beatmap.controlPoints, trackTimeMs: jukebox.currentTimeMs() }))

    sideTracks = new LoaderSideTracks({ cards: cardsEl ?? null, side: rootEl?.querySelector<HTMLElement>('.loader-side') ?? null, metadata: metadataEl ?? null })
    retargetSideTracks(enteredAt)
    rafHandle = requestAnimationFrame(frame)

    // 05e：登记共享 logo 的占位（官方 `PlayerLoader.LogoArriving`，`PlayerLoader.cs:452-477`）。到达方式：快速重开 = `quickRestart`（FadeIn 延后 500 ms），
    // 普通重开 = `resume`（不 MoveTo 屏心），首次进场 = `enter`。输入是悬停（`:136-144`，Action 为 null，点它不开局），悬停变化回写 `logoHovered`。
    logoClaim = claimSharedLogo({
      owner: 'loader',
      input: 'hover',
      disabled: true,
      arrival: restart === 'quick' ? 'quickRestart' : restart === 'normal' ? 'resume' : 'enter',
      geometry() {
        if (!logoBoxEl) return null
        const r = logoBoxEl.getBoundingClientRect()
        // 位置取占位的屏幕中心（内容层 0.7 → 1 的缩放会带着占位走）；logo 自己的尺寸不受内容层缩放影响，取布局边长。
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, restScale: LOGO_SCALE, visualDiameterAtRest: LOGO_BOX_UNITS * LOGO_SCALE_ADJUST * loaderUnitPx }
      },
      onHoverChange(hovered) {
        logoHovered = hovered
      },
    })

    return () => {
      logoClaim?.release()
      logoClaim = null
      cancelAnimationFrame(rafHandle)
      window.clearTimeout(fallbackTimer)
      sideTracks?.cancel()
      sideTracks = null
      beatHandle?.detach()
      beatHandle = null
      window.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('mouseleave', onLeaveWindow)
      window.removeEventListener('pointerdown', handlePointerDown)
      // 16e：本屏卸载，背景不再是预览状态（`Gameplay` 的 Pixi 背景据此收回）。
      if (previewing) {
        previewing = false
        onPreviewChange?.(false)
      }
      window.removeEventListener('keydown', handleKeydown, true)
      window.removeEventListener('keyup', markInteraction)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      // 还没放行就被卸载（工具栏「首页」之类）：滤镜 300 ms 回到不生效再摘，点唱机继续播。
      if (exitReason === null) exitLoaderSweep()
    }
  })

  // 140：窄宽切换时重建两列的动画（左列在窄视口不横移）。挂载之前 `sideTracks` 还是 null，这里什么也不做。
  $effect(() => {
    void cardsTranslate
    untrack(() => {
      if (sideTracks) retargetSideTracks(loaderNow())
    })
  })

  // 星级：向**全局**星级缓存要这个难度在当前 mods 下的值（16b S4；之前本屏自带一份私有缓存，每次开局都把选歌页刚算过的值重算一遍）。
  // 身份还没查到（`starIdentity === undefined`）就先不订阅：那时订阅只能走私有缓存，查到之后还得重订，白算一遍。
  // `debounceMs: 0` 在 `followLoaderStars` 里：官方过渡屏的 `GetBindableDifficulty` 是 `computationDelay = 0`（`BeatmapMetadataDisplay.cs:241`）。
  $effect(() => {
    const identity = starIdentity
    if (identity === undefined) return
    const handle = followLoaderStars({
      cache: beatmapDifficultyCache,
      calculate: calculateStarRatingForDisplay,
      beatmap,
      identity,
      mods,
      modSettings,
      // 初值只是订阅时的起点；显示用的初值由 `displayedLoaderStars(followedStars, initialStars)` 读 prop，所以这里不追踪它（追踪了，它一到就白重订一次）。
      storedStars: untrack(() => initialStars),
      onValue: (value) => {
        followedStars = value
      },
      onFailure: (key) => console.warn('[PlayerLoader] Star rating calculation failed, keeping the initial value:', key),
    })
    return () => handle.unsubscribe()
  })

  // 缩略图：`backgroundBytes` → object URL；没有背景时走渐变兜底（与 `Gameplay` 的兜底同一个色系）。
  let thumbnailUrl = $state<string | null>(null)
  $effect(() => {
    if (!backgroundBytes) {
      thumbnailUrl = null
      return
    }
    const url = URL.createObjectURL(new Blob([backgroundBytes as BlobPart]))
    thumbnailUrl = url
    return () => URL.revokeObjectURL(url)
  })
</script>

<svelte:window bind:innerWidth={viewportW} bind:innerHeight={viewportH} />

<div
  class="player-loader"
  data-testid="player-loader"
  data-loader-phase={loaderPhase}
  data-loader-entry={replay ? 'replay' : 'live'}
  data-loader-restart={restart ?? 'none'}
  data-loader-assembled={assembled ? 'true' : 'false'}
  data-blocked={blocked ? 'true' : 'false'}
  style:--loader-footer-reserve={replay ? '0px' : `${footerPx}px`}
  style:--loader-side-bottom="{footerPx}px"
  style:--loader-footer-edge={replay ? '0px' : `${SCREEN_EDGE_MARGIN_UNITS * footerUnitPx}px`}
  style:--loader-u={viewportW <= NARROW_MAX_WIDTH ? undefined : `${loaderUnitPx}px`}
  style:--loader-toolbar="{toolbarPx}px"
  bind:this={rootEl}
>
  <!-- 背景替身：进场之后 `Gameplay` 要等 650 ms 才挂、再花一段时间建 Pixi 画布与背景，这段时间里它的画布是不透明的黑，
       整屏会先黑一下再「啪」地出现背景（16b2 视觉循环第 1 轮实测：t=0..500 ms 全黑）。官方的背景从选歌页一路连续，所以这里盖一张
       同一张图（糊 σ15、亮度跟 `--loader-backdrop-brightness`，即 script 里 `brightnessAt(brightness, …) × (1 − dimTween)` 的积），装配完成之后 200 ms 淡掉，交给 Pixi 里真正的背景（同样的 σ15 与 0.8 压暗）。 -->
  {#if backgroundBytes}
    <div class="loader-backdrop" aria-hidden="true" data-testid="loader-backdrop">
      <BackgroundImageLayer
        image={{ key: `${beatmap.backgroundFile ?? ''}|${backgroundBytes.byteLength}`, bytes: backgroundBytes }}
        blurPx={backdropBlurPx}
        brightness="var(--loader-backdrop-brightness, 1)"
        instant
      />
    </div>
  {/if}

  <!-- 快速重开的黑层（官方 `quickRestartBlackLayer`，`:591-600`）：`Depth = float.MaxValue` 即在内容之后、背景之前（框架里 Depth 大的在后），
       所以排在背景替身之后、提示卡与内容之前。初始全黑，50 ms 后 5000 ms OutQuint 淡出；内容 500 ms 后才淡入。 -->
  {#if quickRestart}
    <div class="loader-quick-black" aria-hidden="true" data-testid="loader-quick-black"></div>
  {/if}

  <!-- 提示卡（官方 `disclaimers`，左上角）。被动信息卡：只有悬停高亮，没有确认按钮（`PlayerLoaderDisclaimer.cs:111-135`）。
       可见性按 `visible` 淡出，但**留在列表里**（影响停留时长，`PlayerLoader.cs:345-346` + `Container.cs:118`）。 -->
  <!-- 88 / 144：窄视口（≤ 720 宽）的纵向版式把提示卡、内容层、右栏装进一个滚动层 `.loader-scroll`：一屏放得下时与原来一样，放不下（手机横屏）整层纵向滚动，页脚留在滚动层外。
       宽视口里它是 `display: contents`，不产生盒子，官方的绝对定位版式不动。 -->
  <div class="loader-scroll" data-testid="loader-scroll">
  <div class="loader-cards" data-testid="loader-cards" bind:this={cardsEl}>
    {#each cards as card (card.id)}
      <div class="loader-card" class:is-hidden={!card.visible} data-testid={`loader-card-${card.id}`} data-visible={card.visible ? 'true' : 'false'}>
        <p class="loader-card-title">{card.title}</p>
        <p class="loader-card-body">{card.body}</p>
      </div>
    {/each}
  </div>

  <!-- 内容层（官方 `content`，居中）：缩放 0.7 → 1（650 ms OutQuint），alpha 0 → 1（500 ms OutQuint）。 -->
  <div class="loader-content">
    <div class="loader-stack">
      <!-- 05e（取代裁定 D214「logo 跨屏移动不做」）：这里只剩 logo 的占位（官方 `LogoFacade`），边长 = 官方 logo 参照尺寸 460 单位 × 0.15，
           再按本屏的单位换成 px（`loaderUnitPx`，46c）；
           logo 本体是共享层里全站唯一的那一个（`../sharedLogo/SharedLogo.svelte`），选歌页 → 过渡屏时飞过来、放行时淡出，悬停它视同就绪。
           **不在 metadata 里面**：占位的位置不能被元数据的 alpha 影响（16b2 视觉循环第 1 轮：放在里面 logo 前 500 ms 看不见）。 -->
      <span class="loader-logo" aria-hidden="true" data-testid="loader-logo" bind:this={logoBoxEl} style:width="{LOGO_BOX_UNITS * loaderUnitPx}px" style:height="{LOGO_BOX_UNITS * loaderUnitPx}px"></span>

    <div class="loader-metadata" data-testid="loader-metadata" bind:this={metadataEl}>
      <h1 class="loader-title" data-testid="loader-title">{display.title}</h1>
      <p class="loader-artist" data-testid="loader-artist">{display.artist}</p>

      <div class="loader-thumbnail" data-testid="loader-thumbnail" class:is-fallback={thumbnailUrl === null} class:is-loading={!assembled} style:background={thumbnailUrl === null ? fallbackGradientCss() : undefined}>
        {#if thumbnailUrl}
          <img src={thumbnailUrl} alt="" />
        {/if}
        <!-- 官方 `LoadingLayer(dimBackground: true)`（`BeatmapMetadataDisplay.cs:138`）：Player 加载完成前压暗缩略图并显示加载指示。 -->
        <span class="loader-thumbnail-dim" aria-hidden="true"></span>
        <span class="loader-thumbnail-spinner">
          <LoadingSpinner testid="loader-spinner" label={t(LoaderStrings.loadingBeatmap)} visible={!assembled} now={loaderNow} getBeat={spinnerBeat} />
        </span>
        <!-- 官方 `blockingLoadLayer`（`:63-79`）：装配完成但被挡住时，缩略图上「加载已暂停…」，亮度脉动。 -->
        <span class="loader-blocked" data-testid="loader-blocked-layer">{t(LoaderStrings.loadingPaused)}</span>
      </div>

      <div class="loader-version">
        <span class="loader-difficulty" data-testid="loader-difficulty">{display.difficultyName}</span>
        <!-- 星级胶囊（官方 `StarRatingDisplay(default)`，Regular 档，`BeatmapMetadataDisplay.cs:193-199`、`StarRatingDisplay.cs:67-160`）：
             圆角胶囊、底色 = 星级色（选歌页同一套 `starColour`）、星形图标 + 数字；字色两档同 `.ss-star-pill`（`starTextBand`），≥ 9 星走文字谱（`starTextCss`）。
             初始透明，第一次有值就 300 ms InQuint 淡入（`--loader-stars-alpha`，读过渡屏的可注入时钟）。没有值时只占位、不画。 -->
        {#if stars !== null}
          <span class="loader-stars" data-testid="loader-stars" data-star-band={starsBand} style:background-color={starColour(stars)} style:color={starsTextSpectrum ?? undefined}>
            <svg class="loader-stars-icon" viewBox="0 0 20 20" focusable="false" aria-hidden="true"><path d="M10 1.6l2.5 5.6 6.1.6-4.6 4.1 1.3 6-5.3-3.1-5.3 3.1 1.3-6L1.4 7.8l6.1-.6z" /></svg>
            <span class="loader-stars-value" data-testid="loader-stars-value">{starsText}</span>
          </span>
        {:else}
          <span class="loader-stars-placeholder" aria-hidden="true"></span>
        {/if}
      </div>

      <dl class="loader-lines">
        <div><dt>{t(LoaderStrings.source)}</dt><dd data-testid="loader-source">{display.source}</dd></div>
        <div><dt>{t(LoaderStrings.mapper)}</dt><dd data-testid="loader-mapper">{display.mapper}</dd></div>
      </dl>

      {#if mods.length > 0}
        <div class="loader-mods" data-testid="loader-mods">
          {#each mods as mod (mod)}
            <span class="loader-mod" data-testid={`loader-mod-${mod.toLowerCase()}`}>{mod}</span>
          {/each}
        </div>
      {/if}
    </div>
    </div>
  </div>

  <!-- 侧栏（官方 `sideContent`，右上角）：游玩前设置组（16e）。快速重开时不显示（`contentIn()` 的快速分支里没有 `sideContent`，`PlayerLoader.cs:586-611`）。
       底部让出页脚高度（`:246-248`，回放入口没有页脚，官方照样留）。 -->
  {#if !quickRestart}
    <LoaderSettingsColumn />
  {/if}
  </div>

  <!-- 全局页脚（官方 `ScreenFooter`，实况入口的 `PlayerLoader` 声明 `ShowFooter => !QuickRestart`，`SoloSongSelect.cs:181-189`）：
       从选歌页进过渡屏时页脚不动，所以条与返回钮都按选歌页的位置、尺寸画；`ReplayPlayerLoader` 不覆盖 `ShowFooter`，重看没有页脚。
       返回钮与选歌页页脚的返回钮是同一个官方元素，共享组件 `src/shell/ScreenBackButton.svelte`（16b S4；S2 修复轮曾在这里另写一份样式）；
       `--ss-u` / `--ss-edge` / `--ss-footer-h` 按本屏此刻的单位（`footerUnitPx`）算：工具栏全显时与选歌页逐位相同，收起时跟着换成 s1（151）。 -->
  {#if !replay && backVisible}
    <div
      class="loader-footer"
      data-testid="loader-footer"
      style:--ss-u="{footerUnitPx}px"
      style:--ss-edge="{SCREEN_EDGE_MARGIN_UNITS * footerUnitPx}px"
      style:--ss-footer-h="{footerPx}px"
    >
      <ScreenBackButton testid="loader-back" onclick={requestBack} />
    </div>
  {/if}
</div>

<style>
  /* 尺寸单位（46c）：过渡屏在屏幕栈里（屏幕层），一个官方单位的像素随这一屏上工具栏的实际显隐（官方屏幕层扣掉的 `toolbarOffset`
     跟着工具栏走，`OsuGame.cs:183`、`:1722`）：
       - 从选歌页进来：工具栏显示（`PlayerLoader.cs:59` `hideOverlays` 为假，进入时 `Toolbar.Show()`），单位是全局 `--u`，内容从工具栏下面起；
       - 重开回来（16d，`data-loader-restart` 为 normal / quick）：`prepareForRestart` 把 `hideOverlays` 置真（`PlayerLoader.cs:570-573`），
         工具栏收起，偏移为 0，单位等于外层的 `--s1`，内容从视口顶起；
       - 151：在过渡屏里按 Ctrl+T，区域与单位跟着工具栏的 500 ms 滑动连续变。所以 `--loader-u`、`--loader-toolbar` 由脚本按工具栏此刻的高写在根节点的
         `style` 上（见 script 里 `loaderUnitPx` / `toolbarPx`），这里的两个值只是首帧之前的缺省。内容层居中在工具栏以下的区域里（官方 `content` 居中于屏幕）。
     下面的长度一律 `calc(var(--loader-u) * 单位数)`；有官方常量的写出处，没有的（本仓补充的 mod 缩写块等）照原来的 px 数当单位数，保持与官方元素同比。
     1 px 的描边与发丝线不进缩放。logo 的直径在脚本里按同一条规则换成 px（`loaderUnitPx`）。 */
  .player-loader {
    --loader-u: var(--u);
    --loader-toolbar: var(--toolbar-height);
    position: absolute;
    inset: 0;
    z-index: 20; /* 在游玩画布与 HUD 之上、设置浮层（40）/ 工具栏（50）/ 通知（60）之下：加载页期间壳层照常可用（`PlayerLoader.cs:59`）。 */
    overflow: hidden;
    color: #fff;
    font-family: var(--font-family-base, sans-serif);
    user-select: none;
    pointer-events: none; /* 整层默认穿透；只有卡片、logo、返回钮自己要指针 */
  }

  /* 放行或 Esc 之后退场动画还要走一阵：这段时间不再拦任何指针（游玩输入此刻已经挂上）。 */
  .player-loader[data-loader-phase='released'] :global(*) {
    pointer-events: none !important;
  }

  /* 滚动层只在窄视口里是个盒子（见 `@media` 里的 `.loader-scroll`）；宽视口里不产生盒子，提示卡、内容层、右栏照旧相对 `.player-loader` 绝对定位。 */
  .loader-scroll {
    display: contents;
  }

  /* 背景替身：与 Pixi 里的加载相位背景同一套（σ15、亮度 0.8），见模板里的注释。 */
  .loader-backdrop {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    opacity: var(--loader-backdrop-alpha, 1);
  }

  /* 快速重开的黑层：alpha 每帧由 `quickBlackAlphaAt` / `quickBlackAlphaAfterReleaseAt` 写进 `--loader-quick-black-alpha`。 */
  .loader-quick-black {
    position: absolute;
    inset: 0;
    background: #000;
    pointer-events: none;
    opacity: var(--loader-quick-black-alpha, 1);
  }

  /* ---- 内容层：缩放与淡入都在这里；`--loader-metadata-alpha` 是它内部元数据的第二层 alpha（两个值相乘）。 ---- */
  .loader-content {
    position: absolute;
    inset: var(--loader-toolbar) 0 0 0; /* 151：屏幕区域 = 工具栏以下（`OsuGame.cs:1722`），内容居中在区域里（`PlayerLoader.cs:213-220`） */
    display: grid;
    place-items: center;
    transform: scale(var(--loader-content-scale, 0.7));
    opacity: var(--loader-content-alpha, 0);
  }

  .loader-stack {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .loader-metadata {
    display: flex;
    flex-direction: column;
    align-items: center;
    opacity: var(--loader-metadata-alpha, 0); /* 266：挂载后由合成器动画（`loaderSideTracks.ts`）盖过，取值同一条曲线；这里只管挂载前那一刻 */
    text-align: center;
  }

  .loader-logo {
    display: block;
    margin-bottom: calc(var(--loader-u) * 4); /* 本仓值 */
  }

  .loader-title {
    margin: calc(var(--loader-u) * 15) 0 0; /* 官方 `Margin Top = 15`（BeatmapMetadataDisplay.cs:122） */
    font-size: calc(var(--loader-u) * 36); /* 官方 36（BeatmapMetadataDisplay.cs:119） */
    font-style: normal; /* D248：原 italic → normal。官方标题是 `GetFont(size: 36, italics: true)`（`BeatmapMetadataDisplay.cs:119`），但 `getItalics()` 恒为 false（`OsuFont.cs:96-101`），一律画成直体 */
    font-weight: 400; /* 121（C-10）：官方 `GetFont(size: 36)` 没指定字重，缺省 Medium，Torus 没有 Medium 落到 Regular（`OsuFont.cs:90`），与艺术家一行同为常规体 */
    line-height: 1.1;
  }

  .loader-artist {
    margin: 0;
    font-size: calc(var(--loader-u) * 26); /* 官方 26（BeatmapMetadataDisplay.cs:127） */
    font-style: normal; /* D248：原 italic → normal。官方艺术家是 `GetFont(size: 26, italics: true)`（`BeatmapMetadataDisplay.cs:127`），同样被 `OsuFont.cs:96-101` 抹成直体 */
    color: var(--text-secondary);
  }

  /* 缩略图：官方 300×60、外边距 10、圆角 10（BeatmapMetadataDisplay.cs:133-137），图片铺满（`FillMode.Fill` → `object-fit: cover`）。
     `container-type: size`：加载指示的盒子边长按官方 `LoadingLayer` 的公式取这块短边（60 × 0.25 = 15 → 下限 20）。 */
  .loader-thumbnail {
    position: relative;
    width: calc(var(--loader-u) * 300);
    height: calc(var(--loader-u) * 60);
    margin: calc(var(--loader-u) * 10);
    border-radius: calc(var(--loader-u) * 10);
    overflow: hidden;
    display: grid;
    place-items: center;
    container-type: size;
    background: #1a1d26;
  }


  .loader-thumbnail img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .loader-thumbnail-dim {
    position: absolute;
    inset: 0;
    background: #000;
    opacity: 0;
    transition: opacity 250ms ease-out;
  }

  .loader-thumbnail.is-loading .loader-thumbnail-dim {
    opacity: 0.5;
  }

  .loader-thumbnail-spinner {
    position: relative;
    z-index: 1;
    display: grid;
    place-items: center;
  }

  /* 官方 `blockingLoadLayer`：`PinkDarker` × α0.5 的底 + 居中文案；整层 alpha 由 `blockedLayerAlphaAt` 每帧写入。 */
  .loader-blocked {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: grid;
    place-items: center;
    background: hsl(333 100% 30% / 0.5);
    font-weight: 700;
    font-size: calc(var(--loader-u) * 18); /* 官方 `OsuFont.Style.Heading2`（BeatmapMetadataDisplay.cs:169，`OsuFont.cs:41` 18） */
    opacity: var(--loader-blocked-alpha, 0);
  }

  .loader-version {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--loader-u) * 5); /* 官方 `Spacing = 5`（BeatmapMetadataDisplay.cs:182） */
    margin-bottom: calc(var(--loader-u) * 40); /* 官方 `Margin Bottom = 40`（:183） */
  }

  .loader-difficulty {
    font-size: calc(var(--loader-u) * 26); /* 官方 26（BeatmapMetadataDisplay.cs:189） */
    font-style: normal; /* D248：原 italic → normal。官方难度名是 `GetFont(size: 26, italics: true)`（`BeatmapMetadataDisplay.cs:189`），同样被 `OsuFont.cs:96-101` 抹成直体 */
  }

  /* 星级胶囊（官方 `StarRatingDisplay` Regular 档，`StarRatingDisplay.cs:67-160`）：横向内边距 8、纵向 2、星形 8、图标与数字间距 3、
     数字 14.4 粗体（最小宽 25）。底色由模板里的 `style:background-color` 给（`starColour`）；字色两档与选歌页的 `.ss-star-pill` 同一套（`starTextBand`），≥ 9 星由模板里的 `style:color` 覆盖成文字谱。 */
  .loader-stars {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--loader-u) * 3);
    padding: calc(var(--loader-u) * 2) calc(var(--loader-u) * 8);
    border-radius: 999px;
    color: var(--star-text-dark);
    font-size: calc(var(--loader-u) * 14.4);
    font-weight: var(--font-weight-bold, 700);
    font-style: normal;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    opacity: var(--loader-stars-alpha, 0);
  }

  .loader-stars[data-star-band='light'] {
    color: var(--star-text-light);
  }

  .loader-stars-icon {
    width: calc(var(--loader-u) * 8);
    height: calc(var(--loader-u) * 8);
    flex: none;
    fill: currentColor;
  }

  .loader-stars-value {
    min-width: calc(var(--loader-u) * 25);
    text-align: center;
  }

  /* 还没有星级时占住胶囊的高度，值一到就不会把下面的内容顶下去。 */
  .loader-stars-placeholder {
    display: block;
    height: calc(var(--loader-u) * (14.4 * 1.2 + 4));
  }

  /* Source / Mapper 两行：官方标签右边距 5、值左边距 5（`MetadataLineLabel` / `MetadataLineInfo`，BeatmapMetadataDisplay.cs:267、:277），合成列距 10；
     字号是 `OsuSpriteText` 的缺省 16（`OsuFont.DEFAULT_FONT_SIZE`）。行距 2 是本仓值。 */
  .loader-lines {
    display: grid;
    grid-template-columns: auto auto;
    gap: calc(var(--loader-u) * 2) calc(var(--loader-u) * 10);
    margin: 0;
    font-size: calc(var(--loader-u) * 16);
  }

  .loader-lines div {
    display: contents;
  }

  .loader-lines dt {
    text-align: right;
    color: hsl(0 0% 80%); /* 官方 `OsuColour.Gray(0.8)` */
  }

  .loader-lines dd {
    margin: 0;
    text-align: left;
  }

  .loader-mods {
    display: flex;
    gap: calc(var(--loader-u) * 4);
    margin-top: calc(var(--loader-u) * 20); /* 官方 `ModDisplay` 的 `Margin Top = 20`（BeatmapMetadataDisplay.cs:234） */
  }

  /* mod 缩写徽标：本仓没有 mod 图标素材（字形来自 `ppy.osu.Game.Resources`，按版权边界永不可抄，裁定 R13），
     用缩写文字块，数值与排行榜成绩卡上的那一份（`LeaderboardPanel.svelte` 的 `.lb-mod`，高 18）同一套。 */
  .loader-mod {
    display: grid;
    place-items: center;
    min-width: calc(var(--loader-u) * 24);
    height: calc(var(--loader-u) * 18);
    padding: 0 calc(var(--loader-u) * 4);
    border-radius: calc(var(--loader-u) * 4);
    background: var(--surface-5);
    box-shadow: 0 0 0 1px var(--surface-3);
    font-size: calc(var(--loader-u) * 10);
    font-weight: 700;
  }

  /* ---- 左侧提示卡列 = 官方 `disclaimers`（左上角的竖排流，PlayerLoader.cs:227-237）：宽 `SettingsToolboxGroup.CONTAINER_WIDTH` 270
         加两侧 `padding` 25 = 320（`SettingsToolboxGroup.cs:26`、PlayerLoader.cs:208、:231），内边距 25、间距 20（:236-237）。
         顶部先让出工具栏（屏幕层在官方是整体下移 `toolbarOffset`；本层铺满视口，所以在这里加上），重开回来时为 0。 ---- */
  .loader-cards {
    position: absolute;
    top: 0;
    left: 0;
    width: calc(var(--loader-u) * 320);
    padding: calc(var(--loader-toolbar) + var(--loader-u) * 25) calc(var(--loader-u) * 25) calc(var(--loader-u) * 25);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--loader-u) * 20);
    /* 140：实际画面由合成器动画（`loaderSideTracks.ts`）给出，它盖过这两条；这两条只在动画建起来之前（挂载那一帧）生效，取值相同。 */
    transform: translateX(calc(var(--loader-card-offset, -1) * 100%));
    opacity: var(--loader-card-alpha, 0);
  }

  /* 提示卡 = 官方 `PlayerLoaderDisclaimer`：内边距 10、圆角 5（PlayerLoaderDisclaimer.cs:60、:40）。 */
  .loader-card {
    padding: calc(var(--loader-u) * 10);
    border-radius: calc(var(--loader-u) * 5);
    background: hsl(245 10% 12% / 0.92);
    box-shadow: 0 0 0 1px hsl(0 0% 100% / 0.08);
    pointer-events: auto;
    /* 官方 `epilepsyWarning.FadeTo(val ? 1 : 0, 250, Easing.OutQuint)`（`PlayerLoader.cs:345-346`）：OutQuint = cubic-bezier(0.22, 1, 0.36, 1)。 */
    transition:
      background-color 120ms ease-out,
      opacity 250ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .loader-card:hover {
    background: hsl(245 10% 18% / 0.95);
  }

  .loader-card.is-hidden {
    opacity: 0; /* 官方 `FadeTo(0, 250)`；仍在列表里、照样计入停留时长；alpha 为 0 的元素不接收悬停 */
    pointer-events: none;
  }

  /* 标题 17 粗体、正文 16，两者间距 2（PlayerLoaderDisclaimer.cs:79、:85、:76）。 */
  .loader-card-title {
    margin: 0 0 calc(var(--loader-u) * 2);
    font-weight: 700;
    font-size: calc(var(--loader-u) * 17);
  }

  .loader-card-body {
    margin: 0;
    font-size: calc(var(--loader-u) * 16);
    color: var(--text-secondary);
  }

  /* 33 段 D（视觉第 2–3 轮）：提示卡很窄，日文、韩文的标题与正文折行时从词中间断开（「映／像」「버／튼」）。照 33 段 A 语言小节的定案（`SettingsScreen.svelte` 的
   * `.settings-subsection-language`）：韩文有空格词界，`keep-all` 只在空格处断；日文的 `auto-phrase` 按文节断已经是全局规则（`app.css` 的 `:root:lang(ja)`，50f）。 */
  .loader-card-title:lang(ko),
  .loader-card-body:lang(ko) {
    word-break: keep-all;
  }

  /* ---- 全局页脚：条照选歌页的 `.ss-footer`（`SongSelect.svelte`），返回钮是与选歌页共享的组件 `ScreenBackButton`。 ---- */
  .loader-footer {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: var(--ss-footer-h);
    background: var(--surface-2); /* 同 `.ss-footer` */
    pointer-events: none;
    /* 放行进游玩：页脚下沉（`ScreenFooter.PopOut`，`--loader-footer-slide` 是 0 → 75 的单位数，每帧由时间轴写入）。 */
    transform: translateY(calc(var(--loader-footer-slide, 0) * var(--ss-u)));
  }

  /* 返回钮的位置、尺寸与命中区在共享组件 `src/shell/ScreenBackButton.svelte` 里（16b S4），这里不再有第二份。 */

  /* ---- 窄视口（手机竖屏）：官方的绝对定位在 360 px 宽上会让卡片压住 logo 与标题（16b2 视觉循环第 1 轮实测），
         改成纵向流：提示卡 → 内容（占剩余高度并居中），页脚仍钉在左下、给它留出高度。宽屏不受影响。 ---- */
  @media (max-width: 720px) {
    /* 46c：窄视口的纵向版式是 16b2 按 360 × 640 定的固定像素，不进缩放链（u 在 360 宽上只有 0.35，卡片与缩略图会缩到看不清）：
     * 单位钉成 1 px，上面以单位数写的长度就回到原来的像素值（脚本在窄视口不往 `style` 上写 `--loader-u`）。 */
    .player-loader {
      --loader-u: 1px;
    }

    /* 88 / 144：滚动层占工具栏（151：此刻占的高）与页脚之间的区域，里面是纵向流：提示卡 → 内容 → 右栏。内容与提示卡不再被压缩（原来 `min-height: 0` 在 360 × 640 上把内容区压扁、
     * 内容溢出盖到下面的右栏上，矮视口里压到 0），放不下就整层滚动；右栏吃剩下的高度（有下限，封顶仍是 40%）。滚动层要接指针（滚轮、触摸），放行之后随上面的规则整层不拦。 */
    .loader-scroll {
      position: absolute;
      /* 返回钮比页脚条高出一个屏边距（`ScreenBackButton` 的 `bottom: var(--ss-edge)`），滚动层让到钮的上缘，内容不会被钮盖住 */
      inset: var(--loader-toolbar) 0 calc(var(--loader-footer-reserve, 0px) + var(--loader-footer-edge, 0px)) 0;
      display: flex;
      flex-direction: column;
      padding-top: 8px;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
      pointer-events: auto;
    }

    .loader-cards {
      position: relative;
      order: 1;
      width: 100%;
      padding: 12px 12px 0;
      gap: 10px;
      transform: none;
    }

    .loader-content {
      position: relative;
      order: 2;
      flex: 1 0 auto; /* 有余量时占满并居中，不足时不压缩（88 / 144） */
      inset: auto;
    }

    /* 360 × 640 上，官方字号（36 / 26 / 26）加上返回钮与提示卡占掉的高度，下半部会被挤出屏幕（16b2 视觉循环第 2 轮实测：不缩的话标题撑满整宽、mod 标签被推到第一屏之外）：窄视口缩小字号与间距。
     * 46c：宽屏的字号随 u 缩放，窄视口这里改用不缩放的字阶档（u 在 360 宽上只有 0.35，缩放后的字读不清）。 */
    .loader-title {
      margin-top: 8px;
      padding: 0 12px;
      font-size: var(--font-size-heading1);
    }

    .loader-artist {
      padding: 0 12px;
      font-size: var(--font-size-heading2);
    }

    .loader-thumbnail {
      margin: 6px;
    }

    .loader-version {
      gap: 2px;
      margin-bottom: 14px;
    }

    .loader-difficulty {
      font-size: var(--font-size-heading2);
    }

    .loader-stars {
      font-size: var(--font-size-body);
    }

    .loader-lines {
      font-size: var(--font-size-caption1);
    }

    .loader-mods {
      margin-top: 10px;
    }
  }
</style>
