// logo 外圈的几何（seam：`rimGeometry`、`RIM_OUTER`、`RIM_INNER`）。
// 期望值从「环的内、外缘各落在球半径的几倍」这个定义直接推出来，不复述被测公式的写法：
// 盒子半宽 = 球半径 × (1 − inset/50)（inset 是相对球径见方的盒的每边外扩百分数，盒子宽 = 球径 × (1 + 2 × |inset|/100)），环内缘 = 盒子半宽 − 环宽。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RIM_INNER, RIM_OUTER, RIPPLE_BASE, RIPPLE_INSET_PERCENT, rimExtentPx, rimGeometry } from './logoRim.ts'

function edges(diameter: number): { inner: number; outer: number } {
  const g = rimGeometry(diameter)
  const outer = (diameter * (1 + (2 * -g.insetPercent) / 100)) / 2
  return { inner: outer - g.borderWidthPx, outer }
}

test('环的内缘压进球里（< 球半径），否则球边与环内缘的抗锯齿像素之间会透出底下的频谱条', () => {
  for (const d of [48, 202, 405, 432.4, 608]) {
    const e = edges(d)
    assert.ok(e.inner < d / 2, `球径 ${d}：环内缘 ${e.inner} 应小于球半径 ${d / 2}`)
    assert.ok(e.outer > d / 2, `球径 ${d}：环外缘 ${e.outer} 应大于球半径 ${d / 2}`)
  }
})

test('环的内、外缘就是 RIM_INNER、RIM_OUTER 倍球半径，且随球径等比（交接途中球径变，环跟着等比）', () => {
  for (const d of [48, 202, 405, 608]) {
    const e = edges(d)
    assert.ok(Math.abs(e.inner - (d / 2) * RIM_INNER) < 1e-9, `球径 ${d}：内缘 ${e.inner}`)
    assert.ok(Math.abs(e.outer - (d / 2) * RIM_OUTER) < 1e-9, `球径 ${d}：外缘 ${e.outer}`)
  }
  assert.ok(Math.abs(rimGeometry(800).borderWidthPx - 2 * rimGeometry(400).borderWidthPx) < 1e-9)
})

test('主菜单 Initial 的球径下环宽 ≥ 10 px（盖得住条根一带的短条），且不超过球半径的 6%（不压成海报框）', () => {
  const w = rimGeometry(405).borderWidthPx
  assert.ok(w >= 10, `环宽 ${w}`)
  assert.ok(w <= 0.06 * (405 / 2), `环宽 ${w}`)
})

test('ripple 圆盘的底径在外圈之外：一拍最多放大 4%，球大小的圆盘（最大 1.04 倍）会整条压在外圈底下', () => {
  const maxRippleScale = 1 + 0.04
  assert.ok(RIPPLE_BASE > RIM_OUTER, `底径 ${RIPPLE_BASE} 应大于外圈外缘 ${RIM_OUTER}`)
  assert.ok(RIPPLE_BASE * maxRippleScale > RIM_OUTER + 0.04, '放大到最大时应有一截露在外圈外面')
  assert.ok(1 * maxRippleScale <= RIM_OUTER, '（对照）球大小的圆盘放到最大仍不出外圈：这正是要换成贴图大小的原因')
  // 盒子宽 = 球径 × (1 + 2 × |inset| / 100) 对应半径 = 球半径 × RIPPLE_BASE
  assert.ok(Math.abs(1 + (2 * -RIPPLE_INSET_PERCENT) / 100 - RIPPLE_BASE) < 1e-9)
})

test('焦点环的让位量 = 外圈伸出球边的宽：环外缘在球半径的 RIM_OUTER 倍', () => {
  for (const d of [48, 405, 608]) {
    assert.ok(Math.abs(d / 2 + rimExtentPx(d) - (d / 2) * RIM_OUTER) < 1e-9)
  }
})
