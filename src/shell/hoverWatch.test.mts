// 274：`hoverWatch.ts` 的纯函数部分：`style` 属性新旧文本之间命中相关的声明有没有变；inert 叶子与动画的判断。
// （MutationObserver / getAnimations 的接线只有浏览器里才有，由 `tests/274-cursor-hit-test-static-pointer.spec.ts` 守。）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animationMovesHitArea, childListRecordIsInert, type ChildListCtx, confinedToHitInert, HIT_INERT_ATTRIBUTE, isHitInertLeaf, isInMarkedHitInert, hitReachOf, isInsideMarkedHitInert, memoStyleOf, styleChangeAffectsHit, tickHitInert, type StyleOf } from './hoverWatch.ts'

test('每帧都在写的几何声明（血条宽度、变换、自定义属性）不算命中相关', () => {
  assert.equal(styleChangeAffectsHit('width: 40%', 'width: 41%'), false)
  assert.equal(styleChangeAffectsHit('transform: scaleX(0.5); opacity: 1', 'transform: scaleX(0.51); opacity: 1'), false)
  assert.equal(styleChangeAffectsHit('--hud-cell-w: 12', '--hud-cell-w: 14'), false)
  assert.equal(styleChangeAffectsHit(null, 'opacity: 0.5'), false)
  assert.equal(styleChangeAffectsHit('opacity: 0.5', null), false)
})

test('命中相关的声明变了才算：pointer-events、visibility、display 等', () => {
  assert.equal(styleChangeAffectsHit('pointer-events: auto', 'pointer-events: none'), true, 'SkipOverlay 的 acceptsPointer')
  assert.equal(styleChangeAffectsHit('translate: 0 -100%; opacity: 0; visibility: hidden', 'translate: 0 0; opacity: 1; visibility: visible'), true, 'Toolbar')
  assert.equal(styleChangeAffectsHit(null, 'visibility: hidden'), true, '新增一条')
  assert.equal(styleChangeAffectsHit('display: none', null), true, '删掉一条')
  assert.equal(styleChangeAffectsHit('display: block', 'display:block'), false, '只是空白不同，值没变')
})

test('命中相关的声明没变、只有别的声明变了：不算', () => {
  assert.equal(styleChangeAffectsHit('visibility: hidden; width: 10px', 'visibility: hidden; width: 20px'), false)
  assert.equal(styleChangeAffectsHit('pointer-events: none; transform: translateX(1px)', 'pointer-events: none; transform: translateX(2px)'), false)
})

test('文本完全相同：不算', () => {
  assert.equal(styleChangeAffectsHit('visibility: hidden', 'visibility: hidden'), false)
  assert.equal(styleChangeAffectsHit(null, null), false)
})

// 327：动画的目标是 pointer-events:none 的 inert 叶子（判定线）时，它怎么动都不改变 elementFromPoint 的结果，不算「命中区域在动」。
test('327 动画的目标是 inert 叶子（判定线）：不算在动；能被点到的目标照旧算', () => {
  const target = {} as unknown as Element
  const anim = (over: { playState?: string; iterations?: number; endTime?: number } = {}) =>
    ({
      playState: over.playState ?? 'running',
      effect: { target, getComputedTiming: () => ({ iterations: over.iterations ?? 1, endTime: over.endTime ?? 5100 }) },
    }) as unknown as Animation
  const inert = (): boolean => true
  const live = (): boolean => false
  assert.equal(animationMovesHitArea(anim(), inert), false, '判定线的动画：目标是 pointer-events:none')
  assert.equal(animationMovesHitArea(anim(), live), true, '目标能被点到：照旧算在动')
  assert.equal(animationMovesHitArea(anim({ playState: 'finished' }), live), false, '已经跑完')
  assert.equal(animationMovesHitArea(anim({ iterations: Infinity }), live), false, '无限循环的不算（与原来一样）')
})

