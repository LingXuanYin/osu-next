import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KvStore } from '../storage/kvStore.ts'
import { loadFavoriteKeys, isFavorite, toggleFavorite, type FavoritesStore } from './songSelectFavorites.ts'
import { favoriteKey } from './songSelectFilter.ts'

function makeMemoryStore<T>(): KvStore<T> {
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

test('toggleFavorite 从未收藏切到已收藏，再切回来', async () => {
  const store = makeMemoryStore<true>() as FavoritesStore
  assert.equal(await isFavorite(store, 'set-1', 'diff.osu'), false)

  const afterFirstToggle = await toggleFavorite(store, 'set-1', 'diff.osu')
  assert.equal(afterFirstToggle, true)
  assert.equal(await isFavorite(store, 'set-1', 'diff.osu'), true)

  const afterSecondToggle = await toggleFavorite(store, 'set-1', 'diff.osu')
  assert.equal(afterSecondToggle, false)
  assert.equal(await isFavorite(store, 'set-1', 'diff.osu'), false)
})

test('loadFavoriteKeys 读出的 Set 用 favoriteKey 同一套键格式', async () => {
  const store = makeMemoryStore<true>() as FavoritesStore
  await toggleFavorite(store, 'set-a', 'a.osu')
  await toggleFavorite(store, 'set-b', 'b.osu')

  const keys = await loadFavoriteKeys(store)
  assert.equal(keys.size, 2)
  assert.ok(keys.has(favoriteKey('set-a', 'a.osu')))
  assert.ok(keys.has(favoriteKey('set-b', 'b.osu')))
  assert.ok(!keys.has(favoriteKey('set-c', 'c.osu')))
})

test('不同谱面集下同名难度文件不会互相覆盖收藏状态', async () => {
  const store = makeMemoryStore<true>() as FavoritesStore
  await toggleFavorite(store, 'set-1', 'Normal.osu')
  assert.equal(await isFavorite(store, 'set-1', 'Normal.osu'), true)
  assert.equal(await isFavorite(store, 'set-2', 'Normal.osu'), false)
})
