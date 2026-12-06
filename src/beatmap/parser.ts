// 唯一的 `.osu` 解码器：原始文本字节 → 结构化谱面数据。移植自 ppy/osu 的
// osu.Game/Beatmaps/Formats/{Decoder,LegacyDecoder,LegacyBeatmapDecoder}.cs 与
// osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs。参照点 b11b274d。
//
// **必须是总函数**：任何一行解析失败只跳过那一行（对齐官方 LegacyDecoder.ParseStreamInto 的
// per-line try/catch + Logger.Log，这里用 console.warn），永不让整个文件的解析失败拖垮调用方；
// 即使输入完全是空字符串或垃圾内容，parseBeatmap 也只返回一份带默认值的 Beatmap，不抛异常。
//
// **非时间序输入的显式选择**：`hitObjects` 在解析完毕后按 startTime 做**稳定排序**（对齐官方
// `HitObjects = HitObjects.OrderBy(h => h.StartTime).ToList()`，注释明确"排序库是稳定的，
// mania 难度计算依赖同一时刻多个物件的原始解析顺序"，因此用稳定排序而不是任意排序）。
// `timingPoints`/`controlPoints` 则完全不需要这个问题——它们从一开始就存进 ControlPointInfo，
// 而 ControlPointInfo 的分组存储天生按时间排序插入（见 controlPoints.ts），文件里控制点写乱序
// 不会有任何影响，这是"选排序"这条路径在架构上更彻底的版本，不是巧合。
//
// **两阶段结构**：Phase 1 逐行喂进各 section 的 handle* 函数，边读边把控制点塞进 ControlPointInfo、
// 把物件先转成"样本信息未决"的中间形态（bankSpecified 未解析）；Phase 2 在读完全部行之后跑
// postProcessBreaks（断点后强制新连击）与样本解析（对齐官方 applyDefaults/applySamples 的顺序：
// 官方也是全文件读完后才统一跑这两步，为的是不管 [TimingPoints] 和 [HitObjects] 谁先谁后都能拿到
// 完整的控制点信息）。

import type {
  Beatmap,
  BreakPeriod,
  ComboColour,
  CountdownType,
  DifficultySection,
  EditorSection,
  GeneralSection,
  HitObject,
  HitSample,
  MetadataSection,
  ManiaHold,
  RulesetId,
  SampleBankName,
  Slider,
  Spinner,
} from './types.ts'
import { ControlPointInfo, type ControlPoint } from './controlPoints.ts'
import { computeSliderGeometry, parseSliderPath, type PathControlPoint } from './sliderPath.ts'
import { isVideoPath } from './videoExtensions.ts'
import {
  MAX_COORDINATE_VALUE,
  MAX_PARSE_VALUE,
  officialParseByte,
  officialParseHitObjectCoordinate,
  officialParseDouble,
  officialParseEventType,
  officialParseInt,
  officialParseSingle,
  officialTryParseInt,
} from './legacyNumber.ts'

const LATEST_VERSION = 14
const FIRST_LAZER_VERSION = 128
/** 旧版本（<5）的谱面需要额外加 24ms 修正客户端引入的计时偏差。 */
const EARLY_VERSION_TIMING_OFFSET = 24
/** 采样控制点查询的容差，抵消取整/精度误差；对齐官方 CONTROL_POINT_LENIENCY。 */
const CONTROL_POINT_LENIENCY = 5
const MAX_MANIA_KEY_COUNT = 18

const HIT_OBJECT_CIRCLE = 1
const HIT_OBJECT_SLIDER = 1 << 1
const HIT_OBJECT_NEW_COMBO = 1 << 2
const HIT_OBJECT_SPINNER = 1 << 3
const HIT_OBJECT_COMBO_OFFSET = (1 << 4) | (1 << 5) | (1 << 6)
const HIT_OBJECT_HOLD = 1 << 7

const SOUND_NORMAL = 1
const SOUND_WHISTLE = 2
const SOUND_FINISH = 4
const SOUND_CLAP = 8

export interface ParseBeatmapOptions {
  /** 对齐官方 LegacyBeatmapDecoder.ApplyOffsets：测试期常关掉，好断言未经偏移修正的原始数值。 */
  applyOffsets?: boolean
  /** 解析失败的行会 console.warn；测试期可以传 () => {} 消音。 */
  onWarning?: (message: string) => void
}

// ---------------------------------------------------------------------------
// 基础文本处理
// ---------------------------------------------------------------------------

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function splitLines(text: string): string[] {
  return stripBom(text).split(/\r\n|\r|\n/)
}

function shouldSkipLine(line: string): boolean {
  const trimmedStart = line.replace(/^\s+/, '')
  return line.trim().length === 0 || trimmedStart.startsWith('//')
}

function stripComments(line: string): string {
  const idx = line.indexOf('//')
  return idx > 0 ? line.slice(0, idx) : line
}

function splitKeyVal(line: string, separator = ':'): [string, string] {
  const idx = line.indexOf(separator)
  if (idx < 0) return [line, '']
  return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()]
}

function cleanFilename(path: string): string {
  return path.replace(/\\\\/g, '\\').replace(/^"+|"+$/g, '').replace(/\\/g, '/')
}

// ---------------------------------------------------------------------------
// 数值字段：一律经 ./legacyNumber.ts 的 officialParse*（对照 Parsing.ParseInt/ParseFloat/ParseDouble 的上限与
// .NET 的数字写法）。非法或越界直接抛错，由调用方的 per-line try/catch 吞掉、跳过整行。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 默认谱面（对齐官方 ApplyLegacyDefaults + 各字段的字面初始值,由 TestLegacyDefaultsPreserved 钉死）
// ---------------------------------------------------------------------------

