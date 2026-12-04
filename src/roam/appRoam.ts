// #87 漫游引擎的装配：把 `src/roam/` 的纯逻辑接上真实的镜像客户端、下载管理、谱面库、成绩库、设置与存储（写法同 `src/mirror/appMirror.ts`）。
//
// 模块加载时不创建任何东西、不发任何请求：会话在玩家第一次进漫游台时才建（`appRoam()`），联网只发生在那之后（进漫游台时搜索、开始游玩时下载、
// 漫游会话存活时开局预下载下一张）。漫游下载经 `downloads.request(card, 'roam')`，下载管理据此不把它算进谱面列表的「下完自动跳转」（`downloadManager.ts`）。
//
// 会话「存活」只在内存里（方案 §3.3）：开始游玩或 Next 开局时立起，主菜单点 Solo、从漫游台返回主菜单、刷新页面都会落下。存活时结算页才有 Next，
// 游玩中才会预下载。刷新后的快照只在玩家再次打开漫游时把列表摆回来，不自动恢复会话、不发请求。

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
import { requestPresentBeatmapSet } from '../shell/presentBeatmap.ts'
import { officialCoverUrl, officialPreviewUrl } from '../mirror/adapters.ts'
import type { ListingCard } from '../mirror/types.ts'
import type { KvStore } from '../storage/kvStore.ts'

export interface AppRoam {
  readonly session: RoamSession
  readonly pool: CandidatePool
  readonly history: RoamHistory
}

export interface AppRoamOptions {
  /** 写「呈现谱面」信箱：选中这一集的这张难度并自动开局。 */
  present(librarySetId: string, options: { beatmapId: number; md5: string; start: true }): void
}

/** 设置里存的漫游过滤条件（读回来先过校验）。 */
export const currentRoamFilters = () => sanitizeRoamFilters(getSetting(SETTINGS_SCHEMA.roamFilters))

/** 两个库（建库句柄不开库：idb-keyval 第一次读写时才打开）。 */
export const ROAM_HISTORY_DB = 'osu-web-roam-history'
export const ROAM_SESSION_DB = 'osu-web-roam-session'
let historyStore: KvStore<RoamHistoryEntry> | null = null
let snapshotStore: KvStore<RoamSessionSnapshot> | null = null
const roamHistoryStore = (): KvStore<RoamHistoryEntry> => (historyStore ??= createIdbStore<RoamHistoryEntry>(ROAM_HISTORY_DB, 'history'))
const roamSnapshotStore = (): KvStore<RoamSessionSnapshot> => (snapshotStore ??= createIdbStore<RoamSessionSnapshot>(ROAM_SESSION_DB, 'session'))

export function createAppRoam(options: AppRoamOptions): AppRoam {
  const history = createRoamHistory(roamHistoryStore())
  const snapshots = roamSnapshotStore()

  const searcher = createRoamSearcher({
    searchWith: (request) => mirrorClient.searchWith(request),
    filters: currentRoamFilters,
    setting: currentMirrorSetting,
    random: () => Math.random(),
  })

  const roamDownloads: RoamDownloads = {
    // 来源 `roam`：下载管理不把它算进谱面列表的「下完自动跳转」，导入时也不让选歌页跳过去（`importFlow.ts` 的 `origin`）。
    request: (card, source) => downloads.request(card, source),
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
    // 每落一页先把列表补出来（不等补给走完，翻到水位可能要好几页、每页间隔 1.5 s）。
    onPageMerged: () => session?.topUp(),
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
    availableSetIds: currentLocalSetIds,
    findSet: async (onlineSetId) => librarySetIdOf(await library.meta.values(), onlineSetId),
    present: options.present,
    onAdvance: () => advanceRoamTrip(),
    snapshots,
    history,
    now: () => Date.now(),
  })
  return { session, pool, history }
}

// ---- 全站一份（第一次打开漫游时才建） ----------------------------------------------------------------------------------------
let instance: AppRoam | null = null
let alive = false
const aliveListeners = new Set<() => void>()
const resetListeners = new Set<() => void>()

/** 那一份被作废（删全部）时通知：漫游台据此丢掉旧会话上的订阅与卡片。 */
export function subscribeRoamReset(listener: () => void): () => void {
  resetListeners.add(listener)
  return () => void resetListeners.delete(listener)
}

/** #87 PR-C：会话开局（`present`）交给谁。漫游台的开局不经选歌页，直接进过渡屏：`App.svelte` 挂载时登记它的开局函数（读库里那一集、认出那张难度、
 *  用当前 mods 进 `PlayerLoader`）。没登记时（只在测试里）退回「呈现谱面」信箱，由选歌页选中并开局。 */
export type RoamPresentHandler = AppRoamOptions['present']
let presentHandler: RoamPresentHandler | null = null
export function setRoamPresentHandler(handler: RoamPresentHandler | null): void {
  presentHandler = handler
}

