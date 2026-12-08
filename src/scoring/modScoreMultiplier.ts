// 四模式的 mod 分数倍率表，消费 scoreMultiplier.ts 的通用引擎。逐字移植自
// osu.Game.Rulesets.{Osu,Taiko,Catch,Mania}/Scoring/*ScoreMultiplierCalculator.cs（pinned-b11b274d）。
//
// **只做 current，不做 Classic**（19 号票 Q6）：osu! 官方存在两套并行的倍率表——
// `OsuScoreMultiplierCalculatorV1`（`Score.TotalScoreVersion < 30000017` 时使用的历史表）与
// `OsuScoreMultiplierCalculatorV2`（当前表，`Score` 为 null/新分数时的默认选择）。V1 是"重算旧
// 分数时才会用到的历史快照"，与 Q6 排除的 `ScoringMode.Classic` 属于同一类"legacy 兼容层"，
// 本模块**只移植 V2**——任何时候不传 `score` 或传新版本号，行为与官方一致；显式传一个
// `totalScoreVersion < 30000017` 的旧分数不会退回 V1 表，这是本模块唯一不完整之处，已知且刻意。
//
// taiko/catch/mania 官方各自只有**一套**倍率计算器类（没有 V1/V2 分裂），但 `ModClassic`/
// `ManiaModKey*` 内部仍然读 `Score.TotalScoreVersion`/`ClientVersion` 做分支——这不是"legacy 表"，
// 是当前唯一表内部的一个 if 分支，因此**完整保留**，不受"只做 current"排除。

import { ScoreMultiplierCalculator, type ScoreMultiplierContext, type ModLike } from './scoreMultiplier.ts';

function num(mod: ModLike, key: string, fallback: number): number {
  const v = mod.settings?.[key];
  return typeof v === 'number' ? v : fallback;
}

function bool(mod: ModLike, key: string, fallback: boolean): boolean {
  const v = mod.settings?.[key];
  return typeof v === 'boolean' ? v : fallback;
}

function usesDefault(mod: ModLike): boolean {
  return mod.usesDefaultConfiguration ?? true;
}

const CLASSIC_VERSIONING_CUTOFF = 30_000_017;

// ---------------------------------------------------------------------------
// osu!（current = V2）
// ---------------------------------------------------------------------------

function osuHalfTimeMultiplier(speedChange: number): number {
  // 0.2x at 0.5x speed, +0.07x per 0.05x speed increment. Default HT(0.75x)=0.55。
  return (Math.trunc(speedChange * 20) / 20) * 1.4 - 0.5;
}

function osuDoubleTimeMultiplier(speedChange: number): number {
  const value = Math.trunc(speedChange * 10) / 10;
  const penalty = value !== 1.5 && value !== 1.0 ? 0.01 : 0.0;
  return (value - 1) * 0.46 + 1 - penalty;
}

function osuHiddenMultiplier(mod: ModLike, otherModsProvideTimingInfo: boolean): number {
  let value = 1.04;
  if (bool(mod, 'onlyFadeApproachCircles', false)) value -= 0.02;
  if (otherModsProvideTimingInfo) value -= 0.02;
  return value;
}

function osuFlashlightMultiplier(mod: ModLike): number {
  const sizeMultiplier = num(mod, 'sizeMultiplier', 1);
  let value = Math.max(1.02, Math.min(1.2, 1.2 - 0.2 * (sizeMultiplier - 1)));
  if (!bool(mod, 'comboBasedSize', true)) value = 1 + (value - 1) / 5;
  return value;
}

function osuDeflateMultiplier(mod: ModLike): number {
  // StartScale 默认 2。
  return 1.0 - Math.max(0, 0.02 * (num(mod, 'startScale', 2) - 2));
}

function osuTimeRampMultiplier(mod: ModLike, defaultInitial: number, defaultFinal: number): number {
  const initial = num(mod, 'initialRate', defaultInitial);
  const final = num(mod, 'finalRate', defaultFinal);
  const minSpeed = Math.min(initial, final);
  const maxSpeed = Math.max(initial, final);
  const minMultiplier = minSpeed < 1 ? osuHalfTimeMultiplier(minSpeed) : osuDoubleTimeMultiplier(minSpeed);
  const maxMultiplier = maxSpeed < 1 ? osuHalfTimeMultiplier(maxSpeed) : osuDoubleTimeMultiplier(maxSpeed);
  return 0.8 * minMultiplier + 0.2 * maxMultiplier;
}

