<script lang="ts">
  // 结算页：成绩卡（谱面信息、星级、mods、评级、分数/准确率/最大连击、判定明细）、点卡展开的统计面板（判定分布、
  // 命中位置热力图），底栏常驻（回放、重试、返回）。票 31 起；46e 照官方结构重排。
  //
  // 官方结构（`osu.Game/Screens/Ranking/ResultsScreen.cs`，参照树 `pinned-b11b274d`）：
  //   - 成绩面板写谱面标题、艺术家、谱师、难度名、星级、mods（`Expanded/ExpandedPanelMiddleContent.cs:136-297`）；
  //   - 判定明细照 `ScoreInfo.GetStatisticsForDisplay`（`resultsBreakdown.ts`）；
  //   - 底栏常驻：回放与重试（`ResultsScreen.cs:148-166`、`:198`、`:213`），进场淡入（`:405`）；
  //   - 统计面板（`Statistics/StatisticsPanel.cs`）默认隐藏，点已展开的成绩卡切换：卡移到左侧 30，面板在它右边（303，`ResultsScreen.cs:440-492`）。
  //
  // **成绩详情页（30 号票）是同一个组件**：从排行榜点开一条历史成绩，`App.svelte` 用回放重新模拟出的终局状态喂给它（`replay/resimulate.ts`），
  // 判定分布 / UR / 命中热力图与刚打完一局的结算页是同一套组件（spec 故事 251）。没有「重试」（不传 `onRetry`）、不播入场时间线（`playTimeline` 假）。
  // 重新模拟不了时（回放缺失等）传 `statsUnavailable`：靠命中事件算出的统计不显示，在统计区写那句说明。
  // 48o（所有者 2026-11-14 裁定 C）：记录里存了判定计数时（`judgementCountsStored`，官方 `ScoreInfo.Statistics`），判定计数与「最大连击 / 满数」照常显示（读存档值），
  // 只有靠命中事件的部分换成说明；旧记录没有存档计数，照旧一并不显示。
  //
  // **揭晓契约**（#17 PR-1，推翻 Q31「总分滚动揭晓动画不做」）：播入场时间线（`playTimeline`）时，总分、准确率、最大连击、判定计数照官方从 0 滚到终值——
  // 总分与计数 3000 ms OutPow10、准确率 1500 ms OutQuad，分数 450 ms 起、第 i 项统计 450 + 200 i 起（`results/resultsRolling.ts`，官方出处在那里）。
  // 不播（成绩详情页、autoplay 回放、重新打开的成绩）时直接是终值，同官方 `FinishTransforms`（`ExpandedPanelMiddleContent.cs:262-263`）。
  // 滚动中的文字放在定宽格里，占终值的宽度（`FixedWidthText` 的 `reserve`），不引起重排；容器 `aria-label` 写终值，滚动的文字 `aria-hidden`。
  // 每个数字元素的 `data-count` / `data-max` 一直是终值；测试要读终值就等根节点的 `data-elapsed` 变成 `Infinity`（时间线与所有滚动都走完），或往 `__owResultsClock` 塞一个自己的时钟。
  // 时钟只有 `$clock` 这一个（下面 `$effect.pre` 的 rAF），数字、圈、直方图都读它或同源的 `resultsNow()`，没有新增逐帧循环。
  //
  // **数据契约**：`ModeRulesetScoreState` 目前带判定分布、满数分布、命中事件（`src/modes/types.ts`）；谱面信息、mods、星级、
  // 回放与重试入口由 `App.svelte` 原样传进来（它是路由方，见其头注释）。缺省时对应区块不渲染。
  //
  // 注意：这里不能用 `$state(null)`——本文件的 props 里已经有一个叫 `state` 的变量（`ResultsScoreState`），Svelte 5 编译器一旦在同一个
  // `<script>` 里同时看到局部变量 `state` 与任何 `$state(...)` 调用，会把后者误判成对名为 state 的 store 做自动订阅（`store_rune_conflict`）。
  // `rootEl` 只在 `onMount` 里通过 `bind:this` 赋值一次、只读一次，不需要经过 `$state` 也能正常工作。
  import { onDestroy, onMount, untrack } from 'svelte'
  import type { TransitionConfig } from 'svelte/transition'
  import { writable } from 'svelte/store'
  import type { RulesetId } from '../beatmap/types.ts'
  import type { ControlPointInfo } from '../beatmap/controlPoints.ts'
  import type { ResultsBeatmapInfo, ResultsScoreState } from './resultsTypes.ts'
  import { jukebox } from '../shell/jukebox.ts'
  import { attachBeatSync, type BeatSyncHandle } from '../shell/beatSync.ts'
  import { currentLanguage, metadataText, prefer24HourTime, t } from '../i18n/index.ts'
  import { htmlLangOf } from '../i18n/languages.ts'
  import { ResultsStrings } from '../i18n/strings/results.ts'
  import { computeRankDisplay } from './resultsRank.ts'
