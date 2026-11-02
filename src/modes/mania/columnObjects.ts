// mania 列物件的转谱（20c、20i 号票）：把解析后的物件变成 mania 的单点与长条，游玩与难度共用这一个函数。
//
// 官方对应：`ManiaBeatmapConverter.ConvertHitObject`（`osu.Game.Rulesets.Mania/Beatmaps/ManiaBeatmapConverter.cs:129-234`）
// 在原生 mania 谱面上：
//   - 圆圈（类型 1）、滑条（类型 2）、长条（类型 128）走 `PassThroughPatternGenerator`（`:170`、`:186`、`:214`），不消耗随机数。
//     滑条与长条生成 `HoldNote`（`PassThroughPatternGenerator.cs:33-47`）：
//       - `PlaySlidingSamples = (LegacyType == Slider) || IHasPath`（:38）；
//       - `NodeSamples = (IHasRepeats)?.NodeSamples ?? CreateDefaultNodeSamples(obj)`（:47），默认 `[obj.Samples, []]`（`HoldNote.cs:140-144`）。
//     长条的头取 `NodeSamples[0]`，尾取 `NodeSamples[Count-1]`（`HoldNote.cs:102-115`，`GetNodeSamples` :130）。
//   - 转盘（类型 8）一律走 `SpinnerPatternGenerator`（`:205-211`），见 `spinnerColumn` 与 `columnSamples`。
//     种子见 `maniaConversionSeed`（`:64`）；整张谱面共用一个 `LegacyRandom`，按物件顺序消耗（`:51`）。
//
// 转谱不放进解析器：解析器的 `kind` 还有别的读者（`osz.ts`、`parser.ts`、`stacking.ts`、`Gameplay.svelte`、
// `songSelectDetails.ts`），在那里改会让它们一起变（见 20c 票面第一段审查裁定 2）。

import type { Beatmap, DifficultySection, HitObject, HitSample, Slider, Spinner } from '../../beatmap/types.ts'
import { sliderDurationMs } from '../../beatmap/parser.ts'
import { fround32 } from '../../difficulty/difficultyRanges.ts'
import { LegacyRandom } from '../catch/legacyRandom.ts'
import { columnFromX } from './columns.ts'

/** 单点列物件：圆圈，以及时长不足 100 ms 的转盘。 */
export interface ColumnTapObject {
  readonly kind: 'tap'
  readonly column: number
  readonly time: number
  /** 物件自己的采样组（`GameplaySampleTriggerSource` 的按键反馈与判定音都用它）。 */
  readonly samples: readonly HitSample[]
}

/** 长条列物件：类型 128 长条、原生谱面里写成滑条的行（`playSlidingSamples` 为真），以及时长 ≥ 100 ms 的转盘（为假）。 */
export interface ColumnHoldObject {
  readonly kind: 'hold'
  readonly column: number
  /** 头的时刻（= 物件起点）。 */
  readonly headTime: number
  /** 尾的时刻（滑条行 = 起点 + `sliderDurationMs`；类型 128 = 物件的 endTime；转盘 = 起点 + (截断后的 endTime − 起点)）。 */
  readonly tailTime: number
  /** 是否发滑行音（`HoldNote.PlaySlidingSamples`）：只有滑条行为真，类型 128 与转盘为假。 */
  readonly playSlidingSamples: boolean
  /** 物件自己的采样组（`HoldNote.Samples`）；按键反馈的"整个长条"候选用它。 */
  readonly samples: readonly HitSample[]
  /** 头判定播放的采样（`GetNodeSamples(0)`）。 */
  readonly headSamples: readonly HitSample[]
  /** 尾判定播放的采样（`GetNodeSamples(Count-1)`）；类型 128 为空（`CreateDefaultNodeSamples` 的第二组）。 */
  readonly tailSamples: readonly HitSample[]
}

export type ColumnObject = ColumnTapObject | ColumnHoldObject