function osuDifficultyAdjustMultiplier(mod: ModLike, difficulty: ScoreMultiplierContext['difficultyWithoutMods']): number {
  const cs = mod.settings?.circleSize;
  const hp = mod.settings?.drainRate;
  const od = mod.settings?.overallDifficulty;
  const ar = mod.settings?.approachRate;

  const selectedCs = typeof cs === 'number' ? cs : difficulty.circleSize;
  const selectedHp = typeof hp === 'number' ? hp : difficulty.drainRate;
  const selectedOd = typeof od === 'number' ? od : difficulty.overallDifficulty;
  const selectedAr = typeof ar === 'number' ? ar : difficulty.approachRate;

  const csDiff = Math.abs(selectedCs - difficulty.circleSize);
  const hpDiff = Math.abs(selectedHp - difficulty.drainRate);
  const odDiff = Math.abs(selectedOd - difficulty.overallDifficulty);
  const arDiff = Math.abs(selectedAr - difficulty.approachRate);

  const csMul = Math.max(0.1, 1.0 - csDiff * 0.5);
  const hpMul = Math.max(0.1, 1.0 - hpDiff * 0.5);
  const odMul = Math.max(0.1, 1.0 - odDiff * 0.5);
  const arMul = Math.max(0.1, 1.0 - arDiff * 0.5);

  return Math.max(0.1, csMul * hpMul * odMul * arMul);
}

export class OsuScoreMultiplierCalculator extends ScoreMultiplierCalculator {
  constructor(context: ScoreMultiplierContext) {
    super(context);

    // --- Difficulty Reduction ---
    this.single('EZ', (easy) => Math.max(0.4, 0.8 - Math.max(0, 0.1 * (num(easy, 'retries', 2) - 2))));
    this.single('NF', 0.5);
    this.single('HT', (ht) => osuHalfTimeMultiplier(num(ht, 'speedChange', 0.75)));
    this.single('DC', (dc) => osuHalfTimeMultiplier(num(dc, 'speedChange', 0.75)));

    // --- Difficulty Increase ---
    this.single('HR', 1.09);
    // Sudden Death (1.0x) / Perfect (1.0x)
    this.single('DT', (dt) => osuDoubleTimeMultiplier(num(dt, 'speedChange', 1.5)));
    this.single('NC', (nc) => osuDoubleTimeMultiplier(num(nc, 'speedChange', 1.5)));

    const blindsMultiplier = 1.24;
    this.combination(['HD', 'BL'], () => blindsMultiplier);
    this.combination(['HD', 'WG'], ([hidden]) => osuHiddenMultiplier(hidden!, true));
    this.combination(['HD', 'GR'], ([hidden]) => osuHiddenMultiplier(hidden!, true));
    this.combination(
      ['HD', 'DF'],
      ([hidden, deflate]) => osuHiddenMultiplier(hidden!, true) * osuDeflateMultiplier(deflate!),
    );
    this.combination(['HD', 'RP'], ([hidden]) => osuHiddenMultiplier(hidden!, true));
    this.combination(['HD', 'DP'], ([hidden]) => osuHiddenMultiplier(hidden!, true));
    this.single('HD', (hidden) => osuHiddenMultiplier(hidden, false));

    this.combination(['TC', 'BL'], () => blindsMultiplier);
    this.single('TC', 1.02);

    this.combination(['FL', 'FR'], ([flashlight]) => 1 + (osuFlashlightMultiplier(flashlight!) - 1) / 2);
    this.single('FL', (fl) => osuFlashlightMultiplier(fl));

    this.single('BL', blindsMultiplier);
    // Strict Tracking (1.0x) / Accuracy Challenge (1.0x)

    // --- Conversion ---
    this.single('TP', 0.01);
    this.single('DA', (da) => osuDifficultyAdjustMultiplier(da, context.difficultyWithoutMods));
    this.single('CL', (classic) => (bool(classic, 'classicNoteLock', true) ? 0.985 : 0.96));
    this.single('RD', 0.7);
    // Mirror (1.0x) / Alternate (1.0x) / Single Tap (1.0x)

    // --- Automation ---
    // Autoplay (1.0x) / Cinema (1.0x)
    this.single('RX', 0.1);
    this.single('AP', 0.1);
    this.single('SO', 0.95);

    // --- Fun ---
    // Transform / Wiggle / Spin In / Grow 独立出现时都是 1.0x（仅与 HD 组合时才不是）
    this.single('DF', (df) => osuDeflateMultiplier(df));
    this.single('WU', (wu) => osuTimeRampMultiplier(wu, 1, 1.5));
    this.single('WD', (wd) => osuTimeRampMultiplier(wd, 1, 0.75));
    // Barrel Roll (1.0x)
    this.single('AD', 0.7);
    // Muted (1.0x) / No Scope (1.0x)
    this.single('MG', (mg) => 0.7 - num(mg, 'attractionStrength', 0.5) * 0.6);
    // Repel (1.0x，独立出现时)
    this.single('AS', 0.1);
    // Freeze Frame (1.0x，独立出现时) / Bubbles (1.0x)
    this.single('SY', 0.99);
    // Depth (1.0x，独立出现时) / Bloom (1.0x)

    // --- System ---
    // Touch Device (1.0x) / Score V2 (1.0x)
  }
}

