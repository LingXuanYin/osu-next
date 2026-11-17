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
import { createJudgementResult, judgementProcessedTimeMs } from './judgementResult.ts';
import { difficultyRange } from '../difficulty/difficultyRanges.ts';
import { clamp } from './mathUtils.ts';

/** 判定失败检查允许 mod 层否决（NoFail）或追加（Accuracy Challenge）——镜像官方
 *  `IApplicableFailOverride.PerformFail()`（否决用）与 `HealthProcessor.FailConditions`（追加用）。
 *  本区域只暴露这两个钩子，钩子里挂什么由 MODS 区域决定。 */
export type FailCondition = (processor: HealthProcessor, result: JudgementResult) => boolean;

/** 失败否决钩子（回放的门，27-2）：让 `hasFailed` 从 false 变成 true 的那次判定，以它被处理时的谱面时刻
 *  （处理时刻 `judgementProcessedTimeMs`：被动结果为 End+被动阈值，主动结果为钳位后的输入时刻；`judgedAtMsOf` 是未钳位的 `RawTime`，不用于此）调用；返回 false 即否决。
 *  官方对应 `Player.onFail()` 的 `CheckModsAllowFailure()`（`Player.cs:963-968`），但官方读的是主时钟，
 *  这里读判定自己的时刻，理由见 `src/replay/failGate.ts` 头注释。 */
export type FailVeto = (processedAtMs: number) => boolean;

const FAIL_HEALTH_EPSILON = 1e-7;

/**
 * 176：时刻相同的被动判定在官方是同一次更新里先后 `ApplyResult` 的，先后取决于 drawable 树的更新顺序（pinned-b11b274d）：
 * - `deferredUpdates`：被同批里另一个判定卡住、官方要晚几次更新才判的（滑条头被动 miss 的那次更新里，tick / 折返 / 尾还在等头，
 *   `SliderInputManager.cs:171-172`；头容器在它们之后更新，`DrawableSlider.cs:100-121`），小的先。
 * - `ownerStartMs`：所属物件的开始时刻，晚的先（`HitObjectContainer.cs:179-187` 把开始时刻晚的排在前面，
 *   osu-framework `CompositeDrawable.cs:924-936` 按子项顺序更新）。
 * - `ownerOrder`：开始时刻相同时，后加入容器的先（`CompareReverseChildID`）；按谱面顺序近似，大的先。
 * - `rank`：同一物件内的子项顺序，小的先（滑条：tick 容器、折返容器、尾容器、头容器，最后才是滑条自己）。
 */
export interface PassiveTreeOrder {
  readonly deferredUpdates: number;
  readonly ownerStartMs: number;
  readonly ownerOrder: number;
  readonly rank: number;
}

function compareTreeOrder(a: PassiveTreeOrder, b: PassiveTreeOrder): number {
  return a.deferredUpdates - b.deferredUpdates || b.ownerStartMs - a.ownerStartMs || b.ownerOrder - a.ownerOrder || a.rank - b.rank;
}

/**
 * 一帧 `advance()` 内的被动判定批（27-2 第一阶段 c，前跳与逐帧等价）。
 *
 * 被动判定在帧内收集、帧末统一应用：按规范时刻（`judgementProcessedTimeMs`）稳定排序，逐个先把掉血推进到它的规范时刻，
 * 再应用它，最后推进到帧末。与官方 `FrameStabilityContainer` 把一次前跳拆成至多 1000/60 ms 的追赶步、掉血
 * （`DrainingHealthProcessor.Update`，pinned-b11b274d 的 `DrainingHealthProcessor.cs:85-98`）与判定交替生效等价
 * （`FrameStabilityContainer.cs:34,107-122,256-277`）。不这样做的话，一次 advance 的整段掉血先于它里面的全部判定生效，
 * 前跳与逐帧的 HP 与失败时刻就会不同（根因 B）。
 *
 * 176：排序键是判定实际发生的时刻。taiko、mania 传规范时刻；osu! 对被同批判定卡住的、或进圈发生在两次求值之间的滑条嵌套物件
 * 传更晚的时刻（`OsuRuleset.nestedPassiveSlot`），并带官方树序打破并列。官方一次更新远短于本仓一帧（默认更新频率是刷新率的 4 倍，
 * osu-framework `GameHost.cs:1338-1352`），本仓一帧里的若干被动判定在官方分属先后几次更新，所以先按时刻、同一时刻再按树序。
 */
