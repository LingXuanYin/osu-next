// 判定栈：seek 回退的通用地基（26 号票）。移植自官方 `osu.Game/Rulesets/UI/Playfield.cs` 的
// `judgedEntries`（`Stack<HitObjectLifetimeEntry>`）——判定按**真实发生顺序**入栈，倒放严格
// LIFO 弹出。逐字核对 `git show pinned-b11b274d:osu.Game/Rulesets/UI/Playfield.cs`（`Update()`）：
//   `while (judgedEntries.Count > 0)`
//   `{`
//   `    var result = judgedEntries.Peek().Result;`
//   `    if (Time.Current >= result.RawTime.Value) break;`
//   `    revertResult(judgedEntries.Pop());`
//   `}`
// （上一版注释在这里错引成 `TryPeek(...) && entry.Result.TimeAbsolute > Time.Current`——字段名
// 与控制流都不对，已改正。真正用来做弹出判定的是 `JudgementResult.RawTime`，不是 `TimeAbsolute`：
// 后者会被 `HitObject.MaximumJudgementOffset`（=该物件的 Miss 判定窗）钳位，`RawTime` 不钳位、
// 直接是 `DrawableHitObject.ApplyResult` 里赋值的 `Time.Current`——即"这次 `ApplyResult` 真正被
// 调用时的谱面时间"，`git show pinned-b11b274d:osu.Game/Rulesets/Objects/Drawables/
// DrawableHitObject.cs` 的 `ApplyResult<T>` 方法体内 `Result.RawTime = Time.Current;`。本文件的
// `judgedAtMsOf()` 取 `endTimeMs + timeOffsetMs` 正是要还原这同一个量——调用方必须保证传入
// `createJudgementResult` 的 `timeOffsetMs` 是"这次判定真正发生时刻 - 物件名义结束时间"，而不是
// 物件自己判定窗口内钳位过的值，两个 ruleset 接线点各自的头注释里有各自的核对。）
// 官方弹出条件只看 `Peek()`（栈顶）而不校验全栈按 `RawTime` 严格单调——本移植原样保留这一点
// （见 `popAbove` 注释），这不是抄近路，是与官方同款算法、同款边界情况。
//
// **为什么"只有紧邻栈顶弹出才安全"**：`HealthProcessor.revertResultInternal` 把 `health` 直接置回
// `result.healthAtJudgement`（绝对值快照，不是差值），`ScoreProcessor.revertResult` 无条件
// `hitEvents.pop()`——两者都假设"正在回退的就是最后一次真正 apply 过的判定"。从栈中间摘掉任意一条
// 会读到错误的健康快照、弹错 hitEvents 数组尾部,因此本文件不提供"按下标删除"的 API，只有严格
// LIFO 的 `popAbove`。
//
// 四个 `*Ruleset.ts` 各自持有一份实例：每次真实判定（非 `applyBeatmap` 模拟）调用
// `healthProcessor.applyResult`/`scoreProcessor.applyResult` 之后，紧接着 `push()` 一条对应条目；
// `seekTo()` 用 `popAbove(targetMs)` 取出需要撤销的条目，逐条 `revertResult` + `undo()`。
//
// **读取栈里的条目**（20h 段 2 起，mania 的判定字用）：`at(index)` 下标 0 是栈底，`length − 1` 是栈顶；
// 越界、负下标、非整数返回 `undefined`，不支持从栈顶数。返回的是栈里那条的**引用**，不复制、不分配，
// 每帧读取不产生垃圾。改栈只经 `push` / `popAbove` / `clear`；访问器不交出内部数组。
// `JudgementStackEntry` 自己的字段 `judgedAtMs`、`result`、`column` 类型上是 `readonly`，改它们是编译错误；
// 但 `result` 指向的 `JudgementResult` 对象及其字段、以及 `undo()`，类型上仍可改，这里不保护它们（`tsc` 实测）。
// 运行时不冻结条目：冻结要改 `push()` 的行为，本文件不做。

import type { JudgementResult } from '../scoring/judgementResult.ts'

export interface JudgementStackEntry {
  /** 判定实际发生（`applyResult` 被调用）的谱面绝对时间——官方 `JudgementResult.TimeAbsolute`
   *  的等价物，本仓库统一取 `result.endTimeMs + result.timeOffsetMs`，不是物件的名义到期时间。 */
  readonly judgedAtMs: number
  readonly result: JudgementResult
  /** mania 填：判定所在的轨道序号（0 起）。其余模式不填。 */
  readonly column?: number
  /** 把物件自身状态（`judged`/`result` 等字段、非 `HealthProcessor`/`ScoreProcessor` 持有的
   *  内部累积进度）改回这次判定发生前的样子。不负责调用 `revertResult`——那由调用方在
   *  `popAbove` 之外统一做，`undo()` 只管物件自己的字段。 */
  undo(): void
}

