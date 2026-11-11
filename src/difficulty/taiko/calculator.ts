// 对照 `osu.Game.Rulesets.Taiko.Difficulty.TaikoDifficultyCalculator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs` 只读核对）。
//
// 只做 current（16 号票 Note 6：不建 classic 分支）。跨模式转谱不做（`objectModel.ts` 头注释），
// `isConvert` 因此恒为 `false`，只在"关"的那一侧被 golden 用例覆盖（nomod/DT 都不是跨模式转谱）。
// **22g 号票：`isRelax` 按 `mods.includes('RX')`**（`TaikoDifficultyCalculator.cs:46,220,222`：colour 不计、stamina 除以 1.5），
// 由 `difficulty/oracle.test.mts` 对照官方 oracle 验收。
//
// **22c 号票：mods 在本函数内部按官方顺序施加**（`DifficultyCalculator.cs:183-186` 求的是
// `GetPlayableBeatmap(ruleset, mods)`，顺序见 `osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`）：
// 转谱读原谱（`buildTaikoBeatmapModel(beatmap)`，调用方传的就是原谱）→ HR/EZ 的标量
// （`applyModsToDifficulty('taiko', …)`，与游玩共用 `src/mods/applyModsToBeatmap.ts`）→ 转谱之后的读数
// 用改后难度：`TaikoDifficultyHitObject` 的判定窗（ApplyDefaults 的改后 OD）与
// `beatmap.Difficulty.SliderMultiplier`（`TaikoDifficultyCalculator.cs` 的 `CreateDifficultyHitObjects`
// 传入的是可玩谱面的值）→ 变速（`clockRateForMods`）。
//
// **DrumRoll/Swell 的时长在当前官方算法下不影响这里算出的任何数字**——`objectModel.ts` 头注释
// 记录了逐文件核对的过程（`EndTime`/`Duration` 只在 pp 模拟专用的 `TaikoLegacyScoreSimulator`
// 里出现，星级路径上的三个 evaluator 对非 Hit 物件只做 `kind !== 'hit'` 的二元短路）。
// 本文件仍然通过 `objectModel.ts` 完整实现 1.4 倍率与 tick 间隔计算（ticket 要求"在原生路径上生效"），
// 只是这条路径对 golden 星级不可观测——`calculator.test.mts` 的消融测试用 `EndTime` 置零验证了这一点。

import type { Beatmap } from '../../beatmap/types.ts'
import { clockRateForMods } from '../rateMods.ts'
import type { SelectedModSettings } from '../../mods/modSettings.ts'
import { applyModsToDifficulty } from '../../mods/applyModsToBeatmap.ts'
import { randomSeedOf } from '../../mods/modSettingsConsumers.ts'
import { pow, norm, reverseLerp } from '../mathUtils.ts'
import { NEVER_YIELD_GATE, type ChunkGate } from '../chunkYield.ts'
import { buildTaikoBeatmapModel } from './objectModel.ts'
import { TaikoDifficultyHitObject, odToGreatHitWindow } from './preprocessing.ts'
import { processAndAssignColourData } from './colour/preprocessor.ts'
import { processAndAssignRhythmData } from './rhythm/preprocessor.ts'
import { Rhythm } from './skills/rhythm.ts'
import { Reading } from './skills/reading.ts'
import { Colour } from './skills/colour.ts'
import { Stamina } from './skills/stamina.ts'

/** `TaikoDifficultyCalculator.Version`。 */
export const TAIKO_DIFFICULTY_VERSION = 20260706

const DIFFICULTY_MULTIPLIER = 0.084375
const RHYTHM_SKILL_MULTIPLIER = 0.77 * DIFFICULTY_MULTIPLIER
const READING_SKILL_MULTIPLIER = 0.1 * DIFFICULTY_MULTIPLIER
const COLOUR_SKILL_MULTIPLIER = 0.375 * DIFFICULTY_MULTIPLIER
const STAMINA_SKILL_MULTIPLIER = 0.445 * DIFFICULTY_MULTIPLIER

/** 本仓库范围内恒为 `false`，见头注释。RX 不是常量：`calculateTaikoDifficulty` 按 `mods.includes('RX')` 传进 `combinePeaks`（22g）。 */
const IS_CONVERT = false

