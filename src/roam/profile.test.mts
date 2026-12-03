// 画像：本地成绩 ⋈ 库 meta（按 beatmapMd5）。建议星级是 62 分位 ±0.45，下限 0.5（上游 OsuApiClient.cs:44-57）。数值是手算的绝对值。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import { buildProfile, type ProfileMeta, type ProfileScore } from './profile.ts'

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

test('样本少于 5：建议星级与偏好时长都是 null（冷启动），但「玩过」照记', () => {
  const { diffs, scores } = stars(3, 4, 5, 6)
  const p = buildProfile(scores, lib(...diffs), 'osu', null)
  assert.equal(p.sampleSize, 4)
  assert.equal(p.suggestedStars, null)
  assert.equal(p.preferredLengthSec, null)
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
})
