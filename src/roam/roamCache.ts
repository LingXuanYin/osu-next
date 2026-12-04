// #87 漫游缓存：漫游下载的谱面先进这里，不进谱面库（选歌页、点唱机的库队列、库里的计数都看不到它们），玩家点「保存到曲库」才搬进库。
// 形状与谱面库相同（`LibraryStore`：原始 .osz 字节 + 轻量索引，`importOszFiles` 写进来），另有一个 LRU 索引（在线集合号 → 缓存 id、最近使用时刻）
// 与「墓碑」（被淘汰的集合留下画像要的难度字段，玩家在它上面的成绩照样算进口味画像）。
//
// 纯逻辑：存储、导入闸门、上限、时钟、往库里导入都由调用方注入（装配在 `appRoamCache.ts`），单测在旁边（`roamCache.test.mts`）。
// 官方没有漫游，这个缓存是有意偏离官方，见 #87。
//
// LRU：超过上限（设置 `roamCacheLimit`，1–20，缺省 3）就淘汰最久没用的、没被钉住的集合，直到数量不超过上限；全钉住时暂时超限，钉子松了再淘汰。
// 钉子两类：显式的（`pin`：正在玩 / 结算页上的那一集、在途的保存）与会话现读的（`livePins`：在播的卡、正在跑的局、开局时预下载的下一张）。
// 写入（导入）照谱面库的规矩等游玩闸门（`importGate.whenIdle`，暂停也算在游玩里），并且不算星级（便宜；开局的过渡屏照常现算）。

import { librarySetIdOf } from '../mirror/downloadManager.ts'
import { importOszFiles } from '../storage/import.ts'
import { deleteAllBeatmapSets, type LibraryStore, type StoredBeatmapSet, type StoredBeatmapSetMeta } from '../storage/library.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { ProfileMeta } from './profile.ts'

export const ROAM_CACHE_LIMIT_MIN = 1
export const ROAM_CACHE_LIMIT_MAX = 20
export const ROAM_CACHE_LIMIT_DEFAULT = 3

/** 设置里读回来的上限：整数，夹进 [1, 20]；不是数时回到缺省。 */
export function sanitizeRoamCacheLimit(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return ROAM_CACHE_LIMIT_DEFAULT
  return Math.min(ROAM_CACHE_LIMIT_MAX, Math.max(ROAM_CACHE_LIMIT_MIN, Math.round(raw)))
}

/** LRU 索引的一条（键是在线集合号的字符串形式）。在线集合号取镜像给的号（下载请求里的），不取谱面文件里的 `BeatmapSetID`。 */
export interface RoamCacheEntry {
  readonly onlineSetId: number
  readonly cacheId: string
  readonly lastUsedAt: number
}

/** 被淘汰的集合留下的画像字段（`ProfileMeta`）：成绩按 md5 关联，淘汰之后这些成绩照样算进画像。 */
export interface RoamTombstone {
  readonly onlineSetId: number
  readonly sets: ProfileMeta['sets']
}

export interface RoamCacheStores {
  readonly store: LibraryStore
  readonly lru: KvStore<RoamCacheEntry>
  readonly tombstones: KvStore<RoamTombstone>
}

export interface RoamCacheDeps extends RoamCacheStores {
  /** 游玩闸门：不在游玩（含暂停）时兑现。 */
  whenIdle(): Promise<void>
  /** 现读的上限（已校验）。 */
  limit(): number
  /** 会话此刻要留着的集合（在播、正在跑、预下载的下一张）。 */
  livePins?(): Iterable<number>
  now(): number
  /** 正常的导入（星级、通知、点唱机、库内集合号都照导入流程走），来源 `roam`。 */
  importToLibrary(file: { readonly name: string; readonly data: ArrayBuffer }): Promise<void>
  libraryMetas(): Promise<readonly StoredBeatmapSetMeta[]>
}

