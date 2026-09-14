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

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 6 条）：`updateDrain()` 直接单测，逐字移植官方
// `osu.Game.Tests/Gameplay/TestSceneDrainingHealthProcessor.cs` 里走 `Update()` 路径的 6 条：
// TestHealthNotDrainedBeforeGameplayStart / TestHealthDrainBetweenBreakAndObjects /
// TestHealthDrainDuringMaximalBreak / TestHealthNotDrainedAfterGameplayEnd /
// TestHealthDrainedDuringGameplay / TestHealthGainedAfterRewind。
//
// 官方 `createBeatmap(startTime,endTime,breaks)`：每 100ms 一个 `JudgeableHitObject`
// （默认 `maxResult=Perfect`，`Difficulty.DrainRate=10`），`createProcessor` 用
// `new DrainingHealthProcessor(beatmap.HitObjects[0].StartTime)`。
//
// **时钟惯例的一处刻意偏差,写在这里而不是留给读者猜**：官方这份 TestScene 直接把 `Clock` 换成
// 裸 `FramedClock(new ManualClock())`（`createProcessor`），不经过 `FrameStabilityContainer`——
// 裸 `ManualClock` 的 `CurrentTime` 默认初值是 0，所以这份 TestScene 里"第一次 `setTime()`"
// 产生的 `Time.Elapsed` 是"从 0 到这个值"的真实跨度,不是 0（`TestHealthDrainedDuringGameplay`
// 只调用一次 `setTime(500)` 就断言掉血,这个断言只有在"第一次调用的 elapsed=500"时才成立）。
// 这与 `src/modes/*/​*Ruleset.ts` 的 `advance()`（`lastAdvanceTimeMs===null` 时把
// `previousTrackTimeMs` 设成 `trackTimeMs` 本身、即"第一帧 elapsed=0"）是两码事——那是在镜像
// 真实 `FrameStabilityContainer.applyFrameStability` 的 `firstConsumption` 分支（见
// `osu.Game/Rulesets/UI/FrameStabilityContainer.cs`），是"真实网关"应有的行为；这里镜像的是
// "这份特定 TestScene 自己接线出来的裸时钟"，两者服务不同的调用点，不冲突——`makeClock()`
// 因此把每个新处理器的"上一次时刻"初值定为 0，不是 `null`。
// ---------------------------------------------------------------------------------------------

function createDrainBeatmap(startTime: number, endTime: number) {
  const descriptors: JudgementResultInit[] = [];
  const topLevelObjects: Array<{ startTimeMs: number; endTimeMs: number }> = [];
  for (let t = startTime; t <= endTime; t += 100) {
    descriptors.push({ type: HitResult.Perfect, maxResult: HitResult.Perfect, timeOffsetMs: 0, endTimeMs: t, gameplayRate: 1 });
    topLevelObjects.push({ startTimeMs: t, endTimeMs: t });
  }
  return { descriptors, topLevelObjects };
}

function makeDrainProcessor(startTime: number, endTime: number, breaks: Array<{ startTime: number; endTime: number }> = []) {
  const { descriptors, topLevelObjects } = createDrainBeatmap(startTime, endTime);
  const hp = new DrainingHealthProcessor(startTime === endTime ? startTime : descriptors[0]!.endTimeMs ?? startTime);
  hp.applyBeatmap(descriptors as JudgementResultInit[], { hpSetting: 10, breaks, topLevelObjects });
  return hp;
}

/** 见文件头此段注释——"上一次时刻"初值为 0（裸 `ManualClock` 语义），不是 `null`。 */
function makeClock(hp: DrainingHealthProcessor) {
  let lastTimeMs = 0;
  return {
    setTime(t: number): void {
      hp.updateDrain(lastTimeMs, t);
      lastTimeMs = t;
    },
    setHealth(v: number): void {
      hp.health = v;
    },
  };
}

function assertHealthEqualTo(hp: DrainingHealthProcessor, value: number, msg?: string): void {
  assert.ok(Math.abs(hp.health - value) <= 1e-4, msg ?? `health=${hp.health}，期望约等于 ${value}`);
}

function assertHealthNotEqualTo(hp: DrainingHealthProcessor, value: number, msg?: string): void {
  assert.ok(Math.abs(hp.health - value) > 1e-4, msg ?? `health=${hp.health}，期望不等于 ${value}`);
}

