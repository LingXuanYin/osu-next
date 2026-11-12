// 43d: display-only projection of the selected local difficulty. Fixed reference: pinned-b11b274d.
// BeatmapTitleWedge.cs:265-284 (length/BPM), Beatmap.cs:80-115 (most common beat length),
// IBeatmap.cs:157-162,179,189-207 (playable bounds/drain), Ruleset.cs:427-435 and mode overrides.
import type { Beatmap, HitObject, RulesetId } from '../beatmap/types.ts'
import type { Message } from '../i18n/core.ts'
import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import { buildSliderModel } from '../modes/osu/sliderObjects.ts'
import { DEFAULT_BEAT_LENGTH } from '../beatmap/controlPoints.ts'
import { convertTaikoBeatmap } from '../modes/taiko/convert.ts'
import { effectiveTotalColumnsFromCircleSize } from '../modes/mania/columns.ts'
import { toColumnObjects } from '../modes/mania/columnObjects.ts'
import { modeShowsOverallDifficulty, type DifficultyStats } from './songSelectMods.ts'
import { CatchScoreMultiplierCalculator, ManiaScoreMultiplierCalculator, OsuScoreMultiplierCalculator, TaikoScoreMultiplierCalculator } from '../scoring/modScoreMultiplier.ts'
import { modsWithSettings, type SelectedModSettings } from '../mods/modSettings.ts'

export interface SongSelectDetailsSnapshot {
  source: string
  tags: readonly string[]
  lengthMs: number
  drainLengthMs: number
  bpmMin: number | null
  bpmMax: number | null
  bpmCommon: number | null
  objectStats: readonly { label: string; value: number }[]
}

/** Official `BeatmapTitleWedge.StatisticDifficulty.cs:158`: the difficulty readout is
 *  `value.AdjustedValue.ToLocalisableString("0.##")` — at most two decimals, trailing zeros and a
 *  bare trailing decimal point dropped ("4" / "5.2" / "1.87"), never the old fixed "8.00" padding.
 *  JS `toFixed(2)` supplies the same rounding-then-truncation text the C# format string produces;
 *  `Number(...)` on top of it does the trailing-zero removal. */
export function formatStatValue(value: number): string {
  return `${Number(value.toFixed(2))}`
}

