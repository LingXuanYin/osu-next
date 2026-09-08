// `skin.ini` 解析的公共底层：行/段落切分、`key: value` 拆分、颜色字面量解析。移植自 ppy/osu 的
// osu.Game/Beatmaps/Formats/LegacyDecoder.cs（`LegacySkinDecoder`/`LegacyManiaSkinDecoder` 共同的
// 抽象基类 `LegacyDecoder<T>`）。参照点 b11b274d。
//
// 这份文件只放两个解码器（`legacySkinDecoder.ts`/`legacyManiaSkinDecoder.ts`）都要用到的纯函数，
// 不放任何一方专属的字段语义——镜像官方"共同基类只管文本机制，子类各自管字段"的分层。
//
// **总函数纪律**：与 `src/beatmap/parser.ts` 同一条约束——非法输入这里一律 `throw`，由调用方的
// per-line try/catch 吞掉、跳过整行，永不让一行坏配置拖垮整份 `skin.ini` 的解析。

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export function splitLines(text: string): string[] {
  return stripBom(text).split(/\r\n|\r|\n/)
}

/** 对齐官方 `ShouldSkipLine`：空白行或以 `//` 开头（允许前导空白）的整行注释。 */
export function shouldSkipLine(line: string): boolean {
  return line.trim().length === 0 || line.replace(/^\s+/, '').startsWith('//')
}

/** 对齐官方 `StripComments`：只砍掉行内 `//` 之后的部分，且 `//` 不能是整行的第一个字符
 *  （那种情况已经被 `shouldSkipLine` 拦在外面，这里的 `index > 0` 只是防止把它当成行内注释再切一次）。 */
export function stripComments(line: string): string {
  const idx = line.indexOf('//')
  return idx > 0 ? line.slice(0, idx) : line
}

/** 对齐官方 `SplitKeyVal`：按第一个分隔符切成两段，key/value 都做 trim。找不到分隔符时
 *  整行当 key、value 给空字符串（`String.Split` 在没有分隔符时只返回一段，`pair.Value` 缺省为 ""）。 */
export function splitKeyVal(line: string, separator = ':'): [string, string] {
  const idx = line.indexOf(separator)
  if (idx < 0) return [line.trim(), '']
  return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()]
}

// ---------------------------------------------------------------------------
// 数值解析——严格版本用于"单值字段"（对齐官方 `float.Parse`/`int.Parse`，整串必须合法，
// 非法值 throw，交给调用方跳过整行）；宽松版本用于"数组字段"的单个元素（对齐官方
// `float.TryParse` 失败时静默按 0 处理，不抛错，见 `LegacyManiaSkinDecoder.parseArrayValue`
// 的注释：mania 的某些逐列数组允许个别项写错，官方按 0 兼容，而不是整行报废）。

const STRICT_INT_RE = /^[+-]?\d+$/
const STRICT_FLOAT_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

export function parseIntStrict(input: string): number {
  const trimmed = input.trim()
  if (!STRICT_INT_RE.test(trimmed)) throw new Error(`invalid integer: "${input}"`)
  return Number.parseInt(trimmed, 10)
}

export function parseFloatStrict(input: string): number {
  const trimmed = input.trim()
  if (!STRICT_FLOAT_RE.test(trimmed)) throw new Error(`invalid float: "${input}"`)
  return Number.parseFloat(trimmed)
}

/** 数组元素专用：解析失败按 0 处理，不抛错（对齐 `float.TryParse` 失败分支）。 */
export function parseFloatLenient(input: string): number {
  const trimmed = input.trim()
  if (!STRICT_FLOAT_RE.test(trimmed)) return 0
  return Number.parseFloat(trimmed)
}

const STRICT_BYTE_RE = /^\+?\d+$/

