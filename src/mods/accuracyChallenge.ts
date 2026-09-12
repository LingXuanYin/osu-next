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
// 正确的接入点是 `Gameplay.svelte`（25 号票）渲染循环里 `ruleset.advance(nowMs)` 之后、
// `scoreState = ruleset.getScoreState()` 之后——那时两个 `applyResult` 都已经跑完，`scoreState`
// 是这次判定后的真实快照。见本票报告"需要 leader 代为接线的确切代码"一节：紧挨着现有的
// `if (scoreState?.hasFailed) dispatch({ type: 'fail' })` 加一条等价判断，直接复用同一条
// 'fail' 状态迁移，不需要往 `ModeRuleset`/`HealthProcessor` 加任何新接口去外部触发失败。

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
 * ⚠️ **`maximumAccuracy` 目前不在 `src/modes/types.ts` 的 `ModeRulesetScoreState` 里**——本票不
 * 拥有该文件，这是需要 leader/25 号票扩接口的地方：四个 ruleset 的 `getScoreState()` 内部都已经
 * 持有 `scoreProcessor.maximumAccuracy`（`src/scoring/scoreProcessor.ts` 第 50 行的字段），只是
 * 没有透传到 `ModeRulesetScoreState` 上。在接口补上之前，`maximumAccuracy` 缺席时本函数退回
 * `accuracy`（不是"更宽松"就是"更严格"，取决于具体成绩曲线，纯粹是"没有更好的输入就不算"的
 * 退化，不代表这是正确行为）——见报告。
 */
export function pickAccuracyForMode(
  mode: AccuracyChallengeMode,
  scoreState: { readonly accuracy: number; readonly maximumAccuracy?: number },
): number {
  if (mode === 'standard') return scoreState.accuracy
  return scoreState.maximumAccuracy ?? scoreState.accuracy
}
