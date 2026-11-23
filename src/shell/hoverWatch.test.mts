// 274：`hoverWatch.ts` 的纯函数部分：`style` 属性新旧文本之间，命中相关的声明有没有变。
// （MutationObserver / getAnimations 的接线只有浏览器里才有，由 `tests/274-cursor-hit-test-static-pointer.spec.ts` 守。）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animationMovesHitArea, isHitInertLeaf, styleChangeAffectsHit } from './hoverWatch.ts'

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
  assert.equal(animationMovesHitArea(anim(), inert), false, '判定线的动画：目标是 pointer-events:none')
  assert.equal(animationMovesHitArea(anim(), live), true, '目标能被点到：照旧算在动')
  assert.equal(animationMovesHitArea(anim({ playState: 'finished' }), live), false, '已经跑完')
  assert.equal(animationMovesHitArea(anim({ iterations: Infinity }), live), false, '无限循环的不算（与原来一样）')
})

test('327 isHitInertLeaf：只有 pointer-events:none 的叶子算 inert；带子元素的容器不算（子元素可能自己 auto）', () => {
  const leaf = { childElementCount: 0 }
  const container = { childElementCount: 3 }
  assert.equal(isHitInertLeaf(leaf, () => 'none'), true, '判定线：叶子、inert')
  assert.equal(isHitInertLeaf(leaf, () => 'auto'), false, '叶子但自己 auto：能被点到')
  assert.equal(isHitInertLeaf(container, () => 'none'), false, 'inert 容器：子元素可能 auto，照旧算在动')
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
