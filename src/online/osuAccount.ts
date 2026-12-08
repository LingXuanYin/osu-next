// #50：osu! 账号登录闭环（浏览器侧）。与同源中转（`worker/osuRelay.ts`）的约定见 `osuRelayProtocol.ts`。
//
// 流程：
//   1. 探测 `GET /api/osu/status`：失败、404、非 JSON、`enabled: false` 都当未启用——入口整个不出现，不重试，不往控制台写东西。
//      纯静态托管上这个地址是构建里的静态文件 `public/api/osu/status`（内容 `{"enabled":false}`，回 200）：否则浏览器会为 404 自己在控制台记一条资源加载失败。
//      部署了中转的站点上，`run_worker_first` 让这个地址先进 Worker，静态文件被盖住。
//   2. 登录：随机 `state`（256 bit）存 `sessionStorage`，跳 osu! 授权页；回调由中转 302 回站点根，`code` / `state` 在 fragment 里。
//   3. 回到站点：先抹掉 fragment（`clearFragment`），`state` 用一次即删；对不上或缺失 → 丢弃、提示失败；对上 → POST 换令牌。
//   4. 令牌存 IndexedDB（`KvStore`），记 `expiresAt`。请求前离过期不到余量、或收到 401 时用 `refresh_token` 续一次；
//      并发请求共用同一次续期。续期被拒（4xx）→ 清令牌、回未登录、提示一次；中转不通（网络错误、5xx）不算被拒，保留令牌，这次请求失败。
//   5. `me` 按 TTL 缓存在 IndexedDB，不每次打开浮层都请求。
//   6. 退出：清令牌与用户缓存、清残留的 `state`。不调 osu! 的撤销接口（`DELETE /api/v2/oauth/tokens/current` 要放进中转白名单，
//      且撤销失败时本地照样要清；本 PR 白名单只放 `me`，留给后续）。
//
// 全部依赖注入（`AccountDeps`），node 单测直接测（`osuAccount.test.mts`）；浏览器单例见 `appAccount.ts`。

import type { KvStore } from '../storage/kvStore.ts'
import {
  API_PREFIX,
  FRAGMENT_KEYS,
  OSU_AUTHORIZE_URL,
  OSU_SCOPE,
  STATUS_PATH,
  TOKEN_PATH,
  callbackUrl,
} from './osuRelayProtocol.ts'

/** `sessionStorage` 里放登录 `state` 的键。 */
export const STATE_SESSION_KEY = 'osu-oauth-state'
/** 离过期不到这么久就先续（毫秒）。 */
export const TOKEN_REFRESH_MARGIN_MS = 60_000
/** `me` 的缓存时长（毫秒）。 */
export const USER_CACHE_TTL_MS = 10 * 60_000
/** osu! 官方头像域名：头像 `<img>` 只认它的 https 地址。 */
export const AVATAR_HOST = 'a.ppy.sh'
/** `state` 的随机字节数（256 bit）。 */
const STATE_BYTES = 32

const TOKEN_KEY = 'token'
const USER_KEY = 'me'

export interface StoredToken {
  accessToken: string
  refreshToken: string
  /** 过期时刻（`deps.now()` 的时基，毫秒）。 */
  expiresAt: number
}

export interface OsuUser {
  id: number
  username: string
  /** 只会是 `https://a.ppy.sh/…`；别的地址一律 null，界面画占位。 */
  avatarUrl: string | null
  globalRank: number | null
  /** #50 D2：osu!supporter（官方 `APIUser.IsSupporter`）。全球榜按 mods 过滤要它（`LeaderboardManager.cs:110-114`）。旧缓存没有这个字段，按 false 读。 */
  isSupporter?: boolean
}

interface StoredUser {
  user: OsuUser
  fetchedAt: number
}

/** `unknown`：还没探测；`disabled`：本站没有中转（入口不出现）；`connecting`：换令牌 / 取资料中。 */
export type AccountPhase = 'unknown' | 'disabled' | 'signedOut' | 'connecting' | 'signedIn'

export interface AccountSnapshot {
  phase: AccountPhase
  user: OsuUser | null
}

/** 需要提示玩家的事：`state` 不对、玩家在授权页拒绝、换令牌失败、登录过期（续期被拒）。 */
export type AccountNotice = 'stateMismatch' | 'denied' | 'exchangeFailed' | 'sessionExpired'