/** 对齐官方 `byte.Parse`：无符号整数，允许可选的前导 `+`，超出 0..255 视为非法（`OverflowException`）。 */
export function parseByteStrict(input: string): number {
  const trimmed = input.trim()
  if (!STRICT_BYTE_RE.test(trimmed)) throw new Error(`invalid colour component: "${input}"`)
  const value = Number.parseInt(trimmed, 10)
  if (value > 255) throw new Error(`colour component out of range: "${input}"`)
  return value
}

// ---------------------------------------------------------------------------
// 颜色——`R,G,B` 或 `R,G,B,A`。`allowAlpha=false` 时即使写了 4 段，alpha 也被丢弃（恒为 255），
// 对齐官方 `convertSettingStringToColor4`："alpha is specified as 100, but should be ignored"
// 这条官方测试注释原文（`[Colours]` 段落调用 `HandleColours(..., allowAlpha: false)`）。
// ---------------------------------------------------------------------------

/** 0..255 的 8-bit RGBA。与 `src/skin/types.ts` 的 `RgbColour` 是两个独立类型——那边给运行期
 *  `SkinSource` 接缝用、天生无 alpha；这里需要保留 `[CatchTheBeat]`/`[Mania]` 允许的 alpha 分量，
 *  下游合成器（39 号等票）落地时再决定怎么折算，不在这里私自丢精度。 */
export interface LegacyColour {
  r: number
  g: number
  b: number
  a: number
}

export function parseColourValue(value: string, allowAlpha: boolean): LegacyColour {
  const split = value.split(',')
  if (split.length !== 3 && split.length !== 4) throw new Error(`colour specified in incorrect format (should be R,G,B or R,G,B,A): "${value}"`)

  const r = parseByteStrict(split[0])
  const g = parseByteStrict(split[1])
  const b = parseByteStrict(split[2])
  const a = allowAlpha && split.length === 4 ? parseByteStrict(split[3]) : 255
  return { r, g, b, a }
}

/** `Combo1`..`Combo8`（八色上限，对齐官方 `LegacyDecoder.MAX_COMBO_COLOUR_COUNT`）。 */
export const MAX_COMBO_COLOUR_COUNT = 8

function comboIndexOf(key: string): number | null {
  const match = /^Combo(\d+)$/.exec(key)
  return match ? Number.parseInt(match[1], 10) : null
}

/**
 * 对齐官方共享的 `HandleColours<TModel>`：解析一行 `key: r,g,b[,a]`，`ComboN`（1..8）进连击色数组，
 * 其余 key 进具名颜色表。**`[Colours]` 与 `[CatchTheBeat]` 走的是同一份逻辑**（官方两处调用同一个
 * 方法，只是 `allowAlpha` 不同）——`[CatchTheBeat]` 里万一出现 `ComboN:` 这种奇怪的 key，也会被计入
 * 连击色，这是官方本身的行为，不是本项目引入的怪癖，故意保留而不是"修正"掉。
 */
export function applyColourLine(line: string, allowAlpha: boolean, comboColours: LegacyColour[], customColours: Record<string, LegacyColour>): void {
  const [key, value] = splitKeyVal(line)
  const colour = parseColourValue(value, allowAlpha)
  const comboIndex = comboIndexOf(key)

  if (comboIndex !== null && comboIndex >= 1 && comboIndex <= MAX_COMBO_COLOUR_COUNT) {
    comboColours.push(colour)
  } else {
    customColours[key] = colour
  }
}

/** 官方 `bool.TryParse` 失败时退化成整数（`Convert.ToInt32`，非零即真——"或 in some cases 2"，
 *  官方 `LegacySkin.genericLookup` 的注释原文），两条都失败则返回 `undefined`（未声明/无法解析，
 *  调用方自行决定默认值,对齐 `SkinSource.getConfig` 契约"键→值或 undefined"）。 */
export function parseLegacyBool(raw: string): boolean | undefined {
  const trimmed = raw.trim()
  const lower = trimmed.toLowerCase()
  if (lower === 'true') return true
  if (lower === 'false') return false
  if (STRICT_INT_RE.test(trimmed)) return Number.parseInt(trimmed, 10) !== 0
  return undefined
}
