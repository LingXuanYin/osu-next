// 24 号票：Accuracy Challenge（AC）纯逻辑核心。逐字移植自
// `osu.Game/Rulesets/Mods/ModAccuracyChallenge.cs`（pinned-b11b274d，四模式共用同一个基类——
// `OsuModAccuracyChallenge` 只是空壳子类，taiko/catch/mania 的 ruleset 直接
// `new ModAccuracyChallenge()`，没有各自的子类，本模块因此四模式通用）。
//
// **官方不是走 `HealthProcessor.FailConditions` 那条"追加失败条件"的钩子**——源码里
// `protected override bool FailCondition(HealthProcessor, JudgementResult) => false;`
// 显式否决了那条路径；真正生效的是 `ApplyToScoreProcessor` 里对
// `scoreProcessor.Accuracy`/`MaximumAccuracy` 的 `BindValueChanged`，accuracy 一变就立刻
// `TriggerFailure()`——是"分数处理器状态变化"驱动，不是"逐个判定回调"驱动。
//
// **本仓库的接线现实**（读 `src/modes/{Osu,Taiko,Catch,Mania}Ruleset.ts` 核实，四个文件写法
// 一致）：每次判定固定顺序是
//     this.healthProcessor.applyResult(jr)
//     this.scoreProcessor.applyResult(jr)
// ——健康处理器先于分数处理器更新。如果把本模块接成 `src/scoring/healthProcessor.ts` 暴露的
// `HealthProcessor.addFailCondition`，回调里能读到的 `scoreProcessor.accuracy` 是**上一次判定**
// 的值，天生落后一拍，不是官方"这次判定后立刻检查"的语义。`src/modes/*.ts` 不在本票范围内，
// 这两行调用顺序换不了，所以**没有**把 AC 接成 `FailCondition`。
//
// 27-2 的接入点（取代 24 号票"渲染循环里求值"的接线）：`Gameplay.svelte` 经
// `LoadBeatmapOptions.onJudgementCommitted` 在**每次判定提交之后**（两个 `applyResult` 都已跑完）求值本模块的
// `shouldTriggerAccuracyChallengeFailure`，命中则调 `ModeRuleset.triggerAccuracyFailure`，经 HealthProcessor 的
// 闩锁失败（同一道回放门）。`addFailCondition` 仍不用：HP 先于分数处理器更新，那里读到的准确率落后一拍；
// 提交之后的回调读到的是这次判定后的真实快照。时机与官方 `BindValueChanged`（分数变化即求值）一致；失败闩锁
// 落在使准确率跌破门槛的那次判定上，回退到它之前即撤销。
// parity 修正（不是回归；裁定 2026-10-23）：AC 失败设置 hasFailed，与官方经 HP 闩锁一致（ModAccuracyChallenge 的失败走 HealthProcessor，
// ModFailCondition.cs:27-28）。因此结果页显示 F，回放不保存（App.svelte 的 recordedReplay && !hasFailed）。

export type AccuracyChallengeMode = 'standard' | 'maximumAchievable'

export interface AccuracyChallengeSettings {
  readonly minimumAccuracy: number
  readonly mode: AccuracyChallengeMode
}

/** `MinimumAccuracy` 的官方边界：
 *  `BindableDouble { MinValue = 0.60, MaxValue = 0.999, Precision = 0.001, Default = 0.9 }`。 */
export const ACCURACY_CHALLENGE_MIN = 0.6
export const ACCURACY_CHALLENGE_MAX = 0.999
export const ACCURACY_CHALLENGE_PRECISION = 0.001
export const ACCURACY_CHALLENGE_DEFAULT_MINIMUM_ACCURACY = 0.9

/** 官方 `AccuracyMode` 枚举声明顺序：`MaximumAchievable` 排在 `Standard` 前面（C# 枚举默认从 0
 *  开始编号，`MaximumAchievable = 0`），`public Bindable<AccuracyMode> AccuracyJudgeMode { get; } = new Bindable<AccuracyMode>();`
 *  没有显式传初值，落在枚举默认值 0 ⇒ **默认档是 MaximumAchievable，不是 Standard**——
 *  这个坑已经在 `TestSceneModAccuracyChallenge.TestMaximumAchievableAccuracy` 里被验证：
 *  它甚至没有显式设置 `AccuracyJudgeMode`，仍然测的是 MaximumAchievable 分支。 */
export const ACCURACY_CHALLENGE_DEFAULT_MODE: AccuracyChallengeMode = 'maximumAchievable'

function roundToPrecision(value: number, precision: number): number {
  return Math.round(value / precision) * precision
}

/** 校正/夹紧用户设置到官方边界；`Precision` 用四舍五入吸附到最近的 0.001 刻度，镜像
 *  `BindableNumber<double>.Precision` 的赋值语义。 */
export function normalizeAccuracyChallengeSettings(
  partial: Partial<AccuracyChallengeSettings>,
): AccuracyChallengeSettings {
  const rawAccuracy = partial.minimumAccuracy ?? ACCURACY_CHALLENGE_DEFAULT_MINIMUM_ACCURACY
  const clamped = Math.min(ACCURACY_CHALLENGE_MAX, Math.max(ACCURACY_CHALLENGE_MIN, rawAccuracy))
  return {
    minimumAccuracy: roundToPrecision(clamped, ACCURACY_CHALLENGE_PRECISION),
    mode: partial.mode ?? ACCURACY_CHALLENGE_DEFAULT_MODE,
  }
}

/** 给定这次判定后的实时 accuracy（由调用方按 `settings.mode` 选择传 `accuracy` 还是
 *  `maximumAccuracy`）与门槛，判断是否应当触发失败。纯比较，逐字对应官方
 *  `if (s.NewValue < MinimumAccuracy.Value) TriggerFailure();`。 */
export function shouldTriggerAccuracyChallengeFailure(currentAccuracy: number, minimumAccuracy: number): boolean {
  return currentAccuracy < minimumAccuracy
}

/**
 * `settings.mode` → 从成绩快照里该读哪个字段。
 *
 * `maximumAccuracy` 已由 `ModeRulesetScoreState` 透传（`src/modes/types.ts`，23b 号票补齐；四个 ruleset 的
 * `getScoreState()` 都返回它）。本函数的参数类型仍把它标成可选，缺席时退回 `accuracy`，这只是类型层面的兜底，
 * 正常路径不会走到。
 */
export function pickAccuracyForMode(
  mode: AccuracyChallengeMode,
  scoreState: { readonly accuracy: number; readonly maximumAccuracy?: number },
): number {
  if (mode === 'standard') return scoreState.accuracy
  return scoreState.maximumAccuracy ?? scoreState.accuracy
}
