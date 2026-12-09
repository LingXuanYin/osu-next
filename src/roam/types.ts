// #87 谱面漫游：引擎的共用类型与过滤条件的缺省值、读回校验。本目录只做纯逻辑（可在 node 里测），不碰 DOM、不 import `.svelte`、
// 不直接调 `fetch`；网络、存储、时钟、随机数都由调用方注入（写法同 `src/mirror/`）。
//
// 这是本项目自己加的功能，官方没有对应物；思路与算法移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`）。
// 偏离登记在 PR-B 随 UI 一起写进 `PRODUCT.md`。

import type { RulesetId } from '../beatmap/types.ts'
import type { ListingCategory, ListingStatus } from '../mirror/types.ts'

/** 镜像搜索结果里一张难度（只留漫游要用的字段）。 */
export interface RoamDifficulty {
  /** 在线难度号。开局按它认难度，不按 checksum。 */
  readonly beatmapId: number
  readonly mode: RulesetId
  readonly version: string
  readonly stars: number
  readonly lengthSec: number
  readonly bpm: number
  /** mania 键数 `round(cs)`；其余模式为 0。 */
  readonly keys: number
  /** 圆圈数；mania 里是普通音符。 */
  readonly circles: number
  /** 滑条数；mania 里是长条（LN）。 */
  readonly sliders: number
  /** 镜像给的 checksum（我猜 = .osu 原始字节的 MD5，和本地 `beatmapMd5` 同口径，没拿真实谱面对过）；缺失为空串。 */
  readonly md5: string
  /** #87 PR-C：镜像（osu! API v2 的 `cs` / `ar` / `accuracy` / `drain`）给了才有；漫游台只列真有的字段，不编数。旧快照里没有这几项。 */
  readonly cs?: number
  readonly ar?: number
  readonly od?: number
  readonly hp?: number
}

export interface RoamSet {
  readonly setId: number
  readonly title: string
  readonly titleUnicode: string
  readonly artist: string
  readonly artistUnicode: string
  readonly creator: string
  readonly status: ListingStatus
  /** `ranked_date ?? submitted_date` 的年份（UTC）；两个都没有时为 `null`。 */
  readonly year: number | null
  /** 谱面集 tag，按空白切开、`_` 当空白（上游 `AppSettings.ParseTags`）；保留原大小写。 */
  readonly tags: readonly string[]
  readonly hasVideo: boolean | null
  readonly coverUrl: string
  readonly previewUrl: string
  readonly difficulties: readonly RoamDifficulty[]
  /** #199：来自本地谱面库（`localSource.ts` 转出来的）：没有在线的状态与年份（`.osu` 里不带），过滤时不看这两项；封面、试听地址为空串（不联网）。 */
  readonly local?: true
}

/** #199 漫游的谱面来源（调谐抽屉）：`online` 只从镜像找（库里已有的垫底，现状）；`mixed` 镜像加本地谱面库；`local` 只用本地谱面库，不发任何网络请求。 */
export type RoamSource = 'online' | 'mixed' | 'local'

export interface RoamFilters {
  readonly mode: RulesetId
  /** 只有 mania 生效；`null` = 不限键数。 */
  readonly maniaKeys: number | null
  /** 闭区间；上限 `null` = 不限。 */
  readonly stars: readonly [number, number | null]
  /** #87 PR-C：按本地成绩自动匹配星级。开着时漫游台把本地成绩的建议区间写进 `stars`（样本不够时 `stars` 不动）；关掉才能手动拖区间。 */
  readonly autoStars: boolean
  /** 闭区间，按年份。 */
  readonly years: readonly [number, number]
  readonly lengthSec: readonly [number, number | null]
  readonly category: ListingCategory
  /** 至少命中一个（候选不够时可放宽）。 */
  readonly includeTags: readonly string[]
  /** 命中任何一个即出局（硬条件）。 */
  readonly excludeTags: readonly string[]
  /** 长条占比的闭区间 0..1；只有 mania 生效；`null` = 不限。 */
  readonly lnRatio: readonly [number, number] | null
  /** 0..1：越大越爱随机探索（上游 `AppSettings.Exploration`）。 */
  readonly exploration: number
  /** 推荐列表的张数。 */
  readonly listSize: number
  /** #199：谱面来源。缺省 `online`（老用户的设置里没有这一项，读回来也是它）。 */
  readonly source: RoamSource
}

/** #218 加 `length`（合你的曲长偏好，`rank.ts`）。 */
export type RoamReason = 'tags' | 'mapper' | 'length' | 'stars' | 'explore'

export interface RoamCard {
  readonly set: RoamSet
  readonly diff: RoamDifficulty
  readonly score: number
  /** 星级贴合度 0..1（界面可据此写「星级贴合」）。 */
  readonly starFit: number
  readonly reason: RoamReason
  /** `fresh`：没给过；`spent`：库里已有 / 玩过 / 本会话给过，垫底。 */
  readonly tier: 'fresh' | 'spent'
  /** 放宽了「包含 tag」才入选。 */
  readonly relaxed: boolean
}

