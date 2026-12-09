// #50 D2：官方 Best → 漫游画像的样本（`officialSamples.ts`），以及画像接入官方样本后的权重（`profile.ts` 的 `buildProfile(…, official)`）。数值是手算的绝对值。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import type { OnlineScore, OnlineScoreBeatmap } from '../online/osuScores.ts'
import { officialSamplesOf, type OfficialSample } from './officialSamples.ts'
import { buildProfile, officialBudget, OFFICIAL_FULL_BUDGET, type ProfileMeta, type ProfileScore } from './profile.ts'
import { BEST_LIMIT } from '../online/osuApi.ts'

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`)

function bm(over: Partial<OnlineScoreBeatmap> = {}): OnlineScoreBeatmap {
  return { id: 75, checksum: 'md5-75', modeInt: 0, stars: 5.5, totalLengthSec: 90, cs: 4, creator: 'MapperA', ...over }
}

function best(over: Partial<OnlineScore> = {}): OnlineScore {
  return {
    id: 1,
    userId: 7,
    username: 'Me',
    avatarUrl: null,
    totalScore: 900_000,
    legacyTotalScore: null,
    accuracy: 0.97,
    maxCombo: 300,
    rank: ScoreRank.A,
    mods: [],
    endedAt: 0,
    passed: true,
    rulesetId: 0,
    statistics: {},
    maximumStatistics: {},
    beatmap: bm(),
    ...over,
  }
}

test('officialSamplesOf：取谱面的星级、长度（秒 → 毫秒）、谱师、md5', () => {
  assert.deepEqual(officialSamplesOf([best()], 'osu', null), [{ md5: 'md5-75', beatmapId: 75, stars: 5.5, lengthMs: 90_000, creator: 'MapperA' }])
})

test('officialSamplesOf：模式不对的不要——谱面模式与成绩模式都要等于漫游模式（转谱的星级是原模式的，不能用）', () => {
  assert.deepEqual(officialSamplesOf([best()], 'taiko', null), [])
  assert.deepEqual(officialSamplesOf([best({ rulesetId: 1 })], 'osu', null), [], '成绩是在 taiko 下打的转谱')
  assert.deepEqual(officialSamplesOf([best({ rulesetId: 1, beatmap: bm({ modeInt: 0 }) })], 'taiko', null), [], 'osu 谱转 taiko')
  assert.equal(officialSamplesOf([best({ rulesetId: 2, beatmap: bm({ modeInt: 2 }) })], 'catch', null).length, 1, 'catch = API 的 fruits = 2')
  assert.equal(officialSamplesOf([best({ rulesetId: null, beatmap: bm({ modeInt: 3 }) })], 'mania', null).length, 1, '成绩缺 ruleset_id 时只看谱面')
})

test('officialSamplesOf：mania 键数取 round(cs)；指定了键数时对不上、或 cs 缺失的不要', () => {
  const four = best({ rulesetId: 3, beatmap: bm({ modeInt: 3, cs: 4 }) })
  const seven = best({ id: 2, rulesetId: 3, beatmap: bm({ id: 76, checksum: 'md5-76', modeInt: 3, cs: 7 }) })
  const noCs = best({ id: 3, rulesetId: 3, beatmap: bm({ id: 77, checksum: 'md5-77', modeInt: 3, cs: null }) })
  assert.deepEqual(officialSamplesOf([four, seven, noCs], 'mania', 4).map((s) => s.beatmapId), [75])
  assert.deepEqual(officialSamplesOf([four, seven, noCs], 'mania', 7).map((s) => s.beatmapId), [76])
  assert.deepEqual(officialSamplesOf([four, seven, noCs], 'mania', null).map((s) => s.beatmapId), [75, 76, 77], '不限键数时都要')
})

test('officialSamplesOf：没有谱面字段、失败的成绩不要；星级 / 长度 / 谱师 / md5 缺失时给 0 / 0 / 空串 / 空串；同一张谱面只取一次', () => {
  assert.deepEqual(officialSamplesOf([best({ beatmap: null })], 'osu', null), [])
  assert.deepEqual(officialSamplesOf([best({ passed: false })], 'osu', null), [])
  assert.deepEqual(officialSamplesOf([best({ rank: ScoreRank.F })], 'osu', null), [])
  assert.deepEqual(officialSamplesOf([best({ beatmap: bm({ stars: null, totalLengthSec: null, creator: null, checksum: null }) })], 'osu', null), [
    { md5: '', beatmapId: 75, stars: 0, lengthMs: 0, creator: '' },
  ])
  assert.equal(officialSamplesOf([best(), best({ id: 9 })], 'osu', null).length, 1)
})

// ---- 画像接入官方样本 ----

type D = ProfileMeta['sets'][number]
const d = (md5: string, over: Partial<D> = {}): D => ({ beatmapMd5: md5, mode: 'osu', starRating: 4, lengthMs: 120_000, creator: 'M', keyCount: 0, cs: 4, ...over })
const lib = (diffs: D[]): ProfileMeta[] => diffs.map((x) => ({ sets: [x] }))
const pass = (md5: string): ProfileScore => ({ beatmapMd5: md5, rank: ScoreRank.A })
const off = (i: number, stars: number, over: Partial<OfficialSample> = {}): OfficialSample => ({ md5: `o${i}`, beatmapId: 1000 + i, stars, lengthMs: 60_000, creator: 'OffMapper', ...over })

test('#216 officialBudget：本地 0 / 10 / 50 / 200 条成绩样本时官方各取 100 / 80 / 25 / 100 个；满额等于 Best 一次拉的条数', () => {
  assert.equal(OFFICIAL_FULL_BUDGET, BEST_LIMIT)
  assert.deepEqual([0, 10, 20, 39, 40, 50, 200].map(officialBudget), [100, 80, 60, 22, 20, 25, 100])
})

test('#216 没有本地成绩：官方 Best 全部进画像（100 条不再截成 5 条），建议星级、谱师、偏好时长都按完整的 Best 算', () => {
  // 100 条官方：星级 4.00, 4.03 … 6.97（i*0.03），谱师 20 位轮流，长度 60..159 秒。全要：62 分位下标 99*0.62 = 61.38 → 4 + 0.03*61.38 = 5.8414。
  const official = Array.from({ length: 100 }, (_, i) => off(i, 4 + i * 0.03, { creator: `Mapper${i % 20}`, lengthMs: (60 + i) * 1000 }))
  const p = buildProfile([], [], 'osu', null, [], official)
  assert.equal(p.officialSampleCount, 100)
  assert.equal(p.sampleSize, 100)
  near(p.suggestedStars![0], 5.8414 - 0.45)
  near(p.suggestedStars![1], 5.8414 + 0.45)
  assert.equal(p.mapperFrequency.size, 20)
  assert.equal(p.mapperFrequency.get('mapper0'), 5)
  // 中位数：长度 60..159 秒，中间两个 109、110 → 109.5。
  assert.equal(p.preferredLengthSec, 109.5)
  assert.equal(p.tasteWeight, 1)
})

test('不传官方样本时画像与以前完全一样', () => {
  const diffs = [1, 2, 3, 4, 5, 6].map((s, i) => d(`m${i}`, { starRating: s }))
  const a = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null)
  const b = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null, [], [])
  assert.deepEqual(b, a)
  assert.equal(a.officialSampleCount, 0)
})

test('#216 本地样本多（50 张）时仍以本地为主：官方 100 张 7★ 只抽 25 张（总数的 1/3），62 分位落在本地', () => {
  const diffs = Array.from({ length: 50 }, (_, i) => d(`m${i}`, { starRating: 3 }))
  const official = Array.from({ length: 100 }, (_, i) => off(i, 7))
  const p = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null, [], official)
  assert.equal(p.officialSampleCount, 25)
  assert.equal(p.sampleSize, 75)
  // 75 个样本：50 个 3★、25 个 7★；(75-1)*0.62 = 45.88 → 下标 45、46 都是 3★。
  near(p.suggestedStars![0], 3 - 0.45)
  assert.equal(p.mapperFrequency.get('m'), 50)
  assert.equal(p.mapperFrequency.get('offmapper'), 25)
})

test('#216 本地样本少（10 张）时官方占大头：官方 100 张 7★ 抽 80 张，62 分位落在官方', () => {
  const diffs = Array.from({ length: 10 }, (_, i) => d(`m${i}`, { starRating: 3 }))
  const official = Array.from({ length: 100 }, (_, i) => off(i, 7))
  const p = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null, [], official)
  assert.equal(p.officialSampleCount, 80)
  near(p.suggestedStars![0], 7 - 0.45)
})

test('本地与官方是同一张谱面（md5 相同）只算一份，用本地的；官方的 md5 全部进「玩过」', () => {
  const diffs = [d('same', { starRating: 2 })]
  const official = [off(1, 9, { md5: 'same' }), off(2, 5), off(3, 5, { md5: '' })]
  const p = buildProfile([pass('same')], lib(diffs), 'osu', null, [], official)
  assert.equal(p.officialSampleCount, 2)
  assert.equal(p.tasteStars !== null, true)
  assert.ok(p.playedMd5.has('same') && p.playedMd5.has('o2'))
  assert.ok(!p.playedMd5.has(''), '没有 md5 的不进「玩过」')
  // 星级样本：本地 2★、官方 5★、5★（9★ 那条与本地重了，丢掉）。
  assert.equal(p.sampleSize, 3)
})