/** 滑条行的尾采样：官方 `NodeSamples` 的最后一组。零长度滑条的 `NodeSamples` 已被解析器修成 `[首, 末]`（`ConvertHitObjectParser.cs:491-495`）。 */
function sliderTailSamples(slider: Slider): readonly HitSample[] {
  const nodes = slider.nodeSamples
  return nodes.length > 0 ? nodes[nodes.length - 1]! : []
}

/** 一个物件的采样组（转谱后的采样）。 */
export interface ColumnSamples {
  /** 物件自己的采样组（按键反馈的"整个长条"候选用它）。 */
  readonly samples: readonly HitSample[]
  /** 头判定播放的采样。 */
  readonly headSamples: readonly HitSample[]
  /** 尾判定播放的采样（类型 128 与单点为空）。 */
  readonly tailSamples: readonly HitSample[]
  /** 是否发滑行音（只有滑条行为真）。 */
  readonly playSlidingSamples: boolean
}

/**
 * 采样规则只有这一份：`toColumnObjects` 与游玩的预加载（`audio/runSamples.ts` 的 mania 分支）都调它，只看物件本身，
 * 不需要谱面与列数。
 *
 * - 滑条（原生谱面里的滑条行，转成长条）：头 = `nodeSamples[0]`，尾 = 末组，发滑行音（`HoldNote.cs:102-115`）。
 * - 类型 128 长条：头 = 物件采样，尾为空，不发滑行音（`HoldNote.CreateDefaultNodeSamples`，`HoldNote.cs:140-144`）。
 * - 时长 ≥ 100 ms 的转盘（转成长条）：头 = 物件里的普通音（`HIT_NORMAL`），尾 = 全部采样，不发滑行音（`SpinnerPatternGenerator.cs:82-93`）。
 * - 圆圈与时长不足 100 ms 的转盘（单点）：头 = 物件采样，尾为空，不发滑行音。
 */
export function columnSamples(object: HitObject): ColumnSamples {
  if (object.kind === 'slider') {
    return { samples: object.samples, headSamples: object.nodeSamples[0] ?? [], tailSamples: sliderTailSamples(object), playSlidingSamples: true }
  }
  if (object.kind === 'spinner' && spinnerIsHold(object)) {
    return { samples: object.samples, headSamples: object.samples.filter((s) => s.name === 'hitnormal'), tailSamples: object.samples, playSlidingSamples: false }
  }
  return { samples: object.samples, headSamples: object.samples, tailSamples: [], playSlidingSamples: false }
}

/**
 * 滑条的时长：直接用解析器的 `sliderDurationMs`，不再写一份。它只读 `time`、`controlPoints`、`expectedDistance`、`slides`
 * 四个字段，而这四个字段在定形后的 `Slider` 上取值不变（`parser.ts` 的 `finalizeHitObject` 原样存入）。
 */
function sliderRowEndTime(beatmap: Beatmap, slider: Slider): number {
  return slider.time + sliderDurationMs(beatmap, {
    time: slider.time,
    controlPoints: slider.controlPoints,
    expectedDistance: slider.expectedDistance,
    slides: slider.slides,
  })
}

/** 转谱种子要读的四个难度字段（转谱前的原谱值）。 */
export type SeedDifficulty = Pick<DifficultySection, 'hpDrainRate' | 'circleSize' | 'overallDifficulty' | 'approachRate'>

/**
 * 对应 C# `Math.Round(double)` / `MathF.Round` 默认的 `MidpointRounding.ToEven`（银行家舍入）。与 `columns.ts` 的同名函数逐字相同；
 * 那一份没有导出，本文件单独放一份，两份都只在这里与 `columns.ts` 对照。
 */
function roundHalfToEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/**
 * 转谱的随机种子（官方 `ManiaBeatmapConverter.cs:64`）：
 *   `(int)MathF.Round(DrainRate + CircleSize) * 20 + (int)(OverallDifficulty * 41.2) + (int)MathF.Round(ApproachRate)`。
 * 四个字段都是 C# `float`：先过 float32（`fround32`），和也是 float 加法；`MathF.Round` 用银行家舍入；
 * `OverallDifficulty * 41.2` 是 float 乘 double，截断向零。
 */
