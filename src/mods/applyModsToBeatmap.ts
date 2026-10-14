// 22 号票：改变谱面属性的 mod（本票范围内只有 HR/EZ）在**会话构造时烤进谱面**——纯函数，
// 输入 `Beatmap` 不被修改，返回一份新的、已经应用完 HR/EZ 的 `Beatmap`。
//
// **两类 mod 不要混**（票面原话）：DT/HT/NC/DC 是时钟速率类 mod，永不出现在本文件——它们只通过
// `difficulty/rateMods.ts` 的 `clockRateForMods` 影响 `AudioClock` 的播放速率，命中窗口/AR preempt/
// HP drain 全部停留在谱面时间（beatmap time），不会被速率二次缩放。本文件如果错误地把 DT/HT 也
// 折算进 `difficulty` 字段，会造成"时钟已经变速 + 判定窗口又被乘了一次速率"的双重缩放——这正是
// 22 号票验收面 2 要挡住的 bug，因此本文件的 `applyModsToBeatmap` 对 DT/HT/NC/DC 完全不读。
//
// 出处（`git show pinned-b11b274d:<path>` 逐字核对）：
//   - `osu.Game/Rulesets/Mods/ModHardRock.cs`：`DrainRate = min(DrainRate * 1.4, 10)`（四模式共有）
//   - `osu.Game/Rulesets/Mods/ModEasy.cs`：`CircleSize *= 0.5; ApproachRate *= 0.5; DrainRate *= 0.5`
//     （四模式共有，EZ 没有 HR 那种"封顶 10"逻辑，因为缩小不会越界）
//   - `osu.Game.Rulesets.Osu/Mods/{OsuModHardRock,OsuModEasy}.cs`：OD 同 HR/EZ 比例；
//     CS 用专属 1.3 倍率（EZ 场景 CS 沿用基类 ×0.5，OsuModEasy 没有覆写 CS）
//   - `osu.Game.Rulesets.Catch/Mods/{CatchModHardRock,CatchModEasy}.cs`：与 osu! 完全同构
//     （OD ×1.4/CS ×1.3/AR ×1.4 上限 10；EZ 走 `ModEasyWithExtraLives` 的 OD ×0.5）
//   - `osu.Game.Rulesets.Taiko/Mods/{TaikoModHardRock,TaikoModEasy}.cs`：不动 CS/AR（taiko UI 本来
//     就不展示这两项），额外动 `SliderMultiplier`（HR ×1.4×4/3，EZ ×0.8）——taiko `SliderMultiplier`
//     字段就是 `DifficultySection.sliderMultiplier`
//   - `osu.Game.Rulesets.Mania/Mods/{ManiaModHardRock,ManiaModEasy}.cs`：**不改** `difficulty.
//     overallDifficulty`，而是把 `ManiaHitWindows.DifficultyMultiplier` 设成 1.4（HR）/ 1÷1.4（EZ）——
//     这是判定窗口层面的乘法，不是谱面属性层面的折算，因此本文件对 mania **只烤 HP**，OD 相关效果
//     以 `maniaHitWindowDifficultyMultiplierForMods` 单独导出——**已于 22b 号票接进**
//     `src/modes/mania/hitWindows.ts`（`ManiaRuleset.loadBeatmap` 调用 `odToManiaHitWindows` 时传入），
//     不再是待接线状态。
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

import type { Beatmap, DifficultySection, HitObject, RulesetId } from '../beatmap/types.ts'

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
    // mania：HR 只烤 HP。OD 效果是判定窗口乘法，见文件头注释，由
    // `maniaHitWindowDifficultyMultiplierForMods` 单独导出。
    return { ...d, hpDrainRate }
  }

  // easy
  const hpDrainRate = frMul(d.hpDrainRate, EZ_RATIO)
  if (mode === 'osu' || mode === 'catch') {
    return {
      ...d,
      hpDrainRate,
      overallDifficulty: frMul(d.overallDifficulty, EZ_RATIO),
      circleSize: frMul(d.circleSize, EZ_RATIO),
      approachRate: frMul(d.approachRate, EZ_RATIO),
    }
  }
  if (mode === 'taiko') {
    return {
      ...d,
      hpDrainRate,
      overallDifficulty: frMul(d.overallDifficulty, EZ_RATIO),
      sliderMultiplier: d.sliderMultiplier * TAIKO_EZ_SLIDER_MULTIPLIER,
    }
  }
  return { ...d, hpDrainRate }
}

