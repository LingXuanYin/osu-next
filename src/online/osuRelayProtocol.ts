// #50：浏览器与同源中转（`worker/osuRelay.ts`）之间的约定。两边都 import 这一份，不各写一套字面量。
//
// 中转是无状态的：它只替浏览器做两件浏览器自己做不了的事——带 `client_secret` 换 / 续令牌（osu! 的 OAuth 没有 PKCE），
// 以及转发白名单里的 API 请求（`osu.ppy.sh` 的 API 不对网页开 CORS）。令牌只存在玩家的浏览器里。
// 纯函数与常量，浏览器与 Worker 都能用，不碰 DOM 与 Node 的全局。

/** 中转的路径前缀：只有它下面的请求进 Worker 脚本，其余都由静态资源服务。 */
export const RELAY_PREFIX = '/api/osu/'
export const STATUS_PATH = '/api/osu/status'
export const CALLBACK_PATH = '/api/osu/callback'
export const TOKEN_PATH = '/api/osu/token'
export const API_PREFIX = '/api/osu/v2/'

/** 官方站点；授权页、换令牌、API 都在它下面。 */
export const OSU_ORIGIN = 'https://osu.ppy.sh'
export const OSU_AUTHORIZE_URL = `${OSU_ORIGIN}/oauth/authorize`
export const OSU_TOKEN_URL = `${OSU_ORIGIN}/oauth/token`
export const OSU_API_BASE = `${OSU_ORIGIN}/api/v2/`
/** 固定的授权范围：读自己的公开资料。 */
export const OSU_SCOPE = 'identify public'

/** 回调把授权结果放进站点根地址的 fragment（fragment 不发给服务器）时用的键。带前缀，免得与站内别的 fragment 用法撞名。 */
export const FRAGMENT_KEYS = { code: 'osu_code', state: 'osu_state', error: 'osu_error' } as const

/** `/api/v2/users/{user}/{mode}` 等路由用的模式名（官方 API 的 `Ruleset` 枚举）。 */
export const API_RULESETS = ['osu', 'taiko', 'fruits', 'mania'] as const
export type ApiRuleset = (typeof API_RULESETS)[number]

/** OAuth 的 `redirect_uri`：只由站点自己的 origin 算出，不收调用方传入的地址。 */
export function callbackUrl(origin: string): string {
  return `${origin}${CALLBACK_PATH}`
}

/**
 * 转发给 osu! API 时由中转固定加上的 `x-api-version`（浏览器传来的这个头不认，中转只转 `Accept` / `Authorization`）。
 * 依据：官方客户端每个 API 请求都带它（`osu.Game/Online/API/APIRequest.cs:136`），取值 `APIAccess.APIVersion`（`APIAccess.cs:85-93`）：
 * 发布版是 `AssemblyVersion.Major * 10000 + Minor`，版本号 `年.月日` 所以就是 `年月日`；开发版直接取当天 `yyyyMMdd`。
 * 这里固定成参照树钉住的那一版（`pinned-b11b274d`，2026-07-17）会发的值：响应的成绩结构因此与本仓照着读的
 * `SoloScoreInfo.cs` / `APIScoresCollection.cs`（同一版）一致，不随服务器的「缺省版本」漂移。升级参照树时一起改。
 */
export const OSU_API_VERSION = '20260717'

/** 谱面榜一次请求的 mods 个数上限（官方 mod 目录一个模式不到 40 个，正常的「Selected Mods」组合远少于它）。 */
export const MAX_SCORE_MODS = 16

/** 十进制正整数 id：不带前导零、符号、空白、编码字符，最多 12 位。 */
const ONLINE_ID = /^[1-9][0-9]{0,11}$/
const LIMIT = /^(?:100|[1-9][0-9]?)$/
const OFFSET = /^(?:0|[1-9][0-9]{0,5})$/
const FLAG = /^[01]$/
/** 官方 mod 缩写：2–3 位大写字母或数字（`HD`、`NM`、`4K`、`10K`、`SV2`；参照树 `pinned-b11b274d` 里全部 `Acronym =>` 都是这个形状，测试用 mod 除外）。 */
const MOD_ACRONYM = /^[A-Z0-9]{2,3}$/

type QueryRule = (value: string) => boolean
const isRuleset: QueryRule = (v) => (API_RULESETS as readonly string[]).includes(v)
const USER_SCORES_RULES: Record<string, QueryRule> = {
  mode: isRuleset,
  limit: (v) => LIMIT.test(v),
  offset: (v) => OFFSET.test(v),
  legacy_only: (v) => FLAG.test(v),
}
const RECENT_RULES: Record<string, QueryRule> = { ...USER_SCORES_RULES, include_fails: (v) => FLAG.test(v) }
/** 谱面榜：`type` 本 PR 只放 `global`（官方还有 country / friend / team，要 supporter 或好友列表，不做）。`mods[]` 可重复，单独校验。 */
const BEATMAP_SCORES_RULES: Record<string, QueryRule> = {
  mode: isRuleset,
  legacy_only: (v) => FLAG.test(v),
  type: (v) => v === 'global',
}
const MODS_PARAM = 'mods[]'

