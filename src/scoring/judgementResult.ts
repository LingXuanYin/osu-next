// JudgementResult：一次判定的可变记录，移植自 osu.Game/Rulesets/Judgements/JudgementResult.cs
// （pinned-b11b274d）。这是 Q12 判定回退能力（spec 2.6）的数据契约本身：`comboAtJudgement` /
// `comboAfterJudgement` / `highestComboAtJudgement` / `highestComboAfterJudgement` /
// `healthAtJudgement` / `failedAtJudgement` 六个快照字段由 `ScoreProcessor`/`HealthProcessor`
// 的 `applyResult` 写入，`revertResult` 只读回它们、不重新计算——这正是"回退到任意历史时刻"与
// "从头只放到那个时刻"产生完全相同结果的地基。
//
// 本模块刻意不认识任何具体 hit-object 形状（那是 08/16 号票的范围）：`hitObject`/`maxResult` 之外
// 的一切都通过 `JudgementResultInit` 的可选字段传入，供各模式的 ScoreProcessor/HealthProcessor
// 子类按需读取——`osu*` 前缀对应 osu! 滑条/连击组特殊语义，`taiko*` 对应 taiko 强击/物件种类，
// `mania*` 对应长条头尾半罚。字段名前缀即所有权声明，不属于自己模式前缀的字段永远不应该被读取。

import type { HitResult } from './hitResult.ts';

export interface JudgementResult {
  /** 本次判定实际拿到的结果。 */
  type: HitResult;
  /** 该物件能拿到的最高判定（等价官方 `Judgement.MaxResult`）。 */
  readonly maxResult: HitResult;

  /** 判定发生前的连击数。由 applyResult 写入，revertResult 用差值读回。 */
  comboAtJudgement: number;
  /** 判定发生后的连击数。 */
  comboAfterJudgement: number;
  /** 判定发生前的历史最高连击。 */
  highestComboAtJudgement: number;
  /** 判定发生后的历史最高连击。 */
  highestComboAfterJudgement: number;
  /** 判定发生前的血量快照（HealthProcessor 写入）。 */
  healthAtJudgement: number;
  /** 判定发生前是否已处于失败闩锁状态（HealthProcessor 写入）。 */
  failedAtJudgement: boolean;

  /**
   * 相对物件结束时间的偏移量（毫秒），**未钳位**：等价官方 `JudgementResult.RawTime − End`（JudgementResult.cs:36）。
   * 规范时刻见 `judgementProcessedTimeMs`；读规范时刻的只有失败门（`HealthProcessor`）与 Accuracy Challenge 的提交回调（27-2），
   * 其余读取点都读这个原始值（与官方 `TimeOffset` 不同的地方，见 27-2 报告的读取点清单）。
   */
  readonly timeOffsetMs: number;
  /**
   * 该判定能晚到的上限（毫秒），等价官方 `HitObject.MaximumJudgementOffset`（`HitObject.cs:203`：`HitWindows?.WindowFor(Miss) ?? 0`）。
   * 只对主动结果在 `judgementProcessedTimeMs` 里参与钳位；被动结果的边界是 `passiveThresholdMs`，不经过它；未提供即不钳位，与引入本字段之前相同。能晚到上限的创建点都要填官方值，依据写在创建点旁边。
   */
  readonly maxJudgementOffsetMs?: number;
  /**
   * 被动结果的边界（毫秒，相对 endTimeMs）：这次结果变得确定的时刻，即官方被动判定的边界，
   * 例如圆圈的 meh 窗（DrawableHitCircle.cs:131-137）、转盘本体的 0（DrawableSpinner.cs:247-256）。
   * 有值即被动：处理时刻取 endTimeMs + passiveThresholdMs，不经过 maxJudgementOffsetMs 钳位（见 judgementProcessedTimeMs）。
   * 主动结果不填。各创建点旁写明官方出处。
   */
  readonly passiveThresholdMs?: number;
  /**
   * 物件结束时间（毫秒），等价官方 `HitObject.GetEndTime()`。`DrainingHealthProcessor` 的掉血速率拟合模拟，
   * 以及失败门的处理时刻（`judgementProcessedTimeMs`，见该函数）都读它；其余用途不读。未提供时按 0 处理。
   */
  readonly endTimeMs: number;
  /** 判定发生瞬间的真实时钟速率。 */
  readonly gameplayRate: number;
  /** 命中坐标，仅 osu! 圆圈判定填入。 */
  readonly position: { readonly x: number; readonly y: number } | null;
  /** 被判定的物件，不透明引用，供 HitEvent.hitObject/lastHitObject 使用。 */
  readonly hitObject: unknown;
  /** 该物件是否存在时间判定窗（决定生成的 HitEvent 是否参与 UnstableRate/平均误差统计）。 */
  readonly hasHitWindows: boolean;
  /**
   * #87：这次判定是漫游的电台自动打出来的（自动施加的输入，或自动在手时到期的被动判定），不是玩家的手。
   * 在施加之前由 `LoadBeatmapOptions.tagJudgement` 写入，随后生成的 `HitEvent` 带上同一个标记；结算页的手打段统计据此筛（`roam/humanSegmentStats.ts`）。
   * 官方没有（官方的 Autoplay 只能整局开，`ModAutoplay`）；缺省 = 不是。
   */
  autoAssisted?: boolean;

