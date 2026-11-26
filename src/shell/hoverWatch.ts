// 274：光标层命中检测的「布局变了」信号（浏览器宿主这一侧）。
//
// 官方 `GlobalCursorDisplay.Update` 每帧看一次悬停（`GlobalCursorDisplay.cs:76-91`），浏览器里等价的 `elementFromPoint` 是同步布局读取，
// 所以 `CursorDisplay` 只在「指针动了 / 提供者登记变了 / 宿主报告布局变了」时重做（`cursorDisplay.ts` 的 `invalidateHover`）。本文件负责最后一项：
// 盯住那些可能让「指针下是谁」变掉的事，只在它们发生时叫醒光标层。**宁可多报，不可漏报；但稳态游玩里不能每帧都报。**
//
// 信号：
//   1. 子树增删（`childList`）：叠层、对话框、恢复门的挂上与摘掉。不报的：inert 叶子（见 `isHitInertLeaf`）的增删；
//   2. 属性变化：`class` / `hidden` / `inert` / `aria-hidden` / `data-*` 等。不报的：`aria-value*`（进度条当前值）、SVG 内部图元与 `<svg>` 上除 `class` / `style` 以外的属性
//      （HUD 数字字形每帧换 `d`、`data-char`），以及 inert 叶子自己的属性。同一元素的同一属性连着 3 帧都在变也先压下（血条、数字、进度这类每帧刷新的 HUD 状态，
//      `data-health` 之类也在内），停下 2 帧后补报一次（落在终态上）；
//   3. `style` 属性变化只在命中相关的声明变了时报（`pointer-events` / `visibility` / `display` / `position` / `z-index` 等）。HUD 血条、计时条每帧写 `style`
//      的宽度与变换，那不会改变谁是命中目标；但登记成提供者的元素本身（游玩舞台）的任何 `style` 变化都报，它的尺寸变了悬停区就变了；
//   4. 过渡与动画：CSS 过渡 / 动画、Web Animations（Svelte 5 的 `transition:` 与代码里的 `animate()`）在跑、而且动的属性不全是绘制用的（颜色、不透明度、滤镜这类之外）时，
//      每帧报一次，直到它们跑完（跑完那一帧再报一次，落在终态上）。无限循环的动画（背景三角形、闪烁）不算；目标是 inert 叶子的动画不算；目标限在一个脱离文档流、整棵不可点的祖先里的动画也不算（343，`tickHitInert`，与 mutation 路径同一口径；动完之后不再每帧扫）；
//   5. 窗口尺寸变化、任何容器滚动。
//   不报的：标了 `data-hit-inert` 的根（组件自己声明：整棵子树都不能被点到、且脱离文档流；子树里有能被点的元素，组件就不标）里面的增删、属性、动画与过渡（343）。这些变化不读样式，只做 `closest` 查询；根自己的属性照报。
// 取「在跑的动画」用 `document.getAnimations()`（只刷新样式、不排版），只在有触发信号（1–3、过渡 / 动画事件）之后才问；变化只落在脱离文档流、自己与子树都不可点的祖先里面的（没有标 `data-hit-inert` 的那些），只作废悬停、不问动画；没有登记任何提供者时（主菜单、选歌页）
// 命中检测恒不做：观察者与事件监听都摘掉，登记第一个提供者时再挂上（`onProvidersPresence`）。
// 已知的缝：对一个现成的元素直接 `element.animate()`、既不动 DOM 也不触发过渡 / 动画事件的 Web Animations，开头没有任何信号，到下一个信号
// （指针动一下、任何 DOM 变化）才会被看到。本仓这样用的地方（`GameplayMenu`、`Results` 的淡出）动的都是不透明度，不改变命中目标，所以不为它改写 `Element.prototype.animate`。

/** 命中相关的 `style` 声明：它们变了，指针下的元素就可能换人（几何属性不在内，见上文第 3 条）。 */
const HIT_STYLE_PROPS: readonly string[] = ['pointer-events', 'visibility', 'display', 'position', 'z-index', 'content-visibility', 'clip-path', 'contain', 'overflow']
const HIT_STYLE_RE = new RegExp(HIT_STYLE_PROPS.join('|'))

