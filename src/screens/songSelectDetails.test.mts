import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { buildSongSelectDetails, formatScoreMultiplier, formatSongLength, formatSongBpm, formatStatValue, scoreMultiplierForMods, songSelectDisplayAttributes } from './songSelectDetails.ts'
import { roundHalfToEven } from '../scoring/mathUtils.ts'

function map(mode: number, objects: string, timings = '0,500,4,2,0,50,1,0', events = '') {
  return parseBeatmap(`osu file format v14
[General]
Mode:${mode}
AudioFilename:audio.wav
[Metadata]
Title:43d local summary
Artist:43d
Creator:43d
Version:Test
Source:Local source
Tags:local summary
[Difficulty]
CircleSize:4
ApproachRate:9
OverallDifficulty:5
HPDrainRate:5
SliderMultiplier:1.4
SliderTickRate:1
[Events]
${events}
[TimingPoints]
${timings}
[HitObjects]
${objects}
`)
}

test('playable length uses the latest end, including concurrent holds; drain subtracts breaks', () => {
  const summary = buildSongSelectDetails(map(3, '64,192,1000,128,0,5000:0:0:0:0:\n192,192,2000,1,0,0:0:0:0:', undefined, '2,2500,3500'))
  assert.equal(summary.lengthMs, 4000)
  assert.equal(summary.drainLengthMs, 3000)
  assert.deepEqual(summary.objectStats, [{ label: '音符', value: 1 }, { label: '长条', value: 1 }])
  assert.equal(summary.source, 'Local source')
})

test('mania：mania-slider.osu 的长条数是 1（原生谱面里的滑条行，官方 ManiaBeatmap.cs:39 数转谱后的长条；拔线：改回 count(maniaHold) ⇒ 这里得 0，红）', () => {
  const fixture = fileURLToPath(new URL('../difficulty/mania/fixtures/mania-slider.osu', import.meta.url))
  const summary = buildSongSelectDetails(parseBeatmap(readFileSync(fixture, 'utf8'), { onWarning: () => {} }))
  assert.deepEqual(summary.objectStats, [{ label: '音符', value: 0 }, { label: '长条', value: 1 }])
})

test('mania：长条数数转谱后的长条——128 行与原生谱面里的滑条行都算（官方 ManiaBeatmap.cs:39）；拔线：改回 count(maniaHold) ⇒ 长条只剩 1，这里红', () => {
  const summary = buildSongSelectDetails(map(3, '64,192,1000,128,0,5000:0:0:0:0:\n192,192,2000,2,0,L|192:100,1,100\n320,192,3000,1,0,0:0:0:0:'))
  assert.deepEqual(summary.objectStats, [{ label: '音符', value: 1 }, { label: '长条', value: 2 }])
})

test('mania：音符数与长条数都数转谱后的物件；转盘行时长 ≥ 100 ms 转成长条，这里 1000 ms 的转盘算长条（官方 ManiaBeatmap.cs:38-39 数 Note 与 HoldNote，转盘照 SpinnerPatternGenerator.cs:42）；拔线：转盘一律单点（`spinnerIsHold` 恒假）⇒ 音符 2、长条 0，这里红', () => {
  const summary = buildSongSelectDetails(map(3, '64,192,1000,12,0,2000,0:0:0:0:\n192,192,3000,1,0,0:0:0:0:'))
  assert.deepEqual(summary.objectStats, [{ label: '音符', value: 1 }, { label: '长条', value: 1 }])
})

test('slider duration includes every span and top-level catch stats exclude nested droplets', () => {
  const summary = buildSongSelectDetails(map(2, '100,100,1000,2,0,L|240:100,2,140\n200,200,1200,1,0,0:0:0:0:'))
  assert.equal(summary.lengthMs, 1000)
  assert.deepEqual(summary.objectStats, [{ label: '水果', value: 1 }, { label: '果汁流', value: 1 }, { label: '香蕉雨', value: 0 }])
})

