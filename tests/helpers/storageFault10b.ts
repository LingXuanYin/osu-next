// 10b-2a：存储失败注入（写代码的一段，只过类型检查；浏览器那一段 10b-2b 放行后再跑）。
//
// 全部在页面里做，不改产品代码、不填磁盘：`addInitScript` 在应用启动之前替换 IndexedDB 的几个原生入口。
//   - no-indexeddb：`window.indexedDB` 为 undefined（E-U1，没有预检：idb-keyval 的 open 抛错，走打开阶段）；
//   - open-sync：`IDBFactory.prototype.open` 同步抛 DOMException（E-U2，打开阶段、同步）；
//   - open-async：`IDBFactory.prototype.open` 返回的请求异步以注入的错误失败（E-U3，打开阶段、异步，不按名字判）；
//   - put：`IDBObjectStore.prototype.put` 之后把这个事务 abort，并把 `transaction.error` 换成注入的 DOMException。
//     idb-keyval 的 `set` 是 `store.put(value, key); return promisifyRequest(store.transaction)`（dist/index.js:51-56），
//     以 `transaction.error` 拒绝，所以拒绝对象就是注入的那一个。挂点必须在 put **之后**：若在 `db.transaction()` 之后、
//     `put()` 之前 abort，put 会抛 InvalidStateError，拒绝对象就变成另一种错误（notes-05 §1 L3 的更正）。
//     只对指定的 db/store 生效，并且只在 `armStorageFault` 之后生效。
//   - put-throw：`IDBObjectStore.prototype.put` 同步抛出注入的 DOMException（E-K1，DataCloneError）。真实的 DataCloneError
//     就是 put 同步抛出的（不是事务失败），所以这里不 abort：idb-keyval 的 `set` 在回调里 put，回调抛错，拒绝对象就是它。
//     同样只对指定的 db/store 生效，并且只在 `armStorageFault` 之后生效。
//
// `open-*` 与 `no-indexeddb` 从启动就生效（打开阶段的失败只有启动期才能干净地触发）；`put` 注入默认不生效，
// 测试在进入要测的屏幕、做完准备动作之后再调 `armStorageFault`，免得启动期的读写被误伤。

import type { Page } from '@playwright/test'
import { zipSync } from 'fflate'

export type StorageFault =
  | { readonly kind: 'no-indexeddb' }
  | { readonly kind: 'open-sync'; readonly error: 'SecurityError' }
  | { readonly kind: 'open-async'; readonly error: 'UnknownError' }
  | {
      readonly kind: 'put'
      readonly error: 'QuotaExceededError' | 'UnknownError'
      readonly db: string
      readonly store: string
    }
  | {
      readonly kind: 'put-throw'
      readonly error: 'DataCloneError'
      readonly db: string
      readonly store: string
    }

/** 在 `page.goto` 之前调用：注册启动期注入。 */
export async function addStorageFault(page: Page, fault: StorageFault): Promise<void> {
  await page.addInitScript(installStorageFault, fault)
}

/** 进入要测的屏幕、准备动作做完之后调用：之后的 `put` 注入才生效。 */
export async function armStorageFault(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __ow10bArmed: boolean }).__ow10bArmed = true
  })
}

/**
 * 读文件失败注入（10b-2c 裁定 2，E-F1）：`Blob.prototype.arrayBuffer` 对名字为 `name` 的文件以 NotReadableError 拒绝，
 * 模拟「选了之后文件被移走或改动」。只影响那一个文件，其它文件照常读。在 `page.goto` 之前调用。
 */
export async function addReadFault10b(page: Page, name: string): Promise<void> {
  await page.addInitScript(installReadFault10b, name)
}

/** 页面里执行的读文件注入体，同样只能引用参数。 */
function installReadFault10b(name: string): void {
  const original = Blob.prototype.arrayBuffer
  Blob.prototype.arrayBuffer = function patchedArrayBuffer(this: Blob): Promise<ArrayBuffer> {
    if ((this as File).name === name) {
      return Promise.reject(
        new DOMException(
          'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
          'NotReadableError',
        ),
      )
    }
    return original.call(this)
  }
}

/**
 * 页面里执行的注入体。Playwright 把它序列化后在页面里跑，所以不能引用本文件里的任何别的东西——
 * 需要的值全部经 `fault` 参数传进来。
 */
function installStorageFault(fault: StorageFault): void {
  const flags = window as unknown as { __ow10bArmed?: boolean }
  flags.__ow10bArmed = false

  if (fault.kind === 'no-indexeddb') {
    Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true, writable: true })
    return
  }

  if (fault.kind === 'open-sync') {
    const message = '10b 注入：indexedDB.open 同步失败'
    const errorName = fault.error
    IDBFactory.prototype.open = function openSync(): IDBOpenDBRequest {
      throw new DOMException(message, errorName)
    }
    return
  }

  if (fault.kind === 'open-async') {
    const message = '10b 注入：indexedDB.open 异步失败'
    const errorName = fault.error
    IDBFactory.prototype.open = function openAsync(): IDBOpenDBRequest {
      const request: Record<string, unknown> = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      }
      setTimeout(() => {
        request.error = new DOMException(message, errorName)
        const onerror = request.onerror as ((event: Event) => void) | null
        if (onerror) onerror(new Event('error'))
      }, 0)
      return request as unknown as IDBOpenDBRequest
    }
    return
  }

  const targetDb = fault.db
  const targetStore = fault.store
  const errorName = fault.error
  const throwSync = fault.kind === 'put-throw'
  const originalPut = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function putWithFault(this: IDBObjectStore, value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey> {
    const armed = flags.__ow10bArmed && this.name === targetStore && this.transaction.db.name === targetDb
    if (armed && throwSync) throw new DOMException(`10b 注入：${errorName}`, errorName)
    const request = originalPut.call(this, value, key)
    if (armed && !throwSync) {
      const injected = new DOMException(`10b 注入：${errorName}`, errorName)
      Object.defineProperty(this.transaction, 'error', { get: () => injected, configurable: true })
      this.transaction.abort()
    }
    return request
  }
}

/** 一个最小的单难度 .osz（只有 .osu，没有音频——导入路径不解码音频；要真播放的用例另外带音频）。
 *  `BeatmapSetID` 决定替换判据：同一个 setId、内容不同 ⇒ 判为「新版本」，整份替换旧集合（import.ts）。 */
export function buildSetOsz(setId: number, title: string, version: string): Uint8Array {
  const osu = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    '',
    '[Metadata]',
    `Title:${title}`,
    'Artist:10b Test Artist',
    'Creator:10b',
    `Version:${version}`,
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,333,4,2,0,100,1,0',
    '',
    '[HitObjects]',
    '256,192,800,1,0,0:0:0:0:',
    '',
  ].join('\n')
  return zipSync({ 'diff.osu': new TextEncoder().encode(osu) })
}