// 26c 号票：逐条补官方行号（`git show pinned-b11b274d:osu.Game.Tests/Gameplay/
// TestSceneDrainingHealthProcessor.cs`，2026-09-14 核对，六个方法体逐字比对过 setTime/setHealth/
// 断言顺序）：TestHealthNotDrainedBeforeGameplayStart:37-46、TestHealthDrainBetweenBreakAndObjects
// :48-78、TestHealthDrainDuringMaximalBreak:80-104、TestHealthNotDrainedAfterGameplayEnd:106-117、
// TestHealthDrainedDuringGameplay:119-126、TestHealthGainedAfterRewind:128-136。
test('TestHealthNotDrainedBeforeGameplayStart：DrainStartTime 之前完全不掉血', () => {
  const hp = makeDrainProcessor(1000, 2000);
  const clock = makeClock(hp);
  clock.setTime(100);
  assertHealthEqualTo(hp, 1);
  clock.setTime(900);
  assertHealthEqualTo(hp, 1);
});

test('TestHealthDrainBetweenBreakAndObjects：break(325,375) 展宽到 [300,400] 才是真正的免掉血区间', () => {
  const hp = makeDrainProcessor(0, 2000, [{ startTime: 325, endTime: 375 }]);
  const clock = makeClock(hp);

  clock.setTime(285);
  clock.setHealth(1);

  clock.setTime(295);
  assertHealthNotEqualTo(hp, 1);

  clock.setTime(305);
  clock.setHealth(1);

  clock.setTime(315);
  assertHealthEqualTo(hp, 1);

  clock.setTime(365);
  assertHealthEqualTo(hp, 1);

  clock.setTime(395);
  assertHealthEqualTo(hp, 1);

  clock.setTime(425);
  assertHealthNotEqualTo(hp, 1);
});

test('TestHealthDrainDuringMaximalBreak：break 本身恰好卡在物件边界(300,400)上', () => {
  const hp = makeDrainProcessor(0, 2000, [{ startTime: 300, endTime: 400 }]);
  const clock = makeClock(hp);

  clock.setTime(285);
  clock.setHealth(1);

  clock.setTime(295);
  assertHealthNotEqualTo(hp, 1);

  clock.setTime(305);
  clock.setHealth(1);

  clock.setTime(395);
  assertHealthEqualTo(hp, 1);

  clock.setTime(425);
  assertHealthNotEqualTo(hp, 1);
});

test('TestHealthNotDrainedAfterGameplayEnd：gameplayEndTime 之后完全不掉血', () => {
  const hp = makeDrainProcessor(1000, 2000);
  const clock = makeClock(hp);
  clock.setTime(2001); // 最后一个物件（2000）之后
  clock.setHealth(1); // 复位健康值,让后续断言只看这一段

  clock.setTime(2100);
  assertHealthEqualTo(hp, 1);
  clock.setTime(3000);
  assertHealthEqualTo(hp, 1);
});

test('TestHealthDrainedDuringGameplay：游玩期间正常掉血——M14（去掉 noDrain 短路）不影响这条,但下面几条会漏', () => {
  const hp = makeDrainProcessor(0, 1000);
  const clock = makeClock(hp);
  clock.setTime(500);
  assertHealthNotEqualTo(hp, 1);
});

test('TestHealthGainedAfterRewind：倒放（previousTimeMs > currentTimeMs）自然回血，精确复原到 1', () => {
  const hp = makeDrainProcessor(0, 1000);
  const clock = makeClock(hp);
  clock.setTime(500);
  clock.setTime(0);
  assertHealthEqualTo(hp, 1);
});

// ---------------------------------------------------------------------------------------------
// 26b-fix 号（票面第 2/3 条）：`updateDrain()` 的历史日志——`popDrainLogAbove`/
// `restoreHealthAbsolute`/`getLastDrainLogAtMs`，供 `mergeRevertSteps` 精确回退消费。
// M14（去掉 noDrain 短路）在这里直接暴露：不短路会让 noDrain 区间内的 `updateDrain` 调用真的
// 改变健康值，日志里记的 `healthBefore` 就会跟"重放到同一时刻"的真实历史对不上。
// ---------------------------------------------------------------------------------------------

