// 逐字移植自官方四份 *ScoreMultiplierTest.cs 的 `TestMultipliers`/`TestDifficultyAdjust`/
// `TestClassicMultiplierVersioning`/`TestKeyModMultiplierCompatibility`/`VerySmallModMultiplier`
// （pinned-b11b274d，MIT，零夹具）。19 号票验收面第 6 行：四模式 mod 分数倍率全表，机器精度容差。
//
// **只做 current**（见 modScoreMultiplier.ts 文件头）：osu! 的 `TestClassicMultiplierVersioning`
// 官方有 5 条（覆盖 V1/V2 两套历史表切换），本文件只保留与 V2（current）行为一致的 2 条
// （`totalScoreVersion>=30000017` 与 `score===null`）——V1 是 `TotalScoreVersion<30000017` 时才
// 启用的历史表，属于 Q6 排除的 legacy 范畴，未移植。taiko/catch/mania 没有 V1/V2 分裂
// （官方只有一套当前计算器类，`ModClassic`/`ManiaModKey*` 的版本分支是那一套类*内部*的 if，
// 不是另一套 legacy 表），因此这三模式的版本相关测试全部保留、不做删减。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModLike, ScoreMultiplierContext } from './scoreMultiplier.ts';
import {
  OsuScoreMultiplierCalculator,
  TaikoScoreMultiplierCalculator,
  CatchScoreMultiplierCalculator,
  ManiaScoreMultiplierCalculator,
} from './modScoreMultiplier.ts';

const TOL = 1e-9;

/**
 * 官方每个 `[TestCase]` 里 `new SomeMod()`（不带任何设置覆写）与 `new SomeMod { X = { Value = ... } }`
 * 是两种不同构造：前者 `UsesDefaultConfiguration` 恒真，后者只要有一个设置被显式赋值就恒假——
 * 官方逐 mod 逐属性比较当前值与默认值，这里没有真实 Bindable 可比较，改用"是否传了 settings"
 * 做等价近似：本文件里凡是显式传 settings 的用例，传的值本身就与默认值不同（这也是这些用例存在
 * 的意义），近似在这批数据上成立；calculateFor 消费方仍可用第三个参数显式覆盖。
 */
function m(acronym: string, settings?: Record<string, number | boolean>, usesDefaultConfiguration?: boolean): ModLike {
  return { acronym, settings, usesDefaultConfiguration: usesDefaultConfiguration ?? settings === undefined };
}

function expectRow(context: ScoreMultiplierContext, Calc: new (c: ScoreMultiplierContext) => { calculateFor(mods: readonly ModLike[]): number }, cases: readonly [ModLike[], number][]): void {
  const calc = new Calc(context);
  for (const [mods, expected] of cases) {
    const actual = calc.calculateFor(mods);
    assert.ok(
      Math.abs(actual - expected) < TOL,
      `mods=${mods.map((mm) => mm.acronym).join('+')} expected=${expected} actual=${actual}`,
    );
  }
}

const DEFAULT_DIFFICULTY = { circleSize: 5, approachRate: 5, overallDifficulty: 5, drainRate: 5 };
const NO_SCORE_CONTEXT: ScoreMultiplierContext = { difficultyWithoutMods: DEFAULT_DIFFICULTY };

// ===========================================================================
// osu!（OsuScoreMultiplierTest.cs，TestMultipliers 147 条）
// ===========================================================================

