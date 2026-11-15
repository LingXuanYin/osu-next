// Beatmap → catch 需要模拟的完整落下物件流：果实(fruit)/大水滴(droplet)/小水滴(tinyDroplet)/香蕉
// (banana)，按时间排序、带 hyperdash 目标标记。逐字对照 ppy/osu 的
// `osu.Game.Rulesets.Catch.Objects.{JuiceStream,BananaShower,Banana}`、
// `osu.Game.Rulesets.Catch.Beatmaps.CatchBeatmapProcessor`、
// `osu.Game.Rulesets.Objects.SliderEventGenerator`、`osu.Game.Utils.LegacyRandom`
// （`git show pinned-b11b274d:<path>` 只读核对）。
//
// 与 `src/difficulty/catch/objectModel.ts`（13 号票，星级计算专用）的关系：那个模块**故意**跳过
// TinyDroplet/BananaShower——星级/满连黄金值三个用例都不触碰这两类物件（见该文件头注释）。本模块
// 服务真实游玩，两类都要生成，因此不能直接复用那个模块，只能复用它已经验证过的"单次翻转"事件生成
// 结构（Head/Tick/Repeat/Tail 的 `pathProgress` 原样不翻转、只有 `time` 按 `reversed` 翻一次），
// 在此基础上补 LegacyLastTick 锚点与 tiny droplet 插值——见下面 `generateJuiceStreamEvents` 与
// `convertSlider` 的头注释。
//
// **归档的已知缺陷，本模块的核心修复目标**：归档对 tiny droplet 位置做了"转换阶段翻一次进度、
// 共享的滑条路径求值又翻一次"的双重翻转（`baseline-survey` 记录的数值反例：slides=2、跨段 500ms
// 时官方应得 `positionAt(0.072)`，归档算出 `positionAt(0.928)` = `positionAt(1-0.072)`）。本模块
// 的 tiny droplet 插值只在 `pathProgress`（原始、未翻转，`SliderEventDescriptor.PathProgress` 的
// 语义就是"沿路径 0=起点 1=终点的原始进度"）空间里线性插值一次，再喂给 `positionAtProgress` 求值
// 一次——全程只翻转一次（翻转已经隐含在 LegacyLastTick 自己的 `1 - progress` 公式与 tick 事件的
// `reversed ? 1-pathProgress : pathProgress`（只翻 time，不翻 pathProgress）里），不存在第二次翻转。

import type { Beatmap, HitObject, HitSample } from '../../beatmap/types.ts'
import type { HitSamplePlayback } from '../types.ts'
import { applyHardRockOffset, type HardRockOffsetState } from '../../mods/catchHardRockOffset.ts'
import { computeSliderGeometry, positionAtProgress, type SliderGeometry } from '../../beatmap/sliderPath.ts'
import { computeComboInformation } from '../../beatmap/comboInformation.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { LegacyDrainObject } from '../../scoring/healthProcessor.ts'
import { LegacyRandom } from './legacyRandom.ts'
import { PLAYFIELD_WIDTH, catcherPlateHalfWidth, BASE_DASH_SPEED } from './geometry.ts'

// 28b-fix 号：opus 核实证伪——tiny droplet/droplet/banana 三类的采样此前全部照抄了原始滑条/转盘
// 的 `samples`，与官方逐字不符：
//   - TinyDroplet：`JuiceStream.cs:96-101`（`AddNested(new TinyDroplet { StartTime, X })`）——
//     完全不赋值 `Samples`，`TinyDroplet` 继承的默认 `Samples` 是空集合；`DrawableHitObject.
//     LoadSamples`（`:390-397`）在没有采样时直接 `return`，官方**不发声**。
//   - Droplet：`JuiceStream.cs:81` `dropletSamples = Samples.Select(s => s.With("slidertick"))`
//     （`:121` 用在 `AddNested(new Droplet { Samples = dropletSamples, ... })`）——逐条把原始滑条
//     `Samples` 数组里每一项的 `Name` 改成 `"slidertick"`，其余字段（bank/volume/index/filename）
//     不变。default 皮肤已经支持 `${bank}-slidertick`（`src/skin/audio/hitSounds.ts` 的
//     `EXTRA_SPECS`），不需要额外接线。
//   - Banana：`Banana.cs:26-30` 默认采样是 `BananaHitSampleInfo`，`LookupNames` 固定覆写成
//     `["Gameplay/metronomelow", "Gameplay/catch-banana"]`（`:46-53`）——**这两个字符串是指向
//     `ppy.osu.Game.Resources` 内部资源的查找路径**（`docs/FORMATS.md` 逐条核对自官方公开
//     skinning wiki 的可覆盖打击音文件列表里完全没有这两个名字，不是 `legacyNames.ts` 那种"格式
//     本身公开约定的文件名"），按 CLAUDE.md 版权判据**不可抄**——本模块改用一个原创的内部逻辑名
//     （`BANANA_LOOKUP_NAME`，与官方字符串无关），`skinOnly:true` 让它跳过谱面自带归档解析（这个
//     原创名不可能出现在任何真实 `.osz`/`.osk` 里，直接查皮肤即可）；`.osk` 真实旧皮肤是否也提供
//     这两个官方名字的音效文件未有出处佐证 `docs/FORMATS.md` 没有列出，本模块不建立候选，写进最终
//     报告"已知偏离"。音高 `0.77 + BananaIndex*0.006`——`DrawableBanana.cs:78-82`
//     （`BananaShower.cs:38-45` 的 `count` 就是逐个香蕉的 `BananaIndex`，从 0 起）——直接抄
//     （数值写在 `osu.Game/*.cs` 里，按判据可抄）。
//   - Fruit（head/tail/repeat）：28c-B 号已补齐——按 `GetNodeSamples(nodeIndex)`（`IHasRepeats.cs:46-48`）
//     逐节点取样，不再统一用整条滑条的 `samples`，见 `buildNestedFromEvents` 的 `nodeIndex` 实现。

