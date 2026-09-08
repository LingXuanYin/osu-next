// HealthProcessor：四模式的血量/失败模型，逐字移植自
// osu.Game/Rulesets/Scoring/{HealthProcessor,DrainingHealthProcessor,AccumulatingHealthProcessor,
// LegacyDrainingHealthProcessor}.cs 与四模式各自的 `{Osu,Taiko,Catch,Mania}HealthProcessor`
// （pinned-b11b274d）。四套模型**刻意不共享参数化实现**（spec 2.4）：
//   - osu!（DrainingHealthProcessor）：按毫秒被动掉血，掉血速率由二分搜索拟合。
//   - taiko（AccumulatingHealthProcessor）：血量从 0 起累积、无被动掉血，只在最后一个物件判定完
//     （judgedHits === maxHits）时检查一次是否达到 requiredHealth=0.5。
//   - catch / mania（LegacyDrainingHealthProcessor）：更老的三阈值单向收缩搜索。
// 失败闩锁在四模式间共用同一份 `HealthProcessor.applyResultInternal`/`revertResultInternal`：
// 一旦 `hasFailed=true` 就永久锁定，只有 `revertResult` 读回快照（Q12 seek 回退）能把它变回 false。

import { HitResult, isBonus, isHit, defaultHealthIncreaseFor } from './hitResult.ts';
import type { JudgementResult, JudgementResultInit, JudgementDescriptor } from './judgementResult.ts';
import { createJudgementResult } from './judgementResult.ts';
import { difficultyRange } from './difficultyInterpolation.ts';
import { clamp } from './mathUtils.ts';

/** 判定失败检查允许 mod 层否决（NoFail）或追加（Accuracy Challenge）——镜像官方
 *  `IApplicableFailOverride.PerformFail()`（否决用）与 `HealthProcessor.FailConditions`（追加用）。
 *  本区域只暴露这两个钩子，钩子里挂什么由 MODS 区域决定。 */
export type FailCondition = (processor: HealthProcessor, result: JudgementResult) => boolean;

const FAIL_HEALTH_EPSILON = 1e-7;

export class HealthProcessor {
  health = 1;
  hasFailed = false;

  protected judgedHits = 0;
  protected maxHits = 0;
  protected isSimulating = false;

  private failVetoes: Array<() => boolean> = [];
  private failConditions: FailCondition[] = [];

  /** 注册一个失败否决钩子：任一否决返回 false 就不触发失败（等价 NoFail 的 `PerformFail() => false`）。 */
  addFailVeto(veto: () => boolean): void {
    this.failVetoes.push(veto);
  }

  /** 注册一个追加失败条件：任一返回 true 就视为满足失败条件（等价 Accuracy Challenge）。 */
  addFailCondition(condition: FailCondition): void {
    this.failConditions.push(condition);
  }

  /** 立即触发失败（供 `addFailCondition` 里主动调用的 mod 使用，如 Accuracy Challenge 自己的 TriggerFailure）。 */
  triggerFailure(): void {
    if (this.hasFailed) return;
    const permitted = this.failVetoes.every((veto) => veto());
    if (permitted) this.hasFailed = true;
  }

  /** 等价官方 `ApplyBeatmap`：先模拟一次满分 pass（供 taiko 的 maxHits 与各模式的掉血拟合消费），
   *  再把状态复位到游戏开始前。`descriptors` 必须已经按判定顺序排好。 */
  applyBeatmap(descriptors: readonly JudgementDescriptor[]): void {
    this.reset(false);
    this.isSimulating = true;
    for (const d of descriptors) {
      const result = createJudgementResult({ ...d, type: d.maxResult } as JudgementResultInit);
      this.applyResult(result);
    }
    this.isSimulating = false;
    this.reset(true);
  }

  applyResult(result: JudgementResult): void {
    this.judgedHits++;
    this.applyResultInternal(result);
  }

