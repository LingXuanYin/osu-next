// #31 三个镜像的适配器：把一次查询翻成各家的请求地址，把响应翻成与镜像无关的 `ListingCard`。不碰网络、不碰 DOM。
//
// 端点（2026-12-01 在真 Chromium 里实测，见 issue 正文）：
//   · Mino（catboy.best）：搜索 `GET /api/v2/search?q&limit&offset&status*&mode*`（status、mode 用重复参数）；下载 `/d/<id>`，`/d/<id>n` 是无视频版。
//   · osu.direct：搜索 `GET /api/v2/search?query&amount&offset&mode&status`（status 是逗号分隔的并集，重复参数只有最后一个生效；#102 2026-12-05 复测：文档写 `q`，`query` 同样按关键字过滤，
//     其余四个参数照上面的写法生效）；下载 `/api/d/<id>`，没有无视频版；集合背景图 `/api/media/background/set/<id>`（#122 封面回退）。
//   · SayoBot：搜索 `GET api.sayobot.cn/beatmaplist?0=<limit>&1=<offset>&2=<类型>&3=<关键字>&5=<模式掩码>&6=<状态掩码>`，响应没有难度、星级、视频标记；
//     下载 `dl.sayobot.cn/beatmaps/download/{full|novideo}/<id>`（很慢，只做兜底）。
// Mino 与 osu.direct 的搜索响应都是 osu! API v2 谱面集的形状，共用一个解析。
//
// 请求不带任何自定义头：自定义头会触发 CORS 预检，而两家的错误响应都没有 CORS 头（见 `mirrorClient.ts`）。

import type { RulesetId } from '../beatmap/types.ts'
import type { ListingCard, ListingCategory, ListingDifficulty, ListingQuery, ListingStatus, MirrorId, SearchSourceId } from './types.ts'
import { MirrorError } from './types.ts'
import { channelUrl } from '../channel/platform.ts'

export interface MirrorCapabilities {
  /** 有专门的无视频下载地址。 */
  readonly noVideoVariant: boolean
  /** 搜索结果自带难度与星级、视频标记。 */
  readonly searchDifficulties: boolean
}

export interface MirrorAdapter {
  readonly id: MirrorId
  /** 给人看的名字与域名（提示条里用）。 */
  readonly label: string
  readonly host: string
  readonly capabilities: MirrorCapabilities
  searchUrl(query: ListingQuery): string
  /** 响应 JSON → 卡片。形状不对抛 `MirrorError('parse')`。 */
  parseSearch(json: unknown): ListingCard[]
  downloadUrl(setId: number, noVideo: boolean): string
}

/** 官方 `SearchCategory` → 谱面状态数字（osu! API 的 `ranked`：-2 graveyard、-1 wip、0 pending、1 ranked、2 approved、3 qualified、4 loved）。
 *  官方 Leaderboard = Ranked + Approved + Qualified + Loved（网页的 "Has Leaderboard"）；Ranked 在网页上包含 approved。 */
export function categoryStatuses(category: ListingCategory): number[] {
  switch (category) {
    case 'any':
      return []
    case 'leaderboard':
      return [1, 2, 3, 4]
    case 'ranked':
      return [1, 2]
    case 'qualified':
      return [3]
    case 'loved':
      return [4]
    case 'pending':
      return [0]
    case 'wip':
      return [-1]
    case 'graveyard':
      return [-2]
  }
}

export const MODE_INT: Readonly<Record<RulesetId, number>> = { osu: 0, taiko: 1, catch: 2, mania: 3 }
export const MODE_BY_INT: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
export const MODE_BY_NAME: Readonly<Record<string, RulesetId>> = { osu: 'osu', taiko: 'taiko', fruits: 'catch', catch: 'catch', mania: 'mania' }

