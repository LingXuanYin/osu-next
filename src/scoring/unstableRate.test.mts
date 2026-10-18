// 逐字移植自官方 osu.Game.Tests/NonVisual/Ranking/UnstableRateTest.cs 的全部 6 个测试方法
// （pinned-b11b274d，MIT，零夹具）。19 号票验收面第 21 行：机器精度容差，必须、超差阻塞。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HitResult } from './hitResult.ts';
import { createHitEvent, type HitEvent } from './hitEvent.ts';
import { calculateUnstableRate, unstableRateValue, computeUnstableRate } from './unstableRate.ts';

const DOUBLE_EPSILON = Number.EPSILON * 16; // 官方 Precision.DOUBLE_EPSILON 未在本仓库内核实具体值，
// 这里用一个远小于任何测试断言所需精度的显式容差；纯乘除/减法链在 IEEE754 下双端逐位相同，
// 容差本身不影响这批用例的通过与否（见 CLAUDE.md 引用的顾问建议：不必为此卡住）。

function he(
  timeOffsetMs: number,
  gameplayRate: number,
  result: HitResult,
  opts?: { hasHitWindows?: boolean },
): HitEvent {
  return createHitEvent({
    timeOffsetMs,
    gameplayRate,
    result,
    hitObject: null,
    lastHitObject: null,
    hasHitWindows: opts?.hasHitWindows,
  });
}

test('TestDistributedHits：11 个均匀分布的 Great，UR = 10*sqrt(10)', () => {
  // Enumerable.Range(-5, 11).Select(t => t - 5) → -10..0
  const events: HitEvent[] = [];
  for (let t = -5; t < -5 + 11; t++) events.push(he(t - 5, 1.0, HitResult.Great));

  const ur = computeUnstableRate(events);
  assert.notEqual(ur, null);
  assert.ok(Math.abs((ur as number) - 10 * Math.sqrt(10)) < DOUBLE_EPSILON);
});

test('TestMissesAndEmptyWindows：miss 与空窗口物件都被过滤，UR = 0', () => {
  const events: HitEvent[] = [
    he(-100, 1.0, HitResult.Miss),
    he(0, 1.0, HitResult.Great),
    he(200, 1.0, HitResult.Meh, { hasHitWindows: false }),
  ];

  const ur = computeUnstableRate(events);
  assert.equal(ur, 0);
});

test('TestStaticRateChange：恒定速率 1.5，逐事件换算后 UR = 1000', () => {
  const events: HitEvent[] = [
    he(-150, 1.5, HitResult.Great),
    he(-150, 1.5, HitResult.Great),
    he(150, 1.5, HitResult.Great),
    he(150, 1.5, HitResult.Great),
  ];

  const ur = computeUnstableRate(events);
  assert.equal(ur, 10 * 100);
});

test('TestDynamicRateChange：逐事件速率各不相同，换算后仍得到 UR = 1000', () => {
  const events: HitEvent[] = [
    he(-50, 0.5, HitResult.Great),
    he(75, 0.75, HitResult.Great),
    he(-100, 1.0, HitResult.Great),
    he(125, 1.25, HitResult.Great),
  ];

  const ur = computeUnstableRate(events);
  assert.equal(ur, 10 * 100);
});

function buildDistributedHitsWithRedHerrings(): HitEvent[] {
  const base: HitEvent[] = [];
  for (let t = -5; t < -5 + 11; t++) base.push(he(t - 5, 1.0, HitResult.Great));
  // 官方: events.Insert(4, Meh 空窗口); events.Insert(8, Miss) —— 依次插入，索引基于插入时的当前长度。
  base.splice(4, 0, he(200, 1.0, HitResult.Meh, { hasHitWindows: false }));
  base.splice(8, 0, he(-100, 1.0, HitResult.Miss));
  return base;
}

test('TestDistributedHitsIncremental：混入红鲱鱼后逐帧增量计算，最终仍等于 10*sqrt(10)', () => {
  const events = buildDistributedHitsWithRedHerrings();

  let result: ReturnType<typeof calculateUnstableRate> | undefined;
  for (let i = 0; i < events.length; i++) {
    result = calculateUnstableRate(events.slice(0, i + 1), result ?? undefined) ?? undefined;
  }

  assert.notEqual(result, undefined);
  assert.ok(Math.abs(unstableRateValue(result!) - 10 * Math.sqrt(10)) < DOUBLE_EPSILON);
});

test('TestDistributedHitsIncrementalRewind：增量算到底后回退到前 2 条，重算得到 UR = 5', () => {
  const events = buildDistributedHitsWithRedHerrings();

  let result: ReturnType<typeof calculateUnstableRate> | undefined;
  for (let i = 0; i < events.length; i++) {
    result = calculateUnstableRate(events.slice(0, i + 1), result ?? undefined) ?? undefined;
  }

  // 倒退：把事件列表截断到前 2 条再次计算，触发"当前列表比上次处理到的索引还短"的重置分支。
  result = calculateUnstableRate(events.slice(0, 2), result ?? undefined) ?? undefined;

  assert.notEqual(result, undefined);
  assert.ok(Math.abs(unstableRateValue(result!) - 5) < DOUBLE_EPSILON);
});
