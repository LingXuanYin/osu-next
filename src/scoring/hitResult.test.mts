// 判定语义真值表：逐字移植自官方 osu.Game.Tests/Rulesets/Scoring/ScoreProcessorTest.cs 的
// TestAffectsCombo / TestAffectsAccuracy / TestIsBonus / TestIsHit / TestIsScorable / TestMinResults
// 六张参数化真值表（pinned-b11b274d，MIT，零夹具）。19 号票验收面第 3 行：16 枚举 × 6 表 ≈ 96 条，
// 精确匹配、必须、超差阻塞。
//
// 注：官方真值表本身分布在 ScoreProcessorTest.cs 而不是看起来更应景的 HitResultTest.cs——
// 后者只测 ValidateHitResultPair 的合法配对，不是逐值真值表，故本文件不照搬它。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HitResult,
  affectsCombo,
  affectsAccuracy,
  isBonus,
  isHit,
  isScorable,
  defaultMinResultFor,
} from './hitResult.ts';

// TestAffectsCombo
test('affectsCombo：16 值真值表', () => {
  const cases: [HitResult, boolean][] = [
    [HitResult.None, false],
    [HitResult.IgnoreMiss, false],
    [HitResult.IgnoreHit, false],
    [HitResult.Miss, true],
    [HitResult.Meh, true],
    [HitResult.Ok, true],
    [HitResult.Good, true],
    [HitResult.Great, true],
    [HitResult.Perfect, true],
    [HitResult.SmallTickMiss, false],
    [HitResult.SmallTickHit, false],
    [HitResult.LargeTickMiss, true],
    [HitResult.LargeTickHit, true],
    [HitResult.SliderTailHit, true],
    [HitResult.SmallBonus, false],
    [HitResult.LargeBonus, false],
  ];
  for (const [result, expected] of cases) {
    assert.equal(affectsCombo(result), expected, `affectsCombo(${result})`);
  }
});

// TestAffectsAccuracy
test('affectsAccuracy：16 值真值表', () => {
  const cases: [HitResult, boolean][] = [
    [HitResult.None, false],
    [HitResult.IgnoreMiss, false],
    [HitResult.IgnoreHit, false],
    [HitResult.Miss, true],
    [HitResult.Meh, true],
    [HitResult.Ok, true],
    [HitResult.Good, true],
    [HitResult.Great, true],
    [HitResult.Perfect, true],
    [HitResult.SmallTickMiss, true],
    [HitResult.SmallTickHit, true],
    [HitResult.LargeTickMiss, true],
    [HitResult.LargeTickHit, true],
    [HitResult.SliderTailHit, true],
    [HitResult.SmallBonus, false],
    [HitResult.LargeBonus, false],
  ];
  for (const [result, expected] of cases) {
    assert.equal(affectsAccuracy(result), expected, `affectsAccuracy(${result})`);
  }
});

// TestIsBonus
test('isBonus：16 值真值表', () => {
  const cases: [HitResult, boolean][] = [
    [HitResult.None, false],
    [HitResult.IgnoreMiss, false],
    [HitResult.IgnoreHit, false],
    [HitResult.Miss, false],
    [HitResult.Meh, false],
    [HitResult.Ok, false],
    [HitResult.Good, false],
    [HitResult.Great, false],
    [HitResult.Perfect, false],
    [HitResult.SmallTickMiss, false],
    [HitResult.SmallTickHit, false],
    [HitResult.LargeTickMiss, false],
    [HitResult.LargeTickHit, false],
    [HitResult.SliderTailHit, false],
    [HitResult.SmallBonus, true],
    [HitResult.LargeBonus, true],
  ];
  for (const [result, expected] of cases) {
    assert.equal(isBonus(result), expected, `isBonus(${result})`);
  }
});

// TestIsHit
test('isHit：16 值真值表', () => {
  const cases: [HitResult, boolean][] = [
    [HitResult.None, false],
    [HitResult.IgnoreMiss, false],
    [HitResult.IgnoreHit, true],
    [HitResult.Miss, false],
    [HitResult.Meh, true],
    [HitResult.Ok, true],
    [HitResult.Good, true],
    [HitResult.Great, true],
    [HitResult.Perfect, true],
    [HitResult.SmallTickMiss, false],
    [HitResult.SmallTickHit, true],
    [HitResult.LargeTickMiss, false],
    [HitResult.LargeTickHit, true],
    [HitResult.SliderTailHit, true],
    [HitResult.SmallBonus, true],
    [HitResult.LargeBonus, true],
  ];
  for (const [result, expected] of cases) {
    assert.equal(isHit(result), expected, `isHit(${result})`);
  }
});

// TestIsScorable
test('isScorable：16 值真值表', () => {
  const cases: [HitResult, boolean][] = [
    [HitResult.None, false],
    [HitResult.IgnoreMiss, false],
    [HitResult.IgnoreHit, false],
    [HitResult.Miss, true],
    [HitResult.Meh, true],
    [HitResult.Ok, true],
    [HitResult.Good, true],
    [HitResult.Great, true],
    [HitResult.Perfect, true],
    [HitResult.SmallTickMiss, true],
    [HitResult.SmallTickHit, true],
    [HitResult.LargeTickMiss, true],
    [HitResult.LargeTickHit, true],
    [HitResult.SliderTailHit, true],
    [HitResult.SmallBonus, true],
    [HitResult.LargeBonus, true],
  ];
  for (const [result, expected] of cases) {
    assert.equal(isScorable(result), expected, `isScorable(${result})`);
  }
});

// TestMinResults：11 条（官方只对这些 MaxResult 断言了默认 MinResult，其余沿用"default: Miss"分支）
test('defaultMinResultFor：11 条真值表', () => {
  const cases: [HitResult, HitResult][] = [
    [HitResult.IgnoreHit, HitResult.IgnoreMiss],
    [HitResult.Meh, HitResult.Miss],
    [HitResult.Ok, HitResult.Miss],
    [HitResult.Good, HitResult.Miss],
    [HitResult.Great, HitResult.Miss],
    [HitResult.Perfect, HitResult.Miss],
    [HitResult.SmallTickHit, HitResult.SmallTickMiss],
    [HitResult.LargeTickHit, HitResult.LargeTickMiss],
    [HitResult.SliderTailHit, HitResult.IgnoreMiss],
    [HitResult.SmallBonus, HitResult.IgnoreMiss],
    [HitResult.LargeBonus, HitResult.IgnoreMiss],
  ];
  for (const [maxResult, expectedMinResult] of cases) {
    assert.equal(defaultMinResultFor(maxResult), expectedMinResult, `defaultMinResultFor(${maxResult})`);
  }
});

// 特殊值：TestComboBreak / TestLegacyComboIncrease（非参数化，官方逐方法断言）
test('ComboBreak：IsScorable=true，AffectsAccuracy=false，AffectsCombo=true 但不算命中', () => {
  assert.equal(isScorable(HitResult.ComboBreak), true);
  assert.equal(affectsAccuracy(HitResult.ComboBreak), false);
  assert.equal(affectsCombo(HitResult.ComboBreak), true);
  assert.equal(isHit(HitResult.ComboBreak), false);
  assert.equal(isBonus(HitResult.ComboBreak), false);
});

test('SliderTailHit：IsScorable=true 且 AffectsAccuracy 对 MaxResult 恒真', () => {
  assert.equal(isScorable(HitResult.SliderTailHit), true);
  assert.equal(affectsAccuracy(HitResult.SliderTailHit), true);
  assert.equal(affectsCombo(HitResult.SliderTailHit), true);
  assert.equal(isHit(HitResult.SliderTailHit), true);
});