test('327 isHitInertLeaf：只有 pointer-events:none 且脱离文档流（absolute / fixed）的叶子算 inert；带子元素的容器不算；文档流里的不算', () => {
  const leaf = { childElementCount: 0 }
  const container = { childElementCount: 3 }
  const line = { pointerEvents: 'none', position: 'absolute' }
  assert.equal(isHitInertLeaf(leaf, () => line), true, '判定线：叶子、inert、绝对定位')
  assert.equal(isHitInertLeaf(leaf, () => ({ pointerEvents: 'none', position: 'fixed' })), true, 'fixed 也脱离文档流')
  assert.equal(isHitInertLeaf(leaf, () => ({ pointerEvents: 'auto', position: 'absolute' })), false, '叶子但自己 auto：能被点到')
  assert.equal(isHitInertLeaf(leaf, () => ({ pointerEvents: 'none', position: 'static' })), false, '文档流里的叶子：增删会推挤别的元素的布局，照旧报')
  assert.equal(isHitInertLeaf(container, () => line), false, 'inert 容器：子元素可能 auto，照旧算在动')
})

test('327 伪元素的动画不排除（伪元素可以自己设 pointer-events，与宿主不一定相同）', () => {
  const target = {} as unknown as Element
  const anim = (pseudoElement: string | null) =>
    ({
      playState: 'running',
      effect: { target, pseudoElement, getComputedTiming: () => ({ iterations: 1, endTime: 5100 }) },
    }) as unknown as Animation
  const inert = (): boolean => true
  assert.equal(animationMovesHitArea(anim(null), inert), false, '宿主 inert 的动画：不算')
  assert.equal(animationMovesHitArea(anim('::before'), inert), true, '伪元素的动画：照旧算')
})

// 327：关键帧对象每一帧都带 offset / easing / composite / computedOffset，这些不是要动的属性（原先 `offset` 被当成运动路径属性，任何关键帧动画都算在动）；
// 只动绘制用的属性（不透明度、颜色）不挪命中区域，动布局与变换的照旧算。
test('327 动画的属性：关键帧的非属性键不算属性；只动绘制用的属性不算；动布局与变换的照旧算', () => {
  class FakeKeyframeEffect {
    readonly target: Element
    readonly pseudoElement = null
    readonly frames: readonly object[]
    constructor(target: Element, frames: readonly object[]) {
      this.target = target
      this.frames = frames
    }
    getComputedTiming() {
      return { iterations: 1, endTime: 500 }
    }
    getKeyframes() {
      return this.frames
    }
  }
  const g = globalThis as unknown as Record<string, unknown>
  const saved = g.KeyframeEffect
  g.KeyframeEffect = FakeKeyframeEffect
  try {
    const target = {} as unknown as Element
    const meta = { offset: null, easing: 'linear', composite: 'auto', computedOffset: 0 }
    const anim = (frames: object[]) => ({ playState: 'running', effect: new FakeKeyframeEffect(target, frames) }) as unknown as Animation
    const live = (): boolean => false
    assert.equal(animationMovesHitArea(anim([{ opacity: '1', ...meta }, { opacity: '0', ...meta }]), live), false, '只动不透明度：不挪命中区域')
    assert.equal(animationMovesHitArea(anim([{ color: 'red', ...meta }, { color: 'blue', ...meta }]), live), false, '只动颜色：绘制用的，不挪命中区域')
    assert.equal(animationMovesHitArea(anim([{ transform: 'scale(1.1)', ...meta }, { transform: 'scale(1)', ...meta }]), live), true, '变换照旧算')
    assert.equal(animationMovesHitArea(anim([{ width: '10px', ...meta }, { width: '20px', ...meta }]), live), true, '动布局的照旧算')
  } finally {
    if (saved === undefined) delete g.KeyframeEffect
    else g.KeyframeEffect = saved
  }
})

// 343：组件声明的标记根（data-hit-inert）：只做 closest 查询，不读样式。
test('343：标记的根（自己或后代）算在标记里；标记之外不算。只用 closest 查询，选择器固定为 [data-hit-inert]', () => {
  const seen: string[] = []
  const inside = { closest: (sel: string) => (seen.push(sel), {}) }
  const outside = { closest: (sel: string) => (seen.push(sel), null) }
  assert.equal(isInMarkedHitInert(inside), true)
  assert.equal(isInMarkedHitInert(outside), false)
  assert.deepEqual(seen, [`[${HIT_INERT_ATTRIBUTE}]`, `[${HIT_INERT_ATTRIBUTE}]`])
  assert.equal(HIT_INERT_ATTRIBUTE, 'data-hit-inert')
})

