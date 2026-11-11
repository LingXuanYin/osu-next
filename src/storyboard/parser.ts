// 故事板文本 → `Storyboard` 模型。移植自 ppy/osu 的
// `osu.Game/Beatmaps/Formats/LegacyStoryboardDecoder.cs`（参照点 pinned-b11b274d）。
//
// **不复用 `beatmap/parser.ts` 的分节器**：那份分节器每行都 `trimEnd()` 且把 `[Events]` 段
// 的具体命令行直接丢给 `handleEvent`（只提取 Background/Video/Break，从不保留整行），
// 而故事板命令行的**行首空白就是命令层级**（0 层 = Sprite/Animation 声明，1 层 = 直接挂在
// 精灵上的命令，2 层 = 挂在 L/T 分组里的命令）——所以这里的分节提取专门写一份，逐行只做
// "剥注释、剥行尾空白、丢空行"，**绝不剥行首空白**。
//
// **触发组（`T`）故意不建模**：只消费掉它和它名下的命令行（不报错、不写进任何数据结构），
// 36 号票范围明确排除——官方自己也只解析不触发。

import type {
  AnimationLoopType,
  Colour,
  Command,
  CommandGroup,
  LoopGroup,
  Storyboard,
  StoryboardElement,
  StoryboardLayer,
  StoryboardOrigin,
  StoryboardSample,
  StoryboardSprite,
  StoryboardVideo,
  Vec2,
} from './types.ts'
import { spriteLifetimeStart } from './evaluate.ts'
import { spriteHasCommands } from './storyboardQueries.ts'
import { isVideoPath } from '../beatmap/videoExtensions.ts'
import { MAX_COORDINATE_VALUE, officialParseDouble, officialParseEventType, officialParseFloat, officialParseInt, officialTryParseInt } from '../beatmap/legacyNumber.ts'

/** 命令行挂靠的元素：精灵与视频都有 `commands` 与 `loops`（官方 `StoryboardVideo` 继承自 `StoryboardSprite`，`StoryboardVideo.cs:10`）。 */
type CommandHost = StoryboardSprite | StoryboardVideo

