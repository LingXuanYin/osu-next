// #133 官方谱面搜索（osu! API v2 `beatmapsets/search`）：把列表与漫游的查询翻成请求路径，把响应翻成卡片与下一页游标。纯函数，不碰网络、不碰 DOM。
// 请求经账号的已认证请求（`OsuAccount.apiGet`）与 API 层的共享限流（`OsuApi.searchBeatmapsets`，每分钟 60 次）发往本站中转，中转再逐项校验参数
// （`osuRelayProtocol.ts` 的 `checkApiQuery`）。这里拼出来的每个参数都要过得了那张白名单。
//
// 字段与参数只照 MIT 客户端树（`pinned-b11b274d`），不读服务端源码：
//   · 请求 `SearchBeatmapSetsRequest.cs:84-115`：`q`（`query != null` 就发，空文本框是 `q=`）、`m`（选了模式才发，`OnlineID`）、`s`（`SearchCategory` 小写）、
//     `sort`（`<criteria>_<asc|desc>`）、`nsfw`（缺省 `SearchExplicit.Hide` → `false`）；`c` / `e` / `g` / `l` 本站列表没有对应的筛选行，不发。
//   · 翻页：响应的 `cursor` 对象（`ResponseWithCursor.cs:12-13`）每个键原样发回成 `cursor[<键>]=<值>`（`WebRequestExtensions.cs:17-23`）；
//     `cursor` 为 null 表示没有下一页（`BeatmapListingFilterControl.cs:249-251`）。不按偏移翻页，也没有 `limit`（每页条数由服务端定）。
//   · 响应 `SearchBeatmapSetsResponse.cs`：`beatmapsets`（`APIBeatmapSet` 数组）、`total`。谱面集字段与镜像的 v2 形状相同，卡片解析共用 `parseV2Set`；
//     差异：官方的 `status` 是名字（没有镜像那个数字 `ranked`，`statusOf` 两样都认）；`preview_url` 是协议相对地址（`//b.ppy.sh/…`），
//     过不了 `trustedMediaUrl`，落到按集合号拼的官方试听地址（同一个文件）。
//   · 缺省排序照官方 `BeatmapListingSortTabControl.Reset`（`BeatmapListingSortTabControl.cs:59-61`）：有关键字 relevance，否则 Pending 及之后的分类 updated、其余 ranked，降序。

import type { RulesetId } from '../beatmap/types.ts'
import type { OnlineFailure } from '../online/osuApi.ts'
import { CURSOR_KEY, CURSOR_VALUE, MAX_CURSOR_KEYS, MAX_SEARCH_QUERY } from '../online/osuRelayProtocol.ts'
import { MODE_INT, parseV2Set } from './adapters.ts'
import { MirrorError, type ListingCard, type ListingCategory, type ListingQuery, type OfficialCursor } from './types.ts'

export const OFFICIAL_SEARCH_ROUTE = 'beatmapsets/search'

/** 一页官方搜索结果。`cursor` 为 `null` = 没有下一页；`total` 是服务端给的命中总数（没给为 `null`）。 */
export interface OfficialPage<T> {
  readonly items: T[]
  readonly cursor: OfficialCursor | null
  readonly total: number | null
}

export interface OfficialSearchParams {
  readonly q: string
  readonly mode: RulesetId | 'any'
  readonly category: ListingCategory
  /** `<criteria>_<asc|desc>`，取值见 `osuRelayProtocol.ts` 的 `SEARCH_SORT_CRITERIA`。 */
  readonly sort: string
  readonly cursor: OfficialCursor | null | undefined
}

/** 官方缺省排序（`BeatmapListingSortTabControl.cs:59-61`）。本站列表的分类都在 Favourites 之外，`category >= Pending` 就是 Pending / WIP / Graveyard。 */
export function officialSortFor(category: ListingCategory, hasQuery: boolean): string {
  if (hasQuery) return 'relevance_desc'
  return category === 'pending' || category === 'wip' || category === 'graveyard' ? 'updated_desc' : 'ranked_desc'
}

/** 请求路径（`beatmapsets/search?…`，交给 `OsuApi.searchBeatmapsets`）。参数顺序同官方 `CreateWebRequest`。关键字超过中转的上限时截断，不让整次搜索变成 400。 */
export function officialSearchPath(p: OfficialSearchParams): string {
  const params = new URLSearchParams()
  params.set('q', p.q.slice(0, MAX_SEARCH_QUERY))
  if (p.mode !== 'any') params.set('m', String(MODE_INT[p.mode]))
  // 本站的分类与官方 `SearchCategory` 一一同名（`types.ts` 的 `ListingCategory`），没有映射不了的。
  params.set('s', p.category)
  params.set('sort', p.sort)
  params.set('nsfw', 'false')
  if (p.cursor) for (const [key, value] of Object.entries(p.cursor)) params.set(`cursor[${key}]`, value)
  return `${OFFICIAL_SEARCH_ROUTE}?${params.toString()}`
}

/** 谱面列表的一次查询 → 请求路径。偏移与条数不发（官方靠游标翻页，每页条数由服务端定）。 */
export function listingSearchPath(query: ListingQuery): string {
  const text = query.text.trim()
  return officialSearchPath({ q: text, mode: query.ruleset, category: query.category, sort: officialSortFor(query.category, text !== ''), cursor: query.officialCursor })
}

/** 响应里的 `cursor` → 下一页的游标。值只收字符串与有限数字；任何一个键或值过不了中转的字符集，整个游标作废（当成没有下一页，免得下一页请求被中转 400）。 */
export function parseOfficialCursor(raw: unknown): OfficialCursor | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const entries = Object.entries(raw)
  if (entries.length === 0 || entries.length > MAX_CURSOR_KEYS) return null
  const out: Record<string, string> = {}
  for (const [key, value] of entries) {
    const text = typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null
    if (text === null || !CURSOR_KEY.test(key) || !CURSOR_VALUE.test(text)) return null
    out[key] = text
  }
  return out
}

/** 响应 → 一页结果，谱面集由 `parseSet` 解析（列表用 `parseV2Set`，漫游用自己的）。形状不对抛 `MirrorError('official', 'parse')`。 */
export function parseOfficialPage<T>(json: unknown, parseSet: (raw: unknown) => T | null): OfficialPage<T> {
  if (typeof json !== 'object' || json === null || Array.isArray(json) || !Array.isArray((json as { beatmapsets?: unknown }).beatmapsets)) {
    throw new MirrorError('official', 'parse', 'official: search response has no beatmapsets array')
  }
  const body = json as { beatmapsets: unknown[]; cursor?: unknown; total?: unknown }
  const total = typeof body.total === 'number' && Number.isSafeInteger(body.total) && body.total >= 0 ? body.total : null
  return { items: body.beatmapsets.map(parseSet).filter((s): s is T => s !== null), cursor: parseOfficialCursor(body.cursor), total }
}

export const parseOfficialListing = (json: unknown): OfficialPage<ListingCard> => parseOfficialPage(json, parseV2Set)

/** API 层（`OsuApi`）的失败 → 官方源的失败。`unavailable`（429、5xx、网络不通、令牌续期失败以外的错误）与 `notFound` 都算 `http`：界面只说「osu! 没有响应」。 */
export function officialFailure(reason: OnlineFailure): MirrorError {
  const kind = reason === 'signedOut' ? 'signedOut' : reason === 'throttled' ? 'throttled' : 'http'
  return new MirrorError('official', kind, `official: ${reason}`)
}
