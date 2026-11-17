// 100 第三轮：中央阴影（`BreakOverlay.cs:58-81` 的 EdgeEffect）的逐点读数。期望值手算，不 import 被测模块的常量。
//
// 框架 `CompositeDrawable.DrawNode.cs:115-146` + `sh_Masking.h:63-124` 对 80×4、CornerRadius 2（CircularContainer）、Radius 260、Roundness 12 的逐步代入：
//   遮罩矩形 = 容器外扩 260 → 600×524（半宽 300、半高 262）；CornerRadius = 2 + 260 + 12 = 274；BlendRange = 260；AlphaExponent = 2。
//   着色器里每轴 max(下右偏移 + r, 左上偏移 + r)：|x| − 300 + 274 = |x| − 26、|y| − 262 + 274 = |y| + 12（后一项恒为正，所以恒走「缩小矩形之外」那支）；
//   dist = hypot(max(0, |x| − 26), |y| + 12) / 260；fadeStart = 274 / 260；alpha = min(fadeStart − dist, 1)^2。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SHADOW_COLOUR_ALPHA, SHADOW_HALF_HEIGHT, SHADOW_HALF_WIDTH, shadowAlphaAt } from './breakOverlayModel.ts'

function near(actual: number, expected: number, message: string, eps = 1e-12): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

test('阴影范围与色 alpha（外接 600×524，Gray(0.2) α0.8）', () => {
  assert.equal(SHADOW_HALF_WIDTH, 300)
  assert.equal(SHADOW_HALF_HEIGHT, 262)
  assert.equal(SHADOW_COLOUR_ALPHA, 0.8)
})

test('shadowAlphaAt：中心平台、沿 y 轴、沿 x 轴、对角、边缘归零', () => {
  // 中心：fadeStart − dist = 274/260 − 12/260 = 262/260 > 1 → 夹到 1。
  assert.equal(shadowAlphaAt(0, 0), 1)
  // 平台的边：fadeStart − dist = 1 ⇒ |y| + 12 = 14 ⇒ |y| = 2（x 在 ±26 之内）。
  near(shadowAlphaAt(0, 2), 1, 'y=2')
  // 沿 y 轴：((262 − |y|) / 260)^2。
  near(shadowAlphaAt(0, 100), Math.pow(162 / 260, 2), 'y=100')
  near(shadowAlphaAt(0, -100), Math.pow(162 / 260, 2), 'y=-100')
  near(shadowAlphaAt(0, 200), Math.pow(62 / 260, 2), 'y=200')
  assert.equal(shadowAlphaAt(0, 262), 0)
  assert.equal(shadowAlphaAt(0, 300), 0)
  // 沿 x 轴：|x| ≤ 26 与 x = 0 相同，之后 ((274 − hypot(|x| − 26, 12)) / 260)^2。
  near(shadowAlphaAt(26, 0), 1, 'x=26')
  near(shadowAlphaAt(100, 0), Math.pow((274 - Math.hypot(74, 12)) / 260, 2), 'x=100')
  near(shadowAlphaAt(-200, 0), Math.pow((274 - Math.hypot(174, 12)) / 260, 2), 'x=-200')
  // 对角：两项都有。
  near(shadowAlphaAt(100, 100), Math.pow((274 - Math.hypot(74, 112)) / 260, 2), '(100, 100)')
  assert.equal(shadowAlphaAt(300, 0), 0)
})
