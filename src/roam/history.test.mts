// 漫游历史：最近 200 条，同一难度再出现就移到最前（上游 ArchiveStore.cs 的 50 条改为 200 条）。存储是内存里的假实现。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoamHistory, ROAM_HISTORY_LIMIT, type RoamHistoryEntry, type RoamHistoryInput } from './history.ts'
import { memoryKv } from './fixtures.mts'

const entry = (beatmapId: number, at: number, over: Partial<RoamHistoryInput> = {}): RoamHistoryInput => ({
  beatmapId,
  setId: beatmapId * 10,
  md5: `md5-${beatmapId}`,
  title: 'T',
  artist: 'A',
  version: 'V',
  stars: 4,
  mode: 'osu',
  at,
  outcome: 'recommended',
  viaRoam: true,
  ...over,
})

test('上限 200 条（上游 50 条的 4 倍）', () => {
  assert.equal(ROAM_HISTORY_LIMIT, 200)
})

test('记录与列出：按时间新的在前；id 是在线难度号', async () => {
  const h = createRoamHistory(memoryKv<RoamHistoryEntry>())
  await h.record(entry(1, 100))
  await h.record(entry(2, 300))
  await h.record(entry(3, 200))
  assert.deepEqual((await h.list()).map((e) => [e.id, e.beatmapId]), [['2', 2], ['3', 3], ['1', 1]])
})

test('同一难度再出现：替换旧记录并移到最前（结果以最新为准）；漫游下载过的标记不会被后来的记录冲掉', async () => {
  const h = createRoamHistory(memoryKv<RoamHistoryEntry>())
  await h.record(entry(1, 100, { outcome: 'recommended', viaRoam: true }))
  await h.record(entry(2, 200))
  await h.record(entry(1, 300, { outcome: 'played', viaRoam: false, mods: ['HD'] }))
  const list = await h.list()
  assert.equal(list.length, 2)
  assert.deepEqual(list.map((e) => e.id), ['1', '2'])
  assert.equal(list[0]!.outcome, 'played')
  assert.equal(list[0]!.viaRoam, true)
  assert.deepEqual(list[0]!.mods, ['HD'])
})

test('超过上限：最旧的被删掉，库里只留最近的 limit 条', async () => {
  const kv = memoryKv<RoamHistoryEntry>()
  const h = createRoamHistory(kv, 3)
  for (let i = 1; i <= 5; i += 1) await h.record(entry(i, i * 100))
  assert.deepEqual((await h.list()).map((e) => e.beatmapId), [5, 4, 3])
  assert.deepEqual([...kv.map.keys()].sort(), ['3', '4', '5'])
})

test('clear：全部清掉', async () => {
  const kv = memoryKv<RoamHistoryEntry>()
  const h = createRoamHistory(kv)
  await h.record(entry(1, 1))
  await h.clear()
  assert.deepEqual(await h.list(), [])
  assert.equal(kv.map.size, 0)
})