function createDefaultBeatmap(): Beatmap {
  const controlPoints = new ControlPointInfo()
  const general: GeneralSection = {
    audioFilename: '',
    audioLeadIn: 0,
    previewTime: -1,
    sampleSet: 'Normal',
    stackLeniency: Math.fround(0.7), // Beatmap.cs:125 `public float StackLeniency = 0.7f`，存 float32（D370）
    mode: 'osu',
    letterboxInBreaks: false,
    specialStyle: false,
    widescreenStoryboard: false,
    epilepsyWarning: false,
    samplesMatchPlaybackRate: false,
    countdown: 'none',
    countdownOffset: 0,
  }
  const editor: EditorSection = { bookmarks: [], distanceSpacing: 0, beatDivisor: 4, gridSize: 4, timelineZoom: 1 }
  const metadata: MetadataSection = {
    title: '',
    titleUnicode: '',
    artist: '',
    artistUnicode: '',
    creator: '',
    version: '',
    source: '',
    tags: [],
    beatmapId: -1,
    beatmapSetId: -1,
  }
  const difficulty: DifficultySection = { hpDrainRate: 5, circleSize: 5, overallDifficulty: 5, approachRate: 5, sliderMultiplier: 1, sliderTickRate: 1 }

  return {
    formatVersion: LATEST_VERSION,
    general,
    editor,
    metadata,
    difficulty,
    controlPoints,
    timingPoints: controlPoints.timingPoints,
    hitObjects: [],
    backgroundFile: null,
    breaks: [],
    comboColours: [],
    videoFile: null,
    videoOffsetMs: 0,
    hasInlineStoryboard: false,
  }
}

// ---------------------------------------------------------------------------
// 解析期上下文——纯粹的可变状态，不进入最终 Beatmap 契约。
// ---------------------------------------------------------------------------

interface RawSampleBankInfo {
  filename: string | null
  bankForNormal: string | null
  bankForAdditions: string | null
  volume: number
  customSampleBank: number
}

function freshBankInfo(): RawSampleBankInfo {
  return { filename: null, bankForNormal: null, bankForAdditions: null, volume: 0, customSampleBank: 0 }
}

interface RawHitObject {
  x: number
  y: number
  time: number
  newCombo: boolean
  comboColourSkip: number
  soundType: number
  bank: RawSampleBankInfo
  kind: 'circle' | 'slider' | 'spinner' | 'maniaHold'
  // slider 专属
  controlPoints?: PathControlPoint[]
  slides?: number
  expectedDistance?: number | null
  nodeSoundTypes?: number[]
  nodeBanks?: RawSampleBankInfo[]
  // spinner / hold 专属
  endTime?: number
}

interface ParseContext {
  formatVersion: number
  applyOffsets: boolean
  offset: number
  warn: (message: string) => void
  hasApproachRate: boolean
  defaultSampleBankValue: number
  defaultSampleVolume: number
  firstObjectSeen: boolean
  lastObjectKind: RawHitObject['kind'] | null
  rawHitObjects: RawHitObject[]
  // 官方 LegacyBeatmapDecoder 的 pendingControlPoints 缓冲区：同一时刻可能有多行各自贡献
  // timing/difficulty/effect/sample 四类点里的若干个，真正提交给 ControlPointInfo（连带它的
  // 冗余判定）之前，要先按"计时点来源插到最前、继承点来源插到最后"的规则合并成一批，
  // flush 时倒序遍历、每种类型只保留第一次遇到的那个——效果是"同一时刻内，继承点行覆盖
  // 计时点行、且同一来源类型内后写的行覆盖先写的"。这个批处理顺序不是实现细节，直接决定了
  // TestDecodeOverlappingTimingPoints 的 EffectPoints 计数（3 而不是 4）。
  pendingControlPoints: ControlPoint[]
  pendingControlPointsTime: number
}

function getOffsetTime(time: number, ctx: ParseContext): number {
  return time + (ctx.applyOffsets ? ctx.offset : 0)
}

// ---------------------------------------------------------------------------
// [General] / [Editor] / [Metadata] / [Difficulty]
// ---------------------------------------------------------------------------

function handleGeneral(beatmap: Beatmap, line: string, ctx: ParseContext): void {
  const [key, value] = splitKeyVal(line)
  switch (key) {
    case 'AudioFilename':
      beatmap.general.audioFilename = value
      break
    case 'AudioLeadIn':
      // 官方 `LegacyBeatmapDecoder.cs:255-256` 用 `Parsing.ParseInt`。非整数、空串、超范围都整行报废（字段保持默认 0）。
      beatmap.general.audioLeadIn = officialParseInt(value)
      break
    case 'PreviewTime': {
      const time = officialParseInt(value)
      beatmap.general.previewTime = time === -1 ? time : getOffsetTime(time, ctx)
      break
    }
    case 'SampleSet':
      if (value === 'None' || value === 'Normal' || value === 'Soft' || value === 'Drum') beatmap.general.sampleSet = value
      ctx.defaultSampleBankValue = legacySampleBankValue(beatmap.general.sampleSet)
      break
    case 'SampleVolume':
      ctx.defaultSampleVolume = officialParseInt(value)
      break
    case 'StackLeniency':
      beatmap.general.stackLeniency = officialParseSingle(value)
      break
    case 'Mode': {
      const modeNumber = officialParseInt(value)
      const mode = rulesetIdFromMode(modeNumber)
      if (mode === null) throw new Error(`unknown ruleset: ${value}`)
      beatmap.general.mode = mode
      break
    }
    case 'LetterboxInBreaks':
      beatmap.general.letterboxInBreaks = officialParseInt(value) === 1
      break
    case 'SpecialStyle':
      beatmap.general.specialStyle = officialParseInt(value) === 1
      break
    case 'WidescreenStoryboard':
      beatmap.general.widescreenStoryboard = officialParseInt(value) === 1
      break
    case 'EpilepsyWarning':
      beatmap.general.epilepsyWarning = officialParseInt(value) === 1
      break
    case 'SamplesMatchPlaybackRate':
      beatmap.general.samplesMatchPlaybackRate = officialParseInt(value) === 1
      break
    case 'Countdown':
      beatmap.general.countdown = countdownFromValue(officialParseInt(value))
      break
    case 'CountdownOffset':
      beatmap.general.countdownOffset = officialParseInt(value)
      break
    default:
      // 未知键（含格式版本魔术行本身，例如 "osu file format v14"）静默忽略，对齐官方行为。
      break
  }
}