/**
 * 动画 / 过渡动的属性只改绘制（颜色、不透明度、滤镜这类），不挪布局也不改命中区域：这些不算在动。其余一律算在动，宁可多报，不可漏报（kebab 写法）。
 */
const PAINT_ONLY_PROPS: ReadonlySet<string> = new Set([
  'opacity',
  'color',
  'background-color',
  'background-image',
  'background-position',
  'background-size',
  'border-color',
  'outline-color',
  'text-decoration-color',
  'caret-color',
  'column-rule-color',
  'accent-color',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stop-color',
  'stop-opacity',
  'box-shadow',
  'text-shadow',
  'filter',
  'backdrop-filter',
  'mix-blend-mode',
])

function parseStyle(text: string | null): Map<string, string> {
  const out = new Map<string, string>()
  if (!text) return out
  for (const decl of text.split(';')) {
    const i = decl.indexOf(':')
    if (i > 0) out.set(decl.slice(0, i).trim().toLowerCase(), decl.slice(i + 1).trim())
  }
  return out
}

/** `style` 属性的新旧文本之间，命中相关的声明有没有变（纯函数，有单测）。 */
export function styleChangeAffectsHit(oldText: string | null, newText: string | null): boolean {
  if (oldText === newText) return false
  // 快路径：每帧都在写的 `style`（血条宽度、变换）两边都没有命中相关的属性名，不解析。
  if ((oldText === null || !HIT_STYLE_RE.test(oldText)) && (newText === null || !HIT_STYLE_RE.test(newText))) return false
  const a = parseStyle(oldText)
  const b = parseStyle(newText)
  for (const prop of HIT_STYLE_PROPS) if (a.get(prop) !== b.get(prop)) return true
  return false
}

