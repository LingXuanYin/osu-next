import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { starColourMix, evaluateStarColour, starTextBand, STAR_TEXT_LIGHT_RANGES, type Rgb } from './songSelectStarColour.ts'
import { PANEL_LAYER_TIMING, PULSE_PEAK } from './songSelectPanelLayers.ts'

// 难度面板文字对它身后合成背景的对比度不低于 4.5:1（WCAG AA 正文，43e 的验收线），**每一个星级**、每一种状态下。分三段：
//
// 一、未选中的难度面板（43o，CONTRAST-6034，leader 2026-10-16）：静止、悬停。
//   行的底（`SongSelect.svelte` `.ss-row`）：行自己有不透明底（43q：最底层是 `--ss-row-base` = `--surface-1`）← 星级色水平渐变（`to right`，星级色 25% 不透明 → 0）；
//   悬停时再盖面板的悬停层 `.pl-hover`（43n，官方 `Panel.cs:338-348`）：铺满面板的一个子元素，`mix-blend-mode: plus-lighter`（加色）、`:hover` 时 `opacity: 1`。
//   行因内联 `transform` 自成层叠上下文，混合的对象就是行自己的底，而行的底是不透明的，所以加色的结果是「行的底 + 悬停色 × alpha」逐通道相加、夹到 1
//   （plus-lighter 在合成器的 sRGB 编码值上做，预乘形式：`Co = min(1, αs·Cs + αb·Cb)`，`αb = 1`）。这一段只把加色加在行底上、文字不动（浅字被提亮只会更好，偏保守）。
//   最坏点：渐变在行的最左端（t = 0）最浓，往右只会更淡，所以取 t = 0 当上界；悬停层均匀铺满，对每个位置都一样。三角纹不进这一段（它的交叉相位单独在文件末「104」一节里建模）。
//
// 二、选中的难度面板（102）：选中层 + 键盘光标层 + 悬停层 + 三角纹交叉，文字和底被同一份加色一起提亮，横向逐位置算（见下面「102」一节的说明）。
//   它是 `tests/73-songselect-layers-contrast.spec.ts`（真实像素网格：状态 3 × 星级 7 × 难度名 / 谱师名伸到省略号处 × 脉动盒 PULSE_PEAK）的不开浏览器的快速护栏。
//   另有 `tests/43n-songselect-panel-motion.spec.ts` 的真实像素用例（短名字、指针移开、脉动不钉）。激活闪光 `.pl-flash`（一次性瞬态，1000 ms 内从 0.4 降到 0）两条路径都不量。
//
// 三、星级胶囊与 ruleset 图标的字色（PILLTONE-6035），见那一节。
//
// 渐变的第一个色标是 `color-mix(in srgb-linear, 星级色 25%, transparent)`，第二个是 `transparent`：浏览器按预乘 alpha 插值，终点预乘分量为 0，
// 所以任一位置的颜色都还是星级色本身、只有 alpha 按 0.25·(1 − t) 衰减——结果与插值色彩空间无关（sRGB / 线性 / Oklab 都一样），
// 这就是「按 CSS 实际写的插值空间算」的落点：CSS 里没写 `in …`，而这一对色标在预乘下不依赖空间。合成本身在 sRGB 编码值上做（合成器的做法）。
// 期望的颜色与各层的取值一律从产品源码读：令牌从 `src/app.css`（`--star-0..12`、`--gray-*`、`--accent-h`、`--ov-*`、加色层系数），各层从 `PanelLayers.svelte` 与 `SongSelect.svelte` 的 `<style>` 读，
// 不在测试里再写一份；写法变了（读不出来、混合模式不再是 plus-lighter），在模块加载时红，提醒来改模型。

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')
const svelte = readFileSync(new URL('./SongSelect.svelte', import.meta.url), 'utf8')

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
  const hex = /^#([0-9a-f]{6})$/i.exec(raw)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16) / 255) as unknown as Rgb
  return parseHsl(raw.replace(/var\(--accent-h\)/, token('accent-h')))
}

/** 从 `open`（一个左括号的位置）起找到配对的右括号，返回括号里的内容。 */
function balanced(text: string, open: number): string {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i)
  }
  throw new Error(`括号不配对：${text}`)
}

/** 按顶层逗号切（括号里的逗号不切）。 */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(from, i).trim())
      from = i + 1
    }
  }
  parts.push(text.slice(from).trim())
  return parts
}

/** 函数调用 `name(...)` 的参数（顶层逗号切开）；整段不是这一个调用就返回 null。 */
function callArgs(text: string, name: string): string[] | null {
  const t = text.trim()
  if (!t.startsWith(`${name}(`) || !t.endsWith(')')) return null
  const inner = balanced(t, name.length)
  if (name.length + inner.length + 2 !== t.length) return null
  return splitTopLevel(inner)
}