/** 保存到曲库的结果：`saved` 搬进去了；`already` 库里本来就有（缓存那份随之丢掉）；`missing` 缓存里没有；`failed` 导入没成功（缓存那份留着）。 */
export type SaveResult = 'saved' | 'already' | 'missing' | 'failed'

export interface RoamCache {
  /** 读 LRU 索引进内存（只做一次；顺手清掉索引指向不存在的条目、没有索引的孤儿字节）。其余异步方法都会先等它。 */
  load(): Promise<void>
  /** 一份下载好的 .osz 进缓存（等游玩闸门）；返回缓存 id。导入失败抛错。之后按上限淘汰。 */
  ingest(file: { readonly name: string; readonly data: ArrayBuffer }, onlineSetId: number): Promise<string>
  has(onlineSetId: number): boolean
  idOf(onlineSetId: number): string | null
  /** 缓存 id → 在线集合号；不是缓存 id 为 `null`。 */
  onlineIdOf(cacheId: string): number | null
  ids(): ReadonlySet<number>
  touch(onlineSetId: number): Promise<void>
  /** #87：此刻被钉住的集合（显式的与会话现读的）；预下载窗口的预算按它算（`prefetch.ts`）。 */
  pinnedIds(): ReadonlySet<number>
  pin(onlineSetId: number, reason: string): void
  /** 松开之后立刻按上限再淘汰一次。 */
  unpin(onlineSetId: number, reason: string): void
  readMeta(cacheId: string): Promise<StoredBeatmapSetMeta | undefined>
  readRaw(cacheId: string): Promise<StoredBeatmapSet | undefined>
  /** 画像要的难度字段：缓存里的 + 墓碑。 */
  profileMetas(): Promise<ProfileMeta[]>
  /** 淘汰到不超过 `limit`；返回被淘汰的在线集合号。 */
  evictTo(limit: number): Promise<number[]>
  /** 搬进谱面库，不重新下载。同一集合在途时返回同一次的结果。 */
  saveToLibrary(onlineSetId: number): Promise<SaveResult>
  /** 这一集正在搬（暂停菜单里点了保存，要等到结算）。 */
  saving(onlineSetId: number): boolean
  /** 清空缓存、LRU 与墓碑（设置里删全部谱面）；在途的写入落地时也不再留下。 */
  clear(): Promise<void>
  /** 只清墓碑（设置里删全部成绩）。 */
  clearTombstones(): Promise<void>
  subscribe(listener: () => void): () => void
}

const keyOf = (onlineSetId: number): string => String(onlineSetId)

async function clearKv<T>(store: KvStore<T>): Promise<void> {
  for (const key of await store.keys()) await store.del(key)
}

/** 画像要的那几个字段（`ProfileMeta`）。 */
function profileFieldsOf(meta: StoredBeatmapSetMeta): ProfileMeta['sets'] {
  return meta.sets.map((d) => ({ beatmapMd5: d.beatmapMd5, mode: d.mode, starRating: d.starRating, lengthMs: d.lengthMs, creator: d.creator, keyCount: d.keyCount, cs: d.cs }))
}