import { ScoreRank, adjustRankForSilverMods } from '../scoring/rank.ts'
import AccuracyCircle from './results/AccuracyCircle.svelte'
  import StatisticItem from './results/StatisticItem.svelte'
  import {
    BACKGROUND_DIM_ALPHA,
    BACKGROUND_DIM_CLOSE_MS,
    BACKGROUND_DIM_OPEN_MS,
    CARD_COLLAPSE_MS,
    CARD_EASE_CSS,
    CARD_EXPAND_MS,
    FADE_EASE_CSS,
    PANEL_FADE_IN_MS,
    PANEL_FADE_OUT_MS,
  } from './results/statisticsPanel.ts'
  import BackgroundImageLayer, { type BackgroundImage } from './background/BackgroundImageLayer.svelte'
  import { selectBackgroundVisual } from './background/backgroundVisuals.ts'
  import { consumeResultsBackgroundHandoff, resultsBackgroundAt, resultsBackgroundDone, type ResultsBackgroundState } from './background/resultsBackground.ts'
  import { judgementSlug, statisticColourVar, statisticLabel, statisticsForDisplay } from './resultsBreakdown.ts'
  import { comboMaxCount, isComboPerfect, maxCountLabel, perfectMarkOpacityAt, playedOnLabel, splitStatisticRows } from './results/statisticGrid.ts'
  import StatisticDisplay from './results/StatisticDisplay.svelte'
  import {
    computeHistogramBins,
    histogramAxisLabels,
    histogramBinSizeMs,
    histogramGrowthAt,
    histogramPeak,
    histogramSegments,
    HISTOGRAM_CENTRE_BIN_INDEX,
  } from './resultsHistogram.ts'
  import { scoreOpacityAt, statOpacityAt, TIMELINE_END } from './resultsAccuracyTimeline.ts'
  import { resultsEntryCues } from './results/resultsSounds.ts'
  import { resultsTrack } from './results/resultsTrack.ts'
  import { STAT_SLOTS_BEFORE_BREAKDOWN, accuracyRoll, rollingCountAt, rollingEndMs, rollingValueAt, scoreRoll, statCountRoll } from './results/resultsRolling.ts'
  import { resultsNow } from './results/resultsClock.ts'
  import { accuracyCutoffsForMode } from '../scoring/scoreProcessor.ts'
  import {
    HEATMAP_GRID_SIZE,
    isHeatmapCellInHitZone,
    buildHeatmapGrid,
    heatmapPeak,
    extractHeatmapSourcePoints,
    heatmapGuideGeometry,
    HEATMAP_BOX,
    HEATMAP_DISC_FILL,
    HEATMAP_LABEL_FONT_SIZE,
    HEATMAP_LABEL_PADDING,
    HEATMAP_LINE_THICKNESS,
  } from './resultsHeatmap.ts'
  import { computeUnstableRate, calculateAverageHitError } from '../scoring/unstableRate.ts'
  import { formatAccuracy } from '../scoring/formatUtils.ts'
  import { formatStarRating } from './songSelectStarRating.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import Icon from '../shell/Icon.svelte'
  import { csToRadius } from '../difficulty/difficultyRanges.ts'
  import { resultsReplayHotkeyFires, saveReplayKeyHit } from './saveReplay.ts'
  import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton } from '../settings/inputEvents.ts'
  import { resultsBackHit } from './results/resultsBack.ts'
  import { resultsKeyAction, resultsSelectYieldsTo } from './results/resultsKeys.ts'
  import { osuAnimatedButton } from './results/osuAnimatedButton.ts'
  /** 官方 `this.FadeOut(100)`（`ResultsScreen.cs:421`）。 */
  const RESULTS_EXIT_FADE_MS = 100
  import { pressedKeysOf, type GateTarget } from './songSelectKeys.ts'
  import { getSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { screenHotkeysEnabled } from '../shell/overlayGate.ts'
  // 16d：按住 `quickRetry` 快速重开（官方 `ResultsScreen` 的热键重试，`ResultsScreen.cs:195-232`；全屏黑层与音量压低是 `HotkeyRetryOverlay` 的）。
  import { createHoldDriver, type HoldDriver } from './holdHotkeyDriver.ts'
  import HotkeyHoldOverlay from './HotkeyHoldOverlay.svelte'
  import { audioManager } from '../audio/AudioManager.ts'
  // 44 段 D：结算页的界面音效——入场的弹出音（E18）与底栏三个按钮的悬停 / 点击音；入场时间线上的声音在 `results/AccuracyCircle.svelte`。
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'

  interface Props {
    state: ResultsScoreState
    /** 本局模式——决定判定明细的行（`ScoreInfo.GetStatisticsForDisplay`）与统计区展示哪几项（draft 07 §2.8 表格）。缺省时不渲染模式相关内容。 */
    mode?: RulesetId
    /** osu! 热力图需要的 CS（换算成物件半径）；非 osu! 模式忽略。 */
    circleSize?: number
    /** 本局是否开启 Hidden 或 Flashlight——评级银色化用（22 号票"核心 mod"落地前恒 false）。 */
    hasHiddenOrFlashlight?: boolean
    /** 38 号票核实方证伪 #7：节拍源是"刚打完的那张谱面"，不是点唱机当前在播的曲目（见下面 `onMount`）。 */
    controlPoints?: ControlPointInfo
    /** 谱面信息（标题、艺术家、谱师、难度名）。缺省时不渲染头部信息块。 */
    beatmapInfo?: ResultsBeatmapInfo
    /** 本局的 mods（缩写，如 `'DT'`）。 */
    mods?: readonly string[]
    /** 本局在该模式、该组 mods 下的星级；`null` = 还没有值，显示「—」。 */
    starRating?: number | null
    /** 本局能不能重看：录下了回放（真人游玩），或是重看 / autoplay 进入的（裁定 8）。没有时「回放」不可用。 */
    canWatchReplay?: boolean
    /** 底栏「回放」：重看本局的回放（真人局是刚录下的那份，重看局是同一份，autoplay 局是重开一局；由 `App.svelte` 负责）。 */
    onWatchReplay?: () => void
    /** 底栏「重试」：照官方重开同一类局。实况走选歌页的同一条开局路径（并写最近游玩时间）；重看与 autoplay 再看一遍、不写（由 `App.svelte` 负责）。缺省时不可用。 */
    onRetry?: () => void
    /** 16d：按住 `quickRetry` 满激活时长：快速重开这一局 / 这次回放（官方 `allowHotkeyRetry`：由一局游玩或一次回放进入的结算页才响应；成绩详情页不传，不响应）。缺省 = 不响应。 */
    onQuickRetry?: () => void
    /** 是否播准确率圈与评级字母的入场时间线（46g，D290）。`App.svelte` 按官方 `ResultsScreen.cs:184-187` 的条件传入：游玩或非 autoplay 的回放进来才播。 */
    playTimeline?: boolean
    /** 46h（裁定 5）：游玩时间（epoch 毫秒），成绩面板底部显示「游玩于 …」。缺省不显示。实况局是进结算页时取的那一刻（与落库同一个值），由 `App.svelte` 传入。 */
    playedAt?: number
    /** 30 号票（成绩详情页）：这条成绩没法重新模拟时的说明。有值时，判定计数、命中分布、UR、平均偏差、命中位置都不显示（它们要靠命中事件，算不出来就不给错的数），
     *  在统计区换成这一句；`state` 里只有存档记下的几样（总分、准确率、最大连击、评级）。缺省 = 正常（实况结算页与能重新模拟的详情页）。 */
    statsUnavailable?: string
    /** 48o（所有者 2026-11-14 裁定 C）：这条成绩的记录里存了判定计数（官方 `ScoreInfo.Statistics`）。`statsUnavailable` 有值时，判定计数、满数与「最大连击 / 满数」照常显示（读存档值），
     *  只有靠命中事件的统计（分布、UR、平均偏差、命中位置）换成那句说明。缺省 = 没有存档计数，`statsUnavailable` 有值时判定计数也不显示（旧记录照旧）。 */
    judgementCountsStored?: boolean
    /** 99：这一局谱面的背景图（官方结算页是 `ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`）。`null` / 缺省 = 没有图，画兜底渐变。 */
    background?: BackgroundImage | null
    onBack: () => void
    /** 129：退场淡出走完（`outroend`）。App 据此让挂起的选歌页露面（`SongSelect` 的 `covered`）。 */
    onExited?: () => void
  }
  let {
    state,
    mode,
    circleSize,
    hasHiddenOrFlashlight = false,
    controlPoints,
    beatmapInfo,
    mods = [],
    starRating = null,
    canWatchReplay = false,
    onWatchReplay,
    onRetry,
    onQuickRetry,
    playTimeline = false,
    playedAt,
    statsUnavailable,
    judgementCountsStored = false,
    background = null,
    onBack,
    onExited,
  }: Props = $props()

  // 99 / 154：背景的模糊与亮度。官方进场时 `BlurAmount = 10`、`FadeColour(Gray(0.5), 250)`（`ResultsScreen.cs:399-402`），背景是从游玩一路连续下来的同一个实例，
  // 所以是从游玩结束那一刻的实际状态过渡到这一档：起点是游玩屏交接过来的值（`Gameplay` 在交出成绩前发布，含用户的压暗 / 模糊设置与间奏减弱）；不是从游玩屏过来的
  // （成绩详情页从选歌页点开）取选歌页背景的值（`selectBackgroundVisual`，压暗 0.1，模糊按设置开关）。两条轨各走各的曲线：亮度 250 ms 线性（`FadeColour`，缓动缺省 None）、
  // 模糊 800 ms OutQuint（`BlurTo` 的 `BACKGROUND_FADE_DURATION`，`BackgroundScreenBeatmap.cs:202`），数值与出处见 `background/resultsBackground.ts`；逐帧算好交给背景层，不靠 CSS 过渡
  // （一条 CSS `filter` 过渡只有一个时长一个缓动）。用户的压暗 / 模糊设置在结算页不生效（`IgnoreUserSettings`，`BackgroundScreenBeatmap.cs:37`），只影响起点。
  // （本文件的 prop 叫 `state`，不能写 `$state`，见下面时钟一段的注释，这里同 `clock` 用 `writable`。）
  function backgroundStart(): ResultsBackgroundState {
    const handed = consumeResultsBackgroundHandoff(performance.now())
    if (handed !== null) return handed
    const select = selectBackgroundVisual({ blurEnabled: getSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur), revealActive: false })
    return { brightness: 1 - select.dimOpacity, blurPx: select.blurPx }
  }
  const backgroundFrom = backgroundStart()
  const backgroundVisual = writable<ResultsBackgroundState>(backgroundFrom)

  // 21b-2：`saveReplay`（缺省 F1，改键面板可改）在结算页上等于点底栏「回放」钮：官方 `ReplayDownloadButton` 的 `OnPressed(SaveReplay)` 就是 `button.TriggerClick()`
  // （`osu.Game/Screens/Ranking/ReplayDownloadButton.cs:114-123`），按键重复忽略；按钮不可用时（`:155-160`）点不动。命中就吞掉（浏览器的 F1 是打开帮助页），
  // 设置抽屉等浮层开着时屏幕热键不响应（`overlayGate.ts`）。
  function onWindowKeydown(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (!key || e.metaKey || !screenHotkeysEnabled()) return
    // 16d：按住 `quickRetry`（命中就吞掉：Ctrl+R 是浏览器的刷新；自动重复也吞）。
    if (onQuickRetry !== undefined && holdDriver?.keydown(key, pressedKeysOf(new Set(), key, e), e.repeat)) {
      e.preventDefault()
      return
    }
    // 13rk：`QuickExit`（缺省 Ctrl+`）按一下直接退出、`Select`（缺省 Space / Enter）在任何位置切换统计面板，都走改键表（官方 `ResultsScreen.cs:493-514`，`resultsKeys.ts`）。
    const action = resultsKeyAction(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), e.repeat)
    if (action === 'quickExit') {
      e.preventDefault()
      exitNow()
      return
    }
    if (action === 'select' && !resultsSelectYieldsTo(gateTargetOf(e.target), e.target === cardEl)) {
      e.preventDefault()
      toggleStatistics()
      return
    }
    // 121（C-01、F-07）：返回键（缺省 Esc）退出结算页（`resultsBack.ts`）。
    if (resultsBackHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), e.repeat)) {
      e.preventDefault()
      requestBack()
      return
    }
    if (!saveReplayKeyHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) return
    e.preventDefault()
    if (resultsReplayHotkeyFires(canWatchReplay, e.repeat)) onWatchReplay?.()
  }

  // 121（C-01）：侧键「后退」（缺省 back 槽里的 `mouseback`，官方 `ExtraMouseButton1`）与键盘走同一套匹配。捕获阶段挂，页面里的组件吞不掉。
  function onWindowPointerdown(e: PointerEvent): void {
    if (e.button !== 3 && e.button !== 4) return
    const key = physicalKeyFromMouseButton(e.button)
    if (!key || !screenHotkeysEnabled()) return
    if (!resultsBackHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), false)) return
    e.preventDefault()
    requestBack()
  }

  /** 121：退出只发生一次。结算页的退场淡出（100 ms）期间组件还挂着，窗口监听仍在，连按 Esc 不能把 `onBack` 调两次。 */
  let leaving = false
  /**
   * 303：返回键（Esc、侧键、返回手势）先收统计面板，面板没开才退出（官方 `ResultsScreen.OnBackButton`，`:427-436`；`OsuGame.handleBackButton` 在它返回假时才退出）。
   * 17q（Refs #17，方案 1.8）：屏幕上写着「返回选歌」的底栏按钮不走这里，直接 `exitNow()`（见底栏）；这是有意偏离官方：官方屏幕上没有写着「返回」的按钮，
   * 只有返回键，所以官方没有「按钮说返回、结果只收了统计」的情形。返回键本身的行为不变。
   */
  function requestBack(): void {
    if (statsOpen) {
      closeStatistics()
      return
    }
    exitNow()
  }
  /** 13rk：`QuickExit` 不先收统计面板，直接退出（官方 `ResultsScreen.OnPressed(QuickExit)` → `this.Exit()`，`:502-508`；只有 Back 才先收，`:427-436`）。 */
  function exitNow(): void {
    if (leaving) return
    leaving = true
    onBack()
  }

  // 303：统计面板（官方 `StatisticsPanel` 与 `ResultsScreen.cs:440-492`）。默认隐藏；点已展开的成绩卡切换，点面板空白处也收起（官方 `StatisticsPanel.OnClick`）。
  // 开合全是 Web Animations，读屏与键盘不依赖它们：成绩卡是 `role="button"`，Enter / Space 由窗口级的 `Select`（`resultsKeys.ts`，走改键表）切换。数值与出处见 `results/statisticsPanel.ts`。
  let cardEl: HTMLElement | null = null
  let panelEl: HTMLElement | null = null
  let dimEl: HTMLElement | null = null
  let statsOpen = false
  const statsTweens: { card: Animation | null; panel: Animation | null; dim: Animation | null } = { card: null, panel: null, dim: null }

  /** 卡当前的横向位移（px）：正在动画中就取动画里的值，所以中途改向也从当前位置出发（官方 `ResultsScreen.cs:447-455` 的做法）。 */
  function currentX(el: HTMLElement): number {
    const transform = getComputedStyle(el).transform
    return transform === 'none' ? 0 : new DOMMatrix(transform).m41
  }

  /**
   * 49：展开 / 收起成绩卡。卡的两个静止位置都由布局决定（收起：`margin: 0 auto` 居中；展开：`.card[aria-expanded='true']` 贴滚动区左内距 20u = `SIDE_PADDING`，10a2 起，原 30u），
   * 动画只是「从切换前眼睛看到的位置」滑到「新的布局位置」，所以终点的 transform 永远是 0，窗口尺寸变了卡也跟着布局走
   * （官方卡的位置相对容器，`ResultsScreen.cs:440-492`；原先把像素位移存进 transform，放大窗口后卡停在旧的像素处）。
   * 起点用布局坐标（`offsetLeft` 相对滚动区的内边缘，不含变换）加当前位移：`getBoundingClientRect` 会把祖先的缩放 / 位移动画算进去（历史上整页入场动画带过缩放），所以用不含变换的布局坐标；
   * 动画进行中改向也从当前位置出发（官方 `ResultsScreen.cs:447-455` 的做法）。
   */
  function moveCard(expanded: boolean, duration: number): void {
    const el = cardEl
    if (!el) return
    const visualLeft = el.offsetLeft + currentX(el)
    statsTweens.card?.cancel()
    statsTweens.card = null
    el.style.transform = ''
    el.setAttribute('aria-expanded', String(expanded))
    const from = visualLeft - el.offsetLeft
    const anim = el.animate([{ transform: `translateX(${from}px)` }, { transform: 'translateX(0px)' }], {
      duration,
      easing: CARD_EASE_CSS,
      fill: 'forwards',
    })
    statsTweens.card = anim
    anim.onfinish = () => {
      anim.cancel()
      if (statsTweens.card === anim) statsTweens.card = null
    }
  }

  function fadeTo(el: HTMLElement, key: 'panel' | 'dim', to: number, duration: number, onDone?: () => void): void {
    const from = parseFloat(getComputedStyle(el).opacity)
    statsTweens[key]?.cancel()
    const anim = el.animate([{ opacity: from }, { opacity: to }], { duration, easing: FADE_EASE_CSS, fill: 'forwards' })
    statsTweens[key] = anim
    anim.onfinish = () => {
      anim.cancel()
      el.style.opacity = String(to)
      if (statsTweens[key] === anim) statsTweens[key] = null
      onDone?.()
    }
  }

  function openStatistics(): void {
    const card = cardEl
    const panel = panelEl
    const dim = dimEl
    if (statsOpen || !card || !panel || !dim) return
    statsOpen = true
    panel.inert = false
    panel.style.visibility = 'visible'
    moveCard(true, CARD_EXPAND_MS)
    fadeTo(panel, 'panel', 1, PANEL_FADE_IN_MS)
    fadeTo(dim, 'dim', BACKGROUND_DIM_ALPHA, BACKGROUND_DIM_OPEN_MS)
    uiSounds.play({ sample: 'resultsStatsPopIn', tag: 'results-statistics-pop-in' })
  }

  /**
   * 17q：「收起」按钮的点击。收起时面板置 `inert`，按钮正好是焦点，浏览器会把焦点丢到 `body`；这里把焦点交回成绩卡（它是 `tabindex=0` 的 `role="button"`，
   * 也是展开 / 收起的另一个入口），键盘用户接着从卡上操作。只在点按钮时转移：Esc、点卡片、点面板空白收起时焦点本来就不在面板里的按钮上。
   */
  function collapseFromButton(): void {
    closeStatistics()
    cardEl?.focus()
  }

  function closeStatistics(): void {
    const card = cardEl
    const panel = panelEl
    const dim = dimEl
    if (!statsOpen || !card || !panel || !dim) return
    statsOpen = false
    panel.inert = true
    moveCard(false, CARD_COLLAPSE_MS)
    fadeTo(panel, 'panel', 0, PANEL_FADE_OUT_MS, () => {
      panel.style.visibility = ''
    })
    fadeTo(dim, 'dim', 0, BACKGROUND_DIM_CLOSE_MS)
    uiSounds.play({ sample: 'resultsStatsPopOut', tag: 'results-statistics-pop-out' })
  }

  function toggleStatistics(): void {
    if (statsOpen) closeStatistics()
    else openStatistics()
  }

  /** 事件目标的判别字段（文本框 / 原生部件 / 按钮），喂给 `resultsSelectYieldsTo`。 */
  function gateTargetOf(target: EventTarget | null): GateTarget | null {
    if (!(target instanceof HTMLElement)) return null
    return {
      tagName: target.tagName,
      type: (target as HTMLInputElement).type,
      isContentEditable: target.isContentEditable,
      dataset: target.dataset,
      role: target.getAttribute('role'),
      href: target.getAttribute('href'),
    }
  }

  // 121（F-08）：退场淡出，官方 `OnExiting` 里 `this.FadeOut(100)`（`ResultsScreen.cs:420-421`，缓动缺省 None）；热键重试跳过（`skipExitTransition`）。
  // 淡出期间新屏幕已经挂上，`#app` 是网格、两屏并存会把新屏挤到下一行，所以退场中的结算页改成固定定位盖在上面（层级低于工具栏 50）。
  let skipExitTransition = false
  // 只在退场函数里命令式地调，不参与渲染，用普通变量（本组件的 prop 叫 `state`，这里不能写 `$state`，见下面时钟一段的注释）。
  let accuracyCircle: AccuracyCircle | undefined
  /** 99：背景随结算页一起淡出（同一个时长，热键重试跳过）。 */
  function backgroundExit(_node: HTMLElement): TransitionConfig {
    return { duration: skipExitTransition ? 0 : RESULTS_EXIT_FADE_MS, css: (t) => `opacity: ${t};` }
  }
  // 139：结算页根节点（约 440 个元素）自己不挂 Svelte 的 `out:`，退场挂在旁边一个空的标记元素上。原因：Svelte 的 outro 一开始就给挂了 `out:` 的元素设 `inert`
  // （`transitions.js` 的 `out()`），`inert` 变化让整棵子树重算样式，本机实测 9–17 ms（`pointer-events: none` 也要 3–4 ms，一个新增的全屏透明挡板 0.4 ms），
  // 全部落在按键后第一帧的主线程里，把淡出起步往后推了一帧以上。标记元素没有子孙，设 `inert` 几乎不花时间；淡出由这里直接起的 Web Animation 承担，
  // 起点与状态切换在同一次刷新里。Svelte 只管计时（`duration` 之后摘掉整块、触发 `onoutroend`）。
  // 淡出期间的「不可交互」：全屏透明挡板接走指针（原来的 `inert` 让点击穿到下面的选歌页，而选歌页此时也还是 inert 的，所以没有差别），焦点从按钮上移走，读屏跳过（`aria-hidden`）。
  let exitBlocker: HTMLElement | null = null
  function removeExitBlocker(): void {
    exitBlocker?.remove()
    exitBlocker = null
  }
  onDestroy(removeExitBlocker)
  function resultsExit(_marker: HTMLElement): TransitionConfig {
    const duration = skipExitTransition ? 0 : RESULTS_EXIT_FADE_MS
    const root = rootEl
    if (root) {
      // 淡出中的结算页已经不是当前屏幕（官方 `IsCurrentScreen()` 为假）：换掉 testid，等「结算页出现」的调用方不会认到正在离开的这一页。
      root.dataset.testid = 'results-leaving'
      if (duration > 0) {
        root.setAttribute('aria-hidden', 'true')
        const active = document.activeElement
        if (active instanceof HTMLElement && root.contains(active)) active.blur()
        exitBlocker = document.createElement('div')
        exitBlocker.setAttribute('data-testid', 'results-exit-blocker')
        exitBlocker.style.cssText = 'position: fixed; inset: 0; z-index: 26;'
        document.body.appendChild(exitBlocker)
        const fixed = { position: 'fixed', inset: '0', zIndex: '25' }
        const fade = root.animate([{ ...fixed, opacity: 1 }, { ...fixed, opacity: 0 }], { duration, fill: 'forwards' })
        // 起点定在时间线此刻的读数（= 最近一帧的时刻），不等合成器给 pending 动画分配起点（那要再晚一帧）。官方同理：`FadeOut(100)` 的起点是调用时的帧时钟（上一帧的时刻），
        // 下一次 `Update` 就已经走了一帧的量（`ResultsScreen.cs:420-421`；framework `Transformable.cs:35` `TransformStartTime = Clock.CurrentTime + TransformDelay`）。
        const now = document.timeline.currentTime
        if (now !== null) fade.startTime = now
      }
    }
    // 停掌声、时间线上的声音不再触发：官方在 `OnExiting` 里做，不等淡出走完（`AccuracyCircle.exitScreen`）。
    accuracyCircle?.exitScreen()
    // 节拍同步也停：回到选歌页那一刻点唱机的节拍源换了，`--beat-length` 与 `beat-live` / `idle` 类名的改写落在整棵结算页子树上（约 450 个元素，一次样式重算 18–20 ms，
    // 追踪里是按键后第一帧里最大的一块，`StyleRecalcInvalidationTracking` 指到 `<main>` 的行内样式被改写）；淡出的 100 ms 里没人看得出光晕停在原处。
    beatHandle?.detach()
    return { duration }
  }

  const rankDisplay = $derived(computeRankDisplay(state.rank, state.hasFailed, hasHiddenOrFlashlight))
  /** 准确率圈与时间线用的评级：失败恒为 F（官方 `score.Rank`），否则按银色 mod 升级。 */
  const displayRank = $derived(state.hasFailed ? ScoreRank.F : adjustRankForSilverMods(state.rank, hasHiddenOrFlashlight))
  const starText = $derived(starRating === null ? '—' : formatStarRating(starRating))

  // 统计网格（46h，照官方 `ExpandedPanelMiddleContent.cs:192-229`）：`ScoreInfo.GetStatisticsForDisplay` 的行（见 `resultsBreakdown.ts`），
  // 第二、三行按「不高于 Perfect」切开（`results/statisticGrid.ts`）。每一项带它在 `statistics` 里的序号：淡入时刻是 `statOpacityAt(3 + index)`，
  // 与 46g 裁定 5 的顺序相同。
  /** 判定计数与满数能不能显示：正常（能重新模拟）总是；重新模拟不了时只有记录里存了判定计数才行（48o）。 */
  const countsShown = $derived(!statsUnavailable || judgementCountsStored)
  const statistics = $derived(mode === undefined || !countsShown ? [] : statisticsForDisplay(mode, state.scoreResultCounts, state.maximumResultCounts))
  const statItems = $derived(
    statistics.map((row, index) => ({
      row,
      result: row.result,
      index,
      label: statisticLabel(row),
      slug: judgementSlug(row.result),
      colour: `var(${statisticColourVar(row.result)})`,
      value: String(row.count),
      max: maxCountLabel(row.maxCount),
    })),
  )
  const statSplit = $derived(splitStatisticRows(statItems))
  /** 最大连击等于本局可达的最大连击时亮 PERFECT（`ComboStatistic.cs:33`）。 */
  const comboPerfect = $derived(countsShown && isComboPerfect(state.highestCombo, state.maximumResultCounts))
  /** 最大连击的满数（永远有，可达连击为 0 时是 0，`comboMaxCount`）与它的「/N」文本（`maxCountLabel`，官方 `CounterStatistic.cs:64`）。 */
  const comboMax = $derived(countsShown ? comboMaxCount(state.maximumResultCounts) : undefined)
  const comboMaxText = $derived(maxCountLabel(comboMax))
  /** 「游玩于 …」（46h 裁定 5）：`playedAt` 缺省时为 `null`，整行不显示。 */
  const playedOnText = $derived(playedOnLabel(playedAt, prefer24HourTime()))

  // draft 07 §2.8（已用 pinned-b11b274d 的四份 `{Osu,Taiko,Catch,Mania}Ruleset.CreateStatisticsForScore` 源码核实）：
  // 时间分布直方图 / UR / 平均偏差三项 osu!/taiko/mania 都有，只有 catch 没有（无时间判定窗）；热力图只有 osu! 有。
  const showTimingStats = $derived(!statsUnavailable && (mode === 'osu' || mode === 'taiko' || mode === 'mania'))
  const showHeatmap = $derived(!statsUnavailable && mode === 'osu')
  const showEmptyStatsNotice = $derived(!statsUnavailable && mode === 'catch')

  const hitEvents = $derived(state.hitEvents ?? [])
  const histogramBins = $derived(showTimingStats ? computeHistogramBins(hitEvents) : [])
  const histogramMax = $derived(histogramPeak(histogramBins))
  /** 轴标签（官方 `HitEventTimingDistributionGraph.cs:162-204`）：值随本局的 binSize 变。 */
  const histogramAxis = $derived(histogramAxisLabels(histogramBinSizeMs(hitEvents)))
  const histogramBars = $derived(
    histogramBins.map((bin, i) => ({
      total: bin.total,
      centre: i === HISTOGRAM_CENTRE_BIN_INDEX,
      segments: histogramSegments(bin, histogramMax, i === HISTOGRAM_CENTRE_BIN_INDEX),
    })),
  )

  // 成绩面板数值与直方图的时钟：挂载时刻起算，每一帧在同一个回调里取 `resultsNow()`（可注入，见 `results/resultsClock.ts`）。
  // `data-elapsed` 写在根节点上，就是当前用的经过时间，给测试在同一次 `page.evaluate` 里连同样式一起读。
  // 直方图的载入动画（46g 裁定 6）不看 `playTimeline`；数值的淡入（裁定 5）只在 `playTimeline` 时播。
  // 这里用 store 而不是 `$state`：本组件的 prop 叫 `state`，`$state` 会被当成它的订阅。
  const clock = writable(Number.POSITIVE_INFINITY)
  $effect.pre(() => {
    clock.set(0)
    const startMs = resultsNow()
    // 走到圈的时间线与最后一项统计滚完两者中较晚的那个（判定行多时统计滚完晚于 4950 ms）；统计项数在挂载时定下，期间不变。
    const endMs = Math.max(TIMELINE_END, untrack(() => rollingEndMs(STAT_SLOTS_BEFORE_BREAKDOWN + statistics.length)))
    let frame = 0
    const tick = (): void => {
      const elapsed = resultsNow() - startMs
      if (elapsed < endMs) {
        clock.set(elapsed)
        frame = requestAnimationFrame(tick)
      } else {
        clock.set(Number.POSITIVE_INFINITY)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  })
  const statElapsed = $derived(playTimeline ? $clock : Number.POSITIVE_INFINITY)

  // 滚动揭晓（#17 PR-1）：每个数字的「终值文本」与「此刻显示的文本」。终值文本给 `aria-label` 与占宽（`reserve`）；显示文本 = 同一个格式化函数套在滚动中的值上，
  // 滚完（含 `Infinity`）后恰好等于终值文本，所以不播时间线的入口一律直接是终值。
  const numberLocale = $derived(htmlLangOf(currentLanguage()))
  const scoreTotal = $derived(Math.round(state.totalScore))
  const formatScore = (n: number): string => n.toLocaleString(numberLocale)
  const scoreFinalText = $derived(formatScore(scoreTotal))
  const scoreShownText = $derived(formatScore(rollingCountAt(statElapsed, scoreRoll(scoreTotal))))
  const accuracyFinalText = $derived(formatAccuracy(state.accuracy))
  const accuracyShownText = $derived(formatAccuracy(rollingValueAt(statElapsed, accuracyRoll(state.accuracy))))
  const comboFinalText = $derived(String(state.highestCombo))
  const comboShownText = $derived(String(rollingCountAt(statElapsed, statCountRoll(1, state.highestCombo))))
  /** 判定明细第 `index` 行此刻显示的计数（统计序号 `3 + index`）。 */
  function countShown(index: number, count: number): string {
    return String(rollingCountAt(statElapsed, statCountRoll(STAT_SLOTS_BEFORE_BREAKDOWN + index, count)))
  }
  const histogramGrowth = $derived(histogramGrowthAt($clock))
  /** 本局模式的截断准确率（46g 裁定 2）：catch 用 catch 的，其余用基类的。 */
  const cutoffs = $derived(accuracyCutoffsForMode(mode))
  const unstableRate = $derived(showTimingStats ? computeUnstableRate(hitEvents) : null)
  const averageError = $derived(showTimingStats ? calculateAverageHitError(hitEvents) : null)

  const heatmapGrid = $derived.by(() => {
    if (!showHeatmap || circleSize === undefined) return null
    const radius = csToRadius(circleSize)
    const points = extractHeatmapSourcePoints(hitEvents)
    return buildHeatmapGrid(points, radius)
  })
  const heatmapMax = $derived(heatmapGrid ? heatmapPeak(heatmapGrid) : 0)
  /** 底盘（内圆、辅线、箭头、文字）的几何，官方 `AccuracyHeatmap.cs:65-171`。 */
  const heatmapGuide = heatmapGuideGeometry()
  const guideArm = heatmapGuide.arrowArmLength

  interface HeatmapCellView {
    readonly key: number
    readonly row: number
    readonly col: number
    readonly count: number
    readonly isHitZone: boolean
    readonly opacity: number
  }

  /** 拍平成一维供模板 `{#each}` 消费——避免在模板表达式里做二维数组下标 + 非空断言。 */
  const heatmapCells = $derived.by((): HeatmapCellView[] => {
    const grid = heatmapGrid
    if (!grid) return []
    const cells: HeatmapCellView[] = []
    for (let row = 0; row < HEATMAP_GRID_SIZE; row++) {
      const gridRow = grid[row]
      if (!gridRow) continue
      for (let col = 0; col < HEATMAP_GRID_SIZE; col++) {
        const count = gridRow[col] ?? 0
        const opacity = heatmapMax > 0 ? Math.min(1, (count / heatmapMax) * 0.8 + (count > 0 ? 0.2 : 0)) : 0
        cells.push({ key: row * HEATMAP_GRID_SIZE + col, row, col, count, isHitZone: isHeatmapCellInHitZone(row, col), opacity })
      }
    }
    return cells
  })

  function formatOffset(ms: number): string {
    const rounded = Math.abs(ms).toFixed(2)
    if (ms < 0) return t(ResultsStrings.offsetEarly, { offset: rounded })
    if (ms > 0) return t(ResultsStrings.offsetLate, { offset: rounded })
    return `0.00ms`
  }

  // 46a：两张统计图的读屏摘要（WCAG 1.1.1 Non-text Content；46 号票审计 P2「结果页的统计图没有文本替代」）。
  // 柱高与格子明度是这两张图唯一的信息载体，摘要写在容器的 `aria-label` 上（容器 `role="img"`，里面的柱子/格子对读屏是装饰）。
  // **数值不另算一份**：直方图用每根柱子自己的 `data-count`，UR / 平均偏差用页面上已有的读数，热力图用每个格子的 `data-count`。
  const histogramLabel = $derived.by((): string => {
    const total = histogramBins.reduce((sum, bin) => sum + bin.total, 0)
    const early = histogramBins.slice(0, HISTOGRAM_CENTRE_BIN_INDEX).reduce((sum, bin) => sum + bin.total, 0)
    const late = histogramBins.slice(HISTOGRAM_CENTRE_BIN_INDEX + 1).reduce((sum, bin) => sum + bin.total, 0)
    const pct = (n: number): number => Math.round((n / total) * 100)
    const parts = [t(ResultsStrings.histogramTotal, { total }), t(ResultsStrings.histogramEarlyLate, { early: pct(early), late: pct(late) })]
    if (unstableRate !== null) parts.push(t(ResultsStrings.histogramUr, { value: unstableRate.toFixed(2) }))
    if (averageError !== null) parts.push(t(ResultsStrings.histogramAverageError, { value: formatOffset(averageError) }))
    return t(ResultsStrings.histogramLabel, { parts: parts.join(t(ResultsStrings.listSeparator)) })
  })

  const heatmapLabel = $derived.by((): string => {
    let total = 0
    let inZone = 0
    let peak: HeatmapCellView | null = null
    for (const cell of heatmapCells) {
      total += cell.count
      if (cell.isHitZone) inZone += cell.count
      if (peak === null || cell.count > peak.count) peak = cell
    }
    if (peak === null || total === 0) return t(ResultsStrings.heatmapLabelEmpty)
    // 方向按屏幕上看到的格子（行向下增、列向右增）说；官方的 Overshoot / Undershoot 斜轴画在图上，但读屏要的是上下左右，不是沿运动方向的说法。
    const mid = (HEATMAP_GRID_SIZE - 1) / 2
    const dRow = peak.row - mid
    const dCol = peak.col - mid
    const vertical = dRow < -1 ? t(ResultsStrings.directionTop) : dRow > 1 ? t(ResultsStrings.directionBottom) : ''
    const horizontal = dCol < -1 ? t(ResultsStrings.directionLeft) : dCol > 1 ? t(ResultsStrings.directionRight) : ''
    // 两个方向词的先后与连接由各语言的句式决定；某一向为空时句式里留下的空白在这里折叠。
    const where =
      Math.abs(dRow) <= 1 && Math.abs(dCol) <= 1
        ? t(ResultsStrings.heatmapCentre)
        : t(ResultsStrings.heatmapOffCentre, { vertical, horizontal }).replace(/\s+/g, ' ').trim()
    return t(ResultsStrings.heatmapLabel, { total, percent: Math.round((inZone / total) * 100), where })
  })

  // 38 号票：结算页是 draft `12-shell-navigation.md` §2.8 要求 beatSync 挂载的五个壳层屏之一。节拍源是 `controlPoints`
  // prop（"刚打完的这份谱面"）。#17 PR-1：时间读结算页正在继续放的那条游玩音轨（`results/resultsTrack.ts`），所以光晕的呼吸对得上听到的节拍；
  // 音轨放完、或这一页根本没有接手音轨（成绩详情页、失败的局、点唱机 / 试听让位之后）时，退回 `jukebox.beatSyncSource()`：点唱机在放就跟着它，否则是静息心跳。
  // 原先这里是「挂载时刻起算的合成时钟」（`performance.now() - mountedAtMs`），与任何听得见的声音无关，已经删掉。
  let rootEl: HTMLElement | null = null
  let beatHandle: BeatSyncHandle | null = null
  /** 16d：按住 `quickRetry` 的驱动与黑层。 */
  let holdDriver: HoldDriver | null = null
  // 本文件有个叫 `state` 的 prop，`$state` 会被当成对它的 store 订阅（`store_rune_conflict`），所以这里与 `clock` 一样用 `writable`。
  const holdOverlayAlpha = writable(0)

  function onWindowKeyup(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key) holdDriver?.keyup(key)
  }

  onMount(() => {
    // 154：背景的进场过渡逐帧推进。第一次回调的时刻记作起点（第一帧画的就是游玩最后一帧的状态），走完（亮度 250 ms、模糊 800 ms）停。
    let backgroundStartMs: number | null = null
    let backgroundFrame = 0
    const stepBackground = (now: number): void => {
      backgroundStartMs ??= now
      const elapsed = now - backgroundStartMs
      backgroundVisual.set(resultsBackgroundAt(backgroundFrom, elapsed))
      backgroundFrame = resultsBackgroundDone(elapsed) ? 0 : requestAnimationFrame(stepBackground)
    }
    backgroundFrame = requestAnimationFrame(stepBackground)
    // E18：结算页入场播一声（官方 `ResultsScreen.OnEntering` 里 `popInSample.Play()`，`ResultsScreen.cs:407`）。不看 `playTimeline`：
    // 成绩详情页等不播时间线的入口，官方同样走 `OnEntering`。
    uiSounds.play({ sample: 'resultsPopIn', tag: 'results-pop-in' })
    // #17 PR-1：成绩卡出现的两声（panel-focus 音高随机，top-appear；出处与偏离见 `resultsEntryCues`）。同样不看 `playTimeline`：官方 `playAppearanceSound = firstLoad`，与有没有 flair 无关。
    for (const cue of resultsEntryCues(Math.random)) {
      uiSounds.play({ sample: cue.sample, pitch: cue.pitch, volume: cue.volume, tag: cue.sample === 'resultsPanelFocus' ? 'results-panel-focus' : 'results-top-appear' })
    }
    holdDriver = createHoldDriver({
      overrides: () => getSetting(SETTINGS_SCHEMA.globalShortcutOverrides),
      actions: ['quickRetry'],
      activationDelayMs: () => getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay),
      onChange: (s) => {
        holdOverlayAlpha.set(s.overlayAlpha)
        audioManager.setHoldDim(s.volumeMultiplier)
      },
      onFire: () => {
        skipExitTransition = true // 官方热键重试 `skipExitTransition = true`（`ResultsScreen.cs:225`），退场不淡出
        onQuickRetry?.()
      },
    })
    if (rootEl) {
      // 46b：类名写在 `<main>`（`AccuracyCircle.svelte` 的 `main.beat-live .rank-glow` 选择器读它），逐帧的 `--beat-pulse` 只写在唯一读它的评级光晕上——
      // 写在 `<main>` 上会让整页每帧重算样式（c-meas 实测每帧 6.3 → 1.9 ms）；逐帧属性已登记为不继承（`beatSync.ts` 的 `registerBeatFrameProperties`）。
      const root = rootEl
      let glowEl: HTMLElement | null = null
      beatHandle = attachBeatSync(
        root,
        () => {
          const trackTimeMs = resultsTrack.trackTimeMs()
          if (controlPoints && trackTimeMs !== null) return { controlPoints, trackTimeMs }
          return jukebox.beatSyncSource()
        },
        undefined,
        { frameTarget: () => (glowEl?.isConnected ? glowEl : (glowEl = root.querySelector<HTMLElement>('.rank-glow'))) },
      )
    }
    // 303：点统计面板的空白处收起（官方 `StatisticsPanel.OnClick`）。命令式挂在元素上：面板不是交互元素，模板里的 `onclick` 会被 a11y 检查拦下；
    // 键盘收起走返回键（Esc），在 `requestBack` 里先收面板。
    const onPanelClick = (): void => closeStatistics()
    panelEl?.addEventListener('click', onPanelClick)
    return () => {
      panelEl?.removeEventListener('click', onPanelClick)
      cancelAnimationFrame(backgroundFrame)
      beatHandle?.detach()
      holdDriver?.dispose()
      holdDriver = null
    }
  })
