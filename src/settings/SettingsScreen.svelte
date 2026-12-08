<script lang="ts">
  // 32 号票：设置页容器。32c 第一阶段起它是左侧抽屉的内容（照官方 `SettingsPanel`：侧栏 170 + 内容 400，见 `settingsDrawerMotion.ts`）。
  // 结构：左侧分区导航（点击滚到分区，`SettingsPanel.cs:286-296`）；右侧内容列，顶部是搜索框（`SettingsPanel.cs:142`，打开即聚焦，
  // `:190-191`），下面是分区与条目。搜索是就地过滤：不匹配的条目隐藏、空分区整块隐藏、没有匹配时给空状态（`settingsSearch.ts`）。
  //
  // 挂载方式：`App.svelte` 把本组件放进 `.settings-overlay`（抽屉的定位与滑入滑出都在那一层），焦点陷阱与背景 `inert` 也在 App 里做。
  // 本组件只负责抽屉内部：Escape 关闭、Tab 在抽屉内循环。
  //
  // 32d 2b（D304）：改键界面不再常驻主面板，输入分区只放一个「配置」按钮，点开改键子面板（官方 `BindingSettings.cs:18-28`、
  // `SettingsOverlay.cs:107-132`、`SettingsSubPanel`、`KeyBindingPanel.cs`）。子面板开着时：侧栏收到 70 并变暗，主内容淡出并左移 400，
  // 子面板（侧栏 170 + 内容 400）在收起后的侧栏右侧滑入。时长与缓动取 `keybindSubPanel.ts` 的常数，下面以 CSS 变量传进样式。
  // 主内容与侧栏在子面板开着时 `inert`（官方 `SettingsOverlay.AcceptsFocus`：子面板开着时主面板不接焦点，`SettingsOverlay.cs:75`）。

  import { CHANNEL_CAPS } from '../channel/platform.ts'
  import { onMount, tick, untrack } from 'svelte'
  import KeybindsPanel from './KeybindsPanel.svelte'
  // 32f：每个条目右缘的「恢复默认」（官方 `SettingsItemV2` + `SettingsRevertToDefaultButton`）。判定与恢复都在 `revertToDefault.ts`，这里只给每个条目接线：
  // `atDefault` 读本地镜像与设置定义里的缺省与精度，`onRevert` 把缺省写回存储并更新镜像。
  import SettingItem from './SettingItem.svelte'
  import { atDefaultOf, revertSetting } from './revertToDefault.ts'
  import Icon from '../shell/Icon.svelte'
  import RulesetIcon from '../screens/RulesetIcon.svelte'
  import { APP_NAME, APP_VERSION } from './buildInfo.ts'
  import type { RulesetId } from '../beatmap/types.ts'
  import Dropdown from '../shell/Dropdown.svelte'
  // 33 段 A：通用 > 语言（官方 `GeneralSection.cs:25-26`、`LanguageSettings.cs:24-40`）。语言、元数据开关、24 小时制三个设置的读取方在 `src/i18n/index.ts`，这里只改存储。
  import { LANGUAGES, languageNativeName, type Language } from '../i18n/languages.ts'
  import { currentLanguage, t } from '../i18n/index.ts'
  import { CommonStrings } from '../i18n/strings/common.ts'
  import { FirstRunStrings } from '../i18n/strings/firstRun.ts'
  import { GeneralSettingsStrings } from '../i18n/strings/generalSettings.ts'
  import { OffsetStrings } from '../i18n/strings/offset.ts'
  import { SettingsScreenStrings } from '../i18n/strings/settingsScreen.ts'
  import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
  import { StorageStrings } from '../i18n/strings/storage.ts'
  import {
    CONTENT_SLIDE_MS,
    PANEL_FADE_MS,
    PANEL_TRANSITION_MS,
    PANEL_WIDTH,
    SECTIONS_FADE_IN_MS,
    SECTIONS_FADE_OUT_MS,
    SIDEBAR_COLLAPSED_WIDTH,
    SIDEBAR_DIM_MS,
    SIDEBAR_TRANSITION_MS,
    SIDEBAR_UNDIM_MS,
  } from './keybindSubPanel.ts'
  import { getSetting, setSetting } from './store.ts'
  import { sliderTrackFill } from './sliderTrack.ts'
  // 48v：「连击色归一化」方向键每次 5%（官方没设 `KeyboardStep`，`SliderBar.cs:193`）；背景压暗、模糊官方显式 0.01，不挂。
  import { sliderKeyboardStep } from './sliderKeyboardStep.ts'
  import { MENU_PARALLAX_SCALE_MAX, MENU_PARALLAX_SCALE_MIN, SETTINGS_SCHEMA, type FrameSyncMode, type HotkeyStyle, type HudVisibilityMode, type KeyCounterStyle, type LegacySkinFidelity } from './schema.ts'
  import {
    SETTINGS_SECTIONS,
    searchSettings,
    settingsItemLabel,
    settingsItemsForDevice,
    settingsSectionTitle,
    settingsSubsectionTitle,
    type SettingsSectionId,
  } from './settingsSearch.ts'
  import { deviceProfile } from '../platform/deviceProfile.ts'
  import { fullscreenAvailable, isFullscreen, toggleFullscreen } from '../platform/screenControls.ts'
  import { PlatformStrings } from '../i18n/strings/platform.ts'
  // 41：快捷操作里两个外链的去处——官方指向 wiki 与论坛，本站一律指向本项目仓库。
  // 86：两个外链的开关与地址都在 `projectLinks.ts`，构建时可整体隐藏。
  import { ISSUES_URL, PROJECT_URL } from './projectLinks.ts'
  import { cancelPendingLanguageSwitch, switchLanguage } from '../i18n/languageSwitch.ts'
  import { focusableWithin, nextFocusIndex } from './drawerFocus.ts'
  // 123（E-09、E-13）：侧栏当前分区与点击跳转的滚动曲线（官方 `SectionsContainer.cs` / `ScrollContainer.cs`），纯函数在 `settingsNav.ts`。
  import { currentSectionId, scrollTargetForSection, stepScrollToward } from './settingsNav.ts'
  // 32c 第二阶段（第一阶段审查裁定 4）：搜索框常驻焦点，规则与官方出处见 `settingsSearchFocus.ts`。
  import { shouldHandBackToDrawerSearch, type DrawerSearchContext } from './settingsSearchFocus.ts'
  import { isOverlayOpen, markKeyConsumedByOverlay } from '../shell/overlayGate.ts'
  import { classifyKeyTarget, textKeyEventOf } from '../screens/textBoxKeys.ts'
  // 39b 号票：`.osk` 导入真正接进游玩——见 `src/skin/currentSkin.ts` 头注释；三个合成开关
  // （谱面皮肤/谱面颜色/谱面打击音，官方 `BeatmapSkinProvidingContainer.cs:13-19` 默认全开）的
  // UI 状态也落在这里。
  // 39l：皮肤一节是官方 `SkinSection.cs` 的结构——「当前皮肤」下拉（含「随机皮肤」一项）、改名、删除（导出不做，Q13）；
  // 列表、选中、导入、删除、改名都经皮肤库（`currentSkin.ts` 的 `getSkinList` 等），本组件不持有第二份皮肤状态。
  import {
    deleteAllSkins,
    deleteSkin,
    getSelectedSkinId,
    getSkinList,
    getDesiredSkinSwitches,
    importSkin,
    onLibraryChanged,
    onSkinChanged,
    onSkinSwitchesChanged,
    renameSkin,
    selectRandomSkin,
    selectSkin,
    setSkinSwitches,
  } from '../skin/currentSkin.ts'
  import { BUILTIN_SKIN_ID, RANDOM_SKIN_ID, type SkinEntry } from '../skin/skinLibrary.ts'
  import { DEFAULT_COMPOSED_SKIN_SWITCHES } from '../skin/import/ComposedSkin.ts'
  import { readStoredFidelity, setLegacySkinFidelity } from '../skin/legacyFidelity.ts'
  import { pushError, pushInfo } from '../shell/notifications.ts'
  import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
  import { library, deleteAllBeatmapSets } from '../storage/library.ts'
  import { hiddenDifficultiesStore, restoreAllHiddenDifficulties } from '../storage/libraryFlags.ts'
  import { afterLocalLibraryChange } from '../storage/localLibraryChanged.ts'
  import { deleteAllScoresOfEveryMode } from '../arcade/scores/arcadeScoreStore.ts' // #160: the arcade scores are cleared too
  import { deleteAllRoamData } from '../roam/appRoam.ts'
  import { applyRoamCacheLimit, currentRoamCacheLimit } from '../roam/appRoamCache.ts'
  import { ROAM_CACHE_LIMIT_MAX, ROAM_CACHE_LIMIT_MIN, sanitizeRoamCacheLimit } from '../roam/roamCache.ts'
  import { deleteAllModPresets, modPresetStore } from '../mods/modPresets.ts'
  import { afterModPresetsChange } from '../mods/modPresetsChanged.ts'
  import { jukebox } from '../shell/jukebox.ts'
  import { attachBeatSync, resolveBeatSyncFrame, type BeatSyncHandle } from '../shell/beatSync.ts'
  import { adjustScrollSpeed, normaliseScrollSpeed, scrollSpeedLabel, SCROLL_SPEED_MAX, SCROLL_SPEED_MIN, SCROLL_SPEED_PRECISION } from '../modes/mania/scrollSpeed.ts'
  import type { ScrollDirection } from '../modes/mania/scrollDirection.ts'
  import type { TaikoVerticalTrackSetting } from '../modes/taiko/trackFrame.ts'
  import type { PlayfieldBorderStyle } from '../modes/osu/cursorVisuals.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import { DEFAULT_NEVER_FIXED_WIDTH } from '../shell/fixedWidth.ts'
  import ConfirmDialog from '../scores/ConfirmDialog.svelte'
  // 44 段 E：设置页的界面音效。官方 `SettingsPanel`（`pinned-b11b274d`）弹出播 `settings-pop-in`、声像 `-SFX_STEREO_STRENGTH`，收起播缺省的收起样本、声像同（`SettingsPanel.cs:62-63`，
  // 基类 `OsuFocusedOverlayContainer.cs:46-51,138-151`，只在可见状态真的变了才播）；改键子面板也是 `SettingsPanel`，开合各响一次。控件的声音（复选框 / 滑条 / 按钮 / 外链 / 表单行）
  // 由根元素上的一个委托 action 处理（`settingSounds.ts`，规则与出处在那里）；条目自带声音的（下拉、恢复默认、改键槽）用 `data-ui-sounds="own"` 跳过委托；
  // 三个文本框挂 `textInputSounds`（`OsuTextBox.cs:97-318`）；两个搜索框传 `allowCommit: false`（官方 `SearchTextBox`，`SearchTextBox.cs:13`，回车不播确认音）。
  import { settingControlSounds } from './settingSounds.ts'
  import { feedbackSample, textInputSounds } from '../audio/ui/textInputSounds.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { SFX_STEREO_STRENGTH } from '../audio/ui/uiSoundRules.ts'
  // 09b：音频 → 偏移调整（滑条、历史刻度、建议值与采纳、向导入口）。显示模型与数值在 `offset/`（有单测），这里只接线。
  import { offsetControlView, offsetExplanation, offsetValueLabel } from './offset/offsetControlView.ts'
  import { OFFSET_MAX_MS, OFFSET_MIN_MS, OFFSET_STEP_MS, settleOffsetMs } from './offset/offsetMath.ts'
  import { offsetSuggestionStore } from './offset/offsetSuggestion.ts'
  import { phoneLayout, touchTargets } from '../shell/phoneLayout.ts'
  // #192 U2：手机竖屏的设置是一块铺满宽的全屏面板：顶栏（标题 + ×）、横向滚动的分区标签、全宽单列的正文。
  import OverlayHeader from '../shell/mobile/OverlayHeader.svelte'

  interface Props {
    onClose?: () => void
    /** 09b：点「偏移向导」。`App.svelte` 收起抽屉、挂向导屏；向导关闭后再把抽屉打开。不传 = 没有去处（按钮仍显示）。 */
    onOpenOffsetWizard?: () => void
    /** 258：游玩的时钟还在走（休息等）时为真：向导按钮置灰并写明原因（`overlayGate.ts` 的 `offsetWizardBlockedFor`）。 */
    offsetWizardBlocked?: boolean
    /** 41：点「运行设置向导」（官方 `QuickActionSettings.cs:44`）。`App.svelte` 收起抽屉并打开首次运行向导。 */
    onRunSetupWizard?: () => void
    /** 123：抽屉是否展开。设置页常驻（官方 `SettingsOverlay` 只 Show / Hide、不重建），展开时才聚焦搜索框、响弹出音、挂节拍；关闭时响收起音、摘节拍。 */
    open?: boolean
    /** 230：抽屉收着时，外壳与每个分区在空闲回调里挂上之后调一次（同一个任务内）。`App.svelte` 借此把刚挂上的那一块的首次样式与布局提前付掉（`prewarmDrawerLayout`）。 */
    onIdleMounted?: (complete: boolean) => void
  }
  let { onClose, onOpenOffsetWizard, offsetWizardBlocked = false, onRunSetupWizard, open = false, onIdleMounted }: Props = $props()

  let fpsMeterEnabled = $state(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled))
  let keyCounterEnabled = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  // #158：按键计数器样式（经典 / Flow）。官方没有这一项（Flow 计数器在皮肤编辑器里加，`FlowKeyCounterDisplay.cs:14-58`），本仓用它代替（PRODUCT.md 登记的偏离）。
  let keyCounterStyle = $state<KeyCounterStyle>(getSetting(SETTINGS_SCHEMA.keyCounterStyle))
  // #198：导入的旧版皮肤对齐 lazer / stable（官方没有这一项，所有者裁定；缺省 stable）。读写都经 `legacyFidelity.ts`。
  let legacySkinFidelity = $state<LegacySkinFidelity>(readStoredFidelity(getSetting(SETTINGS_SCHEMA.legacySkinFidelity)))
  // 40：「始终显示游玩排行榜」（官方 `HUDSettings.cs:45-48`，`OsuSetting.GameplayLeaderboard`，默认开）；游玩里按 Tab 切的是同一个设置。
  let gameplayLeaderboardEnabled = $state(getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled))
  // 13hm：「必须按住键才能暂停游玩」「始终显示按住以暂停按钮」（官方 `HUDSettings.cs:49-58`，`OsuSetting.AlwaysRequireHoldingForPause` / `AlwaysShowHoldForMenuButton`，都默认关）。
  let alwaysRequireHoldingForPause = $state(getSetting(SETTINGS_SCHEMA.alwaysRequireHoldingForPause))
  let alwaysShowHoldForMenuButton = $state(getSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton))
  // 27：「显示回放设置浮层」（官方 `HUDSettings.cs:30-36`，`OsuSetting.ReplaySettingsOverlay`）；观看时 Ctrl+H 切的是同一个设置。
  let replaySettingsOverlayEnabled = $state(getSetting(SETTINGS_SCHEMA.replaySettingsOverlay))
  // 05b 号票主菜单屏修复轮 1：新增「主菜单提示」开关，对应官方
  // `osu.Game/Overlays/Settings/Sections/UserInterface/MainMenuSettings.cs` 的 `ShowMenuTips`。
  let menuTipsEnabled = $state(getSetting(SETTINGS_SCHEMA.menuTips))
  let songSelectBackgroundBlurEnabled = $state(getSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur))
  // 51 R2（P2-44）：mod 面板的两项设置在这里改（官方 `SongSelectSettings.cs:30-44`），选歌页的 mod 面板里不再内嵌控件。
  let modSelectHotkeyStyle = $state(getSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle))
  let modSelectTextSearchStartsActive = $state(getSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive))
  // 33 段 A：通用 > 语言三项。语言的初值走 `currentLanguage()`（存的值被改坏时按浏览器语言回退，与全站取词同一出处）。
  let language = $state<Language>(currentLanguage())
  let showUnicode = $state(getSetting(SETTINGS_SCHEMA.showUnicode))
  let prefer24HourTime = $state(getSetting(SETTINGS_SCHEMA.prefer24HourTime))
  // 32b 号票：音量三档 / 失焦淡出 / 滚轮锁音量 / HUD 可见性 / 游玩中鼠标按键——票面第 3/5 条。
  let volumeMaster = $state(getSetting(SETTINGS_SCHEMA.volumeMaster))
  let volumeMusic = $state(getSetting(SETTINGS_SCHEMA.volumeMusic))
  let volumeEffect = $state(getSetting(SETTINGS_SCHEMA.volumeEffect))
  let volumeHitsound = $state(getSetting(SETTINGS_SCHEMA.volumeHitsound))
  let volumeInactive = $state(getSetting(SETTINGS_SCHEMA.volumeInactive))
  let gameplayScrollLocksVolume = $state(getSetting(SETTINGS_SCHEMA.gameplayScrollLocksVolume))
  let hudVisibilityMode = $state(getSetting(SETTINGS_SCHEMA.hudVisibilityMode))
  let mouseButtonsEnabledInGameplay = $state(getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay))
  // 32d 2a：五个新控件（声像强度、首次断连、连击色归一化、首个物件增强可见、帧率上限）。照现有写法：开机从单例读一次，改动即写。
  let hitSoundPositionalLevel = $state(getSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel))
  // 16d：按住确认的激活时间（界面 → 通用），范围 0–500 ms、步长 50（官方 `OsuConfigManager.cs:191`）。
  let uiHoldActivationDelay = $state(getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay))
  function onHoldActivationDelayInput(e: Event): void {
    uiHoldActivationDelay = Number((e.currentTarget as HTMLInputElement).value)
    setSetting(SETTINGS_SCHEMA.uiHoldActivationDelay, uiHoldActivationDelay)
  }
  // #87：漫游缓存上限（维护 → 谱面），1–20 集、步长 1。拖动时只写设置，松手（`change`）才按新上限淘汰：调低会删缓存里的谱面，不能每一格删一次。
  let roamCacheLimit = $state(currentRoamCacheLimit())
  function onRoamCacheLimitInput(e: Event): void {
    roamCacheLimit = sanitizeRoamCacheLimit(Number((e.currentTarget as HTMLInputElement).value))
    setSetting(SETTINGS_SCHEMA.roamCacheLimit, roamCacheLimit)
  }
  let alwaysPlayFirstComboBreak = $state(getSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak))
  let comboColourNormalisation = $state(getSetting(SETTINGS_SCHEMA.comboColourNormalisation))
  let increaseFirstObjectVisibility = $state(getSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility))
  let frameSync = $state<FrameSyncMode>(getSetting(SETTINGS_SCHEMA.frameSync))
  // 05c：游玩 → 通用的「星幕喷泉」（官方 `Gameplay/GeneralSettings.cs:38-42`）。游玩屏每帧现取，改了立即生效。
  let hitLighting = $state(getSetting(SETTINGS_SCHEMA.hitLighting))
  let starFountains = $state(getSetting(SETTINGS_SCHEMA.starFountains))
  // 37b：游玩 → 谱面的「故事板与视频」，游玩 → 背景的压暗、模糊、间奏减弱、血量低时淡出 playfield（官方 `BeatmapSettings.cs:48-52`、`BackgroundSettings.cs:21-47`）。
  let showStoryboard = $state(getSetting(SETTINGS_SCHEMA.showStoryboard))
  let dimLevel = $state(getSetting(SETTINGS_SCHEMA.dimLevel))
  let blurLevel = $state(getSetting(SETTINGS_SCHEMA.blurLevel))
  let lightenDuringBreaks = $state(getSetting(SETTINGS_SCHEMA.lightenDuringBreaks))
  let fadePlayfieldWhenHealthLow = $state(getSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow))
  // 18b 段 C：taiko 命中动画两行（官方 `TaikoSettingsSubsection.cs:35-52`，`fetched-fc819e0`）。游玩中的渲染器每帧直接读这两项，改了立即生效。
  let taikoHitAnimationsEnabled = $state(getSetting(SETTINGS_SCHEMA.taikoHitAnimations))
  let taikoRateAdjustedHitAnimation = $state(getSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation))
  // #159：taiko 纵向下落轨道（官方没有）。游玩中的渲染器订阅它，改了立即重排。
  let taikoVerticalTrack = $state<TaikoVerticalTrackSetting>(getSetting(SETTINGS_SCHEMA.taikoVerticalTrack))
  // 20b B 段：规则集 → osu!mania 三项（官方 `ManiaSettingsSubsection.cs:34-53`）。同样：开机从单例读一次，改动即写。
  let maniaScrollDirection = $state<ScrollDirection>(getSetting(SETTINGS_SCHEMA.maniaScrollDirection))
  let maniaScrollSpeed = $state(getSetting(SETTINGS_SCHEMA.maniaScrollSpeed))
  let maniaTimingColouring = $state(getSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring))
  // 17e：用户界面 → 通用两项（官方 `UserInterface/GeneralSettings.cs:25-34`）。菜单光标读设置单例，改了立即生效。
  let cursorRotationEnabled = $state(getSetting(SETTINGS_SCHEMA.cursorRotation))
  let menuCursorSize = $state(getSetting(SETTINGS_SCHEMA.menuCursorSize))
  // 50h：同一小节的视差复选（官方 `GeneralSettings.cs:38-42`）。视差容器每帧读设置单例，改了立即生效。
  let menuParallaxScale = $state(getSetting(SETTINGS_SCHEMA.menuParallaxScale))
  // 17c：游玩 → 输入三项（官方 `Gameplay/InputSettings.cs:24-42`）与规则集 → osu! 五项（官方 `OsuSettingsSubsection.cs:30-55`）。游玩中的渲染器每帧直接读，改了立即生效。
  let gameplayCursorSize = $state(getSetting(SETTINGS_SCHEMA.gameplayCursorSize))
  let autoCursorSize = $state(getSetting(SETTINGS_SCHEMA.autoCursorSize))
  let gameplayCursorDuringTouch = $state(getSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch))
  let osuSnakingIn = $state(getSetting(SETTINGS_SCHEMA.sliderSnakingIn))
  let osuSnakingOut = $state(getSetting(SETTINGS_SCHEMA.sliderSnakingOut))
  let osuHitAnimations = $state(getSetting(SETTINGS_SCHEMA.osuHitAnimations))
  let osuCursorTrail = $state(getSetting(SETTINGS_SCHEMA.cursorTrailEnabled))
  let osuCursorRipples = $state(getSetting(SETTINGS_SCHEMA.cursorRippleEnabled))
  let osuPlayfieldBorderStyle = $state<PlayfieldBorderStyle>(getSetting(SETTINGS_SCHEMA.playfieldBorderStyle))

  // 32c 第一阶段：搜索（故事 315）。规则与关键词见 `settingsSearch.ts` 头注释。
  let query = $state('')
  // #159：触屏专用的两项（图形 > 渲染）只在触屏设备上参与搜索与渲染；桌面上的条目表与原来相同。
  const touchDevice = $derived($deviceProfile.input === 'touch')
  const fullscreenSupported = typeof document !== 'undefined' && fullscreenAvailable(document)
  const search = $derived(searchSettings(query, undefined, undefined, settingsItemsForDevice(touchDevice, fullscreenSupported)))
  let searchEl: HTMLInputElement | null = $state(null)

  // 123（E-08、E-09、E-13）：滚动容器、常驻的搜索条、侧栏当前分区、点击跳转的滚动动画。
  let bodyEl: HTMLElement | null = $state(null)
  let searchBarEl: HTMLElement | null = $state(null)
  let currentSection = $state<SettingsSectionId>('general')
  /** 点侧栏后锁定的分区：到用户自己再滚动为止，当前分区就是它（官方 `lastClickedSection`，`SectionsContainer.cs:172-175`）。 */
  let clickedSection: SettingsSectionId | null = null
  let scrollFrame = 0
  let navFrame = 0

  /** 123：设置页常驻之后，镜像值不能只在挂载时读一次——外面（游玩里的快捷键、音量浮层、偏移向导）改了存储，这里要在每次展开时重读。 */
  function resyncFromStore(): void {
    fpsMeterEnabled = getSetting(SETTINGS_SCHEMA.fpsMeterEnabled)
    touchPerformanceProfile = getSetting(SETTINGS_SCHEMA.touchPerformanceProfile)
    keyCounterEnabled = getSetting(SETTINGS_SCHEMA.keyCounterEnabled)
    keyCounterStyle = getSetting(SETTINGS_SCHEMA.keyCounterStyle)
    legacySkinFidelity = readStoredFidelity(getSetting(SETTINGS_SCHEMA.legacySkinFidelity))
    gameplayLeaderboardEnabled = getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled)
    alwaysRequireHoldingForPause = getSetting(SETTINGS_SCHEMA.alwaysRequireHoldingForPause)
    alwaysShowHoldForMenuButton = getSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton)
    replaySettingsOverlayEnabled = getSetting(SETTINGS_SCHEMA.replaySettingsOverlay)
    menuTipsEnabled = getSetting(SETTINGS_SCHEMA.menuTips)
    songSelectBackgroundBlurEnabled = getSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur)
    modSelectHotkeyStyle = getSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle)
    modSelectTextSearchStartsActive = getSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive)
    language = currentLanguage()
    showUnicode = getSetting(SETTINGS_SCHEMA.showUnicode)
    prefer24HourTime = getSetting(SETTINGS_SCHEMA.prefer24HourTime)
    volumeMaster = getSetting(SETTINGS_SCHEMA.volumeMaster)
    volumeMusic = getSetting(SETTINGS_SCHEMA.volumeMusic)
    volumeEffect = getSetting(SETTINGS_SCHEMA.volumeEffect)
    volumeHitsound = getSetting(SETTINGS_SCHEMA.volumeHitsound)
    volumeInactive = getSetting(SETTINGS_SCHEMA.volumeInactive)
    gameplayScrollLocksVolume = getSetting(SETTINGS_SCHEMA.gameplayScrollLocksVolume)
    hudVisibilityMode = getSetting(SETTINGS_SCHEMA.hudVisibilityMode)
    mouseButtonsEnabledInGameplay = getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)
    hitSoundPositionalLevel = getSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel)
    uiHoldActivationDelay = getSetting(SETTINGS_SCHEMA.uiHoldActivationDelay)
    alwaysPlayFirstComboBreak = getSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak)
    comboColourNormalisation = getSetting(SETTINGS_SCHEMA.comboColourNormalisation)
    increaseFirstObjectVisibility = getSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility)
    frameSync = getSetting(SETTINGS_SCHEMA.frameSync)
    hitLighting = getSetting(SETTINGS_SCHEMA.hitLighting)
    starFountains = getSetting(SETTINGS_SCHEMA.starFountains)
    showStoryboard = getSetting(SETTINGS_SCHEMA.showStoryboard)
    dimLevel = getSetting(SETTINGS_SCHEMA.dimLevel)
    blurLevel = getSetting(SETTINGS_SCHEMA.blurLevel)
    lightenDuringBreaks = getSetting(SETTINGS_SCHEMA.lightenDuringBreaks)
    fadePlayfieldWhenHealthLow = getSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow)
    taikoHitAnimationsEnabled = getSetting(SETTINGS_SCHEMA.taikoHitAnimations)
    taikoRateAdjustedHitAnimation = getSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation)
    taikoVerticalTrack = getSetting(SETTINGS_SCHEMA.taikoVerticalTrack)
    maniaScrollDirection = getSetting(SETTINGS_SCHEMA.maniaScrollDirection)
    maniaScrollSpeed = getSetting(SETTINGS_SCHEMA.maniaScrollSpeed)
    maniaTimingColouring = getSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring)
    cursorRotationEnabled = getSetting(SETTINGS_SCHEMA.cursorRotation)
    menuCursorSize = getSetting(SETTINGS_SCHEMA.menuCursorSize)
    menuParallaxScale = getSetting(SETTINGS_SCHEMA.menuParallaxScale)
    gameplayCursorSize = getSetting(SETTINGS_SCHEMA.gameplayCursorSize)
    autoCursorSize = getSetting(SETTINGS_SCHEMA.autoCursorSize)
    gameplayCursorDuringTouch = getSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch)
    osuSnakingIn = getSetting(SETTINGS_SCHEMA.sliderSnakingIn)
    osuSnakingOut = getSetting(SETTINGS_SCHEMA.sliderSnakingOut)
    osuHitAnimations = getSetting(SETTINGS_SCHEMA.osuHitAnimations)
    osuCursorTrail = getSetting(SETTINGS_SCHEMA.cursorTrailEnabled)
    osuCursorRipples = getSetting(SETTINGS_SCHEMA.cursorRippleEnabled)
    osuPlayfieldBorderStyle = getSetting(SETTINGS_SCHEMA.playfieldBorderStyle)
    audioOffsetMs = settleOffsetMs(getSetting(SETTINGS_SCHEMA.audioOffsetMs))
    offsetTicks = offsetSuggestionStore.ticks()
    offsetSuggestion = offsetSuggestionStore.suggestion()
  }

  // 32d 2b（D304）：改键子面板。`subPanelMounted` 在第一次打开时置真并一直保持：KeybindsPanel 挂上之后不再卸载，关了再开标签页等状态还在
  // （官方子面板也是常驻的，只切显隐）。子面板自己的搜索框与主面板的各管各的。
  let subPanelOpen = $state(false)
  let subPanelMounted = $state(false)
  let subQuery = $state('')
  let subPanelEl: HTMLElement | null = $state(null)
  let subSearchEl: HTMLInputElement | null = $state(null)
  let configureEl: HTMLButtonElement | null = $state(null)
  /** 动效常数以 CSS 变量传进样式（数值与出处在 `keybindSubPanel.ts`，单测逐条核对）。 */
  const subPanelMotionVars = [
    // 两个宽度是外层单位（46c：设置面板在屏幕层之外，`--s1`）。
    `--sp-collapsed-width: calc(var(--s1) * ${SIDEBAR_COLLAPSED_WIDTH})`,
    `--sp-panel-width: calc(var(--s1) * ${PANEL_WIDTH})`,
    `--sp-sidebar-ms: ${SIDEBAR_TRANSITION_MS}ms`,
    `--sp-dim-ms: ${SIDEBAR_DIM_MS}ms`,
    `--sp-undim-ms: ${SIDEBAR_UNDIM_MS}ms`,
    `--sp-sections-out-ms: ${SECTIONS_FADE_OUT_MS}ms`,
    `--sp-sections-in-ms: ${SECTIONS_FADE_IN_MS}ms`,
    `--sp-content-slide-ms: ${CONTENT_SLIDE_MS}ms`,
    `--sp-panel-slide-ms: ${PANEL_TRANSITION_MS}ms`,
    `--sp-panel-fade-ms: ${PANEL_FADE_MS}ms`,
  ].join('; ')

  /** 打开：焦点落到子面板的搜索框（官方 `SettingsPanel.PopIn` → `SearchTextBox.TakeFocus()`，`SettingsPanel.cs:190-191`）。
   *  要等一次渲染：此时子面板才从 `inert` 里出来。 */
  function openKeybindsSubPanel(): void {
    if (subPanelOpen) return
    subPanelMounted = true
    subPanelOpen = true
    uiSounds.play({ sample: 'settingsPopIn', pan: -SFX_STEREO_STRENGTH, tag: 'settings-subpanel-pop-in' })
    void tick().then(() => subSearchEl?.focus())
  }

  /** 关闭（返回钮、Esc）：焦点回到「配置」按钮。同样等一次渲染，主面板从 `inert` 里出来之后才能聚焦。 */
  function closeKeybindsSubPanel(): void {
    if (!subPanelOpen) return
    subPanelOpen = false
    uiSounds.play({ sample: 'overlayPopOut', pan: -SFX_STEREO_STRENGTH, tag: 'settings-subpanel-pop-out' })
    void tick().then(() => configureEl?.focus())
  }

  function onVolumeMasterInput(e: Event): void {
    volumeMaster = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.volumeMaster, volumeMaster)
  }
  // 09b：全局音频偏移（官方符号，正值 = 物件提前出现）。抽屉每次挂载时读一次；游玩中抽屉打不开，所以会话里的历史点只在挂载时与「采纳」之后变，不需要订阅。
  // 持久化的值可能越界或不是整数（系统边界），读进来先过 `settleOffsetMs`。**建议值绝不自动写进设置**（spec 故事 371）：只有 `applySuggestedOffset`（按钮）与向导的确认键写它。
  let audioOffsetMs = $state(settleOffsetMs(getSetting(SETTINGS_SCHEMA.audioOffsetMs)))
  let offsetTicks = $state(offsetSuggestionStore.ticks())
  let offsetSuggestion = $state(offsetSuggestionStore.suggestion())
  const offsetView = $derived(offsetControlView({ current: audioOffsetMs, suggestion: offsetSuggestion, playCount: offsetTicks.length }))
  function onAudioOffsetInput(e: Event): void {
    audioOffsetMs = settleOffsetMs(Number((e.currentTarget as HTMLInputElement).value))
    setSetting(SETTINGS_SCHEMA.audioOffsetMs, audioOffsetMs)
  }
  /** 官方 `AudioOffsetAdjustControl.cs:95-100`：有建议就写进当前值，然后清空历史。 */
  function applySuggestedOffset(): void {
    const adopted = offsetSuggestionStore.adopt()
    if (adopted !== null) {
      audioOffsetMs = adopted
      setSetting(SETTINGS_SCHEMA.audioOffsetMs, adopted)
    }
    offsetTicks = offsetSuggestionStore.ticks()
    offsetSuggestion = offsetSuggestionStore.suggestion()
  }
  /** 刻度的水平位置：与滑条 nub 中心走过的路程同构（半个 nub 宽到右端减半个 nub 宽，见 `.slider-row input[type='range']` 上方的注释），位置 = 这个建议值在滑条上的位置。 */
  function offsetTickLeft(position: number): string {
    return `calc(var(--settings-nub-width) / 2 + (100% - var(--settings-nub-width)) * ${position})`
  }

  function onVolumeMusicInput(e: Event): void {
    volumeMusic = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.volumeMusic, volumeMusic)
  }
  function onVolumeEffectInput(e: Event): void {
    volumeEffect = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.volumeEffect, volumeEffect)
  }
  function onVolumeHitsoundInput(e: Event): void {
    volumeHitsound = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.volumeHitsound, volumeHitsound)
  }
  function onVolumeInactiveInput(e: Event): void {
    volumeInactive = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.volumeInactive, volumeInactive)
  }
  function toggleGameplayScrollLocksVolume(): void {
    gameplayScrollLocksVolume = !gameplayScrollLocksVolume
    setSetting(SETTINGS_SCHEMA.gameplayScrollLocksVolume, gameplayScrollLocksVolume)
  }
  // 46i：下拉的选项表（顺序与文案沿用原生 <select> 的 <option>）。33 段 C：文案随界面语言走，所以是 `$derived`（读 `t()`）；与变更提示条（`osd.ts`）共用同一批 `Message`。
  const HUD_VISIBILITY_OPTIONS = $derived<readonly { value: HudVisibilityMode; label: string }[]>([
    { value: 'always', label: t(SettingsScreenStrings.hudAlways) },
    { value: 'hideDuringGameplay', label: t(SettingsScreenStrings.hudHideDuringGameplay) },
    { value: 'never', label: t(SettingsScreenStrings.hudNever) },
  ])
  const KEY_COUNTER_STYLE_OPTIONS = $derived<readonly { value: KeyCounterStyle; label: string }[]>([
    { value: 'classic', label: t(SettingsScreenStrings.keyCounterStyleClassic) },
    { value: 'flow', label: t(SettingsScreenStrings.keyCounterStyleFlow) },
  ])
  const LEGACY_SKIN_FIDELITY_OPTIONS = $derived<readonly { value: LegacySkinFidelity; label: string }[]>([
    { value: 'lazer', label: t(SettingsScreenStrings.skinLegacyFidelityLazer) },
    { value: 'stable', label: t(SettingsScreenStrings.skinLegacyFidelityStable) },
  ])
  function onLegacySkinFidelityChange(value: LegacySkinFidelity): void {
    legacySkinFidelity = value
    setLegacySkinFidelity(value)
  }
  function onKeyCounterStyleChange(value: KeyCounterStyle): void {
    keyCounterStyle = value
    setSetting(SETTINGS_SCHEMA.keyCounterStyle, keyCounterStyle)
  }
  const MOD_HOTKEY_STYLE_OPTIONS = $derived<readonly { value: HotkeyStyle; label: string }[]>([
    { value: 'sequential', label: t(SongSelectStrings.modsHotkeySequential) },
    { value: 'classic', label: t(SongSelectStrings.modsHotkeyClassic) },
  ])
  const FRAME_SYNC_OPTIONS = $derived<readonly { value: FrameSyncMode; label: string }[]>([
    { value: 'vsync', label: t(SettingsScreenStrings.frameSyncVsync) },
    { value: 'limit2x', label: t(SettingsScreenStrings.frameSync2x) },
    { value: 'limit4x', label: t(SettingsScreenStrings.frameSync4x) },
    { value: 'limit8x', label: t(SettingsScreenStrings.frameSync8x) },
    { value: 'unlimited', label: t(SettingsScreenStrings.frameSyncUnlimited) },
  ])
  const MANIA_SCROLL_DIRECTION_OPTIONS = $derived<readonly { value: ScrollDirection; label: string }[]>([
    { value: 'down', label: t(SettingsScreenStrings.directionDown) },
    { value: 'up', label: t(SettingsScreenStrings.directionUp) },
  ])
  const PLAYFIELD_BORDER_OPTIONS = $derived<readonly { value: PlayfieldBorderStyle; label: string }[]>([
    { value: 'none', label: t(SettingsScreenStrings.borderNone) },
    { value: 'corners', label: t(SettingsScreenStrings.borderCorners) },
    { value: 'full', label: t(SettingsScreenStrings.borderFull) },
  ])
  function onHudVisibilityModeChange(value: HudVisibilityMode): void {
    hudVisibilityMode = value
    setSetting(SETTINGS_SCHEMA.hudVisibilityMode, hudVisibilityMode)
  }
  function toggleMouseButtonsEnabledInGameplay(): void {
    mouseButtonsEnabledInGameplay = !mouseButtonsEnabledInGameplay
    setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, mouseButtonsEnabledInGameplay)
  }
  function onHitSoundPositionalLevelInput(e: Event): void {
    hitSoundPositionalLevel = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel, hitSoundPositionalLevel)
  }
  function toggleAlwaysPlayFirstComboBreak(): void {
    alwaysPlayFirstComboBreak = !alwaysPlayFirstComboBreak
    setSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak, alwaysPlayFirstComboBreak)
  }
  function onComboColourNormalisationInput(e: Event): void {
    comboColourNormalisation = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.comboColourNormalisation, comboColourNormalisation)
  }
  function toggleHitLighting(): void {
    hitLighting = !hitLighting
    setSetting(SETTINGS_SCHEMA.hitLighting, hitLighting)
  }
  function toggleStarFountains(): void {
    starFountains = !starFountains
    setSetting(SETTINGS_SCHEMA.starFountains, starFountains)
  }
  function toggleShowStoryboard(): void {
    showStoryboard = !showStoryboard
    setSetting(SETTINGS_SCHEMA.showStoryboard, showStoryboard)
  }
  function onDimLevelInput(e: Event): void {
    dimLevel = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.dimLevel, dimLevel)
  }
  function onBlurLevelInput(e: Event): void {
    blurLevel = Number((e.currentTarget as HTMLInputElement).value) / 100
    setSetting(SETTINGS_SCHEMA.blurLevel, blurLevel)
  }
  function toggleLightenDuringBreaks(): void {
    lightenDuringBreaks = !lightenDuringBreaks
    setSetting(SETTINGS_SCHEMA.lightenDuringBreaks, lightenDuringBreaks)
  }
  function toggleFadePlayfieldWhenHealthLow(): void {
    fadePlayfieldWhenHealthLow = !fadePlayfieldWhenHealthLow
    setSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow, fadePlayfieldWhenHealthLow)
  }
  function toggleIncreaseFirstObjectVisibility(): void {
    increaseFirstObjectVisibility = !increaseFirstObjectVisibility
    setSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility, increaseFirstObjectVisibility)
  }
  function onFrameSyncChange(value: FrameSyncMode): void {
    frameSync = value
    setSetting(SETTINGS_SCHEMA.frameSync, frameSync)
  }
  function toggleTaikoHitAnimations(): void {
    taikoHitAnimationsEnabled = !taikoHitAnimationsEnabled
    setSetting(SETTINGS_SCHEMA.taikoHitAnimations, taikoHitAnimationsEnabled)
  }
  function toggleTaikoRateAdjustedHitAnimation(): void {
    taikoRateAdjustedHitAnimation = !taikoRateAdjustedHitAnimation
    setSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation, taikoRateAdjustedHitAnimation)
  }
  /** 滚动速度的值标签里不进定宽格的字符：除数字以外的一切（单位 `ms`、括号、空格、小数点与各语言里的「速度」二字），只有数字走定宽。
   *  标签的文字随界面语言变（`scrollSpeedLabel`），所以按这一次的文字现算；中文时得到的集合与原来逐项列出的 `DEFAULT_NEVER_FIXED_WIDTH` + `m s （ ） 速 度` 相同。 */
  function nonDigitCharacters(text: string): readonly string[] {
    return [...new Set(Array.from(text).filter((ch) => !/[0-9]/.test(ch)))]
  }
  /** 偏移值「-26 ms」：数字定宽，单位 `ms` 保持自然宽（`m` 的前进宽是 `0` 的 1.64 倍，塞进数字格会和 `s` 叠在一起）。 */
  const OFFSET_VALUE_PLAIN: readonly string[] = [...DEFAULT_NEVER_FIXED_WIDTH, 'm', 's']
  const TAIKO_VERTICAL_TRACK_OPTIONS = $derived<readonly { value: TaikoVerticalTrackSetting; label: string }[]>([
    { value: 'auto', label: t(SettingsScreenStrings.taikoVerticalTrackAuto) },
    { value: 'always', label: t(SettingsScreenStrings.taikoVerticalTrackAlways) },
    { value: 'never', label: t(SettingsScreenStrings.taikoVerticalTrackNever) },
  ])
  function onTaikoVerticalTrackChange(value: TaikoVerticalTrackSetting): void {
    taikoVerticalTrack = value
    setSetting(SETTINGS_SCHEMA.taikoVerticalTrack, taikoVerticalTrack)
  }
  function onManiaScrollDirectionChange(value: ScrollDirection): void {
    maniaScrollDirection = value
    setSetting(SETTINGS_SCHEMA.maniaScrollDirection, maniaScrollDirection)
  }
  /** 滑块的值先过设置的落值规则（夹到 [1, 40]、按 0.1 取整，`ManiaRulesetConfigManager.cs:24`）再写。 */
  function onManiaScrollSpeedInput(e: Event): void {
    maniaScrollSpeed = normaliseScrollSpeed(Number((e.currentTarget as HTMLInputElement).value))
    setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, maniaScrollSpeed)
  }
  /** 官方滑块的键盘步长是 1（`ManiaSettingsSubsection.cs:43` 的 `KeyboardStep = 1`），原生 range 只能一个 step 走到底，所以方向键自己接。 */
  function onManiaScrollSpeedKeydown(e: KeyboardEvent): void {
    const amount = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (amount === 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    maniaScrollSpeed = adjustScrollSpeed(maniaScrollSpeed, amount)
    setSetting(SETTINGS_SCHEMA.maniaScrollSpeed, maniaScrollSpeed)
  }
  function toggleManiaTimingColouring(): void {
    maniaTimingColouring = !maniaTimingColouring
    setSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring, maniaTimingColouring)
  }
  /** 游玩光标大小的值标签，照官方 `LabelFormat = v => $"{v:0.##}x"`（`InputSettings.cs:27`）：最多两位小数、去掉多余的 0。 */
  function cursorSizeLabel(v: number): string {
    return `${Number(v.toFixed(2))}x`
  }
  function toggleCursorRotation(): void {
    cursorRotationEnabled = !cursorRotationEnabled
    setSetting(SETTINGS_SCHEMA.cursorRotation, cursorRotationEnabled)
  }
  /** 视差量滑条（官方 `FormSliderBar<float>`，0–2、步长 0.1，`OsuConfigManager.cs:141`）。 */
  function onMenuParallaxScaleInput(e: Event): void {
    menuParallaxScale = Number((e.currentTarget as HTMLInputElement).value)
    setSetting(SETTINGS_SCHEMA.menuParallaxScale, menuParallaxScale)
  }
  /** 值标签照官方 `LabelFormat = v => v == 0 ? CommonStrings.Disabled : FormSliderBar<float>.DefaultLabelFormat(v, true)`（`GeneralSettings.cs:41-42`、`AudioSettings.cs:29`）：0 显示「已禁用」，其余按百分比。 */
  function zeroIsDisabledLabel(v: number): string {
    return v === 0 ? t(SettingsScreenStrings.valueDisabled) : `${Math.round(v * 100)}%`
  }
  /** 菜单光标大小的值标签：与游玩光标大小同一个官方格式（`GeneralSettings.cs:36` 的 `LabelFormat = v => $"{v:0.##}x"`）。 */
  function onMenuCursorSizeInput(e: Event): void {
    menuCursorSize = Number((e.currentTarget as HTMLInputElement).value)
    setSetting(SETTINGS_SCHEMA.menuCursorSize, menuCursorSize)
  }
  function onGameplayCursorSizeInput(e: Event): void {
    gameplayCursorSize = Number((e.currentTarget as HTMLInputElement).value)
    setSetting(SETTINGS_SCHEMA.gameplayCursorSize, gameplayCursorSize)
  }
  function toggleAutoCursorSize(): void {
    autoCursorSize = !autoCursorSize
    setSetting(SETTINGS_SCHEMA.autoCursorSize, autoCursorSize)
  }
  function toggleGameplayCursorDuringTouch(): void {
    gameplayCursorDuringTouch = !gameplayCursorDuringTouch
    setSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch, gameplayCursorDuringTouch)
  }
  function toggleOsuSnakingIn(): void {
    osuSnakingIn = !osuSnakingIn
    setSetting(SETTINGS_SCHEMA.sliderSnakingIn, osuSnakingIn)
  }
  function toggleOsuSnakingOut(): void {
    osuSnakingOut = !osuSnakingOut
    setSetting(SETTINGS_SCHEMA.sliderSnakingOut, osuSnakingOut)
  }
  function toggleOsuHitAnimations(): void {
    osuHitAnimations = !osuHitAnimations
    setSetting(SETTINGS_SCHEMA.osuHitAnimations, osuHitAnimations)
  }
  function toggleOsuCursorTrail(): void {
    osuCursorTrail = !osuCursorTrail
    setSetting(SETTINGS_SCHEMA.cursorTrailEnabled, osuCursorTrail)
  }
  function toggleOsuCursorRipples(): void {
    osuCursorRipples = !osuCursorRipples
    setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, osuCursorRipples)
  }
  function onOsuPlayfieldBorderStyleChange(value: PlayfieldBorderStyle): void {
    osuPlayfieldBorderStyle = value
    setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, osuPlayfieldBorderStyle)
  }
  // 39c 号票：皮肤状态不能只在挂载时读一次——刷新后 `App.svelte` 的 `restoreCurrentSkin()` 跑完之前打开设置页可能还没恢复完，
  // 所以要订阅变化保持同步（无论"恢复流程比设置页先/后跑完"都能拿到最终答案，不需要用户手动刷新）。
  // 39l：列表与选中来自皮肤库，订阅 `onLibraryChanged`（导入、切换、改名、删除、恢复读完索引都会通知；快捷键切皮肤时设置页开着也跟着变）。
  let skinEntries = $state<SkinEntry[]>(getSkinList())
  let selectedSkinId = $state(getSelectedSkinId())
  const selectedSkinName = $derived(skinEntries.find((e) => e.id === selectedSkinId)?.name ?? '')
  // 48x：下拉条目是显示名「名字 (作者)」（官方 `SkinDropdown.GenerateItemText` = `ToString()`，SkinSection.cs:134）；删除确认与改名框仍用名字（`selectedSkinName`，:247）。
  const skinOptions = $derived(skinEntries.map((entry) => ({ value: entry.id, label: entry.displayName })))
  /** 内置皮肤不能改名也不能删（官方 `SkinSection.cs:160-161`、`:232`：按钮在受保护的皮肤上禁用）。 */
  const skinIsBuiltin = $derived(selectedSkinId === BUILTIN_SKIN_ID)
  function refreshSkinLibraryView(): void {
    skinEntries = getSkinList()
    selectedSkinId = getSelectedSkinId()
  }
  function refreshSkinSwitches(): void {
    const switches = getDesiredSkinSwitches()
    beatmapSkinsEnabled = switches.beatmapSkins
    beatmapColoursEnabled = switches.beatmapColours
    beatmapHitsoundsEnabled = switches.beatmapHitsounds
  }
  const initialSkinSwitches = getDesiredSkinSwitches()
  let beatmapSkinsEnabled = $state(initialSkinSwitches.beatmapSkins)
  let beatmapColoursEnabled = $state(initialSkinSwitches.beatmapColours)
  let beatmapHitsoundsEnabled = $state(initialSkinSwitches.beatmapHitsounds)

  function toggleBeatmapSkins(): void {
    beatmapSkinsEnabled = !beatmapSkinsEnabled
    setSkinSwitches({ beatmapSkins: beatmapSkinsEnabled })
  }

  function toggleBeatmapColours(): void {
    beatmapColoursEnabled = !beatmapColoursEnabled
    setSkinSwitches({ beatmapColours: beatmapColoursEnabled })
  }

  function toggleBeatmapHitsounds(): void {
    beatmapHitsoundsEnabled = !beatmapHitsoundsEnabled
    setSkinSwitches({ beatmapHitsounds: beatmapHitsoundsEnabled })
  }

  function toggleFpsMeter(): void {
    fpsMeterEnabled = !fpsMeterEnabled
    setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, fpsMeterEnabled)
  }

  // #159：触屏流畅档（`platform/mobileQuality.ts`）与全屏按钮（`platform/screenControls.ts`）。全屏被拒（内嵌 WebView 不给）时按钮置灰、下面写一句原因。
  let touchPerformanceProfile = $state(getSetting(SETTINGS_SCHEMA.touchPerformanceProfile))
  let fullscreenOn = $state(typeof document !== 'undefined' && isFullscreen(document))
  let fullscreenDenied = $state(false)
  function toggleTouchPerformance(): void {
    touchPerformanceProfile = !touchPerformanceProfile
    setSetting(SETTINGS_SCHEMA.touchPerformanceProfile, touchPerformanceProfile)
  }
  async function onFullscreenClick(): Promise<void> {
    const outcome = await toggleFullscreen(document)
    if (outcome === 'denied' || outcome === 'unavailable') fullscreenDenied = true
    fullscreenOn = isFullscreen(document)
  }
  $effect(() => {
    if (!fullscreenSupported) return
    const sync = (): void => void (fullscreenOn = isFullscreen(document))
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('webkitfullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('webkitfullscreenchange', sync)
    }
  })

  function toggleReplaySettingsOverlay(): void {
    replaySettingsOverlayEnabled = !replaySettingsOverlayEnabled
    setSetting(SETTINGS_SCHEMA.replaySettingsOverlay, replaySettingsOverlayEnabled)
  }

  function toggleKeyCounter(): void {
    keyCounterEnabled = !keyCounterEnabled
    setSetting(SETTINGS_SCHEMA.keyCounterEnabled, keyCounterEnabled)
  }

  function toggleGameplayLeaderboard(): void {
    gameplayLeaderboardEnabled = !gameplayLeaderboardEnabled
    setSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, gameplayLeaderboardEnabled)
  }

  function toggleAlwaysRequireHoldingForPause(): void {
    alwaysRequireHoldingForPause = !alwaysRequireHoldingForPause
    setSetting(SETTINGS_SCHEMA.alwaysRequireHoldingForPause, alwaysRequireHoldingForPause)
  }

  function toggleAlwaysShowHoldForMenuButton(): void {
    alwaysShowHoldForMenuButton = !alwaysShowHoldForMenuButton
    setSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton, alwaysShowHoldForMenuButton)
  }

  function toggleMenuTips(): void {
    menuTipsEnabled = !menuTipsEnabled
    setSetting(SETTINGS_SCHEMA.menuTips, menuTipsEnabled)
  }

  // 33 段 A：选项是各语言的本语名称（官方 `Language` 枚举的描述同样是本语名，`Language.cs`），不随界面语言翻译。
  const LANGUAGE_OPTIONS: readonly { value: Language; label: string }[] = LANGUAGES.map((value) => ({ value, label: languageNativeName(value) }))
  function onLanguageChange(value: Language): void {
    language = value
    // #76：韩文的字面要先载好再生效（`languageSwitch.ts`），否则切换后文字空白一两秒。
    void switchLanguage(value)
  }

  function toggleShowUnicode(): void {
    showUnicode = !showUnicode
    setSetting(SETTINGS_SCHEMA.showUnicode, showUnicode)
  }

  function togglePrefer24HourTime(): void {
    prefer24HourTime = !prefer24HourTime
    setSetting(SETTINGS_SCHEMA.prefer24HourTime, prefer24HourTime)
  }

  function onModSelectHotkeyStyleChange(value: HotkeyStyle): void {
    modSelectHotkeyStyle = value
    setSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle, modSelectHotkeyStyle)
  }

  function toggleModSelectTextSearchStartsActive(): void {
    modSelectTextSearchStartsActive = !modSelectTextSearchStartsActive
    setSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive, modSelectTextSearchStartsActive)
  }

  function toggleSongSelectBackgroundBlur(): void {
    songSelectBackgroundBlurEnabled = !songSelectBackgroundBlurEnabled
    setSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur, songSelectBackgroundBlurEnabled)
  }

  /** `.osk` 导入触发点——CLAUDE.md 硬规则"任何错误与提示都要有去处，不许静默失败"落到这里：
   *  `loadOsk` 永不抛（见其头注释），但会返回 `{ ok: false }`，调用方必须自己把这个失败结果
   *  变成用户能看见的东西，否则就是又一处"技术上没崩溃、用户以为点了没反应"的静默失败。 */
  async function handleSkinFileChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = '' // 允许连续两次选同一个文件都能触发 change
    if (!file) return

    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch (err) {
      console.warn(`Skin file could not be read: ${file.name}`, err)
      pushError(t(SettingsScreenStrings.skinReadFailed))
      return
    }
    // 解析、起名、判重、写库都在 `importSkin` 里；列表由 `onLibraryChanged` 订阅同步，这里不持有第二份状态。
    const result = await importSkin(file.name, bytes)
    if (!result.ok) {
      pushError(t(SettingsScreenStrings.skinLoadFailed, { error: result.error }))
      return
    }
    skinImportStatus = result.name
    // #170：导入成功就切到它，通知写明已在用（与窗口拖放单个皮肤同一形态，`importFlow.ts` 的 `runSkins`）。有意偏离官方：官方完成通知点了才切
    // （`RealmArchiveModelImporter.cs:183-190`、`OsuGame.cs:1076`）。换回去是上面「当前皮肤」下拉一步。
    await selectSkin(result.id)
    pushInfo(`${t(StorageStrings.skinImportedOne, { name: result.displayName })}${t(StorageStrings.skinNowUsing)}`)
  }

  /** 下拉选了一项。选「随机皮肤」时下拉的值不变（受控组件，`value` 仍是当前皮肤），再随机选一套：「随机」这一项从不成为当前皮肤
   *  （官方 `SkinSection.cs:101-107`：先把选中设回旧值，再 `SelectRandomSkin()`）。 */
  function onSkinSelectChange(id: string): void {
    if (id === RANDOM_SKIN_ID) {
      void selectRandomSkin()
      return
    }
    void selectSkin(id)
  }

  /** 删掉当前这套，回到内置默认外观（官方 `SkinSection.cs:253-257`：删除之后 `CurrentSkinInfo.SetDefault()`）。点完当场生效，不需要刷新页面。 */
  function handleDeleteCurrentSkin(): void {
    void deleteSkin(selectedSkinId)
    pushInfo(t(SettingsScreenStrings.skinRestored))
  }

  /** 42 号票第一段：「删除」（官方 `DeleteSkinButton`）先开确认框（危险钮，按住确认），确认后才调 `handleDeleteCurrentSkin`。 */
  let skinDeleteOpen = $state(false)
  let skinDeleteEl: HTMLButtonElement | null = $state(null)
  let skinImportEl: HTMLInputElement | null = $state(null)
  let skinImportButtonEl: HTMLButtonElement | null = $state(null)
  /** 最近一次导入成功的皮肤名（状态行）；没导入过是 `null`。 */
  let skinImportStatus = $state<string | null>(null)

  /** 42 号票第二段（第 4 条修改）：确认框关掉之后的焦点。确认 ⇒ 「删除」钮因内置皮肤而禁用，焦点交给皮肤导入的控件；
   *  取消 ⇒ 「删除」钮还在，回到它。 */
  function returnFocusAfterSkinDelete(confirmed: boolean): void {
    if (!confirmed && skinDeleteEl?.isConnected) skinDeleteEl.focus()
    else skinImportButtonEl?.focus()
  }

  // ---- 300 维护分区（官方 `MaintenanceSection.cs:22-33`）----
  // 「恢复全部隐藏难度」不弹确认、不提示（官方 `BeatmapSettings.cs:69-74`，`BeatmapManager.cs:277-289`）。其余四个是危险动作：先开确认框，按住确认才执行。
  // 动作直接生效，没有回收站（本仓没有软删除，见 `storage/library.ts` 的 `deleteBeatmapSet`）。
  type MaintenanceKind = 'beatmaps' | 'skins' | 'scores' | 'mod-presets'
  /** 危险确认框开着的是哪一项；`null` 为关。 */
  let maintenanceConfirm = $state<MaintenanceKind | null>(null)
  /** 打开确认框（或点「恢复全部隐藏」）的那颗按钮：框关掉、动作跑完之后焦点还给它。动作进行中维护分区的按钮都禁用（官方 `BeatmapSettings.cs:30-34`）。 */
  let maintenanceTrigger: HTMLButtonElement | null = $state(null)
  /** 300：维护动作进行中为真，维护分区的按钮都禁用（官方 `BeatmapSettings.cs:30-34`：`Enabled.Value = false`，跑完再恢复）。 */
  let maintenanceBusy = $state(false)
  const MAINTENANCE_CONFIRM_TEXT = {
    beatmaps: SettingsScreenStrings.maintenanceConfirmBeatmaps,
    skins: SettingsScreenStrings.maintenanceConfirmSkins,
    scores: SettingsScreenStrings.maintenanceConfirmScores,
    'mod-presets': SettingsScreenStrings.maintenanceConfirmModPresets,
  } as const

  function openMaintenanceConfirm(kind: MaintenanceKind, trigger: HTMLButtonElement): void {
    maintenanceTrigger = trigger
    maintenanceConfirm = kind
  }

  function returnFocusAfterMaintenance(): void {
    if (maintenanceTrigger?.isConnected) maintenanceTrigger.focus()
  }

  /** 确认框的「确认」：先收框，再动存储（同选歌页的删除：框收了，存储慢也不会让按满的框一直开着）。 */
  function confirmMaintenance(): void {
    const kind = maintenanceConfirm
    maintenanceConfirm = null
    if (kind !== null) runMaintenance(kind).catch(ignoreReportedStorageFailure)
  }

  /** 「删除全部」各类的完成提示（官方 `ModelManager.cs` 的 `Delete`；模组预设照 `MaintenanceSettingsStrings.cs`）。 */
  const MAINTENANCE_RESULT_TEXT = {
    beatmaps: { deleted: SettingsScreenStrings.maintenanceBeatmapsDeleted, none: SettingsScreenStrings.maintenanceBeatmapsNone },
    skins: { deleted: SettingsScreenStrings.maintenanceSkinsDeleted, none: SettingsScreenStrings.maintenanceSkinsNone },
    scores: { deleted: SettingsScreenStrings.maintenanceScoresDeleted, none: SettingsScreenStrings.maintenanceScoresNone },
    'mod-presets': { deleted: SettingsScreenStrings.maintenanceModPresetsDeleted, none: SettingsScreenStrings.maintenanceModPresetsNone },
  } as const

  /** 各类改动走各自的通道，收尾都照常通知，成功失败都一样（`afterLocalLibraryChange` / `afterModPresetsChange`）；
   *  皮肤库的变动由 `currentSkin.ts` 自己通知（`onLibraryChanged`）。模组预设不走谱面库的通道，选歌页不因此刷新。 */
  /** #87：删全部谱面、删全部成绩时连同漫游的历史与会话快照一起清（`osu-web-roam-history`、`osu-web-roam-session`），内存里的会话一并作废；
   *  删全部谱面再清漫游缓存与墓碑，删全部成绩再清墓碑（`roam/roamCache.ts` 的 `clearRoamData`）。
   *  漫游这一步失败（存储失败已由存储边界上报）不改变主动作的结果。 */
  async function withRoamCleared(kind: 'beatmaps' | 'scores', deleted: Promise<boolean>): Promise<boolean> {
    const result = await deleted
    await deleteAllRoamData(kind).catch((error: unknown) => console.error('[roam] clearing roam data failed', error))
    return result
  }

  function deleteAllOf(kind: MaintenanceKind): Promise<boolean> {
    switch (kind) {
      case 'beatmaps':
        return withRoamCleared('beatmaps', afterLocalLibraryChange(() => deleteAllBeatmapSets(library)))
      case 'skins':
        return deleteAllSkins()
      case 'scores':
        return withRoamCleared('scores', afterLocalLibraryChange(() => deleteAllScoresOfEveryMode()))
      case 'mod-presets':
        return afterModPresetsChange(() => deleteAllModPresets(modPresetStore))
    }
  }

  /** 动作收尾：按钮这时才恢复可用。动作进行中焦点在被禁用的按钮上（或确认框关掉时还给它的焦点落空），这里把它还回去。 */
  async function endMaintenance(): Promise<void> {
    maintenanceBusy = false
    await tick()
    if (document.activeElement === null || document.activeElement === document.body) returnFocusAfterMaintenance()
  }

  async function runMaintenance(kind: MaintenanceKind): Promise<void> {
    maintenanceBusy = true
    try {
      const deleted = await deleteAllOf(kind)
      pushInfo(t(deleted ? MAINTENANCE_RESULT_TEXT[kind].deleted : MAINTENANCE_RESULT_TEXT[kind].none))
    } finally {
      await endMaintenance()
    }
  }

  async function runRestoreAllHidden(trigger: HTMLButtonElement): Promise<void> {
    maintenanceTrigger = trigger
    maintenanceBusy = true
    try {
      await afterLocalLibraryChange(() => restoreAllHiddenDifficulties(hiddenDifficultiesStore))
    } finally {
      await endMaintenance()
    }
  }

  // 改名（官方 `RenameSkinPopover`，`SkinSection.cs:261-317`：输入框占位「Skin name」、打开时填入当前名并全选、回车或点保存提交）。
  // 官方是锚在按钮下的浮层；这里是按钮下展开的一行，提交与取消后焦点回到「改名」钮。
  let skinRenameOpen = $state(false)
  let skinRenameText = $state('')
  /** 打开时记下改的是哪一套：提交时即使选中已经被快捷键切走，改的仍是打开时那一套。 */
  let skinRenameTargetId = ''
  let skinRenameInput: HTMLInputElement | null = $state(null)
  let skinRenameButtonEl: HTMLButtonElement | null = $state(null)

  function openSkinRename(): void {
    skinRenameTargetId = selectedSkinId
    skinRenameText = selectedSkinName
    skinRenameOpen = true
  }

  function closeSkinRename(): void {
    skinRenameOpen = false
    skinRenameButtonEl?.focus()
  }

  function commitSkinRename(): void {
    const name = skinRenameText.trim()
    if (name === '') return
    void renameSkin(skinRenameTargetId, name)
    closeSkinRename()
  }

  function onSkinRenameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitSkinRename()
    } else if (event.key === 'Escape') {
      // 只收改名这一行，不让抽屉跟着关（抽屉的 Escape 处理看 `defaultPrevented`）。
      event.preventDefault()
      closeSkinRename()
    }
  }

  // 输入框一出现就聚焦并全选（官方 `RenameSkinPopover.PopIn`：`SelectAllOnFocus`、`TakeFocus()`）。
  $effect(() => {
    if (skinRenameInput) {
      skinRenameInput.focus()
      skinRenameInput.select()
    }
  })
  // 内置皮肤没有改名可言：选中切到内置（快捷键）时把展开的这一行收起来。
  $effect(() => {
    if (skinIsBuiltin) skinRenameOpen = false
  })

  let rootEl: HTMLElement | null = $state(null)
  /** 背景光晕层（46b，原先是根节点的 `::before`）：逐帧节拍属性的写入点。 */
  let glowEl: HTMLElement | null = $state(null)
  let beatHandle: BeatSyncHandle | null = null

  /** 当前可见分区（搜索会把整块分区藏掉）的位置与高度，滚动内容坐标系。 */
  function visibleSectionBoxes(): { id: SettingsSectionId; top: number; height: number }[] {
    if (!bodyEl) return []
    const bodyTop = bodyEl.getBoundingClientRect().top
    const boxes: { id: SettingsSectionId; top: number; height: number }[] = []
    for (const section of SETTINGS_SECTIONS) {
      const el = bodyEl.querySelector<HTMLElement>(`[data-section="${section.id}"]`)
      if (!el || el.hidden) continue
      const rect = el.getBoundingClientRect()
      boxes.push({ id: section.id, top: rect.top - bodyTop + bodyEl.scrollTop, height: rect.height })
    }
    return boxes
  }

  /** 算当前分区（官方 `SectionsContainer.UpdateAfterChildren`，`:172-199`），点击跳转期间锁定在点中的那个。 */
  function updateCurrentSection(): void {
    if (!bodyEl) return
    // 常驻的搜索条盖在滚动区顶部：`scrollIntoView`、Tab 聚焦把控件滚到「顶」时不能落在它下面，所以把它的高度记成滚动内边距。
    const barHeight = searchBarEl?.offsetHeight ?? 0
    if (barHeight > 0) bodyEl.style.scrollPaddingTop = `${barHeight}px`
    const boxes = visibleSectionBoxes()
    const locked = clickedSection !== null && boxes.some((box) => box.id === clickedSection)
    const id = locked ? clickedSection : currentSectionId(boxes, bodyEl.scrollTop, bodyEl.scrollHeight - bodyEl.clientHeight, searchBarEl?.offsetHeight ?? 0, bodyEl.clientHeight)
    if (id) currentSection = id as SettingsSectionId
  }

  function onBodyScroll(): void {
    if (navFrame !== 0) return
    navFrame = requestAnimationFrame(() => {
      navFrame = 0
      updateCurrentSection()
    })
  }

  function stopScrollAnimation(): void {
    if (scrollFrame !== 0) cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
  }

  /** 用户自己动手滚（滚轮、触摸、按下滚动条、翻页键）：停掉跳转动画，当前分区回到按滚动位置算（官方 `UserScrolling` 清掉 `lastClickedSection`，`:166-168`）。 */
  function onUserScrollIntent(): void {
    stopScrollAnimation()
    clickedSection = null
  }

  /** 侧栏点击：滚到对应分区（官方 `SettingsPanel.cs:286-296`，`SectionsContainer.ScrollTo(section)`）。
   *  不用浏览器的 `behavior: 'smooth'`：它的时长因平台而异（远端 Linux 约 1 s、本机 Windows 一帧瞬跳）。官方是指数衰减追目标（每毫秒 exp(−0.01)，90% 约 230 ms，
   *  `ScrollContainer.cs:110`、`:555`），目标是分区顶落在可视高度 10% 处（`SectionsContainer.cs:41-45`、`:195-198`）；这里逐帧按时间积分，目标每帧重算（分区高度变了也跟得上）。 */
  // #192 U2：竖屏的分区标签横排、可横向滚动；当前分区（点标签或滚正文时变）的标签滚进标签条可见的范围里。
  const portraitLayout = $derived($phoneLayout === 'portrait')
  let navEl = $state<HTMLElement | null>(null)
  $effect(() => {
    const id = currentSection
    const nav = navEl
    if (!portraitLayout || !nav || !open) return
    untrack(() => {
      const item = nav.querySelector<HTMLElement>(`[data-testid="settings-nav-${id}"]`)
      if (!item) return
      const left = item.offsetLeft
      const right = left + item.offsetWidth
      const pad = 16
      if (left - pad < nav.scrollLeft) nav.scrollTo({ left: Math.max(0, left - pad), behavior: 'smooth' })
      else if (right + pad > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: right + pad - nav.clientWidth, behavior: 'smooth' })
    })
  })

  function scrollToSection(id: SettingsSectionId): void {
    const body = bodyEl
    if (!body) return
    clickedSection = id
    currentSection = id
    stopScrollAnimation()
    let position = body.scrollTop
    let previous = performance.now()
    const step = (now: number): void => {
      const box = visibleSectionBoxes().find((candidate) => candidate.id === id)
      if (!box) {
        scrollFrame = 0
        return
      }
      const target = scrollTargetForSection(box.top, searchBarEl?.offsetHeight ?? 0, body.clientHeight, body.scrollHeight - body.clientHeight)
      position = stepScrollToward(position, target, Math.max(0, now - previous))
      previous = now
      body.scrollTop = position
      scrollFrame = position === target ? 0 : requestAnimationFrame(step)
    }
    scrollFrame = requestAnimationFrame(step)
  }

  /** 抽屉内的键盘。Escape 关闭——官方 `OsuFocusedOverlayContainer.OnPressed` 对 `GlobalAction.Back` 调 `Hide()`（`:109-111`）。
   *  Tab / Shift+Tab 在抽屉内循环（`drawerFocus.ts`；官方由焦点管理器完成，见那边的出处）。
   *  已经被子控件处理过的键（`defaultPrevented`，比如改键的捕获模式）不再管。 */
  function onDrawerKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented) return
    if (e.key === 'Escape') {
      e.preventDefault()
      // 257：游玩屏（暂停时抽屉可开）看到这次 Esc 已被抽屉收下，不再当返回键处理（先关抽屉，下一下才轮到暂停菜单）。
      markKeyConsumedByOverlay(e)
      // 子面板开着时第一下 Esc 只关子面板（官方 `OsuFocusedOverlayContainer.OnPressed` 的 Back：焦点在哪个浮层就收哪个，`:109-111`）。
      if (subPanelOpen) closeKeybindsSubPanel()
      // 搜索框里有字时第一下 Esc 只清空搜索词（官方 `FocusedTextBox.OnPressed`：`ClearTextOnBackKey` 为真且有文本就清空并吞掉 Back，`FocusedTextBox.cs:86-93`；
      // 设置的搜索框没有关掉它，`SettingsSearchTextBox` 的基类链是 `SeekLimitedSearchTextBox` → `BasicSearchTextBox` → `SearchTextBox` → `FocusedTextBox`）。文本为空才放行，由浮层关闭。
      else if (e.target === searchEl && query !== '') {
        query = ''
        uiSounds.play({ sample: feedbackSample('remove', Math.random), tag: 'settings-search-clear' })
      } else onClose?.()
      return
    }
    if (e.key !== 'Tab' || !rootEl) return
    // 子面板开着时焦点只在子面板里循环；关着时子面板里的控件（`inert`）不进循环。
    const items = subPanelOpen && subPanelEl ? focusableWithin(subPanelEl) : focusableWithin(rootEl).filter((el) => !subPanelEl?.contains(el))
    const next = nextFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey)
    if (next < 0) return
    e.preventDefault()
    items[next]!.focus()
  }

  /** 搜索框常驻焦点（第一阶段审查裁定 4）。抽屉开着时，焦点在 body 或抽屉里不收文字的控件上又按下可打印字符，就把焦点交给搜索框，字照常进去。
   *  冒泡阶段挂在 window 上：焦点在 body 时键盘事件不经过抽屉根节点；改键录入与确认框已经 `preventDefault` / `stopPropagation`，到不了这里。 */
  function onWindowKeydown(e: KeyboardEvent): void {
    // 子面板开着时，「搜索框」是子面板里的那个（主面板此时 `inert`）。
    const activeSearch = subPanelOpen ? subSearchEl : searchEl
    if (!isOverlayOpen('settings') || !activeSearch) return
    const target = e.target
    const ctx: DrawerSearchContext = {
      searchAvailable: activeSearch.isConnected,
      coarsePointer: window.matchMedia('(pointer: coarse)').matches,
      targetInScope: target === document.body || target === document.documentElement || (target instanceof Node && !!rootEl && rootEl.contains(target)),
      targetIsSearch: target === activeSearch,
      targetKind: classifyKeyTarget(target instanceof HTMLElement ? target : null),
    }
    if (!shouldHandBackToDrawerSearch({ ...textKeyEventOf(e), defaultPrevented: e.defaultPrevented }, ctx)) return
    activeSearch.focus({ preventScroll: true })
  }

  /** 抽屉展开：重读一遍外部可能改过的值（游玩里的 Tab / Ctrl+H、音量浮层、快捷键切皮肤、偏移向导都在设置页之外改它们，设置页现在不再每次重新挂载）、挂节拍、响弹出音、聚焦搜索框。 */
  function handleOpened(): void {
    resyncFromStore()
    refreshSkinSwitches()
    refreshSkinLibraryView()
    // draft `12-shell-navigation.md` §2.8：设置页是需要 beatSync 挂载的五个壳层屏之一。设置页本身不持有任何谱面，节拍源直接读点唱机当前在播的曲目
    // （Q26 推论："预览音乐持续播放、不因为离开主菜单/选歌页而被打断"）；没有曲目在播时 `jukebox.beatSyncSource()` 返回 `null`，`attachBeatSync` 自动退回静息心跳。
    // 46b：逐帧的 `--beat-phase` / `--beat-pulse` 只写在背景光晕层（`.settings-beat-glow`，唯一读它们的元素）上；根节点只收类名与 `--beat-length`。
    // 123：只在展开期间挂（常驻之后，收起时不能让一个看不见的抽屉每帧写样式）。
    if (rootEl) beatHandle = attachBeatSync(rootEl, () => jukebox.beatSyncSource(), undefined, { frameTarget: () => glowEl })
    // 44 段 E：弹出一声（官方 `OsuFocusedOverlayContainer.UpdateState`，只在可见状态真的变了才播，`:138-143`）。
    uiSounds.play({ sample: 'settingsPopIn', pan: -SFX_STEREO_STRENGTH, tag: 'settings-pop-in' })
    // 打开即聚焦搜索框（官方 `SettingsPanel.PopIn`：`SearchTextBox.TakeFocus()`，`SettingsPanel.cs:190-191`）。抽屉外壳的 `data-shown` 在 App 的同一轮 effect 里翻，
    // 聚焦要等它翻完（`content-visibility: hidden` 的内容聚焦不了）。不让浏览器把搜索框滚进视野：搜索条常驻在顶部，滚动位置是用户留下的。
    // #192 U2：触屏上不抢焦点：一聚焦屏幕键盘就弹起来盖住半个抽屉。官方同样如此（`FocusedTextBox.TakeFocus` 在屏幕键盘会盖住游戏窗口的设备上什么也不做，`FocusedTextBox.cs:22`、`:29-35`）。
    void tick().then(() => {
      if (open && !$touchTargets) searchEl?.focus({ preventScroll: true })
      updateCurrentSection()
    })
  }

  /** 抽屉收起：响收起音（`:147-152`）、摘节拍、停掉跳转动画。改键子面板跟着收（官方子面板与主面板是同一个 `SettingsOverlay` 里的兄弟，主面板收起时它也不留在场上）。 */
  function handleClosed(): void {
    uiSounds.play({ sample: 'overlayPopOut', pan: -SFX_STEREO_STRENGTH, tag: 'settings-pop-out' })
    beatHandle?.detach()
    beatHandle = null
    stopScrollAnimation()
    subPanelOpen = false
  }

  /** 页脚的规则集图标，顺序同官方 `RulesetStore.AvailableRulesets`（osu、taiko、catch、mania）。 */
  const FOOTER_RULESETS: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

  // 140：分区分片挂载。抽屉在主菜单空闲时预挂（App 的 `settingsMounted`，124），一次同步建完整份设置在远端是一整段 288 ms 的长任务，
  // 恰好落在玩家可能去点 logo 的时刻。官方 `SettingsOverlay` 的分区本来就是异步载入的（`SettingsPanel.cs:181-185` 推迟 200 ms 再 `LoadComponentsAsync`）；
  // 这里先挂外壳（侧栏、页头、搜索条），各分区按官方顺序一个空闲回调挂一个，中间把主线程让给输入与动画。抽屉一展开就把还没挂的分区一次挂齐（展开时内容必须完整）。
  let mountedSections = $state(0)
  function sectionMounted(id: SettingsSectionId): boolean {
    return SETTINGS_SECTIONS.findIndex((s) => s.id === id) < mountedSections
  }
  $effect(() => {
    if (open) mountedSections = SETTINGS_SECTIONS.length
  })
  $effect(() => {
    if (mountedSections >= SETTINGS_SECTIONS.length) return
    const w = window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    const next = (): void => {
      mountedSections = Math.min(SETTINGS_SECTIONS.length, mountedSections + 1)
    }
    if (w.requestIdleCallback && w.cancelIdleCallback) {
      // 超时 200 ms：选歌页等一直有动画的页面上浏览器很少报空闲，空闲回调基本靠超时触发；每个分区约 30–40 ms（远端），八个分区最迟约 1.6 s 挂齐，
      // 与改前整份挂载的 2 s 超时相当——玩家在这之前打开抽屉，才会在展开时把剩下的一次挂上。
      const id = w.requestIdleCallback(next, { timeout: 200 })
      return () => w.cancelIdleCallback?.(id)
    }
    const id = setTimeout(next, 50)
    return () => clearTimeout(id)
  })

  // 230：收着的抽屉是 `content-visibility: hidden`，内容从没布过局，玩家第一次点「设置」时这笔账（样式 + 布局 + 聚焦搜索框的强制布局）落在点击任务里（远端冷启动 89-167 ms，暖态 26-39 ms）。
  // 官方 `SettingsOverlay` 常驻且已布局（`SettingsPanel.cs:181-185`）。外壳挂上、以及每挂上一个分区之后，就在同一个空闲任务里把新挂的这一块布一次：
  // 与分区分片同粒度（每块约 10-20 ms），不会合成一整段长任务。`tick()` 等 Svelte 把新分区写进 DOM 之后再回调。
  // 同一个任务里还要先把根节点的 `--beat-length` 写成此刻的值：它是继承的自定义属性，展开后第一帧 `attachBeatSync` 才首次写它，会让整棵抽屉（约 1200 个元素）再重算一遍样式
  // （远端 trace：第一帧 `UpdateLayoutTree` 约 15 ms，暖态第二次打开因为值没变而没有）。先写好，第一帧 `attachBeatSync` 比对到相同的行内值就不写了（拍长不同时仍会写，那是换了曲目）。
  function settleBeatLength(): void {
    if (!rootEl) return
    const length = `${resolveBeatSyncFrame(jukebox.beatSyncSource(), 0).beatLength}ms`
    if (rootEl.style.getPropertyValue('--beat-length') !== length) rootEl.style.setProperty('--beat-length', length)
  }
  $effect(() => {
    void mountedSections
    if (open) return
    let cancelled = false
    void tick().then(async () => {
      if (cancelled || open) return
      // 253（E-N5）：分区挂齐之后把改键子面板也预挂（官方的子面板与 overlay 一起预先加载好，打开只是变换，`SettingsOverlay.cs:107-118`）。
      // 原来第一次点「配置」才挂 KeybindsPanel：点击任务里 52–64 ms（脚本 + 强制布局 31 ms）。挂在这一个空闲任务里，然后才通知外面做布局与光栅预热。
      if (mountedSections >= SETTINGS_SECTIONS.length && !untrack(() => subPanelMounted)) {
        subPanelMounted = true
        await tick()
        if (cancelled || open) return
      }
      untrack(() => {
        settleBeatLength()
        onIdleMounted?.(mountedSections >= SETTINGS_SECTIONS.length)
      })
    })
    return () => {
      cancelled = true
    }
  })

  let wasOpen = false
  $effect(() => {
    const isOpen = open
    untrack(() => {
      if (isOpen === wasOpen) return
      wasOpen = isOpen
      if (isOpen) handleOpened()
      else handleClosed()
    })
  })

  // 搜索词一变，分区可见性与高度跟着变：重算当前分区。
  $effect(() => {
    void search
    void tick().then(updateCurrentSection)
  })

  onMount(() => {
    // 39c 号票：保持皮肤状态与真正生效的状态同步——覆盖三种触发源（本组件自己的导入/清空、
    // 另一次挂载的设置页实例、`App.svelte` 启动时异步 `restoreCurrentSkin()` 晚于本组件挂载完成）。
    // 39c-manage 修复轮 4（leader 裁定 2026-09-23，复核第 3 轮附带观察）：三个合成开关的勾选框此前
    // 只在下面 `initialSkinSwitches` 那次挂载时读一次——`restoreCurrentSkin()` 的开关分支现在也会
    // `notifySkinChanged()`（见 `currentSkin.ts` 该处头注释），这里在同一个订阅里刷新，
    // 不用户手动刷新页面就能拿到"恢复流程跑完之后"的最终值。
    const unsubscribeSkinChanged = onSkinChanged(refreshSkinSwitches)
    // 32f：「恢复默认」直接调 `setSkinSwitches`，镜像跟着开关订阅走（右栏、回放面板改了同一份开关时设置页也同步）。
    const unsubscribeSkinSwitches = onSkinSwitchesChanged(refreshSkinSwitches)
    // 恢复可能晚于挂载完成：挂载后立刻再读一次库的当前状态。
    refreshSkinLibraryView()
    const unsubscribeLibraryChanged = onLibraryChanged(refreshSkinLibraryView)
    return () => {
      beatHandle?.detach()
      stopScrollAnimation()
      if (navFrame !== 0) cancelAnimationFrame(navFrame)
      unsubscribeSkinChanged()
      unsubscribeSkinSwitches()
      unsubscribeLibraryChanged()
    }
  })