  revertResult(result: JudgementResult): void {
    this.judgedHits--;
    this.revertResultInternal(result);
  }

  protected applyResultInternal(result: JudgementResult): void {
    result.healthAtJudgement = this.health;
    result.failedAtJudgement = this.hasFailed;

    if (this.hasFailed) return;

    this.health = clamp(this.health + this.getHealthIncreaseFor(result), 0, 1);

    if (this.meetsAnyFailCondition(result)) this.triggerFailure();
  }

  protected revertResultInternal(result: JudgementResult): void {
    this.hasFailed = result.failedAtJudgement;
    if (this.hasFailed) return;
    this.health = result.healthAtJudgement;
  }

  /** 各模式必须覆写；基类默认落回官方 `Judgement.HealthIncreaseFor` 通用表（供裸 `Judgement`
   *  夹具——如官方 `TestSceneDrainingHealthProcessor` 的 `JudgeableHitObject`——复用）。 */
  protected getHealthIncreaseFor(result: JudgementResult): number {
    return defaultHealthIncreaseFor(result.type);
  }

  protected checkDefaultFailCondition(_result: JudgementResult): boolean {
    return this.health <= FAIL_HEALTH_EPSILON;
  }

  private meetsAnyFailCondition(result: JudgementResult): boolean {
    if (this.checkDefaultFailCondition(result)) return true;
    return this.failConditions.some((c) => c(this, result));
  }

  protected reset(storeResults: boolean): void {
    if (storeResults) this.maxHits = this.judgedHits;
    this.judgedHits = 0;
    this.health = 1;
    this.hasFailed = false;
  }
}

// ---------------------------------------------------------------------------
// osu!：DrainingHealthProcessor —— 按毫秒被动掉血，掉血速率由二分搜索拟合。
// ---------------------------------------------------------------------------

const MINIMUM_HEALTH_ERROR = 0.01;

export interface DrainBreak {
  readonly startTime: number;
  readonly endTime: number;
}

export class DrainingHealthProcessor extends HealthProcessor {
  drainRate = 0;

  protected readonly drainStartTime: number;
  protected readonly drainLenience: number;
  /** 谱面的 HP 设置原始值（0-10），不是拟合出的 `drainRate`——两者刻意同名地容易混淆，注意区分。 */
  protected hpSetting = 5;
  protected breaks: readonly DrainBreak[] = [];

  private healthIncreases: Array<{ time: number; amount: number }> = [];
  private targetMinimumHealth = 0;

  constructor(drainStartTime: number, drainLenience = 0) {
    super();
    this.drainStartTime = drainStartTime;
    this.drainLenience = clamp(drainLenience, 0, 1);
  }

  applyBeatmap(
    descriptors: readonly JudgementDescriptor[],
    opts: { breaks?: readonly DrainBreak[]; hpSetting?: number } = {},
  ): void {
    this.breaks = opts.breaks ?? [];
    this.hpSetting = opts.hpSetting ?? 5;

    let target = difficultyRange(this.hpSetting, 0.99, 0.9, 0.4);
    // 按 drainLenience 补回一部分待掉血量：0 用默认掉血速率，1 完全不掉血。
    target += this.drainLenience * (1 - target);
    this.targetMinimumHealth = clamp(target, 0, 1);

    super.applyBeatmap(descriptors);
  }

  protected override applyResultInternal(result: JudgementResult): void {
    super.applyResultInternal(result);

    if (this.isSimulating && !isBonus(result.type)) {
      this.healthIncreases.push({
        time: result.endTimeMs + result.timeOffsetMs,
        amount: this.getHealthIncreaseFor(result),
      });
    }
  }

  protected override checkDefaultFailCondition(result: JudgementResult): boolean {
    if (isBonus(result.maxResult) || result.type === HitResult.IgnoreHit) return false;
    return super.checkDefaultFailCondition(result);
  }

