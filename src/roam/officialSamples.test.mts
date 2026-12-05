// #50 D2：官方 Best → 漫游画像的样本（`officialSamples.ts`），以及画像接入官方样本后的权重（`profile.ts` 的 `buildProfile(…, official)`）。数值是手算的绝对值。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import type { OnlineScore, OnlineScoreBeatmap } from '../online/osuScores.ts'
import { officialSamplesOf, type OfficialSample } from './officialSamples.ts'
import { buildProfile, MIN_PROFILE_SAMPLES, type ProfileMeta, type ProfileScore } from './profile.ts'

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

test('没有本地成绩：官方 Best 最多算 5 个样本（按星级均匀抽），够出建议星级', () => {
  // 10 条官方：星级 6.0, 6.1 … 6.9。抽 5 个：下标 round(i*9/4) = 0, 2, 5, 7, 9 → 6.0, 6.2, 6.5, 6.7, 6.9。62 分位：(5-1)*0.62 = 2.48 → 6.5 + 0.48*0.2 = 6.596。
  const official = Array.from({ length: 10 }, (_, i) => off(i, 6 + i / 10))
  const p = buildProfile([], [], 'osu', null, [], official)
  assert.equal(p.sampleSize, MIN_PROFILE_SAMPLES)
  assert.equal(p.officialSampleCount, 5)
  near(p.suggestedStars![0], 6.596 - 0.45)
  near(p.suggestedStars![1], 6.596 + 0.45)
  assert.equal(p.mapperFrequency.get('offmapper'), 5)
  assert.equal(p.preferredLengthSec, 60)
  assert.equal(p.tasteWeight, 1)
})

test('不传官方样本时画像与以前完全一样', () => {
  const diffs = [1, 2, 3, 4, 5, 6].map((s, i) => d(`m${i}`, { starRating: s }))
  const a = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null)
  const b = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null, [], [])
  assert.deepEqual(b, a)
  assert.equal(a.officialSampleCount, 0)
})

test('本地样本多时官方最多占本地的一半（总数的 1/3）：本地 20 张 3★ + 官方 100 张 7★，62 分位仍落在本地', () => {
  const diffs = Array.from({ length: 20 }, (_, i) => d(`m${i}`, { starRating: 3 }))
  const official = Array.from({ length: 100 }, (_, i) => off(i, 7))
  const p = buildProfile(diffs.map((x) => pass(x.beatmapMd5)), lib(diffs), 'osu', null, [], official)
  assert.equal(p.officialSampleCount, 10)
  assert.equal(p.sampleSize, 30)
  // 30 个样本：20 个 3★、10 个 7★；(30-1)*0.62 = 17.98 → 下标 17、18 都是 3★。
  near(p.suggestedStars![0], 3 - 0.45)
  // 谱师：本地 20 次 'm'，官方 10 次。
  assert.equal(p.mapperFrequency.get('m'), 20)
  assert.equal(p.mapperFrequency.get('offmapper'), 10)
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
