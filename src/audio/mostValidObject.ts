// 28b 号票：taiko 鼓面反馈音（`DrumSampleTriggerSource`）与 mania 列反馈音
// （`GameplaySampleTriggerSource`，mania 每列各自一份）共用的"这一刻按下该配哪个物件的采样"算法——
// 逐字对照 `osu.Game/Rulesets/UI/GameplaySampleTriggerSource.cs` `GetMostValidObject()`
// （`pinned-b11b274d`）。**范围缩减**：官方版本区分"顶层物件"与"嵌套物件"（`GetAllNested` 找
// 顶层物件到期未判定的嵌套子物件里最早的一个，例如 mania 长条头判定完之后应该改配尾的采样）——
// 本port的四个具体 Ruleset 里 taiko/mania 的候选物件在数值上都只有一组采样（taiko 单个"hit"没有
// 嵌套；mania 长条头尾共用同一个 `ManiaHold.samples`，不像官方区分头/尾各自的 `HitSampleInfo`），
// 因此这里没有实现"嵌套"这一层——每个候选条目已经是它自己"最终会被选中"的采样来源，
// 等价于官方在"没有嵌套物件"这个特例下的行为（`GetAllNested(...).FirstOrDefault() ?? hitObject`
// 在空序列时就是 `hitObject` 自己）。差异与影响写进最终报告"最不确定的两处"。
//
// 状态（`MostValidObjectState`）由调用方持有——taiko 全局一份，mania 每列一份（`GameplaySample
// TriggerSource` 本身就是"每个 HitObjectContainer 一份"，taiko 只有一个全局容器，mania 每列一个）。
// **调用方必须在 `seekTo()`（任意方向）与 `loadBeatmap()` 时重置状态**（`resetMostValidObjectState`）
// ——官方靠 `IGameplayClock.IsRewinding` 在 `Update()` 里做同一件事（"倒放时清空缓存,下次
// `GetMostValidObject` 重新从头找"），本port没有逐帧 `Update()` 可以钩，改为在两个离散事件点做。

/** 参与选择的一个候选条目——调用方把自己的物件状态压成这个最小形状。`timeMs` 是官方
 *  `HitObject.StartTime`（taiko 是这个 hit 自己的时间；mania 是 tap 时间或长条头时间——都是
 *  "这个顶层物件的起始时间"，不是结束时间）。`allJudged` 是官方 `HitObjectLifetimeEntry.AllJudged`
 *  ——这个物件是否已经完全判定完（taiko 强击要头尾都判完；mania 长条要尾判完）。 */
export interface MostValidCandidate {
  readonly timeMs: number
  readonly allJudged: boolean
}

/** 调用方持有的不透明游标——`{ index: null }` 是初始状态（"还没选过任何候选"）。 */
export interface MostValidObjectState {
  index: number | null
}

export function createMostValidObjectState(): MostValidObjectState {
  return { index: null }
}

/** seekTo（任意方向）/loadBeatmap 时调用——见文件头注释。 */
export function resetMostValidObjectState(state: MostValidObjectState): void {
  state.index = null
}

/**
 * `entries` 必须已经按 `timeMs` 升序排列（调用方保证，两个调用点都是"构造时按谱面顺序建好的
 * 物件数组"，天然满足）。`missWindowMs` 是这个模式的 Miss 判定窗——`isCloseEnoughToCurrentTime`
 * 用它的 2 倍做阈值（`GameplaySampleTriggerSource.cs`
 * `getReferenceTime() >= h.StartTime - h.HitWindows.WindowFor(HitResult.Miss) * 2`）。
 * 找不到任何候选（`entries` 为空）返回 `null`。
 */
export function getMostValidObjectIndex(entries: readonly MostValidCandidate[], referenceTimeMs: number, missWindowMs: number, state: MostValidObjectState): number | null {
  if (entries.length === 0) {
    state.index = null
    return null
  }

  const current = state.index !== null ? entries[state.index] : undefined
  if (state.index === null || current === undefined || current.allJudged) {
    let candidateIndex = -1
    for (let i = 0; i < entries.length; i++) {
      if (!entries[i]!.allJudged) {
        candidateIndex = i
        break
      }
    }

    if (candidateIndex === -1) {
      // "In the case there are no non-judged objects, the last hit object should be used instead."
      state.index = entries.length - 1
    } else {
      const candidate = entries[candidateIndex]!
      if (referenceTimeMs >= candidate.timeMs - missWindowMs * 2) {
        state.index = candidateIndex
      } else if (state.index === null) {
        // `mostValidObject ??= hitObjectContainer.Entries.FirstOrDefault();` ——只在此前从未选过
        // 任何候选时才回退到第一个物件,已经选过（哪怕现在离得不够近）就保留旧值不动。
        state.index = 0
      }
    }
  }

  return state.index
}