const STATUS_BY_INT: Readonly<Record<number, ListingStatus>> = { [-2]: 'graveyard', [-1]: 'wip', 0: 'pending', 1: 'ranked', 2: 'approved', 3: 'qualified', 4: 'loved' }
const STATUS_BY_NAME: Readonly<Record<string, ListingStatus>> = {
  graveyard: 'graveyard',
  wip: 'wip',
  pending: 'pending',
  ranked: 'ranked',
  approved: 'approved',
  qualified: 'qualified',
  loved: 'loved',
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** 封面与试听来自官方域名（`<img>`、`<audio>` 不受 CORS 限制）；镜像没给地址、或给的不是官方域名时按集合号拼。 */
export const officialCoverUrl = (setId: number): string => `https://assets.ppy.sh/beatmaps/${setId}/covers/card.jpg`
export const officialPreviewUrl = (setId: number): string => `https://b.ppy.sh/preview/${setId}.mp3`

/** #122 封面回退：官方封面加载失败时换 osu.direct 按集合号给的背景图（`/api/media/background/set/<id>`，2026-12-05 实测：带跨站 Referer 照常返回 `image/jpeg`，不存在的集合 404）。
 *  地址只由我们按集合号拼，不从镜像响应里取。 */
export const fallbackCoverUrl = (setId: number): string => channelUrl(`https://osu.direct/api/media/background/set/${setId}`)

/** #122：一张卡片下一个该试的封面地址。先官方（卡片上的 `coverUrl`，空串跳过），再回退地址；`failed` 是已经加载失败的地址。
 *  两个都失败返回 `null`（显示无封面的样子）：每个封面最多两次请求，不循环、不定时重试。 */
export function nextCoverUrl(card: { readonly setId: number; readonly coverUrl: string }, failed: ReadonlySet<string>): string | null {
  return nextUntriedUrl([card.coverUrl, fallbackCoverUrl(card.setId)], failed)
}

/** #122 / #170：回退链里下一个该试的地址：按顺序取第一个非空、还没失败过的；都试过了为 `null`。每个地址最多一次请求，不循环、不定时重试。 */
export function nextUntriedUrl(candidates: readonly string[], failed: ReadonlySet<string>): string | null {
  for (const url of candidates) if (url !== '' && !failed.has(url)) return url
  return null
}

/** 镜像返回的地址会直接进 `<img>` / `<audio>`：只认官方两个域名的 https 地址（不带账号密码、不带端口），其余一律用我们按 id 拼出来的。 */
export function trustedMediaUrl(raw: unknown, host: 'assets.ppy.sh' | 'b.ppy.sh', fallback: string): string {
  if (typeof raw !== 'string' || raw === '') return fallback
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && url.hostname === host && url.port === '' && url.username === '' && url.password === '' ? url.toString() : fallback
  } catch {
    return fallback
  }
}

export function statusOf(numeric: unknown, name: unknown): ListingStatus {
  if (typeof numeric === 'number' && STATUS_BY_INT[numeric] !== undefined) return STATUS_BY_INT[numeric]!
  return STATUS_BY_NAME[str(name)] ?? 'pending'
}

function parseDifficulty(raw: unknown): ListingDifficulty | null {
  if (!isRecord(raw)) return null
  const mode = typeof raw.mode_int === 'number' ? MODE_BY_INT[raw.mode_int] : MODE_BY_NAME[str(raw.mode)]
  if (mode === undefined) return null
  const stars = typeof raw.difficulty_rating === 'number' && Number.isFinite(raw.difficulty_rating) && raw.difficulty_rating >= 0 ? raw.difficulty_rating : 0
  return { mode, version: str(raw.version), stars }
}

/** osu! API v2 谱面集的形状（官方 `APIBeatmapSet.cs`）→ 卡片；镜像与 #133 官方搜索共用。缺 `id` 的条目返回 `null`。 */
export function parseV2Set(raw: unknown): ListingCard | null {
  if (!isRecord(raw) || typeof raw.id !== 'number' || !Number.isFinite(raw.id)) return null
  const setId = raw.id
  const title = str(raw.title)
  const artist = str(raw.artist)
  const covers = isRecord(raw.covers) ? raw.covers : {}
  const difficulties = Array.isArray(raw.beatmaps) ? raw.beatmaps.map(parseDifficulty).filter((d): d is ListingDifficulty => d !== null) : []
  return {
    setId,
    title,
    titleUnicode: str(raw.title_unicode) || title,
    artist,
    artistUnicode: str(raw.artist_unicode) || artist,
    creator: str(raw.creator),
    status: statusOf(raw.ranked, raw.status),
    hasVideo: typeof raw.video === 'boolean' ? raw.video : null,
    difficulties,
    // 渠道要服务端代理时，进 `<img>` / `<audio>` 的地址也改走代理（`channelUrl`，网页版原样）。
    coverUrl: channelUrl(trustedMediaUrl(covers.card, 'assets.ppy.sh', officialCoverUrl(setId))),
    previewUrl: channelUrl(trustedMediaUrl(raw.preview_url, 'b.ppy.sh', officialPreviewUrl(setId))),
  }
}

function parseV2Search(mirror: MirrorId, json: unknown): ListingCard[] {
  if (!Array.isArray(json)) throw new MirrorError(mirror, 'parse', `${mirror}: search response is not an array`)
  return json.map(parseV2Set).filter((c): c is ListingCard => c !== null)
}

const minoSearchUrl = (q: ListingQuery): string => {
  const url = new URL('https://catboy.best/api/v2/search')
  url.searchParams.set('q', q.text)
  url.searchParams.set('limit', String(q.limit))
  url.searchParams.set('offset', String(q.offset))
  for (const s of categoryStatuses(q.category)) url.searchParams.append('status', String(s))
  if (q.ruleset !== 'any') url.searchParams.append('mode', String(MODE_INT[q.ruleset]))
  return url.toString()
}

