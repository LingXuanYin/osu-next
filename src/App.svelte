<script lang="ts">
  // 顶层路由：16 号票的三个屏幕（选歌 → 游玩 → 结算）。往其它票扩展时在这里加分支，
  // 具体屏幕之间只通过回调传数据，互不 import 对方的内部状态。
  //
  // ⚠️ **这个文件是"没人拥有"的接缝**：34 号票（选歌页）把 `backgroundBytes` 加进了
  // `onStart` 的载荷、37 号票（视频背景）把它加进了 `Gameplay` 的 props、31 号票（结算页）
  // 给 `Results` 加了 `mode`/`circleSize` —— 三张票各自都对，但**没有一张拥有本文件**，
  // 于是三条线在这里断开：`backgroundBytes` 是根没接上的电线，`Results` 拿不到 mode 就渲染不出
  // 判定明细/热力图。由 leader 在批次末统一接线（见 `.scratch/rebuild/README.md` 的批次计划）。
  //
  // **`mods` 是同一类断线里最危险的一根**（2026-09-13 接上）：选歌页的载荷里早就有 `mods`，这里
  // 一直没转给 `Gameplay`，于是**选歌页选中的任何 mod 都到不了游玩屏**——DT 不变速、Wind Up 不爬坡、
  // Accuracy Challenge 不判失败。HR/EZ 看起来是好的，只是因为选歌页当时自己先烤了一遍谱面。
  // 接线的同时必须把那一遍去掉：`applyModsToBeatmap` 不幂等（HR 反射两次等于没反射），
  // 约定是**选歌页传生谱面、`Gameplay` 按 `mods` 烤唯一一次**——回放重看走的也是这条约定。
  // `tests/mods-bake-once.spec.ts` 锁住它。
  import { onMount, tick, untrack } from 'svelte'
  import { textKeyEventOf, type KeyTargetLike } from './screens/textBoxKeys.ts'
  import { pressedKeysOf } from './screens/songSelectKeys.ts'
  import SongSelect from './screens/SongSelect.svelte'
  import Gameplay from './screens/Gameplay.svelte'
  import { warmModeRenderer } from './modes/registry.ts'
  // 16b：游玩前过渡屏（官方 `PlayerLoader`）与它对 `Gameplay` 的放行闸、扫频。
  import PlayerLoader from './screens/loader/PlayerLoader.svelte'
  import { radioAutoAtStart } from './screens/radioAuto.ts'
  import { createStartGate, type StartGate } from './screens/loader/startGate.ts'
  // 16d：重开经过过渡屏、每次新建一局，重试次数由这里数（官方 `PlayerLoader.cs:554-556` 的 `restartCount`）。
  import { retryCountAfterRestart } from './screens/gameplayMenu.ts'
  import { releaseLoaderSweep } from './screens/loader/loaderSweep.ts'
  import Results from './screens/Results.svelte'
  // 05b 号追加票：启动 Intro + 主菜单——首屏从选歌页换成"加载 → Intro → 主菜单"（票面验收 1/8）。
  import Intro from './screens/menu/Intro.svelte'
  import MainMenu from './screens/menu/MainMenu.svelte'
  // 05e 号票：全站唯一的 logo（片头、主菜单、选歌页、过渡屏共用，各屏只登记占位）。
  import SharedLogo from './screens/sharedLogo/SharedLogo.svelte'
  // 50h：背景栈视差的 amount 随当前屏（官方 `OsuScreenStack.setParallax`）。
  import { screenBackgroundParallax } from './screens/background/parallax.ts'
  import { setBackgroundParallaxAmount } from './screens/background/parallaxDriver.ts'
  import type { Beatmap } from './beatmap/types.ts'
  import { getArchiveFile, type BeatmapArchive } from './beatmap/osz.ts'
  import type { ResultsBeatmapInfo } from './screens/resultsTypes.ts'
  import { resultsBeatmapInfoOf } from './screens/resultsBeatmapInfo.ts'
  import { starRatingCacheKey } from './screens/songSelectStarRating.ts'
  import { beatmapDifficultyCache, calculateStarRatingForDisplay } from './shell/beatmapDifficultyCache.ts'
  import type { ModeRulesetScoreState } from './modes/types.ts'
  import type { RulesetId } from './beatmap/types.ts'
  import { applyModsToBeatmap } from './mods/applyModsToBeatmap.ts'
  import { hasSilverRankMod } from './scoring/rank.ts'
  import type { Replay } from './replay/types.ts'
  // 22i：这一局 mod 的设置值随开局材料一路传给过渡屏、`Gameplay`、结算页的星级键与重试；看回放时取回放携带的。
  import { deserializeSelectedModSettings, type SelectedModSettings } from './mods/modSettings.ts'
  import { modRulesetOf, isArcadeMode, type PlayModeId } from './modes/playMode.ts'
  // #160: arcade sessions (Trace, Dash, ...): play mode, score store and replay routing.
  import type { ArcadeModeId } from './arcade/core/types.ts'
  import { arcadeFieldOf, scoreStoreFor } from './arcade/scores/arcadeScoreStore.ts'
  import { arcadeConsumesKey, arcadeGreatWindowMs } from './arcade/shell/gameplayArcade.ts'
  import { starModsFor } from './arcade/shell/songSelectArcade.ts'
  // #160 S3: roam starts in the toolbar's arcade mode; arcade runs only move the roam stream on.
  import { playMode as currentPlayMode } from './arcade/shell/playModeStore.ts'
  import { syncActiveModsToArcade } from './arcade/core/mods.ts'
  import { roamResultsHandoff, roamStartPlan } from './arcade/shell/roamArcade.ts'
  import { scoreStore, saveScore } from './scores/scoreStore.ts'
  import { failedScoreInput } from './scores/failedScoreInput.ts'
  import { statsUnavailableMessage, statsUnavailableMessageCountsStored, type ScoreDetail } from './scores/scoreDetail.ts'
  import { resolveDetailStarRating } from './scores/detailStarRating.ts'
  import type { StoredScoreRecord } from './scores/types.ts'
  import { loadLeaderboardHistory } from './scores/gameplayLeaderboardHistory.ts'
  import { library } from './storage/library.ts'
  import { roamCache, setSource } from './roam/appRoamCache.ts'
  import { jukeboxResumeReading, leaveRoam, roamPlayStarting, roamRadio, takeRoamStartPress } from './roam/appRadio.ts'
  import { radioTrackId } from './roam/radio.ts'
  import type { RoamResumeFacts, RoamResumeJukebox } from './roam/resumeFromRadio.ts'
  import { handOffHiddenResultsToRadio } from './roam/hiddenResultsRadio.ts'
  import { radioRunStorable, resultsStateForRun, type RadioRunSummary } from './roam/humanSegmentStats.ts'
  // 46e：重试也是一次游玩，要写最近游玩时间——用选歌页 `start()` 同一个标记函数、写同一条记录（见 `handleResultsRetry`）。
  import { lastPlayedStore, markPlayed } from './storage/libraryFlags.ts'
  // 38 号修复轮：全局工具栏 / 点唱机 / 统一通知通道——`App.svelte` 是这三者唯一的挂载点（壳层，
  // 不是某一屏内部的局部组件，draft `12-shell-navigation.md` §2.1 的推论）。上一轮从未真正挂进
  // 这个文件（核实方证伪 #8：leftUnwired 清单第一条），本轮补上。
  import Toolbar from './shell/Toolbar.svelte'
  import { phoneLayout, touchTargets } from './shell/phoneLayout.ts'
  import { rulesetDisabledFor } from './shell/rulesetSelector.ts'
  import ScreenDim from './shell/ScreenDim.svelte'
  import { anyBlockingOverlay, subscribeBlockingOverlays } from './shell/blockingOverlays.ts'
  import { INITIAL_TOOLBAR_VISIBILITY, hideToolbar, menuStageToolbarStep, showToolbar, toggleToolbarByUser, type MenuStage, type ToolbarStep, type ToolbarVisibility } from './shell/toolbarVisibility.ts'
  import NotificationTray from './shell/NotificationTray.svelte'
  import FileDropOverlay from './shell/FileDropOverlay.svelte'
  import { appImportFlow, setImportPlayingState } from './storage/appImportFlow.ts'
  import { onLocalLibraryChanged } from './storage/localLibraryChanged.ts'
  import { jukeboxTracksFromLibrary } from './screens/jukeboxTrack.ts'
  import SettingsScreen from './settings/SettingsScreen.svelte'
  import OffsetWizard from './settings/OffsetWizard.svelte'
  // 41：首次运行向导（流程规则在 `firstRunSetup.ts`，界面在 `FirstRunSetup.svelte`）。
  import FirstRunSetup from './shell/FirstRunSetup.svelte'
  import { CHANNEL_CAPS } from './channel/platform.ts'
  import { createFirstRunSetup } from './shell/firstRunSetup.ts'
  // 335：分包加载失败的刷新提示沿用确认框（`ConfirmDialog`）的样式与按钮，不另起组件；识别在 `engine/chunkLoadFailure.ts`。
  import ConfirmDialog from './scores/ConfirmDialog.svelte'
  import { hasOngoingImportCard } from './storage/importFlow.ts'
  import { isChunkLoadFailure } from './engine/chunkLoadFailure.ts'
  // 32b 号票：FPS 表全局挂一次（票面第 2 条"在任何画布宿主之外"，官方 `OsuGame.cs:210`/`:1161`
  // 全局挂载 `FrameworkFpsDisplay`）——不进 `Gameplay.svelte` 内部，跨屏幕常驻，
  // `Gameplay.svelte` 的渲染主循环喂同一个 `globalFpsCounter` 单例（见 `fpsCounter.ts` 头注释）。
  import FpsMeter from './settings/FpsMeter.svelte'
  import { globalFpsCounter } from './settings/fpsCounter.ts'
  // Ctrl+F11 帧统计叠层（官方 FrameStatisticsDisplay 的浏览器版，见 `perf/frameStatistics.ts` 头注释）。
  import FrameStatisticsOverlay from './perf/FrameStatisticsOverlay.svelte'
  import { cycleFrameStatisticsMode } from './perf/frameStatisticsStore.ts'
  import { jukebox } from './shell/jukebox.ts'
  import { resultsTrack } from './screens/results/resultsTrack.ts'
  import { createResultsTrackExits, handOffIfEnteringResults, wireResultsTrack } from './screens/results/resultsTrackWiring.ts'
  import { previews, subscribeLocalSetIds } from './mirror/appMirror.ts'
  import { syncJukeboxToLibrary } from './shell/jukeboxLibrarySync.ts'
  import { registerBeatFrameProperties } from './shell/beatSync.ts'
  import { physicalKeyFromKeyboardEvent } from './settings/inputEvents.ts'
  import { MODIFIER_KEYS, type PhysicalKey } from './settings/keybinds.ts'
  import { getSetting, setSetting } from './settings/store.ts'
  import { SETTINGS_SCHEMA } from './settings/schema.ts'
  import { getLive, isPanelOpen, pushError, pushInfo, setNotificationsProcessing, setPanelOpen, subscribeLive, subscribePanelOpen, togglePanel } from './shell/notifications.ts'
  import { peekPresentRequest, presentRequestKeepsOverlays, subscribePresentRequests } from './shell/presentBeatmap.ts'
  import { startPresentAfterDownload } from './mirror/appPresent.ts'
  import RoamStage from './screens/roam/RoamStage.svelte'
  import { existingAppRoam, saveRoamSetToLibrary, recordRoamTripResult, resetRoamTrip, roamSessionAlive, setRoamPresentHandler, setRoamSessionAlive, subscribeRoamSessionAlive } from './roam/appRoam.ts'
  import { backTargetAfterPlay, libraryDifficultyOf, roamHookApplies, roamSaveStateOf, tripResultOf, type PlayOrigin, type RoamSaveState } from './screens/roam/roamStageModel.ts'
  import { SetArchiveCache } from './screens/songSelectArchiveCache.ts'
  import { syncActiveModsToRuleset } from './mods/activeMods.ts'
  import { get } from 'svelte/store'
  import { RoamStrings } from './i18n/strings/roam.ts'
  import type { NextPhase } from './roam/session.ts'
  import type { NextRoamView } from './screens/results/nextRoam.ts'
  import { activeModsStore } from './mods/activeMods.ts'
  // 32c 第一阶段：设置抽屉的浮层门、推屏、尺寸与焦点（纯函数在各自模块，见其头注释）。
  import { drawerMustCloseFor, jukeboxSideOverlayClosures, type SideOverlayStates, notificationsProcessingFor, offsetWizardBlockedFor, overlayActivationDisabledFor, setOverlayOpen } from './shell/overlayGate.ts'
  import type { GameplayPlayState } from './screens/gameplayPlayState.ts'
  import { settingsPushTarget, stepSettingsPush } from './settings/settingsDrawerMotion.ts'
  import { DRAWER_RASTER_QUIET_MS, cancelDrawerGhost, prewarmDrawerFocus, prewarmDrawerFrame, prewarmDrawerLayout, prewarmDrawerRaster, slideDrawer } from './settings/drawerAnimator.ts'
  import { startUiSamplePrewarm } from './audio/ui/uiSamplePrewarm.ts'
  import { focusableWithin } from './settings/drawerFocus.ts'
  import { OFFICIAL_TOOLBAR_UNITS, screenUnits, setToolbarShownFraction, stageFit, toolbarShownFraction } from './design/screenUnits.ts'
  import { outQuint } from './design/officialEasing.ts'
  import { createGlobalHandlers } from './shell/globalHandlers.ts'
  import { dispatchGlobalKey, resolveDispatchBindings } from './shell/globalActions.ts'
  import { rulesetConsumesKey } from './shell/gameplayKeyOwnership.ts'
  import { altScrollVolumeBlockedAt, applyVolumeWheel, hasScrollableAncestor, volumeController } from './shell/volumeShell.ts'
  import { isGlobalAltScroll, observeVolumeSettings, type WheelScreen } from './shell/volumeControl.ts'
  import VolumeOverlay from './shell/VolumeOverlay.svelte'
  import OnScreenDisplay from './shell/OnScreenDisplay.svelte'
  import ModeFitBanner from './platform/ModeFitBanner.svelte'
  import { screenWakeLock } from './platform/screenControls.ts'
  import MenuCursor from './shell/MenuCursor.svelte'
  import { cursorDisplay } from './shell/menuCursorService.ts'
  import {
    currentSkin,
    cycleSkin,
    getImportedSkinName,
    getSelectedSkinId,
    getSkinDisplayName,
    getSkinList,
    isSkinRestored,
    restoreCurrentSkin,
    selectRandomSkin,
    setSkinApplyDeferred,
  } from './skin/currentSkin.ts'
  // 32b 号票：音量三档/失焦淡出的单例桥接——`schema.ts` 头注释"只在应用启动壳层读一次灌入单例、
  // 随后订阅单例变更"，见 `audioSettingsBridge.ts` 头注释。
  import { startAudioSettingsBridge } from './audio/audioSettingsBridge.ts'
  import { audioManager } from './audio/AudioManager.ts'
  import { playTrackCache } from './audio/playTrackCache.ts'
  import { uiSounds } from './audio/ui/uiSounds.ts'
  import { exitSoundPlays, type ExitNavigation, type ExitScreen } from './screenExitSounds.ts'
  // 32b 号票：设置变更提示（OSD）——官方 `OnScreenDisplay`/`TrackedSettingToast`，见 `osd.ts` 头注释。
  import { osdChannel, startTrackedSettingToasts } from './settings/osd.ts'
  import { ignoreReportedStorageFailure } from './storage/kvStore.ts'
  import { hasAutoplayMod } from './mods/automationMods.ts'
  import { t } from './i18n/index.ts'
  import { errorText } from './i18n/localizedError.ts'
  import { AppStrings } from './i18n/strings/app.ts'
  import { FirstRunStrings } from './i18n/strings/firstRun.ts'

  import type { BackgroundImage } from './screens/background/BackgroundImageLayer.svelte'
  import { resultsTimingOf } from './screens/results/resultsTimingWindow.ts'
  import type { MapTimeline } from './screens/results/comboTimeline.ts'

  /** 99：结算页的背景图（键 = 背景文件名 + 字节数，与过渡屏的背景替身同一个写法）；没有背景文件 / 取不到字节时 `null`，结算页画兜底渐变。 */
  function resultsBackgroundOf(beatmap: Beatmap, bytes: Uint8Array | null | undefined): BackgroundImage | null {
    return bytes ? { key: `${beatmap.backgroundFile ?? ''}|${bytes.byteLength}`, bytes } : null
  }

  type PlayContext = {
    /** **生谱面**，未烤 HR/EZ——见文件头注释。 */
    beatmap: Beatmap
    audioBytes: ArrayBuffer
    backgroundBytes: Uint8Array | null
    mods: readonly string[]
    /** 22i：`mods` 的设置值（没有条目的 mod 取默认）。看回放时是回放携带的那份。 */
    modSettings?: SelectedModSettings
    /** 29 号票：这份难度的身份哈希，供 `handleFinish` 落库；重看时不需要（不产生新记录），
     *  留空即可。 */
    beatmapMd5?: string
    /** 29 号票：非空 = 这局是从排行榜标签点开的重放。 */
    replay?: Replay
    /** 第四修复轮第 0 步（28b 打击音修复轮需要）：这局所在的完整谱面集归档——`SongSelect.svelte`
     *  的 `onStart`/`onWatch` 调用点作用域里已经 `loadArchive()` 过，原样带过来交给
     *  `<Gameplay archive={...}>`（`samplePlayer.setBeatmap({archive, mode})` 读谱面自带的自定义
     *  打击音样本）。`null` = 取不到归档（理论上不该发生，`SongSelect.svelte` 自己在拿不到归档时
     *  已经提前 `startError`/`watchError` 拦下，不会走到这里）。 */
    archive?: BeatmapArchive | null
    /** 修复轮：核实方证伪 #5——`Gameplay.svelte` 原先用 `meta.version`/`meta.mode` 反查
     *  `archive.difficulties`（猜"同名难度"），但官方 `BeatmapImporter.cs:155-161` 那处
     *  按 `DifficultyName` 匹配的代码只用于迁移 collection 引用，不是导入去重、也不构成
     *  "难度名在集内唯一"的约束——用它反查是脆弱的。`SongSelect.svelte` 的 `onStart`/`onWatch`
     *  本就手上有精确键 `difficultyFilename`（`archive.difficulties` 的 map key），原样带过来。 */
    difficultyFilename?: string
    /** 16b（裁定 R8）：autoplay 的接缝，原样转给 `Gameplay`。22g 起入口是 `mods` 里有 AT（面板里选的，或选歌页 Ctrl+Enter 照官方
     *  `SoloSongSelect.cs:103-125` 追加的），`beginPlay` 据此推出这一项；这里仍可显式传（结算页的「回放」重开 autoplay 局）。过渡屏只读 `mods`。 */
    autoplay?: boolean
    /** 46h 修复轮 B（裁定 5）：看已存成绩的回放时，那条成绩的游玩时间，记进 `lastPlay`，结算页显示它。实况与 autoplay 不传。
     *  来源有两条：选歌页菜单「观看回放」（`SongSelect` 的 `onWatch` 直接带来）；点卡片进成绩详情页后按「回放」（`handleOpenScore` 把 `record.playedAt` 记进 `lastPlay`，`handleResultsWatchReplay` 再传回来）。
     *  27：也传给 `Gameplay`，回放横幅的日期读它（官方 `ReplayPlayer.cs:117-120` 的 `Score.ScoreInfo.Date`）；没有时 `Gameplay` 取挂载时刻。 */
    playedAt?: number
    /** #160: the arcade mode this run plays the beatmap in (any source mode); not given = the official ruleset of the beatmap. */
    arcadeMode?: ArcadeModeId
  }

  /** **第三修复轮 gap3**：官方全局唯一的 `Bindable<WorkingBeatmap>`（`Beatmap.Value`）的等价物——
   *  "刚打的是哪个具体难度"这份身份不属于任何一个屏幕，属于壳层（本文件），跨 `SongSelect`
   *  的挂载/卸载持续存在。退出游玩回到选歌页时原样传回去（`initialSelection` prop），
   *  `SongSelect.svelte` 据此恢复选中行/详情面板/点唱机三者一致，不再退回集合的代表难度
   *  （核实方证伪第二轮 refuted：probe P1 抓到的"退出后误选 NormalDiff"）。 */
  let lastSelection = $state<{ setId: string; difficultyFilename: string } | null>(null)

  type Screen =
    // 05b 号追加票：启动 Intro（一次性前置状态，与主菜单的两态状态机平行，见
    // `.scratch/rebuild/drafts/12-shell-navigation.md` §2.2）与主菜单本身。
    | { name: 'intro' }
    | { name: 'menu' }
    // 43s：`arrival` 是进入选歌页的方式，对应官方 `SongSelect.cs` 的 `OnEntering`（`:663-669`，从主菜单推进来）与
    // `OnResuming`（`:671-689`，从游玩 / 结算退回来）——两者对音轨的处理不同（`SongSelect.svelte` 的 `onMount`）。
    // `lastSelection` 当不了这个信号：它跨挂载保留，从主菜单进入时也不为空。
    | { name: 'select'; arrival: 'enter' | 'resume' }
    // #87 PR-C：漫游台（主菜单 Play → Roam），选歌页的同级屏。官方没有漫游，有意偏离官方，见 #87。
    | { name: 'roam' }
    // 16b：`phase`——`'loader'` = 过渡屏在前（`Gameplay` 已挂载或即将挂载、闸住起播）；`'playing'` = 已放行。
    // 工具栏 / 通知 / 设置浮层 / 全局快捷键按**相位**判断，不再按 `name === 'play'`：官方首次进入过渡屏不隐藏浮层（`PlayerLoader.cs:59`）。
    | ({ name: 'play'; phase: 'loader' | 'playing' } & PlayContext)
    // 结算页要按模式决定展示哪些统计面板（catch 什么都不展示、osu! 才有热力图），
    // 热力图还要用 circleSize 换算命中点的相对位置 —— 两者都只有开局时的谱面知道，
    // 所以随 `play` 一起记下来、结算时原样交给 `Results`。
    | {
        name: 'results'
        state: ModeRulesetScoreState
        /** #160: the play mode (an arcade id for arcade runs; their source mode is in the stored record). */
        mode: PlayModeId
        circleSize: number
        /** 29 号票顺带补上的既有缺口：`Results` 早就接受这个 prop（银色 SH/XH 评级），此前
         *  一直没人传、恒为默认值 false。HD/FL 两个 mod 本身还没有任何票据实现（选歌页 mod
         *  面板目前只暴露 EZ/HR/HT/DC/DT/NC 六个），现阶段恒为 false，是面向"HD/FL 落地之后
         *  自动生效"的正确接线，不是死代码。 */
        hasHiddenOrFlashlight: boolean
        /** 38 号修复轮核实方证伪 #7：结算页 beatSync 的节拍源是"刚打完的这份谱面"（draft
         *  `12-shell-navigation.md` §2.8），不是点唱机当前在播的曲目。`handleFinish` 里从仍然
         *  持有的 `screen.beatmap`（生谱面）摘出来，见其头注释。 */
        controlPoints?: Beatmap['controlPoints']
        /** 46e：成绩卡的谱面信息（标题、艺术家、谱师、难度名），取自 `beatmap.metadata`。 */
        beatmapInfo: ResultsBeatmapInfo
        /** 46e：本局 mods（缩写）。 */
        mods: readonly string[]
        /** 46e：本局在该模式、该组 mods 下的星级（缓存里有就取；没有 = `null`，结算页显示「—」）。 */
        starRating: number | null
        /** 46e：这一局能否重看（录下了回放，或是重看 / autoplay 进入的，裁定 8）。回放本身不进 `screen`，见 `lastPlay`。 */
        canWatchReplay: boolean
        /** 46g（D290）：是否播准确率圈与评级字母的入场时间线。官方 `ResultsScreen.cs:184-187` 的 `shouldFlair = player != null && !Score.User.IsBot`：从游玩或非 autoplay 的回放进来才播。 */
        playTimeline: boolean
        /** 46h（裁定 5）：游玩时间（epoch 毫秒），成绩面板底部显示「游玩于 …」。实况局是进结算页时取的那一刻，与落库的 `playedAt` 是同一个值；看回放（排行榜点开、结算页「回放」）是那条成绩记下的日期；autoplay 不传，不显示（见 `handleFinish`）。 */
        playedAt?: number
        /** #17 PR-3：这一局难度的身份哈希（同 `beatmapMd5` 落库用的那个），结算页据此取同谱面的其他本地成绩与判断个人最佳。没有哈希的局不传。 */
        beatmapMd5?: string
        /** 99：这一局谱面的背景图（官方结算页继承 `ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`）。 */
        background?: BackgroundImage | null
        /** 30 号票：这是从排行榜点开的成绩详情页（不是刚打完的结算页）——没有「重试」。 */
        detail?: true
        /** #50 D2：详情页上的是官方榜点开的 osu! 成绩（没有「回放」钮）。 */
        onlineScore?: true
        /** #87 D5：电台自动接过手的漫游一局（混合 / 纯自动），结算页的标签与手打段的物件数。真人局与别的局不带。 */
        radioRun?: { readonly kind: 'mixed' | 'auto' | 'human'; readonly humanJudged: number; readonly total: number; readonly rewound?: boolean; readonly resumed?: boolean }
        /** #87 D4：结算页「下一张漫游谱面」走倒数、走完自动开（`keepAuto`：下一局电台自动开着）。不带 = 不倒数。 */
        autoNext?: { readonly keepAuto: boolean }
        /** 30 号票：详情页没法重新模拟这条成绩时的说明（`statsUnavailableMessage`），`Results` 在统计区显示它、不显示靠命中事件算出的统计。 */
        statsUnavailable?: string
        /** 48o：这条成绩存了判定计数（官方 `ScoreInfo.Statistics`）：`statsUnavailable` 有值时判定计数照常显示、只有靠命中事件的统计换成说明。 */
        judgementCountsStored?: boolean
        /** #17 PR-B：结算页数据带的时间轴（全曲连击条，谱面时间）与 300 判定窗（偏差刻度条）。没有谱面（详情页读不到谱面）时不传。 */
        mapTimeline?: MapTimeline | null
        greatWindowMs?: number | null
      }

  // 05b 号追加票：首屏从选歌页换成 Intro（票面验收 1："首次加载先放 Intro，然后落到只有 logo
  // 的 Initial 态；同一会话里再回主菜单不再放 Intro；刷新页面会再放"）。`introPlayed` 是普通的
  // 组件实例变量而非 `$state`——`App.svelte` 是应用根组件，整个页面生命周期内只会被实例化一次
  // （不会被重新挂载），效果等价于模块级标记：随整页刷新自然重置（新的一次 `App.svelte` 实例化），
  // 同一次会话内 `handleToolbarHome` 等路径切回 `'menu'` 不会重新经过这段初始化逻辑，因此不需要
  // 参与响应式或持久化到任何存储。
  let introPlayed = false
  let screen = $state<Screen>(introPlayed ? { name: 'menu' } : { name: 'intro' })

  // #159：游玩屏（含过渡屏）在前台时保持亮屏，离开就放掉（`platform/screenControls.ts`；没有 API 或被拒时什么都不做）。
  $effect(() => {
    screenWakeLock.setWanted(screen.name === 'play')
  })
  // #159 第 2 节：模式与设备不合的提示条在选歌页、漫游台与开局前的过渡屏上看得到（主菜单上从不出现，不碰许可证归属块）。
  const modeFitBannerActive = $derived(screen.name === 'select' || screen.name === 'roam' || (screen.name === 'play' && screen.phase === 'loader'))

  // #73：换屏（去选歌页、进游玩、回首页…）时谱面列表的卡片试听整条停掉，点唱机按先前状态还原（官方 `PreviewTrackManager.StopAnyPlaying` 的收起时机，
  // `OsuFocusedOverlayContainer.cs:163`；换屏本身官方没有对应——浮层挂在屏幕栈之外——这是票面 #73 的要求）。没有试听时是空操作。
  // 按 `$derived` 的名字触发：同名屏幕重新赋值（主菜单上再点「首页」）不算换屏，不误停试听。
  const screenName = $derived(screen.name)
  $effect(() => {
    void screenName
    // #87：漫游台上的试听归漫游电台管（缓冲时顶着完整曲目，`src/roam/radio.ts`）；离开漫游由下面的 `leaveRoam` 停掉。
    untrack(() => {
      if (screenName !== 'roam') previews.stop()
    })
  })

  // #91 的 `setSongSelectActive` 在 `listingOpen` 声明之后（它读 `listingOpen`，`$effect.pre` 在创建时同步跑一次，放在声明之前会撞暂时性死区）。

  function handleIntroComplete(): void {
    introPlayed = true
    screen = { name: 'menu' }
    triggerGameWideFlash()
  }

  // 05e（D319）：主菜单进选歌页时，主菜单不立即卸载——官方 `MainMenu.OnSuspending`（`MainMenu.cs:361-380`）的退场动画与选歌页的进场并行，
  // 屏幕栈先 suspend 旧屏、再 push 新屏，旧屏留到栈把它移出。本仓让主菜单留在原处（`exiting`，不接收输入），走完它最长的一段（约 1000 ms，
  // `menuExitTimeline.ts`）再由它自己通知卸载；选歌页立即挂载，两屏并存。`menuInstance` 变化会重建主菜单（从选歌页回首页时它必须是新实例）。
  let menuLeaving = $state(false)
  let menuInstance = $state(0)

  // ---- #87 漫游会话：游玩开局 / 结算的钩子与结算页的 Next ----------------------------------------------------------------------
  // 会话「存活」只在内存里（`roam/appRoam.ts`）：▶ 或 Next 开局时立起，Solo、「结束漫游」、刷新落下。只有存活时才接这两个钩子、结算页才有 Next；
  // 没打开过漫游时 `existingAppRoam()` 是 `null`，这里什么也不做、不发请求（31 spec「启动、选歌零请求」）。
  let roamAlive = $state(roamSessionAlive())
  $effect(() => subscribeRoamSessionAlive(() => (roamAlive = roamSessionAlive())))
  let roamNext = $state<{ phase: NextPhase; progress: number | null }>({ phase: 'none', progress: null })
  /** 点了 Next、还在等（预下载没好、或要现下）。 */
  let roamNextWaiting = $state(false)
  $effect(() => {
    if (!roamAlive) return
    const roam = existingAppRoam()
    if (roam === null) return
    const read = (): void => void (roamNext = roam.session.nextPhase())
    read()
    return roam.session.subscribe(read)
  })

  /** 放行那一刻（`handleLoaderRelease`）：会话按这一局是不是 playing 卡决定预下载下一张（引擎 `onGameplayStarted`）。
   *  实况局与 Autoplay 局都接，看回放不接（`roamHookApplies`）：只接实况局时 AT 局永远不前进（#87）。 */
  function roamGameplayStarted(): void {
    if (!roamSessionAlive() || screen.name !== 'play' || !roamHookApplies(lastPlay?.kind)) return
    existingAppRoam()?.session.onGameplayStarted({ md5: screen.beatmapMd5 ?? '', beatmapId: screen.beatmap.metadata.beatmapId, mods: [...screen.mods] })
  }

  /** 进结算页（`handleFinish`）：是 playing 卡就前进一格、写历史、补新卡（引擎 `onResults`）。实况局与 Autoplay 局都前进；
   *  本趟的平均准确率只记漫游台开的实况局（AT 的准确率不是玩家的）。 */
  /** #87：返回会话记完这一局的 Promise（Q12 的后台电台等它，游标前进之后在播的才是下一张）；不记时是 null。
   *  电台自动接过手的一局（`run.everAuto`）不进本趟平均准确率（准确率不是玩家的，Q9）；历史记 `assisted`（带手打段）或 `auto`（D5）。
   *  #120：本趟 N 首与巡航记录只算人亲手打完的局（`tripResultOf`）：结束时自动在手的一局（含 Autoplay 局）历史里标 `endedUnderAuto`，不计数、不列出。 */
  function roamResults(md5: string, beatmapId: number, mods: readonly string[], accuracy: number, run: RadioRunSummary | undefined, arcadeMode: ArcadeModeId | undefined): Promise<void> | null {
    if (!roamSessionAlive() || !roamHookApplies(lastPlay?.kind)) return null
    // #160 S3：街机局只让卡离开流（Next、在播照常前进）；不写历史结局、不进本趟平均：漫游的画像、历史、巡航记录只读官方局。
    if (roamResultsHandoff(arcadeMode) === 'advanceOnly')
      return existingAppRoam()?.session.onResults({ md5, beatmapId, mods: [...mods], untracked: true }).catch((error: unknown) => console.error('[roam] recording the result failed', error)) ?? null
    const endedUnderAuto = lastPlay?.kind !== 'live' || run?.endedUnderAuto === true || run?.kind === 'auto'
    if (playOrigin === 'roam' && lastPlay?.kind === 'live') {
      const tripResult = tripResultOf(run, accuracy)
      if (tripResult !== undefined) recordRoamTripResult(tripResult)
    }
    const assisted = run?.kind === 'mixed' && run.human !== null ? { humanJudged: run.human.humanJudged, total: run.human.total, humanAccuracy: run.human.accuracy } : undefined
    const outcome = run === undefined || run.kind === 'human' ? undefined : run.kind === 'mixed' ? ('assisted' as const) : ('auto' as const)
    return (
      existingAppRoam()
        ?.session.onResults({ md5, beatmapId, mods: [...mods], ...(outcome === undefined ? {} : { outcome }), ...(assisted === undefined ? {} : { assist: assisted }), ...(endedUnderAuto ? { endedUnderAuto: true } : {}) })
        .catch((error: unknown) => console.error('[roam] recording the result failed', error)) ?? null
    )
  }

  /** #87：漫游里选了 AT 的一局改成实况局、电台自动开着（`startRoamPlay` 置位；重试、重开沿用；每次漫游开局重新定）。 */
  let roamInitialAuto = $state(false)
  /** #87 D4：结算页的倒数（电台自动在手时结束的一局）开的下一张也让电台自动开着。`handleRoamNext` 置位，`startRoamPlay` 一进门就取走（取走即清，
   *  且只在结算页上取走时算数），没开成（下载失败、取消、离开结算页）由 `handleRoamNext` 收尾时清掉。 */
  let roamNextKeepsAuto = false
  /** #135：这一局是从漫游台的「开始游玩」开的，按下那一刻点唱机的读数（`startRoamPlay` 取来，第一次放行时用掉；重开、结算页「下一张」都没有）。 */
  let roamResumePress: { readonly onlineSetId: number; readonly jukebox: RoamResumeJukebox } | null = null
  /** #135：放行那一刻交给 `Gameplay` 的接续材料（`roamRadio.resume` 读）；不是漫游台开的第一次放行为 `null`。 */
  let roamResumeFacts: RoamResumeFacts | null = null

  async function handleRoamNext(opts?: { readonly keepAuto: boolean }): Promise<void> {
    const roam = existingAppRoam()
    if (roam === null || roamNextWaiting) return
    roamNextWaiting = true
    roamNextKeepsAuto = opts?.keepAuto === true
    try {
      const result = await roam.session.next()
      if (result === 'failed') roamNext = { phase: 'failed', progress: null }
    } catch (error) {
      console.error('[roam] next failed', error)
    } finally {
      roamNextWaiting = false
      roamNextKeepsAuto = false
    }
  }

  /** 结算页的 Next：会话存活、且是刚打完的结算页（不是成绩详情页）才有。mods 取选歌页当前选的那一组（开局实际用的就是它）。 */
  const nextRoamView = $derived.by((): NextRoamView | undefined => {
    if (!roamAlive || screen.name !== 'results' || screen.detail) return undefined
    const phase = roamNextWaiting ? 'waiting' : roamNext.phase === 'none' ? 'ready' : roamNext.phase
    return { phase, progress: roamNext.progress, mods: $activeModsStore.acronyms }
  })

  /** #87：主菜单 Play 子菜单的 Solo：手动进选歌页，漫游会话随之结束（方案 §3.3；▶ 开局经信箱也走 `handleMenuPlay`，那条路径不结束会话）。 */
  function handleMenuSolo(): void {
    setRoamSessionAlive(false)
    handleMenuPlay()
  }

  /** #87 PR-C：主菜单 Play 子菜单的 Roam（键 R）：离开主菜单、进漫游台（选歌页的同级屏；主菜单照进选歌页那样播完退场再卸载）。新的一趟从这里算起。
   *  先收起谱面列表与点唱机浮层（同进选歌页时屏幕切走，浮层不该留在新屏上）。 */
  function openRoam(): void {
    toolbarRef?.closeListing()
    toolbarRef?.closeJukeboxPopover()
    resetRoamTrip()
    // #192：选歌页空库的「去漫游」也走这里。主菜单的退场只在从主菜单出发时才有；选歌页与漫游台同级，离开它照「首页」那样退出栈（当前屏先播完退场再卸载）。
    if (screen.name === 'menu') menuLeaving = true
    if (screen.name === 'select') {
      selectExiting = selectInStack
      selectInStack = false
      selectCovered = false
    }
    screen = { name: 'roam' }
  }

  /** #87 PR-C：漫游台的返回（Esc、左下「返回」）：回主菜单，会话随之结束（结算页不再有 Next、游玩中不再预下载）。 */
  function handleRoamBack(): void {
    setRoamSessionAlive(false)
    playOrigin = 'select'
    handleToolbarHome().catch(ignoreReportedStorageFailure)
  }

  // ---- #87 PR-C：漫游的开局不经选歌页，直接进过渡屏 -----------------------------------------------------------------------------
  /** 这一局（以及它的重试、结算页 Next）是从哪一屏开的：离开游玩 / 结算时据此回漫游台或选歌页（`backTargetAfterPlay`）。 */
  let playOrigin = $state<PlayOrigin>('select')
  /** 漫游开局读归档用的单份缓存（同选歌页的 `SetArchiveCache`：最多一集）。 */
  // #87：漫游开的那一集可能在漫游缓存里（不在谱面库），按 id 读一集一律经 `setSource`（先库、再缓存）。
  const roamArchives = new SetArchiveCache({ readRaw: async (setId) => (await setSource.rawOf(setId))?.data ?? null })
  /** #87：漫游缓存里正在玩 / 结算页上的那一集钉住（LRU 不淘汰它）；离开游玩与结算时松开。 */
  let roamPlayPin: number | null = null
  function setRoamPlayPin(onlineSetId: number | null): void {
    if (roamPlayPin === onlineSetId) return
    if (roamPlayPin !== null) roamCache.unpin(roamPlayPin, 'playing')
    roamPlayPin = onlineSetId
    if (onlineSetId !== null) roamCache.pin(onlineSetId, 'playing')
  }
  /** #87：漫游台开的这一局是哪个在线集合（暂停菜单与结算页的「保存到曲库」读它）；不是漫游开的局为 `null`。 */
  let roamPlayOnline = $state<number | null>(null)
  $effect(() => {
    if (screen.name !== 'play' && screen.name !== 'results')
      untrack(() => {
        setRoamPlayPin(null)
        roamPlayOnline = null
      })
  })
  // 保存按钮的状态要跟着谱面库与漫游缓存走（存完变「已在曲库」）。只在有漫游局时订阅：没开过漫游的会话不读缓存。
  let roamLibraryIds = $state<ReadonlySet<number>>(new Set())
  let roamCacheIds = $state<ReadonlySet<number>>(new Set())
  let roamSavingIds = $state<ReadonlySet<number>>(new Set())
  $effect(() => {
    const online = roamPlayOnline
    if (online === null) return
    const read = (): void => {
      roamCacheIds = roamCache.ids()
      roamSavingIds = roamCache.saving(online) ? new Set([online]) : new Set()
    }
    read()
    const offCache = roamCache.subscribe(read)
    const offLocal = subscribeLocalSetIds((ids) => (roamLibraryIds = ids))
    return () => {
      offCache()
      offLocal()
    }
  })
  const roamSaveView = $derived<RoamSaveState | undefined>(
    roamPlayOnline === null ? undefined : roamSaveStateOf(roamPlayOnline, roamLibraryIds, roamCacheIds, roamSavingIds.has(roamPlayOnline)),
  )
  function handleRoamSave(): void {
    const online = roamPlayOnline
    if (online === null) return
    // 游玩中（暂停菜单）点的：导入等游玩闸门，到结算才跑。
    void saveRoamSetToLibrary(online).then((result) => {
      if (result === 'failed') void pushError(t(RoamStrings.saveFailed))
    })
  }
  let roamStarting = false

  /**
   * 引擎的 `present`（`roam/appRoam.ts` 的 `setRoamPresentHandler`）：库里那一集已经在了（下载、导入由引擎做完），认出那张难度，
   * 用当前选中的 mods 直接进 `PlayerLoader`。官方没有「不经选歌页开局」，有意偏离官方，见 #87：漫游要一键开局。
   * 取材料与校验照选歌页的 `start(row)`：归档、难度、非零物件、音频；mods 先转到这张难度的模式（官方 `OsuGameBase.cs:743-756`）；最近游玩照写。
   */
  async function startRoamPlay(librarySetId: string, target: { beatmapId: number; md5: string }): Promise<void> {
    // #87 D4：结算页倒数开的这一局电台自动开着（同步取走：引擎的 `present` 同步调到这里，`handleRoamNext` 收尾才清）。
    // 只认结算页上开的局：下一张还在下载时玩家离开结算页、从漫游台或巡航记录「再玩一次」自己开局（不等下载，比 `handleRoamNext` 收尾早），那一局是真人局。
    const keepAuto = roamNextKeepsAuto && screen.name === 'results'
    roamNextKeepsAuto = false
    // #135：漫游台按下「开始游玩」那一刻的点唱机读数，每次漫游开局都取走（集合号对得上才用，见下面）。
    const press = takeRoamStartPress()
    roamResumePress = null
    if (roamStarting || screen.name === 'play') return
    roamStarting = true
    try {
      const meta = await setSource.metaOf(librarySetId)
      const entry = meta ? libraryDifficultyOf(meta.sets, target.beatmapId, target.md5) : undefined
      if (!entry) {
        pushError(t(RoamStrings.playFailed))
        return
      }
      const archive = await roamArchives.full(librarySetId)
      const materials = archive ? await loadPlayMaterials(archive, entry.difficultyFilename) : null
      if (!archive || !materials || materials.beatmap.hitObjects.length === 0) {
        pushError(t(RoamStrings.playFailed))
        return
      }
      // #160 S3：工具栏选的是街机模式时，这一局用它开（mods 转到宿主 osu! 并裁到街机白名单，同选歌页）。
      const startPlayMode = get(currentPlayMode)
      if (isArcadeMode(startPlayMode)) syncActiveModsToArcade()
      else syncActiveModsToRuleset(entry.mode)
      const { acronyms, settings } = get(activeModsStore)
      // #87 D5：漫游的一局「最近游玩」不在开局写，在结算时只给真人打完的一局写（`handleFinish`）：电台自动接过手的、没打完就退出的不算玩过。
      // #87：漫游里选了 AT（没有 CN）：去掉 AT 开实况局，电台自动开着（随时按击打键接手）。CN 照旧是 autoplay 的一局。
      // 结算页倒数开的下一张（`keepAuto`）同样开着电台自动。#160 S3：街机局没有电台自动，AT 照旧是 autoplay 的一局（`roamStartPlan`）。
      const plan = roamStartPlan(startPlayMode, acronyms, keepAuto)
      roamInitialAuto = plan.initialAuto
      const runMods = plan.runMods
      // 结算页 Next 开下一局时屏幕还在结算页：先把结算页的音轨交出去（同结算页「重试」走的那一条，`handleResultsRetry`）。
      if (screen.name === 'results') playScreenExitSound({ kind: 'makeCurrent', target: 'player' })
      roamPlayStarting() // #87：结算页上点唱机换过去的在播卡不再在后台跟会话
      playOrigin = 'roam'
      setRoamSessionAlive(true)
      setRoamPlayPin(roamCache.onlineIdOf(librarySetId))
      roamPlayOnline = roamCache.onlineIdOf(librarySetId) ?? (entry.beatmapSetId > 0 ? entry.beatmapSetId : null)
      roamResumePress = press !== null && press.onlineSetId === roamPlayOnline ? press : null
      await handleStart({
        ...materials,
        mods: runMods,
        modSettings: settings,
        beatmapMd5: entry.beatmapMd5,
        setId: librarySetId,
        difficultyFilename: entry.difficultyFilename,
        archive,
        arcadeMode: plan.arcadeMode,
      })
    } catch (error) {
      console.error('[roam] starting the beatmap failed', error)
      pushError(t(RoamStrings.playFailed))
    } finally {
      roamStarting = false
    }
  }
  onMount(() => {
    setRoamPresentHandler((librarySetId, o) => void startRoamPlay(librarySetId, { beatmapId: o.beatmapId, md5: o.md5 }))
    return () => setRoamPresentHandler(null)
  })

  function handleMenuPlay(): void {
    // 官方 `MainMenu.loadSongSelect()`（`MainMenu.cs:486`）：`this.Push(new SoloSongSelect())`，新实例走 `OnEntering`。
    menuLeaving = true
    selectExiting = false // 251：上一个实例的退场还没走完就再进来，它随 `selectInstance` 换掉（官方新推一个 `SoloSongSelect`）。
    selectInstance++
    selectInStack = true
    screen = { name: 'select', arrival: 'enter' }
  }

  // 129：选歌页在屏幕栈里的生命周期（官方 osu-framework `ScreenStack` 的 suspend / resume）。
  // 选歌页 → 过渡屏 / 游玩 → 结算页 → 选歌页这条栈内往返，选歌页一直是同一个实例：别的屏在前时它挂起（`suspended`：`SongSelect.cs:691-695` `OnSuspending` 300 ms OutQuint 淡出，
  // 之后不画、不接输入、全局监听与帧循环都停），回来时恢复（`:671-689` `OnResuming`），不重建。只有离开到主菜单（工具栏「首页」、选歌页的返回）时退出、卸载：
  // 官方 `menu.MakeCurrent()` 把选歌页退出栈（`OsuGame.cs:1186-1191`），从主菜单再进是新实例（`handleMenuPlay` 的 `selectInstance++`）。
  // `selectInStack` = 选歌页此刻在栈里（当前，或被游玩 / 结算盖着）。
  let selectInStack = $state(false)
  let selectInstance = $state(0)
  /** 129：结算页 → 选歌页时结算页的退场淡出还在播（`Results` 的 `onExited` 落下）；选歌页已经恢复，但等它走完再露面（`SongSelect` 的 `covered` 头注释）。 */
  let selectCovered = $state(false)
  /** 251 / A-04：选歌页刚退出栈（回主菜单），还在播它的退场（官方 `OnExiting` 300 ms OutQuint 淡出，`SongSelect.cs:701-703`）；它走完调 `onExited` 才卸载。
   *  只在离开时选歌页就是当前屏时才有：被游玩 / 结算盖着的选歌页早已淡到看不见，直接卸载。 */
  let selectExiting = $state(false)
  /** 251 / B-N2：按了返回、还在播退场的过渡屏所属的那一份游玩屏（`handleLoaderBack`）。此时 `screen` 已经是选歌页，过渡屏的属性从这里取。 */
  let retiringLoader = $state<Extract<Screen, { name: 'play' }> | null>(null)
  /** 游玩屏那一支的数据来源：当前是游玩屏就是它，否则是还在退场的过渡屏（没有则不挂那一支）。 */
  const playView = $derived(screen.name === 'play' ? screen : retiringLoader)
  /** #134：过渡屏这一局开局时输入归电台自动（与 `Gameplay` 的 `roamRadio` 同一组事实：漫游的实况局、`roamInitialAuto`）：过渡屏不等窗口焦点，
   *  窗口在别处时电台照样连播。手打局照旧等。 */
  const loaderRadioAutoAtStart = $derived(
    playView !== null &&
      radioAutoAtStart({
        roam: playOrigin === 'roam' && playView.replay === undefined,
        watching: playView.replay !== undefined || playView.autoplay === true,
        mods: playView.mods,
        initialAuto: roamInitialAuto,
      }),
  )

  function handleMenuSettings(): void {
    openSettings()
  }

  // 39c-manage 修复轮 1（leader 裁定 2026-09-23 item 1）：`onMount` 里启动时发起的那次
  // `restoreCurrentSkin()` 存在这里，`handleStart`/`handleWatch` 切到游玩屏之前 await 它，见下方
  // `awaitSkinRestoreBeforePlay`。不是 `$state`——纯内部时序协调用的局部变量，不需要参与响应式。
  let skinRestorePromise: Promise<void> | null = null

  // 300：设置页维护动作改了谱面库之后，点唱机的队列跟着库走（主菜单、工具栏打开设置时选歌页没挂载，这里是队列唯一的更新途径）。
  // 「在库里」以字节为准（raw）：有字节才能播。两边都是异步读库：点唱机只读一次 raw 键集合，选歌页要读完库才重设队列，正常是点唱机先落定。
  // 反过来时，被删的那首会失去当前曲目（音频照常播完），下一首仍然正常。
  // 队列是整座库：除了删除（设置页的维护动作，`onLocalLibraryChanged`），导入与下载（`appImportFlow` 的导入报告）也触发同一次同步，把新集合追加进队列（`readTracks` → `addMissing`）。
  onMount(() =>
    syncJukeboxToLibrary({
      player: jukebox,
      readSetIds: async () => new Set(await library.raw.keys()),
      readTracks: jukeboxTracksFromLibrary,
      subscribe: (listener) => {
        const offLibrary = onLocalLibraryChanged(listener)
        const offImport = appImportFlow.subscribe(() => listener())
        return () => {
          offLibrary()
          offImport()
        }
      },
    }),
  )

  // `restoreCurrentSkin()` 内部两段读取各自有自己的 try/catch，外层只有 `finally`，不会 reject
  // （见 `currentSkin.ts` 该函数实现）——这里不需要再包一层 try/catch。但 IndexedDB 打开阶段理论上
  // 可能真正卡死（例如连接被另一个标签页的 versionchange 事务挡住，永不 resolve），加一个超时
  // 兜底，不让整个游玩入口被无限期卡住；正常路径（毫秒级）不会撞到这个超时。
  const SKIN_RESTORE_AWAIT_TIMEOUT_MS = 3000

  async function awaitSkinRestoreBeforePlay(): Promise<void> {
    if (!skinRestorePromise) return
    await Promise.race([skinRestorePromise, new Promise<void>((resolve) => setTimeout(resolve, SKIN_RESTORE_AWAIT_TIMEOUT_MS))])
  }

  // 230：启动时就把节拍的两个逐帧属性登记掉（`registerBeatFrameProperties`，全站只登记一次）。原先第一次 `attachBeatSync`（冷启动后第一次打开设置抽屉、结算页或加载屏）才登记，
  // `CSS.registerProperty` 会让整份文档的样式整体失效：远端 trace 里第一次点「设置」的点击任务里多出一次约 1300 个元素的整树样式重算（约 18 ms），帧里随后还有 1600 多个对象的整树布局（约 15 ms）。
  // 在组件初始化时登记，文档里几乎还没有元素，这笔账近似为零。
  registerBeatFrameProperties()

  // ---- 38 号修复轮：设置覆盖层 ------------------------------------------------------------
  // `SettingsScreen` 是一个覆盖层而不是 `screen` 联合体里的一个分支——官方 `SettingsOverlay` 本身
  // 就是叠在当前屏幕之上的浮层（不是替换 `ScreenStack` 里的当前屏），这里照同一个结构：不管
  // 当前在选歌页还是结算页，打开设置都不需要先记一份"要回到哪个屏幕"再手动切回去，关掉浮层就
  // 自动回到原来那个 `screen`（因为 `screen` 本身从未被替换过）。
  let settingsOpen = $state(false)

  // ---- 32c 第一阶段：设置抽屉（照官方 SettingsPanel 贴左）-----------------------------------------
  // 开合：打开时记下焦点（关闭后还给它，票面验收）。开抽屉不动通知托盘（2c 裁定：官方互斥藏的是通知面板，托盘是
  // toast 层，开抽屉时收起它等于抽屉开着时所有提示都看不见）。抽屉开着时点工具栏的通知按钮，见 `handleToolbarNotifications`。
  // 关闭后焦点归位。
  let settingsOpener: HTMLElement | null = null
  let settingsDrawerEl: HTMLElement | null = $state(null)

  function openSettings(): void {
    if (settingsOpen || offsetWizardOpen || firstRunState.open) return
    settingsOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    settingsOpen = true
  }

  // ---- 09b：偏移向导（独立整屏，从设置 → 音频 → 偏移调整进入）----------------------------------------
  // 与设置抽屉同一种挂法：叠在当前屏幕之上、不替换 `screen`（过渡屏、选歌页、结算页都不会被卸载，关掉向导就回到原来的样子）。
  // 开着时：屏幕隔离（190 `stageBlocked`：aria-hidden + 焦点守卫 + 指针挡板）、工具栏收起、过渡屏不放行（`mainMenuOverlayOpen`）、屏幕热键让位（浮层门）。进入时收起抽屉，关闭（确认、取消、返回）后把抽屉再打开，
  // 回到设置里能看到刚写入的值。
  let offsetWizardOpen = $state(false)

  function openOffsetWizard(): void {
    if (offsetWizardOpen || offsetWizardBlocked) return
    settingsOpen = false
    offsetWizardOpen = true
  }

  function closeOffsetWizard(): void {
    if (!offsetWizardOpen) return
    offsetWizardOpen = false
    openSettings()
  }

  // ---- 41：首次运行向导（叠在主菜单之上的浮层，与偏移向导同一种挂法：不替换 `screen`）----
  // 规则（何时弹、不在主菜单时先回去、中途关掉发通知、走完才翻设置）在 `firstRunSetup.ts`，那里的表是官方 `FirstRunSetupOverlay` / `WizardOverlay` 的逐条对应；
  // 这里只接壳层的真东西：设置单例、回主菜单、收回主菜单按钮行、通知通道。
  // 开着时：屏幕隔离（190 `stageBlocked`：aria-hidden + 焦点守卫 + 指针挡板）、工具栏收起（官方 `ReturnToOsuLogo` 之后工具栏是收起的）、过渡屏不放行（`mainMenuOverlayOpen`）、屏幕热键让位（浮层门）、设置抽屉不能打开。
  let mainMenuRef = $state<{ returnToOsuLogo: () => void } | null>(null)
  const firstRun = createFirstRunSetup({
    // 小红书小工具版：向导的导入与谱面列表都用不了，不弹。
    showFirstRunSetup: () => CHANNEL_CAPS.firstRunWizard && getSetting(SETTINGS_SCHEMA.showFirstRunSetup),
    markDone: () => setSetting(SETTINGS_SCHEMA.showFirstRunSetup, false),
    returnToMainMenu: () => void handleToolbarHome().catch(ignoreReportedStorageFailure),
    returnToOsuLogo: () => mainMenuRef?.returnToOsuLogo(),
    notifyResume: (onActivate) => void pushInfo(t(FirstRunStrings.resumeNotification), { onActivate }),
  })
  let firstRunState = $state(firstRun.state)
  $effect(() => firstRun.subscribe((next) => (firstRunState = next)))

  // ---- 190：浮层开着时背景屏幕的隔离（原先是 `.screen-stage` 的 `inert`）--------------------------------------
  // `inert` 的切换让整棵舞台子树重算样式（主菜单 / 选歌页 / 游玩过渡屏，80–550 个元素），换成与 139 / 186 同一套等价做法：
  //   读屏——舞台 `aria-hidden`；指针——模板里的全屏透明挡板（`.stage-blocker`）；键盘焦点——下面两个 effect：打开时把落在舞台里的焦点移走，
  //   开着期间焦点又进舞台（Tab 走进来、脚本聚焦）就送到浮层里。设置抽屉自己的守卫（下面「焦点留在抽屉里」）已经覆盖抽屉，这里补偏移向导与首次运行向导。
  // 官方没有对应物（官方浮层的 `BlockNonPositionalInput` 只挡输入，没有可访问性树）。
  let stageEl: HTMLElement | null = $state(null)
  // #76：通知面板是焦点浮层（官方 `NotificationOverlay`，`OsuFocusedOverlayContainer`：开着时挡住屏幕的非位置输入，`BlockScreenWideMouse` 压暗并挡指针），开着时同样隔离背景屏幕。
  let notificationPanelOpen = $state(isPanelOpen())
  $effect(() => subscribePanelOpen((open) => (notificationPanelOpen = open)))
  const stageBlocked = $derived(settingsOpen || offsetWizardOpen || firstRunState.open || notificationPanelOpen)
  $effect(() => {
    if (!stageBlocked) return
    const active = document.activeElement
    if (active instanceof HTMLElement && stageEl?.contains(active)) active.blur()
  })
  $effect(() => {
    if (settingsOpen || !(offsetWizardOpen || firstRunState.open)) return
    const wizardSelector = offsetWizardOpen ? '[data-testid="offset-wizard"]' : '[data-testid="first-run-setup"]'
    const onFocusIn = (e: FocusEvent): void => {
      const target = e.target
      if (!stageEl || !(target instanceof HTMLElement) || !stageEl.contains(target)) return
      const wizard = document.querySelector<HTMLElement>(wizardSelector)
      const to = wizard ? (focusableWithin(wizard)[0] ?? wizard) : null
      if (to && to !== target) to.focus({ preventScroll: true })
      else target.blur()
    }
    document.addEventListener('focusin', onFocusIn, true)
    return () => document.removeEventListener('focusin', onFocusIn, true)
  })
  // 向导只在主菜单（不含它退场中的那一段）上弹；启动屏期间只记下请求，到了主菜单再弹。
  $effect(() => firstRun.setLocation(screen.name === 'intro' ? 'startup' : screen.name === 'menu' && !menuLeaving ? 'menu' : 'elsewhere'))

  /**
   * #76 第二步的「浏览谱面列表」：向导收起（没走完，照官方发「点击继续」通知），等工具栏解除 `blocked` 之后打开谱面列表。
   * 顺序不能反：向导开着时工具栏是 `blocked`，列表一开就会被它当场关掉（`Toolbar.svelte` 的 `blocked` effect）。
   */
  function browseListingFromWizard(): void {
    firstRun.hide()
    void tick().then(() => toolbarRef?.openListing())
  }

  // 设置页「运行设置向导」：官方 `firstRunSetupOverlay?.Show()`（`QuickActionSettings.cs:44`），设置面板随即让位。
  function runSetupWizard(): void {
    void closeSettings()
    firstRun.show()
  }

  async function closeSettings(): Promise<void> {
    if (!settingsOpen) return
    settingsOpen = false
    await tick()
    const opener = settingsOpener
    settingsOpener = null
    if (opener?.isConnected) opener.focus()
  }

  function toggleSettings(): void {
    if (settingsOpen) void closeSettings()
    else openSettings()
  }

  // 进出场（`SettingsPanel.cs:175-209`）：滑动 600 ms、透明度 300 ms，都是 OutQuint，每次都从当前位置出发（123）。
  // 抽屉常驻（官方 `SettingsOverlay` 也是常驻、只 Show / Hide，分区只加载一次）：第一次打开才挂载，之后关了再开只播动画，滚动位置与搜索词都留着。
  // 动画在 `drawerAnimator.ts`：读出此刻位置、起两条 Web Animation。旧的 `{#if}` + `in:` / `out:` 在出场中途重开会复用节点并从 0 重播，入场中途关会先跳到终点。
  let settingsMounted = $state(false)
  /** 抽屉当前该不该是「展开」：与 `settingsOpen` 同步，只是第一次打开要等 DOM 挂上之后才翻，动画才有起点。传给 `SettingsScreen` 的 `open`。 */
  let settingsShown = $state(false)
  $effect(() => {
    const want = settingsOpen && !overlaysDisabled
    if (!want) {
      settingsShown = false
      return
    }
    settingsMounted = true
    let cancelled = false
    void tick().then(() => {
      if (!cancelled) settingsShown = true
    })
    return () => {
      cancelled = true
    }
  })
  // `settingsShown` 一翻，就把抽屉动画到对应终态。挂载后的第一次（还是收起）不起动画，只有真的翻面才起。
  let drawerAnimatedTo = false
  $effect(() => {
    const el = settingsDrawerEl
    const shown = settingsShown
    if (!el) return
    if (shown === drawerAnimatedTo) return
    drawerAnimatedTo = shown
    slideDrawer(el, shown)
    untrack(applyToolbarOffset) // 239：收起期间没有逐帧写顶边，展开这一刻把此刻的值补上
  })
  // 190：收起后焦点不能留在抽屉里，滑出的 600 ms 里 Tab 也不能走进去（原先靠整块 `inert`）。
  $effect(() => {
    if (settingsShown) return
    const drawer = settingsDrawerEl
    if (!drawer) return
    const active = document.activeElement
    if (active instanceof HTMLElement && drawer.contains(active)) active.blur()
    const onFocusIn = (e: FocusEvent): void => {
      if (e.target instanceof HTMLElement && drawer.contains(e.target)) e.target.blur()
    }
    drawer.addEventListener('focusin', onFocusIn)
    return () => drawer.removeEventListener('focusin', onFocusIn)
  })

  // 指针停到工具栏「设置」按钮上就先把抽屉挂上（123，F-03）：第一次挂载要同步建整份设置 DOM，约 100 ms；放在悬停时做，点击之后的滑入就不用再等它。
  // 官方 `SettingsOverlay` 常驻、分区加载还推迟 200 ms（`SettingsPanel.cs:181-185`）；这里是同一个目的的浏览器版。只在抽屉没挂过时起作用。
  $effect(() => {
    if (settingsMounted) return
    const onOver = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('[data-testid="toolbar-settings"]')) settingsMounted = true
    }
    document.addEventListener('pointerover', onOver, true)
    return () => document.removeEventListener('pointerover', onOver, true)
  })
  // 124（123 的残余）：启动后空闲时就把抽屉挂上，照官方在游戏载入时把各浮层异步载好（`OsuGame.LoadComplete` 的 `loadComponentSingleFile(Settings, …)`）。
  // 浏览器里挂载只能在主线程上做，所以等片头放完（片头每一帧都有动画，`screen.name === 'intro'` 时不挂）、再等浏览器报空闲；超时 2 s 兜底，免得一直有动画的页面永远等不到空闲。
  $effect(() => {
    if (settingsMounted || screen.name === 'intro') return
    const idle = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    const cancelIdle = (window as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
    const mount = (): void => {
      settingsMounted = true
    }
    if (idle && cancelIdle) {
      const id = idle(mount, { timeout: 2000 })
      return () => cancelIdle(id)
    }
    const id = setTimeout(mount, 500)
    return () => clearTimeout(id)
  })

  // 232：界面音效样本在启动之后的空闲期统一预合成（`uiSamplePrewarm.ts`）：一个样本一个空闲回调，230 原先只在抽屉挂载时预合成的展开、收起两个排在最前。
  // 与设置挂载一样等片头放完再排（片头每一帧都有动画，`screen.name === 'intro'` 时不排）。`pastIntro` 只在片头结束时变一次，这个 effect 因此只起一次。
  const pastIntro = $derived(screen.name !== 'intro')
  $effect(() => {
    if (!pastIntro) return
    return startUiSamplePrewarm()
  })
  // 278：片头放完、主菜单挂上的时刻（`performance.now()`），抽屉的光栅预编据此避开主菜单头 `DRAWER_RASTER_QUIET_MS`（260 的 F-N4 读数窗）。
  let menuShownAt = 0
  $effect(() => {
    if (pastIntro && menuShownAt === 0) menuShownAt = performance.now()
  })

  // 280：抽屉的光栅预编副本（253，`prewarmDrawerRaster`）只在主菜单 / 选歌页上做：游玩期间（过渡屏、游玩屏、结算页）要的是帧时间，副本却会把约 1100 个元素的抽屉挪进视口画一遍。
  // 官方没有对应物（程序随素材在启动时就编过）。离开这两屏时 cleanup 立刻拉中止信号、撤掉副本（行内样式、`data-leaving`、搜索框焦点全部还原）；回来时重新排上，做完一整套的不再做。
  // 主菜单进选歌页两屏都算，`rasterScreen` 不变，副本不被打断。
  let drawerRasterReady = $state(false)
  const rasterScreen = $derived(screen.name === 'menu' || screen.name === 'select')
  $effect(() => {
    const el = settingsDrawerEl
    if (!drawerRasterReady || !el || !rasterScreen) return
    const abort = new AbortController()
    void prewarmDrawerRaster(el, menuShownAt + DRAWER_RASTER_QUIET_MS, abort.signal)
    return () => {
      abort.abort()
      cancelDrawerGhost(el)
    }
  })

  // 230：抽屉首次展开的样式与布局提前到空闲期付掉（`prewarmDrawerLayout`，`drawerAnimator.ts`）。`SettingsScreen` 在外壳与每个分区挂上之后各调一次。
  // 抽屉里用到的 Manrope 字重是 `font-display: block` 的网络字体，布局时才开始加载；加载完成会把用到它的文字的布局再弄脏一遍（远端实测：预热之后空闲 2.5 s，
  // 第一次展开仍要重算约 1300 个元素的样式，解锁一次读 17 ms，之后再解锁 0.3 ms）。所以字体还在加载时，等它们全部就绪再预热一遍，把第二笔账也摊在空闲期。
  let drawerFontsRewarm = false
  function warmDrawerLayout(complete: boolean): void {
    const el = settingsDrawerEl
    if (!el) return
    // 分区还没挂齐：同步读一次布局，把刚挂的这一块布掉（每块十几毫秒）。挂齐之后：撑一整帧，让布局结果留在树上（见 `prewarmDrawerFrame`）。
    const warmed = complete ? prewarmDrawerFrame(el) : prewarmDrawerLayout(el)
    // 278：挂齐这一次，预热帧可能正被字体就绪后的重预热占着（返回 false），但抽屉没被打开过时光栅预编照样要排上：它自己会等占着的人摘掉标记，这里早退就再没有第二次机会。
    if (!warmed && !(complete && el.dataset.shown === undefined)) return
    // 展开 / 收起的两个界面音效样本不在这里预合成：空闲期的统一预合成（232，`uiSamplePrewarm.ts`）已经把它们排在最前。
    if (complete) {
      prewarmDrawerFocus(el)
      // 253：分区挂齐、布局预热之后，再把抽屉真画一遍（近乎不可见），让首次渲染要编的着色器程序在玩家点之前编好。
      // 280：什么时候画由上面的 effect 管（只在主菜单 / 选歌页上，离开立刻撤、回来再续上），这里只报「分区已挂齐」。
      drawerRasterReady = true
    }
    const fonts = document.fonts
    if (drawerFontsRewarm || !fonts || fonts.status !== 'loading') return
    drawerFontsRewarm = true
    const rewarm = (): void => {
      drawerFontsRewarm = false
      if (settingsDrawerEl) prewarmDrawerFrame(settingsDrawerEl)
    }
    const idle = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    void fonts.ready.then(() => (idle ? idle(rewarm, { timeout: 500 }) : rewarm()))
  }

  // 点抽屉外面关抽屉（官方 `OsuFocusedOverlayContainer.cs:73-91`：按下与抬起都落在浮层范围之外才 `Hide()`）。
  // 「外面」不含工具栏（点「设置」按钮由按钮自己切换，不能先被关再被点开）、通知卡片（另一层浮层），以及挂到 body 下的下拉菜单与确认框（它们是抽屉里控件的一部分，只是 DOM 位置在外面）。
  $effect(() => {
    if (!settingsOpen) return
    const isOutside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return true
      if (settingsDrawerEl?.contains(target)) return false
      return target.closest('[data-testid="toolbar"], .notification-item, .dd-menu, .cd-overlay') === null
    }
    let closeOnUp = false
    const onDown = (e: PointerEvent): void => {
      closeOnUp = e.button === 0 && isOutside(e.target)
    }
    const onUp = (e: PointerEvent): void => {
      if (closeOnUp && e.button === 0 && isOutside(e.target)) void closeSettings()
      closeOnUp = false
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
    }
  })

  // 浮层门：开着设置时，屏幕自己的热键不响应（`overlayGate.ts`）。
  $effect(() => setOverlayOpen('settings', settingsOpen))
  $effect(() => setOverlayOpen('offsetWizard', offsetWizardOpen))
  $effect(() => setOverlayOpen('firstRunSetup', firstRunState.open))
  // 17e：启动屏不显示任何光标（官方 `StartupScreen.CursorVisible => false`，`StartupScreen.cs:17`；`OsuGame.cs:1065`、`:1727` 把它交给 `GlobalCursorDisplay.ShowCursor`）。
  $effect(() => cursorDisplay.setShowCursor(screen.name !== 'intro'))
  // 点唱机浮层登记进浮层门（`overlayGate.ts` 头注释一直写它「已登记」，此前没有这一行）。依据：官方 `NowPlayingOverlay` 是焦点浮层
  // （`NowPlayingOverlay.cs:30`），开着时挡住所有非位置输入（`OsuFocusedOverlayContainer.cs:26` 的 `BlockNonPositionalInput => true`），
  // 背后的屏幕收不到键。主菜单、选歌页各自的 `overlayOpen` 属性不动。
  $effect(() => setOverlayOpen('jukebox', jukeboxOpen))
  // #31：谱面列表浮层（官方 `BeatmapListingOverlay` 同为焦点浮层，开着时背后的屏幕收不到键）。
  $effect(() => setOverlayOpen('listing', listingOpen))
  // #50：登录浮层（官方 `LoginOverlay : OsuFocusedOverlayContainer`）。
  $effect(() => setOverlayOpen('login', loginOpen))

  // 焦点留在抽屉里（D109、D236）：抽屉开着时，焦点落到抽屉外就拉回抽屉的第一个可聚焦元素。
  // 工具栏的「设置」按钮例外——它自己的点击要能关抽屉（票面「要建什么」5）。背景屏幕被 `stageBlocked` 隔离，本身拿不到焦点。
  $effect(() => {
    if (!settingsOpen) return
    const onFocusIn = (e: FocusEvent): void => {
      const target = e.target
      if (!settingsDrawerEl || !(target instanceof Node) || settingsDrawerEl.contains(target)) return
      if (target instanceof Element && target.closest('[data-testid="toolbar-settings"]')) return
      focusableWithin(settingsDrawerEl)[0]?.focus()
    }
    document.addEventListener('focusin', onFocusIn, true)
    return () => document.removeEventListener('focusin', onFocusIn, true)
  })

  // 推屏（`OsuGame.cs:1735-1751`）：底下的屏幕每帧用 DampContinuously 趋近目标位移（抽屉开着时 +28.5 个外层单位，关闭后回到 0）。
  // 位移以外层单位计（官方 `ScreenOffsetContainer` 在外层缩放里），写到样式上时乘 `--s1`。
  // 到位判定：离目标小于 `PUSH_SETTLE_PX` 就直接落到目标并结束 rAF 循环，不让一个永远够不到的指数在每帧空转。
  const PUSH_SETTLE_PX = 0.01
  let settingsPush = $state(0)
  let pushFrame = 0
  let pushPrevTime = 0
  function pushStep(now: number): void {
    const target = settingsPushTarget(settingsOpen)
    const elapsed = pushPrevTime === 0 ? 0 : now - pushPrevTime
    pushPrevTime = now
    const next = stepSettingsPush(settingsPush, target, elapsed)
    if (Math.abs(next - target) < PUSH_SETTLE_PX) {
      settingsPush = target
      pushFrame = 0
      pushPrevTime = 0
      return
    }
    settingsPush = next
    pushFrame = requestAnimationFrame(pushStep)
  }
  $effect(() => {
    void settingsOpen
    if (untrack(() => settingsPush) === settingsPushTarget(settingsOpen)) return
    if (pushFrame === 0) {
      pushPrevTime = 0
      pushFrame = requestAnimationFrame(pushStep)
    }
  })
  // Ctrl+T（`toggleToolbar`，`keybinds.ts` 默认表 `chord('control','t')`，官方
  // `GlobalActionContainer.cs` 同名全局动作）——核实方证伪 #8 leftUnwired 清单第 4 条。
  // 118 A-03：工具栏的可见性照官方状态机（`toolbarVisibility.ts`）：主菜单 Initial 态收起、展开 200 ms 后出现、收回 Initial 150 ms 后收起，
  // 进别的屏就出现（`OsuGame.cs:1812-1815`）；Ctrl+T 记 `hiddenByUser`，之后自动的出现不生效（`Toolbar.cs:274-310`）。
  // 游玩判定中、intro、重开前、向导这几种「工具栏不出现」叠在外面（`toolbarBlocked`），它们各自的依据见下面模板里 `<Toolbar>` 的注释。
  let toolbarVisibility = $state<ToolbarVisibility>(INITIAL_TOOLBAR_VISIBILITY)
  /** 主菜单最近一次报来的按钮系统状态；不在主菜单上时为 null（下一次进主菜单算「刚到达」）。 */
  let menuStageSeen: MenuStage | null = null
  let toolbarStepTimer: ReturnType<typeof setTimeout> | null = null
  let toolbarStepFrame = 0
  function applyToolbarStep(step: ToolbarStep | null): void {
    // 状态没变（主菜单每次交互都会重报同一个状态）：排着的显隐照走，不作废——官方只在状态真的变了时才 `logoDelayedAction?.Cancel()`。
    if (step === null) return
    if (toolbarStepTimer !== null) {
      clearTimeout(toolbarStepTimer) // 官方 `logoDelayedAction?.Cancel()`：状态又变了，上一次排的显隐作废（`ButtonSystem.cs:464`、`:498`）
      toolbarStepTimer = null
    }
    if (toolbarStepFrame !== 0) {
      cancelAnimationFrame(toolbarStepFrame)
      toolbarStepFrame = 0
    }
    const run = (): void => {
      toolbarStepTimer = null
      toolbarStepFrame = 0
      toolbarVisibility = step.action === 'show' ? showToolbar(toolbarVisibility) : hideToolbar(toolbarVisibility)
    }
    if (step.delayMs <= 0) run()
    // 191：定时器到点后在下一帧的 rAF 回调里落状态，不在定时器任务里落。官方的 `Scheduler.AddDelayed` 本来就在 `Update` 里、跟着帧走。
    // 在定时器任务里落的话，工具栏出现带来的 DOM 写入（可见性、时钟文字、起轨）发生在两帧之间：下一帧一开头处理悬停就要先把脏布局算掉（`HitTest` 前面一遍 `Layout`，没有脚本栈），
    // 那一帧的 rAF 写入之后帧末再算一遍——点 logo 展开的头 650 ms 里，工具栏出现那一帧固定多一遍布局。
    else toolbarStepTimer = setTimeout(() => (toolbarStepFrame = requestAnimationFrame(run)), step.delayMs)
  }
  function handleMenuStageChange(stage: MenuStage): void {
    if (screen.name !== 'menu') return // 正在退场的旧主菜单报来的不算
    const step = menuStageToolbarStep(menuStageSeen, stage)
    menuStageSeen = stage
    applyToolbarStep(step)
  }
  // 进主菜单以外的屏：官方这些屏都不 `HideOverlaysOnEnter`，进屏即 `Toolbar.Show()`（`OsuGame.cs:1815`）。intro 期间不动（启动屏，工具栏本来就收着）。
  $effect(() => {
    const name = screen.name
    untrack(() => {
      if (name === 'menu' || name === 'intro') return
      menuStageSeen = null
      applyToolbarStep({ action: 'show', delayMs: 0 })
    })
  })
  let toolbarRef = $state<ReturnType<typeof Toolbar> | undefined>()

  // 05b 修复轮 4（leader 裁定 2026-09-24 item 1，核实方核实第 3 轮 N1）：官方不止设置面板是
  // `OsuFocusedOverlayContainer`——点唱机浮层（`NowPlayingOverlay`）同样是，打开时应该让背后的
  // 主菜单（`MainMenu.svelte` 的 `overlayOpen` prop）完全停摆键盘/闲置收起。`jukeboxOpen` 是
  // `Toolbar.svelte` 自己的局部 `$state`，靠新增的 `onJukeboxOpenChange` 回调镜像到这里。
  //
  // **通知面板的登记**（#76）：面板**开着**才登记进浮层门（`notifications.ts` 的 `setPanelOpen`），所以它进 `mainMenuOverlayOpen`（下面）是对的。
  // 下面这段是旧注释，记的是 #76 之前的踩坑：当时没有面板，只有 toast 托盘的「是否展开」。
  // **不含通知托盘**（本轮实测踩坑记录）：`notifications.ts` 当时的 `trayVisible`/`isTrayVisible()`
  // 语义是"通知托盘这一整叠 toast 是否显示"，默认值是 `true`（默认展开态，用户按工具栏「通知」
  // 按钮才会收起）——不是"有没有一个抢占式的聚焦浮层打开"。`.notification-tray` 容器本身
  // `pointer-events: none`（只有卡片 `.notification-item` 才 `pointer-events: auto`，见
  // `NotificationTray.svelte` 头注释），从不独占输入焦点，与官方 `OsuFocusedOverlayContainer`
  // 的抢占语义完全不是一回事。第一次实现误把它折进 `mainMenuOverlayOpen`，导致这个值默认恒为
  // `true`——`handleStageKeydown`/闲置收起从一开始就被判定"有浮层打开"而彻底停摆，`05b-main-
  // menu-routing.spec.ts` 4 条用例精确复现（云端拔线红实测）。通知卡片本身的键盘保护不需要这条
  // 折叠——它们渲染在 `.menu-stage` 之外，`MainMenu.svelte` 的 `isWithinMenuStage()` 这一层几何
  // 判断本来就会放行，不用再叠一层 `overlayOpen`。
  let jukeboxOpen = $state(false)
  /** #31：谱面列表浮层开着（同 `jukeboxOpen`，状态在 `Toolbar.svelte`，经 `onListingOpenChange` 镜像到这里）。 */
  let listingOpen = $state(false)
  /** #50：登录浮层开着（同 `jukeboxOpen`，状态在 `Toolbar.svelte`，经 `onLoginOpenChange` 镜像到这里；官方 `LoginOverlay` 同为焦点浮层）。 */
  let loginOpen = $state(false)
  // #91：选歌页才循环预览片段（官方 `SongSelect.cs:512-532` `beginLooping` / `endLooping`，`:734` 进屏、`:765` 离屏）；其它屏幕点唱机整首从 0 放、放完接下一首。
  // 离开选歌页只关循环，不 seek（`endLooping` 只置 `Looping = false`）。用 `$effect.pre`：要先于新挂载的选歌页 / 主菜单在 `onMount` 里开播之前置好。
  // 过渡屏、游玩、结算页都不是选歌页（官方此时选歌页已 `OnSuspending`，`:691-698`）。
  // 谱面列表开着时也不算：从主菜单开着列表下载，下完在背后切到选歌页，用户还在列表里，不能就此从预览点循环起来。官方没有这个浮层与「背后换屏」，这是本站的偏离
  // （产品裁定，有意偏离官方）；列表关上之后标志转真，之后的轮播选行才回预览点。
  $effect.pre(() => jukebox.setSongSelectActive(screenName === 'select' && !listingOpen))
  // #87 离开漫游（漫游台，或从漫游台开的局与它的结算页 → 主菜单、选歌页）：点唱机出电台换回库（#199：两处都让在响的那首接着放，选了别的谱面才换），
  // 预下载窗口解除武装，漫游来源的在途下载整批取消、漫游的联网闸门关上：之后的非漫游游玩不发漫游的请求。
  // `$effect.pre`：要先于新挂载的选歌页在 `onMount` 里开播之前把库队列放回去（同上一条）。
  let wasInRoam = false
  $effect.pre(() => {
    const inRoam = screenName === 'roam' || ((screenName === 'play' || screenName === 'results') && playOrigin === 'roam')
    if (wasInRoam && !inRoam) untrack(() => leaveRoam())
    wasInRoam = inRoam
  })
  /** 118 A-05：屏幕里的确认框开着（`blockingOverlays.ts`），屏幕同样压暗。 */
  let blockingDialogOpen = $state(anyBlockingOverlay())
  $effect(() => subscribeBlockingOverlays((v) => (blockingDialogOpen = v)))
  let mainMenuOverlayOpen = $derived(settingsOpen || jukeboxOpen || listingOpen || loginOpen || offsetWizardOpen || firstRunState.open || notificationPanelOpen)

  // 05b 修复轮 4 item 5（leader 裁定 2026-09-24）：官方 `IntroTriangles.cs` 在 Intro 结束、
  // 切到主菜单那一刻 `game.Add(new GameWideFlash())`（`:258`）——一次性满屏白色 Additive 闪光，
  // `FadeOutFromOne(1000, Easing.Out)`。这里加在应用根层（`game` 的等价物），覆盖 Intro 与主菜单
  // 的交接瞬间，与官方"加在最外层容器"的结构一致。`{#if gameWideFlashActive}` 每次从 false 变 true
  // 都会创建一个全新的 DOM 节点，CSS 动画天然从头播放，不需要额外的重挂载技巧
  // （`introPlayed` 已保证 Intro 本身同一会话内只放一次，这里不需要处理"重复触发"）。
  let gameWideFlashActive = $state(false)
  let gameWideFlashTimer: ReturnType<typeof setTimeout> | null = null
  function triggerGameWideFlash(): void {
    gameWideFlashActive = true
    if (gameWideFlashTimer) clearTimeout(gameWideFlashTimer)
    gameWideFlashTimer = setTimeout(() => {
      gameWideFlashActive = false
    }, 1000) // 官方 `flash_length = 1000`（IntroTriangles.cs GameWideFlash）。
  }

  // ---- 32b 号票：游玩中通知隐藏——区分"正在判定"与其它一切状态 -------------------------------
  // 官方 `Player.cs:547-559`（`git show pinned-b11b274d:osu.Game/Screens/Play/Player.cs`，
  // `updateGameplayState()`）：
  //   `inGameplay = !DrawableRuleset.HasReplayLoaded.Value && !GameplayState.HasPassed &&
  //                 !GameplayState.HasFailed;`
  //   `inBreak = breakTracker.IsBreakTime.Value || DrawableRuleset.IsPaused.Value;`
  //   `playingState.Value = inGameplay ? (inBreak ? Break : Playing) : NotPlaying;`
  //   `OverlayActivationMode.Value = playingState.Value == Playing ? Disabled : UserTriggered;`（`:559`）
  // 化简：只有 `playingState === Playing`（真正判定中，非 break/非暂停）才是 `Disabled`（通知停止
  // 处理，见 `notifications.ts` 的 `setNotificationsProcessing`）；`break`/`notPlaying`（暂停、
  // 重新开始前的确认门、已失败播完失败动画、已通过、观看回放、还在加载）都是 `UserTriggered`
  // （通知正常处理/展示）。
  //
  // **信号来源**（`.scratch/DEBTS.md` P1，本票核销）：此前一直是读 `Gameplay.svelte` 渲染出的
  // `<main data-play-state>` DOM 属性做近似（`GameplayPlayState` 没有区分"正在打 break"，
  // 一段 break 期间 `data-play-state` 仍是 `'playing'`，与官方"break 期间应为 UserTriggered"
  // 不符）——**该近似已整体移除**：`Gameplay.svelte` 现在按 `localPlayingState.ts`
  // （同一处 `Player.cs:547-559` 逐行核对）对外交出真实的 `LocalUserPlayingState` 三态
  // （`notPlaying`/`break`/`playing`），本文件直接订阅它的回调，不再读任何 DOM/`MutationObserver`。
  // `isWatching`（回放/autoplay）已经在 `deriveLocalPlayingState` 里恒映射成 `notPlaying`，
  // 这里不需要再单独判一次。
  let gameplayLocalPlayingState = $state<'notPlaying' | 'break' | 'playing'>('notPlaying')
  // 16b：「在游玩中」按相位判（过渡屏期间壳层照常可用）。
  const inGameplay = $derived(screen.name === 'play' && screen.phase === 'playing')
  // 257：壳层浮层的「禁用」（官方 `OverlayActivation.Disabled`）不是整个游玩相位，只是判定中；暂停、休息、失败、通过、看回放是 `UserTriggered`，设置抽屉与工具栏快捷键可用（`overlayGate.ts` 的 `overlayActivationDisabledFor`）。
  const overlaysDisabled = $derived(overlayActivationDisabledFor(inGameplay, gameplayLocalPlayingState))
  // 258：游玩屏的状态机状态。偏移向导只在游玩的时钟停着（暂停等）或不在游玩相位时放行，否则设置里的按钮置灰（`offsetWizardBlockedFor`）。
  let gameplayPlayState = $state<GameplayPlayState>('loading')
  const offsetWizardBlocked = $derived(offsetWizardBlockedFor(inGameplay, gameplayPlayState))
  // 38h（D391）：处理门也看屏幕——intro 期间关（官方启动屏 `StartupScreen.cs:19` 的 `OverlayActivation.Disabled`）。此前这里只看判定，intro 期间托盘照挂、通知照显示，
  // 与下面模板里「intro 期间隐藏通知」的注释不符。判断本体与出处在 `overlayGate.ts` 的 `notificationsProcessingFor`。
  const notificationsEnabled = $derived(notificationsProcessingFor({ screenName: screen.name, inGameplay, playingState: gameplayLocalPlayingState }))

  // 不变量：判定中（`overlaysDisabled`）不能有抽屉开着。官方对应：`OsuGame.cs:1301` 的 `OverlayActivationMode` 一变成非 All 就 `CloseAllOverlays()`，
  // 而 `Player.cs:559` 在判定中把它设成 Disabled——进入判定时浮层统一关掉（257：暂停、休息不在此列）。我方的挂载条件 `settingsOpen && !overlaysDisabled` 只让抽屉不渲染，
  // 而屏幕隔离、压暗、浮层门都只看 `settingsOpen`——若残留 `settingsOpen=true` 进入游玩，整屏会被隔离而抽屉不可见。现有入口
  // （选歌页、结算页）都被隔离挡住，所以这是防御性强制：一进入游玩就只关不还焦点（工具栏已隐藏，还焦点没有意义）。判断见 `overlayGate.ts` 的 `drawerMustCloseFor`。
  $effect(() => {
    if (drawerMustCloseFor(settingsOpen, overlaysDisabled)) settingsOpen = false
  })
  // 257：官方模式一变（`OsuGame.cs:1299-1302`）就 `CloseAllOverlays()`，连工具栏一起收（`:339`）；暂停时回到 `UserTriggered` 只是不再拦，不会把工具栏放出来，要 Ctrl+T。
  // 所以游玩相位里这个值每翻一次（判定中 ⇄ 暂停 / 休息），以及刚进游玩相位，都把工具栏的显隐状态收起（不记 `hiddenByUser`）。
  $effect(() => {
    void overlaysDisabled
    if (!inGameplay) return
    untrack(() => (toolbarVisibility = hideToolbar(toolbarVisibility)))
  })

  $effect(() => {
    setNotificationsProcessing(notificationsEnabled)
  })
  // #76：面板开不起来、或被别的浮层顶掉时收起它。
  //   · 门关着（启动屏、判定中）：官方 `OsuFocusedOverlayContainer` 在 `OverlayActivation.Disabled` 时把 `State` 强制回 Hidden，也不接受 Show（`:58-62,131-136`）；
  //   · 官方「侧边浮层互相取消」：设置、通知、首次运行向导同时只开一个（`OsuGame.cs:1259-1270`，`singleDisplaySideOverlays`）；偏移向导是整屏模态，同理。
  // 反方向（开面板收设置）在 `handleToolbarNotifications`。
  $effect(() => {
    if (!notificationsEnabled || settingsOpen || firstRunState.open || offsetWizardOpen) setPanelOpen(false)
  })

  // 点唱机也在官方「侧边浮层互相取消」名单里（`OsuGame.cs:1269`，ppy/osu PR 38604）：设置、通知、首次运行向导、登录任何一个打开就收点唱机，
  // 点唱机打开就收设置与通知。登录与点唱机的互斥在 `Toolbar.svelte`；这里按「刚打开的是哪个」判（`jukeboxSideOverlayClosures`）。
  let sideOverlaysPrev: SideOverlayStates = { settings: false, notifications: false, firstRun: false, login: false, jukebox: false }
  $effect(() => {
    const next: SideOverlayStates = { settings: settingsOpen, notifications: notificationPanelOpen, firstRun: firstRunState.open, login: loginOpen, jukebox: jukeboxOpen }
    untrack(() => {
      const closures = jukeboxSideOverlayClosures(sideOverlaysPrev, next)
      sideOverlaysPrev = next
      if (closures.closeJukebox) toolbarRef?.closeJukeboxPopover()
      if (closures.closeSettings) void closeSettings()
      if (closures.closeNotifications) setPanelOpen(false)
    })
  })

  // 34c：导入闸门的状态源（官方 `OsuGame.cs:448-453`：本地游玩状态不是 NotPlaying，三个导入器都暂停，break 也算）。离开游玩屏后 `Gameplay` 卸载、不再回报，
  // 它最后一次交出的值可能还是 `break`（暂停菜单里退出），所以只在游玩屏上取它，其余屏一律「不在游玩」。
  $effect(() => {
    setImportPlayingState(screen.name === 'play' ? gameplayLocalPlayingState : 'notPlaying')
  })

  // 当前按住的非修饰键（修饰键每次从事件上取，不记状态：Alt-Tab 之类丢了 keyup，记着的修饰键会卡死，精确修饰键匹配就全部失灵）。失焦清空。
  const heldKeys = new Set<PhysicalKey>()

  // 38f：全局动作的处理函数表（每个动作真做什么见 `shell/globalHandlers.ts`），依赖在这里接上壳层的真东西。
  const globalHandlers = createGlobalHandlers({
    volume: volumeController,
    osd: osdChannel,
    jukebox,
    now: () => performance.now(),
    overrides: () => getSetting(SETTINGS_SCHEMA.globalShortcutOverrides),
    // 工具栏的三个热键只在 `OverlayActivation.Disabled`（判定中）不处理（官方 `Toolbar.cs:301-303`）；暂停、休息、失败、过渡屏期间照常（257）。
    toolbarShortcutsEnabled: () => !overlaysDisabled,
    toggleToolbar: () => {
      if (toolbarStepTimer !== null) clearTimeout(toolbarStepTimer)
      toolbarStepTimer = null
      if (toolbarStepFrame !== 0) cancelAnimationFrame(toolbarStepFrame)
      toolbarStepFrame = 0
      toolbarVisibility = toggleToolbarByUser(toolbarVisibility)
    },
    toggleSettings: () => {
      toolbarRef?.flashButton('settings')
      toggleSettings()
    },
    // Ctrl+F11（框架热键，写死不进改键表）：帧统计叠层 off → Minimal → Full → off。
    cycleFrameStatistics: () => cycleFrameStatisticsMode(),
    // Ctrl+N 等于点一下工具栏的通知按钮（官方 `ToolbarNotificationButton.cs:27` 的 Hotkey）：同一条路 `handleToolbarNotifications`。
    // 工具栏被 Ctrl+T 收起时按钮不在 DOM 里，焦点落点退到 body。
    // 首次运行向导、偏移向导开着时不处理：面板会被上面的 `$effect` 立刻收回，只留一次开合音与一闪而过的面板。
    toggleNotifications: () => {
      if (firstRunState.open || offsetWizardOpen) return
      toolbarRef?.flashButton('notifications')
      handleToolbarNotifications(document.querySelector<HTMLElement>('[data-testid="toolbar-notifications"]') ?? document.body)
    },
    // 118 A-11：Alt+Home 等于点一下工具栏「主菜单」（官方 `ToolbarHomeButton.cs:16` Hotkey → `TriggerClick`，按钮照样闪一下），工具栏收起时也处理（`Toolbar.cs:44-45`）。
    goHome: () => toolbarRef?.triggerHome(),
    // F6：音乐按钮的热键（官方 `ToolbarMusicButton.cs:30`），等于点一下按钮；工具栏收起时按钮还在（169 起常驻挂载，只是隐藏态），热键照常处理，只有 `blocked` 时不处理。
    toggleNowPlaying: () => toolbarRef?.toggleNowPlaying() ?? false,
    // 39l：皮肤三键。库里的选择不抛（读不出来就退回原选中），提示条由 `currentSkinId` 的设置变更提示出（见下面 `startTrackedSettingToasts` 的 `valueLabel`）。
    skins: {
      selectRandom: () => void selectRandomSkin(),
      cycle: (dir) => void cycleSkin(dir),
    },
  })

  function handleGlobalKeydown(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (!key) return
    if (!MODIFIER_KEYS.includes(key)) heldKeys.add(key)
    const pressed = pressedKeysOf(heldKeys, key, e)
    const overrides = getSetting(SETTINGS_SCHEMA.globalShortcutOverrides)

    // 游玩中不再整体让位（38f 审查裁定 4）：官方 `OsuGame.OnPressed` 不按屏幕挡，游玩中音量键照常。只有游玩键位自己用的键游玩先收
    // （官方游玩的键位容器更深、处理了就不再往上传，见 `gameplayKeyOwnership.ts`）。
    if (screen.name === 'play' && inGameplay && (screen.arcadeMode !== undefined ? arcadeConsumesKey(screen.arcadeMode, key) : rulesetConsumesKey(screen.beatmap.general.mode, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides), pressed, key))) return

    // 焦点在输入控件里时，只有**这个控件自己处理的键**才不进全局快捷键（43l D181，判断在 `dispatchGlobalKey` 里用 `focusedControlHandlesKey`，
    // 规则与官方出处见 `screens/textBoxKeys.ts`）。
    // `ready`：官方 `introScreen == null` 不处理（`OsuGame.cs:1602`），但 `introScreen` 在 IntroScreen 被推入栈时就赋值（`:1779`），
    // 本仓一挂载就是 Intro 屏，所以恒为真（intro 播放期间静音等照常）。
    const handled = dispatchGlobalKey(
      { target: e.target as KeyTargetLike | null, key: textKeyEventOf(e), physicalKey: key, repeat: e.repeat, pressedKeys: pressed, handledLocally: e.defaultPrevented },
      { ready: true, bindings: resolveDispatchBindings(overrides) },
      globalHandlers,
    )
    if (handled) e.preventDefault()
  }

  function handleGlobalKeyup(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key) heldKeys.delete(key)
  }

  function clearHeldKeys(): void {
    heldKeys.clear()
  }

  // 38f：滚轮调音量的全局入口（官方各屏挂的 `GlobalScrollAdjustsVolume`，`volumeControl.ts` 的 `decideWheelVolume` 有各屏的表）。
  // 游玩屏（`playing`）自己收（`Gameplay.svelte` 的 `handleGameplayWheel`，要看暂停与锁定）；工具栏音乐按钮、音量条各自收并 `stopPropagation`。
  // 选歌页的 Alt+滚轮只 `preventDefault` 不 `stopPropagation`（43m-b），所以这里照样收得到。
  function wheelScreenKind(altScroll: boolean): WheelScreen | null {
    switch (screen.name) {
      case 'intro':
      case 'menu':
      case 'select':
      case 'results':
        return screen.name
      // #87 PR-C：漫游台与选歌页同级，滚轮调音量按选歌页那一档走（Alt+滚轮）。
      case 'roam':
        return 'select'
      case 'play':
        // 游玩中的纯滚轮归 `Gameplay.svelte` 自己收；全局 Alt+滚轮在游玩屏上也调（官方全局节点不看屏，其上的暂停菜单、设置抽屉等浮层都在 `<main>` 之外）。
        return screen.phase === 'loader' ? 'loader' : altScroll ? 'playing' : null
    }
  }

  function handleGlobalWheel(e: WheelEvent): void {
    // 全局 Alt+滚轮（官方 `ScrollAdjustsVolume(requireAltPressed: true)`，PR 38956）：任何屏幕、含浮层；Alt 加 Ctrl / Shift / Meta 不算；
    // 指针下有 `IBlockGlobalAltScrollVolume` 的实现者（本仓：按键绑定行，`data-block-alt-scroll-volume`）时不调。
    const altScroll = isGlobalAltScroll(e)
    if (e.altKey && (!altScroll || altScrollVolumeBlockedAt(e.target))) return
    const kind = wheelScreenKind(altScroll)
    if (kind === null || e.ctrlKey) return // Ctrl+滚轮是浏览器缩放
    // 设置抽屉开着：官方浮层吃掉非 Alt 的滚轮（`OsuFocusedOverlayContainer.OnScroll`）。
    if (settingsOpen && !e.altKey) return
    // 被别处先处理的（preventDefault）不重复；选歌页的 Alt+滚轮是 43m-b 留给本处理器的，不在此列。
    if (e.defaultPrevented && kind !== 'select') return
    // 各屏的规则（`decideWheelVolume`）：
    //   · 选歌页、结算页：纯滚轮不调音量、Alt+滚轮调，与指针下有没有滚动容器无关（官方 `OsuScrollContainer.cs:60-67`、结算页 `latest-20261126` 的 `ResultsScreen.cs:528` 与 `OsuGame.cs:1165`）。
    //   · intro、菜单、过渡屏：纯滚轮也调，但指针下有「自己真的能滚」的容器（`hasScrollableAncestor`）时先归它——对官方「有内容的 ScrollContainer 就收」的近似，没溢出的容器没对齐。
    //   · 游玩屏不经这里（`Gameplay.svelte` 自己收）。Alt 一律放行给音量。
    if (!e.altKey && hasScrollableAncestor(e.target)) return
    applyVolumeWheel(volumeController, e, kind, { isPaused: false, locksVolume: false }, performance.now())
  }

  onMount(() => {
    // 39b 号票：应用启动时恢复已导入的皮肤字节 + 三个合成开关——验收条件 4"刷新页面后导入的皮肤
    // 仍生效"。`restoreCurrentSkin` 自己吞掉一切失败,不需要在这里处理错误(见其头注释)。
    // `__owSkinRestored` 测试专用只读钩子（惯例同 `__owPushTestNotification`）：e2e 在异步恢复
    // 完成前进入游玩会撞上纹理缓存失效竞态（见 `currentSkin.ts` `restoreCurrentSkin` 头注释），
    // 用这个钩子等它先跑完。无条件暴露，不加 env 判断，与本仓其它测试钩子同一惯例。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owSkinRestored?: () => boolean }).__owSkinRestored = isSkinRestored
    }
    // `__owSkinProbe` 测试专用只读钩子（惯例同上）：读的是游玩画面真正取皮肤的那个对象（`currentSkin`：渲染器取连击色、纹理桥取层都读它），
    // 不是设置页的状态。39l 的端到端用它证明「切换之后游玩用的皮肤真的换了」，以及游玩中按皮肤键时画面挂起到离开游玩。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owSkinProbe?: () => unknown }).__owSkinProbe = () => ({
        selectedId: getSelectedSkinId(),
        appliedName: getImportedSkinName(),
        comboColour0: currentSkin.getComboColour(0),
        list: getSkinList().map((e) => e.name),
      })
    }
    // 39c-manage 修复轮 1（leader 裁定 2026-09-23 item 1）：此前这里是纯 fire-and-forget——用户
    // 什么都没做、只是在恢复完成前就点开始进了游玩时，`explicitActionSeq` 守卫不起作用（它只挡
    // "等待期间有显式导入/清空"这个子情形，见 `currentSkin.ts` 该字段头注释），晚到的
    // `notifySkinChanged()` 会清空 `skinTextureBridge.ts` 的 `resolved` 缓存，游玩中同步取纹理
    // 的调用方 `getSkinTextureSync()` 抛错（核实方 v-39cs 用慢速 IndexedDB 注入复现出
    // `pageerror: "approachcircle" was not preloaded`）。把这次调用的 promise 存下来，
    // `handleStart`/`handleWatch` 切到游玩屏之前 `await` 它——恢复通常毫秒级，玩家感知不到延迟。
    skinRestorePromise = restoreCurrentSkin()
    // 41：官方 `FirstRunSetupOverlay.LoadComplete`（`:52-57`）——设置 `showFirstRunSetup` 为真就 `Show()`；此刻在启动屏，请求记下，到主菜单才弹。
    firstRun.startup()
    window.addEventListener('keydown', handleGlobalKeydown)
    window.addEventListener('keyup', handleGlobalKeyup)
    window.addEventListener('blur', clearHeldKeys)
    // 滚轮调音量的全局入口：冒泡阶段、非被动（要 `preventDefault`，页面不跟着滚）；窗口上的 `wheel` 监听默认被动，必须显式写 `passive: false`。
    window.addEventListener('wheel', handleGlobalWheel, { passive: false })

    // 32b 号票：音量三档/失焦淡出单例桥接 + 设置变更提示（OSD）——两者都只应用启动壳层挂一次。
    const audioBridge = startAudioSettingsBridge()
    // 39l：当前皮肤设置里存的是皮肤 id，提示条里要显示名字（官方 `LookupSkinName`，`OsuConfigManager.cs:292-306`）。
    const osdHandle = startTrackedSettingToasts({
      valueLabel: (def, value) => (def === SETTINGS_SCHEMA.currentSkinId ? getSkinDisplayName(String(value)) : undefined),
    })
    // 38f：设置里的音量变化（设置页的滑块等）也让音量浮层出现（官方 `VolumeOverlay.cs:86-92`）。
    const stopVolumeObserve = observeVolumeSettings(volumeController)
    // 测试专用只读钩子：`audioManager` 内部增益不可听，e2e 断言"拖动音乐音量滑块到 0 → 音乐增益
    // 读数为 0"需要一个可观测手段（票面验收第 1 条），与既有的 `__owGameplayClockVolume` 等钩子
    // 同一惯例（无条件暴露）。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owAudioBusVolumes?: () => { master: number; music: number; effect: number; hitsound: number } }).__owAudioBusVolumes =
        () => audioManager.volumes
    }
    // 测试专用钩子——与既有的 `window.__owGameplayRuleset`/`__owCurrentTrackTimeMs`/
    // `__owSetKeyBindingOverrides`（`Gameplay.svelte`）同一惯例：不加 env 判断（本仓从未给这类
    // 钩子加过，都是无条件暴露，见该文件），供 e2e 在真正处于游玩中时注入一条通知，验证"游玩中
    // 隐藏、暂停后恢复"这条门槛（核实方证伪第二轮 #4：这条此前没有任何 e2e 覆盖）。
    // **第三修复轮修复（票面 item 1）**：不再固定传 `autoDismissMs: null`——那会把 gap1 的核心
    // 场景（判定中发出的通知，处理门重新打开后从"真正显示"那一刻才开始倒计时）永远测不到：
    // 固定传 `null` 等于测试自己关掉了倒计时，`notifications.ts` 的处理门缺陷因此永远不会让
    // 这条 e2e 变红（核实方 probe P3 的原话）。改用默认时长（12000ms），e2e 断言"判定中发出 →
    // 超过 12 秒后暂停 → 仍能看到"这条时间线。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owPushTestNotification?: (message: string) => string }).__owPushTestNotification = (
        message: string,
      ) => pushError(message)
    }
    return () => {
      cancelAnimationFrame(pushFrame)
      window.removeEventListener('keydown', handleGlobalKeydown)
      window.removeEventListener('keyup', handleGlobalKeyup)
      window.removeEventListener('blur', clearHeldKeys)
      window.removeEventListener('wheel', handleGlobalWheel)
      stopVolumeObserve()
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owPushTestNotification?: (message: string) => string }).__owPushTestNotification
        delete (window as unknown as { __owSkinRestored?: () => boolean }).__owSkinRestored
        delete (window as unknown as { __owSkinProbe?: () => unknown }).__owSkinProbe
        delete (window as unknown as { __owAudioBusVolumes?: () => unknown }).__owAudioBusVolumes
      }
      audioBridge.detach()
      osdHandle.detach()
      if (gameWideFlashTimer) clearTimeout(gameWideFlashTimer)
    }
  })

  // ---- 38g（DEBTS D169、D178）：游玩与结算期间的点唱机租约 -----------------------------------------
  // 官方 `PlayerLoader`（`PlayerLoader.cs:61`）与 `ResultsScreen`（`ResultsScreen.cs:45`）声明
  // `DisallowExternalBeatmapRulesetChanges`；`Player` 本身**不声明**（`Player.cs` 里 0 处），靠 `PlayerLoader` 取的那一份租约，
  // 结算页同样沿用它（`OsuScreenDependencies.cs:28`、`:54-56`）。租约在 `PlayerLoader` 被 Push 的那一刻同步取（`OsuScreenStack.cs:56`
  // → `OsuScreenDependencies.cs:32` `BeginLease(false)` → `LeasedBindable.cs:39` `Disabled = true`），在它退出时归还
  // （`ScreenStack.cs:68`、`:353` → `LeasedBindable.cs:104-118`），早于选歌页的 `OnResuming`（`ScreenStack.cs:329-330`）。
  // 同时 `PlayerLoader.cs:63` 的 `AllowGlobalTrackControl => false`（`Player` 不声明、沿用），到 `ResultsScreen.cs:47` 才恢复为 true。
  //
  // 本站的对应关系（锁的真身在 `jukebox.ts`，这里只管取与还）：
  //   - 取：`handleStart` / `handleWatch` 一进入（等于官方 Push `PlayerLoader`；后面最长 3 s 的皮肤恢复等待
  //     相当于官方的加载页，选歌页和工具栏此时仍显示，官方这段已经禁用）；切到 `play` 之前再取一次（幂等）——
  //     那 3 s 里点工具栏「首页」会走 `handleToolbarHome` 把租约还掉，而 `handleStart` 之后仍会切到游玩屏。
  //   - 结算页：选中仍锁、音轨控制恢复（`handleFinish`）。
  //   - 还：`handleBackToSelect`（游玩「退出」与结算页「返回选歌」）与 `handleToolbarHome`，都在最后一个 `await` 之后、
  //     `screen` 赋值之前同步还——这样选歌页 `onMount` 里的 `resume(true)`（官方 `OnResuming` 的 `Play(requestedByUser: true)`）
  //     看到的已是允许控制音轨。
  // 观看回放走同一段区间（`ReplayPlayerLoader` 继承 `PlayerLoader`）。不从 `screen.name` 用 `$effect` 派生：释放时机会依赖 flush 顺序，
  // 也覆盖不了上面那 3 s 的预游玩窗口。
  // #17 PR-1：结算页继续放的那条游玩音轨（`screens/results/resultsTrack.ts`，接线见 `resultsTrackWiring.ts`）。离开结算页的出口：重试 / 回放 / autoplay 再看时过渡加载页期间照常放，到放行
  // （`handleLoaderRelease`）才停，与点唱机的 #73 模型一致；回选歌页 / 主菜单（`handleBackToSelect`、`handleToolbarHome`、`leavePlayLease`）当场停。下面的 `$effect` 是兜底：屏幕
  // 既不是结算页也不是过渡加载页就停（幂等）。它让位给别的音源（偏离官方的静音再恢复，原因见 `resultsTrack.ts` 头注释）：点唱机自己开播、谱面列表试听占用音频（#74）。
  const resultsExits = createResultsTrackExits({ track: resultsTrack, jukebox })
  $effect(() => resultsExits.screenChanged(screen.name))
  $effect(() => wireResultsTrack({ track: resultsTrack, jukebox }))

  function enterPlayLease(): void {
    // #73：进入游玩（含重看）：谱面列表的卡片试听整条停掉，点唱机按先前状态还原——还原先于下面的锁与随后过渡屏放行时的 `jukebox.pause()`（`handleLoaderRelease`），
    // 所以过渡屏期间音乐照常响（官方 `PlayerLoader` 此时点唱机仍在播），放行时再让位。
    previews.stop()
    jukebox.setSelectionLocked(true)
    jukebox.setTrackControlAllowed(false)
  }

  function leavePlayLease(): void {
    resultsExits.leavePlayLease()
  }

  // ---- 16b：游玩前过渡屏的会话 ------------------------------------------------------------------------------
  // `handleStart`（实况）与 `handleWatch`（重看）收成同一个 `beginPlay`，其余共用（draft `12-shell-navigation.md` §2.4：
  // 三条入口共用同一个过渡屏）。屏幕先切到 `play`（`phase: 'loader'`）显示过渡屏；`Gameplay` 在「进场缩放走完（650 ms，
  // 官方 `PlayerLoader.cs:616-620`）且皮肤恢复就绪」之后才挂载，装配完成后停在 `startGate` 上，等过渡屏放行。
  //
  // 放行（`handleLoaderRelease`，官方 `OnSuspending`，`PlayerLoader.cs:411-427`）：`jukebox.pause()`（让位，非用户）→ 立即摘滤镜 →
  // 兑现 `startGate`（`Gameplay` 往下挂输入、`clock.play`）。**点唱机让位挪到了这里**（裁定 R5）：过渡屏期间点唱机照常在播、
  // 低通压在 1000 Hz；任一时刻在播的音轨数 ≤ 1，靠的是这个先后顺序。
  //
  // `playSession`：每次进入 / 离开游玩加一，`beginPlay` 里 `await` 皮肤恢复之后用它判断「这一次是不是还有效」
  // （等待期间用户可能按了 Esc、工具栏「首页」）。
  let playGate = $state.raw<StartGate | null>(null)
  let playSession = 0
  /** 皮肤恢复已就绪（`setSkinApplyDeferred(true)` 已经调过）。 */
  let skinReadyForPlay = $state(false)
  /** 过渡屏进场缩放已走完（650 ms，由过渡屏上报）。 */
  let loaderContentIn = $state(false)
  /** `Gameplay` 装配完成（`onAssembled`）。 */
  let gameplayAssembled = $state(false)
  /** 过渡屏覆盖层是否还挂着（放行后要留到退场动画走完）。 */
  let loaderMounted = $state(false)
  /** 16e：过渡屏正在让背景预览用户的压暗与模糊（指针在右栏视觉组上或快速重开，官方 `PlayerLoader.cs:516`）：过渡屏报上来，`Gameplay` 的 Pixi 背景据此做同一件事。 */
  let loaderPreviewing = $state(false)
  // ---- 16d：重开经过过渡屏（官方 `Player.Restart` → `PlayerLoader.OnResuming`，`Player.cs:769-784`、`PlayerLoader.cs:393-409`） ----
  // 暂停与失败菜单的「重试」、按住 `quickRetry`、失败即重开、结算页按住 `quickRetry` 都走这里：回到过渡屏，**每次新建一个 `Gameplay` 与一个过渡屏**
  // （不原地重建），所以旧一局的声音、状态、监听全随它卸载，新一局从头起播、不带旧一局的任何状态。
  /** 当前这一轮过渡屏是不是重开：`'normal'`（菜单「重试」）、`'quick'`（按住 `quickRetry`、失败即重开）；首次进场为 `null`。 */
  let playRestart = $state<'normal' | 'quick' | null>(null)
  /** 同一张谱面已经重开了几次（官方 `restartCount`），失败层与暂停层的「重试次数」。首次进场（选歌页来的）归零，重开加一。 */
  let playRestartCount = $state(0)
  /** 过渡屏实例的键：每次重开换一个，旧过渡屏随之卸载、新的以重开零点挂上（`enteredAt` = 此刻）。 */
  let loaderEpoch = $state(0)
  /** 旧一局的 `Gameplay` 在重开的 250 ms 里仍然挂着（普通重开：官方旧 `Player` 的 `FadeOut(250)`，`Player.cs:1286-1288`，画面停在最后一帧，由新过渡屏的背景替身盖掉它）。 */
  let retiringGameplay = $state(false)
  /** 重开隐藏工具栏（官方 `prepareForRestart` 置 `hideOverlays`，`PlayerLoader.cs:570-573`；`OsuGame.cs:1812-1815` 关浮层、不 `Toolbar.Show()`）。离开游玩屏或从选歌页第一次进过渡屏时复位。 */
  let restartToolbarHidden = $state(false)
  /** 118 A-03：工具栏外加的「不出现」：游玩判定中、intro、重开前、偏移向导、首次运行向导（与此前 `hidden` 的条件相同，去掉了 Ctrl+T 那一项，它现在在 `toolbarVisibility` 里）。 */
  const toolbarBlocked = $derived(overlaysDisabled || screen.name === 'intro' || restartToolbarHidden || offsetWizardOpen || firstRunState.open)
  const toolbarDisplayHidden = $derived(!toolbarVisibility.visible || toolbarBlocked)

  // ---- 131：屏幕层与设置抽屉跟着工具栏的实时偏移 ----
  // 官方每帧把 `ScreenOffsetContainer` 与 `overlayOffsetContainer` 的顶部内边距设成 `toolbarOffset`（`OsuGame.cs:183`、`:1722-1723`），
  // 屏幕层在剩下的区域里按 1024×768 重新缩放（`ScalingContainer.cs:86`、`:117-124`）。工具栏滑动是 `MoveToY(0 / −H, 500, OutQuint)`，从当前位置起
  // （`Toolbar.cs:287-298`；本仓 `Toolbar.svelte` 用同一条曲线，在同一次 `toolbarDisplayHidden` 变化时起步）。这里逐帧读工具栏位移动画的进度，换成「工具栏显示的比例」，
  // 写给 `screenUnits.ts`（共享 logo 等舞台外的元素按它换算单位），并把舞台的排版盒与变换（`stageFit`）、抽屉的顶边写到元素上。
  // 只写 `.screen-fit` 自己的 `width` / `height` / `translate` / `scale` 与抽屉的 `top`，不改 `:root` 的 `--u`（那会让整页逐帧重算样式）。
  // 工具栏全显时舞台是恒等（不写任何样式，没有包含块、没有层叠上下文）；收起或滑动中才有变换。
  // 游玩屏（过渡屏 + 游玩）与片头不进这套映射：它们本来就按工具栏收起排（游玩画面与重开的过渡屏用 `--s1`，片头用 `--s1`，见 `Intro.svelte`），
  // 过渡屏第一次进入时工具栏全显、本来就是恒等。
  let screenFitEl: HTMLDivElement | null = $state(null)
  const stageFollowsToolbar = $derived(screen.name !== 'play' && screen.name !== 'intro')
  let toolbarTween: { from: number; to: number; startMs: number; anim: Animation | null } = { from: 0, to: 0, startMs: 0, anim: null }
  let toolbarTweenRaf = 0
  let viewportW = typeof window === 'undefined' ? 1024 : window.innerWidth
  let viewportH = typeof window === 'undefined' ? 768 : window.innerHeight
  const TOOLBAR_SLIDE_MS = 500

  function applyToolbarOffset(): void {
    const f = toolbarShownFraction()
    const el = screenFitEl
    if (el) {
      if (!stageFollowsToolbar || f >= 1) {
        el.style.removeProperty('width')
        el.style.removeProperty('height')
        el.style.removeProperty('translate')
        el.style.removeProperty('scale')
      } else {
        const fit = stageFit(viewportW, viewportH, f * OFFICIAL_TOOLBAR_UNITS * screenUnits(viewportW, viewportH).s1)
        el.style.setProperty('width', `${fit.width}px`)
        el.style.setProperty('height', `${fit.height}px`)
        el.style.setProperty('translate', `0px ${fit.translateY}px`)
        el.style.setProperty('scale', `${fit.scale}`)
      }
    }
    // 抽屉的顶边 = 工具栏此刻占的高度（`overlayOffsetContainer.Padding.Top`，`OsuGame.cs:1723`）。全显时交还给样式表的 `var(--toolbar-height)`。
    // 239：只在抽屉看得见（展开、或收起的滑出期间）时逐帧写。收起后的抽屉整个在视口左缘之外、透明、`content-visibility: hidden`，顶边没人看；
    // 而 230 把它的子树提前布好并留在树上之后，每帧改它的 `top` 就让浏览器在这一帧里多算一遍整份文档的布局（远端 trace：帧里第二次 `Layout`，
    // 脏对象 2 个、总对象 1903 个，紧跟在主菜单 `ResizeObserver` 回调之后；去掉这一笔写入就回到每帧一遍，去掉 230 的预热也一样）。展开时 `settingsShown` 的 effect 补写一次。
    const drawer = settingsDrawerEl
    if (drawer && (drawer.dataset.shown === 'true' || drawer.dataset.leaving !== undefined)) {
      if (f >= 1) drawer.style.removeProperty('top')
      else drawer.style.setProperty('top', `calc(var(--toolbar-height) * ${f})`)
    }
  }

  /** 工具栏此刻在跑的位移动画（`Toolbar.svelte` 的 `tweenTo(el, 'translate', …)`）；没有则 null。只在补间起步后找到之前调（`getAnimations` 会刷样式）。 */
  function toolbarSlideAnimation(): Animation | null {
    const el = document.querySelector('[data-testid="toolbar"]')
    if (!el) return null
    for (const a of el.getAnimations()) {
      const effect = a.effect
      if (effect instanceof KeyframeEffect && effect.getKeyframes().some((k) => 'translate' in k)) return a
    }
    return null
  }

  function stepToolbarTween(frameMs: number): void {
    toolbarTweenRaf = 0
    // 官方每帧读工具栏此刻的位置（`OsuGame.cs:183`）：这里读工具栏位移动画此刻的进度，与它画到屏上的那一帧同相。
    // 动画在长帧之后才定起点（就绪那一刻），自己另起一个钟会比它早一两帧。动画走完（被撤掉）就是终点；
    // 起步后一直没找到动画（工具栏没挂上），按帧时刻自己走同一条曲线兜底。
    if (Number.isNaN(toolbarTween.startMs)) toolbarTween.startMs = frameMs
    if (!toolbarTween.anim) toolbarTween.anim = toolbarSlideAnimation()
    const anim = toolbarTween.anim
    let p: number
    if (anim) {
      const duration = Number(anim.effect?.getTiming().duration) || TOOLBAR_SLIDE_MS
      p = anim.playState === 'idle' || anim.playState === 'finished' ? 1 : Number(anim.currentTime ?? 0) / duration
    } else p = (frameMs - toolbarTween.startMs) / TOOLBAR_SLIDE_MS
    p = Math.min(1, Math.max(0, p))
    setToolbarShownFraction(toolbarTween.from + (toolbarTween.to - toolbarTween.from) * outQuint(p))
    applyToolbarOffset()
    if (p < 1) toolbarTweenRaf = requestAnimationFrame(stepToolbarTween)
  }

  $effect(() => {
    const target = toolbarDisplayHidden ? 0 : 1
    untrack(() => {
      if (target === toolbarTween.to) return
      toolbarTween = { from: toolbarShownFraction(), to: target, startMs: Number.NaN, anim: null }
      if (toolbarTweenRaf === 0) toolbarTweenRaf = requestAnimationFrame(stepToolbarTween)
    })
  })
  $effect(() => {
    // 换屏（进出游玩屏 / 片头）、舞台或抽屉刚挂上时按此刻的比例落一次。
    void stageFollowsToolbar
    void screenFitEl
    void settingsDrawerEl
    untrack(applyToolbarOffset)
  })
  onMount(() => {
    const onResize = (): void => {
      viewportW = window.innerWidth
      viewportH = window.innerHeight
      applyToolbarOffset()
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (toolbarTweenRaf !== 0) cancelAnimationFrame(toolbarTweenRaf)
    }
  })
  /** 上一个过渡屏放行时的「最后一次交互时刻」：下一个（重开的）过渡屏沿用，闲置计时不因重开归零。 */
  let idleCarryMs = $state<number | null>(null)
  $effect(() => {
    if (screen.name !== 'play') restartToolbarHidden = false
  })
  /** 过渡屏读的谱面。**必须是 `$state.raw`**：`screen` 是深代理，从它里面取出的 `beatmap` 是 Proxy，过渡屏把谱面交给难度 worker 算星级时
   *  `postMessage` 会抛 `DataCloneError`（16b2 浏览器实测：星级永远是「—」）。这里放 `beginPlay` 收到的原始对象，与 `screen.beatmap` 同一个谱面。 */
  let playLoaderBeatmap = $state.raw<Beatmap | null>(null)
  /** 谱面库里存下的这份难度的无 mod 星级（导入时算的）：过渡屏星级胶囊的初值（官方 `GetBindableDifficulty` 的近似初值，设计报告 §3.4）。`null` = 库里没有可用的值。 */
  let playLoaderInitialStars = $state<number | null>(null)
  /** 16b S4：这份难度在谱面库里的身份（谱面集内容身份 + 难度文件名），全局星级缓存的键里有它，过渡屏据此命中选歌页刚算过的值。
   *  `undefined` = 还在查；`null` = 查不到 / 读失败（过渡屏改用私有缓存，不碰全局缓存）。与 `playLoaderInitialStars` 同一次读库、同时到。 */
  let playLoaderStarIdentity = $state<{ contentHash: string; difficultyFilename: string } | null | undefined>(undefined)

  /**
   * 读谱面库的轻量索引拿这份难度存下的无 mod 星级。`SongSelect` 的 `onStart` / `onWatch` 载荷里没有这个值（改载荷要动 `SongSelect.svelte`）,
   * 而 `beginPlay` 已经有 `setId` 与 `difficultyFilename`，所以在这里按它们查。读失败时没有初值（过渡屏改为等算出来再显示），不影响开局。
   */
  async function loadStoredStarRating(setId: string, difficultyFilename: string, session: number): Promise<void> {
    try {
      const meta = await setSource.metaOf(setId)
      if (session !== playSession) return
      const entry = meta?.sets.find((d) => d.difficultyFilename === difficultyFilename)
      const stored = entry?.starRating ?? 0
      playLoaderInitialStars = stored > 0 ? stored : null
      playLoaderStarIdentity = meta && entry ? { contentHash: meta.contentHash, difficultyFilename } : null
    } catch (err) {
      console.warn('[beginPlay] could not read the star rating stored in the library; the loader waits for it to be computed:', err)
      if (session === playSession) playLoaderStarIdentity = null
    }
  }

  /** 40：游玩内排行榜的历史成绩（选歌页那份清单，`loadLeaderboardHistory`）。`$state.raw`：只读的成绩记录，不需要深代理。
   *  每次开局现读（重试、看回放也走 `beginPlay`），所以打完一局点「重试」时，刚存下的那一条已经在里面——先等上一局的落库写完。
   *  读失败不影响开局：排行榜只有本局一行。 */
  let playLeaderboardHistory = $state.raw<readonly StoredScoreRecord[]>([])

  async function loadPlayLeaderboardHistory(setId: string, difficultyFilename: string, mods: readonly string[], session: number, playMode?: PlayModeId): Promise<void> {
    try {
      await awaitPendingScoreSave()
      const history = await loadLeaderboardHistory(
        { scores: playMode !== undefined ? scoreStoreFor(playMode) : scoreStore, library: setSource.meta },
        { setId, difficultyFilename, mods, playMode },
      )
      if (session === playSession) playLeaderboardHistory = history
    } catch (err) {
      console.warn('[beginPlay] could not read the history for the gameplay leaderboard; the leaderboard shows this run only:', err)
    }
  }

  /**
   * 46e：刚开始的这一局的开局材料，供结算页「回放」「重试」取用。**非 `$state`、不进 `screen`**：`screen` 是深代理，
   * 放进去的 `Replay` 会被包成 Proxy（见 `handleFinish` 里 `mods` 的同类注释）。谱面与音频不在这里存——重开时从归档重新取，
   * 与选歌页 `start(row)` 的取法相同（`decodeAudioData` 会中和传入的 ArrayBuffer，不能跨局复用）。
   */
  let lastPlay: {
    setId: string
    difficultyFilename: string
    beatmapMd5: string | undefined
    archive: BeatmapArchive | null
    mods: string[]
    /** 22i：本局 mod 的设置值，重试与 autoplay 重开时原样带上。 */
    modSettings: SelectedModSettings
    /** 本局的回放：实况局是刚录下的那份；重看局是正在看的那份（结算页的「回放」再看同一份，裁定 8）。autoplay 局没有。 */
    replay: Replay | undefined
    /** 这一局是哪一类（裁定 10）：实况、重看回放、autoplay。重试照官方重开同一类局（见 `handleResultsRetry`）。 */
    kind: 'live' | 'watch' | 'autoplay'
    /** 46h 修复轮 B（裁定 5）：这一局的游玩时间。实况局在 `handleFinish` 进结算页时记下（与落库同一个值）；看回放是那条成绩的 `playedAt`；autoplay 没有。 */
    playedAt: number | undefined
    /** #160: retry and autoplay restarts play the same arcade mode again (replays carry it in `replay.mode`). */
    arcadeMode?: ArcadeModeId
  } | null = null

  /** 21b-2：换局时旧 `Gameplay` 卸载收尾完成的信号（`Gameplay` 的 `onTeardown`）。只在 `beginPlay(…, true)` 等它的那一段非空。 */
  let oldGameplayGone: (() => void) | null = null

  function handleGameplayTeardown(): void {
    const done = oldGameplayGone
    oldGameplayGone = null
    done?.()
  }

  async function beginPlay(payload: PlayContext & { setId: string }, replacingPlay = false, restart: 'normal' | 'quick' | null = null): Promise<void> {
    // 官方 `SoloSongSelect.cs:99`：加载页（或游玩）已经存在时忽略再次开局。
    // `replacingPlay`（21b-2）：失败层上「观看保存下来的失败成绩」是从游玩屏里发起的，换掉当前这一局（官方 `PresentScore` 在 `Player` 之上推 `ReplayPlayerLoader`），不受这条挡。
    if (screen.name === 'play' && !replacingPlay) return
    // 203：与谱面、皮肤无关的渲染器重活（catch 的图集烘焙 / 读盘）在点「开始」这一刻就发起，不等过渡屏进场（真实时钟约 0.7–0.9 s）与游玩屏挂载；
    // 游玩屏装配起点（`Gameplay.svelte`）仍会调同一个，拿到的是同一个 Promise。
    warmModeRenderer(payload.arcadeMode ?? payload.beatmap.general.mode)
    // 换局：旧 `Gameplay` 要到失败层淡出（200 ms）走完才卸载，它的收尾会清纹理桥、删 `window.__ow*` 钩子。新的一局的 `Gameplay` 必须在它卸载完之后再挂，
    // 否则收尾落到新实例头上（回放的帧循环取不到跟随点纹理而抛错，回放停在开头）。信号要在下面把 `skinReadyForPlay` 置假（旧实例开始卸载）之前建好。
    const oldGone = replacingPlay ? new Promise<void>((resolve) => (oldGameplayGone = resolve)) : null
    // 22g：mods 里有 AT（或 CN）就是 autoplay 局——官方 `SoloSongSelect.createPlayer`（`:129-145`）按 mods 里有没有会造回放的 mod（`OfType<ICreateReplayData>()`，`:133`）换 `ReplayPlayer`；
    // 面板里选 AT / CN 与 Ctrl+Enter 追加 AT 走同一条路。有回放的（重看）不受影响。
    const autoplay = payload.autoplay === true || (payload.replay === undefined && hasAutoplayMod(payload.mods))
    // 第三修复轮 gap3：记下"刚打的是哪个具体难度"——官方全局 `Beatmap.Value` 的等价物，
    // 见 `lastSelection` 头注释。重看入口同样经过"选中一个具体难度"，同一份逻辑适用。
    lastSelection = { setId: payload.setId, difficultyFilename: payload.difficultyFilename ?? '' }
    lastPlay = {
      setId: payload.setId,
      difficultyFilename: payload.difficultyFilename ?? '',
      beatmapMd5: payload.beatmapMd5,
      archive: payload.archive ?? null,
      mods: [...payload.mods],
      modSettings: payload.modSettings ?? {},
      replay: payload.replay,
      kind: payload.replay !== undefined ? 'watch' : autoplay ? 'autoplay' : 'live',
      playedAt: payload.playedAt,
      arcadeMode: payload.arcadeMode,
    }
    enterPlayLease() // 38g：官方 Push `PlayerLoader`（重看是 `ReplayPlayerLoader`，继承它）取租约，见上面「游玩与结算期间的点唱机租约」。
    // draft `12-shell-navigation.md` §2.3「进入游玩时点唱机让位」——16b 裁定 R5：**不在点击时让位**，挪到放行时
    // （`handleLoaderRelease`）。过渡屏期间点唱机继续播；它此刻手里的就是被玩的这份（43s、D166：选歌页的 `start()` 先把它选中）。
    const gate = createStartGate()
    const session = ++playSession
    playGate = gate
    skinReadyForPlay = false
    loaderContentIn = false
    gameplayAssembled = false
    loaderMounted = true
    retiringLoader = null // 251：上一个过渡屏的返回退场还没走完就又开局：它随 `loaderEpoch` 换成新的。
    // 16d：`restart` 不为空 = 从结算页按住 `quickRetry`（`'quick'`，官方 `ResultsScreen` → `player.Restart(true)`，`ResultsScreen.cs:195-232`）或点底栏「重试」
    // （`'normal'`，48m，官方 `RetryButton.cs:51` → `player.Restart()`）回到过渡屏：与游玩屏里的重开同一套——
    // 重试次数续数、闲置计时沿用、浮层关掉、工具栏隐藏；首次进场（选歌页来的）与换局（观看保存下来的失败成绩）一切归零。
    playRestart = restart
    loaderEpoch++
    if (restart === null) {
      playRestartCount = 0
      idleCarryMs = null
      restartToolbarHidden = false
    } else {
      playRestartCount = retryCountAfterRestart(playRestartCount)
      restartToolbarHidden = true
      void closeSettings()
    }
    retiringGameplay = false
    playLoaderBeatmap = payload.beatmap
    playLoaderInitialStars = null
    playLoaderStarIdentity = undefined
    loadStoredStarRating(payload.setId, payload.difficultyFilename ?? '', session).catch(ignoreReportedStorageFailure)
    playLeaderboardHistory = []
    loadPlayLeaderboardHistory(payload.setId, payload.difficultyFilename ?? '', payload.mods, session, payload.arcadeMode).catch(ignoreReportedStorageFailure)
    screen = {
      name: 'play',
      phase: 'loader',
      beatmap: payload.beatmap,
      audioBytes: payload.audioBytes,
      backgroundBytes: payload.backgroundBytes ?? null,
      mods: payload.mods,
      modSettings: payload.modSettings,
      beatmapMd5: payload.beatmapMd5,
      replay: payload.replay,
      archive: payload.archive ?? null,
      difficultyFilename: payload.difficultyFilename,
      autoplay,
      playedAt: payload.playedAt,
      arcadeMode: payload.arcadeMode,
    }
    // 39c-manage 修复轮 1 item 1：切到游玩屏之前先等启动时那次皮肤恢复完成，见 `awaitSkinRestoreBeforePlay` 头注释。
    // 16b：这段等待现在发生在过渡屏上（用户有反馈），次序约束不变：必须在挂 `Gameplay` 之前。
    await awaitSkinRestoreBeforePlay()
    if (session !== playSession) return
    if (oldGone) {
      await oldGone
      if (session !== playSession) return
    }
    // 39c-manage 修复轮 2（leader 裁定 2026-09-23 item 1）：恢复慢于 `awaitSkinRestoreBeforePlay`
    // 的 3000ms 超时时，上面那行等不到真正的恢复结果就会放行——这里挂起"恢复"这个来源，
    // 晚到的结果不会在游玩中生效，见 `currentSkin.ts` `setSkinApplyDeferred` 头注释。必须在
    // `Gameplay` 真正挂载之前调用，且不能提前到 `awaitSkinRestoreBeforePlay()` 之前——
    // 提前的话，超时之内正常完成的恢复也会被当成"游玩中"误挂起。
    setSkinApplyDeferred(true)
    enterPlayLease() // 38g：等待期间若被「首页」还掉了租约，这里补回（幂等）。
    skinReadyForPlay = true
  }

  async function handleStart(payload: {
    beatmap: Beatmap
    audioBytes: ArrayBuffer
    backgroundBytes?: Uint8Array | null
    mods?: readonly string[]
    modSettings?: SelectedModSettings
    beatmapMd5?: string
    setId: string
    difficultyFilename: string
    archive?: BeatmapArchive | null
    arcadeMode?: ArcadeModeId
  }, restart: 'normal' | 'quick' | null = null): Promise<void> {
    await beginPlay({
      beatmap: payload.beatmap,
      audioBytes: payload.audioBytes,
      backgroundBytes: payload.backgroundBytes ?? null,
      mods: payload.mods ?? [],
      modSettings: payload.modSettings,
      beatmapMd5: payload.beatmapMd5,
      archive: payload.archive ?? null,
      difficultyFilename: payload.difficultyFilename,
      setId: payload.setId,
      arcadeMode: payload.arcadeMode,
    }, false, restart)
  }

  /**
   * 30 号票：从排行榜点开一条历史成绩——成绩详情页。页面就是结算页（同一个 `Results`，同一套判定分布 / UR / 热力图组件，spec 故事 251），
   * 数据由选歌页交来的 `ScoreDetail` 给出：能重新模拟时是回放重新算出的终局（`resimulateReplay`），不能时只有存档字段加一句原因（`statsUnavailable`）。
   * 没有「重试」（官方 `ResultsScreen.cs:211` 没有 player 就没有这个按钮）；「回放」走 `handleResultsWatchReplay`，所以先把这份回放记进 `lastPlay`（`kind: 'watch'`）。
   * 与刚打完一局的结算页一样锁住点唱机的选中、放开音轨控制（官方 `ResultsScreen.cs:45-47`；还在 `handleBackToSelect` / `handleToolbarHome`）。
   */
  async function handleOpenScore(payload: { record: StoredScoreRecord; detail: ScoreDetail; setId: string; difficultyFilename: string; archive: BeatmapArchive | null; online?: boolean }): Promise<void> {
    const { record, detail, setId, difficultyFilename, archive } = payload
    const beatmap = detail.beatmap
    // mods 以回放自带的为准（与看回放同一条约定，`ReplayPlayerLoader.cs:24-31`）；没有回放时取存档记下的。
    const mods = detail.kind === 'resimulated' ? [...detail.replay.mods] : [...record.mods]
    // 22i：设置值同理取回放携带的（格式 1 的回放没有，全取默认）；没有回放时存档不记设置值，取默认。
    const modSettings: SelectedModSettings = detail.kind === 'resimulated' ? deserializeSelectedModSettings(modRulesetOf(detail.replay.mode), detail.replay.modSettings) : {}
    const starRating = await detailStarRatingFor(setId, difficultyFilename, detail.beatmap, record.mode, starModsFor(record.arcade ?? record.mode, mods), modSettings)

    lastSelection = { setId, difficultyFilename }
    lastPlay =
      detail.kind === 'resimulated'
        ? { setId, difficultyFilename, beatmapMd5: record.beatmapMd5, archive, mods, modSettings, replay: detail.replay, kind: 'watch', playedAt: record.playedAt, arcadeMode: record.arcade }
        : null
    jukebox.setSelectionLocked(true)
    jukebox.setTrackControlAllowed(true)

    screen = {
      name: 'results',
      state: detail.state,
      mode: record.arcade ?? record.mode,
      // 热力图要的是这一局实际打的 CS（开了 HR 时不同于生谱面），与 `handleFinish` 同一个算法；没有谱面时没有热力图，这个数不会被读。
      circleSize: beatmap ? applyModsToBeatmap(beatmap, mods, modSettings).difficulty.circleSize : 0,
      ...(beatmap ? resultsTimingOf(record.mode, applyModsToBeatmap(beatmap, mods, modSettings), mods, modSettings) : {}),
      ...(beatmap && record.arcade !== undefined ? { greatWindowMs: arcadeGreatWindowMs(record.arcade, beatmap.difficulty, mods) } : {}),
      hasHiddenOrFlashlight: hasSilverRankMod(mods),
      controlPoints: beatmap?.controlPoints,
      beatmapInfo: beatmap
        ? resultsBeatmapInfoOf(beatmap.metadata)
        : { title: record.title, titleUnicode: record.titleUnicode, artist: record.artist, artistUnicode: record.artistUnicode, creator: '', version: record.version },
      mods,
      starRating,
      canWatchReplay: detail.kind === 'resimulated',
      // 99：详情页同样有谱面背景：取归档里这份谱面的背景图（取不到、没有谱面时没有图，画兜底渐变）。
      background: beatmap && archive && beatmap.backgroundFile ? resultsBackgroundOf(beatmap, getArchiveFile(archive, beatmap.backgroundFile)) : null,
      playTimeline: false,
      playedAt: record.playedAt,
      // #50 D2：官方成绩（选歌页官方榜点开）不带哈希：结算页据它取的是本机同谱面成绩（成绩轮播、个人最佳），官方成绩不在其中。
      beatmapMd5: payload.online === true ? undefined : record.beatmapMd5,
      detail: true,
      ...(payload.online === true ? { onlineScore: true as const } : {}),
      statsUnavailable:
        detail.kind === 'unavailable' ? (detail.judgementCounts === 'stored' ? statsUnavailableMessageCountsStored(detail.reason) : statsUnavailableMessage(detail.reason)) : undefined,
      judgementCountsStored: detail.judgementCounts === 'stored',
    }
  }

  /**
   * 56：详情页的星级——谱面还在库时按这条成绩的 mods 与设置值现算（官方 `ExpandedPanelMiddleContent.cs:67-72`），结果写进全局星级缓存（与选歌页同一把键、同一个计算入口），
   * 缓存命中不重算；算不出时退回库里存的无 mod 星级；库里没有的难度没有值（「—」）。规则与单测在 `scores/detailStarRating.ts`。
   * 调用方在 `await` 之后才切到详情页，所以详情页第一帧就是终值。
   */
  async function detailStarRatingFor(
    setId: string,
    difficultyFilename: string,
    beatmap: Beatmap | null,
    mode: RulesetId,
    mods: readonly string[],
    modSettings: SelectedModSettings,
  ): Promise<number | null> {
    const meta = await setSource.metaOf(setId)
    const entry = meta?.sets.find((d) => d.difficultyFilename === difficultyFilename)
    return resolveDetailStarRating(
      { cache: beatmapDifficultyCache, calculate: calculateStarRatingForDisplay },
      { library: meta && entry ? { contentHash: meta.contentHash, difficultyFilename, starRating: entry.starRating } : null, beatmap, mode, mods, modSettings },
    )
  }

  async function handleWatch(payload: {
    beatmap: Beatmap
    audioBytes: ArrayBuffer
    backgroundBytes?: Uint8Array | null
    replay: Replay
    setId: string
    difficultyFilename: string
    archive?: BeatmapArchive | null
    /** 46h 修复轮 B（裁定 5）：那条成绩的游玩时间（`SongSelect` 的 `onWatch` 带来；结算页「回放」再看时，传的是 `lastPlay` 记的那个）。 */
    playedAt?: number
    /** #17 PR-3：这张难度的身份哈希（从结算页、失败层再看回放时带上），看完回放回到的结算页据此取同谱面的其他成绩。重看不落库（`handleFinish` 只存录下回放的真人局），带着它不产生新记录。 */
    beatmapMd5?: string
  }, replacingPlay = false, restart: 'normal' | 'quick' | null = null): Promise<void> {
    // mods 取回放自带的（`ReplayPlayerLoader.cs:24-31`）；22i：设置值也取回放携带的（格式 1 的回放没有，全取默认）。
    await beginPlay({
      beatmap: payload.beatmap,
      audioBytes: payload.audioBytes,
      backgroundBytes: payload.backgroundBytes ?? null,
      mods: payload.replay.mods,
      modSettings: deserializeSelectedModSettings(modRulesetOf(payload.replay.mode), payload.replay.modSettings),
      replay: payload.replay,
      archive: payload.archive ?? null,
      difficultyFilename: payload.difficultyFilename,
      setId: payload.setId,
      playedAt: payload.playedAt,
      beatmapMd5: payload.beatmapMd5,
      // #160: an arcade replay carries its arcade mode as `mode`.
      arcadeMode: isArcadeMode(payload.replay.mode) ? payload.replay.mode : undefined,
    }, replacingPlay, restart)
  }

  /**
   * 21b-2：失败层「保存成绩」（官方 `Player.prepareAndImportScoreAsync(forceImport: true)`，`Player.cs:888-925`）。失败的一局默认不入库（`handleFinish` 的 `!state.hasFailed`，
   * 官方缺省），只有点保存（或 F1）才写：等级 F、带这一局录下的回放（`failedScoreInput`）。写完才 resolve，值是写入的游玩时刻（epoch 毫秒）。
   * 登记进 `pendingScoreSave`（吞掉错误的那一份）：保存还没写完就点「退出」，回选歌页之前会等它。
   */
  function handleSaveFailedScore(state: ModeRulesetScoreState, replay: Replay): Promise<number> {
    if (screen.name !== 'play' || !screen.beatmapMd5) return Promise.reject(new Error(t(AppStrings.noRunToSave)))
    const { beatmap, mods, beatmapMd5, arcadeMode } = screen
    const playedAt = Date.now()
    const runMode = arcadeMode ?? beatmap.general.mode
    const saving = saveScore(scoreStoreFor(runMode), { ...failedScoreInput({ beatmapMd5, beatmap, mods, state, replay, playedAt }), ...arcadeFieldOf(runMode) }).then(() => playedAt)
    pendingScoreSave = saving.catch(() => undefined)
    return saving
  }

  /**
   * 21b-2：失败层上已保存之后点「观看回放」（官方 `PresentScore(…, ScorePresentType.Gameplay)`）：照结算页「回放」的取法重新取这一局的谱面与音频
   * （`loadPlayMaterials`，音频字节不能跨局复用），换掉当前的游玩屏进入回放。返回 `true` = 切换已开始；`false` = 没切成，失败层照旧。
   * 取材料的等待里用户点了退出（离开游玩会让 `playSession` 加一），就不再切。
   */
  async function handleWatchSavedFailure(replay: Replay, playedAt: number): Promise<boolean> {
    const play = lastPlay
    if (screen.name !== 'play') return false
    if (!play?.archive) {
      pushError(t(AppStrings.replaySourceMissing))
      return false
    }
    const session = playSession
    try {
      const materials = await loadPlayMaterials(play.archive, play.difficultyFilename)
      if (session !== playSession || screen.name !== 'play') return false
      if (!materials) {
        pushError(t(AppStrings.replayDifficultyMissing))
        return false
      }
      await handleWatch(
        { ...materials, replay, playedAt, beatmapMd5: play.beatmapMd5, setId: play.setId, difficultyFilename: play.difficultyFilename, archive: play.archive },
        true,
      )
      return true
    } catch (err) {
      pushError(t(AppStrings.watchReplayFailed, { reason: errorText(err) }))
      return false
    }
  }

  /**
   * 16d：游玩屏里的重开（`Gameplay` 的 `onRestart`）。回到过渡屏、新建一局：先挂新的过渡屏（以此刻为重开零点），旧一局的 `Gameplay` 卸载（普通重开留 250 ms，
   * 对应官方旧 `Player` 的 `FadeOut(250)`；快速重开立刻，`skipExitTransition`，`Player.cs:1293-1295`），等它卸载收尾完成（`onTeardown`）、过渡屏的进场缩放走完
   * （快速重开立刻）之后，再挂新的 `Gameplay`——两个实例的收尾与装配不重叠（同 21b-2 的换局）。
   */
  async function restartPlay(quick: boolean): Promise<void> {
    if (screen.name !== 'play') return
    const session = ++playSession
    const oldGone = new Promise<void>((resolve) => (oldGameplayGone = resolve))
    // 新一局的放行闸与装配状态；旧闸已经兑现过（旧一局是放行之后才可能重开），不需要取消。
    playGate = createStartGate()
    skinReadyForPlay = false
    loaderContentIn = false
    gameplayAssembled = false
    loaderMounted = true
    playRestart = quick ? 'quick' : 'normal'
    playRestartCount = retryCountAfterRestart(playRestartCount)
    loaderEpoch++
    // 官方 `prepareForRestart` 置 `hideOverlays`：已打开的浮层关掉（点唱机面板随工具栏隐藏而收起）、工具栏隐藏。
    restartToolbarHidden = true
    void closeSettings()
    retiringGameplay = !quick
    if (screen.name === 'play') screen.phase = 'loader'
    if (!quick) {
      await new Promise<void>((resolve) => setTimeout(resolve, RESTART_RETIRE_MS))
      if (session !== playSession) return
      retiringGameplay = false
    }
    await oldGone
    if (session !== playSession) return
    skinReadyForPlay = true
  }

  /** 普通重开时旧一局停在最后一帧的时长：官方旧 `Player` 的 `FadeOut(250)`（`Player.cs:1286-1288`）。 */
  const RESTART_RETIRE_MS = 250

  /** 过渡屏放行（官方 `PlayerLoader.OnSuspending`，`:411-427`）。顺序是裁定 R5 的硬约束，别调换。`lastInteractionMs`：闲置计时的最后一次交互时刻，交给下一次重开的过渡屏沿用。 */
  function handleLoaderRelease(lastInteractionMs: number): void {
    idleCarryMs = lastInteractionMs
    // #135：点唱机让位之前读它（过渡屏期间它照常在放这首整曲）：接续点 = 此刻的位置。只用一次，重开从头开。
    roamResumeFacts = roamResumeFactsNow()
    roamResumePress = null
    // 0 与 1 在 `resultsExits.loaderRelease()` 里依次做：0. 重试 / 回放前结算页还在放的歌，到放行这一刻才交出去（过渡加载页期间照常放，同点唱机的 #73 模型）；
    // 1. 点唱机让位（非用户暂停，不碰 `#userPauseRequested`）：此后游玩曲目起播，不会与它同时在响
    resultsExits.loaderRelease()
    releaseLoaderSweep() // 2. 立即摘滤镜（官方 `RemoveAndDisposeImmediately`）
    playGate?.release() // 3. 兑现 `startGate`：`Gameplay` 挂输入、`clock.play`、切 `playing`
    if (screen.name === 'play') screen.phase = 'playing'
    roamGameplayStarted()
  }

  /** #135：放行这一刻的接续材料（适用条件由 `Gameplay` 开局时按 `roam/resumeFromRadio.ts` 判）。不是漫游台「开始游玩」开的实况局为 `null`。 */
  function roamResumeFactsNow(): RoamResumeFacts | null {
    const press = roamResumePress
    if (press === null || playOrigin !== 'roam' || screen.name !== 'play' || screen.replay !== undefined) return null
    return {
      enabled: getSetting(SETTINGS_SCHEMA.roamResumeFromRadio),
      radioTrackId: radioTrackId(press.onlineSetId),
      atPress: press.jukebox,
      atRelease: jukeboxResumeReading(),
      releasedAtPerfMs: performance.now(),
    }
  }

  /** 过渡屏退场动画走完。放行之后只是卸载覆盖层；Esc / 侧键 / 返回钮之后（早已回到选歌页，见 `handleLoaderBack`）撤掉还在播退场的过渡屏。 */
  function handleLoaderExited(reason: 'released' | 'back'): void {
    if (reason === 'released') {
      loaderMounted = false
      return
    }
    retiringLoader = null
  }

  /**
   * 251 / B-N2：过渡屏上按了返回（Esc / 侧键 / 返回钮），退场开始的那一刻就回选歌页。官方 `PlayerLoader.OnExiting`（`PlayerLoader.cs:429-438`）`ContentOut()`、
   * 屏幕延后 300 ms 才过期，栈在同一帧对选歌页调 `OnResuming`（`SongSelect.cs:671-689`，`FadeIn(300, OutQuint)`），两者交叉。
   * 过渡屏凭 `retiringLoader`（离开时那一份游玩屏的快照）留在原处播完退场，`onExited('back')` 才撤；`Gameplay` 随屏幕切换卸载（官方 `cancelLoad()`，`:431`）。
   */
  function handleLoaderBack(): void {
    if (screen.name !== 'play') return
    retiringLoader = screen
    handleBackToSelect().catch(ignoreReportedStorageFailure)
  }

  /** 335：分包加载失败后的刷新提示是否打开着（模板里的 `ConfirmDialog`）。 */
  let staleBundleOpen = $state(false)
  /** 335：还有导入没有完成时，刷新提示里要说一句（刷新会中断导入）。跟着通知队列走，提示开着的时候导入开始或结束都会更新。 */
  // #76：进度卡转进面板之后就不在托盘里了，所以看「全部活着的通知」（`getLive`），不是只看托盘。
  let importInProgress = $state(hasOngoingImportCard(getLive()))
  $effect(() => subscribeLive(() => (importInProgress = hasOngoingImportCard(getLive()))))

  /**
   * `Gameplay` 装配失败：官方 `PlayerLoader.cs:726-729` `Exit()`，回选歌页并发通知。
   * 335：分包加载失败（发布之后旧页面请求的分包已被删掉）不是谱面的错，页内重试也不会好（浏览器缓存了失败的模块请求），只能刷新：
   * 不再显示「谱面加载失败」，改弹刷新提示；刷新只在玩家点按钮时发生，不自动刷新。
   */
  function handleGameplayLoadError(message: string, cause: unknown): void {
    if (isChunkLoadFailure(cause)) staleBundleOpen = true
    else pushError(t(AppStrings.beatmapLoadFailed, { reason: message }))
    handleBackToSelect('none').catch(ignoreReportedStorageFailure)
  }

  /** #87 D5：电台自动接过手的那一局录下的回放 → 那一局的摘要。结算页「回放」再看一遍时（`lastPlay.kind === 'watch'`，重看没有裁决），
   *  看完的结算页照原来那一局显示手打段统计与标签，不退回整局的数。 */
  const radioRunOfReplay = new WeakMap<Replay, RadioRunSummary>()

  function handleFinish(state: ModeRulesetScoreState, recordedReplay?: Replay, handOffTrack?: () => void, liveRun?: RadioRunSummary): void {
    const run = liveRun ?? (lastPlay?.kind === 'watch' && lastPlay.replay !== undefined ? radioRunOfReplay.get(lastPlay.replay) : undefined)
    if (liveRun !== undefined && !radioRunStorable(liveRun) && recordedReplay !== undefined) radioRunOfReplay.set(recordedReplay, liveRun)
    // #17 PR-1：游玩音轨的交接放在这道 guard 之后——不是真的进结算页（屏幕早已离开游玩）时，时钟留在 `Gameplay` 手里，随卸载销毁，不会变成没人管的孤儿。
    if (screen.name !== 'play' || !handOffIfEnteringResults(screen.name, handOffTrack)) return // 前半句给类型收窄，后半句是交接的闸（`resultsTrackWiring.ts`）
    // 39c-manage 修复轮 2：离开游玩屏——若恢复挂起期间有晚到的结果，这里当场套用 + 通知
    // （清空纹理缓存安全：`Gameplay` 在它的 `finishRun` 里先 `stopFrameLoop()` 才调到这里，之后没有帧会再去同步取纹理；
    // 注意 `Gameplay` 卸载是异步的，`GameplayMenu` 淡出 200 ms 里它还挂着，安全靠的是「帧循环已停」，不是「已经不在游玩里」），
    // 见 `currentSkin.ts` `setSkinApplyDeferred` 头注释。必须在读 `screen` 字段（下面这行）以及重新赋值 `screen` 之前调用——顺序不影响
    // 正确性（`setSkinApplyDeferred` 不碰 `screen`），提前调用只是让"离开游玩"这个语义更醒目。
    setSkinApplyDeferred(false)
    // 38g（D178）：进入结算页——官方 `ResultsScreen.cs:47` `AllowGlobalTrackControl => true`，音轨控制恢复；选中仍锁
    // （`ResultsScreen.cs:45`，与 `PlayerLoader` 共用同一份租约，直到 `handleBackToSelect` / `handleToolbarHome` 才还）。
    jukebox.setTrackControlAllowed(true)
    // 落库要用的值必须在下面这行把 `screen` 重新赋值成 `'results'` 之前先摘出来。
    const { beatmap, mods, beatmapMd5, modSettings, backgroundBytes, arcadeMode } = screen
    const mode = beatmap.general.mode
    // #160: the results screen and the score store follow the play mode; `mode` (the source) stays the star-rating and record key.
    const runMode: PlayModeId = arcadeMode ?? mode
    // 热力图要的是**这一局实际打的** CS：`beatmap` 是生谱面，开了 HR 时两者不同。
    // 与 `Gameplay` 用同一个函数、同一组 mods 算，不另写一份 CS 换算。
    const moddedBeatmap = applyModsToBeatmap(beatmap, mods, modSettings)
    const circleSize = moddedBeatmap.difficulty.circleSize
    const hasHiddenOrFlashlight = hasSilverRankMod(mods)

    // 46e：结算页头部与底栏要的几样。星级取全局缓存里这一局（同一把键、同一组 mods）的值——开局时加载屏已经按它算过、写过缓存；
    // 没有缓存时，无 mod 的局回退到库里存的无 mod 星级，有 mod 的局显示「—」（不拿无 mod 值冒充带 mod 的结果）。
    const modList = [...mods]
    const starIdentity = playLoaderStarIdentity
    const cachedStars = starIdentity
      ? beatmapDifficultyCache.get(starRatingCacheKey(starIdentity.contentHash, starIdentity.difficultyFilename, mode, [...starModsFor(runMode, modList)], modSettings))
      : undefined
    const starRating = cachedStars ?? (starModsFor(runMode, modList).length === 0 ? playLoaderInitialStars : null)
    // 真人局录下的回放换上去；重看局没有录制（`recorder` 恒为 null），保留那份被重看的回放，结算页的「回放」照常可用（裁定 8）。
    if (lastPlay && recordedReplay !== undefined) lastPlay.replay = recordedReplay
    const replayAvailable = lastPlay !== null && (lastPlay.replay !== undefined || lastPlay.kind === 'autoplay')
    // 46h（裁定 5，官方 `SubmittingPlayer.cs:196` 的 `score.ScoreInfo.Date = DateTimeOffset.Now`）：实况局的游玩时间在进结算页时取一次，
    // 结算页与落库（下面的 `saveScore`）用同一个值，两边显示同一分钟。
    const playedAt = Date.now()
    // 46h 修复轮 B：实况局把这一刻记进 `lastPlay`，结算页「回放」再看一遍时，看回放的结算页显示的是它（见下面 `screen` 的 `playedAt` 那一行）。
    if (lastPlay !== null && lastPlay.kind === 'live') lastPlay.playedAt = playedAt

    // #87 D5：电台自动接过手的混合局，结算页的准确率、判定计数、连击、命中统计只算手打段（`resultsStateForRun`）；页头写手打 X / 总 Y。纯自动的一局标「电台 · 自动」。
    // D4：结束时自动在手（或调谐抽屉的「手打结算后自动下一首」开着、真人打完）的漫游实况局，结算页的「下一张漫游谱面」走倒数（`autoNext`）。
    const endedUnderAuto = run?.endedUnderAuto === true
    const autoNextEligible = playOrigin === 'roam' && roamSessionAlive() && lastPlay?.kind === 'live' && (endedUnderAuto || getSetting(SETTINGS_SCHEMA.roamAutoNextAfterHuman))
    screen = {
      name: 'results',
      state: resultsStateForRun(state, run),
      mode: runMode,
      circleSize,
      hasHiddenOrFlashlight,
      controlPoints: beatmap.controlPoints,
      beatmapInfo: resultsBeatmapInfoOf(beatmap.metadata),
      mods: modList,
      starRating,
      canWatchReplay: replayAvailable,
      beatmapMd5,
      background: resultsBackgroundOf(beatmap, backgroundBytes),
      playTimeline: lastPlay !== null && lastPlay.kind !== 'autoplay',
      ...resultsTimingOf(mode, moddedBeatmap, mods, modSettings),
      ...(arcadeMode !== undefined ? { greatWindowMs: arcadeGreatWindowMs(arcadeMode, beatmap.difficulty, mods) } : {}),
      // 46h 修复轮 B（裁定 5）：实况局用这一局的时刻；看回放用 `lastPlay` 里记的那条成绩的日期；autoplay 不传。这一处决定，别处不再补。
      playedAt: lastPlay === null || lastPlay.kind === 'autoplay' ? undefined : lastPlay.kind === 'live' ? playedAt : lastPlay.playedAt,
      // #135：中段接续的一局另带 `resumed`（结算页「中段接续 · 不计成绩」，与回退标签同一行）。
      ...(run !== undefined && run.kind !== 'human' && run.human !== null
        ? { radioRun: { kind: run.kind, humanJudged: run.human.humanJudged, total: run.human.total, ...(run.rewound ? { rewound: true } : {}), ...(run.resumed ? { resumed: true } : {}) } }
        : run !== undefined && (run.rewound || run.resumed)
          ? { radioRun: { kind: 'human' as const, humanJudged: 0, total: 0, ...(run.rewound ? { rewound: true } : {}), ...(run.resumed ? { resumed: true } : {}) } }
          : {}),
      ...(autoNextEligible ? { autoNext: { keepAuto: endedUnderAuto } } : {}),
    }
    // #87：电台自动接过手的一局（只有漫游的一局会有）不进成绩库（决定 Q1）；漫游历史照写（`roamResults`）。
    // #121：seek 过、回退过的一局同样不进成绩库（`radioRunStorable`）。
    const everAuto = run?.everAuto === true
    const storable = radioRunStorable(run)
    const roamRecorded = roamResults(beatmapMd5 ?? '', beatmap.metadata.beatmapId, modList, state.accuracy, run, arcadeMode)
    // #87 D5：漫游的一局只有真人打完（自动从没接过手）才写「最近游玩」（开局时不写，见 `startRoamPlay`）。
    if (playOrigin === 'roam' && lastPlay?.kind === 'live' && !everAuto && beatmapMd5) markPlayed(lastPlayedStore, beatmapMd5).catch(ignoreReportedStorageFailure)
    // #87 Q12：在隐藏的标签页里打完：结算页的音轨放完之后，电台接着放下一首完整的歌；别的动作等回到前台。
    const resultsScreen = screen
    if (playOrigin === 'roam' && roamRecorded !== null) {
      handOffHiddenResultsToRadio(roamRecorded, {
        hidden: () => document.hidden,
        onVisible(listener) {
          const onChange = () => {
            if (!document.hidden) listener()
          }
          document.addEventListener('visibilitychange', onChange)
          return () => document.removeEventListener('visibilitychange', onChange)
        },
        resultsTrack,
        stillOnResults: () => screen === resultsScreen,
        playNext: () => roamRadio()?.playInBackground(),
      })
    }

    // 29 号票：真人游玩且通过（未失败）才落库——见官方 `Player.cs`：
    // `canShowResults = ... && GameplayState.HasPassed`，失败的一局默认不写本地成绩库（用户
    // 显式"保存回放"才强制写，入口是失败层的保存成绩钮，见 `handleSaveFailedScore`，21b-2）。`recordedReplay` 非空是"这确实是一次
    // 真人录制"的信号——重看/autoplay 时 `Gameplay.svelte` 的 `recorder` 恒为 null，第二个
    // 参数天然是 `undefined`，这条门槛已经自然挡掉"重放同一局又在库里多存一条"的重复记录。
    if (recordedReplay && !state.hasFailed && beatmapMd5 && storable) {
      pendingScoreSave = saveScore(scoreStoreFor(runMode), {
        ...arcadeFieldOf(runMode),
        beatmapMd5,
        mode,
        title: beatmap.metadata.title,
        titleUnicode: beatmap.metadata.titleUnicode,
        artist: beatmap.metadata.artist,
        artistUnicode: beatmap.metadata.artistUnicode,
        version: beatmap.metadata.version,
        totalScore: state.totalScore,
        accuracy: state.accuracy,
        highestCombo: state.highestCombo,
        rank: state.rank,
        // `mods` 是 `screen`（`$state`）的一个字段——Svelte 5 深层响应式会把它包成 Proxy，
        // 而不是原生 `Array`。IndexedDB 的结构化克隆认不出这种 Proxy（`Array.prototype.slice`
        // 之类的方法能透传工作，但 `structuredClone`/IDB 的克隆算法不会），实测 `saveScore` 会
        // 静默抛 `DataCloneError: [object Array] could not be cloned`、整条落库调用被
        // `.catch` 吞掉——分数看起来正常结算，排行榜标签却永远是空的。展开成一份原生数组副本
        // 就完全绕开这个问题。
        mods: [...mods],
        replay: recordedReplay,
        // 48o：判定计数与满数照官方 `ScoreInfo.Statistics` / `MaximumStatistics` 存进记录（`scores/storedStatistics.ts`）。
        scoreResultCounts: state.scoreResultCounts,
        maximumResultCounts: state.maximumResultCounts,
        now: () => playedAt,
      }).catch((err) => {
        // 存档失败不该拖垮已经在玩家眼前的结算页——分数早就算完了。
        console.warn('Failed to save the local score (the results screen is unaffected)', err)
      })
    }
  }

  // 29 号票修复轮核实 #9：落库不能 fire-and-forget。选歌页重新挂载时只在 onMount 里读一次成绩库，
  // 若写事务还没提交就开了读事务，排行榜会停在旧列表上。回到选歌页之前先等这一次落库结束
  // （IndexedDB 写入通常个位数毫秒；失败已在上面的 `.catch` 里吞掉，不会卡住返回）。
  let pendingScoreSave: Promise<unknown> | null = null

  async function awaitPendingScoreSave(): Promise<void> {
    const pending = pendingScoreSave
    if (pending) {
      await pending
      if (pendingScoreSave === pending) pendingScoreSave = null
    }
  }

  /**
   * 46e：从归档重新取一局的谱面、音频、背景——与选歌页 `start(row)` / `onWatch` 的取法逐句相同（每次都重新 `load()`，音频字节重新切一份）。
   * 取不到（归档里没有这份难度、没有音频）返回 `null`，调用方负责报错。
   */
  async function loadPlayMaterials(
    archive: BeatmapArchive,
    difficultyFilename: string,
  ): Promise<{ beatmap: Beatmap; audioBytes: ArrayBuffer; backgroundBytes: Uint8Array | null } | null> {
    const handle = archive.difficulties.get(difficultyFilename)
    if (!handle) return null
    const beatmap = await handle.load()
    const audio = getArchiveFile(archive, beatmap.general.audioFilename)
    if (!audio) return null
    const audioBytes = audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength) as ArrayBuffer
    const backgroundBytes = beatmap.backgroundFile ? (getArchiveFile(archive, beatmap.backgroundFile) ?? null) : null
    return { beatmap, audioBytes, backgroundBytes }
  }

  /**
   * 46e：结算页「重试」——照官方重开同一类局（裁定 10，`RetryButton.cs:50-51` 的 `player.Restart()`）：
   * 实况：走选歌页 `onStart` 的同一个 `beginPlay` 入口，并写最近游玩时间（与选歌页 `start()` 同一个标记函数，裁定 3）；
   * 重看回放 / autoplay：与结算页「回放」是同一件事（`handleResultsWatchReplay`），不写（官方 `ReplayPlayer` 不是 `SubmittingPlayer`，`ReplayPlayer.cs:31`）。
   */
  /** 结算页「重试」的点击入口（成绩详情页不传，所以包成具名函数，模板里才能写 `screen.detail ? undefined : retryFromResults`）。
   *  48m：官方 `RetryButton.cs:51` 是 `player.Restart()`，即 `Restart(quickRestart: false)`（`Player.cs:769-782`）——普通重开：过渡屏按重开进入
   *  （重开音效、重试次数续数、闲置计时沿用、浮层关掉、工具栏隐藏），不自动跳前奏；与游玩屏菜单「重试」同一个值（`restartPlay` 的 `'normal'`）。 */
  function retryFromResults(): void {
    handleResultsRetry('normal').catch(ignoreReportedStorageFailure)
  }

  /** 16d：结算页按住 `quickRetry` 触发（官方 `ResultsScreen` 的热键重试，`ResultsScreen.cs:195-232`：`player.Restart(true)`，离开结算页不淡出）：快速重开这一局 / 这次回放。
   *  成绩详情页（排行榜点开）没有这一局可重开，不传。 */
  function quickRetryFromResults(): void {
    handleResultsRetry('quick').catch(ignoreReportedStorageFailure)
  }

  async function handleResultsRetry(restart: 'normal' | 'quick'): Promise<void> {
    const play = lastPlay
    if (!play?.archive) {
      pushError(t(AppStrings.retrySourceMissing))
      return
    }
    // 44 段 C（C7，官方 `ResultsScreen.cs:211-227`）：重试是 `player.Restart` → 栈退回到 `Player`，结算页紧挨在它上方，所以响一声结算页的退出音。
    playScreenExitSound({ kind: 'makeCurrent', target: 'player' })
    if (play.kind !== 'live') {
      await handleResultsWatchReplay(restart)
      return
    }
    try {
      const materials = await loadPlayMaterials(play.archive, play.difficultyFilename)
      if (!materials) {
        pushError(t(AppStrings.retryDifficultyMissing))
        return
      }
      // 实况：空 md5 不写（见 `libraryFlags.ts`）。选歌页挂载时会重新读这份记录（`loadLastPlayedMap`），所以这里不碰 SongSelect 的内存镜像。
      // #87 D5：漫游开的一局（重试也是）在结算时按「真人打完」才写，见 `handleFinish`。
      if (play.beatmapMd5 && playOrigin !== 'roam') await markPlayed(lastPlayedStore, play.beatmapMd5)
      await handleStart({
        ...materials,
        mods: play.mods,
        modSettings: play.modSettings,
        beatmapMd5: play.beatmapMd5,
        setId: play.setId,
        difficultyFilename: play.difficultyFilename,
        archive: play.archive,
        arcadeMode: play.arcadeMode,
      }, restart)
    } catch (err) {
      pushError(t(AppStrings.retryFailed, { reason: errorText(err) }))
    }
  }

  /**
   * 46e：结算页「回放」——重看本局的回放（裁定 8）。真人局是刚录下的那份；重看局是正在看的那份（同一份，再看一遍）；
   * autoplay 局没有录下的回放，重开一局 autoplay（生成器对同一谱面、同一组 mods 给出同一份帧，`src/replay/autoplay/`）。
   * 没有可重看的内容时按钮不可用（见 `canWatchReplay`），这里的判空只是兜底。非实况局的「重试」也走这里（裁定 10）。
   */
  async function handleResultsWatchReplay(restart: 'normal' | 'quick' | null = null): Promise<void> {
    const play = lastPlay
    if (!play?.archive || (!play.replay && play.kind !== 'autoplay')) {
      pushError(t(AppStrings.noReplayToWatchAgain))
      return
    }
    try {
      const materials = await loadPlayMaterials(play.archive, play.difficultyFilename)
      if (!materials) {
        pushError(t(AppStrings.replayDifficultyMissing))
        return
      }
      if (play.replay) {
        await handleWatch({
          ...materials,
          replay: play.replay,
          playedAt: play.playedAt,
          beatmapMd5: play.beatmapMd5,
          setId: play.setId,
          difficultyFilename: play.difficultyFilename,
          archive: play.archive,
        }, false, restart)
      } else {
        await beginPlay({
          ...materials,
          mods: play.mods,
          modSettings: play.modSettings,
          beatmapMd5: play.beatmapMd5,
          setId: play.setId,
          difficultyFilename: play.difficultyFilename,
          archive: play.archive,
          autoplay: true,
          arcadeMode: play.arcadeMode,
        }, false, restart)
      }
    } catch (err) {
      pushError(t(AppStrings.watchReplayFailed, { reason: errorText(err) }))
    }
  }

  /** 44 段 C（C7）：当前屏幕对应官方屏幕栈上的哪一屏（规则在 `screenExitSounds.ts`）。 */
  function exitScreenOf(): ExitScreen {
    switch (screen.name) {
      case 'intro':
        return 'intro'
      case 'menu':
        return 'menu'
      case 'select':
      case 'roam': // #87 PR-C：漫游台与选歌页同级（紧挨主菜单之上）
        return 'select'
      case 'play':
        return screen.phase === 'loader' ? 'loader' : 'player'
      case 'results':
        return screen.detail ? 'resultsDetail' : 'results'
    }
  }

  /** 44 段 C（C7，官方 `OsuScreen.OnExiting`，`OsuScreen.cs:245-253`）：这次离开屏幕的导航该响退出音就响一声；在导航落地、`screen` 改掉之前调用。 */
  function playScreenExitSound(navigation: ExitNavigation): void {
    if (exitSoundPlays(exitScreenOf(), navigation)) uiSounds.play({ sample: 'screenBack', tag: 'screen-exit' })
  }

  /**
   * `sound`：官方这次离开是 `Exit()`（屏幕自己退出：游玩「退出」、结算页「返回」、过渡屏 Esc），还是 `MakeCurrent(选歌页)`（外部请求把栈退回选歌页）；
   * `'none'` = 不响（过渡屏装配失败：官方在 `Exit()` 之前先把 `ValidForResume` 置假，`PlayerLoader.cs:719-729`）。
   */
  async function handleBackToSelect(sound: 'exit' | 'makeCurrent' | 'none' = 'exit', reason: 'back' | 'present' = 'back'): Promise<void> {
    // #87 PR-C：漫游台开的局（含重试、Next）退出来回漫游台，不回选歌页（`backTargetAfterPlay`）。
    const target = backTargetAfterPlay(playOrigin, reason)
    // #87：没到结算就离开游玩（暂停菜单退出、失败后退出、过渡屏 Esc、装配失败）：流不前进，那张卡留在台上标「试过」。
    if (screen.name === 'play' && roamSessionAlive() && roamHookApplies(lastPlay?.kind)) existingAppRoam()?.session.abandon()
    resultsExits.leaving() // #17 PR-1：下面要等落库，结算页那条音轨不等，点了就停（并关掉音轨控制，直到下面还租约）
    if (sound === 'exit') playScreenExitSound({ kind: 'exit' })
    else if (sound === 'makeCurrent') playScreenExitSound({ kind: 'makeCurrent', target: 'select' })
    // 16b：离开游玩——让还在等皮肤恢复的 `beginPlay` 失效，并记下放行闸，屏幕切走之后再取消它（见下）。
    playSession++
    const gate = playGate
    // 39c-manage 修复轮 2：同 `handleFinish`——`onQuit`（暂停菜单「退出」）从 `'play'` 直接回选歌页，
    // 不经过 `'results'`，是另一条"离开游玩屏"的路径，同样要在这里关掉挂起。`Results` 的 `onBack`
    // 也走这个函数（results→select）：那时挂起早已在 `handleFinish` 里关过，这里是幂等的空操作。
    setSkinApplyDeferred(false)
    await awaitPendingScoreSave()
    // 38g：还租约。必须在最后一个 `await` 之后（落库等待期间结算页仍是结算页）、`screen` 赋值之前，同步完成——官方在
    // `ScreenExited` 里还（`ScreenStack.cs:326`、`:353`），早于选歌页的 `OnResuming`；选歌页 `onMount` 的 `resume(true)` 要看到已解锁。
    leavePlayLease()
    playTrackCache.release() // 49f：离开游玩释放解码 / 伸缩缓存。重开的过渡屏上 Esc 走到这里时，旧一局已卸载（重开把缓存留给新一局）、新一局还没挂，只有这里能放。
    if (target === 'roam') {
      screen = { name: 'roam' }
      await cancelPlayGate(gate)
      return
    }
    // 漫游开的局被外部请求退到选歌页（点了通知、谱面列表里库中已有的卡）：玩家离开了漫游，会话随之结束（同主菜单 Solo）。
    if (playOrigin === 'roam') setRoamSessionAlive(false)
    playOrigin = 'select'
    // 官方游玩 / 结算退出后，选歌页收到的是 `OnResuming`（不是 `OnEntering`）：见 `Screen` 里 `select` 的 `arrival` 注释。
    // 129：栈里挂着的选歌页就地恢复；栈里没有（例如游玩不是从选歌页进来的）才挂一个新的，它按 `arrival: 'resume'` 读回离开前记下的状态。
    if (!selectInStack) {
      selectInstance++
      selectInStack = true
    }
    selectCovered = screen.name === 'results'
    screen = { name: 'select', arrival: 'resume' }
    await cancelPlayGate(gate)
  }

  /**
   * 16b：加载页被卸载（Esc、工具栏「首页」、装配失败）之后取消放行闸，让 `Gameplay` 的 async 函数走 `cancelled` 分支干净退出。
   * **先等屏幕切换落地（`Gameplay` 卸载、`cancelled` 置位）再取消**——否则它会把这次兑现当成放行，在退出途中起播（`startGate.ts`）。
   * 已经放行过的闸取消是空操作。
   */
  async function cancelPlayGate(gate: StartGate | null): Promise<void> {
    if (!gate) return
    await tick()
    gate.cancel()
    if (playGate === gate) playGate = null
  }

  // 工具栏"首页"入口——05b 号票落地：主菜单屏已存在，改指真正的主菜单（票面验收 8："工具栏首页
  // 入口回到主菜单，且不再放 Intro"——本函数直接切到 `'menu'`，不经过 `'intro'`，`introPlayed`
  // 不受影响）。
  async function handleToolbarHome(): Promise<void> {
    resultsExits.leaving() // #17 PR-1：同 `handleBackToSelect`
    // 44 段 C（C7）：官方「首页」是 `menuScreen.MakeCurrent()`（`OsuGame.cs:1186-1191`）；选歌页的返回键 / Esc 也走这里，结果相同（紧挨主菜单上方的那一屏响一声）。
    playScreenExitSound({ kind: 'makeCurrent', target: 'menu' })
    void closeSettings()
    // 16b：过渡屏期间工具栏可用，「首页」是另一条离开过渡屏的出口——与 `handleBackToSelect` 同样要失效皮肤等待、关掉恢复挂起、取消放行闸。
    const leavingPlay = screen.name === 'play'
    // 49x：已经在主菜单上点首页，不重建它。官方 `MakeCurrent()` 对当前屏是空操作（`OsuGame.cs:1186-1191`）；重建会让它按「从别的屏返回」挂载成 TopLevel、
    // 重放进场动画与重现音（`MainMenu.LogoArriving(resuming)`），在 Initial 态点首页就把按钮展开了。
    const alreadyOnMenu = screen.name === 'menu'
    playSession++
    const gate = playGate
    if (leavingPlay) setSkinApplyDeferred(false)
    await awaitPendingScoreSave()
    leavePlayLease() // 38g：结算页点「首页」是另一条出口（官方 `MainMenu` 经 `MakeCurrent` 退出整条栈，租约随之归还）。
    playTrackCache.release() // 49f：同 `handleBackToSelect`。
    menuLeaving = false // 05e：主菜单退场还没走完就点首页，回来的必须是新实例（按返回挂载，49x 之后是 TopLevel），不是退到一半的旧实例。
    if (!alreadyOnMenu) menuInstance++
    // 129：回主菜单 = 选歌页退出栈（卸载）。251 / A-04：它是当前屏时先播完退场再卸载（`selectExiting`）。
    selectExiting = selectInStack && screen.name === 'select'
    selectInStack = false
    selectCovered = false
    screen = { name: 'menu' }
    await cancelPlayGate(gate)
  }

  // 38h（D392）：点开「导入完成」通知，跳到导入的第一张谱面集。官方 `OsuGame.PresentBeatmap`（`OsuGame.cs:704-772`）用 `PerformFromScreen` 把屏幕退到选歌页或主菜单
  // 再执行（`PerformFromMenuRunner.cs:70-129`：先 `CloseAllOverlays(false)`，当前屏幕不是合法目标就退出来；主菜单在合法目标里）：
  //   · 已在选歌页：全局选中换成它（`:763`）——本仓由 `SongSelect.svelte` 订阅同一份请求，库就绪后选中（`presentBeatmap.ts`）；
  //   · 在主菜单：先设选中再 `loadSongSelect`（`MainMenu.cs:455-463`）——切到选歌页（与 `handleMenuPlay` 同一个入口），选歌页挂上后接手选中；
  //   · 在结算页、游玩暂停时：退出到选歌页（官方退到栈里最近的合法屏幕，就是选歌页）——与暂停菜单「退出」、结算页「返回选歌」同一个函数；
  //   · Intro：托盘不挂，点不到。
  function routePresentRequest(): void {
    if (peekPresentRequest() === null) return
    // 73a：官方 `PerformFromMenuRunner` 先关掉所有浮层（`PerformFromMenuRunner.cs:70-129`）：点通知「点击查看」与点库里已有的卡片都要把设置与谱面列表收掉。
    // 下载完成的自动跳转例外（`keepOverlays`，所有者 2026-12-03）：用户还在列表里翻、下，浮层原样留着，屏幕在背后切走、选中新谱面（偏离官方，理由见 `presentAfterDownload.ts` 头注释）。
    if (!presentRequestKeepsOverlays()) {
      void closeSettings()
      toolbarRef?.closeListing()
    }
    switch (screen.name) {
      case 'menu':
        handleMenuPlay()
        break
      case 'roam':
        // #87 PR-C：漫游台的同级屏，直接换到选歌页（新实例，同从主菜单进）。
        setRoamSessionAlive(false)
        playOrigin = 'select'
        selectExiting = false
        selectInstance++
        selectInStack = true
        screen = { name: 'select', arrival: 'enter' }
        break
      case 'results':
      case 'play':
        handleBackToSelect('makeCurrent', 'present').catch(ignoreReportedStorageFailure)
        break
      case 'select':
      case 'intro':
        break
    }
  }
  $effect(() => subscribePresentRequests(routePresentRequest))
  // 73a（#73 第 3 条）：谱面列表下载导入完成、队列空、且不在游玩屏上时，走同一个信箱跳到选歌页并选中新谱面（`mirror/presentAfterDownload.ts`）。
  $effect(() => startPresentAfterDownload({ screenName: () => screen.name, listingOpen: () => listingOpen }))

  // 50h：背景栈视差的 amount = 0.02 × 当前屏的系数（`OsuScreenStack.cs:66-67`，屏幕入栈 / 出栈时改）：游玩 0.1、过渡屏快速重开 0、其余 1（表在 `screenBackgroundParallax`）。
  // 挂载时第一次设值，背景栈从此逐帧更新（官方背景栈开机就在）。Gameplay / PlayerLoader 不用知道这件事：系数只取决于当前屏与相位。
  $effect(() => setBackgroundParallaxAmount(screenBackgroundParallax(screen, playRestart === 'quick')))

  function handleToolbarSettings(): void {
    toggleSettings()
  }

  // 工具栏的通知按钮（2c 裁定 1，照官方「通知打开 ⇒ 设置关闭」，`OsuGame.cs:1259-1260`）。#76：它打开的是通知面板（官方 `NotificationOverlay`），不再是「收起 / 展开 toast 托盘」。
  // 抽屉关着：切换面板。抽屉开着：关抽屉，面板打开（已开着就保持）。焦点留在刚点的按钮上（`anchor`），不还给「设置」。
  // 门关着（启动屏、判定中）面板打不开（官方：`OsuFocusedOverlayContainer.cs:131-136`）。
  function handleToolbarNotifications(anchor: HTMLElement): void {
    if (!notificationsEnabled) return
    if (!settingsOpen) {
      togglePanel()
      return
    }
    settingsOpener = null
    settingsOpen = false
    setPanelOpen(true)
    void tick().then(() => anchor.focus())
  }
