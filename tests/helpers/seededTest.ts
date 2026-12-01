// 44：存量 spec 共用的 `test`——比 `@playwright/test` 的多一道「种子读得到」的闸。
//
// 背景：配置里的 `use.storageState` 把 `showFirstRunSetup = false` 之类的设置预置进 IndexedDB（机制见 `firstRunStorage41.ts` 头注释）。
// Playwright 1.61 恢复 IndexedDB 时（`playwright-core/lib/coreBundle.js` 的 `StorageScript._restoreDB`，即 `setStorageState` 里
// `script.restore(...)` 注入页内的那段）在每条 `objectStore.add` 的 success 事件上就 resolve，不等事务 `complete`，也不关连接；
// 随后 `setStorageState` 的 `finally` 立刻 `page.close()`。所以「恢复已结束」不等于「记录已落盘」；万一那笔事务随恢复页被收掉，
// 库建出来了（upgradeneeded 里建了 store）、记录却是空的，应用开机读到缺省值，首次运行向导就会压在用例的点击上（issue #44）。
// 产品这一侧没有对应的缺口：`main.ts` 等设置全部读完才挂载应用（`bindPersistence`），向导在挂载之后才判断。
//
// 做法：覆盖 `page` 夹具，在用例拿到页面之前，用同一个上下文里的一页空白页（拦截请求，不起应用）读出种子里每一条设置记录。
// 等一小段仍读不到，就当作恢复那笔事务被收掉了：在探针页里把整份种子补写一遍（等事务 `complete` 才算写完），
// 用 `console.warn` 记下哪一条丢了，再读一遍核对。补写后仍读不到才抛错。
// 为什么补写而不只是报错：丢种子的原因在 Playwright 的恢复实现里（见上），本仓改不了；2026-12-02 Colab T4 的 @gpu 门禁
// 就在 `205-accuracy-ring-repaint` 上读到种子为空。只报错的话，这类与被测功能无关的红会一直随机出现。
// `FIRST_VISIT_STORAGE` 等没有设置记录的 storageState 不做任何检查（照新访客入口走）。
//
// 用法：spec 里 `import { test } from './helpers/seededTest'`，`expect` 等照旧从 `@playwright/test` 取。
// 这道闸只管 `page` 夹具建出来的页面：spec 自己 `browser.newContext(...)` 建的上下文不经过它。

import { test as base, type BrowserContext, type Page } from '@playwright/test'
import { SETTINGS_DB_NAME, SETTINGS_STORE_NAME, readStoredSetting } from './firstRunStorage41'

export interface ExpectedSeed {
  origin: string
  key: string
  value: unknown
}

/** storageState（对象形态）里预置在设置库里的每一条记录；字符串路径或没有设置库的状态返回空。 */
export function expectedSettingSeeds(state: unknown): ExpectedSeed[] {
  if (typeof state !== 'object' || state === null) return []
  const origins = (state as { origins?: Array<{ origin: string; indexedDB?: Array<{ name: string; stores: Array<{ name: string; records: Array<{ key: unknown; value: unknown }> }> }> }> }).origins ?? []
  const seeds: ExpectedSeed[] = []
  for (const o of origins) {
    for (const db of o.indexedDB ?? []) {
      if (db.name !== SETTINGS_DB_NAME) continue
      for (const store of db.stores) {
        if (store.name !== SETTINGS_STORE_NAME) continue
        for (const r of store.records) if (typeof r.key === 'string') seeds.push({ origin: o.origin, key: r.key, value: r.value })
      }
    }
  }
  return seeds
}

/** 读回一条种子，直到与期望相同或到期；返回最后读到的值和是否相同。 */
async function waitSeed(probe: Page, seed: ExpectedSeed, timeoutMs: number): Promise<{ ok: boolean; got: unknown }> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const got = await readStoredSetting(probe, seed.key)
    if (JSON.stringify(got) === JSON.stringify(seed.value)) return { ok: true, got }
    if (Date.now() >= deadline) return { ok: false, got }
    await probe.waitForTimeout(50)
  }
}

/** 在探针页里把这个 origin 的种子写进设置库：库或 store 不在就升版本建出来；等事务 complete 才返回。 */
async function writeSeeds(probe: Page, seeds: ExpectedSeed[]): Promise<void> {
  await probe.evaluate(
    ({ dbName, storeName, records }) =>
      new Promise<void>((resolve, reject) => {
        const put = (db: IDBDatabase): void => {
          const tx = db.transaction(storeName, 'readwrite')
          for (const r of records) tx.objectStore(storeName).put(r.value, r.key)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
          tx.onabort = () => reject(tx.error)
        }
        const first = indexedDB.open(dbName)
        first.onerror = () => reject(first.error)
        first.onupgradeneeded = () => first.result.createObjectStore(storeName)
        first.onsuccess = () => {
          const db = first.result
          if (db.objectStoreNames.contains(storeName)) return put(db)
          const version = db.version + 1
          db.close()
          const again = indexedDB.open(dbName, version)
          again.onerror = () => reject(again.error)
          again.onupgradeneeded = () => again.result.createObjectStore(storeName)
          again.onsuccess = () => put(again.result)
        }
      }),
    { dbName: SETTINGS_DB_NAME, storeName: SETTINGS_STORE_NAME, records: seeds.map((s) => ({ key: s.key, value: s.value })) },
  )
}

/** 确保上下文里的设置种子都读得到：读不到就补写一次并告警，补写后仍不对才抛错（信息写明哪一条）。 */
export async function assertSeedReadable(context: BrowserContext, state: unknown, timeoutMs = 2000): Promise<void> {
  const seeds = expectedSettingSeeds(state)
  if (seeds.length === 0) return
  const probe = await context.newPage()
  try {
    await probe.route('**/*', (route) => route.fulfill({ body: '<html></html>', contentType: 'text/html' }))
    const origins = [...new Set(seeds.map((s) => s.origin))]
    for (const origin of origins) {
      const mine = seeds.filter((s) => s.origin === origin)
      await probe.goto(new URL('/', origin).href)
      const missing: Array<{ seed: ExpectedSeed; got: unknown }> = []
      for (const seed of mine) {
        const r = await waitSeed(probe, seed, timeoutMs)
        if (!r.ok) missing.push({ seed, got: r.got })
      }
      if (missing.length === 0) continue
      console.warn(
        `[seededTest] storageState 的 IndexedDB 种子丢了（issue #44），已补写：` +
          missing.map((m) => `${m.seed.key} 应为 ${JSON.stringify(m.seed.value)}，读到 ${m.got === undefined ? '空' : JSON.stringify(m.got)}`).join('；'),
      )
      await writeSeeds(probe, mine)
      for (const seed of mine) {
        const r = await waitSeed(probe, seed, timeoutMs)
        if (!r.ok) {
          throw new Error(
            `storageState 的 IndexedDB 种子丢了（issue #44），补写后仍读不到：设置库里 ${seed.key} 应为 ${JSON.stringify(seed.value)}，读到 ${r.got === undefined ? '空（undefined）' : JSON.stringify(r.got)}。` +
              '这是测试夹具的问题，不是产品。',
          )
        }
      }
    }
  } finally {
    await probe.close()
  }
}

export const test = base.extend({
  page: async ({ page, storageState }, use) => {
    await assertSeedReadable(page.context(), storageState)
    await use(page)
  },
})
