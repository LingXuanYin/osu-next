// 274：光标层命中检测的「布局变了」信号（浏览器宿主这一侧）。
//
// 官方 `GlobalCursorDisplay.Update` 每帧看一次悬停（`GlobalCursorDisplay.cs:76-91`），浏览器里等价的 `elementFromPoint` 是同步布局读取，
// 所以 `CursorDisplay` 只在「指针动了 / 提供者登记变了 / 宿主报告布局变了」时重做（`cursorDisplay.ts` 的 `invalidateHover`）。本文件负责最后一项：
// 盯住那些可能让「指针下是谁」变掉的事，只在它们发生时叫醒光标层。**宁可多报，不可漏报；但稳态游玩里不能每帧都报。**
//
// 信号：
//   1. 子树增删（`childList`）：叠层、对话框、恢复门的挂上与摘掉；
//   2. 属性变化：`class` / `hidden` / `inert` / `aria-hidden` 等。不报的：`aria-value*`（进度条当前值）、SVG 内部图元与 `<svg>` 上除 `class` / `style` 以外的属性（HUD 数字字形每帧换 `d`、`data-char`）；
//      `data-*` 只在样式表里被引用（`[data-x]`、`attr(data-x)`，见 `dataNamesInStyles`）时才报，脚本只拿来读的（血条 `data-health`）不报；同一元素的同一属性连着 3 帧都在变也先压下，停下 2 帧后补报一次；
//   3. `style` 属性变化只在命中相关的声明变了时报（`pointer-events` / `visibility` / `display` / `position` / `z-index` 等）。HUD 血条、计时条每帧写 `style`
//      的宽度与变换，那不会改变谁是命中目标；但登记成提供者的元素本身（游玩舞台）的任何 `style` 变化都报，它的尺寸变了悬停区就变了；
//   4. 过渡与动画：CSS 过渡 / 动画、Web Animations（Svelte 5 的 `transition:` 与代码里的 `animate()`）在跑、而且动的属性不全是绘制用的（颜色、不透明度、滤镜这类之外）时，
//      每帧报一次，直到它们跑完（跑完那一帧再报一次，落在终态上）。无限循环的动画（背景三角形、闪烁）不算；只动变换、子树里没有能被点到的元素的动画也不算；
//   5. 窗口尺寸变化、任何容器滚动。
// 取「在跑的动画」用 `document.getAnimations()`（只刷新样式、不排版），只在有触发信号（1–3、过渡 / 动画事件；变化只落在脱离文档流、自己与子树都不可点的祖先里面的不算）之后、或上一帧还有动画在跑时才问，稳态游玩里不问；
// 没有登记任何提供者时（主菜单、选歌页）命中检测恒不做：观察者与事件监听都摘掉，登记第一个提供者时再挂上（`onProvidersPresence`）。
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
 * 327：inert 叶子（`isOutOfFlowInert` 且没有子元素）。判定线就是这样的叶子（`HitErrorMeter.svelte` 的 `<span class="line">`，绝对定位、没有子元素）。
 * 它们的动画每帧都在跑、增删每个判定都有，原先因此每帧都要扫一遍 `getAnimations()`、都要报一次。
 * 带子元素的 inert 容器不算：子元素可以自己设 `pointer-events: auto`，容器动起来或增删子元素就会动到它们。
 */
export function isHitInertLeaf(el: { readonly childElementCount: number }, styleOf: () => { readonly pointerEvents: string; readonly position: string }): boolean {
  return el.childElementCount === 0 && isOutOfFlowInert(styleOf())
}

/** `getKeyframes()` 每一帧都带的非属性键（关键帧偏移、缓动、合成方式）。`offset` 在这里是关键帧偏移，不是 `offset` 简写（运动路径）。 */
const KEYFRAME_META: ReadonlySet<string> = new Set(['offset', 'computedOffset', 'easing', 'composite'])

