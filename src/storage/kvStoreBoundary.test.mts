/**
 * 边界单测（10b 裁定 1–2，票面第 2 条）：kvStore.ts 的 `wrapKvOps`（假的 UseStore）、`markOpenPhase`
 * 与 `createIdbStore`（真的 idb-keyval 6.3.0，底下换成假的 `indexedDB` 全局）。
 *
 * 期望值全部手写。失败断言用 `===` 证明抛出的是原始对象（不是包装后的）；上报用一个记录式的出口核对类别与位置。
 */
import { test, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createStore, promisifyRequest } from 'idb-keyval'
import type { UseStore } from 'idb-keyval'
import { createIdbStore, markOpenPhase, wrapKvOps } from './kvStore.ts'
import { isStorageFailure, setStorageFailureSink } from './storageFailure.ts'
import type { StorageFailureCategory } from './storageFailure.ts'

const WHERE = 'test-db/test-store'

// ---------------------------------------------------------------------------------------------
// 假的 IDB 请求与事务：idb-keyval 的 promisifyRequest 在同步段里挂好 onsuccess/onerror（事务是
// oncomplete/onabort），这里延后一拍触发，与真实浏览器一样是异步的。
// ---------------------------------------------------------------------------------------------

interface FakeRequest {
  result: unknown
  error: unknown
  onsuccess: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
  oncomplete: (() => void) | null
}

function fakeRequest(result: unknown, error: unknown): FakeRequest {
  const req: FakeRequest = { result, error: null, onsuccess: null, onerror: null, onabort: null, oncomplete: null }
  setTimeout(() => {
    if (error !== undefined) {
      req.error = error
      req.onerror?.()
    } else {
      req.onsuccess?.()
    }
  }, 0)
  return req
}

interface StoreFaults {
  /** get 请求失败（回调已进去）。 */
  getError?: unknown
  /** put/delete 的事务失败（回调已进去，请求异步失败）。 */
  writeError?: unknown
  /** put 同步抛出（回调已进去，同步段里失败）。 */
  writeThrow?: unknown
}

/** 假的 IDBObjectStore：只实现 idb-keyval 用到的 get/put/delete/getAll/getAllKeys 与 transaction。 */
function makeStore(data: Map<string, unknown>, faults: StoreFaults) {
  const store: {
    transaction?: FakeRequest
    get: (key: string) => FakeRequest
    put: (value: unknown, key: string) => void
    delete: (key: string) => void
    getAll: () => FakeRequest
    getAllKeys: () => FakeRequest
  } = {
    get: (key) => fakeRequest(data.get(key), faults.getError),
    put: (value, key) => {
      if (faults.writeThrow !== undefined) throw faults.writeThrow
      store.transaction = writeTransaction(faults.writeError, () => data.set(key, value))
    },
    delete: (key) => {
      store.transaction = writeTransaction(faults.writeError, () => data.delete(key))
    },
    getAll: () => fakeRequest([...data.values()], undefined),
    getAllKeys: () => fakeRequest([...data.keys()], undefined),
  }
  return store
}

/** 写事务：成功时才真的落数据；失败时以 abort 告终，`error` 就是注入的那个对象。 */
function writeTransaction(error: unknown, apply: () => void): FakeRequest {
  const tx: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null, onabort: null, oncomplete: null }
  setTimeout(() => {
    if (error !== undefined) {
      tx.error = error
      tx.onabort?.()
    } else {
      apply()
      tx.oncomplete?.()
    }
  }, 0)
  return tx
}

// ---------------------------------------------------------------------------------------------
// 假的 UseStore：用于 wrapKvOps 的纯函数测试（不经过 idb-keyval 的 createStore）。
// ---------------------------------------------------------------------------------------------

function fakeUseStore(data: Map<string, unknown>, faults: StoreFaults & { syncThrow?: unknown }): UseStore {
  const store = makeStore(data, faults)
  return <T,>(_txMode: IDBTransactionMode, callback: (s: IDBObjectStore) => T | PromiseLike<T>): Promise<T> => {
    if (faults.syncThrow !== undefined) throw faults.syncThrow
    return Promise.resolve().then(() => callback(store as unknown as IDBObjectStore))
  }
}

// ---------------------------------------------------------------------------------------------
// 假的 indexedDB 全局：真的 idb-keyval（createStore 惰性打开，见 node_modules/idb-keyval/dist/index.js:9-27）
// 跑在它上面。OpenPlan 控制打开阶段的三种失败。
// ---------------------------------------------------------------------------------------------

interface OpenPlan extends StoreFaults {
  /** `indexedDB.open` 同步抛出（idb-keyval :14）。 */
  openSync?: unknown
  /** open 请求异步失败（dbp 拒绝，回调没进去）。 */
  openAsync?: unknown
  /** `db.transaction` 同步抛出（idb-keyval :26，回调没进去）。 */
  txThrow?: unknown
}