/** camelCase（关键帧里的写法，`pointerEvents`）→ kebab（`pointer-events`）。 */
function kebab(prop: string): string {
  return prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

/**
 * 327：脱离文档流、不参与命中的元素：`pointer-events: none`，且 `position` 是 absolute 或 fixed。
 * 它的增删、类名与样式变化都不改变 `elementFromPoint` 的结果（命中测试直接穿过它），也不推挤别的元素的布局（脱离文档流）。
 */
export function isOutOfFlowInert(style: { readonly pointerEvents: string; readonly position: string }): boolean {
  return style.pointerEvents === 'none' && (style.position === 'absolute' || style.position === 'fixed')
}

/**
 * 327：inert 叶子（`isOutOfFlowInert` 且没有子元素）。命中测试直接穿过它，它的增删、样式与动画都不改变命中结果，所以不报。
 * 判定反馈（误差线）增删频繁、动画每帧都在跑，整棵挂在带 `data-hit-inert` 的根下面（343）：标记根里的记录在这之前就直接跳过，不走上面这个判断，这里只管根外面的 inert 叶子。
 * 带子元素的 inert 容器不算：子元素可以自己设 `pointer-events: auto`，容器动起来或增删子元素就会动到它们。
 */
export function isHitInertLeaf(el: { readonly childElementCount: number }, styleOf: () => { readonly pointerEvents: string; readonly position: string }): boolean {
  return el.childElementCount === 0 && isOutOfFlowInert(styleOf())
}

/**
 * 343：组件自己声明的「整棵子树都不能被点到、且脱离文档流」的根（`data-hit-inert`）。标记的根的后代里的增删、属性、动画与过渡，
 * 都不改变命中结果，直接不报，也不读样式（327 之前这些变化逐个都要 `getComputedStyle`：增删的节点、父元素、每个祖先）。
 * 根自己的属性与动画照常判断（它的 `pointer-events` 一变，整棵子树就可能能被点到）。
 * 标记是组件对自己的静态断言：子树里不得有 `pointer-events: auto`；`tests/343-hit-style-reads.spec.ts` 在游玩中用真实的 computed style 守这一条。
 */
export const HIT_INERT_ATTRIBUTE = 'data-hit-inert'
const HIT_INERT_SELECTOR = `[${HIT_INERT_ATTRIBUTE}]`

/** 这个元素在一个标记的根里（自己是根，或它的后代）。只做 `closest` 查询，不读样式。子节点的增删用这一个。 */
export function isInMarkedHitInert(el: { closest(selector: string): unknown }): boolean {
  return el.closest(HIT_INERT_SELECTOR) !== null
}

/** 这个元素严格在一个标记的根里面（不含根自己）。属性与动画用这一个：根自己的变化照报。只做 `closest` 查询。 */
export function isInsideMarkedHitInert(el: { readonly parentElement: { closest(selector: string): unknown } | null }): boolean {
  return el.parentElement !== null && el.parentElement.closest(HIT_INERT_SELECTOR) !== null
}

/** 读样式的办法：浏览器里是 `getComputedStyle`（只取 `pointer-events`、`position` 与 `content-visibility`），测试里是假的。 */
export type StyleOf = (el: Element) => { readonly pointerEvents: string; readonly position: string; readonly contentVisibility?: string }

/**
 * 一次变化落在 el 上，它碰得到命中吗：`unrendered`（祖先里有 `content-visibility: hidden`，内容不渲染，不布局、不命中、不进焦点，
 * App 设置抽屉收起后用的就是这个，206）、`confined`（最近的脱离文档流祖先整棵不可点，327 / 343）、`open`（都不是）。
 * 祖先只走一趟：隐藏与脱离文档流在同一趟里判完，所以多判一个隐藏不多读样式。`includeSelf` 用于子节点的增删（目标是父元素，
 * 父元素自己隐藏时它的子节点也不渲染）；属性与动画不含 el 自己（它自己的框还在，它的变化照报）。
 */
export type HitReach = 'unrendered' | 'confined' | 'open'
export function hitReachOf(el: Element, styleOf: StyleOf, subtreeOf: (n: Element) => boolean = (n) => hitInertSubtree(n, styleOf), includeSelf = false): HitReach {
  let outOfFlow = false
  for (let n: Element | null = el; n !== null; n = n.parentElement) {
    const s = styleOf(n)
    if ((n !== el || includeSelf) && s.contentVisibility === 'hidden') return 'unrendered'
    if (!outOfFlow && (s.position === 'absolute' || s.position === 'fixed')) {
      if (subtreeOf(n)) return 'confined'
      // 脱离文档流但子树能被点到：这一层不挡，但它外面可能还有一个收起的根（抽屉），继续往上找。
      outOfFlow = true
    }
  }
  return 'open'
}

/**
 * 350：同一批 MutationObserver 记录（同一帧里的变化）共用的样式读取：同一个元素在一批里只读一次。
 * 只在一批回调里用，批与批之间不共享（样式会变）。
 */
export function memoStyleOf(read: StyleOf): StyleOf {
  const seen = new Map<Element, ReturnType<StyleOf>>()
  return (el) => {
    let s = seen.get(el)
    if (s === undefined) {
      s = read(el)
      seen.set(el, s)
    }
    return s
  }
}

/**
 * 327：`el` 的后代都不能被点到（逐个读 `pointer-events`，它是继承的，显式写 auto 的后代才会露出来）。
 * 343：标记根（`data-hit-inert`）的子树不读：那是组件自己的断言（子树里不得有 `pointer-events: auto`），标记根自己照读。
 */
function descendantsHitInert(el: Element, styleOf: StyleOf): boolean {
  for (const child of Array.from(el.children)) {
    if (styleOf(child).pointerEvents !== 'none') return false
    if (!child.hasAttribute(HIT_INERT_ATTRIBUTE) && !descendantsHitInert(child, styleOf)) return false
  }
  return true
}

/** 327：`el` 脱离文档流（absolute / fixed），自己与子树都不能被点到（`pointer-events: none` 一路到底）。 */
export function hitInertSubtree(el: Element, styleOf: StyleOf): boolean {
  const s = styleOf(el)
  if (!(isOutOfFlowInert(s) && s.pointerEvents === 'none')) return false
  // 350：标记根的子树是组件自己的断言（343），不扫；根自己的样式照读（上面），它一变成可点，这里就判不过。
  return el.hasAttribute(HIT_INERT_ATTRIBUTE) || descendantsHitInert(el, styleOf)
}

/**
 * 327：一次变化（落在 el 上）只在一个脱离文档流、自己与子树都不能被点到的祖先里面（取最近的 absolute / fixed 祖先，含自己）：它挪不动别的元素，
 * 也起不了能被点到的运动，不必做动画检查，只作废悬停。判定计数器、连击数字都是这样（`.key-counter` 是 absolute、pointer-events:none）。
 */
export function confinedToHitInert(el: Element, styleOf: StyleOf, subtreeOf: (n: Element) => boolean = (n) => hitInertSubtree(n, styleOf)): boolean {
  return hitReachOf(el, styleOf, subtreeOf) !== 'open'
}

/** `getKeyframes()` 每一帧都带的非属性键（关键帧偏移、缓动、合成方式）。`offset` 在这里是关键帧偏移，不是 `offset` 简写（运动路径）。 */
const KEYFRAME_META: ReadonlySet<string> = new Set(['offset', 'computedOffset', 'easing', 'composite'])

/** 动画动的属性（kebab 写法）；拿不准类型的返回 null。 */
function animatedProps(a: Animation, effect: AnimationEffect): string[] | null {
  if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) return [a.transitionProperty]
  if (typeof KeyframeEffect !== 'undefined' && effect instanceof KeyframeEffect) {
    const names = new Set<string>()
    for (const frame of effect.getKeyframes()) for (const key of Object.keys(frame)) if (!KEYFRAME_META.has(key)) names.add(kebab(key))
    return [...names]
  }
  return null
}

