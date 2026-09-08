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
import { createJudgementResult } from './judgementResult.ts';
import { ScoreProcessor, TaikoScoreProcessor } from './scoreProcessor.ts';
import { ScoreRank } from './rank.ts';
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
