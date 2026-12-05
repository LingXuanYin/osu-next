// #50：osu! 账号登录的同源中转（Cloudflare Worker 的脚本部分，与静态资源同一个 Worker 部署，只有 `/api/osu/*` 先进脚本）。
//
// 为什么要有它（issue #50 已核实的约束）：osu! 的 OAuth 换令牌要 `client_secret`、没有 PKCE，secret 不能进前端；
// `osu.ppy.sh` 的 API 不对网页开 CORS。中转只做这两件事，别的都不做：
//   · 无状态：不建数据库、不用 KV / D1 / Durable Objects、不落盘；令牌、授权码、secret 不进任何日志。
//   · 密钥只从 `env.OSU_CLIENT_ID`、`env.OSU_CLIENT_SECRET` 读；缺任一个时整个 `/api/osu/*` 表现为「未启用」。
//   · 只认浏览器的同源请求（`Origin`、`Sec-Fetch-Site`），不发任何 `Access-Control-Allow-*` 头。
//   · 转给 osu! 的请求是新建的，只带必要的 `Authorization` / `Accept` / `Content-Type`（不带浏览器的 Cookie、Referer、`CF-*`）；
//     回给浏览器的响应也是新建的，只带 `Content-Type`，加 `Cache-Control: no-store`（上游的 `Set-Cookie` 等一概不带）。
//   · API 只放白名单里的路径（`checkApiQuery`），只放 GET；成绩路由与谱面搜索（#133）的查询值逐项校验，不合法的整请求 400。
//   · API 请求加服务端固定的 `x-api-version`（`OSU_API_VERSION`，依据写在常量上）；浏览器传来的这个头不转。
//
// 全部逻辑在 `handleOsuRelay` 里，`fetch` 注入，node 单测直接测（`osuRelay.test.mts`）。Worker 入口见 `index.ts`。

import {
  API_PREFIX,
  CALLBACK_PATH,
  FRAGMENT_KEYS,
  OSU_API_BASE,
  OSU_API_VERSION,
  OSU_SCOPE,
  OSU_TOKEN_URL,
  RELAY_PREFIX,
  STATUS_PATH,
  TOKEN_PATH,
  checkApiQuery,
  callbackUrl,
  type RelayStatus,
} from '../src/online/osuRelayProtocol.ts'

export interface RelayEnv {
  OSU_CLIENT_ID?: string
  OSU_CLIENT_SECRET?: string
}

export type RelayFetch = (input: string, init: RequestInit) => Promise<Response>

/** POST 体的上限（字节）：令牌与授权码都远小于它。 */
const MAX_BODY_BYTES = 16 * 1024
/** 单个令牌 / 授权码的上限与字符集（可打印 ASCII，不含空格）。 */
const TOKEN_VALUE = /^[\x21-\x7e]{1,8192}$/
/** fragment 里每个值的上限：授权码、state、错误码都短；超长的截掉不带。 */
const MAX_FRAGMENT_VALUE = 2048

type Route = 'status' | 'callback' | 'token' | 'api'

const ROUTE_METHOD: Record<Route, string> = { status: 'GET', callback: 'GET', token: 'POST', api: 'GET' }

function routeOf(pathname: string): Route | null {
  if (pathname === STATUS_PATH) return 'status'
  if (pathname === CALLBACK_PATH) return 'callback'
  if (pathname === TOKEN_PATH) return 'token'
  if (pathname.startsWith(API_PREFIX)) return 'api'
  return null
}

function baseHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra })
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: baseHeaders({ 'Content-Type': 'application/json', ...extra }) })
}

const errorBody = (error: string): { error: string } => ({ error })

/**
 * 同源检查：`Origin` 若有必须等于自身 origin；`Sec-Fetch-Site` 若有必须是 `same-origin`。
 * 两个头都没有的请求放行（老浏览器、非浏览器客户端）：它们拿不到别人的令牌，中转也不替它们存任何东西；挡的是别的网页借玩家的浏览器发请求。
 */
function isSameOrigin(request: Request, selfOrigin: string): boolean {
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== selfOrigin) return false
  const site = request.headers.get('Sec-Fetch-Site')
  if (site !== null && site !== 'same-origin') return false
  return true
}

function enabledEnv(env: RelayEnv): { clientId: string; clientSecret: string } | null {
  const clientId = typeof env.OSU_CLIENT_ID === 'string' ? env.OSU_CLIENT_ID.trim() : ''
  const clientSecret = typeof env.OSU_CLIENT_SECRET === 'string' ? env.OSU_CLIENT_SECRET.trim() : ''
  return clientId !== '' && clientSecret !== '' ? { clientId, clientSecret } : null
}

/**
 * 处理一个请求。不归中转管的（不在 `/api/osu/` 下）返回 `null`，由入口交给静态资源。
 * 顺序：路由 → 方法 → 同源（callback 除外）→ 是否启用 → 各路由自己的检查。
 */
