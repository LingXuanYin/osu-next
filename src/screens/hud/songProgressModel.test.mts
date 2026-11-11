// 07b：Argon 进度条的时间文字与难度图（官方 `SongProgressInfo.cs`、`ArgonSongProgressGraph.cs`、`SegmentedGraph.cs`，`pinned-b11b274d`）。
//   - 时间文字：当前 = `⌊(时间 − 开始) / 1000⌋` 秒、剩余 = `结束 − 时间` 毫秒，都按 `[-]分:秒`（秒两位）写（`SongProgressInfo.cs:145-160`、`:166`）。
//   - 难度图：200 格（`display_granularity`），格宽 = (最后 − 最先 + 1) / 200；每个物件给 [起点格, 终点格] 各 +1（`ArgonSongProgressGraph.cs:30-49`）。
//     5 层（`tier_count`）：层 = ⌊值 / 最大值 × 5⌋；第 t 层画所有「层 ≥ t」的连续段（`SegmentedGraph.cs:118-153`），所以第 0 层总是整条。
//     每层颜色是灰 0.2、透明度 0.1，叠加混合（`:64`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { formatInfoTime, graphObjectsOf, graphSegments, infoTexts } from './songProgressModel.ts'

test('时间文字格式：分:秒，秒两位；负数带减号', () => {
  assert.equal(formatInfoTime(150500), '2:30')
  assert.equal(formatInfoTime(59999), '0:59')
  assert.equal(formatInfoTime(60000), '1:00')
  assert.equal(formatInfoTime(0), '0:00')
  assert.equal(formatInfoTime(-4000), '-0:04')
  assert.equal(formatInfoTime(3600000), '60:00')
})

test('时间文字：前奏段当前为负（秒取下整），剩余是到结束的毫秒', () => {
  // 开始 4000、结束 124000；时间 500：当前 = ⌊−3.5⌋ = −4 秒；剩余 123500 ms。
  assert.deepEqual(infoTexts(500, 4000, 124000), { current: '-0:04', left: '2:03' })
  // 时间 64500：当前 60.5 秒 → 1:00；剩余 59500 ms → 0:59（秒数截断，不进位）。
  assert.deepEqual(infoTexts(64500, 4000, 124000), { current: '1:00', left: '0:59' })
})

test('难度图：三个物件落在头、尾与中间的格；第 0 层整条，其余层只有有物件的格', () => {
  const objects = [
    { startMs: 0, endMs: 0 },
    { startMs: 1000, endMs: 1000 },
    { startMs: 2000, endMs: 2000 },
  ]
  // 格宽 = 2001 / 200 = 10.005：0 → 0 格；1000 → ⌊99.95⌋ = 99 格；2000 → ⌊199.9⌋ = 199 格。三格各为 1 = 最大值 → 层 5 ≥ 每一层。
  const segs = graphSegments(objects, 0, 2000)
  assert.deepEqual(segs.filter((s) => s.tier === 0), [{ tier: 0, start: 0, end: 1 }])
  for (const tier of [1, 2, 3, 4]) {
    assert.deepEqual(
      segs.filter((s) => s.tier === tier),
      [
        { tier, start: 0, end: 0.005 },
        { tier, start: 0.495, end: 0.5 },
        { tier, start: 0.995, end: 1 },
      ],
    )
  }
})

test('难度图：密度不同的格落在不同层（值 2 / 最大 2 → 层 5；值 1 / 最大 2 → 层 2）', () => {
  // 0 时刻两个物件（格 0 值 2），2000 时刻一个（格 199 值 1）：最大 2。
  const objects = [
    { startMs: 0, endMs: 0 },
    { startMs: 0, endMs: 0 },
    { startMs: 2000, endMs: 2000 },
  ]
  const segs = graphSegments(objects, 0, 2000)
  const of = (tier: number) => segs.filter((s) => s.tier === tier).map((s) => [s.start, s.end])
  assert.deepEqual(of(1), [[0, 0.005], [0.995, 1]])
  assert.deepEqual(of(2), [[0, 0.005], [0.995, 1]])
  assert.deepEqual(of(3), [[0, 0.005]])
  assert.deepEqual(of(4), [[0, 0.005]])
})

test('难度图：长物件跨过的每一格都 +1；没有物件时没有段', () => {
  // 一个 0–1000 的长条：格宽 1001 / 200 = 5.005；0 → 格 0，1000 → ⌊199.8⌋ = 199：200 格全 +1 → 最大值 1，所有层的段都是整条。
  const segs = graphSegments([{ startMs: 0, endMs: 1000 }], 0, 1000)
  for (const tier of [0, 1, 2, 3, 4]) assert.deepEqual(segs.filter((s) => s.tier === tier), [{ tier, start: 0, end: 1 }])
  assert.deepEqual(graphSegments([], 0, 0), [])
})

test('难度图的物件区间：单点取起点；转盘取结束时刻；滑条取完整行程（长度 100、SliderMultiplier 1、500 ms 一拍 ⇒ 500 ms）', () => {
  // 滑条行程 = 长度 / (SliderMultiplier × 100 × SV) × 拍长 = 100 / 100 × 500 = 500（`parser.ts` 的 `sliderDurationMs`，手算同值）。
  const text = [
    'osu file format v14',
    '[General]',
    'Mode: 0',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1',
    'SliderTickRate:1',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '[HitObjects]',
    '100,100,1000,1,0,0:0:0:0:',
    '256,192,2000,12,0,2600,0:0:0:0:',
    '100,100,3000,2,0,L|200:100,1,100',
  ].join('\n')
  const beatmap = parseBeatmap(text, { applyOffsets: false, onWarning: () => {} })
  assert.deepEqual(graphObjectsOf(beatmap), [
    { startMs: 1000, endMs: 1000 },
    { startMs: 2000, endMs: 2600 },
    { startMs: 3000, endMs: 3500 },
  ])
})