/** 开局 / 结算事件带的信息。`mods` 是这一局的 mod 缩写（界面显示用）；引擎只原样保存，不解读。 */
export interface RoamPlayInfo {
  readonly md5: string
  readonly beatmapId?: number
  readonly mods: readonly string[]
  /** #87 D5（结算时）：这一局谁打的。缺省 = `played`（真人；Autoplay 局也照旧记 `played`）。电台自动接过手：混合局 `assisted`、一个物件都没手打 `auto`。 */
  readonly outcome?: 'played' | 'assisted' | 'auto'
  /** `assisted` 时的手打段（写进历史）。 */
  readonly assist?: RoamAssistStats
  /** #120：这一局结束时电台自动在手（不是人打完的；Autoplay 局也算）。巡航记录与本趟计数只算人打完的局。缺省 = 人打完。 */
  readonly endedUnderAuto?: boolean
  /** #160 S3：街机局（漫游台在街机模式下开的一局）。结算时卡照样离开流，但不写历史结局、不重读口味：漫游的画像、历史、巡航记录只读官方局。 */
  readonly untracked?: true
}

/** #87 D5：混合局的手打段（`roam/humanSegmentStats.ts`）：手打的物件数、判定了的物件数、手打段的准确率（0..1）。 */
export interface RoamAssistStats {
  readonly humanJudged: number
  readonly total: number
  readonly humanAccuracy: number
}

export const DEFAULT_ROAM_FILTERS: RoamFilters = Object.freeze({
  mode: 'osu',
  maniaKeys: null,
  stars: Object.freeze([3, 5] as const),
  autoStars: true,
  years: Object.freeze([2007, 2100] as const),
  // #87 PR-C：缺省不限时长（漫游台的「曲目时长」分段缺省落在「不限」，不留玩家看不见的过滤）。
  lengthSec: Object.freeze([0, null] as const),
  category: 'leaderboard',
  includeTags: Object.freeze([] as string[]),
  excludeTags: Object.freeze([] as string[]),
  lnRatio: null,
  exploration: 0.45,
  listSize: 5,
  source: 'online',
})

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
const SOURCES: readonly RoamSource[] = ['online', 'mixed', 'local']
const CATEGORIES: readonly ListingCategory[] = ['any', 'leaderboard', 'ranked', 'qualified', 'loved', 'pending', 'wip', 'graveyard']
const MAX_TAGS = 50
const MAX_TAG_LENGTH = 40

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && !Number.isNaN(v)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** `[下限, 上限|null]`：下限必须是数；上限缺失、`null`、无穷大都当「不限」；上下颠倒就交换。 */
function openRange(raw: unknown, fallback: readonly [number, number | null], floor: number): readonly [number, number | null] {
  if (!Array.isArray(raw) || raw.length !== 2 || !isNum(raw[0]) || !Number.isFinite(raw[0])) return fallback
  const lo = Math.max(floor, raw[0])
  const hi = raw[1] === null || raw[1] === Infinity ? null : isNum(raw[1]) && Number.isFinite(raw[1]) ? Math.max(floor, raw[1]) : undefined
  if (hi === undefined) return fallback
  return hi !== null && hi < lo ? [hi, lo] : [lo, hi]
}

/** 两端都是有限数（`integer` 时必须是整数）的区间，夹进 [lo, hi]，颠倒就交换；不合格返回 `null`。 */
function closedRange(raw: unknown, lo: number, hi: number, integer: boolean): readonly [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const [a, b] = raw as unknown[]
  if (!isNum(a) || !isNum(b) || !Number.isFinite(a) || !Number.isFinite(b)) return null
  if (integer && (!Number.isInteger(a) || !Number.isInteger(b))) return null
  const x = clamp(a, lo, hi)
  const y = clamp(b, lo, hi)
  return x <= y ? [x, y] : [y, x]
}

function tagList(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim().slice(0, MAX_TAG_LENGTH).trim()
    if (tag === '' || seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

/** 设置读回来是原样的对象（可能被改坏、可能是旧版本写的）：逐项校验，坏的项回到缺省，好的项保留。 */
export function sanitizeRoamFilters(raw: unknown): RoamFilters {
  if (!isRecord(raw)) return DEFAULT_ROAM_FILTERS
  const d = DEFAULT_ROAM_FILTERS
  const keys = raw.maniaKeys
  return {
    mode: MODES.includes(raw.mode as RulesetId) ? (raw.mode as RulesetId) : d.mode,
    maniaKeys: typeof keys === 'number' && Number.isInteger(keys) && keys >= 1 && keys <= 18 ? keys : null,
    stars: openRange(raw.stars, d.stars, 0),
    autoStars: typeof raw.autoStars === 'boolean' ? raw.autoStars : d.autoStars,
    years: closedRange(raw.years, 1900, 2200, true) ?? d.years,
    lengthSec: openRange(raw.lengthSec, d.lengthSec, 0),
    category: CATEGORIES.includes(raw.category as ListingCategory) ? (raw.category as ListingCategory) : d.category,
    includeTags: tagList(raw.includeTags),
    excludeTags: tagList(raw.excludeTags),
    lnRatio: closedRange(raw.lnRatio, 0, 1, false),
    exploration: isNum(raw.exploration) && Number.isFinite(raw.exploration) ? clamp(raw.exploration, 0, 1) : d.exploration,
    listSize: typeof raw.listSize === 'number' && Number.isInteger(raw.listSize) && raw.listSize >= 1 && raw.listSize <= 20 ? raw.listSize : d.listSize,
    source: SOURCES.includes(raw.source as RoamSource) ? (raw.source as RoamSource) : d.source,
  }
}