// ---- #133：谱面搜索 `beatmapsets/search`。参数逐项照官方客户端的 `SearchBeatmapSetsRequest.cs:84-115`（`pinned-b11b274d`）----
/** `q` 的长度上限（UTF-16 码元）。官方客户端不限长；这里取 200：玩家的关键词加漫游拼的过滤语法（`stars>=… length<=… keys=…`）远小于它。 */
export const MAX_SEARCH_QUERY = 200
/** 游标的键最多几个。官方客户端把响应里 `cursor` 对象的每个键原样发回（`WebRequestExtensions.cs:17-23`），键的个数由服务端的排序决定（排序字段 + id）。 */
export const MAX_CURSOR_KEYS = 4
/** 游标参数：`cursor[<键>]=<值>`（`WebRequestExtensions.cs:21`：`"cursor[" + x.Key + "]"`，值取 `JValue.ToString(InvariantCulture)`）。 */
export const CURSOR_KEY = /^[a-z_][a-z0-9_.]{0,31}$/
const CURSOR_PARAM = /^cursor\[([^\]]*)\]$/
/** 游标值：数字、时间戳、小数、带符号的指数都在这个字符集里；不放空白、斜杠、百分号、引号。按标题 / 艺术家排序时值是任意文本，本站不用这两种排序。 */
export const CURSOR_VALUE = /^[A-Za-z0-9._:+-]{1,64}$/
/** 官方 `SearchCategory`（`SearchCategory.cs`）的小写名（`SearchBeatmapSetsRequest.cs:93` `ToLowerInvariant()`）。 */
export const SEARCH_CATEGORIES = ['any', 'leaderboard', 'ranked', 'qualified', 'loved', 'favourites', 'pending', 'wip', 'graveyard', 'mine'] as const
/** 官方 `SortCriteria`（`SortCriteria.cs`）的小写名；方向 `asc` / `desc`（`SearchBeatmapSetsRequest.cs:47,101`）。 */
export const SEARCH_SORT_CRITERIA = ['title', 'artist', 'difficulty', 'updated', 'ranked', 'rating', 'plays', 'favourites', 'relevance', 'nominations'] as const
/** 官方 `SearchGeneral`（`SearchGeneral.cs`）的 snake_case 名（`SearchBeatmapSetsRequest.cs:88` `ToSnakeCase()`），点分隔。 */
const SEARCH_GENERAL = new Set(['recommended', 'converts', 'follows', 'spotlights', 'featured_artists'])
/** 官方 `SearchExtra`（`SearchExtra.cs`）的小写名（`SearchBeatmapSetsRequest.cs:104`），点分隔。 */
const SEARCH_EXTRA = new Set(['video', 'storyboard'])
/** 官方 `SearchGenre` 的整数值（`SearchGenre.cs`：Any = 0 不发，8 是空号）。 */
const SEARCH_GENRES = new Set(['1', '2', '3', '4', '5', '6', '7', '9', '10', '11', '12', '13', '14'])
/** 官方 `SearchLanguage` 的整数值（`SearchLanguage.cs`：按声明顺序 0–14，Any = 0 不发）。 */
const SEARCH_LANGUAGES = new Set(Array.from({ length: 14 }, (_, i) => String(i + 1)))
const SORT_VALUES = new Set(SEARCH_SORT_CRITERIA.flatMap((c) => [`${c}_asc`, `${c}_desc`]))
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

/** 点分隔的枚举集合：每段都在表里、不重复、不空。 */
const dotSet =
  (allowed: ReadonlySet<string>): QueryRule =>
  (v) => {
    const parts = v.split('.')
    return parts.every((p) => allowed.has(p)) && new Set(parts).size === parts.length
  }

/**
 * 谱面搜索。`r`（按成绩评级筛）、`played`（玩过 / 没玩过）要 osu!supporter（官方 `BeatmapListingFilterControl.cs:259-275` 对非 supporter 改显示提示），
 * 本站不放：不在表里 → 400。
 */
