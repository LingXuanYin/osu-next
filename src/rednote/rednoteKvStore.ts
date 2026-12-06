// 小红书小工具版的 `KvStore`：容器不允许 IndexedDB，平台给的持久化是 `xhs.miniTool.setStorage`（单个 key ≤ 1 MB、合计 ≤ 10 MB，只收字符串）。
//
// 做法：每个库在内存里是一张 Map；名单里的小库（设置、成绩记录、收藏、Mod 预设等）整张 Map 序列化成一个 JSON 串，
// 防抖后写进 `setStorage`（key 为 `kv:<db>/<store>`），启动时第一次访问再读回来。
// 名单外的库（谱面库、回放、皮肤、漫游与在线缓存）只在内存里：谱面库每次启动从内置谱面重新导入（见 bundledBeatmap.ts），
// 回放体积大、这一版不保存。容器方法缺失或调用失败时照常在内存里工作，不退回任何浏览器存储（平台规范禁止）。
import type { KvStore } from '../storage/kvStore.ts'
import { xhsMiniTool } from './platform.ts'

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

/** setStorage 单个 key 的上限是 1 MB；留余量，超了就不写（只保留内存里的），免得整次写失败。 */
const MAX_SERIALIZED_BYTES = 900 * 1024
const FLUSH_DELAY_MS = 500

export function createRednoteStore<T>(dbName: string, storeName: string): KvStore<T> {
  const name = `${dbName}/${storeName}`
  const persisted = PERSISTED.has(name)
  const storageKey = `kv:${name}`
  const map = new Map<string, T>()
  let loaded: Promise<void> | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  function load(): Promise<void> {
    if (loaded) return loaded
    loaded = (async () => {
      const miniTool = xhsMiniTool()
      if (!persisted || !miniTool?.getStorage) return
      try {
        const { data } = await miniTool.getStorage({ key: storageKey })
        if (!data) return
        const entries = JSON.parse(data) as [string, T][]
        // 先读回的值不覆盖启动期间已经写进内存的新值。
        for (const [k, v] of entries) if (!map.has(k)) map.set(k, v)
      } catch (err) {
        console.warn(`[rednote] getStorage(${storageKey}) failed; this session keeps it in memory only:`, err)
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
    const miniTool = xhsMiniTool()
    if (!miniTool?.setStorage) return
    const data = JSON.stringify([...map.entries()])
    if (data.length > MAX_SERIALIZED_BYTES) {
      console.warn(`[rednote] ${storageKey} is ${data.length} bytes, over the per-key budget; not persisted`)
      return
    }
    try {
      await miniTool.setStorage({ key: storageKey, data })
    } catch (err) {
      console.warn(`[rednote] setStorage(${storageKey}) failed:`, err)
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
