// #87 漫游缓存：LRU、钉子、调低上限立即淘汰、全钉住时暂时超限、墓碑、保存到曲库、已在曲库、清空。存储全是内存假实现，.osz 是现造的合成归档。
import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { importOszFiles } from '../storage/import.ts'
import { createLibraryStore, type StoredBeatmapSet, type StoredBeatmapSetMeta } from '../storage/library.ts'
import { memoryKv } from './fixtures.mts'
import { createRoamCache, sanitizeRoamCacheLimit, type RoamCacheEntry, type RoamTombstone } from './roamCache.ts'

const encoder = new TextEncoder()
const ZIP_MTIME = new Date(2024, 0, 1, 12, 0, 0)

/** 一集合成谱面：在线集合号写进 `BeatmapSetID`，难度名区分内容。 */
function oszOf(setId: number, version = 'Normal'): { name: string; data: ArrayBuffer } {
  const osu = [
    'osu file format v14', '', '[General]', 'AudioFilename: audio.mp3', 'Mode: 0', '',
    '[Metadata]', `Title:Roam ${setId}`, 'Artist:Synthetic', 'Creator:Fixture', `Version:${version}`, `BeatmapSetID:${setId}`, `BeatmapID:${setId * 10}`, '',
    '[Difficulty]', 'HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:5', 'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    '[HitObjects]', '100,100,1000,1,0,0:0:0:0:', '',
  ].join('\n')
  const data = zipSync({ [`${version}.osu`]: encoder.encode(osu) }, { mtime: ZIP_MTIME }).buffer as ArrayBuffer
  return { name: `${setId} Synthetic - Roam ${setId}.osz`, data }
}

function world(opts: { limit?: number; idle?: boolean } = {}) {
  const cacheStore = createLibraryStore(memoryKv<StoredBeatmapSet>(), memoryKv<StoredBeatmapSetMeta>())
  const library = createLibraryStore(memoryKv<StoredBeatmapSet>(), memoryKv<StoredBeatmapSetMeta>())
  const lru = memoryKv<RoamCacheEntry>()
  const tombstones = memoryKv<RoamTombstone>()
  let t = 1000
  const w = {
    limit: opts.limit ?? 3,
    live: [] as number[],
    idle: opts.idle ?? true,
    openGate: (): void => {},
    imports: 0,
    library,
    cacheStore,
    lru,
    tombstones,
  }
  const cache = createRoamCache({
    store: cacheStore,
    lru,
    tombstones,
    whenIdle: () => (w.idle ? Promise.resolve() : new Promise<void>((resolve) => (w.openGate = () => ((w.idle = true), resolve())))),
    limit: () => w.limit,
    livePins: () => w.live,
    now: () => (t += 1),
    importToLibrary: async (file) => {
      w.imports += 1
      await importOszFiles(library, [{ filename: file.name, data: file.data }])
    },
    libraryMetas: () => library.meta.values(),
  })
  return { w, cache }
}

test('上限：读回来的值取整、夹进 1–20，不是数时回到缺省 3', () => {
  assert.equal(sanitizeRoamCacheLimit(undefined), 3)
  assert.equal(sanitizeRoamCacheLimit(0), 1)
  assert.equal(sanitizeRoamCacheLimit(25), 20)
  assert.equal(sanitizeRoamCacheLimit(4.4), 4)
  assert.equal(sanitizeRoamCacheLimit(Number.NaN), 3)
})

test('ingest：进缓存不进库；按镜像给的在线集合号建索引；超过上限淘汰最久没用的', async () => {
  const { w, cache } = world({ limit: 2 })
  const id1 = await cache.ingest(oszOf(1), 1)
  await cache.ingest(oszOf(2), 2)
  assert.equal(cache.idOf(1), id1)
  assert.deepEqual([...cache.ids()].sort(), [1, 2])
  assert.deepEqual(await w.library.meta.keys(), [], '谱面库里没有')
  await cache.touch(1) // 1 刚用过，2 最久没用
  await cache.ingest(oszOf(3), 3)
  assert.deepEqual([...cache.ids()].sort(), [1, 3])
  assert.equal(await w.cacheStore.raw.get(cache.idOf(1)!) !== undefined, true)
  assert.equal((await w.cacheStore.meta.keys()).length, 2, '被淘汰的字节与索引都删了')
})

test('钉子：在播 / 正在玩 / 保存中的不淘汰；全钉住时暂时超限，松开后立即淘汰', async () => {
  const { w, cache } = world({ limit: 1 })
  await cache.ingest(oszOf(1), 1)
  cache.pin(1, 'playing') // 结算页上的那一集
  w.live = [2] // 预下载的下一张已在播
  await cache.ingest(oszOf(2), 2)
  assert.deepEqual([...cache.ids()].sort(), [1, 2], '两张都钉着：超限也不淘汰（不会把刚下好的下一张删掉再下）')
  cache.unpin(1, 'playing')
  await cache.evictTo(w.limit) // 等 unpin 触发的那一次走完
  assert.deepEqual([...cache.ids()], [2])
})

test('调低上限立即淘汰；调回去不会把淘汰的找回来', async () => {
  const { w, cache } = world({ limit: 5 })
  for (const id of [1, 2, 3, 4]) await cache.ingest(oszOf(id), id)
  w.live = [4]
  w.limit = 1
  assert.deepEqual((await cache.evictTo(w.limit)).sort(), [1, 2, 3])
  assert.deepEqual([...cache.ids()], [4])
})

