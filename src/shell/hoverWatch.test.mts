// 274：`hoverWatch.ts` 的纯函数部分：`style` 属性新旧文本之间，命中相关的声明有没有变。
// （MutationObserver / getAnimations 的接线只有浏览器里才有，由 `tests/274-cursor-hit-test-static-pointer.spec.ts` 守。）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animationMovesHitArea, dataNamesInStyles, isHitInertLeaf, styleChangeAffectsHit } from './hoverWatch.ts'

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

// 327：动画的目标在 pointer-events:none 的子树里（判定线、横幅、HUD 整棵树），它怎么动都不改变 elementFromPoint 的结果，不算「命中区域在动」。
test('327 动画的目标不参与命中（pointer-events:none）：不算在动；能被点到的目标照旧算', () => {
  const target = {} as unknown as Element
  const anim = (over: { playState?: string; iterations?: number; endTime?: number } = {}) =>
    ({
      playState: over.playState ?? 'running',
      effect: { target, getComputedTiming: () => ({ iterations: over.iterations ?? 1, endTime: over.endTime ?? 5100 }) },
    }) as unknown as Animation
  const inert = (): boolean => true
  const live = (): boolean => false
  assert.equal(animationMovesHitArea(anim(), inert, live), false, '判定线的动画：目标是 pointer-events:none')
  assert.equal(animationMovesHitArea(anim(), live, live), true, '目标能被点到：照旧算在动')
  assert.equal(animationMovesHitArea(anim({ playState: 'finished' }), live, live), false, '已经跑完')
  assert.equal(animationMovesHitArea(anim({ iterations: Infinity }), live, live), false, '无限循环的不算（与原来一样）')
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
  const live = (): boolean => false
  assert.equal(animationMovesHitArea(anim(null), inert, live), false, '宿主 inert 的动画：不算')
  assert.equal(animationMovesHitArea(anim('::before'), inert, live), true, '伪元素的动画：照旧算')
})

// 327：样式表里提到的 data-*：`[data-x]` 选择器与 `attr(data-x)`，嵌套在 @media 里的也算；读不了的样式表不敢说（null）。
test('327 dataNamesInStyles：样式表提到的 data-* 名；嵌套规则也算；读不了的样式表返回 null', () => {
  const sheet = (...cssTexts: string[]) => ({ cssRules: cssTexts.map((cssText) => ({ cssText })) }) as unknown as StyleSheetList
  const names = dataNamesInStyles([sheet('.a[data-state="saved"] { display: none }', '.b::before { content: attr(data-label) }')])
  assert.deepEqual([...names!].sort(), ['data-label', 'data-state'])
  const nested = dataNamesInStyles([
    { cssRules: [{ cssText: '@media (min-width: 1px) { .c[data-mode] { opacity: 1 } }', cssRules: [{ cssText: '.c[data-mode] { opacity: 1 }' }] }] } as unknown as StyleSheetList,
  ])
  assert.deepEqual([...nested!], ['data-mode'])
  const unreadable = {
    get cssRules(): never {
      throw new Error('SecurityError')
    },
  } as unknown as StyleSheetList
  assert.equal(dataNamesInStyles([unreadable]), null, '读不了就不敢说')
})

// 327：关键帧对象每一帧都带 offset / easing / composite / computedOffset，这些不是要动的属性（原先 `offset` 被当成运动路径属性，任何关键帧动画都算在动）；
// 只动变换的动画，子树里没有能被点到的元素时不挪命中区域；动布局的照旧算。
test('327 动画的属性：关键帧的非属性键不算属性；只动变换且子树都不可点时不算；动布局的照旧算', () => {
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
    const treeInert = (): boolean => true
    assert.equal(animationMovesHitArea(anim([{ opacity: '1', ...meta }, { opacity: '0', ...meta }]), live, live), false, '只动不透明度：不挪命中区域')
    assert.equal(animationMovesHitArea(anim([{ color: 'red', ...meta }, { color: 'blue', ...meta }]), live, live), false, '只动颜色：绘制用的，不挪命中区域')
    assert.equal(animationMovesHitArea(anim([{ transform: 'scale(1.1)', ...meta }, { transform: 'scale(1)', ...meta }]), live, live), true, '子树里有能被点到的元素：变换照旧算')
    assert.equal(animationMovesHitArea(anim([{ transform: 'scale(1.1)', ...meta }, { transform: 'scale(1)', ...meta }]), live, treeInert), false, '只动变换、子树都不可点：不算')
    assert.equal(animationMovesHitArea(anim([{ width: '10px', ...meta }, { width: '20px', ...meta }]), live, treeInert), true, '动布局的：子树不可点也算（可能挤开兄弟元素）')
  } finally {
    if (saved === undefined) delete g.KeyframeEffect
    else g.KeyframeEffect = saved
  }
})