/**
 * 这个动画会不会让命中区域跟着动。`isHitInert` 由调用方给：tick 路径是 `tickHitInert`（见下）。
 * 伪元素的动画不排除：伪元素可以自己设 `pointer-events`，不一定与宿主元素相同。
 */
export function animationMovesHitArea(a: Animation, isHitInert: (el: Element) => boolean): boolean {
  if (a.playState !== 'running') return false // 刚创建、还没起步的动画 playState 也是 running（`pending` 是单独的布尔）
  const effect = a.effect
  if (effect === null) return false
  const timing = effect.getComputedTiming()
  if (timing.iterations === Infinity || timing.endTime === Infinity) return false
  const { target = null, pseudoElement = null } = effect as { target?: Element | null; pseudoElement?: string | null }
  if (target !== null && pseudoElement === null && isHitInert(target)) return false
  const props = animatedProps(a, effect)
  if (props === null) return true
  return !props.every((p) => PAINT_ONLY_PROPS.has(p))
}

/**
 * 343 / 327：tick 路径上 `animationMovesHitArea` 的 `isHitInert`：目标在标记根里面、是 inert 叶子、或被限在一个脱离文档流、整棵不可点的祖先里
 * （口径与 mutation 路径的 `confinedToHitInert` 一致），都不算在动。每次 tick 新建一个。样式在这里按元素 memo（这一处）：同一次 tick 里每个元素的
 * `getComputedStyle` 只读一次，叶子判断、祖先链上的 position、子树扫描里的 pointer-events 共用这一份（原先 `isHitInertLeaf` 与 `confinedToHitInert`
 * 各读一次同一个元素，每个目标都重读祖先的 position）。结论与子树扫描也各只做一次。
 */
export function tickHitInert(readStyle: StyleOf): (el: Element) => boolean {
  const memo = new Map<Element, ReturnType<StyleOf>>()
  const styleOf: StyleOf = (el) => {
    const hit = memo.get(el)
    if (hit !== undefined) return hit
    const s = readStyle(el)
    memo.set(el, s)
    return s
  }
  const byElement = new Map<Element, boolean>()
  const bySubtree = new Map<Element, boolean>()
  const subtreeOf = (n: Element): boolean => {
    const known = bySubtree.get(n)
    if (known !== undefined) return known
    const v = hitInertSubtree(n, styleOf)
    bySubtree.set(n, v)
    return v
  }
  return (el) => {
    const known = byElement.get(el)
    if (known !== undefined) return known
    const v = isInsideMarkedHitInert(el) || isHitInertLeaf(el, () => styleOf(el)) || confinedToHitInert(el, styleOf, subtreeOf)
    byElement.set(el, v)
    return v
  }
}