/** 只动变换的属性：不改变布局，只挪动元素自己与子树的命中区域。 */
const TRANSFORM_PROPS: ReadonlySet<string> = new Set(['transform', 'translate', 'scale', 'rotate'])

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
 * 这个动画会不会让命中区域跟着动（判断见 `isHitInertLeaf`）。`isHitInert` 由调用方给，浏览器里是 `startHoverWatch` 里的 `leafNow`（读 `getComputedStyle`）。
 * `isHitInertTree` 是「自己与子树都不能被点到」，只用于只动变换的动画：变换不挪布局，子树里没有能被点到的元素，它动了也不改命中。
 * 伪元素的动画不排除：伪元素可以自己设 `pointer-events`，不一定与宿主元素相同。
 */
export function animationMovesHitArea(a: Animation, isHitInert: (el: Element) => boolean, isHitInertTree: (el: Element) => boolean): boolean {
  if (a.playState !== 'running') return false // 刚创建、还没起步的动画 playState 也是 running（`pending` 是单独的布尔）
  const effect = a.effect
  if (effect === null) return false
  const timing = effect.getComputedTiming()
  if (timing.iterations === Infinity || timing.endTime === Infinity) return false
  const { target = null, pseudoElement = null } = effect as { target?: Element | null; pseudoElement?: string | null }
  if (target !== null && pseudoElement === null && isHitInert(target)) return false
  const props = animatedProps(a, effect)
  if (props === null) return true
  if (props.every((p) => PAINT_ONLY_PROPS.has(p))) return false
  if (target !== null && pseudoElement === null && props.every((p) => TRANSFORM_PROPS.has(p)) && isHitInertTree(target)) return false
  return true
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

const DATA_REF_RE = /\[\s*(data-[\w-]+)|attr\(\s*(data-[\w-]+)/g

/**
 * 327：样式表里提到的 `data-*` 属性名：选择器里的 `[data-x]`，以及 `content: attr(data-x)` 之类。只有这些属性的变化才可能经样式改变命中或布局；
 * 只给脚本读的 `data-*`（血条 `data-health`、光晕 `data-glow-white`）不在内。有样式表读不了（跨域）时返回 null：不敢说，照旧报。（纯函数，有单测。）
 */
export function dataNamesInStyles(sheets: ArrayLike<{ readonly cssRules: CSSRuleList }>): Set<string> | null {
  const names = new Set<string>()
  const visit = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      for (const m of rule.cssText.matchAll(DATA_REF_RE)) names.add(m[1] ?? m[2] ?? '')
      const nested = (rule as CSSGroupingRule).cssRules
      if (nested !== undefined) visit(nested)
    }
  }
  try {
    for (const sheet of Array.from(sheets)) visit(sheet.cssRules)
  } catch {
    return null
  }
  return names
}

/** 327：样式表节点（`<style>` / `<link>`）。它们增删、改写，`data-*` 的样式引用就要重算。 */
const isSheetNode = (n: Node): boolean => n instanceof HTMLStyleElement || n instanceof HTMLLinkElement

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
  const styleOf = (el: Element): { pointerEvents: string; position: string } => {
    const s = win.getComputedStyle(el)
    return { pointerEvents: s.pointerEvents, position: s.position }
  }
  const leafNow = (el: Element): boolean => isHitInertLeaf(el, () => styleOf(el))

  /** 327：样式表里提到的 `data-*` 名（`dataNamesInStyles`）；`undefined` 待算，样式表节点增删改写后作废。 */
  let dataRefs: Set<string> | null | undefined
  const dataAttrMatters = (name: string): boolean => {
    if (dataRefs === undefined) dataRefs = dataNamesInStyles(doc.styleSheets)
    return dataRefs === null || dataRefs.has(name)
  }

  /**
   * 327：这条 childList 记录是否不影响命中。增删的元素都是 inert 叶子（判定线）；删掉的还须先前就是叶子，且父元素现在仍是脱离文档流的 inert 元素
   * （它的子元素才不可能被点到）；文字节点只在这样的父元素下才算。其余情况照旧报。
   */
  const childListIsInert = (r: MutationRecord): boolean => {
    const parent = r.target
    if (parent instanceof Element && inertLeaves.has(parent)) inertLeaves.delete(parent) // 长出子元素的叶子不再是叶子
    const parentInert = parent instanceof Element && isOutOfFlowInert(styleOf(parent))
    let inert = true
    for (const node of r.addedNodes) {
      if (node instanceof Element) {
        if (leafNow(node)) inertLeaves.add(node)
        else {
          inertLeaves.delete(node)
          inert = false
        }
      } else if (!parentInert) inert = false
    }
    for (const node of r.removedNodes) {
      if (node instanceof Element) {
        if (!inertLeaves.has(node) || !parentInert) inert = false
        inertLeaves.delete(node)
      } else if (!parentInert) inert = false
    }
    return inert
  }

  const observer = new MutationObserver((records) => {
    let hit = false
    let motion = false
    for (const r of records) {
      if (r.type === 'childList') {
        if (isSheetNode(r.target) || Array.from(r.addedNodes).some(isSheetNode) || Array.from(r.removedNodes).some(isSheetNode)) dataRefs = undefined
        if (!childListIsInert(r)) {
          hit = true
          if (!(r.target instanceof Element && confinedToHitInert(r.target))) motion = true
        }
        continue
      }
      if (r.type !== 'attributes') continue
      const el = r.target
      const name = r.attributeName
      if (!(el instanceof Element) || name === null) continue
      if (inertLeaves.has(el)) {
        if (leafNow(el)) continue // 327：还是 inert 叶子的类名、样式变化不改变命中
        inertLeaves.delete(el)
      }
      if (isInertAttribute(name)) continue
      if (el instanceof SVGElement) {
        // SVG 内部图元（`path` 等）不参与光标提供者的命中；最外层的 `<svg>` 只有 `class` / `style` 能改变命中。
        if (el.ownerSVGElement !== null) continue
        if (name !== 'class' && name !== 'style') continue
      }
      if (name === 'style' && !target.isProviderNode(el) && !styleChangeAffectsHit(r.oldValue, el.getAttribute('style'))) continue
      if (el instanceof HTMLLinkElement) dataRefs = undefined
      if (name.startsWith('data-') && !dataAttrMatters(name)) continue
      if (isChurning(el, name)) churnFrame = frameIndex
      else {
        hit = true
        if (!confinedToHitInert(el)) motion = true
      }
    }
    if (hit) signal(motion)
  })

  /** 327：不影响命中的动画与事件不报（判断见 `isHitInertLeaf`）：它的起止不改变谁在指针下面。伪元素的事件照报。 */
  const isHitInert = (el: Element): boolean => leafNow(el)
  /** 327：自己与子树都不能被点到（`pointer-events: none` 一路到底）。 */
  const isHitInertTree = (el: Element): boolean =>
    win.getComputedStyle(el).pointerEvents === 'none' && !Array.from(el.querySelectorAll('*')).some((d) => win.getComputedStyle(d).pointerEvents !== 'none')
  /** 327：`el` 脱离文档流（absolute / fixed），自己与子树都不能被点到。 */
  const hitInertSubtree = (el: Element): boolean => isOutOfFlowInert(styleOf(el)) && isHitInertTree(el)
  /**
   * 327：一次变化（落在 el 上）只在一个脱离文档流、自己与子树都不能被点到的祖先里面（取最近的 absolute / fixed 祖先，含自己）：它挪不动别的元素，
   * 也起不了能被点到的运动，不必做动画检查，只作废悬停。判定计数器、连击数字都是这样（`.key-counter` 是 absolute、pointer-events:none）。
   */
  const confinedToHitInert = (el: Element): boolean => {
    for (let n: Element | null = el; n !== null; n = n.parentElement) {
      const { position } = styleOf(n)
      if (position === 'absolute' || position === 'fixed') return hitInertSubtree(n)
    }
    return false
  }
  const onMotionEvent = (e: Event): void => {
    const pseudo = (e as { pseudoElement?: string }).pseudoElement
    if (!pseudo && e.target instanceof Element && isHitInert(e.target)) return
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
      motionActive = doc.getAnimations().some((a) => animationMovesHitArea(a, isHitInert, isHitInertTree))
      // 在动：每帧报；刚跑完：再报一次，落在终态上。
      if (motionActive || was) target.invalidateHover()
    },
    dispose(): void {
      stopPresence()
      detach()
    },
  }
}
