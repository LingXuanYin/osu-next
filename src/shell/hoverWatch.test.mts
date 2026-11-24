// 274：`hoverWatch.ts` 的纯函数部分：`style` 属性新旧文本之间命中相关的声明有没有变；inert 叶子与动画的判断。
// （MutationObserver / getAnimations 的接线只有浏览器里才有，由 `tests/274-cursor-hit-test-static-pointer.spec.ts` 守。）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animationMovesHitArea, HIT_INERT_ATTRIBUTE, isHitInertLeaf, isInMarkedHitInert, isInsideMarkedHitInert, styleChangeAffectsHit } from './hoverWatch.ts'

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
