<script lang="ts">
  // 21b-1 号票：暂停层与失败层共用的游戏内菜单壳（官方 `GameplayMenuOverlay`）。#10 A1 起按官方 `latest-20261126` 的重设计（ppy/osu a39553d、945c002），
  // 下面标 `:行号` 的出处都是该 tag 下的行号；没写文件名的 `DialogButton.cs`、`GameplayMenuOverlay.cs`、`FailOverlay.cs` 同。
  // 只负责画：标题、按钮组、信息文字、遮罩，以及进出各 200 ms 的淡入淡出（缓动 `Easing.In`，即 t²，与 svelte/easing 的 `quadIn`
  // 相同；官方 `DefaultEasingFunction.cs:46-49`）。选中、键盘与返回键在 `Gameplay.svelte` 的 `onGlobalKeydown`，判定在 `gameplayMenu.ts`；
  // 这里不挂任何键盘监听，免得同一个键被两处各处理一次。
  //
  // 按钮外观（16f 范围追加，D239；#10 A1 更新）照官方 `DialogButton`（`osu.Game/Graphics/UserInterface/DialogButton.cs`）：
  // 没有整行灰底，只有中间的斜切色块（圆角 5，`:137`）、白色粗体字、悬停时的斜切渐变光（比色块宽 8%，`:274`）。三个角色色的令牌在 `src/app.css`，取值与官方 hex 写在那边。
  // 对比度的判据与取值见 `src/app.css` 的按钮令牌注释。
  //
  // 三角纹（43n，D297；#10 A1 由 v1 换成 v2，官方 `DialogButton.cs:165-173`）：斜切色块里铺一层 `TrianglesV2`（描边）：`Alpha = 0.1`、`Velocity = 0.7`、`Blending = Additive`、`ClampAxes = Y`，
  // 整层乘按钮色（官方的 `ColourContainer.Colour`，`:149`），所以三角形是按钮色的描边，以 0.1 的不透明度加到色块上；`Shear = -SHEAR` 抵消色块的斜切，三角形保持直立。
  // 色块本身是 `::after`（伪元素装不下子元素，46j 的用例也在读它的计算样式），所以三角纹放在一个与它同几何的真元素 `.tri-block` 里，宽度规则一并镜像；
  // 加色与 0.1 不透明度写在 `.tri-block` 自己身上（它是层叠上下文，里面的混合模式没有底可混），与色块 `::after` 混合。
  //
  // 焦点（裁定 g）：按钮可以 Tab 聚焦，焦点环用全局 `:focus-visible`（46a 的约定，`app.css`）。选中与焦点只有一个值：
  // 方向键、鼠标移动改了选中，焦点跟过去（`$effect`）；Tab 进入某个按钮，选中改成它（`onfocus`）；选中清空时焦点也离开按钮。
  //
  // 选中与悬停（121，C-05）照官方：按钮的 `OnHover` 不改选中（`GameplayMenuOverlay.cs:299`），`OnMouseMove` 才选中（`:301-305`），
  // 鼠标离开该按钮时它取消选中（`DialogButton.cs:258-262` 的 `OnHoverLost` → `NotSelected`，容器随之 `Deselect`，`SelectionCycleFillFlowContainer.cs:78-84`）。
  // 高亮只跟选中走，不跟 `:hover` 走（`DialogButton.cs:264-286` 的 `selectionChanged`），所以同一时刻只有一项亮。
  //
  // 版式（#10 A1，`GameplayMenuOverlay.cs:99-157`）：4 行 Grid——标题（弹性行，居中）、按钮组（自适应高）、信息文字（弹性行，居中）、页脚（自适应高，失败层的保存成绩横栏进这里，`FailOverlay.cs:29`）。
  // 两条弹性行平分剩下的高度，所以标题到按钮的距离不再是常数，高 UI 缩放下菜单不会挤在一起。
  //
  // 焦点圈在对话框里（121，C-11）：本层声明了 `aria-modal`，Tab / Shift+Tab 在对话框内的可聚焦元素之间循环（WAI-ARIA APG 的 Dialog 模式；官方没有 Tab 焦点，没有对应物）。
  import { onMount, untrack, type Snippet } from 'svelte'
  import { fade, type TransitionConfig } from 'svelte/transition'
  import { quadIn } from 'svelte/easing'
  import type { MenuButtonId, MenuButtonSpec } from './gameplayMenu.ts'
  import Triangles from '../shell/Triangles.svelte'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { PauseLoopController } from './gameplayMenuLoop.ts'
  import { t } from '../i18n/index.ts'
  import { GameplayStrings } from '../i18n/strings/gameplay.ts'
  import { stableMenuView, type StableMenuSkin } from './stablePlay/stableMenu.ts'
  import { stableSdPx } from './stablePlay/stablePlayKit.ts'

  interface Props {
    rootTestId: string
    infoTestPrefix: 'pause' | 'fail'
    title: string
    buttons: readonly MenuButtonSpec[]
    selectedIndex: number | null
    retryCount: number
    songProgressPercent: number
    accuracyText: string
    /** 选中某一项；`null` = 取消选中（鼠标离开选中的那一项）。 */
    onSelect: (index: number | null) => void
    onActivate: (id: MenuButtonId) => void
    /** 网格最后一行（页脚，贴着菜单盒底边）的附加内容（失败层的保存成绩横栏，官方 `FailOverlay.cs:29-60` 往基类的 `FooterContent` 里 `Add` 的那个容器）。跟着遮罩一起淡入淡出。 */
    footer?: Snippet
    /** #198「对齐 stable」：玩家导入的 `.osk` 里的铺底与按钮图（`stableLegacyActive` 时由宿主给，`stablePlayKit.ts`）。缺省 = 原生样子。版式见 `stableMenu.ts`。 */
    stableSkin?: StableMenuSkin
  }

  let { rootTestId, infoTestPrefix, title, buttons, selectedIndex, retryCount, songProgressPercent, accuracyText, onSelect, onActivate, footer, stableSkin }: Props =
    $props()

  /** #198：铺底、按钮图与 stable 版式（缺哪张图那一处用原生）。 */
  const stable = $derived(
    stableMenuView(
      stableSkin,
      infoTestPrefix,
      buttons.map((b) => b.id),
    ),
  )

  /** 按钮组的宽（`bind:clientWidth`，只在尺寸变时更新，含左右内边距）：三角纹的数量按色块的面积算，色块闲置时宽 = 按钮宽的 0.8，按钮宽 = 组宽 − 两侧内边距。 */
  let rowWidth = $state(0)
  /** 按钮组的高（`bind:clientHeight`）：一个外层单位的像素数 = 组高 ÷ (80 × 按钮数 + 2 × 间隙数)。三角纹的宽要以单位计（`Triangles` 的约定）。 */
  let rowsHeight = $state(0)
  /** 官方 `button_height = 80`（GameplayMenuOverlay.cs:37），外层单位。 */
  const BUTTON_HEIGHT_UNITS = 80
  /** 官方按钮组两侧的内边距 `Horizontal = 50`（GameplayMenuOverlay.cs:130），外层单位。 */
  const BUTTONS_PADDING_UNITS = 50
  /** 官方按钮之间的间隙 `Spacing = (2)`（GameplayMenuOverlay.cs:133），外层单位。 */
  const BUTTONS_GAP_UNITS = 2
  const unitPx = $derived(
    rowsHeight > 0 && buttons.length > 0 ? rowsHeight / (BUTTON_HEIGHT_UNITS * buttons.length + BUTTONS_GAP_UNITS * (buttons.length - 1)) : 1,
  )
  /** 色块（闲置）的宽，单位：按钮宽的 0.8（`DialogButton.cs:25`）。 */
  const blockWidthUnits = $derived(Math.max(0, (rowWidth / unitPx - 2 * BUTTONS_PADDING_UNITS) * 0.8))

  /** 各按钮的 DOM 节点，下标与 `buttons` 相同。焦点跟随选中时用。 */
  const buttonEls: (HTMLButtonElement | undefined)[] = []

  /** 选中是不是由鼠标移动引起的（`onmousemove` 置真，任何按键置假）：鼠标选中不把焦点交给按钮，键盘选中（方向键、Tab）才交，焦点环只在键盘选中时出现。普通变量：只在 effect 里读，不触发它。 */
  let pointerSelect = false
  /** 哪些按钮被选中过：官方光晕的宽初值是 `idle_width`（0.8），第一次取消选中以后才回到 `idle_width × 1.08`（`DialogButton.cs:100`、`:280`）。 */
  let seen: boolean[] = $state([])

  $effect(() => {
    if (selectedIndex === null) {
      // 取消选中时焦点离开菜单按钮，焦点环不再留在没被选中的那一项上（C-05）。焦点在别处（如失败层的保存钮）时不动。
      const active = document.activeElement
      if (active instanceof HTMLElement && buttonEls.includes(active as HTMLButtonElement)) active.blur()
      return
    }
    seen[selectedIndex] = true
    const el = buttonEls[selectedIndex]
    if (pointerSelect) {
      // 鼠标选中不抢焦点：官方没有焦点环，键盘选中也只是切换选中态（`GameplayMenuOverlay.cs:229-235`）；
      // 上一次输入是键盘时（Esc 暂停），程序聚焦会被判成 `:focus-visible`，鼠标一悬停就冒出环（#10 A1 审查）。
      const active = document.activeElement
      if (active instanceof HTMLElement && buttonEls.includes(active as HTMLButtonElement)) active.blur()
      return
    }
    if (el && document.activeElement !== el) el.focus({ preventScroll: true })
  })

  /** 鼠标离开某一项：它正被选中时取消选中（官方 `OnHoverLost`）；选中的是别的项（比如刚用键盘选的）时不动——官方 `State` 没变就不发 `StateChanged`。 */
  function onButtonLeave(index: number): void {
    if (selectedIndex === index) onSelect(null)
  }

  let rootEl: HTMLDivElement | undefined = $state()
  /** 224：根节点里的内容盒（标题、按钮、信息、附加内容都在里面），退场时钉住它的排版盒并逐帧补偿舞台的变化，见 `freezeBox`。 */
  let boxEl: HTMLDivElement | undefined = $state()
  /** 进出各 200 ms（官方 `GameplayMenuOverlay` 的 `FadeIn` / `FadeOut`，`Easing.In`）。 */
  const MENU_FADE_MS = 200

  /** 任何按键都先把选中交还键盘。要在捕获阶段做：`Gameplay.svelte` 的窗口监听（冒泡阶段）改了选中以后，浏览器在两个监听之间就会清微任务，选中的 effect 马上跑，那时旗标必须已经落下。 */
  function onWindowKeydownCapture(): void {
    pointerSelect = false
  }

  /** C-11：Tab 在对话框里循环。淡出期间（`leaving`）不拦循环，只把 Tab 吞掉：淡出中的菜单不再是内容，焦点不该被 Tab 带进去（原来靠 `inert`）。 */
  function onWindowKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || !rootEl) return
    if (leaving) {
      e.preventDefault()
      return
    }
    const focusables = Array.from(rootEl.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(
      (el) => el.getClientRects().length > 0,
    )
    if (focusables.length === 0) return
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    const inside = active instanceof HTMLElement && rootEl.contains(active)
    if (e.shiftKey && (!inside || active === first)) {
      e.preventDefault()
      last.focus({ preventScroll: true })
    } else if (!e.shiftKey && (!inside || active === last)) {
      e.preventDefault()
      first.focus({ preventScroll: true })
    }
  }

  // 循环底噪（44 段 D，E8；规则与出处在 `gameplayMenuLoop.ts`）：菜单出现时开始循环，消失的淡出开始时收声，窗口焦点变化时按 1000 ms 渐变。
  // 本组件在淡出的 200 ms 里还挂着（`transition:fade|global`），所以消失用 `onoutrostart`，不用卸载；卸载只做兜底的立即停止。
  // 渐变用定时器推进而不是 rAF：标签页在后台时 rAF 整个停掉，循环会停在失焦那一刻的音量上一直响。
  const pauseLoop = new PauseLoopController(uiSounds, untrack(() => `${rootTestId}-loop`))
  let loopTimer: ReturnType<typeof setInterval> | null = null

  function driveLoop(): void {
    if (loopTimer !== null) return
    loopTimer = setInterval(() => {
      if (pauseLoop.step()) return
      if (loopTimer !== null) clearInterval(loopTimer)
      loopTimer = null
    }, 16)
  }

  function onWindowFocusChange(): void {
    pauseLoop.setWindowActive(document.hasFocus())
    driveLoop()
  }

  function onOutroStart(): void {
    pauseLoop.hide()
    driveLoop()
  }

  // 186：菜单根节点（56 个元素，三角纹按钮里一堆在跑 CSS 动画的 `<i>`）自己不挂 Svelte 的 `out:`，退场挂在旁边一个空的标记元素上。
  // 原因同结算页（139，`Results.svelte` 的 `resultsExit`）：Svelte 的 outro 一开始就给挂了 `out:` 的元素设 `inert`（`transitions.js` 的 `out()`），
  // `inert` 变化让整棵子树重算样式，远端实测 2.5–4.9 ms（最大 7 ms；真实退场按键后第一次样式重算 7–9 ms），而 `pointer-events: none` 与透明度动画各只要 0.1–0.4 ms。
  // 标记元素没有子孙，设 `inert` 几乎不花时间；淡出由这里直接起的 Web Animation 承担，起点与状态切换在同一次刷新里，Svelte 只管计时（`duration` 之后摘掉整块）。
  // 淡出期间的「不可交互」：`pointer-events: none` 写在动画关键帧里（两帧都是，整段生效），指针穿过菜单落到下面的恢复门上，与原来的 `inert` 一样；
  // 焦点从按钮上移走，读屏跳过（`aria-hidden`），Tab 在 `onWindowKeydown` 里吞掉。
  let leaving = false
  function menuExit(_marker: HTMLElement): TransitionConfig {
    leaving = true
    const root = rootEl
    if (root) {
      root.setAttribute('aria-hidden', 'true')
      const active = document.activeElement
      if (active instanceof HTMLElement && root.contains(active)) active.blur()
      // 淡入还没走完时（连按两下 Esc）从当前的透明度接着退：只有这种少见的情况才读计算样式。
      const from = root.getAnimations().length > 0 ? Number.parseFloat(getComputedStyle(root).opacity) : 1
      // 官方 `Easing.In`（t²）：透明度 = from × (1 − t²)。用 `linear()` 缓动采样，与 Svelte 原来按 60 Hz 采样 css() 生成关键帧的做法等价。
      const steps = 12
      const samples = Array.from({ length: steps + 1 }, (_, i) => quadIn(i / steps).toFixed(4)).join(', ')
      const frame = { pointerEvents: 'none' }
      const fade = root.animate([{ ...frame, opacity: from }, { ...frame, opacity: 0 }], { duration: MENU_FADE_MS, easing: `linear(${samples})`, fill: 'forwards' })
      // 起点定在时间线此刻的读数（= 最近一帧的时刻），不等合成器给 pending 动画分配起点（要再晚一帧），同 `Results.svelte`。
      const now = document.timeline.currentTime
      if (now !== null) fade.startTime = now
      // 224：淡出期间冻住排版盒并补偿舞台的变化，见 `freezeBox`。舞台在起步那一帧的 rAF 里逐帧改排版盒与缩放（`App.svelte` 的 `stepToolbarTween`，在本次刷新里排队）；
      // 等本次刷新里的 effect 都跑完（微任务）再排自己的 rAF，就排在它后面，每帧都在舞台改完之后写。
      queueMicrotask(() => requestAnimationFrame(() => freezeBox(root)))
    }
    return { duration: MENU_FADE_MS }
  }

  /**
   * 224：暂停「退出」时游玩屏要等菜单淡出（200 ms）走完才卸载，这 200 ms 里工具栏正从收起滑入，屏幕舞台（`App.svelte` 的 `.screen-fit`，131）逐帧改排版盒的宽（远端 1213 → 1280 px）与缩放（约 1.055 → 1）。
   * 菜单铺满舞台，排版盒的宽一变，整层重新排版、重新光栅；缩放一变，光栅比例变，又要重新光栅（标题、三个按钮的三角纹、信息文字）。
   * 远端 trace 按层数（`tests/224-gameplay-menu-exit-raster.spec.ts`，报告 `close-2026-11-14/c-gmexit.md`）：单冻排版盒、单加 `will-change: transform` 都没有用，要一起上。
   *
   * 做法分两半：
   *  1. 冻住：根节点的盒子与里面的内容盒 `.menu-box` 钉成固定 px，内容盒是独立的合成层（`will-change: transform`，光栅比例钉住），所以舞台再怎么变，内容不重新排版、不重新光栅。
   *     根节点只剩一块遮罩色，`contain: strict` 让它的范围就是盒子本身。根节点的钉法写进 Web Animation 的关键帧而不是 style / class：186 起退场期间根节点的属性不被改写
   *     （`tests/186-large-subtree-outro.spec.ts`），动画不动属性。
   *  2. 补偿：官方淡出只改透明度，菜单跟着所在屏走，不会相对屏幕移动（`GameplayMenuOverlay.cs:192-204`，200 ms `Easing.In`）。原来菜单铺满舞台，舞台的排版盒宽 W(t)、缩放 s(t) 满足 W·s = 屏宽，
   *     内容在屏上的位置由「排版盒里居中、盒宽 W(t)」决定；冻住后盒宽不再随 W(t) 变，不补偿的话内容会往左漂、按钮行会变窄（最多约 30 px）。
   *     所以每帧在舞台改完之后（同一帧、同一次合成）给内容盒写一个只走合成器的变换：横向 `scaleX(W(t) / 冻结宽)`（原点左上，盒宽与居中位置与原先一致），
   *     竖向 `translateY((H(t) − 冻结高) / 2)`（原先居中于 H(t)）。变换只落在内容盒上，不碰根节点（186）；内容盒是 `will-change: transform` 的层，改变换不光栅。
   *     W(t)、H(t) 读舞台的行内 `width` / `height`（`applyToolbarOffset` 写的值，不读布局）；舞台没有写行内值时（全显或不跟随工具栏）取它此刻的布局盒。
   * 已知的差：横向的拉伸也作用在字形上（盒子边缘与原先逐帧一致，字形宽度不一致）。内容盒冻结在舞台起步缩放 s0 与终点缩放 1 的中间（冻结宽 = 屏宽 / ((s0 + 1) / 2)），
   *   字形在屏上的宽度比原先（随 s(t) 从 s0 落到 1）最多差 (s0 − 1) / 2，约 2.7%，按钮文字两端 ≤ 1.5 px；冻在终点（宽 = 屏宽）则起步时最多差 5.5%，冻在起点则收尾时差。
   */
  function freezeBox(root: HTMLElement): void {
    const box = boxEl
    if (!root.isConnected || !box) return
    const stage = root.closest<HTMLElement>('.screen-fit')
    const liveSize = (): { w: number; h: number } => {
      if (!stage) return { w: root.offsetWidth, h: root.offsetHeight }
      const w = Number.parseFloat(stage.style.width)
      const h = Number.parseFloat(stage.style.height)
      return { w: Number.isFinite(w) ? w : stage.offsetWidth, h: Number.isFinite(h) ? h : stage.offsetHeight }
    }
    const start = liveSize()
    const s0 = Math.max(1, stage ? Number.parseFloat(stage.style.scale) || 1 : 1)
    const screenW = start.w * s0
    // 遮罩盖满：根节点的盒子取舞台盒子会达到的最大值（宽在缩放回 1 时 = 屏宽，高 = 起步时的高），任何一帧都盖得住，不让游玩画面从边上露出来。
    const frame = { width: `${screenW}px`, height: `${start.h}px` }
    root.animate([frame, frame], { duration: MENU_FADE_MS, fill: 'forwards' })
    const frozenW = screenW / ((s0 + 1) / 2)
    box.style.width = `${frozenW}px`
    box.style.height = `${start.h}px`
    const follow = (): void => {
      if (!root.isConnected) return
      const live = liveSize()
      const kx = live.w / frozenW
      const dy = (live.h - start.h) / 2
      box.style.transform = kx === 1 && dy === 0 ? '' : `translate(0px, ${dy}px) scale(${kx}, 1)`
      requestAnimationFrame(follow)
    }
    follow()
  }

  onMount(() => {
    pauseLoop.show(document.hasFocus())
    driveLoop()
    return () => {
      if (loopTimer !== null) clearInterval(loopTimer)
      loopTimer = null
      pauseLoop.dispose()
    }
  })
