// mania 判定窗口，逐字对照官方 `ManiaHitWindows`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs` 只读核对）。
//
// **范围缩减**：官方类支持 classic mod（stable 兼容窗口公式）、ScoreV2、`IsConvert`（跨模式转谱）
// 三个分支——19 号票已裁定不做 Classic 计分，本模块只实现 `!ClassicModActive`（现代窗口）分支，
// 即官方 `updateWindows()` 的 `else` 分支：`Floor(DifficultyRange(OD, range) * totalMultiplier)
// + 0.5`，`totalMultiplier = speedMultiplier / difficultyMultiplier`
// （`ManiaHitWindows.cs:58`、`:154-159`）。
//
// **22b 号票更正**：此前这里写"difficultyMultiplier 由 classic-only 的 HardRock 分支设置，
// 现代分支不读它"——**错**，`totalMultiplier` 在现代分支（`:154-159`）与 classic 分支
// （`:132-149`）都会乘，`DifficultyMultiplier` 这个属性本身也不区分 classic/modern
// （`ManiaModHardRock.cs:15,22` 设 1.4、`ManiaModEasy.cs:16,23` 设 1/1.4，两者都不看
// `ClassicModActive`）。本模块因此接收调用方算好的 `difficultyMultiplier`（省略按 1 处理，
// 等价 nomod）。
//
// **22d 号票更正（D115）**：此前这里写"`speedMultiplier` 恒 1——mania 判定窗口停留在谱面时间，
// 不随 DT/HT 二次缩放"——**前提与官方相反**。官方 `ManiaModDoubleTime` / `ManiaModNightcore` /
// `ManiaModHalfTime` / `ManiaModDaycore` 都实现 `IManiaRateAdjustmentMod`
// （`IManiaRateAdjustmentMod.cs:18-33`），把 Note 与 HoldNote 头、尾的 `SpeedMultiplier` 设成各自的
// `SpeedChange`；`ManiaHitWindows.SpeedMultiplier` 的文档（`ManiaHitWindows.cs:21-28`）写明目的：
// 让判定窗**不随轨道速率变**——谱面时间里的比较量在 DT 下走得快 1.5 倍，窗口就得乘 1.5，真实时间里
// 的窗口才不变。接口注释（`IManiaRateAdjustmentMod.cs:16`）同一句话。osu! / taiko / catch 没有这一层
// （它们的判定窗官方就不随速率补偿）。本模块因此接收调用方算好的 `speedMultiplier`（省略按 1 处理）；
// 取值由 `src/mods/applyModsToBeatmap.ts` 的 `maniaHitWindowSpeedMultiplierForMods` 给出。
//
// **六档判定顺序与官方一致**：Perfect→Great→Good→Ok→Meh→Miss，逐档由紧到松尝试，
// 比 osu! 的四档（Great/Ok/Meh/Miss）多两档，不能照抄 `OsuRuleset.resultFor` 的分支结构。

import { HitResult } from '../../scoring/hitResult.ts'
import { difficultyRange } from '../../difficulty/difficultyRanges.ts'

export interface ManiaHitWindowsMs {
  readonly perfect: number
  readonly great: number
  readonly good: number
  readonly ok: number
  readonly meh: number
  readonly miss: number
}

/** 官方 `ManiaHitWindows.PERFECT_WINDOW_RANGE` 与其余四档私有 range 常量（现代分支）。 */
const PERFECT_RANGE = [22.4, 19.4, 13.9] as const
const GREAT_RANGE = [64, 49, 34] as const
const GOOD_RANGE = [97, 82, 67] as const
const OK_RANGE = [127, 112, 97] as const
const MEH_RANGE = [151, 136, 121] as const
const MISS_RANGE = [188, 173, 158] as const

function windowFor(od: number, range: readonly [number, number, number], totalMultiplier: number): number {
  return Math.floor(difficultyRange(od, range[0], range[1], range[2]) * totalMultiplier) + 0.5
}

/**
 * OD → 六档判定窗口（毫秒）。对照 `ManiaHitWindows.updateWindows()` 的现代（非 classic）分支。
 *
 * `difficultyMultiplier`：官方 `ManiaHitWindows.DifficultyMultiplier`，由 `ManiaModHardRock`
 * 置 1.4、`ManiaModEasy` 置 1/1.4（见 `src/mods/applyModsToBeatmap.ts`
 * `maniaHitWindowDifficultyMultiplierForMods`），省略按 1 处理（nomod）。
 * `speedMultiplier`：官方 `ManiaHitWindows.SpeedMultiplier`，由 DT / NC / HT / DC 置成各自的
 * `SpeedChange`（见 `maniaHitWindowSpeedMultiplierForMods`），省略按 1 处理（nomod）。
 * `totalMultiplier = speedMultiplier / difficultyMultiplier`（`ManiaHitWindows.cs:58`，**一次除法**，
 * 与官方同一个 double 运算顺序；不要写成 `speedMultiplier * (1 / difficultyMultiplier)`，两者末位可以
 * 不同，而 `Math.Floor` 会把末位差放大成 1 ms）。
 */
export function odToManiaHitWindows(overallDifficulty: number, difficultyMultiplier: number = 1, speedMultiplier: number = 1): ManiaHitWindowsMs {
  const totalMultiplier = speedMultiplier / difficultyMultiplier
  return {
    perfect: windowFor(overallDifficulty, PERFECT_RANGE, totalMultiplier),
    great: windowFor(overallDifficulty, GREAT_RANGE, totalMultiplier),
    good: windowFor(overallDifficulty, GOOD_RANGE, totalMultiplier),
    ok: windowFor(overallDifficulty, OK_RANGE, totalMultiplier),
    meh: windowFor(overallDifficulty, MEH_RANGE, totalMultiplier),
    miss: windowFor(overallDifficulty, MISS_RANGE, totalMultiplier),
  }
}

/**
 * 对照官方 `HitWindows.ResultFor`：按 Perfect→Great→Good→Ok→Meh→Miss 由紧到松逐档尝试
 * `Math.Abs(timeOffset) <= WindowFor(result)`，一个都够不上返回 `None`（不产生判定，等价"这次
 * 点击没打在任何窗口内"）。
 */
export function resultForMania(timeOffsetMs: number, windows: ManiaHitWindowsMs): HitResult {
  const t = Math.abs(timeOffsetMs)
  if (t <= windows.perfect) return HitResult.Perfect
  if (t <= windows.great) return HitResult.Great
  if (t <= windows.good) return HitResult.Good
  if (t <= windows.ok) return HitResult.Ok
  if (t <= windows.meh) return HitResult.Meh
  if (t <= windows.miss) return HitResult.Miss
  return HitResult.None
}

/**
 * 对照官方 `HitWindows.CanBeHit`：`timeOffset <= WindowFor(LowestSuccessfulHitResult())`。
 * mania 的 `IsHitResultAllowed` 允许 Perfect/Great/Good/Ok/Meh/Miss，最低的"成功"档是 Meh
 * （Miss 不算成功）——`DrawableNote.CheckForResult` 的 `!userTriggered` 分支正是用这个判据
 * 决定"是否已经晚到必须自动判 Miss"，**不是**用 `windows.miss`（20 号票"已经害过人的陷阱"
 * 同类坑：自动判定的截止点比 `ResultFor` 能接受的最松窗口更紧）。
 */
export function canBeHitMania(timeOffsetMs: number, windows: ManiaHitWindowsMs): boolean {
  return timeOffsetMs <= windows.meh
}