test('343：严格在标记的根里面（不含根自己）：根自己的属性与动画照报，它的后代不照报', () => {
  const root = { parentElement: null }
  const child = { parentElement: { closest: (sel: string) => (sel === `[${HIT_INERT_ATTRIBUTE}]` ? {} : null) } }
  const outsideChild = { parentElement: { closest: () => null } }
  assert.equal(isInsideMarkedHitInert(root), false)
  assert.equal(isInsideMarkedHitInert(child), true)
  assert.equal(isInsideMarkedHitInert(outsideChild), false)
})

// ---- 343 / 327 方案 A：tick 路径的判据（`tickHitInert`）。假的元素树，只有 `animationMovesHitArea` 与判据碰到的那几个接口。 ----

/** 假的关键帧效果：`animatedProps` 通过 `instanceof KeyframeEffect` 认它（见 `withKeyframeEffectStub`）。 */
class StubKeyframeEffect {
  target: Element | null
  pseudoElement: string | null
  readonly frames: readonly object[]
  constructor(target: Element | null, pseudoElement: string | null, frames: readonly object[]) {
    this.target = target
    this.pseudoElement = pseudoElement
    this.frames = frames
  }
  getComputedTiming() {
    return { iterations: 1, endTime: 500 }
  }
  getKeyframes() {
    return this.frames
  }
}

function withKeyframeEffectStub(fn: () => void): void {
  const g = globalThis as unknown as Record<string, unknown>
  const saved = g.KeyframeEffect
  g.KeyframeEffect = StubKeyframeEffect
  try {
    fn()
  } finally {
    if (saved === undefined) delete g.KeyframeEffect
    else g.KeyframeEffect = saved
  }
}

class FakeNode {
  readonly name: string
  pointerEvents: string
  position: string
  contentVisibility: string
  marked: boolean
  parentElement: FakeNode | null
  readonly children: FakeNode[]
  constructor(name: string, style: { pointerEvents?: string; position?: string; contentVisibility?: string; marked?: boolean } = {}) {
    this.name = name
    this.pointerEvents = style.pointerEvents ?? 'auto'
    this.position = style.position ?? 'static'
    this.contentVisibility = style.contentVisibility ?? 'visible'
    this.marked = style.marked === true
    this.parentElement = null
    this.children = []
  }
  get childElementCount(): number {
    return this.children.length
  }
  append(child: FakeNode): FakeNode {
    child.parentElement = this
    this.children.push(child)
    return child
  }
  hasAttribute(name: string): boolean {
    return name === HIT_INERT_ATTRIBUTE && this.marked
  }
  closest(selector: string): FakeNode | null {
    for (let n: FakeNode | null = this; n !== null; n = n.parentElement) if (selector === `[${HIT_INERT_ATTRIBUTE}]` && n.marked) return n
    return null
  }
  querySelectorAll(_selector: string): FakeNode[] {
    const out: FakeNode[] = []
    const walk = (n: FakeNode): void => {
      for (const c of n.children) {
        out.push(c)
        walk(c)
      }
    }
    walk(this)
    return out
  }
}

/** 数每个假元素被读了几次样式（判据的读样式次数）。 */
function countingStyleOf(reads: Map<FakeNode, number>): StyleOf {
  return (el: Element) => {
    const n = el as unknown as FakeNode
    reads.set(n, (reads.get(n) ?? 0) + 1)
    return { pointerEvents: n.pointerEvents, position: n.position, contentVisibility: n.contentVisibility }
  }
}

/** 同一次 tick 里每个元素最多读一次样式（`tickHitInert` 按元素 memo）；少一次 memo，这里就红。 */
function assertReadsAtMostOnce(reads: Map<FakeNode, number>): void {
  for (const [el, n] of reads) assert.ok(n <= 1, `${el.name} 在一次 tick 里被读了 ${n} 次样式（每个元素每 tick 最多 1 次）`)
}

