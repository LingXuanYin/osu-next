// 22 号票：改变谱面属性的 mod（本票范围内只有 HR/EZ）在**会话构造时烤进谱面**——纯函数，
// 输入 `Beatmap` 不被修改，返回一份新的、已经应用完 HR/EZ 的 `Beatmap`。
//
// **两类 mod 不要混**（票面原话）：DT/HT/NC/DC 是时钟速率类 mod，永不出现在本文件——它们只通过
// `difficulty/rateMods.ts` 的 `clockRateForMods` 影响 `AudioClock` 的播放速率，AR preempt/HP drain 与
// osu! / taiko / catch 的命中窗口全部停留在谱面时间（beatmap time），不会被速率二次缩放。本文件如果
// 错误地把 DT/HT 也折算进 `difficulty` 字段，会造成"时钟已经变速 + 判定窗口又被乘了一次速率"的双重
// 缩放——这正是 22 号票验收面 2 要挡住的 bug，因此本文件的 `applyModsToBeatmap` 对 DT/HT/NC/DC
// 完全不读。**唯一的例外是 mania 的判定窗**（22d 号票，D115）：官方 `IManiaRateAdjustmentMod` 让它随
// 速率补偿，但那是 `ManiaHitWindows` 自己的乘数、不是 `difficulty` 字段，由本文件末尾的
// `maniaHitWindowSpeedMultiplierForMods` 单独给出，仍然不进烤谱。
//
// 出处（`git show pinned-b11b274d:<path>` 逐字核对）：
//   - `osu.Game/Rulesets/Mods/ModHardRock.cs`：`DrainRate = min(DrainRate * 1.4, 10)`（四模式共有）
//   - `osu.Game/Rulesets/Mods/ModEasy.cs`：`CircleSize *= 0.5; ApproachRate *= 0.5; DrainRate *= 0.5`
//     （四模式共有，EZ 没有 HR 那种"封顶 10"逻辑，因为缩小不会越界）
//   - `osu.Game.Rulesets.Osu/Mods/{OsuModHardRock,OsuModEasy}.cs`：OD 同 HR/EZ 比例；
//     CS 用专属 1.3 倍率（EZ 场景 CS 沿用基类 ×0.5，OsuModEasy 没有覆写 CS）
//   - `osu.Game.Rulesets.Catch/Mods/{CatchModHardRock,CatchModEasy}.cs`：与 osu! 完全同构
//     （OD ×1.4/CS ×1.3/AR ×1.4 上限 10；EZ 走 `ModEasyWithExtraLives` 的 OD ×0.5）
//   - `osu.Game.Rulesets.Taiko/Mods/{TaikoModHardRock,TaikoModEasy}.cs`：HR 不动 CS/AR（基类
//     `ModHardRock` 只改 HP）；EZ 经基类 `ModEasy` 把 CS/AR 也减半（22d 号票，D118——此前这里写
//     "taiko 不动 CS/AR"，对 HR 对、对 EZ 错）。两者都额外动 OD 与 `SliderMultiplier`（HR ×1.4×4/3，
//     EZ ×0.8）——taiko `SliderMultiplier` 字段就是 `DifficultySection.sliderMultiplier`
//   - `osu.Game.Rulesets.Mania/Mods/{ManiaModHardRock,ManiaModEasy}.cs`：**不改** `difficulty.
//     overallDifficulty`，而是把 `ManiaHitWindows.DifficultyMultiplier` 设成 1.4（HR）/ 1÷1.4（EZ）——
//     这是判定窗口层面的乘法，不是谱面属性层面的折算，OD 相关效果以
//     `maniaHitWindowDifficultyMultiplierForMods` 单独导出——**已于 22b 号票接进**
//     `src/modes/mania/hitWindows.ts`（`ManiaRuleset.loadBeatmap` 调用 `odToManiaHitWindows` 时传入）。
//     烤谱层面：HR 对 mania 只烤 HP（基类 `ModHardRock`）；EZ 经基类 `ModEasy` 烤 HP **与 CS、AR**
//     （`ManiaModEasy` 不覆写 `ApplyToDifficulty`，22d 号票，D118）。mania 的列数取自转谱时的
//     **原谱** CS（`ManiaBeatmapConverter.cs:77-80`），不读这里烤出来的 CS。
//   - `osu.Game.Rulesets.Mania/Mods/IManiaRateAdjustmentMod.cs`：DT/NC/HT/DC 把 `ManiaHitWindows.
//     SpeedMultiplier` 设成各自的 `SpeedChange`——同样是判定窗口层面的乘数，`maniaHitWindowSpeedMultiplierForMods`
//     单独导出（22d 号票，D115），不进烤谱。
//   - `osu.Game.Rulesets.Osu/Utils/OsuHitObjectGenerationUtils.ReflectVerticallyAlongPlayfield`：
//     osu! 专属的位置扰动——圆圈/滑条头 `y' = 384 - y`（`OsuPlayfield.BASE_SIZE.Y = 384`），
//     滑条控制点是相对偏移，翻转公式是 `y' = -y`（不是 384-y，控制点不是绝对坐标）。
//     stacking 在官方 `PostProcess` 里晚于 `ApplyToHitObject`（HR 反射）执行，本文件的产出必须在
//     `OsuRuleset.loadBeatmap`（内部调用 `computeStacking`）**之前**喂给 ruleset，顺序才对。
//
// **float32 边界**：`beatmap.difficulty` 四个数值字段在解析边界已经 `Math.fround` 过
// （`parser.ts` 的既有约定），官方这几处折算本身也是 `float` 运算（C# `float * float`），
// 因此这里同样用 `Math.fround` 复现"结果本身也是 float32"这一步，不是重复 fround 输入。
//
// **22c 号票：官方的组合顺序，以及本文件拆出的三个粒度**（`osu.Game/Beatmaps/WorkingBeatmap.cs:287-345`
// `GetPlayableBeatmap`）：①转谱（`:298`，读**原谱**难度）→ ③ `IApplicableToDifficulty`（`:308-313`）→
// ④ processor `PreProcess` → ⑤ 每个物件 `ApplyDefaults`（读**改后**难度）→ ⑥ `IApplicableToHitObject`
// （`:334`）→ ⑦ `PostProcess`（osu! 堆叠、catch HR 偏移与 hyperdash 都在这里）。本文件只实现 ③ 与 ⑥ 里
// 改位置的那一项，两条消费路径（游玩、难度计算，spec 450）都从这里取：
//   - `applyModsToDifficulty`：第 ③ 步（HR/EZ 的标量）；
//   - `applyModsToHitObjects`：第 ⑥ 步里的 osu! HR 翻转；
//   - `applyModsToBeatmapForRuleset` / `applyModsToBeatmap`：两步合起来。
// 转谱读原谱这一条由各 ruleset 自己守住（taiko 的鼓卷时长与 swell 所需击打数，见
// `src/modes/taiko/convert.ts` 头注释）；catch HR 的位置偏移属于第 ④/⑦ 步的 processor，见
// `catchHardRockOffset.ts`。
//
// **22f 号票：DA、MR 与 RD 的相位**（同一张表）：DA 是 `IApplicableToDifficulty`（第 ③ 步，与 HR/EZ 同一条路径，`applyModsToDifficulty`）；
// osu 的 MR 是 `IApplicableToHitObject`（第 ⑥ 步，`OsuModMirror.cs:15`，与 HR 共用 `OsuHitObjectGenerationUtils` 的反射，这里是 `reflectHitObject`）。
// RD（三个模式）与 catch、mania 的 MR 是 `IApplicableToBeatmap`，排在第 ⑦ 步之后（`WorkingBeatmap.cs:345-349`，osu 的 RD 在堆叠之后），不在这个文件里：
// 它们改的是转谱之后、堆叠之后的物件，各模式的 `loadBeatmap` 与难度物件模型在那一步调用（`osuRandom.ts`、`taikoRandom.ts`、`columnTransforms.ts`、`catchMirror.ts`）。
//
// **22k 号票的相位**（同一张表）：mania 的 HO、IN 是 `IApplicableAfterBeatmapConversion`（`:301-305`，转谱之后、第 ③ 步之前），
// 按 mods 列表的顺序施加，在 `ManiaRuleset.loadBeatmap` 里（`modes/mania/holdConversionMods.ts`，难度计算走同一个函数）；
// taiko 的 SW 是 `IApplicableToBeatmap`（`:345-349`，第 ⑦ 步之后），在 `TaikoRuleset.loadBeatmap` 里（`modes/taiko/taikoSwap.ts`）。
// 两个 CS 与 NR 不改谱面（CS 只改显示的滚速，NR 只改尾的判定），不在这张表上。本文件里与它们有关的只有 IN 清空休息段这一句。