function emptyCommandGroup(): CommandGroup {
  return { x: [], y: [], scale: [], vectorScale: [], rotation: [], colour: [], alpha: [], additive: [], flipH: [], flipV: [] }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function splitLines(text: string): string[] {
  return stripBom(text).split(/\r\n|\r|\n/)
}

/** 官方 `LegacyStoryLayer`（`osu.Game/Beatmaps/Legacy/LegacyStoryLayer.cs`）声明顺序，
 *  数值别名与名字别名共用一份表。 */
const KNOWN_LAYER_NAMES = ['Background', 'Fail', 'Pass', 'Foreground', 'Overlay', 'Video']
/** 对应 `Storyboard()` 构造函数里写死的深度：Video 最靠后，Foreground 最靠前（Overlay 除外，
 *  它比 Foreground 还靠前，用 int 最小值——JS 没有那个量级的必要，给一个足够小的负数即可，
 *  唯一要求是比任何自定义图层的负深度都更小。 */
const KNOWN_LAYER_DEPTHS: Record<string, number> = { Video: 4, Background: 3, Fail: 2, Pass: 1, Foreground: 0, Overlay: -1_000_000 }
const KNOWN_LAYER_VISIBILITY: Record<string, { visibleWhenPassing: boolean; visibleWhenFailing: boolean }> = {
  Fail: { visibleWhenPassing: false, visibleWhenFailing: true },
  Pass: { visibleWhenPassing: true, visibleWhenFailing: false },
}

/** 官方 `LegacyOrigins` 声明顺序（LegacyOrigins.cs:8-17），下标即枚举数值。`Custom`（6）在 `parseOrigin` 的 switch 里落到 default。 */
const LEGACY_ORIGIN_NAMES: readonly (StoryboardOrigin | 'Custom')[] = [
  'TopLeft',
  'Centre',
  'CentreLeft',
  'TopRight',
  'BottomCentre',
  'TopCentre',
  'Custom',
  'CentreRight',
  'BottomLeft',
  'BottomRight',
]

/** 官方 `LegacyDecoder.LATEST_VERSION`（LegacyDecoder.cs:21）：没有头行的 .osu 与 .osb 解码器取它（LegacyStoryboardDecoder.cs:37-38）。 */
const LATEST_FORMAT_VERSION = 14

/** .NET `Math.Round(double)` 的默认舍入：MidpointRounding.ToEven（中点舍入到偶数）。JS 的 Math.round 在中点上向 +∞ 舍入，两者不同。 */
function roundHalfToEven(value: number): number {
  const floor = Math.floor(value)
  const fraction = value - floor
  if (fraction < 0.5) return floor
  if (fraction > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** `Enum.Parse` 的首尾空白（Learn Enum.Parse Remarks：名字、数字与逗号前后可以有空白）。字符集与 legacyNumber.ts 的数字空白一致；Learn 没有列字符集，这一点未核源码。 */
const ENUM_EDGE_WHITESPACE = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g

/** 故事板字段里不会出现逗号：行先 `split(',')` 再取字段，所以 `Enum.Parse` 的逗号组合写法走不到这里。 */
function enumToken(token: string): string {
  return token.replace(ENUM_EDGE_WHITESPACE, '')
}

/**
 * 官方 `parseLayer`（LegacyStoryboardDecoder.cs:344）：`Enum.Parse<LegacyStoryLayer>(value).ToString()`。
 * 名字区分大小写；数字形式收任何 int32——枚举里没有的数字，ToString 得到的十进制串就是图层名（自定义图层，`Storyboard.GetLayer` 照常建）。
 * 认不出抛错，由 `parseEventLinesInto` 的逐行 catch 整行丢掉（LegacyDecoder.cs:66-73）。
 */
function parseLayerName(token: string): string {
  const value = enumToken(token)
  if (KNOWN_LAYER_NAMES.includes(value)) return value
  const numeric = officialTryParseInt(value)
  if (numeric === null) throw new Error(`storyboard: unknown layer name "${token}"`)
  return numeric >= 0 && numeric < KNOWN_LAYER_NAMES.length ? KNOWN_LAYER_NAMES[numeric] : String(numeric)
}

/**
 * 官方 `parseOrigin`（LegacyStoryboardDecoder.cs:346-382）：`Enum.Parse<LegacyOrigins>` 后走 switch。
 * 名字区分大小写；数字形式收任何 int32；`Custom` 与 switch 的 default（枚举外的数字）都落到 TopLeft。
 * 认不出抛错（:348 的 Enum.Parse 在这里抛），整行丢掉。
 */
function parseOrigin(token: string): StoryboardOrigin {
  const value = enumToken(token)
  let index = LEGACY_ORIGIN_NAMES.findIndex((name) => name === value)
  if (index < 0) {
    const numeric = officialTryParseInt(value)
    if (numeric === null) throw new Error(`storyboard: unknown origin "${token}"`)
    index = numeric
  }
  const name = index >= 0 && index < LEGACY_ORIGIN_NAMES.length ? LEGACY_ORIGIN_NAMES[index] : 'Custom'
  return name === 'Custom' ? 'TopLeft' : name
}

/**
 * 官方 `parseAnimationLoopType`（LegacyStoryboardDecoder.cs:384-388）：`Enum.Parse<AnimationLoopType>`，再用 `Enum.IsDefined` 判断，
 * 枚举外的数字落到 LoopForever。名字区分大小写；认不出抛错，整行丢掉。
 */
function parseAnimationLoopType(token: string): AnimationLoopType {
  const value = enumToken(token)
  if (value === 'LoopForever' || value === 'LoopOnce') return value
  const numeric = officialTryParseInt(value)
  if (numeric === null) throw new Error(`storyboard: unknown loop type "${token}"`)
  return numeric === 1 ? 'LoopOnce' : 'LoopForever' // LoopForever = 0、LoopOnce = 1（StoryboardAnimation.cs:29-30）；其余数字落到 default
}

function cleanFilename(path: string): string {
  return path.replace(/\\\\/g, '\\').replace(/^"+|"+$/g, '').replace(/\\/g, '/')
}

/** 官方 `split[i]` 的索引访问（LegacyStoryboardDecoder.cs 各处）：字段不存在就抛错，由逐行 catch 丢掉这一行（LegacyDecoder.cs:66-73）。
 *  空串照常返回，是否合格交给调用方的数值解析。 */
function field(split: readonly string[], index: number): string {
  const token = split[index]
  if (token === undefined) throw new Error(`storyboard: missing field ${index}`)
  return token
}

/** osu.Game `Parsing.MAX_PARSE_VALUE` = `int.MaxValue`（`Parsing.cs:16`），`ParseInt` 的默认上限。 */
const PARSE_INT_LIMIT = 2147483647

/** 官方 `Parsing.ParseInt(split[1])`（`LegacyStoryboardDecoder.cs:139`），只给 Video 偏移用。
 *  `int.Parse(input, CultureInfo.InvariantCulture)`（`Parsing.cs:44`）的默认样式是 NumberStyles.Integer：
 *  允许首尾空白与正负号，不允许小数点、科学计数法、千分位。之后 `Parsing.cs:46-47` 再查 ±PARSE_INT_LIMIT（两侧对称）。
 *  不合格就抛错，由 `parseEventLinesInto` 的逐行 catch 丢掉这一行（官方 `LegacyDecoder.cs:66-72` 同样逐行丢弃）。
 *  故事板的其余数字字段也已改用 `legacyNumber.ts` 的官方解析（D368），见 `applyCommandLine` 与 `parseEventLinesInto`。 */
function parseVideoOffset(token: string | undefined): number {
  // 空白只剥 .NET NumberStyles.Integer 认的那一组：U+0009–U+000D 与 U+0020（MS Learn，NumberStyles.AllowLeadingWhite 条目）。
  // 不用 JS 的 trim()：它还会剥 NBSP（U+00A0）等字符，.NET 会把这样的串判成非法。
  const trimmed = (token ?? '').replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, '')
  if (!/^[+-]?\d+$/.test(trimmed)) throw new Error(`Video offset is not an integer: "${token ?? ''}"`)
  const value = Number(trimmed)
  if (Math.abs(value) > PARSE_INT_LIMIT) throw new Error(`Video offset is outside ±${PARSE_INT_LIMIT}: "${trimmed}"`)
  return value === 0 ? 0 : value // "-0" 归一成 0，官方 int 没有负零
}

/**
 * 官方 `LegacyStoryboardDecoder.handleGeneral`（`LegacyStoryboardDecoder.cs:80-86`）：只读 `[General]` 段里的 `UseSkinSprites` 行，值恰为 `1` 才为真。
 * 同一份文本里出现多行取最后一行；没有这一行返回 `null`（交给调用方保留先前读到的值）。
 */
function readUseSkinSprites(text: string): boolean | null {
  let inGeneral = false
  let result: boolean | null = null
  for (const rawLine of splitLines(text)) {
    const line = rawLine.trim()
    if (line.startsWith('[') && line.endsWith(']')) {
      inGeneral = line.slice(1, -1) === 'General'
      continue
    }
    if (!inGeneral) continue
    const idx = line.indexOf(':')
    if (idx >= 0 && line.slice(0, idx).trim() === 'UseSkinSprites') result = line.slice(idx + 1).trim() === '1'
  }
  return result
}

// ---------------------------------------------------------------------------
// 分节提取：只从原始文本里拿出 [Events] 段与 [Variables] 段的**原始行**（行首空白原样保留）。
// ---------------------------------------------------------------------------

interface RawSections {
  eventLines: string[]
  variables: Map<string, string>
}

function extractSections(text: string): RawSections {
  const eventLines: string[] = []
  const variables = new Map<string, string>()
  let section: 'events' | 'variables' | 'other' = 'other'

  for (const rawLine of splitLines(text)) {
    const trimmedBoth = rawLine.trim()
    if (trimmedBoth.startsWith('[') && trimmedBoth.endsWith(']')) {
      const name = trimmedBoth.slice(1, -1)
      section = name === 'Events' ? 'events' : name === 'Variables' ? 'variables' : 'other'
      continue
    }

    if (section === 'events') {
      // 只剥行尾空白（含 \r 残留）——行首空白就是命令层级，绝不能剥。
      const withoutTrailing = rawLine.replace(/[ \t]+$/, '')
      const startTrimmed = withoutTrailing.replace(/^[ \t]+/, '')
      if (startTrimmed.length === 0 || startTrimmed.startsWith('//')) continue
      eventLines.push(withoutTrailing)
    } else if (section === 'variables') {
      if (trimmedBoth.length === 0 || trimmedBoth.startsWith('//')) continue
      const eq = trimmedBoth.indexOf('=')
      if (eq < 0) continue
      variables.set(trimmedBoth.slice(0, eq), trimmedBoth.slice(eq + 1))
    }
  }

  return { eventLines, variables }
}

/** 对齐官方 `decodeVariables`：反复替换直到没有 `$` 或者一轮替换毫无变化（避免变量互相引用时死循环）。 */
function decodeVariables(line: string, variables: ReadonlyMap<string, string>): string {
  let current = line
  while (current.includes('$')) {
    let replaced = current
    for (const [key, value] of variables) replaced = replaced.split(key).join(value)
    if (replaced === current) break
    current = replaced
  }
  return current
}

/** 一行的缩进深度：官方按空格或下划线计数（`_` 是历史遗留写法，一些老编辑器用它避免行首空白
 *  被工具吃掉）。 */
function indentDepth(line: string): number {
  let depth = 0
  while (depth < line.length && (line[depth] === ' ' || line[depth] === '_')) depth++
  return depth
}

// ---------------------------------------------------------------------------
// 图层容器
// ---------------------------------------------------------------------------

class LayerRegistry {
  private readonly layers = new Map<string, StoryboardLayer>()
  private minimumDepth = 0

  get(name: string): StoryboardLayer {
    let layer = this.layers.get(name)
    if (!layer) {
      const depth = name in KNOWN_LAYER_DEPTHS ? KNOWN_LAYER_DEPTHS[name] : --this.minimumDepth
      const visibility = KNOWN_LAYER_VISIBILITY[name] ?? { visibleWhenPassing: true, visibleWhenFailing: true }
      layer = { name, depth, visibleWhenPassing: visibility.visibleWhenPassing, visibleWhenFailing: visibility.visibleWhenFailing, elements: [] }
      this.layers.set(name, layer)
    }
    return layer
  }

  all(): StoryboardLayer[] {
    return [...this.layers.values()]
  }
}

// ---------------------------------------------------------------------------
// 命令解析（depth >= 1 的行）
// ---------------------------------------------------------------------------

function addNumberCommand(list: Command<number>[], easing: number, startTime: number, endTime: number, startValue: number, endValue: number): void {
  list.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue, endValue })
}

