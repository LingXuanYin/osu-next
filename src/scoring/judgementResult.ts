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

  /** 相对物件结束时间的偏移量（毫秒）。 */
  readonly timeOffsetMs: number;
  /**
   * 物件结束时间（毫秒），仅 `DrainingHealthProcessor` 的掉血速率拟合模拟需要
   * （等价官方 `HitObject.GetEndTime()`）；其余用途不读这个字段。未提供时按 0 处理。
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

  // --- osu! 专用（OsuHealthProcessor 消费，见 spec 2.4 的连击组奖励与滑条端点分档） ---
  /** LargeTickHit/SliderTailHit 判定时区分 tick(0.015) 与滑条端点(0.02) 的健康量表选择。 */
  readonly osuSliderPart?: 'tick' | 'end';
  /** 该物件所属的连击分组信息，驱动"连续同色连击结束"奖励血量状态机。 */
  readonly osuComboGroup?: { readonly newCombo: boolean; readonly lastInCombo: boolean };
  /** 命中的是否是"未接住的滑条尾"——HealthProcessor 把它特判为 Good 档而非 None。 */
  readonly osuIsUnhitSliderTail?: boolean;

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
  endTimeMs?: number;
  gameplayRate?: number;
  position?: { x: number; y: number } | null;
  hitObject?: unknown;
  hasHitWindows?: boolean;
  osuSliderPart?: 'tick' | 'end';
  osuComboGroup?: { newCombo: boolean; lastInCombo: boolean };
  osuIsUnhitSliderTail?: boolean;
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
    endTimeMs: init.endTimeMs ?? 0,
    gameplayRate: init.gameplayRate ?? 1,
    position: init.position ?? null,
    hitObject: init.hitObject ?? null,
    hasHitWindows: init.hasHitWindows ?? true,
    osuSliderPart: init.osuSliderPart,
    osuComboGroup: init.osuComboGroup,
    osuIsUnhitSliderTail: init.osuIsUnhitSliderTail,
    taikoObjectKind: init.taikoObjectKind,
    taikoStrongParentIsDrumRollTick: init.taikoStrongParentIsDrumRollTick,
    catchIsBananaShower: init.catchIsBananaShower,
    maniaIsHeadOrTail: init.maniaIsHeadOrTail,
  };
}