import type { Beatmap, DifficultySection, HitObject, RulesetId } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import type { SelectedModSettings } from './modSettings.ts'
import { difficultyAdjustSettingsOf, mirrorReflectionOf, type DifficultyAdjustValues } from './modSettingsConsumers.ts'

const HR_RATIO = Math.fround(1.4)
const HR_CS_RATIO = Math.fround(1.3)
const EZ_RATIO = Math.fround(0.5)
// `TaikoModHardRock.slider_multiplier`：官方声明为 `private const double slider_multiplier =
// 1.4 * 4 / 3`——这里的 `1.4` 是独立的 double 字面量（没有 `f` 后缀），与基类的 `ADJUST_RATIO`
// （float）无关，不能套用 float32 语义，全程双精度。
const TAIKO_HR_SLIDER_MULTIPLIER = (1.4 * 4) / 3
const TAIKO_EZ_SLIDER_MULTIPLIER = 0.8

/** float32 语义的 `min(x*ratio, 10)` / `x*ratio`——镜像 C# `float` 乘法后再赋回 `float` 字段。 */
function frMulCapped(x: number, ratio: number, cap = 10): number {
  return Math.min(Math.fround(Math.fround(x) * ratio), cap)
}

function frMul(x: number, ratio: number): number {
  return Math.fround(Math.fround(x) * ratio)
}

