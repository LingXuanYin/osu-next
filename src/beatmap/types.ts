// osu! 谱面 (.osu, format v14, 兼容 v128 lazer 写法) 的结构化数据模型。
// 字段名尽量贴官方命名的语义（不是逐字抄 C# PascalCase），方便对照 docs/ALGORITHMS.md 与
// ppy/osu 源码（参照点见各解析函数注释）。
//
// 08 号票范围边界：本文件描述"解析器产出什么"，不描述"曲线怎么画"——Slider.controlPoints 是
// 解析出的分段控制点（多段滑条、长度扩展这些"分段解析"问题已经解决），但控制点连成的曲线本身
// 的精确几何求值（贝塞尔/Catmull-Rom 细分、圆弧拟合）不在这里，见 sliderPath.ts 头注释。

import type { PathControlPoint } from './sliderPath.ts'
import type { ControlPointInfo, TimingControlPoint } from './controlPoints.ts'

export type RulesetId = 'osu' | 'taiko' | 'catch' | 'mania'

export type CountdownType = 'none' | 'normal' | 'half' | 'double'

export interface GeneralSection {
  audioFilename: string
  audioLeadIn: number
  previewTime: number
  /** [General] 段的 SampleSet 键：单个难度里"默认打击音色组"的声明，供没有自带音色组的物件回退。 */
  sampleSet: SampleSetName
  stackLeniency: number
  /** 模式**嵌在 general 段里**，没有顶层 `Beatmap.mode` 字段（CLAUDE.md 记录的第一个坑）。 */
  mode: RulesetId
  letterboxInBreaks: boolean
  specialStyle: boolean
  widescreenStoryboard: boolean
  epilepsyWarning: boolean
  samplesMatchPlaybackRate: boolean
  countdown: CountdownType
  countdownOffset: number
}

export interface MetadataSection {
  title: string
  titleUnicode: string
  artist: string
  artistUnicode: string
  creator: string
  version: string
  source: string
  tags: string[]
  beatmapId: number
  beatmapSetId: number
}

export interface DifficultySection {
  hpDrainRate: number
  circleSize: number
  overallDifficulty: number
  approachRate: number
  sliderMultiplier: number
  sliderTickRate: number
}

export interface EditorSection {
  bookmarks: number[]
  distanceSpacing: number
  beatDivisor: number
  gridSize: number
  timelineZoom: number
}

/** 官方枚举 LegacySampleBank 的名字（保留 'None'，出现在 [General] SampleSet 等原始声明里）。 */
export type SampleSetName = 'None' | 'Normal' | 'Soft' | 'Drum'

/** 已解析完毕、'None' 已按官方规则回退掉之后的最终音色组名。 */
export type SampleBankName = 'normal' | 'soft' | 'drum'

/**
 * 对应官方 `HitSampleInfo.Name` 的四个常量（`osu.Game/Audio/HitSampleInfo.cs`）。
 * **这不是装饰性字段**：官方多处逻辑按名字而不是按位掩码分派，最典型的是 taiko
 * `Hit.getRimSamples()` —— `Samples.Where(s => s.Name == HIT_CLAP || s.Name == HIT_WHISTLE)`
 * 决定一个 Hit 是 rim 还是 centre，直接进 colour skill、直接影响星级。
 */
export type HitSampleName = 'hitnormal' | 'hitwhistle' | 'hitfinish' | 'hitclap'