test('osu! TestMultipliers：mod 倍率全表（147 条）', () => {
  const cases: [ModLike[], number][] = [
    // --- Difficulty Reduction ---
    [[m('EZ')], 0.8],
    [[m('EZ', { retries: 1 })], 0.8],
    [[m('EZ', { retries: 3 })], 0.7],
    [[m('EZ', { retries: 5 })], 0.5],
    [[m('EZ', { retries: 8 })], 0.4],

    [[m('NF')], 0.5],

    [[m('HT', { speedChange: 0.5 })], 0.2],
    [[m('HT', { speedChange: 0.55 })], 0.27],
    [[m('HT', { speedChange: 0.6 })], 0.34],
    [[m('HT', { speedChange: 0.65 })], 0.41],
    [[m('HT', { speedChange: 0.7 })], 0.48],
    [[m('HT', { speedChange: 0.75 })], 0.55],
    [[m('HT', { speedChange: 0.8 })], 0.62],
    [[m('HT', { speedChange: 0.85 })], 0.69],
    [[m('HT', { speedChange: 0.9 })], 0.76],
    [[m('HT', { speedChange: 0.95 })], 0.83],
    [[m('HT', { speedChange: 0.99 })], 0.83],

    [[m('DC', { speedChange: 0.5 })], 0.2],
    [[m('DC', { speedChange: 0.55 })], 0.27],
    [[m('DC', { speedChange: 0.6 })], 0.34],
    [[m('DC', { speedChange: 0.65 })], 0.41],
    [[m('DC', { speedChange: 0.7 })], 0.48],
    [[m('DC', { speedChange: 0.75 })], 0.55],
    [[m('DC', { speedChange: 0.8 })], 0.62],
    [[m('DC', { speedChange: 0.85 })], 0.69],
    [[m('DC', { speedChange: 0.9 })], 0.76],
    [[m('DC', { speedChange: 0.95 })], 0.83],
    [[m('DC', { speedChange: 0.99 })], 0.83],

    // --- Difficulty Increase ---
    [[m('HR')], 1.09],
    [[m('SD')], 1],
    [[m('PF')], 1],

    [[m('DT', { speedChange: 1.01 })], 1.0],
    [[m('DT', { speedChange: 1.05 })], 1.0],
    [[m('DT', { speedChange: 1.1 })], 1.036],
    [[m('DT', { speedChange: 1.15 })], 1.036],
    [[m('DT', { speedChange: 1.2 })], 1.082],
    [[m('DT', { speedChange: 1.25 })], 1.082],
    [[m('DT', { speedChange: 1.3 })], 1.128],
    [[m('DT', { speedChange: 1.35 })], 1.128],
    [[m('DT', { speedChange: 1.4 })], 1.174],
    [[m('DT', { speedChange: 1.45 })], 1.174],
    [[m('DT', { speedChange: 1.5 })], 1.23],
    [[m('DT', { speedChange: 1.55 })], 1.23],
    [[m('DT', { speedChange: 1.6 })], 1.266],
    [[m('DT', { speedChange: 1.65 })], 1.266],
    [[m('DT', { speedChange: 1.7 })], 1.312],
    [[m('DT', { speedChange: 1.75 })], 1.312],
    [[m('DT', { speedChange: 1.8 })], 1.358],
    [[m('DT', { speedChange: 1.85 })], 1.358],
    [[m('DT', { speedChange: 1.9 })], 1.404],
    [[m('DT', { speedChange: 1.95 })], 1.404],
    [[m('DT', { speedChange: 2.0 })], 1.45],

    [[m('NC', { speedChange: 1.01 })], 1.0],
    [[m('NC', { speedChange: 1.05 })], 1.0],
    [[m('NC', { speedChange: 1.1 })], 1.036],
    [[m('NC', { speedChange: 1.15 })], 1.036],
    [[m('NC', { speedChange: 1.2 })], 1.082],
    [[m('NC', { speedChange: 1.25 })], 1.082],
    [[m('NC', { speedChange: 1.3 })], 1.128],
    [[m('NC', { speedChange: 1.35 })], 1.128],
    [[m('NC', { speedChange: 1.4 })], 1.174],
    [[m('NC', { speedChange: 1.45 })], 1.174],
    [[m('NC', { speedChange: 1.5 })], 1.23],
    [[m('NC', { speedChange: 1.55 })], 1.23],
    [[m('NC', { speedChange: 1.6 })], 1.266],
    [[m('NC', { speedChange: 1.65 })], 1.266],
    [[m('NC', { speedChange: 1.7 })], 1.312],
    [[m('NC', { speedChange: 1.75 })], 1.312],
    [[m('NC', { speedChange: 1.8 })], 1.358],
    [[m('NC', { speedChange: 1.85 })], 1.358],
    [[m('NC', { speedChange: 1.9 })], 1.404],
    [[m('NC', { speedChange: 1.95 })], 1.404],
    [[m('NC', { speedChange: 2.0 })], 1.45],

    [[m('HD')], 1.04],
    [[m('HD', { onlyFadeApproachCircles: true })], 1.02],

    [[m('TC')], 1.02],

    [[m('FL')], 1.2],
    [[m('FL', { sizeMultiplier: 0.5 })], 1.2],
    [[m('FL', { sizeMultiplier: 0.9 })], 1.2],
    [[m('FL', { sizeMultiplier: 1.1 })], 1.18],
    [[m('FL', { sizeMultiplier: 1.5 })], 1.1],
    [[m('FL', { sizeMultiplier: 1.9 })], 1.02],
    [[m('FL', { sizeMultiplier: 2.0 })], 1.02],
    [[m('FL', { comboBasedSize: false })], 1.04],
    [[m('FL', { sizeMultiplier: 1.9, comboBasedSize: false })], 1.004],

    [[m('BL')], 1.24],
    [[m('ST')], 1],
    [[m('AC')], 1],

    // --- Conversion ---
    [[m('TP')], 0.01],
    [[m('DA')], 1],

    [[m('CL')], 0.985],
    [[m('CL', { classicNoteLock: false })], 0.96],

    [[m('RD')], 0.7],
    [[m('MR')], 1],
    [[m('AL')], 1],
    [[m('SG')], 1],

    // --- Automation ---
    [[m('AT')], 1],
    [[m('CN')], 1],
    [[m('RX')], 0.1],
    [[m('AP')], 0.1],
    [[m('SO')], 0.95],

    // --- Fun ---
    [[m('TR')], 1],
    [[m('WG')], 1],
    [[m('SI')], 1],
    [[m('GR')], 1],

    [[m('DF')], 1],
    [[m('DF', { startScale: 5 })], 0.94],

    [[m('WU')], 0.8 * 1 + 0.2 * 1.23],
    [[m('WU', { initialRate: 0.7, finalRate: 1.2 })], 0.8 * 0.48 + 0.2 * 1.082],
    [[m('WU', { initialRate: 0.7, finalRate: 0.9 })], 0.8 * 0.48 + 0.2 * 0.76],
    [[m('WU', { initialRate: 1.1, finalRate: 1.4 })], 0.8 * 1.036 + 0.2 * 1.174],

    [[m('WD')], 0.8 * 0.55 + 0.2 * 1],
    [[m('WD', { initialRate: 1.2, finalRate: 0.7 })], 0.8 * 0.48 + 0.2 * 1.082],
    [[m('WD', { initialRate: 0.9, finalRate: 0.7 })], 0.8 * 0.48 + 0.2 * 0.76],
    [[m('WD', { initialRate: 1.4, finalRate: 1.1 })], 0.8 * 1.036 + 0.2 * 1.174],

    [[m('BR')], 1],
    [[m('AD')], 0.7],
    [[m('MU')], 1],
    [[m('NS')], 1],

    [[m('MG')], 0.4],
    [[m('MG', { attractionStrength: 0.05 })], 0.67],
    [[m('MG', { attractionStrength: 0.2 })], 0.58],
    [[m('MG', { attractionStrength: 0.7 })], 0.28],
    [[m('MG', { attractionStrength: 1 })], 0.1],

    [[m('RP')], 1],
    [[m('AS')], 0.1],
    [[m('FR')], 1],
    [[m('BU')], 1],
    [[m('SY')], 0.99],
    [[m('DP')], 1],
    [[m('BM')], 1],

    // --- System ---
    [[m('TD')], 1],
    [[m('SV2')], 1],

    // --- Combinations ---
    [[m('HD'), m('HR')], 1.04 * 1.09],

    [[m('HD'), m('WG')], 1.02],
    [[m('HD'), m('GR')], 1.02],
    [[m('HD'), m('DF')], 1.02],
    [[m('HD'), m('DF', { startScale: 4 })], 1.02 * 0.96],
    [[m('HD'), m('RP')], 1.02],
    [[m('HD', { onlyFadeApproachCircles: true }), m('RP')], 1],
    [[m('HD'), m('DP')], 1.02],
    [[m('HD'), m('DP'), m('HR')], 1.02 * 1.09],

    [[m('HD'), m('BL')], 1.24],
    [[m('HD'), m('BL'), m('HR')], 1.24 * 1.09],

    [[m('TC'), m('BL')], 1.24],
    [[m('TC'), m('BL'), m('HR')], 1.24 * 1.09],

    [[m('FL'), m('FR')], 1.1],
  ];

  expectRow(NO_SCORE_CONTEXT, OsuScoreMultiplierCalculator, cases);
});