function rulesetIdFromMode(mode: number): RulesetId | null {
  switch (mode) {
    case 0:
      return 'osu'
    case 1:
      return 'taiko'
    case 2:
      return 'catch'
    case 3:
      return 'mania'
    default:
      return null
  }
}

function countdownFromValue(value: number): CountdownType {
  switch (value) {
    case 1:
      return 'normal'
    case 2:
      return 'half'
    case 3:
      return 'double'
    default:
      return 'none'
  }
}

function handleEditor(beatmap: Beatmap, line: string): void {
  const [key, value] = splitKeyVal(line)
  switch (key) {
    case 'Bookmarks':
      beatmap.editor.bookmarks = value
        .split(',')
        .map((v) => officialTryParseInt(v))
        .filter((v): v is number => v !== null)
      break
    case 'DistanceSpacing':
      beatmap.editor.distanceSpacing = Math.max(0, officialParseDouble(value))
      break
    case 'BeatDivisor':
      beatmap.editor.beatDivisor = Math.min(64, Math.max(1, officialParseInt(value)))
      break
    case 'GridSize':
      beatmap.editor.gridSize = officialParseInt(value)
      break
    case 'TimelineZoom':
      beatmap.editor.timelineZoom = Math.max(0, officialParseDouble(value))
      break
    default:
      break
  }
}

function handleMetadata(beatmap: Beatmap, line: string): void {
  const [key, value] = splitKeyVal(line)
  switch (key) {
    case 'Title':
      beatmap.metadata.title = value
      break
    case 'TitleUnicode':
      beatmap.metadata.titleUnicode = value
      break
    case 'Artist':
      beatmap.metadata.artist = value
      break
    case 'ArtistUnicode':
      beatmap.metadata.artistUnicode = value
      break
    case 'Creator':
      beatmap.metadata.creator = value
      break
    case 'Version':
      beatmap.metadata.version = value
      break
    case 'Source':
      beatmap.metadata.source = value
      break
    case 'Tags':
      beatmap.metadata.tags = value.length > 0 ? value.split(' ').filter((t) => t.length > 0) : []
      break
    case 'BeatmapID':
      beatmap.metadata.beatmapId = officialParseInt(value)
      break
    case 'BeatmapSetID':
      beatmap.metadata.beatmapSetId = officialParseInt(value)
      break
    default:
      break
  }
}

function handleDifficulty(beatmap: Beatmap, line: string, ctx: ParseContext): void {
  const [key, value] = splitKeyVal(line)
  switch (key) {
    case 'HPDrainRate':
      beatmap.difficulty.hpDrainRate = officialParseSingle(value)
      break
    case 'CircleSize':
      beatmap.difficulty.circleSize = officialParseSingle(value)
      break
    case 'OverallDifficulty':
      beatmap.difficulty.overallDifficulty = officialParseSingle(value)
      if (!ctx.hasApproachRate) beatmap.difficulty.approachRate = beatmap.difficulty.overallDifficulty
      break
    case 'ApproachRate':
      beatmap.difficulty.approachRate = officialParseSingle(value)
      ctx.hasApproachRate = true
      break
    case 'SliderMultiplier':
      beatmap.difficulty.sliderMultiplier = officialParseDouble(value)
      break
    case 'SliderTickRate':
      beatmap.difficulty.sliderTickRate = officialParseDouble(value)
      break
    default:
      break
  }
}

/**
 * 16 号票《追加》一节核实：官方 `osu.Game/Beatmaps/BeatmapDifficulty.cs` 里 `DrainRate` /
 * `CircleSize` / `OverallDifficulty` / `ApproachRate` 四个字段全部是 C# `float`（32 位）——
 * `SliderMultiplier` / `SliderTickRate` 是 `double`，不在这次修正范围内。谱面写的 `9.3` 存进
 * C# 字段那一刻就变成 `9.300000190734863`，后续 preempt/命中窗口/半径运算都在这个已经失真的
 * 值上进行；JS 用双精度 number 表示一切，这一步存储时截断必须显式做一次，否则会有约四成的
 * AR/OD 一位小数值在换算出的整数结果上与官方差 1（`difficultyRanges.test.mts` 的精确计数回归）。
 *
 * 这是 16 号票《追加》里"解析边界"这一处被显式授权修改 08 号票所有权文件的两处例外之一
 * （另一处是 `tests/helpers/trackTime.ts` 的锚点修正）——在这里做一次，下游 `fround32()`
 * （`src/difficulty/difficultyRanges.ts`）与任何未来直接读取这四个字段的调用方全部自然继承，
 * 不需要各自记得再套一层。`Math.fround` 是幂等操作，已经走过 `difficultyRanges.ts` 消费点
 * fround 的调用方不受影响。
 */