function installFakeIndexedDB(plan: OpenPlan, data: Map<string, unknown>): void {
  const store = makeStore(data, plan)
  const db = {
    onclose: null as (() => void) | null,
    transaction: () => {
      if (plan.txThrow !== undefined) throw plan.txThrow
      return { objectStore: () => store }
    },
  }
  const factory = {
    open: () => {
      if (plan.openSync !== undefined) throw plan.openSync
      return fakeRequest(db, plan.openAsync)
    },
  }
  Object.defineProperty(globalThis, 'indexedDB', { value: factory, configurable: true, writable: true })
}

function uninstallFakeIndexedDB(): void {
  delete (globalThis as { indexedDB?: unknown }).indexedDB
}

// ---------------------------------------------------------------------------------------------
// 记录式出口
// ---------------------------------------------------------------------------------------------

let reports: Array<[StorageFailureCategory, string]> = []

function recordReports(): void {
  reports = []
  setStorageFailureSink((category, where) => {
    reports.push([category, where])
  })
}

afterEach(() => {
  setStorageFailureSink(undefined)
  uninstallFakeIndexedDB()
  mock.restoreAll()
})

// ---------------------------------------------------------------------------------------------
// wrapKvOps：假的 UseStore，不经过 idb-keyval，也不碰 `indexedDB` 全局（边界已经没有预检，见 kvStore.ts）。
// ---------------------------------------------------------------------------------------------

test('wrapKvOps：成功路径的返回值原样（get/set/keys/values/del），不上报', async () => {
  recordReports()
  const kv = wrapKvOps<string>(fakeUseStore(new Map(), {}), WHERE)
  await kv.set('a', 'alpha')
  assert.equal(await kv.get('a'), 'alpha')
  assert.deepEqual(await kv.keys(), ['a'])
  assert.deepEqual(await kv.values(), ['alpha'])
  await kv.del('a')
  assert.equal(await kv.get('a'), undefined)
  assert.deepEqual(reports, [])
})

test('wrapKvOps：回调里的写请求失败按名字分类（QuotaExceededError -> quota），抛出的是原始对象', async () => {
  recordReports()
  const err = new DOMException('quota', 'QuotaExceededError')
  const kv = wrapKvOps<string>(fakeUseStore(new Map(), { writeError: err }), WHERE)
  await assert.rejects(kv.set('a', 'v'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['quota', `${WHERE}.set`]])
})

test('wrapKvOps：回调里的读请求失败按名字分类（AbortError -> readwrite）', async () => {
  recordReports()
  const err = new DOMException('aborted', 'AbortError')
  const kv = wrapKvOps<string>(fakeUseStore(new Map([['a', 'v']]), { getError: err }), WHERE)
  await assert.rejects(kv.get('a'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['readwrite', `${WHERE}.get`]])
})

test('wrapKvOps：UseStore 同步抛错也变成拒绝（不再同步抛出），原始对象原样抛出', async () => {
  recordReports()
  const error = mock.method(console, 'error', () => {})
  const boom = new TypeError('boom')
  const kv = wrapKvOps<string>(fakeUseStore(new Map(), { syncThrow: boom }), WHERE)
  let pending: Promise<unknown> | undefined
  assert.doesNotThrow(() => {
    pending = kv.get('a')
  })
  await assert.rejects(pending!, (e: unknown) => e === boom)
  // 未经 markOpenPhase 的同步抛错，只能按名字分类：TypeError 不在判定表里 -> unknown
  assert.deepEqual(reports, [['unknown', `${WHERE}.get`]])
  assert.equal(error.mock.callCount(), 1)
})

test('wrapKvOps：每次失败上报一次（两次失败 = 两条上报）', async () => {
  recordReports()
  const kv = wrapKvOps<string>(fakeUseStore(new Map(), { writeError: new DOMException('x', 'QuotaExceededError') }), WHERE)
  await assert.rejects(kv.set('a', 'v'))
  await assert.rejects(kv.set('b', 'v'))
  assert.deepEqual(reports, [
    ['quota', `${WHERE}.set`],
    ['quota', `${WHERE}.set`],
  ])
})

// ---------------------------------------------------------------------------------------------
// markOpenPhase + createIdbStore：真的 idb-keyval，假的 indexedDB 全局
// ---------------------------------------------------------------------------------------------

