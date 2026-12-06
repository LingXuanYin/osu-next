// 离线渠道（小红书小工具、Reddit Devvit）的 `KvStore`：容器里没有 / 不该用 IndexedDB，持久化走宿主给的字符串存储
// （`platform.ts` 的 `hostStorage()`：小红书是 `xhs.miniTool.setStorage`，单个 key ≤ 1 MB；Devvit 是服务端 Redis）。
//
// 做法：每个库在内存里是一张 Map；名单里的小库（设置、成绩记录、收藏、Mod 预设等）整张 Map 序列化成一个 JSON 串，
// 防抖后写进宿主存储（key 为 `kv:<db>/<store>`），启动时第一次访问再读回来。
// 名单外的库（谱面库、回放、皮肤、漫游与在线缓存）只在内存里：谱面库每次启动从内置谱面重新导入（见 bundledBeatmap.ts），
// 回放体积大、这一版不保存。宿主存储缺失或调用失败时照常在内存里工作，不退回 IndexedDB。
import type { KvStore } from '../storage/kvStore.ts'
import { hostStorage } from './platform.ts'

/** 要持久化的库（`<db>/<store>`）。 */
const PERSISTED = new Set([
  'settings/kv',
  'boot/kv',
  'osu-web-scores/records',
  'osu-web-mod-presets/presets',
  'osu-web-favorites/favorites',
  'osu-web-library-hidden/hidden',
  'osu-web-library-lastplayed/lastplayed',
])

/** 小红书 setStorage 单个 key 的上限是 1 MB；留余量，超了就不写（只保留内存里的），免得整次写失败。 */
const MAX_SERIALIZED_BYTES = 900 * 1024
const FLUSH_DELAY_MS = 500

/** 这个库是否在宿主存储的名单里（`kvStore.ts` 用来决定有 IndexedDB 的渠道哪些库改存宿主）。 */
export function isHostPersisted(dbName: string, storeName: string): boolean {
  return PERSISTED.has(`${dbName}/${storeName}`)
}

export function createHostStore<T>(dbName: string, storeName: string): KvStore<T> {
  const name = `${dbName}/${storeName}`
  const persisted = PERSISTED.has(name)
  const storageKey = `kv:${name}`
  const map = new Map<string, T>()
  let loaded: Promise<void> | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  function load(): Promise<void> {
    if (loaded) return loaded
    loaded = (async () => {
      const host = hostStorage()
      if (!persisted || !host) return
      try {
        const data = await host.get(storageKey)
        if (!data) return
        const entries = JSON.parse(data) as [string, T][]
        // 先读回的值不覆盖启动期间已经写进内存的新值。
        for (const [k, v] of entries) if (!map.has(k)) map.set(k, v)
      } catch (err) {
        console.warn(`[channel] host storage get(${storageKey}) failed; this session keeps it in memory only:`, err)
      }
    })()
    return loaded
  }

  function scheduleFlush(): void {
    if (!persisted || flushTimer !== null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      void flush()
    }, FLUSH_DELAY_MS)
  }

  async function flush(): Promise<void> {
    const host = hostStorage()
    if (!host) return
    const data = JSON.stringify([...map.entries()])
    if (data.length > MAX_SERIALIZED_BYTES) {
      console.warn(`[channel] ${storageKey} is ${data.length} bytes, over the per-key budget; not persisted`)
      return
    }
    try {
      await host.set(storageKey, data)
    } catch (err) {
      console.warn(`[channel] host storage set(${storageKey}) failed:`, err)
    }
  }

  return {
    async get(key) {
      await load()
      return map.get(key)
    },
    async set(key, value) {
      await load()
      map.set(key, value)
      scheduleFlush()
    },
    async del(key) {
      await load()
      if (map.delete(key)) scheduleFlush()
    },
    async keys() {
      await load()
      return [...map.keys()]
    },
    async values() {
      await load()
      return [...map.values()]
    },
  }
}