export function maniaConversionSeed(difficulty: SeedDifficulty): number {
  const hpPlusCs = fround32(fround32(difficulty.hpDrainRate) + fround32(difficulty.circleSize))
  return roundHalfToEven(hpPlusCs) * 20 + Math.trunc(fround32(difficulty.overallDifficulty) * 41.2) + roundHalfToEven(fround32(difficulty.approachRate))
}

/** 转盘的时长（毫秒）：官方 `SpinnerPatternGenerator.cs:26` 先把 `EndTime` 截成 int，再减起点（`:42`、`:85`、`:46`）。 */
function spinnerDurationMs(spinner: Spinner): number {
  return Math.trunc(spinner.endTime) - spinner.time
}

/** 转盘是否转成长条：时长 ≥ 100 ms（`SpinnerPatternGenerator.cs:42`）。 */
function spinnerIsHold(spinner: Spinner): boolean {
  return spinnerDurationMs(spinner) >= 100
}

/** 官方 `NotEnoughColumnsException`（`LegacyPatternGenerator.cs:196-202`）：没有任何候选列。 */
export class NotEnoughColumnsError extends Error {
  constructor() {
    super('There were not enough columns to complete conversion.')
  }
}

/**
 * 上一个图案占用的列（官方 `Pattern.ColumnHasObject` / `ColumnWithObjects`，`Pattern.cs:29、34`）。
 * 原生谱面上它恒为空：官方 `lastPattern` 初值是空的（`ManiaBeatmapConverter.cs:53`），且只在 HitCircle 与 Slider 生成器时才更新（`:228-229`），
 * 原生谱面里这两个生成器不会被用到。所以避开分支对整张原生谱面不可达，只有单测能用非空的上一个图案去走它。
 */
export const NO_PREVIOUS_PATTERN: ReadonlySet<number> = new Set<number>()

/**
 * `FindAvailableColumn`（`LegacyPatternGenerator.cs:139-169`）：初始列不被上一个图案占用就直接返回（不抽随机数）；
 * 否则先确认下界到上界之间还有空列（没有则抛 `NotEnoughColumnsError`），再一直重抽，直到抽到空列。每次重抽消耗一次随机数。
 */
function findAvailableColumn(random: LegacyRandom, lowerBound: number, upperBound: number, initial: number, occupied: ReadonlySet<number>): number {
  if (!occupied.has(initial)) return initial
  let hasValid = false
  for (let i = lowerBound; i < upperBound; i++) {
    if (!occupied.has(i)) {
      hasValid = true
      break
    }
  }
  if (!hasValid) throw new NotEnoughColumnsError()
  let column = initial
  do {
    column = random.nextRange(lowerBound, upperBound)
  } while (occupied.has(column))
  return column
}

/**
 * 转盘的列（官方 `SpinnerPatternGenerator.cs:44-68`）。
 *   - 8 键、带 finish 采样、时长 < 1000 ms：第 0 列，不抽随机数（`:46-48`）。
 *   - 其余：先用 `GetRandomColumn(下界)` 抽初始列（一次 `Random.Next`，上界不含，`LegacyPatternGenerator.cs:191`），
 *     上一个图案占满所有列时不避开（`SpinnerPatternGenerator.cs:28-30` 的 `None`），否则用 `findAvailableColumn` 避开。
 *   - 下界 = `RandomStart`：8 键为 1，其余为 0（`LegacyPatternGenerator.cs:34`）。
 */
export function spinnerColumn(random: LegacyRandom, totalColumns: number, spinner: Spinner, previousColumns: ReadonlySet<number>): number {
  if (totalColumns === 8 && spinnerDurationMs(spinner) < 1000 && spinner.samples.some((s) => s.name === 'hitfinish')) return 0
  const lowerBound = totalColumns === 8 ? 1 : 0
  const initial = random.nextRange(lowerBound, totalColumns)
  if (previousColumns.size >= totalColumns) return initial
  return findAvailableColumn(random, lowerBound, totalColumns, initial, previousColumns)
}

