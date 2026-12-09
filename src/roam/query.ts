// #87 漫游的查询与解析：把过滤条件翻成镜像的搜索地址，把响应翻成漫游自己的 `RoamSet`（不扩 `ListingCard`：它扔掉了漫游要用的难度字段）。
// 不碰网络：请求经注入的 `searchWith`（`mirrorClient.searchWith`）发出，所以超时、回退、取消都留在镜像客户端那一处。
//
// 服务端只用已确认的参数（2026-12-03 在 osu.direct 上实测）：`mode`、`status`、`amount` / `limit`、`offset`；osu.direct 的 `q` 以 `[` 开头时是 Meilisearch 过滤表达式，
// `sort` 实测可用 `ranked_date`、`play_count`、`favourite_count`（错的字段返回 400，浏览器里表现为「这家不可用」，所以轮换表只放确认过的）。
// 嵌套数组上的条件是「任意一张难度命中」，不同字段的条件落不到同一张难度上：**服务端过滤只能缩小范围，最终裁决在客户端 `eligible()`**。
// Mino 的搜索语法没有文档（`q=star>4` 的语义没确认），只用 `mode`、`status`、`offset`。
//
// 来源：排序轮换与查询条件的思路 ← lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `ROAM_SORTS`            ← `Services/OsuApiClient.cs:101-118`（`CandidateSorts` 与 `BuildSortPlan`：换几种排序翻页，避免每次都是同一批）
//   · `roamPageUrl` 的条件项  ← `Services/OsuApiClient.cs:133-244`（`SearchCandidatesInBatchesAsync` 的 `stars>= stars<= length>= length<= keys=` 查询）
// 偏离：上游的 osu! API 用 `cursor_string` 翻页，镜像用偏移；所以「换排序必须重置游标」（上游 `Services/OsuApiClient.cs:218-223`）在这里是「换镜像或换排序时偏移一起重置」。
//
// #133 已登录时先走 osu! 官方 `beatmapsets/search`（`src/mirror/officialSearch.ts`；计划见 `planRoamSearch`，规则同谱面列表，`src/mirror/policy.ts` 头注释）：
//   · 星级、时长、mania 键数写进 `q`，用官方客户端的过滤语法（`FilterQueryParser.cs:49-71` 的 `stars` / `length`，`ManiaFilterCriteria.cs:40-41` 的 `keys`；
//     运算符 `>=` / `<=` / `=`，`FilterQueryParser.cs:19-21`；时长不带单位按秒，`:540`）。官方客户端的在线搜索把搜索框原文放进 `q`（`SearchBeatmapSetsRequest.cs:84-85`），
//     由服务端解释这套语法；上游 OsuRoam 对官方 API 发的也是同一组条件。模式 → `m`，分类 → `s`。年份、tag 排除、长条占比、mania 以外的模式条件表达不了，
//     与镜像一样**在客户端 `eligible()` 里筛**；服务端过滤只缩小范围。
//   · 排序轮换用官方 `SortCriteria`：`ROAM_OFFICIAL_SORTS`（对应 `ROAM_SORTS` 的四种）；Pending / WIP / Graveyard 没有上架日期，`ranked` 换成 `updated`（官方缺省排序同理，
//     `BeatmapListingSortTabControl.cs:59`）。
//   · 翻页靠响应里的游标，没有随机起点（游标只能从第一页往后走）；游标同样跟 rotation 与过滤条件绑定，换了就清零。官方说没有下一页之后，同一轮不再请求、给空页，
//     池子据此换下一轮排序（`pool.ts`）。
//
// #218 按谱师捞候选（有意偏离出处：上游 lEttEr93/OsuRoam 只按几种排序轮换翻页，`Services/OsuApiClient.cs:101-118`，从不按谱师搜；
// 所有者：「即使我调了符合口味，还是不停刷星级贴合的曲子」——通用排序几乎翻不到玩家常打的谱师）：
//   · 什么时候：已登录、浏览源走官方（自动或锁定官方）、来源不是仅本地、没有包含 tag、探索度 ≤ `MAPPER_SEARCH_MAX_EXPLORATION`，且画像里有常打谱师（`rank.ts` 的 `favoriteMappers`）。
//   · 怎么穿插：池每要一页（`pool.ts`，每页间隔 1.5 s、会话 24 页的预算不变），谱师页与常规页交替，第一页先给谱师页（第一页可能就够水位）；
//     谱师页在前 `MAPPER_SEARCH_TOP` 位之间轮流，不连着搜同一位；每位最多 `MAPPER_SEARCH_PAGES` 页，官方说没有下一页就换人。
//   · 查询：`creator="<名字>"` 写在 `q` 的最前面（截到 `MAX_SEARCH_QUERY` 也不丢），后面接星级、时长、键数，与常规页同一套；语法照官方客户端
//     `FilterQueryParser.cs:113-116`（`creator` / `author` / `mapper`，`=`），带引号是整词匹配（`FilterCriteria.cs:250-262`；参照树 tag `2026.1117.0-lazer`）。
//     只试官方，不回退镜像（镜像的谱师语法没确认过）。
//   · 回落：谱师页搜到空页或失败，这一位在这组条件下不再搜，同一次调用接着按常规轮换搜一页（池不会把它当成「挖空了」）。
//   · 请求数：谱师页顶替的是常规页（同一份页预算、同样的间隔），镜像请求只会更少；额外的请求只有「谱师页落空、同一次调用再搜常规页」那一次，
//     同一组过滤条件下最多 `MAPPER_SEARCH_TOP` 次。谱师页本身同一组条件下最多 `MAPPER_SEARCH_TOP` × `MAPPER_SEARCH_PAGES` 次。