/**
 * 350：一条 childList 记录的判定要用到的元素判断、样式读取与叶子集合。浏览器里是 `instanceof`、`getComputedStyle` 与 `WeakSet`，单测里是假的
 * （读样式的次数是单测要守的：每读一次，在一次 DOM 改动之后就是一次强制重算）。
 */
export interface ChildListCtx<E> {
  isElement(node: unknown): node is E
  /** 标记根（`data-hit-inert`）：挂上或摘掉都不改变命中。 */
  isMarked(el: E): boolean
  /** inert 叶子（读样式）。 */
  isLeafInert(el: E): boolean
  /** 父元素脱离文档流、自己与子树都不可点（读样式）。 */
  isParentInert(el: E): boolean
  leaves: { has(el: E): boolean; add(el: E): unknown; delete(el: E): boolean }
}

/**
 * 327：这条 childList 记录是否不影响命中。增删的元素都是 inert 叶子（判定线）；删掉的还须先前就是叶子，且父元素现在仍是脱离文档流的 inert 元素
 * （它的子元素才不可能被点到）；文字节点只在这样的父元素下才算。其余情况照旧报。
 */
export function childListRecordIsInert<E>(
  r: { readonly target: unknown; readonly addedNodes: ArrayLike<unknown>; readonly removedNodes: ArrayLike<unknown> },
  ctx: ChildListCtx<E>,
): boolean {
  const parent = ctx.isElement(r.target) ? r.target : null
  if (parent !== null && ctx.leaves.has(parent)) ctx.leaves.delete(parent) // 长出子元素的叶子不再是叶子
  // 350：父元素的样式只在真要用它的时候读，且最多读一次。挂上 / 摘掉标记根、增删 inert 叶子的记录不需要它；
  // 原先每条记录都先读一次，开局挂上 HUD 时那一读就是整棵新子树的强制样式重算。
  let parentInert: boolean | null = null
  const parentIsInert = (): boolean => {
    if (parentInert === null) parentInert = parent !== null && ctx.isParentInert(parent)
    return parentInert
  }
  let inert = true
  for (let i = 0; i < r.addedNodes.length; i++) {
    const node = r.addedNodes[i]
    if (ctx.isElement(node)) {
      // 343：标记的根整棵都不能被点到，它挂上（或摘掉）不改变命中。
      if (ctx.isMarked(node)) continue
      if (ctx.isLeafInert(node)) ctx.leaves.add(node)
      else {
        ctx.leaves.delete(node)
        inert = false
      }
    } else if (!parentIsInert()) inert = false
  }
  for (let i = 0; i < r.removedNodes.length; i++) {
    const node = r.removedNodes[i]
    if (ctx.isElement(node)) {
      const wasLeaf = ctx.leaves.delete(node)
      if (ctx.isMarked(node)) continue
      if (!wasLeaf || !parentIsInert()) inert = false
    } else if (!parentIsInert()) inert = false
  }
  return inert
}

export interface HoverWatchTarget {
  invalidateHover(): void
  /** 这个节点是不是登记着的光标提供者。 */
  isProviderNode(node: Element): boolean
  /** 有没有登记着的光标提供者；没有时命中检测恒不做，不必盯布局与动画。 */
  hasProviders(): boolean
  /** 提供者「有 / 没有」切换时通知；返回取消函数。 */
  onProvidersPresence(listener: (has: boolean) => void): () => void
}

export interface HoverWatch {
  /** 每帧在 `CursorDisplay.frame` 之前调一次：有动画在跑就报「布局变了」。 */
  tick(): void
  dispose(): void
}