test('osu! TestDifficultyAdjust：CS/AR/OD/HP 偏离量各自 0.05x/0.1 步进（14 条）', () => {
  const difficulty = { circleSize: 3, approachRate: 4, overallDifficulty: 5, drainRate: 6 };
  const context: ScoreMultiplierContext = { difficultyWithoutMods: difficulty };

  const cases: [Partial<Record<'circleSize' | 'approachRate' | 'overallDifficulty' | 'drainRate', number>>, number][] = [
    [{}, 1],
    [{ circleSize: 2.9 }, 0.95],
    [{ circleSize: 3.1 }, 0.95],
    [{ approachRate: 3.9 }, 0.95],
    [{ approachRate: 4.1 }, 0.95],
    [{ overallDifficulty: 4.9 }, 0.95],
    [{ overallDifficulty: 5.1 }, 0.95],
    [{ drainRate: 5.9 }, 0.95],
    [{ drainRate: 6.1 }, 0.95],
    [{ circleSize: 2.9, approachRate: 3.9 }, 0.95 * 0.95],
    [{ circleSize: 2.9, approachRate: 3.9, overallDifficulty: 4.9 }, 0.95 * 0.95 * 0.95],
    [{ circleSize: 2.9, approachRate: 3.9, overallDifficulty: 4.9, drainRate: 5.9 }, 0.95 * 0.95 * 0.95 * 0.95],
    [{ circleSize: 0 }, 0.1],
    [{ circleSize: 0, approachRate: 0, overallDifficulty: 0, drainRate: 0 }, 0.1],
  ];

  const calc = new OsuScoreMultiplierCalculator(context);
  for (const [settings, expected] of cases) {
    const actual = calc.calculateFor([m('DA', settings)]);
    assert.ok(Math.abs(actual - expected) < TOL, `settings=${JSON.stringify(settings)} expected=${expected} actual=${actual}`);
  }
});

