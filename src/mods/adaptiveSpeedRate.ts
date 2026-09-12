// 23 号票：Adaptive Speed（官方 `ModAdaptiveSpeed`）的纯速率引擎——按最近 8 次命中的相对时机
// 做一致性加权与指数阻尼，连续调整速度；miss 固定按 0.95 处理。
//
// 出处（`git show pinned-b11b274d:osu.Game/Rulesets/Mods/ModAdaptiveSpeed.cs` 逐字核对，
// `Interpolation.{Lerp,Damp,DampContinuously}` 出自
// `git show pinned-framework-2026.629.0:osu.Framework/Utils/Interpolation.cs`）：
//   - `recent_rate_count = 8`；`recentRates` 初始全部填 `InitialRate`。
//   - miss：`getRelativeRateChange` 恒返回 `rate_change_on_miss = 0.95`；
//     hit：`Clamp((endTime - prevEndTime) / (timeAbsolute - prevEndTime), 0.9, 1.11)`
//     （`min_allowable_rate_change`/`max_allowable_rate_change`）。
//   - 每次判定：`recentRates` 出队头、把 `Clamp(relativeChange * SpeedChange, 0.4, 2.5)`
//     （`min_allowable_rate`/`max_allowable_rate`）压入队尾，再 `updateTargetRate()`。
//   - `updateTargetRate`：`consistency = Σ sign(recentRates[i] - recentRates[i-1])`（i=1..7），
//     `targetRate = Lerp(targetRate, average(recentRates), |consistency| / (recent_rate_count-1))`。
//   - 每帧：`SpeedChange = DampContinuously(SpeedChange, targetRate, halfTime=50, elapsedFrameTime)`
//     （`Interpolation.DampContinuously(current,target,halfTime,elapsed) = Lerp(current, target,
//     1 - 0.5^(elapsed/halfTime))`，`elapsedFrameTime` 与官方同单位——毫秒）。`SpeedChange` 是
//     `BindableNumber` 会自动钳到 `[min_allowable_rate, max_allowable_rate]`，本文件在 `stepFrame`
//     里显式钳一次，等价复刻这条自动钳位。
//   - `ApplyToRate(time, rate=1) = rate * InitialRate.Value`——难度计算的静态近似，**不是**
//     `SpeedChange`（"已知简化点"，见 `timeRamp.ts` 头注释同一条约定：DT/HT/WU/WD/AS 全部只在
//     难度计算里取一次静态值）。
//
// **catch 官方没有注册 `ModAdaptiveSpeed`**（05 号草稿 §1 已核实）——本文件是纯函数，不知道
// 调用方是哪个 ruleset，"catch 不暴露这个 mod"是面板/目录层的职责，不是本文件的职责。
//
// 关于回放 seek 撤销判定（`OnRevertResult`）：本文件把"出队/入队"设计成显式的 `pushHitResult`/
// `revertHitResult` 一对函数，`dequeuedRate` 由调用方按判定物件存起来（等价官方
// `ratesForRewinding` 字典）——这条"按物件记住被挤出的旧值"的簿记属于 Replay/seek 架构（26 号票
// 范围），本文件只提供两个互为参数的纯函数，不持有"哪个物件对应哪个旧值"这张表。

export const ADAPTIVE_MIN_ALLOWABLE_RATE = 0.4
export const ADAPTIVE_MAX_ALLOWABLE_RATE = 2.5
export const ADAPTIVE_MIN_RATE_CHANGE = 0.9
export const ADAPTIVE_MAX_RATE_CHANGE = 1.11
export const ADAPTIVE_RATE_CHANGE_ON_MISS = 0.95
export const ADAPTIVE_RECENT_RATE_COUNT = 8
export const ADAPTIVE_DAMP_HALF_TIME_MS = 50

export interface AdaptiveSpeedState {
  /** 定长 8 的双端队列，最旧的在下标 0。 */
  readonly recentRates: readonly number[]
  readonly targetRate: number
  /** 官方 `SpeedChange.Value`——听感/判定实际使用的瞬时速率，逐帧向 `targetRate` 阻尼趋近。 */
  readonly speedChange: number
}

