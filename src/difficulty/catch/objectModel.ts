// 把 `Beatmap`（08 号票的解析结果）转换成 catch 难度计算需要的最小「可接住物件」模型：Fruit/Droplet
// 的有效 X 坐标 + 时间 + hyperdash 标记。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Catch.Beatmaps.{CatchBeatmapConverter,CatchBeatmapProcessor,CatchBeatmap}`、
// `osu.Game.Rulesets.Catch.Objects.{JuiceStream,CatchHitObject}`、
// `osu.Game.Rulesets.Objects.SliderEventGenerator`（`git show pinned-b11b274d:<path>` 只读核对）。
//
// **范围裁剪（均已核实不影响 nomod/DT 星级与 maxCombo，官方三个 golden 用例都不触发这些分支）**：
// - **TinyDroplet 完全不生成**：`CatchDifficultyCalculator.CreateDifficultyHitObjects` 显式跳过它，
//   `CatchBeatmapProcessor.initialiseHyperDash` 的候选集也显式排除它（`h is Droplet && h is not
//   TinyDroplet`），`BeatmapExtensions.GetMaxCombo` 里它的 `MaxResult`（`SmallTickHit`）不在
//   `AffectsCombo()` 的枚举列表里——三处消费方都不需要它，连它专属的 `SliderEventGenerator`
//   `LegacyLastTick` 事件也一并不生成（该事件本就不产出任何嵌套物件，只用于算 TinyDroplet 的时间间隔）。
// - **Spinner→BananaShower 完全不转换**：`BananaShower` 不是 `PalpableCatchHitObject`，它的嵌套物件
//   全部是 `Banana`；`Banana.MaxResult = LargeBonus` 同样不在 `AffectsCombo()` 列表里，`CatchBeatmap
//   .GetPalpableObjects` 因此对一整个 BananaShower 产出**零个**可接住物件——`CreateDifficultyHitObjects`
//   的 `lastObject` 链路会直接跳过转盘，前后两个 Fruit 相当于直接相邻。三个 golden 夹具里出现的转盘
//   因此对星级/combo 没有任何贡献，可以整个不做，不是遗漏。
// - **HR 位置扰动（`ApplyPositionOffsets`/`LegacyRandom`）不在本文件重算**（22c 号票）：随机数流要按
//   顶层物件顺序穿过 TinyDroplet 与香蕉（`CatchBeatmapProcessor.cs:62-111`），本文件不生成这两类物件，
//   复现不了这条流。开了 HR 时（`hardRockOffsets: true`）圆圈的 `EffectiveX` 改取游玩转谱的结果
//   （`src/modes/catch/convert.ts` 的 `catchHardRockFruitPositions`，算法在
//   `src/mods/catchHardRockOffset.ts`）——两条路径读同一次 mod 变换（spec 450），不另写一份。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeSliderGeometry, positionAtProgress } from '../../beatmap/sliderPath.ts'
import { calculateCatchWidth, ALLOWED_CATCH_RANGE } from './scale.ts'
import { catchHardRockFruitPositions } from '../../modes/catch/convert.ts'

/** `CatchPlayfield.WIDTH`。 */
const PLAYFIELD_WIDTH = 512

/** `Catcher.BASE_DASH_SPEED`。 */
const BASE_DASH_SPEED = 1.0

export interface CatchPalpableObject {
  readonly kind: 'fruit' | 'droplet'
  readonly startTime: number
  readonly effectiveX: number
  hyperDashTarget: CatchPalpableObject | null
  distanceToHyperDash: number
}

export interface CatchBeatmapModel {
  /** 按 StartTime 稳定排序（`CatchBeatmap.GetPalpableObjects` 的 `.OrderBy` 语义）后的 Fruit+Droplet。 */
  readonly objects: readonly CatchPalpableObject[]
  /** `CreateDifficultyHitObjects` 里的归一化半宽——含 CS>5.5 的额外收窄，与 hyperdash 用的半宽不同。 */
  readonly halfCatcherWidthForDifficulty: number
  readonly maxCombo: number
}

function clampX(x: number): number {
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, x))
}

/**
 * `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength` 的 `"osu"`/`"fruits"` 分支（clamp [10,1000]）
 * ——catch ruleset 的 `ShortName` 是 `"fruits"`，与 osu! 共享同一段 clamp 范围（taiko/mania 是
 * [10,10000]，不同分支，不能共用同一个实现）。
 */