</script>

<svelte:window onkeydown={onWindowKeydown} onkeyup={onWindowKeyup} onpointerdowncapture={onWindowPointerdown} onblur={() => holdDriver?.releaseAll()} />

<!-- 46c：`data-theme="results"` 让本屏的 `--ov-*` 取 SCREEN_HUES.results（`app.css` 的 `[data-theme='results']`）；此前本屏没有挂主题，落在 `:root` 的兜底色相。 -->
<!-- 99：谱面背景（官方 `ResultsScreen : ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`；模糊 10、颜色乘 Gray(0.5)，`:399-402`）。放在 `<main>` 的**外面**：
     背景自己是定位元素、不占网格格子（`#app` 是网格），放在 `<main>` 外面不随内容的入场 / 退场动画一起缩放或位移（#17 PR-1 起 `<main>` 已没有整页入场动画，位置不变）。
     `z-index: -1`：画在 `<main>` 的所有内容之下（同 `SongSelect.svelte` 的 `.ss-background`）。退场与 `<main>` 同一个淡出（官方 `FadeOut(100)`，`ResultsScreen.cs:421`）。 -->
<div class="rs-background" aria-hidden="true" out:backgroundExit>
  <BackgroundImageLayer
    image={background}
    fallback
    instant
    blurPx={$backgroundVisual.blurPx}
    brightness={$backgroundVisual.brightness}
    testid="results-background"
  />
  <!-- 303：统计面板打开时背景压暗（官方 `FadeColour(Gray(0.5)) → Gray(0.4)`，`ResultsScreen.cs:465`；Gray 0.4 = 0.5 再乘 0.8，即黑色遮罩 0.2）。 -->
  <div class="rs-dim" data-testid="results-background-dim" aria-hidden="true" bind:this={dimEl}></div>
