// #159：mania 触摸区的命中、格的位置与竖屏铺满屏宽的列宽（touchLayout.ts）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { portraitTouchColumnWidths, touchColumnAt, touchReceptorRects, uiUnitPx } from './touchLayout.ts'

test('逻辑单位：1024 × 768 参考画布取短边', () => {
  assert.equal(uiUnitPx(1024, 768), 1)
  assert.equal(uiUnitPx(390, 844), 390 / 1024)
  assert.equal(uiUnitPx(844, 390), 390 / 768)
})

test('4K、无空隙：宽 400 等分成 4 段，每段 100', () => {
  assert.equal(touchColumnAt(0, 10, 400, 100, 4, 0), 0)
  assert.equal(touchColumnAt(99.9, 10, 400, 100, 4, 0), 0)
  assert.equal(touchColumnAt(100, 10, 400, 100, 4, 0), 1)
  assert.equal(touchColumnAt(250, 10, 400, 100, 4, 0), 2)
  assert.equal(touchColumnAt(400, 10, 400, 100, 4, 0), 3)
})

test('有空隙时空隙从中间劈开分给两侧（官方命中区外扩 Spacing / 2），整条宽度没有死区', () => {
  // 宽 430、4 列、空隙 10：格宽 100，格 i 画在 [110 i, 110 i + 100]，空隙 [100, 110] 的中点 105 是 0/1 的分界。
  assert.deepEqual(touchReceptorRects(430, 4, 10), [
    { left: 0, width: 100 },
    { left: 110, width: 100 },
    { left: 220, width: 100 },
    { left: 330, width: 100 },
  ])
  assert.equal(touchColumnAt(104.9, 0, 430, 50, 4, 10), 0)
  assert.equal(touchColumnAt(105, 0, 430, 50, 4, 10), 1)
  assert.equal(touchColumnAt(214.9, 0, 430, 50, 4, 10), 1)
  assert.equal(touchColumnAt(215, 0, 430, 50, 4, 10), 2)
  assert.equal(touchColumnAt(430, 0, 430, 50, 4, 10), 3)
  for (let x = 0; x <= 430; x += 0.5) assert.notEqual(touchColumnAt(x, 1, 430, 50, 4, 10), null, `x=${x} 落空`)
})

test('区外（左右两端之外、上下之外）不命中', () => {
  assert.equal(touchColumnAt(-0.1, 10, 400, 100, 4, 0), null)
  assert.equal(touchColumnAt(400.1, 10, 400, 100, 4, 0), null)
  assert.equal(touchColumnAt(10, -1, 400, 100, 4, 0), null)
  assert.equal(touchColumnAt(10, 101, 400, 100, 4, 0), null)
})

test('1K–10K 都能把整条宽度分完，每列都有命中段，且列号单调', () => {
  for (let n = 1; n <= 10; n++) {
    const seen = new Set<number>()
    let last = -1
    for (let x = 0; x <= 390; x += 0.25) {
      const c = touchColumnAt(x, 0, 390, 422, n, 3.8)
      assert.notEqual(c, null)
      assert.ok(c! >= last, `${n}K 列号回退：x=${x}`)
      last = c!
      seen.add(c!)
    }
    assert.equal(seen.size, n, `${n}K 只命中了 ${seen.size} 列`)
  }
})

test('格的位置与命中一致：每格中心命中自己那一列', () => {
  const rects = touchReceptorRects(390, 7, 3.8)
  assert.equal(rects.length, 7)
  const last = rects[6]!
  assert.ok(Math.abs(last.left + last.width - 390) < 1e-9, '最后一格的右沿贴着触摸区右沿')
  rects.forEach((r, i) => assert.equal(touchColumnAt(r.left + r.width / 2, 0, 390, 400, 7, 3.8), i))
})

test('竖屏铺满屏宽：内容框宽减去列距后等分、取整', () => {
  const margins = new Array(4).fill({ left: 1, right: 1 })
  // 内容框宽 284.7，列距合计 8：(284.7 − 8) / 4 = 69.175 → 69。
  assert.deepEqual(portraitTouchColumnWidths({ touchLayout: true, canvasWidth: 390, canvasHeight: 844, stageCount: 1, frameWidth: 284.7, margins }), [69, 69, 69, 69])
  const seven = new Array(7).fill({ left: 1, right: 1 })
  const widths = portraitTouchColumnWidths({ touchLayout: true, canvasWidth: 412, canvasHeight: 915, stageCount: 1, frameWidth: 500, margins: seven })!
  assert.equal(widths.length, 7)
  assert.ok(widths.every((w) => w === widths[0]), '每列等宽')
  assert.ok(widths[0]! * 7 + 14 <= 500 && (widths[0]! + 1) * 7 + 14 > 500, '舞台宽不超过内容框，且再宽一个单位就超')
})

test('竖屏铺满屏宽只在挂了触屏层、竖屏（宽高比严格小于 1）、单舞台时生效', () => {
  const margins = new Array(4).fill({ left: 1, right: 1 })
  const base = { touchLayout: true, canvasWidth: 390, canvasHeight: 844, stageCount: 1 as const, frameWidth: 284, margins }
  assert.notEqual(portraitTouchColumnWidths(base), null)
  assert.equal(portraitTouchColumnWidths({ ...base, touchLayout: false }), null)
  assert.equal(portraitTouchColumnWidths({ ...base, canvasWidth: 844, canvasHeight: 390 }), null)
  assert.equal(portraitTouchColumnWidths({ ...base, canvasWidth: 600, canvasHeight: 600 }), null)
  assert.equal(portraitTouchColumnWidths({ ...base, stageCount: 2 }), null)
})
