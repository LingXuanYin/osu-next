// 对照 `osu.Game.Rulesets.Osu.Difficulty.OsuDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs`）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。`Version` 常量对齐官方
// `OsuDifficultyCalculator.Version`，供未来的持久化星级缓存失效判断用——纯内部标记，不是产品可见
// 的版本切换（14 号票草稿 §2.1）。
//
// **22c 号票：mods 在本文件内部按官方顺序施加**（`DifficultyCalculator.cs:183-186` 求
// `GetPlayableBeatmap(ruleset, mods)`，顺序见 `osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`）。调用方传原谱：
// osu! 原生谱的转谱不读难度 → HR/EZ 的标量（第 ③ 步）→ HR 翻转（第 ⑥ 步）→ 堆叠（第 ⑦ 步 `PostProcess`，
// 在 `buildOsuBeatmapModel` 里）→ 变速。③⑥ 两步与游玩共用 `applyModsToBeatmapForRuleset`
// （`src/mods/applyModsToBeatmap.ts`，spec 450）。AP 的四个技能分支见 `skills/*.ts`（D114）。

import type { Beatmap } from '../../beatmap/types.ts'
import { buildOsuBeatmapModel, type OsuBeatmapModel } from './objectModel.ts'
import { buildOsuDifficultyHitObjects } from './preprocessing.ts'
import { Aim } from './skills/aim.ts'
import { Speed } from './skills/speed.ts'
import { Reading } from './skills/reading.ts'
import { Flashlight } from './skills/flashlight.ts'
import { HarmonicSkill } from '../skillBase.ts'
import { clockRateForMods } from '../rateMods.ts'
import { boolSettingOfSelected, type SelectedModSettings } from '../../mods/modSettings.ts'
import { applyModsToBeatmapForRuleset } from '../../mods/applyModsToBeatmap.ts'
import { osuRandomOptionsOf } from '../../modes/osu/osuRandom.ts'
import { norm, pow } from '../mathUtils.ts'
import { NEVER_YIELD_GATE, type ChunkGate } from '../chunkYield.ts'

/** `OsuDifficultyCalculator.Version`。 */
export const OSU_DIFFICULTY_VERSION = 20260706

/** `OsuPerformanceCalculator.PERFORMANCE_NORM_EXPONENT`/`PERFORMANCE_BASE_MULTIPLIER`。 */
const PERFORMANCE_NORM_EXPONENT = 1.1
const PERFORMANCE_BASE_MULTIPLIER = 1.12

export interface OsuDifficultyAttributes {
  readonly starRating: number
  readonly maxCombo: number
  readonly aimRating: number
  readonly speedRating: number
  readonly flashlightRating: number
  readonly readingRating: number
  readonly sliderFactor: number
}

/** `OsuDifficultyCalculator.SumCognitionDifficulty`。 */
function sumCognitionDifficulty(reading: number, flashlight: number): number {
  if (reading <= 0) return flashlight
  if (flashlight <= 0) return reading
  return norm(PERFORMANCE_NORM_EXPONENT, reading, flashlight * Math.min(1.0, Math.max(0.25, flashlight / reading)))
}

/**
 * 官方 `OsuDifficultyCalculator.CreateSkills`（`OsuDifficultyCalculator.cs:173-174`）：
 * `new Flashlight(mods, beatmap.HitObjects.Count)`——`totalObjects` 是**谱面的物件数**（含第一个物件），
 * 不是难度物件数：官方 `CreateDifficultyHitObjects` 从第二个物件起建（`:155`），难度物件比谱面物件少 1。
 * `CalculateTimed` 同样把整张谱面传给 `CreateSkills`（`DifficultyCalculator.cs:123`），逐时刻快照用的也是整谱物件数。
 * 两个调用点共用这一个构造函数，保证 `totalObjects` 不会各写各的（22h-3b：此前传的是难度物件数，
 * `FL` 的长度系数 `0.7 + 0.1·min(1, N/200) + …` 因此在 N=124 时偏 5e-4，星级偏 1.08e-4）。
 */
function createFlashlight(mods: readonly string[], model: OsuBeatmapModel, hasHiddenMod: boolean, onlyFadeApproachCircles: boolean): Flashlight {
  return new Flashlight(mods, model.objects.length, model.radius, { hidden: hasHiddenMod, hiddenOnlyFadeApproachCircles: onlyFadeApproachCircles })
}

/** 22i：osu HD 的 `only_fade_approach_circles`（`OsuModHidden.cs:23-24`）。官方 `Reading.cs:27` 与 `FlashlightEvaluator.cs:74` 都只把
 *  「HD 且没开 OnlyFadeApproachCircles」当作隐藏物件本体；FL 的 HD 加成（`FlashlightEvaluator.cs:92`）只看有没有 HD。 */
function hiddenOnlyFadesApproachCircles(mods: readonly string[], settings: SelectedModSettings | undefined): boolean {
  return mods.includes('HD') && boolSettingOfSelected('osu', settings, 'HD', 'only_fade_approach_circles')
}