test('mostly BPM uses duration rather than an arithmetic mean and applies rate before rounding', () => {
  const summary = buildSongSelectDetails(map(0, '100,100,0,1,0,0:0:0:0:\n200,200,4000,1,0,0:0:0:0:', '0,500,4,2,0,50,1,0\n1000,1000,4,2,0,50,1,0'))
  assert.equal(summary.bpmMin, 60)
  assert.equal(summary.bpmMax, 120)
  assert.equal(summary.bpmCommon, 60)
  assert.equal(formatSongBpm(summary, 1.5), '90–180（主要 90）')
})

// 43i（DEBTS D81）：没有正拍长（红线）计时线的谱面。官方 `BeatmapTitleWedge.cs:267-284` 没有"没有计时线就
// 不显示"这一支——`ControlPointInfo.BPMMaximum/BPMMinimum`（`ControlPointInfo.cs:94-102`）用 `MinBy/MaxBy`
// 取拍长，集合为空时回落到 `TimingControlPoint.DEFAULT`（`TimingControlPoint.cs:60`，拍长 1000 ms = 60 BPM）；
// `Beatmap.GetMostCommonBeatLength()` 的回落是同一个 `DEFAULT_BEAT_LENGTH`（`Beatmap.cs:80-115`）。
// 以前这里给 null，楔形显示「—」。
test('D81：没有正拍长计时线时 BPM 回落到 60（官方 TimingControlPoint.DEFAULT），不是「—」', () => {
  const objects = '100,100,0,1,0,0:0:0:0:\n200,200,4000,1,0,0:0:0:0:'
  const onlyInherited = buildSongSelectDetails(map(0, objects, '0,-100,4,2,0,50,0,0'))
  assert.deepEqual([onlyInherited.bpmMin, onlyInherited.bpmMax, onlyInherited.bpmCommon], [60, 60, 60])
  assert.equal(formatSongBpm(onlyInherited), '60')
  assert.equal(formatSongBpm(onlyInherited, 1.5), '90', '变速仍照常作用在回落值上（60 × 1.5）')

  const noTimingLines = buildSongSelectDetails(map(0, objects, ''))
  assert.deepEqual([noTimingLines.bpmMin, noTimingLines.bpmMax, noTimingLines.bpmCommon], [60, 60, 60])
  assert.equal(formatSongBpm(noTimingLines), '60')

  // 对照：有红线时回落**不**介入，值仍来自红线（500 ms 拍长 = 120 BPM）。
  const withRedLine = buildSongSelectDetails(map(0, objects, '0,500,4,2,0,50,1,0'))
  assert.deepEqual([withRedLine.bpmMin, withRedLine.bpmMax, withRedLine.bpmCommon], [120, 120, 120])
})

test('duration/BPM rounding preserves C# midpoint-to-even', () => {
  assert.deepEqual([roundHalfToEven(2.5), roundHalfToEven(3.5), roundHalfToEven(-2.5)], [2, 4, -2])
  assert.equal(formatSongLength(2500), '00:02')
  assert.equal(formatSongLength(2999), '00:02')
  assert.equal(formatSongLength(5000, 2), '00:02')
  assert.equal(formatSongLength(61_000), '01:01')
  assert.equal(formatSongLength(3_600_000), '01:00:00')
})

test('difficulty readouts use the official "0.##" format, not fixed two decimals', () => {
  // 官方 `BeatmapTitleWedge.StatisticDifficulty.cs:158` 的 `ToLocalisableString("0.##")`：
  // 最多两位小数，末尾的 0 与孤立的小数点都去掉——不是把 `8.00` 截成 `8.00`。
  assert.equal(formatStatValue(4), '4')
  assert.equal(formatStatValue(5.2), '5.2')
  assert.equal(formatStatValue(10), '10')
  assert.equal(formatStatValue(1.8666), '1.87')
})

