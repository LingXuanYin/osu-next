import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argonDarken, argonLighten, argonMixLinear, argonMultiplyTint } from './argonColour.ts'

// 颜色一律是 0xRRGGBB。期望值是按官方公式手算的字面量（算式在注释里）。
// 官方：`Lighten(a)` = RGB × (1 + a)、截到 1；`Darken(a)` = RGB × 1 / (1 + a)（`Color4Extensions.cs:106-128`）；
// 插值在线性光里做（`Interpolation.cs:258-278`：ToLinear → 线性插值 → ToSRGB，伽马 2.4 的分段式，`Color4Extensions.cs:20-60`）。

test('Lighten：RGB 各通道乘 1 + amount 再截到 255（Lighten(0.1) 128 → 140.8 → 141；240 → 264 → 255）', () => {
  assert.equal(argonLighten(0x808080, 0.1), 0x8d8d8d)
  assert.equal(argonLighten(0xf0f0f0, 0.1), 0xffffff)
  // Lighten(0.8)：32 × 1.8 = 57.6 → 58 (0x3a)，64 × 1.8 = 115.2 → 115 (0x73)，96 × 1.8 = 172.8 → 173 (0xad)
  assert.equal(argonLighten(0x204060, 0.8), 0x3a73ad)
})

test('Darken：RGB 各通道乘 1 / (1 + amount)（Darken(0.6) 128 → 80；Darken(3) 128 → 32；Darken(0.2) 240 → 200）', () => {
  assert.equal(argonDarken(0x808080, 0.6), 0x505050)
  assert.equal(argonDarken(0x808080, 3), 0x202020)
  assert.equal(argonDarken(0xf0f0f0, 0.2), 0xc8c8c8)
})

test('线性光插值：t = 0 与 t = 1 取端点；黑到白的中点 = ToSRGB(0.5) = 1.055 × 0.5^(1/2.4) − 0.055 = 0.7354 → 188', () => {
  assert.equal(argonMixLinear(0xc4c4c4, 0xffffff, 0), 0xc4c4c4)
  assert.equal(argonMixLinear(0xc4c4c4, 0xffffff, 1), 0xffffff)
  assert.equal(argonMixLinear(0x000000, 0xffffff, 0.5), 0xbcbcbc)
})

test('线性光插值不是 sRGB 直接混：accent 与白之间 20% 处（`ArgonKeyArea.cs:270`）。红 255 → 白：R 一直是 255；G、B：ToLinear(0) = 0 → 0.2 → ToSRGB(0.2) = 1.055 × 0.2^(1/2.4) − 0.055 = 0.4845 → 124', () => {
  assert.equal(argonMixLinear(0xff0000, 0xffffff, 0.2), 0xff7c7c)
})

test('Pixi 的 tint 相乘：逐通道 round(a × b / 255)；与白相乘不变；乘黑为黑', () => {
  assert.equal(argonMultiplyTint(0x808080, 0xffffff), 0x808080)
  assert.equal(argonMultiplyTint(0xff8040, 0x808080), 0x804020)
  assert.equal(argonMultiplyTint(0xffffff, 0x000000), 0x000000)
})
