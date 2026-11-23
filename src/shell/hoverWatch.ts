// 274：光标层命中检测的「布局变了」信号（浏览器宿主这一侧）。
//
// 官方 `GlobalCursorDisplay.Update` 每帧看一次悬停（`GlobalCursorDisplay.cs:76-91`），浏览器里等价的 `elementFromPoint` 是同步布局读取，
// 所以 `CursorDisplay` 只在「指针动了 / 提供者登记变了 / 宿主报告布局变了」时重做（`cursorDisplay.ts` 的 `invalidateHover`）。本文件负责最后一项：
// 盯住那些可能让「指针下是谁」变掉的事，只在它们发生时叫醒光标层。**宁可多报，不可漏报；但稳态游玩里不能每帧都报。**
//
// 信号：
//   1. 子树增删（`childList`）：叠层、对话框、恢复门的挂上与摘掉；
//   2. 属性变化：`class` / `hidden` / `inert` / `aria-hidden` / `data-*` 等。不报的：`aria-value*`（进度条当前值）、SVG 内部图元与 `<svg>` 上除 `class` / `style` 以外的属性
//      （HUD 数字字形每帧换 `d`、`data-char`）；同一元素的同一属性连着 3 帧都在变（血条的 `data-health` 之类每帧刷新的 HUD 状态）也先压下，停下 2 帧后补报一次；
//   3. `style` 属性变化只在命中相关的声明变了时报（`pointer-events` / `visibility` / `display` / `position` / `z-index` 等）。HUD 血条、计时条每帧写 `style`
//      的宽度与变换，那不会改变谁是命中目标；但登记成提供者的元素本身（游玩舞台）的任何 `style` 变化都报，它的尺寸变了悬停区就变了；
//   4. 过渡与动画：CSS 过渡 / 动画、Web Animations（Svelte 5 的 `transition:` 与代码里的 `animate()`）在跑、而且动的是位置 / 尺寸 / 可见性相关的属性时，
//      每帧报一次，直到它们跑完（跑完那一帧再报一次，落在终态上）。无限循环的动画（背景三角形、闪烁）不算；
//   5. 窗口尺寸变化、任何容器滚动。
// 取「在跑的动画」用 `document.getAnimations()`（只刷新样式、不排版），只在有触发信号（1–3、过渡 / 动画事件）之后、或上一帧还有动画在跑时才问，稳态游玩里不问；
// 没有登记任何提供者时（主菜单、选歌页）命中检测恒不做：观察者与事件监听都摘掉，登记第一个提供者时再挂上（`onProvidersPresence`）。
// 已知的缝：对一个现成的元素直接 `element.animate()`、既不动 DOM 也不触发过渡 / 动画事件的 Web Animations，开头没有任何信号，到下一个信号
// （指针动一下、任何 DOM 变化）才会被看到。本仓这样用的地方（`GameplayMenu`、`Results` 的淡出）动的都是不透明度，不改变命中目标，所以不为它改写 `Element.prototype.animate`。

/** 命中相关的 `style` 声明：它们变了，指针下的元素就可能换人（几何属性不在内，见上文第 3 条）。 */
const HIT_STYLE_PROPS: readonly string[] = ['pointer-events', 'visibility', 'display', 'position', 'z-index', 'content-visibility', 'clip-path', 'contain', 'overflow']
const HIT_STYLE_RE = new RegExp(HIT_STYLE_PROPS.join('|'))

/** 动画 / 过渡里这些属性在动时，元素的命中区域会跟着动（kebab 写法；不透明度、颜色、滤镜之类不动命中区域，不在内）。 */
const MOTION_HIT_PROPS: ReadonlySet<string> = new Set([
  ...HIT_STYLE_PROPS,
  'transform',
  'translate',
  'scale',
  'rotate',
  'offset',
  'left',
  'right',
  'top',
  'bottom',
  'inset',
  'width',
  'height',
  'min-width',
  'min-height',
  'max-width',
  'max-height',
  'margin',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin-bottom',
  'padding',
  'padding-left',
  'padding-right',
  'padding-top',
  'padding-bottom',
  'grid-template-columns',
  'grid-template-rows',
  'flex-basis',
  'flex-grow',
  'flex-shrink',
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
 * 327：inert 叶子（`pointer-events: none` 且没有子元素）不影响命中：浏览器做命中测试时直接穿过它，它怎么动都不改变 `elementFromPoint` 的结果。
 * 判定线就是这样的叶子（`HitErrorMeter.svelte` 的 `<span class="line">`，没有子元素）；它们的动画每帧都在跑，原先因此每帧都要扫一遍 `getAnimations()`。
 * 带子元素的 inert 容器不算：子元素可以自己设 `pointer-events: auto`，容器动起来就会动到它们，所以照旧算在动。
 */
export function isHitInertLeaf(el: { readonly childElementCount: number }, pointerEventsOf: () => string): boolean {
  return el.childElementCount === 0 && pointerEventsOf() === 'none'
}

/**
 * 这个动画会不会让命中区域跟着动（判断见 `isHitInertLeaf`）。`isHitInert` 由调用方给，浏览器里是 `(el) => isHitInertLeaf(el, () => getComputedStyle(el).pointerEvents)`。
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
  if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) return MOTION_HIT_PROPS.has(a.transitionProperty)
  if (typeof KeyframeEffect !== 'undefined' && effect instanceof KeyframeEffect) {
    for (const frame of effect.getKeyframes()) {
      for (const key of Object.keys(frame)) if (MOTION_HIT_PROPS.has(kebab(key))) return true
    }
    return false
  }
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

/** 不改变布局也不改变命中目标的 ARIA 值属性（进度条、滑杆的当前值）。 */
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

  const observer = new MutationObserver((records) => {
    let hit = false
    for (const r of records) {
      if (r.type === 'childList') {
        hit = true
        break
      }
      if (r.type !== 'attributes') continue
      const el = r.target
      const name = r.attributeName
      if (!(el instanceof Element) || name === null) continue
      if (isInertAttribute(name)) continue
      if (el instanceof SVGElement) {
        // SVG 内部图元（`path` 等）不参与光标提供者的命中；最外层的 `<svg>` 只有 `class` / `style` 能改变命中。
        if (el.ownerSVGElement !== null) continue
        if (name !== 'class' && name !== 'style') continue
      }
      if (name === 'style' && !target.isProviderNode(el) && !styleChangeAffectsHit(r.oldValue, el.getAttribute('style'))) continue
      if (isChurning(el, name)) churnFrame = frameIndex
      else {
        hit = true
        break
      }
    }
    if (hit) signal(true)
  })

  /** 327：不影响命中的动画与事件不报（判断见 `isHitInertLeaf`）：它的起止不改变谁在指针下面。伪元素的事件照报。 */
  const isHitInert = (el: Element): boolean => isHitInertLeaf(el, () => win.getComputedStyle(el).pointerEvents)
  const onMotionEvent = (e: Event): void => {
    const pseudo = (e as { pseudoElement?: string }).pseudoElement
    if (!pseudo && e.target instanceof Element && isHitInert(e.target)) return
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
      motionActive = doc.getAnimations().some((a) => animationMovesHitArea(a, isHitInert))
      // 在动：每帧报；刚跑完：再报一次，落在终态上。
      if (motionActive || was) target.invalidateHover()
    },
    dispose(): void {
      stopPresence()
      detach()
    },
  }
}