  protected override reset(storeResults: boolean): void {
    super.reset(storeResults);
    if (storeResults) this.drainRate = this.computeDrainRate();
    this.healthIncreases = [];
  }

  /**
   * 倍增步长二分搜索——逐字移植官方 `ComputeDrainRate`，**不得**换成"等价"的标准二分：
   * 停止条件是"第一次落进 ±0.01 窗口"，路径依赖，换算法会让收敛到的具体速率值对不上官方 golden。
   * 官方靠 C# `int adjustment` 溢出（第 32 次翻倍变负数）跳出 `while(adjustment>0)`；
   * JS 没有这个天然上限，这里显式加同等量级的安全帽。
   */
  protected computeDrainRate(): number {
    if (this.healthIncreases.length <= 1) return 0;

    let adjustment = 1;
    let result = 1;
    const MAX_ITERATIONS = 31;

    for (let iter = 0; iter < MAX_ITERATIONS && adjustment > 0; iter++) {
      let currentHealth = 1;
      let lowestHealth = 1;
      let currentBreak = 0;

      for (let i = 0; i < this.healthIncreases.length; i++) {
        const currentTime = this.healthIncreases[i]!.time;
        let lastTime = i > 0 ? this.healthIncreases[i - 1]!.time : this.drainStartTime;

        while (currentBreak < this.breaks.length && this.breaks[currentBreak]!.endTime <= currentTime) {
          lastTime = currentTime;
          currentBreak++;
        }

        currentHealth -= (currentTime - lastTime) * result;
        lowestHealth = Math.min(lowestHealth, currentHealth);
        currentHealth = Math.min(1, currentHealth + this.healthIncreases[i]!.amount);

        if (lowestHealth < 0) break;
      }

      if (Math.abs(lowestHealth - this.targetMinimumHealth) <= MINIMUM_HEALTH_ERROR) break;

      adjustment *= 2;
      result += (1 / adjustment) * Math.sign(lowestHealth - this.targetMinimumHealth);
    }

    return result;
  }
}

// ---------------------------------------------------------------------------
// osu! 现代 HealthProcessor：连击组末端奖励血量状态机 + 滑条端点/tick 分档。
// ---------------------------------------------------------------------------

/** 官方 `ComboResult` 枚举顺序：None < Good < Perfect，`Math.Min` 天然实现"降级不升级"。 */
const ComboResultRank = { None: 0, Good: 1, Perfect: 2 } as const;
type ComboResultRank = (typeof ComboResultRank)[keyof typeof ComboResultRank];

export class OsuHealthProcessor extends DrainingHealthProcessor {
  private currentComboResult: ComboResultRank = ComboResultRank.Perfect;

  protected override reset(storeResults: boolean): void {
    super.reset(storeResults);
    this.currentComboResult = ComboResultRank.Perfect;
  }

  protected override getHealthIncreaseFor(result: JudgementResult): number {
    if (this.isSimulating) return this.rawHealthIncreaseFor(result);

    const combo = result.osuComboGroup;
    if (!combo) return this.rawHealthIncreaseFor(result);

    if (combo.newCombo) this.currentComboResult = ComboResultRank.Perfect;

    switch (result.type) {
      case HitResult.LargeTickMiss:
      case HitResult.Ok:
        this.currentComboResult = Math.min(this.currentComboResult, ComboResultRank.Good) as ComboResultRank;
        break;
      case HitResult.Meh:
      case HitResult.Miss:
        this.currentComboResult = Math.min(this.currentComboResult, ComboResultRank.None) as ComboResultRank;
        break;
      default:
        break;
    }

    // 滑条尾有一份不能用上面通用规则准确描述的特殊判定：未接住也只降到 Good。
    if (result.osuIsUnhitSliderTail) {
      this.currentComboResult = Math.min(this.currentComboResult, ComboResultRank.Good) as ComboResultRank;
    }

    if (combo.lastInCombo && isHit(result.type)) {
      switch (this.currentComboResult) {
        case ComboResultRank.Perfect:
          return this.rawHealthIncreaseFor(result) + 0.07;
        case ComboResultRank.Good:
          return this.rawHealthIncreaseFor(result) + 0.05;
        default:
          return this.rawHealthIncreaseFor(result) + 0.03;
      }
    }

    return this.rawHealthIncreaseFor(result);
  }

