// 逐字移植自官方以下文件（pinned-b11b274d，MIT，全部零夹具、纯代码构造）：
//   - osu.Game.Tests/Gameplay/TestSceneDrainingHealthProcessor.cs 的 4 条掉血速率拟合用例
//     （TestNoBreakDrainRate/TestSingleBreakDrainRate/TestOverlappingBreakDrainRate/
//     TestSequentialBreakDrainRate）。
//   - osu.Game.Rulesets.Osu.Tests/OsuHealthProcessorTest.cs（12 行真值表）。
//   - osu.Game.Rulesets.Catch.Tests/CatchHealthProcessorTest.cs（5 行真值表）。
//   - osu.Game.Rulesets.Mania.Tests/ManiaHealthProcessorTest.cs（5 行真值表 + TestNoDrain）。
//   - osu.Game.Rulesets.Taiko.Tests/TaikoHealthProcessorTest.cs（6 个场景测试 + 7 行真值表）。
// 以及 11 号票自建的 apply/revert 对称性回归（Q12 架构要求，非官方数值验收面）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HitResult, defaultMinResultFor } from './hitResult.ts';
import { createJudgementResult, type JudgementResultInit } from './judgementResult.ts';
import {
  DrainingHealthProcessor,
  OsuHealthProcessor,
  CatchHealthProcessor,
  ManiaHealthProcessor,
  TaikoHealthProcessor,
} from './healthProcessor.ts';

const DRAIN_RATE_TOLERANCE = 0.1e-5;

// --- osu! DrainingHealthProcessor 掉血速率拟合（4 条 golden，`.Within(0.1E-5)`） ---

test('TestNoBreakDrainRate：无间奏，drainRate ≈ 4.5E-5', () => {
  const hp = new DrainingHealthProcessor(-1000);
  hp.applyBeatmap([
    { maxResult: HitResult.Perfect, endTimeMs: 0 },
    { maxResult: HitResult.Perfect, endTimeMs: 2000 },
  ]);
  assert.ok(Math.abs(hp.drainRate - 4.5e-5) <= DRAIN_RATE_TOLERANCE, `drainRate=${hp.drainRate}`);
});

test('TestSingleBreakDrainRate：单段间奏，drainRate ≈ 9.1E-5', () => {
  const hp = new DrainingHealthProcessor(-1000);
  hp.applyBeatmap(
    [
      { maxResult: HitResult.Perfect, endTimeMs: 0 },
      { maxResult: HitResult.Perfect, endTimeMs: 2000 },
    ],
    { breaks: [{ startTime: 500, endTime: 1500 }] },
  );
  assert.ok(Math.abs(hp.drainRate - 9.1e-5) <= DRAIN_RATE_TOLERANCE, `drainRate=${hp.drainRate}`);
});

test('TestOverlappingBreakDrainRate：重叠间奏，drainRate ≈ 9.1E-5', () => {
  const hp = new DrainingHealthProcessor(-1000);
  hp.applyBeatmap(
    [
      { maxResult: HitResult.Perfect, endTimeMs: 0 },
      { maxResult: HitResult.Perfect, endTimeMs: 2000 },
    ],
    {
      breaks: [
        { startTime: 500, endTime: 1400 },
        { startTime: 750, endTime: 1500 },
      ],
    },
  );
  assert.ok(Math.abs(hp.drainRate - 9.1e-5) <= DRAIN_RATE_TOLERANCE, `drainRate=${hp.drainRate}`);
});

test('TestSequentialBreakDrainRate：相邻间奏，drainRate ≈ 9.1E-5', () => {
  const hp = new DrainingHealthProcessor(-1000);
  hp.applyBeatmap(
    [
      { maxResult: HitResult.Perfect, endTimeMs: 0 },
      { maxResult: HitResult.Perfect, endTimeMs: 2000 },
    ],
    {
      breaks: [
        { startTime: 500, endTime: 1000 },
        { startTime: 1000, endTime: 1500 },
      ],
    },
  );
  assert.ok(Math.abs(hp.drainRate - 9.1e-5) <= DRAIN_RATE_TOLERANCE, `drainRate=${hp.drainRate}`);
});

