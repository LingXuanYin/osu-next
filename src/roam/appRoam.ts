// #87 漫游引擎的装配：把 `src/roam/` 的纯逻辑接上真实的镜像客户端、下载管理、谱面库、成绩库、设置与存储（写法同 `src/mirror/appMirror.ts`）。
//
// 模块加载时不创建任何东西、不发任何请求：会话在玩家第一次进漫游台时才建（`appRoam()`），联网只发生在那之后（进漫游台时搜索、开始游玩时下载、
// 漫游会话存活时开局预下载下一张）。漫游下载经 `downloads.request(card, 'roam')`，下载管理据此不把它算进谱面列表的「下完自动跳转」（`downloadManager.ts`）。
//
// 会话「存活」只在内存里（方案 §3.3）：开始游玩或 Next 开局时立起，主菜单点 Solo、从漫游台返回主菜单、刷新页面都会落下。存活时结算页才有 Next，
// 游玩中才会预下载。刷新后的快照只在玩家再次打开漫游时把列表摆回来，不自动恢复会话、不发请求。

import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { downloads, currentLocalSetIds, currentBrowseMirrorSetting, mirrorClient, osuSignedIn, refreshLocalSetIds } from '../mirror/appMirror.ts'
import { librarySetIdOf } from '../mirror/downloadManager.ts'
import { listAllScores, scoreStore } from '../scores/scoreStore.ts'
import { createIdbStore } from '../storage/kvStore.ts'
import { library } from '../storage/library.ts'
import { createRoamHistory, type RoamHistory, type RoamHistoryEntry } from './history.ts'
import { createCandidatePool, DEFAULT_PAGE_BUDGET, waterLevelFor, type CandidatePool } from './pool.ts'
import { buildProfile } from './profile.ts'
import { officialSamplesOf, type OfficialSample } from './officialSamples.ts'
import { osuApi } from '../online/appOsuApi.ts'
import { osuAccount } from '../online/appAccount.ts'
import { apiRulesetOf } from '../online/osuScores.ts'
import { createRoamSearcher, MAPPER_SEARCH_TOP } from './query.ts'
import { createRoamSession, OFFLINE_PROFILE_OWNER, type RoamDownloads, type RoamSession, type RoamSessionSnapshot } from './session.ts'
import { roamCache, setRoamCacheLivePins } from './appRoamCache.ts'
import { clearRoamData, type SaveResult } from './roamCache.ts'
import { sanitizeRoamFilters, type RoamSource } from './types.ts'
import { cardFitsSource, createSourcedPool, localRoamSets, spentSetIdsFor } from './localSource.ts'
import { requestPresentBeatmapSet } from '../shell/presentBeatmap.ts'
import { officialCoverUrl, officialPreviewUrl } from '../mirror/adapters.ts'
import type { ListingCard } from '../mirror/types.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { RulesetId } from '../beatmap/types.ts'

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

// ---- #199 本地谱面来源：库的索引转成的候选（`localSource.ts`），按来源档与镜像的候选合起来 ---------------------------------------------
/** 重读谱面库的索引，转成漫游的候选（每次补水时，非在线档）。读失败时抛出：补水失败，漫游台显示「出错、重试」。顺带刷新「库里已有的集合号」：电台据此认出本地的卡不用下载。 */
async function loadLocalRoamSets() {
  const sets = localRoamSets(await library.meta.values())
  await refreshLocalSetIds()
  return sets
}

// ---- #87 漫游的联网闸门：进漫游台打开，离开漫游（`appRadio.ts` 的 `leaveRoam`）关上 --------------------------------------------
// 补给（翻页搜索）一轮要好几页、每页隔 1.5 s；离开漫游时还在翻的那一轮随闸门中止，非漫游的屏幕不再有漫游的搜索。
let egress = new AbortController()
export function openRoamEgress(): void {
  if (egress.signal.aborted) egress = new AbortController()
}
export function closeRoamEgress(): void {
  egress.abort()
}
/** 补给用的信号：调用方给的与闸门的合起来。 */
function egressSignal(signal: AbortSignal | undefined): AbortSignal {
  return signal === undefined ? egress.signal : AbortSignal.any([signal, egress.signal])
}

