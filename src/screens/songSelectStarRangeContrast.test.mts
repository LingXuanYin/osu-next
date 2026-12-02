import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { starColourMix, evaluateStarColour, mixSrgbLinear, type Rgb } from './songSelectStarColour.ts'
import { starRangeNubTextBand } from './songSelectStarRange.ts'

// 34d 第二阶段：星级滑块端点上的字（`4.0`、`∞`）对它的底色，在滑块能取到的每一个值上不低于 4.5:1。
//
// 底色的规则照官方 `DifficultyBoundSliderBar.UpdateDisplay`（`FilterControl.DifficultyRangeSlider.cs:165-183`），这里**自己再写一遍**，不 import 产品里的取色：
// 星级色谱上的颜色；7.5 ≤ 值 < 8.0 时按 (值 - 7.5) / 0.5 在线性 RGB 里向灰过渡（framework `Interpolation.cs:269-278`，CSS 里是 `color-mix(in srgb-linear, …)`）；值 ≥ 8.0 整个是灰。
// 灰取 `--gray-500`。颜色一律从 `src/app.css` 的令牌里读，不在测试里再写一份色值。被测的只是「哪一档用黑字、哪一档用白字」。

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')

function token(name: string): string {
  const match = new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(css)
  assert.ok(match, `app.css 里没有令牌 --${name}`)
  return match[1]!.trim()
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 360) + 360) % 360
  const f = (n: number): number => {
    const k = (n + hh / 30) % 12
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
    return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}

function parseColour(text: string): Rgb {
  const alias = /^var\(--([\w-]+)\)$/.exec(text)
  if (alias) return parseColour(token(alias[1]!))
  const hsl = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(text)
  if (hsl) return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]))
  const hex6 = /^#([0-9a-f]{6})$/i.exec(text)
  if (hex6) return [0, 2, 4].map((i) => parseInt(hex6[1]!.slice(i, i + 2), 16) / 255) as unknown as Rgb
  const hex = /^#([0-9a-f]{3})$/i.exec(text)
  assert.ok(hex, `读不出颜色：${text}`)
  return [...hex[1]!].map((digit) => parseInt(digit + digit, 16) / 255) as unknown as Rgb
}

const colourToken = (name: string): Rgb => parseColour(token(name))

const STAR_STOPS: readonly Rgb[] = Array.from({ length: 13 }, (_, i) => colourToken(`star-${i}`))
const GRAY = colourToken('gray-500')
const TEXT: Readonly<Record<'dark' | 'light', Rgb>> = { dark: colourToken('star-text-dark'), light: colourToken('star-text-light') }

const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
function contrast(fg: Rgb, bg: Rgb): number {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 官方规则，独立再写一遍（见文件头）。 */
function nubFill(value: number): Rgb {
  if (value >= 8) return GRAY
  const star = evaluateStarColour(STAR_STOPS, starColourMix(value))
  if (value >= 7.5) return mixSrgbLinear(star, GRAY, (value - 7.5) / 0.5)
  return star
}

/** 滑块能取到的全部值：下界 0 到 10、上界 0 到 10.1，步进 0.1（整数个 0.1：用 i / 10 避免累加误差）。 */
const VALUES: readonly number[] = Array.from({ length: 102 }, (_, i) => i / 10)

test('端点上的字对底色：滑块能取到的每一个值（0 到 10.1，步进 0.1）都 ≥ 4.5:1', (t) => {
  let worst = { value: NaN, ratio: Infinity }
  for (const value of VALUES) {
    const ratio = contrast(TEXT[starRangeNubTextBand(value)], nubFill(value))
    if (ratio < worst.ratio) worst = { value, ratio }
  }
  t.diagnostic(`最低 ${worst.ratio.toFixed(3)}:1，在值 ${worst.value}`)
  assert.ok(worst.ratio >= 4.5, `最低点在值 ${worst.value}，读数 ${worst.ratio.toFixed(3)}:1，低于 4.5:1`)
})

test('对照：不分深浅、一律用黑字，确有值跌破 4.5:1（这条测试能分辨对错）', () => {
  const worst = Math.min(...VALUES.map((value) => contrast(TEXT.dark, nubFill(value))))
  assert.ok(worst < 4.5, `一律黑字的最低读数 ${worst.toFixed(3)}:1 ≥ 4.5：夹具不再能分辨深浅，检查 nubFill`)
})

test('「∞」所在的值（10.1）是灰底白字（官方：无限时端点文字是白的，ForegroundTextColourFor 取反差色）', () => {
  assert.equal(starRangeNubTextBand(10.1), 'light')
  assert.ok(contrast(TEXT.light, nubFill(10.1)) >= 4.5)
})