export interface HitSample {
  /** 官方 `HitSampleInfo.Name`。带自带文件名的采样官方同样取 `hitnormal`（`FileHitSampleInfo` 的基类构造参数）。 */
  name: HitSampleName
  normalSet: SampleBankName
  additionSet: SampleBankName
  /** 自定义采样组下标；0 = 不使用自定义采样，>=1 才会在皮肤查找里加后缀。 */
  index: number
  volume: number
  /** 谱面自带音效文件名（HitSample 第 5 段）；空串表示没有自带文件，走 normalSet/additionSet 查皮肤。 */
  filename: string
  /** 39b 号票：官方 `ConvertHitObjectParser.convertSoundType`（`isLayered = type != None &&
   *  !type.HasFlag(Normal)`）——soundType 非 0 且没有显式声明 Normal 位时，这条隐式追加的
   *  `hitnormal` 采样标记为"叠加层"。只有 `filename` 为空（走 normalSet/additionSet 查皮肤的
   *  那条 hitnormal 分支）才可能是 true；带自带文件名的 `FileHitSampleInfo` 分支恒为 `undefined`
   *  （对应官方那条分支完全不是 `LegacyHitSampleInfo`，没有这个概念）。旧版 mania 皮肤会静音这类
   *  采样（`ManiaLegacySkinTransformer.cs:205`），默认皮肤不受影响——见 `SamplePlayer.ts` 消费处。 */
  isLayered?: boolean
}

export interface HitObjectBase {
  x: number
  y: number
  time: number
  newCombo: boolean
  /** 仅当 newCombo 为真时才有意义：跳过的连击色数量（ComboOffset,官方位 4-6）。 */
  comboColourSkip: number
  samples: HitSample[]
}

export interface HitCircle extends HitObjectBase {
  kind: 'circle'
}

export interface Slider extends HitObjectBase {
  kind: 'slider'
  /** 分段解析结果——见 sliderPath.ts。第一个控制点的 type 恒非 null。 */
  controlPoints: PathControlPoint[]
  /** 原始 slides 字段（>=1）。 */
  slides: number
  /** 谱面显式声明的路径长度（osu!pixels），null 表示未声明、以控制点连线长度为准。 */
  expectedDistance: number | null
  /** 每个节点(头、每次到达端点、尾)的音效，长度固定为 slides+1。 */
  nodeSamples: HitSample[][]
}

export interface Spinner extends HitObjectBase {
  kind: 'spinner'
  endTime: number
}

export interface ManiaHold extends HitObjectBase {
  kind: 'maniaHold'
  endTime: number
}

export type HitObject = HitCircle | Slider | Spinner | ManiaHold

export interface BreakPeriod {
  startTime: number
  endTime: number
}

export interface ComboColour {
  r: number
  g: number
  b: number
}

export interface Beatmap {
  formatVersion: number
  general: GeneralSection
  editor: EditorSection
  metadata: MetadataSection
  difficulty: DifficultySection
  /** 权威的控制点存储——分组、冗余判定、按时间二分查找全部由它负责，见 controlPoints.ts。 */
  controlPoints: ControlPointInfo
  /** timingPoints 是 controlPoints.timingPoints 的只读镜像，恒按时间升序（由 ControlPointInfo
   *  的排序插入语义保证——参见"非时间序输入"的处理说明，见 parser.ts 头注释）。 */
  timingPoints: readonly TimingControlPoint[]
  /** 按 startTime 升序稳定排序后的物件（parser.ts 头注释里解释了为什么选择排序而不是拒绝）。 */
  hitObjects: HitObject[]
  backgroundFile: string | null
  breaks: BreakPeriod[]
  comboColours: ComboColour[]
  /** 背景视频文件名（[Events] 的 Video 事件），文件扩展名不是已知视频格式时不算视频，见 parser.ts。 */
  videoFile: string | null
  videoOffsetMs: number
  /** `.osu` 自身 `[Events]` 段里是否含内联 storyboard 命令（Sprite/Animation/Sample 事件，或任何
   *  缩进的命令行）——**不等于**"这份谱面有故事板可播放"，那还要再并上有没有配套 `.osb`
   *  （36 号票追加：10 号票原先的 `hasStoryboard` 只看了有没有 `.osb`，漏了这一半，见
   *  `.scratch/rebuild/issues/36-storyboard.md` 的追加段落）。 */
  hasInlineStoryboard: boolean
}
