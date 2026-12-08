<script lang="ts">
  // 游玩屏：主循环只是泵——读时钟 → 推进玩法（16 号票正文第 3 条）。本文件不 import 任何具体
  // 模式（`src/modes/osu/*` 一律不出现在这里），只认识 `ModeRuleset`/`ModeRenderer` 两个接口，
  // 具体实例全部经 `src/modes/registry.ts` 构造。
  //
  // 一个 rAF 循环，两件事：`ruleset.advance()` 每帧必做（判定分辨率不受限帧影响）；
  // `renderer.render()` 目前也是每帧做。帧率上限不加限帧门：32d 票面裁定 1（浏览器出帧由 rAF 决定，页面拿不到显示器刷新率，
  // 门要么起不了作用、要么把帧率压低），设置项只存值。
  //
  // 输入分发（`InputCapture`）与主循环互不依赖：点击/按键同步直接调用 `ruleset.applyInput()`，
  // 不等下一次 rAF——16 号票正文"输入不得插入异步"。
  //
  // 21 号票：暂停 / 恢复确认门 / 失败演出三件事的状态机收在 `gameplayPlayState.ts`
  // （`playState: GameplayPlayState`），本文件只负责"收事件 → 调 `transitionPlayState` →
  // 按返回的 `effects` 表执行真实副作用"。状态机与模式覆盖范围的完整论证见本票 PR 描述。
  //
  // 装配用到的可变引用（`clock`/`ruleset`/`renderer`/`pixiApp`/`input` 等）刻意放在组件顶层而不是
  // 塞进 `onMount` 的闭包里：暂停菜单/恢复确认门的按钮回调、Esc/失焦监听、`requestRestart()`
  // 都需要在 `onMount` 首次装配完成之后的任意时刻访问同一份引用，放在顶层可以让这些函数互相调用
  // 而不需要一层"把内部函数转绑到外部变量"的中间层。这些变量都不是 `$state`——它们是命令式的
  // 引擎/时钟句柄，不参与模板渲染，重新赋值不需要触发响应式更新。
  import { onMount, untrack } from 'svelte'
  import { audioManager } from '../audio/AudioManager.ts'
  import { AudioClock } from '../engine/AudioClock.ts'
  import { acquirePixiApp, type PixiAppHandle } from '../engine/PixiApp.ts'
  import { deferDisposal, markTeardown, TEARDOWN_MARKS, type DisposalStep } from '../engine/deferredDisposal.ts'
  import { attachInputCapture, correctedTrackTimeMs, type InputCaptureHandle, type InputCaptureOptions } from '../engine/InputCapture.ts'
  import { deviceProfile } from '../platform/deviceProfile.ts'
  import { touchLayerOnFor, touchLayoutFor } from './gameplayTouchLayer.ts'
  import ManiaTouchOverlay from './touch/ManiaTouchOverlay.svelte'
  import GameplayTouchPause from './GameplayTouchPause.svelte'
  import type { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
  import { createModeRuleset, createModeRenderer, warmModeRenderer, applySkinToRuleset, attachModeSpecificInput, setTaikoSingleTapGate, type ModeSpecificInputHandle } from '../modes/registry.ts'
  import { visibilityConfigFor } from '../modes/shared/visibilityWiring.ts'
  import type { ModeRuleset, ModeRulesetScoreState, RulesetInputEvent, RulesetSoundEvent } from '../modes/types.ts'
  import { feedKeyCounter } from './gameplayKeyCounter.ts'
  import { getArchiveFile, type BeatmapArchive } from '../beatmap/osz.ts'
  import type { ModeRenderer } from '../engine/ModeRenderer.ts'
  import { KeyCounterStore } from '../settings/keyCounterStore.ts'
  import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA, type HudVisibilityMode } from '../settings/schema.ts'
  // 07b：官方 Argon HUD 整套挂在 `ArgonHud` 里（血条、分数、准确率、连击、判定误差条、歌曲进度、按键计数器），这里只做挂载与接线。
  import ArgonHud from './hud/ArgonHud.svelte'
  import { displayModsOf } from './hud/modDisplayModel.ts'
  import FailingLayer from './hud/FailingLayer.svelte'
  import { hitWindowsForMeter } from './hud/hitErrorMeterModel.ts'
  import { graphObjectsOf } from './hud/songProgressModel.ts'
  import { hudShown, nextHudVisibilityMode } from './hud/hudVisibility.ts'
  import { settleOffsetMs, toClockUserOffsetMs } from '../settings/offset/offsetMath.ts'
  import { createRunOffsetRecorder, type RunOffsetRecorder } from '../settings/offset/offsetRunRecorder.ts'
  // 40：游玩内实时排行榜（官方 `DrawableGameplayLeaderboard`），官方出处表在组件头注释；HUD 接的三个全局键（Shift+Tab 切换界面、Tab 切换排行榜、按住 Ctrl 显示 HUD）在 `hudKeys.ts`。
  import GameplayLeaderboard from './leaderboard/GameplayLeaderboard.svelte'
  import { hudKeyOutcome, releasesHoldForHud } from './leaderboard/hudKeys.ts'
  import type { StoredScoreRecord } from '../scores/types.ts'
  import type { RoamSaveState } from './roam/roamStageModel.ts'
  import { globalFpsCounter } from '../settings/fpsCounter.ts'
  // Ctrl+F11 帧统计的检查点（`perf/frameStatistics.ts`）：关闭时每个检查点第一行就返回，不读时钟。
  import { frameStatistics } from '../perf/frameStatisticsStore.ts'
  import { deriveLocalPlayingState, isBreakTimeFor, isPauseCooldownActive, type LocalUserPlayingState } from './localPlayingState.ts'
  import { allowCriticalSettingsAdjustment, scrollSpeedAmountFor } from './scrollSpeedHotkey.ts'
  import { shouldAllowGameplayScroll } from '../mods/gameplayScrollWheelHandling.ts'
  import { applyVolumeWheel, volumeController } from '../shell/volumeShell.ts'
  import { effectiveTotalColumnsFromCircleSize } from '../modes/mania/columns.ts'
  import { getLastObjectTime } from '../beatmap/parser.ts'
  import type { Beatmap } from '../beatmap/types.ts'
  import type { HitEvent } from '../scoring/hitEvent.ts'
  import { BACKGROUND_FADE_DURATION_MS, computeBackgroundVisual, type BackgroundPhase } from './background/backgroundVisuals.ts'
  import { gameplayVisualTargets } from './background/gameplayVisual.ts'
  import { publishResultsBackgroundHandoff } from './background/resultsBackground.ts'
  import { guessVideoMimeType } from '../beatmap/videoExtensions.ts'
  // 36c：背景与故事板画进同一个 Pixi 帧缓冲（方案 (b)），见 `GameplayScene.ts` 头注释与
  // `.scratch/rebuild/issues/36c-additive-blend-over-transparent-canvas.md`。
  import { GameplayScene } from '../engine/storyboardStage/GameplayScene.ts'
  import type { Container } from 'pixi.js'
  import { KiaiGameplayFountains } from './fountain/KiaiGameplayFountains.ts'
  import type { StoryboardPlayback, StoryboardVideoOptions } from '../engine/storyboardStage/storyboardVideoEntity.ts'
  import { asBackdropRenderer } from '../engine/backdrop/Backdrop.ts'
  import { backgroundParallax } from './background/parallaxDriver.ts'
  import { gameplayCursorVisible } from '../modes/osu/cursorVisuals.ts'
  import { cursorDisplay } from '../shell/menuCursorService.ts'
  import { keyConsumedByOverlay, screenHotkeysEnabled, subscribeOverlayGate } from '../shell/overlayGate.ts'
  import { transitionPlayState, resumeGateSkipped, RESULTS_DISPLAY_DELAY_MS, menuKindFor, type GameplayPlayState, type GameplayPlayEvent, type PlayStateEffect } from './gameplayPlayState.ts'
  // 16d：按住 `quickRetry` / `quickExit` 的驱动与覆盖层；自动跳过前奏（官方 `SkipOverlay.SkipWhenReady`）的纯函数。
  import { createHoldDriver, type HoldDriver } from './holdHotkeyDriver.ts'
  import HotkeyHoldOverlay from './HotkeyHoldOverlay.svelte'
  import { AUTO_SKIP_IDLE, autoSkipRequest, autoSkipStep, type AutoSkipState } from './skipOverlay/skipOverlayModel.ts'
  import {
    startFailAudioSequence,
    FAIL_ANIMATION_DURATION_MS,
    resetFailAudioSequence,
    engageReplayFailAudio,
    startReplaySweep,
    scheduleReplayLowpass,
    holdReplayLowpass,
    FAIL_FILTER_CUTOFF_HZ,
  } from './gameplayFailSequence.ts'
  import { failIndicatorStateAt, type FailIndicatorState } from '../replay/failIndicator.ts'
  import { createFailFilters } from './failFilterRest.ts'
  import { stepReplayFailSequence, NO_REPLAY_FAIL_TRACK, type ReplayFailTrack, type ReplayFailAction } from '../replay/failSequencer.ts'
  import ReplayFailIndicator from '../replay/ReplayFailIndicator.svelte'
  // 27-3：观看控制面——见文件底部"27 号票接线"一节。
  import WatchControls from '../replay/WatchControls.svelte'
  import WatchBanner from '../replay/WatchBanner.svelte'
  import { watchActionFor, watchActionAcceptsRepeat, type WatchAction } from '../replay/watchKeys.ts'
  import { buildStepFrameTimes, keyboardSeekAmount, seekTargetMs, stepTargetMs } from '../replay/watchSeek.ts'
  import { clampUserRate, createFastForward } from '../replay/playbackRate.ts'
  import { audioProgressFraction, progressFraction } from '../replay/watchProgress.ts'
  import { bannerBeatmapTitle } from '../replay/watchBanner.ts'
  import { stepEventsFromFrames } from '../replay/stepFrameEvents.ts'
  import { formatAbsoluteDateTime } from '../scores/scoreTimeLabel.ts'
  import { preferOriginalMetadata, prefer24HourTime, t } from '../i18n/index.ts'
  import { errorText, LocalizedError } from '../i18n/localizedError.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import PauseMenu from './PauseMenu.svelte'
  import RadioAutoHint from './RadioAutoHint.svelte'
  import { attachRadioArbiter, type RadioArbiter, type RadioArbiterState } from '../replay/radioArbiter.ts'
  import { roamResumeAtMs, type RoamResumeFacts } from '../roam/resumeFromRadio.ts'
  import { isWindowBlur, playScopeFor, radioAutoAvailability, radioAutoOnStart, radioAutoKeyHit, radioCatchUp, radioCatchingUp, radioWatchKeyAction, rewindFloorMs, rewindKeyAction, rewindTargetMs } from './radioAuto.ts'
  import RewindHint from './RewindHint.svelte'
  import { summarizeRadioRun, type RadioRunSummary } from '../roam/humanSegmentStats.ts'
  import type { JudgementResult } from '../scoring/judgementResult.ts'
  import FailMenu from './FailMenu.svelte'
  import { initialSaveButtonState, saveButtonClickAction, saveButtonHotkeyAction, saveReplayKeyHit, type SaveButtonAction, type SaveButtonState } from './saveReplay.ts'
  import { backButtonIndex, menuButtonsFor, menuCommandFor, menuSelectOutcome, nextMenuSelection, songProgressPercent, type MenuBindings, type MenuButtonId } from './gameplayMenu.ts'
  import { pauseGameplayAction, pauseGameplayKeyHit } from './pauseGameplay.ts'
  import HoldForMenuButton from './hud/HoldForMenuButton.svelte'
  import { createHoldForMenu } from './hud/holdForMenuModel.ts'
  import ResumeGate from './ResumeGate.svelte'
  // 16c S4b：跳过前奏——组件与模型在 `skipOverlay/`，落点规则 `skipIntroTargetMs`（官方 `MasterGameplayClockContainer.Skip`）；
  // 按键匹配与选歌页共用 `keybinds.ts` 的 `slotMatchesExactModifiers`（修饰键精确相等）。接线见 `performIntroSkip` 与键盘入口 `onGlobalKeydown`。
  import SkipOverlay from './skipOverlay/SkipOverlay.svelte'
  import BreakOverlay from './breakOverlay/BreakOverlay.svelte'
  import { breakShadowTextureUrl } from './breakOverlay/shadowTexture.ts'
  import { breakPeriodsOf, displayPeriodAt, stateAt } from './breakOverlay/breakOverlayModel.ts'
  import { skipIntroTargetMs } from './skipOverlay/skipIntroTarget.ts'
  // #198「对齐 stable」档 3：导入的 `.osk` + 设置为 stable 时，暂停与失败层的皮肤铺底与按钮图、`play-skip`、开场倒数、休息段 section-pass / fail。
  // 判断只读 `stableLegacyActive` / `activeStableLegacyLayer()`；素材在 `stablePlay/stablePlayKit.ts` 一次装好，缺哪件哪件回落原生。
  import { activeStableLegacyLayer, stableLegacyActive } from '../skin/legacyFidelity.ts'
  import { loadStablePlayKit, type StablePlayKit } from './stablePlay/stablePlayKit.ts'
  import { stableCountdownAllowedFor, stableCountdownTimings } from './stablePlay/stableCountdown.ts'
  import StableCountdown from './stablePlay/StableCountdown.svelte'
  import StableSectionResult from './breakOverlay/StableSectionResult.svelte'
  import { stableSectionInfoAlpha, stableSectionPassing } from './breakOverlay/stableSection.ts'
  // 37c：尾声跳过——同一个组件，出现与放行条件在 `skipOutro.ts`（规则表在它的头注释里）。
  import { decideOutro, outroSkipOverlayParams } from './skipOverlay/skipOutro.ts'
  import { MODIFIER_KEYS, resolveGlobalBindings, resolveRulesetBindings, slotMatchesExactModifiers, type PhysicalKey, type RulesetKeyBindingOverrides } from '../settings/keybinds.ts'
  import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton } from '../settings/inputEvents.ts'
  import { pressedKeysOf } from './songSelectKeys.ts'
  // 25 号票：录制 / 回放 / autoplay——见文件底部"25 号票接线"一节的完整论证。
  import { applyModsToBeatmap, maniaHitWindowDifficultyMultiplierForMods, maniaHitWindowSpeedMultiplierForMods } from '../mods/applyModsToBeatmap.ts'
  import { restartOnFail } from '../mods/failMods.ts'
  import { CINEMA_ACRONYM } from '../mods/automationMods.ts'
  import { clockRateForMods } from '../difficulty/rateMods.ts'
  // 23b 号票：局内速率贯通——见文件底部"23b 号票接线"一节。
  import { determineRateMode, sampleRateMode, type RateMode } from '../mods/rateMode.ts'
  // 22i：mod 设置值。选中集合（实况）或回放携带的 `modSettings`（重看）经 `modSettingsConsumers.ts` 交给各消费方。
  import { deserializeSelectedModSettings, type SelectedModSettings } from '../mods/modSettings.ts'
  import { modRulesetOf } from '../modes/playMode.ts'
  import { accuracyChallengeSettingsOf, adaptiveSpeedInitialRateOf, drawRandomSeed, mutedSettingsOf, relaxPerfectTimingOf, resolveRandomSeed, trackTempoOf, visibilitySettingsOf } from '../mods/modSettingsConsumers.ts'
  // 23c：变速不变调——DT / HT 不勾 Adjust pitch 时，音轨换成时间伸缩过的那份（worker 里算）。
  import { playTrackCache } from '../audio/playTrackCache.ts'
  import { resultsTrack } from './results/resultsTrack.ts'
  import { createReplayRecorder } from '../replay/recorder.ts'
  import { attachRecordingPatch, attachPlaybackPatch, type RulesetInputPatch } from '../replay/patch.ts'
  import { ReplayPlayer } from '../replay/player.ts'
  import { replayFailVeto } from '../replay/failGate.ts'
  import { generateAutoplayFrames } from '../replay/autoplay/index.ts'
  import type { Replay } from '../replay/types.ts'
  // 26 号票：seek 机制——`requestSeek()` 在文件底部"26 号票接线"一节。
  import { samplePlayer } from '../audio/SamplePlayer.ts'
  import { enumerateRunSamples } from '../audio/runSamples.ts'
  import { currentSkin, setBeatmapSkinLayer, getSkinSwitches, getDesiredSkinSwitches, registerSkinSwapParticipant, whenSkinSwapSettled } from '../skin/currentSkin.ts'
  import type { ComposedSkin } from '../skin/import/ComposedSkin.ts'
  import { buildBeatmapSkinLayer } from '../skin/import/index.ts'
  import { applyHitSoundSettings } from '../audio/applyHitSoundSettings.ts'
  import { CATCHING_UP_THRESHOLD_MS, MAX_CATCH_UP_MS, catchUp, performSeek, type RequestSeekResult } from './gameplaySeek.ts'
  // 36b 号票：故事板真正接入游玩——见文件底部"36b 号票接线"一节。`loadStoryboard`/`isPassingHealth`/
  // `StoryboardSamplePlayer`/`collectStoryboardSamples`/
  // 全部来自 36 号票已经造好、此前零调用点的 `src/storyboard/`（见
  // `.scratch/rebuild/audits/2026-09-13-wiring-audit.md` U2）。
  import {
    loadStoryboard,
    isPassingHealth,
    StoryboardSamplePlayer,
    collectStoryboardSamples,
    storyboardHasDrawable,
    storyboardMustAlwaysBePresent,
    storyboardReplacesBackground,
    type Storyboard,
    type StoryboardVideo,
    type StoryboardSampleTrigger,
  } from '../storyboard/index.ts'
  import { createStoryboardAudioCursor, advanceStoryboardAudioCursor, resetStoryboardAudioCursor, startStoryboardAudioCursor } from './gameplayStoryboardAudio.ts'
  // 37c：`UseSkinSprites`——故事板的精灵 / 动画按皮肤链（谱面皮肤层 → 玩家皮肤 → 内置默认）优先取图，规则表在 `storyboard/spriteFrames.ts` 头注释。
  import { createSkinSpriteSource } from '../storyboard/skinSpriteSource.ts'
  // 48t：独立 `.osb` 只读主故事板文件名（`Artist - Title (Creator).osb`）相符的那份，不是归档里遍历到的第一个。
  import { pickMainStoryboardFile } from '../storyboard/mainStoryboardFile.ts'
  // 16c 号票：起播时刻（官方 `MasterGameplayClockContainer.findEarliestStartTime` 三项取最小）——规则只在
  // `gameplayStartTime.ts` 写一份，两个起播调用点（首次起播、重开）都在下面 `startTimeMsForRun()` 里组合。
  import { findEarliestStartTimeMs } from '../modes/shared/gameplayStartTime.ts'
  // 23b 号票：Accuracy Challenge——见文件底部"23b 号票接线"一节，接入点与 `src/mods/
  // accuracyChallenge.ts` 头注释要求的位置完全一致（`scoreState = ruleset.getScoreState()` 之后，
  // 紧挨着既有的 `hasFailed` 检查）。
  import {
    normalizeAccuracyChallengeSettings,
    shouldTriggerAccuracyChallengeFailure,
    pickAccuracyForMode,
    type AccuracyChallengeSettings,
  } from '../mods/accuracyChallenge.ts'
  // 24b 号票：Muted（MU）/ Autopilot（AP）/ Alternate（AL）/ Single Tap（SG）接线——见文件底部
  // "24b 号票接线"一节。四个模块的纯计算部分已在各自文件里逐字对照官方核实过，这里只负责按帧
  // 调用与状态归零。
  import { computeMutedVolumes, normalizeMutedSettings, buildMutedVolumeCurve, MUTED_TRANSITION_DURATION_MS, type MutedSettings, type MutedVolumes } from '../mods/mutedVolume.ts'
  import { advanceMetronome, createMetronomeState, type MetronomeState } from '../mods/metronome.ts'
  import { createAutopilotCursorState, advanceAutopilotFrame, type AutopilotCursorState, type AutopilotFrame } from '../mods/autopilotCursor.ts'
  import { buildNonGameplayPeriods, createAlternateGate, createSingleTapGate, type InputBlockingGate, type GateAction } from '../mods/inputBlockingGate.ts'
  import { buildTaikoNonGameplayPeriods, createTaikoSingleTapGate } from '../mods/taikoSingleTapGate.ts'
  import { odToTaikoHitWindows } from '../modes/taiko/hitWindows.ts'
  import { odToHitWindows } from '../difficulty/difficultyRanges.ts'
  import type { OsuInputEvent, OsuRuleset } from '../modes/osu/OsuRuleset.ts'
  import { OsuRelax } from '../modes/osu/osuRelax.ts'
  import { formatAccuracy } from '../scoring/formatUtils.ts'
  // 16b：过渡屏的放行闸与 Player 入场动画——见 `Props.startGate` 与 `src/screens/loader/playerEntry.ts`。
  import { loaderNow } from './loader/loaderClock.ts'
  import { PlayerEntryLayers } from './loader/playerEntryLayers.ts'
  import { brightnessAt, initialBrightness, retargetBrightness } from './loader/loaderSettingsRules.ts'
  import { BACKGROUND_DIM_BRIGHTNESS } from './loader/loaderTimeline.ts'
  import { registerHook } from '../engine/backdrop/hooks.ts'
  import { currentBackgroundVideoAllowed } from '../platform/mobileQuality.ts'
  // 21e：实况失败演出的画面（内容层缩放与变灰、背景变暗、红闪、`.hud` 的同一组变换）。数值与出处见 `failVisual.ts`。
  import { failBackdropFactorAt, failContentAt, failRedFlashAlphaWhen, FAIL_VISUAL_DURATION_MS } from './failVisual.ts'
  // #160: arcade sessions (design section 1, classes A/B/C). `playMode` drives dispatch, `modRuleset` the mod lookups, `hudMode` the HUD.
  import { hudModeOf, isArcadeMode, sampleRulesetOf, type PlayModeId } from '../modes/playMode.ts'
  import type { ArcadeModeId } from '../arcade/core/types.ts'
  import { arcadeKeyCounterActions, arcadeMeterWindows, recorderConverterVersion, replayRefusal } from '../arcade/shell/gameplayArcade.ts'

  /** 镜像官方 `Player.PauseCooldownDuration`：本地游玩状态为 playing 时，距上次暂停不足这么多毫秒谱面时间，
   *  `requestPause` 会被 `gameplayPlayState.ts` 拒绝（判据见 `localPlayingState.ts` 的 `isPauseCooldownActive`；break 里不冷却）。 */
  const PAUSE_COOLDOWN_MS = 1000

  /** 28b-fix 号：`__owHitSoundLog` 测试专用只读钩子的环形上限——opus 核实指出这个数组此前只
   *  push、从不清空，正常游玩（不是测试）跑一整局长谱面会无限增长。测试只关心"最近发生过什么"，
   *  超限直接丢最旧的一段。 */
  const HIT_SOUND_LOG_MAX_ENTRIES = 500

  interface Props {
    beatmap: Beatmap
    audioBytes: ArrayBuffer
    /** 谱面背景图原始字节；调用方（选歌页）暂未接线时留空，本屏用渐变兜底——见 37 号票报告里
     *  给 leader 的接线代码。 */
    backgroundBytes?: Uint8Array | null
    /** 28b 号票：谱面归档——`SamplePlayer.setBeatmap` 用它解析谱面自带的自定义打击音（票面验收
     *  第 2 条）。调用方（`App.svelte`/`SongSelect.svelte`）暂未接线时留空，退化成"只查皮肤"
     *  （`SamplePlayer` 自身的三层解析顺序：谱面自带文件 → 皮肤 → 什么都不放，见 28-hitsounds.md）
     *  ——本票最终报告给出调用方需要的确切改动。 */
    archive?: BeatmapArchive | null
    /** 修复轮：核实方证伪 #5——`archive.difficulties` 的精确键（`beatmap/osz.ts` 里
     *  `DifficultyHandle.difficultyFilename`，同时也是该 `Map` 的 key）。`App.svelte` 的
     *  `handleStart`/`handleWatch` 原样转发 `SongSelect.svelte` 的 `onStart`/`onWatch` payload。
     *  用它反查故事板所在的 `.osu` 文本——不再用 `meta.version`/`meta.mode` 猜"同名难度"
     *  （那条猜测的官方出处站不住，见下面 `storyboard` 的头注释）。调用方未接线（理论上不该
     *  发生）时留空，`storyboard` 直接判 `null`。 */
    difficultyFilename?: string
    /** 25 号票：这一局携带的 mod acronym 集合（如 `['HR','DT']`）——调用方（选歌页 mod 面板 →
     *  `App.svelte`）暂未接线时留空即 nomod。`replay` 存在时这个 prop 被忽略，改用
     *  `replay.mods`（见下）：重看一局必须用**当局真正携带的** mods，不能依赖调用方传对。 */
    mods?: readonly string[]
    /** 22i：这一局 mod 的设置值（`src/mods/modSettings.ts` 的 `SelectedModSettings`，缺的取默认）。`replay` 存在时同 `mods` 一样被忽略，
     *  改用 `replay.modSettings`（故事 259：回放真实反映当时打的什么）。 */
    modSettings?: SelectedModSettings
    /** 25 号票：非空时进入"重看"模式——喂 `replay.frames` 而不是真人输入，`mods`/`replay.mode`
     *  必须与 `beatmap` 一致（`replay.mode` 不一致时报错，不静默忽略）。与 `autoplay` 互斥，
     *  两者都给时 `replay` 优先。 */
    replay?: Replay
    /** 25 号票：为真时用当前模式的 autoplay 生成器现场造一份回放并播放，走与 `replay` 完全相同的
     *  播放通路（"autoplay 不是独立系统"，见 25 号票正文）。 */
    autoplay?: boolean
    /** 27：被重看的这一局的游玩时刻（毫秒），回放横幅的日期（官方 `ReplayPlayer.cs:117-120`）。不传（autoplay）取挂载时刻。 */
    playedAtMs?: number
    /** 25 号票：`replay` 为本局录制到的完整回放——真人游玩时是 `createReplayRecorder` 录到的，
     *  重看/autoplay 时是 `undefined`（没有"重看回放的回放"这个概念）。调用方不需要这个参数时
     *  可以忽略——函数类型允许比声明更少的形参个数，`App.svelte` 现有的单参 handler 不需要改。 */
    /** #87：第四个参数是电台自动可用的那一局（漫游的实况局）的摘要（`roam/humanSegmentStats.ts`）：`everAuto` 自动接过手（这样的一局不进成绩库，见 `App.handleFinish`）、
     *  归类（human / mixed / auto）与手打段的统计、结束时自动在不在手。别的局不传。 */
    onFinish: (state: ModeRulesetScoreState, replay?: Replay, handOffTrack?: () => void, run?: RadioRunSummary) => void
    /** 退出到选歌页——暂停菜单的「退出」按钮。调用方（`App.svelte`）暂未接线时留空兜底成 no-op，
     *  接线代码见本票 PR 描述。 */
    onQuit?: () => void
    /** 21b-2：保存失败的一局（官方 `FailOverlay.SaveReplay`，`Player.cs:323`，只在 `AllowUserInteraction` 时提供）。不传 = 没有保存回调，保存钮显示「回放不可用」。
     *  收到失败那一刻的成绩快照与这一局录下的回放，写进成绩库、写完才 resolve（resolve 的值是写入记录的游玩时刻，epoch 毫秒）；reject 时保存钮回到未保存（官方 `:63-64`）。 */
    onSaveFailedScore?: (state: ModeRulesetScoreState, replay: Replay) => Promise<number>
    /** 21b-2：观看保存下来的这一局（官方 `SaveFailedScoreButton` 的 `PresentScore(…, ScorePresentType.Gameplay)`）。`App.svelte` 重新取谱面与音频、切到回放；
     *  resolve `true` = 已经开始切换（本组件随即被卸载），`false` = 没切成（已经报过错，失败层照旧）。不传 = 已保存后点按钮没有去处。 */
    onWatchSavedFailure?: (replay: Replay, playedAtMs: number) => Promise<boolean>
    /** 21b-2：本组件卸载收尾完成（`onMount` 的清理函数最后一句）时调用一次。`App.svelte` 在「观看保存下来的失败成绩」里等它：新的一局的 `Gameplay` 要等这一个卸载完再挂，
     *  否则两个实例的收尾（`setBeatmapSkinLayer(null)` 清纹理桥、删 `window.__ow*` 钩子）会落到后挂的那个头上。不传 = 不通知。 */
    onTeardown?: () => void
    /** 32b 号票：对外交出官方 `LocalUserPlayingState` 三态等价物（见 `localPlayingState.ts`）——
     *  `App.svelte` 用它替换此前"读暂停菜单/失败画面 DOM"的近似（`.scratch/DEBTS.md` P1）。
     *  调用方未接线时留空即可，纯观察者，不影响本组件自身行为。 */
    onPlayingStateChange?: (state: LocalUserPlayingState) => void
    /** 258：对外交出本屏的状态机状态（`GameplayPlayState`），`App.svelte` 据此判断游玩的时钟是否停着（设置里的偏移向导要不要放行）。纯观察者。 */
    onPlayStateChange?: (state: GameplayPlayState) => void
    /** 16b：过渡屏的放行闸。官方 `PlayerLoader` 只在 `CurrentPlayer.LoadState == Ready` 之后才 Push（`PlayerLoader.cs:681`）；
     *  本屏在加载页后面装配完成后停在这里，等它兑现才挂输入与窗口监听、`clock.play`、切 `playing`。
     *  不传 = 与此前完全一致（重开路径、既有单测与既有 e2e 都不经过它）。兑现来自放行或加载页卸载（见 `startGate.ts`），
     *  后者之前本组件必须已经卸载（`cancelled` 置位），否则会被当成放行。 */
    startGate?: Promise<void>
    /** 16e：过渡屏正在让背景预览用户的压暗与模糊（指针在右栏视觉组上、或快速重开，官方 `PlayerLoader.cs:516`）。只在放行闸之前有意义：这段时间背景用用户的压暗与模糊，
     *  撤掉加载页上 0.8 的压暗。不传 = 一直是加载页自己的背景。 */
    loaderPreview?: boolean
    /** 16b：装配完成（官方 `LoadState.Ready`）时调用一次。不传 = 不通知。 */
    onAssembled?: () => void
    /** 16b：装配失败（官方 `!LoadedBeatmapSuccessfully` 时 `Exit()`，`PlayerLoader.cs:726-729`）。`loadError` 置位之后调用一次。
     *  335：第二个参数是抛出的原始异常，让上层识别分包加载失败（见 `engine/chunkLoadFailure.ts`）。 */
    onLoadError?: (message: string, cause: unknown) => void
    /** 16d：重开（暂停与失败菜单的「重试」是普通，按住 `quickRetry` 与失败即重开是快速）。官方 `Player.Restart` 先出栈、退回 `PlayerLoader`，每次新建一局（`Player.cs:769-784`、`PlayerLoader.cs:393-409`）：
     *  本组件不原地重建，停音、停帧、进入 `restarting` 之后交给 App，由它挂过渡屏与新的一局。不传 = 重开无效。 */
    onRestart?: (quick: boolean) => void
    /** 16d：这是第几次重开（第一局 0）。暂停层与失败层的「重试次数」读它（官方 `FailOverlay.Retries = RestartCount`，`PlayerLoader.cs:554-556`）。 */
    restartCount?: number
    /** 16d：本局开局自动跳过前奏（官方 `AutomaticallySkipIntro`，快速重开一律为真，`PlayerLoader.cs:555`）：`Player.StartGameplay` 调一次 `SkipWhenReady()`，每 200 ms 点一次跳过直到按钮不可用。 */
    automaticSkipIntro?: boolean
    /** 40：游玩内排行榜的历史成绩——选歌页那份清单，`App.svelte` 开局时现读（`loadLeaderboardHistory`）。没读到（或还没读完）就是空，排行榜只有本局一行。 */
    leaderboardHistory?: readonly StoredScoreRecord[]
    /** #87：漫游缓存里这一集的「保存到曲库」（暂停菜单的页脚；导入等到结算才跑，按钮写「结算后保存」）。缺省或 `none` = 没有。 */
    roamSave?: RoamSaveState
    onRoamSave?: () => void
    /** #87：漫游台开的一局（只有漫游传）：实况局里可以随时切到电台自动（F8、暂停菜单页脚、失焦），见 `replay/radioArbiter.ts`。
     *  `initialAuto`：开局就交给电台自动（漫游里选了 AT：实况局、自动开着，随时可接手）。不传 = 与此前完全一致。
     *  `resume`（#135）：放行之后读一次，壳层在放行那一刻记下的接续材料（`roam/resumeFromRadio.ts`）；为 `null` 或不满足条件 = 照常从头开。 */
    roamRadio?: { readonly initialAuto: boolean; readonly resume?: () => RoamResumeFacts | null }
    /** #160: play this beatmap (any source mode) in an arcade mode. Not given = the official ruleset of `beatmap.general.mode`, exactly as before. */
    arcadeMode?: ArcadeModeId
  }
  let {
    beatmap: beatmapProp,
    audioBytes: audioBytesProp,
    backgroundBytes: backgroundBytesProp = null,
    archive: archiveProp = null,
    difficultyFilename: difficultyFilenameProp,
    mods: modsProp = [],
    modSettings: modSettingsProp = {},
    replay: replayProp,
    autoplay: autoplayProp = false,
    playedAtMs: playedAtMsProp,
    onFinish,
    onQuit,
    onSaveFailedScore,
    onWatchSavedFailure,
    onTeardown,
    onPlayingStateChange,
    onPlayStateChange,
    startGate,
    loaderPreview = false,
    onAssembled,
    onLoadError,
    onRestart,
    restartCount = 0,
    automaticSkipIntro = false,
    leaderboardHistory = [],
    roamSave,
    onRoamSave,
    roamRadio,
    arcadeMode: arcadeModeProp,
  }: Props = $props()

  // 47r：一局的谱面、音频、mod、回放，在这个组件实例的整个生命周期里保持挂载那一刻的值（一局之内它们本来也不会变：`App.svelte` 对每一局都换一个新的 `screen` 对象，
  // 谱面一换，`{#key screen.beatmap}` 就新建一个实例）。Svelte 5 的组件属性是惰性取值：`beatmap={screen.beatmap}` 每读一次就重新求一次 `screen.beatmap`。
  // 退出时 `screen` 立刻切到选歌，可暂停层 / 失败层（`GameplayMenu`，`transition:fade|global`）要淡出 200 ms，游玩屏分支要等它走完才卸载；
  // 这段离场窗口里 `screen.beatmap` 是 undefined，HUD 的 ResizeObserver 回调读 `mode`（= `beatmap.general.mode`）就会抛 pageerror。
  // 定住之后离场期间任何回调、派生值读到的都还是这一局自己的值，不随屏幕状态重新求值。其余的 props（回调、放行闸、重开计数等）不是从 `screen` 取的，照旧按属性读。
  const beatmap = untrack(() => beatmapProp)
  const audioBytes = untrack(() => audioBytesProp)
  const backgroundBytes = untrack(() => backgroundBytesProp)
  const archive = untrack(() => archiveProp)
  const difficultyFilename = untrack(() => difficultyFilenameProp)
  const mods = untrack(() => modsProp)
  const modSettings = untrack(() => modSettingsProp)
  const replay = untrack(() => replayProp)
  const autoplay = untrack(() => autoplayProp)
  const playedAtMs = untrack(() => playedAtMsProp)
  // #160: the mode this session plays (an arcade mode, or the official ruleset of the beatmap), the mod host and the HUD layout.
  // For official sessions all three equal `beatmap.general.mode`, so every rewritten call below is unchanged for them.
  const playMode: PlayModeId = untrack(() => arcadeModeProp) ?? beatmap.general.mode
  const modRuleset = modRulesetOf(playMode)
  const hudMode = hudModeOf(playMode)

  // 32b 号票：按键计数器 HUD 的动作 id 列表——按当前模式的默认动作集合给（`keybinds.ts` 里
  // `OsuAction`/`TaikoAction`/`CatchAction`/`ManiaAction` 四个联合类型逐字照抄，mania 按 CS 换算
  // 出的实际列数铸造 `key${number}`，与 `resolveRulesetBindings` 用的同一整数空间）。官方
  // `KeyCounterDisplay` 的默认计数器集合是 K1/K2（对应本仓 leftButton/rightButton）。
  function keyCounterActionIds(mode: string, playedCircleSize: number): readonly string[] {
    switch (mode) {
      case 'osu':
        return ['leftButton', 'rightButton']
      case 'taiko':
        return ['centreLeft', 'centreRight', 'rimLeft', 'rimRight']
      case 'catch':
        return ['moveLeft', 'moveRight', 'dash']
      case 'mania': {
        const columns = effectiveTotalColumnsFromCircleSize(playedCircleSize)
        return Array.from({ length: columns }, (_, i) => `key${i}`)
      }
      default:
        return []
    }
  }

  // 25 号票：重看模式下 mods 以回放自带的为准，不信调用方传的 `mods` prop——见 `replay` 的 prop 注释。
  const effectiveMods = $derived(replay ? replay.mods : mods)
  // 22i：设置值同理——重看时读回放携带的（格式 1 的回放没有这个字段，全取默认），不读当前选中集合。
  // 22f：RD 的种子（官方 `Seed.Value ??= RNG.Next()`，每个 `Player` 在克隆出来的 mod 上各取一次，`Player.cs:229`）：实况与 autoplay 在这里把空种子写成本局的值，
  // 录下的回放携带它，重看读回同一个值；选中的设置不被改写。重开（16d：App 新挂一个 Gameplay，对应官方新建一个 `Player`）时这里重新抽一个。设置里已有种子则沿用。重看时读回放携带的，不抽。
  const randomSeedRoll = drawRandomSeed()
  const effectiveModSettings = $derived(replay ? deserializeSelectedModSettings(modRulesetOf(replay.mode), replay.modSettings) : resolveRandomSeed(modRuleset, mods, modSettings, () => randomSeedRoll))
  // HR/EZ 在会话构造时烤进谱面（`applyModsToBeatmap` 对空 mods 原样返回同一个引用，零开销）；
  // DT/HT/NC/DC 不在这里生效——它们只通过下面的 `clockRateForMods` 影响时钟速率，命中窗口/AR/HP
  // 全部停留在谱面时间，不做二次缩放（`applyModsToBeatmap.ts` 头注释"两类 mod 不要混"）。
  const playedBeatmap = $derived(applyModsToBeatmap(beatmap, effectiveMods, effectiveModSettings))
  // 341：休息段黑边（官方 `LetterboxOverlay`，`Player.cs:449-452`）用的 period 列表：标志为假时是 null，每帧也不算。
  // 与休息段覆盖层用同一份 period 列表与同一个时间表（`breakOverlay/breakOverlayModel.ts`），不另算。
  const letterboxPeriods = $derived(beatmap.general.letterboxInBreaks ? breakPeriodsOf(playedBeatmap.breaks) : null)
  // 22h-2：可见性类 mod（HD / FL / CO / FI）的渲染配置——首局与重开两处 `createModeRenderer` 传同一份（休息段与游玩开始时刻读烤过 mods 的谱面）。
  // 32d 2a：首个物件增强可见读设置值（游玩开始时读一次；`screen-local`，见 schema.ts）。
  const visibilityConfig = $derived(
    visibilityConfigFor(modRuleset, effectiveMods, playedBeatmap, {
      ...visibilitySettingsOf(modRuleset, effectiveModSettings),
      increaseFirstObjectVisibility: getSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility),
    }),
  )
  // 109：普通常量，不是 `$derived`。`replay` / `autoplay` 是上面 `untrack` 定住的常量，这个值一局之内不会变；主循环与各处回调直接读它，不经过 Svelte 的派生。
  const isWatching = Boolean(replay) || autoplay
  // #87 电台自动：漫游的实况局才有（`available`），RX / AP / AS / CN 下与观看局不可用（`blocked`，失焦照旧暂停），其余一切照旧（`none`）。一局之内不变。
  // #160: no radio auto in arcade sessions (roam does not start them yet).
  const radioAvailability = untrack(() => (isArcadeMode(playMode) ? 'none' : radioAutoAvailability({ roam: roamRadio !== undefined, watching: isWatching, mods: effectiveMods })))
  const radioInitialAuto = untrack(() => roamRadio?.initialAuto === true)
  /** 裁决（`available` 的局装配时建，见 `armRulesetForRun`）；不是 `$state`，模板读下面的镜像。 */
  let radioArbiter: RadioArbiter | null = null
  /** 裁决状态的镜像（提示条、暂停菜单页脚、光标可见性读它）；没有裁决时是 null。 */
  let radioAutoState = $state<RadioArbiterState | null>(null)
  /** 暂停菜单点了「电台自动：关 → 开」：照常经恢复门继续，回到游玩的那一刻切到自动（计划 §4）。 */
  let radioAutoOnResume = false
  /** #87 D5：这一局的每条真实判定（按施加顺序，带 `autoAssisted`），结算时算手打段（`summarizeRadioRun`）。只在有裁决的局收。 */
  let radioJudgements: JudgementResult[] = []
  /** `LoadBeatmapOptions.tagJudgement`：判定施加之前问裁决这一条算不算自动打的（`RadioArbiter.judgementAssisted`），再收下。 */
  function tagRadioJudgement(result: JudgementResult): void {
    if (radioArbiter === null) return
    if (radioArbiter.judgementAssisted()) result.autoAssisted = true
    radioJudgements.push(result)
  }
  /** #121：这一局在自动在手时 seek 过 / 按 Backspace 回退过。两者都让这一局不进成绩库、不交偏移点（`radioRunStorable`）。 */
  let radioEverSeeked = false
  let radioRewound = false
  /** #135：这一局从电台当前位置接续开（`startRoamResume`）。同样不进成绩库、不交偏移点。 */
  let radioResumed = false
  /** #121：这一局能不能进成绩库、交偏移点、点失败层的保存钮：自动没接过手、没 seek 过、没回退过。没有裁决的局照旧。 */
  function radioRunStorableNow(): boolean {
    return radioArbiter === null || (!radioArbiter.everAuto && !radioEverSeeked && !radioRewound && !radioResumed)
  }
  /** 结算交给 `onFinish` 的第四个参数：没有裁决的局不传。 */
  function radioRunSummary(state: ModeRulesetScoreState): RadioRunSummary | undefined {
    if (radioArbiter === null) return undefined
    return summarizeRadioRun({
      mode: beatmap.general.mode,
      everAuto: radioArbiter.everAuto,
      endedUnderAuto: radioArbiter.state === 'auto',
      judgements: radioJudgements,
      hitEvents: state.hitEvents,
      everSeeked: radioEverSeeked,
      rewound: radioRewound,
      resumed: radioResumed,
    })
  }

  // ---- 36b 号票：故事板——见文件底部"36b 号票接线"一节。----
  // `archive` 里含这一局所在整个谱面集的原始字节（28b 号票已经把它接到 `Gameplay.svelte`，
  // `App.svelte`/`SongSelect.svelte` 的 `loadArchive()` 用的是 `loadOsz`——完整解压,贴图/`.osb`/
  // 音效字节都在，见 `beatmap/osz.ts` 头注释），但 `beatmap`（本文件的 prop）已经是解析完毕的
  // 结构化数据,不带原始 `.osu` 文本——`loadStoryboard()` 需要文本（storyboard 命令不在
  // `beatmap/parser.ts` 解析出的结构里，只有 `hasInlineStoryboard` 这一个布尔标记）。
  // 修复轮：核实方证伪 #5——这里原先用 `meta.version`/`meta.mode` 反查 `archive.difficulties`
  // （猜"同名难度"），称官方按 `[Metadata] Version` 去重、出处是
  // `osu.Game.Beatmaps.BeatmapImporter`；回参照树核对 `BeatmapImporter.cs:155-161`
  // （`pinned-b11b274d`），那处按 `DifficultyName` 匹配的代码在
  // `Handle collections using permissive difficulty name to track difficulties` 注释下，
  // 作用是把旧记录的 collection 引用迁移到新导入的同名难度，既不是导入去重、也不构成"难度名
  // 在集内唯一"的约束——原注释把这行为写成了它不是的东西。精确键 `difficultyFilename`
  // （`archive.difficulties` 这个 `Map` 本身的 key）本就在手——`SongSelect.svelte` 的
  // `onStart`/`onWatch` 早就带着它，只是没转发给 `Gameplay.svelte`，现在经 `App.svelte` 的
  // `PlayContext.difficultyFilename` 原样转发。
  const storyboard = $derived.by<Storyboard | null>(() => {
    if (!archive || !difficultyFilename) return null
    const osuBytes = archive.files.get(difficultyFilename)
    if (!osuBytes) return null
    const decoder = new TextDecoder('utf-8')
    const osuText = decoder.decode(osuBytes)
    // 48t：官方只读文件名等于主故事板文件名的 `.osb`（`WorkingBeatmapCache.cs:306-312`），元数据取集内第一个难度（`BeatmapSetInfo.cs:41`）；没有相符的就只用 `.osu` 自带的事件。
    const setMeta = archive.difficulties.values().next().value?.meta ?? {
      artist: beatmap.metadata.artist,
      title: beatmap.metadata.title,
      creator: beatmap.metadata.creator,
      audioFilename: beatmap.general.audioFilename,
    }
    const osbName = pickMainStoryboardFile(archive.files.keys(), setMeta)
    const osbBytes = osbName === null ? undefined : archive.files.get(osbName)
    const osbText = osbBytes ? decoder.decode(osbBytes) : null
    try {
      return loadStoryboard(osuText, osbText, beatmap)
    } catch (err) {
      // 总函数原则：一份解析失败的故事板不能拖垮整局游玩,退化成"没有故事板"（与
      // `beatmap/osz.ts` 里 `calculateStarRating` 失败时的兜底策略一致）。
      console.warn('[Gameplay] loadStoryboard failed, this run proceeds without a storyboard:', err)
      return null
    }
  })
  const storyboardSamples = $derived<readonly StoryboardSampleTrigger[]>(storyboard ? collectStoryboardSamples(storyboard.layers) : [])
  /** 124 / C-06、F-05：把主线程让出一个任务（`setTimeout` 0），浏览器在这之间可以画一帧。装配游玩屏时用，见 `acquirePixiApp` 之后的注释。 */
  function yieldToBrowser(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }
  function resolveStoryboardAsset(name: string): Uint8Array | undefined {
    return archive ? getArchiveFile(archive, name) : undefined
  }

  let stageEl: HTMLDivElement | undefined = $state()
  /** 272：恢复门期间用的舞台矩形缓存。门出现后第一次取；门关闭（帧循环里 `playState` 不再是 `resumeGate`）、舞台尺寸变化（`resizeObserver`）、窗口尺寸变化时作废。 */
  let stageRectCache: DOMRect | null = null
  function gateStageRect(): DOMRect | null {
    if (!stageRectCache && stageEl) stageRectCache = stageEl.getBoundingClientRect()
    return stageRectCache
  }
  function invalidateStageRect(): void {
    stageRectCache = null
  }
  let scoreState = $state<ModeRulesetScoreState | null>(null)
  // 36b 号票：Fail/Pass 图层可见性——官方 `DrawableStoryboard.updateLayerVisibility`
  // `passing.Value = val.NewValue >= 0.5`（`isPassingHealth`，见 `storyboard/index.ts`）。装配完成
  // 前（`scoreState` 还是 `null`）按"通过中"算,与官方 `HealthProcessor.Health` 默认初值 1 一致。
  // 48k：只在主循环与 ResizeObserver 回调里读（非响应式），所以是函数不是 `$derived`：游玩屏离场时（暂停 / 失败层淡出的 200 ms 里整个分支停在 inert）
  // 主循环还在跑，读一个属于 inert effect 的 derived 会被 Svelte dev 每帧报一条 derived_inert；读 `$state` 不受影响，取值仍是同一帧的。
  function storyboardPassing(): boolean {
    return isPassingHealth(scoreState?.health ?? 1)
  }
  let loadError = $state<string | null>(null)
  // loading：对应官方 PlayerLoader 展示准备画面期间（本屏没有独立的加载屏幕，onMount 的异步
  // 装配阶段就是这一段时间）——dim/blur 忽略用户设置，走固定档（见 backgroundVisuals.ts）。
  // 一旦 `clock.play()` 被调用（真正进入游玩），切到 playing：dim/blur 采用用户设置。
  let backgroundPhase = $state<BackgroundPhase>('loading')
  let trackTimeMs = $state(0)
  /** 27-3d：playfield 所在的谱面时刻——`ruleset` 已推进到哪（官方 `FrameStableClock`）。挂着回放前跳之后，由帧循环每帧至多用 10 ms
   *  去追音轨（`catchUpPlayfield`），追上之前落在 `trackTimeMs` 后面；其余时候两者相同。物件层按它渲染，进度条的 playfield 层也读它。 */
  let playfieldTimeMs = $state(0)
  /** 327：追帧中（落后超过 `CATCHING_UP_THRESHOLD_MS`，与音效静音同一判据）。帧循环追完之后算：追上的那一帧为假，HUD 把攒着的判定一次建成误差条的线。 */
  const hudCatchingUp = $derived(trackTimeMs - playfieldTimeMs > CATCHING_UP_THRESHOLD_MS)
  /** 327：观看（回放与自动播放）中的每次 seek，以及跳过前奏，都加一。HUD 据此清误差条的线与攒着的判定（官方 `GameplayClockContainer.OnSeek` 对任何一次 seek 都触发；普通游玩里只有测试钩子 `__owRequestSeek` 的 seek 不加，见 `requestSeek`）。 */
  let meterSeekSerial = $state(0)
  /** 谱面时钟是否在走（暂停、恢复确认门期间为假）。故事板视频跟着它暂停（`scenePlayback`）。 */
  let clockIsPlaying = $state(false)

  // ---- 37b：背景、故事板层、故事板视频的设置、间奏与同名背景（官方出处见 `background/gameplayVisual.ts` 头注释）。----
  // 四个设置（官方 `OsuSetting.ShowStoryboard` / `DimLevel` / `BlurLevel` / `LightenDuringBreaks`）：进屏读一次，之后跟着设置走（设置抽屉在游玩中也能开）。
  let showStoryboard = $state(getSetting(SETTINGS_SCHEMA.showStoryboard))
  let userDimLevel = $state(getSetting(SETTINGS_SCHEMA.dimLevel))
  let userBlurLevel = $state(getSetting(SETTINGS_SCHEMA.blurLevel))
  let lightenDuringBreaks = $state(getSetting(SETTINGS_SCHEMA.lightenDuringBreaks))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.showStoryboard, (v) => (showStoryboard = v)))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.dimLevel, (v) => (userDimLevel = v)))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.blurLevel, (v) => (userBlurLevel = v)))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.lightenDuringBreaks, (v) => (lightenDuringBreaks = v)))
  /** 官方 `Storyboard.ReplacesBackground && Storyboard.HasDrawable`（`Player.cs:1146`）：故事板 Background 层里有元素的路径与谱面背景文件同名（不区分大小写）。 */
  // 109：下面凡是主循环要读的派生值（`visualTargets`、`showHud`），都拆成一个只读 `$state` 与一局之内不变的值的函数（`compute…`），`$derived` 版本给模板与 `$effect` 用，主循环里直接调函数。
  // 原因同 48k 的 `storyboardPassing`：离场窗口里整个分支停在 inert、循环还在跑，循环读一个属于 inert effect 的 `$derived`，它一旦被判脏就会被 Svelte dev 每帧报 derived_inert（依赖链上任何一环都算）；
  // 读 `$state` 不受影响，取值仍是同一帧的。不用「离场时停循环」：失败层 / 暂停层淡出的 200 ms 里背景与 HUD 的最后一帧仍要画。
  // 这两个故事板查询要扫全部元素（大故事板上千个），而主循环每帧都会读，所以按 `storyboard` 的身份只算一次（`storyboard` 是一局之内不变的值）。
  let storyboardFlagsFor: typeof storyboard | undefined
  let storyboardFlags = { replacesBackground: false, mustStayPresent: false }
  function currentStoryboardFlags(): { replacesBackground: boolean; mustStayPresent: boolean } {
    if (storyboardFlagsFor !== storyboard) {
      storyboardFlagsFor = storyboard
      storyboardFlags = {
        replacesBackground: storyboard !== null && storyboardHasDrawable(storyboard) && storyboardReplacesBackground(storyboard, beatmap.backgroundFile),
        mustStayPresent: storyboard !== null && storyboardMustAlwaysBePresent(storyboard),
      }
    }
    return storyboardFlags
  }
  function computeStoryboardReplacesBackground(): boolean {
    return currentStoryboardFlags().replacesBackground
  }
  function computeStoryboardMustStayPresent(): boolean {
    return currentStoryboardFlags().mustStayPresent
  }
  const storyboardReplacesBackgroundNow = $derived(computeStoryboardReplacesBackground())
  /** 官方 `DimmableStoryboard.storyboardMustAlwaysBePresent`（`DimmableStoryboard.cs:59`）。 */
  const storyboardMustStayPresent = $derived(computeStoryboardMustStayPresent())
  /** 官方 `scoreProcessor.HasCompleted`（`BreakTracker.cs:66`）：全部会产生判定的物件都有了结果。 */
  function computeScoreCompleted(): boolean {
    return scoreState !== null && scoreState.judgedCount >= scoreState.totalCount
  }
  const scoreCompleted = $derived(computeScoreCompleted())
  /** 官方 `BreakTracker.IsBreakTime`（`BreakTracker.cs:54-68`）：谱面间奏、开场之前（早于游玩开始时刻）、计分完成之后；不含暂停。背景与故事板的压暗绑的是它（`Player.cs:1134`、`:1144`）。 */
  function computeBreakTimeContext(): { gameplayStartMs: number; scoreCompleted: boolean } {
    return { gameplayStartMs: visibilityConfig.gameplayStartTimeMs ?? 0, scoreCompleted: computeScoreCompleted() }
  }
  const breakTimeContext = $derived(computeBreakTimeContext())
  function computeIsBreakNow(): boolean {
    return isBreakTimeFor(playedBeatmap.breaks, trackTimeMs, computeBreakTimeContext())
  }
  const isBreakNow = $derived(computeIsBreakNow())
  /** 背景与故事板层各自的压暗、背景的模糊、故事板整层的显隐。修复轮：核实方证伪 #6——`DimmableStoryboard` 继承 `UserDimContainer`，与背景吃的是同一套有效压暗
   *  （`UserDimContainer.cs:101-106`）；同名背景只让背景取 1，故事板层不跟着（`gameplayVisual.ts`）。
   *  36c：`blurSigma` 在 Pixi 路径里是官方 σ（屏幕物理像素，`officialBlur.ts`），不再是 CSS `blur()` 的 px。 */
  function computeVisualTargets(): ReturnType<typeof gameplayVisualTargets> {
    const targets = gameplayVisualTargets({
      phase: backgroundPhase,
      userDim: userDimLevel,
      userBlur: userBlurLevel,
      lightenDuringBreaks,
      isBreak: computeIsBreakNow(),
      showStoryboard,
      replacesBackground: computeStoryboardReplacesBackground(),
      storyboardMustAlwaysBePresent: computeStoryboardMustStayPresent(),
      cinema: cinemaOn,
    })
    // 16e：过渡屏上悬停视觉组（或快速重开）时背景预览用户的压暗与模糊（官方 `PlayerLoader.cs:516-525`：`IgnoreUserSettings = false`、`BlurAmount = 0`）。
    // 间奏减弱与同名背景的绑定在 `Player.OnEntering` 才做（`Player.cs:1134-1146`），预览时还没有，所以只换背景的压暗与模糊，故事板层照旧。
    if (backgroundPhase !== 'loading' || !loaderPreview) return targets
    const preview = computeBackgroundVisual('playing', userDimLevel, userBlurLevel)
    return { ...targets, backdropDim: preview.dimOpacity, blurSigma: preview.blurPx }
  }
  const visualTargets = $derived(computeVisualTargets())
  /** 相位切换（loading → playing）、设置变化、进出间奏都走这里：新目标从当前值起 800 ms OutQuint 过渡
   *  （官方 `BACKGROUND_FADE_DURATION`）。`scene` 不是 $state（命令式句柄），首次创建时的取值在创建处 `snap`。 */
  $effect(() => {
    // 先读 `visualTargets` 再碰 `scene`：`scene` 为空时 `scene?.f(x)` 不会求值参数，effect 就没有依赖，之后相位切换不会再触发它。
    const targets = visualTargets
    scene?.setProductVisual(targets, performance.now(), { durationMs: BACKGROUND_FADE_DURATION_MS })
  })
  /** 47s：CN 局里玩法根（物件、光标、判定文字，= 官方 `DrawableRuleset`）不画，从第一帧起（`ModCinema.cs:20-22` 的 `Hide()` 没有时长）。
   *  只是不画：渲染器每帧照常更新，判定与打击音不受影响（官方 `AlwaysPresent = true` 保住的正是这个）。`cinemaOn` 在本组件里是常量、`scene` 不是 $state，
   *  所以这里只写一次：初值在场景创建处（`scene = sceneNow` 之后）同步写。 */
  function applyCinemaToPlayfield(target: GameplayScene): void {
    target.playfieldRoot.visible = !cinemaOn
  }
  /** 故事板视频的来源（官方 `DrawableStoryboardVideo.cs`，每个 Video 层元素各一份）：字节从这一局完整解压的 `archive` 里按元素自己的路径取，MIME 取自各自路径的扩展名。
   *  取不到（文件缺失、扩展名不在官方白名单）返回空，只影响那一条，退回静态背景。 */
  function resolveStoryboardVideo(video: StoryboardVideo): StoryboardVideoOptions | null {
    // #159：触屏流畅档开着时不播视频，退回静态背景（`platform/mobileQuality.ts`）；桌面恒照常。
    if (!currentBackgroundVideoAllowed()) return null
    const mime = guessVideoMimeType(video.path)
    const bytes = mime ? resolveStoryboardAsset(video.path) : undefined
    return mime && bytes ? { source: bytes, mime } : null
  }
  /** 每帧给场景的音轨播放状态：视频在时钟暂停时暂停，播放速率跟游玩速率（DT/HT）。 */
  function scenePlayback(): StoryboardPlayback {
    return { playing: clockIsPlaying, rate: clock?.currentRate ?? 1 }
  }

  /** 21 号票：暂停/恢复确认门/失败演出状态机的当前状态，驱动 `PauseMenu`/`ResumeGate` 的显隐。 */
  let playState = $state<GameplayPlayState>('loading')
  /** 21b-1：同一张谱面重开的次数（第一局 0，每重开一次加一，官方 `PlayerLoader.cs:554-556`）。暂停层与失败层的「重试次数」读它。16d：重开经过过渡屏、每次新建本组件，次数由 App 数、经 `restartCount` 传进来。 */
  const retryCount = $derived(restartCount)
  /** 16d：按住 `quickRetry` / `quickExit` 的全屏黑层不透明度（`holdHotkeyDriver.ts` 逐帧写）。 */
  let holdOverlayAlpha = $state(0)
  let holdDriver: HoldDriver | null = null
  /** 16d：自动跳过前奏的排队状态（非响应式，每帧在 `loop()` 里推进）。 */
  let autoSkip: AutoSkipState = AUTO_SKIP_IDLE
  /** 21b-1：菜单里选中的按钮（`null` = 还没选）。键盘（上下键）与鼠标悬停改它；露出菜单时清空，见 `applyEffect` 的 `showPauseMenu`/`showFailMenu`。 */
  let menuSelection = $state<number | null>(null)
  /** 21b-2：失败层上保存成绩钮的状态（`saveReplay.ts`）。每次露出失败层时按「有没有保存回调、这一局是否已入库」重算，见 `applyEffect` 的 `showFailMenu`。 */
  let saveState = $state<SaveButtonState>('unavailable')
  /** 恢复确认门里橙色光标应该出现的位置——暂停那一刻光标最后所在的画布像素坐标。 */
  let resumeCursorPos = $state({ x: 0, y: 0 })
  /** 121（C-04、C-07）：恢复确认门出现时指针的视口坐标（门据此判断指针是否已悬停在橙色光标上），与门的实例（键盘放行调它的 `pressResumeKey`）。 */
  let resumeGatePointer = $state<{ x: number; y: number } | null>(null)
  let lastClientPointer: { x: number; y: number } | null = null
  let resumeGateRef: ResumeGate | undefined = $state()
  function trackClientPointer(e: PointerEvent): void {
    lastClientPointer = { x: e.clientX, y: e.clientY }
  }

  const usesResumeGate = true // 四模式都有恢复门（osu! 点击、其余三个 2 秒倒计时），见 ResumeGate.svelte 头注释

  // 32b 号票：官方 `LocalUserPlayingState` 三态等价物——纯派生，出处与化简见 `localPlayingState.ts`
  // 头注释。`data-playing-state` 供 e2e 断言，`onPlayingStateChange` 供 `App.svelte` 订阅替换 DOM 近似。
  // 57：休息判据与背景压暗（`isBreakNow`）共用同一份开场时刻与 `scoreCompleted`（`breakTimeContext`），不另算第二份。
  function computeLocalPlayingState(): ReturnType<typeof deriveLocalPlayingState> {
    return deriveLocalPlayingState({ playState, isWatching, breaks: playedBeatmap.breaks, trackTimeMs, ...computeBreakTimeContext() })
  }
  const localPlayingState = $derived(computeLocalPlayingState())
  $effect(() => {
    onPlayingStateChange?.(localPlayingState)
  })
  $effect(() => {
    onPlayStateChange?.(playState)
  })

  // 257：休息中（非暂停）开着设置抽屉时，手上还按着的键先松开（输入闸门随即对抽屉开着的这段关上，松开事件会被丢掉，不补就卡成「一直按住」）。同 `releaseAllHeldInputs` 的道理。
  $effect(() =>
    subscribeOverlayGate(() => {
      if (!screenHotkeysEnabled() && playState === 'playing') releaseAllHeldInputs()
    }),
  )

  /** 21b-1：歌曲进度的两端，照官方 `CalculatePlayableBounds`（`IBeatmap.cs:199-208`）：第一个物件的开始、所有物件结束时刻的最大值
   *  （`parser.ts` 的 `getLastObjectTime`，滑条取完整行程；与 `computeBeatmapTimeRampBounds` 共用同一份）。没有物件时为 (0, 0)。 */
  const menuPlayableBounds = $derived.by(() => {
    const objects = playedBeatmap.hitObjects
    if (objects.length === 0) return { startMs: 0, endMs: 0 }
    return { startMs: objects[0]!.time, endMs: getLastObjectTime(playedBeatmap) }
  })
  /** 21b-1：暂停层与失败层的信息文字。准确率与 HUD 同一个格式化（`formatAccuracy`，向下取整、永不进位）。 */
  const menuSongProgressPercent = $derived(songProgressPercent(trackTimeMs, menuPlayableBounds))
  const menuAccuracyText = $derived(formatAccuracy(scoreState?.accuracy ?? 1))

  // 32b 号票 / 48j：HUD 可见性——官方 `HUDOverlay.updateVisibility()`（`HUDOverlay.cs:333-359`），推导在 `hud/hudVisibility.ts`：
  // Cinema（CN mod）锁定时恒隐藏；按住显示 HUD（`holdingForHud`）时恒显示；否则 `Never` 隐藏、`Always` 显示、`HideDuringGameplay` 在判定中隐藏
  // （`ShowHud = replayLoaded || !IsPlaying`，`:350-352`；观看时 `localPlayingState` 恒为 notPlaying，`replayLoaded` 不用另判）。
  // 显隐是 300 ms OutQuint 的淡入淡出（`:37-39`、`:220`），在 `ArgonHud` 的主件层上；皮肤的游玩区层不归它管（`:178-183`）。
  let hudVisibilityMode = $state<HudVisibilityMode>(getSetting(SETTINGS_SCHEMA.hudVisibilityMode))
  /** 40 / 48j：官方 `HUDOverlay.holdingForHUD`（`GlobalAction.HoldForHUD`，缺省单按 Control）。按住时整份 HUD 显示（`HUDOverlay.cs:338-342`）、排行榜展开
   *  （`DrawableGameplayLeaderboard.cs:119`）；组合里任一个键松开（`:430-431`）或失焦清掉。 */
  let holdingForHud = $state(false)
  // 47s：Cinema 来自 CN mod（官方 `ModCinema`，见 `mods/automationMods.ts` 的 CN 一节；入口是 Mods 面板）。
  // 官方按选中的 mods 施加（`Player.cs:1148-1149`），对存档回放也只认 mods；本仓 autoplay 局不落盘，所以实际上只有 CN autoplay 局会开着。mods 在一局里不变，这里是常量。
  // 开着时（官方出处在 `ModCinema.cs`）：游玩区不画、打击音照发（`:20-22`，`scene.playfieldRoot.visible`，见 `applyCinemaToPlayfield`）；HUD 隐藏并锁定（`:37-38`，`showHud`）；
  // 皮肤的游玩区层隐藏（`:40`，`ArgonHud` 的 `playfieldLayerShown`）；背景与故事板无视用户的压暗与模糊（`:45-46`，`visualTargets`）；
  // 休息层不显示（`:48`，`BreakOverlay` 的 `shown`）；回放浮层收起（`:49`，`watchOverlayShown`）；不会失败（`:52`，`failMods.ts` 的 `case 'CN'`）。
  const cinemaOn = untrack(() => effectiveMods.includes(CINEMA_ACRONYM))
  // 官方 `ShowHud.Disabled = true` 之后 `updateVisibility` 直接返回（`HUDOverlay.cs:335-336`），任何键都改不回来：这里 Cinema 一票否决。
  function computeShowHud(): boolean {
    return hudShown({ disabled: cinemaOn, holdingForHud, mode: hudVisibilityMode, playingState: computeLocalPlayingState() })
  }
  const showHud = $derived(computeShowHud())
  $effect(() => {
    return subscribeSetting(SETTINGS_SCHEMA.hudVisibilityMode, (v) => (hudVisibilityMode = v))
  })

  // 32b 号票：按键计数器 HUD——挂进 `.hud`，动作 id 按当前模式给（见上方 `keyCounterActionIds`）。
  const keyCounterActionIdsList = $derived(arcadeKeyCounterActions(playMode) ?? keyCounterActionIds(beatmap.general.mode, beatmap.difficulty.circleSize))

  // 07b：HUD 的输入。判定窗按本局烤过 mods 的难度取（与各 `Ruleset.loadBeatmap` 同一批函数，mania 多两个 mod 乘数）；难度图读物件区间；mania 连击随滚动方向设置换位置。
  const hudMeterWindows = $derived(
    arcadeMeterWindows(playMode, beatmap.difficulty, effectiveMods) ??
    hitWindowsForMeter(beatmap.general.mode, playedBeatmap.difficulty.overallDifficulty, {
      difficultyMultiplier: maniaHitWindowDifficultyMultiplierForMods(effectiveMods),
      speedMultiplier: maniaHitWindowSpeedMultiplierForMods(effectiveMods, effectiveModSettings),
    }),
  )
  const hudGraphObjects = $derived(graphObjectsOf(playedBeatmap))
  let hudScrollDirection = $state(getSetting(SETTINGS_SCHEMA.maniaScrollDirection))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.maniaScrollDirection, (v) => (hudScrollDirection = v)))

  // 修复轮 3（核实方 F3）：`gameplayScrollLocksVolume`——修复轮 2 只落了纯判据
  // （`gameplayScrollWheelHandling.ts` 的 `shouldAllowGameplayScroll`），从未真的接 `wheel` 监听，
  // 是个怎么拨都没反应的死开关。这里在 `<main>` 上挂 `onwheel`，官方判据（`GameplayScrollWheelHandling.cs`
  // `OnScroll()`，见 `gameplayScrollWheelHandling.ts` 头注释）放行时才真的调音量：暂停中恒放行，
  // 锁定开启且未按 Alt 时拦下（`preventDefault`，页面不跟着滚）。
  // 38f：放行后走壳层的音量控制器（`volumeShell.ts`，官方 `VolumeOverlay.Adjust`：步长 0.01、加速、浮层），不再自定 0.05 的步长；
  // 锁定的默认值也改成关（官方 `MouseDisableWheel` 默认 false，`OsuConfigManager.cs:120`，D327 ③）。
  function handleGameplayWheel(event: WheelEvent): void {
    const locksVolume = getSetting(SETTINGS_SCHEMA.gameplayScrollLocksVolume)
    const isPaused = playState === 'paused' || playState === 'resumeGate'
    if (!shouldAllowGameplayScroll(locksVolume, isPaused, event.altKey)) {
      event.preventDefault()
      return
    }
    applyVolumeWheel(volumeController, event, 'playing', { isPaused, locksVolume }, performance.now())
  }

  // ---- 命令式引擎句柄：见文件头注释，为什么这些不是 $state。----
  let cancelled = false
  let clock: AudioClock | null = null
  /** 09b：这一局的「交一个点」记录器（建时钟时建）；离开游玩的三条路径（通关、退出、重开）各调一次 `submitOffsetPoint`。 */
  let offsetRecorder: RunOffsetRecorder | null = null
  function submitOffsetPoint(): void {
    // #87：电台自动接过手的一局不交点（`live && !everAuto`）：自动的判定偏移恒为 0，会把建议偏移拉向 0。#121：seek 过、回退过的同样不交。
    if (!radioRunStorableNow()) return
    offsetRecorder?.submit(scoreState?.hitEvents ?? [])
  }
  let pixiApp: PixiAppHandle | null = null
  /** 36c：背景 + 故事板 + 玩法根的场景装配，与 `pixiApp` 同生命周期（见 `onMount` 里的创建处）。 */
  let scene: GameplayScene | null = null
  /** 05c：kiai 星幕喷泉（画在 `scene.fountainRoot` 里，故事板与玩法之间）；与 `scene` 同生命周期，先于它销毁。 */
  let fountains: KiaiGameplayFountains | null = null
  /** 加载期（主循环还没开始）的渲染循环——背景在加载期就要画出来；主循环起跑时取消。 */
  let loadingRaf = 0
  /** 16b：Player 入场动画（只在收到 `startGate` 时存在）。`entryStartMs` 是放行那一刻（过渡屏同一个可注入时钟）。 */
  let entryLayers: PlayerEntryLayers | null = null
  /** 16e：放行前背景亮度的跟随器（官方 `BackgroundBrightnessReduction` 的 `FadeColour(Gray(0.8 或 1), 200)`）：过渡屏预览用户的压暗与模糊时目标是 1（撤掉压暗），否则 0.8。
   *  `loaderPreview` 变了就从当前值起改向；入场层建好之后每个加载帧把它的值写进入场层（`setPreReleaseBrightness`）。 */
  let loaderBrightness = initialBrightness()
  $effect(() => {
    loaderBrightness = retargetBrightness(loaderBrightness, loaderPreview ? 1 : BACKGROUND_DIM_BRIGHTNESS, loaderNow())
  })
  let entryStartMs: number | null = null
  /** HUD（DOM）的入场量：非 null 期间写到 `.hud` 的 `opacity` / `transform`；走完置回 null，不留层叠上下文之外的残余样式。 */
  let entryHud = $state<{ scale: number; alpha: number } | null>(null)
  // 36：右上角 mod 显示的图标（官方 `HUDOverlay.ModDisplay.Current = mods`，`HUDOverlay.cs:194`；回放读它自带的 mods）与右上元素组的绘制底边（HUD 单位；回放设置的齿轮贴着它，
  // `ReplaySettingsOverlay.cs:111`）。底边由 `ArgonHud` 量出来告诉这里；还没量到之前（HUD 未挂）为 null。
  const hudDisplayMods = $derived(displayModsOf(modRuleset, effectiveMods))
  let hudTopRightBottom = $state<number | null>(null)
  // 13hm：右下的「按住以暂停」按钮（官方 `HoldForMenuButton`）。控制器管按住进度与「触发」；触发等于官方 `HoldToQuit.Action` = `PerformExitWithConfirmation`（`Player.cs:488`），
  // 在本仓就是 `requestPause('key')`（状态机里已按有无暂停层、回放、失败演出、结算等待分了落点，见 `gameplayPlayState.ts` 头注释）。
  // `holdForMenuRef.wake()`：控制器被键盘驱动时叫醒组件的帧循环（组件空闲时不跑帧）。
  const holdForMenu = createHoldForMenu({
    activationDelayMs: () => getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay),
    alwaysRequireHold: () => getSetting(SETTINGS_SCHEMA.alwaysRequireHoldingForPause),
    onConfirm: () => requestPause('key'),
  })
  let holdForMenuRef = $state<{ wake(): void } | undefined>()
  let alwaysShowHoldForMenu = $state(getSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton))
  let holdForMenuDelayMs = $state(getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay))
  let hudBottomRightLift = $state(0)
  $effect(() =>
    subscribeSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton, (v) => {
      alwaysShowHoldForMenu = v
      holdForMenuRef?.wake() // 组件空闲时不跑帧；开关一变就叫醒它，让透明度立刻按新设置重算
    }),
  )
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.uiHoldActivationDelay, (v) => (holdForMenuDelayMs = v)))
  /**
   * 243：加载期的 HUD 预热副本（初值分数；非 null 期间模板里挂一份）。
   *
   * 起播第一帧挂真 HUD 时，「第一次」的成本全压在那一帧和下一帧上（远端冷启动 133–200 ms 的脚本帧：组件首次执行、首次排版；接着 216–267 ms 的 GPU 帧：
   * 第一次光栅 HUD 时现编 Skia 程序，排行榜一项占 6 个程序里的 4 个）。真 HUD 本身不能整块提前挂：血条的开局逐步充满、排行榜的动效、`Playfield.json` 的量取
   * 都以挂载为起点，对应官方 `LoadComplete`——Player 被推上屏幕栈时才发生，过渡屏期间不发生（`HealthDisplay.cs:53-73`）。所以提前的只是「第一次」：
   * 过渡屏期间按同一份初值分数挂一份副本，浏览器排版、光栅它一次（GPU 程序在这时编好，组件代码在这时首次执行），几帧之后卸掉。
   * 副本盖在过渡屏下面；透明度 0.001 而不是 0——透明度恰为 0 的层浏览器不光栅（`will-change: opacity` 也不改变这一点，远端实测），0.001 在 8 位输出里不可见
   * （255 × 0.001 ≈ 0.26，舍入为 0）；`inert`、对读屏隐藏，并去掉子树里的 `data-testid`（不与真 HUD 混淆）。
   */
  let hudPrewarmScore = $state<ModeRulesetScoreState | null>(null)
  const HUD_PREWARM_ALPHA = 0.001
  /** 副本挂上之后等这么多个渲染帧再卸（光栅与 GPU 程序编译在挂载后的头一两帧里，GPU 忙时帧会顺延）；页面不可见、帧不来时最多等这么久。 */
  const HUD_PREWARM_FRAMES = 3
  const HUD_PREWARM_TIMEOUT_MS = 1000
  /** 等 `frames` 个渲染帧，或 `timeoutMs` 到点（先到为准）。 */
  function afterRenderedFrames(frames: number, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let left = frames
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      const step = (): void => {
        if (done) return
        if (--left <= 0) finish()
        else requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
  }
  /** 243：预热副本的子树去掉 `data-testid`（挂载时一次，之后子树里新出现的也去掉）。 */
  function stripTestIds(node: HTMLElement): { destroy(): void } {
    const strip = (): void => node.querySelectorAll('[data-testid]').forEach((el) => el.removeAttribute('data-testid'))
    strip()
    const observer = new MutationObserver(strip)
    observer.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-testid'] })
    return { destroy: () => observer.disconnect() }
  }
  let ruleset: ModeRuleset | null = null
  let renderer: ModeRenderer | null = null
  let input: InputCaptureHandle | null = null
  /** 25b 号票：taiko/catch/mania 的真实判定输入通道——`registry.ts` 的 `attachModeSpecificInput`
   *  按模式分派（osu! 恒 `null`，只走上面的通用 `input`）。与 `input` 同生命周期：装配/重开/卸载
   *  时一起 attach/detach，暂停时一起 `releaseAll()`（见 `dispatch()`）。 */
  let modeInput: ModeSpecificInputHandle | null = null
  /** #159：触屏层——只在触屏设备（`deviceProfile.input === 'touch'`）的实况局里挂；桌面、回放、自动游玩不挂，输入与版式不变。
   *  mania 挂 `ManiaTouchOverlay`（下半屏每列一格）并让渲染器竖屏铺满屏宽；osu! 把触摸指针交给 `InputCapture` 的触点映射。 */
  const touchLayerOn = $derived(touchLayerOnFor($deviceProfile.input, isWatching))
  const maniaTouchOn = $derived(touchLayerOn && playMode === 'mania')
  /** #159：taiko 的触屏鼓区由渲染器自己挂（`TaikoPlayfieldRenderer.attachInput`），这里只用来把「按住以暂停」挪离底部鼓区。 */
  const taikoTouchOn = $derived(touchLayerOn && playMode === 'taiko')
  /** #192：触屏上的显式暂停钮（`GameplayTouchPause.svelte`）：触屏设备上，实况局与观看局（自动游玩、回放）、官方模式与街机模式都挂；只在正在玩 / 正在放（观看局停住时也在）时出现。 */
  const touchPausePhase = $derived.by((): 'live' | 'watching' | 'watchPaused' | null => {
    if ($deviceProfile.input !== 'touch') return null
    if (isWatching) return playState === 'playing' ? 'watching' : playState === 'replayPaused' ? 'watchPaused' : null
    return playState === 'playing' ? 'live' : null
  })
  let maniaTouchColumns = $state(0)
  let maniaTouchRef: ManiaTouchOverlay | undefined = $state()
  /** 25b 号票：按键计数器（`KeyCounterStore`）——所有输入通道在识别出一次判定动作时喂它一次。
   *  32b 修复轮 2 已把 `KeyCounter.svelte` 挂进下面 `.hud`（官方 HUD 内的一部分，不是工具栏），
   *  订阅这个 store 渲染实时数字；这里只负责"输入源喂它"这半件事。一局重开清零，不跨局累计。 */
  const keyCounterStore = new KeyCounterStore()
  let resizeObserver: ResizeObserver | null = null
  let rafHandle = 0
  let failLowpass: BiquadFilterNode | null = null
  let failHighpass: BiquadFilterNode | null = null
  let maxLowpassHz = 22049 // 兜底值（官方 AudioFilter.MAX_LOWPASS_CUTOFF），起播前会按真实采样率重算。103：这是**模型**的起点（扫频曲线、`failIndicatorStateAt`），不是参数的静息值
  // 103：失败演出两个滤波器的静息值与扫频夹值（`failFilterRest.ts`）。不生效时低通停在 sampleRate / 2、高通停在 0（严格恒等）；扫频写进低通参数的值夹到 0.45 × sampleRate。
  // 装配前的兜底按 44.1 kHz 给，起播前按真实采样率重算。
  let restLowpassHz = 22050
  let restHighpassHz = 0
  let lowpassSweepCapHz = 19845
  let lastCursorX = 0
  let lastCursorY = 0
  // 17e：当前渲染器的玩法区是不是用户光标的提供者（官方 `Playfield.Cursor != null`，`DrawableRuleset.cs:390`；osu! 有游玩光标，catch 的光标是空的，taiko、mania 没有）。
  // 系统指针全站隐藏（`app.css`），悬停处由谁画光标交给应用级光标层（`src/shell/cursorDisplay.ts`、`MenuCursor.svelte`）：下面 `$effect` 把舞台登记成提供者，
  // 回放与自动游玩时不提供（`DrawableRuleset.cs:390` 的 `!HasReplayLoaded`），暂停、恢复、失败等叠层盖住舞台时悬停的不是舞台、自然不算。
  let stageProvidesCursor = false
  // 17c：最近一次指针输入来自触屏（`GlobalCursorDisplay.cs:65`）。每帧读一次，不需要响应式。
  let lastInputTouch = false
  // 146：暂停前最后一帧游玩光标的可见性与位置（官方 `GameplayCursor.LastFrameState` 与光标中心，`OsuResumeOverlay.cs:69`）。帧循环在 `playing` 的每一帧写 `lastFrameCursorVisible`，
  // 暂停那一刻（playing → paused）定格成 `pausedCursorVisible` / `pausedCursorInStage`：恢复时暂停层盖着，`hovered` 必为假，不能到那时再现算。
  let lastFrameCursorVisible = false
  let pausedCursorVisible = false
  let pausedCursorInStage = false
  let lastPauseTrackTimeMs = -Infinity
  let failAnimationTimeoutHandle = 0
  /** 21b-1：实况失败音效的句柄。重试、退出、卸载时停；失败层弹出之后音效照常放完（官方 `failAnimationContainer.Stop()` 只在 `OnExiting`，`Player.cs:1199`）。 */
  let liveFailSoundHandle: ReturnType<typeof samplePlayer.playFailSound> | null = null
  // 21b-1 测试专用计数（`__owLiveFailProbe` 读）：实况失败音效的起播调用次数、停掉的次数，以及起播调用与失败演出开始的时刻（毫秒）。
  let liveFailSoundStarts = 0
  let liveFailSoundStops = 0
  let liveFailSoundCalledAtMs: number | null = null
  let liveFailSequenceStartedAtMs: number | null = null
  // 21e：实况失败演出的画面。`failVisualStartMs` 与 `liveFailSequenceStartedAtMs` 是同一刻（`startFailSequence` 里取 `performance.now()`），
  // 不再用 `$state`：`loop()` 每帧读写它。`failVisualTerminal` 是「演出中按返回键」之后的终态标记（`finishFailAnimation` 置位）。
  let failVisualStartMs: number | null = null
  let failVisualTerminal = false
  /** 37b：红闪开关（官方 `OsuSetting.FadePlayfieldWhenHealthLow`，`FailAnimationContainer.cs:135-136` 在 `Start()` 里读一次）：失败演出开始时取值，演出中不随设置变。 */
  let failRedFlashEnabled = true
  // 21e 1b-A2：失败那一刻的游戏时间（`playfieldTimeMs`，即失败那一帧传给 `renderer.render` 的值；实况里与 `trackTimeMs` 相同）。物件掉落与物件层淡出（`ModeRenderer.setFailDrop`）的起点；
  // `finishFailAnimation`（返回键终态）要用同一个起点再传一次，所以存下来。实况失败才有（`fail` 只在 `!isWatching` 时派发）；随这一局的 Gameplay 一起销毁（重开经过过渡屏、每次新建，16d）。
  let failDropStartTrackMs: number | null = null
  /** 21e：`.hud` 与红闪在失败演出期间的取值（非 null 期间有效）。`.hud` 的失败那一层与入场那一层合成一个 `transform`（见模板）。 */
  let failVisualHud = $state<{ scale: number; rotationDeg: number; colour: number } | null>(null)
  let failVisualRedFlashAlpha = $state(0)
  // 21e：`.hud` 的 transform 由失败那一层与入场那一层组成（失败在左、入场在右：`scale(s) rotate(θ) scale(入场)`），两层都没有时不写；
  // filter 是颜色乘子（`brightness`），不在演时不写。入场层不受影响：它的 `scale` 仍在右边、仍按入场时间走。
  const hudStyle = $derived.by(() => {
    const parts: string[] = []
    if (failVisualHud) parts.push(`scale(${failVisualHud.scale})`, `rotate(${failVisualHud.rotationDeg}deg)`)
    if (entryHud) parts.push(`scale(${entryHud.scale})`)
    return {
      transform: parts.length > 0 ? parts.join(' ') : undefined,
      filter: failVisualHud ? `brightness(${failVisualHud.colour})` : undefined,
    }
  })
  /** 21b-1：失败演出开始前的音量。演出中按返回键时音量直接落到终点要用它（`startFailAudioSequence` 的 `base`，见 `finishFailAudioNow`）。 */
  let liveFailPreVolume = 1
  // 27-2：回放失败指示器的状态。`replayFailTrack` 是 `stepReplayFailSequence` 跨帧保留的那部分；`replayFailView` 是
  // 每帧按游戏时钟算出的视觉（`failIndicatorStateAt`），非 null 且 `visible` 才显示。
  let replayFailTrack: ReplayFailTrack = NO_REPLAY_FAIL_TRACK
  let replayFailSoundHandle: ReturnType<typeof samplePlayer.playFailSound> | null = null
  // 27-2 测试钩子用：真正调用 `playFailSound()` 的次数。与 `soundInitiated`（排程状态，只记排程决定）不同，这一份记的是执行。
  let replayFailSoundStarts = 0
  let replayFailView = $state<FailIndicatorState | null>(null)
  /** 时钟代数：每次 `play` / `resume` / `seek` 递增。`AudioClock` 在这些操作上作废扫频斜坡，回放失败扫频据此在下一帧重排（27-2）。 */
  let clockGeneration = 0
  // 21c 号票：`resultsPending` 期间排队等结算的真实时间计时器——对应官方 `progressToResults`
  // 挂在 `Player` 自己 `Scheduler` 上的 `resultsDisplayDelegate`（`Player.cs:870-900`），不挂在
  // `GameplayClockContainer` 上，因此用 `window.setTimeout`（真实时间）而不是谱面时间。
  let resultsDelayTimeoutHandle = 0
  let stagePointerMoveHandler: ((e: PointerEvent) => void) | null = null
  // 25 号票：真人游玩时这三个非空——`recordingPatch` 补丁在 `ruleset.applyInput` 本身上（见
  // `patch.ts` 头注释，对四个模式的任意输入管线都透明生效，不需要 Gameplay.svelte 认识
  // taiko/catch 各自的输入自挂）。`replayPlayer`/`playbackPatch` 在重看/autoplay 时非空，
  // 两组互斥（`isWatching` 已经在上面按 prop 分好岔）。
  let recorder: ReturnType<typeof createReplayRecorder> | null = null
  let recordingPatch: RulesetInputPatch | null = null
  let replayPlayer: ReplayPlayer | null = null
  let playbackPatch: RulesetInputPatch | null = null
  let finishedReplay: Replay | undefined = undefined
  /** 21b-2：这一局已经保存下来的失败成绩（保存成功之后才有）：写进库的那份回放与游玩时刻。每一局清空（`armRulesetForRun`）。「观看回放」就是去看它。 */
  let savedFailure: { readonly replay: Replay; readonly playedAt: number } | null = null
  /** 21b-2：已经把「观看保存下来的失败成绩」交给 `App.svelte`、还在等它答复（或已经切走）：同一个动作不再触发第二次（淡出的 200 ms 里窗口监听还在）。 */
  let watchSavedPending = false

  // ---- 36b 号票：故事板音效与尾声延迟——见文件底部"36b 号票接线"一节。----
  /** 命令式句柄,与 `clock`/`ruleset` 同生命周期（装配于 onMount,卸载时 dispose）。 */
  let storyboardSamplePlayer: StoryboardSamplePlayer | null = null
  /** 采样触发游标——见 `gameplayStoryboardAudio.ts` 头注释：seek 必须走
   *  `resetStoryboardAudioCursor()`（落点上的采样不补放），起播与重开必须走 `startStoryboardAudioCursor()`（起播时刻的采样要响，16c），
   *  而不是让 `advanceStoryboardAudioCursor()` 自己处理时间跳变。 */
  const storyboardAudioCursor = createStoryboardAudioCursor(0)
  /** 37c：玩家点了尾声跳过按钮（点击与键盘同一个出口，`SkipOverlay` 的 `onSkip`）。官方 `skipOutroOverlay.RequestSkip = () => progressToResults(false)`
   *  （`Player.cs:516`）：下一帧 `decideOutro` 放行并不带结算延迟。不点则按 `latestEventTime` 等尾声放完。 */
  let skipOutroRequested = false
  /** 37c：尾声跳过按钮实例（官方 `skipOutroOverlay`，`Player.cs:514`）。官方创建时 `Alpha = 0`、通关且故事板还在放时才 `Show()`；本仓等到那一刻才挂，
   *  效果相同（`Show()` 之前它的子树不更新，自动隐藏的 1000 ms 从 `Show()` 起算 = 组件创建时起算）。`displayTime` 取本局起播值，见 `skipOutro.ts`。 */
  interface OutroRun {
    readonly epoch: number
    readonly startTimeMs: number
    readonly displayTimeMs: number
  }
  let outroRun = $state<OutroRun | null>(null)
  let outroRunEpoch = 0
  let outroOverlayRef = $state<ReturnType<typeof SkipOverlay> | undefined>()
  /** 按 `decideOutro` 的 `overlay` 挂 / 摘尾声按钮（每帧调；没有变化时什么都不做）。 */
  function syncOutroOverlay(wanted: boolean): void {
    if (!wanted) {
      if (outroRun) outroRun = null
      return
    }
    if (outroRun || !skipRun) return
    outroRun = { epoch: ++outroRunEpoch, ...outroSkipOverlayParams(storyboard?.latestEventTime ?? null, skipRun.runStartTimeMs) }
  }

  // ---- 16c S4b：跳过前奏（官方 `SkipOverlay` + `Player.PerformIntroSkip`）----
  /** 本局的前奏跳过按钮实例参数。`clock.play` 之后才有（`displayTime` 要取起播值），重开时先清空、`clock.play` 之后换一个新的 `epoch`——
   *  官方 `Restart()` 整块重建 `Player`，按钮随旧实例一起销毁（`Player.cs:769-784`）。 */
  interface SkipRun {
    readonly epoch: number
    /** 官方 `DrawableRuleset.GameplayStartTime`：按钮构造参数 `startTime`，也是落点 `gst − 1000` 的来源。 */
    readonly gameplayStartTimeMs: number
    /** 本局 `clock.play` 的起播值（官方 `MasterGameplayClockContainer.StartTime`、按钮的 `displayTime`），两段跳判据 `StartTime < −10000` 读它。 */
    readonly runStartTimeMs: number
  }
  let skipRun = $state<SkipRun | null>(null)
  let skipRunEpoch = 0

  // #198「对齐 stable」：开关与皮肤的派生值（同步），以及这一层皮肤里 stable 元素的素材（异步装好之前是 null，这段时间画原生样子）。
  // 换皮肤、改开关都会重新装；旧的一次装完晚到时丢掉（`stableKitGeneration`）。
  let stableActive = $state(false)
  let stableKit = $state<StablePlayKit | null>(null)
  let stableKitGeneration = 0
  $effect(() =>
    stableLegacyActive.subscribe((active) => {
      stableActive = active
      const generation = ++stableKitGeneration
      const layer = active ? activeStableLegacyLayer() : null
      if (layer === null) {
        stableKit = null
        return
      }
      void loadStablePlayKit(layer).then((kit) => {
        if (generation === stableKitGeneration) stableKit = kit
      })
    }),
  )
  /** #198：本局的开场倒数节拍表——stable 开着、本模式有倒数（osu、catch）、谱面的 `Countdown` 不是 none 且放得下时才有（`stableCountdown.ts`）。 */
  /**
   * #198 stable：section-pass / fail 显示期间原生休息段中间三样（剩余秒数、剩余时间条、信息块）让位（淡出，图消失后淡回，`stableSectionInfoAlpha`）。
   * 只在 section 图真的会画出来时：stable 素材已装好、不是 mania（同 `StableSectionResult` 的挂载条件），且皮肤有此刻该画的那一张（按血量选 pass / fail）。其余时候 1。
   */
  const stableBreakPeriods = $derived(breakPeriodsOf(playedBeatmap.breaks))
  function stableBreakCentreAlpha(health: number): number {
    if (!stableKit || playMode === 'mania') return 1
    const image = stableSectionPassing(health) ? stableKit.section.pass : stableKit.section.fail
    return image ? stableSectionInfoAlpha(stableBreakPeriods, trackTimeMs) : 1
  }

  const stableCountdown = $derived.by(() => {
    if (!stableActive || !stableCountdownAllowedFor(playMode)) return null
    const timings = stableCountdownTimings({
      countdown: playedBeatmap.general.countdown,
      countdownOffset: playedBeatmap.general.countdownOffset,
      firstObjectTimeMs: playedBeatmap.hitObjects[0]?.time ?? null,
      timingPointAt: (ms) => playedBeatmap.controlPoints.timingPointAt(ms),
    })
    return timings?.useCountdown ? timings : null
  })
  /** #198：倒数与 section 的皮肤音效（游玩音效，走 `SamplePlayer`，见 `playSkinCue` 的注释）。 */
  function playStableCue(url: string): void {
    samplePlayer.playSkinCue(url)
  }
  let skipOverlayRef = $state<ReturnType<typeof SkipOverlay> | undefined>()
  /** 与 `SongSelect.svelte` 的 `heldKeys` 同一套语义：当前按住的非修饰键（修饰键从事件上取），失焦清空。精确修饰键匹配要它。 */
  const heldKeys = new Set<PhysicalKey>()
  /** 命中跳过绑定的侧键：它们的 `pointerup` / `auxclick` 也要 `preventDefault`，否则浏览器照样前进 / 后退导航。 */
  const suppressedMouseButtons = new Set<number>()

  // ---- 27-3：观看控制面——见文件底部"27 号票接线"一节。----
  /** 用户倍速（官方 `MasterGameplayClockContainer.UserPlaybackRate`，`:36-41`）：每次进入观看从 1 起。经 `AudioClock.setUserRate` 乘进音轨速率，
   *  不进判定口径（`ruleset.getGameplayRate()` 只含 mod，`GameplayClockExtensions.cs:10-23`）。 */
  let userRate = $state(1)
  const fastForward = createFastForward()
  /** 逐帧步进的时刻表：`armRulesetForRun` 按官方录制节奏合成（27-3 第一阶段审查裁定 4）。不观看时为空。 */
  let stepFrameTimes: number[] = []
  /** 两个持久化开关（官方 `OsuSetting.ReplaySettingsOverlay` / `ReplayPlaybackControlsExpanded`）：进屏读一次，之后跟着设置走。 */
  let replayOverlayVisible = $state(getSetting(SETTINGS_SCHEMA.replaySettingsOverlay))
  let playbackControlsExpanded = $state(getSetting(SETTINGS_SCHEMA.replayPlaybackControlsExpanded))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.replaySettingsOverlay, (v) => (replayOverlayVisible = v)))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.replayPlaybackControlsExpanded, (v) => (playbackControlsExpanded = v)))
  // 47u：回放浮层在装配期（`playState === 'loading'`，过渡屏盖在游玩屏上面、放行之前）不出现。官方的回放浮层属于 `ReplayPlayer`：`PlayerLoader` 是当前屏时它不在屏上，
  // 放行（`PlayerLoader.OnSuspending` 之后 push `ReplayPlayer`）才进场，`ReplayOverlay.content` 此时 `FadeIn(200, OutQuint)`（`ReplayOverlay.cs:54-60`）。
  // 所以放行那一刻起才显示：浮层的显隐过渡（200 ms OutQuint）就是这次淡入；横幅（`ScrollingMessage`，挂载时才开始滚动与淡入）也等到这时才挂。
  // 47s：CN 局里整个浮层收起（`ModCinema.cs:49` 的 `ReplayOverlay.Hide()`，随局开始施加，所以从来不出现），不动 `replaySettingsOverlay` 设置。
  const watchOverlayShown = $derived(replayOverlayVisible && playState !== 'loading' && !cinemaOn)
  const watchBannerTitle = $derived(bannerBeatmapTitle(beatmap.metadata, preferOriginalMetadata()))
  const mountedAtMs = Date.now()
  const watchBannerDate = $derived(formatAbsoluteDateTime(playedAtMs ?? mountedAtMs, prefer24HourTime()))
  /** 进度条的进度：官方 `SongProgress.UpdateProgress`（`SongProgress.cs:99-129`），前奏段给 0（`ArgonSongProgress.cs:135-138`）。
   *  读 playfield 时刻（官方读 `FrameStableClock`，`SongProgress.cs:41-46`、`:106`）。
   *  前奏段的起点是本局 `clock.play` 的起播值，跳过按钮也存着它（`skipRun.runStartTimeMs`）。 */
  const watchProgressValue = $derived.by(() => {
    const p = progressFraction(playfieldTimeMs, skipRun?.runStartTimeMs ?? 0, menuPlayableBounds.startMs, menuPlayableBounds.endMs)
    return p.isIntro ? 0 : Math.min(Math.max(p.fraction, 0), 1)
  })
  /** 27-3d：进度条的音轨层（`SongProgressBar.cs:19-24`，读 `GameplayClock`）。追帧时比 playfield 层长，追上后两层合拢。 */
  const watchAudioProgressValue = $derived(audioProgressFraction(trackTimeMs, menuPlayableBounds.startMs, menuPlayableBounds.endMs))
  /** 27-3 测试专用（`__owWatchProbe` 读）：观看控制面最近执行过的命令与执行时刻（`performance.now()`），上限同打击音日志。 */
  const watchCommandLog: { command: string; atMs: number; trackTimeMs: number }[] = []
  /** 27-3d 测试专用（`__owWatchProbe` 读）：追帧中的帧（这一帧开始时落后超过 200 ms，或这一帧没追完）各用了多少主线程时间、走了几步、
   *  开始时落后多少、在什么时候（`performance.now()`）。上限同打击音日志。 */
  const catchUpLog: { elapsedMs: number; steps: number; behindMs: number; atMs: number }[] = []

  // ---- 24b 号票：MU/AP/AL/SG 状态——见文件底部"24b 号票接线"一节。----
  /** 非 null 表示这一局带 MU；只在真人游玩（非 `isWatching`）时生效，见接线一节"为什么重看不重复
   *  静音"。默认设置（没有可调面板，同 WU/WD/AC 先例）。 */
  let mutedSettings: MutedSettings | null = null
  let metronomeState: MetronomeState | null = null
  let lastMutedVolumes: MutedVolumes = { trackVolume: 1, metronomeVolume: 0 }
  let lastMutedComboApplied = -1
  /** 非 null 表示这一局带 AP（仅 osu!）。`frames` 来自既有的 `generateAutoplayFrames`——见
   *  `autopilotCursor.ts` 头注释"不要另写一个生成器"（票面红线）。 */
  let autopilotState: AutopilotCursorState | null = null
  let autopilotFrames: readonly AutopilotFrame[] = []
  /** AP 光标最近一次被驱动到的谱面坐标（512x384 gamefield 空间）——真人点击时用这个坐标代替
   *  真实鼠标位置，见 `attachInputsForCurrentRun` 里的覆盖逻辑。 */
  let autopilotCursorPos: { x: number; y: number } | null = null
  /** 22g：非 null 表示这一局带 RX（仅 osu!，仅实况）：点击由它出，玩家只管光标。`relaxCursor` 是玩家光标最近的谱面坐标。 */
  let relaxState: OsuRelax | null = null
  let relaxCursor: { x: number; y: number } | null = null
  /** 非 null 表示这一局带 AL 或 SG（仅 osu!）。 */
  let inputBlockingGate: InputBlockingGate | null = null
  let lastTrackTimeMsForGate = -Infinity
  /** 2026-09-14 leader 收尾（reverify-24b 证伪）：这里**不**再对被拦下的 `'down'` 记「欠一次 up」。
   *  官方 `InputBlockingMod.cs:113-116` 的 `InputInterceptor.OnReleased` 是空方法体——**官方不拦释放**；
   *  而 `InputCapture.ts:289` 只在所有点击动作都松开时发一次不带 `actionId` 的 `'up'`，用计数近似配对时，
   *  重叠按键下被吞掉的会是**合法 down 的那次 up**，`OsuRuleset.ts:844` → `CursorTrack.recordUp` 的
   *  `downIntervals` 区间就永不闭合，整局剩下的滑条都被当成一直按住（复核方云端变异 m4 证明当时 5 条
   *  用例全绿、零断言守着）。⇒ 按官方放行所有 `'up'`。孤儿 up 的处置若日后要改，先回参照树找出官方
   *  对应行为，不要凭「回放忠实」推断。 */

  // ---- 23b 号票：局内速率贯通——见文件底部"23b 号票接线"一节的完整论证。 ----
  /** 三簇速率 mod 互斥（`EXPANDED_RATE_EXCLUSION_GROUP`），这一局到底该按哪条规则驱动速率。
   *  `windRamp`/`adaptive` 两档在 `armRulesetForRun()` 里根据 `effectiveMods` 判定一次，
   *  局内不再改变（重开会重新判一次）。 */
  let rateMode: RateMode = { kind: 'constant', rate: 1 }
  /** 23b 号票：非 null 表示这一局带 AC（Accuracy Challenge）——`armRulesetForRun()` 里按
   *  `effectiveMods` 判定一次。没有可调面板（同 WU/WD/AS 先例），恒用官方默认值
   *  （`minimumAccuracy=0.9`、`mode='maximumAchievable'`）。 */
  let accuracyChallengeSettings: AccuracyChallengeSettings | null = null
  /** 27-2/AC：每次判定提交之后（两个 applyResult 都跑完，同一次 advance 内、下一次提交之前）求值 AC 的谓词，命中则经 HP 闩锁失败。
   *  谓词与 `accuracyChallenge.ts` 的 `shouldTriggerAccuracyChallengeFailure` 不变，只是求值时机从每帧末尾改为每次提交之后：
   *  官方 AC 由 `scoreProcessor.Accuracy` 的 `BindValueChanged` 驱动（ModAccuracyChallenge.cs:82-88），分数每变一次就求值一次。
   *  这样失败闩锁落在使准确率跌破门槛的那次判定上，回退到它之前才撤销。 */
  /** 按产生回调的那个 ruleset 实例捕获，而不是读 `let ruleset` 绑定：回调只作用于产生它的那一局（27-2 第一阶段 c）。 */
  function acCommitCallbackFor(rs: ModeRuleset): (processedTimeMs: number) => void {
    return (processedTimeMs) => checkAccuracyChallengeAfterJudgement(rs, processedTimeMs)
  }

  /** AC 失败设置 hasFailed，与官方经 HP 闩锁一致（parity 修正，不是回归；裁定 2026-10-23）。 */
  function checkAccuracyChallengeAfterJudgement(rs: ModeRuleset | null, processedTimeMs: number): void {
    if (rs === null || accuracyChallengeSettings === null) return
    const state = rs.getScoreState()
    if (shouldTriggerAccuracyChallengeFailure(pickAccuracyForMode(accuracyChallengeSettings.mode, state), accuracyChallengeSettings.minimumAccuracy)) {
      rs.triggerAccuracyFailure(processedTimeMs)
    }
  }
  /** 上一次真正调用过 `clock.setRate()` 的值——避免每帧都重锚播放节点（`AudioClock.setRate()`
   *  头注释："不重建 source，只重设 playbackRate 并重新钉锚点"，值不变时重锚是无意义的开销）。 */
  let lastAppliedClockRate = 1
  /** 26 号票：`requestSeek()` 请求"这次渲染完了再解除静音"——不能在 `requestSeek()` 自己的
   *  `finally` 里直接 `setSuppressed(false)`：那一刻还没跑过下一次 `renderer.render()`/
   *  `pixiApp.render()`，如果未来（27/28 号票接线）打击音是在渲染阶段边扫描"这一帧刚变成已判定
   *  的物件"边触发（而不是在 `applyResult` 当下同步触发），静音窗口提前关闭就会让 seek 产生的
   *  那批物件在下一帧渲染时照样成串出声——这正是验收条第 3 条要防的"打击音风暴"。真正的解除点
   *  挪到 `loop()` 里 `pixiApp.render()` 之后。 */
  let pendingSeekSuppressionRelease = false

  /** 25b 号票正文第 7 条："暂停时必须先松手再关闸"：`replay/patch.ts` 的 `shouldAccept` 闸门
   *  读的是这个组件的 `playState` 闭包变量，`playState === 'playing'` 才放行——如果先把
   *  `playState` 改成别的值再去补发松开，松开本身也会被同一道闸门拦下，暂停时手里按着的动作
   *  就会卡成"永远按住"（catch 一直滑、mania 长条判成一直在按）。选择在**闸门关上之前**
   *  （`playState` 还没被赋新值那一刻）补发松开，而不是让闸门本身对松开类动作放行——理由是
   *  后者需要 `patch.ts` 认识"这个动作是不是一次松开"，那是判定核心的形状（`{pressed:false}`/
   *  `{action:'release'}`/`{kind:'up'}` 四个模式各不相同），`patch.ts` 故意保持对具体模式无知
   *  （见该文件头注释），不应该为了这一件事破例。 */
  function releaseAllHeldInputs(): void {
    input?.releaseAll()
    modeInput?.releaseAll()
    maniaTouchRef?.releaseAll() // #159
  }

  /** 唯一的状态转移入口：算出下一个状态 + 该执行的副作用，再逐个执行副作用。 */
  function dispatch(event: GameplayPlayEvent): void {
    // 70：官方 `PauseCooldownActive` 读本地游玩状态（`Player.cs:1046-1047`），只在 `playing` 时冷却；间奏、开场之前、计分完成这些 break 里立刻可以再暂停。
    const cooldownActive =
      event.type === 'requestPause' && isPauseCooldownActive({ localPlayingState, trackTimeMs, lastPauseTrackTimeMs, cooldownMs: PAUSE_COOLDOWN_MS })
    const prevState = playState
    // 22e-2b：失败即重开（官方 `Player.cs:989`）。选中的 mod 按 `failMods.ts` 的 `restartOnFail` 算；回放时用回放自己的 mod（回放不派发 fail，见 `loop()`）。
    const result = transitionPlayState({
      state: playState,
      event,
      usesResumeGate,
      pauseCooldownActive: cooldownActive,
      watching: isWatching,
      restartOnFail: restartOnFail(effectiveMods, modRuleset, effectiveModSettings),
      // 48a：尾声按钮在场 = 已通关、在等故事板尾声（按钮由帧循环按 `decideOutro` 的 `overlay` 挂摘，`syncOutroOverlay`）。
      awaitingOutro: outroRun !== null,
    })
    // 见本函数上方 `releaseAllHeldInputs` 的注释：必须在 `playState` 被赋新值**之前**补发松开。
    // 这里用"是否真的离开了 playing"而不是只判 `requestPause`：`fail`/`complete` 同样会让
    // `shouldAccept` 立即翻假，虽然这两条路径没有"恢复"概念、held 状态是否清零并不影响后续
    // 判定，但补发一次是无害的超集,不需要为每个事件类型单独判一次。
    if (prevState === 'playing' && result.state !== 'playing') releaseAllHeldInputs()
    playState = result.state
    // #87：暂停菜单点了「电台自动：开」：回到游玩的这一刻切过去；没回到游玩（退出、重开）就作废。
    if (radioAutoOnResume && playState !== 'paused' && playState !== 'resumeGate') {
      radioAutoOnResume = false
      if (playState === 'playing') radioArbiter?.engage(playfieldTimeMs)
    }
    if (event.type === 'requestPause' && prevState === 'playing' && result.state === 'paused') {
      lastPauseTrackTimeMs = trackTimeMs
      pausedCursorVisible = lastFrameCursorVisible
      pausedCursorInStage = pointerInStage()
    }
    for (const effect of result.effects) applyEffect(effect)
  }

  function applyEffect(effect: PlayStateEffect): void {
    switch (effect) {
      case 'pauseClock':
        clock?.pause()
        clockIsPlaying = false
        // 28b-fix 号：暂停后 `loop()` 的 `advance()` 分支不再跑（`playState!=='playing'&&!=='failing'`
        // 直接跳过整段），`kind:'loop'` 事件从此不会再 emit——不主动停,滑条/转盘循环音会一直响到
        // 恢复游玩甚至卡到退出（票面第 1 条"暂停时循环音必须停"）。
        samplePlayer.stopAllLoops()
        break
      case 'resumeClock':
        // 23b 号票：不能再用恒定的 `clockRateForMods(effectiveMods)`——Wind Up/Down/Adaptive
        // Speed 下暂停那一刻的真实速率与谱面时间有关，`ruleset.getGameplayRate()` 才是权威来源
        // （暂停期间 rAF 循环不推进，它读到的仍是暂停前最后一帧同步过的值）。
        clock?.resume(ruleset ? ruleset.getGameplayRate() : clockRateForMods(effectiveMods, effectiveModSettings))
        lastAppliedClockRate = ruleset ? ruleset.getGameplayRate() : lastAppliedClockRate
        clockIsPlaying = true
        // 27-2：`resume` 作废扫频斜坡（`AudioClock.play`），回放失败扫频在下一帧按此刻的游戏时间重排。
        clockGeneration += 1
        break
      case 'showResumeGate':
        resumeCursorPos = { x: lastCursorX, y: lastCursorY }
        resumeGatePointer = lastClientPointer
        break
      case 'startFailSequence': {
        liveFailSequenceStartedAtMs = performance.now()
        // 21e：画面的起点与音频的起点是同一刻（同一个 `performance.now()`）；内容层的黑块与遮罩在这里加上（官方 `Start()` 的 `:138-145`）。
        failVisualStartMs = liveFailSequenceStartedAtMs
        failVisualTerminal = false
        failRedFlashEnabled = getSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow)
        scene?.beginFail()
        // 21e 1b-A2：物件掉落与物件层淡出的起点是失败那一刻的游戏时间。`fail` 在 `loop()` 里 `renderer.render(ruleset, playfieldTimeMs)` 之后派发，
        // 此刻 `playfieldTimeMs` 就是失败那一帧传给渲染器的值（渲染器此刻在场的物件 = 失败那一刻在场的物件）。实况才派发 `fail`，
        // 实况没有追帧，它与 `trackTimeMs` 相同（27-3d）。
        failDropStartTrackMs = playfieldTimeMs
        renderer?.setFailDrop?.({ failStartTrackMs: playfieldTimeMs, terminal: false })
        // 28b-fix 号：失败瞬间立即停掉所有循环音（票面第 1 条"失败时循环音必须停"）——不等
        // 2.5 秒失败演出结束,官方同样是 `hasFailed` 闩锁的同一帧就没有继续判定,没有理由让上一刻
        // 还在响的滑条/转盘循环音带进结算前的演出画面。
        // 28c-B 号更正：单用 `stopAllLoops()` 只是清空瞬时快照,不带"之后不许再起播"的记忆——
        // `playState==='failing'` 期间 `loop()` 仍然继续跑 `replayPlayer.advanceTo()`
        // （观看模式：回放/autoplay 帧不受"真人输入被 `playState!=='playing'` 挡住"这条防线
        // 保护),如果回放光标此刻仍贴着滑条球,下一帧会把刚停掉的循环音重新拉起。改用
        // `setLoopsSuppressed(true)`——`armRulesetForRun()`/`resetAttempt()` 会在下一次尝试
        // 开始时解除。见 `SamplePlayer.#loopsSuppressed` 字段头注释。
        samplePlayer.setLoopsSuppressed(true)
        if (clock && failLowpass && failHighpass) {
          liveFailPreVolume = clock.volume
          startFailAudioSequence(
            clock,
            { lowpassFrequency: failLowpass.frequency, highpassFrequency: failHighpass.frequency },
            audioManager.context.currentTime,
            maxLowpassHz,
            { lowpassCapHz: lowpassSweepCapHz },
          )
        }
        failAnimationTimeoutHandle = window.setTimeout(() => {
          if (!cancelled) dispatch({ type: 'failAnimationComplete' })
        }, FAIL_ANIMATION_DURATION_MS)
        break
      }
      case 'suppressLoops':
        // 22e-2b：失败即重开（官方 `Player.cs:991` 不跑演出）：只停循环音、拒绝重新起播（同 `startFailSequence` 里的 `setLoopsSuppressed(true)`），
        // 直到 `requestRestart()` 经 `armRulesetForRun()` 的 `resetAttempt()` 解除。
        samplePlayer.setLoopsSuppressed(true)
        break
      case 'restartRun':
        // 16d：暂停与失败菜单的「重试」（官方 `Player.Restart()`）：普通重开，交给 App 经过渡屏新建一局。
        handOffRestart(false)
        break
      case 'quickRestartRun':
        // 16d：按住 `quickRetry`、失败即重开（官方 `Player.cs:1003-1004` 的 `Restart(true)`）：快速重开。
        handOffRestart(true)
        break
      case 'playFailSound':
        // 21b-1：失败样本与演出同时开始（`FailAnimationContainer.cs:80`、`:127`）。先停掉上一次的（同一播放器只留一路）。
        stopLiveFailSound()
        liveFailSoundStarts += 1
        liveFailSoundCalledAtMs = performance.now()
        liveFailSoundHandle = samplePlayer.playFailSound()
        break
      case 'finishFailAnimation':
        // 21b-1：演出中按返回键（官方 `FinishTransforms(true)`，`Player.cs:650-653`）：定时器作废，音频直接落到终点。
        clearTimeout(failAnimationTimeoutHandle)
        finishFailAudioNow()
        // 21e：画面同样直接落到终态（内容层、`.hud`、红闪），当场写一遍，不等下一帧。背景不在这棵子树里，它照走 60 ms（`applyFailVisual`）。
        failVisualTerminal = true
        if (failVisualStartMs !== null) applyFailVisual(performance.now() - failVisualStartMs, true)
        // 21e 1b-A2：物件同样落到终点（进度 1、物件层 alpha 0），起点还是失败那一刻（官方 `FinishTransforms(true)`）。
        if (failDropStartTrackMs !== null) renderer?.setFailDrop?.({ failStartTrackMs: failDropStartTrackMs, terminal: true })
        break
      case 'scheduleResults':
        // 21c 号票：镜像官方 `progressToResults(true)`（`Player.cs:849/868`）——
        // `RESULTS_DISPLAY_DELAY_MS` 到点才真正结算，期间时钟/HUD 照常推进（见 `loop()` 里
        // `resultsPending` 也在 advance 分支这条注释）。
        clearTimeout(resultsDelayTimeoutHandle)
        resultsDelayTimeoutHandle = window.setTimeout(() => {
          if (!cancelled) dispatch({ type: 'resultsDelayElapsed' })
        }, RESULTS_DISPLAY_DELAY_MS)
        break
      case 'cancelScheduledResults':
        // `Player.cs:820-821`：`!ScoreProcessor.HasCompleted` 取消已排队的 `resultsDisplayDelegate`。
        clearTimeout(resultsDelayTimeoutHandle)
        break
      case 'finishRun':
        // 25 号票："打完一局后能立刻重看这一局"——真人游玩时 `recorder` 非空，`finish()` 产出这
        // 一局完整的回放；重看/autoplay 时 `recorder` 恒为 null（没有"重看回放的回放"这个概念），
        // `onFinish` 的第二个参数就是 `undefined`，调用方不需要为这个分支特判。
        finishedReplay = recorder?.finish()
        // 23b 号票测试专用只读钩子：`Results.svelte` 不重新暴露 `hitEvents`（不在本票文件所有权
        // 内），而 `ModeRulesetScoreState.hitEvents` 会随 `ruleset` 一起在本组件卸载时被丢弃——
        // 端到端要验证"结算页显示的 UR 确实来自逐事件 gameplayRate 换算"就需要在卸载前留一份
        // 快照。**故意不在 `onMount` 的清理函数里 delete 它**——那个清理函数在切到结算页时就会跑
        // （组件被卸载），而测试要在结算页渲染出来之后才读这个值；下一局开局时会被这里重新赋值
        // 覆盖，不会累积成内存泄漏。只存跨浏览器上下文序列化安全的原始字段（`hitObject`/
        // `lastHitObject` 是 ruleset 内部状态的不透明循环引用，不需要也不应该带出这个钩子）。
        if (scoreState) {
          if (__OW_TEST_HOOKS__) {
            ;(
              window as unknown as {
                __owLastHitEvents?: readonly { timeOffsetMs: number; gameplayRate: number; hasHitWindows: boolean; result: HitEvent['result'] }[]
              }
            ).__owLastHitEvents = scoreState.hitEvents.map((e) => ({
              timeOffsetMs: e.timeOffsetMs,
              gameplayRate: e.gameplayRate,
              hasHitWindows: e.hasHitWindows,
              result: e.result,
            }))
          }
        }
        // 27-2：回放失败的「前往结算」也走这里；先停掉失败音效，离开游玩屏时不留声。
        stopReplayFailSound()
        // 21e D316：真的要交给 `onFinish`（离开游玩屏）之前先停帧循环（同 `requestQuit`）。`scoreState` 为空、不调 `onFinish` 时不停。
        if (scoreState) {
          submitOffsetPoint() // 09b：通关
          stopFrameLoop()
          finishedToResults = true // 105：结算页「重试」要用，卸载时不释放解码 / 伸缩缓存（离开结算页由 App 释放）
          // 154：结算页的背景从游玩结束这一刻的实际压暗与模糊起步（官方同一个背景实例连续过去）：这一帧最后画出的 dim（亮度 = 1 − dim）与模糊 σ。
          if (scene) {
            const backdrop = scene.backdrop.getState(performance.now())
            publishResultsBackgroundHandoff({ brightness: 1 - backdrop.dim, blurPx: backdrop.blurSigma }, performance.now())
          }
          // 音轨的交接由 `App.handleFinish` 在确认真的进结算页之后调（第三个参数），不在这里先交：它的第一行 guard 可能直接返回，时钟就成了孤儿。
          const failed = scoreState.hasFailed
          onFinish(scoreState, finishedReplay, () => handOffTrackToResults(failed), radioRunSummary(scoreState))
        }
        break
      // 露出菜单（暂停层、失败层）：清空选中，每次露出都从无选中开始。官方 `GameplayMenuOverlay.cs:152`
      // （`State.ValueChanged += _ => InternalButtons.Deselect()`）每次露出、收起都清空选中，本仓一致，不是差异。
      case 'showPauseMenu':
        menuSelection = null
        break
      case 'showFailMenu':
        menuSelection = null
        // 21b-2：官方 `SaveFailedScoreButton.load` 在失败层建立时先查这一局是否已入库（`:75-80`）；没有保存回调（没有录制，或调用方没传）时不可用。
        // #87：电台自动接过手的一局不进成绩库（决定 Q1），保存钮不可用。
        // #121：seek 过、回退过的一局同样不进成绩库。
        saveState = initialSaveButtonState({ canSave: onSaveFailedScore !== undefined && recorder !== null && radioRunStorableNow(), alreadySaved: savedFailure !== null })
        break
      // 'hidePauseMenu'/'hideResumeGate' 没有独立动作要做——`playState` 的变化本身已经通过模板的 `{#if}` 驱动 overlay 组件的显隐。
      case 'hidePauseMenu':
      case 'hideResumeGate':
        break
      case 'cancelFailSequence':
        cancelFailSequence()
        break
      case 'rewindRun':
        rewindRun()
        break
      case 'quitRun':
        // 27-3：观看中按返回键直接离开，去处与暂停菜单「退出」相同（官方 `PerformExit`，`Player.cs:668-700`；第一阶段审查裁定 1）。
        requestQuit()
        break
      default: {
        const _exhaustive: never = effect
        void _exhaustive
      }
    }
  }

  /**
   * #17 PR-1（方案 1.5）：通关进结算页时，游玩音轨不停，连同它后面的滤波器链一起交给结算页继续放（`results/resultsTrack.ts`，官方出处在那里）。
   * 同一个 `AudioClock`、同一条音频图，不重建音源、不改路由，所以交接没有缺口也没有咔哒声。只交非失败的一局（失败的、退出的照旧：卸载时销毁）；
   * 放完（交接前音轨已经结束）也不交。交出去之后本组件把引用置空，卸载时不再碰它们（见卸载清理里的 `clock?.dispose()`、`failLowpass?.disconnect()`）。
   * 音量回到 1（MU 压低的曲线到此为止）；观看回放时的倍速回到 1（结算页不再是回放的速度）；mod 速率（DT / HT）不动：音轨照原速放完，交接处不跳音高。
   */
  function handOffTrackToResults(hasFailed: boolean): void {
    const handing = clock
    const lowpass = failLowpass
    const highpass = failHighpass
    if (hasFailed || !handing || !lowpass || !highpass || !handing.isPlaying) return
    handing.setVolume(1)
    if (isWatching || radioAvailability === 'available') handing.setUserRate(1)
    handing.onGameRampReanchor = null
    const handed = resultsTrack.adopt(handing, () => {
      lowpass.disconnect()
      highpass.disconnect()
    })
    if (!handed) return
    clock = null
    failLowpass = null
    failHighpass = null
  }

  function requestPause(source: 'key' | 'focus'): void {
    dispatch({ type: 'requestPause', source })
  }

  /** 146：最近一次指针位置在不在游玩区内（官方 `drawableRuleset.Contains(光标中心)`）。位置取应用级光标层的（官方 `lastMouseSource` 与光标位置都是全局的：
   *  在选歌页点「开始」时指针就已经有了，游玩屏里没再动过也算有）；整个应用从未收到过鼠标输入时为假。 */
  function pointerInStage(): boolean {
    const rect = stageEl?.getBoundingClientRect()
    const pointer = cursorDisplay.pointerPosition()
    if (!rect || !pointer) return false
    return pointer.x >= rect.left && pointer.x < rect.right && pointer.y >= rect.top && pointer.y < rect.bottom
  }

  function requestResume(): void {
    // 146：osu! 的恢复门：暂停前最后一帧光标不可见或不在游玩区内就直接放行（`OsuResumeOverlay.cs:67-73`）。
    // #87：电台自动在打时直接放行（自动不用对准光标、不用倒数准备；同观看局没有恢复门）。
    dispatch({
      type: 'requestResume',
      skipResumeGate:
        radioAutoState === 'auto' ||
        resumeGateSkipped({ mode: playMode, cursorVisibleLastFrame: pausedCursorVisible, cursorInStage: pausedCursorInStage }),
    })
  }

  // ---- #87 电台自动的开关（裁决在 `replay/radioArbiter.ts`）----

  /** F8 / 失焦：真人 → 自动，切换时刻取 ruleset 已经推进到的时刻。只在游玩中（官方编辑器试玩暂停时不理切换键，`EditorPlayer.cs:183-185`）。 */
  function engageRadioAuto(): void {
    if (radioArbiter === null || playState !== 'playing') return
    radioArbiter.engage(playfieldTimeMs)
  }

  /**
   * #135：从电台当前位置接续。条件（`roamResumeAtMs`）满足时：交给电台自动，再经 #121 的 `radioSeek` 前跳到接续点——自动在手的前跳不动 ruleset，
   * 帧循环经裁决按各帧时刻追（`feedsForward`），接续点之前的物件由自动判定、静音，不出 Miss、不掉血；玩家按任一游玩键接手（#87）。
   * 开局那一刻（`clock.play` 与 `ready` 之后、同一个同步段里）调：点唱机在放行时刚让位，游玩音轨直接从接续点起，中间没有让出点。
   * 有意偏离官方，见 #135：官方开局总从谱面开头起（`Player.cs:1169-1174`）。
   */
  function startRoamResume(): void {
    const facts = roamRadio?.resume?.() ?? null
    const objects = playedBeatmap.hitObjects
    const atMs =
      facts === null
        ? null
        : roamResumeAtMs({
            ...facts,
            availability: radioAvailability,
            firstObjectMs: objects.length === 0 ? null : menuPlayableBounds.startMs,
            lastObjectEndMs: menuPlayableBounds.endMs,
          })
    if (atMs !== null) {
      engageRadioAuto()
      radioResumed = true
      radioSeek(atMs)
    }
    if (__OW_TEST_HOOKS__ && roamRadio !== undefined) {
      ;(window as unknown as { __owRoamResume?: unknown }).__owRoamResume = {
        atMs,
        releasedAtPerfMs: facts?.releasedAtPerfMs ?? null,
        jukeboxAtReleaseMs: facts?.atRelease.timeMs ?? null,
        startedAtPerfMs: performance.now(),
      }
    }
  }

  /** F8 再按一次：自动 → 真人（不经按键；自动按着的键照自己的松开帧放完）。 */
  function toggleRadioAuto(): void {
    if (radioArbiter === null || playState !== 'playing') return
    if (radioArbiter.state === 'auto') radioArbiter.disengage(playfieldTimeMs)
    else radioArbiter.engage(playfieldTimeMs)
  }

  /** `toggleRadioAutoplay`（缺省 F8，改键面板可改）。漫游的一局才拦（不可用时也吞掉，免得浏览器的 F8 生效）；其余局一切照旧。 */
  function handleRadioAutoKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    if (radioAvailability === 'none' || e.metaKey) return false
    if (!radioAutoKeyHit(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) return false
    e.preventDefault()
    if (!e.repeat) toggleRadioAuto()
    return true
  }

  /** 暂停菜单页脚的「电台自动」：开着时点它当场关（仍停在暂停菜单）；关着时点它照常继续（经恢复门），回到游玩的那一刻切到自动。 */
  function onPauseRadioAuto(): void {
    if (radioArbiter === null || playState !== 'paused') return
    if (radioArbiter.state === 'auto') {
      radioArbiter.disengage(playfieldTimeMs)
      return
    }
    radioAutoOnResume = true
    requestResume()
  }

  const pauseRadioAuto = $derived(radioAvailability === 'none' ? undefined : radioAvailability === 'blocked' ? 'blocked' : radioAutoState === 'auto' ? 'on' : 'off')

  function confirmResumeGate(): void {
    dispatch({ type: 'gateResumeClicked' })
  }

  function requestQuit(): void {
    submitOffsetPoint() // 09b：失败后或中途退出也算一局（官方 `SubmittingPlayer.OnExiting`，`:240-246`）
    stopLiveFailSound()
    // 先停掉渲染再交给 `onQuit`。`onQuit` 同步套用挂起的皮肤恢复并清空纹理桥（`setSkinApplyDeferred(false)`），
    // 而本组件要等暂停菜单的淡出（`GameplayMenu`，200 ms）结束才卸载；这段时间里还在跑的帧循环会对已清空的纹理桥做同步取值而抛错
    // （39c R1 (b)：退出后约 26 ms 的一帧）。停掉之后画面停在退出时的最后一帧。
    // 离开游玩的每条路径都走 `stopFrameLoop()`（21e D316）：`finishRun` 调 `onFinish` 之前同样先停（见那里）。
    stopFrameLoop()
    exiting = true // 237：光标提供者随之注销（见 `registerProvider` 那个 `$effect`）
    onQuit?.()
  }

  /**
   * 离开游玩屏的唯一出口之前要做的事：停掉渲染帧循环并断开 resize 观察（21e D316）。
   * 之所以要停：`Gameplay` 卸载是异步的（`GameplayMenu` 淡出 200 ms 里它还挂着；结算切换后到下一次 flush 之前也挂着），
   * 而 `onQuit` / `onFinish` 会清掉跨屏的缓存（皮肤恢复、纹理桥）。停了帧循环，这段窗口里就不会再有帧去读已清空的东西。
   */
  function stopFrameLoop(): void {
    cancelAnimationFrame(rafHandle)
    resizeObserver?.disconnect()
    // #87：隐藏标签页的定时器也不再跑帧（停帧之后 `App.handleFinish` 会清纹理缓存，见那里的注释）。
    frameLoop = null
    if (hiddenTickHandle !== null) {
      clearInterval(hiddenTickHandle)
      hiddenTickHandle = null
    }
  }

  /** 21b-1：停掉实况失败音效（重试、退出、卸载时）。句柄 `stop()` 多次调用无害。 */
  function stopLiveFailSound(): void {
    if (liveFailSoundHandle) liveFailSoundStops += 1
    liveFailSoundHandle?.stop()
    liveFailSoundHandle = null
  }

  /** 21b-1：演出中按返回键（官方 `FinishTransforms(true)`，`Player.cs:650-653`）：音频直接落到演出终点。与 2500 ms 自然放完的终态相同，
   *  用的是同一个 `startFailAudioSequence`，`phaseMs` 取满时长（终态分支：斜坡直接到 0、低通与高通落到 300 Hz、音量砍半）。 */
  function finishFailAudioNow(): void {
    if (!clock || !failLowpass || !failHighpass) return
    startFailAudioSequence(
      clock,
      { lowpassFrequency: failLowpass.frequency, highpassFrequency: failHighpass.frequency },
      audioManager.context.currentTime,
      maxLowpassHz,
      {
        durationMs: FAIL_ANIMATION_DURATION_MS,
        phaseMs: FAIL_ANIMATION_DURATION_MS,
        // 终态分支只读 `volume`（以它为准、幂等）；`rate`、`lowpassHz`、`highpassHz` 只在扫频中途分支里用，这里走不到。
        base: { rate: clock.currentRate, volume: liveFailPreVolume, lowpassHz: restLowpassHz, highpassHz: restHighpassHz },
        lowpassCapHz: lowpassSweepCapHz,
      },
    )
  }

  /**
   * 21e：把失败演出的画面这一帧写到三处：内容层（`scene.setFailContent`）、`.hud`（`failVisualHud`，模板里合成 `transform` 与 `filter`）、
   * 红闪（`failVisualRedFlashAlpha`）；背景乘子（`scene.backdrop.setFailFactor`）。`elapsedMs` 是墙钟（`performance.now()` 之差）。
   * `terminal` 为真时内容层与 `.hud` 取终态（2500 ms），红闪为 0；背景仍按 `elapsedMs` 走（它不在内容层里，`FinishTransforms` 不跳它）。
   * 循环（`loop`）与返回键终态（`finishFailAnimation`）共用这一个函数，两处的写法不会分叉。
   */
  function applyFailVisual(elapsedMs: number, terminal: boolean): void {
    if (!scene) return
    const content = failContentAt(terminal ? FAIL_VISUAL_DURATION_MS : elapsedMs)
    scene.setFailContent(content)
    failVisualHud = content
    scene.backdrop.setFailFactor(failBackdropFactorAt(elapsedMs))
    failVisualRedFlashAlpha = terminal ? 0 : failRedFlashAlphaWhen(failRedFlashEnabled, elapsedMs)
  }

  /**
   * #121：撤掉实况失败演出（`startFailSequence` 做过的每一样倒着来），回到失败之前的样子：定时器、失败音效、画面三处与背景乘子、物件掉落、
   * 循环音的封禁、滤波与音量（音高斜坡：失败演出中时钟在走，这里零长斜坡撤掉；失败层上时钟已停，随后的 seek、恢复经 `AudioClock.play` 重起，斜坡不在）。
   * 有意偏离官方，见 #121：官方失败是终局（`Player.cs:989-1025`，`FailAnimationContainer.cs`），没有撤销演出这回事。
   */
  function cancelFailSequence(): void {
    clearTimeout(failAnimationTimeoutHandle)
    stopLiveFailSound()
    failVisualStartMs = null
    failVisualTerminal = false
    failVisualHud = null
    failVisualRedFlashAlpha = 0
    scene?.setFailContent(null)
    scene?.backdrop.setFailFactor(1)
    failDropStartTrackMs = null
    renderer?.setFailDrop?.(null)
    samplePlayer.setLoopsSuppressed(false)
    if (clock && failLowpass && failHighpass) {
      resetFailAudioSequence(
        clock,
        { lowpassFrequency: failLowpass.frequency, highpassFrequency: failHighpass.frequency },
        audioManager.context.currentTime,
        { rate: ruleset ? ruleset.getGameplayRate() : clock.currentRate, volume: liveFailPreVolume, lowpassHz: restLowpassHz, highpassHz: restHighpassHz },
      )
    }
  }

  /** #121：回退的落点（此刻 − 10 秒，下限是跳过前奏的落点）；没得退时为 null。 */
  function rewindTargetNow(): number | null {
    if (!clock) return null
    return rewindTargetMs(clock.getCurrentTimeMs(), rewindFloorMs(gameplayStartTimeForRun()))
  }

  /** #121：Backspace 回退 10 秒：经同一条 seek 路径（`requestSeek`）把判定、血量、失败闩锁退到落点，裁决、录制、手打段统计跟着截到落点（`radioSeek`）。 */
  function rewindRun(): void {
    const target = rewindTargetNow()
    if (target === null) return
    radioRewound = true
    radioSeek(target)
  }

  /**
   * #121：漫游实况局的 seek（自动在手时的方向键、进度条，以及 Backspace 回退）。走观看局同一个 `requestSeek`；
   * 往回（ruleset 真的退了）时手打段统计截掉撤销的判定、录制截到落点、裁决按落点重新推导（`RadioArbiter.seekTo`）；
   * 前跳且自动在手时 ruleset 不动，帧循环经裁决按各帧时刻追（`feedsForward`），中间的物件由自动判定。
   */
  function radioSeek(targetMs: number): void {
    const arb = radioArbiter
    if (arb === null) return
    const result = requestSeek(targetMs, arb.state === 'auto')
    if (result === null) return
    meterSeekSerial += 1 // 同观看局：每次 seek 清误差条（`HitErrorMeter.cs:45-46`）
    if (!result.rulesetMoved) return
    if (result.revertedJudgements > 0) radioJudgements.splice(radioJudgements.length - result.revertedJudgements)
    recorder?.truncateAfter(result.trackTimeMs)
    arb.seekTo(result.trackTimeMs)
  }

  /** #121：自动在手时能不能 seek（方向键、进度条）。 */
  function radioSeekAllowed(): boolean {
    return radioAvailability === 'available' && radioAutoState === 'auto' && playState === 'playing'
  }

  /** #170：电台自动交还给真人（接手、F8、暂停菜单关自动）：快进与用户倍速回到 1，真人打的段落总在原速上（同观看局交给结算页时回到 1）。 */
  function resetRadioPlaybackRate(): void {
    fastForward.release()
    if (userRate !== 1) setUserPlaybackRate(1)
  }

  /** 这一局的游玩键（seek 键、Backspace 与它撞上时让给游玩；mania 按舞台拆分取作用域，同 `mania/input.ts`）。 */
  function currentPlayKeys() {
    const split = beatmap.general.mode === 'mania' ? (ruleset as { stageSplit?: { perStageColumns: number; stageCount: number } } | null)?.stageSplit : undefined
    return resolveRulesetBindings(playScopeFor(beatmap.general.mode, split), getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  }

  /** #121：漫游实况局的 Backspace 回退与自动在手时的 seek 键。文字框有焦点时不管（不抢焦点、不吃键）。返回 true 表示已处理。 */
  function handleRadioSeekKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    if (radioAvailability !== 'available' || e.metaKey) return false
    const target = e.target
    const textInputFocused = target instanceof HTMLElement && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)
    const pressed = pressedKeysOf(heldKeys, key, e)
    if (key === 'backspace') {
      const rewind = rewindKeyAction({ trigger: key, pressed, available: true, playState, textInputFocused, playKeys: currentPlayKeys(), targetMs: rewindTargetNow() })
      if (!rewind) return false
      e.preventDefault()
      if (!e.repeat) dispatch({ type: 'rewind' })
      return true
    }
    if (textInputFocused || !radioSeekAllowed()) return false
    const action = radioWatchKeyAction(key, pressed, getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), currentPlayKeys())
    if (action === null) return false
    e.preventDefault()
    // #170：seek 与 Shift 快进走观看局的同一条路径（`performWatchAction`；seek 经 `requestWatchSeek` 落到 `radioSeek`），按键重复的取舍也同观看局。
    if (e.repeat && !watchActionAcceptsRepeat(action)) return true
    performWatchAction(action)
    return true
  }

  /** 21b-1：露出中的菜单按 id 触发按钮（官方 `AddButton` 的 `action?.Invoke(); Hide();`，`GameplayMenuOverlay.cs:199-203`）。
   *  键盘（`activateMenuButton`，下标换成 id 后）与鼠标、读屏点击（`GameplayMenu` 的 `onclick`）都走这里，状态检查只有这一处：
   *  没有菜单露出、或按钮不在当前菜单上，什么也不做。淡出的 200 ms 里焦点可能还留在按钮上，浏览器会发原生点击，这时菜单已经不露出。 */
  function activateMenuButtonById(id: MenuButtonId): void {
    const kind = menuKindFor(playState)
    if (kind === null || !menuButtonsFor(kind).some((button) => button.id === id)) return
    if (id === 'continue') requestResume()
    else if (id === 'retry') requestRestart(false)
    else requestQuit()
  }

  /** 21b-1：露出中的菜单里第 index 个按钮的动作（键盘）；没有菜单露出时什么也不做。 */
  function activateMenuButton(index: number): void {
    const kind = menuKindFor(playState)
    if (kind === null) return
    const button = menuButtonsFor(kind)[index]
    if (button) activateMenuButtonById(button.id)
  }

  /** 21b-1：菜单用的四个 general 槽（selectPrevious、selectNext、select、back）。每次现取：改键面板写进 `globalShortcutOverrides`，改了即时生效。 */
  function currentMenuBindings(): MenuBindings {
    const general = resolveGlobalBindings('general', getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    return {
      selectPrevious: general.get('selectPrevious') ?? [],
      selectNext: general.get('selectNext') ?? [],
      select: general.get('select') ?? [],
      back: general.get('back') ?? [],
    }
  }

  /**
   * 25e：ruleset 在 `applyInput` 真正施加了一个按下 / 松开之后的通知（`ModeRuleset.setInputListener`，`armRulesetForRun` 里装）。
   * 真实键盘、回放与自动游玩最终都打到 `applyInput` 上，所以这是按键视觉与按键计数唯一的入口，三者各只响应一次：
   *   - 渲染器的按键驱动视觉（taiko 鼓面、mania 键位区按下态）经 `renderer.onRulesetInput`，**不看 `playState`**：mania 的按下态是
   *     press / release 配对出来的状态，暂停中 seek 重放途经的帧时若丢掉其中的松开，恢复后会卡在按下态；暂停与恢复确认门期间的真实输入
   *     本来就被 `attachRecordingPatch` 的闸门挡在 `applyInput` 之前，不会有通知；
   *   - `KeyCounterStore` 按游玩动作计数（头注释"按游玩动作计数，不是按物理键"）。官方计数触发器挂在 `KeyBindingContainer` 上、
   *     回放帧经它触发（`RulesetInputManager.cs:174-184`），所以回放与自动游玩的按下照样计数；被 Alternate / Single Tap 拦下的按下
   *     （osu 的 `heldOnly`、taiko 的 `blocked`）也计——拦截器排在计数触发器之后（同上，`:55-68`）。观战时用户自己按的键被
   *     `attachPlaybackPatch` 挡在 `applyInput` 之前，不会走到这里；实况暂停与恢复确认门期间不计（`playState` 门，原有的暂停门保留）。
   *   - 48l：观看时按下不看 `playState`：回放暂停中往前 seek 的追帧逐帧喂真实帧，官方照样每个按下 +1（`InputTrigger.cs:52-68` 只看播放方向）；
   *     往回 seek 由 `performSeek` 让计数器按帧时刻退回（`KeyCounterStore.rewindTo`）。松开从来不看 `playState`（按下态是 press / release 配对出来的，
   *     暂停期间丢掉松开会卡住，同上面渲染器的理由）。通知 → 计数器的换算在 `feedKeyCounter`（含 osu 合并松开 = 左右键都松开）。
   */
  function handleRulesetInput(event: RulesetInputEvent): void {
    renderer?.onRulesetInput?.(event)
    feedKeyCounter(keyCounterStore, playMode, event, isWatching || playState === 'playing')
  }

  /** 24e 号票：`InputPress.actionId`（`leftButton`/`rightButton`，`InputCapture.ts` 头注释）
   *  换算成 `OsuInputEvent.action`（`primary`/`secondary`，`inputBlockingGate.ts` 的
   *  `GateAction` 同一套命名）——三处 `applyInput()` 调用点（门拦 heldOnly、AP、正常路径）共用
   *  同一份换算，理论上的多键同时新激活（`actionId` 为 `undefined`）原样透传成 `undefined`，
   *  `OsuRuleset` 见到就退化成合并判据（见 `OsuInputEvent.action` 头注释）。 */
  function osuActionFor(actionId: string | undefined): 'primary' | 'secondary' | undefined {
    if (actionId === 'leftButton') return 'primary'
    if (actionId === 'rightButton') return 'secondary'
    return undefined
  }

  /**
   * 装配 `input`（通用点击/按键管线，四个模式都挂）与 `modeInput`（taiko/catch/mania 的真实判定
   * 输入，`registry.ts` 按模式分派，osu! 恒 `null`）——`onMount` 首次装配与 `requestRestart()`
   * 重开都要做同一件事，抽成一个函数避免两处分叉（与 `armRulesetForRun()` 同一条理由）。
   */
  function attachInputsForCurrentRun(el: HTMLDivElement): void {
    if (!clock || !ruleset || !renderer) return
    const mode = playMode
    const currentClock = clock
    // #159：触屏层开着时，osu! 的触摸指针走触点映射（官方 `OsuTouchInputMapper`），mania 的触摸指针只归触屏层（不再当鼠标左键进这条管线）。
    const touchOptions: InputCaptureOptions = !touchLayerOn
      ? {}
      : isArcadeMode(mode)
        ? { touch: 'ignore' } // #160: touches belong to the arcade input layer only (`attachModeSpecificInput`)
      : mode === 'osu'
        ? {
            touch: {
              isDirectTouch: (canvasX, canvasY, timeMs) => {
                const model = renderer?.toModelInput(canvasX, canvasY, timeMs, 'move') as OsuInputEvent | null | undefined
                return model != null && (ruleset as unknown as OsuRuleset | null)?.hasJudgeableCircleAt(timeMs, model.x, model.y) === true
              },
            },
          }
        : mode === 'mania'
          ? { touch: 'ignore' }
          : {}
    renderer.setTouchLayout?.(touchLayoutFor(mode, touchLayerOn)) // #159：mania 铺满屏宽，taiko 挂底部鼓区
    if (mode === 'mania') maniaTouchColumns = (ruleset as unknown as ManiaRuleset).stageSplit.effectiveTotalColumns
    input = attachInputCapture(
      el,
      currentClock,
      (press) => {
        lastCursorX = press.canvasX
        lastCursorY = press.canvasY
        // 121（C-04）：osu! 恢复确认门打开时，左 / 右键（缺省 Z / X）在指针悬停于橙色光标上时放行（`OsuResumeOverlay.cs:133-148`）。
        // 这一下不进判定：下面的 `playState !== 'playing'` 早退在放行之前已经求过值，等价于官方 `OsuResumeOverlayInputBlocker` 吃掉那一下（`:53-59`）。
        if (playState === 'resumeGate' && press.kind === 'down' && (press.actionId === 'leftButton' || press.actionId === 'rightButton')) {
          resumeGateRef?.pressResumeKey()
          return
        }
        if (playState !== 'playing' || !screenHotkeysEnabled()) return // 257：休息中开着抽屉时，键与指针归抽屉
        // 24b 号票：AL/SG——门只挡 `'down'` 且命中 `leftButton`/`rightButton` 的按下；`'move'`/`'up'`
        // 与未命中身份的按下（理论上的多键同时新激活）一律放行，镜像官方 `InputInterceptor` 只挂在
        // `OnPressed` 上、不碰 `OnReleased`（`InputBlockingMod.cs:102-113`）。
        // 24c 号票（修正上一句遗留的不实描述——此前这里写"拦下时直接 return，不调用 applyInput()"，
        // 把"按下侧被整个丢弃"包装成了"这就是镜像官方"：官方 `KeyBindingContainer.PropagatePressed`
        // 在分发给子级之前就把动作加入 `pressedActions`（`KeyBindingContainer.cs:329`），
        // `InputInterceptor` 只挡分发本身（进而挡住 circle 命中），不挡 `pressedActions`——
        // `SliderInputManager`/`DrawableSpinner` 读的正是 `pressedActions`，因此仍然看到这次按下。
        // 现在仍然调用 `ruleset.applyInput()`（经过 `recordingPatch`，回放会重放同一份带
        // `heldOnly` 标记的输入，见 `OsuInputEvent.heldOnly` 头注释），只是带上 `heldOnly:true`——
        // `OsuRuleset.applyInput` 见到它只记一次按住状态，不进入 circle 命中/note lock。
        // 24e 号票：门拦下的这次按下同样带上 `action`（下面转成 `primary`/`secondary`）——它虽然
        // 被判定层拒绝（不进入 circle 命中/note lock），但仍然是一次真实的物理按键，滑条头
        // "打头键"规则（`OsuRuleset.ts` 头注释"打头键"一节）需要它参与按键分别记区间，跟
        // `heldOnly` 本身要保住的"按住状态"是同一条线，不是两回事。
        if (
          inputBlockingGate &&
          press.kind === 'down' &&
          (press.actionId === 'leftButton' || press.actionId === 'rightButton') &&
          !inputBlockingGate.checkAction(press.actionId === 'leftButton' ? 'primary' : 'secondary', press.timeMs)
        ) {
          // 24bc 修复轮（核实方 m6）：「孤儿 up」端到端此前只靠"光标状态没变化"这个间接观察确认
          // 门拦下了第二次按下，没有直接证据。这里记一次计数——只有真的走到这条早退分支（门真的
          // 生效并带 heldOnly 调用 `applyInput()`）才会自增，供 `__owInputBlockingGateBlockedCount`
          // 只读钩子读。
          if (__OW_TEST_HOOKS__) {
            ;(window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount =
              ((window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0) + 1
          }
          // 24c 号票：门拦的是"参与判定的按下"，不是按住状态本身（见上方大段注释的官方出处）——
          // AP 同时生效时用它当前驱动到的坐标，与下方 `if (autopilotState)` 分支同一理由
          // （"看起来对、一点就错"，见该分支注释）。
          const heldModelInput = renderer!.toModelInput(press.canvasX, press.canvasY, press.timeMs, 'down') as OsuInputEvent
          if (autopilotState && autopilotCursorPos) {
            heldModelInput.x = autopilotCursorPos.x
            heldModelInput.y = autopilotCursorPos.y
          }
          heldModelInput.heldOnly = true
          heldModelInput.action = osuActionFor(press.actionId)
          ruleset!.applyInput(heldModelInput)
          return
        }
        // 24b 号票：AP——`inputManager.AllowUserCursorMovement = false`（`OsuModAutopilot.cs:61-65`）
        // 逐字对应到这里：玩家的 `'move'` 完全不喂给 ruleset（光标只由 `advanceAutopilotMod` 每帧驱动），
        // `'down'`/`'up'`（点击仍由玩家负责，官方原话）改用 AP 当前驱动到的谱面坐标而不是真实鼠标位置——
        // 否则点击会打在隐藏的真实鼠标所在处而不是可见光标所在处（"看起来对、一点就错"）。
        if (autopilotState) {
          if (press.kind === 'move') return
          const modelInput = renderer!.toModelInput(press.canvasX, press.canvasY, press.timeMs, press.kind)
          if (modelInput === null) return
          if (autopilotCursorPos) {
            const osuInput = modelInput as OsuInputEvent
            osuInput.x = autopilotCursorPos.x
            osuInput.y = autopilotCursorPos.y
          }
          // 24e 号票：AP 下点击仍由玩家负责（同上方 24b 号票注释），`press.actionId` 照常可用——
          // `action` 字段照记，跟非 AP 路径没有区别（AP 只覆盖坐标，不覆盖按键身份）。
          ;(modelInput as OsuInputEvent).action = osuActionFor(press.actionId)
          // 24b 号票修复轮：verify-24b 报告 m7——只靠上面 `if (press.kind === 'move') return` 这一行
          // 挡玩家移动光标，此前没有任何端到端断言"拔掉它会红"。这里记一条日志：只要玩家的真实
          // `'move'` 事件走到了这一行（意味着上面那道早退没生效），就会在日志里留下 `'move'`；
          // 正常代码路径下 `press.kind` 到这里恒不为 `'move'`，日志里永远不会出现它。
          if (__OW_TEST_HOOKS__) {
            ;(window as unknown as { __owApAppliedInputKinds?: string[] }).__owApAppliedInputKinds ??= []
            ;(window as unknown as { __owApAppliedInputKinds: string[] }).__owApAppliedInputKinds.push((modelInput as OsuInputEvent).kind ?? press.kind)
          }
          ruleset!.applyInput(modelInput)
          return
        }
        // 22g：RX（`OsuModRelax.cs:70` `AllowGameplayInputs = false`）——玩家的左右键不再映射成点击，光标照常；
        // 按下 / 松开只当作一次光标位置（点击由 `advanceRelaxMod` 出）。
        if (relaxState) {
          const moveInput = renderer!.toModelInput(press.canvasX, press.canvasY, press.timeMs, 'move') as OsuInputEvent | null
          if (moveInput === null) return
          relaxCursor = { x: moveInput.x, y: moveInput.y }
          ruleset!.applyInput(moveInput)
          return
        }
        const modelInput = renderer!.toModelInput(press.canvasX, press.canvasY, press.timeMs, press.kind)
        if (modelInput === null) return
        // 24e 号票：`press.actionId` 只在 'down' 才可能非空（InputCapture.ts 头注释），'move'/'up'
        // 恒为 undefined,`osuActionFor` 原样透传成 undefined,无害。
        // 22g：只对 osu! 写——catch 开 RX 时 `toModelInput` 给的是 `{ action: 'position' }`，不能被这一行覆盖成 undefined。
        if (mode === 'osu') (modelInput as OsuInputEvent).action = osuActionFor(press.actionId)
        ruleset!.applyInput(modelInput)
      },
      // 24e 号票：滑条头"打头键"规则需要知道"某个具体动作单独松开了"（即使另一个动作仍按着）——
      // 与上面 onPress 收到的合并 'up' 是两条并行信号，见 `InputCapture.ts` 里 `onActionRelease`
      // 头注释与 `handleActionRelease` 本身。同样只在 osu! 时接（其它模式没有滑条头这回事）。
      mode === 'osu' ? handleActionRelease : undefined,
      touchOptions,
    )
    modeInput = attachModeSpecificInput(mode, el, currentClock, ruleset, renderer)
  }

  /** 24e 号票：单个动作（左/右）松开——见 `attachInputCapture` 的 `onActionRelease` 头注释与
   *  `OsuInputEvent.action`/`'actionUp'` 头注释。`ruleset!.applyInput(...)` 经过
   *  `attachRecordingPatch`（`replay/patch.ts`）时会自动应用 `shouldAccept()`
   *  （`playState === 'playing'`）同一道闸门——暂停/重看时这个调用会被静默丢弃，不需要在这里
   *  重复判一次 `playState`，与既有 `onPress` 回调靠同一份补丁把关是同一条线。 */
  function handleActionRelease(actionId: string, timeMs: number): void {
    if (relaxState) return // 22g：RX 下玩家的键不出点击，也就没有玩家的松开
    const action = osuActionFor(actionId)
    if (!action) return
    ruleset!.applyInput({ kind: 'actionUp', action, x: 0, y: 0, timeMs } satisfies OsuInputEvent)
  }

  /** 21b-1：键盘入口。返回键与游戏内菜单的键先处理（自动重复也走这里，在里面各自决定做不做事）；20b：再给调滚动速度的热键；其余照旧交给跳过键（`handleSkipKeydown`）。
   *  27-3：跳过键没吃掉的，观看时再交给回放键（`handleWatchKeydown`）——官方 inGame 一类先于 replay 一类（`GlobalActionContainer.cs:35-45`），
   *  前奏可跳时 Space 是跳过，否则是暂停（`SkipOverlay.cs:213-218` 不可跳时不吃这次按键）。 */
  function onGlobalKeydown(e: KeyboardEvent): void {
    // 257：壳层浮层（设置抽屉、点唱机）开着时，键归浮层：官方焦点浮层挡住它下面的非位置输入（`OsuFocusedOverlayContainer.cs:26`），Back 先被浮层收下（`:109-111`）。
    // 暂停时这些浮层能开了；抽屉里敲字、Esc 关抽屉都不该落到游玩屏上（返回键 = 继续，Ctrl+R 之类 = 重开）。浮层刚被这下 Esc 关掉时登记已撤，看 `keyConsumedByOverlay`。
    if (!screenHotkeysEnabled() || keyConsumedByOverlay(e)) return
    const key = physicalKeyFromKeyboardEvent(e)
    if (key && !MODIFIER_KEYS.includes(key)) heldKeys.add(key)
    // 16d：按住 `quickRetry` / `quickExit`（官方 `HotkeyRetryOverlay` / `HotkeyExitOverlay`）。命中就吞掉（Ctrl+R 是浏览器的刷新），自动重复也吞；
    // 暂停层开着时同样生效（官方暂停只停游戏时钟，不挡快捷键），所以放在返回键与菜单键之前。Meta 不在 `PhysicalKey` 里，同其他全局键整体不处理。
    if (key && !e.metaKey && holdDriver?.keydown(key, pressedKeysOf(heldKeys, key, e), e.repeat)) {
      e.preventDefault()
      return
    }
    if (key && handleBackOrMenuKeydown(e, key)) return
    if (key && !e.metaKey && handlePauseGameplay(key, pressedKeysOf(heldKeys, key, e), e.repeat)) {
      e.preventDefault()
      return
    }
    if (key && handleSaveReplayKeydown(e, key)) return
    if (key && handleRadioAutoKeydown(e, key)) return
    if (key && handleRadioSeekKeydown(e, key)) return
    if (key && handleScrollSpeedKeydown(e, key)) return
    if (key && handleHudKeydown(e, key)) return
    handleSkipKeydown(e)
    if (key && !e.defaultPrevented) handleWatchKeydown(e, key)
  }

  /**
   * 40 / 48j：官方 `HUDOverlay.OnPressed`（`HUDOverlay.cs:389-424`）的三个动作，自动重复不处理（`:391-392`）：
   *   · Shift+Tab（`ToggleInGameInterface`）把 HUD 可见性按 从不 → 游玩中隐藏 → 总是 → 从不 轮换并存下、吃掉按键（`:400-416`）；Cinema 锁定时设置照样轮换，HUD 仍不显示（`:335`）；
   *   · Tab（`ToggleInGameLeaderboard`）翻转设置并吃掉按键（`:418-420`）；
   *   · 单按 Control（`HoldForHUD`）置「按住」、不吃按键（`:396-398`）。
   * 设置改了，设置变更提示条由 `settings/osd.ts` 照常弹。
   * 106：暂停层 / 失败层露出时照样执行（官方 `HUDOverlay.OnPressed` 不看，`GameplayMenuOverlay.OnPressed` 只吃上 / 下 / 确认 / 返回，`GameplayMenuOverlay.cs:209-231`），但不吃 Tab 的默认行为：本仓菜单靠它在按钮间循环键盘焦点；加载中不处理。
   * 没人处理的 Tab / Shift+Tab 吃掉浏览器的焦点移动（官方没有处理者的键什么也不做；焦点一离开页面就触发 `onWindowBlur` 暂停）；菜单露出时留给菜单的焦点循环。判定在 `hudKeys.ts` 的 `hudKeyOutcome`。
   */
  function handleHudKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    const outcome = hudKeyOutcome(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides), {
      metaKey: e.metaKey,
      repeat: e.repeat,
      loading: playState === 'loading',
      menuShown: menuKindFor(playState) !== null,
    })
    switch (outcome.act) {
      case 'holdForHud':
        holdingForHud = true
        break
      case 'toggleInGameInterface':
        setSetting(SETTINGS_SCHEMA.hudVisibilityMode, nextHudVisibilityMode(getSetting(SETTINGS_SCHEMA.hudVisibilityMode)))
        break
      case 'toggleInGameLeaderboard':
        setSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, !getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled))
        break
      case null:
        break
    }
    if (!outcome.preventDefault) return false
    e.preventDefault()
    return true
  }

  /**
   * 20b：游玩中调滚动速度（F3 降、F4 升，`GlobalAction.DecreaseScrollSpeed / IncreaseScrollSpeed`）。返回 true 表示这次按键是这两个动作（已吃掉，官方 `OnPressed` 恒返回 true）。
   * 只有渲染器实现了 `adjustScrollSpeed` 的模式响应（官方只有 mania 允许玩家改，见 `scrollSpeedHotkey.ts`）；自动重复不再调；
   * 此刻允不允许调是官方的 `AllowCriticalSettingsAdjustment`（开局 10 秒内或休息里、非暂停；回放随时）。
   */
  function handleScrollSpeedKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    const target = renderer
    if (!target || !target.adjustScrollSpeed || e.metaKey) return false
    if (playState !== 'playing' && playState !== 'paused' && playState !== 'resumeGate' && playState !== 'replayPaused') return false
    const amount = scrollSpeedAmountFor(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    if (amount === null) return false
    e.preventDefault()
    if (e.repeat) return true
    const gameplayStartTimeMs = visibilityConfig.gameplayStartTimeMs ?? 0
    const allowed = allowCriticalSettingsAdjustment({
      watching: isWatching,
      paused: playState !== 'playing',
      isBreakTime: isBreakTimeFor(playedBeatmap.breaks, trackTimeMs, { gameplayStartMs: gameplayStartTimeMs, scoreCompleted: ruleset?.isComplete() ?? false }),
      currentTimeMs: trackTimeMs,
      gameplayStartTimeMs,
    })
    if (allowed) target.adjustScrollSpeed(amount)
    return true
  }

  /** 21b-1：返回键与游戏内菜单的键。返回 true 表示已处理。
   *  - 返回键（general 槽 `back`，缺省 Escape 与侧键）：`handleBackCommand`（暂停层是继续，失败层是退出，`GameplayMenuOverlay.cs:53-61`；没有菜单时请求暂停）。
   *  - 菜单露出时：上下键循环选中；确认键先给跳过键一次机会（前奏跳过与 Space 共用，保持原先的优先级），否则按 `menuSelectOutcome` 触发选中项（只一次）。
   *  - 自动重复（按住不放）：返回键与确认键不做事，但吞掉默认行为；上下键不移动选中（官方忽略重复键，`SkipOverlay` 同理）。
   *  - 没有菜单露出时，上下键与确认键交给跳过键（返回 false）。 */
  function handleBackOrMenuKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    const kind = menuKindFor(playState)
    const command = menuCommandFor(key, pressedKeysOf(heldKeys, key, e), currentMenuBindings())
    if (command === 'back') {
      e.preventDefault()
      if (!e.repeat) handleBackCommand(key)
      return true
    }
    if (kind === null || command === null || e.metaKey) return false
    if (command === 'select') {
      handleSkipKeydown(e)
      if (e.defaultPrevented) return true
      const outcome = menuSelectOutcome(menuSelection, e.repeat)
      if (outcome.preventDefault) e.preventDefault()
      if (outcome.activate !== null) activateMenuButton(outcome.activate)
      return true
    }
    e.preventDefault()
    if (!e.repeat) menuSelection = nextMenuSelection(menuSelection, menuButtonsFor(kind).length, command === 'previous' ? 'previous' : 'next')
    return true
  }

  /** 21b-2：`saveReplay`（缺省 F1，改键面板可改）。命中就吞掉：浏览器的 F1 是打开帮助页，那会让窗口失焦、游玩被暂停。
   *  只有失败层开着时才执行（与点保存钮同效：未保存是保存、已保存是观看、导入中无效，按键重复一律忽略，官方 `SaveFailedScoreButton.cs:117-125`）；
   *  游玩中、暂停层上、观看时按它没有效果。结算页上的同一个动作在 `Results.svelte`。返回 true 表示已处理。 */
  function handleSaveReplayKeydown(e: KeyboardEvent, key: PhysicalKey): boolean {
    if (e.metaKey || !saveReplayKeyHit(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) return false
    e.preventDefault()
    if (playState === 'failed') runSaveButtonAction(saveButtonHotkeyAction(saveState, e.repeat))
    return true
  }

  /** 21b-2：点保存钮。 */
  function onSaveButtonClick(): void {
    if (playState === 'failed') runSaveButtonAction(saveButtonClickAction(saveState))
  }

  function runSaveButtonAction(action: SaveButtonAction | null): void {
    if (action === 'save') void saveFailedRun()
    else if (action === 'watch') void watchSavedFailure()
  }

  /** 21b-2：保存这一局（官方 `Player.prepareAndImportScoreAsync(forceImport: true)`，`Player.cs:888-925`）。
   *  先停止录制（官方 `DrawableRuleset.SetRecordTarget(null)`，`:912`）：取下录制补丁，之后不会再往这份回放里写；`recorder.finish()` 取到的就是这一局的全部帧。
   *  成绩库写完才进已保存；失败回到未保存，可以再点（官方 `:63-64`）。等待期间重开或退出了，这一局已经不在，结果不再动界面。 */
  async function saveFailedRun(): Promise<void> {
    if (!onSaveFailedScore || !recorder || !scoreState) return
    const thisRun = ruleset
    const replayOfRun = recorder.finish()
    recordingPatch?.restore()
    recordingPatch = null
    saveState = 'importing'
    try {
      const playedAt = await onSaveFailedScore(scoreState, replayOfRun)
      if (cancelled || ruleset !== thisRun) return
      savedFailure = { replay: replayOfRun, playedAt }
      saveState = 'saved'
    } catch (err) {
      console.warn('The failed score was not written to the score library', err)
      if (!cancelled && ruleset === thisRun) saveState = 'unsaved'
    }
  }

  /** 21b-2：观看保存下来的这一局。交给 `App.svelte` 重新取谱面、音频并切到回放；答复之前与切换开始之后都不再触发第二次。 */
  async function watchSavedFailure(): Promise<void> {
    const saved = savedFailure
    if (!saved || !onWatchSavedFailure || watchSavedPending) return
    watchSavedPending = true
    let started = false
    try {
      started = await onWatchSavedFailure(saved.replay, saved.playedAt)
    } catch (err) {
      console.warn('Watching the saved failed score did not switch over', err)
    }
    if (!started) watchSavedPending = false
  }

  /** 21b-1：返回键的动作，键盘与侧键共用（裁定 f）：露出菜单时触发它的返回按钮；没有菜单时请求暂停。 */
  function handleBackCommand(key: PhysicalKey): void {
    const kind = menuKindFor(playState)
    if (kind === null) pressHoldForMenu(key)
    else activateMenuButton(backButtonIndex(kind, menuButtonsFor(kind).length))
  }

  /** 13hm：没有菜单露出时，返回键与 `pauseGameplay` 都交给右下的「按住以暂停」按钮（官方 `HoldButton.OnPressed`，`HoldForMenuButton.cs:302-336`）：
   *  设置「必须按住键才能暂停游玩」开着时按住满激活时长才触发，关着时立即触发；松开键中止（`onGlobalKeyup` / `onGlobalPointerup` 里的 `holdForMenu.keyUp`）。
   *  菜单露出时返回键归菜单（官方暂停层 / 失败层在 HUD 之上先收到按键，`GameplayMenuOverlay.cs:221-223`），不经这里。加载中游玩屏还没轮到按键。 */
  function pressHoldForMenu(key: PhysicalKey): void {
    if (playState === 'loading') return
    holdForMenu.keyDown(key, performance.now())
    holdForMenuRef?.wake()
  }

  function releaseHoldForMenu(key: PhysicalKey): void {
    if (holdForMenu.keyUp(key, performance.now())) holdForMenuRef?.wake()
  }

  /** 51 R2 / P2-47：`pauseGameplay`（缺省鼠标中键，改键面板可改成键盘键）。命中并执行了返回 true（调用方吞掉这次按下）；
   *  观看回放、失败层、按键重复不处理（落点规则与官方出处见 `pauseGameplay.ts`）。 */
  function handlePauseGameplay(key: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, repeat: boolean): boolean {
    if (!pauseGameplayKeyHit(key, pressed, getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) return false
    const action = pauseGameplayAction({ menuKind: menuKindFor(playState), watching: isWatching, repeat })
    if (action === 'pause') pressHoldForMenu(key)
    else if (action === 'continue') activateMenuButton(backButtonIndex('pause', menuButtonsFor('pause').length))
    return action !== null
  }

  function onGlobalKeyup(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key) heldKeys.delete(key)
    if (key) holdDriver?.keyup(key)
    if (key) releaseHoldForMenu(key)
    if (key && holdingForHud && releasesHoldForHud(key, getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))) holdingForHud = false
    // 27-3：松开快进键恢复按下前的倍速（`ReplayPlayer.cs:230-238`）。按的是哪个键由改键表决定，这里按同一张表认松开。
    if (key && (isWatching || radioAvailability === 'available') && watchActionFor(key, new Set([key]), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides)) === 'fastForwardReplay') releaseFastForward()
  }

  /** `skipCutscene` 当前的槽位（改键面板写进 `globalShortcutOverrides`，每次现取，改键即时生效）里有没有命中这次按下的。
   *  修饰键精确相等：Shift+Space 不命中绑在 Space 上的槽位（官方 `GlobalActionContainer` 的 `KeyCombinationMatchingMode.Modifiers`，`GlobalActionContainer.cs:22`）。 */
  function skipBindingHit(key: PhysicalKey, pressed: ReadonlySet<PhysicalKey>): boolean {
    const slots = resolveGlobalBindings('inGame', getSetting(SETTINGS_SCHEMA.globalShortcutOverrides)).get('skipCutscene')
    return slots?.some((slot) => slotMatchesExactModifiers(slot, pressed, key)) ?? false
  }

  /** 官方 `SkipOverlay.OnPressed(SkipCutscene)`（`SkipOverlay.cs:206-226`）：重复键不处理；按钮不可用返回 false（不吃这次按键）；可用时 `TriggerClick`。
   *  暂停中也响应（票面 16c 裁定 A：官方 `GameplayMenuOverlay.OnPressed` 不吞 `SkipCutscene`）；加载中、失败演出、结算等待里没有按钮实例或不该响应。
   *  37c：前奏与尾声两个按钮都是 `SkipOverlay`、都是按键处理者（`Player.cs:510-518`）：先问前奏的，它不可用（返回 false）再问尾声的；两者不会同时可用
   *  （前奏的可用期止于第一个物件之前，尾声的按钮在通关之后才在场）。 */
  function activateSkip(): boolean {
    if (playState !== 'playing' && playState !== 'paused' && playState !== 'resumeGate') return false
    return (skipOverlayRef?.requestSkip() ?? false) || (outroOverlayRef?.requestSkip() ?? false)
  }

  function handleSkipKeydown(e: KeyboardEvent): void {
    const key = physicalKeyFromKeyboardEvent(e)
    if (key && !MODIFIER_KEYS.includes(key)) heldKeys.add(key)
    // Meta 不在 `PhysicalKey` 里，但官方把它算修饰键（Meta+Space ≠ Space）：整体不处理，同选歌页。
    if (!key || e.metaKey || e.repeat) return
    if (!skipBindingHit(key, pressedKeysOf(heldKeys, key, e))) return
    // 命中且真的执行了才 `preventDefault`：没有可跳的前奏时 Space 照常交给焦点控件（暂停菜单的按钮等）。
    if (activateSkip()) e.preventDefault()
  }

  /** 侧键（`mouseback` / `mouseforward`）：与键盘同一套匹配。命中返回键（缺省 `mouseback` 在 back 槽里）就走 `handleBackCommand`：
   *  游玩中暂停、演出中跳到失败层、菜单上触发返回按钮（裁定 f）；命中跳过键照旧。命中绑定就吞掉这一次按下 / 松开 / `auxclick`，免得浏览器前进 / 后退导航把整局带走
   *  （官方没有这个问题；执行没执行都吞，因为按键本身已经是游戏输入）。 */
  function onGlobalPointerdown(e: PointerEvent): void {
    if (e.button === 1) {
      handleWatchPointerdown(e)
      const middle = physicalKeyFromMouseButton(e.button)
      if (middle && handlePauseGameplay(middle, pressedKeysOf(heldKeys, middle, e), false)) e.preventDefault()
      return
    }
    if (e.button !== 3 && e.button !== 4) return
    const key = physicalKeyFromMouseButton(e.button)
    if (!key) return
    heldKeys.add(key)
    suppressedMouseButtons.delete(e.button)
    const pressed = pressedKeysOf(heldKeys, key, e)
    if (menuCommandFor(key, pressed, currentMenuBindings()) === 'back') {
      suppressedMouseButtons.add(e.button)
      e.preventDefault()
      handleBackCommand(key)
      return
    }
    if (!skipBindingHit(key, pressed)) return
    suppressedMouseButtons.add(e.button)
    e.preventDefault()
    activateSkip()
  }

  function onGlobalPointerup(e: PointerEvent): void {
    if (e.button === 1) {
      // 13hm：中键（缺省 `pauseGameplay`）松开中止按住（`HoldForMenuButton.cs:346-350`，`OnReleased` 里 `Back` 与 `PauseGameplay` 任何一个松开都 `AbortConfirm`）。
      const middle = physicalKeyFromMouseButton(e.button)
      if (middle) releaseHoldForMenu(middle)
      return
    }
    if (e.button !== 3 && e.button !== 4) return
    const key = physicalKeyFromMouseButton(e.button)
    if (key) heldKeys.delete(key)
    if (key) releaseHoldForMenu(key)
    if (suppressedMouseButtons.has(e.button)) e.preventDefault()
  }

  function onGlobalAuxclick(e: MouseEvent): void {
    if (!suppressedMouseButtons.has(e.button)) return
    suppressedMouseButtons.delete(e.button)
    e.preventDefault()
  }

  function onWindowBlur(): void {
    heldKeys.clear()
    holdingForHud = false
    suppressedMouseButtons.clear()
    holdDriver?.releaseAll() // 16d：失焦时按着的键都算松开（框架失焦时释放全部按键）
    holdForMenu.releaseAll(performance.now()) // 13hm：同上，按钮的按住也中止

    // 27-3：失焦时按着的键都算松开（框架失焦时释放全部按键），快进随之恢复。
    if (isWatching || radioAvailability === 'available') releaseFastForward()
    // #87：漫游的实况局失焦不暂停，交给电台自动（切换在捕获阶段的 `onWindowBlurCapture` 里已经做了）。
    // 有意偏离官方，见 #87：官方失焦即暂停（`Player.cs:567-579` 的 `updatePauseOnFocusLostState`；`PauseOnFocusLost` 可覆写，`MultiplayerPlayer.cs:29` 就关掉了它）。
    if (radioAvailability !== 'available') requestPause('focus')
  }

  /** #87：失焦 → 电台自动。挂在捕获阶段：先于输入层（`InputCapture`、catch / mania 的键盘层、taiko 渲染器）在同一个 `blur` 上补发的松开，
   *  这样真人按着、自动此刻也按着的键（长条、滑条）是移交给自动，而不是先被松开、断掉。 */
  function onWindowBlurCapture(e: FocusEvent): void {
    if (radioAvailability === 'available' && isWindowBlur(e.target, window)) engageRadioAuto()
  }

  function onVisibilityChange(): void {
    if (radioAvailability === 'available') {
      if (document.hidden) engageRadioAuto()
      syncHiddenTick()
      return
    }
    if (document.hidden) requestPause('focus')
  }

  // ---- #87 隐藏的标签页：rAF 停了，音轨照走。每秒跑一次帧循环（自动在谱面时刻判定、打击音静音、到点照常结算）。----
  /** 帧循环本体（`onMount` 里起跑时赋值）。 */
  let frameLoop: ((frameTime: number) => void) | null = null
  let hiddenTickHandle: ReturnType<typeof setInterval> | null = null
  /** 这一帧是隐藏标签页的定时器跑的：追帧不设预算（一次追到音轨）。 */
  let hiddenTick = false
  function syncHiddenTick(): void {
    const want = radioArbiter !== null && frameLoop !== null && document.hidden && !cancelled
    if (want && hiddenTickHandle === null) hiddenTickHandle = setInterval(runHiddenTick, 1000)
    else if (!want && hiddenTickHandle !== null) {
      clearInterval(hiddenTickHandle)
      hiddenTickHandle = null
    }
  }
  function runHiddenTick(): void {
    if (frameLoop === null || !document.hidden || cancelled) return
    // 帧循环末尾会再排一个 rAF：先撤掉上一个，回到前台时只有一个在排。
    cancelAnimationFrame(rafHandle)
    hiddenTick = true
    try {
      frameLoop(performance.now())
    } finally {
      hiddenTick = false
    }
  }

  /** #87：电台自动驱动时 playfield 向音轨追（同观看局的 `catchUpPlayfield`；隐藏标签页的定时器一次追完）。追帧中打击音静音，渲染之后追近了才解除（`pendingSeekSuppressionRelease`）。 */
  function advanceRadioPlayfield(arb: RadioArbiter, targetMs: number): void {
    const r = radioCatchUp(arb, { fromMs: playfieldTimeMs, targetMs, hidden: document.hidden, budgetMs: hiddenTick ? Infinity : MAX_CATCH_UP_MS, samplePlayer, now: () => performance.now() })
    if (r.suppressed) pendingSeekSuppressionRelease = true
    playfieldTimeMs = r.reachedMs
  }

  // `RateMode`、`determineRateMode`、`sampleRateMode`（三簇速率 mod 的驱动规则）在 `mods/rateMode.ts`，成绩详情页的重新模拟共用同一份（30 号票）。
  // 22i：速率读这一局的设置值（`effectiveModSettings`），见 `rateMode.ts` 头注释。

  /**
   * 16c 号票：这一局 `clock.play()` 的起播时刻（谱面时间，可为负）——官方 `MasterGameplayClockContainer.findEarliestStartTime`
   * （`pinned-b11b274d` `:79-100`）：`min(0, GameplayStartTime)`、故事板最早事件、`第一个物件 − AudioLeadIn`（仅 `AudioLeadIn > 0`）三项取最小。
   * 组合规则与各模式的 `GameplayStartTime` 都在 `gameplayStartTime.ts`，这里只喂输入。首次起播与重开两处共用它。
   *
   * **同步纯计算，不得出现 `await`**（19c 的不变量：预热的 `await` 与 `clock.play()` 之间不新增让出点）。读的 `visibilityConfig`、
   * `storyboard` 都是 `$derived`，同步可读。
   *
   * 输入的出处——官方的两个"第一个物件"不是同一份，这里照官方分开取：
   * - `gameplayStartTimeMs`：`visibilityConfig.gameplayStartTimeMs`，`visibilityConfigFor` 用**烤过 mods 的 `playedBeatmap`** 算好的那一个
   *   （官方 `DrawableRuleset.Objects` 的口径：转换、加 mods 之后；osu! 读改后的 AR），不在这里再算第二遍；
   * - `firstObjectMs`：**生谱面** `beatmap.hitObjects[0]`（`beatmap` prop：解析器给出的原样，未烤 mods；官方 `working.Beatmap`，`:72,95`）；
   * - `audioLeadInMs`：生谱面的 `beatmap.general.audioLeadIn`；
   * - `storyboardEarliestMs`：本局故事板的 `earliestEventTime`，没有故事板为 null。
   */
  function startTimeMsForRun(): number {
    return findEarliestStartTimeMs({
      // `visibilityConfigFor` 恒给出数字；类型上的 null 是"调用方还没给出"，这里取官方空谱面的 `GameplayStartTime` 值 0。
      gameplayStartTimeMs: gameplayStartTimeForRun(),
      firstObjectMs: beatmap.hitObjects[0]?.time ?? null,
      audioLeadInMs: beatmap.general.audioLeadIn,
      storyboardEarliestMs: storyboard?.earliestEventTime ?? null,
    })
  }

  /** 官方 `DrawableRuleset.GameplayStartTime`（本局，烤过 mods）：起播时刻的第一项与跳过按钮共用这一个读法。 */
  function gameplayStartTimeForRun(): number {
    return visibilityConfig.gameplayStartTimeMs ?? 0
  }

  /** 16c S4b：本局的前奏跳过按钮——两处 `clock.play` 之后各调一次（首次起播与重开），同步、没有 `await`（19c 的不变量：`clock.play()` 前后不新增让出点）。
   *  官方 `Player.cs:510-513`：`SkipOverlay(DrawableRuleset.GameplayStartTime)`，`displayTime` 在它 `LoadComplete` 时取 `gameplayClock.CurrentTime`，
   *  也就是 `Reset(startClock: true)` 之后的起播值（设计报告 §6 推断第 1 条）。每次换新 `epoch`，模板里 `{#key}` 重建实例。 */
  function beginSkipRun(runStartTimeMs: number): void {
    // #198 stable：有开场倒数时，跳过落到倒数之前（wiki「Beatmap/Countdown」：有前奏的谱面，跳过直接跳到倒数；ppy/osu PR 21009 用 `goTime − 6 拍` 代替 `GameplayStartTime`）。
    // 只改跳过按钮，不改本局的起播值（`startTimeMsForRun`）：起播早于倒数的谱面（首物件很早）倒数开头会被截掉一段，见回报。
    const countdown = stableCountdown
    const gameplayStartTimeMs = countdown === null ? gameplayStartTimeForRun() : Math.min(gameplayStartTimeForRun(), countdown.skipBoundaryMs)
    skipRun = { epoch: ++skipRunEpoch, gameplayStartTimeMs, runStartTimeMs }
  }

  /**
   * 跳过按钮触发（点击或键盘，同一个出口）。官方 `Player.PerformIntroSkip`（`Player.cs:722-732`）：先把 `samplePlaybackDisabled` 置真（正在响的一次性故事板采样被
   * `DrawableStoryboardSample` 停掉），再 `Skip(false)`（`MasterGameplayClockContainer.cs:119-131`，落点规则在 `skipIntroTargetMs`），最后复位。
   * 落点走既有的 `requestSeek()`，不另开路径：判定栈前跳、打击音风暴抑制、故事板游标对齐到落点（落点之后的采样不补放）都在里面；暂停中 `AudioClock.seek`
   * 只改暂停位置，不恢复播放（裁定 A）。
   */
  function performIntroSkip(): void {
    const run = skipRun
    if (!run || !clock) return
    const target = skipIntroTargetMs({ currentTimeMs: clock.getCurrentTimeMs(), gameplayStartTimeMs: run.gameplayStartTimeMs, startTimeMs: run.runStartTimeMs })
    if (target === null) return
    storyboardSamplePlayer?.stopAll()
    meterSeekSerial += 1 // 327：跳过前奏经官方 `Seek`，误差条的线同样清（`MasterGameplayClockContainer.cs:130`）
    requestSeek(target)
  }

  /** 16c 测试专用只读钩子：把传给 `clock.play()` 的起播时刻记进 `window.__owGameplayStartTimeMs`（数值，不是函数）。
   *  首次起播与重开都会调用；没有写入口，产品代码不读它；卸载时由 `onMount` 的清理函数 `delete`，与其他 `__ow*` 钩子成对。
   *  `clock.play()` 之前没有这个属性（装配期读到 `undefined`），e2e 轮询到它是数字即可。 */
  function publishStartTimeMs(startTimeMs: number): void {
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owGameplayStartTimeMs?: number }).__owGameplayStartTimeMs = startTimeMs
    }
  }

  /** 这一局 mod 速率随谱面时刻的取值，即官方 `IApplicableToRate.ApplyToRate(time)` 的连乘：恒定与 WU / WD 按时刻取；AS 取初值
   *  （官方 `ModAdaptiveSpeed.cs:160` 的 `ApplyToRate` 就是 `rate × InitialRate`；22i：初值读这一局的设置值）。用户倍速不在里面。
   *  逐帧时刻表与 autoplay 生成器共用（官方 `OsuAutoGenerator(beatmap, mods)` 读的就是这一份，`OsuAutoGeneratorBase.cs:58-73`）。 */
  function modRateAt(mode: RateMode): (trackTimeMs: number) => number {
    if (mode.kind === 'adaptive') {
      const initialRate = adaptiveSpeedInitialRateOf(modRuleset, effectiveModSettings)
      return () => initialRate
    }
    return (trackTimeMs) => sampleRateMode(mode, trackTimeMs)
  }

  /** 装配阶段调用一次：`adaptive` 档启用 ruleset 内部的判定反馈闭环；其余两档把这一局第一时刻
   *  的速率推给 ruleset。返回值供 `clock.play()` 的 `rate` 实参使用——三档统一经
   *  `ruleset.getGameplayRate()` 读回，不在这里各自另算一遍。 */
  function primeGameplayRate(startTimeMs: number): number {
    if (!ruleset) return 1
    if (rateMode.kind === 'adaptive') ruleset.enableAdaptiveSpeed?.(adaptiveSpeedInitialRateOf(modRuleset, effectiveModSettings))
    else ruleset.setGameplayRate(sampleRateMode(rateMode, startTimeMs))
    lastAppliedClockRate = ruleset.getGameplayRate()
    return lastAppliedClockRate
  }

  /** rAF 每帧调用一次，在 `ruleset.advance()`/`replayPlayer.advanceTo()` 之前——`constant`/
   *  `windRamp` 先把这一刻算出的速率推给 ruleset（真实判定要用它填充 `HitEvent.gameplayRate`），
   *  `adaptive` 档不推（ruleset 在 `advance()`/`applyInput()` 内部自己演进），三档统一读回
   *  `ruleset.getGameplayRate()` 决定要不要重锚时钟——`AudioClock.setRate()` 本身没有"值不变就
   *  跳过"的保护，这里的 `lastAppliedClockRate` 比较就是为了不让恒定速率 mod 每帧都重锚一次。 */
  function syncGameplayRate(nowMs: number): void {
    if (!ruleset || !clock) return
    if (rateMode.kind !== 'adaptive') ruleset.setGameplayRate(sampleRateMode(rateMode, nowMs))
    const rate = ruleset.getGameplayRate()
    if (rate !== lastAppliedClockRate) {
      clock.setRate(rate)
      lastAppliedClockRate = rate
    }
  }

  /**
   * 25 号票：在**刚 `loadBeatmap()` 完成**的 `ruleset` 上挂"录制"或"回放/autoplay 播放"其中
   * 一路——`onMount` 首次装配与 `requestRestart()` 重开都要做这同一件事，抽成一个函数避免两处
   * 分叉。先清掉上一轮的补丁/播放器引用（`requestRestart` 场景下上一个 `ruleset` 已经
   * `dispose()`，补丁本身没有意义了，但显式 `restore()` 是 `patch.ts` 明确要求的收尾动作）。
   *
   * **录制与播放/autoplay 互斥**（`isWatching` 已经在 props 派生阶段把两者分岔）：真人游玩时
   * `recordingPatch` 补在 `ruleset.applyInput` 本身上，对 taiko/catch 各自的输入自挂管线透明生效
   * （见 `patch.ts` 头注释）；重看/autoplay 时改用 `attachPlaybackPatch` 静音真实输入，
   * `ReplayPlayer` 通过 `originalApplyInput` 绕开静音直接喂帧。
   *
   * 23b 号票：同时在这里判定这一局该走哪一档速率模式（`determineRateMode`）——放在这个函数而不是
   * 单独一处调用，理由与上面完全一样：`onMount`/`requestRestart` 都要做同一件事。
   */
  /**
   * 28b 号票：把 `RulesetSoundEvent`（`src/modes/types.ts`）转发给 `SamplePlayer`——本组件是
   * 唯一同时知道"具体模式 ruleset"与"打击音播放引擎"两者存在的地方（见 `types.ts`
   * `RulesetSoundListener` 文档"两者都存在、把它们接在一起的地方"）。`kind:'judgement'`
   * （osu!/catch 真正命中 + 四模式断连音真值表检查）走 `onJudgement`；`kind:'press'`
   * （taiko/mania 按键驱动的鼓面/列反馈音）走 `playWhiffSamples`（独立的 6 槽轮转池，
   * 见 `SamplePlayer.ts` 类头注释"两套并发限流"）。 */
  function handleRulesetSound(event: RulesetSoundEvent): void {
    // 28b-fix 号：`kind:'loop'` 每帧都会 emit（见 `RulesetSoundEvent` 文档"状态而非事件"）——不
    // 记进这份诊断日志（日志本来就只服务"发生过哪些一次性事件"这个问题,逐帧灌入会把
    // `HIT_SOUND_LOG_MAX_ENTRIES` 环形缓冲区在几帧内全部冲成同一个 id 的循环音状态,冲掉真正的
    // judgement/press 记录）,直接转发给 `SamplePlayer.setLoopState` 后提前返回。
    if (event.kind === 'loop') {
      samplePlayer.setLoopState(event.loopId!, {
        active: event.active ?? false,
        samples: event.samples,
        position: event.position,
        // 28c-A 号：转盘 spinnerspin 的频率调制/音量淡入淡出——见 `RulesetSoundEvent` 文档。
        frequencyRatio: event.frequencyRatio,
        fadeInMs: event.fadeInMs,
        fadeOutMs: event.fadeOutMs,
      })
      return
    }

    // 28b-fix 号：opus 核实指出这个日志在正常游玩中无限增长（只 push、从不清空）——加一个环形
    // 上限，超过丢最旧的一条。测试只关心"最近发生过什么"，不需要整局历史；真实游玩里这个数组
    // 本来就只有 `__owHitSoundLog` 存在时（下方 `onMount` 只在测试专用钩子已经预置好的情况下才
    // 初始化——见该处注释）才会被写,但上限本身与"是不是在测试"无关,防的是"测试自己忘记清空、
    // 跑很长的谱面把内存吃穿"这类问题。
    const log = __OW_TEST_HOOKS__
      ? (
          window as unknown as {
            __owHitSoundLog?: Array<{ kind: 'judgement' | 'press' | 'oneshot'; sampleNames: string[]; position: number }>
          }
        ).__owHitSoundLog
      : undefined
    if (__OW_TEST_HOOKS__ && log) {
      log.push({ kind: event.kind, sampleNames: event.samples.map((s) => s.name), position: event.position })
      if (log.length > HIT_SOUND_LOG_MAX_ENTRIES) log.splice(0, log.length - HIT_SOUND_LOG_MAX_ENTRIES)
    }

    if (event.kind === 'judgement') {
      if (!event.result) return
      samplePlayer.onJudgement(event.result, { position: event.position, samples: event.samples })
    } else {
      // 28c-A 号：`kind:'press'`（taiko/mania 按键反馈）与新增的 `kind:'oneshot'`（osu! 转盘
      // spinnerbonus-max,与任何判定/按键都无关的一次性效果音）共用同一条转发——两者对
      // `SamplePlayer` 而言都只是"现在起播一路互不影响的一次性采样",走独立的 6 槽轮转池,
      // 不需要按 kind 分叉处理。28c-B 号：`flushChannel`/`channel`/`randomPanJitter`
      // 只有 taiko 的 `kind:'press'` 事件会带,`kind:'oneshot'` 恒 `undefined`,行为不变。
      if (event.flushChannel) samplePlayer.flushChannel(event.flushChannel)
      samplePlayer.playWhiffSamples(event.samples, { position: event.position, channel: event.channel, randomPanJitter: event.randomPanJitter })
    }
  }

  function armRulesetForRun(): void {
    if (!ruleset) return
    keyCounterStore.reset() // 一局重开/退出时清零——见 `KeyCounterStore.reset()` 头注释。
    ruleset.setSoundListener(handleRulesetSound)
    ruleset.setInputListener(handleRulesetInput) // 25e：按键视觉与按键计数的唯一入口，见 `handleRulesetInput`
    // 28b 号票：断连音"本局是否已经响过"状态在每次装配/重开时重置——`setBeatmap()`（`onMount`
    // 只调一次，见下方"28b 号票接线"一节）已经在首次装配时做过一次等价的事,这里对首次装配是
    // 无害的重复,对 `requestRestart()` 才是真正需要的那一次（谱面归档不变，不需要重新
    // `setBeatmap`，只需要断连音状态归零，见 `SamplePlayer.resetAttempt` 头注释）。
    samplePlayer.resetAttempt()
    recordingPatch?.restore()
    recordingPatch = null
    radioArbiter = null // #87：裁决就是录制补丁（`recordingPatch`），上面已经取下
    radioJudgements = []
    radioAutoState = null
    playbackPatch?.restore()
    playbackPatch = null
    replayPlayer = null
    recorder = null
    savedFailure = null // 21b-2：新的一局，上一局保存下来的失败成绩不再属于它
    watchSavedPending = false
    rateMode = determineRateMode(effectiveMods, playedBeatmap, effectiveModSettings)
    accuracyChallengeSettings = effectiveMods.includes('AC') ? normalizeAccuracyChallengeSettings(accuracyChallengeSettingsOf(modRuleset, effectiveModSettings)) : null

    if (isWatching) {
      const frames = replay ? replay.frames : generateAutoplayFrames(playMode, ruleset, modRateAt(rateMode))
      playbackPatch = attachPlaybackPatch(ruleset)
      replayPlayer = new ReplayPlayer(frames, playbackPatch.originalApplyInput)
      stepFrameTimes = buildWatchStepFrameTimes(frames)
    } else {
      stepFrameTimes = []
      recorder = createReplayRecorder(playMode, effectiveMods, effectiveModSettings, recorderConverterVersion(playMode))
      const shouldAccept = () => playState === 'playing' && screenHotkeysEnabled()
      if (radioAvailability === 'available') {
        // #87：漫游的实况局由裁决取代录制补丁：两路（真人、自动）真正施加的输入都录进同一份回放。自动的帧开局生成一次（同观看局的 autoplay）。
        radioArbiter = attachRadioArbiter(ruleset, {
          mode: beatmap.general.mode,
          frames: generateAutoplayFrames(beatmap.general.mode, ruleset, modRateAt(rateMode)),
          onApplied: recorder.record,
          shouldAccept,
          onStateChange: (state) => {
            radioAutoState = state
            if (state !== 'auto') resetRadioPlaybackRate()
          },
        })
        recordingPatch = radioArbiter
        radioAutoState = radioArbiter.state
      } else recordingPatch = attachRecordingPatch(ruleset, recorder.record, shouldAccept)
    }

    setUpMutedMod()
    setUpAutopilotMod()
    setUpRelaxMod()
    setUpInputBlockingMod()
  }

  /**
   * 24b 号票：MU——**四模式通用**（`mutedVolume.ts` 头注释：官方四个子类没有覆写任何方法）。
   * **重看/autoplay 时不生效**：官方 `ApplyToScoreProcessor`/`ApplyToDrawableRuleset` 只在真局
   * 挂载，`isWatching` 分支里的 `ScoreProcessor`/`DrawableRuleset` 从未创建过（本仓没有对应概念），
   * 而且重看不应该重新静音已经录制好的一局——只在真人游玩（`!isWatching`）时挂。
   * 22i：设置值读这一局的选中集合（`modSettingsConsumers.ts` 的 `mutedSettingsOf`），再经 `normalizeMutedSettings` 钳位。
   */
  function setUpMutedMod(): void {
    metronomeState = null
    lastMutedComboApplied = -1
    lastMutedVolumes = { trackVolume: 1, metronomeVolume: 0 }
    // 归位——避免上一局（若也开了 MU）留下的静音状态残留到这一局开头。
    clock?.setVolume(1)
    samplePlayer.setHitSoundDimGain(1)

    if (isWatching || !effectiveMods.includes('MU')) {
      mutedSettings = null
      return
    }
    mutedSettings = normalizeMutedSettings(mutedSettingsOf(modRuleset, effectiveModSettings))
    if (mutedSettings.enableMetronome) metronomeState = createMetronomeState()
    applyMutedVolumesForCombo(0)
  }

  /** combo 变化时调用一次（`armRulesetForRun` 里传 0 做初值）——逐字对应
   *  `ApplyToScoreProcessor` 的 `currentCombo.BindValueChanged`（`ModMuted.cs:82-93`）：
   *  `mainVolumeAdjust` 同时喂进 track（恒定）与打击音总线（`AffectsHitSounds` 时），
   *  `metronomeVolumeAdjust` 只喂节拍器总线。两者都走同一条 500ms OutQuint 曲线。 */
  function applyMutedVolumesForCombo(combo: number): void {
    if (!mutedSettings || combo === lastMutedComboApplied) return
    lastMutedComboApplied = combo
    const target = computeMutedVolumes(combo, mutedSettings)
    const trackCurve = buildMutedVolumeCurve(lastMutedVolumes.trackVolume, target.trackVolume)
    clock?.rampVolumeToCurve(trackCurve, MUTED_TRANSITION_DURATION_MS)
    if (mutedSettings.affectsHitSounds) {
      samplePlayer.setHitSoundDimGainCurve(buildMutedVolumeCurve(lastMutedVolumes.trackVolume, target.trackVolume), MUTED_TRANSITION_DURATION_MS)
    }
    if (mutedSettings.enableMetronome) {
      samplePlayer.setMetronomeGainCurve(buildMutedVolumeCurve(lastMutedVolumes.metronomeVolume, target.metronomeVolume), MUTED_TRANSITION_DURATION_MS)
    }
    lastMutedVolumes = target
  }

  /** 24f：预热节拍器点击音的解码，返回的 promise **永不 reject**（失败时 `console.warn` 原因与谱面，然后照常放行）。
   *  `SamplePlayer.playMetronomeClick` 只有在 buffer 已经解码好时才在调用当场同步 `start(when)`——开局第一帧如果
   *  渲染很久，异步续体里的 `start(when)` 会被推迟到渲染之后，`when` 早已过去，第一拍迟到。所以：
   *  开局与重开都在 `armRulesetForRun()` 之后立刻发起，并在 `clock.play()` 之前 `await` 它——与官方一致
   *  （`MetronomeBeat.cs:27` 的音效在构造时作为可绘制子节点随游玩屏加载，起播发生在加载完成之后）。
   *  通常 promise 在创建 Pixi 应用与渲染器的几个 `await` 期间早已完成，这里的 `await` 不增加起播延迟。
   *  解码失败时不阻塞开局：节拍器退回反应式路径（`playMetronomeClick` 的异步冷路径），不静默吞掉原因。 */
  function warmMutedMetronome(): Promise<void> {
    if (!metronomeState || !mutedSettings?.enableMetronome) return Promise.resolve()
    return samplePlayer.warmMetronomeClick().catch((reason: unknown) => {
      console.warn(`MU metronome click warm-up failed, falling back to the reactive path (beatmap: ${beatmap.metadata.artist} - ${beatmap.metadata.title} [${beatmap.metadata.version}], BeatmapID ${beatmap.metadata.beatmapId})`, reason)
    })
  }

  /** 19c：预热本局会用到的全部打击音采样的解码，返回的 promise **永不 reject**（失败时 `console.warn` 谱面与失败的采样名、原因，
   *  然后照常放行，与 `warmMutedMetronome` 同一约定）。
   *
   *  没有它时，每个采样在**本局第一次判定发声时**才第一次 `decodeAudioData`（`SamplePlayer` 的解码是懒的）。官方在 load 阶段就把本局
   *  的采样池建好（`Playfield.preloadSamples`，`Playfield.cs:308-319`），之后第一次发声不付初始化成本。起播与重开都在
   *  `armRulesetForRun()` 之后立刻发起（此时 `setBeatmap`、谱面皮肤层、`setUseBeatmapSamples` 都已就位，主音轨也已解码完，
   *  打击音解码不会排在音轨解码后面），并在 `clock.play()` 之前 `await`（见两处调用点）。采样集合见 `enumerateRunSamples`。
   *  重开时缓冲早已在缓存里，这里的 `await` 立即完成。 */
  function warmRunHitSamples(): Promise<void> {
    return samplePlayer.warmRunSamples(enumerateRunSamples(playedBeatmap.hitObjects, sampleRulesetOf(playMode))).catch((reason: unknown) => {
      console.warn(`Hit sample warm-up failed, these samples fall back to decoding on their first playback (beatmap: ${beatmap.metadata.artist} - ${beatmap.metadata.title} [${beatmap.metadata.version}], BeatmapID ${beatmap.metadata.beatmapId})`, reason)
    })
  }

  /** 37c（D177）：故事板采样随故事板一起在加载期解码（官方 `DrawableStoryboardSample` 在 BDL 里取样），第一次触发不等解码。
   *  `StoryboardSamplePlayer.warm` 自己吞失败并留告警，永不 reject。 */
  function warmStoryboardSamples(): Promise<void> {
    return storyboardSamplePlayer ? storyboardSamplePlayer.warm(storyboardSamples) : Promise.resolve()
  }

  /** 21b-1：开局预热失败音效的解码（`SamplePlayer.warmFailSound`，与打击音并排）。失败瞬间就不必等解码。失败只影响这一个音，所以单独报警，
   *  不混进 `warmRunHitSamples` 的消息。与打击音一样永不 reject；解码失败的结果留在缓存里，这一局失败时不发失败音效（与 `warmRunSamples` 的约定一致）。 */
  function warmRunFailSound(): Promise<void> {
    return samplePlayer.warmFailSound().catch((reason: unknown) => {
      console.warn(`Fail sound warm-up failed, this run will not play the fail sound (beatmap: ${beatmap.metadata.artist} - ${beatmap.metadata.title} [${beatmap.metadata.version}], BeatmapID ${beatmap.metadata.beatmapId})`, reason)
    })
  }

  /** 每帧调用一次（`metronomeState` 非 null 时）——`playedBeatmap.hitObjects[0]` 不存在
   *  （空谱面）时跳过，官方构造 `MetronomeBeat` 本来就需要 `HitObjects.First()`。 */
  function advanceMutedMetronome(nowMs: number): void {
    if (!metronomeState || !mutedSettings?.enableMetronome) return
    const firstHit = playedBeatmap.hitObjects[0]
    if (!firstHit) return
    const timingPoint = playedBeatmap.controlPoints.timingPointAt(nowMs)
    const event = advanceMetronome(metronomeState, timingPoint, firstHit.time, nowMs, clock?.outputLatencyMs ?? 0, clock?.currentRate ?? 1)
    if (event) samplePlayer.playMetronomeClick(event.pitchMultiplier, clock?.contextTimeAtTrackTime(event.boundaryTrackTimeMs) ?? null, event.boundaryTrackTimeMs)
  }

  /**
   * 24b 号票：AP——仅 osu!（`autopilotCursor.ts` 头注释）。重看/autoplay 时不生效——官方
   * `ApplyToDrawableRuleset` 的 `AllowUserCursorMovement = false` 只在真局挂，重看本来就没有
   * "玩家鼠标"这个输入源。`frames` 直接复用既有的 `generateAutoplayFrames`（票面红线："不要另写
   * 一个生成器"）——把它的 `down`/`move`/`up` 帧原样投影成纯坐标序列，`advanceAutopilotFrame`
   * 的"最近帧"算法与官方一样不关心帧的按键语义，只关心坐标与时间。
   */
  function setUpAutopilotMod(): void {
    autopilotState = null
    autopilotFrames = []
    autopilotCursorPos = null
    if (isWatching || playMode !== 'osu' || !effectiveMods.includes('AP') || !ruleset) return
    autopilotState = createAutopilotCursorState()
    autopilotFrames = generateAutoplayFrames('osu', ruleset, modRateAt(rateMode)).map((f) => {
      const action = f.action as OsuInputEvent
      return { time: f.timeMs, x: action.x, y: action.y }
    })
  }

  /** 22g：RX——仅 osu! 实况（回放里点击已经记在帧里，官方 `OsuModRelax.cs:75-76` 回放不再自己点；taiko 与 catch 的 RX 在各自 ruleset 里，不在这里）。 */
  function setUpRelaxMod(): void {
    relaxState = null
    relaxCursor = null
    if (isWatching || playMode !== 'osu' || !effectiveMods.includes('RX') || !ruleset) return
    // #158：Perfect Timing 读这一局的设置（`relaxPerfectTimingOf`）。
    relaxState = new OsuRelax({ perfectTiming: relaxPerfectTimingOf(modRuleset, effectiveModSettings) })
  }

  /** 每帧调用一次（`relaxState` 非 null 时，且在 `ruleset.advance` 之后）：问 ruleset 此刻要不要点击 / 按住，把状态机给出的按键事件喂回 `applyInput`
   *  （经录制补丁，回放里就有这些点击）。光标位置还没有（玩家一次都没动过鼠标）就什么也不做。 */
  function advanceRelaxMod(nowMs: number): void {
    if (!relaxState || !relaxCursor || !ruleset) return
    const osu = ruleset as unknown as OsuRuleset
    for (const event of relaxState.step(nowMs, relaxCursor, (t, x, y, perfectTiming) => osu.relaxProbe(t, x, y, perfectTiming))) ruleset.applyInput(event)
  }

  /** 每帧调用一次（`autopilotState` 非 null 时）——推进光标、把新位置当作一次 `'move'` 输入喂给
   *  ruleset（驱动滑条跟踪/转盘判定），镜像官方"每帧用 `MousePositionAbsoluteInput` 移动光标"。 */
  function advanceAutopilotMod(nowMs: number): void {
    if (!autopilotState || !ruleset) return
    const pos = advanceAutopilotFrame(autopilotState, autopilotFrames, nowMs)
    if (pos === null) return
    autopilotCursorPos = pos
    ruleset.applyInput({ x: pos.x, y: pos.y, timeMs: nowMs, kind: 'move' } satisfies OsuInputEvent)
  }

  /**
   * 24b 号票：AL/SG——仅 osu!（`inputBlockingGate.ts` 头注释）。重看/autoplay 时不生效
   * （官方 `InputInterceptor` 只加在真局的 `KeyBindingInputManager` 上，重看没有真实按键要拦）。
   * 两者互斥（同一局不能既 AL 又 SG，`IncompatibleMods` 未在这里重复校验——由选歌页 mod 面板
   * 的互斥组负责，本函数只按"哪个 acronym 出现在 `effectiveMods` 里"分派）。
   * 非游玩时段的边界用**未烤 HR/EZ 的原始难度算出的 OD**——`getValidJudgementTime` 用的是
   * `hitObject.HitWindows`，那是烤过 mods 之后（`playedBeatmap`）的真实判定窗，与 22b 号票
   * "判定窗必须用烤过的难度"同一条理由。
   */
  function setUpInputBlockingMod(): void {
    inputBlockingGate = null
    lastTrackTimeMsForGate = -Infinity
    if (isWatching || playMode !== 'osu') return
    const hasAL = effectiveMods.includes('AL')
    const hasSG = effectiveMods.includes('SG')
    if (!hasAL && !hasSG) return
    const mehWindowMs = odToHitWindows(playedBeatmap.difficulty.overallDifficulty).meh
    const objectTimes = playedBeatmap.hitObjects.map((h) => h.time)
    const periods = buildNonGameplayPeriods(objectTimes, playedBeatmap.breaks, mehWindowMs)
    inputBlockingGate = hasAL ? createAlternateGate(periods) : createSingleTapGate(periods)
  }

  /**
   * 24b 号票：SG——taiko（`taikoSingleTapGate.ts` 头注释：taiko 与 osu 不共享基类/语义）。
   * 必须在 `renderer` 已经装配好之后调用（`setTaikoSingleTapGate` 要转型出
   * `TaikoPlayfieldRenderer`），因此不放进 `armRulesetForRun()`（那时 `renderer` 还是上一局的
   * 或者 `null`）——两处调用点见 `requestRestart()` 与 `setBeatmap()`（renderer 创建之后）。
   * 非游玩时段边界用 **Ok** 窗口（taiko 没有 Meh 档，见模块头注释），来自烤过 mods 的
   * `playedBeatmap` OD——与 osu AL/SG 那条"必须用烤过的难度"同一条理由（22b 号票）。
   */
  function setUpTaikoSingleTapMod(): void {
    if (!renderer) return
    if (isWatching || playMode !== 'taiko' || !effectiveMods.includes('SG')) {
      setTaikoSingleTapGate(playMode, renderer, null)
      return
    }
    const okWindowMs = odToTaikoHitWindows(playedBeatmap.difficulty.overallDifficulty).ok
    const objectTimes = playedBeatmap.hitObjects.map((h) => h.time)
    const periods = buildTaikoNonGameplayPeriods(objectTimes, playedBeatmap.breaks, okWindowMs)
    setTaikoSingleTapGate(playMode, renderer, createTaikoSingleTapGate(periods))
  }

  /**
   * 16d：重开（暂停与失败菜单的「重试」、按住 `quickRetry`、失败即重开）。官方 `Player.Restart` 不在原地重建：先出栈、退回 `PlayerLoader`，由它新建一个 `Player`
   * （`Player.cs:769-784`、`PlayerLoader.cs:393-409,549-611`）。本组件也一样：只发 `restart` 事件，状态机进 `restarting`（`canRestartFrom` 守卫），
   * 效果 `restartRun` / `quickRestartRun` 到 `handOffRestart`，由 App 挂过渡屏与新的一局。
   */
  function requestRestart(quick: boolean): void {
    dispatch({ type: 'restart', quick })
  }

  /** 49f：这一局是以重开的移交收场的（`handOffRestart`）。卸载时据此决定要不要释放 `playTrackCache`：重开把缓存留给下一局，其余（退出、结算、取消装配、换局）释放。 */
  let restartHandedOff = false
  /** 105：这一局是通关进结算页收场的（`finishRun` 交给 `onFinish`）。结算页的「重试」还要用同一首音轨的解码 / 伸缩结果，所以卸载时同样不释放；离开结算页由 `App` 释放。 */
  let finishedToResults = false

  /**
   * 16d：重开的移交。官方 `Player.Restart` 的这一步：先停音乐（`musicController.Stop()`，「重开时音轨要么已经停了要么音量为零」），旧一局的声音停掉；
   * 之后交给过渡屏（`PrepareLoaderForRestart`）。本组件此后一直停在 `restarting`（所有输入、暂停、重开都被状态机吃掉），画面停在最后一帧，等 App 把它卸载
   * （普通重开 250 ms 之后，对应官方旧 Player 的 `FadeOut(250)`；快速重开立刻，`skipExitTransition`）。重开音效由新过渡屏挂载时播（官方在 `OnResuming`）。
   */
  function handOffRestart(quick: boolean): void {
    restartHandedOff = true // 49f：卸载时不释放解码 / 伸缩缓存，留给紧接着的新一局
    submitOffsetPoint() // 09b：重开也是离开这一局
    stopLiveFailSound()
    stopReplayFailSound()
    samplePlayer.stopAllLoops()
    storyboardSamplePlayer?.stopAll()
    clock?.pause()
    clockIsPlaying = false
    onRestart?.(quick)
  }

  /**
   * 26 号票：seek 的机制本体——**界面**（拖动条、快进快退按钮，什么时候允许调用它）是 27 号票
   * 的范围，本函数只做"时钟跳变 + 判定回退 + 不产生打击音风暴"这三件事。调用点：跳过前奏（`performIntroSkip`），
   * 以及观看控制面的 `requestWatchSeek`（进度条、±1 / ±10 秒、逐帧、方向键，见"27 号票接线"一节）。
   *
   * 步骤固定：
   *   1. `samplePlayer.setSuppressed(true)`——`ruleset.seekTo()` 内部的 `advance()` 会一次性
   *      把 (原进度, targetMs] 或撤销 (targetMs, 原进度] 区间内的物件判定,如果不静音，紧接着的
   *      下一帧渲染会把这批"批量新增的判定"误当成"这一帧真实发生的判定"而成串播放打击音——
   *      这正是验收条第 3 条"seek 过程中不产生打击音风暴"要防的场景。
   *   2/3. 判定回退/前推——**按方向分支，见下方"前跳且挂着回放/autoplay"的特殊处理**：
   *      - 倒放（或没有 `replayPlayer`）：`ruleset.seekTo(targetMs)`（`JudgementStack` LIFO 回退 +
   *        单次 `advance()` 重新推导，成本只随被撤销的判定条目数变化，票面验收条第 2 条）,随后
   *        `replayPlayer?.seekTo(targetMs)` 让 `ReplayPlayer` 自己的帧游标同步归位（否则之后再
   *        前进会漏喂 (targetMs, 原游标位置] 区间的帧，见 `player.ts` 头注释）。
   *      - **前跳且 `replayPlayer` 非空**（2026-09-13 review 补的修复）：**不能**走
   *        `ruleset.seekTo(targetMs)`——它内部只是单次 `advance(targetMs)`，会把 (原进度,
   *        targetMs] 整段当成"没有任何输入"直接判 miss，但这段区间在回放/autoplay 里其实有真实
   *        的帧数据。官方 `FrameStabilityContainer` 在 `hasReplayAttached` 时同样是"真的跑过中间
   *        帧的 Update"（逐步 catch-up，见票面头两段），不是打包跳过。27-3d 起这里只跳音轨，
   *        playfield（`playfieldTimeMs`）留在原处，由帧循环的 `catchUpPlayfield` 每帧至多 10 ms 去追：
   *        `replayPlayer.advanceTo(ruleset, 每一步)` 把区间内真正排定的帧依次喂进去,
   *        跟正常播放到这个位置产生完全相同的判定序列,自己的游标也在这个过程里自然前移到位
   *        （不需要再调用 `replayPlayer.seekTo`）。方向按 `playfieldTimeMs` 判。`ruleset.seekTo` 的 `popAbove` 对"前跳"这个
   *        方向恒是 no-op（栈里只有 `judgedAtMs<=` 原进度的条目，不会有任何一条大于 `targetMs`
   *        更大的原进度)，跳过整个 `seekTo` 不会漏掉任何该撤销的判定，也不会漏掉任何 per-mode
   *        的连续状态重算（那些重算只在"确实有条目被弹栈"时才有意义，见各 `Ruleset.seekTo` 头
   *        注释)。
   *   4. `clock.seek(targetMs)`——**不是** `clock.play()`：本票新增的 `AudioClock.seek()`
   *      按当前播放/暂停状态分支（播放中等价于重新 `play()`；暂停中只重写定格的时间，不出声、
   *      不把 `playState` 悄悄改成"播放中"）。这是暂停后拖动预览这条主场景要求的行为——观看时
   *      回放暂停（`playState === 'replayPaused'`）下拖进度条、逐帧都会调用本函数；如果这里改用 `clock.play()`，
   *      会静默开始出声，且之后真正点"继续"时 `resumeClock` 效果调用的 `clock.resume()`
   *      读的是 `pausedTrackTimeMs`（`play()` 从不写这个字段），会跳回 seek 之前的旧位置，
   *      把这次 seek 丢弃——见 `AudioClock.seek()` 头注释。
   *   5. `trackTimeMs`/`scoreState` 立即同步一次，不等下一帧 rAF——否则 HUD 会短暂展示跳变前的
   *      旧读数。
   *   6. `samplePlayer.setSuppressed(false)`——恢复正常打击音。
   *
   * 不处理"是否允许在当前 `playState` 下 seek"——由调用方决定（观看控制面的判据是 `watchSeekAllowed()`），
   * 本函数对 `playState` 无感知。
   *
   * 26b 号票：编排本体已经抽成 `./gameplaySeek.ts` 的 `performSeek()`（可单测,覆盖倒放/前跳挂
   * 回放/暂停态三条分支），本函数现在只做"从组件 `$state` 读入参、把返回值写回 `$state`"这一层
   * 胶水,不再自己判断方向分支。
   */
  function requestSeek(targetMs: number, feedsForward = false): RequestSeekResult | null {
    const result = performSeek(
      // 48l：挂着回放往回 seek 时，按键计数器随回放游标退回落点。#121：电台自动在手的前跳同挂着回放（`feedsForward`，见 `radioSeek`）。
      { clock, ruleset, replayPlayer, feedsForward, samplePlayer, currentPlayfieldTimeMs: playfieldTimeMs, keyCounter: keyCounterStore },
      targetMs,
    )
    if (!result) return null
    // 327：观看（回放与自动播放，`replayPlayer` 只在观看时有）里每一次 seek 清误差条的线与攒着的判定，同官方 `HitErrorMeter.cs:45-46` 的 `OnSeek += Clear`（前跳落点在追帧里，判定要攒到追上）。
    // 普通游玩里能走到这里的只有跳过前奏（它在 `performIntroSkip` 里另外递增）和测试钩子 `__owRequestSeek`；钩子的 seek 不清，`07b-hud-argon` 的误差条用例依赖这一点。
    if (replayPlayer !== null) meterSeekSerial += 1
    // 27-2：seek 作废扫频斜坡（`AudioClock.seek`：播放中等价于 `play`，暂停中只改定格值），回放失败扫频据此在下一帧重排。
    clockGeneration += 1
    lastAppliedClockRate = result.lastAppliedClockRate
    trackTimeMs = result.trackTimeMs
    playfieldTimeMs = result.playfieldTimeMs
    scoreState = result.scoreState
    // 不在这里直接解除静音——见 `pendingSeekSuppressionRelease` 字段头注释，真正的解除点是
    // `loop()` 里 `pixiApp.render()` 之后、且 playfield 已不在追帧中（落后不超过 200 ms，官方 `IsCatchingUp`），
    // 这样"seek 与追帧批量产生的判定"不会被渲染循环当成"这一帧真实发生的判定"而放出打击音。
    pendingSeekSuppressionRelease = result.pendingSeekSuppressionRelease
    // 36b 号票（票面验收第 3 条）：seek 必须让故事板采样游标跟着跳,不能让它停在 seek 前的位置——
    // 否则下一次正向推进会把 seek 跨过的整段区间当成"这一帧新触发"一次性补放出来。见
    // `gameplayStoryboardAudio.ts` 头注释。
    resetStoryboardAudioCursor(storyboardAudioCursor, result.trackTimeMs)
    // 66：ruleset 的时间线真的被搬到了落点时，同一个同步调用栈里通知渲染器（光标层当场按落点重置）：seek 之后、下一帧之前到达的按下才不会被下一帧才发现的跳变清掉
    // （闪红、涟漪、放大按自己的时刻生效）。回放前跳靠追帧、不搬 ruleset，不通知，光标层照旧走帧内跳变检测。
    if (result.rulesetMoved && ruleset) renderer?.onSeek?.(ruleset, result.trackTimeMs)
    // 21c 号票：镜像官方 `!ScoreProcessor.HasCompleted.Value`（`Player.cs:818-824`）——
    // seek 到已排队等结算之前的时刻会让 `ruleset.isComplete()` 翻回 false，取消已排队的结算延迟、
    // 回到 `playing` 继续游玩。不改 `gameplaySeek.ts`（不在本票文件所有权内）——这里只是在拿到
    // seek 结果之后追加一次状态机检查。
    if (playState === 'resultsPending' && ruleset && !ruleset.isComplete()) dispatch({ type: 'incomplete' })
    return result
  }

  /**
   * 27-3d：playfield 向音轨追（官方 `FrameStabilityContainer.UpdateSubTree`，`:113-131`；步长与预算见 `gameplaySeek.ts` 的 `catchUp`）。
   * 只在挂着回放时用：实况没有可补喂的帧，`ruleset.advance(nowMs)` 照旧一次到位。`budgetMs` 是这一帧的追帧预算：帧循环给
   * `MAX_CATCH_UP_MS`，测试钩子 `__owRequestSeek` 给 `Infinity`（一次追完）。
   */
  function catchUpPlayfield(targetMs: number, budgetMs: number): void {
    const rs = ruleset
    const rp = replayPlayer
    if (!rs || !rp) return
    const fromMs = playfieldTimeMs
    const r = catchUp((t) => rp.advanceTo(rs, t), fromMs, targetMs, budgetMs, () => performance.now())
    playfieldTimeMs = r.reachedMs
    if (targetMs - fromMs > CATCHING_UP_THRESHOLD_MS || r.reachedMs < targetMs) {
      catchUpLog.push({ elapsedMs: r.elapsedMs, steps: r.steps, behindMs: targetMs - fromMs, atMs: performance.now() })
      if (catchUpLog.length > HIT_SOUND_LOG_MAX_ENTRIES) catchUpLog.splice(0, catchUpLog.length - HIT_SOUND_LOG_MAX_ENTRIES)
    }
  }

  /** 27-2：停掉回放失败的音效（倒放、离开、重开）。句柄 `stop()` 多次调用无害。 */
  function stopReplayFailSound(): void {
    replayFailSoundHandle?.stop()
    replayFailSoundHandle = null
  }

  /** 27-2：「前往结算」（`ReplayPlayer.cs:132-141`）。 */
  function requestReplayGoToResults(): void {
    dispatch({ type: 'replayGoToResults' })
  }

  // ---- 27 号票接线：观看控制面（27-3）----
  //
  // 入口三类，最后都落到同一组函数上：
  //   - 键位（`handleWatchKeydown` / `handleWatchPointerdown`）：`watchKeys.ts` 解析改键表的 replay 一类；
  //     按住时的系统重复键照官方代码路径，只有快进与 Ctrl+H 不接受（`watchActionAcceptsRepeat`，第一阶段审查裁定 5）。
  //   - 回放面板（`WatchControls.svelte`）：±1 / ±10 秒、逐帧、暂停钮、倍速滑块。
  //   - 进度条（`WatchProgress.svelte`）：点击与拖动。
  // seek 一律走 `requestSeek()`（26 号票的机制本体），这里只算目标时刻、决定什么状态下允许。
  // 暂停走状态机的 `replayTogglePause` / `replayPause`（只停走时钟，不弹暂停菜单，裁定 7）。

  const WATCH_COMMAND_LOG_MAX_ENTRIES = HIT_SOUND_LOG_MAX_ENTRIES

  function logWatchCommand(command: string): void {
    watchCommandLog.push({ command, atMs: performance.now(), trackTimeMs })
    if (watchCommandLog.length > WATCH_COMMAND_LOG_MAX_ENTRIES) watchCommandLog.splice(0, watchCommandLog.length - WATCH_COMMAND_LOG_MAX_ENTRIES)
  }

  /** 观看中能 seek 的状态：在走、回放暂停、等结算（往回 seek 会取消结算，见 `requestSeek`）。装配中与已离开时没有时钟可跳。 */
  function watchSeekAllowed(): boolean {
    return isWatching && (playState === 'playing' || playState === 'replayPaused' || playState === 'resultsPending')
  }

  function requestWatchSeek(targetMs: number): void {
    // #121 / #170：漫游实况局电台自动在手时，观看控制面（方向键、Shift、进度条、回放面板的 ±1 / ±10 秒）的 seek 落到 `radioSeek`。
    if (radioSeekAllowed()) {
      radioEverSeeked = true
      radioSeek(targetMs)
      return
    }
    if (!watchSeekAllowed()) return
    requestSeek(targetMs)
  }

  /** 官方 `SeekInDirection`（`ReplayPlayer.cs:223-228`）：钳到 [0, 最后一个物件的结束时刻]。 */
  function seekInDirection(amountSeconds: number): void {
    requestWatchSeek(seekTargetMs(trackTimeMs, amountSeconds, menuPlayableBounds.endMs))
  }

  /** 官方 `StepFrame`（`ReplayPlayer.cs:208-221`）：先停钟（没有帧也停），再跳到相邻的一帧。帧取合成的时刻表（裁定 4）。 */
  function stepFrame(direction: 1 | -1): void {
    if (!watchSeekAllowed()) return
    dispatch({ type: 'replayPause' })
    const target = stepTargetMs(stepFrameTimes, trackTimeMs, direction)
    if (target !== null) requestWatchSeek(target)
  }

  function setUserPlaybackRate(rate: number): void {
    userRate = clampUserRate(rate)
    clock?.setUserRate(userRate)
  }

  function releaseFastForward(): void {
    const restored = fastForward.release()
    if (restored !== null) setUserPlaybackRate(restored)
  }

  function performWatchAction(action: WatchAction): void {
    logWatchCommand(action)
    switch (action) {
      case 'togglePauseReplay':
        dispatch({ type: 'replayTogglePause' })
        break
      case 'fastForwardReplay':
        setUserPlaybackRate(fastForward.press(userRate))
        break
      case 'seekReplayBackward':
        seekInDirection(keyboardSeekAmount(-1, userRate))
        break
      case 'seekReplayForward':
        seekInDirection(keyboardSeekAmount(1, userRate))
        break
      case 'stepReplayBackward':
        stepFrame(-1)
        break
      case 'stepReplayForward':
        stepFrame(1)
        break
      case 'toggleReplaySettings':
        // 47s：CN 局里什么也不做、设置也不翻。官方 Ctrl+H 由 `ReplayOverlay.OnPressed` 接（`Screens/Play/HUD/ReplayOverlay.cs:62-75`），Cinema 把它 `Hide()` 成透明（`:82`）之后它不在场
        // （osu-framework `Drawable.cs:1342`：`IsPresent = AlwaysPresent || Alpha > 0.0001 …`），不在场的节点不收键（`:2445`：`PropagateNonPositionalInputSubTree` 要求 `IsPresent`）。
        if (!cinemaOn) setSetting(SETTINGS_SCHEMA.replaySettingsOverlay, !replayOverlayVisible)
        break
      default: {
        const _exhaustive: never = action
        void _exhaustive
      }
    }
  }

  /** 回放键（键盘）。倍速滑块有焦点时方向键归滑块，不当成 seek。 */
  function handleWatchKeydown(e: KeyboardEvent, key: PhysicalKey): void {
    if (!isWatching || e.metaKey || e.target instanceof HTMLInputElement) return
    const action = watchActionFor(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    if (action === null) return
    // 吃掉默认行为：Ctrl+H 是浏览器的历史记录，方向键、Space 会滚动页面。
    e.preventDefault()
    if (e.repeat && !watchActionAcceptsRepeat(action)) return
    performWatchAction(action)
  }

  /** 回放键（鼠标中键，缺省绑 `togglePauseReplay`）。 */
  function handleWatchPointerdown(e: PointerEvent): void {
    if (!isWatching) return
    const key = physicalKeyFromMouseButton(e.button)
    if (!key) return
    const action = watchActionFor(key, pressedKeysOf(heldKeys, key, e), getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    if (action === null) return
    e.preventDefault()
    performWatchAction(action)
  }

  function onWatchSeekButton(amountSeconds: number): void {
    logWatchCommand(`seekBy:${amountSeconds}`)
    seekInDirection(amountSeconds)
  }

  function onWatchStepButton(direction: 1 | -1): void {
    logWatchCommand(`step:${direction}`)
    stepFrame(direction)
  }

  function onWatchProgressSeek(timeMs: number): void {
    logWatchCommand('progress')
    requestWatchSeek(timeMs)
  }

  /**
   * 逐帧时刻表（裁定 4）：照官方录制的节奏合成，不动录制与格式。
   *  - 重要事件按模式给（`stepEventsFromFrames`）；
   *  - 起点是本局 `clock.play` 的起播时刻，终点取最后一帧与最后一个物件结束时刻中较晚的；
   *  - 间隔 `1000 / 60 × mod 速率`（`ReplayRecorder.cs:80`）：恒定与 WU / WD 按时刻取；AS 的速率随判定演进，录制时的真实值算不出来，取初值（偏离，见报告；22i：初值读这一局的设置值）。
   *    用户倍速不进来：录制时没有用户倍速。
   */
  function buildWatchStepFrameTimes(frames: Replay['frames']): number[] {
    const startMs = startTimeMsForRun()
    const lastFrameMs = frames.length > 0 ? frames[frames.length - 1]!.timeMs : startMs
    const rateAt = modRateAt(rateMode)
    return buildStepFrameTimes({
      events: stepEventsFromFrames(playMode, frames),
      startMs,
      endMs: Math.max(startMs, lastFrameMs, getLastObjectTime(playedBeatmap)),
      spacingAtMs: (t) => (1000 / 60) * rateAt(t),
    })
  }

  /**
   * 27-2：回放失败指示器的逐帧同步。时钟读数、`scoreState.failTimeMs`（T_fail）、播放状态与基准速率交给
   * `stepReplayFailSequence`（纯函数，见 `src/replay/failSequencer.ts`），拿回的动作在这里逐个执行。
   * 只在 `isWatching` 时做；实况的失败演出走 `startFailSequence`，与这里互不相干。
   */
  function syncReplayFail(frameNowMs: number | null): void {
    if (!isWatching || !clock) return
    // 同一帧只读一次时钟（`getCurrentTimeMs` 有插值副作用）：播放分支已读过的时刻直接用，暂停时才现读。
    const nowMs = frameNowMs ?? clock.getCurrentTimeMs()
    const failTimeMs = scoreState?.failTimeMs ?? null
    const baseRate = clock.currentRate
    const step = stepReplayFailSequence(replayFailTrack, {
      nowMs,
      failTimeMs,
      playing: clock.isPlaying,
      baseRate,
      volume: clock.volume,
      clockGeneration,
    })
    replayFailTrack = step.next
    for (const action of step.actions) applyReplayFailAction(action, nowMs, baseRate)
    replayFailView = failTimeMs === null ? null : failIndicatorStateAt({ nowMs, failTimeMs, lowpassStartHz: maxLowpassHz })
  }

  /** 27-2：执行一个排程动作。滤波节点与音量只在 `clock`、`failLowpass`、`failHighpass` 都装配好之后才有意义。 */
  function applyReplayFailAction(action: ReplayFailAction, nowMs: number, baseRate: number): void {
    const c = clock
    const lowpass = failLowpass
    const highpass = failHighpass
    if (!c || !lowpass || !highpass) return
    const nowSec = audioManager.context.currentTime
    switch (action.kind) {
      case 'engage':
        engageReplayFailAudio(c, highpass.frequency, nowSec, action.baseVolume)
        break
      case 'reset':
        resetFailAudioSequence(
          c,
          { lowpassFrequency: lowpass.frequency, highpassFrequency: highpass.frequency },
          nowSec,
          { rate: baseRate, volume: action.baseVolume, lowpassHz: restLowpassHz, highpassHz: restHighpassHz },
        )
        break
      case 'rampFrequency':
        // 72：音高斜坡与低通在这一处从同一个锚点排出（`startReplaySweep`）：起点乘数按装斜坡那一刻（时钟的锚点）的读数算，跨度按 D352 的读数换算，
        // 低通是同一个乘数的三次方、时间常数是音高的三分之一，都挂在时钟自己读的那次 `currentTime` 上，浏览器把它们挪到当前量子时挪得一样。
        // `syncReplayFail` 读到的时刻会早：同一帧里排在前面的 `playSound` 可能耗时，音频时钟这期间走过一段（27-2 第二阶段 b 校准：20–30 ms）。
        startReplaySweep(c, lowpass.frequency, action.failTimeMs, baseRate, maxLowpassHz, undefined, lowpassSweepCapHz)
        break
      case 'lowpassFollow':
        // 72：低通不再每帧跟随——它与音高斜坡同一个锚点一次排好，速率中途改变时由时钟的重锚通知重排（`onGameRampReanchor`，装配处接线）。
        // 序列器（`src/replay/failSequencer.ts`）在越过 T_fail 且播放中的每一帧都发这个动作，这里只剩一件事：扫频已经走完（乘数 0，
        // 比如 seek 到 T_fail + 1000 ms 之后、或结束后恢复播放，时钟没有排斜坡）时把低通落在 300 Hz。扫频进行中乘数大于 0，不动它。
        if (failIndicatorStateAt({ nowMs, failTimeMs: action.failTimeMs, lowpassStartHz: maxLowpassHz }).trackFrequencyMultiplier <= 0) {
          holdReplayLowpass(lowpass.frequency, nowSec, FAIL_FILTER_CUTOFF_HZ)
        }
        break
      case 'lowpassHold':
        holdReplayLowpass(lowpass.frequency, nowSec, Math.min(lowpassSweepCapHz, failIndicatorStateAt({ nowMs, failTimeMs: action.failTimeMs, lowpassStartHz: maxLowpassHz }).lowpassHz))
        break
      case 'playSound':
        // 失败音效的播放不经过 `samplePlayer` 的静音门控（28b-1 修复轮：照官方普通 `SkinnableSound`）。
        stopReplayFailSound()
        replayFailSoundHandle = samplePlayer.playFailSound()
        replayFailSoundStarts += 1
        break
      case 'stopSound':
        stopReplayFailSound()
        break
    }
  }

  // 17e：舞台登记成光标提供者；游玩屏幕里最近一次输入不是鼠标时隐藏菜单光标（官方 `Player.HideMenuCursorOnNonMouseInput`，`Player.cs:73`；`OsuGame.cs:1810`）。
  // 237：开始退场（暂停菜单「退出」）后注销：这 200 ms 里游玩屏只是在等菜单淡出，不再是悬停目标（官方退出中的 Player 屏幕同样不再提供光标）。
  // 不注销的话，每帧的命中检测（`elementFromPoint`）要在舞台逐帧改尺寸（131）的那几帧里强制整页样式与布局（约 13 ms/帧），
  // 而且淡出的菜单 `pointer-events: none`，指针穿到舞台上，菜单光标会白白收起 200 ms（舞台成了悬停目标）。
  let exiting = $state(false)
  $effect(() => {
    const el = stageEl
    if (!el || exiting) return
    const unregister = cursorDisplay.registerProvider(el, {
      providing: () => stageProvidesCursor && !isWatching,
      contains: (x, y) => {
        // 272：osu! / taiko / mania 的悬停区是整块舞台、不实现 `cursorProviderContains`：先问有没有，没有就不取矩形（这条每帧都会走）。
        if (!renderer?.cursorProviderContains) return true
        const rect = el.getBoundingClientRect()
        return renderer.cursorProviderContains(x - rect.left, y - rect.top)
      },
    })
    cursorDisplay.setHideOnNonMouseInput(true)
    return () => {
      unregister()
      cursorDisplay.setHideOnNonMouseInput(false)
    }
  })

  onMount(() => {
    cancelled = false

    // 28b-fix 号：`SamplePlayer.setAlwaysPlayFirstComboBreak`/`setPanLevel` 落到设置（票面第 5
    // 条）——见 `applyHitSoundSettings.ts` 头注释"为什么挂在这里而不是应用启动壳层"。
    const unsubscribeHitSoundSettings = applyHitSoundSettings(samplePlayer)

    // 测试钩子统一经 `registerHook` 安装：安装即拿注销函数，卸载时一起摘（只摘仍是自己装上去的那个，重开一局先挂后摘时不会误伤新的）。
    // 值会被改写的（`__owGameplayStartTimeMs`、`__owInputBlockingGateBlockedCount`）与 getter 形式的（`__owSkipCount`）不走它，卸载时单独删。
    // `__owLiveFailProbe` 也不走它：它故意留到卸载之后（见安装处）。
    const offHooks: Array<() => void> = []
    const installHook = (name: string, fn: unknown): void => {
      offHooks.push(registerHook(name, fn))
    }
    // 25b 号票测试专用钩子：转盘累计旋转量/滑条各嵌套物件判定结果/接盘 X 坐标都没有对应的
    // HUD 元素（也不应该为了测试新增一个），Playwright 端到端需要一个绝对断言点来验证"真实指针/
    // 键盘输入真的驱动了判定"，而不是只能看 `hud-score` 这种会被自动 miss 污染的间接信号
    // （见 `tests/gameplay-real-input.spec.ts` 头注释）。它不是只读的：`__owGameplayRuleset()` 返回的是游玩中这份 `ruleset` 本身（活对象，不是快照），调用方能调它的方法、改它的状态。
    if (__OW_TEST_HOOKS__) {
      installHook('__owGameplayRuleset', () => ruleset)
      // 24b 号票测试专用只读钩子：MU（Muted）压低的音乐增益没有对应的 HUD 读数——`clock.volume`
      // 是 `AudioClock` 的私有增益状态，端到端要证明"音乐增益真的随连击变化"，只能从这里读，
      // 不能从任何可听的信号推断（Playwright 不能听声音）。
      installHook('__owGameplayClockVolume', () => clock?.volume ?? 1)
      // 32d 2a 测试专用只读钩子（E3 连击色归一化）：返回 `currentSkin.getComboColour(index)`，只传一个序号（内置层与谱面层同号）。
      // 渲染器取色走的也是 `getComboColour`，但经 `osuAccent.ts` 的 `accentOf` 传两个序号：`comboIndex` 给内置层、`comboIndexWithOffsets` 给谱面层（48g），
      // 所以这里读到的是单序号的色，不是 Pixi 的 `tint` 字段本身。
      // 没有写入口；卸载时由 `onMount` 的清理函数 `delete`，与其他 `__ow*` 钩子成对。
      installHook('__owComboColourAt', (index: number) =>
        currentSkin.getComboColour(index))
      // 16e 测试专用只读钩子：加载页压暗层（背景之上那块黑，不透明度 = 1 − 亮度）此刻的不透明度；没有入场层（不经过渡屏）时为 null。端到端用它核对悬停预览撤掉了 0.8 的压暗。
      installHook('__owEntryDimAlpha', () => entryLayers?.dimAlpha ?? null)
      // 21b-1 测试专用只读钩子：实况失败音效的起播调用次数、停掉的次数，以及起播调用与失败演出开始的时刻（performance.now，毫秒）。
      // 两个时刻在同一批效果里先后写入（`playFailSound` 先于 `startFailSequence`），端到端用它断言「音效不晚于频率补间」。
      // 21b-1 b2（e3 补断言）：`lowpassHz` 是低通的终态读数，演出中按返回键时 `finishFailAudioNow` 瞬时落到 300。`clockPlaying` 是时钟是否还在播：
      // 失败层露出时 `pauseClock` 停钟、停源，源节点事后读不到速率（`playbackRate` 为 null），所以不读速率。`clock.currentRate` 是基准速率、斜坡不改它，判不了终态。
      // 卸载时**不摘**（所以不走 `installHook`）：21b-1 要在这一局卸载之后读它，证明「退出 / 重试时失败音被停掉」（计数闭包在旧一局上，下一局挂载时被新的覆盖）。
      registerHook('__owLiveFailProbe', () => ({
        soundStarts: liveFailSoundStarts,
        soundStops: liveFailSoundStops,
        soundCalledAtMs: liveFailSoundCalledAtMs,
        sequenceStartedAtMs: liveFailSequenceStartedAtMs,
        clockPlaying: clock ? (clock.isPlaying ? 1 : 0) : null,
        lowpassHz: failLowpass?.frequency.value ?? null,
      }))
      // 27-2 测试专用只读钩子：回放失败指示器的视觉与音频状态（每帧 `syncReplayFail` 写入的那一份，不另算）。
      installHook('__owReplayFailState', () => ({
        visible: replayFailView?.visible ?? false,
        textAlpha: replayFailView?.textAlpha ?? null,
        scale: replayFailView?.scale ?? null,
        trackFrequencyMultiplier: replayFailView?.trackFrequencyMultiplier ?? null,
        lowpassHz: failLowpass?.frequency.value ?? null,
        highpassHz: failHighpass?.frequency.value ?? null,
        volume: clock?.volume ?? null,
        soundInitiated: replayFailTrack.soundInitiated,
        soundStarts: replayFailSoundStarts,
        engagedFailTimeMs: replayFailTrack.engagedFailTimeMs,
        failTimeMs: scoreState?.failTimeMs ?? null,
      }))
      // 47s 测试专用只读钩子：玩法根会不会被画（它与全部祖先都 `visible && renderable` 且 alpha > 0），以及它底下有多少子节点（CN 只是不画，物件与光标都还在）。没有场景时为 null。
      installHook('__owPlayfieldRoot', () => {
        if (!scene) return null
        let drawn = true
        for (let node: Container | null = scene.playfieldRoot; node; node = node.parent) {
          if (!node.visible || !node.renderable || node.alpha <= 0) {
            drawn = false
            break
          }
        }
        return { drawn, childCount: scene.playfieldRoot.children.length }
      })
      // 21e 测试专用只读钩子（画面一层）：读的是真实对象，不是公式的副本。`content` 读 Pixi 的 `contentRoot`（缩放、旋转（换成度）、tint、
      // 遮罩、黑块、pivot、position、玩法根是否在内容层下面（`playfieldInContent`）；`backdropTint` 读 `backdrop.root.tint`；`hud` 与 `redFlash` 读 DOM 的计算样式。
      // `startedAtMs` 与 `nowMs` 是同一个 `performance.now()` 时钟，断言用 `nowMs − startedAtMs` 得到 `e`。
      installHook('__owFailStage', () => {
        const c = scene?.contentRoot ?? null
        // 玩法根是否挂在内容层底下（沿父节点走到头）：入场层只挂 `contentRoot` 时为 true；入场层改回分别挂三个子节点（拔线）时为 false。
        let playfieldInContent = false
        if (scene && c) {
          for (let p = scene.playfieldRoot.parent; p; p = p.parent) {
            if (p === c) {
              playfieldInContent = true
              break
            }
          }
        }
        const hudEl = document.querySelector<HTMLElement>('[data-testid="hud"]')
        const flashEl = document.querySelector<HTMLElement>('[data-testid="fail-red-flash"]')
        const hudCs = hudEl ? getComputedStyle(hudEl) : null
        const flashCs = flashEl ? getComputedStyle(flashEl) : null
        return {
          startedAtMs: failVisualStartMs,
          finished: failVisualTerminal,
          nowMs: performance.now(),
          content: c
            ? {
                scaleX: c.scale.x,
                scaleY: c.scale.y,
                rotationDeg: (c.rotation * 180) / Math.PI,
                tint: c.tint,
                hasMask: c.mask != null,
                hasBlack: c.children.some((ch) => ch.label === 'fail-black'),
                pivot: { x: c.pivot.x, y: c.pivot.y },
                position: { x: c.position.x, y: c.position.y },
                playfieldInContent,
              }
            : null,
          backdropTint: scene?.backdrop.root.tint ?? null,
          hud: hudCs ? { transform: hudCs.transform, filter: hudCs.filter } : null,
          redFlash: flashEl && flashCs ? { present: true, opacity: flashCs.opacity, mixBlendMode: flashCs.mixBlendMode, backgroundColor: flashCs.backgroundColor } : { present: false },
        }
      })
      // 21d-2 测试专用只读钩子：游戏时钟的谱面时刻，读的是渲染循环每帧写入的 `trackTimeMs`（不另调
      // `clock.getCurrentTimeMs()`：那个调用有插值副作用）。失败演出的减速用它来断言。
      installHook('__owGameplayTrackTimeMs', () => trackTimeMs)
      // 27-2 测试专用只读钩子（低通 / 音轨频率的读数）：两个 AudioParam 在同一次调用里读，对应同一个渲染量子；时间基是 AudioContext 时刻。
      installHook('__owReplayFailAudioProbe', () => ({
        ctxTimeSec: audioManager.context.currentTime,
        lowpassHz: failLowpass?.frequency.value ?? null,
        highpassHz: failHighpass?.frequency.value ?? null,
        playbackRate: (clock as unknown as { source?: { playbackRate: { value: number } } | null } | null)?.source?.playbackRate.value ?? null,
        baseRate: clock?.currentRate ?? null,
        lowpassStartHz: maxLowpassHz,
      }))
      // 27-2 测试专用：AudioContext（读 sampleRate，用于换算一个渲染量子）。
      installHook('__owReplayFailAudioCtx', () => audioManager.context)
      // 21d-2 / 27-2 测试专用只读钩子：当前谱面的掉血率（`HealthProcessor.drainRate`）。
      installHook('__owGameplayDrainRate', () => {
        const hp = (ruleset as unknown as { healthProcessor?: { drainRate?: number } } | null)?.healthProcessor
        return typeof hp?.drainRate === 'number' ? hp.drainRate : null
      })
      // 24f 测试专用只读钩子：`advanceMutedMetronome` 用的是 `clock.outputLatencyMs`（构造/`play()`/确认过的 statechange 时
      // 锁存的那份），不是 `AudioContext.outputLatency` 的实时读数（浏览器里实时读数会在 40~72ms 之间跳）。
      // 停顿探针必须按产品真正用的这一份算「旧窗口接不住、新窗口接得住」的距离。
      installHook('__owGameplayClockOutputLatencyMs', () => clock?.outputLatencyMs ?? null)
      // 09b 测试专用只读钩子：这一局的 `AudioClock` 实际在用的偏移（真实时钟的状态，不是设置页的值）。`userOffsetMs` 是时钟的符号（= −设置值），
      // `totalOffsetMs` 是读数里实际减去的真实毫秒（输出延迟 + 用户偏移）。没有写入口。
      installHook('__owGameplayClockOffsets', () =>
        clock ? { userOffsetMs: clock.userOffsetMs, outputLatencyMs: clock.outputLatencyMs, totalOffsetMs: clock.totalOffsetMs } : null)
      // 24b 收尾票测试专用只读钩子：MU 的另外两条总线——`__owGameplayClockVolume` 只读了音乐轨，
      // 打击音总线（`#hitSoundDimGain`）与节拍器总线（`#metronomeGain`）没有对应的 HUD 读数，
      // 同一个理由（Playwright 不能听声音）：`getHitSoundDimGainTarget()`/`getMetronomeGainTarget()`
      // 读的是 `SamplePlayer` 内部夹紧后的目标增益（真正调度进 `AudioParam` 之前的那份值）；
      // `getMetronomeClickCount()` 读节拍器真正 `source.start()` 过的累计次数——三者都只在真实入口
      // （`applyMutedVolumesForCombo()`/`advanceMutedMetronome()`）调用过对应方法之后才会变化。
      installHook('__owHitSoundDimGainTarget', () => samplePlayer.getHitSoundDimGainTarget())
      installHook('__owMetronomeGainTarget', () => samplePlayer.getMetronomeGainTarget())
      installHook('__owMetronomeClickCount', () => samplePlayer.getMetronomeClickCount())
      // 24bc 修复轮（核实方 m2）：`getHitSoundDimGainTarget`/`getMetronomeGainTarget` 只证明"算对了
      // 目标值"，绕开总线直连 `effectGain` 也不会让它们变化——这两个钩子读真正把音源接上对应总线的
      // 累计次数（`SamplePlayer.#connectHitSoundDimBus`/`#connectMetronomeBus` 是唯一入口），见该文件
      // 头注释。
      installHook('__owHitSoundBusConnectCount', () => samplePlayer.getHitSoundBusConnectCount())
      installHook('__owMetronomeBusConnectCount', () => samplePlayer.getMetronomeBusConnectCount())
      // 修复轮测试专用只读钩子：见 `storyboard/audio.ts` 里 `StoryboardSamplePlayer#triggeredCount`
      // 头注释——核实方证伪 #2，e2e 此前没有任何断言碰过故事板采样真正送进播放器这条链路。
      installHook('__owStoryboardSampleTriggerCount', () =>
        storyboardSamplePlayer?.getTriggeredCount() ?? 0)
      // 修复轮 2 测试专用只读钩子：见 `storyboard/audio.ts` 里 `#connectedCount` 头注释——核实方
      // 证伪 #5，`__owStoryboardSampleTriggerCount` 只数"trigger() 被调用过几次"，跟解码是否成功、
      // 是否真的 `connect()` 到 `audioManager.effectGain` 完全无关，`setArchive(null)` 接线拔线时
      // 前者照样增长。这个钩子只在真的接上总线之后才动。
      installHook('__owStoryboardSampleConnectCount', () =>
        storyboardSamplePlayer?.getConnectedCount() ?? 0)
      // 16c S4b 测试专用只读钩子：跳过前奏时「正在响的一次性故事板采样被停」要能量到——`getPlayingCount()` 是此刻 `source.start()` 之后、还没结束的采样数，
      // `getStoppedCount()` 是累计被 `stopAll()` 真的停掉的个数（见 `storyboard/audio.ts`）。只有「跳过时有采样正在响」且被停，后者才增长；采样自己放完不算。
      installHook('__owStoryboardSamplePlayingCount', () => storyboardSamplePlayer?.getPlayingCount() ?? 0)
      installHook('__owStoryboardSampleStoppedCount', () => storyboardSamplePlayer?.getStoppedCount() ?? 0)
      // 16c S4b 测试专用只读钩子：跳过按钮的读数（形状见 `SkipOverlay` 的 `snapshot()`，另加 `kind`、`clockTimeMs`（时钟此刻的读数，暂停中也是定格值）与 `playState`）。
      // 没有跳过按钮实例（加载中、重开途中）时为 null；无写入口，要制造状态只能走真实事件（键盘、指针、Esc、`__owRequestSeek`）。
      // `__owSkipCount` 是数值（不是函数），等价于 `snapshot().skipCount`，零 IO；没有实例时为 0。
      installHook('__owSkipOverlay', () =>
        skipOverlayRef ? { ...skipOverlayRef.snapshot(), kind: 'intro', clockTimeMs: clock?.getCurrentTimeMs() ?? null, playState } : null)
      Object.defineProperty(window, '__owSkipCount', { configurable: true, enumerable: true, get: () => skipOverlayRef?.snapshot().skipCount ?? 0 })
      // 37c 测试专用只读钩子：尾声跳过按钮的读数（形状同 `__owSkipOverlay`，`kind` 为 `'outro'`；没有挂出时为 null）。
      installHook('__owSkipOutroOverlay', () =>
        outroOverlayRef ? { ...outroOverlayRef.snapshot(), kind: 'outro', clockTimeMs: clock?.getCurrentTimeMs() ?? null, playState } : null)
      // 修复轮 2 测试专用可调用钩子：直接触发真实的 `requestSeek()`，不经过任何界面与状态判断（实况局里也能用），
      // 与 `__owSetKeyBindingOverrides` 同一先例（可调用而非只读）。界面上的 seek 入口只在观看时有（27 号票的 `requestWatchSeek`）；
      // 实况局的 e2e 要跳到谱面某一刻，只能靠它。27-3d：挂着回放前跳时，钩子在返回前把 playfield 一次追完（预算 `Infinity`），
      // 调用方照旧在返回后立即读到目标时刻的判定与失败状态；界面上的 seek 入口走帧循环的摊帧。
      installHook('__owRequestSeek', (targetMs: number) => {
        requestSeek(targetMs)
        catchUpPlayfield(trackTimeMs, Number.POSITIVE_INFINITY)
        if (ruleset) scoreState = ruleset.getScoreState()
      })
      // 27-3 测试专用只读钩子：观看控制面的状态。`clockRate` 是音轨速率的基准（mod × 用户倍速，`AudioClock.currentRate`），
      // `modRate` 是判定口径（`ruleset.getGameplayRate()`）。`commands` 是最近执行过的命令与时刻（按住连发的间隔从这里量）。
      // 27-3d：`trackTimeMs` / `playfieldTimeMs` 是音轨与 playfield 的谱面时刻，`catchUps` 是追帧中每一帧的读数（见 `catchUpLog`）。
      installHook('__owWatchProbe', () => ({
        userRate,
        clockRate: clock?.currentRate ?? null,
        modRate: ruleset?.getGameplayRate() ?? null,
        stepFrameCount: stepFrameTimes.length,
        overlayVisible: replayOverlayVisible,
        commands: watchCommandLog.map((c) => ({ ...c })),
        trackTimeMs,
        playfieldTimeMs,
        catchUps: catchUpLog.map((c) => ({ ...c })),
      }))
      // 36c 测试专用可调用钩子：触发与暂停菜单「退出」同一条 `onQuit` 路径。加载期（`playState === 'loading'`）界面上没有任何
      // 退出入口（暂停菜单只在暂停态出现，Esc 在加载态是 no-op），但卸载发生在 `onMount` 的异步装配途中是真实存在的取消路径
      // （`cancelled` 检查点），「加载中途离开不泄漏、不留纯黑帧」只能靠这个钩子在 e2e 里触发。与 `__owRequestSeek` 同一先例。
      installHook('__owGameplayQuit', () => requestQuit())
      // 24b 收尾票测试专用只读钩子：「孤儿 up 不被吞」这条行为的可观测效果——osu! 专用，读
      // `OsuRuleset.isCursorDownAt(timeMs)`（`this.cursor.isDownAt` 的公开镜像）。不传 `timeMs` 时
      // 用当前谱面时间。其他模式（`ruleset` 不是 `OsuRuleset`）调用会抛错，测试只在 osu! 谱面下用它。
      installHook('__owOsuCursorIsDownAt', (timeMs?: number) =>
        (ruleset as unknown as { isCursorDownAt: (t: number) => boolean }).isCursorDownAt(timeMs ?? clock?.getCurrentTimeMs() ?? 0))
      // 28b 号票测试专用只读钩子：打击音真正播放靠 `AudioContext.decodeAudioData`/`AudioBufferSourceNode`
      // ——真实浏览器里能听到声音，但 Playwright 断言不了"是否真的响了",只能断言"是否真的被触发"。
      // `handleRulesetSound` 是唯一的转发点（见该函数文档），这里在真正转发给 `samplePlayer` 之前
      // 顺手记一份日志,供端到端读（`tests/gameplay-hitsounds.spec.ts`）。只追加、不清空——同一局内
      // 累积,`requestRestart()`/卸载时不清（同 `__owLastHitEvents` 先例：调用方自己按需要清）。
      installHook('__owHitSoundLog', [])
      // 25b 号票测试专用只读钩子的写入版本：验收条件 4（"改键生效"）需要在不依赖应用启动壳层
      // 是否已经调用 `bindPersistence()`（那是"设置持久化桥接是否接进 App.svelte 启动流程"，
      // 不是本票所有权，见最终报告）的前提下，验证 `InputCapture`/`attachModeSpecificInput`
      // 是否真的**订阅并跟随** `rulesetKeyBindingOverrides` 的运行期变化——直接调用官方存取入口
      // `setSetting()`（不是绕过它去写内部状态），与真实的"设置 UI 改一次绑定"效果完全等价。
      installHook('__owSetKeyBindingOverrides', (overrides: RulesetKeyBindingOverrides) =>
        setSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, overrides))
    }

    // 48u：游玩屏挂着时（含过渡屏阶段）改「谱面皮肤」「谱面颜色」即时作用于本局（官方 `BeatmapSkinProvidingContainer.cs:44-46` 一变就 `TriggerSourceChanged`，皮肤化元素重新取图取色）。
    // 这是两段式换层（`currentSkin.ts` 的 `SkinSwapParticipant`）里游玩屏这一方，排在纹理桥之后提交：
    //   预载：等渲染器装配好，按目标开关下的快照让渲染器、故事板（`UseSkinSprites`）、kiai 喷泉各自把新的皮肤部件装好、解码完；
    //   提交：`currentSkin` 与纹理桥已经切到目标开关（同一个同步块里，中间没有帧），三者一起换上，再按新皮肤重读给 ruleset 的开关（转盘音变调，39f）。
    // 已知偏离（票面）：浏览器解码是异步的，预载完成之前继续画旧开关的画面，完成后同一帧整体切换；官方是同一帧切。
    let resolveSkinSwapRenderer: (r: ModeRenderer | null) => void = () => undefined
    const skinSwapRenderer = new Promise<ModeRenderer | null>((resolve) => {
      resolveSkinSwapRenderer = resolve
    })
    const skinSwapCommits = new Map<ComposedSkin, (() => void)[]>()
    const prepareSkinPart = (part: string, prepare: Promise<() => void> | undefined): Promise<() => void> =>
      (prepare ?? Promise.resolve(() => undefined)).catch((err: unknown) => {
        console.warn(`[Gameplay] ${part} failed to prepare for the skin switch change, keeping its current look`, err)
        return () => undefined
      })
    const unregisterSkinSwap = registerSkinSwapParticipant({
      async prepare(skin) {
        const r = await skinSwapRenderer
        if (!r || cancelled) return
        const commits = await Promise.all([
          prepareSkinPart('renderer', r.prepareSkinSwap?.(skin)),
          prepareSkinPart('storyboard', scene?.prepareSkinSwap(createSkinSpriteSource(skin))),
          prepareSkinPart('kiai fountains', fountains?.prepareSkinSwap(skin)),
        ])
        skinSwapCommits.set(skin, commits)
      },
      commit(skin) {
        const commits = skinSwapCommits.get(skin)
        skinSwapCommits.delete(skin)
        if (cancelled) return
        for (const apply of commits ?? []) apply()
        if (ruleset) applySkinToRuleset(playMode, ruleset)
      },
      abort(skin) {
        skinSwapCommits.delete(skin)
      },
    })

    void (async () => {
      try {
        const el = stageEl
        if (!el) throw new Error('gameplay stage element missing')
        // 25 号票：重看模式下 `replay.mode` 必须与这局的谱面一致——不一致意味着调用方接错了线
        // （比如把 osu! 的回放喂给了一份 taiko 谱面），必须显式报错，不能静默用错误的 ruleset 硬播。
        // #160: compared with the play mode (an arcade replay carries the arcade id); arcade replays must also match the converter version.
        const refusal = replay ? replayRefusal(replay, playMode) : null
        if (refusal?.kind === 'mode') {
          throw new LocalizedError(GameplayStrings.errorReplayModeMismatch, { replayMode: refusal.replayMode, beatmapMode: playMode })
        }
        if (refusal?.kind === 'converter') {
          throw new LocalizedError(GameplayStrings.errorReplayConverterMismatch, { mode: playMode, recorded: refusal.recorded ?? '-', current: refusal.current })
        }

        // 184：与谱面、皮肤无关的渲染器重活（catch 的图集烘焙，worker 里跑）在装配一开始就发起，和下面的 Pixi 创建、音轨解码、谱面转换并行；渲染器 `create()` 照旧 await 同一个 Promise。
        warmModeRenderer(playMode)
        // 36c：Pixi 与背景 / 故事板场景提前到所有 `await` 之前创建——背景在加载期（PlayerLoader 展示期间，
        // dim 0、σ 15 的固定档）就要画在这块画布上，不做 DOM 占位。取消路径同步归还：`acquirePixiApp` 返回时
        // 若已卸载（`cleanup` 先跑过，`pixiApp` 还是 null），由这里自己归还；赋值之后到创建 scene 之间没有让出点，
        // 之后的所有权归 `cleanup`。游玩画布不透明（`backgroundAlpha` 取默认 1，见 `PixiApp.ts`）。
        // 141：应用跨局复用（第一局建、之后各局取同一个），归还时只移出 canvas、摘空舞台。
        const initialWidth = Math.max(1, el.clientWidth)
        const initialHeight = Math.max(1, el.clientHeight)
        const app = await acquirePixiApp(el, { width: initialWidth, height: initialHeight })
        if (cancelled) {
          app.dispose()
          return
        }
        pixiApp = app
        // 124 / C-06、F-05：装配分成几个任务做，中间把主线程让给过渡屏的动画（官方在后台线程装配 Player，`PlayerLoader.cs:549-564`，UI 线程的动画不停）。
        // 浏览器里装配只能在主线程上做，能做的是不把它连成一整段：GL 上下文、背景与故事板场景、谱面转换、模式渲染器各自一个任务。
        // 让出期间卸载的话 `cleanup` 已经接管了 `pixiApp`，这里直接返回。
        await yieldToBrowser()
        if (cancelled) return
        // 37c：谱面自带素材层要在故事板建出来之前就位——`UseSkinSprites` 的故事板在场景创建、预载时就按皮肤链（谱面层 → 玩家皮肤 → 内置默认）取图，
        // 此前它在下面（场景创建与预载之后）才设置，故事板会读不到谱面层。同步调用，前后没有让出点；取消路径由 `cleanup` 清空。
        // 58：谱面层的配置取本局难度的 `.osu` 本身（官方 `LegacyBeatmapSkin.cs:36-37`），所以要传本局的难度文件名；没有时（`difficultyFilename` 是可选 prop）传空串，这一层不答配置、贴图照常。
        setBeatmapSkinLayer(archive ? buildBeatmapSkinLayer(archive, beatmap, difficultyFilename ?? '') : null)
        const sceneNow = new GameplayScene({
          stage: app.app.stage,
          renderer: asBackdropRenderer(app.app.renderer),
          width: initialWidth,
          height: initialHeight,
          dpr: app.app.renderer.resolution,
          storyboard,
          resolveAsset: resolveStoryboardAsset,
          skin: createSkinSpriteSource(currentSkin),
          resolveVideo: resolveStoryboardVideo,
          storyboardShown: computeVisualTargets().storyboardShown,
          // 50h：背景跟全站背景栈视差（系数由 `App.svelte` 按屏设：过渡屏 1 / 快速重开 0，游玩 0.1）。
          parallax: () => backgroundParallax.frame(),
          // 341：谱面的 `LetterboxInBreaks`（官方读的是 `working.Beatmap`，即原谱面，`Player.cs:452`）。
          letterboxInBreaks: beatmap.general.letterboxInBreaks,
          // 349：纹理的上传口（Pixi 纹理系统）；解码完的故事板与背景贴图按官方预算在每帧上传（`pumpUploads`）。
          uploadSink: app.app.renderer.texture,
        })
        scene = sceneNow
        applyCinemaToPlayfield(sceneNow)
        // 16b：过渡屏流程下，故事板 / 玩法重新挂到入场层下面（背景留在外面），装配期间整屏不可见、背景压暗。
        if (startGate) {
          entryLayers = new PlayerEntryLayers(app.app.stage, sceneNow, initialWidth, initialHeight, brightnessAt(loaderBrightness, loaderNow()))
          entryHud = { scale: 0.7, alpha: 0 }
        }
        if (__OW_TEST_HOOKS__) {
          sceneNow.installHooks(() => performance.now())
        }
        sceneNow.setProductVisual(computeVisualTargets(), performance.now(), { snap: true })
        // 349：背景图解码后排进上传队列，上传之后才挂上去；起播前等它落定（下面的 `Promise.all`）。
        // 背景失败不挡起播：记一条错误，装配照常进行，画面留渐变兜底。
        const backgroundWarm = sceneNow.setBackground(backgroundBytes, beatmap.backgroundFile ?? null).catch((err: unknown) => {
          console.error(`[Gameplay] Background warm-up failed, assembly continues with the gradient fallback: ${beatmap.backgroundFile ?? '(none)'}`, err)
        })
        // 官方在加载阶段整体预载故事板纹理；这里与音频解码并行，起播前等它落定（下面的 `Promise.all`）。
        // 总开关关着时官方根本不建故事板（`DimmableStoryboard.cs:96-97`），所以不预载；中途打开时纹理按需加载。
        const storyboardWarm = showStoryboard ? sceneNow.prefetchStoryboard() : Promise.resolve()

        // 尺寸变化：`renderer.resize` 会清空绘制缓冲，所以同步补画一帧（否则这一帧会闪成不透明的纯黑）。
        // 这里与主循环每帧做的是同一件事，`renderer.render` 对同一时刻重复调用是幂等的（暂停时每帧都是这样）。
        resizeObserver = new ResizeObserver(() => {
          invalidateStageRect()
          const w = Math.max(1, el.clientWidth)
          const h = Math.max(1, el.clientHeight)
          pixiApp?.resize(w, h)
          renderer?.resize(w, h)
          scene?.resize(w, h)
          entryLayers?.resize(w, h)
          if (renderer && ruleset && playState !== 'loading') renderer.render(ruleset, playfieldTimeMs)
          scene?.update(trackTimeMs, storyboardPassing(), performance.now(), scenePlayback())
          pixiApp?.render()
        })
        resizeObserver.observe(el)

        // 加载期的渲染循环：先同步画一帧（第一帧就有背景，不出现纯黑帧），之后只在背景或故事板的画面有变化时补渲染
        // （背景图解码完成、过渡进行中……）。主循环起跑时取消。
        sceneNow.update(0, true, performance.now(), scenePlayback())
        app.render()
        const loadingFrame = (): void => {
          if (cancelled || !scene || !pixiApp) return
          // 349：先按官方预算上传这一帧排着的纹理，再求值：这一帧上传完的，同一帧就出现在画面里。
          const uploadedNow = scene.pumpUploads() > 0
          let changed = scene.update(0, true, performance.now(), scenePlayback())
          if (uploadedNow) changed = true
          // 16e：过渡屏上悬停视觉组时撤掉 / 恢复 0.8 的压暗（入场层的压暗层亮度，200 ms 线性）。
          if (entryLayers?.setPreReleaseBrightness(brightnessAt(loaderBrightness, loaderNow()))) changed = true
          if (changed) pixiApp.render()
          loadingRaf = requestAnimationFrame(loadingFrame)
        }
        loadingRaf = requestAnimationFrame(loadingFrame)

        await yieldToBrowser() // 124：场景建完、第一帧画完，让出（见上面创建 Pixi 应用之后的注释）
        if (cancelled) return
        await audioManager.resume()

        // 36b 号票：故事板采样播放器——独立接在 `audioManager.effectGain`（不是打击音总线本身,
        // 也不是被 MU 压低的那条打击音"暗淡"增益）。官方 `ModMuted.ApplyToTrack` 只
        // `drawableRuleset.Audio.AddAdjustment`（`ppy-osu-ref/osu` `osu.Game/Rulesets/Mods/
        // ModMuted.cs:61-79`）——`drawableRuleset.Audio` 是 ruleset 自己的打击音容器,故事板采样
        // 走的是 `DrawableStoryboard`/`Storyboard` 自己的采样通道,完全在这条调整之外,MU 从不触碰
        // 故事板音效音量,因此这里不接 24b 号票那条 `#hitSoundDimGain`,直连 `effectGain`。
        storyboardSamplePlayer = new StoryboardSamplePlayer(audioManager.context, audioManager.effectGain)
        storyboardSamplePlayer.setArchive(archive)

        // 21 号票：失败演出的低通/高通滤波器对——串在 `AudioClock` 的输出与 `musicGain` 之间。
        // `AudioClock` 的公开构造选项本来就接受任意 `AudioNode` 作为 `destination`，这里用它把
        // 两个 `BiquadFilterNode` 接进音频图，不需要改 `AudioClock.ts` 本身（本票文件所有权不
        // 覆盖 `src/engine/`）。两者初始值钉在官方 `AudioFilter` 的"未生效"边界
        // （lowpass=nyquist-1、highpass=1Hz），真正开始失败演出前完全透明。
        const failFilters = createFailFilters(audioManager.context)
        maxLowpassHz = failFilters.modelLowpassStartHz
        restLowpassHz = failFilters.restLowpassHz
        restHighpassHz = failFilters.restHighpassHz
        lowpassSweepCapHz = failFilters.sweepCapHz
        failLowpass = failFilters.lowpass
        failHighpass = failFilters.highpass
        failLowpass.connect(failHighpass)
        failHighpass.connect(audioManager.musicGain)

        // 09b：全局音频偏移，一局读一次（局中设置抽屉打不开，所以「下一局生效」）。设置里存官方符号 o，时钟的 userOffsetMs 是反号，只在这里换一次号。
        // 同一个值交给局末的「建议偏移」记点（官方 DataPoint 记的是这一局的全局偏移）。回放与 autoplay 不记。
        const runOffsetMs = settleOffsetMs(getSetting(SETTINGS_SCHEMA.audioOffsetMs))
        offsetRecorder = createRunOffsetRecorder({ live: !isWatching, mods: effectiveMods, globalOffsetMs: runOffsetMs })
        clock = new AudioClock(audioManager.context, { destination: failLowpass, userOffsetMs: toClockUserOffsetMs(runOffsetMs) })
        // 72：回放失败扫频进行中改速率（观看倍速、WU / WD / AS），时钟把音高斜坡重锚，低通在同一个锚点上跟着重排。只有谱面斜坡（回放扫频独有）会触发。
        const sweepLowpass = failLowpass
        clock.onGameRampReanchor = (anchor) => scheduleReplayLowpass(sweepLowpass.frequency, anchor, maxLowpassHz, lowpassSweepCapHz)
        // 49f：同一游玩会话里重开，复用解码后的音轨与伸缩后的音轨（官方重开不重新解码、变速是 BASS 上实时的，没有预计算，`Player.cs:769-784`）。
        // 重开经过过渡屏、每次新建本组件，App 把同一份 `audioBytes` 再交进来——缓存按这个 ArrayBuffer 对象的身份与 tempo 认；`decodeAudioData` 的拷贝（16d）在缓存里。
        // 缓存见 `playTrackCache.ts`；这一局不是重开的移交就在卸载时释放（下面的清理函数）。
        // 105：缓存键 = 归档对象 + 音频文件名（结算页「重试」会重新切一份字节，对象身份必变；没有归档时退回字节身份）。
        // 来源取 `archive.files`（一个 `Map`，Svelte 不会给它包代理）：`archive` 本身随 `screen` 这个 `$state` 传进来，每次赋值都是新的代理对象，身份对不上。
        const trackKey = { source: archive?.files ?? audioBytes, name: beatmap.general.audioFilename }
        const decodedTrack = await playTrackCache.decoded(audioManager.context, audioBytes, trackKey)
        if (cancelled) return
        clock.useDecodedTrack(decodedTrack)
        // 23c：变速不变调（官方 `AdjustableProperty.Tempo`，`RateAdjustModHelper.cs:45-46`）。DT / HT 不勾 Adjust pitch 时把音轨按速率时间伸缩，
        // 与下面的装配并行算，起播之前（`Promise.all`）落定；判定读的时间不受影响（`AudioClock.useTimeStretchedTrack` 的不变量）。
        const trackTempo = trackTempoOf(modRuleset, effectiveMods, effectiveModSettings)
        const runClock = clock
        const trackStretched = trackTempo === 1 ? Promise.resolve() : playTrackCache.stretched(audioManager.context, audioBytes, trackTempo, trackKey).then((stretched) => runClock.useTimeStretchedTrack(stretched, trackTempo))

        await yieldToBrowser() // 124：音轨解码回来之后、转换谱面之前让出（taiko 转谱本机约 90 ms）
        if (cancelled) return
        ruleset = createModeRuleset(playMode)
        // 22b 号票：见 `requestRestart()` 同一处注释。
        ruleset.loadBeatmap(playedBeatmap, {
          mods: effectiveMods,
          modSettings: effectiveModSettings,
          rawDifficulty: beatmap.difficulty,
          // 27-2：非 autoplay 回放挂失败门（`replayFailVeto`），实况不挂。CN 的「不会失败」是 mod 的否决（`failMods.ts` 的 `case 'CN'`，298）。
          ...(replay ? { failVeto: replayFailVeto(replay.frames) } : {}),
          // #87：电台自动在手时（含 hold-out）不会失败。有意偏离官方，见 #87：官方 Autoplay 能失败（`ReplayPlayer.cs:55-59`）；照编辑器试玩的「不会失败」（`EditorPlayer.cs:174`）。
          // #87 D5：判定施加之前打 `autoAssisted` 并收下（结算的手打段统计）。
          ...(radioAvailability === 'available' ? { failVeto: () => radioArbiter?.mayFail() ?? true, tagJudgement: tagRadioJudgement } : {}),
          // 27-2/AC：每次判定提交后求值 AC 的谓词（见 `checkAccuracyChallengeAfterJudgement`）。
          onJudgementCommitted: acCommitCallbackFor(ruleset),
        })
        await yieldToBrowser() // 124：谱面装进 ruleset 之后、建模式渲染器之前让出
        if (cancelled) return
        // 28b 号票：谱面归档 + 模式一次性告知打击音播放引擎——见 `Props.archive` 文档与
        // `SamplePlayer.setBeatmap` 头注释（"每个 ruleset 必须在加载谱面时告知采样播放器当前
        // 谱面,漏掉不会报错,只会静默退化成固定音色"，28-hitsounds.md 正文）。只在装配时调一次
        // （不在 `requestRestart()` 里重复——同一局重开谱面归档不变，`armRulesetForRun()` 里的
        // `samplePlayer.resetAttempt()` 已经够了）。
        samplePlayer.setBeatmap({ archive, mode: sampleRulesetOf(playMode) })
        // 39b 号票：谱面自带素材层——进入游玩时构造并挂上,离开时(见下方清理函数)清空,不清空会让
        // 下一局没有自带素材的谱面继续"继承"上一局的贴图（`ComposedSkin.setBeatmapLayer` 头注释）。
        // 三个开关(谱面皮肤/谱面颜色/谱面打击音)由 `ComposedSkin` 自己在查询时读,这里只需要把
        // "谱面打击音"开关同步给 `SamplePlayer`（它是独立的开关,不经过 `SkinSource` 查询,见
        // `ComposedSkin.ts` 头注释 "beatmapHitsounds 开关因此不参与 getSampleUrl 的决策"）。
        // （谱面素材层本身已在 37c 提前到上面、创建故事板场景之前设置。）
        samplePlayer.setUseBeatmapSamples(getSkinSwitches().beatmapHitsounds)
        applySkinToRuleset(playMode, ruleset) // 39f：皮肤的转盘音变调开关（谱面层刚就位，所以放在 setBeatmapSkinLayer 之后）
        // 05c：kiai 喷泉要在谱面皮肤层挂好之后建（粒子贴图 `star2` 按「谱面层 → 玩家 .osk」的链查）；开关 `starFountains` 每帧现取。
        fountains = new KiaiGameplayFountains({
          root: sceneNow.fountainRoot,
          size: () => sceneNow.size,
          controlPoints: playedBeatmap.controlPoints,
          isEnabled: () => getSetting(SETTINGS_SCHEMA.starFountains),
          skin: currentSkin,
        })
        armRulesetForRun()
        // 24f：节拍器点击音预热——见 `warmMutedMetronome` 文档；`await` 在下面创建渲染器的 await 之后。
        const metronomeWarm = warmMutedMetronome()
        // 19c：打击音采样预热——见 `warmRunHitSamples` 文档；`await` 与节拍器的合并在下面。
        const hitSamplesWarm = warmRunHitSamples()
        // 21b-1：失败音效的解码预热（与打击音并排，见 `warmRunFailSound`）。
        const failSoundWarm = warmRunFailSound()
        // 37c（D177）：故事板采样的解码预热，并进同一个 `Promise.all`。
        const storyboardSamplesWarm = warmStoryboardSamples()
        // 243：HUD 预热副本（见 `hudPrewarmScore`）：挂上（单独一个任务），等它光栅过几帧，在下面放行之前的 `Promise.all` 里落定后卸掉。
        // 休息段覆盖层的阴影位图第一次生成约 50 ms（`shadowTexture.ts`，模块级缓存，真覆盖层挂载时直接取），也在这里先生成。
        // 247：上面几项采样的合成（失败音效的兜底合成约 40 ms）、阴影位图、HUD 副本的挂载（约 70 ms）各占一个任务，中间让出：
        // 挤在一个任务里时远端是一段 180–220 ms 的长帧，过渡屏的动画停住。
        await yieldToBrowser()
        if (cancelled) return
        breakShadowTextureUrl()
        await yieldToBrowser()
        if (cancelled) return
        hudPrewarmScore = ruleset.getScoreState()
        await yieldToBrowser()
        if (cancelled) return
        const hudPrewarmed = afterRenderedFrames(HUD_PREWARM_FRAMES, HUD_PREWARM_TIMEOUT_MS)

        const width = Math.max(1, el.clientWidth)
        const height = Math.max(1, el.clientHeight)
        // 36c：各模式渲染器收的是 `scene.playfieldRoot`（场景树里夹在故事板之间的玩法根），不再是 `app.stage`。
        renderer = await createModeRenderer(playMode, sceneNow.playfieldRoot, width, height, { visibility: visibilityConfig, storyboard })
        // 48u：渲染器到手，换层的预载可以开始了（见上面 `registerSkinSwapParticipant`）。
        resolveSkinSwapRenderer(renderer)
        stageProvidesCursor = renderer.providesCursor === true
        // 25d：回放分析叠层只在观看里挂（官方 `DrawableOsuRuleset.cs:45`，只有解析到 `ReplayPlayer` 才建）；实况不调，叠层对象与节点都不存在。只有 osu! 的渲染器实现它。
        if (isWatching && replayPlayer) renderer.setReplayAnalysis?.(replayPlayer.frames)
        // 24f：起播之前保证点击音已解码（放在这里而不是紧挨 `clock.play()`：这与 `clock.play()` 之间没有别的 await，
        // 保证等价，又不在 cancelled 检查之后新增一个让出点）。19c：打击音采样的预热并进同一个 await；
        // 36c：故事板纹理的预载也在这里落定（`prefetchStoryboard` 不会 reject：解码失败只记为缺失）。
        // 124 / D-05：着色器预热（`app.warmed`，创建 Pixi 应用时就开始逐条做）也在起播之前落定。
        // 243：HUD 预热副本也在这里落定并卸掉（放行、真 HUD 挂载之前，两份不会同时在）。
        await Promise.all([metronomeWarm, hitSamplesWarm, failSoundWarm, storyboardWarm, backgroundWarm, storyboardSamplesWarm, trackStretched, app.warmed, hudPrewarmed])
        hudPrewarmScore = null
        if (cancelled) {
          // `cleanup` 已经销毁了 `scene`、归还了 `pixiApp`（它在 `renderer` 还没赋值时就跑过了）；渲染器是这里才创建出来的，
          // 归这里销毁。
          renderer.dispose()
          return
        }
        setUpTaikoSingleTapMod()

        // 16b：装配完成（官方 `LoadState.Ready`）。有放行闸就停在这里等——**在挂输入与窗口监听之前**，所以加载期里本屏没有任何
        // 监听器活着（Esc 与失焦在加载期本来就是 no-op，退出由过渡屏接）。闸之后的 `attachInputsForCurrentRun`、窗口监听、
        // `clock.play`、`backgroundPhase = 'playing'`、`dispatch ready` 全部不动。渲染器此时已赋值，取消路径由 `cleanup` 释放它。
        onAssembled?.()
        if (startGate) {
          await startGate
          // 48u：过渡屏阶段改了「谱面皮肤」「谱面颜色」，放行时换层可能还在预载：等它落定，放行后第一帧起就是新开关的画面。没有换层在途时只让出一个微任务。
          await whenSkinSwapSettled()
          if (cancelled) return
          entryStartMs = loaderNow()
        }

        // 光标位置跟踪——独立于 `InputCapture`（那边只在 pointerdown/keydown 时回调，没有暴露
        // 持续跟踪的坐标），只为恢复确认门定位橙色光标用，不产生任何判定输入。
        stagePointerMoveHandler = (e: PointerEvent) => {
          const rect = el.getBoundingClientRect()
          lastCursorX = e.clientX - rect.left
          lastCursorY = e.clientY - rect.top
          lastInputTouch = e.pointerType === 'touch'
        }
        el.addEventListener('pointermove', stagePointerMoveHandler)
        el.addEventListener('pointerdown', stagePointerMoveHandler)

        // 21 号票：非 'playing' 状态（暂停中/恢复确认门/失败演出/已结束）一律不把输入转发给
        // ruleset——`PauseMenu`/`ResumeGate` 是 `.stage` 的兄弟节点而非子节点（见两个组件的头
        // 注释），落在它们上面的点击本就不会经过这里；这一道检查挡的是"暂停中直接点在游玩画布
        // 本体上"的输入。`attachInputsForCurrentRun` 里对 `input` 的回调已经内置这条检查；
        // `modeInput`（taiko/catch/mania 的真实通道）不需要重复判——它们直接调用
        // `ruleset.applyInput()`，真正的闸门是 `replay/patch.ts` 的 `shouldAccept`（见
        // `armRulesetForRun` 与该文件头注释）。
        attachInputsForCurrentRun(el)

        // 16d：按住 `quickRetry` / `quickExit` 的驱动。激活时长每次按下现取设置（官方 `HoldActivationDelay` 是绑定值）；进度驱动覆盖层黑层与全局音量压低
        // （官方 `HoldToConfirmOverlay`：音轨与音效同乘 `1 − progress`）；触发走状态机，效果见 `handOffRestart` 与 `quitRun`。
        holdDriver = createHoldDriver({
          overrides: () => getSetting(SETTINGS_SCHEMA.globalShortcutOverrides),
          actions: ['quickRetry', 'quickExit'],
          activationDelayMs: () => getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay),
          onChange: (state) => {
            holdOverlayAlpha = state.overlayAlpha
            audioManager.setHoldDim(state.volumeMultiplier)
          },
          onFire: (action) => dispatch(action === 'quickRetry' ? { type: 'restart', quick: true } : { type: 'quickExit' }),
        })
        window.addEventListener('keydown', onGlobalKeydown)
        window.addEventListener('resize', invalidateStageRect)
        window.addEventListener('keyup', onGlobalKeyup)
        // 16c S4b：侧键（`mouseforward` 默认绑 `skipCutscene`）。捕获阶段挂，保证先于别的监听看到；只处理 button 3 / 4。
        window.addEventListener('pointerdown', onGlobalPointerdown, true)
        window.addEventListener('pointermove', trackClientPointer, true)
        window.addEventListener('pointerdown', trackClientPointer, true)
        window.addEventListener('pointerup', onGlobalPointerup, true)
        window.addEventListener('auxclick', onGlobalAuxclick, true)
        window.addEventListener('blur', onWindowBlur)
        window.addEventListener('blur', onWindowBlurCapture, true)
        document.addEventListener('visibilitychange', onVisibilityChange)

        // 16e：过渡屏右栏的「谱面打击音」在装配之后、放行之前还能改（见 `currentSkin.ts` 的 `setSkinSwitches`），装配时读的那一次可能已经过期，放行时按最后一次设的再读一次。
        // （48u：「谱面皮肤」「谱面颜色」不经这里，走换层，见装配前的 `registerSkinSwapParticipant`。）
        samplePlayer.setUseBeatmapSamples(getDesiredSkinSwitches().beatmapHitsounds)
        const startTimeMs = startTimeMsForRun()
        clock.play(startTimeMs, primeGameplayRate(startTimeMs))
        playfieldTimeMs = startTimeMs
        clockGeneration += 1
        if (__OW_TEST_HOOKS__) {
          publishStartTimeMs(startTimeMs)
        }
        startStoryboardAudioCursor(storyboardAudioCursor, startTimeMs)
        beginSkipRun(startTimeMs)
        // 16d：快速重开自动跳过前奏（官方 `Player.StartGameplay` 里的 `SkipWhenReady()`，`Player.cs:1176-1177`）：排队，第一次尝试在 200 ms 后。
        if (automaticSkipIntro) autoSkip = autoSkipRequest(autoSkip, performance.now())
        // 相位切换点：进了这一行就是官方 `Player.OnEntering` 的等价时刻——dim/blur 从"忽略用户
        // 设置、固定档"切到"用户设置"（见 `computeBackgroundVisual` 的 `phase` 语义）。
        backgroundPhase = 'playing'
        clockIsPlaying = true
        dispatch({ type: 'ready' })
        // #87：漫游里选了 AT：实况局，开局就交给电台自动。#139：开局时窗口已经没有焦点（放行到挂上 blur 监听之间失焦），同样交给自动。
        if (radioAutoOnStart({ availability: radioAvailability, initialAuto: radioInitialAuto, windowFocused: document.hasFocus() })) engageRadioAuto()
        // #135：漫游台整曲播放中开的局，从电台当前位置接续（开局交给电台自动、前跳到接续点）。
        startRoamResume()

        // 帧统计的一帧：rAF 时间戳交给记录器估计刷新周期；开始、判定推进之后、Pixi 提交之后、循环结束（`seal`，收尾在 DOM 刷新之后）。
        const loop = (frameTime: number): void => {
          if (cancelled) return

          if (clock && ruleset && renderer && pixiApp && playState !== 'loading') {
            frameStatistics.begin(frameTime)
            // 27-2：播放分支读到的谱面时刻（本帧没进播放分支则为 null）；回放失败同步复用它，不为同一帧再读一次时钟。
            let replayFailNowMs: number | null = null
            // 21c 号票：`resultsPending`（通关后等 `RESULTS_DISPLAY_DELAY_MS` 进结算的这段窗口）
            // 也要同步谱面时间——官方通关路径完全没有 `GameplayClockContainer.Stop()`（只有
            // `onFailComplete` 才停时钟，`Player.cs:1022`），时钟/HUD 在延迟期间照常推进。
            // 但不再调 `ruleset.advance()`/`replayPlayer.advanceTo()`：`isComplete()` 已经为真，
            // 没有更多物件要判，重复推进 ruleset 内部状态不是这条延迟窗口的职责，也不在本票范围内
            // 逐个核对四个模式的 `advance()` 幂等性。
            if (playState === 'playing' || playState === 'failing' || playState === 'resultsPending') {
              // 失败演出期间时钟照常推进，但随音轨频率斜坡减速（21d）：官方 `Track.Rate => AggregateFrequency.Value *
              // AggregateTempo.Value`（framework `osu.Framework/Audio/Track/Track.cs:110-112`）把频率调整乘进音轨速率，
              // 游戏时钟以音轨为源，`onFailComplete` 才停时钟（`Player.cs:1020-1022`）。本仓由 `AudioClock` 的斜坡同时作用在
              // 谱面时间上（`gameplayFailSequence.ts` 头注释）；`syncGameplayRate` 在这一段每帧调用，`setRate` 带着斜坡乘数重锚。
              // 物件继续被判定，`hasFailed` 已经闩锁，`HealthProcessor` 不会再因此改变血量。
              const nowMs = clock.getCurrentTimeMs()
              replayFailNowMs = nowMs
              trackTimeMs = nowMs
              // 36b 号票：故事板采样按帧触发——半开区间 `(游标, nowMs]`,与 seek/暂停/重开三条路径
              // 的游标同步见文件底部"36b 号票接线"一节；这里不看 `isWatching`,故事板音效不分真局/
              // 重看/autoplay,始终随谱面时间响。
              if (storyboardSamples.length > 0 && storyboardSamplePlayer) {
                const storyboardTriggers = advanceStoryboardAudioCursor(storyboardAudioCursor, storyboardSamples, nowMs)
                // #87：电台自动追帧（隐藏标签页、落后超过 200 ms）时游标照走、不放（官方 `samplePlaybackDisabled`，`Player.cs:564`）。
                if (storyboardTriggers.length > 0 && !(radioArbiter !== null && radioCatchingUp(document.hidden, nowMs - playfieldTimeMs))) storyboardSamplePlayer.trigger(storyboardTriggers)
              }
              // 23b 号票：必须在 `advance()`/`applyInput()` 之前同步——本帧接下来产生的判定要用
              // 这一刻算出的速率填 `HitEvent.gameplayRate`，见 `syncGameplayRate` 头注释。
              syncGameplayRate(nowMs)
              if (playState === 'playing' || playState === 'failing') {
                // 25 号票："播放只替换输入那一半，绝不代替玩法推进"——`replayPlayer` 非空时仍然是
                // `ruleset.advance()` 在真正推进玩法，`ReplayPlayer.advanceTo()` 内部只是在正确的
                // 谱面时刻把回放/autoplay 帧当作输入喂给同一个 `ruleset.applyInput()`。
                // 27-3d：挂着回放时按官方帧稳定的步子追到 `nowMs`，这一帧至多用 10 ms（前跳之后要多帧才追上）。
                if (replayPlayer) catchUpPlayfield(nowMs, MAX_CATCH_UP_MS)
                else if (radioArbiter?.driving()) advanceRadioPlayfield(radioArbiter, nowMs)
                else {
                  ruleset.advance(nowMs)
                  playfieldTimeMs = nowMs
                }
                scoreState = ruleset.getScoreState()
                // 24b 号票：MU/AP/AL/SG 每帧推进——四者都只在真人游玩时挂（`setUp*` 里已经按
                // `isWatching` 判过），这里不需要再重复判断，未挂时对应的状态是 `null`，各函数
                // 头部已经短路。
                advanceAutopilotMod(nowMs)
                advanceRelaxMod(nowMs)
                advanceMutedMetronome(nowMs)
                if (scoreState) applyMutedVolumesForCombo(scoreState.combo)
                if (inputBlockingGate) {
                  const isRewinding = nowMs < lastTrackTimeMsForGate
                  inputBlockingGate.update(nowMs, isRewinding)
                }
                lastTrackTimeMsForGate = nowMs
              } else {
                // 等结算：`ruleset` 已判完，不再推进；playfield 跟着音轨走（进度条两层合拢）。
                playfieldTimeMs = nowMs
              }
            } else if (playState === 'replayPaused' && replayPlayer && playfieldTimeMs < trackTimeMs) {
              // 27-3d：回放暂停中 seek 之后照样追（官方挂着回放时暂停也照跑 `FrameStabilityContainer` 的追帧）。时钟定格，目标就是 seek 落下的时刻。
              catchUpPlayfield(trackTimeMs, MAX_CATCH_UP_MS)
              scoreState = ruleset.getScoreState()
            }
            frameStatistics.checkpoint('judgement')
            // 自挂输入的渲染器（taiko）需要被告知"此刻允不允许玩"——它的键盘监听只随装配/重开挂卸，
            // 不随暂停装卸。每帧赋值是刻意的：重开会换掉 `renderer` 实例，用 `$effect` 反而要额外
            // 处理"新实例还没收到过通知"这一格。
            // 27-2：回放失败指示器每帧同步（暂停中也要：暂停时低通定格、越过 T_fail 时挂上）。
            syncReplayFail(replayFailNowMs)
            renderer.setInputEnabled?.(playState === 'playing' && !isWatching)
            // 39e：catch 的接盘区连击数跟着 HUD 淡入淡出（官方 `CatchComboDisplay` 绑 HUD 的显示状态）；在 `render()` 之前告诉它，同一帧生效。
            renderer.setHudVisible?.(computeShowHud(), playfieldTimeMs)
            // 17c / 17e：游玩光标（osu）。回放 / 自动游玩总显示；否则舞台必须是指针悬停处的光标提供者（暂停、恢复确认门、失败菜单盖住游玩区时悬停的是叠层，光标收起，
            // 菜单光标接手）；触屏且设置关着时不显示。
            // 128（官方 `OsuResumeOverlay.cs:82-83`）：恢复确认门是例外——门自己是光标提供者（`ResumeGate.cursorProvided`），门里游玩光标显示、菜单光标收起；
            // 门打开期间光标照真实指针画（`setLiveCursorPosition`，暂停时 ruleset 不收移动，位置不能再从样本里读），不推进时钟、不记输入。
            // 272：舞台矩形只在恢复门里用得上，门出现的那一帧取一次、之后用缓存（官方 `OsuResumeOverlay.PopIn` 才取一次位置，`:68-83`）；
            // 平时不读：起播那几百毫秒里过渡屏退场、工具栏滑出每帧都有脏排版，每帧读一次矩形就每帧逼一次整页排版（本机 30–72 ms）。
            if (renderer.setLiveCursorPosition) {
              const rect = playState === 'resumeGate' ? gateStageRect() : (stageRectCache = null)
              if (playState === 'resumeGate' && !isWatching && lastClientPointer && rect) {
                renderer.setLiveCursorPosition(lastClientPointer.x - rect.left, lastClientPointer.y - rect.top)
              } else renderer.setLiveCursorPosition(null)
            }
            const cursorVisible = gameplayCursorVisible({
              // #87：电台自动在打时同观看：光标总显示（指针不在游玩区上也显示自动的光标）。
              replay: isWatching || radioAutoState === 'auto',
              hovered: (stageEl !== undefined && cursorDisplay.isProviderHovered(stageEl)) || resumeGateRef?.cursorProvided() === true,
              lastInputTouch,
              showDuringTouch: getSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch),
            })
            if (playState === 'playing') lastFrameCursorVisible = cursorVisible
            renderer.setCursorVisible?.(cursorVisible)
            // 16c S4b：跳过按钮每帧一次（暂停中也要——淡入淡出、自动隐藏、阻尼走实时；进度与可用期走谱面时间 `trackTimeMs`，暂停时冻结），不另起 rAF（裁定 D）。
            skipOverlayRef?.step(trackTimeMs, performance.now())
            outroOverlayRef?.step(trackTimeMs, performance.now())
            // 16d：自动跳过（官方 `SkipOverlay.SkipWhenReady`，`SkipOverlay.cs:161-179`）：每 200 ms 点一次跳过，直到按钮不可用；点击与键盘同一个出口。
            if (autoSkip.queued) {
              const stepped = autoSkipStep(autoSkip, performance.now(), skipOverlayRef?.snapshot().inSkipPeriod === true)
              autoSkip = stepped.state
              if (stepped.fire) skipOverlayRef?.requestSkip()
            }
            // 16b：Player 入场动画（`Player.cs:1113-1163`）——读与过渡屏同一个可注入时钟；走完后入场层回到恒等变换。
            if (entryLayers && entryStartMs !== null && !entryLayers.done) {
              const entry = entryLayers.apply(loaderNow() - entryStartMs)
              entryHud = entry.done ? null : { scale: entry.scale, alpha: entry.alpha }
            }
            // 27-3d：物件层按 playfield 时刻画（官方 playfield 跟 `FrameStableClock`）；背景、故事板、跳过按钮仍跟音轨。
            renderer.render(ruleset, playfieldTimeMs)
            // 21e：失败演出的画面（官方 `FailAnimationContainer.Start()` 的画面部分，墙钟）。起点不是 null 时每帧写一遍：内容层、`.hud`、红闪、背景。
            // 演出结束后（失败层弹出、`playState` 变成 `failed`）仍写，保持最后一帧，直到重开或退出（都会卸载本组件）。
            if (failVisualStartMs !== null) applyFailVisual(performance.now() - failVisualStartMs, failVisualTerminal)
            // 05c：喷泉的这一帧（触发、粒子、发射音），画进 `scene.fountainRoot`，随下面的渲染一起出。
            fountains?.update(trackTimeMs, clockIsPlaying)
            // 341：休息段黑边的不透明度（官方 `LetterboxOverlay` 的淡入淡出，`:71-73`）：谱面时间驱动，和休息段覆盖层读同一份时间表；标志为假时整行跳过。
            if (letterboxPeriods) scene?.setLetterboxAlpha(stateAt(displayPeriodAt(letterboxPeriods, trackTimeMs), trackTimeMs).fadeAlpha)
            // 36c：背景 / 故事板的这一帧（dim、模糊缓存、故事板精灵的求值），之后一起画进同一个帧缓冲。
            // 349：先上传排着的纹理（官方预算），再求值与画：游玩中懒加载或换层预载的纹理也由这里上传。
            scene?.pumpUploads()
            scene?.update(trackTimeMs, storyboardPassing(), performance.now(), scenePlayback())
            pixiApp.render()
            frameStatistics.checkpoint('pixi')
            // 32b 号票：渲染主循环真正画完一帧——喂全局 FPS 计数器（`FpsMeter.svelte` 挂在
            // `App.svelte` 壳层，见 `fpsCounter.ts` 头注释"由渲染主循环调用 markRender()"）。
            globalFpsCounter.markRender()
            // 27-3d：追帧中（落后超过 200 ms，官方 `IsCatchingUp`，`FrameStabilityContainer.cs:186`）不放打击音，追近了才解除。
            if (pendingSeekSuppressionRelease && trackTimeMs - playfieldTimeMs <= CATCHING_UP_THRESHOLD_MS && !(radioArbiter !== null && document.hidden)) {
              pendingSeekSuppressionRelease = false
              samplePlayer.setSuppressed(false)
            }

            if (playState === 'playing') {
              // 先查 fail 再查 complete：taiko 恰好在最后一个物件判定时触发失败是一条真实陷阱
              // （`hasFailed` 与 `isComplete()` 同一帧同时为真）——必须先进 2.5 秒失败演出，
              // 不能让 complete 把它跳过去直接结算。
              // 27-2：回放里 HP 的失败已经过了门（`replayFailVeto`），不进实况演出，改由 `syncReplayFail` 演回放指示器。
              // 23b 号票 / 27-2：AC 的失败判定在 `checkAccuracyChallengeAfterJudgement` 里（每次判定提交之后），命中时经 HP
              // 闩锁，与 HP 的失败走同一个 `hasFailed`，所以这里只看 `hasFailed`，同一帧派发；回放里 AC 失败同样过门。
              if (!isWatching && scoreState?.hasFailed) dispatch({ type: 'fail' })
              else {
                // 36b 号票（票面验收第 2 条）：镜像官方 `checkScoreCompleted()` 的
                // `storyboardStillRunning` 分支（`Player.cs:839-843`）——通关但故事板还没放完时,
                // 先不 `dispatch({type:'complete'})`（对应官方先不 `progressToResults`）,等故事板
                // 放完（`trackTimeMs >= storyboard.latestEventTime`，下一帧自然重新判到这里）或
                // 玩家点跳过（37c：尾声跳过按钮，`skipOutroRequested`）。
                // `dispatch({type:'complete'})` 本身触发的 `scheduleResults` 效果仍然带官方那笔
                // 固定的 `RESULTS_DISPLAY_DELAY_MS`（`Player.cs:868` 的 `RESULTS_DISPLAY_DELAY`），
                // 两段延迟顺序相加，不是互相替代；点了跳过则不带（`progressToResults(false)`）。
                // 37c：出现 / 放行 / 延迟三个判断收在 `decideOutro`（官方出处见 `skipOutro.ts`）。
                const outro = decideOutro({
                  completed: ruleset.isComplete(),
                  storyboardDisplayed: computeVisualTargets().storyboardShown,
                  latestEventTimeMs: storyboard?.latestEventTime ?? null,
                  trackTimeMs,
                  skipRequested: skipOutroRequested,
                })
                syncOutroOverlay(outro.overlay)
                if (outro.progress) dispatch({ type: 'complete', withDelay: outro.withDelay })
              }
            }
          }

          frameStatistics.seal()
          if (playState !== 'finished') rafHandle = requestAnimationFrame(loop)
        }
        frameLoop = loop
        cancelAnimationFrame(loadingRaf)
        rafHandle = requestAnimationFrame(loop)
        syncHiddenTick() // #87：起跑时标签页已经隐藏（漫游里切走等它加载完）
      } catch (err) {
        // 48u：装配失败，渲染器不会来了：在等它的换层预载就此放手（不让换层一直挂着）。
        resolveSkinSwapRenderer(null)
        loadError = errorText(err)
        // 16b：官方 `PlayerLoader.cs:726-729` 加载失败就 `Exit()`——没有这一条，过渡屏会一直等一个永远不会就绪的装配。
        // 已经被卸载（`cancelled`）之后的失败不上报：那是退出途中的自然产物，不该再触发一次导航。
        if (!cancelled) onLoadError?.(loadError, err)
      }
    })()

    return () => {
      markTeardown(TEARDOWN_MARKS.syncBegin)
      cancelled = true
      // 48u：退出换层（见装配前的 `registerSkinSwapParticipant`）；在等渲染器的预载就此放手。
      unregisterSkinSwap()
      resolveSkinSwapRenderer(null)
      unsubscribeHitSoundSettings()
      for (const off of offHooks) off()
      offHooks.length = 0
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owSkipCount?: number }).__owSkipCount
        delete (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount
        delete (window as unknown as { __owGameplayStartTimeMs?: number }).__owGameplayStartTimeMs
        delete (window as unknown as { __owRoamResume?: unknown }).__owRoamResume
      }
      clockIsPlaying = false
      stopReplayFailSound()
      stopLiveFailSound()
      clearTimeout(failAnimationTimeoutHandle)
      clearTimeout(resultsDelayTimeoutHandle)
      cancelAnimationFrame(rafHandle)
      cancelAnimationFrame(loadingRaf)
      resizeObserver?.disconnect()
      input?.detach()
      modeInput?.detach()
      maniaTouchRef?.releaseAll() // #159：卸载前先把触屏层按着的列送松开（触屏层自己随后随组件卸载摘监听）
      recordingPatch?.restore()
      playbackPatch?.restore()
      if (stageEl && stagePointerMoveHandler) {
        stageEl.removeEventListener('pointermove', stagePointerMoveHandler)
        stageEl.removeEventListener('pointerdown', stagePointerMoveHandler)
      }
      holdDriver?.dispose() // 16d：取消按住的帧，撤掉音量压低（官方 `HoldToConfirmOverlay.Dispose` → `RemoveAudioAdjustments`）
      holdDriver = null
      window.removeEventListener('keydown', onGlobalKeydown)
      window.removeEventListener('resize', invalidateStageRect)
      window.removeEventListener('keyup', onGlobalKeyup)
      window.removeEventListener('pointerdown', onGlobalPointerdown, true)
      window.removeEventListener('pointermove', trackClientPointer, true)
      window.removeEventListener('pointerdown', trackClientPointer, true)
      window.removeEventListener('pointerup', onGlobalPointerup, true)
      window.removeEventListener('auxclick', onGlobalAuxclick, true)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('blur', onWindowBlurCapture, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      syncHiddenTick() // `cancelled` 已置位：撤掉隐藏标签页的定时器
      frameLoop = null
      // 顺序：渲染器先排空自己的池（含皮肤纹理引用的清理，此时 `scene.playfieldRoot` 里它加的子节点被摘空），
      // 再销毁场景（故事板精灵 → 纹理缓存 → 背景含 RT 与背景图 → 玩法根，钩子一并摘除），最后归还 Pixi 应用
      // （141：`PixiApp.dispose()` 只摘下 stage 的子节点、不销毁它们，应用留给下一局，
      // 见 `PixiApp.ts`——必须先让渲染器与场景把自己的东西清干净）。
      // 213：装配走完（渲染器在）的一局，这几步是卸载里最重的一段（远端 4–10 ms），整段挪到空闲时段逐项做（`deferredDisposal.ts`；
      // 官方 `Player.cs:1198`：子组件的销毁是异步的）。顺序不变；下一局取 Pixi 应用之前会先把排着的做完（`acquirePixiApp`），所以归还语义照旧。
      // 装配中途被取消的一局（渲染器还没建）没有多少东西可销毁，仍然当场做完（36c 用例 11b 守「卸载那一刻场景已销毁」）。
      const doomed = { renderer, fountains, scene, entryLayers, pixiApp }
      fountains = null
      scene = null
      entryLayers = null
      const heavySteps: DisposalStep[] = [
        { name: 'renderer', run: () => doomed.renderer?.dispose() },
        { name: 'fountains', run: () => doomed.fountains?.dispose() },
        { name: 'scene', run: () => doomed.scene?.dispose() },
        // 16b：入场层的子节点已经随 `scene.dispose()` 销毁（销毁时自己摘出父节点），这里只销毁入场层与背景压暗层本身。
        { name: 'entryLayers', run: () => doomed.entryLayers?.dispose() },
        { name: 'pixiApp', run: () => doomed.pixiApp?.dispose() },
      ]
      if (renderer) {
        // canvas 移出 DOM 仍然同步（141：结算页 / 选歌页上不再留着游玩的最后一帧，局间 canvas 不在 DOM 里）；Svelte 的退场过渡期间整支 DOM 还在，不靠它摘。
        pixiApp?.detach()
        deferDisposal(heavySteps)
      } else {
        for (const step of heavySteps) step.run()
      }
      // 39b 号票：离开游玩屏清空谱面层——见上方装配处注释。218：同步做（213 曾把它排进延后队列最后一项，因为 mania 渲染器销毁时会读在用的皮肤纹理；
      // 渲染器销毁路径不再读皮肤，所以退出那一刻就清，退出后同一帧 `currentSkin` 已不含谱面层，延后的销毁不受影响）。
      // 下一局的谱面层是在它挂载装配时设的，在这一步之后；它取 Pixi 应用之前排着的销毁会先做完（`acquirePixiApp`）。
      setBeatmapSkinLayer(null)
      clock?.dispose()
      failLowpass?.disconnect()
      failHighpass?.disconnect()
      // 28b 号票：离开游玩屏（结算/退出）——停掉所有仍在播放的一次性/轮转打击音,并让下一局
      // （可能是完全不同的谱面）的归档候选名互不串味（见 `SamplePlayer.setBeatmap` 头注释）。
      ruleset?.setSoundListener(null)
      ruleset?.setInputListener(null)
      samplePlayer.setBeatmap(null)
      storyboardSamplePlayer?.dispose()
      storyboardSamplePlayer = null
      // 49f：离开游玩释放解码 / 伸缩缓存；重开的移交（`handOffRestart`）把它留给紧接着挂上的新一局（新一局在 `onTeardown` 之后才挂）。
      if (!restartHandedOff && !finishedToResults) playTrackCache.release()
      markTeardown(TEARDOWN_MARKS.syncEnd)
      onTeardown?.()
    }
  })
</script>

<main data-testid="gameplay" data-play-state={playState} data-playing-state={localPlayingState} onwheel={handleGameplayWheel}>
  <!-- 36c：背景、故事板（含 Overlay 层）与玩法一起画进 `.stage` 里的那一块不透明 Pixi 画布（见 `GameplayScene.ts`），
       不再有 DOM 的背景层与故事板层。官方 `Player.cs:438-537` 的层次：背景在 Player 之下的背景屏幕栈里，
       故事板在垫层（`DimmableStoryboard`），`OverlayLayerContainer.CreateProxy()` 画在玩法之前面——
       场景树的先后顺序就是这个层次。HUD、暂停菜单、恢复确认门、错误条是普通混合，留在 DOM 里盖在画布上面。 -->

  {#if loadError}
    <p class="feedback error" data-testid="gameplay-error">{loadError}</p>
  {/if}

  <!-- 243：HUD 的内容（真 HUD 与加载期的预热副本共用，见 `hudPrewarmScore`）。 -->
  {#snippet hudContent(score: ModeRulesetScoreState, primary: boolean)}
    <!-- 07b：官方 Argon HUD 整套（血条、分数、准确率、连击、判定误差条、歌曲进度、按键计数器）。进度条是 27-3b 的 `WatchProgress`：观看时可交互（`SongProgress.cs:84-89`），实况只读（第一阶段审查裁定 6）。
         43p（N6）：准确率文字走 `FormatUtils.FormatAccuracy`（向下取整、永不进位），在 `ArgonAccuracyCounter` 里。 -->
    <ArgonHud
      mode={hudMode}
      {score}
      meterWindows={hudMeterWindows}
      scrollDirection={hudScrollDirection}
      {keyCounterStore}
      keyCounterActionIds={keyCounterActionIdsList}
      replayLoaded={isWatching}
      mods={hudDisplayMods}
      revealed={primary && (entryHud === null || entryHud.alpha > 0)}
      onTopRightBottom={primary ? (units) => (hudTopRightBottom = units) : undefined}
      onBottomRightLift={primary ? (units) => (hudBottomRightLift = units) : undefined}
      songProgress={{
        // #121：漫游实况局电台自动在手时进度条可拖（同观看局）。
        interactive: isWatching || (radioAutoState === 'auto' && playState === 'playing'),
        progress: watchProgressValue,
        audioProgress: watchAudioProgressValue,
        firstHitMs: menuPlayableBounds.startMs,
        lastHitMs: menuPlayableBounds.endMs,
        timeMs: trackTimeMs,
        objects: hudGraphObjects,
        onSeek: onWatchProgressSeek,
      }}
      shown={showHud}
      playfieldLayerShown={!cinemaOn}
      catchingUp={hudCatchingUp}
      seekSerial={meterSeekSerial}
      paused={playState === 'loading' || playState === 'paused' || playState === 'resumeGate' || playState === 'replayPaused' || playState === 'failed'}
    >
      <!-- 40：排行榜是 Argon 主 HUD 清单的第一项（`ArgonSkin.cs:109-139`），所以挂在主件层的最前面、随它一起显隐；官方重开是整块重建 Player，这里按重开次数重建（本局名次从零算起）。 -->
      {#key retryCount}
        <GameplayLeaderboard
          history={leaderboardHistory}
          {score}
          trackedLabel={replay === undefined && autoplay ? 'Autoplay' : t(GameplayStrings.playerYou)}
          playingState={localPlayingState}
          {holdingForHud}
        />
      {/key}
    </ArgonHud>
  {/snippet}

  <!-- 32b 号票 / 48j：`showHud`（HUD 可见性设置、按住显示 HUD、Cinema）管整份主 HUD 的显隐——官方 `HUDOverlay.updateVisibility()` 同样是整份 HUD 一起
       `ShowHud.Value`（`HUDOverlay.cs:333-359`），不是逐个组件各自判断。淡入淡出与「游玩区层不随 HUD 隐藏」在 `ArgonHud` 里（`shown` / `playfieldLayerShown`）。
       `data-hud-visible` 是此刻的 `ShowHud`；看得见与否读 `hud-main` 的计算样式（淡出走完之后 `visibility: hidden`）。 -->
  <div
    class="hud"
    data-testid="hud"
    data-hud-visible={showHud}
    style:opacity={entryHud ? entryHud.alpha : undefined}
    style:transform={hudStyle.transform}
    style:filter={hudStyle.filter}
  >
    {#if scoreState}
      {@render hudContent(scoreState, true)}
      <!-- 13hm：不在 `hudContent` 里（它要渲染两份）、不随 `showHud` 显隐（官方右下元素组不在 `hideTargets`，`HUDOverlay.cs:178`）。 -->
      <!-- #159：挂了 mania 触屏层或 taiko 触屏鼓区时按钮挪到右上（右上元素组之下），不压在下半屏的触摸格、鼓区上。 -->
      <HoldForMenuButton
        bind:this={holdForMenuRef}
        controller={holdForMenu}
        alwaysShow={alwaysShowHoldForMenu}
        activationDelayMs={holdForMenuDelayMs}
        bottomLiftUnits={hudBottomRightLift}
        topAnchorUnits={maniaTouchOn || taikoTouchOn ? (hudTopRightBottom ?? 0) : null}
      />
    {/if}
  </div>

  <!-- 243：加载期的 HUD 预热副本（见 `hudPrewarmScore`）：盖在过渡屏下面，透明度 0.001，几帧后在放行之前卸掉。 -->
  {#if hudPrewarmScore}
    <div class="hud" aria-hidden="true" inert use:stripTestIds style:opacity={HUD_PREWARM_ALPHA}>
      {@render hudContent(hudPrewarmScore, false)}
    </div>
  {/if}

  <div class="stage" data-testid="playfield-stage" bind:this={stageEl} style:touch-action={touchLayerOn ? 'none' : undefined}></div>

  <!-- #159：mania 触屏层（官方 `ManiaTouchInputArea`）：画布之上、HUD 之下。 -->
  {#if maniaTouchOn && maniaTouchColumns > 0}
    <ManiaTouchOverlay
      bind:this={maniaTouchRef}
      columns={maniaTouchColumns}
      toTrackTimeMs={(ts) => (clock ? correctedTrackTimeMs(ts, clock) : 0)}
      apply={(e) => ruleset?.applyInput(e)}
    />
  {/if}

  <!-- 07b / D318：血量低时的红边（官方 `FailingLayer`）。`HUDOverlay` 的直接子件、不在 HUD 可见性容器里，所以与 HUD 可见性设置无关；层次在玩法（`.stage`）之上、HUD（`.hud`）之下。 -->
  {#if scoreState}
    <FailingLayer health={scoreState.health} mode={hudMode} />
  {/if}

  <!-- 21e：实况失败的红闪（官方 `redFlashLayer`，`FailAnimationContainer.cs:93-100`、`:135-136`，开着 `FadePlayfieldWhenHealthLow` 才出现）：内容层的兄弟，盖在内容层（含 HUD）上面，
       不缩放、不变灰；红 0.6、加法混合（`plus-lighter`），透明度 1 → 0（1000 ms，墙钟）。为 0 时不渲染。只在实况失败时出现（看回放不出现）。 -->
  {#if failVisualRedFlashAlpha > 0}
    <div class="fail-red-flash" data-testid="fail-red-flash" style:opacity={failVisualRedFlashAlpha}></div>
  {/if}

  <!-- 100：休息段覆盖层（官方 `BreakOverlay`，`Player.cs:502-507`）：不在 HUD 里（HUD 隐藏时照样显示），谱面时间驱动；层次在 `.hud`(5) 与跳过按钮(8) 之间。失败演出里随内容层退场（官方挂在 `failAnimationContainer` 里）。
       CN 局里不显示（`ModCinema.cs:48` 的 `BreakOverlay.Hide()`，无时长）。 -->
  {#if scoreState}
    <BreakOverlay
      breaks={playedBeatmap.breaks}
      timeMs={trackTimeMs}
      accuracy={scoreState.accuracy}
      rank={scoreState.rank}
      shown={playState !== 'failing' && playState !== 'failed' && !cinemaOn}
      centreAlpha={stableBreakCentreAlpha(scoreState.health)}
    />
    <!-- #198 stable：休息段一半时的 section-pass / fail（wiki：mania 没有）。显示条件跟休息段覆盖层一样。 -->
    {#if stableKit && playMode !== 'mania'}
      <StableSectionResult
        breaks={playedBeatmap.breaks}
        timeMs={trackTimeMs}
        health={scoreState.health}
        images={stableKit.section}
        samples={stableKit.sectionSamples}
        playCue={playStableCue}
        shown={playState !== 'failing' && playState !== 'failed' && !cinemaOn}
      />
    {/if}
  {/if}

  <!-- #198 stable：开场倒数（ready、3、2、1、go），见 `stablePlay/StableCountdown.svelte`。 -->
  {#if stableKit && stableCountdown}
    <StableCountdown timings={stableCountdown} timeMs={trackTimeMs} images={stableKit.countdown} samples={stableKit.countdownSamples} playCue={playStableCue} />
  {/if}

  <!-- 16c S4b：前奏跳过按钮（官方 `SkipOverlay`）。层次：`.hud`(5) 之上、暂停菜单 / 恢复确认门(20) 之下；`SkipOverlay` 不是 `.stage` 的子节点，
       带子上的点击到不了 `InputCapture`（只挂在 `.stage` 子树），语义与官方「按钮在队列里时吃掉按下」一致。每局 `{#key}` 换新实例。 -->
  {#if skipRun}
    {#key skipRun.epoch}
      <SkipOverlay
        bind:this={skipOverlayRef}
        kind="intro"
        startTimeMs={skipRun.gameplayStartTimeMs}
        displayTimeMs={skipRun.runStartTimeMs}
        pointerBlocked={playState === 'paused' || playState === 'resumeGate'}
        onSkip={performIntroSkip}
        stableSkip={stableKit?.skip ?? null}
      />
    {/key}
  {/if}
  <!-- 37c：尾声跳过按钮（官方 `skipOutroOverlay`，`Player.cs:514-518`）：同一个组件、同一层次；通关且故事板还在放时才挂（`syncOutroOverlay`），点击 / 键盘触发 `skipOutroRequested`。 -->
  {#if outroRun}
    {#key outroRun.epoch}
      <SkipOverlay
        bind:this={outroOverlayRef}
        kind="outro"
        startTimeMs={outroRun.startTimeMs}
        displayTimeMs={outroRun.displayTimeMs}
        pointerBlocked={playState === 'paused' || playState === 'resumeGate'}
        onSkip={() => (skipOutroRequested = true)}
        stableSkip={stableKit?.skip ?? null}
      />
    {/key}
  {/if}

  <!-- 27-3：回放浮层（官方 `ReplayOverlay`）：横幅与回放面板在同一个容器里，Ctrl+H 与设置 `SETTINGS_SCHEMA.replaySettingsOverlay` 一起淡入淡出 200 ms OutQuint
       （`ReplayOverlay.cs:19`、`:36-60`）。官方挂在 `GameplayClockContainer` 下、HUD 之外，所以不随 HUD 可见性隐藏；层次在跳过按钮(8)之上、
       红闪(10) 与菜单(20) 之下。 -->
  {#if isWatching}
    <div class="watch-overlay" data-testid="watch-overlay" data-visible={watchOverlayShown} class:watch-overlay-hidden={!watchOverlayShown}>
      {#if playState !== 'loading'}
        <WatchBanner playerName={replay ? t(GameplayStrings.playerYou) : 'Autoplay'} beatmapTitle={watchBannerTitle} dateText={watchBannerDate} />
      {/if}
      <WatchControls
        active={watchOverlayShown}
        cogTop={hudTopRightBottom === null ? '0px' : `calc(var(--hud-u) * ${hudTopRightBottom})`}
        analysis={playMode === 'osu'}
        paused={playState === 'replayPaused'}
        {userRate}
        groupExpanded={playbackControlsExpanded}
        onToggleGroupExpanded={() => setSetting(SETTINGS_SCHEMA.replayPlaybackControlsExpanded, !playbackControlsExpanded)}
        onUserRateInput={setUserPlaybackRate}
        onSeekBy={onWatchSeekButton}
        onStep={onWatchStepButton}
        onTogglePause={() => performWatchAction('togglePauseReplay')}
        onRepeatTick={(pitch) => samplePlayer.playRepeatTick(pitch)}
      />
    </div>
  {/if}

  <!-- #170：漫游实况局电台自动在手时，同一块回放面板（只有 seek 与倍速）：Shift 快进、倍速滑块、±1 / ±10 秒都走观看局的实现（`performWatchAction`、`setUserPlaybackRate`、
       `requestWatchSeek` 落到 `radioSeek`）。真人接手时倍速回到 1（`resetRadioPlaybackRate`），面板随之撤下。官方没有电台，见 #87。 -->
  {#if radioAvailability === 'available' && radioAutoState === 'auto' && playState === 'playing'}
    <div class="watch-overlay" data-testid="radio-watch-overlay" data-visible={watchOverlayShown} class:watch-overlay-hidden={!watchOverlayShown}>
      <WatchControls
        radio
        active={watchOverlayShown}
        cogTop={hudTopRightBottom === null ? '0px' : `calc(var(--hud-u) * ${hudTopRightBottom})`}
        analysis={false}
        paused={false}
        {userRate}
        groupExpanded={playbackControlsExpanded}
        onToggleGroupExpanded={() => setSetting(SETTINGS_SCHEMA.replayPlaybackControlsExpanded, !playbackControlsExpanded)}
        onUserRateInput={setUserPlaybackRate}
        onSeekBy={onWatchSeekButton}
        onStep={() => {}}
        onTogglePause={() => {}}
        onRepeatTick={(pitch) => samplePlayer.playRepeatTick(pitch)}
      />
    </div>
  {/if}

  <RadioAutoHint shown={radioAutoState === 'auto' && playState === 'playing'} />

  <!-- #192：触屏的显式暂停钮（手机没有 Esc）。实况局 = Esc 的暂停；观看局 = 回放暂停，停住后给「继续」「退出」。点它不算游玩输入（不在 `.stage` 里，见组件头注释）。 -->
  {#if touchPausePhase !== null}
    <GameplayTouchPause
      phase={touchPausePhase}
      onPause={() => (isWatching ? performWatchAction('togglePauseReplay') : requestPause('key'))}
      onResumeWatch={() => performWatchAction('togglePauseReplay')}
      onQuitWatch={() => requestPause('key')}
    />
  {/if}
  <RewindHint shown={radioAvailability === 'available' && (playState === 'failing' || playState === 'failed')} />

  {#if playState === 'paused'}
    <PauseMenu
      selectedIndex={menuSelection}
      {retryCount}
      songProgressPercent={menuSongProgressPercent}
      accuracyText={menuAccuracyText}
      onSelect={(index) => (menuSelection = index)}
      onActivate={activateMenuButtonById}
      {roamSave}
      {onRoamSave}
      radioAuto={pauseRadioAuto}
      onRadioAuto={onPauseRadioAuto}
      stableSkin={stableKit ?? undefined}
    />
  {:else if playState === 'failed'}
    <FailMenu
      selectedIndex={menuSelection}
      {retryCount}
      songProgressPercent={menuSongProgressPercent}
      accuracyText={menuAccuracyText}
      {saveState}
      onSelect={(index) => (menuSelection = index)}
      onActivate={activateMenuButtonById}
      onSave={onSaveButtonClick}
      onSaveFocus={() => (menuSelection = null)}
      stableSkin={stableKit ?? undefined}
    />
  {:else if playState === 'resumeGate'}
    <ResumeGate
      bind:this={resumeGateRef}
      kind={playMode === 'osu' ? 'click' : 'countdown'}
      mode={hudMode}
      x={resumeCursorPos.x}
      y={resumeCursorPos.y}
      pointer={resumeGatePointer}
      onResumeConfirmed={confirmResumeGate}
    />
  {/if}
  {#if isWatching && replayFailView?.visible}
    <ReplayFailIndicator alpha={replayFailView.textAlpha} scale={replayFailView.scale} onGoToResults={requestReplayGoToResults} />
  {/if}
  <!-- 16d：按住 `quickRetry` / `quickExit` 的全屏黑层（官方 `HoldToConfirmOverlay`）。层级 19：在失败指示器（15）之上、暂停层与失败层（20）之下、
       过渡屏（20，后挂的在上）之下——重开后新出现的过渡屏不能被它盖住。 -->
  {#if holdOverlayAlpha > 0}
    <HotkeyHoldOverlay alpha={holdOverlayAlpha} zIndex={19} />
  {/if}
</main>

<style>
  main {
    position: relative;
    width: 100%;
    height: 100vh;
    overflow: hidden; /* 舞台外层可以裁剪——playfield 本身的合法溢出发生在 <canvas> 内部坐标里，
                         不是靠这层裁剪定义边界，见 PlayfieldTransform.ts 头注释。 */
    background: #000;
  }

  .stage {
    position: absolute;
    inset: 0;
    z-index: 1; /* 36c：这块不透明画布就是整个游玩画面（背景 + 故事板 + 玩法）；`.hud`(5) 与暂停菜单等盖在它上面。 */
  }

  /* PixiApp 会把 <canvas> 挂进 .stage；canvas 本身不设置任何 overflow/裁剪相关样式，
     approach circle 起手的 4 倍半径溢出与打击反馈完全由渲染器算出的坐标决定。 */
  .stage :global(canvas) {
    display: block;
    width: 100%;
    height: 100%;
  }

  .feedback.error {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--danger);
    background: rgba(0, 0, 0, 0.85);
    padding: 2rem;
    text-align: center;
  }

  .hud {
    position: absolute;
    inset: 0;
    z-index: 5;
    pointer-events: none; /* HUD 不吃鼠标事件——判定输入落在下面的舞台 canvas 上 */
    color: #fff;
    font-family: var(--font-family-base, sans-serif);
  }

  /* 21e：实况失败红闪。z-index 在 `.hud`(5) 之上、回放失败指示器(15) 与菜单(20) 之下；加法混合（官方 `Additive`）。 */
  .fail-red-flash {
    position: absolute;
    inset: 0;
    z-index: 10;
    pointer-events: none;
    background-color: var(--fail-red-flash);
    mix-blend-mode: plus-lighter;
  }

  /* 27-3：回放浮层。隐藏时先淡出再 `visibility: hidden`（不再接指针），显示时立即可见再淡入。 */
  .watch-overlay {
    position: absolute;
    inset: 0;
    z-index: 9;
    /* 50a：回放界面的单位。官方回放浮层在屏幕层里，屏幕层的缩放链按 1024 × 768 参考画布取短边（`DrawSizePreservingFillContainer`，`OsuGame.cs:940`），
       一个官方单位 = `--hud-u` 个屏幕像素，与 HUD（`ArgonHud.svelte` 的 `.hud-root`）同一个量；横幅与回放面板都乘它。游玩时工具栏隐藏，屏幕层单位等于外层的 `--s1`，两者相等。
       容器就是这一层自己（铺满游玩屏），后代里 `cqw` / `cqh` 以它为准。1 px 的描边不乘。 */
    container-type: size;
    --hud-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    pointer-events: none;
    opacity: 1;
    transition:
      opacity 200ms var(--ease-out-quint),
      visibility 0s linear 0s;
  }

  .watch-overlay-hidden {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 200ms var(--ease-out-quint),
      visibility 0s linear 200ms;
  }

  /* 07b：血条、分数、准确率、连击、进度等的位置与样式随官方 Argon HUD 搬进了 `hud/` 下各组件（坐标代数见 `hud/hudLayout.ts`）；
     32b 修复轮 6 在这里记的分数坐标（x = 250、y = 50，`ArgonSkin.cs:191-192`）现在是 `hudLayout.ts` 的 `PLACEMENTS.score`。 */
</style>
