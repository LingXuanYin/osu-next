// 逐字移植自官方 osu.Game.Tests/Rulesets/Scoring/ScoreProcessorTest.cs 的
// TestSingleOsuHit / TestFourVariousResultsOneMiss（只保留 Standardised 一侧，19 号票已裁定
// Classic 计分半部分不适用）、osu.Game.Rulesets.Taiko.Tests/TaikoScoreProcessorTest.cs 的
// TestInaccurateHitScore（453745）、osu.Game.Rulesets.Mania.Tests/ManiaScoreProcessorTest.cs 的
// TestRanks（实际逐行数出来是 13 条，票面估计的"12 条"比官方文件少 1 行）。
// pinned-b11b274d，MIT，全部零夹具、纯代码构造。
//
// 与官方计数不完全对应之处（如实记录，不为了凑数字）：官方 TestSingleOsuHit/TestFourVariousResultsOneMiss
// 各有 6/26 条 TestCase（Standardised+Classic 各半），本文件只port Standardised 一侧，
// 得到 3+13=16 条，而不是票面估计的 "6+22=28"——票面数字是验收面清单写作时的估计值，
// 与逐条核对后的实际官方文件不完全一致，此处以实际官方源码为准。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HitResult, defaultMinResultFor } from './hitResult.ts';
import { createJudgementResult, type JudgementDescriptor } from './judgementResult.ts';
import { ScoreProcessor, TaikoScoreProcessor, CatchScoreProcessor, BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS, accuracyCutoffsForMode } from './scoreProcessor.ts';
import { ScoreRank, adjustRankForSilverMods } from './rank.ts';
import { ManiaScoreProcessor } from './scoreProcessor.ts';

// --- TestSingleOsuHit（Standardised 3 条） ---

test('TestSingleOsuHit：单物件命中，Standardised 分数', () => {
  const cases: [HitResult, number][] = [
    [HitResult.Meh, 83_398],
    [HitResult.Ok, 168_724],
    [HitResult.Great, 1_000_000],
  ];

  for (const [hitResult, expectedScore] of cases) {
    const sp = new ScoreProcessor();
    sp.applyBeatmap([{ maxResult: HitResult.Great, hitObject: {} }]);

    const result = createJudgementResult({ type: hitResult, maxResult: HitResult.Great, hitObject: {} });
    sp.applyResult(result);

    assert.ok(
      Math.abs(sp.totalScore - expectedScore) <= 0.5,
      `hitResult=${hitResult}: 期望 ${expectedScore}，实得 ${sp.totalScore}`,
    );
  }
});

// --- TestFourVariousResultsOneMiss（Standardised 13 条） ---
// 4 个物件的 maxResult 都是同一个 `maxResult` 参数；第 3 个物件（index 2）故意打成
// `defaultMinResultFor(hitResult)`（把 hitResult 当成一个假想的 MaxResult 去查默认 MinResult），
// 其余 3 个都打成 `hitResult`——逐字对应官方 `new TestJudgement(hitResult).MinResult`。

test('TestFourVariousResultsOneMiss：四物件各判定档次的分数记账', () => {
  const cases: [HitResult, HitResult, number][] = [
    [HitResult.Miss, HitResult.Great, 0],
    [HitResult.Meh, HitResult.Great, 34_734],
    [HitResult.Ok, HitResult.Great, 69_925],
    [HitResult.Good, HitResult.Perfect, 154_499],
    [HitResult.Great, HitResult.Great, 326_963],
    [HitResult.Perfect, HitResult.Perfect, 326_963],
    [HitResult.SmallTickMiss, HitResult.SmallTickHit, 0],
    [HitResult.SmallTickHit, HitResult.SmallTickHit, 493_652],
    [HitResult.LargeTickMiss, HitResult.LargeTickHit, 0],
    [HitResult.LargeTickHit, HitResult.LargeTickHit, 326_963],
    [HitResult.SliderTailHit, HitResult.SliderTailHit, 371_627],
    [HitResult.SmallBonus, HitResult.SmallBonus, 1_000_030],
    [HitResult.LargeBonus, HitResult.LargeBonus, 1_000_150],
  ];

  for (const [hitResult, maxResult, expectedScore] of cases) {
    const minResult = defaultMinResultFor(hitResult);

    const sp = new ScoreProcessor();
    const descriptors = Array.from({ length: 4 }, () => ({ maxResult, hitObject: {} }));
    sp.applyBeatmap(descriptors);

    for (let i = 0; i < 4; i++) {
      const type = i === 2 ? minResult : hitResult;
      const result = createJudgementResult({ type, maxResult, hitObject: {} });
      sp.applyResult(result);
    }

    assert.ok(
      Math.abs(sp.totalScore - expectedScore) <= 0.5,
      `hitResult=${hitResult} maxResult=${maxResult}: 期望 ${expectedScore}，实得 ${sp.totalScore}`,
    );
  }
});

