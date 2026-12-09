// #50 D2：osu! API 的缓存与限速层，建在账号的已认证请求（`OsuAccount.apiGet`）之上，各消费方（漫游画像、选歌页官方榜）共用一份。
//
//   · Best（`users/{me}/scores/best?mode=…&limit=100`）：存 IndexedDB，键带用户 id 与模式；每个模式 24 小时内只自动拉一次（`BEST_TTL_MS`）。
//     自动拉只发生在消费方要用时（漫游建画像）；登录浮层的「刷新」无视 24 小时，重拉当前用户缓存过的模式。拉失败本会话内不再自动拉这个模式
//     （有旧缓存就先用旧的），不自动重试。退出登录（会话被清）时 `clear()` 全部清掉（接线在 `appOsuApi.ts`）。
//     Recent 只在白名单里放开，这里不拉：理由见 `src/roam/officialSamples.ts` 头注释。
//     #216：条目只解析画像要的字段（`parseBestList`，Best 的条目不带嵌套的 `user`）；非空响应一条都读不出来算失败，不写缓存。
//     缓存带版本号（`BEST_CACHE_VERSION`）：修复前按旧解析写进去的空结果读出来版本不对，当没有缓存、立即重拉，受影响的玩家刷新一次就恢复。
//     「刷新」做完通知订阅方（`subscribeRefreshed`）：漫游据此重读画像。
//   · 谱面榜（`beatmaps/{id}/scores?type=global&mode=…[&mods[]=…]`）：只在内存里缓存 3 分钟（`BOARD_TTL_MS`），键 = 谱面 id + 模式 + mods（排序后）；
//     同一个键正在请求时复用那一次。失败不缓存、不自动重试（再选中一次才会再请求）。
//   · #133 谱面搜索（`beatmapsets/search`，谱面列表与漫游的官方搜索源）：不缓存，每次都请求，占速率名额。
//   · 全局速率：自己也限每分钟最多 `RATE_LIMIT_PER_MINUTE` 次（osu! API 使用条款的上限），滑动窗口；超了这次直接放弃，给 `throttled`，不排队、不打满。
//     缓存命中不占名额。`me`（资料，10 分钟缓存，`osuAccount.ts`）不经过这一层，量级每小时最多 6 次。
//   · 429 / 5xx / 网络不通 / 响应形状不对 → `unavailable`（界面「暂时不可用」）；404 → `notFound`；会话没了 → `signedOut`。

import type { KvStore } from '../storage/kvStore.ts'
import { AccountApiError, SignedOutError } from './osuAccount.ts'
import type { ApiRuleset } from './osuRelayProtocol.ts'
import { parseBestList, parseScoresCollection, type OnlineBestScore, type ScoresCollection } from './osuScores.ts'

export const BEST_TTL_MS = 24 * 60 * 60_000
export const BOARD_TTL_MS = 3 * 60_000
export const RATE_LIMIT_PER_MINUTE = 60
/** Best 一次拉的条数（`limit` 的上限，官方 `GetUserScoresRequest` 走分页，网站个人页一页也是这个量级）。 */
export const BEST_LIMIT = 100
/** #216：Best 缓存的版本。修复前写进去的（没有版本号、可能是被错误解析成的空结果）一律不认。 */
export const BEST_CACHE_VERSION = 2

export type OnlineFailure = 'signedOut' | 'notFound' | 'throttled' | 'unavailable'
export type OnlineResult<T> = { ok: true; value: T } | { ok: false; reason: OnlineFailure }

export type BoardScores = ScoresCollection

export interface BoardQuery {
  beatmapId: number
  mode: ApiRuleset
  /** `null` = 不按 mods 过滤（请求不带 `mods[]`）；空数组 = 只看无 mod（请求带 `NM`，官方 `LeaderboardManager.cs:115-124`）。 */
  mods: readonly string[] | null
}

export interface BestScores {
  scores: OnlineBestScore[]
  fetchedAt: number
}

interface StoredBest extends BestScores {
  version: typeof BEST_CACHE_VERSION
  userId: number
  mode: ApiRuleset
}

export interface OsuApiDeps {
  /** 经中转 GET 一个白名单路径（`OsuAccount.apiGet`）。 */
  get: (path: string) => Promise<unknown>
  /** 当前登录用户的 id；没登录为 null。 */
  userId: () => number | null
  now: () => number
  /** Best / Recent 的 IndexedDB 存储。 */
  store: KvStore<unknown>
}

