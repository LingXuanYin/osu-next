// 10c 段 2b：导入之后 `refresh()` 读库时的存储读失败注入（E-S2）。只在这一步注入，且只注入一次。
//
// 10b 的注入（storageFault10b.ts）只能让 put 失败；E-S2 要的是读失败，而且不能误伤导入本身或页面启动时的读：
//   - importOszFiles 先 `store.raw.set`、再 `store.meta.set`（import.ts:177、179），两笔写入都 await 完才返回；
//     新集合无冲突时，导入之后不再读库（import.ts 里读 meta 的只有 :132，发生在写入之前）。
//   - handleFiles 末尾的 `refresh()` → `reconcileLibrary`（library.ts:92）先调 `library.raw.keys()`，
//     那是导入之后第一笔读 raw 的调用。页面启动时的 refresh 发生在导入之前，不在注入的时间窗里。
// 所以做法是：meta 那笔 put 的事务提交（`complete`）之后，对 raw 的第一次 `getAllKeys` 以注入的错误拒绝，然后就不再注入。
// 失败请求照 storageFault10b.ts 里 open-async 的写法：假请求，在下一个宏任务里以注入的 DOMException 调 onerror，
// idb-keyval 的 promisifyRequest 读到的就是它。页面里的计数 `window.__ow10cReadFault.fired` 给测试断言「恰好一次」。

import type { Page } from '@playwright/test'

export interface ReadFaultAfterWrite10c {
  /** 触发时机：这个库的这个 store 上一笔 put 的事务提交之后。 */
  readonly write: { readonly db: string; readonly store: string }
  /** 注入位置：这个库的这个 store 上第一次 getAllKeys。 */
  readonly read: { readonly db: string; readonly store: string }
  /** 注入的 DOMException 名字。UnknownError 归为读写类（storageFailure.ts 的 CATEGORY_BY_NAME）。 */
  readonly error: 'UnknownError'
}

/** 在 `page.goto` 之前调用：注册注入。 */
export async function addReadFaultAfterWrite10c(page: Page, fault: ReadFaultAfterWrite10c): Promise<void> {
  await page.addInitScript(installReadFaultAfterWrite10c, fault)
}

/** 注入了几次（0 或 1）。-1 表示页面里没有注入体（没调过 addReadFaultAfterWrite10c 或还没加载）。 */
export async function readFaultFiredCount10c(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __ow10cReadFault?: { fired: number } }).__ow10cReadFault?.fired ?? -1)
}

/**
 * 页面里执行的注入体。Playwright 把它序列化后在页面里跑，所以不能引用本文件里的任何别的东西——
 * 需要的值全部经 `fault` 参数传进来。
 */
function installReadFaultAfterWrite10c(fault: ReadFaultAfterWrite10c): void {
  const state = { armed: false, fired: 0 }
  ;(window as unknown as { __ow10cReadFault: typeof state }).__ow10cReadFault = state

  const originalPut = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function putArming(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>): IDBRequest<IDBValidKey> {
    const request = originalPut.apply(this, args)
    if (this.name === fault.write.store && this.transaction.db.name === fault.write.db) {
      this.transaction.addEventListener('complete', () => {
        state.armed = true
      })
    }
    return request
  }

  const originalGetAllKeys = IDBObjectStore.prototype.getAllKeys
  IDBObjectStore.prototype.getAllKeys = function getAllKeysWithFault(
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['getAllKeys']>
  ): IDBRequest<IDBValidKey[]> {
    if (state.armed && state.fired === 0 && this.name === fault.read.store && this.transaction.db.name === fault.read.db) {
      state.fired += 1
      const request: Record<string, unknown> = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        oncomplete: null,
        onabort: null,
      }
      setTimeout(() => {
        request.error = new DOMException(`10c 注入：${fault.error}（导入之后的 refresh 读库）`, fault.error)
        const onerror = request.onerror as ((event: Event) => void) | null
        if (onerror) onerror(new Event('error'))
      }, 0)
      return request as unknown as IDBRequest<IDBValidKey[]>
    }
    return originalGetAllKeys.apply(this, args)
  }
}