  private rawHealthIncreaseFor(result: JudgementResult): number {
    switch (result.type) {
      case HitResult.SmallTickMiss:
      case HitResult.LargeTickMiss:
        return difficultyRange(this.hpSetting, -0.02, -0.075, -0.14);
      case HitResult.Miss:
        return difficultyRange(this.hpSetting, -0.03, -0.125, -0.2);
      case HitResult.SmallTickHit:
        // 经典滑条机制开启时这个结果来自滑条尾。
        return 0.02;
      case HitResult.SliderTailHit:
      case HitResult.LargeTickHit:
        // sliderPart==='tick' 对应 SliderTick（0.015）；未指定或 'end' 对应
        // SliderHeadCircle/SliderTailCircle/SliderRepeat 等滑条端点（0.02）。
        return result.osuSliderPart === 'tick' ? 0.015 : 0.02;
      case HitResult.Meh:
        return 0.002;
      case HitResult.Ok:
        return 0.011;
      case HitResult.Great:
        return 0.03;
      case HitResult.SmallBonus:
        return 0.0085;
      case HitResult.LargeBonus:
        return 0.01;
      default:
        return defaultHealthIncreaseFor(result.type);
    }
  }
}

// ---------------------------------------------------------------------------
// taiko：AccumulatingHealthProcessor —— 血量从 0 起累积，只在最后一个物件判定完时检查一次。
// ---------------------------------------------------------------------------

export class AccumulatingHealthProcessor extends HealthProcessor {
  protected readonly requiredHealth: number;

  constructor(requiredHealth: number) {
    super();
    this.requiredHealth = requiredHealth;
  }

  protected override checkDefaultFailCondition(_result: JudgementResult): boolean {
    return this.judgedHits === this.maxHits && this.health < this.requiredHealth;
  }

  protected override reset(storeResults: boolean): void {
    super.reset(storeResults);
    this.health = 0;
  }
}

/** taiko 判定按物件种类选用哪张原始（未乘 hpMultiplier）血量表。 */
export type TaikoObjectKind = 'normal' | 'strong' | 'drumRollTick' | 'swell' | 'ignore';

function taikoRawHealthIncreaseFor(kind: TaikoObjectKind, result: HitResult): number {
  switch (kind) {
    case 'strong':
    case 'drumRollTick':
      // TaikoStrongJudgement/TaikoDrumRollTickJudgement 都恒返回 0——
      // "MainObject already changes the HP"（官方注释）。
      return 0;
    case 'swell':
      // TaikoSwellJudgement：只在 IgnoreMiss（MinResult）时罚 -0.65，其余（含 MaxResult=LargeBonus）恒 0。
      return result === HitResult.IgnoreMiss ? -0.65 : 0;
    case 'ignore':
      // 通用 IgnoreJudgement，未覆写 HealthIncreaseFor，落回官方基类默认表
      // （IgnoreHit/IgnoreMiss 在默认表里都不特判，恒为 0）。
      return defaultHealthIncreaseFor(result);
    case 'normal':
    default:
      // TaikoJudgement 专属表：只有 Miss/Ok/Great 三档非零。
      switch (result) {
        case HitResult.Miss:
          return -1.0;
        case HitResult.Ok:
          return 1.1;
        case HitResult.Great:
          return 3.0;
        default:
          return 0;
      }
  }
}

export class TaikoHealthProcessor extends AccumulatingHealthProcessor {
  private static readonly OBJECT_COUNT_FACTOR = 3;

