import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bakeDisc, bakeHorizontalRamp, bakeNoteBody, bakeNoteCap, bakeNoteTail, bakeRing, bakeRoundedBox, bakeVerticalRamp } from './argonBake.ts'

// 逐像素烘焙（预乘 alpha 的白色 / 灰度图，颜色由 sprite 的 tint 给）。取样点是纹素中心（(i + 0.5) / S 个逻辑单位），期望值由官方几何手算：
//   音符 `ArgonNotePiece.cs:21-23`（高 42、强调区占 0.82 = 34.44、圆角 3.4）、`:40-44`（阴影 GradientVertical(黑 α0, 黑)，铺满 42）、`:106-112`（强调区 accent.Lighten(0.1) → accent）、
//   `:61-67`（底边白条 Circle 高 6.8）、`:72-82`（图标 Y = 4、缩放 (1, 0.7)）；长条头图标 `ArgonHoldNoteHeadPiece.cs:12-18`（圆 20×5，Y = 2）；
//   长条尾 `ArgonHoldNoteTailPiece.cs:46-76`（阴影高 0.9 = 37.8，强调区 accent.Darken(0.6) = 0.625，叠一层 α0.4 → 0 的 accent 渐变占上半 17.22）。
// 强调区的竖直渐变用「明度梯度 × tint」近似（L10）：顶 1.0、底 1/1.1，tint = accent × 1.1（超过 1 的通道夹住；偏差见 argonBake.ts 文件头）。

const S = 2

function pixel(bitmap: { width: number; data: Uint8Array }, xLogical: number, yLogical: number): { r: number; a: number } {
  const i = Math.floor(xLogical * S)
  const j = Math.floor(yLogical * S)
  const o = (j * bitmap.width + i) * 4
  return { r: bitmap.data[o]!, a: bitmap.data[o + 3]! }
}

function near(actual: number, expected: number, tol: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: got ${actual}, want ${expected} ± ${tol}`)
}

test('音符身（宽 60）：纹理 120 × 84；左上角在圆角外是空的', () => {
  const b = bakeNoteBody(60, S)
  assert.equal(b.width, 120)
  assert.equal(b.height, 84)
  near(pixel(b, 0.1, 0.1).a, 0, 2, '左上角')
})

test('音符身：顶部 7.56 内只有阴影（黑，alpha = y / 42）；强调区顶 L = 1，底 L = 1/1.1 = 0.909', () => {
  const b = bakeNoteBody(60, S)
  const shade = pixel(b, 30.25, 2.25)
  near(shade.a, (2.25 / 42) * 255, 1.5, '阴影 alpha：2.25 / 42 × 255 = 13.7')
  near(shade.r, 0, 1, '阴影是黑的')
  const top = pixel(b, 30.25, 8.25)
  near(top.a, 255, 0, '强调区不透明')
  near(top.r, 254.5, 1.5, '强调区顶：L = 1 − (1 − 1/1.1) × (8.25 − 7.56) / 34.44 = 0.998')
  const bottom = pixel(b, 30.25, 41.75)
  near(bottom.r, 232, 1.5, '强调区底：L = 1 − 0.0909 × (41.75 − 7.56) / 34.44 = 0.9098 → 232')
})

test('音符帽（tap，宽 60）：底边白条（y 35.2–42）是白的；图标 V 形的顶点在 y ≈ 27.4 处有笔画，V 形两臂之间 y = 22 是空的', () => {
  const c = bakeNoteCap(60, S, 'tap')
  near(pixel(c, 30.25, 38.25).a, 255, 0, '白条')
  near(pixel(c, 30.25, 38.25).r, 255, 0, '白条是白的')
  near(pixel(c, 30.25, 27.4).a, 255, 20, 'V 形顶点的笔画')
  near(pixel(c, 30.25, 22).a, 0, 2, 'V 形两臂之间')
  near(pixel(c, 30.25, 10).a, 0, 0, '帽上半没有东西')
})

test('音符帽（hold 头）：图标是 20 × 5 的圆头横条，中心在 (宽/2, 23)；V 形的位置是空的', () => {
  const c = bakeNoteCap(60, S, 'head')
  near(pixel(c, 30.25, 23).a, 255, 0, '圆头横条中心')
  near(pixel(c, 21, 23).a, 255, 0, '横条左部（离中心 9）')
  near(pixel(c, 30.25, 17).a, 0, 0, '横条上方')
  near(pixel(c, 30.25, 38.25).a, 255, 0, '白条也在')
})

test('长条尾（宽 60）：顶部阴影 alpha = y / 37.8；强调区顶 L 夹到 1，上半渐变到 0.625，下半恒为 0.625（Darken(0.6)）', () => {
  const t = bakeNoteTail(60, S)
  assert.equal(t.width, 120)
  assert.equal(t.height, 84)
  near(pixel(t, 30.25, 2.25).a, (2.25 / 37.8) * 255, 1.5, '阴影 alpha：2.25 / 37.8 × 255 = 15.2')
  near(pixel(t, 30.25, 8.25).r, 255, 1.5, '强调区顶：0.625 + 0.4 × 0.96 = 1.009，夹到 1')
  near(pixel(t, 30.25, 16.25).r, 0.8255 * 255, 2.5, '上半中间：y′ = 8.69，0.625 + 0.4 × (1 − 8.69 / 17.22) = 0.8266')
  near(pixel(t, 30.25, 30.25).r, 0.625 * 255, 1.5, '下半：0.625 × 255 = 159.4')
  near(pixel(t, 30.25, 41.75).r, 0.625 * 255, 1.5, '底')
})

test('圆角盒（宽 60，高 34.44，圆角 3.4）：中心满，四角在圆外是空的', () => {
  const b = bakeRoundedBox(60, 34.44, 3.4, S)
  near(pixel(b, 30, 17).a, 255, 0, '中心')
  near(pixel(b, 0.1, 0.1).a, 0, 2, '左上角')
  near(pixel(b, 59.9, 34.3).a, 0, 2, '右下角')
})

test('环（22 × 14，边宽 4，白）：边上满、中间空；圆（直径 8）：中心满、四角空；竖直渐变：alpha 从 0 升到给定峰值；横向渐变：左 0 右 1', () => {
  const ring = bakeRing(22, 14, 4, S)
  near(pixel(ring, 11.25, 1.5).a, 255, 2, '环的上边')
  near(pixel(ring, 11.25, 7.25).a, 0, 2, '环的中间')
  const disc = bakeDisc(8, S)
  near(pixel(disc, 4.25, 4.25).a, 255, 0, '圆心')
  near(pixel(disc, 0.1, 0.1).a, 0, 2, '圆的角')
  const v = bakeVerticalRamp(0.6, 64)
  near(v.data[3]!, 0, 2, '渐变顶')
  near(v.data[(63 * v.width) * 4 + 3]!, 0.6 * 255 * (63.5 / 64), 2, '渐变底：0.6 × 255 × (63.5 / 64)')
  const h = bakeHorizontalRamp(64)
  near(h.data[3]!, 0, 2, '横向渐变左')
  near(h.data[63 * 4 + 3]!, 255 * (63.5 / 64), 2, '横向渐变右')
})
