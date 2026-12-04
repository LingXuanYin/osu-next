// ScoreProcessor：Standardised 计分的纯函数核心，逐字移植自
// osu.Game/Rulesets/Scoring/ScoreProcessor.cs 及四模式各自的 `{Osu,Taiko,Catch,Mania}ScoreProcessor`
// （pinned-b11b274d）。只做 current（Standardised），不做 Classic 分数换算——19 号票已裁定
// 计分的 Classic 半部分不适用，`ScoreInfoExtensions.GetDisplayScore` 那套 legacy 二次拟合公式
// 不在本模块范围内。pp 完全不做，本模块不为 `PerformanceCalculator` 留任何接口。
//
// 官方源码里 `ScoreProcessor` 与 `HealthProcessor` 是两个独立组件，都各自 `ApplyResult`/
// `RevertResult` 同一个 `JudgementResult` 对象。**调用顺序固定**：官方 `Player.cs` 里
// `HealthProcessor.ApplyResult(r); ScoreProcessor.ApplyResult(r);`——HealthProcessor 必须先跑，
// 因为 ScoreProcessor.applyResultInternal 要读 `result.failedAtJudgement`，这个字段由
// HealthProcessor 写入。接线到实际 ruleset（16/26 号票）时必须保持这个顺序，否则"失败后是否继续
// 计分"这条分支会读到过期值。
//
// Q12 判定回退（spec 2.6）：`applyResult`/`revertResult` 互为精确逆操作——对同一个 result 先
// apply 再 revert，状态与 revert 前一致。revert 用 comboAfterJudgement-comboAtJudgement 的**差值**
// 回退 combo/highestCombo，不直接置绝对值（官方注释：避免同一帧内多个判定被以任意顺序回退时
// 互相踩踏，典型场景是 mania 同帧多列判定）。
//
// 已知的一处有意偏离（官方本身在这条路径上就不对称，见 advisor 复核）：`failedAtJudgement &&
// !applyNewJudgementsWhenFailed` 提前 return 的分支里，官方 `ApplyResultInternal` 不会给
// `ComboAfterJudgement`/`HighestComboAfterJudgement` 赋值（保持默认 0），而 `RevertResultInternal`
// 无条件先做 `Combo -= (After - At)` 才检查同一条件——这在真实上游打不到（一旦失败就不再收到新判定），
// 但会让"随机序列 apply/revert 对称"这条自建回归测试失真。本移植在提前 return 前显式把
// `comboAfterJudgement = comboAtJudgement`（highestCombo 同理），使差值恒为 0，从而让对称性
// 在这条官方本身未定义良好的路径上也成立。

import {
  HitResult,
  affectsAccuracy,
  isBonus,
  isScorable,
  increasesCombo,
  breaksCombo,
} from './hitResult.ts';
import type { JudgementResult, JudgementResultInit, JudgementDescriptor } from './judgementResult.ts';
import { createJudgementResult } from './judgementResult.ts';
import { createHitEvent, type HitEvent } from './hitEvent.ts';
import { ScoreRank } from './rank.ts';
import { roundHalfToEven, clamp, log4 } from './mathUtils.ts';
import type { RulesetId } from '../beatmap/types.ts';

/** GetComboScoreChange 默认实现里的连击指数（官方 `ScoreProcessor.COMBO_EXPONENT`）。 */
const COMBO_EXPONENT = 0.5;
export const MAX_SCORE = 1_000_000;

/**
 * 各档评级的截断准确率（官方 `ScoreProcessor.AccuracyCutoffFromRank`）：准确率不低于截断才够该档评级。
 * `x` 为 1（满准确率）；`d` 为 0，D 是下限。结算页的准确率圈与 `rankFromScore` 都从这里取同一份数。
 */