// --- osu! OsuHealthProcessorTest：12 行真值表 ---

interface OsuFailRow {
  maxResult: HitResult;
  osuSliderPart?: 'tick' | 'end';
  startingHealth: number;
  failExpected: boolean;
}

const osuFailRows: OsuFailRow[] = [
  // HitCircle
  { maxResult: HitResult.Great, startingHealth: 0.01, failExpected: true },
  // SliderHeadCircle（非经典）
  { maxResult: HitResult.Great, startingHealth: 0.01, failExpected: true },
  // SliderHeadCircle（ClassicSliderBehaviour=true → 判定退化成 SliderTick）
  { maxResult: HitResult.LargeTickHit, osuSliderPart: 'tick', startingHealth: 0.01, failExpected: true },
  // SliderTick
  { maxResult: HitResult.LargeTickHit, osuSliderPart: 'tick', startingHealth: 0.01, failExpected: true },
  // SliderRepeat（SliderEndJudgement）
  { maxResult: HitResult.LargeTickHit, osuSliderPart: 'end', startingHealth: 0.01, failExpected: true },
  // SliderTailCircle（非经典，TailJudgement → SliderTailHit / IgnoreMiss）
  { maxResult: HitResult.SliderTailHit, osuSliderPart: 'end', startingHealth: 0, failExpected: true },
  // SliderTailCircle（经典，LegacyTailJudgement → SmallTickHit / SmallTickMiss）
  { maxResult: HitResult.SmallTickHit, startingHealth: 0.01, failExpected: true },
  // Slider（非经典，OsuIgnoreJudgement → IgnoreHit / IgnoreMiss）
  { maxResult: HitResult.IgnoreHit, startingHealth: 0, failExpected: true },
  // Slider（经典，退化成普通 OsuJudgement）
  { maxResult: HitResult.Great, startingHealth: 0.01, failExpected: true },
  // SpinnerTick（SmallBonus，恒不致败）
  { maxResult: HitResult.SmallBonus, startingHealth: 0, failExpected: false },
  // SpinnerBonusTick（LargeBonus，恒不致败）
  { maxResult: HitResult.LargeBonus, startingHealth: 0, failExpected: false },
  // Spinner
  { maxResult: HitResult.Great, startingHealth: 0.01, failExpected: true },
];

test('osu! OsuHealthProcessorTest：TestFailAfterMinResult（12 行）', () => {
  for (const row of osuFailRows) {
    const hp = new OsuHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0, osuSliderPart: row.osuSliderPart }]);
    hp.health = row.startingHealth;

    const minResult = defaultMinResultFor(row.maxResult);
    const result = createJudgementResult({
      type: minResult,
      maxResult: row.maxResult,
      osuSliderPart: row.osuSliderPart,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, row.failExpected, `maxResult=${row.maxResult} minResult=${minResult}`);
  }
});

test('osu! OsuHealthProcessorTest：TestNoFailAfterMaxResult（12 行，恒不致败）', () => {
  for (const row of osuFailRows) {
    const hp = new OsuHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0, osuSliderPart: row.osuSliderPart }]);
    hp.health = row.startingHealth;

    const result = createJudgementResult({
      type: row.maxResult,
      maxResult: row.maxResult,
      osuSliderPart: row.osuSliderPart,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, false, `maxResult=${row.maxResult}`);
  }
});

// --- catch CatchHealthProcessorTest：5 行真值表 ---

interface SimpleFailRow {
  maxResult: HitResult;
  startingHealth: number;
  failExpected: boolean;
  catchIsBananaShower?: boolean;
}

const catchFailRows: SimpleFailRow[] = [
  { maxResult: HitResult.Great, startingHealth: 0.01, failExpected: true }, // Fruit
  { maxResult: HitResult.LargeTickHit, startingHealth: 0.01, failExpected: true }, // Droplet
  { maxResult: HitResult.SmallTickHit, startingHealth: 0, failExpected: false }, // TinyDroplet
  { maxResult: HitResult.LargeBonus, startingHealth: 0, failExpected: false }, // Banana
  { maxResult: HitResult.IgnoreHit, startingHealth: 0, failExpected: false, catchIsBananaShower: true }, // BananaShower
];

