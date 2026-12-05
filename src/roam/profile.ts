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
//   · 样本少于 5 时建议星级给 null（冷启动用过滤条件里的星级）。上游没有这条门槛，样本少时回落到固定的 4.5 / 150 s。
//     #120 起偏好时长与谱师频次有一个样本就算，排序里乘 `tasteWeight` 渐进（以前样本少于 5 时偏好时长也是 null）。
//   · 谱师不分大小写计频（上游 `StringComparer.OrdinalIgnoreCase`）。星级为 0（本仓「没算出来」）的难度不进星级样本。
// #120 新增（有意偏离官方，见 #87；上游的画像只读官方成绩，不读漫游自己的记录）：
//   · 正向口味也读漫游历史：人亲手打完的局（`isHandEndedRun`）与成绩样本合在一起（同一张谱面只算一份）算口味中心 `tasteStars`（同样取 62 分位）、
//     偏好时长、谱师频次；1 个样本就有，排序时按 `tasteWeight` = 样本数 / 5（封顶 1）渐进加权。界面上的建议星级 `suggestedStars` 仍只看成绩、仍要 5 个样本（稳定）。
//   · 跨会话去重：历史里玩过、辅助、自动、跳过、听过的集合进 `avoidSetIds`（排序时算 spent，垫底）。
//   · 负反馈：本模式最近 `RECENT_SKIPS` 次跳过，按新近衰减（`SKIP_DECAY`），记下谱师与星级（排序时轻扣分，`rank.ts`）。

import type { RulesetId } from '../beatmap/types.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from '../scores/types.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { isHandEndedRun, type RoamHistoryEntry } from './history.ts'

export type ProfileScore = Pick<StoredScoreRecord, 'beatmapMd5' | 'rank'>
export type ProfileMeta = { readonly sets: readonly Pick<StoredDifficultyMeta, 'beatmapMd5' | 'mode' | 'starRating' | 'lengthMs' | 'creator' | 'keyCount' | 'cs'>[] } & Partial<Pick<StoredBeatmapSetMeta, 'id'>>
/** #120：画像要的漫游历史字段。 */
export type ProfileHistoryEntry = Pick<RoamHistoryEntry, 'setId' | 'md5' | 'stars' | 'mode' | 'outcome' | 'at' | 'endedUnderAuto' | 'creator' | 'lengthSec' | 'keys'>

export interface RoamProfile {
  readonly sampleSize: number
  /** 62 分位 ±0.45；样本不足为 `null`。 */
  readonly suggestedStars: readonly [number, number] | null
  readonly preferredLengthSec: number | null
  /** 键是小写的谱师名。 */
  readonly mapperFrequency: ReadonlyMap<string, number>
  /** 玩过的谱面 md5，含失败局（不分模式）。 */
  readonly playedMd5: ReadonlySet<string>
  /** #120：口味的星级中心（成绩 ∪ 历史里亲手打完的局，62 分位）；一个样本都没有为 `null`。 */
  readonly tasteStars: number | null
  /** #120：口味项（星级中心、偏好时长、谱师）在排序里的权重 0..1 = 样本数 / `MIN_PROFILE_SAMPLES`。 */
  readonly tasteWeight: number
  /** #120：历史里给过且有了结局的集合（玩过、辅助、自动、跳过、听过；不分模式）：新会话里垫底。 */
  readonly avoidSetIds: ReadonlySet<number>
  /** #120：最近跳过的谱师（小写）→ 按新近衰减的次数。 */
  readonly skipMappers: ReadonlyMap<string, number>
  /** #120：最近跳过的星级与各自的新近权重（新的在前）。 */
  readonly skipStars: readonly { readonly stars: number; readonly weight: number }[]
}

export const MIN_PROFILE_SAMPLES = 5
/** #120：负反馈看本模式最近几次跳过。 */
export const RECENT_SKIPS = 10
/** #120：越早的跳过权重越低：最近一次 1，往前每次乘它。 */
export const SKIP_DECAY = 0.85
/** 空画像：没有口味项，`tasteWeight` 取 1 不影响任何分数（只有画像里真有偏好时长、谱师时它才参与）。 */
export const EMPTY_PROFILE: RoamProfile = {
  sampleSize: 0,
  suggestedStars: null,
  preferredLengthSec: null,
  mapperFrequency: new Map<string, number>(),
  playedMd5: new Set<string>(),
  tasteStars: null,
  tasteWeight: 1,
  avoidSetIds: new Set<number>(),
  skipMappers: new Map<string, number>(),
  skipStars: [],
}

