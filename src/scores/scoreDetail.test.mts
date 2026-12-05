// 30 号票：成绩详情页的数据入口（`loadScoreDetail`）。
//
// 测的是它的外部行为：给一条成绩记录加上「怎么读到谱面、怎么读到回放」，它交出详情页要显示的东西——
// 能重新模拟时是回放重新算出的终局，不能时是存档里本来就有的字段加一个不能的原因（不崩、不给错的数）。
// 期望值来自手算（命中偏差 +12 / −9 / +4 ms，三个圆圈全部 Great），不从被测代码里推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { HitResult } from '../scoring/hitResult.ts'
import type { StoredScoreRecord } from './types.ts'
import { loadScoreDetail, statsUnavailableMessage, statsUnavailableMessageCountsStored, type StatsUnavailableReason } from './scoreDetail.ts'

const OSU_THREE_CIRCLES = `osu file format v14

[General]
Mode: 0

[Metadata]
Title:detail
Artist:detail
Creator:detail
Version:detail

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1000,1,0,0:0:0:0:
100,100,1500,1,0,0:0:0:0:
300,300,2000,1,0,0:0:0:0:
`

function beatmap(): Beatmap {
  return parseBeatmap(OSU_THREE_CIRCLES, { onWarning: () => {} })
}

/** 三个圆圈各按在 +12 / −9 / +4 ms，每次按下 1 ms 后松开。 */
function replay(mods: readonly string[] = []): Replay {
  const circles = [
    { x: 256, y: 192, t: 1000 + 12 },
    { x: 100, y: 100, t: 1500 - 9 },
    { x: 300, y: 300, t: 2000 + 4 },
  ]
  const frames = circles.flatMap((c) => [
    { timeMs: c.t, action: { kind: 'down', x: c.x, y: c.y, timeMs: c.t } },
    { timeMs: c.t + 1, action: { kind: 'up', x: c.x, y: c.y, timeMs: c.t + 1 } },
  ])
  return { formatVersion: 1, mode: 'osu', mods, frames }
}

/** 存档里的数故意取成与重新模拟不同的值（总分 1、准确率 0.5、连击 1、评级 D）：详情页读到的若是这些，就说明它读了存档、没有重新算。 */
function record(overrides: Partial<StoredScoreRecord> = {}): StoredScoreRecord {
  return {
    id: 'r1',
    beatmapMd5: 'md5',
    mode: 'osu',
    title: 'detail',
    artist: 'detail',
    version: 'detail',
    totalScore: 1,
    accuracy: 0.5,
    highestCombo: 1,
    rank: ScoreRank.D,
    mods: [],
    playedAt: 1_700_000_000_000,
    ...overrides,
  }
}

test('能重新模拟：统计由回放重新算出，不读存档里的数', async () => {
  const detail = await loadScoreDetail({
    record: record(),
    loadBeatmap: async () => beatmap(),
    getReplay: async () => replay(),
  })
  assert.equal(detail.kind, 'resimulated')
  assert.ok(detail.kind === 'resimulated')
  assert.deepEqual(
    detail.state.hitEvents.map((e) => e.timeOffsetMs),
    [12, -9, 4],
  )
  assert.equal(detail.state.scoreResultCounts.get(HitResult.Great), 3)
  assert.equal(detail.state.highestCombo, 3)
  assert.ok(detail.state.totalScore > 1, `总分应是重新算出的，实得 ${detail.state.totalScore}`)
  assert.equal(detail.state.accuracy, 1)
  assert.equal(detail.state.rank, ScoreRank.X)
  assert.equal(detail.beatmap.metadata.title, 'detail')
  assert.equal(detail.replay.frames.length, 6)
})

test('回放自带的 mods 决定怎么重新模拟：同一份回放开 DT，命中事件的速率是 1.5', async () => {
  const detail = await loadScoreDetail({
    record: record({ mods: ['DT'] }),
    loadBeatmap: async () => beatmap(),
    getReplay: async () => replay(['DT']),
  })
  assert.ok(detail.kind === 'resimulated')
  assert.deepEqual(
    detail.state.hitEvents.map((e) => e.gameplayRate),
    [1.5, 1.5, 1.5],
  )
})

test('谱面库里找不到这份难度：给出存档里的数与原因', async () => {
  const detail = await loadScoreDetail({
    record: record({ totalScore: 777 }),
    loadBeatmap: async () => null,
    getReplay: async () => replay(),
  })
  assert.ok(detail.kind === 'unavailable')
  assert.equal(detail.reason, 'beatmapMissing')
  assert.equal(detail.state.totalScore, 777)
})

test('回放数据找不到：谱面照常交出，原因是回放缺失', async () => {
  const detail = await loadScoreDetail({
    record: record({ totalScore: 777 }),
    loadBeatmap: async () => beatmap(),
    getReplay: async () => undefined,
  })
  assert.ok(detail.kind === 'unavailable')
  assert.equal(detail.reason, 'replayMissing')
  assert.equal(detail.state.totalScore, 777)
  assert.equal(detail.beatmap?.metadata.title, 'detail')
})

test('回放放不下去（存档里的帧损坏）：不抛出，原因是重新模拟失败', async () => {
  const broken: Replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [{ timeMs: 1000, action: undefined }] }
  const warn = console.warn
  console.warn = () => {}
  try {
    const detail = await loadScoreDetail({
      record: record({ totalScore: 777 }),
      loadBeatmap: async () => beatmap(),
      getReplay: async () => broken,
    })
    assert.ok(detail.kind === 'unavailable')
    assert.equal(detail.reason, 'resimFailed')
    assert.equal(detail.state.totalScore, 777)
  } finally {
    console.warn = warn
  }
})

