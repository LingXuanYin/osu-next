// 应用级光标层（17e 段 A）：官方 `GlobalCursorDisplay` + `MenuCursorContainer` 的显隐与切换逻辑，不碰 DOM、不读时钟。
// 浏览器端的接线（事件监听、每帧驱动、画光标）在 `MenuCursor.svelte`；本文件只认「输入事件 + 每帧 `frame(now)`」。
//
// 出处（osu `pinned-b11b274d`）：
//   · 提供者切换：`GlobalCursorDisplay.cs:53-92`（`Update`）。指针悬停处有「提供用户光标」的元素时显示它的光标、菜单光标收起；没有时显示菜单光标。
//     一次输入都没有、或当前屏幕不要光标（`ShowCursor` 为假）时，全部收起（`:63-69`）。
//   · 菜单光标的可见性：`MenuCursorContainer.cs:94-128`（`updateState` / `getCursorVisibility`）；最近一次输入是否来自鼠标：`MouseInputDetector`（`:263-285`）。
//   · 空闲：`GameIdleTracker(6000)`（`OsuGame.cs:1088`）= `IdleTracker`（`IdleTracker.cs:29-100`）+ `AllowIdle = FocusedDrawable == null`（`GameIdleTracker.cs:25`）。
//   · 屏幕是否要光标 / 是否在非鼠标输入时隐藏：`OsuGame.cs:1065`、`:1727`（`CursorVisible`，启动屏为假，`StartupScreen.cs:17`）、`:1810`（`HideMenuCursorOnNonMouseInput`，只有 `Player` 为真，`Player.cs:73`）。
// 触屏分支（#159）：最近一次指针输入来自触屏、且设置 `GameplayCursorDuringTouch` 关着时，菜单光标收起（`GlobalCursorDisplay.cs:63-69`，
// `hasValidInput = lastMouseSource != null && (showDuringTouch || lastMouseSource is not ISourcedFromTouch)`）。按每次输入的来源判，不按设备：
// 带触屏的笔记本换回鼠标，光标就回来。游玩光标的同一条规则在 `cursorVisuals.ts` 的 `gameplayCursorVisible`，这里不改提供者的悬停判定。
import { MenuCursorMotion, type MenuCursorPose } from './menuCursorMotion.ts'
import { cursorTapOnDown, cursorTapOnUp, cursorTapSound, type CursorTapSound } from '../audio/ui/uiSoundRules.ts'

export interface CursorDisplayOptions {
  readonly windowActive?: boolean
  /** 44 E12：菜单光标的按下 / 松开点击音的出口（官方 `playTapSample`，`MenuCursorContainer.cs:237-248`）；不给就不出声。 */
  readonly playTap?: (tap: CursorTapSound) => void
  /** 点击音音高的随机源，缺省 `Math.random`；单测钉死用。 */
  readonly random?: () => number
  /** 视口宽度（像素），点击音声像的分母（官方 `DrawWidth`）；缺省读 `window.innerWidth`。 */
  readonly viewportWidth?: () => number
  /** #159：设置「触屏时显示光标」（官方 `GameplayCursorDuringTouch`，默认关），每帧读一次；不给就是关。 */
  readonly showDuringTouch?: () => boolean
}

/** 指针悬停的「元素链」只需要能往上走：DOM 的 `Element` 满足。单测用假节点。 */
export interface HoverNode {
  readonly parentElement: HoverNode | null
}

/**
 * 光标提供者（官方 `IProvideCursor`）：声明「我悬停时由我显示光标」。
 * `providing` 对应 `ProvidingUserCursor`（如 `DrawableRuleset.cs:390`：有游玩光标且不是回放），每帧读一次；
 * `contains` 对应 `ReceivePositionalInputAt`（悬停区，如 `CatchPlayfield.cs:37-39` 只看横向），不给就是整个元素。坐标是页面客户端坐标。
 */
export interface CursorProvider {
  readonly providing: () => boolean
  readonly contains?: (clientX: number, clientY: number) => boolean
}

export interface CursorDisplayHost {
  /** 指针下最上层的元素（`document.elementFromPoint`，跳过 `pointer-events: none`）。 */
  elementFromPoint(x: number, y: number): HoverNode | null
  /** 有元素占着输入焦点（文本框之类；官方 `InputManager.FocusedDrawable != null`）。 */
  inputFocused(): boolean
}

/** `GameIdleTracker(6000)`（`OsuGame.cs:1088`）。 */
const IDLE_AFTER_MS = 6000

