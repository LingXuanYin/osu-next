// 41：首次运行向导与存量 e2e 的分界（机制与理由见 `tools/local/README.md`「首次运行向导」）。
//
// 每个存量 spec 都从空存储开始，向导（缺省 `showFirstRunSetup = true`）会在主菜单上弹出并挡住后面的点击。机制：两份 Playwright 配置的 `use.storageState` 都预置一条
// IndexedDB 记录「设置库里 `showFirstRunSetup = false`」——这就是玩家走完向导之后浏览器里的真实状态。产品代码里没有为测试开的分支；
// 41 号 spec 自己用 `FIRST_VISIT_STORAGE`（空存储）覆盖它，走的是新访客的真实入口。
//
// 记录的位置要与 `src/main.ts` 的 `createIdbStore('settings', 'kv')` 一致：idb-keyval 的 `createStore` 不带版本号地打开库（= 版本 1），
// 在 `onupgradeneeded` 里建一个无 keyPath、无自增的 object store，键就是设置键字符串。键名取 `SETTINGS_SCHEMA`，不手写。

import type { Page } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../../src/settings/schema.ts'

/** `src/main.ts` 里设置库的库名与 store 名（`createIdbStore('settings', 'kv')`）。 */
const SETTINGS_DB_NAME = 'settings'
const SETTINGS_STORE_NAME = 'kv'

export interface SeededStorageState {
  cookies: never[]
  origins: Array<{
    origin: string
    localStorage: never[]
    indexedDB?: Array<{
      name: string
      version: number
      stores: Array<{ name: string; autoIncrement: boolean; records: Array<{ key: string; value: unknown }>; indexes: never[] }>
    }>
  }>
}

/** 新访客：什么存储都没有（41 号 spec 用它覆盖配置里的预置）。 */
export const FIRST_VISIT_STORAGE: SeededStorageState = { cookies: [], origins: [] }

/** 走完向导之后的浏览器：设置库里 `showFirstRunSetup = false`。`origin` 是被测页面的 origin（`http://localhost:<端口>`）。 */
export function firstRunDismissedStorage(origin: string): SeededStorageState {
  return {
    cookies: [],
    origins: [
      {
        origin,
        localStorage: [],
        indexedDB: [
          {
            name: SETTINGS_DB_NAME,
            version: 1,
            stores: [{ name: SETTINGS_STORE_NAME, autoIncrement: false, records: [{ key: SETTINGS_SCHEMA.showFirstRunSetup.key, value: false }], indexes: [] }],
          },
        ],
      },
    ],
  }
}

/** 读设置库里某个键此刻落盘的值（`undefined` = 没写过）。键传 `SETTINGS_SCHEMA.xxx.key`。 */
export async function readStoredSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    ({ dbName, storeName, settingKey }) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open(dbName)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.close()
            resolve(undefined)
            return
          }
          const get = db.transaction(storeName, 'readonly').objectStore(storeName).get(settingKey)
          get.onerror = () => reject(get.error)
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
        }
      }),
    { dbName: SETTINGS_DB_NAME, storeName: SETTINGS_STORE_NAME, settingKey: key },
  )
}
