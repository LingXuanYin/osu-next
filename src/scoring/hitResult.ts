// 判定语义分类轴：移植自 osu.Game/Rulesets/Scoring/HitResult.cs 的 HitResult 枚举
// 与 HitResultExtensions（参照 pinned-b11b274d）。
//
// 这是 11 号票"判定语义真值表"验收面的落点（19 号票验收面第 3 行，16 枚举 × 6 表 ≈ 96 条，精确匹配）。
//
// 注意：本仓库的 `node --test` 跑在 Node 的 TypeScript strip-only 模式下（见 package.json 的
// `test:unit`），该模式**不支持** `enum` 语法（会直接抛 ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX）。
// 因此这里用 `as const` 对象 + 派生 union 类型模拟枚举，数值必须和官方枚举的**隐式声明顺序**
// 一一对应——`isScorable()` 依赖这个数值区间做范围判断（`result >= Miss && result < IgnoreMiss`），
// 这是官方源码自己的写法，不是我们发明的。official `[Order(N)]` 展示排序是另一套编号，与此无关，
// 千万不要拿 Order 的数字来赋值。
//
// 故意不包含 `LegacyComboIncrease`（官方值为 99，标 `[Obsolete("Do not use.")]`，只服务于旧计分
// 版本兼容）——19 号票已裁定只做 current、不做 classic，这个值在官方自己的
// `HitResultExtensions.ALL_TYPES`（`Enum.GetValues<HitResult>().Except([LegacyComboIncrease])`）
// 与全部真值表测试里也从未出现。

export const HitResult = {
  /** 尚未判定。 */
  None: 0,
  Miss: 1,
  Meh: 2,
  Ok: 3,
  Good: 4,
  Great: 5,
  Perfect: 6,
  SmallTickMiss: 7,
  SmallTickHit: 8,
  LargeTickMiss: 9,
  LargeTickHit: 10,
  SmallBonus: 11,
  LargeBonus: 12,
  IgnoreMiss: 13,
  IgnoreHit: 14,
  /** 长条中途松手：立即清零连击但不计入分数/准确率/判定统计。见 2.2 ComboBreak。 */
  ComboBreak: 15,
  /** osu! 滑条尾的现代判定（非 ClassicSliderBehaviour）。 */
  SliderTailHit: 16,
} as const;

export type HitResult = (typeof HitResult)[keyof typeof HitResult];

/** 除 None 外的全部判定类型，等价官方 `HitResultExtensions.ALL_TYPES`（已排除 LegacyComboIncrease）。 */
export const ALL_HIT_RESULTS: readonly HitResult[] = [
  HitResult.Miss,
  HitResult.Meh,
  HitResult.Ok,
  HitResult.Good,
  HitResult.Great,
  HitResult.Perfect,
  HitResult.SmallTickMiss,
  HitResult.SmallTickHit,
  HitResult.LargeTickMiss,
  HitResult.LargeTickHit,
  HitResult.SmallBonus,
  HitResult.LargeBonus,
  HitResult.IgnoreMiss,
  HitResult.IgnoreHit,
  HitResult.ComboBreak,
  HitResult.SliderTailHit,
];

/** 是否计入连击（正反两个方向都算，即 IncreasesCombo || BreaksCombo）。 */
export function affectsCombo(result: HitResult): boolean {
  switch (result) {
    case HitResult.Miss:
    case HitResult.Meh:
    case HitResult.Ok:
    case HitResult.Good:
    case HitResult.Great:
    case HitResult.Perfect:
    case HitResult.LargeTickHit:
    case HitResult.LargeTickMiss:
    case HitResult.ComboBreak:
    case HitResult.SliderTailHit:
      return true;
    default:
      return false;
  }
}

/** 是否命中成功（miss 类判定与 None/IgnoreMiss/IgnoreHit/ComboBreak 都不算命中）。 */
export function isHit(result: HitResult): boolean {
  switch (result) {
    case HitResult.None:
    case HitResult.IgnoreMiss:
    case HitResult.Miss:
    case HitResult.SmallTickMiss:
    case HitResult.LargeTickMiss:
    case HitResult.ComboBreak:
      return false;
    default:
      return true;
  }
}

/** 连击 +1：既计入连击又命中成功。 */
export function increasesCombo(result: HitResult): boolean {
  return affectsCombo(result) && isHit(result);
}

/** 连击清零：计入连击但未命中。 */
export function breaksCombo(result: HitResult): boolean {
  return affectsCombo(result) && !isHit(result);
}

/** 是否计入准确率。ComboBreak/LegacyComboIncrease 恒不计入，其余为 "可计分且非奖励分"。 */
export function affectsAccuracy(result: HitResult): boolean {
  if (result === HitResult.ComboBreak) return false;
  return isScorable(result) && !isBonus(result);
}

/** 是否是最基础的判定档（可计分、非 tick、非奖励分）。 */
export function isBasic(result: HitResult): boolean {
  if (result === HitResult.ComboBreak) return false;
  return isScorable(result) && !isTick(result) && !isBonus(result);
}

