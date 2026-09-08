// UnstableRate（不稳定率）与平均命中偏差。移植自 osu.Game/Rulesets/Scoring/HitEventExtensions.cs
// （pinned-b11b274d），19 号票验收面第 21 行：6 条官方用例，机器精度 `Precision.DOUBLE_EPSILON`。
//
// 关键点（见 spec 2.5，由 F-SCORING-026 + Q18 动态变速裁定共同导出）：官方**逐事件**除以该事件
// 自己携带的 `GameplayRate`，不是整批乘/除一个局级常量——`TestStaticRateChange`/`TestDynamicRateChange`
// 两条官方用例专门验证了这一点（速率恒定 vs 逐帧不同,算出的 UR 相同）。population 标准差用
// Welford's online algorithm 增量计算（不是先收集全部值再一次性 sqrt(sum/n)），好处是天然支持
// "边播放边计算"的增量场景（`TestDistributedHitsIncremental`/`-Rewind`）——本票暂不需要这个增量
// 接口本身被消费，但官方测试就是这么写的，照抄不额外简化。

import { isHit } from './hitResult.ts';
import type { HitEvent } from './hitEvent.ts';

/**
 * 增量计算的中间状态，可在多次调用间复用以支持"边播放边计算"或 seek 场景下的重算。
 * 移植自官方 `HitEventExtensions.UnstableRateCalculationResult`。
 */
export interface UnstableRateCalculationResult {
  lastProcessedIndex: number;
  eventCount: number;
  sumOfSquares: number;
  mean: number;
}

function freshResult(): UnstableRateCalculationResult {
  return { lastProcessedIndex: -1, eventCount: 0, sumOfSquares: 0, mean: 0 };
}

/** 官方 `AffectsUnstableRate`：无时间判定窗的物件（如 catch）与非命中判定都不计入统计。 */
export function affectsUnstableRate(event: HitEvent): boolean {
  return event.hasHitWindows && isHit(event.result);
}

/** 由 `UnstableRateCalculationResult` 求最终 UR 数值：`10 * sqrt(population variance)`。 */
export function unstableRateValue(result: UnstableRateCalculationResult): number {
  return result.eventCount === 0 ? 0 : 10 * Math.sqrt(result.sumOfSquares / result.eventCount);
}

/**
 * 增量计算 UnstableRate。传入之前的 `previous` 可以只处理新增的事件（`lastProcessedIndex` 之后）；
 * 若 `events.length` 比 `previous.lastProcessedIndex` 还短（seek 回退场景），按官方注释
 * "以最简单的方式处理倒退"——直接丢弃旧状态、从头重算。
 *
 * 返回 `null` 表示没有任何参与统计的事件（官方用 `double?`，这里用 null 对应）。
 */
export function calculateUnstableRate(
  events: readonly HitEvent[],
  previous?: UnstableRateCalculationResult,
): UnstableRateCalculationResult | null {
  let result = previous ? { ...previous } : freshResult();

  if (events.length < result.lastProcessedIndex + 1) {
    result = freshResult();
  }

  for (let i = result.lastProcessedIndex + 1; i < events.length; i++) {
    result.lastProcessedIndex = i;
    const e = events[i];

    if (!affectsUnstableRate(e)) continue;

    result.eventCount++;

    // 除以 gameplayRate 是因为 timeOffsetMs 本身就随游玩速率缩放，这里换算回 100% 速率下的等效误差。
    const currentValue = e.timeOffsetMs / e.gameplayRate;
    const nextMean = result.mean + (currentValue - result.mean) / result.eventCount;
    result.sumOfSquares += (currentValue - result.mean) * (currentValue - nextMean);
    result.mean = nextMean;
  }

  if (result.eventCount === 0) return null;
  return result;
}

/** 一次性计算一批事件的 UnstableRate 最终数值（不需要增量接口时的便捷入口）。 */
export function computeUnstableRate(events: readonly HitEvent[]): number | null {
  const result = calculateUnstableRate(events);
  return result === null ? null : unstableRateValue(result);
}

/** 平均命中偏差：正数=偏晚，负数=偏早，不做速率换算（官方本身也不做）。 */
export function calculateAverageHitError(events: readonly HitEvent[]): number | null {
  const offsets = events.filter(affectsUnstableRate).map((e) => e.timeOffsetMs);
  if (offsets.length === 0) return null;
  return offsets.reduce((a, b) => a + b, 0) / offsets.length;
}
