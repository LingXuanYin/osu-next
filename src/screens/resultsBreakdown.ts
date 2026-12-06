// 结算页判定明细（46e：照官方 `ScoreInfo.GetStatisticsForDisplay`，参照树 `pinned-b11b274d`，`osu.Game/Scoring/ScoreInfo.cs:363-391`）。
//
// 官方口径由三处拼成，这里逐处照抄：
//   1. 展示哪些判定、按什么顺序：`Ruleset.GetHitResultsForDisplay()`（`osu.Game/Rulesets/Ruleset.cs:364-387`）。
//      硬封锁 None / IgnoreHit / IgnoreMiss / ComboBreak / LargeTickMiss / SmallTickMiss；Miss 恒在；其余看各模式的
//      `GetValidHitResults()`（`Osu/Taiko/Catch/ManiaRuleset.cs` 分别在 :288、:229、:182、:390）。
//      顺序是 `HitResult.cs` 的 `[Order(N)]`（`osu.Game/Rulesets/Scoring/HitResult.cs:23-158`）。
//   2. 带满数的项：滑条 tick、滑条尾、转盘与接住的奖励分，满数大于 0 才出现，显示「x / 满数」（`ScoreInfo.cs:369-379`）；
//      其余基础判定没有满数，只显示计数（`:385-386`）。
//   3. 显示名：各模式对 `GetDisplayNameForHitResult` 的覆写（`OsuRuleset.cs:309-328`、`TaikoRuleset.cs:244-256`、
//      `CatchRuleset.cs:199-214`），未覆写的走 `HitResult` 的 `[Description]`（`Ruleset.cs:401`）。
// 显示名是官方源码里的英文字符串（MIT）。中文文案由本仓自己写，只用在基础判定的短标签上（沿用 HUD 判定飘字的英文大写）。

import { HitResult } from '../scoring/hitResult.ts'
import type { RulesetId } from '../beatmap/types.ts'

/** 明细里的一行（`HitResultDisplayStatistic` 的等价物）。 */
export interface DisplayStatistic {
  readonly result: HitResult
  /** 实际计数（`Statistics.GetValueOrDefault`）。 */
  readonly count: number
  /** 满数。`null` = 基础判定，没有满数，只显示计数；带满数的项满数恒大于 0。 */
  readonly maxCount: number | null
  /** 官方显示名（英文，取自 MIT 源码）。 */
  readonly displayName: string
}

/** 官方 `HitResult` 的 `[Order(N)]` 展示顺序（`HitResult.cs`）。 */
const DISPLAY_ORDER: readonly HitResult[] = [
  HitResult.Perfect, // 0
  HitResult.Great, // 1
  HitResult.Good, // 2
  HitResult.Ok, // 3
  HitResult.Meh, // 4
  HitResult.Miss, // 5
  HitResult.LargeTickHit, // 6
  HitResult.SmallTickHit, // 7
  HitResult.SliderTailHit, // 8
  HitResult.LargeBonus, // 9
  HitResult.SmallBonus, // 10
  HitResult.LargeTickMiss, // 11
  HitResult.SmallTickMiss, // 12
  HitResult.IgnoreHit, // 13
  HitResult.IgnoreMiss, // 14
  HitResult.None, // 15
  HitResult.ComboBreak, // 16
]

/** `Ruleset.GetHitResultsForDisplay` 的硬封锁表（`Ruleset.cs:374-381`）：这些永远不进明细。 */
const HARD_BLOCKED: ReadonlySet<HitResult> = new Set<HitResult>([
  HitResult.None,
  HitResult.IgnoreHit,
  HitResult.IgnoreMiss,
  HitResult.ComboBreak,
  HitResult.LargeTickMiss,
  HitResult.SmallTickMiss,
])

/** 各模式的 `GetValidHitResults()`（Miss 不在这里列出——官方在 `Ruleset.cs:384` 对 Miss 单独恒放行）。 */
const VALID_RESULTS: Readonly<Record<RulesetId, ReadonlySet<HitResult>>> = {
  osu: new Set<HitResult>([
    HitResult.Great,
    HitResult.Ok,
    HitResult.Meh,
    HitResult.Miss,
    HitResult.LargeTickHit,
    HitResult.LargeTickMiss,
    HitResult.SmallTickHit,
    HitResult.SmallTickMiss,
    HitResult.SliderTailHit,
    HitResult.SmallBonus,
    HitResult.LargeBonus,
    HitResult.IgnoreHit,
    HitResult.IgnoreMiss,
  ]),
  taiko: new Set<HitResult>([
    HitResult.Great,
    HitResult.Ok,
    HitResult.Miss,
    HitResult.SmallBonus,
    HitResult.LargeBonus,
    HitResult.IgnoreHit,
    HitResult.IgnoreMiss,
  ]),
  catch: new Set<HitResult>([
    HitResult.Great,
    HitResult.Miss,
    HitResult.LargeTickHit,
    HitResult.LargeTickMiss,
    HitResult.SmallTickHit,
    HitResult.SmallTickMiss,
    HitResult.LargeBonus,
    HitResult.IgnoreHit,
    HitResult.IgnoreMiss,
  ]),
  mania: new Set<HitResult>([
    HitResult.Perfect,
    HitResult.Great,
    HitResult.Good,
    HitResult.Ok,
    HitResult.Meh,
    HitResult.Miss,
    HitResult.IgnoreHit,
    HitResult.ComboBreak,
    HitResult.IgnoreMiss,
  ]),
}

