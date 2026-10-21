import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { starColourMix, evaluateStarColour, starTextBand, STAR_TEXT_LIGHT_RANGES, type Rgb } from './songSelectStarColour.ts'

// 43o（CONTRAST-6034，leader 2026-10-16）：选中的难度面板上，**每一个星级**、每一种状态下，文字对它身后合成背景的对比度不低于 4.5:1（WCAG AA 正文，43e 的验收线）。
//
// 背景（`SongSelect.svelte` `.ss-row` / `.ss-row.active` / `.ss-row:hover`）：行本身没有不透明底，最终的底是
//   body（`--surface-1`）← 星级色水平渐变（`to right`，星级色 25% 不透明 → 0）← [悬停：`--surface-hover` 6% 白] ← 选中：`--accent` 16% 淡染。
// 渐变的第一个色标是 `color-mix(in srgb-linear, 星级色 25%, transparent)`，第二个是 `transparent`：浏览器按预乘 alpha 插值，终点预乘分量为 0，
// 所以任一位置的颜色都还是星级色本身、只有 alpha 按 0.25·(1 − t) 衰减——结果与插值色彩空间无关（sRGB / 线性 / Oklab 都一样），
// 这就是「按 CSS 实际写的插值空间算」的落点：CSS 里没写 `in …`，而这一对色标在预乘下不依赖空间。合成本身在 sRGB 编码值上做（合成器的做法）。
//
// 最坏点：渐变在行的最左端（t = 0）最浓，往右只会更淡，所以取 t = 0 当上界；各文字元素的左边缘都在 t ≥ 0 处，它们的实际读数只会更好。
// 期望的颜色一律从 `src/app.css` 的令牌里读（`--star-0..12`、`--gray-*`、`--accent-h`），不在测试里再写一份色值。

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')

function token(name: string): string {
  const match = new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(css)
  assert.ok(match, `app.css 里没有令牌 --${name}`)
  return match[1]!.trim()
}

/** CSS `hsl(h s% l%)` → sRGB 0..1（CSS Color 4 §7.1）。 */
function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 360) + 360) % 360
  const f = (n: number): number => {
    const k = (n + hh / 30) % 12
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
    return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}

function parseHsl(text: string): Rgb {
  const match = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(text)
  assert.ok(match, `读不出 hsl()：${text}`)
  return hslToRgb(Number(match[1]), Number(match[2]), Number(match[3]))
}

/** 解析 `var(--x)` 一层（令牌可以是别的令牌的别名）。 */
function colourToken(name: string): Rgb {
  const raw = token(name)
  const alias = /^var\(--([\w-]+)\)$/.exec(raw)
  if (alias) return colourToken(alias[1]!)
  return parseHsl(raw.replace(/var\(--accent-h\)/, token('accent-h')))
}

const STAR_STOPS: readonly Rgb[] = Array.from({ length: 13 }, (_, i) => colourToken(`star-${i}`))
const SURFACE_1 = colourToken('surface-1')
const TEXT_PRIMARY = colourToken('text-primary')
const TEXT_SECONDARY = colourToken('text-secondary')
const TEXT_MUTED = colourToken('text-muted')
const ACCENT = colourToken('accent')

// 悬停层的颜色在 CSS 里是 `var(--surface-hover)`；46a 起 app.css 定义了它（此前没有定义、CSS 走回退字面量 `rgba(255, 255, 255, 0.06)`，本测试当时断言「没有定义」来提醒：
// 一旦有了定义，悬停层要读令牌、不能再写死）。这里照做：从 app.css 读 `--surface-hover`，要求它是「白 + alpha」的写法，再取出 alpha。
const HOVER_TOKEN = /^hsl\(\s*0\s+0%\s+100%\s*\/\s*([\d.]+)\s*\)$/.exec(token('surface-hover'))
assert.ok(HOVER_TOKEN, `\`--surface-hover\` 不再是「hsl(0 0% 100% / alpha)」写法：${token('surface-hover')}。这条测试按「白色叠层」模型合成，换了写法要同步改合成函数`)
const HOVER_LAYER = { rgb: [1, 1, 1] as Rgb, alpha: Number(HOVER_TOKEN[1]) }
const GRADIENT_ALPHA = 0.25 // `color-mix(in srgb-linear, 星级色 25%, transparent)`
const ACTIVE_TINT_ALPHA = 0.16 // `color-mix(in srgb, var(--accent) 16%, transparent)`

type Layer = { rgb: Rgb; alpha: number }

/** source-over，sRGB 编码值（合成器就在这个空间里做）。 */
function over(top: Layer, base: Rgb): Rgb {
  return [0, 1, 2].map((k) => top.rgb[k]! * top.alpha + base[k]! * (1 - top.alpha)) as unknown as Rgb
}