const PLAYFIELD_WIDTH = 512
const PLAYFIELD_HEIGHT = 384

function applyDifficultyScalars(mode: RulesetId, d: DifficultySection, hardRock: boolean, easy: boolean): DifficultySection {
  if (!hardRock && !easy) return d

  if (hardRock) {
    const hpDrainRate = frMulCapped(d.hpDrainRate, HR_RATIO)
    if (mode === 'osu' || mode === 'catch') {
      return {
        ...d,
        hpDrainRate,
        overallDifficulty: frMulCapped(d.overallDifficulty, HR_RATIO),
        circleSize: frMulCapped(d.circleSize, HR_CS_RATIO),
        approachRate: frMulCapped(d.approachRate, HR_RATIO),
      }
    }
    if (mode === 'taiko') {
      return {
        ...d,
        hpDrainRate,
        overallDifficulty: frMulCapped(d.overallDifficulty, HR_RATIO),
        sliderMultiplier: d.sliderMultiplier * TAIKO_HR_SLIDER_MULTIPLIER,
      }
    }
    // mania：HR 只烤 HP（基类 `ModHardRock`）。OD 效果是判定窗口乘法，见文件头注释，由
    // `maniaHitWindowDifficultyMultiplierForMods` 单独导出。
    return { ...d, hpDrainRate }
  }

  // easy：基类 `ModEasy.ApplyToDifficulty`（`ModEasy.cs:23-28`）对**四个 ruleset** 都把 CS、AR、HP 乘 0.5
  // （22d 号票，D118：此前 taiko / mania 漏掉 CS 与 AR）。各 ruleset 的子类只在此之上追加：osu! / catch /
  // taiko 再乘 OD（`OsuModEasy.cs:9`、`CatchModEasy.cs:9`、`TaikoModEasy.cs:23`），taiko 还乘 SliderMultiplier
  // （`TaikoModEasy.cs:24`）；mania 什么都不追加（OD 效果是判定窗乘数，见文件头注释）。
  const base: DifficultySection = {
    ...d,
    hpDrainRate: frMul(d.hpDrainRate, EZ_RATIO),
    circleSize: frMul(d.circleSize, EZ_RATIO),
    approachRate: frMul(d.approachRate, EZ_RATIO),
  }
  if (mode === 'osu' || mode === 'catch') return { ...base, overallDifficulty: frMul(d.overallDifficulty, EZ_RATIO) }
  if (mode === 'taiko') {
    return { ...base, overallDifficulty: frMul(d.overallDifficulty, EZ_RATIO), sliderMultiplier: d.sliderMultiplier * TAIKO_EZ_SLIDER_MULTIPLIER }
  }
  return base
}