/** C# Math.Round(double), including midpoint-to-even. */
export function roundDisplayValue(value: number): number {
  const floor = Math.floor(value)
  const remainder = value - floor
  if (remainder < 0.5) return floor
  if (remainder > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** Official `BeatmapTitleWedge.cs:271-280`: the milliseconds are rounded first (C# midpoint-to-even,
 *  same as `roundDisplayValue`), then handed to `TimeDisplayExtensions.ToFormattedDuration`
 *  (`TimeDisplayExtensions.cs:43-52`): whole seconds are truncated, and hours/days are omitted while
 *  zero, each displayed part zero-padded to two digits. */
export function formatSongLength(milliseconds: number, rate = 1): string {
  const ms = Math.max(0, roundDisplayValue(milliseconds / rate))
  const total = Math.floor(ms / 1000)
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600) % 24
  const days = Math.floor(total / 86400)
  const pad = (value: number) => String(value).padStart(2, '0')
  if (days >= 1) return `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  if (total >= 3600) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  return `${pad(minutes)}:${pad(seconds)}`
}

export function formatSongBpm(snapshot: SongSelectDetailsSnapshot, rate = 1): string {
  // 43i（DEETS D81）：官方 `BeatmapTitleWedge.cs:267-284` **没有**"没有计时线就不显示"这一支——
  // `ControlPointInfo.BPMMaximum` / `BPMMinimum`（`ControlPointInfo.cs:94-102`）用 `MinBy`/`MaxBy`
  // 取拍长，全为空时回落到 `TimingControlPoint.DEFAULT.BeatLength = 1000`（`TimingControlPoint.cs:60`），
  // 即 60 BPM；`GetMostCommonBeatLength()` 里"最常见的拍长为 0"同样回落到
  // `TimingControlPoint.DEFAULT_BEAT_LENGTH`（`Beatmap.cs:80-115`）。因此没有正拍长计时线的谱面
  // 显示的是 60，不是「—」。三个字段仍然可能都是 null（快照尚未构建出来），那一支保持「—」。
  if (snapshot.bpmMin === null || snapshot.bpmMax === null || snapshot.bpmCommon === null) return '—'
  const low = roundDisplayValue(snapshot.bpmMin * rate)
  const high = roundDisplayValue(snapshot.bpmMax * rate)
  const common = roundDisplayValue(snapshot.bpmCommon * rate)
  return low === high ? `${low}` : t(SongSelectStrings.bpmMostly, { low, high, common })
}

function objectEnd(beatmap: Beatmap, object: HitObject): number {
  if (object.kind === 'maniaHold' || object.kind === 'spinner') return object.endTime
  if (object.kind !== 'slider') return object.time
  // Reuse the shared model instead of a second copy of the formula: `buildSliderModel` already
  // implements the native osu/catch legacy slider timing (`LegacyRulesetExtensions`
  // precision-adjusted beat length), and catch juice streams use that same duration.
  return buildSliderModel(beatmap, object).endTime
}

/** 物件统计的一项。`label` 是 getter：快照在选中难度时建好、之后一直缓存，界面语言中途切换时读到的标签也要跟着变。 */
function objectStat(message: Message, value: number): { readonly label: string; readonly value: number } {
  return {
    get label() {
      return t(message)
    },
    value,
  }
}

export function buildSongSelectDetails(beatmap: Beatmap): SongSelectDetailsSnapshot {
  const mode = beatmap.general.mode
  let starts: readonly number[] = beatmap.hitObjects.map((object) => object.time)
  let ends: readonly number[] = mode === 'taiko' ? [] : beatmap.hitObjects.map((object) => objectEnd(beatmap, object))
  let statistics: readonly { label: string; value: number }[]
  const count = (kind: HitObject['kind']) => beatmap.hitObjects.filter((object) => object.kind === kind).length
  if (mode === 'taiko') {
    const converted = convertTaikoBeatmap(beatmap).objects
    starts = converted.map((object) => object.time)
    ends = converted.map((object) => object.kind === 'hit' ? object.time : object.endTime)
    statistics = [
      objectStat(SongSelectStrings.statHits, converted.filter((object) => object.kind === 'hit').length),
      objectStat(SongSelectStrings.statDrumrolls, converted.filter((object) => object.kind === 'drumroll').length),
      objectStat(SongSelectStrings.statSwells, converted.filter((object) => object.kind === 'swell').length),
    ]
  } else if (mode === 'mania') {
    // 官方 `ManiaBeatmap.cs:38-39` 数的是转谱后的 Note 与 HoldNote：音符 = 单点，长条 = 长条（原生谱面里写成滑条的行也算）。转盘行按官方转成长条或单点（时长 ≥ 100 ms 为长条，见 `columnObjects.ts`）。
    // 两项用同一次转谱（`toColumnObjects`，与游玩、难度共用）；列数只决定列号、不影响个数，取 CS 的有效列数（`effectiveTotalColumnsFromCircleSize`）。
    const converted = toColumnObjects(beatmap, effectiveTotalColumnsFromCircleSize(beatmap.difficulty.circleSize))
    statistics = [
      objectStat(SongSelectStrings.statNotes, converted.filter((object) => object.kind === 'tap').length),
      objectStat(SongSelectStrings.statHoldNotes, converted.filter((object) => object.kind === 'hold').length),
    ]
  } else if (mode === 'catch') {
    // Official CatchBeatmap.GetStatistics counts top-level Fruit/JuiceStream/BananaShower.
    statistics = [objectStat(SongSelectStrings.statFruits, count('circle')), objectStat(SongSelectStrings.statJuiceStreams, count('slider')), objectStat(SongSelectStrings.statBananaShowers, count('spinner'))]
  } else {
    statistics = [objectStat(SongSelectStrings.statCircles, count('circle')), objectStat(SongSelectStrings.statSliders, count('slider')), objectStat(SongSelectStrings.statSpinners, count('spinner'))]
  }
  const lastTime = ends.reduce((maximum, time) => Math.max(maximum, time), starts[0] ?? 0)
  const lengthMs = Math.max(0, lastTime - (starts[0] ?? 0))
  const breaks = beatmap.breaks.reduce((total, period) => total + Math.max(0, period.endTime - period.startTime), 0)
  const timings = beatmap.timingPoints
  const lastPlayableTime = ends.length ? lastTime : timings[timings.length - 1]?.time ?? 0
  const durations = new Map<number, number>()
  for (let i = 0; i < timings.length; i++) {
    const point = timings[i]
    const key = roundDisplayValue(point.beatLength * 1000) / 1000
    const start = i === 0 ? 0 : point.time
    const end = timings[i + 1]?.time ?? lastPlayableTime
    const duration = point.time > lastPlayableTime ? 0 : end - start
    durations.set(key, (durations.get(key) ?? 0) + duration)
  }
  let commonLength = DEFAULT_BEAT_LENGTH
  let longestDuration = -Infinity
  for (const [beatLength, duration] of durations) {
    if (duration > longestDuration && beatLength > 0) {
      commonLength = beatLength
      longestDuration = duration
    }
  }
  if (timings.length) {
    const rawMin = timings.reduce((minimum, point) => Math.min(minimum, point.beatLength), Infinity)
    const rawMax = timings.reduce((maximum, point) => Math.max(maximum, point.beatLength), -Infinity)
    commonLength = Math.min(rawMax, Math.max(rawMin, commonLength))
  }
  const bpms = timings.filter((point) => point.beatLength > 0).map((point) => 60000 / point.beatLength)
  // 43i（D81）：官方三个值都回落到 `TimingControlPoint.DEFAULT`（拍长 1000ms ⇒ 60 BPM），见
  // `formatSongBpm` 的注释与 `ControlPointInfo.cs:94-102`。此前这里在没有正拍长计时线时给 null，
  // 显示成「—」，与官方不一致。
  const fallbackBpm = 60000 / DEFAULT_BEAT_LENGTH
  return {
    source: beatmap.metadata.source,
    tags: [...beatmap.metadata.tags],
    lengthMs,
    drainLengthMs: Math.max(0, lengthMs - breaks),
    bpmMin: bpms.length ? bpms.reduce((a, b) => Math.min(a, b)) : fallbackBpm,
    bpmMax: bpms.length ? bpms.reduce((a, b) => Math.max(a, b)) : fallbackBpm,
    bpmCommon: bpms.length ? 60000 / commonLength : fallbackBpm,
    objectStats: statistics,
  }
}

export function songSelectDisplayAttributes(mode: RulesetId, raw: DifficultyStats, adjusted: DifficultyStats, mods: readonly string[]): readonly { label: string; value: number; original: number; maximum: number }[] {
  const attribute = (label: string, value: number, original: number, maximum = 10) => ({ label, value, original, maximum })
  if (mode === 'taiko') {
    // TaikoRuleset.cs:330; existing applyModsToBeatmap.ts uses the same HR/EZ sliderMultiplier factors.
    const speed = mods.includes('HR') ? 1.4 * 4 / 3 : mods.includes('EZ') ? 0.8 : 1
    return [attribute('OD', adjusted.od, raw.od), attribute('HP', adjusted.hp, raw.hp), attribute('SS', speed, 1, 4)]
  }
  if (mode === 'mania') {
    // 官方 KC 原值 = ManiaBeatmapConverter.GetColumnCount（= TotalColumns，双舞台拆分之后；ManiaRuleset.cs:458、463，ManiaBeatmapConverter.cs:104-116）：CS 11 显示 10。
    const keys = effectiveTotalColumnsFromCircleSize(raw.cs)
    return [attribute('KC', keys, keys, 18), attribute('OD', adjusted.od, raw.od), attribute('HP', adjusted.hp, raw.hp)]
  }
  return [
    attribute('CS', adjusted.cs, raw.cs),
    attribute('AR', adjusted.ar, raw.ar),
    ...(modeShowsOverallDifficulty(mode) ? [attribute('OD', adjusted.od, raw.od)] : []),
    attribute('HP', adjusted.hp, raw.hp),
  ]
}

/** C# `Math.Round(value, 4)`：保留四位小数，且**中点到偶**（不是 `toFixed` 的远离零）。
 *  `Math.round` 对正数是"中点向上"，等价于远离零、与 C# 不一致，所以这里显式处理中点——
 *  `ModUtils.FormatScoreMultiplier` 的两位小数结果直接受这一步影响（`1.12 * 1.06` 的乘积在
 *  浮点里是 `1.1872000000000001`，四舍五入到四位仍是 `1.1872`，再 `Math.ceil(118.72)/100` 才是
 *  `1.19`；少了这个前置舍入，`Math.ceil` 会把浮点尾巴放大成多一分钱）。 */
function roundTo4(value: number): number {
  const scaled = value * 10000
  const floor = Math.floor(scaled)
  const remainder = scaled - floor
  if (remainder < 0.5) return floor / 10000
  if (remainder > 0.5) return (floor + 1) / 10000
  return (floor % 2 === 0 ? floor : floor + 1) / 10000
}

/** 官方 `ModUtils.cs:272-281` `FormatScoreMultiplier`：先按"是否大于 1"决定取整方向
 *  （`>1` 用 `Math.Ceiling`、其余用 `Math.Floor`，都是先 `Math.Round(x * 100, 4)` 再除以 100），
 *  最后按 `"0.00x"` 格式化——固定两位小数，带 `x` 后缀。 */
export function formatScoreMultiplier(value: number): string {
  const rounded = roundTo4(value * 100)
  const fixed = (value > 1 ? Math.ceil(rounded) : Math.floor(rounded)) / 100
  return `${fixed.toFixed(2)}x`
}

/** 官方 `FooterButtonMods.cs:252-254`：用当前难度所属模式的计算器 + 该难度的**未应用 mod
 *  原始难度**（`beatmap.Value.BeatmapInfo.Difficulty`，即 `difficultyWithoutMods`）算出总分倍率。
 *  字段映射同理：官方 `IBeatmapDifficultyInfo` 的 `DrainRate` 对应本仓 `DifficultyStats.hp`
 *  （本仓 `DifficultyStats` 只有 `cs`/`ar`/`od`/`hp` 四个字段，没有 `hpDrainRate`）。 */
export function scoreMultiplierForMods(mode: RulesetId, rawDifficulty: DifficultyStats, mods: readonly string[], settings?: SelectedModSettings): number {
  const context = {
    difficultyWithoutMods: {
      circleSize: rawDifficulty.cs,
      approachRate: rawDifficulty.ar,
      overallDifficulty: rawDifficulty.od,
      drainRate: rawDifficulty.hp,
    },
  }
  const calculator = mode === 'taiko'
    ? new TaikoScoreMultiplierCalculator(context)
    : mode === 'catch'
      ? new CatchScoreMultiplierCalculator(context)
      : mode === 'mania'
        ? new ManiaScoreMultiplierCalculator(context)
        : new OsuScoreMultiplierCalculator(context)
  return calculator.calculateFor(modsWithSettings(mode, mods, settings))
}