/** #87：开局时能不能预下载下一张（预下载窗口的预算，`appRadio.ts` 登记）。没登记时都能。 */
let prefetchGate: ((onlineSetId: number) => boolean) | null = null
export function setRoamPrefetchGate(gate: ((onlineSetId: number) => boolean) | null): void {
  prefetchGate = gate
}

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
    setting: currentBrowseMirrorSetting,
    // #133：已登录时先从官方搜索拿候选（规则同谱面列表，`src/mirror/policy.ts`）。
    signedIn: osuSignedIn,
    // #218：已登录、探索度中低时按画像里的常打谱师穿插官方搜索（`query.ts` 头注释）。
    favoriteMappers: () => session?.favoriteMappers(MAPPER_SEARCH_TOP) ?? [],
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
  const rawPool = createCandidatePool({
    search: (rotation, signal) => searcher.search(rotation, signal),
    freshQualified: () => session?.freshQualified() ?? 0,
    waterLevel: () => waterLevelFor(currentRoamFilters().listSize),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    pageBudget: DEFAULT_PAGE_BUDGET,
    // 每落一页先把列表补出来（不等补给走完，翻到水位可能要好几页、每页间隔 1.5 s）。
    onPageMerged: () => session?.topUp(),
  })
  // #199：池按来源档给候选：在线只要镜像的；仅本地只要库的、不翻镜像（不发任何请求）；混合两边都要。
  const sourced = createSourcedPool({
    raw: rawPool,
    source: () => currentRoamFilters().source,
    loadLocal: loadLocalRoamSets,
    freshQualified: () => session?.freshQualified() ?? 0,
    waterLevel: () => waterLevelFor(currentRoamFilters().listSize),
  })
  const pool = { ...sourced, ensureWater: (signal?: AbortSignal) => sourced.ensureWater(egressSignal(signal)) }
  /** 库里有的在线集合号：本地候选的与库的同步读数合起来（后者由谱面列表、电台订着）。 */
  const libraryHas = (onlineSetId: number): boolean => currentLocalSetIds().has(onlineSetId) || sourced.localSets().some((s) => s.setId === onlineSetId)

  session = createRoamSession({
    pool,
    // #120：画像也读漫游历史（口味、跨会话去重、跳过的负反馈）；前进之后会话会重读它。
    loadProfile: async () => {
      const filters = currentRoamFilters()
      return buildProfile(await listAllScores(scoreStore), await profileMetas(), filters.mode, filters.maniaKeys, await history.list(), await officialSamplesFor(filters, filters.source))
    },
    // #120：预下载窗口下好、放在缓存里的卡，重排时原位不动（下好的不闪、不白下）。
    keepInPlace: (onlineSetId) => roamCache.has(onlineSetId),
    filters: currentRoamFilters,
    random: () => Math.random(),
    downloads: roamDownloads,
    // 排序时算 spent 的只有谱面库（漫游缓存里的不算「库里已有」）。#199：只在在线档这样；混合与仅本地里库里的就是候选本身。
    localSetIds: () => spentSetIdsFor(currentRoamFilters().source, currentLocalSetIds()),
    // #199：谱面来源是频道：换了档，这一档不收的卡撤下（`retainMode`）。
    sourceAllows: (card) => cardFitsSource(card, currentRoamFilters().source, libraryHas),
    profileOwner: roamProfileOwner,
    findSet: setIdForOnline,
    present: (setId, o) => {
      // 开局：缓存里的那一集算「刚用过」（LRU）。
      const online = roamCache.onlineIdOf(setId)
      if (online !== null) void roamCache.touch(online).catch((error: unknown) => console.error('[roam] touching the roam cache failed', error))
      options.present(setId, o)
    },
    onAdvance: () => advanceRoamTrip(),
    mayPrefetch: (onlineSetId) => prefetchGate?.(onlineSetId) ?? true,
    snapshots,
    history,
    now: () => Date.now(),
  })
  // #199：换了谱面来源档：撤掉这一档不收的卡（库里有哪些读同步的读数，谱面列表与电台订着它），池的放弃冷却清掉、按新来源从头翻；
  // 换到仅本地时在途的镜像补给中止，那一轮按本地收尾。漫游台随后补卡（它的调谐改动走 `fill`，补水时重读库）。删全部之后换了新的一份，旧的这份退订。
  let lastSource: RoamSource = currentRoamFilters().source
  const own = session
  const offSource = subscribeSetting(SETTINGS_SCHEMA.roamFilters, (raw) => {
    if (instance?.session !== own) return offSource()
    const source = sanitizeRoamFilters(raw).source
    if (source === lastSource) return
    lastSource = source
    sourced.sourceChanged(source)
    own.retainMode()
  })
  // 缓存的钉子：在播的卡、正在跑的局、预下载的下一张（现读会话）；换上台的卡算「刚用过」。
  const live = session
  setRoamCacheLivePins(() => live.holdSetIds())
  let lastOnAir: number | null = null
  live.subscribe(() => {
    const onAir = live.list()[0]?.set.setId ?? null
    if (onAir !== null && onAir !== lastOnAir && roamCache.has(onAir)) void roamCache.touch(onAir).catch((error: unknown) => console.error('[roam] touching the roam cache failed', error))
    lastOnAir = onAir
  })
  return { session, pool, history }
}

/** 画像要的难度字段：谱面库 ∪ 漫游缓存 ∪ 墓碑（被淘汰的集合上的成绩照样算）。 */
async function profileMetas() {
  return [...(await library.meta.values()), ...(await roamCache.profileMetas())]
}