// --- taiko TaikoScoreProcessorTest.TestInaccurateHitScore（453745，零夹具） ---

test('taiko TestInaccurateHitScore：两物件 Great+Ok，总分 453745，准确率 0.75', () => {
  const sp = new TaikoScoreProcessor();
  sp.applyBeatmap([
    { maxResult: HitResult.Great, hitObject: {} },
    { maxResult: HitResult.Great, hitObject: {} },
  ]);

  sp.applyResult(createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, hitObject: {} }));
  sp.applyResult(createJudgementResult({ type: HitResult.Ok, maxResult: HitResult.Great, hitObject: {} }));

  assert.equal(sp.totalScore, 453_745);
  assert.ok(Math.abs(sp.accuracy - 0.75) < 0.0001);
});

// --- mania ManiaScoreProcessorTest.TestRanks（12 条，零夹具） ---

test('mania TestRanks：SS 边界（全场 Perfect/Great 才保持 X，混入任何 Good/Ok/Meh/Miss 降为 S）', () => {
  const cases: [ScoreRank, number, HitResult[]][] = [
    [ScoreRank.X, 1, [HitResult.Perfect]],
    [ScoreRank.X, 0.99, [HitResult.Great]],
    [ScoreRank.D, 0.1, [HitResult.Great]],
    [ScoreRank.X, 0.99, [HitResult.Perfect, HitResult.Great]],
    [ScoreRank.X, 0.99, [HitResult.Great, HitResult.Great]],
    [ScoreRank.S, 0.99, [HitResult.Perfect, HitResult.Good]],
    [ScoreRank.S, 0.99, [HitResult.Perfect, HitResult.Ok]],
    [ScoreRank.S, 0.99, [HitResult.Perfect, HitResult.Meh]],
    [ScoreRank.S, 0.99, [HitResult.Perfect, HitResult.Miss]],
    [ScoreRank.S, 0.99, [HitResult.Great, HitResult.Good]],
    [ScoreRank.S, 0.99, [HitResult.Great, HitResult.Ok]],
    [ScoreRank.S, 0.99, [HitResult.Great, HitResult.Meh]],
  ];

  for (const [expected, accuracy, results] of cases) {
    const sp = new ManiaScoreProcessor();
    const counts = new Map<HitResult, number>();
    for (const r of results) counts.set(r, (counts.get(r) ?? 0) + 1);

    assert.equal(
      sp.rankFromScore(accuracy, counts),
      expected,
      `accuracy=${accuracy} results=${results.join(',')}`,
    );
  }
});

test('mania TestRanks 第 13 条（Great+Miss 混入，S 而非 X）', () => {
  const sp = new ManiaScoreProcessor();
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 1],
    [HitResult.Miss, 1],
  ]);
  assert.equal(sp.rankFromScore(0.99, counts), ScoreRank.S);
});

// --- 剩余的 ScoreProcessorTest.cs 用例（apply/revert 对称性、评级、ComboBreak、mod 倍率等） ---

test('TestEmptyBeatmap：空谱面总分恒为 0', () => {
  const sp = new ScoreProcessor();
  sp.applyBeatmap([]);
  assert.equal(sp.totalScore, 0);
});