function precisionAdjustedBeatLength(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(1000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

interface RawJuiceStreamEvent {
  readonly kind: 'head' | 'tick' | 'repeat' | 'tail'
  readonly time: number
  readonly pathProgress: number
}

/**
 * 对应 `SliderEventGenerator.Generate`，只产出会变成 Fruit/Droplet 的四类事件（Head/Tick/Repeat/Tail）
 * ——`LegacyLastTick` 不产出任何嵌套物件（只用于算被本文件裁掉的 TinyDroplet 时间间隔），见头注释。
 */
function generateJuiceStreamEvents(startTime: number, spanDuration: number, tickDistanceRaw: number, pathDistance: number, spanCount: number, velocity: number): RawJuiceStreamEvent[] {
  const length = Math.min(100000, pathDistance)
  const tickDistance = Math.min(length, Math.max(0, tickDistanceRaw))
  const minDistanceFromEnd = velocity * 10

  const events: RawJuiceStreamEvent[] = [{ kind: 'head', time: startTime, pathProgress: 0 }]

  for (let span = 0; span < spanCount; span++) {
    const spanStartTime = startTime + span * spanDuration
    const reversed = span % 2 === 1

    if (tickDistance !== 0 && Number.isFinite(tickDistance)) {
      const ticks: RawJuiceStreamEvent[] = []
      for (let d = tickDistance; d <= length; d += tickDistance) {
        if (d >= length - minDistanceFromEnd) break
        const pathProgress = d / length
        const timeProgress = reversed ? 1 - pathProgress : pathProgress
        ticks.push({ kind: 'tick', time: spanStartTime + timeProgress * spanDuration, pathProgress })
      }
      if (reversed) ticks.reverse()
      events.push(...ticks)
    }

    if (span < spanCount - 1) {
      events.push({ kind: 'repeat', time: spanStartTime + spanDuration, pathProgress: (span + 1) % 2 })
    }
  }

  events.push({ kind: 'tail', time: startTime + spanCount * spanDuration, pathProgress: spanCount % 2 })
  return events
}

/** `hardRockX`：开了 HR 偏移时这个 Fruit 的 `EffectiveX`（来自游玩转谱，见头注释）；`null` 表示无偏移。 */
function convertCircle(object: Extract<HitObject, { kind: 'circle' }>, hardRockX: number | null): CatchPalpableObject[] {
  return [{ kind: 'fruit', startTime: object.time, effectiveX: hardRockX ?? clampX(object.x), hyperDashTarget: null, distanceToHyperDash: 0 }]
}

/** 对应 `JuiceStream.ApplyDefaultsToSelf` + `CreateNestedHitObjects`。 */
function convertSlider(beatmap: Beatmap, sliderObj: Extract<HitObject, { kind: 'slider' }>): CatchPalpableObject[] {
  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance)
  const pathDistance = geometry.distance

  // `ConvertHitObjectParser.createSlider`：零长度滑条的 repeatCount 重置为 0——通用于所有模式的
  // 合法 legacy 转换层，不是 osu! 专属（`osu/objectModel.ts` 同一处注释已核实过一次，这里对 catch
  // 重复应用同一条规则，理由相同）。
  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)

  const beatLength = precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)
  const velocity = (100 * beatmap.difficulty.sliderMultiplier) / beatLength
  const scoringDistance = velocity * timingPoint.beatLength
  // `TickDistanceMultiplier`：< v8 的谱面里 SliderVelocity 没有对 tick 数取补偿，本仓库夹具都是 v14，
  // 这个分支恒为 1，但仍然照官方公式实现，不是省略。
  const tickDistanceMultiplier = beatmap.formatVersion < 8 ? 1 / difficultyPoint.sliderVelocity : 1
  const tickDistance = (scoringDistance / beatmap.difficulty.sliderTickRate) * tickDistanceMultiplier

  const duration = (spanCount * pathDistance) / velocity
  const spanDuration = duration / spanCount

  const events = generateJuiceStreamEvents(sliderObj.time, spanDuration, tickDistance, pathDistance, spanCount, velocity)

  // `X = EffectiveX + Path.PositionAt(...).X`：这里的 `EffectiveX` 是 JuiceStream 自己的
  // （`clamp(OriginalX + XOffset, 0, WIDTH)`，nomod 下 XOffset 恒 0），不是 `OriginalX`。
  const juiceStreamEffectiveX = clampX(sliderObj.x)

  const objects: CatchPalpableObject[] = []
  for (const event of events) {
    // 官方 JuiceStream.cs:123（Droplet）、:134（Fruit）：`X = EffectiveX + Path.PositionAt(...).X`，EffectiveX 与 X 都是 float，
    // 和在 float 上做，结果 fround 之后才是 `X`；clampX 是 `Math.Clamp` 对 float 的同名重载，不再舍入。
    if (event.kind === 'tick') {
      const p = positionAtProgress(geometry, event.pathProgress)
      objects.push({ kind: 'droplet', startTime: event.time, effectiveX: clampX(Math.fround(juiceStreamEffectiveX + p.x)), hyperDashTarget: null, distanceToHyperDash: 0 })
    } else {
      const p = positionAtProgress(geometry, event.pathProgress)
      objects.push({ kind: 'fruit', startTime: event.time, effectiveX: clampX(Math.fround(juiceStreamEffectiveX + p.x)), hyperDashTarget: null, distanceToHyperDash: 0 })
    }
  }
  return objects
}

/** `CatchBeatmapProcessor.initialiseHyperDash`：candidate = Fruit + 非 Tiny 的 Droplet（本文件已经
 *  只生成这两类），按 StartTime 排好序后原地标记。 */