function composite(star: number, state: 'idle' | 'active' | 'active+hover'): Rgb {
  const x = evaluateStarColour(STAR_STOPS, starColourMix(star))
  // 自下而上：body ← 渐变（t = 0，最浓）← 悬停（只在最坏假设「两层都叠」时）← 选中淡染。
  let bg = over({ rgb: x, alpha: GRADIENT_ALPHA }, SURFACE_1)
  if (state === 'active+hover') bg = over(HOVER_LAYER, bg)
  if (state !== 'idle') bg = over({ rgb: ACCENT, alpha: ACTIVE_TINT_ALPHA }, bg)
  return bg
}

const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = (c: Rgb): number => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
function contrast(fg: Rgb, bg: Rgb): number {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const AA = 4.5
/** 星级 0 到 10 按 0.1 步进（整数个 0.1：用 i / 10 避免累加误差），再补一个超过上限的 12。 */
const STARS: readonly number[] = [...Array.from({ length: 101 }, (_, i) => i / 10), 12]

function lowest(text: Rgb, state: 'idle' | 'active' | 'active+hover'): { star: number; ratio: number } {
  let worst = { star: NaN, ratio: Infinity }
  for (const star of STARS) {
    const ratio = contrast(text, composite(star, state))
    if (ratio < worst.ratio) worst = { star, ratio }
  }
  return worst
}

for (const state of ['idle', 'active', 'active+hover'] as const) {
  for (const [name, colour] of [
    ['标题（--text-primary）', TEXT_PRIMARY],
    ['谱师名 / 副行文字（--text-secondary）', TEXT_SECONDARY],
  ] as const) {
    test(`难度面板文字对比度：${state} · ${name} 在星级 0–10 每一档上都 ≥ 4.5:1（渐变最浓处，t = 0）`, (t) => {
      const worst = lowest(colour, state)
      t.diagnostic(`${state} · ${name}：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
      assert.ok(worst.ratio >= AA, `${state} · ${name}：最低点在星级 ${worst.star}，读数 ${worst.ratio.toFixed(3)}:1，低于 ${AA}:1`)
    })
  }
}

test('对照：谱师名 / 副行文字若用 --text-muted，选中态下确有星级跌破 4.5:1（这条测试能分辨对错）', (t) => {
  const worst = lowest(TEXT_MUTED, 'active')
  t.diagnostic(`active · --text-muted：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
  assert.ok(worst.ratio < AA, `--text-muted 在选中态下最低 ${worst.ratio.toFixed(3)}:1 ≥ ${AA}：夹具/合成不再能分辨 muted 与 secondary，检查合成函数`)
})

// ---- 星级胶囊与 ruleset 图标的字色（PILLTONE-6035）----------------------------------------------------------------
// 字坐在**不透明**的星级色上（`.ss-star-pill` 的 `background`、`.ss-diff-icon` 的 `background` 都是 `--ss-diff-colour`）。
// 字色由 `SongSelect.svelte` 的两条 CSS 规则给出：`.ss-row { --ss-diff-text: … }`（深档）与 `.ss-row[data-star-band='light'] { --ss-diff-text: … }`（浅档），
// 值是 `app.css` 的令牌。这里从源码里把这两条规则读出来、解出实际颜色，再对 0.00–11.00 星每个两位小数（外加「未知」按 0 星）核对：
//   1. `starTextBand` 给出的档，就是纯黑 / 纯白里对比度高的那一档；
//   2. 所取档的对比度不低于 4.5:1。
// 色板一改而分界没跟着改 ⇒ 1. 红；CSS 把字色改成半透明或别的颜色（黑 75%、`--star-1`）⇒ 解出来的颜色对比度低于高档 ⇒ 红；分界改回 6.5 ⇒ 红。

const svelte = readFileSync(new URL('./SongSelect.svelte', import.meta.url), 'utf8')

/** 把一个 CSS 颜色值（`var(--x)`、`#rgb`、`#rrggbb`、`hsl()`、`rgb(r g b / a)`）解成 sRGB 0..1 与 alpha。 */
function parseCssColour(value: string): { rgb: Rgb; alpha: number } {
  const text = value.trim()
  const alias = /^var\(--([\w-]+)(?:\s*,[^)]*)?\)$/.exec(text)
  if (alias) return parseCssColour(token(alias[1]!))
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex) {
    const digits = hex[1]!.length === 3 ? hex[1]!.replace(/./g, (c) => c + c) : hex[1]!
    return { rgb: [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16) / 255) as unknown as Rgb, alpha: 1 }
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+))?\s*\)$/.exec(text)
  if (rgb) return { rgb: [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255], alpha: rgb[4] === undefined ? 1 : Number(rgb[4]) }
  if (/^hsl\(/.test(text)) return { rgb: parseHsl(text), alpha: 1 }
  throw new Error(`读不出颜色：${text}`)
}