import { categoryStatuses, MODE_BY_INT, MODE_BY_NAME, MODE_INT, officialCoverUrl, officialPreviewUrl, statusOf, trustedMediaUrl } from '../mirror/adapters.ts'
import type { SearchWithOutcome, SearchWithRequest } from '../mirror/mirrorClient.ts'
import { officialSearchPath, parseOfficialPage, type OfficialPage } from '../mirror/officialSearch.ts'
import type { SessionPick } from '../mirror/policy.ts'
import { MirrorError, type BrowseSetting, type MirrorId, type OfficialCursor, type SearchSourceId } from '../mirror/types.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { RoamDifficulty, RoamFilters, RoamSet } from './types.ts'

/** osu.direct 的排序轮换（都实测确认过能排序）。偏移是跟排序绑定的，换排序要把偏移一起重置。 */
export const ROAM_SORTS: readonly string[] = ['ranked_date:desc', 'play_count:desc', 'favourite_count:desc', 'ranked_date:asc']

/** 起点偏移在前这么多页里随机，免得每次漫游都从最前面那批开始。 */
export const ROAM_START_WINDOW_PAGES = 8

export interface RoamCursor {
  readonly rotation: number
  readonly offset: number
}

type RoamMirror = 'mino' | 'osudirect'

const enc = encodeURIComponent
const query = (pairs: readonly (readonly [string, string])[]): string => pairs.map(([k, v]) => `${k}=${enc(v)}`).join('&')

/** 只有一个包含 tag 时当全文关键字；多个时不发（全文大概是「且」，会把「至少命中一个」搜窄），交给客户端判。 */
const keyword = (f: RoamFilters): string => (f.includeTags.length === 1 ? f.includeTags[0]! : '')

function osuDirectFilter(f: RoamFilters): string {
  const terms = [`beatmaps.mode_int = ${MODE_INT[f.mode]}`]
  if (f.mode === 'mania' && f.maniaKeys !== null) terms.push(`beatmaps.cs = ${f.maniaKeys}`)
  terms.push(`beatmaps.difficulty_rating >= ${f.stars[0]}`)
  if (f.stars[1] !== null) terms.push(`beatmaps.difficulty_rating <= ${f.stars[1]}`)
  terms.push(`beatmaps.total_length >= ${f.lengthSec[0]}`)
  if (f.lengthSec[1] !== null) terms.push(`beatmaps.total_length <= ${f.lengthSec[1]}`)
  return `[${terms.join(' AND ')}]`
}

export function roamPageUrl(mirror: RoamMirror, f: RoamFilters, cursor: RoamCursor, pageSize: number): string {
  const statuses = categoryStatuses(f.category)
  if (mirror === 'mino') {
    const pairs: [string, string][] = [['q', keyword(f)], ['limit', String(pageSize)], ['offset', String(cursor.offset)]]
    for (const s of statuses) pairs.push(['status', String(s)])
    pairs.push(['mode', String(MODE_INT[f.mode])])
    return `https://catboy.best/api/v2/search?${query(pairs)}`
  }
  const text = keyword(f)
  const pairs: [string, string][] = [
    ['q', text === '' ? osuDirectFilter(f) : `${osuDirectFilter(f)} ${text}`],
    ['sort', ROAM_SORTS[((cursor.rotation % ROAM_SORTS.length) + ROAM_SORTS.length) % ROAM_SORTS.length]!],
    ['amount', String(pageSize)],
    ['offset', String(cursor.offset)],
    ['mode', String(MODE_INT[f.mode])],
  ]
  if (statuses.length > 0) pairs.push(['status', statuses.join(',')])
  return `https://osu.direct/api/v2/search?${query(pairs)}`
}