// ---------------------------------------------------------------------
// 28c-B 号：嵌套层选择——`GameplaySampleTriggerSource.GetMostValidObject()` 末尾那一段
// （官方源码见文件开头引用）：
//
//   // If the fallback has been judged then we want the sample from the object itself.
//   if (isAlreadyHit(mostValidObject)) return mostValidObject.HitObject;
//   // Else we want the earliest valid nested.
//   return getAllNested(mostValidObject.HitObject).OrderBy(h => h.GetEndTime())
//              .SkipWhile(h => h.GetEndTime() <= getReferenceTime())
//              .FirstOrDefault() ?? mostValidObject.HitObject;
//
// 顶层选中的候选（`getMostValidObjectIndex` 已经算出来的那个）还没有整体判完时，真正要用的采样
// 不是候选自己的、而是它嵌套子物件里"最早一个尚未结束"的那个（按结束时间升序排列，跳过已经结束
// 的，取剩下里最早的一个）；找不到符合条件的嵌套子物件（没有嵌套，或全部都已结束）就退回候选
// 自己。已经整体判完的候选恒退回候选自己（`isAlreadyHit` 分支）。
//
// **接线状态**：taiko 的 hit 没有嵌套子物件（`Hit.cs:76` 嵌套 `Samples = Samples`），不需要接这
// 一层；mania 的 `ManiaRuleset.triggerColumnFeedback` 已经接了（长条头/尾——官方 `HoldNote.
// CreateNestedHitObjects`：`Head.Samples = GetNodeSamples(0)`，`Tail.Samples =
// GetNodeSamples(Count-1)` 恒为空表，`Column.cs:192` 按列键 `Play()` 会在头判完、尾未判之前选中
// 尾、默认不发声——28c-B 核实修复，见该处调用点注释）。osu!/catch 走判定驱动而非按键驱动的
// `GameplaySampleTriggerSource` 路径，本来就用不上这一层。
// ---------------------------------------------------------------------

/** 官方 `HitObject`（嵌套子物件）的最小形状——`endTimeMs` 是 `GetEndTime()`，`value` 是这个
 *  嵌套子物件自己的采样（调用方决定装什么，这里不关心具体类型）。 */
export interface MostValidNestedPiece<T> {
  readonly endTimeMs: number
  readonly value: T
}

/** `resolveMostValidPiece` 用的候选形状——比 `MostValidCandidate` 多两个字段：`value` 是这个
 *  候选**自己**的采样（`isAlreadyHit` 成立、或没有可用嵌套子物件时的回退值），`nested` 是它的
 *  嵌套子物件列表（省略或空数组 = 没有嵌套，恒退回 `value`）。 */
export interface MostValidPieceCandidate<T> extends MostValidCandidate {
  readonly value: T
  readonly nested?: readonly MostValidNestedPiece<T>[]
}

/**
 * `getMostValidObjectIndex` 之上叠一层嵌套选择，直接返回"这一刻该播哪组采样"，找不到任何候选
 * 返回 `null`。`entries`/`referenceTimeMs`/`missWindowMs`/`state` 语义与 `getMostValidObjectIndex`
 * 完全一致（内部就是先调它选出顶层候选）。
 */
export function resolveMostValidPiece<T>(
  entries: readonly MostValidPieceCandidate<T>[],
  referenceTimeMs: number,
  missWindowMs: number,
  state: MostValidObjectState,
): T | null {
  const index = getMostValidObjectIndex(entries, referenceTimeMs, missWindowMs, state)
  if (index === null) return null
  const entry = entries[index]!
  if (entry.allJudged) return entry.value

  const nested = entry.nested
  if (!nested || nested.length === 0) return entry.value

  // `OrderBy(GetEndTime)`——原地排序一份拷贝，不动调用方数组；JS 引擎的 `Array#sort` 自 V8 7.0/
  // Node 11 起对任意长度都保证稳定，端时间相同时保留调用方给出的原始顺序（对应官方 LINQ
  // `OrderBy` 的稳定排序语义）。
  const sorted = [...nested].sort((a, b) => a.endTimeMs - b.endTimeMs)
  // `SkipWhile(EndTime <= referenceTime).FirstOrDefault()`
  for (const piece of sorted) {
    if (piece.endTimeMs > referenceTimeMs) return piece.value
  }
  // `?? mostValidObject.HitObject`
  return entry.value
}
