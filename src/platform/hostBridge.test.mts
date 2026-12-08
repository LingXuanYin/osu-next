// #159：宿主桥接钩子（见 hostBridge.ts）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHostBridge, hostBridge, type BrowserNavigatorLike, type ShareData } from './hostBridge.ts'

test('没有宿主、没有浏览器 API：全部空操作，不抛', async () => {
  const bridge = createHostBridge({})
  assert.equal(bridge.hosted, false)
  assert.equal(await bridge.share({ url: 'https://example.test/' }), 'unavailable')
  await bridge.orientationHint('landscape')
  assert.equal(await bridge.isStoragePersisted(), null)
  assert.equal(await bridge.requestStoragePersistence(), null)
})

test('Node 里的单例：没有宿主', async () => {
  assert.equal(hostBridge.hosted, false)
  assert.equal(await hostBridge.share({}), 'unavailable')
})

test('宿主不是对象（字符串、null）时视为没有宿主', () => {
  assert.equal(createHostBridge({ host: 'x' }).hosted, false)
  assert.equal(createHostBridge({ host: null }).hosted, false)
  assert.equal(createHostBridge({ host: { share: 'not a function' } }).hosted, false)
})

test('宿主提供分享：走宿主，this 指向宿主对象；返回 false 算取消', async () => {
  const calls: ShareData[] = []
  const host = {
    tag: 'host',
    share(this: { tag: string }, data: ShareData) {
      assert.equal(this.tag, 'host')
      calls.push(data)
      return calls.length === 1 ? true : false
    },
  }
  const browserCalls: ShareData[] = []
  const nav: BrowserNavigatorLike = { share: async (d) => void browserCalls.push(d) }
  const bridge = createHostBridge({ host, navigator: nav })
  assert.equal(bridge.hosted, true)
  assert.equal(await bridge.share({ title: 't', url: 'u' }), 'host')
  assert.equal(await bridge.share({ title: 't' }), 'cancelled')
  assert.deepEqual(calls, [{ title: 't', url: 'u' }, { title: 't' }])
  assert.equal(browserCalls.length, 0)
})

test('宿主分享抛异常或被拒：退到浏览器分享', async () => {
  const browserCalls: ShareData[] = []
  const nav: BrowserNavigatorLike = { share: async (d) => void browserCalls.push(d) }
  const throwing = createHostBridge({ host: { share: () => { throw new Error('boom') } }, navigator: nav })
  assert.equal(await throwing.share({ text: 'a' }), 'browser')
  const rejecting = createHostBridge({ host: { share: () => Promise.reject(new Error('no')) }, navigator: nav })
  assert.equal(await rejecting.share({ text: 'b' }), 'browser')
  assert.deepEqual(browserCalls, [{ text: 'a' }, { text: 'b' }])
})

test('浏览器分享：用户取消（AbortError）是 cancelled，别的错误是 unavailable，都不抛', async () => {
  const abort = Object.assign(new Error('x'), { name: 'AbortError' })
  assert.equal(await createHostBridge({ navigator: { share: () => Promise.reject(abort) } }).share({}), 'cancelled')
  assert.equal(await createHostBridge({ navigator: { share: () => Promise.reject(new TypeError('bad')) } }).share({}), 'unavailable')
})

test('方向提示：只交给宿主；宿主抛异常也不抛给调用方；没有宿主时空操作', async () => {
  const hints: string[] = []
  await createHostBridge({ host: { orientationHint: (h: string) => void hints.push(h) } }).orientationHint('portrait')
  assert.deepEqual(hints, ['portrait'])
  await createHostBridge({ host: { orientationHint: () => { throw new Error('x') } } }).orientationHint('any')
})

test('存储持久化：宿主给布尔值时用宿主的；宿主不给、抛异常或给的不是布尔值时退到 navigator.storage', async () => {
  const nav: BrowserNavigatorLike = { storage: { persisted: async () => false, persist: async () => true } }
  assert.equal(await createHostBridge({ host: { isStoragePersisted: () => true }, navigator: nav }).isStoragePersisted(), true)
  assert.equal(await createHostBridge({ host: { isStoragePersisted: () => 'yes' }, navigator: nav }).isStoragePersisted(), false)
  assert.equal(await createHostBridge({ host: { isStoragePersisted: () => { throw new Error('x') } }, navigator: nav }).isStoragePersisted(), false)
  assert.equal(await createHostBridge({ navigator: nav }).requestStoragePersistence(), true)
  assert.equal(await createHostBridge({ host: { requestStoragePersistence: async () => false }, navigator: nav }).requestStoragePersistence(), false)
  assert.equal(await createHostBridge({ navigator: { storage: { persisted: () => Promise.reject(new Error('x')) } } }).isStoragePersisted(), null)
})

test('桥接只读四个具名函数：宿主对象的其它成员不被读取', async () => {
  const read: string[] = []
  const host = new Proxy(
    { share: () => true },
    {
      get(target, prop) {
        read.push(String(prop))
        return (target as Record<string | symbol, unknown>)[prop]
      },
    },
  )
  const bridge = createHostBridge({ host })
  await bridge.share({})
  await bridge.orientationHint('any')
  await bridge.isStoragePersisted()
  assert.deepEqual([...new Set(read)].sort(), ['isStoragePersisted', 'orientationHint', 'requestStoragePersistence', 'share'])
})

test('桥接的接口里没有任何与归属块、部署提示、界面元素有关的能力', () => {
  assert.deepEqual(Object.keys(createHostBridge({})).sort(), ['hosted', 'isStoragePersisted', 'orientationHint', 'requestStoragePersistence', 'share'])
})
