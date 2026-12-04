/**
 * 300：设置页「维护」分区的四组「全部删除 / 全部恢复」在存储层的行为，以及它们之后发出的「本地库已变」通知。
 *
 * 全部直接用内存 `KvStore` 搭存储（同 `library.test.mts` / `libraryFlags.test.mts` 的约定），
 * 不碰 IndexedDB 单例；成绩与皮肤的用例分别写在 `scoreStore.test.mts`、`currentSkin.library.test.mts` 里，那里有现成的回放与 .osk 夹具。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from './kvStore.ts'
import { createLibraryStore, deleteAllBeatmapSets, type StoredBeatmapSet, type StoredBeatmapSetMeta } from './library.ts'
import { restoreAllHiddenDifficulties, type HiddenStore } from './libraryFlags.ts'
import { afterLocalLibraryChange, notifyLocalLibraryChanged, onLocalLibraryChanged } from './localLibraryChanged.ts'
import { deleteAllModPresets, saveModPreset, listModPresets, type ModPreset } from '../mods/modPresets.ts'
import { clearRoamData, createRoamCache, type RoamCacheEntry, type RoamTombstone } from '../roam/roamCache.ts'

function memoryStore<T>(): KvStore<T> {
  const map = new Map<string, T>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => {
      map.set(key, value)
    },
    del: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function rawSet(id: string): StoredBeatmapSet {
  return { id, addedAt: 1, filename: `${id}.osz`, data: new ArrayBuffer(8) }
}

function metaSet(id: string): StoredBeatmapSetMeta {
  return { id, addedAt: 1, filename: `${id}.osz`, contentHash: `hash-${id}`, sets: [] }
}

test('删除全部谱面：原始字节与索引两个库都清空（同一次调用里两边都删干净）', async () => {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  for (const id of ['a', 'b', 'c']) {
    await raw.set(id, rawSet(id))
    await meta.set(id, metaSet(id))
  }
  await deleteAllBeatmapSets(createLibraryStore(raw, meta))
  assert.deepEqual(await raw.keys(), [])
  assert.deepEqual(await meta.keys(), [])
})

test('删除全部谱面：返回是否真的删掉了集合（库空时 false，给「没有可删」提示用）', async () => {
  const empty = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  assert.equal(await deleteAllBeatmapSets(empty), false)
  const store = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  await store.raw.set('a', rawSet('a'))
  await store.meta.set('a', metaSet('a'))
  assert.equal(await deleteAllBeatmapSets(store), true)
})

test('删除全部谱面：字节删到一半失败时，列表里剩下的每个集合都还有字节；字节已删的索引跟着删掉（不会出现「列出来、点开没有内容」）', async () => {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  for (const id of ['a', 'b', 'c']) {
    await raw.set(id, rawSet(id))
    await meta.set(id, metaSet(id))
  }
  let rawDeletes = 0
  const flakyRaw: KvStore<StoredBeatmapSet> = {
    ...raw,
    del: async (key) => {
      if (++rawDeletes === 2) throw new Error('存储写失败')
      await raw.del(key)
    },
  }
  await assert.rejects(deleteAllBeatmapSets(createLibraryStore(flakyRaw, meta)), /存储写失败/)
  assert.deepEqual(await meta.keys(), ['b', 'c'], 'a 的字节已经删了，它的索引跟着删掉')
  for (const id of await meta.keys()) assert.ok((await raw.get(id)) !== undefined, `集合 ${id} 还列在库里，字节却已经没了`)
})

test('删除全部谱面：字节全删完之后，本来没有字节的孤儿索引也删掉（列表里一条都不剩）', async () => {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  await raw.set('a', rawSet('a'))
  await meta.set('a', metaSet('a'))
  await meta.set('orphan', metaSet('orphan'))
  assert.equal(await deleteAllBeatmapSets(createLibraryStore(raw, meta)), true)
  assert.deepEqual(await meta.keys(), [])
  assert.deepEqual(await raw.keys(), [])
})

test('删除全部谱面：库是空的时也不报错（什么都不做）', async () => {
  const store = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  await deleteAllBeatmapSets(store)
  assert.deepEqual(await store.raw.keys(), [])
  assert.deepEqual(await store.meta.keys(), [])
})

test('删除全部谱面：两次键集合读取之间有一次导入，导入的集合不会丢索引（先读 meta 键、再读 raw 键，同 reconcileLibrary）', async () => {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  await raw.set('a', rawSet('a'))
  await meta.set('a', metaSet('a'))
  // 导入的次序是「先写 raw、再写 meta」。在第一次读键集合返回之后插一次导入，它正好落在两次读之间。
  let imported = false
  const importNewSet = async (): Promise<void> => {
    await raw.set('c', rawSet('c'))
    await meta.set('c', metaSet('c'))
  }
  function withImportAfterFirstRead<T>(s: KvStore<T>): KvStore<T> {
    return {
      ...s,
      keys: async () => {
        const keys = await s.keys()
        if (!imported) {
          imported = true
          await importNewSet()
        }
        return keys
      },
    }
  }
  await deleteAllBeatmapSets(createLibraryStore(withImportAfterFirstRead(raw), withImportAfterFirstRead(meta)))
  // 字节还在的集合必须还有索引；只剩索引、没有字节的孤儿留给 reconcileLibrary 清。
  for (const id of await raw.keys()) assert.ok((await meta.get(id)) !== undefined, `集合 ${id} 还有字节，索引却被删了`)
})

test('恢复全部隐藏难度：隐藏记录全部删掉（不分集合）', async () => {
  const hidden: HiddenStore = memoryStore<true>()
  await hidden.set('md5-a', true)
  await hidden.set('md5-b', true)
  await restoreAllHiddenDifficulties(hidden)
  assert.deepEqual(await hidden.keys(), [])
})

test('删除全部模组预设：有预设时全部删掉，返回 true（给「已删除」提示用）', async () => {
  const store = memoryStore<ModPreset>()
  await saveModPreset(store, { id: 'p1', ruleset: 'osu', name: 'HD', description: '', mods: [] })
  await saveModPreset(store, { id: 'p2', ruleset: 'taiko', name: 'FL', description: '', mods: [] })
  assert.equal(await deleteAllModPresets(store), true)
  assert.deepEqual(await store.keys(), [])
  assert.deepEqual(await listModPresets(store, 'osu'), [])
})

test('删除全部模组预设：一个都没有时返回 false（给「没有可删」提示用），库不变', async () => {
  const store = memoryStore<ModPreset>()
  assert.equal(await deleteAllModPresets(store), false)
  assert.deepEqual(await store.keys(), [])
})

test('本地库已变通知：每个订阅者都收到一次；取消订阅后不再收到', () => {
  let a = 0
  let b = 0
  const offA = onLocalLibraryChanged(() => a++)
  const offB = onLocalLibraryChanged(() => b++)
  notifyLocalLibraryChanged()
  assert.equal(a, 1)
  assert.equal(b, 1)
  offA()
  notifyLocalLibraryChanged()
  assert.equal(a, 1)
  assert.equal(b, 2)
  offB()
})

test('删到一半失败：本地库已变通知照样发出一次（选歌页要照已经变了的库重读），错误原样交给设置页', async () => {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  for (const id of ['a', 'b']) {
    await raw.set(id, rawSet(id))
    await meta.set(id, metaSet(id))
  }
  let metaDeletes = 0
  const flakyMeta: KvStore<StoredBeatmapSetMeta> = {
    ...meta,
    del: async (key) => {
      if (++metaDeletes === 2) throw new Error('存储写失败')
      await meta.del(key)
    },
  }
  let notified = 0
  const off = onLocalLibraryChanged(() => notified++)
  try {
    await assert.rejects(afterLocalLibraryChange(() => deleteAllBeatmapSets(createLibraryStore(raw, flakyMeta))), /存储写失败/)
    assert.equal(notified, 1)
  } finally {
    off()
  }
})

// #87：删全部谱面 / 删全部成绩连带清漫游的库（`appRoam.ts` 的 `deleteAllRoamData` 调 `clearRoamData`）。
function roamWorld() {
  const cacheStore = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  const lru = memoryStore<RoamCacheEntry>()
  const tombstones = memoryStore<RoamTombstone>()
  const history = memoryStore<unknown>()
  const snapshots = memoryStore<unknown>()
  const cache = createRoamCache({
    store: cacheStore,
    lru,
    tombstones,
    whenIdle: async () => {},
    limit: () => 3,
    now: () => 1,
    importToLibrary: async () => {},
    libraryMetas: async () => [],
  })
  return { cacheStore, lru, tombstones, history, snapshots, cache }
}

async function seedRoam(r: ReturnType<typeof roamWorld>): Promise<void> {
  await r.cacheStore.raw.set('c1', rawSet('c1'))
  await r.cacheStore.meta.set('c1', metaSet('c1'))
  await r.lru.set('42', { onlineSetId: 42, cacheId: 'c1', lastUsedAt: 1 })
  await r.tombstones.set('41', { onlineSetId: 41, sets: [] })
  await r.history.set('420', { id: '420' })
  await r.snapshots.set('current', { version: 2 })
}

test('#87 删除全部谱面：漫游缓存（字节、索引、LRU）、墓碑、漫游历史与会话快照一并清空', async () => {
  const r = roamWorld()
  await seedRoam(r)
  await clearRoamData('beatmaps', r)
  assert.deepEqual(await r.cacheStore.raw.keys(), [])
  assert.deepEqual(await r.cacheStore.meta.keys(), [])
  assert.deepEqual(await r.lru.keys(), [])
  assert.deepEqual(await r.tombstones.keys(), [])
  assert.deepEqual(await r.history.keys(), [])
  assert.deepEqual(await r.snapshots.keys(), [])
  assert.equal(r.cache.has(42), false)
})

test('#87 删除全部成绩：墓碑、漫游历史与会话快照清空；漫游缓存里的谱面留着', async () => {
  const r = roamWorld()
  await seedRoam(r)
  await clearRoamData('scores', r)
  assert.deepEqual(await r.tombstones.keys(), [])
  assert.deepEqual(await r.history.keys(), [])
  assert.deepEqual(await r.snapshots.keys(), [])
  assert.deepEqual(await r.cacheStore.raw.keys(), ['c1'])
  assert.deepEqual(await r.lru.keys(), ['42'])
})