export class PassiveJudgementBatch {
  private readonly pending: Array<{ readonly atMs: number; readonly apply: () => void; readonly order: PassiveTreeOrder | undefined }> = [];

  /** `order` 缺省时同一时刻的判定按加入顺序应用（taiko、mania）；osu! 传官方 drawable 树序（176，见 `PassiveTreeOrder`）。 */
  add(atMs: number, apply: () => void, order?: PassiveTreeOrder): void {
    this.pending.push({ atMs, apply, order });
  }

  /** 从 `fromMs` 掉血到 `toMs`，中途按各判定的时刻应用待定判定。`fromMs` 是上一次掉血的终点（首帧取 drainStartTime，根因 A）。`drain` 为 null 的模式（taiko、mania 当前不掉血）只做排序应用。 */
  flush(drain: ((fromMs: number, toMs: number) => void) | null, fromMs: number, toMs: number): void {
    // Array.prototype.sort 稳定：时刻相同、又没有树序的，保持加入顺序。
    const ordered = [...this.pending].sort((a, b) => a.atMs - b.atMs || (a.order && b.order ? compareTreeOrder(a.order, b.order) : 0));
    this.pending.length = 0;
    let cursor = fromMs;
    for (const item of ordered) {
      // 不往回掉血：规范时刻早于游标的判定（只在边界情况下出现）按游标时刻应用；不晚于帧末。
      const at = Math.min(Math.max(item.atMs, cursor), toMs);
      if (at > cursor) {
        drain?.(cursor, at);
        cursor = at;
      }
      item.apply();
    }
    drain?.(cursor, toMs);
  }
}

export class HealthProcessor {
  health = 1;
  hasFailed = false;
  /** 让 `hasFailed` 变成 true 的那次判定被处理时的谱面时刻（ms）；未失败时为 `null`。倒放时由
   *  `revertResultInternal` 随 `hasFailed` 一起撤销（回退到失败之前时清空），再前进时由同一次判定重新写入。 */
  failTimeMs: number | null = null;

  protected judgedHits = 0;
  protected maxHits = 0;
  protected isSimulating = false;

  private failVetoes: FailVeto[] = [];
  private failConditions: FailCondition[] = [];

  /** 注册一个失败否决钩子：任一否决返回 false 就不触发失败（等价 NoFail 的 `PerformFail() => false`）。 */
  addFailVeto(veto: FailVeto): void {
    this.failVetoes.push(veto);
  }

  /** 注册一个追加失败条件：任一返回 true 就视为满足失败条件（等价 Accuracy Challenge）。 */
  addFailCondition(condition: FailCondition): void {
    this.failConditions.push(condition);
  }

  /** 触发失败。`processedAtMs` 是让失败成立的那次判定被处理时的谱面时刻，原样交给每个否决钩子，并在放行时记入 `failTimeMs`。 */
  triggerFailure(processedAtMs: number): void {
    if (this.hasFailed) return;
    const permitted = this.failVetoes.every((veto) => veto(processedAtMs));
    if (permitted) {
      this.hasFailed = true;
      this.failTimeMs = processedAtMs;
    }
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

    // 处理时刻 = 规范时刻，只在 `judgementProcessedTimeMs` 里算一次（被动结果取 End+阈值，主动结果取钳位后的输入时刻）。
    // 它不同于 `judgedAtMsOf`（`src/modes/judgementStack.ts`，未钳位的 `RawTime`）；失败门与 `failTimeMs` 都用它。
    if (this.meetsAnyFailCondition(result)) this.triggerFailure(judgementProcessedTimeMs(result));
  }