test('osu! TestClassicMultiplierVersioning：current 侧 2 条（totalScoreVersion>=30000017 / 无 score）', () => {
  const cases: [ScoreMultiplierContext['score'], number][] = [
    [{ totalScoreVersion: 30_000_017 }, 0.985],
    [undefined, 0.985],
  ];
  for (const [score, expected] of cases) {
    const calc = new OsuScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY, score });
    const actual = calc.calculateFor([m('CL')]);
    assert.ok(Math.abs(actual - expected) < TOL, `score=${JSON.stringify(score)} expected=${expected} actual=${actual}`);
  }
});

test('osu! VerySmallModMultiplier：大量降低类 mod 叠加，倍率仍大于 0', () => {
  const calc = new OsuScoreMultiplierCalculator(NO_SCORE_CONTEXT);
  const mods: ModLike[] = [
    m('EZ', { retries: 10 }),
    m('NF'),
    m('HT', { speedChange: 0.5 }),
    m('TP'),
    m('CL', { classicNoteLock: false }),
    m('DF', { startScale: 25 }),
    m('MG', { attractionStrength: 1 }),
    m('SY'),
  ];
  assert.ok(calc.calculateFor(mods) > 0);
});

// ===========================================================================
// taiko（TaikoScoreMultiplierTest.cs，TestMultipliers 89 条）
// ===========================================================================

test('taiko TestMultipliers：mod 倍率全表（89 条）', () => {
  const cases: [ModLike[], number][] = [
    [[m('EZ')], 0.5],
    [[m('NF')], 0.5],

    [[m('HT', { speedChange: 0.5 })], 0.1],
    [[m('HT', { speedChange: 0.55 })], 0.1],
    [[m('HT', { speedChange: 0.6 })], 0.2],
    [[m('HT', { speedChange: 0.65 })], 0.2],
    [[m('HT', { speedChange: 0.7 })], 0.3],
    [[m('HT', { speedChange: 0.75 })], 0.3],
    [[m('HT', { speedChange: 0.8 })], 0.4],
    [[m('HT', { speedChange: 0.85 })], 0.4],
    [[m('HT', { speedChange: 0.9 })], 0.5],
    [[m('HT', { speedChange: 0.95 })], 0.5],
    [[m('HT', { speedChange: 0.99 })], 0.5],

    [[m('DC', { speedChange: 0.5 })], 0.1],
    [[m('DC', { speedChange: 0.55 })], 0.1],
    [[m('DC', { speedChange: 0.6 })], 0.2],
    [[m('DC', { speedChange: 0.65 })], 0.2],
    [[m('DC', { speedChange: 0.7 })], 0.3],
    [[m('DC', { speedChange: 0.75 })], 0.3],
    [[m('DC', { speedChange: 0.8 })], 0.4],
    [[m('DC', { speedChange: 0.85 })], 0.4],
    [[m('DC', { speedChange: 0.9 })], 0.5],
    [[m('DC', { speedChange: 0.95 })], 0.5],
    [[m('DC', { speedChange: 0.99 })], 0.5],

    [[m('SR')], 0.6],

    [[m('HR')], 1.06],
    [[m('SD')], 1],
    [[m('PF')], 1],

    [[m('DT', { speedChange: 1.01 })], 1.0],
    [[m('DT', { speedChange: 1.05 })], 1.0],
    [[m('DT', { speedChange: 1.1 })], 1.02],
    [[m('DT', { speedChange: 1.15 })], 1.02],
    [[m('DT', { speedChange: 1.2 })], 1.04],
    [[m('DT', { speedChange: 1.25 })], 1.04],
    [[m('DT', { speedChange: 1.3 })], 1.06],
    [[m('DT', { speedChange: 1.35 })], 1.06],
    [[m('DT', { speedChange: 1.4 })], 1.08],
    [[m('DT', { speedChange: 1.45 })], 1.08],
    [[m('DT', { speedChange: 1.5 })], 1.1],
    [[m('DT', { speedChange: 1.55 })], 1.1],
    [[m('DT', { speedChange: 1.6 })], 1.12],
    [[m('DT', { speedChange: 1.65 })], 1.12],
    [[m('DT', { speedChange: 1.7 })], 1.14],
    [[m('DT', { speedChange: 1.75 })], 1.14],
    [[m('DT', { speedChange: 1.8 })], 1.16],
    [[m('DT', { speedChange: 1.85 })], 1.16],
    [[m('DT', { speedChange: 1.9 })], 1.18],
    [[m('DT', { speedChange: 1.95 })], 1.18],
    [[m('DT', { speedChange: 2.0 })], 1.2],

    [[m('NC', { speedChange: 1.01 })], 1.0],
    [[m('NC', { speedChange: 1.05 })], 1.0],
    [[m('NC', { speedChange: 1.1 })], 1.02],
    [[m('NC', { speedChange: 1.15 })], 1.02],
    [[m('NC', { speedChange: 1.2 })], 1.04],
    [[m('NC', { speedChange: 1.25 })], 1.04],
    [[m('NC', { speedChange: 1.3 })], 1.06],
    [[m('NC', { speedChange: 1.35 })], 1.06],
    [[m('NC', { speedChange: 1.4 })], 1.08],
    [[m('NC', { speedChange: 1.45 })], 1.08],
    [[m('NC', { speedChange: 1.5 })], 1.1],
    [[m('NC', { speedChange: 1.55 })], 1.1],
    [[m('NC', { speedChange: 1.6 })], 1.12],
    [[m('NC', { speedChange: 1.65 })], 1.12],
    [[m('NC', { speedChange: 1.7 })], 1.14],
    [[m('NC', { speedChange: 1.75 })], 1.14],
    [[m('NC', { speedChange: 1.8 })], 1.16],
    [[m('NC', { speedChange: 1.85 })], 1.16],
    [[m('NC', { speedChange: 1.9 })], 1.18],
    [[m('NC', { speedChange: 1.95 })], 1.18],
    [[m('NC', { speedChange: 2.0 })], 1.2],

    [[m('HD')], 1.06],

    [[m('FL')], 1.12],
    [[m('FL', { comboBasedSize: false })], 1],

    [[m('AC')], 1],

    [[m('RD')], 1],
    [[m('DA')], 0.5],
    [[m('CL')], 1],
    [[m('SW')], 1],
    [[m('SG')], 1],
    [[m('CS')], 0.9],

    [[m('AT')], 1],
    [[m('CN')], 1],
    [[m('RX')], 0.1],

    [[m('WU')], 0.5],
    [[m('WD')], 0.5],
    [[m('MU')], 1],
    [[m('AS')], 0.5],

    [[m('SV2')], 1],

    [[m('HD'), m('HR')], 1.06 * 1.06],
  ];

  expectRow(NO_SCORE_CONTEXT, TaikoScoreMultiplierCalculator, cases);
});