  private hpMultiplier = 0;
  private hpMissMultiplier = 0;
  private sumOfMaxHealthIncreases = 0;

  constructor() {
    super(0.5);
  }

  /** 等价官方 `TaikoHealthProcessor.ApplyBeatmap`：先跑基类模拟（此时 hpMultiplier 可能还是
   *  上一局的旧值或初始 0，但这不影响结果——模拟结束后 `Reset(true)` 会把 Health 重置回 0，
   *  hpMultiplier/hpMissMultiplier 只在模拟**之后**、供真实后续判定使用时才需要是新值），
   *  再按谱面 HP 设置与"普通音符"数量算出两个倍率。`hitCount` 自动从描述符里数
   *  `taikoObjectKind==='normal'`（即真正的 `Hit` 音符）的个数，不含强击/鼓点连打/华丽卷。 */
  applyBeatmapWithDifficulty(descriptors: readonly JudgementDescriptor[], hpSetting = 5): void {
    this.applyBeatmap(descriptors);

    const hitCount = descriptors.filter((d) => (d.taikoObjectKind ?? 'normal') === 'normal').length;
    this.hpMultiplier =
      1 / (TaikoHealthProcessor.OBJECT_COUNT_FACTOR * Math.max(1, hitCount) * difficultyRange(hpSetting, 0.5, 0.75, 0.98));
    this.hpMissMultiplier = difficultyRange(hpSetting, 0.0018, 0.0075, 0.012);
  }

  protected override applyResultInternal(result: JudgementResult): void {
    super.applyResultInternal(result);
    this.sumOfMaxHealthIncreases += taikoRawHealthIncreaseFor(result.taikoObjectKind ?? 'normal', result.maxResult);
  }

  protected override revertResultInternal(result: JudgementResult): void {
    super.revertResultInternal(result);
    this.sumOfMaxHealthIncreases -= taikoRawHealthIncreaseFor(result.taikoObjectKind ?? 'normal', result.maxResult);
  }

  protected override reset(storeResults: boolean): void {
    super.reset(storeResults);
    // "无法通关"的保护伞：整谱没有任何能加血的物件时强行把血量拉满，避免构造出打不过的谱面。
    if (storeResults && this.sumOfMaxHealthIncreases === 0) this.health = 1;
    this.sumOfMaxHealthIncreases = 0;
  }

  protected override getHealthIncreaseFor(result: JudgementResult): number {
    const kind = result.taikoObjectKind ?? 'normal';
    const raw = taikoRawHealthIncreaseFor(kind, result.type);
    return raw * (isHit(result.type) ? this.hpMultiplier : this.hpMissMultiplier);
  }
}

// ---------------------------------------------------------------------------
// catch / mania：LegacyDrainingHealthProcessor —— 三阈值单向收缩搜索。
// ---------------------------------------------------------------------------

export interface LegacyDrainObject {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly maxResult: HitResult;
  /** 嵌套物件（如长条 tick）各自的满分判定，搜索时逐个计入回血——catch 恒为空数组。 */
  readonly nestedMaxResults?: readonly HitResult[];
}

export abstract class LegacyDrainingHealthProcessor extends DrainingHealthProcessor {
  hpMultiplierNormal = 1;

  private lowestHpEver = 0;
  private lowestHpEnd = 0;
  private hpRecoveryAvailable = 0;
  private topLevelObjects: readonly LegacyDrainObject[] = [];

