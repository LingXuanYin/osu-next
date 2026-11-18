// 203：图集烘好的数据在这台浏览器里落盘，之后的页面会话直接读（`argonAtlasCache.ts`）。
// 判据只有一条硬的：读回来的 RGBA 与同步烘焙（`bakeArgonAtlasReference` 的同一份算法）逐字节相同；其余是失效与降级的边界。
// 用 `tileScale = 0.25` 的小图集（真算法，不是假数据）；存储是内存实现。

import test from 'node:test'
import assert from 'node:assert/strict'
import { bakeArgonAtlas } from './argonAtlas.ts'
import { loadOrBakeArgonAtlas, workerFingerprint, type AtlasCacheRecord, type AtlasCacheStore } from './argonAtlasCache.ts'

const SCALE = 0.25

function memoryStore(initial: AtlasCacheRecord | null = null): AtlasCacheStore & { record: AtlasCacheRecord | null; reads: number; writes: number } {
  const s = {
    record: initial,
    reads: 0,
    writes: 0,
    async read() {
      s.reads++
      return s.record
    },
    async write(record: AtlasCacheRecord) {
      s.writes++
      s.record = record
    },
  }
  return s
}

const reference = bakeArgonAtlas(SCALE)

test('冷：没有记录时烘焙，persist 之后落盘；之后同指纹的一次读盘命中，字节与同步烘焙逐字节相同', async () => {
  const store = memoryStore()
  const cold = await loadOrBakeArgonAtlas({ store, fingerprint: 'fp-a', tileScale: SCALE })
  assert.equal(cold.cache, 'miss')
  assert.deepEqual(new Uint8Array(cold.buffer), reference.data)
  assert.equal(store.writes, 0, 'persist 之前不写（先把数据交出去）')
  await cold.persist()
  assert.equal(store.writes, 1)

  const warm = await loadOrBakeArgonAtlas({ store, fingerprint: 'fp-a', tileScale: SCALE, bake: () => assert.fail('命中时不该再烘焙') })
  assert.equal(warm.cache, 'hit')
  assert.deepEqual(new Uint8Array(warm.buffer), reference.data)
  await warm.persist()
  assert.equal(store.writes, 1, '命中后 persist 不再写')
})

test('指纹变了（烘焙代码换了版本）：不用旧记录，重烘并覆盖', async () => {
  const store = memoryStore()
  await (await loadOrBakeArgonAtlas({ store, fingerprint: 'fp-old', tileScale: SCALE })).persist()
  const next = await loadOrBakeArgonAtlas({ store, fingerprint: 'fp-new', tileScale: SCALE })
  assert.equal(next.cache, 'miss')
  await next.persist()
  assert.equal(store.record?.fingerprint, 'fp-new')
})

test('记录损坏（尺寸对不上）：当没有，重烘', async () => {
  const store = memoryStore({ fingerprint: 'fp-a', width: reference.layout.width, height: reference.layout.height, plane: new ArrayBuffer(10) })
  const out = await loadOrBakeArgonAtlas({ store, fingerprint: 'fp-a', tileScale: SCALE })
  assert.equal(out.cache, 'miss')
  assert.deepEqual(new Uint8Array(out.buffer), reference.data)
})

test('没有指纹（开发服务器、worker 地址不带内容哈希）：不碰存储，永远烘焙', async () => {
  const store = memoryStore()
  const out = await loadOrBakeArgonAtlas({ store, fingerprint: null, tileScale: SCALE })
  assert.equal(out.cache, 'off')
  await out.persist()
  assert.equal(store.reads + store.writes, 0)
})

test('存储读写出错都不影响拿到图集', async () => {
  const broken: AtlasCacheStore = {
    read: () => Promise.reject(new Error('idb read failed')),
    write: () => Promise.reject(new Error('quota')),
  }
  const out = await loadOrBakeArgonAtlas({ store: broken, fingerprint: 'fp-a', tileScale: SCALE })
  assert.equal(out.cache, 'miss')
  assert.deepEqual(new Uint8Array(out.buffer), reference.data)
  await out.persist() // 不抛
})

test('不是「四通道相等」的数据不落盘（单通道记录还原不出来）', async () => {
  const store = memoryStore()
  const out = await loadOrBakeArgonAtlas({
    store,
    fingerprint: 'fp-a',
    tileScale: SCALE,
    bake: () => {
      const d = new Uint8Array(reference.data)
      d[0] = 7 // R != A
      return { layout: reference.layout, data: d }
    },
  })
  await out.persist()
  assert.equal(store.writes, 0)
})

test('指纹取自 worker 文件名：带内容哈希的生产地址有，开发服务器地址没有', () => {
  assert.equal(workerFingerprint('https://example.test/assets/argonAtlasWorker-By43jr-s.js'), 'argonAtlasWorker-By43jr-s.js')
  assert.equal(workerFingerprint('https://example.test/assets/argonAtlasWorker-By43jr-s.js?x=1'), 'argonAtlasWorker-By43jr-s.js')
  assert.equal(workerFingerprint('http://localhost:5173/src/modes/catch/argonAtlasWorker.ts?worker_file&type=module'), null)
})