test('taiko TestClassicMultiplierVersioning：5 条', () => {
  const cases: [ScoreMultiplierContext['score'], number][] = [
    [{ totalScoreVersion: 30_000_001 }, 0.96],
    [{ totalScoreVersion: 30_000_009 }, 0.96],
    [{ totalScoreVersion: 30_000_016 }, 0.96],
    [{ totalScoreVersion: 30_000_017 }, 1],
    [undefined, 1],
  ];
  for (const [score, expected] of cases) {
    const calc = new TaikoScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY, score });
    const actual = calc.calculateFor([m('CL')]);
    assert.ok(Math.abs(actual - expected) < TOL, `score=${JSON.stringify(score)} expected=${expected} actual=${actual}`);
  }
});

// ===========================================================================
// catch（CatchScoreMultiplierTest.cs，TestMultipliers 88 条）
// ===========================================================================

test('catch TestMultipliers：mod 倍率全表（88 条）', () => {
  const cases: [ModLike[], number][] = [
    [[m('EZ')], 0.5],
    [[m('NF')], 0.5],

    [[m('HT', { speedChange: 0.5 })], 0.1],
    [[m('HT', { speedChange: 0.55 })], 0.1],
    [[m('HT', { speedChange: 0.6 })], 0.2],
    [[m('HT', { speedChange: 0.65 })], 0.2],
    [[m('HT', { speedChange: 0.7 })], 0.3],
    [[m('HT', { speedChange: 0.75 })], 0.3],
    [[m('HT', { speedChange: 0.8 })], 0.4],
    [[m('HT', { speedChange: 0.85 })], 0.4],
    [[m('HT', { speedChange: 0.9 })], 0.5],
    [[m('HT', { speedChange: 0.95 })], 0.5],
    [[m('HT', { speedChange: 0.99 })], 0.5],

    [[m('DC', { speedChange: 0.5 })], 0.1],
    [[m('DC', { speedChange: 0.55 })], 0.1],
    [[m('DC', { speedChange: 0.6 })], 0.2],
    [[m('DC', { speedChange: 0.65 })], 0.2],
    [[m('DC', { speedChange: 0.7 })], 0.3],
    [[m('DC', { speedChange: 0.75 })], 0.3],
    [[m('DC', { speedChange: 0.8 })], 0.4],
    [[m('DC', { speedChange: 0.85 })], 0.4],
    [[m('DC', { speedChange: 0.9 })], 0.5],
    [[m('DC', { speedChange: 0.95 })], 0.5],
    [[m('DC', { speedChange: 0.99 })], 0.5],

    [[m('HR')], 1.12],
    [[m('SD')], 1],
    [[m('PF')], 1],

    [[m('DT', { speedChange: 1.01 })], 1.0],
    [[m('DT', { speedChange: 1.05 })], 1.0],
    [[m('DT', { speedChange: 1.1 })], 1.02],
    [[m('DT', { speedChange: 1.15 })], 1.02],
    [[m('DT', { speedChange: 1.2 })], 1.04],
    [[m('DT', { speedChange: 1.25 })], 1.04],
    [[m('DT', { speedChange: 1.3 })], 1.06],
    [[m('DT', { speedChange: 1.35 })], 1.06],
    [[m('DT', { speedChange: 1.4 })], 1.08],
    [[m('DT', { speedChange: 1.45 })], 1.08],
    [[m('DT', { speedChange: 1.5 })], 1.1],
    [[m('DT', { speedChange: 1.55 })], 1.1],
    [[m('DT', { speedChange: 1.6 })], 1.12],
    [[m('DT', { speedChange: 1.65 })], 1.12],
    [[m('DT', { speedChange: 1.7 })], 1.14],
    [[m('DT', { speedChange: 1.75 })], 1.14],
    [[m('DT', { speedChange: 1.8 })], 1.16],
    [[m('DT', { speedChange: 1.85 })], 1.16],
    [[m('DT', { speedChange: 1.9 })], 1.18],
    [[m('DT', { speedChange: 1.95 })], 1.18],
    [[m('DT', { speedChange: 2.0 })], 1.2],

    [[m('NC', { speedChange: 1.01 })], 1.0],
    [[m('NC', { speedChange: 1.05 })], 1.0],
    [[m('NC', { speedChange: 1.1 })], 1.02],
    [[m('NC', { speedChange: 1.15 })], 1.02],
    [[m('NC', { speedChange: 1.2 })], 1.04],
    [[m('NC', { speedChange: 1.25 })], 1.04],
    [[m('NC', { speedChange: 1.3 })], 1.06],
    [[m('NC', { speedChange: 1.35 })], 1.06],
    [[m('NC', { speedChange: 1.4 })], 1.08],
    [[m('NC', { speedChange: 1.45 })], 1.08],
    [[m('NC', { speedChange: 1.5 })], 1.1],
    [[m('NC', { speedChange: 1.55 })], 1.1],
    [[m('NC', { speedChange: 1.6 })], 1.12],
    [[m('NC', { speedChange: 1.65 })], 1.12],
    [[m('NC', { speedChange: 1.7 })], 1.14],
    [[m('NC', { speedChange: 1.75 })], 1.14],
    [[m('NC', { speedChange: 1.8 })], 1.16],
    [[m('NC', { speedChange: 1.85 })], 1.16],
    [[m('NC', { speedChange: 1.9 })], 1.18],
    [[m('NC', { speedChange: 1.95 })], 1.18],
    [[m('NC', { speedChange: 2.0 })], 1.2],

    [[m('HD')], 1.06],

    [[m('FL')], 1.12],
    [[m('FL', { comboBasedSize: false })], 1],

    [[m('AC')], 1],

    [[m('DA')], 0.5],
    [[m('CL')], 1],
    [[m('MR')], 1],

    [[m('AT')], 1],
    [[m('CN')], 1],
    [[m('RX')], 0.1],

    [[m('WU')], 0.5],
    [[m('WD')], 0.5],
    [[m('FF')], 1],
    [[m('MU')], 1],
    [[m('NS')], 1],
    [[m('MF')], 1],
    [[m('SY')], 0.8],

    [[m('SV2')], 1],

    [[m('HD'), m('HR')], 1.06 * 1.12],
  ];

  expectRow(NO_SCORE_CONTEXT, CatchScoreMultiplierCalculator, cases);
});