test('墓碑：淘汰时留下画像字段（md5、模式、星级、时长、谱师），画像照样读得到；再下回来时墓碑去掉', async () => {
  const { w, cache } = world({ limit: 1 })
  await cache.ingest(oszOf(1), 1)
  const md5 = (await w.cacheStore.meta.values())[0]!.sets[0]!.beatmapMd5
  await cache.ingest(oszOf(2), 2)
  assert.deepEqual([...cache.ids()], [2])
  const tomb = await w.tombstones.get('1')
  assert.equal(tomb?.sets[0]?.beatmapMd5, md5)
  assert.equal(tomb?.sets[0]?.creator, 'Fixture')
  const metas = await cache.profileMetas()
  assert.ok(metas.some((m) => m.sets.some((d) => d.beatmapMd5 === md5)), '画像里有被淘汰的那集')
  w.limit = 3
  await cache.ingest(oszOf(1), 1)
  assert.equal(await w.tombstones.get('1'), undefined)
})

test('导入等游玩闸门：游玩中（含暂停）下好的，结算时才写进缓存', async () => {
  const { w, cache } = world({ idle: false })
  const pending = cache.ingest(oszOf(1), 1)
  await new Promise((r) => setImmediate(r))
  assert.equal(cache.has(1), false)
  assert.deepEqual(await w.cacheStore.raw.keys(), [])
  w.openGate()
  await pending
  assert.equal(cache.has(1), true)
})

test('保存到曲库：用缓存里的字节走正常导入（不重新下载），进库后缓存那份删掉；同时点两次只导入一次', async () => {
  const { w, cache } = world()
  await cache.ingest(oszOf(7), 7)
  const [a, b] = await Promise.all([cache.saveToLibrary(7), cache.saveToLibrary(7)])
  assert.deepEqual([a, b], ['saved', 'saved'])
  assert.equal(w.imports, 1)
  assert.equal(cache.has(7), false)
  assert.equal((await w.library.meta.values())[0]!.sets[0]!.beatmapSetId, 7)
  assert.deepEqual(await w.cacheStore.raw.keys(), [])
  assert.equal(await w.tombstones.get('7'), undefined, '进库了，不留墓碑')
})

test('保存到曲库：库里本来就有 -> already（缓存那份丢掉，不再导入）；缓存里没有 -> missing', async () => {
  const { w, cache } = world()
  await importOszFiles(w.library, [{ filename: 'x.osz', data: oszOf(8).data }])
  await cache.ingest(oszOf(8, 'Other'), 8)
  assert.equal(await cache.saveToLibrary(8), 'already')
  assert.equal(w.imports, 0)
  assert.equal(cache.has(8), false)
  assert.equal(await cache.saveToLibrary(9), 'missing')
})

test('保存在游玩中点（暂停菜单）：导入等闸门，`saving` 期间为真；钉着不被淘汰', async () => {
  const { w, cache } = world({ limit: 1 })
  await cache.ingest(oszOf(1), 1)
  let release = (): void => {}
  const gate = new Promise<void>((r) => (release = r))
  const original = w.library
  const slow = createRoamCache({
    store: w.cacheStore,
    lru: w.lru,
    tombstones: w.tombstones,
    whenIdle: async () => {},
    limit: () => 1,
    now: () => 5000,
    importToLibrary: async (file) => {
      await gate
      await importOszFiles(original, [{ filename: file.name, data: file.data }])
    },
    libraryMetas: () => original.meta.values(),
  })
  const saving = slow.saveToLibrary(1)
  await new Promise((r) => setImmediate(r))
  assert.equal(slow.saving(1), true)
  assert.deepEqual(await slow.evictTo(0), [], '保存中的不淘汰')
  release()
  assert.equal(await saving, 'saved')
  assert.equal(slow.saving(1), false)
  void cache
})

test('清空：缓存、LRU、墓碑都删；清空前开始、之后才落地的导入不留下', async () => {
  const { w, cache } = world({ limit: 1, idle: false })
  w.idle = true
  await cache.ingest(oszOf(1), 1)
  await cache.ingest(oszOf(2), 2) // 1 进墓碑
  w.idle = false
  const late = cache.ingest(oszOf(3), 3)
  await cache.clear()
  w.openGate()
  await assert.rejects(late)
  assert.deepEqual([...cache.ids()], [])
  assert.deepEqual(await w.cacheStore.raw.keys(), [])
  assert.deepEqual(await w.cacheStore.meta.keys(), [])
  assert.deepEqual(await w.lru.keys(), [])
  assert.deepEqual(await w.tombstones.keys(), [])
})

test('load：LRU 指向不存在的条目丢掉；没有索引的孤儿字节删掉', async () => {
  const { w, cache } = world()
  await w.lru.set('5', { onlineSetId: 5, cacheId: 'gone', lastUsedAt: 1 })
  await w.cacheStore.raw.set('orphan', { id: 'orphan', addedAt: 1, filename: 'o.osz', data: new ArrayBuffer(4) })
  await cache.load()
  assert.equal(cache.has(5), false)
  assert.deepEqual(await w.lru.keys(), [])
  assert.deepEqual(await w.cacheStore.raw.keys(), [])
})
