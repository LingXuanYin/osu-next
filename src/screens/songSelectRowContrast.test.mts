import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { starColourMix, evaluateStarColour, starTextBand, STAR_TEXT_LIGHT_RANGES, type Rgb } from './songSelectStarColour.ts'

// 43o（CONTRAST-6034，leader 2026-10-16）：选中的难度面板上，**每一个星级**、每一种状态下，文字对它身后合成背景的对比度不低于 4.5:1（WCAG AA 正文，43e 的验收线）。
//
// 背景（`SongSelect.svelte` `.ss-row` / `.ss-row.active`；悬停层在 `PanelLayers.svelte`）：行自己有不透明底（43q：最底层是 `--ss-row-base` = `--surface-1`），
//   行的底 = body（`--surface-1`）← 星级色水平渐变（`to right`，星级色 25% 不透明 → 0）← 选中：`--accent` 16% 淡染（`.ss-row.active` 的背景简写里排在最上）；
//   再往上，悬停时是面板的悬停层 `.pl-hover`（43n，官方 `Panel.cs:338-348`）：铺满面板的一个子元素，`mix-blend-mode: plus-lighter`（加色）、
//   `background: hsl(210 95% 62% / 0.1)`、`:hover` 时 `opacity: 1`。行因内联 `transform` 自成层叠上下文，混合的对象就是行自己的底，而行的底是不透明的，所以
//   加色的结果是「行的底 + 悬停色 × alpha」逐通道相加、夹到 1（plus-lighter 在合成器的 sRGB 编码值上做，预乘形式：`Co = min(1, αs·Cs + αb·Cb)`，`αb = 1`）。
// 悬停层的混合模式、颜色、alpha、悬停时的不透明度**都从 `PanelLayers.svelte` 的 `<style>` 读出来**，不在这里再写一份字面值：产品改了悬停色，这里读到新值；
// 混合模式不再是 plus-lighter，就在模块加载时红，提醒来改合成函数。
// 这里**没有**建模、也没有声称检查的层：选中层 `.pl-selection`（右侧 80% 的星级色加色渐变）、键盘光标层 `.ss-row::after`、激活闪光 `.pl-flash`、三角纹层 `.ss-row-tri`。
// 后三层的归属（73）：
//   · 选中层、键盘光标层、悬停层叠在一起时的文字对比度，由 `tests/73-songselect-layers-contrast.spec.ts` 用真实像素量（A/B 截图法，`tests/helpers/glyphContrast.ts`）：
//     状态 { 选中 + 键盘光标、选中 + 键盘光标 + 悬停、选中 + 悬停 } × 星级 { 0.1、2.0、3.3、4.2、4.9、6.7、8.0 } × 难度名 / 谱师名伸到省略号处 × 脉动盒钉在 PULSE_PEAK 0.8，断言 ≥ 4.5:1。
//     这几层都画在文字之上（官方 `Panel.cs:136-165`），文字和底一起被加亮，而本文件的合成只把加色加在行底上、文字不动，所以本文件的读数对叠层状态偏乐观（只在悬停层这一层上与真实像素同口径），不能当作叠层的验收。
//     ⚠️ 73 的 spec 在干净树上有读数 < 4.5:1（脉动盒 0.8 的 42 格里 25 格，最低 2.94:1，读数表见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss4.md`），按票面没有并入集成分支，
//     等产品票把读数修到 ≥ 4.5 后并入。在它并入之前，上面这一条验收在集成分支里**还不存在**。
//   · 选中 + 键盘光标 + 选中层 + 脉动（短名字、指针移开）另有 `tests/43n-songselect-panel-motion.spec.ts` 的真实像素用例。
//   · 激活闪光 `.pl-flash`（一次性瞬态，1000 ms 内从 0.4 降到 0）与三角纹层 `.ss-row-tri`（随机排布的装饰）两条测试路径都不量。
//
// 渐变的第一个色标是 `color-mix(in srgb-linear, 星级色 25%, transparent)`，第二个是 `transparent`：浏览器按预乘 alpha 插值，终点预乘分量为 0，
// 所以任一位置的颜色都还是星级色本身、只有 alpha 按 0.25·(1 − t) 衰减——结果与插值色彩空间无关（sRGB / 线性 / Oklab 都一样），
// 这就是「按 CSS 实际写的插值空间算」的落点：CSS 里没写 `in …`，而这一对色标在预乘下不依赖空间。合成本身在 sRGB 编码值上做（合成器的做法）。
//
// 最坏点：渐变在行的最左端（t = 0）最浓，往右只会更淡，所以取 t = 0 当上界；各文字元素的左边缘都在 t ≥ 0 处，它们的实际读数只会更好。
// 悬停层是均匀铺满的，没有位置上的衰减，所以对每个位置都一样。
// 期望的颜色一律从 `src/app.css` 的令牌里读（`--star-0..12`、`--gray-*`、`--accent-h`），悬停层从 `PanelLayers.svelte` 读，不在测试里再写一份色值。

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

/** CSS `hsl(h s% l%)` 与 `hsl(h s% l% / alpha)`（alpha 可以是数或百分数），拆成 sRGB 0..1 与 alpha。 */
function parseHslAlpha(text: string): { rgb: Rgb; alpha: number } {
  const match = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*(?:\/\s*([\d.]+)(%?)\s*)?\)$/.exec(text)
  assert.ok(match, `读不出 hsl()：${text}`)
  const alpha = match[4] === undefined ? 1 : Number(match[4]) / (match[5] === '%' ? 100 : 1)
  return { rgb: hslToRgb(Number(match[1]), Number(match[2]), Number(match[3])), alpha }
}