</script>

<!-- 屏幕内容直接挂在 `#app` 下、不加任何包裹层（与 05b 之前的 HEAD 结构相同）。05b 修复轮 11 曾在这里
     包一层 `.app-shell`（`isolation: isolate`）为 DEBTS D28 兜底；D28 已结案（`.scratch/debts/D28.md`：
     条形对外本来就是加性），该层随之撤除。它还带来过一条真回归：屏内挂载的 `ConfirmDialog`（z-index 100）
     被困在它的层叠上下文里，画到屏外的 `Toolbar`（50）之下——`tests/05b-confirm-dialog-stacking.spec.ts`
     守这条。⇒ 不要在屏幕外面再包会建层叠上下文的元素（`isolation`/`transform`/`filter`/`opacity<1`/
     定位元素上的 `z-index`/`contain: paint` 等）。 -->
<!-- 32c 第一阶段：屏幕区域包一层 `.screen-stage`，只为推屏（`OsuGame.cs:1749` 的 ScreenOffsetContainer.X）与背景隔离。
     124 / F-02：推屏照官方只改 X（`OsuGame.cs:1735-1751`，`ScreenOffsetContainer` 尺寸不变），用 `transform: translateX` 写在本元素自己的样式上。
     原先写一个 CSS 变量再由 `left` 与 `width` 读：自定义属性会继承，每帧整页子树（约 425 个元素）重算样式、宽度变了还要整页重排，推屏的 1.2 s 里帧间隔 p95 到 30 ms 以上。
     `transform` 只在推屏位移不为 0 时存在（静止时没有包含块、没有层叠上下文，`ConfirmDialog` 那条层叠约束不受影响，见上面的注释）；
     推屏期间整个屏幕是一个层叠上下文，正好排在压暗层（45）与抽屉（47）之下，屏幕又不接收输入。
     190：浮层（设置抽屉、偏移向导、首次运行向导）开着时屏幕不再设 `inert`：切 `inert` 让整棵舞台子树重算样式（元素数 80–550，读数见 c-stage 报告）。
     等价的三条：读屏看不到（本元素 `aria-hidden`）、焦点进不去（打开时移出焦点 + `focusin` 守卫，见 script 里 `stageBlocked` 一节）、指针碰不到（下面的 `.stage-blocker`）。
     抽屉与工具栏不在本元素里。 -->
