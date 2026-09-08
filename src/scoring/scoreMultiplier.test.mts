// 逐字移植自官方 osu.Game.Tests/Rulesets/Scoring/ScoreMultiplierCalculatorTest.cs 的全部 6 个测试
// 方法，以及 osu.Game/Tests/Rulesets/RulesetScoreMultiplierTest.cs 的 TestDefaultMultiplierIsOne
// （pinned-b11b274d，MIT，零夹具）。这批测试针对引擎本身（`Single`/`Combination`/`CalculateFor`
// 的注册与求值语义），用官方测试里同款的三个玩具 mod（EZ/DC/HR）验证，不需要真实的 mod 目录——
// 四模式的真实倍率表验收在 modScoreMultiplier.test.mts。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScoreMultiplierCalculator, type ScoreMultiplierContext, type ModLike } from './scoreMultiplier.ts';

const DEFAULT_DIFFICULTY = { circleSize: 5, approachRate: 5, overallDifficulty: 5, drainRate: 5 };

/** 逐字移植官方 `ScoreMultiplierCalculatorTest.TestScoreMultiplierCalculator`。 */
class TestScoreMultiplierCalculator extends ScoreMultiplierCalculator {
  constructor(context: ScoreMultiplierContext) {
    super(context);
    this.single('EZ', (_mod) => (context.difficultyWithoutMods.approachRate === 0 ? 0.1 : 0.15));
    this.single('DC', (mod) => (1 + (Number(mod.settings?.speedChange) || 0)) / 4);
    this.single('HR', (_mod) => (context.score?.clientVersion === '2024.123.0' ? 1.2 : 1.4));
    this.combination(['EZ', 'DC'], (_mods) => 0.003);
  }
}

function ez(): ModLike {
  return { acronym: 'EZ' };
}
function dc(speedChange: number): ModLike {
  return { acronym: 'DC', settings: { speedChange } };
}
function hr(): ModLike {
  return { acronym: 'HR' };
}

test('TestFlatMultiplier：无设置依赖的单一 mod 倍率', () => {
  const calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([ez()]), 0.15);
});

test('TestSettingDependentMultiplier：倍率读取 mod 自身设置', () => {
  const calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([dc(0.6)]), 0.4);
});

test('TestScoreDependentMultiplier：倍率读取 ScoreMultiplierContext.score', () => {
  let calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([hr()]), 1.4);

  calc = new TestScoreMultiplierCalculator({
    difficultyWithoutMods: DEFAULT_DIFFICULTY,
    score: { clientVersion: '2024.123.0' },
  });
  assert.equal(calc.calculateFor([hr()]), 1.2);
});

test('TestDifficultyDependentMultiplier：倍率读取 ScoreMultiplierContext.difficultyWithoutMods', () => {
  let calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([ez()]), 0.15);

  calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: { ...DEFAULT_DIFFICULTY, approachRate: 0 } });
  assert.equal(calc.calculateFor([ez()]), 0.1);
});

test('TestCombinationMultiplier：组合倍率整体替代两个单项', () => {
  const calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([ez(), dc(0.75)]), 0.003);
});

test('TestCombinationAndFlatMultipliers：组合倍率与未参与组合的单项各自相乘', () => {
  const calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([dc(0.75), hr(), ez()]), 0.003 * 1.4);
});

// RulesetScoreMultiplierTest.TestDefaultMultiplierIsOne：空 mod 列表恒返回 1（对任意注册表都成立，
// 不需要针对四个具体 ruleset 各测一遍——引擎在 `mods.length===0` 处提前返回，与注册了什么无关）。
test('TestDefaultMultiplierIsOne：空 mod 数组的倍率恒为 1', () => {
  const calc = new TestScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY });
  assert.equal(calc.calculateFor([]), 1);
});
