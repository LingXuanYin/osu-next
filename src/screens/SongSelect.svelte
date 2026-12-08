<script lang="ts">
  // 34 号票：选歌页完整功能。16 号票留下的最小版本（导入→列出→点开始）在这里被整屏替换，
  // 但 `data-testid` 契约（`song-select` / `osz-file-input` / `start-difficulty` / `import-error` /
  // `start-error` / `empty-library`）原样保留——16/28/31 号票的既有 Playwright spec 直接依赖它们
  // （`tests/smoke.spec.ts` 还断言了 `<h1>` 的文本必须是「选歌」；43c 起该标题视觉隐藏、仍在无障碍树里），改这些名字或语义会静默破坏
  // 不属于本票所有权范围的测试。开局钩子是挂在**选中的**难度面板文字区上的测试钩子（点它 = 点选中的行 = 开局，官方 `BeatmapCarousel.cs:380-385`）。
  //
  // **已知偏离 `design/screen-song-select.html`**：这是一条 34 号票时期的历史取舍——当时硬约束 3
  // （不能跑 `npm run preview`/Playwright/截图）与"改→截图→肉眼看→再改，最少三轮"的视觉验证循环
  // 互相矛盾，没有能看见渲染结果的手段，与其复刻一份自己也无法验证对错的布局，不如先做纯功能版本。
  // 43c 已补上官方三列骨架与页脚，43d 已把左列改成官方 `BeatmapTitleWedge` + `BeatmapDetailsArea`
  // （详情/排行榜），AR/OD/CS/HP 已在标题楔形里按官方模式字段呈现。**仍未搬**的只有稿子的舞台外壳
  // （`.ss-stage` 固定 1280×780 画布 + 背景大图揭示动效）与谱面集两级轮播。具体偏离点：
  //   - 43o（2026-10-16）：谱面集两级轮播已落地——集合面板（点它选推荐难度并展开）、展开后的集内难度面板、分组标题（同一时刻只展开一个分组），
  //     面板高度按种类变（54 / 72 / 45 / 72 单位），虚拟列表改按前缀和 + 二分算范围。规则表、官方出处与设计在
  //     `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md`，纯函数在 `songSelectCarousel.ts`、`songSelectLayout.ts`、
  //     `songSelectVirtualList.ts`、`songSelectSpread.ts`、`songSelectStarColour.ts`。这里只接线。
  //   - 43d（2026-10-07 云 GPU 验收，报告 `.scratch/rebuild/lane-reports-2026-10-01/43d-report.md`）：
  //     左列是官方标题楔形 + 本地详情/排行榜，Mods / Random / Options 在页脚三槽，点 logo 开始当前
  //     难度，页脚返回先关面板再回主菜单。斜切只在叶子装饰上，含确认框的内容祖先不建层叠上下文；
  //     几何与末尾留白沿 43c。D61 / D66 / D67 已核销。
  //   - 文字随两层缩放：左列、本地排行面板与筛选栏（43f）已接 `--ss-u`；轮播行仍是固定
  //     字号（DEBTS D74 → 43g）；Mods 浮层内部已按官方 `ModSelectOverlay` 的控件语言接 `--ss-u`（43j，D75）。
  //   - 完整列表首部/居中/横向偏移仍由D70/43g承接，筛选外观仍由D69/43f承接。
  //   - 无mod星级标签是当前边界：D72/D73→43i承接mods星级/selected-mods排行。随机（集合/难度取样、历史、回退、
  //     Shift/右键/F2/Shift+F2）由 43h 落地（D71），规则在 `songSelectRandom.ts`。
  //
  // **22 号票：核心 mod 面板**——替换掉了 34 号票的临时 HR/EZ/DT/HT 四键互斥占位符。
  //   - mod 集合与互斥组来自 `src/mods/catalogue.ts`（本票范围只暴露 EZ/HR/HT/DC/DT/NC 六个——
  //     其余核心集 mod 在这一批次没有任何实现，CLAUDE.md"面板中不存在可勾选但无效的 mod"不允许
  //     摆样子）。
  //   - 选中的 mod 随 `onStart` 的 `mods` 字段传出去，**传出去的 `beatmap` 是未烤过的生谱面**，
  //     HR/EZ 由 `Gameplay.svelte` 按 `mods` 烤唯一一次。⚠️ 这里一度自己先烤了一遍：当时
  //     `App.svelte` 没把 `mods` 转下去，`Gameplay` 那一遍恰好是空操作，所以没露馅；一旦接上线，
  //     HR 就会被烤两遍——`applyModsToBeatmap` 不幂等，反射两次等于没反射。回放重看走的也是
  //     "生谱面 + mods → Gameplay 烤一次"，两条路径必须同一个约定（`tests/mods-bake-once.spec.ts`）。
  //   - mod 面板两项设置（热键风格 Sequential/Classic、搜索框默认展开）是设置键 `modSelectHotkeyStyle` /
  //     `modSelectTextSearchStartsActive`，只在设置页（用户界面 → 选歌）里改，面板里不再内嵌控件（51 R2，官方 `SongSelectSettings.cs`）。
  import { onDestroy, tick, untrack } from 'svelte'
  import { library, reconcileLibrary, deleteBeatmapSet, type StoredBeatmapSetMeta } from '../storage/library.ts'
  import { onLocalLibraryChanged } from '../storage/localLibraryChanged.ts'
  import { jukeboxTrackFor } from './jukeboxTrack.ts'
  import type { ImportOutcome } from '../storage/import.ts'
  import { appImportFlow, calculateStarRating } from '../storage/appImportFlow.ts'
  import type { ImportRunReport } from '../storage/importFlow.ts'
  // 32c 第一阶段（D109）：浮层（设置抽屉、点唱机、通知）打开时，选歌页自己的热键不响应（`overlayGate.ts`）。
  import { screenHotkeysEnabled } from '../shell/overlayGate.ts'
  // 133：外壳的「当前有模态浮层」状态（确认框 / 设置抽屉 / 点唱机浮层），取代对 `[role="alertdialog"]` 等 DOM 节点的探测。
  import { modalOverlayOpen } from '../shell/modalOverlay.ts'
  // 32c 第二阶段 H3：键盘事件的作用域把工具栏按钮算进来（规则与出处在 `screenKeyScope.ts`）。
  import { keyInScreenScope, keyTargetPlaceOf } from '../shell/screenKeyScope.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import Icon from '../shell/Icon.svelte'
  import Triangles from '../shell/Triangles.svelte'
  import { DEFAULT_NEVER_FIXED_WIDTH } from '../shell/fixedWidth.ts'
  // 46d 2b：星级胶囊（`StarRatingDisplay`）的数字定宽。46f：星号不再是文字，是胶囊里的 `Icon`（star），文字只剩数字与小数点，排除表与缺省表相同。
  const STAR_PILL_EXCLUDE: readonly string[] = DEFAULT_NEVER_FIXED_WIDTH
  // 35 号票：谱面库管理——软隐藏/恢复、标记已游玩/未游玩。两个 store 按 `beatmapMd5` 为主键，
  // 独立于 `library.meta`（`libraryFlags.ts` 头注释解释了为什么不能塞进 `StoredDifficultyMeta`：
  // `import.ts` 替换与 `reconcileLibrary` 自愈都会整份重建 meta，塞进去的字段会被冲掉）。
  import {
    hiddenDifficultiesStore,
    lastPlayedStore,
    loadHiddenMd5s,
    loadLastPlayedMap,
    isDifficultyHidden,
    canHideDifficulty,
    hideDifficulty,
    restoreDifficulty,
    restoreAllHiddenInSet,
    markPlayed,
    markNotPlayed,
  } from '../storage/libraryFlags.ts'
  import { loadOszDifficulty, getArchiveFile, type BeatmapArchive } from '../beatmap/osz.ts'
  import { SetArchiveCache } from './songSelectArchiveCache.ts'
  // 34b 号票（U12 漏接修复）：星级不再在主线程同步算，只经 `workerClient.ts` 请求（见 `appImportFlow.ts` 的 `calculateStarRating`，34c 起从本文件挪到那里）。
  import { achievableMaxCombo } from '../scores/scoreMaxCombo.ts'
  import type { Beatmap, RulesetId } from '../beatmap/types.ts'
  import {
    flattenLibrary,
    parseSearchQuery,
    filterRows,
    sortRows,
    sortDirectionLabel,
    effectiveDescending,
    groupRows,
    groupModeForRuleset,
    isGroupModeAvailable,
    favoriteKey,
    setMetadataOf,
    isSortMode,
    isGroupMode,
    presentRowFor,
    type SongSelectRow,
    type SortMode,
    type GroupMode,
  } from './songSelectFilter.ts'
  import StarRangeSlider from './StarRangeSlider.svelte'
  import { SONG_SELECT_EXIT_MS } from './songSelectTransitions.ts'
  import { dampContinuously } from '../engine/clockInterpolation.ts'
  import { FilterDebounce, type FilterInputs } from './songSelectFilterDebounce.ts'
  import { normaliseStarRange, starRangeFilter, STAR_RANGE_DEFAULT, STAR_RANGE_DEFAULT_UPPER, type StarRange } from './songSelectStarRange.ts'
  import { favoritesStore, loadFavoriteKeys, toggleFavorite } from './songSelectFavorites.ts'
  import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
  // 35b 号追加票：导入（重导入替换）刷新谱面库之后按官方规则重新取选中项，见 `reacquireSelectionAfterImport()`。
  // 35c 号追加票：另外四条「当前没有可用选中项」的回落（隐藏 / 删除 / 无选中随机 / 单结果自动选），
  // 出处逐条见 `songSelectReacquire.ts` 里各函数的头注释。
  import {
    reacquireSelection,
    replacementsFromOutcomes,
    reacquireAfterHide,
    pickFallbackAfterSetRemoval,
    pickSingleSetResult,
  } from './songSelectReacquire.ts'
  // 43o：轮播的模型与状态（扁平面板列表、派生的展开状态、激活、滚动目标、随机候选、点唱机代表难度）。规则与官方出处在该文件头。
  import {
    INITIAL_EXPANSION,
    NO_SELECTION,
    activateItem,
    advanceSelection,
    buildCarouselModel,
    commitExpansion,
    diffKeyOf,
    difficultyVariantLabel,
    displayRows,
    effectiveExpansion,
    jukeboxLibraryQueue,
    jukeboxRepresentatives,
    randomCandidates as modelRandomCandidates,
    rememberAbsentSelection,
    scrollFocusIndex,
    scrollTargetOf,
    setsGroupedTogether,
    visibleIndices,
    visiblePosition,
    type CarouselItem,
    type ExpansionStored,
    type GroupItem,
    type ScrollFocus,
    type SelectionState,
    type SetItem,
  } from './songSelectCarousel.ts'
  // 43o：难度色块（集合面板的 SpreadDisplay、单独难度面板的前后色块）与星级取色（颜色只在 app.css 的 --star-*，这里只算两端下标与比例）。
  import { setSpread, standaloneSpread } from './songSelectSpread.ts'
  import { groupRankPalette, rankFromGroupKey, type GroupRankPalette } from './songSelectGroupRank.ts'
  import { groupStarPalette, starColour, starColourCss, starTextBand, starTextCss, type GroupStarPalette } from './songSelectStarColour.ts'
  import RulesetIcon, { RULESET_LABEL } from './RulesetIcon.svelte'
  import { globalRuleset, RULESET_IDS, setGlobalRuleset } from '../modes/globalRuleset.ts'
  // #160: song select in an arcade mode: every source mode listed, osu!-hosted whitelisted mods, arcade score store (design S2).
  import { playMode } from '../arcade/shell/playModeStore.ts'
  import { localRanksFor, modRulesetForRow, needsRulesetSwitch, onlineBoardAvailable, panelModsFor, rowModeShown, rowRulesetFilter, scoreStoreOfRecord, startModsFor, starModsFor } from '../arcade/shell/songSelectArcade.ts'
  import { scoreStoreFor, scoresOfDifficultyFor } from '../arcade/scores/arcadeScoreStore.ts'
  import { syncActiveModsToArcade } from '../arcade/core/mods.ts'
  import { isArcadeMode } from '../modes/playMode.ts'
  import type { ScoreStore } from '../scores/scoreStore.ts'
  import type { ArcadeModeId } from '../arcade/core/types.ts'
  import Marquee from '../shell/Marquee.svelte'
  import StarCounter from './StarCounter.svelte'
  // 43h：随机选择（页脚 Random、F2 / Shift+F2、35c 的「没有选中项 ⇒ 随机」）共用的状态与取样规则，
  // 官方规则表在该文件头。热键按 32 号票的改键表解析（`selectNextRandom` / `selectPreviousRandom`）。
  import {
    EMPTY_RANDOM_STATE,
    nextRandom,
    previousRandom,
    poolForExpandedGroup,
    type RandomCandidate,
    type RandomSelectionState,
  } from './songSelectRandom.ts'
  import { resolveGlobalBindings, type PhysicalKey } from '../settings/keybinds.ts'
  import { physicalKeyFromKeyboardEvent } from '../settings/inputEvents.ts'
  import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { metadataText, t } from '../i18n/index.ts'
  import { ScoresStrings } from '../i18n/strings/scores.ts'
  import { ResultsStrings } from '../i18n/strings/results.ts'
  import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
  // 43q：选歌页大背景（与过渡屏的背景替身共用 `BackgroundImageLayer`）、只取一个文件的解压、压暗与模糊的数值。
  import BackgroundImageLayer, { type BackgroundImage } from './background/BackgroundImageLayer.svelte'
  import { readArchiveEntryOffThread } from './background/archiveEntry.ts'
  import { BACKGROUND_FADE_DURATION_MS, selectBackgroundVisual } from './background/backgroundVisuals.ts'
  import { createRevealMachine, REVEAL_DELAY_MS, type RevealEffect, type RevealState } from './songSelectBackground.ts'
  import PanelBackground from './PanelBackground.svelte'
  import { createStripStore } from './panelBackgroundStrips.ts'
  import { buildStrip } from './panelStripBuilder.ts'
  import { backgroundKey, panelBackgroundRequest } from './background/backgroundKey.ts'
  import { registerHook } from '../engine/backdrop/hooks.ts'
  import { gestureGateOpen } from './songSelectScrollInput.ts'
  import { applyDifficultyMods, type DifficultyStats } from './songSelectMods.ts'
  import { buildSongSelectDetails, formatScoreMultiplier, formatSongLength, formatSongBpm, formatStatValue, scoreMultiplierForMods, songSelectDisplayAttributes, type SongSelectDetailsSnapshot } from './songSelectDetails.ts'
  // 43i（DEBTS D72）：楔形与轮播行的星级跟随当前 mods。跟随语义（延迟 / 取消 / 缓存键 / 失败保留）
  // 在 `songSelectStarRating.ts` 里，那里的文件头逐条给出官方出处。
  import { StarRatingFollower, DIFFICULTY_CALCULATION_DEBOUNCE_MS, formatStarRating } from './songSelectStarRating.ts'
  import { StarRollTable } from './songSelectStarRoll.ts'
  // 16b S4：星级结果缓存是全局唯一一份（官方 `BeatmapDifficultyCache` 由 `OsuGameBase.cs:323` 注册一次），选歌页与过渡屏共用；
  // 「怎么算」的入口（含 43i 的测试覆盖钩子）也只留这一份。见 `src/shell/beatmapDifficultyCache.ts`。
  import { beatmapDifficultyCache, starCalculatorForDisplay } from '../shell/beatmapDifficultyCache.ts'
  // 16b S4：页脚返回钮与过渡屏是同一个官方元素（`ScreenFooter` 里的 `ScreenBackButton`），共享组件。
  import ScreenFooter from './footer/ScreenFooter.svelte'
  import { phoneLayout, touchTargets } from '../shell/phoneLayout.ts'
  // 16b S4：列表加载层（官方 `BeatmapCarousel.Filter` 里的 `LoadingLayer`，`BeatmapCarousel.cs:774-803`）。生命周期与官方出处在 `songSelectListLoading.ts` 文件头；
  // 层里的加载指示是共享的 `LoadingSpinner`（16b S2，排行榜与过渡屏缩略图也用它）。
  import { ListLoadingGate, LIST_DIM_OUT_MS, listDimBrightnessAt } from './songSelectListLoading.ts'
  import LoadingSpinner from '../shell/LoadingSpinner.svelte'
  import { RawBeatmapLoader, type ArchiveDifficultyRef } from './songSelectRawBeatmap.ts'
  // 43i（DEBTS D73）：本地排行的「Selected Mods」开关与过滤。
  import { filterScoresBySelectedMods } from '../scores/scoreModFilter.ts'
  import { jukebox, type JukeboxTrack } from '../shell/jukebox.ts'
  import { audioManager } from '../audio/AudioManager.ts'
  import { SONG_SELECT_NO_RESULTS_DUCK } from '../audio/musicDuck.ts'
  import { stepNoResultsPlaceholder } from './songSelectNoResultsDuck.ts'
  import { loadSongSelectSession, rememberSongSelectSession } from './songSelectSession.ts'
  // 43m-c：全局选中的防抖（纯模块 `songSelectGlobalSelection.ts`，规则与官方出处在文件头）。轮播选中立即变，全局选中（楔形、详情、排行榜、Mods / Options、点唱机）经它延后落定；这里只接线。
  import {
    createGlobalSelectionLoop,
    createKeysDown,
    decideJukeboxEcho,
    rowIdentityKey,
    type FrameSource,
  } from './songSelectGlobalSelection.ts'
  // 05b 号追加票：logo 频谱环是共享挂件（票面故事 391）——官方 `LogoVisualisation`/
  // `MenuLogoVisualisation` 挂在 `OsuLogo` 组件本身上，`MainMenu` 与 `SongSelect` 各自实例化，
  // 共用同一份分析逻辑（数据源都是 `jukebox.getAnalyser()`）。
  // 43c 号追加票：官方把这颗 logo 跟踪进页脚（`osu.Game/Screens/Select/SongSelect.cs:776/781`
  // `Footer.StartTrackingLogo()`，`:785` 缩到 `logo_scale = 0.4`），facade 在页脚右下
  // （`Screens/Footer/ScreenFooter.cs:143-145`）——本页照此放进页脚、官方尺寸，几何见 `songSelectLayout.ts`。
  // 43d：球按钮开始当前难度（SongSelect.cs:787-791），装饰频谱环仍不捕获输入。
  // 05e：logo 本体搬进了全站唯一的共享层（`./sharedLogo/SharedLogo.svelte`，挂在 `App.svelte`）；本页只在页脚右下留 `LogoFacade`（`.ss-logo-facade`），
  // 并登记占位——几何、禁用、淡出、点击，各自的出处见 `claimSharedLogo` 那一段。
  import { claimSharedLogo } from './sharedLogo/logoLayerHost.ts'
  /** 选歌页 logo 的静止缩放（`SongSelect.cs:78` `logo_scale = 0.4`）。 */
  const SELECT_LOGO_SCALE = 0.4
  // 43c 号追加票：「工具栏 / 三列 / 页脚」骨架的全部官方几何（两层缩放链、列宽夹取、页脚、logo、按钮槽）。
  import {
    songSelectMetrics,
    songSelectCssVars,
    columnsFromMetrics,
    carouselGeometry,
    CAROUSEL_BLEED_BOTTOM_UNITS,
    carouselLayout,
    carouselScrollTarget,
    carouselPanelXOffset,
    panelMaxXOffsetUnits,
    panelSpacingUnits,
    panelXOffsetUnits,
    PANEL_UNITS,
    type PanelKind,
    type SpacingPanel,
  } from './songSelectLayout.ts'
  // 44 段 B：界面音效。层与基础件在 `src/audio/ui/`（段 A），选歌页这几行自己的公式（转盘声音高、列序号、swish 延迟、刻度音）与触发入口在 `songSelectSounds.ts`。
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverSounds, hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { createSongSelectSounds, panelCountBetween, pickModToggle, type ModChange } from './songSelectSounds.ts'
  import { textInputSounds } from '../audio/ui/textInputSounds.ts'
  // 43n：面板位置阻尼与滚动平移（`songSelectPanelDamping.ts`）、面板各层的常数与脉动规则（`songSelectPanelLayers.ts`）、三层加色层组件（`PanelLayers.svelte`）。
  import { PanelDamping } from './songSelectPanelDamping.ts'
  import { EASE_OUT_QUINT, PANEL_LAYER_TIMING, PULSE_EARLY_MS, panelDepthLayer } from './songSelectPanelLayers.ts'
  import PanelLayers, { type PanelActivation, type PanelBeat } from './PanelLayers.svelte'
  import { latestTriggeredBeat } from '../shell/beatSync.ts'
  import { DEFAULT_BEAT_LENGTH } from '../beatmap/controlPoints.ts'
  import { pushError, pushInfo } from '../shell/notifications.ts'
  import { peekPresentTarget, consumePresentRequest, subscribePresentRequests } from '../shell/presentBeatmap.ts'
  import { armPresentStart, exactPresentRow, stepPresentStart, type PresentStartLatch } from './songSelectPresentStart.ts'
  import { computeVisibleRange, leadingSpacerHeight, trailingSpacerHeight } from './songSelectVirtualList.ts'
  import { formatMatchCount } from './songSelectMatchCount.ts'
  import { CORE_MODS, EXCLUSION_GROUPS, anyModUnranked, type CoreModDef, type ModType } from '../mods/catalogue.ts'
  import { optionsActionIndexForKey, setDisplayTitle } from './optionsPanelModel.ts'
  // 43u：Mods 浮层的页脚内容（排名信息、谱面属性显示、「全部取消」）、逐列进出场、滚动数字。规则与官方出处在各模块的文件头与 样式块里的规则表。
  import {
    STACK_PROJECTION_UNITS,
    attributeEffect,
    deselectAllModsApplies,
    displaysStackedVertically,
    formatAttributeValue,
    formatBpm,
    isDeselectAllEnabled,
    matchDeselectAllMods,
    preselectedAcronym,
    roundBpm,
  } from './modFooterContent.ts'
  import { MOD_OVERLAY_MOTION, planModColumns } from './modOverlayMotion.ts'
  import { rolling } from './rollingNumber.ts'
  // 43l（D104、D180、D181）：搜索框常驻焦点的决策是纯函数（`songSelectSearchFocus.ts`，规则与官方出处集中在那里），
  // 「焦点控件自己处理哪些键」是全站共用的一份判断（`textBoxKeys.ts`）。
  import { classifyKeyTarget, textKeyEventOf } from './textBoxKeys.ts'
  // 43m：键盘遍历（`songSelectTraversal.ts`）与键位解析 / 守卫 / 路由 / 每帧合并槽（`songSelectKeys.ts`）都是纯函数，规则与官方出处在各自文件头；这里只接线。
  import { CAROUSEL_PRELOAD_UNITS, bindPageSize, pageSizeOf, traverse, type TraversalResult } from './songSelectTraversal.ts'
  import {
    createTraversalSlot,
    gateSongSelectKey,
    isNativeActivationTarget,
    matchFixedKey,
    matchSongSelectAction,
    pressedKeysOf,
    routeOf,
    selectIsBound,
    slotMatches,
    type GateContext,
    type GateTarget,
    type SongSelectKeyAction,
  } from './songSelectKeys.ts'
  // 43m-b：滚轮与右键绝对滚动（`songSelectScrollInput.ts`，官方出处与本仓偏离在文件头）：滚轮路由、右键开始条件、左列矩形谓词、绝对滚动目标、指数逼近、会话状态机都是纯函数，这里只接线。
  import {
    ABSOLUTE_SCROLL_DECAY_PER_MS,
    JUMP_DECAY_PER_MS,
    absoluteScrollTarget,
    approachTarget,
    canStartAbsoluteScroll,
    createAbsoluteScrollSession,
    inLeftSideArea,
    routeWheel,
    type AbsoluteScrollEnd,
    type GestureGate,
    type PointerRegion,
  } from './songSelectScrollInput.ts'
  import {
    MOD_SEARCH_PROFILE,
    SONG_SELECT_SEARCH_PROFILE,
    focusDestinationAfterClose,
    modsOpenFocusTarget,
    openOriginOfClick,
    shouldForwardKey,
    shouldHandleModHotkey,
    shouldOpenDeleteDialog,
    shouldRestoreAfterClick,
    shouldRestoreAfterSelectChange,
    type OpenOrigin,
  } from './songSelectSearchFocus.ts'
  // 23b 号票：把 24 号票交付但从未接线的挑战/输入限制类 mod（AP/AL/SG/MU/AC）并入面板——
  // 见票面第 5 条 A 节，两个既有 `toggleCoreMod` 调用点都要换成 `toggleModWithGroups`。
  import { CHALLENGE_MODS, panelModsForRuleset, challengeExclusionGroupsForRuleset, toggleModWithGroups, withAutoplayMod } from '../mods/challengeCatalogue.ts'
  import { hasAutoplayMod } from '../mods/automationMods.ts'
  import { modDescriptionMessage } from '../mods/modDescriptions.ts'
  import { isModDimmedBySelection } from '../mods/modIncompatible.ts'
  // 308：mod 卡的悬停提示（官方 `ModButtonTooltip` 的说明 + 互斥行），挂在 body 上，卡片卸载时一起拿走。
  import ModButtonTooltip, { modButtonTooltipTarget } from './ModButtonTooltip.svelte'
  import { activeModsStore, setActiveMods, setActiveModSetting, syncActiveModsToRuleset } from '../mods/activeMods.ts'
  // 22i：mod 设置值（定制区、Ranked、星级 / 倍率 / 长度 / BPM / 属性的读法、开局时带出去）与速度热键。
  import { modSettingsViewOfSelected, type SelectedModSettings } from '../mods/modSettings.ts'
  import { changeModSpeed, lastActiveRateAdjust, speedChangeToastText, type RateAdjustSnapshot } from '../mods/modSpeedHotkey.ts'
  import { previewTrackAdjustmentOf } from '../mods/previewTrackAdjustment.ts'
  import { formatSlot } from '../settings/keybindEditorLogic.ts'
  import ModCustomisationPanel from './ModCustomisationPanel.svelte'
  // 22j：Mods 浮层的预设列（组件自己管存取、弹层、右键菜单、悬停提示；这里只挂载、给宽度与热键接线）。
  import ModPresetColumn from './ModPresetColumn.svelte'
  import { presetIndexOfKey } from '../mods/modPresets.ts'
  import { clockRateForMods } from '../difficulty/rateMods.ts'
  // 29 号票：本地成绩——排行榜标签、清空入口。存储/分组/排序逻辑全部在 `src/scores/`，
  // 本文件只负责"选中难度变了就重新筛一遍全量成绩" + 转发交互（重放/详情/清空）给 `App.svelte`。
  import { scoreStore, listAllScores, deleteScore, deleteScores, getReplay } from '../scores/scoreStore.ts'
  import type { Replay } from '../replay/types.ts'
  import { scoresOfDifficulty } from '../scores/scoresOfDifficulty.ts'
  import { loadScoreDetail, type ScoreDetail } from '../scores/scoreDetail.ts'
  // 43d R3：本地成绩排序档位的类型——排序控件从排行榜内容里搬到标签那一行，状态由本页持有
  // （`scoreSortMode`）后单向传给 `LeaderboardPanel`，类型仍与它共用同一份定义。
  import type { ScoreSortMode } from '../scores/scoreSort.ts'
  import type { StoredScoreRecord } from '../scores/types.ts'
  import LeaderboardPanel from '../scores/LeaderboardPanel.svelte'
  // #50 D2：官方榜（范围「全球」）。状态机与卡片记录在 `src/online/onlineLeaderboard.ts`，请求与缓存在 `src/online/osuApi.ts`。
  import { osuAccount } from '../online/appAccount.ts'
  import { CHANNEL_CAPS } from '../channel/platform.ts'
  import { leaderboardScope, osuApi, type LeaderboardScope } from '../online/appOsuApi.ts'
  import { boardModsOf, createBoardController, isOnlineRecord, onlineRecordOf, type BoardState, type LeaderboardRecord, type OnlineBoardView } from '../online/onlineLeaderboard.ts'
  import { requestLoginOverlay } from '../shell/loginOverlayRequest.ts'
  // 35 号票：删除谱面集的二次确认——票面明确要求复用这一个组件、不改它的交互形状（42 号票以后
  // 才会统一改成官方的「按住确认」）。`dangerous` 传 `true`，与「清空本地成绩」的
  // 确认框走同一条"按住 500ms"交互，理由相同：都是不可逆的破坏性操作。
  import ConfirmDialog from '../scores/ConfirmDialog.svelte'
  // 43v（DEBTS D194、D321）：轮播面板的右键菜单（菜单组件是 43r 建的，条目规则与官方出处在 `songSelectPanelMenu.ts`）、「仅看这一集」（规则与官方出处在 `songSelectScope.ts`）、
  // 难度面板上的本地成绩等级（取数规则与官方出处在 `scores/localRank.ts`，小牌是结算页用的 `DrawableRank`）。这里只接线。
  import ContextMenu from '../shell/ContextMenu.svelte'
  import Dropdown from '../shell/Dropdown.svelte'
  import BottomSheet from '../shell/mobile/BottomSheet.svelte'
  import { DROPDOWN_COMMIT_EVENT, type DropdownCommitDetail } from '../shell/dropdownLogic.ts'
  import DrawableRank from '../scores/DrawableRank.svelte'
  import SkinRankBadge from '../scores/SkinRankBadge.svelte'
  import { localRankIndex, localRankKey } from '../scores/localRank.ts'
  import { scoreRankName } from './resultsRank.ts'
  import { difficultyPanelMenuEntries, groupPanelMenuEntries, setPanelMenuEntries } from './songSelectPanelMenu.ts'
  import type { ContextMenuEntry } from '../shell/contextMenuLayout.ts'
  import { enterScope, exitScope, setSpreadEnabled, standaloneSpreadEnabled, type ScopeState } from './songSelectScope.ts'
  import SkinLayoutLayer from './hud/SkinLayoutLayer.svelte'
  import { fade, slide } from 'svelte/transition'
  import { quintOut } from 'svelte/easing'
  import { linearEasingCss, outElastic, outElasticHalf, outElasticQuarter } from '../design/officialEasing.ts'
  import { animateNow } from '../design/animateNow.ts'
  import { screenUnits } from '../design/screenUnits.ts'

  /** Options 弹层打开（OutElasticHalf，500 ms）与动作按钮松开（OutElastic，1000 ms）的缓动：CSS 画不出会过冲的曲线，按官方公式取样成 `linear()`，经 CSS 变量交给样式。 */
  const ELASTIC_HALF = linearEasingCss(outElasticHalf, 48)
  const ELASTIC = linearEasingCss(outElastic, 64)
  /** 49k：集合面板折角展开时宽度 600 ms OutElasticQuarter（`PanelBeatmapSet.cs:182`），同上取样成 `linear()`，经 `.ss-list` 上的 `--ss-elastic-quarter` 交给样式。 */
  const ELASTIC_QUARTER = linearEasingCss(outElasticQuarter, 64)

  interface Props {
    onStart: (payload: {
      beatmap: Beatmap
      audioBytes: ArrayBuffer
      backgroundBytes?: Uint8Array | null
      /** 冻结的 mod 选择。上面的 `beatmap` 是**未烤过的生谱面**，HR/EZ 由 `Gameplay` 按这个集合烤唯一一次；
       *  供下游（结算页分数倍率等）识别"这局开了哪些 mod"。见头注释"22 号票"一节。 */
      mods?: readonly string[]
      /** 22i：`mods` 的设置值（`src/mods/modSettings.ts` 的 `SelectedModSettings`；没有条目的 mod 取默认）。 */
      modSettings?: SelectedModSettings
      /** `clockRateForMods(mods, modSettings)` 的结果；未提供时调用方应视为 1（无变速）。 */
      clockRate?: number
      /** 29 号票：这份难度的官方式身份哈希（`StoredDifficultyMeta.beatmapMd5`）——`App.svelte`
       *  算不出这个值（它只拿到解析后的 `Beatmap`，md5 是对原始 `.osu` 字节算的），只能由选歌页
       *  在这里连同 payload 一起带出去，供 `handleFinish` 落地成绩记录时使用。取不到（导入损坏等
       *  边界情况）时是空字符串，`App.svelte` 见空字符串直接放弃落库——空字符串当"谱面身份"存进
       *  成绩库只会造出一条永远列不出来的记录，不如不存。 */
      beatmapMd5?: string
      /** **第三修复轮 gap3**：刚打的这个具体难度的身份（集合 id + 难度文件名）——`App.svelte`
       *  拿它记一份"刚打的是哪个难度"（跨 `SongSelect` 重新挂载持续存在，官方全局
       *  `Beatmap.Value` 的等价物，见该字段在 `App.svelte` 里的头注释），退出游玩回到选歌页时
       *  通过 `initialSelection` prop 传回来，选中行/详情面板/点唱机三者据此一起恢复成刚打的
       *  那个难度，而不是集合排序后的代表难度（核实方证伪第二轮 refuted 项：`syncSelectedFromJukebox`
       *  在 `selected` 为空时错误地退回代表难度）。 */
      setId: string
      difficultyFilename: string
      /** 第四修复轮第 0 步（28b 打击音修复轮需要它测"谱面自带的自定义打击音"）：本次开始游玩
       *  这份难度所在的完整谱面集归档——调用点（`start()`）已经 `loadArchive(setId)` 过一次，
       *  原样带出去，`App.svelte` 转手交给 `<Gameplay archive={...}>`（`samplePlayer.setBeatmap
       *  ({archive, mode})` 要用它读谱面自带的自定义打击音样本）。可选是因为这个字段只是给
       *  `Gameplay` 用的旁路数据，不影响本文件自己的任何逻辑。 */
      archive?: BeatmapArchive | null
      /** #160: play the beatmap in this arcade mode (the toolbar's play mode); absent for official runs. */
      arcadeMode?: ArcadeModeId
    }) => void
    /** 29 号票：从排行榜标签点开一条历史成绩重放——生谱面 + 原局 `Replay` 一起交给 `App.svelte`，
     *  复用与 `onStart` 完全相同的"选歌页传生谱面、`Gameplay` 按 mods 烤唯一一次"约定
     *  （`replay.mods` 就是当局的冻结 mod 选择，不需要另外再传一份 `mods`）。 */
    onWatch: (payload: {
      beatmap: Beatmap
      audioBytes: ArrayBuffer
      backgroundBytes?: Uint8Array | null
      replay: Replay
      /** 同 `onStart` 的 `setId`/`difficultyFilename`/`archive`——见那边的头注释。 */
      setId: string
      difficultyFilename: string
      archive?: BeatmapArchive | null
      /** 46h（裁定 5）：那条成绩的游玩时间（`StoredScoreRecord.playedAt`）。结算页「游玩于」照它显示；官方看回放时显示的也是那条成绩的 `Date`（`ExpandedPanelMiddleContent.cs:235-236`）。
       *  27：回放横幅的「录制于」也读它。 */
      playedAt: number
      /** #17 PR-3：这条成绩所在难度的身份哈希（`StoredScoreRecord.beatmapMd5`）。必填：缺了它，看完回放回到的结算页取不到同谱面的其他成绩（历史、阶梯、个人最佳）。 */
      beatmapMd5: string
    }) => void
    /** 30 号票：从排行榜标签点开一条历史成绩——打开成绩详情页。统计由回放重新模拟得出（`loadScoreDetail`），
     *  本页只负责找到谱面与回放、把结果连同「这条成绩在哪个难度下」交给 `App.svelte`。回放要从详情页的「回放」再进（官方点卡片是 `PresentScore`）。 */
    onOpenScore: (payload: {
      record: StoredScoreRecord
      detail: ScoreDetail
      /** #50 D2：从官方榜点开的 osu! 成绩（没有本地回放，结算页不取本地同谱面成绩）。 */
      online?: boolean
      /** 同 `onStart` 的 `setId`/`difficultyFilename`/`archive`——见那边的头注释。归档读不到时为 `null`。 */
      setId: string
      difficultyFilename: string
      archive: BeatmapArchive | null
    }) => void
    /** **第三修复轮 gap3**：`App.svelte` 记的"刚打的那个难度"，退出游玩回到选歌页时原样传回来。
     *  `null`/`undefined` = 从没打过（例如第一次进选歌页），不需要恢复任何东西。 */
    initialSelection?: { setId: string; difficultyFilename: string } | null
    /** 43s：进入选歌页的方式——官方 `SongSelect.cs` 的 `OnEntering`（`:663-669`，从主菜单推进来）与 `OnResuming`
     *  （`:671-689`，从游玩 / 结算退回来）。`'resume'` 在 `arriveAtScreen` 里强制播放点唱机当前曲目，`'enter'` 只做 `ensurePlaying()`。
     *  由 `App.svelte` 在切屏时给；默认 `'enter'`（没有游玩可回）。 */
    arrival?: 'enter' | 'resume'
    /** 43d：页脚返回复用 App 的现有主菜单路由；浮层打开时由本屏先消费一次。 */
    onBack?: () => void
    /** 129：本屏被游玩 / 结算盖着（官方屏幕栈里被 suspend，`SongSelect.cs:691-695`）。为真时：淡出（120 / B-04 的 300 ms），之后停在看不出的不透明度上（204，`DORMANT_OPACITY`）、不接指针、焦点挡在外面（177），
     *  全局监听、帧循环、点唱机订阅、共享 logo、星级订阅都停；回到假 = 同一个实例恢复（`:671-689` `OnResuming`），不重建。由 `App.svelte` 给。 */
    suspended?: boolean
    /** 129：恢复时，盖在本屏上面的那一屏还在播它的退场（结算页 100 ms 淡出，`ResultsScreen.cs:420-421`）。为真时本屏已经恢复（监听、点唱机都回来了），
     *  但先不露面：等它走完再摘掉挂起的样子、起淡入（见 `receding`）。由 `App.svelte` 给。 */
    covered?: boolean
    /** 251 / A-04：本屏正在退出栈（回主菜单，官方 `OnExiting`，`SongSelect.cs:701-703`）。与 `suspended` 同时为真：照挂起一样 300 ms OutQuint 淡出、不接输入，
     *  但非选中面板不让开（官方只在 `OnSuspending` 里设 `VisuallyFocusSelected`，`:693`）；淡出走完调 `onExited`，由 `App.svelte` 卸载。 */
    exiting?: boolean
    onExited?: () => void
    /** #192：空库时手机版式的首选出路「在线找谱」（打开谱面列表浮层）。不给就不画这颗按钮。 */
    onBrowseOnline?: () => void
    /** #192：空库时手机版式的首选出路「去漫游」。不给就不画这颗按钮。 */
    onOpenRoam?: () => void
  }
  let { onStart, onWatch, onOpenScore, initialSelection = null, arrival = 'enter', onBack, suspended = false, covered = false, exiting: exitingStack = false, onExited, onBrowseOnline, onOpenRoam }: Props = $props()

  /** 251 / B-04：按了开始、谱面还在读（`start()` 里的 `await`）。官方在按下的那一帧就推入过渡屏、选歌页当帧挂起（`SoloSongSelect.cs:127`，`SongSelect.cs:690-699`），
   *  谱面在过渡屏里读；本仓读完才切屏，所以这段时间里选歌页先按挂起的样子走（淡出、不接指针、非选中面板让开），读完 `App` 切屏、`suspended` 接着同一段淡出；
   *  读失败（报错、留在本页）就像恢复一样淡回来。全局监听与点唱机仍跟 `suspended` 走，不在这里撤。 */
  let departing = $state(false)

  /** 129：本屏此刻是不是「退在后面」：挂起中，或已经恢复、但还没露面（等盖在上面的退场走完、再等一帧，见下面的挂起 / 恢复淡出淡入）。
   *  画面上的东西（`.is-exiting`、`aria-hidden` 与焦点挡板、节拍脉动、共享 logo）跟它走；全局监听、点唱机、星级订阅跟 `suspended` 走。 */
  let receding = $state(untrack(() => suspended))
  /** 129 / 177：挂起的淡出走完：子树里的动画暂停，背景不跟视差走，根节点停在 `DORMANT_OPACITY`（204）。恢复时在露面的前一帧撤掉（见下面挂起 / 恢复一节的 177 注释）。 */
  let dormant = $state(false)
  /** 204：`dormant` 时根节点的排版盒冻在挂起那一刻的宽高（CSS px），恢复时与 `dormant` 同一帧撤掉。理由见样式里的 `.is-dormant`。 */
  let dormantSize = $state<{ width: string; height: string } | null>(null)
  /** 177：退在后面、不接指针（`pointer-events: none`）。挂起那一刻设上，恢复时与 `dormant` 同一帧撤掉。 */
  let unhittable = $state(untrack(() => suspended))

  /** 43y（DEBTS D347）：`'resume'`（从游玩 / 结算退回来）时，搜索文字、排序方向、详情标签、成绩排序、占位显示状态用离开前记下的值初始化（官方同一个实例恢复，`SongSelect.cs:671-689`）；
   *  `'enter'`（从主菜单进来，官方每次都是新实例）一律初值。离开时在下面的 `onDestroy` 里记下。排序方式 / 分组方式 / 星级两端不走这里，走设置（34d）。 */
  const restored = loadSongSelectSession(untrack(() => arrival))

  let sets = $state<StoredBeatmapSetMeta[]>([])
  let loading = $state(true)
  let importError = $state<string | null>(null)
  let startError = $state<string | null>(null)
  let starting = $state(false)
  type FooterPanel = 'mods' | 'options' | null
  let footerPanel = $state<FooterPanel>(null)

  /** 页脚面板那组 `data-testid` 的**唯一**出处（43d R6a 第 10 条）：此前"面板名 → 元素
   *  testid"的三处映射各自写了一个三元表达式（打开时聚焦关闭按钮、关闭时把焦点还给页脚按钮、
   *  Tab 焦点陷阱找面板容器），改名要改三处、漏一处就是焦点静默跑飞。testid 字符串本身没变。 */
  const FOOTER_PANEL_TESTIDS = {
    mods: { button: 'footer-mods', close: 'footer-mods-close', panel: 'mods-overlay' },
    options: { button: 'footer-options', close: 'footer-options-close', panel: 'options-panel' },
  } as const
  // 35 号票：软隐藏/已游玩状态——按 `beatmapMd5` 为主键的独立 store，与 `sets`（`library.meta` 的
  // 镜像）分开刷新。`refreshLibraryFlags` 单独拆出来是因为隐藏/恢复/标记已游玩这几个动作只需要
  // 重读这两个小 store，不需要每次都重新 `reconcileLibrary`（那一步会触发星级 worker 请求）。
  let hiddenMd5s = $state<Set<string>>(new Set())
  let lastPlayedMap = $state<Map<string, number>>(new Map())

  async function refreshLibraryFlags(): Promise<void> {
    hiddenMd5s = await loadHiddenMd5s(hiddenDifficultiesStore)
    lastPlayedMap = await loadLastPlayedMap(lastPlayedStore)
  }

  /** 16b S4：列表加载层此刻是否可见（官方 `loading.State == Visible`）。同时它也是「列表压暗」的开关（官方 `Scroll.FadeColour(Gray(0.5), 1000, OutQuint)`）。 */
  let listLoadingShown = $state(false)
  /** 16b S4：加载层出现过的话，读完后真正的列表从压暗的亮度 500 ms OutQuint 恢复（官方 `Scroll.FadeColour(Gray(1), 500, OutQuint)`，`BeatmapCarousel.cs:800`）。 */
  let listUndim = $state(false)
  /** 恢复补间的起点亮度：层可见了多久就压暗到哪（`listDimBrightnessAt`）；官方恢复补间从当前颜色起步。 */
  let listUndimFrom = $state(1)
  let listUndimTimer = 0
  const listLoadingGate = new ListLoadingGate({
    schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
    cancelScheduled: (handle) => window.clearTimeout(handle as number),
    onShow: () => {
      listLoadingShown = true
    },
    onHide: (wasShown, shownForMs) => {
      listLoadingShown = false
      if (!wasShown) return
      listUndimFrom = listDimBrightnessAt(shownForMs)
      listUndim = true
      window.clearTimeout(listUndimTimer)
      listUndimTimer = window.setTimeout(() => {
        listUndim = false
      }, LIST_DIM_OUT_MS)
    },
  })

  async function refresh(): Promise<void> {
    await reconcileLibrary(library, calculateStarRating)
    sets = await library.meta.values()
    await refreshLibraryFlags()
    const wasLoading = loading
    loading = false
    // 官方筛选完成后的那段 `Schedule`（`BeatmapCarousel.cs:795-802`）：只有第一次读完（`loading` 真 → 假）算「加载完成」；
    // 之后的导入 / 删除也 `refresh()`，官方对应谱面集快照的增量更新，不经 `Filter`，没有加载层。
    if (wasLoading) listLoadingGate.finish()
  }

  // ---- 搜索 / 筛选 / 排序 / 分组 / 收藏 ----------------------------------------------------

  function restoredSortMode(): SortMode {
    const stored = getSetting(SETTINGS_SCHEMA.songSelectSortMode)
    return isSortMode(stored) ? stored : SETTINGS_SCHEMA.songSelectSortMode.default
  }
  function restoredGroupMode(): GroupMode {
    const stored = getSetting(SETTINGS_SCHEMA.songSelectGroupMode)
    return isGroupMode(stored) ? stored : SETTINGS_SCHEMA.songSelectGroupMode.default
  }
  // 46i：下拉的选项表（顺序与文案沿用原生 <select> 的 <option>，不改选项内容）。
  // 33 段 B：标签用 getter，每次读都按当前语言（下拉在 `$derived` 里读它，切语言后跟着变）。
  const SORT_OPTIONS: readonly { value: SortMode; readonly label: string }[] = [
    {
      value: 'title',
      get label() {
        return t(SongSelectStrings.sortTitle)
      },
    },
    {
      value: 'artist',
      get label() {
        return t(SongSelectStrings.sortArtist)
      },
    },
    {
      value: 'creator',
      get label() {
        return t(SongSelectStrings.sortCreator)
      },
    },
    {
      value: 'source',
      get label() {
        return t(SongSelectStrings.sortSource)
      },
    },
    {
      value: 'difficulty',
      get label() {
        return t(SongSelectStrings.sortDifficulty)
      },
    },
    {
      value: 'bpm',
      get label() {
        return t(SongSelectStrings.sortBpm)
      },
    },
    {
      value: 'length',
      get label() {
        return t(SongSelectStrings.sortLength)
      },
    },
    {
      value: 'dateAdded',
      get label() {
        return t(SongSelectStrings.sortDateAdded)
      },
    },
    {
      value: 'lastPlayed',
      get label() {
        return t(SongSelectStrings.sortLastPlayed)
      },
    },
  ]
  const GROUP_OPTIONS: readonly { value: GroupMode; readonly label: string }[] = [
    {
      value: 'none',
      get label() {
        return t(SongSelectStrings.groupNone)
      },
    },
    {
      value: 'artist',
      get label() {
        return t(SongSelectStrings.groupArtist)
      },
    },
    {
      value: 'creator',
      get label() {
        return t(SongSelectStrings.groupCreator)
      },
    },
    {
      value: 'difficulty',
      get label() {
        return t(SongSelectStrings.groupDifficulty)
      },
    },
    {
      value: 'bpm',
      get label() {
        return t(SongSelectStrings.groupBpm)
      },
    },
    {
      value: 'length',
      get label() {
        return t(SongSelectStrings.groupLength)
      },
    },
    {
      value: 'title',
      get label() {
        return t(SongSelectStrings.groupTitle)
      },
    },
    {
      value: 'favourites',
      get label() {
        return t(SongSelectStrings.groupFavourites)
      },
    },
    {
      value: 'lastPlayed',
      get label() {
        return t(SongSelectStrings.groupLastPlayed)
      },
    },
    // #13：官方枚举里 RankAchieved 排在 Source 之前（`GroupMode.cs`）。
    {
      value: 'rankAchieved',
      get label() {
        return t(SongSelectStrings.groupRankAchieved)
      },
    },
    {
      value: 'source',
      get label() {
        return t(SongSelectStrings.groupSource)
      },
    },
    {
      value: 'dateAdded',
      get label() {
        return t(SongSelectStrings.groupDateAdded)
      },
    },
    // #13：官方 `GroupMode.Variant` 排在枚举最后；下拉里只有 mania 有这一项（`FilterControl.cs:459-469`），文字是 ruleset 的 `VariantDescription`（mania：「Keys」）。
    {
      value: 'keyCount',
      get label() {
        return t(SongSelectStrings.groupKeyCount)
      },
    },
  ]
  const groupOptions = $derived(GROUP_OPTIONS.filter((option) => isGroupModeAvailable(option.value, $globalRuleset)))
  const SCORE_SORT_OPTIONS: readonly { value: ScoreSortMode; readonly label: string }[] = [
    {
      value: 'date',
      get label() {
        return t(ScoresStrings.sortDate)
      },
    },
    {
      value: 'score',
      get label() {
        return t(ScoresStrings.sortScore)
      },
    },
  ]
  function chooseSortMode(value: string): void {
    if (!isSortMode(value)) return
    sortMode = value
    setSetting(SETTINGS_SCHEMA.songSelectSortMode, value)
  }
  function chooseGroupMode(value: string): void {
    if (!isGroupMode(value)) return
    groupMode = value
    setSetting(SETTINGS_SCHEMA.songSelectGroupMode, value)
  }
  function changeStarRange(next: StarRange): void {
    starRange = next
    setSetting(SETTINGS_SCHEMA.songSelectStarMin, next.lower)
    setSetting(SETTINGS_SCHEMA.songSelectStarMax, next.upper)
    clearTimeout(starRangeTimer)
    starRangeTimer = setTimeout(() => (starRangeSettled = starRange), 50)
  }
  onDestroy(() => clearTimeout(starRangeTimer))

  let searchQuery = $state(restored.searchQuery)
  /** 43f（DEBTS D76）：搜索框 DOM 引用——Esc 的「先清空文字」分支要同步读写它的 dom 值（见 `clearSearchTextOnBack`）。
   *  用 `bind:this` 而不是 `document.querySelector('[data-testid="search-input"]')`：
   *  本仓一页里可能有别的表单控件，按 testid 全局捞会捞到「恰好同名的别处控件」。 */
  let searchInput: HTMLInputElement | undefined = $state()
  /** 43l：选歌页根节点（`<main>`）。「键盘事件 / 点击的目标在不在选歌页里」按 DOM 归属判，不按 testid 白名单——
   *  与 `MainMenu.svelte` 的 `isWithinMenuStage` 同一个思路：根节点之外的（工具栏、点唱机浮层、确认框……）一律不是本页的事。 */
  let rootEl: HTMLElement | undefined = $state()
  /** 43l（设计 D-9）：搜索框的焦点是**程序放回去的静息焦点**（入口、点击落定、面板关闭、键入转发），此时不画焦点环——
   *  官方聚焦的文本框没有环（`FocusedTextBox.cs:54-58`），而 DOM 里文本输入在任何聚焦方式下都命中 `:focus-visible`，
   *  常驻焦点就会带来常驻环。玩家自己 Tab / 点进搜索框（`pointerdown`、`focusout` 清标记）时环照旧。 */
  let restingFocus = $state(false)
  /** 43l（leader 裁定 2026-10-16，D180 补充）：Mods 搜索框被 D180 程序放入焦点时同样不画环——官方 Mods 搜索框是 `ShearedSearchTextBox`，内部
   *  `InnerSearchTextBox : SearchTextBox : FocusedTextBox`，`FocusedTextBox.OnFocus` 把 `BorderThickness` 设为 0（`FocusedTextBox.cs:63-67`）。
   *  做法与 `restingFocus` 一样：D180 放焦点时置上，`focusout` / `pointerdown` 清掉；面板开、关时也清（输入框随 `{#if}` 卸载，不保证收到 `focusout`）。
   *  玩家自己 Tab / 点进去时环照旧。 */
  let modSearchResting = $state(false)
  /** 34d（DEBTS D330）：排序方式、分组方式、星级滑块两端照官方存进设置（`OsuConfigManager.cs:49-53`，`FilterControl.cs:224-227`、`:430`），进页时读回来。
   *  设置里的值是系统边界（旧版本、被改坏的），先过 `isSortMode` / `isGroupMode` / `normaliseStarRange`，不合法的按默认值。 */
  let sortMode = $state<SortMode>(restoredSortMode())
  /** 是否把官方排序顺序整体反过来（按钮文案由 `sortDirectionLabel` 按键派生）。本仓自己的开关（43o 裁定 6），不进设置。 */
  let sortReversed = $state(restored.sortReversed)
  let groupMode = $state<GroupMode>(restoredGroupMode())
  /** 下拉里选中的那一项：设置里存着「按键数」而当前模式没有它时显示「不分组」，设置本身不动（`FilterControl.cs:480-505`），切回 mania 就恢复。 */
  const shownGroupMode = $derived(groupModeForRuleset(groupMode, $globalRuleset))
  /** 星级滑块当前的两端（拖动时立刻跟手）。 */
  const restoredStarRange = normaliseStarRange(getSetting(SETTINGS_SCHEMA.songSelectStarMin), getSetting(SETTINGS_SCHEMA.songSelectStarMax))
  let starRange = $state.raw<StarRange>(restoredStarRange)
  /** 滑块变动后先去抖 50 ms（官方 `FilterControl.cs:248-259`，拖动时输入事件很密，每次都重建条件有开销），再交给下面和其它条件共用的 250 ms 防抖。 */
  let starRangeSettled = $state.raw<StarRange>(restoredStarRange)
  let starRangeTimer: ReturnType<typeof setTimeout> | undefined
  /** 137（120 / B-08 起头）：实际喂给筛选 / 排序 / 分组管线的那一份条件。官方所有条件——搜索文字、排序、分组、星级——一变都走同一个 `criteriaChanged`，
   *  取消上一次待决、再排一次 250 ms 之后的筛选（`SongSelect.cs:870` `filter_delay`、`:874-885`），窗口里连改几项只筛一次、以最后一份为准；第一次筛选立即执行
   *  （`isFirstFilter`，`:879`）——本仓的第一次就是进页时的初值，直接取恢复出来的值。控件（下拉、开关、搜索框、滑块）显示的仍是上面的实时值，只有管线读这一份。
   *  程序改写（点元数据加进搜索、Esc 清空、无结果占位里的「清除」）与操作控件走同一条路，官方里它们也都经过各自控件的 `Current`、同样防抖。
   *  时序与合并规则在 `songSelectFilterDebounce.ts`。 */
  // 211：有意只取进页时的初值（上面几项刚由 `restored*` 恢复出来）；之后的变化由下面的 `$effect` 经 `filterDebounce` 送进来，不能让这一份跟着实时值走。
  let appliedFilters = $state.raw<FilterInputs>(
    untrack(() => ({ searchQuery, sortMode, sortReversed, groupMode, starRange: restoredStarRange, scopedSetId: null })),
  )
  const appliedSearchQuery = $derived(appliedFilters.searchQuery)
  const appliedSortMode = $derived(appliedFilters.sortMode)
  const appliedSortReversed = $derived(appliedFilters.sortReversed)
  // #13：按键数只有 mania 有；其它模式下按「不分组」处理（模式切换不走防抖，所以这里现取 `$globalRuleset`）。
  // 43p（DEBTS D80）：第一次读完本机成绩之前，排行榜面板走官方 `LeaderboardState.Retrieving`
  // （`BeatmapLeaderboardWedge.cs:238,419-437`），不把「还没读完」显示成「没有成绩」。#13：「按获得评级」分组同样要等它，见 `appliedGroupMode`。
  let scoresLoaded = $state(false)
  const rulesetGroupMode = $derived(groupModeForRuleset(appliedFilters.groupMode, $globalRuleset))
  // 第一次读成绩之前先不按评级分组：否则全部难度先落进「未游玩」、读完再重排，会闪一下。之后（含从游玩回来、成绩重读期间）沿用手上的成绩表，读完再原地重排。
  const appliedGroupMode = $derived(rulesetGroupMode === 'rankAchieved' && !scoresLoaded ? 'none' : rulesetGroupMode)
  const appliedStarRange = $derived(appliedFilters.starRange)
  /** 252 / B-N6：无结果占位回弹的键。官方 `SongSelect.cs:908-936` 的 `updateNoResultsPlaceholder` 由 `newItemsPresented`（防抖之后的筛选完成）调用，
   *  `NoResultsPlaceholder.cs:42-52,128-134` 只在 `Filter` 变化时才 `ScaleTo(0.9) → 1, 1000 OutQuint`；所以键取**已生效**的筛选条件，不取实时值
   *  （实时值每敲一个字就变，会在 250 ms 防抖之前就弹）。 */
  const appliedCriteriaSignature = $derived(JSON.stringify(appliedFilters))
  const filterDebounce = new FilterDebounce({ current: () => appliedFilters, apply: (next) => (appliedFilters = next) })
  $effect(() => {
    const next: FilterInputs = { searchQuery, sortMode, sortReversed, groupMode, starRange: starRangeSettled, scopedSetId: scope?.setId ?? null }
    untrack(() => filterDebounce.request(next))
  })
  onDestroy(() => filterDebounce.dispose())
  let favoriteKeys = $state<Set<string>>(new Set())
  /** 本机全部成绩（`loadScores()` 读，排行榜与难度面板共用）。放在分组管线之前声明：「按获得评级」分组要读它。 */
  let allScores = $state<StoredScoreRecord[]>([])
  /** 43v：难度面板上的本地成绩等级（官方 `PanelLocalRankDisplay`）：每个难度总分最高者的评级。随 `allScores` 变（新打、清空、删除之后 `loadScores()` 重读）；取数规则见 `scores/localRank.ts`。
   *  #13：「按获得评级」分组用同一份（官方 `GetBeatmapInfoGuidToTopRankMapping` 与小牌都是「总分最高的那局」）。 */
  const localRanks = $derived(localRanksFor($playMode, allScores))

  /** 未经"软隐藏"过滤的全量行——只给隐藏 / 恢复的判定用（集合菜单「恢复所有隐藏」是否列出、隐藏后的选中回落），浏览/搜索/排序/分组/点唱机队列
   *  一律走下面过滤过的 `allRows`（验收面 1："隐藏的难度不出现在选歌列表"）。 */
  const allRowsUnfiltered = $derived(flattenLibrary(sets))
  const allRows = $derived(allRowsUnfiltered.filter((row) => !isDifficultyHidden(row.diff, hiddenMd5s)))
  const hiddenRows = $derived(allRowsUnfiltered.filter((row) => isDifficultyHidden(row.diff, hiddenMd5s)))
  /** 43c：筛选栏在加载中 / 空库时**照常显示、整体禁用**（官方 `SongSelect.cs:290-296` 筛选栏与轮播常驻，
   *  不随曲库为空而消失；本仓稿子 `design/screen-song-select.html:1808-1819` 同：筛选栏保留、灰态、占位文案「库是空的，筛选暂不可用」）。 */
  const controlsDisabled = $derived(loading || sets.length === 0)
  /** #192：手机版式（竖屏、横屏）下，星级条、排序、分组收进「筛选」Bottom Sheet，筛选栏只剩一行搜索框 + 筛选钮。 */
  const filterInSheet = $derived($phoneLayout !== null)
  let filterSheetOpen = $state(false)
  $effect(() => {
    if (!filterInSheet || controlsDisabled) filterSheetOpen = false
  })
  /** 筛选钮上的小点：星级两端、分组有一项不是缺省值，说明列表被筛过或分过组（排序不算：它不藏谱面）。 */
  const filterActive = $derived(starRange.lower !== STAR_RANGE_DEFAULT.lower || starRange.upper !== STAR_RANGE_DEFAULT.upper || shownGroupMode !== 'none')
  /** 43v「仅看这一集」：官方 `ScopedBeatmapSet` 与 `beforeScopedSelection`（`SongSelect.cs:1262-1282`）。`null` = 没处于该状态。进入、退出、触发源见 `songSelectScope.ts`。 */
  let scope = $state.raw<ScopeState | null>(null)
  const filteredRows = $derived.by(() => {
    const criteria = parseSearchQuery(appliedSearchQuery)
    criteria.userStar = starRangeFilter(appliedStarRange)
    // 官方 `FilterControl.CreateCriteria` 把 `ScopedBeatmapSet.Value` 写进 `SelectedBeatmapSet`（`:302`）；被隐藏的难度本来就不在 `allRows` 里（`BeatmapCarouselFilterMatching.cs:41-42`）。
    // 150：读防抖之后的快照，不读实时的 `scope`——官方 `ScopedBeatmapSet` 的变化也是经 `criteriaChanged` 防抖之后才重新筛选（`FilterControl.cs:281`）。
    if (appliedFilters.scopedSetId !== null) criteria.scopedSetId = appliedFilters.scopedSetId
    // 301：全局模式不走搜索防抖，切换之后这一行马上重算（官方 `FilterControl.cs:306` 的 `Ruleset = ruleset.Value` 也是现取）。
    return filterRows(allRows, criteria, { favoriteKeys, lastPlayedMap, ruleset: rowRulesetFilter($playMode) })
  })
  /** 43o：R1——排序 × 分组决定「集合面板」还是「每个难度单独成行」（全仓唯一出处 `songSelectCarousel.ts`）。 */
  const setsTogether = $derived(setsGroupedTogether(appliedSortMode, appliedGroupMode))
  /** 43o：集合的聚合排序键（BPM、时长、最近游玩取最大值）看的是该集合**软隐藏之后**的全部难度，不看筛选（官方 R11）。 */
  const nonHiddenRowsBySet = $derived.by(() => {
    const map = new Map<string, SongSelectRow[]>()
    for (const row of allRows) {
      const list = map.get(row.set.id)
      if (list) list.push(row)
      else map.set(row.set.id, [row])
    }
    return map
  })
  const sortedRows = $derived(sortRows(filteredRows, appliedSortMode, appliedSortReversed, { lastPlayedMap, setsTogether, nonHiddenRowsBySet }))
  // 只有「按获得评级」才读成绩表，别的分组方式不因成绩变动重算。
  const groups = $derived(groupRows(sortedRows, appliedGroupMode, { favoriteKeys, lastPlayedMap, localRanks: appliedGroupMode === 'rankAchieved' ? localRanks : undefined }))
  /** 43o：官方 `GetCarouselItems()`——全部项（含当前不可见的）的扁平列表。只在行、排序、分组变化时重算；展开状态不改它。 */
  const carouselModel = $derived(buildCarouselModel({ groups, hasGroups: appliedGroupMode !== 'none', setsTogether }))
  /** 43f：搜索框底部状态行的文案（官方 `SongSelect.cs:896` `FilterControl.StatusText = SongSelectStrings.MatchesCount(
   *  carousel.MatchedBeatmapsCount)`；`BeatmapCarousel.cs:64` `MatchedBeatmapsCount => Filters.Last().BeatmapItemsCount`
   *  = 通过全部筛选后**难度**的个数，`Filters.Last()` 是分组那一道，`BeatmapCarouselFilterGrouping.cs:126,149` 只数进了组的难度）。
   *  本仓的对应量就是轮播模型里的难度行数 `carouselModel.rowCount`：已过软隐藏、搜索、星级，再经分组（「收藏」分组只列收藏的难度，293），
   *  一行一个难度，不含分组标题。文案与千分位格式在 `songSelectMatchCount.ts`（官方格式串 `SongSelectStrings.cs:275`）。
   *  官方在尚未筛过（`carousel.Criteria == null`）时不写（`:889-890`）⇒ 加载中这里留空；筛到 0 条时与 `:894` 的无结果占位同一函数里写 `MatchesCount(0)`，
   *  这里 0 也显示（含空库：官方没有单独的空库分支，本仓取同一口径）。 */
  const matchCountText = $derived(loading ? '' : formatMatchCount(carouselModel.rowCount))

  // ---- 43o：展开状态（派生）与可见项 ---------------------------------------------------------------------------------
  // 官方 `ExpandedGroup` / `ExpandedBeatmapSet`（`BeatmapCarousel.cs:353-413`）。存一个 `{groupKey, setKey, anchor}`（点分组标题写入的值 + 当时的选中 anchor），
  // 生效值是 `effectiveExpansion` 的纯函数：选中变了（序号不同）或选中项换了分组就跟随选中，没变就取存储值。没有 `$effect.pre`，也不在「选中变化」那一刻同步改状态。
  // `selection` 是选中的难度键加序号（2b 裁定 1）：序号只在难度键变了时加一，写 `carouselSelected` 的地方一律走 `setSelected`（序号的唯一写入点）。
  let selection = $state.raw<SelectionState>(NO_SELECTION)
  let expansionStored = $state.raw<ExpansionStored>(INITIAL_EXPANSION)
  const selectedDiffKey = $derived(selection.diffKey)
  const expansion = $derived(effectiveExpansion(carouselModel, expansionStored, selection))
  /** 把「跟随选中」的结果写回存储值：选中之后被筛掉时，存储 anchor 里记着的分组键让展开状态得以保持（R19）。幂等；用普通 `$effect`，不是 `$effect.pre`。 */
  $effect(() => {
    const next = commitExpansion(carouselModel, expansionStored, selection)
    if (next !== expansionStored) expansionStored = next
  })
  /** 当前可见的项在模型里的下标（升序）：R7、R18。 */
  const visible = $derived(visibleIndices(carouselModel, expansion))
  const visibleKinds = $derived(visible.map((i) => carouselModel.items[i]!.kind as PanelKind))
  // D344（官方 `SongSelect.updateNoResultsPlaceholder`，`SongSelect.cs:908-927`）：没有结果占位从隐藏变成显示的那一刻，压低音乐一次（400 ms 后恢复）。
  // 三个输入与 `list-loading` / `empty-library` / `no-search-results` 三个分支的对应，见 `songSelectNoResultsDuck.ts` 文件头。
  // 43y：初值是离开前的占位状态（进场 = 假）；加载中状态不动（`stepNoResultsPlaceholder`）。回来时仍无结果就不再压一次——官方回来时实例没重建，占位还显示着。
  let placeholderShown = restored.noResultsPlaceholderShown
  $effect(() => {
    const step = stepNoResultsPlaceholder(placeholderShown, loading, sets.length, visible.length)
    if (step.appearing) audioManager.duckMusicMomentarily(400, SONG_SELECT_NO_RESULTS_DUCK)
    placeholderShown = step.shown
  })
  onDestroy(() =>
    rememberSongSelectSession({ searchQuery, sortReversed, detailsTab, scoreSortMode, noResultsPlaceholderShown: placeholderShown }),
  )
  /** 最后一项的种类单独成一个原始值的派生：尾部留白取决于它（`carouselGeometry` 的 `tail`），原始值相等时下游不重算。 */
  const lastKind = $derived<PanelKind | undefined>(visibleKinds.length > 0 ? visibleKinds[visibleKinds.length - 1] : undefined)
  /** 官方「键盘选中」里**显式设置**的那一部分：点任何面板、键盘遍历落在任何面板上都设为那一项；`null` = 跟着选中项（选中变化时由下面的 `$effect` 清空，官方 `Carousel.cs:115-139`）。 */
  let scrollFocus = $state.raw<ScrollFocus | null>(null)
  /** 43m：键盘光标所在的项（官方 `currentKeyboardSelection`）= 显式光标，缺省是选中的难度。面板上的 `data-keyboard-selected` 读它（唯一探针）。 */
  const keyboardFocus = $derived<ScrollFocus | null>(scrollFocus ?? (selectedDiffKey !== null ? { kind: 'diff', diffKey: selectedDiffKey } : null))
  function isKeyboardSelected(item: CarouselItem): boolean {
    const focus = keyboardFocus
    if (focus === null) return false
    switch (item.kind) {
      case 'group':
        return focus.kind === 'group' && focus.groupKey === item.groupKey
      case 'set':
        return focus.kind === 'set' && focus.setKey === item.key
      default:
        return focus.kind === 'diff' && focus.diffKey === item.diffKey
    }
  }

  async function refreshFavorites(): Promise<void> {
    favoriteKeys = await loadFavoriteKeys(favoritesStore)
  }

  async function handleToggleFavorite(row: SongSelectRow): Promise<void> {
    await toggleFavorite(favoritesStore, row.set.id, row.diff.difficultyFilename)
    await refreshFavorites()
  }

  function isFavoriteRow(row: SongSelectRow): boolean {
    return favoriteKeys.has(favoriteKey(row.set.id, row.diff.difficultyFilename))
  }

  // ---- 43c：骨架几何（官方两层缩放链 → 选歌页单位 u → 列宽夹取 / 页脚 / logo / 按钮槽） --------------
  // 视口尺寸是唯一输入；所有官方常数与推导在 `songSelectLayout.ts`，这里只把结果作为 CSS 变量挂到 `<main>`。
  // 不用容器查询单位：`container-type` 自带 layout containment，会给 `position: fixed` 的后代
  // 换包含块（`App.svelte` 屏幕挂载处的注释同理禁止）。
  let viewportW = $state(typeof window === 'undefined' ? 1280 : window.innerWidth)
  let viewportH = $state(typeof window === 'undefined' ? 720 : window.innerHeight)
  /** 外层单位 s1（`screenUnits().s1`，与 `main.ts` 写的 `--s1` 同一公式）：mod 卡的悬停提示以它为单位。 */
  const s1 = $derived(screenUnits(viewportW, viewportH).s1)
  const layout = $derived(songSelectMetrics(viewportW, viewportH))
  const layoutVars = $derived(songSelectCssVars(layout))

  // ---- 虚拟列表（验收面 5：大库滚动不阻塞主线程）+ 43g 轮播滚动几何 ------------------------------
  // 几何（行高 / 居中线 / 首尾留白 / 横向偏移）全部来自 `songSelectLayout.ts` 的 `carouselGeometry`（官方出处与夹取理由都在那里），
  // 输入只有选歌页度量与列表滚动口的实际高。行高 = 72 单位 × u（D74），与行内字号同随 `--ss-u`。

  let scrollTop = $state(0)
  /** 滚动口的 `clientHeight`（`observeListClientSize`）。列表挂上之前先取窗口高：滚动口上伸到选歌页顶、下伸到屏幕底，与窗口同高，挂上那一帧的可见范围据此已经对了。 */
  let viewportHeight = $state(untrack(() => viewportH))
  /** 滚动口的宽（`clientWidth`，`observeListClientSize`，只在尺寸变时更新）：难度面板的三角纹按面板的面积排数量（43n），面板宽 ≈ 滚动口宽。 */
  let listWidth = $state(640)
  /** 261 / F-04：滚动口的 `clientHeight` / `clientWidth` 只从尺寸观察器里取（原先的 `bind:clientHeight` / `bind:clientWidth` 在绑定建立时同步读一次，
   *  新文档首进时在挂载轮播的那次脚本中途逼整页排版）。观察器在这一帧排版之后、绘制之前必回调一次，第一帧画出来时已经是量过的值。
   *  观察内容盒：竖向滚动条出现 / 消失时 `clientWidth` 变而边框盒不变，内容盒会跟着变。 */
  function observeListClientSize(node: HTMLElement): { destroy(): void } {
    const observer = new ResizeObserver(() => {
      viewportHeight = node.clientHeight
      listWidth = node.clientWidth
    })
    observer.observe(node)
    return { destroy: () => observer.disconnect() }
  }
  let listEl: HTMLDivElement | undefined = $state()
  // 滚动口的精确高（小数 px）：`clientHeight` 是取整的整数，居中线由它推出会差到 0.5 px。边框盒高 − 上下边框（列表的 1 px 边框，
  // 上下相同，读 `clientTop`）。没有列表时（空库 / 加载中）退回 `viewportHeight`，不影响任何东西。
  let listBorderBox = $state<readonly ResizeObserverSize[] | undefined>()
  const scrollportHeight = $derived(listBorderBox?.[0] && listEl ? listBorderBox[0].blockSize - 2 * listEl.clientTop : viewportHeight)
  // 136：占位盒（官方的轮播盒，列表原来的位置）。列表本身带出血、绝对定位在右列里（模板注释）；绝对滚动的映射按官方以轮播盒为准（`applyAbsoluteScroll`）。
  let listBoxEl: HTMLDivElement | undefined = $state()
  let listBoxBorderBox = $state<readonly ResizeObserverSize[] | undefined>()
  /** 上出血的实际高（px）= 列表高 − 占位盒高 − 下出血。写成列表的 `scroll-padding-top`（下出血是常数，写在样式表里）：
   *  浏览器把元素「滚进视野」（键盘焦点、`scrollIntoView`）时以轮播盒为准，不把面板停在筛选栏或页脚下面。只影响这类滚动，不影响用户滚动与居中。 */
  const listBleedTopPx = $derived(
    listBoxBorderBox?.[0] ? Math.max(0, scrollportHeight - listBoxBorderBox[0].blockSize - CAROUSEL_BLEED_BOTTOM_UNITS * layout.u) : 0,
  )

  // #159：竖屏的轮播只铺下面那一段（样式表里竖屏那一节）。官方 vhh = 选歌页高 / 2 是「轮播铺满整页」时的值；
  // 这里轮播那一段就是它的整页，vhh 取滚动口高的一半，选中项停在这一段的正中，而不是页面正中（竖屏常被筛选栏盖住）。
  // #192：手机版式（竖屏、横屏）的轮播从筛选栏的下沿起（不再从筛选栏顶起、钻到它底下）：面板不会停在筛选栏背后，第一首不被它压住；横屏同样按这一段居中。
  /** 筛选栏（`.ss-controls`）的高，手机版式下列表的顶从它的下沿起（右列上内边距 `--ss-carousel-gap` + 这个高）。 */
  let controlsHeightPx = $state(0)
  const listTopPx = $derived($phoneLayout !== null ? controlsHeightPx : null)
  const carouselMetrics = $derived($phoneLayout !== null ? { ...layout, carouselVisibleHalfHeightPx: scrollportHeight / 2 } : layout)
  const carousel = $derived(carouselGeometry(carouselMetrics, scrollportHeight, lastKind))
  // 43o：变高面板——每个面板的顶与高来自前缀和（`carouselLayout`，单一几何出处）。43n：`gap` 回调填官方 `GetSpacingBetweenPanels`（`panelSpacingUnits`，× u）。
  // 面板的内容坐标 = 首部留白 + tops[position]；可见范围按「去掉首部留白之后」的滚动量二分。
  /** 三角纹的种子：同一个面板每次挂载图案一样（官方 `TrianglesV2(seed = null)` 随机，这里取面板键的哈希，免得滚动时图案跳变）。 */
  function panelSeed(key: string): number {
    let h = 0
    for (let i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) | 0
    return h
  }
  /** 官方面板的 `Selected` / `Expanded`（`Carousel.cs:1002-1004`）：选中的只有难度面板；展开的是集合面板与分组标题。 */
  function panelFlags(item: CarouselItem): { selected: boolean; expanded: boolean } {
    switch (item.kind) {
      case 'group':
        return { selected: false, expanded: expansion.groupKey === item.groupKey }
      case 'set':
        return { selected: false, expanded: expansion.setKey === item.key }
      default:
        return { selected: item.diffKey === selectedDiffKey, expanded: false }
    }
  }
  function spacingPanel(position: number): SpacingPanel {
    const item = carouselModel.items[visible[position]!]!
    return { kind: item.kind, ...panelFlags(item) }
  }
  const panelLayout = $derived(
    carouselLayout(carousel, visibleKinds, (i) => panelSpacingUnits(spacingPanel(i - 1), spacingPanel(i), carouselModel.setsTogether) * layout.u),
  )
  const visibleRange = $derived(computeVisibleRange({ scrollTop: scrollTop - carousel.head, viewportHeight, layout: panelLayout }))
  const visibleItems = $derived(visible.slice(visibleRange.start, visibleRange.end).map((i) => carouselModel.items[i]!))
  const leadingHeight = $derived(leadingSpacerHeight(panelLayout, visibleRange))
  const trailingHeight = $derived(trailingSpacerHeight(panelLayout, visibleRange))

  // ---- 44 段 B：界面音效 ----------------------------------------------------------------------------------------------
  // 触发入口按事件命名（`songSelectSounds.ts`）；官方出处与每一行的断言见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/segB/rules-segB.md`。
  const sounds = createSongSelectSounds(uiSounds)

  /** 一个项在轮播里的纵向位置（内容坐标，px；官方 `CarouselItem.CarouselYPosition`）。可见项取自己的顶；不可见项（收起的集合里的难度、被折叠的分组里的项）
   *  取「它之后第一个可见项」的顶——官方布局把不可见项的 y 写成当时的累计偏移（43o R26），所以它落在那里。 */
  function carouselYOfItem(itemIndex: number): number {
    let lo = 0
    let hi = visible.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (visible[mid]! < itemIndex) lo = mid + 1
      else hi = mid
    }
    if (lo < visible.length) return panelLayout.tops[lo]!
    const last = visible.length - 1
    return last < 0 ? 0 : panelLayout.tops[last]! + panelLayout.heights[last]!
  }

  /** E1：随机从 `before` 走到 `after` 跨过多少个面板（官方 `visiblePanelCountBetweenItems`，`BeatmapCarousel.cs:1153`：|ΔY| 除以集合面板高度再上取整）。有一个不在项表里（被筛掉）取 0。 */
  function randomSpinDistance(before: SongSelectRow, after: SongSelectRow): number {
    const a = carouselModel.diffIndexByKey.get(diffKeyOf(before))
    const b = carouselModel.diffIndexByKey.get(diffKeyOf(after))
    if (a === undefined || b === undefined) return 0
    return panelCountBetween(carouselYOfItem(a), carouselYOfItem(b), PANEL_UNITS.set * layout.u)
  }

  // ---- 43n：位置阻尼、滚动平移、状态位移 -------------------------------------------------------------------------------
  // 面板排版在目标位置（含间距）；它此刻的绘制位置 = 目标 + 剩余距离 `residual`（`PanelDamping`，官方 `DrawYPosition` 对目标 `DampContinuously(…, 50, …)`，`Carousel.cs:996-997`）。
  // 画法：`transform: translate(弧形偏移, 剩余距离)`——整块平移，右缘随之移出（官方 `panel.X = GetPanelXOffset` 加 `TopLevelContent.MoveToX`）。状态位移（选中 / 展开 / 键盘选中，`Panel.updateXOffset`）
  // 走单独的 `translate` 属性（`--ss-panel-x` × u，400 ms OutQuint 过渡），与 `transform` 叠加；首次挂载的面板没有过渡。
  const damping = new PanelDamping()
  /** 阻尼状态的版本号：每次 `update` / `step` 后加一，模板读它来重算 transform。静止时不动。 */
  let dampVersion = $state(0)
  let dampFrame = 0
  let dampLastTime = 0

  /** 可见列表里第 `position` 个面板的 transform（px）：弧形偏移按它**此刻绘制位置**的中心算（官方每帧按面板实际位置算，`Carousel.cs:999`）。 */
  function panelTransform(position: number, key: string): string {
    void dampVersion
    const residual = damping.residual(key)
    const height = panelLayout.heights[position]!
    const arc = carouselPanelXOffset(carousel, carousel.head + panelLayout.tops[position]! + residual + height / 2 - scrollTop, height)
    panelFlowTops.set(key, carousel.head + panelLayout.tops[position]!)
    // 251 / B-N1：挂起时非选中面板的让开量（`BeatmapCarousel.cs:767-770`），选中的难度面板不加。
    const focus = focusOffsetUnits === 0 || panelFlags(carouselModel.items[visible[position]!]!).selected ? 0 : focusOffsetUnits * layout.u
    return `translate(${arc + focus}px, ${residual}px)`
  }

  // ---- 120 / B-02：面板的出现与回收（官方 `Panel.PrepareForUse` 与 `Carousel.expirePanel`） ----------------------------------
  /** 每个挂载面板最近一次排版时在滚动内容里的顶（px，= 首部留白 + 内容坐标），由 `panelTransform` 顺手记下。
   *  面板被回收的那一刻，它的 `{#each}` 项已经暂停、不再更新，所以这里留着的就是它最后一帧所在的位置；回收动画据此把它钉在原处。不是响应式状态。 */
  const panelFlowTops = new Map<string, number>()
  /** 官方 `Panel.cs:253`：每次拿出来用（`PrepareForUse`）都 `FadeIn(DURATION = 400, OutQuint)`——进页、展开、滚进显示范围都是。
   *  `|global`：随整个列表一起出现（进页、加载完、从无结果回来）时同样淡入（官方那时也是逐个 `PrepareForUse`）。 */
  function panelIn(_node: Element): { duration: number; easing: (t: number) => number; css: (t: number) => string } {
    return { duration: 400, easing: quintOut, css: (t) => `opacity: ${t}` }
  }
  /** 官方 `Carousel.cs:1148-1158` `expirePanel`：深度压到所有面板之后，`FadeOut(150, OutQuint)` 同时 `MoveToX(X + 100, 200, Out)`，走完才回收；
   *  回收中的面板不再算选中 / 键盘选中 / 展开（`:1155-1158`），也不再参与追踪（`Item = null`）。
   *  本仓的做法：回收那一刻把元素移出文档流、钉在它最后一帧的位置（`position: absolute`，顶 = `panelFlowTops` 记下的值，横向照文档流），
   *  其余面板照常按新布局排（它们的位置阻尼不受影响）；去掉选中 / 展开 / 光标的标记与测试探针（`data-panel-kind` → `data-panel-expiring`，`data-testid` 加 `-expiring`），
   *  设 `inert`，不接收输入。150 / 200 两段时长不同，所以总时长取 200，在 css 里按经过的毫秒数分别算两条曲线。 */
  //
  // 与 Svelte 5（5.56 `transitions.js`）的约定（连点 Ash → Birch → Ash 时，回收中的行会被原样复用；处理不好就留下带着 inert、绝对定位、探针改名的「僵尸面板」）：
  // - Svelte 把第一次返回的配置缓存在 `current_options` 里，回收被打断后也不清：同一个元素以后再回收，`panelOut` 不会再被调用，只会复用这份配置。
  //   所以「钉住、改探针」写成可重入的 `begin()`：第一次回收在这里同步做；复用后的再次回收由 `css(1)` 补做（Svelte 建关键帧时第一个调用的就是 t = 1）。
  // - 回收中途同一个 key 又回到显示范围：Svelte 对退场过渡调 `abort()` + `reset()`，`reset` 同步调 `tick(1, 0)`（在暂停期间变脏的绑定重跑之前）。
  //   这时退场动画已取消，`restore()` 把改过的东西逐项还原成改之前的值（= Svelte 自己缓存的值，之后的绑定更新照常落在上面）。
  // - 不用「返回函数（延后配置）」那条路：那样 Svelte 在微任务里才建动画，回收与复用落在同一次刷新里时它会对还没建好的动画调 `reset` 而抛错
  //   （43g 快速滚动时实测 `Cannot read properties of undefined (reading 'reset')`）。
  function panelOut(node: HTMLElement, key: string): { duration: number; css?: (t: number) => string; tick?: (t: number) => void } {
    // 面板挂在 `{#each}` 里的 `{#if}` 分支上：列表项被移除时这个分支随之销毁，只有 `|global` 的退场才会播（Svelte 5 的局部过渡只在自己所在的块直接销毁时播）。
    // 但 `|global` 也会让整个选歌页卸载（回主菜单、开始游玩后的退场走完、`{#key}` 换实例）时等它 200 ms：那时不是「面板过期」，立即结束。
    // 卸载走的是整棵树一起暂停，列表没有重排，这个 key 还在 `visibleItems` 里；真过期的面板，它的 key 已经不在了。只看「离开过屏幕」不够：
    // 工具栏「首页」这条路先卸载、后调 `leaveScreen()`，选歌页会带着它的全局键盘监听多活 200 ms，把回到主菜单后的第一下 Esc 吃掉（05b overlay-gating R4 远端红）。
    // 129：挂起中（被游玩 / 结算盖着、或从那里直接回主菜单而卸载）不画，也立即结束。
    if (suspended || visibleItems.some((item) => item.key === key)) return { duration: 0 }
    const shift = 100 * layout.u
    let pinned: { top: number | undefined; transform: string; style: Record<string, string>; attrs: Array<readonly [string, string | null]>; classes: string[] } | null = null
    // 钉住时**不读排版**（`offsetLeft` / `offsetWidth` 之类）：Svelte 在同一次刷新里逐个暂停被移出的面板，前一个已经移出文档流、首部留白还没按新的显示范围长高，
    // 这时读排版会强制一次中间态布局，内容暂时变矮，浏览器把滚动位置夹到那个中间态的最大值（43c / 43g「滚到底」实测停在 660 而不是 916）。
    // 横向照文档流：`left: 0; right: 0` 加面板自己的外边距，与它在流里的左缘、宽度一致。右移 100 单位接在它最后一帧的 `transform`（弧形偏移 + 阻尼余量）后面，
    // 只动 `transform` 与 `opacity`，合成线程就能画，不再逐帧重排整个列表（远端帧统计：换集合时 `left` 动画让 p95 从 33 ms 涨到 50 ms）。
    const begin = (): void => {
      if (pinned) return
      const top = panelFlowTops.get(key)
      pinned = {
        top,
        transform: node.style.transform,
        style: { position: node.style.position, top: node.style.top, left: node.style.left, right: node.style.right, marginTop: node.style.marginTop, zIndex: node.style.zIndex },
        attrs: ['aria-hidden', 'data-panel-expiring', 'data-panel-kind', 'data-keyboard-selected', 'data-lit', 'data-testid'].map((name) => [name, node.getAttribute(name)] as const),
        classes: ['active', 'is-expanded'].filter((name) => node.classList.contains(name)),
      }
      node.style.top = `${top ?? node.offsetTop}px`
      node.style.position = 'absolute'
      node.style.left = '0px'
      node.style.right = '0px'
      node.style.marginTop = '0px'
      node.style.zIndex = '-1'
      // `inert` 由 Svelte 自己管（`out()` 设 true、被打断时 `in()` 复原），这里不碰。
      node.setAttribute('aria-hidden', 'true')
      node.setAttribute('data-panel-expiring', node.dataset.panelKind ?? '')
      node.removeAttribute('data-panel-kind')
      node.removeAttribute('data-keyboard-selected')
      node.removeAttribute('data-lit')
      node.classList.remove('active', 'is-expanded')
      const testid = node.getAttribute('data-testid')
      if (testid) node.setAttribute('data-testid', `${testid}-expiring`)
      panelFlowTops.delete(key)
    }
    const restore = (): void => {
      const p = pinned
      if (!p) return
      pinned = null
      Object.assign(node.style, p.style)
      for (const [name, value] of p.attrs) {
        if (value === null) node.removeAttribute(name)
        else node.setAttribute(name, value)
      }
      for (const name of p.classes) node.classList.add(name)
      if (p.top !== undefined && !panelFlowTops.has(key)) panelFlowTops.set(key, p.top)
    }
    begin()
    return {
      duration: 200,
      css: (t) => {
        if (t === 1) begin()
        const elapsed = (1 - t) * 200
        const opacity = (1 - Math.min(1, elapsed / 150)) ** 5
        const move = 1 - (1 - elapsed / 200) ** 2
        const dx = shift * move
        return `opacity: ${opacity}; transform: ${pinned?.transform ?? ''} translateX(${dx}px)`
      },
      // 退场进行中 Svelte 也逐帧调 `tick`（第一帧同样是 t = 1）：那时退场动画（关键帧里有 `transform` 的那一个）在跑，不还原；只有它被取消之后的 `reset` 才还原。
      // 不能看「有没有任何动画在跑」：复用时淡入（`panelIn`）先于这里重新起播。
      tick: (t) => {
        if (t !== 1) return
        const outroRunning = node.getAnimations().some((a) => a.playState === 'running' && a.effect instanceof KeyframeEffect && a.effect.getKeyframes().some((k) => 'transform' in k))
        if (!outroRunning) restore()
      },
    }
  }

  /** 状态位移（单位）：官方 `Panel.updateXOffset`（`Panel.cs:320-336`）。 */
  function panelStateUnits(item: CarouselItem): number {
    return panelXOffsetUnits(item.kind, { ...panelFlags(item), keyboardSelected: isKeyboardSelected(item) })
  }

  /** 面板选中或展开（边缘阴影、选中层的开关，`Panel.cs:286-318`）。 */
  function isLit(item: CarouselItem): boolean {
    const f = panelFlags(item)
    return f.selected || f.expanded
  }

  /** 键盘光标所在项（含不在挂载窗口里的）的键与内容坐标中心：滚动平移用它判断「这一项的 Y 变了多少」（`Carousel.cs:899-902`）。 */
  function keyboardFocusInLayout(): { key: string; centre: number } | null {
    const focus = keyboardFocus
    if (focus === null) return null
    const index = scrollFocusIndex(carouselModel, focus)
    if (index === undefined) return null
    const position = visiblePosition(visible, index)
    if (position < 0) return null
    return { key: carouselModel.items[index]!.key, centre: panelLayout.tops[position]! + panelLayout.heights[position]! / 2 }
  }

  /** 官方 `Scroll.OffsetScrollPosition`（framework `ScrollContainer.cs:421-425`：`Target += offset; Current += offset`）：滚动位置与进行中的居中动画一起平移。 */
  function offsetScrollPosition(delta: number): void {
    if (!listEl) return
    if (scrollAnimFrame !== 0) {
      scrollAnimTarget += delta
      scrollAnimCurrent += delta
    }
    writeListScrollTop(listScrollTopNow(listEl) + delta)
  }

  function stepDamping(now: number): void {
    dampFrame = 0
    const elapsed = Math.max(0, now - dampLastTime)
    dampLastTime = now
    const more = damping.step(elapsed)
    dampVersion++
    if (more) dampFrame = requestAnimationFrame(stepDamping)
  }

  function ensureDampingLoop(): void {
    if (dampFrame !== 0 || !damping.active) return
    // 起点取布局变化的这一刻（与 rAF 时间戳同一时间基）：第一步的耗时是「变化 → 第一次绘制」，不超过一帧。
    // 不能取 `document.timeline.currentTime`：它是上一帧的开始时间，要比变化的这一刻早 0–1 帧，第一步会多衰减一帧（实测首步 0.63 而不是 0.79）。
    dampLastTime = performance.now()
    dampFrame = requestAnimationFrame(stepDamping)
  }

  // 布局（挂载窗口、目标位置、间距）变了之后在 DOM 更新**之后**重排阻尼：延续的面板留在旧绘制位置，新面板按官方规则出现；键盘光标项的 Y 变了就把滚动位置平移同样的量。
  // 都发生在同一个微任务里（先于下一次绘制），不会露出一帧跳变。
  $effect(() => {
    const items = visibleItems
    const layoutNow = panelLayout
    const range = visibleRange
    const focus = keyboardFocusInLayout()
    const scale = layout.u
    untrack(() => {
      const keys = items.map((it) => it.key)
      const tops = keys.map((_, i) => layoutNow.tops[range.start + i]!)
      const heights = keys.map((_, i) => layoutNow.heights[range.start + i]!)
      const viewTop = scrollTop - carousel.head
      const delta = damping.update({ keys, tops, heights, viewTop, viewBottom: viewTop + viewportHeight, focus, layout: layoutNow, scale })
      if (delta !== 0) offsetScrollPosition(delta)
      dampVersion++
      ensureDampingLoop()
    })
  })
  $effect(() => () => {
    if (dampFrame !== 0) cancelAnimationFrame(dampFrame)
  })

  // ---- 43n：选中层随节拍脉动的节拍源（官方 `BeatSyncedContainer`，`BeatSyncedContainer.cs:93-150`） -------------------------------------
  // 点唱机有曲目在跑：按它的控制点与播放位置（提前 `PULSE_EARLY_MS`）；没有：用默认计时点（1000 ms、4/4）接着脉动（`:119-122`，官方注释「we still want to show an idle animation」）。
  // 只有节拍序号变了才写 `beat`（每拍一次），层自己决定闪不闪。
  let beat = $state.raw<PanelBeat | null>(null)
  let beatFrame = 0
  let lastBeatIndex: number | null = null
  let lastBeatSource = false
  function beatTick(): void {
    const source = jukebox.beatSyncSource()
    let index: number
    let lengthMs: number
    let beatsPerBar: number
    if (source) {
      const b = latestTriggeredBeat(source.controlPoints, source.trackTimeMs, PULSE_EARLY_MS)
      index = b.beatIndex
      lengthMs = b.beatLengthMs
      beatsPerBar = b.timeSignature
    } else {
      index = Math.trunc((performance.now() + PULSE_EARLY_MS) / DEFAULT_BEAT_LENGTH)
      lengthMs = DEFAULT_BEAT_LENGTH
      beatsPerBar = 4 // TimingControlPoint.DEFAULT 的 4/4
    }
    if (index !== lastBeatIndex || (source !== null) !== lastBeatSource) {
      lastBeatIndex = index
      lastBeatSource = source !== null
      beat = { index, lengthMs, beatsPerBar }
    }
    beatFrame = requestAnimationFrame(beatTick)
  }
  $effect(() => {
    if (receding) return // 129：退在后面时不画，节拍源不用跑（恢复后露面那一帧才重启：它每拍起的面板动画会强制整页样式重算）。
    beatFrame = requestAnimationFrame(beatTick)
    return () => cancelAnimationFrame(beatFrame)
  })

  // ---- 43n：激活闪光（官方 `Panel.Activated`，`Panel.cs:391-394`）——接在 `activate()` 上 ----
  let activation = $state.raw<PanelActivation | null>(null)
  let activationSeq = 0

  // ---- 43n：页脚按钮点击闪光（官方 `ScreenFooterButton.Flash`，`ScreenFooterButton.cs:207-215`：可用时 800 ms OutQuint；闪光层白色自带 0.9、加色混合） ----
  function footerFlash(button: HTMLButtonElement) {
    const onClick = (): void => {
      if (button.disabled) return
      const layer = button.querySelector<HTMLElement>('.ss-footer-flash')
      if (!layer) return
      layer.getAnimations().forEach((a) => a.cancel())
      animateNow(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: PANEL_LAYER_TIMING.footerFlashMs, easing: EASE_OUT_QUINT })
    }
    button.addEventListener('click', onClick)
    return { destroy: () => button.removeEventListener('click', onClick) }
  }

  // ---- 43g：居中滚动（官方 `Carousel.ScrollToSelection` / `UpdateAfterChildren`，出处见 `songSelectLayout.ts` 头注释） ----
  // 待办请求：0 无、1 动画（Standard）、2 立即（Immediate）；「立即」不被「动画」覆盖（`Carousel.cs:167-174`）。
  // 请求在 DOM 更新之后统一兑现（`tick()`，对应官方在 `UpdateAfterChildren` 里兑现），同一批里的多个请求合成一次。
  let pendingScroll: 0 | 1 | 2 = 0
  let scrollFlushQueued = false
  /** 官方 `UserTrackingScrollContainer.UserScrolling`：滚动位置被「不是本组件的居中滚动」挪动过（滚轮、拖滚动条、
   *  键盘、触摸、脚本），直到下一次居中滚动才清掉。筛选完成后的立即居中只在它为假时做（`Carousel.cs:417-418`）。 */
  let userScrolling = false
  /** 本组件最后一次写进 `listEl.scrollTop` 后读回的值：滚动事件里与它不同 ⇒ 是别人挪的。 */
  let lastWrittenScrollTop = 0
  /** 动画：framework `ScrollContainer.cs:555` Current = Lerp(Target, Current, e^(−decay·elapsed))（`approachTarget`）。
   *  居中跳转的衰减率是 `DistanceDecayJump` = 0.01 / ms（`ScrollTo` 缺省，`:110,474`）；右键 / 键绝对滚动是 0.02 / ms（`OsuScrollContainer.cs:74`）。
   *  衰减率随每一次 `ScrollTo` 换（`:481`），所以是当前这次动画的参数 `scrollAnimDecay`，不是常量。只在动画进行中有 rAF，到位即停。 */
  let scrollAnimDecay = JUMP_DECAY_PER_MS
  let scrollAnimFrame = 0
  let scrollAnimTarget = 0
  let scrollAnimCurrent = 0
  let scrollAnimLastTime = 0
  /** 284：居中动画的起点还没取（点击任务里不读 `scrollTop`），第一帧的 rAF 里再取。 */
  let scrollAnimStartPending = false

  function requestScrollToSelection(immediate: boolean): void {
    if (pendingScroll === 2) return
    pendingScroll = immediate ? 2 : 1
    if (scrollFlushQueued) return
    scrollFlushQueued = true
    void tick().then(flushScrollToSelection)
  }

  /** 官方 `GetScrollTarget`（`Carousel.cs:889-893,1026` 滚动焦点项的中心）+ `BeatmapCarousel.cs:684-704` 的回落（R27）：焦点（缺省 = 选中项）不在可见列表里时，
   *  取展开集合的顶，再取展开分组标题的顶。都没有 ⇒ null，不滚。纯函数在 `songSelectCarousel.ts` 的 `scrollTargetOf`，这里只把位置换成像素。 */
  function selectionScrollTarget(): number | null {
    const t = scrollTargetOf(carouselModel, expansion, visible, scrollFocus, selectedDiffKey)
    return t === null ? null : carouselScrollTarget(carousel, panelLayout, t.position, t.toTop)
  }

  function flushScrollToSelection(): void {
    scrollFlushQueued = false
    const mode = pendingScroll
    pendingScroll = 0
    if (mode === 0 || !listEl) return
    const target = selectionScrollTarget()
    if (target === null) return
    userScrolling = false // `UserTrackingScrollContainer.ScrollTo` 清掉 UserScrolling
    if (mode === 2) {
      stopScrollAnimation()
      deferListScrollWrite(target)
      return
    }
    animateListScrollTo(target, JUMP_DECAY_PER_MS)
  }

  // 261 / F-04：立即居中（挂载、筛选完成）的写入放到下一帧的 rAF 里（官方在 `UpdateAfterChildren` 里 `ScrollTo`，`Carousel.cs:1010-1020`，不在数据到达的回调里）。
  // 写 `scrollTop` 要先排版（浏览器要知道可滚范围才能夹取），原先在 DOM 更新之后的微任务里同步写，新文档首进时在挂载轮播的那次脚本中途逼整页排版，排完同一帧还要再排。
  // 目标是纯几何算的（不读 DOM），所以先把滚动状态（可见范围由它推出）设成目标，DOM 在这一次更新里就按目标位置挂面板；
  // rAF 里再写 DOM：这时 DOM 已经是终态，这一次排版就是这一帧唯一的整页排版，读回是干净的。那一帧还没画，画面与原先相同。
  let pendingScrollWrite: number | null = null
  let scrollWriteFrame = 0
  function deferListScrollWrite(target: number): void {
    pendingScrollWrite = target
    lastWrittenScrollTop = target
    scrollTop = target
    if (scrollWriteFrame !== 0) return
    scrollWriteFrame = requestAnimationFrame(() => {
      scrollWriteFrame = 0
      const value = pendingScrollWrite
      pendingScrollWrite = null
      if (value !== null) writeListScrollTop(value)
    })
  }
  function cancelDeferredScrollWrite(): void {
    if (scrollWriteFrame !== 0) cancelAnimationFrame(scrollWriteFrame)
    scrollWriteFrame = 0
    pendingScrollWrite = null
  }
  onDestroy(cancelDeferredScrollWrite)
  /** 列表此刻的滚动位置：还有一次立即居中没写进 DOM 时取它的目标（DOM 那一刻还是旧值）。 */
  function listScrollTopNow(el: HTMLElement): number {
    return pendingScrollWrite ?? el.scrollTop
  }

  /** 动画滚到 `target`，衰减率 `decayPerMs`（`ScrollTo(value, animated, distanceDecay)`，框架 `ScrollContainer.cs:474-484`）：进行中只换目标与衰减率。 */
  function animateListScrollTo(target: number, decayPerMs: number): void {
    if (!listEl) return
    scrollAnimTarget = target
    scrollAnimDecay = decayPerMs
    // 284：起点不在这里读 `el.scrollTop`（这里常在点击任务里：读它要把刚被点击改脏的整列面板样式算一遍，6 ms+；官方在 `UpdateAfterChildren` 里滚，不当场读，`Carousel.cs:1010-1020`）。
    //   · 还有一次立即居中没写进 DOM：起点就是它的目标（`scrollTop` 状态已是目标）；
    //   · 动画进行中：起点是上一次写入读回的值（`scrollTop` 状态），与原先读 DOM 相同；
    //   · 否则起点是 DOM 的位置，等第一帧的 rAF 里取（`stepScrollAnimation`）：那一帧样式本来就要算，不是点击任务付账。
    if (pendingScrollWrite !== null) {
      scrollAnimStartPending = false
      scrollAnimCurrent = pendingScrollWrite
      lastWrittenScrollTop = scrollAnimCurrent
    } else if (scrollAnimFrame === 0) {
      scrollAnimStartPending = true
    } else if (!scrollAnimStartPending) {
      scrollAnimCurrent = scrollTop
      lastWrittenScrollTop = scrollAnimCurrent
    }
    if (scrollAnimFrame !== 0) return // 动画进行中：只换目标
    // 衰减时钟从「当前帧」的时刻起算（官方在本帧 `UpdateAfterChildren` 设目标，下一帧按那一帧的 elapsed 前进）：
    // 用 `performance.now()` 会让第一次 rAF 的 elapsed ≈ 0，白等一帧。
    const frameTime = document.timeline.currentTime
    scrollAnimLastTime = typeof frameTime === 'number' ? frameTime : performance.now()
    scrollAnimFrame = requestAnimationFrame(stepScrollAnimation)
  }

  function stepScrollAnimation(now: number): void {
    scrollAnimFrame = 0
    if (!listEl) return
    if (scrollAnimStartPending) {
      scrollAnimStartPending = false
      scrollAnimCurrent = listEl.scrollTop
      lastWrittenScrollTop = scrollAnimCurrent
    }
    const elapsed = Math.max(0, now - scrollAnimLastTime)
    scrollAnimLastTime = now
    scrollAnimCurrent = approachTarget(scrollAnimCurrent, scrollAnimTarget, scrollAnimDecay, elapsed)
    const done = Math.abs(scrollAnimCurrent - scrollAnimTarget) < 0.5
    if (done) scrollAnimCurrent = scrollAnimTarget
    writeListScrollTop(scrollAnimCurrent)
    if (!done) scrollAnimFrame = requestAnimationFrame(stepScrollAnimation)
  }

  function stopScrollAnimation(): void {
    if (scrollAnimFrame !== 0) cancelAnimationFrame(scrollAnimFrame)
    scrollAnimFrame = 0
    scrollAnimStartPending = false
  }

  function writeListScrollTop(value: number): void {
    if (!listEl) return
    // 同步写入是更新的一次：还没写的立即居中作废（动画第一帧、滚轮转发、绝对滚动都从 `listScrollTopNow` 起算，已经把它算进去了）。
    cancelDeferredScrollWrite()
    listEl.scrollTop = value
    lastWrittenScrollTop = listEl.scrollTop
    scrollTop = lastWrittenScrollTop
  }

  function handleScroll(e: Event): void {
    const el = e.currentTarget as HTMLDivElement
    // 43n：面板整块平移后右缘在滚动口外，焦点滚动（Tab 到被裁住的按钮）会把 scrollLeft 带出 0；官方没有横向滚动，拉回去。
    if (el.scrollLeft !== 0) el.scrollLeft = 0
    // 261：立即居中还没写进 DOM（下一帧 rAF 写）：这时的滚动事件是旧位置上的（内容变化带来的夹取），状态已经是目标，不拿旧值盖回去。
    if (pendingScrollWrite !== null) return
    scrollTop = el.scrollTop
    // 284：居中动画的起点还没取：这一刻的滚动事件是点击之前的位置变动（同一帧里刚到的夹取、滚动），第一帧取起点时就算进去了，不是在打断这次居中。
    if (scrollAnimStartPending) {
      lastWrittenScrollTop = el.scrollTop
      return
    }
    if (Math.abs(el.scrollTop - lastWrittenScrollTop) <= 0.5) return
    // 内容变矮时浏览器把滚动位置夹到新的最大值——不是用户在滚。
    if (el.scrollTop < lastWrittenScrollTop && el.scrollTop >= el.scrollHeight - el.clientHeight - 0.5) {
      lastWrittenScrollTop = el.scrollTop
      return
    }
    userScrolling = true
    stopScrollAnimation()
  }

  // 触发 1：选中项变了（点选、随机、导入后补位、点唱机换曲……）⇒ 动画居中，不看 UserScrolling（`Carousel.cs:124,138` → `:970`）。
  // 点击已选中的行也要重新居中（`Activate` → `:157`），那条在 `selectRow` 里直接请求。
  // 43o：选中变化时滚动焦点回到选中项（官方选中变化 = 键盘选中跟着变，`Carousel.cs:124,138`）。
  $effect(() => {
    void selectionKey
    untrack(() => {
      scrollFocus = null
      requestScrollToSelection(false)
    })
  })
  // 触发 2：显示项变了（筛选 / 排序 / 分组 / 导入 / 隐藏）⇒ 立即居中，仅当不是用户在滚（`Carousel.cs:414-418`）。
  // 43o：依赖**模型**（`GetCarouselItems()` 的全部项），不依赖可见层——展开 / 收起不是「显示项变了」（R29），官方也只在筛选完成时走这一条。
  $effect(() => {
    void carouselModel
    untrack(() => {
      if (!userScrolling) requestScrollToSelection(true)
    })
  })
  // 触发 3：几何变了（窗口尺寸改变滚动口高）⇒ 动画居中（`Carousel.cs:1166-1172` → `:970`）。
  // 43o：不能再 `void carousel`——`carouselGeometry` 的尾部留白取决于最后一项的高（`lastKind`），展开 / 收起会换新对象，那不是几何变了。
  // 依赖度量与滚动口高这两个真正的输入。
  $effect(() => {
    void layout
    void scrollportHeight
    untrack(() => requestScrollToSelection(false))
  })

  // 触发 4：鼠标进入左列区域 ⇒ 动画居中（`SongSelect.cs:226-230` `LeftSideInteractionContainer`，区域 = 左列去掉右侧 40 单位；
  // `LeftSideInteractionContainer.cs:41-56` 只在「从外面进来」那一刻触发一次）。官方区域随左列斜切，这里取矩形，纵向取右列（= 左列）的上下沿。
  const LEFT_SIDE_RESET_INSET_UNITS = 40
  const leftResetRightPx = $derived(columnsFromMetrics(layout, viewportW).left - LEFT_SIDE_RESET_INSET_UNITS * layout.u)
  let pointerInLeftArea = false
  /** 左列矩形：居中重置（上面这条）、滚轮、右键绝对滚动三处共用这一个谓词（43m-b，`songSelectScrollInput.ts` 的 `inLeftSideArea`）。
   *  没有列表时（空库 / 加载中）没有右列可取上下沿，恒为假。 */
  function pointerInLeftSide(x: number, y: number): boolean {
    const column = listEl?.parentElement
    if (!column) return false
    const r = column.getBoundingClientRect()
    return inLeftSideArea(x, y, { rightPx: leftResetRightPx, top: r.top, bottom: r.bottom })
  }
  /** 最近一次指针位置：`absoluteScrollSongList` 键在这里开始（官方读 `Mouse.Position`，`Carousel.ScrollContainer.cs:225-229`）。 */
  let lastPointer: { x: number; y: number } | null = null
  function handleCarouselPointerMove(e: PointerEvent): void {
    lastPointer = { x: e.clientX, y: e.clientY }
    // 43m-b：绝对滚动进行中，移动持续滚（官方 `OnMouseMove`，`Carousel.ScrollContainer.cs:214-223`）。
    if (absoluteScrollSession.active) {
      // 右键开始的会话，移动事件里右键已不在按下状态 ⇒ 松开事件丢了（在窗口外松开等）：当作结束，不记「欠一次 contextmenu」（没有配对的会来）。
      if (absoluteScrollSource === 'mouse' && (e.buttons & 2) === 0) endAbsoluteScroll('blur')
      else applyAbsoluteScroll(e.clientY)
    }
    const column = listEl?.parentElement
    if (!column) return
    const inside = pointerInLeftSide(e.clientX, e.clientY)
    if (inside && !pointerInLeftArea) requestScrollToSelection(false)
    pointerInLeftArea = inside
  }

  // ---- 43m-b：滚轮与右键绝对滚动 -----------------------------------------------------------------------------
  //
  // 官方轮播的滚动容器在整个屏幕接收位置输入（`Carousel.ScrollContainer.cs:51`），被前面的东西挡住的除外；规则表、官方出处与本仓偏离都在 `songSelectScrollInput.ts` 的文件头，这里只把 DOM 的事实交给它的纯函数。
  //   · 滚轮：`<main>` 上挂 `{ passive: false }` 的 `wheel` 监听（`handleSongSelectWheel`）。列表盒内的纯滚轮是浏览器原生滚（不管）；中列、右列的空隙里的纯滚轮转发到列表；
  //     左列、筛选栏、页脚不转发；Alt+滚轮 `preventDefault` 但不 `stopPropagation`（留给音量，38f 的处理器照样收得到）。
  //   · 右键：按下在空白处就开始绝对滚动，按住期间移动持续滚，松开 / 窗口失焦结束；松开后欠一次 `contextmenu` 要吞（一次性标记在 `createAbsoluteScrollSession`，写法沿用 `Toolbar.svelte` 与 `NotificationTray.svelte`）。
  //   · `absoluteScrollSongList` 键（改键表 `keybinds.ts:346`，缺省未绑）：按下在最近一次指针位置开始，松开结束。按下与遍历键同一条入口（`matchSongSelectAction` → `gateSongSelectKey` → `routeOf` 的 `absoluteScroll` 路由 → `startAbsoluteScrollFromKey`），守卫只此一份；松开在 `handleSongSelectKeyup`。
  //   · 绝对滚动把 `userScrolling` 置真（官方 `UserTrackingScrollContainer.cs:50-54`）：之后筛选完成不再立即居中（`Carousel.cs:417-418`）。动画沿用 `animateListScrollTo`，衰减率 0.02 / ms（居中跳转是 0.01）。

  const absoluteScrollSession = createAbsoluteScrollSession()
  /** 当前会话是谁开始的：右键开始的会话要看移动事件里右键还在不在（松开事件丢了就结束）；键开始的不看。 */
  let absoluteScrollSource: 'mouse' | 'key' = 'mouse'
  /** 键开始的会话：按住的槽位里的键；松开其中任何一个都算松开（官方 `OnReleased`，绑定的组合不再成立）。 */
  let absoluteScrollKeys: readonly PhysicalKey[] | null = null

  /** DOM 才有的原生交互控件：右键在它们上面要给原生菜单（粘贴、复制链接），不劫持。 */
  const INTERACTIVE_SELECTOR = 'button, input, select, textarea, a[href], summary, label, [role="button"], [role="slider"], [contenteditable="true"]'

  function gestureGateOf(defaultPrevented: boolean): GestureGate {
    return { defaultPrevented, overlayOpen: overlayOpen(), starting }
  }

  /** 指针落在哪个区（语义见 `PointerRegion`）。`.ss-body` 之外（页脚等）= `outside`；左列 = 共用的矩形谓词（只看位置：官方左列容器区域去掉右侧 40 单位，那一条之外是轮播的，
   *  DOM 上仍在左列里的部分照「别的区」算——里面有自己能滚的东西由 `hasScrollableAncestor` 挡）；筛选栏区 = `.ss-controls`；列表盒内 = `list`。
   *  左列排在筛选栏之前：官方左列容器 `Depth = float.MinValue`，在最前面（`SongSelect.cs:216`）。 */
  function pointerRegionOf(target: Element | null, x: number, y: number): PointerRegion {
    if (!target || !target.closest('.ss-body')) return 'outside'
    if (pointerInLeftSide(x, y)) return 'left'
    if (target.closest('.ss-controls')) return 'controls'
    if (listEl?.contains(target)) return 'list'
    return 'open'
  }

  /** 目标到 `.ss-body` 之间有没有自己能滚的元素（官方「子滚动容器先收」；框架 `ScrollContainer.OnScroll` 到了边界也返回真，所以不看是否已在边界）。 */
  function hasScrollableAncestor(target: Element): boolean {
    const boundary = target.closest('.ss-body')
    for (let el: Element | null = target; el && el !== boundary; el = el.parentElement) {
      if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight) continue
      const overflowY = getComputedStyle(el).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') return true
    }
    return false
  }

  function handleSongSelectWheel(e: WheelEvent): void {
    const list = listEl
    if (!list) return
    const target = e.target instanceof Element ? e.target : null
    const region = pointerRegionOf(target, e.clientX, e.clientY)
    const route = routeWheel({
      deltaY: e.deltaY,
      deltaMode: e.deltaMode,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      region,
      hasScrollableAncestor: region === 'open' && target !== null && hasScrollableAncestor(target),
      pageHeightPx: list.clientHeight,
      gate: gestureGateOf(e.defaultPrevented),
    })
    if (route.kind === 'ignore') return
    e.preventDefault()
    // 一步到位（浏览器原生滚轮是平滑滚动，已登记的偏离）；滚动事件里 `handleScroll` 会把它记成 `userScrolling`、停掉进行中的居中动画。
    if (route.kind === 'forward') {
      // 261：还有一次立即居中没写进 DOM 时，从它的目标起转发，并让它作废（滚轮是更新的一次）。
      const from = listScrollTopNow(list)
      cancelDeferredScrollWrite()
      // 284：居中动画还没取起点时，滚轮这一下就是「用户在滚」：把基线对到滚动之前的 DOM 位置，`handleScroll` 才会照常判成用户滚动并停掉居中。
      if (scrollAnimStartPending) {
        scrollAnimStartPending = false
        lastWrittenScrollTop = list.scrollTop
      }
      list.scrollTop = from + route.deltaPx
    }
  }
  $effect(() => {
    const el = rootEl
    if (!el) return
    el.addEventListener('wheel', handleSongSelectWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleSongSelectWheel)
  })

  /** 把指针 y（视口坐标）换成官方滚动容器的本地坐标，算目标、置 `userScrolling`、动画滚过去。
   *  136：官方的滚动容器就是轮播盒（`Carousel.cs:316-319`，出血只扩可视区、不扩它的 `DrawHeight`），所以「视口」= 占位盒的高、指针 y 从占位盒顶量；
   *  可滚范围不变（列表的 `scrollHeight − clientHeight`，与官方逐值相等，见 `carouselGeometry`），官方内容高 = 轮播盒高 + 可滚范围。 */
  function applyAbsoluteScroll(clientY: number): void {
    const list = listEl
    const box = listBoxEl
    if (!list || !box || visible.length === 0) return
    const boxRect = box.getBoundingClientRect()
    const extent = Math.max(0, carousel.head + panelLayout.total + carousel.tail - scrollportHeight)
    const target = absoluteScrollTarget({ viewportPx: boxRect.height, contentPx: boxRect.height + extent, unitPx: layout.u }, clientY - boxRect.top)
    if (target === null) return
    userScrolling = true
    animateListScrollTo(target, ABSOLUTE_SCROLL_DECAY_PER_MS)
  }

  function beginAbsoluteScroll(source: 'mouse' | 'key', clientY: number): void {
    absoluteScrollSession.begin()
    absoluteScrollSource = source
    applyAbsoluteScroll(clientY)
  }

  function endAbsoluteScroll(cause: AbsoluteScrollEnd): void {
    absoluteScrollSession.end(cause)
    absoluteScrollKeys = null
  }

  /** 右键按下（窗口捕获，先于面板里子元素的 `stopPropagation`）：先清上一次手势没等到配对 `contextmenu` 的标记，再判断开始条件。 */
  function handleAbsoluteScrollPointerDown(e: PointerEvent): void {
    lastPointer = { x: e.clientX, y: e.clientY }
    absoluteScrollSession.pointerDown()
    if (!listEl) return
    const target = e.target instanceof Element ? e.target : null
    const start = canStartAbsoluteScroll({
      button: e.button,
      region: pointerRegionOf(target, e.clientX, e.clientY),
      onPanel: target?.closest('[data-panel-kind]') != null,
      onInteractive: target?.closest(INTERACTIVE_SELECTOR) != null,
      inContextMenuHost: target?.closest('[data-has-context-menu]') != null,
      gate: gestureGateOf(e.defaultPrevented),
    })
    if (start) beginAbsoluteScroll('mouse', e.clientY)
  }

  /** 右键松开（官方 `OnMouseUp`，`Carousel.ScrollContainer.cs:207-212`）：结束，并记下欠一次 `contextmenu`。 */
  function handleAbsoluteScrollPointerUp(e: PointerEvent): void {
    if (e.button === 2) endAbsoluteScroll('right-release')
  }

  function handleAbsoluteScrollPointerCancel(): void {
    endAbsoluteScroll('blur')
  }

  // ---- 43q：按住揭示（官方 `SongSelect.cs:944-1023`）-----------------------------------------------------------------
  //
  // 在屏幕本身（不是面板、控件、页脚；左列的空白处自 #10 A22 起也算）上按下左键、不是触屏、轮播不在绝对滚动：200 ms 后若没在拖动，主内容放大到 1.2 并淡出（600 / 200 ms OutQuint）、页脚收起、
  // 模糊归 0（模糊开着时）；松手恢复（500 ms OutQuint）。状态机与时长常量在 `songSelectBackground.ts`（`createRevealMachine` 不起计时器，200 ms 由这里等）。
  // 偏离：官方 `ResizeWidthTo(1.2)` 同时改布局宽——这里只做 `transform: scale(1.2)`，不动布局宽（改宽会让轮播整列重排，且内容 200 ms 内就淡没了）。
  // 官方揭示期间光标由系统接管（`IProvideCursor`），网页里不需要对应。
  /** 拖动判据：`MouseButtonEventManager.ClickDragDistance = 10`（framework `MouseButtonEventManager.cs:58`）。 */
  const REVEAL_DRAG_PX = 10
  const revealMachine = createRevealMachine()
  let revealState = $state<RevealState>('idle')
  let revealFooterHidden = $state(false)
  let revealContent = $state({ transform: 'none', scaleMs: 0, opacity: 1, opacityMs: 0 })
  let revealTimer = 0
  let revealDownAt: { x: number; y: number } | null = null
  let revealDragged = false
  let offBlurHook: (() => void) | null = null

  function applyRevealEffects(effects: readonly RevealEffect[]): void {
    for (const fx of effects) {
      if (fx.kind === 'content') revealContent = { ...revealContent, transform: fx.scale === 1 ? 'none' : `scale(${fx.scale})`, scaleMs: fx.durationMs }
      else if (fx.kind === 'contentOpacity') revealContent = { ...revealContent, opacity: fx.opacity, opacityMs: fx.durationMs }
      else if (fx.kind === 'footer') revealFooterHidden = !fx.visible
      else revealActive = fx.revealActive
    }
    revealState = revealMachine.state
  }

  function handleRevealPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return
    const target = e.target instanceof Element ? e.target : null
    const region = pointerRegionOf(target, e.clientX, e.clientY)
    // #10 A22（官方 e30e332，ppy/osu PR 38105）：左列的空白处也能触发揭示。原先整个左列都吃掉按下（`LeftSideInteractionContainer.OnMouseDown => true`，
    // 官方这次删了它），现在只剩两处挡：详情区的页头（页签、范围下拉等，`BeatmapDetailsArea.Header.cs:145` 的 `OnMouseDown => true`）与排行榜的成绩列表
    // （`BeatmapLeaderboardWedge.cs:96-115`：从列表左上到最后一条成绩的右下，没有成绩时放行）。成绩行是 `[data-has-context-menu]` 的槽，已在下面的排除里；
    // 页头靠 `.ss-details-header`。左列里别的东西（标题楔形、难度楔形的空白）官方不挡，这里也不挡；里面的链接、按钮由 `INTERACTIVE_SELECTOR` 排除。
    const eligible =
      (region === 'open' || region === 'list' || region === 'left') &&
      target?.closest(`${INTERACTIVE_SELECTOR}, [data-panel-kind], [data-has-context-menu], .ss-details-header`) == null &&
      gestureGateOpen(gestureGateOf(e.defaultPrevented))
    revealMachine.down({ eligible, isTouch: e.pointerType === 'touch', absoluteScrolling: absoluteScrollSession.active })
    revealState = revealMachine.state
    if (revealMachine.state !== 'pending') return
    revealDownAt = { x: e.clientX, y: e.clientY }
    revealDragged = false
    window.clearTimeout(revealTimer)
    revealTimer = window.setTimeout(() => {
      revealTimer = 0
      applyRevealEffects(revealMachine.fire({ dragging: revealDragged }))
    }, REVEAL_DELAY_MS)
  }

  function handleRevealPointerMove(e: PointerEvent): void {
    if (revealDownAt === null || revealDragged) return
    if (Math.hypot(e.clientX - revealDownAt.x, e.clientY - revealDownAt.y) > REVEAL_DRAG_PX) revealDragged = true
  }

  /** 松手、取消、窗口失焦、卸载：都当松手（官方卸载时也 `restoreBackground()`，`SongSelect.cs:755`）。 */
  function endReveal(): void {
    window.clearTimeout(revealTimer)
    revealTimer = 0
    revealDownAt = null
    applyRevealEffects(revealMachine.up())
  }

  /** `contextmenu`（窗口捕获）：进行中、或松开后欠的那一次，吞掉原生菜单。 */
  function handleAbsoluteScrollContextMenu(e: MouseEvent): void {
    if (absoluteScrollSession.contextMenu()) e.preventDefault()
  }

  /** `absoluteScrollSongList` 键按下（`dispatchSongSelectAction` 的 `absoluteScroll` 路由）：守卫已由 `gateSongSelectKey` 统一做过（IME、Meta、作用域、浮层、`starting`、焦点控件自己处理的键、自动重复），这里只开始。
   *  槽位按改键表（精确修饰键、文字键槽位已丢弃，同 `slotMatches`）取出，松开其中任何一个键都算松开。没有任何指针位置记录时（页面加载后还没动过鼠标）、会话已在进行时不开始。 */
  function startAbsoluteScrollFromKey(trigger: KeyTrigger | null): void {
    if (!trigger || !listEl || absoluteScrollSession.active || !lastPointer) return
    const slot = resolveGlobalBindings('songSelect', getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
      .get('absoluteScrollSongList')
      ?.find((candidate) => slotMatches(candidate, trigger.pressed, trigger.key))
    if (!slot) return
    absoluteScrollKeys = slot.keys
    beginAbsoluteScroll('key', lastPointer.y)
  }

  // ---- 点唱机队列（38 号修复轮，核实方证伪 #2）---------------------------------------------
  // draft `12-shell-navigation.md` §2.3：队列源列表默认是"当前谱面库的可见列表"；官方
  // `MusicController` 遍历的是**谱面集**（`getBeatmapSets`），不是每一份难度——`playableSet.
  // Value.Beatmaps.First()`。这里按同一个粒度：从 `sortedRows`（已过滤/排序好的难度行）里按
  // `set.id` 去重，每个集合只保留排序后第一次出现的那个难度作为"代表难度"提供音频/预览时间/
  // 时长；队列里每一项用集合 id 做 track id（`trackForRow()` 建立，选中具体难度时用
  // `jukebox.replaceQueueEntry()` 原地换成该难度自己的元数据，见 `selectRow()`）。
  // 43o（2b 裁定 2）：集合顺序保持现状——传 `sortedRows`（排序后的难度行），不传显示顺序，所以点唱机队列顺序不随分组模式变。
  // 队列的**成员**不是「可见列表」而是整座库（见下面 `jukeboxQueueRows`）：这里的「可见」只决定队列前缀的顺序与代表难度。
  const uniqueSetRows = $derived(jukeboxRepresentatives(sortedRows))
  /** 点唱机队列的行 = **整座库**，不只是通过筛选的那些（`uniqueSetRows` 只是它的前缀）。官方 `MusicController` 的上一首 / 下一首候选是全库可用谱面集
   *  （`getBeatmapSets()`，`MusicController.cs:459-464`），不看选歌页的搜索、筛选、模式。此前队列只推 `uniqueSetRows`：搜索筛到一首、回主菜单，队列就只剩那一首，主菜单单曲循环；
   *  新导入的集合被筛掉时，选中它也找不到队列槽位。见 `jukeboxLibraryQueue`。 */
  const jukeboxQueueRows = $derived(jukeboxLibraryQueue(uniqueSetRows, allRows, allRowsUnfiltered))

  /** 给定一行（某个集合下的某个具体难度）构建它对应的 `JukeboxTrack`——**核实方证伪第二轮 #3
   *  第三处**：这个函数在两处以不同的调用意图被复用：
   *  - 上面的 `$effect` 用它给 `uniqueSetRows`（每个集合排序后第一次出现的"代表难度"）建队列——
   *    对应官方 `MusicController` 用 `playableSet.Value.Beatmaps.First()` 取代表难度的**导航**
   *    粒度（`git show pinned-b11b274d:osu.Game/Overlays/MusicController.cs` 的
   *    `getNextRandom`/`prev`），只用于"点唱机自己换到另一首歌"时决定放哪个难度的音频。
   *  - `selectRow()` 用它给**用户真正点开的那个具体难度**建一份，通过 `jukebox.
   *    replaceQueueEntry()` 换掉队列里同一个 `id`（集合 id）位置上的代表难度——对应官方
   *    `Beatmap.Value`（全局当前选中的具体难度）与 `ensurePlayingSelected()`/`beginLooping()`
   *    读 `Beatmap.Value.Track`/`PrepareTrackForPreview` 这条路径：**用户选中的是具体难度，
   *    不是"这个集合排序后第一个"**。旧实现只有第一种用法，因此播的音频/`previewTime` 永远是
   *    代表难度的，不是被点开的那个——这里统一成一个函数，两处调用意图在函数签名上就说清楚。 */
  function trackForRow(row: SongSelectRow): JukeboxTrack {
    // 第三修复轮 gap3：`diffKey` 标出"具体是集合里哪个难度"——`syncSelectedFromJukebox` 与下面的"恢复刚打的难度" `$effect` 用它在 `sortedRows`
    // （未去重的全量列表）里精确定位，不再只按 `set.id` 找到"排序后第一次出现"的代表难度（见 `JukeboxTrack.diffKey` 头注释）。
    // 字段搬运与惰性 `load` 体与主菜单共用（`jukeboxTrack.ts`）。
    return jukeboxTrackFor(row.set.id, row.diff, loadPreviewArchive)
  }

  /** 124 / F-01：试听只解出音频与这一份难度（在后台线程上）。152：解出的文件进开局用的同一份缓存（`archiveCache`）；已经解成整份时直接给整份。 */
  function loadPreviewArchive(setId: string, wanted: readonly string[]): Promise<BeatmapArchive | null> {
    return archiveCache.entries(setId, wanted)
  }

  /** 上一次真正推给 `jukebox.setQueue()` 的集合 id 序列（用 `|` 拼成一个字符串比较）——
   *  `setQueue()` 会重新洗牌并把"这一轮走到第几步"清零（`jukebox.ts` `setQueue` 头注释），
   *  如果每次 `sortedRows` 引用变化（哪怕内容没变，例如别的 `$derived` 触发重算）都无脑重推，
   *  会把"洗牌模式下一轮内不重复"这条不变量在与选歌页无关的重渲染上白白打断。 */
  let jukeboxQueueKey = ''

  /** **第四修复轮修复（核实方 refuted 第 1 条，阻塞回归）**：这个 `$effect` 只要重跑（切换排序
   *  方向 / 导入另一个 `.osz` / 搜索过滤掉别的集合都会改变 `uniqueSetRows` 的 id 序列、触发
   *  `key` 变化），此前无条件用 `uniqueSetRows` 里"排序后第一次出现"的**代表难度**给每个集合建
   *  `JukeboxTrack`——包括用户已经用 `selectRow()`/`replaceQueueEntry()` 手动换成具体难度的那个
   *  集合的槽位，也会被这里原样冲回代表难度的 `diffKey`。`setQueue()` 内部的 `#emit()` 是同步的，
   *  `syncSelectedFromJukebox` 随即看到 `selected.diff.difficultyFilename !== track.diffKey`，
   *  把 `selected` 也一并改回代表难度——高亮行、详情面板、点唱机三者全部被冲掉（核实方 probe
   *  `.tmp/verify-38fix3-me/probe6.tmp.mjs` 的 a/b/c 三种情形实测复现：InsaneDiff → NormalDiff、
   *  OD9.00 → OD0.00）。官方 `Beatmap.Value` 不会因为 carousel 重排或过滤而改变（它是独立于
   *  谱面列表的一个全局 `Bindable`）；这里对应的等价物是这个组件的 `selected` 状态，不应该被
   *  "重建队列"这个纯粹的记账动作改写。修法：给当前选中集合的那个槽位，直接用 `selected`
   *  自己（而不是 `rows` 里那个排序出来的代表难度行）建 `JukeboxTrack`——其余没被选中的集合仍然
   *  用代表难度（点唱机 `next()`/`prev()`/随机换到那些集合时，放的就该是代表难度，与之前一致）。
   *  这样 `setQueue()` 建出来的队列本身就带着正确的 `diffKey`，`syncSelectedFromJukebox` 的
   *  一致性检查天然通过，不需要额外特判"这次重建跳过当前选中项"。
   *
   *  **43m-c：槽位读全局选中，不读轮播选中**（官方点唱机跟 `Beatmap.Value`，`MusicController.cs:97-101`）。点唱机此刻放的是全局那一份；
   *  防抖窗口里轮播已经换了、全局还没换，这时重建队列若仍读轮播，槽位会装上轮播的难度键，与点唱机当前曲目不一致，回声处理函数会把它误当成「用户换了曲」而收养（设计报告 §3.4）。 */
  $effect(() => {
    const rows = jukeboxQueueRows
    const key = rows.map((r) => r.set.id).join('|')
    if (key === jukeboxQueueKey) return
    jukeboxQueueKey = key
    const currentSelected = globalSelected
    jukebox.setQueue(
      rows.map((r) => trackForRow(currentSelected && r.set.id === currentSelected.set.id ? currentSelected : r)),
    )
  })

  /** 点唱机换曲（`next()`/`prev()`/随机/浮层点队列项）时，选歌页的"选中行"跟着同步——
   *  **核实方证伪第二轮 #2**：官方全局只有一个 `Bindable<WorkingBeatmap>`，选歌页与点唱机共用
   *  同一份"当前谱面"；旧实现只有"选歌页驱动点唱机"这一个方向，反方向（点唱机换曲后选歌页的
   *  选中行不跟着变）完全没有接。这里订阅 `jukebox`，当前播放/暂停中的曲目与 `selected` 不一致时
   *  同步过去。
   *
   *  **第三修复轮修复（核实方证伪第二轮 refuted 项 #2 的副作用）**：不再只按 `track.id`（集合 id）
   *  在 `uniqueSetRows`（去重后的代表难度）里找——那会把"点唱机换到了同一个集合、但队列条目其实
   *  是某个具体难度"的情况，错误地覆盖成"这个集合排序后第一个难度"。改成用 `track.diffKey`
   *  （`trackForRow` 塞的具体难度标识）在 `sortedRows`（未去重的全量列表）里精确定位；找不到
   *  精确匹配就什么都不做（不退回代表难度——这正是核实方 probe P1 抓到的那条"退出游玩后误选
   *  NormalDiff"的成因）。点唱机自己"换到另一首歌"（`next()`/`prev()`/随机）时，`diffKey` 本来
   *  就是那个新集合的代表难度自己的（`uniqueSetRows.map(trackForRow)` 建的队列），能精确匹配到；
   *  只有"同一个集合内、用户手动选过别的具体难度"这种场景才会出现 `diffKey` 与"代表难度"不同，
   *  而这正是需要精确匹配、不能含糊退回代表难度的场景。
   *
   *  **43m-c（票面裁定第 2、11 条）**：反方向比较的对象是**全局选中**（官方的 `Beatmap.Value`），不是轮播选中。三种结果由纯函数 `decideJukeboxEcho` 判：
   *   · 驱动中（`syncJukeboxToRow` 自己让点唱机同步 emit 的回声）⇒ 忽略；
   *   · 点唱机曲目 = 全局（异步回声：`play()` 兑现、加载失败）⇒ 空操作；
   *   · 还有待决 ⇒ 先 `flushPending()`（官方 `ensureGlobalBeatmapValid` 首行 flush，`SongSelect.cs:593`），flush 之后再判一次；
   *   · 其余才是用户真的在点唱机上换了曲（浮层上一首 / 下一首 / 点队列项）⇒ 收养进全局与轮播，**不再驱动点唱机**（否则回环）。 */
  function syncSelectedFromJukebox(snapshot: { queue: readonly JukeboxTrack[]; currentIndex: number }): void {
    const decide = (track: JukeboxTrack | null) =>
      decideJukeboxEcho({
        driving: drivingJukebox,
        currentKey: track ? trackKeyOf(track) : null,
        globalKey: globalSelected === null ? null : rowStarKey(globalSelected),
        hasPending: selectionLoop.pending !== null,
      })
    let track = snapshot.currentIndex >= 0 ? (snapshot.queue[snapshot.currentIndex] ?? null) : null
    let decision = decide(track)
    if (decision === 'flush') {
      // 待决的赢（官方 `ensureGlobalBeatmapValid` 首行 flush，`SongSelect.cs:593`）：flush 把点唱机驱动到待决项；flush 之后点唱机的当前曲目已经变了，取新的再判一次，仍不同才收养。
      flushPending()
      track = jukebox.currentTrack
      decision = decide(track)
    }
    if (decision !== 'adopt' || track === null) return
    const key = trackKeyOf(track)
    // 队列是整座库（`jukeboxQueueRows`），点唱机换到的集合可能被当前搜索 / 筛选筛掉：官方全局选中不看筛选（`ensureGlobalBeatmapValid` 的有效性判据只看隐藏 / 删除，`SongSelect.cs:642-657`，
    // 见 49m 的注释），所以通过筛选的行里找不到时，退到未被软隐藏的全部行里找；只收当前模式的行（`adoptJukeboxRow` 不切模式，官方 `ensureGlobalBeatmapValid` 也不切）。
    const row = sortedRows.find((r) => rowStarKey(r) === key) ?? allRows.find((r) => r.diff.mode === untrack(() => $globalRuleset) && rowStarKey(r) === key)
    if (row) adoptJukeboxRow(row)
  }

  /** **第三修复轮 gap3**：退出实况游玩回到选歌页（本组件重新挂载，`selected` 重置为 `null`）时，
   *  用 `App.svelte` 传回来的 `initialSelection`（刚打的那个难度的身份）恢复选中行——不依赖
   *  `jukebox` 的异步 `resume()` 是否/何时真的 `#emit()`（`syncSelectedFromJukebox` 那条订阅在
   *  时序上有竞态：`sortedRows` 要等 `refresh()` 的 IndexedDB 往返完成才有数据，而 `jukebox.
   *  resume()` 的 `#emit()` 时机与它无关，谁先谁后不确定）。用 `selectRow()`（不是直接赋值
   *  `selected`）确保点唱机队列里这个集合的条目也重新换成这份具体难度自己的元数据
   *  （`replaceQueueEntry`），选中行/详情面板/点唱机三者保持一致（票面 gap3 的验收点）。
   *
   *  **实测抓到的第二条竞态（构建后用真实浏览器跑通才发现，不是凭空想的）**：不能用
   *  `if (selected) return` 当"还没恢复过"的判据。上面那个建队列的 `$effect`（`uniqueSetRows`
   *  watcher）在重新挂载后第一次跑，`jukeboxQueueKey` 已经被重置成 `''`，一定会重新
   *  `jukebox.setQueue(uniqueSetRows.map(trackForRow))`——这一步把队列里这个集合的槽位换回
   *  **代表难度**自己的 `diffKey`（覆盖掉退出游玩前 `replaceQueueEntry` 留下的具体难度）,
   *  `setQueue()` 内部的 `#emit()` 是同步的，会**在本 effect 还没轮到执行之前**就先触发
   *  `syncSelectedFromJukebox`（此时 `selected` 还是 `null`，那条订阅的短路条件不成立），
   *  于是 `selected` 被**提前**设成了代表难度——本 effect 一看 `selected` 已经非空就直接
   *  `return`，永远没有机会纠正回刚打的那个难度。改成一个"本次挂载是否已经恢复过"的旗标，
   *  不管 `selected` 当前是什么都无条件纠正一次（且只纠正这一次，不影响之后用户自己手动选择
   *  的行为）——这样即使先被上面那条队列 `$effect` 的副作用抢先设成了错的，这里也会覆盖回来。 */
  let restoredInitialSelection = false
  /** **43s（DEBTS D168）**：挂载那一刻点唱机手里的曲目属于哪个谱面集（没有曲目 = `null`）。脚本顶层读，在任何选中 / 队列重建动作之前。
   *  官方点唱机换曲改的就是全局 `Beatmap.Value`（`MusicController.cs:513-514`），所以进选歌页时的全局选中就是点唱机当前那首；
   *  本站的 `lastSelection` 只记「刚打的具体难度」，点唱机换走之后它就不再是全局选中。 */
  const jukeboxSetIdAtMount: string | null = jukebox.currentTrack?.id ?? null
  /** **#199**：挂载那一刻点唱机手里的曲目若是「已经不在库里的」（漫游里放着、库里没有的那首：`exitRadio` 把它挂成队列末尾的缺失项），它的 id；否则 `null`。
   *  选歌页选不中它（它不在库里），挂载时的兜底（`runEmptySelectionFallback`）只能挑别的行；那一步只选中、不换曲（`carriedTrackStillPlaying`），玩家自己选了谱面才切。 */
  const carriedTrackIdAtMount: string | null = jukebox.currentTrackMissing ? (jukebox.currentTrack?.id ?? null) : null
  /** 挂载时带进来的那首还是点唱机的当前曲目（没被玩家选的谱面换走、没放完被库里的下一首接上）、且仍不在库里。 */
  function carriedTrackStillPlaying(): boolean {
    return carriedTrackIdAtMount !== null && jukebox.currentTrack?.id === carriedTrackIdAtMount && jukebox.currentTrackMissing
  }
  $effect(() => {
    if (restoredInitialSelection) return
    const target = initialSelection
    // D168：只在点唱机当前曲目与它同一个谱面集（或点唱机没有曲目）时恢复；否则选中跟着点唱机走（`syncSelectedFromJukebox`，
    // 队列建好时 `setQueue()` 的 `#emit()` 同步触发它），其余由下面的 `runEmptySelectionFallback()` 补位。两种进入方式都适用。
    if (!target || (jukeboxSetIdAtMount !== null && jukeboxSetIdAtMount !== target.setId)) {
      restoredInitialSelection = true
      // 35c ③⑤：没有「刚打的那个难度」可恢复 ⇒ 官方 `HandleFilterCompleted` 那两步
      //（单结果自动选 / 无选中随机）在这里接手，否则整个挂载都不会有选中项。
      runEmptySelectionFallback()
      return
    }
    // 49m：只等库读完，不等目标「可见」。官方 `ensureGlobalBeatmapValid`（`SongSelect.cs:588-640`）的有效性判据（`:642-657`）只看隐藏 / 删除，**不看筛选**：
    // 目标被当前筛选筛掉时仍是有效选中，不随机换。此前在已筛选的 `sortedRows` 里找、找不到就 `return` 且不标记完成：补位（`:2094` 的 effect）与导入完成通知选中（`presentRequestedSet`）
    // 都以 `restoredInitialSelection` 为前提而一直不跑，筛选一放开才迟到地 `selectRow`、覆盖玩家期间的手动选中。
    // `loading` 在 `refresh()` 里最后一步才落下（`sets` 与隐藏 / 已游玩记录都已就绪），之前 `allRows` 是半成品，不据此判断「目标不在库里」。
    if (loading) return
    // 在库里 = 在未筛选、未隐藏的全库行里（官方的有效判据：未隐藏、集合未删）。
    const row = allRows.find((r) => r.set.id === target.setId && r.diff.difficultyFilename === target.difficultyFilename)
    restoredInitialSelection = true
    if (row) {
      // 43m-c：立即落定。游玩回来时全局选中本来就是它（官方 `OnResuming` 里 `ensureGlobalBeatmapValid()` 先 flush，`SongSelect.cs:671-689`），没有东西可等。
      selectRow(row, 'now')
      // 49m：被筛掉的选中项照官方记下它所在集合的展开位，筛选放开时它的集合已是展开的、该难度面板高亮（`BeatmapCarousel.cs:344-349,407-411,502`；`Carousel.cs:414-418` 筛选完成后重新定位）。
      untrack(() => {
        expansionStored = rememberAbsentSelection(carouselModel, expansionStored, selection)
      })
    }
    // 「刚打的那个难度」已经被删掉时 `selectRow` 不会执行，官方那两步补位（③⑤）；被筛掉而筛选结果只剩一个集合时，同一个函数里的 ⑤ 把那个集合选中（`BeatmapCarousel.cs:519-565`）。
    runEmptySelectionFallback()
  })

  // ---- 选中态：轮播选中（立即变）与全局选中（防抖后才变） ----------------------------------------------------------
  //
  // 43m-c（票面「43m-c 设计裁定」，官方 `SongSelect.cs:63-69,427-467,577-586`）：官方有两个选中——轮播的 `CurrentSelection`（点击、键盘遍历立即变）与全局的 `Beatmap.Value`（`SELECTION_DEBOUNCE` = 150 ms 之后才变，
  // 有键按住时 300 ms；标题楔形、详情、难度条、排行榜、Mods、Options、点唱机都订阅它）。本仓照同样的分法：
  //   · `carouselSelected` = 轮播选中：高亮行、展开状态、键盘光标、居中滚动、随机历史与取样、`start(row)` 的入参；
  //   · `globalSelected`   = 全局选中：其余一切。`$state.raw`——行对象不能被深代理，身份比较靠 `rowIdentityKey`（同 `selection` 的做法）。
  // 防抖本体（计时、×2、单帧截断、「已等于」不提交）在纯模块 `songSelectGlobalSelection.ts`，驱动是下面的 `selectionLoop`。
  // 本文件更早的注释里写的 `selected`，是 43m-c 之前那个统一的选中；今天它对应上面两个里的哪一个，看那一处读取点的官方出处（读取点归类表在 43m-c-2 交付报告里）。
  let carouselSelected = $state<SongSelectRow | null>(null)
  let globalSelected = $state.raw<SongSelectRow | null>(null)
  /** 43o（2b 裁定 1）：写 `carouselSelected` 的**唯一入口**。同时推进 `selection`（难度键 + 序号）：序号只在难度键变了时加一（`advanceSelection`），
   *  所以重选同一个难度、导入替换后的同名难度都不会重新展开（官方 `CheckModelEquality`，`Carousel.cs:115-125`）。直接 `carouselSelected = …` 会让展开状态看不到这次选中。 */
  function setSelected(row: SongSelectRow | null): void {
    carouselSelected = row
    // `untrack`：从 `$effect` 里调用时不把 `selection` 记成那个 effect 的依赖。
    selection = advanceSelection(untrack(() => selection), row ? diffKeyOf(row) : null)
  }

  // A cancelled request cannot overwrite a later selection or a replacement with the same set id.
  // 两个键都用同一个身份函数 `rowIdentityKey`（一处写全，防抖的「已等于」判断也用它）。
  /** 轮播选中的身份：居中滚动的触发 1 读它。 */
  const selectionKey = $derived(carouselSelected ? rowIdentityKey(carouselSelected) : '')
  /** 全局选中的身份：详情读取、Options 的「变了就关」、页签条测量读它。 */
  const globalKey = $derived(globalSelected ? rowIdentityKey(globalSelected) : '')
  let selectedDetails = $state<SongSelectDetailsSnapshot | null>(null)
  let detailsLoadError = $state(false)
  let tagsExpanded = $state(false)

  // ---- 43m-c：全局选中的写入口 -------------------------------------------------------------------------------------
  // 写入点的模式（官方出处在各调用点的注释里）：
  //   · 防抖：`selectRow(row, 'debounce')`——点击、Enter、←→ 的 `activate`，页脚 Random / F2 / Shift+F2。轮播立即变，全局入队。全局为空时（第一次选中）没有东西可等，立即落定（票面裁定第 4 条 a）。
  //   · 立即：`selectRow(row, 'now')` / `forceGlobal(row)`——随机回落 ③、恢复 `initialSelection`、`start()` 末尾、删除 / 隐藏 / 导入替换引起的强制重选（裁定第 4 条 b，入口先 `flushPending()`）。
  //   · 收养：点唱机上用户换了曲，`adoptJukeboxRow`，直接写两个选中，不驱动点唱机。
  // 三个探针挂在 `<main>` 上：`data-global-pending`、`data-global-diff-key`、`data-global-commits`（只在全局选中真的换了身份时加一；「已等于」的到点不加）。
  let globalPending = $state(false)
  let globalCommits = $state(0)
  /** 不是 `$state`：`globalCommits += 1` 在 `$effect` 里会同时读写同一个状态而回环。 */
  let globalCommitCount = 0
  /** `syncJukeboxToRow` 正在驱动点唱机：它同步 emit 的快照是我们自己命令产生的回声，`syncSelectedFromJukebox` 一律忽略。 */
  let drivingJukebox = false
  /** 点唱机队列里一个槽位的键，与 `rowStarKey` 同一个格式（集合 id + 难度文件名）。 */
  const trackKeyOf = (track: JukeboxTrack): string => `${track.id}|${track.diffKey}`

  /** 帧源：测试可在页面上挂 `globalThis.__ow43mcFrameSource`（`request` / `cancel` / `now`），**每次启动循环时**读一遍（与 `__ow35cRandom`、`__ow43iCalculateStarRating` 同一口径），
   *  这样用例能手动推帧、把防抖的边界钉死；不挂时走真实 rAF，`now()` 是 `performance.now()`——rAF 回调收到的 `time` 与它是同一个时间基（模块头注释的约定）。
   *  每一帧回调之后同步一次探针：「已等于」到点时待决被清掉却不触发提交，只有这里看得到。 */
  function wrapFrameSource(base: FrameSource): FrameSource {
    return {
      request: (cb) =>
        base.request((time) => {
          try {
            cb(time)
          } finally {
            syncGlobalProbe()
          }
        }),
      cancel: (handle) => base.cancel(handle),
      now: () => base.now(),
    }
  }
  /** 273：真实 rAF 的帧源，全程同一个对象。它既是防抖在不注入时用的帧源，也是帧率计的常驻帧源（官方 `FramedClock` 每帧都更新，`FramedClock.cs:73-84`）：
   *  选歌页在前台期间每一帧都进帧率计，防抖一开始就取用已经跑了若干窗口的帧率。注入帧源时防抖走注入的那个（`selectionFrameSource` 返回新对象，不等于它），
   *  常驻帧照跑真实 rAF，不进注入源的请求计数。 */
  const realFrameSource: FrameSource = wrapFrameSource({
    request: (cb) => requestAnimationFrame(cb),
    cancel: (handle) => cancelAnimationFrame(handle),
    now: () => performance.now(),
  })
  function selectionFrameSource(): FrameSource {
    const injected = __OW_TEST_HOOKS__ ? (globalThis as { __ow43mcFrameSource?: FrameSource }).__ow43mcFrameSource : undefined
    return injected ? wrapFrameSource(injected) : realFrameSource
  }

  /** 提交（有效提交才会走到这里）：全局选中换成这一行，点唱机跟着换（官方 `MusicController` 订阅 `Beatmap`，`MusicController.cs:97-101`）。 */
  function commitGlobal(row: SongSelectRow): void {
    globalSelected = row
    globalCommits = ++globalCommitCount
    syncJukeboxToRow(row)
  }

  const selectionLoop = createGlobalSelectionLoop<SongSelectRow>({
    source: selectionFrameSource,
    ambient: realFrameSource,
    // 官方 `inputManager.CurrentState.Keyboard.Keys.HasAnyButtonPressed`（`SongSelect.cs:441`）：任何键按住，含修饰键。
    keyHeld: () => keysDown.any,
    // `untrack`：`selectRow` 在 `$effect` 里被调用时，不把 `globalSelected` 记成那个 effect 的依赖。
    current: () => untrack(() => globalSelected),
    equals: (a, b) => rowIdentityKey(a) === rowIdentityKey(b),
    commit: commitGlobal,
  })
  /** 43m-c：专用的「有键按住」跟踪（不改 43m-a 的 `heldKeys`：后者刻意不记修饰键、认不出 End / PageUp / PageDown，见设计报告 §3.3）。窗口捕获监听在 `arriveAtScreen` 里最先注册。 */
  const keysDown = createKeysDown()

  function syncGlobalProbe(): void {
    globalPending = selectionLoop.pending !== null
  }

  /** 官方 `ensureGlobalBeatmapValid` 首行的 `performDebounceSelection()`（`SongSelect.cs:593`）：待决项立即落定，让全局追上轮播。凡是读或改全局的入口先调它。 */
  function flushPending(): void {
    selectionLoop.flush()
    syncGlobalProbe()
  }

  /** 强设全局（官方 `SelectAndRun` 先取消待决再强设，`SongSelect.cs:554-559`）。已经是这一身份时不算提交：换成最新的行对象、点唱机幂等对齐。 */
  function forceGlobal(row: SongSelectRow): void {
    const changed = selectionLoop.commitNow(row)
    if (!changed) {
      globalSelected = row
      syncJukeboxToRow(row)
    }
    syncGlobalProbe()
  }

  /** 清空选中（删除 / 隐藏 / 导入替换之后没有可选的行）：待决丢掉，轮播与全局一起清；点唱机不动（官方也不因此停曲）。 */
  function clearSelection(): void {
    selectionLoop.cancel()
    setSelected(null)
    globalSelected = null
    // 挂起期间排着的轮播选中也一并作废：它指向的是刚被清掉的选中之前的那一行，恢复时不能再把它落定回来。
    heldPending = null
    syncGlobalProbe()
  }

  /** 点唱机上用户换了曲：官方 `carousel.CurrentBeatmap = global`（`SongSelect.cs:606`），直接设、不经 `RequestSelection`，所以不排队；两个选中一起跟过去，**不再驱动点唱机**。 */
  function adoptJukeboxRow(row: SongSelectRow): void {
    // 301：点唱机上的行来自 `sortedRows`，那是当前模式的行，所以这里不需要切模式（官方 `ensureGlobalBeatmapValid` 也不切模式）。
    selectionLoop.cancel()
    setSelected(row)
    globalSelected = row
    globalCommits = ++globalCommitCount
    syncGlobalProbe()
  }

  // ---- 43i（DEBTS D72）：跟随当前 mods 的星级 ------------------------------------------------------
  //
  // 楔形与可见行共用**同一个**跟随器（官方 `BeatmapDifficultyCache` 是唯一的缓存/取消点，
  // `BeatmapTitleWedge.DifficultyDisplay.cs:254` 与 `PanelBeatmap.cs:245` 都向它要 bindable）。
  // 250：谱面不进主线程——跟随器交出去的是归档里的难度引用，`RawBeatmapLoader` 读归档字节交给星级 Worker，Worker 解析、留着解析结果、计算，
  // 只回星级（官方 `BeatmapDifficultyCache.cs:187-200`，取谱面与计算都在后台线程）。见它的文件头。
  const rawBeatmapLoader = new RawBeatmapLoader({ store: library.raw })
  const calculateArchiveStarRating = (ref: ArchiveDifficultyRef, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): Promise<number> =>
    rawBeatmapLoader.starRating(ref, mode, mods, settings)

  /** 每行 / 楔形当前的星级——键是「集合 id + 难度文件名」。值先落近似值（导入时算出的无 mod 星级），
   *  算出跟随值后由 `onChange` 覆盖。整个对象替换以触发 Svelte 5 的响应性（内建 Map/Set 不会被深代理）。 */
  let starValues = $state<Record<string, number>>({})

  /** requester id → 行键，`onChange` 靠它把值写回正确的行。 */
  const starRequesterRowKeys = new Map<string, string>()
  /** 行键 → 订阅。行滚出可见范围时按它取消（官方 `PanelBeatmap.cs:267-272`）。 */
  const starSubscriptions = new Map<string, { readonly id: string; readonly unsubscribe: () => void }>()
  /** 行键 → 订阅时的无 mod 星级（`liveStarRating` 的兜底）：第一次变化的补间起点用它。 */
  const starInitialByKey = new Map<string, number | null>()
  /** 票 340 第 3 项：星级胶囊滚动。补间表按胶囊记（详情楔形 `'wedge'`、每个难度行的行键）；`rollClock` 是滚动中每帧刷新的时钟，模板读它，所以滚动中的胶囊逐帧重算。 */
  const starRolls = new StarRollTable()
  let rollClock = $state(0)
  let rollFrame = 0
  /** 每帧读实时钟，不用 rAF 传进来的帧时间戳：长帧里 rAF 给的是帧开始的时刻，回调真正跑时已经晚了，显示落后约 45 ms（常规一帧约 18 ms），多出一帧；下一帧就追上。 */
  function stepStarRolls(): void {
    const now = performance.now()
    rollClock = now
    rollFrame = starRolls.hasActive(now) ? requestAnimationFrame(stepStarRolls) : 0
  }
  function startStarRoll(key: string, previous: number | null, next: number | null): void {
    const now = performance.now()
    starRolls.roll(key, previous, next, now)
    // 时钟从起算那一刻接上：模板下一次更新就按它算插值。不然要等下一帧的 rAF 才刷新，停在旧时钟时头几帧卡在起点。
    if (starRolls.hasActive(now)) rollClock = now
    if (rollFrame === 0 && starRolls.hasActive(now)) rollFrame = requestAnimationFrame(stepStarRolls)
  }
  /** 胶囊此刻显示的星级：滚动中是插值，否则就是目标（未知时 null）。 */
  function rolledStar(key: string, target: number | null): number | null {
    return target === null ? null : starRolls.valueAt(key, rollClock, target)
  }
  /** 340 票面 5：按难度分组时组标题的配色照官方 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:150-159`（取值见 `groupStarPalette`）。
   *  分组键是组的星数（`songSelectFilter.ts` 的 `difficultyGroup`，`(int)stars`）；其他分组方式返回 null，标题保持原样。 */
  function groupStarColours(groupKey: string): GroupStarPalette | GroupRankPalette | null {
    if (appliedGroupMode === 'rankAchieved') {
      // #13：按获得评级时组标题是官方的 `PanelGroupRankDisplay`（`:142-192`）：评级色边框 / 发光；「Unplayed」组是普通组标题。
      const rank = rankFromGroupKey(groupKey)
      return rank === null ? null : groupRankPalette(rank)
    }
    if (appliedGroupMode !== 'difficulty') return null
    const starNumber = Number.parseInt(groupKey, 10)
    if (!Number.isFinite(starNumber)) return null
    return groupStarPalette(starNumber)
  }

  // 16b S4：计算入口与结果缓存都在 `src/shell/beatmapDifficultyCache.ts`（全局一份，过渡屏共用）。
  // 43i 测试专用钩子 `__ow43iCalculateStarRating`（端到端用例需要「计算慢且乱序」才能确定性地验证"旧结果不覆盖新选中"）
  // 随计算入口一起搬过去了，口径不变：每次调用时读一遍全局，生产环境不挂它时走的完全是真实计算。
  const starFollower = new StarRatingFollower<ArchiveDifficultyRef>({
    cache: beatmapDifficultyCache,
    calculate: starCalculatorForDisplay(calculateArchiveStarRating),
    loadBeatmap: (contentHash, difficultyFilename) => {
      const set = sets.find((candidate) => candidate.contentHash === contentHash)
      const diff = set?.sets.find((candidate) => candidate.difficultyFilename === difficultyFilename)
      return Promise.resolve(set && diff ? { setId: set.id, contentHash, difficultyFilename, metadata: { version: diff.version } } : null)
    },
    onChange: (requesterId, value) => {
      const key = starRequesterRowKeys.get(requesterId)
      if (key === undefined) return
      startStarRoll(key, starValues[key] ?? starInitialByKey.get(key) ?? null, value)
      starValues = { ...starValues, [key]: value }
    },
  })

  // 43i 测试专用钩子（与 `Gameplay.svelte` 的 `__owGameplayRuleset` 同一做法，只在 `__OW_TEST_HOOKS__` 为真的构建里暴露）：端到端用例
  // 读跟随器的真实诊断计数来验证"取消的是还没开始的工作、缓存命中的不重算"，而不是靠猜 UI。
  // `__ow43iRealCalculate` 是**真实计算**的同一个入口——用例可把它包一层慢/乱序的实现挂到
  // `__ow43iCalculateStarRating` 上，用来确定性地验证"旧结果不覆盖新选中"。
  const starHooks = globalThis as { __ow43iStarFollower?: unknown; __ow43iRealCalculate?: unknown }
  if (__OW_TEST_HOOKS__) {
    starHooks.__ow43iStarFollower = starFollower
    starHooks.__ow43iRealCalculate = calculateArchiveStarRating
  }

  // D162 测试专用只读钩子（与 `__ow43iStarFollower` 同一做法）：端到端用例要证明「删除 / 替换之后
  // `RawBeatmapLoader.forget` 真的被调用过、旧内容身份的缓存条目归零」，而缓存内容本身（谱面对象）不该
  // 暴露给页面脚本。所以只挂两个计数/枚举入口，**不返回任何谱面内容**：
  //   - `cachedCount(contentHash)`：某个内容身份下当前缓存了几个难度；
  //   - `cachedContentHashes()`：缓存里出现过的内容身份（去重；是 `computeSetContentHash` 的摘要，不是内容）。
  // 构造与 `onDestroy` 成对：卸载时只删掉自己挂的那一份（别删掉后来者挂上去的）。
  const loaderHooks = globalThis as {
    __ow43oRawBeatmapCache?: { cachedCount: (contentHash: string) => number; cachedContentHashes: () => string[] }
  }
  const rawBeatmapCacheHook = {
    cachedCount: (contentHash: string) => rawBeatmapLoader.cachedCount(contentHash),
    cachedContentHashes: () => rawBeatmapLoader.cachedContentHashes(),
  }
  if (__OW_TEST_HOOKS__) {
    loaderHooks.__ow43oRawBeatmapCache = rawBeatmapCacheHook
  }

  // 301 测试专用只读钩子（同上的惯例）：端到端用例要看全局选中落在哪个模式、哪一个难度上（模式切换之后的回落，导入后的自动切换）。
  // 返回 `null` = 没有全局选中。构造与卸载成对，卸载时只删掉自己挂的那一份。
  const ruleset301Hooks = globalThis as {
    __ow301GlobalSelection?: () => { mode: string; difficultyFilename: string; setId: string } | null
  }
  const ruleset301Hook = (): { mode: string; difficultyFilename: string; setId: string } | null =>
    globalSelected === null
      ? null
      : { mode: globalSelected.diff.mode, difficultyFilename: globalSelected.diff.difficultyFilename, setId: globalSelected.set.id }
  if (__OW_TEST_HOOKS__) {
    ruleset301Hooks.__ow301GlobalSelection = ruleset301Hook
  }
  onDestroy(() => {
    if (__OW_TEST_HOOKS__ && ruleset301Hooks.__ow301GlobalSelection === ruleset301Hook) delete ruleset301Hooks.__ow301GlobalSelection
  })

  function rowStarKey(row: SongSelectRow): string {
    return `${row.set.id}|${row.diff.difficultyFilename}`
  }

  /** 当前 mods 变化时通知跟随器（官方 `BeatmapDifficultyCache.cs:76-98`：mods 一变就取消在途并
   *  对所有跟随方重新请求）。`activeMods` 原本就不排序（面板按点击顺序 push），跟随器内部按缩写
   *  排序作缓存键，两边口径一致。22i：设置值一起传，设置一变同样重新请求（官方 `ModSettingChangeTracker`，`:90-97`）。 */
  $effect(() => {
    starFollower.setMods(starModsFor($playMode, activeMods), modSettings)
  })

  /** 43m-c：楔形的星级订阅跟全局选中（官方 `BeatmapTitleWedge.DifficultyDisplay.cs:214,249-254` 订阅 `Beatmap`）；可见行各自的订阅不变。
   *  43o：只有难度面板（集内 `beatmap` 与单独 `standalone`）订阅；集合面板的色块用静态 `diff.starRating`（官方 `beatmap.StarRating`，不跟随 mods），不订阅。 */
  function fillLiveStarRows(live: Map<string, SongSelectRow>): void {
    const wedgeRow = globalSelected
    if (wedgeRow) live.set(rowStarKey(wedgeRow), wedgeRow)
    for (const item of visibleItems) {
      if (item.kind !== 'beatmap' && item.kind !== 'standalone') continue
      live.set(rowStarKey(item.row), item.row)
    }
  }

  /** 楔形跟随**选中**难度，可见行各自跟随自己那一行——两个入口都走同一份请求/取消/缓存语义。 */
  $effect(() => {
    const live = new Map<string, SongSelectRow>()
    // 129：挂起时没有要跟随的行（官方被 suspend 的屏不更新面板），所有订阅走下面「不在 live 里」的路径取消；恢复时这个 effect 重跑、重新订阅。
    if (!suspended) fillLiveStarRows(live)

    for (const [key, subscription] of starSubscriptions) {
      if (live.has(key)) continue
      subscription.unsubscribe()
      starSubscriptions.delete(key)
      starInitialByKey.delete(key)
      starRequesterRowKeys.delete(subscription.id)
    }
    for (const [key, row] of live) {
      if (starSubscriptions.has(key)) continue
      // 近似值：导入时存下的无 mod 星级（官方 `BeatmapDifficultyCache.cs:134-138`）。
      const subscription = starFollower.subscribe({
        contentHash: row.set.contentHash,
        difficultyFilename: row.diff.difficultyFilename,
        mode: row.diff.mode,
        initialValue: row.diff.starRating,
      })
      starSubscriptions.set(key, subscription)
      starInitialByKey.set(key, row.diff.starRating)
      starRequesterRowKeys.set(subscription.id, key)
    }
  })

  /** 某个难度当前的星级：跟随值已算出就用它，否则回落到导入时存下的无 mod 星级（近似值）。
   *  两者都是 0（导入时没算出来）时返回 `null`，调用方显示「未知」——不拿 0 冒充结果。 */
  function liveStarRating(row: SongSelectRow): number | null {
    const value = starValues[rowStarKey(row)] ?? row.diff.starRating
    return value > 0 ? value : null
  }

  // ---- 43q：选歌页大背景 -------------------------------------------------------------------------------------------
  //
  // 官方 `SongSelect.cs:841-854`：背景跟全局选中（`Beatmap.Value`，防抖之后）走；压暗恒 0.1、模糊 = 设置开关开且未揭示时 20（数值在 `backgroundVisuals.ts` 的 `selectBackgroundVisual`）。
  // 背景字节与详情共用同一次 `library.raw.get`（见下面详情读取那个 `$effect`），只 inflate 背景那一个文件；同一个背景文件（`contentHash|文件名`）不重复换图。
  // 图的显示、交叉淡化、URL 生命周期都在 `BackgroundImageLayer`。
  let backgroundImage = $state.raw<BackgroundImage | null>(null)
  /** 按住揭示已生效（`createRevealMachine` 的 `blur` 效果写它）。 */
  let revealActive = $state(false)
  /** 设置里的「背景模糊」开关（官方 `OsuSetting.SongSelectBackgroundBlur`，默认关；设置页「用户界面 > 选歌」，32d 接线）。
   *  设置抽屉是盖在选歌页上的，开关改动要即时反映，所以进屏读一次、之后订阅（订阅在 `arriveAtScreen`，与 `__owSetSongSelectBackgroundBlur` 钩子同处）。 */
  let backgroundBlurEnabled = $state(getSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur))
  const backgroundVisual = $derived(selectBackgroundVisual({ blurEnabled: backgroundBlurEnabled, revealActive }))

  /** 集合面板的背景条带缓存（43q 段 3）：面板挂载时取、卸载时还；同一个背景文件只建一份，与大背景同一个键（`backgroundKey`）。 */
  const panelStrips = createStripStore({
    readBytes: async (setId, file) => {
      const raw = await library.raw.get(setId)
      return raw ? readArchiveEntryOffThread(raw.data, file) : null
    },
    build: buildStrip,
    afterRemoval: () => tick(),
    revoke: (url) => URL.revokeObjectURL(url),
  })

  /** 124 / F-01、F-04：背景图在后台线程上解压，主线程只收字节。`isCurrent` 在解压回来时再问一次「还是这一行吗」，换走了就不写。 */
  async function showBackground(row: SongSelectRow, zip: ArrayBuffer, isCurrent: () => boolean): Promise<void> {
    const file = row.diff.backgroundFile
    if (!file) {
      backgroundImage = null
      return
    }
    const key = backgroundKey(row.set.contentHash, file)
    if (untrack(() => backgroundImage)?.key === key) return
    const bytes = await readArchiveEntryOffThread(zip, file)
    if (!isCurrent()) return
    backgroundImage = bytes ? { key, bytes } : null
  }

  /** 详情读取读**全局选中**（官方楔形与详情都订阅 `Beatmap`，`BeatmapTitleWedge.cs:187`、`BeatmapMetadataWedge.cs:253`）。
   *  43m-c：这里原来自带一层固定 150 ms（43d R6a 第 11 条，官方 `SELECTION_DEBOUNCE` 的本仓版本）——已删。官方只有一层防抖：全局谱面变了，楔形直接读（设计报告 §0 第 4 条）；
   *  再留这一层，详情会变成 150 + 150。按住方向键连续过难度时，全局选中根本不换，所以这里不会去解压归档。 */
  $effect(() => {
    const key = globalKey
    const row = untrack(() => globalSelected)
    // 换选中时不清空详情：官方 `BeatmapTitleWedge.cs:250-285` 算完之前保留旧文字，连续翻难度才不闪。
    // 没有选中时清掉；新选中读不出来时在 catch 里清，不让上一张谱的数据挂在新标题下。
    if (!row || !key) selectedDetails = null
    detailsLoadError = false
    tagsExpanded = false
    let cancelled = false
    if (!row) backgroundImage = null
    if (row && key) {
      void (async () => {
        try {
          // 标题 / 版本 / 谱师也读全局选中（模板里直接渲染 `row.diff` / `row.set`）；这里挂起的只有「要读归档才知道」的那部分（时长 / BPM / 物件统计 / source / tags）。
          // Use a fresh archive read; do not let the audio preview's set-id-only cache retain an old import.
          const raw = await library.raw.get(row.set.id)
          if (cancelled) return
          if (!raw) throw new Error('Missing local archive')
          void showBackground(row, raw.data, () => !cancelled)
          // 43d R6a（第 11 条）：只解这份归档里点名的这一个难度（此前 `loadOszNarrow` 会把
          // 同一份归档里**每一个** `.osu` 都解析一遍，外加解压被引用的背景与音频）。
          const beatmap = await loadOszDifficulty(raw.data, row.diff.difficultyFilename)
          if (cancelled) return
          if (!beatmap) throw new Error('Missing selected difficulty')
          selectedDetails = buildSongSelectDetails(beatmap)
        } catch {
          if (!cancelled) {
            selectedDetails = null
            detailsLoadError = true
          }
        }
      })().catch(ignoreReportedStorageFailure)
    }
    return () => { cancelled = true }
  })

  // Closing options on a selection identity change prevents actions targeting a stale context.
  // 43m-c：看**全局**选中（官方 `FooterButtonOptions.cs:56-65` 订阅 `Beatmap`，全局一变就 `HidePopover()`）；防抖窗口里轮播已经换了，面板要等全局落定才收。
  $effect(() => {
    globalKey
    untrack(() => {
      if (footerPanel === 'options') void closeFooterPanel()
    })
  })

  /** 试听与开局共用的单份归档缓存（152，`songSelectArchiveCache.ts`）：最多一集；同一集先试听再开局，开局不再读库，只补解试听没解过的文件。
   *  官方试听与开局是同一个 `WorkingBeatmap`（`BeatmapManager.GetWorkingBeatmap` 带缓存）。 */
  const archiveCache = new SetArchiveCache({ readRaw: async (setId) => (await library.raw.get(setId))?.data ?? null })

  /** 整份归档（开局、看回放、开成绩详情）。 */
  function loadArchive(setId: string): Promise<BeatmapArchive | null> {
    // 不要星级（`loadOsz` 不传 `calculateStarRating`，缓存里的整份同样是惰性难度句柄）——
    // 34b 修复轮（核实方复核指出）：这里以前传 `{ calculateStarRating }`，导致每次点开一个集合
    // （`trackForRow` 的点唱机懒加载 / `watch()` 重放 / `start()` 开始游玩，三条调用路径全部走
    // 这个函数）都要经 worker 把这个集合下**每一个**难度的星级重算一遍——`grep -n
    // "archive.difficulties" src/screens/SongSelect.svelte` 核实过，三条调用路径都只用
    // `archive.difficulties.get(...)` 取具体某一个难度去 `.load()`，从不读取任何
    // `handle.meta.starRating` 字段；真正展示在列表行上的星级来自 `row.diff.starRating`
    // （`reconcileLibrary`/导入时算过一次、存进 `library.meta` 的缓存值），跟这份现算现丢的
    // `archive.difficulties.*.meta.starRating` 完全是两份数据。不传 `calculateStarRating`，
    // `buildDifficultyMeta` 就会把这份从未被读取过的字段留 0（`osz.ts` 对可选参数的文档），
    // 省掉整批必然被丢弃的 worker 往返，不改变任何可观察行为。
    return archiveCache.full(setId)
  }

  /** 核实方证伪 #2 修复：预览播放不再由本文件自己解压/解码，改成统一交给点唱机——工具栏浮层/
   *  主菜单与选歌页共享同一份播放状态（draft §2.3「不产生第二条播放」）。
   *
   *  **核实方证伪第二轮 #3 修复（三处）**：
   *  1. 不再无条件 `jukebox.play()`（那是"用户显式点选队列里一项"的语义，见 `jukebox.ts`
   *     `play()` 头注释，总是重新从预览起点开始播）——改用 `ensurePlaying()`（官方
   *     `ensurePlayingSelected()` 的移植）：同一集合内换难度时 `isNewTrack` 为假，若已经在播
   *     就是空操作（不重新从预览起点播放），若用户之前手动暂停过就保持暂停（不会被"选中同一
   *     集合内的另一难度"强制拉回播放）。
   *  2. 先用 `replaceQueueEntry()` 把队列里这个集合 id 位置上的元数据换成**这一具体难度**的
   *     （`trackForRow(row)`），再 `ensurePlaying()`——播的是被点开的那个难度的音频/
   *     `previewTime`，不是"排序后第一个代表难度"的（见 `trackForRow` 头注释）。
   *  不需要在这里自己做"选中态是否还是这一行"的 generation 护栏：`jukebox` 内部每次真正开始
   *  播放都会递增自己的 `#generation`（`jukebox.ts` `#startTrack` 头注释），迟到的上一次加载
   *  结果会被自动丢弃，不会覆盖后点的那一行；加载/解码失败同样由 `jukebox.ts` 静默降级，与
   *  本文件一贯的"预览失败不是用户可见错误"一致。 */
  function selectRow(row: SongSelectRow, mode: 'debounce' | 'now'): void {
    // 301：选中别的模式的谱面（呈现集合、初始恢复）先切到它的模式（官方 `OsuGame.PresentBeatmap` 的 `requiresRulesetSwitch`，`OsuGame.cs:751-757`）。
    // 切模式与选中同一步落定、不排队：排着的旧模式选中若留到切换之后，`ensureSelectionInRuleset` 会拿它去回落，选中就跑到别处去了。
    // 轮播里只有当前模式的行，用户点的行不会走到切模式这一步。
    let target = mode
    if (needsRulesetSwitch(untrack(() => $playMode), row.diff.mode)) {
      setGlobalRuleset(row.diff.mode)
      target = 'now'
    }
    setSelected(row)
    // #199：兜底只选中、没换曲的那一行，玩家再点它（全局选中已经是它，防抖会判「已等于」不提交）= 玩家自己选了这张谱面，换曲。
    if (carriedTrackStillPlaying() && !untrack(() => suspended) && globalSelected !== null && rowIdentityKey(globalSelected) === rowIdentityKey(row)) syncJukeboxToRow(row)
    if (target === 'now') forceGlobal(row)
    // 129：挂起期间防抖不走（官方被 suspend 的屏不更新，`Scheduler` 里的防抖不到点），只记下，恢复时落定（`refreshOnResume`）。
    else if (untrack(() => suspended) && globalSelected !== null) heldPending = row
    // 官方 `queueBeatmapSelection`（`SongSelect.cs:577-586`）：轮播立即变，全局排队。全局为空时（第一次选中）没有东西可等，立即落定（票面裁定第 4 条 a，对应官方 `:610-615` 随机选一个并立即落定）。
    else if (globalSelected === null) forceGlobal(row)
    else {
      selectionLoop.queue(row)
      syncGlobalProbe()
    }
    // 43g：官方点击面板 → `Activate`（`Carousel.cs:147-158`）总会重新居中，哪怕它已经是选中项。
    requestScrollToSelection(false)
  }

  /** 43o：官方 `Activate`（`Carousel.cs:147-158` → `BeatmapCarousel.HandleItemActivated`）在本页的**单入口**——分组标题、集合面板、难度面板的点击与 Enter / Space 都走这里，
   *  43m 的键盘遍历也复用它。纯函数 `activateItem` 只算「要做什么」：
   *   · 点分组标题（R14）：写存储的展开状态，**不选任何东西**；滚动焦点 = 标题（选中项在展开后可见时拉回选中项），然后动画居中。
   *   · 点集合面板 / 难度面板（R15、R16）：选中那一行（集合面板 = 推荐难度），展开状态由「跟随选中」推出，不在这里写；滚动焦点回到选中项。
   *   · 43m：点的是**已选中的难度面板**（`action.present`）⇒ 开局（官方 `BeatmapCarousel.cs:380-385` `RequestPresentBeatmap`），这取代 43g「点已选中的行只重新居中」。
   *     官方 `Carousel.Activate` 先把键盘选中设成该项并使选中失效、下一帧重新居中（`Carousel.cs:147-158` → `:970`），开局只是 `HandleItemActivated` 里的一步，
   *     所以这里先请求居中、再开局（开局被拒时——零物件夹具、归档缺失——页面不卸载，居中照常发生）。点已选中的**集合面板**不开局，只重选推荐难度并重新居中（`:376-378`）。 */
  function activate(item: CarouselItem): void {
    // 44 E3：官方 `HandleItemActivated` 的 `finally` 里无论走哪条分支（含点已选中的难度面板 = 开局）都播激活音（`BeatmapCarousel.cs:392-395`），不节流（见 `songSelectSounds.ts`）。
    sounds.activation(item.kind as PanelKind)
    activation = { key: item.key, seq: ++activationSeq }
    const action = activateItem(carouselModel, expansionStored, selection, item)
    if (action.kind === 'toggle-group') {
      expansionStored = action.stored
      scrollFocus = action.focus
      requestScrollToSelection(false)
      return
    }
    scrollFocus = null
    if (action.present) {
      requestScrollToSelection(false)
      startSelected()
      return
    }
    // 43m-c：点击、Enter、←/→ 都是防抖入口（官方 `BeatmapCarousel.cs:376-388` → `queueBeatmapSelection`）：轮播立即变，全局等 150 ms（有键按住 300 ms）。
    selectRow(action.row, 'debounce')
  }

  /** 面板自己的 Enter / Space。`e.target === e.currentTarget` 排除掉从嵌套的真 `<button>` 冒泡上来的 Enter/Space——现在只剩单独成行面板里可点的色块条（`standalone-spread`，
   *  选中时是 `<button>`）：它自己的 keydown 会被浏览器原生翻译成一次 click（onclick 已经 `stopPropagation` 挡掉了 click 冒泡，但 keydown 事件本身仍然会冒泡到这层），
   *  不额外判断 target，键盘按色块条会先激活这一行（选中的行 = 开局）、再进「仅看这一集」。 */
  function handlePanelKeydown(e: KeyboardEvent, item: CarouselItem): void {
    // 43m：窗口捕获阶段的键盘入口先于这里；它处理过的键（Shift+Enter = ToggleCurrentGroup）已 `preventDefault`，不再让面板自己的 Enter 再激活一次。
    if (e.defaultPrevented) return
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) activate(item)
  }

  /** `selectRow()` 里点唱机那一半（官方「全局选中 = 当前音轨」+ `ensurePlayingSelected()`）：把队列里这个集合的槽位换成这一具体难度，
   *  再对它的音轨做 `ensurePlaying(id)`。幂等：已经是当前曲目且在播就什么都不做，用户暂停过就保持暂停，不重启。
   *  `start()` 对已经选中的行只调这一半（不重新滚动、不重复设 `carouselSelected`）。 */
  function syncJukeboxToRow(row: SongSelectRow): void {
    // 43m-c：驱动守卫。`replaceQueueEntry` 与 `ensurePlaying` 都会同步 emit，`syncSelectedFromJukebox` 收到的是我们自己命令产生的回声——此刻队列里换好的槽位还不是点唱机的当前曲目
    // （当前还是旧集合），不挡的话会把选中「拉回」旧行、再被 `ensurePlaying` 的 emit 改回来（设计报告 §0 第 7 条）。守卫开着时回声一律忽略；异步的回声（`play()` 兑现、加载失败）等于全局，是空操作。
    const outer = drivingJukebox
    drivingJukebox = true
    try {
      // upsert：目标集合还没进队列（队列由上面的 `$effect` 推，可能还没跑；或刚导入 / 刚下载）时先入队再起播，不再静默丢（`jukebox.ts` `upsertQueueEntry`）。
      jukebox.upsertQueueEntry(trackForRow(row))
      jukebox.ensurePlaying(row.set.id)
    } finally {
      drivingJukebox = outer
    }
  }

  /** 随机选择的随机源（35c 起；43h 起页脚 Random 与 F2 / Shift+F2 也读它）。
   *
   *  **可注入**——与 `songSelectFilter.RandomSource` 同一个口径：默认 `Math.random`，但允许测试
   *  在 `window` 上挂一个覆盖（`__ow35cRandom`），这样端到端用例能把"随机选中了哪一项"钉死，
   *  而不是去猜"随机"这个分支到底有没有走对（票面验收条件 1 要求随机分支必须钉死随机源）。
   *  这不是"在生产里伪造随机数"：不挂覆盖时行为与直接用 `Math.random` 完全一致，随机性不做任何
   *  偏置——之所以不直接替换 `Math.random`（35b 那段 e2e 的做法），是因为同页还有别的随机消费者
   *  （点唱机洗牌 `buildShuffleOrder`、主菜单起播），一起钉死会顺带改变与用例无关的行为。 */
  function randomSource(): number {
    const override = __OW_TEST_HOOKS__ ? (globalThis as { __ow35cRandom?: () => number }).__ow35cRandom : undefined
    return typeof override === 'function' ? override() : Math.random()
  }

  /** 43h：官方 `previouslyVisitedRandomBeatmaps` + `randomHistory`（`BeatmapCarousel.cs:969-971`）。三个入口
   *  （页脚 Random、F2 / Shift+F2、35c 的空选随机）共用这一份，规则与出处在 `songSelectRandom.ts` 文件头。
   *  不需要专门在筛选 / 隐藏 / 重导入 / 删除时清它：官方也不清，靠每次按**当前列表**解释它——
   *  已访问只对可见项生效、重置只清可见项；回退时历史项不在当前列表里（被筛掉、隐藏、删除，或重导入后
   *  集合 id 变了）就失败并消耗这一条（`:1132-1133`）。不是 `$state`：模板不读它。 */
  let randomState: RandomSelectionState = EMPTY_RANDOM_STATE

  /** 官方 `GetCarouselItems()` 里的 `GroupedBeatmap`：全部项（含当前不可见的），显示顺序（分组后），带分组键。取样前的选中项与回退都在**全部**里找（R32）。 */
  function randomCandidates(): RandomCandidate[] {
    return modelRandomCandidates(carouselModel)
  }

  /** 官方 `NextRandom()`（`BeatmapCarousel.cs:976-1018`）：返回抽中的行，由调用方去选中；`null` = 失败。
   *  按集合还是按难度取样只看排序 / 分组条件（`setsTogether`，R1），与列表怎么画无关。 */
  function nextRandomRow(): SongSelectRow | null {
    // 43o（R31、R33）：展开了某个分组时只在它里面取样（官方 `BeatmapCarousel.cs:1022,1068`）；回退（`previousRandomRow`）不看池。
    const all = randomCandidates()
    const step = nextRandom(randomState, {
      candidates: all,
      pool: poolForExpandedGroup(all, expansion.groupKey),
      current: carouselSelected, // 官方随机的「当前」是轮播选中（`BeatmapCarousel.cs:1043`）
      setsTogether,
      random: randomSource,
    })
    randomState = step.state
    return step.row
  }

  /** 官方 `PreviousRandom()`（`BeatmapCarousel.cs:1114-1151`）。 */
  function previousRandomRow(): SongSelectRow | null {
    const step = previousRandom(randomState, { candidates: randomCandidates(), current: carouselSelected })
    randomState = step.state
    return step.row
  }

  /** 35c ⑤ + ③：**没有任何选中项**时，官方 `HandleFilterCompleted`（`BeatmapCarousel.cs:477-481`）
   *  的两步——先 `attemptSelectSingleFilteredResult()`（只剩一个集合就自动选中它），
   *  没有可用选中项再走 `SongSelect.cs:610-615` 的随机。返回 `null` = 官方在 `:542-545`
   *  的「可见行跨多个集合 ⇒ 放弃」，调用方保持无选中。
   *
   *  票面第 3 条明写：`library-management.spec.ts` 原来那条 Delete 键用例依赖「空选」，
   *  spec / 决策地图里没有「空选不随机」的裁定 ⇒ 这是未登记的偏离，按官方语义改行为、
   *  该用例随语义一起改（报告里逐条写明改了哪条断言）。 */
  function pickForEmptySelection(): SongSelectRow | null {
    return pickSingleSetResult(displayRows(carouselModel), carouselSelected) ?? nextRandomRow()
  }

  /** 35c：选中一行并让它保持在列表视野里（页脚 Random / F2 / Shift+F2 也走这里，所以各回落与
   *  随机对"选中项要能被看见"的取舍完全一致）。43g 起「看得见」由居中滚动负责
   *  （`selectRow` 与选中项变化都会请求它），这里不再自己写 scrollTop。 */
  function selectRowAndReveal(row: SongSelectRow, mode: 'debounce' | 'now'): void {
    selectRow(row, mode)
  }

  /** **#199**：兜底选中（`runEmptySelectionFallback` 的 ⑤ 与 ③）落一行。点唱机手里是挂载时带进来的、不在库里的那首（`carriedTrackStillPlaying`）时，只选中这一行
   *  （详情、背景、轮播高亮照常），不驱动点唱机：不 `ensurePlaying`、不起预览，那首接着放；走 `adoptJukeboxRow`（直接写两个选中、不排防抖、不动点唱机）。
   *  其余情形与 `selectRowAndReveal` 相同。玩家之后点别的行、键盘上下、随机按钮都走 `selectRow`，照常换曲（见 `selectRow` 里同一行再点的那一句）。 */
  function selectFallbackRow(row: SongSelectRow, mode: 'debounce' | 'now'): void {
    if (!carriedTrackStillPlaying()) return selectRowAndReveal(row, mode)
    adoptJukeboxRow(row)
    requestScrollToSelection(false)
  }

  /** 官方 `HandleFilterCompleted`（`BeatmapCarousel.cs:477-481`）那两步的本项目入口。
   *
   *  ⚠️ **不能做成"每个挂载只跑一次"**（第一版就是一个 `emptySelectionFallbackDone` 旗标，云上首跑
   *  ③④⑤ 三条全红）：官方 `HandleFilterCompleted` 在**每次**筛选完成时都会跑，而本项目的"筛选完成"
   *  对应 `sortedRows` 每次重算（库分批就绪、导入、搜索/排序/分组变化都算）。用旗标的后果是：
   *  挂载后第一次重算（那时只有第一个集合可见）就把旗标用掉，此后就算库里还有别的集合、筛选又收敛
   *  到一个集合，也再不会自动选中——实测表现为③④选中了 `Aa`（那个当时唯一可见的集合）而不是随机
   *  该给的集合，⑤则干脆什么都没选。改成"每次筛选完成都试一次"，靠下面的前提保证幂等。
   *
   *  **两条分支的前提不同，不能合成一个"没有选中项"**（这是第二版又踩的坑，云上 ⑤ 仍是红）：
   *   - ⑤ `attemptSelectSingleFilteredResult()`（`BeatmapCarousel.cs:519-565`）的前提**不是**选中项为空，
   *     而是「选中项在**筛选后的可见项**里找不到」：`:552` 是 `beatmaps.FirstOrDefault(b => b.Equals(
   *     CurrentSelection))`——`beatmaps` 来自 `:548` 的 `items`（可见项），`:554-561` 只在「选中项已
   *     不可见（`CurrentSelectionItem == null`）」时 `RequestSelection` 把它捞回来，否则**返回并什么都不做**。
   *     所以"选中项还在可见行里"的时候，⑤ 是**空操作**；只有"被筛掉了"才重选。
   *   - ③ `SongSelect.cs:610-615` 的前提才是真的"从没选过"（`Beatmap.IsDefault`）。这条**只在
   *     `ensureGlobalBeatmapValid` 里**、且前面 `:600-608` 刚判过"当前选中项仍可选"——**可选的判据
   *     （`:642-657`）不看筛选**，所以"选中项被搜索框筛掉、但本身没被隐藏/删除"在官方那里**是有效选中**，
   *     不会掉进 `:611` 的随机分支。
   *  ⇒ 合并成"selected 非空就整个 return"会漏掉 ⑤（实测 ⑤ 红：可见行里 0 个 active，因为
   *  `selected` 还是被筛掉的那一行）；反之若无条件跑随机又会破坏"筛掉选中项不该重新随机"的语义。
   *  这里按官方拆成两条，各带各的前提。 */
  function runEmptySelectionFallback(): void {
    if (sortedRows.length === 0) return

    // ⑤：选中项没了、或已不在可见行里 ⇒ 单个集合就选中它（`pickSingleSetResult` 内部照搬
    // `:528-546` 的"跨集合就放弃"，以及 `:550-561` 的 `preexistingSelection` 语义）。
    const visibleStillSelected = selectedDiffKey !== null && carouselModel.diffIndexByKey.has(selectedDiffKey)
    // 43m-c：⑤ 的前提是轮播选中（官方 `:552-561` 的 `CurrentSelectionItem`），读轮播；③ 的前提才是全局为空（`Beatmap.IsDefault`，见下）。
    if (carouselSelected === null || !visibleStillSelected) {
      // 43o：「推荐难度 = 第一个」按分组后的显示顺序算（`:564` `RequestRecommendedSelection` 用 `GetCarouselItems()` 的顺序）。
      const single = pickSingleSetResult(displayRows(carouselModel), carouselSelected)
      if (single) {
        // `:558-559`：选中项还在这个唯一集合里、只是被筛掉了 ⇒ 把它捞回来，不重新推荐。
        // 43m-c：走防抖（官方 `BeatmapCarousel.cs:559,564` 经 `RequestSelection` → `queueBeatmapSelection`）；全局为空时 `selectRow` 自己立即落定（裁定第 4 条 a）。
        selectFallbackRow(single, 'debounce')
        return
      }
    }

    // ③：真的"从没选过"（`Beatmap.IsDefault`）才随机（`SongSelect.cs:610-615`）——与页脚 Random 同一个 `NextRandom()`。
    if (globalSelected !== null) return
    const row = nextRandomRow()
    // 43m-c：随机回落立即落定（官方 `SongSelect.cs:610-615`：`NextRandom()` 之后紧跟 `performDebounceSelection()`，不等 150 ms）。
    if (row) selectFallbackRow(row, 'now')
  }

  $effect(() => {
    // 依赖 `sortedRows`（43o：与 `carouselModel` 同步变化）：库一就绪（含导入完成）就跑一次，与官方"筛选完成后"同一个时机。
    const rows = sortedRows
    // 「刚打的那个难度」还没恢复完就先不介入——那条路径有自己的优先级（第三修复轮 gap3），
    // 而且它会在恢复成功后自己再调一次本函数（见 `restoredInitialSelection` 那个 `$effect`）。
    if (!restoredInitialSelection || rows.length === 0) return
    runEmptySelectionFallback()
  })

  /** 38h（D392）：完成通知点开后选中导入的第一张谱面集——官方 `OsuGame.PresentBeatmap`（`OsuGame.cs:704-772`）选中的那一半；
   *  屏幕就位（主菜单切到这一页）由 `App.svelte` 的 `routePresentRequest` 做，请求经 `presentBeatmap.ts` 的信箱过来。
   *  选哪一行：`presentRowForSet`（官方 `OsuGame.PresentBeatmap` 的 `:738-745`：推荐难度——离线推荐器恒空，不取——再是当前模式的第一张，再是集合里第一张）。
   *  选中立即落定（官方直接写 `Beatmap.Value`，没有防抖）；别的模式的，`selectRow` 先切模式。
   *  库没读完、选中项还没恢复、或那个集合还没出现在库里（点击发生在导入收尾的 `refresh()` 之前）时请求留着，等下一次列表变化再试。 */
  function presentRequestedSet(): void {
    const target = peekPresentTarget()
    if (target === null || suspended || !restoredInitialSelection) return
    const setId = target.setId
    // #87：带了目标难度（漫游）先按在线难度号找完全匹配的那一张（官方 `PresentBeatmap` 的难度谓词，`OsuGame.cs:732`）；找不到退回现有规则。
    const exact = exactPresentRow(allRows.filter((r) => r.set.id === setId), target.beatmapId, target.md5)
    const row = exact ?? presentRowForSet(setId)
    if (!row) return
    consumePresentRequest()
    presentStartLatch = null
    selectRow(row, 'now')
    // #87：`start` 只在完全匹配时上闩（找不到时只选中、不开局，免得开错图）；就绪即开、离开即撤，见 `songSelectPresentStart.ts`。
    if (target.start && exact !== undefined) {
      presentStartLatch = armPresentStart(presentRowKey(exact), performance.now())
      stepPresentStartLatch()
    }
  }

  // ---- #87 「选中即开局」的闩（漫游的 ▶ / Next）----
  let presentStartLatch: PresentStartLatch | null = null
  const presentRowKey = (row: SongSelectRow): string => `${row.set.id}/${row.diff.difficultyFilename}`
  function stepPresentStartLatch(): void {
    if (presentStartLatch === null) return
    const selected = untrack(() => carouselSelected)
    const step = stepPresentStart(presentStartLatch, {
      selectedKey: selected ? presentRowKey(selected) : null,
      canStart: untrack(() => canStartSelected),
      active: !suspended && !exitingStack,
      now: performance.now(),
    })
    presentStartLatch = step.latch
    if (step.start) startSelected()
  }
  $effect(() => {
    // 选中、开局条件、挂起变化时推一步闩（读这几个值即订阅）。
    void carouselSelected
    void canStartSelected
    void suspended
    void exitingStack
    untrack(stepPresentStartLatch)
  })
  // 目标一直没落地时按时限撤（闩不能挂着过后突然开局）：没有别的变化来推它，就每秒推一次。
  $effect(() => {
    const timer = setInterval(stepPresentStartLatch, 1000)
    return () => clearInterval(timer)
  })

  /** 301：呈现一个集合时选它的哪一张。列表里（搜索、分组之后）可见的当前模式的行优先，然后是库里同集合的当前模式的第一张，再是集合里第一张；
   *  隐藏的难度不算（与 `allRows` 同口径）。见 `presentRowFor`。 */
  function presentRowForSet(setId: string): SongSelectRow | null {
    const sameSet = allRows.filter((r) => r.set.id === setId)
    if (sameSet.length === 0) return null
    const shown = displayRows(carouselModel).find((r) => r.set.id === setId)
    return shown ?? presentRowFor(sameSet, untrack(() => $globalRuleset)) ?? null
  }
  $effect(() => {
    void sortedRows // 列表变化时重试
    // #87：挂起时（游玩、结算页在上面）到的请求，回到选歌页时重试。请求到达时 `presentRequestedSet` 读到挂起就返回，
    // 而这个 effect 上一次运行时还没有请求、没读到 `suspended`，不显式读就不会因为恢复而重跑（结算页 Next 走的就是这条）。
    void suspended
    presentRequestedSet()
  })
  $effect(() => subscribePresentRequests(presentRequestedSet))

  const selectedStats = $derived.by((): DifficultyStats | null => {
    if (!globalSelected) return null
    const { cs, ar, od, hp } = globalSelected.diff
    return applyDifficultyMods(globalSelected.diff.mode, { cs, ar, od, hp }, activeMods, modSettings)
  })

  // ---- 29 号票：详情区 详情/排行榜 双标签 + 本地成绩 ----------------------------------------
  // 43d：标题/难度统计在双标签上方常驻；标签切换本地元数据与本地成绩。
  // Mods 默认关闭，由页脚打开。保留29号票的本地排序/回放，不新增 selected-mods 筛选。

  type DetailsTab = 'details' | 'ranking'
  let detailsTab = $state<DetailsTab>(restored.detailsTab)
  /** 44 E17：用户点标签。标签真的换了才播选中音（官方 `WedgeSelector` 的 `OnActivatedByUser` 只在标签变化时触发，`BeatmapDetailsArea.WedgeSelector.cs:121`）；程序改 `detailsTab`（恢复会话等）不播。 */
  // ---- 120 / B-09：无结果占位的建议与缩放回弹 ----------------------------------------------------------------------------
  /** 120 / B-06：标题楔形的长度文字与星级（模板里多处要用，`{@const}` 不能写在普通元素里）。 */
  function selectedLengthText(): string {
    return selectedDetails ? formatSongLength(selectedDetails.lengthMs, clockRateForMods(activeMods, modSettings)) : '—'
  }
  const selectedWedgeStar = $derived(globalSelected ? liveStarRating(globalSelected) : null)
  /** 详情楔形星级的显示值（滚动中是插值）。 */
  const wedgeShownStar = $derived(rolledStar('wedge', selectedWedgeStar))
  // 详情楔形：目标变了就滚（换选中、换 mod 都经这里）。挂载后的第一个值没有旧值，直接落值。
  let lastWedgeStar: number | null = null
  $effect.pre(() => {
    const next = selectedWedgeStar
    untrack(() => {
      startStarRoll('wedge', lastWedgeStar, next)
      lastWedgeStar = next
    })
  })
  /** 文案里 `{link}` 前后两段（可点的词单独渲染成按钮）。没有占位符时整句在前一段。 */
  function linkParts(text: string): [string, string] {
    const at = text.indexOf('{link}')
    return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + '{link}'.length)]
  }
  /** 官方 `:171-172`：下界缺省写 0、上界没设写 ∞，一位小数（`N1`）。 */
  function formatStarBound(value: number, bound: 'lower' | 'upper'): string {
    if (bound === 'upper' && value === STAR_RANGE_DEFAULT_UPPER) return '\u221e'
    return value.toFixed(1)
  }
  /** 官方 `RequestClearFilterText = () => FilterControl.Search(string.Empty)`（`SongSelect.cs:285`）：清空搜索框的文字，筛选经同一个防抖生效。 */
  function clearSearchFromPlaceholder(): void {
    if (searchInput) searchInput.value = ''
    searchQuery = ''
  }
  /** 官方 `:166-168`：星级两端写回默认值（`DisplayStarsMinimum = 0`、`DisplayStarsMaximum = 10.1`）。 */
  function clearStarRangeFromPlaceholder(): void {
    changeStarRange(STAR_RANGE_DEFAULT)
  }
  /** 官方 `:132-133`：每次筛选条件更新（防抖之后生效的那一次，见 `appliedCriteriaSignature`），整块 `ScaleTo(0.9).ScaleTo(1, 1000, OutQuint)`。 */
  function noResultsBounce(_node: Element): { duration: number; css: (t: number) => string } {
    return { duration: 1000, css: (t) => `transform: scale(${0.9 + 0.1 * quintOut(t)})` }
  }

  /** 120 / B-05：页签内容离场（详情 = 淡出 + 左移 `shift` 单位，排行榜 = 只淡出；都是 300 ms OutQuint）。离场那一刻把元素移出排版、钉在原位，
   *  新内容立刻占住它的位置（官方两块叠在同一个容器里）；`aria-hidden`：离场中的内容不进无障碍树（`inert` 由 Svelte 的 `out()` 设）。
   *  离场途中又换回这个页签时，Svelte 复用这个元素（`{#if}` 分支恢复），对退场过渡调 `abort()` + `reset()`；与 `panelOut` 同一套约定
   *  （见那里的注释）：钉住写成可重入的 `begin()`，复用后再离场由 `css(1)` 补做；`reset` 同步调的 `tick(1)` 在退场动画已取消时把改过的东西还原。
   *  关键帧里总带 `translate`（排行榜是 0）：`tick` 靠它认出退场动画，和只改 `opacity` 的淡入区分开。 */
  function tabContentOut(node: HTMLElement, { shift }: { shift: number }): { duration: number; easing: (t: number) => number; css: (t: number, u: number) => string; tick: (t: number) => void } {
    let saved: { style: Record<string, string>; id: string | null; ariaHidden: string | null } | null = null
    const begin = (): void => {
      if (saved) return
      saved = {
        style: { position: node.style.position, top: node.style.top, left: node.style.left, width: node.style.width, height: node.style.height, pointerEvents: node.style.pointerEvents },
        id: node.getAttribute('id'),
        ariaHidden: node.getAttribute('aria-hidden'),
      }
      node.style.top = `${node.offsetTop}px`
      node.style.left = `${node.offsetLeft}px`
      node.style.width = `${node.offsetWidth}px`
      node.style.height = `${node.offsetHeight}px`
      node.style.position = 'absolute'
      node.style.pointerEvents = 'none'
      node.setAttribute('aria-hidden', 'true')
      node.removeAttribute('id')
    }
    const restore = (): void => {
      const s = saved
      if (!s) return
      saved = null
      Object.assign(node.style, s.style)
      if (s.id === null) node.removeAttribute('id')
      else node.setAttribute('id', s.id)
      if (s.ariaHidden === null) node.removeAttribute('aria-hidden')
      else node.setAttribute('aria-hidden', s.ariaHidden)
    }
    begin()
    const px = shift * layout.u
    return {
      duration: 300,
      easing: quintOut,
      css: (t, u) => {
        if (t === 1) begin()
        return `opacity: ${t}; translate: ${-px * u}px 0;`
      },
      tick: (t) => {
        if (t !== 1) return
        // 251：详情的进场（`tabContentIn`）同样带 `translate` 关键帧；退场的那一条终点不透明度是 0，进场的是 1。
        const outroRunning = node.getAnimations().some((a) => {
          if (a.playState !== 'running' || !(a.effect instanceof KeyframeEffect)) return false
          const kf = a.effect.getKeyframes()
          return kf.some((k) => 'translate' in k) && Number(kf[kf.length - 1]?.opacity) === 0
        })
        if (!outroRunning) restore()
      },
    }
  }

  /** 251 / B-05：页签内容进场。官方每次换页签都新建内容（`BeatmapDetailsArea.cs:71-98`）；详情 `StartHidden`（`BeatmapMetadataWedge.cs:49`），
   *  加载时先 `PopOut` 并立即走完（停在 X = −100、透明），`Show()` 再 `PopIn`（`:261-266`）：`FadeIn(300, OutQuint)` + `MoveToX(0, 300, OutQuint)`，即从 −100 单位滑回原位。
   *  排行榜的 `PopIn` 只淡入（`BeatmapLeaderboardWedge.cs:207-210`），`shift` 传 0。 */
  function tabContentIn(_node: HTMLElement, { shift }: { shift: number }): { duration: number; easing: (t: number) => number; css: (t: number, u: number) => string } {
    const px = shift * layout.u
    return {
      duration: 300,
      easing: quintOut,
      css: (t, u) => (px === 0 ? `opacity: ${t};` : `opacity: ${t}; translate: ${-px * u}px 0;`),
    }
  }

  function selectDetailsTab(tab: DetailsTab): void {
    if (detailsTab === tab) return
    detailsTab = tab
    sounds.tabSelect()
  }
  // 43d R3（leader 看图意见 2）：官方排序下拉在 `BeatmapDetailsArea.Header` 里，与标签同一行；
  // 状态因此由本页持有，会话内保持（不持久化——官方那份是 `OsuConfigManager` 落盘的设置，
  // 本仓没有对应的设置存储，票面明确只要求会话内）。默认 `score` 与
  // `OsuConfigManager.cs:45` 的 `LeaderboardSortMode.Score` 一致。
  let scoreSortMode = $state<ScoreSortMode>(restored.scoreSortMode)
  // 43i（DEBTS D73）：官方 `OsuSetting.BeatmapDetailModsFilter`——开关状态**持久化**，默认关
  // （`OsuConfigManager.cs:46`）。是设置键 `selectedModsFilter`（51 R2 起不再有独立存储）；设置在挂载前已灌入，进页读一次。
  let selectedModsFilter = $state(getSetting(SETTINGS_SCHEMA.selectedModsFilter))
  // 43d R2（leader 看图意见 1）：详情/排行榜标签下的高亮条（官方 `WedgeSelector.cs:46-52,76-80`）。
  // 官方宽度 = 选中标签的 `OsuSpriteText.Width`（**文字**宽，不是标签盒宽），X = 文字相对选择器的
  // 偏移；这里等价地量 `.ss-tab-text` 相对 `.ss-tabs` 的 `getBoundingClientRect` 差值。
  // `tabStripMeasured`：首次测量落地前不渲染高亮条——它没有过渡可滑，若先以 (0, 0) 渲染再跳到
  // 真实位置，就会看到一次从左侧滑进来的假动画（官方首帧是 `FinishTransforms(true)` 直接落位）。
  let tabsEl = $state<HTMLDivElement | null>(null)
  let tabStripMeasured = $state(false)
  let tabStripLeft = $state(0)
  let tabStripWidth = $state(0)
  let watchError = $state<string | null>(null)
  // 43p（N5）：选中难度的满连击，供成绩卡点亮「满连击」的 COMBO（官方 GetMaximumAchievableCombo()）。
  // 读原始谱面；osu! / taiko / catch 取难度属性的 maxCombo，mania 按判定数数（长条头尾各一次）——两条路都是官方
  // `GetMaximumAchievableCombo()` 那个量（推导与逐模式核实见 scoreMaxCombo.ts）。
  // 只在排行榜标签真的要看时才算，结果按「内容身份 + 难度文件名」缓存在本会话内（同一份谱面切来切去不重算）。
  let selectedMaxCombo = $state<number | undefined>(undefined)
  const maxComboCache = new Map<string, number>()

  async function loadScores(): Promise<void> {
    try {
      // #160: scores of the current play mode's store; a read that finishes after a mode switch is dropped.
      const readFor = untrack(() => $playMode)
      const loaded = await listAllScores(scoreStoreFor(readFor))
      if (readFor === untrack(() => $playMode)) allScores = loaded
    } finally {
      // 读失败也不让面板永远停在读取中——错误本身照常抛出（调用方 `void`，成为未处理的 rejection）。
      scoresLoaded = true
    }
  }

  /** #160: switching between official and arcade (or between arcade modes) re-reads the scores of the new mode's store. */
  let scoresPlayMode = untrack(() => $playMode)
  $effect(() => {
    const mode = $playMode
    untrack(() => {
      if (mode === scoresPlayMode) return
      scoresPlayMode = mode
      loadScores().catch(ignoreReportedStorageFailure)
    })
  })

  /** 43p（N5）：算选中难度的满连击。换难度 / 换标签时取消在途结果（迟到的结果不写回）。
   *  谱面读不出来（归档缺失）时保持 undefined —— 面板那时不点亮任何一张卡的 COMBO。*/
  $effect(() => {
    const row = globalSelected
    const key = row ? [row.set.contentHash, row.diff.difficultyFilename].join('|') : ''
    if (detailsTab !== 'ranking' || row === null || key === '') {
      selectedMaxCombo = undefined
      return
    }
    const cached = maxComboCache.get(key)
    if (cached !== undefined) {
      selectedMaxCombo = cached
      return
    }
    selectedMaxCombo = undefined
    let cancelled = false
    void (async () => {
      // 250：选中的这一份难度在主线程上解析（星级那条路不再在主线程上留谱面，这里不共用它）。
      const raw = await library.raw.get(row.set.id)
      const beatmap = raw ? await loadOszDifficulty(raw.data, row.diff.difficultyFilename) : null
      if (!beatmap) return
      const combo = await achievableMaxCombo(beatmap)
      if (cancelled) return
      maxComboCache.set(key, combo)
      selectedMaxCombo = combo
    })().catch(ignoreReportedStorageFailure)
    return () => {
      cancelled = true
    }
  })

  /** 43d R2（leader 看图意见 1）：量选中标签的文字矩形，换算成高亮条的 `translateX` 与 `width`。
   *  依赖 `detailsTab`（换标签要重测）、`layout`（缩放链变了整块几何都变）、`globalKey`
   *  （全局选中换了会重挂载整个详情区，`bind:this` 换元素；43m-c：详情区随全局选中，不随轮播选中）。
   *  等到下一帧 rAF 再量（DOM 已更新）：`detailsTab` 一变，`is-active` 的 `font-weight` 从 400 变 600，文字宽会跟着变——
   *  必须等这一帧的样式落地再量，否则量到的是旧字重的宽。
   *  `.ss-tab` 是 `overflow: visible` 的内联按钮，文字矩形就是它的 `getBoundingClientRect`；
   *  量 `.ss-tab-text` 本身与官方量 `SpriteText` 同义（官方量的是绘制文字那个 drawable）。 */
  $effect(() => {
    void detailsTab
    void layout
    void globalKey
    void tabStripMeasured
    void tabsEl
    let cancelled = false
    void (async () => {
      // 261 / F-04：在下一帧的 rAF 里量（那一帧还没画，高亮条在同一帧落位）；原先在微任务里量，新文档首进时落在挂载轮播的那次脚本中途，逼整页排版。
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (cancelled) return
      const container = tabsEl
      const text = container?.querySelector<HTMLElement>('.ss-tab.is-active .ss-tab-text')
      if (!container || !text) {
        tabStripMeasured = false
        return
      }
      const containerRect = container.getBoundingClientRect()
      const textRect = text.getBoundingClientRect()
      tabStripLeft = textRect.left - containerRect.left
      tabStripWidth = textRect.width
      tabStripMeasured = true
    })()
    return () => {
      cancelled = true
    }
  })

  /** 排行榜列出的成绩：同 md5、同模式（官方 `LeaderboardManager.cs:74-81`；打在旧版本上的成绩不列出，记录不删）。 */
  const listedScores = $derived.by(() => {
    if (!globalSelected) return []
    const listed = scoresOfDifficultyFor($playMode, allScores, globalSelected.diff)
    // 43i（DEBTS D73）：开关打开时按当前 mods 过滤——语义照官方 `LeaderboardManager.cs:178-193`
    // （没选 mod 只留无 mod 成绩；选了 mod 要缩写集合完全相等）。过滤**在排序之前**由消费方完成，
    // 排序/回放语义都不变（见 `filterScoresBySelectedMods`）。开关关着时原样返回。
    return selectedModsFilter ? filterScoresBySelectedMods(listed, activeMods) : listed
  })

  // ---- #50 D2：官方榜（范围「全球」）----------------------------------------------------------------------------------
  // 范围下拉只在中转启用（探测成功）时出现；没启用时范围仍是静态的「本地」文字（同 #128 之前）。
  const relayEnabled = $derived($osuAccount.phase !== 'unknown' && $osuAccount.phase !== 'disabled')
  const onlineScope = $derived(relayEnabled && $leaderboardScope === 'global' && onlineBoardAvailable($playMode))
  /** 官方 `ScopeDropdown` 的两项（本站只做本地与全球，理由见 `appOsuApi.ts` 的 `leaderboardScope`）。 */
  const SCOPE_OPTIONS: readonly { value: LeaderboardScope; readonly label: string }[] = [
    {
      value: 'local',
      get label() {
        return t(SongSelectStrings.scopeLocal)
      },
    },
    {
      value: 'global',
      get label() {
        return t(ScoresStrings.scopeGlobal)
      },
    },
  ]
  let boardState = $state<BoardState>({ kind: 'hidden' })
  const board = createBoardController({
    fetch: (query) => osuApi.beatmapScores(query),
    peek: (query) => osuApi.peekBeatmapScores(query),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    onState: (state) => (boardState = state),
  })
  $effect(() => {
    const row = globalSelected
    if (!onlineScope || detailsTab !== 'ranking' || row === null) {
      untrack(() => board.dispose())
      return
    }
    const input = {
      phase: $osuAccount.phase,
      supporter: $osuAccount.user?.isSupporter === true,
      beatmapId: row.diff.beatmapId,
      mode: row.diff.mode,
      mods: boardModsOf(selectedModsFilter, activeMods),
    }
    untrack(() => board.update(input))
  })
  $effect(() => () => board.dispose())

  /** 官方榜的卡片记录与个人最好：谱面身份取全局选中的这份难度（官方把在线成绩挂到当前谱面上，`LeaderboardManager.cs:131-136`）。 */
  const onlineView = $derived.by((): { view: OnlineBoardView; records: LeaderboardRecord[] } | null => {
    if (!onlineScope) return null
    const row = globalSelected
    const state = boardState
    if (state.kind !== 'list' || row === null) return { view: { state, personalBest: null }, records: [] }
    const diff = { beatmapMd5: row.diff.beatmapMd5, mode: row.diff.mode, title: row.diff.title, titleUnicode: row.diff.titleUnicode, artist: row.diff.artist, artistUnicode: row.diff.artistUnicode, version: row.diff.version }
    const ownId = state.userScore?.score.id ?? null
    const records = state.scores.map((score, index) => onlineRecordOf(score, diff, { position: index + 1, own: score.id === ownId }))
    const pb = state.userScore
    const personalBest = pb ? { record: onlineRecordOf(pb.score, diff, { position: pb.position, own: true }), position: pb.position, total: state.scoreCount } : null
    return { view: { state, personalBest }, records }
  })

  function selectScope(scope: LeaderboardScope): void {
    leaderboardScope.set(scope)
  }

  /** 43i（D73）：切换「Selected Mods」开关。官方 `BeatmapLeaderboardWedge.cs:195-197` 是
   *  `FilterBySelectedMods.BindValueChanged(_ => RefetchScores())`——本仓的"取成绩"是从内存里的
   *  `allScores` 重算 `listedScores`，所以真正的动作只有落盘开关状态；重取本身随
   *  `selectedModsFilter` 的变化自动发生（`listedScores` 是派生值）。
   *
   *  mods 变化呢？官方 `:200-222` 只在开关打开时重取。本仓没有"取成绩"这个动作——`listedScores`
   *  只在开关打开时才读 `activeMods`，开关关着时它的输出与 mods 无关，因此等价于"不重取"，
   *  不需要额外加护栏。 */
  function toggleSelectedModsFilter(): void {
    selectedModsFilter = !selectedModsFilter
    // 44 C2：官方 `ShearedToggleButton`（`BeatmapDetailsArea.Header.cs:75-84`）`Active` 一变就响开 / 关音，不节流；悬停另有悬停音（只悬停，`HoverSounds`）。
    sounds.checkToggle(selectedModsFilter, 'selected-mods-filter-toggle')
    setSetting(SETTINGS_SCHEMA.selectedModsFilter, selectedModsFilter)
  }

  /** 43r（DEBTS D163）：成绩卡右键菜单的「删除」——只删这一条（官方 `LocalScoreDeleteDialog`，`BeatmapLeaderboardScore.cs:637`）。
   *  与「清空这份难度的全部成绩」是两个操作，都保留。 */
  async function handleDeleteScore(record: StoredScoreRecord): Promise<void> {
    await deleteScore(scoreStoreOfRecord(record), record.id)
    await loadScores()
  }

  // ---- 35 号票：软隐藏 / 恢复 / 标记已游玩 --------------------------------------------------

  /** 隐藏当前选中行所在集合里的某个难度。`canHide` 拒绝时（会清空整份可见难度）给出一条
   *  通知，不静默失败——玩家需要知道"为什么点了没反应"。
   *
   *  **35c ①（DEBTS D51）**：隐藏的如果正是当前选中的那一行，按官方
   *  `SongSelect.cs:618-633` 在**同一集合**里取第一个可选难度（离线推荐器恒 null ⇒
   *  `validBeatmaps.First()`），不是把 `selected` 一置了之。此前本项目在这里直接
   *  `selected = null`：详情面板清空、点唱机继续放着已经看不见的那个难度的音频，而官方从
   *  不会因为隐藏而失去选中项。整个集合都不可选才走 `:635-637` 的随机兜底（`canHideDifficulty`
   *  的守卫在正常情况下让这一档不可达，见 `reacquireAfterHide` 的文档）。
   *
   *  `allRowsUnfiltered`（不是 `allRows`）：`hiddenMd5s` 刚被刷新过，被隐藏的那一行已经不在
   *  `allRows` 里，而这条规则要在**全量**行里按"可选判据"筛，与 35b `reacquireSelection` 的
   *  入参口径一致（官方 `checkBeatmapValidForSelection` 也是在一份候选列表上判，不是先过滤）。 */
  async function handleHideRow(row: SongSelectRow): Promise<void> {
    const ok = await hideDifficulty(hiddenDifficultiesStore, row.set, row.diff.difficultyFilename, hiddenMd5s)
    if (!ok) {
      pushError(t(SongSelectStrings.errorCannotHideLast))
      return
    }
    await refreshLibraryFlags()
    // 43m-c（裁定第 4 条 b）：强制重选的入口先 flush（官方 `ensureGlobalBeatmapValid` 首行，`SongSelect.cs:593`）。待决项正好是被隐藏的这一行时，不先 flush，
    // 全局还停在旧行、下面的比较就认不出「被隐藏的是选中项」，轮播会留在一行已经看不见的难度上。flush 之后轮播与全局是同一份，比较对象取全局（官方判的是 `Beatmap.Value`，`:618-633`）。
    flushPending()
    if (globalSelected?.set.id === row.set.id && globalSelected.diff.difficultyFilename === row.diff.difficultyFilename) {
      // `reacquireAfterHide` 只可能给 `select`（同集合第一档）或 `random`（整份集合都不可选，
      // `canHideDifficulty` 守卫下不可达的兜底），没有 `keep`——被隐藏的那一行本身一定不可选。
      const outcome = reacquireAfterHide(row, allRowsUnfiltered, (r) => !isDifficultyHidden(r.diff, hiddenMd5s))
      if (outcome.kind === 'random') {
        clearSelection()
        const fallback = pickForEmptySelection() // ③⑤：官方 `:611-615` 的 `NextRandom()`。
        if (fallback) selectRowAndReveal(fallback, 'now')
        return
      }
      selectRowAndReveal(outcome.row, 'now')
    }
  }

  /** 301：全局模式变了（工具栏、Ctrl+数字、自动切换）。全局谱面不在这个模式里，就不再是有效选中：回落的规则与隐藏一样，同一集合里第一个
   *  这个模式的难度，再不行随机（官方 `checkBeatmapValidForSelection` 的模式一项，`SongSelect.cs:642-657`；回落见 `ensureGlobalBeatmapValid`，`:588-640`）。
   *  只看模式与隐藏，不看搜索：搜索筛掉的选中仍是有效选中（同 `:642-657`）。单向：只从模式推选中，不反过来——换模式的人是工具栏，选中跟着它走。 */
  function ensureSelectionInRuleset(ruleset: RulesetId): void {
    const current = globalSelected
    if (current === null || current.diff.mode === ruleset) return
    flushPending()
    const outcome = reacquireAfterHide(current, allRowsUnfiltered, (r) => r.diff.mode === ruleset && !isDifficultyHidden(r.diff, hiddenMd5s))
    if (outcome.kind === 'random') {
      clearSelection()
      const fallback = pickForEmptySelection()
      if (fallback) selectRowAndReveal(fallback, 'now')
      return
    }
    selectRowAndReveal(outcome.row, 'now')
  }

  $effect(() => {
    const ruleset = $globalRuleset
    // #160: no fallback in an arcade mode (every source mode is listed); coming back to an official ruleset re-checks it.
    const arcade = isArcadeMode($playMode)
    untrack(() => {
      if (!arcade) ensureSelectionInRuleset(ruleset)
    })
  })

  /** 301：当前模式一张谱面都没有、库里有别的模式时，无结果占位里给「切换模式」一条（本仓自加）。值是切过去的目标：工具栏次序里第一个有谱面的模式。 */
  const switchModeTarget = $derived.by((): RulesetId | null => {
    if (isArcadeMode($playMode) || allRowsUnfiltered.some((r) => r.diff.mode === $globalRuleset)) return null
    return RULESET_IDS.find((m) => allRowsUnfiltered.some((r) => r.diff.mode === m)) ?? null
  })
  function switchToOtherMode(): void {
    if (switchModeTarget !== null) setGlobalRuleset(switchModeTarget)
  }

  async function handleRestoreAllInSet(setId: string): Promise<void> {
    const set = sets.find((s) => s.id === setId)
    if (!set) return
    await restoreAllHiddenInSet(hiddenDifficultiesStore, set)
    await refreshLibraryFlags()
  }

  function isRowPlayed(row: SongSelectRow): boolean {
    return row.diff.beatmapMd5 !== '' && lastPlayedMap.has(row.diff.beatmapMd5)
  }

  async function handleTogglePlayed(row: SongSelectRow): Promise<void> {
    if (row.diff.beatmapMd5 === '') return
    if (isRowPlayed(row)) await markNotPlayed(lastPlayedStore, row.diff.beatmapMd5)
    else await markPlayed(lastPlayedStore, row.diff.beatmapMd5)
    await refreshLibraryFlags()
  }

  // ---- 43v：「仅看这一集」（官方 `ScopeToBeatmapSet` / `UnscopeBeatmapSet`，规则表与出处在 `songSelectScope.ts`）--------------------

  /** 进入：记下进入前的轮播选中项（官方 `beforeScopedSelection = carousel.CurrentGroupedBeatmap`），再限定集合。已经处于该状态时无效（`enterScope`）。 */
  function scopeToSet(setId: string): void {
    scope = enterScope(scope, setId, carouselSelected ? rowIdentityKey(carouselSelected) : null)
  }

  /** 退出：先把进入前的选中项排进既有的防抖选中（官方 `queueBeatmapSelection(beforeScopedSelection)`），再清掉限定。进入前的那一行已经不在库里（被删、被隐藏）就不恢复。 */
  function unscope(): void {
    if (scope === null) return
    const { next, restore } = exitScope(scope)
    scope = next
    if (restore === null) return
    const row = allRows.find((candidate) => rowIdentityKey(candidate) === restore)
    if (row) selectRow(row, 'debounce')
  }

  /** 44：提示条本体的点击（官方 `ScopedBeatmapSetDisplay : OsuClickableContainer`，缺省 `HoverClickSounds`）。里面的「返回」是自己的斜切按钮、自己响，它的 `stopPropagation` 让这里不会再走一次，
   *  所以点击音在这里手动播——挂在元素上的原生监听挡不住委托事件的 `stopPropagation`，同一次点击会响两声。 */
  function clickScopeBanner(): void {
    uiSounds.playClick('default', { button: 0, enabled: true, tag: 'scope-banner' })
    unscope()
  }

  /** 提示条的进出（官方 `ScopedBeatmapSetDisplay.updateState`，300 ms OutQuint）：高度 / 外边距 / 内边距按 `slide` 展开收起；收起时一层白色闪光（`--ss-scope-flash`）随进度从 1 淡到 0（`:121`）。 */
  function scopeBannerTransition(node: Element, _params: unknown, options: { direction: 'in' | 'out' | 'both' }) {
    const base = slide(node, { duration: 300, easing: quintOut })
    return { ...base, css: (t: number, u: number) => `${base.css?.(t, u) ?? ''}; --ss-scope-flash: ${options.direction === 'out' ? t : 0};` }
  }

  /** 任何筛选条件的改变都退出（官方 `FilterControl.updateCriteria(clearScopedSet: true)`，`:328-338`）。本站的筛选条件：搜索文字（含点标题 / 艺术家追加的）、排序方式、排序方向、分组方式、
   *  星级滑块两端。150：读的是**实时值**（星级是 50 ms 去抖之后的 `starRangeSettled`，官方 `:248-259` 同），不是 250 ms 防抖之后的 `appliedFilters`——
   *  官方的 `updateCriteria` 在条件一变的那一刻就 `UnscopeBeatmapSet()` 并 return（`:328-338`），限定的退出（横幅收起、色块条恢复可点、进入前的选中项排队恢复）立即发生，
   *  只有「列表重新筛选」被 `SongSelect.criteriaChanged` 防抖 250 ms（`:870-885`）。列表读的 `appliedFilters.scopedSetId` 随新条件一起在防抖到点那一刻变，
   *  所以仍不会露出「新条件 + 旧限定」或「旧条件 + 全库」的中间帧（137 要避免的）。菜单里的收藏开关不改这些，不算。 */
  const scopeFilterSignature = $derived(JSON.stringify([searchQuery, sortMode, sortReversed, groupMode, starRangeSettled.lower, starRangeSettled.upper]))
  let lastScopeFilterSignature = ''
  // `$effect.pre`：在渲染之前退出，不让「新筛选条件 + 旧限定」画出一帧。
  $effect.pre(() => {
    const signature = scopeFilterSignature
    untrack(() => {
      if (signature !== lastScopeFilterSignature && scope !== null) unscope()
      lastScopeFilterSignature = signature
    })
  })
  // 限定的集合没了（在限定期间被删）：退出，恢复进入前的选中项（还在的话）。
  $effect(() => {
    if (scope === null || loading) return
    const setId = scope.setId
    if (!sets.some((candidate) => candidate.id === setId)) untrack(unscope)
  })

  // ---- 43v：轮播面板的右键菜单（菜单组件 43r；条目规则与官方出处在 `songSelectPanelMenu.ts`）--------------------------------------

  type PanelMenuTarget =
    | { readonly kind: 'group'; readonly item: GroupItem }
    | { readonly kind: 'set'; readonly item: SetItem }
    | { readonly kind: 'difficulty'; readonly row: SongSelectRow }
  /** `panelMenuTarget` 在菜单收起后保留（淡出期间还要渲染同样的项），`panelMenuOpen` 才是开关。 */
  let panelMenuOpen = $state(false)
  let panelMenuTarget = $state.raw<PanelMenuTarget | null>(null)
  let panelMenuPoint = $state({ x: 0, y: 0 })
  /** 49n：菜单项在**打开那一刻**定下来（官方 `ContextMenuItems` 在弹出时取一次，`MenuItem[]` 之后不变）。分组标题的「展开 / 收起」点下去就换文字，
   *  淡出的那几十毫秒里若还跟着展开状态走，菜单会在消失前闪成另一个字。 */
  let panelMenuItems = $state.raw<ContextMenuEntry[]>([])

  function panelMenuEntriesFor(target: PanelMenuTarget): ContextMenuEntry[] {
    if (target.kind === 'group') return groupPanelMenuEntries({ expanded: expansion.groupKey === target.item.groupKey })
    if (target.kind === 'set') {
      return setPanelMenuEntries({ expanded: expansion.setKey === target.item.key, hasHidden: hiddenRows.some((row) => row.set.id === target.item.setId) })
    }
    return difficultyPanelMenuEntries({
      favourited: isFavoriteRow(target.row),
      played: isRowPlayed(target.row),
      canHide: canHideDifficulty(target.row.set, target.row.diff.difficultyFilename, hiddenMd5s),
    })
  }

  function openPanelMenu(event: MouseEvent, target: PanelMenuTarget): void {
    event.preventDefault()
    panelMenuTarget = target
    panelMenuItems = panelMenuEntriesFor(target)
    panelMenuPoint = { x: event.clientX, y: event.clientY }
    panelMenuAnchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    panelMenuOpen = true
  }
  /** 120 / B-12：被右键的面板元素。菜单跟着它走（官方 `ContextMenuContainer.cs:107-131`）；它被回收（`panelOut` 摘掉 `data-panel-kind`）或卸载即「目标不在场」，菜单收起。 */
  let panelMenuAnchor: HTMLElement | null = null
  function panelMenuTargetElement(): Element | null {
    const el = panelMenuAnchor
    return el && el.isConnected && el.hasAttribute('data-panel-kind') ? el : null
  }

  /** 菜单条目的动作：全部调既有的数据层 / 流程，不另写一套（官方同样只转发给 `ISongSelect`）。 */
  function onPanelMenuSelect(id: string): void {
    const target = panelMenuTarget
    if (target === null) return
    if (target.kind === 'group') {
      activate(target.item) // 官方 `TriggerClick()`：「展开」「收起」都与点这个标题同一条路（切换展开）
      return
    }
    if (target.kind === 'set') {
      if (id === 'expand') activate(target.item) // 官方 `TriggerClick()`：与点这个面板同一条路
      else if (id === 'restore-all-hidden') handleRestoreAllInSet(target.item.setId).catch(ignoreReportedStorageFailure)
      else if (id === 'delete') requestDeleteSet(target.item.rows[0]!.set) // 既有的删除确认框（按住确认）
      return
    }
    const row = target.row
    if (id === 'play') start(row).catch(ignoreReportedStorageFailure) // `start` 自己先选中这一行（官方 `SelectAndRun`）
    else if (id === 'favourite' || id === 'unfavourite') handleToggleFavorite(row).catch(ignoreReportedStorageFailure) // 收藏集子菜单位置的收藏开关（`SoloSongSelect.cs:80`）
    else if (id === 'mark-played' || id === 'mark-not-played') handleTogglePlayed(row).catch(ignoreReportedStorageFailure)
    else if (id === 'clear-scores') requestClearScores(row)
    else if (id === 'hide') handleHideRow(row).catch(ignoreReportedStorageFailure)
  }

  /** 官方 `BeatmapClearScoresDialog(beatmap)`：清的是这个难度的全部本地成绩（不看当前选中的 mods 过滤），走既有的清空确认框（按住确认）。
   *  49o：这是「清空本地成绩」目标集合的**唯一**求法，面板右键菜单（对被右键的难度）与 Options 弹层（对全局选中的难度，`requestClearSelectedScores`）都走这里——
   *  官方 Options 弹层的条目就是面板菜单的同一个列表（`FooterButtonOptions.Popover.cs:71` → `GetForwardActions(beatmap)`，`SoloSongSelect.cs:88` → `BeatmapClearScoresDialog`，
   *  确认后 `ScoreManager.Delete(beatmapInfo)`，`ScoreManager.cs:183-190`），删该谱面全部成绩，与排行榜当前的 Selected Mods 过滤、排序无关。 */
  function requestClearScores(row: SongSelectRow): void {
    clearScoreTarget = { version: row.diff.version, ids: scoreIdsOfDifficulty(row.diff), store: scoreStoreFor(untrack(() => $playMode)) }
  }
  /** 「清该难度全部本地成绩」的目标集合——面板右键菜单与 Options 弹层共用的唯一求法（官方 `ScoreManager.Delete(BeatmapInfo)`，`ScoreManager.cs:183-190`）。
   *  与排行榜列出的成绩同一个过滤（`scoresOfDifficulty`），只是不看 Selected Mods。 */
  function scoreIdsOfDifficulty(diff: { beatmapMd5: string; mode: RulesetId }): string[] {
    return scoresOfDifficultyFor(untrack(() => $playMode), allScores, diff).map((score) => score.id)
  }

  // ---- 35 号票：删除整份谱面集（spec 故事 197：确认对话框 + Delete 键触发） ------------------

  let deleteTarget = $state<StoredBeatmapSetMeta | null>(null)
  /** 118 A-05：最近一次要删的谱面集。确认框常挂、`open` 跟着 `deleteTarget` 走，收起动画（500 ms）期间 `deleteTarget` 已经是 null，正文用它。 */
  let lastDeleteTarget = $state<StoredBeatmapSetMeta | null>(null)
  $effect.pre(() => {
    if (deleteTarget !== null) lastDeleteTarget = deleteTarget
  })

  function requestDeleteSet(set: StoredBeatmapSetMeta): void {
    deleteTarget = set
  }

  function cancelDeleteSet(): void {
    deleteTarget = null
  }

  /** 只删谱面库记录（`raw`+`meta`），不调用 `deleteScores`：成绩记录留在库里，只是不再列出（官方删谱面集只标 `DeletePending`，
   *  `Database/ModelManager.cs:205`，`ScoreInfo` 留在库里、榜上不再出现）。见 `library.ts` `deleteBeatmapSet` 头注释。
   *  核实方证伪的同一类问题（替换时隐藏/已游玩状态挂着不清）在"整份删除"这条路径上同样存在：
   *  删完之后这些 md5 的隐藏/已游玩标记会一直挂在 `libraryFlags.ts` 的两个 store 里找不到主人，
   *  官方 `Delete()`（`BeatmapManager.cs:392`，`RealmArchiveModelManager.Delete`）标 `DeletePending`
   *  的同时这份 `BeatmapInfo` 本身（含 `Hidden`/`LastPlayed`）也随软删除一起从可见库退场，
   *  跟这里"删除即清空标记"是同一个可见结果——一并清掉，避免死键将来被同 md5 的重导入误继承。
   *
   *  **35c ②（DEBTS D51）**：删掉的正好是当前选中的那份集合时，官方 `BeatmapCarousel.cs:160-234`
   *  的 Remove 分支会按**显示顺序**就近重选（先向后 `:186-194`、再向前 `:199-204`），不是把
   *  选中项清空。官方那份"删除前"的显示列表与下标在 `:180`/`:178` 处都还在（那条同步回调里
   *  `GetCarouselItems()` 读到的仍是上一次滤波的结果，见 `pickFallbackAfterSetRemoval` 的文档）
   *  ⇒ 这里同样必须在删除**之前**把显示顺序与下标抓一份快照，删完拿这份快照算回落。 */
  async function confirmDeleteSet(): Promise<void> {
    if (!deleteTarget) return
    // 43m-c（裁定第 4 条 b）：强制重选的入口先 flush，让全局追上轮播（官方 `SongSelect.cs:593`）。窗口里点了集合 X 又立刻删它，不先 flush 的话全局还在旧集合，
    // 下面认不出「删的是选中的集合」，待决项随后会去提交一个已经删掉的集合（读不出详情：「Missing local archive」）。
    flushPending()
    const id = deleteTarget.id
    // D162：这份集合的内容身份——删完它就没有任何行指向它了，`RawBeatmapLoader` 里按它缓存的解析结果该一并丢掉。
    // 在 `deleteTarget = null` 之前取（对话框状态一清就拿不到了）。
    const deletedContentHash = deleteTarget.contentHash
    const md5s = deleteTarget.sets.map((d) => d.beatmapMd5).filter((md5) => md5 !== '')
    // 删除**之前**记录的两个事实（删除后都拿不到了），对应官方 `:180` 的 `items` 与 `:178` 的
    // `CurrentSelectionIndex`：
    //   ① `beforeItems`——删除前的**全部项**（`carouselModel.items`，含当前不可见的；官方 `GetCarouselItems()`）；
    //   ② `oldIndex`——选中项在这份列表里的下标（官方 `CurrentSelectionIndex`）；选中项不在列表里（被筛掉）⇒ null，回落函数返回 null
    //      （官方 `:178` 的 `CurrentSelectionIndex != null` 为假，不回落）。
    // 43o：模型是扁平的项表，下标口径与官方一致（集合面板、分组标题都占下标）；`items` 是不可变快照，删除后模型换新对象不影响它。
    const wasSelected = globalSelected?.set.id === id
    const beforeItems = carouselModel.items
    const oldIndex = selectedDiffKey !== null ? (carouselModel.diffIndexByKey.get(selectedDiffKey) ?? null) : null
    // 194：先收框，再动存储。官方 `PopupDialog.cs:94-106` 把每颗按钮的 Action 包成「先 `Hide()` 再执行」（理由：动作里可能查对话框还在不在）；
    // 另外四处 `ConfirmDialog` 的调用方也都是 `onConfirm` 里先收框。这里原来把收框放在下面一串 IndexedDB 写（删 raw、删 meta、逐个 md5 清两个 flag 库）之后，
    // 存储慢时按满了的框一直开着、什么都不发生（远端并行时 39c 清库 10 次里 1 次超过 5 s）。上面要用的对话框状态都已取成局部量。
    deleteTarget = null
    await deleteBeatmapSet(library, id)
    // D162：删除成功之后才丢缓存（删除抛错时集合还在，缓存仍然有用）。`forget` 同时作废这个身份上在飞的读取
    // （见 `songSelectRawBeatmap.ts` 的 `generation`），所以详情 / 满连击 / 星级跟随此刻正在读它也不会把它写回。
    rawBeatmapLoader.forget(deletedContentHash)
    beatmapDifficultyCache.forget(deletedContentHash) // 16b S4：星级缓存是全局的，同一个内容身份下的结果一并作废（官方 `BeatmapDifficultyCache.Invalidate`）
    for (const md5 of md5s) {
      await restoreDifficulty(hiddenDifficultiesStore, md5)
      await markNotPlayed(lastPlayedStore, md5)
    }
    if (wasSelected) clearSelection()
    archiveCache.forget(id)
    await refresh()
    if (wasSelected) {
      // 可选判据同 ①：未被软隐藏。扫的是 `beforeItems`（删除前的列表），被删掉的项由
      // `excludedSetIds` 与"已不在库里"两种情况一起挡掉——传入的集合 id 就是本批删掉的那一个。
      const fallback = pickFallbackAfterSetRemoval(beforeItems, oldIndex, new Set([id]), (row) => !isDifficultyHidden(row.diff, hiddenMd5s))
      if (fallback) {
        // `beforeItems` 里的行对象在删除后可能已经不是 `sortedRows` 里那一份（`refresh()` 重建了
        // 元数据对象），按身份在刷新后的可见行里取回当前的那份，再选中——否则详情面板会绑在一份
        // 已经不在列表里的旧对象上（35b 踩过的同一类问题，见 `reacquireSelection` 的 `:601` refetch）。
        const refreshed = sortedRows.find(
          (r) => r.set.id === fallback.set.id && r.diff.difficultyFilename === fallback.diff.difficultyFilename,
        )
        if (refreshed) selectRowAndReveal(refreshed, 'now')
        else clearSelection()
      } else {
        // 回落函数给 null：删掉之后没有任何可见行了（空库）——`empty-state` 顶上，没有可选中的东西（官方 `items.Count == 0` 直接 break，`:181-182`）；
        // 或选中项本来就不在项表里（被筛掉，`oldIndex` 为 null）——官方此时走 `HandleFilterCompleted` 的补位（单结果 / 随机），不是留空。
        clearSelection()
        if (sortedRows.length > 0) runEmptySelectionFallback()
      }
    }
  }

  /** spec 故事 197："也能用 Delete 键触发"——对当前选中行所在的集合弹确认框（不是直接删，
   *  跟点按钮触发的是同一个确认流程，键盘只是另一个入口）。
   *
   *  43l（leader 裁定 2026-10-16 Q2）：搜索框常驻焦点之后，旧的「INPUT 目标一律不处理」会让它永远失效，所以改成纯函数
   *  `shouldOpenDeleteDialog`（规则与官方出处在那里）：Shift+Delete 从任何焦点（含搜索框）触发；无修饰 Delete 在搜索框里只在
   *  光标折叠且在末尾（含空框）、且不在输入法组合中时触发——这时原生 Delete 本来是空操作；其他文本框里永远是原生。
   *  这是本仓扩展（官方只有 Shift+Delete，`SongSelect.cs:1061-1079`），偏离记在 43l 票面「裁定（2026-10-16）」第 3 条。 */
  function handleLibraryHotkey(e: KeyboardEvent): void {
    if (!screenHotkeysEnabled()) return
    if (footerPanel || blockingOverlayOpen()) return
    if (e.key !== 'Delete') return
    const target = e.target as HTMLElement | null
    const caret = target instanceof HTMLInputElement ? target : null
    if (!shouldOpenDeleteDialog({ ...textKeyEventOf(e), repeat: e.repeat }, target, caret)) return
    // 43m-c（裁定第 13 条）：读**全局**选中，**不 flush**——官方 Shift+Delete 直接删 `Beatmap.Value` 所在的集合（`SongSelect.cs:1067-1071`）。防抖窗口里按下时，确认框针对的是全局那一份
    // （旧的那份）；确认框写出归档文件名（模板里的 `deleteTarget.filename`），是安全网。
    if (!globalSelected) return
    e.preventDefault()
    requestDeleteSet(globalSelected.set)
  }

  /** 点一条历史成绩重放——排行榜只列同 md5 的成绩，`selected.diff` 就是这条记录的难度，不需要另外遍历
   *  `sets` 反查。回放本体是单独一个 store（`replays`），列表里的 `StoredScoreRecord` 不带它。 */
  async function handleWatch(record: StoredScoreRecord): Promise<void> {
    // D223：入口取一次全局选中的那一行，函数体只读 `row`。下面有三次 `await`（回放、归档、难度文件），读取期间用户可能点了别的难度、全局落定，
    // 每个 `await` 之后再读 `globalSelected` 会拿新难度的归档与难度文件去配旧成绩的回放（跨集合时报「这份难度已经不在归档里了」，同集合时静默播错难度）。
    const row = globalSelected
    if (!row) return
    watchError = null
    try {
      const replay = await getReplay(scoreStoreOfRecord(record), record.id)
      if (!replay) {
        watchError = t(SongSelectStrings.errorReplayMissing)
        return
      }
      const archive = await loadArchive(row.set.id)
      if (!archive) {
        watchError = t(SongSelectStrings.errorBeatmapRawMissing)
        return
      }
      const handle = archive.difficulties.get(row.diff.difficultyFilename)
      if (!handle) {
        watchError = t(SongSelectStrings.errorDifficultyNotInArchive)
        return
      }
      const rawBeatmap = await handle.load()
      const audioBytes = getArchiveFile(archive, rawBeatmap.general.audioFilename)
      if (!audioBytes) {
        watchError = t(SongSelectStrings.errorAudioMissing)
        return
      }
      const buffer = audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength) as ArrayBuffer
      const backgroundBytes = rawBeatmap.backgroundFile ? (getArchiveFile(archive, rawBeatmap.backgroundFile) ?? null) : null
      // 点唱机让位给"实况游玩"入口——`App.svelte` 的 `handleWatch`（`onWatch` 的接收方）
      // 首行已经 `jukebox.pause()`（draft §2.3，核实方证伪第二轮 #1），这里不需要重复。
      onWatch({
        beatmap: rawBeatmap,
        audioBytes: buffer,
        backgroundBytes,
        replay,
        playedAt: record.playedAt,
        beatmapMd5: record.beatmapMd5,
        setId: row.set.id,
        difficultyFilename: row.diff.difficultyFilename,
        // 第四修复轮第 0 步：`archive` 在本函数前面已经 `loadArchive(row.set.id)` 过——
        // 见 `onWatch` prop 头注释与 `onStart` 那边同一个字段的完整说明。
        archive,
      })
    } catch (err) {
      watchError = t(SongSelectStrings.errorWatchFailed, { error: err instanceof Error ? err.message : String(err) })
    }
  }

  /** 点一条历史成绩：排行榜只列同 md5 的成绩，所以 `selected.diff` 就是这条成绩的谱面；把「怎么读谱面、怎么读回放」交给 `loadScoreDetail`
   *  重新模拟，结果交给 `App.svelte` 开详情页。回放本体是单独一个 store（`replays`），列表里的 `StoredScoreRecord` 不带它。 */
  async function handleOpenScore(record: LeaderboardRecord): Promise<void> {
    // D223：入口取一次全局选中的那一行，函数体只读 `row`。下面有 `await`（归档、难度文件、回放），读取期间用户可能点了别的难度、全局落定，
    // 每个 `await` 之后再读 `globalSelected` 会拿新难度的归档与难度文件去配旧成绩的回放。
    const row = globalSelected
    if (!row) return
    watchError = null
    try {
      const archive = await loadArchive(row.set.id)
      const detail = await loadScoreDetail({
        record,
        loadBeatmap: async () => {
          const handle = archive?.difficulties.get(row.diff.difficultyFilename)
          return handle ? await handle.load() : null
        },
        getReplay: () => getReplay(scoreStoreOfRecord(record), record.id),
        // #50 D2：官方成绩没有本地回放（官方点开在线成绩是进结算页，`SongSelect.cs:1158-1167`；扩展统计要回放）：详情页走「统计不可用」，没有「回放」钮。
        ...(isOnlineRecord(record) ? { noReplay: 'onlineScore' as const } : {}),
      })
      onOpenScore({ record, detail, setId: row.set.id, difficultyFilename: row.diff.difficultyFilename, archive, ...(isOnlineRecord(record) ? { online: true } : {}) })
    } catch (err) {
      watchError = t(SongSelectStrings.errorOpenFailed, { error: err instanceof Error ? err.message : String(err) })
    }
  }

  // ---- mod 面板（22 号票核心 mod 集）---------------------------------------------------------
  // 数据/互斥逻辑全部来自 `src/mods/catalogue.ts`，本文件只负责渲染 + 两项面板设置的持久化 +
  // 键盘热键分发。面板按选中难度的模式查询（`panelModsForRuleset`），不硬编码"四模式通用"这个假设。

  /** 22m（DEBTS D289）：选中的 mod 放在模块级 store（`src/mods/activeMods.ts`），不放在组件里：`App.svelte` 进游玩时卸掉选歌页，
   *  回来时重新挂载，组件内的状态会清空。官方 `SelectedMods` 是游戏根上的全局 Bindable（`OsuGameBase.cs:201`）。 */
  const activeMods = $derived($activeModsStore.acronyms)
  /** 22i：选中 mod 的设置值，与选中集合同一个 store（官方设置值在 `SelectedMods` 里的 mod 实例上）。 */
  const modSettings = $derived($activeModsStore.settings)
  /** 22i：Mods 浮层的定制区展开着（`ModCustomisationPanel.svelte`）。展开时 Esc 先收起它、mod 字母热键不响应、卡片网格与搜索框变暗。 */
  let customisationExpanded = $state(false)
  /** 49c：用户点卡 / 按热键选 mod 时要告诉定制区（官方 `ModPanel.Select()` 置 `PendingConfiguration`，`ModPanel.cs:79-83`）：只有这样选上 DA 才展开定制区，预设带入的不展开。 */
  let modCustomisationPanel = $state<ModCustomisationPanel | undefined>()
  /** 22j：预设列（热键 1–9、0 切换前十个预设）与「当前模式有没有预设」（浮层整体宽度随列宽变）。 */
  let modPresetColumn = $state<ModPresetColumn | undefined>()
  let modPresetsPresent = $state(false)
  /** 官方 `ModSelectOverlay.updateCustomisationVisualState`（`ModSelectOverlay.cs:409-423`）：展开时卡片列与搜索框变暗（Gray 0.5，400ms OutQuint）、
   *  搜索框失焦；收起时恢复，焦点按「默认展开搜索框」设置放回搜索框（同 D180 的 `setTextBoxFocus(textSearchStartsActive)`）。 */
  function setCustomisationExpanded(next: boolean): void {
    if (customisationExpanded === next) return
    customisationExpanded = next
    const box = document.querySelector<HTMLElement>('[data-testid="mod-panel-search"]')
    if (!box) return
    if (next) {
      if (document.activeElement === box) box.blur()
      return
    }
    if (footerPanel !== 'mods' || !modSearchStartsActive) return
    modSearchResting = true
    box.focus()
    if (document.activeElement !== box) modSearchResting = false
  }
  // 浮层关掉（定制区随之卸载）时回到收起态，下次打开从收起开始。
  $effect(() => {
    if (footerPanel !== 'mods') untrack(() => (customisationExpanded = false))
  })
  /** 22i（D128）：上一次见到的速率 mod（官方 `ModSpeedHotkeyHandler.lastActiveRateAdjustMod`，选中集合或设置每变一次就记一次，`:33-47`）。
   *  不是 `$state`：只有速度热键读它，不驱动渲染；跟官方一样随选歌页实例重建。 */
  let lastActiveRateAdjustMod: RateAdjustSnapshot | null = null
  $effect(() => {
    lastActiveRateAdjustMod = lastActiveRateAdjust(untrack(() => lastActiveRateAdjustMod), panelRuleset, activeMods, modSettings)
  })
  /** 49e：选歌页的预览音乐随已选速度 mod 变速、按设置变调（官方 `SongSelect.ApplyModTrackAdjustments => true`，`SongSelect.cs:132`；`MusicController.cs:555-591` 打开时对当前曲目套所有
   *  `IApplicableToTrack` mod）。预览是点唱机的曲目：速率与变调方式交给点唱机（`jukebox.setTrackAdjustment`，对当前与之后的曲目都生效），求法在 `previewTrackAdjustmentOf`
   *  （与游玩音轨同一批函数）。官方选歌页不看选中的是哪张谱面，mod 是全局的，没有选中难度时按 osu! 取（速度 mod 的设置各模式一样）。 */
  // 离开选歌页（挂起进游玩、退出回主菜单）：官方进出屏幕各自恢复（`OsuScreen.cs:200-230`），仍在播放的点唱机曲目回到原速原调；恢复时这个 effect 重新施加。
  $effect(() => {
    jukebox.setTrackAdjustment(suspended ? null : previewTrackAdjustmentOf(panelRuleset, activeMods, modSettings))
  })
  onDestroy(() => jukebox.setTrackAdjustment(null))
  /** 43d R6a：页脚 Mods 按钮上方的摘要条（PLAN:52）。倍率用该难度所属模式的计算器 + **未应用
   *  mod 的原始难度**算（`FooterButtonMods.cs:252-254` 传的就是 `BeatmapInfo.Difficulty`，
   *  不是应用 mod 后的值）——`selectedStats` 是应用 mod 后的，不能拿来当输入。 */
  const modsScoreMultiplier = $derived(
    globalSelected && selectedStats ? scoreMultiplierForMods(modRulesetForRow($playMode, globalSelected.diff.mode), globalSelected.diff, activeMods, modSettings) : 1,
  )
  // mod 面板的两项设置（设置页里改，这里跟随；官方 `SongSelectSettings.cs:30-44`）。设置在挂载前已灌入，进页读一次，之后订阅（见 `arriveAtScreen`）。
  let modHotkeyStyle = $state(getSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle))
  let modSearchStartsActive = $state(getSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive))
  let modSearchQuery = $state('')
  let modPanelEl = $state<HTMLDivElement | null>(null)

  // 23b 号票：面板同时渲染 22 号票的核心集与 24 号票的挑战/输入限制类集合——两份目录按各自的
  // `xxxForRuleset(mode)` 各自过滤后拼接，`challengeCatalogue.ts` 头注释已经写明这就是它的
  // 设计用法（该文件不拥有 `catalogue.ts`，两份目录并列而不是合并进同一个常量）。
  // 49a：每个模式每一栏的卡片次序照官方该模式的 `GetModsFor`（`panelModsForRuleset`，表在 `src/mods/panelOrder.ts`）；选中列表的整理次序（`panelOrder`）取同一条。
  const availableMods = $derived<readonly CoreModDef[]>(panelModsFor($playMode, globalSelected ? globalSelected.diff.mode : null, [...CORE_MODS, ...CHALLENGE_MODS]))
  const panelOrder = $derived(availableMods.map((m) => m.acronym))
  const filteredModDefs = $derived.by((): readonly CoreModDef[] => {
    const q = modSearchQuery.trim().toLowerCase()
    if (!q) return availableMods
    return availableMods.filter((m) => `${m.acronym} ${m.name}`.toLowerCase().includes(q))
  })

  /** 43j：当前难度的模式；还没选中难度时为 `null`。 */
  const panelMode = $derived(globalSelected ? modRulesetForRow($playMode, globalSelected.diff.mode) : null)
  /** 301：面板按哪个模式渲染（mod 目录、预览的变速、难度面板）。没有选中项时取全局模式，而不是固定的 osu!：列表是空的，但模式仍是那个模式，
   *  mod 面板与热键要跟着它走（官方 `SongSelect` 的 `Ruleset.Value` 就是这个）。 */
  const panelRuleset = $derived(panelMode ?? (isArcadeMode($playMode) ? modRulesetForRow($playMode, $globalRuleset) : $globalRuleset))
  /** 22m：选中的难度换到别的模式时，照官方 `OsuGameBase.cs:743-756` 转换选中的 mod（转换规则见 `activeMods.ts`）。 */
  $effect(() => {
    // #160: in an arcade mode the selection stays on the osu! host, cut to the arcade whitelist.
    if (isArcadeMode($playMode)) untrack(() => syncActiveModsToArcade())
    else if (panelMode !== null) syncActiveModsToRuleset(panelMode)
  })
  /** 43j（故事 188）：官方 `Mods.Value.Any(m => !m.Ranked)`（`FooterButtonMods.cs:231`）/ `ActiveMods.All(m => m.Ranked)`
   *  （`ModSelectFooterContent.cs:135`）。还没选中难度时没有模式可问——退回 osu!（唯一随模式变的 mod 是 mania 的 HR，
   *  而 mania 的难度一选中这里就按 mania 重算）。22i（D175）：按选中 mod 的设置值判（DT / HT 改了速率、DA 等规则在 `catalogue.ts` 的 `MOD_RANKED`）。 */
  const modsUnranked = $derived(anyModUnranked(activeMods, panelRuleset, (acronym) => modSettingsViewOfSelected(panelRuleset, modSettings, acronym)))
  /** 43j（故事 188）：Unranked 徽标自己的宽度（px，`bind:borderBoxSize` 取小数宽，即官方 `unrankedBadge.DrawWidth`；`offsetWidth` 会取整）。 */
  let unrankedBadgeBox = $state<ReadonlyArray<ResizeObserverSize> | undefined>(undefined)
  const unrankedBadgeWidth = $derived(unrankedBadgeBox?.[0]?.inlineSize ?? 0)
  /** 官方 `FooterButtonMods.cs:231,236`：有 mod 且任一不 Ranked ⇒ Mods 按钮宽 = `BUTTON_WIDTH + 5 + 徽标宽`，否则回到 `BUTTON_WIDTH`；
   *  页脚是一个流式排布，所以后面的按钮（Random、Options）右移同样的距离（`ScreenFooter.cs:103-111`）。本值 = 多出来的那 `5 + 徽标宽`，
   *  写到 `<main>` 上让 Mods 按钮的宽、后两个按钮与 Options 弹层的 `left` 共用；过渡与延迟见 `.ss-footer-button` 的规则。 */
  const modsExtra = $derived(activeMods.length > 0 && modsUnranked ? `calc(var(--ss-u) * 5 + ${unrankedBadgeWidth}px)` : '0px')

  /** 合并 22 号票的互斥组与 24 号票按模式生效的互斥组（`challengeCatalogue.ts` 头注释指定的用法：
   *  "面板接线时传入 `[...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]`"）。
   *  未选中难度时没有明确的 mode，只用 22 号票那份——此时面板另一半渲染的 `CHALLENGE_MODS`
   *  互斥关系本就无法生效（AC↔EZ 是否互斥取决于 taiko 与否），选中难度之后会立刻用上正确的组。 */
  function currentExclusionGroups(): readonly (readonly string[])[] {
    return globalSelected ? [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(modRulesetForRow($playMode, globalSelected.diff.mode))] : EXCLUSION_GROUPS
  }

  function toggleModByAcronym(acronym: string): void {
    modToggleHint = acronym
    modCustomisationPanel?.notePickedMod(acronym)
    setActiveMods(toggleModWithGroups(activeMods, acronym, currentExclusionGroups(), panelOrder))
  }

  // ---- 44 E14：mod 开关音 ------------------------------------------------------------------------------------------
  // 官方每张 mod 卡片自己的 `Active` 一变就试响开 / 关音，条件是 Mods 浮层的样本播放没被禁用（浮层关着时禁用）、距上一次悬停音 / 开关音不足 30 ms 不播（与悬停音共用全局时间戳，
  // `ModSelectPanel.cs:187-216`）。选中集合不管从哪条路变（点卡片、热键、预设、全部取消、右键页脚钮、转换模式）都在这里看差异；同一次变化里多张卡片都变时，共用时间戳让只有第一张响，
  // 所以这里只响一声：点击 / 热键触发的取被点的那张（官方 `Select()` 先写自己，它的 `Active` 先变，`hint`），其余取显示顺序里第一个变化的（`pickModToggle`）。
  /** 点击 / 热键切换的那张卡的缩写；下一次选中集合变化时用掉。 */
  let modToggleHint: string | null = null
  let soundedMods: readonly string[] = untrack(() => activeMods)
  $effect(() => {
    const now = activeMods
    const hint = modToggleHint
    modToggleHint = null
    const before = soundedMods
    soundedMods = now
    if (before === now || untrack(() => footerPanel) !== 'mods') return
    const changed: ModChange[] = []
    for (const mod of untrack(() => availableMods)) {
      const was = before.includes(mod.acronym)
      const is = now.includes(mod.acronym)
      if (was !== is) changed.push({ acronym: mod.acronym, active: is })
    }
    const pick = pickModToggle(changed, hint)
    if (pick) sounds.modToggle(pick.active)
  })

  /** 官方 `SequentialModHotkeyHandler`：键位由"同一个 `ModType` 分栏内的排列顺序"决定，
   *  不是绑死在具体 mod 上——分栏与键序对照 `SequentialModHotkeyHandler.Create`
   *  （`pinned-b11b274d:osu.Game/Overlays/Mods/Input/SequentialModHotkeyHandler.cs`）。
   *  本票只用得到 DifficultyReduction（EZ/HT/DC）与 DifficultyIncrease（HR/DT/NC）两栏。 */
  const SEQUENTIAL_KEYS: Readonly<Partial<Record<ModType, readonly string[]>>> = {
    DifficultyReduction: ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    DifficultyIncrease: ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    Automation: ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
  }

  function sequentialHotkeyFor(mod: CoreModDef, list: readonly CoreModDef[]): string | null {
    const keys = SEQUENTIAL_KEYS[mod.type]
    if (!keys) return null
    const sameType = list.filter((m) => m.type === mod.type)
    const idx = sameType.indexOf(mod)
    return idx >= 0 ? (keys[idx] ?? null) : null
  }

  /** 322：mod 卡的说明行（官方 `ModPanel.cs:33`）；与悬停提示共用 `modDescriptionMessage`，查不到就空行。 */
  function modDescriptionText(mode: RulesetId, acronym: string): string {
    const message = modDescriptionMessage(mode, acronym)
    return message === null ? '' : t(message)
  }

  function hotkeyLabelFor(mod: CoreModDef): string | null {
    return modHotkeyStyle === 'classic' ? mod.classicHotkey : sequentialHotkeyFor(mod, availableMods)
  }

  /** Classic 风格下多个 mod 可能共享同一个键（HT/DC 共享 E，DT/NC 共享 D）——官方
   *  `ClassicModHotkeyHandler` 在这种情况下按数组顺序前进式循环切换（Shift 反向），不是直接互斥
   *  二选一的"选中已选中的另一个就报错"。这里移植前进方向（正常按键）与反向（Shift）两条分支，
   *  逐字对照 `HandleModHotkeyPressed` 的 `matchingMods.Length > 1` 分支。 */
  function handleClassicGroupCycle(matching: readonly CoreModDef[], reverse: boolean): void {
    const currentIndex = matching.findIndex((m) => activeMods.includes(m.acronym))
    let nextIndex: number
    if (reverse) {
      nextIndex = currentIndex < 0 ? matching.length - 1 : currentIndex - 1
    } else {
      nextIndex = currentIndex + 1
    }
    let next = activeMods
    if (currentIndex >= 0) next = next.filter((a) => a !== matching[currentIndex]!.acronym)
    if (nextIndex >= 0 && nextIndex < matching.length) {
      modCustomisationPanel?.notePickedMod(matching[nextIndex]!.acronym)
      next = toggleModWithGroups(next, matching[nextIndex]!.acronym, currentExclusionGroups(), panelOrder)
    }
    if (next !== activeMods) setActiveMods(next)
  }

  /** mod 字母热键。43l（leader 裁定 2026-10-16 第 7 条）：只在 Mods 浮层开着时响应（官方热键处理器在浮层树里，`ModColumn.cs:346-351`），
   *  Ctrl / Alt / Meta 与按键重复不处理（`:348-349`），焦点在文本框里（Mods 搜索框）时字母归文本框——规则在 `shouldHandleModHotkey`。
   *  此前空闲态也响应：搜索框常驻焦点之后，任何一个字母都会同时切 mod 和进搜索框。 */
  function handleModHotkey(e: KeyboardEvent): void {
    if (!screenHotkeysEnabled()) return
    if (e.defaultPrevented || blockingOverlayOpen()) return
    if (!shouldHandleModHotkey({ ...textKeyEventOf(e), repeat: e.repeat }, e.target as HTMLElement | null, footerPanel === 'mods')) return
    // 22i：定制区展开时它吃掉全部按键（`ModCustomisationPanel.cs:136` `OnKeyDown => true`，展开时才接收输入，`:49-50`），字母不切 mod。
    if (customisationExpanded) return
    // 22j：主键盘 1–9、0 切换前十个预设（官方 `ModPresetColumn.OnKeyDown`，`:113-129`；没有那一张预设就不吃这个键）。
    const presetIndex = presetIndexOfKey(e)
    if (presetIndex !== null && modPresetColumn?.toggleByIndex(presetIndex)) {
      e.preventDefault()
      return
    }
    if (availableMods.length === 0) return

    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key
    if (modHotkeyStyle === 'classic') {
      const matching = availableMods.filter((m) => m.classicHotkey === key)
      if (matching.length === 0) return
      e.preventDefault()
      if (matching.length === 1) {
        toggleModByAcronym(matching[0]!.acronym)
        return
      }
      handleClassicGroupCycle(matching, e.shiftKey)
      return
    }

    const mod = availableMods.find((m) => sequentialHotkeyFor(m, availableMods) === key)
    if (!mod) return
    e.preventDefault()
    toggleModByAcronym(mod.acronym)
  }

  /** `jukebox.subscribe()` 的取消订阅句柄——`arriveAtScreen` / `leaveScreen` 之间传递，两处配对。 */
  let unsubscribeJukebox: (() => void) | null = null

  /** 22g：Ctrl 此刻是否按着——官方 `SoloSongSelect.OnStart` 在开局那一刻看 `Keyboard.ControlPressed`（`:104`），不是改键表里的一个动作。
   *  取每个键盘事件上的 `ctrlKey`（浏览器每次都带着当前状态，不靠自己记按键配对）；失焦、标签页隐藏时清零。 */
  let ctrlHeld = false

  /** 43m-c：键盘键的按下 / 抬起（捕获阶段），只喂 `keysDown`——官方「任何键按住 ⇒ 间隔 ×2」的判据（`SongSelect.cs:441`）。 */
  function handleKeysDownCapture(event: KeyboardEvent): void {
    ctrlHeld = event.ctrlKey
    if (!screenHotkeysEnabled()) return
    keysDown.keydown(event)
  }
  function handleKeysUpCapture(event: KeyboardEvent): void {
    ctrlHeld = event.ctrlKey
    keysDown.keyup(event)
  }
  /** 标签页切走（`visibilitychange` 变为隐藏）时清空：隐藏期间浏览器不再派发 keyup，不清的话回来仍是「按住」，间隔卡在 300 ms（上界有限，不会卡死，但没必要留着）。 */
  function handleVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      keysDown.clear()
      ctrlHeld = false
    }
  }

  // 05e：登记共享 logo 的占位。几何 = 页脚右下 `LogoFacade` 的中心与尺寸（官方 `Footer.StartTrackingLogo`，`SongSelect.cs:776/781`，logo 缩到 0.4，`:785`）；
  // 按住揭示时页脚下移，facade 的 `bottom` 在过渡，层每帧重读，logo 跟着走（`LogoTrackingContainer.cs:83-119`）。
  // 禁用 = `!canStartSelected`（`SongSelect.cs:787-791` 的开始条件）；Mods 浮层可见时淡出（`SongSelect.cs:393-400`，200 ms OutQuint，由层的 `dimmed` 补间）。
  let logoFacadeEl: HTMLDivElement | null = null
  /** 共享 logo 的认领：露面时认领；挂起（进游玩）一开始就交出（120 / B-04，不等淡出走完），恢复后露面那一帧重新认领（官方 `LogoArriving(logo, resuming)`，`SongSelect.cs:757-791`）。
   *  不在 `suspended` 落下的那一刻认领：认领要量页脚 facade 的几何，选歌页还藏着、样式是脏的，会在按键处理里强制整页样式重算。 */
  // 251：按了开始、谱面还在读（`departing`）时 logo 留在页脚（不可点，`starting`），等过渡屏挂上、`suspended` 立起再交出，与原先的交接时刻相同。
  // 经一层 `$derived`：`departing` 与 `receding` 先后立起时值不变，认领不被撤了又重建。
  const logoHeld = $derived(!receding || departing)
  // #192：竖屏不认领 logo，页脚右下改由「开始游玩」钮（`footer-play`）担当；转回横屏时重新认领。
  const logoWanted = $derived(logoHeld && $phoneLayout !== 'portrait')
  $effect(() => {
    if (!logoWanted) return
    const claim = untrack(() => claimSharedLogo({
      owner: 'select',
      input: 'click',
      get disabled() {
        return !canStartSelected
      },
      get ariaLabel() {
        return t(SongSelectStrings.logoStartAria)
      },
      geometry() {
        if (!logoFacadeEl) return null
        const r = logoFacadeEl.getBoundingClientRect()
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, restScale: SELECT_LOGO_SCALE, visualDiameterAtRest: r.width }
      },
      dimmed: () => footerPanel === 'mods',
      onActivate: startSelected,
    }))
    return () => claim.release()
  })

  /** 129：挂起期间排着、恢复时才落定的轮播选中（官方被 suspend 的屏防抖不到点，恢复时 `performDebounceSelection` 落定）。 */
  let heldPending: SongSelectRow | null = null
  /** 129：本实例到达过几次（第一次 = 挂载，之后每次 = 从游玩 / 结算恢复）。 */
  let arrivals = 0
  /** 到达屏幕（官方 `onArrivingAtScreen`，`SongSelect.cs:709-733`；挂载走 `OnEntering` / 新实例的 `'resume'`，恢复走 `OnResuming` `:671-689`）：
   *  注册全局监听与订阅，挂载时读库，恢复时只刷新游玩期间可能变了的东西，然后按到达方式处理点唱机。与 `leaveScreen` 成对，由下面那个跟着 `suspended` 的 `$effect` 驱动。 */
  function arriveAtScreen(): void {
    const mounting = arrivals === 0
    arrivals++
    // 273：帧率计的常驻帧跟着「在前台」走（官方被 suspend 的屏不更新）；与 `leaveScreen` 里的 `selectionLoop.dispose()` 成对。
    selectionLoop.run()
    // 43m-c：这个捕获监听必须**最先**注册（设计报告 §3.3）。`handleFooterHotkey`（下面几行）对 Esc 与数字键 `stopImmediatePropagation`（`SongSelect.svelte` 的 `handleFooterHotkey`），
    // 晚注册就收不到那些键，「按住 Esc」不会被算成按住；同理它也不能依赖 `handleSongSelectKeydown` 里那份 `heldKeys`（那份刻意不记修饰键）。
    window.addEventListener('keydown', handleKeysDownCapture, true)
    window.addEventListener('keyup', handleKeysUpCapture, true)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    if (mounting) {
      // 官方 `SongSelect.criteriaChanged`（`SongSelect.cs:874-885`）：`showLoadingImmediately = !isSelectionValid`——没有可恢复的上一次选中 ⇒ 立即（延迟 0），
      // 否则 250 ms 之后仍没读完才显示（读得快就一次都不闪）。
      listLoadingGate.begin(initialSelection === null)
      refresh().catch(ignoreReportedStorageFailure)
      refreshFavorites().catch(ignoreReportedStorageFailure)
      loadScores().catch(ignoreReportedStorageFailure)
    } else {
      refreshOnResume()
    }
    window.addEventListener('keydown', handleModHotkey)
    window.addEventListener('keydown', handleLibraryHotkey)
    window.addEventListener('keydown', handleFooterHotkey, true)
    // 43l：搜索框常驻焦点的几个收回时机（T2 / T3 / T4，说明见 `handleWindowClickCapture` 一节）。T4 必须是最后一个注册的冒泡 keydown 监听。
    window.addEventListener('click', handleWindowClickCapture, true)
    window.addEventListener(DROPDOWN_COMMIT_EVENT, handleWindowDropdownCommit, true)
    window.addEventListener('keydown', handleSongSelectKeydown, true)
    window.addEventListener('keyup', handleSongSelectKeyup, true)
    window.addEventListener('blur', handleSongSelectWindowBlur)
    window.addEventListener('pointerup', handleRandomWindowPointerUp)
    window.addEventListener('pointermove', handleCarouselPointerMove, { passive: true })
    // 43m-b：右键绝对滚动（窗口捕获，先于面板里子元素的 `stopPropagation`；`pointermove` 在上一行，`blur` 在 `handleSongSelectWindowBlur`）。
    window.addEventListener('pointerdown', handleAbsoluteScrollPointerDown, true)
    window.addEventListener('pointerup', handleAbsoluteScrollPointerUp, true)
    window.addEventListener('pointercancel', handleAbsoluteScrollPointerCancel, true)
    window.addEventListener('contextmenu', handleAbsoluteScrollContextMenu, true)
    // 43q：按住揭示（窗口捕获，同右键绝对滚动的注册方式）。
    window.addEventListener('pointerdown', handleRevealPointerDown, true)
    window.addEventListener('pointermove', handleRevealPointerMove, { passive: true })
    window.addEventListener('pointerup', endReveal, true)
    window.addEventListener('pointercancel', endReveal, true)
    // 模糊开关就是设置项 `songSelectBackgroundBlur`（设置页的开关与这个测试钩子写的是同一个键）。
    const offBlurSetting = subscribeSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur, (enabled) => {
      backgroundBlurEnabled = enabled
    })
    const offBlurTestHook = __OW_TEST_HOOKS__
      ? registerHook('__owSetSongSelectBackgroundBlur', (enabled: boolean) => {
          setSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur, enabled)
        })
      : () => undefined
    const offModHotkeyStyle = subscribeSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle, (style) => {
      modHotkeyStyle = style
    })
    const offModSearchStartsActive = subscribeSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive, (value) => {
      modSearchStartsActive = value
    })
    offBlurHook = () => {
      offBlurSetting()
      offBlurTestHook()
      offModHotkeyStyle()
      offModSearchStartsActive()
    }
    window.addEventListener('keydown', handleWindowKeydownForward)

    // **核实方证伪第二轮 #1**：`App.svelte` 的 `handleStart`/`handleWatch` 进入游玩时改用
    // `jukebox.pause()`（保留当前曲目/播放位置，不再 `stop()`）——退出游玩回到选歌页时（本组件
    // 重新挂载，`selected` 重置为 `null`），这里补上"继续播放"这一半：不是用户手动暂停过的话，
    // 从暂停处自动续播，不拉回预览起点（`ensurePlaying()` 头注释引用的官方注释原文）。
    //
    // **43s：按进入方式处理（官方 `SongSelect.cs`，`pinned-b11b274d`）**——两条都只碰点唱机**此刻的当前曲目**，不读 `selected` /
    // `sortedRows`，所以不依赖选中恢复完成：恢复卡住也不会静默（裁定第 5 条）。
    //  - `'resume'`（游玩 / 结算退回来，`OnResuming` `:671-689`）：`onArrivingAtScreen()` 里的 `Beatmap.BindValueChanged(.., true)` 先跑一次
    //    `ensurePlayingSelected()`（`:737`、`:740-747`），随后无条件 `music.ResetTrackAdjustments(); music.Play(requestedByUser: true)`
    //    （`:682-687`）：`requestedByUser` 为真 ⇒ 清掉 `UserPauseRequested`（`MusicController.cs:179-180`）；`restart` 缺省为假 ⇒ 只在没在播时
    //    `StartAsync()`，从当前位置接着播（`:182-185`）。对应 `jukebox.resume(true)`。
    //  - `'enter'`（主菜单推进来，`OnEntering` `:663-669`）：只有 `onArrivingAtScreen()`，即上面那次 `ensurePlayingSelected()`。官方每次进入都是新的
    //    `SoloSongSelect`（`MainMenu.cs:486` `this.Push(new SoloSongSelect())`），`lastTrack` 是实例字段、初值为空（`SongSelect.cs:483`）⇒
    //    `isNewTrack` 恒真（`:496`）；音轨在跑什么都不做，没在跑就 `music.Play(isNewTrack)` = `Play(restart: true)`（`:498-504`），从
    //    `RestartPoint`（预览点，`:534-535` `PrepareTrackForPreview(true)`）重开，**用户暂停过也照样播**（`UserPauseRequested` 不参与，因为 `isNewTrack`）。
    //    这里：点唱机有当前曲目、没在播、也没有在飞的开播请求（快照 `playing` 与 `startPending` 都为假）⇒ `jukebox.play(currentTrack.id)`，
    //    从预览点重开；否则什么都不做。没有当前曲目由选中逻辑接手（`runEmptySelectionFallback` / `selectRow`）。
    //    ⚠️ 登记的偏离（leader 2026-10-15「裁定订正」第 2 条）：`jukebox.play(id)` 会清掉用户暂停（`jukebox.ts` `play()`），官方这里 `requestedByUser`
    //    为假、不清。理由：官方只在「音轨停着、又选中同一首」时才读这个标记（`:498`），而这里调用之后音轨就在播了，标记不再有读者。
    // 「点唱机手里是旧曲目」这种状态由 `start()` 先选中（官方 `SelectAndRun`）在源头消除（D166），不在这里补救。
    // D170（官方 `onArrivingAtScreen` 的 `DuckMomentarily`，`SongSelect.cs:721-732`）：音乐没在播时，总线先压到 0 再渐回，要在下面开播之前。
    jukebox.duckForArrival()
    // 129：恢复同一个实例就是官方 `OnResuming`（`:682-687`），与「新挂载、但是从游玩回来」（`arrival === 'resume'`）同一条。
    if (!mounting || arrival === 'resume') {
      jukebox.resume(true)
    } else {
      const current = jukebox.currentTrack
      const snapshot = jukebox.getSnapshot()
      if (current && !snapshot.playing && !snapshot.startPending) jukebox.play(current.id, 'screen') // 官方 `Play(restart: true)` 回预览点；`play(id)` 缺省是 0:00（主动点歌）
    }
    // **核实方证伪第二轮 #2**：反方向同步——点唱机换曲时选歌页的选中行跟着变。
    unsubscribeJukebox = jukebox.subscribe(syncSelectedFromJukebox)
  }

  /** 129：恢复时刷新游玩 / 结算期间可能变了的东西（官方 `OnResuming` 的 `ensureGlobalBeatmapValid()` 与 `detailsArea.Refresh()`，`SongSelect.cs:677-679`）：
   *  本地成绩（刚打的一局落了库）、已游玩记录（结算页重试会再记一次）；App 记的「刚打的那份难度」与全局选中不是同一份时（例如从排行榜点开另一条成绩）选回它。
   *  谱面集（库的索引）这里不重读：设置页的维护动作改了库时，`onLocalLibraryChangedBySettings` 的订阅不随挂起撤掉（它是组件级的 `$effect`），
   *  挂起期间就已经照新的读了，回到前台时列表已经是新的。已游玩 / 隐藏记录没变时不换对象，列表不重算。 */
  function refreshOnResume(): void {
    // 官方 `ensureGlobalBeatmapValid` 首行 `performDebounceSelection()`（`SongSelect.cs:593`）：挂起前、挂起中排着的轮播选中此刻落定（例如开局时「已游玩」筛掉了刚打的这一份，
    // 筛选只剩一个集合，`attemptSelectSingleFilteredResult` 把轮播换了过去，`BeatmapCarousel.cs:519-565`）。在点唱机恢复播放之前：官方先换全局谱面、再 `music.Play`（`:677-687`）。
    const held = heldPending
    heldPending = null
    if (held) forceGlobal(held)
    loadScores().catch(ignoreReportedStorageFailure)
    void (async () => {
      const [hidden, played] = await Promise.all([loadHiddenMd5s(hiddenDifficultiesStore), loadLastPlayedMap(lastPlayedStore)])
      if (hidden.size !== hiddenMd5s.size || [...hidden].some((md5) => !hiddenMd5s.has(md5))) hiddenMd5s = hidden
      if (played.size !== lastPlayedMap.size || [...played].some(([md5, at]) => lastPlayedMap.get(md5) !== at)) lastPlayedMap = played
    })().catch(ignoreReportedStorageFailure)
  }

  // 129：在前台 ⇒ 到达；挂起或卸载 ⇒ 离开。全局监听、订阅、点唱机的到达处理都挂在这一对上，不在别处按「挂起了没有」特判。
  $effect(() => {
    if (suspended) return
    untrack(arriveAtScreen)
    return leaveScreen
  })

  /** 120 / B-04、129：离开屏幕的收尾（摘全局监听、取消待决帧、撤点唱机订阅、停交互手势）。挂起（进游玩：淡出一开始就收尾，淡出的这 300 ms 它只是一张画面）与卸载都走这里，
   *  恢复时 `arriveAtScreen` 重新挂上。星级订阅跟着 `suspended` 在它自己的 effect 里撤（与行滚出可见范围同一条路径）。 */
  function leaveScreen(): void {
    // 不再 `previewPlayer.stop()`——预览播放已经全部交给 `jukebox`（核实方证伪 #2），而点唱机
    // 状态是跨屏共享的单例，离开选歌页（例如去设置页）不应该打断它（draft §2.3/story 24）。
    window.removeEventListener('keydown', handleModHotkey)
    window.removeEventListener('keydown', handleLibraryHotkey)
    window.removeEventListener('keydown', handleFooterHotkey, true)
    window.removeEventListener('click', handleWindowClickCapture, true)
    window.removeEventListener(DROPDOWN_COMMIT_EVENT, handleWindowDropdownCommit, true)
    window.removeEventListener('keydown', handleWindowKeydownForward)
    window.removeEventListener('keydown', handleSongSelectKeydown, true)
    window.removeEventListener('keyup', handleSongSelectKeyup, true)
    window.removeEventListener('blur', handleSongSelectWindowBlur)
    window.removeEventListener('keydown', handleKeysDownCapture, true)
    window.removeEventListener('keyup', handleKeysUpCapture, true)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    // 43m-c（裁定第 3 条）：卸载时取消待决的帧请求，**不 flush**（官方离开屏幕丢弃待决项）。放在收监听之后，没有额外的键会再进来。
    // 129：挂起时待决项留着（`heldPending`），恢复时落定；卸载时随实例一起丢。
    heldPending = selectionLoop.pending ?? heldPending
    selectionLoop.dispose()
    if (traversalFrame !== 0) cancelAnimationFrame(traversalFrame)
    window.removeEventListener('pointerup', handleRandomWindowPointerUp)
    window.removeEventListener('pointermove', handleCarouselPointerMove)
    window.removeEventListener('pointerdown', handleAbsoluteScrollPointerDown, true)
    window.removeEventListener('pointerup', handleAbsoluteScrollPointerUp, true)
    window.removeEventListener('pointercancel', handleAbsoluteScrollPointerCancel, true)
    window.removeEventListener('contextmenu', handleAbsoluteScrollContextMenu, true)
    window.removeEventListener('pointerdown', handleRevealPointerDown, true)
    window.removeEventListener('pointermove', handleRevealPointerMove)
    window.removeEventListener('pointerup', endReveal, true)
    window.removeEventListener('pointercancel', endReveal, true)
    offBlurHook?.()
    endReveal()
    endAbsoluteScroll('teardown')
    stopScrollAnimation()
    unsubscribeJukebox?.()
    // 16b S4：星级结果缓存现在是全局的，而本组件的跟随器随组件一起丢弃——离开前把还没开始的排队请求摘掉，别在过渡屏已经挂上之后
    // 还替一个看不见的列表去抢难度 worker（官方 `PanelBeatmap` 被回收时同样取消，`PanelBeatmap.cs:233-238`）。已经算完写进缓存的结果留着，过渡屏命中它。
    listLoadingGate.dispose()
    window.clearTimeout(listUndimTimer)
  }
  onDestroy(() => {
    for (const subscription of starSubscriptions.values()) subscription.unsubscribe()
    starSubscriptions.clear()
    starInitialByKey.clear()
    starRequesterRowKeys.clear()
    // 星级滚动的逐帧刷新：卸载后不再排下一帧（滚动中途卸载时否则还会空跑到滚完）。
    if (rollFrame !== 0) cancelAnimationFrame(rollFrame)
    rollFrame = 0
    // D162 的测试钩子与本组件的 loader 同生命周期：卸载时撤掉，且只撤自己挂的那一份。
    if (__OW_TEST_HOOKS__ && loaderHooks.__ow43oRawBeatmapCache === rawBeatmapCacheHook) delete loaderHooks.__ow43oRawBeatmapCache
  })

  // 120 / B-04、129：挂起与恢复的淡出淡入（官方 `SongSelect.cs:691-695` `OnSuspending` → `this.FadeOut(fade_duration = 300, OutQuint)`（`:79`）；
  // `:671-689` `OnResuming` → `this.FadeIn(fade_duration, OutQuint)`）。两者都从根节点此刻的不透明度起（官方 `FadeOut` / `FadeIn` 相对当前值：淡出没走完就回来，从半路淡回）。
  // 根节点按 OutQuint 闭式取样的关键帧（逐 1/30 取样，不用三次贝塞尔近似）；楔形 / 筛选栏 / 页脚的收起与重新进场（`onLeavingScreen` / `onArrivingAtScreen` 的 `Hide()` / `Show()`）在样式里（`.is-exiting` 换进出场动画）。
  // 挂载那一次不淡入（官方 `OnEntering` 是 `this.FadeIn()`，瞬时）。
  // 177：挂起 / 恢复分三步，每一步只碰需要的东西，整棵子树（约 500 个元素）的样式重算与重绘不落在露面那一帧（远端 trace 与读数见 `close-2026-11-14/c-reshow.md`）：
  //   1. 挂起（`suspended` 立起）：`receding`（`.is-exiting` 的收起动画、`aria-hidden`、键盘焦点移出并挡在外面）+ `unhittable`（`pointer-events: none`）+ 淡出；
  //   2. 淡出走完：`dormant`——子树里还在跑的动画逐个 `pause()`（不改类名、不产生样式失效）、背景从视差驱动上摘下
  //      （官方被 suspend 的屏淡到 0 之后不 present、不 Update：游玩期间子树里没有动画、绘制与样式失效，没有持续成本）；
  //      204：淡出的终点是 `DORMANT_OPACITY` 而不是 0，子元素不再跟着 `visibility: hidden`（只有根节点自己 hidden，见样式里的 `.is-dormant`；理由见该常量）；
  //   3. 恢复（`suspended` 落下，且盖在上面的退场已走完）：下一帧「醒来」——撤 `dormant` 与 `unhittable`、动画 `play()`（此时根节点仍停在 `DORMANT_OPACITY`，
  //      `pointer-events` 这个继承属性带来的整树样式重算落在这一帧）；
  //      再下一帧「露面」——撤 `receding`、起淡入。原先 `visibility: hidden` 与 `inert` 在露面那一帧一起撤掉，那一帧整树样式重算 10–32 ms、整页重绘 15–22 ms，淡入晚 3–5 帧才起步。
  // 恢复时等盖在上面的退场走完（`covered`）再走第 3 步。
  // 与官方的差别：官方两者同时（结算页 `OnExiting` 淡出 100 ms，选歌页 `OnResuming` 淡入 300 ms），本仓选歌页的淡入晚起步 100 ms 加两帧。全局监听与点唱机在 `suspended` 落下的那一刻就已经恢复（上面的到达 effect）。
  // 起点不读计算样式（读了会在按键处理里强制整页样式重算）：按上一段淡出 / 淡入自己的时刻用同一条闭式算出此刻的不透明度。
  /** 204：挂起期间根节点停在这个不透明度上，而不是 0；子元素也不跟着 `visibility: hidden`。
   *  Chromium 的合成器只给「画得出来」的内容留光栅分块：`visibility: hidden` 不画，不透明度正好为 0 的层（带不带 `will-change: opacity` 都一样）不光栅，
   *  分块随之丢掉；露面那一刻整页分块一齐变成「画这一帧必需」，GPU 进程主线程一口气光栅 80–170 ms（DPR 2），这期间出不了帧（197 / 204 远端 trace，`close-2026-11-14/c-reveal.md`）。
   *  官方被 suspend 的屏淡到 0 之后不 present，但画好的纹理留着，回来没有重建成本（`SongSelect.cs:671-689`）；这里用一个仍算「看得见」的不透明度把分块留住。
   *  取值 < 0.5 / 255：选歌页叠在别的屏上面时，任一像素的变化不到 8 位色深的半级，四舍五入后画面不变。不接指针、焦点与读屏由 `unhittable` / `receding` 管。 */
  const DORMANT_OPACITY = 0.0019
  let stackAnimation: Animation | null = null
  let stackFade = { from: 1, to: 1 }
  let resumeFrame = 0
  /** 177：`dormant` 时暂停的动画（只收当时在跑的；退场那几条 `fill: forwards` 的已经结束，`play()` 会让它们重播）。 */
  let pausedForDormant: Animation[] = []
  const outQuintAt = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 5
  function rootOpacityNow(): number {
    if (dormant) return DORMANT_OPACITY
    const t = Number(stackAnimation?.currentTime ?? SONG_SELECT_EXIT_MS)
    return stackFade.from + (stackFade.to - stackFade.from) * outQuintAt(t / SONG_SELECT_EXIT_MS)
  }
  function fadeRoot(el: HTMLElement, from: number, to: number): Animation {
    stackAnimation?.cancel()
    const frames: Keyframe[] = []
    for (let i = 0; i <= 30; i++) frames.push({ offset: i / 30, opacity: from + (to - from) * outQuintAt(i / 30) })
    const animation = el.animate(frames, { duration: SONG_SELECT_EXIT_MS, fill: to < 1 ? 'forwards' : 'none' })
    stackAnimation = animation
    stackFade = { from, to }
    return animation
  }
  $effect(() => {
    // 251 / B-04：按了开始、谱面还在读（`departing`）就按挂起走——官方这一帧已经挂起（见 `departing` 的注释）。
    const isSuspended = suspended || departing
    const isCovered = covered
    const el = rootEl
    if (!el) return
    untrack(() => {
      if (isSuspended || isCovered) {
        cancelAnimationFrame(resumeFrame)
        resumeFrame = 0
      }
      if (isSuspended) {
        if (receding && stackFade.to === DORMANT_OPACITY) {
          // 已经在淡出 / 已经藏起（恢复还没到露面就又被挂起；按开始之后读完谱面、`suspended` 接手）。
          // 251：按了开始、淡出已走完（谱面读得慢）时点工具栏「主菜单」：没有淡出会再走完，直接交给 `App` 卸载。
          if (exitingStack && dormant) onExited?.()
          return
        }
        receding = true
        unhittable = true
        releaseFocusWithin(el)
        // 251 / B-N1：挂起时非选中面板向右让开（官方 `OnSuspending` 设 `VisuallyFocusSelected`，`SongSelect.cs:693`）；退出栈（回主菜单）不设（`OnExiting`，`:701-706`）。
        if (!exitingStack) setFocusSelected(true)
        const animation = fadeRoot(el, rootOpacityNow(), DORMANT_OPACITY)
        animation.finished.then(
          () => {
            if (stackAnimation !== animation) return
            // 245：淡出可能恰好在恢复的两帧之间走完（`wake()` 已经跑过、露面那一帧还没到）。此时不能再立 `dormant`：没有人会再撤它，
            // 选歌页会带着 `is-dormant`（hidden、不接指针）一直藏着。恢复已经开始（既不挂起也不被盖）就让露面那一帧接手：它从此刻的不透明度（淡出终点）起淡入。
            if (!suspended && !departing && !covered) return
            pausedForDormant = el.getAnimations({ subtree: true }).filter((a) => a !== animation && a.playState === 'running')
            for (const a of pausedForDormant) a.pause()
            // 251 / B-N1：淡到看不见就不再推进让开的位移（官方被 suspend 的屏淡到 0 之后不 Update），停在此刻（约 262 单位），恢复时从这里滑回。
            stopFocusLoop()
            const box = getComputedStyle(el)
            dormantSize = { width: box.width, height: box.height }
            dormant = true
            // 204：停住的不透明度交给样式（`.is-exiting` 的 `opacity`，与 `DORMANT_OPACITY` 同值），不靠淡出动画的 `fill: forwards` 撑着：
            // 根节点 `visibility: hidden`（`.is-dormant`）时，靠动画撑着的那一版远端暖档仍有 50 ms 空档，样式给的那一版没有（`close-2026-11-14/c-reveal.md`）。
            animation.cancel()
            // 251 / A-04：退出栈的淡出走完，交给 `App.svelte` 卸载。
            if (exitingStack) onExited?.()
          },
          () => {},
        )
      } else if (receding && !isCovered && resumeFrame === 0) {
        resumeFrame = requestAnimationFrame(() => {
          wake()
          resumeFrame = requestAnimationFrame(() => {
            resumeFrame = 0
            const from = rootOpacityNow()
            receding = false
            fadeRoot(el, from, 1)
            // 251 / B-N1：与淡入同一帧，非选中面板从让开的位置滑回（官方 `onArrivingAtScreen` 设回 false，`SongSelect.cs:717`）。
            setFocusSelected(false)
          })
        })
      }
    })
  })
  onDestroy(() => cancelAnimationFrame(resumeFrame))

  // ---- 251 / B-N1：挂起时非选中面板向右让开（官方 `BeatmapCarousel.cs:753-770`） ----------------------------------------
  // `VisuallyFocusSelected` 为真时 `selectionFocusOffset` 每帧 `DampContinuously(…, 300, 100, Elapsed)`（半衰期 100 ms 逼近 300 单位），为假时逼近 0；
  // 非选中面板的 X 加上它（`GetPanelXOffset`），选中的难度面板不加。本仓把它加进面板 `transform` 的横向分量（`panelTransform`），与弧形偏移同一处。
  const FOCUS_OFFSET_UNITS = 300
  const FOCUS_HALF_LIFE_MS = 100
  /** 此刻的让开量（单位）。只在挂起 / 恢复的那几百毫秒里变；静止时 0，不产生任何写入。 */
  let focusOffsetUnits = $state(0)
  let focusTarget = 0
  let focusFrame = 0
  let focusLast = 0
  function stepFocus(now: number): void {
    focusFrame = 0
    const elapsed = Math.max(0, now - focusLast)
    focusLast = now
    let next = dampContinuously(focusOffsetUnits, focusTarget, FOCUS_HALF_LIFE_MS, elapsed)
    if (Math.abs(next - focusTarget) < 0.01) next = focusTarget
    focusOffsetUnits = next
    if (next !== focusTarget) focusFrame = requestAnimationFrame(stepFocus)
  }
  function setFocusSelected(on: boolean): void {
    focusTarget = on ? FOCUS_OFFSET_UNITS : 0
    if (focusFrame !== 0 || focusOffsetUnits === focusTarget) return
    // 起点取这一刻（与 rAF 时间戳同一时间基），同 `ensureDampingLoop`。
    focusLast = performance.now()
    focusFrame = requestAnimationFrame(stepFocus)
  }
  function stopFocusLoop(): void {
    cancelAnimationFrame(focusFrame)
    focusFrame = 0
  }
  onDestroy(stopFocusLoop)
  onDestroy(() => stackAnimation?.cancel())

  /** 177：恢复的第一步（露面前一帧）：接指针、动画接着走、背景挂回视差。根节点仍停在 `DORMANT_OPACITY`。 */
  function wake(): void {
    for (const a of pausedForDormant) if (a.playState === 'paused') a.play()
    pausedForDormant = []
    dormant = false
    dormantSize = null
    unhittable = false
  }

  // 227：冻住的宽高会撑着 `.screen-fit` 的单格网格（显式宽高算进网格轨道的内容贡献），窗口缩小之后游玩屏 / 过渡屏跟着被撑得比窗口宽（HUD 右缘与回放面板落到窗口之外）。
  // 所以窗口尺寸一变就放开、等一次布局后按新的格子重新冻住（`contain: strict` 的尺寸隔离让它不贡献内容尺寸，放开后格子由别的屏定）。
  // 只在 `dormant` 时有事；工具栏滑动造成的舞台尺寸变化不是窗口尺寸变化，不走这里（那正是要冻住的）。
  $effect(() => {
    void viewportW
    void viewportH
    if (!untrack(() => dormantSize)) return
    untrack(() => {
      dormantSize = null
      void tick().then(() => {
        if (!dormant || !rootEl || dormantSize) return
        const box = getComputedStyle(rootEl)
        dormantSize = { width: box.width, height: box.height }
      })
    })
  })

  /** 177：退在后面时不让键盘焦点留在本屏里（原先由根节点的 `inert` 管）：挂起那一刻焦点在本屏里就移走。 */
  function releaseFocusWithin(root: HTMLElement): void {
    const active = document.activeElement
    if (active instanceof HTMLElement && root.contains(active)) active.blur()
  }
  /** 177：退在后面时焦点又进了本屏（Tab 走进来、本屏自己的代码去聚焦搜索框）：送回原处（在本屏外时），否则移走。 */
  function holdFocusOutWhileReceding(event: FocusEvent): void {
    if (!receding) return
    const from = event.relatedTarget
    if (from instanceof HTMLElement && rootEl && !rootEl.contains(from)) from.focus({ preventScroll: true })
    else if (event.target instanceof HTMLElement) event.target.blur()
  }

  let fileInput: HTMLInputElement | undefined = $state()
  let directoryInput: HTMLInputElement | undefined = $state()
  let clearScoreTarget = $state<{ version: string; ids: string[]; store: ScoreStore } | null>(null)

  /** 43d R6a（第 9 条）：开始条件此前有两份且已经分叉——`startSelected()` 的守卫不看
   *  `deleteTarget`/`clearScoreTarget`，而 logo 的 `disabled` 看。对话框开着时点 logo 走
   *  `startSelected()` 会被守卫放行（它看不见对话框），只是按钮恰好是 disabled 才没出事；
   *  任一处漏改就会变成真的能点。现在两处都取这一个 `$derived`（并集，即"任一条成立就
   *  不能开始"）。声明放在这里而不是开头：`deleteTarget`/`clearScoreTarget` 在这几行才出现，
   *  而它的两个消费方（`startSelected()`、logo 的 `disabled`）都在此之后。 */
  const canStartSelected = $derived(!(loading || !carouselSelected || starting || footerPanel !== null || deleteTarget !== null || clearScoreTarget !== null))

  // ---- 43l（D104）：搜索框常驻焦点 ----------------------------------------------------------------
  //
  // 官方：搜索框 `HoldFocus = true`（`FilterControl.cs:132`），框架每帧在没有焦点持有者时把焦点交还给它（`InputManager.cs:506-507,1085-1098`），
  // 所以「点了别的东西、关了浮层」之后键入照样进搜索框。DOM 没有每帧仲裁，设计与规则见 `songSelectSearchFocus.ts` 头注释与
  // `.scratch/rebuild/lane-reports-2026-10-01/43l-evidence/phase1-design.md` §4：入口（T1）、鼠标点击落定（T2）、选择框 `change`（T3）、
  // 键入转发（T4）、页脚面板关闭（下面 `closeFooterPanel`）这几个离散时机把焦点放回搜索框，绝不监听 `focusout` 去拉焦点（会废掉 Tab）。

  function coarsePointer(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  }

  // 133：确认框、设置抽屉、点唱机浮层「开没开」读外壳的状态（`modalOverlay.ts` 的 `modalOverlayOpen()`），不再探 DOM 节点：
  // 118 让收起中的确认框仍挂在 DOM 上、123 让设置抽屉常驻挂载，探节点各被打破过一次；状态在开关翻转的那一刻变，收起动画不算。

  /** 页脚面板、确认框、壳层浮层任一开着：此时搜索框被 `inert` 盖住或被官方的 `BlockNonPositionalInput` 挡住，不收回焦点、不转发键。 */
  function overlayOpen(): boolean {
    return footerPanel !== null || blockingOverlayOpen()
  }

  /** 43m：独占输入的浮层（确认框、壳层浮层）——页脚面板不算，它在键盘守卫里有自己的一张表（`gateSongSelectKey`）。`overlayOpen()` 是它加上页脚面板，只此一份。 */
  function blockingOverlayOpen(): boolean {
    return (
      deleteTarget !== null ||
      clearScoreTarget !== null ||
      modalOverlayOpen()
    )
  }

  function searchAvailable(): boolean {
    return !!searchInput && searchInput.isConnected && !controlsDisabled
  }

  /** 把焦点放进搜索框并标成静息焦点（不画环）。拿不到（空库、粗指针、被 inert 盖住）返回 false，标记随之撤回。 */
  function focusSearchResting(): boolean {
    const input = searchInput
    if (!input || !input.isConnected || controlsDisabled || coarsePointer()) return false
    restingFocus = true
    input.focus({ preventScroll: true })
    if (document.activeElement !== input) {
      restingFocus = false
      return false
    }
    return true
  }

  /** T1：控件第一次可用时聚焦一次。焦点已经在别的可聚焦元素上（玩家在加载期间点了别处）就不抢。 */
  let entryFocusDone = false
  $effect(() => {
    if (controlsDisabled || !searchInput) return
    if (entryFocusDone) return
    entryFocusDone = true
    // 261 / F-04：放到下一帧的 rAF 里聚焦（那一帧还没画）：`focus()` 要先把样式算到最新，原先在 DOM 更新之后的微任务里做，新文档首进时落在挂载轮播的那次脚本中途。
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body && active !== document.documentElement) return
      if (overlayOpen()) return
      focusSearchResting()
    })
  })

  /** 确认框（删除谱面集 / 清空成绩）关掉之后把焦点交还搜索框：`ConfirmDialog` 的 `returnFocus`，DOM 撤掉之后调用。
   *  焦点已经落在别处、或别的浮层还开着，就不抢。打开时焦点落在哪颗按钮、框内怎么循环，由 `ConfirmDialog.svelte` 自己管。
   *  官方：`DialogOverlay` 是 `BlockNonPositionalInput`（`DialogOverlay.cs:114`），关掉后焦点回到搜索框（43l）。 */
  function returnFocusToSearch(): void {
    const active = document.activeElement
    if (active && active !== document.body && active !== document.documentElement) return
    if (!overlayOpen()) focusSearchResting()
  }

  /** 一次事件的目标在不在选歌页里：`document.body`（还没有任何元素持有焦点时键盘事件的落点），或根节点之内。 */
  function inSongSelectScope(target: EventTarget | null): boolean {
    if (target === document.body || target === document.documentElement || target === document) return true
    return target instanceof Node && !!rootEl && rootEl.contains(target)
  }

  /** H3（2a 审查裁定 2）：键盘事件的作用域。在 `inSongSelectScope` 之外，工具栏按钮算选歌页的（Enter、空格除外，交给按钮；规则在
   *  `screenKeyScope.ts`）。键盘路径（守卫的 `inScope`、T4 转发）用它；鼠标路径（`shouldRestoreAfterClick`、T3）仍用 `inSongSelectScope`。 */
  function keyInSongSelectScope(target: EventTarget | null, key: string): boolean {
    return keyInScreenScope(keyTargetPlaceOf(target, inSongSelectScope(target)), key)
  }

  function keyTargetKind(target: EventTarget | null) {
    return classifyKeyTarget(target instanceof HTMLElement ? target : null)
  }

  /** T2：窗口 `click` 捕获监听——面板里色块条等子元素的 `onclick` 会 `stopPropagation`，冒泡阶段收不到。点击落定（`setTimeout(0)`）之后才判断，
   *  这样别的处理器该改的状态（`defaultPrevented`、面板开关、面板关闭后还给页脚按钮的焦点）都已经定下来。 */
  function handleWindowClickCapture(event: MouseEvent): void {
    const target = event.target
    const pointerType = (event as PointerEvent).pointerType ?? ''
    window.setTimeout(() => {
      const active = document.activeElement
      const selection = window.getSelection()
      const restore = shouldRestoreAfterClick({
        searchAvailable: searchAvailable(),
        coarsePointer: coarsePointer(),
        overlayOpen: overlayOpen(),
        pointerType,
        targetInScope: inSongSelectScope(target),
        targetKind: keyTargetKind(target),
        targetIsSelect: target instanceof Element && target.closest('[data-dropdown-trigger]') !== null,
        defaultPrevented: event.defaultPrevented,
        hasTextSelection: !!selection && !selection.isCollapsed && selection.toString() !== '',
        focusIsBodyOrClicked:
          !active || active === document.body || active === document.documentElement || (target instanceof Node && active.contains(target)),
      })
      if (restore) focusSearchResting()
    }, 0)
  }

  /** T3：下拉用鼠标选好之后收回搜索框焦点（官方下拉不接焦点，选完焦点回到常驻的搜索框）。共用下拉（`src/shell/Dropdown.svelte`）在值真的变了时
   *  从触发器上冒一个 `dropdowncommit`，`detail.source` 区分鼠标 / 键盘：键盘选的（焦点本来就在触发器上、玩家在用键盘操作）不收回。
   *  原生 `<select>` 时代的 pointerdown / keydown 记号（弹层开着时页面收不到键）随原生下拉一起没了。 */
  function handleWindowDropdownCommit(event: Event): void {
    const target = event.target
    if ((event as CustomEvent<DropdownCommitDetail>).detail.source !== 'pointer' || !inSongSelectScope(target)) return
    window.setTimeout(() => {
      if (
        shouldRestoreAfterSelectChange({
          searchAvailable: searchAvailable(),
          coarsePointer: coarsePointer(),
          overlayOpen: overlayOpen(),
          openedByPointerWithoutKeys: true,
          changedTargetKind: keyTargetKind(target),
        })
      ) {
        focusSearchResting()
      }
    }, 0)
  }

  /** T4：键盘把焦点停在按钮 / 下拉 / 行上，或根本没有焦点（body）时，可打印键和 Backspace 把焦点挪进搜索框。
   *  **不 `preventDefault`**：同一次按键的字符由浏览器插进新焦点元素（P0 在 Chromium 实测首字符与 Backspace 都落进去，输入框、按钮、下拉、复选框、行、body 起点都一样）。
   *  最后一个注册的冒泡监听，这样前面的处理器已经把 `defaultPrevented` 设好。 */
  function handleWindowKeydownForward(event: KeyboardEvent): void {
    if (!screenHotkeysEnabled()) return
    const input = searchInput
    if (!input) return
    const target = event.target
    const forward = shouldForwardKey(
      { ...textKeyEventOf(event), defaultPrevented: event.defaultPrevented },
      {
        searchAvailable: searchAvailable(),
        coarsePointer: coarsePointer(),
        overlayOpen: overlayOpen(),
        targetInScope: keyInSongSelectScope(target, event.key),
        targetIsSearch: target === input,
        targetKind: keyTargetKind(target),
      },
    )
    if (!forward) return
    if (!focusSearchResting()) return
    // 官方光标永远在末尾（`SearchTextBox.cs:27-29`）；43m 起方向键、Home / End 已由选歌页的键盘入口接管并 `preventDefault`（搜索框里不再移动光标），
    // 这里仍只在选区折叠时把光标带到末尾，不毁掉玩家选好的文字。
    if (input.selectionStart === input.selectionEnd) input.setSelectionRange(input.value.length, input.value.length)
  }

  /** 页脚按钮这一次 `click` 是不是键盘激活的（规则与 P0 实测见 `openOriginOfClick`）。必须在面板状态改变之前调用：此刻按钮还是焦点元素。 */
  function originOfClick(event: MouseEvent, buttonTestId: string): OpenOrigin {
    const active = document.activeElement
    return openOriginOfClick(
      { detail: event.detail, pointerType: (event as PointerEvent).pointerType },
      !!active && active.getAttribute('data-testid') === buttonTestId,
    )
  }

  /** 最近一次打开页脚面板的来源（leader 裁定 2026-10-16 Q1）：只有键盘激活的才在关闭后把焦点还给那个按钮。 */
  let footerPanelOpenedBy: OpenOrigin = 'other'

  /** 关闭之后的焦点（Q1）：键盘激活打开的 ⇒ 还给页脚按钮；其他（鼠标 / 笔、程序）⇒ 搜索框。关闭方式不参与判断。
   *  搜索框拿不到焦点（粗指针等）时退回页脚按钮，与改动前一致。 */
  function focusAfterClose(origin: OpenOrigin, openerTestId: string): void {
    if (focusDestinationAfterClose(origin) === 'search' && focusSearchResting()) return
    document.querySelector<HTMLElement>(`[data-testid="${openerTestId}"]`)?.focus()
  }

  // 284：关面板之后的聚焦放到下一帧的 rAF 里（那一帧还没画）。`focus()` 要先把样式算到最新，在点击任务里做（Options 动作按钮点击 → 收面板 → 聚焦搜索框）
  // 要强制整页 236 个元素的样式重算 12.6 ms；官方的焦点仲裁在每帧的 `InputManager.Update` 里（`InputManager.cs:506-507,1085-1098`），不在点击的回调里。
  // 焦点最终落点不变；这一帧里面板已经 `inert`、焦点暂在 body 上（键入由 T4 转发进搜索框，与关面板后原本的状态一致）。
  // rAF 里重新核一遍前提：这一帧里又开了面板 / 对话框 / 开始游玩就让开，与 `closeFooterPanel` 里 `await tick()` 之后的判断同一份；多次关闭合成一次。
  let focusAfterCloseFrame = 0
  function focusAfterCloseNextFrame(origin: OpenOrigin, openerTestId: string): void {
    if (focusAfterCloseFrame !== 0) cancelAnimationFrame(focusAfterCloseFrame)
    focusAfterCloseFrame = requestAnimationFrame(() => {
      focusAfterCloseFrame = 0
      if (footerPanel !== null || deleteTarget !== null || clearScoreTarget !== null || starting) return
      focusAfterClose(origin, openerTestId)
    })
  }
  onDestroy(() => {
    if (focusAfterCloseFrame !== 0) cancelAnimationFrame(focusAfterCloseFrame)
    focusAfterCloseFrame = 0
  })

  async function closeFooterPanel(restoreFocus = true): Promise<void> {
    const previous = footerPanel
    const origin = footerPanelOpenedBy
    setFooterPanel(null)
    modSearchResting = false
    footerPanelOpenedBy = 'other'
    if (restoreFocus && previous) {
      await tick()
      // 关面板的同一刻去开了对话框 / 开始游玩（`footerOperation`、`requestClearSelectedScores`）：焦点归那一边处理。
      if (deleteTarget !== null || clearScoreTarget !== null || starting) return
      focusAfterCloseNextFrame(origin, FOOTER_PANEL_TESTIDS[previous].button)
    }
  }

  async function toggleFooterPanel(panel: Exclude<FooterPanel, null>, origin: OpenOrigin = 'other'): Promise<void> {
    if (footerPanel === panel) {
      await closeFooterPanel()
      return
    }
    setFooterPanel(panel)
    footerPanelOpenedBy = origin
    modSearchResting = false
    await tick()
    // D180：官方 Mods 浮层打开时 `setTextBoxFocus(textSearchStartsActive)`（`ModSelectOverlay.cs:536`，默认开）——设置为开，焦点进 Mods 搜索框（43u：搜索框常显，设置只管聚不聚焦）。
    if (panel === 'mods' && modsOpenFocusTarget(modSearchStartsActive) === 'search') {
      const box = document.querySelector<HTMLElement>('[data-testid="mod-panel-search"]')
      if (box) {
        modSearchResting = true
        box.focus({ preventScroll: true })
        if (document.activeElement !== box) modSearchResting = false
        return
      }
    }
    document.querySelector<HTMLElement>(`[data-testid="${FOOTER_PANEL_TESTIDS[panel].close}"]`)?.focus({ preventScroll: true })
  }

  /** 官方 `FooterButtonMods.cs:199-205`：右键（`MouseButton.Right`）触发
   *  `RequestDeselectAllMods`，与左键开关面板无关；按钮 disabled 时和左键一样不生效。
   *  `preventDefault()` 是必须的——不然会弹出浏览器自己的上下文菜单。 */
  function deselectAllModsFromFooter(event: MouseEvent): void {
    event.preventDefault()
    if (controlsDisabled) return
    setActiveMods([])
  }

  // ---- 43u：页脚浮层的进出、页脚联动、Mods 浮层的页脚内容 ----------------------------------------------------
  //
  // 官方 `ShearedOverlayContainer.PopIn / PopOut`（`ShearedOverlayContainer.cs:127-170`）经 `ScreenFooter.RegisterActiveOverlayContainer`（`ScreenFooter.cs:244-288`）
  // 把页脚换成浮层的版本：排在所属按钮之后的页脚按钮下沉隐藏、页脚换色相、浮层自己的页脚内容在 60 ms 后接上；关闭时（`clearActiveOverlayContainer`，`:290-329`）反过来。
  // `footerPanel` 是「逻辑上开着哪个」；这里再加几层状态，让 CSS 过渡有地方落脚：
  //   · `exiting`：面板刚关，DOM 还要多撑一段出场动效（`PANEL_EXIT_MS`），期间 `inert`，之后卸载；
  //   · `enteredPanel`：挂载之后、起始态提交一帧，才放行进场过渡（`is-open`）——CSS 过渡需要先有一帧起始态；
  //   · 页脚内容的三段（`modsFooterShown` → `modsFooterVisible` → `attributesCollapsed`），见下。
  type PanelName = Exclude<FooterPanel, null>
  /** 出场动效的最长一段：Mods 各列 500 ms（`ModSelectOverlay.cs:541`）；Options 缩放 500 ms（`OsuPopover.cs:68`）。 */
  const PANEL_EXIT_MS: Record<PanelName, number> = { mods: MOD_OVERLAY_MOTION.exitMs, options: 500 }
  /** 页脚内容在按钮被藏起之后再等 60 ms 才显示（`ScreenFooter.cs:282` `this.Delay(60).Schedule(() => content?.Show())`；Mods 按钮之后一定有被藏的按钮）。 */
  const FOOTER_CONTENT_DELAY_MS = 60
  let exiting = $state<Record<PanelName, boolean>>({ mods: false, options: false })
  let enteredPanel = $state<FooterPanel>(null)
  /** 进场动效走完（`data-motion="open"`）：Mods 取最晚一列的延迟 + 400 ms，Options 取缩放的 500 ms，各加一点余量。端到端用例据此等动效落定再读几何。 */
  let settled = $state<Record<PanelName, boolean>>({ mods: false, options: false })
  const settleTimers: Partial<Record<PanelName, ReturnType<typeof setTimeout>>> = {}
  /** 页脚内容已放行进场（`Show()` 已调）。 */
  let modsFooterShown = $state(false)
  /** 页脚内容完全可见（淡入的 400 ms 走完，官方 `Alpha == 1`，`ModSelectFooterContent.cs:156`）。 */
  let modsFooterVisible = $state(false)
  /** 谱面属性显示的折叠状态：初值为真（`BeatmapAttributesDisplay.cs:38`），页脚内容完全可见之后才跟随「是否叠放」（`ModSelectFooterContent.cs:156-158`）。 */
  let attributesCollapsed = $state(true)
  let attributesHovered = $state(false)
  /** 页脚内容元素（页脚内容在卸载前还要撑一段 200 ms 的出场过渡）。 */
  let footerContentPresent = $state(false)
  const exitTimers: Partial<Record<PanelName, ReturnType<typeof setTimeout>>> = {}
  let footerContentTimer: ReturnType<typeof setTimeout> | undefined
  let footerContentExitTimer: ReturnType<typeof setTimeout> | undefined

  /** 44 E15：Mods 浮层打开时每一列进场的那一刻各响一声（官方 `ModSelectOverlay.cs:513-531`）。本站的列 = 官方的列：预设列是第一列，之后每个未被过滤的 mod 类型一列；序号、延迟、方向都取
   *  `modColumnPlan`（`modOverlayMotion.ts` 的套法，49c 起预设列占序号 0、类型列从 1 起，序号 n 延迟 30·n ms，官方 `:497-499` 的 `delay` 同时给动画与声音用）。
   *  声像取该列卡片的横向中心在窗口里的位置（官方 `-1 + balance × 2`）。序号 > 5 的列官方只在列处于激活（可见）时才播（`:519`）；本站最多 1 + 5 列，序号到不了 6，这一条用不上。 */
  function playModColumnSounds(): void {
    void tick().then(() => {
      if (footerPanel !== 'mods') return
      const width = Math.max(1, window.innerWidth)
      const panOf = (els: readonly Element[]): number => {
        if (els.length === 0) return 0
        const centre = els.reduce((sum, el) => sum + el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2, 0) / els.length
        return Math.max(-1, Math.min(1, -1 + (centre / width) * 2))
      }
      for (const [column, plan] of [...modColumnPlan].sort((a, b) => a[1].rank - b[1].rank)) {
        const els =
          column === 'presets'
            ? [...document.querySelectorAll('[data-testid="mod-preset-column"]')]
            : [...document.querySelectorAll(`.ss-mod-chips [data-type="${column}"]`)]
        sounds.modColumn({ columnNumber: plan.rank, delayMs: plan.delayMs, pan: panOf(els) })
      }
    })
  }

  /** 面板开关的唯一入口：`footerPanel` 与这一组呈现状态在**同一个同步块**里改，模板的 `{#if}` 才不会在两次刷新之间把正在退场的面板卸掉再装回来。 */
  function setFooterPanel(panel: FooterPanel): void {
    const previous = footerPanel
    footerPanel = panel
    if (previous === panel) return
    // 44：Mods 浮层弹出没有专属样本、收起有（`ModSelectOverlay.cs:43-44`），弹出时各列各响一声（E15）；Options 是 `OsuPopover`，弹出、收起各一声（`OsuPopover.cs:64,74`，收起只在弹出过之后，这里 `previous` 非空即弹出过）。
    if (previous === 'mods') sounds.modOverlayPopOut()
    if (previous === 'options') sounds.popoverClose()
    if (panel === 'options') sounds.popoverOpen()
    if (panel === 'mods') playModColumnSounds()
    if (previous !== null) {
      exiting[previous] = true
      clearTimeout(exitTimers[previous])
      exitTimers[previous] = setTimeout(() => (exiting[previous] = false), PANEL_EXIT_MS[previous])
    }
    if (previous !== null) {
      clearTimeout(settleTimers[previous])
      settled[previous] = false
    }
    if (panel !== null) {
      clearTimeout(exitTimers[panel])
      exiting[panel] = false
      const settleMs = panel === 'mods' ? MOD_OVERLAY_MOTION.enterMs + MOD_OVERLAY_MOTION.columnStaggerMs * Math.max(0, modColumnPlan.size - 1) : 500
      settleTimers[panel] = setTimeout(() => {
        if (footerPanel === panel) settled[panel] = true
      }, settleMs + 80)
      void tick().then(() => {
        if (footerPanel !== panel) return
        // 读一次几何，把起始态提交给样式引擎；下一次状态更新才带着 `is-open` 进来，过渡才有起点。
        document.querySelector(`[data-testid="${FOOTER_PANEL_TESTIDS[panel].panel}"]`)?.getBoundingClientRect()
        enteredPanel = panel
      })
    } else {
      enteredPanel = null
    }
    clearTimeout(footerContentTimer)
    clearTimeout(footerContentExitTimer)
    modsFooterShown = false
    modsFooterVisible = false
    attributesCollapsed = true
    if (panel === 'mods') {
      footerContentPresent = true
      footerContentTimer = setTimeout(() => {
        if (footerPanel === 'mods') modsFooterShown = true
      }, FOOTER_CONTENT_DELAY_MS)
    } else if (previous === 'mods') {
      // 页脚内容隐藏：200 ms OutQuint 上移 20 并淡出，之后移除（`ModSelectFooterContent.cs:177-181`、`ScreenFooter.cs:297-298` `Hide(); Expire()`）。
      footerContentExitTimer = setTimeout(() => (footerContentPresent = false), 200)
    }
  }

  onDestroy(() => {
    for (const timer of Object.values(exitTimers)) clearTimeout(timer)
    for (const timer of Object.values(settleTimers)) clearTimeout(timer)
    clearTimeout(footerContentTimer)
    clearTimeout(footerContentExitTimer)
  })

  /** 页脚内容的进场过渡走完（`opacity` 的 `transitionend`）才算完全可见。 */
  function handleModsFooterTransitionEnd(event: TransitionEvent): void {
    if (event.target === event.currentTarget && event.propertyName === 'opacity' && modsFooterShown) modsFooterVisible = true
  }

  /** 折叠状态只在页脚内容完全可见之后才更新（官方 `Update()`：`if (Alpha == 1) beatmapAttributesDisplay.Collapsed.Value = DisplaysStackedVertically`）。 */
  $effect(() => {
    if (modsFooterVisible) attributesCollapsed = footerStacked
  })

  // ---- 49h：页脚 Mods 摘要条的溢出计数层 ----
  // 官方 `FooterButtonMods.Update()`（`FooterButtonMods.cs:264-275`）：有 mod 时，mod 显示（缩放后）宽于 65% 容器就 `overflowModCountDisplay.Show()`，否则 `Hide()`。
  // 这里量「文字自然宽度」对「裁剪盒内宽」：自然宽度取 Range 的包围盒（不受裁剪影响），内宽 = clientWidth 去掉左右内边距。盒子尺寸、文字、字体加载都会改变结果，
  // 所以挂 ResizeObserver，文字（已选 mod）变了由 effect 对 `activeMods` 的读取重跑。
  // 276：不在 effect 里当场量，只等观察器开始观察后的初次通知（规范的「初次观察」：本帧排版之后、绘制之前必回调一次，盒子尺寸非零时），
  // 第一帧画出来的就是量过的结果，照官方 `Update()` 读已经算好的 DrawWidth。当场量会在挂选歌页的那个点击任务中途逼整页排版（远端 21–37 ms）。
  // 文字变了 effect 重跑时观察器是新建的，同样会有一次初次通知。
  let modsSummaryBox = $state<HTMLElement | null>(null)
  let modsSummaryText = $state<HTMLElement | null>(null)
  let modsSummaryOverflow = $state(false)
  const modsCountShown = $derived(activeMods.length > 0 && modsSummaryOverflow)
  /** 官方 `ModSelectOverlayStrings.Mods(count).ToUpper()`（`FooterButtonMods.cs:340`）。 */
  const modsCountText = $derived(t(SongSelectStrings.modsCount, { count: activeMods.length }).toUpperCase())
  $effect(() => {
    const box = modsSummaryBox
    const text = modsSummaryText
    if (!box || !text) return
    void activeMods.join(' ')
    const measure = (): void => {
      const range = document.createRange()
      range.selectNodeContents(text)
      const style = getComputedStyle(box)
      const inner = box.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
      modsSummaryOverflow = range.getBoundingClientRect().width > inner + 0.5
    }
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  })

  /** Mods 按钮被 Unranked 徽标拉宽的增量（px）；`modsExtra` 是同一个量的 CSS 表达，这里要数值来判断叠放。 */
  const modsExtraPx = $derived(activeMods.length > 0 && modsUnranked ? layout.u * 5 + unrankedBadgeWidth : 0)
  /** 页脚内容区的左缘 = Mods 按钮的右缘（Random、Options 已被移出页脚流，`ScreenFooter.cs:256-269`；内容区是网格的第二列，`:94-101`）。 */
  const modsFooterContentLeftPx = $derived(layout.footerSlotX0Px + layout.footerButtonWidthPx + modsExtraPx)
  /** 叠放判定（`ModSelectFooterContent.cs:142-163`）：最后一个按钮（= 「全部取消」）的右缘 = 内容区左缘 + 水平内边距 20 + 按钮宽 200
   *  （`:49-52`、`ModSelectOverlay.cs:41`）；投影线 = 内容区右缘（视口右缘）− 640 单位。 */
  const footerStacked = $derived(displaysStackedVertically(modsFooterContentLeftPx + (20 + 200) * layout.u, viewportW, STACK_PROJECTION_UNITS * layout.u))

  /** `DeselectAllModsButton.cs:33-36`：已选 mod 里有非 System 类型的才可用。 */
  const deselectAllEnabled = $derived(isDeselectAllEnabled(activeMods, (acronym) => availableMods.find((m) => m.acronym === acronym)?.type))
  function deselectAllMods(): void {
    if (deselectAllEnabled) setActiveMods([])
  }

  /** 页脚谱面属性显示：星级随规则集与已选 mod 更新（跟随值，`liveStarRating`）；BPM = 谱面 BPM × 速率取整（`BeatmapAttributesDisplay.cs:155-157`）；
   *  难度属性是官方 `GetBeatmapAttributesForDisplay` 按规则集给的那几项，值是 mod 调整后的（与详情楔形同一份 `songSelectDisplayAttributes`）。 */
  const footerStar = $derived(globalSelected ? liveStarRating(globalSelected) : null)
  const footerBpm = $derived(selectedDetails?.bpmCommon != null ? roundBpm(selectedDetails.bpmCommon, clockRateForMods(activeMods)) : null)
  const footerAttributes = $derived(
    globalSelected && selectedStats ? songSelectDisplayAttributes(modRulesetForRow($playMode, globalSelected.diff.mode), globalSelected.diff, selectedStats, activeMods) : [],
  )

  /** 逐列进出场的计划：一个 mod 类型 = 一列（套法见规则表）。只数有可见卡片的列。 */
  const modColumnPlan = $derived(planModColumns(new Set<ModType>(filteredModDefs.map((m) => m.type))))

  /** 搜索词非空时第一个匹配项被预选（`ModSelectOverlay.cs:262-280`）：缩写或名称完全相等者优先，否则第一个可见的可选 mod。 */
  const modPreselected = $derived(preselectedAcronym(modSearchQuery.trim(), filteredModDefs))

  const formatBpmValue = (value: number): string => formatBpm(Math.round(value))
  /** 谱面属性显示：折叠且没有被悬停时右半不可见；不折叠或被悬停时展开（`BeatmapAttributesDisplay.cs:179-182`）。 */
  const attributesExpanded = $derived(!attributesCollapsed || attributesHovered)

  /** 排名信息与谱面属性显示换排布（并排 ↔ 叠放）时的 200 ms OutQuint 位移（官方 `contentFlow.LayoutDuration = 200; LayoutEasing = OutQuint`，`ModSelectFooterContent.cs:160-161`）。
   *  CSS 画不出「方向换了、子项各自滑到新位置」，做成 FLIP：换排布之前量各子项的位置，之后让它们从旧位置滑回来。 */
  let footerInfoEl = $state<HTMLElement | null>(null)
  let footerInfoBefore: Map<Element, DOMRect> | null = null
  $effect.pre(() => {
    void footerStacked
    const el = untrack(() => footerInfoEl)
    footerInfoBefore = el ? new Map([...el.children].map((child) => [child, child.getBoundingClientRect()])) : null
  })
  $effect(() => {
    void footerStacked
    const before = footerInfoBefore
    footerInfoBefore = null
    const el = untrack(() => footerInfoEl)
    if (!before || !el) return
    for (const child of el.children) {
      const from = before.get(child)
      if (!from) continue
      const to = child.getBoundingClientRect()
      const dx = from.left - to.left
      const dy = from.top - to.top
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
      animateNow(child, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
    }
  })

  /** Options 动作按钮的悬停高光与点击闪光，官方 `OsuButton`（`OsuButton.cs:136-162`）：
   *  · 悬停（`OnHover`，`:148-155`）：高光层先 40 ms 到 0.2、再 800 ms 到 0.1（`HoverLayerFinalAlpha`，`:146`），均 OutQuint；离开（`OnHoverLost`，`:158-162`）从当前值 800 ms OutQuint 淡出。
   *    离开那一段起点是「此刻的值」，CSS 做不到（动画结束时样式引擎不会补一段从动画终值起的过渡），所以悬停高光用 Web Animations 驱动 `::before` 的 `opacity`。
   *  · 点击（`OnClick`，`:136-142`）：可用的按钮 `flashLayer.FadeOutFromOne(800, OutQuint)`——闪光是 CSS 动画（`.is-flash::after`），这里在点击时重启它。 */
  const HIGHLIGHT_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)'
  function optionsButtonFeedback(node: HTMLElement): { destroy: () => void } {
    const buttonOf = (target: EventTarget | null): HTMLButtonElement | null => {
      const button = (target as Element | null)?.closest<HTMLButtonElement>('.ss-options-action') ?? null
      return button && !button.disabled ? button : null
    }
    const highlightOpacity = (button: HTMLElement): number => Number.parseFloat(getComputedStyle(button, '::before').opacity)
    const cancelHighlight = (button: HTMLElement): void => {
      for (const animation of button.getAnimations({ subtree: true })) {
        const effect = animation.effect as KeyframeEffect | null
        if (effect?.target === button && effect.pseudoElement === '::before') animation.cancel()
      }
    }
    const onOver = (event: PointerEvent): void => {
      const button = buttonOf(event.target)
      if (!button || button.contains(event.relatedTarget as Node | null)) return
      const from = highlightOpacity(button)
      cancelHighlight(button)
      animateNow(
        button,
        [
          { opacity: from, offset: 0, easing: HIGHLIGHT_EASING },
          { opacity: 0.2, offset: 40 / 840, easing: HIGHLIGHT_EASING },
          { opacity: 0.1, offset: 1 },
        ],
        { duration: 840, fill: 'forwards', pseudoElement: '::before' },
      )
    }
    const onOut = (event: PointerEvent): void => {
      const button = buttonOf(event.target)
      if (!button || button.contains(event.relatedTarget as Node | null)) return
      const from = highlightOpacity(button)
      cancelHighlight(button)
      animateNow(button, [{ opacity: from }, { opacity: 0 }], { duration: 800, easing: HIGHLIGHT_EASING, fill: 'forwards', pseudoElement: '::before' })
    }
    const onClick = (event: MouseEvent): void => {
      const button = buttonOf(event.target)
      if (!button) return
      button.classList.remove('is-flash')
      void button.offsetWidth
      button.classList.add('is-flash')
    }
    node.addEventListener('pointerover', onOver)
    node.addEventListener('pointerout', onOut)
    node.addEventListener('click', onClick)
    return {
      destroy: () => {
        node.removeEventListener('pointerover', onOver)
        node.removeEventListener('pointerout', onOut)
        node.removeEventListener('click', onClick)
      },
    }
  }

  /** Mods 浮层开着时的两个键（官方 `ModSelectOverlay.OnPressed`，`:582-631`）：
   *  `DeselectAllMods`（默认 Backspace）：搜索框没有焦点、定制区收起时触发页脚的「全部取消」，搜索框有焦点时只删字（`:601-610`）；
   *  `Select`（Enter 等）：搜索词为空 ⇒ 关闭浮层，非空 ⇒ 切换预选的 mod 并全选搜索词（`:612-631`）。
   *  官方两者都先 `if (e.Repeat) return false`（`:584-585`）；焦点在按钮 / 下拉 / 复选框上的 Enter 留给浏览器（原生激活），不抢。 */
  function handleModsOverlayKey(event: KeyboardEvent): boolean {
    if (event.repeat || event.isComposing || event.keyCode === 229) return false
    const key = physicalKeyFromKeyboardEvent(event)
    if (!key || event.metaKey) return false
    const overrides = getSetting(SETTINGS_SCHEMA.globalShortcutOverrides)
    const pressed = pressedKeysOf(heldKeys, key, event)
    const target = event.target
    const searchBoxFocused = target instanceof HTMLElement && target.dataset.testid === 'mod-panel-search'
    if (
      matchDeselectAllMods(resolveGlobalBindings('songSelect', overrides), pressed, key) &&
      deselectAllModsApplies({ footerPanel, searchBoxFocused, customisationCollapsed: !customisationExpanded })
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      deselectAllMods()
      return true
    }
    if (selectIsBound(resolveGlobalBindings('general', overrides), pressed, key)) {
      // 22f：定制区里的种子框是文本框，Enter 是它自己的提交（官方 `TextBox` 先吃掉 Enter，`ModSelectOverlay` 的 Select 到不了），不关浮层。
      if (!searchBoxFocused && (isNativeActivationTarget(gateTargetOf(target)) || target instanceof HTMLSelectElement || classifyKeyTarget(target as HTMLElement | null) === 'text')) return false
      event.preventDefault()
      event.stopImmediatePropagation()
      if (modSearchQuery === '') {
        void closeFooterPanel()
        return true
      }
      if (modPreselected !== null) {
        toggleModByAcronym(modPreselected)
        if (searchBoxFocused) (target as HTMLInputElement).select()
      }
      return true
    }
    return false
  }

  function handleFooterBack(): void {
    if (footerPanel !== null) { void closeFooterPanel(); return }
    onBack?.()
  }

  /** 守卫与 logo 的 `disabled` 取同一个 `canStartSelected`（理由见其声明处）。 */
  function startSelected(): void {
    const row = carouselSelected // 开局读轮播选中，也就是玩家此刻看到的高亮（官方 Select 键先 flush 再开局，flush 之后两者相同，`SongSelect.cs:787-791,1043-1044`）
    if (!row || !canStartSelected) return
    start(row).catch(ignoreReportedStorageFailure)
  }

  /** Options 弹层的「清空本地成绩」：与面板右键菜单同一个求法（`requestClearScores`），对象是全局选中的难度。此前这里取排行榜列出的成绩，
   *  「Selected Mods」开关打开时那是按 mods 过滤后的排行榜分区，只清了与当前 mod 组合完全相同的几条（49o）。 */
  function requestClearSelectedScores(): void {
    if (!globalSelected) return
    requestClearScores(globalSelected)
    void closeFooterPanel(false)
  }

  async function confirmClearSelectedScores(): Promise<void> {
    const target = clearScoreTarget
    clearScoreTarget = null
    if (!target) return
    await deleteScores(target.store, target.ids)
    await loadScores()
  }

  /** Options 里的操作：先收面板再执行。43l：收面板照 Q1 的来源规则放回焦点（`closeFooterPanel` 自己会在同一刻开了对话框 / 开始游玩时让开）。 */
  function footerOperation(operation: () => void): void {
    void closeFooterPanel()
    operation()
  }

  /** Official `FilterControl.AddToSearch` (`FilterControl.cs:355-363`), reached from
   *  `SongSelect.cs:1154` → `ISongSelect.AddToSearch`: append the plain text unless the current query
   *  already contains it, no field-quoting and no special-casing of quotes. */
  function addToSearch(text: string): void {
    if (!text.trim()) return
    if (searchQuery.includes(text)) return
    searchQuery = `${searchQuery.trim()} ${text}`.trim()
  }

  /** 官方 `FocusedTextBox.cs:79-97`（`ClearTextOnBackKey`，文本非空时 Back 只清空文本、
   *  返回 `true` 把 Back 吃掉）与 `ModSelectOverlay.cs:585-600` 的 Back 处理顺序：面板里的
   *  文本输入有内容时，Esc 先清空它，面板不关。输入框的值各自绑在一个 `$state` 上
   *  （`modSearchQuery`），清空那个状态就够，dom 值由 `bind:value` 同步。
   *
   *  只认**打开着的那个页脚面板里**的输入框：页面别处的文本框（例如选歌页搜索框）压根不在这条
   *  交互的射程内，按 Esc 时该走面板关闭/返回，不该被这里截胡。 */
  function clearFocusedTextInput(target: EventTarget | null): boolean {
    if (!footerPanel) return false
    if (!(target instanceof HTMLElement)) return false
    const panel = target.closest(`[data-testid="${FOOTER_PANEL_TESTIDS[footerPanel].panel}"]`)
    if (!panel) return false
    // D181：「是不是文本框」的判断只有 `textBoxKeys.ts` 的 `classifyKeyTarget` 这一份（数字框、密码框、邮箱框等文本类 input 同样算）。
    if (classifyKeyTarget(target) !== 'text') return false
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return false
    const input = target
    if (input.disabled || input.readOnly) return false
    if (input.value === '') return false
    if (input.dataset.testid === 'mod-panel-search') modSearchQuery = ''
    // 未登记在案的输入框（面板里以后新增的）：得先把 dom 值清掉，再派发 `input` 事件让
    // `bind:value` 把状态同步下来——只派发事件而值不动，等于什么都没清。两条都做才与用户
    // 亲手清空等价。
    else {
      input.value = ''
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return true
  }

  /** 43f（DEBTS D76）：官方 `FocusedTextBox.OnPressed`（`Graphics/UserInterface/FocusedTextBox.cs:79-97`）
   *  的选歌页落点——搜索框里**文字非空**时，Back（Esc）只清空文字并吃掉这次按键
   *  （`:86-93` 的 `ClearTextOnBackKey && e.Action == GlobalAction.Back` + `Text.Length > 0` ⇒
   *  `Text = string.Empty; return true`），屏幕不动。文字为空时返回 `false`，按键继续往下走
   *  ⇒ 官方选歌页的 Back 落到屏幕返回（本仓 = `handleFooterBack()` → `onBack` → 主菜单）。
   *
   *  **不判断 DOM 焦点**（leader 裁定，2026-10-13，43f 追加轮 3）。依据：官方选歌页的搜索框一直占着焦点——
   *  `Screens/Select/FilterControl.cs:132` `HoldFocus = true`，`FocusedTextBox.cs:103`
   *  `RequestsFocus => HoldFocus` 让它随时要回焦点——所以 `FocusedTextBox.cs:84` 的 `if (!HasFocus) return false`
   *  在选歌页上从不成立；玩家在官方游戏里看到的就是「有文字 ⇒ Esc 清空」。本仓的搜索框不占焦点
   *  （玩家键入文字后点一下排序下拉再按 Esc，焦点已不在框里），所以不能照搬那个 `HasFocus` 条件，否则这位玩家会被直接送回主菜单。
   *  让搜索框真的占焦点（随处键入即搜索）是另一张票，不在本函数里做。
   *
   *  「有没有文字」读 **dom 值**（`searchInput.value`）而不是 `searchQuery` 状态：官方读的就是
   *  控件自己的 `Text`（同一帧、同步），而 Svelte 的 `bind:value` 是**异步**的（状态赋值后由
   *  effect 在下一轮 flush 里回写 dom）——两次 Escape 落在同一个同步块里时（真实场景：按住不放
   *  触发的自动重复；`tests/43f-songselect-filter-controls.spec.ts` 的 repeat 用例就是这么打的），
   *  读状态会看到**尚未回写**的旧值，于是第一发清空之后、第二发仍被判成「有文字」而再次清空并
   *  吃掉按键——**重复事件因此变得有效**，恰好绕开 `event.repeat` 那道守卫。
   *
   *  清空也是两处都做：dom 值（本帧内立刻可见，第二次按键就看不到旧值了）+ 状态（驱动重筛）。
   *  反过来只清状态的话 dom 要等到下一轮 flush 才空，那段时间里第二次按键仍会读到旧文字。 */
  function clearSearchTextOnBack(): boolean {
    if (!searchInput) return false
    if (searchInput.value === '') return false
    searchInput.value = ''
    searchQuery = ''
    return true
  }

  function handleFooterHotkey(event: KeyboardEvent): void {
    if (!screenHotkeysEnabled()) return
    if (event.defaultPrevented || modalOverlayOpen()) return
    if (footerPanel === 'mods' && handleModsOverlayKey(event)) return
    // 输入法（IME）组合中的 Esc 属于输入法：用来取消 / 收起候选，不是「Back」。这是中文界面，在搜索框里拼音组字是常态——
    // 此时 Esc 既不能清掉搜索框里的文字、也不能把玩家送出选歌页，所以放在 Esc 处理的最顶端，两条分支（页脚面板 / 空闲态）都不会走到。
    // 判据取两个：`KeyboardEvent.isComposing`（标准字段）与 `keyCode === 229`（部分浏览器 / 输入法在组合结束那一下 isComposing 已为 false，
    // 但 keyCode 仍是 229 的「Process」键）。不 `preventDefault`：把按键原样留给输入法。
    // 依据（leader 裁定，2026-10-13，43f 追加轮 3）；同类行为在官方框架里的体现：`osu-framework` `TextBox.cs:1210-1211`——
    // `ImeCompositionActive` 时文本框直接吃掉按键、什么也不触发（Escape 的 `KillFocus` 在它后面）。
    // （`FocusedTextBox.OnKeyDown`（`:73-74`）对 Escape 自己返回 false，官方在组合中按 Esc 的整体表现不能只靠源码读出，这条以 Web 平台语义为准。）
    if (event.key === 'Escape' && (event.isComposing || event.keyCode === 229)) return
    if (event.key === 'Escape' && footerPanel) {
      // 22i：定制区展开着时，Esc 先收起它（官方 `ModCustomisationPanel.OnPressed` 处理 Back，`ModCustomisationPanel.cs:139-148`；
      // `ModSelectOverlay.cs:590` 的注释「If the customisation panel is expanded, the back action will be handled by it first」）。
      if (footerPanel === 'mods' && customisationExpanded) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setCustomisationExpanded(false)
        return
      }
      // 先让打开着的面板里的文本框吃掉这次 Esc（清空而非关闭），其余情况照旧。
      if (footerPanel && clearFocusedTextInput(event.target)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      handleFooterBack()
    } else if (event.key === 'Escape') {
      // 43f：空闲态（没有页脚面板）的 Back ——官方顺序是「控件先吃，
      // 吃不掉才轮到屏幕返回」。**按住不放的自动重复（`event.repeat`）由这里挡掉**，
      // 与官方两条同源依据（守卫是各个处理者自己加的，不是框架替它们挡的）：
      //   · `Graphics/UserInterface/FocusedTextBox.cs:81-82`：`OnPressed` 开头 `if (e.Repeat) return false`；
      //   · `Screens/Footer/ScreenFooter.cs:383-384`：选歌页的 Back 落在 `BackReceptor.OnPressed`（`:381-390`），
      //     同样 `if (e.Repeat) return false`。
      //   osu!framework 的 `KeyBindingContainer` 默认**会**分发重复键（`osu.Framework/Input/Bindings/KeyBindingContainer.cs:471`
      //   `HandleRepeats => true`，`pinned-framework-2026.629.0`），所以每个处理者都得自己忽略 `Repeat`——本分支的
      //   `event.repeat` 守卫就是这两处的对应物。
      // Esc 是否先清文字**不看 DOM 焦点**，只看文字是否非空（依据见 `clearSearchTextOnBack`）。
      // 只多这一道不够——同一次按键的 keydown 若在「离开游玩回到选歌页」的途中被 retarget 到
      // 新挂载的选歌页，也会连带把本屏退掉；那道护栏由派发顺序本身给出（见报告「D76 守卫」）：
      // 游玩屏与选歌屏互斥挂载，游玩中的 Esc 由 `Gameplay.onGlobalKeydown` 在**同一事件**里
      // `preventDefault()`，本函数开头那条 `event.defaultPrevented` 检查随即放行。
      if (event.repeat) return
      // 43v：处于「仅看这一集」时 Back 先退出它（官方 `ScopedBeatmapSetDisplay.OnPressed`，`FilterControl.ScopedBeatmapSetDisplay.cs:126-133`：Back 且非重复 ⇒ `TriggerClick()` 并吞掉按键），
      // 而且搜索框此时不处理 Back（`FilterControl.cs:394-395`）：不先清空搜索文字，也不返回主菜单。
      if (scope !== null) {
        event.preventDefault()
        event.stopImmediatePropagation()
        unscope()
        return
      }
      if (clearSearchTextOnBack()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      handleFooterBack()
    } else if (footerPanel === 'options' && !event.isComposing && event.keyCode !== 229 && optionsActionIndexForKey(event) !== null) {
      // 43j 第三阶段：官方 `FooterButtonOptions.Popover.cs:146-164`——数字键 1–9 触发弹层里第 N 个动作按钮并吃掉按键；
      // 没有第 N 个按钮时不吃（落回 `base.OnKeyDown`）。Ctrl、按键重复由 `optionsActionIndexForKey` 挡掉（它们同样落回、不吃）。
      // 禁用的按钮占序号、被点到时什么都不发生但按键照样被吃掉（`HTMLButtonElement.click()` 对 disabled 是空操作，官方 `TriggerClick` 同）。
      const index = optionsActionIndexForKey(event)!
      const panel = document.querySelector<HTMLElement>('[data-testid="options-panel"]')
      const found = panel?.querySelectorAll<HTMLButtonElement>('.ss-options-action')[index]
      if (found) {
        event.preventDefault()
        event.stopImmediatePropagation()
        found.click()
      }
    } else if (event.key === 'Tab' && footerPanel) {
      const panel = document.querySelector<HTMLElement>(`[data-testid="${FOOTER_PANEL_TESTIDS[footerPanel].panel}"]`)
      const buttons = panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')
      if (!buttons?.length) return
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
  }

  // ---- 43h：页脚 Random 的输入（点击 / Shift+点击 / 右键 / F2 / Shift+F2）与 Shift 文字 -------------
  //
  // 官方 `FooterButtonRandom.cs`（`pinned-b11b274d`）与本仓的对应：
  //   - 点击 ⇒ Next；Shift+点击 ⇒ 回退（`:109-121`，`rewindSearch |= e.ShiftPressed`）。
  //   - 右键：在按钮上按下、在按钮上松开 ⇒ 回退（`:123-133`，`OnMouseUp` 且 `IsHovered`；framework 只把
  //     MouseUp 发给按下时就在指针下的那些控件）。浏览器的右键菜单要拦掉。
  //   - 回退时一份「回退」文字 500 ms 内淡出并下移 10 单位、常驻文字 500 ms 从 0 淡入，都是 `Easing.In`
  //     （= InQuad，`--ease-in-quad`）（`:64-89`）；不论回退成没成功都播（它在 `PreviousRandom` 之前）。
  //   - 按住 Shift 时文字从「随机选图」换成「回退」，松开换回，没有过渡（`:97-107,157-161`，两份文字
  //     都 `AlwaysPresent`，按钮宽度不跳）。
  //   - 热键：`GlobalAction.SelectNextRandom` / `SelectPreviousRandom`（默认 F2 / Shift+F2，
  //     `GlobalActionContainer.cs:213-214`；本仓按 32 号票改键表解析，见 `matchRandomAction`）。
  //     按住不放的自动重复吃掉但不触发（`:144-146` `if (!e.Repeat) TriggerClick(); return true`）。
  //     `TriggerClick()` 与点击同一条路，受按钮 `Enabled` 约束 ⇒ 本仓与按钮 `disabled` 共用 `randomDisabled`。
  //   - 失败（列表空、只剩当前集合、历史空、历史项已不在列表里）：官方只放一声 `UI/generic-error`
  //     （`SongSelect.cs:364-375`、`:177`）。本仓没有界面音效，失败时什么都不发生。
  //
  // 热键的输入表（键 × 焦点 × 打开的面板），行为照官方定：
  //   - 焦点在搜索框 / 筛选控件 / 面板里的按钮 / 无焦点：都触发。官方 `GlobalActionContainer` 是 `Prioritised`
  //     （`GlobalActionContainer.cs:17`），但 `Prioritised` 只让它排在**它自己的子节点与别的非焦点节点之前**
  //     （`KeyBindingContainer.cs:87-99`：`queue.Remove(this); queue.Add(this)`）；框架在建队列时再把**焦点持有者**挪到整条队列的最前面
  //     （`InputManager.cs:616-625`：`inputQueue.Remove(FocusedDrawable); inputQueue.Add(FocusedDrawable)`，随后整体 `Reverse()`），
  //     所以获得焦点的文本框**先于** `GlobalActionContainer` 处理按键（43l 核实，更正此前的写法）。F2 不是文本框处理的键，
  //     文本框返回 false 之后照样落到全局动作，结果与「全局动作先」一样；F2 在这些控件里也没有浏览器默认行为。
  //   - Mods 面板打开：不触发。官方 Mods 浮层登记进页脚时，排在 Mods 按钮之后的 Random / Options 按钮被藏起
  //     （`ScreenFooter.cs:256-266`），藏起的按钮 `Action` 不执行（`ScreenFooterButton.cs:79-83`）。
  //   - Options 面板打开：**触发**。官方 Options 是 popover，不挡键盘输入（osu-framework `Popover.cs:24-45`，
  //     `OverlayContainer.cs:30` 默认不挡），选中项一变 popover 就收起（`FooterButtonOptions.cs:59-62`）；
  //     本仓 Options 面板同样在选中项变化时关闭（`selectionKey` 那个 `$effect`）。
  //   - 确认对话框打开（`modalOverlayOpen()`）：不触发（`DialogOverlay.cs:114` `BlockNonPositionalInput`）。
  //   - 输入法组合中（`isComposing` 或 `keyCode === 229`，判据同 `handleFooterHotkey`）：不触发，按键留给输入法。
  //   - 修饰键：只认与绑定完全一致的修饰键；Win 键（`metaKey`）按住时都不触发（官方 Modifiers 模式把
  //     Super 也算修饰键，本仓改键表没有它）。
  //   - 别的模块已 `preventDefault` 的按键：不触发。

  /** 页脚 Random 是否可按：模板的 `disabled` 与热键共用（官方热键走 `TriggerClick()`，同样看 `Enabled`）。 */
  const randomDisabled = $derived(controlsDisabled || sortedRows.length === 0)
  /** 按住 Shift ⇒ 文字显示「回退」（官方 `updateText`）。 */
  let randomRewindLabel = $state(false)
  /** 每次回退递增：`{#key}` 让常驻文字重新播一次淡入；同时作为下落文字的 id。 */
  let randomRewindSeq = $state(0)
  let randomFallingRewinds = $state<number[]>([])
  /** 右键是在按钮上按下的（官方 MouseUp 只发给按下时在指针下的控件）。 */
  let randomRightPressed = false

  /** 官方 `FooterButtonRandom.Action`（`:64-94`）。 */
  function activateRandom(rewind: boolean): void {
    if (randomDisabled) return
    // 44 E1 / E2：选中项（随机之前）存在才播转盘声与选中声（`BeatmapCarousel.cs:1013` / `:1139`）；没有可选（含历史用尽）播一声错误音（`SongSelect.cs:364-375`）。
    const before = carouselSelected
    if (rewind) {
      randomRewindSeq += 1
      randomFallingRewinds = [...randomFallingRewinds, randomRewindSeq]
      const row = previousRandomRow()
      if (row === null) {
        sounds.randomError()
        return
      }
      // 倒带的转盘声在改选之前同步播（`:1139-1143`）：两个位置都取当前布局。
      if (before) sounds.randomSpin(randomSpinDistance(before, row))
      // 43m-c：随机 Next / Previous 是防抖入口（官方 `BeatmapCarousel.cs:1062,1146` → `queueBeatmapSelection`）。
      selectRowAndReveal(row, 'debounce')
      return
    }
    const row = nextRandomRow()
    if (row === null) {
      sounds.randomError()
      return
    }
    selectRowAndReveal(row, 'debounce')
    // Next 的转盘声在布局更新之后播（`ScheduleAfterChildren`，`:1010-1015`）：两个位置取改选之后的布局。
    if (before) void tick().then(() => sounds.randomSpin(randomSpinDistance(before, row)))
  }

  function dropFallingRewind(id: number): void {
    randomFallingRewinds = randomFallingRewinds.filter((x) => x !== id)
  }

  function handleRandomPointerDown(event: PointerEvent): void {
    if (event.button === 2) randomRightPressed = true
  }

  function handleRandomPointerUp(event: PointerEvent): void {
    if (event.button !== 2 || !randomRightPressed) return
    randomRightPressed = false
    activateRandom(true)
  }

  /** 冒泡到 window 才执行，排在按钮自己的 `pointerup` 之后：右键在别处松开也要清掉「在按钮上按下」。 */
  function handleRandomWindowPointerUp(event: PointerEvent): void {
    if (event.button === 2) randomRightPressed = false
  }

  // ---- 43m：选歌页键盘入口 --------------------------------------------------------------------------------
  //
  // 遍历（↑/↓、←/→、Shift+←/→、PageUp/PageDown、Home/End）、激活（Enter、Shift+Enter）、页脚热键（F1、F3）与随机热键（F2、Shift+F2）共用这一个窗口级入口：
  //   keydown（捕获）→ 解析动作（Home/End/PageUp/PageDown 按 `event.code`；其余走改键表 + 官方写死的 Enter 特判）→ 守卫 `gateSongSelectKey` → 按 `routeOf` 分发。
  // 键位解析、守卫的整张表、路由、每帧合并槽都是纯函数（`songSelectKeys.ts`，规则与官方出处在文件头）；遍历本身是 `songSelectTraversal.ts` 的 `traverse`。
  // 官方 `Carousel.OnPressed`（`Carousel.cs:477-545`）：遍历经 `Scheduler.AddOnce` 每帧合并一次（一帧里连发多个只执行最后一个），Enter 与 Shift+Enter 同步执行；
  // 这里同构：遍历进槽、下一帧的 rAF 里取出执行，Enter 立即执行。居中统一走 43g 的 `requestScrollToSelection`（动画），不另写滚动。
  // 处理了的键 `preventDefault`，不 `stopPropagation`（43l 的 T4 与 `handlePanelKeydown` 都靠 `defaultPrevented` 判断）。

  const traversalSlot = createTraversalSlot()
  let traversalFrame = 0
  /** 当前按住的非修饰键（修饰键从事件的 `shiftKey` 等字段取，失焦时清空）。F2 的修饰键精确匹配与遍历键共用它。 */
  const heldKeys = new Set<PhysicalKey>()
  const KEY_MODIFIERS: readonly PhysicalKey[] = ['shift', 'control', 'alt']

  /** Mods 页脚按钮的 `disabled` 与 F1 热键共用这一个谓词（官方热键走 `TriggerClick()`，同样受按钮 `Enabled` 约束；Options 按钮始终可用）。 */
  const modsButtonDisabled = $derived(controlsDisabled)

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

  function gateContextOf(target: EventTarget | null, key: string): GateContext {
    return { target: gateTargetOf(target), inScope: keyInSongSelectScope(target, key), footerPanel, blockingOverlay: blockingOverlayOpen(), starting }
  }

  /** 这次按键的触发键与按住的键集合：按住型动作（`absoluteScrollSongList`）要靠它找回命中的槽位。 */
  interface KeyTrigger {
    readonly key: PhysicalKey
    readonly pressed: ReadonlySet<PhysicalKey>
  }

  function handleSongSelectKeydown(event: KeyboardEvent): void {
    if (!screenHotkeysEnabled()) return
    randomRewindLabel = event.shiftKey
    const key = physicalKeyFromKeyboardEvent(event)
    if (key && !KEY_MODIFIERS.includes(key)) heldKeys.add(key)
    let action: SongSelectKeyAction | null = matchFixedKey(event)
    let trigger: KeyTrigger | null = null
    // 没有键盘选中项时，只有「绑定命中的 Select」才落到用全局选中开局；Ctrl+Enter 等只靠官方写死的 Enter 特判命中，那条路径没有键盘选中项时什么都不做（第二段审查第 1 条）。
    let ambientAllowed = true
    if (action === null) {
      if (!key || event.metaKey) return
      const overrides = getSetting(SETTINGS_SCHEMA.globalShortcutOverrides)
      const general = resolveGlobalBindings('general', overrides)
      const pressed = pressedKeysOf(heldKeys, key, event)
      action = matchSongSelectAction(general, resolveGlobalBindings('songSelect', overrides), pressed, key)
      trigger = { key, pressed }
      if (action === 'select') ambientAllowed = selectIsBound(general, pressed, key)
    }
    if (action === null) return
    const decision = gateSongSelectKey(action, { ...textKeyEventOf(event), defaultPrevented: event.defaultPrevented, repeat: event.repeat }, gateContextOf(event.target, event.key))
    if (decision === 'pass') return
    event.preventDefault()
    if (decision === 'consume') return
    dispatchSongSelectAction(action, ambientAllowed, trigger)
  }

  function dispatchSongSelectAction(action: SongSelectKeyAction, ambientAllowed: boolean, trigger: KeyTrigger | null): void {
    const route = routeOf(action)
    switch (route.route) {
      case 'queue':
        if (traversalSlot.queue(route.request)) traversalFrame = requestAnimationFrame(runQueuedTraversal)
        return
      case 'now':
        applyTraversal(traverse(carouselModel, expansion, visible, selection, scrollFocus, route.op), ambientAllowed)
        return
      case 'footer':
        // 热键打开属于「其他」打开方式（`origin` 用默认值）：关闭后焦点回搜索框，F1 打开 Mods 时 D180 的焦点进 `mod-panel-search`——都在 `toggleFooterPanel` 里，不另写一条打开路径。
        if (route.panel === 'mods' && modsButtonDisabled && footerPanel !== 'mods') return
        void toggleFooterPanel(route.panel)
        return
      case 'random':
        activateRandom(route.rewind)
        return
      case 'absoluteScroll':
        startAbsoluteScrollFromKey(trigger)
        return
      case 'modSpeed':
        changeModSpeedFromHotkey(route.delta)
        return
    }
  }

  /** 22i（D128）：速度热键（官方 `ModSpeedHotkeyHandler.ChangeSpeed`，逻辑在 `src/mods/modSpeedHotkey.ts`）。不处理时（面板里没有目标 mod、
   *  与已选的不相容）什么也不发生；处理了就同时换掉 mod 和它的设置值，再弹提示（官方 `SpeedChangeToast`）。 */
  function changeModSpeedFromHotkey(delta: number): void {
    const mode = panelRuleset
    const result = changeModSpeed({
      mode,
      acronyms: activeMods,
      settings: modSettings,
      lastActive: lastActiveRateAdjustMod,
      delta,
      available: availableMods.map((m) => m.acronym),
      exclusionGroups: currentExclusionGroups(),
    })
    if (result === null) return
    setActiveMods(result.acronyms, result.settings)
    const bindings = resolveGlobalBindings('songSelect', getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
    const keysOf = (action: 'increaseModSpeed' | 'decreaseModSpeed'): string => (bindings.get(action) ?? []).filter((slot) => slot !== null).map(formatSlot).join(', ')
    pushInfo(speedChangeToastText(result.toastSpeed, keysOf('increaseModSpeed'), keysOf('decreaseModSpeed')), { autoDismissMs: 3000 })
  }

  /** 每帧合并槽的出口（官方 `Scheduler.AddOnce` 的那一次执行）：取出最后一次入槽的请求，按**这一刻**的滚动位置算页大小，执行。 */
  function runQueuedTraversal(): void {
    traversalFrame = 0
    const request = traversalSlot.take()
    if (request === null || starting) return
    const pageSize =
      request.kind === 'page'
        ? pageSizeOf({ model: carouselModel, visible, layout: panelLayout, geometry: carousel, scrollTop: listEl ? listScrollTopNow(listEl) : scrollTop, preloadPx: CAROUSEL_PRELOAD_UNITS * layout.u })
        : 1
    applyTraversal(traverse(carouselModel, expansion, visible, selection, scrollFocus, bindPageSize(request, pageSize)), true)
  }

  /** 遍历结论的落点：只移光标 ⇒ 写显式光标并动画居中（同一个项也重新居中，官方 `setKeyboardSelection` → `selectionValid.Invalidate`）；激活 ⇒ 既有的单入口 `activate`；
   *  没有键盘选中项的 Select ⇒ 用全局选中开局（`SongSelect.cs:1038-1045`）。 */
  function applyTraversal(result: TraversalResult, ambientAllowed: boolean): void {
    switch (result.kind) {
      case 'none':
        return
      case 'focus':
        // 44 E4：只移光标、不激活的遍历（单步落在非激活项、翻页、跳首尾）播遍历音（`Carousel.cs:626-632,674,688,709`），20 ms 节流在 `sounds.traversal()` 里。
        sounds.traversal()
        scrollFocus = result.focus
        requestScrollToSelection(false)
        return
      case 'activate':
        activate(result.item)
        return
      case 'startAmbient':
        if (ambientAllowed) startSelected()
        return
    }
  }

  function handleSongSelectKeyup(event: KeyboardEvent): void {
    randomRewindLabel = event.shiftKey
    const key = physicalKeyFromKeyboardEvent(event)
    if (key) heldKeys.delete(key)
    // 43m-b：键开始的绝对滚动，槽位里任何一个键松开都算松开（官方 `OnReleased`：绑定的组合不再成立）。
    if (key && absoluteScrollKeys?.includes(key)) endAbsoluteScroll('key-release')
  }

  /** 失焦时浏览器不会补发 keyup：按住 Shift 切走再切回来，文字不该卡在「回退」，按住的键也要清空；绝对滚动也要结束。 */
  function handleSongSelectWindowBlur(): void {
    randomRewindLabel = false
    heldKeys.clear()
    keysDown.clear() // 43m-c：同样清空「有键按住」，否则防抖间隔卡在 300 ms
    ctrlHeld = false // 22g
    endAbsoluteScroll('blur') // 43m-b
    endReveal() // 43q
  }

  // ---- 导入 / 开始游玩（与 16 号票的最小版本一致，未改行为） --------------------------------

  /** 选歌页的文件输入与目录入口：字节怎么读、进度卡与通知、坏文件的汇总都在导入流程里（`importFlow.ts`，34c 裁定 9）。
   *  这里只管选歌页自己的事：先收页脚面板、事后清空输入框。输入框的文件列表是活的（清空 `value` 它就空了），先复制出来再交给流程。
   *  导入完成后的界面反应（重新取选中项、忘掉被替换的缓存、刷新列表）在 `onImportReport`，窗口拖放导入也走它。 */
  async function handleFiles(e: Event, mode: 'files' | 'directory' = 'files'): Promise<void> {
    const input = e.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    if (files.length === 0) return
    void closeFooterPanel(false)
    try {
      await (mode === 'directory' ? appImportFlow.importDirectory(files) : appImportFlow.importPickedFiles(files))
    } finally {
      input.value = ''
    }
  }

  /** 导入流程每批结束后的界面反应（顺序同以前 `handleFiles` 的收尾：先忘缓存，再清错误文案、刷新、重新取选中项）。 */
  async function onImportReport(report: ImportRunReport): Promise<void> {
    forgetReplacedBeatmaps(report.outcomes)
    importError = report.importError
    await refresh()
    // #87：漫游下载（▶、预下载）进库不跳到刚导入的集合、不切模式：▶ 经信箱自己选中要开的那张，预下载的那张要等 Next 才开。选中照常认领。
    if (report.origin !== 'roam') {
      if (presentImportedSet(report.outcomes)) return
      presentImportedRuleset(report.outcomes)
    }
    await reacquireSelectionAfterImport(report.outcomes)
  }

  /** 301：导入的新集合都不在当前模式里：选中刚导入的那一张（集合里的第一张，`presentRowForSet`），切模式由 `selectRow` 做（官方导入后呈现的谱面经 `PresentBeatmap`，`OsuGame.cs:751-757`）。
   *  返回是否落了选中。没落的：导入里有当前模式的（选中照旧认领，不跳到刚导入的）、或没有新集合（只有替换的，照原来的认领）。
   *  这样导入后的选中不再是切模式之后的随机回落（随机会换掉刚导入的那张）。 */
  function presentImportedSet(outcomes: readonly ImportOutcome[]): boolean {
    const imported = outcomes.filter((o) => o.kind === 'imported')
    if (imported.length === 0) return false
    const current = untrack(() => $globalRuleset)
    // 看全部新集合（301 第二轮 item 3）：一批里只要有一张是当前模式的，就不落选中、也不切模式（`presentImportedRuleset` 同样看全部新集合）。
    if (isArcadeMode(untrack(() => $playMode))) return false // #160: every source mode is listed in an arcade mode, nothing to present across modes
    if (imported.some((o) => allRows.some((r) => r.set.id === o.id && r.diff.mode === current))) return false
    const row = presentRowForSet(imported[0].id)
    if (row === null) return false
    selectRow(row, 'now')
    return true
  }

  /** 301：导入的谱面集里有别的模式、而当前模式一个也没有：切到导入的那个模式（按工具栏次序取第一个），否则导入的内容在列表里看不见
   *  （官方导入后呈现的谱面经 `PresentBeatmap` 切模式，`OsuGame.cs:751-757`）。导入里已经有当前模式的，不动。切换之后的选中回落交给 `ensureSelectionInRuleset`。 */
  function presentImportedRuleset(outcomes: readonly ImportOutcome[]): void {
    const imported = new Set<string>()
    for (const o of outcomes) if (o.kind === 'imported' || o.kind === 'replaced') imported.add(o.id)
    const modes = new Set(flattenLibrary(sets).filter((r) => imported.has(r.set.id)).map((r) => r.diff.mode))
    if (isArcadeMode($playMode) || modes.size === 0 || modes.has($globalRuleset)) return // #160: every source mode is listed in an arcade mode
    const target = RULESET_IDS.find((m) => modes.has(m))
    if (target !== undefined) setGlobalRuleset(target)
  }
  $effect(() => {
    return appImportFlow.subscribe((report) => onImportReport(report).catch(ignoreReportedStorageFailure))
  })

  /** 300：设置页的维护动作（删全部谱面、恢复全部隐藏、删全部成绩）改了本地库，抽屉开在选歌页上：谱面集、隐藏与已游玩记录、成绩照新的读，轮播不重挂载。
   *  被删掉的集合的缓存一并丢弃；选中的集合不在了就清空选中（删全部之后没有可回落的项）。 */
  async function onLocalLibraryChangedBySettings(): Promise<void> {
    const before = sets
    await refresh()
    await loadScores()
    for (const gone of before) {
      if (sets.some((s) => s.id === gone.id)) continue
      rawBeatmapLoader.forget(gone.contentHash)
      beatmapDifficultyCache.forget(gone.contentHash)
      archiveCache.forget(gone.id)
    }
    const selected = globalSelected
    if (selected !== null && !sets.some((s) => s.id === selected.set.id)) clearSelection()
  }
  $effect(() => onLocalLibraryChanged(() => onLocalLibraryChangedBySettings().catch(ignoreReportedStorageFailure)))

  /** **35b 号追加票**（DEBTS D14）：导入刷新完谱面库之后，按官方规则重新取选中项。此前 `refresh()`
   *  只换 `sets`、从不重新绑定选中项——选中项所在的谱面集被重导入替换之后，详情面板继续指向
   *  已被删除的旧难度，旧成绩的 md5 恰好等于这份过期选中项的 md5，于是旧版本的成绩照样列在榜上
   *  （开局按列表行取，玩的倒是新内容）。规则本身与逐行出处见 `songSelectReacquire.ts` 头注释：替换版里按 OnlineID →
   *  难度名 + 模式认领对应难度（`BeatmapCarousel.cs:240-290`）；认领不到就走
   *  `SongSelect.cs:588-640` `ensureGlobalBeatmapValid` 的回落——同一集合第一个可选难度，再不行随机。
   *
   *  - 没有选中项时什么都不做（`songSelectReacquire.ts` 头注释「刻意不在本模块里的」第一条）。
   *  - 先 `await tick()`：让 `refresh()` 触发的派生值与上面建点唱机队列的 `$effect` 先落地，
   *    `selectRow()` 里的 `replaceQueueEntry`/`ensurePlaying` 才找得到新集合在队列里的槽位——否则
   *    两者都是空操作，随后那条 `$effect` 重建队列也不会替我们起播新版本的音频。
   *  - 选中项在 `tick()` **之后**才读：导入进行中用户点了旧行（D14 出处里那条竞态），这里拿到的
   *    就是用户最后点的那一行（43m-c：flush 之后的全局选中），同样会被认领到新版本上。 */
  async function reacquireSelectionAfterImport(outcomes: readonly ImportOutcome[]): Promise<void> {
    await tick()
    // 43m-c（裁定第 4 条 b）：导入替换引起的强制重选，入口先 flush（官方 `ensureGlobalBeatmapValid` 首行，`SongSelect.cs:593`）；flush 之后轮播与全局是同一份，取全局那份认领
    // （官方判的是 `Beatmap.Value`）。不先 flush 的话，窗口里点了替换集合里的另一个难度，认领的是旧全局那一份，用户刚点的那一行被冲掉。
    flushPending()
    const previous = globalSelected
    if (!previous) {
      // 35c ③⑤：导入之前就没有选中项（首次导入、或玩家刚删光又导回来）⇒ 官方
      // `HandleFilterCompleted`（`BeatmapCarousel.cs:477-481`）那两步——单个集合自动选中，
      // 否则随机（`SongSelect.cs:610-615`）。此前这里直接 return，于是"导入完成但没有任何
      // 选中项"会一直停在空选，与官方不同。
      runEmptySelectionFallback()
      return
    }
    const replacements = replacementsFromOutcomes(outcomes)
    const outcome = reacquireSelection(
      previous,
      allRowsUnfiltered,
      (row) => !isDifficultyHidden(row.diff, hiddenMd5s),
      replacements,
    )
    switch (outcome.kind) {
      case 'keep':
        // 身份没变，只换成刷新后那份行对象（官方 `:601` refetch）——不碰点唱机，正在播的预览不受影响。
        // 43m-c：全局选中的行对象一起换（详情与楔形绑在它上面）；身份没变，不算提交。
        setSelected(outcome.row)
        globalSelected = outcome.row
        break
      case 'select':
        // 换成另一份难度 = 官方 `Beatmap.Value` 变了 → `ensurePlayingSelected()`，与用户点选同一条路径；43m-c：强制重选，立即落定。
        selectRow(outcome.row, 'now')
        break
      case 'random':
        // `Beatmap.SetDefault()`（`:636`）之后下一轮 `NextRandom()`（`:613`）——43h 起与页脚 Random
        // 同一份状态与取样（`nextRandomRow`）。旧选中项已不在列表里，官方此时 `CurrentSelectionItem`
        // 为空、不记历史；这里先清空选中是同一个结果。
        clearSelection()
        {
          const fallback = nextRandomRow()
          if (fallback) selectRowAndReveal(fallback, 'now')
        }
        break
    }
  }

  /** D162：导入替换掉旧集合之后，丢掉旧内容身份在 `RawBeatmapLoader` 里的解析缓存。
   *  旧身份来自 `outcome.replacedContentHash`（为什么放在 outcome 里而不是在这里留快照，见 `import.ts` 该字段的文档）。
   *  `handleFiles` 在 `refresh()` 之前调用它。 */
  function forgetReplacedBeatmaps(outcomes: readonly ImportOutcome[]): void {
    for (const outcome of outcomes) {
      if (outcome.kind !== 'replaced') continue
      rawBeatmapLoader.forget(outcome.replacedContentHash)
      beatmapDifficultyCache.forget(outcome.replacedContentHash) // 16b S4：同上，星级缓存里旧内容身份的结果一并作废
      archiveCache.forget(outcome.replacedId) // 152：试听 / 开局的归档缓存（原先在 `reacquireSelectionAfterImport` 里、没有选中项时被跳过）
    }
  }

  async function start(row: SongSelectRow): Promise<void> {
    if (starting) return
    // 22g：官方 `SoloSongSelect.OnStart`（`:97-127`）开局那一刻就看 Ctrl：按着就把当前模式的 Autoplay 追加进开局的 mods（不兼容的先去掉，AT 排最后），
    // 只作用于这一局——选歌页上选中的 mod 不动（官方离开游玩回来时还原，`:156-179`，这里根本没改它，不用还原）。
    const ctrlStart = ctrlHeld
    starting = true
    startError = null
    // 251 / B-04：退场与读谱面并行（见 `departing`）。读完调 `onStart` 时 `App` 同步切屏，`suspended` 与下面 `finally` 里落下的 `departing` 在同一次刷新里交接，淡出不断。
    departing = true
    const setId = row.set.id
    const diff = row.diff
    try {
      const archive = await loadArchive(setId)
      if (!archive) {
        startError = t(SongSelectStrings.errorBeatmapRawMissing)
        return
      }
      const handle = archive.difficulties.get(diff.difficultyFilename)
      if (!handle) {
        startError = t(SongSelectStrings.errorDifficultyNotInArchive)
        return
      }
      // 每次点「开始」都从归档重新 `load()`——天然是一份未经修改的原始谱面。
      const rawBeatmap = await handle.load()

      // 16 号票《追加》一节：零物件难度在开始游玩时拒绝，不在导入时——对齐官方
      // `osu.Game/Screens/Play/Player.cs:608`。导入层保持"总函数、不丢弃"，这里给出可见反馈。
      // HR/EZ 不改变物件数量，检查放在 bake 之前之后等价，这里放在 bake 之前更早失败。
      if (rawBeatmap.hitObjects.length === 0) {
        startError = t(SongSelectStrings.errorNoPlayableObjects)
        return
      }

      // **不在这里烤 HR/EZ**——见文件头注释"22 号票"一节：`Gameplay` 按 `mods` 烤唯一一次。
      const beatmap = rawBeatmap
      // 22m：开局前先把选中的 mod 转到这份难度的模式（官方 `OsuGameBase.cs:743-756`）。`$effect` 要等组件渲染之后才跑，
      // 这里必须同步，否则下面的 `clockRateForMods` 与 `onStart` 读到的还是转换前的 mod。
      const startPlayMode = untrack(() => $playMode)
      if (isArcadeMode(startPlayMode)) syncActiveModsToArcade()
      else syncActiveModsToRuleset(diff.mode)
      let startMods: readonly string[] = startModsFor(startPlayMode, activeMods)
      if (ctrlStart) {
        const withAutoplay = withAutoplayMod(modRulesetForRow(startPlayMode, diff.mode), startMods)
        if (withAutoplay === null) {
          // 官方 `NotificationsStrings.NoAutoplayMod`（`NotificationsStrings.cs:45`）；四个模式都有 Autoplay，这一支只在目录里没有 AT 时才走。
          pushInfo(t(SongSelectStrings.noAutoplayMod))
          return
        }
        startMods = withAutoplay
      }
      const clockRate = clockRateForMods(startMods, modSettings)

      const audioBytes = getArchiveFile(archive, beatmap.general.audioFilename)
      if (!audioBytes) {
        startError = t(SongSelectStrings.errorAudioMissing)
        return
      }
      const buffer = audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength) as ArrayBuffer

      // 背景字节是本票给 37 号票（视频背景/dim/blur）代接的一条线——见本票报告里给 leader 的说明。
      // 取不到时传 `null`，`Gameplay.svelte` 已经把它当"用渐变兜底"处理，不是一个需要报错的情况。
      const backgroundBytes = beatmap.backgroundFile ? getArchiveFile(archive, beatmap.backgroundFile) ?? null : null

      // 核实方证伪 leftUnwired：官方 `LastPlayed` 写在 `SubmittingPlayer.cs:205-217` 的
      // `StartGameplay`（`SoloPlayer` 继承它）——真正进入游玩画面的那一刻，不是在选歌页点按钮
      // 的那一刻。`Gameplay.svelte`/`Player` 那一层此刻归 26c/28c 修复轮所有、本票不能碰
      // （见文件所有权），这里是本票所有权内能落这个官方时机最近的一点：全部前置校验
      // （归档存在、难度存在、非零物件、音频存在）都已经通过，即将调用 `onStart` 真正切屏——
      // 早于这里的任何 `return` 分支都不会走到，不会把"点开始但因谱面损坏被拒绝"误标成已游玩。
      // 22g：autoplay 局（AT 或 CN，298）不记「最近游玩」（官方 `LastPlayed` 写在 `SubmittingPlayer.StartGameplay`，`ReplayPlayer` 不是它的子类）。
      if (!hasAutoplayMod(startMods)) {
        await markPlayed(lastPlayedStore, diff.beatmapMd5)
        lastPlayedMap = new Map(lastPlayedMap).set(diff.beatmapMd5, Date.now())
      }

      // **43s（DEBTS D166 的根因）**：官方开始游玩只走 `SelectAndRun`（`SongSelect.cs:545-563`）：先 `checkBeatmapValidForSelection`，
      // 再 `Beatmap.Value = …`，再 `startAction()`；`MusicController` 的音轨跟着全局选中换（`MusicController.cs:97-100`、`:466`），所以进游玩时
      // 音轨就是被玩的那份，不存在「点唱机在乙、玩的是甲」这个状态。面板菜单的「开始游玩」与 Options 的「开始」直接到这里、没有先经过选中，若不在这里选中，点唱机
      // 会留在乙，回到选歌页时乙被续播一瞬。这里选中，语义同 `selectRow()`（选中、换队列条目、`ensurePlaying(id)`）。
      // 位置：上面的校验（归档、难度、物件、音频）都过了之后、`onStart` 之前，**中间没有 `await`**——对应官方「校验通过 → 设全局选中 → 开始」。
      // 不放在 `start()` 开头：那样点唱机会在校验的几个 `await` 里先开播选中的曲目，`App.handleStart` 的 `jukebox.pause()` 才来得及让位，
      // 中间有一段「游玩前先响一瞬」；放在这里，`selectRow()` 触发的加载还在飞，紧接着同步进入 `handleStart` 的 `pause()`（把意图改成
      // `'hold'`），元素建好但不播（38e）。已经是选中行（logo / Enter / 页脚走 `startSelected()`）就只对齐点唱机那一半，不重复设 `selected`、
      // 不重新滚动，且 `ensurePlaying(id)` 对同一首在播 / 用户暂停的曲目是空操作：不重启、不改暂停。
      // 43m-c：对应官方 `SelectAndRun`（`SongSelect.cs:554-559`）——先取消待决防抖，再强设全局。`start(row)` 读调用方传进来的行（轮播选中，也就是玩家看到的高亮），所以不可能开到旧的那份全局谱面。
      // 已经是选中行：`forceGlobal` 取消待决、强设全局、点唱机对齐，不重新滚动；不是：`selectRow(…, 'now')` 先把轮播也选过去（并居中）。
      // 251：读谱面期间已经离开（工具栏「主菜单」，本屏在退出或已卸载）就不再开局——官方此时过渡屏已经在栈上、随栈一起退出。
      if (!alive || exitingStack) return
      if (carouselSelected !== null && rowIdentityKey(carouselSelected) === rowIdentityKey(row)) forceGlobal(row)
      else selectRow(row, 'now')
      // 点唱机让位给实况游玩——`App.svelte` 的 `handleStart`（`onStart` 的接收方）首行已经
      // `jukebox.pause()`（draft §2.3，核实方证伪第二轮 #1），这里不需要重复。
      // 44 E13：官方 `SoloSongSelect.OnStart` 在推入过渡屏之前播确认音（`:125`）；已在载入中（`:99`，本页的 `starting` 守卫）与 Ctrl+Enter 找不到自动游玩 mod（`:108-115`，上面的 `return`）都到不了这里。
      sounds.confirmSelection()
      onStart({
        beatmap,
        audioBytes: buffer,
        backgroundBytes,
        mods: startMods,
        modSettings,
        clockRate,
        beatmapMd5: diff.beatmapMd5,
        setId,
        difficultyFilename: diff.difficultyFilename,
        // 第四修复轮第 0 步：`archive` 在本函数前面已经 `loadArchive(setId)` 过——见 `onStart`
        // prop 头注释。
        archive,
        ...(isArcadeMode(startPlayMode) ? { arcadeMode: startPlayMode } : {}),
      })
    } finally {
      starting = false
      departing = false
    }
  }
  /** 251：本实例还挂着（`start()` 的 `await` 之后用）。 */
  let alive = true
  onDestroy(() => (alive = false))
</script>

<svelte:window bind:innerWidth={viewportW} bind:innerHeight={viewportH} />

<!-- #192：筛选栏的第 1b、2 行（星级条；排序、方向、分组）。桌面直接画在筛选栏里；手机版式（`filterInSheet`）收进「筛选」Bottom Sheet。 -->
{#snippet filterControlRows()}
        <!-- 34d：星级范围滑块，官方 `FilterControl.cs:141-166` 的第二行（搜索框之下、排序 / 分组之上）；行号写 `1b` 是为了不动 43c / 43d / 43f 已钉的 1、2 行成员。
             官方这一行右边还有「显示转谱」开关，本仓没有转谱（spec Q39），所以滑块占满整行。 -->
        <div class="ss-filter-row" data-filter-row="1b">
          <StarRangeSlider range={starRange} disabled={controlsDisabled} onchange={changeStarRange} />
        </div>

        <div class="ss-filter-row" data-filter-row="2">
          <div class="ss-filter-select">
            <!-- 46a：下拉触发器补可读名称（WCAG 4.1.2 / 3.3.2）。读屏只会念当前选项「按标题」，分不出这是排序还是分组；
                 不加可见文字、不改版式（官方 `FilterControl` 的下拉头本身就没有标签文字）。 -->
            <Dropdown variant="sheared" testid="sort-select" label={t(SongSelectStrings.sortAria)} unit="var(--ss-u)" disabled={controlsDisabled} value={sortMode} options={SORT_OPTIONS} onchange={chooseSortMode} />
          </div>
          <button
            type="button"
            class="ss-order-toggle ss-filter-control"
            data-testid="sort-direction"
            disabled={controlsDisabled}
            onclick={() => (sortReversed = !sortReversed)}
            use:hoverClickSounds={{ enabled: !controlsDisabled, tag: 'sort-direction' }}
          >
            <span class="ss-filter-icon"><Icon name={effectiveDescending(sortMode, sortReversed) ? 'arrow-down' : 'arrow-up'} /></span>{sortDirectionLabel(sortMode, sortReversed)}
          </button>

          <div class="ss-filter-select">
            <Dropdown variant="sheared" testid="group-select" label={t(SongSelectStrings.groupAria)} unit="var(--ss-u)" disabled={controlsDisabled} value={shownGroupMode} options={groupOptions} onchange={chooseGroupMode} />
          </div>
        </div>
{/snippet}

<!-- 43c 号追加票：官方「工具栏 / 三列 / 页脚」骨架（`osu.Game/Screens/Select/SongSelect.cs:183-299`）。
     左列 = 详情（官方标题楔形 + `BeatmapDetailsArea`，`:210-250`），中列 = 弹性空白（`:251` `Empty()`），
     右列 = 筛选栏 + 轮播（`:252-298`）；三列从工具栏底铺到页脚顶（`:188` `Padding.Bottom = ScreenFooter.HEIGHT`），
     页脚在最下（`Screens/Footer/ScreenFooter.cs`），logo 跟踪页脚右下的 facade（`:138-146`）。
     列宽、页脚高、logo 尺寸全部来自 `songSelectLayout.ts`（官方两层缩放链），这里只用 CSS 变量消费。
     43m：`data-theme="song-select"` 让本屏的 `--ov-*` 取 SCREEN_HUES.songSelect（176，`app.css` 的 `[data-theme='song-select']`）；此前本屏没有挂主题，`--ov-*` 落在 `:root` 兜底色相 268。
     本屏目前只有键盘光标的高亮层读 `--ov-highlight1`，所以这一个属性不改别处的观感。
     43m-c：三个全局选中的探针（测试读，不影响版式）——`data-global-pending`（有待决的防抖项）、`data-global-diff-key`（全局选中的难度，格式 `<集合 id>|<难度文件名>`，没有时为空串）、
     `data-global-commits`（全局选中真的换了身份的次数；「已等于」的到点不加）。 -->
<main
  data-testid="song-select"
  data-theme="song-select"
  data-phone-layout={$phoneLayout ?? undefined}
  data-touch={$touchTargets ? '' : undefined}
  data-library={!loading && sets.length === 0 ? 'empty' : undefined}
  style:--ss-elastic={ELASTIC}
  data-global-pending={globalPending ? 'true' : 'false'}
  data-global-diff-key={globalSelected ? rowStarKey(globalSelected) : ''}
  data-global-commits={globalCommits}
  data-bg-reveal={revealState}
  data-suspended={suspended ? 'true' : 'false'}
  class:is-exiting={receding}
  class:is-unhittable={unhittable}
  class:is-dormant={dormant}
  class:is-leaving-stack={exitingStack}
  aria-hidden={receding ? 'true' : undefined}
  onfocusin={holdFocusOutWhileReceding}
  style={layoutVars}
  style:width={dormantSize?.width}
  style:height={dormantSize?.height}
  style:--ss-mods-extra={modsExtra}
  style:--ss-reveal-transform={revealContent.transform}
  style:--ss-reveal-scale-ms="{revealContent.scaleMs}ms"
  style:--ss-reveal-opacity={revealContent.opacity}
  style:--ss-reveal-opacity-ms="{revealContent.opacityMs}ms"
  bind:this={rootEl}
>
  <!-- 43q：选歌页大背景（最底层、盖满视口、不挡指针）。`z-index: -1`：`<main>` 不建层叠上下文，背景落到上一层的负层，画在 `<main>` 的所有内容之下。 -->
  <div class="ss-background" aria-hidden="true">
    <BackgroundImageLayer
      image={backgroundImage}
      fallback
      blurPx={backgroundVisual.blurPx}
      brightness={1 - backgroundVisual.dimOpacity}
      transitionMs={BACKGROUND_FADE_DURATION_MS}
      parallax={!dormant}
      hookName={__OW_TEST_HOOKS__ ? '__owSongSelectBackground' : undefined}
      testid="song-select-background"
    />
  </div>

  <!-- 官方选歌页没有页面标题元素；标题保留给读屏与 `tests/smoke.spec.ts`，视觉上隐藏。 -->
  <h1 class="ss-visually-hidden">{t(SongSelectStrings.pageTitle)}</h1>

  <!-- 小红书小工具版：容器的文件选择器只能选图片与视频，导入 .osz 的入口全部不出现。 -->
  {#if CHANNEL_CAPS.filePicker}
  <input id="song-select-osz-input" class="ss-visually-hidden" type="file" accept=".osz" multiple aria-label={t(SongSelectStrings.importOszAria)} data-testid="osz-file-input" bind:this={fileInput} onchange={(e) => handleFiles(e).catch(ignoreReportedStorageFailure)} />
  <input id="song-select-osz-directory-input" class="ss-visually-hidden" type="file" webkitdirectory aria-label={t(SongSelectStrings.importFolderAria)} data-testid="osz-directory-input" bind:this={directoryInput} onchange={(e) => handleFiles(e, 'directory').catch(ignoreReportedStorageFailure)} />
  {/if}

  {#if footerPanel || exiting.mods || exiting.options}
    <button type="button" class="ss-footer-panel-backdrop" class:is-open={footerPanel !== null && enteredPanel !== null} inert={footerPanel === null} aria-label={t(SongSelectStrings.closeFooterPanel)} tabindex="-1" onclick={() => void closeFooterPanel()}></button>
  {/if}
  {#if footerPanel === 'mods' || exiting.mods}
    <!-- 43u：进出场照官方 `ModSelectOverlay.PopIn / PopOut`（`:479-577`）；`footerPanel` 一关面板并不立刻卸载，`exiting.mods` 撑 500 ms 出场动效（`inert`，不接输入）。
         `data-motion`：`entering` = 进场动效还没走完，`open` = 走完，`exiting` = 出场中——端到端用例据此等动效落定再读几何。 -->
    <div
      class="ss-footer-panel ss-mod-window"
      class:is-open={footerPanel === 'mods' && enteredPanel === 'mods'}
      inert={footerPanel !== 'mods'}
      data-motion={footerPanel !== 'mods' ? 'exiting' : settled.mods ? 'open' : 'entering'}
      data-has-presets={modPresetsPresent}
      role="dialog"
      aria-label={t(SongSelectStrings.mods)}
      data-testid="mods-overlay"
    >
      <div class="ss-footer-panel-heading">
        <h2>{t(SongSelectStrings.mods)}</h2>
        <button type="button" class="ss-sheared-button" data-testid="footer-mods-close" onclick={() => void closeFooterPanel()} use:hoverClickSounds={{ tag: 'footer-mods-close' }}>{t(SongSelectStrings.close)}</button>
      </div>
      <div class="ss-mod-panel" class:is-customising={customisationExpanded} data-testid="mod-panel" bind:this={modPanelEl}>
        <!-- 22i：官方 `aboveColumnsContent`（`ModSelectOverlay.cs:183-201`）：搜索框在左，定制区（宽 400、右上角）在右，同一条。
             43u 的上方内容进出场（`ss-mod-above`，`:483-486`、`:545-547`）作用在整个 `aboveColumnsContent` 上，所以挂在这一行，搜索框与定制区一起动。 -->
        <div class="ss-mod-top-row ss-mod-above">
          <!-- 43j：官方 `ShearedSearchTextBox`（高 42、圆角 7、斜切）；`<input>` 是替换元素，形状层只能挂在包装层上
               （做法同 43f 的 `.ss-search`）。43u（D183）：常显（官方 `ModSelectOverlay.cs:189-193`，`HoldFocus = false`），不再有「隐藏搜索 / 搜索 mod」按钮；
               设置 `ModSelectTextSearchStartsActive` 只决定打开时聚不聚焦。 -->
          <div class="ss-mod-search-box" class:is-resting={modSearchResting}>
            <input
              class="ss-mod-search"
              type="search"
              placeholder={t(SongSelectStrings.modsSearchPlaceholder)}
              data-testid="mod-panel-search"
              data-text-box-profile={MOD_SEARCH_PROFILE}
              bind:value={modSearchQuery}
              use:textInputSounds={{ allowCommit: false }}
              onfocusout={() => (modSearchResting = false)}
              onpointerdown={() => (modSearchResting = false)}
            />
          </div>
          <ModCustomisationPanel
            bind:this={modCustomisationPanel}
            mode={panelRuleset}
            selected={activeMods}
            settings={modSettings}
            panelMods={availableMods}
            expanded={customisationExpanded}
            onExpandedChange={setCustomisationExpanded}
            onChange={(acronym, key, value) => setActiveModSetting(panelRuleset, acronym, key, value)}
            boundary={modPanelEl}
            beatmapDifficulty={globalSelected ? { circleSize: globalSelected.diff.cs, approachRate: globalSelected.diff.ar, overallDifficulty: globalSelected.diff.od, hpDrainRate: globalSelected.diff.hp } : null}
          />
        </div>

        <!-- 43j：每个 mod 是一张官方 `ModPanel` 语言的卡片（`ModSelectPanel.cs:46-47,86-149`）：左边一块「开关区」（官方放图标，
             图标属 `ppy.osu.Game.Resources`、不可抄，这里放缩写），右边是标题（官方 `Mod.Name`，18 号半粗）。
             选中态 / 悬停 / 按下的配色与时序见 `<style>` 里的规则表。`data-testid="mod-chip-…"` 与 `.active` 是既有 spec 的契约，不改。 -->
        <!-- 43j 第三阶段（leader 裁定 2026-10-15「审第二阶段报告后」第 3 条）：滚动结构照官方——搜索框在列的上方、不随列滚动
             （`ModSelectOverlay.cs:183-189` `aboveColumnsContent`），列自己纵向滚动（`ModSelectColumn.cs:160-165`），Ranked / Unranked 在
             浮层页脚（`ModSelectFooterContent`）也不滚。所以只有这一层 `.ss-mod-chips-scroll`（包着卡片网格）滚动；标题行、热键风格行、搜索框、
             Ranked 盒都在它外面，固定。浮层本身（`.ss-mod-window`）不再滚动。 -->
        <!-- 22j：预设列在卡片网格左边（官方预设列是 Mods 浮层的第一列，`ModSelectOverlay.cs:322-328`，选歌页 `ShowPresets = true`）；`.ss-mod-body` 只是把两者排成一行，
             滚动结构不变（只有 `.ss-mod-chips-scroll` 滚，列自己在列内滚）。 -->
        <div class="ss-mod-body">
        <ModPresetColumn bind:this={modPresetColumn} bind:hasPresets={modPresetsPresent} mode={panelRuleset} unit={layout.u} dimmed={customisationExpanded} query={modSearchQuery} strip={$phoneLayout === 'portrait'} />
        <div class="ss-mod-chips-scroll" data-testid="mod-chips-scroll">
        <div class="ss-mod-chips">
          {#each filteredModDefs as mod (mod.acronym)}
            <!-- 46a：选中态此前只靠 `.active` 类与视觉样式；`aria-pressed` 让读屏用户按下后得到「已按下 / 未按下」（WCAG 4.1.2）。每张卡都是开关。 -->
            <button
              type="button"
              class="ss-mod-chip"
              class:active={activeMods.includes(mod.acronym)}
              class:is-incompatible={isModDimmedBySelection(panelRuleset, mod.acronym, activeMods)}
              class:is-preselected={modPreselected === mod.acronym}
              data-preselected={modPreselected === mod.acronym ? 'true' : undefined}
              style:--ss-col-delay="{modColumnPlan.get(mod.type)?.delayMs ?? 0}ms"
              style:--ss-col-dir={modColumnPlan.get(mod.type)?.from === 'below' ? 1 : -1}
              aria-pressed={activeMods.includes(mod.acronym)}
              data-type={mod.type}
              data-testid={`mod-chip-${mod.acronym.toLowerCase()}`}
              onclick={() => toggleModByAcronym(mod.acronym)}
              use:hoverSounds={{ tag: 'mod-chip' }}
              use:modButtonTooltipTarget={mod.acronym}
            >
              <span class="ss-mod-chip-switch"><span class="ss-mod-chip-acronym">{mod.acronym}</span></span>
              <span class="ss-mod-chip-text">
                <span class="ss-mod-chip-name">{mod.name}</span>
                <!-- 322：官方 `ModPanel.cs:33` 的 `Description = Mod.Description`，12 号、截断（`ModSelectPanel.cs:137-143`）；文字表与悬停提示同一份（`modDescriptionMessage`）。 -->
                <span class="ss-mod-chip-desc" data-testid={`mod-chip-desc-${mod.acronym.toLowerCase()}`}>{modDescriptionText(panelRuleset, mod.acronym)}</span>
              </span>
              {#if hotkeyLabelFor(mod)}
                <span class="ss-mod-chip-hotkey">{hotkeyLabelFor(mod)}</span>
              {/if}
            </button>
          {/each}
          {#if filteredModDefs.length === 0}
            <p class="feedback">{t(SongSelectStrings.modsNoMatch)}</p>
          {/if}
        </div>
        </div>
        <ModButtonTooltip mode={panelRuleset} s1={s1} />
        </div>
      </div>
    </div>
  {/if}
  {#if footerPanel === 'options' || exiting.options}
    <!-- 43u：官方 `OsuPopover.PopIn / PopOut`（`OsuPopover.cs:59-71`）：打开缩放到 1 + 淡入，收起缩到 0.7 + 淡出；动作按钮的悬停 / 按下 / 松开 / 点击闪光照 `OsuButton.cs:148-176`（见 `<style>`）。 -->
    <div
      class="ss-footer-panel ss-options-panel"
      style:--ss-elastic-half={ELASTIC_HALF}
      style:--ss-elastic={ELASTIC}
      class:is-open={footerPanel === 'options' && enteredPanel === 'options'}
      inert={footerPanel !== 'options'}
      data-motion={footerPanel !== 'options' ? 'exiting' : settled.options ? 'open' : 'entering'}
      use:optionsButtonFeedback
      role="dialog"
      aria-label={t(SongSelectStrings.optionsHeading)}
      data-testid="options-panel"
    >
      <div class="ss-footer-panel-heading">
        <h2>{t(SongSelectStrings.optionsHeading)}</h2>
        <button type="button" class="ss-sheared-button" data-testid="footer-options-close" onclick={() => void closeFooterPanel()} use:hoverClickSounds={{ tag: 'footer-options-close' }}>{t(SongSelectStrings.close)}</button>
      </div>
      <!-- 43j（D171）：Options 弹层内部照官方 `FooterButtonOptions.Popover.cs`（规则表见 `<style>` 里「43j 官方 file:line 规则表」的 Options 各行）：
           标题块 + 动作按钮（图标在左、文字在 40 单位处）。动作集合不变；图标是内联 SVG（官方图标来自 FontAwesome 字体，不照搬）。 -->
      <p class="ss-options-label" data-testid="options-label-general"><span class="ss-options-label-head">{t(SongSelectStrings.optionsGeneral)}</span></p>
      {#if CHANNEL_CAPS.filePicker}
      <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action" data-testid="footer-import" onclick={() => fileInput?.click()}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13h10" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.optionsImportOsz)}</span></button>
      <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action" data-testid="footer-import-directory" onclick={() => directoryInput?.click()}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 4.5h4l1.3 1.5H14v6.5H2z" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.optionsImportFolder)}</span></button>
      {/if}
      {#if globalSelected}
        {@const optionRow = globalSelected}
        <!-- 43j 第三阶段：分组、顺序、上下文照官方 `FooterButtonOptions.Popover.cs:60-67` 与 `SoloSongSelect.cs:63-95`：
             「通用」→「所有难度」（上下文 = 谱面集显示名，`:64`；只有「删除整份谱面集」）→「当前难度」（上下文 = 难度名，`:67`；
             开始 · 10 单位间隔 · 标记已 / 未游玩 · 清空成绩 · 隐藏）。官方的「编辑」「详情 / 复制链接」「收藏」子菜单本仓没有，不加。
             数字键 1–9 触发第 N 个动作按钮（`Popover.cs:146-164`），序号只数 `.ss-options-action`（标题块与间隔不数，禁用的照样占序号），
             见 `handleFooterHotkey` 与 `optionsPanelModel.ts`。 -->
        <p class="ss-options-label" data-testid="options-label-set"><span class="ss-options-label-head">{t(SongSelectStrings.optionsForAllDifficulties)}</span><span class="ss-options-label-context" data-testid="options-context-set">{setDisplayTitle(optionRow.set)}</span></p>
        <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action ss-options-danger" data-testid="options-delete-set" onclick={() => footerOperation(() => requestDeleteSet(optionRow.set))}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.deleteSet)}</span></button>
        <p class="ss-options-label" data-testid="options-label-difficulty"><span class="ss-options-label-head">{t(SongSelectStrings.optionsForSelectedDifficulty)}</span><span class="ss-options-label-context" data-testid="options-context-difficulty">{optionRow.diff.version}</span></p>
        <button type="button" use:hoverClickSounds={{ set: 'button', enabled: !starting, tag: 'options-action' }} class="ss-options-action" data-testid="options-start" disabled={starting} onclick={() => footerOperation(() => start(optionRow).catch(ignoreReportedStorageFailure))}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M5 3l8 5-8 5z" class="ss-options-icon-fill" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.optionsStartSelected)}</span></button>
        <div class="ss-options-spacer" data-testid="options-spacer" aria-hidden="true"></div>
        <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action" data-testid="options-played" onclick={() => footerOperation(() => handleTogglePlayed(optionRow).catch(ignoreReportedStorageFailure))}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3.2L13 5" /></svg><span class="ss-options-action-text">{t(isRowPlayed(optionRow) ? SongSelectStrings.menuMarkNotPlayed : SongSelectStrings.menuMarkPlayed)}</span></button>
        <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action" data-testid="options-clear-scores" onclick={requestClearSelectedScores}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.optionsClearCurrentScores)}</span></button>
        <!-- 43u（D174）：官方 `SoloSongSelect.GetForwardActions`（`:88` 清空成绩总是列出、总可点；`:93-94` 隐藏只在 `beatmaps.CanHide(beatmap)` 时列出）。
             原值：不能隐藏时画成禁用，没有成绩时清空也禁用（43d）；新值：清空总是列出且可点，隐藏不满足条件就不出现。leader 裁定见票 43u 的 agent brief「Options 条目的出现条件」。 -->
        {#if canHideDifficulty(optionRow.set, optionRow.diff.difficultyFilename, hiddenMd5s)}
          <button type="button" use:hoverClickSounds={{ set: 'button', tag: 'options-action' }} class="ss-options-action ss-options-danger" data-testid="options-hide" onclick={() => footerOperation(() => handleHideRow(optionRow).catch(ignoreReportedStorageFailure))}><svg class="ss-options-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 8c1.5-3 4-4.5 6-4.5s4.5 1.5 6 4.5c-1.5 3-4 4.5-6 4.5S3.5 11 2 8z" /><path d="M3 13 13 3" /></svg><span class="ss-options-action-text">{t(SongSelectStrings.optionsHideSelected)}</span></button>
        {/if}
      {:else}
        <p class="feedback">{t(SongSelectStrings.optionsNoSelection)}</p>
      {/if}
    </div>
  {/if}

  <div class="ss-body" data-testid="song-select-body" inert={footerPanel !== null}>
    <!-- 49q：官方内容区最底下的左侧渐变压暗层（`SongSelect.cs:197-202`）：`mainContent`（`:183-188`，页脚之上）的第一个子项，宽 0.6、黑 30% → 0 的横向渐变，
         在楔形与轮播之下；按住揭示时整个 `mainContent` 淡出（`:976-978`），所以它放在吃揭示变量的 `.ss-body` 里，随它一起淡出。装饰层：不进无障碍树、不接指针。 -->
    <div class="ss-left-dim" data-testid="song-select-left-dim" aria-hidden="true"></div>
    <!-- 120 / B-07：右列底下的横向渐变（官方 `SongSelect.cs:257-261` `rightGradientBackground`：右列容器整块，黑 0 → 0.5）。与左侧压暗层同一种装饰层。 -->
    <div class="ss-right-gradient" data-testid="song-select-right-gradient" aria-hidden="true"></div>
    <div class="ss-col ss-col-left" data-testid="song-select-left">
      {#if importError}
        <p class="feedback error" data-testid="import-error">{importError}</p>
      {/if}
      {#if startError}
        <p class="feedback error" data-testid="start-error">{startError}</p>
      {/if}

      {#if !loading && sets.length > 0}
        <aside class="ss-details" class:is-ranking={detailsTab === 'ranking'} data-testid="details-panel">
          {#if globalSelected && selectedStats}
            <section class="ss-title-wedge" data-testid="title-wedge">
              <div class="ss-wedge-decoration" aria-hidden="true"></div>
              <div class="ss-title-content">
                <span class="ss-local-badge">{t(SongSelectStrings.localBadge, { mode: globalSelected.diff.mode })}</span>
                <h2><button type="button" class="ss-metadata-link ss-title" data-testid="selected-title" title={metadataText(globalSelected.diff.title, globalSelected.diff.titleUnicode)} onclick={() => addToSearch(globalSelected!.diff.title)} use:hoverClickSounds={{ tag: 'metadata-link' }}>
                  <!-- 252 / B-N5：标题与艺术家各包一个跑马灯（官方 `BeatmapTitleWedge.cs:57-59,125,141`：`MarqueeContainer`，`OverflowSpacing = 50`；停 1000 ms、50 单位 / 秒、不溢出不动）。
                       放不下时滚动，不再用省略号截断；补位份（`aria-hidden`）里的文字不进可访问名称。 -->
                  <Marquee align="start" paddingUnits={0} unit="var(--ss-u)" overflowSpacing={50} contentKey={metadataText(globalSelected.diff.title, globalSelected.diff.titleUnicode)}>
                    {#snippet children()}{metadataText(globalSelected!.diff.title, globalSelected!.diff.titleUnicode)}{/snippet}
                  </Marquee></button></h2>
                <button type="button" class="ss-metadata-link ss-artist" data-testid="selected-artist" title={metadataText(globalSelected.diff.artist, globalSelected.diff.artistUnicode)} onclick={() => addToSearch(globalSelected!.diff.artist)} use:hoverClickSounds={{ tag: 'metadata-link' }}>
                  <Marquee align="start" paddingUnits={0} unit="var(--ss-u)" overflowSpacing={50} contentKey={metadataText(globalSelected.diff.artist, globalSelected.diff.artistUnicode)}>
                    {#snippet children()}{metadataText(globalSelected!.diff.artist, globalSelected!.diff.artistUnicode)}{/snippet}
                  </Marquee></button>
                <!-- 120 / B-06：官方 `statisticsFlow`（`BeatmapTitleWedge.cs:150-170`）：高 30 的横排、间距 2；长度、BPM 各是一个 `Statistic(icon)`（`BeatmapTitleWedge.Statistic.cs:47-125`：
                     不带底（`background: false`），Heading2 大小的图标 + Heading2 的数值，间距 4，Content2 色；BPM 左外边距 5）。游玩次数 / 收藏两项是在线数据，本仓没有。
                     图标本仓自绘（官方是 `OsuIcon.Clock` / `OsuIcon.Metronome`，素材边界不抄）。标签文字只给读屏（官方靠图标 + 悬停提示）。 -->
                <div class="ss-title-summary">
                  <span class="ss-title-stat" data-testid="selected-length" title={selectedDetails ? t(SongSelectStrings.drainTitle, { length: formatSongLength(selectedDetails.drainLengthMs, clockRateForMods(activeMods, modSettings)) }) : undefined}><svg class="ss-title-stat-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.25" /><path d="M8 4.5V8l2.5 1.75" /></svg><span class="ss-visually-hidden">{t(SongSelectStrings.lengthLabel, { length: selectedLengthText() })}</span><span class="ss-title-stat-value" aria-hidden="true" data-value={selectedLengthText()}></span></span>
                  <span class="ss-title-stat ss-title-stat-bpm" data-testid="selected-bpm"><svg class="ss-title-stat-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M5.6 2.25h4.8L13 13.75H3z" /><path d="M8 11.5l3.25-6.75" /></svg><span class="ss-visually-hidden">BPM {selectedDetails ? formatSongBpm(selectedDetails, clockRateForMods(activeMods, modSettings)) : '—'}</span><span class="ss-title-stat-value" aria-hidden="true" data-value={selectedDetails ? formatSongBpm(selectedDetails, clockRateForMods(activeMods, modSettings)) : '—'}></span></span>
                </div>
              </div>
              <!-- 120 / B-06：难度子楔形（官方 `BeatmapTitleWedge.DifficultyDisplay.cs:60-200`）：挂在标题楔形底部、左右撑满楔形（`BeatmapTitleWedge.cs:172-180` 的负边距），
                   自带一层楔形底（`WedgeBackground`、圆角 10、斜切）；上行 = 按星级着色的星级胶囊 + 难度名 + 「谱师」（`:88-150`，高 20、上下 5）；
                   下行 = 一块 `Background5` 80% 的内底（`:152-196`，圆角 10 − 边宽、斜切），里面左边物件数、右边难度条。色值本仓令牌。 -->
              <div class="ss-title-difficulty" data-testid="title-difficulty-wedge">
                <div class="ss-wedge-decoration ss-title-difficulty-bg" aria-hidden="true"></div>
                <div class="ss-difficulty-heading">
                  <!-- 43i（D72）：不再标注「无 mod 星级」——这个值现在跟随当前 mods（官方
                       `BeatmapTitleWedge.DifficultyDisplay.cs:254` 要的是一个跟随当前 mods 的 bindable）。
                       近似值本身未知（导入时没算出星级）时仍然显示「未知」，不拿 0 冒充结果。
                       格式照官方 `FormatUtils.FormatStarRating`（向下取整到两位），见 `formatStarRating`。 -->
                  <span class="ss-star-badge" class:is-unknown={selectedWedgeStar === null} data-testid="selected-star" data-star-target={selectedWedgeStar ?? ''} style:--ss-diff-colour={wedgeShownStar === null ? undefined : starColour(wedgeShownStar)} style:--ss-diff-text={wedgeShownStar === null ? undefined : (starTextCss(wedgeShownStar) ?? (starTextBand(wedgeShownStar) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)'))}>{#if liveStarRating(globalSelected) === null}{t(SongSelectStrings.unknown)}{:else}<FixedWidthText text={formatStarRating(wedgeShownStar!)} exclude={STAR_PILL_EXCLUDE} /><span class="ss-star-icon"><Icon name="star" /></span>{/if}</span>
                  <span data-testid="selected-version" title={globalSelected.diff.version}>{globalSelected.diff.version}</span>
                  <span class="ss-mapper" data-testid="selected-mapper">{t(SongSelectStrings.mapperLabel, { creator: globalSelected.diff.creator })}</span>
                </div>
                <div class="ss-difficulty-strip">
                  <div class="ss-difficulty-strip-bg" aria-hidden="true"></div>
                  <div class="ss-object-stats" data-testid="object-stats">
                    {#each selectedDetails?.objectStats ?? [] as stat (stat.label)}
                      <span><strong>{stat.value}</strong> {stat.label}</span>
                    {/each}
                    {#if !selectedDetails}<span>{detailsLoadError ? t(SongSelectStrings.detailsUnavailable) : t(SongSelectStrings.detailsLoading)}</span>{/if}
                  </div>
                  <div class="ss-stat-block" data-testid="difficulty-stats">
                    <!-- 官方 `BeatmapTitleWedge.StatisticDifficulty.cs:135-176` 的双条：
                         底条画**原值**占比（`value.Value`，颜色用 AccentColour），调整条画
                         **调整值**占比（`value.AdjustedValue`）；两条宽度都 300ms OutQuint。
                         相等时调整条透明、数值保持默认色、不显示箭头；变难（原值 < 调整值）
                         调整条压到底条下面（`ChangeChildDepth(adjustedBar, 1)` 在 osu 的
                         "深度越大越靠后"语义下即更靠后）且用「透明 → 红」的水平渐变；变易则
                         底条半透明（`FadeTo(0.5f)`）、调整条浮到上面、纯绿。箭头是
                         8×8 的上下三角（`:105-115` 的 `SortUp`/`SortDown`）。 -->
                    {#each songSelectDisplayAttributes(globalSelected.diff.mode, globalSelected.diff, selectedStats, activeMods) as stat (stat.label)}
                      <div
                        class="ss-stat"
                        data-stat={stat.label}
                        data-adjust={stat.value > stat.original ? 'up' : stat.value < stat.original ? 'down' : 'none'}
                      >
                        <span class="ss-stat-bar" aria-hidden="true" style:--ss-stat-ratio={Math.min(1, Math.max(0, stat.original / stat.maximum))}></span>
                        <span class="ss-stat-bar ss-stat-bar-adjusted" aria-hidden="true" style:--ss-stat-ratio={Math.min(1, Math.max(0, stat.value / stat.maximum))}></span>
                        <span>{stat.label}</span><strong>{formatStatValue(stat.value)}</strong>
                      </div>
                    {/each}
                  </div>
                </div>
              </div>
            </section>
            <!-- 43d R3（leader 看图意见 2）：官方 header 是「左 WedgeSelector（200×22）+ 右
                 leaderboardControls（高 30、间距 5、左内边距 258）」一个横排
                 （`BeatmapDetailsArea.Header.cs:47-105`），本元素就是那一行。它**不是** Ranking 内容
                 宿主的祖先（两者是兄弟，都在 `.ss-details` 的 grid 里），所以不给它任何
                 opacity/transform——淡入淡出只发生在 `.ss-ranking-controls` 这个叶子上。 -->
            <div class="ss-details-header">
              <div class="ss-tabs" role="tablist" aria-label={t(SongSelectStrings.tabsLabel)} bind:this={tabsEl}>
                <button type="button" id="song-select-details-tab" class="ss-tab" class:is-active={detailsTab === 'details'} role="tab" aria-selected={detailsTab === 'details'} aria-controls="song-select-details-content" data-testid="details-tab" onclick={() => selectDetailsTab('details')} use:hoverSounds={{ set: 'tab', tag: 'details-tab' }}><span class="ss-tab-text">{t(SongSelectStrings.tabDetails)}</span></button>
                <button type="button" id="song-select-ranking-tab" class="ss-tab" class:is-active={detailsTab === 'ranking'} role="tab" aria-selected={detailsTab === 'ranking'} aria-controls="song-select-ranking-content" data-testid="ranking-tab" onclick={() => selectDetailsTab('ranking')} use:hoverSounds={{ set: 'tab', tag: 'details-tab' }}><span class="ss-tab-text">{t(SongSelectStrings.tabRanking)}</span></button>
                <!-- 官方 `WedgeSelector.cs:46-52,78-79` 的高亮条：`Circle`、高 2、颜色 Highlight1、
                     宽度 = 选中标签**文字**宽、`MoveToX(..., 300, OutQuint)`（宽度零时长）。叶子装饰元素，
                     所以这里的 `transform` 不违反上面 `.ss-details` 那条层叠硬约束。 -->
                {#if tabStripMeasured}
                  <span
                    class="ss-tab-strip"
                    aria-hidden="true"
                    style:width={`${tabStripWidth}px`}
                    style:transform={`translateX(${tabStripLeft}px)`}
                  ></span>
                {/if}
              </div>
              <!-- 官方 `BeatmapDetailsArea.Header.cs:122`：切到 Ranking 时整组
                   `FadeTo(1, 300, Easing.OutQuint)`，切回 Details 淡出到 0。
                   43i（DEBTS D73）：`selectedModsToggle` 补上（官方 `Header.cs:75-84` 的
                   `ShearedToggleButton`，斜切样式复用 43f 的筛选栏斜切控件语言）；范围对应官方那个
                   被固定在 Local 的下拉。 -->
              {#if detailsTab === 'ranking'}
                <div class="ss-ranking-controls" transition:fade={{ duration: 300, easing: quintOut }}>
                  <!-- 43p 返工：顺序照官方——`leaderboardControls` 的三个子项（Selected Mods、排序、范围）都是右锚点，
                       framework FillFlowContainer 对右锚点子项从右向左排，所以自左向右是 范围 / 排序 / Selected Mods
                       （`BeatmapDetailsArea.Header.cs:64-102`，三个子项在 `:75,85,93`；framework `FillFlowContainer.cs:20,273-278`；leader 2026-10-14 核过）。 -->
                  {#if relayEnabled && onlineBoardAvailable($playMode)}
                    <!-- #50 D2：官方 `ScopeDropdown`（`BeatmapDetailsArea.Header.cs:93-100`，`ShearedDropdown<BeatmapLeaderboardScope>`，宽 0.4）。只有本地 / 全球两项。 -->
                    <div class="ss-ranking-scope ss-ranking-scope-dd">
                      <Dropdown variant="sheared" caption={t(ScoresStrings.scopeCaption)} label={t(ScoresStrings.scopeLabel)} testid="ranking-scope-dropdown" unit="var(--ss-u)" value={$leaderboardScope} options={SCOPE_OPTIONS} onchange={selectScope} />
                    </div>
                  {:else}
                    <span class="ss-ranking-scope" data-testid="ranking-scope" title={t(SongSelectStrings.scopeLocalTitle)}>{t(SongSelectStrings.scopeLocal)}</span>
                  {/if}
                  <div class="ss-ranking-sort">
                    <!-- #50 D2：全球范围时排序锁在「分数」（官方 `Header.cs:134-139`：在线范围 `sortDropdown.Current.Value = Score; Disabled = true`）。 -->
                    <Dropdown variant="sheared" caption={t(ScoresStrings.sortCaption)} label={t(ScoresStrings.sortLabel)} testid="score-sort" unit="var(--ss-u)" value={onlineScope ? 'score' : scoreSortMode} disabled={onlineScope} options={SCORE_SORT_OPTIONS} onchange={(mode) => (scoreSortMode = mode)} />
                  </div>
                  <button
                    type="button"
                    class="ss-ranking-toggle ss-filter-control"
                    class:is-active={selectedModsFilter}
                    data-testid="selected-mods-filter"
                    role="switch"
                    aria-checked={selectedModsFilter}
                    title={t(SongSelectStrings.selectedModsTitle)}
                    onclick={toggleSelectedModsFilter}
                    use:hoverSounds={{ tag: 'selected-mods-filter' }}
                  >{t(SongSelectStrings.selectedMods)}</button>
                </div>
              {/if}
            </div>
            {#if detailsTab === 'details'}
              <!-- 120 / B-05：官方 `BeatmapDetailsArea.cs:71-98` 换页签时先 `currentContent.Hide()` 再 `Expire()`（走完隐藏动画才移除），新内容 `Show()`，两者交叉。
                   详情（`BeatmapMetadataWedge.cs:259-273`）：出现 300 ms OutQuint 淡入并从 −100 滑回 0（251，见 `tabContentIn`），隐藏 300 ms OutQuint 淡出并左移 100；
                   排行榜（`BeatmapLeaderboardWedge.cs:205-215`）：淡入 / 淡出各 300 ms OutQuint。离场的那一块由 `tabContentOut` 钉在原位、移出排版，不顶开新内容。 -->
              <div id="song-select-details-content" class="ss-metadata-wedge" role="tabpanel" aria-labelledby="song-select-details-tab" data-testid="metadata-wedge" in:tabContentIn={{ shift: 100 }} out:tabContentOut={{ shift: 100 }}>
                <div class="ss-wedge-decoration" aria-hidden="true"></div>
                <dl class="ss-metadata-grid">
                  <div><dt>{t(SongSelectStrings.metaMapper)}</dt><dd data-testid="metadata-creator">{globalSelected.diff.creator}</dd></div>
                  <!-- Official `BeatmapMetadataWedge.cs:353-356`：来源非空时可点（`AddToSearch`），否则纯文本「-」。 -->
                  <div><dt>{t(SongSelectStrings.metaSource)}</dt><dd data-testid="metadata-source">{#if selectedDetails && selectedDetails.source}<button type="button" class="ss-metadata-link" onclick={() => addToSearch(selectedDetails!.source)} use:hoverClickSounds={{ tag: 'metadata-link' }}>{selectedDetails.source}</button>{:else}{selectedDetails ? '—' : detailsLoadError ? t(SongSelectStrings.metaUnavailable) : t(SongSelectStrings.metaLoading)}{/if}</dd></div>
                </dl>
                <div class="ss-metadata-tags">
                  <span>{t(SongSelectStrings.metaTags)}</span>
                  <div class="ss-tag-list" data-testid="metadata-tags">
                    <!-- Official `BeatmapMetadataWedge.cs:358-361`：每个标签可点（`AddToSearch`）。 -->
                    {#each (tagsExpanded ? globalSelected.diff.tags : globalSelected.diff.tags.slice(0, 6)) as tag, index (`${index}:${tag}`)}
                      <button type="button" class="ss-metadata-link" data-testid="metadata-tag" onclick={() => addToSearch(tag)} use:hoverClickSounds={{ tag: 'metadata-link' }}>{tag}</button>
                    {:else}<span>—</span>{/each}
                    {#if globalSelected.diff.tags.length > 6}
                      <button type="button" class="ss-metadata-link ss-tag-more" data-testid="metadata-tags-more" aria-expanded={tagsExpanded} onclick={() => (tagsExpanded = !tagsExpanded)}>{tagsExpanded ? t(SongSelectStrings.tagsLess) : t(SongSelectStrings.tagsMore, { count: globalSelected.diff.tags.length - 6 })}</button>
                    {/if}
                  </div>
                </div>
              </div>
            {:else}
              <!-- No transformed/clipped shell around LeaderboardPanel: its fixed confirmation stays above Toolbar. -->
              <div id="song-select-ranking-content" class="ss-ranking-content" role="tabpanel" aria-labelledby="song-select-ranking-tab" in:fade={{ duration: 300, easing: quintOut }} out:tabContentOut={{ shift: 0 }}>
                {#if watchError}<p class="feedback error" data-testid="watch-error">{watchError}</p>{/if}
                <LeaderboardPanel
                  scores={onlineView ? onlineView.records : listedScores}
                  online={onlineView?.view ?? null}
                  onSignIn={requestLoginOverlay}
                  onOpen={(record) => handleOpenScore(record).catch(ignoreReportedStorageFailure)}
                  onWatch={(record) => handleWatch(record).catch(ignoreReportedStorageFailure)}
                  onUseMods={(acronyms) => setActiveMods(acronyms)}
                  onDeleteScore={(record) => handleDeleteScore(record).catch(ignoreReportedStorageFailure)}
                  sortMode={scoreSortMode}
                  showSortControl={false}
                  loading={!scoresLoaded}
                  maxCombo={selectedMaxCombo}
                />
              </div>
            {/if}
          {:else}
            <p class="feedback">{t(SongSelectStrings.selectDifficultyHint)}</p>
          {/if}
        </aside>
      {/if}
    </div>

    <div class="ss-col ss-col-right" data-testid="song-select-right">
      <!-- 官方 `FilterControl`（`Screens/Select/FilterControl.cs:108-205`）：固定行、不换行。
           行 1 = 搜索（`:124-135`）；行 1b = 星级滑块（`:136-166`）；行 2 = 排序 / 方向 / 分组（官方下拉行 `:169-205`；官方的收藏集下拉本站没有，spec Out of Scope）；
           43d已将现有Next随机移入页脚槽1（D71→43h承接后续随机语义）。行距与行内间距 = 5 单位（`:121`、`:178/:180`）。
           43f：每个控件都是 `.ss-filter-control`（或它的一份变体），尺寸取自下面 `style` 块的
           「43f 官方规则表」——同一字号、同一控件高、同一斜切；逐个控件的官方对应见该表。 -->
      <div class="ss-controls" class:is-disabled={controlsDisabled} data-testid="song-select-controls" bind:offsetHeight={controlsHeightPx}>
        <!-- 136：筛选栏的楔形底（官方 `FilterControl.cs:97-107` `WedgeBackground`，`Scale = (-1, 1)` 水平镜像、圆角 10、随整块斜切）。轮播的面板滑到它下面（出血），
             它画在面板之上、接指针（官方 `WedgeBackground` 是 `InputBlockingContainer`）。装饰层，不进无障碍树。 -->
        <div class="ss-filter-wedge" data-testid="song-select-filter-wedge" aria-hidden="true"></div>
        <div class="ss-filter-row" data-filter-row="1">
          <!-- 43f：官方 `FilterControl.cs:124-135` 把搜索框包在一层 `Shear = -OsuGame.SHEAR` 的容器里，
               容器本身承担斜切、搜索框本体正立。这里的 `<input>` 是**替换元素**（`::before` 不生效），
               所以斜切同样落在外层容器的 `::before` 装饰层上——结构、原因与官方那一层一致。 -->
          <div class="ss-search" class:is-resting={restingFocus}>
            <input
              class="ss-filter-control ss-filter-control--search"
              type="search"
              placeholder={controlsDisabled
                ? loading
                  ? t(SongSelectStrings.searchLoading)
                  : t(SongSelectStrings.searchEmptyLibrary)
                : t(SongSelectStrings.searchPlaceholder)}
              data-testid="search-input"
              data-text-box-profile={SONG_SELECT_SEARCH_PROFILE}
              disabled={controlsDisabled}
              aria-describedby="ss-search-status"
              bind:this={searchInput}
              bind:value={searchQuery}
              use:textInputSounds={{ allowCommit: false }}
              onfocusout={() => (restingFocus = false)}
              onpointerdown={() => (restingFocus = false)}
            />
            <!-- 43f：官方 `ShearedFilterTextBox` 比 `ShearedSearchTextBox` 高 12，就是为这一行：文字区缩到上半 `DrawHeight − 12`，
                 状态行（12 号 semibold）落在左下角（`ShearedFilterTextBox.cs:35-51`）。选歌页用它显示匹配数。 -->
            <span class="ss-search-status" id="ss-search-status" data-testid="search-match-count">{matchCountText}</span>
          </div>
          {#if filterInSheet}
            <!-- #192：手机版式的「筛选」钮，打开收着星级条、排序、分组的 Bottom Sheet。列表被筛过或分过组时右上角亮一个点。 -->
            <button
              type="button"
              class="ss-filter-control ss-filter-toggle"
              class:is-active={filterActive}
              data-testid="filter-toggle"
              aria-haspopup="dialog"
              aria-expanded={filterSheetOpen}
              disabled={controlsDisabled}
              onclick={() => (filterSheetOpen = true)}
              use:hoverClickSounds={{ enabled: !controlsDisabled, tag: 'filter-toggle' }}
            ><span class="ss-filter-icon"><Icon name="bars" /></span><span class="ss-filter-toggle-text">{t(SongSelectStrings.filterToggle)}</span>{#if filterActive}<span class="ss-filter-toggle-dot" data-testid="filter-toggle-dot" aria-hidden="true"></span>{/if}</button>
          {/if}
        </div>

        {#if !filterInSheet}{@render filterControlRows()}{/if}

        <!-- 43v：「仅看这一集」的提示条（官方 `FilterControl.ScopedBeatmapSetDisplay`，`FilterControl.ScopedBeatmapSetDisplay.cs`，规则表在 `songSelectScope.ts`）：筛选栏最后一行，
             整条可点退出，里面的「返回」钮同一动作；进入 / 退出 300 ms OutQuint 展开 / 收起（`:31,106-123`），退出时一层白色闪光从 1 淡出（`:121`）。
             文字「暂时显示 <集合显示名> 的全部难度」：集合名粗体（`:114-116`）。Esc 也退出（`handleFooterHotkey`）。 -->
        {#if scope}
          {@const scopedSet = sets.find((candidate) => candidate.id === scope!.setId)}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <div class="ss-scope-banner" data-testid="scope-banner" role="status" onclick={clickScopeBanner} use:hoverSounds={{ tag: 'scope-banner' }} transition:scopeBannerTransition>
            <span class="ss-scope-banner-text">{t(SongSelectStrings.scopeBannerPrefix)}<strong data-testid="scope-banner-title">{scopedSet ? setDisplayTitle(scopedSet) : ''}</strong>{t(SongSelectStrings.scopeBannerSuffix)}</span>
            <button
              type="button"
              class="ss-scope-banner-back"
              data-testid="scope-banner-back"
              use:hoverClickSounds={{ tag: 'scope-banner-back' }}
              onclick={(e) => {
                e.stopPropagation()
                unscope()
              }}>{t(SongSelectStrings.back)}</button
            >
            <span class="ss-scope-banner-flash" aria-hidden="true"></span>
          </div>
        {/if}
      </div>

      {#if loading}
        <!-- 16b S4：列表加载层（官方 `BeatmapCarousel` 的 `LoadingLayer`，生命周期见 `songSelectListLoading.ts` 文件头）。
             结构照官方：`Scroll`（列表本体，这里还没有行，只有它的外框）与 `loading`（层）是**兄弟**——压暗只作用在 `Scroll` 上，层里的加载指示不被压暗。
             层在 `ListLoadingGate` 放行之后才出现（首次进入立即，从游玩回来 250 ms 去抖）；读完后整个分支被真正的列表取代。 -->
        <div class="ss-list-loading" data-testid="list-loading" data-layer={listLoadingShown ? 'shown' : 'hidden'} aria-busy="true">
          <div class="ss-list-loading-scroll" class:is-dimmed={listLoadingShown} data-testid="list-loading-scroll"></div>
          {#if listLoadingShown}
            <div class="ss-list-loading-layer" data-testid="list-loading-layer">
              <LoadingSpinner testid="list-loading-spinner" label={t(SongSelectStrings.listLoading)} />
            </div>
          {/if}
        </div>
      {:else if sets.length === 0}
        {@const phoneExits = $phoneLayout !== null && (onBrowseOnline !== undefined || onOpenRoam !== undefined)}
        <div class="empty-state" class:is-phone={phoneExits} data-testid="empty-library">
          <p class="feedback">{t(SongSelectStrings.emptyLibrary)}</p>
          {#if phoneExits}
            <!-- #192：手机上手边多半没有 .osz 文件：首推在线找谱与漫游，导入 .osz 退为次要入口（同一个文件输入、同一条导入流程）。 -->
            <p class="feedback">{t(SongSelectStrings.emptyLibraryHintPhone)}</p>
            <div class="empty-state-actions">
              {#if onBrowseOnline}<button type="button" class="empty-state-primary" data-testid="empty-library-browse" use:hoverClickSounds={{ set: 'button', tag: 'empty-library-browse' }} onclick={onBrowseOnline}><span class="empty-state-icon" aria-hidden="true"><Icon name="layer-group" /></span>{t(SongSelectStrings.emptyLibraryBrowse)}</button>{/if}
              {#if onOpenRoam}<button type="button" class="empty-state-primary" data-testid="empty-library-roam" use:hoverClickSounds={{ set: 'button', tag: 'empty-library-roam' }} onclick={onOpenRoam}><span class="empty-state-icon" aria-hidden="true"><Icon name="music" /></span>{t(SongSelectStrings.emptyLibraryRoam)}</button>{/if}
              {#if CHANNEL_CAPS.filePicker}<button type="button" class="empty-state-secondary" data-testid="empty-library-import" use:hoverClickSounds={{ set: 'button', tag: 'empty-library-import' }} onclick={() => fileInput?.click()}>{t(SongSelectStrings.optionsImportOsz)}</button>{/if}
            </div>
          {:else}
            <p class="feedback">{t(SongSelectStrings.emptyLibraryHint, { options: t(SongSelectStrings.options), importOsz: t(SongSelectStrings.optionsImportOsz) })}</p>
            <!-- 41（D256）：空库的出路放在首屏，不用先找到页脚「选项」里的导入。与页脚「导入 .osz」是同一个文件输入、同一条导入流程。 -->
            {#if CHANNEL_CAPS.filePicker}
            <button type="button" class="empty-state-import" data-testid="empty-library-import" use:hoverClickSounds={{ set: 'button', tag: 'empty-library-import' }} onclick={() => fileInput?.click()}>{t(SongSelectStrings.optionsImportOsz)}</button>
            {/if}
          {/if}
        </div>
      {:else}
        <!-- 136：滚动元素带出血（官方 `SongSelect.cs:276-277` `BleedTop` / `BleedBottom`；`Carousel.cs:318` 滚动容器不裁剪）：绝对定位在右列里，
             上伸到选歌页顶、下伸到屏幕底，面板滑到筛选栏的楔形底下面、页脚后面（两者都画在它上面）。原来的位置（官方的轮播盒）由它后面的占位盒 `.ss-list-box` 保留。 -->
        <div
          class="ss-list"
          class:is-undimming={listUndim}
          style:--ss-undim-from={listUndim ? listUndimFrom.toFixed(4) : undefined}
          style:--ss-elastic-quarter={ELASTIC_QUARTER}
          style:scroll-padding-top="{listBleedTopPx}px"
          data-testid="beatmap-sets"
          bind:this={listEl}
          use:observeListClientSize
          bind:borderBoxSize={listBorderBox}
          onscroll={handleScroll}
          style:padding-top="{visible.length > 0 ? carousel.head : 0}px"
          style:top={listTopPx === null ? undefined : `calc(var(--ss-carousel-gap) + ${listTopPx}px)`}
        >
          <!-- 43g：首部留白是滚动口的 padding-top（官方首项从 y = vhh 排起，`Carousel.cs:858`；136 起滚动元素就是官方的整个可视区，
               见 `songSelectLayout.ts` 的 `carouselGeometry`）。第一个子元素仍是虚拟化的 leading spacer。 -->
          {#if visible.length > 0}
            <div style="height: {leadingHeight}px;"></div>
            {#each visibleItems as item, i (item.key)}
              {@const position = visibleRange.start + i}
              {@const panelHeight = panelLayout.heights[position]!}
              {@const panelGap = panelLayout.gaps[position]!}
              {#if item.kind === 'group'}
                {@const open = expansion.groupKey === item.groupKey}
                {@const groupStar = groupStarColours(item.groupKey)}
                <!-- 43o：分组标题（官方 `PanelGroup`，高 54 单位）。点它只切换展开，不选任何东西（R14）；数量胶囊 = `NestedItemCount`（R6），`N0` 格式（`PanelGroup.cs:153`）。 -->
                <div
                  class="ss-group-header"
                  class:is-expanded={open}
                  class:has-star-strip={groupStar !== null}
                  data-testid="group-header"
                  data-panel-kind="group"
                  in:panelIn|global
                  out:panelOut|global={item.key}
                  data-group-key={item.groupKey}
                  style:--ss-group-colour={groupStar?.colour}
                  style:--ss-group-surface={groupStar?.surface}
                  style:--ss-group-glow={groupStar?.colour}
                  style:--ss-group-icon={groupStar?.icon}
                  style:--ss-group-title={groupStar?.title}
                  style:--ss-edge-colour={groupStar?.colour}
                  style:--pl-accent={groupStar?.colour}
                  data-has-context-menu
                  data-keyboard-selected={isKeyboardSelected(item) ? 'true' : undefined}
                  data-lit={isLit(item) ? 'true' : undefined}
                  role="button"
                  tabindex="0"
                  aria-expanded={open}
                  style="height: {panelHeight}px; margin-top: {panelGap}px; transform: {panelTransform(position, item.key)}; --ss-panel-x: {panelStateUnits(item)}; --ss-panel-reserve: {panelMaxXOffsetUnits('group')};"
                  onclick={() => activate(item)}
                  onkeydown={(e) => handlePanelKeydown(e, item)}
                  oncontextmenu={(e) => openPanelMenu(e, { kind: 'group', item })}
                  use:hoverSounds={{ tag: 'carousel-panel:group' }}
                >
                  <span class="ss-group-chevron" aria-hidden="true"><svg viewBox="0 0 12 12" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg></span>
                  <span class="ss-group-title" data-testid="group-header-title">{item.title}</span>
                  <span class="ss-group-count" data-testid="group-header-count">{item.count.toLocaleString('en-US')}</span>
                  <PanelLayers itemKey={item.key} lit={isLit(item)} keyboard={isKeyboardSelected(item)} depth={panelDepthLayer('group')} {beat} {activation} />
                  <span class="ss-focus-ring" aria-hidden="true"></span>
                </div>
              {:else if item.kind === 'set'}
                {@const open = expansion.setKey === item.key}
                {@const first = item.rows[0]!}
                {@const meta = setMetadataOf(first)}
                {@const spread = setSpread(
                  first.set.sets.filter((d) => rowModeShown($playMode, d.mode)).map((d) => ({ key: diffKeyOf({ set: first.set, diff: d }), mode: d.mode, star: d.starRating })),
                  new Set(item.rows.map((r) => diffKeyOf(r))),
                )}
                {@const spreadOn = spread.shown && setSpreadEnabled({ expanded: open, scoped: scope !== null })}
                {@const barStar = Math.max(0, ...item.rows.map((r) => liveStarRating(r) ?? 0))}
                <!-- 43o：集合面板（官方 `PanelBeatmapSet`，高 72 单位）：两行（标题、艺术家，取集合元数据 = 存储顺序第一个难度，Q4）加一行色块条（R35）。面板上没有按钮（官方同）。
                     点它选推荐难度（= 显示顺序第一个，R22），已展开也不收起（R15）。 -->
                <div
                  class="ss-set"
                  class:is-expanded={open}
                  data-testid="beatmap-set"
                  data-panel-kind="set"
                  in:panelIn|global
                  out:panelOut|global={item.key}
                  data-set-id={item.setId}
                  data-has-context-menu
                  data-keyboard-selected={isKeyboardSelected(item) ? 'true' : undefined}
                  data-lit={isLit(item) ? 'true' : undefined}
                  role="button"
                  tabindex="0"
                  aria-expanded={open}
                  style="height: {panelHeight}px; margin-top: {panelGap}px; transform: {panelTransform(position, item.key)}; --ss-panel-x: {panelStateUnits(item)}; --ss-panel-reserve: {panelMaxXOffsetUnits('set')}; --ss-bar-colour: {starColour(barStar)};"
                  onclick={() => activate(item)}
                  onkeydown={(e) => handlePanelKeydown(e, item)}
                  oncontextmenu={(e) => openPanelMenu(e, { kind: 'set', item })}
                  use:hoverSounds={{ tag: 'carousel-panel:set' }}
                >
                  <!-- 49k：层结构照官方 `Panel` / `PanelBeatmapSet`（`Panel.cs:108-136,350-354`、`PanelBeatmapSet.cs:93-112,181-193`）：
                       最底层是整块的白色背景层（`Background`，展开时淡入）；左边是折角图标容器（`Icon`：收起宽 0，展开宽 18、高 22，内含 8 单位的右向 chevron）；
                       内容区（谱面背景图 + 文字 + 色块条，自带圆角并裁剪）的左缘 = 图标容器此刻的宽度，所以展开后左侧露出一条与面板同高、宽 18 的白条，背景图与文字都在它右边。
                       三者在 flex 行里并排：折角宽度一变，内容区的左缘就跟着走（官方 `Update()` 每帧把图标容器宽度写进内容区的左内边距，同一个效果）。 -->
                  <span class="ss-set-fold-bg" data-testid="set-fold-bg" aria-hidden="true"></span>
                  <span class="ss-set-chevron" data-testid="set-fold-icon" aria-hidden="true"><svg viewBox="0 0 12 12" focusable="false"><path d="M4.5 2.5 8 6 4.5 9.5" /></svg></span>
                  <div class="ss-set-content" data-testid="set-content">
                    <PanelBackground store={panelStrips} request={panelBackgroundRequest(first.set)} />
                    <div class="ss-set-text">
                      <div class="ss-set-title" data-testid="set-title">{metadataText(meta.title, meta.titleUnicode)}</div>
                      <div class="ss-set-artist" data-testid="set-artist">{metadataText(meta.artist, meta.artistUnicode)}</div>
                      {#if spread.shown}
                        <!-- 43v：色块条同时是「仅看这一集」的入口（官方 `PanelBeatmapSet.SpreadDisplay` 是 `OsuAnimatedButton`，`:212-215`）：已展开且当前没有处于该状态时可点，
                             其余时候是不可点的装饰——点击落到面板上，仍是激活面板（官方不可点时 `OnClick` 返回 false）。
                             49p：它在 `role="button"` 的面板里面，所以不能是 `<button>`（交互元素嵌在交互元素里：读屏把面板里的按钮压平、axe `nested-interactive`）。
                             鼠标路径留在这个 `<span>` 上（外观、悬停、眼睛都不变），键盘与读屏的路径是面板后面紧跟的那颗同名按钮（`.ss-spread-key`）。 -->
                        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                        <span
                          class="ss-spread"
                          class:is-actionable={spreadOn}
                          data-testid="set-spread"
                          title={spreadOn ? t(SongSelectStrings.spreadTitle) : undefined}
                          aria-hidden="true"
                          use:hoverClickSounds={{ set: 'button', enabled: spreadOn, tag: 'set-spread' }}
                          onclick={spreadOn
                            ? (e: MouseEvent) => {
                                e.stopPropagation()
                                scopeToSet(item.setId)
                              }
                            : undefined}
                        >
                          {#each spread.segments as segment (segment.rulesetId)}
                            <span class="ss-spread-icon" style="margin-left: calc(var(--ss-u) * {segment.iconMarginLeft});"><RulesetIcon mode={segment.mode} /></span>
                            {#each segment.chips as chip (chip.key)}
                              <span
                                class="ss-spread-chip"
                                class:is-dim={!chip.visible}
                                data-testid="set-spread-chip"
                                data-star={chip.star}
                                data-visible={chip.visible}
                                style="background-color: {starColourCss(chip.colour)}; margin-left: calc(var(--ss-u) * {chip.marginLeft});"
                              ></span>
                            {/each}
                            {#if segment.overflowVisible > 0}<span class="ss-spread-count" data-testid="set-spread-count">{segment.overflowVisible}</span>{/if}
                            {#if segment.overflowHidden > 0}<span class="ss-spread-count is-dim" data-testid="set-spread-count-hidden">+{segment.overflowHidden}</span>{/if}
                          {/each}
                          <!-- 49n：官方色块条最后有一个 12 单位的眼睛（`PanelBeatmapSet.SpreadDisplay.cs:85-92`，`FontAwesome.Solid.Eye`），与前一项相隔 5，初始透明，可点且被悬停时淡入（`:260-266`）。
                               只在可点时渲染（不可点时整个色块条是装饰）；显隐由样式里的 `:hover` 管。 -->
                          {#if spreadOn}<span class="ss-spread-eye" data-testid="set-spread-eye" aria-hidden="true"><Icon name="eye" /></span>{/if}
                        </span>
                      {/if}
                    </div>
                  </div>
                  <PanelLayers itemKey={item.key} lit={isLit(item)} keyboard={isKeyboardSelected(item)} depth={panelDepthLayer('set')} {beat} {activation} />
                  <span class="ss-edge-bar" aria-hidden="true"></span>
                  <span class="ss-focus-ring" aria-hidden="true"></span>
                </div>
                <!-- 49p：色块条可点时的键盘 / 读屏入口。面板（`role="button"`）的兄弟，不是后代：Tab 在面板之后紧接着到它，Enter / Space 与鼠标点色块条是同一个动作（`scopeToSet`），
                     可读名称与原来色块条按钮的一样。视觉上不占位（1×1、剪空、回收 1px 的外边距），键盘焦点环画在上面的色块条上（`.ss-set:has(+ .ss-spread-key:focus-visible)`）。
                     键盘激活不出声（`uiSoundActions.ts`：`click.detail === 0`），所以不挂音效 action。 -->
                {#if spreadOn}
                  <button type="button" class="ss-spread-key" data-testid="set-spread-key" aria-label={t(SongSelectStrings.spreadAria)} onclick={() => scopeToSet(item.setId)}></button>
                {/if}
              {:else}
                {@const row = item.row}
                {@const active = selectedDiffKey === item.diffKey}
                {@const inSet = item.kind === 'beatmap'}
                {@const star = liveStarRating(row)}
                {@const shownStar = rolledStar(rowStarKey(row), star)}
                {@const textSpectrum = starTextCss(star ?? 0)}
                {@const variant = difficultyVariantLabel(row)}
                {@const localRank = localRanks.get(localRankKey({ beatmapMd5: row.diff.beatmapMd5, mode: row.diff.mode }))}
                <!-- 43o：难度面板。集内（高 45）与单独成行（高 72）共用同一套着色：底色 = 星级色，其上水平渐变 `diffColour.Opacity(0.25) → 0`（`PanelBeatmap.cs:274-275`）；
                     ruleset 图标按星级文字色着色（`:280-283`）；星级显示是自己的不收缩元素（D161：1024×768 下不再被省略号吃掉）。
                     面板上没有按钮（官方同）：开始 / 收藏 / 标记 / 清空 / 隐藏都在右键菜单（`SoloSongSelect.cs:63-95`），删除在集合菜单与 Options 弹层；点选中的这一行 = 开局（`BeatmapCarousel.cs:380-385`）。 -->
                <div
                  class="ss-row"
                  class:ss-row-in-set={inSet}
                  class:active
                  data-star-band={starTextBand(star ?? 0)}
                  style="height: {panelHeight}px; margin-top: {panelGap}px; transform: {panelTransform(position, item.key)}; --ss-panel-x: {panelStateUnits(item)}; --ss-panel-reserve: {panelMaxXOffsetUnits(item.kind)}; --ss-diff-colour: {starColour(star ?? 0)};{textSpectrum ? ` --ss-diff-text: ${textSpectrum};` : ''}"
                  data-testid="beatmap-row"
                  data-diff-key={rowStarKey(row)}
                  data-panel-kind={item.kind}
                  in:panelIn|global
                  out:panelOut|global={item.key}
                  data-has-context-menu
                  data-keyboard-selected={isKeyboardSelected(item) ? 'true' : undefined}
                  data-lit={isLit(item) ? 'true' : undefined}
                  role="button"
                  tabindex="0"
                  onclick={() => activate(item)}
                  onkeydown={(e) => handlePanelKeydown(e, item)}
                  oncontextmenu={(e) => openPanelMenu(e, { kind: 'difficulty', row })}
                  use:hoverSounds={{ tag: `carousel-panel:${item.kind}` }}
                >
                  <!-- 46a：集内难度面板的副行没有模式文字（单独成行的面板有：`row.diff.mode`），图标又是 `aria-hidden`，读屏用户分不出同一个集合里这一行是 taiko 还是 mania（WCAG 1.1.1）。
                       补一段只给读屏的模式名，复用 `.ss-visually-hidden`；它在 `role="button"` 的行里，所以进入行的可访问名称。 -->
                  <!-- 43n：三角纹层（官方 `PanelBeatmap.cs:105-111`：`TrianglesV2`，ScaleAdjust 1.2、Thickness 0.01、Velocity 0.3，颜色 = 星级色的竖直渐变 0.25 → 0，`:277`）。
                       放在面板底色之上、内容之下（`.ss-row-tri` 的 `z-index: -1`：行因内联 `transform` 自成层叠上下文）。尺寸按单位排：高 = 面板高 ÷ u，宽 = 滚动口宽 ÷ u。 -->
                  <span class="ss-row-tri" aria-hidden="true">
                    <Triangles
                      variant="v2"
                      width={listWidth / layout.u}
                      height={panelHeight / layout.u}
                      unit="var(--ss-u)"
                      seed={panelSeed(item.key)}
                      scaleAdjust={1.2}
                      thickness={0.01}
                      velocity={0.3}
                      top="color-mix(in srgb, var(--ss-diff-colour) 25%, transparent)"
                      bottom="transparent"
                    />
                  </span>
                  <span class="ss-diff-icon" class:is-large={!inSet}>
                    <RulesetIcon mode={row.diff.mode} />
                    <span class="ss-visually-hidden" data-testid="row-mode-label">{RULESET_LABEL[row.diff.mode]}</span>
                  </span>

                  <!-- 43v：本地成绩等级（官方 `PanelLocalRankDisplay`，取数规则与出处在 `scores/localRank.ts`）：总分最高者的评级，没有成绩就不渲染（不占位）。尺寸 40 × 20 缩放 0.8 = 32 × 16 单位。
                       小牌是评级的唯一载体，可读名称由 `DrawableRank` 的 `role="img"` 给出；`data-rank` 是评级的枚举名（银色与普通 S / X 字母相同，只能靠它认）。 -->
                  {#if localRank}
                    <span class="ss-local-rank" data-testid="row-local-rank" data-rank={scoreRankName(localRank.rank)}>
                      <!-- #198：「对齐 stable」的导入皮肤带 `ranking-{评级}-small` 时换成它，没有就是本仓的小牌（`SkinRankBadge`）。 -->
                      <SkinRankBadge rank={localRank.rank} class="ss-local-rank-skin"><DrawableRank rank={localRank.rank} colourVar={localRank.colourVar} /></SkinRankBadge>
                    </span>
                  {/if}

                  {#if inSet}
                    <!-- 测试钩子，不是新元素——选中的这一行（`active`）的文字区带上开局钩子的 testid；点它 = 点选中的行 = 开局（`activate` 的 `present` 分支）。没选中的行不带。 -->
                    <div class="ss-row-text" data-testid={active ? 'start-difficulty' : undefined}>
                      <div class="ss-row-title">
                        {#if variant}<span class="ss-row-variant" data-testid="row-variant">{variant}</span>{/if}<span class="ss-row-version" data-testid="row-version">{row.diff.version}</span>
                        <span class="ss-row-mapper" data-testid="row-mapper">{t(ResultsStrings.mappedBy)} {row.diff.creator}</span>
                      </div>
                      <div class="ss-row-sub">
                        <span class="ss-star-pill" data-testid="row-star" style:--ss-diff-colour={shownStar === null ? undefined : starColour(shownStar)} style:--ss-diff-text={shownStar === null ? undefined : (starTextCss(shownStar) ?? (starTextBand(shownStar) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)'))}>{#if star === null}{t(SongSelectStrings.unknown)}{:else}<FixedWidthText text={formatStarRating(shownStar!)} exclude={STAR_PILL_EXCLUDE} /><span class="ss-star-icon"><Icon name="star" /></span>{/if}</span>
                        <StarCounter value={star ?? 0} />
                      </div>
                    </div>
                  {:else}
                    {@const standalone = standaloneSpread(
                      star ?? 0,
                      row.set.sets.filter((d) => d.difficultyFilename !== row.diff.difficultyFilename).map((d) => d.starRating),
                    )}
                    <!-- 252 / B-N3：单独成行的难度面板照官方 `PanelBeatmapStandalone.cs:104-176` 的四行：标题（Heading2）、艺术家（Caption1，上内边距 −2）、
                         难度行（`[键数] ` + 难度名 Body + 「mapped by 谱师」Caption1 Content2，上下内边距各 2）、星级胶囊 + 色块条。
                         没有文件名、没有模式文字（模式由左边的 ruleset 图标给出，读屏用 `row-mode-label`）。尺寸合计 18 + 12 + 20 + 17 = 67，加下内边距 4.8 = 面板高 72（官方 `PanelBeatmapStandalone.HEIGHT`）。 -->
                    <!-- 测试钩子，不是新元素——选中的这一行（`active`）的文字区带上开局钩子的 testid；点它 = 点选中的行 = 开局（`activate` 的 `present` 分支）。没选中的行不带。 -->
                    <div class="ss-row-text ss-row-text-standalone" data-testid={active ? 'start-difficulty' : undefined}>
                      <div class="ss-row-title" data-testid="row-title">{metadataText(row.diff.title, row.diff.titleUnicode)}</div>
                      <div class="ss-row-artist" data-testid="row-artist">{metadataText(row.diff.artist, row.diff.artistUnicode)}</div>
                      <div class="ss-row-sub-text ss-row-diffline">
                        {#if variant}<span class="ss-row-variant" data-testid="row-variant">{variant}</span>{/if}<span class="ss-row-version" data-testid="row-version">{row.diff.version}</span>
                        <span class="ss-row-mapper" data-testid="row-mapper">{t(ResultsStrings.mappedBy)} {row.diff.creator}</span>
                      </div>
                      <div class="ss-row-sub">
                        <span class="ss-star-pill" data-testid="row-star" style:--ss-diff-colour={shownStar === null ? undefined : starColour(shownStar)} style:--ss-diff-text={shownStar === null ? undefined : (starTextCss(shownStar) ?? (starTextBand(shownStar) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)'))}>{#if star === null}{t(SongSelectStrings.unknown)}{:else}<FixedWidthText text={formatStarRating(shownStar!)} exclude={STAR_PILL_EXCLUDE} /><span class="ss-star-icon"><Icon name="star" /></span>{/if}</span>
                        <!-- 43v：已处于「仅看这一集」时整个色块不显示（官方 `PanelBeatmapStandalone.SpreadDisplay.cs:152-155` 淡出）；否则它是入口，只有选中的这个面板上的才可点（`:262`）。 -->
                        {#if standalone.shown && scope === null}
                          {@const spreadOn = standaloneSpreadEnabled({ selected: active, scoped: false })}
                          <svelte:element
                            this={spreadOn ? 'button' : 'span'}
                            class="ss-spread ss-spread-standalone"
                            class:is-actionable={spreadOn}
                            data-testid="standalone-spread"
                            type={spreadOn ? 'button' : undefined}
                            aria-label={spreadOn ? t(SongSelectStrings.spreadAria) : undefined}
                            title={spreadOn ? t(SongSelectStrings.spreadTitle) : undefined}
                            aria-hidden={spreadOn ? undefined : 'true'}
                            onclick={spreadOn
                              ? (e: MouseEvent) => {
                                  e.stopPropagation()
                                  scopeToSet(row.set.id)
                                }
                              : undefined}
                          >
                            <span class="ss-spread-side">
                              {#each standalone.preceding as chip, ci (ci)}
                                <span class="ss-spread-chip is-other" data-testid="standalone-spread-chip" data-star={chip.star} style="background-color: {starColourCss(chip.colour)}; opacity: {chip.alpha};"></span>
                              {/each}
                            </span>
                            <span class="ss-spread-chip is-current" data-testid="standalone-spread-current" data-star={star ?? 0} style="background-color: {starColourCss(standalone.currentColour)};"></span>
                            <span class="ss-spread-side">
                              {#each standalone.succeeding as chip, ci (ci)}
                                <span class="ss-spread-chip is-other" data-testid="standalone-spread-chip" data-star={chip.star} style="background-color: {starColourCss(chip.colour)}; opacity: {chip.alpha};"></span>
                              {/each}
                            </span>
                            {#if standalone.notShown > 0}<span class="ss-spread-count" data-testid="standalone-spread-count">+{standalone.notShown}</span>{/if}
                            <!-- 49n：同集合面板的色块条，官方单独成行的版本也有这个眼睛（`PanelBeatmapStandalone.SpreadDisplay.cs:119-126,272`）。 -->
                            {#if spreadOn}<span class="ss-spread-eye" data-testid="standalone-spread-eye" aria-hidden="true"><Icon name="eye" /></span>{/if}
                          </svelte:element>
                        {/if}
                      </div>
                    </div>
                  {/if}
                  <PanelLayers itemKey={item.key} lit={isLit(item)} keyboard={isKeyboardSelected(item)} depth={panelDepthLayer(item.kind)} {beat} {activation} />
                  <span class="ss-edge-bar" aria-hidden="true"></span>
                  <span class="ss-focus-ring" aria-hidden="true"></span>
                </div>
              {/if}
            {/each}
            <div style="height: {trailingHeight}px;"></div>
            <!-- 末尾留白 = 官方轮播 `visibleHalfHeight`（`Carousel.cs:897`；夹取见 `songSelectLayout.ts` 的 `carouselGeometry`）：滚到底时
                 最后一行停在官方同一屏幕高度，不再被右下角 logo 压住。它排在虚拟化的 trailing spacer **之后**、
                 不进 `computeVisibleRange` 的行数。 -->
            <div data-testid="beatmap-list-tail" aria-hidden="true" style="height: {carousel.tail}px;"></div>
          {/if}
        </div>
        <!-- 136：占位盒 = 官方的轮播盒（`SongSelect.cs:264-289` 带上下内边距的那一层容器）：筛选栏之下、页脚之上 5 单位，吃满右列剩余高度。
             它不画任何东西、不接指针；无结果占位放在这里，跟官方一样在轮播盒里居中（`:284`），不随出血跑到整个选歌页的正中。
             排在列表**之后**：占位盒是定位元素，按树序画在列表之上，无结果占位里的「清除」等链接因此点得到（链接自己接指针）。 -->
        <div class="ss-list-box" data-testid="beatmap-sets-box" bind:this={listBoxEl} bind:borderBoxSize={listBoxBorderBox}>
          {#if visible.length === 0}
            <!-- 120 / B-09：官方 `NoResultsPlaceholder`（由 `SongSelect.cs:284` 放在轮播区，`RelativeSizeAxes = Both`、居中）。
                 结构（`NoResultsPlaceholder.cs:59-104`）：宽 300 的竖排，顶上 50×50 的幽灵图标（外边距 10），Title 字号的标题，下面一段可点的建议（上内边距 20）。
                 动效：出现 600 ms OutQuint 淡入、消失 200 ms OutQuint 淡出（`:117-125`）；每次筛选条件变化整块从 0.9 缩放回 1、1000 ms OutQuint，建议段 800 ms OutQuint 从 0 淡入（`:128-137`）；
                 图标 2000 ms InOutSine 上浮 10 再回落、循环（`:110-115`）。图标是本仓自绘的幽灵剪影（官方是 `Ghost` 着色器，素材边界不抄）。
                 建议只列本仓有的两条：有搜索文字时「清除」（`:153-161`，`RequestClearFilterText` → 搜索框清空，经同一个 250 ms 防抖），星级滑块不是默认值时「去掉」（`:163-175`，两端回默认）。
                 官方另外两条（开转谱 `:177-184`、在线搜索 `:187-193`）对应的功能本仓没有（spec Q39 无转谱；无联机），不列。
                 描述句保留原来的 `no-search-results` 测试名（文案就是官方 `NoMatchingBeatmapsDescription`）。 -->
            <div class="ss-no-results" data-testid="no-results-placeholder" in:fade|global={{ duration: 600, easing: quintOut }} out:fade={{ duration: 200, easing: quintOut }}>
              {#key appliedCriteriaSignature}
                <div class="ss-no-results-body" data-testid="no-results-body" in:noResultsBounce|global>
                  <svg class="ss-no-results-icon" data-testid="no-results-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M12 2.5c-4.1 0-7.5 3.4-7.5 7.5v11.2l2.5-1.9 2.5 1.9 2.5-1.9 2.5 1.9 2.5-1.9 2.5 1.9V10c0-4.1-3.4-7.5-7.5-7.5zM8 10a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0zm4.8 0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0z" /></svg>
                  <p class="ss-no-results-title" data-testid="no-results-title">{t(SongSelectStrings.noResultsTitle)}</p>
                  <div class="ss-no-results-text" in:fade|global={{ duration: 800, easing: quintOut }}>
                    <p data-testid="no-search-results">{t(SongSelectStrings.noResults)}</p>
                    {#if appliedSearchQuery.trim() !== ''}
                      {@const parts = linkParts(t(SongSelectStrings.noResultsTryClearSearch, { link: '{link}' }))}
                      <p class="ss-no-results-bullet">{parts[0]}<button type="button" class="ss-no-results-link" data-testid="no-results-clear-search" onclick={clearSearchFromPlaceholder} use:hoverClickSounds={{ tag: 'no-results-link' }}>{t(SongSelectStrings.noResultsClearSearchLink)}</button>{parts[1]}</p>
                    {/if}
                    {#if starRangeFilter(appliedStarRange) !== undefined}
                      {@const parts = linkParts(t(SongSelectStrings.noResultsTryRemoveStars, { link: '{link}', lower: formatStarBound(appliedStarRange.lower, 'lower'), upper: formatStarBound(appliedStarRange.upper, 'upper') }))}
                      <p class="ss-no-results-bullet">{parts[0]}<button type="button" class="ss-no-results-link" data-testid="no-results-clear-stars" onclick={clearStarRangeFromPlaceholder} use:hoverClickSounds={{ tag: 'no-results-link' }}>{t(SongSelectStrings.noResultsRemoveStarsLink)}</button>{parts[1]}</p>
                    {/if}
                    {#if switchModeTarget !== null}
                      <!-- 301（本仓自加，官方没有）：当前模式一张谱面都没有、库里有别的模式时，建议切过去。版式照上面两条。 -->
                      {@const parts = linkParts(t(SongSelectStrings.noResultsTrySwitchMode, { link: '{link}' }))}
                      <p class="ss-no-results-bullet">{parts[0]}<button type="button" class="ss-no-results-link" data-testid="no-results-switch-mode" onclick={switchToOtherMode} use:hoverClickSounds={{ tag: 'no-results-link' }}>{t(SongSelectStrings.noResultsSwitchModeLink)}</button>{parts[1]}</p>
                    {/if}
                  </div>
                </div>
              {/key}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <!-- 43d: SongSelect.cs:349-380 fixes Mods/Random/Options in that order. Extra local actions live in Options. -->
  <!-- #199：底栏是共享组件（`./footer/ScreenFooter.svelte`，官方 `ScreenFooter`），漫游台用的是同一个；高度、返回钮、按钮槽的起点与间距只在组件里有一份。
       这一层包裹只管选歌页自己的事：页脚的进出场与按住揭示的位移（`transform` 不能落在底栏上，见组件头注释）、浮层色相（`--ss-footer-*`）、Mods 徽标拉宽的状态类。
       16b S4：返回钮（`src/shell/ScreenBackButton.svelte`）与过渡屏是同一个组件。 -->
  <div class="ss-footer" class:is-mods-none={activeMods.length === 0} class:is-reveal-hidden={revealFooterHidden} class:is-overlay-hue={footerPanel === 'mods'} class:is-footer-above={footerPanel === 'mods' || exiting.mods} data-testid="song-select-footer">
    <ScreenFooter backTestid="footer-back" onBack={handleFooterBack}>
      {#snippet buttons()}
        <button type="button" class="ss-footer-button ss-footer-button-mods" style:--ss-slot="0" data-testid="footer-mods" disabled={modsButtonDisabled} aria-expanded={footerPanel === 'mods'} onclick={(event) => void toggleFooterPanel('mods', originOfClick(event, 'footer-mods'))} oncontextmenu={deselectAllModsFromFooter} use:footerFlash use:hoverClickSounds={{ enabled: !modsButtonDisabled, tag: 'footer-mods' }}>
          <span class="ss-footer-button-icon" aria-hidden="true"><Icon name="exchange-alt" /></span>
          <!-- 120 / B-11：文字固定（官方 `FooterButtonMods.cs:95` `Text = SongSelectStrings.Mods`）；数量只在上方摘要条里出现（溢出时的「N MODS」，`:340`）。 -->
          <span class="ss-footer-button-text">{t(SongSelectStrings.mods)}</span>
          <!-- #192：竖屏收掉了按钮上方的摘要条（放不下），已选 mod 的个数改成按钮右上角的角标。 -->
          {#if $phoneLayout === 'portrait' && activeMods.length > 0}<span class="ss-footer-mods-badge" data-testid="footer-mods-badge" aria-label={t(SongSelectStrings.modsCountAria, { count: activeMods.length })}>{activeMods.length}</span>{/if}
          <span class="ss-footer-flash" data-testid="footer-flash" aria-hidden="true"></span>
        </button>
        <!-- 43h：官方 `FooterButtonRandom.cs`——点击 Next、Shift+点击 / 右键回退；按住 Shift 文字换成「回退」；
             回退时一份「回退」下落淡出、常驻文字淡入（规则与出处见 script 里 43h 那一节）。 -->
        <button
          type="button"
          class="ss-footer-button ss-footer-button-random"
          class:is-sunk={footerPanel === 'mods'}
          inert={footerPanel === 'mods'}
          style:--ss-slot="1"
          data-testid="random-button"
          data-mode={randomRewindLabel ? 'rewind' : 'random'}
          disabled={randomDisabled}
          onclick={(event) => activateRandom(event.shiftKey)}
          onpointerdown={handleRandomPointerDown}
          onpointerup={handleRandomPointerUp}
          oncontextmenu={(event) => event.preventDefault()}
          use:footerFlash
          use:hoverClickSounds={{ enabled: !randomDisabled, tag: 'footer-random' }}
        >
          <span class="ss-footer-button-icon" aria-hidden="true"><Icon name="random" /></span>
          <span class="ss-footer-button-text">
            {#key randomRewindSeq}
              <span class="ss-random-labels" class:is-fading-in={randomRewindSeq > 0} data-testid="random-button-labels">
                <span class="ss-random-label" class:is-off={randomRewindLabel} data-testid="random-label-random">{t(SongSelectStrings.random)}</span>
                <span class="ss-random-label" class:is-off={!randomRewindLabel} data-testid="random-label-rewind">{t(SongSelectStrings.rewind)}</span>
              </span>
            {/key}
            {#each randomFallingRewinds as id (id)}
              <span class="ss-random-falling" aria-hidden="true" data-testid="random-falling-rewind" onanimationend={() => dropFallingRewind(id)}>{t(SongSelectStrings.rewind)}</span>
            {/each}
          </span>
          <span class="ss-footer-flash" data-testid="footer-flash" aria-hidden="true"></span>
        </button>
        <button type="button" class="ss-footer-button ss-footer-button-options" class:is-sunk={footerPanel === 'mods'} inert={footerPanel === 'mods'} style:--ss-slot="2" data-testid="footer-options" aria-expanded={footerPanel === 'options'} onclick={(event) => void toggleFooterPanel('options', originOfClick(event, 'footer-options'))} use:footerFlash use:hoverClickSounds={{ tag: 'footer-options' }}>
          <span class="ss-footer-button-icon" aria-hidden="true"><Icon name="cog" /></span><span class="ss-footer-button-text">{t(SongSelectStrings.options)}</span>
          <span class="ss-footer-flash" data-testid="footer-flash" aria-hidden="true"></span>
        </button>
      {/snippet}
      {#snippet end()}
        <!-- #192：竖屏的「开始游玩」主按钮，取代页脚右下的 logo（竖屏放不下整颗 logo，只露半截）。与 logo、Enter 同一个动作（`startSelected`），可用条件同 logo（`canStartSelected`）。
             Mods 浮层打开时同 Random / Options 一起沉下去。 -->
        {#if $phoneLayout === 'portrait'}
          <button
            type="button"
            class="ss-footer-play"
            class:is-sunk={footerPanel === 'mods'}
            inert={footerPanel === 'mods'}
            data-testid="footer-play"
            disabled={!canStartSelected}
            aria-label={t(SongSelectStrings.logoStartAria)}
            onclick={startSelected}
            use:hoverClickSounds={{ enabled: canStartSelected, tag: 'footer-play' }}
          >
            <span class="ss-footer-play-face" aria-hidden="true"></span>
            <span class="ss-footer-play-icon" aria-hidden="true"><Icon name="play-circle" /></span>
            <span class="ss-footer-play-text">{t(SongSelectStrings.footerPlay)}</span>
          </button>
        {/if}

      {/snippet}
      <!-- 43j（故事 188）：官方 `FooterButtonMods.UnrankedBadge`（`FooterButtonMods.cs:391-434`）。
           位置：`Margin.Left = BUTTON_WIDTH + 5`、`Y = -5`、`Origin = BottomLeft`、高 `BAR_HEIGHT` = 30（`:397-404`）——
           即摘要条右边 5 单位、底边同在 Mods 按钮顶边之上 5 单位；橙底、2 单位白边、「UNRANKED」黑字 14 号粗体、左右各 15（`:406-431`）。
           显隐（`updateDisplay`，`:214-250`，240ms OutQuint）：有 mod 且任一不 Ranked ⇒ X 归 0 + 淡入；有 mod 但全 Ranked ⇒
           X 移到 −自身宽度 + 淡出；没有 mod ⇒ Y 下沉 20 + 淡出。三态用同一条 `transform` 过渡表达。
           层叠：官方 `Depth = float.MaxValue`（`:399`）= 画在摘要条后面，所以它在 DOM 里排在摘要条之前。
           按钮自己拉宽（`:236,243`）、邻居右移：本仓也做（leader 裁定 2026-10-15 第 3 条），用 `<main>` 上的 `--ss-mods-extra` 驱动，见 `<style>` 里 `.ss-footer-button-mods`。 -->
      <div
        class="ss-footer-unranked-badge"
        class:is-unranked={activeMods.length > 0 && modsUnranked}
        class:is-ranked={activeMods.length > 0 && !modsUnranked}
        data-testid="footer-unranked-badge"
        bind:borderBoxSize={unrankedBadgeBox}
        title={t(SongSelectStrings.modsUnrankedTitle)}
        aria-hidden={!(activeMods.length > 0 && modsUnranked)}
      >
        <span class="ss-footer-unranked-badge-text">{t(SongSelectStrings.modsUnrankedBadge)}</span>
      </div>
      <!-- 摘要条（PLAN:52 / `FooterButtonMods.cs:102-165`）：宽高与 Mods 按钮同宽（116×30，
           `ScreenFooterButton.cs:32`、`FooterButtonMods.cs:41`），底边贴在按钮顶边之上 5
           （`Y = -5`、Origin BottomLeft、`.ss-footer` 内绝对定位），圆角同页脚按钮。
           整个元素作为**叶子**做 240ms 上移淡入/下移淡出（`:211-247`），不碰任何祖先的层叠属性。
           Unranked 徽标是它右边的兄弟叶子（见下一块注释）。 -->
      <div
        class="ss-footer-mods-summary"
        class:is-visible={activeMods.length > 0}
        data-testid="footer-mods-summary"
        data-trend={modsScoreMultiplier > 1 ? 'up' : modsScoreMultiplier < 1 ? 'down' : 'none'}
        aria-hidden={activeMods.length === 0}
      >
        <!-- 49h：官方 `FooterButtonMods.Update`（`:264-275`）在 mod 显示宽于 65% 容器时显示 `overflowModCountDisplay`（`ModCountText`，`:277-341`）：
             铺满那个容器的一层「{n} MODS」（底 `Background3` 0.8 不透明、14 粗体、300 ms OutExpo 淡入淡出），悬停提示列出全部已选 mod。
             本仓：65% 容器是 `.ss-footer-mods-summary-box`（裁剪盒），文字在里面，放不下就叠计数层、文字被盒子裁掉而不出省略号；
             `footer-mods-summary-mods` 仍是只含缩写文字的那个节点（既有 spec 读它）。 -->
        <div class="ss-footer-mods-summary-box" bind:this={modsSummaryBox}>
          <span class="ss-footer-mods-summary-mods" data-testid="footer-mods-summary-mods" bind:this={modsSummaryText}>{activeMods.join(' ')}</span>
          <span class="ss-footer-mods-count" class:is-shown={modsCountShown} data-testid="footer-mods-count" aria-hidden="true">{modsCountText}</span>
        </div>
        <span class="ss-footer-mods-summary-multiplier" data-testid="footer-mods-summary-multiplier">{formatScoreMultiplier(modsScoreMultiplier)}</span>
        <!-- 官方 `ModOverflowTooltip`（`:343-388`）：`Background5` 圆角 10 的底、`ModFlowDisplay` 最宽 400；本仓画缩写文字（素材边界），悬停计数层时 240 ms OutQuint 淡入。读屏已经能读到摘要条里的缩写，所以这里 `aria-hidden`。 -->
        <div class="ss-footer-mods-tooltip" data-testid="footer-mods-tooltip" aria-hidden="true">
          {#each activeMods as acronym (acronym)}<span class="ss-footer-mods-tooltip-item" data-testid="footer-mods-tooltip-item">{acronym}</span>{/each}
        </div>
      </div>
      <!-- 43u（D172）：浮层的页脚内容，官方 `ModSelectFooterContent`（`ModSelectFooterContent.cs:55-92`）：左侧「全部取消」，右侧排名信息与谱面属性显示。
           它是页脚的子节点（官方挂在 `ScreenFooter.overlayContentContainer`，`ScreenFooter.cs:94-101`），不在浮层主体里；Random / Options 被藏起之后 60 ms 才显示（`ScreenFooter.cs:282`），
           显示 400 ms OutQuint 移到 0 并淡入、隐藏 200 ms OutQuint 上移 20 并淡出（`ModSelectFooterContent.cs:171-181`）。规则表见 `<style>`。 -->
      {#if footerContentPresent}
        <div
          class="ss-footer-content"
          class:is-shown={modsFooterShown}
          inert={!modsFooterShown}
          data-testid="mods-footer-content"
          data-stacked={footerStacked ? 'true' : 'false'}
          ontransitionend={handleModsFooterTransitionEnd}
        >
          <button type="button" class="ss-mod-deselect" data-testid="mod-deselect-all" disabled={!deselectAllEnabled} onclick={deselectAllMods} use:hoverClickSounds={{ enabled: deselectAllEnabled, tag: 'mod-deselect-all' }}><span class="ss-mod-deselect-text">{t(SongSelectStrings.modsDeselectAll)}</span></button>
          <div class="ss-footer-info" class:is-stacked={footerStacked} bind:this={footerInfoEl}>
            <!-- 43j（故事 188）：官方 `RankingInformationDisplay`（`RankingInformationDisplay.cs:136-154`）的 Ranked / Unranked 文字，由「选中的 mod 里有没有 `Ranked == false`」驱动
                 （`ModSelectFooterContent.cs:135`）。官方文字与说明来自 `ModSelectOverlayStrings.cs:66-81`；说明用中文改写，放在 `title` 里（官方是悬停提示）。
                 43u：这块从浮层主体挪进页脚行，右半是分数倍率（`:101-119`，250 ms 滚动）；变化时闪一下（`:157-163`）。 -->
            <div class="ss-mod-ranking" class:is-unranked={modsUnranked} data-testid="mod-ranking-status" data-ranked={modsUnranked ? 'false' : 'true'}>
              {#key `${modsUnranked}|${modsScoreMultiplier}`}<span class="ss-mod-ranking-flash" aria-hidden="true"></span>{/key}
              <span class="ss-mod-ranking-state">
                <span
                  class="ss-mod-ranking-text"
                  data-testid="mod-ranking-text"
                  title={modsUnranked ? t(SongSelectStrings.modsUnrankedTitle) : t(SongSelectStrings.modsRankedTitle)}
                >{modsUnranked ? t(SongSelectStrings.modsUnranked) : t(SongSelectStrings.modsRanked)}</span>
              </span>
              <span
                class="ss-mod-ranking-multiplier"
                data-testid="mod-ranking-multiplier"
                data-trend={modsScoreMultiplier > 1 ? 'up' : modsScoreMultiplier < 1 ? 'down' : 'none'}
                title={t(SongSelectStrings.modsScoreMultiplier)}
                use:rolling={{ value: modsScoreMultiplier, format: formatScoreMultiplier }}
              ></span>
            </div>
            <!-- 官方 `BeatmapAttributesDisplay`（`BeatmapAttributesDisplay.cs`）：左半星级与 BPM，右半难度属性；默认折叠（`:38,76`），折叠且没被悬停时右半不可见，250 ms OutQuint。 -->
            <div
              class="ss-mod-attributes"
              role="group"
              aria-label={t(SongSelectStrings.modsAttributes)}
              class:is-expanded={attributesExpanded}
              data-testid="mod-attributes"
              data-collapsed={attributesCollapsed ? 'true' : 'false'}
              onpointerenter={() => (attributesHovered = true)}
              onpointerleave={() => (attributesHovered = false)}
            >
              <span class="ss-mod-attr-left">
                {#if globalSelected}
                  <span class="ss-mod-attr-star" data-testid="mod-attributes-star" style:--ss-diff-colour={starColour(footerStar ?? 0)} style:--ss-diff-text={starTextBand(footerStar ?? 0) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)'}>
                    {#if footerStar === null}{t(SongSelectStrings.unknown)}{:else}{formatStarRating(footerStar)}<span class="ss-star-icon"><Icon name="star" /></span>{/if}
                  </span>
                  {#if footerBpm !== null}
                    <span class="ss-mod-attr-bpm" data-testid="mod-attributes-bpm" use:rolling={{ value: footerBpm, format: formatBpmValue }}></span>
                  {:else}
                    <span class="ss-mod-attr-bpm" data-testid="mod-attributes-bpm">—</span>
                  {/if}
                {/if}
              </span>
              <span class="ss-mod-attr-right" data-testid="mod-attributes-right">
                <span class="ss-mod-attr-right-inner">
                  {#each footerAttributes as attr (attr.label)}
                    <span class="ss-mod-attr" data-testid="mod-attribute-{attr.label.toLowerCase()}" data-effect={attributeEffect(attr.original, attr.value)}>
                      <span class="ss-mod-attr-label">{attr.label}</span>
                      <span class="ss-mod-attr-value" use:rolling={{ value: attr.value, format: formatAttributeValue }}></span>
                    </span>
                  {/each}
                </span>
              </span>
            </div>
          </div>
        </div>
      {/if}
    </ScreenFooter>
  </div>

  <!-- logo facade：中心在 (W − 76u, H − 36u)（`ScreenFooter.cs:143-145`，`LogoTrackingContainer.cs:77-80` 跟踪中心），
       直径 0.4 × 0.94 × 460 单位（`SongSelect.cs:78,785`；460 是代用值，见 `songSelectLayout.ts` `LOGO_BALL_UNITS`）。
       与官方一样压在列表与页脚之上；装饰穿透，只有稳定的圆形按钮响应开始。
       ⚠️ 不得给它或任何祖先加 `z-index` / `isolation` / `transform` / `filter` / `opacity < 1`：
       频谱环靠 `mix-blend-mode: plus-lighter` 对**页面**做加法（`LogoVisualiser.svelte` 注释与 D28 结案），
       祖先一旦成为层叠上下文，加法就只对它内部生效（`tests/05b-r11-blend-additive.spec.ts` 守这条）。
       43j 的淡出（Mods 浮层打开时）因此把 `opacity` 写在球与频谱环各自身上、不写在本包裹层上（`<style>` 里 `.ss-logo-facade` 之后的注释有实测读数；
       `tests/43j-logo-fade-additive.spec.ts` 守过渡中间帧）。 -->
  <div class="ss-logo-facade" class:is-reveal-hidden={revealFooterHidden} data-testid="song-select-logo" bind:this={logoFacadeEl}></div>

  <!-- 39i：皮肤的 SongSelect.json（`SongSelect.cs:306-310`：`SkinnableContainer(SongSelect)`，居中、相对尺寸 Both）。绝对定位、不加 z-index（见上面 logo facade 的警告）、不挡指针。 -->
  <SkinLayoutLayer container="SongSelect" ruleset={null} unit="var(--ss-u)" />
</main>

<!-- #192：手机版式的「筛选」Bottom Sheet（星级条、排序、分组）。抽屉挂在 body 下，样式变量不再从 `<main>` 继承：`layoutVars` 照抄一份在内容包装层上。 -->
{#if filterInSheet}
  <BottomSheet open={filterSheetOpen} title={t(SongSelectStrings.filterSheetTitle)} onclose={() => (filterSheetOpen = false)} testid="filter-sheet">
    <div class="ss-controls ss-filter-sheet" class:is-disabled={controlsDisabled} style={layoutVars} data-testid="filter-sheet-controls">
      {@render filterControlRows()}
    </div>
  </BottomSheet>
{/if}

<!-- 43v：轮播面板的右键菜单（43r 的组件；挂到 `document.body` 下）。触发区域是面板元素，上面打了 `data-has-context-menu`（右键绝对滚动据此让路）。 -->
<ContextMenu open={panelMenuOpen} x={panelMenuPoint.x} y={panelMenuPoint.y} items={panelMenuItems} label={t(SongSelectStrings.panelMenuLabel)} unit={layout.u} onSelect={onPanelMenuSelect} onClose={() => (panelMenuOpen = false)} anchor={panelMenuTargetElement} />

<ConfirmDialog open={clearScoreTarget !== null} title={t(ScoresStrings.clearTitle)} message={t(SongSelectStrings.clearDialogMessage, { version: clearScoreTarget?.version ?? '', count: clearScoreTarget?.ids.length ?? 0 })} confirmLabel={t(ScoresStrings.clearConfirm)} dangerous onConfirm={() => confirmClearSelectedScores().catch(ignoreReportedStorageFailure)} onCancel={() => (clearScoreTarget = null)} returnFocus={returnFocusToSearch} />

<!-- 35 号票：删除整份谱面集的二次确认——票面要求原样复用这个组件（不改交互形状）。`dangerous`
     恒为真：删除谱面集不可逆，跟上面「清空本地成绩」同一档危险级别。正文只有官方的那一句（`BeatmapDeleteDialog.cs:17`），
     不提成绩：删谱面集不删成绩记录，它们只是不再列出（官方只标 `DeletePending`，`Database/ModelManager.cs:205`）。 -->
<!-- 118 A-05：常挂，`open` 跟着 `deleteTarget` 走——原来 `{#if deleteTarget}` 一关就卸载，确认框的收起动画（`PopupDialog.cs:324-334`）走不了。 -->
{#if lastDeleteTarget}
  {@const shown = deleteTarget ?? lastDeleteTarget}
  <ConfirmDialog
    open={deleteTarget !== null}
    title={t(SongSelectStrings.deleteSetTitle)}
    message={t(SongSelectStrings.deleteSetMessage, { filename: shown.filename })}
    confirmLabel={t(ScoresStrings.deleteConfirm)}
    dangerous={true}
    onConfirm={() => confirmDeleteSet().catch(ignoreReportedStorageFailure)}
    onCancel={cancelDeleteSet}
    returnFocus={returnFocusToSearch}
  />
{/if}

<style>
  /* 43c 号追加票：官方「工具栏 / 三列 / 页脚」骨架，纵向铺满一屏、文档不滚动，只有列内部滚动。
   *
   * 几何的唯一来源是 `songSelectLayout.ts`（官方两层缩放链 → 选歌页单位 u；推导与逐行出处见该文件头），
   * 脚本把结果作为 px 长度的 CSS 变量写到本元素上（`--ss-u`、`--ss-col-*`、`--ss-footer-h`、`--ss-logo-*`、
   * `--ss-slot-*` 等），本样式里不再出现任何官方常数。不用容器查询单位：`container-type` 自带 layout
   * containment，会给 `position: fixed` 的后代换包含块。
   *
   * 本规则取代了 05b 关票时的几何 A / B（头部小 logo 的让位）与 35c / 43 / 43b 在这里登记的几项：
   * · DEBTS D58（`max-width: 1280px` 的偏离）：官方容器全宽、宽度上限在**列**上（`SongSelect.cs:203` 注释
   *   「used for max width implementation」、`:409-416` 列尺寸）⇒ 删掉 `max-width`，改为下面 `.ss-body` 的
   *   三列夹取。
   * · DEBTS D60（列序左右相反）：详情在左、列表在右，与官方 `:210-298` 及稿子 `design/screen-song-select.html`
   *   `:1172-1200` 同向。
   * · DEBTS D54（`#app` 的 `place-items: center` 让本元素按内容收缩）：`width: 100%` 保留（理由不变，见 35c 的
   *   实拍记录 `/<agent-pool>/shared/osu-web-evidence/35c-d54/`）；「筛选栏不因库小而换行」改由固定行（`.ss-filter-row`
   *   `flex-wrap: nowrap`）保证，不再依赖内容宽。
   * · 头部小 logo（D=48、按频谱环包络让位 36px）整套撤除：logo 改到页脚右下的官方位置与官方尺寸（见
   *   `.ss-logo-facade`），与官方一样压在列表之上，不占版面。
   *
   * `position: relative` 只为给 logo facade 当包含块；**不加 `z-index`**——本元素若成为层叠上下文，频谱环的
   * `plus-lighter` 就只对它内部做加法（`App.svelte` 屏幕挂载处的注释、DEBTS D28 结案）。`overflow: clip`
   * 裁掉伸出视口的 logo 与频谱环、且不产生滚动容器（与 `hidden` 不同），文档因此没有滚动条。
   * 纵向：顶内边距 = 本仓工具栏高（`Toolbar.svelte` 固定 40 CSS px），三列铺到页脚顶，页脚在最下。 */
  main {
    position: relative;
    width: 100%;
    height: 100%; /* 151：随屏幕舞台的排版盒（同 `MainMenu.svelte` 的 `.menu-stage`，131）；宽度受限的视口上工具栏收起时排版盒比视口高，`100vh` 会让页脚浮在视口底之上 */
    overflow: clip;
    display: flex;
    flex-direction: column;
    padding-top: var(--toolbar-height, 2.5rem);
    color: var(--text-primary);
  }

  /* ============================================================================
   * 120 / B-03、B-04：进场与退场（官方 `../ppy-osu-ref/osu` @ pinned-b11b274d）。
   * 进场（`SongSelect.cs:663-669` `OnEntering` / `:671-689` `OnResuming` → `onArrivingAtScreen` → `updateWedgeVisibility` 的 `Show()`，`:835-837`）：
   *   左列（标题楔形 + 详情区）：`BeatmapTitleWedge.cs:207-211`、`BeatmapDetailsArea.cs:57-61` `MoveToX(0, ENTER_DURATION = 600, OutQuint)`（起点是隐藏态的 −150）+ `FadeIn(600 / 3 = 200, In)`；
   *   筛选栏：`FilterControl.cs:365-369` 同上，起点 +150；
   *   页脚：`ScreenFooter.cs:169-175` `PopIn` = `MoveToY(0, 500, OutQuint)`（起点是隐藏态的 `ScreenFooterButton.HEIGHT` = 75，`:177-186`）；
   *   页脚按钮：`ScreenFooter.cs:226-233,344-345` 从主菜单进来（之前没有页脚按钮）走 `AppearFromBottom(index × 30)`：`ScreenFooterButton.cs:268-276` 先在下方 100、透明，延迟后 240 ms OutCubic 移回 0 并淡入。
   * 动画在挂载那一刻播；129 起游玩 / 结算回来是同一个实例恢复，`.is-exiting` 摘掉时这几条进场动画重新开始（CSS 动画名单变了就重播），与官方 `OnResuming` 同样再 `Show()` 一遍；
   * 页脚按钮在挂起期间不挂进场动画（`animation: none`），恢复时同样重播：官方游玩屏没有页脚按钮，回来时 `SetButtons` 的旧按钮数为 0，走 `AppearFromBottom`（`ScreenFooter.cs:226-230`）。位移走单独的 `translate` 属性，不碰各元素已有的 `transform`（页脚的按住揭示、按钮的下沉）；`backwards` 填充，播完不留值。
   * 时长 / 缓动是官方的；起点距离 × `--ss-u`。左列是官方两个楔形的共同容器，整体平移与两个楔形各自平移同效（两者参数相同）。
   * 退场（`:691-695` `OnSuspending` → `onLeavingScreen` → `Hide()`）：同一组元素反向（左列 → −150、筛选栏 → +150、600 ms OutQuint，200 ms In 淡出；页脚 → +75、500 ms OutQuint），
   * 根节点 300 ms OutQuint 淡出 / 恢复时淡入由脚本按闭式取样播（`fadeRoot`）。挂起期间不接指针（`.is-unhittable`），淡出走完动画暂停、不算（`.is-dormant`，204 起子元素照常绘制、留住分块）。 */
  @keyframes ss-enter-from-left {
    from {
      translate: calc(var(--ss-u) * -150) 0;
    }
  }

  @keyframes ss-enter-from-right {
    from {
      translate: calc(var(--ss-u) * 150) 0;
    }
  }

  @keyframes ss-enter-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes ss-footer-enter {
    from {
      translate: 0 calc(var(--ss-u) * 75);
    }
  }

  @keyframes ss-footer-button-enter {
    from {
      translate: 0 calc(var(--ss-u) * 100);
      opacity: 0;
    }
  }

  @keyframes ss-leave-to-left {
    to {
      translate: calc(var(--ss-u) * -150) 0;
    }
  }

  @keyframes ss-leave-to-right {
    to {
      translate: calc(var(--ss-u) * 150) 0;
    }
  }

  @keyframes ss-leave-fade {
    to {
      opacity: 0;
    }
  }

  @keyframes ss-footer-leave {
    to {
      translate: 0 calc(var(--ss-u) * 75);
    }
  }

  .ss-col-left {
    animation:
      ss-enter-from-left 600ms var(--ease-out-quint) backwards,
      ss-enter-fade 200ms var(--ease-in-quad) backwards;
  }

  .ss-controls {
    animation:
      ss-enter-from-right 600ms var(--ease-out-quint) backwards,
      ss-enter-fade 200ms var(--ease-in-quad) backwards;
  }

  .ss-footer {
    animation: ss-footer-enter 500ms var(--ease-out-quint) backwards;
  }

  .ss-footer-button {
    animation: ss-footer-button-enter 240ms var(--ease-out-cubic) calc(var(--ss-slot, 0) * 30ms) backwards;
  }

  /* 退场期间与过渡屏并存：`.screen-stage` 是单格网格（`App.svelte` `.screen-stage > *` 都在 `grid-area: 1 / 1`），两屏本来就叠在同一格里，
   * 按树序选歌页画在上面，不用改定位。原先这里切成 `position: absolute; inset: 0`，开始那一帧要把整棵选歌页重排一遍
   * （本机 LoAF：开始那一帧里 41–46 ms 的强制样式与布局，去掉它之后不再出现）。 */
  /* 177 / 204：退在后面时整棵子树都不可命中。子树里有几处自己写了 `pointer-events: auto`（页脚 mod 计数、未计分徽标、无结果提示），
   * 继承来的 `none` 盖不住它们；原先淡出走完之后靠整棵子树 `visibility: hidden` 兜着，204 起挂起期间子元素仍参与绘制（`DORMANT_OPACITY`），所以这里逐个元素压住。 */
  main.is-unhittable,
  main.is-unhittable * {
    pointer-events: none !important;
  }

  /* 129 / 177 / 204：挂起且淡出走完。不用 `display: none`：保留滚动位置与量过的几何。
   * 只把根节点自己设成 `visibility: hidden`（它没有背景，本身不画任何东西），子元素照常参与绘制（`visible` 显式写回，不继承根节点的 hidden），
   * 分块因此留在合成器里（原因见脚本里的 `DORMANT_OPACITY`）；根节点的 hidden 让「选歌页此刻不在前台」在 DOM 上仍可判（`checkVisibility()`、自动化测试的可见性，129 起如此）。
   * 撤掉时只有根节点与直接子元素的样式要重算（子元素的 `visibility` 计算值不变，不往下传）。
   * 204：留着的分块不能跟着屏幕舞台重画。工具栏滑入滑出的 500 ms 里 `App.svelte` 逐帧改 `.screen-fit` 的宽高与缩放（131），
   * 进结算页、进过渡屏时选歌页正挂起在底下。远端 205 的填充窗口实测（`close-2026-11-14/c-reveal.md`）：
   *   - 不冻结：选歌页四个大层每拍重画、重新光栅，62 帧里光栅任务 283–481 个；
   *   - 只冻排版盒（脚本里的 `dormantSize` + `contain: strict`）：不再重画，但缩放一变仍按新比例重新光栅，188–317 个；
   *   - 再加 `will-change: transform`：合成器不再为缩放重新光栅，23–30 个，与选歌页整个 hidden 时同一量级。
   * 冻住的宽高是挂起那一刻的值；那时还在过渡屏上，工具栏全显，舞台是恒等。露面前一帧（`wake()`）撤掉：
   *   - 结算页 Esc 回来时工具栏全显，舞台恒等，宽高与冻住的相同，不重排；
   *   - 暂停「退出」时工具栏正从收起滑入，撤掉那一刻随舞台重排。这条路径本来就每帧随舞台重排，见报告的暂停一节。
   * `contain: strict` 与 `will-change: transform` 让根节点成为 fixed 定位的包含块。根节点本来就铺满 `.screen-fit`（它有变换，已经是包含块），位置不变。 */
  main.is-dormant {
    visibility: hidden;
    contain: strict;
    will-change: transform;
  }

  /* 204：退在后面时根节点的不透明度底值（淡出动画走完、被取消之后由它撑着；淡入在撤掉 `.is-exiting` 的同一帧起步，从同一个值起）。 */
  main.is-exiting {
    opacity: 0.0019; /* = 脚本里的 `DORMANT_OPACITY` */
  }

  /* 251 / A-04：退出栈（回主菜单）的 300 ms 淡出要画在主菜单之上。主菜单在 DOM 里排在选歌页之后、自带不透明的舞台背景，不抬高的话淡出整个被它盖住，玩家看到的是一帧切换。
   * 官方同样如此：屏幕按推入顺序加进栈（osu-framework `ScreenStack.cs:153` `AddInternal`），退出的屏走完变换才 `Expire()`（`:318`），这段时间它在恢复的那一屏之上。
   * 这里破例给根节点 `z-index`（平时禁止，见 logo facade 的注释）：退场中本屏不接输入、页脚 logo 已交给主菜单，淡出走完即卸载，层叠上下文只活这 300 ms。 */
  main.is-leaving-stack {
    z-index: 1;
  }

  main.is-dormant > * {
    visibility: visible;
  }

  main.is-exiting .ss-col-left {
    animation:
      ss-leave-to-left 600ms var(--ease-out-quint) forwards,
      ss-leave-fade 200ms var(--ease-in-quad) forwards;
  }

  main.is-exiting .ss-controls {
    animation:
      ss-leave-to-right 600ms var(--ease-out-quint) forwards,
      ss-leave-fade 200ms var(--ease-in-quad) forwards;
  }

  main.is-exiting .ss-footer {
    animation: ss-footer-leave 500ms var(--ease-out-quint) forwards;
  }

  main.is-exiting .ss-footer-button {
    animation: none;
  }

  /* 43q：选歌页大背景。绝对定位铺满 `<main>`（含顶部工具栏让出的内边距），负 z-index 把它放到 `<main>` 内容之下；不建层叠上下文的前提见 logo facade 的注释。 */
  .ss-background {
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
  }

  /* 读屏可见、视觉隐藏（`<h1>` 标题与页脚导入按钮里的原生文件框）。 */
  .ss-visually-hidden {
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

  /* 三列：官方 `SongSelect.cs:413-416` 左 `Relative(0.5, maxSize: 700 + bonus·100)`、中 `Dimension()`（Distributed）、
   * 右 `Relative(0.5, minSize: 500, maxSize: 700 + bonus·300)`；framework `GridContainer.cs:270-271` 先取 50%、
   * `:310` 再夹取 ⇒ 正好是 CSS `clamp(min, 50%, max)`。`50%` 解到本元素的宽（= 视口宽），min / max 是
   * `songSelectLayout.ts` 按 u 换好的 px。中列不放元素，`minmax(0, 1fr)` 吃掉余量。 */
  .ss-body {
    /* 49q：给左侧压暗层（`.ss-left-dim`）当包含块。`relative` 不建层叠上下文、不影响 `position: fixed` 后代的包含块（那条禁令说的是 `transform` / `filter` / `contain`）。 */
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    /* 43q 按住揭示：静息时 `transform: none`、`opacity: 1`（不建包含块与层叠上下文）；揭示时由 `<main>` 上的变量驱动（时长与缓动见 `songSelectBackground.ts`）。 */
    transform: var(--ss-reveal-transform, none);
    opacity: var(--ss-reveal-opacity, 1);
    transition:
      transform var(--ss-reveal-scale-ms, 0ms) var(--ease-out-quint),
      opacity var(--ss-reveal-opacity-ms, 0ms) var(--ease-out-quint);
    display: grid;
    grid-template-columns:
      clamp(0px, 50%, var(--ss-col-left-max))
      minmax(0, 1fr)
      clamp(var(--ss-col-right-min), 50%, var(--ss-col-right-max));
    grid-template-rows: minmax(0, 1fr);
  }

  /* 49q：左侧渐变压暗层（官方 `SongSelect.cs:197-202`：`Box`，`RelativeSizeAxes = Both`、`Width = 0.6`、`ColourInfo.GradientHorizontal(Black.Opacity(0.3), Black.Opacity(0))`）。
   * 左缘 = 内容区左缘、宽 = 内容区宽 × 0.6、上下沿 = 内容区上下沿（`.ss-body` 在页脚之上）；黑 30% → 0 的线性渐变。同色（黑）两端的 alpha 插值没有色相偏移。
   * 层序：`z-index: -1` 把它放到楔形与轮播（两列都是 auto）之下；静息时 `.ss-body` 不建层叠上下文，它与 `.ss-background`（同为 −1、树序在前）落在同一个负层里，树序在背景之后 ⇒ 在背景之上；
   * 揭示时 `.ss-body` 带 `opacity < 1` 成为层叠上下文，它在里面仍是最底层，随 `.ss-body` 一起淡出。 */
  .ss-left-dim {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    width: 60%;
    z-index: -1;
    pointer-events: none;
    background: linear-gradient(to right, rgb(0 0 0 / 0.3), rgb(0 0 0 / 0));
  }

  /* 120 / B-07：右列的横向渐变底（官方 `SongSelect.cs:257-261`：`Box`，`Anchor/Origin = TopRight`、`RelativeSizeAxes = Both`、`GradientHorizontal(Black.Opacity(0), Black.Opacity(0.5))`，
   * 放在右列那一格（`mainGridContainer` 第 3 列）里、轮播与筛选栏之下）。`.ss-body` 是网格容器，绝对定位的子项用 `grid-column: 3` 就以第 3 列那一格为包含块，宽高随列走。
   * 层序同 `.ss-left-dim`：`z-index: -1`，在背景之上、两列内容之下。 */
  .ss-right-gradient {
    position: absolute;
    grid-column: 3;
    grid-row: 1;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: linear-gradient(to right, rgb(0 0 0 / 0), rgb(0 0 0 / 0.5));
  }

  /* 列的上下内边距 = 5 单位：右列沿用官方轮播容器的 `Bottom = 5`（`SongSelect.cs:270`）与筛选栏顶的 5
   * （`FilterControl.cs:93,113`）；左列同取 5 单位，使详情顶与筛选栏顶齐平。 */
  .ss-col {
    grid-row: 1;
    min-width: 0;
    min-height: 0;
    padding-block: var(--ss-carousel-gap);
  }

  /* 左列：屏幕边距 12 单位（`OsuGame.cs:118` `SCREEN_EDGE_MARGIN`）；内容超高时在列内滚动。
   * 43d内容使用左列可用宽，装饰负出血在此裁掉；不变换含确认框的内容祖先。 */
  .ss-col-left {
    grid-column: 1;
    padding-left: var(--ss-edge);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ss-filter-gap);
  }

  /* 右列：筛选栏 → 占位盒（官方轮播盒），间距 5 单位；占位盒吃满剩余高度。列表本身带出血、绝对定位（见 `.ss-list`），在自己内部滚动。
   * 「占位盒顶 = 筛选栏底 + 5 单位」是**结构类比**：官方轮播顶是常数 136 单位（`SongSelect.cs:269`），
   * 与筛选栏实际高度无关；本仓筛选栏行高取自浏览器控件，只能保持同一个相对关系。右缘留屏幕边距 12 单位。 */
  .ss-col-right {
    /* 136：给带出血的列表（`.ss-list`，绝对定位）当包含块。`relative` 不建层叠上下文。 */
    position: relative;
    grid-column: 3;
    padding-right: var(--ss-edge);
    display: flex;
    flex-direction: column;
    gap: var(--ss-carousel-gap);
  }

  .feedback {
    color: var(--text-secondary);
  }

  .feedback.error {
    color: var(--danger);
  }

  .ss-col-left > .feedback {
    margin: 0;
  }

  /* 16b S4：列表加载层。外框 = 官方 `BeatmapCarousel` 的整块区域（吃满剩余高度，与 `.ss-list` 同一个位置）；`container-type: size` 让加载指示的盒子边长
   * 按官方 `LoadingLayer.cs:87` 的 `clamp(min(宽, 高) × 0.25, 20, 80)` 取这块区域的短边（`boxSizeCss()` 用 `cqmin`）。
   * `container-type` 只作用在它的**后代**上（外框里只有压暗框与加载层，没有 `position: fixed` 的东西），不影响上面 `.ss-body` 注释里说的那条禁令（禁的是祖先）。 */
  .ss-list-loading {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    container-type: size;
  }

  /* 官方 `Scroll`：列表本体的外框（与 `.ss-list` 同一块区域，120 起两者都没有边框）。层出现时压暗到 `Gray(0.5)`，1000 ms OutQuint（`BeatmapCarousel.cs:791`）。 */
  .ss-list-loading-scroll {
    position: absolute;
    inset: 0;
    transition: filter 1000ms var(--ease-out-quint);
  }

  .ss-list-loading-scroll.is-dimmed {
    filter: brightness(0.5);
  }

  /* 官方 `LoadingLayer`：盖满整块区域、加载指示居中。吞掉定位输入（`LoadingLayer.cs:63-81`；此刻下面没有可点的东西，放行滚轮的那一半没有用武之地）。 */
  .ss-list-loading-layer {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }

  /* 读完后真正的列表从压暗的亮度恢复：`Scroll.FadeColour(Gray(1), 500, OutQuint)`（`BeatmapCarousel.cs:800`）。`LIST_DIM_OUT_MS` 与这里的 500 ms 同值。 */
  .ss-list.is-undimming {
    animation: ss-list-undim 500ms var(--ease-out-quint);
  }

  @keyframes ss-list-undim {
    from {
      filter: brightness(var(--ss-undim-from, 0.5));
    }
    to {
      filter: brightness(1);
    }
  }

  .empty-state {
    flex: none;
    display: grid;
    gap: var(--space-2xs, 0.25rem);
    padding: var(--space-2xl, 3rem) var(--space-md, 1rem);
    text-align: center;
    border: 1px dashed var(--border-default);
    border-radius: var(--radius-md, 0.625rem);
  }

  .empty-state .feedback {
    margin: 0;
  }

  /* 41：官方 `RoundedButton` 的形状（高 40、圆角 5，`RoundedButton.cs:52`），按钮不随文字伸缩到贴边（最小宽 200）。 */
  .empty-state-import {
    justify-self: center;
    min-width: calc(var(--ss-u) * 200);
    height: calc(var(--ss-u) * 40);
    margin-top: var(--space-xs, 0.5rem);
    padding: 0 calc(var(--ss-u) * 20);
    border: 0;
    border-radius: calc(var(--ss-u) * 5);
    background: var(--accent-strong);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition: filter 300ms var(--ease-out-quint);
  }

  .empty-state-import:hover {
    filter: brightness(1.15);
  }

  /* #192 手机空库：两颗首选出路（在线找谱、去漫游）是整宽的斜切强调色按钮，导入 .osz 退成下面一行描边的次要按钮；全部不矮于 44 px。
   * 不要虚线框：出路排在列表区的上部，不在一大片空框正中。 */
  .empty-state.is-phone {
    gap: 10px;
    padding: 18px 6px;
    border: 0;
    text-align: start;
  }
  .empty-state.is-phone .feedback:first-child {
    color: var(--text-primary);
    font-size: 18px;
    font-weight: 600;
  }
  .empty-state-actions {
    display: grid;
    gap: 10px;
    margin-top: 6px;
  }
  /* 横屏手机矮：三颗按钮排一行（两颗首选平分，导入按内容宽），上下内边距收一档，整块放进筛选栏与页脚之间。 */
  main[data-phone-layout='landscape'] .empty-state.is-phone {
    padding: 10px 6px;
    gap: 6px;
  }
  main[data-phone-layout='landscape'] .empty-state-actions {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: stretch;
  }
  .empty-state-primary,
  .empty-state-secondary {
    position: relative;
    z-index: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 0 18px;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: 16px;
    font-weight: 600;
    text-align: start;
    cursor: pointer;
  }
  .empty-state-primary::before,
  .empty-state-secondary::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border-radius: calc(var(--ss-u) * 7);
    background: var(--accent-strong);
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    transform-origin: right top;
    transition: filter 150ms var(--ease-out-quint);
  }
  .empty-state-secondary {
    min-height: 44px;
    font-weight: 500;
    color: var(--text-secondary);
  }
  .empty-state-secondary::before {
    border: 1px solid var(--border-strong);
    background: transparent;
  }
  .empty-state-primary:hover::before,
  .empty-state-primary:active::before {
    filter: brightness(1.15);
  }
  .empty-state-secondary:active::before {
    background: var(--surface-3);
  }
  .empty-state-primary:focus-visible,
  .empty-state-secondary:focus-visible {
    outline: none;
  }
  .empty-state-primary:focus-visible::before,
  .empty-state-secondary:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .empty-state-icon {
    display: inline-flex;
    font-size: 18px;
  }

  /* ============================================================================
   * 43f 官方规则表（`../ppy-osu-ref/osu` @ `pinned-b11b274d`；本表是筛选栏唯一一处写死这些常数
   * 的地方，下面的规则一律引用这里的自定义属性，spec 也从计算样式里读同一批值）
   *
   * **表里所有长度的单位是选歌页单位 u，不是 px。** 官方 `FilterControl` 活在两层缩放链里（`songSelectLayout.ts:144-147`：
   * u = min(W/1024, (H − 40·s1)/768)，1280×720 ≈ 0.889、1024×768 ≈ 0.948、1920×1080 ≈ 1.333、2560×1440 ≈ 1.777），
   * 表里的 30 / 54 / 16 …… 是**单位**；CSS 里一律写成 `calc(var(--ss-u) * N)`。写成 px 只在 u = 1 时成立
   * （1920 宽比官方比例小 25%，2560 宽小 44%，与同屏随 u 放大的左列失衡）。
   * 保留 px 的只有两类，都不是官方尺寸：① **1px 细描边**（形状层、复选框、搜索框的 `border: 1px`）——官方形状层没有描边，
   * 这圈线是本仓自选的发丝线，与 43d 左列「只用一圈 1px 细描边」同口径，随 u 缩放会在小 u 下细于 1 设备像素而消失；
   * ② **焦点环** `outline: 2px` / `outline-offset: 2px`——无障碍标记，不是版式。斜切是角度（`OsuGame.SHEAR` 是无量纲比例），不随 u 变。
   *
   * | 官方控件 | file:line | 高 | 字号 | 圆角 | 斜切 |
   * | --- | --- | --- | --- | --- | --- |
   * | `ShearedSearchTextBox`（搜索框本体） | `Graphics/UserInterface/ShearedSearchTextBox.cs:54` `Height = 42`、`:21` `corner_radius = 7`、`:55` `Shear = OsuGame.SHEAR` | 42 | — | 7 | 本体 +0.2 |
   * | `ShearedFilterTextBox`（选歌页搜索框 = 上者 +12 高） | `Graphics/UserInterface/ShearedFilterTextBox.cs:13,23` | 42+12=54 | — | 7 | 同上 |
   * | ↳ 文字区与状态行 | `ShearedFilterTextBox.cs:35-42` 状态行 `Torus 12 SemiBold`、`BottomLeft`、`Margin = { Top = 2, Left = -1 }`、`Colour = colours.Yellow`；`:45-51` 文字区缩到 `DrawHeight − 12`（`Margin.Bottom = 12`） | 文字区 42 + 状态行 12 | 12 | — | 文字区内、反向 |
   * | ↳ 状态行的内容 | `Screens/Select/SongSelect.cs:896` `FilterControl.StatusText = SongSelectStrings.MatchesCount(carousel.MatchedBeatmapsCount)`（`newItemsPresented`，`:887-906`，每次轮播呈现新条目时更新；`:889-890` `Criteria == null`（尚未筛过）时不写）；`BeatmapCarousel.cs:64` `MatchedBeatmapsCount => Filters.Last().BeatmapItemsCount`（**难度**个数）；格式串 `Localisation/SongSelectStrings.cs:275` `{0:#,0} match|{0:#,0} matches`（千分位、按数量取单复数） | — | — | — | — |
   * | ↳ 其内部 `InnerSearchTextBox` 的字符 | `ShearedSearchTextBox.cs:144-147` `GetDrawableCharacter`（`InnerFilterTextBox` 继承它、没有覆写）`OsuFont.GetFont(size: 20, …)` | — | 20（**代码取 20**） | — | `:122` `TextContainer.Shear = -OsuGame.SHEAR`（反向） |
   * | ↳ 其占位文字 | `ShearedSearchTextBox.cs:118` `size: FontSize`（**不是字面量**）。推导（`osu-framework` = `../ppy-osu-ref/osu-framework` @ `pinned-framework-2026.629.0`）：`TextBox.cs:917-920` `FontSize => customFontSize ?? TextContainer.DrawSize.Y`；`TextBox.cs:643` 每次布局都把占位字号重设成 `FontSize`；`OsuTextBox.cs:76` `TextContainer.Height = 0.5f`（盒高的一半）；`ShearedFilterTextBox.cs:49` 再乘 `(DrawHeight−12)/DrawHeight`；这条链上（`ShearedSearchTextBox` / `SearchTextBox` / `FocusedTextBox`）没有任何一处给 `FontSize` 设定制值 | — | **0.5 × (54 − 12) = 21**（代码取这个，写成 `calc`，不是字面量） | — | 反向 |
   * | `ShearedButton`（按钮一族基类） | `Graphics/UserInterface/ShearedButton.cs:19,20,88,112` `DEFAULT_HEIGHT = 50`、`CORNER_RADIUS = 7`、`Shear = OsuGame.SHEAR`、正文 `Shear = -OsuGame.SHEAR` | 50（选歌页实例覆写成 30） | 17（`:115`） | 7 | 本体 +0.2，正文反向 |
   * | `ShearedToggleButton`（显示转谱） | `Screens/Select/FilterControl.cs:158-165` `Height = 30f` | 30 | 17（继承上者） | 7 | 同上 |
   * | `ShearedDropdown` 的头部 | `Graphics/UserInterfaceV2/ShearedDropdown.cs:116-118` `Shear = OsuGame.SHEAR`、`CornerRadius = ShearedButton.CORNER_RADIUS` | 30（由 `:154` 的 `Vertical = 7f` 撑出，注释原话：「Chosen specifically so the height of these dropdowns matches ShearedToggleButton (30)」） | 16（`:156` `Style.Body`）/ 值文字 16（`:176`） | 7 | 本体 +0.2，左右两片段反向（`:157,168`） |
   * | 行距 / 行内间距 | `FilterControl.cs:121` `Spacing = new Vector2(0f, 5f)`、`:178,180` 列间 `Absolute, 5` | 5 | — | — | — |
   * | `WedgeBackground` 的宿主 | `FilterControl.cs:100,128,140,173` `CornerRadius = corner_radius`（`:40` =10）、`:93` 整块 `Shear = OsuGame.SHEAR` | — | — | 10 | +0.2（136 起本块自带楔形底 `.ss-filter-wedge`，照官方 `:97-107`；推翻 43f「楔形不在本块内」的取舍） |
   *
   * 本仓控件与官方的对应（「照结构不照像素」，逐条见 43f 报告）：
   *   `.ss-search`（搜索）        → `SongSelectSearchTextBox`：高 54（文字区 42 + 状态行 12）、键入字号 20、占位 21、状态行 12、斜切 +0.2、圆角 7。
   *   `.ss-filter-control`（下拉） → `ShearedDropdown` 头部：高 30、字号 16、斜切 +0.2、圆角 7。
   *   `.ss-filter-control`（按钮） → `ShearedToggleButton` / `ShearedButton`：高 30、字号 16、斜切 +0.2、圆角 7。
   *   （官方第二条的「显示转谱」`ShearedToggleButton` 与第三条的收藏集下拉本仓没有：spec Q39 / Out of Scope。）
   *
   * 裁定（leader，2026-10-13，43f 追加轮；理由随条）：
   *   1. **搜索框字号照官方**：键入 20（`ShearedSearchTextBox.cs:144-147` `GetDrawableCharacter`，`InnerFilterTextBox` 没有覆写）；
   *      占位 = 文字区高度的一半 = 0.5 × (54 − 12) = 21（推导与出处见上表「其占位文字」一行，是结构性规则，不是某个写死的数）。
   *      （此条原先裁成 16，依据是 `:118`；复核发现 `:118` 写的是 `size: FontSize`，不是字面量，已改为 21。）
   *      占位文案本身（含 `star>5` 这类键值筛选提示）比官方长得多，窄视口里会被输入框截断——这在字号 16 时就已发生，文案不归 43f 改，不为它调字号。
   *      搜索框独占第 1 行，验收 3「一行一个字号」仍成立。
   *   2. **第 2 行统一取 16，不照抄官方的 16 / 17 混用**：官方同一行里下拉的值文字是 16（`Graphics/UserInterfaceV2/ShearedDropdown.cs:156,176`，
   *      `OsuFont.Style.Body`），按钮正文是 17（`Graphics/UserInterface/ShearedButton.cs:115` `TorusAlternate.With(size: 17)`）。验收 3 要求同一行只有一个
   *      字号，所以取 `OsuFont.DEFAULT_FONT_SIZE = 16`（`OsuFont.cs:20`）；按钮文字差的那 1px 属像素级差异，不属「结构」（项目定位：照结构不照像素）。
   *   4. **筛选栏整体随 u 缩放**（leader，2026-10-13，43f 追加轮 2）：依据 DEBTS D74 原文「筛选栏控件字号不在本行，已属 D69→43f」，
   *      与本文件头注释的已知缺口清单。官方单位 × u，见上面的单位说明；本仓自选的几个值（状态行字形上抬 2、控件左右内边距 12、
   *      三角高 6）同样按单位写，保持与官方尺寸的比例不随视口变化。
   *   3. **搜索框底部加匹配数状态行**（功能 parity）：官方 `ShearedFilterTextBox` 比普通搜索框高 12 就是为这一行（见上表「文字区与状态行」「状态行的内容」两行）。
   *      本仓的计数 = `carouselModel.rowCount`（已过软隐藏 / 搜索 / 星级、再经分组的难度行数，**不改筛选逻辑**；「收藏」分组只数收藏的难度，同官方 `Filters.Last()`）；文案中文「N 个匹配」，数字格式同官方 `#,0`；
   *      颜色用本仓 `--warning`（`app.css` 语义色段注明它是官方 `Yellow` 的我方对应色，不抄官方 hex，SPEC §0）；文字与键入文字一样正立。
   *
   * 斜切方向：负号（`skewX(-11.31deg)`，竖边呈「/」）——`OsuGame.SHEAR = (0.2, 0)` 落到 CSS 的符号由 43d 的
   * `.ss-wedge-decoration`（`matrix(1, 0, -0.2, 1, 0, 0)`）定下，`MainMenuButton.svelte` 同号，本块跟随。
   * 斜切一律做成形状层（`::before`，`<input>`/`<select>` 挂在各自的包装层上）：控件自己的盒模型不动，
   * 43c 的行/列几何断言（W、C4）因此不受影响；做法与理由见下面「斜切的做法」。
   * ========================================================================== */
  .ss-controls {
    /* 下面每一个长度都是「官方单位 N × 选歌页单位 u」：官方 `FilterControl` 活在两层缩放链里（见 `songSelectLayout.ts` 头注释），
     * 它的 30 / 54 / 16 …… 都是**单位**不是像素；写成 px 就等于只在 u = 1 时成立（1920 宽差 25%、2560 宽差 44%）。
     * `--ss-u` 是 `<main>` 上写的 px 长度（`songSelectCssVars`），所以这里 `calc(var(--ss-u) * N)` 的 N 就是官方数。 */
    --ss-filter-control-height: calc(var(--ss-u) * 30);   /* ShearedToggleButton / ShearedDropdown 头部，FilterControl.cs:164,154 */
    --ss-filter-search-height: calc(var(--ss-u) * 54);    /* ShearedSearchTextBox.cs:54 的 42 + ShearedFilterTextBox.cs:13 的 12 */
    --ss-filter-font-size: calc(var(--ss-u) * 14.5);      /* 官方 16（OsuFont.cs:20 DEFAULT_FONT_SIZE；Dropdown 值文字 :176）；本站与右列难度名（15）同一档 */
    --ss-filter-search-text-size: calc(var(--ss-u) * 16); /* 官方 20（ShearedSearchTextBox.cs:147）；本站取 16，与右列的标题档（18.5）拉开、不压过它 */
    /* 占位字号 = 键入字号（官方是文字区高度的一半 = 21，`ShearedSearchTextBox.cs:118`；本站与键入同取 16，占位与键入同一字阶） */
    --ss-filter-placeholder-size: var(--ss-filter-search-text-size);
    --ss-filter-status-height: calc(var(--ss-u) * 12);    /* ShearedFilterTextBox.cs:13 `filter_text_size`：状态行字号 = 多出来的那 12 */
    --ss-filter-status-left: calc(var(--ss-u) * -1);      /* ShearedFilterTextBox.cs:40 `Margin.Left = -1` */
    --ss-filter-status-lift: calc(var(--ss-u) * 2);       /* 本仓自选（官方是拉丁字形）：中文字形上抬，不压下边框 */
    --ss-filter-radius: calc(var(--ss-u) * 7);            /* ShearedButton.cs:20 CORNER_RADIUS */
    --ss-filter-pad: calc(var(--ss-u) * 12);              /* 控件左右内边距：本仓自选（官方下拉头 Horizontal = 10、按钮正文 Margin = 15，取中间） */
    --ss-filter-chevron-w: calc(var(--ss-u) * 10);        /* ShearedDropdown.cs:179-187 的 ChevronDown，Size 10 */
    --ss-filter-chevron-h: calc(var(--ss-u) * 6);         /* 三角高：本仓自选（宽 10 的等腰三角取 0.6） */
    /* 斜切角。**负号 = 上缘右移、竖边呈「/」**，与本仓既有的两处同号：43d 的 `.ss-wedge-decoration`
     * （`matrix(1, 0, -0.2, 1, 0, 0)`）与 `MainMenuButton.svelte` 的 `skewX(calc(var(--shear-angle) * -1))`。
     * 斜切是**角度**（官方 `OsuGame.SHEAR = (0.2, 0)` 是无量纲比例），不随 u 缩放。
     * （第 1–3 轮误用了正号，筛选栏整体朝反方向倾斜，第 4 轮看图与量矩阵才发现。） */
    --ss-filter-skew: calc(var(--shear-angle, 11.31deg) * -1);
    /* 136：筛选栏盖在带出血的列表上面（官方 `SongSelect.cs:290` 排在轮播之后）。列表是绝对定位、树序在后，所以这里要 `z-index: 1` 才压得住；
     * 同时它成为层叠上下文，楔形底的 `z-index: -1` 落在本块内部（在控件之下、在列表之上）。不是 logo 的祖先，不影响频谱环的加法混合。 */
    position: relative;
    z-index: 1;
    flex: none;
    display: grid;
    gap: var(--ss-filter-gap);
  }

  /* 136：筛选栏的楔形底（官方 `FilterControl.cs:93-107`，pinned-b11b274d）：
   *   整块 `Margin = { Top = −corner_radius(10), Right = −40 }`、`Shear = OsuGame.SHEAR`（锚点 / 原点 TopRight），底层 `Container { CornerRadius = 10, Masking }` 里一块 `WedgeBackground`，`Scale = (−1, 1)`；
   *   内容内边距 `Top = 10 + 5, Bottom = 2, Left = 2, Right = 40`（`:113`）⇒ 楔形底的边界 = 内容向上 15、向下 2；左缘 = 右列左缘（官方内容再缩进 2，本仓控件贴列左缘，楔形底与列对齐）；右缘伸出屏幕。
   *   本仓：上 = 本块顶 − 15 单位（本块顶在选歌页顶下方 5，`.ss-col` 的上内边距）⇒ 选歌页顶上方 10（藏起上方圆角）；下 = 本块底 + 2；右 = 越过右列右内边距再伸 40（`main` 的 `overflow: clip` 裁掉）。
   *   斜切与圆角同左列楔形（`.ss-wedge-decoration`：`matrix(1, 0, −0.2, 1, 0, 0)`、原点右上 ⇒ 越往下越往左，竖边呈「/」，与官方原点 TopRight 一致）。
   *   颜色沿用本仓左列楔形的取法（`WedgeBackground.cs:37-50`：七成实色、三成渐变到 60% 透明度），水平镜像 ⇒ 右七成实色、左三成渐到 60%；色值本仓令牌。
   * 接指针（官方 `WedgeBackground : InputBlockingContainer`）：点在筛选栏空白处不会穿到下面滑过的面板。 */
  .ss-filter-wedge {
    position: absolute;
    z-index: -1;
    top: calc(var(--ss-u) * -15);
    bottom: calc(var(--ss-u) * -2);
    left: 0;
    right: calc(var(--ss-edge) * -1 - var(--ss-u) * 40);
    border-radius: calc(var(--ss-u) * 10);
    transform: matrix(1, 0, -0.2, 1, 0, 0);
    transform-origin: top right;
    background: linear-gradient(270deg, var(--surface-3) 70%, color-mix(in srgb, var(--surface-3) 60%, transparent));
  }

  /* 空库 / 加载中：筛选栏照常占位、整体降为灰态（稿子空库态 `design/screen-song-select.html:1816`
   * `.ss-filter-bar` 的 `opacity: 0.4`）；各控件本身也是 `disabled`。 */
  .ss-controls.is-disabled {
    opacity: 0.4;
  }

  .ss-controls :disabled {
    cursor: not-allowed;
  }

  /* 固定行、不换行（官方 `FilterControl` 是三行固定布局，不随宽度重排）；放不下时控件自己收窄，不溢出行外。 */
  .ss-filter-row {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--ss-filter-gap);
    min-width: 0;
  }

  .ss-filter-row > * {
    min-width: 0;
  }

  /* 43v：「仅看这一集」提示条（官方 `FilterControl.ScopedBeatmapSetDisplay.cs:33-98`）：圆角 8、底色 `Highlight1`（`--ov-highlight1`）、文字 `Background6`（`--ov-background6`）、
   * 内容左右内边距 6 上下 2、文字右留 80 给「返回」钮、上下各 5（`:60-75`）；「返回」钮宽 80（`:80-83`）。形状斜切走本栏统一的做法（宿主一个本地层叠上下文，斜切只落在 `::before`，文字正立）。
   * 闪光层：白色加色，退出时 `--ss-scope-flash` 从 1 淡到 0（`:121`，值由 `scopeBannerTransition` 写）。 */
  .ss-scope-banner {
    position: relative;
    z-index: 0;
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 5);
    min-height: var(--ss-filter-control-height);
    padding: calc(var(--ss-u) * 2) calc(var(--ss-u) * 6);
    color: var(--ov-background6);
    cursor: pointer;
  }

  .ss-scope-banner::before,
  .ss-scope-banner-flash {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: calc(var(--ss-u) * 8);
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-scope-banner::before {
    z-index: -1;
    background: var(--ov-highlight1);
  }

  .ss-scope-banner-flash {
    z-index: 1;
    background: #fff;
    mix-blend-mode: plus-lighter;
    opacity: var(--ss-scope-flash, 0);
  }

  .ss-scope-banner-text {
    flex: 1 1 auto;
    min-width: 0;
    padding: calc(var(--ss-u) * 5) 0;
    font-size: var(--ss-filter-font-size);
    line-height: 1.2;
  }

  .ss-scope-banner-text strong {
    font-weight: var(--font-weight-bold, 700);
  }

  .ss-scope-banner-back {
    position: relative;
    z-index: 0;
    flex: none;
    align-self: stretch;
    width: calc(var(--ss-u) * 80);
    padding: 0;
    border: 0;
    background: none;
    color: var(--ov-content1);
    font: inherit;
    font-size: var(--ss-filter-font-size);
    cursor: pointer;
  }

  .ss-scope-banner-back::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--ss-filter-radius);
    background: var(--ov-background4);
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-scope-banner-back:hover::before {
    background: var(--ov-background3);
  }

  .ss-scope-banner-back:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* ---- 斜切的做法（一条机制管四类控件） --------------------------------------------------------
   * 官方是「容器带 Shear、里面的正文再 −Shear 保持正立」（`ShearedButton.cs:88,112`、`FilterControl.cs:128,140,173`）。
   * 这里的等价物：**形状层**是一个 `::before`，斜切只作用在它身上；控件本体与文字完全不变换，所以
   *   · 文字、光标、选区一律正立，不需要反向斜切；
   *   · 控件自己的盒模型与 `getBoundingClientRect()` 不变，43c 的行/列几何断言（W / C4）不受影响。
   * 形状层挂在谁身上取决于元素类型：
   *   · `<button>`、`<label>`：挂在自己的 `::before`；
   *   · `<input>`、`<select>` 是**替换元素**（Chrome 实测：`::before` / `::after` 不生成盒子），
   *     所以搜索框包一层 `<div>`（`.ss-search`），形状层挂在包装层上；两个下拉（46i）是共用下拉组件，形状层挂在它的触发器 `::before` 上。
   * 形状层 `z-index: -1`、宿主 `z-index: 0`：宿主因此是一个**本地层叠上下文**，负 z-index 只落在宿主内部——
   * 形状在宿主文字之下、但不会掉到列/页面背景之下。宿主自己的底色必须保持透明，否则整片盖住形状层。
   * 斜切以**右上角**为原点：上缘与宿主盒子等宽、对齐，下缘整体左移 `高 × 0.2`——所以右端永远不会
   * 超出宿主盒子（行的 `scrollWidth` 只统计右向溢出，43c 的「行不溢出」断言靠这一点），只有下缘的左端
   * 向左探出 `高 × 0.2`（30 高 6 单位、54 高 10.8 单位），落在控件之间 5 单位的间隙里。 */
  button.ss-filter-control,
  .ss-search {
    position: relative;
    z-index: 0;
  }

  button.ss-filter-control::before,
  .ss-search::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    /* `::before` 不继承宿主的 box-sizing（默认 content-box）；不写 border-box 的话 1px 边框会把形状层撑宽 2px。 */
    box-sizing: border-box;
    border: 1px solid var(--border-default);
    border-radius: var(--ss-filter-radius);
    background: var(--surface-3);
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  /* 控件语言（43f）：一个字号、一个高度。`font-family` 与 `font-size` 不可省——`<button>` / `<select>` / `<input>`
   * 不继承 font，会落到 UA 的 13.33px Arial（D69 的原始缺陷）。背景/描边色本仓自选（SPEC §0）。 */
  .ss-filter-control {
    box-sizing: border-box;
    height: var(--ss-filter-control-height);
    padding: 0 var(--ss-filter-pad);
    border: 0;
    border-radius: 0;
    background: none;
    color: inherit;
    font-family: inherit;
    font-size: var(--ss-filter-font-size);
    line-height: 1;
    cursor: pointer;
  }

  /* 居中的文字要落在**形状的中线**上：形状在中线高度比宿主盒子整体偏左 `高 × 0.1`，所以右内边距多留
   * `高 × 0.2`（文字中心因此左移 `高 × 0.1`）。 */
  button.ss-filter-control {
    padding-right: calc(var(--ss-filter-pad) + var(--ss-filter-control-height) * 0.2);
  }

  /* 键盘焦点环画在形状层上（它带斜切，环跟着斜）；原生的矩形环关掉。
   * 46a：`app.css` 现在有一条全局默认 `:focus-visible { outline: 2px solid var(--focus-ring) }`。这里的 `outline: none` 选择器
   * （类 + 元素 + 伪类 = 0,2,1）比它（0,1,0）具体，所以原生环不会叠在形状层的环上——**不出现双环**。
   * 形状层的环颜色同步改读 `--focus-ring`（原 `--accent`，对 `--surface-4` 只有 2.71:1，非文字对比度要 3:1；令牌手算，输出 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/checks2/token-contrast-focus-ring.txt`），全站一种焦点颜色。
   * 本文件里同样的替换共 5 处：`.ss-controls` 形状层、`.ss-footer-button`、`.ss-ranking-toggle`、页脚浮层的形状层、`.ss-mod-chip`。 */
  .ss-controls button:focus-visible,
  .ss-controls input:focus-visible {
    outline: none;
  }

  button.ss-filter-control:focus-visible::before,
  .ss-search:not(.is-resting):has(:focus-visible)::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 搜索框：官方 `SongSelectSearchTextBox`（`ShearedFilterTextBox` 42+12 = 54 高、圆角 7）。
   * 底色比其余控件深一档（官方搜索框是 `Background3`，控件是 `Background3`/`Background5` 的组合，本仓只留
   * 「搜索框更深」这一个层次差）。 */
  .ss-search {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    height: var(--ss-filter-search-height);
  }

  .ss-search::before {
    background: var(--surface-2);
  }

  .ss-filter-control--search {
    -webkit-appearance: none;
    appearance: none;
    flex: 1 1 auto;
    align-self: flex-start;
    min-width: 0;
    /* 文字区 = 盒子高 − 状态行高（官方 `ShearedFilterTextBox.cs:49-50`：`TextContainer.Height *= (DrawHeight − 12) / DrawHeight`，
     * `Margin.Bottom = 12`）；下面那 12 留给 `.ss-search-status`。 */
    height: calc(var(--ss-filter-search-height) - var(--ss-filter-status-height));
    /* 键入的字符 20（官方 `ShearedSearchTextBox.cs:147`）；占位文字另按 21 写在 `::placeholder`（推导见规则表）。
     * 这是本表里唯一字号不是 16 的控件——它独占第 1 行，「一行一个字号」仍然成立。 */
    font-size: var(--ss-filter-search-text-size);
    /* 右内边距让出斜边（54 × 0.2），文字与 placeholder 在斜边之前截断。 */
    padding-right: calc(var(--ss-filter-pad) + var(--ss-filter-search-height) * 0.2);
    cursor: text;
  }

  .ss-filter-control--search::placeholder {
    font-size: var(--ss-filter-placeholder-size);
    /* 46a：占位文字颜色。此前没设，落到浏览器默认灰（Chrome `#757575`），压在搜索框底 `--surface-2` 上 4.2:1（检测器 advisory），
     * 低于正文线 4.5:1（WCAG 1.4.3）。改读令牌 `--text-placeholder`（= `--text-muted`，对 `--surface-2` 5.36:1，`app.css` 取值处有算式）。
     * `opacity: 1`：Firefox 的 UA 样式给占位文字再乘 0.54，不盖掉的话令牌的对比度到了 Firefox 又掉下去。 */
    color: var(--text-placeholder);
    opacity: 1;
  }

  /* 匹配数状态行：盒子底部 12 高的一条，左缘与键入文字的左缘对齐（官方 `Margin.Left = -1`，`:40`）。
   * 颜色：官方用 `OsuColour.Yellow`（`:41`）；本仓 `--warning` 就是「官方 Yellow 的我方对应色」
   * （`app.css` 语义色段的注释逐档比对过色相），不抄官方 hex（SPEC §0）。
   * 文字不带任何变换（只有 `::before` 形状层是斜的），所以与键入文字一样正立。 */
  .ss-search-status {
    position: absolute;
    left: calc(var(--ss-filter-pad) + var(--ss-filter-status-left));
    bottom: 0;
    height: var(--ss-filter-status-height);
    /* 盒子仍是官方的 12 单位高（占满文字区之下那一条，几何断言不变）；行高 = 12 − 2 × 上抬量（= 8 单位）：行盒在盒内顶对齐，
     * 字形在行盒里居中，所以字形中线从盒内 6 上移到 4（上抬 2 单位）。中文字形占满字身，不上抬就压在 1px 下边框上
     * （追加轮 2× 特写实测，u = 1：行高 12 时字形下缘与边框之间 0 间隙，行高 10 时 1 设备像素，行高 8 时 3 设备像素）。 */
    color: var(--warning);
    font-size: var(--ss-filter-status-height);
    font-weight: var(--font-weight-semibold, 600);
    line-height: calc(var(--ss-filter-status-height) - var(--ss-filter-status-lift) * 2);
    white-space: nowrap;
    pointer-events: none;
  }

  .ss-filter-control--search::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  /* 下拉（46i）：官方 `ShearedDropdownHeader`（`ShearedDropdown.cs:114-195`）由共用下拉 `src/shell/Dropdown.svelte` 的 sheared 形态自己画
   * （斜切形状层、圆角 7、1px 描边、右端 ChevronDown 10、焦点环、禁用态）；这里的包装层只管它在行里占多宽。 */
  .ss-filter-select {
    display: flex;
    flex: 0 1 auto;
    min-width: 0;
    height: var(--ss-filter-control-height);
  }

  /* 共用下拉的根节点自带 16 单位字号；筛选栏里的头部随 `--ss-filter-font-size`，与按钮同一字阶。 */
  .ss-filter-select :global(.dd) {
    font-size: var(--ss-filter-font-size);
  }

  /* 43g：滚动位置只由两方决定——用户与居中滚动（`songSelectLayout.ts` 的 `carouselGeometry`）。关掉浏览器的滚动锚定：
   * 首部留白随滚动口高变化时，锚定会悄悄改 scrollTop，被当成「用户在滚」而打断居中动画。行带横向偏移时
   * 不许出现横向滚动（43n 起面板整块平移、右缘随之移出滚动口被裁掉；面板右端的内容靠面板自己的右内边距 `--ss-panel-reserve` 留在可见区内，`handleScroll` 把被焦点滚动带出的 scrollLeft 拉回 0）。
   * 43g / D74 行内尺寸表（单位 × `--ss-u`；行高 72 单位来自 JS 几何，见 `CAROUSEL_ROW_UNITS`）：
   *   标题 18 = 官方 `PanelBeatmapStandalone.cs:128` Heading2（`OsuFont.cs:41`）；副行 14 = `:132,174` Caption1（`OsuFont.cs:51`）；
   *   分组标题 18 = `PanelGroup.cs:92` Heading2；
   *   其余间距沿用原 rem 值按 1rem = 16 单位换算（行内边距 16、间距 12、两行间距 2）。 */
  .ss-list {
    /* 136：出血（官方 `SongSelect.cs:276-277` `BleedTop = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`、`BleedBottom = ScreenFooter.HEIGHT + 5`；`Carousel.cs:318` 滚动容器 `Masking = false`）。
     * 官方轮播盒顶在选歌页顶下方 BleedTop、底在屏幕底上方 BleedBottom，可视区上下各伸出这么多 ⇒ 可视区 = 整个选歌页。本仓的滚动元素就铺这一块：
     * 顶 = 右列的内边距盒顶 = 选歌页顶（工具栏底），底 = 右列的内边距盒底（页脚顶）再往下一个页脚高 = 屏幕底；左右 = 右列的内容盒（同 136 之前）。
     * 原来的位置（官方的轮播盒）由 `.ss-list-box` 占着。筛选栏（`.ss-controls`，`z-index: 1`）与页脚（树序在后）画在它上面。
     * 绝对定位同时给回收中的面板（`panelOut`，钉在原位的 `position: absolute`）当包含块；`z-index` 为 auto，不建层叠上下文。
     * 120 / B-07：官方轮播没有边框、没有圆角裁剪（`SongSelect.cs:252-298`：轮播直接放在右列容器里，底下只有一层 `rightGradientBackground`）。 */
    position: absolute;
    top: 0;
    bottom: calc(var(--ss-footer-h) * -1);
    left: 0;
    right: var(--ss-edge);
    /* 「滚进视野」以轮播盒为准：下出血 = 5 单位 + 页脚高（常数）；上出血随筛选栏高，由内联样式给（`listBleedTopPx`）。 */
    scroll-padding-bottom: calc(var(--ss-carousel-gap) + var(--ss-footer-h));
    overflow-x: hidden;
    overflow-y: auto;
    overflow-anchor: none;
  }

  /* 136：占位盒 = 官方轮播盒（筛选栏之下、页脚之上 5 单位），吃满右列剩余高度；给无结果占位当包含块（官方 `SongSelect.cs:284` 放在轮播盒里居中）。
   * 透明、不接指针（列表在它下面接滚轮与点击）；无结果占位里的链接自己接指针。 */
  .ss-list-box {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    pointer-events: none;
  }

  /* 页脚：底栏本身（官方 `ScreenFooter.cs:69-72` 全宽、贴底，`:39` 高 50 单位，`:85-89` 整条不透明底）是共享组件 `./footer/ScreenFooter.svelte`（#199），
   * 这一层是它在选歌页纵向排布里的包裹：高度随组件、底色由组件读这里的 `--ss-footer-bg`；**不加 `z-index`**（理由同 `main`）。 */
  .ss-footer {
    position: relative;
    flex: none;
    /* 43u（D172）：页脚的色相由浮层决定。官方 `RegisterActiveOverlayContainer` -> `updateColourScheme(overlay.ColourProvider.Hue)`（`ScreenFooter.cs:272,331-338`）：
       页脚背景 `FadeColour(Background5, 150, OutQuint)`（`:335`），按钮重算 `UpdateDisplay`（按钮底色 150 ms OutQuint、发光层 150 ms OutQuint，`ScreenFooterButton.cs:243-257`）；
       关闭时换回默认色相（`ScreenFooter.cs:318`，`OverlayColourScheme.Aquamarine.GetHue()`）。本仓把这几个角色写成三个变量，浮层开着时（`.is-overlay-hue`）换成浮层色相下的同一组饱和度 / 明度，
       下面的 `transition` 让它们各走 150 ms OutQuint。色相值自选（140，避开官方 `OverlayColourScheme` 的九个锚点，见 `overlayColourProvider.ts` 的约定）。
       49l：发光层**不在**这组里。官方 `UpdateDisplay`（`ScreenFooterButton.cs:255`）里 `glowBox` 用的是按钮自己的 `buttonAccentColour`（`:48-56`），与 `colourProvider` 无关；
       随浮层色相变的只有用 `colourProvider` 的角色（页脚背景 `ScreenFooter.cs:331-338`、按钮底 / 文字 `ScreenFooterButton.cs:237-239`）。所以发光色读按钮自己的 `--ss-footer-accent`，浮层打开 / 关闭全程不变。
       59：多一个「最深的背景」角色 `--ss-footer-deepest` = 官方 `Background6`（`OverlayColourProvider.cs` 的 (s 0.1, l 0.1)，本仓 `overlayColourProvider.ts:79`）：
       按钮在打开态（`aria-expanded="true"`，对应官方 `OverlayState == Visible`）里的文字 / 图标 / 底条用它（`ScreenFooterButton.cs:237-239`）。随 `.is-overlay-hue` 换相；它是角色不是被过渡的属性，
       150 ms OutQuint 落在读它的 `color` / `background-color` 上（按钮、图标、`::after` 各自的 `transition`），与上面三个角色同一个做法。默认配色下 (s 0.1, l 0.1) 与页脚背景同值。 */
    --ss-footer-bg: var(--surface-2);
    --ss-footer-btn: var(--surface-3);
    --ss-footer-btn-hover: var(--surface-4);
    --ss-footer-deepest: var(--surface-2);
  }

  .ss-footer.is-overlay-hue {
    --ss-footer-bg: hsl(140 10% 10%);
    --ss-footer-btn: hsl(140 9% 16%);
    --ss-footer-btn-hover: hsl(140 8% 22%);
    --ss-footer-deepest: hsl(140 10% 10%);
  }

  /* 43q 按住揭示：页脚收起（官方 `ScreenFooter.PopOut`：下移 `ScreenFooterButton.HEIGHT` = 75 单位，500 ms OutQuint，`ScreenFooter.cs:177-186`、`:43`；
   * 展开 `PopIn` 同样 500 ms OutQuint 回到 0，`:169-175`）。静息时没有 `transform`，只在揭示的这一段有。 */
  .ss-footer {
    transition: transform 500ms var(--ease-out-quint);
  }

  .ss-footer.is-reveal-hidden {
    transform: translateY(calc(var(--ss-u) * 75));
  }

  /* 页脚按钮：第 i 槽左缘 = 312 + 123i 单位、宽 116 单位（`ScreenFooter.cs:93,103-111`、`ScreenFooterButton.cs:32`）；
   * #199：按钮挂在共享底栏的按钮流里（`./footer/ScreenFooter.svelte`，流的左缘就是 312 单位的槽起点），这里的 `left` 从槽起点量起；
   * 官方按钮高 75、底部 10 单位压在屏外（`:108` `Y = CORNER_RADIUS`），这里只画可见的 65 单位、上两角圆角 10 单位，
   * 什么都不伸出视口。图标顶 10、文字顶 35、字号 16 单位（`ScreenFooterButton.cs:146-158`）；底部强调条 100 × 5 单位、
   * 中心落在按钮底向上 10 单位处 = 屏幕底边（`:163-175`）⇒ 可见上半截 2.5 单位。阴影照 `:111-118`（半径 4、下移 2、
   * 黑 25%）。不做 Shear（本票范围外）。 */
  .ss-footer-button {
    position: absolute;
    bottom: 0;
    /* 43j：第 1、2 槽（Random / Options）随 Mods 按钮被徽标拉宽而右移 `--ss-mods-extra`（`min(槽号, 1)` 对第 0 槽为 0）。 */
    left: calc(var(--ss-slot, 0) * var(--ss-slot-step) + var(--ss-mods-extra, 0px) * min(var(--ss-slot, 0), 1));
    width: var(--ss-slot-w);
    height: var(--ss-slot-h);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--ss-slot-radius) var(--ss-slot-radius) 0 0;
    /* 官方 `FooterButtonMods.cs:211-212`：240ms OutQuint；`left` 与 `width` 同时走，邻居因此跟着按钮的右缘滑动。
       43u：`opacity` / `transform` 是「从下方回来」（`AppearFromBottom`，`ScreenFooterButton.cs:268-275`：240 ms OutCubic 移回 0、240 ms OutCubic 淡入）；
       `background-color` 是色相变化时的 150 ms OutQuint（`:247-251`）。下沉那一支（`.is-sunk`）另有一组参数，见下。
       59：`color`（文字）与 `background-color` 同一组 150 ms OutQuint（打开态的配色反转，`:246-253`）；`color` 排在最后，下面两处 `transition-delay` 列表按位置对应，末尾补一个 0s。
       `--ss-footer-accent` 不在这里设：每个按钮各设一个（`.ss-footer-button-mods` / `-random` / `-options`，`ScreenFooterButton.cs:48-58`）。 */
    transition:
      left 240ms var(--ease-out-quint),
      width 240ms var(--ease-out-quint),
      background-color 150ms var(--ease-out-quint),
      opacity 240ms var(--ease-out-cubic),
      transform 240ms var(--ease-out-cubic),
      visibility 0s,
      color 150ms var(--ease-out-quint);
    background: var(--ss-footer-btn);
    box-shadow: 0 calc(var(--ss-u) * 2) calc(var(--ss-u) * 4) rgb(0 0 0 / 0.25);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
  }

  .ss-footer-button:hover {
    background: var(--ss-footer-btn-hover);
  }

  /* 59：各按钮自己的强调色（官方 `FooterButtonMods.cs:97` Lime1、`FooterButtonRandom.cs:35` Blue1、`FooterButtonOptions.cs:41` Purple1；
     色值本仓自选，SPEC §0：三个都不等于官方 #b2ff66 / #66ccff / #8c66ff，色族不变）。图标、底条、发光层都读它（`ScreenFooterButton.cs:50-58,255`）。
     Options 的明度取 66%（全站 `--accent` 是 62%）：打开态里文字 / 图标 / 底条落在这个底色上，62% 对页脚最深的背景色只有 4.2:1，66% 是 5.0:1（>= 4.5:1）；色相仍跟 `--accent-h`。 */
  .ss-footer-button-mods {
    --ss-footer-accent: hsl(86 68% 64%);
  }

  .ss-footer-button-random {
    --ss-footer-accent: hsl(204 78% 66%);
  }

  .ss-footer-button-options {
    --ss-footer-accent: hsl(var(--accent-h) 70% 66%);
  }

  /* 59：打开态（官方 `OverlayState == Visible`，`ScreenFooterButton.cs:235-256`）：按钮控制的浮层 / 弹层开着时，底色 = 按钮自己的强调色，文字 / 图标 / 底条 = 页脚当前配色里最深的背景角色
     （`:237-239`；Mods 浮层开着时页脚在浮层色相下，Options 弹层开着时在默认配色下，见 `.ss-footer` 的 `--ss-footer-deepest`）；悬停 = 强调色 RGB 各乘 1.2（`:243-244` `Lighten(0.2)`，
     framework `Color4Extensions.cs:106`）。条件取按钮现成的 `aria-expanded`（Mods 按钮 = 浮层开着，Options 按钮 = 弹层开着；Random 没有，永远不进入）。
     `aria-expanded` 在「开始关闭」那一刻就翻，不等出场动效（官方关闭开始时 `OverlayState` 即变 Hidden）。过渡见上面按钮 / `::after` / 图标各自的 `transition`。
     乘 1.2 之后的「截断」写成显式的 `min(255, …)`：不写的话计算值里通道会超过 255（读到 271.2），靠绘制时才被夹回去，计算样式读到的就不是最终颜色。
     相对颜色语法放进 `@supports`：声明里带 `var()` 时「不认识的语法」要到计算时才失效、落到初始值，不会回退到前一条声明，所以不能靠声明顺序做回退；不支持的浏览器停在「悬停 = 强调色」。 */
  .ss-footer-button[aria-expanded='true'] {
    background-color: var(--ss-footer-accent);
    color: var(--ss-footer-deepest);
  }

  @supports (color: rgb(from red calc(r * 1.2) g b)) {
    .ss-footer-button[aria-expanded='true']:hover {
      background-color: rgb(from var(--ss-footer-accent) min(255, r * 1.2) min(255, g * 1.2) min(255, b * 1.2));
    }
  }

  /* 43u（D172）：Mods 浮层开着时，排在 Mods 按钮之后的页脚按钮（Random、Options）下沉隐藏（官方 `RegisterActiveOverlayContainer`，`ScreenFooter.cs:256-269`，
     `makeButtonDisappearToBottom(button, 0, 0, false)`：延迟 `(count - index) * 30` = 0，没有错开）：`DisappearToBottom`（`ScreenFooterButton.cs:289-294`）240 ms InOutCubic 淡出，
     同时 240 ms InOutCubic 下移 100 单位；之后不可见（`visibility` 延迟 240 ms 才翻）。从打开那一刻起不可点、不可聚焦（模板上的 `inert`，官方 `State = Hidden` 之后 `Action` 不执行，`:79-83`）。
     InOutCubic = `cubic-bezier(0.645, 0.045, 0.355, 1)`。关闭时回到基础样式，走上面那组 OutCubic（`AppearFromBottom`，先落在下方 100 处、透明，再回到 0）。 */
  .ss-footer-button.is-sunk {
    opacity: 0;
    transform: translateY(calc(var(--ss-u) * 100));
    visibility: hidden;
    pointer-events: none;
    transition:
      left 240ms var(--ease-out-quint),
      width 240ms var(--ease-out-quint),
      background-color 150ms var(--ease-out-quint),
      opacity 240ms cubic-bezier(0.645, 0.045, 0.355, 1),
      transform 240ms cubic-bezier(0.645, 0.045, 0.355, 1),
      visibility 0s linear 240ms,
      color 150ms var(--ease-out-quint);
  }

  /* 发光层：官方 `glowBox`，竖向渐变 透明 -> 按钮强调色 20%（`ScreenFooterButton.cs:255`）。颜色取按钮自己的 `--ss-footer-accent`（不随浮层色相变，49l；每个按钮一个色，59）。 */
  .ss-footer-button::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: linear-gradient(to bottom, transparent, color-mix(in srgb, var(--ss-footer-accent) 20%, transparent));
    pointer-events: none;
  }

  /* 43j（故事 188）：Mods 按钮的宽（官方 `FooterButtonMods.cs:236,243`：`BUTTON_WIDTH + 5 + 徽标宽` ↔ `BUTTON_WIDTH`）。 */
  .ss-footer-button-mods {
    width: calc(var(--ss-slot-w) + var(--ss-mods-extra, 0px));
  }

  /* 没有任何 mod：徽标先藏（240ms），**再**缩回去——官方 `:226-227` `this.Delay(duration).ResizeWidthTo(BUTTON_WIDTH, duration, easing)`
     （注释原话：「add delay to let unranked indicator hide first before resizing the button back to its original width」）。
     有 mod 但全 Ranked（`:238-243`）没有延迟，徽标左移的同时按钮缩回。CSS 过渡取**新**样式里的 `transition-delay`，
     所以这条只在「刚变成没有 mod」的那一次生效；变成「有 mod」时类被摘掉、延迟为 0，立即拉宽。 */
  .ss-footer.is-mods-none .ss-footer-button {
    transition-delay: 240ms, 240ms, 0s, 0s, 0s, 0s, 0s;
  }

  .ss-footer.is-mods-none .ss-footer-button.is-sunk {
    transition-delay: 240ms, 240ms, 0s, 0s, 0s, 240ms, 0s;
  }

  .ss-footer-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .ss-footer-button::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 0;
    width: calc(var(--ss-u) * 100);
    height: calc(var(--ss-u) * 2.5);
    transform: translateX(-50%);
    border-radius: calc(var(--ss-u) * 3) calc(var(--ss-u) * 3) 0 0;
    background: var(--ss-footer-accent);
    /* 59：打开态里换成最深的背景角色，150 ms OutQuint（`ScreenFooterButton.cs:238-239,246-253`）。 */
    transition: background-color 150ms var(--ease-out-quint);
  }

  .ss-footer-button[aria-expanded='true']::after {
    background: var(--ss-footer-deepest);
  }

  /* 摘要条本身是**叶子**：只有它自己带 transform/opacity 过渡，祖先（`.ss-footer`、`main`）
     一个都不碰。位置与尺寸照 `FooterButtonMods.cs:112-127`：与 Mods 按钮同宽（`BUTTON_WIDTH`
     = 116）、高 30（`BAR_HEIGHT`），`Origin = Anchor.BottomLeft`、`Y = -5` ⇒ 底边在按钮**顶边**
     之上 5 单位（不是页脚底边之上 5）；圆角 10（`ScreenFooterButton.cs:29`），阴影半径 4 /
     偏移 (0,2) / 黑 25%（`ScreenFooterButton.cs:111-118`）。隐藏态（未选任何 mod）在官方是
     `MoveToY(20)`（底边落到按钮顶边之下 20），可见态 `MoveToY(-5)`，两者相差 25 单位 ⇒
     这里 `bottom` 固定写可见态的位置，用 `translateY(25u → 0)` 做那段位移，240ms OutQuint
     （`FooterButtonMods.cs:211-247`）。
     ⚠️ 官方这条 bar 自己也带 `Shear = OsuGame.SHEAR`（`:107`），但本文件的页脚按钮一族
     **刻意不做 Shear**（见上方 `.ss-footer-button` 的说明「不做 Shear（本票范围外）」）——
     只斜切这条 bar 会与它紧贴着的那个直角 Mods 按钮对不上，所以这里跟随本文件既有决定，
     同样不斜切。 */
  .ss-footer-mods-summary {
    position: absolute;
    bottom: calc(var(--ss-slot-h) + var(--ss-u) * 5);
    left: var(--ss-slot-x0);
    width: var(--ss-slot-w);
    height: calc(var(--ss-u) * 30);
    display: flex;
    align-items: center;
    border-radius: calc(var(--ss-u) * 10);
    background: var(--surface-4);
    box-shadow: 0 calc(var(--ss-u) * 2) calc(var(--ss-u) * 4) rgb(0 0 0 / 0.25);
    color: var(--text-primary);
    transform: translateY(calc(var(--ss-u) * 25));
    opacity: 0;
    pointer-events: none;
    transition: transform 240ms var(--ease-out-quint), opacity 240ms var(--ease-out-quint);
  }

  .ss-footer-mods-summary.is-visible {
    transform: translateY(0);
    opacity: 1;
  }

  /* 43u（D172）：页脚画在浮层之上（官方 `OsuGame.cs:1127`），Mods 按钮上方的摘要条与 Unranked 徽标在浮层打开时一直可见。浮层（z-index 40）与背板（39）之上再抬一级；
     出场的 500 ms 里也保持，免得它们先掉到出场中的浮层下面。 */
  .ss-footer.is-footer-above .ss-footer-mods-summary,
  .ss-footer.is-footer-above .ss-footer-unranked-badge {
    z-index: 41;
  }

  /* 版式照 `FooterButtonMods.cs:102-165`：整条底色 `Background4`（上面 `.ss-footer-mods-summary`
     那条，= `--surface-4`）；左 65%（`mod_display_portion = 0.65f`，`:43`）是一个**单独的圆角容器**
     （`CornerRadius = CORNER_RADIUS` = 10，`:142-147`），底色 `Background3`（`:150-154`，比整条
     亮一档 ⇒ `--surface-5`），mod 显示在其中**居中**（`modDisplay` 是 `Anchor.Centre`，`:156-157`）；
     右 35% 是另一个容器（`:126-141`），倍率文字同样**居中**（`:135-136`）。
     本文件不做官方那层 `Shear`（见上方 `.ss-footer-mods-summary` 的说明）。

     43d 宽字体下的修正：官方倍率用 Torus 14 Bold，`1.09x` 按字形宽度估算约 34 单位宽，放得进 35%
     （116 单位宽的 35% 约 40.6 单位）。本仓字体栈落到偏宽的 DejaVu Sans Bold 时
     （`1.09x` / `0.80x` 按字形宽度估算约 44.6 单位），35% 装不下，文字会从右侧溢出、
     压到整条的圆角外缘上（1024 / 1920 / 2560 三档实拍都如此）。
     所以这里把左右两侧的伸缩改掉：左侧 65% 由**不可收缩**改为**可收缩**（放不下时让位），
     倍率由「从 0 起算的等分剩余」改为「按内容宽度起算、不收缩、有剩余就长满」。
     字体够窄时（Inter / Segoe UI 等）倍率占不到 35%，左侧仍是正好 65%、倍率在剩余里居中，
     与官方版式完全相同；只有字体偏宽时左侧才会缩短，好让倍率完整落在条内。 */
  .ss-footer-mods-summary-mods,
  .ss-footer-mods-summary-multiplier {
    min-width: 0;
    line-height: 1;
    white-space: nowrap;
  }

  /* 左 65%：独立的圆角容器（裁剪盒）、亮一档。49h：盒子与文字分成两层——盒子管占宽 / 底色 / 圆角 / 裁剪，文字在里面居中；
     放不下时由盒子裁掉，**不再出省略号**（官方没有省略号，放不下就盖一层「N MODS」，下面 `.ss-footer-mods-count`）。 */
  .ss-footer-mods-summary-box {
    position: relative;
    flex: 0 1 65%;
    min-width: 0;
    height: 100%;
    padding: 0 calc(var(--ss-u) * 5);
    box-sizing: border-box;
    border-radius: calc(var(--ss-u) * 10);
    background: var(--surface-5);
    overflow: hidden;
  }

  .ss-footer-mods-summary-mods {
    display: block;
    height: 100%;
    line-height: calc(var(--ss-u) * 30);
    text-align: center;
  }

  /* 溢出计数层：官方 `ModCountText`（`FooterButtonMods.cs:277-341`）铺满那个 65% 容器，底 `Background3` 0.8 不透明度（`:310-315`，与容器自己的底同一档，所以只是把下面的文字压到 20%），
     文字 Torus 14 粗体居中（`:316-323`），`PopIn` / `PopOut` 都是 300 ms OutExpo（`:332-333`）。放不下才显示（`modsCountShown`）；显示时它接收指针（悬停出提示），平时不挡。 */
  .ss-footer-mods-count {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--surface-5) 80%, transparent);
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 14);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity 300ms var(--ease-out-expo);
  }

  .ss-footer-mods-count.is-shown {
    opacity: 1;
    pointer-events: auto;
  }

  /* 悬停提示（官方 `ModOverflowTooltip`，`:343-388`）：`Background5` 圆角 10、内容最宽 400、上下 2 × 0.6 / 左右 10 × 0.6 的内边距（`ModFlowDisplay` 缩放 0.6）；淡入淡出 240 ms OutQuint（`:386-387`）。
     官方提示跟着光标，本仓摘要条是固定位置的小条，提示固定在它上方 5 单位处、左缘对齐。 */
  .ss-footer-mods-tooltip {
    position: absolute;
    left: 0;
    bottom: calc(100% + var(--ss-u) * 5);
    box-sizing: border-box;
    width: max-content;
    max-width: calc(var(--ss-u) * 400);
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--ss-u) * 4) calc(var(--ss-u) * 8);
    padding: calc(var(--ss-u) * 5) calc(var(--ss-u) * 10);
    border-radius: calc(var(--ss-u) * 10);
    background: var(--ov-background5);
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 14);
    font-weight: 700;
    line-height: 1.2;
    opacity: 0;
    pointer-events: none;
    transition: opacity 240ms var(--ease-out-quint);
  }

  .ss-footer-mods-summary:has(.ss-footer-mods-count.is-shown:hover) .ss-footer-mods-tooltip {
    opacity: 1;
  }

  /* 倍率：右 35%、居中（不是贴着右边缘——那边现在是整条的圆角边）。 */
  .ss-footer-mods-summary-multiplier {
    flex: 1 0 auto;
    padding: 0 calc(var(--ss-u) * 3);
    box-sizing: border-box;
    text-align: center;
    /* 官方 `multiplierText` 是 Torus 14 号 Bold（`FooterButtonMods.cs:129-136`）。 */
    font-size: calc(var(--ss-u) * 14);
    font-weight: 700;
  }

  /* 官方 `:256-261`：>1 红、<1 绿、=1 保持默认文字色。 */
  [data-trend='up'] .ss-footer-mods-summary-multiplier { color: var(--danger); }
  [data-trend='down'] .ss-footer-mods-summary-multiplier { color: var(--success); }

  /* 43j（故事 188）：Unranked 徽标，官方 `FooterButtonMods.UnrankedBadge`（`FooterButtonMods.cs:391-434`）。叶子元素，只有它自己带
     transform / opacity 过渡（祖先不碰，同摘要条的约束）。位置：摘要条右边 5 单位（`Margin.Left = BUTTON_WIDTH + 5`，`:397`）、
     底边在 Mods 按钮顶边之上 5（`Y = -5`，`:398`）、高 30（`:404`）、圆角 10（`:402`）、白边 2（`:406-407`）、橙底（`:418`，
     本仓 `--warning`）、`UNRANKED` 黑字 14 Bold、左右各 15（`:427-430`）。
     三态（`:214-250`，240ms OutQuint，X / Y 同时走）：有 mod 且任一不 Ranked ⇒ 原位 + 淡入；有 mod 全 Ranked ⇒ X 移 −自身宽 + 淡出
     （`translateX(-100%)` 正是 `−DrawWidth`）；没有 mod ⇒ Y 下沉 25（官方 `MoveToY(20)` 相对 `-5`）+ 淡出。
     没有 mod 是默认态，所以首次渲染就在隐藏位。 */
  .ss-footer-unranked-badge {
    position: absolute;
    bottom: calc(var(--ss-slot-h) + var(--ss-u) * 5);
    left: calc(var(--ss-slot-x0) + var(--ss-slot-w) + var(--ss-u) * 5);
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    height: calc(var(--ss-u) * 30);
    padding: 0 calc(var(--ss-u) * 15);
    border: calc(var(--ss-u) * 2) solid #fff;
    border-radius: calc(var(--ss-u) * 10);
    background: var(--warning);
    color: #000;
    transform: translate(0, calc(var(--ss-u) * 25));
    opacity: 0;
    pointer-events: none;
    transition: transform 240ms var(--ease-out-quint), opacity 240ms var(--ease-out-quint);
  }

  .ss-footer-unranked-badge.is-unranked {
    transform: translate(0, 0);
    opacity: 1;
    pointer-events: auto;
  }

  .ss-footer-unranked-badge.is-ranked {
    transform: translate(-100%, 0);
  }

  .ss-footer-unranked-badge-text {
    font-size: calc(var(--ss-u) * 14);
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
  }

  .ss-footer-button-icon,
  .ss-footer-button-text {
    position: absolute;
    left: 0;
    right: 0;
    text-align: center;
    line-height: 1;
    white-space: nowrap;
  }

  /* 46f（视觉循环第二轮）：页脚图标比文字大一级（18 单位对文字 16）：16 时图标偏小、偏轻，20 时压过文字。 */
  .ss-footer-button-icon {
    top: calc(var(--ss-u) * 10);
    font-size: calc(var(--ss-u) * 18);
    color: var(--ss-footer-accent);
    /* 59：打开态里换成最深的背景角色，150 ms OutQuint（同 `::after`）。 */
    transition: color 150ms var(--ease-out-quint);
  }

  .ss-footer-button[aria-expanded='true'] .ss-footer-button-icon {
    color: var(--ss-footer-deepest);
  }

  .ss-footer-button-text {
    top: calc(var(--ss-u) * 35);
    font-size: calc(var(--ss-u) * 16);
  }

  /* 43h：Random 的两份文字叠在同一格里，只切可见性（官方两份 `OsuSpriteText` 都 `AlwaysPresent`、只切 alpha，
   * `FooterButtonRandom.cs:44-61,157-161`）⇒ 格宽取两者较宽的那份，按 Shift 时按钮内容不跳。
   * `visibility: hidden` 同时把不显示的那份移出无障碍树，按钮的可访问名就是看得见的那份。 */
  .ss-random-labels {
    display: inline-grid;
  }

  .ss-random-label {
    grid-area: 1 / 1;
    justify-self: center;
  }

  .ss-random-label.is-off {
    visibility: hidden;
  }

  /* 官方 `persistentText.FadeInFromZero(500, Easing.In)`（`:86`）。 */
  .ss-random-labels.is-fading-in {
    animation: ss-random-fade-in 500ms var(--ease-in-quad) both;
  }

  /* 官方下落的「回退」（`:72-84`）：与常驻文字同位起步，500 ms 内 alpha 1 → 0、下移 10 单位，`Easing.In`。 */
  .ss-random-falling {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    pointer-events: none;
    animation: ss-random-fall 500ms var(--ease-in-quad) forwards;
  }

  @keyframes ss-random-fade-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes ss-random-fall {
    from { opacity: 1; transform: translateY(0); }
    to { opacity: 0; transform: translateY(calc(var(--ss-u) * 10)); }
  }

  /* logo facade（见模板注释）：中心 = 视口右下角向左 76、向上 36 单位，直径来自 `songSelectLayout.ts`。
   * 绝对定位、**无 `z-index`**：按文档顺序排在列与页脚之后 ⇒ 画在它们上面，且不建层叠上下文。 */
  /* 43q：logo 跟着页脚走（官方 `StartTrackingLogo`，`SongSelect.cs:768-785`）：按住揭示时页脚下移 75 单位，logo 的位置同样下移。
   * 不能用 `transform` / `translate`（会让包裹层建层叠上下文，频谱环的加法混合就丢了，见下面的 ⚠️），所以动画 `bottom`——
   * 偏移量是注册过的长度变量，只对它做过渡，窗口缩放时 `--ss-logo-bottom` 的变化仍然是即时的。 */
  @property --ss-reveal-logo-shift {
    syntax: '<length>';
    inherits: false;
    initial-value: 0px;
  }

  .ss-logo-facade {
    position: absolute;
    right: var(--ss-logo-right);
    bottom: calc(var(--ss-logo-bottom) - var(--ss-reveal-logo-shift));
    width: var(--ss-logo-d);
    height: var(--ss-logo-d);
    pointer-events: none;
    transition: --ss-reveal-logo-shift 500ms var(--ease-out-quint);
  }

  .ss-logo-facade.is-reveal-hidden {
    --ss-reveal-logo-shift: calc(var(--ss-u) * 75);
  }
  /* 05e：43j（D79）的 Mods 浮层淡出（`SongSelect.cs:393-399`，200 ms OutQuint）不再在这里用 CSS 过渡：logo 是共享层里的同一个元素，
   * 淡出由层的 `dimmed` 补间写在球与频谱环各自身上（`../sharedLogo/logoLayer.ts`），频谱环对页面的加法混合照旧不丢。 */

  /* 120 / B-09：无结果占位（官方 `NoResultsPlaceholder.cs`，尺寸都是单位 × `--ss-u`）。盖满列表的滚动口（列表此时没有内容、`scrollTop = 0`），内容居中。
   * 宽 300（`:67`）；图标 50 × 50、外边距 10（`:72-79`）；标题 `OsuFont.Style.Title` = 32 Regular（`OsuFont.cs:26`）；建议段上内边距 20（`:96`），字号取 `OsuFont.Default` 16；
   * 圆点 = 官方 `FontAwesome.Solid.Circle` 缩到 0.3、右边 15（`:197-203`）。颜色用本仓令牌。 */
  .ss-no-results {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }

  .ss-no-results-body {
    width: calc(var(--ss-u) * 300);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    pointer-events: auto;
  }

  .ss-no-results-icon {
    width: calc(var(--ss-u) * 50);
    height: calc(var(--ss-u) * 50);
    margin: calc(var(--ss-u) * 10);
    fill: var(--text-primary);
    /* 官方 `:110-115`：`MoveToY(-10, 2000, InOutSine).Then().MoveToY(0, 2000, InOutSine)` 循环。 */
    animation: ss-ghost-float 4000ms infinite;
  }

  @keyframes ss-ghost-float {
    0% {
      translate: 0 0;
      animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1);
    }
    50% {
      translate: 0 calc(var(--ss-u) * -10);
      animation-timing-function: cubic-bezier(0.37, 0, 0.63, 1);
    }
    100% {
      translate: 0 0;
    }
  }

  .ss-no-results-title {
    margin: 0;
    font-size: calc(var(--ss-u) * 32);
    font-weight: 400;
    line-height: 1.2;
    color: var(--text-primary);
  }

  .ss-no-results-text {
    width: 100%;
    padding-top: calc(var(--ss-u) * 20);
    font-size: calc(var(--ss-u) * 16);
    color: var(--text-secondary);
    text-wrap: pretty;
    /* 官方 `textFlow`（`NoResultsPlaceholder.cs:91-99`）没设 `TextAnchor`：整块 300 宽居中，块内文字左对齐（图标与标题才居中）。 */
    text-align: start;
  }

  .ss-no-results-text p {
    margin: 0 0 calc(var(--ss-u) * 8);
  }

  /* 说明句之后官方加一个空段落（`:150-151` `AddParagraph(string.Empty)`）：空一行再列建议。 */
  .ss-no-results-text p:first-child {
    margin-bottom: calc(1lh + var(--ss-u) * 8);
  }

  .ss-no-results-bullet {
    position: relative;
    text-align: start;
    padding-inline-start: calc(var(--ss-u) * 20);
  }

  .ss-no-results-bullet::before {
    content: '';
    position: absolute;
    inset-inline-start: calc(var(--ss-u) * 4);
    top: 0.65em;
    width: calc(var(--ss-u) * 5);
    height: calc(var(--ss-u) * 5);
    border-radius: 50%;
    background: currentColor;
  }

  .ss-no-results-link {
    font: inherit;
    border: 0;
    padding: 0;
    background: none;
    color: var(--accent-subtle);
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .ss-no-results-link:hover {
    color: var(--text-primary);
  }

  .ss-no-results-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  /* 43o：三种面板的尺寸与字号（单位 × `--ss-u`；面板高度来自 JS 的 `PANEL_UNITS`——分组标题 54、集合面板 72、集内难度 45、单独难度 72，R37/R38/R39）。
   *   分组标题：标题 18 = `PanelGroup.cs:92` Heading2；数量胶囊 50×14、黑 0.7、右边距 30（`:96-118`）；展开时 chevron 淡入变宽到 20（`:127-133`）。
   *   集合面板：标题 22 粗 = `PanelBeatmapSet.cs:107-110` Heading1；艺术家 16 半粗 = Body；左边距 15；展开时 chevron 淡入变宽（`:178-193`）。
   *   难度面板：难度名 16 半粗 = Body、谱师 14 = Caption1（`PanelBeatmap.cs:137-152`）；图标 9（单独成行 12，`PanelBeatmapStandalone.cs:96-100`）。
   * 颜色全部取本仓已有令牌与 `--star-*`（星级色只在 app.css 出现一次）。 */
  .ss-group-header { --ss-sh: calc(var(--ss-u) * 54 * var(--shear-factor)); }
  .ss-set { --ss-sh: calc(var(--ss-u) * 72 * var(--shear-factor)); }

  .ss-group-header {
    position: relative;
    display: flex;
    align-items: center;
    padding: 0 calc(var(--ss-u) * (30 + var(--ss-panel-reserve, 0))) 0 0;
    font-size: calc(var(--ss-u) * 18);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-muted);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border-subtle);
    cursor: pointer;
  }

  /* 43q（D238）：分组标题照官方 `PanelGroup`——底色 `Background5`（`PanelGroup.cs:67-71`）；展开时左半宽叠一条 `Highlight1` 横向渐变（`glow`，宽 0.5、不透明度 0.4，`:73-77`、`:119-120`），
   * 取本仓的 `--ov-background5` / `--ov-highlight1` 令牌（按屏幕换相的叠层调色板），不再用全站强调色 `--accent` 整条叠底。官方还有一层装饰三角（`TrianglesV2`），本仓不画。 */
  /* 340 票面 5：按难度分组时配色照官方 `PanelGroupStarDifficulty.cs:150-159`（`groupStarColours` 给 `--ss-group-*`）：底色 = 星级色的 Darken(1f)，
   * 展开时的发光用星级色（官方 `glow` 的 `ratingColour`，`:157`），折角图标与标题文字各自取 Content1 / Background5（`:158-159`）；其他分组不设这些变量，保持原样。 */
  .ss-group-header {
    background:
      linear-gradient(var(--shear-angle-grad), var(--ss-group-colour, var(--ov-highlight1)) var(--ss-strip-edge), transparent calc(var(--ss-strip-edge) + 1px)),
      var(--ss-group-surface, var(--surface-4));
  }

  .ss-group-header.is-expanded {
    color: var(--text-primary);
    background:
      linear-gradient(var(--shear-angle-grad), var(--ss-group-colour, var(--ov-highlight1)) var(--ss-strip-edge), transparent calc(var(--ss-strip-edge) + 1px)),
      linear-gradient(to right, color-mix(in srgb, var(--ss-group-glow, var(--ov-highlight1)) 40%, transparent), transparent 50%),
      var(--ss-group-surface, var(--surface-4));
  }

  /* 340 票面 5 补（B）：按难度分组的组标题左端露出一条全幅星级色的色带，照官方 `PanelGroupStarDifficulty.cs:155`（backgroundBorder 是全幅星级色）与 `:156`（contentBackground 减半色）的结构：
   * 色带宽 = 图标区宽（收起 5、展开 20，`PanelGroupStarDifficulty.cs:180`，500 ms OutQuint），与折角区（`.ss-group-chevron`）等宽、同一过渡。
   * 官方 `Panel.cs:113` 的 `X = CORNER_RADIUS` 是 TopLevelContent 在面板里的位置偏移（`Panel.cs:108-113`）；本仓的 `.ss-group-header` 就是 TopLevelContent 的等价物，所以这里左内边距为 0，不再加一遍圆角偏移。
   * 色带是组标题底色的最上一层背景（见 `.ss-group-header` 的 `background`），不加 DOM 元素，也不碰 `::before`（那层是上面说的 `background-attachment: fixed` 合成层）。
   * 宽度走注册过的自定义属性 `--ss-strip-w`，过渡跟着展开态走 500 ms OutQuint。官方没有底边线，按难度分组时底边线透明（保持 1px，版面不变）。 */
  @property --ss-strip-w {
    syntax: '<length>';
    inherits: false;
    initial-value: 0px;
  }

  /* 普通组标题同样有这条色带（官方 `PanelGroup.cs:61-65`：`Background` 是全幅 Highlight1，内容区被图标区宽度挤到右边；宽度 = 图标区宽，收起 5、展开 20，`:133` `ResizeWidthTo(…, 500, OutQuint)`），
   * 颜色取本仓的 `--ov-highlight1`（即 `--ss-group-colour` 没设时的缺省）；星级组标题改写 `--ss-group-colour`，其余不变。 */
  .ss-group-header {
    --ss-strip-w: calc(var(--ss-u) * 5);
    /* 色带与左缘平行：渐变线转到 90deg + 11.31deg（垂直于斜缘），0% 线过左上角；顶边上 x 处的渐变距离 = x × cos(11.31deg) ≈ 0.9806 x。 */
    --shear-angle-grad: 101.31deg;
    --ss-strip-edge: calc((var(--ss-sh) + var(--ss-strip-w)) * 0.9806);
  }

  .ss-group-header.is-expanded {
    --ss-strip-w: calc(var(--ss-u) * 20);
  }

  .ss-group-header.has-star-strip {
    border-bottom-color: transparent;
  }

  /* 46a：三种面板（`role="button"`、`tabindex="0"`）的键盘焦点环——**内嵌**。它们住在 `.ss-list`（`overflow-x: hidden; overflow-y: auto`）里，
   * 面板右缘与滚动口右缘齐平、上下紧挨相邻面板：全局默认环 `outline-offset: 2px` 往外画，右边会被滚动口整条裁掉、上下被邻居的底色盖住一半。
   * `-2px` 把环收进面板自己的盒子里（成绩卡 `LeaderboardPanel` 的 `.lb-card:focus-visible` 同一做法）。颜色与粗细仍取全局 `--focus-ring` / 2px。 */
  .ss-group-header:focus-visible,
  .ss-set:focus-visible,
  .ss-row:focus-visible {
    outline: none;
  }

  /* 斜切之后 clip-path 把 outline 的左缘切掉了（斜角处看不见），所以焦点环改成一个叠层：同一个平行四边形外框，减去内缩 2px 的内框（反向绕行的多边形挖洞），涂 `--focus-ring`。
   * 内框的左缘与外框平行：顶边内缩 sh - 0.4px + 2.04px（斜缘上移 2px 少内缩 2 × 0.2，水平内缩 2 / cos 11.31deg），底边 2.44px。`P0` 重复一次让两条桥边重合，不留面积。
   * 画在所有内容之上、不接指针；只在键盘焦点（`:focus-visible`）时显示，颜色与粗细与全局焦点环一致。 */
  .ss-focus-ring {
    position: absolute;
    inset: 0;
    background: var(--focus-ring);
    clip-path: polygon(
      var(--ss-sh) 0, 100% 0, 100% 100%, 0 100%, var(--ss-sh) 0,
      calc(var(--ss-sh) + 1.6px) 2px, 2.44px calc(100% - 2px), calc(100% - 2px) calc(100% - 2px), calc(100% - 2px) 2px, calc(var(--ss-sh) + 1.6px) 2px
    );
    opacity: 0;
    pointer-events: none;
  }

  .ss-group-header:focus-visible > .ss-focus-ring,
  .ss-set:focus-visible > .ss-focus-ring,
  .ss-row:focus-visible > .ss-focus-ring {
    opacity: 1;
  }

  /* 43m：键盘光标的稳态高亮（官方 `Panel.keyboardSelectionLayer`，`Panel.cs:152-158`）：横向渐变 Highlight1 0.1 → 0.4、加色混合、铺满面板，放在内容之上（官方它排在 contentPaddingContainer 之后）；
   * 透明度取淡入之后的 0.5（`:229-231` `FadeIn(80).Then().FadeTo(0.5, 2000, OutQuint)`）。淡入淡出的时序与非键盘选中项的右移 25 归 43n（D204）。
   * 颜色取本仓的 Highlight1（`--ov-highlight1`，`overlayColourProvider.ts` 的 `highlight1`），不另外取色。探针是面板上的 `data-keyboard-selected="true"`。
   * 三种面板（`.ss-group-header`、`.ss-set`、`.ss-row`）都在各自的规则里加了 `position: relative` 作为这层的定位祖先；它们内部原先没有绝对定位的后代，所以这不改任何既有版面。
   * 102：两端的 alpha 再乘 `--panel-layer-gain`（与 `PanelLayers.svelte` 的悬停层、选中层同一个系数，理由见 `app.css` 里那个令牌的注释）。 */
  /* 43n（D204）：淡入淡出接在同一个 `data-keyboard-selected` 状态上（`Panel.cs:225-237`）：成为键盘选中项 ⇒ 80 ms Out 淡入到 1，再用 2000 ms OutQuint 降到 0.5；不再是 ⇒ 1000 ms OutQuint 淡出到 0，
   * 两者都从层此刻的不透明度起（官方 `FadeTo` / `FadeOut` 相对当前值）。时序由 `PanelLayers.svelte` 用 Web Animations 写在这个 `::after` 上（`element.animate(…, { pseudoElement: '::after' })`，`fill: forwards`），
   * 这里只给静态外观：层始终存在（淡出要有载体），不透明度的基础值恒为 0——稳态的 0.5 是淡入动画 `fill: forwards` 停在的终值，不写在样式里
   * （写进样式的话，成为键盘选中项那一刻读到的「当前值」就是 0.5 而不是 0，淡入的起点错了）。
   * 为什么不用 CSS `animation` + `transition`：键盘光标连按时旧行的淡出要从动画当时的值起，Chromium 在「CSS 动画被移除」的那次样式变更里不起过渡，层会瞬间消失（43n 第 1 次浏览器运行实测）。 */
  .ss-group-header::after,
  .ss-set::after,
  .ss-row::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      to right,
      color-mix(in srgb, var(--ov-highlight1) calc(10% * var(--panel-layer-gain)), transparent),
      color-mix(in srgb, var(--ov-highlight1) calc(40% * var(--panel-layer-gain)), transparent)
    );
    mix-blend-mode: plus-lighter;
    opacity: 0;
  }

  /* 43n：面板整块平移与边缘阴影（官方 `Panel.cs:320-336` `TopLevelContent.MoveToX(x, 400, OutQuint)`、`:286-318` `EdgeEffect`，`TopLevelContent` 圆角 10 并裁剪，`:104-105`）。
   * `--ss-panel-x` 是状态位移（单位，`panelXOffsetUnits`），经单独的 `translate` 属性走 400 ms OutQuint；弧形偏移与阻尼走内联的 `transform`（每帧变，不过渡），两者叠加。
   * 阴影：选中或展开 半径 2、无偏移、强调色 0.8；其余 半径 4、下移 1、黑 0.2（单位 × u；`songSelectPanelLayers.ts` 的 `PANEL_EDGE_EFFECT`），颜色在状态变化时 400 ms OutQuint 过渡，
   * 首次挂载的面板没有过渡（新元素不触发 CSS 过渡）。强调色：难度面板是星级色（`--ss-edge-colour`），其他取一个蓝（官方 `4EBFFF`，色值本站自选）。 */
  .ss-group-header, .ss-set, .ss-row {
    /* 全站斜切（design-system「斜切」，`--shear-factor` = 官方 `OsuGame.SHEAR` 0.2）：面板是左缘 /-形倾斜的平行四边形，用 clip-path 只裁底，文字不转。
     * `--ss-sh` = 面板高 × 斜切因子（高见 `PANEL_UNITS`）：顶边内缩这么多，底边贴着左缘。box-shadow 与 outline 被同一个裁剪切掉左缘斜角，选中与悬停由 PanelLayers 的层和色条表达。
     * 官方 V2 的面板是圆角矩形（`Panel.cs:109-110`），斜切是本站的视觉语言（所有者裁定），不是官方移植。 */
    border-radius: 0; /* 形状由 clip-path 给：平行四边形的四个角都是锐角，圆角会在左下角留一个小钩 */
    clip-path: polygon(var(--ss-sh) 0, 100% 0, 100% 100%, 0 100%);
    overflow: hidden;
    translate: calc(var(--ss-u) * var(--ss-panel-x, 0)) 0;
    box-shadow: 0 calc(var(--ss-u) * 1) calc(var(--ss-u) * 4) rgb(0 0 0 / 0.2);
    transition:
      translate 400ms var(--ease-out-quint),
      box-shadow 400ms var(--ease-out-quint),
      --ss-strip-w 500ms var(--ease-out-quint);
  }

  /* 263：轮播在主线程上滚（滚动位置、显示哪些面板、面板弧形偏移同一帧落地，同官方 `Carousel.cs:954-973` `Update`、`:1010-1020` `UpdateAfterChildren`）。
   * Chromium 在设备像素比 ≥ 1.5 时把 `.ss-list` 交给合成线程滚（DPR 1 时不交，LCD 文字）；合成线程按「滚动优先」调度，主线程的帧（面板弧形与阻尼、虚拟化、logo）
   * 跟不上：远端 DPR 1.5 滚轮 2 s 里只出 49–83 帧（DPR 1 是 120），本机合成线程忙 1.37–1.63 s（DPR 1 是 0.79–0.80 s），长帧 130–221 ms（`close-2026-11-14/c-perf2.md`）。
   * 滚动内容里有画出来的 `background-attachment: fixed` 时，Chromium 改在主线程重画着滚，与 DPR 1 一致。这一层透明、不接指针、排在面板所有内容之下，画面不变；
   * 挂在每个面板上（总有面板在可视区里画出来；挂在屏外的占位元素上不生效，实测）。
   * 固定背景若是元素唯一的一层、且没有圆角，Chromium 会把它单独提成合成层（合成原因 `FixedAttachmentBackground`），列表照旧交给合成线程滚（只写一层时远端 ×3 只绿 1 次）；
   * 所以再垫一层随内容滚的透明层、圆角随面板，让它留在面板自己的绘制里。 */
  .ss-group-header::before,
  .ss-set::before,
  .ss-row::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    background:
      linear-gradient(transparent, transparent) fixed,
      linear-gradient(transparent, transparent);
  }

  /* 左缘色条（4px，选中 / 展开 5px）：难度面板是星级色、选中时换石墨系的主文字色；集合面板是集内最高星级的颜色。平行四边形，与面板左缘同斜度。
   * 排在 PanelLayers 之后、画在最上，不接指针。 */
  .ss-group-header, .ss-set, .ss-row { --ss-bar-w: 4px; }
  .ss-set.is-expanded, .ss-row.active { --ss-bar-w: 5px; }

  .ss-edge-bar {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: calc(var(--ss-sh) + var(--ss-bar-w));
    clip-path: polygon(var(--ss-sh) 0, 100% 0, var(--ss-bar-w) 100%, 0 100%);
    background: var(--ss-bar-colour, var(--ss-diff-colour, var(--accent)));
    pointer-events: none;
    transition: background-color 200ms var(--ease-out-quint);
  }

  /* 最高档星级的色是近黑紫（--star-11/12），贴在石墨面上看不见：色条的明度抬到至少 0.62。相对颜色语法带 var()，不认识时要到计算时才失效、不会回退，所以放进 @supports；不支持的浏览器保持原色。 */
  @supports (color: oklch(from red max(l, 0.62) c h)) {
    .ss-edge-bar {
      background: oklch(from var(--ss-bar-colour, var(--ss-diff-colour, var(--accent))) max(l, 0.62) c h);
    }
  }

  .ss-row.active .ss-edge-bar {
    background: var(--text-primary);
  }

  .ss-group-header[data-lit='true'],
  .ss-set[data-lit='true'],
  .ss-row[data-lit='true'] {
    box-shadow: 0 0 calc(var(--ss-u) * 2) color-mix(in srgb, var(--ss-edge-colour, hsl(203 100% 65%)) 80%, transparent);
  }

  /* 43n：页脚按钮的点击闪光层（官方 `ScreenFooterButton.cs:177-181,207-215`）：白色自带 0.9 不透明度、加色混合；初始不可见，可用的按钮被点击时由脚本把层的不透明度从 1 起 800 ms OutQuint 降到 0。 */
  .ss-footer-flash {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: rgb(255 255 255 / 0.9);
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
  }

  .ss-group-chevron {
    flex: none;
    /* 折角图标色：普通组标题是 Background3（`PanelGroup.cs:57`），星级组标题由 `--ss-group-icon` 给（`PanelGroupStarDifficulty.cs:158`）。 */
    color: var(--ss-group-icon, var(--ov-background3));
    width: calc(var(--ss-u) * 5);
    height: calc(var(--ss-u) * 20);
    display: grid;
    place-items: center;
    overflow: hidden;
    opacity: 0;
    /* 分组标题 `PanelGroup.cs:onExpanded` 500 ms OutQuint。集合面板的折角另有一套（`.ss-set-chevron`，49k）。 */
    transition:
      width 500ms var(--ease-out-quint),
      opacity 500ms var(--ease-out-quint);
  }

  .ss-group-header.is-expanded .ss-group-chevron {
    width: calc(var(--ss-u) * 20);
    opacity: 1;
  }

  .ss-group-chevron svg,
  .ss-set-chevron svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .ss-group-chevron svg {
    width: calc(var(--ss-u) * 12);
    height: calc(var(--ss-u) * 12);
  }

  /* 官方标题文字在图标区右侧 10 单位处：星级组标题是 `Margin.Left = 10`（`PanelGroupStarDifficulty.cs:96`），普通组标题是 `X = 10`（`PanelGroup.cs:94`）。
   * 两者的图标区都从 TopLevelContent 的左缘起（`Panel.cs:113-125`，`iconContainer` 在内容区之前），所以折角贴着面板左缘，标题离图标区右缘 10 单位，折角宽度变化时一起移；
   * 以前普通组标题用 10 单位的左内边距顶出这 10，折角因此离左缘 10。现在两种组标题同一条规则，标题位置不变（收起 15、展开 30）。 */
  .ss-group-title {
    margin-left: calc(var(--ss-u) * 10);
    color: var(--ss-group-title, inherit);
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ss-group-count {
    flex: none;
    margin-left: calc(var(--ss-u) * 10);
    width: calc(var(--ss-u) * 50);
    height: calc(var(--ss-u) * 14);
    display: grid;
    place-items: center;
    border-radius: 0;
    clip-path: polygon(calc(var(--ss-u) * 2.8) 0, 100% 0, calc(100% - var(--ss-u) * 2.8) 100%, 0 100%);
    background: rgb(0 0 0 / 0.7);
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 12);
    font-weight: var(--font-weight-bold, 700);
    line-height: 1;
  }

  /* 49k：集合面板是三块并排的东西（标记里的注释讲了官方的对应关系）：整块白色背景层 `.ss-set-fold-bg`（绝对定位铺满）、折角图标容器 `.ss-set-chevron`（flex 子项，宽度在 0 与 18 之间变）、
   * 内容区 `.ss-set-content`（占剩下的宽度，自带圆角并裁剪）。左内边距与右内边距挪到内容区里，面板自己不留边——折角白条要贴着面板左缘。 */
  .ss-set {
    position: relative;
    display: flex;
    align-items: center;
    padding: 0;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border-subtle);
    cursor: pointer;
  }

  /* 43q（D238）：展开的集合面板没有强调色叠底（官方 `PanelBeatmapSet` 展开时只有折角处的白色底块淡入，`PanelBeatmapSet.cs:181-193`）；面板底是 `PanelBackground`（背景条带 + 底色渐变 + 三段黑）。
   * 面板内容（折角、文字）要画在背景之上：背景是绝对定位的第一个子元素，内容元素加 `position: relative` 按文档顺序盖在它上面（不建层叠上下文）。 */
  .ss-set-chevron,
  .ss-set-content,
  .ss-set-text {
    position: relative;
  }

  /* 49k：白色背景层（官方 `Background` = `chevronBackground`，`PanelBeatmapSet.cs:108-113`）：铺满整块面板、在所有内容之下；展开时 200 ms OutQuint 淡入（`:181`），收起 400 ms OutQuint 淡出（`:187`）。 */
  .ss-set-fold-bg {
    position: absolute;
    inset: 0;
    background: #fff;
    opacity: 0;
    pointer-events: none;
    transition: opacity 400ms var(--ease-out-quint);
  }

  .ss-set.is-expanded .ss-set-fold-bg {
    opacity: 1;
    transition-duration: 200ms;
  }

  /* 49k：折角图标容器（官方 `Icon` = `chevronIcon`，`PanelBeatmapSet.cs:94-106`）：高 22、收起时宽 0、展开时宽 18、不透明度 0 → 1；容器本身不画底（白色来自上面的背景层），
   * 内含一个 8 单位的右向 chevron，居中再右移 1 单位，颜色是 `Background5`（`:97-105`）。宽度变化时内容区的左缘跟着走（官方 `Panel.Update()`，`Panel.cs:350-354`，用同一个 flex 行表达）。
   * 展开：宽 600 ms OutElasticQuarter（`:182`，`--ss-elastic-quarter` 是把官方公式取样成的 `linear()`，`.ss-list` 上给出；变量缺失时退回 OutQuint）、不透明度 400 ms OutQuint（`:183`）；
   * 收起：宽 / 不透明度都 400 ms OutQuint（`:188-189`）。 */
  .ss-set-chevron {
    flex: none;
    width: 0;
    height: calc(var(--ss-u) * 22);
    display: grid;
    place-items: center;
    overflow: hidden;
    opacity: 0;
    color: var(--ov-background5);
    transition:
      width 400ms var(--ease-out-quint),
      opacity 400ms var(--ease-out-quint);
  }

  .ss-set.is-expanded .ss-set-chevron {
    width: calc(var(--ss-u) * 18);
    opacity: 1;
    transition:
      width 600ms var(--ss-elastic-quarter, var(--ease-out-quint)),
      opacity 400ms var(--ease-out-quint);
  }

  .ss-set-chevron svg {
    width: calc(var(--ss-u) * 8);
    height: calc(var(--ss-u) * 8);
    /* 斜切后白条的视觉中心在容器中心右侧 sh / 2（条在中线高度处左右各斜进 sh / 2）。 */
    translate: calc(var(--ss-sh) * 0.5) 0;
  }

  /* 49k：内容区（官方 `Content`：`CornerRadius = 10`、`Masking = true`，`Panel.cs:129-134`）：背景图与文字都在它里面，所以展开后它们都在白条右边；
   * 自带圆角让白条旁边的两个左角露出白色。内边距沿用原先面板的（左 10 单位，右 16 单位 + 面板右移预留）。 */
  .ss-set-content {
    flex: 1 1 0;
    min-width: 0;
    align-self: stretch;
    display: flex;
    align-items: center;
    padding: 0 calc(var(--ss-u) * (16 + var(--ss-panel-reserve, 0))) 0 calc(var(--ss-u) * 20);
    border-radius: 0;
    /* 左缘与面板同一斜度：折角白条（展开时）因此也是平行四边形。左内边距 20：标题行处的斜缘 ≈ 11 + 色条 4 之外再留 5。 */
    clip-path: polygon(var(--ss-sh) 0, 100% 0, 100% 100%, 0 100%);
    overflow: hidden;
  }

  .ss-set-text {
    flex: 1 1 auto;
    min-width: 0;
    display: grid;
    padding: calc(var(--ss-u) * 3) 0 calc(var(--ss-u) * 5);
  }

  .ss-set-title,
  .ss-set-artist {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.2;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  /* 右列字阶（与左侧楔形同一档轻字重）：集合标题 18.5 / 600、艺术家 13.5 / 400，难度名 15 / 600、谱师名 12.5 / 400（官方的 Heading2 / Caption1 尺寸 `OsuFont.cs:41,51` 是粗 Torus，本站 Manrope 取轻一档）。 */
  .ss-set-title {
    font-size: calc(var(--ss-u) * 18.5);
    font-weight: var(--font-weight-semibold, 600);
  }

  .ss-set-artist {
    font-size: calc(var(--ss-u) * 13.5);
    font-weight: var(--font-weight-regular, 400);
    color: var(--text-secondary);
  }

  /* 色块条（R35 / R39）：高 14，水平内边距 5，圆块 7×12（没通过筛选的 5×10、半透明），间距 1，图标 14（`PanelBeatmapSet.SpreadDisplay.cs:104-132,162-170`、
   * `PanelBeatmapStandalone.SpreadDisplay.cs:108-130,225`）。 */
  .ss-spread {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    height: calc(var(--ss-u) * 14);
    padding: 0 calc(var(--ss-u) * 5);
    margin-top: calc(var(--ss-u) * 4);
    gap: calc(var(--ss-u) * 1);
    max-width: 100%;
    overflow: hidden;
  }

  .ss-spread-icon {
    flex: none;
    width: calc(var(--ss-u) * 14);
    height: calc(var(--ss-u) * 14);
    color: var(--text-secondary);
  }

  .ss-spread-chip {
    flex: none;
    width: calc(var(--ss-u) * 7);
    height: calc(var(--ss-u) * 12);
    border-radius: 1px;
    transform: var(--shear-skew);
  }

  .ss-spread-chip.is-dim,
  .ss-spread-chip.is-other {
    width: calc(var(--ss-u) * 5);
    height: calc(var(--ss-u) * 10);
  }

  .ss-spread-chip.is-dim {
    opacity: 0.5;
  }

  .ss-spread-count {
    flex: none;
    font-size: calc(var(--ss-u) * 12);
    line-height: 1;
    color: var(--text-secondary);
  }

  .ss-spread-count.is-dim {
    opacity: 0.7;
  }

  .ss-spread-standalone {
    margin-top: 0;
    padding: 0 calc(var(--ss-u) * 5);
    gap: calc(var(--ss-u) * 5);
    flex: none;
  }

  .ss-spread-side {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--ss-u) * 1);
    opacity: 0.5;
  }

  /* 43v：色块条是「仅看这一集」的入口时可点（`PanelBeatmapSet.SpreadDisplay` / `PanelBeatmapStandalone.SpreadDisplay` 都是 `OsuAnimatedButton`，`Content.CornerRadius = 5`）：
   * 悬停时底色白 10%（200 ms OutQuint，`:260-266`）。悬停时还有一个 12 的眼睛图标淡入（49n：`.ss-spread-eye`，字形 `eye` 逐字取自 FA 5.15.4 的 `faEye`，见 `icons.ts`）。
   * 不可点时没有这些。49p 之后集合面板上的色块条一直是 `span`（它在 `role="button"` 的面板里面），单独成行的难度面板上的可点色块条仍是 `button`——下面这条只管那一个。 */
  button.ss-spread {
    appearance: none;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }

  .ss-spread.is-actionable {
    border-radius: var(--radius-badge);
    cursor: pointer;
    transition: background-color 200ms var(--ease-out-quint, ease-out);
  }

  .ss-spread.is-actionable:hover {
    background: rgb(255 255 255 / 0.1);
  }

  /* 键盘焦点环：单独成行的难度面板上色块条自己是按钮，环画在它自己身上；集合面板上的键盘入口是面板后面的 `.ss-spread-key`，环画在它对应的色块条上，形状与偏移相同。 */
  .ss-spread.is-actionable:focus-visible,
  .ss-set:has(+ .ss-spread-key:focus-visible) .ss-spread {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  /* 49p：集合面板色块条的键盘 / 读屏入口（`SongSelect.svelte` 里面板后面紧跟的那颗按钮）。它是面板的兄弟，不占位：1×1、剪空，上外边距 −1px 把这 1px 收回去
   * （与前一个面板的下外边距 0 合并得 −1px，与后一个面板的上外边距合并后仍是那个面板自己的间距，所以前后面板的位置不变）；仍可聚焦、读屏可见，不接收指针。
   * 不用 `position: absolute`：`.ss-list` 不是定位祖先，绝对定位的盒不随它滚动，聚焦时浏览器会按一个不动的盒去滚列表。 */
  .ss-spread-key {
    display: block;
    width: 1px;
    height: 1px;
    margin: -1px 0 0;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    background: transparent;
    pointer-events: none;
  }

  /* 49n：悬停时淡入的眼睛（官方 `SpriteIcon`，12 单位见方，`Alpha = 0`；可点且被悬停时 200 ms OutQuint 淡入到 1，否则淡出到 0，`PanelBeatmapSet.SpreadDisplay.cs:85-92,260-266`）。
   * 它在官方的 `FillFlowContainer` 里，`Alpha = 0` 时不在场（`IsPresent` 为假）、不占宽，淡入从悬停那一刻起占位：这里用 `display: none` ↔ `inline-flex` 的离散过渡（`allow-discrete`）
   * 复现——淡出结束才收起占位，悬停时立刻占位、从 `@starting-style` 的 0 淡入。与前一项的间距：集合面板的色块条是 `gap` 1 单位，加 4 单位的左外边距凑成 5；单独成行的 `gap` 本来就是 5。 */
  .ss-spread-eye {
    display: none;
    flex: none;
    align-items: center;
    justify-content: center;
    width: calc(var(--ss-u) * 12);
    height: calc(var(--ss-u) * 12);
    margin-left: calc(var(--ss-u) * 4);
    color: var(--text-primary);
    opacity: 0;
    transition:
      opacity 200ms var(--ease-out-quint, ease-out),
      display 200ms allow-discrete;
  }

  .ss-spread-standalone .ss-spread-eye {
    margin-left: 0;
  }

  .ss-spread.is-actionable:hover .ss-spread-eye {
    display: inline-flex;
    opacity: 1;
  }

  @starting-style {
    .ss-spread.is-actionable:hover .ss-spread-eye {
      opacity: 0;
    }
  }

  /* 字形按 12 单位的宽放进去（FA5 的 eye 是 576 × 512，`Icon` 默认是 1em 高、1.125em 宽，会比 12 单位宽 1.5 单位）。 */
  .ss-spread-eye :global(.icon) {
    display: block;
    width: 100%;
    height: auto;
  }

  /* 43v：难度面板上的本地成绩等级（官方 `PanelLocalRankDisplay`，尺寸 40 × 20、缩放 0.8 = 32 × 16 单位，`PanelBeatmap.cs:122-127`）。没有成绩时元素不渲染，不占位。 */
  .ss-local-rank {
    flex: none;
    width: calc(var(--ss-u) * 32);
    height: calc(var(--ss-u) * 16);
  }

  /* #198：皮肤的 `ranking-*-small`（常见是竖长的图）：高放宽到 24 单位、在 32 宽的格里等比居中，不改变行的排法（本仓选的值，stable 的选歌面板没有对应的格）。 */
  .ss-local-rank:has(:global(.ss-local-rank-skin)) {
    display: grid;
    place-items: center;
    height: calc(var(--ss-u) * 24);
  }

  .ss-local-rank :global(.ss-local-rank-skin) {
    width: 100%;
    height: 100%;
  }

  .ss-row {
    --ss-sh: calc(var(--ss-u) * 72 * var(--shear-factor));
    --ss-diff-text: var(--star-text-dark);
    position: relative;
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 8);
    padding: 0 calc(var(--ss-u) * (16 + var(--ss-panel-reserve, 0))) 0 0;
    border-bottom: 1px solid var(--border-subtle);
    --pl-accent: var(--ss-diff-colour);
    --ss-edge-colour: var(--ss-diff-colour);
    /* 官方的两层：面板底色（星级色，左侧色条 `.ss-diff-icon`）加水平渐变 `diffColour.Opacity(0.25) → 0`（`PanelBeatmap.cs:274-275`）。
     * 渐变在**线性 RGB** 里混（与 `--star-*` 取色同一空间）。
     * 43q：选歌页背景图现在铺在整页后面，行不能再是透明的——官方难度面板自带不透明底（`PanelBeatmap.cs` 的 Background3→4）。
     * 最底层补一层 `--ss-row-base`（= body 的 `--surface-1`），渲染结果与原先「透明行叠在 body 上」逐像素相同，43e 的对比度判据不变。
     * 背景简写会重置 background-color，所以这层只能作为简写的最后一层写在每个状态里。 */
    --ss-row-base: var(--surface-1);
    --ss-diff-gradient: linear-gradient(to right, color-mix(in srgb-linear, var(--ss-diff-colour) 25%, transparent), transparent);
    background: var(--ss-diff-gradient), var(--ss-row-base);
    cursor: pointer;
  }

  /* 集内难度面板高 45：斜切内缩量按它算（排在 `.ss-row` 之后，覆盖 72 的缺省）。 */
  .ss-row.ss-row-in-set { --ss-sh: calc(var(--ss-u) * 45 * var(--shear-factor)); }

  /* 43n：难度面板的三角纹层。`z-index: -1` 落在行自己的层叠上下文里（内联 `transform`）：画在行背景之上、所有内容之下，随行的圆角与 `overflow` 裁剪。 */
  .ss-row-tri {
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    transition: opacity 200ms var(--ease-out-quint);
  }

  /* 102：选中的难度面板上三角纹压到 0.3（官方各状态都是星级色 0.25 → 0 的竖直渐变，`PanelBeatmap.cs:277`，本仓的偏离只在这一处）。
   * 原因：三角纹是描边环，两条环交叉处星级色叠到约 0.44，再被选中层 / 键盘光标层 / 悬停层加亮，文字身后的底亮到浅色字低于 4.5:1；
   * 加色层的强度系数（`--panel-layer-gain`）单独压不住交叉处（合成模型与 73 的真实像素读数见 102 号票的报告）。
   * 显隐跟选中层同一个状态（`data-lit`）、同一组时长：亮起 100 ms、熄灭 200 ms，OutQuint（`Panel.cs:314-318`）。未选中的面板不变。 */
  .ss-row[data-lit='true'] .ss-row-tri {
    opacity: 0.3;
    transition-duration: 100ms;
  }

  /* 星级胶囊与 ruleset 图标的字色取纯黑 / 纯白两档，每个星级取对比度高的那一档（不照官方 `ForStarDifficultyText` 的 6.5 星分界；理由与分界见 `songSelectStarColour.ts` 的 `starTextBand`）。 */
  .ss-row[data-star-band='light'] {
    --ss-diff-text: var(--star-text-light);
  }

  /* 左侧的星级色条同时是 ruleset 图标的底：官方图标就坐在 `backgroundBorder`（星级色）上（`PanelBeatmap.cs:84-91,271-283`）。 */
  .ss-diff-icon {
    flex: none;
    align-self: stretch;
    width: calc(var(--ss-u) * 13);
    /* 左缘色条是 `.ss-edge-bar`（星级色），图标坐在它右边的石墨面上，不再自带一整块星级色底；起点 = 色条在中线高度处的右缘再留 3 单位。 */
    margin-left: calc(var(--ss-sh) * 0.5 + 5px + var(--ss-u) * 3);
    display: grid;
    place-items: center;
    color: var(--text-secondary);
  }

  .ss-diff-icon.is-large {
    width: calc(var(--ss-u) * 19);
  }

  .ss-diff-icon :global(.ruleset-icon) {
    width: calc(var(--ss-u) * 9);
    height: calc(var(--ss-u) * 9);
  }

  .ss-diff-icon.is-large :global(.ruleset-icon) {
    width: calc(var(--ss-u) * 12);
    height: calc(var(--ss-u) * 12);
  }

  /* 102：选中的难度面板不再叠 `--accent` 16% 淡染（43e / 43o 加的，`.ss-row.active` 的背景简写）。那是 43n 之前「选中」唯一的底色标记；
   * 官方选中的面板没有这一层，选中由选中层（星级色加色渐变 + 脉动）、强调色边缘阴影与整块左移表达（`Panel.cs:143-151,286-336`），这几样本仓都已照做。
   * 淡染把文字身后的底再抬亮一档，是选中面板上浅色字低于 4.5:1 的来源之一（读数见 102 号票的报告），所以去掉，选中面板的底与未选中的相同。 */

  /* 46f：筛选栏按钮里的图标（排序方向）与文字之间的间距；图标按字号的 0.9 画（视觉循环第三轮）：实心图标与细字重的文字并排时，原字号下图标比字重重。 */
  .ss-filter-icon {
    display: inline-block;
    font-size: 0.9em;
    margin-right: 0.35em;
  }

  /* 33 段 B：排序方向钮同官方 `ShearedButton` 的 `AutoSizeAxes.X`——按文字定宽、不折行（英文 Ascending、韩文 오름차순 比中文「升序」宽，窄视口下不能被挤成两行）；
   * 行里放不下时由两个下拉收窄。 */
  .ss-order-toggle {
    flex: none;
    white-space: nowrap;
  }

  .ss-row-text {
    flex: 1 1 auto;
    min-width: 0;
    display: grid;
    gap: calc(var(--ss-u) * 2);
  }

  /* 252 / B-13：难度名与谱师名横排（官方 `PanelBeatmap.cs:136-162`：两个文字挨着、面板裁掉溢出）。
   * 原先整行 `nowrap` + 省略号只给最后一个文字（谱师名）留不到位置：长难度名把它整个挤出行外（文字区与官方同宽，长难度名仍会挤掉谱师名）。
   * 现在标题行是 flex 行，难度名与谱师名各自可省略：难度名不参与收缩、只受 `max-width`（行宽 − 60 单位）限制，所以谱师名至少有 60 单位（扣掉 3 的外边距）可见；难度名短时全部露出，剩下的宽度都归谱师名。
   * 官方没有这条收缩规则（官方面板宽，放得下；放不下直接裁）；这里取最简的「给后面的名字留底」。 */
  .ss-row-in-set .ss-row-title {
    display: flex;
    align-items: baseline;
    font-size: calc(var(--ss-u) * 15);
    font-weight: var(--font-weight-semibold, 600);
  }

  .ss-row-variant {
    flex: none;
    margin-right: calc(var(--ss-u) * 4);
  }

  .ss-row-version {
    flex: 0 0 auto;
    min-width: 0;
    max-width: calc(100% - var(--ss-u) * 60);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 谱师名与副行文字坐在星级色渐变与三角纹上（行本身没有不透明底）。`--text-muted`（gray-400）在渐变最浓处只有 3.46:1，低于 43e 的 4.5:1，所以不用它。
   * 104：`--text-secondary`（gray-200，L82%）在三角纹两条描边环交叉落到字下面的最坏相位下，未选中面板上最低只有 3.38:1（静止）/ 3.23:1（悬停）；
   * 改官方的 `Content2`（`PanelBeatmap.cs:160` `authorText.Colour = colourProvider.Content2`；`OverlayColourProvider.cs:37`，= `--ov-content2`，L90%，比 gray-200 亮）。
   * 逐星级、逐状态的最坏点（含三角纹交叉）见 `songSelectRowContrast.test.mts`。 */
  .ss-row-mapper {
    flex: 0 1 auto;
    min-width: 0;
    margin-left: calc(var(--ss-u) * 3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(var(--ss-u) * 12.5);
    font-weight: var(--font-weight-regular, 400);
    color: var(--ov-content2);
  }

  /* 252 / B-N3：单独成行的难度面板（官方 `PanelBeatmapStandalone.cs:104-176`）。四行：标题 18（`:113-116` Heading2 Torus 粗体）、艺术家 14（`:117-121` Caption1，上内边距 −2）、
   * 难度行（`:122-147`：`[键数] ` Body 16 + 难度名 Body 16 + 「mapped by 谱师」Caption1 14，上下内边距各 2）、星级行（`:148-170`）。行距不另加（官方文字盒高 = 字号），
   * 这里 `line-height: 1.15`（省略号的 `overflow: hidden` 会裁掉行盒外的字形，1 太紧；视觉第一轮 1.2 时星级胶囊贴着面板下沿），用负外边距把多出的行距收回：合计（本站字阶：标题 18.5、艺术家 13.5 且只收回 1 单位、难度行 15）≈ 21.3 + 14 + 17.3 + 17 = 69.6 ≤ 面板高 72。 */
  .ss-row-text-standalone {
    gap: 0;
    line-height: 1.15;
  }

  .ss-row-text-standalone .ss-row-title {
    font-size: calc(var(--ss-u) * 18.5);
    font-weight: var(--font-weight-semibold, 600);
  }

  .ss-row-artist {
    margin-top: calc(var(--ss-u) * -1);
    font-size: calc(var(--ss-u) * 13.5);
    font-weight: var(--font-weight-regular, 400);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ss-row-diffline {
    display: flex;
    align-items: baseline;
    font-size: calc(var(--ss-u) * 15);
    font-weight: var(--font-weight-semibold, 600);
  }

  /* 难度行的文字色：难度名与键数是 Body 的默认色（`PanelBeatmapStandalone.cs:122-135` 没设 Colour），只有谱师名取 Content2（`:140-146`）。 */
  .ss-row-diffline .ss-row-variant,
  .ss-row-diffline .ss-row-version {
    color: var(--text-primary);
  }

  .ss-row-title {
    font-size: calc(var(--ss-u) * 18);
    font-weight: var(--font-weight-medium, 500);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* D161：副行是一条 flex 行，星级（胶囊）、星级计数器、色块都 `flex: none`，只有文字那一段可以被省略号截断——1024×768 下星级不再被吃掉。 */
  .ss-row-sub {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 4);
    min-width: 0;
    font-size: calc(var(--ss-u) * 14);
    color: var(--text-muted);
    white-space: nowrap;
  }

  .ss-row-sub-text {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ov-content2); /* 同上 `.ss-row-mapper` */
  }

  /* 星级显示（`StarRatingDisplay` Small，缩放 0.875：胶囊、横向内边距 7、文字 14.4 粗，`StarRatingDisplay.cs:73-115`）。底色 = 星级色，文字取深 / 浅两档。 */
  /* 46f：星号是 `Icon`（star），跟随胶囊或徽章的字色，与数字等高（视觉循环第一轮：0.85em 时比数字矮一截，1.15em 顶到胶囊边）。 */
  .ss-star-icon {
    display: inline-block;
    font-size: 1em;
    margin-left: 0.2em;
  }

  .ss-star-pill {
    flex: none;
    padding: 0 calc(var(--ss-u) * 8);
    border-radius: 0;
    /* 斜切徽标：只裁底，数字与星号保持直立；高 17 单位，顶边内缩 17 × 0.2。 */
    clip-path: polygon(calc(var(--ss-u) * 17 * var(--shear-factor)) 0, 100% 0, calc(100% - var(--ss-u) * 17 * var(--shear-factor)) 100%, 0 100%);
    background: var(--ss-diff-colour);
    color: var(--ss-diff-text);
    font-size: calc(var(--ss-u) * 12.6);
    font-weight: var(--font-weight-bold, 700);
    line-height: calc(var(--ss-u) * 17);
    /* 46d 2b：数字定宽由 FixedWidthText 负责（StarRatingDisplay.cs:133 的 fixedWidth），不再用 tabular-nums；
     * 默认阴影关掉（StarRatingDisplay.cs:134 的 Shadow = false）；字距照官方 Spacing -1.4 对 14.4 字号（:132），即 -0.0972em。 */
    letter-spacing: -0.0972em;
    text-shadow: none;
  }

  .ss-row :global(.star-counter) {
    color: var(--ss-diff-colour);
  }

  /* 43d: these hosts deliberately have no transform/clip-path/isolation/z-index/contain.
   * Only the child decoration is sheared (OsuGame.SHEAR=0.2, DrawInfo applies the negative).
   * LeaderboardPanel's fixed confirmation must remain in the page stacking context. */
  .ss-details {
    /* 120 / B-05：给离场中的页签内容（`tabContentOut`，钉在原位的 `position: absolute`）当包含块。`relative` 不在上面那条禁令里（不建包含块给 fixed、不建层叠上下文）。 */
    position: relative;
    flex: none;
    width: 100%;
    min-width: 0;
    display: grid;
    gap: calc(var(--ss-u) * 4);
    align-content: start;
  }

  /* 43p 返工：排行榜标签下，详情块吃满左列剩下的高度，列表在里面滚动——官方楔形就是这样
     （BeatmapLeaderboardWedge.cs:105,114 的 RelativeSizeAxes = Axes.Both；宿主 SongSelect.cs:407 每帧写
     detailsArea.Height = wedgesContainer.ChildSize.Y - titleWedge.LayoutSize.Y - 4，即「左列高 − 标题楔形 − 4 的间距」，
     BeatmapDetailsArea.cs:38-45 的内容区再是 RelativeSizeAxes.Both + Padding.Top = 35 的 header）。
     此前列表自带 400 单位的高度上限，成绩一多整块就比视口高，把左列顶成可滚动的（终稿 38 px，见 43p-evidence）。
     第三行 minmax(0, 1fr) 是列表那一行；minmax 的下界 0 让它可以被压到比内容小，滚动因此发生在列表自己身上。
     详情标签（不带 is-ranking）保持原样：align-content: start，内容多就照旧滚动整列。 */
  .ss-details.is-ranking {
    flex: 1 1 0;
    min-height: 0;
    align-content: stretch;
    grid-template-rows: auto auto minmax(0, 1fr);
  }

  /* 标题楔形是内容驱动的，不让它被拉伸成整行（否则它的楔形底会一起长高）。 */
  .ss-details.is-ranking .ss-title-wedge {
    align-self: start;
  }

  .ss-title-wedge,
  .ss-metadata-wedge {
    position: relative;
    min-width: 0;
  }

  .ss-wedge-decoration {
    position: absolute;
    inset: 0;
    left: calc(var(--ss-u) * -32);
    border-radius: calc(var(--ss-u) * 10);
    transform: matrix(1, 0, -0.2, 1, 0, 0);
    transform-origin: top right;
    background: linear-gradient(90deg, var(--surface-3) 70%, color-mix(in srgb, var(--surface-3) 60%, transparent));
    box-shadow: inset 0 1px color-mix(in srgb, var(--text-primary) 8%, transparent);
    pointer-events: none;
  }

  .ss-title-content {
    position: relative;
    min-width: 0;
    padding: calc(var(--ss-u) * 12) calc(var(--ss-u) * 20) calc(var(--ss-u) * 4) 0;
    display: grid;
    gap: calc(var(--ss-u) * 4);
  }

  .ss-title-content h2 { margin: 0; min-width: 0; }
  .ss-local-badge { font-size: calc(var(--ss-u) * 14); color: var(--text-secondary); }
  /* 43d R3（leader 第 1 条）：来源值与谱师标签都是 `<button>`，而按钮不继承 font（浏览器把它们
   * 落到 UA 的 `font: 400 13.33px Arial`），所以 1920/2560 宽下左列整体按 `--ss-u` 放大时，
   * 只有这几个按钮还是默认小字。`font: inherit` 让它们跟着宿主（`.ss-metadata-grid` /
   * `.ss-metadata-tags`）走；`.ss-title` / `.ss-artist` 在本条**之后**声明自己的 `font-size` 与
   * `font-weight`（见下方那两行），覆盖顺序仍然成立。 */
  .ss-metadata-link { font: inherit; border: 0; padding: 0; background: none; color: var(--accent-subtle); cursor: pointer; text-align: left; }
  .ss-metadata-link:hover { text-decoration: underline; }
  /* 43d R2（leader 第 4 条）：`还有 N 个 / 收起` 此前是灰底块、字的家族和标签不一致。它是同一族
   * 标签里的一个**按钮**，所以字体字号与 `.ss-metadata-link` 完全一致（继承 `.ss-metadata-tags`
   * 的 `--ss-u * 14`、`--accent-subtle`，见上一条 `color`），只用一圈 1px 细描边把自己从
   * 文字型标签里区分出来，不再铺灰底。圆角与描边色沿用页面既有 token。
   * 43d R3（leader 第 1 条）：删掉这里写死的 `font-size`——它与 `.ss-metadata-link` 的
   * `font: inherit` 是同一件事，留着反而是第二个真相来源。 */
  .ss-tag-more {
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 0 calc(var(--ss-u) * 6);
    background: none;
    color: var(--accent-subtle);
    line-height: 1.4;
  }
  .ss-title, .ss-artist { display: block; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* 官方 `OsuFont.cs:26`：`Style.Title` 是 `GetFont(Typeface.TorusAlternate, size: 32,
     weight: FontWeight.Regular)`——Regular，不是 SemiBold。（下一行 `.ss-artist` 对应
     `:41` 的 `Heading2`，SemiBold 18，保持不变。） */
  .ss-title { font-size: calc(var(--ss-u) * 32); font-weight: 400; color: var(--text-primary); }
  .ss-artist { font-size: calc(var(--ss-u) * 18); font-weight: 600; }
  /* 120 / B-06：统计行（官方 `statisticsFlow`：高 30、间距 2；每项图标 18 + 数值 18 半粗、间距 4、Content2 色；BPM 左外边距 5）。 */
  .ss-title-summary { display: flex; flex-wrap: wrap; align-items: center; gap: calc(var(--ss-u) * 2); min-height: calc(var(--ss-u) * 30); font-size: calc(var(--ss-u) * 18); font-weight: 600; color: var(--text-secondary); }
  .ss-title-stat { display: inline-flex; align-items: center; gap: calc(var(--ss-u) * 4); padding-inline-end: calc(var(--ss-u) * 10); }
  .ss-title-stat-bpm { margin-inline-start: calc(var(--ss-u) * 5); }
  /* 看得见的数值画在伪元素里：`textContent` 只剩读屏用的整句（「长度 00:11」「BPM 60」，与改前的文字一致，存量 spec 按它断言）；伪元素不进 `textContent`，也被 `aria-hidden` 挡在读屏之外。 */
  .ss-title-stat-value::before { content: attr(data-value); }
  .ss-title-stat-icon { width: calc(var(--ss-u) * 18); height: calc(var(--ss-u) * 18); flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  /* 120 / B-06：难度子楔形。宽度与标题楔形相同（官方 `BeatmapTitleWedge.cs:176-177` 左右负边距 = 楔形内容边距），底层是它自己的一层楔形底（同 `.ss-wedge-decoration` 的斜切与圆角，色更深一档：
   * 官方是第二层 `Background5` 叠在标题楔形的底上，`DifficultyDisplay.cs:79`）。 */
  .ss-title-difficulty { position: relative; min-width: 0; display: grid; }
  .ss-title-difficulty-bg { background: linear-gradient(90deg, var(--surface-2) 70%, color-mix(in srgb, var(--surface-2) 70%, transparent)); }
  /* 上行：高 20、上下外边距 5（`DifficultyDisplay.cs:93-96`），星级胶囊、6 的空列、难度名（Body 半粗）+ 谱师（`:98-148`）。 */
  .ss-difficulty-heading { position: relative; display: flex; flex-wrap: wrap; gap: calc(var(--ss-u) * 6); align-items: center; min-height: calc(var(--ss-u) * 20); margin-block: calc(var(--ss-u) * 5); font-size: calc(var(--ss-u) * 16); }
  .ss-difficulty-heading > span { overflow-wrap: anywhere; }
  .ss-difficulty-heading [data-testid='selected-version'] { font-weight: 600; }
  /* 星级胶囊（官方 `StarRatingDisplay` Regular：底 = 星级色、字取深 / 浅两档、粗体、胶囊圆角）。没有星级（未知）时灰底。字距与阴影同面板上的小号胶囊（`StarRatingDisplay.cs:132-134`）。 */
  .ss-star-badge { --ss-diff-colour: var(--surface-5); --ss-diff-text: var(--text-primary); display: inline-flex; align-items: center; padding: 0 calc(var(--ss-u) * 8); border-radius: 999px; background: var(--ss-diff-colour); color: var(--ss-diff-text); font-size: calc(var(--ss-u) * 14.4); font-weight: var(--font-weight-bold, 700); line-height: calc(var(--ss-u) * 20); letter-spacing: -0.0972em; text-shadow: none; }
  .ss-star-badge.is-unknown { letter-spacing: normal; font-weight: 600; }
  .ss-mapper { color: var(--text-secondary); }
  /* 下行：内底 `Background5` 80%、圆角 10 − 边宽、斜切（`DifficultyDisplay.cs:152-170`）；内边距左 = 楔形内容边距、右 20、上下 7.5；物件数在左、难度条在右，中间 30（`:171-196`）。 */
  .ss-difficulty-strip { position: relative; isolation: isolate; display: flex; flex-wrap: wrap; align-items: start; gap: calc(var(--ss-u) * 30); padding: calc(var(--ss-u) * 7.5) calc(var(--ss-u) * 20) calc(var(--ss-u) * 7.5) 0; }
  .ss-difficulty-strip-bg { position: absolute; inset: 0 calc(var(--ss-u) * 2) calc(var(--ss-u) * 2) calc(var(--ss-u) * -32); border-radius: calc(var(--ss-u) * 8); transform: matrix(1, 0, -0.2, 1, 0, 0); transform-origin: top right; background: color-mix(in srgb, var(--surface-1) 80%, transparent); pointer-events: none; z-index: -1; }
  .ss-object-stats { flex: 1; display: flex; flex-wrap: wrap; gap: calc(var(--ss-u) * 8); min-width: calc(var(--ss-u) * 120); font-size: calc(var(--ss-u) * 14); color: var(--text-secondary); }
  .ss-object-stats strong { color: var(--text-primary); }
  .ss-stat-block { display: flex; flex-wrap: wrap; gap: calc(var(--ss-u) * 8); }
  /* 每个读数格最小宽 65 单位（`BeatmapTitleWedge.DifficultyStatisticsDisplay.cs:166`
     的 `Math.Max(65, statisticsFlow.Max(s => s.LabelWidth))`）。 */
  /* `isolation: isolate` 让每个读数格自成层叠上下文：下面两条 `[data-adjust]` 规则里的
     `z-index`（`-1` / `1`）只在格内跟底条比，不会跑去找最近的祖先层叠上下文
     （详情列 / 整页）——否则调整条会沉进标题楔形的底色之下、根本看不见。
     `.ss-stat` 是详情列里的叶子容器，不是 `main` / `.ss-body` / 左列 / `.ss-details` /
     Ranking 宿主 / `.ss-logo-facade` / 确认框的祖先，因此不触碰本页的层叠约束。 */
  .ss-stat { position: relative; isolation: isolate; display: grid; gap: calc(var(--ss-u) * 2); padding-top: calc(var(--ss-u) * 4); min-width: calc(var(--ss-u) * 65); font-size: calc(var(--ss-u) * 14); }
  .ss-stat strong { font-size: calc(var(--ss-u) * 16); }
  /* 层叠结构照 `BeatmapTitleWedge.StatisticDifficulty.cs:71-100,135-193`：**一条**轨道在最底层
     （官方是黑色 `Circle`，`Depth = float.MaxValue`，`:77-85`），其上叠**两个**填充条——底条画**原值**
     占比、强调色；调整条画**调整值**占比，默认不出色（等价于官方把它的 `Colour` 淡到 Transparent），
     宽度同样 300ms OutQuint（`:154-155` 的两次 `ResizeWidthTo(..., 300, Easing.OutQuint)`）。
     ⇒ 轨道只在 `.ss-stat::before` 上画**一次**：`.ss-stat-bar` 自己必须**背景透明**，否则它会带着
     一条不透明的整宽灰轨道去盖住下面那条填充（无 mod 时调整条排在 DOM 后面、层叠在上，正是这么盖的）。
     格内层叠顺序（`.ss-stat` 已是 `isolation: isolate`，所以这几个数字只在格内比较）：
     轨道（-2）< 变难时的调整条（-1）< 底条（auto）< 变易时的调整条（1）。
     填充两端圆角照官方 `CornerRadius = 1f`（`:83,92,100`，三个 `Circle` 都是 `CornerRadius = 1f`），
     所以 `::after` 也带 1u 圆角。 */
  .ss-stat::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: calc(var(--ss-u) * 2);
    background: var(--border-default);
    border-radius: calc(var(--ss-u) * 1);
    z-index: -2;
  }
  .ss-stat-bar { position: absolute; left: 0; right: 0; top: 0; height: calc(var(--ss-u) * 2); }
  .ss-stat-bar::after { content: ''; display: block; height: 100%; width: calc(var(--ss-stat-ratio) * 100%); background: var(--accent); border-radius: calc(var(--ss-u) * 1); transition: width 300ms var(--ease-out-quint); }
  .ss-stat-bar-adjusted::after { background: none; transition: width 300ms var(--ease-out-quint), background-color 300ms var(--ease-out-quint); }

  /* `data-adjust="none"`（原值与调整值相等，包括没挂 mod）在官方是 `:160-167` 的
     `adjustedBar.FadeColour(Transparent)` + `valueText.FadeColour(Color4.White)` + `valueIcon.Hide()`；
     本仓的等价物就是上面 `.ss-stat-bar-adjusted::after { background: none }` 那条——调整条的 `::after`
     透明、不画任何填充，所以能看见的只有底条的强调色填充（两条 `--ss-stat-ratio` 此处相等），
     数值回到 `.ss-stat strong` 的默认文字色、`::after` 三角不生成（两条 `[data-adjust]` 规则都不匹配）。
     这里**不要**给 `.ss-stat` 加 `z-index`：`isolation: isolate` 已经让它自成层叠上下文，
     `-1` / `1` / `-2` 也只在格内比较；再加 `z-index` 是把整格拿去跟外面比，语义完全不同。
     同理**不要**把 `isolation` 加到 `.ss-stat` 的任何祖先上——那会把别的元素一起圈进来。 */

  /* 变难：调整条压到底条**下面**（`ChangeChildDepth(adjustedBar, 1)`）并从透明渐变到红
     （`ColourInfo.GradientHorizontal(Color4.Black, colours.Red1)`），数值转红、右侧加向上
     三角（`FontAwesome.Solid.SortUp`）。`-1` 落在轨道（`::before` 的 `-2`）之上、底条（auto）之下，
     所以红色那截从底条右端**探出来**、叠在灰轨道上可见，而不是被底条自己的轨道盖掉。
     `.ss-stat strong` 的 `position: relative` 让它排在两条填充之上（同为自动层叠时后出现者在上），
     否则数值会被压到底条下面。 */
  .ss-stat[data-adjust='up'] .ss-stat-bar-adjusted { z-index: -1; }
  .ss-stat[data-adjust='up'] .ss-stat-bar-adjusted::after { background: linear-gradient(90deg, transparent, var(--danger)); }
  .ss-stat[data-adjust='up'] strong { position: relative; color: var(--danger); }
  .ss-stat[data-adjust='up'] strong::after {
    content: '';
    display: inline-block;
    width: 0; height: 0;
    margin-left: calc(var(--ss-u) * 2);
    border-left: calc(var(--ss-u) * 4) solid transparent;
    border-right: calc(var(--ss-u) * 4) solid transparent;
    border-bottom: calc(var(--ss-u) * 8) solid currentColor;
  }

  /* 变易：**只有底条**半透明（官方是 `bar.FadeTo(0.5f)`，`:185`），调整条浮到最上层、纯绿；
     数值转绿、加向下三角（`SortDown`）。`opacity: 0.5` 必须排除调整条——它也带 `ss-stat-bar` 类，
     否则绿色调整条被一起调淡，看着发灰。 */
  .ss-stat[data-adjust='down'] .ss-stat-bar:not(.ss-stat-bar-adjusted) { opacity: 0.5; }
  .ss-stat[data-adjust='down'] .ss-stat-bar-adjusted { z-index: 1; }
  .ss-stat[data-adjust='down'] .ss-stat-bar-adjusted::after { background: var(--success); }
  .ss-stat[data-adjust='down'] strong { color: var(--success); }
  .ss-stat[data-adjust='down'] strong::after {
    content: '';
    display: inline-block;
    width: 0; height: 0;
    margin-left: calc(var(--ss-u) * 2);
    border-left: calc(var(--ss-u) * 4) solid transparent;
    border-right: calc(var(--ss-u) * 4) solid transparent;
    border-top: calc(var(--ss-u) * 8) solid currentColor;
  }
  .ss-metadata-wedge { width: 90%; padding: calc(var(--ss-u) * 16) calc(var(--ss-u) * 35) calc(var(--ss-u) * 16) 0; }
  .ss-metadata-grid { position: relative; margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: calc(var(--ss-u) * 10); font-size: calc(var(--ss-u) * 14); }
  .ss-metadata-grid dt { font-weight: 600; color: var(--text-secondary); }
  .ss-metadata-grid dd { margin: 0; overflow-wrap: anywhere; }
  .ss-metadata-tags { position: relative; margin-top: calc(var(--ss-u) * 10); font-size: calc(var(--ss-u) * 14); }
  .ss-tag-list { display: flex; flex-wrap: wrap; gap: calc(var(--ss-u) * 4); padding-top: calc(var(--ss-u) * 4); overflow-wrap: anywhere; }
  .ss-tag-list button { max-width: 100%; overflow-wrap: anywhere; }
  /* 排行榜内容区：错误提示（如果有）+ 面板。面板在它里面吃满剩余高度（官方 header 之下那一块）。 */
  .ss-ranking-content {
    padding-right: var(--ss-edge);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  /* 43d R3（leader 第 2 条）：官方 `BeatmapDetailsArea.Header.cs:49-103` 的那一行——左边
   * `WedgeSelector`（宽 200、高 22、垂直居中），右边 `leaderboardControls`（高 30、横向间距 5、
   * 左内边距 258）。容器自身右内边距 5（`Header.cs:52`）。这一个元素顶替原来 `.ss-tabs` 在
   * `.ss-details` grid 里占的那一格，行数不变。 */
  /* 49g：头部是 `.ss-details`（grid）的子项，网格项的自动最小宽度 = 它的最小内容宽。排序下拉不收缩之后，页签 + 范围标签的文字宽 + 排序 + Selected Mods 合起来
   * 在 1024×768 的 en / ja 下比左列还宽（头部右缘 en 529.9 px、ja 560.5 px，列的可见右缘 512 px），网格轨道被撑宽，最右边的 Selected Mods 被列边裁掉，范围标签也不让位。
   * `min-width: 0` 让头部就是列宽，行里放不下的部分由 `.ss-ranking-scope` 收缩吃掉（brief：「行里放不下时继续由不可交互的范围标签让位」）。 */
  .ss-details-header {
    display: flex;
    align-items: center;
    min-width: 0;
    height: calc(var(--ss-u) * 35);
    padding-right: calc(var(--ss-u) * 5);
  }

  /* 官方左内边距 258 是从 header 左沿量的，`.ss-tabs` 已经占了 200，所以再留 58。
   * 43p 返工：这 58 **不再是 padding，而是下面两个下拉百分比基准的扣除量**（`flex-basis` 里的 `- 58u`）。
   * 官方 `leaderboardControls` 的 `Padding.Left = 258` 只影响子项 `Width = 0.4` 的**基准**（相对内容盒），
   * 不阻止子项溢出到这块内边距里（`FillFlowContainer` 不收缩子项）；之前这里写成真 padding 又给下拉
   * `min-width: 0` + 可收缩，于是 1024×768 下三项合计 > 内容盒时，排序下拉被两头挤成只剩几个字宽
   * （见 43p-evidence 的 official-rules.md「排序控件被挤」一节的推算）。 */
  .ss-ranking-controls {
    flex: 1;
    min-width: 0;
    height: calc(var(--ss-u) * 30);
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: calc(var(--ss-u) * 5);
    padding-left: 0;
    /* 43i：「Selected Mods」开关复用 43f 的斜切控件语言（`.ss-filter-control`），但那组变量定义在
       `.ss-controls` 作用域里、不覆盖详情列。这里把开关用到的三项按同一个官方单位口径重定义一遍
       （官方 `ShearedToggleButton` 在两种场合是同一个控件，高度/字号/圆角同值）。 */
    --ss-filter-control-height: calc(var(--ss-u) * 30); /* ShearedButton.cs 高 30，与 FilterControl 同 */
    --ss-filter-font-size: calc(var(--ss-u) * 14.5);    /* 同筛选栏（官方 16，OsuFont.cs:20） */
    --ss-filter-radius: calc(var(--ss-u) * 7);          /* ShearedButton.cs:20 CORNER_RADIUS */
    --ss-filter-pad: calc(var(--ss-u) * 12);            /* 同筛选栏：本仓自选左右内边距 */
    --ss-filter-skew: calc(var(--shear-angle, 11.31deg) * -1);
  }

  /* 43i：「Selected Mods」开关——官方 `ShearedToggleButton`（`ShearedToggleButton.cs:34-43`）：
     激活时底色换成 `Highlight1`、文字换成 `Background6`（暗色），未激活是 `Background3`/`Content1`。
     这里只做这两档的色差（本仓的斜切形状层在 `.ss-filter-control::before` 上，见那边的注释）。 */
  .ss-ranking-toggle {
    position: relative;
    z-index: 0;
    flex: 0 0 auto;
    white-space: nowrap;
    transition: transform 1000ms var(--ss-elastic);
  }

  /* 斜切按钮按下回弹（`ShearedToggleButton` 继承 `ShearedButton.cs:161-170`）：按下 0.9、2000 ms OutQuint；松开走基础规则的 1000 ms OutElastic。 */
  .ss-ranking-toggle:not(:disabled):active {
    transform: scale(0.9);
    transition: transform 2000ms var(--ease-out-quint);
  }

  .ss-ranking-toggle::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border: 1px solid var(--border-default);
    border-radius: var(--ss-filter-radius);
    background: var(--surface-3);
    transform: skewX(var(--ss-filter-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-ranking-toggle.is-active::before {
    background: var(--accent);
    border-color: var(--accent);
  }

  /* 官方激活态文字是 `Background6`（暗色）；本仓底色是强调色 `--accent`，文字取更暗的一档：
     第 1 轮视觉验证量到 `hsl(260 30% 12%)` 在 `rgb(154,90,226)` 上只有 4.16:1，低于 16px 正文的 4.5:1。 */
  .ss-ranking-toggle.is-active {
    color: hsl(260 30% 5%);
  }

  .ss-ranking-toggle:focus-visible {
    outline: none;
  }

  .ss-ranking-toggle:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 官方两个下拉各占内容盒宽的 0.4（`Header.cs:90,98`），内容盒 = 控件行宽 − `Padding.Left` 258 里属于本行的 58
     （`Header.cs:72`）。基准因此是 `(100% − 58u) × 0.4`，不是 `40%`。
     官方的三项（自适应宽的开关 + 两个 0.4）合计常常超过内容盒，**官方的做法是不收缩、向左溢出**；
     本站在这里分工：排序下拉是唯一可交互的那个，**不收缩**，下限是它自己内容的最大宽度（标签块 + 最宽选项 + 箭头 + 各处内边距，49g）；
     范围标签是不可交互的常量，**它**吃掉不足的那部分（可收缩到 0，`overflow: hidden` 防止文字顶出）。
     49g：下限原先是写死的 96 单位，而斜切下拉不含值的固定部分（两侧内边距 + 标签块 + 值格右内边距 + 箭头）就已约 100 单位，
     落到下限时选中值只剩 0–3 px（33 段 B 在 1024×768 实测约 2 px）。写死任何数都会被别的语言 / 别的字体再次顶破，
     所以交给浏览器按内容算：`min-width: max-content`（下拉里每个选项的文字叠在同一格里占宽，见 `Dropdown.svelte` 的 `.dd-sizer`，
     所以取的就是最宽那一项）。基准 0.4 照旧（`Header.cs:90`），只在基准小于内容宽时由内容宽顶上。 */
  .ss-ranking-sort,
  .ss-ranking-scope {
    flex: 0 1 calc((100% - var(--ss-u) * 58) * 0.4);
    min-width: 0;
    height: 100%;
    font-size: calc(var(--ss-u) * 14);
    color: var(--text-secondary);
  }

  .ss-ranking-sort {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-u) * 6);
    flex-shrink: 0;
    min-width: max-content;
  }

  /* 官方排序下拉本身就是这 0.4 的宽（`Header.cs:90`），共用下拉铺满包装层（46i）。 */
  .ss-ranking-sort :global(.dd) {
    flex: 1 1 auto;
  }

  /* 官方范围下拉在本站没有对应物（无在线排行）。43d R6a（第 8 条）：此前把它画成一个与排序
     下拉同高同宽、带描边圆角的盒子，看着像第二个控件（其实是不可交互的常量）；改成**纯文字
     标签**——无边框、无背景，文字色降到次级一档（`Content2` ≈ `--text-muted`），位置在排序
     控件左侧（43p 返工：官方三项自左向右是 范围 / 排序 / Selected Mods）、宽度仍随 0.4 的基准伸展。 */
  .ss-ranking-scope {
    display: flex;
    align-items: center;
    color: var(--text-muted);
    overflow: hidden;
    white-space: nowrap;
  }

  /* Footer overlays are siblings of the logo, never its ancestors. The backdrop stops
   * above the highest visible footer button so Back remains directly reachable. */
  .ss-footer-panel-backdrop {
    position: fixed;
    top: var(--toolbar-height, 2.5rem);
    bottom: var(--ss-slot-h);
    left: 0;
    right: 0;
    z-index: 39;
    border: 0;
    padding: 0;
    background: rgb(0 0 0 / 0.35);
    /* 43u：官方浮层的暗幕在浮层自己里面（`ShearedOverlayContainer.cs:75-79`），随浮层 400 ms 淡入、500 ms 淡出（`:127-135`、`:152-157`）。 */
    opacity: 0;
    transition: opacity 500ms var(--ease-out-quint);
  }

  .ss-footer-panel-backdrop.is-open {
    opacity: 1;
    transition-duration: 400ms;
  }

  .ss-footer-panel {
    position: fixed;
    left: var(--ss-edge);
    bottom: calc(var(--ss-slot-h) + var(--ss-edge));
    z-index: 40;
    /* 151：高度上限按包含块（`position: fixed`：平时是视口，工具栏不全显时是带变换的屏幕舞台的排版盒，见 `App.svelte` 的 `.screen-fit`）算，不按视口。
     * 舞台被映射时排版盒的高不等于视口高（宽度受限的视口上，工具栏收起时多出 40·s1），用 `100dvh` 会让浮层顶停在工具栏原来的位置之下。 */
    max-height: calc(100% - var(--toolbar-height, 2.5rem) - var(--ss-slot-h) - var(--ss-edge) * 2);
    overflow-y: auto;
    width: min(calc(var(--ss-u) * 760), calc(100vw - var(--ss-edge) * 2));
    padding: calc(var(--ss-u) * 12);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    box-shadow: var(--shadow-lg);
  }

  .ss-footer-panel-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--ss-edge); margin-bottom: calc(var(--ss-u) * 8); }
  .ss-footer-panel-heading h2 { margin: 0; font-size: calc(var(--ss-u) * 18); }
  /* 43j（D171）：Options 弹层。外框 / 间距 / 标题块 / 动作按钮的官方出处与数值见下面「43j 官方 file:line 规则表」（Options 各行）。
     宽 = 动作按钮 265 + 左右内边距各 5（`Popover.cs:51,174`）+ 1px 描边；位置 = 第 3 槽的左缘，随 Mods 按钮被 Unranked 徽标拉宽而右移（`--ss-mods-extra`）。 */
  .ss-options-panel {
    left: min(calc(var(--ss-slot-x0) + var(--ss-slot-step) * 2 + var(--ss-mods-extra, 0px)), calc(100vw - var(--ss-u) * 275 - 2px - var(--ss-edge)));
    width: min(calc(var(--ss-u) * 275 + 2px), calc(100vw - var(--ss-edge) * 2));
    padding: calc(var(--ss-u) * 5);
    display: grid;
    gap: calc(var(--ss-u) * 3);
    /* 43u（D173）：官方 `OsuPopover.PopOut`（`OsuPopover.cs:68-71`）：缩到 0.7 用 500 ms OutQuint，同时 250 ms OutQuint 淡出；`PopIn`（`:59-62`）：缩放回 1 用 500 ms OutElasticHalf，同时 250 ms OutQuint 淡入。
       缩放的原点 = 弹层贴着的那一点（官方弹层以目标按钮的上沿中点为锚）：本弹层左缘对齐第 3 槽，所以取「下沿、距左 58 单位（按钮宽的一半）」。 */
    transform-origin: calc(var(--ss-u) * 58) 100%;
    transform: scale(0.7);
    opacity: 0;
    transition: transform 500ms var(--ease-out-quint), opacity 250ms var(--ease-out-quint);
  }
  /* OutElasticHalf 画不成三次贝塞尔（会过冲），按官方公式（`DefaultEasingFunction.cs:129-130`）取 48 段写成 `linear()`：串由脚本里的 `linearEasingCss(outElasticHalf, 48)` 生成，经 `--ss-elastic-half` 传进来。
     打开后 `transform: none`（不是 `scale(1)`）：静息时不留包含块是这个文件对浮层的一贯要求。 */
  .ss-options-panel.is-open {
    transform: none;
    opacity: 1;
    transition: transform 500ms var(--ss-elastic-half), opacity 250ms var(--ease-out-quint);
  }
  .ss-options-panel .ss-footer-panel-heading { margin: 0; padding: 0 calc(var(--ss-u) * 10); }
  .ss-options-label { display: grid; margin: 0; padding: calc(var(--ss-u) * 10); overflow-wrap: anywhere; color: var(--text-primary); }
  .ss-options-label-head { font-size: calc(var(--ss-u) * 16); font-weight: 600; line-height: 1.25; }
  .ss-options-label-context { font-size: calc(var(--ss-u) * 13); color: var(--text-muted); line-height: 1.25; }
  .ss-options-action { position: relative; display: flex; align-items: center; box-sizing: border-box; width: 100%; height: calc(var(--ss-u) * 50); margin: 0; padding: 0 calc(var(--ss-u) * 10) 0 calc(var(--ss-u) * 40); border: 0; border-radius: calc(var(--ss-u) * 10); background: var(--surface-3); color: var(--text-primary); font: inherit; font-size: calc(var(--ss-u) * 16); line-height: 1.25; text-align: left; cursor: pointer; transition: transform 1000ms var(--ss-elastic); }
  /* 43u（D173）：官方 `OsuButton` 的反馈（`OsuButton.cs:132-176`），本仓动作按钮套同一组参数：
     - 悬停（`OnHover`，`:148-155`）：高光层先 40 ms 到 0.2、再 800 ms 到 0.1（`HoverLayerFinalAlpha`，`:146`），均 OutQuint；离开（`OnHoverLost`，`:158-162`）800 ms OutQuint 淡出：由脚本里的 `optionsButtonFeedback` 用 Web Animations 驱动 `::before` 的 `opacity`（理由见那里）；
     - 按下（`OnMouseDown`，`:166-169`）：缩到 0.9，4000 ms OutQuint；松开（`OnMouseUp`，`:171-175`）：1000 ms OutElastic 弹回（`transition` 里的 `--ss-elastic`：`linearEasingCss(outElastic, 64)` 生成的 `linear()`，64 段，公式 `DefaultEasingFunction.cs:126-127`）；
     - 点击（`OnClick`，`:136-142`）：可用的按钮 `flashLayer.FadeOutFromOne(800, OutQuint)`，闪光层是白 50%（`:104-109`）-> `.is-flash::after`，由 `optionsButtonFeedback` 在点击时重启。
     官方高光层是加法混合的白（`:93-99`）；这里用 `plus-lighter`。原先的「悬停换底色」去掉：官方没有。 */
  .ss-options-action::before,
  .ss-options-action::after { content: ''; position: absolute; inset: 0; border-radius: inherit; background: #fff; mix-blend-mode: plus-lighter; opacity: 0; pointer-events: none; }
  .ss-options-action:not(:disabled):active { transform: scale(0.9); transition: transform 4000ms var(--ease-out-quint); }
  .ss-options-action:global(.is-flash)::after { animation: ss-options-flash 800ms var(--ease-out-quint) both; }
  @keyframes ss-options-flash {
    from { opacity: 0.5; }
    to { opacity: 0; }
  }
  /* 46a：全局默认环往外 2px，而按钮之间只隔 3 单位、浮层内边距 5 单位——外环会被下一颗按钮的底色盖掉一半。内嵌 2px，粗细与颜色仍取全局值。 */
  .ss-options-action:focus-visible { outline-offset: -2px; }
  .ss-options-action:disabled { color: var(--text-muted); cursor: not-allowed; }
  .ss-options-action-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ss-options-icon { position: absolute; left: calc(var(--ss-u) * 15); top: 50%; width: calc(var(--ss-u) * 17); height: calc(var(--ss-u) * 17); margin-top: calc(var(--ss-u) * -8.5); fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .ss-options-icon-fill { fill: currentColor; }
  /* 破坏性动作（删除整份谱面集、隐藏）的文字与图标用红：官方 `OptionButton.TextColour = colours.Red1`（`Popover.cs:65,87`；`SpriteText` 与图标同色，`:178-190`），
     我方用自己的红令牌 `--danger`（SPEC §0：只照颜色角色，不抄官方 hex）。
     原值 → 新值：`--danger-subtle`（hsl(350 70% 90%)，近白）→ `--danger`。理由：近白的粉在 `--surface-3` 上与普通动作的白字分不开，等于没有「破坏性」这一角色（leader 追加，第三阶段）。
     禁用态：官方 `OsuButton` 禁用时整颗按钮 `FadeColour(Color4.Gray)`（`OsuButton.cs:132-136`），即颜色 × 0.5，红字变暗红而不是变灰；
     所以禁用的破坏性动作 = `--danger` 与黑 1:1 混合（× 0.5），不走普通动作的 `--text-muted`。 */
  .ss-options-danger { color: var(--danger); }
  .ss-options-danger:disabled { color: color-mix(in srgb, var(--danger) 50%, black); }
  /* 43j 第三阶段：官方「当前难度」里开始与标记之间的间隔（`SoloSongSelect.cs:68` `OsuMenuItemSpacer`，`Popover.cs:77-83` 转成 `Height = 10` 的空容器；
     它与前后两个兄弟之间各有 3 的流式间距，所以按钮之间实际隔 16）。不是按钮，数字键序号不数它。 */
  .ss-options-spacer { height: calc(var(--ss-u) * 10); }
  /* 页脚返回钮（原 `.ss-footer-back`）的样式搬进共享组件 `src/shell/ScreenBackButton.svelte`（16b S4），过渡屏用同一个。 */
  .ss-footer-button:disabled { color: var(--text-muted); cursor: not-allowed; }

/* ============================================================================
   * 43j 官方 file:line 规则表（`../ppy-osu-ref/osu` @ `pinned-b11b274d`）——Mods 浮层内部的控件语言（观感 parity：照结构不照像素）
   *
   * **表里所有长度的单位是选歌页单位 u，不是 px**（理由同 43f 那张表）：CSS 一律写成 `calc(var(--ss-mod-u) * N)`，
   * `--ss-mod-u` = `var(--ss-u, 1px)`——`<main>` 上有 `--ss-u` 时随两层缩放，没有时（面板被搬到选歌页之外）退回 1px，面板外不变，
   * 与 `LeaderboardPanel.svelte` 的 `--u: var(--ss-u, 1px)` 同一做法。保留 px 的只有两类，都不是官方尺寸：1px 发丝线（面板外框、
   * 搜索框 / 按钮的细描边）与 2px 焦点环（无障碍标记）。斜切是角度（`OsuGame.SHEAR` 无量纲），不随 u 变。
   *
   * | 控件 | file:line | 尺寸 / 字号 / 间距 | 本仓落法 |
   * | --- | --- | --- | --- |
   * | 卡片高 / 圆角 / 边框 | `Overlays/Mods/ModSelectPanel.cs:46,47,86-87` `CORNER_RADIUS = 7`、`HEIGHT = 42`、`Content.BorderThickness = 2` | 42 / 7 / 2 | `.ss-mod-chip` 高 50（偏离：官方 42 放不下 Manrope + Noto Sans SC 的两行字，见 `--ss-mod-card-h`）、形状层圆角 7、边框 2 |
   * | 卡片斜切 | `ModSelectPanel.cs:89` `Shear = OsuGame.SHEAR`；标题 / 说明反向 `:130,141` | +0.2，正文正立 | 形状层 `::before` 斜切（43f 的做法），文字不变换 |
   * | 开关区宽（待机 / 展开） | `ModPanel.cs:23-24` `IdleSwitchWidth = 54`、`ExpandedSwitchWidth = 70`；`ModSelectPanel.cs:251` 选中即展开 | 54 → 70 | `.ss-mod-chip-switch` 宽 54 → 选中 70；官方放图标（`ModPanel.cs:35-42` `ModSwitchSmall`，图标属 `ppy.osu.Game.Resources` 不可抄），本仓放缩写 18 号粗体 |
   * | 按下 | `ModSelectPanel.cs:266-270` 宽度取待机与展开的中点、时长 ×4 | 62、600ms | `.ss-mod-chip:active` 宽 62、600ms |
   * | 文字区内边距 | `ModSelectPanel.cs:118-122` `Horizontal = 17.5`、`Vertical = 4`；主内容右留 `CORNER_RADIUS`（`:275-279`） | 17.5 / 4 / 右 7 | 同 |
   * | 标题 | `ModSelectPanel.cs:128` `TorusAlternate 18 SemiBold`，`:126` 截断 | 18 / 600 | `.ss-mod-chip-name`，单行截断；本站取 15.5 / 600、行高 1.3，右边给热键留 34 单位（偏离：官方 18 配 42 高的卡） |
   * | 说明行 | `ModSelectPanel.cs:139` `Default 12`，`:137` 截断 | 12 | 本仓没有官方描述串，不造 |
   * | 配色角色（未选 / 选中） | `ModSelectPanel.cs:53-55` 背景 `Background3` / `Accent.Darken(0.3)`、前景 `Background2` / `Accent`、文字 白 / `Background6` | — | `--ss-mod-bg` / `--ss-mod-fg` / `--ss-mod-text` 三个角色；强调色按 mod 类型（官方 `colours.ForModType`，`ModPanel.cs:53`）；色值本仓自选（SPEC §0） |
   * | 悬停 / 过渡 | `ModSelectPanel.cs:57,258-263,272-281` 过渡 150ms OutQuint；悬停 `Lighten(0.1)`；边框 = 背景→前景竖向渐变 | 150ms | `color-mix` 提亮 10%；渐变边框做成「上缘背景色、下缘前景色」的分边着色（2 单位宽，看不出差别） |
   * | 卡片间距 / 列内边距 | `ModSelectColumn.cs:169-170` `Spacing = (0, 7)`、`Padding = 7` | 7 | `.ss-mod-chips` 与 `.ss-mod-panel` 的 gap / padding 取 7 |
   * | 搜索框 | `Graphics/UserInterface/ShearedSearchTextBox.cs:54-57,21` `Height = 42`、`Shear`、`corner_radius = 7`；`:147` 键入字符 20 SemiBold；`:118` 占位 = `FontSize` = 文字区高的一半 = 21 | 42 / 7 / 20 / 21 | `.ss-mod-search-box`（包装层挂形状）+ 内部 `<input>`；占位 21 |
   * | 按钮（关闭） | `Graphics/UserInterface/ShearedButton.cs:19-20,88,112` `DEFAULT_HEIGHT = 50`（选歌页实例覆写 30，`Screens/Select/FilterControl.cs:164`）、`CORNER_RADIUS = 7`、`Shear` | 30 / 7 | `.ss-sheared-button` 高 30、字号 16（同 43f 裁定：同一行一个字号，官方按钮 17 差 1px 属像素级） |
   * | 热键风格下拉 | `Graphics/UserInterfaceV2/ShearedDropdown.cs:116-118,154,156,176` 头高 30、值文字 16、圆角 7 | 30 / 16 / 7 | 共用下拉的 sheared 形态（46i：标签块「热键风格」+ 值文字 + ChevronDown 10） |
   * | Ranked / Unranked 文字 | `Overlays/Mods/RankingInformationDisplay.cs:82` `Default 17 SemiBold`；`:136-153` 文字与颜色过渡 200ms OutQuint：Ranked = 白字 + `Background3` 底，Unranked = `Background5` 字 + `Orange1` 底；`:157-163` 变化时闪一下（加法层 0 → 0.15 用 60ms，再 500ms 淡出） | 17 / 200ms / 560ms | `.ss-mod-ranking`（43u 起在页脚内容里，不在浮层主体里）；Unranked 底取本仓 `--warning`（官方 Orange 的我方对应色）、字取 `--surface-1`；闪光用白层 `opacity` 关键帧 |
   * | 页脚内容的位置与显示 | `ModSelectFooterContent.cs:49-52,69-90` 左：「全部取消」（200 宽、页脚按钮流内边距 20）；右：排名信息与谱面属性显示，右外边距 20、间距 (30, 10)；`ScreenFooter.cs:94-101` 内容区 = 页脚网格第二列，`Y = -12`；`ModSelectFooterContent.cs:171-181` 显示 400ms OutQuint、隐藏 200ms OutQuint 上移 20；`ScreenFooter.cs:282` 页脚按钮被藏之后 60ms 才 `Show()` | 20 / 30 / 10 / 12 / 400 / 200 / 60 | `.ss-footer-content`（`left` = Mods 按钮右缘，`bottom` = 页脚下沿之上 12u）；`.ss-footer-info` 并排 `row-reverse`、叠放 `column-reverse`；显示延迟由 `setFooterPanel` 的计时器给 |
   * | 叠放判据 | `ModSelectFooterContent.cs:142-163`：最后一个按钮右缘 > 内容区右缘 − 640 ⇒ 叠放（写死的投影线，不取展开后的实际宽度）；折叠只在 `Alpha == 1` 之后才更新 | 640 | `modFooterContent.ts` 的 `displaysStackedVertically`（`STACK_PROJECTION_UNITS`）；脚本里 `footerStacked` 按几何算、`modsFooterVisible`（淡入的 `transitionend`）之后才更新 `attributesCollapsed` |
   * | 谱面属性显示 | `BeatmapAttributesDisplay.cs:38,76,114-118,155-157,179-182,219-231`：默认折叠；悬停 / 不折叠时右半 250ms OutQuint 淡入；BPM = `RoundBPM(谱面 BPM, 速率)`、`0 BPM` 格式、滚动 250ms；右半逐项 `VerticalAttributeDisplay`（宽 42、标签 20 粗） | 250ms / 75 / 42 | `.ss-mod-attributes` 的 `.is-expanded` 类、右半 `grid-template-columns` 与 `opacity` 并行过渡；`rollingNumber.ts` 做滚动 |
   * | 盒子外形 | `ModFooterInformationDisplay.cs:36-44` 高 `ShearedButton.DEFAULT_HEIGHT = 50`、圆角 7、边框 2、`Shear` | 50 / 7 / 2 | 同 |
   * | Unranked 徽标 | `Screens/Select/FooterButtonMods.cs:397-431` 左边距 `BUTTON_WIDTH + 5`、`Y = -5`、高 30、圆角 10、`Orange2` 底、白边 2、文字 `UNRANKED` Torus 14 Bold 黑、左右各 15；`:214-250` 三态 240ms OutQuint | 30 / 10 / 2 / 14 / 15 | `.ss-footer-unranked-badge` |
   * | Mods 按钮随徽标拉宽 | `Screens/Select/FooterButtonMods.cs:225-252` 有 mod 且任一不 Ranked ⇒ `ResizeWidthTo(BUTTON_WIDTH + 5 + unrankedBadge.DrawWidth, 240, OutQuint)`；全 Ranked ⇒ 立即 `ResizeWidthTo(BUTTON_WIDTH)`；没有 mod ⇒ `Delay(240)` 后再缩回；后两个按钮在流式排布里右移同样的距离（`Screens/Footer/ScreenFooter.cs:103-111` `Spacing = (7, 0)`） | 增量 = 5 + 徽标宽；240ms OutQuint；缩回延迟 240ms | `.ss-footer-button-mods` 宽 + `.ss-footer-button` 的 `left` 同时过渡；`.is-mods-none` 加 240ms 延迟。官方只有「没有 mod」这一支带延迟，没有「浮层是否打开」的分支 |
   * | Options 弹层外框 | `Graphics/UserInterfaceV2/OsuPopover.cs:35-46`（本弹层 `Popover.cs:51` 把内容内边距覆写为 5）：圆角 `:38` 10、阴影 偏移(0,2) 半径 5 黑 30%（`:40-46`） | 内边距 5 / 圆角 10 | `.ss-options-panel`：内边距 5、圆角 10（沿用 `.ss-footer-panel`）；阴影沿用页脚浮层的 `--shadow-lg`（不逐值照抄，像素级） |
   * | Options 动作间距 | `Popover.cs:53-58` `buttonFlow` 竖排、`Spacing = 3` | 3 | `.ss-options-panel` grid gap 3 |
   * | Options 标题块 | `Popover.cs:104-126` 内边距 `:110` 10；标题 `Default` 半粗（`:113`，16）；上下文行字号 `:121` 13、颜色 `ColourProvider.Content2` | 10 / 16 / 13 | `.ss-options-label`：内边距 10、头 16 半粗、上下文 13（`--text-muted`）。三个标题（通用 / 所有难度 / 当前难度）与官方一致，分组与顺序见下一行（第三阶段订正：第二阶段只放了两个标题，把「删除整份谱面集」排到了「当前难度」下面，等于把整组删除标成了当前难度的动作） |
   * | Options 分组 / 顺序 / 上下文 | `Popover.cs:60-67`、`SoloSongSelect.cs:63-95`：「通用」（`:60`，官方放「管理收藏」，本仓放「导入 .osz」「导入文件夹」）→「所有难度」（`:64`，上下文 = `beatmap.BeatmapSet.ToString()` = 谱面集显示名「艺术家 - 标题 (谱师)」，出处链 `BeatmapSetInfo.cs:99` → `ModelExtensions.cs:51-52` → `BeatmapMetadataInfoExtensions.cs:57-64`；只有「删除整份谱面集」）→「当前难度」（`:67`，上下文 = `beatmap.DifficultyName`；开始、10 单位间隔、标记已 / 未游玩、清空成绩、隐藏） | — | `<p class="ss-options-label">` 三块，DOM 顺序同官方；上下文由 `optionsPanelModel.ts` 的 `setDisplayTitle` 与 `diff.version` 给。官方的「编辑」「详情 / 复制链接」「收藏」子菜单本仓没有，不加。「清空成绩」总是列出且可点、「隐藏」只在 `CanHide` 时列出（`SoloSongSelect.cs:88,93-94`，43u 起；D174） |
   * | Options 间隔 | `SoloSongSelect.cs:68` `OsuMenuItemSpacer`；`Popover.cs:77-83` 转成 `RelativeSizeAxes = X`、`Height = 10` 的空容器，流式间距 3 在它两侧各留一份 | 10（按钮间实际 16） | `.ss-options-spacer` 高 10u，夹在「开始」与「标记」之间；父网格 gap 3u |
   * | Options 数字键 | `Popover.cs:146-164`：Ctrl 不处理（`:149`）、按键重复不处理（`:151`）、`Number1`..`Number9` 触发第 N 个 `OptionButton`（`:155` 只数按钮，标题与间隔不数）；找不到第 N 个按钮不吃按键（`:157-162`） | 1–9 | `handleFooterHotkey` 的一个分支 + `optionsPanelModel.ts` 的 `optionsActionIndexForKey`（按 `event.code` 的 `Digit1..9` 判，对应主键盘数字行；小键盘不在官方范围）；禁用的按钮占序号、被点到时无操作 |
   * | Mods 浮层的滚动结构 | `ModSelectOverlay.cs:183-189` 搜索框在列上方（`aboveColumnsContent`）不随列滚动；`ModSelectColumn.cs:160-165` 每列自己纵向滚动；Ranked / Unranked 在浮层页脚 `ModSelectFooterContent`，也不滚 | — | `.ss-mod-window` 纵向 flex、自己不滚；标题行、热键风格行、搜索框固定（Ranked 盒 43u 起在页脚内容里）；只有 `.ss-mod-chips-scroll`（包着卡片网格）滚动。没有溢出时版面与第二阶段的读数一致（面板由 grid 改成纵向 flex，行间距同为 7u） |
   * | Options 动作按钮 | `Popover.cs:174` 尺寸 265×50；`:181` 圆角 10；`:187-188` 图标 17、`X = 15`；`:199` 文字 `X = 40`；文字 `OsuSpriteText` 默认字号 16（`:194-200`，`OsuFont.cs:20`）；底色 `Background3`（`:134`）；破坏性 ⇒ `Red1`（`:65,87`，`SoloSongSelect.cs:94` 的「隐藏」是 Destructive，`:88` 的「清空成绩」是 Standard） | 50 / 10 / 17 / 15 / 40 / 16 | `.ss-options-action`：高 50、圆角 10、字号 16、文字左内边距 40、图标 17 在 15 处；删除与隐藏的文字 / 图标走 `--danger`（官方 `Red1` 的我方对应，只照颜色角色） |
   * | Options 破坏性动作的禁用态 | `OsuButton.cs:132-136` 禁用时整颗按钮 `FadeColour(Color4.Gray)`（颜色 × 0.5）；`Red1` 字因此变暗红 | 红 × 0.5 | `.ss-options-danger:disabled`：`--danger` 与黑 1:1 混合；普通动作的禁用仍是 `--text-muted` |
   * | Options 弹层与动作按钮的动效 | `OsuPopover.cs:59-71` 打开：缩放回 1 用 500ms OutElasticHalf + 250ms OutQuint 淡入；收起：缩到 0.7 用 500ms OutQuint + 250ms OutQuint 淡出；`OsuButton.cs:132-176` 悬停高光层 40ms 到 0.2 再 800ms 到 0.1、离开 800ms 淡出、按下缩到 0.9（4000ms OutQuint）、松开 1000ms OutElastic 弹回、点击闪光 800ms OutQuint | 500 / 250 / 0.7 / 40 / 800 / 0.9 / 4000 / 1000 | 43u（D173）：`.ss-options-panel` 的 `transform` / `opacity` 过渡（`linear()` 写的 OutElasticHalf，由 `officialEasing.ts` 的 `linearEasingCss` 在脚本里生成）；`.ss-options-action` 的 `::before`（高光）、`::after`（闪光）与 `:active` 缩放 |
   * | logo 淡出 | `Screens/Select/SongSelect.cs:393-399` Mods 浮层可见 ⇒ `logo.FadeTo(0, 200, OutQuint)`，关闭 ⇒ 回 1 | 200ms OutQuint | 共享层的 `dimmed` 补间（`sharedLogo/logoLayer.ts`，不透明度写在球与频谱环上，不写包裹层） |
   *
   * 本仓浮层与官方全屏 `ModSelectOverlay` 的差异（逐条理由）：
   *   · 保持页脚浮层，不改成全屏覆盖（43d 范围锁，票面「官方」一节明令）；因此没有官方的按类型分列（`ModSelectOverlay.cs:330-334` 五列、
   *     `ModSelectColumn.cs:67` 宽 320、列头 42 高），卡片在浮层里自适应铺成网格；强调色仍按 mod 类型区分。
   *   · 没有 `ModCustomisationPanel`（`ModSelectOverlay.cs:194-200`）：mod 设置模型属 22i。官方浮层页脚的「全部取消」（`DeselectAllModsButton`，
   *     `ModSelectFooterContent.cs:166-169`；没有 `SelectAll`）43u 起在页脚内容里；右键页脚 Mods 按钮取消全部仍是本仓的另一个入口（`FooterButtonMods.cs:199-205`）。
   *   · 打开 / 关闭动效（列从上下飞入 `ModSelectOverlay.cs:479-537`）43u 起做了：一个 mod 类型 = 一列（`modOverlayMotion.ts`），时序与缓动照官方，见 `.ss-mod-window` 一带的注释。
   *   · 官方 Unranked 徽标出现时把页脚按钮拉宽、后面的按钮右移（`FooterButtonMods.cs:225-252`）：本仓照做（leader 裁定 2026-10-15 第 3 条；
     43d 的「三槽」定的是有哪几个按钮与基准几何，不禁止拉宽）。
   * ========================================================================== */
  /* 两个页脚浮层（Mods / Options）共用的一组：u、斜切按钮（30 高、圆角 7、16 号字）。 */
  .ss-footer-panel {
    --ss-mod-u: var(--ss-u, 1px);
    --ss-mod-radius: var(--radius-xs);                     /* 官方 7 单位（ModSelectPanel.cs:46；ShearedButton.cs:20；ShearedSearchTextBox.cs:21）；本站圆角阶梯：卡片、按钮、预设列、面板同取 4px，外框取 6px */
    --ss-mod-control-h: calc(var(--ss-mod-u) * 30);        /* FilterControl.cs:164 */
    --ss-mod-control-font: calc(var(--ss-mod-u) * 16);     /* 43f 裁定：同一行一个字号 16 */
    --ss-mod-control-pad: calc(var(--ss-mod-u) * 12);      /* 本仓自选，与 43f 的 `--ss-filter-pad` 同值 */
    --ss-mod-skew: calc(var(--shear-angle, 11.31deg) * -1);  /* 同 43f：负号 = 竖边呈「/」 */
  }

  .ss-mod-window {
    --ss-mod-gap: calc(var(--ss-mod-u) * 7);               /* ModSelectColumn.cs:169-170 */
    --ss-mod-card-h: calc(var(--ss-mod-u) * 50);           /* 官方 42（ModSelectPanel.cs:47）放不下 Manrope + Noto Sans SC 的两行字，本站加高到 50：边框 2×2 + 内边距 3×2 + 标题 20 + 间距 2.5 + 说明 15.6 = 48.1 */
    --ss-mod-card-border: calc(var(--ss-mod-u) * 2);       /* ModSelectPanel.cs:87 */
    --ss-mod-switch-idle: calc(var(--ss-mod-u) * 54);      /* ModPanel.cs:23 */
    --ss-mod-switch-active: calc(var(--ss-mod-u) * 70);    /* ModPanel.cs:24 */
    --ss-mod-switch-down: calc(var(--ss-mod-u) * 62);      /* ModSelectPanel.cs:268：(54 + 70) / 2 */
    --ss-mod-title-size: calc(var(--ss-mod-u) * 15.5);     /* 官方 18（ModSelectPanel.cs:128）；本站卡片字阶：标题 15.5 / 600、说明 12 / 400，行高 1.3，两行相隔 2.5 */
    --ss-mod-desc-size: calc(var(--ss-mod-u) * 12);        /* ModSelectPanel.cs:139 */
    --ss-mod-text-pad-x: calc(var(--ss-mod-u) * 17.5);     /* ModSelectPanel.cs:120 */
    --ss-mod-text-pad-y: calc(var(--ss-mod-u) * 3);        /* 官方 4（ModSelectPanel.cs:121），让出 2 单位给行高 */
    --ss-mod-search-h: calc(var(--ss-mod-u) * 42);         /* ShearedSearchTextBox.cs:54 */
    --ss-mod-search-text: calc(var(--ss-mod-u) * 20);      /* ShearedSearchTextBox.cs:147 */
    --ss-mod-search-placeholder: calc(var(--ss-mod-search-h) * 0.5);  /* :118 FontSize = 文字区高的一半 = 21 */
  }

  /* 43j 第三阶段（leader 裁定 2026-10-15「审第二阶段报告后」第 3 条）：滚动结构照官方（`ModSelectOverlay.cs:183-189` 搜索框在列上方不随列滚动、
     `ModSelectColumn.cs:160-165` 列自己纵向滚动、Ranked / Unranked 在浮层页脚）。43d 的 `.ss-footer-panel { overflow-y: auto }` 让整个浮层滚动，
     mania 的卡片多、会溢出，滚到底时标题、关闭钮、搜索框都滚出可视区。这里把浮层改成纵向 flex、自己不滚（`overflow: hidden`），
     高度上限仍是 `.ss-footer-panel` 的 `max-height`；溢出时只有 `.ss-mod-chips-scroll`（卡片网格的外层）收缩并滚动。 */
  .ss-mod-window {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    /* 43u（D172）：浮层底边让出页脚（官方 `ShearedOverlayContainer.cs:98`：主区域下内边距 = 页脚高 + 14），页脚画在浮层之上。本仓的页脚上方还有摘要条（Mods 按钮顶边之上 5、高 30）与 Unranked 徽标，
       它们在浮层打开时要一直可见（官方它们画在浮层之上，几何上互相重叠；本站让浮层底边整体抬到它们上沿之上，几何上不重叠，用例才能不靠截图断言）。 */
    bottom: calc(var(--ss-slot-h) + var(--ss-u) * 35 + var(--ss-edge));
    max-height: calc(100% - var(--toolbar-height, 2.5rem) - var(--ss-slot-h) - var(--ss-u) * 35 - var(--ss-edge) * 2); /* 151：按包含块，同 `.ss-footer-panel` */
    /* 43u（D173）：整个浮层 400 ms OutQuint 淡入、500 ms 淡出（`ShearedOverlayContainer.cs:127-135`、`:152-157`）。 */
    opacity: 0;
    transition: opacity 500ms var(--ease-out-quint), width 200ms var(--ease-out-quint);
  }

  .ss-mod-window.is-open {
    opacity: 1;
    transition: opacity 400ms var(--ease-out-quint), width 200ms var(--ease-out-quint);
  }

  /* 22j：预设列是 Mods 浮层的第一列（官方 `ModSelectOverlay.cs:322-328`），宽 320，没有预设时收窄到 200（`ModPresetColumn.cs:32,77-79`，200 ms OutQuint）。
     本站的浮层宽是固定的 760 单位，卡片网格要保住原来的宽度（它在 2 列自适应的边缘），所以浮层整体加宽「列宽 + 与网格的间距 14」（网格左缘到列右缘留 14：
     卡片斜切后左下角往左探出 8.4 单位），窄视口里仍封顶到视口宽。列宽与 `ModPresetColumn.svelte` 的 `.mp-col` 同值。 */
  .ss-mod-window { width: min(calc(var(--ss-u) * (760 + 320 + 14)), calc(100vw - var(--ss-edge) * 2)); }
  .ss-mod-window[data-has-presets='false'] { width: min(calc(var(--ss-u) * (760 + 200 + 14)), calc(100vw - var(--ss-edge) * 2)); }

  /* 43u（D173）：Mods 浮层的进出场，官方 `ModSelectOverlay.PopIn`（`:479-537`）/ `PopOut`（`:539-577`）。官方是五个按类型分的列，本站是卡片网格，没有列：
     **一个 mod 类型 = 一列**，同类型的卡片共用序号、延迟与方向（`modOverlayMotion.ts`：序号只数有可见卡片的列，偶数序号从上方、奇数从下方，每列晚 30 ms）。
     49c：官方第一列是预设列（`:322-328`），它不是 `ModColumn`、不会被过滤，占序号 0（从上方进、无延迟，`ModPresetColumn.svelte` 的 `.mp-col`）；类型列从序号 1 起
     （第一个类型列延迟 30 ms、从下方进），声音同序号。
     - 进入（`:481-533`）：每列 400 ms OutQuint 从 +-700 单位移到 0 并淡入，延迟 = 序号 x 30 ms；浮层上方内容（搜索框、设置行）400 ms OutQuint 淡入并移到 0（`:483-486`）；页眉 400 ms OutQuint 移到 0（`ShearedOverlayContainer.cs:133`）。
     - 退出（`:539-577`）：每列 500 ms OutQuint 飞回各自的方向并淡出，不错开；上方内容 250 ms（`fade_out_duration / 2`）向上 700 淡出；页眉 500 ms 向上收起（`ShearedOverlayContainer.cs:157`）。
     没有可见卡片的列不在 DOM 里（筛选直接移除），所以「被过滤掉的列不做动画」自然成立。 */
  .ss-mod-window .ss-footer-panel-heading {
    transform: translateY(-100%);
    transition: transform 500ms var(--ease-out-quint);
  }

  .ss-mod-window.is-open .ss-footer-panel-heading {
    transform: none;
    transition-duration: 400ms;
  }

  .ss-mod-window .ss-mod-above {
    transform: translateY(calc(var(--ss-u) * -700));
    opacity: 0;
    transition: transform 250ms var(--ease-out-quint), opacity 250ms var(--ease-out-quint);
  }

  .ss-mod-window.is-open .ss-mod-above {
    transform: none;
    opacity: 1;
    transition-duration: 400ms;
  }

  .ss-mod-window .ss-mod-chip {
    transform: translateY(calc(var(--ss-col-dir, 0) * var(--ss-u) * 700));
    opacity: 0;
    transition: color 150ms var(--ease-out-quint, ease-out), transform 500ms var(--ease-out-quint), opacity 500ms var(--ease-out-quint);
  }

  .ss-mod-window.is-open .ss-mod-chip {
    transform: none;
    opacity: 1;
    transition: color 150ms var(--ease-out-quint, ease-out), transform 400ms var(--ease-out-quint) var(--ss-col-delay, 0ms), opacity 400ms var(--ease-out-quint) var(--ss-col-delay, 0ms);
  }

  /* 搜索词非空时被预选的卡：描边（官方 `ModPanel.cs:62-75`：`EdgeEffect` 空心发光、半径 2、颜色 = 强调色）。 */
  .ss-mod-chip.is-preselected::before {
    box-shadow: 0 0 0 calc(var(--ss-mod-u) * 2) var(--ss-mod-accent);
  }

  .ss-mod-window .ss-footer-panel-heading { flex: none; }

  .ss-mod-window .ss-footer-panel-heading h2 { font-size: calc(var(--ss-mod-u) * 18); }

  .ss-mod-panel {
    position: relative;
    /* 43j 第三阶段：原来是 `display: grid; gap`（一列、行高自适应）；改成纵向 flex，行间距同为 `gap`、子项宽度同为拉满，没有溢出时版面逐像素不变。
       区别只在溢出时：面板可收缩（`flex: 0 1 auto; min-height: 0`），网格外层是唯一吃掉收缩量的子项，其余子项 `flex: none`。 */
    display: flex;
    flex-direction: column;
    flex: 0 1 auto;
    min-height: 0;
    gap: var(--ss-mod-gap);
    padding: var(--ss-mod-gap);
    border: 1px solid var(--border-subtle);
    border-radius: var(--ss-mod-radius);
  }

  .ss-mod-panel > :not(.ss-mod-body) { flex: none; }

  /* 22j：预设列（左）与卡片网格的滚动区（右）排成一行；这一行是面板里唯一吃掉收缩量的子项（原来是 `.ss-mod-chips-scroll` 自己）。
     间距 14：网格滚动区的左外边距是 -14（见下），列右缘与网格左缘之间正好留出卡片斜切向左探出的那一块。 */
  .ss-mod-body {
    display: flex;
    flex: 0 1 auto;
    min-height: 0;
    gap: calc(var(--ss-mod-u) * 14);
  }

  /* 22i：搜索框（左，伸缩）与定制区（右，宽 400 单位，`ModSelectOverlay.cs:194-199`）同一行。 */
  .ss-mod-top-row {
    display: flex;
    align-items: flex-start;
    gap: var(--ss-mod-gap);
  }

  .ss-mod-top-row .ss-mod-search-box { flex: 1 1 auto; min-width: 0; }

  /* 22i：定制区展开时卡片列与搜索框变暗（`ModSelectOverlay.cs:411-415`：Gray 0.5，400ms OutQuint）。 */
  .ss-mod-chips-scroll,
  .ss-mod-search-box { transition: filter 400ms var(--ease-out-quint, ease-out); }

  .ss-mod-panel.is-customising .ss-mod-chips-scroll,
  .ss-mod-panel.is-customising .ss-mod-search-box { filter: brightness(0.5); }

  /* 卡片网格的滚动容器：唯一滚动的东西。
     卡片的形状层 `::before` 以 right top 为轴斜切（tan 11.31deg = 0.2），左下角往左探出 0.2 × 卡高：普通卡 42u 探 8.4u，最高的卡（说明两行 + 标题，65.7u）探 13.1u；
     滚动容器会把探出的部分裁成竖直切口。焦点环（2px 轮廓 + 2px 间距）在第一行 / 最后一行同样会被上下沿裁掉。
     所以容器自己带内边距（左 14u、右 10u、上 4px、下 5px），再用等量的负外边距把它在版面里「拿回去」——容器的外框因此比网格大一圈，但网格的位置与没有这一层时一样，
     行间距、面板底边到网格底边的间距都不变（43d 的几何断言读的是 `.ss-mod-chips` 自己，不是这一层）。
     原值 → 新值：左内边距 10u → 14u。理由：第四轮视觉看到 1920 档左列较高的卡的左下角在滚动区左缘被裁成竖直切口（探出 17.5 px > 内边距 13.3 px）；
     右侧以 right top 为轴，右边不探出，保持 10u。
     原值 → 新值：下内边距 4px → 5px，下外边距 -4px → -5px（上、左、右不变）。理由：`tests/43j-songselect-mods-panel.spec.ts` 的 SCROLL 用例（mania 溢出）断言网格下沿到滚动区下沿 ≈ 4px（焦点环不被裁，下限 3.5px），
     1024×768 与 1920×1080 两档都读到 3.296875，少了 0.703125px：Chromium 截掉了滚动范围的小数部分。下边多出 1px 之后，4px 的焦点环不再被底边裁掉。 */
  .ss-mod-chips-scroll {
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
    margin: -4px calc(var(--ss-mod-u) * -10) -5px calc(var(--ss-mod-u) * -14);
    padding: 4px calc(var(--ss-mod-u) * 10) 5px calc(var(--ss-mod-u) * 14);
    overflow-x: hidden;
    overflow-y: auto;
    /* 下沿 28px 是渐隐区（下面）：Tab 聚焦到的卡片滚动到可见时不能落进去。 */
    scroll-padding-bottom: 28px;
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  /* 卡片网格比浮层高时最底下一行会被滚动区的下沿切掉半行字（AP / SO 的说明只剩上半）。滚动区在还能往下滚时，下沿 28px 渐隐，字不再被硬切；滚到底时渐隐收为 0。
   * 渐隐量的基础值是 0（没有溢出、滚动时间线不生效时没有渐隐，最后一行不会被误渐隐）；滚动驱动动画（`animation-timeline: scroll(self)`）在可滚时把它取到 28px、滚到底收回 0；不支持的浏览器整条不生效（`@supports`），保持原样的硬切。 */
  @property --ss-mod-fade {
    syntax: '<length>';
    inherits: false;
    initial-value: 0px;
  }

  @supports (animation-timeline: scroll()) {
    .ss-mod-chips-scroll {
      mask-image: linear-gradient(to bottom, #000 calc(100% - var(--ss-mod-fade)), transparent);
      animation: ss-mod-fade-out linear both;
      animation-timeline: scroll(self block);
    }

    @keyframes ss-mod-fade-out {
      0%,
      90% {
        --ss-mod-fade: 28px;
      }
      100% {
        --ss-mod-fade: 0px;
      }
    }
  }

  /* ---- 形状层：斜切只画在 `::before` 上（做法与理由见 43f 的「斜切的做法」），宿主与文字不变换 ---- */
  .ss-footer-panel .ss-sheared-button,
  .ss-mod-search-box {
    position: relative;
    z-index: 0;
  }

  .ss-footer-panel .ss-sheared-button::before,
  .ss-mod-search-box::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border: 1px solid var(--border-default);
    border-radius: var(--ss-mod-radius);
    background: var(--surface-3);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-footer-panel .ss-sheared-button {
    box-sizing: border-box;
    height: var(--ss-mod-control-h);
    margin: 0;
    padding: 0 calc(var(--ss-mod-control-pad) + var(--ss-mod-control-h) * 0.2) 0 var(--ss-mod-control-pad);
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--ss-mod-control-font);
    line-height: 1;
    cursor: pointer;
  }

  /* 键盘焦点环画在形状层上（跟着斜）；原生矩形环关掉。 */
  .ss-footer-panel .ss-sheared-button:focus-visible,
  .ss-mod-search:focus-visible {
    outline: none;
  }

  .ss-footer-panel .ss-sheared-button:focus-visible::before,
  .ss-mod-search-box:not(.is-resting):has(:focus-visible)::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 搜索框：包装层挂形状（`<input>` 是替换元素，`::before` 不生成盒子）。底色比按钮深一档，同 43f 的搜索框。 */
  .ss-mod-search-box {
    display: flex;
    height: var(--ss-mod-search-h);
  }

  .ss-mod-search-box::before {
    background: var(--surface-2);
  }

  .ss-mod-search {
    -webkit-appearance: none;
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    box-sizing: border-box;
    height: 100%;
    margin: 0;
    /* 右内边距让出斜边（42 × 0.2）。 */
    padding: 0 calc(var(--ss-mod-control-pad) + var(--ss-mod-search-h) * 0.2) 0 var(--ss-mod-control-pad);
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--ss-mod-search-text);
  }

  .ss-mod-search::placeholder {
    font-size: var(--ss-mod-search-placeholder);
    /* 46a：同 `.ss-filter-control--search::placeholder`——此前落到浏览器默认灰 `#757575`，压在 `--surface-2` 上 3.9:1，改读令牌。 */
    color: var(--text-placeholder);
    opacity: 1;
  }

  .ss-mod-search::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  /* ---- 卡片网格 ---- */
  .ss-mod-chips {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(calc(var(--ss-mod-u) * 250), 1fr));
    gap: var(--ss-mod-gap);
    /* 官方每张可选卡固定 42 高（`ModSelectPanel.cs:47`）；顶对齐，卡恒为 42u。 */
    align-items: start;
  }

  .ss-mod-chips > .feedback {
    grid-column: 1 / -1;
    margin: 0;
  }

  /* 卡片：宿主不带变换，形状层 `::before` 斜切；`--ss-mod-bg0` / `--ss-mod-fg0` 是未提亮的基色，悬停时按 `--ss-mod-lift` 混白。 */
  .ss-mod-chip {
    --ss-mod-accent: var(--accent);
    --ss-mod-bg0: var(--surface-3);
    --ss-mod-fg0: var(--surface-2);
    --ss-mod-text: var(--text-primary);
    --ss-mod-lift: 0%;
    --ss-mod-switch-w: var(--ss-mod-switch-idle);
    --ss-mod-bg: color-mix(in srgb, var(--ss-mod-bg0) calc(100% - var(--ss-mod-lift)), white);
    --ss-mod-fg: color-mix(in srgb, var(--ss-mod-fg0) calc(100% - var(--ss-mod-lift)), white);
    position: relative;
    z-index: 0;
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    min-height: var(--ss-mod-card-h);
    margin: 0;
    padding: var(--ss-mod-card-border) var(--ss-mod-radius) var(--ss-mod-card-border) 0;
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--ss-mod-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: color 150ms var(--ease-out-quint, ease-out);
  }

  /* 类型强调色（官方 `colours.ForModType`，`ModPanel.cs:53`；色值本仓自选，SPEC §0）。 */
  .ss-mod-chip[data-type='DifficultyReduction'] { --ss-mod-accent: var(--mod-type-reduction); }
  .ss-mod-chip[data-type='DifficultyIncrease'] { --ss-mod-accent: var(--mod-type-increase); }
  .ss-mod-chip[data-type='Automation'] { --ss-mod-accent: var(--mod-type-automation); }
  .ss-mod-chip[data-type='Conversion'] { --ss-mod-accent: var(--mod-type-conversion); }
  .ss-mod-chip[data-type='Fun'] { --ss-mod-accent: var(--mod-type-fun); }
  .ss-mod-chip[data-type='System'] { --ss-mod-accent: var(--mod-type-system); }

  .ss-mod-chip::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    /* 官方边框是「背景色 → 前景色」的竖向渐变（`ModSelectPanel.cs:272`）；2 单位宽，分边着色即可。 */
    border: var(--ss-mod-card-border) solid;
    border-color: var(--ss-mod-bg) var(--ss-mod-bg) var(--ss-mod-fg) var(--ss-mod-bg);
    border-radius: var(--ss-mod-radius);
    background-color: var(--ss-mod-bg);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint, ease-out), border-color 150ms var(--ease-out-quint, ease-out);
    pointer-events: none;
  }

  /* 选中：背景 = 强调色压暗 30%、前景 = 强调色、文字 = 最深面（`ModSelectPanel.cs:53-55`）。 */
  .ss-mod-chip.active {
    --ss-mod-bg0: color-mix(in srgb, var(--ss-mod-accent) 70%, black);
    --ss-mod-fg0: var(--ss-mod-accent);
    --ss-mod-text: var(--surface-1);
    --ss-mod-switch-w: var(--ss-mod-switch-active);
  }

  .ss-mod-chip:hover:not(:disabled) { --ss-mod-lift: 10%; }

  /* 按下：开关区走到待机与展开的中点，过渡 ×4（`ModSelectPanel.cs:266-270`）。 */
  .ss-mod-chip:active:not(:disabled) { --ss-mod-switch-w: var(--ss-mod-switch-down); }
  .ss-mod-chip:active:not(:disabled) .ss-mod-chip-switch { transition-duration: 600ms; }

  .ss-mod-chip:focus-visible { outline: none; }
  .ss-mod-chip:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 322：与已选的 mod 互斥的卡变灰（官方 `IncompatibilityDisplayingModPanel.cs:50-51`：背景 `Background6`、前景 `Background5`；本卡片的底色用 `--surface-*`，所以取比待机（`surface-3` / `surface-2`）更深的两档；
     `:56` 开关区 `FadeColour(Gray)` = 各通道乘 0.5，用 `filter: brightness(0.5)` 表达，同样 150 ms OutQuint）。仍可点击（点了会顶掉对方）。
     变灰条件见 `:45-47`；已选的卡不会同时是 `.is-incompatible`（`isModDimmedBySelection` 排除已选）。 */
  .ss-mod-chip.is-incompatible {
    --ss-mod-bg0: var(--surface-0);
    --ss-mod-fg0: var(--surface-1);
  }

  .ss-mod-chip.is-incompatible .ss-mod-chip-switch { filter: brightness(0.5); }

  .ss-mod-chip-switch {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--ss-mod-switch-w);
    transition: width 150ms var(--ease-out-quint, ease-out), filter 150ms var(--ease-out-quint, ease-out);
    font-size: calc(var(--ss-mod-u) * 18);
    font-weight: 700;
    line-height: 1;
  }

  /* 46d 2b（D262）：缩写字照官方 `ModSwitchTiny.cs:93`（`Shadow = false`），不带默认阴影。 */
  .ss-mod-chip-acronym {
    text-shadow: none;
  }

  /* 文字区 = 官方 `TextBackground` + `TextFlow`：前景色的一块，里面标题 / 说明。 */
  .ss-mod-chip-text {
    position: relative;
    z-index: 0;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: var(--ss-mod-text-pad-y) var(--ss-mod-text-pad-x);
  }

  .ss-mod-chip-text::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--ss-mod-radius);
    background-color: var(--ss-mod-fg);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint, ease-out);
    pointer-events: none;
  }

  /* 有热键提示时文字区右边让出它的位置：热键钉在卡片右缘内 14 单位处、宽至多两个字符，标题与说明两行都不能伸进去（说明行过长走省略号）。 */
  .ss-mod-chip:has(.ss-mod-chip-hotkey) .ss-mod-chip-text { padding-right: calc(var(--ss-mod-u) * 34); }

  /* 两行的行高都取 1.3，行盒本身就容得下 Manrope / Noto Sans SC 的上下伸笔画，`overflow: hidden`（省略号要它）不再裁字形，所以不需要往下多留裁剪区的负外边距。
     尺寸：标题 15.5 / 600 → 行盒 20.15；说明 12 / 400 → 行盒 15.6；两行相隔 2.5；内容合计 38.25 ≤ 50 − 2×2 边框 − 2×3 内边距 = 40。 */
  .ss-mod-chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--ss-mod-title-size);
    font-weight: var(--font-weight-semibold, 600);
    line-height: 1.3;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  /* 322：说明行（官方 `ModSelectPanel.cs:137-143`）：`TruncatingSpriteText`（单行截断）、紧跟标题下面。未选中时用次级文字色（压在 `surface-2` 上 7.8:1），与标题分出主次；选中时继承深色文字。 */
  .ss-mod-chip-desc {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: calc(var(--ss-mod-u) * 2.5);
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-top: calc(var(--ss-mod-u) * 2.5 - var(--glyph-bleed));
    margin-bottom: calc(var(--glyph-bleed) * -1);
    font-size: var(--ss-mod-desc-size);
    font-weight: var(--font-weight-regular, 400);
    line-height: 1.3;
  }

  .ss-mod-chip:not(.active) .ss-mod-chip-desc { color: var(--text-secondary); }

  .ss-mod-chip-hotkey {
    position: absolute;
    top: 50%;
    right: calc(var(--ss-mod-radius) + var(--ss-mod-u) * 10);
    transform: translateY(-50%);
    font-size: var(--ss-mod-desc-size);
    line-height: 1;
    opacity: 0.7;
    pointer-events: none;
  }

  /* 43u（D172）：Mods 浮层的页脚内容（官方 `ModSelectFooterContent`，`ModSelectFooterContent.cs`），挂在页脚里、不在浮层主体里。
     位置：官方内容区是页脚网格的第二列（`ScreenFooter.cs:94-101`），起点 = 留在流里的页脚按钮的右缘；Random / Options 被移出流（`:256-269`），所以起点 = Mods 按钮的右缘 = 第 0 槽左缘 + 按钮宽（+ Unranked 徽标的增量）；
     内容区 `Y = -OsuGame.SCREEN_EDGE_MARGIN`（`:103-108` 注释之外的 `Y = -12`），子项锚在内容区下沿 ⇒ 下沿 = 页脚下沿之上 12 单位。
     显示：`PopIn` 400 ms OutQuint 移到 0 并淡入（`ModSelectFooterContent.cs:171-175`）；`PopOut` 200 ms OutQuint 上移 20 并淡出（`:177-181`）。起始态 = 隐藏态（官方构造完就是 `PopOut` 的终态）。
     浮层色相下的底色：与页脚同一组 `--surface-*`（官方 `ColourProvider` 随浮层色相换，本仓的色相差异只落在页脚四个角色上，见 `.ss-footer.is-overlay-hue`）。 */
  .ss-footer-content {
    --ss-mod-u: var(--ss-u, 1px);
    --ss-mod-radius: var(--radius-xs);
    --ss-mod-skew: calc(var(--shear-angle, 11.31deg) * -1);
    position: absolute;
    z-index: 41;
    left: calc(var(--ss-slot-x0) + var(--ss-slot-w) + var(--ss-mods-extra, 0px));
    right: 0;
    bottom: var(--ss-edge);
    height: calc(var(--ss-u) * 50);
    opacity: 0;
    transform: translateY(calc(var(--ss-u) * -20));
    transition: transform 200ms var(--ease-out-quint), opacity 200ms var(--ease-out-quint);
  }

  .ss-footer-content.is-shown {
    opacity: 1;
    transform: none;
    transition-duration: 400ms;
  }

  /* 形状层：斜切只画在 `::before` 上（43f 的做法），宿主与文字不变换。盒子外形 `ModFooterInformationDisplay.cs:36-44`：高 50、圆角 7、边框 2；
     外盒 = `Background4`、边框竖向渐变（外盒底色 -> `Background1`，`:93-96`），内盒（`FrontBackground`）= `Background3`、同样的渐变边框。本仓取 `--surface-3` / `--surface-4` / `--surface-6`。 */
  .ss-mod-deselect,
  .ss-mod-ranking,
  .ss-mod-ranking-state,
  .ss-mod-attributes,
  .ss-mod-attr-left {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
  }

  .ss-mod-deselect::before,
  .ss-mod-ranking::before,
  .ss-mod-ranking-state::before,
  .ss-mod-attributes::before,
  .ss-mod-attr-left::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border: calc(var(--ss-mod-u) * 2) solid;
    border-color: var(--surface-3) var(--surface-3) var(--surface-6) var(--surface-3);
    border-radius: var(--ss-mod-radius);
    background-color: var(--surface-3);
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    pointer-events: none;
  }

  .ss-mod-ranking-state::before,
  .ss-mod-attr-left::before {
    border-color: var(--surface-4) var(--surface-4) var(--surface-6) var(--surface-4);
    background-color: var(--surface-4);
  }

  /* 「全部取消」：`DeselectAllModsButton`（`DeselectAllModsButton.cs:15-20`），`ShearedButton` 默认高 50、宽 200（`ModSelectOverlay.cs:41`），页脚按钮流的内边距 20（`ModSelectFooterContent.cs:49-52`）；
     文字 17（`ShearedButton.cs:115` 的 `TorusAlternate 17`）。悬停提亮、不可用时压暗、文字 60%（`ShearedButton.cs:170-196`，150 ms OutQuint）。 */
  .ss-mod-deselect {
    position: absolute;
    left: calc(var(--ss-u) * 20);
    bottom: 0;
    width: calc(var(--ss-u) * 200);
    height: calc(var(--ss-u) * 50);
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: calc(var(--ss-u) * 17);
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    transition: color 150ms var(--ease-out-quint), transform 1000ms var(--ss-elastic);
  }

  /* 斜切按钮按下回弹（官方 `ShearedButton.cs:161-170`）：按下 ScaleTo(0.9, 2000, OutQuint)；松开走基础规则的 1000 ms OutElastic。 */
  .ss-mod-deselect:not(:disabled):active {
    transform: scale(0.9);
    transition: color 150ms var(--ease-out-quint), transform 2000ms var(--ease-out-quint);
  }

  .ss-mod-deselect::before {
    transition: background-color 150ms var(--ease-out-quint), border-color 150ms var(--ease-out-quint);
  }

  .ss-mod-deselect:not(:disabled):hover::before {
    background-color: var(--surface-4);
  }

  .ss-mod-deselect:disabled {
    color: color-mix(in srgb, var(--text-primary) 60%, transparent);
    cursor: default;
  }

  .ss-mod-deselect:disabled::before {
    background-color: var(--surface-1);
    border-color: var(--surface-1) var(--surface-1) var(--surface-3) var(--surface-1);
  }

  .ss-mod-deselect:focus-visible {
    outline: none;
  }

  .ss-mod-deselect:focus-visible::before {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .ss-mod-deselect-text {
    position: relative;
  }

  /* 排名信息与谱面属性显示的排布：官方 `contentFlow`（`ModSelectFooterContent.cs:69-90`）两者都锚在右下，`FillFlowContainer` 对锚在下沿 / 右沿的子项自下而上、自右向左排（`FillFlowContainer.cs:22-24,283-285`），
     先加入的排名信息因此在最右 / 最下；间距 (30, 10)（`:73`），右外边距 20（`:72`）。并排 = `row-reverse`、叠放 = `column-reverse`；两种排布的切换由脚本用 FLIP 做 200 ms OutQuint 位移
     （`:160-161` `LayoutDuration = 200; LayoutEasing = OutQuint`；CSS 画不出「方向换了、子项滑到新位置」）。叠放时向上长，不改变下沿。 */
  .ss-footer-info {
    position: absolute;
    right: calc(var(--ss-u) * 20);
    bottom: 0;
    display: flex;
    flex-direction: row-reverse;
    align-items: flex-end;
    gap: calc(var(--ss-u) * 10) calc(var(--ss-u) * 30);
  }

  .ss-footer-info.is-stacked {
    flex-direction: column-reverse;
  }

  /* 排名信息（`RankingInformationDisplay.cs`）：左块（内盒，`Width = 50` 的文字容器 + `Margin = 10`，外面 `LeftContent.Margin.Horizontal = 15` ⇒ 最小宽 100）放 Ranked / Unranked 文字（17 半粗，`:82`），
     右块（`Width = 40` + `Margin = 10` ⇒ 60 宽）放分数倍率（滚动 250 ms，`:166-170`）。Ranked = 白字 + `Background3` 底；Unranked = `Background5` 字 + `Orange1` 底，过渡 200 ms OutQuint（`:136-153`）；
     倍率变大 = 难度上升色、变小 = 难度下降色、等于 1 = 白（`:101-111`）；每次变化闪一下（`:157-163`）。 */
  .ss-mod-ranking {
    flex: none;
    display: flex;
    align-items: stretch;
    height: calc(var(--ss-mod-u) * 50);
    color: var(--text-primary);
    font-size: calc(var(--ss-mod-u) * 17);
    font-weight: 600;
    line-height: 1;
  }

  .ss-mod-ranking-state {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: calc(var(--ss-mod-u) * 100);
    padding: 0 calc(var(--ss-mod-u) * 15);
  }

  .ss-mod-ranking-state::before {
    transition: background-color 200ms var(--ease-out-quint, ease-out);
  }

  .ss-mod-ranking.is-unranked .ss-mod-ranking-state::before {
    background-color: var(--warning);
  }

  .ss-mod-ranking-text {
    position: relative;
    white-space: nowrap;
    transition: color 200ms var(--ease-out-quint, ease-out);
  }

  .ss-mod-ranking.is-unranked .ss-mod-ranking-text {
    color: var(--surface-1);
  }

  .ss-mod-ranking-multiplier {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--ss-mod-u) * 60);
    font-variant-numeric: tabular-nums;
    transition: color 200ms var(--ease-out-quint, ease-out);
  }

  .ss-mod-ranking-multiplier[data-trend='up'] { color: var(--danger); }
  .ss-mod-ranking-multiplier[data-trend='down'] { color: var(--success); }

  /* 官方 `flash()`（`:157-163`）：加法白层 0 -> 0.15 用 60ms，再 500ms 淡出（共 560ms；60/560 约 10.7%）。 */
  .ss-mod-ranking-flash {
    position: absolute;
    inset: 0;
    border-radius: var(--ss-mod-radius);
    background: #fff;
    opacity: 0;
    transform: skewX(var(--ss-mod-skew));
    transform-origin: right top;
    animation: ss-mod-ranking-flash 560ms var(--ease-out-quint, ease-out) both;
    pointer-events: none;
  }

  @keyframes ss-mod-ranking-flash {
    0% { opacity: 0; }
    10.7% { opacity: 0.15; }
    100% { opacity: 0; }
  }

  /* 谱面属性显示（`BeatmapAttributesDisplay.cs`）：左半（内盒，边距 15、间距 10）放星级与 BPM（`Width = 75`，20 半粗，`:219-231`），右半放逐项难度属性（每项 `Width = 42`，标签 20 粗、数值滚动）。
     右半默认不可见（`:76` `RightContent.Alpha = 0`）；折叠且没被悬停时透明，否则淡入，250 ms OutQuint（`:179-182`）；盒子宽度跟着走，同样 250 ms OutQuint（`:165-169` `AutoSizeDuration`）
     ⇒ 右半是 `grid-template-columns: 0fr -> 1fr`，宽度过渡与不透明度过渡并行。属性颜色：没变 = 白，难度下降 / 上升 = 对应 mod 类型色（`VerticalAttributeDisplay.cs:106-127`）。 */
  .ss-mod-attributes {
    flex: none;
    display: flex;
    align-items: stretch;
    height: calc(var(--ss-mod-u) * 50);
    color: var(--text-primary);
    line-height: 1;
  }

  .ss-mod-attr-left {
    display: flex;
    align-items: center;
    gap: calc(var(--ss-mod-u) * 10);
    padding: 0 calc(var(--ss-mod-u) * 15);
  }

  .ss-mod-attr-star {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 0 calc(var(--ss-mod-u) * 8);
    border-radius: 999px;
    background: var(--ss-diff-colour);
    color: var(--ss-diff-text);
    font-size: calc(var(--ss-mod-u) * 14);
    font-weight: 700;
    line-height: calc(var(--ss-mod-u) * 20);
    white-space: nowrap;
  }

  .ss-mod-attr-bpm {
    flex: none;
    width: calc(var(--ss-mod-u) * 75);
    font-size: calc(var(--ss-mod-u) * 20);
    font-weight: 600;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .ss-mod-attr-right {
    display: grid;
    grid-template-columns: 0fr;
    opacity: 0;
    transition: grid-template-columns 250ms var(--ease-out-quint), opacity 250ms var(--ease-out-quint);
  }

  .ss-mod-attributes.is-expanded .ss-mod-attr-right {
    grid-template-columns: 1fr;
    opacity: 1;
  }

  .ss-mod-attr-right-inner {
    display: flex;
    min-width: 0;
    overflow: hidden;
  }

  .ss-mod-attr {
    flex: none;
    width: calc(var(--ss-mod-u) * 42);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: calc(var(--ss-mod-u) * 2);
    color: var(--text-primary);
  }

  .ss-mod-attr[data-effect='reduction'] { color: var(--success); }
  .ss-mod-attr[data-effect='increase'] { color: var(--danger); }

  .ss-mod-attr-label {
    font-size: calc(var(--ss-mod-u) * 18);
    font-weight: 700;
  }

  .ss-mod-attr-value {
    font-size: calc(var(--ss-mod-u) * 16);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  /* 29 号票：详情/排行榜双标签——对齐 `design/screen-song-select.html` 的 `.ss-tabs`/`.ss-tab`
     （官方 `BeatmapDetailsArea.Header`）。只包住"难度数值 vs 历史成绩"两块，mod 选择面板留在
     标签外，见上面 script 里的说明。
     43d R2（leader 看图意见 1）：标签本身改成官方的**纯文字**形态——43d 之前把构造参数 `20f`
     误当成了字号（做出来是 100×22 的紫色药丸 + 20px 字）。官方 `WedgeSelector` 的构造参数是
     `TabContainer.Spacing`（`WedgeSelector.cs:38-41`），字号来自 `OsuFont.Style.Body`（16，
     `OsuFont.cs:41-46`）；选择器整体 200×22、上边距 2、垂直居中于 35 高的 header
     （`BeatmapDetailsArea.Header.cs:55-61`）。 */
  /* 43d R3：高度从 `.ss-tabs` 移到外层的 `.ss-details-header`（官方那个 35 高的 header），
   * 这里是官方 `WedgeSelector` 的 200 宽；`position: relative` 留给高亮条。 */
  /* 43d R6a（第 6 条）：官方那个 22 高的 `WedgeSelector` 带 `Margin.Top = 2`
     （`BeatmapDetailsArea.Header.cs:59`）——`Anchor/Origin = CentreLeft` 下这笔上边距把整个
     选择器**下推半个边距（1 单位）**，所以标签文字中心比 header 中心低 1 单位。`.ss-tabs` 是
     那个选择器的替身，用 `padding-top: 2u`（`box-sizing: border-box`，见 `app.css:544`，
     故高度仍是 35、内容盒中心从 17.5 落到 18.5）复现这 1 单位的下移，高亮条不受影响
     （绝对定位量的是 padding 盒的底边）。 */
  .ss-tabs { position: relative; flex: none; width: calc(var(--ss-u) * 200); height: calc(var(--ss-u) * 35); padding-top: calc(var(--ss-u) * 2); display: flex; align-items: center; gap: calc(var(--ss-u) * 20); box-sizing: border-box; }
  .ss-tab { position: relative; flex: none; padding: 0; border: 0; background: none; line-height: 1; cursor: pointer; color: var(--text-secondary); font-size: calc(var(--ss-u) * 16); font-weight: 400; transition: color 300ms var(--ease-out-quint); }
  /* 46a（D255）：标签页的可见尺寸（官方 `WedgeSelector` 的纯文字标签，28×14 量级）不变，命中区用透明伪元素外扩到至少 24 px 高、宽向两侧各多 6 px（同 `LeaderboardPanel` 的 `--lb-hit-slop` 与加载屏返回钮 `::before` 的做法：官方 `ReceivePositionalInputAt` 的命中矩形外扩）。
   * 两个标签之间有 20 单位的 gap，水平各外扩 6 px 不会互相盖住；高亮条 `.ss-tab-strip` 是 `pointer-events: none` 的兄弟节点，位置按文字矩形量，不受伪元素影响。 */
  .ss-tab::after { content: ''; position: absolute; left: -6px; right: -6px; top: 50%; height: max(24px, 100%); transform: translateY(-50%); }
  /* 43e（DEBTS D63）：激活标签的对比度口径——43d R2 照官方 `WedgeSelector` 把标签改成**纯文字**
   * 之后，文字对的是它身后的实色底，不再有渐变背景要量。注意标签**不在**楔形底上：`.ss-tabs`
   * 是 `.ss-title-wedge` 的兄弟节点（都在 `.ss-details` 这个 grid 里），所以它量到的是详情列的
   * 实色底，不是 `--surface-3` 的楔形。`tests/43e-songselect-active-contrast.spec.ts` 按真实几何
   * 复算文字矩形身后的最差点，仍然守着 4.5:1。 */
  /* 官方 `WedgeSelector.cs:135-143`：激活或悬停 → `Content1` + 300ms OutQuint；激活额外 SemiBold。 */
  .ss-tab.is-active,
  .ss-tab:hover { color: var(--text-primary); }
  .ss-tab.is-active { font-weight: 600; }

  /* 官方 `WedgeSelector.cs:46-52,78-79` 的高亮条：高 2、圆角、颜色 Highlight1（本仓 `--accent`）、
     宽度 = 选中标签文字宽、`MoveToX` 300ms OutQuint（宽度是零时长）。`bottom` 与官方
     `Anchor.BottomLeft` 同一个意思——贴着那 22 高选择器的底边：35 高的 header 里选择器垂直居中
     （`CentreLeft` 锚点 ⇒ 盒子占 y=7.5..29.5），再被官方 `Margin.Top = 2` 整体下推 1，得选择器
     底边在距 header 底 **5.5** 处（`Header.cs:55-61`、`WedgeSelector.cs:47-51`）；条的 Origin 也是
     `BottomLeft`，所以 `bottom` 就取 5.5——43d R6a 第 6 条之前这里取的是 7.5（少减了那 1 单位
     下推，条整体偏高 2 单位）。
     （标签文字中心在 18.5 处、`--ss-u × 16` 字号的行盒底约在 7 单位处，条落在它之下约 1.5 单位，
     不压字。）
     只有 `transform` 带过渡（宽度立即生效，官方 `ResizeWidthTo(..., 0, ...)`）。 */
  .ss-tab-strip {
    position: absolute;
    left: 0;
    bottom: calc(var(--ss-u) * 5.5);
    height: calc(var(--ss-u) * 2);
    border-radius: 999px;
    background: var(--accent);
    transition: transform 300ms var(--ease-out-quint);
    pointer-events: none;
  }

  /* ---- #159 手机竖屏（排版区约 470 × 980 单位）----------------------------------------------------------------------------
   * 官方三列（详情 | 空 | 筛选栏 + 轮播，右列最小 500 单位）在 470 宽里放不下。竖屏改成上下两段：上 33% 是详情（标题楔形、难度、数值、详情 / 排行榜，内容多时在段内滚动），
   * 下面是筛选栏与轮播，都占满宽。轮播的滚动元素只铺下面这一段（从筛选栏顶到屏幕底，筛选栏照桌面画在它上面），
   * 居中线、首尾留白、横向弧形偏移仍是 `carouselGeometry` 那一套，只是量的是这一段：选中项停在这一段的正中，不停在页面正中——
   * 页面正中在竖屏常落在筛选栏底下（提示条在场时更靠下），选中项会被盖住。官方手机只许横屏，没有对应物（`PRODUCT.md` 偏离登记）。 */
  /* 竖屏顶上（工具栏之下）可能有一条模式提示横幅；横幅显示时把自己的高写在根上的 `--mode-fit-banner-h`，详情段与筛选栏整体排在它下面（没写时为 0，位置不变）。 */
  main[data-phone-layout='portrait'] {
    /* 详情段占选歌页的百分比。#192：33 → 24，让曲目列表占到视口高的六成以上；详情段放不下的（数值、详情 / 排行榜页签与内容）在段内滚动。 */
    --ss-phone-details: 24;
    padding-top: calc(var(--toolbar-height, 2.5rem) + var(--ss-touch-toolbar-extra, 0px) + var(--mode-fit-banner-h, 0px));
  }
  main[data-phone-layout='portrait'] .ss-body {
    grid-template-columns: minmax(0, 1fr);
    /* 提示条在场时选歌页矮了它占的高 B；详情段的高仍按没有提示条时算（d% × (H + B)），不让页签被挤到筛选栏底下，少掉的高都由轮播一段让。 */
    grid-template-rows: calc(var(--ss-phone-details) * 1% + var(--mode-fit-banner-h, 0px) * var(--ss-phone-details) / 100) minmax(0, 1fr);
  }
  /* #192 空库：详情段没有内容，按内容高收起（只剩导入出错之类的提示），不留一整段空白。 */
  main[data-phone-layout='portrait'][data-library='empty'] .ss-body {
    grid-template-rows: auto minmax(0, 1fr);
  }
  main[data-phone-layout='portrait'] .ss-col-left {
    grid-column: 1;
    grid-row: 1;
    position: relative;
    z-index: 2;
    padding-right: var(--ss-edge);
    background: linear-gradient(to bottom, rgb(0 0 0 / 0.72) 85%, rgb(0 0 0 / 0));
  }
  main[data-phone-layout='portrait'] .ss-col-right {
    grid-column: 1;
    grid-row: 2;
    padding-left: var(--ss-edge);
  }
  /* #192 竖屏详情卡压紧：详情段只有选歌页高的 24%，桌面排法的标题楔形比它高，难度数值那一行落在段底（被裁掉、压在筛选栏上）。
   * 竖屏去掉「本地谱面 · 模式」这行小字（曲库都是本地谱面，模式在工具栏的模式钮上），标题字号与上内边距收一档；难度名、谱师不折行（放不下时省略，
   * 难度名的全文在 `title` 里）；下行改成上下两行：物件数一行，难度条一行四格均分、标签与数值排在同一行（桌面是标签在上、数值在下）。
   * 这样整块楔形的高与宽度、字长无关，360–412 px 宽时都整块落在详情段里。 */
  main[data-phone-layout='portrait'] .ss-local-badge {
    display: none;
  }
  main[data-phone-layout='portrait'] .ss-title-content {
    padding-top: calc(var(--ss-u) * 8);
  }
  main[data-phone-layout='portrait'] .ss-title {
    font-size: calc(var(--ss-u) * 28);
  }
  main[data-phone-layout='portrait'] .ss-difficulty-heading {
    flex-wrap: nowrap;
    min-width: 0;
  }
  main[data-phone-layout='portrait'] .ss-star-badge {
    flex: none;
  }
  main[data-phone-layout='portrait'] .ss-difficulty-heading > span:not(.ss-star-badge) {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  main[data-phone-layout='portrait'] .ss-difficulty-strip {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    gap: calc(var(--ss-u) * 4);
    padding-block: calc(var(--ss-u) * 6);
  }
  main[data-phone-layout='portrait'] .ss-object-stats {
    flex: none;
    min-width: 0;
  }
  main[data-phone-layout='portrait'] .ss-stat-block {
    flex-wrap: nowrap;
  }
  main[data-phone-layout='portrait'] .ss-stat {
    flex: 1 1 0;
    min-width: 0;
    grid-template-columns: auto auto;
    justify-content: start;
    align-items: baseline;
    column-gap: calc(var(--ss-u) * 6);
    padding-top: calc(var(--ss-u) * 6);
  }
  main[data-phone-layout='portrait'] .ss-right-gradient {
    grid-column: 1;
    grid-row: 1 / span 2;
  }
  /* 页脚：返回钮收窄（共享底栏里的规则，84 单位），三个页脚按钮收窄挪近；#192 起右端是「开始游玩」主按钮（`.ss-footer-play`），不再放 logo（竖屏不认领共享 logo）。
   * Mods 按钮上方的摘要条与 Unranked 徽标收掉（竖屏放不下，会压在列表上），个数改成 Mods 按钮的角标；徽标不再把 Mods 按钮拉宽。 */
  main[data-phone-layout='portrait'] .ss-footer,
  main[data-phone-layout='portrait'] .ss-options-panel {
    --ss-mods-extra: 0px;
  }
  main[data-phone-layout='portrait'] .ss-footer {
    --ss-slot-x0: calc(var(--ss-u) * 96);
    --ss-slot-w: calc(var(--ss-u) * 76);
    --ss-slot-step: calc(var(--ss-u) * 80);
  }
  main[data-phone-layout='portrait'] .ss-footer-mods-summary,
  main[data-phone-layout='portrait'] .ss-footer-unranked-badge {
    display: none;
  }
  main[data-phone-layout='portrait'] .ss-logo-facade {
    display: none;
  }

  /* ---- #192 竖屏 Mods 浮层：铺满工具栏与页脚之间的整块（左右不留边、不画外框），层级抬到手机全屏面板一档（`--layer-panel`），高于横竖屏提示条（44）；
   * 背板同抬到它下面一级。预设列改成顶上的紧凑条（`ModPresetColumn` 的 `strip`），卡片单列占满宽、说明折行不截断。
   * 页脚内容（「全部取消」与 Ranked / 倍率）改成一行弹性排布，不再按桌面的绝对位置互相压住；谱面属性（星级、BPM、难度数值）竖屏不显示，选歌页详情段里有。 */
  main[data-phone-layout='portrait'] .ss-footer-panel-backdrop {
    z-index: calc(var(--layer-panel, 48) - 1);
  }
  main[data-phone-layout='portrait'] .ss-mod-window {
    z-index: var(--layer-panel, 48);
    top: calc(var(--toolbar-height, 2.5rem) + var(--ss-touch-toolbar-extra, 0px));
    left: 0;
    right: 0;
    bottom: calc(max(var(--ss-slot-h), 44px) + var(--safe-bottom) + 6px);
    width: auto;
    max-height: none;
    padding: 6px 8px 8px calc(8px + var(--ss-u) * 6);
    border-width: 0 0 1px;
    border-radius: 0;
  }
  main[data-phone-layout='portrait'] .ss-mod-window .ss-footer-panel-heading {
    margin-bottom: 4px;
  }
  main[data-phone-layout='portrait'] .ss-mod-panel {
    flex: 1 1 auto;
    padding: 6px 2px 6px 6px;
    border: 0;
  }
  main[data-phone-layout='portrait'] .ss-mod-body {
    flex: 1 1 auto;
    flex-direction: column;
    gap: 8px;
  }
  main[data-phone-layout='portrait'] .ss-mod-top-row {
    flex-wrap: wrap;
  }
  main[data-phone-layout='portrait'] .ss-mod-chips {
    grid-template-columns: minmax(0, 1fr);
  }
  main[data-phone-layout='portrait'] .ss-mod-chip-name,
  main[data-phone-layout='portrait'] .ss-mod-chip-desc {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  main[data-phone-layout='portrait'] .ss-footer-content {
    left: calc(var(--ss-slot-x0) + var(--ss-slot-w) + var(--ss-u) * 10);
    right: var(--ss-edge);
    bottom: 0;
    height: max(var(--ss-slot-h), 44px);
    display: flex;
    align-items: stretch;
    gap: calc(var(--ss-u) * 14);
  }
  main[data-phone-layout='portrait'] .ss-mod-deselect {
    position: relative;
    left: auto;
    bottom: auto;
    flex: 1 1 0;
    min-width: 0;
    width: auto;
    height: auto;
    font-size: 15px;
  }
  main[data-phone-layout='portrait'] .ss-footer-info,
  main[data-phone-layout='portrait'] .ss-footer-info.is-stacked {
    position: relative;
    right: auto;
    bottom: auto;
    flex: none;
    flex-direction: row;
    align-items: stretch;
  }
  main[data-phone-layout='portrait'] .ss-mod-attributes {
    display: none;
  }
  main[data-phone-layout='portrait'] .ss-mod-ranking {
    height: auto;
    font-size: 15px;
  }
  main[data-phone-layout='portrait'] .ss-mod-ranking-state {
    min-width: 0;
    padding: 0 10px;
  }
  main[data-phone-layout='portrait'] .ss-mod-ranking-multiplier {
    width: auto;
    padding: 0 10px;
  }
  /* 触屏上浮层标题行的「关闭」钮不矮于 44 px（手机上没有 Esc，它和点背板是关浮层的两条路）。 */
  main[data-touch] .ss-footer-panel-heading .ss-sheared-button {
    min-height: 44px;
    min-width: 44px;
  }

  /* #192 Mods 按钮的数量角标：右上角一块斜切的强调色小牌，深色字。 */
  .ss-footer-mods-badge {
    position: absolute;
    top: 3px;
    right: 4px;
    z-index: 1;
    min-width: 18px;
    padding: 1px 5px;
    box-sizing: border-box;
    background: var(--ss-footer-accent);
    color: var(--surface-0);
    font-size: 12px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    pointer-events: none;
  }

  /* #192 竖屏「开始游玩」主按钮：占页脚第 3 槽之后到右边距的整段，与页脚按钮同高、贴底。形状是一块斜切的强调色面（`::before` 形状层，宿主不变换，字正立），
   * 不可用（没有选中、浮层开着、正在开局）时降成石墨面。按下回弹同页脚按钮的强调色反转，不另加动效。 */
  .ss-footer-play {
    position: absolute;
    bottom: 0;
    left: calc(var(--ss-slot-x0) + var(--ss-slot-step) * 2 + var(--ss-slot-w) + var(--ss-u) * 10);
    right: var(--ss-edge);
    z-index: 0;
    height: max(var(--ss-slot-h), 44px);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin: 0;
    padding: 0 8px;
    border: 0;
    background: none;
    color: var(--surface-0);
    font: inherit;
    font-size: 17px;
    font-weight: 700;
    cursor: pointer;
    transition: opacity 240ms var(--ease-out-cubic), transform 240ms var(--ease-out-cubic), visibility 0s;
  }
  .ss-footer-play-face {
    position: absolute;
    inset: 0 0 0 0;
    z-index: -1;
    background: var(--accent);
    transform: skewX(calc(var(--shear-angle, 11.31deg) * -1));
    transform-origin: right top;
    transition: background-color 150ms var(--ease-out-quint);
  }
  .ss-footer-play:not(:disabled):hover .ss-footer-play-face {
    background: color-mix(in srgb, var(--accent) 85%, white);
  }
  .ss-footer-play:not(:disabled):active .ss-footer-play-face {
    background: color-mix(in srgb, var(--accent) 80%, black);
  }
  .ss-footer-play:disabled {
    color: var(--text-muted);
    cursor: default;
  }
  .ss-footer-play:disabled .ss-footer-play-face {
    background: var(--surface-3);
  }
  .ss-footer-play:focus-visible {
    outline: none;
  }
  .ss-footer-play:focus-visible .ss-footer-play-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .ss-footer-play-icon {
    display: inline-flex;
    font-size: 20px;
  }
  .ss-footer-play-text {
    white-space: nowrap;
  }
  .ss-footer-play.is-sunk {
    opacity: 0;
    transform: translateY(calc(var(--ss-u) * 100));
    visibility: hidden;
    pointer-events: none;
    transition: opacity 240ms cubic-bezier(0.645, 0.045, 0.355, 1), transform 240ms cubic-bezier(0.645, 0.045, 0.355, 1), visibility 0s linear 240ms;
  }

  /* ---- #192 手机版式（竖屏、横屏）的筛选栏：只剩一行，搜索框 + 「筛选」钮；星级条、排序、分组在「筛选」Bottom Sheet 里 -------------------------------- */
  .ss-filter-toggle {
    flex: none;
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: calc(var(--ss-u) * 6);
    font-size: var(--ss-filter-font-size);
  }
  .ss-filter-toggle.is-active {
    color: var(--accent);
  }
  .ss-filter-toggle-dot {
    position: absolute;
    top: 6px;
    right: 8px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }
  main[data-touch] .ss-filter-toggle {
    min-width: 44px;
    height: max(44px, var(--ss-filter-control-height));
  }

  /* 抽屉里的筛选控件：抽屉挂在 body 下，`.ss-controls` 的变量照常从本类上来（`layoutVars` 写在这一层的 style 上），但 `main[data-touch]` 那条放大点按目标的规则够不着，这里按触屏写死。
   * 进场动画（`.ss-controls` 的右侧滑入）交给抽屉自己的升起，不重复。行距放宽一档，手指好分。 */
  .ss-filter-sheet {
    --ss-filter-control-height: max(calc(var(--ss-u) * 30), 44px);
    --ss-filter-font-size: max(calc(var(--ss-u) * 14.5), 15px);
    gap: 14px;
    padding: 6px 4px 10px 12px;
    animation: none;
    z-index: auto;
  }
  .ss-filter-sheet .ss-filter-select :global(.dd-trigger) {
    height: var(--ss-filter-control-height);
  }
  .ss-filter-sheet .ss-filter-row[data-filter-row='2'] > .ss-filter-select {
    flex: 1 1 0;
  }
  /* 两个下拉撑满自己那一格（桌面按内容宽，抽屉里一行三件平分，不在中间留一段空）。 */
  .ss-filter-sheet .ss-filter-row[data-filter-row='2'] > .ss-filter-select :global(.dd) {
    flex: 1 1 auto;
    min-width: 0;
  }
  .ss-filter-sheet .ss-filter-row[data-filter-row='2'] > .ss-filter-select :global(.dd-trigger) {
    width: 100%;
  }

  /* #159 安全区：页脚让开底边的手势条，左右两列让开横屏的刘海（`app.css` 根上的 `--safe-*`，没有这类区域的设备上为 0）。 */
  main[data-phone-layout] {
    padding-bottom: var(--safe-bottom);
    padding-left: var(--safe-left);
    padding-right: var(--safe-right);
  }

  /* #159 点按目标：返回钮不矮于 44 CSS px、竖屏收窄到 84 单位，都在共享底栏里（`./footer/ScreenFooter.svelte`，漫游台同一条规则）。 */

  /* #192 手机横屏：logo 缩小、整颗放进页脚右端（桌面照官方伸出屏外一截；横屏手机矮，伸出去的那截会被切成半个圆）。 */
  main[data-phone-layout='landscape'] .ss-logo-facade {
    --ss-logo-d: calc(var(--ss-u) * 100);
    right: var(--ss-edge);
    bottom: calc(var(--ss-u) * 4 - var(--ss-reveal-logo-shift));
  }

  /* ---- #159 手机横屏：左列（详情）的下沿停在返回钮之上（返回钮贴底、高出页脚 12 单位，手机上又加高到 44 px），不让详情的末行压在它下面 ------------- */
  main[data-phone-layout='landscape'] .ss-col-left {
    margin-bottom: calc(var(--ss-edge) + max(var(--ss-footer-h), 44px) - var(--ss-footer-h));
  }

  /* #159 触屏点按目标（`data-touch`）：详情 / 排行榜两个页签的点击热区（`::after`，桌面 24 px 高、居中）放大到 44 × 44 px，从页签底往上伸到上面的数值区（那里没有可点的东西；竖屏的页签贴在详情段这个滚动容器的底边，往下伸会被裁掉，也会压到筛选栏），版式不变；筛选栏的按钮、下拉（共用下拉 `Dropdown.svelte` 的头部按钮）与搜索框的输入区不矮于 44 px（筛选栏跟着变高；搜索框底下另有 12 单位的状态行）。 */
  /* 工具栏按钮的点击热区在触屏下往下伸到 44 px（`Toolbar.svelte`）：选歌页的内容排在热区之下。 */
  main[data-touch] {
    --ss-touch-toolbar-extra: max(0px, calc(44px - var(--toolbar-height, 2.5rem)));
  }
  main[data-touch]:not([data-phone-layout='portrait']) {
    padding-top: calc(var(--toolbar-height, 2.5rem) + var(--ss-touch-toolbar-extra));
  }
  main[data-touch] .ss-tab {
    z-index: 1;
  }
  /* 两个页签之间只有 20 单位：「详情」的热区占满这段间隔、不够 44 的宽往左补（它离列的左沿只有几像素，左边至多再伸 6 px）；
   * 「排行榜」从自己的左沿起、不够 44 的宽往右补。两块热区首尾相接，不重叠。 */
  main[data-touch] .ss-tab::after {
    left: min(-6px, calc(100% + var(--ss-u) * 20 - 44px));
    right: calc(var(--ss-u) * -20);
    top: auto;
    bottom: 0;
    height: max(44px, 100%);
    transform: none;
  }
  main[data-touch] .ss-tab + .ss-tab::after {
    left: 0;
    right: min(-6px, calc(100% - 44px));
  }
  /* #192 竖屏：页签本身 44 px 高（页头跟着加高），热区就是页签自己，不往上伸。竖屏详情段压紧之后，难度数值紧贴在段底，页签在段底之外（要在段内滚过去），
   * 往上伸的热区会盖在看得见的数值上，点数值会切到排行榜。高亮条随页签文字的中心下移，与文字的间距同桌面（条底 = 页头高 / 2 − 12 单位，页头 35 单位时即 5.5）。 */
  main[data-touch][data-phone-layout='portrait'] .ss-details-header,
  main[data-touch][data-phone-layout='portrait'] .ss-tabs {
    height: calc(max(calc(var(--ss-u) * 35), 44px) + var(--ss-u) * 2);
  }
  main[data-touch][data-phone-layout='portrait'] .ss-tab {
    height: 44px;
  }
  main[data-touch][data-phone-layout='portrait'] .ss-tab::after {
    height: 100%;
  }
  main[data-touch][data-phone-layout='portrait'] .ss-tab-strip {
    bottom: calc((max(calc(var(--ss-u) * 35), 44px) + var(--ss-u) * 2) / 2 - var(--ss-u) * 12);
  }
  main[data-touch] .ss-filter-select :global(.dd-trigger) {
    height: var(--ss-filter-control-height);
  }
  main[data-touch] .ss-controls {
    --ss-filter-control-height: max(calc(var(--ss-u) * 30), 44px);
    --ss-filter-search-height: max(calc(var(--ss-u) * 54), calc(44px + var(--ss-filter-status-height)));
  }
</style>