/** `ReflectVerticallyAlongPlayfield`：克隆并翻转单个物件的 y 坐标；滑条控制点是相对偏移，
 *  翻转公式与绝对坐标不同（`y' = -y`，不是 `384 - y`）。circle/spinner 没有控制点，spinner 的
 *  x/y 官方同样会被 `ApplyToHitObject` 处理（`OsuHitObject` 基类都会被翻转，spinner 严格来说
 *  位置恒为 playfield 中心、翻转是恒等操作，这里不特殊跳过、保持逐字对齐官方"对所有 OsuHitObject
 *  调用"这一行为）。 */
function reflectHitObject(ho: HitObject): HitObject {
  const reflectedY = PLAYFIELD_HEIGHT - ho.y
  if (ho.kind === 'slider') {
    return {
      ...ho,
      y: reflectedY,
      controlPoints: ho.controlPoints.map((cp) => ({ ...cp, position: { x: cp.position.x, y: -cp.position.y } })),
    }
  }
  return { ...ho, y: reflectedY }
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
export function applyModsToDifficulty(mode: RulesetId, difficulty: DifficultySection, mods: readonly string[]): DifficultySection {
  const { hardRock, easy } = difficultyModFlags(mods)
  return applyDifficultyScalars(mode, difficulty, hardRock, easy)
}

/**
 * 22c 号票：官方第 ⑥ 步 `IApplicableToHitObject` 里改位置的那一项——只有 `OsuModHardRock` 的
 * `ReflectVerticallyAlongPlayfield`。其余 ruleset / 未选 HR 时原样返回同一个数组引用。
 */
export function applyModsToHitObjects(mode: RulesetId, hitObjects: HitObject[], mods: readonly string[]): HitObject[] {
  const { hardRock } = difficultyModFlags(mods)
  return mode === 'osu' && hardRock ? hitObjects.map(reflectHitObject) : hitObjects
}

/**
 * 22c 号票：按**目标 ruleset** 施加第 ③、⑥ 两步（难度计算器用：计算器知道自己是哪个 ruleset，
 * 不看谱面自己的 `general.mode`）。未选 HR/EZ 时原样返回同一个 beatmap 引用。
 */
export function applyModsToBeatmapForRuleset(mode: RulesetId, beatmap: Beatmap, mods: readonly string[]): Beatmap {
  const difficulty = applyModsToDifficulty(mode, beatmap.difficulty, mods)
  const hitObjects = applyModsToHitObjects(mode, beatmap.hitObjects, mods)
  if (difficulty === beatmap.difficulty && hitObjects === beatmap.hitObjects) return beatmap
  return { ...beatmap, difficulty, hitObjects }
}

/**
 * 主入口（游玩路径，`Gameplay.svelte` 烤唯一一次）。`mods` 里只读 `HR`/`EZ`，其余 acronym（含
 * DT/HT/NC/DC）原样忽略——由调用方另外把 `mods` 整份传给 `clockRateForMods`/
 * `getDifficultyCalculator(mode).calculate(beatmap, mods)`。目标 ruleset 取谱面自己的 `general.mode`。
 */
export function applyModsToBeatmap(beatmap: Beatmap, mods: readonly string[]): Beatmap {
  return applyModsToBeatmapForRuleset(beatmap.general.mode, beatmap, mods)
}

/**
 * mania 专属：HR/EZ 对 `ManiaHitWindows.DifficultyMultiplier` 的效果（`updateWindows()` 用
 * `totalMultiplier = speedMultiplier / difficultyMultiplier`，speedMultiplier 恒 1——见
 * `src/modes/mania/hitWindows.ts` 头注释"22 号票范围有限"）。返回值直接是
 * `ManiaModHardRock/ModEasy.HIT_WINDOW_DIFFICULTY_MULTIPLIER`，未选 HR/EZ 时是 1（无效果）。
 * 消费方：leader 接进 `src/modes/mania/hitWindows.ts` 的 `windowFor`（本票不拥有 `src/modes/`）。
 */
export function maniaHitWindowDifficultyMultiplierForMods(mods: readonly string[]): number {
  if (mods.includes('HR')) return 1.4
  if (mods.includes('EZ')) return 1 / 1.4
  return 1
}