// ---------------------------------------------------------------------------
// taiko
// ---------------------------------------------------------------------------

function rateAdjustMultiplierGeneric(speedChange: number): number {
  // Round to nearest multiple of 0.1, offset back to 0；taiko/catch/mania 三模式共用同一公式
  // （与 osu! 自己的 halfTime/doubleTime 分段公式是两套完全不同的曲线，不能混用）。
  let value = Math.trunc(speedChange * 10) / 10;
  value -= 1;
  return speedChange >= 1 ? 1 + value / 5 : 0.6 + value;
}

function classicVersioningMultiplier(context: ScoreMultiplierContext): number {
  const version = context.score?.totalScoreVersion;
  return version != null && version < CLASSIC_VERSIONING_CUTOFF ? 0.96 : 1;
}

export class TaikoScoreMultiplierCalculator extends ScoreMultiplierCalculator {
  constructor(context: ScoreMultiplierContext) {
    super(context);

    this.single('EZ', 0.5);
    this.single('NF', 0.5);
    this.single('HT', (ht) => rateAdjustMultiplierGeneric(num(ht, 'speedChange', 0.75)));
    this.single('DC', (dc) => rateAdjustMultiplierGeneric(num(dc, 'speedChange', 0.75)));
    this.single('SR', 0.6);

    this.single('HR', (hr) => (usesDefault(hr) ? 1.06 : 1));
    this.single('DT', (dt) => rateAdjustMultiplierGeneric(num(dt, 'speedChange', 1.5)));
    this.single('NC', (nc) => rateAdjustMultiplierGeneric(num(nc, 'speedChange', 1.5)));
    this.single('HD', (hd) => (usesDefault(hd) ? 1.06 : 1));
    this.single('FL', (fl) => (usesDefault(fl) ? 1.12 : 1));
    // Accuracy Challenge (1.0x)

    // Random (1.0x)
    this.single('DA', 0.5);
    this.single('CL', () => classicVersioningMultiplier(context));
    // Swap (1.0x) / Single Tap (1.0x)
    this.single('CS', 0.9);

    this.single('RX', 0.1);

    this.single('WU', 0.5);
    this.single('WD', 0.5);
    // Muted (1.0x)
    this.single('AS', 0.5);
  }
}

// ---------------------------------------------------------------------------
// catch
// ---------------------------------------------------------------------------

