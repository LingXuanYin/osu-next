// 官方 mania 判定窗公式的**测试用参照**（22d 号票）：逐行转写 `ManiaHitWindows.cs:12-17,58,154-159`、
// `IBeatmapDifficultyInfo.cs:57-65,72`、`HitWindows.cs:82-93`，以及官方各 mod 的乘数常量。
// 它**不是**产品代码的一部分（没有任何产品模块 import 它），也**不 import 产品的窗口实现**——参照与被测实现各写一份，
// 才能互相对照。消费方：`rateHitWindows.test.mts`（单测）与 `tests/22d-mania-rate-hit-windows.spec.ts`（端到端）——
// 两处共用这一份，不各抄一份。
//
// 官方仓库没有带 `SpeedMultiplier` 的 mania 判定窗测试向量（`git grep SpeedMultiplier pinned-b11b274d --
// osu.Game.Rulesets.Mania.Tests osu.Game.Tests` 无命中），所以期望值只能由官方公式现算。

import type { ManiaHitWindowsMs } from './hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'

/** `ManiaHitWindows.cs:12-17`。 */
export const OFFICIAL_RANGES: Readonly<Record<keyof ManiaHitWindowsMs, readonly [number, number, number]>> = {
  perfect: [22.4, 19.4, 13.9],
  great: [64, 49, 34],
  good: [97, 82, 67],
  ok: [127, 112, 97],
  meh: [151, 136, 121],
  miss: [188, 173, 158],
}
export const LEVELS = ['perfect', 'great', 'good', 'ok', 'meh', 'miss'] as const

/** 官方 `SpeedChange` 默认值：`ModDoubleTime.cs:25`、`ModNightcore.cs:34`、`ModHalfTime.cs:25`、`ModDaycore.cs:24`。 */
export const OFFICIAL_SPEED_CHANGE: Readonly<Record<string, number>> = { DT: 1.5, NC: 1.5, HT: 0.75, DC: 0.75 }
/** `ManiaModHardRock.HIT_WINDOW_DIFFICULTY_MULTIPLIER`（`:6`）与 `ManiaModEasy`（`:16`）。 */
export const OFFICIAL_DIFFICULTY_MULTIPLIER: Readonly<Record<string, number>> = { HR: 1.4, EZ: 1 / 1.4 }
/** `TailNote.RELEASE_WINDOW_LENIENCE`（`TailNote.cs:19`）。 */
export const OFFICIAL_RELEASE_LENIENCE = 1.5

/** `IBeatmapDifficultyInfo.DifficultyRange(difficulty, min, mid, max)`（`IBeatmapDifficultyInfo.cs:57-65`，`:72` 是 `(d-5)/5`）。 */
export function officialDifficultyRange(difficulty: number, min: number, mid: number, max: number): number {
  if (difficulty > 5) return mid + (max - mid) * ((difficulty - 5) / 5)
  if (difficulty < 5) return mid + (mid - min) * ((difficulty - 5) / 5)
  return mid
}

/** `ManiaHitWindows.updateWindows()` 的现代分支（`:154-159`），`totalMultiplier = speedMultiplier / difficultyMultiplier`（`:58`）。 */
export function officialWindows(od: number, speedMultiplier: number, difficultyMultiplier: number): ManiaHitWindowsMs {
  const total = speedMultiplier / difficultyMultiplier
  const w = {} as Record<keyof ManiaHitWindowsMs, number>
  for (const level of LEVELS) {
    const [min, mid, max] = OFFICIAL_RANGES[level]
    w[level] = Math.floor(officialDifficultyRange(od, min, mid, max) * total) + 0.5
  }
  return w
}

/** 官方对一组 mods 的两个乘数：`IManiaRateAdjustmentMod` 逐个**赋值**（后者覆盖前者），HR / EZ 同样赋值。 */
export function officialMultipliers(mods: readonly string[]): { speed: number; difficulty: number } {
  let speed = 1
  let difficulty = 1
  for (const m of mods) {
    if (OFFICIAL_SPEED_CHANGE[m] !== undefined) speed = OFFICIAL_SPEED_CHANGE[m]!
    if (OFFICIAL_DIFFICULTY_MULTIPLIER[m] !== undefined) difficulty = OFFICIAL_DIFFICULTY_MULTIPLIER[m]!
  }
  return { speed, difficulty }
}

/** `HitWindows.ResultFor`（`HitWindows.cs:82-93`）：Perfect → Miss 由紧到松，`timeOffset` 取绝对值。 */
export function officialResultFor(timeOffset: number, w: ManiaHitWindowsMs): HitResult {
  const t = Math.abs(timeOffset)
  if (t <= w.perfect) return HitResult.Perfect
  if (t <= w.great) return HitResult.Great
  if (t <= w.good) return HitResult.Good
  if (t <= w.ok) return HitResult.Ok
  if (t <= w.meh) return HitResult.Meh
  if (t <= w.miss) return HitResult.Miss
  return HitResult.None
}
