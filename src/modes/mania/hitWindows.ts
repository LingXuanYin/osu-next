// mania 判定窗口，逐字对照官方 `ManiaHitWindows`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs` 只读核对）。
//
// **范围缩减**：官方类支持 classic mod（stable 兼容窗口公式）、ScoreV2、`IsConvert`（跨模式转谱）
// 三个分支——19 号票已裁定不做 Classic 计分、22 号票裁定 mania 键位/DS 之外的 mod 面板范围有限，
// 本模块只实现 `!ClassicModActive`（现代窗口）分支，即官方 `updateWindows()` 的 `else` 分支：
// `Floor(DifficultyRange(OD, range) * totalMultiplier) + 0.5`，`totalMultiplier = speedMultiplier /
// difficultyMultiplier` 在无 DT/HT/HR 类改判定的 mod 时恒为 1（difficultyMultiplier 由
// classic-only 的 HardRock 分支设置，现代分支不读它；speedMultiplier 由播放速率 mod 设置，本票
// 没有接 mod，恒 1）。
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

function windowFor(od: number, range: readonly [number, number, number]): number {
  return Math.floor(difficultyRange(od, range[0], range[1], range[2]) * 1) + 0.5
}

/** OD → 六档判定窗口（毫秒）。对照 `ManiaHitWindows.updateWindows()` 的现代（非 classic）分支。 */
export function odToManiaHitWindows(overallDifficulty: number): ManiaHitWindowsMs {
  return {
    perfect: windowFor(overallDifficulty, PERFECT_RANGE),
    great: windowFor(overallDifficulty, GREAT_RANGE),
    good: windowFor(overallDifficulty, GOOD_RANGE),
    ok: windowFor(overallDifficulty, OK_RANGE),
    meh: windowFor(overallDifficulty, MEH_RANGE),
    miss: windowFor(overallDifficulty, MISS_RANGE),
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