test('catch TestClassicMultiplierVersioning：5 条', () => {
  const cases: [ScoreMultiplierContext['score'], number][] = [
    [{ totalScoreVersion: 30_000_001 }, 0.96],
    [{ totalScoreVersion: 30_000_009 }, 0.96],
    [{ totalScoreVersion: 30_000_016 }, 0.96],
    [{ totalScoreVersion: 30_000_017 }, 1],
    [undefined, 1],
  ];
  for (const [score, expected] of cases) {
    const calc = new CatchScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY, score });
    const actual = calc.calculateFor([m('CL')]);
    assert.ok(Math.abs(actual - expected) < TOL, `score=${JSON.stringify(score)} expected=${expected} actual=${actual}`);
  }
});

// ===========================================================================
// mania（ManiaScoreMultiplierTest.cs，TestMultipliers 101 条）
// ===========================================================================

test('mania TestMultipliers：mod 倍率全表（101 条）', () => {
  const cases: [ModLike[], number][] = [
    [[m('EZ')], 0.5],
    [[m('NF')], 0.5],

    [[m('HT', { speedChange: 0.5 })], 0.1],
    [[m('HT', { speedChange: 0.55 })], 0.1],
    [[m('HT', { speedChange: 0.6 })], 0.2],
    [[m('HT', { speedChange: 0.65 })], 0.2],
    [[m('HT', { speedChange: 0.7 })], 0.3],
    [[m('HT', { speedChange: 0.75 })], 0.3],
    [[m('HT', { speedChange: 0.8 })], 0.4],
    [[m('HT', { speedChange: 0.85 })], 0.4],
    [[m('HT', { speedChange: 0.9 })], 0.5],
    [[m('HT', { speedChange: 0.95 })], 0.5],
    [[m('HT', { speedChange: 0.99 })], 0.5],

    [[m('DC', { speedChange: 0.5 })], 0.1],
    [[m('DC', { speedChange: 0.55 })], 0.1],
    [[m('DC', { speedChange: 0.6 })], 0.2],
    [[m('DC', { speedChange: 0.65 })], 0.2],
    [[m('DC', { speedChange: 0.7 })], 0.3],
    [[m('DC', { speedChange: 0.75 })], 0.3],
    [[m('DC', { speedChange: 0.8 })], 0.4],
    [[m('DC', { speedChange: 0.85 })], 0.4],
    [[m('DC', { speedChange: 0.9 })], 0.5],
    [[m('DC', { speedChange: 0.95 })], 0.5],
    [[m('DC', { speedChange: 0.99 })], 0.5],

    [[m('NR')], 0.9],

    [[m('HR')], 1],
    [[m('SD')], 1],
    [[m('PF')], 1],

    [[m('DT', { speedChange: 1.01 })], 1],
    [[m('DT', { speedChange: 1.05 })], 1],
    [[m('DT', { speedChange: 1.1 })], 1],
    [[m('DT', { speedChange: 1.15 })], 1],
    [[m('DT', { speedChange: 1.2 })], 1],
    [[m('DT', { speedChange: 1.25 })], 1],
    [[m('DT', { speedChange: 1.3 })], 1],
    [[m('DT', { speedChange: 1.35 })], 1],
    [[m('DT', { speedChange: 1.4 })], 1],
    [[m('DT', { speedChange: 1.45 })], 1],
    [[m('DT', { speedChange: 1.5 })], 1],
    [[m('DT', { speedChange: 1.55 })], 1],
    [[m('DT', { speedChange: 1.6 })], 1],
    [[m('DT', { speedChange: 1.65 })], 1],
    [[m('DT', { speedChange: 1.7 })], 1],
    [[m('DT', { speedChange: 1.75 })], 1],
    [[m('DT', { speedChange: 1.8 })], 1],
    [[m('DT', { speedChange: 1.85 })], 1],
    [[m('DT', { speedChange: 1.9 })], 1],
    [[m('DT', { speedChange: 1.95 })], 1],
    [[m('DT', { speedChange: 2.0 })], 1],

    [[m('NC', { speedChange: 1.01 })], 1],
    [[m('NC', { speedChange: 1.05 })], 1],
    [[m('NC', { speedChange: 1.1 })], 1],
    [[m('NC', { speedChange: 1.15 })], 1],
    [[m('NC', { speedChange: 1.2 })], 1],
    [[m('NC', { speedChange: 1.25 })], 1],
    [[m('NC', { speedChange: 1.3 })], 1],
    [[m('NC', { speedChange: 1.35 })], 1],
    [[m('NC', { speedChange: 1.4 })], 1],
    [[m('NC', { speedChange: 1.45 })], 1],
    [[m('NC', { speedChange: 1.5 })], 1],
    [[m('NC', { speedChange: 1.55 })], 1],
    [[m('NC', { speedChange: 1.6 })], 1],
    [[m('NC', { speedChange: 1.65 })], 1],
    [[m('NC', { speedChange: 1.7 })], 1],
    [[m('NC', { speedChange: 1.75 })], 1],
    [[m('NC', { speedChange: 1.8 })], 1],
    [[m('NC', { speedChange: 1.85 })], 1],
    [[m('NC', { speedChange: 1.9 })], 1],
    [[m('NC', { speedChange: 1.95 })], 1],
    [[m('NC', { speedChange: 2.0 })], 1],

    [[m('FI')], 1],
    [[m('HD')], 1],
    [[m('CO')], 1],

    [[m('FL')], 1],
    [[m('AC')], 1],

    [[m('RD')], 1],
    [[m('DS')], 1],
    [[m('MR')], 1],
    [[m('DA')], 0.5],
    [[m('CL')], 1],
    [[m('IN')], 1],
    [[m('CS')], 0.9],
    [[m('HO')], 0.9],
    [[m('1K')], 0.9],
    [[m('2K')], 0.9],
    [[m('3K')], 0.9],
    [[m('4K')], 0.9],
    [[m('5K')], 0.9],
    [[m('6K')], 0.9],
    [[m('7K')], 0.9],
    [[m('8K')], 0.9],
    [[m('9K')], 0.9],
    [[m('10K')], 0.9],

    [[m('AT')], 1],
    [[m('CN')], 1],

    [[m('WU')], 0.5],
    [[m('WD')], 0.5],
    [[m('MU')], 1],
    [[m('AS')], 0.5],

    [[m('SV2')], 1],

    [[m('EZ'), m('4K')], 0.5 * 0.9],
  ];

  // mania key-mod 倍率默认取"新客户端"分支（context.score 缺省），与官方 keyModMultiplier(null)→0.9 一致。
  expectRow(NO_SCORE_CONTEXT, ManiaScoreMultiplierCalculator, cases);
});

