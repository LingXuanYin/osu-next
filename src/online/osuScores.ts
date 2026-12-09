// #50 D2：osu! API 成绩响应的解析。字段名只照 MIT 客户端树（`pinned-b11b274d`）里的反序列化类型，不读服务端源码：
//   · 一条成绩 `SoloScoreInfo`（`osu.Game/Online/API/Requests/Responses/SoloScoreInfo.cs:21-131`）——中转固定了 `x-api-version`（`osuRelayProtocol.ts` 的 `OSU_API_VERSION`），
//     响应就是这个结构，不是旧版 `APIScore`；
//   · 谱面榜 `APIScoresCollection`（`APIScoresCollection.cs`：`scores`、`score_count`、`user_score`），`user_score` 是 `APIScoreWithPosition`（`position` + `score`）；
//   · `users/{id}/scores/{type}` 是 `List<SoloScoreInfo>`（`GetUserScoresRequest.cs`）；
//   · 嵌套的 `user`（`APIUser.cs`：`id`、`username`、`avatar_url`）、`beatmap`（`APIBeatmap.cs`：`id`、`checksum`、`mode_int`、`difficulty_rating`、`total_length`、`cs`）、
//     `beatmapset`（`APIBeatmapSet.cs:127` 的 `creator`）。
// 响应是外部数据：类型不对的字段当作缺失；缺了必需字段（id、总分、准确率、连击、评级、用户名）的整条丢掉，不抛。
// #216：`users/{id}/scores/best` 另走 `parseBestList`：官方 `SoloScoreInfo.User` 是可空的（`SoloScoreInfo.cs:98-99`，`APIUser? User`），
//   这一路的条目不带嵌套的 `user`；它只喂漫游画像（`src/roam/officialSamples.ts`），所以只要求画像真正读的字段（见 `OnlineBestScore`）。
//   谱面榜（`beatmaps/{id}/scores`）仍走 `parseSoloScore`：榜上每一行要显示用户名，没有用户的条目照旧丢掉。

import type { RulesetId } from '../beatmap/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { trustedAvatarUrl } from './osuAccount.ts'
import type { ApiRuleset } from './osuRelayProtocol.ts'

/** 成绩所在谱面的在线字段（只取画像与榜要用的几样）。 */
export interface OnlineScoreBeatmap {
  id: number
  /** 谱面文件的 md5（官方 `APIBeatmap.Checksum`），与本仓 `beatmapMd5` 同一个量。 */
  checksum: string | null
  /** 谱面自己的模式（0 osu / 1 taiko / 2 fruits / 3 mania；成绩的 `ruleset_id` 不同于它时是转谱）。 */
  modeInt: number | null
  /** 无 mod 星级（`difficulty_rating`）。 */
  stars: number | null
  /** 谱面长度（秒，`total_length`）。 */
  totalLengthSec: number | null
  /** mania 的键数就是 CS（`cs`）。 */
  cs: number | null
  /** 谱面集的谱师（`beatmapset.creator`）。 */
  creator: string | null
}

export interface OnlineScore {
  id: number
  userId: number
  username: string
  /** 只会是 `https://a.ppy.sh/…`（`trustedAvatarUrl`），否则 null。 */
  avatarUrl: string | null
  /** 标准化总分（`total_score`）。 */
  totalScore: number
  /** 旧版计分（`legacy_total_score`，只有 stable 时代的成绩有）。 */
  legacyTotalScore: number | null
  /** 0..1。 */
  accuracy: number
  maxCombo: number
  rank: ScoreRank
  mods: string[]
  /** 结束时刻（epoch 毫秒）；缺失为 0。 */
  endedAt: number
  passed: boolean
  rulesetId: number | null
  /** 判定计数，键是 `HitResult` 的名字（与本地成绩存档 `StoredScoreRecord.statistics` 同一套）。 */
  statistics: Record<string, number>
  maximumStatistics: Record<string, number>
  beatmap: OnlineScoreBeatmap | null
}

/**
 * #216：官方 Best 的一条，只留漫游画像读的字段。JSON 属性名照 `SoloScoreInfo.cs` / `APIBeatmap.cs` / `APIBeatmapSet.cs`（tag `2026.1117.0-lazer`）：
 * `id`（`:95-96`，`ulong?`）、`passed`（`:30-31`）、`rank`（`:49-52`）、`ruleset_id`（`:24-25`）、`beatmap`（`:101-102`，可空）、`beatmapset`（`:104-116`）；
 * 谱面的 `id`、`checksum`、`mode_int`、`difficulty_rating`、`cs`、`total_length`（`APIBeatmap.cs:16-17,25-26,43-47,56-57,68-73`），谱面集的 `creator`（`APIBeatmapSet.cs:127-128`）。
 */
export interface OnlineBestScore {
  /** 成绩 id；缺失为 null（画像不读它）。 */
  id: number | null
  passed: boolean
  /** 不认识的评级为 null（画像只拿它挡 F）。 */
  rank: ScoreRank | null
  rulesetId: number | null
  beatmap: OnlineScoreBeatmap
}

export interface ScoreWithPosition {
  position: number | null
  score: OnlineScore
}

export interface ScoresCollection {
  scores: OnlineScore[]
  userScore: ScoreWithPosition | null
  scoreCount: number | null
}

const API_RULESET_OF: Record<RulesetId, ApiRuleset> = { osu: 'osu', taiko: 'taiko', catch: 'fruits', mania: 'mania' }

