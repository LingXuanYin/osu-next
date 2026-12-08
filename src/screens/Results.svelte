<script lang="ts">
  // 结算页：左半屏是分数与判定（谱面楔、评级牌、总分、准确率、个人最佳增量条，下面一块「判定」面板放完整的分模式判定计数与其余判定的小条），
  // 右半屏是本地成绩与分析（右上本地成绩卡，下面一块「命中分析」面板放命中时序刻度条、命中位置热力图 / catch 的接盘位置分布、最大连击与全曲连击条），底栏常驻（回放、重试、返回）。
  // 票 31 起；46e 照官方结构重排。
  //
  // **#17 PR-2：画面换成官方 V2（`osu.Game/Screens/RankingV2/`，`latest-20261126`）的 Argon 版式**：评级盘与统计格的出处逐块写在下面的标记与样式旁。
  // **所有者 2026-12-03 的反馈**：干掉「更多统计」二级菜单（抽屉），统计一屏放完；下半屏切成互不相连的左右两块面板（中间留一条竖缝，封面从缝里透出来），不合并成一条底栏。
  // 抽屉里的命中时间分布直方图不再出现：刻度条已经给出中心、离散度与 300 窗，UR 与平均偏差只留刻度条上的一份；热力图取代了数据带右栏那个重复的小散点圈。
  // 下面「官方结构」一段里关于统计面板的部分（点卡片切换、卡移到左侧）已不再成立，判定明细与详情页的数据口径仍然是。
  //
  // 官方结构（`osu.Game/Screens/Ranking/ResultsScreen.cs`，参照树 `pinned-b11b274d`）：
  //   - 成绩面板写谱面标题、艺术家、谱师、难度名、星级、mods（`Expanded/ExpandedPanelMiddleContent.cs:136-297`）；
  //   - 判定明细照 `ScoreInfo.GetStatisticsForDisplay`（`resultsBreakdown.ts`）；
  //   - 底栏常驻：回放与重试（`ResultsScreen.cs:148-166`、`:198`、`:213`），进场淡入（`:405`）；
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
  // 本页的逐帧循环有三个：这个组件自己的 `$clock`（下面 `$effect.pre` 的 rAF，数字、入场读它）、背景过渡的 `stepBackground`、
  // `AccuracyCircle` 里画环与触发声音的那一个（原先第四个是写节拍的 `attachBeatSync`，随评级牌顶边高光一起拿掉了）。
  // `$clock` 与 `AccuracyCircle` 的起点各自取 `resultsNow()`（同一个可注入时钟），所以测试注入时钟时两边同步。
  //
  // **数据契约**：`ModeRulesetScoreState` 目前带判定分布、满数分布、命中事件（`src/modes/types.ts`）；谱面信息、mods、星级、
  // 回放与重试入口由 `App.svelte` 原样传进来（它是路由方，见其头注释）。缺省时对应区块不渲染。
  //
  // 注意：这里不能用 `$state(null)`——本文件的 props 里已经有一个叫 `state` 的变量（`ResultsScoreState`），Svelte 5 编译器一旦在同一个
  // `<script>` 里同时看到局部变量 `state` 与任何 `$state(...)` 调用，会把后者误判成对名为 state 的 store 做自动订阅（`store_rune_conflict`）。
  // `rootEl` 只在 `onMount` 里通过 `bind:this` 赋值一次、只读一次，不需要经过 `$state` 也能正常工作。
  import { onDestroy, onMount, untrack } from 'svelte'
  import { phoneLayout, touchTargets } from '../shell/phoneLayout.ts'
  import type { TransitionConfig } from 'svelte/transition'
  import { get, readable, writable } from 'svelte/store'
  import type { ResultsBeatmapInfo, ResultsScoreState } from './resultsTypes.ts'
  import { currentLanguage, metadataText, prefer24HourTime, t } from '../i18n/index.ts'
  import { htmlLangOf } from '../i18n/languages.ts'
  import { ResultsStrings } from '../i18n/strings/results.ts'
  import { computeRankDisplay } from './resultsRank.ts'
  import { ScoreRank, adjustRankForSilverMods } from '../scoring/rank.ts'
  import { HitResult } from '../scoring/hitResult.ts'
  import RankReveal from './results/RankReveal.svelte'
  import { hasAutoplayMod } from '../mods/automationMods.ts'
  import ScoreCarousel from './results/ScoreCarousel.svelte'
  import DeviationGauge from './results/DeviationGauge.svelte'
  import ComboStrip from './results/ComboStrip.svelte'
  import PersonalBestBar from './results/PersonalBestBar.svelte'
  import JudgementCell from './results/JudgementCell.svelte'
  import MicroStat from './results/MicroStat.svelte'
  import { deviationGauge } from './results/deviationGauge.ts'
  import { comboTimeline, type MapTimeline } from './results/comboTimeline.ts'
  import { personalBestBar } from './results/personalBestBar.ts'
  import { plateTokenOf } from './results/rankPlate.ts'
  import CatchPositionChart from './results/CatchPositionChart.svelte'
  import HitHeatmap from './results/HitHeatmap.svelte'
  import { panelBlocks, rightPanelLayout } from './results/panelBlocks.ts'
  import { barGrowthAt } from './results/barGrowth.ts'
  import { buildScoreContext, rankLadder, type ScoreContext } from './results/resultsContext.ts'
  import { catchPositionBins, catchPositionSummary } from './results/catchPosition.ts'
  import { listAllScores } from '../scores/scoreStore.ts'
  import PlayModeIcon from '../arcade/shell/PlayModeIcon.svelte'
  // #160: arcade runs (`mode` is then an arcade id): arcade score store, mode-defined judgement rows, the mode's fixed keys.
  import { isArcadeMode, modRulesetOf, type PlayModeId } from '../modes/playMode.ts'
  import { scoreStoreFor } from '../arcade/scores/arcadeScoreStore.ts'
  import { arcadeConsumesKey, arcadeResultKinds } from '../arcade/shell/gameplayArcade.ts'
  import { DEFAULT_NEVER_FIXED_WIDTH } from '../shell/fixedWidth.ts'
  import ScreenBackButton from '../shell/ScreenBackButton.svelte'
  import { songSelectCssVars, songSelectMetrics } from './songSelectLayout.ts'
  import { starColour, starTextBand, starTextCss } from './songSelectStarColour.ts'
  import { cellEntryAt, panelEntryAt, type EntryState } from './results/resultsEntry.ts'
  import BackgroundImageLayer, { type BackgroundImage } from './background/BackgroundImageLayer.svelte'
  import { selectBackgroundVisual } from './background/backgroundVisuals.ts'
  import { consumeResultsBackgroundHandoff, resultsBackgroundAt, resultsBackgroundDone, type ResultsBackgroundState } from './background/resultsBackground.ts'
  import { arcadeStatisticsForDisplay, judgementSlug, statisticColourVar, statisticsForDisplay } from './resultsBreakdown.ts'
  import { localisedStatisticLabel } from './results/statisticNames.ts'
  import { comboMaxCount, isAccuracyPerfect, isComboPerfect, maxCountLabel, perfectMarkOpacityAt, playedOnLabel, splitStatisticRows } from './results/statisticGrid.ts'
  import { scoreOpacityAt, statOpacityAt, TIMELINE_END } from './resultsAccuracyTimeline.ts'
  import { resultsEntryCues } from './results/resultsSounds.ts'
  import { STAT_SLOTS_BEFORE_BREAKDOWN, accuracyRoll, rollingCountAt, rollingEndMs, rollingValueAt, scoreRoll, statCountRoll } from './results/resultsRolling.ts'
  import { resultsNow } from './results/resultsClock.ts'
  import { accuracyCutoffsForMode } from '../scoring/scoreProcessor.ts'
  import { formatAccuracy } from '../scoring/formatUtils.ts'
  import { formatStarRating } from './songSelectStarRating.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import Icon from '../shell/Icon.svelte'
  import { resultsReplayHotkeyFires, saveReplayKeyHit } from './saveReplay.ts'
  import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton } from '../settings/inputEvents.ts'
  import { resultsBackHit } from './results/resultsBack.ts'
  import { gameplayKeyHit, globalShortcutHit, resultsKeyAction } from './results/resultsKeys.ts'
  import { osuAnimatedButton } from './results/osuAnimatedButton.ts'
  import { releasePointerFocus } from '../shell/pointerFocus.ts'
  /** 官方 `this.FadeOut(100)`（`ResultsScreen.cs:421`）。 */
  const RESULTS_EXIT_FADE_MS = 100
  import { pressedKeysOf } from './songSelectKeys.ts'
  import { getSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { screenHotkeysEnabled } from '../shell/overlayGate.ts'
  // 16d：按住 `quickRetry` 快速重开（官方 `ResultsScreen` 的热键重试，`ResultsScreen.cs:195-232`；全屏黑层与音量压低是 `HotkeyRetryOverlay` 的）。
  import { createHoldDriver, type HoldDriver } from './holdHotkeyDriver.ts'
  import { footerAriaShortcut, footerShortcutHint } from './results/footerHints.ts'
  import { nextRoamLabel, nextRoamModsHint, type NextRoamView } from './results/nextRoam.ts'
  import { autoNextKeyEffect, cancelAutoNext, startAutoNext, stepAutoNext, type AutoNextState } from './results/autoNextCountdown.ts'
  import { RoamStrings } from '../i18n/strings/roam.ts'
  import type { RoamSaveState } from './roam/roamStageModel.ts'
  import HotkeyHoldOverlay from './HotkeyHoldOverlay.svelte'
  import { audioManager } from '../audio/AudioManager.ts'
  // 44 段 D：结算页的界面音效——入场的弹出音（E18）与底栏三个按钮的悬停 / 点击音；入场时间线上的声音在 `results/AccuracyCircle.svelte`。
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  // #198 档 2：导入的旧版皮肤在「对齐 stable」时换用旧皮肤的结算页（`results/legacy/`）。
  import LegacyResults from './results/legacy/LegacyResults.svelte'
  import { stableLegacyLayer } from './results/legacy/stableLegacyLayer.ts'
  import { REPLAY_BUTTON_NAMES, RETRY_BUTTON_NAMES, firstSkinTexture, legacyResultsAvailable } from './results/legacy/legacyRankingAssets.ts'
  import { resultsSoundCues } from './results/resultsSounds.ts'
  import type { UiOneShotHandle } from '../audio/ui/uiSoundHub.ts'

  interface Props {
    state: ResultsScoreState
    /** 本局模式——决定判定明细的行（`ScoreInfo.GetStatisticsForDisplay`）与统计区展示哪几项（draft 07 §2.8 表格）。缺省时不渲染模式相关内容。 */
    mode?: PlayModeId
    /** osu! 热力图需要的 CS（换算成物件半径）；非 osu! 模式忽略。 */
    circleSize?: number
    /** 本局是否开启 Hidden 或 Flashlight——评级银色化用（22 号票"核心 mod"落地前恒 false）。 */
    hasHiddenOrFlashlight?: boolean
    /** 谱面信息（标题、艺术家、谱师、难度名）。缺省时不渲染头部信息块。 */
    beatmapInfo?: ResultsBeatmapInfo
    /** 本局的 mods（缩写，如 `'DT'`）。 */
    mods?: readonly string[]
    /** 本局在该模式、该组 mods 下的星级；`null` = 还没有值，显示「—」。 */
    starRating?: number | null
    /** 本局能不能重看：录下了回放（真人游玩），或是重看 / autoplay 进入的（裁定 8）。没有时「回放」不可用。 */
    canWatchReplay?: boolean
    /** #50 D2：从选歌页官方榜点开的 osu! 成绩。本机没有、也取不到它的回放（中转不放回放下载），底栏不放「回放」钮。
     *  官方这里是 `ReplayDownloadButton`，成绩没有回放时显示为不可用（`ReplayDownloadButton.cs`）；本站永远不会有，干脆不放。 */
    onlineScore?: boolean
    /** 底栏「回放」：重看本局的回放（真人局是刚录下的那份，重看局是同一份，autoplay 局是重开一局；由 `App.svelte` 负责）。 */
    onWatchReplay?: () => void
    /** 底栏「重试」：照官方重开同一类局。实况走选歌页的同一条开局路径（并写最近游玩时间）；重看与 autoplay 再看一遍、不写（由 `App.svelte` 负责）。缺省时不可用。 */
    onRetry?: () => void
    /** 16d：按住 `quickRetry` 满激活时长：快速重开这一局 / 这次回放（官方 `allowHotkeyRetry`：由一局游玩或一次回放进入的结算页才响应；成绩详情页不传，不响应）。缺省 = 不响应。 */
    onQuickRetry?: () => void
    /** #87：漫游会话存活时的「下一张漫游谱面」（官方没有，有意偏离官方，见 #87：漫游要一键开下一局）。缺省 = 没有这个按钮。 */
    nextRoam?: NextRoamView
    /** `keepAuto`：倒数（`autoNext`）期间开的下一张，电台自动开着。 */
    onNextRoam?: (opts?: { readonly keepAuto: boolean }) => void
    /** #87 D4：「下一张漫游谱面」走 2.5 s 倒数，走完自动开（`results/autoNextCountdown.ts`）。`keepAuto`：这一局结束时电台自动在手，下一局也开着。缺省 = 不倒数。 */
    autoNext?: { readonly keepAuto: boolean }
    /** #87 D5：电台自动接过手的漫游一局。`mixed`：统计只算手打段（调用方已换好 `state`），页头写「手打 X / 总 Y 物件（仅计手打段）」；`auto`：页头写「电台 · 自动」。
     *  两者评级都不算数（灰牌、没有个人最佳与本地成绩卡），因为这一局不入库。缺省 = 普通的一局。 */
    /** #121：`human` 是回退过的真人局（整局的数照常，只是不入库）；`rewound` 时页头多一个「回退过 · 不计成绩」。 */
    radioRun?: { readonly kind: 'mixed' | 'auto' | 'human'; readonly humanJudged: number; readonly total: number; readonly rewound?: boolean; readonly resumed?: boolean }
    /** #87：漫游缓存里这一集的「保存到曲库」（`roamSaveStateOf`）：`none` 或缺省 = 没有这个按钮。 */
    roamSave?: RoamSaveState
    onRoamSave?: () => void
    /** #87 PR-C：这一局是从漫游台开的，返回回到漫游台：返回钮写「返回漫游」。缺省 = 回选歌页。 */
    backToRoam?: boolean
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
    /** #17 PR-3：这一局谱面（难度）的身份哈希，用来取同谱面的其他本地成绩与判断个人最佳（`results/resultsContext.ts`）。缺省 = 取不到（没有哈希的局），上下文一块不显示。 */
    beatmapMd5?: string
    /** 99：这一局谱面的背景图（官方结算页是 `ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`）。`null` / 缺省 = 没有图，画兜底渐变。 */
    background?: BackgroundImage | null
    /** #17 PR-B：全曲连击条的时间轴（谱面时间，`comboTimeline.ts`）；没有谱面时 `null`，连击条按判定序号均分。 */
    mapTimeline?: MapTimeline | null
    /** #17 PR-B：300 判定窗的半宽（谱面时间，`resultsTimingWindow.ts`）；catch 与没有谱面时 `null`。 */
    greatWindowMs?: number | null
    onBack: () => void
    /** 129：退场淡出走完（`outroend`）。App 据此让挂起的选歌页露面（`SongSelect` 的 `covered`）。 */
    onExited?: () => void
  }
  let {
    state,
    mode,
    circleSize,
    hasHiddenOrFlashlight = false,
    beatmapInfo,
    mods = [],
    starRating = null,
    canWatchReplay = false,
    onlineScore = false,
    onWatchReplay,
    onRetry,
    onQuickRetry,
    nextRoam,
    backToRoam = false,
    onNextRoam,
    autoNext,
    radioRun,
    roamSave,
    onRoamSave,
    playTimeline = false,
    playedAt,
    statsUnavailable,
    judgementCountsStored = false,
    beatmapMd5,
    background = null,
    mapTimeline = null,
    greatWindowMs = null,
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
    const countdown = get(autoNextState)
    const handled = resultsKeydown(e)
    // #87 D4：倒数在走时，已有含义的键（结算页自己的键、此刻生效的全局快捷键、Ctrl / Alt / Meta 组合、功能键等）停掉倒数、照原来的意思走；
    // 其余普通键立即开下一张（`autoNextKeyEffect`）。浮层开着时（`blocked`）都不算。
    if (handled === 'blocked' || countdown.phase !== 'running') return
    const key = physicalKeyFromKeyboardEvent(e)
    const global = key !== null && globalShortcutHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    // Q10：真人打完的一局（`keepAuto` 为假）：游玩键不开也不停，只有 Enter / 小键盘 Enter / Space 开。
    const handEnded = autoNext?.keepAuto === false
    const gameplay = handEnded && key !== null && mode !== undefined && (isArcadeMode(mode) ? arcadeConsumesKey(mode, key) : gameplayKeyHit(mode, key, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides)))
    const effect = autoNextKeyEffect(get(autoNextState), { code: e.code, repeat: e.repeat, bound: handled === 'consumed' || global, chord: e.ctrlKey || e.altKey || e.metaKey, handEnded, gameplay })
    if (effect === 'cancel') autoNextState.set(cancelAutoNext(get(autoNextState)))
    else if (effect === 'advance') {
      e.preventDefault()
      goNextRoam()
    }
  }

  /** 结算页自己的键（返回 `consumed`：这个键有它的意思并已处理；`free`：没有；`blocked`：浮层开着等，屏幕热键不响应）。 */
  function resultsKeydown(e: KeyboardEvent): 'consumed' | 'free' | 'blocked' {
    const key = physicalKeyFromKeyboardEvent(e)
    if (!key || e.metaKey || !screenHotkeysEnabled()) return 'blocked'
    // 16d：按住 `quickRetry`（命中就吞掉：Ctrl+R 是浏览器的刷新；自动重复也吞）。
    if (onQuickRetry !== undefined && holdDriver?.keydown(key, pressedKeysOf(new Set(), key, e), e.repeat)) {
      e.preventDefault()
      return 'consumed'
    }
    // 13rk：`QuickExit`（缺省 Ctrl+`）按一下直接退出，走改键表（官方 `ResultsScreen.cs:493-514`，`resultsKeys.ts`）。官方的 `Select`（Space / Enter）原本切换统计面板；抽屉拿掉后没有可切的东西，不再接这个键，Space / Enter 回到浏览器的原生行为（激活有焦点的按钮）。
    const action = resultsKeyAction(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), e.repeat)
    if (action === 'quickExit') {
      e.preventDefault()
      exitNow()
      return 'consumed'
    }
    // #87 D4：漫游的结算页上 Enter / NumpadEnter = 「下一张漫游谱面」，从第一帧起就生效（不等分数滚动、评级揭晓）。官方没有漫游，有意偏离官方，见 #87：
    // 官方结算页的 `Select`（`ResultsScreen.cs:493-514`）切统计面板，本仓那个面板已拿掉（见上）。焦点在别的按钮上时让给那颗按钮（原生激活），按住的自动重复不算。
    if (nextRoam !== undefined && (e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const focused = document.activeElement
      const onOtherButton = focused instanceof HTMLElement && focused.closest('button, a, input, select, textarea') !== null && focused.dataset['testid'] !== 'results-next-roam'
      if (!onOtherButton) {
        e.preventDefault()
        goNextRoam()
        return 'consumed'
      }
    }
    // 121（C-01、F-07）：返回键（缺省 Esc）退出结算页（`resultsBack.ts`）。
    if (resultsBackHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), e.repeat)) {
      e.preventDefault()
      exitNow()
      return 'consumed'
    }
    if (!saveReplayKeyHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) return 'free'
    e.preventDefault()
    if (resultsReplayHotkeyFires(canWatchReplay, e.repeat)) onWatchReplay?.()
    return 'consumed'
  }

  // ---- #87 D4：自动下一张的倒数（`results/autoNextCountdown.ts`）----
  // 本文件的 prop 叫 `state`，不能写 `$state`（见下面时钟一段的注释），这里用 `writable`。时钟取可注入的 `resultsNow()`，与本页别的动画同一个。
  const autoNextState = writable<AutoNextState>(startAutoNext(untrack(() => autoNext !== undefined && nextRoam !== undefined)))
  /** 倒数条的进度 0..1；不在走时 `null`。 */
  const autoNextProgress = writable<number | null>(null)

  /** 开下一张：倒数在走时按这一局的 `keepAuto`（下一局电台自动开着），否则是玩家自己点的（真人开局）。准备中被点过（`waiting`）不再点。 */
  function goNextRoam(): void {
    const countdown = get(autoNextState)
    const keepAuto = (countdown.phase === 'running' || countdown.phase === 'fired') && autoNext?.keepAuto === true
    if (countdown.phase === 'running') autoNextState.set({ phase: 'fired' })
    autoNextProgress.set(null)
    if (nextRoam !== undefined && nextRoam.phase !== 'waiting') onNextRoam?.({ keepAuto })
  }

  function stepCountdown(): void {
    const step = stepAutoNext(get(autoNextState), resultsNow(), document.hidden)
    autoNextState.set(step.state)
    autoNextProgress.set(step.progress)
    if (step.fire) goNextRoam()
  }

  $effect(() => {
    if (untrack(() => get(autoNextState).phase) !== 'running') return
    let frame = 0
    const tick = (): void => {
      stepCountdown()
      frame = get(autoNextState).phase === 'running' ? requestAnimationFrame(tick) : 0
    }
    // Q12：标签页隐藏时不走、不开（rAF 本来也停）；回到前台从头走。
    const onVisibility = (): void => {
      stepCountdown()
      if (!document.hidden && frame === 0 && get(autoNextState).phase === 'running') frame = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', onVisibility)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  })

  /** 页面上任何地方按一下指针：取消倒数、留在结算页（「下一张」按钮本身除外：点它就是现在开）。 */
  function onAutoNextPointerdown(e: PointerEvent): void {
    if (get(autoNextState).phase !== 'running') return
    const target = e.target
    if (target instanceof Element && target.closest('[data-testid="results-next-roam"]') !== null) return
    autoNextState.set(cancelAutoNext(get(autoNextState)))
    autoNextProgress.set(null)
  }

  // 121（C-01）：侧键「后退」（缺省 back 槽里的 `mouseback`，官方 `ExtraMouseButton1`）与键盘走同一套匹配。捕获阶段挂，页面里的组件吞不掉。
  function onWindowPointerdown(e: PointerEvent): void {
    if (e.button !== 3 && e.button !== 4) return
    const key = physicalKeyFromMouseButton(e.button)
    if (!key || !screenHotkeysEnabled()) return
    if (!resultsBackHit(key, pressedKeysOf(new Set(), key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), false)) return
    e.preventDefault()
    exitNow()
  }

  /** 121：退出只发生一次。结算页的退场淡出（100 ms）期间组件还挂着，窗口监听仍在，连按 Esc 不能把 `onBack` 调两次。 */
  let leaving = false
  /**
   * 退出（返回键、侧键、返回手势、底栏的「返回选歌」、QuickExit 都走这里）。官方 `ResultsScreen.OnBackButton` 先收统计面板、没开才退出（`:427-436`）；
   * 本仓的统计面板（抽屉）已经拿掉，没有什么可先收的，所以返回键直接退出。
   */
  function exitNow(): void {
    if (leaving) return
    leaving = true
    onBack()
  }

  // 121（F-08）：退场淡出，官方 `OnExiting` 里 `this.FadeOut(100)`（`ResultsScreen.cs:420-421`，缓动缺省 None）；热键重试跳过（`skipExitTransition`）。
  // 淡出期间新屏幕已经挂上，`#app` 是网格、两屏并存会把新屏挤到下一行，所以退场中的结算页改成固定定位盖在上面（层级低于工具栏 50）。
  let skipExitTransition = false
  // 只在退场函数里命令式地调，不参与渲染（本组件的 prop 叫 `state`，这里不能写 `$state`，见下面时钟一段的注释）。#198 起它在 `{#if}` 里（旧皮肤结算页时不挂），
  // 绑到普通对象的属性上：绑普通变量时 Svelte 会提示「更新了但不是 `$state`」。
  const rankRevealRef: { current?: RankReveal } = {}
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
    rankRevealRef.current?.exitScreen()
    legacyApplause?.stop()
    legacyApplause = null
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
  const statistics = $derived(
    mode === undefined || !countsShown
      ? []
      : isArcadeMode(mode)
        ? arcadeStatisticsForDisplay(arcadeResultKinds(mode) ?? [], state.scoreResultCounts, state.maximumResultCounts)
        : statisticsForDisplay(mode, state.scoreResultCounts, state.maximumResultCounts),
  )
  const statItems = $derived(
    statistics.map((row, index) => ({
      row,
      result: row.result,
      index,
      label: localisedStatisticLabel(row),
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
  /** #17 PR-2：准确率的「%」不进定宽格：它比参考字符 `0` 宽，进了格会被定宽文本的 `contain: paint` 裁掉右边（统计格字号放大到 36 后看得见）。 */
  const ACCURACY_EXCLUDE = [...DEFAULT_NEVER_FIXED_WIDTH, '%']
  /** #17 PR-2：准确率恰好 100% 时准确率格描 PERFECT 边（`ArgonScoreStatisticsGrid.cs:145`）。 */
  const accuracyPerfect = $derived(isAccuracyPerfect(state.accuracy))
  /** 「游玩于 …」（46h 裁定 5）：`playedAt` 缺省时为 `null`，整行不显示。 */
  const playedOnText = $derived(playedOnLabel(playedAt, prefer24HourTime()))

  // 两块下半屏面板里出现哪些块：只看模式与「能不能重新模拟」（`results/panelBlocks.ts`，draft 07 §2.8 已用 pinned-b11b274d 的四份 `CreateStatisticsForScore` 核实）。
  const blocks = $derived(panelBlocks({ mode, statsUnavailable: !!statsUnavailable, countsShown, hasCircleSize: circleSize !== undefined }))
  const rightLayout = $derived(rightPanelLayout(blocks))
  const hitEvents = $derived(state.hitEvents ?? [])

  // 成绩面板数值与 catch 柱状图的时钟：挂载时刻起算，每一帧在同一个回调里取 `resultsNow()`（可注入，见 `results/resultsClock.ts`）。
  // `data-elapsed` 写在根节点上，就是当前用的经过时间，给测试在同一次 `page.evaluate` 里连同样式一起读。
  // 柱状图的载入动画（46g 裁定 6）不看 `playTimeline`；数值的淡入（裁定 5）只在 `playTimeline` 时播。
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
  const barGrowth = $derived(barGrowthAt($clock))
  const CATCH_BIN_COUNT = 32
  const catchBins = $derived(blocks.catchPositions ? catchPositionBins(hitEvents, CATCH_BIN_COUNT) : null)
  const catchLabel = $derived.by((): string => {
    if (catchBins === null) return ''
    const summary = catchPositionSummary(catchBins.bins)
    const side = summary.worstThird === 'left' ? t(ResultsStrings.directionLeft) : summary.worstThird === 'right' ? t(ResultsStrings.directionRight) : t(ResultsStrings.catchAxisCentre)
    const worst = summary.worstThird === null ? '' : t(ResultsStrings.catchWorst, { side })
    return t(ResultsStrings.catchLabel, { caught: summary.caught, total: summary.total, worst })
  })
  /** 本局模式的截断准确率（46g 裁定 2）：catch 用 catch 的，其余用基类的。 */
  const cutoffs = $derived(accuracyCutoffsForMode(mode === undefined ? undefined : modRulesetOf(mode)))

  // #17 PR-3：同谱面的本地成绩与个人最佳。挂载时读一次本地成绩库（实况局的落库与结算页同时进行，读到的里面可能有、也可能还没有本局，`buildScoreContext` 两种情形结果相同）。
  // 本文件的 prop 叫 `state`，不能写 `$state`，这里与 `clock` 一样用 `writable`。
  const scoreContext = writable<ScoreContext | null>(null)
  const scoreContextFailed = writable(false)
  /** 评级阶梯：失败的局一级都不亮（`rankLadder` 认 F）。 */
  const ladder = $derived(rankLadder(displayRank, state.accuracy, cutoffs))
  /** 相对时间的「现在」：挂载时取一次。 */
  const contextNow = Date.now()
  /** 上下文这一块在总分之后入场（本仓值，错开 400 ms）。 */
  const contextEntry = $derived(panelEntryAt(2, Number.isFinite(statElapsed) ? statElapsed - 400 : statElapsed))
  function loadScoreContext(): void {
    const md5 = beatmapMd5
    const playMode = mode
    if (md5 === undefined || playMode === undefined) return
    listAllScores(scoreStoreFor(playMode))
      .then((all) => scoreContext.set(buildScoreContext(all, { beatmapMd5: md5, mode: playMode }, { totalScore: state.totalScore, playedAt, hasFailed: state.hasFailed })))
      .catch((err: unknown) => {
        console.error('Failed to build the local score context for the results screen (history and personal best are left out)', err)
        scoreContextFailed.set(true)
      })
  }

  // #17 PR-2：分组入场（`results/resultsEntry.ts`）：组 0 谱面楔、组 2 判决（评级牌随组 2 从左侧进，在 `RankReveal.svelte`）。#17 PR-B 起没有玩家信息那一块（组 1 空着，时序不变）。
  const beatmapEntry = $derived(panelEntryAt(0, statElapsed))
  const scoreEntry = $derived(panelEntryAt(2, statElapsed))
  function wedgeStyle(e: EntryState): string {
    return e.offsetX === 0 && e.opacity === 1 ? '' : `opacity: ${e.opacity}; transform: translateX(calc(var(--u) * ${e.offsetX}))`
  }
  /** 总分按 7 / 位数缩小（`ArgonTotalScorePanel.cs:179-181`：七位以内不缩）。 */
  const scoreScale = $derived(7 / Math.max(7, String(scoreTotal).length))
  /** 星级的颜色（官方 `StarRatingDisplay`，副条上的模式图标与星级胶囊同色，`ArgonBeatmapInfoPanel.cs:249-253`）。 */
  const starAccent = $derived(starRating === null ? 'var(--ov-background2)' : starColour(starRating))
  /** 星级胶囊上的字色、模式图标的颜色：与选歌页、加载屏同一条规则（`songSelectStarColour.ts` 的 `starTextCss` / `starTextBand`；官方 `ForegroundTextColour`，`ArgonBeatmapInfoPanel.cs:251-253`）。 */
  const starTextColour = $derived(
    starRating === null
      ? 'var(--ov-content1)'
      : (starTextCss(starRating) ?? (starTextBand(starRating) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)')),
  )

  // #17 PR-2：页脚的度量与选歌页同一个函数（`songSelectLayout.ts`），随窗口尺寸重算。（本组件不能写 `$state`，见上面时钟一段的注释，这里同样用 store。）
  const viewport = writable({ w: window.innerWidth, h: window.innerHeight })
  // #17 PR-B：底栏按钮后的快捷键提示（真实键位表 + 玩家的改键，`results/footerHints.ts`）。重试是按住触发（`quickRetry`），取 Ctrl-R 这一档。
  // 键位表是设置里的一项（`globalShortcutOverrides`），`getSetting` 不是响应式的：用订阅，结算页开着时改键位，提示与 `aria-keyshortcuts` 跟着变。
  const shortcutOverrides = readable(getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), (set) => subscribeSetting(SETTINGS_SCHEMA.globalShortcutOverrides, set))
  const backHint = $derived(footerShortcutHint('general', 'back', $shortcutOverrides))
  const replayHint = $derived(footerShortcutHint('inGame', 'saveReplay', $shortcutOverrides))
  const retryHint = $derived(footerShortcutHint('inGame', 'quickRetry', $shortcutOverrides, 1))
  /** `aria-keyshortcuts` 要 ARIA 键名（`Escape`、`Control+R`），不是上面的显示名。 */
  const backAria = $derived(footerAriaShortcut('general', 'back', $shortcutOverrides))
  const replayAria = $derived(footerAriaShortcut('inGame', 'saveReplay', $shortcutOverrides))
  const retryAria = $derived(footerAriaShortcut('inGame', 'quickRetry', $shortcutOverrides, 1))
  const footerVars = $derived(songSelectCssVars(songSelectMetrics($viewport.w, $viewport.h)))
  /** 底栏量出来的高（#198 旧皮肤结算页的舞台铺到屏底，按钮要让开它；手机上返回钮至少 44 px、会从底栏上探出，另取大）。 */
  const footerHeightPx = writable(0) // 本文件的 prop 叫 `state`，不能写 `$state`（同上）

  /** 评级牌色（`--rank-plate-*`）：牌、本地成绩卡、刻度条的 ±1σ、连击条最长段、个人最佳增量都用它。 */
  /** #87 D5：电台自动接过手的一局评级不算数，评级色退成中性灰（牌本身见 `.hero-plate.is-unranked`）。 */
  const plateColour = $derived(radioRun !== undefined ? 'var(--text-tertiary)' : `var(${plateTokenOf(displayRank)})`)
  /** #87 D5：页头的电台标签（混合：手打 X / 总 Y；纯自动：电台 · 自动）。 */
  const radioRunLabel = $derived(
    radioRun === undefined || radioRun.kind === 'human' ? null : radioRun.kind === 'mixed' ? t(RoamStrings.resultsMixed, { human: radioRun.humanJudged, total: radioRun.total }) : t(RoamStrings.resultsAuto),
  )
  /** #121：回退过的一局（不入库、不进本趟平均）。 */
  const rewoundLabel = $derived(radioRun?.rewound === true ? t(RoamStrings.resultsRewound) : null)
  /** #135：从电台当前位置接续开的一局（不入库、不进本趟平均）。与回退标签同一行、同一个样子，两者都有时都显示。 */
  const resumedLabel = $derived(radioRun?.resumed === true ? t(RoamStrings.resultsResumed) : null)
  /** 偏差刻度条（`deviationGauge.ts`）：catch 没有时间判定窗，不画。 */
  const gauge = $derived(blocks.gauge ? deviationGauge(hitEvents, greatWindowMs) : null)
  /** 全曲连击条（`comboTimeline.ts`）：失败的局收在失败时刻。 */
  const combo = $derived(comboTimeline(hitEvents, mapTimeline, state.hasFailed ? state.failTimeMs : null))
  /** 判定列（基础判定，不高于 Perfect）与下面的小条（其余判定）。 */
  const basicItems = $derived(statSplit.second)
  const extendedItems = $derived(statSplit.third)
  const basicTotal = $derived(basicItems.reduce((sum, item) => sum + item.row.count, 0))
  function shareText(count: number): string {
    if (basicTotal <= 0) return '—'
    const pct = (count / basicTotal) * 100
    return `${count === basicTotal || count === 0 ? pct.toFixed(0) : pct.toFixed(1)}%`
  }
  const missCount = $derived(state.scoreResultCounts.get(HitResult.Miss) ?? 0)
  /** 个人最佳增量条（`personalBestBar.ts`）。原最佳是其余成绩里最高的那条。 */
  const pbBar = $derived(
    personalBestBar({
      totalScore: state.totalScore,
      previousBest: $scoreContext && $scoreContext.rows.length > 0 ? $scoreContext.rows[0]!.totalScore : null,
      personalBest: $scoreContext?.personalBest ?? false,
      hasFailed: state.hasFailed,
      // #87 D5：电台自动接过手的一局不入库，不比个人最佳。
      known: $scoreContext !== null && playedAt !== undefined && !hasAutoplayMod(mods) && radioRun === undefined,
    }),
  )
  /** 准确率下面一行：失误数与离下一级还差多少（评级阶梯 `rankLadder` 的「下一级」）；全中写 PERFECT，全连写 FULL COMBO。 */
  const heroStatus = $derived.by((): string => {
    if (state.hasFailed) return t(ResultsStrings.ladderFailed)
    const parts: string[] = []
    if (missCount > 0) parts.push(t(ResultsStrings.statusMisses, { count: missCount }))
    const next = ladder.next
    // #87 D5：电台自动接过手的一局评级不算数（灰牌），不提示离下一级还差多少。
    if (radioRun !== undefined) {
      if (accuracyPerfect) parts.push(t(ResultsStrings.statusPerfect))
    } else if (next === null) parts.push(accuracyPerfect ? t(ResultsStrings.statusPerfect) : t(ResultsStrings.ladderTop))
    else if (next.reason === 'misses') parts.push(t(ResultsStrings.ladderNextMisses, { grade: next.letter }))
    else parts.push(t(ResultsStrings.ladderNextAccuracy, { grade: next.letter, percent: (next.needPercent ?? 0).toFixed(2) }))
    if (missCount === 0 && comboPerfect && !accuracyPerfect) parts.unshift(t(ResultsStrings.statusFullCombo))
    return parts.join(' · ')
  })
  /** 下半屏两块面板的入场：随第一个判定格（组 3 的起点），位移是自下而上的一小段。 */
  const bandEntry = $derived(cellEntryAt(STAT_SLOTS_BEFORE_BREAKDOWN, statElapsed))
  const paneStyle = $derived(
    bandEntry.opacity === 1 && bandEntry.offsetX === 0 ? '' : `opacity: ${bandEntry.opacity}; transform: translateY(calc(var(--u) * ${-bandEntry.offsetX / 2}))`,
  )
  /** 右上角卡随总分之后（同 PR-3 的上下文那一块）。 */
  const showCarousel = $derived(beatmapMd5 !== undefined && !hasAutoplayMod(mods) && radioRun === undefined)

  // #198 档 2：旧版皮肤的结算页。条件：导入的 `.osk`、设置为「对齐 stable」（`stableLegacyLayer`，只读 `legacyFidelity.ts` 的派生值）、皮肤带 `ranking-panel`、
  // 四个官方模式之一（街机模式没有旧皮肤的判定图）、判定计数可知（重新模拟不了又没存计数的旧记录，面板上的计数会是错的 0）、不是电台接手的一局
  // （那一局的评级不算数，页头的电台标签只有本仓的结算页有）。不满足时一切照旧。
  const legacySkin = $derived(
    $stableLegacyLayer !== null && mode !== undefined && !isArcadeMode(mode) && countsShown && radioRun === undefined && legacyResultsAvailable($stableLegacyLayer) ? $stableLegacyLayer : null,
  )
  const legacyRuleset = $derived(mode !== undefined && !isArcadeMode(mode) ? mode : null)
  /** 旧皮肤的重试、回放钮（候选顺序照官方）。没有图的那个由底栏的本仓按钮接手；不可用的（成绩详情页没有重试、没有回放）不画。 */
  const legacyRetry = $derived(legacySkin !== null && onRetry !== undefined ? firstSkinTexture(legacySkin, RETRY_BUTTON_NAMES) : null)
  const legacyReplay = $derived(legacySkin !== null && !onlineScore && canWatchReplay ? firstSkinTexture(legacySkin, REPLAY_BUTTON_NAMES) : null)
  /** 旧皮肤结算页的掌声：大评级落下时播（stable 的结算页进场放 `applause`；样本与音量同本仓结算页的掌声，B 以上有皮肤的 `applause` 就用它，`audio/uiSkinSamples.ts`）。 */
  let legacyApplause: UiOneShotHandle | null = null
  function playLegacyApplause(): void {
    const cue = resultsSoundCues({ rank: displayRank, accuracy: state.accuracy, silver: hasHiddenOrFlashlight, cutoffs }).find((c) => c.kind === 'applause')
    if (cue !== undefined) legacyApplause = uiSounds.play({ sample: cue.sample, pitch: cue.pitch, volume: cue.volume, tag: 'results-legacy-applause' })
  }
  /** 旧皮肤按钮按下：官方 `menuhit`（`LegacyRankingButton.cs:43`、`:73`）。走界面音效通道的「确认」样本，「对齐 stable」时它映射到皮肤的 `menuhit`（`audio/ui/stableUiSampleMap.ts`），皮肤没有就是本仓的确认音。 */
  function playLegacyButtonSound(which: 'retry' | 'replay'): void {
    uiSounds.play({ sample: 'confirmSelection', tag: `results-legacy-${which}` })
  }

  // 2026-12-03（#17，所有者：去掉所有装饰性的光效）：评级牌顶边的节拍高光拿掉后，结算页不再挂 `attachBeatSync`（它只为那一道高光写 `--beat-pulse`）。
  // 原先的节拍源是结算页继续放的游玩音轨（`resultsTrack.trackTimeMs()`），那条音轨本身照常放，只是页面不再读它的节拍。
  let rootEl: HTMLElement | null = null
  /** 16d：按住 `quickRetry` 的驱动与黑层。 */
  let holdDriver: HoldDriver | null = null
  // 本文件有个叫 `state` 的 prop，`$state` 会被当成对它的 store 订阅（`store_rune_conflict`），所以这里与 `clock` 一样用 `writable`。
  const holdOverlayAlpha = writable(0)

  function onWindowKeyup(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key) holdDriver?.keyup(key)
  }

  onMount(() => {
    loadScoreContext()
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
    // #17 PR-1：成绩卡出现的一声 top-appear（panel-focus 官方第一张卡不响，见 `resultsEntryCues`）。同样不看 `playTimeline`：官方 `playAppearanceSound = firstLoad`，与有没有 flair 无关。
    // #198：旧皮肤的结算页没有这张成绩卡，不响。
    if (untrack(() => legacySkin) === null) for (const cue of resultsEntryCues()) uiSounds.play({ sample: cue.sample, pitch: cue.pitch, volume: cue.volume, tag: 'results-top-appear' })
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
    const onResize = (): void => viewport.set({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      cancelAnimationFrame(backgroundFrame)
      holdDriver?.dispose()
      holdDriver = null
    }
  })
</script>

<svelte:window
  onkeydown={onWindowKeydown}
  onkeyup={onWindowKeyup}
  onpointerdowncapture={(e) => {
    onAutoNextPointerdown(e)
    onWindowPointerdown(e)
  }}
  onblur={() => holdDriver?.releaseAll()}
/>

<!-- 46c：`data-theme="results"` 让本屏的 `--ov-*` 取 SCREEN_HUES.results（`app.css` 的 `[data-theme='results']`）；此前本屏没有挂主题，落在 `:root` 的兜底色相。 -->
<!-- 99：谱面背景（官方 `ResultsScreen : ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`；模糊 10、颜色乘 Gray(0.5)，`:399-402`）。放在 `<main>` 的**外面**：
     背景自己是定位元素、不占网格格子（`#app` 是网格），放在 `<main>` 外面不随内容的入场 / 退场动画一起缩放或位移（#17 PR-1 起 `<main>` 已没有整页入场动画，位置不变）。
     `z-index: -1`：画在 `<main>` 的所有内容之下（同 `SongSelect.svelte` 的 `.ss-background`）。退场与 `<main>` 同一个淡出（官方 `FadeOut(100)`，`ResultsScreen.cs:421`）。 -->
<div class="rs-background" aria-hidden="true" out:backgroundExit>
  <!-- #17 PR-2：背景极慢地推近（20 s，1.0 → 1.04，只动 transform；本仓补的，官方结算页背景静止）。 -->
  <div class="rs-push">
    <BackgroundImageLayer
      image={background}
      fallback
      instant
      blurPx={$backgroundVisual.blurPx}
      brightness={$backgroundVisual.brightness}
      testid="results-background"
    />
  </div>
  <!-- 压暗：一层均匀的平涂（不用渐变），让左上的谱面信息与总分读得清；两块下半屏面板自己有底。 -->
  <div class="rs-scrim" aria-hidden="true"></div>
</div>
<div class="rs-exit-marker" aria-hidden="true" out:resultsExit onoutroend={() => { removeExitBlocker(); onExited?.() }}></div>
<main data-testid="results" data-theme="results" data-elapsed={$clock} data-phone-layout={$phoneLayout ?? undefined} bind:this={rootEl} style:--rank-colour={plateColour}>
  {#if legacySkin !== null && legacyRuleset !== null}
    <LegacyResults
      layer={legacySkin}
      ruleset={legacyRuleset}
      counts={state.scoreResultCounts ?? new Map()}
      totalScore={state.totalScore}
      accuracy={state.accuracy}
      maxCombo={state.highestCombo}
      rank={displayRank}
      rankText={rankDisplay.text}
      rankColourVar={rankDisplay.cssVar}
      perfect={comboPerfect}
      {beatmapInfo}
      playedOnText={playedOnText}
      {playTimeline}
      retry={legacyRetry}
      {onRetry}
      replay={legacyReplay}
      {onWatchReplay}
      onButtonSound={playLegacyButtonSound}
      onGradeAppear={playLegacyApplause}
      portrait={$phoneLayout === 'portrait'}
      phoneTouch={$phoneLayout !== null && $touchTargets}
      footerInsetPx={$phoneLayout !== null ? Math.max($footerHeightPx, 44) : $footerHeightPx}
      touchHit={$touchTargets}
    />
  {:else}
  <div class="results-scroll" data-testid="results-scroll">
    <h1 class="visually-hidden">{t(ResultsStrings.heading)}</h1>

    <!-- 版式（所有者 2026-12-03 的反馈：干掉「更多统计」抽屉，下半屏切成互不相连的左右两组）。1280 × 720 下 1 个设计稿像素 = 1 CSS 像素（`--k`）。
         上半：左上斜切谱面楔、左侧无框的评级牌 + 总分 + 准确率 + 个人最佳增量条，右上本地成绩卡。
         下半：两块各有自己底的面板，中间留一条竖缝让封面透出来，不并成一条底栏：
           · 左「判定」：完整的分模式判定计数（osu GREAT / OK / MEH / MISS，mania PERFECT … MISS，taiko、catch 同理），下面是滑条 tick、滑条尾、转盘这类其余判定的小条；
           · 右「命中分析」：命中时序刻度条（UR、平均偏差、300 窗）、命中位置（osu 的热力图、catch 的接盘位置分布）、最大连击与全曲连击条。
         抽屉里与刻度条重复的 UR / 平均偏差、命中时间分布直方图都不再画，数据带右栏那个小散点圈由热力图取代；两块面板都是静态展示，没有可聚焦的控件。 -->
    <div class="verdict">
      {#if beatmapInfo}
        <!-- 谱面楔：标题一行，下面一行星级、难度名、艺术家、谱师、mods、游玩时间。背景层斜切，右缘一道评级色。 -->
        <section class="bm-wedge" style={wedgeStyle(beatmapEntry)}>
          <div class="bm-bg" aria-hidden="true"></div>
          <div class="bm-in">
            <p class="bm-title" data-testid="results-title">{metadataText(beatmapInfo.title, beatmapInfo.titleUnicode)}</p>
            <div class="bm-sub">
              {#if mode !== undefined}<span class="sh-pill sub-ruleset" style:--pill-bg={starAccent} style:color={starTextColour}><span><PlayModeIcon {mode} /></span></span>{/if}
              <span class="sh-pill" data-testid="results-stars" style:--pill-bg={starAccent} style:color={starTextColour}><span><span class="info-stars-icon"><Icon name="star" /></span>{starText}</span></span>
              <strong class="info-version" data-testid="results-difficulty">{beatmapInfo.version}</strong>
              <span class="bm-sep" aria-hidden="true">·</span>
              <span class="info-artist" data-testid="results-artist">{metadataText(beatmapInfo.artist, beatmapInfo.artistUnicode)}</span>
              {#if beatmapInfo.creator}<span class="bm-sep" aria-hidden="true">·</span><span class="info-creator">{t(ResultsStrings.mappedBy)} <span data-testid="results-creator">{beatmapInfo.creator}</span></span>{/if}
              <span class="info-mods" class:is-none={mods.length === 0} data-testid="results-mods"
                >{#if mods.length > 0}{#each mods as mod (mod)}<span class="sh-pill sh-pill-mod"><span>{mod}</span></span>{/each}{:else}<span class="sh-pill sh-pill-mod"><span>{t(ResultsStrings.noMods)}</span></span>{/if}</span
              >
            </div>
            {#if playedOnText !== null}<p class="played-on" data-testid="results-played-on">{playedOnText}</p>{/if}
            <!-- #87 D5：电台自动接过手的一局：统计只算手打段（混合）或整局是自动（纯自动），不入库。 -->
            <!-- #121：回退过的一局，同一个样子的小标签，与电台标签排在同一行（页头高度不变，不压到评级牌）。 -->
            {#if radioRunLabel !== null || rewoundLabel !== null || resumedLabel !== null}
              <div class="radio-runs">
                {#if radioRunLabel !== null}<p class="radio-run" data-testid="results-radio-run" data-kind={radioRun?.kind}><span class="radio-run-bar" aria-hidden="true"></span>{radioRunLabel}</p>{/if}
                {#if rewoundLabel !== null}<p class="radio-run" data-testid="results-rewound"><span class="radio-run-bar" aria-hidden="true"></span>{rewoundLabel}</p>{/if}
                {#if resumedLabel !== null}<p class="radio-run" data-testid="results-resumed"><span class="radio-run-bar" aria-hidden="true"></span>{resumedLabel}</p>{/if}
              </div>
            {/if}
          </div>
        </section>
      {/if}

      <!-- 判决：评级牌（揭晓时间线与声音在 `RankReveal.svelte`）、总分（PR-1 的滚动）、准确率与一行状态、个人最佳增量条。没有框。 -->
      <section class="hero" data-testid="results-hero" style={wedgeStyle(scoreEntry)}>
        <div class="hero-plate" class:is-unranked={radioRun !== undefined} data-testid="results-hero-plate" data-unranked={radioRun !== undefined ? 'true' : undefined}>
          <RankReveal bind:this={rankRevealRef.current} rank={displayRank} accuracy={state.accuracy} silver={hasHiddenOrFlashlight} text={rankDisplay.text} {playTimeline} {cutoffs} />
        </div>
        <div class="hero-data">
          <div class="hero-line">
            <p class="total-score" data-testid="results-score" role="img" aria-label={scoreFinalText} style:opacity={scoreOpacityAt(statElapsed)} style:--score-scale={scoreScale}><span aria-hidden="true"><FixedWidthText text={scoreShownText} reserve={scoreFinalText} /></span></p>
            <div class="hero-acc-stack">
              <span class="hero-acc" data-perfect={accuracyPerfect ? 'true' : undefined}
                ><span class="stat-value" data-testid="results-accuracy" data-stat-index={0} role="img" aria-label={accuracyFinalText} style:opacity={statOpacityAt(0, statElapsed)}
                  ><span aria-hidden="true"><FixedWidthText text={accuracyShownText} reserve={accuracyFinalText} exclude={ACCURACY_EXCLUDE} /></span></span
                ></span
              >
              <span class="hero-status" data-testid="results-status">{heroStatus}</span>
            </div>
          </div>
          <PersonalBestBar bar={pbBar} colour={plateColour} locale={numberLocale} />
        </div>
      </section>

      {#if showCarousel}
        <div class="carousel-wrap">
          <ScoreCarousel
            context={$scoreContext}
            loadFailed={$scoreContextFailed}
            current={{ rank: displayRank, totalScore: scoreTotal, accuracy: state.accuracy, highestCombo: state.highestCombo, mods, playedAt }}
            entry={contextEntry}
            locale={numberLocale}
            now={contextNow}
          />
        </div>
      {/if}

      <div class="panes" class:is-solo={!blocks.judgements}>
        {#if blocks.judgements}
          <!-- 左「判定」：基础判定一列一格（竖排：判定名、占比、计数），其余判定（滑条 tick、滑条尾、转盘 / 水滴、香蕉）是下面的小条。 -->
          <section class="pane pane-left" data-testid="results-pane-judgements" aria-labelledby="results-judgements-heading" style={paneStyle}>
            <div class="pane-bg" aria-hidden="true"></div>
            <h2 class="pane-hd" id="results-judgements-heading">{t(ResultsStrings.judgementsHeading)}</h2>
            <div class="j-cols" class:j-many={basicItems.length > 4} data-testid="results-breakdown" style:--j-count={basicItems.length}>
              {#each basicItems as item (item.result)}
                {@const cell = cellEntryAt(STAT_SLOTS_BEFORE_BREAKDOWN + item.index, statElapsed)}
                <JudgementCell
                  header={item.label}
                  accent={item.colour}
                  value={countShown(item.index, item.row.count)}
                  finalValue={item.value}
                  share={shareText(item.row.count)}
                  opacity={statOpacityAt(3 + item.index, statElapsed)}
                  valueTestId={`results-breakdown-count-${item.slug}`}
                  rowTestId={`results-breakdown-row-${item.slug}`}
                  dataCount={item.row.count}
                  dataMax={item.row.maxCount ?? undefined}
                  statIndex={STAT_SLOTS_BEFORE_BREAKDOWN + item.index}
                  entryOpacity={cell.opacity}
                  entryOffset={cell.offsetX}
                />
              {/each}
            </div>
            {#if extendedItems.length > 0}
              <div class="sec-meters">
                {#each extendedItems as item (item.result)}
                  <MicroStat
                    header={item.label}
                    value={countShown(item.index, item.row.count)}
                    finalValue={item.value}
                    max={item.max}
                    ratio={item.row.maxCount ? item.row.count / item.row.maxCount : item.row.count > 0 ? 1 : 0}
                    opacity={statOpacityAt(3 + item.index, statElapsed)}
                    valueTestId={`results-breakdown-count-${item.slug}`}
                    rowTestId={`results-breakdown-row-${item.slug}`}
                    dataCount={item.row.count}
                    dataMax={item.row.maxCount ?? undefined}
                    statIndex={STAT_SLOTS_BEFORE_BREAKDOWN + item.index}
                  />
                {/each}
              </div>
            {/if}
          </section>
        {/if}

        <!-- 右「命中分析」：有热力图（osu）时它占左列，其余块（刻度条、连击条）占右列；其余模式单列。重新模拟不了时（`statsUnavailable`）只留一句说明与最大连击。 -->
        <section class="pane pane-right" class:has-heat={rightLayout === 'with-heatmap'} data-testid="results-pane-analysis" aria-label={t(ResultsStrings.analysisHeading)} style={paneStyle}>
          <div class="pane-bg" aria-hidden="true"></div>
          {#if blocks.heatmap && circleSize !== undefined}
            <div class="rp-heat" data-testid="results-heatmap-panel">
              <h2 class="pane-hd">{t(ResultsStrings.heatmapHeading)}</h2>
              <div class="rp-heat-box"><HitHeatmap {hitEvents} {circleSize} /></div>
            </div>
          {/if}
          <div class="rp-main">
            {#if blocks.unavailableNote}
              <p class="db-note" data-testid="results-band-unavailable">{statsUnavailable}</p>
            {:else if gauge !== null}
              <DeviationGauge model={gauge} colour={plateColour} {mode} />
            {:else if blocks.catchPositions && catchBins}
              <div class="rp-catch" data-testid="results-catch-positions">
                <h2 class="pane-hd">{t(ResultsStrings.catchHeading)}</h2>
                {#if catchBins.peak > 0}
                  <CatchPositionChart data={catchBins} label={catchLabel} growth={barGrowth} />
                {:else}
                  <p class="db-note" data-testid="results-catch-empty">{t(ResultsStrings.catchEmpty)}</p>
                {/if}
              </div>
            {/if}
            <div class="rp-combo">
              <ComboStrip
                timeline={combo}
                colour={plateColour}
                missCount={missCount}
                failTimeMs={state.hasFailed ? state.failTimeMs : null}
                showStrip={blocks.comboStrip}
                combo={{
                  value: comboShownText,
                  finalValue: comboFinalText,
                  max: comboMaxText,
                  dataCount: state.highestCombo,
                  dataMax: comboMax,
                  opacity: statOpacityAt(1, statElapsed),
                  perfect: comboPerfect,
                  perfectOpacity: comboPerfect ? perfectMarkOpacityAt(statElapsed, true) : undefined,
                }}
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
  {/if}

  <!-- #17 PR-2：Argon 页脚（官方 V2 `ArgonResultsFooter.cs`，`latest-20261126`）：与选歌页同一根页脚（`ScreenFooter`：全宽、高 50、整条底色，`SongSelect.svelte` 的 `.ss-footer`），
       左下是同一个返回钮（`ScreenBackButton`），右边两个斜切按钮：回放 Lime、再来一次 Blue，各 150 宽、带图标（`:94-115`；色值本仓自选，#80 起的令牌）。
       度量（`--ss-u`、`--ss-edge`、`--ss-footer-h` 等）与选歌页同一个函数算（`songSelectLayout.ts`），写在页脚上。
       按钮的悬停 / 点击音：回放 = 官方 `ReplayDownloadButton` 里的 `DownloadButton`（`Button` 样本集，`ReplayDownloadButton.cs:59`、`DownloadButton.cs:16`、`OsuAnimatedButton.cs:51`），
       重试 = `RetryButton : OsuAnimatedButton`（同一样本集）；回放不可用时悬停不播、点击播禁用样本。返回钮是 `ScreenBackButton`（默认样本集）。
       17q（Refs #17，方案 1.8）有意偏离官方：写着「返回选歌」的按钮点一次就退出，所以调 `exitNow`。2026-12-03（#17）统计抽屉拿掉后，Esc、侧键、返回手势也直接走 `exitNow`，没有「先收统计」这一步。 -->
  <footer class="bottom-bar" data-testid="results-bottom-bar" style={footerVars} bind:offsetHeight={$footerHeightPx}>
    <ScreenBackButton testid="results-back" label={backToRoam ? t(ResultsStrings.backToRoam) : t(ResultsStrings.back)} onclick={exitNow} variant="graphite" hint={$phoneLayout === null ? backHint : null} ariaShortcut={backAria} />
    <div class="bb-right">
      {#if !onlineScore && legacyReplay === null}
      <button
        type="button"
        class="bottom-button bb-replay"
        data-testid="results-replay"
        disabled={!canWatchReplay}
        aria-keyshortcuts={replayAria ?? undefined}
        title={canWatchReplay ? t(ResultsStrings.replayTitle) : t(ResultsStrings.replayUnavailableTitle)}
        use:hoverClickSounds={{ set: 'button', enabled: canWatchReplay, tag: 'results-replay' }}
        use:osuAnimatedButton
        onclick={() => onWatchReplay?.()}><span class="bb-face"><span class="bb-bar" aria-hidden="true"></span><span class="bb-hover" aria-hidden="true"></span><span class="bb-content"><svg class="bb-icon" data-testid="results-replay-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 2.5 13 8 4.5 13.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg><span class="bb-label">{t(ResultsStrings.replay)}</span>{#if replayHint}<span class="bb-key" aria-hidden="true">{replayHint}</span>{/if}</span></span></button
      >
      {/if}
      <!-- 成绩详情页没有「重试」（官方 `ResultsScreen.cs:211` `player != null && AllowRetry`：没有 player 就不放这个按钮）。 -->
      {#if onRetry !== undefined && legacyRetry === null}
        <button
          type="button"
          class="bottom-button bb-retry"
          data-testid="results-retry"
          aria-keyshortcuts={retryAria ?? undefined}
          title={t(ResultsStrings.retryTitle)}
          use:hoverClickSounds={{ set: 'button', tag: 'results-retry' }}
          use:osuAnimatedButton
          onclick={() => onRetry()}><span class="bb-face"><span class="bb-bar" aria-hidden="true"></span><span class="bb-hover" aria-hidden="true"></span><span class="bb-content"><svg class="bb-icon" data-testid="results-retry-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M13 8A5 5 0 1 1 11.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><path d="M13.1 5.7 9.7 5.9 11.9 2.4Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round" /></svg><span class="bb-label">{t(ResultsStrings.retry)}</span>{#if retryHint}<span class="bb-key" aria-hidden="true">{retryHint}</span>{/if}</span></span></button
        >
      {/if}
      <!-- #87：漫游缓存里的这一集保存到曲库（官方没有，有意偏离官方，见 #87）。写法同「重试」，色条灰；已在曲库时禁用并写「已在曲库」。 -->
      {#if roamSave !== undefined && roamSave !== 'none'}
        <button
          type="button"
          class="bottom-button bb-save"
          data-testid="results-roam-save"
          data-state={roamSave}
          disabled={roamSave !== 'save'}
          use:hoverClickSounds={{ set: 'button', enabled: roamSave === 'save', tag: 'results-roam-save' }}
          use:osuAnimatedButton
          onclick={(e) => {
            // #87：鼠标点过不留焦点：Enter 仍是「下一张漫游谱面」（焦点留在按钮上时 Enter 让给那颗按钮）。
            releasePointerFocus(e)
            onRoamSave?.()
          }}><span class="bb-face"><span class="bb-bar" aria-hidden="true"></span><span class="bb-hover" aria-hidden="true"></span><span class="bb-content"><svg class="bb-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">{#if roamSave === 'already'}<path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />{:else}<path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />{/if}</svg><span class="bb-label">{roamSave === 'already' ? t(RoamStrings.inLibrary) : roamSave === 'saving' ? t(RoamStrings.saving) : t(RoamStrings.saveToLibrary)}</span></span></span></button
        >
      {/if}
      <!-- #87：漫游的「下一张」（官方没有）。写法照「重试」：同一个斜切石墨面、左缘色条（`--accent`，漫游的主色），宽一些放得下 mods 缩写；
           准备中时面底有一条进度，点了变「好了就开」。从第一帧起可点，Enter 等同点它（D4，见 `onWindowKeydown`）。
           D4：电台自动在手时结束的一局（或调谐抽屉的「手打结算后自动下一首」开着，Q10），面里从左往右铺一层 2.5 s 的倒数，走完自动开；任意键立即开，在页面上按一下指针取消（`autoNext`）。
           真人打完、开关关着的一局照旧不自动推进。有意偏离官方，见 #87（官方结算页从不自己离开，`ResultsScreen.cs:395`、`:505`）。 -->
      {#if nextRoam !== undefined}
        {@const nextLabel = nextRoamLabel(nextRoam)}
        {@const nextMods = nextRoamModsHint(nextRoam)}
        <button
          type="button"
          class="bottom-button bb-next"
          data-testid="results-next-roam"
          data-phase={nextRoam.phase}
          disabled={nextRoam.phase === 'waiting'}
          aria-label={nextMods === null ? nextLabel : `${nextLabel} (${nextMods})`}
          use:hoverClickSounds={{ set: 'button', enabled: nextRoam.phase !== 'waiting', tag: 'results-next-roam' }}
          use:osuAnimatedButton
          data-countdown={$autoNextProgress === null ? undefined : 'running'}
          onclick={goNextRoam}><span class="bb-face">{#if $autoNextProgress !== null}<span class="bb-countdown" data-testid="results-next-roam-countdown" style:transform={`scaleX(${$autoNextProgress})`} aria-hidden="true"></span>{/if}<span class="bb-bar" aria-hidden="true"></span><span class="bb-hover" aria-hidden="true"></span>{#if nextRoam.phase === 'preparing' || nextRoam.phase === 'waiting'}<span class="bb-progress" class:is-indeterminate={nextRoam.progress === null} style:width={nextRoam.progress === null ? undefined : `${Math.round(nextRoam.progress * 100)}%`} aria-hidden="true"></span>{/if}<span class="bb-content"><svg class="bb-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 3 8 8 2.5 13Z M8 3 13.5 8 8 13Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round" /></svg><span class="bb-label" data-testid="results-next-roam-label">{nextLabel}</span>{#if nextMods !== null}<span class="bb-mods" data-testid="results-next-roam-mods">{nextMods}</span>{/if}</span></span></button
        >
      {/if}
    </div>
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
   * 本页的统计面板与页脚里的长度一律 `calc(var(--u) * 单位数)`（#17 PR-B 的判决层与数据带用设计稿像素 `--k`，见 `.verdict` 的注释）：有官方常量的写出处；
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
    overflow: hidden;
    pointer-events: none;
  }

  /* #17 PR-2：背景极慢地推近：20 s 从 1.0 到 1.04，OutSine（本仓补的，方案 2.3；只动 transform，合成器上跑）。 */
  .rs-push {
    position: absolute;
    inset: 0;
    /* 自成一层，推近只走合成。模糊（`BackgroundImageLayer` 的 `.bg-stage` 上的 filter）画进它里面那个 `will-change: transform` 的视差层，
     * 视差层的光栅不随祖先缩放重做，所以推近不会每帧重算模糊。 */
    will-change: transform;
    animation: results-push-in 20s cubic-bezier(0.61, 1, 0.88, 1) both;
  }

  @keyframes results-push-in {
    from {
      transform: scale(1);
    }
    to {
      transform: scale(1.04);
    }
  }

  /* 压暗：一层均匀的平涂（`--surface-0` 的 55%），不用渐变。左上的谱面楔与总分直接压在背景上，两块面板自己有 88% 的底，
   * 所以背景只要整体压到读得清；封面在面板之间与上方透出来。静止，不动。 */
  .rs-scrim {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--surface-0) 55%, transparent);
  }

  /* 次级文字四档（light1-4）：`--ov-*` 公式给的 40% 饱和在结算页的冷相上会读成紫，这里把它们覆盖成石墨文字阶（`--text-*`，docs/design-system.md「文字」）。
   * 写在 `main` 自己身上：`--ov-*` 的公式也声明在这个元素上（`:root, [data-theme]`），本规则的特异度更高所以生效；子组件继承它。
   * 不写进 app.css 的 `[data-theme='results']`：`designTokensSync` 按「同名令牌只声明一次」比两份令牌文件。 */
  main {
    --ov-light1: var(--gray-200);
    --ov-light2: var(--text-secondary);
    --ov-light3: var(--text-muted);
    --ov-light4: var(--text-muted); /* 轴标签、端点时间一类要读的小字：>= 4.5:1（`--text-tertiary` 只有 3.75:1，不给要读的字） */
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

  /* #17 PR-2：全屏不用硬阴影。全站默认的 0.06em 硬阴影（`app.css` 的 `:where(*)`）在官方的深色底板上看不出来，在本页的渐变字、斜切小卡上是一道错位黑影（方案 1.4）。 */
  main :global(*) {
    text-shadow: none;
  }

  /* 两侧 20 = 官方 `StatisticsPanel.SIDE_PADDING`（`StatisticsPanel.cs:35`，`latest-20261126`；10a2 起，旧钉点是 30）；上 12、下 32 是本仓值。
   * 展开统计时成绩卡贴这条左内距（官方 `ResultsScreen.cs:455` 的 `MoveToX(StatisticsPanel.SIDE_PADDING)`），所以卡的停靠位置随它变成 20u。 */
  .results-scroll {
    position: relative;
    min-height: 0;
    overflow-y: auto;
    /* #17 PR-2：V2 的面板贴着屏幕左上排（`ArgonSkin.cs:296-302`），不留滚动区内距；底部留 20 给最后一行格子与页脚之间。 */
    padding: 0 0 calc(var(--u) * 20);
    /* #17 PR-B：V8 设计稿的 1 像素（1280 × 720 下 1 u ≈ 0.889 px，所以 1 设计稿像素 = 1.125 u）。 */
    --k: calc(var(--u) * 1.125);
  }

  /* 10a2：统计面板不再有自己的滚动容器（官方 `StatisticsPanel.cs:147-151`，commit 49ebb6e 去掉了 `OsuScrollContainer`），项目超出时随结算页的滚动区滚。
   * #136：滚动条并入全站细条（`src/app.css`「全站细滚动条」）。46g（D288）原先在这里照官方 `OsuScrollbar` 画 10 单位宽的滑块（`OsuScrollContainer.cs:32`、`:103`），
   * 所有者要求全站统一成很细的纯色条，偏离与官方出处记在全站那一节。 */

  /* #17 PR-B：V8 版式。长度单位 `--k` = 1 个设计稿像素（设计稿 1280 × 720，工具栏 40、页脚 50）= 1.125 个官方单位（1280 × 720 下 u ≈ 0.889 px）。
   * 判决层（谱面楔、评级牌 + 总分、右上本地成绩卡）从滚动区顶起排，下半屏两块面板贴滚动区底；位置都按设计稿量（距滚动区顶 / 底）。窗口比 16:9 窄时 u 由宽度决定，整体等比缩小。 */
  .verdict {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .verdict > :global(*) {
    pointer-events: auto;
  }

  /* 谱面楔（设计稿 left 0、top 52 → 距滚动区顶 12，宽 576）：背景层斜切、左边伸出屏外，右缘一道 3 宽的评级色；文字直立。 */
  .bm-wedge {
    position: absolute;
    top: calc(var(--k) * 12);
    left: 0;
    box-sizing: border-box;
    /* 窄屏（设计宽度 < 1020）右上的卡左缘在 576 以内，楔让出卡的 420 + 24 的缝。 */
    width: min(calc(var(--k) * 576), calc(100% - var(--k) * 444));
    padding: calc(var(--k) * 13) calc(var(--k) * 46) calc(var(--k) * 13) calc(var(--k) * 32);
    text-align: left;
    will-change: opacity, transform;
  }

  .bm-bg {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--k) * -36);
    right: 0;
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
    border-right: calc(var(--k) * 3) solid var(--rank-colour);
    background: color-mix(in srgb, var(--ov-background6) 88%, transparent);
    box-shadow: var(--shadow-lg);
    transform: var(--shear-skew);
  }

  .bm-in {
    position: relative;
    min-width: 0;
  }

  .bm-title {
    margin: 0;
    font-family: var(--font-family-display);
    font-size: calc(var(--k) * 25);
    font-weight: var(--font-weight-bold);
    line-height: 1.12;
    letter-spacing: -0.02em;
    color: var(--ov-content1);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  .bm-sub {
    display: flex;
    align-items: center;
    gap: calc(var(--k) * 8);
    margin-top: calc(var(--k) * 5);
    font-size: calc(var(--k) * 12);
    color: var(--ov-light1);
    white-space: nowrap;
    min-width: 0;
    overflow: hidden;
  }

  .bm-sep {
    color: var(--ov-light4);
  }

  .info-version {
    font-weight: var(--font-weight-bold);
    color: var(--ov-content1);
  }

  .info-artist,
  .info-creator {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .info-mods {
    display: inline-flex;
    gap: calc(var(--k) * 6);
  }

  .played-on {
    margin: calc(var(--k) * 4) 0 0;
    font-size: calc(var(--k) * 11);
    color: var(--ov-light3);
  }

  /* #87 D5：电台标签：左缘一道斜切色条（漫游的主色）+ 一行小字，标明这一页的统计只算手打段（混合）或整局是自动。不画框、不发光。 */
  .radio-runs {
    display: flex;
    flex-wrap: wrap;
    column-gap: calc(var(--k) * 16);
    margin: calc(var(--k) * 8) 0 0;
  }

  .radio-run {
    display: flex;
    align-items: center;
    gap: calc(var(--k) * 8);
    margin: 0;
    color: var(--text-primary);
    font-size: calc(var(--k) * 12.5);
    font-weight: var(--font-weight-semibold);
  }

  .radio-run-bar {
    flex: none;
    width: calc(var(--k) * 4);
    height: calc(var(--k) * 14);
    background: var(--accent);
    transform: var(--shear-skew);
  }

  /* #87 D5：不算数的评级（电台自动接过手的一局不入库）：牌褪成灰。 */
  .hero-plate.is-unranked {
    filter: grayscale(1);
    opacity: 0.55;
  }

  /* 斜切小牌（星级、模式、mods）：底层斜切，字直立。 */
  .sh-pill {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: none;
    padding: calc(var(--k) * 2) calc(var(--k) * 9);
    font-size: calc(var(--k) * 11);
    font-weight: var(--font-weight-bold);
    line-height: 1.2;
  }

  .sh-pill::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-badge);
    background: var(--pill-bg, var(--ov-background4));
    transform: var(--shear-skew);
  }

  .sh-pill > span {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .sub-ruleset {
    padding-inline: calc(var(--k) * 7);
  }

  .sub-ruleset > span {
    width: calc(var(--k) * 15);
    height: calc(var(--k) * 15);
  }

  .info-stars-icon {
    display: inline-block;
    margin-right: 0.3em;
  }

  .sh-pill-mod {
    color: var(--ov-content1);
  }

  .sh-pill-mod::before {
    background: color-mix(in srgb, var(--ov-background3) 92%, transparent);
  }

  .info-mods.is-none .sh-pill-mod {
    color: var(--ov-light2);
  }

  /* 判决（设计稿 left 32、top 176 → 距滚动区顶 136）：评级牌（高 104）、总分 86 / 700、准确率 32 与状态行、个人最佳增量条。没有框。 */
  .hero {
    position: absolute;
    top: calc(var(--k) * 136);
    left: calc(var(--k) * 32);
    display: flex;
    align-items: center;
    gap: calc(var(--k) * 22);
    text-align: left;
    will-change: opacity, transform;
  }

  .hero-plate {
    --plate-h: calc(var(--k) * 104);
    transform: translateY(calc(var(--k) * -8));
  }

  .hero-data {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 10);
  }

  .hero-line {
    display: flex;
    align-items: baseline;
    gap: calc(var(--k) * 20);
  }

  /* 总分：Manrope 粗体、等宽数字、白（V8；PR-2 的细体渐变字不用了）；七位以上按 7 / 位数缩小（`--score-scale`）。 */
  .total-score {
    margin: 0;
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 86 * var(--score-scale, 1));
    font-weight: var(--font-weight-bold);
    line-height: 0.88;
    letter-spacing: -0.03em;
    color: var(--ov-content1);
    white-space: nowrap;
  }

  .hero-acc-stack {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 2);
  }

  .hero-acc .stat-value {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--k) * 32);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    color: var(--ov-content1);
    white-space: nowrap;
  }

  .hero-status {
    font-size: calc(var(--k) * 12);
    font-weight: var(--font-weight-bold);
    letter-spacing: 0.03em;
    color: var(--rank-colour);
    white-space: nowrap;
  }

  /* 右上本地成绩卡（设计稿 right 0、top 52 → 距滚动区顶 12，宽 420）。 */
  .carousel-wrap {
    position: absolute;
    top: calc(var(--k) * 12);
    right: 0;
    width: calc(var(--k) * 420);
  }

  /* 下半屏两块面板（设计稿 left / right 28、bottom 12）：左「判定」占 46%，右「命中分析」占 54%，中间一条 28 宽的竖缝，封面从缝里透出来；两块各有自己的底，不并成一条。
   * 高度由两块里内容较高的那块定，两块等高（`align-items: stretch`），顶边与底边对齐。每块的底是同一个斜切 6° 的平行四边形，所以竖缝也是一条等宽的斜缝。
   * 比例的依据：左块最宽的是 mania 的 6 个判定列（最窄时每列约 76，放得下 5 位数计数），右块要并排放 176 宽的热力图与一条至少 300 宽的刻度条，
   * 所以左 552 / 右 648（1280 宽下）刚好两边都不挤；4:3 窗口按宽度等比缩小，比例不变。 */
  .panes {
    position: absolute;
    left: calc(var(--k) * 28);
    right: calc(var(--k) * 28);
    bottom: calc(var(--k) * 12);
    display: flex;
    align-items: stretch;
    gap: calc(var(--k) * 28);
  }

  .panes.is-solo {
    justify-content: flex-end;
  }

  .pane {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    min-width: 0;
    padding: calc(var(--k) * 16) calc(var(--k) * 26) calc(var(--k) * 18) calc(var(--k) * 30);
    text-align: left;
    will-change: opacity, transform;
  }

  .pane-left {
    flex: 46 1 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 12);
  }

  .pane-right {
    flex: 54 1 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    column-gap: calc(var(--k) * 26);
  }

  .panes.is-solo .pane-right {
    flex: 0 0 54%;
  }

  .pane-right.has-heat {
    grid-template-columns: calc(var(--k) * 212) minmax(0, 1fr);
  }

  /* 面板的底：深石墨平涂（没有渐变），左缘一道评级色竖条；整块斜切 6°，字不转（底在 `::before` 一类的独立层上，宿主与文字不变换）。 */
  .pane-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    border: 1px solid color-mix(in srgb, var(--ov-content2) 9%, transparent);
    border-left: calc(var(--k) * 4) solid var(--rank-colour);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--ov-background6) 88%, transparent);
    box-shadow: var(--shadow-lg);
    transform: skewX(-6deg);
    pointer-events: none;
  }

  .pane-hd {
    margin: 0;
    font-size: calc(var(--k) * 12);
    font-weight: var(--font-weight-bold);
    line-height: 1.2;
    color: var(--ov-content1);
  }

  /* 左：基础判定一列一格。 */
  .j-cols {
    flex: 1 1 auto;
    display: grid;
    grid-template-columns: repeat(var(--j-count), minmax(0, 1fr));
    gap: calc(var(--k) * 10);
  }

  /* 判定列多于 4（mania 的 6 列）：3 × 2，不让每列窄到放不下名字。 */
  .j-cols.j-many {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  /* 其余判定：贴面板底，两列一排，与上面的判定列隔一条发丝线。 */
  .sec-meters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(calc(var(--k) * 190), 1fr));
    gap: calc(var(--k) * 10) calc(var(--k) * 26);
    margin-top: auto;
    padding-top: calc(var(--k) * 12);
    border-top: 1px solid color-mix(in srgb, var(--ov-content2) 9%, transparent);
  }

  /* 右：热力图占左列，标题在上、图在下；图四周留余量给 Overshoot / Undershoot 的字（它们伸出圆外）。 */
  .rp-heat {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 8);
    min-width: 0;
  }

  .rp-heat-box {
    /* 左边留得最多：Undershoot 在圆的左下角，字从圆的辅线端点向左伸出约 36。 */
    padding: calc(var(--k) * 12) calc(var(--k) * 10) calc(var(--k) * 6) calc(var(--k) * 38);
  }

  .rp-main {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: calc(var(--k) * 14);
    min-width: 0;
  }

  .rp-catch {
    display: flex;
    flex-direction: column;
    gap: calc(var(--k) * 8);
  }

  .rp-combo {
    padding-top: calc(var(--k) * 10);
    border-top: 1px solid color-mix(in srgb, var(--ov-content2) 9%, transparent);
  }

  .db-note {
    margin: 0;
    font-size: calc(var(--k) * 11.5);
    line-height: 1.4;
    color: var(--ov-light2);
  }

  /* 窄于 17:10 时右上的卡会压到总分（七位总分 + 评级牌约 790 宽，加上卡的 420 要 1230 设计宽，即 17:10 以上才并排）：判决整块下移到卡的下面。
   * 下半屏也跟着换比例：窄屏下右块的热力图列收窄、左块让出 2%，其余判定缩小最小列宽，让两块在卡下方的余高里放得下。 */
  @media (max-aspect-ratio: 17/10) {
    .hero {
      top: calc(var(--k) * 222);
    }

    .pane-left {
      flex-grow: 44;
    }

    .pane-right {
      flex-grow: 56;
    }

    .pane-right.has-heat {
      grid-template-columns: calc(var(--k) * 176) minmax(0, 1fr);
    }

    .sec-meters {
      grid-template-columns: repeat(auto-fit, minmax(calc(var(--k) * 140), 1fr));
    }

    .rp-heat-box {
      padding-left: calc(var(--k) * 32);
    }

    .rp-catch :global(.catch-bars) {
      height: calc(var(--k) * 64);
    }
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

  /* #17 PR-2：Argon 页脚（官方 V2 `ArgonResultsFooter.cs`，落在全局 `ScreenFooter` 里）：与选歌页的 `.ss-footer` 同一根条：全宽、高 50 单位（`ScreenFooter.cs:39`）、
   * 整条底色 `--surface-2`；左下是共享的返回钮（`ScreenBackButton`，自己绝对定位），右边两个斜切按钮。度量变量写在本元素上（`footerVars`）。
   * 底栏自己淡入（官方 V1 `ResultsScreen.cs:403` 的 250 ms；PR-1 起只有它淡入）。 */
  .bottom-bar {
    /* 钉在第 2 行：#198 旧皮肤结算页的舞台跨两行（铺到屏底），底栏排在它后面、浮在它上面；本仓结算页本来就在第 2 行。 */
    grid-row: 2;
    grid-column: 1;
    position: relative;
    height: var(--ss-footer-h);
    background: var(--surface-2);
    animation: results-footer-in 250ms linear backwards; /* 淡入 250 ms，见上面 `@keyframes results-footer-in` */
  }

  /* 右边的按钮组：贴右缘（屏幕边距），间距 7（`:63` 的预览排法）。 */
  .bb-right {
    position: absolute;
    right: var(--ss-edge);
    bottom: var(--ss-edge);
    display: flex;
    gap: calc(var(--ss-u) * 7);
    height: var(--ss-footer-h);
  }

  /* 按钮：宽 150（`:99`、`:108`）、高 = 页脚高（`ShearedButton.DEFAULT_HEIGHT` 50）。按钮本身是透明的命中区，看得见的是斜切的 `.bb-face`。 */
  .bottom-button {
    width: calc(var(--ss-u) * 150);
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: calc(var(--ss-u) * 17);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  /* 斜切的按钮面（`ShearedButton`：`Shear = OsuGame.SHEAR`、圆角 7，`ShearedButton.cs:21`、`:92-100`），内容反斜回来（`.bb-content`）。
   * 按下缩到 0.75、松开 OutElastic 回弹，照 #80 起的 `OsuAnimatedButton` 反馈（`osuAnimatedButton.ts`）。 */
  .bb-face {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    overflow: hidden;
    border-radius: var(--radius-xs);
    box-shadow: var(--shadow-sm);
    background: var(--surface-4);
    color: var(--text-primary);
    transform: skewX(-11.3099deg);
    transition: transform 1000ms linear(0, 0.2718, 0.6464, 1, 1.25, 1.3641, 1.3535, 1.2574, 1.1249, 0.9999, 0.9115, 0.8711, 0.8749, 0.9088, 0.9556, 0.9998, 1.0311, 1.0453, 1.044, 1.032, 1.0154, 0.9997, 0.9887, 0.9836, 0.9841, 0.9883, 0.9942, 0.9997, 1.0036, 1.0053, 1.0052, 1.0036, 1.0016, 0.9996, 0.9982, 0.9976, 0.9976, 0.9981, 0.9988, 0.9995, 1);
  }

  .bb-content {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    transform: skewX(11.3099deg);
  }

  /* 底栏三钮统一：深石墨斜切底（`--surface-4`，悬停加白 0.1 层）+ 左侧 4 单位宽的实色斜切色条 + 文字后的静音快捷键提示（`footerHints.ts`）。
   * 色条区分三个动作：返回 = `--accent`（在 `ScreenBackButton` 的石墨变体里）、回放 = 评级牌 A 的绿、重试 = 评级牌 B 的蓝（本仓自选色值，不取官方 hex）。
   * 取代 #17 PR-2 的实色 Lime / Blue 整块底：整块实色压在石墨页脚上过重，与 V8 设计稿不符（观感 parity 照结构不照像素，官方按钮的结构、尺寸、动效不动）。 */
  .bb-bar {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: calc(var(--ss-u) * 4);
  }

  .bb-replay .bb-bar {
    background: var(--rank-plate-a);
  }

  .bb-retry .bb-bar {
    background: var(--rank-plate-b);
  }

  /* #87：Next 宽 220（多放一段 mods 缩写）；色条取漫游的主色。 */
  .bb-next {
    width: calc(var(--ss-u) * 220);
  }

  .bb-next .bb-bar {
    background: var(--accent);
  }

  .bb-next[data-phase='failed'] .bb-bar {
    background: var(--warning);
  }

  /* #87 D4：自动下一张的倒数：从左往右铺满斜切的面（同确认框「按住确认」的进度铺法，`ConfirmDialog.svelte` 的 `.progress`），色条与文字压在它上面。 */
  .bb-countdown {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--accent) 38%, transparent);
    transform-origin: left center;
    pointer-events: none;
  }

  /* #87：保存到曲库，宽 170 放得下「保存到曲库」；色条中性灰（不是主动作）。 */
  .bb-save {
    width: calc(var(--ss-u) * 170);
  }

  .bb-save .bb-bar {
    background: var(--text-tertiary);
  }

  .bb-save:disabled {
    cursor: default;
  }

  .bb-save:disabled .bb-face {
    color: var(--text-secondary);
  }

  /* 准备中：面底一条 3 单位高的进度（不定进度时来回走）。 */
  .bb-progress {
    position: absolute;
    left: 0;
    bottom: 0;
    height: calc(var(--ss-u) * 3);
    background: var(--accent);
    transition: width 200ms var(--ease-out-quint);
  }

  .bb-progress.is-indeterminate {
    width: 30%;
    animation: bb-progress-sweep 1.2s linear infinite alternate;
  }

  @keyframes bb-progress-sweep {
    from {
      transform: translateX(0);
    }
    to {
      transform: translateX(233%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .bb-progress.is-indeterminate {
      animation: none;
    }
  }

  .bb-mods {
    margin-left: calc(var(--ss-u) * 9);
    padding: 0 calc(var(--ss-u) * 5);
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    color: var(--text-secondary);
    font-size: calc(var(--ss-u) * 11);
    font-weight: var(--font-weight-semibold);
    line-height: calc(var(--ss-u) * 17);
    white-space: nowrap;
  }

  .bb-key {
    margin-left: calc(var(--ss-u) * 9);
    color: var(--text-muted);
    font-size: calc(var(--ss-u) * 11);
    font-weight: var(--font-weight-medium);
    text-transform: uppercase;
  }

  .bb-icon {
    flex: none;
    width: calc(var(--ss-u) * 17);
    height: calc(var(--ss-u) * 17);
    margin-right: calc(var(--ss-u) * 9);
  }

  .bottom-button:global(.pressed) .bb-face {
    transform: skewX(-11.3099deg) scale(0.75);
    transition: transform 2000ms linear(0, 0.2262, 0.4095, 0.5563, 0.6723, 0.7627, 0.8319, 0.884, 0.9222, 0.9497, 0.9688, 0.9815, 0.9898, 0.9947, 0.9976, 0.999, 0.9997, 0.9999, 1, 1, 1);
  }

  /* 悬停层：白 0.1、加色混合，500 ms OutQuint（`OsuAnimatedButton.cs:101-111`）。 */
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
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bottom-button:disabled {
    cursor: default;
  }

  /* 不可用：回到灰底，内容乘 Gray9（`OsuAnimatedButton.cs:96`）。 */
  .bottom-button:disabled .bb-face {
    background-color: var(--surface-4);
    background-image: none;
    filter: brightness(0.6);
  }

  .bottom-button:focus-visible {
    outline: none;
  }

  .bottom-button:focus-visible .bb-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* ---- #192 手机（竖屏与横屏）-------------------------------------------------------------------------------------------
   * 桌面的判决层是按 16:9 画布绝对定位的（谱面楔左上、本地成绩卡右上、两块面板贴底）。手机上放不下：竖屏谱面楔被挤成一个字宽、成绩卡与面板伸出屏外；
   * 横屏矮，贴底的两块面板往上长、盖住评级牌与总分。手机上判决层改成文档流，整块在滚动区里滚，什么都不叠、不裁：
   * 竖屏一列从上往下排（谱面楔 → 评级牌与总分 → 本地成绩卡 →「判定」→「命中分析」）；横屏两列（左：谱面楔、评级牌与总分；右：本地成绩卡），两块面板在下面照桌面并排。
   * 底栏去掉键盘快捷键提示（手机没有键盘）。 */
  main[data-phone-layout] {
    padding-bottom: var(--safe-bottom);
  }
  main[data-phone-layout] .verdict {
    position: relative;
    inset: auto;
  }
  main[data-phone-layout] .bm-wedge,
  main[data-phone-layout] .hero,
  main[data-phone-layout] .carousel-wrap,
  main[data-phone-layout] .panes {
    position: relative;
    inset: auto;
    width: auto;
  }
  main[data-phone-layout] .bb-key {
    display: none;
  }
  main[data-phone-layout] .bottom-bar :global([data-testid='results-back']) {
    height: max(var(--ss-footer-h), 44px);
  }
  main[data-phone-layout='landscape'] .verdict {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.8fr);
    column-gap: calc(var(--k) * 24);
    row-gap: calc(var(--k) * 18);
    padding: calc(var(--k) * 12) 0 calc(var(--k) * 6);
  }
  main[data-phone-layout='landscape'] .bm-wedge {
    grid-area: 1 / 1;
  }
  main[data-phone-layout='landscape'] .hero {
    grid-area: 2 / 1;
    /* 桌面的左距 32（斜切的评级牌左下角不出屏）。 */
    padding-left: calc(var(--k) * 32);
  }
  main[data-phone-layout='landscape'] .carousel-wrap {
    grid-area: 1 / 2 / span 2;
  }
  main[data-phone-layout='landscape'] .panes {
    grid-area: 3 / 1 / auto / -1;
    margin: 0 calc(var(--k) * 28);
  }
  main[data-phone-layout='portrait'] .verdict {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 10px 12px 6px 14px;
  }
  main[data-phone-layout='portrait'] .bm-wedge {
    padding: 10px 18px 10px 4px;
  }
  main[data-phone-layout='portrait'] .bm-bg {
    left: -24px;
  }
  main[data-phone-layout='portrait'] .bm-title {
    font-size: 21px;
  }
  main[data-phone-layout='portrait'] .bm-sub {
    flex-wrap: wrap;
    row-gap: 4px;
    font-size: 12px;
    white-space: normal;
  }
  main[data-phone-layout='portrait'] .played-on {
    font-size: 12px;
  }
  main[data-phone-layout='portrait'] .hero {
    gap: 14px;
    padding-left: 4px;
  }
  main[data-phone-layout='portrait'] .hero-plate {
    --plate-h: 84px;
    flex: none;
    transform: none;
  }
  main[data-phone-layout='portrait'] .hero-data {
    min-width: 0;
  }
  main[data-phone-layout='portrait'] .hero-line {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
  main[data-phone-layout='portrait'] .total-score {
    font-size: calc(48px * var(--score-scale, 1));
  }
  main[data-phone-layout='portrait'] .hero-acc .stat-value {
    font-size: 24px;
  }
  main[data-phone-layout='portrait'] .hero-status {
    font-size: 12px;
    white-space: normal;
  }
  main[data-phone-layout='portrait'] .panes {
    left: auto;
    right: auto;
    bottom: auto;
    flex-direction: column;
    gap: 14px;
  }
  main[data-phone-layout='portrait'] .pane-left,
  main[data-phone-layout='portrait'] .pane-right,
  main[data-phone-layout='portrait'] .panes.is-solo .pane-right {
    flex: none;
  }
  main[data-phone-layout='portrait'] .pane {
    padding: 14px 16px 16px 20px;
  }
  main[data-phone-layout='portrait'] .pane-bg {
    transform: skewX(-3deg);
  }
  main[data-phone-layout='portrait'] .pane-hd {
    font-size: 13px;
  }
  main[data-phone-layout='portrait'] .pane-right.has-heat {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 14px;
  }
  main[data-phone-layout='portrait'] .sec-meters {
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  }
  main[data-phone-layout='portrait'] .bb-right {
    gap: 4px;
  }
  main[data-phone-layout='portrait'] .bottom-button {
    width: max(calc(var(--ss-u) * 108), 72px);
    min-height: 44px;
    font-size: 15px;
  }
  main[data-phone-layout='portrait'] .bb-next {
    width: max(calc(var(--ss-u) * 150), 96px);
  }
</style>
