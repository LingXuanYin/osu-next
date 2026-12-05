// #31 镜像客户端：搜索与下载，按 `policy.ts` 的顺序逐个镜像尝试，失败时把「谁失败了、接着试谁」交给回调。
//
// **请求只带 `{ signal }`**：不写 `headers`、`referrerPolicy`、`cache`。自定义头会触发 CORS 预检，而两家的错误响应都没有 CORS 头，
// 预检一失败就连正常请求也发不出去；镜像站靠浏览器默认的 `Referer` 认出这个站点（Mino 的下载没有 Referer 会 403），
// 所以页面也不能设 `no-referrer`（`tests/31-mirror-listing.spec.ts` 守着）。
//
// 两家的错误响应（403/404）都没有 CORS 头，浏览器里表现为 `TypeError: Failed to fetch`，分不出「不存在、被限流、被挡、服务挂了」，
// 所以任何失败都只当「这家暂时不可用」，不写出我们分不出的原因。
//
// 搜索有超时（挂住的镜像不能卡死回退）；下载没有总时限，只有停滞超时（一段时间一个字节也没收到）。
//
// #133 官方搜索源：计划里的 `official` 不走 `fetch`，走注入的 `official(path)`（`appMirror.ts` 接到 `OsuApi.searchBeatmapsets`：已认证、共享限流、经本站中转）。
// 超时、取消、回退、`onAttempt` 与镜像同一套；官方只做搜索，下载计划里没有它。

import { ADAPTERS, oszFileName } from './adapters.ts'
import { readBody } from './download.ts'
import { listingSearchPath, parseOfficialListing } from './officialSearch.ts'
import { createSessionPick, planDownload, planSearch, type DownloadNote, type SessionPick } from './policy.ts'
import {
  AllMirrorsFailedError,
  MirrorError,
  type BrowseSetting,
  type ListingCard,
  type ListingQuery,
  type MirrorId,
  type MirrorSetting,
  type OfficialCursor,
  type SearchSourceId,
} from './types.ts'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface MirrorClientDeps {
  readonly fetch: FetchLike
  readonly random: () => number
  /** 搜索请求（含读取响应）的时限，缺省 15 s。 */
  readonly searchTimeoutMs?: number
  /** 下载时多久没收到任何数据算停滞，缺省 60 s（含等响应头）。 */
  readonly stallTimeoutMs?: number
  /** #133 官方搜索：GET 一个 `beatmapsets/search?…` 路径，返回响应 JSON；失败抛 `MirrorError('official', …)`。没接（测试、没有账号层）时官方算未登录。 */
  readonly official?: (path: string) => Promise<unknown>
}

/** 每次尝试开始前回调：`failures` 是这次操作里此前失败的镜像（按顺序），界面据此写「X 失败，正在试 Y」。 */
export interface AttemptEvent {
  readonly mirror: SearchSourceId
  readonly failures: readonly MirrorError[]
  readonly notes: readonly DownloadNote[]
}

export interface SearchOptions {
  /** 浏览源的生效值（`effectiveBrowseSetting` 之后）。 */
  readonly setting: BrowseSetting
  /** #133：已登录 osu!。只影响自动：已登录时先试官方。 */
  readonly signedIn?: boolean
  /** #133：这一次不试官方（第一页来自镜像时的续页：官方的第一页会和已经显示的镜像结果混在一起）。 */
  readonly skipOfficial?: boolean
  readonly signal?: AbortSignal
  readonly onAttempt?: (event: AttemptEvent) => void
}

export interface SearchOutcome {
  readonly cards: ListingCard[]
  /** 实际给出结果的镜像（#133 起也可能是官方）。 */
  readonly mirror: SearchSourceId
  readonly failures: readonly MirrorError[]
  /** #133：结果来自官方时，下一页的游标（`null` = 没有下一页）；来自镜像时没有这一项。 */
  readonly officialCursor?: OfficialCursor | null
}

