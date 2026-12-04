// #87 漫游缓存的装配（写法同 `appImportFlow.ts`：模块级单例）：把 `roamCache.ts` 的纯逻辑接上 IndexedDB、游玩闸门、设置里的上限与谱面库的导入流程。
// 模块加载时不开库（idb-keyval 第一次读写时才打开），也不发任何请求。
//
// 四个库：`osu-web-roam-cache`（原始 .osz 字节）、`osu-web-roam-cache-meta`（轻量索引）、`osu-web-roam-cache-lru`（在线集合号 → 缓存 id、最近使用时刻）、
// `osu-web-roam-cache-profile`（墓碑：被淘汰的集合留给画像的难度字段）。

import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting } from '../settings/store.ts'
import { appImportFlow, importGate } from '../storage/appImportFlow.ts'
import { createIdbStore } from '../storage/kvStore.ts'
import { createLibraryStore, library, type LibraryStore, type StoredBeatmapSet, type StoredBeatmapSetMeta } from '../storage/library.ts'
import { createSetSource, type SetSource } from '../storage/setSource.ts'
import { createRoamCache, sanitizeRoamCacheLimit, type RoamCache, type RoamCacheEntry, type RoamTombstone } from './roamCache.ts'

export const ROAM_CACHE_DB = 'osu-web-roam-cache'
export const ROAM_CACHE_META_DB = 'osu-web-roam-cache-meta'
export const ROAM_CACHE_LRU_DB = 'osu-web-roam-cache-lru'
export const ROAM_CACHE_PROFILE_DB = 'osu-web-roam-cache-profile'

/** 缓存的谱面（与谱面库同形，`src/storage/setSource.ts` 两边都认）。 */
export const roamCacheStore: LibraryStore = createLibraryStore(
  createIdbStore<StoredBeatmapSet>(ROAM_CACHE_DB, 'beatmapsets'),
  createIdbStore<StoredBeatmapSetMeta>(ROAM_CACHE_META_DB, 'meta'),
)

/** 设置里的上限（已校验）。 */
export const currentRoamCacheLimit = (): number => sanitizeRoamCacheLimit(getSetting(SETTINGS_SCHEMA.roamCacheLimit))

/** 会话此刻要留着的集合（在播、正在跑、预下载的下一张）由 `appRoam.ts` 登记，预下载窗口由 `appRadio.ts` 登记（各占一个键）：这里不 import 会话，免得模块互相引用。 */
const livePinSources = new Map<string, () => Iterable<number>>()
export function setRoamCacheLivePins(source: () => Iterable<number>, key = 'session'): void {
  livePinSources.set(key, source)
}
const livePins = (): number[] => [...livePinSources.values()].flatMap((source) => [...source()])

/** 全站一份漫游缓存。 */
export const roamCache: RoamCache = createRoamCache({
  store: roamCacheStore,
  lru: createIdbStore<RoamCacheEntry>(ROAM_CACHE_LRU_DB, 'lru'),
  tombstones: createIdbStore<RoamTombstone>(ROAM_CACHE_PROFILE_DB, 'tombstones'),
  whenIdle: () => importGate.whenIdle(),
  limit: currentRoamCacheLimit,
  livePins,
  now: () => Date.now(),
  // 走正常的导入：算星级、出通知、点唱机追加、刷新库内集合号都照导入流程（来源 `roam`：选歌页不因此跳走）。
  importToLibrary: (file) => appImportFlow.importPickedFiles([{ name: file.name, arrayBuffer: async () => file.data }], { origin: 'roam' }),
  libraryMetas: () => library.meta.values(),
})

/** 设置里改了上限：调低时立即淘汰。 */
export function applyRoamCacheLimit(): void {
  void roamCache.evictTo(currentRoamCacheLimit()).catch((error: unknown) => console.error('[roam] evicting the roam cache failed', error))
}

/** 开局、星级、游玩内排行榜按 id 读一集：先谱面库，再漫游缓存。 */
export const setSource: SetSource = createSetSource(library, roamCacheStore)