export interface RateLimiter {
  /** 有名额就占一个并返回 true。 */
  tryTake(): boolean
}

/** 滑动窗口：最近 `windowMs` 之内最多 `limit` 次。 */
export function createRateLimiter(options: { limit: number; windowMs: number; now: () => number }): RateLimiter {
  const taken: number[] = []
  return {
    tryTake() {
      const now = options.now()
      while (taken.length > 0 && now - taken[0]! >= options.windowMs) taken.shift()
      if (taken.length >= options.limit) return false
      taken.push(now)
      return true
    },
  }
}

const BEST_PREFIX = 'best:'
const RECENT_PREFIX = 'recent:'
const bestKey = (userId: number, mode: ApiRuleset): string => `${BEST_PREFIX}${userId}:${mode}`

function isStoredBest(v: unknown, userId: number, mode: ApiRuleset): v is StoredBest {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Partial<StoredBest>
  return r.version === BEST_CACHE_VERSION && r.userId === userId && r.mode === mode && typeof r.fetchedAt === 'number' && Array.isArray(r.scores)
}

function failureOf(err: unknown): OnlineFailure {
  if (err instanceof SignedOutError) return 'signedOut'
  if (err instanceof AccountApiError && err.status === 404) return 'notFound'
  return 'unavailable'
}

function boardKey(q: BoardQuery): string {
  return `${q.beatmapId}|${q.mode}|${q.mods === null ? '*' : [...q.mods].sort().join(',')}`
}

function boardPath(q: BoardQuery): string {
  const params = new URLSearchParams({ type: 'global', mode: q.mode })
  if (q.mods !== null) {
    const mods = q.mods.length === 0 ? ['NM'] : [...q.mods].sort()
    for (const mod of mods) params.append('mods[]', mod)
  }
  return `beatmaps/${q.beatmapId}/scores?${params.toString()}`
}

export class OsuApi {
  #deps: OsuApiDeps
  #limiter: RateLimiter
  #board = new Map<string, { at: number; value: BoardScores }>()
  #boardInFlight = new Map<string, Promise<OnlineResult<BoardScores>>>()
  #bestInFlight = new Map<string, Promise<OnlineResult<BestScores>>>()
  /** 本会话里自动拉失败过的 Best（键同存储）：不再自动拉。 */
  #bestFailed = new Set<string>()
  /** 每次 `clear()` 加一：在途结果回来时比一下，过期的不写缓存。 */
  #generation = 0
  #refreshed = new Set<() => void>()

  constructor(deps: OsuApiDeps) {
    this.#deps = deps
    this.#limiter = createRateLimiter({ limit: RATE_LIMIT_PER_MINUTE, windowMs: 60_000, now: deps.now })
  }