export interface AccuracyCutoffs {
  readonly x: number;
  readonly s: number;
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

/** 基类（官方 `ScoreProcessor.cs:34-39`）：osu / taiko / mania 沿用。 */
export const BASE_ACCURACY_CUTOFFS: AccuracyCutoffs = { x: 1, s: 0.95, a: 0.9, b: 0.8, c: 0.7, d: 0 };

/** catch 覆写（官方 `CatchScoreProcessor.cs:14-19`）：截断比基类高。 */
export const CATCH_ACCURACY_CUTOFFS: AccuracyCutoffs = { x: 1, s: 0.98, a: 0.94, b: 0.9, c: 0.85, d: 0 };

/**
 * 按模式取该局的截断，与 `src/modes/*Ruleset.ts` 构造的计分处理器一致：catch 用 catch 的，其余用基类的。
 * 结算页只拿得到模式（没有处理器实例），所以这里给的就是处理器 `accuracyCutoffs()` 返回的同一份常数。
 */
export function accuracyCutoffsForMode(mode: RulesetId | undefined): AccuracyCutoffs {
  return mode === 'catch' ? CATCH_ACCURACY_CUTOFFS : BASE_ACCURACY_CUTOFFS;
}

export class ScoreProcessor {
  totalScoreWithoutMods = 0;
  totalScore = 0;
  accuracy = 1;
  minimumAccuracy = 0;
  maximumAccuracy = 1;
  combo = 0;
  highestCombo = 0;
  maximumTotalScore = 0;
  maximumCombo = 0;

  /** 是否记录 hitEvents——关闭时 revertResult 必须抛错（spec 2.6，不允许静默吞掉）。 */
  trackHitEvents = true;
  /** 镜像官方同名字段：失败后是否仍接收新判定（默认 false，即失败后不再变化）。 */
  applyNewJudgementsWhenFailed = false;

  scoreResultCounts: Map<HitResult, number> = new Map();
  maximumResultCounts: Map<HitResult, number> = new Map();
  hitEvents: HitEvent[] = [];

  private currentMaximumBaseScore = 0;
  private currentBaseScore = 0;
  private maximumBaseScore = 0;
  private maximumAccuracyJudgementCount = 0;
  private currentAccuracyJudgementCount = 0;
  private maximumComboPortion = 0;
  private currentComboPortion = 0;
  private currentBonusPortion = 0;
  private scoreMultiplier = 1;
  protected lastHitObject: unknown = null;

  /** mod 分数倍率——本模块只提供"接不接得进总分"这根线，具体倍率数值由 modMultiplier.ts 算出。 */
  setScoreMultiplier(multiplier: number): void {
    this.scoreMultiplier = multiplier;
  }

  /**
   * 等价官方 `ApplyBeatmap`：`Reset(false) → SimulateAutoplay → Reset(true)`。
   * `descriptors` 必须已经按判定顺序排好（嵌套物件在前、父物件在后）——这不是本模块的职责。
   */
  applyBeatmap(descriptors: readonly JudgementDescriptor[]): void {
    this.reset(false);
    for (const d of descriptors) {
      const result = createJudgementResult({ ...d, type: d.maxResult } as JudgementResultInit);
      this.applyResultInternal(result, true);
    }
    this.reset(true);
  }

  applyResult(result: JudgementResult): void {
    this.applyResultInternal(result, false);
  }

  revertResult(result: JudgementResult): void {
    if (!this.trackHitEvents) {
      throw new Error('revertResult is not supported when trackHitEvents=false (the caller tried to seek on an instance that cannot revert)');
    }

    // 差值回退：不依赖回退顺序，直接置绝对值会依赖（同一帧内多个判定场景）。
    this.combo -= result.comboAfterJudgement - result.comboAtJudgement;
    this.highestCombo -= result.highestComboAfterJudgement - result.highestComboAtJudgement;

    if (result.failedAtJudgement && !this.applyNewJudgementsWhenFailed) return;

    this.scoreResultCounts.set(result.type, (this.scoreResultCounts.get(result.type) ?? 0) - 1);

    if (affectsAccuracy(result.maxResult)) {
      this.currentMaximumBaseScore -= this.getBaseScoreForResult(result.maxResult);
      this.currentAccuracyJudgementCount--;
    }
    if (affectsAccuracy(result.type)) {
      this.currentBaseScore -= this.getBaseScoreForResult(result.type);
    }
    if (isBonus(result.type)) {
      this.currentBonusPortion -= this.getBonusScoreChange(result);
    } else if (isScorable(result.type)) {
      this.currentComboPortion -= this.getComboScoreChange(result);
    }

    if (this.hitEvents.length === 0) {
      throw new Error('revertResult called but hitEvents is already empty - apply/revert calls are unpaired');
    }
    this.lastHitObject = this.hitEvents[this.hitEvents.length - 1]!.lastHitObject;
    this.hitEvents.pop();

    this.updateScore();
  }