/** 一个在 `target` 上跑的 transform（或 width）动画；`pseudo` 给伪元素名时是伪元素的动画。 */
function fakeAnim(target: FakeNode, opts: { pseudo?: string; prop?: 'transform' | 'width' } = {}): Animation {
  const frames = opts.prop === 'width' ? [{ width: '10px' }, { width: '20px' }] : [{ transform: 'translateY(0px)' }, { transform: 'translateY(-10px)' }]
  return { playState: 'running', effect: new StubKeyframeEffect(target as unknown as Element, opts.pseudo ?? null, frames) } as unknown as Animation
}

test('343 / 327（方案 A）：受限在脱离文档流、整棵不可点的祖先里的 transform 动画（连击计数器那样）：tick 上判为不动', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    counter.append(new FakeNode('digit', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(counter), tickHitInert(countingStyleOf(reads))), false, '绝对定位、整棵不可点：动画挪不动任何能被点到的元素')
    assertReadsAtMostOnce(reads)
  })
})

test('343 / 327（方案 A）：同一个 pointer-events:none 目标，在流、旁边有可点的元素，做 width 动画：判为在动（只看自己整棵不可点会漏掉它）', () => {
  withKeyframeEffectStub(() => {
    const row = new FakeNode('row')
    const bar = row.append(new FakeNode('bar', { pointerEvents: 'none' }))
    row.append(new FakeNode('button'))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(bar, { prop: 'width' }), tickHitInert(countingStyleOf(reads))), true, '在流的 width 动画会推着旁边的按钮挪')
    assertReadsAtMostOnce(reads)
  })
})

test('327（方案 A）：脱流祖先里还有可点的元素：目标做 transform 动画不算受限，判为在动', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    hud.append(new FakeNode('clickable', { pointerEvents: 'auto' }))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(counter), tickHitInert(countingStyleOf(reads))), true, '同一个容器里有能被点到的元素，动画能挪到它')
    assertReadsAtMostOnce(reads)
  })
})

test('327（方案 A）：伪元素的动画判为在动（伪元素可以自己设 pointer-events，宿主在受限祖先里也不排除）', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(counter, { pseudo: '::before' }), tickHitInert(countingStyleOf(reads))), true)
    assertReadsAtMostOnce(reads)
  })
})

test('343（方案 A）：标记根里面的动画不算在动（只看 closest，不读样式）', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none', marked: true })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(counter), tickHitInert(countingStyleOf(reads))), false)
    assert.equal(reads.get(counter) ?? 0, 0, '标记根里的目标不读样式')
  })
})

test('343 / 327（方案 A）：同一次 tick 里，同一个元素只读一次样式（第二个动画不再读）', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    counter.append(new FakeNode('digit', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    const hit = tickHitInert(countingStyleOf(reads))
    animationMovesHitArea(fakeAnim(counter), hit)
    const afterFirst = reads.get(counter) ?? 0
    animationMovesHitArea(fakeAnim(counter), hit)
    assert.equal(reads.get(counter) ?? 0, afterFirst, '同一个目标的第二个动画，判断已经有了，不再读')
    assertReadsAtMostOnce(reads)
  })
})

test('327（方案 A）：同一次 tick 里，同一个脱流祖先的子树只扫一次（两个目标共用一个容器）', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const c1 = hud.append(new FakeNode('c1', { pointerEvents: 'none' }))
    const c2 = hud.append(new FakeNode('c2', { pointerEvents: 'none' }))
    const far = c2.append(new FakeNode('far', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    const hit = tickHitInert(countingStyleOf(reads))
    animationMovesHitArea(fakeAnim(c1), hit)
    const afterFirst = reads.get(far) ?? 0
    animationMovesHitArea(fakeAnim(c2), hit)
    assert.equal(reads.get(far) ?? 0, afterFirst, '容器的子树第二次不再扫')
    assertReadsAtMostOnce(reads)
  })
})