test('createIdbStore：成功路径的返回值与改前一致（set/get/keys/values/del），不上报', async () => {
  recordReports()
  installFakeIndexedDB({}, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  await kv.set('a', 'alpha')
  assert.equal(await kv.get('a'), 'alpha')
  assert.deepEqual(await kv.keys(), ['a'])
  assert.deepEqual(await kv.values(), ['alpha'])
  await kv.del('a')
  assert.equal(await kv.get('a'), undefined)
  assert.deepEqual(reports, [])
})

test('createIdbStore：回调进去之后的写失败（配额）按名字分类 -> quota，抛出原始对象', async () => {
  recordReports()
  const err = new DOMException('quota', 'QuotaExceededError')
  installFakeIndexedDB({ writeError: err }, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  await assert.rejects(kv.set('a', 'v'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['quota', `${WHERE}.set`]])
})

test('createIdbStore：回调进去之后的读失败（AbortError）-> readwrite，不算打开阶段', async () => {
  recordReports()
  const err = new DOMException('aborted', 'AbortError')
  installFakeIndexedDB({ getError: err }, new Map([['a', 'v']]))
  const kv = createIdbStore<string>('test-db', 'test-store')
  await assert.rejects(kv.get('a'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['readwrite', `${WHERE}.get`]])
})

test('createIdbStore：回调进去之后的读失败（NotReadableError）-> readwrite，边界报过，导入分流认得出', async () => {
  recordReports()
  const err = new DOMException('unreadable', 'NotReadableError')
  installFakeIndexedDB({ getError: err }, new Map([['a', 'v']]))
  const kv = createIdbStore<string>('test-db', 'test-store')
  const e = await kv.get('a').then(
    () => assert.fail('应该拒绝'),
    (reason: unknown) => reason,
  )
  assert.ok(e === err, '拒绝的是原始对象')
  assert.deepEqual(reports, [['readwrite', `${WHERE}.get`]])
  assert.equal(isStorageFailure(e), true, '边界报过的同名错误，导入分流要认得出')
})

test('createIdbStore：打开请求异步失败（UnknownError）-> unavailable，不按名字判（裁定 2）', async () => {
  recordReports()
  const err = new DOMException('unknown', 'UnknownError')
  installFakeIndexedDB({ openAsync: err }, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  await assert.rejects(kv.get('a'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['unavailable', `${WHERE}.get`]])
})

test('createIdbStore：indexedDB.open 同步抛 SecurityError -> 拒绝（不是同步抛出）、unavailable', async () => {
  recordReports()
  const err = new DOMException('denied', 'SecurityError')
  installFakeIndexedDB({ openSync: err }, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  let pending: Promise<unknown> | undefined
  assert.doesNotThrow(() => {
    pending = kv.get('a')
  })
  await assert.rejects(pending!, (e: unknown) => e === err)
  assert.deepEqual(reports, [['unavailable', `${WHERE}.get`]])
})

test('createIdbStore：db.transaction 抛 NotFoundError（回调没进去）-> unavailable，按打开阶段处理', async () => {
  recordReports()
  const err = new DOMException('missing', 'NotFoundError')
  installFakeIndexedDB({ txThrow: err }, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  await assert.rejects(kv.get('a'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['unavailable', `${WHERE}.get`]])
})

test('createIdbStore：打开阶段的配额（open 请求失败为 QuotaExceededError）仍归 quota', async () => {
  recordReports()
  const err = new DOMException('quota', 'QuotaExceededError')
  installFakeIndexedDB({ openAsync: err }, new Map())
  const kv = createIdbStore<string>('test-db', 'test-store')
  await assert.rejects(kv.get('a'), (e: unknown) => e === err)
  assert.deepEqual(reports, [['quota', `${WHERE}.get`]])
})

test('createIdbStore：indexedDB 为 undefined（没有预检）-> 走打开阶段：上报一次 unavailable，拒绝的是原来的 TypeError', async () => {
  recordReports()
  Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true, writable: true })
  const kv = createIdbStore<string>('test-db', 'test-store')
  const e = await kv.get('a').then(
    () => assert.fail('应该拒绝'),
    (reason: unknown) => reason,
  )
  assert.ok(e instanceof TypeError, `应为 TypeError，实际 ${String(e)}`)
  assert.deepEqual(reports, [['unavailable', `${WHERE}.get`]])
  assert.equal(isStorageFailure(e), true, '边界已上报的原始错误，导入分流要认得出')
})

test('createIdbStore：indexedDB 全局根本不存在（没有预检）-> 走打开阶段：上报一次 unavailable，拒绝的是 ReferenceError', async () => {
  recordReports()
  uninstallFakeIndexedDB()
  const kv = createIdbStore<string>('test-db', 'test-store')
  const e = await kv.get('a').then(
    () => assert.fail('应该拒绝'),
    (reason: unknown) => reason,
  )
  assert.ok(e instanceof ReferenceError, `应为 ReferenceError，实际 ${String(e)}`)
  assert.deepEqual(reports, [['unavailable', `${WHERE}.get`]])
})

test('createIdbStore：回调里同步抛 DataCloneError（我们自己的代码写错）-> unknown，并 console.error 一次', async () => {
  recordReports()
  const error = mock.method(console, 'error', () => {})
  const err = new DOMException('clone', 'DataCloneError')
  installFakeIndexedDB({ writeThrow: err }, new Map())
  const kv = createIdbStore<unknown>('test-db', 'test-store')
  await assert.rejects(kv.set('a', () => 1), (e: unknown) => e === err)
  assert.deepEqual(reports, [['unknown', `${WHERE}.set`]])
  assert.equal(error.mock.callCount(), 1)
})

test('markOpenPhase：回调进去之后的失败不包成 StorageOpenError，原始对象透传', async () => {
  const err = new DOMException('aborted', 'AbortError')
  installFakeIndexedDB({ getError: err }, new Map([['a', 'v']]))
  const useStore = markOpenPhase(createStore('test-db', 'test-store'))
  await assert.rejects(
    useStore('readonly', (store) => promisifyRequest(store.get('a'))),
    (e: unknown) => e === err,
  )
})