/** 同一个元素的同一个属性连着这么多帧都在变，就当成每帧刷新的 HUD 状态（血条、数字、进度）：先别报，等它停下来再补报一次。 */
const CHURN_RUN = 3
/** 持续刷新的属性停下来之后，隔这么多帧补报一次（落在终态上）。 */
const CHURN_QUIET_FRAMES = 2

/** 不改变布局也不改变命中目标的属性：ARIA 值（进度条、滑杆的当前值）。 */
function isInertAttribute(name: string | null): boolean {
  return name !== null && name.startsWith('aria-value')
}

interface Streak {
  frame: number
  run: number
}

export function startHoverWatch(target: HoverWatchTarget, doc: Document = document, win: Window = window): HoverWatch {
  /** 有触发信号、下一次 `tick` 要问一次「有没有动画在跑」。 */
  let needMotionCheck = false
  let motionActive = false
  let frameIndex = 0
  /** 最近一次被当成「每帧刷新」压下去的属性变化发生在哪一帧；没有为 -1。 */
  let churnFrame = -1
  const streaks = new WeakMap<Element, Map<string, Streak>>()

  const signal = (checkMotion: boolean): void => {
    target.invalidateHover()
    if (checkMotion) needMotionCheck = true
  }

  /** 这个属性变化是不是「连着好几帧都在变」。 */
  const isChurning = (el: Element, name: string): boolean => {
    let byName = streaks.get(el)
    if (byName === undefined) {
      byName = new Map()
      streaks.set(el, byName)
    }
    const s = byName.get(name)
    if (s === undefined) byName.set(name, { frame: frameIndex, run: 1 })
    else if (s.frame === frameIndex) return s.run >= CHURN_RUN
    else {
      s.run = s.frame === frameIndex - 1 ? s.run + 1 : 1
      s.frame = frameIndex
      return s.run >= CHURN_RUN
    }
    return false
  }

  /** 327：最近一次看到是 inert 叶子的元素（见 `isHitInertLeaf`）。它们的增删与属性变化，只要它还是 inert 叶子，就不改变命中，不报。 */
  const inertLeaves = new WeakSet<Element>()
  const styleOf = (el: Element): { pointerEvents: string; position: string; contentVisibility: string } => {
    const s = win.getComputedStyle(el)
    return { pointerEvents: s.pointerEvents, position: s.position, contentVisibility: s.contentVisibility }
  }
  const leafNow = (el: Element): boolean => isHitInertLeaf(el, () => styleOf(el))

  const observer = new MutationObserver((records) => {
    // 350：这一批记录共用一份样式读取：同一个元素在一批里只读一次（设置抽屉收起时一批里几十条记录都碰到它的祖先）。
    const style = memoStyleOf(styleOf)
    const childListCtx: ChildListCtx<Element> = {
      isElement: (node): node is Element => node instanceof Element,
      isMarked: (el) => el.hasAttribute(HIT_INERT_ATTRIBUTE),
      isLeafInert: (el) => isHitInertLeaf(el, () => style(el)),
      isParentInert: (el) => isOutOfFlowInert(style(el)),
      leaves: inertLeaves,
    }
    let hit = false
    let motion = false
    for (const r of records) {
      if (r.type === 'childList') {
        // 343：标记的根里面的增删不报、不读样式。
        if (r.target instanceof Element && isInMarkedHitInert(r.target)) continue
        if (childListRecordIsInert(r, childListCtx)) continue
        // 350：父元素自己或它外面的祖先 content-visibility: hidden：增删的节点都不渲染，不报（也不读它们的样式）。
        const reach = r.target instanceof Element ? hitReachOf(r.target, style, undefined, true) : 'open'
        if (reach === 'unrendered') continue
        hit = true
        if (reach === 'open') motion = true
        continue
      }
      if (r.type !== 'attributes') continue
      const el = r.target
      const name = r.attributeName
      if (!(el instanceof Element) || name === null) continue
      // 343：标记的根里面的属性变化不报；根自己的属性、标记属性本身的增删照报（组件撤掉标记，就得重新当成可能命中的区域）。
      if (name !== HIT_INERT_ATTRIBUTE && isInsideMarkedHitInert(el)) continue
      if (inertLeaves.has(el)) {
        if (isHitInertLeaf(el, () => style(el))) continue // 327：还是 inert 叶子的类名、样式变化不改变命中
        inertLeaves.delete(el)
      }
      if (isInertAttribute(name)) continue
      if (el instanceof SVGElement) {
        // SVG 内部图元（`path` 等）不参与光标提供者的命中；最外层的 `<svg>` 只有 `class` / `style` 能改变命中。
        if (el.ownerSVGElement !== null) continue
        if (name !== 'class' && name !== 'style') continue
      }
      if (name === 'style' && !target.isProviderNode(el) && !styleChangeAffectsHit(r.oldValue, el.getAttribute('style'))) continue
      if (isChurning(el, name)) churnFrame = frameIndex
      else {
        // 350：严格在 content-visibility: hidden 的里面（不渲染）：改了也碰不到命中，不报；根自己的框还在，照报。标记属性本身的增删照报。
        const reach = hitReachOf(el, style)
        if (reach === 'unrendered' && name !== HIT_INERT_ATTRIBUTE) continue
        hit = true
        if (reach === 'open') motion = true
      }
    }
    if (hit) signal(motion)
  })

  /**
   * 327：不影响命中的动画与事件不报（判断见 `isHitInertLeaf`）：它的起止不改变谁在指针下面。伪元素的事件照报：伪元素可以自己设 `pointer-events`，
   * 不一定与宿主相同，所以先判伪元素，再判标记根与 inert 叶子（与 tick 路径、327 的规则一致，tick 路径对伪元素从不排除）。
   */
  const onMotionEvent = (e: Event): void => {
    const pseudo = (e as { pseudoElement?: string }).pseudoElement
    if (!pseudo) {
      // 343：标记的根里面的动画与过渡不起运动（只看 closest，不读样式）。
      if (e.target instanceof Element && isInsideMarkedHitInert(e.target)) return
      if (e.target instanceof Element && leafNow(e.target)) return
    }
    // 327：过渡只动不改命中的属性（颜色、不透明度等）时不报；动画事件拿不到属性名，照报。
    if (e instanceof TransitionEvent && PAINT_ONLY_PROPS.has(e.propertyName)) return
    signal(true)
  }
  const onResize = (): void => signal(false)
  const motionEvents = ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel'] as const

  // 只在登记着提供者的屏幕（游玩、恢复门）上盯：别的屏幕命中检测恒不做，盯着只会白白让浏览器为每一次属性变化攒记录（选歌页滚动时一帧上千条）。
  let attached = false
  const attach = (): void => {
    if (attached) return
    attached = true
    observer.observe(doc.documentElement, { childList: true, attributes: true, attributeOldValue: true, subtree: true })
    for (const type of motionEvents) doc.addEventListener(type, onMotionEvent, true)
    win.addEventListener('resize', onResize)
    doc.addEventListener('scroll', onResize, true)
  }
  const detach = (): void => {
    if (!attached) return
    attached = false
    observer.disconnect()
    for (const type of motionEvents) doc.removeEventListener(type, onMotionEvent, true)
    win.removeEventListener('resize', onResize)
    doc.removeEventListener('scroll', onResize, true)
    needMotionCheck = false
    motionActive = false
    churnFrame = -1
  }
  const stopPresence = target.onProvidersPresence((has) => (has ? attach() : detach()))
  if (target.hasProviders()) attach()

  return {
    tick(): void {
      frameIndex += 1
      if (churnFrame >= 0 && frameIndex - churnFrame >= CHURN_QUIET_FRAMES) {
        churnFrame = -1
        signal(true)
      }
      if (!needMotionCheck && !motionActive) return
      needMotionCheck = false
      if (!target.hasProviders()) {
        motionActive = false
        return
      }
      const was = motionActive
      const hitInert = tickHitInert(styleOf)
      motionActive = doc.getAnimations().some((a) => animationMovesHitArea(a, hitInert))
      // 在动：每帧报；刚跑完：再报一次，落在终态上。
      if (motionActive || was) target.invalidateHover()
    },
    dispose(): void {
      stopPresence()
      detach()
    },
  }
}