  // --- osu! 专用（OsuHealthProcessor 消费，见 spec 2.4 的连击组奖励与滑条端点分档） ---
  /** LargeTickHit/SliderTailHit 判定时区分 tick(0.015) 与滑条端点(0.02) 的健康量表选择。 */
  readonly osuSliderPart?: 'tick' | 'end';
  /** 该物件所属的连击分组信息，驱动"连续同色连击结束"奖励血量状态机。 */
  readonly osuComboGroup?: { readonly newCombo: boolean; readonly lastInCombo: boolean };
  /** 命中的是否是"未接住的滑条尾"——HealthProcessor 把它特判为 Good 档而非 None。 */
  readonly osuIsUnhitSliderTail?: boolean;
  /** 只挂在滑条尾的判定上：滑条容器自己的判定（官方 `OsuIgnoreJudgement`，`DrawableSlider.cs:317-324`，任一嵌套物件命中即
   *  IgnoreHit，否则 IgnoreMiss）对血量的全部作用——连击组状态机里的 NewCombo 重置与 LastInCombo 奖励。本仓不建模容器判定
   *  （见 `OsuRuleset.ts` 文件头），它的血量作用由 HealthProcessor 紧接在尾之后结算。 */
  readonly osuSliderContainer?: { readonly newCombo: boolean; readonly lastInCombo: boolean; readonly isHit: boolean };

  // --- taiko 专用（TaikoHealthProcessor/TaikoScoreProcessor 消费） ---
  /** 决定 HealthIncreaseFor 用哪张表：普通音符/强击附加判定/鼓点连打 tick/华丽卷/纯占位判定。 */
  readonly taikoObjectKind?: 'normal' | 'strong' | 'drumRollTick' | 'swell' | 'ignore';
  /** 仅当 taikoObjectKind==='strong' 时有意义：父物件是鼓点连打 tick(→3x) 还是普通音符(→7x)。 */
  readonly taikoStrongParentIsDrumRollTick?: boolean;

  // --- catch 专用（CatchHealthProcessor 消费） ---
  /** 是否是 BananaShower 容器物件——官方特判为永不触发失败检查。 */
  readonly catchIsBananaShower?: boolean;

  // --- mania 专用（ManiaHealthProcessor 消费） ---
  /** 命中的是否是长条头/尾——Miss 时罚血减半。 */
  readonly maniaIsHeadOrTail?: boolean;
}

export interface JudgementResultInit {
  type: HitResult;
  maxResult: HitResult;
  timeOffsetMs?: number;
  maxJudgementOffsetMs?: number;
  passiveThresholdMs?: number;
  endTimeMs?: number;
  gameplayRate?: number;
  position?: { x: number; y: number } | null;
  hitObject?: unknown;
  hasHitWindows?: boolean;
  osuSliderPart?: 'tick' | 'end';
  osuComboGroup?: { newCombo: boolean; lastInCombo: boolean };
  osuIsUnhitSliderTail?: boolean;
  osuSliderContainer?: { newCombo: boolean; lastInCombo: boolean; isHit: boolean };
  taikoObjectKind?: 'normal' | 'strong' | 'drumRollTick' | 'swell' | 'ignore';
  taikoStrongParentIsDrumRollTick?: boolean;
  catchIsBananaShower?: boolean;
  maniaIsHeadOrTail?: boolean;
}

/** `applyBeatmap` 模拟满分 pass 用的描述符：不含 `type`（模拟时恒取 `maxResult`）。 */
export type JudgementDescriptor = Omit<JudgementResultInit, 'type'>;

export function createJudgementResult(init: JudgementResultInit): JudgementResult {
  return {
    type: init.type,
    maxResult: init.maxResult,
    comboAtJudgement: 0,
    comboAfterJudgement: 0,
    highestComboAtJudgement: 0,
    highestComboAfterJudgement: 0,
    healthAtJudgement: 1,
    failedAtJudgement: false,
    timeOffsetMs: init.timeOffsetMs ?? 0,
    maxJudgementOffsetMs: init.maxJudgementOffsetMs,
    passiveThresholdMs: init.passiveThresholdMs,
    endTimeMs: init.endTimeMs ?? 0,
    gameplayRate: init.gameplayRate ?? 1,
    position: init.position ?? null,
    hitObject: init.hitObject ?? null,
    hasHitWindows: init.hasHitWindows ?? true,
    osuSliderPart: init.osuSliderPart,
    osuComboGroup: init.osuComboGroup,
    osuIsUnhitSliderTail: init.osuIsUnhitSliderTail,
    osuSliderContainer: init.osuSliderContainer,
    taikoObjectKind: init.taikoObjectKind,
    taikoStrongParentIsDrumRollTick: init.taikoStrongParentIsDrumRollTick,
    catchIsBananaShower: init.catchIsBananaShower,
    maniaIsHeadOrTail: init.maniaIsHeadOrTail,
  };
}

/**
 * 判定的规范时刻（处理时刻），失败门与 Accuracy Challenge 的提交回调读的就是它。
 * - 被动结果（有 passiveThresholdMs）：endTimeMs + passiveThresholdMs，即这次结果变得确定的那一刻。不经过上限钳位：
 *   有的被动子判定的上限是 0（taiko 强击副判定、mania 身体断连），钳成 End 会早于它被判定的时刻，
 *   批量掉血时无法与逐帧播放一致（27-2 报告 C1）。
 * - 主动结果：endTimeMs + min(timeOffsetMs, maxJudgementOffsetMs)，即输入时刻钳到官方上限（JudgementResult.cs:55 的 TimeAbsolute）。
 * `timeOffsetMs` 保持未钳位，`judgedAtMs` 与回退仍读原始值（官方 `RawTime`）。
 */
export function judgementProcessedTimeMs(result: JudgementResult): number {
  if (result.passiveThresholdMs !== undefined) return result.endTimeMs + result.passiveThresholdMs;
  const cap = result.maxJudgementOffsetMs ?? Number.POSITIVE_INFINITY;
  return result.endTimeMs + Math.min(result.timeOffsetMs, cap);
}
