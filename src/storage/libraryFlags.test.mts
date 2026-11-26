/**
 * 35 号票：`libraryFlags.ts` 的隐藏/恢复/已游玩纯逻辑测试。全部直接构造 `StoredBeatmapSetMeta`
 * 夹具（不经过真实 `.osz` 归档），因为这些函数只读/写 `StoredBeatmapSetMeta.sets` 与一个内存
 * `KvStore`，跟 `library.test.mts`/`import.test.mts` 同一套"自己搭内存 store"约定。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from './kvStore.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from './library.ts'
import {
  canHideDifficulty,
  hideDifficulty,
  isDifficultyHidden,
  loadHiddenMd5s,
  loadLastPlayedMap,
  markNotPlayed,
  markPlayed,
  restoreAllHiddenInSet,
  restoreDifficulty,
} from './libraryFlags.ts'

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

function diff(filename: string, md5: string): StoredDifficultyMeta {
  return {
    difficultyFilename: filename,
    title: 'Track',
    titleUnicode: 'Track',
    artist: 'Artist',
    artistUnicode: 'Artist',
    creator: 'Creator',
    version: filename,
    tags: [],
    mode: 'osu',
    cs: 4,
    ar: 9,
    od: 8,
    hp: 5,
    bpmMin: 180,
    bpmMax: 180,
    lengthMs: 90000,
    starRating: 5,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.mp3',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: -1,
    beatmapSetId: -1,
    beatmapMd5: md5,
  }
}

function set(id: string, diffs: StoredDifficultyMeta[]): StoredBeatmapSetMeta {
  return { id, addedAt: 0, filename: `${id}.osz`, contentHash: `hash-${id}`, sets: diffs }
}

test('canHideDifficulty: 两难度的集合里第一次隐藏允许、第二次（会清空可见难度）被拒绝', () => {
  const s = set('s1', [diff('a.osu', 'md5-a'), diff('b.osu', 'md5-b')])
  const hidden = new Set<string>()
  assert.equal(canHideDifficulty(s, 'a.osu', hidden), true)
  hidden.add('md5-a')
  assert.equal(canHideDifficulty(s, 'b.osu', hidden), false)
})

test('canHideDifficulty: 只有一个难度的集合，隐藏它必须被拒绝', () => {
  const s = set('s1', [diff('only.osu', 'md5-only')])
  assert.equal(canHideDifficulty(s, 'only.osu', new Set()), false)
})

test('canHideDifficulty: beatmapMd5 为空字符串（损坏难度）永远不可隐藏', () => {
  const s = set('s1', [diff('broken.osu', ''), diff('ok.osu', 'md5-ok')])
  assert.equal(canHideDifficulty(s, 'broken.osu', new Set()), false)
})

test('canHideDifficulty: 已经隐藏的难度自己不受"最后一个可见"约束（恢复/重复隐藏调用安全）', () => {
  const s = set('s1', [diff('only.osu', 'md5-only')])
  const hidden = new Set(['md5-only'])
  assert.equal(canHideDifficulty(s, 'only.osu', hidden), true)
})

test('hideDifficulty: 成功隐藏后写入 store，失败（会清空可见难度）时不产生任何写入', async () => {
  const store = memoryStore<true>()
  const s = set('s1', [diff('a.osu', 'md5-a'), diff('b.osu', 'md5-b')])

  const first = await hideDifficulty(store, s, 'a.osu', new Set())
  assert.equal(first, true)
  assert.deepEqual(await loadHiddenMd5s(store), new Set(['md5-a']))

  const second = await hideDifficulty(store, s, 'b.osu', await loadHiddenMd5s(store))
  assert.equal(second, false)
  assert.deepEqual(await loadHiddenMd5s(store), new Set(['md5-a'])) // 没有多写入 md5-b
})

test('isDifficultyHidden: 只认非空 md5 命中隐藏集合', () => {
  const hidden = new Set([''])
  assert.equal(isDifficultyHidden(diff('a.osu', ''), hidden), false)
  assert.equal(isDifficultyHidden(diff('a.osu', 'md5-a'), new Set(['md5-a'])), true)
})

test('restoreDifficulty: 单个恢复只删对应的 md5', async () => {
  const store = memoryStore<true>()
  await store.set('md5-a', true)
  await store.set('md5-b', true)
  await restoreDifficulty(store, 'md5-a')
  assert.deepEqual(await loadHiddenMd5s(store), new Set(['md5-b']))
})

test('restoreAllHiddenInSet: 只恢复这个集合范围内的隐藏难度，不动其它集合', async () => {
  const store = memoryStore<true>()
  const s1 = set('s1', [diff('a.osu', 'md5-a'), diff('b.osu', 'md5-b')])
  await store.set('md5-a', true)
  await store.set('md5-outside', true) // 属于另一个集合，不应被这次调用恢复

  const restored = await restoreAllHiddenInSet(store, s1)
  assert.deepEqual(restored, ['md5-a'])
  assert.deepEqual(await loadHiddenMd5s(store), new Set(['md5-outside']))
})

test('markPlayed / markNotPlayed: 已游玩是"在/不在 store 里"，不是独立布尔字段', async () => {
  const store = memoryStore<number>()
  let clock = 1000
  await markPlayed(store, 'md5-a', () => clock)
  assert.deepEqual(await loadLastPlayedMap(store), new Map([['md5-a', 1000]]))

  clock = 2000
  await markPlayed(store, 'md5-a', () => clock) // 重复标记覆盖成最新时间戳
  assert.deepEqual(await loadLastPlayedMap(store), new Map([['md5-a', 2000]]))

  await markNotPlayed(store, 'md5-a')
  assert.deepEqual(await loadLastPlayedMap(store), new Map())
})

test('markPlayed / markNotPlayed: 空 md5（损坏难度）静默跳过，不写入任何键', async () => {
  const store = memoryStore<number>()
  await markPlayed(store, '', () => 123)
  assert.deepEqual(await loadLastPlayedMap(store), new Map())
  await markNotPlayed(store, '') // 不应抛错
})