/**
 * 22f：DA（`ModDifficultyAdjust.ApplySettings`，`ModDifficultyAdjust.cs:122-126`，各模式子类在其上追加）：设了值的项直接覆盖（绝对值，不是比例），
 * 空的项不动；taiko 的 Scroll Speed 是对 `SliderMultiplier` 的乘子（`TaikoModDifficultyAdjust.cs:58`）。`DifficultyBindable` 是 `float?`，赋给
 * `BeatmapDifficulty` 的 float 字段（`SliderMultiplier` 是 double，乘的是 float 的值）。没有任何项被设时原样返回同一个引用。
 * 本模式没有的项（mania 的 CS、AR，taiko 的 CS、AR）在 `difficultyAdjustSettingsOf` 里恒为空，这里不必再分模式。
 */
function applyDifficultyAdjust(d: DifficultySection, da: DifficultyAdjustValues): DifficultySection {
  if (da.circleSize === null && da.approachRate === null && da.overallDifficulty === null && da.hpDrainRate === null && da.scrollSpeed === null) return d
  return {
    ...d,
    circleSize: da.circleSize === null ? d.circleSize : Math.fround(da.circleSize),
    approachRate: da.approachRate === null ? d.approachRate : Math.fround(da.approachRate),
    overallDifficulty: da.overallDifficulty === null ? d.overallDifficulty : Math.fround(da.overallDifficulty),
    hpDrainRate: da.hpDrainRate === null ? d.hpDrainRate : Math.fround(da.hpDrainRate),
    sliderMultiplier: da.scrollSpeed === null ? d.sliderMultiplier : d.sliderMultiplier * Math.fround(da.scrollSpeed),
  }
}

/** `ReflectVerticallyAlongPlayfield`：克隆并翻转单个物件的 y 坐标；滑条控制点是相对偏移，
 *  翻转公式与绝对坐标不同（`y' = -y`，不是 `384 - y`）。circle/spinner 没有控制点，spinner 的
 *  x/y 官方同样会被 `ApplyToHitObject` 处理（`OsuHitObject` 基类都会被翻转，spinner 严格来说
 *  位置恒为 playfield 中心、翻转是恒等操作，这里不特殊跳过、保持逐字对齐官方"对所有 OsuHitObject
 *  调用"这一行为）。 */
function reflectHitObject(ho: HitObject, axis: 'x' | 'y'): HitObject {
  // 19i 段 A：官方 `OsuHitObjectGenerationUtils.cs:114`、`:130` 的 `new Vector2(BASE_SIZE.X − X, Y)` / `new Vector2(X, BASE_SIZE.Y − Y)`：
  // BASE_SIZE 是 float，减法在 float 上算，外层 fround。控制点的取反是精确的，不改。
  // 22f：水平反射（`ReflectHorizontallyAlongPlayfield`，MR 的水平与两者）与垂直反射（HR、MR 的垂直与两者）是同一个函数的两个轴。
  const moved = axis === 'x' ? { x: Math.fround(PLAYFIELD_WIDTH - ho.x) } : { y: Math.fround(PLAYFIELD_HEIGHT - ho.y) }
  if (ho.kind === 'slider') {
    return {
      ...ho,
      ...moved,
      controlPoints: ho.controlPoints.map((cp) => ({
        ...cp,
        position: axis === 'x' ? { x: -cp.position.x, y: cp.position.y } : { x: cp.position.x, y: -cp.position.y },
      })),
    }
  }
  return { ...ho, ...moved }
}

export interface ApplyModsResult {
  readonly beatmap: Beatmap
  readonly hardRock: boolean
  readonly easy: boolean
}