export interface AccountDeps {
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  store: KvStore<unknown>
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  now: () => number
  randomBytes: (n: number) => Uint8Array
  /** 站点自己的 origin（`location.origin`）：回调地址由它算。 */
  origin: string
  notify: (notice: AccountNotice) => void
  /** 抹掉地址栏里的授权结果（`history.replaceState`）。 */
  clearFragment: () => void
  /** 探测地址，缺省 `STATUS_PATH`。站点挂在子路径下时（GitHub Pages 的 `/osu-next/`）跟着站点根走，落到构建里的静态「未启用」文件。 */
  statusUrl?: string
}

export interface CallbackFragment {
  code: string | null
  state: string | null
  error: string | null
}

/** 已登出（或会话被清掉）时请求 API 抛它。 */
export class SignedOutError extends Error {
  constructor() {
    super('osu! account: not signed in')
    this.name = 'SignedOutError'
  }
}

/** API 请求失败（`status` 为 0 表示中转不通）。 */
export class AccountApiError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`osu! account: request failed (${status})`)
    this.name = 'AccountApiError'
    this.status = status
  }
}

/** 地址栏 fragment 里的授权结果；没有任何 `osu_` 键时返回 null（不是回调，别动地址栏）。 */
export function readCallbackFragment(hash: string): CallbackFragment | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash)
  const code = params.get(FRAGMENT_KEYS.code)
  const state = params.get(FRAGMENT_KEYS.state)
  const error = params.get(FRAGMENT_KEYS.error)
  if (code === null && state === null && error === null) return null
  return { code, state, error }
}

export function generateState(randomBytes: (n: number) => Uint8Array): string {
  return Array.from(randomBytes(STATE_BYTES), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function buildAuthorizeUrl(clientId: string, origin: string, state: string): string {
  const url = new URL(OSU_AUTHORIZE_URL)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', callbackUrl(origin))
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', OSU_SCOPE)
  url.searchParams.set('state', state)
  return url.toString()
}

/** 头像地址只认 `https://a.ppy.sh/…`（不带端口、用户名、密码），思路同谱面列表的 `trustedMediaUrl`。 */
export function trustedAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '') return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && url.hostname === AVATAR_HOST && url.port === '' && url.username === '' && url.password === '' ? url.toString() : null
  } catch {
    return null
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 探测中转。任何失败都当未启用，返回 null，不抛、不写控制台（GitHub Pages、`vite dev` 下就是这个状态）。 */
export async function probeRelayStatus(fetchImpl: AccountDeps['fetch'], url: string = STATUS_PATH): Promise<{ clientId: string } | null> {
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
    if (!res.ok || !(res.headers.get('Content-Type') ?? '').includes('application/json')) return null
    const body: unknown = await res.json()
    if (!isRecord(body) || body.enabled !== true || typeof body.clientId !== 'string' || body.clientId === '') return null
    return { clientId: body.clientId }
  } catch {
    return null
  }
}

function parseToken(json: unknown, now: number, previousRefresh: string | null): StoredToken | null {
  if (!isRecord(json) || typeof json.access_token !== 'string' || json.access_token === '') return null
  const refresh = typeof json.refresh_token === 'string' && json.refresh_token !== '' ? json.refresh_token : previousRefresh
  if (refresh === null || typeof json.expires_in !== 'number' || !Number.isFinite(json.expires_in)) return null
  return { accessToken: json.access_token, refreshToken: refresh, expiresAt: now + json.expires_in * 1000 }
}

function isStoredToken(v: unknown): v is StoredToken {
  return isRecord(v) && typeof v.accessToken === 'string' && typeof v.refreshToken === 'string' && typeof v.expiresAt === 'number'
}

function isStoredUser(v: unknown): v is StoredUser {
  return isRecord(v) && typeof v.fetchedAt === 'number' && isRecord(v.user) && typeof v.user.id === 'number' && typeof v.user.username === 'string'
}

export function parseUser(json: unknown): OsuUser | null {
  if (!isRecord(json) || typeof json.id !== 'number' || typeof json.username !== 'string') return null
  const stats = isRecord(json.statistics) ? json.statistics : {}
  const rank = typeof stats.global_rank === 'number' && Number.isFinite(stats.global_rank) ? stats.global_rank : null
  return { id: json.id, username: json.username, avatarUrl: trustedAvatarUrl(json.avatar_url), globalRank: rank, isSupporter: json.is_supporter === true }
}

export class OsuAccount {
  #deps: AccountDeps
  #snapshot: AccountSnapshot = { phase: 'unknown', user: null }
  #listeners = new Set<(s: AccountSnapshot) => void>()
  #clientId: string | null = null
  #token: StoredToken | null = null
  #userFetchedAt = -Infinity
  #refreshing: Promise<StoredToken> | null = null
  #userLoading: Promise<void> | null = null
  /** 每次清掉会话加一：在途的异步结果回来时比一下，过期的不写状态、不写存储。 */
  #generation = 0
  #started: Promise<void> | null = null