export interface MenuCursorFrame {
  /** 有没有收到过任何鼠标输入（官方 `lastMouseSource != null`）；没有时位置无意义。 */
  readonly hasPointer: boolean
  readonly x: number
  readonly y: number
  readonly pose: MenuCursorPose
}

export class CursorDisplay {
  private readonly motion = new MenuCursorMotion()
  /** 登记着的提供者。不用 `WeakMap`：要知道有没有（`size`），注销函数负责删掉，不会留住已卸载的节点。 */
  private readonly providers = new Map<HoverNode, CursorProvider>()

  private hasPointer = false
  private x = 0
  private y = 0
  /** 屏幕要不要光标（官方 `GlobalCursorDisplay.ShowCursor`）。 */
  private showCursor = true
  /** 当前屏幕是否在「最近一次输入不是鼠标」时隐藏菜单光标（官方 `HideCursorOnNonMouseInput`）。 */
  private hideOnNonMouseInput = false
  /** #159：最近一次指针输入来自触屏（官方 `lastMouseSource is ISourcedFromTouch`）。 */
  private lastSourceTouch = false
  /** 官方 `lastInputWasMouse` 初值为假（`new Bindable<bool>()`）。 */
  private lastInputWasMouse = false
  /** 官方 `game.IsActive`。 */
  private windowIsActive: boolean
  private lastInteractionMs: number | null = null
  /** 此刻是否有鼠标键按着（只用来在松开事件丢了时自愈，见 `pointerMove`）。 */
  private pressed = false
  /** 菜单光标是不是当前的光标（官方 `State.Value == Visible`）。 */
  private menuActive = false
  /** 官方 `MenuCursorContainer.visible`：上一次判出的组合可见性。 */
  private visible = false
  private hovered: HoverNode | null = null
  /**
   * 274：命中检测的缓存。`hoverDirty` 为真时下一次 `resolveHoveredProvider` 重做命中检测（`elementFromPoint` 加各提供者的 `contains`），
   * 结果存成 `hoverChain`（指针下元素往上的、登记过且悬停区含指针的提供者，由内到外）；否则每帧只对这条链问 `providing()`。
   * 置脏：指针位置变了、提供者登记 / 注销、屏幕要不要光标变了、宿主报告布局变了（`invalidateHover`）。
   */
  private hoverDirty = true
  private hoverChain: HoverNode[] = []
  private lastFrameMs: number | null = null

  private readonly host: CursorDisplayHost
  private readonly playTap: ((tap: CursorTapSound) => void) | undefined
  private readonly random: () => number
  private readonly viewportWidth: () => number
  private readonly showDuringTouch: () => boolean

  constructor(host: CursorDisplayHost, options?: CursorDisplayOptions) {
    this.host = host
    this.windowIsActive = options?.windowActive ?? true
    this.playTap = options?.playTap
    this.random = options?.random ?? Math.random
    this.viewportWidth = options?.viewportWidth ?? (() => (typeof window === 'undefined' ? 0 : window.innerWidth))
    this.showDuringTouch = options?.showDuringTouch ?? (() => false)
  }

  // ---- 点击音（44 E12，官方 `MenuCursorContainer.OnMouseDown` / `OnMouseUp`，`MenuCursorContainer.cs:175-216`） ----

  /**
   * 任一鼠标键按下（官方每个键各一次 `OnMouseDown`，所以接线用 DOM 的 `mousedown`，不用只在第一个键上触发的 `pointerdown`）。
   * 只在菜单光标是当前光标时响（官方 `State.Value == Visibility.Visible`，即 `menuActive`；空闲淡出不算，那只是 PopOut，State 仍是 Visible）。不节流。
   */
  buttonDown(): void {
    const base = cursorTapOnDown(this.menuActive && this.validInput())
    if (base !== null) this.emitTap(base)
  }

  /** 任一鼠标键松开；`buttonsRemaining` 是松开之后仍按着的键位掩码（DOM `MouseEvent.buttons`）。所有键都松开才播。 */
  buttonUp(buttonsRemaining: number): void {
    const base = cursorTapOnUp(this.menuActive && this.validInput(), buttonsRemaining !== 0)
    if (base !== null) this.emitTap(base)
  }

  private emitTap(base: number): void {
    this.playTap?.(cursorTapSound(base, this.x, this.viewportWidth(), this.random))
  }

  // ---- 屏幕与窗口的状态 ----

  setShowCursor(show: boolean): void {
    if (show !== this.showCursor) this.hoverDirty = true
    this.showCursor = show
  }