test('mania TestKeyModMultiplierCompatibility：新旧客户端 key-mod 倍率兼容判据（17 条）', () => {
  const cases: [Date, string, number][] = [
    [new Date(Date.UTC(2024, 0, 31, 11, 0, 0)), '2024.130.2', 1],
    [new Date(Date.UTC(2024, 11, 9, 11, 0, 0)), '2024.1208.0', 1],
    [new Date(Date.UTC(2025, 5, 12, 11, 0, 0)), '2025.605.3', 1],
    [new Date(Date.UTC(2025, 5, 28, 11, 0, 0)), '2025.625.0-tachyon', 1],
    [new Date(Date.UTC(2025, 6, 11, 11, 0, 0)), '2025.710.0-lazer', 1],
    [new Date(Date.UTC(2025, 6, 15, 11, 0, 0)), '2025.711.0-tachyon', 1],

    [new Date(Date.UTC(2024, 0, 31, 11, 0, 0)), '', 1],
    [new Date(Date.UTC(2024, 11, 9, 11, 0, 0)), '', 1],
    [new Date(Date.UTC(2025, 5, 12, 11, 0, 0)), '', 1],
    [new Date(Date.UTC(2025, 5, 28, 11, 0, 0)), '', 1],
    [new Date(Date.UTC(2025, 6, 11, 11, 0, 0)), '', 1],
    [new Date(Date.UTC(2025, 6, 15, 11, 0, 0)), '', 1],

    [new Date(Date.UTC(2025, 6, 19, 0, 20, 15)), '', 0.9],
    [new Date(Date.UTC(2025, 6, 23, 0, 20, 15)), '', 0.9],
    [new Date(Date.UTC(2025, 7, 19, 0, 20, 15)), '', 0.9],
    [new Date(Date.UTC(2026, 5, 18, 0, 20, 15)), '', 0.9],
    [new Date(Date.UTC(2026, 6, 18, 0, 20, 15)), '', 0.9],
  ];

  for (const [date, clientVersion, expected] of cases) {
    const calc = new ManiaScoreMultiplierCalculator({
      difficultyWithoutMods: DEFAULT_DIFFICULTY,
      score: { date, clientVersion: clientVersion === '' ? undefined : clientVersion },
    });
    const actual = calc.calculateFor([m('4K')]);
    assert.ok(
      Math.abs(actual - expected) < TOL,
      `date=${date.toISOString()} clientVersion=${clientVersion} expected=${expected} actual=${actual}`,
    );
  }
});

test('mania TestClassicMultiplierVersioning：5 条', () => {
  const cases: [ScoreMultiplierContext['score'], number][] = [
    [{ totalScoreVersion: 30_000_001 }, 0.96],
    [{ totalScoreVersion: 30_000_009 }, 0.96],
    [{ totalScoreVersion: 30_000_016 }, 0.96],
    [{ totalScoreVersion: 30_000_017 }, 1],
    [undefined, 1],
  ];
  for (const [score, expected] of cases) {
    const calc = new ManiaScoreMultiplierCalculator({ difficultyWithoutMods: DEFAULT_DIFFICULTY, score });
    const actual = calc.calculateFor([m('CL')]);
    assert.ok(Math.abs(actual - expected) < TOL, `score=${JSON.stringify(score)} expected=${expected} actual=${actual}`);
  }
});
