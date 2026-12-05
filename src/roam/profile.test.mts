// 画像：本地成绩 ⋈ 库 meta（按 beatmapMd5）。建议星级是 62 分位 ±0.45，下限 0.5（上游 OsuApiClient.cs:44-57）。数值是手算的绝对值。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import { buildProfile, MIN_PROFILE_SAMPLES, RECENT_SKIPS, SKIP_DECAY, type ProfileHistoryEntry, type ProfileMeta, type ProfileScore } from './profile.ts'

type D = ProfileMeta['sets'][number]
const d = (md5: string, over: Partial<D> = {}): D => ({ beatmapMd5: md5, mode: 'osu', starRating: 4, lengthMs: 120_000, creator: 'M', keyCount: 0, cs: 4, ...over })
const lib = (...diffs: D[]): ProfileMeta[] => diffs.map((x) => ({ sets: [x] }))
const pass = (md5: string): ProfileScore => ({ beatmapMd5: md5, rank: ScoreRank.A })
const fail = (md5: string): ProfileScore => ({ beatmapMd5: md5, rank: ScoreRank.F })
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`)

/** n 张不同的 osu 难度，星级依次给定。 */
const stars = (...values: number[]) => {
  const diffs = values.map((s, i) => d(`m${i}`, { starRating: s }))
  return { diffs, scores: diffs.map((x) => pass(x.beatmapMd5)) }
}

test('建议星级：62 分位（线性插值）±0.45。星级 1..6：下标 (6-1)*0.62 = 3.1，取 4 + 0.1*(5-4) = 4.1，区间 [3.65, 4.55]', () => {
  const { diffs, scores } = stars(1, 2, 3, 4, 5, 6)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  assert.equal(p.sampleSize, 6)
  near(p.suggestedStars![0], 3.65)
  near(p.suggestedStars![1], 4.55)
})

test('建议星级：与成绩顺序无关（先排序）；5 个样本刚好够：中心取第 3 个再插值 (5-1)*0.62 = 2.48 -> 3 + 0.48*(4-3)', () => {
  const { diffs, scores } = stars(5, 1, 4, 2, 3)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  near(p.suggestedStars![0], 3.48 - 0.45)
  near(p.suggestedStars![1], 3.48 + 0.45)
})

test('建议星级：下限 0.5（中心 0.6 时 0.15 夹到 0.5，上限仍是 1.05）', () => {
  const { diffs, scores } = stars(0.6, 0.6, 0.6, 0.6, 0.6)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  near(p.suggestedStars![0], 0.5)
  near(p.suggestedStars![1], 1.05)
})

test('样本少于 5：建议星级是 null（冷启动，界面上的建议不动），但「玩过」照记；#120 口味项照算，权重按样本数渐进（4/5）', () => {
  const { diffs, scores } = stars(3, 4, 5, 6)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  assert.equal(p.sampleSize, 4)
  assert.equal(p.suggestedStars, null)
  assert.equal(p.preferredLengthSec, 120)
  near(p.tasteStars!, 4 + 0.86 * (5 - 4)) // (4-1)*0.62 = 1.86
  near(p.tasteWeight, 4 / MIN_PROFILE_SAMPLES)
  assert.deepEqual([...p.playedMd5].sort(), ['m0', 'm1', 'm2', 'm3'])
})

test('只算本模式；mania 再按键数（maniaKeys 为 null 不限）。别的模式 / 键数的成绩不进样本，但算「玩过」', () => {
  const diffs = [
    ...[3, 3.5, 4, 4.5, 5].map((s, i) => d(`k4-${i}`, { mode: 'mania', keyCount: 4, starRating: s })),
    d('k7', { mode: 'mania', keyCount: 7, starRating: 9 }),
    d('std', { mode: 'osu', starRating: 9 }),
  ]
  const scores = diffs.map((x) => pass(x.beatmapMd5))
  const four = buildProfile(scores, lib(...diffs), 'mania', 4)
  assert.equal(four.sampleSize, 5)
  // 排序后 [3,3.5,4,4.5,5]：(5-1)*0.62 = 2.48 -> 4 + 0.48*(4.5-4) = 4.24
  near(four.suggestedStars![0], 4.24 - 0.45)
  near(four.suggestedStars![1], 4.24 + 0.45)
  const any = buildProfile(scores, lib(...diffs), 'mania', null)
  assert.equal(any.sampleSize, 6, '键数不限：4K 五张加 7K 一张；osu 那张不算')
})

test('mania 键数不限时 7K 也进样本；keyCount 缺失（旧记录）时按 round(cs)', () => {
  const diffs = [
    d('a', { mode: 'mania', keyCount: 4, starRating: 3 }),
    d('b', { mode: 'mania', keyCount: 7, starRating: 3 }),
    d('c', { mode: 'mania', keyCount: undefined, cs: 6.2, starRating: 3 }),
    d('d', { mode: 'mania', keyCount: 5, starRating: 3 }),
    d('e', { mode: 'mania', keyCount: 4, starRating: 3 }),
  ]
  const scores = diffs.map((x) => pass(x.beatmapMd5))
  assert.equal(buildProfile(scores, lib(...diffs), 'mania', null).sampleSize, 5)
  assert.equal(buildProfile(scores, lib(...diffs), 'mania', 6).sampleSize, 1, '只有 cs=6.2 那张算 6K')
})

test('starRating = 0（没算出来）不进星级样本', () => {
  const { diffs, scores } = stars(0, 3, 3, 3, 3, 3)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  assert.equal(p.sampleSize, 5)
  near(p.suggestedStars![0], 3 - 0.45)
})

test('失败局（rank F）计入「玩过」，不计入星级样本；同一张谱面打很多遍只算一份样本', () => {
  const { diffs, scores } = stars(3, 3, 3, 3, 3)
  const extra = [fail('m0'), pass('m1'), pass('m1'), fail('failed-only')]
  const p = buildProfile([...scores, ...extra], lib(...diffs, d('failed-only', { starRating: 9 })), 'osu', null)
  assert.equal(p.sampleSize, 5)
  assert.ok(p.playedMd5.has('failed-only'))
  near(p.suggestedStars![1], 3.45)
})

test('库里已经没有的谱面（删了）：只算「玩过」，不进样本', () => {
  const { diffs, scores } = stars(3, 3, 3, 3, 3)
  const p = buildProfile([...scores, pass('deleted')], lib(...diffs), 'osu', null)
  assert.equal(p.sampleSize, 5)
  assert.ok(p.playedMd5.has('deleted'))
})

test('偏好时长：样本里长度（秒）的中位数，偶数个取中间两个的插值；长度 0 的不算', () => {
  const lens = [60, 90, 120, 150, 180, 210].map((s) => s * 1000)
  const diffs = lens.map((l, i) => d(`m${i}`, { lengthMs: l }))
  const odd = buildProfile(diffs.slice(0, 5).map((x) => pass(x.beatmapMd5)), lib(...diffs), 'osu', null)
  assert.equal(odd.preferredLengthSec, 120)
  const even = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(...diffs), 'osu', null)
  assert.equal(even.preferredLengthSec, 135)
})

test('谱师计频：不分大小写，每张谱面算一次', () => {
  const diffs = [d('a', { creator: 'Aa' }), d('b', { creator: 'aa' }), d('c', { creator: 'B' }), d('d', { creator: 'B' }), d('e', { creator: 'AA' })]
  const p = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(...diffs), 'osu', null)
  assert.deepEqual([...p.mapperFrequency].sort(), [['aa', 3], ['b', 2]])
})

test('空输入：样本 0、没有建议', () => {
  const p = buildProfile([], [], 'osu', null)
  assert.equal(p.sampleSize, 0)
  assert.equal(p.suggestedStars, null)
  assert.equal(p.playedMd5.size, 0)
  assert.equal(p.tasteStars, null)
  assert.equal(p.tasteWeight, 0)
  assert.equal(p.avoidSetIds.size, 0)
  assert.equal(p.skipMappers.size, 0)
  assert.deepEqual(p.skipStars, [])
})

// ---- #120：漫游历史进画像 -------------------------------------------------------------------------------------------------------

let seq = 0
const h = (outcome: ProfileHistoryEntry['outcome'], over: Partial<ProfileHistoryEntry> = {}): ProfileHistoryEntry => {
  seq += 1
  return { setId: 700 + seq, md5: `h${seq}`, stars: 4, mode: 'osu', outcome, at: seq, creator: 'HistMapper', lengthSec: 100, keys: 0, ...over }
}

test('#120 正向口味：漫游历史里亲手打完的局（真人局、最后由人打完的辅助局）与成绩一起进星级中心、偏好时长、谱师频次；1 个样本就有中心，权重 1/5、2/5…', () => {
  const history = [
    h('played', { stars: 5, lengthSec: 100, creator: 'Xx' }),
    h('assisted', { stars: 6, lengthSec: 200, creator: 'xx' }),
    h('assisted', { stars: 9, creator: 'auto-ended', endedUnderAuto: true }),
    h('auto', { stars: 9, creator: 'auto' }),
    h('skipped', { stars: 9, creator: 'skip' }),
    h('listened', { stars: 9, creator: 'listen' }),
    h('recommended', { stars: 9, creator: 'rec' }),
    h('played', { stars: 9, mode: 'taiko', creator: 'other-mode' }),
  ]
  const p = buildProfile([], [], 'osu', null, history)
  assert.equal(p.sampleSize, 0, '成绩样本没变（界面上的建议星级照旧只看成绩）')
  assert.equal(p.suggestedStars, null)
  near(p.tasteStars!, 5 + 0.62 * (6 - 5))
  near(p.tasteWeight, 2 / MIN_PROFILE_SAMPLES)
  assert.equal(p.preferredLengthSec, 150)
  assert.deepEqual([...p.mapperFrequency], [['xx', 2]])

  const one = buildProfile([], [], 'osu', null, [h('played', { stars: 4.2 })])
  near(one.tasteStars!, 4.2)
  near(one.tasteWeight, 1 / MIN_PROFILE_SAMPLES)
})

test('#120 正向口味：同一张谱面在成绩库与历史里各有一笔只算一份；库 meta 认得这张难度时用 meta 的字段', () => {
  const { diffs, scores } = stars(3)
  const history = [h('played', { md5: 'm0', stars: 7, creator: 'ignored' }), h('played', { md5: 'm-lib', stars: 8, creator: 'ignored', lengthSec: 1 })]
  const p = buildProfile(scores, lib(...diffs, d('m-lib', { starRating: 5, creator: 'FromMeta', lengthMs: 300_000 })), 'osu', null, history)
  assert.equal(p.sampleSize, 1)
  near(p.tasteWeight, 2 / MIN_PROFILE_SAMPLES)
  near(p.tasteStars!, 3 + 0.62 * (5 - 3))
  assert.deepEqual([...p.mapperFrequency].sort(), [['frommeta', 1], ['m', 1]])
  assert.equal(p.preferredLengthSec, 210)
})

test('#120 正向口味：mania 按键数；历史记了键数且对不上的不算，没记的（旧记录）也不算', () => {
  const history = [h('played', { mode: 'mania', keys: 4, stars: 3 }), h('played', { mode: 'mania', keys: 7, stars: 9 }), h('played', { mode: 'mania', keys: undefined, stars: 9 })]
  const four = buildProfile([], [], 'mania', 4, history)
  near(four.tasteStars!, 3)
  near(four.tasteWeight, 1 / MIN_PROFILE_SAMPLES)
  const any = buildProfile([], [], 'mania', null, history)
  near(any.tasteWeight, 3 / MIN_PROFILE_SAMPLES) // 键数不限：都算
})

test('#120 跨会话去重：历史里玩过、辅助、自动、跳过、听过的集合（不分模式）进 avoidSetIds；只推荐过的不进', () => {
  const history = [
    h('played', { setId: 1 }),
    h('assisted', { setId: 2 }),
    h('auto', { setId: 3 }),
    h('skipped', { setId: 4, mode: 'mania' }),
    h('listened', { setId: 5 }),
    h('recommended', { setId: 6 }),
  ]
  assert.deepEqual([...buildProfile([], [], 'osu', null, history).avoidSetIds].sort(), [1, 2, 3, 4, 5])
})

test('#120 负反馈：本模式最近的跳过（至多 RECENT_SKIPS 条，新的权重 1，往前每条乘 SKIP_DECAY）记下谱师与星级', () => {
  assert.equal(RECENT_SKIPS, 10)
  assert.ok(SKIP_DECAY > 0.5 && SKIP_DECAY < 1)
  const history = [
    h('skipped', { creator: 'Alpha', stars: 4, at: 300 }),
    h('skipped', { creator: 'alpha', stars: 4.5, at: 200 }),
    h('skipped', { creator: 'Bravo', stars: 6, at: 100, mode: 'taiko' }),
    h('played', { creator: 'alpha', at: 400 }),
  ]
  const p = buildProfile([], [], 'osu', null, history)
  near(p.skipMappers.get('alpha')!, 1 + SKIP_DECAY)
  assert.equal(p.skipMappers.has('bravo'), false, '别的模式的跳过不算')
  assert.deepEqual(p.skipStars.map((x) => x.stars), [4, 4.5])
  near(p.skipStars[1]!.weight, SKIP_DECAY)

  const many = Array.from({ length: 14 }, (_, i) => h('skipped', { creator: 'c', at: 1000 - i }))
  const capped = buildProfile([], [], 'osu', null, many)
  assert.equal(capped.skipStars.length, RECENT_SKIPS)
  near(capped.skipMappers.get('c')!, Array.from({ length: RECENT_SKIPS }, (_, i) => SKIP_DECAY ** i).reduce((a, b) => a + b, 0))
  const noCreator = buildProfile([], [], 'osu', null, [h('skipped', { creator: undefined })])
  assert.equal(noCreator.skipMappers.size, 0, '旧记录没记谱师：只记星级')
  assert.equal(noCreator.skipStars.length, 1)
})