test('343（方案 A）：受限的脱流祖先里包着标记根：扫描不进标记根的子树（组件断言它不可点，不读样式）', () => {
  withKeyframeEffectStub(() => {
    const hud = new FakeNode('hud', { position: 'absolute', pointerEvents: 'none' })
    const counter = hud.append(new FakeNode('counter', { pointerEvents: 'none' }))
    const inner = hud.append(new FakeNode('inner', { pointerEvents: 'none', marked: true }))
    const deep = inner.append(new FakeNode('deep', { pointerEvents: 'none' }))
    const reads = new Map<FakeNode, number>()
    assert.equal(animationMovesHitArea(fakeAnim(counter), tickHitInert(countingStyleOf(reads))), false)
    assert.equal(reads.get(deep) ?? 0, 0, '标记根的子树不读样式')
  })
})

// 350：childList 记录的判定。挂上 / 摘掉标记根（HUD、失败层、休息段覆盖层、过渡屏退场层）不读父元素的样式：
// 读样式是强制重算的来源（一次 DOM 改动之后的第一次读），所以读的次数本身就是要守的。
class ChildFakeEl {
  readonly name: string
  readonly marked: boolean
  constructor(name: string, marked = false) {
    this.name = name
    this.marked = marked
  }
}

function childListCtxFor(o: { inertLeaves?: readonly ChildFakeEl[]; inertParents?: readonly ChildFakeEl[] } = {}) {
  const reads = { parent: 0, leaf: 0 }
  const leaves = new Set<ChildFakeEl>()
  const ctx: ChildListCtx<ChildFakeEl> = {
    isElement: (node): node is ChildFakeEl => node instanceof ChildFakeEl,
    isMarked: (el) => el.marked,
    isLeafInert: (el) => {
      reads.leaf++
      return (o.inertLeaves ?? []).includes(el)
    },
    isParentInert: (el) => {
      reads.parent++
      return (o.inertParents ?? []).includes(el)
    },
    leaves: {
      has: (el) => leaves.has(el),
      add: (el) => leaves.add(el),
      delete: (el) => leaves.delete(el),
    },
  }
  return { ctx, reads, leaves }
}

test('350：挂上一个标记根：不读父元素的样式，也不读它自己（标记根整棵不可点，挂上不改变命中）', () => {
  const { ctx, reads } = childListCtxFor()
  const main = new ChildFakeEl('main')
  const hud = new ChildFakeEl('hud-root', true)
  assert.equal(childListRecordIsInert({ target: main, addedNodes: [hud], removedNodes: [] }, ctx), true)
  assert.deepEqual(reads, { parent: 0, leaf: 0 })
})

test('350：摘掉一个标记根：同样不读父元素的样式', () => {
  const main = new ChildFakeEl('main')
  const hud = new ChildFakeEl('hud-root', true)
  const { ctx, reads } = childListCtxFor({ inertParents: [main] })
  assert.equal(childListRecordIsInert({ target: main, addedNodes: [], removedNodes: [hud] }, ctx), true)
  assert.deepEqual(reads, { parent: 0, leaf: 0 })
})

test('350：挂上一个未标记的 inert 叶子：只读它自己，不读父元素', () => {
  const main = new ChildFakeEl('main')
  const pin = new ChildFakeEl('pin')
  const { ctx, reads, leaves } = childListCtxFor({ inertLeaves: [pin] })
  assert.equal(childListRecordIsInert({ target: main, addedNodes: [pin], removedNodes: [] }, ctx), true)
  assert.deepEqual(reads, { parent: 0, leaf: 1 })
  assert.equal(leaves.has(pin), true, '登记成叶子，之后的属性变化照旧不报')
})

test('327 / 350：删掉先前是 inert 叶子的元素：不影响命中的前提是父元素仍是 inert，所以要读父元素', () => {
  const main = new ChildFakeEl('main')
  const pin = new ChildFakeEl('pin')
  const { ctx, reads, leaves } = childListCtxFor({ inertParents: [main] })
  leaves.add(pin)
  assert.equal(childListRecordIsInert({ target: main, addedNodes: [], removedNodes: [pin] }, ctx), true)
  assert.deepEqual(reads, { parent: 1, leaf: 0 })
})