function applyDifficultyRestrictions(beatmap: Beatmap): void {
  const d = beatmap.difficulty
  d.hpDrainRate = Math.fround(clamp(d.hpDrainRate, 0, 10))
  d.circleSize = Math.fround(
    beatmap.general.mode === 'mania' ? clamp(d.circleSize, 1, MAX_MANIA_KEY_COUNT) : clamp(d.circleSize, 0, 10),
  )
  d.overallDifficulty = Math.fround(clamp(d.overallDifficulty, 0, 10))
  d.approachRate = Math.fround(clamp(d.approachRate, 0, 10))
  d.sliderMultiplier = clamp(d.sliderMultiplier, 0.4, 3.6)
  d.sliderTickRate = clamp(d.sliderTickRate, 0.5, 8)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// ---------------------------------------------------------------------------
// [Events]
// ---------------------------------------------------------------------------

// 事件类型的解析见 legacyNumber.ts 的 officialParseEventType（LegacyBeatmapDecoder.cs:441 的 Enum.TryParse，D371）。

function handleEvent(beatmap: Beatmap, line: string, ctx: ParseContext): void {
  // 36 号票追加：内联 storyboard 探测——缩进的命令行（Sprite/Animation 身上的 F/M/S/.../L/T，
  // 行首必然带空格/下划线）本身就不在 LEGACY_EVENT_NAMES 里、会被下面的 `type===null` 提前
  // return 掉，所以这条检查必须先做，不能放在 return 之后。真正的故事板解析在
  // `src/storyboard/parser.ts`（专门的分节提取，见该文件头注释），这里只探测"有没有"。
  if (!beatmap.hasInlineStoryboard && line.length > 0 && (line[0] === ' ' || line[0] === '_')) {
    beatmap.hasInlineStoryboard = true
  }

  const split = line.split(',')
  const type = officialParseEventType(split[0])
  if (type === null) return
  // Sprite(4) / Sample(5) / Animation(6)——顶层内联事件本身也算数,即使它一条命令都没有
  // （没有命令的精灵官方也解析进 Storyboard,只是 IsDrawable 恒为 false,不影响"有没有"）。
  if (!beatmap.hasInlineStoryboard && (type === 4 || type === 5 || type === 6)) beatmap.hasInlineStoryboard = true

  switch (type) {
    case 4: // Sprite —— 早期谱面没有专门的 Background 事件时，用第一个 Sprite 当背景兜底。
      if (!beatmap.backgroundFile && split.length > 3) beatmap.backgroundFile = cleanFilename(split[3])
      break

    case 1: {
      // Video —— 一些老谱面把背景错标成 Video(type=1)；扩展名不是已知视频格式时按背景处理。
      if (split.length <= 2) break
      const filename = cleanFilename(split[2])
      if (!isVideoPath(filename)) {
        beatmap.backgroundFile = filename
      } else {
        beatmap.videoFile = filename
        beatmap.videoOffsetMs = split.length > 1 ? getOffsetTime(officialParseInt(split[1]), ctx) : 0
      }
      break
    }

    case 0: // Background
      if (split.length > 2) beatmap.backgroundFile = cleanFilename(split[2])
      break

    case 2: {
      // Break
      const start = getOffsetTime(officialParseDouble(split[1]), ctx)
      const end = Math.max(start, getOffsetTime(officialParseDouble(split[2]), ctx))
      beatmap.breaks.push({ startTime: start, endTime: end })
      break
    }

    default:
      break
  }
}

// ---------------------------------------------------------------------------
// [Colours]
// ---------------------------------------------------------------------------

function handleColours(beatmap: Beatmap, line: string): void {
  const [key, value] = splitKeyVal(line)
  // 对照官方 LegacyDecoder.convertSettingStringToColor4（LegacyDecoder.cs:108-116）：分量个数只能是 3 或 4，
  // 前三个各用 byte.Parse（0–255）；第四个只在允许 alpha 时解析，Colours 段不允许，所以不解析。
  const split = value.split(',')
  if (split.length !== 3 && split.length !== 4) throw new Error(`malformed colour: "${line}"`)
  const parts = [officialParseByte(split[0]), officialParseByte(split[1]), officialParseByte(split[2])]

  // 官方 isCombo（LegacyDecoder.cs:133-135）：`Combo` 前缀后的序号用 int.TryParse，序号须在 1–8 之间。
  if (!key.startsWith('Combo')) return // 非 combo 的自定义颜色（滑条边框等）不在本票范围内。
  const comboIndex = officialTryParseInt(key.slice(5))
  if (comboIndex === null || comboIndex < 1 || comboIndex > 8) return

  const colour: ComboColour = { r: parts[0], g: parts[1], b: parts[2] }
  beatmap.comboColours.push(colour)
}

// ---------------------------------------------------------------------------
// [TimingPoints]
// ---------------------------------------------------------------------------

function legacySampleBankValue(name: string): number {
  switch (name) {
    case 'Normal':
      return 1
    case 'Soft':
      return 2
    case 'Drum':
      return 3
    default:
      return 0 // None
  }
}

function legacySampleBankNameFromValue(value: number): 'None' | 'Normal' | 'Soft' | 'Drum' {
  switch (value) {
    case 0:
      return 'None'
    case 1:
      return 'Normal'
    case 2:
      return 'Soft'
    case 3:
      return 'Drum'
    default:
      // 官方 Enum.IsDefined 失败时回退到 Normal。
      return 'Normal'
  }
}

/** 把一个控制点塞进待提交缓冲区；时刻一变就先把上一批冲掉。逐字对应 addControlPoint。 */
function addPendingControlPoint(beatmap: Beatmap, ctx: ParseContext, time: number, point: ControlPoint, timingSourced: boolean): void {
  if (time !== ctx.pendingControlPointsTime) flushPendingControlPoints(beatmap, ctx)
  if (timingSourced) ctx.pendingControlPoints.unshift(point)
  else ctx.pendingControlPoints.push(point)
  ctx.pendingControlPointsTime = time
}

/** 逐字对应 flushPendingPoints：倒序遍历，每种类型只提交第一次遇到的那个到 ControlPointInfo。 */
function flushPendingControlPoints(beatmap: Beatmap, ctx: ParseContext): void {
  const seenKinds = new Set<ControlPoint['kind']>()
  for (let i = ctx.pendingControlPoints.length - 1; i >= 0; i--) {
    const point = ctx.pendingControlPoints[i]
    if (seenKinds.has(point.kind)) continue
    seenKinds.add(point.kind)
    beatmap.controlPoints.add(ctx.pendingControlPointsTime, point)
  }
  ctx.pendingControlPoints = []
}

function handleTimingPoint(beatmap: Beatmap, line: string, ctx: ParseContext): void {
  const split = line.split(',')
  const time = getOffsetTime(officialParseDouble(split[0]), ctx)

  // beatLength 允许是 NaN——某些谱面靠 NaN 滑条速度关闭 tick 生成（见 nan-control-points.osu）。
  const beatLength = officialParseDouble(split[1], MAX_PARSE_VALUE, true)
  const speedMultiplier = beatLength < 0 ? 100 / -beatLength : 1

  // 官方 LegacyBeatmapDecoder.cs:497：split[2][0] 为 '0' 时是 SimpleQuadruple，否则 new TimeSignature(ParseInt(split[2]))；
  // TimeSignature 的构造函数拒绝 ≤ 0（osu.Game/Beatmaps/Timing/TimeSignature.cs:26），整行丢弃。
  let timeSignature = 4
  if (split.length >= 3) {
    if (split[2].length === 0) throw new Error('empty time signature')
    if (split[2][0] !== '0') {
      timeSignature = officialParseInt(split[2])
      if (timeSignature <= 0) throw new Error(`time signature must be positive: "${split[2]}"`)
    }
  }
  const sampleSetValue = split.length >= 4 ? officialParseInt(split[3]) : ctx.defaultSampleBankValue
  const customSampleBank = split.length >= 5 ? officialParseInt(split[4]) : 0
  const sampleVolume = split.length >= 6 ? officialParseInt(split[5]) : ctx.defaultSampleVolume
  // 官方 LegacyBeatmapDecoder.cs:513 的 `split[6][0] == '1'`：空串按索引越界抛错，整行丢弃。
  if (split.length >= 7 && split[6].length === 0) throw new Error('empty timing change flag')
  const timingChange = split.length >= 7 ? split[6][0] === '1' : true

  let kiaiMode = false
  let omitFirstBarLine = false
  if (split.length >= 8) {
    const flags = officialParseInt(split[7])
    kiaiMode = (flags & 1) !== 0
    omitFirstBarLine = (flags & 8) !== 0
  }

  let sampleBankName = legacySampleBankNameFromValue(sampleSetValue).toLowerCase()
  if (sampleBankName === 'none') sampleBankName = 'normal'

  if (timingChange) {
    if (Number.isNaN(beatLength)) throw new Error('beat length cannot be NaN in a timing control point')
    // 51 R3：官方 `controlPoint.BeatLength = beatLength` 经 `BeatLengthBindable`（`MinValue = 6`、`MaxValue = 60000`，`TimingControlPoint.cs:65-68`）夹紧；
    // 下面滑条速度那条路径读的是未夹的原始值（`speedMultiplier`，上面已算好），与官方一致。
    addPendingControlPoint(beatmap, ctx, time, { kind: 'timing', time, beatLength: clamp(beatLength, 6, 60000), timeSignature, omitFirstBarLine }, true)
  }

  // difficulty 点的 SV 在写入处夹到 [0.1, 10]：原值 → clamp(原值, 0.1, 10)。官方
  // LegacyBeatmapDecoder.cs:548 经 SliderVelocity 的 setter 写入，setter 按
  // DifficultyControlPoint.cs:24-28 的 MinValue=0.1、MaxValue=10 夹紧（设值路径见
  // osu-framework RangeConstrainedBindable.cs:256）。消费点（parser.ts 的 scoringDistance、
  // stacking.ts、各 objectModel 的拍长夹紧）一律不改。NaN 行的 speedMultiplier 为 1，夹紧不变。
  addPendingControlPoint(beatmap, ctx, time, { kind: 'difficulty', time, sliderVelocity: clamp(speedMultiplier, 0.1, 10), generateTicks: !Number.isNaN(beatLength) }, timingChange)
  // effect 点的 ScrollSpeed 只有 taiko(1)、mania(3) 写入：原值 → clamp(原值, 0.01, 10)。官方
  // LegacyBeatmapDecoder.cs:556-558 的 `if (onlineRulesetID == 1 || onlineRulesetID == 3) effectPoint.ScrollSpeed = speedMultiplier`，
  // 上下限来自 EffectControlPoint.cs:22-26（MinValue=0.01、MaxValue=10），设值路径同上。
  // osu(0)、catch(2) 与 Mode 缺省的 effect 点保持缺省 1（EffectControlPoint.cs:22 的 BindableDouble(1)）。
  // 红线与 NaN 行的 speedMultiplier 为 1，写进去也是 1。
  const writesScrollSpeed = beatmap.general.mode === 'taiko' || beatmap.general.mode === 'mania'
  const scrollSpeed = writesScrollSpeed ? clamp(speedMultiplier, 0.01, 10) : 1
  addPendingControlPoint(beatmap, ctx, time, { kind: 'effect', time, kiaiMode, scrollSpeed }, timingChange)
  addPendingControlPoint(beatmap, ctx, time, { kind: 'sample', time, sampleBank: sampleBankName, sampleVolume, customSampleBank }, timingChange)
}

// ---------------------------------------------------------------------------
// [HitObjects]
// ---------------------------------------------------------------------------

/** 逐字对应 ConvertHitObjectParser.readCustomSampleBanks。 */
function readCustomSampleBanks(str: string, info: RawSampleBankInfo, banksOnly = false): void {
  if (!str) return
  const split = str.split(':')

  const bankName = legacySampleBankNameFromValue(officialParseInt(split[0]))
  const addBankName = legacySampleBankNameFromValue(officialParseInt(split[1]))

  let stringBank: string | null = bankName.toLowerCase()
  let stringAddBank: string | null = addBankName.toLowerCase()
  if (stringBank === 'none') stringBank = null
  if (stringAddBank === 'none') stringAddBank = null

  info.bankForNormal = stringBank
  info.bankForAdditions = stringAddBank && stringAddBank.length > 0 ? stringAddBank : stringBank

  if (banksOnly) return

  if (split.length > 2) info.customSampleBank = officialParseInt(split[2])
  if (split.length > 3) info.volume = Math.max(0, officialParseInt(split[3]))
  info.filename = split.length > 4 ? split[4] : null
}

function handleHitObjectLine(line: string, ctx: ParseContext): RawHitObject | null {
  const split = line.split(',')

  // 官方 ConvertHitObjectParser.cs:57-62（2026.1117.0-lazer，#10 A10）：x 先于 y 解析，两者都是 ParseFloat(…, MAX_COORDINATE_VALUE)，
  // 先夹到 [0, 512]，v128 之前再 (int) 截断。
  const keepFloat = ctx.formatVersion >= FIRST_LAZER_VERSION
  const x = officialParseHitObjectCoordinate(split[0], keepFloat)
  const y = officialParseHitObjectCoordinate(split[1], keepFloat)
  const startTime = officialParseDouble(split[2]) + (ctx.applyOffsets ? ctx.offset : 0)

  let type = officialParseInt(split[3])
  const comboOffsetBits = (type & HIT_OBJECT_COMBO_OFFSET) >> 4
  type &= ~HIT_OBJECT_COMBO_OFFSET
  const comboFlag = (type & HIT_OBJECT_NEW_COMBO) !== 0
  type &= ~HIT_OBJECT_NEW_COMBO

  const soundType = officialParseInt(split[4])
  const bank = freshBankInfo()

  const firstObject = !ctx.firstObjectSeen
  const previousWasSpinner = ctx.lastObjectKind === 'spinner'

  let raw: RawHitObject | null = null

  if ((type & HIT_OBJECT_CIRCLE) !== 0) {
    if (split.length > 5) readCustomSampleBanks(split[5], bank)
    raw = {
      x,
      y,
      time: startTime,
      newCombo: firstObject || previousWasSpinner || comboFlag,
      comboColourSkip: comboFlag ? comboOffsetBits : 0,
      soundType,
      bank,
      kind: 'circle',
    }
  } else if ((type & HIT_OBJECT_SLIDER) !== 0) {
    let repeatCount = officialParseInt(split[6])
    if (repeatCount > 9000) throw new Error('repeat count is way too high')
    // osu!stable 把滑条的第一段也算作一次 repeat，这里换算成真正的重复次数。
    repeatCount = Math.max(0, repeatCount - 1)

    let expectedDistance: number | null = null
    if (split.length > 7) {
      expectedDistance = Math.max(0, officialParseDouble(split[7], MAX_COORDINATE_VALUE))
      if (expectedDistance === 0) expectedDistance = null
    }

    if (split.length > 10) readCustomSampleBanks(split[10], bank, true)

    const nodes = repeatCount + 2
    const nodeBanks: RawSampleBankInfo[] = Array.from({ length: nodes }, () => ({ ...bank }))
    if (split.length > 9 && split[9].length > 0) {
      const sets = split[9].split('|')
      for (let i = 0; i < nodes && i < sets.length; i++) readCustomSampleBanks(sets[i], nodeBanks[i])
    }

    const nodeSoundTypes: number[] = Array.from({ length: nodes }, () => soundType)
    if (split.length > 8 && split[8].length > 0) {
      const adds = split[8].split('|')
      for (let i = 0; i < nodes && i < adds.length; i++) {
        nodeSoundTypes[i] = officialTryParseInt(adds[i]) ?? 0
      }
    }

    const headAbsolute = { x, y }
    const controlPoints = parseSliderPath(split[5], headAbsolute, ctx.formatVersion)

    raw = {
      x,
      y,
      time: startTime,
      newCombo: firstObject || previousWasSpinner || comboFlag,
      comboColourSkip: comboFlag ? comboOffsetBits : 0,
      soundType,
      bank,
      kind: 'slider',
      controlPoints,
      slides: repeatCount + 1,
      expectedDistance,
      nodeSoundTypes,
      nodeBanks,
    }
  } else if ((type & HIT_OBJECT_SPINNER) !== 0) {
    const duration = Math.max(0, officialParseDouble(split[5]) + (ctx.applyOffsets ? ctx.offset : 0) - startTime)
    if (split.length > 6) readCustomSampleBanks(split[6], bank)
    raw = {
      x: 256,
      y: 192,
      time: startTime,
      newCombo: comboFlag, // 转盘不享受"首个物件"/"上一个是转盘"的自动新连击特判。
      comboColourSkip: 0, // 转盘不能有连击色偏移。
      soundType,
      bank,
      kind: 'spinner',
      endTime: startTime + duration,
    }
  } else if ((type & HIT_OBJECT_HOLD) !== 0) {
    // Hold 只在 mania 谱面出现；官方转换器生成，格式里第 6 段是 "endTime:samples"。
    // 官方的 endTime 是用还没加偏移的 startTime 比较得出的，最终 Duration 再统一补一次偏移
    // （见 LegacyBeatmapDecoder 对应代码——两次相减抵消掉重复的 startTime 偏移，这里直接算等价的
    // 最终结果：holdEndTime 一律按未偏移口径算，最后统一 +offset）。
    let holdEndTime = Math.max(startTime, officialParseDouble(split[2]))
    if (split.length > 5 && split[5].length > 0) {
      const ss = split[5].split(':')
      holdEndTime = Math.max(startTime, officialParseDouble(ss[0]))
      readCustomSampleBanks(ss.slice(1).join(':'), bank)
    }
    raw = {
      x,
      y,
      time: startTime,
      newCombo: false, // 官方 ConvertHold 从不设置 NewCombo。
      comboColourSkip: 0,
      soundType,
      bank,
      kind: 'maniaHold',
      endTime: holdEndTime + (ctx.applyOffsets ? ctx.offset : 0),
    }
  } else {
    throw new Error(`unknown hit object type: ${split[3]}`)
  }

  ctx.firstObjectSeen = true
  ctx.lastObjectKind = raw.kind
  return raw
}

// ---------------------------------------------------------------------------
// Phase 2：断点后强制新连击 + 样本解析
// ---------------------------------------------------------------------------

function postProcessBreaks(rawObjects: RawHitObject[], breaks: BreakPeriod[]): void {
  let currentBreak = 0
  let forceNewCombo = false

  for (const obj of rawObjects) {
    while (currentBreak < breaks.length && breaks[currentBreak].endTime < obj.time) {
      forceNewCombo = true
      currentBreak++
    }
    if (obj.kind === 'circle' || obj.kind === 'slider') obj.newCombo = obj.newCombo || forceNewCombo
    forceNewCombo = false
  }
}

function bankNameToTyped(name: string | null): SampleBankName {
  if (name === 'soft' || name === 'drum') return name
  return 'normal'
}

function buildHitSamples(soundType: number, bank: RawSampleBankInfo, controlPoints: ControlPointInfo, queryTime: number): HitSample[] {
  const samplePoint = controlPoints.samplePointAt(queryTime)

  const normalSet = bankNameToTyped(bank.bankForNormal ?? samplePoint.sampleBank)
  const additionSet = bankNameToTyped(bank.bankForAdditions ?? samplePoint.sampleBank)
  const volume = bank.volume > 0 ? bank.volume : samplePoint.sampleVolume
  const index = bank.customSampleBank > 0 ? bank.customSampleBank : samplePoint.customSampleBank
  const filename = bank.filename ?? ''

  // 逐行对应官方 `ConvertHitObjectParser.convertSoundType`：**if/else 只管第一条采样**
  // （有自带文件名走 FileHitSampleInfo、否则走 hitnormal），finish/whistle/clap 三条是
  // **无条件追加**的，不在 else 里。此前这里写成「有文件名就早退」，会把带自带文件名、
  // 同时又置了 whistle/clap 位的物件的条件音效整组丢掉——对 taiko 而言那等于把一个 rim
  // 误判成 centre（`Hit.getRimSamples()` 按名字找 hitclap/hitwhistle），直接错星级。
  // 39b 号票：逐字对应官方 `isLayered = type != LegacyHitSoundType.None && !type.HasFlag(Normal)`——
  // 只在没有自带文件名的分支才可能成立（见 `HitSample.isLayered` 字段注释）。
  const isLayered = soundType !== 0 && (soundType & SOUND_NORMAL) === 0
  // 51 R2 P3-51：官方 `FileHitSampleInfo`（`ConvertHitObjectParser.cs:686-697`）构造时固定 `bank = DEFAULT_BANK`（normal）、
  // `customSampleBank: 1`，不沿用物件或控制点的 bank 与序号；`With(...)` 也只换音量。
  const samples: HitSample[] =
    filename.length > 0
      ? [{ name: 'hitnormal', normalSet: 'normal', additionSet, index: 1, volume, filename }]
      : [{ name: 'hitnormal', normalSet, additionSet, index, volume, filename: '', isLayered }]

  if ((soundType & SOUND_FINISH) !== 0) samples.push({ name: 'hitfinish', normalSet: additionSet, additionSet, index, volume, filename: '' })
  if ((soundType & SOUND_WHISTLE) !== 0) samples.push({ name: 'hitwhistle', normalSet: additionSet, additionSet, index, volume, filename: '' })
  if ((soundType & SOUND_CLAP) !== 0) samples.push({ name: 'hitclap', normalSet: additionSet, additionSet, index, volume, filename: '' })
  return samples
}

/**
 * 滑条一次完整行程的时长（毫秒）。解析器的 `finalizeHitObject` 与 mania 转谱（`modes/mania/columnObjects.ts`）共用，
 * 只读这四个字段；官方对应 `ConvertSlider.cs:41-46,66-73`（`SpanCount × Distance / Velocity`）。
 */
export function sliderDurationMs(
  beatmap: Beatmap,
  raw: Pick<RawHitObject, 'time' | 'controlPoints' | 'expectedDistance' | 'slides'>,
  options: { optimiseCatmull?: boolean } = {},
): number {
  const timingPoint = beatmap.controlPoints.timingPointAt(raw.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(raw.time)
  const scoringDistance = 100 * beatmap.difficulty.sliderMultiplier * difficultyPoint.sliderVelocity
  const velocity = scoringDistance / timingPoint.beatLength
  const geometry = computeSliderGeometry(raw.controlPoints ?? [], raw.expectedDistance ?? null, { optimiseCatmull: options.optimiseCatmull === true })
  if (velocity <= 0 || !Number.isFinite(velocity)) return 0
  return ((raw.slides ?? 1) * geometry.distance) / velocity
}

function finalizeHitObject(beatmap: Beatmap, raw: RawHitObject): HitObject {
  const base = { x: raw.x, y: raw.y, time: raw.time, newCombo: raw.newCombo, comboColourSkip: raw.comboColourSkip }

  if (raw.kind === 'circle') {
    return { ...base, kind: 'circle', samples: buildHitSamples(raw.soundType, raw.bank, beatmap.controlPoints, raw.time + CONTROL_POINT_LENIENCY) }
  }

  if (raw.kind === 'spinner') {
    const endTime = raw.endTime ?? raw.time
    return { ...base, kind: 'spinner', endTime, samples: buildHitSamples(raw.soundType, raw.bank, beatmap.controlPoints, endTime + CONTROL_POINT_LENIENCY) }
  }

  if (raw.kind === 'maniaHold') {
    const endTime = raw.endTime ?? raw.time
    return { ...base, kind: 'maniaHold', endTime, samples: buildHitSamples(raw.soundType, raw.bank, beatmap.controlPoints, endTime + CONTROL_POINT_LENIENCY) }
  }

  // slider：整体 Samples 在"起点 + 容差 + 1"处取样（对应滑条持续期间的滑行音），
  // 每个节点各自的 NodeSamples 在该节点自己的时刻取样。
  const duration = sliderDurationMs(beatmap, raw)
  const slides = raw.slides ?? 1
  const nodeSoundTypes = raw.nodeSoundTypes ?? [raw.soundType, raw.soundType]
  const nodeBanks = raw.nodeBanks ?? [raw.bank, raw.bank]

  const nodeSamples: HitSample[][] = nodeSoundTypes.map((soundType, i) => {
    const queryTime = raw.time + (i * duration) / slides + CONTROL_POINT_LENIENCY
    return buildHitSamples(soundType, nodeBanks[i] ?? raw.bank, beatmap.controlPoints, queryTime)
  })

  const slider: Slider = {
    ...base,
    kind: 'slider',
    controlPoints: raw.controlPoints ?? [],
    slides,
    expectedDistance: raw.expectedDistance ?? null,
    nodeSamples,
    samples: buildHitSamples(raw.soundType, raw.bank, beatmap.controlPoints, raw.time + CONTROL_POINT_LENIENCY + 1),
  }
  return slider
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

const FORMAT_MAGIC = 'osu file format v'

function detectFormatVersion(lines: string[]): number {
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    // 只看第一条非空行；不管匹不匹配都到此为止。没有头行时官方走 SetFallbackDecoder（LegacyBeatmapDecoder.cs:55），
    // 版本取构造函数默认值 LATEST_VERSION（:65）。
    if (!trimmed.startsWith(FORMAT_MAGIC)) return LATEST_VERSION
    // 头行存在时，官方 AddDecoder 的工厂做 Parsing.ParseInt(m.Split('v').Last())（LegacyBeatmapDecoder.cs:54）。
    // 工厂在 Decoder.GetDecoder 里调用、不在逐行 try 里，所以不合格（尾随字符、超出 int32）整个文件失败：这里抛错。
    return officialParseInt(trimmed.slice(trimmed.lastIndexOf('v') + 1))
  }
  return LATEST_VERSION
}

type Section = 'General' | 'Editor' | 'Metadata' | 'Difficulty' | 'Events' | 'TimingPoints' | 'Colours' | 'HitObjects' | 'Unknown'

function sectionFromHeader(line: string): Section {
  const name = line.slice(1, -1)
  switch (name) {
    case 'General':
    case 'Editor':
    case 'Metadata':
    case 'Difficulty':
    case 'Events':
    case 'TimingPoints':
    case 'Colours':
    case 'HitObjects':
      return name
    default:
      return 'Unknown'
  }
}

/**
 * 把一份 `.osu` 文本解析成结构化谱面数据。总函数：任何一行解析失败只跳过那一行并 warn，
 * 永不抛出——一个坏文件不会拖垮调用方的整包导入。
 */
export function parseBeatmap(text: string, options: ParseBeatmapOptions = {}): Beatmap {
  const applyOffsets = options.applyOffsets ?? true
  const warn = options.onWarning ?? ((message: string) => console.warn(`[beatmap parser] ${message}`))

  const beatmap = createDefaultBeatmap()
  const lines = splitLines(text)
  const formatVersion = detectFormatVersion(lines)
  beatmap.formatVersion = formatVersion

  const ctx: ParseContext = {
    formatVersion,
    applyOffsets,
    offset: formatVersion < 5 ? EARLY_VERSION_TIMING_OFFSET : 0,
    warn,
    hasApproachRate: false,
    defaultSampleBankValue: 0,
    defaultSampleVolume: 100,
    firstObjectSeen: false,
    lastObjectKind: null,
    rawHitObjects: [],
    pendingControlPoints: [],
    pendingControlPointsTime: 0,
  }

  let section: Section = 'General'

  for (const rawLine of lines) {
    if (shouldSkipLine(rawLine)) continue

    const line = section === 'Metadata' ? rawLine.trimEnd() : stripComments(rawLine).trimEnd()
    if (line.trim().length === 0) continue

    if (line.startsWith('[') && line.endsWith(']')) {
      section = sectionFromHeader(line)
      continue
    }

    try {
      switch (section) {
        case 'General':
          handleGeneral(beatmap, line, ctx)
          break
        case 'Editor':
          handleEditor(beatmap, line)
          break
        case 'Metadata':
          handleMetadata(beatmap, line)
          break
        case 'Difficulty':
          handleDifficulty(beatmap, line, ctx)
          break
        case 'Events':
          handleEvent(beatmap, line, ctx)
          break
        case 'TimingPoints':
          handleTimingPoint(beatmap, line, ctx)
          break
        case 'Colours':
          handleColours(beatmap, line)
          break
        case 'HitObjects': {
          const raw = handleHitObjectLine(line, ctx)
          if (raw) ctx.rawHitObjects.push(raw)
          break
        }
        case 'Unknown':
          break
      }
    } catch (error) {
      warn(`failed to process line "${line}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 最后一批待提交的控制点（文件结尾没有再来一个不同时刻的 TimingPoints 行触发冲刷）。
  flushPendingControlPoints(beatmap, ctx)

  applyDifficultyRestrictions(beatmap)

  // 对齐官方："物件只有在用户手改过文件时才可能乱序，但确实有已发布的谱面处于这种状态"——
  // 用稳定排序保证同一时刻多个物件之间的原始解析顺序不被打乱（mania 难度计算依赖这一点）。
  ctx.rawHitObjects = stableSortByTime(ctx.rawHitObjects)

  postProcessBreaks(ctx.rawHitObjects, beatmap.breaks)

  beatmap.hitObjects = ctx.rawHitObjects.map((raw) => finalizeHitObject(beatmap, raw))
  beatmap.timingPoints = beatmap.controlPoints.timingPoints

  return beatmap
}

function stableSortByTime(objects: RawHitObject[]): RawHitObject[] {
  return objects.map((obj, index) => ({ obj, index })).sort((a, b) => a.obj.time - b.obj.time || a.index - b.index).map((entry) => entry.obj)
}

/**
 * 谱面里最后一个物件结束的时刻——不一定等于最后一个物件的开始时刻，见 mania-last-object-not-latest.osu。
 * 官方 `IBeatmap.GetLastObjectTime()` = `HitObjects.Max(h => h.GetEndTime())`（`IBeatmap.cs:179`）：滑条的结束是起点加一次
 * 完整行程（`sliderDurationMs`，与 `finalizeHitObject` 同一个函数），转盘与长条取 `endTime`，单点取起点。
 * 取真最大值，不从 0 起算（物件全在负时刻时结果为负）。没有物件时为 0（调用方都先判了空；结束时刻全是 NaN 时也返回 0，不返回 -Infinity）。
 */
export function getLastObjectTime(beatmap: Beatmap): number {
  let latest = Number.NEGATIVE_INFINITY
  for (const obj of beatmap.hitObjects) {
    // osu 的滑条照官方开 OptimiseCatmull（12c 调用方普查「游玩时长」那一处；catch 的 JuiceStream、taiko 与解析层不开）。
    const end =
      obj.kind === 'spinner' || obj.kind === 'maniaHold'
        ? obj.endTime
        : obj.kind === 'slider'
          ? obj.time + sliderDurationMs(beatmap, obj, { optimiseCatmull: beatmap.general.mode === 'osu' })
          : obj.time
    if (end > latest) latest = end
  }
  return latest === Number.NEGATIVE_INFINITY ? 0 : latest
}