<div
  class="screen-stage"
  style:transform={settingsPush === 0 ? undefined : `translateX(calc(var(--s1) * ${settingsPush}))`}
  style:will-change={settingsPush === 0 ? undefined : 'transform'}
  aria-hidden={stageBlocked ? 'true' : undefined}
  bind:this={stageEl}
>
<!-- 131：屏幕层本身（官方 `ScreenOffsetContainer` 里的 `ScalingContainer`）。工具栏不全显时它带排版盒与变换（见 script 里 `applyToolbarOffset`），
     把按「工具栏全显」排的屏映射到工具栏让出之后的区域上。共享 logo 不在这一层里：它按视口坐标画（`SharedLogo.svelte` 头注释的层叠约束），
     单位由 `liveMenuUnit()` 跟着工具栏比例换算，所以与屏一起缩放。带变换时这一层是层叠上下文，屏里 `z-index` 高于工具栏的对话框
     此时排在工具栏之下；那只在工具栏收起或滑动中出现。 -->
<div class="screen-fit" data-testid="screen-fit" bind:this={screenFitEl}>
{#if screen.name === 'intro'}
  <Intro onComplete={handleIntroComplete} />
{:else if playView}
  <!-- 251 / B-N2：`playView` = 游玩屏，或刚按了返回、还在播退场的过渡屏（`retiringLoader`）。后者时 `screen` 已经是选歌页（选歌页同时淡入），
       这一支只剩过渡屏，`Gameplay` 已随屏幕切换卸载（下面的条件带 `screen.name === 'play'`）。所以这一支排在 `select` 之前。 -->
  <!-- `.play-screen-wrapper` 必须显式给宽高：`#app` 是 `display: grid; place-items: center`，
       隐式网格项默认按内容收缩再居中——`Gameplay.svelte` 的 `<main>` 本身设的是 `width: 100%`
       （一个百分比，相对包装元素解析），包装元素若不给显式尺寸就会先收缩成 0 宽，`<main>` 的
       100% 跟着变成 0，playfield 整个塌缩不可见（构建后用真实浏览器测出的真实渲染 bug，不是
       编造的假设）。修复轮 4：此前这里还挂了 `bind:this={playScreenEl}` 给已删除的
       `MutationObserver` DOM 近似当挂载点——该近似已整体移除（见上面 script 块"游玩中通知隐藏"
       段），`playScreenEl` 变量只写不读，一并删掉，不留死绑定。 -->
  <div class="play-screen-wrapper">
    <!-- 16b：`Gameplay` 与过渡屏在**同一个分支**里（不拆成两个分支，否则放行时会被重新挂载）。`Gameplay` 在进场缩放走完且皮肤恢复就绪之后
         才挂（官方 `PlayerLoader.cs:616-620`），装配完成后停在 `startGate` 上；过渡屏盖在它上面，放行后再留 300 ms 退场动画。 -->
    <!-- 16d：重开时旧一局的 `Gameplay` 先停在最后一帧（普通重开 250 ms，`retiringGameplay`）再卸载；新一局在过渡屏进场缩放走完（快速重开立刻）、
         旧一局卸载收尾完成（`skinReadyForPlay` 在 `restartPlay` 里等它）之后才挂。条件翻假再翻真就是一个全新的实例。 -->
    {#if screen.name === 'play' && ((skinReadyForPlay && loaderContentIn) || retiringGameplay)}
      {#key screen.beatmap}
        <Gameplay
          beatmap={screen.beatmap}
          audioBytes={screen.audioBytes}
          backgroundBytes={screen.backgroundBytes}
          mods={screen.mods}
          modSettings={screen.modSettings}
          replay={screen.replay}
          autoplay={screen.autoplay}
          playedAtMs={screen.playedAt}
          archive={screen.archive}
          difficultyFilename={screen.difficultyFilename}
          startGate={playGate?.promise}
          loaderPreview={loaderPreviewing}
          onAssembled={() => (gameplayAssembled = true)}
          onLoadError={handleGameplayLoadError}
          onFinish={handleFinish}
          onQuit={() => handleBackToSelect().catch(ignoreReportedStorageFailure)}
          onSaveFailedScore={screen.beatmapMd5 ? handleSaveFailedScore : undefined}
          onWatchSavedFailure={handleWatchSavedFailure}
          onTeardown={handleGameplayTeardown}
          onPlayingStateChange={(s) => (gameplayLocalPlayingState = s)}
          onPlayStateChange={(s) => (gameplayPlayState = s)}
          onRestart={(quick) => void restartPlay(quick)}
          restartCount={playRestartCount}
          automaticSkipIntro={playRestart === 'quick'}
          leaderboardHistory={playLeaderboardHistory}
          roamSave={playOrigin === 'roam' ? roamSaveView : undefined}
          onRoamSave={handleRoamSave}
          roamRadio={playOrigin === 'roam' && screen.replay === undefined ? { initialAuto: roamInitialAuto, resume: () => roamResumeFacts } : undefined}
          arcadeMode={screen.arcadeMode}
        />
      {/key}
    {/if}
    {#if loaderMounted && playLoaderBeatmap}
      {#key loaderEpoch}
        <PlayerLoader
          beatmap={playLoaderBeatmap}
          mods={playView.mods}
          modSettings={playView.modSettings}
          backgroundBytes={playView.backgroundBytes}
          replay={playView.replay !== undefined}
          radioAutoAtStart={loaderRadioAutoAtStart}
          assembled={gameplayAssembled}
          initialStars={playLoaderInitialStars}
          starIdentity={playLoaderStarIdentity}
          overlayOpen={mainMenuOverlayOpen}
          restart={playRestart}
          idleCarryMs={idleCarryMs}
          onContentIn={() => (loaderContentIn = true)}
          onPreviewChange={(previewing) => (loaderPreviewing = previewing)}
          onRelease={handleLoaderRelease}
          onBack={handleLoaderBack}
          onExited={handleLoaderExited}
        />
      {/key}
    {/if}
  </div>
{:else if screen.name === 'select'}
  <!-- 120 / B-04：选歌页挂在本链之后的块里（退场时要与过渡屏并存），这一支留空。 -->
{:else if screen.name === 'results'}
  <Results
    state={screen.state}
    mode={screen.mode}
    circleSize={screen.circleSize}
    hasHiddenOrFlashlight={screen.hasHiddenOrFlashlight}
    beatmapInfo={screen.beatmapInfo}
    mods={screen.mods}
    starRating={screen.starRating}
    canWatchReplay={screen.canWatchReplay}
    onlineScore={screen.onlineScore === true}
    playTimeline={screen.playTimeline}
    playedAt={screen.playedAt}
    statsUnavailable={screen.statsUnavailable}
    judgementCountsStored={screen.judgementCountsStored}
    beatmapMd5={screen.beatmapMd5}
    background={screen.background ?? null}
    mapTimeline={screen.mapTimeline ?? null}
    greatWindowMs={screen.greatWindowMs ?? null}
    onWatchReplay={() => handleResultsWatchReplay().catch(ignoreReportedStorageFailure)}
    onRetry={screen.detail ? undefined : retryFromResults}
    onQuickRetry={screen.detail ? undefined : quickRetryFromResults}
    nextRoam={nextRoamView}
    backToRoam={!screen.detail && playOrigin === 'roam'}
    onNextRoam={(opts) => void handleRoamNext(opts)}
    radioRun={screen.radioRun}
    autoNext={screen.detail ? undefined : screen.autoNext}
    roamSave={!screen.detail && playOrigin === 'roam' ? roamSaveView : undefined}
    onRoamSave={handleRoamSave}
    onBack={() => handleBackToSelect().catch(ignoreReportedStorageFailure)}
    onExited={() => (selectCovered = false)}
  />
{/if}
<!-- 120 / B-04、129：选歌页。它在当前屏时是 `.screen-stage` 里唯一的排版内屏幕（位置与原先在链里时相同：在主菜单块之前）；被游玩 / 结算盖着时（`suspended`）
     与它们同在 `.screen-stage` 的单格网格里叠放：先淡出（盖在过渡屏之上，它在 DOM 里排在游玩包装之后，两者都是定位元素，按树序叠放），之后停在看不出的不透明度上（204：留住光栅分块）、不接指针、焦点挡在外面（177，`SongSelect.svelte` 挂起 / 恢复一节），不接输入。 -->
{#if selectInStack || selectExiting}
  {#key selectInstance}
    <SongSelect onStart={(payload) => { playOrigin = 'select'; handleStart(payload).catch(ignoreReportedStorageFailure) }} onWatch={(payload) => { playOrigin = 'select'; handleWatch(payload).catch(ignoreReportedStorageFailure) }} onOpenScore={(payload) => { playOrigin = 'select'; handleOpenScore(payload).catch(ignoreReportedStorageFailure) }} onBack={() => handleToolbarHome().catch(ignoreReportedStorageFailure)} initialSelection={lastSelection} arrival={screen.name === 'select' ? screen.arrival : 'enter'} suspended={screen.name !== 'select'} covered={selectCovered} exiting={!selectInStack} onExited={() => (selectExiting = false)} onBrowseOnline={CHANNEL_CAPS.beatmapListing ? () => toolbarRef?.openListing() : undefined} onOpenRoam={CHANNEL_CAPS.roam ? openRoam : undefined} />
  {/key}
{/if}
<!-- #87 PR-C：漫游台（选歌页的同级屏）。与选歌页一样挂在链外：过渡屏按返回退场时（`retiringLoader`）两者并存。 -->
{#if screen.name === 'roam'}
  <RoamStage onBack={handleRoamBack} overlayOpen={mainMenuOverlayOpen} />
{/if}
<!-- 05e：主菜单在链外，退场期间（`menuLeaving`）与选歌页并存，画在它之上、不接收输入。 -->
{#if screen.name === 'menu' || menuLeaving}
  {#key menuInstance}
    <MainMenu
      bind:this={mainMenuRef}
      onSolo={handleMenuSolo}
      onRoam={openRoam}
      onStageChange={handleMenuStageChange}
      onSettings={handleMenuSettings}
      onBrowse={CHANNEL_CAPS.beatmapListing ? () => toolbarRef?.openListing() : undefined}
      onPickMode={() => toolbarRef?.openModeMenu()}
      overlayOpen={mainMenuOverlayOpen}
      exiting={screen.name !== 'menu'}
      onExited={() => (menuLeaving = false)}
    />
  {/key}
{/if}
<!-- 05e：全站唯一的 logo，排在所有屏幕之后、在 `.screen-stage` 之内（官方 `logoContainer` 在屏幕栈之上、同在 `ScreenContainer` 里，`OsuGame.cs:1103-1117`）。
     它与祖先都不得有 `transform`、`opacity < 1`、`filter`、`isolation`、定位元素上的 `z-index`，见 `SharedLogo.svelte` 头注释。
     131：它在 `.screen-fit` 之外（那一层在工具栏不全显时带变换）。 -->
</div>
<SharedLogo />
</div>
{#if stageBlocked}
  <!-- 190：浮层开着时挡住背景屏幕的指针（原来由 `.screen-stage` 的 `inert` 给）。层级在压暗层（45）与抽屉（47）之间，不画任何东西。 -->
  <div class="stage-blocker" data-testid="stage-blocker"></div>
{/if}

<!-- 压暗层：见 `shell/ScreenDim.svelte`（208：淡入淡出走 `tweenTo`，创建即起步，不再用 Svelte 的 `transition:fade`）。 -->
<ScreenDim shown={jukeboxOpen || listingOpen || loginOpen || settingsOpen || notificationPanelOpen || blockingDialogOpen} />

{#if gameWideFlashActive}
  <!-- 05b 修复轮 4 item 5：官方 `GameWideFlash`（`IntroTriangles.cs:264-278`）——见
       `triggerGameWideFlash()` 头注释。挂在应用根层、`Toolbar`/`NotificationTray`/所有屏幕之上，
       与官方"加在 `game`（最外层容器）"的结构一致。 -->
  <div class="game-wide-flash" aria-hidden="true" data-testid="game-wide-flash"></div>
{/if}

<!-- 38 号修复轮：全局工具栏 / 通知通道常驻挂载——跨屏共享、位置固定不变（draft §2.1）。
     工具栏在游玩画面（`screen.name === 'play'`，含暂停中）恒隐藏：playfield 对边缘空间敏感
     （CLAUDE.md 12% letterbox 不变量），这条与"是否暂停"无关，官方也没有"暂停时工具栏重新
     出现"这回事。通知则要按上面 `notificationsEnabled` 的判据细分——只有真正判定中（`Disabled`）
     才隐藏，其余情形（暂停/失败/观看回放等）恢复展示。

     **05b 号追加票、38h（D391）**：`screen.name === 'intro'` 期间同样隐藏工具栏与通知。工具栏是 05b 的做法（启动 Intro 是一段不含任何产品 UI 的品牌开场演出）；
     通知有官方依据：`Loader`、`IntroScreen` 都是 `StartupScreen`，`InitialOverlayActivationMode => OverlayActivation.Disabled`（`StartupScreen.cs:19`），
     `NotificationOverlay.updateProcessingMode()`（`NotificationOverlay.cs:132-146`）见 `Disabled` 就不处理 Post，并收走正在显示的 toast；离开启动屏、进入主菜单
     （`OverlayActivation.All`）后 250 ms 才开闸，把 intro 期间排队的补出来。D391 之前这里的处理门只看判定、托盘的挂载条件又带 `|| notificationsEnabled`，
     所以 intro 期间托盘照挂、通知照显示（e2e 实测，`tests/38h-import-progress.spec.ts` 的 D391 用例），与这段注释矛盾；现在处理门与挂载条件都由
     `notificationsProcessingFor` 一处决定（判定中 + intro 两种 `Disabled`）。

     **关闸收走正在显示的通知是 `notifications.ts` 的事，不靠这里的卸载（38h，D251）**：官方进入 `Disabled` 时 `NotificationOverlay` 在 `processingPosts = false` 之后
     立即 `toastTray.FlushAllToasts()`（`NotificationOverlay.cs:143-144`），把 toast 区里非关键的通知转进持久列表（`NotificationOverlayToastTray.cs:91-99`）。本项目没有那个列表
     （Q25），转走 = 移出：`setNotificationsProcessing(false)` 关闸时把正在显示的卡移出，进行中的进度卡留下（它官方转进「运行中的任务」分区，暂停时仍看得到、仍能取消，
     托盘就是它的容身处）。只靠卸载 `<NotificationTray>` 做不到这一点——托盘卸载只是看不见，队列里的卡与它的 12 s 计时照走，暂停或休息托盘挂回来时又冒出来（D251 原来的现象）。
     关闸期间新发的通知仍由处理门延后到开闸 250 ms 后才出现。 -->
<FpsMeter counter={globalFpsCounter} />

<!-- Ctrl+F11：帧统计叠层（off / Minimal / Full）。任何屏幕都能出现；模式为 off 时不挂载画布层、不起循环。 -->
<FrameStatisticsOverlay />

<!-- 38f：音量浮层与设置变更提示条（官方 `VolumeOverlay`、`OnScreenDisplay`，都在 `OsuGame` 最上层的浮层容器里，任何屏幕都能出现，包括游玩与 Intro）。
     z-index：音量浮层 64、提示条 65，在通知托盘（60）之上、FPS 表（70）之下。两者都不接收键盘事件，音量浮层只有三条音量条接收鼠标。 -->
<VolumeOverlay controller={volumeController} />
<OnScreenDisplay channel={osdChannel} />
<ModeFitBanner active={modeFitBannerActive} />

<!-- 118 A-03：`hidden` = 看不见（官方状态机收起，或下面几种外加的情形）；`blocked` = 官方 `OverlayActivation.Disabled` 的等价，热键不处理、点唱机浮层关掉。
     只是看不见（主菜单 Initial、Ctrl+T）时热键照常（官方工具栏隐藏时仍收键，`Toolbar.cs:44-45`）。 -->
<Toolbar
  bind:this={toolbarRef}
  hidden={toolbarDisplayHidden}
  blocked={toolbarBlocked}
  rulesetDisabled={rulesetDisabledFor(screen.name)}
  onHome={() => handleToolbarHome().catch(ignoreReportedStorageFailure)}
  onSettings={handleToolbarSettings}
  onNotifications={handleToolbarNotifications}
  settingsOpen={settingsOpen}
  onJukeboxOpenChange={(open) => (jukeboxOpen = open)}
  onListingOpenChange={(open) => (listingOpen = open)}
  onLoginOpenChange={(open) => (loginOpen = open)}
/>
{#if notificationsEnabled}
  <!-- 第四修复轮第 5 条：托盘垂直偏移跟着工具栏的位置走（官方 `OsuGame.cs:183`）；170：托盘自己订阅 `toolbarShownFraction`（`toolbarFollow.ts`），不再传显隐属性。 -->
  <NotificationTray />
{/if}

{#if settingsMounted}
  <!-- 32c 第一阶段：抽屉的进出场在这一层，由 `drawerAnimator.ts` 驱动（123：常驻，展开 / 收起各起一次从当前位置出发的动画）。
       190：收起时不再设 `inert`（抽屉约 1100 个元素，切一次整树样式重算约 9 ms，打开那一帧就付）。收起后（206 起）`content-visibility: hidden`（等 600 ms 滑完）已经把它摘出焦点、命中与读屏；
       滑出的那 600 ms 里它还看得见，由 `aria-hidden`（读屏）、焦点守卫（script 里的 effect）、`.drawer-shield`（指针，收起态才显示）补上。
       基础样式（收起态）与 `data-shown="true"` 的终态见下面 `.settings-overlay` 的注释。 -->
  <div class="settings-overlay" bind:this={settingsDrawerEl} aria-hidden={settingsShown ? undefined : 'true'} data-phone-touch={$phoneLayout !== null && $touchTargets ? '' : undefined}>
    <SettingsScreen open={settingsShown} onIdleMounted={warmDrawerLayout} onClose={() => void closeSettings()} onOpenOffsetWizard={openOffsetWizard} offsetWizardBlocked={offsetWizardBlocked} onRunSetupWizard={runSetupWizard} />
    <div class="drawer-shield" data-testid="drawer-shield"></div>
  </div>
{/if}

{#if offsetWizardOpen}
  <OffsetWizard onClose={closeOffsetWizard} />
{/if}

<!-- 335：分包加载失败的刷新提示。只在玩家点按钮时刷新，不自动刷新。刷新前还没落库的设置，`settings/store.ts` 的 pagehide 会立即写出，
     但 pagehide 里的 IndexedDB 写入不保证提交（`bindPersistence` 的注释，39b 也实测过），所以不承诺「关页即不丢」；
     实际的风险只在最后一次改动之后、防抖窗口（默认 100 ms）里。 -->
<ConfirmDialog
  open={staleBundleOpen}
  kind="stale-bundle"
  title={t(AppStrings.staleBundleTitle)}
  message={importInProgress ? `${t(AppStrings.staleBundleMessage)} ${t(AppStrings.staleBundleImporting)}` : t(AppStrings.staleBundleMessage)}
  confirmLabel={t(AppStrings.staleBundleRefresh)}
  cancelLabel={t(AppStrings.staleBundleLater)}
  onConfirm={() => window.location.reload()}
  onCancel={() => (staleBundleOpen = false)}
/>

<!-- 41：首次运行向导（官方 `FirstRunSetupOverlay`）。组件自己管进出场动画，所以始终挂着、由 `state.open` 决定画不画。 -->
<FirstRunSetup wizard={firstRunState} onNext={firstRun.next} onBack={firstRun.back} onHide={firstRun.hide} onBrowseListing={browseListingFromWizard} />

<!-- 34c：窗口级拖放导入 + 拖入时的覆盖层（`FileDropOverlay.svelte`），在所有屏幕与浮层之上、菜单光标之下。 -->
<FileDropOverlay />

<!-- 17e：应用级菜单光标，挂在最后、盖在一切之上（系统指针在全站隐藏，见 `app.css`）。 -->
<MenuCursor />

<style>
  /* 见上面模板里这个类的头注释——给隐式网格项一个显式尺寸，不依赖 `place-items: center` 的
     收缩默认值。 */
  .play-screen-wrapper {
    position: relative; /* 16b：过渡屏覆盖层 `position: absolute; inset: 0` 的定位基准 */
    width: 100%;
    height: 100vh;
    height: 100dvh; /* #159：手机上随地址栏收起 / 展开的动态视口高；不认 `dvh` 时留在上一行。桌面上两者相等。 */
  }

  /* 190：背景屏幕的指针挡板（取代 `.screen-stage` 的 `inert`）。全屏、透明，压暗层（45）之上、抽屉（47）与工具栏（50）之下，所以抽屉与工具栏照常点；
   * 点击落在它上面，「点抽屉外面关抽屉」的文档级监听照常看到（目标不在抽屉 / 工具栏里）。向导自己的遮罩（48、55）更高。 */
  .stage-blocker {
    position: fixed;
    inset: 0;
    z-index: 46;
  }

  /* 32c 第一阶段：设置抽屉贴左（照官方 SettingsPanel）。宽度取 `--settings-drawer-width`（app.css，侧栏 170 + 内容 400，46c 起是外层单位 570·s1）；
   * 顶部让开工具栏（官方 `overlayOffsetContainer.Padding.Top = toolbarOffset`，`OsuGame.cs:1723`）。131：这里是全显时的值；工具栏收起或滑动中，
   * 脚本按工具栏此刻显示的比例写行内 `top`（`applyToolbarOffset`），与工具栏同一条 500 ms OutQuint。
   * z-index 47：高于屏幕压暗层（45），低于工具栏（50）与 FPS 表（70，`FpsMeter.svelte` 的单测与 32b 的 z-index 断言依赖它）。
   * 进出场的位移与透明度由 `in:`/`out:` 的 css 给出（见 script）。 */
  .settings-overlay {
    position: fixed;
    top: var(--toolbar-height);
    bottom: 0;
    left: 0;
    width: var(--settings-drawer-width);
    z-index: 47;
    background: var(--surface-0);
    /* 123：常驻抽屉。基础样式是收起态（滑出视口左缘、透明、不可见）；`data-shown="true"`（`drawerAnimator.ts` 写）是展开态。
     * 位移与透明度的过渡由 Web Animation 驱动（从当前位置出发，见 `drawerAnimator.ts`），这里只给两个终态。
     * 206：收起后「摘出焦点 / 命中 / 读屏、不画」原先靠根节点的 `visibility: hidden`（等 600 ms 滑完再藏）。`visibility` 是继承属性，展开那一帧翻回 visible 要把约 1100 个元素整树重算样式（11–15 ms）。
     * 换成 `content-visibility: hidden`：它不继承，只切根节点一个元素，子树不重算；跳过渲染的内容不可聚焦、不命中、不进可访问性树，与 `visibility: hidden` 对用户可见的效果一致。
     * 滑出的 600 ms 里要照常画：`drawerAnimator.ts` 在收起时写 `data-leaving`，两条动画播完才清掉（CSS 的离散过渡做不到，实测收起 250 ms 时抽屉已整个消失）；展开时立即可见。官方 `SettingsPanel` 的显隐只有位移与透明度（`SettingsPanel.cs:175-209`），没有整树状态翻转。 */
    transform: translateX(calc(var(--s1) * -570));
    opacity: 0;
    content-visibility: hidden;
  }

  /* #192：触屏手机上工具栏是 `安全区 + max(工具栏高, 44px)`（`Toolbar.svelte`），抽屉全显时的顶边让开同样的高（同选歌页、漫游台、模式提示条）。
   * 工具栏滑动中的逐帧 `top`（`applyToolbarOffset`）不变。桌面与平板不变。 */
  .settings-overlay[data-phone-touch] {
    top: calc(var(--safe-top) + max(var(--toolbar-height), 44px));
  }

  /* 190：收起态的指针挡板（取代抽屉的 `inert`）：盖满抽屉、跟着它一起滑，展开时不显示。`z-index: 100` 要压过设置页里各子块的 `z-index: 1..3`（`SettingsScreen` 的侧栏、子面板、页眉；抽屉根是层叠上下文，数值只在抽屉内部比较）。 */
  .drawer-shield {
    display: none;
    position: absolute;
    inset: 0;
    z-index: 100;
  }
  .settings-overlay:not(:global([data-shown='true'])) > .drawer-shield {
    display: block;
  }

  .settings-overlay:global([data-shown='true']) {
    transform: none;
    opacity: 1;
  }
  .settings-overlay:global([data-shown='true']),
  .settings-overlay:global([data-leaving='true']) {
    content-visibility: visible;
  }

  /* 32c 第一阶段：屏幕区域的外层（见模板里的注释）。`display: grid; place-items: center` 与 `#app` 一致，保证屏幕仍然居中。
   * 124 / F-02：宽度恒为 100%（官方推屏不改尺寸），推屏的位移是模板里写的 `transform`。 */
  .screen-stage {
    position: relative;
    justify-self: start;
    display: grid;
    place-items: center;
    width: 100%;
    min-height: 100%;
  }
  /* 124 / F-02：推屏把屏幕右缘推出视口 28.5·s1，这一截照官方裁在屏幕外（官方游戏窗口就是边界），不产生横向滚动。`clip` 不建滚动容器、不建层叠上下文。 */
  :global(#app) {
    overflow-x: clip;
  }
  /* 05e：主菜单退场期间与选歌页并存，两屏必须落在同一个格子里（否则网格把后来的排到下一行）。共享 logo 层是绝对定位，不进网格。 */
  .screen-stage > :global(:not(.shared-logo-layer)) {
    grid-area: 1 / 1;
  }
  /* 131：屏幕层。平时与 `.screen-stage` 同大（宽 100%、至少满高，贴左上），屏在它的单格网格里叠放、居中，与原先直接挂在 `.screen-stage` 下相同。
   * 工具栏不全显时脚本写 `width` / `height`（排版盒）与 `translate` / `scale`（原点左上），见 `stageFit`（`design/screenUnits.ts`）。 */
  .screen-fit {
    position: relative;
    justify-self: start;
    align-self: start;
    display: grid;
    place-items: center;
    width: 100%;
    min-height: 100%;
    transform-origin: 0 0;
  }
  .screen-fit > :global(*) {
    grid-area: 1 / 1;
  }

  /* 05b 修复轮 4 item 5：官方 `GameWideFlash : Box`——`Colour = White`、
   * `Blending = BlendingParameters.Additive`、`RelativeSizeAxes = Both`
   * （`IntroTriangles.cs:264-278`）。`z-index` 高于 Intro 自身（100）/工具栏（50）/设置浮层
   * （40）/通知面板（60）——官方加在 `game`（应用最外层容器），这一刻要盖住正在交接的 Intro 与
   * 刚挂载的主菜单两者。`pointer-events: none`——纯视觉层，不拦截其下方刚出现的主菜单交互。 */
  .game-wide-flash {
    position: fixed;
    inset: 0;
    z-index: 300;
    background: #fff;
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    animation: game-wide-flash-fade 1000ms var(--ease-out-quad) forwards;
  }
  @keyframes game-wide-flash-fade {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
</style>
