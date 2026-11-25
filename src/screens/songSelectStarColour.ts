// 43o（2a）：星级 → 颜色。官方 `OsuColour.ForStarDifficulty`（`pinned-b11b274d`，`osu.Game/Graphics/OsuColour.cs:62`）：
//   `ColourUtils.SampleFromLinearGradient(STAR_DIFFICULTY_SPECTRUM, (float)Math.Round(star, 2, MidpointRounding.AwayFromZero))`。
//
// 本文件只算「断点下标与比例」，颜色本身**只在 `app.css` 的 `--star-0..--star-12` 里出现一次**（leader 裁定 2026-10-16 第 5 条）：
//   · 断点数值照 `OsuColour.cs:33-48`（值写在 `.cs` 里，可抄）：0.1 / 0.1 / 1.25 / 2.0 / 2.5 / 3.3 / 4.2 / 4.9 / 5.8 / 6.7 / 7.7 / 9.0 / 10.0，
//     第 i 个断点对应 `--star-i`（`app.css` 头注释逐档对过；13 档，含 0.1 处的重复断点——官方用它在 1★ 以下做硬切换）。
//   · 取色规则照 `Utils/ColourUtils.cs:18-35`：低于第一个断点取第一档；逐段找第一个「点 < 下一断点」的区间并线性插值；
//     都不满足（≥ 最后一个断点）取最后一档。
//   · 插值在**线性 RGB** 里做：`osu-framework` `Utils/Interpolation.cs:269-278`（`ToLinear` → 线性插值 → `ToSRGB`）
//     ⇒ CSS 用 `color-mix(in srgb-linear, …)`，不用 `in srgb`（后者在 sRGB 编码空间里插，中间色偏暗）。
//   · 取色前先四舍五入到两位小数，`MidpointRounding.AwayFromZero`；参数与断点都是 `float`（`(float)` 强转），
//     所以这里两边都过 `Math.fround`，边界上的比较（`point >= endStop.position`）与官方逐位一致。
//
// 「两端 + 比例」的结果由浏览器去混色；`mixSrgbLinear` 只给单测与 2b 的 N9 当独立答案用（产品代码里不调用它）。

/** `OsuColour.cs:33-48` `STAR_DIFFICULTY_SPECTRUM` 的位置列（颜色列在 `app.css`）。 */
export const STAR_SPECTRUM_POSITIONS: readonly number[] = [0.1, 0.1, 1.25, 2.0, 2.5, 3.3, 4.2, 4.9, 5.8, 6.7, 7.7, 9.0, 10.0].map(Math.fround)

/** `--star-0` … `--star-12` 的个数。 */
export const STAR_TOKEN_COUNT = STAR_SPECTRUM_POSITIONS.length

/**
 * `Math.Round(value, 2, MidpointRounding.AwayFromZero)` 的逐步复现（.NET `System.Math.Round(double, int, MidpointRounding)`，
 * `|value| < 1e16` 分支，runtime `release/8.0` `Math.cs`）：`value *= 10^digits`；`value = Truncate(value + CopySign(0.49999999999999994, value))`
 * （「手工折叠的 `BitDecrement(0.5)`」）；`value /= 10^digits`。全程是 IEEE-754 双精度的同一串运算，
 * 所以 `1.005`（实际存成 1.00499999999999989…，乘 100 得 100.49999999999999）落在 1.0，`2.675`（乘 100 恰为 267.5）落在 2.68，与官方逐位一致。
 * 返回值再过 `Math.fround`（官方 `(float)` 强转）。
 */
export function roundStarForColour(star: number): number {
  if (!Number.isFinite(star)) return Math.fround(star)
  const scaled = star * 100
  const rounded = Math.trunc(scaled + (scaled < 0 || Object.is(scaled, -0) ? -0.49999999999999994 : 0.49999999999999994))
  return Math.fround(rounded / 100)
}

/** 取色结果：`from` / `to` 是 `--star-N` 的下标，`t` 是 `to` 所占的比例（0 ⇒ 就是 `from`）。 */
export interface StarColourMix {
  readonly from: number
  readonly to: number
  readonly t: number
}

/** 官方 `SampleFromLinearGradient` 在位置列上的逐步复现（没有颜色）。 */
export function starColourMix(star: number): StarColourMix {
  return sampleSpectrum(STAR_SPECTRUM_POSITIONS, star)
}