test('catch CatchHealthProcessorTest：TestFailAfterMinResult（5 行）', () => {
  for (const row of catchFailRows) {
    const hp = new CatchHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0 }]);
    hp.health = row.startingHealth;

    const minResult = defaultMinResultFor(row.maxResult);
    const result = createJudgementResult({
      type: minResult,
      maxResult: row.maxResult,
      catchIsBananaShower: row.catchIsBananaShower,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, row.failExpected, `maxResult=${row.maxResult} minResult=${minResult}`);
  }
});

test('catch CatchHealthProcessorTest：TestNoFailAfterMaxResult（5 行，恒不致败）', () => {
  for (const row of catchFailRows) {
    const hp = new CatchHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0 }]);
    hp.health = row.startingHealth;

    const result = createJudgementResult({
      type: row.maxResult,
      maxResult: row.maxResult,
      catchIsBananaShower: row.catchIsBananaShower,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, false, `maxResult=${row.maxResult}`);
  }
});

// --- mania ManiaHealthProcessorTest：TestNoDrain + 5 行真值表 ---

test('mania ManiaHealthProcessorTest.TestNoDrain：drainRate 恒为 0', () => {
  const hp = new ManiaHealthProcessor(0);
  hp.applyBeatmap([
    { maxResult: HitResult.Perfect, endTimeMs: 0 },
    { maxResult: HitResult.Perfect, endTimeMs: 1000 },
  ]);
  assert.equal(hp.drainRate, 0);
});

const maniaFailRows: SimpleFailRow[] = [
  { maxResult: HitResult.Perfect, startingHealth: 0.01, failExpected: true }, // Note
  { maxResult: HitResult.Perfect, startingHealth: 0.01, failExpected: true }, // HeadNote
  { maxResult: HitResult.Perfect, startingHealth: 0.01, failExpected: true }, // TailNote
  { maxResult: HitResult.IgnoreHit, startingHealth: 0, failExpected: true }, // HoldNoteBody（长条中途松手）
  { maxResult: HitResult.IgnoreHit, startingHealth: 0, failExpected: true }, // HoldNote
];

test('mania ManiaHealthProcessorTest：TestFailAfterMinResult（5 行）', () => {
  for (const row of maniaFailRows) {
    const hp = new ManiaHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0 }]);
    hp.health = row.startingHealth;

    const minResult = defaultMinResultFor(row.maxResult);
    const result = createJudgementResult({ type: minResult, maxResult: row.maxResult });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, row.failExpected, `maxResult=${row.maxResult} minResult=${minResult}`);
  }
});

test('mania ManiaHealthProcessorTest：TestNoFailAfterMaxResult（5 行，恒不致败）', () => {
  for (const row of maniaFailRows) {
    const hp = new ManiaHealthProcessor(0);
    hp.applyBeatmap([{ maxResult: row.maxResult, endTimeMs: 0 }]);
    hp.health = row.startingHealth;

    const result = createJudgementResult({ type: row.maxResult, maxResult: row.maxResult });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, false, `maxResult=${row.maxResult}`);
  }
});

// --- taiko TaikoHealthProcessorTest：6 个场景测试 + 7 行真值表 ---

function applyTaikoGreat(hp: TaikoHealthProcessor, type: HitResult = HitResult.Great): void {
  hp.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, taikoObjectKind: 'normal' }));
}

test('taiko TestHitsOnlyGreat：5 个 Great，Health 恰好打满 1', () => {
  const hp = new TaikoHealthProcessor();
  const objs: JudgementResultInit[] = Array.from({ length: 5 }, (_, i) => ({
    type: HitResult.Great,
    maxResult: HitResult.Great,
    taikoObjectKind: 'normal' as const,
    endTimeMs: i * 1000,
  }));
  hp.applyBeatmapWithDifficulty(objs);
  for (let i = 0; i < 5; i++) applyTaikoGreat(hp);
  assert.equal(hp.health, 1);
  assert.equal(hp.hasFailed, false);
});