/** HR 与 EZ 同时出现时优先 HR（互斥组已经在面板层拦掉这个组合，这里的优先级只是防御性兜底，
 *  不是一个期望被触发的路径）。三个导出函数共用这一处判定。 */
function difficultyModFlags(mods: readonly string[]): { hardRock: boolean; easy: boolean } {
  const hardRock = mods.includes('HR')
  return { hardRock, easy: !hardRock && mods.includes('EZ') }
}

/**
 * 22c 号票：官方第 ③ 步 `IApplicableToDifficulty`（HR/EZ 的标量），按**目标 ruleset** `mode` 选公式。
 * 未选 HR/EZ 时原样返回同一个引用。消费方：`applyModsToBeatmapForRuleset`（游玩）、taiko / catch
 * 难度计算器（`src/difficulty/{taiko,catch}/calculator.ts`）。
 */
export function applyModsToDifficulty(mode: RulesetId, difficulty: DifficultySection, mods: readonly string[], settings?: SelectedModSettings): DifficultySection {
  const { hardRock, easy } = difficultyModFlags(mods)
  const scaled = applyDifficultyScalars(mode, difficulty, hardRock, easy)
  // 22f：DA 与 HR、EZ 互斥（面板与 `convertModsForRuleset` 守着），同在时按官方的列表顺序 DA 在后（面板顺序 EZ、HR 先于 Conversion 栏）。
  return mods.includes('DA') ? applyDifficultyAdjust(scaled, difficultyAdjustSettingsOf(mode, settings ?? {})) : scaled
}

/**
 * 22c 号票：官方第 ⑥ 步 `IApplicableToHitObject` 里改位置的那一项——`OsuModHardRock` 的 `ReflectVerticallyAlongPlayfield`。
 * 22f：加上 `OsuModMirror`（`OsuModMirror.cs:23-42`）：水平（x → 512 − x）、垂直（同 HR）或两者（先水平后垂直）。HR 与 MR 互斥；同在时按 mods 列表的顺序逐个施加
 * （官方对 `IApplicableToHitObject` 的 mod 逐个、对每个物件各施加一遍，物件之间互不影响，次序等价于先 mod 后物件）。
 * 其余 ruleset / 两个都没选时原样返回同一个数组引用。
 */
export function applyModsToHitObjects(mode: RulesetId, hitObjects: HitObject[], mods: readonly string[], settings?: SelectedModSettings): HitObject[] {
  if (mode !== 'osu') return hitObjects
  let current = hitObjects
  for (const acronym of mods) {
    if (acronym === 'HR') {
      current = current.map((ho) => reflectHitObject(ho, 'y'))
    } else if (acronym === 'MR') {
      const reflection = mirrorReflectionOf(mode, settings ?? {})
      if (reflection !== 'vertical') current = current.map((ho) => reflectHitObject(ho, 'x'))
      if (reflection !== 'horizontal') current = current.map((ho) => reflectHitObject(ho, 'y'))
    }
  }
  return current
}

/**
 * 22c 号票：按**目标 ruleset** 施加第 ③、⑥ 两步（难度计算器用：计算器知道自己是哪个 ruleset，
 * 不看谱面自己的 `general.mode`）。未选 HR/EZ 时原样返回同一个 beatmap 引用。
 */
export function applyModsToBeatmapForRuleset(mode: RulesetId, beatmap: Beatmap, mods: readonly string[], settings?: SelectedModSettings): Beatmap {
  const difficulty = applyModsToDifficulty(mode, beatmap.difficulty, mods, settings)
  const hitObjects = applyModsToHitObjects(mode, beatmap.hitObjects, mods, settings)
  // 22k：mania 的 IN 清空休息段（`ManiaModInvert.cs:76`）。物件的重排在 `ManiaRuleset.loadBeatmap`（`holdConversionMods.ts`），这里只让
  // Gameplay 读的这一份谱面里的休息段与它一致（HUD 显隐、HD / CO / FI 的休息段、非游玩时段都读 `playedBeatmap.breaks`）。
  const breaks = mode === 'mania' && mods.includes('IN') && beatmap.breaks.length > 0 ? [] : beatmap.breaks
  if (difficulty === beatmap.difficulty && hitObjects === beatmap.hitObjects && breaks === beatmap.breaks) return beatmap
  return { ...beatmap, difficulty, hitObjects, breaks }
}