test('TestComboBreak：ComboBreak 立即清零连击但不影响准确率，且计入 ALL_TYPES', () => {
  const sp = new ScoreProcessor();
  // 物件 0：普通 Great；物件 1：IgnoreHit（maxResult），实际打成 ComboBreak（不影响准确率分母）。
  sp.applyBeatmap([
    { maxResult: HitResult.Great, hitObject: {} },
    { maxResult: HitResult.IgnoreHit, hitObject: {} },
  ]);

  sp.applyResult(createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, hitObject: {} }));
  assert.equal(sp.combo, 1);
  assert.equal(sp.accuracy, 1);

  sp.applyResult(createJudgementResult({ type: HitResult.ComboBreak, maxResult: HitResult.IgnoreHit, hitObject: {} }));
  assert.equal(sp.combo, 0);
  assert.equal(sp.accuracy, 1);
});

test('TestAccuracyWhenNearPerfect：1000 物件中 1 个 Miss，准确率 = 999/1000', () => {
  const countJudgements = 1000;
  const descriptors: JudgementDescriptor[] = Array.from({ length: countJudgements }, () => ({
    maxResult: HitResult.Great,
    hitObject: {},
  }));

  const sp = new ScoreProcessor();
  sp.applyBeatmap(descriptors);

  for (let i = 0; i < countJudgements; i++) {
    const type = i === 0 ? HitResult.Miss : HitResult.Great;
    sp.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, hitObject: {} }));
  }

  const expected = (countJudgements - 1) / countJudgements;
  assert.notEqual(sp.accuracy, 0);
  assert.notEqual(sp.accuracy, 1);
  assert.ok(Math.abs(sp.accuracy - expected) < 1e-6, `accuracy=${sp.accuracy}`);
});

// TestAccuracyUpdateFromIgnoreMiss：IgnoreMiss 不计入 currentBaseScore（affectsAccuracy=false），
// 但物件的 maxResult 已经在 applyBeatmap 模拟阶段计入分母，所以命中 IgnoreMiss 后准确率必然 < 1。
test('TestAccuracyUpdateFromIgnoreMiss：IgnoreMiss 之后准确率不为 1（Great/LargeTickHit 两档）', () => {
  for (const maxResult of [HitResult.Great, HitResult.LargeTickHit]) {
    const sp = new ScoreProcessor();
    sp.applyBeatmap([{ maxResult, hitObject: {} }]);

    const result = createJudgementResult({ type: HitResult.IgnoreMiss, maxResult, hitObject: {} });
    sp.applyResult(result);

    assert.notEqual(sp.accuracy, 1, `maxResult=${maxResult}`);
  }
});

test('TestNormalGrades：空谱面 X，准确率 0.99 降为 S', () => {
  const sp = new ScoreProcessor();
  sp.applyBeatmap([]);
  assert.equal(sp.getRank(), ScoreRank.X);

  sp.accuracy = 0.99;
  assert.equal(sp.getRank(), ScoreRank.S);
});

test('TestSilverGrades：HD 把 X/S 升级为 XH/SH（Q31 银色评级钩子）', () => {
  const sp = new ScoreProcessor();
  sp.applyBeatmap([]);
  assert.equal(adjustRankForSilverMods(sp.getRank(), true), ScoreRank.XH);

  sp.accuracy = 0.99;
  assert.equal(adjustRankForSilverMods(sp.getRank(), true), ScoreRank.SH);
});

// TestSilverGradesModsAppliedFirst：官方验证"先设 mods 再 ApplyBeatmap"与"先 ApplyBeatmap 再设
// mods"结果一致——在本移植里 `adjustRankForSilverMods` 是纯函数、不读取 ScoreProcessor 的任何内部
// 状态，这条"顺序无关性"在类型层面就成立，与 TestSilverGrades 是同一件事，不重复列一条断言相同的测试。