function initialiseHyperDash(objects: readonly CatchPalpableObject[], circleSize: number): void {
  let halfCatcherWidth = calculateCatchWidth(circleSize) / 2
  // Todo（官方注释原文）：这本该用扣除边距后的窄捕获宽度，但为了和 stable 对齐故意用了满宽——
  // 照抄，不要"修正"。
  halfCatcherWidth /= ALLOWED_CATCH_RANGE

  let lastDirection = 0
  let lastExcess = halfCatcherWidth

  for (let i = 0; i < objects.length - 1; i++) {
    const current = objects[i]
    const next = objects[i + 1]

    current.hyperDashTarget = null
    current.distanceToHyperDash = 0

    const thisDirection = next.effectiveX > current.effectiveX ? 1 : -1
    // `(int)nextObject.StartTime - (int)currentObject.StartTime`：整数截断是官方为对齐 stable 特意加的。
    // 19i 段 A（与 convert.ts 的超级冲刺逐行对齐）：官方 `CatchBeatmapProcessor.cs:240` 的 `(int) − (int) − 1000f/60f/4`
    // 是 int 减 float，结果是 float，外层 fround。
    const timeToNext = Math.fround(Math.trunc(next.startTime) - Math.trunc(current.startTime) - Math.fround(Math.fround(1000 / 60) / 4))
    // 官方 `Math.Abs(nextObject.EffectiveX − currentObject.EffectiveX)`（`CatchBeatmapProcessor.cs:241`）：EffectiveX 的差是 float 减。
    const distanceToNext = Math.abs(Math.fround(next.effectiveX - current.effectiveX)) - (lastDirection === thisDirection ? lastExcess : halfCatcherWidth)
    const distanceToHyper = Math.fround(timeToNext * BASE_DASH_SPEED - distanceToNext) // 官方 `(float)(…)`（`CatchBeatmapProcessor.cs:242`）。

    if (distanceToHyper < 0) {
      current.hyperDashTarget = next
      lastExcess = halfCatcherWidth
    } else {
      current.distanceToHyperDash = distanceToHyper
      lastExcess = Math.min(Math.max(distanceToHyper, 0), halfCatcherWidth)
    }

    lastDirection = thisDirection
  }
}

export interface CatchBeatmapModelOptions {
  /** 官方 `CatchBeatmapProcessor.HardRockOffsets`（由 `CatchModHardRock` 置 true，判定见
   *  `catchHardRockOffsetsForMods`）。 */
  readonly hardRockOffsets?: boolean
  /** 22f：`CatchModMirror`（`IApplicableToBeatmap`，相位 P9，在 `PostProcess` 的 hyperdash 之后，`CatchModMirror.cs:20-24`）：每个物件的有效 X 换成 `WIDTH − X`，
   *  hyperdash 的标记与距离不重算（官方不重算）。这一步不是保距变换：官方 oracle 里原生谱 `diffcalc-test.osu` 开 MR 的星级与不开不同（见 `oracle.test.mts` 的 `[MR]` 行）。 */
  readonly mirror?: boolean
}

/** 22c 号票：`beatmap` 必须是已施加 HR/EZ 标量的可玩谱面（hyperdash 与捕获宽度读改后 CS，
 *  对应官方 `PostProcess` 的阶段），见 `calculator.ts`。 */
export function buildCatchBeatmapModel(beatmap: Beatmap, options: CatchBeatmapModelOptions = {}): CatchBeatmapModel {
  const converted: CatchPalpableObject[] = []
  const hardRockX = options.hardRockOffsets === true ? catchHardRockFruitPositions(beatmap) : null

  for (let i = 0; i < beatmap.hitObjects.length; i++) {
    const object = beatmap.hitObjects[i]!
    if (object.kind === 'circle') converted.push(...convertCircle(object, hardRockX?.[i] ?? null))
    else if (object.kind === 'slider') converted.push(...convertSlider(beatmap, object))
    // spinner → BananaShower 产出零个可接住物件（头注释已核实），maniaHold 不会出现在 catch 谱面。
  }

  // `CatchBeatmap.GetPalpableObjects`：`.OrderBy(h => h.StartTime)`，LINQ `OrderBy` 是稳定排序。
  const objects = [...converted].sort((a, b) => a.startTime - b.startTime)

  initialiseHyperDash(objects, beatmap.difficulty.circleSize)
  const mirrored = options.mirror === true ? objects.map((o) => ({ ...o, effectiveX: PLAYFIELD_WIDTH - o.effectiveX })) : objects

  // 官方 CatchDifficultyCalculator.cs:56、59：`float halfCatcherWidth = CalculateCatchWidth(…) * 0.5f;`、
  // `halfCatcherWidth *= 1 - (Math.Max(0, CircleSize - 5.5f) * 0.0625f);`，全是 float，每一步 fround。
  let halfCatcherWidthForDifficulty = calculateCatchWidth(beatmap.difficulty.circleSize) * 0.5
  halfCatcherWidthForDifficulty = Math.fround(halfCatcherWidthForDifficulty * Math.fround(1 - Math.fround(Math.max(0, Math.fround(beatmap.difficulty.circleSize - 5.5)) * 0.0625)))

  return { objects: mirrored, halfCatcherWidthForDifficulty, maxCombo: objects.length }
}