  private applyResultInternal(result: JudgementResult, isSimulating: boolean): void {
    result.comboAtJudgement = this.combo;
    result.highestComboAtJudgement = this.highestCombo;

    if (result.failedAtJudgement && !this.applyNewJudgementsWhenFailed) {
      // 见文件头注释：官方这里不给 after 值赋值，我们显式补齐为 at 值，让差值回退在这条
      // 官方本身未良好定义的路径上也保持 apply/revert 对称。
      result.comboAfterJudgement = result.comboAtJudgement;
      result.highestComboAfterJudgement = result.highestComboAtJudgement;
      return;
    }

    this.scoreResultCounts.set(result.type, (this.scoreResultCounts.get(result.type) ?? 0) + 1);

    if (increasesCombo(result.type)) this.combo++;
    else if (breaksCombo(result.type)) this.combo = 0;

    this.highestCombo = Math.max(this.highestCombo, this.combo);

    result.comboAfterJudgement = this.combo;
    result.highestComboAfterJudgement = this.highestCombo;

    if (affectsAccuracy(result.maxResult)) {
      this.currentMaximumBaseScore += this.getBaseScoreForResult(result.maxResult);
      this.currentAccuracyJudgementCount++;
    }
    if (affectsAccuracy(result.type)) {
      this.currentBaseScore += this.getBaseScoreForResult(result.type);
    }
    if (isBonus(result.type)) {
      this.currentBonusPortion += this.getBonusScoreChange(result);
    } else if (isScorable(result.type)) {
      this.currentComboPortion += this.getComboScoreChange(result);
    }

    if (!isSimulating) {
      if (this.trackHitEvents) {
        this.hitEvents.push(this.createHitEvent(result));
        this.lastHitObject = result.hitObject;
      }
      this.updateScore();
    }
  }

  protected createHitEvent(result: JudgementResult): HitEvent {
    return createHitEvent({
      timeOffsetMs: result.timeOffsetMs,
      gameplayRate: result.gameplayRate,
      result: result.type,
      hitObject: result.hitObject,
      lastHitObject: this.lastHitObject,
      position: result.position,
      hasHitWindows: result.hasHitWindows,
      endTimeMs: result.endTimeMs,
      autoAssisted: result.autoAssisted,
    });
  }

  /** 官方 `GetBaseScoreForResult` 默认表。 */
  getBaseScoreForResult(result: HitResult): number {
    switch (result) {
      case HitResult.SmallTickHit:
        return 10;
      case HitResult.LargeTickHit:
        return 30;
      case HitResult.SliderTailHit:
        return 150;
      case HitResult.Meh:
        return 50;
      case HitResult.Ok:
        return 100;
      case HitResult.Good:
        return 200;
      case HitResult.Great:
      case HitResult.Perfect: // Perfect 本身不直接多给分/准确率。
        return 300;
      case HitResult.SmallBonus:
        return 10;
      case HitResult.LargeBonus:
        return 50;
      default:
        return 0;
    }
  }

  protected getComboScoreChange(result: JudgementResult): number {
    return this.getBaseScoreForResult(result.maxResult) * Math.pow(result.comboAfterJudgement, COMBO_EXPONENT);
  }