test('mode fields and taiko SS describe gameplay scalar changes rather than audio rate', () => {
  const stats = { cs: 4, ar: 9, od: 5, hp: 5 }
  assert.deepEqual(songSelectDisplayAttributes('catch', stats, stats, []).map((field) => field.label), ['CS', 'AR', 'HP'])
  assert.deepEqual(songSelectDisplayAttributes('mania', stats, stats, []).map((field) => field.label), ['KC', 'OD', 'HP'])
  assert.equal(songSelectDisplayAttributes('taiko', stats, stats, ['DT']).find((field) => field.label === 'SS')?.value, 1)
  assert.equal(songSelectDisplayAttributes('taiko', stats, stats, ['HR']).find((field) => field.label === 'SS')?.value, 1.4 * 4 / 3)
})

test('mania：KC 是转谱后的有效列数（官方 KC 原值 = ManiaBeatmapConverter.GetColumnCount = TotalColumns，ManiaRuleset.cs:458、463，ManiaBeatmapConverter.cs:104-116）：CS 11 → 10，CS 12 → 12；拔线：KC 改回 totalColumnsFromCircleSize ⇒ CS 11 得 11，这里红', () => {
  const keysFor = (cs: number) => songSelectDisplayAttributes('mania', { cs, ar: 9, od: 5, hp: 5 }, { cs, ar: 9, od: 5, hp: 5 }, []).find((field) => field.label === 'KC')?.value
  assert.equal(keysFor(11), 10)
  assert.equal(keysFor(12), 12)
})

test('score multiplier text follows ModUtils.FormatScoreMultiplier, not toFixed', () => {
  // 官方 `ModUtils.cs:272-281`：>1 先 `Math.Ceiling(Math.Round(x * 100, 4)) / 100`，
  // 否则 `Math.Floor(...)`，最后 `"0.00x"`。向上取整这一步是给 1.12 × 1.06 这类乘积用的：
  // 浮点乘积 1.1872000000000001 若不先按四位舍入，`Math.ceil(x * 100)` 会取到 119。
  assert.equal(formatScoreMultiplier(1.09), '1.09x')
  assert.equal(formatScoreMultiplier(0.8), '0.80x')
  assert.equal(formatScoreMultiplier(1), '1.00x')
  assert.equal(formatScoreMultiplier(1.12 * 1.06), '1.19x')
  assert.equal(formatScoreMultiplier(0.5 * 0.8), '0.40x')
})

test('score multiplier uses the mode calculator and the un-modded difficulty', () => {
  const stats = { cs: 4, ar: 9, od: 5, hp: 5 }
  // osu 的 `OsuScoreMultiplierCalculator` 里 HR 是恒定 1.09（`modScoreMultiplier.ts:112`）；
  // 一个 mod 都不选时引擎直接返回 1（`scoreMultiplier.ts:89`）。
  assert.equal(scoreMultiplierForMods('osu', stats, ['HR']), 1.09)
  assert.equal(scoreMultiplierForMods('osu', stats, []), 1)
})

// 22i：倍率读选中集合里的设置值。期望值按官方 `OsuScoreMultiplierCalculatorV2.cs` 手算：
//   DT `(trunc(1.2×10)/10 − 1) × 0.46 + 1 − 0.01`（:134-139，速率不是 1.5 / 1.0 扣 0.01）= 1.082；
//   HD `1.04 − 0.02`（:143-146，OnlyFadeApproachCircles）= 1.02；EZ `max(0.4, 0.8 − 0.1 × (5 − 2))`（:116）= 0.5。
test('score multiplier reads the selected mod settings (22i)', () => {
  const stats = { cs: 4, ar: 9, od: 5, hp: 5 }
  assert.ok(Math.abs(scoreMultiplierForMods('osu', stats, ['DT'], { DT: { speed_change: 1.2, adjust_pitch: false } }) - 1.082) < 1e-9)
  assert.ok(Math.abs(scoreMultiplierForMods('osu', stats, ['HD'], { HD: { only_fade_approach_circles: true } }) - 1.02) < 1e-9)
  assert.ok(Math.abs(scoreMultiplierForMods('osu', stats, ['EZ'], { EZ: { retries: 5 } }) - 0.5) < 1e-9)
  assert.ok(Math.abs(scoreMultiplierForMods('osu', stats, ['DT'], {}) - 1.23) < 1e-9) // 默认 1.5：(1.5 − 1) × 0.46 + 1
})