  setHideOnNonMouseInput(hide: boolean): void {
    this.hideOnNonMouseInput = hide
  }

  windowActive(active: boolean, _nowMs: number): void {
    this.windowIsActive = active
  }

  // ---- 提供者 ----

  /** 登记一个提供者，返回注销函数。 */
  registerProvider(node: HoverNode, provider: CursorProvider): () => void {
    const hadAny = this.providers.size > 0
    this.providers.set(node, provider)
    this.hoverDirty = true
    if (!hadAny) this.notifyPresence(true)
    return () => {
      if (this.providers.get(node) === provider) {
        this.providers.delete(node)
        this.hoverDirty = true
        if (this.providers.size === 0) this.notifyPresence(false)
      }
    }
  }

  private readonly presenceListeners = new Set<(has: boolean) => void>()

  private notifyPresence(has: boolean): void {
    for (const listener of [...this.presenceListeners]) listener(has)
  }

  /** 「有没有登记着的提供者」在 0 与非 0 之间切换时通知（宿主据此只在需要命中检测的屏幕上盯布局）；返回取消函数。 */
  onProvidersPresence(listener: (has: boolean) => void): () => void {
    this.presenceListeners.add(listener)
    return () => void this.presenceListeners.delete(listener)
  }

  /**
   * 274：宿主报告「指针下的元素可能变了」（DOM 增删、类名 / 属性变化、过渡与动画、窗口尺寸变化；接线在 `menuCursorService.ts`）。
   * 下一帧重做命中检测。官方每帧都看悬停（`GlobalCursorDisplay.cs:76-91`），在浏览器里那是一次同步布局读取，所以只在指针动了或布局动了的时候做。
   */
  invalidateHover(): void {
    this.hoverDirty = true
  }

  /** 有没有登记着的提供者（没有时命中检测恒不做，宿主也就不必盯动画）。 */
  hasProviders(): boolean {
    return this.providers.size > 0
  }

  /** 这个节点是不是登记着的提供者（宿主据此决定它的 `style` 变化要不要算布局变化）。 */
  isProviderNode(node: HoverNode): boolean {
    return this.providers.has(node)
  }

  /** 上一帧判出的悬停提供者是不是它。游玩区用它决定游玩光标显不显示（官方 `currentOverrideProvider.Cursor.Show()` / `Hide()`）。 */
  isProviderHovered(node: HoverNode): boolean {
    return this.hovered === node
  }

  /** 最近一次鼠标输入的页面客户端坐标；从未有鼠标来源（官方 `lastMouseSource == null`）时为空。146：恢复门问「光标中心在不在游玩区内」（`OsuResumeOverlay.cs:69`）。 */
  pointerPosition(): { readonly x: number; readonly y: number } | null {
    return this.hasPointer ? { x: this.x, y: this.y } : null
  }

  // ---- 输入事件（时间是调用方的毫秒时基，与 `frame` 的 `now` 同一个） ----

  /**
   * #159：这次指针事件的来源（DOM `PointerEvent.pointerType`），在 `pointerMove` / `pointerDown` / `pointerUp` 之前调。
   * 只有 'touch' 算触屏（官方 `ISourcedFromTouch`）；笔与鼠标都不算。
   */
  pointerSource(pointerType: string): void {
    this.lastSourceTouch = pointerType === 'touch'
  }

  /** 官方 `hasValidInput`（`GlobalCursorDisplay.cs:64`）：有过指针输入，且不是「触屏来源、设置又关着」。 */
  private validInput(): boolean {
    return this.hasPointer && (!this.lastSourceTouch || this.showDuringTouch())
  }

  /** 记下指针位置；位置变了（或第一次有位置）就要重做命中检测。 */
  private setPointer(x: number, y: number): void {
    if (!this.hasPointer || x !== this.x || y !== this.y) this.hoverDirty = true
    this.hasPointer = true
    this.x = x
    this.y = y
  }

  pointerMove(x: number, y: number, buttons: number, nowMs: number): void {
    this.setPointer(x, y)
    this.lastInputWasMouse = true
    this.noteInteraction(nowMs)
    // 松开事件有时丢（窗口外松开、浏览器菜单吞掉）：移动事件里已经没有按键就当作松开。
    if (this.pressed && buttons === 0) this.pointerUp(x, y, 0, nowMs)
    this.motion.mouseMove(x, y, nowMs)
  }

