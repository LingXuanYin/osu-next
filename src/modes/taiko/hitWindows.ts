// taiko 三档命中窗口（Great/Ok/Miss），逐字对照官方 osu.Game.Rulesets.Taiko/Scoring/
// TaikoHitWindows.cs（`git show pinned-b11b274d:<path>` 只读核对）：
//   great = floor(DifficultyRange(OD, 50, 35, 20)) - 0.5
//   ok    = floor(DifficultyRange(OD, 120, 80, 50)) - 0.5
//   miss  = floor(DifficultyRange(OD, 135, 95, 70)) - 0.5
// `DifficultyRange(difficulty, min, mid, max)` 的三个参数是"难度 0/5/10 时的值"，与数值大小无关——
// 这三组本身就是随难度升高而变小的方向，不是 CLAUDE.md 记录的 AR/preempt 那种"看起来反了"的坑。
//
// 插值外壳 `difficultyRange` 取自唯一来源 `src/difficulty/difficultyRanges.ts`（spec 448，51 R1 / T2-23；HP 处理器用
// 同一个函数，taiko 判定窗口本来就属于本模块该拥有的"难度参数换算"，不是从别的区域搬常数）。
//
// 纯函数、只依赖 OD，没有官方 `[TestCase(od, expectedMs)]` 这类夹具——本模块自己的
// `TaikoRuleset.test.mts` 建自建回归锁死当前实现。

import { difficultyRange } from '../../difficulty/difficultyRanges.ts'

export interface TaikoHitWindowsMs {
  readonly great: number
  readonly ok: number
  readonly miss: number
}

/** `DrawableHit.StrongNestedHit.SECOND_HIT_WINDOW`——大音符第二击必须落在主音符判定时刻
 *  ±30ms 内，且第一次按下的键必须全程未松开（见 TaikoRuleset.ts 的强击状态机注释）。 */
export const SECOND_HIT_WINDOW_MS = 30

function windowFrom(od: number, min: number, mid: number, max: number): number {
  return Math.floor(difficultyRange(od, min, mid, max)) - 0.5
}

export function odToTaikoHitWindows(od: number): TaikoHitWindowsMs {
  return {
    great: windowFrom(od, 50, 35, 20),
    ok: windowFrom(od, 120, 80, 50),
    miss: windowFrom(od, 135, 95, 70),
  }
}