/** 不带 alpha 的 `hsl()`：令牌里的颜色都是不透明的，带了 alpha 就是写法变了，直接红。 */
function parseHsl(text: string): Rgb {
  const { rgb, alpha } = parseHslAlpha(text)
  assert.equal(alpha, 1, `期望不透明的 hsl()，读到 alpha ${alpha}：${text}`)
  return rgb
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

// ---- 悬停层：从 `PanelLayers.svelte` 的 `<style>` 读（43n）----------------------------------------------------------------
// 43n 之前行的悬停是 `.ss-row:hover { background: var(--surface-hover) }` 一类的换底色；现在没有这条规则，悬停由面板里的子元素 `.pl-hover` 画（见文件头）。
// 模型必须跟着产品源码走：混合模式、颜色、alpha、悬停时的不透明度各读一次，读不到或不是预期的写法就红（不悄悄退回一份写死的值）。

const panelLayers = readFileSync(new URL('./PanelLayers.svelte', import.meta.url), 'utf8')

/** 一个 `.svelte` 文件 `<style>` 里的全部规则（去掉块注释；这个文件的样式没有 `@media` / 嵌套，按最内层大括号切就够）。 */
function styleRules(source: string): { selectors: string[]; body: string }[] {
  const styleAt = source.lastIndexOf('<style')
  assert.ok(styleAt >= 0, '源文件里没有 <style>')
  const css = source.slice(source.indexOf('>', styleAt) + 1).replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.split(',').map((s) => s.replace(/\s+/g, ' ').trim()), body: m[2]! }))
}

/** 选择器列表里含 `selector`、且声明了 `property` 的规则里该声明的值。恰好要有一条：多于或少于一条，都说明样式的写法变了，要回来改模型。 */
function ruleDeclaration(source: string, selector: string, property: string): string {
  const declaration = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`)
  const values = styleRules(source).flatMap((rule) => {
    if (!rule.selectors.includes(selector)) return []
    const match = declaration.exec(rule.body)
    return match ? [match[1]!.trim()] : []
  })
  assert.equal(values.length, 1, `PanelLayers.svelte 里选择器 ${selector} 的 ${property} 声明应恰好一条，读到 ${values.length} 条：${JSON.stringify(values)}`)
  return values[0]!
}

const HOVER_BLEND = ruleDeclaration(panelLayers, '.pl-hover', 'mix-blend-mode')
assert.equal(HOVER_BLEND, 'plus-lighter', `悬停层的混合模式不再是 plus-lighter（读到 ${HOVER_BLEND}）：这条测试按「逐通道相加再夹到 1」合成，换了混合模式要同步改下面的 plusLighter()`)
const HOVER_COLOUR = parseHslAlpha(ruleDeclaration(panelLayers, '.pl-hover', 'background'))
const HOVER_OPACITY = Number(ruleDeclaration(panelLayers, ':global(.ss-row:hover) > .pl-hover', 'opacity'))
assert.ok(Number.isFinite(HOVER_OPACITY) && HOVER_OPACITY > 0 && HOVER_OPACITY <= 1, `难度面板悬停时的悬停层不透明度应在 (0, 1]：${HOVER_OPACITY}`)
/** 悬停稳态（淡入完成之后；淡入淡出的中间帧只会更淡）的有效颜色与 alpha。 */
const HOVER_LAYER = { rgb: HOVER_COLOUR.rgb, alpha: HOVER_COLOUR.alpha * HOVER_OPACITY }

const GRADIENT_ALPHA = 0.25 // `color-mix(in srgb-linear, 星级色 25%, transparent)`
const ACTIVE_TINT_ALPHA = 0.16 // `color-mix(in srgb, var(--accent) 16%, transparent)`

type Layer = { rgb: Rgb; alpha: number }

/** source-over，sRGB 编码值（合成器就在这个空间里做）。 */
function over(top: Layer, base: Rgb): Rgb {
  return [0, 1, 2].map((k) => top.rgb[k]! * top.alpha + base[k]! * (1 - top.alpha)) as unknown as Rgb
}

/** `mix-blend-mode: plus-lighter` 盖在**不透明**的底上：预乘形式 `Co = min(1, αs·Cs + αb·Cb)`，`αb = 1`，在 sRGB 编码值上逐通道做，夹到 1。 */
function plusLighter(top: Layer, base: Rgb): Rgb {
  return [0, 1, 2].map((k) => Math.min(1, top.rgb[k]! * top.alpha + base[k]!)) as unknown as Rgb
}

type State = 'idle' | 'hover' | 'active' | 'active+hover'
const STATES: readonly State[] = ['idle', 'hover', 'active', 'active+hover']

function composite(star: number, state: State): Rgb {
  const x = evaluateStarColour(STAR_STOPS, starColourMix(star))
  // 行的底（自下而上）：body ← 渐变（t = 0，最浓）← 选中淡染（`.ss-row.active` 的背景简写里它排在最上）；悬停层是行的子元素，加色盖在这整个底之上。
  let bg = over({ rgb: x, alpha: GRADIENT_ALPHA }, SURFACE_1)
  if (state === 'active' || state === 'active+hover') bg = over({ rgb: ACCENT, alpha: ACTIVE_TINT_ALPHA }, bg)
  if (state === 'hover' || state === 'active+hover') bg = plusLighter(HOVER_LAYER, bg)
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

function lowest(text: Rgb, state: State): { star: number; ratio: number } {
  let worst = { star: NaN, ratio: Infinity }
  for (const star of STARS) {
    const ratio = contrast(text, composite(star, state))
    if (ratio < worst.ratio) worst = { star, ratio }
  }
  return worst
}

for (const state of STATES) {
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
  if (/^hsl\(/.test(text)) return parseHslAlpha(text)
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