function sampleSpectrum(positions: readonly number[], star: number): StarColourMix {
  const point = roundStarForColour(star)
  if (point < positions[0]!) return { from: 0, to: 0, t: 0 }
  for (let i = 0; i < positions.length - 1; i++) {
    const endPosition = positions[i + 1]!
    if (point >= endPosition) continue
    const startPosition = positions[i]!
    const duration = endPosition - startPosition
    const current = point - startPosition
    // 官方 `Interpolation.ValueAt`：`duration == 0 || current == 0` ⇒ 返回起点色。
    if (duration === 0 || current === 0) return { from: i, to: i, t: 0 }
    return { from: i, to: i + 1, t: Math.max(0, Math.min(1, current / duration)) }
  }
  const last = positions.length - 1
  return { from: last, to: last, t: 0 }
}

/** 比例写进 CSS 时的精度：4 位小数百分比（1/10000 的比例，颜色误差远小于 8 位通道的量化）。 */
const PERCENT_DIGITS = 4

/**
 * CSS 取色表达式。`t = 0` 直接是 `var(--star-N)`；否则 `color-mix(in srgb-linear, var(--star-to) P%, var(--star-from))`
 * （P% 是 `to` 的占比，剩下的是 `from`）。
 */
export function starColourCss(mix: StarColourMix): string {
  if (mix.t === 0 || mix.from === mix.to) return `var(--star-${mix.from})`
  const percent = Number((mix.t * 100).toFixed(PERCENT_DIGITS))
  return `color-mix(in srgb-linear, var(--star-${mix.to}) ${percent}%, var(--star-${mix.from}))`
}

export function starColour(star: number): string {
  return starColourCss(starColourMix(star))
}

/** 官方 `OsuColour.Gray(0.2f)`（`OsuColour.cs:20`）：0.2 × 255 = 51，即 #333。 */
const GROUP_STAR_GRAY = 'rgb(51 51 51)'

/** 按难度分组的组标题配色（官方 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:150-159`；`starNumber` 是组的星数，即 `(int)stars`）。
 *  · `colour`：边框、发光、强调色（`:152`、`:154`、`:157`）：9 星及以上用灰，否则 `ForStarDifficulty`（即 `starColour`）；
 *  · `surface`：底色，`Darken(1f)`（`:156`），framework 的 Darken 是 RGB 减半，即 `color-mix(in srgb, … 50%, black)`；
 *  · `icon`：折角图标（本仓的 `.ss-group-chevron` 对应官方 `iconContainer`，`:158`）：≥7 星用 Content1，否则 Background5；
 *  · `title`：标题文字恒为 Content1（`:159`）。 */
export interface GroupStarPalette {
  readonly colour: string
  readonly surface: string
  readonly icon: string
  readonly title: string
}

export function groupStarPalette(starNumber: number): GroupStarPalette {
  const colour = starNumber >= 9 ? GROUP_STAR_GRAY : starColour(starNumber)
  return {
    colour,
    surface: `color-mix(in srgb, ${colour} 50%, black)`,
    icon: starNumber >= 7 ? 'var(--ov-content1)' : 'var(--ov-background5)',
    title: 'var(--ov-content1)',
  }
}

// ---- 独立答案（单测与 2b 的浏览器取色核对用）----

export type Rgb = readonly [number, number, number]

/** sRGB 编码值（0–1）→ 线性（IEC 61966-2-1）。framework `Color4.ToLinear` 用同一条分段曲线。 */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/** `Interpolation.cs:269-278`：两端转线性、按 `t` 线性混合、再转回 sRGB。三个通道各自独立。 */
export function mixSrgbLinear(a: Rgb, b: Rgb, t: number): Rgb {
  const out = [0, 0, 0] as [number, number, number]
  for (let k = 0; k < 3; k++) {
    const la = srgbToLinear(a[k]!)
    const lb = srgbToLinear(b[k]!)
    out[k] = linearToSrgb(la + t * (lb - la))
  }
  return out
}

/** 用一组 13 个端点颜色把 `StarColourMix` 求成具体颜色（与浏览器对 `color-mix(in srgb-linear, …)` 的结果应当一致）。 */
export function evaluateStarColour(stops: readonly Rgb[], mix: StarColourMix): Rgb {
  const from = stops[mix.from]!
  if (mix.t === 0 || mix.from === mix.to) return from
  return mixSrgbLinear(from, stops[mix.to]!, mix.t)
}

// ---- 9 星以上的文字谱（43n，D198）----

/** `OsuColour.cs:31` `STAR_DIFFICULTY_TEXT_GRADIENT_CUTOFF = 9.0f`：星级**原值**达到它，文字才沿渐变谱取色（`:72` 的比较用原值，不取整）。 */
export const STAR_TEXT_GRADIENT_CUTOFF = 9.0

