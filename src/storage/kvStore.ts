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
  const store: UseStore = createStore(dbName, storeName)
  return {
    get: (key) => get<T>(key, store),
    set: (key, value) => set(key, value, store),
    del: (key) => del(key, store),
    keys: () => keys(store) as Promise<string[]>,
    values: () => values(store) as Promise<T[]>,
  }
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