const SEARCH_RULES: Record<string, QueryRule> = {
  q: (v) => v.length <= MAX_SEARCH_QUERY && !CONTROL_CHARS.test(v),
  m: (v) => /^[0-3]$/.test(v),
  s: (v) => (SEARCH_CATEGORIES as readonly string[]).includes(v),
  sort: (v) => SORT_VALUES.has(v),
  nsfw: (v) => v === 'true' || v === 'false',
  c: dotSet(SEARCH_GENERAL),
  e: dotSet(SEARCH_EXTRA),
  g: (v) => SEARCH_GENRES.has(v),
  l: (v) => SEARCH_LANGUAGES.has(v),
}

/** 白名单检查的结果：`ok` 时 `query` 是要原样转给上游的参数（顺序同请求）；`notFound` → 404；`invalid` → 400。 */
export type ApiQueryCheck = { kind: 'ok'; query: readonly (readonly [string, string])[] } | { kind: 'notFound' } | { kind: 'invalid' }

function routeRules(path: string): Record<string, QueryRule> | 'dropQuery' | null {
  if (path === 'me') return 'dropQuery'
  if (path.startsWith('me/') && (API_RULESETS as readonly string[]).includes(path.slice(3))) return 'dropQuery'
  const parts = path.split('/')
  if (parts.length === 4 && parts[0] === 'users' && ONLINE_ID.test(parts[1]!) && parts[2] === 'scores') {
    if (parts[3] === 'best') return USER_SCORES_RULES
    if (parts[3] === 'recent') return RECENT_RULES
  }
  if (parts.length === 3 && parts[0] === 'beatmaps' && ONLINE_ID.test(parts[1]!) && parts[2] === 'scores') return BEATMAP_SCORES_RULES
  if (path === 'beatmapsets/search') return SEARCH_RULES
  return null
}

/**
 * API 白名单。不在表里的路径一律不转发（中转不是通用代理）：
 *   · `me`、`me/<mode>`：读自己的资料。查询串整段丢弃（#128 起的行为）。
 *   · `users/{id}/scores/best`、`users/{id}/scores/recent`：`mode`、`limit`（1–100）、`offset`（≥ 0）、`legacy_only`（0/1）；recent 另有 `include_fails`（0/1）。
 *   · `beatmaps/{id}/scores`：`mode`、`legacy_only`、`type`（只有 `global`）、`mods[]`（官方 mod 缩写，不重复，最多 `MAX_SCORE_MODS` 个）。
 *   · #133 `beatmapsets/search`：`q`（≤ `MAX_SEARCH_QUERY`，不含控制字符，可空：官方客户端空文本框时发 `q=`）、`m`（0–3）、`s`、`sort`、`nsfw`、`c`、`e`、`g`、`l`
 *     （官方枚举，见 `SEARCH_RULES`），游标 `cursor[<键>]`（键 `CURSOR_KEY`，值 `CURSOR_VALUE`，不重复，最多 `MAX_CURSOR_KEYS` 个）。
 * 成绩与搜索路由的查询逐项校验：未知参数、重复参数、不合法的值，整个请求 400，不悄悄丢掉。
 * `path` 是 URL 里 `/api/osu/v2/` 之后的原文（仍是百分号编码的形式），所以编码过的 id（`%31`）不是数字，落到 404。
 */
export function checkApiQuery(path: string, search: URLSearchParams): ApiQueryCheck {
  const rules = routeRules(path)
  if (rules === null) return { kind: 'notFound' }
  if (rules === 'dropQuery') return { kind: 'ok', query: [] }
  const query: (readonly [string, string])[] = []
  const seen = new Set<string>()
  const mods = new Set<string>()
  const cursorKeys = new Set<string>()
  for (const [name, value] of search) {
    if (rules === SEARCH_RULES && name.startsWith('cursor')) {
      const key = CURSOR_PARAM.exec(name)?.[1]
      if (key === undefined || !CURSOR_KEY.test(key) || cursorKeys.has(key) || !CURSOR_VALUE.test(value)) return { kind: 'invalid' }
      cursorKeys.add(key)
      if (cursorKeys.size > MAX_CURSOR_KEYS) return { kind: 'invalid' }
      query.push([name, value])
      continue
    }
    if (name === MODS_PARAM && rules === BEATMAP_SCORES_RULES) {
      if (!MOD_ACRONYM.test(value) || mods.has(value)) return { kind: 'invalid' }
      mods.add(value)
      if (mods.size > MAX_SCORE_MODS) return { kind: 'invalid' }
      query.push([name, value])
      continue
    }
    const rule = Object.hasOwn(rules, name) ? rules[name] : undefined
    if (rule === undefined || seen.has(name) || !rule(value)) return { kind: 'invalid' }
    seen.add(name)
    query.push([name, value])
  }
  return { kind: 'ok', query }
}

/** 状态探测的返回体。未启用时只有 `enabled: false`。 */
export interface RelayStatus {
  enabled: boolean
  clientId?: string
}
