// `TaikoDifficultyHitObject`：难度计算实际消费的物件包装，含 mono/note 序列下标、颜色/节奏数据、
// EffectiveBPM。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Difficulty.Preprocessing.DifficultyHitObject.cs` +
// `osu.Game.Rulesets.Taiko.Difficulty.Preprocessing.TaikoDifficultyHitObject.cs`
// （`git show pinned-b11b274d:<path>` 只读核对）。

import type { Beatmap } from '../../beatmap/types.ts'
import { fround32, difficultyRange } from '../difficultyRanges.ts'
import type { DeltaTimedDifficultyHitObject } from '../strainDecaySkill.ts'
import type { HasInterval } from './utils/intervalGrouping.ts'
import { TaikoColourData } from './colour/data.ts'
import { TaikoRhythmData } from './rhythm/data.ts'
import type { TaikoObject } from './objectModel.ts'

/** `TaikoHitWindows.GREAT_WINDOW_RANGE = (50, 35, 20)`，taiko 专属，不与 osu!/catch 共用同一套常量。 */
const GREAT_WINDOW_RANGE = { min: 50, mid: 35, max: 20 } as const

/** `TaikoHitWindows.SetDifficulty`：只需要 Great 窗口——taiko 难度计算只用得到它。 */
export function odToGreatHitWindow(overallDifficulty: number): number {
  const od = fround32(overallDifficulty)
  return Math.floor(difficultyRange(od, GREAT_WINDOW_RANGE.min, GREAT_WINDOW_RANGE.mid, GREAT_WINDOW_RANGE.max)) - 0.5
}

export class TaikoDifficultyHitObject implements DeltaTimedDifficultyHitObject, HasInterval {
  readonly index: number
  readonly baseObject: TaikoObject
  readonly startTime: number
  readonly endTime: number
  readonly deltaTime: number
  readonly clockRate: number
  /** 已按 clockRate 缩放的命中窗口——`DrumRoll`/`Swell` 的 `CreateHitWindows()` 恒为 Empty，
   *  对应官方 `getRawHitWindow` 落到"什么都没有"分支、拿到 0，这里在 `kind !== 'hit'` 时直接短路。 */
  readonly hitWindowGreat: number

  readonly kind: TaikoObject['kind']
  readonly hitType: 'centre' | 'rim' | null

  readonly monoIndex: number
  readonly noteIndex: number

  readonly rhythmData: TaikoRhythmData
  readonly colourData = new TaikoColourData()
  readonly effectiveBPM: number

  private readonly all: readonly TaikoDifficultyHitObject[]
  private readonly monoDifficultyHitObjects: readonly TaikoDifficultyHitObject[] | null
  private readonly noteDifficultyHitObjects: readonly TaikoDifficultyHitObject[]

  constructor(
    baseObject: TaikoObject,
    lastObject: TaikoObject,
    clockRate: number,
    all: readonly TaikoDifficultyHitObject[],
    centreHitObjects: TaikoDifficultyHitObject[],
    rimHitObjects: TaikoDifficultyHitObject[],
    noteObjects: TaikoDifficultyHitObject[],
    index: number,
    beatmap: Beatmap,
    globalSliderVelocity: number,
    rawGreatHitWindow: number,
  ) {
    this.baseObject = baseObject
    this.all = all
    this.index = index
    this.clockRate = clockRate

    this.deltaTime = (baseObject.startTime - lastObject.startTime) / clockRate
    this.startTime = baseObject.startTime / clockRate
    this.endTime = baseObject.endTime / clockRate

    this.kind = baseObject.kind
    this.hitType = baseObject.kind === 'hit' ? baseObject.hitType : null

    this.hitWindowGreat = this.kind === 'hit' ? (2 * rawGreatHitWindow) / clockRate : 0

    if (baseObject.kind === 'hit') {
      const monoList = baseObject.hitType === 'centre' ? centreHitObjects : rimHitObjects
      this.monoIndex = monoList.length
      monoList.push(this)
      this.monoDifficultyHitObjects = monoList

      this.noteIndex = noteObjects.length
      noteObjects.push(this)
    } else {
      this.monoIndex = 0
      this.monoDifficultyHitObjects = null
      this.noteIndex = 0
    }
    // 官方对每个物件都持有同一个（仍在增长中的）`noteObjects` 列表引用，`PreviousNote`/`NextNote`
    // 读到的永远是"当前已知的最终状态"——不是构造时的快照。这里同样持有引用，不做拷贝。
    this.noteDifficultyHitObjects = noteObjects

    // 官方注释原文："Using `hitObject.StartTime` causes floating point error differences"——
    // 故意先除后乘做一次往返，不能简写成直接读 `baseObject.startTime`。
    const normalisedStartTime = this.startTime * clockRate

    const timingPoint = beatmap.controlPoints.timingPointAt(normalisedStartTime)
    const currentSliderVelocity = calculateSliderVelocity(beatmap, globalSliderVelocity, normalisedStartTime, clockRate)
    this.effectiveBPM = bpmOf(timingPoint.beatLength) * currentSliderVelocity

    this.rhythmData = new TaikoRhythmData(this)
  }

