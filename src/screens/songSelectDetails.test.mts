import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBeatmap } from '../beatmap/parser.ts'
import { buildSongSelectDetails, formatScoreMultiplier, formatSongLength, formatSongBpm, formatStatValue, roundDisplayValue, scoreMultiplierForMods, songSelectDisplayAttributes } from './songSelectDetails.ts'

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

test('duration/BPM rounding preserves C# midpoint-to-even', () => {
  assert.deepEqual([roundDisplayValue(2.5), roundDisplayValue(3.5), roundDisplayValue(-2.5)], [2, 4, -2])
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