</script>

<svelte:window onfocus={onWindowFocusChange} onblur={onWindowFocusChange} onkeydown={onWindowKeydown} onkeydowncapture={onWindowKeydownCapture} />
<svelte:document onvisibilitychange={onWindowFocusChange} />

<!-- 淡出期间的不可交互（点不到、聚焦不到，读屏也跳过）：原来靠 Svelte 的过渡运行时给根节点设 `inert`（`out()` 在淡出开始时设 `element.inert = true`，
     21b 票面「b1 段审查」裁定 1）；186 起根节点不挂 `out:`，改成 `pointer-events: none` + `aria-hidden` + 移走焦点，见脚本里 `menuExit` 的注释。 -->
<div class="game-menu-exit-marker" aria-hidden="true" out:menuExit|global onoutrostart={onOutroStart}></div>
<!-- 读屏语义（46c，D317）：对话框、模态，名字取标题。官方没有对应，这是网页无障碍的要求（46a）。暂停层与失败层不会同时挂载，
     所以以 `rootTestId` 起头的 id 在页面上唯一。 -->
<div
  class="game-menu"
  bind:this={rootEl}
  data-testid={rootTestId}
  role="dialog"
  aria-modal="true"
  aria-labelledby="{rootTestId}-title"
  in:fade|global={{ duration: MENU_FADE_MS, easing: quadIn }}
