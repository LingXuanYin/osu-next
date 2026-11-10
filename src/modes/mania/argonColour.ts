// mania Argon 内置外观用到的颜色运算（0xRRGGBB，不 import Pixi）。
//
// 官方依据（osu-framework pinned-framework-2026.629.0，参照树只读）：
//   - `Lighten(a)` = RGB × (1 + a)、每通道截到 1；`Darken(a)` = RGB × 1 / (1 + a)；alpha 不动：
//     `osu.Framework/Extensions/Color4Extensions/Color4Extensions.cs:106-128`。
//   - 颜色插值在线性光里做：`osu.Framework/Utils/Interpolation.cs:258-278` 先 `ToLinear()`、线性插值、再 `ToSRGB()`；
//     分段式伽马（`Color4Extensions.cs:20-60`，GAMMA = 2.4）。键区的闪色、灰线变白、下图标变色、光晕颜色都走它。
//   - 一个 drawable 的 `Colour` 与父层、纹理相乘是逐通道相乘（Pixi 的 `tint` 同式），时值染色的「槽位色 × 节拍色」用它。

const GAMMA = 2.4

function channels(rgb: number): [number, number, number] {
  return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]
}

function pack(r: number, g: number, b: number): number {
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
}

function toLinear(c01: number): number {
  if (c01 === 1) return 1
  return c01 <= 0.04045 ? c01 / 12.92 : ((c01 + 0.055) / 1.055) ** GAMMA
}

function toSrgb(c01: number): number {
  if (c01 === 1) return 1
  return c01 < 0.0031308 ? 12.92 * c01 : 1.055 * c01 ** (1 / GAMMA) - 0.055
}

/** `Lighten(amount)`：各通道乘 `1 + amount`，截到 255。 */
export function argonLighten(rgb: number, amount: number): number {
  const [r, g, b] = channels(rgb)
  const k = 1 + amount
  return pack(Math.min(255, r * k), Math.min(255, g * k), Math.min(255, b * k))
}

/** `Darken(amount)`：各通道乘 `1 / (1 + amount)`。 */
export function argonDarken(rgb: number, amount: number): number {
  const [r, g, b] = channels(rgb)
  const k = 1 / (1 + amount)
  return pack(r * k, g * k, b * k)
}

/** 线性光里从 `a` 到 `b` 插值（`t` 在 [0, 1]，调用方已夹取）。 */
export function argonMixLinear(a: number, b: number, t: number): number {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  const mix = (x: number, y: number): number => {
    const lx = toLinear(x / 255)
    const ly = toLinear(y / 255)
    return toSrgb(lx + t * (ly - lx)) * 255
  }
  return pack(mix(ar, br), mix(ag, bg), mix(ab, bb))
}

/** 两个颜色逐通道相乘（Pixi `tint` 的乘法）。 */
export function argonMultiplyTint(a: number, b: number): number {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  return pack((ar * br) / 255, (ag * bg) / 255, (ab * bb) / 255)
}
