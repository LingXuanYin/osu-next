// .osu 数值字段的解析：对照 osu.Game/Beatmaps/Formats/Parsing.cs 的 ParseInt / ParseFloat / ParseDouble（:18-50）
// 与 .NET 在 InvariantCulture 下接受的写法。整串必须是合法数字，否则抛错；调用方的逐行 try/catch 整行丢弃
// （官方 LegacyDecoder.cs:66-73 同样如此）。
//
// 本文件没有 import：parser.ts 与 sliderPath.ts 都从这里取，不形成循环依赖。
//
// 接受的写法（依据：Learn 的 NumberStyles / Double.Parse 页面，WebFetch 转述；官方实跑佐证见 08e 段一报告）：
// - 空白：U+0009–U+000D 与 U+0020，前后各可有一段（NumberStyles.AllowLeadingWhite / AllowTrailingWhite）。U+00A0 不算。
// - int（int.Parse / int.TryParse，NumberStyles.Integer）：可带一个 + 或 -，只有 ASCII 数字，没有小数点、千分位、指数。
// - float / double（float.Parse / double.Parse，NumberStyles.Float | AllowThousands）：可带一个 + 或 -；
//   整数部分可以为空（".5"），否则首位必须是数字；整数部分之后可以有 ',' 千分位；可以有 '.' 与小数位（"1." 也合法）；
//   可以有 e / E 加可选符号加数字的指数。指数后没有数字（如 "1e"）这里整串拒绝，.NET 的行为未核。
//   十六进制、0b / 0o 前缀、括号、尾随符号、下划线都不接受。
// - NaN：大小写不敏感（Double.Parse 的 Learn 页：.NET Core 3.0 起），只在允许 NaN 的字段上接受。
// - Infinity 与溢出成无穷的写法在这里直接拒绝：所有官方调用都带有限上限，无穷一定超限，结果与官方相同（整行丢弃）。
//   官方的 "Infinity" 符号本身是合法写法（InvariantCulture 的 PositiveInfinitySymbol），只是随后被上限拒绝。
//
// 未核实：.NET 源码（Number.Parsing.cs）没有取到（三次抓取失败）。以下几条是按 Learn 的描述推断的：
// 千分位只在整数部分、不校验分组大小（"1,,000" 与 "1,000," 这里接受）；"-NaN"、"+NaN" 这里不接受；
// 1e 这类指数无数字的写法这里拒绝。夹具 ow-parse-limits.osu 的 SliderMultiplier:0,3 与官方实跑一致（得 3）。

/** Parsing.MAX_PARSE_VALUE = int.MaxValue（Parsing.cs:16）：ParseInt / ParseDouble 的默认 parseLimit。 */
export const MAX_PARSE_VALUE = 2147483647

/** Parsing.MAX_COORDINATE_VALUE（Parsing.cs:14）：坐标、滑条长度、滑条顶点的上限。 */
export const MAX_COORDINATE_VALUE = 131072

/**
 * Parsing.ParseFloat 的默认 parseLimit 是 `(float)MAX_PARSE_VALUE`（Parsing.cs:18）。float 舍入后是 2^31，
 * 超限的判断在 float 值上做，所以这个上限按 2147483648（含端点）计，比 MAX_PARSE_VALUE 略宽。
 */
export const FLOAT_MAX_PARSE_VALUE = Math.fround(MAX_PARSE_VALUE)

const INTEGER_RE = /^[\t\n\v\f\r ]*([+-]?)([0-9]+)[\t\n\v\f\r ]*$/
const REAL_RE = /^[\t\n\v\f\r ]*([+-]?)([0-9][0-9,]*(?:\.[0-9]*)?|\.[0-9]+)(?:[eE]([+-]?[0-9]+))?[\t\n\v\f\r ]*$/
const NAN_RE = /^[\t\n\v\f\r ]*nan[\t\n\v\f\r ]*$/i

/** int.Parse / int.TryParse（NumberStyles.Integer）：值在 int32 之内返回整数，写法或范围不合法返回 null。 */
function integerOrNull(input: string): number | null {
  if (typeof input !== 'string') return null
  const m = INTEGER_RE.exec(input)
  if (m === null) return null
  const magnitude = Number(m[2])
  const value = m[1] === '-' ? -magnitude : magnitude
  if (value < -2147483648 || value > 2147483647) return null
  return value === 0 ? 0 : value // int 没有负零
}

/** 去掉千分位后的实数；NaN 符号单独返回 NaN，由调用方决定允不允许。写法不合法直接抛错。 */
function realOrNaN(input: string): number {
  if (typeof input !== 'string') throw new TypeError('missing numeric field')
  if (NAN_RE.test(input)) return Number.NaN
  const m = REAL_RE.exec(input)
  if (m === null) throw new Error(`invalid number: "${input}"`)
  const exponent = m[3] === undefined ? '' : `e${m[3]}`
  return Number(`${m[1]}${m[2].replace(/,/g, '')}${exponent}`)
}

/** 比较 ±limit（含端点）；NaN 只在 allowNaN 时放行。 */
function checkRange(value: number, limit: number, input: string, allowNaN: boolean): number {
  if (Number.isNaN(value)) {
    if (allowNaN) return value
    throw new Error(`NaN not allowed: "${input}"`)
  }
  if (value < -limit) throw new RangeError(`value too low: "${input}"`)
  if (value > limit) throw new RangeError(`value too high: "${input}"`)
  return value
}

