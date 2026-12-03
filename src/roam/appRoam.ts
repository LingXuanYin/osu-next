// #87 漫游引擎的装配：把 `src/roam/` 的纯逻辑接上真实的镜像客户端、下载管理、谱面库、成绩库、设置与存储（写法同 `src/mirror/appMirror.ts`）。
//
// **PR-A 不接线**：本文件只导出工厂，没有任何生产调用方，模块加载时不创建任何东西、不发任何请求；联网只发生在调用方点了「漫游」之后（PR-B）。
// 工厂而不是模块级单例，因为「怎么写信箱」（`present`）要等 PR-B 给 `presentBeatmap.ts` 加上 `beatmapId` 与 `start` 才有真实实现，不在这里假装接好。
// 另两件留给 PR-B：
//   · 漫游下载经 `downloads.request(card, 'roam')`，下载管理目前只收一个参数，来源被忽略——`presentAfterDownload`（谱面列表开着时自动跳转）还会把漫游下载当成列表下载，要在 PR-B 里隔开；
//   · 设置里「全部删除」的维护动作要连同漫游历史、快照两个库一起清（`storage/maintenanceDeleteAll`）。

import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting } from '../settings/store.ts'
import { downloads, currentLocalSetIds, currentMirrorSetting, mirrorClient } from '../mirror/appMirror.ts'
import { librarySetIdOf } from '../mirror/downloadManager.ts'
import { listAllScores, scoreStore } from '../scores/scoreStore.ts'
import { createIdbStore } from '../storage/kvStore.ts'
import { library } from '../storage/library.ts'
import { createRoamHistory, type RoamHistory, type RoamHistoryEntry } from './history.ts'
import { createCandidatePool, DEFAULT_PAGE_BUDGET, waterLevelFor, type CandidatePool } from './pool.ts'
import { buildProfile } from './profile.ts'
import { createRoamSearcher } from './query.ts'
import { createRoamSession, type RoamDownloads, type RoamSession, type RoamSessionSnapshot } from './session.ts'
import { sanitizeRoamFilters } from './types.ts'

export interface AppRoam {
  readonly session: RoamSession
  readonly pool: CandidatePool
  readonly history: RoamHistory
}

export interface AppRoamOptions {
  /** 写「呈现谱面」信箱：选中这一集的这张难度并自动开局。 */
  present(librarySetId: string, options: { beatmapId: number; start: true }): void
}

/** 设置里存的漫游过滤条件（读回来先过校验）。 */
export const currentRoamFilters = () => sanitizeRoamFilters(getSetting(SETTINGS_SCHEMA.roamFilters))

export function createAppRoam(options: AppRoamOptions): AppRoam {
  const history = createRoamHistory(createIdbStore<RoamHistoryEntry>('osu-web-roam-history', 'history'))
  const snapshots = createIdbStore<RoamSessionSnapshot>('osu-web-roam-session', 'session')

  const searcher = createRoamSearcher({
    searchWith: (request) => mirrorClient.searchWith(request),
    filters: currentRoamFilters,
    setting: currentMirrorSetting,
    random: () => Math.random(),
  })

  const roamDownloads: RoamDownloads = {
    // 来源标记在 PR-B 接到下载管理（见文件头）。
    request: (card) => downloads.request(card),
    cancel: (setId) => downloads.cancel(setId),
    viewOf: (setId) => downloads.viewOf(setId),
    subscribe: (listener) => downloads.subscribe(listener),
  }

  // 池与会话互相要对方的数：池要「还没给过的达标候选数」，会话要池里的集合。`session` 在池之后赋值，调用都发生在装配完成之后。
  let session: RoamSession | null = null
  const pool = createCandidatePool({
    search: (rotation, signal) => searcher.search(rotation, signal),
    freshQualified: () => session?.freshQualified() ?? 0,
    waterLevel: () => waterLevelFor(currentRoamFilters().listSize),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    pageBudget: DEFAULT_PAGE_BUDGET,
  })

  session = createRoamSession({
    pool,
    loadProfile: async () => {
      const filters = currentRoamFilters()
      return buildProfile(await listAllScores(scoreStore), await library.meta.values(), filters.mode, filters.maniaKeys)
    },
    filters: currentRoamFilters,
    random: () => Math.random(),
    downloads: roamDownloads,
    localSetIds: currentLocalSetIds,
    findLibrarySetId: async (onlineSetId) => librarySetIdOf(await library.meta.values(), onlineSetId),
    present: options.present,
    snapshots,
    history,
    now: () => Date.now(),
  })
  return { session, pool, history }
}