/**
 * 官方 `GetPlayableBeatmap(ruleset, mods)` 的最后一步：mods 的 `ApplyToBeatmap` 改写物件。
 * osu! 难度计算读得到的只有 HD 的逐物件 `TimeFadeIn`（`OsuModHidden.cs:35-51`，实现见 `objectModel.ts`）。
 * 两个调用点共用，保证 `hidden` 不会各写各的（22h-3b 第二段）。
 */
export function buildOsuModelForMods(beatmap: Beatmap, mods: readonly string[], settings?: SelectedModSettings): OsuBeatmapModel {
  // 22f：DA（第 ③ 步）、MR（第 ⑥ 步）在 `applyModsToBeatmapForRuleset` 里；RD 在堆叠之后（第 ⑦ 步之后），由物件模型接在 `computeStacking` 的结果上。
  const random = osuRandomOptionsOf(mods, settings)
  return buildOsuBeatmapModel(applyModsToBeatmapForRuleset('osu', beatmap, mods, settings), { hidden: mods.includes('HD'), ...(random ? { random } : {}) })
}

function calculateAimDifficultyRating(difficultyValue: number): number {
  return pow(difficultyValue, 0.63) * 0.02275
}

function calculateDifficultyRating(difficultyValue: number): number {
  return Math.sqrt(difficultyValue) * 0.0675
}

function osuPerformanceFromDifficulty(difficulty: number): number {
  return 4.0 * pow(difficulty, 3)
}

function calculateStarRating(basePerformance: number): number {
  return Math.cbrt(basePerformance * PERFORMANCE_BASE_MULTIPLIER)
}

// 官方 `OsuDifficultyCalculator.CreateDifficultyAttributes` 对空谱面直接 `new OsuDifficultyAttributes { Mods = mods }`——
// 所有数值字段落在 C# `double` 默认值 0（包括 SliderFactor，尽管非空谱面时 SliderFactor 的自然取值范围是 (0,1]）。
const EMPTY_ATTRIBUTES: OsuDifficultyAttributes = { starRating: 0, maxCombo: 0, aimRating: 0, speedRating: 0, flashlightRating: 0, readingRating: 0, sliderFactor: 0 }

export interface TimedOsuDifficultyAttributes {
  readonly time: number
  readonly attributes: OsuDifficultyAttributes
}

/**
 * 对齐 `DifficultyCalculator.Calculate(mods)`：算出整谱的最终难度。
 *
 * `gate` 默认 `NEVER_YIELD_GATE`（不真正让出，`tick()` 只是一次即时 resolve 的 Promise）——worker
 * 里的生产路径会传入 `createChunkGate(...)` 的真实闸门；两者除了运行时是否真的让出事件循环之外，
 * 走的是完全相同的代码与迭代顺序，这就是"插入让出不改变数值结果"这条保证的构造性来源
 * （`chunkYield.ts` 头注释）。`DifficultyCalculator.calculate` 接口本就要求 `Promise` 返回
 * （14 号票草稿 §2.1：2026-07 主线程冻结修复的既有教训），本函数天然满足。
 */
export async function calculateOsuDifficulty(
  beatmap: Beatmap,
  mods: readonly string[] = [],
  gate: ChunkGate = NEVER_YIELD_GATE,
  settings?: SelectedModSettings,
): Promise<OsuDifficultyAttributes> {
  const model = buildOsuModelForMods(beatmap, mods, settings)
  if (model.objects.length === 0) return EMPTY_ATTRIBUTES

  const clockRate = clockRateForMods(mods, settings)
  const hitObjects = buildOsuDifficultyHitObjects(model.objects, clockRate, model.hitWindows.great, model.preemptMs, model.timeFadeInMs, model.radius)

  const includeFlashlight = mods.includes('FL')
  const hasHiddenMod = mods.includes('HD')
  const onlyFade = hiddenOnlyFadesApproachCircles(mods, settings)

  const aim = new Aim(mods, true, model.radius)
  const aimWithoutSliders = new Aim(mods, false, model.radius)
  const speed = new Speed(mods)
  const reading = new Reading(mods, hasHiddenMod && !onlyFade)
  const flashlight = includeFlashlight ? createFlashlight(mods, model, hasHiddenMod, onlyFade) : null

  for (const dho of hitObjects) {
    aim.process(dho)
    aimWithoutSliders.process(dho)
    speed.process(dho)
    reading.process(dho)
    flashlight?.process(dho)
    // 只在这里、两次完整物件处理之间，闸门才有机会真正让出——绝不出现在单个 evaluator 内部。
    await gate.tick()
  }

  return computeAttributesFromProcessedSkills(aim, aimWithoutSliders, speed, reading, flashlight, model.maxCombo)
}