  /** `rotateEnabled`：此刻的设置 `CursorRotation`（官方 `MenuCursorContainer.cs:185` 在按下时读它）。 */
  pointerDown(x: number, y: number, nowMs: number, rotateEnabled: boolean): void {
    this.setPointer(x, y)
    this.lastInputWasMouse = true
    this.noteInteraction(nowMs)
    this.pressed = true
    if (this.menuActive) this.motion.mouseDown(x, y, nowMs, rotateEnabled)
  }

  /** `buttonsRemaining`：松开之后还按着的键（位掩码，0 表示都松了）。 */
  pointerUp(x: number, y: number, buttonsRemaining: number, nowMs: number): void {
    this.setPointer(x, y)
    this.noteInteraction(nowMs)
    if (buttonsRemaining === 0) this.pressed = false
    this.motion.mouseUp(buttonsRemaining !== 0, nowMs)
  }

  /** 按键按下。重复的按键不算「最近一次输入不是鼠标」（`MouseInputDetector` 的 `!keyDown.Repeat`），但算一次交互（`IdleTracker.Handle`）。 */
  keyDown(repeat: boolean, nowMs: number): void {
    this.noteInteraction(nowMs)
    if (!repeat) this.lastInputWasMouse = false
  }

  keyUp(nowMs: number): void {
    this.noteInteraction(nowMs)
  }

  /** 窗口失焦时到来的输入不刷新空闲计时（`IdleTracker.cs:73-77`：失焦时 `MouseMoveEvent` 照样会来，不能算用户在操作）。 */
  private noteInteraction(nowMs: number): void {
    if (this.windowIsActive) this.lastInteractionMs = nowMs
  }

  // ---- 每帧（`GlobalCursorDisplay.Update` + `MenuCursorContainer.Update`） ----

  frame(nowMs: number): MenuCursorFrame {
    const elapsed = this.lastFrameMs === null ? 0 : nowMs - this.lastFrameMs
    this.lastFrameMs = nowMs
    // `IdleTracker.LoadComplete`：计时从启动算起。
    if (this.lastInteractionMs === null) this.lastInteractionMs = nowMs

    this.hovered = this.hasPointer && this.showCursor ? this.resolveHoveredProvider() : null
    this.menuActive = this.validInput() && this.showCursor && this.hovered === null

    const idle = nowMs - this.lastInteractionMs > IDLE_AFTER_MS && !this.host.inputFocused()
    const combined = this.menuActive && this.cursorVisibility(idle)
    if (combined !== this.visible) {
      this.visible = combined
      if (combined) this.motion.popIn(nowMs)
      else this.motion.popOut(nowMs)
    }
    this.motion.update(elapsed)
    return { hasPointer: this.hasPointer, x: this.x, y: this.y, pose: this.motion.pose(nowMs) }
  }

  /** `getCursorVisibility`（`MenuCursorContainer.cs:110-128`）里「显式隐藏」之后的部分：只在窗口聚焦时才可能因非鼠标输入或空闲而隐藏。 */
  private cursorVisibility(idle: boolean): boolean {
    if (!this.windowIsActive) return true
    if (this.hideOnNonMouseInput && !this.lastInputWasMouse) return false
    if (idle) return false
    return true
  }

  /**
   * 指针下的提供者（官方每帧在 `GlobalCursorDisplay.Update` 里看悬停的 Drawable，`:76-91`）。
   * 46b：命中检测在浏览器里是一次同步布局读取（`elementFromPoint` 会逼浏览器先把这一帧已经写下的样式与布局算完），
   * 一个提供者都没登记时（只有游玩屏登记，主菜单、设置、结算等都没有）结果恒为空，不做这次读取。
   * 274：登记着提供者时也不每帧做：只在 `hoverDirty`（见字段注释）时重做命中检测与各提供者的 `contains`，其余帧沿用上次的链、只重读 `providing()`
   * （它是各屏幕自己的状态，不碰布局；回放开关、观看状态翻转要立刻生效）。
   */
  private resolveHoveredProvider(): HoverNode | null {
    if (this.providers.size === 0) return null
    if (this.hoverDirty) {
      this.hoverDirty = false
      const chain: HoverNode[] = []
      for (let el = this.host.elementFromPoint(this.x, this.y); el; el = el.parentElement) {
        const provider = this.providers.get(el)
        if (provider && (provider.contains === undefined || provider.contains(this.x, this.y))) chain.push(el)
      }
      this.hoverChain = chain
    }
    for (const el of this.hoverChain) {
      if (this.providers.get(el)?.providing()) return el
    }
    return null
  }
}