  /**
   * 与官方一致：只有**一个** `ApplyBeatmap` 入口，同时驱动"判定模拟"（供 judgedHits/失败阈值
   * 测试使用）与"三阈值拟合搜索"（`ComputeDrainRate` 直接读 `Beatmap.HitObjects`，不经过
   * `SimulateAutoplay`/`ApplyResult` 那条判定管线）。`topLevelObjects` 默认从 `descriptors`
   * 自动派生（把每个描述符当成瞬时点物件：`startTime=endTime`、无嵌套）——这对本票范围内
   * 零/单物件的失败阈值真值表已经够用。若要在真实长条/水花序列上验证拟合出的掉血速率
   * （本身也没有官方 golden 可对，见 spec §4 与 §5.6），调用方可以传 `opts.topLevelObjects`
   * 精确控制每个物件的起止时间与嵌套判定。
   */
  override applyBeatmap(
    descriptors: readonly JudgementDescriptor[],
    opts: {
      breaks?: readonly DrainBreak[];
      hpSetting?: number;
      topLevelObjects?: readonly LegacyDrainObject[];
    } = {},
  ): void {
    const hpSetting = opts.hpSetting ?? 5;
    this.lowestHpEver = difficultyRange(hpSetting, 0.975, 0.8, 0.3);
    this.lowestHpEnd = difficultyRange(hpSetting, 0.99, 0.9, 0.4);
    this.hpRecoveryAvailable = difficultyRange(hpSetting, 0.04, 0.02, 0);

    this.topLevelObjects =
      opts.topLevelObjects ??
      descriptors.map((d) => ({
        startTimeMs: d.endTimeMs ?? 0,
        endTimeMs: d.endTimeMs ?? 0,
        maxResult: d.maxResult,
      }));

    this.hpMultiplierNormal = 1;
    super.applyBeatmap(descriptors, opts);
  }

  /** 各子类的原始（未乘 `hpMultiplierNormal`——是否要乘由子类自己决定）血量表，
   *  搜索与真实判定共用同一份，保证两条路径不会各写一套走样。 */
  protected abstract legacyHealthIncreaseForResult(result: HitResult): number;

  protected override computeDrainRate(): number {
    let testDrop = 0.00025;
    const MAX_ITERATIONS = 100_000; // 官方是 while(true)，理论上必然收敛；这里只是防御性上限。

    for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
      let currentHp = 1;
      let currentHpUncapped = 1;
      let lowestHp = currentHp;
      let lastTime = this.drainStartTime;
      let currentBreak = 0;
      let fail = false;
      let topLevelObjectCount = 0;

      for (const h of this.topLevelObjects) {
        topLevelObjectCount++;

        while (currentBreak < this.breaks.length && this.breaks[currentBreak]!.endTime <= h.startTimeMs) {
          lastTime = h.startTimeMs;
          currentBreak++;
        }

        currentHp = Math.max(0, currentHp - testDrop * (h.startTimeMs - lastTime));
        currentHpUncapped = Math.max(0, currentHpUncapped - testDrop * (h.startTimeMs - lastTime));
        lastTime = h.endTimeMs;

        if (currentHp < lowestHp) lowestHp = currentHp;

        if (currentHp <= this.lowestHpEver) {
          fail = true;
          testDrop *= 0.96;
          break;
        }

        const hpReduction = testDrop * (h.endTimeMs - h.startTimeMs);
        const hpOverkill = Math.max(0, hpReduction - currentHp);
        currentHp = Math.max(0, currentHp - hpReduction);
        currentHpUncapped = Math.max(0, currentHpUncapped - hpReduction);

        for (const nestedResult of h.nestedMaxResults ?? []) {
          const amount = this.legacyHealthIncreaseForResult(nestedResult);
          currentHpUncapped += amount;
          currentHp = Math.max(0, Math.min(1, currentHp + amount));
        }

        // 注：因为上面的回血在 HP 到顶时被封顶，密集 tick 的长条/转盘在较低掉血档位就会显得
        // "overkill"，但直接用未封顶版本同样不对——官方注释承认这是已知的近似，原样保留。
        if (hpOverkill > 0 && currentHp - hpOverkill <= this.lowestHpEver) {
          fail = true;
          testDrop *= 0.96;
          break;
        }

        const maxAmount = this.legacyHealthIncreaseForResult(h.maxResult);
        currentHpUncapped += maxAmount;
        currentHp = Math.max(0, Math.min(1, currentHp + maxAmount));
      }

      if (topLevelObjectCount === 0) return testDrop;

      if (!fail && currentHp < this.lowestHpEnd) {
        fail = true;
        testDrop *= 0.94;
        this.hpMultiplierNormal *= 1.01;
      }

      const recovery = (currentHpUncapped - 1) / Math.max(1, topLevelObjectCount);
      if (!fail && recovery < this.hpRecoveryAvailable) {
        fail = true;
        testDrop *= 0.96;
        this.hpMultiplierNormal *= 1.01;
      }

      if (!fail && !Number.isFinite(this.hpMultiplierNormal)) {
        this.hpMultiplierNormal = 1;
        return 0;
      }

      if (!fail) return testDrop;
    }

