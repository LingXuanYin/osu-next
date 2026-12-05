// #87 候选池：水位驱动的补给。总池（内存）收镜像搜索的结果；「还没给过玩家的达标候选」低于水位就继续翻页，翻满预算或总池挖空才停；同一时刻只跑一个。
//
// 移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`；参照提交 821df7221c27d4fbada7289fbaf65908a5b57f38）：
//   · `waterLevelFor`   ← `MainWindow.xaml.cs:136-150`（`candidateWaterLevel`：池大小 × 6，夹在 20–60）
//   · `ensureWater`     ← `MainWindow.xaml.cs:1541-1603`（`ensureCandidateSupplyAsync`：低于水位就补；放弃后冷却 1 分钟，免得「补给→重排→再补给」原地打转）与 `:1667-1717`（`extendTotalPoolAsync`：总池挖空就换一轮搜索）
//                         与 `:1667-1706`（`extendTotalPoolAsync`：换 rotation 再搜）
//   · 页预算 24           ← `Services/OsuApiClient.cs:124`（`ExtendedPageBudget`）；上游按「一轮」算，这里按整个会话算（镜像有限额）
//   · 翻页间隔 1500 ms    ← `MainWindow.xaml.cs:135`（`PoolPublishInterval`）的节奏；这里用作镜像请求的最小间隔（镜像的限流浏览器里读不到 429，所以先自己慢一点）
// 偏离：上游每个候选还要抓 `.osu` 解析键型（`admitOneBatchAsync`），这里元数据自带，没有这一步；连续两次搜索失败就停（浏览器读不到 429 / Retry-After，不重试风暴）。

import type { SearchSourceId } from '../mirror/types.ts'
import type { RoamSet } from './types.ts'

export type WaterResult = 'full' | 'exhausted' | 'failed'

export interface CandidatePool {
  /** 未消费的达标候选低于水位就翻页；达到水位 `full`；预算用完或总池挖空 `exhausted`；连续失败 `failed`。同一时刻只跑一个，并发调用共用同一次。 */
  ensureWater(signal?: AbortSignal): Promise<WaterResult>
  /** 到目前为止收到的全部集合（按集合号去重，保持到达顺序）。 */
  sets(): readonly RoamSet[]
  /** 本会话已发出的搜索页数。 */
  pagesUsed(): number
  /** #87 PR-C：搜索条件换了一个频道（漫游台切了模式）：清掉放弃冷却、rotation 回到 0，下一次补给按新条件从头翻（页预算照旧按会话算）。 */
  rearm(): void
}

export interface CandidatePoolDeps {
  /** 取下一页（`createRoamSearcher().search`）。两家都失败时抛 `AllMirrorsFailedError`。 */
  search(rotation: number, signal?: AbortSignal): Promise<{ sets: RoamSet[]; mirror: SearchSourceId }>
  /** 还没给过玩家的达标候选数。 */
  freshQualified(): number
  waterLevel(): number
  sleep(ms: number): Promise<void>
  now(): number
  /** 每会话的页数预算（上游 `ExtendedPageBudget` = 24）。 */
  pageBudget: number
  /** #87：一页里有新集合落池之后调用（会话据此先把列表补出来，不等这一轮补给走完：补到水位可能要翻好几页、每页间隔 1.5 s）。 */
  onPageMerged?(): void
}

export const PAGE_INTERVAL_MS = 1500
export const GIVE_UP_COOLDOWN_MS = 60_000
export const DEFAULT_PAGE_BUDGET = 24
/** 连续这么多页没有新集合，就算总池挖空。 */
const MAX_EMPTY_PAGES = 3
const MAX_CONSECUTIVE_FAILURES = 2

export function waterLevelFor(listSize: number): number {
  return Math.min(60, Math.max(20, Math.max(1, listSize) * 6))
}

export function createCandidatePool(deps: CandidatePoolDeps): CandidatePool {
  const all: RoamSet[] = []
  const known = new Set<number>()
  let pages = 0
  let rotation = 0
  let lastSearchAt: number | null = null
  let cooldownUntil = 0
  let cooldownResult: WaterResult = 'exhausted'
  let running: Promise<WaterResult> | null = null

  const merge = (sets: readonly RoamSet[]): number => {
    let added = 0
    for (const set of sets) {
      if (known.has(set.setId)) continue
      known.add(set.setId)
      all.push(set)
      added += 1
    }
    return added
  }

  const giveUp = (result: WaterResult): WaterResult => {
    cooldownUntil = deps.now() + GIVE_UP_COOLDOWN_MS
    cooldownResult = result
    return result
  }

  async function run(signal: AbortSignal | undefined): Promise<WaterResult> {
    if (deps.now() < cooldownUntil) return cooldownResult
    let failures = 0
    let emptyStreak = 0
    for (;;) {
      if (deps.freshQualified() >= deps.waterLevel()) return 'full'
      if (pages >= deps.pageBudget) return 'exhausted'
      if (lastSearchAt !== null) {
        const wait = PAGE_INTERVAL_MS - (deps.now() - lastSearchAt)
        if (wait > 0) await deps.sleep(wait)
      }
      if (signal?.aborted) throw signal.reason instanceof DOMException ? signal.reason : new DOMException('Aborted', 'AbortError')
      pages += 1
      lastSearchAt = deps.now()
      let page: { sets: RoamSet[] }
      try {
        page = await deps.search(rotation, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        failures += 1
        if (failures >= MAX_CONSECUTIVE_FAILURES) return giveUp('failed')
        continue
      }
      failures = 0
      const added = merge(page.sets)
      if (added > 0) deps.onPageMerged?.()
      if (added === 0) {
        // 偏移与排序都绑在 rotation 上：这一页没有新东西就换一轮。
        rotation += 1
        emptyStreak += 1
        if (emptyStreak >= MAX_EMPTY_PAGES) return giveUp('exhausted')
      } else {
        emptyStreak = 0
      }
    }
  }

  return {
    ensureWater(signal) {
      running ??= run(signal).finally(() => {
        running = null
      })
      return running
    },
    sets: () => all,
    pagesUsed: () => pages,
    rearm() {
      cooldownUntil = 0
      rotation = 0
    },
  }
}
