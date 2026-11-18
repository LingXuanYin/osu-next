// Argon 图集烘焙的 worker 入口（19f-b）。主线程侧见 `argonAtlasBake.ts`；`typeof Worker === 'undefined'` 的环境（Node 单测）
// 完全不会加载这个文件。写法照 `src/difficulty/worker.ts`：不引入 `webworker` lib，`self` 按 `any` 处理，只在这一小段边界代码里放宽类型。
//
// 203：先读这台浏览器 IndexedDB 里的落盘缓存（`argonAtlasCache.ts`），命中就不烘；没命中烘完先把数据转移回去，再在 worker 里落盘。
// 缓存的读、展开、写都在 worker 里，不占主线程。

import type { ArgonAtlasWorkerRequest, ArgonAtlasWorkerResponse } from './argonAtlasBake.ts'
import { loadOrBakeArgonAtlas, workerFingerprint, type AtlasCacheRecord, type AtlasCacheStore } from './argonAtlasCache.ts'

// 照 `difficulty/worker.ts` 的做法：用 `globalThis` + 显式形状，不用 `self` 标识符（避免与 DOM lib 里已声明的 `self` 类型冲突）。
const scope = globalThis as unknown as {
  postMessage: (message: ArgonAtlasWorkerResponse, transfer?: ArrayBuffer[]) => void
  onmessage: ((event: { data: ArgonAtlasWorkerRequest }) => void) | null
  close: () => void
}

const DB_NAME = 'ow-argon-atlas'
const STORE_NAME = 'atlas'
const KEY = 'current'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('indexedDB request failed'))
  })
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE_NAME)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error ?? new Error('indexedDB open failed'))
    open.onblocked = () => reject(new Error('indexedDB open blocked'))
  })
}

const idbStore: AtlasCacheStore = {
  async read(): Promise<AtlasCacheRecord | null> {
    const db = await openDb()
    try {
      const record = (await request(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(KEY))) as AtlasCacheRecord | undefined
      return record ?? null
    } finally {
      db.close()
    }
  },
  async write(record: AtlasCacheRecord): Promise<void> {
    const db = await openDb()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).put(record, KEY)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('indexedDB write failed'))
        tx.onabort = () => reject(tx.error ?? new Error('indexedDB write aborted'))
      })
    } finally {
      db.close()
    }
  },
}

scope.onmessage = async (event: { data: ArgonAtlasWorkerRequest }): Promise<void> => {
  try {
    const { tileScale } = event.data
    // 只有生产尺寸（tileScale 1）进缓存：`tileScale < 1` 只给单测，不该占掉真图集的那一条。
    const fingerprint = tileScale === 1 && typeof indexedDB !== 'undefined' ? workerFingerprint(import.meta.url) : null
    const out = await loadOrBakeArgonAtlas({ store: idbStore, fingerprint, tileScale })
    // 转移（不是拷贝）：`buffer` 恰好是整张图集（独占一块 ArrayBuffer）。
    scope.postMessage({ ok: true, buffer: out.buffer, cache: out.cache }, [out.buffer])
    await out.persist()
    // 主线程在 'miss' 时不 terminate（见 `argonAtlasBake.ts`），落盘完自己收摊；'hit' / 'off' 由主线程 terminate，这里 close 也无妨。
    scope.close()
  } catch (err) {
    scope.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
