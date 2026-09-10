// 连击色感知亮度归一化——官方 `osu.Game/Graphics/HSPAColour.cs` +
// `osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:579` 的纯数值移植。CLAUDE.md 版权判据：
// 公式/常量本身可抄，这里搬的是公式，不是任何贴图/资源名。
//
// 官方语义（`DrawableHitObject`）：
//   `colour = Interpolation.ValueAt(|amount|, original, HSPAColour(original){P=0.6}.ToColor4(), 0, 1)`
// 即把颜色朝"同色相同饱和度、感知亮度锚定 0.6"的版本线性插值，`amount` 对齐
// `OsuConfigManager` 的 `ComboColourNormalisationAmount`（默认 0.2，见 `OsuConfigManager.cs:218`）。
//
// ⚠️ **`P` 的求值公式里有一处官方源码本身的写法，逐字复现、不"修正"**：标准 HSP 感知亮度公式是
// `sqrt(0.299·R² + 0.587·G² + 0.114·B²)`，但官方 `HSPAColour(Color4)` 构造函数实际写的是
// `sqrt(R²·p_r + G²·p_g + B + B·p_b)`——最后一项是 `B + B·p_b`，不是 `B·B·p_b`（少了一次自乘）。
// 目标是数值匹配官方实际运行的代码，不是匹配教科书公式；CLAUDE.md 同类先例见 `DifficultyRange`
// 参数顺序那条——"看起来是反的/错的，实际就是要逐字照抄"。

import type { RgbColour } from '../types.ts'

const P_R = 0.299
const P_G = 0.587
const P_B = 0.114

/** 官方固定目标：`HSPAColour(colour) { P = 0.6f }`。 */
const TARGET_PERCEIVED_BRIGHTNESS = 0.6

interface Hspa {
  h: number
  s: number
  p: number
}

/** 对齐官方 `HSPAColour(Color4 colour)` 构造函数。输入 R/G/B 是 0..1 浮点（osuTK `Color4` 的表示）。 */
function toHspa(r: number, g: number, b: number): Hspa {
  // 见头注释：`b + b * P_B` 是官方源码本身的写法，不是 `b * b * P_B`。
  const p = Math.sqrt(r * r * P_R + g * g * P_G + b + b * P_B)
  if (r === g && r === b) return { h: 0, s: 0, p }

  let h = 0
  let s = 0
  if (r >= g && r >= b) {
    if (b >= g) {
      h = 6 / 6 - (1 / 6) * ((b - g) / (r - g))
      s = 1 - g / r
    } else {
      h = 0 / 6 + (1 / 6) * ((g - b) / (r - b))
      s = 1 - b / r
    }
  } else if (g >= r && g >= b) {
    if (r >= b) {
      h = 2 / 6 - (1 / 6) * ((r - b) / (g - b))
      s = 1 - b / g
    } else {
      h = 2 / 6 + (1 / 6) * ((b - r) / (g - r))
      s = 1 - r / g
    }
  } else {
    if (g >= r) {
      h = 4 / 6 - (1 / 6) * ((g - r) / (b - r))
      s = 1 - r / b
    } else {
      h = 4 / 6 + (1 / 6) * ((r - g) / (b - g))
      s = 1 - g / b
    }
  }
  return { h, s, p }
}

/** 对齐官方 `HSPAColour.ToColor4()`——H/S 保持不变，用新的 P 重建 R/G/B（0..1 浮点）。 */
function fromHspa(hspa: Hspa): { r: number; g: number; b: number } {
  const { s, p } = hspa
  const minOverMax = 1 - s
  let h = hspa.h
  let r = 0
  let g = 0
  let b = 0

  if (minOverMax > 0) {
    if (h < 1 / 6) {
      h = 6 * (h - 0 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      b = p / Math.sqrt(P_R / minOverMax / minOverMax + P_G * part * part + P_B)
      r = b / minOverMax
      g = b + h * (r - b)
    } else if (h < 2 / 6) {
      h = 6 * (-h + 2 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      b = p / Math.sqrt(P_G / minOverMax / minOverMax + P_R * part * part + P_B)
      g = b / minOverMax
      r = b + h * (g - b)
    } else if (h < 3 / 6) {
      h = 6 * (h - 2 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      r = p / Math.sqrt(P_G / minOverMax / minOverMax + P_B * part * part + P_R)
      g = r / minOverMax
      b = r + h * (g - r)
    } else if (h < 4 / 6) {
      h = 6 * (-h + 4 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      r = p / Math.sqrt(P_B / minOverMax / minOverMax + P_G * part * part + P_R)
      b = r / minOverMax
      g = r + h * (b - r)
    } else if (h < 5 / 6) {
      h = 6 * (h - 4 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      g = p / Math.sqrt(P_B / minOverMax / minOverMax + P_R * part * part + P_G)
      b = g / minOverMax
      r = g + h * (b - g)
    } else {
      h = 6 * (-h + 6 / 6)
      const part = 1 + h * (1 / minOverMax - 1)
      g = p / Math.sqrt(P_R / minOverMax / minOverMax + P_B * part * part + P_G)
      r = g / minOverMax
      b = g + h * (r - g)
    }
  } else {
    if (h < 1 / 6) {
      h = 6 * (h - 0 / 6)
      r = Math.sqrt((p * p) / (P_R + P_G * h * h))
      g = r * h
      b = 0
    } else if (h < 2 / 6) {
      h = 6 * (-h + 2 / 6)
      g = Math.sqrt((p * p) / (P_G + P_R * h * h))
      r = g * h
      b = 0
    } else if (h < 3 / 6) {
      h = 6 * (h - 2 / 6)
      g = Math.sqrt((p * p) / (P_G + P_B * h * h))
      b = g * h
      r = 0
    } else if (h < 4 / 6) {
      h = 6 * (-h + 4 / 6)
      b = Math.sqrt((p * p) / (P_B + P_G * h * h))
      g = b * h
      r = 0
    } else if (h < 5 / 6) {
      h = 6 * (h - 4 / 6)
      b = Math.sqrt((p * p) / (P_B + P_R * h * h))
      r = b * h
      g = 0
    } else {
      h = 6 * (-h + 6 / 6)
      r = Math.sqrt((p * p) / (P_R + P_B * h * h))
      b = r * h
      g = 0
    }
  }
  return { r, g, b }
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x))
}

/**
 * 连击色感知亮度归一化。`amount` 对齐官方 `ComboColourNormalisationAmount`（0..1，默认 0.2，
 * 见 `ComposedSkin` 里的 `DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT`）。输入/输出都是 0..255 的
 * 整数 RGB；内部按官方一致换算成 0..1 浮点参与运算，`S===0`（灰阶色，H 无意义）时插值结果与原色
 * 相同——`toHspa` 对灰阶提前返回 `S=0`，`fromHspa` 在 `minOverMax=1>0` 分支里对灰阶不会产生偏色。
 */
export function normaliseComboColour(colour: RgbColour, amount: number): RgbColour {
  const r = colour.r / 255
  const g = colour.g / 255
  const b = colour.b / 255

  const hspa = toHspa(r, g, b)
  const target = fromHspa({ ...hspa, p: TARGET_PERCEIVED_BRIGHTNESS })

  const t = Math.abs(amount)
  const outR = r + (target.r - r) * t
  const outG = g + (target.g - g) * t
  const outB = b + (target.b - b) * t

  return {
    r: Math.round(clamp01(outR) * 255),
    g: Math.round(clamp01(outG) * 255),
    b: Math.round(clamp01(outB) * 255),
  }
}
