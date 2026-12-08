<script lang="ts">
  // 05b 号票：主菜单目的地按钮（官方 `osu.Game/Screens/Menu/MainMenuButton.cs` + `ButtonArea.cs`
  // 的结构等价物）——斜切楔形，闲置态宽度收到 0，展开态撑到原始宽 `initialSize`（BUTTON_WIDTH + 楔形 Padding，`MainMenuButton.cs:74`）。
  // 版式取自 `design/screen-main-menu.html` 的 `.mm-button` 一节（该稿已把官方常量与像素/色值
  // 自绘边界梳理清楚，这里按它落地成真实组件）。
  // #87：按钮从两个（设置 / 开始游玩）扩成五个（加 Play 子菜单的返回、Solo、Roam），状态从「展开 / 收起」扩成官方的三态
  // `Contracted` / `Expanded` / `Exploded`（`MainMenuButton.cs:328-360`、`:403-408`）：进 Play 态时设置与开始游玩 Exploded（宽 200 ms OutExpo 涨到 2 倍、150 ms 淡出）。
  // 05f 号票：底色与投影、白色加法层（按下/触发）、悬停放大、标签透明度随宽度、图标跟拍——
  // 逐条照官方 `MainMenuButton.cs`，出处写在对应代码旁边。
  import { untrack } from 'svelte'
  import Icon from '../../shell/Icon.svelte'
  import { resolveBeatSyncFrame, type BeatSyncSource } from '../../shell/beatSync.ts'
  import { Easing, applyEasing } from '../../storyboard/easing.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import { MENU_BUTTON_HOVER_SAMPLE } from './menuSounds.ts'
  import { clamp01 } from '../../scoring/mathUtils.ts'
  import { frameReads, perFrameReading, type PerFrameReading } from '../../shell/frameReads.ts'
  import { animateNow } from '../../design/animateNow.ts'
  // 117（A-01）：按钮在主菜单屏里，所有长度是官方屏幕单位，脚本里换成 px 时乘它（CSS 里是同一个数的 `--u`）。
  import { liveMenuUnit, menuUnit } from './menuUnit.ts'
  import type { MenuButtonKind, MenuButtonVisualState } from './mainMenuState.ts'

  interface Props {
    /** #87：哪一个按钮（决定图标、色条、宽度、触发音）。 */
    kind: MenuButtonKind
    /** 在 logo 的哪一侧（官方按钮行以 logo 占位为原点：设置、返回在左，Solo、Roam、开始游玩在右，`ButtonSystem.cs:110-135`）。挨着 logo 的那一侧带楔形重叠。 */
    side: 'left' | 'right'
    label: string
    /** 官方 `ButtonState`：只有 `expanded` 可交互；`contracted` 宽度收到 0、`exploded` 宽度涨到 2 倍并淡出，两者都 `tabindex=-1`、不接输入（`MainMenuButton.cs:296-297`）。 */
    state: MenuButtonVisualState
    /** 这一次状态变化是不是从 Initial 出来（官方 `ButtonSystem.cs:441`：只有离开 Initial 才延迟 150 ms，其余迁移不延迟）。 */
    delayExpand?: boolean
    onActivate: () => void
    /** 用回调而不是 `bind:this` 转发 DOM 节点——父组件需要把两个按钮的引用收进一个数组做方向键
     *  导航，`null` 代表组件即将卸载（清理引用）。 */
    bindEl?: (el: HTMLButtonElement | null) => void
    /** 节拍来源（与 `MenuLogo` 同一个）：悬停时图标跟拍，官方 `OnNewBeat`（`MainMenuButton.cs:197-216`）。 */
    getBeatSyncSource?: () => BeatSyncSource | null
    /** 触发计数：父组件每走一次「触发」（点击、键盘回车/空格、logo 转发）就 +1，按钮闪一下
     *  （官方 `trigger()`，`MainMenuButton.cs:284-294`）。 */
    triggerCount?: number
    /** 05e（D319）：离开主菜单时的逐帧值（官方 `ContractStyle = 1`，`MainMenuButton.cs:340-343`）；没在退场时返回 null。
     *  非响应式，每帧在 `frame()` 里读：宽度从当前宽 `ResizeTo(0, 400, InSine)`、整体 `FadeOut(800)` 线性。 */
    getExit?: () => { readonly buttonWidthFactor: number; readonly buttonAlpha: number } | null
  }
  let { kind, side, label, state, delayExpand = true, onActivate, bindEl, getBeatSyncSource = () => null, triggerCount = 0, getExit = () => null }: Props = $props()
  const expanded = $derived(state === 'expanded')

  function refAction(node: HTMLButtonElement): { destroy(): void } {
    bindEl?.(node)
    return {
      destroy(): void {
        bindEl?.(null)
      },
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 官方数值（逐条的出处写在用处旁边）。缓动用 `src/storyboard/easing.ts` 的 `Easing.<官方名字>`
  // （osu-framework `Easing` 枚举）与 `applyEasing(缓动, 归一化进度)`。
  // ---------------------------------------------------------------------------------------------

  /** 官方 `ButtonSystem.BUTTON_WIDTH`（`ButtonSystem.cs:38`）= 140。 */
  const BUTTON_WIDTH = 140
  /** 官方 `ButtonSystem.WEDGE_WIDTH`（`ButtonSystem.cs:39`）= 20。 */
  const WEDGE_WIDTH = 20
  /**
   * 按钮的原始（展开）宽度，官方 `initialSize = BaseSize + Padding.Total`（`MainMenuButton.cs:74`）：
   * `BaseSize.X` 是 `BUTTON_WIDTH`（`:65`），`Padding` 只有挨着 logo 那一侧有 `WEDGE_WIDTH`
   * （设置 `Padding.Right`，`ButtonSystem.cs:113-115`；开始游玩 `Padding.Left`，`:179-181`）。所以是 160，不是 140。
   * 宽度、悬停宽、标签透明度的分母、点击门槛（`:297`）都按它算；`BUTTON_WIDTH` 只留作它的组成部分。
   */
  // #87：Roam 占官方 Multi 的位置，Multi 没有 Padding（`ButtonSystem.cs:153`），所以是 140；其余四个挨着 logo 或在各自一侧的首位，带 `WEDGE_WIDTH`。
  const INITIAL_WIDTH = untrack(() => (kind === 'roam' ? BUTTON_WIDTH : BUTTON_WIDTH + WEDGE_WIDTH))
  /** 官方 Exploded：`background.ResizeTo(initialSize × (2, 1), 200, OutExpo)`（`MainMenuButton.cs:354-358`）。 */
  const EXPLODE_WIDTH_RATIO = 2
  const EXPLODE_MS = 200
  /** 此刻的初始宽（px）：`INITIAL_WIDTH` 个屏幕单位。 */
  function initialPx(): number {
    return INITIAL_WIDTH * menuUnit()
  }
  /**
   * 187：此刻舞台（`App.svelte` 的 `.screen-fit`）的缩放：屏上一个主菜单单位 / 布局里一个单位（`liveMenuUnit() / menuUnit()`，工具栏全显时是 1，
   * Initial 态与工具栏滑动中大约 1.05）。官方 `background.Width`、`initialSize`、悬停宽都在同一个布局空间（`MainMenuButton.cs:229`、`:301-305`、`:297`），
   * 而 `getBoundingClientRect().width` 读到的是屏上宽——读到之后除以它，才能与 `initialPx()` 比值、也才能当布局 px 写回内联样式。
   */
  function stageScale(): number {
    return liveMenuUnit() / menuUnit()
  }
  /**
   * 指针输入的宽度门槛（官方 `HandlePositionalInput`，`MainMenuButton.cs:297`：`background.Width / initialSize.X >= 0.8f`）。
   * 悬停开始（`syncHover()`）、按下白层（`frame()` 的 `is-pressable`）、点击（`handleClick()`）都过它。
   */
  const POSITIONAL_MIN_RATIO = 0.8
  /** `MainMenuButton.cs:229`：悬停时 `ResizeTo(initialSize * (1.5, 1), 500, OutElastic)`。 */
  const HOVER_WIDTH_RATIO = 1.5
  /** `MainMenuButton.cs:229`、`:241-242`：宽度变化时长。 */
  const RESIZE_MS = 500
  /** `MainMenuButton.cs:35`：`HOVER_SCALE`。 */
  const HOVER_SCALE = 1.2
  /** `MainMenuButton.cs:34`：`BOUNCE_COMPRESSION`；`HOVER_SCALE * BOUNCE_COMPRESSION` = 1.08。 */
  const BOUNCE_COMPRESSION = 0.9
  /** `MainMenuButton.cs:36`：`BOUNCE_ROTATION`（度）。 */
  const BOUNCE_ROTATION = 8
  /** `MainMenuButton.cs:208`：`MoveToY(-10, duration, Easing.Out)`。 */
  const BOUNCE_LIFT = -10
  /** `MainMenuButton.cs:237-239`：离开悬停时图标的复位时长（旋转与位移 500，缩放 200）。 */
  const ICON_RESET_MS = 500
  const ICON_SCALE_RESET_MS = 200

  // ---------------------------------------------------------------------------------------------
  // 变换队列：每个可动属性一条 `Chan`，语义照官方 `Transformable`——一段变换是 `[t0, t1)` 内
  // 从 `from` 按缓动走到 `to`；`settle()` 相当于 `ClearTransforms()`（停在当前值）。时间轴是
  // `performance.now()`，与 `beatSync.ts` 的 `attachBeatSync` 默认时钟同源。
  // ---------------------------------------------------------------------------------------------

  interface Seg {
    readonly t0: number
    readonly t1: number
    readonly from: number
    readonly to: number
    readonly ease: Easing
  }
  interface Chan {
    /** 没有活动段时的值。 */
    base: number
    segs: Seg[]
  }
  function chan(value: number): Chan {
    return { base: value, segs: [] }
  }
  function sample(c: Chan, now: number): number {
    let value = c.base
    for (const s of c.segs) {
      if (now < s.t0) break
      if (now < s.t1) return s.from + (s.to - s.from) * applyEasing(s.ease, (now - s.t0) / (s.t1 - s.t0))
      value = s.to
    }
    return value
  }
  /** 官方 `ClearTransforms()`：正在走的变换停在当前值，之后的段从这里起。 */
  function settle(c: Chan, now: number): void {
    c.base = sample(c, now)
    c.segs = []
  }
  /** 官方 `TransformTo(to, duration, easing)`：先 settle，再加一段。 */
  function tweenTo(c: Chan, now: number, to: number, duration: number, ease: Easing): void {
    settle(c, now)
    c.segs.push({ t0: now, t1: now + duration, from: c.base, to, ease })
  }
  /** 官方 `Animate(a).Then(b)`：先 settle，再连两段（各 `duration`，第二段紧接第一段结束）。 */
  function tweenThen(c: Chan, now: number, duration: number, mid: number, end: number, easeA: Easing, easeB: Easing): void {
    settle(c, now)
    c.segs.push({ t0: now, t1: now + duration, from: c.base, to: mid, ease: easeA })
    c.segs.push({ t0: now + duration, t1: now + 2 * duration, from: mid, to: end, ease: easeB })
  }

  // 图标的四条变换（官方 `icon` 上的 MoveToY / ScaleTo / RotateTo，`:205-213`、`:224-226`、`:236-239`）。
  const iconLift = chan(0)
  const iconScaleX = chan(1)
  const iconScaleY = chan(1)
  const iconRotation = chan(0)
  // 宽度（官方 `background.Width`）：只在 JS 接管的那几段里用（展开 / 收起 `animateState()`、悬停放大与复原，见 `startExpand()` / `resizeTo()`），
  // 平时（两端的静止态）宽度由 CSS 决定。
  const widthChan = chan(INITIAL_WIDTH)
  /** JS 接管的这一段是不是在回到静止宽（展开态的初始宽、收起态的 0；走完就把宽度交还给 CSS）。 */
  let widthTargetIsRest = true
  let widthOwned = false
  /** 内联宽度此刻的值（布局空间 `u` 里的 px）；没有内联宽度（交给 CSS）时是 null。逐帧用它把读取段读到的屏上宽推到「本帧写完之后」（见 `frame()`）。 */
  let domWidth: number | null = null
  // 182：展开 / 收起时挨着 logo 那一侧的负外边距（`-WEDGE_WIDTH` 个屏幕单位）随展开进度一起走：进度 0 → 1，缓动、时长、延迟与宽度那一段相同。
  // 官方是 `Flow.Spacing = (-WEDGE_WIDTH, 0)` 常量（`ButtonArea.cs:45`），本仓两个按钮各自带外边距，所以得自己跟着宽度走。
  const expandChan = chan(untrack(() => state) === 'contracted' ? 0 : 1)
  let marginOwned = false

  // 官方 `MainMenuButton` 的几个私有字段：`IsHovered`、`rightward`（`:195`）。
  let hovered = false
  let rightward = false
  /** 上一帧的节拍相位；相位回绕（变小）即新的一拍，对应官方 `OnNewBeat`。`-1` = 还没采样。 */
  let prevPhase = -1

  let buttonEl: HTMLButtonElement | null = null
  let labelEl: HTMLSpanElement | null = null
  let iconEl: HTMLSpanElement | null = null
  /** 白色加法层所在的元素（`.mm-button-fill`，层本身是它的 `::after`）。 */
  let fillEl: HTMLSpanElement | null = null
  /** 当前这次触发闪光的 Web Animation；新的触发先取消它（官方 `ClearTransforms()`，`:291`）。 */
  let flashAnim: Animation | null = null

  /** 把计算样式里的时间值（`800ms` 或 `0.8s`）换成毫秒数；取不到就是 0，动画立即结束。 */
  function cssMs(value: string): number {
    const v = value.trim()
    if (v.endsWith('ms')) return parseFloat(v) || 0
    if (v.endsWith('s')) return (parseFloat(v) || 0) * 1000
    return 0
  }

  // ---------------------------------------------------------------------------------------------
  // 宽度：悬停放大与复原（官方 `:229`、`:241-242`）。JS 接管的那段时间给按钮加 `is-resizing`，
  // CSS 的宽度过渡此时让位（否则每一帧的内联宽度都会被 CSS 再插值一次，弹性曲线就失真了）。
  // ---------------------------------------------------------------------------------------------

  function resizeTo(target: number, now: number, toRest: boolean): void {
    if (!buttonEl) return
    // 当前宽度读 DOM（屏上宽除以舞台缩放，换回布局空间；不换的话写回内联样式时会再乘一遍缩放，悬停开始 / 结束时宽度小跳，187）：JS 接管的几段里，模型值（`sample(widthChan, now)`）与 DOM 在时钟被测试冻结 / 回拨时会分叉（05e 退场读数红过一次）。
    const current = buttonEl.getBoundingClientRect().width / stageScale()
    widthTargetIsRest = toRest
    widthOwned = true
    // 先把当前宽度钉在内联样式上，再加 `is-resizing`（它关掉 CSS 的 opacity 过渡）：否则宽度会跳到 CSS 的终态值（展开 160、收起 0）。
    // 悬停门槛是 128，所以悬停可以在展开中途开始，当前宽度远小于 160 也是常见的。
    buttonEl.style.width = `${current}px`
    domWidth = current
    buttonEl.classList.add('is-resizing')
    widthChan.base = current
    widthChan.segs = [{ t0: now, t1: now + RESIZE_MS, from: current, to: target, ease: Easing.OutElastic }]
  }

  function releaseWidth(): void {
    widthOwned = false
    domWidth = null
    if (!buttonEl) return
    buttonEl.style.removeProperty('width')
    buttonEl.classList.remove('is-resizing')
  }

  /** 挨着 logo 那一侧的外边距属性（左侧的按钮右侧外边距为负；右侧的相反）。官方 `Flow.Spacing = (-WEDGE_WIDTH, 0)`（`ButtonArea.cs:45`）对相邻的每一对都成立，所以 Roam 也带。 */
  const MARGIN_PROP = untrack(() => (side === 'left' ? 'margin-right' : 'margin-left'))
  function writeMargin(progress: number): void {
    buttonEl?.style.setProperty(MARGIN_PROP, `${-WEDGE_WIDTH * menuUnit() * progress}px`)
  }
  function releaseMargin(): void {
    marginOwned = false
    buttonEl?.style.removeProperty(MARGIN_PROP)
  }

  /**
   * 182：展开 / 收起（官方 `animateState()`，`MainMenuButton.cs:328-360`：`background.ResizeTo(initialSize | 0, 500, OutExpo)`）。
   * 原先是 `.mm-button` 上 `width` / `margin` 的 CSS 过渡：它们在渲染更新里先于 rAF 回调走一步、把布局弄脏，
   * 读取段（`frameReads`）的第一次读就得把布局提前算一遍，rAF 里的写入再弄脏它，帧末又一遍——点 logo 展开的头 650 ms 每帧两遍布局。
   * 现在跟悬停放大一样由本组件的 rAF 在读取段之后逐帧写，一帧只剩帧末那一遍。
   * 时长与展开方向的延迟（`--mm-expand-delay`，只给离开 Initial，见 `MainMenu.svelte`）从计算样式读，缓动用官方 `Easing.OutExpo`；
   * 从当前值起步、满时长（官方 `ResizeTo` 是从当前值新起一段变换），打断时不再有 CSS 过渡的「反向缩短」。
   * 先把当前宽与外边距钉在内联样式上：类刚翻，CSS 的终态值（160 / 0）已经生效，不钉就会在这一帧跳过去。
   */
  /** 展开的时长与延迟（计算样式里的 `--duration-menu-expand`、`--mm-expand-delay`）。挂载时读一次缓存：点击那一刻读计算样式会强制一遍样式重算（点击帧多一遍布局）。 */
  let expandTokens: { duration: number; delay: number } | null = null
  function readExpandTokens(el: HTMLElement): { duration: number; delay: number } {
    const cs = getComputedStyle(el)
    return { duration: cssMs(cs.getPropertyValue('--duration-menu-expand')), delay: cssMs(cs.getPropertyValue('--mm-expand-delay')) }
  }

  /** 各态的静止宽（布局 px）：收起 0、展开初始宽、Exploded 2 倍。 */
  function restWidth(s: MenuButtonVisualState): number {
    if (s === 'contracted') return 0
    return s === 'exploded' ? initialPx() * EXPLODE_WIDTH_RATIO : initialPx()
  }

  function startExpand(now: number, from: MenuButtonVisualState): void {
    if (!buttonEl) return
    const tokens = expandTokens ?? readExpandTokens(buttonEl)
    const to = state
    // 官方 `animateState()`：Expanded / Contracted 500 ms OutExpo；Exploded 200 ms OutExpo（`MainMenuButton.cs:333-358`）。
    const duration = to === 'exploded' ? EXPLODE_MS : tokens.duration
    // 只有离开 Initial 的展开才延迟（`ButtonSystem.cs:441`）；收起、Exploded、Play 态之间的迁移都不延迟。
    const delay = to === 'expanded' && delayExpand ? tokens.delay : 0
    // 起点：JS 正接管着就取它此刻的值，否则就是上一个静止态。
    const fromWidth = widthOwned ? sample(widthChan, now) : restWidth(from)
    const fromProgress = marginOwned ? sample(expandChan, now) : from === 'contracted' ? 0 : 1
    const toProgress = to === 'contracted' ? 0 : 1
    const t0 = now + delay
    // Exploded 的 2 倍宽不是 CSS 的静止宽之一：走完也留着内联宽（直到下一次状态变化）。
    widthTargetIsRest = to !== 'exploded'
    widthOwned = true
    widthChan.base = fromWidth
    widthChan.segs = [{ t0, t1: t0 + duration, from: fromWidth, to: restWidth(to), ease: Easing.OutExpo }]
    marginOwned = true
    expandChan.base = fromProgress
    expandChan.segs = [{ t0, t1: t0 + duration, from: fromProgress, to: toProgress, ease: Easing.OutExpo }]
    buttonEl.style.width = `${fromWidth}px`
    domWidth = fromWidth
    writeMargin(fromProgress)
  }

  let lastState = untrack(() => state)
  $effect(() => {
    const s = state
    if (s === lastState) return
    const from = lastState
    lastState = s
    startExpand(performance.now(), from)
  })

  // ---------------------------------------------------------------------------------------------
  // 悬停、离开、新拍（官方 `OnHover`、`OnHoverLost`、`OnNewBeat`）。
  // ---------------------------------------------------------------------------------------------

  function clearIcon(now: number): void {
    settle(iconLift, now)
    settle(iconScaleX, now)
    settle(iconScaleY, now)
    settle(iconRotation, now)
  }

  /** 指针是否在按钮里：由 `pointerenter` / `pointerleave` 记（R12）。 */
  let pointerInside = false

  /**
   * 悬停开始的门槛（R12）：三者同时成立才算悬停中——指针在按钮里、按钮展开（官方 `OnHover` 的 `:220`）、
   * 宽 ≥ 128（`POSITIONAL_MIN_RATIO` × 初始宽，官方 `HandlePositionalInput`，`MainMenuButton.cs:297`）。
   * 框架按这条门槛建指针队列（`Drawable.cs:2483-2492`），进队列才发 `HoverEvent`，出队列发 `HoverLostEvent`
   * （`InputManager.cs:657-704`），所以宽度跌到门槛以下，官方同样当作离开。
   */
  function hoverGateOpen(width: number): boolean {
    return pointerInside && expanded && width >= POSITIONAL_MIN_RATIO * initialPx()
  }

  /** 官方 `OnHover` 的开始部分（`:218-232`）：宽度放大；图标转到下一拍的姿态。 */
  function startHover(now: number): void {
    hovered = true
    prevPhase = -1
    // 44（E6）：官方 `OnHover` 里 `sampleHover?.Play()`（`:228`），在展开态与宽度门槛两个前置之后；直接播，没有音高随机、没有节流、不经通用悬停音。
    uiSounds.play({ sample: MENU_BUTTON_HOVER_SAMPLE, tag: `menu-button-hover:${kind}` })
    resizeTo(initialPx() * HOVER_WIDTH_RATIO, now, false) // `:229`
    const beat = resolveBeatSyncFrame(getBeatSyncSource(), now)
    const untilNextBeat = (1 - beat.phase) * beat.beatLength // 官方 `TimeUntilNextBeat`
    clearIcon(now) // `:224` ClearTransforms
    tweenTo(iconRotation, now, rightward ? -BOUNCE_ROTATION : BOUNCE_ROTATION, untilNextBeat, Easing.InOutSine) // `:225`
    tweenTo(iconScaleX, now, HOVER_SCALE, untilNextBeat, Easing.Out) // `:226`
    tweenTo(iconScaleY, now, HOVER_SCALE * BOUNCE_COMPRESSION, untilNextBeat, Easing.Out)
  }

  /**
   * 官方 `OnHoverLost`（`:234-243`）：图标复位（任何状态都做），展开态才把宽度收回。
   * 宽度跌破门槛时若已收起（不展开），这里不改回宽度，与 `:241` 一致。
   */
  function endHover(now: number): void {
    hovered = false
    prevPhase = -1
    clearIcon(now) // `:236` ClearTransforms
    tweenTo(iconRotation, now, 0, ICON_RESET_MS, Easing.Out) // `:237`
    tweenTo(iconLift, now, 0, ICON_RESET_MS, Easing.Out) // `:238` MoveTo(Zero, 500, Out)
    tweenTo(iconScaleX, now, 1, ICON_SCALE_RESET_MS, Easing.Out) // `:239` ScaleTo(One, 200, Out)
    tweenTo(iconScaleY, now, 1, ICON_SCALE_RESET_MS, Easing.Out)
    if (expanded) resizeTo(initialPx(), now, true) // `:241-242`
  }

  /** 每帧与指针进入时判一次门槛：首次同时成立走悬停开始；悬停中不再成立（宽度跌破 128、收起）走悬停结束。 */
  function syncHover(now: number, width: number): void {
    const open = hoverGateOpen(width)
    if (open && !hovered) startHover(now)
    else if (!open && hovered) endHover(now)
  }

  /** 上一帧读取段里读到的布局宽（187：已除以舞台缩放，与 `initialPx()` 同一空间）。指针进出的处理函数用它判门槛、不再当场读几何（那会强制一遍布局；每帧的 `frame()` 本来就逐帧再判，最多晚一帧）。 */
  let lastWidth = 0

  function handleEnter(): void {
    pointerInside = true
    syncHover(performance.now(), lastWidth)
  }

  /** 指针离开：记下不在里面，再判一次。已悬停才有悬停结束（`:234-243`）；没开始过的悬停不发 `OnHoverLost`（框架只对收到过 `HoverEvent` 的按钮发）。 */
  function handleLeave(): void {
    pointerInside = false
    syncHover(performance.now(), lastWidth)
  }

  /**
   * 官方 `HandlePositionalInput`（`MainMenuButton.cs:297`）：指针点击同样过宽度门槛（`宽 / 初始宽 ≥ 0.8`）；
   * 键盘走 `HandleNonPositionalInput`（`:296`），不受它限制。`event.detail > 0` 是真实指针点击，
   * 回车、空格合成的点击 `detail` 是 0，照常触发。
   */
  function handleClick(event: MouseEvent): void {
    // #87：只有 Expanded 接输入（官方 `HandleNonPositionalInput` / `HandlePositionalInput` 都要求 `State == Expanded`，`MainMenuButton.cs:296-297`）。
    // Exploded 的按钮可能还持有 DOM 焦点（刚点过它），回车合成的点击也到这里，所以在这里挡住，不靠 tabindex。
    if (!expanded) return
    const width = buttonEl ? buttonEl.getBoundingClientRect().width / stageScale() : initialPx()
    if (event.detail > 0 && width / initialPx() < POSITIONAL_MIN_RATIO) return
    onActivate()
  }

  /** 官方 `OnNewBeat`（`:197-216`）：悬停时每拍一次。`rightward` 每拍翻转（`:215`）。 */
  function startBeat(now: number, beatLength: number): void {
    const d = beatLength / 2 // 官方 `duration = timingPoint.BeatLength / 2`（`:203`）
    tweenTo(iconRotation, now, rightward ? BOUNCE_ROTATION : -BOUNCE_ROTATION, d * 2, Easing.InOutSine) // `:205`
    // `:207-213`：先上移 10、放大到 1.2（Out），再回落、压到 (1.2, 1.08)（In）。
    tweenThen(iconLift, now, d, BOUNCE_LIFT, 0, Easing.Out, Easing.In)
    tweenThen(iconScaleX, now, d, HOVER_SCALE, HOVER_SCALE, Easing.Out, Easing.In)
    tweenThen(iconScaleY, now, d, HOVER_SCALE, HOVER_SCALE * BOUNCE_COMPRESSION, Easing.Out, Easing.In)
    rightward = !rightward // `:215`
  }

  function writeIcon(now: number): void {
    if (!iconEl) return
    iconEl.style.setProperty('translate', `0px ${sample(iconLift, now) * menuUnit()}px`) // 上移 10 个屏幕单位（117 A-01）
    iconEl.style.setProperty('scale', `${sample(iconScaleX, now)} ${sample(iconScaleY, now)}`)
    iconEl.style.setProperty('rotate', `${sample(iconRotation, now)}deg`)
  }

  // ---------------------------------------------------------------------------------------------
  // 每帧：宽度（JS 接管时）→ 标签透明度（官方 `Update()` `:301-305`）→ 按下层的门槛 → 悬停门槛 → 跟拍与图标。
  // ---------------------------------------------------------------------------------------------

  /** 退场开始那一帧的按钮宽（`ResizeTo(0, …)` 的起点，可能正处在悬停放大的宽度上）；没在退场时是 null。 */
  let exitStartWidth: number | null = null

  function frame(now: number): void {
    if (!buttonEl) return

    // 05e（D319）：退场由主菜单按 `menuExitTimeline.ts` 逐帧给值，悬停与 CSS 过渡都让位（`is-resizing` 关掉过渡；退场期间整屏 `inert`）。
    const exit = getExit()
    if (exit) {
      if (exitStartWidth === null) {
        exitStartWidth = buttonEl.getBoundingClientRect().width / stageScale() // 布局宽（187）
        widthOwned = false
        buttonEl.classList.add('is-resizing')
      }
      const exitWidth = exitStartWidth * exit.buttonWidthFactor
      buttonEl.style.width = `${exitWidth}px`
      buttonEl.style.opacity = String(exit.buttonAlpha)
      if (labelEl) labelEl.style.opacity = String(clamp01((exitWidth / initialPx() - 0.5) / 0.3))
      writeIcon(now)
      return
    }

    // JS 接管宽度的那几段（展开 / 收起、悬停放大与复原）：逐帧写内联宽；走完且回到静止宽就交还给 CSS。
    const domBefore = domWidth
    let written: number | null = null
    if (widthOwned) {
      const last = widthChan.segs[widthChan.segs.length - 1]
      const finished = last === undefined || now >= last.t1
      written = sample(widthChan, now)
      // Exploded 走完时 `widthTargetIsRest` 为假：停在 2 倍宽上（不交还 CSS），直到下一次状态变化。
      if (finished && widthTargetIsRest) releaseWidth()
      else {
        buttonEl.style.width = `${written}px`
        domWidth = written
      }
    }
    if (marginOwned) {
      const last = expandChan.segs[expandChan.segs.length - 1]
      if (last === undefined || now >= last.t1) releaseMargin()
      else writeMargin(sample(expandChan, now))
    }

    // 官方 `content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3, 0, 1)`（`:301-305`）。
    // 这里的 `background.Width` 就是按钮的布局宽；透明度每帧按它写入，展开/收起时跟着宽度走。
    // 46b：布局宽在每帧最先跑的读取段里读（`frameReads`），排在本帧任何写入之前，稳态里不再强制同步重算。
    // 182：展开 / 收起也由 JS 接管之后，读取段读到的是上一帧写完、帧末布局出来的宽。原先 CSS 过渡走的那几段，读取段读到的是本帧的宽（过渡在 rAF 之前就走了一步）；
    // 现在把读到的屏上宽按「本帧写的内联宽 / 读取时的内联宽」推一步，得到本帧写完之后的屏上宽，标签透明度、按下层、悬停门槛与原先同帧。
    // 187：读到的屏上宽先除以读取时的舞台缩放（Initial 态与工具栏滑动中舞台比 `u` 大约 5%），换回布局空间，与 `initialPx()` 同一空间——官方 `background.Width / initialSize.X`
    // 两边都在布局空间里（`:301-305`）。`05f` U7 的公式也按布局空间逐帧对。读取时内联宽为 0（展开延迟期）或没有内联宽（交给 CSS）时不推，用读到的宽。
    const reading = layoutWidth ? layoutWidth.current() : readWidth()
    const measured = reading.screenWidth / reading.scale
    const width = written !== null && domBefore !== null && domBefore > 1 ? measured * (written / domBefore) : measured
    lastWidth = width
    const rest = initialPx()
    if (labelEl) labelEl.style.opacity = String(clamp01((width / rest - 0.5) / 0.3))
    // 按下的白层只在宽 ≥ 0.8 × 初始宽时出现（官方 `OnMouseDown` 是指针输入，过 `HandlePositionalInput` 的门槛，`:297`）；
    // `:active` 的规则只在带这个类时生效（见样式）。
    buttonEl.classList.toggle('is-pressable', width >= POSITIONAL_MIN_RATIO * rest)
    // 悬停门槛每帧判一次：宽度在展开或收起的过渡里跨过 128 的那一帧，悬停就在那一帧开始或结束（R12）。
    syncHover(now, width)

    if (hovered) {
      const beat = resolveBeatSyncFrame(getBeatSyncSource(), now)
      if (prevPhase >= 0 && beat.phase < prevPhase) startBeat(now, beat.beatLength)
      prevPhase = beat.phase
    } else {
      prevPhase = -1
    }
    writeIcon(now)
  }

  /** 按钮的布局宽，每帧在读取段里读一次（见 `frame()` 里的注释）。 */
  let layoutWidth: PerFrameReading<{ screenWidth: number; scale: number }> | null = null
  /** 屏上宽与同一时刻的舞台缩放，在同一次读取里取（读取段里读到的 DOM 是上一帧写完的状态，`liveMenuUnit()` 此刻也还是上一帧的值：`App.svelte` 的写入在后面的 rAF 里）。 */
  function readWidth(): { screenWidth: number; scale: number } {
    return { screenWidth: buttonEl?.getBoundingClientRect().width ?? 0, scale: stageScale() }
  }

  $effect(() => {
    let handle = 0
    if (buttonEl) expandTokens = readExpandTokens(buttonEl)
    const width = perFrameReading(frameReads, readWidth)
    layoutWidth = width
    const tick = (): void => {
      frame(performance.now())
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(handle)
      width.dispose()
      layoutWidth = null
    }
  })

  // ---------------------------------------------------------------------------------------------
  // 触发（官方 `trigger()`，`:284-294`）：白色层直接到 0.9，再 800 ms OutExpo 淡出。
  // 官方是在输入处理里同步置位（`:291-293`），同一帧就画出来。这里照做：在 `triggerCount` 的效果里
  // 直接对白色层调 `animate()`，不经过 `requestAnimationFrame`，也不用「先清类、下一帧加回」的写法。
  // 白色层是 `.mm-button-fill` 的 `::after`，用 `pseudoElement` 选它（写 `::after` 字符串即可）。
  // 动画的时长与缓动从计算样式读（`--duration-click-flash`、`--ease-out-expo`），不在脚本里写死。
  // 点击与键盘回车/空格都会走父组件的 `onActivate`，父组件同时把 `triggerCount` +1。
  // ---------------------------------------------------------------------------------------------

  let lastTrigger = untrack(() => triggerCount)
  $effect(() => {
    const n = triggerCount
    if (n === lastTrigger) return
    lastTrigger = n
    if (!fillEl) return
    // 官方 `ClearTransforms()`（`:291`）：正在走的淡出先停掉，再从 0.9 重新开始。
    flashAnim?.cancel()
    const cs = getComputedStyle(fillEl)
    flashAnim = animateNow(fillEl, [{ opacity: 0.9 }, { opacity: 0 }], {
      pseudoElement: '::after',
      duration: cssMs(cs.getPropertyValue('--duration-click-flash')),
      easing: cs.getPropertyValue('--ease-out-expo').trim(),
    }) // 不写 fill：动画结束后回到 CSS 的值（0，或按住时的 0.1），不压住 `:active`
  })
</script>

<!-- 键盘与点击的触发路径都经过 `onActivate`（见 `MainMenu.svelte` 的 `handleActivatePlay()` / `handleActivateSettings()`）。 -->
<button
  type="button"
  class="mm-button"
  class:is-expanded={expanded}
  class:is-exploded={state === 'exploded'}
  data-role={kind}
  data-side={side}
  data-state={state}
  data-testid="menu-button-{kind}"
  style:--mm-button-width={INITIAL_WIDTH}
  tabindex={expanded ? 0 : -1}
  onclick={handleClick}
  onpointerenter={handleEnter}
  onpointerleave={handleLeave}
  aria-label={label}
  use:refAction
  bind:this={buttonEl}
>
  <span class="mm-button-fill" bind:this={fillEl} aria-hidden="true"></span>
  <span class="mm-button-label" bind:this={labelEl}>
    <span class="mm-button-icon" bind:this={iconEl} aria-hidden="true">
      {#if kind === 'play'}
        <!-- 46f（D2）：开始游玩用原创几何的圆形标志（实心圆加一圈环）。官方这一格是 OsuIcon.Logo（ButtonSystem.cs:178），字形不可抄；本仓的标志也是圆形。环宽 2.5 与 FA 实心图标的笔画同重（视觉循环第一轮定），盘径 3.5 让环与盘之间的空隙与环宽相称（第二轮定）。 -->
        <svg class="mm-play-mark" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" stroke-width="2.5" />
          <circle cx="8" cy="8" r="3.5" />
        </svg>
      {:else if kind === 'settings'}
        <Icon name="cog" />
      {:else if kind === 'back'}
        <!-- #87：官方是 OsuIcon.PrevCircle（`ButtonSystem.cs:116`），字形不可抄；用已登记的 Font Awesome。 -->
        <Icon name="chevron-left" />
      {:else if kind === 'solo'}
        <!-- #87：官方是 OsuIcon.Player（`ButtonSystem.cs:152`），字形不可抄；用已登记的 Font Awesome。 -->
        <Icon name="play-circle" />
      {:else}
        <!-- #87：Roam 是本仓新增（官方没有），图标取已登记的 Font Awesome `random`。 -->
        <Icon name="random" />
      {/if}
    </span>
    <span class="mm-button-text">{label}</span>
  </span>
</button>

<style>
  /* 官方 `ButtonArea.BUTTON_AREA_HEIGHT`（高，`ButtonArea.cs:26`）；宽度见下面 `.is-expanded`（`ButtonSystem.cs:38-39`、`MainMenuButton.cs:74`）。
   * 不裁剪（票面 R1）：官方背景是 Masking 容器，但阴影是它的 edge effect，画在遮罩之外（`MainMenuButton.cs:102`、`:104-110`），
   * 所以这里不写 `overflow: hidden`，阴影才露得出来。 */
  .mm-button {
    flex: none;
    position: relative;
    isolation: isolate;
    /* 117（A-01）：长度都是官方屏幕单位（`--u`，`menuUnit.ts`）。 */
    height: calc(var(--u) * 100);
    width: 0;
    z-index: 1;
    cursor: pointer;
    border: none;
    padding: 0;
    /* 117（A-10）：按钮自己没有底色。官方背景是斜切的遮罩容器（`MainMenuButton.cs:104-110`、`:167-175`），斜边外面直接是搁板；
     * 浏览器给 `<button>` 的默认底色（`color-scheme: dark` 下是 rgb(107, 107, 107)）会从斜切填充盖不到的两个角露出来。 */
    background: none;
    appearance: none;
    /* 117（A-20）：矩形按钮盒的焦点环关掉，改画在斜切的填充上（见下面 `.mm-button-fill` 的焦点规则）。 */
    outline: none;
    /* 收起：整体透明度为 0。官方 `animateState()` 的收起分支是 `this.FadeOut(500)`（`MainMenuButton.cs:337`），默认缓动即线性。 */
    opacity: 0;
    /* 182：CSS 只过渡 opacity。宽度与负外边距的展开 / 收起由脚本在 rAF 里逐帧写（`startExpand()`）：它们的 CSS 过渡在 rAF 之前弄脏布局，每帧多一遍布局。 */
    transition: opacity var(--duration-menu-expand) linear;
  }
  /* 05f：按钮行以 logo 占位为原点排（官方 `FlowContainerWithOrigin`，`CentreTarget = LogoFacade`，`ButtonSystem.cs:134/137`）。
   * 设置贴占位的左缘外侧、只向左长；开始游玩贴右缘外侧、只向右长。`.mm-row` 是网格，列宽见 `MainMenu.svelte`。 */
  /* #87：两侧各是一个弹性行（`MainMenu.svelte` 的 `.mm-side`），左侧行靠 logo 右对齐、右侧行靠 logo 左对齐；按钮在行里按官方次序排。 */
  /* 05d 号票（DEBTS D97）：离开 Initial 时，按钮的展开变换（宽度与负边距）推迟 `--mm-expand-delay`（150 ms）。
   * 官方 `ButtonSystem.cs:441` 的 `BeginDelayedSequence(150)` 包住 `b.ButtonSystemState = state`，里面
   * `MainMenuButton.animateState()`（`MainMenuButton.cs:328-360`）的 `background.ResizeTo(...)`、`FadeIn` 是变换，
   * 被推迟；`State` / `buttonSystemState` 赋值、`IsPresent`（`:81` 起，`state == Expanded` 即可见）与
   * `HandleNonPositionalInput`（`:296`）是立即生效的属性，不推迟——对应这里的 `tabindex` 与键盘焦点
   * （模板里 `expanded` 一变就生效，`MainMenu.svelte` 的 `handleActivateLogo()` 同一刻把焦点送到「开始游玩」）。
   * 官方 `HandlePositionalInput`（`:297`）要求 `background.Width / initialSize.X >= 0.8`，宽度没动之前本来就点不到；
   * 这里宽度在延迟期里保持 0，同样点不到。
   * 延迟只给展开方向。宽度与负外边距（182 起由脚本逐帧写，`startExpand()`）按 `expanded` 的方向取延迟：展开读 `--mm-expand-delay`，收起（回 Initial，
   * 官方 `lastState == TopLevel` 时延迟 0）不带。opacity 仍是 CSS 过渡，两条规则各写各的：基础规则 `.mm-button` 的 `transition` 是收起方向，不带延迟；
   * 下面 `.is-expanded` 规则重写整条 `transition`、末尾加延迟，是展开方向。
   * CSS 过渡取「变化之后」那一侧的样式：展开时变化之后 = `.is-expanded` 规则（带延迟），收起时变化之后 = 基础规则（无延迟）。
   * 变量在 `MainMenu.svelte` 的 `.menu-stage` 上声明；兜底 0ms 让本组件脱离主菜单使用时不带延迟。
   * 收起不漏延迟的计时读数：`tests/05d-main-menu-expand-delay.spec.ts` 第二条用例（`05d-collapse` annotation）。 */
  .mm-button.is-expanded {
    /* INITIAL_WIDTH（脚本，内联在 `--mm-button-width`），即 BUTTON_WIDTH 140 + WEDGE_WIDTH 20，`MainMenuButton.cs:74`；Roam 没有楔形，140。 */
    width: calc(var(--u) * var(--mm-button-width, 160));
    opacity: 1; /* 展开：整体透明度淡入到 1，官方 `FadeIn(expand_duration / 6f)`（`MainMenuButton.cs:351`），见 `--duration-menu-expand-fade` */
    transition: opacity var(--duration-menu-expand-fade) linear var(--mm-expand-delay, 0ms);
  }
  /* 官方 `WEDGE_WIDTH=20` 的负向重叠（`Flow.Spacing=(-WEDGE_WIDTH,0)`），让相邻楔形互相咬合。 */
  .mm-button.is-expanded[data-side='left'],
  .mm-button.is-exploded[data-side='left'] {
    margin-right: calc(var(--u) * -20);
  }
  .mm-button.is-expanded[data-side='right'],
  .mm-button.is-exploded[data-side='right'] {
    margin-left: calc(var(--u) * -20);
  }
  /* #87：官方 Exploded（`MainMenuButton.cs:354-358`）：`FadeOut(explode_duration / 4 × 3)` = 150 ms，线性；宽度由脚本写（2 倍，200 ms OutExpo）。 */
  .mm-button.is-exploded {
    opacity: 0;
    transition: opacity calc(var(--duration-menu-expand) * 0.3) linear;
  }
  /* 05f：JS 接管宽度的悬停放大与复原（见脚本里的 `resizeTo()`）、以及退场时，CSS 的 opacity 过渡让位。 */
  /* `is-resizing` 由脚本的 `classList` 命令式加减（见 `resizeTo()` / `releaseWidth()`），模板里看不见，所以用 `:global`。 */
  .mm-button:global(.is-resizing) {
    transition: none;
  }

  .mm-button-fill {
    position: absolute;
    inset: 0;
    z-index: -1;
    transform: skewX(calc(var(--shear-angle) * -1));
    transform-origin: center;
    /* 官方 `MainMenuButton.cs:104-110`：背景容器的 EdgeEffect，黑 0.2、`Radius = 8`、`Roundness = 5`。
     * 官方的填充本身是直角（容器没有圆角），阴影形状由 `CompositeDrawable.DrawNode.cs:118-138` 决定：
     * 外扩 `Radius`（8）、圆角 = 容器圆角 0 + `Radius` + `Roundness` = 13、透明度在这 8 px 里衰减（`BlendRange = Radius`）。
     * CSS 的 `box-shadow` 模糊 8px 也是「向外 8 px、边缘渐隐」，结构一致；这里不追圆角 13 的像素形状（票面 R2）。
     * 填充去掉了 `border-radius`，所以填充角是直的。
     * 观感（本站设计系统，`docs/design-system.md`）：底换成深石墨、圆角取阶梯的 `--radius-xs`（斜切之后四角是平行四边形的圆角），左侧一条同斜度的实色色条（`::before`）；
     * 斜切的结构、尺寸、阴影与白色加法层（`::after`）都不动。`overflow: hidden` 让色条与白层跟着圆角裁，不裁自己的 `box-shadow`。 */
    border-radius: var(--radius-xs);
    overflow: hidden;
    background: var(--surface-2);
    transition: background-color var(--duration-fast) var(--ease-out-quint);
    box-shadow: 0 0 calc(var(--u) * 8) hsl(0 0% 0% / 0.2);
  }
  /* 色条：与填充同斜（它在斜切的填充里面），宽 5 个屏幕单位，放在按钮朝外的那条边上。设置在左缘；开始游玩的左缘整段压在 logo 底下
   * （按钮行以 logo 占位为原点，`ButtonSystem.cs:134`、`:137`；展开态 logo 缩到 0.5，仍盖住按钮左侧约 60 个单位），色条放在那里看不见，所以改放右缘。这是相对「左侧色条」的偏离。 */
  .mm-button-fill::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: calc(var(--u) * 5);
    background: var(--text-tertiary);
    pointer-events: none;
  }
  .mm-button[data-side='right'] .mm-button-fill::before {
    left: auto;
    right: 0;
    background: var(--accent);
  }
  /* #87：Play 子菜单的色条。Solo 与开始游玩同色（官方两者同为 (102, 68, 204)，`ButtonSystem.cs:152`、`:178`）；Roam 占 Multi 的位置，取深一档
   * （官方 Multi 比 Solo 暗一点，`:153`）；返回取灰（官方是暗灰蓝 (51, 58, 94)，`:116`）。官方色值不抄，都用本站令牌。 */
  .mm-button[data-role='roam'] .mm-button-fill::before {
    background: var(--accent-strong);
  }
  .mm-button[data-role='back'] .mm-button-fill::before {
    background: var(--text-muted);
  }
  /* 悬停提亮一档（纯 CSS，不碰官方的放大与图标节拍）；按下与触发的白层仍是 `::after`。 */
  .mm-button:hover .mm-button-fill {
    background: var(--surface-4);
  }
  /* 117（A-20）：键盘焦点环画在斜切的填充上（跟着斜边走），向里收 3 个单位、不伸出搁板；只在按钮宽到能接收指针（`is-pressable`，
   * 宽 ≥ 0.8 × 初始宽，`frame()` 里按宽度加减）时才画——展开的头 150 ms 按钮宽还是 0，不在 logo 旁画空框。官方没有键盘焦点环（无对应物）。
   * 环宽 2 个单位、但不细于 2 CSS px（WCAG 2.4.13 的下限；1280×720 时 2u 只有 1.78 px，截图里在灰底上看不清）。 */
  .mm-button:global(.is-pressable):focus-visible .mm-button-fill {
    outline: max(2px, calc(var(--u) * 2)) solid var(--focus-ring);
    outline-offset: calc(var(--u) * -3);
  }
  /* 底色：官方 `MainMenuButton.cs:167-175` 是一块纯色 Box（`Colour = accentColour`，设置 `ButtonSystem.cs:112` 的 (85, 85, 85)、开始游玩 `:152` 的 (102, 68, 204)），没有渐变、没有彩色投影。
   * 本站把两格都收到深石墨底（上面 `.mm-button-fill`），官方的按钮色退成左侧色条的颜色（设置取灰、开始游玩取主色 `--accent`）；官方色值不抄。
   * 对比度：文字 `--text-primary` 压在 `--surface-2` 上 17:1，悬停的 `--surface-4` 上 14.8:1。 */

  /* 白色加法层（官方 `boxHoverLayer`，`MainMenuButton.cs:121-129`：白、`Blending = Additive`、平时 `Alpha = 0`）。
   * `mix-blend-mode: plus-lighter` 即加法混合（与 `MenuLogo.svelte` 的白色闪光同款写法）。 */
  .mm-button-fill::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: hsl(0 0% 100%);
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
    /* 官方 `OnMouseDown` 的 `FadeTo(0.1, 1000, Easing.OutQuint)`（`:252-256`）与 `OnMouseUp` 的
     * `FadeTo(0, 1000, Easing.OutQuint)`（`:258-262`）都用这一条过渡。 */
    transition: opacity var(--duration-press-layer) var(--ease-out-quint);
  }
  /* 按下：层淡到 0.1（`:254`）；松开时过渡回 0（`:260`）。只在宽 ≥ 0.8 × 初始宽时生效（脚本按宽度给按钮加 `is-pressable`，见 `frame()`）。
   * `is-pressable` 由脚本命令式加减，模板里看不见，Svelte 会把这条选择器当成没用的删掉，所以用 `:global`（同 `is-resizing`，见上）。 */
  .mm-button:global(.is-pressable):active .mm-button-fill::after {
    opacity: 0.1;
  }
  /* 触发闪光（官方 `trigger()`，`:291-293`）不写在这里：脚本的触发效果对 `::after` 调 `animate()`，同一帧起播，结束后回到这里的 CSS 值。 */

  /* 内容层（官方 `content` 容器，`MainMenuButton.cs:132-138`）。Padding 落在它上面（`:41`、`:59-63`），挨着 logo 的一侧留 20 px：
   * 设置 `Padding.Right = WEDGE_WIDTH`（`ButtonSystem.cs:113-115`），开始游玩 `Padding.Left = WEDGE_WIDTH`（`:179-181`）。
   * 图标与文字都放在这一格的同一个单元里，靠外边距定位（见下面两条），所以内边距就是它们居中的那个区域。 */
  .mm-button-label {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    white-space: nowrap;
    /* 透明度不写在 CSS 里：脚本每帧按宽度写入（官方 `Update()` `:301-305`），见 `frame()`。 */
    opacity: 0;
    pointer-events: none;
  }
  .mm-button[data-side='left'] .mm-button-label {
    padding-right: calc(var(--u) * 20);
  }
  /* Roam 没有 Padding（官方 Multi，`ButtonSystem.cs:153`）。 */
  .mm-button[data-side='right']:not([data-role='roam']) .mm-button-label {
    padding-left: calc(var(--u) * 20);
  }

  /* 图标（官方 `SpriteIcon`，`MainMenuButton.cs:152-161`）：`Anchor = Origin = Centre`、`Size = 32`、`Margin.Top = -4`。
   * 框架的布局原点 = 锚点位置 − 外边距的左、上（`Drawable.cs:1169-1171`），所以中心上移 4 / 2 = 2 px（`LayoutSize` 把外边距
   * 算进布局尺寸，`:868`、`:887-892`）。旋转、缩放的支点是 `OriginPosition`（`:1159-1171`）= (16, 18)，比几何中心低 2 px，
   * 所以 `transform-origin: 16px 18px`。`Shadow = true` 时阴影取 `SpriteIcon` 的默认参数：颜色 (0,0,0,0.2)（`SpriteIcon.cs:73`）、
   * 偏移 (0,2)（`:91`），即 `drop-shadow(0 2px 0 rgb(0 0 0 / 0.2))`，没有模糊。 */
  .mm-button-icon {
    grid-area: 1 / 1;
    align-self: center;
    justify-self: center;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1em;
    height: 1em;
    font-size: calc(var(--u) * 32);
    line-height: 1;
    /* #159：触屏下按钮名放大到 12 px 时（见 `.mm-button-text`），图标往上让出按钮名多出来的那截行高（字号差 × 1.5，按钮名的行高）；桌面字号差为 0，位置不变。 */
    margin-top: calc(var(--u) * -4 - (max(calc(var(--u) * 16), var(--mm-min-text, 0px)) - var(--u) * 16) * 1.5);
    color: var(--text-primary);
    transform-origin: calc(var(--u) * 16) calc(var(--u) * 18);
    filter: drop-shadow(0 calc(var(--u) * 2) 0 hsl(0 0% 0% / 0.2));
  }
  .mm-play-mark {
    display: block;
    width: 1em;
    height: 1em;
    overflow: visible;
  }
  /* 文字（官方 `OsuSpriteText`，`MainMenuButton.cs:139-151`）：`Anchor = Origin = BottomCentre`、`Margin = (Left -3, Bottom 7)`。
   * 底边距内容层底 7 px，水平中心左移 3 / 2 = 1.5 px。`Shadow = true`（`OsuSpriteText.cs:19`）的阴影由全局 `:where(*)` 给出（46d2b 验过）。
   * 字号 16 px = `OsuFont.DEFAULT_FONT_SIZE`（`OsuFont.cs:16`，`Default` 用它，`:62`）。
   * 字重（R11）：`OsuSpriteText` 没设 `Font`，用 `OsuFont.Default`（`OsuSpriteText.cs:20`），即 `GetFont(weight: Medium)`（`OsuFont.cs:62`）；
   * Torus 没有 Medium，退回 Regular（`OsuFont.cs:134-141`），所以取 400。 */
  .mm-button-text {
    grid-area: 1 / 1;
    align-self: end;
    justify-self: center;
    margin: 0 0 calc(var(--u) * 7) calc(var(--u) * -3);
    /* #159：触屏下不小于 12 px（`MainMenu.svelte` 在 `.menu-stage` 上写 `--mm-min-text`；桌面不写，= 16 单位）。横屏手机按钮系统缩小后 16 单位只有 7–8 px；
     * 12 px 的按钮名在 140 单位宽的按钮里放得下（`tests/159b-…` 量过）。 */
    font-size: max(calc(var(--u) * 16), var(--mm-min-text, 0px));
    font-weight: var(--font-weight-medium);
    /* D403：官方没给文字设颜色（`MainMenuButton.cs:139-151`），`OsuSpriteText` 默认白色；石墨底上取 `--text-primary`，字保持直立（斜的只有底）。 */
    color: var(--text-primary);
  }
</style>