test('taiko TestHitsAboveThreshold：4 Ok + 1 Great，血量 > 0.5，不致败', () => {
  const hp = new TaikoHealthProcessor();
  const objs: JudgementResultInit[] = Array.from({ length: 5 }, (_, i) => ({
    type: HitResult.Great,
    maxResult: HitResult.Great,
    taikoObjectKind: 'normal' as const,
    endTimeMs: i * 1000,
  }));
  hp.applyBeatmapWithDifficulty(objs);
  applyTaikoGreat(hp, HitResult.Great);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Miss);
  assert.ok(hp.health > 0.5, `health=${hp.health}`);
  assert.equal(hp.hasFailed, false);
});

test('taiko TestHitsBelowThreshold：1 Miss + 3 Ok + 1 Miss，血量 < 0.5，致败', () => {
  const hp = new TaikoHealthProcessor();
  const objs: JudgementResultInit[] = Array.from({ length: 5 }, (_, i) => ({
    type: HitResult.Great,
    maxResult: HitResult.Great,
    taikoObjectKind: 'normal' as const,
    endTimeMs: i * 1000,
  }));
  hp.applyBeatmapWithDifficulty(objs);
  applyTaikoGreat(hp, HitResult.Miss);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Ok);
  applyTaikoGreat(hp, HitResult.Miss);
  assert.ok(hp.health < 0.5, `health=${hp.health}`);
  assert.equal(hp.hasFailed, true);
});

test('taiko TestDrumRollOnly：只有一条鼓点连打（tick 全中），Health 打满且不致败', () => {
  const hp = new TaikoHealthProcessor();
  // 简化成"3 个 tick + 1 个容器判定"，容器本身是 ignore 种类（DrumRoll 本体的 IgnoreJudgement）。
  const descriptors: JudgementResultInit[] = [
    { type: HitResult.SmallBonus, maxResult: HitResult.SmallBonus, taikoObjectKind: 'drumRollTick', endTimeMs: 0 },
    { type: HitResult.SmallBonus, maxResult: HitResult.SmallBonus, taikoObjectKind: 'drumRollTick', endTimeMs: 100 },
    { type: HitResult.IgnoreHit, maxResult: HitResult.IgnoreHit, taikoObjectKind: 'ignore', endTimeMs: 2000 },
  ];
  hp.applyBeatmapWithDifficulty(descriptors);
  for (const d of descriptors) hp.applyResult(createJudgementResult(d));
  assert.equal(hp.health, 1);
  assert.equal(hp.hasFailed, false);
});

test('taiko TestSwellOnly：只有一个华丽卷（全中），Health 打满且不致败', () => {
  const hp = new TaikoHealthProcessor();
  const descriptors: JudgementResultInit[] = [
    { type: HitResult.LargeBonus, maxResult: HitResult.LargeBonus, taikoObjectKind: 'swell', endTimeMs: 2000 },
  ];
  hp.applyBeatmapWithDifficulty(descriptors);
  for (const d of descriptors) hp.applyResult(createJudgementResult(d));
  assert.equal(hp.health, 1);
  assert.equal(hp.hasFailed, false);
});

test('taiko TestMissHitAndHitSwell：Miss 打普通音符后即使华丽卷全中，Health 归零致败', () => {
  const hp = new TaikoHealthProcessor();
  const descriptors: JudgementResultInit[] = [
    { type: HitResult.Miss, maxResult: HitResult.Great, taikoObjectKind: 'normal', endTimeMs: 0 },
    { type: HitResult.LargeBonus, maxResult: HitResult.LargeBonus, taikoObjectKind: 'swell', endTimeMs: 2000 },
  ];
  hp.applyBeatmapWithDifficulty(descriptors);
  for (const d of descriptors) hp.applyResult(createJudgementResult(d));
  assert.equal(hp.health, 0);
  assert.equal(hp.hasFailed, true);
});

interface TaikoFailRow {
  maxResult: HitResult;
  taikoObjectKind: 'normal' | 'strong' | 'drumRollTick' | 'swell' | 'ignore';
  failExpected: boolean;
}

