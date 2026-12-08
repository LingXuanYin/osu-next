<script lang="ts">
  // 38 号票：全局工具栏——draft `12-shell-navigation.md` §2.1/§2.3：跨屏共享、位置固定不变，挂在比「当前屏幕」更外层的节点上。
  // 无稿，照官方结构（`osu.Game/Overlays/Toolbar/`，`pinned-b11b274d`），具体像素与配色不抄，令牌取自 `design/_tokens.css`。
  //
  // **118（A-03 / A-15 / A-17）照官方改的几处**：
  //   · 显隐是动画，不是挂卸（A-03）：PopIn = `MoveToY(0, 500, OutQuint)` + `FadeIn(125, OutQuint)`，PopOut = `MoveToY(-H, 500, OutQuint)` + `FadeOut(500, InQuint)`（`Toolbar.cs:287-299`）。
  //     169：常驻挂载，收起 = 隐藏态（`visibility: hidden` + `inert`），不再从 DOM 撤掉（见下面「显隐」）；收起期间不接收输入。何时显隐由 `App.svelte` 决定（`toolbarVisibility.ts`）。
  //   · 分组与顺序（A-15）：左「设置、主菜单」（`Toolbar.cs:100-113`），中「模式选择器」（`:116-141`，301），右「谱面列表、音乐、用户、时钟、通知」（`:156-180`；谱面列表是 #31 加的，官方顺序里它在聊天与音乐之前，`:165-179`；新闻 / 排行等在线按钮本仓没有）。
  //     用户按钮（#50，官方 `ToolbarUserButton`，`:177`）只在本站有登录中转时出现（`src/online/appAccount.ts` 探测），见下面「用户按钮」。
  //   · 每个按钮（`ToolbarButton.cs`）：悬停层 `FadeIn(300, OutQuint)` / `FadeOut(200, Out)`（`:181-193`）；点击闪光 `FadeIn(50).Then().FadeOutFromOne(800, OutQuint)`（`:174-179`）；
  //     按下没有形变（`:172` `OnMouseDown => false`）；悬停说明挂在按钮下方 (5, 5) 处，主标题 22 粗体 + 说明 + 热键框（`:124-170`），
  //     悬停 200 ms OutQuint 淡入、离开 100 ms Out 淡出、点击 100 ms 淡出；右侧组的音乐与通知按钮说明右对齐（`TooltipAnchor => TopRight`）。
  //     指针在工具栏里时，工具栏下方 80 高的暗色渐变 2500 ms OutQuint 淡入、离开 200 ms OutQuint 淡出，让说明文字压得住背景（`Toolbar.cs:206-272`）。
  //     浮层开关按钮（设置、音乐）的「浮层开着」底色 200 ms OutQuint 淡入淡出（`ToolbarOverlayToggleButton.cs:63-75`）。
  //   · 音乐按钮上是一根音量条，不随节拍闪（A-17）：宽 3、高同图标 20，底 25% 白，填充高 = 主音量，变化时 `ResizeHeightTo(v, 200, OutQuint)`；
  //     滚轮调音量时临时加宽到 6，1 s 后收回（各 500 ms OutQuint，`ToolbarMusicButton.cs:39-65`、`:81`、`:112-135`）。此前这里的节拍脉动依据的是已不存在的「界面不允许彻底静止」，官方没有，删掉。
  //   · 点唱机浮层不再挂在按钮下面，是屏幕右上的独立浮层（A-07，见 `JukeboxPopover.svelte`）；工具栏收起时它照样能开（官方工具栏隐藏时仍收键，`Toolbar.cs:44-45`）。
  //
  // **全局模式选择器（301，官方 `ToolbarRulesetSelector`，`Toolbar.cs:116-141`）在左侧设置 / 主菜单之后**：四个模式图标钮，底下一根线滑到当前模式下面；
  // 全局模式本身是设置单例里的 `globalRuleset`（`src/modes/globalRuleset.ts`），与官方 `OsuGame.cs:420-436` 的 `Ruleset` 一样持久化。38 号票当时的「不做」已被所有者 2026-11-22 裁定推翻。
  //
  // 尺寸单位（46c）：官方工具栏在外层 `ScalingContainer(Everything)` 里（`OsuGame.cs:1183-1191`），整条按外层单位 s1 缩放：高 40·s1，按钮、字号、间距一起缩放。
  // 73a：设置、主菜单、谱面列表、音乐、通知都是图标钮（官方 `ToolbarButton.cs:117` 图标 20、内容区宽 40，设置与主菜单 ×1.4），数据在 `toolbarButtons.ts`；
  // 官方图标是 `OsuIcon.*`（osu-resources 的字体，不可抄），这里用 Font Awesome 5.15.4 的同义字形（`icons.ts`）。

  import { onMount, tick, untrack } from 'svelte'
  import { subscribeLive, unreadCount, isPanelOpen, subscribePanelOpen } from './notifications.ts'
  import { jukebox } from './jukebox.ts'
  import { applyMusicButtonWheel, volumeController } from './volumeShell.ts'
  import { hoverClickSounds, hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import JukeboxPopover from './JukeboxPopover.svelte'
  import BeatmapListingOverlay from './BeatmapListingOverlay.svelte'
  import Icon from './Icon.svelte'
  import { TOOLBAR_BUTTONS, toolbarButtonWidth } from './toolbarButtons.ts'
  import ToolbarClock from './ToolbarClock.svelte'
  import { animateProp, setProp, tweenTo } from './overlayMotion.ts'
  import { inQuint, linearEase, outElasticQuarter, outQuad, outQuint } from '../design/officialEasing.ts'
  import { audioManager } from '../audio/AudioManager.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import type { RulesetId } from '../beatmap/types.ts'
  import { globalRuleset, RULESET_IDS } from '../modes/globalRuleset.ts'
  import RulesetIcon from '../screens/RulesetIcon.svelte'
  import { RULESET_DESCRIPTION, rulesetHotkey, rulesetLineLeftPx } from './rulesetSelector.ts'
  import { screenUnits } from '../design/screenUnits.ts'
  import { RULESET_SWITCH_DUCK_MS, subscribeRulesetSwitchSound } from './rulesetSwitchSound.ts'
  import { getSetting, subscribeSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { resolveGlobalBindings, type GlobalShortcutOverrides } from '../settings/keybinds.ts'
  import { formatSlot } from '../settings/keybindEditorLogic.ts'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'
  import { ListingStrings } from '../i18n/strings/listing.ts'
  import { AccountStrings } from '../i18n/strings/account.ts'
  import LoginOverlay from './LoginOverlay.svelte'
  import { onLoginOverlayRequest } from './loginOverlayRequest.ts'
  import OsuAvatar from './OsuAvatar.svelte'
  import { osuAccount, startOsuAccount } from '../online/appAccount.ts'
  import { phoneLayout, touchTargets } from './phoneLayout.ts'
  import { mountToolbarItem, toolbarItems } from '../channel/hooks.ts'
  // #160: the arcade group after the official modes (design section 8), and the collapsed mode menu on phone portrait.
  import PlayModeIcon from '../arcade/shell/PlayModeIcon.svelte'
  import { globalArcadeMode, playMode, selectArcadeMode, selectOfficialRuleset, selectPlayMode } from '../arcade/shell/playModeStore.ts'
  import { playModeLabel } from '../arcade/shell/playModeLabel.ts'
  import { availableArcadeModes } from '../arcade/registry.ts'
  import { isArcadeMode, type PlayModeId } from '../modes/playMode.ts'
  import type { ArcadeModeId } from '../arcade/core/types.ts'
  import { ArcadeStrings } from '../i18n/strings/arcade.ts'
  // #192: phone shell. The mode picker is a bottom sheet (other screens open it through `openModeMenu()`); one-tap browser fullscreen.
  import BottomSheet from './mobile/BottomSheet.svelte'
  import { fullscreenButtonMode, isFullscreen, subscribeFullscreenChange, toggleFullscreen, type FullscreenButtonMode } from '../platform/screenControls.ts'
  import { pushInfo } from './notifications.ts'

  interface Props {
    /** 工具栏收起（滑出视口顶边）。由 `App.svelte` 按官方显隐规则算（`toolbarVisibility.ts` 加游玩、intro 等）。 */
    hidden?: boolean
    /** 官方 `OverlayActivation.Disabled` 的等价（游玩判定中、intro、重开前、向导开着）：工具栏热键不处理，开着的点唱机浮层关掉。
     *  与 `hidden` 分开：主菜单 Initial 态、Ctrl+T 只是看不见工具栏，热键照常（`Toolbar.cs:44-45`）。 */
    blocked?: boolean
    onHome: () => void
    onSettings: () => void
    /** 2c 裁定 1：通知按钮的点击交给调用方（参数是按钮本身，调用方把焦点留在它上面）。 */
    onNotifications: (anchor: HTMLElement) => void
    /** 05b 修复轮 4：点唱机浮层开关时报给调用方（`App.svelte` 把它折进主菜单的 `overlayOpen` 与屏幕压暗）。 */
    onJukeboxOpenChange?: (open: boolean) => void
    /** #31：谱面列表浮层开关时报给调用方（`App.svelte` 把它折进屏幕压暗、主菜单的 `overlayOpen` 与浮层门）。 */
    onListingOpenChange?: (open: boolean) => void
    /** #50：登录浮层开关时报给调用方（同 `onJukeboxOpenChange`：屏幕压暗、主菜单的 `overlayOpen` 与浮层门）。 */
    onLoginOpenChange?: (open: boolean) => void
    /** 32c 第一阶段：设置抽屉是否开着（「设置」按钮的 `aria-expanded` 与「浮层开着」底色）。 */
    settingsOpen?: boolean
    /** 301：模式选择器禁用（官方 `Ruleset.Disabled`，由屏幕的 `DisallowExternalBeatmapRulesetChanges` 驱动）。`App.svelte` 按屏幕算（`rulesetDisabledFor`）：游玩与结算页。
     *  禁用时整块变灰、按钮不可点、Ctrl+数字不处理。 */
    rulesetDisabled?: boolean
  }
  let {
    hidden = false,
    blocked = false,
    onHome,
    onSettings,
    onNotifications,
    onJukeboxOpenChange,
    onListingOpenChange,
    onLoginOpenChange,
    settingsOpen = false,
    rulesetDisabled = false,
  }: Props = $props()

  // #76：角标是没读的数、`aria-expanded` 是面板开没开（官方 `ToolbarNotificationButton` 绑 `NotificationOverlay`：`UnreadCount`、`StateContainer`，`:42-44`）。
  let pending = $state(unreadCount())
  let panelOpen = $state(isPanelOpen())
  let jukeboxOpen = $state(false)
  let listingOpen = $state(false)
  let loginOpen = $state(false)
  let jukeboxButtonEl: HTMLButtonElement | null = $state(null)
  let popoverEl: HTMLDivElement | null = $state(null)
  let userButtonEl: HTMLButtonElement | null = $state(null)
  let loginEl: HTMLDivElement | null = $state(null)
  let overrides = $state<GlobalShortcutOverrides>(getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))
  let masterVolume = $state(volumeController.volumeOf('master'))

  /** 38d（D89）：「这次手势还欠一次 `contextmenu` 要吞」的一次性标记（Windows 顺序 `pointerdown → pointerup → auxclick → contextmenu`，
   *  右键在浮层外抬起时浮层先关，排在后面的 `contextmenu` 要由活得更久的监听器吞掉）。普通变量，不参与渲染。 */
  let contextMenuOwed = false

  onMount(() => {
    const unsub = subscribeLive(() => {
      pending = unreadCount()
    })
    const unsubTray = subscribePanelOpen((v) => {
      panelOpen = v
    })
    const unsubOverrides = subscribeSetting(SETTINGS_SCHEMA.globalShortcutOverrides, (v) => (overrides = v))
    const unsubVolume = volumeController.subscribe(() => (masterVolume = volumeController.volumeOf('master')))
    const unsubMaster = subscribeSetting(SETTINGS_SCHEMA.volumeMaster, () => (masterVolume = volumeController.volumeOf('master')))
    // 测试专用钩子（与 `__owPushTestNotification` 同一惯例：无条件暴露）。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owJukeboxStartMs?: () => number | null }).__owJukeboxStartMs = () => jukebox.currentStartMs()
      // 点唱机状态的一次性读数与 seek：e2e 断言队列长度、当前曲目、是否在播、选歌页标志（谱面列表开着时应为假）与起播位置用。
      ;(window as unknown as { __owJukeboxProbe?: unknown }).__owJukeboxProbe = {
        state: () => ({
          queueLength: jukebox.getSnapshot().queue.length,
          currentId: jukebox.currentTrack?.id ?? null,
          currentTitle: jukebox.currentTrack?.title ?? null,
          trackPreviewTime: jukebox.currentTrack?.previewTime ?? null,
          trackLengthMs: jukebox.currentTrack?.lengthMs ?? null,
          playing: jukebox.getSnapshot().playing,
          startPending: jukebox.getSnapshot().startPending,
          songSelectActive: jukebox.songSelectActive,
          startMs: jukebox.currentStartMs(),
          timeMs: jukebox.currentTimeMs(),
          lengthMs: jukebox.currentLengthMs(),
        }),
        seekToMs: (ms: number) => jukebox.seekToMs(ms),
      }
      ;(window as unknown as { __owJukeboxFillTestQueue?: (n: number) => void }).__owJukeboxFillTestQueue = (n: number) => {
        jukebox.setQueue(
          Array.from({ length: n }, (_, i) => ({
            id: `test-queue-${i}`,
            title: t(ShellStrings.toolbarTestQueueTrack, { index: i }),
            previewTime: 0,
            lengthMs: 1000,
            diffKey: `test-${i}.osu`,
            load: () => Promise.reject(new Error('Entries made by __owJukeboxFillTestQueue cannot be played')),
          })),
        )
      }
    }
    // 38d：一次性吞掉右键关闭手势还欠的那次 `contextmenu`；两个监听器都在捕获阶段、组件销毁时才摘（浮层关掉之后它们仍要活着）。
    function handleOwedContextMenu(e: MouseEvent): void {
      if (!contextMenuOwed) return
      contextMenuOwed = false
      e.preventDefault()
    }
    function clearOwedContextMenuOnPointerDown(): void {
      contextMenuOwed = false
    }
    window.addEventListener('contextmenu', handleOwedContextMenu, true)
    window.addEventListener('pointerdown', clearOwedContextMenuOnPointerDown, true)
    // #50：工具栏挂上后空闲时探测一次登录中转（带着授权结果回来时立即开始），理由见 `appAccount.ts` 头注释。
    startOsuAccount()
    return () => {
      unsub()
      unsubTray()
      unsubOverrides()
      unsubVolume()
      unsubMaster()
      window.removeEventListener('contextmenu', handleOwedContextMenu, true)
      window.removeEventListener('pointerdown', clearOwedContextMenuOnPointerDown, true)
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owJukeboxStartMs?: () => number | null }).__owJukeboxStartMs
        delete (window as unknown as { __owJukeboxProbe?: unknown }).__owJukeboxProbe
        delete (window as unknown as { __owJukeboxFillTestQueue?: (n: number) => void }).__owJukeboxFillTestQueue
      }
    }
  })

  // ---- 全局模式选择器（301；官方 `ToolbarRulesetSelector.cs`）----------------------------------------------------------------
  // 线（`ModeButtonLine`，`:54-69`）：首次落位不动，之后每次换模式 500 ms OutElasticQuarter 滑过去（`:106-113`）。
  // 切换音挂在全局模式的订阅上（`subscribeRulesetSwitchSound`，`:115-139`）：自动切换（导入、选中别的模式的谱面）同样发声。
  // Ctrl+1–9（`:156-168`）在窗口上处理；游玩判定中（`blocked`）与禁用态（`rulesetDisabled`）不处理。
  // 热键：游玩判定中（`blocked`）与禁用态都不处理。样式与按钮只跟禁用态：Intro 等 `blocked` 的屏不灰（官方灰化只在 `Ruleset.Disabled` 时，`ToolbarRulesetSelector.cs:99-102`）。
  const rulesetHotkeyOff = $derived(rulesetDisabled || blocked)
  let rulesetLineEl: HTMLElement | null = $state(null)
  let rulesetLinePlaced = false

  /** 线的位置由 `s1` 算（按钮与线都是 s1 的倍数，组里没有间距），不量 DOM：量布局会在片头挂载的同一个任务里强制一次布局（282）。 */
  function moveRulesetLine(mode: RulesetId, animate: boolean): void {
    if (!rulesetLineEl) return
    const s1 = screenUnits(window.innerWidth, window.innerHeight).s1
    const to = `${rulesetLineLeftPx(RULESET_IDS.indexOf(mode), s1)}px 0`
    if (animate && rulesetLinePlaced) void tweenTo(rulesetLineEl, 'translate', to, 500, outElasticQuarter)
    else setProp(rulesetLineEl, 'translate', to)
    rulesetLinePlaced = true
  }

  $effect(() => {
    const mode = $globalRuleset
    if (rulesetLineEl) untrack(() => moveRulesetLine(mode, true))
  })

  // #160: arcade group (design section 8). Shipped modes only, in switcher order; its own line, positioned like the official one.
  // While an arcade mode is active the official line fades out and the arcade line shows; the official line keeps its position
  // (`globalRuleset` stays the official ruleset underneath), so coming back is one fade.
  const arcadeIds: readonly ArcadeModeId[] = availableArcadeModes()
  const arcadeActive = $derived(isArcadeMode($playMode))
  let arcadeLineEl: HTMLElement | null = $state(null)
  let arcadeLineShownAt: ArcadeModeId | null = null

  function moveArcadeLine(mode: ArcadeModeId | null, animate: boolean): void {
    if (!arcadeLineEl || mode === null) return
    const s1 = screenUnits(window.innerWidth, window.innerHeight).s1
    const to = `${rulesetLineLeftPx(arcadeIds.indexOf(mode), s1)}px 0`
    // Slides only between two arcade modes; appearing from the official group is a fade in place.
    if (animate && arcadeLineShownAt !== null) void tweenTo(arcadeLineEl, 'translate', to, 500, outElasticQuarter)
    else setProp(arcadeLineEl, 'translate', to)
    arcadeLineShownAt = mode
  }

  $effect(() => {
    const mode = $globalArcadeMode
    const el = arcadeLineEl
    untrack(() => {
      if (mode === null) arcadeLineShownAt = null
      else if (el) moveArcadeLine(mode, true)
    })
  })

  // #160: phone portrait has no room for every mode button, so the mode area collapses into one button with the current mode.
  // #192: on phone portrait that button is a pill (icon + short name) and opens a bottom sheet with both groups (every row at least
  // 44 px tall). Other places (the portrait main menu's mode pill) open the same sheet through `openModeMenu()`.
  const modesCollapsed = $derived($phoneLayout === 'portrait')
  let modeMenuOpen = $state(false)
  $effect(() => {
    if (rulesetDisabled || blocked) untrack(() => (modeMenuOpen = false))
  })
  function pickFromModeMenu(mode: PlayModeId): void {
    selectPlayMode(mode)
    modeMenuOpen = false
  }

  // ---- #192: one-tap browser fullscreen (touch only; hidden on desktop and when the page already runs as an installed app) ----
  // `fullscreenTick` re-reads the document after a fullscreen change or a resize (rotating into fullscreen on some phones).
  let fullscreenTick = $state(0)
  const fullscreenMode: FullscreenButtonMode = $derived.by(() => {
    void fullscreenTick
    if (typeof document === 'undefined') return 'hidden'
    return fullscreenButtonMode($touchTargets, document, {
      matchMedia: typeof matchMedia === 'function' ? (q) => matchMedia(q) : undefined,
      navigatorStandalone: (navigator as Navigator & { standalone?: boolean }).standalone,
    })
  })
  const fullscreenOn = $derived.by(() => {
    void fullscreenTick
    return typeof document !== 'undefined' && isFullscreen(document)
  })
  onMount(() => {
    const bump = (): void => void fullscreenTick++
    const unsub = subscribeFullscreenChange(document, bump)
    window.addEventListener('resize', bump)
    return () => {
      unsub()
      window.removeEventListener('resize', bump)
    }
  })
  async function onFullscreenButton(): Promise<void> {
    if (fullscreenMode === 'guide') {
      pushInfo(t(ShellStrings.toolbarFullscreenGuide))
      return
    }
    const result = await toggleFullscreen(document)
    if (result === 'unavailable' || result === 'denied') pushInfo(t(ShellStrings.toolbarFullscreenGuide))
    fullscreenTick++
  }

  onMount(() => {
    const unsubSound = subscribeRulesetSwitchSound(() => {
      uiSounds.play({ sample: 'rulesetSwitch', tag: 'ruleset-switch' })
      // 压低时长 = 切换音样本时长加余量（`rulesetSwitchSound.ts`，四个模式同一个值；官方 500 / 750 是压低后保持的时长（mania 750、其余 500），与采样无关，见那里的注释）。
      // `duckDuration: 0`：压低的过渡为 0，立即压下去；恢复仍是默认的 500 ms In（官方 `MusicController.cs:594-631` 的 `RestoreDuration` / `RestoreEasing`）。
      audioManager.duckMusicMomentarily(RULESET_SWITCH_DUCK_MS, { duckDuration: 0 })
    })
    const handleRulesetHotkey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.repeat || rulesetHotkeyOff) return
      const hit = rulesetHotkey(e.code, { altKey: e.altKey, altGraph: e.getModifierState('AltGraph'), composing: e.isComposing })
      if (hit === null) return
      e.preventDefault()
      if (hit.mode !== null) selectPlayMode(hit.mode) // #160: Ctrl+5-8 reach the arcade group
    }
    const handleRulesetResize = (): void => {
      moveRulesetLine($globalRuleset, false)
      moveArcadeLine($globalArcadeMode, false)
    }
    window.addEventListener('keydown', handleRulesetHotkey)
    window.addEventListener('resize', handleRulesetResize)
    return () => {
      unsubSound()
      window.removeEventListener('keydown', handleRulesetHotkey)
      window.removeEventListener('resize', handleRulesetResize)
    }
  })

  // ---- 显隐（A-03 / 169）----------------------------------------------------------------------------------------------
  // 169：工具栏常驻挂载，只在「收起 / 出现」两个状态之间切（官方 `Toolbar` 在 `OsuGame` 加载时就一直在，`Show()` / `Hide()` 走 `PopIn` / `PopOut`，不存在「第一次挂载」）。
  // 此前每次出现都是新挂一整棵子树，要在出现那一帧里同步算样式（11–32 ms，163 的读数）；现在子树的样式与布局在空闲时（挂载那一刻）就算好了，
  // 出现那一帧只写 `visibility` 与起两条位移 / 透明度动画。
  // 收起态 = 滑出视口 + 透明 + `visibility: hidden`（不可见，不可聚焦，不吃指针）+ `inert`（再加一道：焦点、指针、辅助技术都进不去）；
  // `visibility` 在收起动画走完之后才写上，出现的那一刻先写掉，所以滑动期间能看见。
  let toolbarEl: HTMLDivElement | null = $state(null)
  let gradientEl: HTMLDivElement | null = $state(null)
  /** 最后一次要的是「出现」还是「收起」，避免同一个方向重复起动画。 */
  let poseShown = false

  $effect(() => {
    const h = hidden
    const el = toolbarEl
    untrack(() => {
      // #50：工具栏收起时登录浮层跟着收（官方 `Toolbar.PopOut` 第一行 `userButton.StateContainer?.Hide()`，`Toolbar.cs:295`）。
      if (h) setLoginOpen(false)
      if (!el) return
      if (!h && !poseShown) {
        poseShown = true
        el.style.visibility = 'visible'
        // 199 / 202：所有轨在创建这一刻就定起点（`overlayMotion.animateProp`），调度那一帧起步，`currentTime` 下一帧就 > 0（官方 `Toolbar.cs:287-298` 在 `Update` 里从 0 起步）。
        void tweenTo(el, 'translate', '0 0', 500, outQuint)
        void tweenTo(el, 'opacity', '1', 125, outQuint)
      } else if (h && poseShown) {
        poseShown = false
        void Promise.all([tweenTo(el, 'translate', '0 -100%', 500, outQuint), tweenTo(el, 'opacity', '0', 500, inQuint)]).then((done) => {
          if (done.every(Boolean) && hidden) el.style.visibility = 'hidden'
        })
      }
    })
  })

  // ---- 按钮的悬停 / 闪光 / 说明（A-15）--------------------------------------------------------------------------------
  function layerOf(button: Element, kind: 'hover' | 'flash' | 'state'): HTMLElement | null {
    return button.querySelector<HTMLElement>(`:scope > .btn-bg > .layer-${kind}`)
  }
  function tooltipOf(button: Element): HTMLElement | null {
    const next = button.nextElementSibling
    return next instanceof HTMLElement && next.classList.contains('toolbar-tooltip') ? next : null
  }

  function hoverIn(e: PointerEvent): void {
    const button = e.currentTarget as HTMLElement
    const hover = layerOf(button, 'hover')
    if (hover) void tweenTo(hover, 'opacity', '1', 300, outQuint)
    const tip = tooltipOf(button)
    if (tip) void tweenTo(tip, 'opacity', '1', 200, outQuint)
  }

  function hoverOut(e: PointerEvent): void {
    const button = e.currentTarget as HTMLElement
    const hover = layerOf(button, 'hover')
    if (hover) void tweenTo(hover, 'opacity', '0', 200, outQuad)
    const tip = tooltipOf(button)
    if (tip) void tweenTo(tip, 'opacity', '0', 100, outQuad)
  }

  /** 官方 `ToolbarButton.OnClick`：闪光 + 说明淡出。热键触发同样走这里（官方 `TriggerClick` → `OnClick`）。 */
  function flash(button: HTMLElement | null): void {
    if (!button) return
    const layer = layerOf(button, 'flash')
    if (layer)
      void animateProp(layer, 'opacity', [
        { to: '1', durationMs: 50, easing: linearEase },
        { from: '1', to: '0', durationMs: 800, easing: outQuint },
      ])
    const tip = tooltipOf(button)
    if (tip) void tweenTo(tip, 'opacity', '0', 100, linearEase)
  }

  function buttonByTestId(id: string): HTMLElement | null {
    return toolbarEl?.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? null
  }

  /** 指针在工具栏里时下方渐变淡入（官方 `HoverInterceptor` → `ToolbarBackground.ShowGradient`，`Toolbar.cs:187-193`、`:241-247`）。 */
  function hoverGradient(node: HTMLElement) {
    const enter = (): void => {
      if (gradientEl) void tweenTo(gradientEl, 'opacity', '1', 2500, outQuint)
    }
    const leave = (): void => {
      if (gradientEl) void tweenTo(gradientEl, 'opacity', '0', 200, outQuint)
    }
    node.addEventListener('pointerenter', enter)
    node.addEventListener('pointerleave', leave)
    return {
      destroy(): void {
        node.removeEventListener('pointerenter', enter)
        node.removeEventListener('pointerleave', leave)
      },
    }
  }

  // 「浮层开着」底色（`ToolbarOverlayToggleButton.cs:63-75`）。
  function stateLayer(node: HTMLElement, on: boolean) {
    setProp(node, 'opacity', on ? '1' : '0')
    return {
      update(next: boolean): void {
        void tweenTo(node, 'opacity', next ? '1' : '0', 200, outQuint)
      },
    }
  }

  // 音量条（A-17）：填充高跟主音量，200 ms OutQuint。
  function volumeFill(node: HTMLElement, volume: number) {
    setProp(node, 'height', `${volume * 100}%`)
    return {
      update(next: number): void {
        void tweenTo(node, 'height', `${next * 100}%`, 200, outQuint)
      },
    }
  }
  let volumeDisplayEl: HTMLSpanElement | null = $state(null)
  let volumeExpanded = false
  let volumeContractTimer: ReturnType<typeof setTimeout> | null = null
  /** 官方 `expandVolumeBarTemporarily`（`ToolbarMusicButton.cs:121-135`）：已在加宽就不重起，1 s 后收回。 */
  function expandVolumeBarTemporarily(): void {
    const el = volumeDisplayEl
    if (!el) return
    if (!volumeExpanded) {
      volumeExpanded = true
      void tweenTo(el, 'width', 'calc(var(--s1) * 6)', 500, outQuint).then(() => (volumeExpanded = false))
    }
    if (volumeContractTimer) clearTimeout(volumeContractTimer)
    volumeContractTimer = setTimeout(() => {
      volumeContractTimer = null
      volumeExpanded = false
      if (volumeDisplayEl) void tweenTo(volumeDisplayEl, 'width', 'calc(var(--s1) * 3)', 500, outQuint)
    }, 1000)
  }

  // ---- 热键文字（`ToolbarButton.cs:157-170` 的 `HotkeyDisplay`：每个绑定一个框，大写）-------------------------------------
  function hotkeys(category: 'general' | 'overlays', action: string, o: GlobalShortcutOverrides): string[] {
    return (resolveGlobalBindings(category, o).get(action) ?? []).filter((s) => s !== null).map((s) => formatSlot(s))
  }
  const homeKeys = $derived(hotkeys('general', 'home', overrides))
  const settingsKeys = $derived(hotkeys('overlays', 'toggleSettings', overrides))
  const jukeboxKeys = $derived(hotkeys('overlays', 'toggleNowPlaying', overrides))
  const notificationKeys = $derived(hotkeys('overlays', 'toggleNotifications', overrides))

  // ---- 动作 ---------------------------------------------------------------------------------------------------------
  function setJukeboxOpen(open: boolean): void {
    if (jukeboxOpen === open) return
    if (open) {
      setListingOpen(false) // 全屏浮层互斥（官方 `OverlayManager`：开一个收别的）
      setLoginOpen(false)
    }
    jukeboxOpen = open
    onJukeboxOpenChange?.(open)
  }
  /** #50：登录浮层（官方 `LoginOverlay`，用户按钮是它的开关，`ToolbarUserButton.cs:104`）。与别的浮层互斥。 */
  function setLoginOpen(open: boolean): void {
    if (loginOpen === open) return
    if (open) {
      setJukeboxOpen(false)
      setListingOpen(false)
    }
    loginOpen = open
    onLoginOpenChange?.(open)
  }
  /** #50 D2：别处（选歌页官方榜的登录占位，官方 `LoginPlaceholder` → `login.Show()`）请求打开登录浮层。工具栏挡着（游玩等）时不开。 */
  $effect(() => onLoginOverlayRequest(() => {
    if (!blocked) setLoginOpen(true)
  }))
  /** #31：谱面列表浮层（官方 `ToolbarBeatmapListingButton`，`ToolbarBeatmapListingButton.cs:14-23`）。 */
  function setListingOpen(open: boolean): void {
    if (listingOpen === open) return
    if (open) {
      setJukeboxOpen(false)
      setLoginOpen(false)
    }
    listingOpen = open
    onListingOpenChange?.(open)
  }
  /** 73a：从外面收起谱面列表（`App.svelte` 的 `routePresentRequest`，对应官方 `PerformFromMenuRunner` 先关全部浮层）。
   *  浮层关闭时会把焦点还给打开它的工具栏按钮；这条路径是「去了别的屏」，焦点留在按钮上会让紧接着的 Enter 再把列表打开，所以当场放掉。 */
  export function closeListing(): void {
    if (!listingOpen) return
    setListingOpen(false)
    void tick().then(() => {
      const active = document.activeElement
      if (active instanceof HTMLElement && active.dataset.testid === 'toolbar-listing-toggle') active.blur()
    })
  }
  function toggleListing(): void {
    setListingOpen(!listingOpen)
  }
  function toggleJukebox(): void {
    setJukeboxOpen(!jukeboxOpen)
  }
  /** #87：从外面收起点唱机浮层（打开漫游浮层时互斥）。 */
  export function closeJukeboxPopover(): void {
    if (jukeboxOpen) closeJukebox()
  }

  function closeJukebox(): void {
    setJukeboxOpen(false)
  }

  /** `ToggleNowPlaying` 热键（默认 F6）：等于点一下音乐按钮（`ToolbarMusicButton.cs:30`、`ToolbarButton.cs:195-204`）。
   *  工具栏收起时照样处理（`Toolbar.cs:44-45`）；只有 `blocked`（官方 `OverlayActivation.Disabled`）时不处理、键不被吃掉。 */
  export function toggleNowPlaying(): boolean {
    if (blocked) return false
    flash(jukeboxButtonEl)
    toggleJukebox()
    return true
  }

  /** #76：从外面打开谱面列表（首次运行向导第二步的入口），走与工具栏按钮同一个 `setListingOpen`。 */
  export function openListing(): void {
    setListingOpen(true)
  }

  /**
   * #192：从外面打开模式选择器（竖屏主菜单的模式胶囊），打开后与点工具栏里的模式按钮完全一样：同一个 Bottom Sheet、同一份状态
   * （`aria-expanded`、选中一行即关、×／遮罩／下滑／Esc 关）。模式按钮不可用时（`rulesetDisabled`）或工具栏被挡住时（`blocked`）什么都不做；
   * 已经开着时保持开着。返回是否开着。
   */
  export function openModeMenu(): boolean {
    if (rulesetDisabled || blocked) return false
    modeMenuOpen = true
    return true
  }

  /** Alt+Home（A-11）：等于点一下「主菜单」（`ToolbarHomeButton.cs:16`）。 */
  export function triggerHome(): void {
    flash(buttonByTestId('toolbar-home'))
    onHome()
  }

  /** 设置 / 通知的热键由 `App.svelte` 直接处理（它们的动作在那边），这里只补按钮的闪光（官方 `TriggerClick` → `OnClick`）。 */
  export function flashButton(which: 'settings' | 'notifications'): void {
    flash(buttonByTestId(which === 'settings' ? 'toolbar-settings' : 'toolbar-notifications'))
  }

  function handleMusicButtonWheel(e: WheelEvent): void {
    if (applyMusicButtonWheel(volumeController, e, performance.now())) {
      e.stopPropagation()
      expandVolumeBarTemporarily()
    }
  }

  /** `blocked` 时关掉浮层：游玩、intro 等期间浮层不该开着（官方 `OverlayActivation` 变成非 All 时 `CloseAllOverlays()`，`OsuGame.cs:1301`）。
   *  只是工具栏看不见（Initial、Ctrl+T）不关。 */
  $effect(() => {
    if (blocked && jukeboxOpen) untrack(closeJukebox)
    if (blocked && listingOpen) untrack(() => setListingOpen(false))
    if (blocked && loginOpen) untrack(() => setLoginOpen(false))
  })

  /** 开着的那个右上浮层（点唱机或登录，#50）的触发按钮与浮层本体。两者互斥，同一时刻最多一个。 */
  function floatingPair(): [HTMLElement | null, HTMLElement | null] {
    return loginOpen ? [userButtonEl, loginEl] : [jukeboxButtonEl, popoverEl]
  }
  /** 关掉开着的那个右上浮层。 */
  function closeFloating(): void {
    if (jukeboxOpen) closeJukebox()
    if (loginOpen) setLoginOpen(false)
  }
  /** 触发按钮与浮层都算「里面」（点触发按钮本身不能被判成点了外面）。 */
  function isOutside(target: EventTarget | null): boolean {
    if (!(target instanceof Node)) return true
    const [button, overlay] = floatingPair()
    return !(button?.contains(target) || overlay?.contains(target))
  }

  /**
   * 浮层开着时的指针规则（官方 `OsuFocusedOverlayContainer`：`BlockScreenWideMouse`，按下与抬起都在浮层外才 Hide，`:71-90`）。
   * 关闭判断与吃掉点击都在 `click` 的捕获阶段一起做（`pointerup` 里关会让 effect 先拆掉监听器、点击穿透，修复轮 6 的踩坑）；非左键没有 `click`，在 `pointerup` 判；
   * 右键在 Windows 上欠一次 `contextmenu`（见 `contextMenuOwed`）；浮层外的滚轮被吃掉（Alt 例外），浮层里的照常滚（修复轮 8 / 10、38d、68 的结论不变）。
   * #50：登录浮层（官方同为 `OsuFocusedOverlayContainer`）走同一套规则。
   */
  $effect(() => {
    if (!jukeboxOpen && !loginOpen) return

    let downOutside = false
    let upOutside = false
    let swallowedInGesture = false

    function handlePointerDown(e: PointerEvent): void {
      upOutside = false
      downOutside = isOutside(e.target)
      swallowedInGesture = false
    }

    function handlePointerUp(e: PointerEvent): void {
      upOutside = isOutside(e.target)
      if (e.button !== 0 && downOutside && upOutside) {
        if (e.button === 2 && !swallowedInGesture) contextMenuOwed = true
        closeFloating()
        downOutside = false
        upOutside = false
      }
    }

    function handleContextMenuCapture(e: MouseEvent): void {
      if (isOutside(e.target)) {
        swallowedInGesture = true
        e.preventDefault()
      }
    }

    function handleClickCapture(e: MouseEvent): void {
      const outside = isOutside(e.target)
      if (outside) {
        e.preventDefault()
        e.stopPropagation()
      }
      if (downOutside && upOutside) closeFloating()
      downOutside = false
      upOutside = false
    }

    function handleWheelCapture(e: WheelEvent): void {
      if (!isOutside(e.target)) return
      if (e.altKey) return
      e.preventDefault()
      e.stopPropagation()
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('pointerup', handlePointerUp, true)
    window.addEventListener('contextmenu', handleContextMenuCapture, true)
    window.addEventListener('click', handleClickCapture, true)
    window.addEventListener('wheel', handleWheelCapture, { capture: true, passive: false })
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('pointerup', handlePointerUp, true)
      window.removeEventListener('contextmenu', handleContextMenuCapture, true)
      window.removeEventListener('click', handleClickCapture, true)
      window.removeEventListener('wheel', handleWheelCapture, { capture: true })
    }
  })

  /** 修复轮 8：浮层开着时 Tab 圈在「音乐按钮 + 浮层」里（每次按键现查可聚焦元素，队列与禁用状态随时在变）。#50：登录浮层同样圈在「用户按钮 + 浮层」里。 */
  $effect(() => {
    if (!jukeboxOpen && !loginOpen) return

    function focusableElements(): HTMLElement[] {
      const selector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      const out: HTMLElement[] = []
      const [button, overlay] = floatingPair()
      if (button && !button.closest('[inert]')) out.push(button)
      if (overlay) out.push(...Array.from(overlay.querySelectorAll<HTMLElement>(selector)))
      return out
    }

    function handleKeydown(e: KeyboardEvent): void {
      if (e.key !== 'Tab') return
      const focusable = focusableElements()
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !focusable.includes(active)) {
        e.preventDefault()
        first.focus()
        return
      }
      if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', handleKeydown, true)
    return () => window.removeEventListener('keydown', handleKeydown, true)
  })
