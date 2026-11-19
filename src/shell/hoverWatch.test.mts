// 274：`hoverWatch.ts` 的纯函数部分：`style` 属性新旧文本之间，命中相关的声明有没有变。
// （MutationObserver / getAnimations 的接线只有浏览器里才有，由 `tests/274-cursor-hit-test-static-pointer.spec.ts` 守。）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { styleChangeAffectsHit } from './hoverWatch.ts'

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
