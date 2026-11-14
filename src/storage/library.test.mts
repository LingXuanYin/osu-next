/**
 * `reconcileLibrary` 的自愈行为测试：谱面库（raw）与它的轻量索引镜像（meta）是两个独立的
 * IndexedDB 数据库，写入不可能原子——本测试直接构造"两边已经漂移"的状态（不经过 `importOszFiles`，
 * 后者本身两次写入是连续的，不会自然漂移），验证 `reconcileLibrary` 能把它们拉回一致。
 *
 * 内存版 `KvStore<T>` 是本文件自己搭的假实现，跟仓库里 AudioClock.test.mts 的 FakeAudioContext
 * 同一个约定：不依赖真实/伪造的 IndexedDB，只依赖 `KvStore` 这个最小接口。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import type { KvStore } from './kvStore.ts'
import { buildStoredDifficultyMetas, createLibraryStore, reconcileLibrary, STORED_META_VERSION } from './library.ts'
import type { StoredBeatmapSet, StoredBeatmapSetMeta, StoredDifficultyMeta } from './library.ts'
import { computeSetContentHash } from './setContentHash.ts'
import { loadOszNarrow } from '../beatmap/osz.ts'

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

const encoder = new TextEncoder()

function osuBytes(version: string): Uint8Array {
  return encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      'Title:Test Track',
      'Artist:Test Artist',
      'Creator:Test Creator',
      `Version:${version}`,
      '',
      '[Difficulty]',
      'HPDrainRate:5',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:5',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )
}

function rawSet(id: string, filename: string, osu: Uint8Array): StoredBeatmapSet {
  return {
    id,
    addedAt: 1000,
    filename,
    data: zipSync({ [`${filename}.osu`]: osu }).buffer as ArrayBuffer,
  }
}

function fakeMeta(id: string): StoredBeatmapSetMeta {
  // 用来伪造"孤儿索引"（raw 已经没有对应条目）的最小合法 meta——字段内容本身不重要，只是占位。
  return { id, addedAt: 999, filename: `${id}.osz`, contentHash: 'stale', sets: [] }
}

test('reconcileLibrary: meta 缺失的条目从 raw 的原始字节重建', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  await store.raw.set('a', rawSet('a', 'set-a', osuBytes('Easy')))
  // 'a' 的 meta 一开始就没有写——模拟"写 raw 成功、写 meta 那一步没跑完"的漂移。

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, ['a'])
  assert.deepEqual(result.pruned, [])
  assert.deepEqual(result.failed, [])

  const meta = await store.meta.get('a')
  assert.ok(meta)
  assert.equal(meta!.sets.length, 1)
  assert.equal(meta!.sets[0].version, 'Easy')
  assert.equal(meta!.filename, rawSet('a', 'set-a', osuBytes('Easy')).filename)
})

test('reconcileLibrary: raw 已经没有对应条目的孤儿 meta 被清理', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  await store.meta.set('orphan', fakeMeta('orphan'))
  // 'orphan' 在 raw 里从未存在过——模拟"raw 删除成功、meta 删除那一步没跑完"的漂移。

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.pruned, ['orphan'])
  assert.deepEqual(result.rebuilt, [])
  assert.equal(await store.meta.get('orphan'), undefined)
})

// 49t：导入是「先写 raw、再写 meta」，两个库之间没有事务。reconcile 的两次读之间若恰好有一次导入，
// 新 meta 必须不被当成孤儿清掉。注入点放在两次读里先完成的那一次之后（两个 store 共用一个只触发一次的开关），
// 所以不论读序如何，导入都落在两次读之间。
test('reconcileLibrary: 两次读之间导入写入新谱面集（先写 raw 再写 meta），新 meta 不被当孤儿清掉（49t）', async () => {
  const rawKv = memoryStore<StoredBeatmapSet>()
  const metaKv = memoryStore<StoredBeatmapSetMeta>()
  let injected = false
  const importBetweenReads = async (): Promise<void> => {
    if (injected) return
    injected = true
    const incoming = rawSet('incoming', 'set-i', osuBytes('Insane'))
    await rawKv.set('incoming', incoming)
    const archive = await loadOszNarrow(incoming.data)
    await metaKv.set('incoming', {
      id: 'incoming',
      addedAt: incoming.addedAt,
      filename: incoming.filename,
      contentHash: computeSetContentHash(archive),
      sets: buildStoredDifficultyMetas(archive),
    })
  }
  const store = createLibraryStore(
    withImportBetweenReads(rawKv, importBetweenReads),
    withImportBetweenReads(metaKv, importBetweenReads),
  )

  const result = await reconcileLibrary(store)

  assert.equal(injected, true, '导入必须确实落在 reconcile 的两次读之间')
  assert.deepEqual(result.pruned, [], '刚导入的谱面集不是孤儿，不能进 pruned')
  assert.deepEqual(result.failed, [])
  assert.ok(await store.meta.get('incoming'), '导入写下的 meta 必须还在')
})

function withImportBetweenReads<T>(inner: KvStore<T>, importBetweenReads: () => Promise<void>): KvStore<T> {
  return {
    get: inner.get,
    set: inner.set,
    del: inner.del,
    keys: async () => {
      const keys = await inner.keys()
      await importBetweenReads()
      return keys
    },
    values: async () => {
      const values = await inner.values()
      await importBetweenReads()
      return values
    },
  }
}

test('reconcileLibrary: 已经一致的条目不受影响，一次调用能同时处理缺失与多余', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())

  // 'consistent'：raw 与 meta 都在，且内容对得上——不应该被重建，也不应该被当成孤儿清理。
  const consistentRaw = rawSet('consistent', 'set-c', osuBytes('Normal'))
  await store.raw.set('consistent', consistentRaw)
  const consistentArchive = await loadOszNarrow(consistentRaw.data)
  await store.meta.set('consistent', {
    id: 'consistent',
    addedAt: 1000,
    filename: 'set-c',
    contentHash: computeSetContentHash(consistentArchive),
    sets: buildStoredDifficultyMetas(consistentArchive),
  })

  // 'missing-meta'：只有 raw。
  await store.raw.set('missing-meta', rawSet('missing-meta', 'set-b', osuBytes('Hard')))
  // 'orphan-meta'：只有 meta。
  await store.meta.set('orphan-meta', fakeMeta('orphan-meta'))

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, ['missing-meta'])
  assert.deepEqual(result.pruned, ['orphan-meta'])
  assert.ok(await store.meta.get('missing-meta'))
  assert.equal(await store.meta.get('orphan-meta'), undefined)
  // 一致的那一条没有被 reconcile 重新写过——版本号字段还是原来那个。
  assert.equal((await store.meta.get('consistent'))!.sets[0].version, 'Normal')
})

test('reconcileLibrary: 归档本身已损坏（不是合法 zip）时，标记 failed 而不是抛出或静默丢弃', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  await store.raw.set('broken', {
    id: 'broken',
    addedAt: 1000,
    filename: 'broken.osz',
    data: new Uint8Array([1, 2, 3, 4, 5]).buffer, // 不是合法 zip
  })

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.failed, ['broken'])
  assert.deepEqual(result.rebuilt, [])
  // 依然没有 meta——下一次 reconcile 还会再尝试，而不是被当成"已处理"。
  assert.equal(await store.meta.get('broken'), undefined)
})

// ---- meta 版本号（34d 第一阶段）：版本低、缺字段的组整组重建；版本相同的不动 -------------------------------

/** 两份难度的谱面集（同一个 .osz 里两张 .osu），用来测"一组里任何一份过期，整组重建"。 */
function twoDifficultyRaw(id: string, addedAt: number): StoredBeatmapSet {
  return {
    id,
    addedAt,
    filename: `set-${id}`,
    data: zipSync({ 'easy.osu': osuBytes('Easy'), 'hard.osu': osuBytes('Hard') }).buffer as ArrayBuffer,
  }
}