export async function handleOsuRelay(request: Request, env: RelayEnv, fetchImpl: RelayFetch): Promise<Response | null> {
  const url = new URL(request.url)
  if (!url.pathname.startsWith(RELAY_PREFIX)) return null
  const route = routeOf(url.pathname)
  if (route === null) return json(404, errorBody('not_found'))
  if (request.method !== ROUTE_METHOD[route]) return json(405, errorBody('method_not_allowed'), { Allow: ROUTE_METHOD[route] })
  // callback 是 osu! 授权页跳回来的顶层导航，天生跨站（`Sec-Fetch-Site: cross-site`）；它不换令牌、不碰 secret，只把参数挪进 fragment。
  if (route !== 'callback' && !isSameOrigin(request, url.origin)) return json(403, errorBody('cross_origin'))
  const keys = enabledEnv(env)
  if (keys === null) return route === 'status' ? json(200, { enabled: false } satisfies RelayStatus) : json(404, errorBody('disabled'))

  switch (route) {
    case 'status':
      return json(200, { enabled: true, clientId: keys.clientId } satisfies RelayStatus)
    case 'callback':
      return callbackRedirect(url)
    case 'token':
      return token(request, url.origin, keys, fetchImpl)
    case 'api':
      return api(request, url, fetchImpl)
  }
}

/** 302 回站点根，把 osu! 回传的 `code` / `error` 与 `state` 放进 fragment（fragment 不发给服务器）。只带这三个键，别的查询参数一概不带。 */
function callbackRedirect(url: URL): Response {
  const fragment = new URLSearchParams()
  const pick = (from: string, to: string): void => {
    const v = url.searchParams.get(from)
    if (v !== null && v !== '' && v.length <= MAX_FRAGMENT_VALUE) fragment.set(to, v)
  }
  pick('code', FRAGMENT_KEYS.code)
  pick('error', FRAGMENT_KEYS.error)
  pick('state', FRAGMENT_KEYS.state)
  return new Response(null, { status: 302, headers: baseHeaders({ Location: `${url.origin}/#${fragment.toString()}` }) })
}

type TokenGrant = { kind: 'code'; code: string } | { kind: 'refresh'; refreshToken: string }

/** 只接受 `{ code }` 或 `{ refresh_token }` 两种体，多一个键都不行（`redirect_uri`、`grant_type`、`scope` 由服务端定）。 */
function parseTokenBody(text: string): TokenGrant | null {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const entries = Object.entries(body)
  if (entries.length !== 1) return null
  const [key, value] = entries[0]!
  if (typeof value !== 'string' || !TOKEN_VALUE.test(value)) return null
  if (key === 'code') return { kind: 'code', code: value }
  if (key === 'refresh_token') return { kind: 'refresh', refreshToken: value }
  return null
}

function isJsonContentType(value: string | null): boolean {
  return value !== null && value.split(';')[0]!.trim().toLowerCase() === 'application/json'
}

async function token(request: Request, origin: string, keys: { clientId: string; clientSecret: string }, fetchImpl: RelayFetch): Promise<Response> {
  if (!isJsonContentType(request.headers.get('Content-Type'))) return json(415, errorBody('unsupported_media_type'))
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return json(400, errorBody('invalid_request'))
  const grant = parseTokenBody(text)
  if (grant === null) return json(400, errorBody('invalid_request'))
  const form = new URLSearchParams({ client_id: keys.clientId, client_secret: keys.clientSecret })
  if (grant.kind === 'code') {
    form.set('grant_type', 'authorization_code')
    form.set('code', grant.code)
    form.set('redirect_uri', callbackUrl(origin))
  } else {
    form.set('grant_type', 'refresh_token')
    form.set('refresh_token', grant.refreshToken)
    form.set('scope', OSU_SCOPE)
  }
  return forward(fetchImpl, OSU_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  })
}

const BEARER = /^Bearer [\x21-\x7e]{1,8192}$/

async function api(request: Request, url: URL, fetchImpl: RelayFetch): Promise<Response> {
  const path = url.pathname.slice(API_PREFIX.length)
  const checked = checkApiQuery(path, url.searchParams)
  if (checked.kind === 'notFound') return json(404, errorBody('not_found'))
  if (checked.kind === 'invalid') return json(400, errorBody('invalid_query'))
  const authorization = request.headers.get('Authorization')
  if (authorization === null || !BEARER.test(authorization)) return json(401, errorBody('unauthorized'))
  const upstream = new URL(path, OSU_API_BASE)
  for (const [name, value] of checked.query) upstream.searchParams.append(name, value)
  return forward(fetchImpl, upstream.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: authorization, 'x-api-version': OSU_API_VERSION },
  })
}

/** 发上游请求，把结果包成新响应：状态码与正文原样，头只留 `Content-Type`。上游跳转不转给浏览器（502）；上游不通 502。 */
async function forward(fetchImpl: RelayFetch, target: string, init: RequestInit): Promise<Response> {
  let upstream: Response
  try {
    upstream = await fetchImpl(target, { ...init, redirect: 'manual' })
  } catch {
    // 只记「哪一类失败」，不带错误对象：它的消息里可能有请求内容。
    console.error('osu relay: upstream request failed')
    return json(502, errorBody('upstream_unavailable'))
  }
  if (upstream.status >= 300 && upstream.status < 400) return json(502, errorBody('upstream_redirect'))
  const headers = baseHeaders()
  const type = upstream.headers.get('Content-Type')
  if (type !== null) headers.set('Content-Type', type)
  return new Response(upstream.body, { status: upstream.status, headers })
}