/** 28b-fix 号：catch 香蕉音效的默认皮肤内部逻辑名——**不是**任何官方字符串，纯本模块自造，
 *  `src/skin/audio/hitSounds.ts` 的 `EXTRA_SPECS` 里有对应的合成音色。 */
const BANANA_LOOKUP_NAME = 'catch-banana-hit'

/** `HitObject.CreateHitSampleInfo()`（`osu.Game/Rulesets/Objects/HitObject.cs:229-243`）默认参数
 *  版的等价物：取物件自己 `samples` 数组里 `name==='hitnormal'` 的那一条，取不到时退化成官方
 *  `new HitSampleInfo(sampleName)` 的默认值（`normal` bank、`volume:100`、无自定义序号/文件名）。
 *  droplet/banana 都要从"原始物件的 hitnormal 条目"派生自己的采样，抽成一个函数。 */
function baseHitNormalSample(samples: readonly HitSample[]): HitSample {
  return (
    samples.find((s) => s.name === 'hitnormal') ?? {
      name: 'hitnormal',
      normalSet: 'normal',
      additionSet: 'normal',
      index: 0,
      volume: 100,
      filename: '',
    }
  )
}

/** `Samples.Select(s => s.With("slidertick"))`——逐条只改 `name`，其余字段透传。 */
export function toDropletSamples(samples: readonly HitSample[]): readonly HitSamplePlayback[] {
  return samples.map((s) => ({ ...s, name: 'slidertick' }))
}

/** `new Banana.BananaHitSampleInfo(CreateHitSampleInfo())`——`LookupNames` 整体覆写（用本模块的
 *  原创逻辑名，见上面文件头注释的版权判断），`skinOnly` 跳过谱面自带归档，`playbackRate` 按
 *  `BananaIndex` 变调。 */
export function bananaSamples(spinnerSamples: readonly HitSample[], bananaIndex: number): readonly HitSamplePlayback[] {
  const base = baseHitNormalSample(spinnerSamples)
  return [
    {
      ...base,
      lookupNames: [BANANA_LOOKUP_NAME],
      skinOnly: true,
      playbackRate: 0.77 + bananaIndex * 0.006,
    },
  ]
}

export type CatchObjectKind = 'fruit' | 'droplet' | 'tinyDroplet' | 'banana'

export interface CatchHyperDashTarget {
  readonly x: number
  readonly time: number
}

export interface CatchGameplayObject {
  readonly kind: CatchObjectKind
  /** ms，物件到达接盘所在高度（=判定时刻）的谱面时间。 */
  readonly time: number
  /** osu!pixel，playfield 空间（0..512）。 */
  readonly x: number
  /** 满分判定档：fruit=Great、droplet=LargeTickHit、tinyDroplet=SmallTickHit、banana=LargeBonus。 */
  readonly maxResult: HitResult
  /** 官方 `ComboIndexWithOffsets`（`CatchHitObject.cs:158-182`），嵌套物件与父物件同值。谱面层的连击色按它取（`LegacyBeatmapSkin.cs:89-90`），
   *  玩家层与内置层按 `indexInBeatmap + 1`（48g，`PalpableCatchHitObject.cs:51`）；连击组的分界（`isLastInCombo`）也看它。仅供渲染消费。 */
  readonly comboIndexWithOffsets: number
  /** 39c 修复轮 2：官方 `CatchHitObject.IndexInBeatmap`（`CatchBeatmapProcessor.PostProcess`：
   *  `int index = 0; foreach (var obj in Beatmap.HitObjects.OfType<CatchHitObject>()) { obj.
   *  IndexInBeatmap = index; foreach (nested) nested.IndexInBeatmap = index; index++; }`）——
   *  按**顶层**物件（circle/slider/spinner，对应 Fruit/JuiceStream/BananaShower）从 0 起递增，
   *  与 `newCombo` 无关（不像 `comboIndexWithOffsets` 只在新连击组开始时才变）；一个 JuiceStream/
   *  BananaShower 产出的所有嵌套物件（droplet/tinyDroplet/banana）共享同一个父物件的序号。
   *  渲染消费两处：`Fruit.GetVisualRepresentation(indexInBeatmap) = indexInBeatmap % 4`（见 `CatchPlayfieldRenderer.ts` 的 `kindElementName`，
   *  只有 `kind==='fruit'` 读）；48g 起玩家层与内置层的连击色序号 `indexInBeatmap + 1`（`PalpableCatchHitObject.cs:51`，见 `comboColourTint`）。 */
  readonly indexInBeatmap: number
  /** 39c 修复轮 2：官方 `HitObject.Kiai`（`HitObject.cs:158`：`controlPointInfo.EffectPointAt(
   *  StartTime + control_point_leniency).KiaiMode`，`control_point_leniency=1`ms，`:37`）——
   *  `ApplyDefaults` 对每个物件（含嵌套）各自用**自己的** `StartTime` 求一次，不是从父物件继承，
   *  见本文件 `convertBeatmapToCatchObjects` 结尾的统一装配步骤（用物件自己算好的 `time` 求值，
   *  比在四个构造点各自查一遍更不容易漏改）。仅供 `Catcher.OnNewResult`（`CatcherAnimationState`
   *  切换 Idle/Kiai）消费，见 `CatchRuleset.ts` 的 `judge()`。 */
  readonly kiai: boolean
  /** `CatchBeatmapProcessor.initialiseHyperDash` 的产出——只在 fruit/droplet 上可能非空
   *  （banana/tinyDroplet 恒为 null，官方候选集本就把它们排除在外，见 `computeHyperDashTargets`）。 */
  hyperDashTarget: CatchHyperDashTarget | null
  /** 28b 号票（不在本模块原始所有权内，最小追加字段——见 28b-hitsounds 最终报告）：接住时播放的
   *  采样组。28b-fix 号：tinyDroplet/droplet/banana 三类已经按官方各自的真实来源修正——见文件
   *  头注释。28c-B 号：fruit（head/tail/repeat）也已按 `GetNodeSamples(nodeIndex)`
   *  （`IHasRepeats.cs:46-48`）逐节点取样，四类均已对齐官方各自的来源，不再有整条滑条统一
   *  `samples` 的近似。 */
  readonly samples: readonly HitSamplePlayback[]
}