/** #87 PR-C：漫游台「巡航记录」里的「再玩一次」：库里已有的那一集，按同一条开局路径直接进过渡屏（不经引擎的列表）。 */
export function requestRoamStart(librarySetId: string, target: { beatmapId: number; md5: string }): void {
  const options = { beatmapId: target.beatmapId, md5: target.md5, start: true as const }
  if (presentHandler !== null) presentHandler(librarySetId, options)
  else requestPresentBeatmapSet(librarySetId, options)
}

/** 取全站这一份漫游（没有就建）。只在玩家进漫游台、或会话存活时调用。 */
export function appRoam(): AppRoam {
  instance ??= createAppRoam({
    present: (librarySetId, o) => {
      if (presentHandler !== null) presentHandler(librarySetId, o)
      else requestPresentBeatmapSet(librarySetId, { beatmapId: o.beatmapId, md5: o.md5, start: o.start })
    },
  })
  return instance
}

// ---- 本趟（#87 PR-C）：从主菜单进漫游台算一趟，打完的每一局记一个准确率；漫游台的状态条与「巡航记录」读它 --------------------------------
let tripAccuracies: number[] = []
/** #87：本趟流前进了几格（玩过、跳过都算）；状态条的「第 N 首」= 它 + 1。不读会话快照里的 consumed：那是跨趟累计的。 */
let tripAdvances = 0
const tripListeners = new Set<() => void>()
export const currentTripAccuracies = (): readonly number[] => tripAccuracies
export const currentTripPosition = (): number => tripAdvances + 1
export function resetRoamTrip(): void {
  tripAccuracies = []
  tripAdvances = 0
  for (const l of [...tripListeners]) l()
}
function advanceRoamTrip(): void {
  tripAdvances += 1
  for (const l of [...tripListeners]) l()
}
/** 漫游的一局进了结算页（`App.svelte` 的 `roamResults`）：准确率 0..1。 */
export function recordRoamTripResult(accuracy: number): void {
  if (!Number.isFinite(accuracy)) return
  tripAccuracies = [...tripAccuracies, accuracy]
  for (const l of [...tripListeners]) l()
}
export function subscribeRoamTrip(listener: () => void): () => void {
  tripListeners.add(listener)
  return () => void tripListeners.delete(listener)
}

/** 已经建过的那一份；没打开过漫游时是 `null`（调用方据此不建、不发请求）。 */
export const existingAppRoam = (): AppRoam | null => instance

/** 漫游会话此刻存活（结算页显示 Next、游玩中预下载的前提）。 */
export const roamSessionAlive = (): boolean => alive && instance !== null

export function setRoamSessionAlive(next: boolean): void {
  if (alive === next) return
  alive = next
  for (const l of [...aliveListeners]) l()
}

export function subscribeRoamSessionAlive(listener: () => void): () => void {
  aliveListeners.add(listener)
  return () => void aliveListeners.delete(listener)
}

/**
 * 设置里的维护动作（删全部谱面、删全部成绩）连同漫游的两个库一起清：历史与会话快照（漫游历史里记的是玩过、下过哪些谱面，谱面与成绩都删了，它也不该留着）。
 * 内存里的会话一并作废（否则它下一次 `persist()` 又把快照写回去）；之后再打开漫游是全新的一份。没打开过漫游时同样能清（库在这里按需打开）。
 */
export async function deleteAllRoamData(): Promise<void> {
  instance?.session.dispose()
  instance = null
  setRoamSessionAlive(false)
  resetRoamTrip()
  for (const l of [...resetListeners]) l()
  const history = roamHistoryStore()
  const snapshots = roamSnapshotStore()
  for (const key of await history.keys()) await history.del(key)
  for (const key of await snapshots.keys()) await snapshots.del(key)
}

/** 「按成绩建议」：按本地成绩（当前过滤的模式与键数）算出的星级区间；样本不够（`MIN_PROFILE_SAMPLES`）时 `null`。只读本地库，不联网。 */
export async function suggestRoamStars(): Promise<readonly [number, number] | null> {
  const filters = currentRoamFilters()
  const profile = buildProfile(await listAllScores(scoreStore), await library.meta.values(), filters.mode, filters.maniaKeys)
  return profile.suggestedStars
}

/** 在线集合号 → 库里的集合 id（历史里「在选歌页打开」用）；库里没有为 `null`。 */
export async function librarySetIdForOnline(onlineSetId: number): Promise<string | null> {
  return librarySetIdOf(await library.meta.values(), onlineSetId)
}

/** 历史条目 → 下载管理要的卡（「重新下载」用；历史里没存封面与状态，封面取官方地址，状态只是占位，下载不读它）。 */
export function listingCardOfHistory(entry: RoamHistoryEntry): ListingCard {
  return {
    setId: entry.setId,
    title: entry.title,
    titleUnicode: entry.title,
    artist: entry.artist,
    artistUnicode: entry.artist,
    creator: '',
    status: 'ranked',
    hasVideo: null,
    difficulties: [{ mode: entry.mode, version: entry.version, stars: entry.stars }],
    coverUrl: officialCoverUrl(entry.setId),
    previewUrl: officialPreviewUrl(entry.setId),
  }
}
