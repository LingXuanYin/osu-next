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
 * API 白名单：`me` 与 `me/<mode>`（本 PR 只放这两种）。值是该路径放行的查询参数名（都没有，查询串整段丢弃）。
 * 不在表里的路径一律不转发——中转不是通用代理。
 */
export function allowedApiQuery(path: string): readonly string[] | null {
  if (path === 'me') return []
  if (path.startsWith('me/') && (API_RULESETS as readonly string[]).includes(path.slice(3))) return []
  return null
}

/** 状态探测的返回体。未启用时只有 `enabled: false`。 */
export interface RelayStatus {
  enabled: boolean
  clientId?: string
}