export function createRoamCache(deps: RoamCacheDeps): RoamCache {
  const { store, lru, tombstones } = deps
  const index = new Map<number, RoamCacheEntry>()
  const pins = new Map<number, Set<string>>()
  const saves = new Map<number, Promise<SaveResult>>()
  const listeners = new Set<() => void>()
  let loading: Promise<void> | null = null
  /** 每次 `clear` 加一：清空之前开始、之后才落地的写入据此作废。 */
  let generation = 0
  /** 索引与存储的改动串行执行（导入本身不在锁里：它要等游玩闸门）。 */
  let chain: Promise<unknown> = Promise.resolve()
  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn, fn)
    chain = run.catch(() => undefined)
    return run
  }
  const notify = (): void => {
    for (const l of [...listeners]) l()
  }

  function pinned(): Set<number> {
    const out = new Set<number>()
    for (const [id, reasons] of pins) if (reasons.size > 0) out.add(id)
    for (const id of deps.livePins?.() ?? []) out.add(id)
    return out
  }

  /** 删掉一条（字节、索引、LRU）；`tombstone` 时先把画像字段留成墓碑。 */
  async function remove(entry: RoamCacheEntry, tombstone: boolean): Promise<void> {
    const meta = await store.meta.get(entry.cacheId)
    if (tombstone && meta) await tombstones.set(keyOf(entry.onlineSetId), { onlineSetId: entry.onlineSetId, sets: profileFieldsOf(meta) })
    await store.raw.del(entry.cacheId)
    await store.meta.del(entry.cacheId)
    await lru.del(keyOf(entry.onlineSetId))
    if (index.get(entry.onlineSetId)?.cacheId === entry.cacheId) index.delete(entry.onlineSetId)
  }

  const cache: RoamCache = {
    load() {
      loading ??= exclusive(async () => {
        const metaIds = new Set(await store.meta.keys())
        const indexed = new Set<string>()
        for (const entry of await lru.values()) {
          if (!metaIds.has(entry.cacheId)) {
            await lru.del(keyOf(entry.onlineSetId))
            continue
          }
          index.set(entry.onlineSetId, entry)
          indexed.add(entry.cacheId)
        }
        // 写了字节、没来得及写索引（导入与索引是两个库，不可能原子）：没人认领的字节删掉，免得占着配额。
        for (const id of new Set([...metaIds, ...(await store.raw.keys())])) {
          if (indexed.has(id)) continue
          await store.raw.del(id)
          await store.meta.del(id)
        }
      })
      return loading
    },

    async ingest(file, onlineSetId) {
      const gen = generation
      await cache.load()
      await deps.whenIdle()
      const result = await importOszFiles(store, [{ filename: file.name, data: file.data }])
      const outcome = result.outcomes[0]
      if (outcome === undefined || outcome.kind === 'failed') throw outcome?.error ?? new Error('roam cache: the archive was not imported')
      const cacheId = outcome.kind === 'duplicate' ? outcome.existingId : outcome.id
      await exclusive(async () => {
        if (gen !== generation) {
          // 导入途中设置里清空了缓存：刚写进来的这份不留。
          await store.raw.del(cacheId)
          await store.meta.del(cacheId)
          throw new Error('roam cache: cleared while importing')
        }
        const entry: RoamCacheEntry = { onlineSetId, cacheId, lastUsedAt: deps.now() }
        await lru.set(keyOf(onlineSetId), entry)
        index.set(onlineSetId, entry)
        await tombstones.del(keyOf(onlineSetId))
      })
      notify()
      await cache.evictTo(deps.limit())
      return cacheId
    },

    has: (onlineSetId) => index.has(onlineSetId),
    idOf: (onlineSetId) => index.get(onlineSetId)?.cacheId ?? null,
    onlineIdOf(cacheId) {
      for (const entry of index.values()) if (entry.cacheId === cacheId) return entry.onlineSetId
      return null
    },
    ids: () => new Set(index.keys()),

    async touch(onlineSetId) {
      await cache.load()
      await exclusive(async () => {
        const entry = index.get(onlineSetId)
        if (entry === undefined) return
        const next = { ...entry, lastUsedAt: deps.now() }
        index.set(onlineSetId, next)
        await lru.set(keyOf(onlineSetId), next)
      })
    },

    pinnedIds: () => pinned(),

    pin(onlineSetId, reason) {
      const reasons = pins.get(onlineSetId) ?? new Set<string>()
      reasons.add(reason)
      pins.set(onlineSetId, reasons)
    },

    unpin(onlineSetId, reason) {
      const reasons = pins.get(onlineSetId)
      if (reasons === undefined || !reasons.delete(reason)) return
      if (reasons.size === 0) pins.delete(onlineSetId)
      void cache.evictTo(deps.limit()).catch((error: unknown) => console.error('[roam] evicting the roam cache failed', error))
    },

    async readMeta(cacheId) {
      await cache.load()
      return store.meta.get(cacheId)
    },
    async readRaw(cacheId) {
      await cache.load()
      return store.raw.get(cacheId)
    },

    async profileMetas() {
      await cache.load()
      const live = await store.meta.values()
      const dead = await tombstones.values()
      return [...live.map((m) => ({ id: m.id, sets: m.sets })), ...dead.map((t) => ({ sets: t.sets }))]
    },

    async evictTo(limit) {
      await cache.load()
      const evicted = await exclusive(async () => {
        const keep = pinned()
        const entries = [...index.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)
        let count = entries.length
        const out: number[] = []
        for (const entry of entries) {
          if (count <= limit) break
          if (keep.has(entry.onlineSetId)) continue
          await remove(entry, true)
          out.push(entry.onlineSetId)
          count -= 1
        }
        return out
      })
      if (evicted.length > 0) notify()
      return evicted
    },

    saveToLibrary(onlineSetId) {
      const running = saves.get(onlineSetId)
      if (running !== undefined) return running
      const run = (async (): Promise<SaveResult> => {
        await cache.load()
        const entry = index.get(onlineSetId)
        if (librarySetIdOf(await deps.libraryMetas(), onlineSetId) !== null) {
          if (entry !== undefined) await exclusive(() => remove(entry, false))
          return 'already'
        }
        if (entry === undefined) return 'missing'
        cache.pin(onlineSetId, 'save')
        try {
          const raw = await store.raw.get(entry.cacheId)
          const meta = await store.meta.get(entry.cacheId)
          if (raw === undefined || meta === undefined) return 'missing'
          await deps.importToLibrary({ name: raw.filename, data: raw.data })
          // 导入流程不回报结果：以库里有没有同一份内容为准（去重命中也算在库里）。
          const landed = (await deps.libraryMetas()).some((m) => m.contentHash === meta.contentHash)
          if (!landed) return 'failed'
          await exclusive(async () => {
            const current = index.get(onlineSetId)
            if (current?.cacheId === entry.cacheId) await remove(current, false)
          })
          return 'saved'
        } finally {
          // 松钉放在最后：上面的 remove 已经把条目删了，不会触发多余的淘汰。
          const reasons = pins.get(onlineSetId)
          reasons?.delete('save')
          if (reasons?.size === 0) pins.delete(onlineSetId)
        }
      })()
      saves.set(onlineSetId, run)
      void run.finally(() => {
        saves.delete(onlineSetId)
        notify()
      }).catch(() => {})
      notify()
      return run
    },

    saving: (onlineSetId) => saves.has(onlineSetId),

    async clear() {
      generation += 1
      await cache.load()
      await exclusive(async () => {
        await deleteAllBeatmapSets(store)
        await clearKv(lru)
        await clearKv(tombstones)
        index.clear()
      })
      notify()
    },

    async clearTombstones() {
      await clearKv(tombstones)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  return cache
}

/** 设置里删全部（`SettingsScreen.svelte` 的维护分区）连带清掉的漫游数据。删全部谱面：缓存（字节、索引、LRU）、墓碑、漫游历史与会话快照；
 *  删全部成绩：墓碑（画像只剩成绩没了的空壳）、漫游历史与会话快照。 */
export interface RoamDataStores {
  readonly history: KvStore<unknown>
  readonly snapshots: KvStore<unknown>
  readonly cache: Pick<RoamCache, 'clear' | 'clearTombstones'>
}

export async function clearRoamData(kind: 'beatmaps' | 'scores', stores: RoamDataStores): Promise<void> {
  if (kind === 'beatmaps') await stores.cache.clear()
  else await stores.cache.clearTombstones()
  await clearKv(stores.history)
  await clearKv(stores.snapshots)
}