/** 数值表达式：`0.1`、`50%`（→ 0.5）、`var(--x)`（app.css 令牌）、`calc(a * b …)`（只有乘法：产品里就是「官方值 × 本仓系数」这一种写法）。 */
function amount(expr: string): number {
  const e = expr.trim()
  const pct = /^(-?[\d.]+)%$/.exec(e)
  if (pct) return Number(pct[1]) / 100
  if (/^-?[\d.]+$/.test(e)) return Number(e)
  const alias = /^var\(--([\w-]+)\)$/.exec(e)
  if (alias) return amount(token(alias[1]!))
  const calc = callArgs(e, 'calc')
  if (calc && calc.length === 1) return calc[0]!.split('*').map(amount).reduce((a, b) => a * b, 1)
  throw new Error(`读不出数值：${expr}`)
}

/** 选歌页的叠层色相（`app.css` 的 `[data-theme='song-select']`；选歌页 `<main data-theme="song-select">`，见 43m）。 */
const SONG_SELECT_HUE = (() => {
  const match = /\[data-theme='song-select'\]\s*\{\s*--ov-hue:\s*([\d.]+);/.exec(css)
  assert.ok(match, "app.css 里没有 [data-theme='song-select'] 的 --ov-hue")
  assert.match(svelte, /data-theme="song-select"/, '选歌页的根元素不再挂 data-theme="song-select"：叠层色相的读法要改')
  return match[1]!
})()

/** 颜色表达式（令牌别名、`hsl(h s% l% [/ alpha 表达式])`；`--ov-hue` 取选歌页色相、`--accent-h` 取令牌）→ sRGB 0..1 与 alpha。 */
function colour(expr: string): { rgb: Rgb; alpha: number } {
  const e = expr.trim()
  const alias = /^var\(--([\w-]+)\)$/.exec(e)
  if (alias) return colour(token(alias[1]!))
  const args = callArgs(e.replace(/var\(--ov-hue\)/g, SONG_SELECT_HUE).replace(/var\(--accent-h\)/g, token('accent-h')), 'hsl')
  assert.ok(args && args.length === 1, `读不出颜色：${expr}`)
  const slash = args[0]!.indexOf('/')
  const hslPart = (slash < 0 ? args[0]! : args[0]!.slice(0, slash)).trim()
  const match = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(hslPart)
  assert.ok(match, `读不出 hsl()：${expr}`)
  return { rgb: hslToRgb(Number(match[1]), Number(match[2]), Number(match[3])), alpha: slash < 0 ? 1 : amount(args[0]!.slice(slash + 1)) }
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
const HOVER_COLOUR = colour(ruleDeclaration(panelLayers, '.pl-hover', 'background'))
const HOVER_OPACITY = Number(ruleDeclaration(panelLayers, ':global(.ss-row:hover) > .pl-hover', 'opacity'))
assert.ok(Number.isFinite(HOVER_OPACITY) && HOVER_OPACITY > 0 && HOVER_OPACITY <= 1, `难度面板悬停时的悬停层不透明度应在 (0, 1]：${HOVER_OPACITY}`)
/** 悬停稳态（淡入完成之后；淡入淡出的中间帧只会更淡）的有效颜色与 alpha。 */
const HOVER_LAYER = { rgb: HOVER_COLOUR.rgb, alpha: HOVER_COLOUR.alpha * HOVER_OPACITY }

const GRADIENT_ALPHA = 0.25 // `color-mix(in srgb-linear, 星级色 25%, transparent)`

type Layer = { rgb: Rgb; alpha: number }

/** source-over，sRGB 编码值（合成器就在这个空间里做）。 */
function over(top: Layer, base: Rgb): Rgb {
  return [0, 1, 2].map((k) => top.rgb[k]! * top.alpha + base[k]! * (1 - top.alpha)) as unknown as Rgb
}

/** `mix-blend-mode: plus-lighter` 盖在**不透明**的底上：预乘形式 `Co = min(1, αs·Cs + αb·Cb)`，`αb = 1`，在 sRGB 编码值上逐通道做，夹到 1。 */
function plusLighter(top: Layer, base: Rgb): Rgb {
  return [0, 1, 2].map((k) => Math.min(1, top.rgb[k]! * top.alpha + base[k]!)) as unknown as Rgb
}

/** 未选中的难度面板（一）：静止、悬停。选中的面板在「102」一节，那里各层都建了模。 */
type State = 'idle' | 'hover'
const STATES: readonly State[] = ['idle', 'hover']

function composite(star: number, state: State): Rgb {
  const x = evaluateStarColour(STAR_STOPS, starColourMix(star))
  // 行的底（自下而上）：行底 ← 渐变（t = 0，最浓）；悬停层是行的子元素，加色盖在这整个底之上。
  let bg = over({ rgb: x, alpha: GRADIENT_ALPHA }, SURFACE_1)
  if (state === 'hover') bg = plusLighter(HOVER_LAYER, bg)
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

/** 行内谱师名 / 副行文字实际用的色（104 起，`SongSelect.svelte` 的 `.ss-row-mapper`）：官方 `Content2`。
 *  这里原先量的是 `--text-secondary`；深石墨令牌换了之后它是 `#a5acc0`（比旧 gray-200 暗），悬停最浓处 4.35:1，而行内早已不用它（104 改了），所以改量真正的消费色。 */
const ROW_SECONDARY_TEXT = colour('var(--ov-content2)').rgb

for (const state of STATES) {
  for (const [name, colour] of [
    ['标题（--text-primary）', TEXT_PRIMARY],
    ['谱师名 / 副行文字（--ov-content2）', ROW_SECONDARY_TEXT],
  ] as const) {
    test(`难度面板文字对比度：${state} · ${name} 在星级 0–10 每一档上都 ≥ 4.5:1（渐变最浓处，t = 0）`, (t) => {
      const worst = lowest(colour, state)
      t.diagnostic(`${state} · ${name}：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
      assert.ok(worst.ratio >= AA, `${state} · ${name}：最低点在星级 ${worst.star}，读数 ${worst.ratio.toFixed(3)}:1，低于 ${AA}:1`)
    })
  }
}

test('对照：谱师名 / 副行文字若用 --text-muted，静止态下确有星级跌破 4.5:1（这条测试能分辨对错）', (t) => {
  const worst = lowest(TEXT_MUTED, 'idle')
  t.diagnostic(`idle · --text-muted：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
  assert.ok(worst.ratio < AA, `--text-muted 在静止态下最低 ${worst.ratio.toFixed(3)}:1 ≥ ${AA}：夹具/合成不再能分辨 muted 与 secondary，检查合成函数`)
})

// ---- 星级胶囊与 ruleset 图标的字色（PILLTONE-6035）----------------------------------------------------------------
// 字坐在**不透明**的星级色上（`.ss-star-pill` 的 `background`、`.ss-diff-icon` 的 `background` 都是 `--ss-diff-colour`）。
// 字色由 `SongSelect.svelte` 的两条 CSS 规则给出：`.ss-row { --ss-diff-text: … }`（深档）与 `.ss-row[data-star-band='light'] { --ss-diff-text: … }`（浅档），
// 值是 `app.css` 的令牌。这里从源码里把这两条规则读出来、解出实际颜色，再对 0.00–11.00 星每个两位小数（外加「未知」按 0 星）核对：
//   1. `starTextBand` 给出的档，就是纯黑 / 纯白里对比度高的那一档；
//   2. 所取档的对比度不低于 4.5:1。
// 色板一改而分界没跟着改 ⇒ 1. 红；CSS 把字色改成半透明或别的颜色（黑 75%、`--star-1`）⇒ 解出来的颜色对比度低于高档 ⇒ 红；分界改回 6.5 ⇒ 红。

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

// ---- 102：选中的难度面板，选中层 + 键盘光标层 + 悬停层盖在文字之上 --------------------------------------------------------
//
// 层序照官方 `Panel.cs:116-165`：底（行底 + 星级色横向渐变 [+ 选中淡染，102 起没有]）→ 三角纹（`PanelBeatmap.cs:105-111`）→ 文字 → 悬停层 → 选中层（脉动盒）→ 键盘光标层，
// 后三层都是加色（`plus-lighter`，在 sRGB 编码值上逐通道相加、夹到 1），**文字和它身后的底被同一份加色一起提亮**：
//   字 T'(t) = min(1, T + L(t))，底 B'(t) = min(1, B(t) + L(t))，L(t) = 悬停色·α悬停 + 星级色·α选中(t)·脉动 + Highlight1·α键盘(t)·稳态 0.5。
// t 是面板宽上的横向位置（0 = 左缘），α 选中 / α 键盘按各自的横向渐变取值；文字只出现在 t ∈ [0, TEXT_RIGHT_MAX] 里（标题行被省略号截在 `.ss-row-title` 的 `max-width` 之内）。
// 三角纹是星级色的描边环（同一平面里的环先叠、整个平面再乘竖直蒙版：顶 1 → 底 0），环会交叉，交叉处的 α = 蒙版 × (1 − (1 − 0.25)²) ≈ 0.44。
// 三角纹在动，迟早有交叉点从每一笔字形后面经过，所以每个位置取「没有线 / 交叉」两种里差的那个；蒙版按面板顶端（1）取，不依赖文字的竖直位置。
// 真实像素里确有这种点：73 的探针在干净树上 4.2★ 难度名的最差点，从底色反推出三角纹 α ≈ 0.31（102 号票报告）。
// 脉动盒取 PULSE_PEAK（73 断言的值）与 1（首拍之前、没有节拍时盒子停在 1）两档；更低的相位只会更亮。
// 这是 73（真实像素网格）的不开浏览器的快速护栏：产品改了任何一层的取值，这里读到新值重算。所有取值都从产品源码与令牌里读，不在这里另写一份。

const songSelectStyle = styleRules(svelte)

function songSelectDeclaration(selector: string, property: string): string | null {
  const declaration = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`)
  const values = songSelectStyle.flatMap((rule) => {
    if (!rule.selectors.includes(selector)) return []
    const match = declaration.exec(rule.body)
    return match ? [match[1]!.trim()] : []
  })
  assert.ok(values.length <= 1, `SongSelect.svelte 里选择器 ${selector} 的 ${property} 声明多于一条：${JSON.stringify(values)}`)
  return values[0] ?? null
}

/** `color-mix(in srgb, <颜色> <比例>, transparent)`：颜色以 <比例> 的不透明度出现（与透明混色按预乘，颜色不变、只有 alpha）。 */
function mixWithTransparent(expr: string): { colourExpr: string; alpha: number } {
  const args = callArgs(expr, 'color-mix')
  assert.ok(args && args.length === 3 && args[0] === 'in srgb' && args[2] === 'transparent', `不是 color-mix(in srgb, X p, transparent)：${expr}`)
  // 比例是最后一个顶层的词（它自己可以是 `calc(… * …)`，里面的空格不算）。
  const stop = args[1]!
  let depth = 0
  let at = -1
  for (let i = 0; i < stop.length; i++) {
    if (stop[i] === '(') depth++
    else if (stop[i] === ')') depth--
    else if (stop[i] === ' ' && depth === 0) at = i
  }
  assert.ok(at > 0, `color-mix 的色标里没有比例：${expr}`)
  return { colourExpr: stop.slice(0, at).trim(), alpha: amount(stop.slice(at + 1)) }
}

/** `linear-gradient(to right, A, B)` 的两个色标；`transparent` 记作 alpha 0。 */
function horizontalStops(expr: string): Array<{ colourExpr: string | null; alpha: number }> {
  const args = callArgs(expr, 'linear-gradient')
  assert.ok(args && args.length === 3 && args[0] === 'to right', `不是两色标的 linear-gradient(to right, …)：${expr}`)
  return args.slice(1).map((stop) => (stop === 'transparent' ? { colourExpr: null, alpha: 0 } : mixWithTransparent(stop)))
}

interface SelectedRowLayers {
  hover: Layer
  /** 选中层：锚在右缘、宽 `width`，左端透明 → 右端星级色 `alpha`（`Panel.cs:143-151,277-284`）。 */
  selection: { width: number; alpha: number }
  /** 键盘光标层：铺满，Highlight1 左 `from` → 右 `to`，乘稳态不透明度 `settle`（`Panel.cs:152-158,225-237`）。 */
  keyboard: { rgb: Rgb; from: number; to: number; settle: number }
  pulse: number
  /** 选中淡染（`.ss-row.active` 背景简写里最上面那层，没有就是 0）。 */
  tint: Layer | null
  /** 三角纹：每条线顶端的 α（星级色）与选中行上整层的不透明度。 */
  triangles: { top: number; opacity: number }
  title: Rgb
  secondary: Rgb
}

function readSelectedRowLayers(): SelectedRowLayers {
  // 悬停层：PanelLayers 的 `.pl-hover`（颜色可带 alpha 表达式），悬停时不透明度见上面 HOVER_OPACITY。
  const hover = colour(ruleDeclaration(panelLayers, '.pl-hover', 'background'))
  // 选中层：`.pl-selection` 的宽与 `.pl-pulse` 的渐变（强调色 `--pl-accent` = 难度面板的星级色）。
  const width = amount(ruleDeclaration(panelLayers, '.pl-selection', 'width'))
  const [left, right] = horizontalStops(ruleDeclaration(panelLayers, '.pl-pulse', 'background'))
  assert.equal(left!.alpha, 0, '选中层渐变的左端应是透明')
  assert.match(right!.colourExpr ?? '', /^var\(--pl-accent\b/, '选中层渐变的右端应是面板强调色 --pl-accent')
  assert.equal(songSelectDeclaration('.ss-row', '--pl-accent'), 'var(--ss-diff-colour)', '难度面板的强调色应是星级色')
  assert.equal(ruleDeclaration(panelLayers, '.pl-selection', 'mix-blend-mode'), 'plus-lighter', '选中层不再是 plus-lighter')
  // 键盘光标层：`.ss-row::after`（三种面板共用一条规则）。
  const keyboardStops = horizontalStops(songSelectDeclaration('.ss-row::after', 'background') ?? '')
  assert.equal(songSelectDeclaration('.ss-row::after', 'mix-blend-mode'), 'plus-lighter', '键盘光标层不再是 plus-lighter')
  assert.ok(keyboardStops.every((s) => s.colourExpr === 'var(--ov-highlight1)'), '键盘光标层两端应都是 --ov-highlight1')
  // 行底：`.ss-row` 是「星级色渐变, 行底」两层；选中时 `.ss-row.active` 若另写背景，排在最上的纯色层（两个相同色标的 linear-gradient）就是选中淡染。
  assert.equal(songSelectDeclaration('.ss-row', 'background'), 'var(--ss-diff-gradient), var(--ss-row-base)', '.ss-row 的背景应是星级色渐变 + 行底两层')
  const activeBackground = songSelectDeclaration('.ss-row.active', 'background')
  let tint: Layer | null = null
  if (activeBackground !== null) {
    const layers = splitTopLevel(activeBackground)
    assert.deepEqual(layers.slice(-2), ['var(--ss-diff-gradient)', 'var(--ss-row-base)'], '.ss-row.active 背景的最下两层应是星级色渐变与行底')
    assert.ok(layers.length <= 3, `.ss-row.active 背景多了不认识的层：${activeBackground}`)
    if (layers.length === 3) {
      const stops = callArgs(layers[0]!, 'linear-gradient')
      assert.ok(stops && stops.length === 2 && stops[0] === stops[1], `选中淡染应是两个相同色标的 linear-gradient：${layers[0]}`)
      const mix = mixWithTransparent(stops[0]!)
      tint = { rgb: colour(mix.colourExpr).rgb, alpha: mix.alpha }
    }
  }
  // 三角纹：难度面板 `<Triangles … top="color-mix(in srgb, var(--ss-diff-colour) 25%, transparent)" bottom="transparent">`；选中（`data-lit`）时整层的不透明度。
  const triTop = /class="ss-row-tri"[\s\S]*?top="([^"]+)"\s+bottom="transparent"/.exec(svelte)
  assert.ok(triTop, '读不出难度面板三角纹的 top 颜色')
  const triMix = mixWithTransparent(triTop[1]!)
  assert.equal(triMix.colourExpr, 'var(--ss-diff-colour)', '三角纹的颜色应是星级色')
  assert.equal(songSelectDeclaration('.ss-row-tri', 'opacity'), null, '三角纹层的基础不透明度应是缺省的 1')
  const triOpacity = songSelectDeclaration(".ss-row[data-lit='true'] .ss-row-tri", 'opacity')
  // 文字：标题行（难度名）继承 body 的 `--text-primary`；谱师名 `.ss-row-mapper`，选中行上可以另取。
  assert.equal(songSelectDeclaration('.ss-row-title', 'color'), null, '标题行自己声明了颜色：模型按继承 body 的 --text-primary 算，要改')
  const secondary = songSelectDeclaration('.ss-row.active .ss-row-mapper', 'color') ?? songSelectDeclaration('.ss-row-mapper', 'color')
  assert.ok(secondary, '读不出谱师名的颜色')
  return {
    hover: { rgb: hover.rgb, alpha: hover.alpha * HOVER_OPACITY },
    selection: { width, alpha: right!.alpha },
    keyboard: { rgb: colour('var(--ov-highlight1)').rgb, from: keyboardStops[0]!.alpha, to: keyboardStops[1]!.alpha, settle: PANEL_LAYER_TIMING.keyboardSettleAlpha },
    pulse: PULSE_PEAK,
    tint,
    triangles: { top: triMix.alpha, opacity: triOpacity === null ? 1 : amount(triOpacity) },
    title: colourToken('text-primary'),
    secondary: colour(secondary).rgb,
  }
}

/**
 * 文字的横向范围：1280×720、73 的夹具（难度名 / 谱师名伸到省略号处），标题行右缘在面板宽的 0.465（c-ss5 探针读数，102 号票报告）；取 0.5 留余量。
 * 选中的面板右移、行盒伸出列表右缘，所以这个比例比标题行在可见部分里的位置小；标题行的 `max-width` 放宽、标题行伸得更右时，要回来改这里。
 */
const TEXT_RIGHT_MAX = 0.5

type SelectedState = 'keyboard' | 'keyboard+hover' | 'hover'
const SELECTED_STATES: readonly SelectedState[] = ['keyboard', 'keyboard+hover', 'hover']
type TriangleCase = 'none' | 'crossing'
const TRIANGLE_CASES: readonly TriangleCase[] = ['none', 'crossing']

function selectedCell(m: SelectedRowLayers, star: number, state: SelectedState, t: number, tri: TriangleCase, text: Rgb): number {
  const x = evaluateStarColour(STAR_STOPS, starColourMix(star))
  let bg = over({ rgb: x, alpha: GRADIENT_ALPHA * (1 - t) }, SURFACE_1)
  if (m.tint) bg = over(m.tint, bg)
  // 两条环在同一平面里先叠（1 − (1 − a)²），整个平面再乘竖直蒙版（面板顶端是 1）与选中时整层的不透明度。
  if (tri === 'crossing') bg = over({ rgb: x, alpha: m.triangles.opacity * (1 - (1 - m.triangles.top) ** 2) }, bg)
  let fg = text
  const added: Layer[] = []
  if (state !== 'keyboard') added.push(m.hover)
  added.push({ rgb: x, alpha: m.selection.alpha * Math.max(0, (t - (1 - m.selection.width)) / m.selection.width) * m.pulse })
  if (state !== 'hover') added.push({ rgb: m.keyboard.rgb, alpha: (m.keyboard.from + (m.keyboard.to - m.keyboard.from) * t) * m.keyboard.settle })
  for (const layer of added) {
    bg = plusLighter(layer, bg)
    fg = plusLighter(layer, fg)
  }
  return contrast(fg, bg)
}

interface SelectedWorst {
  ratio: number
  star: number
  t: number
  tri: TriangleCase
}

function selectedWorst(m: SelectedRowLayers, state: SelectedState, text: 'title' | 'secondary'): SelectedWorst {
  let worst: SelectedWorst = { ratio: Infinity, star: NaN, t: NaN, tri: 'none' }
  for (const star of STARS)
    for (const tri of TRIANGLE_CASES)
      for (let i = 0; i <= 50; i++) {
        const t = (TEXT_RIGHT_MAX * i) / 50
        const ratio = selectedCell(m, star, state, t, tri, text === 'title' ? m.title : m.secondary)
        if (ratio < worst.ratio) worst = { ratio, star, t, tri }
      }
  return worst
}

const SELECTED = readSelectedRowLayers()
const describeWorst = (w: SelectedWorst) => `${w.ratio.toFixed(3)}:1（星级 ${w.star}、t = ${w.t.toFixed(2)}、三角纹 ${w.tri}）`

for (const state of SELECTED_STATES) {
  for (const [name, text] of [
    ['难度名（标题行，--text-primary）', 'title'],
    ['谱师名', 'secondary'],
  ] as const) {
    test(`选中的难度面板：选中层 + ${state} · ${name}，星级 0–10 × t ∈ [0, ${TEXT_RIGHT_MAX}] × 三角纹交叉，脉动盒 ${PULSE_PEAK} 与 1 时都 ≥ ${AA}:1`, (t) => {
      const peak = selectedWorst(SELECTED, state, text)
      const initial = selectedWorst({ ...SELECTED, pulse: 1 }, state, text)
      t.diagnostic(`${state} · ${name}：脉动盒 ${PULSE_PEAK} 最低 ${describeWorst(peak)}；脉动盒 1（首拍之前 / 没有节拍）最低 ${describeWorst(initial)}`)
      assert.ok(peak.ratio >= AA, `${state} · ${name}（脉动盒 ${PULSE_PEAK}）：最低 ${describeWorst(peak)}，低于 ${AA}:1`)
      assert.ok(initial.ratio >= AA, `${state} · ${name}（脉动盒 1）：最低 ${describeWorst(initial)}，低于 ${AA}:1`)
    })
  }
}

test('对照：102 之前的取值（加色层官方强度、三角纹不压、16% 淡染）在这个模型里跌破 4.5:1，与 73 在干净树上量到的红同向（模型能分辨对错）', (t) => {
  const before: SelectedRowLayers = {
    ...SELECTED,
    hover: { rgb: SELECTED.hover.rgb, alpha: 0.1 * HOVER_OPACITY },
    selection: { width: 0.8, alpha: 0.5 },
    keyboard: { ...SELECTED.keyboard, from: 0.1, to: 0.4 },
    tint: { rgb: ACCENT, alpha: 0.16 },
    triangles: { top: 0.25, opacity: 1 },
  }
  const lowestOf = (m: SelectedRowLayers): number => Math.min(...SELECTED_STATES.flatMap((state) => (['title', 'secondary'] as const).map((text) => selectedWorst(m, state, text).ratio)))
  const worst = lowestOf(before)
  // 只把三角纹压到现在的值、加色层仍是官方强度：也红——单压三角纹不够，加色层的强度系数是必需的（反过来见下一条）。
  const trianglesOnly = lowestOf({ ...before, tint: SELECTED.tint, triangles: SELECTED.triangles })
  t.diagnostic(`102 之前：最低 ${worst.toFixed(3)}:1；只压三角纹、去掉淡染、加色层官方强度：${trianglesOnly.toFixed(3)}:1`)
  assert.ok(worst < AA, `102 之前的取值在模型里最低 ${worst.toFixed(3)}:1 ≥ ${AA}：模型分辨不出 73 量到的红`)
  assert.ok(trianglesOnly < AA, `加色层官方强度时最低 ${trianglesOnly.toFixed(3)}:1 ≥ ${AA}：那强度系数就不是必需的，回来重看取值`)
})

test('对照：只用加色层的强度系数、三角纹不压时，交叉处跌破 4.5:1（三角纹在选中面板上压低是必需的）', (t) => {
  const lowest = Math.min(...SELECTED_STATES.flatMap((state) => (['title', 'secondary'] as const).map((text) => selectedWorst({ ...SELECTED, triangles: { top: SELECTED.triangles.top, opacity: 1 } }, state, text).ratio)))
  t.diagnostic(`三角纹不压：最低 ${lowest.toFixed(3)}:1`)
  assert.ok(lowest < AA, `三角纹不压时最低 ${lowest.toFixed(3)}:1 ≥ ${AA}：那压三角纹就不是必需的，回来重看取值`)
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

// ---- 104：未选中的难度面板，三角纹交叉落在文字身后 -----------------------------------------------------------------------------
//
// 上面「一」没有建模三角纹，所以量不到「三角纹两条描边环交叉、恰好落在谱师名身后」这个最坏相位（c-ss5 的合成读数最坏 2.98:1，c-ss4 冻在一个无交叉的相位上读到 ≥ 4.91，
// 两份证据不矛盾：一个量了最坏相位，一个冻在了碰巧没有交叉的相位）。三角纹的图案由面板键哈希出的种子定（`panelSeed`），面板键含导入时生成的 UUID，
// 每次导入图案都不同，真实像素里没有办法「指定」最坏相位，所以这里按模型把交叉放到每一处：
//   环叠在一起的 α = (1 − (1 − 顶端 α)²)（两条环在同一平面里先叠），整个平面再乘竖直蒙版 m（面板顶端 1 → 底端 0，`Triangles.svelte` 头注释）。
//   叠在「行底 ← 星级色渐变（t = 0，最浓）」之上，悬停时再加色（与「一」同）。文字不受三角纹影响（三角纹在文字之下，`.ss-row-tri` 的 `z-index: -1`）。
//
// m 取文字在面板内的真实竖直位置。2026-11-17 在 1280×720、DPR 2 的未选中集内难度面板上量过一次（面板高 39.98、三角纹层高 38.98 单位 px）：
//   对元件截图逐行找字色像素，得到字形墨迹最高一行距面板顶：难度名（--text-primary，18 px）5.5 px ⇒ m = 1 − 5.5 / 38.98 = 0.86；谱师名（14 px，与难度名同一行、基线对齐，大写字母顶更低）
//   7.5 px ⇒ m = 0.81。笔画只在墨迹范围内，蒙版在墨迹顶最大（m 随竖直位置线性下降），所以取墨迹顶，向上取整到两位小数。
//   （行盒顶的 m 是 0.94，那里没有墨迹；票面 leader 的粗算取 0.7，低于真实墨迹顶。）证据：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-select3/104-geometry.txt`。
// 单独成行的面板（标题 / 副行两行，副行文字在第二行，m 更小）比这里的位置更低，由这一格覆盖。
// 这是最坏相位的模型：两条描边环的交叉点落在每一笔字形最高的那一点后面，且面板的星级恰好取最差的那一档；真实面板上交叉点只有一两个像素大，三角纹又在动，
// 所以实际读数只会更好。它仍是对「字色能不能压住最坏相位」的判据，不放宽 4.5:1。

const MAPPER_INK_TOP_MASK = 0.81
const TITLE_INK_TOP_MASK = 0.86

/** 一格：星级 `star`、状态 `state`、三角纹蒙版 `mask`、字色 `text` 的对比度。悬停层在文字之上、同为加色，文字与它身后的底被同一份加色一起提亮（见「102」一节的说明）。 */
function crossingRatio(text: Rgb, star: number, state: State, mask: number): number {
  const x = evaluateStarColour(STAR_STOPS, starColourMix(star))
  const top = SELECTED.triangles.top
  let bg = over({ rgb: x, alpha: GRADIENT_ALPHA }, SURFACE_1)
  // 未选中的行：三角纹层不透明度缺省 1（选中行才压到 0.3，见 `readSelectedRowLayers` 里对 `.ss-row-tri` 的断言）。
  bg = over({ rgb: x, alpha: mask * (1 - (1 - top) ** 2) }, bg)
  let fg = text
  if (state === 'hover') {
    bg = plusLighter(HOVER_LAYER, bg)
    fg = plusLighter(HOVER_LAYER, fg)
  }
  return contrast(fg, bg)
}

function lowestWithTriangles(text: Rgb, state: State, mask: number): { star: number; ratio: number } {
  let worst = { star: NaN, ratio: Infinity }
  for (const star of STARS) {
    const ratio = crossingRatio(text, star, state, mask)
    if (ratio < worst.ratio) worst = { star, ratio }
  }
  return worst
}

/** 未选中面板上谱师名与副行文字的实际字色，从产品的 CSS 读（不在这里另写一份）。 */
const IDLE_MAPPER = colour(songSelectDeclaration('.ss-row-mapper', 'color') ?? '').rgb
const IDLE_SUB_TEXT = colour(songSelectDeclaration('.ss-row-sub-text', 'color') ?? '').rgb

for (const state of STATES) {
  for (const [name, text, mask] of [
    ['谱师名（.ss-row-mapper）', IDLE_MAPPER, MAPPER_INK_TOP_MASK],
    ['副行文字（.ss-row-sub-text）', IDLE_SUB_TEXT, MAPPER_INK_TOP_MASK],
    ['难度名（标题行，--text-primary）', TEXT_PRIMARY, TITLE_INK_TOP_MASK],
  ] as const) {
    test(`未选中的难度面板 + 三角纹交叉：${state} · ${name} 在星级 0–10 每一档上都 ≥ 4.5:1（蒙版 m = ${mask}）`, (t) => {
      const worst = lowestWithTriangles(text, state, mask)
      t.diagnostic(`${state} · ${name}：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
      assert.ok(worst.ratio >= AA, `${state} · ${name}：最低点在星级 ${worst.star}，读数 ${worst.ratio.toFixed(3)}:1，低于 ${AA}:1`)
    })
  }
}

test('对照：谱师名若仍用 --text-secondary，未选中面板上三角纹交叉处确有星级跌破 4.5:1（这条测试能分辨对错）', (t) => {
  const worst = lowestWithTriangles(TEXT_SECONDARY, 'idle', MAPPER_INK_TOP_MASK)
  t.diagnostic(`idle · --text-secondary：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
  assert.ok(worst.ratio < AA, `--text-secondary 在三角纹交叉处最低 ${worst.ratio.toFixed(3)}:1 ≥ ${AA}：测试分辨不出 secondary 与 Content2，检查合成函数`)
})

test('对照：不带三角纹的「一」读不到这个红——--text-secondary 在没有交叉的静止态下 ≥ 4.5:1（c-ss4 那一侧的读数）', (t) => {
  const worst = lowest(TEXT_SECONDARY, 'idle')
  t.diagnostic(`idle · --text-secondary（无交叉）：最低 ${worst.ratio.toFixed(3)}:1，在星级 ${worst.star}`)
  assert.ok(worst.ratio >= AA)
})

test('诊断：三角纹蒙版 m 取不同值时，各字色在未选中面板上的最低对比度（写进 diagnostic，不断言）', (t) => {
  const OV_CONTENT2 = colour('var(--ov-content2)').rgb
  for (const state of STATES)
    for (const m of [0.5, 0.7, 0.85, 0.94, 1]) {
      const row = (
        [
          ['text-primary', TEXT_PRIMARY],
          ['text-secondary', TEXT_SECONDARY],
          ['ov-content2', OV_CONTENT2],
        ] as const
      )
        .map(([name, rgb]) => `${name} ${lowestWithTriangles(rgb, state, m).ratio.toFixed(2)}`)
        .join(' | ')
      t.diagnostic(`${state} m=${m}：${row}`)
    }
})
