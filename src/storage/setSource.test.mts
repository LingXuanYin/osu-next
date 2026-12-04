// #87 集合来源：按 id 先读谱面库、再读漫游缓存；两边都没有为 undefined / null。
import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryKv } from '../roam/fixtures.mts'
import { createLibraryStore, type StoredBeatmapSet, type StoredBeatmapSetMeta } from './library.ts'
import { createSetSource } from './setSource.ts'

const store = () => createLibraryStore(memoryKv<StoredBeatmapSet>(), memoryKv<StoredBeatmapSetMeta>())
const meta = (id: string): StoredBeatmapSetMeta => ({ id, addedAt: 1, filename: `${id}.osz`, contentHash: `h-${id}`, sets: [] })
const raw = (id: string): StoredBeatmapSet => ({ id, addedAt: 1, filename: `${id}.osz`, data: new ArrayBuffer(2) })

test('先读谱面库，再读漫游缓存；kind 说明在哪边', async () => {
  const library = store()
  const cache = store()
  await library.meta.set('lib', meta('lib'))
  await library.raw.set('lib', raw('lib'))
  await cache.meta.set('c', meta('c'))
  await cache.raw.set('c', raw('c'))
  const source = createSetSource(library, cache)
  assert.equal((await source.metaOf('lib'))?.id, 'lib')
  assert.equal((await source.metaOf('c'))?.id, 'c')
  assert.equal((await source.rawOf('c'))?.filename, 'c.osz')
  assert.equal((await source.meta.get('c'))?.id, 'c')
  assert.equal(await source.kind('lib'), 'library')
  assert.equal(await source.kind('c'), 'cache')
  assert.equal(await source.kind('none'), null)
  assert.equal(await source.metaOf('none'), undefined)
})