/** 本仓模式名 → 官方 API 的模式名（`catch` 在 API 里叫 `fruits`）。 */
export function apiRulesetOf(mode: RulesetId): ApiRuleset {
  return API_RULESET_OF[mode]
}

/** 官方 `ScoreRank` 序列化成名字（`SoloScoreInfo.cs:51`）：XH、X、SH、S、A、B、C、D、F。 */
const RANK_BY_NAME: Record<string, ScoreRank> = { XH: ScoreRank.XH, X: ScoreRank.X, SH: ScoreRank.SH, S: ScoreRank.S, A: ScoreRank.A, B: ScoreRank.B, C: ScoreRank.C, D: ScoreRank.D, F: ScoreRank.F }

const HIT_RESULT_NAMES = new Set(Object.keys(HitResult))

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const integer = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** `large_tick_hit` → `LargeTickHit`；不是本仓认识的判定名的丢掉。 */
function statisticsOf(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!isRecord(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    const name = key
      .split('_')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')
    const count = integer(value)
    if (HIT_RESULT_NAMES.has(name) && name !== 'None' && count !== null && count >= 0) out[name] = count
  }
  return out
}

function modsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const mod of raw) {
    const acronym = isRecord(mod) ? text(mod.acronym) : null
    if (acronym !== null) out.push(acronym)
  }
  return out
}

function beatmapOf(raw: unknown, set: unknown): OnlineScoreBeatmap | null {
  if (!isRecord(raw)) return null
  const id = integer(raw.id)
  if (id === null) return null
  return {
    id,
    checksum: text(raw.checksum),
    modeInt: integer(raw.mode_int),
    stars: finite(raw.difficulty_rating),
    totalLengthSec: finite(raw.total_length),
    cs: finite(raw.cs),
    creator: isRecord(set) ? text(set.creator) : null,
  }
}

export function parseSoloScore(json: unknown): OnlineScore | null {
  if (!isRecord(json)) return null
  const id = integer(json.id)
  const totalScore = finite(json.total_score)
  const accuracy = finite(json.accuracy)
  const maxCombo = integer(json.max_combo)
  const rank = typeof json.rank === 'string' && Object.hasOwn(RANK_BY_NAME, json.rank) ? RANK_BY_NAME[json.rank]! : null
  const user = isRecord(json.user) ? json.user : null
  const username = user ? text(user.username) : null
  if (id === null || totalScore === null || accuracy === null || maxCombo === null || rank === null || username === null) return null
  const ended = typeof json.ended_at === 'string' ? Date.parse(json.ended_at) : Number.NaN
  return {
    id,
    userId: integer(json.user_id) ?? integer(user!.id) ?? 0,
    username,
    avatarUrl: trustedAvatarUrl(user!.avatar_url),
    totalScore,
    legacyTotalScore: finite(json.legacy_total_score),
    accuracy,
    maxCombo,
    rank,
    mods: modsOf(json.mods),
    endedAt: Number.isFinite(ended) ? ended : 0,
    passed: json.passed !== false,
    rulesetId: integer(json.ruleset_id),
    statistics: statisticsOf(json.statistics),
    maximumStatistics: statisticsOf(json.maximum_statistics),
    beatmap: beatmapOf(json.beatmap, json.beatmapset),
  }
}

/** 成绩数组（谱面榜的 `scores`）：坏条目跳过。不是数组返回 null。 */
export function parseScoreList(json: unknown): OnlineScore[] | null {
  if (!Array.isArray(json)) return null
  return json.map(parseSoloScore).filter((s): s is OnlineScore => s !== null)
}

/** #216：Best 的一条。只有谱面（带整数 `id`）是必需的：没有谱面的成绩对画像没用。 */
export function parseBestScore(json: unknown): OnlineBestScore | null {
  if (!isRecord(json)) return null
  const beatmap = beatmapOf(json.beatmap, json.beatmapset)
  if (beatmap === null) return null
  const rank = typeof json.rank === 'string' && Object.hasOwn(RANK_BY_NAME, json.rank) ? RANK_BY_NAME[json.rank]! : null
  return { id: integer(json.id), passed: json.passed !== false, rank, rulesetId: integer(json.ruleset_id), beatmap }
}

/**
 * #216 `users/{id}/scores/best`（`GetUserScoresRequest.cs`，`List<SoloScoreInfo>`）：坏条目跳过。不是数组返回 null；
 * 非空数组一条都读不出来也返回 null：那是响应形状和我们想的不一样，不是「没有 Best」，不能当成空结果缓存。空数组是合法的空结果。
 */
export function parseBestList(json: unknown): OnlineBestScore[] | null {
  if (!Array.isArray(json)) return null
  const scores = json.map(parseBestScore).filter((s): s is OnlineBestScore => s !== null)
  return json.length > 0 && scores.length === 0 ? null : scores
}

/** `beatmaps/{id}/scores`：`APIScoresCollection`。没有 `scores` 数组返回 null。 */
export function parseScoresCollection(json: unknown): ScoresCollection | null {
  if (!isRecord(json) || !Array.isArray(json.scores)) return null
  const scores = parseScoreList(json.scores)!
  let userScore: ScoreWithPosition | null = null
  if (isRecord(json.user_score)) {
    const score = parseSoloScore(json.user_score.score)
    if (score !== null) userScore = { position: integer(json.user_score.position), score }
  }
  return { scores, userScore, scoreCount: integer(json.score_count) }
}
