// catch 下落模型的纯函数与常量（19f-a 抽出，19h-a 改成按 AR 取值；不 import pixi）。
//
// **下落时长只有一个出处：AR**。官方有三个不同的时间量，都由改 mod 之后的 AR 派生，互不相等，不能共用一个数
// （19h 第一阶段报告 §1，`.scratch/rebuild/lane-reports-2026-10-01/19h-evidence/phase1-design.md`）：
//   - `timeRangeMs`（T，`TimeRange`）：位置的时间尺度。`DrawableCatchRuleset.cs:32,44`
//     `TimeRange = DifficultyRange(AR, 1800, 1200, 450)`，**不取整**；`DrawableScrollingRuleset.cs:37-47,60-64` 夹到 [50, 20000]。
//   - `timePreemptMs`（P，`TimePreempt`）：香蕉缩放旋转、水滴自旋（`DrawableBanana.cs:68`、`DrawableDroplet.cs:47`）与 Hidden 的基准。
//     `CatchHitObject.cs:153,194-206` `DifficultyRangeInt`，`(int)` 向零截断；复用 `arToPreemptMs`，不另写第二份 AR→P。
//   - `lifetimeLeadMs`（L）：物件**存活起点**到物件时刻的间隔 = `T + 100·T/440`。`ScrollingHitObjectContainer.cs:208-235` 的保守包围盒外扩 100、
//     `ConstantScrollAlgorithm.cs:8-12` 的 `TimeAt(−offset) − T`、`:237-242` 的 `Math.Min(S − MaximumJudgementOffset, …)`；catch 的
//     `HitWindows.Empty`（`CatchHitObject.cs:184`）使偏移为 0；对象池物件的生命期跟 entry 走（`DrawableHitObject.cs:255-258` 的覆盖只对非池化的
//     synthetic entry 生效，`CatchPlayfield.cs:86-91` 注册了池）。香蕉光晕以它为基准：`DrawablePalpableCatchHitObject.cs:20`
//     `DisplayStartTime => LifetimeStart`、`ArgonBananaPiece.cs:112-120`。
// 例：HR 把 AR7 变成 9.8000002，T = 479.99997、P = 479、L = 589.09。
//
// **19f 裁定 B**：Miss 物件照官方继续下落——`ConstantScrollAlgorithm.cs:21-22`
// `PositionAt = (time - currentTime) / timeRange * scrollLength`，不封顶；`ScrollingHitObjectContainer.cs:189-193`
// 每帧对所有存活物件重算位置。所以位置没有 `judged` 钳位。**19h 裁定 2**：位置也没有下限钳位——开头不足一个下落时长的物件与其它物件同速。
//
// `model` 是必填参数、没有默认值：默认值就是旧的 600 ms 后门（19h 裁定 1）。

import { arToPreemptMs, difficultyRange, fround32 } from '../../difficulty/difficultyRanges.ts'

/** 官方 playfield 坐标系下落起点（`ScalingContainer` 顶边，T 之前的位置；**不是**物件出现的位置，出现在 `SPAWN_Y − 100`）。 */
export const SPAWN_Y = -100
/** 接盘线（`stable_catcher_y_position`，沿用旧值）。 */
export const CATCHER_LINE_Y = 340
/** 滚动长度：`ScalingContainer` 的本地高度（`CatchPlayfieldAdjustmentContainer.cs:95-102`，= 接盘线 − `SPAWN_Y`）。 */
export const FALL_LENGTH = 440
/** 保守包围盒的外扩（`ScrollingHitObjectContainer.cs:208` `new RectangleF().Inflate(100)`，取 Bottom）。 */
export const LIFETIME_BOUNDING_INFLATE = 100
/** `DrawableScrollingRuleset.cs:37-47` 的 `time_span_min` / `time_span_max`。 */
export const FALL_TIME_RANGE_MIN_MS = 50
export const FALL_TIME_RANGE_MAX_MS = 20000

/** 官方 `DrawableCatchRuleset.GetTimeRange` 的区间常数（1800, 1200, 450），按位置传给 `difficultyRange`（难度 0 / 5 / 10 的值）。 */
const TIME_RANGE_AT_AR0 = 1800
const TIME_RANGE_AT_AR5 = 1200
const TIME_RANGE_AT_AR10 = 450

export interface CatchFallModel {
  /** T：不取整，夹在 [50, 20000]。位置 = `CATCHER_LINE_Y − 440·(S − t)/T`。 */
  readonly timeRangeMs: number
  /** P：`(int)` 截断，不夹。香蕉缩放旋转与水滴自旋的进度原点是 `S − P`。 */
  readonly timePreemptMs: number
  /** L = `T + 100·T/440`：存活起点是 `S − L`，香蕉光晕的「在屏时长」。 */
  readonly lifetimeLeadMs: number
}

/** AR（已烤进 HR / EZ / DA 的 `beatmap.difficulty.approachRate`）→ 下落模型。唯一入口。AR 先 `fround32`（官方字段是 C# `float`）。 */
export function catchFallModel(approachRate: number): CatchFallModel {
  const ar = fround32(approachRate)
  const raw = difficultyRange(ar, TIME_RANGE_AT_AR0, TIME_RANGE_AT_AR5, TIME_RANGE_AT_AR10)
  const timeRangeMs = Math.min(FALL_TIME_RANGE_MAX_MS, Math.max(FALL_TIME_RANGE_MIN_MS, raw))
  return {
    timeRangeMs,
    timePreemptMs: arToPreemptMs(approachRate),
    lifetimeLeadMs: timeRangeMs + (LIFETIME_BOUNDING_INFLATE * timeRangeMs) / FALL_LENGTH,
  }
}

/** 物件存活起点（进入存活、开始渲染）的谱面时间 = `S − L`。 */
export function catchLifetimeStartMs(objectTimeMs: number, model: CatchFallModel): number {
  return objectTimeMs - model.lifetimeLeadMs
}

/** 物件中心的 playfield Y（osu!px）：纯线性，不钳位、没有 `judged` 参数。`S − T` 时 = `SPAWN_Y`，`S` 时 = `CATCHER_LINE_Y`。 */
export function catchFallY(objectTimeMs: number, trackTimeMs: number, model: CatchFallModel): number {
  return CATCHER_LINE_Y - (FALL_LENGTH * (objectTimeMs - trackTimeMs)) / model.timeRangeMs
}