// 48o（所有者 2026-11-14 裁定 C）：成绩记录存了判定计数（`statistics` / `maximumStatistics`）时，详情页的判定计数一律读存档值；
// 命中事件（分布、UR、热力图）仍由回放现算；旧记录（没有这两个字段）照旧——能重新模拟时用重算值，不能时没有判定计数。
// 存档计数故意取成与重新模拟不同的值（Great 99、Miss 4）：读到的若是这些，就说明读了存档、没有重新算。

test('48o 能重新模拟、存档带判定计数：判定计数与满数读存档值；命中事件仍由回放现算', async () => {
  const detail = await loadScoreDetail({
    record: record({ statistics: { Great: 99, Miss: 4 }, maximumStatistics: { Great: 103 } }),
    loadBeatmap: async () => beatmap(),
    getReplay: async () => replay(),
  })
  assert.ok(detail.kind === 'resimulated')
  assert.equal(detail.judgementCounts, 'stored')
  assert.deepEqual([...detail.state.scoreResultCounts], [[HitResult.Great, 99], [HitResult.Miss, 4]])
  assert.deepEqual([...detail.state.maximumResultCounts], [[HitResult.Great, 103]])
  assert.deepEqual(detail.state.hitEvents.map((e) => e.timeOffsetMs), [12, -9, 4], '命中事件仍是回放算出的')
  assert.equal(detail.state.highestCombo, 3, '其余照旧由回放重新算')
})

test('48o 能重新模拟、旧记录（没有 statistics）：判定计数是重算值', async () => {
  const detail = await loadScoreDetail({ record: record(), loadBeatmap: async () => beatmap(), getReplay: async () => replay() })
  assert.ok(detail.kind === 'resimulated')
  assert.equal(detail.judgementCounts, 'resimulated')
  assert.equal(detail.state.scoreResultCounts.get(HitResult.Great), 3)
})

test('48o 回放缺失 / 重新模拟失败、存档带判定计数：同样读存档值', async () => {
  const stored = { statistics: { Great: 7 }, maximumStatistics: { Great: 7 } }
  const missing = await loadScoreDetail({ record: record(stored), loadBeatmap: async () => beatmap(), getReplay: async () => undefined })
  assert.ok(missing.kind === 'unavailable')
  assert.equal(missing.judgementCounts, 'stored')
  assert.equal(missing.state.scoreResultCounts.get(HitResult.Great), 7)

  const broken: Replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [{ timeMs: 1000, action: undefined }] }
  const warn = console.warn
  console.warn = () => {}
  try {
    const failed = await loadScoreDetail({ record: record(stored), loadBeatmap: async () => beatmap(), getReplay: async () => broken })
    assert.ok(failed.kind === 'unavailable')
    assert.equal(failed.reason, 'resimFailed')
    assert.equal(failed.judgementCounts, 'stored')
    assert.equal(failed.state.scoreResultCounts.get(HitResult.Great), 7)
  } finally {
    console.warn = warn
  }
})

test('48o 带判定计数的成绩，说明里不再说判定计数算不出来；没有判定计数的仍说', () => {
  const withCounts = statsUnavailableMessageCountsStored('replayMissing')
  const without = statsUnavailableMessage('replayMissing')
  assert.notEqual(withCounts, without)
  assert.match(without, /判定计数/)
  assert.match(withCounts, /命中分布/)
  assert.doesNotMatch(withCounts.split('。')[0]!, /判定计数/, '第一句说算不出来的东西，不含判定计数')
  assert.match(withCounts, /回放/, '原因照写')
})

test('#50 D2 官方成绩的说明：数值来自 osu!，不说「存档里记下的」', () => {
  for (const message of [statsUnavailableMessage('onlineScore'), statsUnavailableMessageCountsStored('onlineScore')]) {
    assert.doesNotMatch(message, /存档/)
    assert.match(message, /来自 osu!/)
  }
  assert.match(statsUnavailableMessageCountsStored('replayMissing'), /存档里记下的/, '本地成绩照旧')
})

test('每种原因都有一句不一样的说明，点明各自的原因，而不是「看回放后可用」', () => {
  const reasons: StatsUnavailableReason[] = ['beatmapMissing', 'replayMissing', 'resimFailed', 'onlineScore']
  const messages = reasons.map(statsUnavailableMessage)
  assert.equal(new Set(messages).size, reasons.length)
  for (const message of messages) assert.ok(message.length > 0)
  for (const message of messages) assert.doesNotMatch(message, /看.*回放后/)
  assert.match(statsUnavailableMessage('beatmapMissing'), /谱面库/)
  assert.match(statsUnavailableMessage('replayMissing'), /回放数据找不到/)
  assert.match(statsUnavailableMessage('resimFailed'), /重新模拟失败/)
  assert.match(statsUnavailableMessage('onlineScore'), /osu! 官方成绩/)
})

test('#50 D2 官方成绩（没有本地回放）：不读回放，原因是 onlineScore；判定计数读记录里照搬的官方计数', async () => {
  let replayAsked = 0
  const detail = await loadScoreDetail({
    record: record({ id: 'online:4001', totalScore: 987_654, statistics: { Great: 2, Miss: 1 }, maximumStatistics: { Great: 3 } }),
    loadBeatmap: async () => beatmap(),
    getReplay: async () => {
      replayAsked++
      return replay()
    },
    noReplay: 'onlineScore',
  })
  assert.equal(replayAsked, 0)
  assert.ok(detail.kind === 'unavailable')
  assert.equal(detail.reason, 'onlineScore')
  assert.equal(detail.judgementCounts, 'stored')
  assert.equal(detail.state.totalScore, 987_654)
  assert.equal(detail.state.scoreResultCounts.get(HitResult.Great), 2)
  assert.equal(detail.beatmap?.metadata.title, 'detail')
})