    return testDrop;
  }
}

export class CatchHealthProcessor extends LegacyDrainingHealthProcessor {
  protected override checkDefaultFailCondition(result: JudgementResult): boolean {
    // 对齐 stable：tiny droplet 永远不能触发失败；BananaShower 在 stable 上不是具体物件，同样不能致败。
    if (result.type === HitResult.SmallTickMiss) return false;
    if (result.catchIsBananaShower) return false;
    return super.checkDefaultFailCondition(result);
  }

  protected legacyHealthIncreaseForResult(result: HitResult): number {
    switch (result) {
      case HitResult.SmallTickMiss:
        return 0;
      case HitResult.LargeTickMiss:
      case HitResult.Miss:
        return difficultyRange(this.hpSetting, -0.03, -0.125, -0.2);
      case HitResult.SmallTickHit:
        return this.hpMultiplierNormal * 0.0015;
      case HitResult.LargeTickHit:
        return this.hpMultiplierNormal * 0.015;
      case HitResult.Great:
        return this.hpMultiplierNormal * 0.03;
      case HitResult.LargeBonus:
        return this.hpMultiplierNormal * 0.0025;
      default:
        return 0;
    }
  }

  protected override getHealthIncreaseFor(result: JudgementResult): number {
    return this.legacyHealthIncreaseForResult(result.type);
  }
}

export class ManiaHealthProcessor extends LegacyDrainingHealthProcessor {
  protected legacyHealthIncreaseForResult(result: HitResult): number {
    switch (result) {
      case HitResult.Miss:
        return -(this.hpSetting + 1) * 0.0075;
      case HitResult.Meh:
        return -(this.hpSetting + 1) * 0.0016;
      case HitResult.Ok:
        return 0;
      case HitResult.Good:
        return this.hpMultiplierNormal * (0.004 - this.hpSetting * 0.0004);
      case HitResult.Great:
        return this.hpMultiplierNormal * (0.005 - this.hpSetting * 0.0005);
      case HitResult.Perfect:
        return this.hpMultiplierNormal * (0.0055 - this.hpSetting * 0.0005);
      default:
        return 0;
    }
  }

  protected override getHealthIncreaseFor(result: JudgementResult): number {
    // 长条头/尾 Miss 罚血减半——官方按 `hitObject is HeadNote or TailNote` 特判，
    // 这里靠调用方标注的 `maniaIsHeadOrTail` 字段代替（本核心不认识具体物件类型）。
    if (result.type === HitResult.Miss && result.maniaIsHeadOrTail) {
      return -(this.hpSetting + 1) * 0.00375;
    }
    return this.legacyHealthIncreaseForResult(result.type);
  }

  /** mania 永远没有被动掉血：跑一次三阈值搜索只为了副作用（填充 `hpMultiplierNormal`），
   *  拟合出的 `testDrop` 本身被丢弃、恒返回 0。官方注释："closely mirrors (broken) behaviour
   *  of stable and as such is preserved unchanged"——这不是我们的简化，是官方自己的已知怪癖。 */
  protected override computeDrainRate(): number {
    super.computeDrainRate();
    return 0;
  }
}