export interface DownloadOptions {
  readonly setting: MirrorSetting
  readonly noVideo: boolean
  readonly signal?: AbortSignal
  readonly onAttempt?: (event: AttemptEvent) => void
  readonly onProgress?: (received: number, total: number | null) => void
}

export interface DownloadOutcome {
  readonly file: File
  readonly mirror: MirrorId
  readonly notes: readonly DownloadNote[]
  readonly failures: readonly MirrorError[]
}

/** #87：通用搜索的一次请求。镜像计划、地址、解析由调用方给；超时、回退、取消、`onAttempt` 留在客户端这一处。 */
export interface SearchWithRequest<T> {
  /** 本次要试的镜像，按顺序。拿到本会话的搜索首选（`policy.ts` 的 `SessionPick`，客户端私有），每次调用现算。#133：可以含 `official`。 */
  readonly mirrors: (pick: SessionPick) => readonly SearchSourceId[]
  /** 某个镜像这一次请求的地址；回退时对第二家再调一次，游标（偏移、排序）由调用方按镜像各存一份。对 `official` 给的是 `beatmapsets/search?…` 路径。 */
  readonly urlOf: (mirror: SearchSourceId) => string
  /** 响应 JSON → 结果；形状不对抛 `MirrorError('parse')`。 */
  readonly parse: (mirror: SearchSourceId, json: unknown) => T
  /** 搜索成功的 Mino / osu.direct 是否成为本会话的首选（用户锁定了镜像时不记，见 `search`）。 */
  readonly rememberPreferred: boolean
  readonly signal?: AbortSignal
  readonly onAttempt?: (event: AttemptEvent) => void
}

export interface SearchWithOutcome<T> {
  readonly result: T
  /** 实际给出结果的镜像（或官方）。 */
  readonly mirror: SearchSourceId
  readonly failures: readonly MirrorError[]
}

export interface MirrorClient {
  search(query: ListingQuery, options: SearchOptions): Promise<SearchOutcome>
  /** #87：`search` 的通用形式；谱面漫游自己的查询与解析走它，不扩 `ListingCard`。 */
  searchWith<T>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>>
  download(card: ListingCard, options: DownloadOptions): Promise<DownloadOutcome>
}

const userAbort = (signal: AbortSignal): DOMException =>
  signal.reason instanceof DOMException && signal.reason.name === 'AbortError' ? signal.reason : new DOMException('Aborted', 'AbortError')

/** 一次尝试的取消与超时：用户的 signal 和计时器汇成一个 signal。`touch()` 重置计时。 */
function attemptScope(user: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const onUserAbort = (): void => controller.abort(user!.reason)
  if (user?.aborted) controller.abort(user.reason)
  user?.addEventListener('abort', onUserAbort, { once: true })
  const touch = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException('timeout', 'TimeoutError'))
    }, timeoutMs)
  }
  touch()
  return {
    signal: controller.signal,
    touch,
    isTimedOut: () => timedOut,
    dispose: (): void => {
      if (timer !== null) clearTimeout(timer)
      user?.removeEventListener('abort', onUserAbort)
    },
  }
}

function classify(mirror: SearchSourceId, error: unknown, user: AbortSignal | undefined, timedOut: boolean): MirrorError {
  if (user?.aborted) throw userAbort(user)
  if (error instanceof MirrorError) return error
  if (timedOut) return new MirrorError(mirror, 'timeout', `${mirror}: timed out`)
  const message = error instanceof Error ? error.message : String(error)
  return new MirrorError(mirror, 'network', `${mirror}: ${message}`)
}