/**
 * 主入口（游玩路径，`Gameplay.svelte` 烤唯一一次）。`mods` 里只读 `HR`/`EZ`/`DA`/`MR`（与 22k 的 mania `IN` 清空休息段），其余 acronym（含
 * DT/HT/NC/DC）原样忽略——由调用方另外把 `mods` 整份传给 `clockRateForMods`/
 * `getDifficultyCalculator(mode).calculate(beatmap, mods)`。目标 ruleset 取谱面自己的 `general.mode`。
 */
export function applyModsToBeatmap(beatmap: Beatmap, mods: readonly string[], settings?: SelectedModSettings): Beatmap {
  return applyModsToBeatmapForRuleset(beatmap.general.mode, beatmap, mods, settings)
}

/**
 * mania 专属：HR/EZ 对 `ManiaHitWindows.DifficultyMultiplier` 的效果（`updateWindows()` 用
 * `totalMultiplier = speedMultiplier / difficultyMultiplier`，另一半见
 * `maniaHitWindowSpeedMultiplierForMods`）。返回值直接是
 * `ManiaModHardRock/ModEasy.HIT_WINDOW_DIFFICULTY_MULTIPLIER`，未选 HR/EZ 时是 1（无效果）。
 * 消费方：`ManiaRuleset.loadBeatmap` → `src/modes/mania/hitWindows.ts` 的 `odToManiaHitWindows`。
 */
export function maniaHitWindowDifficultyMultiplierForMods(mods: readonly string[]): number {
  if (mods.includes('HR')) return 1.4
  if (mods.includes('EZ')) return 1 / 1.4
  return 1
}

/**
 * 官方 `IManiaRateAdjustmentMod` 的实现者（`ManiaModDoubleTime.cs:8`、`ManiaModNightcore.cs:9`、
 * `ManiaModHalfTime.cs:8`、`ManiaModDaycore.cs:8`）。Wind Up / Wind Down / Adaptive Speed 也是变速 mod，
 * 但官方没有让它们实现这个接口，所以它们不补偿判定窗——**这不是速率表**（速率只在 `rateMods.ts` 一处），
 * 只是"哪些 acronym 实现了接口"。
 */
const MANIA_RATE_ADJUSTMENT_ACRONYMS: ReadonlySet<string> = new Set(['DT', 'NC', 'HT', 'DC'])

/**
 * mania 专属（22d 号票，D115）：变速 mod 对 `ManiaHitWindows.SpeedMultiplier` 的效果。官方
 * `IManiaRateAdjustmentMod.ApplyToHitObject`（`IManiaRateAdjustmentMod.cs:22-35`）对每个 mod 做
 * `SpeedMultiplier = SpeedChange.Value`——**赋值，不是累乘**：mod 列表里有多个实现者时，后一个覆盖前一个
 * （面板的互斥组保证至多一个，这里仍照官方写成"最后一个实现者的 SpeedChange"）。取值复用 `rateMods.ts`
 * （`clockRateForMods` 对单个 acronym 给出它的 `SpeedChange` 默认值：DT/NC 1.5，HT/DC 0.75），
 * 没有第二份速率表。未选任何实现者时是 1（无效果）。22i：`settings` 是选中集合里的设置值，`SpeedChange` 读它（缺省取默认）。
 * 消费方：`ManiaRuleset.loadBeatmap` → `src/modes/mania/hitWindows.ts` 的 `odToManiaHitWindows`。
 */
export function maniaHitWindowSpeedMultiplierForMods(mods: readonly string[], settings?: SelectedModSettings): number {
  let speedMultiplier = 1
  for (const acronym of mods) {
    if (MANIA_RATE_ADJUSTMENT_ACRONYMS.has(acronym)) speedMultiplier = clockRateForMods([acronym], settings)
  }
  return speedMultiplier
}