export class JudgementStack {
  /** 已入栈的条目，下标小的先入栈。只经 push / popAbove / clear 改；对外只经 at() 与 length 读。 */
  private items: JudgementStackEntry[] = []

  /**
   * 26b 号票：单调性不变量——`judgedAtMs` 必须不早于栈顶（=不早于上一次真正发生的判定）。
   * 这条检查本身就是审计手段：任何还在把 `judgedAtMs` 戳成物件名义时刻（而不是检测到它的那个
   * `advance(T)`/真实输入时刻）的调用点，一旦这次判定发生在"名义时刻早于但检测时刻晚于"上一次
   * 判定之后，就会在这里抛出——这正是 opus 核实方证伪的三类缺陷（osu 转盘 tick / taiko 大音符 /
   * taiko 连打 tick）的共同根因（票面"共同根因"一段）。四个 `*Ruleset.ts` 的全部判定路径已经
   * 逐条审计，`judgedAtMs` 统一改为调用方在判定真正发生的那一刻（`advance()` 的 `trackTimeMs`
   * 参数，或真实输入事件的 `timeMs`）算出，不再从 `result.endTimeMs+result.timeOffsetMs` 反推
   * （那两个字段各自还有独立用途——`endTimeMs` 供 `DrainingHealthProcessor` 拟合用，`timeOffsetMs`
   * 供准确率/UnstableRate 统计用，都不应该为了凑 `judgedAtMs` 而被改写）。
   *
   * 例外：`postProcessHeadJudgement` 的批量追认/miss 与"同一帧内多条判定共享同一个真实时刻"
   * 这类场景允许相等（不严格递增），只禁止倒退。
   */
  push(entry: JudgementStackEntry): void {
    this.checkMonotonic(entry.judgedAtMs)
    this.items.push(entry)
  }

  /**
   * 26b-fix 号：从 `push()` 抽出来的纯校验——不产生任何副作用，只抛错或返回。四个 `*Ruleset.ts`
   * 的每一条真实判定路径现在都在**改动任何物件/处理器状态之前**先调用这个方法（"验证在前、改
   * 状态在后"，票面第 1 条的原子性要求），这样校验失败时程序状态还没有被这次判定动过——不像
   * 旧版直接在 `applyAndTrack`/`judge` 内部（`healthProcessor.applyResult`/`scoreProcessor.
   * applyResult` 已经跑完之后）才调用 `push()`，那时再抛错，血量/分数/物件的 `judged` 字段已经
   * improve 到位、但判定栈里没有对应条目——`seekTo()` 后续任何一次弹栈都会读到与实际状态不一致
   * 的历史（26b-fix 号票报告"现场输入撞单调性检查"一条复现）。 */
  checkMonotonic(judgedAtMs: number): void {
    const top = this.items[this.items.length - 1]
    if (top && judgedAtMs < top.judgedAtMs) {
      throw new Error(
        `JudgementStack monotonicity violated: the new entry's judgedAtMs=${judgedAtMs} is earlier than the top's judgedAtMs=${top.judgedAtMs} - ` +
          `some judgement path stamped judgedAtMs with the object's nominal time instead of the time the judgement actually happened; see the header comment of this file and the 26b/26b-fix ticket reports.`,
      )
    }
  }

  get length(): number {
    return this.items.length
  }

  /**
   * 第 index 条的引用：下标 0 是栈底，`length − 1` 是栈顶。越界、负下标、非整数返回 `undefined`。
   * 不复制、不分配（见文件头注释「读取栈里的条目」）。
   */
  at(index: number): JudgementStackEntry | undefined {
    if (!Number.isInteger(index) || index < 0 || index >= this.items.length) return undefined
    return this.items[index]
  }

  clear(): void {
    this.items = []
  }

  /**
   * 弹出所有"判定发生时刻晚于 `targetMs`"的条目，按 LIFO（最后判定的先弹）顺序返回——调用方
   * 负责对每一条依次做 `scoreProcessor.revertResult(entry.result)` →
   * `healthProcessor.revertResult(entry.result)` → `entry.undo()`（顺序对照
   * `src/scoring/scoreProcessor.ts` 头注释：apply 时 Health 先跑，revert 时反过来 Score 先跑）。
   *
   * 只检查栈顶（`items[length-1]`），不额外校验全栈按 `judgedAtMs` 严格单调——见文件头注释,
   * 这是官方 `Playfield.Update()` 同款算法，包含同款的潜在边界情况（多个判定几乎同时发生、
   * 内部生成的子判定可能带有与外层判定不同的名义时间戳时，栈序仍然按"真实调用顺序"而非"名义
   * 时间顺序"生效）。
   */
  popAbove(targetMs: number): JudgementStackEntry[] {
    const popped: JudgementStackEntry[] = []
    while (this.items.length > 0 && this.items[this.items.length - 1]!.judgedAtMs > targetMs) {
      popped.push(this.items.pop()!)
    }
    return popped
  }
}