/** 在线集合号 → 能开局的那一份的 id：谱面库优先，再漫游缓存；都没有为 `null`。 */
export async function setIdForOnline(onlineSetId: number): Promise<string | null> {
  const libraryId = librarySetIdOf(await library.meta.values(), onlineSetId)
  if (libraryId !== null) return libraryId
  await roamCache.load()
  return roamCache.idOf(onlineSetId)
}

/** 「保存到曲库」（漫游台、暂停菜单、结算页、巡航记录）：缓存里的字节走正常导入，不重新下载。 */
export function saveRoamSetToLibrary(onlineSetId: number): Promise<SaveResult> {
  return roamCache.saveToLibrary(onlineSetId)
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
/** 本趟打完的每一局：真人局的准确率；电台自动接过手的一局记 `null`（算一首，不进平均，决定 Q9）。 */
let tripAccuracies: (number | null)[] = []
/** #87：本趟流前进了几格（玩过、跳过都算）；状态条的「第 N 首」= 它 + 1。不读会话快照里的 consumed：那是跨趟累计的。 */
let tripAdvances = 0
const tripListeners = new Set<() => void>()
export const currentTripAccuracies = (): readonly (number | null)[] => tripAccuracies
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
/** 漫游的一局进了结算页（`App.svelte` 的 `roamResults`）：准确率 0..1；电台自动接过手的一局传 `null`。 */
export function recordRoamTripResult(accuracy: number | null): void {
  if (accuracy !== null && !Number.isFinite(accuracy)) return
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
 * 设置里的维护动作（删全部谱面、删全部成绩）连同漫游的库一起清：历史与会话快照（漫游历史里记的是玩过、下过哪些谱面，谱面与成绩都删了，它也不该留着），
 * 删全部谱面再加漫游缓存与墓碑，删全部成绩再加墓碑。
 * 内存里的会话一并作废（否则它下一次 `persist()` 又把快照写回去）；之后再打开漫游是全新的一份。没打开过漫游时同样能清（库在这里按需打开）。
 */
export async function deleteAllRoamData(kind: 'beatmaps' | 'scores'): Promise<void> {
  instance?.session.dispose()
  instance = null
  setRoamSessionAlive(false)
  resetRoamTrip()
  for (const l of [...resetListeners]) l()
  // #87：删全部谱面连带清漫游缓存与墓碑；删全部成绩连带清墓碑（`clearRoamData`）。
  await clearRoamData(kind, { history: roamHistoryStore(), snapshots: roamSnapshotStore(), cache: roamCache })
}

/** #216：漫游画像的主人：已登录、且来源不是仅本地（`officialSamplesFor` 同一个判据：会去读官方 Best）时是那位 osu! 用户，否则 offline。 */
function roamProfileOwner(): string {
  const account = osuAccount.snapshot
  const userId = account.phase === 'signedIn' ? (account.user?.id ?? null) : null
  return userId === null || currentRoamFilters().source === 'local' ? OFFLINE_PROFILE_OWNER : `osu:${userId}`
}

/**
 * #50 D2：登录后当前模式的官方 Best 样本（`officialSamples.ts`）。没登录、没启用中转、拉不到都是空数组，画像照旧。
 * Best 按模式 24 小时只拉一次（`osuApi.ts`），所以这里每次建画像都调也只是读缓存。只读画像要的东西；漫游的谱面搜索在已登录时也可能经中转走官方（#133，`query.ts`），下载不经中转。
 */
async function officialSamplesFor(filters: { mode: RulesetId; maniaKeys: number | null }, source: RoamSource): Promise<OfficialSample[]> {
  // #199：仅本地不发任何网络请求（官方 Best 要经中转去拉）。
  if (source === 'local') return []
  const res = await osuApi.bestScores(apiRulesetOf(filters.mode))
  return res.ok ? officialSamplesOf(res.value.scores, filters.mode, filters.maniaKeys) : []
}

export interface RoamStarSuggestion {
  /** 建议星级区间；样本不够（`MIN_PROFILE_SAMPLES`）时 `null`。 */
  readonly stars: readonly [number, number] | null
  /** #50 D2：进了画像的官方 Best 样本数（没登录为 0）。 */
  readonly officialSamples: number
}

/** 「按成绩建议」：按本地成绩（当前过滤的模式与键数）算出的星级区间；#50 D2 起登录后也读官方 Best（理由见 `profile.ts` 头注释）。本地部分只读本地库。 */
export async function suggestRoamStars(): Promise<RoamStarSuggestion> {
  const filters = currentRoamFilters()
  const profile = buildProfile(await listAllScores(scoreStore), await profileMetas(), filters.mode, filters.maniaKeys, [], await officialSamplesFor(filters, filters.source))
  return { stars: profile.suggestedStars, officialSamples: profile.officialSampleCount }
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
