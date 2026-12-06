// 通用 IndexedDB 键值存储封装：idb-keyval 的薄包装 + 本地主键生成器。
//
// 10 号票范围边界：本文件只提供"一个键值 store 长什么样"的最小抽象（`KvStore<T>`）与它的生产实现
// （`createIdbStore`），不定义任何具体业务 store 的字段 schema——本票只用它搭谱面库（见 library.ts）。
// 其余 store（成绩/回放/皮肤/设置/收藏……）由各自的票据在这个抽象之上添加，不在这里预先发明。
//
// `KvStore<T>` 存在的另一个理由：idb-keyval 的 `get`/`set`/... 直接接一个包着真实 `IDBObjectStore`
// 事务回调的 `UseStore`，天生绑死浏览器的 IndexedDB——Node 的 `node --test` 环境没有这个全局。把
// "一个键值 store 需要哪几个方法"抽成一个纯接口，生产代码注入 `createIdbStore` 的实现，测试注入一个
// 内存 Map 实现（各测试文件自己搭一个极小的假实现，跟仓库里 AudioClock.test.mts 的 FakeAudioContext
// 是同一个约定），两边互不依赖对方能不能跑。

import { get, set, del, keys, values, createStore } from 'idb-keyval'
import type { UseStore } from 'idb-keyval'
import { CHANNEL_CAPS } from '../channel/platform.ts'
import { createHostStore, isHostPersisted } from '../channel/hostKvStore.ts'
import {
  StorageOpenError,
  classifyStorageError,
  isReportedStorageError,
  reportStorageFailure,
} from './storageFailure.ts'

export interface KvStore<T> {
  get(key: string): Promise<T | undefined>
  set(key: string, value: T): Promise<void>
  del(key: string): Promise<void>
  keys(): Promise<string[]>
  values(): Promise<T[]>
}

/** 生产实现：真正落 IndexedDB。`dbName`/`storeName` 与 idb-keyval 的 `createStore` 语义一致——
 *  不同 `dbName` 是完全独立的 IndexedDB 数据库，跨库写入因此不可能原子（CLAUDE.md 记录的既有事实，
 *  library.ts 的 `reconcileLibrary` 就是应对它的自愈机制）。 */
export function createIdbStore<T>(dbName: string, storeName: string): KvStore<T> {
  // 渠道构建（见 channel/hostKvStore.ts）：没有 IndexedDB 时全部换成内存 + 宿主存储；有宿主存储的渠道，名单里的小库也存宿主
  // （Devvit 的 IndexedDB 跟着应用版本的 webview 域走，更新后就没了；小库存 Redis 才能留下来）。
  if (!CHANNEL_CAPS.indexedDb || (CHANNEL_CAPS.hostStorage !== null && isHostPersisted(dbName, storeName))) {
    return createHostStore<T>(dbName, storeName)
  }
  return wrapKvOps<T>(markOpenPhase(createStore(dbName, storeName)), `${dbName}/${storeName}`)
}

/**
 * 打开阶段透传（10b 裁定 2）。idb-keyval 的 `createStore` 是惰性打开的（`node_modules/idb-keyval/dist/index.js`
 * :9-27）：`indexedDB.open` 在第一次调用 UseStore 时才执行（:14；`getDB()` 在 :26 的 UseStore 里同步调用），
 * `db.transaction` 在 `.then` 里执行（:26）。这两步都发生在回调 `callback` 进去之前。这里记下回调有没有进去：
 * 没进去就失败的（包括同步抛错），包成 `StorageOpenError`；进去之后的失败原样透传，由边界按名字分类。
 * 不改 `createStore` 与事务本身，只看回调进没进去。
 */
export function markOpenPhase(useStore: UseStore): UseStore {
  return <T>(txMode: IDBTransactionMode, callback: (store: IDBObjectStore) => T | PromiseLike<T>): Promise<T> => {
    let entered = false
    let pending: Promise<T>
    try {
      pending = useStore(txMode, (store) => {
        entered = true
        return callback(store)
      })
    } catch (err) {
      throw entered ? err : new StorageOpenError(err)
    }
    return pending.catch((err: unknown) => {
      throw entered ? err : new StorageOpenError(err)
    })
  }
}

/**
 * 边界（10b 裁定 1）：五个操作包成 async，失败时分类、上报，再把原始错误原样抛出去——调用方 catch 到的东西
 * 与改前一样。`useStore` 通常是 `markOpenPhase(createStore(...))`；`where` 是 `dbName/storeName`，上报时拼上操作名。
 * 单独导出，让 node 测试用假的 UseStore 直接测这层（生产实现见 createIdbStore）。
 */
export function wrapKvOps<T>(useStore: UseStore, where: string): KvStore<T> {
  return {
    get: async (key) => guarded(`${where}.get`, () => get<T>(key, useStore)),
    set: async (key, value) => guarded(`${where}.set`, () => set(key, value, useStore)),
    del: async (key) => guarded(`${where}.del`, () => del(key, useStore)),
    keys: async () => guarded(`${where}.keys`, () => keys(useStore) as Promise<string[]>),
    values: async () => guarded(`${where}.values`, () => values(useStore) as Promise<T[]>),
  }
}

/** 一次操作的失败处理：分类、上报，再把原始错误原样抛出去。`indexedDB` 缺失没有单独的预检：idb-keyval 在打开阶段
 *  同步抛错，markOpenPhase 把它包成 StorageOpenError，这里归成不可用，只上报这一次。
 *  上报时 `raw`（原样抛出的那个对象）经 reportStorageFailure 登记为「已上报」（storageFailure.ts 的 reportedErrors，
 *  WeakSet，只记对象）；`ignoreReportedStorageFailure` 靠这份登记认出它。 */
async function guarded<R>(where: string, op: () => Promise<R>): Promise<R> {
  try {
    return await op()
  } catch (err) {
    const raw = err instanceof StorageOpenError ? err.cause : err
    reportStorageFailure(classifyStorageError(err), where, raw)
    throw raw
  }
}

/**
 * 「发出去不等」的调用接存储失败用（10b 修复轮 2d 裁定 2）：`attemptAutoplay().catch(ignoreReportedStorageFailure)`。
 * 分类器已经上报过的原始错误（`guarded` 抛出的那个对象）静默返回——卡片已经在屏幕上了，再抛就是未处理的拒绝（pageerror）；
 * 其余一律原样 `throw`，不把非存储的错误吞掉。不改存储的契约：读写照样抛，由调用方决定接不接。
 */
export function ignoreReportedStorageFailure(err: unknown): void {
  if (isReportedStorageError(err)) return
  throw err
}

/**
 * 本地主键生成器。`crypto.randomUUID()` 只在安全上下文（HTTPS 或 localhost）里存在，纯 HTTP 的局域网
 * 验收路径（`http://192.168.x.x:port`）上是 `undefined`；`crypto.getRandomValues()` 没有这个限制，
 * 所以在那条路径上手搓一个 v4 UUID。这些 ID 永不离开本机，只需要本机唯一，不需要密码学不可预测。
 */
export function generateId(): string {
  if (typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID()
    } catch {
      // 部分浏览器暴露了这个函数、但在非安全上下文调用仍然抛错——退到下面的手搓路径。
    }
  }
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant 10xx
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