/** Parsing.ParseInt（Parsing.cs:42-50）：int.Parse，再按 ±parseLimit 检查。int.MinValue 因超过 -int.MaxValue 而被拒绝。 */
export function officialParseInt(input: string, parseLimit = MAX_PARSE_VALUE): number {
  const value = integerOrNull(input)
  if (value === null) throw new Error(`invalid integer: "${String(input)}"`)
  if (value < -parseLimit) throw new RangeError(`int too low: "${input}"`)
  if (value > parseLimit) throw new RangeError(`int too high: "${input}"`)
  return value
}

/** int.TryParse（NumberStyles.Integer）：失败返回 null、不抛错，用于逐项解析（Bookmarks、节点音效、Combo 序号）。 */
export function officialTryParseInt(input: string): number | null {
  return integerOrNull(input)
}

/** byte.Parse（NumberStyles.Integer）：只接受 0–255，越界抛错（颜色分量，官方 LegacyDecoder.cs:115-116）。 */
export function officialParseByte(input: string): number {
  const value = integerOrNull(input)
  if (value === null || value < 0 || value > 255) throw new RangeError(`invalid byte: "${String(input)}"`)
  return value
}

/** Parsing.ParseDouble（Parsing.cs:30-40）：double.Parse，再按 ±parseLimit 检查；allowNaN 为假时拒绝 NaN。 */
export function officialParseDouble(input: string, parseLimit = MAX_PARSE_VALUE, allowNaN = false): number {
  return checkRange(realOrNaN(input), parseLimit, input, allowNaN)
}

/**
 * Parsing.ParseFloat（Parsing.cs:18-28）：float.Parse，超限判断在 float32 值上做（先 Math.fround 再比较）。
 * 返回双精度，不做 float32 舍入：故事板的 float 字段仍按双精度存（D370 只登记谱面字段，见 seg2 rules.txt 的 D6）。
 * 谱面里存成 float 的字段改用 officialParseSingle。
 */
export function officialParseFloat(input: string, parseLimit = FLOAT_MAX_PARSE_VALUE, allowNaN = false): number {
  const value = realOrNaN(input)
  checkRange(Math.fround(value), parseLimit, input, allowNaN)
  return value
}

/** 存进官方 float 字段的谱面值（Beatmap.cs:125 StackLeniency、BeatmapDifficulty.cs:16-19 四个难度值）：先解析，再 float 舍入（D370）。 */
export function officialParseSingle(input: string, parseLimit = FLOAT_MAX_PARSE_VALUE, allowNaN = false): number {
  return Math.fround(officialParseFloat(input, parseLimit, allowNaN))
}

/**
 * 物件与滑条顶点的坐标分量（ConvertHitObjectParser.cs:58-59、:342-344）：两个分量各用 ParseFloat(…, MAX_COORDINATE_VALUE)。
 * keepFloat 为真（v128 起）时是 Vector2 的 float 分量（D370，先 float 舍入）；否则是 (int)ParseFloat，C# 的 (int) 对 float 截断向零。
 */
export function officialParseCoordinate(input: string, keepFloat: boolean, parseLimit = MAX_COORDINATE_VALUE): number {
  const value = officialParseFloat(input, parseLimit)
  return keepFloat ? Math.fround(value) : Math.trunc(Math.fround(value))
}

/**
 * 物件位置的一个分量（`git show 2026.1117.0-lazer:osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs` 的 57-62 行，#10 A10）：
 * ParseFloat(…, MAX_COORDINATE_VALUE) 之后先 Math.Clamp(…, 0, 512)，再按 keepFloat（v128 起）决定是否 (int) 截断。
 * 只用于物件位置；滑条路径顶点不夹（officialParseCoordinate）。
 */
export function officialParseHitObjectCoordinate(input: string, keepFloat: boolean): number {
  const value = Math.fround(officialParseFloat(input, MAX_COORDINATE_VALUE))
  // .NET Math.Clamp(float, min, max)：value < min 取 min，value > max 取 max，否则原值（不用 Math.max / Math.min，保持比较语义一致）。
  const clamped = value < 0 ? 0 : value > 512 ? 512 : value
  return keepFloat ? clamped : Math.trunc(clamped)
}

/** 官方 LegacyEventType 的名字，顺序即数值 0..6（osu.Game/Beatmaps/Legacy/LegacyEventType.cs:8-14）。 */
const LEGACY_EVENT_NAMES: readonly string[] = ['Background', 'Video', 'Break', 'Colour', 'Sprite', 'Sample', 'Animation']

/**
 * Enum.TryParse(split[0], out LegacyEventType type)（LegacyBeatmapDecoder.cs:441、LegacyStoryboardDecoder.cs:116）。
 * 名字区分大小写；前后空白剥掉（MS Learn Enum.TryParse 的 Remarks：值、名字、逗号前后都可以有空白）。
 * 数字形式按 int32 解析（同 int.TryParse 的 NumberStyles.Integer），超出 int32 或匹配不到返回 null。
 * 数字形式的正号写法依据：按 int32 的写法推断，未直接核对 Enum 的源码（seg2 rules.txt H1）。
 */
export function officialParseEventType(input: string): number | null {
  const trimmed = input.replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, '')
  const index = LEGACY_EVENT_NAMES.indexOf(trimmed)
  if (index >= 0) return index
  return officialTryParseInt(trimmed)
}