/**
 * 对齐 `DifficultyCalculator.CalculateTimed(mods)`：逐个物件推进，在每个物件的 `EndTime` 记一次
 * 当时的难度快照——用于验证「逐时刻星级收敛到总星级」这条隐藏不变量（`TestTimedExtended`）。
 *
 * 官方实现用一个 `ProgressiveCalculationBeatmap`（只增量暴露到当前为止的 hit object 子集）反复调用
 * `CreateDifficultyHitObjects`/`CreateSkills`，本质是"物件数组前缀 → 独立算一次"。这里直接复用同一批
 * 已经构建好的 `hitObjects`/`skills` 增量 process，数值等价但不必每步重建物件与半径/preempt 这些
 * 谱面级常量（它们本就不随物件前缀变化）。
 */
export function calculateOsuDifficultyTimed(beatmap: Beatmap, mods: readonly string[] = [], settings?: SelectedModSettings): TimedOsuDifficultyAttributes[] {
  const model = buildOsuModelForMods(beatmap, mods, settings)
  if (model.objects.length === 0) return []

  const clockRate = clockRateForMods(mods, settings)
  const hitObjects = buildOsuDifficultyHitObjects(model.objects, clockRate, model.hitWindows.great, model.preemptMs, model.timeFadeInMs, model.radius)

  const includeFlashlight = mods.includes('FL')
  const hasHiddenMod = mods.includes('HD')
  const onlyFade = hiddenOnlyFadesApproachCircles(mods, settings)

  const aim = new Aim(mods, true, model.radius)
  const aimWithoutSliders = new Aim(mods, false, model.radius)
  const speed = new Speed(mods)
  const reading = new Reading(mods, hasHiddenMod && !onlyFade)
  const flashlight = includeFlashlight ? createFlashlight(mods, model, hasHiddenMod, onlyFade) : null

  const results: TimedOsuDifficultyAttributes[] = []

  // `beatmap.HitObjects` 的每一个物件（不是每一个 difficulty hit object，两者相差 1：第一个物件
  // 没有对应的 difficulty hit object）都会推进 `progressiveBeatmap` 并产出一条时刻快照；官方用
  // `difficultyObjects[currentIndex].BaseObject.GetEndTime() <= obj.GetEndTime()` 判断该把哪些
  // difficulty hit object 喂给 skill——这里用物件数组下标直接对齐，等价且更直接。
  let currentIndex = 0
  let maxComboSoFar = comboContributionOf(model.objects[0])

  for (let objIndex = 0; objIndex < model.objects.length; objIndex++) {
    if (objIndex > 0) maxComboSoFar += comboContributionOf(model.objects[objIndex])

    const objEndTime = model.objects[objIndex].endTime

    while (currentIndex < hitObjects.length && hitObjects[currentIndex].baseObject.endTime <= objEndTime) {
      const dho = hitObjects[currentIndex]
      aim.process(dho)
      aimWithoutSliders.process(dho)
      speed.process(dho)
      reading.process(dho)
      flashlight?.process(dho)
      currentIndex++
    }

    const snapshot = computeAttributesFromProcessedSkills(aim, aimWithoutSliders, speed, reading, flashlight, maxComboSoFar)
    // 官方记的时刻是 `obj.GetEndTime()`（圆圈等于 StartTime，滑条/转盘是真正的结束时刻），不是 StartTime。
    results.push({ time: objEndTime, attributes: snapshot })
  }

  return results
}

function comboContributionOf(object: OsuBeatmapModel['objects'][number]): number {
  if (object.kind === 'slider') return object.nested.length
  return 1
}

function computeAttributesFromProcessedSkills(
  aim: Aim,
  aimWithoutSliders: Aim,
  speed: Speed,
  reading: Reading,
  flashlight: Flashlight | null,
  maxCombo: number,
): OsuDifficultyAttributes {
  const aimDifficultyValue = aim.difficultyValue()
  const aimNoSlidersDifficultyValue = aimWithoutSliders.difficultyValue()
  const speedDifficultyValue = speed.difficultyValue()
  const readingDifficultyValue = reading.difficultyValue()

  const sliderFactor = aimDifficultyValue > 0 ? calculateAimDifficultyRating(aimNoSlidersDifficultyValue) / calculateAimDifficultyRating(aimDifficultyValue) : 1

  const aimRating = calculateAimDifficultyRating(aimDifficultyValue)
  const speedRating = calculateDifficultyRating(speedDifficultyValue)
  const readingRating = calculateDifficultyRating(readingDifficultyValue)
  const flashlightRating = flashlight !== null ? calculateDifficultyRating(flashlight.difficultyValue()) : 0.0

  const baseAimPerformance = osuPerformanceFromDifficulty(aimRating)
  const baseSpeedPerformance = HarmonicSkill.difficultyToPerformance(speedRating)
  const baseReadingPerformance = HarmonicSkill.difficultyToPerformance(readingRating)
  const baseFlashlightPerformance = Flashlight.difficultyToPerformance(flashlightRating)
  const baseCognitionPerformance = sumCognitionDifficulty(baseReadingPerformance, baseFlashlightPerformance)

  const basePerformance = norm(PERFORMANCE_NORM_EXPONENT, baseAimPerformance, baseSpeedPerformance, baseCognitionPerformance)

  const starRating = calculateStarRating(basePerformance)

  return { starRating, maxCombo, aimRating, speedRating, flashlightRating, readingRating, sliderFactor }
}