const taikoFailRows: TaikoFailRow[] = [
  { maxResult: HitResult.Great, taikoObjectKind: 'normal', failExpected: true }, // Hit
  { maxResult: HitResult.LargeBonus, taikoObjectKind: 'strong', failExpected: false }, // Hit.StrongNestedHit
  { maxResult: HitResult.SmallBonus, taikoObjectKind: 'drumRollTick', failExpected: false }, // DrumRollTick
  { maxResult: HitResult.LargeBonus, taikoObjectKind: 'strong', failExpected: false }, // DrumRollTick.StrongNestedHit
  { maxResult: HitResult.IgnoreHit, taikoObjectKind: 'ignore', failExpected: false }, // DrumRoll
  { maxResult: HitResult.IgnoreHit, taikoObjectKind: 'ignore', failExpected: false }, // SwellTick
  { maxResult: HitResult.LargeBonus, taikoObjectKind: 'swell', failExpected: false }, // Swell
];

test('taiko TaikoHealthProcessorTest：TestFailAfterMinResult（7 行）', () => {
  for (const row of taikoFailRows) {
    const hp = new TaikoHealthProcessor();
    hp.applyBeatmapWithDifficulty([
      { maxResult: row.maxResult, taikoObjectKind: row.taikoObjectKind, endTimeMs: 0 },
    ]);

    const minResult = defaultMinResultFor(row.maxResult);
    const result = createJudgementResult({
      type: minResult,
      maxResult: row.maxResult,
      taikoObjectKind: row.taikoObjectKind,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, row.failExpected, `maxResult=${row.maxResult} kind=${row.taikoObjectKind}`);
  }
});

test('taiko TaikoHealthProcessorTest：TestNoFailAfterMaxResult（7 行，恒不致败）', () => {
  for (const row of taikoFailRows) {
    const hp = new TaikoHealthProcessor();
    hp.applyBeatmapWithDifficulty([
      { maxResult: row.maxResult, taikoObjectKind: row.taikoObjectKind, endTimeMs: 0 },
    ]);

    const result = createJudgementResult({
      type: row.maxResult,
      maxResult: row.maxResult,
      taikoObjectKind: row.taikoObjectKind,
    });
    hp.applyResult(result);

    assert.equal(hp.hasFailed, false, `maxResult=${row.maxResult} kind=${row.taikoObjectKind}`);
  }
});

// --- 11 号票自建：apply/revert 对称性回归（Q12 架构要求，非官方数值验收面）---
// "回退 N 步后的状态等于只应用前 (总数-N) 步的状态"，四个 HealthProcessor 各一条。
// HealthProcessor 的 revert 是直接读回 `healthAtJudgement`/`failedAtJudgement` 快照（不像
// ScoreProcessor 的运行时累加量那样用减法回退），理论上不存在浮点累积误差，断言用精确相等。

function lcgSeeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

test('apply/revert 对称性（Q12 自建回归）：osu! DrainingHealthProcessor 回退 N 步 == 只应用前 (总数-N) 步', () => {
  const total = 30;
  const revertSteps = 11;
  const rand = lcgSeeded(7);

  const descriptors = Array.from({ length: total }, (_, i) => ({
    maxResult: HitResult.Great,
    endTimeMs: i * 500,
  }));
  const types = descriptors.map(() => (rand() < 0.75 ? HitResult.Great : HitResult.Miss));

  const full = new DrainingHealthProcessor(-1000);
  full.applyBeatmap(descriptors, { hpSetting: 5 });
  const results = types.map((type, i) => createJudgementResult({ type, maxResult: HitResult.Great, endTimeMs: i * 500 }));
  for (const r of results) full.applyResult(r);
  for (let i = 0; i < revertSteps; i++) full.revertResult(results[results.length - 1 - i]!);

  const partial = new DrainingHealthProcessor(-1000);
  partial.applyBeatmap(descriptors, { hpSetting: 5 });
  types.slice(0, total - revertSteps).forEach((type, i) => {
    partial.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, endTimeMs: i * 500 }));
  });

  assert.equal(full.health, partial.health);
  assert.equal(full.hasFailed, partial.hasFailed);
});