/** `OsuColour.cs:50-57` `STAR_DIFFICULTY_TEXT_SPECTRUM` 的位置列（颜色列本站自定，在 `app.css` 的 `--star-text-0..4`）。 */
export const STAR_TEXT_SPECTRUM_POSITIONS: readonly number[] = [9.0, 9.9, 10.6, 11.5, 12.4].map(Math.fround)
export const STAR_TEXT_TOKEN_COUNT = STAR_TEXT_SPECTRUM_POSITIONS.length

/** 官方 `ForStarDifficultyText` 的渐变分支：原值 < 9.0 ⇒ null（走低于 9 的规则，见 `starTextBand`）；否则在文字谱上取色，取色那一步才四舍五入到两位小数（`:75`）。 */
export function starTextMix(star: number): StarColourMix | null {
  if (!(star >= STAR_TEXT_GRADIENT_CUTOFF)) return null
  return sampleSpectrum(STAR_TEXT_SPECTRUM_POSITIONS, star)
}

/** 文字谱的 CSS 取色表达式；低于门槛 ⇒ null（调用方用 `starTextBand` 的黑 / 白两档）。 */
export function starTextCss(star: number): string | null {
  const mix = starTextMix(star)
  if (mix === null) return null
  if (mix.t === 0 || mix.from === mix.to) return `var(--star-text-${mix.from})`
  const percent = Number((mix.t * 100).toFixed(PERCENT_DIGITS))
  return `color-mix(in srgb-linear, var(--star-text-${mix.to}) ${percent}%, var(--star-text-${mix.from}))`
}

// ---- 星级文字色档（难度面板的 ruleset 图标、星级胶囊里的数字用它着色）----

/**
 * 字色取**纯黑或纯白**，每个星级取对比度高的那一档（leader 裁定 2026-10-16，PILLTONE-6035）。
 *
 * 为什么不照官方：官方 `ForStarDifficultyText`（`OsuColour.cs:26,66-80`）以 6.5 星为界，6.5 以下黑 75%、6.5 到 9.0 是 `Orange1`、9.0 以上走
 * `STAR_DIFFICULTY_TEXT_SPECTRUM` 渐变——那条界是配官方色板定的（官方 6.7 星以上转成深蓝）。本仓色板是原创的（`app.css` `--star-*` 上方的注释），
 * 明暗走向不同（3.06–3.34 星一段偏暗的蓝紫，6.5–7.8 星一段亮橄榄色），照搬会让胶囊里的字读不清（实测深档最低 3.52:1、浅档最低 1.02:1）。
 * 对任意底色 L，`max((L + 0.05) / 0.05, 1.05 / (L + 0.05)) ≥ √21 ≈ 4.58`，所以纯黑 / 纯白里取高的那一档永远不低于 4.5:1；
 * 半透明或非纯色的档（黑 75%、近白色）会把这个下界拉到 4.5 以下，所以不用。结构上「字与胶囊底形成反差」不变。
 * ≥ 9 星（原值）改走文字谱（`starTextMix`，43n / D198）：颜色自选，同样逐星级不低于 4.5:1；本函数仍给出 ≥ 9 时的黑 / 白档，只作为没有谱色时的底。
 *
 * 分界由 `app.css` 的色板推出（星级先按 `roundStarForColour` 取两位小数，再在 srgb-linear 里混色，算黑白两档的对比度）：
 *   [0, 3.06) 黑 · [3.06, 3.34) 白 · [3.34, 7.85) 黑 · [7.85, ∞) 白。
 * 色板一改而这里没跟着改，`songSelectRowContrast.test.mts` 会红（它读 `app.css` 逐个两位小数重算每个星级该取哪一档）。
 * 两档的颜色值只写在 `app.css`（`--star-text-dark` / `--star-text-light`），这里只放分界。
 */
export const STAR_TEXT_LIGHT_RANGES: readonly (readonly [from: number, to: number])[] = [
  [3.06, 3.34],
  [7.85, Infinity],
]

/** 'dark' = 深字（`--star-text-dark`，纯黑，用在亮底上）；'light' = 浅字（`--star-text-light`，纯白，用在暗底上）。「未知」星级按 0 星取档。 */
export function starTextBand(star: number): 'dark' | 'light' {
  const point = roundStarForColour(star)
  for (const [from, to] of STAR_TEXT_LIGHT_RANGES) {
    if (point >= Math.fround(from) && point < Math.fround(to)) return 'light'
  }
  return 'dark'
}