export interface CatchConvertResult {
  /** 按时间升序排好的完整物件流——判定/渲染都读这一份。 */
  readonly objects: readonly CatchGameplayObject[]
  /** 按"原始 HitObject"分组的 HP 拟合搜索输入（`LegacyDrainingHealthProcessor.computeDrainRate` 的
   *  `topLevelObjects` 参数）——JuiceStream/BananaShower 各自的嵌套判定要作为一组喂给拟合搜索，
   *  不能拆散成独立的瞬时物件（那是 `applyBeatmap` 默认派生逻辑的近似，仅对零/单物件谱面够用，
   *  见 `healthProcessor.ts` 头注释）。 */
  readonly legacyDrainObjects: readonly LegacyDrainObject[]
}

const CATCH_CONVERT_RNG_SEED = 1337
/** `SliderEventGenerator.TAIL_LENIENCY`。 */
const TAIL_LENIENCY = -36
/** 病态谱面的防御性上限（每个 span 的 tick 数）——本仓库没有官方等价的 `MAX_TOTAL_TICKS` 常量，
 *  这里是本模块自己加的安全帽，只为防止极端谱面把标签页拖死，不是数值 parity 的一部分。 */
const MAX_TICKS_PER_SPAN = 10000

function clampX(x: number): number {
  return Math.min(PLAYFIELD_WIDTH, Math.max(0, x))
}

/** `LegacyRulesetExtensions.GetPrecisionAdjustedBeatLength` 的 `"fruits"` 分支（与 `"osu"` 共享同一段
 *  clamp [10,1000]，taiko/mania 是 [10,10000]，catch 与 osu! 分到同一支，逐字对照
 *  `objectModel.ts` 的同名私有函数——那边没导出，这里按同一公式独立实现一份）。 */
function precisionAdjustedBeatLength(sliderVelocityMultiplier: number, beatLength: number): number {
  const sliderVelocityAsBeatLength = -100 / sliderVelocityMultiplier
  const bpmMultiplier = sliderVelocityAsBeatLength < 0 ? Math.min(1000, Math.max(10, Math.fround(-sliderVelocityAsBeatLength))) / 100.0 : 1
  return beatLength * bpmMultiplier
}

interface SliderEvent {
  readonly kind: 'head' | 'tick' | 'repeat' | 'tail' | 'legacyLastTick'
  readonly time: number
  /** 沿路径的原始（未按 span 翻转）进度，0=路径起点，1=路径终点——见文件头注释。 */
  readonly pathProgress: number
}

/**
 * `SliderEventGenerator.Generate`，含 `LegacyLastTick`（catch 专属需要，官方注释原文："We need to
 * keep the LegacyLastTick *only* for osu!catch conversion, which relies on it to generate tiny
 * ticks correctly"）。
 */