/** #120：结局已定、新会话里不再优先给的历史结局（`recommended` 只是推荐过）。 */
const SPENT_OUTCOMES: ReadonlySet<ProfileHistoryEntry['outcome']> = new Set(['played', 'assisted', 'auto', 'skipped', 'listened'])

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

/** 口味样本：一张谱面的星级、长度（毫秒）、谱师。 */
interface TasteSample {
  readonly stars: number
  readonly lengthMs: number
  readonly creator: string
}

export function buildProfile(scores: readonly ProfileScore[], metas: readonly ProfileMeta[], mode: RulesetId, maniaKeys: number | null, history: readonly ProfileHistoryEntry[] = []): RoamProfile {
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
  // 界面上的建议星级只看成绩、要够 5 个样本（同上游，稳定，不随一两局漫游跳）。
  const center = stars.length >= MIN_PROFILE_SAMPLES ? percentile(stars, 0.62) : null

  // #120：口味样本 = 成绩样本 ∪ 历史里亲手打完的局（同一张谱面只算一份；库 meta 认得这张难度就用 meta 的字段）。
  const samples: TasteSample[] = useful.map((d) => ({ stars: d.starRating, lengthMs: d.lengthMs, creator: d.creator }))
  const seen = new Set(usefulMd5)
  for (const e of history) {
    if (e.mode !== mode || !isHandEndedRun(e)) continue
    const key = e.md5 !== '' ? e.md5 : `set:${e.setId}`
    if (seen.has(key)) continue
    const d = e.md5 !== '' ? byMd5.get(e.md5) : undefined
    if (d !== undefined && d.mode === mode) {
      if (mode === 'mania' && maniaKeys !== null && keysOf(d) !== maniaKeys) continue
      samples.push({ stars: d.starRating, lengthMs: d.lengthMs, creator: d.creator })
    } else {
      if (mode === 'mania' && maniaKeys !== null && e.keys !== maniaKeys) continue
      samples.push({ stars: e.stars, lengthMs: (e.lengthSec ?? 0) * 1000, creator: e.creator ?? '' })
    }
    seen.add(key)
  }
  const tasteSorted = samples.filter((x) => x.stars > 0).map((x) => x.stars).sort((a, b) => a - b)
  const mapperFrequency = new Map<string, number>()
  for (const x of samples) {
    if (x.creator === '') continue
    const creator = x.creator.toLowerCase()
    mapperFrequency.set(creator, (mapperFrequency.get(creator) ?? 0) + 1)
  }
  const medianMs = median(samples.map((x) => x.lengthMs))

  // #120：跨会话去重与负反馈。
  const avoidSetIds = new Set<number>()
  for (const e of history) if (SPENT_OUTCOMES.has(e.outcome)) avoidSetIds.add(e.setId)
  const recentSkips = history.filter((e) => e.outcome === 'skipped' && e.mode === mode).sort((a, b) => b.at - a.at).slice(0, RECENT_SKIPS)
  const skipMappers = new Map<string, number>()
  const skipStars = recentSkips.map((e, i) => {
    const weight = SKIP_DECAY ** i
    const creator = (e.creator ?? '').toLowerCase()
    if (creator !== '') skipMappers.set(creator, (skipMappers.get(creator) ?? 0) + weight)
    return { stars: e.stars, weight }
  })

  return {
    sampleSize: stars.length,
    suggestedStars: center === null ? null : [Math.max(0.5, center - 0.45), center + 0.45],
    preferredLengthSec: medianMs === null ? null : medianMs / 1000,
    mapperFrequency,
    playedMd5,
    tasteStars: tasteSorted.length === 0 ? null : percentile(tasteSorted, 0.62),
    tasteWeight: Math.min(1, tasteSorted.length / MIN_PROFILE_SAMPLES),
    avoidSetIds,
    skipMappers,
    skipStars,
  }
}