/** 解析一条命令行（已去掉缩进）。`group` 为 `null` 表示这行落在一个被忽略的触发组里——
 *  照官方语义"整行仍然合法，只是没有地方可挂"，因此不抛错，直接吃掉。 */
function applyCommandLine(group: CommandGroup | null, split: string[]): void {
  const type = split[0]

  if (type === 'L' || type === 'T') return // 这两种在上一层（parseEvents）处理，走不到这里
  if (!group) return

  // 官方 :227 `if (string.IsNullOrEmpty(split[3])) split[3] = split[2];`：split[3] 不存在是索引越界（抛错），空串退化成开始时间。
  const easing = officialParseInt(field(split, 1))
  const startTime = officialParseDouble(field(split, 2))
  const endTime = split[3] === '' ? startTime : officialParseDouble(field(split, 3))

  switch (type) {
    case 'F': {
      const startValue = officialParseFloat(field(split, 4))
      const endValue = split.length > 5 ? officialParseFloat(split[5]) : startValue
      addNumberCommand(group.alpha, easing, startTime, endTime, startValue, endValue)
      break
    }
    case 'S': {
      const startValue = officialParseFloat(field(split, 4))
      const endValue = split.length > 5 ? officialParseFloat(split[5]) : startValue
      addNumberCommand(group.scale, easing, startTime, endTime, startValue, endValue)
      break
    }
    case 'V': {
      const startX = officialParseFloat(field(split, 4))
      const startY = officialParseFloat(field(split, 5))
      const endX = split.length > 6 ? officialParseFloat(split[6]) : startX
      const endY = split.length > 7 ? officialParseFloat(split[7]) : startY
      group.vectorScale.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue: { x: startX, y: startY }, endValue: { x: endX, y: endY } })
      break
    }
    case 'R': {
      const startRad = officialParseFloat(field(split, 4))
      const endRad = split.length > 5 ? officialParseFloat(split[5]) : startRad
      // 官方在解析时就把弧度转成角度（`float.RadiansToDegrees`），求值层不再关心单位。
      addNumberCommand(group.rotation, easing, startTime, endTime, (startRad * 180) / Math.PI, (endRad * 180) / Math.PI)
      break
    }
    case 'M': {
      const startX = officialParseFloat(field(split, 4))
      const startY = officialParseFloat(field(split, 5))
      const endX = split.length > 6 ? officialParseFloat(split[6]) : startX
      const endY = split.length > 7 ? officialParseFloat(split[7]) : startY
      addNumberCommand(group.x, easing, startTime, endTime, startX, endX)
      addNumberCommand(group.y, easing, startTime, endTime, startY, endY)
      break
    }
    case 'MX': {
      const startValue = officialParseFloat(field(split, 4))
      const endValue = split.length > 5 ? officialParseFloat(split[5]) : startValue
      addNumberCommand(group.x, easing, startTime, endTime, startValue, endValue)
      break
    }
    case 'MY': {
      const startValue = officialParseFloat(field(split, 4))
      const endValue = split.length > 5 ? officialParseFloat(split[5]) : startValue
      addNumberCommand(group.y, easing, startTime, endTime, startValue, endValue)
      break
    }
    case 'C': {
      const startR = officialParseFloat(field(split, 4))
      const startG = officialParseFloat(field(split, 5))
      const startB = officialParseFloat(field(split, 6))
      const endR = split.length > 7 ? officialParseFloat(split[7]) : startR
      const endG = split.length > 8 ? officialParseFloat(split[8]) : startG
      const endB = split.length > 9 ? officialParseFloat(split[9]) : startB
      const startValue: Colour = { r: startR, g: startG, b: startB }
      const endValue: Colour = { r: endR, g: endG, b: endB }
      group.colour.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue, endValue })
      break
    }
    case 'P': {
      const kind = field(split, 4)
      const instant = startTime === endTime
      if (kind === 'A') {
        group.additive.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue: true, endValue: instant })
      } else if (kind === 'H') {
        group.flipH.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue: true, endValue: instant })
      } else if (kind === 'V') {
        group.flipV.push({ easing, startTime, endTime: Math.max(startTime, endTime), startValue: true, endValue: instant })
      }
      break
    }
    default:
      // 未知命令类型——官方会抛 InvalidDataException 整行报废；本项目总函数原则，跳过即可。
      break
  }
}