  protected getBonusScoreChange(result: JudgementResult): number {
    return this.getBaseScoreForResult(result.type);
  }

  protected computeTotalScore(comboProgress: number, accuracyProgress: number, bonusPortion: number): number {
    return (
      500_000 * this.accuracy * comboProgress + 500_000 * Math.pow(this.accuracy, 5) * accuracyProgress + bonusPortion
    );
  }

  /** 官方 `AccuracyCutoffFromRank`：基类一份，catch 覆写。`rankFromScore` 与结算页都从这里取截断。 */
  accuracyCutoffs(): AccuracyCutoffs {
    return BASE_ACCURACY_CUTOFFS;
  }

  /** 官方基类 `RankFromScore`（X/S/A/B/C/D 边界，按 `accuracyCutoffs()` 取截断；osu/taiko/mania 在它之上再做 miss 降级）。 */
  rankFromScore(accuracy: number, _counts: ReadonlyMap<HitResult, number>): ScoreRank {
    const cutoffs = this.accuracyCutoffs();
    if (accuracy === cutoffs.x) return ScoreRank.X;
    if (accuracy >= cutoffs.s) return ScoreRank.S;
    if (accuracy >= cutoffs.a) return ScoreRank.A;
    if (accuracy >= cutoffs.b) return ScoreRank.B;
    if (accuracy >= cutoffs.c) return ScoreRank.C;
    return ScoreRank.D;
  }

  /** 给定当前 accuracy/统计算出评级（不含 F 闩锁与银色 mod 升级，那两层留给调用方）。 */
  getRank(): ScoreRank {
    return this.rankFromScore(this.accuracy, this.scoreResultCounts);
  }

  private updateScore(): void {
    this.accuracy = this.currentMaximumBaseScore > 0 ? this.currentBaseScore / this.currentMaximumBaseScore : 1;
    this.minimumAccuracy = this.maximumBaseScore > 0 ? this.currentBaseScore / this.maximumBaseScore : 0;
    this.maximumAccuracy =
      this.maximumBaseScore > 0
        ? (this.currentBaseScore + (this.maximumBaseScore - this.currentMaximumBaseScore)) / this.maximumBaseScore
        : 1;

    const comboProgress = this.maximumComboPortion > 0 ? this.currentComboPortion / this.maximumComboPortion : 1;
    const accuracyProgress =
      this.maximumAccuracyJudgementCount > 0
        ? this.currentAccuracyJudgementCount / this.maximumAccuracyJudgementCount
        : 1;

    this.totalScoreWithoutMods = roundHalfToEven(
      this.computeTotalScore(comboProgress, accuracyProgress, this.currentBonusPortion),
    );
    this.totalScore = roundHalfToEven(this.totalScoreWithoutMods * this.scoreMultiplier);
  }