test('327：文字节点的增删只在父元素脱流 inert 时才不影响命中（读父元素）', () => {
  const main = new ChildFakeEl('main')
  const { ctx, reads } = childListCtxFor()
  assert.equal(childListRecordIsInert({ target: main, addedNodes: [{ text: 'x' }], removedNodes: [] }, ctx), false)
  assert.deepEqual(reads, { parent: 1, leaf: 0 })
})

// 350：标记根的子树是组件自己的断言（343），不扫；根自己的样式照读（343：根自己的变化照报）。
// 原先每次它的属性变化都要扫一遍直接子元素的 pointer-events；游玩过渡屏退场时那是整张过渡屏的读取。
test('350：标记根的子树不扫，根自己的样式照读', () => {
  const hud = new FakeNode('hud-root', { position: 'absolute', pointerEvents: 'none', marked: true })
  const child = hud.append(new FakeNode('child', { pointerEvents: 'none' }))
  const reads = new Map<FakeNode, number>()
  assert.equal(confinedToHitInert(hud as unknown as Element, countingStyleOf(reads)), true)
  assert.ok((reads.get(hud) ?? 0) >= 1, '标记根自己的样式照读')
  assert.equal(reads.get(child) ?? 0, 0, '标记根的子树不扫')
})

test('350：标记根自己变成可点（pointer-events:auto）：不算受限，照报', () => {
  const hud = new FakeNode('hud-root', { position: 'absolute', pointerEvents: 'auto', marked: true })
  assert.equal(confinedToHitInert(hud as unknown as Element, countingStyleOf(new Map())), false)
})

// 350：content-visibility: hidden 的里面不渲染（App 设置抽屉收起后用的就是这个，206）：严格的后代算在里面；根自己的框还在，不算（除非 includeSelf）。
test('350：content-visibility: hidden 的里面不渲染：严格的后代 unrendered；根自己不算（includeSelf 时算）', () => {
  const drawer = new FakeNode('drawer', { position: 'fixed', pointerEvents: 'auto', contentVisibility: 'hidden' })
  const button = drawer.append(new FakeNode('button'))
  const label = button.append(new FakeNode('label'))
  const sty = countingStyleOf(new Map())
  assert.equal(hitReachOf(label as unknown as Element, sty), 'unrendered')
  assert.equal(hitReachOf(button as unknown as Element, sty), 'unrendered')
  assert.equal(hitReachOf(drawer as unknown as Element, sty), 'open', '根自己的框还在：它自己的变化照报')
  assert.equal(hitReachOf(drawer as unknown as Element, sty, undefined, true), 'unrendered', '子节点的增删：父元素隐藏时就不渲染')
  assert.equal(hitReachOf(new FakeNode('shown') as unknown as Element, sty), 'open')
})

test('350：收起的根里面有一层脱离文档流但能被点到的，这一层不挡，它外面的收起根照样算不渲染', () => {
  const drawer = new FakeNode('drawer', { position: 'fixed', pointerEvents: 'auto', contentVisibility: 'hidden' })
  const popup = drawer.append(new FakeNode('popup', { position: 'absolute', pointerEvents: 'auto' }))
  const item = popup.append(new FakeNode('item'))
  assert.equal(hitReachOf(item as unknown as Element, countingStyleOf(new Map())), 'unrendered')
})

// 350：一批记录共用的样式读取：同一个元素在一批里只读一次（同一帧里的变化不重复读同一个祖先）。
test('350：一批记录共用的样式读取：同一个元素只读一次', () => {
  const a = new FakeNode('a')
  const b = a.append(new FakeNode('b'))
  const reads = new Map<FakeNode, number>()
  const memo = memoStyleOf(countingStyleOf(reads))
  memo(a as unknown as Element)
  memo(a as unknown as Element)
  memo(b as unknown as Element)
  assert.equal(reads.get(a), 1)
  assert.equal(reads.get(b), 1)
})