/** 每一类命令列表求值都依赖"按 startTime 升序"，文件本身通常已经有序，但不能假设——
 *  用户手改过的谱面确实出现过乱序（同一坑 `beatmap/parser.ts` 也踩过）。 */
function sortCommandGroup(group: CommandGroup): void {
  const byStart = <T,>(a: Command<T>, b: Command<T>): number => a.startTime - b.startTime || a.endTime - b.endTime
  group.x.sort(byStart)
  group.y.sort(byStart)
  group.scale.sort(byStart)
  group.vectorScale.sort(byStart)
  group.rotation.sort(byStart)
  group.colour.sort(byStart)
  group.alpha.sort(byStart)
  group.additive.sort(byStart)
  group.flipH.sort(byStart)
  group.flipV.sort(byStart)
}

// ---------------------------------------------------------------------------
// 主解析循环
// ---------------------------------------------------------------------------

function parseEventLinesInto(lines: readonly string[], variables: ReadonlyMap<string, string>, layers: LayerRegistry, formatVersion: number, warn: (message: string) => void): void {
  let currentElement: CommandHost | null = null
  /** depth1 的 L/T 行会把它改成"当前命令要落进哪一组"；depth>=2 的命令行都往这里塞。
   *  `null` 代表"落进一个被忽略的触发组"。 */
  let currentGroup: CommandGroup | null = null

  for (const rawLine of lines) {
    try {
      const decoded = decodeVariables(rawLine, variables)
      const depth = indentDepth(decoded)
      const content = decoded.slice(depth)
      const split = content.split(',')

      if (depth === 0) {
        // 官方 LegacyStoryboardDecoder.cs:114 只清 storyboardSprite，不清 currentCommandsGroup（:199 只在深度 1 重置它）。
        currentElement = null
        // 官方 LegacyStoryboardDecoder.cs:116 的 Enum.TryParse(split[0], out LegacyEventType)：名字与数字两种写法都认，匹配不到就什么都不建。
        const type = officialParseEventType(split[0])

        if (type === 4) {
          // 官方 :156-162：layer、origin、path、x、y 都是必需字段（索引访问），坐标按 MAX_COORDINATE_VALUE 限制（:159-160）。
          // 图层名与原点都在建对象之前解析；图层本身在最后取（官方 :162 的 GetLayer 在对象建好之后），整行失败时不留下空图层。
          const layerName = parseLayerName(field(split, 1))
          const origin = parseOrigin(field(split, 2))
          const path = cleanFilename(field(split, 3))
          const x = officialParseFloat(field(split, 4), MAX_COORDINATE_VALUE)
          const y = officialParseFloat(field(split, 5), MAX_COORDINATE_VALUE)
          const sprite: StoryboardSprite = {
            kind: 'sprite',
            layer: layerName,
            origin,
            path,
            initialPosition: { x, y },
            commands: emptyCommandGroup(),
            loops: [],
            frameCount: 1,
            frameDelayMs: 0,
            loopType: 'LoopForever',
          }
          layers.get(layerName).elements.push(sprite)
          currentElement = sprite
        } else if (type === 6) {
          // 官方 :171-180：坐标 MAX_COORDINATE_VALUE；帧数 ParseInt（0 与负数照收，:173）；帧延迟 ParseDouble；
          // 版本 < 6 时按 :176-178 换算；循环类型 :180（认不出抛错，整行丢掉）。
          const layerName = parseLayerName(field(split, 1))
          const origin = parseOrigin(field(split, 2))
          const path = cleanFilename(field(split, 3))
          const x = officialParseFloat(field(split, 4), MAX_COORDINATE_VALUE)
          const y = officialParseFloat(field(split, 5), MAX_COORDINATE_VALUE)
          const frameCount = officialParseInt(field(split, 6))
          let frameDelayMs = officialParseDouble(field(split, 7))
          if (formatVersion < 6) frameDelayMs = roundHalfToEven(0.015 * frameDelayMs) * 1.186 * Math.fround(1000 / 60)
          const loopType = split.length > 8 ? parseAnimationLoopType(split[8]) : 'LoopForever'
          const sprite: StoryboardSprite = {
            kind: 'animation',
            layer: layerName,
            origin,
            path,
            initialPosition: { x, y },
            commands: emptyCommandGroup(),
            loops: [],
            frameCount,
            frameDelayMs,
            loopType,
          }
          layers.get(layerName).elements.push(sprite)
          currentElement = sprite
        } else if (type === 1) {
          // 官方 LegacyStoryboardDecoder.cs:137-151。偏移按官方 Parsing.ParseInt 读（:139，见 parseVideoOffset），不加 24 ms。
          // 偏移不合格时 parseVideoOffset 抛错，整行由逐行 catch 丢掉（官方 LegacyDecoder.cs:66-72 同样逐行丢弃）。
          // 扩展名不在白名单时整行丢弃（:147-148）。depth 0 行开头已把 currentElement 清成 null（官方 :114），
          // 所以后面的命令行没有地方挂，照官方落空。
          const offset = parseVideoOffset(split[1])
          const path = cleanFilename(field(split, 2))
          if (isVideoPath(path)) {
            const video: StoryboardVideo = { kind: 'video', startTime: offset, path, commands: emptyCommandGroup(), loops: [] }
            layers.get('Video').elements.push(video)
            currentElement = video
          }
        } else if (type === 5) {
          // 官方 :188-192：time、layer、path 必需；音量 ParseFloat（缺省 100），存 (int)volume，C# 截断向零。
          const time = officialParseDouble(field(split, 1))
          const layerName = parseLayerName(field(split, 2))
          const sample: StoryboardSample = {
            kind: 'sample',
            layer: layerName,
            time,
            path: cleanFilename(field(split, 3)),
            volume: split.length > 4 ? Math.trunc(Math.fround(officialParseFloat(split[4]))) : 100,
          }
          layers.get(layerName).elements.push(sample)
        }
        // Background(0)/Break(2)/Colour(3)：不在本票范围——背景/断点已由 `beatmap/parser.ts` 处理，
        // Colour(3) 是极少使用的皮肤配色覆盖事件，不影响可播放性。Video(1) 在上面的分支里建成 `StoryboardVideo` 元素（37b 段 A）。
        continue
      }

      // depth >= 1：命令行。
      if (depth < 2) currentGroup = currentElement?.commands ?? null

      const commandType = split[0]
      if (commandType === 'L') {
        // 官方 :219-220：ParseDouble(split[1])、ParseInt(split[2])；不合格抛错，currentGroup 保持为元素自身（:199）。
        const loopStartTime = officialParseDouble(field(split, 1))
        const repeatCount = officialParseInt(field(split, 2))
        const loop: LoopGroup = { loopStartTime, totalIterations: Math.max(1, repeatCount), commands: emptyCommandGroup() }
        currentElement?.loops.push(loop)
        currentGroup = loop.commands
      } else if (commandType === 'T') {
        // 触发组：官方 :207-212 的字段解析照做（split[1] 必需，split[2..4] 存在时按数解析，不合格抛错）。
        // 合法的触发组：显式忽略——消费掉这一行与它名下的嵌套命令行，不建模（文件头说明）。
        // 不合格的触发组抛错，currentGroup 保持为元素自身（官方 :199，子命令挂回精灵）。
        if (split.length < 2) throw new Error('storyboard: trigger line without a name')
        if (split.length > 2) officialParseDouble(split[2])
        if (split.length > 3) officialParseDouble(split[3])
        if (split.length > 4) officialParseInt(split[4])
        currentGroup = null
      } else {
        applyCommandLine(currentGroup, split)
      }
    } catch (error) {
      warn(`storyboard: failed to process event line "${rawLine}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export interface ParseStoryboardOptions {
  onWarning?: (message: string) => void
  /**
   * 谱面的 .osu 格式版本，官方 `LegacyStoryboardDecoder.FormatVersion`：取自 .osu 的头行，没有头行时为 14（LegacyDecoder.cs:21）。
   * `.osb` 与 `.osu` 共用这一个版本（WorkingBeatmapCache.cs:302、:322）。版本 < 6 时动画帧延迟按官方换算（:176-178）。缺省按 14 处理，不换算。
   */
  formatVersion?: number
}

/**
 * 解析一份故事板：`osuText` 是 `.osu` 全文（取其 `[Events]`/`[Variables]` 段），
 * `osbText` 是配套 `.osb`（可能为 `null`——没有独立 storyboard 文件、只有内联事件）。
 * 两者按官方顺序合并解析（先 `.osu` 内联事件，再 `.osb`），共用同一份图层与变量表——
 * 这样 `.osb` 里的命令可以接着 `.osu` 里同名精灵？不能：官方每个 Sprite/Animation 事件
 * 各自独立（没有跨文件合并同一个精灵的机制），这里的"共用图层"只是保证两边的元素画进
 * 同一批图层、深度排序一致，不代表元素本身有任何关联。
 */
export function parseStoryboard(osuText: string, osbText: string | null, options: ParseStoryboardOptions = {}): Storyboard {
  const warn = options.onWarning ?? ((message: string) => console.warn(`[storyboard parser] ${message}`))
  const formatVersion = options.formatVersion ?? LATEST_FORMAT_VERSION
  const layers = new LayerRegistry()
  // 对齐官方 `Storyboard()` 构造函数：Video/Background/Fail/Pass/Foreground/Overlay 六个图层
  // 无论有没有元素落在里面都要存在（下游渲染器按图层枚举、不是按"有没有东西"枚举）。
  for (const name of ['Video', 'Background', 'Fail', 'Pass', 'Foreground', 'Overlay']) layers.get(name)
  // 37c：`.osu` 先、`.osb` 后，后读到的 `UseSkinSprites` 行覆盖先读到的（官方逐行 `storyboard.UseSkinSprites = pair.Value == "1"`）。
  let useSkinSprites = readUseSkinSprites(osuText) ?? false
  let widescreenStoryboard = false

  const osuSections = extractSections(osuText)
  // `.osu` 的 [General] 段可能带 WidescreenStoryboard——但那已经在 `beatmap/parser.ts` 里解析成
  // `beatmap.general.widescreenStoryboard` 了，调用方（`index.ts`）负责把它传进来，这里不重复扫。
  parseEventLinesInto(osuSections.eventLines, osuSections.variables, layers, formatVersion, warn)

  if (osbText) {
    const osbSections = extractSections(osbText)
    useSkinSprites = readUseSkinSprites(osbText) ?? useSkinSprites
    for (const rawLine of splitLines(osbText)) {
      const trimmed = rawLine.trim()
      if (trimmed.startsWith('WidescreenStoryboard')) {
        const idx = trimmed.indexOf(':')
        if (idx >= 0 && trimmed.slice(idx + 1).trim() === '1') widescreenStoryboard = true
      }
    }
    parseEventLinesInto(osbSections.eventLines, osbSections.variables, layers, formatVersion, warn)
  }

  const allLayers = layers.all()
  for (const layer of allLayers) {
    for (const element of layer.elements) {
      if (element.kind !== 'sample') {
        sortCommandGroup(element.commands)
        for (const loop of element.loops) sortCommandGroup(loop.commands)
      }
    }
  }

  // 官方 `Storyboard.LatestEventTime`（`Storyboard.cs:53-55`）：过滤 `StoryboardVideo` 元素，视频不算。
  let latestEventTime: number | null = null
  for (const layer of allLayers) {
    for (const element of layer.elements) {
      if (element.kind === 'video') continue
      const end = elementEndTime(element)
      if (end === null) continue
      if (latestEventTime === null || end > latestEventTime) latestEventTime = end
    }
  }

  // 官方 `Storyboard.EarliestEventTime`（`Storyboard.cs:40-42`）：所有图层元素里最早的 StartTime。
  // - 视频不算。官方过滤的是 `StoryboardVideo` 元素类型，不是图层名：`Sprite,Video,…` 这种显式放进 Video 图层的精灵，
  //   官方是普通 StoryboardSprite，会计入，本仓同样计入（按 kind 过滤，不按图层名过滤）。
  // - 精灵：官方 `StoryboardSprite.StartTime`，直接复用 `spriteLifetimeStart`（与 `evaluate.ts` 的求值共用一份）。
  //   没有任何命令的精灵：官方 `StartTime` 是 `double.MaxValue`（`StoryboardCommandGroup.cs:60`），这里同取 `Number.MAX_VALUE`。
  // - 采样：官方 `StoryboardSampleInfo.StartTime` 就是 `time`（`StoryboardSample.cs:17,28-34`）。
  let earliestEventTime: number | null = null
  for (const layer of allLayers) {
    for (const element of layer.elements) {
      if (element.kind === 'video') continue
      const start = element.kind === 'sample' ? element.time : spriteHasCommands(element) ? spriteLifetimeStart(element) : Number.MAX_VALUE
      if (earliestEventTime === null || start < earliestEventTime) earliestEventTime = start
    }
  }

  // 官方 `Storyboard.PrimaryVideo`（`Storyboard.cs:57`）只给编辑器用；游玩里 Video 层每个可画元素都建 drawable（`DrawableStoryboardLayer.cs`），
  // 所以这里不挑「主视频」，视频元素逐条留在 Video 层里。
  return { layers: allLayers, useSkinSprites, widescreenStoryboard, latestEventTime, earliestEventTime }
}

/** 单个元素的"结束时刻"——采样事件用自己的触发时刻当结束时刻（对齐官方
 *  `Storyboard.LatestEventTime` 文档："Sample events use their start time as end time"）。 */
function elementEndTime(element: StoryboardElement): number | null {
  if (element.kind === 'sample') return element.time
  let latest = element.commands.x.length === 0 ? null : Math.max(...element.commands.x.map((c) => c.endTime))
  const consider = (values: number[]): void => {
    if (values.length === 0) return
    const m = Math.max(...values)
    if (latest === null || m > latest) latest = m
  }
  consider(element.commands.y.map((c) => c.endTime))
  consider(element.commands.scale.map((c) => c.endTime))
  consider(element.commands.vectorScale.map((c) => c.endTime))
  consider(element.commands.rotation.map((c) => c.endTime))
  consider(element.commands.colour.map((c) => c.endTime))
  consider(element.commands.alpha.map((c) => c.endTime))
  consider(element.commands.additive.map((c) => c.endTime))
  consider(element.commands.flipH.map((c) => c.endTime))
  consider(element.commands.flipV.map((c) => c.endTime))
  for (const loop of element.loops) {
    // 对齐官方 `StoryboardSprite.EndTimeForDisplay`：`l.StartTime + l.Duration * l.TotalIterations`，
    // 其中 `l.StartTime = loopStartTime + 循环体内最早的相对开始时间`（不是单纯的 `loopStartTime`）、
    // `l.Duration = 循环体内最晚相对结束时间 - 最早相对开始时间`。循环体第一条命令不是从相对时间 0
    // 开始时（比如淡入延迟 200ms 才起步的循环），省略这个偏移会让算出的收尾时间系统性偏晚。
    const loopLocalStart = groupLocalStart(loop.commands)
    const loopLocalEnd = groupLocalEnd(loop.commands)
    if (loopLocalStart === null || loopLocalEnd === null) continue
    const loopStart = loop.loopStartTime + loopLocalStart
    const duration = loopLocalEnd - loopLocalStart
    const end = loopStart + duration * loop.totalIterations
    if (latest === null || end > latest) latest = end
  }
  return latest
}

function groupLocalStart(group: CommandGroup): number | null {
  let earliest: number | null = null
  const consider = (values: number[]): void => {
    if (values.length === 0) return
    const m = Math.min(...values)
    if (earliest === null || m < earliest) earliest = m
  }
  consider(group.x.map((c) => c.startTime))
  consider(group.y.map((c) => c.startTime))
  consider(group.scale.map((c) => c.startTime))
  consider(group.vectorScale.map((c) => c.startTime))
  consider(group.rotation.map((c) => c.startTime))
  consider(group.colour.map((c) => c.startTime))
  consider(group.alpha.map((c) => c.startTime))
  consider(group.additive.map((c) => c.startTime))
  consider(group.flipH.map((c) => c.startTime))
  consider(group.flipV.map((c) => c.startTime))
  return earliest
}

function groupLocalEnd(group: CommandGroup): number | null {
  let latest: number | null = null
  const consider = (values: number[]): void => {
    if (values.length === 0) return
    const m = Math.max(...values)
    if (latest === null || m > latest) latest = m
  }
  consider(group.x.map((c) => c.endTime))
  consider(group.y.map((c) => c.endTime))
  consider(group.scale.map((c) => c.endTime))
  consider(group.vectorScale.map((c) => c.endTime))
  consider(group.rotation.map((c) => c.endTime))
  consider(group.colour.map((c) => c.endTime))
  consider(group.alpha.map((c) => c.endTime))
  consider(group.additive.map((c) => c.endTime))
  consider(group.flipH.map((c) => c.endTime))
  consider(group.flipV.map((c) => c.endTime))
  return latest
}
