// HitEvent：判定发生时留存的统计快照，供命中误差直方图 / UnstableRate / 命中热力图 /
// 回放分析叠层消费。移植自 osu.Game/Rulesets/Scoring/HitEvent.cs（pinned-b11b274d）。
//
// 11 号票明确要求的三处扩展字段（见 spec 2.8）：命中坐标 `position`（供热力图）、
// 判定发生时的瞬时时钟速率 `gameplayRate`（供 UnstableRate 逐事件换算，见 2.5）、
// 上一物件引用 `lastHitObject`（供热力图"从上一物件到本物件"投影）。
//
// `hitObject`/`lastHitObject` 刻意用 `unknown`（不透明引用）：本模块是判定/计分/HP 的纯函数核心，
// 不拥有 beatmap/hit-object 的具体形状（那是 08/16 号票的范围），调用方按需塞入自己的物件引用，
// 这里只透传、不解释。`hasHitWindows` 对应官方 `AffectsUnstableRate` 里的
// `hitObject.HitWindows != HitWindows.Empty` 检查——catch 恒为 false（无时间判定窗），
// 官方 spinner 相关物件同样恒为 false。

import type { HitResult } from './hitResult.ts';

export interface HitEvent {
  /** 判定时刻相对物件结束时间的偏移量（毫秒），沿用 osu! 号"提前为负、落后为正"的符号约定。 */
  readonly timeOffsetMs: number;
  /** 判定发生瞬间的真实时钟速率（Wind Up/Down/Adaptive Speed 下逐事件不同，恒定速率 mod 下等于该速率）。 */
  readonly gameplayRate: number;
  readonly result: HitResult;
  /** 被判定的物件，不透明引用。 */
  readonly hitObject: unknown;
  /** 上一个物件，不透明引用；序列中第一个事件为 null。 */
  readonly lastHitObject: unknown | null;
  /** 命中坐标，仅 osu! 圆圈判定填入；其余模式恒为 null。 */
  readonly position: { readonly x: number; readonly y: number } | null;
  /** 该物件是否存在时间判定窗（catch 恒 false）；对应官方 `HitWindows != HitWindows.Empty`。 */
  readonly hasHitWindows: boolean;
  /**
   * #17：被判定物件的结束时刻（谱面时间，毫秒），即判定结果的 `endTimeMs`（官方 `HitObject.GetEndTime()`）。
   * 结算页的全曲连击条按它把判定排到歌曲时间轴上；官方 `HitEvent` 经 `HitObject` 读得到同一个量，本仓的 `hitObject` 是不透明引用，所以单拎出来。
   * 缺省（旧的构造点、单测手写的事件）时结算页退回按序号均分。
   */
  readonly endTimeMs?: number;
  /** #87：判定是漫游的电台自动打出来的（`JudgementResult.autoAssisted`）；只在为真时出现。结算页的手打段统计据此筛。 */
  readonly autoAssisted?: true;
}

export function createHitEvent(params: {
  timeOffsetMs: number;
  gameplayRate: number;
  result: HitResult;
  hitObject: unknown;
  lastHitObject: unknown | null;
  position?: { x: number; y: number } | null;
  hasHitWindows?: boolean;
  endTimeMs?: number;
  autoAssisted?: boolean;
}): HitEvent {
  return {
    timeOffsetMs: params.timeOffsetMs,
    gameplayRate: params.gameplayRate,
    result: params.result,
    hitObject: params.hitObject,
    lastHitObject: params.lastHitObject,
    position: params.position ?? null,
    hasHitWindows: params.hasHitWindows ?? true,
    ...(params.endTimeMs === undefined ? {} : { endTimeMs: params.endTimeMs }),
    ...(params.autoAssisted === true ? { autoAssisted: true as const } : {}),
  };
}
