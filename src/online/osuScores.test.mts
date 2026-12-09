// #50 D2：osu! API 成绩响应（`SoloScoreInfo`、`APIScoresCollection`）的解析。字段名照 MIT 客户端树里的反序列化类型
// （`osu.Game/Online/API/Requests/Responses/SoloScoreInfo.cs`、`APIScoresCollection.cs`、`APIScoreWithPosition.cs`、`APIBeatmap.cs`、`APIBeatmapSet.cs`、`APIUser.cs`）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { apiRulesetOf, parseBestList, parseScoreList, parseScoresCollection, parseSoloScore, type OnlineScore } from './osuScores.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { storedStatisticsOf } from '../scores/storedStatistics.ts'
import { HitResult } from '../scoring/hitResult.ts'

function soloScore(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 4001,
    user_id: 7,
    beatmap_id: 75,
    ruleset_id: 0,
    passed: true,
    total_score: 987654,
    legacy_total_score: 12345678,
    accuracy: 0.9876,
    max_combo: 512,
    rank: 'S',
    mods: [{ acronym: 'HD' }, { acronym: 'DT', settings: { speed_change: 1.5 } }],
    statistics: { great: 500, ok: 10, meh: 2, miss: 1, large_tick_hit: 40, slider_tail_hit: 30 },
    maximum_statistics: { great: 513, large_tick_hit: 40, slider_tail_hit: 30 },
    ended_at: '2026-11-30T12:34:56+00:00',
    user: { id: 7, username: 'StubPlayer', avatar_url: 'https://a.ppy.sh/7?1.png', country_code: 'JP' },
    beatmap: { id: 75, beatmapset_id: 1, checksum: 'a'.repeat(32), mode_int: 0, difficulty_rating: 5.43, total_length: 123, cs: 4, version: 'Insane' },
    beatmapset: { id: 1, creator: 'MapperA', title: 'T', artist: 'A' },
    ...over,
  }
}

test('parseSoloScore：照 SoloScoreInfo 的字段读出成绩、用户、谱面', () => {
  const s = parseSoloScore(soloScore())!
  assert.equal(s.id, 4001)
  assert.equal(s.userId, 7)
  assert.equal(s.username, 'StubPlayer')
  assert.equal(s.avatarUrl, 'https://a.ppy.sh/7?1.png')
  assert.equal(s.totalScore, 987654)
  assert.equal(s.legacyTotalScore, 12345678)
  assert.equal(s.accuracy, 0.9876)
  assert.equal(s.maxCombo, 512)
  assert.equal(s.rank, ScoreRank.S)
  assert.deepEqual(s.mods, ['HD', 'DT'])
  assert.equal(s.endedAt, Date.parse('2026-11-30T12:34:56Z'))
  assert.equal(s.passed, true)
  assert.equal(s.rulesetId, 0)
  assert.deepEqual(s.beatmap, { id: 75, checksum: 'a'.repeat(32), modeInt: 0, stars: 5.43, totalLengthSec: 123, cs: 4, creator: 'MapperA' })
})

test('parseSoloScore：判定计数的 snake_case 键换成本仓存档用的 HitResult 名，存档读得回去', () => {
  const s = parseSoloScore(soloScore())!
  assert.deepEqual(s.statistics, { Great: 500, Ok: 10, Meh: 2, Miss: 1, LargeTickHit: 40, SliderTailHit: 30 })
  const stored = storedStatisticsOf({ statistics: s.statistics, maximumStatistics: s.maximumStatistics } as never)!
  assert.equal(stored.scoreResultCounts.get(HitResult.Great), 500)
  assert.equal(stored.maximumResultCounts.get(HitResult.Great), 513)
})

test('parseSoloScore：评级全集（XH…F）都认；不认识的评级、缺 id / 总分 / 准确率 / 用户名的整条丢掉', () => {
  const ranks: [string, ScoreRank][] = [['XH', ScoreRank.XH], ['X', ScoreRank.X], ['SH', ScoreRank.SH], ['S', ScoreRank.S], ['A', ScoreRank.A], ['B', ScoreRank.B], ['C', ScoreRank.C], ['D', ScoreRank.D], ['F', ScoreRank.F]]
  for (const [raw, rank] of ranks) assert.equal(parseSoloScore(soloScore({ rank: raw }))!.rank, rank, raw)
  assert.equal(parseSoloScore(soloScore({ rank: 'SS' })), null)
  assert.equal(parseSoloScore(soloScore({ id: null })), null)
  assert.equal(parseSoloScore(soloScore({ total_score: '1' })), null)
  assert.equal(parseSoloScore(soloScore({ accuracy: Number.NaN })), null)
  assert.equal(parseSoloScore(soloScore({ user: null })), null)
  assert.equal(parseSoloScore(null), null)
  assert.equal(parseSoloScore([]), null)
})