  /** 占一个速率名额再请求；没有名额就不发。 */
  async #get(path: string): Promise<OnlineResult<unknown>> {
    if (!this.#limiter.tryTake()) return { ok: false, reason: 'throttled' }
    try {
      return { ok: true, value: await this.#deps.get(path) }
    } catch (err) {
      return { ok: false, reason: failureOf(err) }
    }
  }

  /** 当前用户某个模式的 Best。`force`（登录浮层的「刷新」）无视 24 小时与失败记录。 */
  bestScores(mode: ApiRuleset, options: { force?: boolean } = {}): Promise<OnlineResult<BestScores>> {
    const userId = this.#deps.userId()
    if (userId === null) return Promise.resolve({ ok: false, reason: 'signedOut' })
    const key = bestKey(userId, mode)
    const inFlight = this.#bestInFlight.get(key)
    if (inFlight !== undefined) return inFlight
    const run = this.#loadBest(userId, mode, options.force === true).finally(() => this.#bestInFlight.delete(key))
    this.#bestInFlight.set(key, run)
    return run
  }

  async #loadBest(userId: number, mode: ApiRuleset, force: boolean): Promise<OnlineResult<BestScores>> {
    const key = bestKey(userId, mode)
    const gen = this.#generation
    const raw = await this.#deps.store.get(key)
    const cached = isStoredBest(raw, userId, mode) ? raw : null
    const fresh = cached !== null && this.#deps.now() - cached.fetchedAt < BEST_TTL_MS
    if (!force && (fresh || this.#bestFailed.has(key))) {
      return cached !== null ? { ok: true, value: { scores: cached.scores, fetchedAt: cached.fetchedAt } } : { ok: false, reason: 'unavailable' }
    }
    const params = new URLSearchParams({ mode, limit: String(BEST_LIMIT) })
    const res = await this.#get(`users/${userId}/scores/best?${params.toString()}`)
    const scores = res.ok ? parseBestList(res.value) : null
    if (scores === null) {
      const reason: OnlineFailure = res.ok ? 'unavailable' : res.reason
      if (reason !== 'signedOut') this.#bestFailed.add(key)
      if (reason === 'signedOut') return { ok: false, reason }
      return cached !== null ? { ok: true, value: { scores: cached.scores, fetchedAt: cached.fetchedAt } } : { ok: false, reason }
    }
    this.#bestFailed.delete(key)
    const fetchedAt = this.#deps.now()
    if (gen === this.#generation && this.#deps.userId() === userId) {
      await this.#deps.store.set(key, { version: BEST_CACHE_VERSION, userId, mode, fetchedAt, scores } satisfies StoredBest)
    }
    return { ok: true, value: { scores, fetchedAt } }
  }

  /** 登录浮层的「刷新」：重拉当前用户缓存过的每个模式的 Best（无视 24 小时）。 */
  async refresh(): Promise<void> {
    const userId = this.#deps.userId()
    if (userId === null) return
    const prefix = `${BEST_PREFIX}${userId}:`
    const modes = (await this.#deps.store.keys()).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length) as ApiRuleset)
    this.#board.clear()
    // #217：本会话里自动拉失败过的模式也解禁：存储里没有它时这里不会替它重拉，刷新之后消费方（漫游重读画像）的自动拉要能发出去。
    this.#bestFailed.clear()
    await Promise.all(modes.map((mode) => this.bestScores(mode, { force: true })))
    for (const listener of [...this.#refreshed]) listener()
  }

  /** #216：「刷新」做完时通知（漫游据此重读画像、更新建议星级）。返回退订。 */
  subscribeRefreshed(listener: () => void): () => void {
    this.#refreshed.add(listener)
    return () => void this.#refreshed.delete(listener)
  }

  /** 退出登录：Best / Recent 存储与内存缓存全部清掉；在途的结果作废。 */
  async clear(): Promise<void> {
    this.#generation++
    this.#board.clear()
    this.#bestFailed.clear()
    const keys = (await this.#deps.store.keys()).filter((k) => k.startsWith(BEST_PREFIX) || k.startsWith(RECENT_PREFIX))
    await Promise.all(keys.map((k) => this.#deps.store.del(k)))
  }

  /**
   * #133 谱面搜索（`beatmapsets/search?…`，路径由 `src/mirror/officialSearch.ts` 拼）。不缓存（翻页靠游标、查询千变万化），每次都占一个速率名额。
   * 没登录时不请求，直接 `signedOut`（自动模式据此走镜像，锁定官方据此显示登录提示）。
   */
  searchBeatmapsets(path: string): Promise<OnlineResult<unknown>> {
    if (this.#deps.userId() === null) return Promise.resolve({ ok: false, reason: 'signedOut' })
    return this.#get(path)
  }

  /** 缓存里新鲜的谱面榜（不请求）；没有返回 null。 */
  peekBeatmapScores(q: BoardQuery): BoardScores | null {
    const hit = this.#board.get(boardKey(q))
    return hit !== undefined && this.#deps.now() - hit.at < BOARD_TTL_MS ? hit.value : null
  }

  /** 谱面的全球榜。 */
  beatmapScores(q: BoardQuery): Promise<OnlineResult<BoardScores>> {
    const cached = this.peekBeatmapScores(q)
    if (cached !== null) return Promise.resolve({ ok: true, value: cached })
    const key = boardKey(q)
    const inFlight = this.#boardInFlight.get(key)
    if (inFlight !== undefined) return inFlight
    const gen = this.#generation
    const run = this.#get(boardPath(q))
      .then((res): OnlineResult<BoardScores> => {
        if (!res.ok) return res
        const value = parseScoresCollection(res.value)
        if (value === null) return { ok: false, reason: 'unavailable' }
        if (gen === this.#generation) this.#board.set(key, { at: this.#deps.now(), value })
        return { ok: true, value }
      })
      .finally(() => this.#boardInFlight.delete(key))
    this.#boardInFlight.set(key, run)
    return run
  }
}
