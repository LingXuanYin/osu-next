// 39g / 173 单测：旧版滑条体的路径纹理取色（`osuLegacySliderBody.ts`）。期望值从官方 `LegacySliderBody.cs`（`pinned-b11b274d`）的 `ColourAt` 手算成字面量，不重写它的式子。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { legacySliderPathColourAt } from './osuLegacySliderBody.ts'

function rgba(actual: readonly number[], expected255: readonly number[], label: string, tolerance = 1e-3): void {
  for (let k = 0; k < 4; k++) {
    const want = k === 3 ? expected255[k]! : expected255[k]! / 255
    assert.ok(Math.abs(actual[k]! - want) <= tolerance, `${label} 通道 ${k}：期望 ${want}，实际 ${actual[k]}`)
  }
}

// 官方分段（`LegacySliderBody.cs:27-44`，position 0 在路径最外缘、1 在中心线）：
//   shadow_portion = 1 − LEGACY_CIRCLE_RADIUS / OBJECT_RADIUS = 1 − 59 / 64 = 0.078125（`:34`，LEGACY_CIRCLE_RADIUS = 64 − 5，`OsuLegacySkinTransformer.cs:28`）；border_portion = 0.1875（`:35`）；
//   [0, 0.078125]：(0,0,0,0) → (0,0,0,0.25)；(0.078125, 0.1875]：边框色；(0.1875, 1]：外缘色 → 内芯色（sRGB 直接插值），不透明度 0.7。
// 手算（accent = (100, 150, 200)）：
//   outer = accent.Darken(0.1) = accent / 1.1 = (90.909, 136.364, 181.818)（`:30`）；
//   inner = lighten(accent, 0.5)（`:31`、`:49-57`）：c × 1.125 + 0.25，夹到 1 → (176.25, 232.5, 255)。
const colourAt = legacySliderPathColourAt({ r: 255, g: 255, b: 255 }, { r: 100, g: 150, b: 200 })

test('旧版滑条体：最外缘是透明的阴影起点，到 shadow_portion 变成 (0, 0, 0, 0.25)', () => {
  rgba(colourAt(0), [0, 0, 0, 0], 'position 0')
  rgba(colourAt(0.078125 / 2), [0, 0, 0, 0.125], '阴影中点')
  rgba(colourAt(0.078125), [0, 0, 0, 0.25], 'shadow_portion')
})

test('旧版滑条体：(shadow_portion, border_portion] 是 SliderBorder 色、不透明', () => {
  rgba(colourAt(0.1), [255, 255, 255, 1], '边框带')
  rgba(colourAt(0.1875), [255, 255, 255, 1], 'border_portion 本身仍是边框')
  const tinted = legacySliderPathColourAt({ r: 12, g: 34, b: 56 }, { r: 100, g: 150, b: 200 })
  rgba(tinted(0.15), [12, 34, 56, 1], '边框色取传进来的 SliderBorder（不是 accent）')
})

test('旧版滑条体：主体从外缘色线性插值到内芯色，不透明度恒 0.7', () => {
  rgba(colourAt(0.1875 + 1e-9), [90.909, 136.364, 181.818, 0.7], '主体外缘')
  rgba(colourAt(1), [176.25, 232.5, 255, 0.7], '中心线')
  // 中点 position = 0.1875 + 0.8125 / 2 = 0.59375 → t = 0.5。
  rgba(colourAt(0.59375), [133.580, 184.432, 218.409, 0.7], '主体中点')
})
