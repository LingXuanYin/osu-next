// 39g 单测：旧版滑条体的分层（`osuLegacySliderBody.ts`）。期望值从官方 `LegacySliderBody.cs`（`pinned-b11b274d`）的 `ColourAt` 手算成字面量，不重写它的式子。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { legacySliderBodyBands } from './osuLegacySliderBody.ts'

function near(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}`)
}

const channels = (rgb: number): [number, number, number] => [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff]

// 官方分段（`LegacySliderBody.cs:27-44`，position 0 在路径最外缘、1 在中心线）：
//   shadow_portion = 1 − LEGACY_CIRCLE_RADIUS / OBJECT_RADIUS = 1 − 59 / 64 = 0.078125（`:34`，LEGACY_CIRCLE_RADIUS = 64 − 5，`OsuLegacySkinTransformer.cs:28`）；border_portion = 0.1875（`:35`）；
//   [0, 0.078125]：透明 → (0, 0, 0, 0.25)；(0.078125, 0.1875]：边框色；(0.1875, 1]：外缘色 → 内芯色（sRGB 直接插值）。
// 描边按「宽度 = 2R × (1 − 带外缘的 position)」从外到内叠画，所以第 i 层的 widthRatio = 1 − 它的外缘 position。
test('旧版滑条体分层：阴影带、边框带、主体渐变带的宽度比与不透明度', () => {
  const bands = legacySliderBodyBands({ r: 255, g: 255, b: 255 }, { r: 100, g: 150, b: 200 })
  const shadow = bands.filter((b) => b.kind === 'shadow')
  const border = bands.filter((b) => b.kind === 'border')
  const body = bands.filter((b) => b.kind === 'body')
  assert.equal(border.length, 1, '边框一带')
  assert.ok(shadow.length >= 1 && body.length >= 2)
  // 最外一带是阴影，宽度 2R（widthRatio 1）；阴影不透明度从 0 起、不超过 0.25（`:38`），且逐带递增。
  near(shadow[0]!.widthRatio, 1, '最外带宽度比')
  assert.deepEqual(channels(shadow[0]!.colour), [0, 0, 0], '阴影是黑色')
  for (let i = 0; i < shadow.length; i++) {
    assert.ok(shadow[i]!.alpha > 0 && shadow[i]!.alpha <= 0.25, `阴影第 ${i} 带不透明度在 (0, 0.25]`)
    if (i > 0) assert.ok(shadow[i]!.alpha > shadow[i - 1]!.alpha, '阴影向内逐带变浓')
  }
  // 边框带的外缘就是阴影带的内缘 0.078125：宽度比 1 − 0.078125 = 0.921875；颜色与不透明度就是 SliderBorder 的（这里白、不透明）。
  near(border[0]!.widthRatio, 0.921875, '边框带宽度比')
  assert.deepEqual(channels(border[0]!.colour), [255, 255, 255])
  near(border[0]!.alpha, 1, '边框不透明')
  // 主体第一带的外缘是 border_portion 0.1875：宽度比 0.8125；之后逐带变窄到中心；不透明度恒 0.7（`LegacySliderBody.cs:23` 的 `Opacity(0.7f)`）。
  near(body[0]!.widthRatio, 0.8125, '主体第一带宽度比')
  for (let i = 1; i < body.length; i++) assert.ok(body[i]!.widthRatio < body[i - 1]!.widthRatio, '主体逐带变窄')
  for (const b of body) near(b.alpha, 0.7, '主体不透明度恒 0.7')
  assert.ok(body[body.length - 1]!.widthRatio > 0, '最内带仍有宽度')
})

// 手算（accent = (100, 150, 200)，`LegacyDrawableSliderPath.ColourAt:27-44`）：
//   outer = accent.Darken(0.1) = accent / 1.1 = (90.909, 136.364, 181.818)（`:30`；framework `Darken(a)` = 各分量 × 1 / (1 + a)）；
//   inner = lighten(accent, 0.5)（`:31`、`:49-57`）：amount = 0.25，c × (1 + 0.5 × 0.25) + 1 × 0.25 = c × 1.125 + 0.25，夹到 1：
//     r = 0.392157 × 1.125 + 0.25 = 0.691176 → 176.25；g = 0.588235 × 1.125 + 0.25 = 0.911765 → 232.5；b = 0.784314 × 1.125 + 0.25 = 1.132353 → 夹到 1 → 255。
// 带的颜色取带中点的插值（position 从 0.1875 到 1，t = (中点 − 0.1875) / 0.8125，`InterpolateNonLinear`）。
test('旧版滑条体：主体各带颜色是 外缘色 → 内芯色 的线性插值（取带中点），最内一带最接近内芯色', () => {
  const bands = legacySliderBodyBands({ r: 255, g: 255, b: 255 }, { r: 100, g: 150, b: 200 })
  const body = bands.filter((b) => b.kind === 'body')
  const n = body.length
  const outer = [100 / 1.1, 150 / 1.1, 200 / 1.1]
  const inner = [176.25, 232.5, 255]
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const expected = outer.map((c, k) => c + t * (inner[k]! - c))
    const actual = channels(body[i]!.colour)
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(actual[k]! - expected[k]!) <= 0.51, `第 ${i} 带通道 ${k}：期望 ${expected[k]}，实际 ${actual[k]}`)
  }
})

test('旧版滑条体：边框色是传进来的 SliderBorder（不是 accent）', () => {
  const bands = legacySliderBodyBands({ r: 12, g: 34, b: 56 }, { r: 100, g: 150, b: 200 })
  assert.deepEqual(channels(bands.find((b) => b.kind === 'border')!.colour), [12, 34, 56])
})