test('TestComboAccounting：apply 40 步后 combo/highestCombo 正确，reverse 顺序 revert 回零', () => {
  const descriptors: JudgementDescriptor[] = Array.from({ length: 40 }, () => ({
    maxResult: HitResult.Perfect,
    hitObject: {},
  }));

  const sp = new ScoreProcessor();
  sp.applyBeatmap(descriptors);

  const results = descriptors.map((_, i) =>
    createJudgementResult({
      type: i === 25 ? HitResult.Miss : HitResult.Perfect,
      maxResult: HitResult.Perfect,
      hitObject: {},
    }),
  );

  for (let i = 0; i < 25; i++) {
    sp.applyResult(results[i]!);
    assert.equal(sp.combo, i + 1);
  }

  sp.applyResult(results[25]!);
  assert.equal(sp.combo, 0);

  for (let i = 26; i < 40; i++) {
    sp.applyResult(results[i]!);
    assert.equal(sp.combo, i - 25);
  }

  assert.equal(sp.maximumResultCounts.get(HitResult.Perfect), 40);
  assert.equal(sp.combo, 14);
  assert.equal(sp.highestCombo, 25);

  for (let i = results.length - 1; i >= 0; i--) sp.revertResult(results[i]!);

  assert.equal(sp.combo, 0);
  assert.equal(sp.highestCombo, 0);
});

test('TestComboAccounting(shuffleResults=true)：乱序 revert 全部结果后 combo/highestCombo 仍归零', () => {
  const descriptors: JudgementDescriptor[] = Array.from({ length: 40 }, () => ({
    maxResult: HitResult.Perfect,
    hitObject: {},
  }));

  const sp = new ScoreProcessor();
  sp.applyBeatmap(descriptors);

  const results = descriptors.map((_, i) =>
    createJudgementResult({
      type: i === 25 ? HitResult.Miss : HitResult.Perfect,
      maxResult: HitResult.Perfect,
      hitObject: {},
    }),
  );

  for (const r of results) sp.applyResult(r);
  assert.equal(sp.combo, 14);
  assert.equal(sp.highestCombo, 25);

  // 官方用 `new Random(20250519)` 打乱 revert 顺序；这里用固定种子 LCG 复刻"乱序但可复现"这个
  // 性质本身（不需要与 C# 的具体随机序列位对位一致——测的是"任意撤销顺序都能归零"这个性质）。
  let seed = 20250519;
  const nextRandom = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const shuffled = [...results];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }

  for (const r of shuffled) sp.revertResult(r);

  assert.equal(sp.combo, 0);
  assert.equal(sp.highestCombo, 0);
});

test('TestScoreMultiplier：mod 倍率接入 maximumTotalScore 与 totalScore（HR 1.1x）', () => {
  const sp = new ScoreProcessor();
  sp.setScoreMultiplier(1.1);
  sp.applyBeatmap([{ maxResult: HitResult.Great, hitObject: {} }]);

  const result = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, hitObject: {} });
  sp.applyResult(result);

  assert.ok(Math.abs(sp.maximumTotalScore - 1_000_000 * 1.1) <= 0.5, `maximumTotalScore=${sp.maximumTotalScore}`);
  assert.ok(Math.abs(sp.totalScore - 1_000_000 * 1.1) <= 0.5, `totalScore=${sp.totalScore}`);
});

// --- 11 号票自建：apply/revert 对称性回归（Q12 架构要求，非官方数值验收面）---
// "回退 N 步后的状态等于只应用前 (总数-N) 步的状态"——这是 seek 场景正确性的地基本身，
// spec 2.6 明确要求"必须存在"。种子固定的 LCG 生成判定序列，保证失败时可复现。

function lcgSeeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

test('apply/revert 对称性（Q12 自建回归）：ScoreProcessor 回退 N 步 == 只应用前 (总数-N) 步', () => {
  const total = 30;
  const revertSteps = 12;
  const rand = lcgSeeded(42);

  const descriptors: JudgementDescriptor[] = Array.from({ length: total }, () => ({
    maxResult: HitResult.Great,
    hitObject: {},
  }));
  const types: HitResult[] = descriptors.map(() => (rand() < 0.7 ? HitResult.Great : defaultMinResultFor(HitResult.Great)));

  const full = new ScoreProcessor();
  full.applyBeatmap(descriptors);
  const results = types.map((type) => createJudgementResult({ type, maxResult: HitResult.Great, hitObject: {} }));
  for (const r of results) full.applyResult(r);
  for (let i = 0; i < revertSteps; i++) full.revertResult(results[results.length - 1 - i]!);

  const partial = new ScoreProcessor();
  partial.applyBeatmap(descriptors);
  for (const type of types.slice(0, total - revertSteps)) {
    partial.applyResult(createJudgementResult({ type, maxResult: HitResult.Great, hitObject: {} }));
  }

  assert.equal(full.combo, partial.combo);
  assert.equal(full.highestCombo, partial.highestCombo);
  assert.equal(full.accuracy, partial.accuracy);
  assert.equal(full.totalScore, partial.totalScore);
  assert.deepEqual(
    [...full.scoreResultCounts.entries()].sort(),
    [...partial.scoreResultCounts.entries()].sort(),
  );
});