function withVersion(d: StoredDifficultyMeta, metaVersion: number | undefined): StoredDifficultyMeta {
  const out: StoredDifficultyMeta = { ...d }
  if (metaVersion === undefined) delete out.metaVersion
  else out.metaVersion = metaVersion
  return out
}

/** 按当前算法从归档建出 meta，再把每份难度的版本号换成 metaVersion（undefined = 字段不存在，即旧记录的形状）。
 *  contentHash 与难度的 version 换成占位值：重建之后它们必须变回从 raw 算出的真实值，才算真的重建过。 */
async function placeholderMeta(raw: StoredBeatmapSet, metaVersion: number | undefined): Promise<StoredBeatmapSetMeta> {
  const archive = await loadOszNarrow(raw.data)
  return {
    id: raw.id,
    addedAt: raw.addedAt,
    filename: raw.filename,
    contentHash: 'placeholder',
    sets: buildStoredDifficultyMetas(archive).map((d) => withVersion({ ...d, version: 'placeholder' }, metaVersion)),
  }
}

test('reconcileLibrary: 版本号低于当前的组整组从 raw 重建，id、addedAt、filename 不变', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  const raw = twoDifficultyRaw('old', 1000)
  await store.raw.set('old', raw)
  await store.meta.set('old', await placeholderMeta(raw, 0))

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, ['old'])
  assert.deepEqual(result.failed, [])
  const meta = await store.meta.get('old')
  assert.ok(meta)
  assert.equal(meta.id, 'old')
  assert.equal(meta.addedAt, 1000)
  assert.equal(meta.filename, 'set-old')
  assert.notEqual(meta.contentHash, 'placeholder')
  assert.deepEqual(meta.sets.map((d) => d.version).sort(), ['Easy', 'Hard'])
  assert.ok(meta.sets.every((d) => d.metaVersion === STORED_META_VERSION))
})