test('parseSoloScore：可缺的字段缺了不丢整条（头像不是官方域名 → null，没有谱面 → null，没有结束时间 → 0）', () => {
  const s = parseSoloScore(soloScore({ legacy_total_score: undefined, mods: undefined, statistics: undefined, beatmap: undefined, ended_at: undefined, user: { id: 7, username: 'x', avatar_url: 'https://evil.example/a.png' } }))!
  assert.equal(s.legacyTotalScore, null)
  assert.deepEqual(s.mods, [])
  assert.deepEqual(s.statistics, {})
  assert.equal(s.beatmap, null)
  assert.equal(s.endedAt, 0)
  assert.equal(s.avatarUrl, null)
  const partial = parseSoloScore(soloScore({ beatmap: { id: 75, checksum: 'b', mode_int: 3 }, beatmapset: undefined }))!
  assert.deepEqual(partial.beatmap, { id: 75, checksum: 'b', modeInt: 3, stars: null, totalLengthSec: null, cs: null, creator: null })
})

test('parseScoresCollection：scores + user_score（带 position）+ score_count；坏条目跳过', () => {
  const body = { scores: [soloScore(), { bogus: true }, soloScore({ id: 4002, user: { id: 8, username: 'Other' } })], score_count: 321, user_score: { position: 57, score: soloScore({ id: 9999 }) } }
  const parsed = parseScoresCollection(body)!
  assert.deepEqual(parsed.scores.map((s: OnlineScore) => s.id), [4001, 4002])
  assert.equal(parsed.scoreCount, 321)
  assert.equal(parsed.userScore?.position, 57)
  assert.equal(parsed.userScore?.score.id, 9999)
  const noUser = parseScoresCollection({ scores: [], user_score: null })!
  assert.equal(noUser.userScore, null)
  assert.equal(noUser.scoreCount, null)
  assert.equal(parseScoresCollection({ nope: 1 }), null)
  assert.equal(parseScoresCollection('x'), null)
})

test('parseScoreList：users/{id}/scores/best 的数组；不是数组 → null', () => {
  assert.deepEqual(parseScoreList([soloScore(), 3, soloScore({ id: 4003 })])!.map((s) => s.id), [4001, 4003])
  assert.equal(parseScoreList({ scores: [] }), null)
})

// #216：`users/{id}/scores/best` 的条目不带嵌套的 `user`（`SoloScoreInfo.cs:98-99`，`APIUser? User` 可空）。只读画像要的字段：
// `passed`、`rank`、`ruleset_id` 与 `beatmap`（`id`、`checksum`、`mode_int`、`difficulty_rating`、`total_length`、`cs`）、`beatmapset.creator`。
const bestItem = (over: Record<string, unknown> = {}): Record<string, unknown> => {
  const raw = soloScore()
  delete raw.user
  return { ...raw, ...over }
}

test('#216 parseBestList：条目没有 user（或 user 为 null）照样读出画像要的字段', () => {
  const list = parseBestList([bestItem(), bestItem({ id: 4002, user: null, beatmap: { id: 76, checksum: 'c'.repeat(32), mode_int: 3, difficulty_rating: 4.1, total_length: 95, cs: 7 } })])!
  assert.equal(list.length, 2)
  assert.deepEqual(list[0], {
    id: 4001,
    passed: true,
    rank: ScoreRank.S,
    rulesetId: 0,
    beatmap: { id: 75, checksum: 'a'.repeat(32), modeInt: 0, stars: 5.43, totalLengthSec: 123, cs: 4, creator: 'MapperA' },
  })
  assert.equal(list[1]!.beatmap.modeInt, 3)
  assert.equal(list[1]!.beatmap.cs, 7)
})

test('#216 parseBestList：画像不读的字段（id、总分、准确率、连击）缺了不丢整条；评级不认识记 null；没有谱面的条目丢掉', () => {
  const list = parseBestList([bestItem({ id: null, total_score: undefined, accuracy: undefined, max_combo: undefined, rank: 'SS' }), bestItem({ beatmap: null })])!
  assert.equal(list.length, 1)
  assert.equal(list[0]!.id, null)
  assert.equal(list[0]!.rank, null)
  assert.equal(list[0]!.beatmap.id, 75)
})

test('#216 parseBestList：空数组是合法的空结果；非空数组一条都读不出来算解析失败（null，不能当成空结果缓存）；不是数组 → null', () => {
  assert.deepEqual(parseBestList([]), [])
  assert.equal(parseBestList([{ bogus: true }, 3, bestItem({ beatmap: undefined })]), null)
  assert.equal(parseBestList({ scores: [] }), null)
  assert.equal(parseBestList(null), null)
})

test('apiRulesetOf：本仓模式名 → 官方 API 模式名（catch → fruits）', () => {
  assert.equal(apiRulesetOf('osu'), 'osu')
  assert.equal(apiRulesetOf('taiko'), 'taiko')
  assert.equal(apiRulesetOf('catch'), 'fruits')
  assert.equal(apiRulesetOf('mania'), 'mania')
})