// --- 截断准确率按模式取（46g 裁定 2）：官方 AccuracyCutoffFromRank，基类一份、catch 覆写一份 ---

test('截断常数：基类与官方 ScoreProcessor.cs:34-39 一致；catch 与官方 CatchScoreProcessor.cs:14-19 一致', () => {
  assert.deepEqual(BASE_ACCURACY_CUTOFFS, { x: 1, s: 0.95, a: 0.9, b: 0.8, c: 0.7, d: 0 });
  assert.deepEqual(CATCH_ACCURACY_CUTOFFS, { x: 1, s: 0.98, a: 0.94, b: 0.9, c: 0.85, d: 0 });
});

test('accuracyCutoffsForMode：catch 取 catch 的截断，其余模式取基类的', () => {
  assert.equal(accuracyCutoffsForMode('catch'), CATCH_ACCURACY_CUTOFFS);
  assert.equal(accuracyCutoffsForMode('osu'), BASE_ACCURACY_CUTOFFS);
  assert.equal(accuracyCutoffsForMode('taiko'), BASE_ACCURACY_CUTOFFS);
  assert.equal(accuracyCutoffsForMode('mania'), BASE_ACCURACY_CUTOFFS);
  assert.equal(accuracyCutoffsForMode(undefined), BASE_ACCURACY_CUTOFFS);
});

test('处理器的 accuracyCutoffs() 与模式函数给出同一份常数（结算页只拿模式，处理器的 rank 也必须一致）', () => {
  assert.equal(new ScoreProcessor().accuracyCutoffs(), accuracyCutoffsForMode('osu'));
  assert.equal(new CatchScoreProcessor().accuracyCutoffs(), accuracyCutoffsForMode('catch'));
});

test('rankFromScore 用同一份截断：基类在 0.95 给 S、catch 在 0.95 给 A（catch 的 S 线是 0.98）', () => {
  const counts = new Map<HitResult, number>();
  const base = new ScoreProcessor();
  const catchSp = new CatchScoreProcessor();
  assert.equal(base.rankFromScore(0.95, counts), ScoreRank.S);
  assert.equal(catchSp.rankFromScore(0.95, counts), ScoreRank.A);
  assert.equal(catchSp.rankFromScore(0.98, counts), ScoreRank.S);
  assert.equal(catchSp.rankFromScore(0.9499, counts), ScoreRank.A);
  assert.equal(catchSp.rankFromScore(0.9399, counts), ScoreRank.B);
  assert.equal(catchSp.rankFromScore(0.85, counts), ScoreRank.C);
  assert.equal(catchSp.rankFromScore(0.8499, counts), ScoreRank.D);
  assert.equal(catchSp.rankFromScore(1, counts), ScoreRank.X);
});

test('rankFromScore 的每一档边界与截断常数一致（基类与 catch 各跑一遍，常数只写一次）', () => {
  const counts = new Map<HitResult, number>();
  for (const [sp, c] of [
    [new ScoreProcessor(), BASE_ACCURACY_CUTOFFS],
    [new CatchScoreProcessor(), CATCH_ACCURACY_CUTOFFS],
  ] as const) {
    assert.equal(sp.rankFromScore(c.s, counts), ScoreRank.S);
    assert.equal(sp.rankFromScore(c.a, counts), ScoreRank.A);
    assert.equal(sp.rankFromScore(c.b, counts), ScoreRank.B);
    assert.equal(sp.rankFromScore(c.c, counts), ScoreRank.C);
    assert.equal(sp.rankFromScore(c.d, counts), ScoreRank.D);
    assert.equal(sp.rankFromScore(c.s - 1e-9, counts), ScoreRank.A);
  }
});
