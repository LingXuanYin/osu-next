// 43p（DEBTS D80，N5）：成绩卡上 COMBO 的「满连击」判据——官方 `Score.MaxCombo == Score.GetMaximumAchievableCombo()`
// （`osu.Game/Screens/Select/BeatmapLeaderboardScore.cs:327-328`）。
//
// 官方 `GetMaximumAchievableCombo()`（`osu.Game/Scoring/ScoreInfoExtensions.cs:69`）= 满分模拟里
// `MaximumStatistics` 中「影响连击」的判定数之和；满分模拟（`JudgementProcessor.SimulateAutoplay`，
// `:146-165`）对**每一个**物件（含嵌套物件）按 `Judgement.MaxResult` 记一次，所以它等于「全部物件里
// `MaxResult.AffectsCombo()` 的个数」——与 `IBeatmap.GetMaxCombo()`（`osu.Game/Beatmaps/IBeatmap.cs:134-149`）同一个量。
//
// 本站成绩记录没有存这个数，用**已有的难度属性** `DifficultyAttributes.maxCombo`（`src/difficulty/types.ts:14`）代替，
// 逐模式核实过（`scoreMaxCombo.test.mts` 用真实的 ruleset 满分模拟逐个对照，不是读代码推断）：
//   - osu! / taiko / catch：官方三个 `*DifficultyCalculator` 都直接写 `MaxCombo = beatmap.GetMaxCombo()`
//     （`OsuDifficultyCalculator.cs:114`、`TaikoDifficultyCalculator.cs:149`、`CatchDifficultyCalculator.cs:42`），
//     本站三份计算器与 ruleset 满分模拟的结果逐个相等 ⇒ **直接用**；
//   - **mania：难度属性量的是另一个东西，不能用；按判定数数才是官方的比较本身（不是偏离）**。官方卡片比较的是
//     `Score.MaxCombo == Score.GetMaximumAchievableCombo()`，后者（`ScoreInfoExtensions.cs:69`）定义为
//     `MaximumStatistics` 里满足 `AffectsCombo()`（`HitResult.cs:183-203`）的判定数之和；mania 长条是头、尾两次
//     判定（`HoldNoteBody` 是 `IgnoreHit`，不计连击），每个长条 2，所以**按判定数数就是官方那个量**（leader 2026-10-14 复核）。
//     官方 `ManiaDifficultyCalculator.cs:52,58-63` 的 `MaxCombo` 对长条写 `1 + (EndTime - StartTime) / 100`，
//     是一个只给难度属性展示用的遗留口径，量的是别的东西——这才是不能用它的原因（测试里钉了一个 19 对 7 的实例）。
//     ⇒ mania 按 `ManiaRuleset` 自己的口径数：转谱后的列物件，长条（类型 128 与原生谱面里的滑条行）2、单点 1，
//     同 `ManiaRuleset` 的 `totalCount`；转谱是 `columnObjects.ts` 的 `toColumnObjects`（游玩与这里共用）。
//
// 前提（测试里逐个 mod 核对过）：本站 mod 目录里没有任何 mod 改变物件个数（核心 mod EZ / HT / DC / HR / DT / NC / WU / WD / AS
// 与五个挑战 mod AP / AL / SG / MU / AC，共 14 个），
// 所以用无 mod 计算的结果比对带 mod 的成绩是对的。以后加了改物件数的 mod，这条前提要重审。
import type { Beatmap } from '../beatmap/types.ts'
import type { DifficultyAttributes } from '../difficulty/types.ts'
import { calculateDifficulty } from '../difficulty/workerClient.ts'
import { toColumnObjects } from '../modes/mania/columnObjects.ts'
import { effectiveTotalColumnsFromCircleSize } from '../modes/mania/columns.ts'

/**
 * mania 的满分连击：与 `ManiaRuleset.totalCount` 同口径——转谱后的每个长条头尾各一次判定，单点一次。
 * 列数只决定列号、不影响物件个数，这里传的列数与 `ManiaRuleset` 同一个函数算出（`effectiveTotalColumnsFromCircleSize`）。
 */
export function maniaAchievableCombo(beatmap: Beatmap): number {
  let combo = 0
  for (const object of toColumnObjects(beatmap, effectiveTotalColumnsFromCircleSize(beatmap.difficulty.circleSize))) {
    combo += object.kind === 'hold' ? 2 : 1
  }
  return combo
}

export type DifficultyCalculate = (beatmap: Beatmap, mode: Beatmap['general']['mode'], mods: readonly string[]) => Promise<DifficultyAttributes>

/** 一份谱面按其自身模式可达到的最大连击（官方 `GetMaximumAchievableCombo()` 的本站等价）。 */
export async function achievableMaxCombo(beatmap: Beatmap, calculate: DifficultyCalculate = calculateDifficulty): Promise<number> {
  const mode = beatmap.general.mode
  if (mode === 'mania') return maniaAchievableCombo(beatmap)
  const attributes = await calculate(beatmap, mode, [])
  return attributes.maxCombo
}
