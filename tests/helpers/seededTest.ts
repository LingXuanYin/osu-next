// 44：存量 spec 共用的 `test`——比 `@playwright/test` 的多一道「种子读得到」的闸。
//
// 背景：配置里的 `use.storageState` 把 `showFirstRunSetup = false` 之类的设置预置进 IndexedDB（机制见 `firstRunStorage41.ts` 头注释）。
// Playwright 1.61 恢复 IndexedDB 时（`playwright-core/lib/coreBundle.js` 的 `StorageScript._restoreDB`，即 `setStorageState` 里
// `script.restore(...)` 注入页内的那段）在每条 `objectStore.add` 的 success 事件上就 resolve，不等事务 `complete`，也不关连接；
// 随后 `setStorageState` 的 `finally` 立刻 `page.close()`。所以「恢复已结束」不等于「记录已落盘」；万一那笔事务随恢复页被收掉，
// 库建出来了（upgradeneeded 里建了 store）、记录却是空的，应用开机读到缺省值，首次运行向导就会压在用例的点击上（issue #44）。
// 产品这一侧没有对应的缺口：`main.ts` 等设置全部读完才挂载应用（`bindPersistence`），向导在挂载之后才判断。
//
// 做法：覆盖 `page` 夹具，在用例拿到页面之前，用同一个上下文里的一页空白页（拦截请求，不起应用）读出种子里每一条设置记录，
// 要读到与种子相同的值。读不到就直接抛错、写明种子丢了，不静默重试、不替它补写：补写会把丢种子的事盖掉。
// `FIRST_VISIT_STORAGE` 等没有设置记录的 storageState 不做任何检查（照新访客入口走）。
//
// 用法：spec 里 `import { test } from './helpers/seededTest'`，`expect` 等照旧从 `@playwright/test` 取。
// 这道闸只管 `page` 夹具建出来的页面：spec 自己 `browser.newContext(...)` 建的上下文不经过它。

import { test as base, type BrowserContext } from '@playwright/test'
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

/** 等到上下文里的设置种子都读得到；超时抛错（信息写明哪一条没读到）。 */
export async function assertSeedReadable(context: BrowserContext, state: unknown, timeoutMs = 5000): Promise<void> {
  const seeds = expectedSettingSeeds(state)
  if (seeds.length === 0) return
  const probe = await context.newPage()
  try {
    await probe.route('**/*', (route) => route.fulfill({ body: '<html></html>', contentType: 'text/html' }))
    for (const seed of seeds) {
      await probe.goto(new URL('/', seed.origin).href)
      const deadline = Date.now() + timeoutMs
      let got: unknown
      for (;;) {
        got = await readStoredSetting(probe, seed.key)
        if (JSON.stringify(got) === JSON.stringify(seed.value)) break
        if (Date.now() >= deadline) {
          throw new Error(
            `storageState 的 IndexedDB 种子丢了（issue #44）：设置库里 ${seed.key} 应为 ${JSON.stringify(seed.value)}，${timeoutMs} ms 后读到 ${got === undefined ? '空（undefined）' : JSON.stringify(got)}。` +
              '这是测试夹具的问题，不是产品：应用没有机会读到这条记录，向导之类的首次运行界面会因此出现。',
          )
        }
        await probe.waitForTimeout(50)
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