  protected revertResultInternal(result: JudgementResult): void {
    this.hasFailed = result.failedAtJudgement;
    // 回退到失败之前：`failedAtJudgement` 为 false 说明这次判定之前还没有失败，失败时刻随之撤销。
    // 官方 `HealthProcessor.RevertResultInternal` 同样只靠 `HasFailed = result.FailedAtJudgement` 一句恢复（`HealthProcessor.cs:62`）。
    if (!this.hasFailed) this.failTimeMs = null;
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
    this.failTimeMs = null;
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

/** `updateDrain()`/`noDrainPeriodTracker` 构造用的最小物件形状——只需要起止时间，`LegacyDrainObject`
 *  是它的超集（多了 `maxResult`/`nestedMaxResults`），两个调用方（osu!/catch）各自的 `topLevelObjects`
 *  数组结构兼容赋值给这个参数。 */
export interface DrainPeriodObject {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
}

/**
 * 官方 `DrainingHealthProcessor.ApplyBeatmap` 里 `noDrainPeriodTracker` 的构造——逐字对照：
 *   `new Period(`
 *   `    beatmap.HitObjects.Select(h => h.GetEndTime()).Where(t => t <= breakPeriod.StartTime)`
 *   `                       .DefaultIfEmpty(double.MinValue).Last(),`
 *   `    beatmap.HitObjects.Select(h => h.StartTime).Where(t => t >= breakPeriod.EndTime)`
 *   `                       .DefaultIfEmpty(double.MaxValue).First())`
 * 即：区间下界 = break 开始前最后一个（**顶层**）物件的结束时间，上界 = break 结束后第一个物件
 * 的开始时间——比字面 break 区间宽（`CatchRuleset.ts` 旧实现那处"已知的近似简化"，见该文件类头
 * 注释,26b 号票在这里收口）。用 max/min 代替官方的 `Select().Where().Last()/.First()`：只要
 * `objects` 各自满足过滤条件的子集非空，两种写法结果相同,不依赖调用方保证数组按时间升序。
 */
function computeNoDrainPeriod(breakPeriod: DrainBreak, objects: readonly DrainPeriodObject[]): DrainBreak {
  let startTime = Number.NEGATIVE_INFINITY;
  let endTime = Number.POSITIVE_INFINITY;
  for (const o of objects) {
    if (o.endTimeMs <= breakPeriod.startTime && o.endTimeMs > startTime) startTime = o.endTimeMs;
    if (o.startTimeMs >= breakPeriod.endTime && o.startTimeMs < endTime) endTime = o.startTimeMs;
  }
  return { startTime, endTime };
}

export class DrainingHealthProcessor extends HealthProcessor {
  drainRate = 0;

  protected readonly drainStartTime: number;
  protected readonly drainLenience: number;
  /** 谱面的 HP 设置原始值（0-10），不是拟合出的 `drainRate`——两者刻意同名地容易混淆，注意区分。 */
  protected hpSetting = 5;
  protected breaks: readonly DrainBreak[] = [];
  /** 官方 `gameplayEndTime`——最后一个**顶层**物件的结束时间，`updateDrain()` 的两端钳位上界。 */
  private gameplayEndTime = 0;
  /** 官方 `noDrainPeriodTracker`——按 `computeNoDrainPeriod` 从 `breaks`+`topLevelObjects` 展宽过,
   *  只供 `updateDrain()`（真实被动掉血）读；`computeDrainRate()` 的拟合搜索继续用字面 `breaks`
   *  （官方 `ComputeDrainRate` 逐字如此，见该方法头注释——两处刻意不同,不是遗漏）。 */
  private noDrainPeriods: readonly DrainBreak[] = [];

  private healthIncreases: Array<{ time: number; amount: number }> = [];
  private targetMinimumHealth = 0;

  /** 26b-fix 号：每一次真实（非 `applyBeatmap` 模拟）`updateDrain()` 调用的步进历史——记录"这一步
   *  生效前"的健康值快照，供 `popDrainLogAbove()` 精确回退（见 `judgementStack.ts`
   *  `mergeRevertSteps` 头注释）。修 opus 核实 S2/S2c/live 三条：旧 `seekTo()` 只在回退区间两端
   *  做一次 `updateDrain(reference, target)`，`isWithinNoDrainPeriod` 只看终点，一次跨 noDrain
   *  边界的大跳变不等于逐步积分的逆运算；`reference` 本身若取"最早被弹出判定条目的
   *  `judgedAtMs`"在现场输入路径下还会与掉血进度标记本身不一致（S3）。按步骤记录、逐步弹出
   *  对任意步进粒度都精确成立,不依赖回退发生在哪个 noDrain 区间边界上，也不依赖参考点选取。 */
  private drainLog: Array<{ readonly atMs: number; readonly healthBefore: number }> = [];

  /** 26d 号票：公开 `drainStartTime`——`seekTo()` 在 `drainLog` 为空（从未真实 `updateDrain()`
   *  过，例如一个全新实例第一次就前跳）时用它当分步起点的兜底，替换掉之前错误的 `?? targetMs`
   *  兜底（那个兜底会把整段 `[drainStartTime, targetMs]` 都吞成零长度步,产生 26c 号票 opus 核实
   *  "emptylog" 一条描述的掉血缺失）。`updateDrain()` 内部本来就把两端钳到
   *  `[drainStartTime, gameplayEndTime]`，从早于 `drainStartTime` 的任意点开始分步与从
   *  `drainStartTime` 本身开始分步结果恒等，调用方不需要另外判断"这一步会不会钳位"。 */
  get drainStartTimeMs(): number {
    return this.drainStartTime;
  }

  constructor(drainStartTime: number, drainLenience = 0) {
    super();
    this.drainStartTime = drainStartTime;
    this.drainLenience = clamp(drainLenience, 0, 1);
  }

  applyBeatmap(
    descriptors: readonly JudgementDescriptor[],
    opts: { breaks?: readonly DrainBreak[]; hpSetting?: number; topLevelObjects?: readonly DrainPeriodObject[] } = {},
  ): void {
    this.breaks = opts.breaks ?? [];
    this.hpSetting = opts.hpSetting ?? 5;

    // `topLevelObjects` 未提供时退回用 `descriptors`（把每条判定描述符都当顶层物件，`startTimeMs`
    // 缺失时用 `endTimeMs` 顶替）——这是"没有真实顶层物件列表可用"时的近似,调用方（`OsuRuleset`/
    // `CatchRuleset`）应该总是传真实值,这条只兜底裸测试夹具/尚未接线的调用点。
    const topLevelObjects: readonly DrainPeriodObject[] =
      opts.topLevelObjects ?? descriptors.map((d) => ({ startTimeMs: d.endTimeMs ?? 0, endTimeMs: d.endTimeMs ?? 0 }));
    // 26b-fix 号（票面第 7 条）：官方 `DrainingHealthProcessor.ApplyBeatmap`——
    // `gameplayEndTime = beatmap.HitObjects[^1].GetEndTime();`（`git show
    // pinned-b11b274d:osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs`）,即"时间顺序最后一个
    // 顶层物件"的结束时间，**不是**"所有顶层物件里最晚的结束时间"——正常谱面两者恒等,但一个开始
    // 得早、结束得晚的物件（如长滑条/转盘）如果后面紧跟着更早结束的物件，官方仍然只认"数组最后一个"
    // 的结束时间。`topLevelObjects` 在本仓库不保证按时间排序（`OsuRuleset.loadBeatmap` 先塞圆圈、
    // 再塞滑条、再塞转盘，不是按时间交错的顺序）,用"起始时间最大的那个物件"代替官方"数组最后一个"
    // ——对时间正常排序的官方 `HitObjects` 数组，"数组最后一个"恒等于"起始时间最大的那个",两种取法
    // 结果相同,但不要求调用方保证数组本身有序。 */
    this.gameplayEndTime =
      topLevelObjects.length === 0
        ? 0
        : topLevelObjects.reduce((latest, o) => (o.startTimeMs >= latest.startTimeMs ? o : latest)).endTimeMs;
    this.noDrainPeriods = this.breaks.map((b) => computeNoDrainPeriod(b, topLevelObjects));

    let target = difficultyRange(this.hpSetting, 0.99, 0.9, 0.4);
    // 按 drainLenience 补回一部分待掉血量：0 用默认掉血速率，1 完全不掉血。
    target += this.drainLenience * (1 - target);
    this.targetMinimumHealth = clamp(target, 0, 1);

    super.applyBeatmap(descriptors);
  }

  /**
   * 26b 号票：官方 `DrainingHealthProcessor.Update()` 的可回退移植——供 osu!/catch 在 `advance()`
   * 里按帧调用（`OsuRuleset` 此前完全没有这一步,`CatchRuleset` 此前是不可回退的直接改 `health`
   * 字段,两者都在这一票收口，见类头引用）：
   *   `if (noDrainPeriodTracker.IsInAny(Time.Current)) return;`
   *   `lastGameplayTime = Clamp(Time.Current - Time.Elapsed, DrainStartTime, gameplayEndTime);`
   *   `currentGameplayTime = Clamp(Time.Current, DrainStartTime, gameplayEndTime);`
   *   `if (DrainLenience < 1) Health.Value -= DrainRate * (currentGameplayTime - lastGameplayTime);`
   *
   * `previousTimeMs`/`currentTimeMs` 对应 `Time.Current-Time.Elapsed`/`Time.Current`——**刻意不夹到
   * `previousTimeMs <= currentTimeMs`**：调用方倒放/seek 回退时会传入 `previousTimeMs > currentTimeMs`，
   * 此时 `currentGameplayTime - lastGameplayTime` 是负数,掉血公式自然反向（回血）——这正是票面
   * "倒放时掉血自然反向"的地基,不需要调用方自己判断"这是不是在倒放"。 */
  /**
   * `record`（默认 true）为 false 时只推进掉血量、不写日志：一帧内按判定时刻分段推进时用（根因 B），
   * 整帧的日志由 `recordDrainFrame()` 记一条（帧末时刻，帧开始前的健康值）。否则同一帧内的分段日志会在
   * `mergeRevertSteps` 里排到判定之前，倒放顺序错位（见 judgementStack.ts 的归并注释）。
   */
  updateDrain(previousTimeMs: number, currentTimeMs: number, record = true): void {
    const healthBefore = this.health;
    if (!this.isWithinNoDrainPeriod(currentTimeMs) && this.drainLenience < 1) {
      const clampToGameplay = (t: number): number => clamp(t, this.drainStartTime, this.gameplayEndTime);
      const lastGameplayTime = clampToGameplay(previousTimeMs);
      const currentGameplayTime = clampToGameplay(currentTimeMs);
      this.health = clamp(this.health - this.drainRate * (currentGameplayTime - lastGameplayTime), 0, 1);
    }
    // 26b-fix 号：无论这一步是否真的改了血量（noDrain 区间内的调用也记）都要记账——`popDrainLogAbove`
    // 靠 `atMs` 与 `JudgementStack` 的 `judgedAtMs` 合并排序（`mergeRevertSteps`），漏记一步会让
    // 归并顺序出现空洞，回退时会误把更早一步的快照当成"这一步之前"的值。
    if (record) this.drainLog.push({ atMs: currentTimeMs, healthBefore });
  }

  /** 记一条整帧的掉血日志：atMs 为帧末时刻，healthBefore 为帧开始、掉血与判定生效之前的健康值（见 updateDrain 的 record 参数）。 */
  recordDrainFrame(atMs: number, healthBefore: number): void {
    this.drainLog.push({ atMs, healthBefore });
  }

  private isWithinNoDrainPeriod(t: number): boolean {
    for (const p of this.noDrainPeriods) {
      if (t >= p.startTime && t <= p.endTime) return true;
    }
    return false;
  }

  /** 26b-fix 号：弹出 `atMs > targetMs` 的步进记录，按时间倒序返回（与 `JudgementStack.popAbove`
   *  同款 LIFO 语义）——供调用方与判定栈的弹出结果一起喂给 `mergeRevertSteps`。 */
  popDrainLogAbove(targetMs: number): Array<{ readonly atMs: number; readonly healthBefore: number }> {
    const popped: Array<{ atMs: number; healthBefore: number }> = [];
    while (this.drainLog.length > 0 && this.drainLog[this.drainLog.length - 1]!.atMs > targetMs) {
      popped.push(this.drainLog.pop()!);
    }
    return popped;
  }

  /** 26b-fix 号：`mergeRevertSteps` 归并回放专用的绝对恢复——只改 `health`,不碰 `hasFailed`
   *  （被动掉血从不触发失败检查,见 `updateDrain` 与类头引用）。 */
  restoreHealthAbsolute(health: number): void {
    this.health = health;
  }

  // 26d 号票：`stepDrainTo()`（26c 号票新增的"seekTo 前跳分步掉血"）已删除——它把掉血单独分步、
  // 判定仍然在分步结束后一次性补上（调用方 `stepDrainTo()` 之后再单独调一次 `advance(target)`），
  // 这本身仍然是"整段掉血先做完、再整段判定"，只是把"整段"从"一次 updateDrain"缩小成"一串
  // updateDrain"——`isWithinNoDrainPeriod`/两端钳位的判定序列确实更细了，但判定（miss/hit）与
  // 掉血交替生效的顺序仍然与逐帧播放不同：opus 核实 26c 号票时用 `drainbound.mts` 证伪
  // （osu 播到 F0∈{-500,1000,1600,2300,5300} 再 seekTo(5990/6010)：分步掉血版本给
  // `hasFailed=true`，60fps 逐帧参照给 `false`——本该在中途一次 miss 触发失败判定之前发生的
  // 部分掉血，被"先分步扣完血、再统一判定"的顺序整体挪到了判定之后）。原来写在这里的"任何固定
  // 步长只能保证数量级正确、这是已知限制"的说明也一并作废——那不是步长选择的极限，是"掉血与判定
  // 分离成两个阶段"这个结构本身的缺陷，见 `OsuRuleset.seekTo`/`CatchRuleset.seekTo` 头注释：
  // 26d 号票起改成直接分步调用 `advance()`（沿用官方 `FrameStabilityContainer.
  // applyFrameStability` 逐步 `sixty_frame_time` 推进整棵子树的做法），`advance()` 本身在同一次
  // 调用里先 `updateDrain()` 再判定到期物件,天然保证两者按同一份步进序列交替生效,不需要在
  // `HealthProcessor` 这一层单独暴露"只分步掉血"的手段。

  /** 26b-fix 号：当前掉血日志里最新一条记录的时刻——`seekTo()` 弹栈+归并回放之后，日志里剩下的
   *  最新记录就是"回退落点 targetMs 之前，最近一次真实 updateDrain 调用"的时刻，供调用方算出
   *  从那里到 `targetMs` 之间还差的最后一小步（通常是 0,因为 `advance()` 每帧都会调
   *  `updateDrain`，`targetMs` 本身往往就是某一帧的 `trackTimeMs`）。日志为空时返回 `null`
   *  （从未真实 `updateDrain` 过）。 */
  getLastDrainLogAtMs(): number | null {
    return this.drainLog.length > 0 ? this.drainLog[this.drainLog.length - 1]!.atMs : null;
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
    this.drainLog = [];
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

    const increase = this.comboGroupIncreaseFor(combo, result.type, result.osuIsUnhitSliderTail === true, this.rawHealthIncreaseFor(result));
    // 滑条容器自己的判定紧接在尾之后（见 `JudgementResult.osuSliderContainer`）：IgnoreHit / IgnoreMiss 本档血量为 0
    // （`defaultHealthIncreaseFor`），不降档，只剩 NewCombo 重置与 LastInCombo 奖励。两笔增量都不为负，合成一笔与
    // 官方逐笔加再各自截到 [0,1] 结果相同。
    const container = result.osuSliderContainer;
    if (!container) return increase;
    return increase + this.comboGroupIncreaseFor(container, container.isHit ? HitResult.IgnoreHit : HitResult.IgnoreMiss, false, 0);
  }

  /** 官方 `OsuHealthProcessor.GetHealthIncreaseFor`（`OsuHealthProcessor.cs:28-66`）在 `IsSimulating` 与非连击物件分支之后的部分。 */
  private comboGroupIncreaseFor(combo: { readonly newCombo: boolean; readonly lastInCombo: boolean }, type: HitResult, unhitSliderTail: boolean, raw: number): number {
    if (combo.newCombo) this.currentComboResult = ComboResultRank.Perfect;

    switch (type) {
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
    if (unhitSliderTail) {
      this.currentComboResult = Math.min(this.currentComboResult, ComboResultRank.Good) as ComboResultRank;
    }

    if (combo.lastInCombo && isHit(type)) {
      switch (this.currentComboResult) {
        case ComboResultRank.Perfect:
          return raw + 0.07;
        case ComboResultRank.Good:
          return raw + 0.05;
        default:
          return raw + 0.03;
      }
    }

    return raw;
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