export interface TaikoDifficultyAttributes {
  readonly starRating: number
  readonly maxCombo: number
  readonly mechanicalDifficulty: number
  readonly rhythmDifficulty: number
  readonly readingDifficulty: number
  readonly colourDifficulty: number
  readonly staminaDifficulty: number
  readonly monoStaminaFactor: number
  readonly consistencyFactor: number
  readonly staminaTopStrains: number
}

const EMPTY_ATTRIBUTES: TaikoDifficultyAttributes = {
  starRating: 0,
  maxCombo: 0,
  mechanicalDifficulty: 0,
  rhythmDifficulty: 0,
  readingDifficulty: 0,
  colourDifficulty: 0,
  staminaDifficulty: 0,
  monoStaminaFactor: 0,
  consistencyFactor: 0,
  staminaTopStrains: 0,
}

export async function calculateTaikoDifficulty(
  beatmap: Beatmap,
  mods: readonly string[] = [],
  gate: ChunkGate = NEVER_YIELD_GATE,
  settings?: SelectedModSettings,
): Promise<TaikoDifficultyAttributes> {
  if (beatmap.hitObjects.length === 0) return EMPTY_ATTRIBUTES

  // 转谱读原谱（D111 的难度路径一半），之后的读数用施加了 HR/EZ 的可玩难度，见头注释。
  const model = buildTaikoBeatmapModel(beatmap, mods.includes('RD') ? randomSeedOf('taiko', settings ?? {}) : null)
  const playableDifficulty = applyModsToDifficulty('taiko', beatmap.difficulty, mods, settings)
  const clockRate = clockRateForMods(mods, settings)
  const rawGreatHitWindow = odToGreatHitWindow(playableDifficulty.overallDifficulty)
  const globalSliderVelocity = playableDifficulty.sliderMultiplier

  const difficultyHitObjects: TaikoDifficultyHitObject[] = []
  const centreObjects: TaikoDifficultyHitObject[] = []
  const rimObjects: TaikoDifficultyHitObject[] = []
  const noteObjects: TaikoDifficultyHitObject[] = []

  // 对应官方 `for (int i = 2; i < beatmap.HitObjects.Count; i++)`：跳过前两个物件——taiko 的
  // 第一个 DifficultyHitObject 从第三个谱面物件开始，不是第二个（与 osu!/catch/mania 都不同）。
  for (let i = 2; i < model.objects.length; i++) {
    const dho = new TaikoDifficultyHitObject(
      model.objects[i],
      model.objects[i - 1],
      clockRate,
      difficultyHitObjects,
      centreObjects,
      rimObjects,
      noteObjects,
      difficultyHitObjects.length,
      beatmap,
      globalSliderVelocity,
      rawGreatHitWindow,
    )
    difficultyHitObjects.push(dho)
  }

  // 颜色/节奏预处理是链建完之后的第二遍，不是随每个物件构造增量做的。
  processAndAssignColourData(difficultyHitObjects)
  processAndAssignRhythmData(noteObjects)

  const rhythm = new Rhythm(mods)
  const reading = new Reading(mods)
  const colour = new Colour(mods)
  const stamina = new Stamina(mods, false, IS_CONVERT)
  const singleColourStamina = new Stamina(mods, true, IS_CONVERT)

  for (const dho of difficultyHitObjects) {
    rhythm.process(dho)
    reading.process(dho)
    colour.process(dho)
    stamina.process(dho)
    singleColourStamina.process(dho)
    await gate.tick()
  }

  const staminaDifficultyValue = stamina.difficultyValue()

  const rhythmSkill = rhythm.difficultyValue() * RHYTHM_SKILL_MULTIPLIER
  const readingSkill = reading.difficultyValue() * READING_SKILL_MULTIPLIER
  const colourSkill = colour.difficultyValue() * COLOUR_SKILL_MULTIPLIER
  const staminaSkill = staminaDifficultyValue * STAMINA_SKILL_MULTIPLIER
  const monoStaminaSkill = singleColourStamina.difficultyValue() * STAMINA_SKILL_MULTIPLIER
  const monoStaminaFactor = staminaSkill === 0 ? 1 : pow(monoStaminaSkill / staminaSkill, 5)

  const staminaDifficultStrains = stamina.countTopWeightedStrains(staminaDifficultyValue)

  // taiko 没有做 pattern integration，所以另外两个 skill 相对 rhythm 做加权。
  const patternMultiplier = pow(staminaSkill * colourSkill, 0.1)
  const strainLengthBonus = 1 + 0.15 * reverseLerp(staminaDifficultStrains, 1000, 1555)

  const isRelax = mods.includes('RX')
  const { difficulty: combinedRating, consistencyFactor } = combinedDifficultyValue(rhythm, reading, colour, stamina, patternMultiplier, strainLengthBonus, isRelax)
  const starRating = rescale(combinedRating * 1.4)

  const skillRating = starRating / (rhythmSkill + readingSkill + colourSkill + staminaSkill)

  const rhythmDifficulty = rhythmSkill * skillRating
  const readingDifficulty = readingSkill * skillRating
  const colourDifficulty = colourSkill * skillRating
  const staminaDifficulty = staminaSkill * skillRating
  const mechanicalDifficulty = colourDifficulty + staminaDifficulty

  return {
    starRating,
    maxCombo: model.maxCombo,
    mechanicalDifficulty,
    rhythmDifficulty,
    readingDifficulty,
    colourDifficulty,
    staminaDifficulty,
    monoStaminaFactor,
    consistencyFactor,
    staminaTopStrains: staminaDifficultStrains,
  }
}

