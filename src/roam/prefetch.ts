// #87 预下载窗口：漫游台上「开始游玩」与「换一首」都不用等。窗口是列表的前 k 张（在播的卡在最前），k 按在播时长分三档（所有者裁定 Q2）：
//   · 在播的卡：上台立即下；
//   · 第 2 张：第 1 张下好了、或在播满 3 s；
//   · 第 3 张：在播满 10 s、或按了开始游玩（开局之后结算页 Next 也不用等）。
// 预算（钉子感知）：k ≤ min(3, 缓存上限 − 窗口外被钉住的缓存集合数)。窗口外的钉子典型是结算页上刚玩完的那一集：上限 3 时只下 2 张，
// 不会「下一张、淘汰一张」来回打转。预算不足 1 时什么都不下，等钉子松了再说。窗口里的卡由会话钉住（`appRoam.ts` 的 `livePins`），预下载不会把它们淘汰。
// 在途下载的卡离开了列表（跳过、玩过）就取消，判据是「卡还在不在列表里」，不是「在不在窗口里」（上游 `PoolDownloadPlanner.cs:44-53` 的教训）；
// 失败过一次的不自动重试（免得失败即重试的死循环）。离开漫游 `stop()`：解除武装，在途的由调用方按来源整批取消（`downloads.cancelSource('roam')`）。
//
// 纯逻辑：列表、缓存、下载、时钟都由调用方注入（装配在 `appRadio.ts`），单测在旁边（`prefetch.test.mts`）。官方没有漫游，有意偏离官方，见 #87。

import type { RoamCard } from './types.ts'

/** 第 2 张开始下的在播时长。 */
export const PREFETCH_SECOND_MS = 3000
/** 第 3 张开始下的在播时长。 */
export const PREFETCH_THIRD_MS = 10_000
/** 窗口的上限。 */
export const PREFETCH_MAX = 3

export interface PrefetchWindowInput {
  /** 列表的在线集合号，在播的在最前。 */
  readonly list: readonly number[]
  /** 漫游缓存里的集合。 */
  readonly cached: ReadonlySet<number>
  /** 被钉住的集合（显式的与会话的）。 */
  readonly pinned: ReadonlySet<number>
  readonly limit: number
  /** 在播的卡上台多久了（毫秒）。 */
  readonly onAirMs: number
  /** 在播的卡已经能放（在库或缓存里）。 */
  readonly firstReady: boolean
  /** 按了开始游玩（有一局在开 / 在跑）。 */
  readonly playStarted: boolean
}

/** 窗口的张数（Q2 的三档 ∧ 钉子感知的预算）。 */
export function prefetchWindowSize(input: PrefetchWindowInput): number {
  let staged = 1
  if (input.firstReady || input.onAirMs >= PREFETCH_SECOND_MS) staged = 2
  if (input.playStarted || input.onAirMs >= PREFETCH_THIRD_MS) staged = 3
  const head = new Set(input.list.slice(0, PREFETCH_MAX))
  let pinnedOutside = 0
  for (const id of input.pinned) if (input.cached.has(id) && !head.has(id)) pinnedOutside += 1
  return Math.max(0, Math.min(staged, PREFETCH_MAX, input.limit - pinnedOutside, input.list.length))
}

/** 窗口里的集合号（列表前 k 张）。 */
export function prefetchWindow(input: PrefetchWindowInput): number[] {
  return input.list.slice(0, prefetchWindowSize(input))
}

export type PrefetchPhase = 'queued' | 'downloading' | 'importing' | 'failed'

export interface PrefetcherDeps {
  list(): readonly RoamCard[]
  /** 正在开 / 在跑的那一局的卡（会话的 `playing`）。 */
  playing(): RoamCard | null
  /** 库或缓存里已经有。 */
  available(onlineSetId: number): boolean
  cachedIds(): ReadonlySet<number>
  pinnedIds(): ReadonlySet<number>
  limit(): number
  /** 下载（来源 `roam`）。 */
  request(card: RoamCard): void
  /** 这个集合的下载状态；空闲为 `null`。 */
  phaseOf(onlineSetId: number): PrefetchPhase | null
  /** 取消一个在途的漫游下载（谱面列表升级成 `listing` 的不取消，由调用方判断）。 */
  cancel(onlineSetId: number): void
  /** 会话、缓存、下载状态变了（任何一个）。 */
  subscribe(listener: () => void): () => void
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface RoamPrefetcher {
  start(): void
  stop(): void
  /** 此刻的窗口（缓存的钉子用）。 */
  windowSetIds(): readonly number[]
  /** `start` 之后、`stop` 之前。 */
  active(): boolean
}

export function createRoamPrefetcher(deps: PrefetcherDeps): RoamPrefetcher {
  let running = false
  let onAirId: number | null = null
  let onAirSince = 0
  let window: readonly number[] = []
  /** 本窗口请求过的集合（失败过的不再请求）。 */
  const requested = new Set<number>()
  const timers: unknown[] = []
  let off: (() => void) | null = null
  let evaluating = false

  function clearTimers(): void {
    for (const t of timers.splice(0)) deps.clearTimeout(t)
  }

  function evaluate(): void {
    if (!running || evaluating) return
    evaluating = true
    try {
      const list = deps.list()
      const onAir = list[0]?.set.setId ?? null
      if (onAir !== onAirId) {
        onAirId = onAir
        onAirSince = deps.now()
        clearTimers()
        if (onAir !== null) for (const ms of [PREFETCH_SECOND_MS, PREFETCH_THIRD_MS]) timers.push(deps.setTimeout(evaluate, ms))
      }
      const ids = list.map((c) => c.set.setId)
      window = prefetchWindow({
        list: ids,
        cached: deps.cachedIds(),
        pinned: deps.pinnedIds(),
        limit: deps.limit(),
        onAirMs: deps.now() - onAirSince,
        firstReady: onAir !== null && deps.available(onAir),
        playStarted: deps.playing() !== null,
      })
      // 在途的、已经离开列表的：取消。
      const inList = new Set(ids)
      for (const id of [...requested]) {
        if (inList.has(id)) continue
        requested.delete(id)
        const phase = deps.phaseOf(id)
        if (phase === 'queued' || phase === 'downloading') deps.cancel(id)
      }
      for (const id of window) {
        if (requested.has(id) || deps.available(id) || deps.phaseOf(id) !== null) continue
        const card = list.find((c) => c.set.setId === id)
        if (card === undefined) continue
        requested.add(id)
        deps.request(card)
      }
    } finally {
      evaluating = false
    }
  }

  return {
    start() {
      if (running) return
      running = true
      onAirId = null
      off = deps.subscribe(evaluate)
      evaluate()
    },
    stop() {
      if (!running) return
      running = false
      off?.()
      off = null
      clearTimers()
      requested.clear()
      window = []
      onAirId = null
    },
    windowSetIds: () => window,
    active: () => running,
  }
}