/** 转谱选项。缺省时种子用谱面自己的 `difficulty`，与 `ManiaBeatmapConverter` 的种子语义一致（谱面未烤 mod 时）。 */
export interface ColumnConversionOptions {
  /**
   * 种子用的难度（转谱前的原谱值，`WorkingBeatmap.cs:284`）。谱面若已烤过 mod（HR/EZ 改了 HP、CS、AR），调用方必须传原谱的，
   * 否则种子与官方不同、转盘的列也会不同。缺省用 `beatmap.difficulty`。
   */
  readonly seedDifficulty?: SeedDifficulty
  /** 测试用：每个物件转完之后调一次（`index` 为输入顺序，`random` 为这张谱共用的 PRNG，读它的状态即可核对抽取次数）。 */
  readonly onObjectConverted?: (index: number, random: LegacyRandom) => void
}

/**
 * 把解析后的物件（按谱面顺序，`beatmap.hitObjects`）转成列物件，**顺序与输入一一对应**：
 * 难度模型按 `legacySort` 重排、游玩按 `ManiaRuleset` 的构造循环编号，两边都依赖这个对应。
 * 整张谱面共用一个 `LegacyRandom`，种子由 `maniaConversionSeed` 给出，按物件顺序消耗（只有转盘消耗，见 `spinnerColumn`）。
 *
 * - 圆圈：单点。
 * - 转盘：时长 ≥ 100 ms 为长条（`playSlidingSamples = false`），否则单点（`spinnerColumn`、`columnSamples`）。
 * - 类型 128（`maniaHold`）：长条，头采样 = 物件采样，尾采样为空，`playSlidingSamples = false`。
 * - 滑条：长条，止 = 起 + `sliderDurationMs`，`playSlidingSamples = true`，头采样 = `nodeSamples[0]`，尾采样 = `nodeSamples[last]`。
 */
export function toColumnObjects(beatmap: Beatmap, totalColumns: number, options: ColumnConversionOptions = {}): ColumnObject[] {
  const random = new LegacyRandom(maniaConversionSeed(options.seedDifficulty ?? beatmap.difficulty))
  return beatmap.hitObjects.map((object, index) => {
    const converted = toColumnObject(beatmap, object, totalColumns, random)
    options.onObjectConverted?.(index, random)
    return converted
  })
}

function toColumnObject(beatmap: Beatmap, object: HitObject, totalColumns: number, random: LegacyRandom): ColumnObject {
  if (object.kind === 'spinner') return spinnerToColumnObject(random, totalColumns, object)
  const column = columnFromX(object.x, totalColumns)
  if (object.kind === 'maniaHold' || object.kind === 'slider') {
    const sampling = columnSamples(object)
    return {
      kind: 'hold',
      column,
      headTime: object.time,
      tailTime: object.kind === 'slider' ? sliderRowEndTime(beatmap, object) : object.endTime,
      playSlidingSamples: sampling.playSlidingSamples,
      samples: sampling.samples,
      headSamples: sampling.headSamples,
      tailSamples: sampling.tailSamples,
    }
  }
  return { kind: 'tap', column, time: object.time, samples: object.samples }
}

function spinnerToColumnObject(random: LegacyRandom, totalColumns: number, spinner: Spinner): ColumnObject {
  const column = spinnerColumn(random, totalColumns, spinner, NO_PREVIOUS_PATTERN)
  if (!spinnerIsHold(spinner)) return { kind: 'tap', column, time: spinner.time, samples: spinner.samples }
  const sampling = columnSamples(spinner)
  return {
    kind: 'hold',
    column,
    headTime: spinner.time,
    tailTime: spinner.time + spinnerDurationMs(spinner),
    playSlidingSamples: sampling.playSlidingSamples,
    samples: sampling.samples,
    headSamples: sampling.headSamples,
    tailSamples: sampling.tailSamples,
  }
}