test('popDrainLogAbove()：回放到任意历史点得到的健康值,与"只调用到那一步"完全一致', () => {
  const hp = makeDrainProcessor(0, 2000, [{ startTime: 300, endTime: 400 }]);
  const clock = makeClock(hp);
  const steps = [100, 200, 300, 350, 500, 700, 1000];
  for (const t of steps) clock.setTime(t);
  const healthAtT = hp.health;

  // "只调用到 500" 的独立实例——期望值。
  const reference = makeDrainProcessor(0, 2000, [{ startTime: 300, endTime: 400 }]);
  const refClock = makeClock(reference);
  for (const t of steps) {
    if (t > 500) break;
    refClock.setTime(t);
  }

  const popped = hp.popDrainLogAbove(500);
  assert.ok(popped.length >= 2, `应该弹出 700/1000 两步，实际 ${popped.length}`);
  // 弹出的最后一条（=时间上最早的一条,LIFO 意义下最后处理）决定回退后的健康值。
  hp.restoreHealthAbsolute(popped[popped.length - 1]!.healthBefore);
  assertHealthEqualTo(hp, reference.health, `回退到 500 后 health=${hp.health}，期望 ${reference.health}`);
  assert.notEqual(hp.health, healthAtT, '前置条件：回退确实改变了健康值（否则本测试没有测到目标场景）');

  // 日志里剩下的最新记录正好是 500 本身（`clock.setTime(500)` 那一步没有被弹出，因为它的
  // `atMs` 不严格大于 500）——用它补最后一小步（零长度）验证幂等，结果不变。
  const lastAtMs = hp.getLastDrainLogAtMs();
  assert.equal(lastAtMs, 500);
  hp.updateDrain(lastAtMs!, 500);
  assertHealthEqualTo(hp, reference.health);
});

test('M14 直接靶子：`updateDrain` 若不短路 noDrain 区间,break 期间的健康快照会被污染', () => {
  const hp = makeDrainProcessor(0, 2000, [{ startTime: 300, endTime: 400 }]);
  const clock = makeClock(hp);
  clock.setTime(295);
  clock.setHealth(1);
  clock.setTime(350); // 落在 noDrain 区间内
  assertHealthEqualTo(hp, 1, '正确实现：noDrain 区间内不掉血');
});

// 26c 号票：M17 变异守护——`gameplayEndTime` 必须取"起始时间最大的顶层物件"的 `endTimeMs`，
// 不是"所有顶层物件里最晚的 endTimeMs"（票面第 7 条，见 `applyBeatmap` 头注释）。opus 核实方
// 证明此前没有会红的测试（改回"所有物件 endTime 最大值"后 159/159 全绿）——用一个开始早、结束
// 晚的物件（长转盘）+ 一个开始更晚但结束更早的物件（圆圈）区分两种取法：正确实现下
// `gameplayEndTime` 应该等于圆圈的 `endTimeMs`（更早），`updateDrain` 的两端钳位上界因此更紧，
// 圆圈结束之后不应该再继续掉血；错误实现会一直算到转盘的 `endTimeMs`（更晚）。
test('M17 直接靶子：gameplayEndTime 取"起始时间最大的物件"的 endTime，不是"所有物件 endTime 的最大值"', () => {
  const hp = new DrainingHealthProcessor(0);
  // 转盘：start=0, end=5000（开始早、结束晚）；圆圈：start=1000, end=2000（开始晚、结束早）。
  hp.applyBeatmap(
    [
      { maxResult: HitResult.Great, endTimeMs: 5000 },
      { maxResult: HitResult.Great, endTimeMs: 2000 },
    ],
    {
      hpSetting: 8,
      topLevelObjects: [
        { startTimeMs: 0, endTimeMs: 5000 },
        { startTimeMs: 1000, endTimeMs: 2000 },
      ],
    },
  );
  const clock = makeClock(hp);
  clock.setTime(0);
  clock.setHealth(1);
  clock.setTime(2000); // 到达"起始时间最大的物件"（圆圈）的结束时间
  const healthAt2000 = hp.health;
  clock.setTime(3500); // 正确实现：gameplayEndTime=2000，两端钳位后不应该再继续掉血
  assertHealthEqualTo(hp, healthAt2000, `gameplayEndTime 应该钉在 2000（圆圈的 endTime），3500 时刻不应该继续掉血；实际 health=${hp.health}`);
});