</div>
<div class="rs-exit-marker" aria-hidden="true" out:resultsExit onoutroend={() => { removeExitBlocker(); onExited?.() }}></div>
<main data-testid="results" data-theme="results" data-elapsed={$clock} bind:this={rootEl}>
  <div class="results-scroll" data-testid="results-scroll">
    <h1 class="visually-hidden">{t(ResultsStrings.heading)}</h1>

    <!-- 303：成绩卡可点（官方 `ScorePanel.OnClick` → `PostExpandAction` 切换统计面板，`ResultsScreen.cs:136`）。读屏与键盘：`role="button"`、Enter / Space（`Select`，改键表）切换、`aria-expanded`。 -->
    <!-- 13rk：键盘由窗口级 keydown 处理（`Select` 走改键表，不挂在卡上，卡没有焦点也生效），所以这里没有卡自己的键盘处理器。 -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="card"
      data-testid="results-card"
      role="button"
      tabindex="0"
      aria-expanded="false"
      aria-controls="results-statistics-panel"
      bind:this={cardEl}
      onclick={toggleStatistics}
    >
      {#if beatmapInfo}
        <header class="card-info">
          <p class="info-title" data-testid="results-title">{metadataText(beatmapInfo.title, beatmapInfo.titleUnicode)}</p>
          <p class="info-artist" data-testid="results-artist">{metadataText(beatmapInfo.artist, beatmapInfo.artistUnicode)}</p>
        </header>
      {/if}

      <!-- 46g 修复轮 C 裁定 5（官方 `ExpandedPanelMiddleContent.cs:96-190`）：标题、艺术家 → 上边距 40 → 圈（高 230）→ 总分 → 星数、mods → 难度名、谱师 → 统计项。 -->
      <AccuracyCircle
        bind:this={accuracyCircle}
        rank={displayRank}
        accuracy={state.accuracy}
        silver={hasHiddenOrFlashlight}
        text={rankDisplay.text}
        cssVar={rankDisplay.cssVar}
        {playTimeline}
        {cutoffs}
      />

      <p class="total-score" data-testid="results-score" role="img" aria-label={scoreFinalText} style:opacity={scoreOpacityAt(statElapsed)}><span aria-hidden="true"><FixedWidthText text={scoreShownText} reserve={scoreFinalText} /></span></p>

      {#if beatmapInfo}
        <div class="card-meta">
          <p class="info-line">
            <span class="info-stars" data-testid="results-stars"><span class="info-stars-icon"><Icon name="star" /></span>{starText}</span>
            <span class="info-mods" data-testid="results-mods">{mods.length > 0 ? mods.join(' ') : t(ResultsStrings.noMods)}</span>
          </p>
          <p class="info-version">
            <span data-testid="results-difficulty">{beatmapInfo.version}</span>
          </p>
          {#if beatmapInfo.creator}
            <p class="info-creator">{t(ResultsStrings.mappedBy)} <span data-testid="results-creator">{beatmapInfo.creator}</span></p>
          {/if}
        </div>
      {/if}

      <!-- 46h（照官方 `ExpandedPanelMiddleContent.cs:192-229`）：成绩面板下部是竖排（行距 5）的三行网格，每行的项在行宽里均分。
           第一行 = 准确率、最大连击（官方第一行还有 pp，本仓不做 pp，那一格不放任何替代项）；第二、三行 = 判定结果（不高于 / 高于 Perfect）。
           准确率的读数照 `AccuracyStatistic` 的 `FormatCount` → `FormatUtils.FormatAccuracy`（`FormatUtils.cs:27-34`），向下取整、永不进位。
           数值只淡入，文本从第一帧起就是终值（46g 裁定 5）。 -->
      <div class="stat-grid" data-testid="results-stats">
        <div class="stat-row">
          <StatisticDisplay header={t(ResultsStrings.accuracy)} value={accuracyShownText} finalValue={accuracyFinalText} opacity={statOpacityAt(0, statElapsed)} valueTestId="results-accuracy" statIndex={0} />
          <StatisticDisplay
            header={t(ResultsStrings.maxCombo)}
            value={comboShownText}
            finalValue={comboFinalText}
            max={comboMaxText}
            opacity={statOpacityAt(1, statElapsed)}
            perfectOpacity={comboPerfect ? perfectMarkOpacityAt(statElapsed, true) : undefined}
            valueTestId="results-max-combo"
            statIndex={1}
            dataCount={state.highestCombo}
            dataMax={comboMax}
          />
        </div>

        {#if statItems.length > 0}
          <div class="stat-breakdown" data-testid="results-breakdown">
            <div class="stat-row">
              {#each statSplit.second as item (item.result)}
                <StatisticDisplay
                  header={item.label}
                  headerColour={item.colour}
                  value={countShown(item.index, item.row.count)}
                  finalValue={item.value}
                  max={item.max}
                  opacity={statOpacityAt(3 + item.index, statElapsed)}
                  valueTestId={`results-breakdown-count-${item.slug}`}
                  rowTestId={`results-breakdown-row-${item.slug}`}
                  dataCount={item.row.count}
                  dataMax={item.row.maxCount ?? undefined}
                  statIndex={STAT_SLOTS_BEFORE_BREAKDOWN + item.index}
                />
              {/each}
            </div>
            <div class="stat-row">
              {#each statSplit.third as item (item.result)}
                <StatisticDisplay
                  header={item.label}
                  headerColour={item.colour}
                  value={countShown(item.index, item.row.count)}
                  finalValue={item.value}
                  max={item.max}
                  opacity={statOpacityAt(3 + item.index, statElapsed)}
                  valueTestId={`results-breakdown-count-${item.slug}`}
                  rowTestId={`results-breakdown-row-${item.slug}`}
                  dataCount={item.row.count}
                  dataMax={item.row.maxCount ?? undefined}
                  statIndex={STAT_SLOTS_BEFORE_BREAKDOWN + item.index}
                />
              {/each}
            </div>
          </div>
        {/if}
      </div>

      {#if playedOnText !== null}
        <p class="played-on" data-testid="results-played-on">{playedOnText}</p>
      {/if}
    </div>

    <!-- 303：统计面板（官方 `StatisticsPanel`）。绝对定位盖住滚动区（以它为包含块）：内距左 400 / 右 20，上下没有（官方 `StatisticsPanel.cs:69-74`，`latest-20261126`）。
         默认 `visibility: hidden` 且 `inert`（官方 `StartHidden`），开合见脚本里的 `openStatistics` / `closeStatistics`。点面板的空白处收起（官方 `StatisticsPanel.OnClick`）。
         10a2：项目的顺序与宽度照官方 osu 的 `CreateStatisticsForScore`（`OsuRuleset.cs:360-383`，commit 49ebb6e）：判定分布（半宽，内含 150 高的直方图与单列的平均偏差 / UR 表）、
         命中位置热力图（半宽）；taiko 与 mania 只有判定分布，整宽（`TaikoRuleset.cs:287`、`ManiaRuleset.cs:429`）。 -->
    <section
      class="statistics-panel"
      id="results-statistics-panel"
      data-testid="results-statistics"
      aria-label={t(ResultsStrings.statisticsHeading)}
      inert
      bind:this={panelEl}
    >
      <!-- 17q（Refs #17，方案 1.8）：右上角的「收起」按钮，本仓补的入口（官方没有，只能点卡片 / 面板空白或按返回键，`ResultsScreen.cs:425-434`）。
           点它与点面板空白一样收起（冒泡到面板的点击处理，`closeStatistics` 重复调用无副作用），并把焦点交回成绩卡（`collapseFromButton`）；面板隐藏时整块 `inert`，它也不可聚焦。 -->
      <button type="button" class="stats-collapse" data-testid="results-statistics-collapse" title={t(ResultsStrings.collapseStatisticsTitle)} use:hoverClickSounds={{ tag: 'results-statistics-collapse' }} onclick={collapseFromButton}
        ><Icon name="times" /><span>{t(ResultsStrings.collapseStatistics)}</span></button
      >
      <div class="stat-items">
      {#if statsUnavailable}
        <StatisticItem title={t(ResultsStrings.statisticsHeading)} testid="results-stats-unavailable">
          <p class="empty-note">{statsUnavailable}</p>
        </StatisticItem>
      {/if}

      {#if showTimingStats}
        <StatisticItem title={t(ResultsStrings.hitDistributionHeading)} testid="results-timing-stats" fullWidth={mode !== 'osu'}>
          {#if histogramMax > 0}
            <div class="histogram" role="img" aria-label={histogramLabel} data-testid="results-histogram">
              <div class="histogram-bars">
                {#each histogramBars as bar, i (i)}
                  <span
                    class="histogram-bar"
                    class:histogram-bar-empty={bar.total === 0}
                    class:histogram-bar-centre={bar.centre}
                    data-count={bar.total}
                  >
                    {#each bar.segments as seg, j (j)}
                      <span
                        class="histogram-seg"
                        data-result={seg.result}
                        data-seg-count={seg.count}
                        style:bottom={`${seg.offsetFraction * histogramGrowth * 100}%`}
                        style:height={`${seg.heightFraction * histogramGrowth * 100}%`}
                        style:background={`var(${seg.colourVar})`}
                      ></span>
                    {/each}
                  </span>
                {/each}
              </div>
              <!-- 轴行：官方 `HitEventTimingDistributionGraph.cs:140-156`、`:162-204`；标签是装饰（数值已在 aria-label 的摘要里）。 -->
              <div class="histogram-axis" aria-hidden="true" data-testid="results-histogram-axis">
                {#each histogramAxis as label, i (i)}
                  <!-- b94ee4d：正中的「0」染粉（`HitEventTimingDistributionGraph.cs:174-175`，`Color4.Pink`、下移 2）。 -->
                  <span
                    class="histogram-axis-label"
                    class:histogram-axis-zero={label.text === '0'}
                    style:left={`${(0.5 + label.offsetFraction) * 100}%`}
                    style:opacity={label.alpha}>{label.text}</span
                  >
                {/each}
              </div>
            </div>
            <!-- 10a2：官方 `SimpleStatisticTable(1, [AverageHitError, UnstableRate])`（`OsuRuleset.cs:372-377`）：直方图下面间隔 15（`FillFlowContainer.Spacing = 15`，`:364`），
                 单列，平均偏差与 UR 上下排，每行名字在左、粗体读数在右（`SimpleStatisticItem.cs:56-67`），字号 13。缩写与释义是本仓的补充（官方没有），放在名字行下面，可见。 -->
            <div class="timing-numbers">
              <div class="timing-item">
                <span class="timing-title">{t(ResultsStrings.averageHitErrorTitle)} <small class="timing-abbr">{t(ResultsStrings.averageErrorAbbr)}</small></span>
                <span class="timing-value" data-testid="results-average-error">{averageError === null ? '—' : formatOffset(averageError)}</span>
                <span class="timing-gloss">{t(ResultsStrings.averageErrorGloss)}</span>
              </div>
              <div class="timing-item">
                <span class="timing-title">{t(ResultsStrings.unstableRateTitle)} <small class="timing-abbr">UR</small></span>
                <span class="timing-value" data-testid="results-unstable-rate">{unstableRate === null ? '—' : unstableRate.toFixed(2)}</span>
                <span class="timing-gloss">{t(ResultsStrings.urGloss)}</span>
              </div>
            </div>
          {:else}
            <p class="empty-note" data-testid="results-timing-empty">{t(ResultsStrings.timingEmpty)}</p>
          {/if}
        </StatisticItem>
      {/if}

      {#if showHeatmap && heatmapGrid}
        <StatisticItem title={t(ResultsStrings.heatmapHeading)} testid="results-heatmap-panel" fullWidth={false}>
          {#if heatmapMax > 0}
            <div class="heatmap" role="img" aria-label={heatmapLabel} data-testid="results-heatmap">
              <!-- 底盘：官方 `AccuracyHeatmap.cs:65-171`。深色内圆 + 白描边、两条 ±45 度辅线（反斜线那条 alpha 0.6）、右上的箭头、Overshoot / Undershoot 文字；
                   坐标取官方的 191 边长（`viewBox`，`HEATMAP_BOX`），线宽、文字等绝对数与官方同单位。 -->
              <svg class="heatmap-base" viewBox={`0 0 ${HEATMAP_BOX} ${HEATMAP_BOX}`} aria-hidden="true" data-testid="results-heatmap-base">
                <circle cx={heatmapGuide.centre} cy={heatmapGuide.centre} r={heatmapGuide.discRadius} fill={HEATMAP_DISC_FILL} />
                <circle
                  cx={heatmapGuide.centre}
                  cy={heatmapGuide.centre}
                  r={heatmapGuide.discRadius - HEATMAP_LINE_THICKNESS / 2}
                  fill="none"
                  stroke="#fff"
                  stroke-width={HEATMAP_LINE_THICKNESS}
                  data-testid="results-heatmap-disc-outline"
                />
                <g transform={`translate(${heatmapGuide.centre} ${heatmapGuide.centre}) rotate(${heatmapGuide.rotationDeg})`}>
                  <g stroke="#fff" stroke-width={HEATMAP_LINE_THICKNESS} stroke-linecap="round" fill="none">
                    <line x1="0" y1={-(heatmapGuide.lineHalfLength - 1)} x2="0" y2={heatmapGuide.lineHalfLength - 1} data-testid="results-heatmap-guide-slash" />
                    <line
                      x1="0"
                      y1={-(heatmapGuide.lineHalfLength - 1)}
                      x2="0"
                      y2={heatmapGuide.lineHalfLength - 1}
                      transform="rotate(-90)"
                      opacity="0.6"
                      data-testid="results-heatmap-guide-backslash"
                    />
                    <line
                      x1="0"
                      y1={heatmapGuide.arrowTipY + 1}
                      x2="0"
                      y2={heatmapGuide.arrowTipY + guideArm - 1}
                      transform={`rotate(45 0 ${heatmapGuide.arrowTipY})`}
                    />
                    <line
                      x1="0"
                      y1={heatmapGuide.arrowTipY + 1}
                      x2="0"
                      y2={heatmapGuide.arrowTipY + guideArm - 1}
                      transform={`rotate(-45 0 ${heatmapGuide.arrowTipY})`}
                    />
                  </g>
                  <!-- 文字：`-rotation` 抵消容器的转角，所以水平；内边距 2，Overshoot 的左下角、Undershoot 的右上角落在辅线端点。 -->
                  <g transform={`translate(0 ${-heatmapGuide.lineHalfLength}) rotate(-${heatmapGuide.rotationDeg})`}>
                    <text
                      x={HEATMAP_LABEL_PADDING}
                      y={-HEATMAP_LABEL_PADDING}
                      font-size={HEATMAP_LABEL_FONT_SIZE}
                      dominant-baseline="text-after-edge"
                      fill="#fff">Overshoot</text
                    >
                  </g>
                  <g transform={`translate(0 ${heatmapGuide.lineHalfLength}) rotate(-${heatmapGuide.rotationDeg})`}>
                    <text
                      x={-HEATMAP_LABEL_PADDING}
                      y={HEATMAP_LABEL_PADDING}
                      font-size={HEATMAP_LABEL_FONT_SIZE}
                      text-anchor="end"
                      dominant-baseline="text-before-edge"
                      fill="#fff">Undershoot</text
                    >
                  </g>
                </g>
              </svg>
              <div class="heatmap-grid" style:grid-template-columns={`repeat(${HEATMAP_GRID_SIZE}, 1fr)`}>
                {#each heatmapCells as cell (cell.key)}
                  <span
                    class="heatmap-cell"
                    class:heatmap-cell-hit-zone={cell.isHitZone}
                    style:opacity={cell.isHitZone ? cell.opacity : undefined}
                    data-row={cell.row}
                    data-col={cell.col}
                    data-count={cell.count}
                  >
                    {#if !cell.isHitZone && cell.count > 0}
                      <!-- 脱靶点：官方画 × 图标（`MissPoint`，`:318-336`），固定 alpha 0.8，有计数才出现。图标是本仓自绘的两笔。 -->
                      <svg class="heatmap-miss-mark" viewBox="0 0 10 10" aria-hidden="true" data-testid="results-heatmap-miss-mark">
                        <path d="M1 1 9 9M9 1 1 9" />
                      </svg>
                    {/if}
                  </span>
                {/each}
              </div>
            </div>
          {:else}
            <p class="empty-note" data-testid="results-heatmap-empty">{t(ResultsStrings.heatmapEmpty)}</p>
          {/if}
        </StatisticItem>
      {/if}

      {#if showEmptyStatsNotice}
        <StatisticItem title={t(ResultsStrings.statisticsHeading)} testid="results-stats-empty">
          <p class="empty-note">{t(ResultsStrings.catchNoStats)}</p>
        </StatisticItem>
      {/if}
      </div>
    </section>
  </div>

  <!-- 底栏按钮的悬停 / 点击音（44 段 D 普查补行）：回放 = 官方 `ReplayDownloadButton` 里的 `DownloadButton`（`GrayButton` ← `OsuAnimatedButton`，`Button` 样本集，
       `ReplayDownloadButton.cs:59`、`DownloadButton.cs:16`、`OsuAnimatedButton.cs:51`），重试 = `RetryButton : OsuAnimatedButton`（`RetryButton.cs:13`，同一样本集），
       返回 = 旧式 `BackButton` 里的 `TwoLayerButton : OsuClickableContainer`（缺省样本集，`BackButton.cs:25`、`TwoLayerButton.cs:75`）；悬停加点击（`OsuClickableContainer.cs:31`）。
       回放不可用时按禁用态：悬停不播、点击播禁用样本。 -->
  <footer class="bottom-bar" data-testid="results-bottom-bar">
    <!-- 121（C-08）：按钮照官方 `OsuAnimatedButton` 的结构：圆角 10 的内容层（底色、加色悬停层、文字）随按下缩放，反馈见 `results/osuAnimatedButton.ts`。
         静息底色：回放不可用时 `GrayButton` 的 Gray4 乘 Gray9（`OsuAnimatedButton.cs:96`）；返回在官方是全局页脚的返回钮（另一种元素），这里用 Gray4。
         17q（Refs #17，方案 1.7）有意偏离 V1：官方 V1 回放（本地可用时，`DownloadButton.cs:68-70`）与重试（`RetryButton.cs:44`）都是 Green，两个绿钮并排分不出；
         这里照 V2 页脚 `ArgonResultsFooter.cs:103`、`:112`（回放 Lime、再来一次 Blue）分开配色，色值本仓自选（`--results-button-replay` / `--results-button-retry`）；
         各配一个自绘图标（V1 重试钮有图标 `RetryButton.cs:38`；V2 页脚两个钮都有图标 `:99-112`）：播放三角、循环箭头，纯 ASCII 的内联 SVG，颜色跟随文字。 -->
    <button
      type="button"
      class="bottom-button bb-replay"
      data-testid="results-replay"
      disabled={!canWatchReplay}
      title={canWatchReplay ? t(ResultsStrings.replayTitle) : t(ResultsStrings.replayUnavailableTitle)}
      use:hoverClickSounds={{ set: 'button', enabled: canWatchReplay, tag: 'results-replay' }}
      use:osuAnimatedButton
      onclick={() => onWatchReplay?.()}><span class="bb-face"><span class="bb-hover" aria-hidden="true"></span><svg class="bb-icon" data-testid="results-replay-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 2.5 13 8 4.5 13.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg><span class="bb-label">{t(ResultsStrings.replay)}</span></span></button
    >
    <!-- 成绩详情页没有「重试」（官方 `ResultsScreen.cs:211` `player != null && AllowRetry`：没有 player 就不放这个按钮）。 -->
    {#if onRetry !== undefined}
      <button
        type="button"
        class="bottom-button bb-retry"
        data-testid="results-retry"
        title={t(ResultsStrings.retryTitle)}
        use:hoverClickSounds={{ set: 'button', tag: 'results-retry' }}
        use:osuAnimatedButton
        onclick={() => onRetry()}><span class="bb-face"><span class="bb-hover" aria-hidden="true"></span><svg class="bb-icon" data-testid="results-retry-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M13 8A5 5 0 1 1 11.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><path d="M13.1 5.7 9.7 5.9 11.9 2.4Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round" /></svg><span class="bb-label">{t(ResultsStrings.retry)}</span></span></button
      >
    {/if}
    <!-- 17q（Refs #17，方案 1.8）有意偏离官方：写着「返回选歌」的按钮点一次就退出，统计开着也一样（统计随页面一起收掉），所以调 `exitNow` 而不是 `requestBack`。
         官方 `ResultsScreen.OnBackButton`（`:427-436`）让所有「返回」先收统计，但官方屏幕上没有这样一个写着字的按钮，只有返回键；Esc、侧键、返回手势仍走 `requestBack`，先收统计。
         想只收统计的人用统计面板右上角的「收起」按钮，或点成绩卡。 -->
    <button type="button" class="bottom-button" data-testid="results-back" use:hoverClickSounds={{ tag: 'results-back' }} use:osuAnimatedButton onclick={exitNow}
      ><span class="bb-face"><span class="bb-hover" aria-hidden="true"></span><span class="bb-label">{t(ResultsStrings.back)}</span></span></button
    >
  </footer>
</main>

{#if $holdOverlayAlpha > 0}
  <!-- 16d：按住 `quickRetry` 的全屏黑层（官方 `HoldToConfirmOverlay`）。固定定位盖满视口，不随结算页滚动。 -->
  <div class="hold-layer"><HotkeyHoldOverlay alpha={$holdOverlayAlpha} zIndex={100} /></div>
{/if}

<style>
  .hold-layer {
    position: fixed;
    inset: 0;
    z-index: 30; /* 在结算页之上、设置抽屉（40）/ 工具栏（50）之下 */
    pointer-events: none;
  }

  /* 版式（46e，照官方 `ResultsScreen.cs`）：
   *  - `main` 全宽、占满视口高，纵向两行：上行是可滚动的内容，下行是底栏。底栏是 grid 的固定行（官方 `:150-153`、`:177` 的 AutoSize 行），
   *    所以永远在视口底部，不随内容滚走。
   *  - 成绩卡宽 360 = 官方 `ScorePanel.EXPANDED_WIDTH`（`ScorePanel.cs:41`），卡居中（官方 `ScorePanelList` 的 `Anchor.Centre`，`:85-88`）。
   *  - 统计面板（303 起照官方 `StatisticsPanel`）默认隐藏，展开时卡移到左侧 20 = `SIDE_PADDING`（`StatisticsPanel.cs:35`，`latest-20261126`；旧钉点是 30），面板的内容从 400 起、右留 20；
   *    面板不再封顶：删去了票 43 留下的 `max-width: 640px`（票 46e 第一阶段审查 Q2 裁定：官方结算页没有屏幕级宽度封顶）。
   *  ⚠️ `#app` 是 `display: grid; place-items: center`（`src/app.css`）：`main` 的 `width: 100%` 与 `height: 100vh` 是让它真的占满视口的
   *  必要声明（同 `SongSelect.svelte` 的 D54 同一处根因、同一处修法）。
   *
   * 尺寸单位（46c）：结算页在屏幕栈里（屏幕层），进入时工具栏显示（`OsuScreen.HideOverlaysOnEnter` 缺省为假），一个官方单位是全局 `--u`。
   * 本页与它的两个子组件（`AccuracyCircle`、`StatisticDisplay`）里的长度一律 `calc(var(--u) * 单位数)`：有官方常量的写出处；
   * 没有官方常量的（本仓的间距、描边等）照原来的 px 数当单位数，字号取字阶刻度的数（Body 16、Caption1 14 等），与官方元素同比。
   * 统计图的高（直方图 150、热力图 191）是官方 `latest-20261126` 的值（323、10a2；旧钉点是 250）。官方没有屏幕级宽度封顶，不另加（46c 裁定 4）。1 px 的描边与发丝线、入场动画的位移不进缩放。
   * `font-size` 设在 `main` 上（字阶 Body 16），继承字号的文字（底栏按钮等）随之缩放。 */
  /* 99：谱面背景。绝对定位铺满、不占网格格子、不接收指针；`z-index: -1` 落在结算内容之下（`<main>` 不建层叠上下文，见 `SongSelect.svelte` 的 `.ss-background`）。 */
  /* 139：只给 Svelte 的退场计时用，不占格子、没有内容（见脚本里 `resultsExit` 的注释）。 */
  .rs-exit-marker {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .rs-background {
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
  }

  main {
    --results-content-width: calc(var(--u) * 360);
    font-size: calc(var(--u) * 16);
    box-sizing: border-box;
    width: 100%;
    height: 100vh;
    /* 工具栏（固定，高 `--toolbar-height`）盖在视口顶上：内容从它下面起。写法同 `SongSelect.svelte` 的 `main`、`App.svelte` 的 `.settings-overlay`。
     * `box-sizing: border-box` 让这份让位不把 `height: 100vh` 撑出视口。 */
    padding-top: var(--toolbar-height, 2.5rem);
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    text-align: center;
  }

  /* 上下留白收紧（DEBTS D253 的视觉第 2 轮）：1280×720 下判定明细要在底栏之上，不用滚动；这是这一屏最要扫读的一块。
   * 第 6 轮：`main` 为工具栏让出 40px。这里顶内边距 1.5rem → 0.75rem（歌名与工具栏之间留 12px），`.card-info`、`.rank-wrap`、`.stats` 的底外边距各收 8–12px，
   * 合计 −40px，与让出的 40px 抵消：判定明细的位置与第 5 轮相同。 */
  /* 46g：评级光晕的模糊半径，由 AccuracyCircle 的 .rank-glow 读取（自定义属性沿 DOM 继承）。 */
  main {
    --rank-glow: calc(var(--u) * 3);
  }

  /* 两侧 20 = 官方 `StatisticsPanel.SIDE_PADDING`（`StatisticsPanel.cs:35`，`latest-20261126`；10a2 起，旧钉点是 30）；上 12、下 32 是本仓值。
   * 展开统计时成绩卡贴这条左内距（官方 `ResultsScreen.cs:455` 的 `MoveToX(StatisticsPanel.SIDE_PADDING)`），所以卡的停靠位置随它变成 20u。 */
  .results-scroll {
    position: relative;
    min-height: 0;
    overflow-y: auto;
    padding: calc(var(--u) * 12) calc(var(--u) * 20) calc(var(--u) * 32);
  }

  /* 46g（D288）：官方 `OsuScrollbar`（`OsuScrollContainer.cs:88-127`）：宽 10（`:32` SCROLL_BAR_WIDTH）、两侧各留 3 的 margin（`:23-31`）、圆角 5（`:103`）、
   * 最短 30（`:96`，SCROLL_BAR_WIDTH * 3）；平时 Gray8、悬停 GrayF、拖动时高亮。颜色取本仓令牌。
   * 16 px 轨道 = 10 + 2×3；3 px 透明边框 + content-box 裁剪，得到 10 px 宽的可见滑块。 */
  /* 10a2：统计面板不再有自己的滚动容器（官方 `StatisticsPanel.cs:147-151`，commit 49ebb6e 去掉了 `OsuScrollContainer`），项目超出时随结算页的滚动区滚。 */
  .results-scroll::-webkit-scrollbar {
    width: calc(var(--u) * 16);
  }

  .results-scroll::-webkit-scrollbar-track {
    background: transparent;
  }

  .results-scroll::-webkit-scrollbar-thumb {
    min-height: calc(var(--u) * 30);
    border: calc(var(--u) * 3) solid transparent;
    border-radius: 999px;
    background: var(--gray-400) content-box;
    background-clip: content-box;
  }

  .results-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--gray-50) content-box;
    background-clip: content-box;
  }

  .results-scroll::-webkit-scrollbar-thumb:active {
    background: var(--hud-accent) content-box;
    background-clip: content-box;
  }

  /* 303：成绩卡在滚动区里居中（原位）。展开统计时贴到滚动区的左内距（20u，官方 `SIDE_PADDING`），盖在统计面板之上。
   * 49：两个位置都由布局决定（`margin-left: 0` 把居中的 auto 外边距让给右边），位移动画只负责从切换前的位置滑过来（`moveCard`）。 */
  .card {
    position: relative;
    z-index: 1;
    width: var(--results-content-width);
    margin: 0 auto calc(var(--u) * 32);
    cursor: pointer;
  }

  /* `aria-expanded` 由脚本命令式地改（模板里只有静态的 "false"），Svelte 会把写在模板之外才出现的属性值判成永不匹配而剪掉规则，所以属性部分用 :global。 */
  .card:global([aria-expanded='true']) {
    margin-left: 0;
  }

  .card:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: calc(var(--u) * 4);
  }

  /* 303：统计面板（官方 `StatisticsPanel`）盖住滚动区（它是包含块）。10a2：内距左 400 = `EXPANDED_WIDTH + SIDE_PADDING × 2`（360 + 40）、右 20，
   * 上下没有（官方 `StatisticsPanel.cs:69-74`，`latest-20261126`，commit 49ebb6e 删掉了原先的上 53、下 15）；没有自己的滚动容器（见上）。
   * 默认隐藏（`visibility`、`opacity`），开合时脚本用 Web Animations 改它们；隐藏时 `inert`，焦点与读屏都碰不到。 */
  .statistics-panel {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    padding: 0 calc(var(--u) * 20) 0 calc(var(--u) * 400);
    text-align: left;
    visibility: hidden;
    opacity: 0;
  }

  /* 17q（方案 1.8）：统计面板右上角的「收起」钮（官方没有，本仓补的入口）。绝对定位在面板右上（面板是包含块，右内距 20u 之内、顶边 10u），
   * 半透明白底的小胶囊（统计开着时背景被压暗，黑底看不出是个按钮），不占流内空间、不挤项目流。`z-index: 1`：压在项目卡之上（项目卡窄屏时会长到顶边）。 */
  .stats-collapse {
    position: absolute;
    top: calc(var(--u) * 10);
    right: calc(var(--u) * 20);
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 6);
    padding: calc(var(--u) * 5) calc(var(--u) * 12);
    border: 0;
    border-radius: 999px;
    background: rgb(255 255 255 / 0.14);
    color: var(--text-primary);
    font-size: calc(var(--u) * 14);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    cursor: pointer;
  }

  .stats-collapse:hover {
    background: rgb(255 255 255 / 0.24);
  }

  .stats-collapse:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 项目流：官方 `FillFlowContainer`，`Direction = Full`、没有 `Spacing`、`Anchor.Centre`（`StatisticsPanel.cs:145-151`）：项目按行排，满一行换下一行，
   * 项目自己 `Anchor = TopCentre`，所以不满一行时居中、行内顶对齐；整个流在面板里竖向居中（`margin-block: auto`：放得下就居中，放不下从顶部起、不把顶裁掉）。
   * 项目间距只有每项自己的 5 内距（见 `StatisticItem.svelte`）。 */
  .stat-items {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: center;
    margin-block: auto;
  }

  /* 背景压暗（官方背景的 `FadeColour`）：黑色遮罩，透明度由脚本的 Web Animations 改。 */
  .rs-dim {
    position: absolute;
    inset: 0;
    background: #000;
    opacity: 0;
  }

  /* 底栏自己淡入（官方 `ResultsScreen.cs:403` 的 `bottomPanel.FadeTo(1, 250)`，缓动缺省 None = 线性）。#17 PR-1 去掉了原先整页（含成绩卡）一起淡入 + 缩放 + 上移的 600 ms 入场动画：
   * 官方没有整页淡入，成绩卡从 40×40 长到全尺寸、内容分层出现（`ScorePanel.cs:137`、`:277-289`，那是下一个 PR 的版式工作）；这里的卡与内容从第一帧起就在场。
   * 只动 `opacity`。 */
  @keyframes results-footer-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  /* 页面标题「结算」视觉上不显示：官方结算页没有这个标题，它只是本仓自加的。读屏的页面结构（唯一的 `h1`）要留着它。
   * 写法与 `SongSelect.svelte` 的 `.ss-visually-hidden` 逐条相同（同一约定两份写法保持一致）：移出文档流，不占版面。 */
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* 谱面信息（官方 `ExpandedPanelMiddleContent` 的标题 20 / 艺术家 14（`:290`、`:298`）/ 难度名 16（`:171`）/ 谱师 12（`:174`））。
   * 46g 修复轮 C（裁定 5）：各块之间没有额外间距，照官方的 `FillFlowContainer`（无 Spacing）；标题、艺术家之下的 40 是圈的上边距，写在 `AccuracyCircle.svelte`。 */
  .card-info {
    margin: 0;
  }

  .info-title {
    margin: 0;
    font-size: calc(var(--u) * 20);
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .info-artist {
    margin: 0;
    font-size: calc(var(--u) * 14);
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .info-version {
    margin: 0;
    font-size: calc(var(--u) * 16);
  }

  .info-creator {
    margin: 0;
    font-size: calc(var(--u) * 12);
  }

  /* 星数与 mods 一行：官方水平流的间距 5（`ExpandedPanelMiddleContent.cs:133`）；字号是本仓值，取字阶 Caption1（14）。 */
  .info-line {
    display: flex;
    justify-content: center;
    gap: calc(var(--u) * 5);
    margin: 0;
    font-size: calc(var(--u) * 14);
  }

  .info-stars {
    font-weight: 700;
  }

  /* 46f：星号是 `Icon`（star），跟随所在行的字色；与数字等高（视觉循环第一轮：0.85em 时比数字矮），与数字之间留一个字距。 */
  .info-stars-icon {
    display: inline-block;
    font-size: 1em;
    margin-right: 0.3em;
  }

  .info-mods {
    color: var(--text-secondary);
  }

  /* 总分（官方 `TotalScoreCounter.cs:60-68`：Torus 60、Light、等宽数字（`FixedWidthText`）、字距 −5、千分位）。
   * 字族与字重用本仓令牌。位于圈下面，底外边距 5（官方 `ExpandedPanelMiddleContent.cs:121-124`）。 */
  .total-score {
    margin: 0 0 calc(var(--u) * 5);
    font-family: var(--font-family-base);
    font-size: calc(var(--u) * 60);
    font-weight: var(--font-weight-light);
    line-height: 1;
    letter-spacing: 0; /* 121（C-02）：官方的字距 −5 只落在数字格上，见下面 `.fw-cell` */
    text-align: center;
  }

  /* 121（C-02）：数字格照官方的比例重建。官方 `fixedWidth` 的格是参考字形 `m` 的纹理宽（`TextBuilder.cs:333`），Torus 的 `m` 墨迹 0.57em 约是数字前进宽 0.53em 的 1.08 倍
   * （见 `shell/fixedWidth.ts` 头注释），字距 −5 从这个格里扣（`TotalScoreCounter.cs:68`）。本仓的格是 `0` 的前进宽（1ch），以前直接在整段上写 `letter-spacing: −5`，
   * 格比数字墨迹还窄（Poppins Light 的 `4` 墨迹 0.554em、格 0.533em），逗号（排除表里、自然宽，`SpriteText.cs:34`）也被扣成 0.090em、比它 0.152em 的墨迹还窄，于是字形互相压住。
   * 现在：格 = 1.08ch，再扣 −5（写成两侧各 0.04ch − 2.5 单位的外边距，字形在格内居中不动）；逗号不扣字距、保持自然宽。
   * 偏离：官方的字距也作用在逗号上；Poppins 的逗号与数字比 Torus 胖，照扣会压住（findings C-02），所以只扣数字格。 */
  .total-score :global(.fw-cell) {
    margin-inline: calc(0.04ch + var(--u) * -2.5);
  }

  /* 统计项在谱面信息下面 20（官方外层 `FillFlowContainer` 的 `Spacing = 20`，`ExpandedPanelMiddleContent.cs:93`）。
   * 46h：统计网格（官方 `ExpandedPanelMiddleContent.cs:192-229`）是竖排的三行，行距 5（`:197`）。每一项的样式在 `results/StatisticDisplay.svelte`。 */
  .stat-grid {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 5);
    margin: calc(var(--u) * 20) auto calc(var(--u) * 8);
  }

  .stat-row {
    display: flex;
    width: 100%;
  }

  .stat-breakdown {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 5);
  }

  /* 游玩日期（官方 `PlayedOnText.cs:27-29`：底部居中、10、SemiBold）。位于统计网格之下。 */
  .played-on {
    margin: calc(var(--u) * 8) 0 0;
    font-size: calc(var(--u) * 10);
    font-weight: var(--font-weight-semibold);
    color: var(--text-secondary);
  }

  /* 323：官方 Timing Distribution 的直方图高。10a2：`Height = 150`（`OsuRuleset.cs:370`、`TaikoRuleset.cs:297`、`ManiaRuleset.cs:439`，`latest-20261126`，commit 49ebb6e；
   * 旧钉点 `OsuRuleset.cs:344` 等是 250）。这 150 里含底部一行 13 的轴标签（`HitEventTimingDistributionGraph.cs:154`，`Height = StatisticItem.FONT_SIZE`，
   * `StatisticItem.cs:18`），所以柱子区是 137；左右各 5 的内边距（`:134`）。 */
  .histogram {
    display: flex;
    flex-direction: column;
    height: calc(var(--u) * 150);
    padding: 0 calc(var(--u) * 5);
  }

  /* 51 根柱子等分整行，没有间隙（官方 `GridContainer` 的 `Content = new[] { barDrawables }`，`:142-145`，不设 `ColumnDimensions` 与间距）。 */
  .histogram-bars {
    display: flex;
    flex: 1;
    min-height: 0;
    align-items: flex-end;
  }

  /* 轴：每个标签以自己的正中为锚点，落在轴宽的 (0.5 ± 位置 / 2) 处（`:186-201`）；13 号半粗（`:160`），alpha 由脚本给。 */
  .histogram-axis {
    position: relative;
    flex: none;
    height: calc(var(--u) * 13);
    font-size: calc(var(--u) * 13);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    white-space: nowrap;
  }

  .histogram-axis-label {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
  }

  /* b94ee4d（ppy/osu PR 39073）：正中的「0」是粉色（`Color4.Pink`）、下移 2（`HitEventTimingDistributionGraph.cs:174-175`）。 */
  .histogram-axis-zero {
    top: calc(50% + var(--u) * 2);
    color: pink;
  }

  /* 46g（D286、D295）：每根柱子是一列（图高），里面按判定结果分段堆叠（官方 `Bar`，`HitEventTimingDistributionGraph.cs:206-335`）。
     段是圆角的 `Circle`（`:245-251`）；高与上移量、颜色由脚本里的 histogramSegments 给出。 */
  .histogram-bar {
    position: relative;
    flex: 1;
    height: 100%;
  }

  .histogram-seg {
    position: absolute;
    left: 0;
    right: 0;
    border-radius: 999px;
  }

  /* b94ee4d：正中那根柱子上下各一个粉色的小圆头（`Circle`，`Color4.Pink`、高 4、宽 = 柱宽、`Depth = float.MinValue` 即压在最上面，`:275-298`）：
   * 上一个在柱列顶之上（底边在顶上 1，`:285`），下一个从柱列底往下 4（压进轴行，所以「0」下移 2）。这就是「明显的中线」：柱子被白色填满时也看得出零点在哪。
   * 官方同时去掉了柱子的 `Masking`（b94ee4d 的 diff），这里的柱子本来就不裁。 */
  .histogram-bar-centre::before,
  .histogram-bar-centre::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    z-index: 1;
    height: calc(var(--u) * 4);
    border-radius: 999px;
    background: pink;
    pointer-events: none;
  }

  .histogram-bar-centre::before {
    bottom: calc(100% + var(--u) * 1);
  }

  .histogram-bar-centre::after {
    top: 100%;
  }

  /* 46e：UR 与平均偏差各自有全称标题（官方 `RankingStatisticsStrings.UnstableRateTitle` / `AverageHitErrorTitle`，`:15`、`:20`，本仓走 `msg()` 本地化），
   * 缩写与中文释义是本仓的补充，可见（触屏与键盘用户没有悬停）：缩写在标题旁，释义在这一行下面。读数本身只在 `timing-value` 里，它的 `data-testid` 不含标题文字。
   * 10a2：官方 `SimpleStatisticTable(1, …)`（`OsuRuleset.cs:372-377`）：单列，两行上下排，直方图下面间隔 15（`:364`）；每行 `SimpleStatisticItem`：
   * 名字在左（13）、读数在右（13、粗体），行高自动（`SimpleStatisticItem.cs:56-67`）。释义行是 12、次要色，占的是名字行之下的额外高度，所以热力图（官方 191，按两行 13 算）比判定分布卡矮一截。 */
  .timing-numbers {
    margin-top: calc(var(--u) * 15);
  }

  .timing-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    column-gap: calc(var(--u) * 12);
    font-size: calc(var(--u) * 13);
    line-height: 1.25;
  }

  .timing-item + .timing-item {
    margin-top: calc(var(--u) * 6);
  }

  .timing-title {
    text-align: left;
  }

  .timing-abbr {
    margin-left: calc(var(--u) * 6);
    font-size: calc(var(--u) * 12);
    color: var(--text-secondary);
  }

  .timing-value {
    justify-self: end;
    font-weight: 700;
    text-align: right;
  }

  .timing-gloss {
    grid-column: 1 / -1;
    font-size: calc(var(--u) * 12);
    color: var(--text-secondary);
  }

  .heatmap {
    /* 323：官方 osu 的热力图是 `AccuracyHeatmap`。10a2：`Height = 150 + 15 + StatisticItem.FONT_SIZE × 2` = 191（`OsuRuleset.cs:382`，`latest-20261126`，commit 49ebb6e；
     * 旧钉点 `OsuRuleset.cs:349` 是 250），图内是 `FillMode.Fit` 的正方形（`AccuracyHeatmap.cs:70`）：边长 = min(内容宽, 191u)。
     * 热力图所在容器的宽度至少 258u（视口宽 ≥ 1024u：面板宽 1024 − 400 − 20 = 604，半宽卡 302，再减去 `StatisticItem` 的内距 5×2、内层内距 2×2 与内容内距 15×2；
     * 最坏情况再减去 16u 的滚动条），所以边长恒为 191u；`max-width` 加 `aspect-ratio: 1` 给出同一个边长。官方没有外框：看得见的边是底盘的白描边内圆。
     * ⚠️ 官方 `ResultsScreen.cs:201`/`:213` 的 `Width = 300` 是按钮宽，不是这里的出处（见 `.bottom-button`）。 */
    position: relative;
    aspect-ratio: 1;
    max-width: calc(var(--u) * 191);
    margin: 0 auto;
  }

  /* 底盘铺满正方形；Overshoot / Undershoot 的文字会伸出正方形（官方也不裁，`:65-171` 的容器没有 `Masking`），所以不裁。 */
  .heatmap-base {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  /* 点阵在底盘上面（官方 `bufferedGrid` 排在底盘容器后面，`:172-180`）。 */
  .heatmap-grid {
    position: absolute;
    inset: 0;
    display: grid;
  }

  .heatmap-cell {
    aspect-ratio: 1;
  }

  /* 命中点：官方是一个铺满格子的 `Circle`（`:348`）。46a：两色进令牌（`app.css` 的「统计图色」段）。红绿色盲看不出原值的对比，换成蓝—橙这条轴（WCAG 1.4.1）。 */
  .heatmap-cell-hit-zone {
    border-radius: 50%;
    background: var(--heatmap-hit);
  }

  /* 脱靶点：×，固定 alpha 0.8（官方 `MissPoint.Update`，`:331-335`），颜色是脱靶令牌。 */
  .heatmap-miss-mark {
    display: block;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: var(--heatmap-miss);
    stroke-width: 2;
    stroke-linecap: round;
    opacity: 0.8;
  }

  .empty-note {
    margin: 0;
    color: var(--text-secondary);
    font-size: calc(var(--u) * 14);
  }

  /* 底栏（官方 `ResultsScreen.cs:148-166`）：高 50 = `TwoLayerButton.SIZE_EXTENDED.Y`（`TwoLayerButton.cs:38`），底色 `#333`（`:160`），
   * 按钮组居中（`:162-169`，间距 5）；回放与重试各 300 宽（`:201`、`:213`）。按钮高 40、内边距、圆角是本仓值（官方按钮高没有出处）。 */
  .bottom-bar {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: calc(var(--u) * 5);
    height: calc(var(--u) * 50);
    background: #333;
    animation: results-footer-in 250ms linear backwards; /* 淡入 250 ms，见上面 `@keyframes results-footer-in` */
  }

  /* 121（C-08）：按钮本身只是命中区（透明、无边框）；看得见的是 `.bb-face`（官方 `OsuAnimatedButton.content`：圆角 10、黑 0.04 半径 5 的阴影，`:56-66`）。 */
  .bottom-button {
    flex: 0 1 calc(var(--u) * 300);
    min-width: 0;
    height: calc(var(--u) * 40);
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    /* 字号随 u（46c 视觉第 1 轮：原先没写，按钮落在 UA 的 13.33 px 不缩放，2560 宽下字比按钮小一半）。本仓是文字钮（官方是图标钮），取字阶 Caption1（14）的单位数，与工具栏的文字钮一致。 */
    font-size: calc(var(--u) * 14);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  /* 松开：1000 ms OutElastic 回到 1（`OsuAnimatedButton.cs:133`）；`linear()` 是官方公式按 40 段取样（`design/officialEasing.ts` 的 `outElastic`）。 */
  .bb-face {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 0 calc(var(--u) * 16);
    box-sizing: border-box;
    overflow: hidden;
    border-radius: calc(var(--u) * 10);
    box-shadow: 0 0 calc(var(--u) * 5) rgba(0, 0, 0, 0.04);
    background: #444; /* `OsuColour.Gray4`（`GrayButton.cs:33`）：白字 9.74:1 */
    color: #fff;
    transition: transform 1000ms linear(0, 0.2718, 0.6464, 1, 1.25, 1.3641, 1.3535, 1.2574, 1.1249, 0.9999, 0.9115, 0.8711, 0.8749, 0.9088, 0.9556, 0.9998, 1.0311, 1.0453, 1.044, 1.032, 1.0154, 0.9997, 0.9887, 0.9836, 0.9841, 0.9883, 0.9942, 0.9997, 1.0036, 1.0053, 1.0052, 1.0036, 1.0016, 0.9996, 0.9982, 0.9976, 0.9976, 0.9981, 0.9988, 0.9995, 1);
  }

  /* 17q（方案 1.7）：回放 Lime、重试 Blue（`ArgonResultsFooter.cs:103`、`:112`，V1 两个都是 Green）；色值是令牌（`app.css`），白字都 >= 4.5:1（14 号小字，WCAG 1.4.3）。
   * 此前两个钮共用压暗的 Green（`--dialog-button-continue` 乘 80%），分不出谁是谁。不可用态见下面 `:disabled`，回到 Gray4。 */
  .bb-replay .bb-face {
    background: var(--results-button-replay);
  }

  .bb-retry .bb-face {
    background: var(--results-button-retry);
  }

  /* 图标：自绘、与文字同色（`currentColor`），高 = 字号。官方 V1 `RetryButton` 的图标 13 单位（`:38`）；这里取 16，比 14 号文字略高，视觉上与文字等重。 */
  .bb-icon {
    position: relative;
    flex: none;
    width: calc(var(--u) * 16);
    height: calc(var(--u) * 16);
    margin-right: calc(var(--u) * 8);
  }

  /* 按下：2000 ms OutQuint 缩到 0.75（`OsuAnimatedButton.cs:125`）。只认鼠标主键（`pressed` 类由 `osuAnimatedButton.ts` 切）。 */
  .bottom-button:global(.pressed) .bb-face {
    transform: scale(0.75);
    transition: transform 2000ms linear(0, 0.2262, 0.4095, 0.5563, 0.6723, 0.7627, 0.8319, 0.884, 0.9222, 0.9497, 0.9688, 0.9815, 0.9898, 0.9947, 0.9976, 0.999, 0.9997, 0.9999, 1, 1, 1);
  }

  /* 悬停层：白 0.1、加色混合（官方 `Blending = Additive`），500 ms OutQuint 淡入淡出（`:101-111`）。点击闪色由脚本的 Web Animations 叠在它上面。 */
  .bb-hover {
    position: absolute;
    inset: 0;
    background: rgb(255 255 255 / 0.1);
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
    transition: opacity 500ms linear(0, 0.2262, 0.4095, 0.5563, 0.6723, 0.7627, 0.8319, 0.884, 0.9222, 0.9497, 0.9688, 0.9815, 0.9898, 0.9947, 0.9976, 0.999, 0.9997, 0.9999, 1, 1, 1);
  }

  .bottom-button:hover .bb-hover {
    opacity: 1;
  }

  .bb-label {
    position: relative;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 不可用：内容乘 `Gray9`（`OsuAnimatedButton.cs:96`，0x99 / 0xff = 0.6），底色回到 Gray4（`DownloadButton` 不是本地可用时不是绿色）。 */
  .bottom-button:disabled {
    cursor: default;
  }

  .bottom-button:disabled .bb-face {
    background: #444;
    filter: brightness(0.6);
  }

  /* 焦点环画在看得见的内容层上（按钮本身是透明的命中区）。颜色与粗细同全局 `:focus-visible`（app.css）。 */
  .bottom-button:focus-visible {
    outline: none;
  }

  .bottom-button:focus-visible .bb-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