test('reconcileLibrary: 旧记录（每份难度都没有版本号字段）整组从 raw 重建', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  const raw = twoDifficultyRaw('legacy', 1000)
  await store.raw.set('legacy', raw)
  await store.meta.set('legacy', await placeholderMeta(raw, undefined))

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, ['legacy'])
  const meta = await store.meta.get('legacy')
  assert.ok(meta)
  assert.notEqual(meta.contentHash, 'placeholder')
  assert.deepEqual(meta.sets.map((d) => d.version).sort(), ['Easy', 'Hard'])
  assert.ok(meta.sets.every((d) => d.metaVersion === STORED_META_VERSION))
})

test('reconcileLibrary: 一组里只有一份缺版本号，整组都重建（版本正确的那份也一起重算）', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  const raw = twoDifficultyRaw('mixed', 1000)
  await store.raw.set('mixed', raw)
  const [current, legacy] = buildStoredDifficultyMetas(await loadOszNarrow(raw.data))
  await store.meta.set('mixed', {
    id: 'mixed',
    addedAt: 1000,
    filename: 'set-mixed',
    contentHash: 'placeholder',
    sets: [
      withVersion({ ...current!, version: 'placeholder' }, STORED_META_VERSION),
      withVersion({ ...legacy!, version: 'placeholder' }, undefined),
    ],
  })

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, ['mixed'])
  const meta = await store.meta.get('mixed')
  assert.ok(meta)
  assert.notEqual(meta.contentHash, 'placeholder')
  assert.deepEqual(meta.sets.map((d) => d.version).sort(), ['Easy', 'Hard'])
  assert.ok(meta.sets.every((d) => d.metaVersion === STORED_META_VERSION))
})

test('reconcileLibrary: 版本号与当前一致的组不动（不重建，内容原样）', async () => {
  const store = createLibraryStore(memoryStore(), memoryStore())
  const raw = twoDifficultyRaw('fresh', 1000)
  await store.raw.set('fresh', raw)
  const kept = await placeholderMeta(raw, STORED_META_VERSION)
  await store.meta.set('fresh', kept)

  const result = await reconcileLibrary(store)

  assert.deepEqual(result.rebuilt, [])
  assert.deepEqual(await store.meta.get('fresh'), kept)
})