</script>

<!-- 50d / 50e：抽屉里带单位的数值标签只让数字走定宽格，单位与符号（`ms`、`%`、`x`、小数点）按自然宽排。单位字符比定宽格的参考字符 `0` 宽（`m` 约 1.64 倍），塞进格里会溢出到邻字上
     （「200 ms」的 m 压在 s 上）；显示文案照官方 `LabelFormat`「{v:N0} ms」（`GeneralSettings.cs:46-49`），不变。写法同 mania 滚动速度、偏移值（`nonDigitCharacters`）。 -->
{#snippet fixedValue(text: string)}
  <FixedWidthText {text} exclude={nonDigitCharacters(text)} />
{/snippet}

<svelte:window onkeydown={onWindowKeydown} />
<!-- 46c：`data-theme="settings"` 让抽屉的 `--ov-*` 取 SCREEN_HUES.settings（`app.css` 的 `[data-theme='settings']`）；此前没有挂主题，落在 `:root` 的兜底色相。 -->
<div
  class="settings-screen"
  class:subpanel-open={subPanelOpen}
  style={subPanelMotionVars}
  data-theme="settings"
  data-testid="settings-screen"
  data-phone-layout={$phoneLayout ?? undefined}
  data-touch={$touchTargets ? '' : undefined}
  bind:this={rootEl}
  use:settingControlSounds
  role="dialog"
  aria-modal="true"
  aria-label={t(SettingsScreenStrings.title)}
  tabindex="-1"
  onkeydown={onDrawerKeydown}
>
  <div class="settings-beat-glow" aria-hidden="true" bind:this={glowEl}></div>
  {#if portraitLayout && onClose}
    <!-- #192 U2：竖屏顶栏（共用的 `OverlayHeader`：标题与屏内可见的 ×，热区 44）。抽屉在工具栏之下，不用再让顶部安全区。正文里的页头在竖屏不显示。 -->
    <OverlayHeader title={t(SettingsScreenStrings.title)} closeLabel={t(SettingsScreenStrings.close)} onclose={onClose} safeTop={false} testid="settings" />
  {/if}
  <nav class="settings-nav" aria-label={t(SettingsScreenStrings.sections)} inert={subPanelOpen} data-testid="settings-nav" bind:this={navEl}>
    {#each SETTINGS_SECTIONS as section (section.id)}
      <!-- 123（E-09）：当前分区的按钮有选中态（官方 `SidebarIconButton.cs:116-134`：选中条 + 文字变亮；悬停淡入背景 `SidebarButton.cs:45-48`）。 -->
      <button
        type="button"
        class="settings-nav-item"
        class:selected={currentSection === section.id}
        aria-current={currentSection === section.id ? 'location' : undefined}
        data-ui-sounds="sidebar"
        onclick={() => scrollToSection(section.id)}
        data-testid="settings-nav-{section.id}"
      >
        <span class="settings-nav-indicator" aria-hidden="true"></span>
        <span class="settings-nav-label">{section.title}</span>
      </button>
    {/each}
  </nav>

  <!-- 123（E-12）：页头是标题（40）加副标题（18、Content2 色），随内容一起滚走（官方 `ExpandableHeader`，`SettingsHeader.cs:44-49`）；搜索条常驻顶部（官方 `FixedHeader`，`SettingsPanel.cs:130-148`，E-08）。
       官方页头没有关闭按钮；本站保留一个（触屏没有 Esc、没有「点抽屉外面」的习惯），换成与抽屉其余按钮同一套的样式。 -->
  <!-- svelte-ignore a11y_no_static_element_interactions: 这几个监听只用来发现「用户自己在滚」（停掉跳转动画），不是控件 -->
  <div
    class="settings-body"
    inert={subPanelOpen}
    bind:this={bodyEl}
    onscroll={onBodyScroll}
    onwheel={onUserScrollIntent}
    ontouchstart={onUserScrollIntent}
    onpointerdown={onUserScrollIntent}
    data-testid="settings-body"
  >
    <header hidden={portraitLayout && onClose !== undefined}>
      <div class="settings-heading">
        <h1>{t(SettingsScreenStrings.title)}</h1>
        <p class="settings-subtitle" data-testid="settings-subtitle">{t(SettingsScreenStrings.subtitle)}</p>
      </div>
      {#if onClose && !portraitLayout}
        <button type="button" class="settings-close" onclick={onClose} data-testid="settings-close">{t(SettingsScreenStrings.close)}</button>
      {/if}
    </header>

    <div class="settings-search-bar" bind:this={searchBarEl} data-testid="settings-search-bar">
      <input
        type="search"
        class="settings-search"
        placeholder={t(SettingsScreenStrings.searchPlaceholder)}
        aria-label={t(SettingsScreenStrings.searchPlaceholder)}
        bind:value={query}
        bind:this={searchEl}
        use:textInputSounds={{ allowCommit: false }}
        data-testid="settings-search"
      />
    </div>
    {#if search.active && !search.anyVisible}
      <p class="settings-empty" data-testid="settings-search-empty">{t(SettingsScreenStrings.searchEmpty)}</p>
    {/if}

    {#if sectionMounted('general')}
    <section data-section="general" data-current={currentSection === 'general'} data-testid="settings-section-general" hidden={!search.sectionVisible.general}>
      <h2>{settingsSectionTitle('general')}</h2>
      <!-- 41：快捷操作（官方 `QuickActionSettings.cs:27-59`，`GeneralSection.cs:24` 排在语言之前）。三个按钮是 `SettingsButtonV2`（`RoundedButton`，整行宽、高 40），
           颜色照官方：运行设置向导用默认按钮色，另两个是 `YellowDark`（`eeaa00`）与 `YellowDarker`（`cc6600`，`OsuColour.cs:332-333`）。
           官方的两个外链（wiki、论坛）在本站都指向本项目仓库；官方第四个「导出日志」本站没有日志可导，不建。 -->
      <div class="settings-subsection settings-subsection-quick-actions" data-testid="settings-subsection-general-quick-actions" hidden={!search.subsectionVisible['general-quick-actions']}>
        <h3>{settingsSubsectionTitle('general-quick-actions')}</h3>
        <button
          type="button"
          class="quick-action-button"
          hidden={!CHANNEL_CAPS.firstRunWizard || !search.itemVisible['run-setup-wizard']}
          title={t(FirstRunStrings.description)}
          onclick={() => onRunSetupWizard?.()}
          data-testid="settings-run-setup-wizard"
        >
          <!-- #10 A19（官方 2716707 `QuickActionSettings.cs`）：会打开别的界面的按钮，文字后补省略号（只在按钮上，搜索与标签不带）。 -->
          {settingsItemLabel('run-setup-wizard')}...
        </button>
        <!-- 86：这两个外链指向公开源码仓 `LingXuanYin/osu-next`（地址在 `projectLinks.ts`）。#153 起任何构建都渲染，没有隐藏开关。 -->
        <a
          class="quick-action-button quick-action-yellow-dark"
          href={PROJECT_URL}
          target="_blank"
          rel="noopener noreferrer"
          hidden={!search.itemVisible['learn-more']}
          title={t(GeneralSettingsStrings.learnMoreTooltip)}
          data-testid="settings-link-learn-more"
        >
          {settingsItemLabel('learn-more')}
        </a>
        <a
          class="quick-action-button quick-action-yellow-darker"
          href={ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          hidden={!search.itemVisible['report-issue']}
          title={t(GeneralSettingsStrings.reportIssueTooltip)}
          data-testid="settings-link-report-issue"
        >
          {settingsItemLabel('report-issue')}
        </a>
      </div>
      <div class="settings-subsection settings-subsection-language" data-testid="settings-subsection-general-language" hidden={!search.subsectionVisible['general-language']}>
        <h3>{settingsSubsectionTitle('general-language')}</h3>
        <!-- 官方三项都是 `SettingsItemV2`（`LanguageSettings.cs:24-40`），各带恢复默认；缺省值：语言按浏览器探测、元数据开关 false、24 小时制按系统区域推断（schema.ts）。 -->
        <SettingItem id="language-select" hidden={!search.itemVisible['language-select']} atDefault={atDefaultOf(language, SETTINGS_SCHEMA.language)} onRevert={() => {
          cancelPendingLanguageSwitch()
          language = revertSetting(SETTINGS_SCHEMA.language)
        }}>
        <div class="select-row" hidden={!search.itemVisible['language-select']}>
          <span id="settings-language-label">{settingsItemLabel('language-select')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-language-select" labelledby="settings-language-label" value={language} options={LANGUAGE_OPTIONS} onchange={onLanguageChange} />
          </span>
        </div>
        </SettingItem>
        <SettingItem id="prefer-original-metadata" hidden={!search.itemVisible['prefer-original-metadata']} atDefault={atDefaultOf(showUnicode, SETTINGS_SCHEMA.showUnicode)} onRevert={() => (showUnicode = revertSetting(SETTINGS_SCHEMA.showUnicode))}>
        <label class="toggle-row" hidden={!search.itemVisible['prefer-original-metadata']}>
          <input type="checkbox" checked={showUnicode} onchange={toggleShowUnicode} data-testid="settings-show-unicode-toggle" />
          {settingsItemLabel('prefer-original-metadata')}
        </label>
        </SettingItem>
        <SettingItem id="prefer-24-hour-time" hidden={!search.itemVisible['prefer-24-hour-time']} atDefault={atDefaultOf(prefer24HourTime, SETTINGS_SCHEMA.prefer24HourTime)} onRevert={() => (prefer24HourTime = revertSetting(SETTINGS_SCHEMA.prefer24HourTime))}>
        <label class="toggle-row" hidden={!search.itemVisible['prefer-24-hour-time']}>
          <input type="checkbox" checked={prefer24HourTime} onchange={togglePrefer24HourTime} data-testid="settings-prefer-24-hour-toggle" />
          {settingsItemLabel('prefer-24-hour-time')}
        </label>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('skin')}
    <section data-section="skin" data-current={currentSection === 'skin'} data-testid="settings-section-skin" hidden={!search.sectionVisible.skin}>
      <h2>{settingsSectionTitle('skin')}</h2>
      <!-- 皮肤分区没有小节：官方 `SkinSection.cs` 的控件直接放在分区下（32d 2a 审查裁定 1）。 -->
      <!-- 官方 `SkinSection.cs:57-89` 的顺序：「当前皮肤」下拉（`:62-68`），一行按钮（改名、导出、删除，`:69-82`；导出不做，spec Q13）。
           下拉的内容与三个快捷键循环的是同一份列表（`GetAllUsableSkins`，`SkinManager.cs:145-170`）。 -->
      <div class="skin-current" hidden={!search.itemVisible['skin-current']}>
        <!-- 官方皮肤下拉也是 `SettingsItemV2`（`SkinSection.cs:62-68`）：缺省是内置皮肤。 -->
        <SettingItem id="skin-current" atDefault={skinIsBuiltin} onRevert={() => void selectSkin(BUILTIN_SKIN_ID)}>
        <div class="select-row">
          <span id="settings-skin-select-label" data-testid="settings-skin-import-label">{settingsItemLabel('skin-current')}</span>
          <span class="select-field skin-select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-skin-select" labelledby="settings-skin-select-label" value={selectedSkinId} options={skinOptions} onchange={onSkinSelectChange} />
          </span>
        </div>
        </SettingItem>
        <div class="skin-actions">
          <button type="button" class="skin-action-button" disabled={skinIsBuiltin} onclick={openSkinRename} bind:this={skinRenameButtonEl} data-testid="settings-skin-rename">
            {t(SettingsScreenStrings.skinRename)}...
          </button>
          <button type="button" class="skin-delete-button" disabled={skinIsBuiltin} onclick={() => (skinDeleteOpen = true)} bind:this={skinDeleteEl} data-testid="settings-skin-restore-default">
            {t(SettingsScreenStrings.skinDelete)}
          </button>
        </div>
        {#if skinRenameOpen}
          <div class="skin-rename-row" role="group" aria-label={t(SettingsScreenStrings.skinRename)}>
            <input
              type="text"
              class="skin-rename-input"
              placeholder={t(SettingsScreenStrings.skinName)}
              aria-label={t(SettingsScreenStrings.skinName)}
              bind:value={skinRenameText}
              bind:this={skinRenameInput}
              use:textInputSounds
              onkeydown={onSkinRenameKeydown}
              data-testid="settings-skin-rename-input"
            />
            <button type="button" class="skin-action-button" disabled={skinRenameText.trim() === ''} onclick={commitSkinRename} data-testid="settings-skin-rename-save">{t(SettingsScreenStrings.skinSave)}</button>
          </div>
        {/if}
        <!-- 42 号票第一段：删皮肤要先按住确认（官方 `SkinSection.cs:240-259`，正文是皮肤名，删后回到默认皮肤）。 -->
        <ConfirmDialog
          open={skinDeleteOpen}
          title={t(SettingsScreenStrings.skinDeleteTitle)}
          message={t(SettingsScreenStrings.skinDeleteMessage, { name: selectedSkinName })}
          confirmLabel={t(SettingsScreenStrings.skinDelete)}
          dangerous
          onConfirm={() => {
            skinDeleteOpen = false
            handleDeleteCurrentSkin()
          }}
          onCancel={() => (skinDeleteOpen = false)}
          returnFocus={returnFocusAfterSkinDelete}
        />
      </div>
      <!-- #198：导入的旧版皮肤对齐 lazer / stable（官方没有对应物，所有者裁定）。改了即时生效；内置皮肤不受影响。 -->
      <SettingItem id="skin-legacy-fidelity" hidden={!search.itemVisible['skin-legacy-fidelity']} atDefault={atDefaultOf(legacySkinFidelity, SETTINGS_SCHEMA.legacySkinFidelity)} onRevert={() => (legacySkinFidelity = readStoredFidelity(revertSetting(SETTINGS_SCHEMA.legacySkinFidelity)))}>
      <div class="select-row" hidden={!search.itemVisible['skin-legacy-fidelity']}>
        <span id="settings-skin-legacy-fidelity-label">{settingsItemLabel('skin-legacy-fidelity')}</span>
        <span class="select-field">
          <Dropdown variant="form" unit="var(--s1)" testid="settings-skin-legacy-fidelity" labelledby="settings-skin-legacy-fidelity-label" describedby="settings-skin-legacy-fidelity-note" value={legacySkinFidelity} options={LEGACY_SKIN_FIDELITY_OPTIONS} onchange={onLegacySkinFidelityChange} />
        </span>
      </div>
      </SettingItem>
      <p class="setting-note" id="settings-skin-legacy-fidelity-note" hidden={!search.itemVisible['skin-legacy-fidelity']} data-testid="settings-skin-legacy-fidelity-note">{t(SettingsScreenStrings.skinLegacyFidelityHint)}</p>
      <!-- 123（E-17）：导入控件不再用浏览器原生文件框（「选择文件 / 未选择任何文件」由浏览器按系统语言显示，不跟站内语言）：按钮与状态行都是站内文案，原生 input 留在底下收文件。
           状态行：没导入过写「还没有导入皮肤」，导入成功写「已导入「名字」」。官方 `SkinSection.cs` 里没有导入控件，没有对应物。 -->
      <!-- 小红书小工具版：容器的文件选择器只能选图片与视频，皮肤导入不出现。 -->
      {#if CHANNEL_CAPS.filePicker}
      <div class="skin-import-wrap" hidden={!search.itemVisible['skin-import']}>
        <div class="skin-import-row">
          <span class="skin-import-label" id="settings-skin-import-label">{settingsItemLabel('skin-import')}</span>
          <div class="skin-import-controls">
            <button type="button" class="skin-action-button" aria-labelledby="settings-skin-import-label settings-skin-import-choose" bind:this={skinImportButtonEl} onclick={() => skinImportEl?.click()} data-testid="settings-skin-import-button">
              <span id="settings-skin-import-choose">{t(SettingsScreenStrings.skinImportChoose)}</span>
            </button>
            <span class="skin-import-status" data-testid="settings-skin-import-status">{skinImportStatus === null ? t(SettingsScreenStrings.skinImportNone) : t(SettingsScreenStrings.skinImportDone, { name: skinImportStatus })}</span>
          </div>
          <input
            type="file"
            class="skin-import-input"
            accept=".osk"
            tabindex="-1"
            aria-hidden="true"
            onchange={(e) => handleSkinFileChange(e).catch(ignoreReportedStorageFailure)}
            bind:this={skinImportEl}
            data-testid="settings-skin-import"
          />
        </div>
      </div>
      {/if}
    </section>
    {/if}

    {#if sectionMounted('input')}
    <section data-section="input" data-current={currentSection === 'input'} data-testid="settings-section-input" hidden={!search.sectionVisible.input}>
      <h2>{settingsSectionTitle('input')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-input-binding" hidden={!search.subsectionVisible['input-binding']}>
        <h3>{settingsSubsectionTitle('input-binding')}</h3>
        <!-- 官方 `BindingSettings.cs:18-28`：一个 SettingsButtonV2「Configure」，高 60，提示文字「change global shortcut keys and gameplay bindings」。 -->
        <button
          type="button"
          class="settings-configure-button"
          hidden={!search.itemVisible['keybinds-configure']}
          title={t(SettingsScreenStrings.configureTooltip)}
          bind:this={configureEl}
          onclick={openKeybindsSubPanel}
          data-testid="settings-keybinds-configure"
        >
          {settingsItemLabel('keybinds-configure')}...
        </button>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-input-mouse" hidden={!search.subsectionVisible['input-mouse']}>
        <h3>{settingsSubsectionTitle('input-mouse')}</h3>
        <SettingItem id="scroll-locks-volume" hidden={!search.itemVisible['scroll-locks-volume']} atDefault={atDefaultOf(gameplayScrollLocksVolume, SETTINGS_SCHEMA.gameplayScrollLocksVolume)} onRevert={() => (gameplayScrollLocksVolume = revertSetting(SETTINGS_SCHEMA.gameplayScrollLocksVolume))}>
        <label class="toggle-row" hidden={!search.itemVisible['scroll-locks-volume']}>
          <input
            type="checkbox"
            checked={gameplayScrollLocksVolume}
            onchange={toggleGameplayScrollLocksVolume}
            data-testid="settings-scroll-locks-volume-toggle"
          />
          {settingsItemLabel('scroll-locks-volume')}
        </label>
        </SettingItem>
        <SettingItem id="mouse-buttons" hidden={!search.itemVisible['mouse-buttons']} atDefault={atDefaultOf(mouseButtonsEnabledInGameplay, SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)} onRevert={() => (mouseButtonsEnabledInGameplay = revertSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay))}>
        <label class="toggle-row" hidden={!search.itemVisible['mouse-buttons']}>
          <input
            type="checkbox"
            checked={mouseButtonsEnabledInGameplay}
            onchange={toggleMouseButtonsEnabledInGameplay}
            data-testid="settings-mouse-buttons-toggle"
          />
          {settingsItemLabel('mouse-buttons')}
        </label>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('interface')}
    <section data-section="interface" data-current={currentSection === 'interface'} data-testid="settings-section-interface" hidden={!search.sectionVisible.interface}>
      <h2>{settingsSectionTitle('interface')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-interface-general" hidden={!search.subsectionVisible['interface-general']}>
        <h3>{settingsSubsectionTitle('interface-general')}</h3>
        <SettingItem id="cursor-rotation" hidden={!search.itemVisible['cursor-rotation']} atDefault={atDefaultOf(cursorRotationEnabled, SETTINGS_SCHEMA.cursorRotation)} onRevert={() => (cursorRotationEnabled = revertSetting(SETTINGS_SCHEMA.cursorRotation))}>
        <label class="toggle-row" hidden={!search.itemVisible['cursor-rotation']}>
          <input type="checkbox" checked={cursorRotationEnabled} onchange={toggleCursorRotation} data-testid="settings-cursor-rotation-toggle" />
          {settingsItemLabel('cursor-rotation')}
        </label>
        </SettingItem>
        <SettingItem id="menu-cursor-size" hidden={!search.itemVisible['menu-cursor-size']} atDefault={atDefaultOf(menuCursorSize, SETTINGS_SCHEMA.menuCursorSize)} onRevert={() => (menuCursorSize = revertSetting(SETTINGS_SCHEMA.menuCursorSize))}>
        <label class="slider-row" hidden={!search.itemVisible['menu-cursor-size']}>
          <span class="slider-label">{settingsItemLabel('menu-cursor-size')}</span>
          <input
            type="range"
            min="0.5"
            max="2"
            step="0.01"
            value={menuCursorSize}
            style:background-image={sliderTrackFill((menuCursorSize - 0.5) / (2 - 0.5))}
            oninput={onMenuCursorSizeInput}
            data-testid="settings-menu-cursor-size"
          />
          <span data-testid="settings-menu-cursor-size-value">{@render fixedValue(cursorSizeLabel(menuCursorSize))}</span>
        </label>
        </SettingItem>
        <SettingItem id="menu-parallax" hidden={!search.itemVisible['menu-parallax']} atDefault={atDefaultOf(menuParallaxScale, SETTINGS_SCHEMA.menuParallaxScale)} onRevert={() => (menuParallaxScale = revertSetting(SETTINGS_SCHEMA.menuParallaxScale))}>
        <label class="slider-row" hidden={!search.itemVisible['menu-parallax']}>
          <span class="slider-label">{settingsItemLabel('menu-parallax')}</span>
          <input
            type="range"
            min={MENU_PARALLAX_SCALE_MIN}
            max={MENU_PARALLAX_SCALE_MAX}
            step="0.1"
            value={menuParallaxScale}
            style:background-image={sliderTrackFill((menuParallaxScale - MENU_PARALLAX_SCALE_MIN) / (MENU_PARALLAX_SCALE_MAX - MENU_PARALLAX_SCALE_MIN))}
            oninput={onMenuParallaxScaleInput}
            data-testid="settings-menu-parallax"
          />
          <span data-testid="settings-menu-parallax-value">{@render fixedValue(zeroIsDisabledLabel(menuParallaxScale))}</span>
        </label>
        </SettingItem>
        <SettingItem id="hold-to-confirm-delay" hidden={!search.itemVisible['hold-to-confirm-delay']} atDefault={atDefaultOf(uiHoldActivationDelay, SETTINGS_SCHEMA.uiHoldActivationDelay)} onRevert={() => (uiHoldActivationDelay = revertSetting(SETTINGS_SCHEMA.uiHoldActivationDelay))}>
        <label class="slider-row" hidden={!search.itemVisible['hold-to-confirm-delay']}>
          <span class="slider-label">{settingsItemLabel('hold-to-confirm-delay')}</span>
          <input
            type="range"
            min="0"
            max="500"
            step="50"
            value={uiHoldActivationDelay}
            style:background-image={sliderTrackFill(uiHoldActivationDelay / 500)}
            oninput={onHoldActivationDelayInput}
            data-testid="settings-hold-activation-delay"
          />
          <span data-testid="settings-hold-activation-delay-value">{@render fixedValue(`${uiHoldActivationDelay} ms`)}</span>
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-interface-main-menu" hidden={!search.subsectionVisible['interface-main-menu']}>
        <h3>{settingsSubsectionTitle('interface-main-menu')}</h3>
        <SettingItem id="menu-tips" hidden={!search.itemVisible['menu-tips']} atDefault={atDefaultOf(menuTipsEnabled, SETTINGS_SCHEMA.menuTips)} onRevert={() => (menuTipsEnabled = revertSetting(SETTINGS_SCHEMA.menuTips))}>
        <label class="toggle-row" hidden={!search.itemVisible['menu-tips']}>
          <input
            type="checkbox"
            checked={menuTipsEnabled}
            onchange={toggleMenuTips}
            data-testid="settings-menu-tips-toggle"
          />
          {settingsItemLabel('menu-tips')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-interface-song-select" hidden={!search.subsectionVisible['interface-song-select']}>
        <h3>{settingsSubsectionTitle('interface-song-select')}</h3>
        <SettingItem id="mod-select-hotkey-style" hidden={!search.itemVisible['mod-select-hotkey-style']} atDefault={atDefaultOf(modSelectHotkeyStyle, SETTINGS_SCHEMA.modSelectHotkeyStyle)} onRevert={() => (modSelectHotkeyStyle = revertSetting(SETTINGS_SCHEMA.modSelectHotkeyStyle))}>
        <div class="select-row" hidden={!search.itemVisible['mod-select-hotkey-style']}>
          <span id="settings-mod-select-hotkey-style-label">{settingsItemLabel('mod-select-hotkey-style')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-mod-select-hotkey-style" labelledby="settings-mod-select-hotkey-style-label" value={modSelectHotkeyStyle} options={MOD_HOTKEY_STYLE_OPTIONS} onchange={onModSelectHotkeyStyleChange} />
          </span>
        </div>
        </SettingItem>
        <SettingItem id="mod-select-text-search-starts-active" hidden={!search.itemVisible['mod-select-text-search-starts-active']} atDefault={atDefaultOf(modSelectTextSearchStartsActive, SETTINGS_SCHEMA.modSelectTextSearchStartsActive)} onRevert={() => (modSelectTextSearchStartsActive = revertSetting(SETTINGS_SCHEMA.modSelectTextSearchStartsActive))}>
        <label class="toggle-row" hidden={!search.itemVisible['mod-select-text-search-starts-active']}>
          <input
            type="checkbox"
            checked={modSelectTextSearchStartsActive}
            onchange={toggleModSelectTextSearchStartsActive}
            data-testid="settings-mod-select-text-search-starts-active-toggle"
          />
          {settingsItemLabel('mod-select-text-search-starts-active')}
        </label>
        </SettingItem>
        <SettingItem id="song-select-background-blur" hidden={!search.itemVisible['song-select-background-blur']} atDefault={atDefaultOf(songSelectBackgroundBlurEnabled, SETTINGS_SCHEMA.songSelectBackgroundBlur)} onRevert={() => (songSelectBackgroundBlurEnabled = revertSetting(SETTINGS_SCHEMA.songSelectBackgroundBlur))}>
        <label class="toggle-row" hidden={!search.itemVisible['song-select-background-blur']}>
          <input
            type="checkbox"
            checked={songSelectBackgroundBlurEnabled}
            onchange={toggleSongSelectBackgroundBlur}
            data-testid="settings-song-select-background-blur-toggle"
          />
          {settingsItemLabel('song-select-background-blur')}
        </label>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('gameplay')}
    <section data-section="gameplay" data-current={currentSection === 'gameplay'} data-testid="settings-section-gameplay" hidden={!search.sectionVisible.gameplay}>
      <h2>{settingsSectionTitle('gameplay')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-general" hidden={!search.subsectionVisible['gameplay-general']}>
        <h3>{settingsSubsectionTitle('gameplay-general')}</h3>
        <SettingItem id="hit-lighting" hidden={!search.itemVisible['hit-lighting']} atDefault={atDefaultOf(hitLighting, SETTINGS_SCHEMA.hitLighting)} onRevert={() => (hitLighting = revertSetting(SETTINGS_SCHEMA.hitLighting))}>
        <label class="toggle-row" hidden={!search.itemVisible['hit-lighting']}>
          <input type="checkbox" checked={hitLighting} onchange={toggleHitLighting} data-testid="settings-hit-lighting-toggle" />
          {settingsItemLabel('hit-lighting')}
        </label>
        </SettingItem>
        <SettingItem id="star-fountains" hidden={!search.itemVisible['star-fountains']} atDefault={atDefaultOf(starFountains, SETTINGS_SCHEMA.starFountains)} onRevert={() => (starFountains = revertSetting(SETTINGS_SCHEMA.starFountains))}>
        <label class="toggle-row" hidden={!search.itemVisible['star-fountains']}>
          <input type="checkbox" checked={starFountains} onchange={toggleStarFountains} data-testid="settings-star-fountains-toggle" />
          {settingsItemLabel('star-fountains')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-audio" hidden={!search.subsectionVisible['gameplay-audio']}>
        <h3>{settingsSubsectionTitle('gameplay-audio')}</h3>
        <SettingItem id="hitsound-positional-level" hidden={!search.itemVisible['hitsound-positional-level']} atDefault={atDefaultOf(hitSoundPositionalLevel, SETTINGS_SCHEMA.hitSoundPositionalLevel)} onRevert={() => (hitSoundPositionalLevel = revertSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel))}>
        <label class="slider-row" hidden={!search.itemVisible['hitsound-positional-level']}>
          <span class="slider-label">{settingsItemLabel('hitsound-positional-level')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(hitSoundPositionalLevel * 100)}
            style:background-image={sliderTrackFill(hitSoundPositionalLevel)}
            oninput={onHitSoundPositionalLevelInput}
            data-testid="settings-hitsound-positional-level"
          />
          <span data-testid="settings-hitsound-positional-level-value">{@render fixedValue(zeroIsDisabledLabel(hitSoundPositionalLevel))}</span>
        </label>
        </SettingItem>
        <SettingItem id="always-first-combo-break" hidden={!search.itemVisible['always-first-combo-break']} atDefault={atDefaultOf(alwaysPlayFirstComboBreak, SETTINGS_SCHEMA.alwaysPlayFirstComboBreak)} onRevert={() => (alwaysPlayFirstComboBreak = revertSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak))}>
        <label class="toggle-row" hidden={!search.itemVisible['always-first-combo-break']}>
          <input
            type="checkbox"
            checked={alwaysPlayFirstComboBreak}
            onchange={toggleAlwaysPlayFirstComboBreak}
            data-testid="settings-always-first-combo-break-toggle"
          />
          {settingsItemLabel('always-first-combo-break')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-background" hidden={!search.subsectionVisible['gameplay-background']}>
        <h3>{settingsSubsectionTitle('gameplay-background')}</h3>
        <SettingItem id="background-dim" hidden={!search.itemVisible['background-dim']} atDefault={atDefaultOf(dimLevel, SETTINGS_SCHEMA.dimLevel)} onRevert={() => (dimLevel = revertSetting(SETTINGS_SCHEMA.dimLevel))}>
        <label class="slider-row" hidden={!search.itemVisible['background-dim']}>
          <span class="slider-label">{settingsItemLabel('background-dim')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(dimLevel * 100)}
            style:background-image={sliderTrackFill(dimLevel)}
            oninput={onDimLevelInput}
            data-testid="settings-background-dim"
          />
          <span data-testid="settings-background-dim-value">{@render fixedValue(`${Math.round(dimLevel * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="background-blur" hidden={!search.itemVisible['background-blur']} atDefault={atDefaultOf(blurLevel, SETTINGS_SCHEMA.blurLevel)} onRevert={() => (blurLevel = revertSetting(SETTINGS_SCHEMA.blurLevel))}>
        <label class="slider-row" hidden={!search.itemVisible['background-blur']}>
          <span class="slider-label">{settingsItemLabel('background-blur')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(blurLevel * 100)}
            style:background-image={sliderTrackFill(blurLevel)}
            oninput={onBlurLevelInput}
            data-testid="settings-background-blur"
          />
          <span data-testid="settings-background-blur-value">{@render fixedValue(`${Math.round(blurLevel * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="lighten-during-breaks" hidden={!search.itemVisible['lighten-during-breaks']} atDefault={atDefaultOf(lightenDuringBreaks, SETTINGS_SCHEMA.lightenDuringBreaks)} onRevert={() => (lightenDuringBreaks = revertSetting(SETTINGS_SCHEMA.lightenDuringBreaks))}>
        <label class="toggle-row" hidden={!search.itemVisible['lighten-during-breaks']}>
          <input type="checkbox" checked={lightenDuringBreaks} onchange={toggleLightenDuringBreaks} data-testid="settings-lighten-during-breaks-toggle" />
          {settingsItemLabel('lighten-during-breaks')}
        </label>
        </SettingItem>
        <SettingItem id="fade-playfield-when-health-low" hidden={!search.itemVisible['fade-playfield-when-health-low']} atDefault={atDefaultOf(fadePlayfieldWhenHealthLow, SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow)} onRevert={() => (fadePlayfieldWhenHealthLow = revertSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow))}>
        <label class="toggle-row" hidden={!search.itemVisible['fade-playfield-when-health-low']}>
          <input type="checkbox" checked={fadePlayfieldWhenHealthLow} onchange={toggleFadePlayfieldWhenHealthLow} data-testid="settings-fade-playfield-when-health-low-toggle" />
          {settingsItemLabel('fade-playfield-when-health-low')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-beatmap" hidden={!search.subsectionVisible['gameplay-beatmap']}>
        <h3>{settingsSubsectionTitle('gameplay-beatmap')}</h3>
        <SettingItem id="beatmap-skins" hidden={!search.itemVisible['beatmap-skins']} atDefault={beatmapSkinsEnabled === DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapSkins} onRevert={() => setSkinSwitches({ beatmapSkins: DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapSkins })}>
        <label class="toggle-row" hidden={!search.itemVisible['beatmap-skins']}>
          <input
            type="checkbox"
            checked={beatmapSkinsEnabled}
            onchange={toggleBeatmapSkins}
            data-testid="settings-beatmap-skins-toggle"
          />
          {settingsItemLabel('beatmap-skins')}
        </label>
        </SettingItem>
        <SettingItem id="beatmap-colours" hidden={!search.itemVisible['beatmap-colours']} atDefault={beatmapColoursEnabled === DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapColours} onRevert={() => setSkinSwitches({ beatmapColours: DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapColours })}>
        <label class="toggle-row" hidden={!search.itemVisible['beatmap-colours']}>
          <input
            type="checkbox"
            checked={beatmapColoursEnabled}
            onchange={toggleBeatmapColours}
            data-testid="settings-beatmap-colours-toggle"
          />
          {settingsItemLabel('beatmap-colours')}
        </label>
        </SettingItem>
        <SettingItem id="beatmap-hitsounds" hidden={!search.itemVisible['beatmap-hitsounds']} atDefault={beatmapHitsoundsEnabled === DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapHitsounds} onRevert={() => setSkinSwitches({ beatmapHitsounds: DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapHitsounds })}>
        <label class="toggle-row" hidden={!search.itemVisible['beatmap-hitsounds']}>
          <input
            type="checkbox"
            checked={beatmapHitsoundsEnabled}
            onchange={toggleBeatmapHitsounds}
            data-testid="settings-beatmap-hitsounds-toggle"
          />
          {settingsItemLabel('beatmap-hitsounds')}
        </label>
        </SettingItem>
        <SettingItem id="storyboard-video" hidden={!search.itemVisible['storyboard-video']} atDefault={atDefaultOf(showStoryboard, SETTINGS_SCHEMA.showStoryboard)} onRevert={() => (showStoryboard = revertSetting(SETTINGS_SCHEMA.showStoryboard))}>
        <label class="toggle-row" hidden={!search.itemVisible['storyboard-video']}>
          <input type="checkbox" checked={showStoryboard} onchange={toggleShowStoryboard} data-testid="settings-storyboard-video-toggle" />
          {settingsItemLabel('storyboard-video')}
        </label>
        </SettingItem>
        <SettingItem id="combo-colour-normalisation" hidden={!search.itemVisible['combo-colour-normalisation']} atDefault={atDefaultOf(comboColourNormalisation, SETTINGS_SCHEMA.comboColourNormalisation)} onRevert={() => (comboColourNormalisation = revertSetting(SETTINGS_SCHEMA.comboColourNormalisation))}>
        <label class="slider-row" hidden={!search.itemVisible['combo-colour-normalisation']}>
          <span class="slider-label">{settingsItemLabel('combo-colour-normalisation')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(comboColourNormalisation * 100)}
            style:background-image={sliderTrackFill(comboColourNormalisation)}
            oninput={onComboColourNormalisationInput}
            use:sliderKeyboardStep
            data-testid="settings-combo-colour-normalisation"
          />
          <span data-testid="settings-combo-colour-normalisation-value">{@render fixedValue(`${Math.round(comboColourNormalisation * 100)}%`)}</span>
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-hud" hidden={!search.subsectionVisible['gameplay-hud']}>
        <h3>{settingsSubsectionTitle('gameplay-hud')}</h3>
        <SettingItem id="hud-visibility" hidden={!search.itemVisible['hud-visibility']} atDefault={atDefaultOf(hudVisibilityMode, SETTINGS_SCHEMA.hudVisibilityMode)} onRevert={() => (hudVisibilityMode = revertSetting(SETTINGS_SCHEMA.hudVisibilityMode))}>
        <div class="select-row" hidden={!search.itemVisible['hud-visibility']}>
          <span id="settings-hud-visibility-label">{settingsItemLabel('hud-visibility')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-hud-visibility-mode" labelledby="settings-hud-visibility-label" value={hudVisibilityMode} options={HUD_VISIBILITY_OPTIONS} onchange={onHudVisibilityModeChange} />
          </span>
        </div>
        </SettingItem>
        <SettingItem id="replay-settings-overlay" hidden={!search.itemVisible['replay-settings-overlay']} atDefault={atDefaultOf(replaySettingsOverlayEnabled, SETTINGS_SCHEMA.replaySettingsOverlay)} onRevert={() => (replaySettingsOverlayEnabled = revertSetting(SETTINGS_SCHEMA.replaySettingsOverlay))}>
        <label class="toggle-row" hidden={!search.itemVisible['replay-settings-overlay']}>
          <input type="checkbox" checked={replaySettingsOverlayEnabled} onchange={toggleReplaySettingsOverlay} data-testid="settings-replay-settings-overlay-toggle" />
          {settingsItemLabel('replay-settings-overlay')}
        </label>
        </SettingItem>
        <SettingItem id="key-counter" hidden={!search.itemVisible['key-counter']} atDefault={atDefaultOf(keyCounterEnabled, SETTINGS_SCHEMA.keyCounterEnabled)} onRevert={() => (keyCounterEnabled = revertSetting(SETTINGS_SCHEMA.keyCounterEnabled))}>
        <label class="toggle-row" hidden={!search.itemVisible['key-counter']}>
          <input type="checkbox" checked={keyCounterEnabled} onchange={toggleKeyCounter} data-testid="settings-key-counter-toggle" />
          {settingsItemLabel('key-counter')}
        </label>
        </SettingItem>
        <SettingItem id="key-counter-style" hidden={!search.itemVisible['key-counter-style']} atDefault={atDefaultOf(keyCounterStyle, SETTINGS_SCHEMA.keyCounterStyle)} onRevert={() => (keyCounterStyle = revertSetting(SETTINGS_SCHEMA.keyCounterStyle))}>
        <div class="select-row" hidden={!search.itemVisible['key-counter-style']}>
          <span id="settings-key-counter-style-label">{settingsItemLabel('key-counter-style')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-key-counter-style" labelledby="settings-key-counter-style-label" value={keyCounterStyle} options={KEY_COUNTER_STYLE_OPTIONS} onchange={onKeyCounterStyleChange} />
          </span>
        </div>
        </SettingItem>
        <SettingItem id="gameplay-leaderboard" hidden={!search.itemVisible['gameplay-leaderboard']} atDefault={atDefaultOf(gameplayLeaderboardEnabled, SETTINGS_SCHEMA.gameplayLeaderboardEnabled)} onRevert={() => (gameplayLeaderboardEnabled = revertSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled))}>
        <label class="toggle-row" hidden={!search.itemVisible['gameplay-leaderboard']}>
          <input type="checkbox" checked={gameplayLeaderboardEnabled} onchange={toggleGameplayLeaderboard} data-testid="settings-gameplay-leaderboard-toggle" />
          {settingsItemLabel('gameplay-leaderboard')}
        </label>
        </SettingItem>
        <SettingItem id="require-hold-for-pause" hidden={!search.itemVisible['require-hold-for-pause']} atDefault={atDefaultOf(alwaysRequireHoldingForPause, SETTINGS_SCHEMA.alwaysRequireHoldingForPause)} onRevert={() => (alwaysRequireHoldingForPause = revertSetting(SETTINGS_SCHEMA.alwaysRequireHoldingForPause))}>
        <label class="toggle-row" hidden={!search.itemVisible['require-hold-for-pause']}>
          <input type="checkbox" checked={alwaysRequireHoldingForPause} onchange={toggleAlwaysRequireHoldingForPause} data-testid="settings-require-hold-for-pause-toggle" />
          {settingsItemLabel('require-hold-for-pause')}
        </label>
        </SettingItem>
        <SettingItem id="show-hold-for-menu-button" hidden={!search.itemVisible['show-hold-for-menu-button']} atDefault={atDefaultOf(alwaysShowHoldForMenuButton, SETTINGS_SCHEMA.alwaysShowHoldForMenuButton)} onRevert={() => (alwaysShowHoldForMenuButton = revertSetting(SETTINGS_SCHEMA.alwaysShowHoldForMenuButton))}>
        <label class="toggle-row" hidden={!search.itemVisible['show-hold-for-menu-button']}>
          <input type="checkbox" checked={alwaysShowHoldForMenuButton} onchange={toggleAlwaysShowHoldForMenuButton} data-testid="settings-show-hold-for-menu-button-toggle" />
          {settingsItemLabel('show-hold-for-menu-button')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-input" hidden={!search.subsectionVisible['gameplay-input']}>
        <h3>{settingsSubsectionTitle('gameplay-input')}</h3>
        <SettingItem id="gameplay-cursor-size" hidden={!search.itemVisible['gameplay-cursor-size']} atDefault={atDefaultOf(gameplayCursorSize, SETTINGS_SCHEMA.gameplayCursorSize)} onRevert={() => (gameplayCursorSize = revertSetting(SETTINGS_SCHEMA.gameplayCursorSize))}>
        <label class="slider-row" hidden={!search.itemVisible['gameplay-cursor-size']}>
          <span class="slider-label">{settingsItemLabel('gameplay-cursor-size')}</span>
          <input
            type="range"
            min="0.1"
            max="2"
            step="0.01"
            value={gameplayCursorSize}
            style:background-image={sliderTrackFill((gameplayCursorSize - 0.1) / (2 - 0.1))}
            oninput={onGameplayCursorSizeInput}
            data-testid="settings-gameplay-cursor-size"
          />
          <span data-testid="settings-gameplay-cursor-size-value">{@render fixedValue(cursorSizeLabel(gameplayCursorSize))}</span>
        </label>
        </SettingItem>
        <SettingItem id="auto-cursor-size" hidden={!search.itemVisible['auto-cursor-size']} atDefault={atDefaultOf(autoCursorSize, SETTINGS_SCHEMA.autoCursorSize)} onRevert={() => (autoCursorSize = revertSetting(SETTINGS_SCHEMA.autoCursorSize))}>
        <label class="toggle-row" hidden={!search.itemVisible['auto-cursor-size']}>
          <input type="checkbox" checked={autoCursorSize} onchange={toggleAutoCursorSize} data-testid="settings-auto-cursor-size-toggle" />
          {settingsItemLabel('auto-cursor-size')}
        </label>
        </SettingItem>
        <SettingItem id="cursor-during-touch" hidden={!search.itemVisible['cursor-during-touch']} atDefault={atDefaultOf(gameplayCursorDuringTouch, SETTINGS_SCHEMA.gameplayCursorDuringTouch)} onRevert={() => (gameplayCursorDuringTouch = revertSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch))}>
        <label class="toggle-row" hidden={!search.itemVisible['cursor-during-touch']}>
          <input type="checkbox" checked={gameplayCursorDuringTouch} onchange={toggleGameplayCursorDuringTouch} data-testid="settings-cursor-during-touch-toggle" />
          {settingsItemLabel('cursor-during-touch')}
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-gameplay-mods" hidden={!search.subsectionVisible['gameplay-mods']}>
        <h3>{settingsSubsectionTitle('gameplay-mods')}</h3>
        <SettingItem id="first-object-visibility" hidden={!search.itemVisible['first-object-visibility']} atDefault={atDefaultOf(increaseFirstObjectVisibility, SETTINGS_SCHEMA.increaseFirstObjectVisibility)} onRevert={() => (increaseFirstObjectVisibility = revertSetting(SETTINGS_SCHEMA.increaseFirstObjectVisibility))}>
        <label class="toggle-row" hidden={!search.itemVisible['first-object-visibility']}>
          <input
            type="checkbox"
            checked={increaseFirstObjectVisibility}
            onchange={toggleIncreaseFirstObjectVisibility}
            data-testid="settings-first-object-visibility-toggle"
          />
          {settingsItemLabel('first-object-visibility')}
        </label>
        </SettingItem>
      </div>
    </section>
    {/if}

    <!-- 规则集分区（#10 A19，官方 38b9aa5 起 `RulesetSection.cs:11-27`）：不再有「Rulesets」父分区，每个规则集一个顶层分区（标题 = 规则集名，排在游玩之后、音频之前，`SettingsOverlay.cs:44`），
         分区里只有一个没有标题的小节（`RulesetSettingsSubsection.cs` 的 `Header => string.Empty`、`CreateHeader() => Empty()`）。本仓有设置项的规则集是 osu!、taiko、mania；catch 没有设置项，不建。 -->
    {#if sectionMounted('osu')}
    <section data-section="osu" data-current={currentSection === 'osu'} data-testid="settings-section-osu" hidden={!search.sectionVisible.osu}>
      <h2>{settingsSectionTitle('osu')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-ruleset-osu" hidden={!search.subsectionVisible['ruleset-osu']}>
        <SettingItem id="osu-snaking-in" hidden={!search.itemVisible['osu-snaking-in']} atDefault={atDefaultOf(osuSnakingIn, SETTINGS_SCHEMA.sliderSnakingIn)} onRevert={() => (osuSnakingIn = revertSetting(SETTINGS_SCHEMA.sliderSnakingIn))}>
        <label class="toggle-row" hidden={!search.itemVisible['osu-snaking-in']}>
          <input type="checkbox" checked={osuSnakingIn} onchange={toggleOsuSnakingIn} data-testid="settings-osu-snaking-in-toggle" />
          {settingsItemLabel('osu-snaking-in')}
        </label>
        </SettingItem>
        <SettingItem id="osu-snaking-out" hidden={!search.itemVisible['osu-snaking-out']} atDefault={atDefaultOf(osuSnakingOut, SETTINGS_SCHEMA.sliderSnakingOut)} onRevert={() => (osuSnakingOut = revertSetting(SETTINGS_SCHEMA.sliderSnakingOut))}>
        <label class="toggle-row" hidden={!search.itemVisible['osu-snaking-out']}>
          <input type="checkbox" checked={osuSnakingOut} onchange={toggleOsuSnakingOut} data-testid="settings-osu-snaking-out-toggle" />
          {settingsItemLabel('osu-snaking-out')}
        </label>
        </SettingItem>
        <SettingItem id="osu-hit-animations" hidden={!search.itemVisible['osu-hit-animations']} atDefault={atDefaultOf(osuHitAnimations, SETTINGS_SCHEMA.osuHitAnimations)} onRevert={() => (osuHitAnimations = revertSetting(SETTINGS_SCHEMA.osuHitAnimations))}>
        <label class="toggle-row" hidden={!search.itemVisible['osu-hit-animations']} title={t(SettingsScreenStrings.osuHitAnimationsTooltip)}>
          <input type="checkbox" checked={osuHitAnimations} onchange={toggleOsuHitAnimations} data-testid="settings-osu-hit-animations-toggle" />
          {settingsItemLabel('osu-hit-animations')}
        </label>
        </SettingItem>
        <SettingItem id="osu-cursor-trail" hidden={!search.itemVisible['osu-cursor-trail']} atDefault={atDefaultOf(osuCursorTrail, SETTINGS_SCHEMA.cursorTrailEnabled)} onRevert={() => (osuCursorTrail = revertSetting(SETTINGS_SCHEMA.cursorTrailEnabled))}>
        <label class="toggle-row" hidden={!search.itemVisible['osu-cursor-trail']}>
          <input type="checkbox" checked={osuCursorTrail} onchange={toggleOsuCursorTrail} data-testid="settings-osu-cursor-trail-toggle" />
          {settingsItemLabel('osu-cursor-trail')}
        </label>
        </SettingItem>
        <SettingItem id="osu-cursor-ripples" hidden={!search.itemVisible['osu-cursor-ripples']} atDefault={atDefaultOf(osuCursorRipples, SETTINGS_SCHEMA.cursorRippleEnabled)} onRevert={() => (osuCursorRipples = revertSetting(SETTINGS_SCHEMA.cursorRippleEnabled))}>
        <label class="toggle-row" hidden={!search.itemVisible['osu-cursor-ripples']}>
          <input type="checkbox" checked={osuCursorRipples} onchange={toggleOsuCursorRipples} data-testid="settings-osu-cursor-ripples-toggle" />
          {settingsItemLabel('osu-cursor-ripples')}
        </label>
        </SettingItem>
        <SettingItem id="osu-playfield-border-style" hidden={!search.itemVisible['osu-playfield-border-style']} atDefault={atDefaultOf(osuPlayfieldBorderStyle, SETTINGS_SCHEMA.playfieldBorderStyle)} onRevert={() => (osuPlayfieldBorderStyle = revertSetting(SETTINGS_SCHEMA.playfieldBorderStyle))}>
        <div class="select-row" hidden={!search.itemVisible['osu-playfield-border-style']}>
          <span id="settings-osu-playfield-border-style-label">{settingsItemLabel('osu-playfield-border-style')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-osu-playfield-border-style" labelledby="settings-osu-playfield-border-style-label" value={osuPlayfieldBorderStyle} options={PLAYFIELD_BORDER_OPTIONS} onchange={onOsuPlayfieldBorderStyleChange} />
          </span>
        </div>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('taiko')}
    <section data-section="taiko" data-current={currentSection === 'taiko'} data-testid="settings-section-taiko" hidden={!search.sectionVisible.taiko}>
      <h2>{settingsSectionTitle('taiko')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-ruleset-taiko" hidden={!search.subsectionVisible['ruleset-taiko']}>
        <SettingItem id="taiko-hit-animations" hidden={!search.itemVisible['taiko-hit-animations']} atDefault={atDefaultOf(taikoHitAnimationsEnabled, SETTINGS_SCHEMA.taikoHitAnimations)} onRevert={() => (taikoHitAnimationsEnabled = revertSetting(SETTINGS_SCHEMA.taikoHitAnimations))}>
        <label class="toggle-row" hidden={!search.itemVisible['taiko-hit-animations']} title={t(SettingsScreenStrings.taikoHitAnimationsTooltip)}>
          <input
            type="checkbox"
            checked={taikoHitAnimationsEnabled}
            onchange={toggleTaikoHitAnimations}
            data-testid="settings-taiko-hit-animations-toggle"
          />
          {settingsItemLabel('taiko-hit-animations')}
        </label>
        </SettingItem>
        <!-- 命中动画关掉时本行置灰不可改（官方 `TaikoSettingsSubsection.cs:56-59`），禁用态的透明度 0.3 照 `OsuCheckbox.cs:81`。 -->
        <SettingItem id="taiko-rate-adjusted-hit-animation" hidden={!search.itemVisible['taiko-rate-adjusted-hit-animation']} atDefault={atDefaultOf(taikoRateAdjustedHitAnimation, SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation)} disabled={!taikoHitAnimationsEnabled} onRevert={() => (taikoRateAdjustedHitAnimation = revertSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation))}>
        <label
          class="toggle-row"
          class:toggle-row-disabled={!taikoHitAnimationsEnabled}
          hidden={!search.itemVisible['taiko-rate-adjusted-hit-animation']}
          title={t(SettingsScreenStrings.taikoRateAdjustedTooltip)}
        >
          <input
            type="checkbox"
            checked={taikoRateAdjustedHitAnimation}
            disabled={!taikoHitAnimationsEnabled}
            onchange={toggleTaikoRateAdjustedHitAnimation}
            data-testid="settings-taiko-rate-adjusted-hit-animation-toggle"
          />
          {settingsItemLabel('taiko-rate-adjusted-hit-animation')}
        </label>
        </SettingItem>
        <SettingItem id="taiko-vertical-track" hidden={!search.itemVisible['taiko-vertical-track']} atDefault={atDefaultOf(taikoVerticalTrack, SETTINGS_SCHEMA.taikoVerticalTrack)} onRevert={() => (taikoVerticalTrack = revertSetting(SETTINGS_SCHEMA.taikoVerticalTrack))}>
        <div class="select-row" hidden={!search.itemVisible['taiko-vertical-track']} title={t(SettingsScreenStrings.taikoVerticalTrackTooltip)}>
          <span id="settings-taiko-vertical-track-label">{settingsItemLabel('taiko-vertical-track')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-taiko-vertical-track" labelledby="settings-taiko-vertical-track-label" value={taikoVerticalTrack} options={TAIKO_VERTICAL_TRACK_OPTIONS} onchange={onTaikoVerticalTrackChange} />
          </span>
        </div>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('mania')}
    <section data-section="mania" data-current={currentSection === 'mania'} data-testid="settings-section-mania" hidden={!search.sectionVisible.mania}>
      <h2>{settingsSectionTitle('mania')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-ruleset-mania" hidden={!search.subsectionVisible['ruleset-mania']}>
        <SettingItem id="mania-scroll-direction" hidden={!search.itemVisible['mania-scroll-direction']} atDefault={atDefaultOf(maniaScrollDirection, SETTINGS_SCHEMA.maniaScrollDirection)} onRevert={() => (maniaScrollDirection = revertSetting(SETTINGS_SCHEMA.maniaScrollDirection))}>
        <div class="select-row" hidden={!search.itemVisible['mania-scroll-direction']}>
          <span id="settings-mania-scroll-direction-label">{settingsItemLabel('mania-scroll-direction')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-mania-scroll-direction" labelledby="settings-mania-scroll-direction-label" value={maniaScrollDirection} options={MANIA_SCROLL_DIRECTION_OPTIONS} onchange={onManiaScrollDirectionChange} />
          </span>
        </div>
        </SettingItem>
        <SettingItem id="mania-scroll-speed" hidden={!search.itemVisible['mania-scroll-speed']} atDefault={atDefaultOf(maniaScrollSpeed, SETTINGS_SCHEMA.maniaScrollSpeed)} onRevert={() => (maniaScrollSpeed = revertSetting(SETTINGS_SCHEMA.maniaScrollSpeed))}>
        <label class="slider-row" hidden={!search.itemVisible['mania-scroll-speed']}>
          <span class="slider-label">{settingsItemLabel('mania-scroll-speed')}</span>
          <input
            type="range"
            min={SCROLL_SPEED_MIN}
            max={SCROLL_SPEED_MAX}
            step={SCROLL_SPEED_PRECISION}
            value={maniaScrollSpeed}
            style:background-image={sliderTrackFill((maniaScrollSpeed - SCROLL_SPEED_MIN) / (SCROLL_SPEED_MAX - SCROLL_SPEED_MIN))}
            oninput={onManiaScrollSpeedInput}
            onkeydown={onManiaScrollSpeedKeydown}
            data-testid="settings-mania-scroll-speed"
          />
          <span class="slider-value-wide" data-testid="settings-mania-scroll-speed-value"><FixedWidthText text={scrollSpeedLabel(maniaScrollSpeed)} exclude={nonDigitCharacters(scrollSpeedLabel(maniaScrollSpeed))} /></span>
        </label>
        </SettingItem>
        <SettingItem id="mania-timing-colouring" hidden={!search.itemVisible['mania-timing-colouring']} atDefault={atDefaultOf(maniaTimingColouring, SETTINGS_SCHEMA.maniaTimingBasedNoteColouring)} onRevert={() => (maniaTimingColouring = revertSetting(SETTINGS_SCHEMA.maniaTimingBasedNoteColouring))}>
        <label class="toggle-row" hidden={!search.itemVisible['mania-timing-colouring']}>
          <input type="checkbox" checked={maniaTimingColouring} onchange={toggleManiaTimingColouring} data-testid="settings-mania-timing-colouring-toggle" />
          {settingsItemLabel('mania-timing-colouring')}
        </label>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('audio')}
    <section data-section="audio" data-current={currentSection === 'audio'} data-testid="settings-section-audio" hidden={!search.sectionVisible.audio}>
      <h2>{settingsSectionTitle('audio')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-audio-volume" hidden={!search.subsectionVisible['audio-volume']}>
        <h3>{settingsSubsectionTitle('audio-volume')}</h3>
        <SettingItem id="volume-master" hidden={!search.itemVisible['volume-master']} atDefault={atDefaultOf(volumeMaster, SETTINGS_SCHEMA.volumeMaster)} onRevert={() => (volumeMaster = revertSetting(SETTINGS_SCHEMA.volumeMaster))}>
        <label class="slider-row" hidden={!search.itemVisible['volume-master']}>
          <span class="slider-label">{settingsItemLabel('volume-master')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(volumeMaster * 100)}
            style:background-image={sliderTrackFill(volumeMaster)}
            oninput={onVolumeMasterInput}
            data-testid="settings-volume-master"
          />
          <span data-testid="settings-volume-master-value">{@render fixedValue(`${Math.round(volumeMaster * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="volume-inactive" hidden={!search.itemVisible['volume-inactive']} atDefault={atDefaultOf(volumeInactive, SETTINGS_SCHEMA.volumeInactive)} onRevert={() => (volumeInactive = revertSetting(SETTINGS_SCHEMA.volumeInactive))}>
        <label class="slider-row" hidden={!search.itemVisible['volume-inactive']}>
          <span class="slider-label">{settingsItemLabel('volume-inactive')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(volumeInactive * 100)}
            style:background-image={sliderTrackFill(volumeInactive)}
            oninput={onVolumeInactiveInput}
            data-testid="settings-volume-inactive"
          />
          <span data-testid="settings-volume-inactive-value">{@render fixedValue(`${Math.round(volumeInactive * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="volume-effect" hidden={!search.itemVisible['volume-effect']} atDefault={atDefaultOf(volumeEffect, SETTINGS_SCHEMA.volumeEffect)} onRevert={() => (volumeEffect = revertSetting(SETTINGS_SCHEMA.volumeEffect))}>
        <label class="slider-row" hidden={!search.itemVisible['volume-effect']}>
          <span class="slider-label">{settingsItemLabel('volume-effect')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(volumeEffect * 100)}
            style:background-image={sliderTrackFill(volumeEffect)}
            oninput={onVolumeEffectInput}
            data-testid="settings-volume-effect"
          />
          <span data-testid="settings-volume-effect-value">{@render fixedValue(`${Math.round(volumeEffect * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="volume-music" hidden={!search.itemVisible['volume-music']} atDefault={atDefaultOf(volumeMusic, SETTINGS_SCHEMA.volumeMusic)} onRevert={() => (volumeMusic = revertSetting(SETTINGS_SCHEMA.volumeMusic))}>
        <label class="slider-row" hidden={!search.itemVisible['volume-music']}>
          <span class="slider-label">{settingsItemLabel('volume-music')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(volumeMusic * 100)}
            style:background-image={sliderTrackFill(volumeMusic)}
            oninput={onVolumeMusicInput}
            data-testid="settings-volume-music"
          />
          <span data-testid="settings-volume-music-value">{@render fixedValue(`${Math.round(volumeMusic * 100)}%`)}</span>
        </label>
        </SettingItem>
        <SettingItem id="volume-hitsound" hidden={!search.itemVisible['volume-hitsound']} atDefault={atDefaultOf(volumeHitsound, SETTINGS_SCHEMA.volumeHitsound)} onRevert={() => (volumeHitsound = revertSetting(SETTINGS_SCHEMA.volumeHitsound))}>
        <label class="slider-row" hidden={!search.itemVisible['volume-hitsound']}>
          <span class="slider-label">{settingsItemLabel('volume-hitsound')}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(volumeHitsound * 100)}
            style:background-image={sliderTrackFill(volumeHitsound)}
            oninput={onVolumeHitsoundInput}
            data-testid="settings-volume-hitsound"
          />
          <span data-testid="settings-volume-hitsound-value">{@render fixedValue(`${Math.round(volumeHitsound * 100)}%`)}</span>
        </label>
        </SettingItem>
      </div>
      <!-- 09b：偏移调整。官方 `OffsetSettings.cs:26-30` → `AudioOffsetAdjustControl.cs`：滑条（`:59-67`）、其下的历史刻度带（`:68-86`）、提示文字（`:87`）、
           「应用建议偏移」按钮（`:90-101`）。官方这一节的第二项「自动调整谱面偏移」是谱面级且会自动生效，Q9 排除，不建。「偏移向导」官方没有（只有一个没接上的字符串），本仓按 spec 故事 341、369、520 加。 -->
      <div class="settings-subsection" data-testid="settings-subsection-audio-offset" hidden={!search.subsectionVisible['audio-offset']}>
        <h3>{settingsSubsectionTitle('audio-offset')}</h3>
        <!-- 官方偏移控件整个是一个 `SettingsItemV2`（`OffsetSettings.cs:26-30`）：按钮在整块右缘，高度只取滑条行，免得拉到提示与按钮那么高。 -->
        <SettingItem
          id="audio-offset"
          revertVisible={search.itemVisible['audio-offset']}
          atDefault={atDefaultOf(audioOffsetMs, SETTINGS_SCHEMA.audioOffsetMs)}
          onRevert={() => (audioOffsetMs = revertSetting(SETTINGS_SCHEMA.audioOffsetMs))}
          revertHeight="calc(var(--s1) * 32)"
        >
        <div class="offset-control">
          <label class="slider-row offset-row" hidden={!search.itemVisible['audio-offset']}>
            <span class="slider-label">{settingsItemLabel('audio-offset')}</span>
            <input
              type="range"
              min={OFFSET_MIN_MS}
              max={OFFSET_MAX_MS}
              step={OFFSET_STEP_MS}
              value={audioOffsetMs}
              style:background-image={sliderTrackFill((audioOffsetMs - OFFSET_MIN_MS) / (OFFSET_MAX_MS - OFFSET_MIN_MS))}
              title={offsetExplanation(audioOffsetMs)}
              aria-valuetext={offsetExplanation(audioOffsetMs)}
              oninput={onAudioOffsetInput}
              data-testid="settings-audio-offset"
            />
            <span data-testid="settings-audio-offset-value"><FixedWidthText text={offsetValueLabel(audioOffsetMs)} exclude={OFFSET_VALUE_PLAIN} /></span>
          </label>
          <!-- 历史刻度：一维竖线，每局一根，每新增一根旧的透明度乘 0.95（`AudioOffsetAdjustControl.cs:115-133`）。没有建议时收起（`:162`），收起与展开的高度动画照 `hintNote.MoveToY(…, 200, OutQuint)`（`:164`、`:172`）。 -->
          <div class="offset-ticks" aria-hidden="true" data-collapsed={!offsetView.ticksVisible} hidden={!search.itemVisible['audio-offset']} data-testid="settings-audio-offset-ticks">
            {#each offsetTicks as tick, i (i)}
              <span class="offset-tick" style:left={offsetTickLeft(tick.position)} style:opacity={tick.alpha} data-testid="settings-audio-offset-tick"></span>
            {/each}
          </div>
          <p class="offset-hint" data-hint-kind={offsetView.hint.kind} hidden={!search.itemVisible['audio-offset']} data-testid="settings-audio-offset-hint">{offsetView.hint.text}</p>
          <div class="offset-actions">
            <button
              type="button"
              class="offset-button"
              disabled={!offsetView.applyEnabled}
              hidden={!search.itemVisible['audio-offset-apply']}
              onclick={applySuggestedOffset}
              data-testid="settings-audio-offset-apply"
            >
              {settingsItemLabel('audio-offset-apply')}
            </button>
            <button
              type="button"
              class="offset-button"
              hidden={!search.itemVisible['audio-offset-wizard']}
              disabled={offsetWizardBlocked}
              aria-describedby={offsetWizardBlocked ? 'settings-audio-offset-wizard-note' : undefined}
              onclick={() => onOpenOffsetWizard?.()}
              data-testid="settings-audio-offset-wizard"
            >
              {settingsItemLabel('audio-offset-wizard')}
            </button>
          </div>
          {#if offsetWizardBlocked}
            <p class="offset-hint" id="settings-audio-offset-wizard-note" hidden={!search.itemVisible['audio-offset-wizard']} data-testid="settings-audio-offset-wizard-note">{t(OffsetStrings.wizardBlockedWhilePlaying)}</p>
          {/if}
        </div>
        </SettingItem>
      </div>
    </section>
    {/if}

    {#if sectionMounted('graphics')}
    <section data-section="graphics" data-current={currentSection === 'graphics'} data-testid="settings-section-graphics" hidden={!search.sectionVisible.graphics}>
      <h2>{settingsSectionTitle('graphics')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-graphics-renderer" hidden={!search.subsectionVisible['graphics-renderer']}>
        <h3>{settingsSubsectionTitle('graphics-renderer')}</h3>
        <SettingItem id="frame-limit" hidden={!search.itemVisible['frame-limit']} atDefault={atDefaultOf(frameSync, SETTINGS_SCHEMA.frameSync)} onRevert={() => (frameSync = revertSetting(SETTINGS_SCHEMA.frameSync))}>
        <div class="select-row" hidden={!search.itemVisible['frame-limit']}>
          <span id="settings-frame-limit-label">{settingsItemLabel('frame-limit')}</span>
          <span class="select-field">
            <Dropdown variant="form" unit="var(--s1)" testid="settings-frame-limit-select" labelledby="settings-frame-limit-label" describedby="settings-frame-limit-note" value={frameSync} options={FRAME_SYNC_OPTIONS} onchange={onFrameSyncChange} />
          </span>
        </div>
        </SettingItem>
        <!-- 32d 第一阶段审查裁定 1：照实说网页里帧率由显示器刷新率决定，这一项（照官方做了设置项）不改变帧率。 -->
        <p class="setting-note" id="settings-frame-limit-note" hidden={!search.itemVisible['frame-limit']} data-testid="settings-frame-limit-note">
          {t(SettingsScreenStrings.frameLimitNote)}
        </p>
        <SettingItem id="fps-meter" hidden={!search.itemVisible['fps-meter']} atDefault={atDefaultOf(fpsMeterEnabled, SETTINGS_SCHEMA.fpsMeterEnabled)} onRevert={() => (fpsMeterEnabled = revertSetting(SETTINGS_SCHEMA.fpsMeterEnabled))}>
        <label class="toggle-row" hidden={!search.itemVisible['fps-meter']}>
          <input type="checkbox" checked={fpsMeterEnabled} onchange={toggleFpsMeter} data-testid="settings-fps-toggle" />
          {settingsItemLabel('fps-meter')}
        </label>
        </SettingItem>
        {#if touchDevice}
          <!-- #159：触屏设备专用（桌面上不渲染）。 -->
          <SettingItem id="touch-performance" hidden={!search.itemVisible['touch-performance']} atDefault={atDefaultOf(touchPerformanceProfile, SETTINGS_SCHEMA.touchPerformanceProfile)} onRevert={() => (touchPerformanceProfile = revertSetting(SETTINGS_SCHEMA.touchPerformanceProfile))}>
          <label class="toggle-row" hidden={!search.itemVisible['touch-performance']}>
            <input type="checkbox" checked={touchPerformanceProfile} onchange={toggleTouchPerformance} aria-describedby="settings-touch-performance-note" data-testid="settings-touch-performance-toggle" />
            {settingsItemLabel('touch-performance')}
          </label>
          </SettingItem>
          <p class="setting-note" id="settings-touch-performance-note" hidden={!search.itemVisible['touch-performance']}>{t(PlatformStrings.touchPerformanceNote)}</p>
          {#if fullscreenSupported}
            <div class="fullscreen-row" hidden={!search.itemVisible['fullscreen']}>
              <button type="button" class="fullscreen-button" disabled={fullscreenDenied} aria-describedby={fullscreenDenied ? 'settings-fullscreen-note' : undefined} onclick={() => void onFullscreenClick()} data-testid="settings-fullscreen">
                {t(fullscreenOn ? PlatformStrings.fullscreenExit : PlatformStrings.fullscreenEnter)}
              </button>
              {#if fullscreenDenied}
                <p class="setting-note" id="settings-fullscreen-note">{t(PlatformStrings.fullscreenDenied)}</p>
              {/if}
            </div>
          {/if}
        {/if}
      </div>
    </section>
    {/if}

    {#if sectionMounted('maintenance')}
    <!-- 300：维护分区（官方 `MaintenanceSection.cs:22-33`，在图形之后；本仓没有 Online 分区）。危险钮先开确认框（按住确认），恢复钮直接执行。 -->
    <section data-section="maintenance" data-current={currentSection === 'maintenance'} data-testid="settings-section-maintenance" hidden={!search.sectionVisible.maintenance}>
      <h2>{settingsSectionTitle('maintenance')}</h2>
      <div class="settings-subsection" data-testid="settings-subsection-maintenance-beatmaps" hidden={!search.subsectionVisible['maintenance-beatmaps']}>
        <h3>{settingsSubsectionTitle('maintenance-beatmaps')}</h3>
        <div class="maintenance-actions">
          <button type="button" class="maintenance-button" hidden={!search.itemVisible['maintenance-restore-hidden']} disabled={maintenanceBusy} onclick={(event) => runRestoreAllHidden(event.currentTarget).catch(ignoreReportedStorageFailure)} data-testid="settings-maintenance-restore-hidden">{settingsItemLabel('maintenance-restore-hidden')}</button>
          <button type="button" class="maintenance-button-danger" hidden={!search.itemVisible['maintenance-delete-beatmaps']} disabled={maintenanceBusy} onclick={(event) => openMaintenanceConfirm('beatmaps', event.currentTarget)} data-testid="settings-maintenance-delete-beatmaps">{settingsItemLabel('maintenance-delete-beatmaps')}</button>
        </div>
        <SettingItem
          id="roam-cache-limit"
          hidden={!search.itemVisible['roam-cache-limit']}
          atDefault={atDefaultOf(roamCacheLimit, SETTINGS_SCHEMA.roamCacheLimit)}
          onRevert={() => {
            roamCacheLimit = revertSetting(SETTINGS_SCHEMA.roamCacheLimit)
            applyRoamCacheLimit()
          }}
        >
        <label class="slider-row" hidden={!search.itemVisible['roam-cache-limit']}>
          <span class="slider-label">{settingsItemLabel('roam-cache-limit')}</span>
          <input
            type="range"
            min={ROAM_CACHE_LIMIT_MIN}
            max={ROAM_CACHE_LIMIT_MAX}
            step="1"
            value={roamCacheLimit}
            style:background-image={sliderTrackFill((roamCacheLimit - ROAM_CACHE_LIMIT_MIN) / (ROAM_CACHE_LIMIT_MAX - ROAM_CACHE_LIMIT_MIN))}
            oninput={onRoamCacheLimitInput}
            onchange={applyRoamCacheLimit}
            data-testid="settings-roam-cache-limit"
          />
          <span data-testid="settings-roam-cache-limit-value">{@render fixedValue(String(roamCacheLimit))}</span>
        </label>
        </SettingItem>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-maintenance-skins" hidden={!search.subsectionVisible['maintenance-skins']}>
        <h3>{settingsSubsectionTitle('maintenance-skins')}</h3>
        <div class="maintenance-actions">
          <button type="button" class="maintenance-button-danger" hidden={!search.itemVisible['maintenance-delete-skins']} disabled={maintenanceBusy} onclick={(event) => openMaintenanceConfirm('skins', event.currentTarget)} data-testid="settings-maintenance-delete-skins">{settingsItemLabel('maintenance-delete-skins')}</button>
        </div>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-maintenance-scores" hidden={!search.subsectionVisible['maintenance-scores']}>
        <h3>{settingsSubsectionTitle('maintenance-scores')}</h3>
        <div class="maintenance-actions">
          <button type="button" class="maintenance-button-danger" hidden={!search.itemVisible['maintenance-delete-scores']} disabled={maintenanceBusy} onclick={(event) => openMaintenanceConfirm('scores', event.currentTarget)} data-testid="settings-maintenance-delete-scores">{settingsItemLabel('maintenance-delete-scores')}</button>
        </div>
      </div>
      <div class="settings-subsection" data-testid="settings-subsection-maintenance-mod-presets" hidden={!search.subsectionVisible['maintenance-mod-presets']}>
        <h3>{settingsSubsectionTitle('maintenance-mod-presets')}</h3>
        <div class="maintenance-actions">
          <button type="button" class="maintenance-button-danger" hidden={!search.itemVisible['maintenance-delete-mod-presets']} disabled={maintenanceBusy} onclick={(event) => openMaintenanceConfirm('mod-presets', event.currentTarget)} data-testid="settings-maintenance-delete-mod-presets">{settingsItemLabel('maintenance-delete-mod-presets')}</button>
        </div>
      </div>
    </section>
    <ConfirmDialog
      open={maintenanceConfirm !== null}
      title={t(SettingsScreenStrings.maintenanceCautionTitle)}
      message={maintenanceConfirm === null ? '' : t(MAINTENANCE_CONFIRM_TEXT[maintenanceConfirm])}
      confirmLabel={t(SettingsScreenStrings.maintenanceConfirm)}
      cancelLabel={t(SettingsScreenStrings.maintenanceCancel)}
      dangerous
      onConfirm={confirmMaintenance}
      onCancel={() => (maintenanceConfirm = null)}
      returnFocus={returnFocusAfterMaintenance}
    />
    {/if}

    <!-- 253 E-N4：页脚。官方 `SettingsFooter`（`SettingsOverlay.cs:62-67`、`SettingsFooter.cs:24-60`）：内边距上 20、下 30；一排 20 号的规则集图标（灰色，间距 5、整排居中，下方留 10），
         下面是游戏名（18 号粗体）与版本号（16 号，`BuildDisplay` 在官方是点一下打开更新日志的按钮，本站没有更新日志，只显示文字）。官方在分区加载完之后让页脚淡入（`SettingsPanel.cs:235`，500 ms OutQuint）：
         本站的分区在抽屉常驻时就挂齐了，页脚随内容一起在，不另做淡入。图标是 `RulesetIcon` 的自绘形状，不用官方字体字形。 -->
    <div class="settings-footer" data-testid="settings-footer">
      <div class="settings-footer-modes" aria-hidden="true">
        {#each FOOTER_RULESETS as mode (mode)}
          <span class="settings-footer-icon"><RulesetIcon {mode} /></span>
        {/each}
      </div>
      <p class="settings-footer-name" data-testid="settings-footer-name">{APP_NAME}</p>
      <p class="settings-footer-version" data-testid="settings-footer-version">{APP_VERSION}</p>
    </div>
  </div>

  <!-- 改键子面板（D304）。官方 `KeyBindingPanel : SettingsSubPanel`：侧栏（只有返回钮，`SettingsSidebar.cs:48-56`）加内容区（页眉「key configuration / Customise your keys!」、
       固定的搜索框 `SettingsPanel.cs:142`、内容）。本仓的改键界面自带标签页与规则集下拉，所以侧栏没有分区按钮（偏离）。 -->
  <div class="settings-subpanel" role="dialog" aria-modal="true" aria-label={t(SettingsScreenStrings.keybindsTitle)} inert={!subPanelOpen} bind:this={subPanelEl} data-testid="settings-keybinds-subpanel">
    <div class="settings-subpanel-nav">
      <button type="button" class="settings-subpanel-back" data-ui-sounds="sidebar" onclick={closeKeybindsSubPanel} data-testid="settings-keybinds-subpanel-back">
        <Icon name="chevron-left" />
        <span>{t(CommonStrings.back)}</span>
      </button>
    </div>
    <div class="settings-subpanel-body">
      <div class="settings-subpanel-header">
        <h2>{t(SettingsScreenStrings.keybindsTitle)}</h2>
        <p>{t(SettingsScreenStrings.keybindsDescription)}</p>
      </div>
      <input
        type="search"
        class="settings-search"
        placeholder={t(SettingsScreenStrings.keybindsSearchPlaceholder)}
        aria-label={t(SettingsScreenStrings.keybindsSearchPlaceholder)}
        bind:value={subQuery}
        bind:this={subSearchEl}
        use:textInputSounds={{ allowCommit: false }}
        data-testid="settings-keybinds-subpanel-search"
      />
      {#if subPanelMounted}
        <KeybindsPanel query={subQuery} />
      {/if}
    </div>
  </div>
</div>

<style>
  /* 32c 第一阶段：抽屉的外框（定位、宽度、滑入滑出）在 `App.svelte` 的 `.settings-overlay` 上，宽度取 `--settings-drawer-width`。
   * 这里是抽屉内部：左侧导航（`--settings-sidebar-width`）与右侧内容列（`--settings-content-width`）。版式与控件外观在第二阶段
   * 用 impeccable 定，这一阶段只搭结构。
   * 46c：设置面板在屏幕层之外（`leftFloatingOverlayContent`，`OsuGame.cs:1147`、`:1227`），一个官方单位是外层的 `--s1`。抽屉的骨架
   * （两列宽、子面板宽、导航与内容列的内边距和间距）按 s1 缩放；内容列左右内边距照官方 `CONTENT_PADDING`（左 12、右 22，`SettingsPanel.cs:35`），
   * 其余骨架间距是本仓值，照原来的 px 数当单位数。
   * 49y：抽屉里面同样整块按 s1 等比——任一元素的几何 = 1024×768（s1 = 1）下的几何 × s1。没有官方常量的尺寸，把它在 1024×768 下的像素数当单位数
   * （rem 按 16 折算）；1 px 的描边与焦点环不缩。本文件与 `KeybindsPanel.svelte`、`RevertToDefaultButton.svelte`（settings 样式）的长度都写成
   * `calc(var(--s1) * 单位数)`；下拉经 `unit` 传 `var(--s1)`（`Dropdown.svelte`）。
   * 抽屉里还用到几个全站令牌（字阶、圆角、nub 与轨道），它们在 `app.css` 里是 rem / px；这里在抽屉根节点上按 s1 重新声明，子孙读到的就是缩放后的值，
   * 过渡屏右栏与回放面板（49z、50a）不受影响。字号写在根节点上：没有自己字号的文字（条目标签、侧栏分区名）都继承它。 */
  /* 抽屉里的 Form 卡片与下拉头部取石墨表面（design-system「表面」）：官方 Form 控件底是 Background4 压暗（`FormControlBackground.cs:104-124`），本站换成中性石墨，色相不再随抽屉主题。
   * 只在抽屉里覆盖令牌；`Dropdown.svelte` 读同一组 `--dropdown-form-*`，所以抽屉里的下拉与卡片同色。 */
  .settings-screen {
    --dropdown-form-bg: var(--surface-3);
    --dropdown-form-bg-hover: linear-gradient(to bottom, var(--surface-4), var(--surface-3));
    --dropdown-form-bg-focus: linear-gradient(to bottom, var(--surface-5), var(--surface-4));
    --dropdown-form-border-hover: var(--border-strong);
  }

  .settings-screen {
    --font-size-body: calc(var(--s1) * 16);
    --font-size-caption1: calc(var(--s1) * 14);
    --font-size-caption2: calc(var(--s1) * 12);
    --font-size-section: calc(var(--s1) * 24);
    --font-size-subsection: calc(var(--s1) * 20);
    --radius-sm: calc(var(--s1) * 6);
    --radius-md: calc(var(--s1) * 10);
    --radius-lg: calc(var(--s1) * 20);
    --settings-nub-height: calc(var(--s1) * 15);
    --settings-nub-width: calc(var(--s1) * 50);
    --settings-nub-border: calc(var(--s1) * 3);
    --settings-track-height: calc(var(--s1) * 5);
    position: relative;
    display: flex;
    width: 100%;
    height: 100%;
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
    font-size: var(--font-size-body);
    background: var(--surface-0);
  }

  /* beatSync 装饰层（38 号票）：单独一层承载呼吸/跟拍光晕，只动它的 `opacity`——
   * 不直接给 `.settings-screen` 本身做缩放/位移动画，避免表单控件（改键面板/复选框/文件输入）
   * 的几何位置跟着抖动。
   * 46b：原先是根节点的 `::before`，改成根节点的第一个子元素（同一个盒子、同样排在最底层），逐帧节拍属性只写在它身上（见脚本里的 `attachBeatSync`）。
   * 选择器带上 `.settings-screen >`，压过下面 `.settings-screen > :global(*)` 给其余子元素的 `position: relative; z-index: 1`。 */
  .settings-screen > .settings-beat-glow {
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    background-image: radial-gradient(ellipse at top, hsl(var(--accent-h) 60% 30% / 0.5), transparent 60%);
    opacity: 0;
  }

  .settings-screen > :global(*) {
    position: relative;
    z-index: 1;
  }

  /* 283：抽屉的光栅预编副本（`drawerAnimator.ts` 的 `prewarmDrawerRaster`）开合子面板时的两个标记。`!important`：下面的状态规则带着 `.subpanel-open` 与作用域类，选择器权重比这两条高；
   * 两条都只在副本期间（与撤副本后的一帧）生效。
   *   · `data-raster-ghost`（副本开合子面板那一段）：侧栏收窄的几项（宽度、内边距、字号、竖条位置）一步到位，不走过渡——它们每帧都要重排侧栏与主内容（远端每帧样式 + 布局约 8 ms），
   *     画出来的程序与终态相同；子面板与主内容的滑动、淡入淡出与侧栏的压暗照常走过渡（只改合成器属性），途中那些半透明的帧要编的程序正是玩家第一次开合子面板时要编的（253 读数）。
   *   · `data-raster-still`（撤副本时）：所有过渡停用，子面板直接落到收起态。不停的话，副本摘掉 `subpanel-open` 之后子面板 600 ms 的滑出（`visibility` 延迟 600 ms 才变 hidden）
   *     会留在真实抽屉里播，玩家这时打开设置就看见子面板滑走、侧栏展开、主内容淡回（43m TR20 远端稳定红）。 */
  .settings-screen:global([data-raster-ghost]) .settings-nav {
    transition: filter var(--sp-dim-ms) var(--ease-out-quint) !important;
  }

  .settings-screen:global([data-raster-ghost]) :is(.settings-nav-item, .settings-nav-indicator) {
    transition: none !important;
  }

  /* 只点名随 `subpanel-open` 变化的这几层（不写 `*`）：打标记时样式失效只落在它们身上，不必重算整个抽屉（撤副本可能就在玩家点「设置」的那个任务里）。 */
  .settings-screen:global([data-raster-still]) :is(.settings-nav, .settings-nav-item, .settings-nav-indicator, .settings-body),
  .settings-screen:global([data-raster-still]) > .settings-subpanel {
    transition: none !important;
  }

  /* 改键子面板开着时的三处动效（D304，官方 `SettingsOverlay.cs:107-132`；数值在 `keybindSubPanel.ts`，经 `--sp-*` 变量传进来，缓动都是 OutQuint）：
   *   · 侧栏：宽度 170 → 70（`Sidebar.Expanded`，500 ms，`ExpandingContainer.cs:17`），颜色变暗（FadeColour DarkGray 300 ms，`:113`；还原 300 ms，`:124`）。
   *     DarkGray 是 (169,169,169)，乘上去就是亮度 × 0.663。
   *   · 主内容：左移一个内容宽（`MoveToX(-PANEL_WIDTH, 500)`，`:116`；回位 `:127`），同时整块淡出（`SectionsContainer.FadeOut(300)`，`:115`；淡入 500，`:126`）。
   *     淡完之后 `visibility: hidden`：不再接焦点、读屏也读不到（官方淡出后 `IsPresent` 为假）。
   *   · 子面板：自身进出场 600 ms 滑动、300 ms 淡入淡出（`SettingsPanel.cs:175-210`）。
   * 打开与关闭两个方向的时长不同（淡出 300 / 淡入 500），所以 `transition` 写在两个状态各一份上：写在「到达的那个状态」里，决定走过去的时长。 */
  .settings-nav {
    flex: 0 0 auto;
    width: var(--settings-sidebar-width);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 4);
    padding: calc(var(--s1) * 16) calc(var(--s1) * 8);
    overflow-x: hidden;
    overflow-y: auto;
    transition:
      width var(--sp-sidebar-ms) var(--ease-out-quint),
      padding var(--sp-sidebar-ms) var(--ease-out-quint),
      filter var(--sp-undim-ms) var(--ease-out-quint);
  }

  .settings-screen.subpanel-open .settings-nav {
    width: var(--sp-collapsed-width);
    padding-inline: calc(var(--s1) * 2);
    filter: brightness(0.663);
    transition:
      width var(--sp-sidebar-ms) var(--ease-out-quint),
      padding var(--sp-sidebar-ms) var(--ease-out-quint),
      filter var(--sp-dim-ms) var(--ease-out-quint);
  }

  /* 侧栏按钮（123，E-09）：官方 `SidebarIconButton`（高 46、内边距 5，`SidebarIconButton.cs:60-63`）。文字常态 Light3、悬停 Light1、选中 Content1，颜色渐变 500 ms OutQuint
   * （`:116-134`、`SidebarButton.cs:13`）；悬停时淡入一层 Light4、不透明度 0.1 的底（`SidebarButton.cs:45-48`，同样 500 ms）；选中时左边出现 4 宽的竖条（Highlight1），
   * 高度 4 → 18、500 ms OutElasticHalf（`:124-125`），不选中时淡出并缩回 4（OutQuint，`:131-132`）。官方有分区图标，本站没有（偏离），文字顶到竖条右边。 */
  .settings-nav-item {
    position: relative;
    isolation: isolate;
    box-sizing: border-box;
    flex: 0 0 auto;
    min-height: calc(var(--s1) * 46);
    text-align: left;
    padding: calc(var(--s1) * 5) calc(var(--s1) * 9.6) calc(var(--s1) * 5) calc(var(--s1) * 24);
    border: none;
    border-radius: var(--radius-sm, 0.25rem);
    background: transparent;
    color: var(--ov-light3);
    font: inherit;
    /* 33 段 C：分区名换了语言之后更长（日文「ユーザーインターフェース」、收起态下英文 `User Interface`），原先 nowrap + 省略号会把它截成「ユーザーインター…」。
     * 改成放不下就折行：中文四字名与英文 `User Interface` 在展开态一行放得下，不受影响。
     * 89：折行的位置只能是空格（缺省的 `overflow-wrap: normal`），英文单词（Gameplay）不得在字母间折断；无空格的中 / 日 / 韩文才允许任意处折行（见下面 :lang）。 */
    cursor: pointer;
    transition:
      color 500ms var(--ease-out-quint),
      padding var(--sp-sidebar-ms) var(--ease-out-quint),
      font-size var(--sp-sidebar-ms) var(--ease-out-quint);
  }

  .settings-nav-item:lang(zh),
  .settings-nav-item:lang(ja),
  .settings-nav-item:lang(ko) {
    overflow-wrap: anywhere;
  }

  /* 300：收起态（70 宽）里放不下的英文单词（`Maintenance`）截成「Maintena…」，不撑破按钮；多词名照常在空格处折行。
   * 官方的文字从 x=60 开始画（`SidebarIconButton.cs:75-92`），收起宽 70 下只剩一小截，这里截成省略号。 */
  .settings-nav-item:lang(en) .settings-nav-label {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .settings-nav-item::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: var(--ov-light4);
    opacity: 0;
    transition: opacity 500ms var(--ease-out-quint);
  }

  .settings-nav-item:hover {
    color: var(--ov-light1);
  }

  .settings-nav-item:hover::before {
    opacity: 0.1;
  }

  .settings-nav-item.selected {
    color: var(--ov-content1);
  }

  .settings-nav-item:focus-visible {
    outline: 2px solid var(--ov-highlight1);
    outline-offset: -2px;
  }

  .settings-nav-label {
    display: block;
  }

  .settings-nav-indicator {
    position: absolute;
    left: calc(var(--s1) * 9);
    top: 50%;
    width: calc(var(--s1) * 4);
    height: calc(var(--s1) * 4);
    border-radius: calc(var(--s1) * 1.5);
    background: var(--ov-highlight1);
    opacity: 0;
    transform: translateY(-50%);
    transition:
      opacity 500ms var(--ease-out-quint),
      height 500ms var(--ease-out-quint),
      left var(--sp-sidebar-ms) var(--ease-out-quint);
  }

  .settings-nav-item.selected .settings-nav-indicator {
    height: calc(var(--s1) * 18);
    opacity: 1;
    /* OutElasticHalf：略过冲再回落。 */
    transition:
      opacity 500ms var(--ease-out-quint),
      height 500ms cubic-bezier(0.3, 1.6, 0.55, 1),
      left var(--sp-sidebar-ms) var(--ease-out-quint);
  }

  /* 收起成 70 宽时没有图标可用，用更小的字和更窄的内边距让四个字的分区名（用户界面）完整放下；竖条贴着左边。 */
  .settings-screen.subpanel-open .settings-nav-item {
    padding-inline: calc(var(--s1) * 7) calc(var(--s1) * 1);
    /* 89：最长的英文单词（Gameplay、Graphics、Rulesets、Interface）要在 70 − 2 × 2 − 8 = 58 个单位里放得下，不在字母间折断；caption2 的 12 放不下 Gameplay（61），收到它的 0.9。 */
    font-size: calc(var(--font-size-caption2) * 0.9);
    text-align: center;
  }
  /* 收起态的选中竖条贴到按钮最左（普通态在 9），不压文字。 */
  .settings-screen.subpanel-open .settings-nav-indicator {
    left: calc(var(--s1) * 2);
  }

  .settings-body {
    flex: 0 0 var(--settings-content-width);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 24);
    padding: calc(var(--s1) * 24) calc(var(--s1) * 22) calc(var(--s1) * 24) calc(var(--s1) * 12);
    overflow-y: auto;
    transition:
      transform var(--sp-content-slide-ms) var(--ease-out-quint),
      opacity var(--sp-sections-in-ms) var(--ease-out-quint),
      visibility 0s;
  }

  .settings-screen.subpanel-open .settings-body {
    transform: translateX(calc(-1 * var(--sp-panel-width)));
    opacity: 0;
    visibility: hidden;
    transition:
      transform var(--sp-content-slide-ms) var(--ease-out-quint),
      opacity var(--sp-sections-out-ms) var(--ease-out-quint),
      visibility 0s linear var(--sp-sections-out-ms);
  }

  /* 子面板：左边缘在收起后的侧栏右侧，宽 = 侧栏 170 + 内容 400，盖在主内容之上、收起的侧栏之下（侧栏 z-index 最高，滑入时从它后面出来）。
   * 关着时在自己宽度之外（`translateX(-100%)`）、不可见、`inert`；打开后 `transform: none`，这样里面 `position: fixed` 的冲突对话框仍相对视口定位。 */
  .settings-screen > .settings-subpanel {
    position: absolute;
    top: 0;
    bottom: 0;
    left: var(--sp-collapsed-width);
    z-index: 2;
    display: flex;
    width: calc(var(--settings-sidebar-width) + var(--settings-content-width));
    background: var(--surface-0);
    box-shadow: 0 0 calc(var(--s1) * 10) rgb(0 0 0 / 0.5);
    transform: translateX(-100%);
    opacity: 0;
    visibility: hidden;
    transition:
      transform var(--sp-panel-slide-ms) var(--ease-out-quint),
      opacity var(--sp-panel-fade-ms) var(--ease-out-quint),
      visibility 0s linear var(--sp-panel-slide-ms);
  }

  .settings-screen.subpanel-open > .settings-subpanel {
    transform: none;
    opacity: 1;
    visibility: visible;
    transition:
      transform var(--sp-panel-slide-ms) var(--ease-out-quint),
      opacity var(--sp-panel-fade-ms) var(--ease-out-quint),
      visibility 0s;
  }

  .settings-screen > .settings-nav {
    z-index: 3;
  }

  .settings-subpanel-nav {
    flex: 0 0 var(--settings-sidebar-width, 170px);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    background: var(--surface-1);
  }

  /* 返回钮：官方 `SettingsSidebar.BackButton`（`SettingsSidebar.cs:78-111`）——侧栏宽的方块，左箭头加小写「back」，悬停变亮；本仓用「返回」。 */
  .settings-subpanel-back {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: calc(var(--s1) * 5.6);
    width: 100%;
    height: var(--settings-sidebar-width, 170px);
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--font-size-body);
    cursor: pointer;
    transition: color var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  /* 图标尺寸，不是字阶：`Icon.svelte` 的字形高 1em，这里给的是官方返回钮 `SpriteIcon` 的 Size 30（`SettingsSidebar.cs:89`）。 */
  .settings-subpanel-back :global(.icon) {
    font-size: calc(var(--s1) * 30);
  }

  .settings-subpanel-back:hover {
    color: var(--text-primary);
  }

  .settings-subpanel-body {
    flex: 0 0 var(--settings-content-width, 400px);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 16);
    min-height: 0;
    padding: calc(var(--s1) * 24) calc(var(--s1) * 24) calc(var(--s1) * 24) calc(var(--s1) * 12);
  }

  .settings-subpanel-header h2 {
    margin: 0;
    font-size: var(--font-size-section);
    opacity: 1;
  }

  .settings-subpanel-header p {
    margin: calc(var(--s1) * 4) 0 0;
    color: var(--text-muted);
    font-size: var(--font-size-caption1);
  }

  /* 「配置」按钮：官方 `SettingsButtonV2`，高 60（`BindingSettings.cs:27`），占满内容宽。 */
  .settings-configure-button {
    width: 100%;
    height: calc(var(--s1) * 60);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  .settings-configure-button:hover {
    background: var(--surface-4);
  }

  /* 设置项下面的一行说明（帧率上限）。 */
  .setting-note {
    margin: calc(var(--s1) * 4) 0 0;
    color: var(--text-muted);
    font-size: var(--font-size-caption1);
  }

  .settings-search {
    width: 100%;
    box-sizing: border-box;
    padding: calc(var(--s1) * 6.4) calc(var(--s1) * 9.6);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-2);
    color: inherit;
    font: inherit;
  }

  .settings-empty {
    margin: 0;
    color: var(--text-muted);
  }

  /* #159 安全区：分区导航让开横屏左侧的刘海，正文的末尾让开底边的手势条（`app.css` 根上的 `--safe-*`，没有这类区域的设备上为 0）。 */
  .settings-screen[data-phone-layout] .settings-nav {
    padding-left: calc(var(--s1) * 8 + var(--safe-left));
  }
  .settings-screen[data-phone-layout] .settings-body {
    padding-bottom: calc(var(--s1) * 24 + var(--safe-bottom));
  }

  /* #192 U2：手机竖屏。不再把桌面的「侧栏 + 内容列」两栏挤进 390 px（#159 的排法：侧栏收到 90 单位、内容约 380 单位），换成竖屏自己的一套：
   *   - 抽屉铺满视口宽（`App.svelte` 的 `.settings-overlay` 在这里用 `:has` 改宽，不改它的挂载结构；它仍在工具栏之下）；
   *   - 顶栏：共用的 `OverlayHeader`（标题 + 屏内的 ×，模板里）；
   *   - 分区导航横排成一条可横向滚动的标签（高 44），当前分区的标签底下一条强调色的线；
   *   - 正文全宽单列，搜索条照旧贴在正文滚动区顶上。
   * 改键子面板铺满整块抽屉（它有自己的返回钮）。横屏手机放得下，照官方。长度按 CSS px 给的只有触屏热区（44）与标签条的边距，其余照旧按 `--s1`。 */
  :global(.settings-overlay:has(> .settings-screen[data-phone-layout='portrait'])) {
    width: 100vw;
    max-width: 100vw;
  }
  .settings-screen[data-phone-layout='portrait'] {
    flex-direction: column;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-nav,
  .settings-screen[data-phone-layout='portrait'].subpanel-open .settings-nav {
    flex: none;
    flex-direction: row;
    gap: 0;
    width: 100%;
    padding: 0 calc(6px + var(--safe-right)) 0 calc(6px + var(--safe-left));
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    border-bottom: 1px solid var(--border-subtle);
  }
  /* 标签条不画滚动条（手指横扫就是它的滚法；条高只有 44，画上滚动条会压住标签）。 */
  .settings-screen[data-phone-layout='portrait'] .settings-nav::-webkit-scrollbar {
    display: none;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-nav-item,
  .settings-screen[data-phone-layout='portrait'].subpanel-open .settings-nav-item {
    flex: none;
    min-height: 44px;
    padding: 0 14px;
    border-radius: 0;
    font-size: var(--font-size-caption1);
    text-align: center;
    white-space: nowrap;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-nav-item:lang(en) .settings-nav-label {
    overflow: visible;
  }
  /* 选中线：桌面是左侧的竖条，竖屏换成标签底下的一条（同色、同样的进场缓动）。 */
  .settings-screen[data-phone-layout='portrait'] .settings-nav-indicator,
  .settings-screen[data-phone-layout='portrait'].subpanel-open .settings-nav-indicator {
    top: auto;
    bottom: 0;
    left: 14px;
    right: 14px;
    width: auto;
    height: 3px;
    border-radius: 0;
    transform: none;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-nav-item.selected .settings-nav-indicator {
    height: 3px;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-body {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    padding: calc(var(--s1) * 16) calc(var(--s1) * 16 + var(--safe-right)) calc(var(--s1) * 24 + var(--safe-bottom)) calc(var(--s1) * 16 + var(--safe-left));
  }
  .settings-screen[data-phone-layout='portrait'] .settings-search-bar {
    top: calc(var(--s1) * -16);
    margin-inline: calc(var(--s1) * -16 - var(--safe-left)) calc(var(--s1) * -16 - var(--safe-right));
    padding: calc(var(--s1) * 6) calc(var(--s1) * 16 + var(--safe-right)) calc(var(--s1) * 6) calc(var(--s1) * 16 + var(--safe-left));
  }
  .settings-screen[data-phone-layout='portrait'] > .settings-subpanel {
    left: 0;
    width: 100%;
  }
  .settings-screen[data-phone-layout='portrait'] .settings-subpanel-nav {
    flex-basis: var(--sp-collapsed-width);
  }
  .settings-screen[data-phone-layout='portrait'] .settings-subpanel-back {
    height: var(--sp-collapsed-width);
  }
  .settings-screen[data-phone-layout='portrait'] .settings-subpanel-body {
    flex: 1 1 auto;
    min-width: 0;
  }

  /* `hidden` 属性要压过上面各规则里的 `display`（搜索过滤靠它把条目整块藏起来，控件状态保留）。 */
  .settings-screen [hidden] {
    display: none !important;
  }

  /* 视觉验证第 2、3 轮的 `max-width: 60rem` 与居中列已经撤掉：抽屉贴左，与通知托盘在几何上不再冲突（票面「要建什么」5）。 */

  /* 页头（123，E-12）：标题 40、副标题 18（Content2 色），官方 `SettingsHeader.cs:44-49`，上下内边距 20（`:40`）。关闭钮取与抽屉里其余按钮同一套样式。 */
  /* 关闭钮绝对定位在页头右上角（position: absolute），不占副标题的行宽：副标题占满页头宽度，换成更长的译文（英文「change the way osu!next behaves」）时不会为了让位给关闭钮而换行。
   * 官方 `SettingsHeader.cs:27-36`：标题与说明同在一个 RelativeSizeAxes.X 的文本流里，说明占满页头宽度。 */
  header {
    position: relative;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: calc(var(--s1) * 16);
  }

  .settings-heading {
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: calc(var(--s1) * 40);
    font-weight: 600;
    line-height: 1.2;
  }

  .settings-subtitle {
    margin: calc(var(--s1) * 2) 0 0;
    color: var(--ov-content2);
    font-size: calc(var(--s1) * 18);
    line-height: 1.3;
  }

  .settings-close {
    position: absolute;
    top: 0;
    right: 0;
    flex: none;
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 12);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-size-caption1);
    line-height: var(--line-height-normal);
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  .settings-close:hover {
    background: var(--surface-4);
  }

  /* 搜索条常驻顶部（123，E-08）：官方把搜索框放在 `SectionsContainer.FixedHeader`（`SettingsPanel.cs:130-148`，上下内边距 6），内容在它下面滚。
   * 用 `position: sticky` 贴在滚动容器顶部；底色不透明，内容从它下面穿过时不透字。左右各让出一圈容器内边距的外延，让底色盖满整个内容列宽。 */
  /* 253 E-N4：页脚（官方 `SettingsFooter.cs:30-58`）：内边距上 20、下 30；图标 20 号、灰色（`Color4.Gray` = 128 灰）、间距 5、整排居中、下方留 10；游戏名 18 号粗体；版本号 16 号。 */
  .settings-footer {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: none;
    padding: calc(var(--s1) * 20) 0 calc(var(--s1) * 30);
    text-align: center;
  }

  .settings-footer-modes {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: calc(var(--s1) * 5);
    padding-bottom: calc(var(--s1) * 10);
  }

  .settings-footer-icon {
    display: block;
    width: calc(var(--s1) * 20);
    height: calc(var(--s1) * 20);
    color: var(--text-muted);
  }

  .settings-footer-name {
    margin: 0;
    font-size: calc(var(--s1) * 18);
    font-weight: 700;
    color: var(--text-primary);
  }

  .settings-footer-version {
    margin: 0;
    padding: calc(var(--s1) * 5);
    font-size: calc(var(--s1) * 16);
    color: var(--text-secondary);
  }

  .settings-search-bar {
    position: sticky;
    /* sticky 的参照是滚动容器的内容盒（不含内边距）：容器上内边距 24，所以负 24 才贴到视口顶。 */
    top: calc(var(--s1) * -24);
    z-index: 3;
    margin-inline: calc(var(--s1) * -12) calc(var(--s1) * -22);
    padding: calc(var(--s1) * 6) calc(var(--s1) * 22) calc(var(--s1) * 6) calc(var(--s1) * 12);
    background: var(--surface-0);
  }

  /* 分区头 24 px、小节头 20 px（官方 `SettingsSection.cs:26` header_size = 24，`SettingsSubsection.cs:49` header_font_size = 20）；
   * 分区之间一条 2 px 的分隔线（`SettingsSection.cs:86-90`，`border_size = 2`）。 */
  section[data-section] {
    position: relative;
    padding-top: calc(var(--s1) * 24);
    border-top: calc(var(--s1) * 2) solid var(--surface-3);
  }

  /* 非当前分区变暗（123，E-09）：官方 `SettingsSection.cs:30`、`:123-128`、`:167-177`：盖一层面板底色（官方是 Background5，比面板底 Background4 更暗；本站抽屉底是 `--surface-0`，取它自己，才是「变暗」而不是「变亮」）、不透明度 0.8，悬停时 0.5，当前分区 0，淡入淡出 300 ms OutQuint。
   * 偏离：官方还让非当前分区「只有第一下点击滚到它、不接输入」（`:162-165`）；这里不拦输入——键盘与读屏要能直接够到任何分区的控件，所以焦点在分区里时也不变暗。
   * 这一层不接指针，不影响点击。 */
  section[data-section]::after {
    content: '';
    position: absolute;
    inset: calc(var(--s1) * 2) 0 0;
    z-index: 2;
    background: var(--surface-0);
    opacity: 0.8;
    pointer-events: none;
    transition: opacity 300ms var(--ease-out-quint);
  }

  section[data-section]:hover::after {
    opacity: 0.5;
  }

  section[data-section][data-current='true']::after,
  section[data-section]:focus-within::after {
    opacity: 0;
  }

  h2 {
    margin: 0 0 calc(var(--s1) * 12);
    font-size: var(--font-size-section);
    font-weight: 600;
  }

  .settings-subsection {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 4);
  }

  /* 33 段 A（视觉第 2–4 轮）：语言小节里的复选标签在日文、韩文下会折成两行，CJK 逐字可断，默认会把末行留成一两个字（「て表示」「표시」）。
   * 试过：`text-wrap: pretty` 没有效果（它只避免单词孤行，CJK 没有词界）；单用 `balance` 两行等长了，但从词中间断（「メタ／データ」「메타데／이터」）。
   * 定案：`balance` 管等长；韩文有空格词界，`:lang(ko)` 用 `keep-all` 只在空格处断；日文没有词界，按文节断的 `auto-phrase` 现在是全局规则
   * （`app.css` 的 `:root:lang(ja)`，50f；不支持的浏览器忽略它，退回 `balance`）。`<html lang>` 跟界面语言（`main.ts` 的 `bindDocumentLanguage`）。 */
  .settings-subsection-language .toggle-row {
    text-wrap: balance;
  }
  .settings-subsection-language .toggle-row:lang(ko) {
    word-break: keep-all;
  }

  h3 {
    margin: calc(var(--s1) * 12) 0 calc(var(--s1) * 4);
    font-size: var(--font-size-subsection);
    font-weight: 500;
    color: var(--text-secondary);
  }

  /* 设置项控件（123，E-10）：官方设置页的控件是 Form 系（`FormCheckBox.cs`、`FormSliderBar.cs`、`FormDropdown.cs`，`FormControlBackground.cs`）：
   * 一张卡片（圆角 5、边框 2.5、常态底 Background4 压暗 0.1、悬停换渐变并亮出 Light4 边框，颜色与边框都是 250 ms OutQuint，`FormControlBackground.cs:93-133`），
   * 标题（Content2 色）在卡片里，控件在卡片里。三类控件共用这张卡片：复选（右边是开关）、滑条（左半标题与数值、右半滑条）、下拉（标题在上、值在下，卡片由下拉自己画）。
   * 旧版的 50×15 胶囊开关、5 高的细轨道加胶囊 nub、按内容定宽且标签在框外的下拉，是另一套样式（OsuCheckbox / RoundedSliderBar），已经不在官方设置页里用。
   * 颜色用抽屉主题的 `--ov-*`（`app.css`，与下拉的 `--dropdown-form-*` 同源）。 */
  .toggle-row,
  .slider-row:not(.offset-row),
  .offset-control {
    position: relative;
    isolation: isolate;
    box-sizing: border-box;
    /* 设置分组行：1px 细边、4px 圆角的石墨条，取代官方 Form 卡片的 2.5 粗边 + 5 圆角（冗余的框收轻）。 */
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-xs);
    background: var(--dropdown-form-bg);
    transition: border-color 250ms var(--ease-out-quint);
  }

  .toggle-row::before,
  .slider-row:not(.offset-row)::before,
  .offset-control::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: var(--dropdown-form-bg-hover);
    opacity: 0;
    transition: opacity 250ms var(--ease-out-quint);
  }

  .toggle-row:hover,
  .slider-row:not(.offset-row):hover,
  .offset-control:hover {
    border-color: var(--border-default);
  }

  .toggle-row:hover::before,
  .slider-row:not(.offset-row):hover::before,
  .offset-control:hover::before {
    opacity: 1;
  }

  /* 复选：卡片内边距 9，标题在左（Content2 色、Caption1）、开关在右（`FormCheckBox.cs:63-93`）。
   * 开关 56×16（`SwitchButton.cs:21`、`:28`）：边 3.2，圆头；关着时宽度 0.75、开着 1.0（`:107-110`，`OutExpo 120` / `OutElasticQuarter 200`），边框关着 Light4、悬停 Highlight1、开着 Highlight1 压暗 0.1，
   * 开着时整块填边框色（`:92-99`），颜色 250 ms OutQuint（`:101-103`）。原生 `<input type="checkbox">` 留在底下（键盘、读屏、`checked` 与 `change` 都是它的），视觉就是它本身。 */
  .toggle-row {
    display: flex;
    flex-direction: row-reverse;
    justify-content: space-between;
    align-items: center;
    gap: calc(var(--s1) * 8);
    padding: calc(var(--s1) * 9);
    color: var(--dropdown-form-caption);
    font-size: var(--font-size-caption1);
    cursor: pointer;
  }

  .toggle-row input[type='checkbox'] {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    flex-shrink: 0;
    width: calc(var(--s1) * 42);
    height: calc(var(--s1) * 16);
    margin: 0 calc(var(--s1) * 7);
    border: calc(var(--s1) * 3.2) solid var(--ov-light4);
    border-radius: var(--radius-pill);
    background: transparent;
    cursor: pointer;
    transition:
      width 120ms cubic-bezier(0.16, 1, 0.3, 1),
      margin 120ms cubic-bezier(0.16, 1, 0.3, 1),
      background-color 250ms var(--ease-out-quint),
      border-color 250ms var(--ease-out-quint);
  }

  .toggle-row input[type='checkbox']:checked {
    width: calc(var(--s1) * 56);
    margin-inline: 0;
    border-color: color-mix(in srgb, var(--ov-highlight1), black 10%);
    background: color-mix(in srgb, var(--ov-highlight1), black 10%);
    /* OutElasticQuarter：略过冲再回落。 */
    transition:
      width 200ms cubic-bezier(0.3, 1.5, 0.5, 1),
      margin 200ms cubic-bezier(0.3, 1.5, 0.5, 1),
      background-color 250ms var(--ease-out-quint),
      border-color 250ms var(--ease-out-quint);
  }

  .toggle-row input[type='checkbox']:hover {
    border-color: var(--ov-highlight1);
  }

  .toggle-row input[type='checkbox']:checked:hover {
    background: var(--ov-highlight1);
  }

  .toggle-row input[type='checkbox']:focus-visible {
    outline: 2px solid var(--ov-highlight1);
    outline-offset: 2px;
  }

  /* 禁用态：文字与开关一起降到 0.3（`OsuCheckbox.cs:81`），不再响应悬停与指针。 */
  .toggle-row-disabled {
    opacity: 0.3;
    cursor: default;
  }

  .toggle-row-disabled input[type='checkbox'] {
    cursor: default;
  }

  .toggle-row-disabled:hover {
    border-color: var(--border-subtle);
  }

  .toggle-row-disabled:hover::before {
    opacity: 0;
  }

  /* 滑条行（`FormSliderBar.cs:206-281`）：卡片内边距上下 5、左 9、右 5；左半是标题（Caption1、Content2）加数值（Content1），右半是 40 高的滑条（半宽）。
   * 单位 s1 与抽屉其余部分一致。 */
  .slider-row:not(.offset-row),
  .offset-control {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    column-gap: calc(var(--s1) * 10);
    align-items: start;
    padding: calc(var(--s1) * 5) calc(var(--s1) * 5) calc(var(--s1) * 5) calc(var(--s1) * 9);
  }

  /* 滑条的几何令牌在这里按表单滑条重写（官方 `InnerSlider`：整条高 40、nub 宽 10 满高，`FormSliderBar.cs:445-462`、`:642-663`）；
   * 轨道分界仍由 `sliderTrack.ts` 的 `sliderTrackFill` 算成 inline 的 `background-image`（回放面板等也用它），它读 `--accent` / `--surface-4`，这里把这两个
   * 令牌在本行内改指表单滑条的左段色（Light4）与右段色（Background5，`FormSliderBar.cs:586`、`:589`）。 */
  .slider-row,
  .offset-control {
    /* 细轨道 + 斜切指示块：轨道 4 高、圆角 2；指示块 8 宽 18 高、斜切 11.31 度（`--shear-skew`）。输入框自己 26 高，是点击与拖动的热区。
     * 官方 `InnerSlider` 是整条 40 高的圆角块（`FormSliderBar.cs:445-462`、`:642-663`），本站按全站视觉语言换成细轨道，交互（键盘、`input` 事件、分界算法）不变。 */
    --settings-nub-height: calc(var(--s1) * 26);
    --settings-nub-width: calc(var(--s1) * 8);
    --settings-thumb-height: calc(var(--s1) * 18);
    --settings-track-height: calc(var(--s1) * 4);
    --accent: var(--ov-highlight1);
    --surface-4: var(--surface-5);
  }

  .slider-row {
    color: var(--ov-content1);
  }

  /* 标题与数值叠在左半的两行里：标题 Caption1、Content2，数值 Content1（`FormSliderBar.cs:221-228`、`:249-257`，左半内边距 右 10、上下 4，间距 4）。 */
  .slider-label {
    grid-column: 1;
    grid-row: 1;
    padding: calc(var(--s1) * 4) calc(var(--s1) * 10) 0 0;
    color: var(--dropdown-form-caption);
    font-size: var(--font-size-caption1);
    line-height: 1.3;
  }

  /* 滑块（官方 `InnerSlider`）：整条圆角 5、左段 Light4、右段 Background5；原生 `<input type="range">` 留在底下（键盘与 `input` 事件都是它的）。
   * nub 宽 10、满高、圆头，Highlight1（常态压暗 0.1，悬停 / 聚焦 / 拖动换 Highlight1），颜色 250 ms OutQuint（`:577-586`）。
   * WebKit/Blink（`::-webkit-slider-*`）与 Firefox（`::-moz-range-*`）各写一套，视觉值相同。Firefox 那套只读代码，本机只装了 Chromium，未在 Firefox 实跑。 */
  .slider-row input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    grid-column: 2;
    grid-row: 1 / span 2;
    align-self: center;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: var(--settings-nub-height);
    margin: 0;
    border-radius: calc(var(--s1) * 2);
    /* 轨道只有 4 高，输入框自己的底色（UA 的深灰 #3b3b3b）不能再被整条 40 高的渐变盖住：显式透明。 */
    background-color: transparent;
    background-repeat: no-repeat;
    background-position: center;
    background-size: 100% var(--settings-track-height);
    cursor: pointer;
  }

  .slider-row input[type='range']::-webkit-slider-runnable-track {
    height: var(--settings-track-height);
    background: transparent;
  }

  .slider-row input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: var(--settings-thumb-height);
    margin-top: calc((var(--settings-track-height) - var(--settings-thumb-height)) / 2);
    border: 0;
    border-radius: 1px;
    transform: var(--shear-skew);
    background: var(--text-primary);
    transition: background-color 250ms var(--ease-out-quint);
  }

  .slider-row input[type='range']:hover::-webkit-slider-thumb,
  .slider-row input[type='range']:focus-visible::-webkit-slider-thumb,
  .slider-row input[type='range']:active::-webkit-slider-thumb {
    background: var(--ov-light4);
  }

  .slider-row input[type='range']::-moz-range-track {
    height: var(--settings-track-height);
    background: transparent;
  }

  .slider-row input[type='range']::-moz-range-progress {
    height: var(--settings-track-height);
    background: transparent;
  }

  .slider-row input[type='range']::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--settings-nub-width);
    height: var(--settings-thumb-height);
    border: 0;
    border-radius: 1px;
    transform: var(--shear-skew);
    background: var(--text-primary);
    transition: background-color 250ms var(--ease-out-quint);
  }

  .slider-row input[type='range']:hover::-moz-range-thumb,
  .slider-row input[type='range']:focus-visible::-moz-range-thumb,
  .slider-row input[type='range']:active::-moz-range-thumb {
    background: var(--ov-light4);
  }

  .slider-row input[type='range']:focus-visible {
    outline: 2px solid var(--ov-highlight1);
    outline-offset: 2px;
  }

  /* 数值改用定宽原语 `FixedWidthText`（D273 当时的 Poppins 没有 `tnum`；现在的 Manrope 有，全站已开 `tabular-nums`，定宽原语仍保留：它按参考字符量格宽，HUD、结算、设置共用同一口径）。
   * 只选直接子元素：`FixedWidthText` 自己的内层 span 不能被这条规则拉上 min-width。数值在标题下一行（左半第二行）。 */
  .slider-row > span:not(.slider-label) {
    grid-column: 1;
    grid-row: 2;
    min-width: 0;
    padding: calc(var(--s1) * 4) calc(var(--s1) * 10) calc(var(--s1) * 4) 0;
    text-align: left;
    color: var(--ov-content1);
  }

  /* 09b 偏移调整：滑条行（沿用上面 `.slider-row` 的全部滑条样式，所以那一行的 `<label>` 保留 `slider-row` 类、自己 `display: contents`，
   * 三个子元素直接成为下面这张网格的项）。123：整块是一张滑条卡片（左半标题与数值、右半滑条），历史刻度带在滑条同一列的下面，提示与按钮占满整行。
   * 刻度与滑条共用同一个列轨，宽度不会各算各的。 */
  .offset-control > .offset-row {
    display: contents;
  }

  .offset-ticks {
    grid-column: 2;
    grid-row: 3;
    position: relative;
    height: calc(var(--s1) * 10);
    transition:
      height 200ms var(--ease-out-quint),
      opacity 200ms var(--ease-out-quint);
  }

  .offset-ticks[data-collapsed='true'] {
    height: 0;
    opacity: 0;
  }

  .offset-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: calc(var(--s1) * 2);
    border-radius: calc(var(--s1) * 1);
    background: var(--ov-highlight1);
    transform: translateX(-50%);
  }

  .offset-hint {
    grid-column: 1 / -1;
    margin: calc(var(--s1) * 4) 0 0;
    color: var(--text-muted);
    font-size: var(--font-size-caption1);
  }

  .offset-actions {
    grid-column: 1 / -1;
    display: flex;
    gap: calc(var(--s1) * 8);
    margin-top: calc(var(--s1) * 8);
  }

  /* 官方 `RoundedButton`（高 40）。形状与上面「配置」按钮同款，禁用态降到 0.3（`OsuCheckbox.cs:81` 的禁用透明度）。 */
  .offset-button {
    flex: 1;
    height: calc(var(--s1) * 40);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  .offset-button:hover:not(:disabled) {
    background: var(--surface-4);
  }

  .offset-button:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* #159：触屏设备上的全屏按钮（整行宽，高度与外观同偏移调整、快捷操作的按钮，随设置抽屉的外层单位缩放）。只在触屏设备上渲染。 */
  .fullscreen-row {
    margin-top: calc(var(--s1) * 5);
  }

  .fullscreen-button {
    width: 100%;
    height: calc(var(--s1) * 40);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
  }

  .fullscreen-button:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* 41：快捷操作的三个按钮（官方 `SettingsButtonV2` = `RoundedButton`，整行宽、高 40，`SettingsButtonV2.cs:17-18`）。按钮之间的间距官方没有单独设（`SettingsSubsection` 的纵向流 spacing 5）；
   * 另两个的底色是官方的 `YellowDark` `eeaa00`、`YellowDarker` `cc6600`（`QuickActionSettings.cs:50`、`:57`；`OsuColour.cs:332-333`）。 */
  .quick-action-button {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    height: calc(var(--s1) * 40);
    margin-top: calc(var(--s1) * 5);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-3);
    color: var(--text-primary);
    font: inherit;
    text-decoration: none;
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint);
  }

  .quick-action-button:hover {
    background: var(--surface-4);
  }

  /* 底色照官方，字色不照：官方 `RoundedButton` 的白字压在 `eeaa00` 上只有 2.1:1、压在 `cc6600` 上 3.9:1（都不到 WCAG AA 的 4.5:1，视觉三轮第 1 轮截图看出来的）；
   * 改用近黑的令牌 `--quick-action-on-yellow`（9.3:1 与 4.9:1）；两个悬停底色也是令牌（app.css）。 */
  .quick-action-yellow-dark {
    border-color: transparent;
    background: #eeaa00;
    color: var(--quick-action-on-yellow);
  }

  .quick-action-yellow-dark:hover {
    background: var(--quick-action-yellow-dark-hover);
  }

  .quick-action-yellow-darker {
    border-color: transparent;
    background: #cc6600;
    color: var(--quick-action-on-yellow);
  }

  .quick-action-yellow-darker:hover {
    background: var(--quick-action-yellow-darker-hover);
  }

  /* 滚动速度的值是「1435ms（速度 8.0）」这样的整句：只有数字进定宽格（格宽 = `0` 的前进宽），单位与汉字按自然宽，不然会叠在一起。
   * 123：数值挪到左半的第二行之后，这一句放不下就在单位处折行（定宽格保证数字不抖，滑块在右半、宽度不受数值影响）。 */
  .slider-row > span.slider-value-wide {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* 下拉框（46i）：设置页的下拉是官方 `FormDropdown`（`FormDropdown.cs:23`），由共用下拉 `src/shell/Dropdown.svelte` 的 form 形态画（头部、展开的菜单、键盘、读屏都在那里）。
   * 这里只留包装盒：行内放得下就按内容宽，放不下不收缩（`flex-shrink: 0`）。`KeybindsPanel.svelte` 的三个下拉也在本屏里，走同一个包装盒，所以用 `:global`。
   * 123（E-10）：设置项里的下拉（`.select-row`）占整行宽（`FormDropdown.cs:52` `RelativeSizeAxes = Axes.X`），标题在卡片里的上一行（`:165-197`，内边距 9、两行间距 4）：
   * 标题是个独立的元素（读屏与 `labelledby` 用它），这里把它摆到下拉卡片左上角；值的格子顶上相应垫出标题那一行的高度（触发器自己的内边距不动）。 */
  .settings-screen :global(.select-field) {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }

  .select-row {
    position: relative;
  }

  .select-row > span:first-child {
    position: absolute;
    top: calc(var(--s1) * 9);
    left: calc(var(--s1) * 9);
    right: calc(var(--s1) * 34);
    z-index: 1;
    overflow: hidden;
    color: var(--dropdown-form-caption);
    font-size: var(--font-size-caption1);
    line-height: calc(var(--s1) * 18);
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  .select-row :global(.select-field) {
    display: flex;
    width: 100%;
  }

  .select-row :global(.select-field .dd) {
    flex: 1 1 auto;
    min-width: 0;
  }

  /* 触发器自己的内边距保持官方的 9（`FormDropdown.cs:167`，46i 逐边核对），给标题那一行留的 18 + 4 垫在值的格子上。 */
  .select-row :global(.dd--form .dd-value-cell) {
    padding-top: calc(var(--s1) * (18 + 4));
  }

  /* 皮肤导入（123，E-17）：标题一行，下面是「选择文件」按钮加状态行；原生文件框留在底下收文件、视觉上不出现。
   * 视觉循环第 1 轮（1920×1080）的结论保留：标题文字不断行，控件放不下时换到下一行。 */
  .skin-import-row {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 8);
  }

  .skin-import-label {
    color: var(--dropdown-form-caption);
    font-size: var(--font-size-caption1);
  }

  .skin-import-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(var(--s1) * 12);
  }

  .skin-import-status {
    min-width: 0;
    overflow: hidden;
    color: var(--text-muted);
    font-size: var(--font-size-caption1);
    line-height: var(--line-height-normal);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skin-import-input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    opacity: 0;
    pointer-events: none;
  }

  /* 39l：「当前皮肤」下拉里皮肤名可以很长（官方名字规则会在名字后面加 ` [文件名]`），超出省略，不随选中的名字忽宽忽窄，也不把抽屉撑宽（视觉循环第 1 轮）。
   * 123：下拉现在占整行宽，不再需要 16rem 的上限；`min-width: 0` 保证长名字在窄抽屉里省略而不是撑开。 */
  .settings-screen :global(.skin-select-field) {
    min-width: 0;
  }

  /* 导入一行与上面「改名 / 删除 / 改名输入」之间留出间距（视觉循环第 1 轮：原先紧贴在按钮下沿）。 */
  .skin-import-wrap {
    margin-top: calc(var(--s1) * 12);
  }

  /* 官方一行三个等宽按钮（改名、导出、删除，`SkinSection.cs:69-82`）；导出不做，剩下两个同样等宽排一行。 */
  .skin-actions {
    display: flex;
    gap: calc(var(--s1) * 8);
    margin-top: calc(var(--s1) * 8);
  }

  .skin-actions > button {
    flex: 1;
  }

  /* 改名、保存：形状与上面的「选择文件」按钮同款（有边框）。禁用态（内置皮肤、空名字）降到 0.3（官方禁用控件的透明度，如 `OsuCheckbox.cs:81`），不响应悬停与指针。 */
  .skin-action-button {
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 12);
    border-radius: var(--radius-sm, 0.25rem);
    border: 1px solid var(--border-default);
    background: var(--surface-3);
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
    font-size: var(--font-size-caption1);
    line-height: var(--line-height-normal);
    cursor: pointer;
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint, ease);
  }

  .skin-action-button:hover:not(:disabled) {
    background: var(--surface-4);
  }

  /* 42 第二段（第 3 条修改）：入口改成危险样式的「删除」按钮（官方 `DeleteSkinButton : DangerousSettingsButtonV2`，文字 `ButtonsDelete`，`SkinSection.cs:206-219`）。
   * 删皮肤不可逆，不再与键位分区的「恢复默认」共用无边框小字样式（39c-manage 修复轮 1 那时两者语义相同）。形状与「改名」按钮同款（有边框），
   * 颜色取 `--danger`（与 `SongSelect.svelte` 的 `.ss-options-danger` 同一个令牌）。hover 时垫一层淡底色。 */
  .skin-delete-button {
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 12);
    border-radius: var(--radius-sm, 0.25rem);
    border: 1px solid var(--danger);
    background: transparent;
    color: var(--danger);
    font-family: var(--font-family-base, sans-serif);
    font-size: var(--font-size-caption1);
    line-height: var(--line-height-normal);
    cursor: pointer;
  }

  .skin-delete-button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
  }

  .skin-action-button:disabled,
  .skin-delete-button:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* 300 维护分区：按钮竖排、铺满设置列（官方 `SettingsButtonV2` 设 `RelativeSizeAxes = Axes.X`，`SettingsButtonV2.cs:18`；危险钮继承它）；
   * 普通钮与危险钮的配色同皮肤分区的「改名」与「删除」钮（`.skin-action-button` / `.skin-delete-button`）。 */
  .maintenance-actions {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 8);
  }

  .maintenance-button,
  .maintenance-button-danger {
    padding: calc(var(--s1) * 6) calc(var(--s1) * 12);
    text-align: center;
    border-radius: var(--radius-sm, 0.25rem);
    font-family: var(--font-family-base, sans-serif);
    font-size: var(--font-size-caption1);
    line-height: var(--line-height-normal);
    cursor: pointer;
  }

  .maintenance-button {
    border: 1px solid var(--border-default);
    background: var(--surface-3);
    color: var(--text-primary);
    transition: background var(--duration-fast, 300ms) var(--ease-out-quint, ease);
  }

  .maintenance-button:hover:not(:disabled) {
    background: var(--surface-4);
  }

  /* 动作进行中（`maintenanceBusy`）：维护分区的按钮置灰、不可点，配色同皮肤分区的禁用态（`.skin-action-button:disabled`）。 */
  .maintenance-button:disabled,
  .maintenance-button-danger:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .maintenance-button-danger {
    border: 1px solid var(--danger);
    background: transparent;
    color: var(--danger);
  }

  .maintenance-button-danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
  }

  /* 改名一行：输入框占满，保存钮在右（官方 `RenameSkinPopover` 是输入框在上、保存钮在下的浮层，`SkinSection.cs:276-300`）。 */
  .skin-rename-row {
    display: flex;
    gap: calc(var(--s1) * 8);
    margin-top: calc(var(--s1) * 8);
  }

  .skin-rename-input {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 12);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-size-caption1);
  }

  .skin-rename-input:focus-visible {
    border-color: var(--accent);
    outline: none;
  }

  /* `beat-live`/`idle`/`kiai` 由 `attachBeatSync` 用 `classList.toggle` 命令式写入，模板里永远
   * 不会字面出现这几个类名——`:global()` 告诉编译器这是故意的动态选择器（同 `Toolbar.svelte`
   * 的注释）。
   *
   * **核实方证伪 #3 修复**：不再用独立的 `animation: ... var(--beat-length) infinite`（那是一条
   * 与 `--beat-phase` 脱钩的墙钟动画），改成直接读 `--beat-pulse`（`beatSync.ts` 的
   * `beatPulse()`，每帧由 JS 算出真实相位强度）。减少动效偏好不改变这里的动效（见 `.out-of-scope/reduced-motion.md`），两种偏好下都是逐帧的 calc()。 */
  .settings-screen:global(.idle) > .settings-beat-glow {
    opacity: calc(0.06 + 0.06 * var(--beat-pulse, 0));
  }
  .settings-screen:global(.beat-live) > .settings-beat-glow {
    opacity: calc(0.12 + 0.18 * var(--beat-pulse, 0));
  }
  .settings-screen:global(.kiai) > .settings-beat-glow {
    /* `color-mix()` 是给 `var(--warning)` 叠半透明用的标准写法——`--warning` 本身是一个不透明的
     * `hsl()` 值，没有单独的色相分量可以拆出来重新拼一个带 alpha 的版本。 */
    background-image: radial-gradient(ellipse at top, color-mix(in srgb, var(--warning) 50%, transparent), transparent 60%);
  }

  /* #159 触屏点按目标（`data-touch`）：关闭钮的点击热区（`::after`）、分区导航项与搜索框的高不小于 44 px；版式只在后两者上变高。 */
  .settings-screen[data-touch] .settings-close::after {
    content: '';
    position: absolute;
    top: min(0px, calc((100% - 44px) / 2));
    bottom: min(0px, calc((100% - 44px) / 2));
    left: min(0px, calc((100% - 44px) / 2));
    right: min(0px, calc((100% - 44px) / 2));
  }
  .settings-screen[data-touch] .settings-nav-item {
    min-height: max(calc(var(--s1) * 46), 44px);
  }
  .settings-screen[data-touch] [data-testid='settings-search'] {
    min-height: 44px;
  }
</style>