/** 26b-fix 号：`DrainingHealthProcessor.popDrainLogAbove()` 的返回元素形状——本文件不 import
 *  `healthProcessor.ts`（避免循环依赖/层次倒挂），只声明这个最小结构形状供 `mergeRevertSteps`
 *  按鸭子类型消费。 */
export interface DrainLogEntryLike {
  readonly atMs: number
}

export type RevertStep<TDrain extends DrainLogEntryLike> =
  | { readonly kind: 'judgement'; readonly entry: JudgementStackEntry }
  | { readonly kind: 'drain'; readonly entry: TDrain }

/**
 * 26b-fix 号：把 `JudgementStack.popAbove()`（判定回退）与 `DrainingHealthProcessor.
 * popDrainLogAbove()`（被动掉血步进回退）两路各自的 LIFO 弹出结果合并成一份全局按真实发生时刻
 * 倒序排列的回放序列——修 opus 核实 S2/S2c/live 三条："seekTo() 只做一次 updateDrain(ref,
 * target)、只看回退区间两端"这种做法在回退区间跨越 noDrain 边界、或参考点本身取错（曾经取
 * "最早被弹出判定条目的 judgedAtMs"）时都会算错被动掉血。真正精确的回退是"把被动掉血本身也
 * 按步骤记进历史、和判定一样逐步撤销"——本函数只做归并，不做撤销，调用方（`OsuRuleset`/
 * `CatchRuleset` 的 `seekTo()`）逐步处理返回的 `RevertStep[]`：
 *   - `kind:'judgement'`：`scoreProcessor.revertResult` → `healthProcessor.revertResult`
 *     （绝对恢复到 `healthAtJudgement`）→ 其余旁路撤销 → `entry.undo()`。
 *   - `kind:'drain'`：`healthProcessor.restoreHealthAbsolute(entry.healthBefore)`（绝对恢复到
 *     这一步被动掉血生效前的健康值,不触碰 `hasFailed`——官方被动掉血从不检查失败,只有判定事件
 *     的 `ApplyResultInternal` 会,`git show pinned-b11b274d:osu.Game/Rulesets/Scoring/
 *     HealthProcessor.cs` 的 `CheckDefaultFailCondition` 调用点只在那里出现）。
 *
 * 两路各自内部已经是时间倒序（`popAbove`/`popDrainLogAbove` 都从数组尾部 `pop()`），本函数只做
 * 一次稳定归并；时间戳相等时判定排在掉血步进之前——同一次 `advance()` 调用里各 ruleset 都是先
 * `updateDrain()` 后判定（`OsuRuleset.advance()`/`CatchRuleset.advance()` 逐字核对），倒放要按
 * 相反顺序撤销："先撤销这次判定，再撤销这次帧的掉血"，撤销完之后 `this.health` 才等于"这一帧
 * 开始之前"应有的值。 */
export function mergeRevertSteps<TDrain extends DrainLogEntryLike>(
  judgements: readonly JudgementStackEntry[],
  drainSteps: readonly TDrain[],
): Array<RevertStep<TDrain>> {
  const steps: Array<RevertStep<TDrain>> = []
  let i = 0
  let j = 0
  while (i < judgements.length || j < drainSteps.length) {
    const nextJudgement = judgements[i]
    const nextDrain = drainSteps[j]
    if (nextJudgement && (!nextDrain || nextJudgement.judgedAtMs >= nextDrain.atMs)) {
      steps.push({ kind: 'judgement', entry: nextJudgement })
      i++
    } else {
      steps.push({ kind: 'drain', entry: nextDrain! })
      j++
    }
  }
  return steps
}

/** `result.endTimeMs + result.timeOffsetMs`——官方 `JudgementResult.RawTime`（不是被
 *  `MaximumJudgementOffset` 钳位过的 `TimeAbsolute`）的等价物，即"`ApplyResult` 真正被调用那一刻
 *  的谱面时间"，四个 ruleset 统一用它当 `JudgementStackEntry.judgedAtMs`。见本文件头注释。 */
export function judgedAtMsOf(result: JudgementResult): number {
  return result.endTimeMs + result.timeOffsetMs
}