const osuDirectSearchUrl = (q: ListingQuery): string => {
  const url = new URL('https://osu.direct/api/v2/search')
  url.searchParams.set('query', q.text)
  url.searchParams.set('amount', String(q.limit))
  url.searchParams.set('offset', String(q.offset))
  const statuses = categoryStatuses(q.category)
  if (statuses.length > 0) url.searchParams.set('status', statuses.join(','))
  if (q.ruleset !== 'any') url.searchParams.set('mode', String(MODE_INT[q.ruleset]))
  return url.toString()
}

/** SayoBot 的状态位掩码：1 Ranked&Approved、2 Qualified、4 Loved、8 Pending&WIP、16 Graveyard。 */
const SAYO_CLASS: Readonly<Record<Exclude<ListingCategory, 'any'>, number>> = { leaderboard: 7, ranked: 1, qualified: 2, loved: 4, pending: 8, wip: 8, graveyard: 16 }
/** SayoBot 的模式位掩码：1 std、2 taiko、4 ctb、8 mania。 */
const SAYO_MODE: Readonly<Record<RulesetId, number>> = { osu: 1, taiko: 2, catch: 4, mania: 8 }

const sayobotSearchUrl = (q: ListingQuery): string => {
  const url = new URL('https://api.sayobot.cn/beatmaplist')
  const text = q.text.trim()
  url.searchParams.set('0', String(q.limit))
  url.searchParams.set('1', String(q.offset))
  url.searchParams.set('2', text === '' ? '2' : '4') // 2 = 最新，4 = 搜索
  if (text !== '') url.searchParams.set('3', text)
  if (q.ruleset !== 'any') url.searchParams.set('5', String(SAYO_MODE[q.ruleset]))
  if (q.category !== 'any') url.searchParams.set('6', String(SAYO_CLASS[q.category]))
  return url.toString()
}

function parseSayobotSearch(json: unknown): ListingCard[] {
  // HTTP 状态是 200，成败看 body 里的 `status`（0 成功，失败是 -1）。
  if (!isRecord(json) || json.status !== 0 || !Array.isArray(json.data)) throw new MirrorError('sayobot', 'parse', 'sayobot: search response is not a successful list')
  const cards: ListingCard[] = []
  for (const raw of json.data) {
    if (!isRecord(raw) || typeof raw.sid !== 'number' || !Number.isFinite(raw.sid)) continue
    const title = str(raw.title)
    const artist = str(raw.artist)
    cards.push({
      setId: raw.sid,
      title,
      titleUnicode: str(raw.titleU) || title,
      artist,
      artistUnicode: str(raw.artistU) || artist,
      creator: str(raw.creator),
      status: statusOf(raw.approved, undefined),
      hasVideo: null,
      difficulties: null,
      coverUrl: channelUrl(officialCoverUrl(raw.sid)),
      previewUrl: channelUrl(officialPreviewUrl(raw.sid)),
    })
  }
  return cards
}

export const ADAPTERS: Readonly<Record<MirrorId, MirrorAdapter>> = {
  mino: {
    id: 'mino',
    label: 'Mino',
    host: 'catboy.best',
    capabilities: { noVideoVariant: true, searchDifficulties: true },
    searchUrl: minoSearchUrl,
    parseSearch: (json) => parseV2Search('mino', json),
    downloadUrl: (setId, noVideo) => `https://catboy.best/d/${setId}${noVideo ? 'n' : ''}`,
  },
  osudirect: {
    id: 'osudirect',
    label: 'osu.direct',
    host: 'osu.direct',
    capabilities: { noVideoVariant: false, searchDifficulties: true },
    searchUrl: osuDirectSearchUrl,
    parseSearch: (json) => parseV2Search('osudirect', json),
    downloadUrl: (setId) => `https://osu.direct/api/d/${setId}`,
  },
  sayobot: {
    id: 'sayobot',
    label: 'SayoBot',
    host: 'sayobot.cn',
    capabilities: { noVideoVariant: true, searchDifficulties: false },
    searchUrl: sayobotSearchUrl,
    parseSearch: parseSayobotSearch,
    downloadUrl: (setId, noVideo) => `https://dl.sayobot.cn/beatmaps/download/${noVideo ? 'novideo' : 'full'}/${setId}`,
  },
}

/** #133 失败说明、切换说明里搜索源的名字：镜像用自己的 label，官方写 `osu!`。 */
export const sourceLabel = (id: SearchSourceId): string => (id === 'official' ? 'osu!' : ADAPTERS[id].label)

/** 导入用的文件名：`<集合号> <艺术家> - <标题>.osz`（官方下载也是这个形状），去掉路径与保留字符、限长。 */
export function oszFileName(card: Pick<ListingCard, 'setId' | 'artist' | 'title'>): string {
  // eslint-disable-next-line no-control-regex
  const clean = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  const artist = clean(card.artist)
  const title = clean(card.title)
  const name = artist !== '' && title !== '' ? `${artist} - ${title}` : artist || title
  const stem = name === '' ? String(card.setId) : `${card.setId} ${name}`
  return `${stem.slice(0, 110)}.osz`
}