export function createMirrorClient(deps: MirrorClientDeps): MirrorClient {
  const searchTimeoutMs = deps.searchTimeoutMs ?? 15_000
  const stallTimeoutMs = deps.stallTimeoutMs ?? 60_000
  const pick = createSessionPick(deps.random)

  /** 官方源的一次请求：注入的 `official` 不认 signal，这里让它与这次尝试的 signal（用户取消、超时）赛跑，输了的结果丢掉。 */
  function officialJson(path: string, signal: AbortSignal): Promise<unknown> {
    if (deps.official === undefined) return Promise.reject(new MirrorError('official', 'signedOut', 'official: not wired'))
    const request = deps.official(path)
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = (): void => reject(signal.reason)
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      request.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
    })
  }

  async function searchWith<T>(request: SearchWithRequest<T>): Promise<SearchWithOutcome<T>> {
    const failures: MirrorError[] = []
    for (const mirror of request.mirrors(pick)) {
      if (request.signal?.aborted) throw userAbort(request.signal)
      request.onAttempt?.({ mirror, failures: [...failures], notes: [] })
      const scope = attemptScope(request.signal, searchTimeoutMs)
      try {
        let body: unknown
        if (mirror === 'official') {
          body = await officialJson(request.urlOf(mirror), scope.signal)
        } else {
          const res = await deps.fetch(request.urlOf(mirror), { signal: scope.signal })
          if (!res.ok) throw new MirrorError(mirror, 'http', `${mirror}: HTTP ${res.status}`, res.status)
          try {
            body = await res.json()
          } catch (error) {
            if (scope.signal.aborted) throw error
            throw new MirrorError(mirror, 'parse', `${mirror}: response is not JSON`)
          }
        }
        const result = request.parse(mirror, body)
        // 锁定时不记：否则解除锁定后的「随机」其实是上次锁定的那个镜像。
        if (request.rememberPreferred) pick.succeeded(mirror)
        return { result, mirror, failures }
      } catch (error) {
        failures.push(classify(mirror, error, request.signal, scope.isTimedOut()))
      } finally {
        scope.dispose()
      }
    }
    throw new AllMirrorsFailedError(failures)
  }

  async function search(query: ListingQuery, options: SearchOptions): Promise<SearchOutcome> {
    const out = await searchWith<{ cards: ListingCard[]; cursor?: OfficialCursor | null }>({
      mirrors: (p) => planSearch(options.setting, p, options.signedIn === true).filter((m) => !(options.skipOfficial === true && m === 'official')),
      urlOf: (mirror) => (mirror === 'official' ? listingSearchPath(query) : ADAPTERS[mirror].searchUrl(query)),
      parse: (mirror, json) => {
        if (mirror !== 'official') return { cards: ADAPTERS[mirror].parseSearch(json) }
        const page = parseOfficialListing(json)
        return { cards: page.items, cursor: page.cursor }
      },
      rememberPreferred: options.setting === 'auto',
      signal: options.signal,
      onAttempt: options.onAttempt,
    })
    const base = { cards: out.result.cards, mirror: out.mirror, failures: out.failures }
    return out.mirror === 'official' ? { ...base, officialCursor: out.result.cursor ?? null } : base
  }

  async function download(card: ListingCard, options: DownloadOptions): Promise<DownloadOutcome> {
    const failures: MirrorError[] = []
    const plan = planDownload({ setting: options.setting, hasVideo: card.hasVideo, noVideo: options.noVideo, random: deps.random })
    for (const attempt of plan) {
      if (options.signal?.aborted) throw userAbort(options.signal)
      options.onAttempt?.({ mirror: attempt.mirror, failures: [...failures], notes: attempt.notes })
      const scope = attemptScope(options.signal, stallTimeoutMs)
      try {
        const res = await deps.fetch(ADAPTERS[attempt.mirror].downloadUrl(card.setId, attempt.noVideo), { signal: scope.signal })
        if (!res.ok) throw new MirrorError(attempt.mirror, 'http', `${attempt.mirror}: HTTP ${res.status}`, res.status)
        scope.touch()
        const blob = await readBody(res, { mirror: attempt.mirror, onProgress: options.onProgress, touch: scope.touch })
        return { file: new File([blob], oszFileName(card), { type: blob.type }), mirror: attempt.mirror, notes: attempt.notes, failures }
      } catch (error) {
        failures.push(classify(attempt.mirror, error, options.signal, scope.isTimedOut()))
      } finally {
        scope.dispose()
      }
    }
    throw new AllMirrorsFailedError(failures)
  }

  return { search, searchWith, download }
}