/** #133 官方源的排序轮换（官方 `SortCriteria`，与 `ROAM_SORTS` 一一对应）。 */
export const ROAM_OFFICIAL_SORTS: readonly string[] = ['ranked_desc', 'plays_desc', 'favourites_desc', 'ranked_asc']

const fmt = (n: number): string => String(Number(n.toFixed(2)))

/** #133 漫游的官方查询路径。`q` = 官方客户端过滤语法的条件 + 单个包含 tag（同镜像的关键字规则）。#218 `lead`：写在最前面的条件（谱师）。 */
export function roamOfficialPath(f: RoamFilters, rotation: number, cursor: OfficialCursor | null, lead?: string): string {
  // 下限为 0 的条件不写（不缩小范围，只占 `q` 的长度）。
  const terms: string[] = lead === undefined ? [] : [lead]
  if (f.stars[0] > 0) terms.push(`stars>=${fmt(f.stars[0])}`)
  if (f.stars[1] !== null) terms.push(`stars<=${fmt(f.stars[1])}`)
  if (f.lengthSec[0] > 0) terms.push(`length>=${fmt(f.lengthSec[0])}`)
  if (f.lengthSec[1] !== null) terms.push(`length<=${fmt(f.lengthSec[1])}`)
  if (f.mode === 'mania' && f.maniaKeys !== null) terms.push(`keys=${f.maniaKeys}`)
  const text = keyword(f)
  if (text !== '') terms.push(text)
  const n = ROAM_OFFICIAL_SORTS.length
  const base = ROAM_OFFICIAL_SORTS[((rotation % n) + n) % n]!
  const unranked = f.category === 'pending' || f.category === 'wip' || f.category === 'graveyard'
  const sort = unranked ? base.replace(/^ranked_/, 'updated_') : base
  return officialSearchPath({ q: terms.join(' '), mode: f.mode, category: f.category, sort, cursor })
}

/** #218 按谱师捞候选：画像里的前几位。 */
export const MAPPER_SEARCH_TOP = 3
/** #218：每位谱师最多翻这么多页（官方每页 50 集）。 */
export const MAPPER_SEARCH_PAGES = 2
/** #218：探索度高于它就不按谱师捞（玩家要的是换换口味）。 */
export const MAPPER_SEARCH_MAX_EXPLORATION = 0.6

// eslint-disable-next-line no-control-regex
const UNSAFE_CREATOR = /["\u0000-\u001f\u007f]/

/** #218 官方客户端的谱师条件 `creator="<名字>"`（`FilterQueryParser.cs:113-116`；引号见 `FilterCriteria.cs:250-262`）。名字为空、带引号或控制字符时不搜（`null`）。 */
export function creatorTerm(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed === '' || UNSAFE_CREATOR.test(trimmed)) return null
  return `creator="${trimmed}"`
}

/** #218 谱师页的官方查询路径：谱师条件在最前，其余同常规页的第一轮排序（rotation 0）。名字搜不了时 `null`。 */
export function roamMapperPath(f: RoamFilters, mapper: string, cursor: OfficialCursor | null): string | null {
  const term = creatorTerm(mapper)
  return term === null ? null : roamOfficialPath(f, 0, cursor, term)
}

/** 用户把镜像锁成 Mino 或 osu.direct 时才算锁定。锁成 SayoBot 不算：它的搜索没有难度元数据，漫游搜索只走 Mino / osu.direct，回落成自动（下载仍按镜像设置走）。 */
const lockedMirror = (setting: BrowseSetting): 'mino' | 'osudirect' | null => (setting === 'mino' || setting === 'osudirect' ? setting : null)

/** 漫游的搜索计划：自动 = [会话首选, 另一家]，**不含 SayoBot**；用户锁定了 Mino / osu.direct 就只试那一家。
 *  #133：自动且已登录时官方排在最前；锁定官方只试官方（没登录时官方源直接给「未登录」失败，不发请求，也不换镜像）。`setting` 是生效值（中转没启用时 official 已经按自动处理）。 */