export interface AdaptiveSpeedPushResult {
  readonly state: AdaptiveSpeedState
  /** 被挤出队列头部的旧值——调用方需要按判定物件存起来，供 `revertHitResult` 撤销判定时塞回队头。 */
  readonly dequeuedRate: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function lerp(start: number, final: number, amount: number): number {
  return start + (final - start) * amount
}

/** `Interpolation.Damp`：`base` 固定在 `[0,1]`（本文件只在 `dampContinuously` 内部以 0.5 调用，
 *  不对外暴露任意 base——`DampContinuously` 是官方唯一实际调用点）。 */
function damp(start: number, final: number, base: number, exponent: number): number {
  return lerp(start, final, 1 - Math.pow(base, exponent))
}

/** `Interpolation.DampContinuously`：帧率无关的指数阻尼，`halfTimeMs`/`elapsedMs` 同单位。 */
export function dampContinuously(current: number, target: number, halfTimeMs: number, elapsedMs: number): number {
  return damp(current, target, 0.5, elapsedMs / halfTimeMs)
}

/** 对应 `ModAdaptiveSpeed()` 构造函数 + `ApplyToTrack` 里对 `recentRates` 的初始化：
 *  队列 8 格全部填 `initialRate`，`targetRate`/`speedChange` 也从 `initialRate` 起步。 */
export function createAdaptiveSpeedState(initialRate: number): AdaptiveSpeedState {
  return {
    recentRates: Array.from({ length: ADAPTIVE_RECENT_RATE_COUNT }, () => initialRate),
    targetRate: initialRate,
    speedChange: initialRate,
  }
}

/**
 * 对应 `ModAdaptiveSpeed.getRelativeRateChange`。`isHit=false`（miss）恒返回
 * `ADAPTIVE_RATE_CHANGE_ON_MISS`；命中时用"这个物件与上一个物件的官方间隔" ÷ "实际打出的间隔"
 * 近似"我打得比官方节奏快/慢多少倍"，钳到 `[0.9, 1.11]` 防止单次命中造成过大的速率突变。
 */
export function getRelativeRateChange(params: {
  readonly isHit: boolean
  readonly hitObjectEndTimeMs: number
  readonly precedingEndTimeMs: number
  readonly timeAbsoluteMs: number
}): number {
  if (!params.isHit) return ADAPTIVE_RATE_CHANGE_ON_MISS
  const raw = (params.hitObjectEndTimeMs - params.precedingEndTimeMs) / (params.timeAbsoluteMs - params.precedingEndTimeMs)
  return clamp(raw, ADAPTIVE_MIN_RATE_CHANGE, ADAPTIVE_MAX_RATE_CHANGE)
}

/** 对应 `ModAdaptiveSpeed.updateTargetRate`：一致性加权——命中越"一边倒"（持续偏快或持续偏慢），
 *  越快地把 `targetRate` 拉向 `recentRates` 的平均值；忽快忽慢时 `consistency` 接近 0，
 *  `targetRate` 几乎不动。 */
function computeUpdatedTargetRate(currentTargetRate: number, recentRates: readonly number[]): number {
  let consistency = 0
  for (let i = 1; i < recentRates.length; i++) {
    consistency += Math.sign(recentRates[i]! - recentRates[i - 1]!)
  }
  const average = recentRates.reduce((sum, v) => sum + v, 0) / recentRates.length
  const weight = Math.abs(consistency) / (recentRates.length - 1)
  return lerp(currentTargetRate, average, weight)
}

/**
 * 对应 `ModAdaptiveSpeed.ApplyToDrawableHitObject` 里 `OnNewResult` 分支：
 * 出队最旧值、把这次判定换算出的相对速率变化（乘上当前 `speedChange` 再钳位）入队尾，
 * 重新计算 `targetRate`。返回的 `dequeuedRate` 供调用方存起来以便 `revertHitResult`。
 */
export function pushHitResult(state: AdaptiveSpeedState, relativeRateChange: number): AdaptiveSpeedPushResult {
  const dequeuedRate = state.recentRates[0]!
  const nextRate = clamp(relativeRateChange * state.speedChange, ADAPTIVE_MIN_ALLOWABLE_RATE, ADAPTIVE_MAX_ALLOWABLE_RATE)
  const recentRates = [...state.recentRates.slice(1), nextRate]
  const targetRate = computeUpdatedTargetRate(state.targetRate, recentRates)
  return { state: { recentRates, targetRate, speedChange: state.speedChange }, dequeuedRate }
}

/**
 * 对应 `ModAdaptiveSpeed.ApplyToDrawableHitObject` 里 `OnRevertResult` 分支：把 `pushHitResult`
 * 挤出去的旧值塞回队头、丢弃队尾（撤销那次入队），重新计算 `targetRate`。
 *
 * **与官方一致的已知非对称性**（照抄不"修正"）：`updateTargetRate` 读的是"调用时刻的
 * `targetRate`"，不是"push 之前的 `targetRate`"——`revertHitResult(pushHitResult(s,x).state,
 * pushHitResult(s,x).dequeuedRate)` 会精确复原 `recentRates`，但 `targetRate` 不一定等于原始
 * `s.targetRate`（除非这次 push 造成的 `consistency` 恰好是 0）。官方 C# 版本的 `updateTargetRate`
 * 同样直接读字段 `targetRate`（此刻已经被 push 改过），revert 分支从未尝试恢复"push 之前"的
 * `targetRate`——这不是本文件遗漏的功能，是移植对象本来的行为。
 */
export function revertHitResult(state: AdaptiveSpeedState, dequeuedRate: number): AdaptiveSpeedState {
  const recentRates = [dequeuedRate, ...state.recentRates.slice(0, -1)]
  const targetRate = computeUpdatedTargetRate(state.targetRate, recentRates)
  return { recentRates, targetRate, speedChange: state.speedChange }
}

/** 对应 `ModAdaptiveSpeed.Update(Playfield)`：每帧把 `speedChange` 向 `targetRate` 阻尼推进。
 *  `elapsedFrameTimeMs` = 本帧与上一帧之间流逝的谱面时间（毫秒）——与官方 `playfield.Clock.
 *  ElapsedFrameTime` 同单位。显式钳位复刻 `BindableNumber<double>` 的自动区间约束。 */
export function stepFrame(state: AdaptiveSpeedState, elapsedFrameTimeMs: number): AdaptiveSpeedState {
  const nextSpeedChange = clamp(
    dampContinuously(state.speedChange, state.targetRate, ADAPTIVE_DAMP_HALF_TIME_MS, elapsedFrameTimeMs),
    ADAPTIVE_MIN_ALLOWABLE_RATE,
    ADAPTIVE_MAX_ALLOWABLE_RATE,
  )
  return { ...state, speedChange: nextSpeedChange }
}

/** 对应 `ModAdaptiveSpeed.ApplyToRate(time, rate=1) = rate * InitialRate.Value`——难度计算用的
 *  静态近似，见文件头注释；不读 `state.speedChange`。 */
export function applyAdaptiveSpeedRateForDifficulty(initialRate: number, rate = 1): number {
  return rate * initialRate
}

/**
 * 对应 `ModAdaptiveSpeed.ApplyToBeatmap` 里 `precedingEndTimes` 字典的计算：给定谱面里每个
 * "会参与本 mod 计算的物件"（`getAllApplicableHitObjects` 过滤 `HitWindows != Empty`——含嵌套
 * 物件，例如滑条头/尾——这一步不在本函数里，调用方负责传入已经过滤好的列表）与它的结束时间，
 * 算出每个物件对应的"前一个不同结束时间"（不是"前一个物件"，是"前一个**不同的**结束时间"——
 * 官方原文用 `Distinct()` 去重后再二分查找，两个物件结束时间恰好相同时它们会共享同一个
 * "前一个结束时间"）。
 *
 * 找不到更早结束时间的物件（谱面里结束时间最早的那一批）**不会出现在返回的 Map 里**——这与官方
 * `if (index >= 0) precedingEndTimes.Add(...)` 的"没有更早的就不登记"完全对应，调用方（等价
 * 官方 `shouldProcessResult`）据此判断"这个物件不参与 Adaptive Speed 的速率计算"。
 *
 * `hitObject` 是不透明的调用方 key（可以是物件引用本身，也可以是稳定的索引/id）——本函数不认识
 * 具体物件形状，那是 `src/modes/`/`src/beatmap/` 的范围，不在本票文件所有权内。
 *
 * 已知简化：官方用 `List.BinarySearch`（O(log n)），这里用 `indexOf`（O(n)）——功能等价，
 * 谱面物件数量级（几千）下差异可忽略；调用方如果要接一份真的很长的谱面且发现这里是性能瓶颈，
 * 换成二分查找即可，不影响返回值。
 */
export function computePrecedingEndTimes<T>(
  hitObjectsWithEndTime: readonly { readonly hitObject: T; readonly endTimeMs: number }[],
): Map<T, number> {
  const distinctSortedEndTimes = [...new Set(hitObjectsWithEndTime.map((h) => h.endTimeMs))].sort((a, b) => a - b)
  const result = new Map<T, number>()
  for (const { hitObject, endTimeMs } of hitObjectsWithEndTime) {
    const index = distinctSortedEndTimes.indexOf(endTimeMs)
    const precedingIndex = index - 1
    if (precedingIndex >= 0) result.set(hitObject, distinctSortedEndTimes[precedingIndex]!)
  }
  return result
}