/** 是否是 tick 类小判定（滑条 tick / 滑条尾）。 */
export function isTick(result: HitResult): boolean {
  switch (result) {
    case HitResult.LargeTickHit:
    case HitResult.LargeTickMiss:
    case HitResult.SmallTickHit:
    case HitResult.SmallTickMiss:
    case HitResult.SliderTailHit:
      return true;
    default:
      return false;
  }
}

/** 是否是奖励分（spinner bonus 等，不计入准确率分母/分子）。 */
export function isBonus(result: HitResult): boolean {
  switch (result) {
    case HitResult.SmallBonus:
    case HitResult.LargeBonus:
      return true;
    default:
      return false;
  }
}

/** 是否算 miss（含各类 tick miss 与 ComboBreak，但不含 IgnoreHit）。 */
export function isMiss(result: HitResult): boolean {
  switch (result) {
    case HitResult.IgnoreMiss:
    case HitResult.Miss:
    case HitResult.SmallTickMiss:
    case HitResult.LargeTickMiss:
    case HitResult.ComboBreak:
      return true;
    default:
      return false;
  }
}

/**
 * 是否参与计分（ScoreProcessor 的 currentComboPortion/currentBonusPortion 会消费它）。
 * 官方实现是数值区间判断 `result >= Miss && result < IgnoreMiss`，额外把
 * ComboBreak/SliderTailHit 特判为 true（它们的声明顺序在 IgnoreMiss 之后，落在区间外）。
 */
export function isScorable(result: HitResult): boolean {
  switch (result) {
    case HitResult.ComboBreak:
    case HitResult.SliderTailHit:
      return true;
    default:
      return result >= HitResult.Miss && result < HitResult.IgnoreMiss;
  }
}

/**
 * 一个 Judgement 的默认 MinResult（"这个物件没接住时退化成什么判定"），
 * 移植自 osu.Game/Rulesets/Judgements/Judgement.cs 的 `MinResult` getter默认实现。
 * 各模式/各物件类型可以覆写这个映射（例如 osu! 滑条尾的 ClassicSliderBehaviour 分支），
 * 那部分不在本模块范围内——这里只提供官方"没有特殊覆写时"的默认表。
 */
export function defaultMinResultFor(maxResult: HitResult): HitResult {
  switch (maxResult) {
    case HitResult.SmallBonus:
    case HitResult.LargeBonus:
    case HitResult.IgnoreHit:
      return HitResult.IgnoreMiss;
    case HitResult.SmallTickHit:
      return HitResult.SmallTickMiss;
    case HitResult.LargeTickHit:
      return HitResult.LargeTickMiss;
    case HitResult.SliderTailHit:
      return HitResult.IgnoreMiss;
    default:
      return HitResult.Miss;
  }
}

/**
 * 官方 `Judgement.HealthIncreaseFor(HitResult)` 的默认表（`DEFAULT_MAX_HEALTH_INCREASE = 0.05`，
 * 每档满分判定按比例回/扣血）。只有**没有覆写这张表的物件**才会用到它——四模式的具体
 * HealthProcessor（osu! `getHealthIncreaseFor`、taiko 每种 Judgement 子类、catch/mania 的
 * `LegacyDrainingHealthProcessor.GetHealthIncreaseFor`）几乎都整表覆写，这张默认表主要服务于
 * `TestSceneDrainingHealthProcessor` 官方测试用的 `JudgeableHitObject`（用裸 `Judgement`，
 * 不覆写 `HealthIncreaseFor`），以及 osu! 现代 HP 表里极少数未特判、需要落回默认值的分支。
 */
export function defaultHealthIncreaseFor(result: HitResult): number {
  const DEFAULT_MAX_HEALTH_INCREASE = 0.05;
  switch (result) {
    case HitResult.SmallTickHit:
      return DEFAULT_MAX_HEALTH_INCREASE * 0.5;
    case HitResult.SmallTickMiss:
      return -DEFAULT_MAX_HEALTH_INCREASE * 0.5;
    case HitResult.SliderTailHit:
    case HitResult.LargeTickHit:
      return DEFAULT_MAX_HEALTH_INCREASE;
    case HitResult.LargeTickMiss:
      return -DEFAULT_MAX_HEALTH_INCREASE;
    case HitResult.Miss:
      return -DEFAULT_MAX_HEALTH_INCREASE * 2;
    case HitResult.Meh:
      return DEFAULT_MAX_HEALTH_INCREASE * 0.05;
    case HitResult.Ok:
      return DEFAULT_MAX_HEALTH_INCREASE * 0.5;
    case HitResult.Good:
      return DEFAULT_MAX_HEALTH_INCREASE * 0.75;
    case HitResult.Great:
      return DEFAULT_MAX_HEALTH_INCREASE;
    case HitResult.Perfect:
      return DEFAULT_MAX_HEALTH_INCREASE * 1.05;
    case HitResult.SmallBonus:
      return DEFAULT_MAX_HEALTH_INCREASE * 0.5;
    case HitResult.LargeBonus:
      return DEFAULT_MAX_HEALTH_INCREASE;
    default:
      return 0;
  }
}