export function planRoamSearch(setting: BrowseSetting, pick: SessionPick, signedIn = false): SearchSourceId[] {
  if (setting === 'official') return ['official']
  const locked = lockedMirror(setting)
  if (locked !== null) return [locked]
  const first = pick.current()
  const mirrors: SearchSourceId[] = [first, first === 'mino' ? 'osudirect' : 'mino']
  return signedIn ? ['official', ...mirrors] : mirrors
}

// ---- 解析 ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

/** tag 字符串按空白切开，下划线当空白（上游 `AppSettings.ParseTags`，`Models/AppSettings.cs:422-443`；复合 tag 表不搬，匹配时按连续词，见 `filter.ts` 的 `hasTag`）。 */
function parseTags(raw: unknown): string[] {
  return str(raw).replace(/_/g, ' ').split(/\s+/).filter((w) => w !== '')
}

function yearOf(...dates: unknown[]): number | null {
  for (const raw of dates) {
    if (typeof raw !== 'string') continue
    const t = Date.parse(raw)
    if (!Number.isNaN(t)) return new Date(t).getUTCFullYear()
  }
  return null
}

/** 可选的难度属性：只收有限、非负的数；没有就不写这一项（漫游台据此不列它，不编数）。 */
function optionalStat(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
}

function parseDifficulty(raw: unknown): RoamDifficulty | null {
  if (!isRecord(raw) || typeof raw.id !== 'number' || !(raw.id > 0)) return null
  const mode: RulesetId | undefined = typeof raw.mode_int === 'number' ? MODE_BY_INT[raw.mode_int] : MODE_BY_NAME[str(raw.mode)]
  if (mode === undefined) return null
  // #87 PR-C：osu! API v2 难度上的 `cs` / `ar` / `accuracy`（OD）/ `drain`（HP）。mania 的 `cs` 是键数（已在 `keys` 里），不当 CS 记。
  const stats: { cs?: number; ar?: number; od?: number; hp?: number } = {}
  const cs = mode === 'mania' ? undefined : optionalStat(raw.cs)
  const ar = optionalStat(raw.ar)
  const od = optionalStat(raw.accuracy)
  const hp = optionalStat(raw.drain)
  if (cs !== undefined) stats.cs = cs
  if (ar !== undefined) stats.ar = ar
  if (od !== undefined) stats.od = od
  if (hp !== undefined) stats.hp = hp
  return {
    beatmapId: raw.id,
    mode,
    version: str(raw.version),
    stars: num(raw.difficulty_rating),
    lengthSec: num(raw.total_length),
    bpm: num(raw.bpm),
    keys: mode === 'mania' ? Math.round(num(raw.cs)) : 0,
    circles: num(raw.count_circles),
    sliders: num(raw.count_sliders),
    md5: str(raw.checksum),
    ...stats,
  }
}

function parseSet(raw: unknown): RoamSet | null {
  if (!isRecord(raw) || typeof raw.id !== 'number' || !Number.isFinite(raw.id) || !(raw.id > 0)) return null
  const setId = raw.id
  const title = str(raw.title)
  const artist = str(raw.artist)
  const covers = isRecord(raw.covers) ? raw.covers : {}
  return {
    setId,
    title,
    titleUnicode: str(raw.title_unicode) || title,
    artist,
    artistUnicode: str(raw.artist_unicode) || artist,
    creator: str(raw.creator),
    status: statusOf(raw.ranked, raw.status),
    year: yearOf(raw.ranked_date, raw.submitted_date),
    tags: parseTags(raw.tags),
    hasVideo: typeof raw.video === 'boolean' ? raw.video : null,
    coverUrl: trustedMediaUrl(covers.card, 'assets.ppy.sh', officialCoverUrl(setId)),
    previewUrl: trustedMediaUrl(raw.preview_url, 'b.ppy.sh', officialPreviewUrl(setId)),
    difficulties: Array.isArray(raw.beatmaps) ? raw.beatmaps.map(parseDifficulty).filter((d): d is RoamDifficulty => d !== null) : [],
  }
}

/** #133 官方 `beatmapsets/search` 的响应（`SearchBeatmapSetsResponse.cs`）→ 漫游集合 + 下一页游标。谱面集字段同镜像（osu! API v2），共用 `parseSet`。 */
export const parseRoamOfficial = (json: unknown): OfficialPage<RoamSet> => parseOfficialPage(json, parseSet)

