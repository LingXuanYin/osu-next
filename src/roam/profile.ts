// #87 画像：用本地成绩（IndexedDB）和库 meta 建玩家的口味，代替上游的 osu! API 成绩读取。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `buildProfile`  ← `Services/OsuApiClient.cs:27-59`（`BuildProfileAsync`：建议星级取 62 分位、区间 `max(0.5, c-0.45)..c+0.45`、偏好时长取中位数、按谱师计频）
//   · `percentile`    ← `Services/OsuApiClient.cs:347-356`
//   · `median`        ← `Services/OsuApiClient.cs:332-336`
//   · `matchesCategory` 的键数判定 ← `Services/OsuApiClient.cs:338-345`
// 偏离：
//   · 数据源是 `成绩 ⋈ 库 meta`（按 beatmapMd5），不是官方 API 的 best / recent。上游的 `useful` 是「各谱面的最好成绩 + 近期通过的」，
//     本仓成绩库每一局一条记录，所以按 beatmapMd5 去重：同一张谱面打很多遍只算一份样本，免得一张爱打的图拽走中心。
//   · 失败局（rank F，`failedScoreInput.ts`）计入 `playedMd5`（玩过了就别再推荐），不计入星级样本（上游也只算通过的 recent）。
//   · 样本少于 5 时建议星级与偏好时长都给 null（冷启动用过滤条件里的星级，打分里这两项记 0）。上游没有这条门槛，样本少时回落到固定的 4.5 / 150 s。
//   · 谱师不分大小写计频（上游 `StringComparer.OrdinalIgnoreCase`）。星级为 0（本仓「没算出来」）的难度不进星级样本。

import type { RulesetId } from '../beatmap/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from '../scores/types.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'

export type ProfileScore = Pick<StoredScoreRecord, 'beatmapMd5' | 'rank'>
export type ProfileMeta = { readonly sets: readonly Pick<StoredDifficultyMeta, 'beatmapMd5' | 'mode' | 'starRating' | 'lengthMs' | 'creator' | 'keyCount' | 'cs'>[] } & Partial<Pick<StoredBeatmapSetMeta, 'id'>>

export interface RoamProfile {
  readonly sampleSize: number
  /** 62 分位 ±0.45；样本不足为 `null`。 */
  readonly suggestedStars: readonly [number, number] | null
  readonly preferredLengthSec: number | null
  /** 键是小写的谱师名。 */
  readonly mapperFrequency: ReadonlyMap<string, number>
  /** 玩过的谱面 md5，含失败局（不分模式）。 */
  readonly playedMd5: ReadonlySet<string>
}

export const MIN_PROFILE_SAMPLES = 5
export const EMPTY_PROFILE: RoamProfile = { sampleSize: 0, suggestedStars: null, preferredLengthSec: null, mapperFrequency: new Map<string, number>(), playedMd5: new Set<string>() }

/** `Services/OsuApiClient.cs:347-356`：已排序数组上的线性插值分位数。 */
function percentile(sorted: readonly number[], p: number): number {
  const index = (sorted.length - 1) * p
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  return lower === upper ? sorted[lower]! : sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower)
}

/** `Services/OsuApiClient.cs:332-336`：只看大于 0 的值，没有就 `null`。 */
function median(values: readonly number[]): number | null {
  const positive = values.filter((v) => v > 0).sort((a, b) => a - b)
  return positive.length === 0 ? null : percentile(positive, 0.5)
}

type Diff = ProfileMeta['sets'][number]

/** mania 键数：`keyCount`（导入时算好）缺失的旧记录按 `round(cs)`（上游 `(int)Math.Round(CircleSize)`）。 */
const keysOf = (d: Diff): number => (d.keyCount !== undefined && d.keyCount > 0 ? d.keyCount : Math.round(d.cs))

export function buildProfile(scores: readonly ProfileScore[], metas: readonly ProfileMeta[], mode: RulesetId, maniaKeys: number | null): RoamProfile {
  const byMd5 = new Map<string, Diff>()
  for (const meta of metas) for (const d of meta.sets) if (d.beatmapMd5 !== '') byMd5.set(d.beatmapMd5, d)

  const playedMd5 = new Set<string>()
  const usefulMd5 = new Set<string>()
  for (const score of scores) {
    playedMd5.add(score.beatmapMd5)
    if (score.rank === ScoreRank.F) continue
    const d = byMd5.get(score.beatmapMd5)
    if (d === undefined || d.mode !== mode) continue
    if (mode === 'mania' && maniaKeys !== null && keysOf(d) !== maniaKeys) continue
    usefulMd5.add(score.beatmapMd5)
  }

  const useful = [...usefulMd5].map((md5) => byMd5.get(md5)!)
  const stars = useful.filter((d) => d.starRating > 0).map((d) => d.starRating).sort((a, b) => a - b)
  const mapperFrequency = new Map<string, number>()
  for (const d of useful) {
    const creator = d.creator.toLowerCase()
    mapperFrequency.set(creator, (mapperFrequency.get(creator) ?? 0) + 1)
  }
  const enough = stars.length >= MIN_PROFILE_SAMPLES
  const center = enough ? percentile(stars, 0.62) : null
  const medianMs = enough ? median(useful.map((d) => d.lengthMs)) : null
  return {
    sampleSize: stars.length,
    suggestedStars: center === null ? null : [Math.max(0.5, center - 0.45), center + 0.45],
    preferredLengthSec: medianMs === null ? null : medianMs / 1000,
    mapperFrequency,
    playedMd5,
  }
}
