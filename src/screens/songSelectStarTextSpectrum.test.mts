import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STAR_TEXT_GRADIENT_CUTOFF,
  STAR_TEXT_SPECTRUM_POSITIONS,
  STAR_TEXT_TOKEN_COUNT,
  starTextMix,
  starTextCss,
  starColourMix,
  evaluateStarColour,
  starTextBand,
  type Rgb,
} from './songSelectStarColour.ts'

// 43n（D198）：9 星以上的星级文字随星级变色。官方 `OsuColour.ForStarDifficultyText`（`OsuColour.cs:75-80`，pinned-b11b274d）：
//   `starDifficulty < 9.0f`（原值，不取整）⇒ 走低于 9 的规则；否则 `SampleFromLinearGradient(STAR_DIFFICULTY_TEXT_SPECTRUM, (float)Math.Round(star, 2, AwayFromZero))`，
//   谱的位置列 `OsuColour.cs:50-57`：9.0 / 9.9 / 10.6 / 11.5 / 12.4（颜色本站自定，在 `app.css` 的 `--star-text-0..4`）。
// 门槛看原值：8.996 四舍五入是 9.00，但它仍属低于 9 的那一档。

test('43n 文字谱：门槛 9.0、五个位置 9.0 / 9.9 / 10.6 / 11.5 / 12.4（OsuColour.cs:31,50-57）', () => {
  assert.equal(STAR_TEXT_GRADIENT_CUTOFF, 9.0)
  assert.deepEqual([...STAR_TEXT_SPECTRUM_POSITIONS], [9.0, 9.9, 10.6, 11.5, 12.4].map(Math.fround))
  assert.equal(STAR_TEXT_TOKEN_COUNT, 5)
})

test('43n 文字谱：门槛看原值——8.996 星（四舍五入为 9.00）仍走低于 9 的规则，9.0 星进入渐变', () => {
  assert.equal(starTextMix(8.996), null)
  assert.equal(starTextMix(8.999999), null)
  assert.equal(starTextMix(8.5), null)
  assert.equal(starTextMix(0), null)
  assert.notEqual(starTextMix(9.0), null)
  assert.equal(starTextCss(8.996), null)
  // 低于 9 的字色档不变：8.996 星取的还是纯黑 / 纯白里的一档（7.85 以上是浅档）
  assert.equal(starTextBand(8.996), 'light')
})

test('43n 文字谱：沿谱取色——位置落在端点上取端点，两端点之间按比例，超过末端取末端；取色前才四舍五入到两位小数', () => {
  assert.deepEqual(starTextMix(9.0), { from: 0, to: 0, t: 0 })
  assert.deepEqual(starTextMix(9.9), { from: 1, to: 1, t: 0 })
  const mid = starTextMix(9.45)!
  assert.equal(mid.from, 0)
  assert.equal(mid.to, 1)
  assert.ok(Math.abs(mid.t - 0.45 / 0.9) < 1e-6, `t = ${mid.t}`)
  assert.deepEqual(starTextMix(12.4), { from: 4, to: 4, t: 0 })
  assert.deepEqual(starTextMix(15), { from: 4, to: 4, t: 0 })
  // 9.994 沿谱取色时先取整到 9.99，所以与 9.99 同一个混合
  assert.deepEqual(starTextMix(9.994), starTextMix(9.99))
})

test('43n 文字谱：两个不同的星级给出不同的文字色；低于 9 的星级没有渐变色', () => {
  assert.notEqual(starTextCss(9.3), starTextCss(11.2))
  assert.notEqual(starTextCss(9.0), starTextCss(9.5))
  assert.match(starTextCss(11.2)!, /^color-mix\(in srgb-linear, var\(--star-text-\d\) [\d.]+%, var\(--star-text-\d\)\)$/)
  assert.equal(starTextCss(9.0), 'var(--star-text-0)')
})

// ---- 逐个两位小数的对比度（读 app.css 的令牌，不在测试里再写一份色值）-----------------------------------------------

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

function colourToken(name: string): Rgb {
  const raw = token(name)
  const match = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(raw)
  assert.ok(match, `--${name} 读不出 hsl()：${raw}`)
  return hslToRgb(Number(match[1]), Number(match[2]), Number(match[3]))
}

const STAR_STOPS: readonly Rgb[] = Array.from({ length: 13 }, (_, i) => colourToken(`star-${i}`))
const TEXT_STOPS: readonly Rgb[] = Array.from({ length: STAR_TEXT_TOKEN_COUNT }, (_, i) => colourToken(`star-text-${i}`))

const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
function contrast(fg: Rgb, bg: Rgb): number {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

test('43n 文字谱：五个端点色互不相同（谱上有变化）', () => {
  assert.equal(new Set(TEXT_STOPS.map((c) => c.map((v) => v.toFixed(4)).join(','))).size, STAR_TEXT_TOKEN_COUNT)
})

test('43n 文字谱：9.00–15.00 星每个两位小数，文字色对星级色底（胶囊与图标的底，不透明）的对比度 ≥ 4.5:1', (t) => {
  let worst = { star: NaN, ratio: Infinity }
  for (let i = 900; i <= 1500; i++) {
    const star = i / 100
    const mix = starTextMix(star)
    assert.ok(mix, `星级 ${star}：原值 ≥ 9 应进入渐变`)
    const text = evaluateStarColour(TEXT_STOPS, mix)
    const bg = evaluateStarColour(STAR_STOPS, starColourMix(star))
    const ratio = contrast(text, bg)
    if (ratio < worst.ratio) worst = { star, ratio }
  }
  t.diagnostic(`最低 ${worst.ratio.toFixed(3)}:1 @ ${worst.star} 星`)
  assert.ok(worst.ratio >= 4.5, `星级 ${worst.star}：${worst.ratio.toFixed(3)}:1 低于 4.5:1`)
})