/** Mino 与 osu.direct 的搜索响应都是 osu! API v2 谱面集的数组。SayoBot 的搜索没有难度，漫游不用它。 */
export function parseRoamSearch(mirror: SearchSourceId, json: unknown): RoamSet[] {
  if (mirror === 'official') return parseRoamOfficial(json).items
  if (mirror === 'sayobot') throw new MirrorError(mirror, 'parse', 'sayobot: roam does not search with it (no difficulties in its list)')
  if (!Array.isArray(json)) throw new MirrorError(mirror, 'parse', `${mirror}: search response is not an array`)
  return json.map(parseSet).filter((s): s is RoamSet => s !== null)
}

// ---- 搜索器：游标按镜像各存一份 ----

export interface RoamSearcherDeps {
  /** `mirrorClient.searchWith`。 */
  searchWith<T>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>>
  /** 每次现读。 */
  filters(): RoamFilters
  /** 浏览源的生效值，每次现读。 */
  setting(): BrowseSetting
  /** #133：此刻已登录 osu!（每次现读）。缺省按未登录。 */
  signedIn?(): boolean
  /** #218：此刻画像里的常打谱师（小写，次数多的在前；每次现读）。缺省没有。 */
  favoriteMappers?(): readonly string[]
  random(): number
  /** 缺省 50。 */
  pageSize?: number
}

export interface RoamSearcher {
  /** 取下一页。游标（起点偏移、已翻页数）按镜像各存一份，只推进给出结果的那家；回退到另一家时用它自己的游标。
   *  `rotation` 或过滤条件变了，所有镜像的游标一起重置并重新抽起点。 */
  search(rotation: number, signal?: AbortSignal): Promise<{ sets: RoamSet[]; mirror: SearchSourceId }>
}

/** #133 官方源的游标：跟查询（rotation + 过滤条件）绑定；`exhausted` = 官方说没有下一页了。 */
interface OfficialRoamCursor {
  readonly key: string
  cursor: OfficialCursor | null
  exhausted: boolean
}

interface MirrorCursor {
  readonly key: string
  base: number
  served: number
}

/** #218 一位谱师的谱师页游标。`done`：翻够页数、官方说没有下一页、落空或失败（这一组条件下不再搜他）。 */
interface MapperCursor {
  readonly name: string
  cursor: OfficialCursor | null
  pages: number
  done: boolean
}