/** 各模式对显示名的覆写（`GetDisplayNameForHitResult`）。 */
const NAME_OVERRIDES: Readonly<Record<RulesetId, ReadonlyMap<HitResult, string>>> = {
  osu: new Map<HitResult, string>([
    [HitResult.LargeTickHit, 'slider tick'],
    [HitResult.SmallTickHit, 'slider end'],
    [HitResult.SliderTailHit, 'slider end'],
    [HitResult.SmallBonus, 'spinner spin'],
    [HitResult.LargeBonus, 'spinner bonus'],
  ]),
  taiko: new Map<HitResult, string>([
    [HitResult.SmallBonus, 'drum tick'],
    [HitResult.LargeBonus, 'bonus'],
  ]),
  catch: new Map<HitResult, string>([
    [HitResult.LargeTickHit, 'Large droplet'],
    [HitResult.SmallTickHit, 'Small droplet'],
    [HitResult.LargeBonus, 'Banana'],
  ]),
  mania: new Map<HitResult, string>(),
}

/** 未被模式覆写时的显示名：`HitResult` 的 `[Description]`（`HitResult.cs`）。 */
const DESCRIPTIONS: ReadonlyMap<HitResult, string> = new Map<HitResult, string>([
  [HitResult.Perfect, 'Perfect'],
  [HitResult.Great, 'Great'],
  [HitResult.Good, 'Good'],
  [HitResult.Ok, 'OK'],
  [HitResult.Meh, 'Meh'],
  [HitResult.Miss, 'Miss'],
  [HitResult.LargeTickHit, 'L Tick'],
  [HitResult.SmallTickHit, 'S Tick'],
  [HitResult.LargeBonus, 'L Bonus'],
  [HitResult.SmallBonus, 'S Bonus'],
])

/** 带满数的项（`ScoreInfo.cs:372-377`）：满数大于 0 才列出，显示「x / 满数」。 */
const WITH_MAX: ReadonlySet<HitResult> = new Set<HitResult>([
  HitResult.SmallTickHit,
  HitResult.LargeTickHit,
  HitResult.SliderTailHit,
  HitResult.LargeBonus,
  HitResult.SmallBonus,
])

/**
 * `ScoreInfo.GetStatisticsForDisplay` 的纯函数移植。
 *
 * @param mode 本局模式——决定展示哪些判定与显示名。
 * @param counts 实际计数（`ScoreProcessor.scoreResultCounts`）。
 * @param maximumCounts 满数（`ScoreProcessor.maximumResultCounts`，`applyBeatmap` 模拟全拿满后的快照）。只用于带满数的项。
 */
export function statisticsForDisplay(
  mode: RulesetId,
  counts: ReadonlyMap<HitResult, number>,
  maximumCounts: ReadonlyMap<HitResult, number>,
): DisplayStatistic[] {
  const valid = VALID_RESULTS[mode]
  const names = NAME_OVERRIDES[mode]
  const rows: DisplayStatistic[] = []
  for (const result of DISPLAY_ORDER) {
    if (HARD_BLOCKED.has(result)) continue
    if (result !== HitResult.Miss && !valid.has(result)) continue
    const count = counts.get(result) ?? 0
    const displayName = names.get(result) ?? DESCRIPTIONS.get(result) ?? ''
    if (WITH_MAX.has(result)) {
      const maxCount = maximumCounts.get(result) ?? 0
      if (maxCount > 0) rows.push({ result, count, maxCount, displayName })
      continue
    }
    rows.push({ result, count, maxCount: null, displayName })
  }
  return rows
}

/** 六档基础判定（有大写短标签与语义色）。 */
const BASIC_RESULTS: ReadonlySet<HitResult> = new Set<HitResult>([
  HitResult.Perfect,
  HitResult.Great,
  HitResult.Good,
  HitResult.Ok,
  HitResult.Meh,
  HitResult.Miss,
])

/** 判定档 → 结算页展示用的短标签（英文大写，跟 HUD 判定飘字的习惯一致，见 `design/tokens-judgement.html`）。非基础判定返回 `'?'`。 */
export function judgementLabel(result: HitResult): string {
  switch (result) {
    case HitResult.Perfect:
      return 'PERFECT'
    case HitResult.Great:
      return 'GREAT'
    case HitResult.Good:
      return 'GOOD'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Meh:
      return 'MEH'
    case HitResult.Miss:
      return 'MISS'
    default:
      return '?'
  }
}