  /** 等价官方 `Reset(bool storeResults)`：`false` 用于模拟前清零，`true` 用于模拟后存最大值。 */
  protected reset(storeResults: boolean): void {
    // 先跑一次以确保 current* 累积值反映在 accuracy/totalScore 上，再决定是否把它们存成最大值。
    this.updateScore();

    this.hitEvents = [];
    this.lastHitObject = null;

    if (storeResults) {
      this.maximumBaseScore = this.currentBaseScore;
      this.maximumComboPortion = this.currentComboPortion;
      this.maximumAccuracyJudgementCount = this.currentAccuracyJudgementCount;
      this.maximumResultCounts = new Map(this.scoreResultCounts);
      this.maximumTotalScore = this.totalScore;
      this.maximumCombo = this.highestCombo;
    }

    this.scoreResultCounts = new Map();

    this.currentBaseScore = 0;
    this.currentMaximumBaseScore = 0;
    this.currentAccuracyJudgementCount = 0;
    this.currentComboPortion = 0;
    this.currentBonusPortion = 0;

    this.totalScore = 0;
    this.totalScoreWithoutMods = 0;
    this.accuracy = 1;
    this.combo = 0;
    this.highestCombo = 0;
  }
}

// ---------------------------------------------------------------------------
// osu!：只覆写 rank（Miss 把 S/X 打回 A），计分公式沿用基类各半 5 次方。
// ---------------------------------------------------------------------------
export class OsuScoreProcessor extends ScoreProcessor {
  override rankFromScore(accuracy: number, counts: ReadonlyMap<HitResult, number>): ScoreRank {
    const rank = super.rankFromScore(accuracy, counts);
    if ((rank === ScoreRank.S || rank === ScoreRank.X) && (counts.get(HitResult.Miss) ?? 0) > 0) {
      return ScoreRank.A;
    }
    return rank;
  }
}

// ---------------------------------------------------------------------------
// taiko：25/75 权重、3.6 次方、log4 连击封顶 400、Ok 基础分覆写为 150、强击附加判定倍率。
// ---------------------------------------------------------------------------
export class TaikoScoreProcessor extends ScoreProcessor {
  protected override computeTotalScore(comboProgress: number, accuracyProgress: number, bonusPortion: number): number {
    return 250_000 * comboProgress + 750_000 * Math.pow(this.accuracy, 3.6) * accuracyProgress + bonusPortion;
  }

  protected override getBonusScoreChange(result: JudgementResult): number {
    return super.getBonusScoreChange(result) * this.strongScaleValue(result);
  }

  protected override getComboScoreChange(result: JudgementResult): number {
    return (
      this.getBaseScoreForResult(result.type) *
      clamp(log4(result.comboAfterJudgement), 0.5, log4(400)) *
      this.strongScaleValue(result)
    );
  }

  override getBaseScoreForResult(result: HitResult): number {
    if (result === HitResult.Ok) return 150;
    return super.getBaseScoreForResult(result);
  }

  override rankFromScore(accuracy: number, counts: ReadonlyMap<HitResult, number>): ScoreRank {
    const rank = super.rankFromScore(accuracy, counts);
    if ((rank === ScoreRank.S || rank === ScoreRank.X) && (counts.get(HitResult.Miss) ?? 0) > 0) {
      return ScoreRank.A;
    }
    return rank;
  }

  /** 强击（finisher）附加判定倍率：鼓点连打 tick 的强击附加记 3x，其余（普通音符）记 7x。 */
  private strongScaleValue(result: JudgementResult): number {
    if (result.taikoObjectKind !== 'strong') return 1;
    return result.taikoStrongParentIsDrumRollTick ? 3 : 7;
  }
}

// ---------------------------------------------------------------------------
// catch：动态权重（果实/水滴按微粒比例拆分）、独立 rank cutoff、log4 连击封顶 200。
// ---------------------------------------------------------------------------
export class CatchScoreProcessor extends ScoreProcessor {
  private static readonly comboCap = 200;

  private fruitTinyScale = 0;

  protected override reset(storeResults: boolean): void {
    super.reset(storeResults);
    // 刻意不数 LargeTickHit（大水滴）——官方注释："large ticks are purposefully not counted
    // to match stable"。
    const maxSmallTick = this.maximumResultCounts.get(HitResult.SmallTickHit) ?? 0;
    const maxGreat = this.maximumResultCounts.get(HitResult.Great) ?? 0;
    const divisor = maxSmallTick + maxGreat;
    this.fruitTinyScale = divisor === 0 ? 0 : maxSmallTick / divisor;
  }

  protected override computeTotalScore(comboProgress: number, _accuracyProgress: number, bonusPortion: number): number {
    const maxTinyDropletsPortion = 400_000;

    const comboPortion = 1_000_000 - maxTinyDropletsPortion + maxTinyDropletsPortion * (1 - this.fruitTinyScale);
    const dropletsPortion = maxTinyDropletsPortion * this.fruitTinyScale;

    const maxSmallTick = this.maximumResultCounts.get(HitResult.SmallTickHit) ?? 0;
    const curSmallTick = this.scoreResultCounts.get(HitResult.SmallTickHit) ?? 0;
    const dropletsHit = maxSmallTick === 0 ? 0 : curSmallTick / maxSmallTick;

    return comboPortion * comboProgress + dropletsPortion * dropletsHit + bonusPortion;
  }