export function createRoamSearcher(deps: RoamSearcherDeps): RoamSearcher {
  const pageSize = deps.pageSize ?? 50
  const cursors = new Map<MirrorId, MirrorCursor>()
  let official: OfficialRoamCursor | null = null
  const officialOf = (key: string): OfficialRoamCursor => {
    if (official === null || official.key !== key) official = { key, cursor: null, exhausted: false }
    return official
  }

  // #218 谱师页：游标跟过滤条件与谱师名单绑定（换了就从头来）；`mapperNext` = 下一次谱师页从名单的哪一位开始找；`mapperTurn` = 这一次该不该给谱师页。
  let mappers: { key: string; list: MapperCursor[] } | null = null
  let mapperNext = 0
  let mapperTurn = true

  /** 这一次的谱师页：轮到谱师页、条件允许、名单里还有没搜完的人；否则 `null`。 */
  const mapperFor = (filters: RoamFilters, signedIn: boolean, withOfficial: boolean): MapperCursor | null => {
    if (!mapperTurn || !signedIn || !withOfficial || filters.source === 'local' || filters.includeTags.length > 0 || filters.exploration > MAPPER_SEARCH_MAX_EXPLORATION) return null
    const names = (deps.favoriteMappers?.() ?? []).slice(0, MAPPER_SEARCH_TOP)
    if (names.length === 0) return null
    const key = `${JSON.stringify(filters)}|${JSON.stringify(names)}`
    if (mappers === null || mappers.key !== key) {
      mappers = { key, list: names.map((name) => ({ name, cursor: null, pages: 0, done: creatorTerm(name) === null })) }
      mapperNext = 0
    }
    const list = mappers.list
    for (let k = 0; k < list.length; k++) {
      const m = list[(mapperNext + k) % list.length]!
      if (m.done) continue
      mapperNext = (mapperNext + k + 1) % list.length
      return m
    }
    return null
  }

  /** #218：搜一页谱师页（只试官方）。有结果返回这一页；落空、失败返回 `null`（这一位不再搜），调用方接着搜常规页。 */
  const searchMapper = async (filters: RoamFilters, m: MapperCursor, signal: AbortSignal | undefined): Promise<{ sets: RoamSet[]; mirror: SearchSourceId } | null> => {
    const path = roamMapperPath(filters, m.name, m.cursor)
    if (path === null) {
      m.done = true
      return null
    }
    try {
      const out = await deps.searchWith<{ sets: RoamSet[]; cursor: OfficialCursor | null }>({
        mirrors: () => ['official'],
        urlOf: () => path,
        parse: (_source, json) => {
          const page = parseRoamOfficial(json)
          return { sets: page.items, cursor: page.cursor }
        },
        rememberPreferred: false,
        signal,
      })
      m.pages += 1
      m.cursor = out.result.cursor
      if (m.cursor === null || m.pages >= MAPPER_SEARCH_PAGES || out.result.sets.length === 0) m.done = true
      return out.result.sets.length === 0 ? null : { sets: out.result.sets, mirror: 'official' }
    } catch (error) {
      if (signal?.aborted) throw error
      // 回落：这一位不再搜，同一次调用接着搜常规页（补给照常）。
      console.error(`[roam] searching the beatmaps of a frequent mapper failed; falling back to the regular rotation`, error)
      m.done = true
      return null
    }
  }

  const cursorOf = (mirror: MirrorId, key: string): MirrorCursor => {
    let cursor = cursors.get(mirror)
    if (cursor === undefined || cursor.key !== key) {
      cursor = { key, base: Math.floor(deps.random() * ROAM_START_WINDOW_PAGES) * pageSize, served: 0 }
      cursors.set(mirror, cursor)
    }
    return cursor
  }

  return {
    async search(rotation, signal) {
      const filters = deps.filters()
      const key = `${rotation}|${JSON.stringify(filters)}`
      const setting = deps.setting()
      const signedIn = deps.signedIn?.() ?? false
      const withOfficial = setting === 'official' || (setting === 'auto' && signedIn)
      // #218：谱师页与常规页交替（见文件头）。这一次给了谱师页（不管成败），下一次就是常规页。
      const mapper = mapperFor(filters, signedIn, withOfficial)
      mapperTurn = mapper === null
      if (mapper !== null) {
        const page = await searchMapper(filters, mapper, signal)
        if (page !== null) return page
      }
      // #133：官方这一轮已经翻到底，不再请求（游标没有下一页，从头再要只会是同一批），给空页让池子换下一轮。
      if (withOfficial && officialOf(key).exhausted) return { sets: [], mirror: 'official' }
      type Page = { sets: RoamSet[]; cursor?: OfficialCursor | null }
      const request = (): Promise<SearchWithOutcome<Page>> =>
        deps.searchWith<Page>({
          mirrors: (pick) => planRoamSearch(setting, pick, signedIn),
          urlOf: (source) => {
            if (source === 'official') return roamOfficialPath(filters, rotation, officialOf(key).cursor)
            const cursor = cursorOf(source, key)
            // 漫游只搜 Mino 与 osu.direct；`planRoamSearch` 不会给出 SayoBot。
            return roamPageUrl(source === 'mino' ? 'mino' : 'osudirect', filters, { rotation, offset: cursor.base + cursor.served * pageSize }, pageSize)
          },
          parse: (source, json) => {
            if (source !== 'official') return { sets: parseRoamSearch(source, json) }
            const page = parseRoamOfficial(json)
            return { sets: page.items, cursor: page.cursor }
          },
          rememberPreferred: lockedMirror(setting) === null,
          signal,
        })
      let out = await request()
      if (out.mirror === 'official') {
        const off = officialOf(key)
        off.cursor = out.result.cursor ?? null
        off.exhausted = off.cursor === null
        return { sets: out.result.sets, mirror: 'official' }
      }
      const cursor = cursorOf(out.mirror, key)
      if (out.result.sets.length === 0 && cursor.served === 0 && cursor.base > 0) {
        // 服务端过滤很窄时，查询一共只命中几十个集合，随机起点会落在命中数之外：首页就是空的。回到 0 重来，别让池把这当成「挖空了」。
        cursor.base = 0
        out = await request()
      }
      if (out.mirror !== 'official') cursorOf(out.mirror, key).served += 1
      return { sets: out.result.sets, mirror: out.mirror }
    },
  }
}