const SLUGS: ReadonlyMap<HitResult, string> = new Map<HitResult, string>([
  [HitResult.Perfect, 'perfect'],
  [HitResult.Great, 'great'],
  [HitResult.Good, 'good'],
  [HitResult.Ok, 'ok'],
  [HitResult.Meh, 'meh'],
  [HitResult.Miss, 'miss'],
  [HitResult.LargeTickHit, 'large-tick-hit'],
  [HitResult.SmallTickHit, 'small-tick-hit'],
  [HitResult.SliderTailHit, 'slider-tail-hit'],
  [HitResult.LargeBonus, 'large-bonus'],
  [HitResult.SmallBonus, 'small-bonus'],
])

/** 判定档 → 结算页的 dom/测试 id 片段（小写、无空格），例如 `results-breakdown-great`。每个展示的判定都有唯一的片段（不用显示名，避免两行同名）。 */
export function judgementSlug(result: HitResult): string {
  return SLUGS.get(result) ?? '?'
}

/**
 * 判定档 → 令牌名，逐分支照官方 `OsuColour.ForHitResult`（pinned-b11b274d `OsuColour.cs:118-143`）；令牌值是官方 hex（127，`src/app.css`）：
 * IgnoreMiss、SmallTickMiss → 灰；Miss、LargeTickMiss → Red；ComboBreak → Red（`--judgement-combo-break`，值同 Miss）；Meh → Yellow；Ok → Green；
 * Good → GreenLight；Great、tick 命中、滑条尾命中 → Blue；default（Perfect、奖励分、None 等）→ BlueLight。
 * 六个基础判定各占一档（D386，20h 段 3）。`judgementColours.test.mts` 对每个 HitResult 核到官方 hex。
 */
export function judgementColourVar(result: HitResult): string {
  switch (result) {
    case HitResult.IgnoreMiss:
    case HitResult.SmallTickMiss:
      return '--judgement-ignore-miss'
    case HitResult.Miss:
    case HitResult.LargeTickMiss:
      return '--judgement-miss'
    case HitResult.ComboBreak:
      return '--judgement-combo-break'
    case HitResult.Meh:
      return '--judgement-meh'
    case HitResult.Ok:
      return '--judgement-ok'
    case HitResult.Good:
      return '--judgement-good'
    case HitResult.SmallTickHit:
    case HitResult.LargeTickHit:
    case HitResult.SliderTailHit:
    case HitResult.Great:
      return '--judgement-great'
    default:
      return '--judgement-perfect'
  }
}

/** 明细行的文字：基础判定用短标签，其余用官方显示名（英文，见 `statisticsForDisplay`）。 */
export function statisticLabel(row: DisplayStatistic): string {
  return BASIC_RESULTS.has(row.result) ? judgementLabel(row.result) : row.displayName
}

/**
 * 明细行（标题）的语义色：按判定结果给，不按算不算准确率给。基础判定走 `judgementColourVar`。
 * tick、滑条尾、bonus 照官方 `OsuColour.ForHitResult`（`OsuColour.cs:114-145`）：tick 与滑条尾同 Great（Blue），bonus 落在 default，同 Perfect（BlueLight）。
 * 令牌六档分开之后（`judgementColourVar`，D386），Perfect 有自己的 `--judgement-perfect`，所以 tick、滑条尾取 `--judgement-great`，bonus 取 `--judgement-perfect`。
 * 其余非基础判定不进明细（见 `HARD_BLOCKED`、`VALID_RESULTS`），沿用次要文字色。
 */
const GREAT_TIER_STATISTICS: ReadonlySet<HitResult> = new Set<HitResult>([HitResult.SmallTickHit, HitResult.LargeTickHit, HitResult.SliderTailHit])
const PERFECT_TIER_STATISTICS: ReadonlySet<HitResult> = new Set<HitResult>([HitResult.SmallBonus, HitResult.LargeBonus])

export function statisticColourVar(result: HitResult): string {
  if (BASIC_RESULTS.has(result)) return judgementColourVar(result)
  if (GREAT_TIER_STATISTICS.has(result)) return judgementColourVar(HitResult.Great)
  if (PERFECT_TIER_STATISTICS.has(result)) return judgementColourVar(HitResult.Perfect)
  return '--text-secondary'
}

/**
 * #160: the breakdown of an arcade run. Arcade modes are original (no official `GetValidHitResults`), so the rows are the
 * judgement kinds the mode definition lists (`ArcadeModeDef.resultKinds`), in the same official display order, with the
 * `HitResult` descriptions as names; Miss is always shown, the same as above.
 */
export function arcadeStatisticsForDisplay(
  kinds: readonly HitResult[],
  counts: ReadonlyMap<HitResult, number>,
  maximumCounts: ReadonlyMap<HitResult, number>,
): DisplayStatistic[] {
  const valid = new Set(kinds)
  const rows: DisplayStatistic[] = []
  for (const result of DISPLAY_ORDER) {
    if (HARD_BLOCKED.has(result)) continue
    if (result !== HitResult.Miss && !valid.has(result)) continue
    const count = counts.get(result) ?? 0
    const displayName = DESCRIPTIONS.get(result) ?? ''
    if (WITH_MAX.has(result)) {
      const maxCount = maximumCounts.get(result) ?? 0
      if (maxCount > 0) rows.push({ result, count, maxCount, displayName })
      continue
    }
    rows.push({ result, count, maxCount: null, displayName })
  }
  return rows
}