>
  <div class="menu-box" bind:this={boxEl}>
    <!-- #198 stable：皮肤铺底（暂停 `pause-overlay` 按高度等比、居中；失败 `fail-background` 拉伸铺满），在遮罩之上、按钮之下。装饰图，读屏跳过。 -->
    {#if stable.background}
      <img
        class="stable-bg"
        class:stretch={stable.background.fit === 'stretch'}
        data-testid="{infoTestPrefix}-stable-background"
        src={stable.background.image.url}
        alt=""
        aria-hidden="true"
        draggable="false"
        style:height={stable.background.fit === 'height' ? `calc(100% * ${stable.background.image.height} / 768)` : undefined}
      />
    {/if}
    <!-- #198 stable 版式：按钮按 stable 的位置摆，标题与信息文字只留给读屏（皮肤铺底自己画了标题；对话框的名字仍取标题）。 -->
    <div class="panel" class:stable-layout={stable.layout}>
      <h2 id="{rootTestId}-title" class:visually-hidden={stable.layout}>{title}</h2>
      <div class="buttons" bind:clientWidth={rowWidth} bind:clientHeight={rowsHeight}>
        {#each buttons as button, index (button.id)}
          <!-- `onmousedown` 取消默认：鼠标点击不抢焦点，焦点只跟选中走。`onclick` 任何点击都触发一次（读屏软件与程序发出的点击也算）。
               键盘不会两次触发，靠的是 `Gameplay.svelte` 窗口级监听吞掉 Enter、Space 的默认行为。
               悬停 / 点击音（44 段 D 普查补行）：官方按钮是 `DialogButton`（`GameplayMenuOverlay.cs:208`、`:296`）← `OsuClickableContainer`，`Button` 样本集、悬停加点击
               （`DialogButton.cs:23`、`:88`，`OsuClickableContainer.cs:31`）；键盘激活（`click` 的 `detail === 0`）不响，与官方 `TriggerClick` 一致。 -->
          {@const stableButton = stable.buttons[index] ?? null}
          <button
            bind:this={buttonEls[index]}
            type="button"
            class="menu-button {button.id}"
            class:selected={selectedIndex === index}
            class:seen={seen[index]}
            class:stable-pos={stableButton !== null}
            class:stable-image={stableButton?.image != null}
            style:top={stableButton ? `calc(100% * ${stableButton.y})` : undefined}
            style:height={stableButton?.image ? `max(${stableSdPx(80)}, 44px, ${stableSdPx(stableButton.image.height)})` : undefined}
            data-testid={button.testid}
            data-selected={selectedIndex === index ? 'true' : 'false'}
            onfocus={() => onSelect(index)}
            onmousedown={(event) => event.preventDefault()}
            onmousemove={() => {
              pointerSelect = true
              if (selectedIndex !== index) onSelect(index)
            }}
            onmouseleave={() => onButtonLeave(index)}
            use:hoverClickSounds={{ set: 'button', tag: `gameplay-menu:${button.id}` }}
            onclick={() => onActivate(button.id)}
            >{#if stableButton?.image}<img
                class="stable-button-img"
                src={stableButton.image.url}
                alt=""
                aria-hidden="true"
                draggable="false"
                style:width={stableSdPx(stableButton.image.width)}
                style:height={stableSdPx(stableButton.image.height)}
              /><span
                class="visually-hidden">{button.label}</span
              >{:else}<span class="tri-block" aria-hidden="true"
              ><span class="unshear"
                ><Triangles
                  variant="v2"
                  width={blockWidthUnits}
                  height={BUTTON_HEIGHT_UNITS}
                  unit="var(--s1)"
                  seed={index + 1}
                  velocity={0.7}
                  clampAxes="y"
                  top="currentColor"
                /></span
              ></span
            ><span class="label">{button.label}</span>{/if}</button
          >
        {/each}
      </div>
      <div class="info" class:visually-hidden={stable.layout}>
        <p>{t(GameplayStrings.menuRetryCount)} <strong data-testid="{infoTestPrefix}-retry-count">{retryCount}</strong></p>
        <p>{t(GameplayStrings.menuSongProgress)} <strong data-testid="{infoTestPrefix}-song-progress">{songProgressPercent}%</strong></p>
        <p>{t(GameplayStrings.menuAccuracy)} <strong data-testid="{infoTestPrefix}-accuracy">{accuracyText}</strong></p>
      </div>
      {@render footer?.()}
    </div>
  </div>
</div>

<style>
  /* 尺寸单位（46c）：暂停层与失败层在游玩屏里（官方 `Player` 的子节点，屏幕层）。游玩期间工具栏隐藏（`Player.HideOverlaysOnEnter`，
     `Player.cs:71`），屏幕层扣掉的工具栏偏移为 0（`OsuGame.cs:190`、`:1755`），屏幕层单位等于外层单位 s1，所以这里一律 `calc(var(--s1) * 官方单位数)`。 */
  /* 186：只给 Svelte 的退场计时用，不占位置、没有内容（见脚本里 `menuExit` 的注释）。 */
  .game-menu-exit-marker {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .game-menu {
    position: absolute;
    inset: 0;
    z-index: 20; /* 高于 .hud(5) 与 .stage(1)——露出时必须完全盖住游玩画面的交互层 */
    /* 224：根节点只剩遮罩色，范围就是盒子本身（内容在 `.menu-box` 里，不外溢）：退场时脚本把盒子钉成固定 px，层的范围不再随舞台变（见 `freezeBox`）。 */
    contain: strict;
    background: var(--gameplay-menu-scrim); /* 全屏黑底，不透明度 0.75：官方 `background_alpha = 0.75f`（GameplayMenuOverlay.cs:38），令牌见 src/app.css */
  }

  /* 224：内容盒，铺满根节点、内容在里面（原先是根节点自己居中）。独立的合成层：退场时钉死排版盒、逐帧只改它的变换来补偿舞台的变化，层的光栅比例也钉住（见 `freezeBox`）。
     `position: absolute` 让根节点里的盒子范围固定；#10 A1 起内容由 `.panel` 这张 4 行网格铺满它，失败层的保存横栏是网格的最后一行（在流里，贴着盒子底边）。 */
  .menu-box {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
    will-change: transform;
  }

  /* 4 行网格（GameplayMenuOverlay.cs:99-157）：标题（`Dimension()`，弹性）、按钮组（自适应）、信息文字（弹性）、页脚（自适应）。
     两条弹性行平分按钮组与页脚之外剩下的高度，标题与信息文字各自在自己那行里居中（`Anchor = Origin = Centre`，`:117-119`、`:141-142`）。没有卡片：不要底色、圆角、阴影。 */
  .panel {
    position: relative; /* #198：stable 版式里按钮组绝对定位，以面板为参照 */
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto minmax(0, 1fr) auto;
    width: 100%;
    height: 100%;
    text-align: center;
  }

  /* 标题：官方 `OsuFont.GetFont(typeface: Typeface.TorusAlternate, size: 48, weight: FontWeight.SemiBold)`、`Spacing = (5)`，颜色 `colours.Yellow`（GameplayMenuOverlay.cs:116-120）。
     字族用仓库的 `--font-family-base`（Manrope，OFL）：官方字族指向 ppy 资源，永不可抄；字重取官方的半粗（600），字距 5 单位。 */
  h2 {
    align-self: center;
    margin: 0;
    color: var(--gameplay-menu-title);
    font: var(--font-weight-semibold, 600) calc(var(--s1) * 48) / 1.1 var(--font-family-base, sans-serif);
    letter-spacing: calc(var(--s1) * 5);
  }

  /* 按钮组：左右内边距 50、间隙 2（GameplayMenuOverlay.cs:130、:133）。官方还有 `Masking`（`:134`）；这里不加 `overflow: hidden`：按钮不超出行，
     而裁切会把键盘焦点环的 2 px 切掉（46a 的焦点环要求）。组本身没有阴影了（原来黑 0.6、半径 50）。 */
  .buttons {
    align-self: center;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 2);
    padding: 0 calc(var(--s1) * 50);
  }

  /* 按钮 = 官方 `DialogButton`：没有行底，高 80（GameplayMenuOverlay.cs:37 的 `button_height`）。
     颜色由 class 决定（continue / retry / quit）；伪元素用 currentColor 取色，所以颜色只在这里写一次。 */
  .menu-button {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: calc(var(--s1) * 80); /* 官方 `button_height = 80`（GameplayMenuOverlay.cs:37、:214） */
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }

  .menu-button.continue {
    color: var(--dialog-button-continue); /* 继续：`OsuColour.Green`（GameplayMenuOverlay.cs:160） */
  }

  .menu-button.retry {
    color: var(--dialog-button-retry); /* 重试：`OsuColour.YellowDark`（GameplayMenuOverlay.cs:163） */
  }

  .menu-button.quit {
    color: var(--dialog-button-quit); /* 退出：`Color4(170, 27, 39)`（GameplayMenuOverlay.cs:166） */
  }

  /* 动效时长（DialogButton.cs:28、:264-286）：`hover_duration = 400`，OutQuint。选中时一律 400 ms；取消选中时色块、字距与字的缩放用一半（200 ms），
     光晕淡出也是一半，但光晕的宽仍用整的 400 ms（`:280`）。每个元素的基础规则写取消选中的时长，`.selected` 里写选中的时长。 */

  /* 斜切渐变光：官方 glowContainer 居中、`Shear = SHEAR`、宽 = 按钮宽 × 0.8（初值），左 12.5%、中 75%、右 12.5% 三块，
     合成一条渐变（DialogButton.cs:94-126）。悬停、选中时宽到 0.9 × 1.08 = 97.2% 并淡入（`:274-275`）；闲置宽的初值与回落值见下面的 `.seen`。 */
  .menu-button::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 80%;
    background: linear-gradient(to right, transparent 0%, currentColor 12.5%, currentColor 87.5%, transparent 100%);
    opacity: 0;
    pointer-events: none;
    transform: translateX(-50%) skewX(-11.31deg);
    transition:
      opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
      width 400ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 光晕的闲置宽：初值 0.8，选中过一次之后取消选中回落到 0.8 × 1.08（DialogButton.cs:100、:280）。 */
  .menu-button.seen::before {
    width: 86.4%;
  }

  /* 斜切色块：官方 ColourContainer 宽 0.8（idle），悬停 0.9，`Shear = OsuGame.SHEAR = (0.2, 0)`，圆角 5（DialogButton.cs:135-150）。
     `skewX(-11.31deg)` 即 atan(0.2)，顶边朝右倾（"/"）；倾斜方向由 b 段截图核对。
     阴影照官方：黑色 0.05、半径 6、无偏移（DialogButton.cs:143-148）。 */
  .menu-button::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 80%;
    border-radius: calc(var(--s1) * 5);
    background: currentColor;
    box-shadow: 0 0 calc(var(--s1) * 6) rgba(0, 0, 0, 0.05);
    transform: translateX(-50%) skewX(-11.31deg);
    pointer-events: none;
    transition: width 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 三角纹的载体：与上面的 `::after` 同一块几何（左 50%、宽 0.8、斜切、圆角 5），盖在它上面（`z-index: 1`，高于 `::after` 的自动层；
     `.label` 也是 1 且在 DOM 里靠后，所以字仍在最上）。`overflow: hidden` 沿斜切后的圆角平行四边形裁剪（官方两层 Masking，DialogButton.cs:127-175）。
     加色（`Blending = Additive`）与 0.1 的不透明度（`:168-170`）写在这一层上：它带 `transform`，是层叠上下文，混合要在它这一层与下面的 `::after` 之间发生。 */
  .tri-block {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 80%;
    overflow: hidden;
    z-index: 1;
    border-radius: calc(var(--s1) * 5);
    opacity: 0.1;
    mix-blend-mode: plus-lighter;
    transform: translateX(-50%) skewX(-11.31deg);
    pointer-events: none;
    transition: width 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 官方 `Shear = -OsuGame.SHEAR`：与色块的斜切方向相反、同一个角度，三角形回到直立。 */
  .unshear {
    position: absolute;
    inset: 0;
    transform: skewX(11.31deg);
  }

  /* 焦点环（46a）：全局 `:focus-visible` 的环画在按钮的整个盒子上。官方 `DialogButton` 去掉整行底以后，盒子里只有一块斜切色块，
     一个方框套着斜切色块不像样（#10 A1 视觉循环第 2 轮），所以环改画在色块 `::after` 上：跟着它斜切、圆角、随选中变宽。
     颜色、粗细、环到色块的距离（2 px）不变，仍是 WCAG 1.4.11 要的非文字对比环；按钮之间有 2 单位的间隙，向外的环不会被下一个按钮盖住。 */
  .menu-button:focus-visible {
    outline: none;
  }

  .menu-button:focus-visible::after {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 高亮只跟选中走（121，C-05：官方 `selectionChanged` 只看 `State`，`DialogButton.cs:264-286`；悬停本身不改选中，鼠标移动才选中）。
     选中：400 ms OutQuint，色块宽 0.9，光晕宽 0.9 × 1.08 并淡入，字距 1.4、字放大到 1.02（DialogButton.cs:269-275）。 */
  .menu-button.selected::before {
    width: 97.2%;
    opacity: 1;
    transition-duration: 400ms;
  }

  .menu-button.selected::after,
  .menu-button.selected .tri-block {
    width: 90%;
    transition-duration: 400ms;
  }

  .menu-button.selected .label {
    letter-spacing: calc(var(--s1) * 1.4); /* 官方 hoverSpacing = (1.4, 0)（DialogButton.cs:85、:271） */
    transform: scale(1.02); /* `spriteText.ScaleTo(1.02f, …)`（DialogButton.cs:272） */
    transition-duration: 400ms;
  }

  /* 按下：官方 hover_width × 0.98，OutQuad，800 ms（DialogButton.cs:239）。放在悬停规则之后，同特异性下覆盖它。 */
  .menu-button:active::after,
  .menu-button:active .tri-block {
    width: 88.2%;
    transition-duration: 800ms;
  }

  .label {
    position: relative; /* 盖在色块与渐变光之上 */
    z-index: 1;
    color: #fff; /* 白色粗体字（DialogButton.cs:185-188，`Color4.White`） */
    font: 700 calc(var(--s1) * 28) / 1 var(--font-family-base, sans-serif); /* 官方 `OsuFont.GetFont(size: 28, weight: Bold)`（DialogButton.cs:185） */
    letter-spacing: 0;
    /* 官方 `ShadowColour = (0, 0, 0, 0.1)`；偏移与模糊在官方源码里没有常量（46c 设计 G8），这条近似阴影保持 px，不进缩放。 */
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
    transition:
      letter-spacing 200ms cubic-bezier(0.22, 1, 0.36, 1),
      transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* ── #198「对齐 stable」：皮肤铺底与按钮图（版式与依据见 `stablePlay/stableMenu.ts`）。尺寸单位：皮肤图的 1 个 SD 像素 = `stableSdPx`
     （min(视口宽/1024, 视口高/768)：stable 按画面高缩放，窄于 4:3 时按宽度收，按钮不出屏；手机上不用 `--s1`，理由见 `stablePlayKit.ts`）。 */
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  /* `pause-overlay`：不拉伸，整图高 768 → 高 = 画面高 × 图高 / 768（行内样式），宽按原比例，居中（小图四周透明、大图被裁，wiki）。 */
  .stable-bg {
    position: absolute;
    left: 50%;
    top: 50%;
    width: auto;
    max-width: none;
    transform: translate(-50%, -50%);
    pointer-events: none;
    user-select: none;
  }

  /* `fail-background`：拉伸铺满（wiki「will stretch to fit」）。 */
  .stable-bg.stretch {
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    transform: none;
    object-fit: fill;
  }

  /* 按钮组铺满面板、自己不接指针（不挡失败层页脚的保存钮）；按钮各自按 stable 的高度摆，热区不比原生小：宽同原生（面板宽 − 两侧 50），高取原生 80、44 px 与图高的最大者。 */
  .panel.stable-layout {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }

  /* `align-self: stretch` 必须写：原生规则的 `align-self: center` 对绝对定位的盒子同样生效（CSS Box Alignment），会把它收成 0 高、居中在面板中线上。 */
  .panel.stable-layout .buttons {
    position: absolute;
    inset: 0;
    align-self: stretch;
    display: block;
    padding: 0;
    pointer-events: none;
  }

  /* 中心的高度（`top`）与有图时的高（取原生 80、44 px 与图高的最大者）写在行内样式里。 */
  .menu-button.stable-pos {
    position: absolute;
    left: calc(var(--s1) * 50);
    width: calc(100% - var(--s1) * 100);
    transform: translateY(-50%);
    pointer-events: auto;
  }

  /* 有图的按钮不画原生的斜切色块与光晕。 */
  .menu-button.stable-image::before,
  .menu-button.stable-image::after {
    content: none;
  }

  /* 选中：stable 的悬停效果没有公开的常量，这里取放大 1.05、提亮 1.15、150 ms 缓出（自选值，见 `stableMenu.ts` 头注释）。 */
  .stable-button-img {
    max-width: none;
    pointer-events: none;
    user-select: none;
    transition:
      transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
      filter 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .menu-button.stable-image.selected .stable-button-img {
    transform: scale(1.05);
    filter: brightness(1.15);
  }

  /* 焦点环画在图上（色块 `::after` 已经没了）。 */
  .menu-button.stable-image:focus-visible .stable-button-img {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .info {
    align-self: center;
    color: #fff; /* 官方信息文字是白字（DefaultColour 即 `Color4.White`），数字加粗（GameplayMenuOverlay.cs:259-279） */
    font: 400 calc(var(--s1) * 18) / 1.5 var(--font-family-base, sans-serif); /* 官方 `OsuFont.GetFont(size: 18)`，GameplayMenuOverlay.cs:139 */
  }

  .info p {
    margin: 0;
  }

  .info strong {
    font-weight: 700;
  }
</style>
