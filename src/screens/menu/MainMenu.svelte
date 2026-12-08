<script lang="ts">
  // 05b 号追加票：主菜单屏。spec.md「主菜单/导航/全局壳/首次引导」A 小节（故事 385-395）+
  // 决策地图 Q14「主菜单整体向官方结构收拢」+ draft `12-shell-navigation.md` §2.2 的落地。
  // 版式取自 `design/screen-main-menu.html`/`.tone.md`（05 号票静态稿），数值核心全部下沉到
  // 独立的纯函数模块（已离线单测，见各自文件头引用）：
  //   - 两态状态机 + 闲置收起：`./mainMenuState.ts`（官方 `ButtonSystem`/`GameIdleTracker`）
  //   - kiai 侧翼闪光 + 星幕喷泉触发时机：`./menuKiai.ts`（官方 `MenuSideFlashes`/`KiaiMenuFountains`/`StarFountain`）
  //   - logo 频谱环：`./LogoVisualiser.svelte`/`./logoVisualiser.ts`（官方 `LogoVisualisation`）
  // 本文件只是把它们接起来的命令式外壳 + 布局。
  //
  // 🔴 三条红线（票面）：官方常量/行为一律回参照树核实、不写"合理推断"；不写"怎么错都是绿"的
  // 断言；素材一律自绘。本文件引用的每一个官方数值都能在上面列的纯函数模块里指到源码行号，
  // 这里不重复贴引用。
  import { CHANNEL_CAPS } from '../../channel/platform.ts'
  import { flushSync, onMount, untrack } from 'svelte'
  import { get } from 'svelte/store'
  import { focusedControlHandlesKey, textKeyEventOf } from '../textBoxKeys.ts'
  import { jukebox, type JukeboxTrack } from '../../shell/jukebox.ts'
  // 32c 第一阶段（D109）：浮层打开时屏幕热键不响应（`overlayGate.ts`）。
  import { isOverlayOpen, screenHotkeysEnabled } from '../../shell/overlayGate.ts'
  // 32c 第二阶段 H3：工具栏按钮上的方向键与打字归主菜单（规则在 `screenKeyScope.ts`，见 `isKeyInMenuScope`）。
  import { keyInScreenScope, keyTargetPlaceOf } from '../../shell/screenKeyScope.ts'
  import { setSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  // 修复轮 3 item 2 / 05b 关票修复轮 item 3：从曲库垫底（整库入队、随机起播一首）——只读 storage 层，
  // 不依赖 `SongSelect.svelte` 的 UI 状态，见 `bootstrapJukeboxFromLibrary()` 头注释。
  import { library, type StoredBeatmapSetMeta } from '../../storage/library.ts'
  import { jukeboxTrackForSetMeta } from '../jukeboxTrack.ts'
  // 修复轮 1 item 5（leader 裁定 2026-09-23）：官方默认 `MenuBackgroundSource = Skin`
  // （`OsuConfigManager.cs:195`），`SkinBackground.cs:22` 的 `skin.GetTexture('menu-background')`。
  // 只读调用 `currentSkin`（全站唯一皮肤状态，`src/skin/currentSkin.ts`），不改 `src/skin/**`
  // 任何文件——不做 `MenuBackgroundSource` 设置项、不做谱面/季节背景来源（leader 裁定范围外）。
  import { currentSkin, onSkinChanged } from '../../skin/currentSkin.ts'
  // 05c：喷泉发射音（官方 `KiaiMenuFountains` 持有一个 `StarFountainSounds`）与喷泉粒子贴图（玩家 `.osk` 的 `star2`，只看玩家那一层：主菜单没有谱面皮肤层）。
  import { StarFountainSounds, playMenuFountainSound } from '../../audio/starFountainSounds.ts'
  import { createStarFountainSoundOutput } from '../../audio/starFountainSoundOutput.ts'
  import { FOUNTAIN_STAR_ELEMENT } from '../fountain/fountainTexture.ts'
  import {
    initialMenuState,
    activateLogo,
    collapseMenu,
    recordInteraction,
    checkIdleCollapse,
    nextButtonIndex,
    topLevelHotkey,
    enterPlay,
    returnToLogo,
    logoAction,
    menuButtons,
    buttonVisualState,
    type MenuButtonKind,
    type MenuStage,
    type MenuStateMachine,
  } from './mainMenuState.ts'
  import {
    sideFlashAlpha,
    sideFlashEnvelopeAlpha,
    shouldFlashLeft,
    shouldFlashRight,
    computeBeatIndex,
    analyserPeakAmplitude,
    SIDE_FLASH_BOX_FADE_IN_MS,
    INITIAL_FOUNTAIN_TRIGGER_STATE,
    stepFountainTrigger,
    pickFountainDirection,
    fountainShootTargets,
    FOUNTAIN_X_ANCHOR,
    type FountainTriggerState,
    type FountainDirection,
  } from './menuKiai.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { logoSelectSample, mainMenuEntry, menuButtonTriggerSample, stageChangeSamples } from './menuSounds.ts'
  import MainMenuButton from './MainMenuButton.svelte'
  import StarFountain from './StarFountain.svelte'
  import MenuTipDisplay from './MenuTipDisplay.svelte'
  import MenuUnofficialNotice from './MenuUnofficialNotice.svelte'
  import { ignoreReportedStorageFailure } from '../../storage/kvStore.ts'
  // 05e：logo 是全站唯一的共享层（`../sharedLogo/SharedLogo.svelte`），本屏只登记占位（按钮行里的 `LogoFacade`）并接收它每帧的尺寸。
  import { claimSharedLogo, focusSharedLogo } from '../sharedLogo/logoLayerHost.ts'
  import { handoffClockInjected, handoffNow } from '../sharedLogo/handoffClock.ts'
  import type { LogoFrame } from '../sharedLogo/logoHandoff.ts'
  import type { LogoSlot } from '../sharedLogo/logoSlot.ts'
  import { facadeWidthFor, phoneMenuTextUnit, portraitRowOffsetX, rowOffsetX, MAIN_MENU_LOGO_DIAMETER } from './menuLogoLayout.ts'
  // 117（A-01）：主菜单整屏按官方屏幕层单位等比缩放（`menuUnit.ts` 头注释）；CSS 里用同一个数的 `--u`。
  import { liveMenuUnit, menuBottomReservePx, menuFitForViewport, menuUnit } from './menuUnit.ts'
  import { screenUnits } from '../../design/screenUnits.ts'
  import { deviceProfile } from '../../platform/deviceProfile.ts'
  import { phoneLayout, touchTargets } from '../../shell/phoneLayout.ts'
  // #192 U2：竖屏主菜单的模式胶囊与纵向主入口。
  import Icon from '../../shell/Icon.svelte'
  import PlayModeIcon from '../../arcade/shell/PlayModeIcon.svelte'
  import { playModeLabel } from '../../arcade/shell/playModeLabel.ts'
  import { playMode } from '../../arcade/shell/playModeStore.ts'
  import { ArcadeStrings } from '../../i18n/strings/arcade.ts'
  import { menuExitAt, MENU_EXIT_MS, type MenuExitFrame } from './menuExitTimeline.ts'
  import { menuResumeAt, MENU_RESUME_MS } from './menuResumeTimeline.ts'
  import { metadataText, t } from '../../i18n/index.ts'
  import { MenuStrings } from '../../i18n/strings/menu.ts'
  import { Easing } from '../../storyboard/easing.ts'
  // 50h：视差（官方 `ParallaxContainer`）：背景跟背景栈共用一份（`OsuScreenStack.cs:28-31`），按钮容器 amount 0.01（`MainMenu.cs:145-147`）。
  import { backgroundParallaxContent, menuButtonsParallaxContent } from '../background/parallaxDriver.ts'

  // #159：手机视口。按钮系统（搁板、按钮行、logo）按 `menuFitForViewport` 整体缩放：本屏的 `--u` 换成乘过系数的单位（与 `menuUnit()` 同一个数）；
  // 底部的归属块与提示卡按全局单位排字（`--mm-text-u`，有下限，见 `menuLogoLayout.ts` 的 `phoneMenuTextUnit`），按钮区让出底部元素组的高（`--mm-bottom-reserve`），竖屏上下叠放、横屏分列两侧（见样式里的 `.mm-bottom`）。桌面视口两个变量都不写，版式不变。
  const menuFitNow = $derived(menuFitForViewport($deviceProfile.viewportWidth, $deviceProfile.viewportHeight))
  const globalUnitNow = $derived(screenUnits($deviceProfile.viewportWidth, $deviceProfile.viewportHeight).u)

  /** Initial → TopLevel 的展开时长（`ButtonSystem.cs:493`：`logo.ScaleTo(0.5, 200, In)`，`:496` 同为 200 ms）。 */
  const LOGO_EXPAND_MS = 200
  /** 展开态 logo 的缩放（`ButtonSystem.cs:493`）。 */
  const LOGO_TOP_LEVEL_SCALE = 0.5
  /** TopLevel → Initial 收起：`logo.MoveTo(0.5, 800, OutExpo)`、`ScaleTo(1, 800, OutExpo)`（`ButtonSystem.cs:467-473`）。OutExpo 序号 19。 */
  const LOGO_COLLAPSE_MS = 800
  /** 117（A-16）：收起的 logo 补间排在 `Scheduler.AddDelayed(…, buttonArea.Alpha * 150)` 里（`ButtonSystem.cs:462-475`）；
   *  `buttonArea` 自己的 Alpha 从不改（淡入淡出的是它的 `InternalChild`，`ButtonArea.cs:31-48`、`:75-86`），恒为 1 ⇒ 150 ms。
   *  按钮与搁板不等（它们在 `:441` 的 `BeginDelayedSequence(lastState == Initial ? 150 : 0)` 里，回 Initial 时是 0）。 */
  const LOGO_COLLAPSE_DELAY_MS = 150
  /** 117（A-18）：跑马灯从显示起 4000 ms 开始淡出（`SongTicker.cs:104-106`，推导见 `checkTicker()`）。 */
  const TICKER_FADE_OUT_AT_MS = 4000

  interface Props {
    /** #87：Play 子菜单的 Solo（官方 `OnSolo = loadSongSelect`，`MainMenu.cs:161`、`:486`）：进选歌页。 */
    onSolo: () => void
    /** #87：Play 子菜单的 Roam（本仓新增）：打开漫游浮层，主菜单不换屏。 */
    onRoam: () => void
    onSettings: () => void
    /**
     * 修复轮 3（leader 裁定 2026-09-23 item 1，核实方证伪第 2 轮 #1）：官方设置面板是
     * `OsuFocusedOverlayContainer`（`FocusedOverlayContainer.cs:13-15`）——`RequestsFocus`/
     * `AcceptsFocus` 都恒为 `State.Value === Visible`，打开时用
     * `GetContainingFocusManager().TriggerFocusContention(this)` 抢占式独占输入焦点，背后的
     * `ButtonSystem`（`OnKeyDown`）根本收不到按键事件；`GameIdleTracker.AllowIdle =>
     * inputManager.FocusedDrawable == null`——浮层本身就是那个 `FocusedDrawable`，闲置判定也
     * 因此被挂起。
     *
     * Web 端没有 osu!framework 那套"输入焦点树"，`svelte:window onkeydown` 与
     * `setInterval` 闲置计时器都是全局的，不会因为一个 DOM 覆盖层的存在而自动停摆——这是
     * 核实方证伪第 2 轮 #1 抓到的生产缺陷（Q1/Q2/Q3 三个场景：展开态打开设置仍抢焦点；
     * Initial 态打开设置、焦点在音量滑块上按方向键，滑块不动、背后菜单展开且把焦点抢到
     * 「开始游玩」，回车直接进选歌页而设置浮层还开着；展开态打开设置静置过闲置阈值，背后
     * 菜单收起并把焦点抢到 logo）。
     *
     * 修复轮 4（leader 裁定 2026-09-24 item 1，核实方核实第 3 轮 N1）：设置页不是官方唯一的
     * `OsuFocusedOverlayContainer`——点唱机浮层（`NowPlayingOverlay`）同样是。`App.svelte` 现在
     * 把 `settingsOpen || jukeboxOpen` 折叠成一个布尔值传进来（见其头注释，**不含**通知托盘——
     * 通知托盘不是抢占式聚焦浮层，理由同样写在那份头注释里），本组件不需要、也不应该知道具体是
     * 哪一个浮层开着——只要任意一个开着，所有会改变 `menuState`/抢夺 DOM 焦点的路径（键盘处理、
     * 闲置收起）都一律不处理。舞台外按钮本身被误截的问题是另一层独立防御（`isWithinMenuStage`，
     * 见 `handleStageKeydown` 头注释），两层各自覆盖不同的失效模式：前者挡"浮层已经打开、用户在
     * 浮层内部操作"，后者挡"按键的目标压根不属于本组件的可交互范围"（后者已经足够保护通知托盘
     * 卡片这类渲染在舞台外、但本身不是抢占式浮层的元素）。
     */
    overlayOpen?: boolean
    /**
     * 05e（D319）：离开主菜单进选歌页的退场（官方 `MainMenu.OnSuspending`，`MainMenu.cs:361-380`）。为真时本屏不再接收输入，
     * 按 `menuExitTimeline.ts` 的逐帧值退场（整屏淡出、按钮行左移、按钮收起、侧翼与底部元素淡出），走完（`MENU_EXIT_MS`）后调 `onExited`，
     * 由 `App.svelte` 卸载。logo 不在本屏里（共享层），它跟着按钮行里的占位一起被带着走。
     */
    exiting?: boolean
    onExited?: () => void
    /** 118 A-03：按钮系统状态（挂载时报一次，之后每次变化报一次）。`App.svelte` 据此显隐工具栏（官方 `ButtonSystem.updateLogoState` 里的
     *  `Toolbar.Show / Hide`，`ButtonSystem.cs:462-505`；规则在 `src/shell/toolbarVisibility.ts`）。 */
    onStageChange?: (stage: MenuStage) => void
    /** #192 U2：竖屏主入口的「找谱」：打开现有的谱面列表浮层（与工具栏的谱面列表按钮同一个动作）。没给就不画这一项。 */
    onBrowse?: () => void
    /** #192 U2：竖屏 logo 下的模式胶囊：打开工具栏现有的模式选择菜单。没给时胶囊只显示当前模式，不可点。 */
    onPickMode?: () => void
  }
  // 离线渠道（小红书、Reddit Devvit）：漫游要联网（搜索与下载谱面），按钮不出现。
  const RIGHT_BUTTONS = CHANNEL_CAPS.roam ? (['solo', 'roam', 'play'] as const) : (['solo', 'play'] as const)
  let { onSolo, onRoam, onSettings, overlayOpen = false, exiting = false, onExited, onStageChange, onBrowse, onPickMode }: Props = $props()

  // #192 U2：手机竖屏的主菜单是自己的一套版式（不是把桌面的横排按钮行缩进来）：上部 logo 与模式胶囊，中下部拇指区纵向排四个主入口
  // （漫游 / 单人 / 找谱 / 设置），底部是归属块与提示卡。四个入口调用的是桌面按钮同一组动作（`onRoam` / `onSolo` / `onSettings`，找谱是 `onBrowse`），不另写逻辑。
  // 竖屏没有「只剩 logo」的 Initial 态：入口一直在，所以按钮系统一进来就是 TopLevel（工具栏随之出现，通知、全屏这些入口不用先点 logo），
  // 也不闲置收起、不被 Esc 收起。横屏与桌面照旧走两态。
  const portrait = $derived($phoneLayout === 'portrait')

  // 49x：这一次挂载是不是「从别的屏返回」（官方 `LogoArriving(logo, resuming)`，`MainMenu.cs:278-297`）：第一次到达（Intro 之后，`OnEntering`）为假，之后每次为真
  // （本仓主菜单每次进入都是重新挂载，`App.svelte` 的 `menuInstance`）。返回时按钮系统直接是 TopLevel（`:291`），整屏淡入、按钮行回位、侧翼闪光延后淡入（`:293-296`，
  // 时间轴在 `menuResumeTimeline.ts`）；同一个信号也决定响不响重现音（`onMount`）。只能在这里取一次：`arrive()` 每调一次就记一次到达。
  const resuming = mainMenuEntry.arrive()
  /** #192 U2：竖屏一进来就是 TopLevel（见上面 `portrait` 的注释）。`activateLogo` 只改状态，不响声音。 */
  function portraitStartState(state: MenuStateMachine): MenuStateMachine {
    return state.stage === 'initial' ? activateLogo(state, performance.now()) : state
  }
  let menuState = $state<MenuStateMachine>(
    get(phoneLayout) === 'portrait' ? portraitStartState(initialMenuState(resuming, performance.now())) : initialMenuState(resuming, performance.now()),
  )
  // 运行中转成竖屏（横屏手机转过来）：同样直接展开。
  $effect(() => {
    if (!portrait || exiting) return
    untrack(() => {
      if (menuState.stage === 'initial') menuState = portraitStartState(menuState)
    })
  })
  /** 按钮区展开着（TopLevel 或 #87 的 Play 态）：搁板、logo 缩小、工具栏都按「展开」走（官方 `ButtonArea.cs:53-73`：两态都显示按钮区）。 */
  let expanded = $derived(menuState.stage !== 'initial')
  /** #87：上一次状态变化是不是从 Initial 出来（官方 `ButtonSystem.cs:441`：只有离开 Initial 的那一次延迟 150 ms，TopLevel ⇄ Play 不延迟）。 */
  let leftInitial = $state(true)
  let prevStage: MenuStage = untrack(() => menuState.stage)
  $effect.pre(() => {
    const stage = menuState.stage
    untrack(() => {
      if (stage !== prevStage) leftInitial = prevStage === 'initial'
      prevStage = stage
    })
  })
  $effect(() => {
    const stage = menuState.stage
    untrack(() => onStageChange?.(stage))
  })

  /** 按钮行里 logo 的占位（官方 `LogoFacade`）：宽度每帧跟着共享 logo 的当前尺寸（D308），见 `claimSharedLogo` 那一段。 */
  let facadeEl: HTMLDivElement | null = null
  /** 131：菜单内容层 = 官方屏幕区域（工具栏以下），Initial 态 logo 的屏心就是它的中心。 */
  let contentEl: HTMLDivElement | null = null
  /** #159：按钮区（`.mm-area`）。手机上它的下沿抬到底部元素组之上，Initial 态的 logo 落在它的竖直中心。 */
  let areaEl: HTMLDivElement | null = null
  /** 退场的逐帧值；没在退场时是 null。非响应式：按钮在自己的每帧循环里读它（`MainMenuButton` 的 `getExit`）。 */
  let exitFrame: MenuExitFrame | null = null
  let exitStartMs: number | null = null
  let exitNotified = false
  let exitRaf = 0
  // 进场（49x）与退场共用这三个量：返回挂载时从 `menuResumeAt(0)` 起（整屏 0、按钮行 −800、侧翼 0），其余时候是静止值。
  const resumeStart = menuResumeAt(0)
  let entering = $state(resuming)
  let sideFlashExit = $state(resuming ? resumeStart.sideFlashAlpha : 1)
  let stageOpacity = $state(resuming ? resumeStart.screenAlpha : 1)
  let areaOffsetX = $state(resuming ? resumeStart.buttonRowX : 0)
  /** 135：默认背景的 x（屏幕单位）：返回时从挂起留下的 −50 走回 0（`BackgroundScreen.cs:83-87`，`menuResumeTimeline.ts`）。 */
  let backgroundX = $state(resuming ? resumeStart.backgroundX : 0)
  /** 135：默认背景恒定的放大 `1 + 50 / DrawSize.X × 2`（`BackgroundScreen.cs:49-52`），左右各多出 50 个单位，位移时不露边。DrawSize.X = 舞台宽 / 单位。 */
  let backgroundScale = $state(1)
  let enterRaf = 0
  let bottomScale = $state(1)
  let bottomAlpha = $state(1)
  // 各按钮的 DOM 节点；方向键在 `menuButtons(stage)` 给出的那几个之间移动焦点（`nextButtonIndex`）。
  const buttonEls: Record<MenuButtonKind, HTMLButtonElement | null> = { settings: null, back: null, play: null, solo: null, roam: null }
  function focusButton(kind: MenuButtonKind): void {
    const list = menuButtons(menuState.stage)
    const index = list.indexOf(kind)
    if (index >= 0) focusedIndex = index
    buttonEls[kind]?.focus()
  }
  // 修复轮 4（leader 裁定 2026-09-24 item 1，核实方核实第 3 轮 N1 生产缺陷）：`.menu-stage` 根节点
  // 引用，供 `isWithinMenuStage()` 判断一次按键的真实目标是否属于本组件自己的可交互范围。
  let stageEl: HTMLDivElement | null = null
  let leftFountainRef: { shoot: (direction: FountainDirection) => void } | null = null
  let rightFountainRef: { shoot: (direction: FountainDirection) => void } | null = null

  let leftFlashAlpha = $state(0)
  let rightFlashAlpha = $state(0)
  let isKiai = $state(false)
  // 05e：logo 频谱环的 kiai 脉冲、闪光层、ripple 随 logo 一起搬进共享层（官方这些是 `OsuLogo` 自己的，全局唯一，`OsuLogo.cs:291-348`，
  // 选歌页与过渡屏上也有），见 `../sharedLogo/logoBeat.ts`；本屏只留侧翼闪光与喷泉。

  let tickerVisible = $state(false)
  let tickerTitle = $state('')
  let tickerArtist = $state('')
  // 33：原文标题 / 艺术家，显示时与上面两项一起过 `metadataText()`（「优先显示原始语言元数据」开关）。
  let tickerTitleUnicode = $state('')
  let tickerArtistUnicode = $state('')

  // 修复轮 1 item 5：玩家导入的 .osk 若带 `menu-background.<ext>` 文件就用它，没有就退回本屏
  // 原有的 token 渐变兜底（`.menu-stage` 自身的 `background`，不需要额外代码）。`currentSkin`
  // 是稳定对象引用（见其头注释），`getTextureUrl` 查不到时返回 `null`，语义与官方
  // `skin.GetTexture('menu-background') ?? fallbackTexture` 一致。
  let skinMenuBackgroundUrl = $state<string | null>(currentSkin.getTextureUrl('menu-background'))
  // 05c：喷泉粒子的皮肤贴图。主菜单没有谱面，只看玩家 .osk 那一层（`getUserLayerTexture`）；没有就是 `null`，喷泉画自绘星形。
  let fountainParticleSkin = $state<{ url: string; scale: number } | null>(currentSkin.getUserLayerTexture(FOUNTAIN_STAR_ELEMENT))

  function now(): number {
    return performance.now()
  }

  function recordActivity(): void {
    menuState = recordInteraction(menuState, now())
  }

  /** 44：TopLevel → Initial 时的声音（官方 `ButtonSystem.updateLogoState` 的 swoosh，用户按返回时再加「回到 logo」，见 `menuSounds.ts`）。 */
  function playStageChangeSounds(byUserBack: boolean, from: MenuStage = 'topLevel'): void {
    for (const sample of stageChangeSamples({ from, to: 'initial', byUserBack })) uiSounds.play({ sample, tag: 'menu-stage' })
  }

  function handleActivateLogo(): void {
    // 修复轮 6 item 4（核实第 5 轮 E3(a)）：`MenuLogo.svelte` 的 `handleKeydown` 在 Enter/Space
    // 上直接 `e.preventDefault()` 后调用 `onActivate()`（这里），不经过浏览器原生的"聚焦按钮
    // 按键触发合成 click"路径——`Toolbar.svelte` 拦截点唱机浮层外部点击的那层"捕获阶段 click"
    // 防线（见其头注释）因此拦不住这条键盘直达路径：浮层打开时 Tab/Shift+Tab 到 logo 再按
    // Enter，菜单照样展开。官方浮层 `BlockNonPositionalInput=true`
    // （`OsuFocusedOverlayContainer.cs:26`）——非全局的键盘输入到不了背后的 `ButtonSystem`。
    // 在这个唯一入口挡住，`handleActivatePlay()`/`handleActivateSettings()` 也一并防到
    // （见各自函数头注释）。
    if (overlayOpen || exiting) return
    // #192 U2：竖屏的 logo 没有展开这一步（入口一直在），点它等于点「单人游戏」（桌面上连点两下 logo 也是进选歌页）。
    if (portrait) {
      activatePortrait('solo')
      return
    }
    const action = logoAction(menuState.stage)
    if (action !== 'expand') {
      // 修复轮 1（leader 裁定 2026-09-23 item 1，撤回此前"再点 logo 收起"的裁剪）：官方
      // `onOsuLogo()` 的 TopLevel 分支是 `buttonsTopLevel.First().TriggerClick()`——本项目
      // `buttonsTopLevel` 只有 Play（Settings 不在这个列表，`mainMenuState.ts` 头注释有完整
      // 官方行号引用），因此展开态下再次点击/回车 logo 与点击「开始游玩」走同一条路径。
      // #87：Play 态的分支是 `buttonsPlay.First().TriggerClick()` = Solo（`ButtonSystem.cs:405-407`）。所以 logo 连点两下进选歌页。
      // `activateLogo()` 本身只更新 `lastInteractionMs`，stage 不变。
      menuState = activateLogo(menuState, now())
      if (action === 'play') handleActivatePlay()
      else handleActivateSolo()
      return
    }
    // Initial → TopLevel：官方 `updateLogoState()` 展开转场 200 ms 后触发 `Impact()`，且只在 logo 缩放大于 0.6 时（`ButtonSystem.cs:488-505`）。
    // 05e：这条规则在共享层（`logoLayer.ts` 看到主菜单的状态键从 Initial 变成 TopLevel 时安排 Impact，`logoBeat.ts` 画），本屏只改状态。
    // 并主动把键盘焦点送到「开始游玩」（本项目唯一的真正目的地），与鼠标后续点击到达同一个目标
    // （验收条件 3）。
    // 44：logo 点击音（官方 `OsuLogo.OnClick` 在 `Action` 返回真时响，Initial → TopLevel 才返回真，`OsuLogo.cs:406-411`、`ButtonSystem.cs:397-399`）。
    const logoSample = logoSelectSample('initial')
    if (logoSample) uiSounds.play({ sample: logoSample, tag: 'menu-logo' })
    menuState = activateLogo(menuState, now())
    focusButton('play')
  }

  /** 41：官方 `MainMenu.ReturnToOsuLogo()`（`MainMenu.cs:252`）——首次运行向导弹出前把按钮行收回、只剩 logo（Initial 态）。已经是 Initial 就什么也不做。
   *  与 Esc 收起同一条路径（含把焦点还给 logo，避免焦点留在刚收起的「开始游玩」上）。 */
  export function returnToOsuLogo(): void {
    // #192 U2：竖屏没有 Initial 态，向导直接盖在入口上。
    if (menuState.stage === 'initial' || portrait) return
    playStageChangeSounds(false, menuState.stage)
    menuState = returnToLogo(menuState, now())
    focusedIndex = 0
    returnFocusToLogo()
  }

  let focusedIndex = $state(0)
  // 05f 号票：两个按钮的触发计数（`MainMenuButton` 的 `triggerCount`，每次「触发」+1，按钮据此闪一下）。
  let triggers = $state<Record<MenuButtonKind, number>>({ settings: 0, back: 0, play: 0, solo: 0, roam: 0 })
  /** 276：触发计数 +1 之后当场刷新，按钮的白闪（对 `::after` 调 `animate()`）在下一屏挂上之前就建好。
   *  对伪元素建动画要先把样式算到最新（选歌页里有尺寸容器，样式与布局交错，等于整页排一遍）；不先刷新，它就和下一屏的挂载落在同一次刷新里、排在挂载之后，
   *  在点「开始游戏」的那个点击任务中途替刚挂上的选歌页付 20–30 ms 的样式与布局。先刷新时页面还是干净的，建动画不花什么；仍在同一个任务里起播（官方 `trigger()` 同步置位，`MainMenuButton.cs:291-293`）。 */
  function flashButton(bump: () => void): void {
    bump()
    flushSync()
  }

  function handleActivateSettings(): void {
    // 修复轮 6 item 4：防御性同款判断——见 `handleActivateLogo()` 头注释。`MainMenuButton` 是
    // 原生 `<button>`，Enter/Space 走浏览器合成 click，已经被 `Toolbar.svelte` 的捕获阶段
    // 监听器挡住，这里是双保险，不依赖那一层不出岔子。
    if (overlayOpen || exiting) return
    // 05f 号票：官方 `trigger()`（`MainMenuButton.cs:284-294`）在点击与热键时都会闪一下，所以触发计数在这里 +1。
    if (menuState.stage !== 'topLevel') return // #87：Play 态里设置已 Exploded，不接输入（`MainMenuButton.cs:296`）
    flashButton(() => (triggers.settings += 1))
    // 44：官方 `trigger()` 先播触发样本再调 clickAction（`MainMenuButton.cs:286-289`），没有音高随机、没有节流。
    uiSounds.play({ sample: menuButtonTriggerSample('settings'), tag: 'menu-button-settings' })
    onSettings()
  }
  /** 「开始游玩」：#87 起照官方展开 Play 子菜单（`ButtonSystem.cs:178`：`State = ButtonSystemState.Play`），键盘焦点给 Solo（同进 TopLevel 时焦点给开始游玩）。 */
  function handleActivatePlay(): void {
    if (overlayOpen || exiting) return
    if (menuState.stage !== 'topLevel') return
    flashButton(() => (triggers.play += 1))
    uiSounds.play({ sample: menuButtonTriggerSample('play'), tag: 'menu-button-play' })
    menuState = enterPlay(menuState, now())
    focusButton('solo')
  }

  /** #87：Solo（官方 `OnSolo`，`ButtonSystem.cs:152`）：进选歌页。 */
  function handleActivateSolo(): void {
    if (overlayOpen || exiting || menuState.stage !== 'play') return
    flashButton(() => (triggers.solo += 1))
    uiSounds.play({ sample: menuButtonTriggerSample('solo'), tag: 'menu-button-solo' })
    onSolo()
  }

  /** #87：Roam（本仓新增）：打开漫游浮层；主菜单不换屏，停在 Play 态。 */
  function handleActivateRoam(): void {
    if (overlayOpen || exiting || menuState.stage !== 'play') return
    recordActivity()
    flashButton(() => (triggers.roam += 1))
    uiSounds.play({ sample: menuButtonTriggerSample('roam'), tag: 'menu-button-roam' })
    onRoam()
  }

  /** #87：返回（官方 `backButton`，`ButtonSystem.cs:116-128`；Esc 在 Play 态等于点它，`goBack()` 的 `:370-375`）：回 TopLevel，焦点还给开始游玩。 */
  function handleActivateBack(): void {
    if (overlayOpen || exiting || menuState.stage !== 'play') return
    flashButton(() => (triggers.back += 1))
    uiSounds.play({ sample: menuButtonTriggerSample('back'), tag: 'menu-button-back' })
    menuState = collapseMenu(menuState, now())
    focusButton('play')
  }

  /** #192 U2：竖屏的四个主入口。 */
  type PortraitAction = 'roam' | 'solo' | 'browse' | 'settings'
  /** #192 U2：竖屏主入口。调用的是桌面按钮同一组动作；触发音同桌面对应的按钮（找谱取 Solo 那一档的默认触发音）。不看按钮系统的状态（竖屏上入口一直在）。 */
  function activatePortrait(kind: PortraitAction): void {
    if (overlayOpen || exiting) return
    recordActivity()
    uiSounds.play({ sample: menuButtonTriggerSample(kind === 'browse' ? 'solo' : kind), tag: `menu-portrait-${kind}` })
    if (kind === 'roam') onRoam()
    else if (kind === 'solo') onSolo()
    else if (kind === 'settings') onSettings()
    else onBrowse?.()
  }

  function bindButtonEl(kind: MenuButtonKind): (el: HTMLButtonElement | null) => void {
    return (el) => {
      buttonEls[kind] = el
    }
  }

  function hasFocusedControl(): boolean {
    const active = document.activeElement
    if (!active) return false
    const tag = active.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  }

  /** 修复轮 2（leader 裁定 2026-09-23 item 4）：Esc / 闲置收起把 stage 收回 `initial` 之后，DOM
   *  焦点不能留在刚刚收起、`tabindex=-1` 的「开始游玩」按钮上——原生 `<button>` 即使
   *  `tabindex=-1`，只要它本身仍持有焦点（没被显式挪走），按 Enter/Space 依然会触发它的
   *  `click`（`tabindex=-1` 只影响它能不能被 Tab 键**新**聚焦到，不影响它已经持有的焦点是否
   *  继续响应键盘激活）——不挪焦点等于给了一条绕过两态状态机、直接从 Initial 假装点了 Play
   *  的路径。收起之后把焦点主动送回恒可见/恒可交互的 logo 按钮（`MenuLogo.svelte` 新增的
   *  `focus()` 导出）。 */
  function returnFocusToLogo(): void {
    focusSharedLogo()
  }

  /**
   * 修复轮 2（leader 裁定 2026-09-23 item 4）：官方 `ButtonSystem.OnKeyDown()`
   * （`ButtonSystem.cs:295-316`）——排除 `Repeat`/`Ctrl`/`Shift`/`Alt`/`Super`、F1-F35、媒体键、
   * `Escape`（Escape 走 `GlobalAction.Back`，本文件是 `handleStageKeydown` 里单独的 Esc 分支）之后，
   * `triggerInitialOsuLogo()`（`:283-293`）只在 `State == Initial` 时把 logo 当成被点击——即
   * **任意**不属于上述排除集合的按键，只要当前是 Initial 态，都会展开到 TopLevel。
   * `Key.Tab` 官方没有对应语境（osu!framework 的输入焦点不是 DOM Tab 序），这里额外排除，
   * 不劫持网页标准的 Tab 焦点导航——纯 Web 适配，不是官方行为，因此单独注释而不是混进上面那条
   * 官方引用里。
   */
  function isExpandTriggerKey(e: KeyboardEvent): boolean {
    if (e.repeat || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return false
    if (e.key === 'Escape' || e.key === 'Tab') return false
    if (/^F\d+$/.test(e.key)) return false
    if (e.key.startsWith('Media') || e.key.startsWith('Audio') || e.key.startsWith('Volume')) return false
    return true
  }

  /** 修复轮 3 item 1：事件目标级别的防御性判断——即使 `overlayOpen` 因为某种原因没有传对
   *  （或将来又多出一个本组件不知道的浮层），只要这次按键的真实目标（不是 `document.activeElement`，
   *  是这次事件本身冒泡上来的起点）是一个可编辑/可操作的表单控件，也不该被主菜单截走。
   *  与 `hasFocusedControl()` 的区别：那个函数给闲置计时器用、读的是"此刻谁持有焦点"（轮询语境，
   *  没有正在发生的事件）；这个给 keydown 处理器用、读的是"这次事件的目标"（事件语境，两者在
   *  keydown 场景下通常等价，但事件目标更精确、不依赖轮询时机）。 */
  function isEditableEventTarget(target: EventTarget | null, e: KeyboardEvent): boolean {
    if (!(target instanceof HTMLElement)) return false
    // 特意不包含 BUTTON——主菜单自己的 logo/设置/开始游玩按钮也是 `<button>`，展开态下方向键
    // 在它们之间移动焦点正是靠"目标是本组件自己的按钮"这个前提工作的，不能被这条防御性检查
    // 误伤成"看起来像可操作控件就一律放行"。
    // 43l D181：「焦点控件处理不处理这个键」只有 `textBoxKeys.ts` 的 `focusedControlHandlesKey` 这一份判断
    // （文本框 / 下拉 / 复选框等是控件，按钮、body 不是），此前这里与别处各写一份标签白名单。
    return focusedControlHandlesKey(target, textKeyEventOf(e))
  }

  /**
   * 修复轮 4（leader 裁定 2026-09-24 item 1，核实方核实第 3 轮 N1 生产缺陷）：`isEditableEventTarget`
   * 只排除 INPUT/TEXTAREA/SELECT，工具栏「点唱机」「设置」「通知」三个按钮、点唱机浮层内部的
   * 「播放/暂停」等按钮、通知面板的操作按钮全都是 `<button>`，不落在那条白名单里——它们都渲染
   * 在 `.menu-stage` **之外**（`Toolbar.svelte`/`NotificationTray.svelte` 是 `App.svelte` 里与
   * `<MainMenu>` 平级的兄弟节点），却因为 `svelte:window onkeydown` 是全局监听，一样会被
   * `handleStageKeydown` 截住：Initial 态下任意键展开（`isExpandTriggerKey`）会抢在这些按钮自己
   * 的原生 Enter/Space→click 语义之前 `preventDefault()`，按钮因此打不开、背后主菜单反而展开并
   * 抢走焦点。
   *
   * 修法是判断事件真实目标的几何归属而不是标签名单：只处理目标是 `document.body`（尚未有任何
   * 元素持有焦点时，键盘事件的默认落点，Initial 态"随便按一个键展开"这条路径依赖它）或者落在
   * `.menu-stage` 这棵子树内部（logo/设置/开始游玩三个按钮都在这棵子树里，方向键在它们之间移动
   * 焦点的既有行为不受影响）的按键，舞台外的可聚焦元素一律放行、不 `preventDefault`（工具栏按钮例外，见 `isKeyInMenuScope`）——
   * 不需要为"点唱机浮层""通知面板"这些具体浮层类型各写一条特例，新增的任何浮层只要不挂在
   * `.menu-stage` 内部就自动享有同样的保护。
   */
  function isWithinMenuStage(target: EventTarget | null): boolean {
    // `document.body`/`document` 本身/`null`——尚未有任何元素持有焦点时键盘事件的常见落点
    // （具体是哪一个因浏览器合成事件的路径细节而异，云端实测二者都可能出现），这些情形本身就是
    // "没有任何舞台外的具体元素在截胡"，一律放行，不需要精确匹配到某一个特定引用。
    if (target === document.body || target === document || target == null) return true
    // 目标是别的什么非 Node 值（理论上键盘事件不会发生，防御性放行，不误伤）。
    if (!(target instanceof Node)) return true
    // 只回答「在不在舞台之内」：确实落在 `.menu-stage` 子树之外的节点（工具栏按钮、点唱机浮层内部控件、通知面板……）返回假。
    // `stageEl` 理论上在任何用户交互发生前就已经绑定好，但仍防御性地在它意外为空时选择放行（回退到修复前的行为，而不是让主菜单彻底
    // 哑掉）。工具栏按钮上的方向键与打字要归主菜单，由 `isKeyInMenuScope` 补上（32c 第二阶段 H3）。
    return stageEl?.contains(target) ?? true
  }

  /**
   * 32c 第二阶段 H3（2a 审查裁定 2）：这次按键归不归主菜单的热键。舞台之内（`isWithinMenuStage`）归；工具栏按钮上的按键归，
   * 但按钮自己处理的 Enter、空格交给按钮（浏览器把它们翻译成 click，否则 Initial 态的展开会先 `preventDefault` 掉它们）。
   * 规则与出处在 `shell/screenKeyScope.ts`，选歌页用的是同一个判断。
   */
  function isKeyInMenuScope(e: KeyboardEvent): boolean {
    return keyInScreenScope(keyTargetPlaceOf(e.target, isWithinMenuStage(e.target)), e.key)
  }

  function handleStageKeydown(e: KeyboardEvent): void {
    // 32c 第一阶段（D109）：浮层（设置抽屉、点唱机、通知）打开时，主菜单自己的热键不响应（`overlayGate.ts`）。
    if (!screenHotkeysEnabled()) return
    // 05e：退场期间（D319）本屏不再接收输入（官方 `MainMenu.OnSuspending` 之后屏幕已不是当前屏）。
    if (exiting) return
    // 修复轮 4 item 1：事件目标不属于本组件的作用域（舞台外，工具栏按钮的 Enter、空格除外）——一律不处理，见上面
    // `isWithinMenuStage` 与 `isKeyInMenuScope` 的头注释。这条检查在 `overlayOpen` 之前，因为它本身就与"有没有浮层打开"
    // 无关：舞台外的按钮任何时候按键都不该被主菜单截走。
    if (!isKeyInMenuScope(e)) return
    // 修复轮 3（leader 裁定 2026-09-23 item 1）：浮层（设置页/点唱机浮层）打开时，主菜单
    // 完全不处理键盘——不展开/不收起/不移动焦点，对应官方 `FocusedOverlayContainer` 独占输入
    // 焦点的语义（`overlayOpen` 折叠的是这两者，见 `App.svelte:179`；通知面板不折入，理由见
    // `App.svelte` 该处头注释）。
    if (overlayOpen) return
    if (isEditableEventTarget(e.target, e)) return
    // 348：常驻说明里的链接（`MenuUnofficialNotice.svelte`）上的 Enter 归链接：浏览器把它翻译成点击。与按钮同理（见 `shell/screenKeyScope.ts`，
    // 按钮自己处理的 Enter、空格交给按钮）。不在这里放行的话，Initial 态的展开会先 `preventDefault` 掉它，链接打不开，菜单反而展开。
    // 只放 Enter：`<a>` 不响应空格，空格照旧走主菜单的热键。
    if (e.target instanceof HTMLAnchorElement && e.key === 'Enter') return
    if (e.key === 'Escape') {
      // 118：点唱机浮层改为常驻挂载（收起动画要走完），它的 window 监听器注册得比主菜单早，先收到 Esc、关掉浮层并 `preventDefault()`；
      // 到这里 `overlayOpen` 已经是 false。官方 Back 只被浮层吃掉一次（`OsuFocusedOverlayContainer.OnPressed` 返回 true），所以已被处理过的 Esc 不再收菜单。
      if (e.defaultPrevented) return
      if (menuState.stage === 'play') {
        e.preventDefault()
        handleActivateBack()
        return
      }
      if (menuState.stage === 'topLevel' && !portrait) {
        e.preventDefault()
        playStageChangeSounds(true)
        menuState = collapseMenu(menuState, now())
        focusedIndex = 0
        returnFocusToLogo()
      }
      return
    }
    if (menuState.stage === 'initial') {
      // `e.defaultPrevented` 护栏：logo 按钮自己的 `onkeydown`（`MenuLogo.svelte`）已经处理过
      // Enter/Space 并调用了 `preventDefault()`——keydown 先在事件目标本身触发（target 阶段）、
      // 再冒泡到 `svelte:window`，所以这里能看到它已经被处理过，避免同一次按键把
      // `handleActivateLogo()` 调用两次。
      if (!e.defaultPrevented && isExpandTriggerKey(e)) {
        e.preventDefault()
        handleActivateLogo()
      }
      return
    }
    // 117（A-12）：展开态按钮的字母热键（官方 `MainMenuButton.OnKeyDown`，`MainMenuButton.cs:269-280`；键位 `ButtonSystem.cs:112`、`:178`）。
    // 走与点击同一个入口（`trigger()`：响触发音、闪一下、执行动作，`:284-294`）。
    const hotkey = topLevelHotkey(menuState.stage, e)
    if (hotkey !== null) {
      e.preventDefault()
      recordActivity()
      if (hotkey === 'play') handleActivatePlay()
      else if (hotkey === 'solo') handleActivateSolo()
      else if (hotkey === 'roam' && CHANNEL_CAPS.roam) handleActivateRoam()
      else handleActivateSettings()
      return
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      recordActivity()
      const list = menuButtons(menuState.stage)
      focusedIndex = nextButtonIndex(focusedIndex, e.key === 'ArrowRight' ? 1 : -1, list.length)
      const kind = list[focusedIndex]
      if (kind !== undefined) buttonEls[kind]?.focus()
    }
  }

  /** 左右声道各自独立的振幅——修复轮 2（leader 裁定 2026-09-23 item 2，撤回修复轮 1 的
   *  "频谱字节均值"近似）：官方 `MenuSideFlashes` 用 `ChannelAmplitudes.LeftChannel`/`RightChannel`
   *  ——BASS 给出的**时域峰值电平**，不是频谱平均。`getFloatTimeDomainData()` 读原始波形样本
   *  （-1..1），取绝对值最大者即为峰值，语义上比频谱字节均值更接近官方——理由与算法见
   *  `menuKiai.ts` 的 `analyserPeakAmplitude()` 头注释。两侧翼必须能读到不同的值——
   *  `jukebox.getLeftAnalyser()`/`getRightAnalyser()` 是经 `ChannelSplitterNode` 真正拆开的两路
   *  独立分析器（见 `jukebox.ts` 头注释），不是同一个整体分析器读两次。 */
  let leftTimeDomainBuffer: Float32Array<ArrayBuffer> | null = null
  let rightTimeDomainBuffer: Float32Array<ArrayBuffer> | null = null
  function readLeftAmplitude(): number {
    const analyser = jukebox.getLeftAnalyser()
    if (!leftTimeDomainBuffer || leftTimeDomainBuffer.length !== analyser.fftSize) {
      leftTimeDomainBuffer = new Float32Array(analyser.fftSize)
    }
    analyser.getFloatTimeDomainData(leftTimeDomainBuffer)
    return analyserPeakAmplitude(leftTimeDomainBuffer)
  }
  function readRightAmplitude(): number {
    const analyser = jukebox.getRightAnalyser()
    if (!rightTimeDomainBuffer || rightTimeDomainBuffer.length !== analyser.fftSize) {
      rightTimeDomainBuffer = new Float32Array(analyser.fftSize)
    }
    analyser.getFloatTimeDomainData(rightTimeDomainBuffer)
    return analyserPeakAmplitude(rightTimeDomainBuffer)
  }

  /**
   * 修复轮 3（leader 裁定 2026-09-23 item 2，撤回修复轮 2 只调 `ensurePlaying()` 的做法）：官方
   * `MusicController.EnsurePlayingSomething()`（`MusicController.cs:145-162`）：
   * ```
   * if (CurrentTrack.IsDummyDevice || beatmap.Value.BeatmapSetInfo.DeletePending) {
   *     NextTrack(allowProtectedTracks: true);   // 从曲库挑一首
   * } else if (!IsPlaying) {
   *     Play();
   * }
   * ```
   * `IsDummyDevice`（等价本项目"从没选过任何曲目，`jukebox.currentTrack === null`"）时官方**不是**
   * 原地空操作，而是主动从曲库挑一首。核实方证伪第 2 轮 #2 抓到：刷新页面后点唱机队列是空的
   * （`#queue`/`#currentPos` 是纯内存状态，只有 `SongSelect.svelte` 的 onMount 会填它），此时
   * `jukebox.ensurePlaying()` 读到 `currentTrack` 为 null，直接空操作——「进场自动播放」在这条
   * 真实可达路径（刷新 → 主菜单，从未打开过选歌页）上完全无效。
   *
   * 05b 关票修复轮 item 3（leader 2026-10-04，DEBTS D50）：「挑哪一首」照官方 `NextTrack()` 的语义，
   * 不再固定取 `library.meta` 的第一个集合（那样刷新后进主菜单永远是同一首）：
   *   - `NextTrack` → `next()`（`MusicController.cs:283-288`、`:346-373`）：`Shuffle` 默认开
   *     （`:53` `new BindableBool(true)`）⇒ `getNextRandom(1, …)`（`:375-446`）。候选是全部未删除的集合
   *     （`getBeatmapSets()`，`:459-464`）；只有一个就是它（`:386-387`）；否则此刻没有当前曲目、没有随机
   *     历史，默认算法 `RandomPermutation`（`OsuConfigManager.cs:55`）的「未播过」= 全部候选，
   *     `RNG.Next(count)` 等概率取一个（`:426`）。选中集合后播它的**第一个难度**
   *     （`playableSet.Value.Beatmaps.FirstOrDefault()`，`:363`）。
   *   - 本移植：每个集合（第一个难度）建一条曲目、整库入队，`Math.floor(Math.random() * n)` 等概率起播一首
   *     （≡ `RNG.Next(n)`）。之后的「下一首」/播完接续交给点唱机自己的洗牌（`jukebox.ts` `#shuffled = true`
   *     默认开，故事 406 的「一轮听完前不重复」），这里不另抄一份官方的随机历史。
   *   - 起播位置与循环（#91 起照官方）：`restartTrack()`（`:448-453`）从头放、播完 `onTrackCompleted` → `NextTrack`（`:544-548`），点唱机在主菜单就是这样放整首、
   *     放完接下一首（`jukebox.setSongSelectActive`，`App.svelte` 按屏幕置）；只有选歌页才从预览点起播、放完回预览点（`SongSelect.cs:512-535` `beginLooping`）。
   *     此前这里按 spec 故事 405（「自动从预览时间点播放」）从预览点起播并循环，被所有者 2026-12 的裁定（issue #91）取代。
   *     偏离官方一处：官方片头之后进主菜单、音轨没在跑时（`MainMenu.cs:261-267`）是 `PrepareTrackForPreview(false)` + `Restart()`，从预览点起播一次（不循环）；本站按 #91 从 0 起播。
   * 只读 `library`（raw+meta，storage 层），不依赖 `SongSelect.svelte` 的排序/搜索/隐藏难度过滤等 UI
   * 状态。若之后 `SongSelect` 挂载，它自己的 `$effect` 会用完整列表重新 `setQueue()`，覆盖掉这里的
   * 队列（同一首按 `id` 保留为当前曲目），两者不冲突。
   */
  function trackFor(setMeta: StoredBeatmapSetMeta): JukeboxTrack | null {
    // 取第一个难度、字段搬运与惰性 `load` 体与选歌页共用，每首只放一次、归档不缓存（`jukeboxTrack.ts` 的 `jukeboxTrackForSetMeta`，库变更同步也用它）。
    return jukeboxTrackForSetMeta(setMeta)
  }

  async function bootstrapJukeboxFromLibrary(): Promise<void> {
    // 已经有曲目（播放中或暂停中）——不需要垫底，见上面的头注释。队列这时已经是整座库：选歌页推的是全库（筛选只决定前缀顺序，不裁小，`SongSelect.svelte` 的 `jukeboxQueueRows`），
    // 库变更（导入、下载、删除）由 `jukeboxLibrarySync.ts` 补进 / 拿掉，所以这里不必再恢复。
    if (jukebox.currentTrack) return
    const metas = await library.meta.values()
    const tracks = metas.map(trackFor).filter((t): t is JukeboxTrack => t !== null)
    if (tracks.length === 0) return // 曲库本身是空的——没有可播放的内容，正确地什么都不做。
    if (jukebox.currentTrack) return // 上面这次 await 期间，SongSelect 可能已经先一步填好了队列。
    jukebox.setQueue(tracks)
    // 官方 `RNG.Next(possibleSets.Count)`（`MusicController.cs:426`；只有一个候选时 `:386-387` 直接取它，
    // 这里 n=1 时 `floor(random*1)=0` 同样落在唯一那首）。
    const picked = tracks[Math.floor(Math.random() * tracks.length)]!
    // `setQueue()` 只在"新队列里还能找到旧的当前曲目"时才会保留 `#currentPos`（见其头注释）——
    // 这是一次从零开始的垫底，没有旧曲目可言，`#currentPos` 留在 `-1`，`currentTrack` 仍是
    // `null`。必须显式 `play(picked.id)` 真正选中并起播，不能指望后面再调一次
    // `ensurePlaying()`（无参）就自动生效——那个函数的判断条件本身就包含 `this.currentTrack`
    // 非空，队列非空不等于已经选中了某一首。
    jukebox.play(picked.id)
  }

  /** 垫底 + 启动播放，合并成一步——onMount 与下面的首次手势重试共用同一个入口。
   *  `bootstrapJukeboxFromLibrary()` 自己处理"从零垫底并起播"这一种情况；`ensurePlaying()`
   *  处理"已经有曲目、只是暂停中"这一种情况（两者互不重叠：`currentTrack` 非空时前者直接
   *  提前返回）。 */
  async function attemptAutoplay(): Promise<void> {
    // 偏移向导开着时点唱机是它让出去的（`OffsetWizard.svelte` 挂载时 `jukebox.pause()`，关闭时恢复）：向导里的每一次点击与敲击（window 级的 pointerdown / keydown）
    // 都会走到下面的 `ensurePlaying()`，那是非用户的暂停，`ensurePlaying()` 会把它当成「该续播」叫回来，音乐就压在节拍器上。向导关闭时由它自己恢复。
    if (isOverlayOpen('offsetWizard')) return
    await bootstrapJukeboxFromLibrary()
    jukebox.ensurePlaying()
  }

  onMount(() => {
    // 44：主菜单重现音（官方 `MainMenu.OnResuming`，`MainMenu.cs:388`）：第一次进入（Intro 之后，`OnEntering`）不响，之后每次从别的屏回来响。
    if (resuming) uiSounds.play({ sample: 'menuReappearSwoosh', tag: 'menu-reappear' })
    // 浏览器自动播放限制：`jukebox.resume()` 内部的 `element.play()` 在页面还没有任何真实用户
    // 手势时可能被浏览器拒绝（返回被拒绝的 Promise，`resume()` 已经 `.catch(() => {})` 吞掉，
    // 不会抛到这里，但也不会重试）。下面已有的 `onGestureActivity`（首次真实指针/键盘输入）
    // 里再调一次——`attemptAutoplay()` 本身是幂等的（已经在播/用户主动暂停过时都是空操作），
    // 不会因为重复调用产生副作用，恰好覆盖"首次加载时自动播放被浏览器拦截，第一次真实手势后
    // 再启动"这个场景。
    attemptAutoplay().catch(ignoreReportedStorageFailure)

    // `pointermove` 不是浏览器自动播放策略认可的"用户手势"（且逐帧触发，不适合挂开销），
    // 重试只挂在 `pointerdown`/`keydown`——两者都是浏览器承认的离散手势事件。
    const onActivity = (): void => recordActivity()
    const onGestureActivity = (): void => {
      recordActivity()
      attemptAutoplay().catch(ignoreReportedStorageFailure)
    }
    window.addEventListener('pointermove', onActivity)
    window.addEventListener('pointerdown', onGestureActivity)
    window.addEventListener('keydown', onGestureActivity)

    const idleTimer = setInterval(() => {
      // 修复轮 3 item 1：浮层打开时完全跳过——不计闲置、不收起、不抢焦点。`hasFocusedControl()`
      // 本身在浮层内的控件持有焦点时也会返回 true、间接挂起闲置判定，但 Q3 场景（展开态打开设置、
      // 静置超过阈值）里浮层刚打开、DOM 焦点可能还没落到任何具体控件上（例如只是点了工具栏的
      // 设置按钮，没有紧接着点/Tab 进浮层内部），`hasFocusedControl()` 那条防线单独不够，
      // `overlayOpen` 是这里的主防线。
      if (overlayOpen || exiting || portrait) return
      const from = menuState.stage
      const next = checkIdleCollapse(menuState, now(), hasFocusedControl())
      const justCollapsed = next !== menuState && next.stage === 'initial'
      menuState = next
      if (justCollapsed) {
        playStageChangeSounds(false, from)
        focusedIndex = 0
        returnFocusToLogo()
      }
    }, 200)

    // ---- kiai：侧翼闪光 + 星幕喷泉，共用点唱机的 beatSyncSource（与 beatSync/LogoVisualiser 同源）----
    let lastBeatIndex: number | null = null
    let fountainState: FountainTriggerState = INITIAL_FOUNTAIN_TRIGGER_STATE
    let kiaiRafHandle = 0
    // 05c：发射音，时钟用墙钟（官方挂在菜单屏的框架时钟下；主菜单没有谱面时钟）。
    const fountainSounds = new StarFountainSounds(now, createStarFountainSoundOutput())

    // 修复轮 2 item 1：侧翼闪光包络状态——触发时刻快照 + 每帧用 `sideFlashEnvelopeAlpha` 连续求值
    // （不再是"触发那一刻算一次静态值"）。`-Infinity` 触发时刻意味着"从未触发过"，envelope 在
    // `elapsedMs <= 0` 时恒返回 0，与"从未触发"的视觉语义一致。
    let leftFlashTriggerMs = -Infinity
    let leftFlashTarget = 0
    let leftFlashBeatLength = 0
    let rightFlashTriggerMs = -Infinity
    let rightFlashTarget = 0
    let rightFlashBeatLength = 0

    function kiaiTick(): void {
      const nowMs = now()
      const source = jukebox.beatSyncSource()
      if (source) {
        // 喷泉（`KiaiMenuFountains`，没有 `EarlyActivationMilliseconds`，恒为 0）：未偏移时刻查，
        // `isKiai`（驱动 `.menu-stage.is-kiai`/`data-kiai` 这类"当前是否真的在 kiai"的展示态）
        // 同样取这个未偏移的值——它代表的是"此刻音轨真实的 kiai 状态"这件事本身。
        const fountainEffectPoint = source.controlPoints.effectPointAt(source.trackTimeMs)
        const fountainKiai = fountainEffectPoint.kiaiMode
        isKiai = fountainKiai

        // 修复轮 3（leader 裁定 2026-09-23 item 4，撤回修复轮 2 只偏移 beatIndex 计算、没有
        // 一并偏移 TimingPoint/EffectPoint 查询本身的做法）：官方 `BeatSyncedContainer.Update()`
        // （`:96-107`）连 `TimingPoint`/`EffectPoint` 本身都是用偏移后的 `currentTrackTime`
        // 查出来的，不是先在未偏移时刻查出 `EffectPoint` 再单独偏移 beatIndex 计算——这意味着
        // 在真实 kiai 起点前 65ms 的窗口内，侧翼闪光看到的 `EffectPoint.KiaiMode` 应该已经是
        // `true`（该用 kiai 公式、只闪应闪的一侧），而不是沿用未偏移那份仍是 `false` 的
        // `EffectPoint`（那样会导致 kiai 起点那一拍误用非 kiai 公式、左右同闪）。
        const earlyTrackTimeMs = source.trackTimeMs + SIDE_FLASH_BOX_FADE_IN_MS
        const flashEffectPoint = source.controlPoints.effectPointAt(earlyTrackTimeMs)
        const flashTimingPoint = source.controlPoints.timingPointAt(earlyTrackTimeMs)
        const flashKiai = flashEffectPoint.kiaiMode
        const earlyBeatIndex = computeBeatIndex(earlyTrackTimeMs, flashTimingPoint.time, flashTimingPoint.beatLength)
        if (earlyBeatIndex >= 0 && earlyBeatIndex !== lastBeatIndex) {
          lastBeatIndex = earlyBeatIndex
          if (shouldFlashLeft(earlyBeatIndex, flashKiai, flashTimingPoint.timeSignature)) {
            leftFlashTarget = sideFlashAlpha(readLeftAmplitude(), flashKiai)
            leftFlashTriggerMs = nowMs
            leftFlashBeatLength = flashTimingPoint.beatLength
          }
          if (shouldFlashRight(earlyBeatIndex, flashKiai, flashTimingPoint.timeSignature)) {
            rightFlashTarget = sideFlashAlpha(readRightAmplitude(), flashKiai)
            rightFlashTriggerMs = nowMs
            rightFlashBeatLength = flashTimingPoint.beatLength
          }
          // 05e：官方 `OsuLogo.OnNewBeat()` 在 kiai 拍上让频谱环与闪光层脉冲（`OsuLogo.cs:331-342`）。它们是 logo 自己的演出，
          // 随 logo 搬进了共享层（`../sharedLogo/logoBeat.ts`，用 logo 自己的 60 ms early_activation 判拍），不再在这里算。
        }
        const trigger = stepFountainTrigger(fountainState, fountainKiai, source.trackTimeMs, fountainEffectPoint.time)
        fountainState = trigger.state
        if (trigger.shouldShoot) {
          const direction = pickFountainDirection()
          const targets = fountainShootTargets(direction)
          leftFountainRef?.shoot(targets.left)
          rightFountainRef?.shoot(targets.right)
          // 官方 `KiaiMenuFountains.Shoot`（:84-86）：游戏在后台（窗口没有焦点）时不放发射音，免得吵；`host.IsActive` 在浏览器里的对应物是 `document.hasFocus()`
          // （与 `audioSettingsBridge.ts` 同一口径）。不放的这次也不记入「上一次发射」（见 `playMenuFountainSound`）。
          playMenuFountainSound(fountainSounds, () => document.hasFocus())
        }
      } else {
        // 修复轮 2 item 9（无曲目时 60BPM 默认闪）：官方 `BeatSyncedContainer.Update()` 在
        // `!IsBeatSyncedWithTrack`（时钟未运行/没有曲目）时不是彻底停摆——退回"用本容器自己的
        // 时钟 + `TimingControlPoint.DEFAULT`（`BeatLength=1000ms`=60BPM，`TimeSignature=
        // SimpleQuadruple`=4/4）继续推进拍点"，官方注释原文"we still want to show an idle
        // animation"。这里退化成挂钟时间（`performance.now()`）当"本容器自己的时钟"，锚点取 0
        // （官方那个锚点是容器自身的挂载时刻，任意选一个稳定原点即可，不影响"有节奏地闪"这个
        // 可观察行为）。`isKiai` 恒 false（`DEFAULT` 没有 kiai 段），喷泉不受影响
        // （`stepFountainTrigger` 的 `kiaiNow=false` 永不触发，见其实现）。
        isKiai = false
        const idleBeatIndex = computeBeatIndex(nowMs + SIDE_FLASH_BOX_FADE_IN_MS, 0, 1000)
        if (idleBeatIndex >= 0 && idleBeatIndex !== lastBeatIndex) {
          lastBeatIndex = idleBeatIndex
          if (shouldFlashLeft(idleBeatIndex, false, 4)) {
            leftFlashTarget = sideFlashAlpha(readLeftAmplitude(), false)
            leftFlashTriggerMs = nowMs
            leftFlashBeatLength = 1000
          }
          if (shouldFlashRight(idleBeatIndex, false, 4)) {
            rightFlashTarget = sideFlashAlpha(readRightAmplitude(), false)
            rightFlashTriggerMs = nowMs
            rightFlashBeatLength = 1000
          }
        }
        fountainState = INITIAL_FOUNTAIN_TRIGGER_STATE
      }
      fountainSounds.update()
      // 每帧都用包络函数连续求值——不再只在触发那一刻算一次静态目标值，这是 item 1 的核心修复点。
      leftFlashAlpha = sideFlashEnvelopeAlpha(leftFlashTarget, nowMs - leftFlashTriggerMs, leftFlashBeatLength)
      rightFlashAlpha = sideFlashEnvelopeAlpha(rightFlashTarget, nowMs - rightFlashTriggerMs, rightFlashBeatLength)
      kiaiRafHandle = requestAnimationFrame(kiaiTick)
    }
    kiaiRafHandle = requestAnimationFrame(kiaiTick)

    // ---- 曲名跑马灯：点唱机换曲时更新（官方 SongTicker：`beatmap.BindValueChanged` 触发一次
    //      FadeIn(400)→停留 4000ms→FadeOut(800)）----
    let lastTrackId: string | null = null
    let tickerTimer: ReturnType<typeof setTimeout> | null = null
    function checkTicker(): void {
      const track = jukebox.currentTrack
      if (track && track.id !== lastTrackId) {
        lastTrackId = track.id
        tickerTitle = track.title
        tickerArtist = track.artist ?? ''
        tickerTitleUnicode = track.titleUnicode ?? ''
        tickerArtistUnicode = track.artistUnicode ?? ''
        if (tickerTimer) clearTimeout(tickerTimer)
        tickerVisible = true
        // 117（A-18）：官方 `FadeInFromZero(400).Delay(4000).Then().FadeOut(800)`（`SongTicker.cs:104-106`）：`Delay` 从序列起点算、
        // `Then` 取 max(当前偏移 4000, 已有变换结束 400) ⇒ 4000 ms 开始淡出（此前写成 400 + 4000，晚 400 ms）。
        tickerTimer = setTimeout(() => {
          tickerVisible = false
        }, TICKER_FADE_OUT_AT_MS)
      }
    }
    checkTicker()
    const unsubscribeJukebox = jukebox.subscribe(checkTicker)

    // 修复轮 1 item 5：皮肤内容变化（导入新皮肤/清空）时重新查一次 `menu-background`。
    const unsubscribeSkinChanged = onSkinChanged(() => {
      skinMenuBackgroundUrl = currentSkin.getTextureUrl('menu-background')
      fountainParticleSkin = currentSkin.getUserLayerTexture(FOUNTAIN_STAR_ELEMENT)
    })

    // 测试专用钩子——同本仓一贯惯例（`App.svelte`/`Toolbar.svelte` 的 `window.__ow*`，无条件暴露）。
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owMenuStage?: () => MenuStage }).__owMenuStage = () => menuState.stage
      // 修复轮 1（leader 裁定 2026-09-23 item 2）：`SettingsScreen.svelte` 现在有真实的
      // 「主菜单提示」勾选框了（`data-testid="settings-menu-tips-toggle"`），这个钩子不再是
      // 唯一入口，保留是因为部分既有 e2e（`05b-menu-tips.spec.ts`）用它跳过导航直接切换状态，
      // 调用的仍然是与那枚勾选框完全相同的真实 `setSetting()`。
      ;(window as unknown as { __owSetMenuTips?: (v: boolean) => void }).__owSetMenuTips = (v: boolean) =>
        setSetting(SETTINGS_SCHEMA.menuTips, v)
      // 修复轮 1 item 3 的端到端证据钩子：`sideFlashAlpha` 自带 0.1 的 clamp 下界，全频谱平均值又
      // 天然被"绝大多数 bin 静音"拖得很低——两侧钳到同一个下界时，读 CSS 自定义属性看不出"左右
      // 声道确实各自独立"这件事本身（clamp 之后的输出可能恰好相等，即使 clamp 之前的原始振幅
      // 明显不同）。这个钩子暴露 clamp 之前的原始读数，供 e2e 直接断言两条独立声道的振幅确实不同——
      // 这比看 clamp 后的最终 alpha 更精确地命中"接线对不对"这件事本身。
      ;(window as unknown as { __owMenuChannelAmplitudes?: () => { left: number; right: number } }).__owMenuChannelAmplitudes =
        () => ({ left: readLeftAmplitude(), right: readRightAmplitude() })
      // 修复轮 3 item 3 的端到端证据钩子：让 e2e 能精确对齐"点唱机播到了第几毫秒"与"此刻侧翼闪光
      // 的 --flash-alpha"，不必靠猜测挂钟等待时长去撞一个具体拍点——`null` 代表当前没有可用的
      // beatSyncSource（没有曲目/已停止）。
      ;(window as unknown as { __owMenuTrackTimeMs?: () => number | null }).__owMenuTrackTimeMs = () =>
        jukebox.beatSyncSource()?.trackTimeMs ?? null
      // 同上一行钩子——仅供 e2e 用，见 `jukebox.ts` 的 `seekToMs()` 头注释（缩短 kiai 边界类用例
      // 需要真实等待的时长，避免长真实等待窗口在云端并发负载下被 rAF 停顿撞上小概率错过）。
      ;(window as unknown as { __owMenuSeekTrackMs?: (ms: number) => void }).__owMenuSeekTrackMs = (ms: number) =>
        jukebox.seekToMs(ms)
    }

    return () => {
      window.removeEventListener('pointermove', onActivity)
      window.removeEventListener('pointerdown', onGestureActivity)
      window.removeEventListener('keydown', onGestureActivity)
      clearInterval(idleTimer)
      cancelAnimationFrame(kiaiRafHandle)
      fountainSounds.dispose()
      if (tickerTimer) clearTimeout(tickerTimer)
      unsubscribeJukebox()
      unsubscribeSkinChanged()
      if (__OW_TEST_HOOKS__) {
        delete (window as unknown as { __owMenuStage?: () => string }).__owMenuStage
        delete (window as unknown as { __owSetMenuTips?: (v: boolean) => void }).__owSetMenuTips
        delete (window as unknown as { __owMenuChannelAmplitudes?: unknown }).__owMenuChannelAmplitudes
        delete (window as unknown as { __owMenuTrackTimeMs?: unknown }).__owMenuTrackTimeMs
        delete (window as unknown as { __owMenuSeekTrackMs?: unknown }).__owMenuSeekTrackMs
      }
    }
  })

  // ---- 05e：登记共享 logo 的占位 ----
  // 官方 `ButtonSystem.updateLogoState`（`ButtonSystem.cs:455-525`）：Initial 时 logo 在屏心、scale 1；TopLevel 时 scale 0.5 并追踪 `LogoFacade`
  // （按钮行里的占位）。本屏只报告这两处几何与状态键；Initial ↔ TopLevel 的补间（展开 200 ms In、收起 800 ms OutExpo）、Impact、
  // 与上一屏 / 下一屏的交接都在共享层（`../sharedLogo/logoLayer.ts`）。坐标是视口坐标，层自己换算。
  function rectCentre(el: Element | null): { cx: number; cy: number } | null {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }
  }

  /** #192 U2：竖屏 logo 的占位（上部区块里的正方形）。 */
  let portraitLogoEl = $state<HTMLDivElement | null>(null)
  /** #192 U2：球径占占位边长的比例：外圈的频谱环伸出球外，留出这一圈。 */
  const PORTRAIT_LOGO_BALL_RATIO = 0.78

  /** Initial 态 logo 的位置：屏幕区域的中心；#159 手机上竖直方向取按钮区的中心（底部元素组让出来之后剩下那块的中心），水平不变。 */
  function initialCentre(): { cx: number; cy: number } | null {
    const c = rectCentre(contentEl)
    if (c === null || $phoneLayout === null) return c
    const a = rectCentre(areaEl)
    return a === null ? c : { cx: c.cx, cy: a.cy }
  }

  onMount(() => {
    const slot: LogoSlot = {
      owner: 'menu',
      input: 'click',
      get disabled() {
        return exiting
      },
      get ariaLabel() {
        return t(MenuStrings.logoLabel)
      },
      geometry() {
        // #192 U2：竖屏的 logo 停在上部区块的占位中心，两态同一处、同一大小（缩放取 TopLevel 的 0.5，直径按占位算）。
        if (portrait) {
          const el = portraitLogoEl
          if (!el) return null
          const r = el.getBoundingClientRect()
          if (r.width <= 0 || r.height <= 0) return null
          return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, restScale: LOGO_TOP_LEVEL_SCALE, visualDiameterAtRest: Math.min(r.width, r.height) * PORTRAIT_LOGO_BALL_RATIO }
        }
        // 131：Initial 的屏心是屏幕区域（工具栏以下，`.mm-content`）的中心，不是整个视口的中心（官方 `MoveTo((0.5, 0.5))` 相对 `logoContainer`，`ButtonSystem.cs:473`）。
        const centre = expanded ? rectCentre(facadeEl) : initialCentre()
        if (!centre) return null
        const restScale = expanded ? LOGO_TOP_LEVEL_SCALE : 1
        // 117（A-01）：logo 也在主菜单这一屏的缩放里（官方 `logoContainer` 与屏幕栈同在 `ScreenContainer`，`OsuGame.cs:1108-1117`）。
        // 131：共享 logo 按视口 px 画，所以乘此刻的屏上单位（跟着工具栏比例变），不乘排版单位 `menuUnit()`。
        return { ...centre, restScale, visualDiameterAtRest: MAIN_MENU_LOGO_DIAMETER * liveMenuUnit() * restScale }
      },
      // #87：Play 态的 logo 与 TopLevel 相同（缩小、跟着占位），官方 `updateLogoState` 只区分 Initial 与其余（`ButtonSystem.cs:455-505`）。
      stateKey: () => (menuState.stage === 'initial' ? 'Initial' : 'TopLevel'),
      // 状态键变的这一刻 `expanded` 已经是新状态，所以读到的是「刚进入的那个状态」的补间。
      get stateTween() {
        return expanded
          ? { ms: LOGO_EXPAND_MS, easing: Easing.In }
          : { ms: LOGO_COLLAPSE_MS, easing: Easing.OutExpo, delayMs: LOGO_COLLAPSE_DELAY_MS }
      },
      onActivate: handleActivateLogo,
      // D308：占位宽度每帧跟着 logo 当前的流尺寸（`LogoTrackingContainer.cs:94`：`SizeForFlow × Logo.Scale`；117：`SizeForFlow` 含悬停与按下两层，`OsuLogo.cs:76`）。
      onFrame(frame: LogoFrame, flowScale: number) {
        // 131：`frame.diameter` 是视口 px，占位在舞台的变换里（排版 px），换回排版 px 要除以此刻的舞台缩放（屏上单位 / 排版单位）。
        if (facadeEl) facadeEl.style.width = `${(facadeWidthFor(frame.diameter * flowScale) * menuUnit()) / liveMenuUnit()}px`
      },
    }
    const claim = claimSharedLogo(slot)
    return () => claim.release()
  })

  // ---- 49x：返回进场（官方 `LogoArriving(resuming: true)`，`MainMenu.cs:289-297`）----
  // 只在返回挂载时跑一次：逐帧写 `menuResumeAt` 的三个量，走满 `MENU_RESUME_MS` 后交还给静止值（`entering` 置假，模板不再接管 opacity / transform）。
  // 时钟同退场：可注入的 `handoffNow()`。进场中途开始退场则让位给退场：退场的时间轴从静止值起算，不接进场写到一半的值，
  // 所以进场最初的几十毫秒里点「开始游玩」会有一次几十 px 的按钮行跳变（OutQuint 在 100 ms 时已走完 97%，实际只在这几帧里看得到）；不处理。
  // 135：没注入时钟时用 rAF 的帧时刻、从挂载后的第一帧起算：主菜单常在一个长帧里挂上，`performance.now()` 比这一帧的帧时刻晚几十毫秒，
  // 按它算出的进度与画到屏上的那一帧对不上（第一帧已走了一截、之后又整段落后），500 ms 的 OutExpo 起步段会被拉歪。
  $effect(() => {
    if (!resuming || !entering || exiting) return
    const injected = handoffClockInjected()
    let startMs = injected ? handoffNow() : Number.NaN
    const step = (frameMs?: number): void => {
      let t = 0
      if (injected) t = handoffNow() - startMs
      else if (frameMs !== undefined) {
        if (Number.isNaN(startMs)) startMs = frameMs
        t = frameMs - startMs
      }
      const f = menuResumeAt(t)
      stageOpacity = f.screenAlpha
      areaOffsetX = f.buttonRowX
      sideFlashExit = f.sideFlashAlpha
      backgroundX = f.backgroundX
      if (t >= MENU_RESUME_MS) {
        entering = false
        return
      }
      enterRaf = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(enterRaf)
  })

  // 135：背景放大量跟着舞台宽（排版 px）与排版单位变：resize、工具栏滑动时舞台的排版宽都会变（131 的 `stageFit`）。
  $effect(() => {
    const el = stageEl
    if (!el) return
    const update = (): void => {
      const w = el.clientWidth
      if (w > 0) backgroundScale = 1 + (100 * menuUnit()) / w
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  })

  // ---- 05e：D319 退场 ----
  // `exiting` 变真时开始：逐帧写 `menuExitAt` 的各个量（整屏 alpha、按钮行位移、按钮宽与 alpha、侧翼、底部元素组），走满 `MENU_EXIT_MS` 后通知 App 卸载。
  // 时钟是可注入的 `handoffNow()`（与共享 logo 同一个），所以端到端能把任意一帧定格。
  // 151：没注入时钟时用 rAF 的帧时刻、从退场后的第一帧起算（同上面返回进场，135）：退场那几帧选歌页正在挂载，rAF 回调常常在帧里很晚才跑，
  // 按回调里的 `performance.now()` 算出的进度与画到屏上的那一帧对不上，500 ms 的背景滑出（InOutQuart）逐帧忽前忽后。
  $effect(() => {
    if (!exiting) return
    const injected = handoffClockInjected()
    exitStartMs = injected ? handoffNow() : null
    exitNotified = false
    const step = (frameMs?: number): void => {
      let t = 0
      if (injected) t = handoffNow() - (exitStartMs ?? 0)
      else if (frameMs !== undefined) {
        if (exitStartMs === null) exitStartMs = frameMs
        t = frameMs - exitStartMs
      }
      const f = menuExitAt(t)
      exitFrame = f
      stageOpacity = f.screenAlpha
      areaOffsetX = f.buttonRowX
      sideFlashExit = f.sideFlashAlpha
      bottomScale = f.bottomElementsScale
      bottomAlpha = f.bottomElementsAlpha
      backgroundX = f.backgroundX // 151：默认背景随挂起滑出（`BackgroundScreen.cs:66-70`）
      if (t >= MENU_EXIT_MS) {
        if (!exitNotified) {
          exitNotified = true
          onExited?.()
        }
        return
      }
      exitRaf = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(exitRaf)
  })
</script>

<!-- 键盘处理挂在 `svelte:window` 而不是舞台 div 的 `onkeydown`——与 `App.svelte` 的全局键盘
     处理同一惯例，同时绕开"静态元素挂键盘事件需要 ARIA role"的 a11y 检查（`handleStageKeydown`
     内部已经按 `menuState.stage` 自行判断要不要处理，不需要额外的角色语义）。 -->
<svelte:window onkeydown={handleStageKeydown} />

<div
  class="menu-stage"
  class:is-expanded={expanded}
  class:is-kiai={isKiai}
  data-theme="main-menu"
  data-testid="main-menu"
  data-stage={menuState.stage}
  data-kiai={isKiai}
  data-exiting={exiting}
  bind:this={stageEl}
  inert={exiting}
  data-phone-layout={$phoneLayout ?? undefined}
  style:--u={$phoneLayout !== null ? `${globalUnitNow * menuFitNow}px` : undefined}
  style:--mm-min-text={$touchTargets ? '12px' : undefined}
  style:--mm-text-u={$phoneLayout !== null ? `${phoneMenuTextUnit(globalUnitNow)}px` : undefined}
  style:--mm-bottom-reserve={$phoneLayout !== null ? `${menuBottomReservePx($deviceProfile.viewportWidth, $deviceProfile.viewportHeight)}px` : undefined}
  style:--mm-row-offset="calc(var(--u) * {$phoneLayout === 'portrait' ? portraitRowOffsetX() : rowOffsetX()})"
  style:--mm-expand-delay={leftInitial ? undefined : '0ms'}
  style:opacity={exiting ? stageOpacity : undefined}
  style:--mm-bottom-scale={exiting ? bottomScale : undefined}
  style:--mm-bottom-alpha={exiting ? bottomAlpha : undefined}
>
  <!-- 50h：主菜单的背景（官方 `BackgroundScreenDefault`，在背景屏幕栈里）随背景栈的视差缩放、平移（`OsuScreenStack.cs:28-31`）。
       `.mm-background` 是容器，`.mm-background-content` 每帧写变换；兜底渐变画在内容层上（原先画在 `.menu-stage` 自己身上），皮肤贴图层在它里面。 -->
  <div class="mm-background" aria-hidden="true">
    <div class="mm-background-content" data-testid="menu-background-parallax" data-parallax="background" use:backgroundParallaxContent>
      <!-- 135：背景屏本身（官方 `BackgroundScreenDefault`，在视差容器里面，`OsuScreenStack.cs:28-31`）：恒定放大 + 返回时的 x 位移。 -->
      <div
        class="mm-background-screen"
        data-testid="menu-background-screen"
        style:translate={backgroundX === 0 ? undefined : `calc(var(--u) * ${backgroundX}) 0px`}
        style:scale={backgroundScale}
      >
        {#if skinMenuBackgroundUrl}
          <div
            class="mm-skin-background"
            data-testid="menu-skin-background"
            style:background-image={`url(${skinMenuBackgroundUrl})`}
          ></div>
        {/if}
      </div>
    </div>
  </div>

  <!-- 117（A-04）：返回进场（49x）时淡入的只有菜单的内容，背景不跟着淡。官方背景 `BackgroundScreenDefault` 在独立的背景屏幕栈里
       （`MainMenu.cs:93` `CreateBackground`），`LogoArriving(resuming)` 的 `this.FadeIn(300, OutQuint)`（`:293`）只作用在主菜单屏自己身上；
       此前整屏（含背景）从 0 淡入，返回的头几帧整屏发黑。退场（D319）仍是整屏淡出：主菜单盖在选歌页上，背景要一起淡掉才露得出选歌页。
       `.mm-content` 只在进场的 300 ms 里有 `opacity`（那时它是一个隔离组；侧翼闪光此时为 0、喷泉不发，加法混合没有可见差别）。 -->
  <div class="mm-content" bind:this={contentEl} style:opacity={entering && !exiting ? stageOpacity : undefined}>
  <!-- 05b 关票修复轮 item 2（leader 2026-10-04）：层次照官方，自下而上
       搁板/按钮 → 侧翼闪光 → 跑马灯 → 喷泉 → 提示条 → logo。
       官方 `MainMenu.cs:141-219` 的 `AddRangeInternal` 按加入顺序叠放（后加的在上）：
       `ButtonSystem`（:150，内含 `ButtonAreaBackground` 搁板与按钮）→ `logoTarget`（:181）→
       `sideFlashes`（:182）→ `songTicker`（:183）→ `KiaiMenuFountains`（:190）→
       `bottomElementsFlow`/`MenuTipDisplay`（:191/:200）；osu! logo 本体**不在屏幕里**，画在
       `OsuGame.cs:1117` 的 `logoContainer`——屏幕栈（:1116）之上，所以盖过整个主菜单。
       按钮行里只留一个与 logo 等大的占位（官方 `ButtonSystem` 的 `LogoFacade`，`ButtonSystem.cs:134/137`
       `Flow.CentreTarget = LogoFacade`：按钮围着它排，logo 追踪它的位置），logo 自己挂在本舞台最后。
       全部层都用**文档顺序**排，不给 logo 及其祖先 `z-index`：给了就会让 `.menu-logo-wrap` 成为层叠上下文 =
       隔离组，频谱环（`LogoVisualiser.svelte` 的 `plus-lighter`）就只能对组内透明底做加法、不再对舞台加法
       （D28 结案的那条性质，`05b-r11-blend-additive.spec.ts` 主菜单对照组守着它）。唯一的 `z-index` 在
       `.mm-row` 上，理由见其样式注释。 -->
  <!-- 05d 号票第 7 条：官方 `ButtonArea` 的 `InternalChild`（`ButtonArea.cs:31-48`）是一个 `Alpha = 0` 的 `Container`，
       搁板（`ButtonAreaBackground`）与按钮流（`Flow`）都在它里面，`State` 的 setter 对这一个容器 `FadeTo(…, 300)`
       （`:75-86`，`:83`）。`.mm-area` 是它的对应物：整块一起淡入淡出，搁板自己的 `opacity: 0.85` 与按钮不动。
       它自己不画任何东西、不改版面（`inset: 0` 与原来两个兄弟节点共用的包含块同尺寸）。 -->
  <!-- 50h：`.mm-area` 也是官方按钮容器 `buttonsContainer`（`ParallaxContainer { ParallaxAmount = 0.01f }`，`MainMenu.cs:145-147`）本身：
       退场 / 返回时移动的是它（`:294`、`:368`），视差作用在它里面的内容层 `.mm-parallax` 上。展开态 logo 追踪按钮行里的占位，所以跟着一起动。 -->
  <!-- 117（A-01）：退场 / 返回的按钮行位移 −800 是官方屏幕单位（`MainMenu.cs:368` 的 `buttonsContainer.MoveTo(-800, …)`），乘 `--u`。 -->
  <div class="mm-area" bind:this={areaEl} style:transform={exiting || entering ? `translateX(calc(var(--u) * ${areaOffsetX}))` : undefined}>
    <div class="mm-parallax" data-testid="menu-buttons-parallax" data-parallax="menu-buttons" use:menuButtonsParallaxContent>
    <div class="mm-band" aria-hidden="true"></div>

    <!-- #87：按钮行照官方 `buttonArea` 的次序：`Settings, Back, [logo], Solo, Roam, Play`（`ButtonSystem.cs:110-135`、`:186-191`；Roam 占官方 Multi 的位置）。
         左右各一个弹性行贴着 logo 占位排（官方 `FlowContainerWithOrigin`，`CentreTarget = LogoFacade`）；收起的按钮宽 0、不占位，Exploded 的按钮在各自一侧的最外头。 -->
    <div class="mm-row">
      <div class="mm-side mm-side-left">
        {#each ['settings', 'back'] as const as kind (kind)}
          <MainMenuButton
            {kind}
            side="left"
            label={t(MenuStrings[kind])}
            state={buttonVisualState(kind, menuState.stage)}
            delayExpand={leftInitial}
            onActivate={kind === 'settings' ? handleActivateSettings : handleActivateBack}
            bindEl={bindButtonEl(kind)}
            triggerCount={triggers[kind]}
            getBeatSyncSource={() => jukebox.beatSyncSource()}
            getExit={() => exitFrame}
          />
        {/each}
      </div>

      <!-- 官方 `LogoFacade` 的对应物：只占位、不画任何东西。D308：宽度每帧跟着共享 logo 当前的尺寸（`LogoTrackingContainer.cs:94`
           `facade.SetSize(SizeForFlow * Logo.Scale.X)`，再乘 `ButtonSystem.cs:134` 的 0.74），由本屏登记占位时的 `onFrame` 写进来
           （`facadeWidthFor`，`menuLogoLayout.ts`）。展开态按钮的内端因此藏在 logo 底下，不再露出色带。 -->
      <div
        class="mm-logo-facade"
        bind:this={facadeEl}
        style:width="calc(var(--u) * {facadeWidthFor(MAIN_MENU_LOGO_DIAMETER)})"
        aria-hidden="true"
        data-testid="menu-logo-facade"
      ></div>

      <div class="mm-side mm-side-right">
        {#each RIGHT_BUTTONS as kind (kind)}
          <MainMenuButton
            {kind}
            side="right"
            label={t(MenuStrings[kind])}
            state={buttonVisualState(kind, menuState.stage)}
            delayExpand={leftInitial}
            onActivate={kind === 'solo' ? handleActivateSolo : kind === 'roam' ? handleActivateRoam : handleActivatePlay}
            bindEl={bindButtonEl(kind)}
            triggerCount={triggers[kind]}
            getBeatSyncSource={() => jukebox.beatSyncSource()}
            getExit={() => exitFrame}
          />
        {/each}
      </div>
    </div>
    </div>
  </div>

  <!-- D319：侧翼闪光在退场时 64 ms OutQuint 淡出（`MainMenu.cs:370`），`sideFlashExit` 是那一段的乘数（平时 1）。 -->
  <div
    class="mm-flash mm-flash-left"
    aria-hidden="true"
    data-testid="menu-flash-left"
    style:--flash-alpha={leftFlashAlpha * sideFlashExit}
  ></div>
  <div
    class="mm-flash mm-flash-right"
    aria-hidden="true"
    data-testid="menu-flash-right"
    style:--flash-alpha={rightFlashAlpha * sideFlashExit}
  ></div>

  <div class="mm-ticker" class:is-visible={tickerVisible} data-testid="menu-ticker">
    <div class="mm-ticker-title">{metadataText(tickerTitle, tickerTitleUnicode)}</div>
    {#if tickerArtist}
      <div class="mm-ticker-artist">{metadataText(tickerArtist, tickerArtistUnicode)}</div>
    {/if}
  </div>

  <div class="mm-fountain-anchor mm-fountain-anchor-left" style:left="calc(var(--u) * {FOUNTAIN_X_ANCHOR})">
    <!-- 修复轮 2（leader 裁定 2026-09-23 item 6）：官方 `StarFountainSpewer() : this(240)`
         （`StarFountain.cs`）× `ShootDuration=800ms` ≈ 192 颗/次喷发（`perSecond * ShootDuration
         / 1000`）。组件默认值 60 是面向多个调用方的共用保守值（见 `StarFountain.svelte` 头注释），
         主菜单是官方这个数字唯一对应的场景，这里显式传官方原值。 -->
    <StarFountain bind:this={leftFountainRef} particleCount={192} particleSkin={fountainParticleSkin} unit={menuUnit} />
  </div>
  <div class="mm-fountain-anchor mm-fountain-anchor-right" style:right="calc(var(--u) * {FOUNTAIN_X_ANCHOR})">
    <StarFountain bind:this={rightFountainRef} particleCount={192} particleSkin={fountainParticleSkin} unit={menuUnit} />
  </div>

  {#if portrait}
    <!-- #192 U2：竖屏主菜单（脚本里 `portrait` 的注释）。上部：logo 的占位（共享 logo 停在它中心）与模式胶囊；中下部：四个主入口。
         `.mm-content` 在竖屏是一条纵向弹性盒，这一块吃掉底部元素组之外的高。退场 / 返回时入口跟桌面按钮行一样横移（`areaOffsetX`）。 -->
    <div class="mm-portrait" data-testid="menu-portrait">
      <div class="mm-portrait-hero">
        <div class="mm-portrait-logo" bind:this={portraitLogoEl} aria-hidden="true" data-testid="menu-portrait-logo-slot"></div>
        {#if onPickMode}
          <button
            type="button"
            class="mm-mode-pill"
            onclick={() => {
              if (!overlayOpen && !exiting) onPickMode?.()
            }}
            aria-label={t(ArcadeStrings.modeMenuButton, { mode: playModeLabel($playMode) })}
            aria-haspopup="menu"
            data-testid="menu-mode-pill"
            data-mode={$playMode}
          >
            <span class="mm-mode-pill-face" aria-hidden="true"></span>
            <span class="mm-mode-pill-icon" aria-hidden="true"><PlayModeIcon mode={$playMode} /></span>
            <span class="mm-mode-pill-label">{playModeLabel($playMode)}</span>
            <span class="mm-mode-pill-swap" aria-hidden="true"><Icon name="exchange-alt" /></span>
          </button>
        {:else}
          <p class="mm-mode-pill is-static" data-testid="menu-mode-pill" data-mode={$playMode}>
            <span class="mm-mode-pill-face" aria-hidden="true"></span>
            <span class="mm-mode-pill-icon" aria-hidden="true"><PlayModeIcon mode={$playMode} /></span>
            <span class="mm-mode-pill-label">{playModeLabel($playMode)}</span>
          </p>
        {/if}
      </div>
      <nav
        class="mm-portrait-actions"
        aria-label={t(MenuStrings.portraitActionsLabel)}
        style:transform={exiting || entering ? `translateX(calc(var(--u) * ${areaOffsetX}))` : undefined}
      >
        {#each [['roam', 'random'], ['solo', 'play-circle'], ['browse', 'layer-group'], ['settings', 'cog']] as const as [kind, icon] (kind)}
          {#if (kind !== 'browse' || onBrowse) && (kind !== 'roam' || CHANNEL_CAPS.roam)}
            <button
              type="button"
              class="mm-pbtn"
              class:is-primary={kind === 'roam' || kind === 'solo'}
              data-role={kind}
              data-testid="menu-portrait-{kind}"
              onclick={() => activatePortrait(kind)}
            >
              <span class="mm-pbtn-face" aria-hidden="true"></span>
              <span class="mm-pbtn-icon" aria-hidden="true"><Icon name={icon} /></span>
              <span class="mm-pbtn-label">{t(MenuStrings[kind])}</span>
            </button>
          {/if}
        {/each}
      </nav>
    </div>
  {/if}

  <!-- #159：底部元素组。桌面上它是 `display: contents`（不生成盒子，提示卡与归属块照旧各自绝对定位在 `.mm-content` 里）；
       手机视口里它是一条贴底的弹性盒，竖屏把归属块叠在提示卡上方、横屏分到 logo 两侧，两者不会互相压住。 -->
  <div class="mm-bottom">
    <MenuTipDisplay />
    <!-- 348 / #153：常驻的归属块（左下角，非官方域名下多一块第三方部署提示）。排在按钮行之后，点得到链接；见组件头注释。 -->
    <MenuUnofficialNotice />
  </div>
  </div>
  <!-- 05e：osu! logo 不在本屏里。官方 logo 画在屏幕栈之上的 `logoContainer`（`OsuGame.cs:1117`），本仓是 `App.svelte` 里的共享层
       （`../sharedLogo/SharedLogo.svelte`），在所有屏幕之后，所以仍然盖过整个主菜单。本屏只在按钮行里留 `LogoFacade`（见上面）。 -->
</div>

<style>
  .menu-stage {
    --mm-kiai: 0;
    /* 05d 号票（leader 裁定 2026-10-19，DEBTS D97）：状态从 `Initial` 切出时，按钮区与各按钮的变换推迟 150 ms。
     * 官方 `ButtonSystem.cs:441` `using (buttonArea.BeginDelayedSequence(lastState == ButtonSystemState.Initial ? 150 : 0))`
     * 包住 `buttonArea.ButtonSystemState = state` 与逐按钮的 `b.ButtonSystemState = state`；`updateLogoState(lastState)`
     * 在 `:435`、在 `using`（`:441`）之前 ⇒ logo 不延迟。`BeginDelayedSequence` 第二参数缺省 `recursive = true`
     * （框架 `Transformable.cs:276`），`CompositeDrawable.AddDelay` 把它加给整棵子树（`CompositeDrawable.cs:1284-1296`）
     * ⇒ 搁板（`ButtonAreaBackground` 的 `ScaleTo`）与每个 `MainMenuButton.animateState()` 的 `ResizeTo`/`FadeTo` 一起推迟。
     * 只在这一处声明；`MainMenuButton.svelte` 经 CSS 自定义属性继承拿到（该组件只在本文件里用）。
     *
     * 这是我们保留的偏离（05d 号票「保留的偏离」；对应官方与本产品两态模型的差别，不是漏做）：
     *  1. `buttonArea.FinishTransforms(true)`（`ButtonSystem.cs:439`）：官方在 150 ms 延迟还没走完时又切状态，会先把
     *     所有未完成的变换直接跳到终态，再开始新的一轮。CSS 过渡是「从当前计算值反向走」，没有跳终态这一步；两态模型里
     *     只有在展开后 150 ms 内立刻 Esc（或闲置收起）才碰得到，走的是平滑反向，不是官方的瞬跳。
     *  2. 状态 setter 里立即生效的属性（官方不推迟的那部分，`MainMenuButton.cs:81-83` `IsPresent`、`:296` `HandleNonPositionalInput`、
     *     `ButtonSystem.cs:435` `updateLogoState`、`:443-446` 的 `State` / `ButtonSystemState` 赋值本身）：本产品里对应
     *     `tabindex`、键盘焦点转移、logo 缩放，都在 `expanded` 一变的那一刻生效、不进 `--mm-expand-delay`。
     *  3. 搁板固定的 `opacity: 0.85`（`.mm-band`）：我方观察值。官方 `ButtonAreaBackground` 只设了 `Colour = OsuColour.Gray(50)`
     *     （`ButtonArea.cs:99-106`），没有单独的透明度；按钮区整块淡入（`.mm-area`）是照官方做的，0.85 与它相乘、不改它。 */
    --mm-expand-delay: 150ms;
    position: relative;
    isolation: isolate;
    /* 05e：`clip` 而不是 `hidden`。侧翼闪光向两侧各伸出 200 px，`hidden` 会让舞台成为可编程滚动的容器（scrollWidth 1480）；
     * 退场的一秒里本屏仍在文档里，任何把焦点或点击目标「滚进视野」的动作（实测：自动化点击「开始游玩」）都会把整屏平移 200 px。
     * `clip` 裁得一样，但不是滚动容器。 */
    overflow: clip;
    width: 100%;
    /* 131：高随屏幕舞台的排版盒（宽度受限的窄屏上，工具栏收起时排版盒比视口高，见 `stageFit`）；舞台平时至少满视口高。 */
    height: 100%;
  }
  .menu-stage.is-kiai {
    --mm-kiai: 1;
  }

  /* 50h：背景的视差容器（铺满舞台）与内容层。兜底渐变从 `.menu-stage` 自身挪到内容层上，跟皮肤贴图一起被视差缩放、平移
   * （官方默认背景同在背景屏幕栈里，`OsuScreenStack.cs:28-31`）。变换由 `parallaxDriver.ts` 每帧写在行内，缺省 `transform-origin` 即中心；
   * `will-change` 让它单独成层，逐帧改变换只走合成、不重绘整屏渐变。
   * 131：容器是屏幕区域（工具栏以下，与 `.mm-content` 同一块）：官方背景屏幕栈在 `OsuScreenStack` 里，整个屏幕栈在 `ScreenOffsetContainer` 里
   * （`OsuGame.cs:1103-1115`，顶部内边距 = `toolbarOffset`，`:1722`），所以视差的中心与尺寸、135 的放大都按这块区域算。
   * 工具栏收起时它就是整屏；全显时工具栏（不透明）盖着的那一条没有背景，与官方相同。舞台变换下顶部那一条映射到工具栏后面或视口之外。 */
  .mm-background {
    position: absolute;
    inset: var(--toolbar-height) 0 0 0;
  }
  .mm-background-content {
    position: absolute;
    inset: 0;
    will-change: transform;
  }
  /* 135：背景屏（官方 `BackgroundScreen`，`Anchor/Origin = Centre`）：兜底渐变画在这一层，放大与 x 位移写在行内（`scale` / `translate`，绕中心）。 */
  .mm-background-screen {
    position: absolute;
    inset: 0;
    background:
      radial-gradient(120% 90% at 50% 38%, hsl(var(--ov-hue) 22% 16%), transparent 60%),
      linear-gradient(175deg, var(--ov-background4), var(--ov-background6) 70%);
  }

  /* 修复轮 1 item 5：皮肤 `menu-background` 贴图层——铺满背景内容层、置于最底层（内容层自身的
   * token 渐变仍然是没有皮肤背景时的兜底，两者不冲突：这一层只在 `skinMenuBackgroundUrl` 非空时
   * 才会挂载）。 */
  /* 117（A-04）：菜单内容层（背景之外的一切）；只在返回进场时带 `opacity`（模板注释）。
   * 131：它就是官方的屏幕区域——工具栏以下（`ScreenOffsetContainer.Padding.Top = toolbarOffset`，`OsuGame.cs:1722`）。本屏按工具栏全显排，
   * 顶部让出 `--toolbar-height`；工具栏收起或滑动中，屏幕舞台的变换（`App.svelte` 的 `.screen-fit`）把这块区域映射到工具栏实际让出之后的区域上。
   * 搁板、按钮行、侧翼闪光、跑马灯、喷泉、提示条都相对这块区域定位，所以 Initial 态 logo 与按钮行的中心是区域中心。背景仍铺满整个舞台。 */
  .mm-content {
    position: absolute;
    inset: var(--toolbar-height) 0 0 0;
  }

  /* #159：底部元素组（模板注释）。桌面不生成盒子。 */
  .mm-bottom {
    display: contents;
  }
  /* 手机视口：贴底的弹性盒，左右与底边各留 12 个文字单位；里面按全局单位排字（`--u` 换成 `--mm-text-u`，只在这一组里）。 */
  .menu-stage[data-phone-layout] .mm-bottom {
    --u: var(--mm-text-u);
    position: absolute;
    /* #159 安全区：底边的手势条、横屏的刘海让开（`app.css` 根上的 `--safe-*`，没有这类区域的设备上为 0）。 */
    left: calc(var(--u) * 12 + var(--safe-left));
    right: calc(var(--u) * 12 + var(--safe-right));
    bottom: calc(var(--u) * 12 + var(--safe-bottom));
    display: flex;
    gap: calc(var(--u) * 8);
    pointer-events: none;
  }
  .menu-stage[data-phone-layout] .mm-bottom > :global(*) {
    pointer-events: auto;
  }
  /* 竖屏：提示卡在最底，归属块叠在它上方（DOM 里提示卡在前，用 column-reverse）。 */
  .menu-stage[data-phone-layout='portrait'] .mm-bottom {
    flex-direction: column-reverse;
    align-items: stretch;
  }
  /* 横屏：归属块在左、提示卡在右，并排放在底部条里；按钮系统（`.mm-area`）的下沿抬到底部条之上，在剩下的高里居中（缩放系数按这块高算，`menuUnit.ts`）。 */
  .menu-stage[data-phone-layout='landscape'] .mm-bottom {
    flex-direction: row-reverse;
    justify-content: space-between;
    align-items: flex-end;
  }
  /* 手机：按钮区的下沿抬到底部元素组之上（预留高见 `menuLogoLayout.ts` 的 `bottomReserveUnits`）。 */
  .menu-stage[data-phone-layout] .mm-area {
    bottom: var(--mm-bottom-reserve, 0px);
  }

  /* ---- #192 U2：竖屏主菜单 ----------------------------------------------------------------------------------------------------
   * `.mm-content`（工具栏以下的屏幕区域）换成纵向弹性盒：上面是 `.mm-portrait`（吃掉剩下的高），下面是底部元素组（归属块 + 提示卡，按内容高）。
   * 背景、侧翼闪光、跑马灯、喷泉都是绝对定位，不进这条流。桌面的按钮行（`.mm-area`）在竖屏不显示，logo 停在 `.mm-portrait-logo` 的中心。
   * 长度按 CSS px 写（触屏热区按 CSS px 算），不随 `--u` 缩。 */
  .menu-stage[data-phone-layout='portrait'] .mm-area {
    display: none;
  }
  .menu-stage[data-phone-layout='portrait'] .mm-content {
    display: flex;
    flex-direction: column;
  }
  .menu-stage[data-phone-layout='portrait'] .mm-bottom {
    position: relative;
    left: auto;
    right: auto;
    bottom: auto;
    flex: none;
    margin: 0 calc(var(--u) * 12 + var(--safe-right)) calc(var(--u) * 12 + var(--safe-bottom)) calc(var(--u) * 12 + var(--safe-left));
  }
  .mm-portrait {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 18px;
    /* 模式提示条（只在选歌页、漫游台出现）在场时也让开它。 */
    padding: calc(12px + var(--mode-fit-banner-h, 0px)) calc(20px + var(--safe-right)) 18px calc(20px + var(--safe-left));
  }
  /* 上部：logo 占位按剩下的高伸缩（正方形，最大 240），模式胶囊挂在它下面。 */
  .mm-portrait-hero {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .mm-portrait-logo {
    flex: 1 1 0;
    min-height: 72px;
    max-height: 240px;
    max-width: 100%;
    aspect-ratio: 1;
  }

  /* 模式胶囊：斜切的石墨面上放当前模式的图标、名字与「切换」记号；热区高 44。 */
  .mm-mode-pill {
    flex: none;
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    margin: 0;
    padding: 0 18px;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    cursor: pointer;
  }
  .mm-mode-pill.is-static {
    cursor: default;
  }
  .mm-mode-pill-face {
    position: absolute;
    inset: 6px 0;
    z-index: -1;
    background: color-mix(in srgb, var(--surface-2) 88%, transparent);
    border-bottom: 2px solid var(--accent);
    transform: var(--shear-skew);
    transition: background-color var(--duration-fast) var(--ease-out-quint);
  }
  .mm-mode-pill-icon {
    display: inline-grid;
    width: 18px;
    height: 18px;
    color: var(--accent-text);
  }
  .mm-mode-pill-icon :global(svg) {
    width: 100%;
    height: 100%;
  }
  .mm-mode-pill-swap {
    color: var(--text-muted);
    font-size: 0.8em;
  }
  .mm-mode-pill:not(.is-static):active .mm-mode-pill-face {
    background: var(--surface-4);
    transition-duration: 0s;
  }
  .mm-mode-pill:focus-visible {
    outline: none;
  }
  .mm-mode-pill:focus-visible .mm-mode-pill-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  /* 中下部：四个主入口纵向排在拇指区。整列是一块平行四边形：每一行比上一行右移一点（与斜切同向），斜切的面、朝外一侧的色条照桌面主菜单按钮。
   * 漫游、单人是主入口（高 60、字大一档），找谱、设置次之（高 52）。 */
  .mm-portrait-actions {
    flex: none;
    align-self: center;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
    max-width: 400px;
  }
  .mm-pbtn {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    gap: 14px;
    height: 52px;
    margin: 0 24px 0 0;
    padding: 0 24px;
    border: 0;
    background: none;
    color: var(--text-primary);
    font: inherit;
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-semibold);
    text-align: start;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .mm-pbtn:nth-child(2) {
    margin: 0 16px 0 8px;
  }
  .mm-pbtn:nth-child(3) {
    margin: 0 8px 0 16px;
  }
  .mm-pbtn:nth-child(4) {
    margin: 0 0 0 24px;
  }
  .mm-pbtn.is-primary {
    height: 60px;
    font-size: var(--font-size-heading1);
  }
  .mm-pbtn-face {
    position: absolute;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    border-radius: var(--radius-xs);
    background: color-mix(in srgb, var(--surface-2) 92%, transparent);
    box-shadow: 0 0 8px hsl(0 0% 0% / 0.2);
    transform: skewX(calc(var(--shear-angle) * -1));
    transition: background-color var(--duration-fast) var(--ease-out-quint);
  }
  .mm-pbtn-face::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 5px;
    background: var(--text-tertiary);
  }
  .mm-pbtn[data-role='solo'] .mm-pbtn-face::before {
    background: var(--accent);
  }
  .mm-pbtn[data-role='roam'] .mm-pbtn-face::before {
    background: var(--accent-strong);
  }
  .mm-pbtn[data-role='settings'] .mm-pbtn-face::before {
    background: var(--text-muted);
  }
  .mm-pbtn-icon {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 1.25em;
    color: var(--text-secondary);
  }
  .mm-pbtn.is-primary .mm-pbtn-icon {
    color: var(--accent-text);
  }
  .mm-pbtn-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (hover: hover) {
    .mm-pbtn:hover .mm-pbtn-face {
      background: var(--surface-4);
    }
  }
  /* 按下提亮一档，不过渡（手指松开前就要看到）。 */
  .mm-pbtn:active .mm-pbtn-face {
    background: var(--surface-5);
    transition-duration: 0s;
  }
  .mm-pbtn:focus-visible {
    outline: none;
  }
  .mm-pbtn:focus-visible .mm-pbtn-face {
    outline: 2px solid var(--focus-ring);
    outline-offset: -3px;
  }
  /* 矮的竖屏（iPhone SE 一类，高 ≤ 740）：提示卡让位（它是可关的设置项，归属块不让），入口收矮一档，logo 的区块才放得下。 */
  @media (max-height: 740px) {
    .menu-stage[data-phone-layout='portrait'] .mm-bottom > :global(.mm-tip) {
      display: none;
    }
    .mm-portrait {
      gap: 12px;
    }
    .mm-portrait-actions {
      gap: 8px;
    }
    .mm-pbtn,
    .mm-pbtn.is-primary {
      height: 48px;
    }
    .mm-pbtn.is-primary {
      height: 52px;
    }
  }

  .mm-skin-background {
    position: absolute;
    inset: 0;
    z-index: 0;
    background-size: cover;
    background-position: center;
  }

  /* 官方 `ButtonArea.InternalChild`（`ButtonArea.cs:31-48`）：`Alpha = 0`，`State` 的 setter 里 `FadeTo(state == Hidden ? 0 : 1, 300)`
   * （`:75-86`，默认 `Easing.None` = 线性）。该 setter 在 `ButtonSystem.cs:441` 的 `BeginDelayedSequence(lastState == Initial ? 150 : 0)` 里
   * 被调用 ⇒ 离开 Initial（展开）时 0→1 用 300 ms、前面多 150 ms；回 Initial（收起）时 1→0 同样 300 ms、不延迟。
   * 时长 `--duration-fast` = 300 ms（`design/_tokens.css`）。两条规则各写各的过渡：基础规则是收起方向（无延迟），
   * `.is-expanded` 规则是展开方向（带 `--mm-expand-delay`）——CSS 过渡取「变化之后」那一侧的样式，所以延迟只给展开。
   * 原值：按钮与搁板没有整块淡入（搁板只有下面的 `scaleY`，按钮宽度从 0 长出）→ 新值：整块 0→1。 */
  .mm-area {
    position: absolute;
    inset: 0;
    /* 191：始终是层叠上下文。它只在 opacity < 1 时才是；淡入走完（opacity 回到 1）的那一帧失去层叠上下文，Chromium 把这当成布局相关的样式变化
     * （trace：`LayoutInvalidationTracking` 「Style changed」落在 `.mm-area` 与它的 8 个后代上），动画结束在帧开头先把样式弄脏，
     * 每帧最先跑的读取段（`shell/frameReads.ts`）一读几何就当场把这次布局算掉，rAF 里的写入再弄脏它，帧末又一遍——展开头 650 ms 里固定多一遍布局。
     * 里面的 `.mm-parallax`（`will-change: transform`）本来就是层叠上下文，所以绘制次序与像素不变。 */
    isolation: isolate;
    opacity: 0;
    transition: opacity var(--duration-fast) linear;
  }
  .menu-stage.is-expanded .mm-area {
    opacity: 1;
    transition: opacity var(--duration-fast) linear var(--mm-expand-delay);
  }

  /* 50h：按钮容器的视差内容层（`MainMenu.cs:145-147`），与 `.mm-area` 同大；变换由 `parallaxDriver.ts` 每帧写在行内，绕中心。 */
  .mm-parallax {
    position: absolute;
    inset: 0;
    will-change: transform;
  }

  /* 官方 ButtonAreaBackground：展开态下logo/按钮所在的水平"搁板"。 */
  .mm-band {
    position: absolute;
    /* 151：官方 `ButtonAreaBackground` 是 `RelativeSizeAxes = Both`、`Size = (2, 1)`、居中（`ButtonArea.cs:99-106`）：宽是区域的 2 倍，左右各伸出半个区域。
     * 按钮行（`.mm-area`）返回时从 −800 单位回位（`MainMenu.cs:294`），只有区域宽的搁板右端会露出一截缺口；2 倍宽之后与官方露得一样多。
     * 官方是一块纯色（`Colour = OsuColour.Gray(50)`），原来两端 15% 的渐隐在 2 倍宽下本来就落在视口外，改成纯色，位移中右端是与官方一样的硬边。 */
    left: -50%;
    right: -50%;
    top: 50%;
    /* 官方 `ButtonArea.BUTTON_AREA_HEIGHT = 100`（`ButtonArea.cs:25`），屏幕单位（117 A-01）。 */
    height: calc(var(--u) * 100);
    transform: translateY(-50%) scaleY(0);
    transform-origin: center;
    background: var(--surface-5);
    border-top: 1px solid var(--border-strong);
    border-bottom: 1px solid var(--border-strong);
    opacity: 0.85;
    /* 收起（回 Initial）：`ScaleTo((2, 0), 300, InSine)`，不延迟。 */
    transition: transform var(--duration-fast) var(--ease-in-sine);
  }
  /* 展开（离开 Initial）：长出的 400 ms 前面多一段 `--mm-expand-delay`（官方 `ButtonAreaBackground.State` 的
   * `ScaleTo(Vector2.One, 400, OutQuint)` 在 `BeginDelayedSequence(150)` 里，`ButtonArea.cs:123-124`，经 `:71` 的 `buttonAreaBackground.ButtonSystemState = value` 触发）。
   * 收起（回 Initial）用上面的基础规则，不延迟——官方 `lastState == TopLevel` 时延迟为 0。CSS 过渡取
   * 「变化之后」那一侧的样式，所以延迟只写在展开态上，正好对应「只在离开 Initial 时延迟」。 */
  .menu-stage.is-expanded .mm-band {
    transform: translateY(-50%) scaleY(1);
    transition: transform var(--duration-band-grow) var(--ease-out-quint) var(--mm-expand-delay);
  }

  /* `z-index: 0` 让按钮行自成层叠上下文：`MainMenuButton.svelte` 的 `.mm-button` 带 `z-index: 1`，
   * 不圈住的话它会越过下面所有 `z-index: auto` 的层（闪光/跑马灯/喷泉/提示条/logo），文档顺序就排不动它。
   * 圈住之后整行按文档顺序画在搁板之上、闪光之下（官方 `ButtonSystem` 在 `sideFlashes` 之下，见模板注释）。
   * 成组不改任何像素：行内没有 `mix-blend-mode`（按钮只有 `isolation`），组合成与逐个合成结果相同。 */
  .mm-row {
    position: absolute;
    inset: 0;
    z-index: 0;
    /* 05f 号票：按钮围着 logo 占位排（官方 `FlowContainerWithOrigin`，`CentreTarget = LogoFacade`，`ButtonSystem.cs:134/137`）。
     * 三列：设置按钮 | logo 占位 | 开始游玩按钮。两侧列都是 `1fr`，占位列宽固定，于是两侧对称、占位永远在正中，
     * 一个按钮变宽只改它那一侧的列，`MainMenuButton.svelte` 里 `justify-self` 让它朝远离 logo 的方向长。
     * 不悬停、两个按钮都是 140px 时，这个网格与此前的 `justify-content: center` 逐像素相同。 */
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    /* 05e（D308）：整行左移 `WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4)`（`ButtonSystem.cs:72`），数值由 `menuLogoLayout.ts` 的 `rowOffsetX()` 算、
     * 写在 `.menu-stage` 的 `--mm-row-offset` 上。占位在行心，所以展开态 logo 也跟着落在屏心偏左一点。 */
    transform: translateX(var(--mm-row-offset, 0px));
  }
  .mm-logo-facade {
    flex: none;
  }
  /* #87：logo 两侧的按钮行。左侧靠右（贴 logo），右侧靠左；按钮自己 `flex: none`，宽度由脚本 / CSS 按状态给。 */
  .mm-side {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .mm-side-left {
    justify-content: flex-end;
  }
  .mm-side-right {
    justify-content: flex-start;
  }

  /* 官方 `MenuSideFlashes`：box_width=200 * Intensity=2 = 400px。
   * 修复轮 2 item 1：不再靠 CSS `transition` 做攻击/衰减包络——`--flash-alpha` 现在由
   * `MainMenu.svelte` 的 `kiaiTick()` 每帧调用 `sideFlashEnvelopeAlpha()` 连续写入，完整复刻
   * 官方 `FadeTo(...).Then().FadeOut(..., Easing.In)` 的两段包络；留着 CSS `transition` 会让
   * DOM 再对这个已经是"每帧精确值"的数字额外做一次线性插值，反而使实际呈现偏离包络函数本身。 */
  .mm-flash {
    position: absolute;
    top: 0;
    bottom: 0;
    width: calc(var(--u) * 400);
    mix-blend-mode: plus-lighter;
    opacity: var(--flash-alpha, 0);
    pointer-events: none;
  }
  .mm-flash-left {
    left: calc(var(--u) * -200);
    background: linear-gradient(90deg, hsl(var(--accent-h) 85% 68% / 0.55), transparent);
  }
  .mm-flash-right {
    right: calc(var(--u) * -200);
    background: linear-gradient(270deg, hsl(var(--accent-h) 85% 68% / 0.55), transparent);
  }

  .mm-fountain-anchor {
    position: absolute;
    bottom: 0;
    width: 0;
    height: 0;
  }

  .mm-ticker {
    position: absolute;
    /* 修复轮 1（leader 裁定 2026-09-23 item 4，撤回此前"让出一张通知卡高度"的错误诊断）：
     * 官方 `MainMenu.cs` 里 `songTicker = new SongTicker { Anchor = TopRight, Origin = TopRight,
     * Margin = new MarginPadding { Right = 15, Top = 5 } }`——这个 `Top = 5` 是相对"官方屏幕容器"
     * 算的，而官方的屏幕容器本身就在工具栏下方（`ScreenStack` 挂在 `Toolbar` 让出的区域里）。
     * 本项目的 `.menu-stage` 没有对应的让位：`Toolbar.svelte` 是 `position: fixed` 浮在最上层
     * （z-index:50），`.menu-stage` 用的是裸的 `height: 100vh`，从视口 y=0 起铺，此前 `top:
     * var(--space-md)`（约 12px）落在工具栏（`--toolbar-height`=40px）正下方、被工具栏整个盖住——
     * 这才是视觉验证第 3 轮截图里"跑马灯上半截被压住"的真实根因，不是与 `NotificationTray` 的
     * 位置冲突（两者恰好都贴 `TopRight` 只是巧合，真正的 bug 是跑马灯自己的垂直起点算错了）。
     * `right: 15px` 直接照抄官方字面值（这个不依赖工具栏几何，可以照搬）；`top` 换成
     * "工具栏高度 + 5px"，把官方那个相对"工具栏下方屏幕容器"的偏移量换算到本项目"没有屏幕容器
     * 让位、工具栏浮在最上层"的坐标系里。`NotificationTray` 同样贴 TopRight 但 DOM 顺序在
     * `.menu-stage`之后、`z-index:60` 明确更高，两者同时出现时通知天然盖在跑马灯上面——这条不需要
     * 额外代码，只需要截图验证（见视觉验证第 4 轮）。 */
    /* 117（A-01）：边距是屏幕单位（`MainMenu.cs:183-187`）。131：跑马灯在 `.mm-content`（屏幕区域，已在工具栏以下）里，只剩官方的 `Top = 5`。 */
    top: calc(var(--u) * 5);
    right: calc(var(--u) * 15);
    /* 05d 号票（leader 裁定 2026-10-19）：宽度上限去掉，照官方——推翻 43 号票当时的「保留」（DEBTS D57）。
     * 官方 `SongTicker` 是 `AutoSizeAxes = Axes.Both`（`osu.Game/Screens/Menu/SongTicker.cs:32`、
     * 内层文本流同为 `Axes.Both` `:68`），`OsuSpriteText` 单行不折行、没有 `MaxWidth`——长标题向左生长，
     * 只受宿主 `MainMenu.cs:183-187` 的 `Anchor/Origin = TopRight` + `Margin { Right = 15, Top = 5 }` 约束。
     * 原值 `max-width: 280px`（我方独有）→ 新值：不设上限，`width: max-content` + `white-space: nowrap`。
     * 超出舞台左缘的部分被 `.menu-stage` 的 `overflow: hidden` 截掉，与官方「超出屏幕即被裁」同构。 */
    width: max-content;
    white-space: nowrap;
    /* 官方 `FillFlowContainer { Direction = Vertical, Spacing = (0, 3) }`（`SongTicker.cs:66-72`），两个
     * `OsuSpriteText` 都是 `Anchor/Origin = TopRight`（`:75-76`、`:81-82`）⇒ 竖排、靠右对齐。
     * 原值：块内 `text-align: right`、行距由两个块的 line-height 决定 → 新值：flex 竖排 + `align-items: flex-end`。
     * 间距 3 单位：间距刻度（`--space-3xs` 2px / `--space-2xs` 4px）里没有 3px，按 `--space-2xs` 的 3/4 换算
     * （1 单位 = 1px，与刻度注释里「官方 px = rem/16」同一口径）。 */
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: calc(var(--u) * 3);
    /* 行高（05d 号票「第二段的额外要求」，读数见证据 `05d-evidence/`）：原值继承 `line-height: 1.5` → 新值 `1`。
     * 官方 `SpriteText.UseFullGlyphHeight` 缺省 true（框架 `SpriteText.cs:233`），此时 `TextBuilder` 每一行的高度就是字号
     * （`osu.Framework/Text/TextBuilder.cs:191`：`useFontSizeAsHeight ? font.Size : glyph.Height`）⇒ 标题盒高 24、艺术家盒高 16，
     * 两行之间只有 `Spacing = (0, 3)` 的 3 单位（`SongTicker.cs:70`）。继承 1.5 会让盒高变成 36 / 24，
     * 第 1 轮截图读数里两行的视觉间距（标题 descender 底到艺术家大写字母顶）是 12 px，是官方 3 单位的 4 倍。 */
    line-height: 1;
    /* 纯展示：官方 `SongTicker` 没有任何输入处理（`Container` 默认不拦截指针）。`isolation` 让下面 `::before`
     * 的 `z-index: -1` 圈在跑马灯自己的层叠上下文里，不会钻到舞台背景（皮肤背景层 `.mm-skin-background`）后面。 */
    pointer-events: none;
    isolation: isolate;
    /* 淡入淡出缓动：官方 `FadeInFromZero(fade_duration / 2f)` 与 `FadeOut(fade_duration)` 的 `easing` 默认
     * `Easing.None`（框架 `osu.Framework/Graphics/TransformableExtensions.cs:299`、`:307`）= 线性。原值 `ease` → 新值 `linear`；
     * 时长 800 / 400 与 `checkTicker()` 的 `400 + 4000` 不动（票面「计时已核过」）。 */
    opacity: 0;
    transition: opacity 800ms linear;
  }
  .mm-ticker.is-visible {
    opacity: 1;
    transition: opacity 400ms linear;
  }
  /* 官方背衬（`SongTicker.cs:35-65`）：只有阴影，没有卡片、没有边框、没有独立的实心底色。
   *
   * 结构：外层 `Container { Anchor = TopRight, Origin = TopRight, Position = (5, -5), Padding = -5,
   * RelativeSizeAxes = Both }`，里面一个 `CircularContainer { RelativeSizeAxes = Both, Masking = true,
   * EdgeEffect = Shadow }` + 一个 `Alpha = 0` 的 `Box`。文本盒记作 W×H（右上角在宿主右上角）：
   *   外层容器 = 文本盒平移 (+5, -5)，`Padding = -5` 把内容区向四周各撑开 5 ⇒ 胶囊 = [0, W+10] × [-10, H]，
   *   即相对文本盒：左、下与文本盒齐，上、右各多出 10。`CircularContainer.CornerRadius = min(w, h) / 2`
   *   （`CircularContainer.cs`）⇒ 圆角到底的胶囊。这里 `inset: -10px -10px 0 0`（上 右 下 左）+ `border-radius` 取极大值
   *   （CSS 在圆角重叠时按比例缩到 min(w, h) / 2）。
   *
   * EdgeEffect 怎么画（读 `CompositeDrawable.DrawNode.cs:118-140` + `sh_Masking.h`，不是猜的）：
   *   - 效果矩形 = 胶囊向外扩 `Radius = 75`，圆角半径 = r + 75（r = 胶囊自己的圆角）；`BlendRange = Radius = 75`、
   *     `AlphaExponent = 2`、`Hollow` 缺省 false。
   *   - 着色器：d = 到「胶囊缩进 r 之后的脊线」的距离；alpha = A · clamp((r + 75 - d) / 75, 0, 1)²。
   *     即：**胶囊内部（d ≤ r）是均匀的 A**，往外在 75 px 内按线性再平方衰减到 0。A = `Gray(0.04f).Opacity(0.3f)`
   *     （`SongTicker.cs:52`；`Radius = 75` 在 `:50`）= rgb(10.2, 10.2, 10.2) × 0.3。
   *   所以「没有实心底」指的是没有独立的底色元素；胶囊内部那层 0.3 的黑，正是这个阴影自己的内部（`Hollow` 缺省 false，
   *   框架里专门有 `Hollow` 开关就因为缺省会填内部）。内部这层照画（`background`），外部衰减用 `box-shadow` 逼近。
   *
   * 换算：CSS 外阴影不画进自己的 border box，所以内部由 `background` 补 A；外部 `box-shadow: 0 0 B S A`，
   * B = 模糊半径（高斯 σ = B/2），S = spread。官方外部剖面 A·(1 - x/75)²（x = 离胶囊边缘的距离）不是高斯，
   * 取 S、B 做数值拟合：在 230×61 / 140×61 / 520×61 三种胶囊上算整个外部区域的平均绝对误差，S=26、B=40 最小
   * （平均 0.0047，即峰值 0.3 的 1.6%；最大 0.043）。对比直觉值：B=75、S=0 平均 0.034（过糊过淡）；
   * S=37、B=37.5 平均 0.028。方法：逐像素对比官方场与「胶囊 + 高斯卷积」的 CSS 场，脚本随 05d 号票的证据入库。
   * 颜色用 `rgb(10.2 10.2 10.2 / 0.3)`——0.04 × 255 = 10.2，不取整。 */
  .mm-ticker::before {
    content: '';
    position: absolute;
    inset: calc(var(--u) * -10) calc(var(--u) * -10) 0 0;
    z-index: -1;
    border-radius: 9999px;
    background: rgb(10.2 10.2 10.2 / 0.3);
    box-shadow: 0 0 calc(var(--u) * 40) calc(var(--u) * 26) rgb(10.2 10.2 10.2 / 0.3);
  }
  /* 字号：官方标题 `size: 24, Light, italics`、艺术家 `size: 16`（`SongTicker.cs:77`、`:83`），比例 3:2。
   * 原值：标题 `1.1rem`（17.6px）、艺术家 `--font-size-caption1`（14px），比例 1.26 → 新值：
   *   - 117（A-01）起两行都按官方屏幕单位写：标题 24u、艺术家 16u（`--u`，`menuUnit.ts`）。05d 当时用 `--font-size-body`（×1.5）
   *     换算出同样的 24 / 16px，但那不随屏幕缩放；官方字号是 `ScalingContainer` 里的单位，1920×1080 时画出来约 1.33 倍。
   *
   * 斜体（05d 号票「裁定第 3 条订正」，2026-10-19）：原值 `font-style: italic` → 新值 `normal`（Light 直体）。
   * `SongTicker.cs:77` 的调用确实写了 `italics: true`，但 `OsuFont.GetFont` 把它交给 `getItalics()`，后者恒返回 false
   * （`osu.Game/Graphics/OsuFont.cs:96-101`：「right now none of our fonts support italics」）⇒ 官方屏幕上画出来的是
   * `Torus-Light` 直体。读到调用点就当成斜体是错的，要读到被调函数的实现。 */
  .mm-ticker-title {
    font-size: calc(var(--u) * 24);
    font-weight: var(--font-weight-light);
    font-style: normal;
    color: var(--text-primary);
  }
  .mm-ticker-artist {
    font-size: calc(var(--u) * 16);
    color: var(--text-secondary);
  }
  /* 文字阴影（05d 号票第 6 条，leader 2026-10-19 审查追加）：`OsuSpriteText` 的构造函数设 `Shadow = true`
   * （`osu.Game/Graphics/Sprites/OsuSpriteText.cs:17-21`），`SongTicker` 的两行都是 `OsuSpriteText` 且没有改阴影参数 ⇒ 两行都带
   * 框架默认阴影：`shadowColour = (0, 0, 0, 0.2)`、`shadowOffset = (0, 0.06)`（框架 `SpriteText.cs:194`、`:213`），
   * 偏移按 `shadowOffset × Font.Size` 换算（`:508-509`）；阴影就是把每个字形原样再画一遍、平移这个偏移、没有模糊
   * （`SpriteText.DrawNode.cs:66-78`）。
   *   - 偏移：`0 0.06em`（`em` 取本元素字号 ⇒ 标题 24 × 0.06 = 1.44px、艺术家 16 × 0.06 = 0.96px，与官方同一换算）；模糊 0。
   *   - 颜色：官方 `finalShadowColour = shadowColour.MultiplyAlpha(max(R, G, B)²)`（`SpriteText.DrawNode.cs:55-61`，「避免深色文字出现脏阴影」），
   *     官方文字是白色（max = 1）⇒ alpha 恰为 0.2。我方文字色用 token（`--text-primary` / `--text-secondary`，不是纯白），
   *     所以同样按文字色的最大通道平方折算：`0.2 × (max(r, g, b) / 255)²`，用 CSS 相对色语法直接从文字色算，token 变了它自己跟着变。
   *     第一行是不支持相对色 / `pow()` 的浏览器的退路（官方白字下的 0.2）。
   * 全站「每个 `OsuSpriteText` 都带默认阴影」本仓普遍没做，那是另一件事，本票不扩（只给跑马灯这两行）。 */
  .mm-ticker-title,
  .mm-ticker-artist {
    text-shadow: 0 0.06em 0 rgb(0 0 0 / 0.2);
    text-shadow: 0 0.06em 0 rgb(from currentColor 0 0 0 / calc(0.2 * pow(max(r, g, b) / 255, 2)));
  }
</style>
