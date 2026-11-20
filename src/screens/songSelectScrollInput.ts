// 43m-b：选歌页的滚轮与右键绝对滚动的纯函数——滚轮路由、右键开始条件、左列矩形谓词、绝对滚动目标、指数逼近、会话状态机。
// DOM 的读取（目标落在哪、有没有自己能滚的祖先）与状态写入都在 `SongSelect.svelte`；这里只做判定与算术。
//
// 官方出处（`pinned-b11b274d`，目录省略 `osu.Game/`；框架 `pinned-framework-2026.629.0`，目录省略 `osu.Framework/`；行号逐条亲验）：
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:51`        `ReceivePositionalInputAt => true`：轮播的滚动容器在整个屏幕接收位置输入（被前面的东西挡住的除外）。
//   · `Graphics/Containers/OsuScrollContainer.cs:60-66`        `OnScroll`：Alt 按住时返回 false（让给音量），其余照常滚。
//   · `Screens/Select/SongSelect.cs:181`、`Overlays/Volume/GlobalScrollAdjustsVolume.cs:28-35`  选歌页最底层的音量处理器：只收没人处理的滚轮（`ScrollDelta.Y == 0` 不收）。
//   · `Screens/Select/SongSelect.cs:216,228,230`               左列容器 `Depth = float.MinValue`（在轮播之上），区域是左列去掉右侧 40 单位，内含 `LeftSideInteractionContainer`。
//   · `Screens/Select/LeftSideInteractionContainer.cs:27-30`   左列：无 Ctrl / Alt / Shift / Super 的滚轮返回 true（吞），带修饰键返回 false（放行）；`:32` `OnMouseDown => true` 挡掉按下；`:40-58` 鼠标进入区域时 `ScrollToSelection()`。
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:171-191`  `AbsoluteScrollSongList` 键：按下在当前鼠标位置开始，松开结束；`:193-205` 右键按下，悬停链上有任何 `IHasContextMenu` 就不开始；`:207-231` 松开结束、按住期间移动持续滚。
//   · `Screens/Select/Panel.cs:29`                            `Panel : IHasContextMenu`：鼠标在任何面板上都不会开始绝对滚动。
//   · `Graphics/Containers/OsuScrollContainer.cs:71-82`        `ScrollToAbsolutePosition`：`ScrollTo(Clamp(F(局部 y) − F(滚动条高)·0.5), animated, decay 0.02)`（`:74` 衰减 0.02）。
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:104-123`  `F(p) = ScrollableExtent · (p − padTop) / (ScrollbarMovementExtent − (padTop + padBottom))`；`padTop` 缺省 5（`:106`），`BeatmapCarousel.cs:101` 把 `padBottom` 设成 70（躲 osu! logo）。
//   · `Graphics/Carousel/Carousel.ScrollContainer.cs:247`      滚动条最小高 `SCROLL_BAR_WIDTH * 3`（`OsuScrollContainer.cs:32` 宽 10 ⇒ 30）；框架 `Graphics/Containers/ScrollContainer.cs:573` 滚动条高 = `Clamp(视口/内容, Min(30/视口, 1), 1) · 视口`；`:142` `ScrollbarMovementExtent = Max(视口 − 滚动条高, 0)`；`:134` `ScrollableExtent = Max(内容 − 视口, 0)`；`:149` `Clamp`。
//   · 框架 `Utils/Precision.cs:18,68`                          `AlmostEquals(0, x)` = `|x| <= 1e-3`（`FromScrollbarPosition` 在 `ScrollbarMovementExtent` 几乎为 0 时返回 0，`Carousel.ScrollContainer.cs:119-120`）。
//   · `Graphics/Containers/UserTrackingScrollContainer.cs:50-54` `ScrollToAbsolutePosition` 把 `UserScrolling` 置真（之后筛选完成不再立即居中，`Carousel.cs:417-418`）。
//   · 框架 `Graphics/Containers/ScrollContainer.cs:105,110,555` 衰减 0.01（`DistanceDecayScroll` / `DistanceDecayJump`）；`Current = Lerp(Target, Current, e^(−decay · elapsed))`。
//   · 框架 `Graphics/Containers/OverlayContainer.cs:18,25,46-49` 页脚（`Screens/Footer/ScreenFooter.cs:25`）与筛选栏（`Screens/Select/FilterControl.cs:35`）都是 `OverlayContainer`，都没有覆盖
//     `BlockPositionalInput` / `BlockScrollInput`（缺省为真），`OnMouseDown` / `OnMouseMove` / `OnScroll` 在自己的区域内返回真 ⇒ 位置输入先到它们（它们在轮播前面，框架先查最前面的，`InputManager.cs:632-649`、
//     `:1000-1009`、`Input/ButtonEventManager.cs:122-143`），轮播收不到：页脚区域与筛选栏区域不转发滚轮、不开始绝对滚动。
//
// 本仓偏离（leader 裁定 2026-10-18 第 16 条，与第一段报告 §4.6 一致，不进 DEBTS）：
//   · Options 开着时指针手势不转发（本仓的 Options 是整屏遮罩 + `inert` 的面板，官方是弹层）；
//   · `starting` 期间不处理；
//   · 列表上的 Ctrl+滚轮、Shift+滚轮不拦（前者是浏览器缩放、后者是横向滚动）；
//   · 转发的滚轮一步到位，原生滚轮是浏览器的平滑滚动。
// 本文件另记的偏离：
//   · 官方 `ScrollbarMovementExtent − (padTop + padBottom)` 恰为 0 时 `ScrollTo(NaN)`（浮点 0/0 或 ∞ − ∞），这里返回 `null`（不滚）；为负时（列表只比视口高一点）官方映射是反的，这里照公式、不特判；
//   · 官方位置输入被前面的 `OverlayContainer`（筛选栏、页脚）挡住时，拖动途中指针经过它们上方就收不到移动事件，滚动位置停住；这里窗口级跟踪全部移动，超出范围由 `Clamp` 夹住。

// ---- 常数 ------------------------------------------------------------------------------------------------

/** 一「行」滚轮折合的像素。官方没有 `deltaMode` 的概念（每格 `ScrollDistance = 80` 单位，`ScrollContainer.cs:83`）；浏览器的行模式事件（Firefox、合成事件）用本仓约定的 40 px / 行（同 Chromium 的 `kPixelsPerLineStep`）。 */
export const WHEEL_LINE_PX = 40

/** 居中跳转的衰减率（每毫秒）：框架 `ScrollContainer.cs:110` `DistanceDecayJump`；`ScrollTo` 缺省取它（`:474`）。 */
export const JUMP_DECAY_PER_MS = 0.01

/** 绝对滚动的衰减率（每毫秒）：`OsuScrollContainer.cs:74` `DistanceDecayOnAbsoluteScroll`。 */
export const ABSOLUTE_SCROLL_DECAY_PER_MS = 0.02

/** 滚动条上下留白（单位）：`Carousel.ScrollContainer.cs:106` 缺省 5；`BeatmapCarousel.cs:101` 底部改 70。 */
export const SCROLLBAR_PADDING_TOP_UNITS = 5
export const SCROLLBAR_PADDING_BOTTOM_UNITS = 70

/** 滚动条最小高（单位）：`Carousel.ScrollContainer.cs:247`。 */
export const SCROLLBAR_MIN_SIZE_UNITS = 30

// ---- 手势的总闸 ------------------------------------------------------------------------------------------

/**
 * 滚轮、右键、`absoluteScrollSongList` 键共用的闸（leader 裁定第 16 条）：
 *   · `defaultPrevented`：别处已经处理（点唱机浮层的滚轮吞掉、组件自己的 `preventDefault`……）；
 *   · `overlayOpen`：页脚面板（Mods / Options）、确认框、壳层浮层（设置页、点唱机）任一开着；
 *   · `starting`：开局中（DOM 才有的一段异步间隙）。
 */
export interface GestureGate {
  readonly defaultPrevented: boolean
  readonly overlayOpen: boolean
  readonly starting: boolean
}

export function gestureGateOpen(gate: GestureGate): boolean {
  return !gate.defaultPrevented && !gate.overlayOpen && !gate.starting
}

/**
 * 指针落在哪（`SongSelect.svelte` 按 DOM 与位置算，这里只消费结论）：
 *   · `left`：左列矩形内（`inLeftSideArea`，只看位置；官方左列容器 `Depth = float.MinValue` 在最前面，所以优先于下面所有区）；
 *   · `controls`：筛选栏（官方 `FilterControl` 是 `OverlayContainer`，自己吃滚轮与按下）；
 *   · `list`：列表盒内（原生滚动）；
 *   · `open`：`.ss-body` 里其余的地方（中列、右列的边距与缝隙，以及左列矩形右侧那 40 单位）——官方里没有东西挡着，轮播收滚轮；
 *   · `outside`：`.ss-body` 之外（页脚等，官方里页脚 `OverlayContainer` 挡住）。
 */
export type PointerRegion = 'list' | 'left' | 'controls' | 'open' | 'outside'

// ---- 左列矩形 --------------------------------------------------------------------------------------------

/** 左列矩形：横向 `x < rightPx`（左列去掉右侧 40 单位），纵向取列的上下沿 `[top, bottom)`（官方区域随左列斜切，这里取矩形）。 */
export interface LeftSideArea {
  readonly rightPx: number
  readonly top: number
  readonly bottom: number
}

/** 居中重置（官方 `LeftSideInteractionContainer.cs:40-58`）、滚轮、右键三处共用这一个谓词。 */
export function inLeftSideArea(x: number, y: number, area: LeftSideArea): boolean {
  return x < area.rightPx && y >= area.top && y < area.bottom
}

// ---- 滚轮 ------------------------------------------------------------------------------------------------

/** `WheelEvent.deltaMode` → 像素：0 = 像素，1 = 行（`WHEEL_LINE_PX`），2 = 页（`pageHeightPx`，即列表视口高）。未知的模式按像素。 */
export function wheelDeltaPx(deltaY: number, deltaMode: number, pageHeightPx: number): number {
  if (deltaMode === 1) return deltaY * WHEEL_LINE_PX
  if (deltaMode === 2) return deltaY * pageHeightPx
  return deltaY
}

export interface WheelInput {
  readonly deltaY: number
  readonly deltaMode: number
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
  readonly region: PointerRegion
  /** 事件目标到 `.ss-body` 之间有自己能滚的祖先（官方「子滚动容器先收」）。 */
  readonly hasScrollableAncestor: boolean
  /** 列表视口高（px）：页模式的换算单位。 */
  readonly pageHeightPx: number
  readonly gate: GestureGate
}

/**
 * `ignore`：什么都不做（不 `preventDefault`）——原生滚动、左列自己的滚动、浏览器缩放、别处的处理器照常；
 * `suppress`：`preventDefault`，不滚，不 `stopPropagation`（Alt+滚轮：轮播不收，留给音量，38f 的处理器照样收得到）；
 * `forward`：`preventDefault`，把列表滚 `deltaPx`（向下为正）。
 */
export type WheelRoute = { readonly kind: 'ignore' } | { readonly kind: 'suppress' } | { readonly kind: 'forward'; readonly deltaPx: number }

/**
 * 滚轮路由（第一段报告 §4.6 的规则表，加上第一段回源核到的两条：筛选栏与页脚都挡滚轮）。顺序：
 *   1. 闸没开：不处理；
 *   2. `outside` / `controls`：不处理（官方里页脚、筛选栏这两个 `OverlayContainer` 先吃掉滚轮，Alt 也不例外）；
 *   3. 没有纵向位移：不处理；
 *   4. Alt：`suppress`（`OsuScrollContainer.cs:62-64`，左列 `LeftSideInteractionContainer.cs:30` 对修饰键也放行 ⇒ 任何区域的 Alt+滚轮都到不了轮播，落到音量）；
 *   5. Ctrl / Shift / Meta：不处理（列表上是浏览器缩放 / 横向滚动；左列官方放行后落到轮播，本仓同样不转发，偏离登记）；
 *   6. 无修饰键：列表内原生滚；左列吞（不转发、不拦原生）；有自己能滚的祖先不转发；其余转发到列表。
 */
export function routeWheel(input: WheelInput): WheelRoute {
  if (!gestureGateOpen(input.gate)) return { kind: 'ignore' }
  if (input.region === 'outside' || input.region === 'controls') return { kind: 'ignore' }
  if (input.deltaY === 0 || Number.isNaN(input.deltaY)) return { kind: 'ignore' }
  if (input.altKey) return { kind: 'suppress' }
  if (input.ctrlKey || input.shiftKey || input.metaKey) return { kind: 'ignore' }
  if (input.region === 'list') return { kind: 'ignore' }
  if (input.region === 'left') return { kind: 'ignore' }
  if (input.hasScrollableAncestor) return { kind: 'ignore' }
  return { kind: 'forward', deltaPx: wheelDeltaPx(input.deltaY, input.deltaMode, input.pageHeightPx) }
}

// ---- 右键开始条件 ----------------------------------------------------------------------------------------

export interface AbsoluteScrollStartInput {
  /** `PointerEvent.button`：2 = 右键。 */
  readonly button: number
  readonly region: PointerRegion
  /** 目标在任何面板（`[data-panel-kind]`）内：官方 `Panel` 是 `IHasContextMenu`。 */
  readonly onPanel: boolean
  /** 目标在可交互元素（button、input、select、textarea、a、`[role=button]`……）内：原生右键菜单（粘贴、复制链接）不能被劫持。 */
  readonly onInteractive: boolean
  /** 目标在 `[data-has-context-menu]` 内：留给 43r / 43v 的约定，将来成绩卡等挂上菜单就打这个标记。 */
  readonly inContextMenuHost: boolean
  readonly gate: GestureGate
}

/**
 * 右键按下是否开始绝对滚动：官方 `Carousel.ScrollContainer.cs:193-205`（悬停链上有 `IHasContextMenu` 就不开始）加上左列 `OnMouseDown => true`、
 * 筛选栏与页脚 `OverlayContainer.OnMouseDown`（`OverlayContainer.cs:47`）的挡法，加上 DOM 才有的原生控件。
 */
export function canStartAbsoluteScroll(input: AbsoluteScrollStartInput): boolean {
  if (input.button !== 2) return false
  if (!gestureGateOpen(input.gate)) return false
  if (input.region === 'outside' || input.region === 'controls' || input.region === 'left') return false
  if (input.onPanel || input.onInteractive || input.inContextMenuHost) return false
  return true
}

// ---- 绝对滚动目标 ----------------------------------------------------------------------------------------

export interface AbsoluteScrollGeometry {
  /** 列表滚动口高（px）：官方 `DisplayableContent`。 */
  readonly viewportPx: number
  /** 内容总高（px）：官方 `AvailableContent`，本仓 = 首部留白 + 面板前缀和 + 尾部留白。 */
  readonly contentPx: number
  /** 选歌页单位 u（px / 单位）：留白 5、70 与滚动条最小高 30 都是官方单位，按 u 换成 px。 */
  readonly unitPx: number
}

/**
 * 绝对滚动的目标 scrollTop（官方 `OsuScrollContainer.cs:76-82`）：
 *   E   = Max(内容 − 视口, 0)                                       ScrollableExtent
 *   bar = Clamp(视口/内容, Min(30u/视口, 1), 1) · 视口               滚动条高（稳态；官方有 200 ms 的缓动，取终值）
 *   M   = Max(视口 − bar, 0)                                        ScrollbarMovementExtent
 *   F(p)= M ≈ 0 ? 0 : E · (p − 5u) / (M − 75u)                      FromScrollbarPosition
 *   目标 = Clamp(F(localY) − F(bar) · 0.5, 0, E)
 * `localY` 是指针在列表滚动口本地坐标里的 y（官方 `ToLocalSpace(screenSpacePosition).Y`）。
 * 返回 `null`：输入不合法，或 `M − 75u` 恰为 0 使结果是 NaN（官方 `ScrollTo(NaN)`）；`M − 75u` 为负时照公式（官方映射反向，不特判）。
 */
export function absoluteScrollTarget(geometry: AbsoluteScrollGeometry, localY: number): number | null {
  const { viewportPx: viewport, contentPx: content, unitPx: u } = geometry
  if (!(viewport > 0) || !(content >= 0) || !(u > 0) || !Number.isFinite(localY)) return null
  const extent = Math.max(content - viewport, 0)
  const padTop = SCROLLBAR_PADDING_TOP_UNITS * u
  const padBottom = SCROLLBAR_PADDING_BOTTOM_UNITS * u
  const minFraction = Math.min((SCROLLBAR_MIN_SIZE_UNITS * u) / viewport, 1)
  const fraction = content > 0 ? viewport / content : 0
  const bar = Math.min(Math.max(fraction, minFraction), 1) * viewport
  const movement = Math.max(viewport - bar, 0)
  const fromScrollbar = (position: number): number => {
    if (Math.abs(movement) <= 1e-3) return 0
    return extent * ((position - padTop) / (movement - (padTop + padBottom)))
  }
  const raw = fromScrollbar(localY) - fromScrollbar(bar) * 0.5
  if (Number.isNaN(raw)) return null
  return Math.min(Math.max(raw, 0), extent)
}

// ---- 动画 ------------------------------------------------------------------------------------------------

/** 指数逼近一步（框架 `ScrollContainer.cs:555`）：`Current = Lerp(Target, Current, e^(−decay · elapsed))` = `target + (current − target) · e^(−decay · elapsed)`。居中跳转与绝对滚动共用，只差衰减率。 */
export function approachTarget(current: number, target: number, decayPerMs: number, elapsedMs: number): number {
  return target + (current - target) * Math.exp(-decayPerMs * elapsedMs)
}

// ---- 会话 ------------------------------------------------------------------------------------------------

/** 结束的原因：`right-release` 是右键松开（唯一会留下「欠一次 contextmenu」的）；`key-release` 是 `absoluteScrollSongList` 键松开；`blur` 窗口失焦；`teardown` 组件卸载。 */
export type AbsoluteScrollEnd = 'right-release' | 'key-release' | 'blur' | 'teardown'

/**
 * 绝对滚动的会话状态（官方 `AbsoluteScrolling` 一个布尔，右键与键共用：`Carousel.ScrollContainer.cs:132,225-231`）加「欠一次 `contextmenu`」的一次性标记。
 * 标记的写法沿用 `Toolbar.svelte`（38d / D89）与 `NotificationTray.svelte`：
 *   · Windows 上 Chromium 的顺序是 `pointerdown → pointerup → auxclick → contextmenu`：松开时会话已结束，`contextmenu` 才到，所以松开右键要记下「欠一次」；
 *   · Linux / macOS 的顺序是 `pointerdown → contextmenu → pointerup`：`contextmenu` 在按下时就到了、会话还开着，照样吞；本次手势（自 `begin` 起）里吞过的，松开时不再记「欠一次」（47p：原先一律记，欠的那次落空，之后第一个 `contextmenu` 会被误吞）；
 *   · 下一次 `pointerdown` 无条件清掉标记。
 */
export interface AbsoluteScrollSession {
  readonly active: boolean
  begin(): void
  /** 结束；返回结束之前是否在进行中。只有在进行中被 `right-release` 结束、且本次手势里没有在进行中吞过 `contextmenu`，才留下「欠一次」。 */
  end(cause: AbsoluteScrollEnd): boolean
  /** 下一次手势的 `pointerdown`（任何键、落在哪儿都算）：清「欠一次」。 */
  pointerDown(): void
  /** 一次 `contextmenu` 到来：返回要不要吞（`preventDefault`）。进行中吞；欠一次时吞并清标记；否则放行。 */
  contextMenu(): boolean
}

export function createAbsoluteScrollSession(): AbsoluteScrollSession {
  let active = false
  let owed = false
  // 本次手势（自 begin 起）里是否已在进行中吞过 contextmenu（47p）：吞过，说明原生 contextmenu 已经来过，松开后不再欠。
  let swallowedInGesture = false
  return {
    get active(): boolean {
      return active
    },
    begin(): void {
      active = true
      swallowedInGesture = false
    },
    end(cause: AbsoluteScrollEnd): boolean {
      const was = active
      active = false
      if (was && cause === 'right-release' && !swallowedInGesture) owed = true
      return was
    },
    pointerDown(): void {
      owed = false
    },
    contextMenu(): boolean {
      if (active) {
        swallowedInGesture = true
        return true
      }
      if (owed) {
        owed = false
        return true
      }
      return false
    },
  }
}