  previous(skipCount = 0): TaikoDifficultyHitObject | null {
    const i = this.index - (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  next(skipCount = 0): TaikoDifficultyHitObject | null {
    const i = this.index + (skipCount + 1)
    return i >= 0 && i < this.all.length ? this.all[i] : null
  }

  previousMono(backwardsIndex: number): TaikoDifficultyHitObject | null {
    if (this.monoDifficultyHitObjects === null) return null
    const i = this.monoIndex - (backwardsIndex + 1)
    return i >= 0 && i < this.monoDifficultyHitObjects.length ? this.monoDifficultyHitObjects[i] : null
  }

  nextMono(forwardsIndex: number): TaikoDifficultyHitObject | null {
    if (this.monoDifficultyHitObjects === null) return null
    const i = this.monoIndex + (forwardsIndex + 1)
    return i >= 0 && i < this.monoDifficultyHitObjects.length ? this.monoDifficultyHitObjects[i] : null
  }

  previousNote(backwardsIndex: number): TaikoDifficultyHitObject | null {
    const i = this.noteIndex - (backwardsIndex + 1)
    return i >= 0 && i < this.noteDifficultyHitObjects.length ? this.noteDifficultyHitObjects[i] : null
  }

  nextNote(forwardsIndex: number): TaikoDifficultyHitObject | null {
    const i = this.noteIndex + (forwardsIndex + 1)
    return i >= 0 && i < this.noteDifficultyHitObjects.length ? this.noteDifficultyHitObjects[i] : null
  }

  /** `IHasInterval.Interval => DeltaTime`。 */
  get interval(): number {
    return this.deltaTime
  }
}

function bpmOf(beatLength: number): number {
  return 60000.0 / beatLength
}

/** `TaikoDifficultyHitObject.calculateSliderVelocity`。 */
function calculateSliderVelocity(beatmap: Beatmap, globalSliderVelocity: number, startTime: number, clockRate: number): number {
  const scrollSpeed = effectiveScrollSpeedAt(beatmap, startTime)
  return globalSliderVelocity * scrollSpeed * clockRate
}

/**
 * 对应官方 `ControlPointInfo.EffectPointAt(startTime).ScrollSpeed`。
 *
 * **替代实现，非直接读取**：`src/beatmap/parser.ts` 的 `EffectControlPoint.scrollSpeed` 目前恒为 1
 * ——08 号票的解析器没有实现官方 `LegacyBeatmapDecoder` 里"只有 taiko/mania（onlineRulesetID 1/3）
 * 才把 speedMultiplier 写进 EffectControlPoint.ScrollSpeed"这条 mode 分支（该分支只对 osu!/catch
 * 走 DifficultyControlPoint.SliderVelocity，taiko/mania 走 EffectControlPoint.ScrollSpeed，两者
 * 本该是**同一个 speedMultiplier 数值**，只是挂在不同的控制点类型上）。已用
 * `git show pinned-b11b274d:osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs` 核对到两者赋值用的
 * 是同一个局部变量。这里直接读 `difficultyPointAt(...).sliderVelocity`（08 号票已实现、且数值
 * 与官方 taiko 本该读到的 ScrollSpeed 完全相同）作为替代，不改 `parser.ts`（该文件由 08 号票拥有）。
 */
function effectiveScrollSpeedAt(beatmap: Beatmap, startTime: number): number {
  return beatmap.controlPoints.difficultyPointAt(startTime).sliderVelocity
}