  override getBaseScoreForResult(result: HitResult): number {
    switch (result) {
      // "dirty hack to emulate accuracy on stable weighting every object equally in accuracy portion"
      case HitResult.Great:
      case HitResult.LargeTickHit:
      case HitResult.SmallTickHit:
        return 300;
      case HitResult.LargeBonus:
        return 200;
      default:
        return super.getBaseScoreForResult(result);
    }
  }

  protected override getComboScoreChange(result: JudgementResult): number {
    let baseIncrease = 0;
    switch (result.type) {
      case HitResult.Great:
        baseIncrease = 300;
        break;
      case HitResult.LargeTickHit:
        baseIncrease = 100;
        break;
      default:
        baseIncrease = 0;
    }
    return baseIncrease * clamp(log4(result.comboAfterJudgement), 0.5, log4(CatchScoreProcessor.comboCap));
  }

  /** 官方 `CatchScoreProcessor.AccuracyCutoffFromRank`（`:108-135`）：只换截断，`rankFromScore` 沿用基类。 */
  override accuracyCutoffs(): AccuracyCutoffs {
    return CATCH_ACCURACY_CUTOFFS;
  }

  protected override createHitEvent(result: JudgementResult): HitEvent {
    // catch 没有时间判定窗概念（纯位置判定），无论调用方是否显式标了 hasHitWindows，
    // 这里恒强制为 false，好让 UnstableRate/平均误差统计天然把 catch 的事件滤空。
    return createHitEvent({
      timeOffsetMs: result.timeOffsetMs,
      gameplayRate: result.gameplayRate,
      result: result.type,
      hitObject: result.hitObject,
      lastHitObject: this.lastHitObject,
      position: result.position,
      hasHitWindows: false,
      endTimeMs: result.endTimeMs,
      autoAssisted: result.autoAssisted,
    });
  }
}

// ---------------------------------------------------------------------------
// mania：15/85 权重、指数随准确率浮动（2+2*acc）、Perfect 在准确率表记 305 但连击表仍按 300、
// SS 要求全场 Perfect/Great。
// ---------------------------------------------------------------------------
export class ManiaScoreProcessor extends ScoreProcessor {
  protected override computeTotalScore(comboProgress: number, accuracyProgress: number, bonusPortion: number): number {
    return (
      150_000 * comboProgress +
      850_000 * Math.pow(this.accuracy, 2 + 2 * this.accuracy) * accuracyProgress +
      bonusPortion
    );
  }

  protected override getComboScoreChange(result: JudgementResult): number {
    return this.getBaseComboScoreForResult(result.type) * clamp(log4(result.comboAfterJudgement), 0.5, log4(400));
  }

  override getBaseScoreForResult(result: HitResult): number {
    if (result === HitResult.Perfect) return 305;
    return super.getBaseScoreForResult(result);
  }

  /** Perfect 单独在连击分表里仍按 300（与准确率表的 305 刻意不同）。 */
  private getBaseComboScoreForResult(result: HitResult): number {
    if (result === HitResult.Perfect) return 300;
    return this.getBaseScoreForResult(result);
  }

  override rankFromScore(accuracy: number, counts: ReadonlyMap<HitResult, number>): ScoreRank {
    const rank = super.rankFromScore(accuracy, counts);
    if (rank !== ScoreRank.S) return rank;

    const anyImperfect =
      (counts.get(HitResult.Good) ?? 0) > 0 ||
      (counts.get(HitResult.Ok) ?? 0) > 0 ||
      (counts.get(HitResult.Meh) ?? 0) > 0 ||
      (counts.get(HitResult.Miss) ?? 0) > 0;

    return anyImperfect ? rank : ScoreRank.X;
  }
}