test('apply/revert 对称性（Q12 自建回归）：taiko TaikoHealthProcessor 回退 N 步 == 只应用前 (总数-N) 步', () => {
  const total = 30;
  const revertSteps = 11;
  const rand = lcgSeeded(11);

  const descriptors = Array.from({ length: total }, (_, i) => ({
    maxResult: HitResult.Great,
    taikoObjectKind: 'normal' as const,
    endTimeMs: i * 500,
  }));
  const types = descriptors.map(() => (rand() < 0.75 ? HitResult.Great : HitResult.Miss));

  const full = new TaikoHealthProcessor();
  full.applyBeatmapWithDifficulty(descriptors, 5);
  const results = types.map((type) =>
    createJudgementResult({ type, maxResult: HitResult.Great, taikoObjectKind: 'normal' }),
  );
  for (const r of results) full.applyResult(r);
  for (let i = 0; i < revertSteps; i++) full.revertResult(results[results.length - 1 - i]!);

  const partial = new TaikoHealthProcessor();
  partial.applyBeatmapWithDifficulty(descriptors, 5);
  types.slice(0, total - revertSteps).forEach((type) => {
    partial.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, taikoObjectKind: 'normal' }));
  });

  assert.equal(full.health, partial.health);
  assert.equal(full.hasFailed, partial.hasFailed);
});

test('apply/revert 对称性（Q12 自建回归）：catch CatchHealthProcessor 回退 N 步 == 只应用前 (总数-N) 步', () => {
  const total = 30;
  const revertSteps = 11;
  const rand = lcgSeeded(13);

  const descriptors = Array.from({ length: total }, (_, i) => ({
    maxResult: HitResult.Great,
    endTimeMs: i * 500,
  }));
  const types = descriptors.map(() => (rand() < 0.75 ? HitResult.Great : HitResult.Miss));

  const full = new CatchHealthProcessor(-1000);
  full.applyBeatmap(descriptors, { hpSetting: 5 });
  const results = types.map((type, i) => createJudgementResult({ type, maxResult: HitResult.Great, endTimeMs: i * 500 }));
  for (const r of results) full.applyResult(r);
  for (let i = 0; i < revertSteps; i++) full.revertResult(results[results.length - 1 - i]!);

  const partial = new CatchHealthProcessor(-1000);
  partial.applyBeatmap(descriptors, { hpSetting: 5 });
  types.slice(0, total - revertSteps).forEach((type, i) => {
    partial.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, endTimeMs: i * 500 }));
  });

  assert.equal(full.health, partial.health);
  assert.equal(full.hasFailed, partial.hasFailed);
});

test('apply/revert 对称性（Q12 自建回归）：mania ManiaHealthProcessor 回退 N 步 == 只应用前 (总数-N) 步', () => {
  const total = 30;
  const revertSteps = 11;
  const rand = lcgSeeded(17);

  const descriptors = Array.from({ length: total }, (_, i) => ({
    maxResult: HitResult.Perfect,
    endTimeMs: i * 500,
  }));
  const types = descriptors.map(() => (rand() < 0.75 ? HitResult.Perfect : HitResult.Miss));

  const full = new ManiaHealthProcessor(-1000);
  full.applyBeatmap(descriptors, { hpSetting: 5 });
  const results = types.map((type, i) => createJudgementResult({ type, maxResult: HitResult.Perfect, endTimeMs: i * 500 }));
  for (const r of results) full.applyResult(r);
  for (let i = 0; i < revertSteps; i++) full.revertResult(results[results.length - 1 - i]!);

  const partial = new ManiaHealthProcessor(-1000);
  partial.applyBeatmap(descriptors, { hpSetting: 5 });
  types.slice(0, total - revertSteps).forEach((type, i) => {
    partial.applyResult(createJudgementResult({ type, maxResult: HitResult.Perfect, endTimeMs: i * 500 }));
  });

  assert.equal(full.health, partial.health);
  assert.equal(full.hasFailed, partial.hasFailed);
});