export class CatchScoreMultiplierCalculator extends ScoreMultiplierCalculator {
  constructor(context: ScoreMultiplierContext) {
    super(context);

    this.single('EZ', 0.5);
    this.single('NF', 0.5);
    this.single('HT', (ht) => rateAdjustMultiplierGeneric(num(ht, 'speedChange', 0.75)));
    this.single('DC', (dc) => rateAdjustMultiplierGeneric(num(dc, 'speedChange', 0.75)));

    this.single('HR', (hr) => (usesDefault(hr) ? 1.12 : 1));
    this.single('DT', (dt) => rateAdjustMultiplierGeneric(num(dt, 'speedChange', 1.5)));
    this.single('NC', (nc) => rateAdjustMultiplierGeneric(num(nc, 'speedChange', 1.5)));
    this.single('HD', (hd) => (usesDefault(hd) ? 1.06 : 1));
    this.single('FL', (fl) => (usesDefault(fl) ? 1.12 : 1));
    // Accuracy Challenge (1.0x)

    this.single('DA', 0.5);
    this.single('CL', () => classicVersioningMultiplier(context));
    // Mirror (1.0x)

    this.single('RX', 0.1);

    this.single('WU', 0.5);
    this.single('WD', 0.5);
    // Floating Fruits (1.0x) / Muted (1.0x) / No Scope (1.0x) / Moving Fast (1.0x)
    this.single('SY', 0.8);
    // #158：Rotten Fruits（tag 2026.1204.0-tachyon 的 `CatchScoreMultiplierCalculator.cs:63`，官方写在 Fun 段里）。
    this.single('RF', 0.1);
  }
}

// ---------------------------------------------------------------------------
// mania
// ---------------------------------------------------------------------------

const MANIA_KEY_MOD_ACRONYMS = ['1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K'];

/**
 * mania key-mod 倍率的"新旧客户端"兼容判据：2025-07-18 起从 1.0 改为 0.9，逐字移植官方
 * `keyModMultiplier`。三层优先级：`clientVersion` 非空 → 解析 "YYYY.MMDD..." 首两段；
 * 否则 `score` 为 null → 视为"新分数"（0.9）；否则退回成绩完成日期与 2025-07-18 比较。
 */
function maniaKeyModMultiplier(context: ScoreMultiplierContext): number {
  const OLD = 1;
  const NEW = 0.9;
  const score = context.score;
  if (score === undefined || score === null) return NEW;

  const clientVersion = score.clientVersion;
  if (clientVersion) {
    const pieces = clientVersion.split('.');
    const year = Number(pieces[0]);
    const monthDay = Number(pieces[1]);
    if (Number.isInteger(year) && Number.isInteger(monthDay)) {
      if (year < 2025 || (year === 2025 && monthDay < 718)) return OLD;
    }
    return NEW;
  }

  if (score.date && score.date.getTime() < Date.UTC(2025, 6, 18, 0, 0, 0)) return OLD;
  return NEW;
}

export class ManiaScoreMultiplierCalculator extends ScoreMultiplierCalculator {
  constructor(context: ScoreMultiplierContext) {
    super(context);

    this.single('EZ', 0.5);
    this.single('NF', 0.5);
    this.single('HT', (ht) => rateAdjustMultiplierGeneric(num(ht, 'speedChange', 0.75)));
    this.single('DC', (dc) => rateAdjustMultiplierGeneric(num(dc, 'speedChange', 0.75)));
    this.single('NR', 0.9);

    // Hard Rock / Sudden Death / Perfect / Double Time / Nightcore / Fade In / Hidden / Cover /
    // Flashlight / Accuracy Challenge：均恒 1.0x（mania 唯一没有对这些做倍率调整的模式）。

    // Random (1.0x) / Dual Stages (1.0x) / Mirror (1.0x)
    this.single('DA', 0.5);
    this.single('CL', () => classicVersioningMultiplier(context));
    // Invert (1.0x)
    this.single('CS', 0.9);
    this.single('HO', 0.9);
    for (const acronym of MANIA_KEY_MOD_ACRONYMS) {
      this.single(acronym, () => maniaKeyModMultiplier(context));
    }

    // Autoplay (1.0x) / Cinema (1.0x)

    this.single('WU', 0.5);
    this.single('WD', 0.5);
    // Muted (1.0x)
    this.single('AS', 0.5);

    // Score V2 (1.0x)
  }
}