function generateSliderEvents(spanDuration: number, tickDistanceRaw: number, pathDistance: number, spanCount: number, velocity: number): SliderEvent[] {
  const length = Math.min(100000, pathDistance)
  const tickDistance = Math.min(length, Math.max(0, tickDistanceRaw))
  const minDistanceFromEnd = velocity * 10

  const events: SliderEvent[] = [{ kind: 'head', time: 0, pathProgress: 0 }]

  for (let span = 0; span < spanCount; span++) {
    const spanStartTime = span * spanDuration
    const reversed = span % 2 === 1

    if (tickDistance !== 0 && Number.isFinite(tickDistance)) {
      const ticks: SliderEvent[] = []
      let guard = 0
      for (let d = tickDistance; d <= length && guard < MAX_TICKS_PER_SPAN; d += tickDistance, guard++) {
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

  const totalDuration = spanCount * spanDuration
  const finalSpanIndex = spanCount - 1
  const finalSpanStartTime = finalSpanIndex * spanDuration
  const legacyLastTickTime = Math.max(totalDuration / 2, finalSpanStartTime + spanDuration + TAIL_LENIENCY)
  let legacyLastTickProgress = (legacyLastTickTime - finalSpanStartTime) / spanDuration
  if (spanCount % 2 === 0) legacyLastTickProgress = 1 - legacyLastTickProgress

  events.push({ kind: 'legacyLastTick', time: legacyLastTickTime, pathProgress: legacyLastTickProgress })
  events.push({ kind: 'tail', time: totalDuration, pathProgress: spanCount % 2 })

  return events
}

interface NestedBuild {
  readonly objects: CatchGameplayObject[]
  readonly nestedMaxResults: HitResult[]
}

/**
 * `JuiceStream.CreateNestedHitObjects`：把 `generateSliderEvents` 的事件流转成 Fruit/Droplet/
 * TinyDroplet，并按官方一致的顺序消费 `rng`（TinyDroplet 的 `±20px` XOffset、Droplet 的一次
 * 被丢弃的"旋转"采样，Fruit 不消费）。`startTime`/`juiceStreamEffectiveX` 是这个 JuiceStream 在
 * 谱面里的绝对时间/X 基准；`geometry` 是这个滑条自己的折线化路径（`positionAtProgress` 只认
 * 单个 span 的 0..1 进度，span 方向翻转已经体现在 `pathProgress` 本身，不需要再翻一次）。
 */
function buildNestedFromEvents(
  events: readonly SliderEvent[],
  startTime: number,
  juiceStreamEffectiveX: number,
  geometry: SliderGeometry,
  comboIndexWithOffsets: number,
  rng: LegacyRandom,
  samples: readonly HitSample[],
  nodeSamples: readonly HitSample[][],
): NestedBuild {
  const objects: CatchGameplayObject[] = []
  const nestedMaxResults: HitResult[] = []
  // 28b-fix 号：droplet 独立算一份"改名为 slidertick"的采样组，tinyDroplet 恒不发声——见文件
  // 头注释。
  // 28c-B 号：fruit（head/tail/repeat）改按 `GetNodeSamples(nodeIndex)`（`IHasRepeats.cs:46-48`）
  // 逐节点取样——`nodeIndex` 只在 head/repeat/tail 事件上才自增（tick/legacyLastTick 不计入），
  // 与官方 `JuiceStream.cs:118-133` 的 `nodeIndex++` 位置一致；越界（`nodeIndex >=
  // NodeSamples.Count`）退回整条滑条的 `samples`，同一条 `GetNodeSamples` 语义。
  const dropletSamples = toDropletSamples(samples)
  let nodeIndex = 0

  let lastEvent: SliderEvent | null = null

  for (const e of events) {
    if (lastEvent) {
      // `(int)e.Time - (int)lastEvent.Value.Time`：整数截断是官方为对齐 stable 特意加的。
      const sinceLastTick = Math.trunc(startTime + e.time) - Math.trunc(startTime + lastEvent.time)
      if (sinceLastTick > 80) {
        let timeBetweenTiny = sinceLastTick
        while (timeBetweenTiny > 100) timeBetweenTiny /= 2

        for (let t = timeBetweenTiny; t < sinceLastTick; t += timeBetweenTiny) {
          const progress = lastEvent.pathProgress + (t / sinceLastTick) * (e.pathProgress - lastEvent.pathProgress)
          const pos = positionAtProgress(geometry, progress)
          // 19i 段 A（D384）：官方 `X = EffectiveX + Path.PositionAt(…).X`（JuiceStream.cs:106）不夹，是 float 和；
          // 偏移按这个未夹的 OriginalX 夹到 `[−OriginalX, 512 − OriginalX]`（CatchBeatmapProcessor.cs:104，
          // `Math.Clamp(int, float, float)`，`WIDTH − OriginalX` 是 float 减）；最后 `EffectiveX = Clamp(OriginalX + XOffset, 0, 512)`
          // （CatchHitObject.cs:72，float 和）。本仓之前先夹 originalX 再夹偏移，路径越过 512 时差最多 20px。
          const originalX = Math.fround(juiceStreamEffectiveX + pos.x)
          const rawOffset = rng.nextRange(-20, 20)
          const offset = Math.min(Math.fround(PLAYFIELD_WIDTH - originalX), Math.max(-originalX, rawOffset))
          objects.push({
            kind: 'tinyDroplet',
            time: startTime + lastEvent.time + t,
            x: clampX(Math.fround(originalX + offset)),
            maxResult: HitResult.SmallTickHit,
            comboIndexWithOffsets,
            // 39c 修复轮 2：占位值，`convertBeatmapToCatchObjects` 结尾按 `[pushStart, objects.
            // length)` 统一装配真实的 `indexInBeatmap`/`kiai`（见该处注释）——这里不知道自己在
            // 顶层物件里的下标，也拿不到 `beatmap.controlPoints`。
            indexInBeatmap: -1,
            kiai: false,
            hyperDashTarget: null,
            // 28b-fix 号：`TinyDroplet` 官方从不赋值 `Samples`——恒不发声，见文件头注释。
            samples: [],
          })
        }
      }
    }
    lastEvent = e

    if (e.kind === 'tick') {
      const pos = positionAtProgress(geometry, e.pathProgress)
      objects.push({
        kind: 'droplet',
        time: startTime + e.time,
        // 19i 段 A：官方 `X = EffectiveX + Path.PositionAt(…).X` 是 float 和（JuiceStream.cs:123），XOffset = 0，EffectiveX = clamp。
        x: clampX(Math.fround(juiceStreamEffectiveX + pos.x)),
        maxResult: HitResult.LargeTickHit,
        comboIndexWithOffsets,
        indexInBeatmap: -1, // 占位，见上方 tinyDroplet 分支同名注释。
        kiai: false,
        hyperDashTarget: null,
        // 28b-fix 号：`dropletSamples = Samples.Select(s => s.With("slidertick"))`，见文件头注释。
        samples: dropletSamples,
      })
      nestedMaxResults.push(HitResult.LargeTickHit)
      rng.next() // `rng.Next(); // osu!stable retrieved a random droplet rotation`——只推进流，丢弃结果。
    } else if (e.kind === 'head' || e.kind === 'tail' || e.kind === 'repeat') {
      const pos = positionAtProgress(geometry, e.pathProgress)
      const fruitSamples = nodeIndex < nodeSamples.length ? nodeSamples[nodeIndex]! : samples
      nodeIndex++
      objects.push({
        kind: 'fruit',
        time: startTime + e.time,
        // 19i 段 A：同上，Fruit 的 X = EffectiveX + PositionAt.X 是 float 和（JuiceStream.cs:134）。
        x: clampX(Math.fround(juiceStreamEffectiveX + pos.x)),
        maxResult: HitResult.Great,
        comboIndexWithOffsets,
        indexInBeatmap: -1, // 占位，见上方 tinyDroplet 分支同名注释。
        kiai: false,
        hyperDashTarget: null,
        samples: fruitSamples,
      })
      nestedMaxResults.push(HitResult.Great)
    }
    // 'legacyLastTick' 本身不产出嵌套物件，只更新 lastEvent 供下一段 tiny droplet 用。
  }

  return { objects, nestedMaxResults }
}

function convertCircle(object: Extract<HitObject, { kind: 'circle' }>, comboIndexWithOffsets: number): { object: CatchGameplayObject; drain: LegacyDrainObject } {
  const fruit: CatchGameplayObject = {
    kind: 'fruit',
    time: object.time,
    // 8b（D387）：不夹。HR 读的是未夹的 OriginalX（官方 CatchBeatmapConverter.cs:69，Fruit 分支的 X 原样交出）；
    // 写进对象的 x 由顶层循环写入时决定：不开 HR 时 clampX，开 HR 时用 applyHardRockOffset 已夹的 effectiveX（8c）。
    x: object.x,
    maxResult: HitResult.Great,
    comboIndexWithOffsets,
    indexInBeatmap: -1, // 占位，见 `buildNestedFromEvents` 同名注释——由调用方顶层循环统一装配。
    kiai: false,
    hyperDashTarget: null,
    samples: object.samples,
  }
  return { object: fruit, drain: { startTimeMs: object.time, endTimeMs: object.time, maxResult: HitResult.Great } }
}

function convertSlider(beatmap: Beatmap, sliderObj: Extract<HitObject, { kind: 'slider' }>, comboIndexWithOffsets: number, rng: LegacyRandom): { objects: CatchGameplayObject[]; drain: LegacyDrainObject } {
  const geometry = computeSliderGeometry(sliderObj.controlPoints, sliderObj.expectedDistance)
  const pathDistance = geometry.distance

  const isZeroLength = Math.abs(pathDistance) < 1e-7
  const repeatCount = isZeroLength ? 0 : Math.max(0, sliderObj.slides - 1)
  const spanCount = repeatCount + 1

  const timingPoint = beatmap.controlPoints.timingPointAt(sliderObj.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(sliderObj.time)

  const beatLength = precisionAdjustedBeatLength(difficultyPoint.sliderVelocity, timingPoint.beatLength)
  const velocity = (100 * beatmap.difficulty.sliderMultiplier) / beatLength
  const scoringDistance = velocity * timingPoint.beatLength
  const tickDistanceMultiplier = beatmap.formatVersion < 8 ? 1 / difficultyPoint.sliderVelocity : 1
  const tickDistance = (scoringDistance / beatmap.difficulty.sliderTickRate) * tickDistanceMultiplier

  const duration = (spanCount * pathDistance) / velocity
  const spanDuration = spanCount > 0 ? duration / spanCount : 0

  const juiceStreamEffectiveX = clampX(sliderObj.x)

  if (!Number.isFinite(spanDuration) || spanDuration <= 0 || !Number.isFinite(velocity) || velocity <= 0) {
    // 退化滑条（零速度/零跨度）：退化成单个果实，镜像 `convertCircle`——没有可供 `SliderEventGenerator`
    // 求值的合法时间轴，官方在这种输入上本就不构成合法谱面，这里只做防御，不追求逐字对齐。
    const fruit: CatchGameplayObject = {
      kind: 'fruit',
      time: sliderObj.time,
      x: juiceStreamEffectiveX,
      maxResult: HitResult.Great,
      comboIndexWithOffsets,
      indexInBeatmap: -1, // 占位，见 `buildNestedFromEvents` 同名注释——由调用方顶层循环统一装配。
      kiai: false,
      hyperDashTarget: null,
      samples: sliderObj.samples,
    }
    return { objects: [fruit], drain: { startTimeMs: sliderObj.time, endTimeMs: sliderObj.time, maxResult: HitResult.Great } }
  }

  const events = generateSliderEvents(spanDuration, tickDistance, pathDistance, spanCount, velocity)
  const { objects, nestedMaxResults } = buildNestedFromEvents(
    events,
    sliderObj.time,
    juiceStreamEffectiveX,
    geometry,
    comboIndexWithOffsets,
    rng,
    sliderObj.samples,
    sliderObj.nodeSamples,
  )

  const endTime = sliderObj.time + spanCount * spanDuration
  return {
    objects,
    drain: { startTimeMs: sliderObj.time, endTimeMs: endTime, maxResult: HitResult.IgnoreHit, nestedMaxResults },
  }
}

/** `BananaShower.createBananas`，逐字移植（含"int 截断对齐 stable"与"间距减半直到 <=100ms"的
 *  搜索）。`x` 用 `rng.NextDouble() * CatchPlayfield.WIDTH`（`Banana.OriginalX` 默认 0，
 *  `EffectiveX = OriginalX + XOffset` 因此就是这个随机值本身）。 */
function convertSpinner(spinner: Extract<HitObject, { kind: 'spinner' }>, comboIndexWithOffsets: number, rng: LegacyRandom): { objects: CatchGameplayObject[]; drain: LegacyDrainObject } {
  const startTime = Math.trunc(spinner.time)
  const endTime = Math.trunc(spinner.endTime)
  // ⚠️ **`spacing` 与循环变量 `time` 都必须按 float32 走**：官方
  // `BananaShower.createBananas` 里是 `float spacing = (float)(EndTime - StartTime)` 与
  // `for (float time = startTime; time <= endTime; time += spacing)` ——**两个都是 32 位**。
  // 用 double 累加会让舍入误差比官方小，于是在末尾多挤进一次迭代（多生成一个香蕉）。
  // 官方自己造了一张名字就叫 `spinner-precision` 的夹具来钉死这条：该图 double 累加得 129 个物件、
  // float32 累加得 128 个，期望值正是 128。
  let spacing = Math.fround(spinner.endTime - spinner.time)
  while (spacing > 100) spacing = Math.fround(spacing / 2)

  const objects: CatchGameplayObject[] = []
  const nestedMaxResults: HitResult[] = []

  if (spacing > 0) {
    let guard = 0
    for (
      let time = Math.fround(startTime);
      time <= endTime && guard < MAX_TICKS_PER_SPAN;
      time = Math.fround(time + spacing), guard++
    ) {
      const x = Math.fround(rng.nextDouble() * PLAYFIELD_WIDTH) // 19i 段 A：官方 `(float)(rng.NextDouble() * WIDTH)`（CatchBeatmapProcessor.cs:83）。
      rng.next() // banana type（丢弃）
      rng.next() // banana rotation（丢弃）
      rng.next() // banana colour（丢弃）
      objects.push({
        kind: 'banana',
        time,
        x: clampX(x),
        maxResult: HitResult.LargeBonus,
        comboIndexWithOffsets,
        indexInBeatmap: -1, // 占位，见 `buildNestedFromEvents` 同名注释——由调用方顶层循环统一装配。
        kiai: false,
        hyperDashTarget: null,
        // 28b-fix 号：`BananaIndex = count`（`BananaShower.cs:38-45`）——`guard` 本身就是从 0 起
        // 逐次递增的循环计数，与官方 `count++` 同一个量。`bananaSamples` 见文件头注释。
        samples: bananaSamples(spinner.samples, guard),
      })
      nestedMaxResults.push(HitResult.LargeBonus)
    }
  }

  return {
    objects,
    drain: { startTimeMs: spinner.time, endTimeMs: spinner.endTime, maxResult: HitResult.IgnoreHit, nestedMaxResults },
  }
}

/**
 * `CatchBeatmapProcessor.initialiseHyperDash`，原地修改 `objects` 里 fruit/droplet 各自的
 * `hyperDashTarget`（tinyDroplet/banana 恒不参与，官方候选集用 `h is Fruit || (h is Droplet &&
 * h is not TinyDroplet)` 显式排除）。`objects` 必须已经按时间升序排好。
 */
function computeHyperDashTargets(objects: readonly CatchGameplayObject[], circleSize: number): void {
  const palpable = objects.filter((o) => o.kind === 'fruit' || o.kind === 'droplet')
  const halfCatcherWidth = catcherPlateHalfWidth(circleSize)

  let lastDirection = 0
  let lastExcess = halfCatcherWidth

  for (let i = 0; i < palpable.length - 1; i++) {
    const current = palpable[i]!
    const next = palpable[i + 1]!

    current.hyperDashTarget = null

    const thisDirection = next.x > current.x ? 1 : -1
    // 19i 段 A：官方 `(int)next.StartTime − (int)current.StartTime − 1000f/60f/4`（CatchBeatmapProcessor.cs:240）：
    // int 减 int 得 int，再减 float 常量，结果是 float。
    const timeToNext = Math.fround(Math.trunc(next.time) - Math.trunc(current.time) - Math.fround(Math.fround(1000 / 60) / 4))
    // 官方 `Math.Abs(nextObject.EffectiveX − currentObject.EffectiveX)`（:241）：EffectiveX 的差是 float 减，Math.Abs 也是 float。
    const distanceToNext = Math.abs(Math.fround(next.x - current.x)) - (lastDirection === thisDirection ? lastExcess : halfCatcherWidth)
    const distanceToHyper = Math.fround(timeToNext * BASE_DASH_SPEED - distanceToNext) // 官方 `(float)(…)`（:242）。

    if (distanceToHyper < 0) {
      current.hyperDashTarget = { x: next.x, time: next.time }
      lastExcess = halfCatcherWidth
    } else {
      lastExcess = Math.min(Math.max(distanceToHyper, 0), halfCatcherWidth)
    }
    lastDirection = thisDirection
  }
}

/** 谱面 → 完整 catch 落下物件流 + HP 拟合搜索的分组输入。唯一入口，`CatchRuleset.loadBeatmap`
 *  与本票的转换测试都只应该调用这一个函数。 */
export interface CatchConvertOptions {
  /** 对应官方 `CatchBeatmapProcessor.HardRockOffsets`（由 `CatchModHardRock` 置 true）。
   *
   * ⚠️ **开不开它会改变整条随机数流**：官方 `ApplyPositionOffsets` 里只有 Fruit 分支是
   * `if (HardRockOffsets) applyHardRockOffset(...)`，而 `applyHardRockOffset` 自己要消费随机数；
   * BananaShower / JuiceStream 两个分支则**无条件**消费。所以 HR 不只是"给果实加个偏移"，
   * 它会让后面所有香蕉/水滴的随机结果整体错位——这正是官方为 HR 单独准备了
   * `hardrock-*` 系列夹具的原因。 */
  readonly hardRockOffsets?: boolean
}

export function convertBeatmapToCatchObjects(beatmap: Beatmap, options: CatchConvertOptions = {}): CatchConvertResult {
  return convertCatchInternal(beatmap, options, null)
}

/**
 * 22c 号票：catch 难度计算读 HR 位置偏移的唯一出口。HR 偏移与随机数流的消费顺序（Fruit 的
 * `applyHardRockOffset`、水滴与香蕉无条件消费）只在本文件 + `catchHardRockOffset.ts` 实现一次；
 * 难度计算的物件模型（`src/difficulty/catch/objectModel.ts`）故意不生成 TinyDroplet / 香蕉，
 * 自己没法复现这条随机数流，所以向这里要结果，而不是再写一份（spec 450：两条路径读同一次 mod 变换）。
 *
 * 返回与 `beatmap.hitObjects` 等长的数组：圆圈（顶层 Fruit）位置是开了 HR 偏移之后的 `EffectiveX`，
 * 其余物件是 `null`（JuiceStream 的嵌套物件与香蕉不受 HR 偏移影响，`CatchBeatmapProcessor.cs:91-107`）。
 */
export function catchHardRockFruitPositions(beatmap: Beatmap): readonly (number | null)[] {
  const positions: (number | null)[] = beatmap.hitObjects.map(() => null)
  convertCatchInternal(beatmap, { hardRockOffsets: true }, (hitObjectIndex, effectiveX) => {
    positions[hitObjectIndex] = effectiveX
  })
  return positions
}

function convertCatchInternal(
  beatmap: Beatmap,
  options: CatchConvertOptions,
  onTopLevelFruit: ((hitObjectIndex: number, effectiveX: number) => void) | null,
): CatchConvertResult {
  const objects: CatchGameplayObject[] = []
  const legacyDrainObjects: LegacyDrainObject[] = []
  const rng = new LegacyRandom(CATCH_CONVERT_RNG_SEED)
  const hardRockOffsets = options.hardRockOffsets === true

  // 官方 `ApplyPositionOffsets` 的两个游标：Fruit 分支读写它们，JuiceStream 分支**无条件覆写**
  // （且带着官方源码里两个标着 "Todo: BUG!!" 的 stable 兼容行为：位置用最后一个控制点而不是
  // 求值出来的路径终点、时间用滑条**起点**而不是终点）。BananaShower 分支完全不碰它们。
  let hrState: HardRockOffsetState = { lastPosition: null, lastStartTime: 0 }

  // 39e（D378）：谱面层的连击色序号取官方 `CatchHitObject.UpdateComboInformation`（`CatchHitObject.cs:158-182`）的 `ComboIndexWithOffsets`
  // （48g：玩家层与内置层不用它，用 `indexInBeatmap + 1`，见 `CatchGameplayObject.comboIndexWithOffsets`），
  // 与 osu 共用同一个函数（`beatmap/comboInformation.ts`）：香蕉雨永不开新连击、它之后的第一个物件强制新连击、第一个物件按 `ComboOffset + 1` 计。
  // 官方对 `HitObjects.OfType<CatchHitObject>()` 逐个算，本仓的顶层物件序号 `indexInBeatmap` 就是同一个下标。
  const comboInformation = computeComboInformation(beatmap.hitObjects.filter((ho) => ho.kind !== 'maniaHold'))
  // 39c 修复轮 2：官方 `CatchBeatmapProcessor.PostProcess` 的 `index`——从 0 起，每个顶层
  // `CatchHitObject`（circle/slider/spinner，下面 `continue` 掉的 maniaHold 除外）递增一次，
  // 与 newCombo 无关。见 `CatchGameplayObject.indexInBeatmap` 头注释。
  let indexInBeatmap = -1

  for (let hitObjectIndex = 0; hitObjectIndex < beatmap.hitObjects.length; hitObjectIndex++) {
    const ho = beatmap.hitObjects[hitObjectIndex]!
    if (ho.kind === 'maniaHold') continue // catch 谱面不应出现，防御性跳过。
    indexInBeatmap++

    const comboIndexWithOffsets = comboInformation[indexInBeatmap]!.comboIndexWithOffsets

    // 39c 修复轮 2：这个顶层物件即将 push 进 `objects` 的区间起点——处理完（switch 分支结束）后，
    // 统一给 `[pushStart, objects.length)` 这一段装配真实的 `indexInBeatmap`/`kiai`（上面各
    // `convert*`/`buildNestedFromEvents` 构造点写的都是占位值）。一个顶层物件产出的全部嵌套物件
    // （droplet/tinyDroplet/banana）在这里被统一盖上同一个 `indexInBeatmap`，与官方
    // `nested.IndexInBeatmap = index`（同一个 `index`，不为每个嵌套物件单独分配）一致。
    const pushStart = objects.length

    if (ho.kind === 'circle') {
      const { object, drain } = convertCircle(ho, comboIndexWithOffsets)
      if (hardRockOffsets) {
        const r = applyHardRockOffset(object.x, object.time, hrState, rng)
        hrState = r.nextState
        // 8c（D387）：`applyHardRockOffset` 的 effectiveX 就是官方 EffectiveX（所有分支都已夹到 [0,512]，CatchHitObject.cs:72），直接写入。
        objects.push({ ...object, x: r.effectiveX })
      } else {
        objects.push({ ...object, x: clampX(object.x) })
      }
      onTopLevelFruit?.(hitObjectIndex, objects[objects.length - 1]!.x)
      legacyDrainObjects.push(drain)
    } else if (ho.kind === 'slider') {
      // 官方在 JuiceStream 分支**无条件**（不看 HardRockOffsets）覆写这两个游标，
      // 并且刻意保留了两处 stable 的 bug（源码里就标着 "Todo: BUG!!"）：
      //   - 位置用**最后一个控制点**而不是求值出来的路径终点；
      //   - 时间用滑条的 **StartTime** 而不是 EndTime（官方注释：引用得太早了）。
      // 逐字照搬，不要"修正"，否则 HR 夹具的果实位置会整体对不上。
      // 官方 `lastPosition = juiceStream.OriginalX + ControlPoints[^1].Position.X`（CatchBeatmapProcessor.cs:93）：float 和。
      const lastControlPoint = ho.controlPoints.length > 0 ? ho.controlPoints[ho.controlPoints.length - 1]! : null
      hrState = {
        lastPosition: Math.fround(ho.x + (lastControlPoint ? lastControlPoint.position.x : 0)),
        lastStartTime: ho.time,
      }
      const { objects: nested, drain } = convertSlider(beatmap, ho, comboIndexWithOffsets, rng)
      objects.push(...nested)
      legacyDrainObjects.push(drain)
    } else if (ho.kind === 'spinner') {
      const { objects: nested, drain } = convertSpinner(ho, comboIndexWithOffsets, rng)
      objects.push(...nested)
      legacyDrainObjects.push(drain)
    }

    // 39c 修复轮 2：统一装配这个顶层物件产出的全部对象（见 `pushStart` 定义处注释）——
    // `indexInBeatmap` 恒定；`kiai` 按每个对象**自己的** `time` 各自求值（官方 `ApplyDefaults`
    // 对每个嵌套物件用它自己的 `StartTime`，不是继承父物件的 kiai 状态，见 `CatchGameplayObject.
    // kiai` 头注释）。`effectPointAt` 内部有自己的缓存/二分查找，这里对同一个顶层物件的多个
    // 嵌套对象各查一次是官方同款的开销，不额外优化。
    for (let i = pushStart; i < objects.length; i++) {
      const o = objects[i]!
      objects[i] = {
        ...o,
        indexInBeatmap,
        kiai: beatmap.controlPoints.effectPointAt(o.time + 1).kiaiMode,
      }
    }
  }

  // `CatchBeatmap.GetPalpableObjects`：`.OrderBy(h => h.StartTime)`，LINQ `OrderBy` 是稳定排序。
  objects.sort((a, b) => a.time - b.time)
  computeHyperDashTargets(objects, beatmap.difficulty.circleSize)

  return { objects, legacyDrainObjects }
}