/** `SongSelect.svelte` 里 `<style>` 中 `\n  <selector> {` 这条规则里某个声明的值。 */
function cssRuleValue(selector: string, property: string): string {
  const at = svelte.indexOf(`\n  ${selector} {`)
  assert.ok(at >= 0, `SongSelect.svelte 里找不到规则 ${selector}`)
  const open = svelte.indexOf('{', at)
  const body = svelte.slice(open + 1, svelte.indexOf('}', open))
  const start = body.indexOf(`${property}:`)
  assert.ok(start >= 0, `规则 ${selector} 里没有 ${property}`)
  return body.slice(start + property.length + 1, body.indexOf(';', start)).trim()
}

const DARK_TEXT = parseCssColour(cssRuleValue('.ss-row', '--ss-diff-text'))
const LIGHT_TEXT = parseCssColour(cssRuleValue(".ss-row[data-star-band='light']", '--ss-diff-text'))

function bandContrast(star: number): { band: 'dark' | 'light'; ratio: number; best: number; bestBand: 'dark' | 'light' } {
  const bg = evaluateStarColour(STAR_STOPS, starColourMix(star))
  const band = starTextBand(star)
  const text = band === 'dark' ? DARK_TEXT : LIGHT_TEXT
  const shown = text.alpha === 1 ? text.rgb : over({ rgb: text.rgb, alpha: text.alpha }, bg)
  const l = luminance(bg)
  const black = (l + 0.05) / 0.05
  const white = 1.05 / (l + 0.05)
  return { band, ratio: contrast(shown, bg), best: Math.max(black, white), bestBand: white > black ? 'light' : 'dark' }
}

test('字色档：读 CSS 解出的两档是不透明的纯黑（深档）与纯白（浅档）', () => {
  assert.deepEqual({ rgb: DARK_TEXT.rgb, alpha: DARK_TEXT.alpha }, { rgb: [0, 0, 0], alpha: 1 }, '深档字色应是不透明纯黑')
  assert.deepEqual({ rgb: LIGHT_TEXT.rgb, alpha: LIGHT_TEXT.alpha }, { rgb: [1, 1, 1], alpha: 1 }, '浅档字色应是不透明纯白')
})

test('字色档：0.00–11.00 星每个两位小数（及「未知」= 0 星）取的都是对比度高的那一档，且 ≥ 4.5:1', (t) => {
  const stars: number[] = [...Array.from({ length: 1101 }, (_, i) => i / 100), 0 /* 未知 */]
  let lowestRatio = Infinity
  let lowestStar = NaN
  for (const star of stars) {
    const r = bandContrast(star)
    if (r.ratio < lowestRatio) {
      lowestRatio = r.ratio
      lowestStar = star
    }
    assert.equal(r.band, r.bestBand, `星级 ${star.toFixed(2)}：starTextBand 给了 ${r.band}，对比度高的是 ${r.bestBand}`)
    assert.ok(r.ratio >= r.best - 1e-9, `星级 ${star.toFixed(2)}：CSS 里 ${r.band} 档解出的字色对比度 ${r.ratio.toFixed(3)} 低于纯黑 / 纯白里高的那一档 ${r.best.toFixed(3)}`)
    assert.ok(r.ratio >= AA, `星级 ${star.toFixed(2)}：${r.ratio.toFixed(3)}:1 低于 ${AA}:1`)
  }
  t.diagnostic(`全范围最低 ${lowestRatio.toFixed(4)}:1 @ ${lowestStar.toFixed(2)} 星（下界 √21 = ${Math.sqrt(21).toFixed(4)}）`)
  assert.ok(lowestRatio >= Math.sqrt(21) - 1e-9, '纯黑 / 纯白取高档的对比度下界应为 √21')
})

test('字色档：分界表里的切换点落在两位小数网格上，且恰好是黑白对比度高低翻转的位置', () => {
  const flips: number[] = []
  let prev: 'dark' | 'light' | null = null
  for (let i = 0; i <= 1100; i++) {
    const star = i / 100
    const bg = evaluateStarColour(STAR_STOPS, starColourMix(star))
    const l = luminance(bg)
    const bestBand = 1.05 / (l + 0.05) > (l + 0.05) / 0.05 ? 'light' : 'dark'
    if (bestBand !== prev) flips.push(star)
    prev = bestBand
  }
  const declared = [0, ...STAR_TEXT_LIGHT_RANGES.flatMap(([from, to]) => (Number.isFinite(to) ? [from, to] : [from]))]
  assert.deepEqual(declared, flips, '分界表（STAR_TEXT_LIGHT_RANGES）应与由 app.css 色板重算出来的切换点一致')
})