function combinePeaks(
  rhythmPeaks: readonly number[],
  readingPeaks: readonly number[],
  colourPeaks: readonly number[],
  staminaPeaks: readonly number[],
  patternMultiplier: number,
  strainLengthBonus: number,
  isRelax: boolean,
): number[] {
  const combinedPeaks: number[] = []

  for (let i = 0; i < colourPeaks.length; i++) {
    const rhythmPeak = rhythmPeaks[i] * RHYTHM_SKILL_MULTIPLIER * patternMultiplier
    const readingPeak = readingPeaks[i] * READING_SKILL_MULTIPLIER
    const colourPeak = isRelax ? 0 : colourPeaks[i] * COLOUR_SKILL_MULTIPLIER
    let staminaPeak = staminaPeaks[i] * STAMINA_SKILL_MULTIPLIER * strainLengthBonus
    // 可用手指数按 150% 放大，转谱或 relax 都是如此。
    staminaPeak /= IS_CONVERT || isRelax ? 1.5 : 1.0

    const peak = norm(2, norm(1.5, colourPeak, staminaPeak), rhythmPeak, readingPeak)

    // 0 强度的区间整体排除，避免退化为最坏情况排序复杂度（官方注释举了 /b/2351871 这个例子）；
    // 这些区间本来就不贡献难度。
    if (peak > 0) combinedPeaks.push(peak)
  }

  return combinedPeaks
}

function combinedDifficultyValue(
  rhythm: Rhythm,
  reading: Reading,
  colour: Colour,
  stamina: Stamina,
  patternMultiplier: number,
  strainLengthBonus: number,
  isRelax: boolean,
): { difficulty: number; consistencyFactor: number } {
  const peaks = combinePeaks(rhythm.getCurrentStrainPeaks(), reading.getCurrentStrainPeaks(), colour.getCurrentStrainPeaks(), stamina.getCurrentStrainPeaks(), patternMultiplier, strainLengthBonus, isRelax)

  if (peaks.length === 0) return { difficulty: 0, consistencyFactor: 0 }

  let difficulty = 0
  let weight = 1
  for (const strain of [...peaks].sort((a, b) => b - a)) {
    difficulty += strain * weight
    weight *= 0.9
  }

  const hitObjectStrainPeaks = combinePeaks(
    rhythm.getObjectDifficulties(),
    reading.getObjectDifficulties(),
    colour.getObjectDifficulties(),
    stamina.getObjectDifficulties(),
    patternMultiplier,
    strainLengthBonus,
    isRelax,
  )

  if (hitObjectStrainPeaks.length === 0) return { difficulty: 0, consistencyFactor: 0 }

  const sortedDescending = [...hitObjectStrainPeaks].sort((a, b) => b - a)
  const topCount = 1 + Math.floor(hitObjectStrainPeaks.length / 20)
  const topAverageHitObjectStrain = sortedDescending.slice(0, topCount).reduce((a, b) => a + b, 0) / topCount

  const sum = hitObjectStrainPeaks.reduce((a, b) => a + b, 0)
  const consistencyFactor = sum / (topAverageHitObjectStrain * hitObjectStrainPeaks.length)

  return { difficulty, consistencyFactor }
}

/** `TaikoDifficultyCalculator.rescale`。 */
function rescale(sr: number): number {
  if (sr < 0) return sr
  return 10.43 * Math.log(sr / 8 + 1)
}
