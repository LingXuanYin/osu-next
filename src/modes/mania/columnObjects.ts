// mania 列物件的转谱（20c 号票）：把解析后的物件变成 mania 的单点与长条，游玩与难度共用这一个函数。
//
// 官方对应：`ManiaBeatmapConverter.ConvertHitObject`（`osu.Game.Rulesets.Mania/Beatmaps/ManiaBeatmapConverter.cs:183-214`）
// 在原生 mania 谱面上，滑条（类型 2）与长条（类型 128）都走 `PassThroughPatternGenerator`，它对每个带时长的物件生成
// `HoldNote`（`PassThroughPatternGenerator.cs:33-47`）：
//   - `PlaySlidingSamples = (LegacyType == Slider) || IHasPath`（:38）；
//   - `NodeSamples = (IHasRepeats)?.NodeSamples ?? CreateDefaultNodeSamples(obj)`（:47），默认 `[obj.Samples, []]`（`HoldNote.cs:140-144`）。
// 长条的头取 `NodeSamples[0]`，尾取 `NodeSamples[Count-1]`（`HoldNote.cs:102-115`，`GetNodeSamples` :130）。
// 转盘（类型 8）不在本模块：20i 号票（DEBTS D323）再处理，这里照旧当单点。
//
// 转谱不放进解析器：解析器的 `kind` 还有别的读者（`osz.ts`、`parser.ts`、`stacking.ts`、`Gameplay.svelte`、
// `songSelectDetails.ts`），在那里改会让它们一起变（见 20c 票面第一段审查裁定 2）。

import type { Beatmap, HitObject, HitSample, Slider } from '../../beatmap/types.ts'
import { sliderDurationMs } from '../../beatmap/parser.ts'
import { columnFromX } from './columns.ts'

/** 单点列物件：圆圈与转盘（转盘照旧单点，20i 再改）。 */
export interface ColumnTapObject {
  readonly kind: 'tap'
  readonly column: number
  readonly time: number
  /** 物件自己的采样组（`GameplaySampleTriggerSource` 的按键反馈与判定音都用它）。 */
  readonly samples: readonly HitSample[]
}

/** 长条列物件：类型 128 长条与 mania 原生谱面里写成滑条的行（后者 `playSlidingSamples` 为真）。 */
export interface ColumnHoldObject {
  readonly kind: 'hold'
  readonly column: number
  /** 头的时刻（= 物件起点）。 */
  readonly headTime: number
  /** 尾的时刻（滑条行 = 起点 + `sliderDurationMs`；类型 128 = 物件的 endTime）。 */
  readonly tailTime: number
  /** 是否发滑行音（`HoldNote.PlaySlidingSamples`）：只有滑条行为真，类型 128 为假。 */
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
 * - 圆圈与转盘（单点）：头 = 物件采样，尾为空，不发滑行音。
 */
export function columnSamples(object: HitObject): ColumnSamples {
  if (object.kind === 'slider') {
    return { samples: object.samples, headSamples: object.nodeSamples[0] ?? [], tailSamples: sliderTailSamples(object), playSlidingSamples: true }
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

/**
 * 把解析后的物件（按谱面顺序，`beatmap.hitObjects`）转成列物件，**顺序与输入一一对应**：
 * 难度模型按 `legacySort` 重排、游玩按 `ManiaRuleset` 的构造循环编号，两边都依赖这个对应。
 *
 * - 圆圈、转盘：单点。
 * - 类型 128（`maniaHold`）：长条，头采样 = 物件采样，尾采样为空，`playSlidingSamples = false`。
 * - 滑条：长条，止 = 起 + `sliderDurationMs`，`playSlidingSamples = true`，头采样 = `nodeSamples[0]`，尾采样 = `nodeSamples[last]`。
 */
export function toColumnObjects(beatmap: Beatmap, totalColumns: number): ColumnObject[] {
  return beatmap.hitObjects.map((object) => toColumnObject(beatmap, object, totalColumns))
}

function toColumnObject(beatmap: Beatmap, object: HitObject, totalColumns: number): ColumnObject {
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