</script>

{#snippet tooltip(id: string, title: string, sub: string, keys: readonly string[], right: boolean)}
  <div class="toolbar-tooltip" class:is-right={right} id={id} data-testid={id} aria-hidden="true">
    <div class="tooltip-main">{title}</div>
    <div class="tooltip-sub">
      <span>{sub}</span>
      {#each keys as key (key)}
        <span class="hotkey">{key}</span>
      {/each}
    </div>
  </div>
{/snippet}

<!-- 73a：图标钮（官方 `ToolbarButton.cs:117` 20×20 的图标居中）。文字名留给读屏（`aria-label`）与悬停说明。 -->
{#snippet icon(id: keyof typeof TOOLBAR_BUTTONS)}
  <span class="btn-icon" data-icon-button={id}><Icon name={TOOLBAR_BUTTONS[id].icon} /></span>
{/snippet}

{#snippet layers(withState: boolean, stateOn: boolean)}
  <span class="btn-bg" aria-hidden="true">
    {#if withState}<span class="layer-state" use:stateLayer={stateOn}></span>{/if}
    <span class="layer-hover"></span>
    <span class="layer-flash"></span>
  </span>
{/snippet}

<!-- 起始姿态写在内联样式里（收起态：滑出、透明、不可见），出现时由 PopIn 从这里走到位。 -->
<div
  class="toolbar"
  data-testid="toolbar"
  data-shown={!hidden}
  data-phone-layout={$phoneLayout ?? undefined}
  data-touch={$touchTargets ? '' : undefined}
  bind:this={toolbarEl}
  inert={hidden}
  style="translate: 0 -100%; opacity: 0; visibility: hidden"
  use:hoverGradient
>
  <div class="toolbar-gradient" bind:this={gradientEl} aria-hidden="true"></div>
  <div class="toolbar-inner">
    <!-- 44（H 表工具栏行）：官方 `ToolbarButton : OsuClickableContainer` 默认挂 `HoverClickSounds`（`OsuClickableContainer.cs:31,59`）。 -->
    <div class="toolbar-group" data-testid="toolbar-left">
      <div class="toolbar-item item-settings">
        <button
          type="button"
          class="toolbar-btn icon-btn"
          style:width="calc(var(--s1) * {toolbarButtonWidth('settings')})"
          aria-label={t(ShellStrings.toolbarSettings)}
          onclick={(e) => {
            flash(e.currentTarget)
            onSettings()
          }}
          onpointerenter={hoverIn}
          onpointerleave={hoverOut}
          aria-expanded={settingsOpen}
          aria-describedby="toolbar-tooltip-settings"
          data-testid="toolbar-settings"
          use:hoverClickSounds={{ tag: 'toolbar-settings' }}
          >{@render layers(true, settingsOpen)}{@render icon('settings')}</button
        >
        {@render tooltip('toolbar-tooltip-settings', t(ShellStrings.toolbarSettingsTooltip), t(ShellStrings.toolbarSettingsTooltipSub), settingsKeys, false)}
      </div>
      <div class="toolbar-item item-home">
        <button
          type="button"
          class="toolbar-btn icon-btn"
          style:width="calc(var(--s1) * {toolbarButtonWidth('home')})"
          aria-label={t(ShellStrings.toolbarHome)}
          onclick={(e) => {
            flash(e.currentTarget)
            onHome()
          }}
          onpointerenter={hoverIn}
          onpointerleave={hoverOut}
          aria-describedby="toolbar-tooltip-home"
          data-testid="toolbar-home"
          use:hoverClickSounds={{ tag: 'toolbar-home' }}
          >{@render layers(false, false)}{@render icon('home')}</button
        >
        {@render tooltip('toolbar-tooltip-home', t(ShellStrings.toolbarHomeTooltip), t(ShellStrings.toolbarHomeTooltipSub), homeKeys, false)}
      </div>
    </div>

    <!-- 301：全局模式选择器（官方 `Toolbar.cs:116-141`，`ToolbarRulesetSelector` 的四个 `ToolbarRulesetTabButton`）。按钮与设置、主菜单同样走 `toolbar-btn` 的闪光与悬停层；
         官方模式按钮只有悬停音、没有点击音（`ToolbarRulesetTabButton.cs:43` 的 `CreateHoverSounds` 返回 `HoverSounds`），换模式的声音由订阅发出。
         焦点不留在按钮上（`onmousedown` 阻止取焦，否则紧接着的 Enter 激活的是按钮而不是开局）；按钮不进 Tab 序（`tabindex="-1"`：官方框架里 Tab 只到 `TabbableContainer`，工具栏没有）。 -->
    <div
      class="toolbar-group ruleset-selector"
      class:is-disabled={rulesetDisabled}
      data-testid="toolbar-rulesets"
      role="group"
      aria-label={t(ShellStrings.toolbarRulesetsLabel)}
    >
      {#each RULESET_IDS as mode (mode)}
        <div class="toolbar-item">
          <button
            type="button"
            class="toolbar-btn ruleset-btn"
            class:is-active={$playMode === mode}
            onclick={(e) => {
              flash(e.currentTarget)
              selectOfficialRuleset(mode)
            }}
            onmousedown={(e) => e.preventDefault()}
            onpointerenter={hoverIn}
            onpointerleave={hoverOut}
            use:hoverSounds={{ enabled: !rulesetDisabled, tag: 'toolbar-ruleset' }}
            tabindex="-1"
            aria-pressed={$playMode === mode}
            aria-describedby="toolbar-tooltip-ruleset-{mode}"
            disabled={rulesetDisabled}
            data-testid="toolbar-ruleset-{mode}"
            data-mode={mode}
            >{@render layers(false, false)}<span class="ruleset-icon-wrap"><RulesetIcon {mode} /></span></button
          >
          {@render tooltip(
            `toolbar-tooltip-ruleset-${mode}`,
            RULESET_DESCRIPTION[mode],
            t(ShellStrings.toolbarRulesetPlaySome, { ruleset: RULESET_DESCRIPTION[mode] }),
            [],
            false,
          )}
        </div>
      {/each}
      <span class="ruleset-line" class:is-faded={arcadeActive} bind:this={rulesetLineEl} aria-hidden="true"></span>
    </div>

    <!-- #160: arcade group after the official modes, with a divider and its own line (design section 8). Same button look and
         behaviour as the official buttons (hover sound only, no focus kept, not in the Tab order); shipped modes only. -->
    {#if arcadeIds.length > 0}
      <span class="mode-group-divider" aria-hidden="true"></span>
      <div
        class="toolbar-group ruleset-selector arcade-selector"
        class:is-disabled={rulesetDisabled}
        data-testid="toolbar-arcade"
        role="group"
        aria-label={t(ArcadeStrings.groupLabel)}
      >
        {#each arcadeIds as mode (mode)}
          <div class="toolbar-item">
            <button
              type="button"
              class="toolbar-btn ruleset-btn"
              class:is-active={$playMode === mode}
              onclick={(e) => {
                flash(e.currentTarget)
                selectArcadeMode(mode)
              }}
              onmousedown={(e) => e.preventDefault()}
              onpointerenter={hoverIn}
              onpointerleave={hoverOut}
              use:hoverSounds={{ enabled: !rulesetDisabled, tag: 'toolbar-ruleset' }}
              tabindex="-1"
              aria-pressed={$playMode === mode}
              aria-describedby="toolbar-tooltip-ruleset-{mode}"
              disabled={rulesetDisabled}
              data-testid="toolbar-ruleset-{mode}"
              data-mode={mode}
              >{@render layers(false, false)}<span class="ruleset-icon-wrap"><PlayModeIcon {mode} /></span></button
            >
            {@render tooltip(`toolbar-tooltip-ruleset-${mode}`, playModeLabel(mode), t(ArcadeStrings.tooltipSub), [], false)}
          </div>
        {/each}
        <span class="ruleset-line" class:is-faded={!arcadeActive} bind:this={arcadeLineEl} aria-hidden="true"></span>
      </div>
    {/if}

    <!-- #160: phone portrait collapses both groups into this one button. #192: a pill with the current mode's icon and a down caret;
         it opens the mode sheet (both groups). No visible name: beside the other 44 px buttons a 360-412 px wide portrait bar
         leaves too little room for the names (up to "osu!mania" or seven kana), which got clipped to a letter or two. The
         accessible name carries the mode; the portrait main menu's mode pill and the sheet show it in full. -->
    <div class="toolbar-item mode-menu-item">
      <button
        type="button"
        class="toolbar-btn ruleset-btn mode-menu-btn"
        class:is-disabled={rulesetDisabled}
        onclick={(e) => {
          flash(e.currentTarget)
          // Opened by a tap or a click: do not keep focus on the pill. The sheet hands focus back to whatever was focused when it
          // opened, and a focused pill would turn the next Enter (Ctrl+Enter = autoplay on song select) into "open the sheet again".
          // Opened from the keyboard (detail 0) the focus stays, so it comes back here for keyboard users.
          if (e.detail > 0) e.currentTarget.blur()
          modeMenuOpen = !modeMenuOpen
        }}
        use:hoverSounds={{ enabled: !rulesetDisabled, tag: 'toolbar-ruleset' }}
        aria-label={t(ArcadeStrings.modeMenuButton, { mode: playModeLabel($playMode) })}
        aria-haspopup="dialog"
        aria-expanded={modeMenuOpen}
        disabled={rulesetDisabled}
        data-testid="toolbar-mode-menu"
        data-mode={$playMode}
        ><span class="mode-pill-face" aria-hidden="true"></span><span class="ruleset-icon-wrap"><PlayModeIcon mode={$playMode} /></span><svg
          class="mode-pill-caret" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1 L5 5 L9 1" /></svg></button
      >
    </div>

    <div class="toolbar-spacer"></div>

    <div class="toolbar-group" data-testid="toolbar-right">
      <div class="toolbar-item item-listing">
        <button
          type="button"
          class="toolbar-btn icon-btn"
          style:width="calc(var(--s1) * {toolbarButtonWidth('listing')})"
          aria-label={t(ListingStrings.toolbarListingTooltip)}
          onclick={(e) => {
            flash(e.currentTarget)
            toggleListing()
          }}
          onpointerenter={hoverIn}
          onpointerleave={hoverOut}
          aria-expanded={listingOpen}
          aria-haspopup="dialog"
          aria-describedby="toolbar-tooltip-listing"
          data-testid="toolbar-listing-toggle"
          use:hoverClickSounds={{ tag: 'toolbar-listing' }}
          >{@render layers(true, listingOpen)}{@render icon('listing')}</button
        >
        {@render tooltip('toolbar-tooltip-listing', t(ListingStrings.toolbarListingTooltip), t(ListingStrings.toolbarListingTooltipSub), [], true)}
      </div>

      <div class="toolbar-item item-jukebox">
        <button
          type="button"
          class="toolbar-btn jukebox-btn"
          aria-label={t(ShellStrings.toolbarJukebox)}
          bind:this={jukeboxButtonEl}
          onclick={(e) => {
            flash(e.currentTarget)
            toggleJukebox()
          }}
          onwheel={handleMusicButtonWheel}
          onpointerenter={hoverIn}
          onpointerleave={hoverOut}
          aria-expanded={jukeboxOpen}
          aria-haspopup="true"
          aria-describedby="toolbar-tooltip-jukebox"
          data-testid="toolbar-jukebox-toggle"
          use:hoverClickSounds={{ tag: 'toolbar-jukebox' }}
          >{@render layers(true, jukeboxOpen)}{@render icon('jukebox')}<span
            class="volume-display"
            bind:this={volumeDisplayEl}
            data-testid="toolbar-volume-bar"
            aria-hidden="true"><span class="volume-fill" use:volumeFill={masterVolume}></span></span
          ></button
        >
        {@render tooltip('toolbar-tooltip-jukebox', t(ShellStrings.toolbarJukeboxTooltip), t(ShellStrings.toolbarJukeboxTooltipSub), jukeboxKeys, true)}
      </div>

      <!-- #50：用户按钮（官方 `ToolbarUserButton`，在音乐与时钟之间，`Toolbar.cs:172-178`）：名字（右边距 5）+ 32×32 圆角 4 的头像（`ToolbarUserButton.cs:46-91`），
           左右各留半个工具栏高（`ToolbarButton.cs:108`）。官方没有悬停说明（`TooltipText` 在线 / 离线时为空，`:136-140`），这里也不挂。
           只在本站有登录中转时出现；探测之前、未启用时整个不渲染。连接中头像上压一层加载指示（官方 `LoadingLayer`，`:73-79`）。 -->
      {#if $osuAccount.phase === 'signedOut' || $osuAccount.phase === 'connecting' || $osuAccount.phase === 'signedIn'}
        <div class="toolbar-item item-user">
          <button
            type="button"
            class="toolbar-btn user-btn"
            aria-label={t(AccountStrings.buttonLabel)}
            bind:this={userButtonEl}
            onclick={(e) => {
              flash(e.currentTarget)
              setLoginOpen(!loginOpen)
            }}
            onpointerenter={hoverIn}
            onpointerleave={hoverOut}
            aria-expanded={loginOpen}
            aria-haspopup="dialog"
            data-testid="toolbar-user"
            data-phase={$osuAccount.phase}
            use:hoverClickSounds={{ tag: 'toolbar-user' }}
            >{@render layers(true, loginOpen)}<span class="user-name" data-testid="toolbar-username"
              >{$osuAccount.phase === 'signedIn' && $osuAccount.user ? $osuAccount.user.username : t(AccountStrings.guest)}</span
            ><span class="user-avatar"
              ><OsuAvatar url={$osuAccount.phase === 'signedIn' ? ($osuAccount.user?.avatarUrl ?? null) : null} />{#if $osuAccount.phase === 'connecting'}<span
                  class="user-avatar-loading"
                  aria-hidden="true"
                ></span>{/if}</span
            ></button
          >
        </div>
      {/if}

      <ToolbarClock active={!hidden} />

      <!-- #192: one-tap browser fullscreen. Only on touch devices in a browser tab (not desktop, not an installed app); without the
           Fullscreen API (iPhone Safari) it posts a short how-to instead of doing nothing. The glyph is original geometry (corner marks). -->
      {#if fullscreenMode !== 'hidden'}
        <div class="toolbar-item item-fullscreen">
          <button
            type="button"
            class="toolbar-btn icon-btn fullscreen-btn"
            aria-label={t(fullscreenOn ? ShellStrings.toolbarFullscreenExit : ShellStrings.toolbarFullscreenEnter)}
            aria-pressed={fullscreenMode === 'toggle' ? fullscreenOn : undefined}
            onclick={(e) => {
              flash(e.currentTarget)
              void onFullscreenButton()
            }}
            data-testid="toolbar-fullscreen"
            data-mode={fullscreenMode}
            data-on={fullscreenOn}
            use:hoverClickSounds={{ tag: 'toolbar-fullscreen' }}
            >{@render layers(false, false)}<span class="btn-icon"
              ><svg class="fullscreen-glyph" viewBox="0 0 20 20" aria-hidden="true"
                >{#if fullscreenOn}<path d="M7 2 V7 H2 M13 2 V7 H18 M7 18 V13 H2 M13 18 V13 H18" />{:else}<path
                    d="M2 7 V2 H7 M13 2 H18 V7 M2 13 V18 H7 M13 18 H18 V13"
                  />{/if}</svg
              ></span
            ></button
          >
        </div>
      {/if}

      {#each $toolbarItems as item (item.id)}
        <div class="toolbar-item item-channel" use:mountToolbarItem={item}></div>
      {/each}

      <div class="toolbar-item item-notifications">
        <button
          type="button"
          class="toolbar-btn icon-btn notification-indicator"
          style:width="calc(var(--s1) * {toolbarButtonWidth('notifications')})"
          aria-expanded={panelOpen}
          aria-label={t(ShellStrings.toolbarNotifications)}
          aria-describedby="toolbar-tooltip-notifications"
          onclick={(e) => {
            flash(e.currentTarget)
            onNotifications(e.currentTarget)
          }}
          onpointerenter={hoverIn}
          onpointerleave={hoverOut}
          data-testid="toolbar-notifications"
          use:hoverClickSounds={{ tag: 'toolbar-notifications' }}
        >
          {@render layers(true, panelOpen)}{@render icon('notifications')}
          {#if pending > 0}
            <span class="badge" data-testid="toolbar-notification-badge">{pending}</span>
          {/if}
        </button>
        {@render tooltip('toolbar-tooltip-notifications', t(ShellStrings.toolbarNotificationsTooltip), t(ShellStrings.toolbarNotificationsTooltipSub), notificationKeys, true)}
      </div>
    </div>
  </div>
</div>

<!-- #160 / #192: the mode picker (phone portrait, or opened through `openModeMenu()`): official modes, then the arcade group;
     every row at least 44 px tall. A bottom sheet: close button, backdrop tap, swipe down, Esc. -->
<BottomSheet open={modeMenuOpen} title={t(ShellStrings.toolbarModeSheetTitle)} onclose={() => (modeMenuOpen = false)} testid="toolbar-mode-sheet">
  <div class="mode-menu" role="menu" aria-label={t(ShellStrings.toolbarRulesetsLabel)} data-testid="toolbar-mode-menu-list">
    {#each [{ label: t(ArcadeStrings.officialGroupLabel), ids: RULESET_IDS as readonly PlayModeId[] }, { label: t(ArcadeStrings.groupLabel), ids: arcadeIds as readonly PlayModeId[] }] as group (group.label)}
      {#if group.ids.length > 0}
        <div class="mode-menu-group" role="group" aria-label={group.label}>
          <span class="mode-menu-caption" aria-hidden="true">{group.label}</span>
          {#each group.ids as mode (mode)}
            <button
              type="button"
              class="mode-menu-option"
              class:is-active={$playMode === mode}
              role="menuitemradio"
              aria-checked={$playMode === mode}
              onclick={() => pickFromModeMenu(mode)}
              data-testid="toolbar-mode-option-{mode}"
              data-mode={mode}
            >
              <span class="mode-menu-mark" aria-hidden="true"></span>
              <span class="mode-menu-icon" aria-hidden="true"><PlayModeIcon {mode} /></span>
              <span class="mode-menu-label">{playModeLabel(mode)}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/each}
  </div>
</BottomSheet>

<JukeboxPopover open={jukeboxOpen} onClose={closeJukebox} bind:element={popoverEl} />
<BeatmapListingOverlay open={listingOpen} onClose={() => setListingOpen(false)} />
<LoginOverlay open={loginOpen} onClose={() => setLoginOpen(false)} bind:element={loginEl} />

<style>
  .toolbar {
    position: fixed;
    inset: 0 0 auto 0;
    height: var(--toolbar-height);
    z-index: 50;
    background: var(--surface-2);
    box-shadow:
      var(--shadow-inset-highlight),
      0 2px 8px hsl(0 0% 0% / 0.35);
    border-bottom: 1px solid var(--border-default);
  }

  /* 官方 `ToolbarBackground.gradientBackground`：贴着工具栏底边向下 80 单位，黑 0.7 → 0 的竖直渐变（`Toolbar.cs:222-230`）。 */
  /* #159：手机竖屏的排版宽只有 470 单位上下（`design/screenUnits.ts`），整排按钮（约 530 单位）放不下：收起只供阅读的时钟与登录按钮上的名字（头像仍在、仍可点）。
   * 其余按钮的宽高照官方（官方手机的工具栏也是 40 单位高）。横屏与桌面不动。 */
  .toolbar[data-phone-layout='portrait'] :global(.toolbar-clock),
  .toolbar[data-phone-layout='portrait'] .user-name {
    display: none;
  }
  /* #159 安全区：横屏手机的刘海 / 圆角在左右，按钮行让开（`app.css` 根上的 `--safe-*`，没有这类区域的设备上为 0）。 */
  .toolbar[data-phone-layout] {
    padding-inline: var(--safe-left) var(--safe-right);
  }

  .toolbar-gradient {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    height: calc(var(--s1) * 80);
    background: linear-gradient(to bottom, hsl(0 0% 0% / 0.7), hsl(0 0% 0% / 0));
    opacity: 0;
    pointer-events: none;
  }

  /* 43 号票（D55）：全宽、首项贴左，不封顶不居中（官方 `Toolbar.cs:49-50`、`:76-91`、`:147-148`，整个目录零处 `MaxWidth`）。 */
  .toolbar-inner {
    position: relative;
    height: 100%;
    display: flex;
    align-items: stretch;
  }

  .toolbar-group {
    display: flex;
    align-items: stretch;
  }

  .toolbar-spacer {
    flex: 1 1 auto;
  }

  .toolbar-item {
    position: relative;
    display: flex;
  }

  /* 官方按钮：外层内边距 3、里面圆角 6 的背景层（`ToolbarButton.cs:72-102`），文字区左右各半个工具栏高（文字钮在这里取 12）。 */
  .toolbar-btn {
    position: relative;
    appearance: none;
    display: flex;
    align-items: center;
    gap: 0;
    height: 100%;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 14);
    padding: 0 calc(var(--s1) * 15);
    cursor: pointer;
  }

  .btn-bg {
    position: absolute;
    inset: calc(var(--s1) * 3);
    border-radius: calc(var(--s1) * 6);
    overflow: hidden;
    pointer-events: none;
  }

  .layer-hover,
  .layer-flash,
  .layer-state {
    position: absolute;
    inset: 0;
    opacity: 0;
  }

  .layer-hover {
    background: var(--surface-4);
  }

  /* 官方闪光是 100/255 的白、相加混合（`ToolbarButton.cs:94-100`）：层的不透明度走 0 → 1 → 0，颜色那份透明度画在伪元素上。 */
  .layer-flash::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--text-primary);
    opacity: 0.39;
    mix-blend-mode: plus-lighter;
  }

  /* 「浮层开着」：官方 Carmine 180/255 相加（`ToolbarOverlayToggleButton.cs:51-58`），色值本仓自选强调色。 */
  .layer-state::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--accent);
    opacity: 0.45;
  }

  /* 301：模式选择器（官方 `ToolbarRulesetSelector.cs`）。当前模式的图标用强调色；底下那根 18×3 的线滑到它下面（`:54-69`）。
     禁用态照官方 `FadeColour(Gray, 300)`（`:99-102`）：整块乘以灰，这里用亮度 0.5 近似，过渡 300 ms。 */
  .ruleset-selector {
    position: relative;
    transition: filter 300ms;
  }

  .ruleset-selector.is-disabled {
    filter: brightness(0.5);
    pointer-events: none;
  }

  /* 按钮照官方 `ToolbarRulesetTabButton`：宽 40（`ToolbarButton.cs:74`，`Width = Toolbar.HEIGHT`），内边距 3、底部 5，图标 20 居中在内容区里。
     背景层跟着内容区（上 3、左右 3、下 5）。未激活的图标是白色（官方 `GrayF`）；激活态用本仓强调色（配色原创，SPEC 第 17-18 行）。 */
  .ruleset-btn {
    width: calc(var(--s1) * 40);
    padding: calc(var(--s1) * 3) calc(var(--s1) * 3) calc(var(--s1) * 5);
    justify-content: center;
    box-sizing: border-box;
    color: var(--text-primary);
  }

  .ruleset-btn .btn-bg {
    inset: calc(var(--s1) * 3) calc(var(--s1) * 3) calc(var(--s1) * 5);
  }

  .ruleset-btn.is-active {
    color: var(--accent);
  }

  .ruleset-icon-wrap {
    position: relative;
    display: flex;
  }

  .ruleset-icon-wrap :global(svg) {
    width: calc(var(--s1) * 20);
    height: calc(var(--s1) * 20);
  }

  /* 线：底边锚在组的底边，Y = -1（官方 `ToolbarRulesetSelector.cs:55-59`）。 */
  .ruleset-line {
    position: absolute;
    left: 0;
    bottom: calc(var(--s1) * 1);
    width: calc(var(--s1) * 18);
    height: calc(var(--s1) * 3);
    border-radius: 999px;
    background: #fff;
    pointer-events: none;
  }

  /* 73a：图标钮。内容区宽 = 40 × 比例（设置、主菜单 ×1.4，`ToolbarSettingsButton.cs:13`、`ToolbarHomeButton.cs:15`），图标 20×20 居中（`ToolbarButton.cs:74,117`）。 */
  .icon-btn {
    box-sizing: border-box;
    padding: 0;
    justify-content: center;
  }

  .btn-icon {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: calc(var(--s1) * 20);
    height: calc(var(--s1) * 20);
    font-size: calc(var(--s1) * 20);
  }

  .btn-icon :global(svg) {
    max-width: 100%;
    max-height: 100%;
  }

  /* 音量条（`ToolbarMusicButton.cs:39-65`）：宽 3、高 20（图标高）、左 7.5 右 2.5 的外边距，底 25% 白，填充自下而上。 */
  .volume-display {
    position: relative;
    flex: none;
    width: calc(var(--s1) * 3);
    height: calc(var(--s1) * 20);
    margin: 0 calc(var(--s1) * 2.5) 0 calc(var(--s1) * 7.5);
    border-radius: 999px;
    overflow: hidden;
    background: hsl(0 0% 100% / 0.25);
  }

  .volume-fill {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 0;
    background: var(--text-primary);
  }

  .jukebox-btn {
    padding: 0 calc(var(--s1) * 10);
  }

  /* #50：用户按钮（`ToolbarUserButton.cs:46-91`）。外层内边距 3 + 内容左右各 20（`ToolbarButton.cs:72-108`）。 */
  .user-btn {
    padding: 0 calc(var(--s1) * 23);
  }

  .user-name {
    position: relative;
    margin-right: calc(var(--s1) * 5);
    max-width: calc(var(--s1) * 200);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .user-avatar {
    position: relative;
    flex: none;
    width: calc(var(--s1) * 32);
    height: calc(var(--s1) * 32);
    border-radius: calc(var(--s1) * 4);
    overflow: hidden;
    box-shadow: 0 0 calc(var(--s1) * 4) hsl(0 0% 0% / 0.1);
  }

  /* 连接中：头像压暗，中间一个转圈（官方 `LoadingLayer(dimBackground: true, withBox: false)`）。 */
  .user-avatar-loading {
    position: absolute;
    inset: 0;
    background: hsl(0 0% 0% / 0.5);
  }

  .user-avatar-loading::after {
    content: '';
    position: absolute;
    inset: 25%;
    border: calc(var(--s1) * 2) solid hsl(0 0% 100% / 0.3);
    border-top-color: var(--text-primary);
    border-radius: 50%;
    animation: user-avatar-spin 900ms linear infinite;
  }

  @keyframes user-avatar-spin {
    to {
      rotate: 360deg;
    }
  }

  /* 悬停说明（`ToolbarButton.cs:124-153`）：挂在按钮左下角往右下 (5, 5) 处；右侧组的按钮挂右下角往左下 (−5, 5)，右对齐。
   * 主标题 22 粗体、说明缺省字号 16，带阴影；热键框是暗底圆角 3、12 粗体大写（`HotkeyDisplay.cs:76-107`）。 */
  .toolbar-tooltip {
    position: absolute;
    top: calc(100% + var(--s1) * 5);
    left: calc(var(--s1) * 5);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    opacity: 0;
    pointer-events: none;
    white-space: nowrap;
    color: var(--text-primary);
    text-shadow: 0 calc(var(--s1) * 2) calc(var(--s1) * 4) hsl(0 0% 0% / 0.6);
  }

  .toolbar-tooltip.is-right {
    left: auto;
    right: calc(var(--s1) * 5);
    align-items: flex-end;
  }

  .tooltip-main {
    font-size: calc(var(--s1) * 22);
    font-weight: 700;
    line-height: 1.2;
  }

  .tooltip-sub {
    display: flex;
    align-items: flex-end;
    gap: calc(var(--s1) * 3);
    font-size: calc(var(--s1) * 16);
    line-height: 1.2;
  }

  .hotkey {
    padding: 0 calc(var(--s1) * 5) calc(var(--s1) * 1);
    border-radius: calc(var(--s1) * 3);
    background: var(--ov-background6);
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 12);
    font-weight: 700;
    text-transform: uppercase;
    text-shadow: none;
  }

  /* 官方计数圆：高 16，中心在按钮的 (0.7, 0.25)（`ToolbarNotificationButton.cs:26-29`）。 */
  .badge {
    position: absolute;
    top: 25%;
    left: 70%;
    translate: -50% -50%;
    min-width: calc(var(--s1) * 16);
    height: calc(var(--s1) * 16);
    padding: 0 calc(var(--s1) * 4);
    border-radius: var(--radius-pill);
    background: var(--danger);
    color: var(--gray-50);
    font-size: calc(var(--s1) * 10);
    line-height: calc(var(--s1) * 16);
    text-align: center;
    box-shadow: 0 0 0 calc(var(--s1) * 2) var(--surface-2);
  }

  /* #159 触屏点按目标（`data-touch`，`shell/phoneLayout.ts` 的 `touchTargets`）：每个按钮的可点区域不小于 44 × 44 CSS px，工具栏的观感高度不变（官方 40 单位）。
   * 宽：按钮本身不窄于 44 px。高：`::after` 从按钮顶往下铺到 44 px，伸出工具栏下沿的那一截也归这个按钮（压在屏幕内容之上，偏离登记见 `PRODUCT.md`）。
   * #192：手机（竖屏、横屏）上工具栏本身就是 44 px 高（见下），`::after` 不再伸出；这一条留给触屏平板。 */
  .toolbar[data-touch] .toolbar-btn {
    min-width: 44px;
  }
  .toolbar[data-touch] .toolbar-btn::after {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: max(100%, 44px);
  }

  /* #192 手机壳：触屏手机上工具栏是 44 px 高、再让开顶部安全区（刘海）。官方工具栏 40 单位在手机上只有 33 px，按钮够不到 44 px 的热区；
   * 44 与已有的让位一致：选歌页、漫游台、提示条、模式抽屉都按 `安全区 + max(工具栏高, 44px)` 排在它下面。整条铺满视口宽，不留右侧空当。
   * 触屏上没有滚轮调音量，音乐按钮边上那根音量条（`ToolbarMusicButton` 的滚轮反馈）只剩一根细线，不画。 */
  .toolbar[data-touch][data-phone-layout] {
    height: calc(var(--safe-top) + max(var(--toolbar-height), 44px));
    padding-top: var(--safe-top);
    box-sizing: border-box;
    /* 下沿的分隔线画在 44 px 之内（不占高度）：按钮整整 44 px，下面让位 `安全区 + 44px` 的屏幕不被压住 1 px。 */
    border-bottom: 0;
    box-shadow:
      inset 0 -1px 0 var(--border-default),
      var(--shadow-inset-highlight),
      0 2px 8px hsl(0 0% 0% / 0.35);
  }
  .toolbar[data-touch] .volume-display {
    display: none;
  }

  /* #192 手机竖屏：左边是主菜单与模式胶囊，右边（`margin-left: auto` 的空当之后）是找谱、音乐、用户、全屏、通知、设置。
   * 两组按钮的外层盒子在竖屏上让位（`display: contents`），按钮按 `order` 排；读屏与 Tab 的顺序仍是文档顺序（与桌面同序）。 */
  .toolbar[data-phone-layout='portrait'] .toolbar-group {
    display: contents;
  }
  .toolbar[data-phone-layout='portrait'] .item-home {
    order: 1;
  }
  .toolbar[data-phone-layout='portrait'] .mode-menu-item {
    order: 2;
    flex: 0 1 auto;
    min-width: 44px;
  }
  .toolbar[data-phone-layout='portrait'] .toolbar-spacer {
    order: 3;
    flex: 1 1 0;
    min-width: 0;
  }
  .toolbar[data-phone-layout='portrait'] .item-listing {
    order: 4;
  }
  .toolbar[data-phone-layout='portrait'] .item-jukebox {
    order: 5;
  }
  .toolbar[data-phone-layout='portrait'] .item-user {
    order: 6;
  }
  .toolbar[data-phone-layout='portrait'] .item-fullscreen {
    order: 7;
  }
  /* 渠道项（`channel/hooks.ts` 的 `toolbarItems`）与全屏同序：文档里在全屏之后，所以落在全屏与通知之间。 */
  .toolbar[data-phone-layout='portrait'] .item-channel {
    order: 7;
  }
  .toolbar[data-phone-layout='portrait'] .item-notifications {
    order: 8;
  }
  .toolbar[data-phone-layout='portrait'] .item-settings {
    order: 9;
  }
  .toolbar[data-touch][data-phone-layout='portrait'] .toolbar-btn {
    width: 44px;
    padding-inline: 0;
    justify-content: center;
  }
  .toolbar[data-touch][data-phone-layout='portrait'] .user-btn {
    width: auto;
  }

  /* 全屏钮的字形：四个角标（原创几何），进全屏时角标朝里。描边跟随文字色。 */
  .fullscreen-glyph {
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: square;
  }

  /* #160: arcade group (design section 8). A thin divider between the groups; each group has its own line, the inactive group's
   * line fades out (the official one keeps its place, so returning to it is a fade, not a slide across). */
  .ruleset-line {
    transition: opacity 200ms;
  }
  .ruleset-line.is-faded {
    opacity: 0;
  }
  .mode-group-divider {
    align-self: center;
    flex: none;
    width: 1px;
    height: calc(var(--s1) * 18);
    margin-inline: calc(var(--s1) * 6);
    background: var(--border-default);
  }

  /* #160: phone portrait collapses both mode groups into the menu button (the sheet lists both groups). */
  .mode-menu-item {
    display: none;
  }
  .toolbar[data-phone-layout='portrait'] .mode-menu-item {
    display: flex;
  }
  .toolbar[data-phone-layout='portrait'] .ruleset-selector,
  .toolbar[data-phone-layout='portrait'] .mode-group-divider {
    display: none;
  }
  .mode-menu-btn.is-disabled {
    filter: brightness(0.5);
  }

  /* #192 模式胶囊：当前模式的图标 + 一个向下的小折角，不写名字（竖屏 360–412 px 宽时，其余 44 px 按钮排开后留给胶囊的宽放不下名字，
   * 原先会被截成一两个字母；名字在可访问名称里，竖屏主菜单的模式胶囊与模式抽屉写全名）。底是一块斜切的石墨面（同 `OverlayHeader` 的按钮面），不画圆角胶囊；整颗按钮不窄于 44 px。 */
  .toolbar[data-phone-layout='portrait'] .toolbar-btn.mode-menu-btn {
    width: auto;
    max-width: 100%;
    min-width: 44px;
    gap: 8px;
    padding: 0 12px;
    color: var(--text-primary);
  }
  .toolbar[data-phone-layout='portrait'] .toolbar-btn.mode-menu-btn .btn-bg {
    display: none;
  }
  .mode-pill-face {
    position: absolute;
    inset: 7px 4px;
    background: var(--surface-4);
    transform: var(--shear-skew);
    pointer-events: none;
    transition: background-color var(--duration-fast) var(--ease-out-quint);
  }
  .mode-menu-btn[aria-expanded='true'] .mode-pill-face,
  .mode-menu-btn:active .mode-pill-face {
    background: var(--surface-6);
    transition-duration: 0s;
  }
  .mode-menu-btn .ruleset-icon-wrap {
    flex: none;
    color: var(--accent);
  }
  .mode-pill-caret {
    position: relative;
    flex: none;
    width: 10px;
    height: 6px;
    fill: none;
    stroke: var(--text-secondary);
    stroke-width: 1.6;
  }

  /* 模式抽屉里的列表：两组，组名是小号大写字幕；每一行 52 px 高（至少 44），当前模式前面一根斜切的强调色条、图标与名字用强调色。 */
  .mode-menu {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
  }
  .mode-menu-group {
    display: flex;
    flex-direction: column;
  }
  .mode-menu-caption {
    padding: 0 var(--space-xs) var(--space-2xs);
    color: var(--text-tertiary);
    font-size: var(--font-size-caption2);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .mode-menu-option {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    min-height: 52px;
    padding: 0 var(--space-xs);
    border: 0;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-size-body);
    text-align: left;
    cursor: pointer;
  }
  .mode-menu-option + .mode-menu-option {
    border-top: 1px solid var(--border-subtle);
  }
  .mode-menu-option:active {
    background: var(--surface-3);
  }
  @media (hover: hover) {
    .mode-menu-option:hover {
      background: var(--surface-3);
    }
  }
  .mode-menu-option.is-active {
    color: var(--accent);
    font-weight: var(--font-weight-bold);
  }
  .mode-menu-mark {
    flex: none;
    width: 4px;
    height: 22px;
    background: transparent;
    transform: var(--shear-skew);
  }
  .mode-menu-option.is-active .mode-menu-mark {
    background: var(--accent);
  }
  .mode-menu-icon {
    flex: none;
    width: 22px;
    height: 22px;
  }
  .mode-menu-icon :global(svg) {
    width: 100%;
    height: 100%;
  }
</style>