  constructor(deps: AccountDeps) {
    this.#deps = deps
  }

  get snapshot(): AccountSnapshot {
    return this.#snapshot
  }

  /** Svelte store 约定：订阅时立即推一次当前值。 */
  subscribe(listener: (s: AccountSnapshot) => void): () => void {
    this.#listeners.add(listener)
    listener(this.#snapshot)
    return () => void this.#listeners.delete(listener)
  }

  #set(next: Partial<AccountSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...next }
    for (const l of [...this.#listeners]) l(this.#snapshot)
  }

  /**
   * 启动：地址栏带着授权结果时先同步抹掉它，再探测；没启用就停在 `disabled`。启用了：有授权结果走换令牌，否则恢复存着的会话。
   * 只跑一次，再调返回同一个 Promise。
   */
  start(hash: string): Promise<void> {
    return (this.#started ??= this.#start(hash))
  }

  async #start(hash: string): Promise<void> {
    const fragment = readCallbackFragment(hash)
    if (fragment !== null) this.#deps.clearFragment()
    const status = await probeRelayStatus(this.#deps.fetch, this.#deps.statusUrl)
    if (status === null) {
      this.#set({ phase: 'disabled', user: null })
      return
    }
    this.#clientId = status.clientId
    if (fragment !== null) await this.#completeSignIn(fragment)
    else await this.#restore()
  }

  /** 生成 `state`、存进 `sessionStorage`，返回授权页地址（调用方负责跳转）。未启用时返回 null。 */
  signInUrl(): string | null {
    if (this.#clientId === null) return null
    const state = generateState(this.#deps.randomBytes)
    this.#deps.session.setItem(STATE_SESSION_KEY, state)
    return buildAuthorizeUrl(this.#clientId, this.#deps.origin, state)
  }

  /** #199 弹窗登录：发起时存下、正在等的 `state`（读，不消耗）。主窗口收到弹窗回传的结果时拿它校验（`oauthPopup.ts`）；没有在等的为 null。 */
  pendingState(): string | null {
    return this.#deps.session.getItem(STATE_SESSION_KEY)
  }

  /**
   * #199 弹窗登录：弹窗把回调 fragment 交回来之后，走与整页回来同一套流程（`state` 一次即删 → 换令牌 → 取资料）。
   * 调用方（`oauthPopup.ts`）已经确认 `state` 对得上；这里仍会再校验一次。授权站点回 error（玩家点了取消）按 `denied` 提示，界面上是「已取消」。
   */
  async completeFromRelay(fragment: CallbackFragment): Promise<void> {
    await this.#started
    await this.#completeSignIn(fragment)
  }

  async #completeSignIn(fragment: CallbackFragment): Promise<void> {
    const expected = this.#deps.session.getItem(STATE_SESSION_KEY)
    this.#deps.session.removeItem(STATE_SESSION_KEY)
    if (expected === null || fragment.state === null || fragment.state !== expected) {
      this.#deps.notify('stateMismatch')
      await this.#restore()
      return
    }
    if (fragment.error !== null || fragment.code === null || fragment.code === '') {
      this.#deps.notify('denied')
      await this.#restore()
      return
    }
    this.#set({ phase: 'connecting' })
    const gen = this.#generation
    let token: StoredToken | null = null
    try {
      const res = await this.#postToken({ code: fragment.code })
      if (res.ok) token = parseToken(await res.json(), this.#deps.now(), null)
    } catch {
      token = null
    }
    if (gen !== this.#generation) return
    if (token === null) {
      this.#deps.notify('exchangeFailed')
      await this.#restore()
      return
    }
    this.#token = token
    await this.#deps.store.set(TOKEN_KEY, token)
    await this.#deps.store.del(USER_KEY)
    this.#userFetchedAt = -Infinity
    await this.#loadUser()
    if (gen === this.#generation) this.#set({ phase: 'signedIn' })
  }

  async #restore(): Promise<void> {
    const gen = this.#generation
    const [token, cached] = await Promise.all([this.#deps.store.get(TOKEN_KEY), this.#deps.store.get(USER_KEY)])
    if (gen !== this.#generation) return
    if (!isStoredToken(token)) {
      this.#token = null
      this.#set({ phase: 'signedOut', user: null })
      return
    }
    this.#token = token
    if (isStoredUser(cached)) {
      this.#userFetchedAt = cached.fetchedAt
      this.#set({ phase: 'signedIn', user: cached.user })
    } else this.#set({ phase: 'connecting', user: null })
    await this.ensureUser()
    if (gen === this.#generation && this.#token !== null) this.#set({ phase: 'signedIn' })
  }

  /** 已登录时按 TTL 取 `me`（缓存新鲜就不请求）。失败不抛：界面保留上一次的资料。 */
  async ensureUser(): Promise<void> {
    if (this.#token === null) return
    if (this.#deps.now() - this.#userFetchedAt < USER_CACHE_TTL_MS) return
    await this.#loadUser()
  }

  /** #50 D2：登录浮层的「刷新」：无视 TTL 重取一次 `me`。没登录时空操作。 */
  async reloadUser(): Promise<void> {
    if (this.#token === null) return
    await this.#loadUser()
  }

  #loadUser(): Promise<void> {
    return (this.#userLoading ??= this.#fetchUser().finally(() => (this.#userLoading = null)))
  }

  async #fetchUser(): Promise<void> {
    const gen = this.#generation
    let user: OsuUser | null = null
    try {
      user = parseUser(await this.apiGet('me'))
    } catch (err) {
      if (!(err instanceof SignedOutError)) console.warn('osu! account: could not load the profile', err instanceof AccountApiError ? err.status : '')
      return
    }
    if (gen !== this.#generation || user === null) return
    const fetchedAt = this.#deps.now()
    this.#userFetchedAt = fetchedAt
    await this.#deps.store.set(USER_KEY, { user, fetchedAt } satisfies StoredUser)
    if (gen === this.#generation) this.#set({ user })
  }

  /** 经中转 GET 一个白名单里的 API 路径（`osuRelayProtocol.ts` 的 `checkApiQuery`），返回解析后的 JSON。 */
  async apiGet(path: string): Promise<unknown> {
    let token = this.#token
    if (token === null) throw new SignedOutError()
    if (token.expiresAt - this.#deps.now() < TOKEN_REFRESH_MARGIN_MS) token = await this.#refresh(token)
    let res = await this.#authorizedGet(path, token)
    if (res.status === 401) {
      token = await this.#refresh(token)
      res = await this.#authorizedGet(path, token)
    }
    if (!res.ok) throw new AccountApiError(res.status)
    return res.json()
  }

  async #authorizedGet(path: string, token: StoredToken): Promise<Response> {
    try {
      return await this.#deps.fetch(`${API_PREFIX}${path}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token.accessToken}` }, cache: 'no-store' })
    } catch {
      throw new AccountApiError(0)
    }
  }

  /** 续一次。别的请求已经续过（手上的令牌已不是当前的）就直接用当前的；正在续就等同一次。 */
  #refresh(stale: StoredToken): Promise<StoredToken> {
    const current = this.#token
    if (current === null) return Promise.reject(new SignedOutError())
    if (current.accessToken !== stale.accessToken) return Promise.resolve(current)
    return (this.#refreshing ??= this.#doRefresh(current).finally(() => (this.#refreshing = null)))
  }

  async #doRefresh(current: StoredToken): Promise<StoredToken> {
    const gen = this.#generation
    let res: Response
    try {
      res = await this.#postToken({ refresh_token: current.refreshToken })
    } catch {
      throw new AccountApiError(0)
    }
    if (gen !== this.#generation) throw new SignedOutError()
    if (res.status >= 500) throw new AccountApiError(res.status)
    let next: StoredToken | null = null
    if (res.ok) {
      try {
        next = parseToken(await res.json(), this.#deps.now(), current.refreshToken)
      } catch {
        next = null
      }
    }
    if (gen !== this.#generation) throw new SignedOutError()
    if (next === null) {
      await this.#dropSession()
      this.#deps.notify('sessionExpired')
      throw new SignedOutError()
    }
    this.#token = next
    await this.#deps.store.set(TOKEN_KEY, next)
    return next
  }

  #postToken(body: { code: string } | { refresh_token: string }): Promise<Response> {
    return this.#deps.fetch(TOKEN_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
  }

  /** 清掉会话：令牌、用户缓存、残留的 `state`；在途的异步结果从此作废。 */
  async #dropSession(): Promise<void> {
    this.#generation++
    this.#token = null
    this.#refreshing = null
    this.#userFetchedAt = -Infinity
    this.#deps.session.removeItem(STATE_SESSION_KEY)
    if (this.#snapshot.phase !== 'disabled' && this.#snapshot.phase !== 'unknown') this.#set({ phase: 'signedOut', user: null })
    await Promise.all([this.#deps.store.del(TOKEN_KEY), this.#deps.store.del(USER_KEY)])
  }

  /** 退出：只清本地，不调 osu!。 */
  async signOut(): Promise<void> {
    await this.#dropSession()
  }
}
