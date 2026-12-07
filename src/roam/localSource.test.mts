// #199 漫游的本地谱面来源（`localSource.ts`）：库的索引 → 候选集合，三档来源怎么合，换档时列表留哪些卡，排序时谁垫底。全是合成夹具。
import test from 'node:test'
import assert from 'node:assert/strict'
import { cardFitsSource, combineRoamSources, createSourcedPool, localRoamSets, spentSetIdsFor, type LocalDifficultyMeta } from './localSource.ts'
import type { CandidatePool, WaterResult } from './pool.ts'
import { eligible } from './filter.ts'
import { rankCandidates, seededRandom } from './rank.ts'
import { EMPTY_PROFILE } from './profile.ts'
import { filters, set } from './fixtures.mts'
import type { RoamCard, RoamSet, RoamSource } from './types.ts'

const meta = (over: Partial<LocalDifficultyMeta> = {}): LocalDifficultyMeta => ({
  beatmapId: 7001,
  beatmapSetId: 700,
  mode: 'osu',
  version: 'Hard',
  title: 'Local Song',
  titleUnicode: 'Local Song',
  artist: 'Local Artist',
  artistUnicode: 'Local Artist',
  creator: 'Local Mapper',
  tags: ['stream', 'practice'],
  starRating: 4.2,
  lengthMs: 95_000,
  bpmMin: 160,
  bpmMax: 180,
  cs: 4,
  ar: 9,
  od: 8,
  hp: 6,
  hasVideo: false,
  beatmapMd5: 'local-md5-7001',
  ...over,
})

test('库的索引 → 候选集合：按在线集合号认，带星级、时长、标签、难度号与 md5；没有在线状态与年份（标 local），封面、试听地址为空（不联网）', () => {
  const [s] = localRoamSets([{ sets: [meta(), meta({ beatmapId: 7002, version: 'Insane', starRating: 5.6, beatmapMd5: 'local-md5-7002' })] }])
  assert.ok(s)
  assert.equal(s.setId, 700)
  assert.equal(s.local, true)
  assert.equal(s.year, null)
  assert.equal(s.coverUrl, '')
  assert.equal(s.previewUrl, '')
  assert.deepEqual(s.tags, ['stream', 'practice'])
  assert.deepEqual(
    s.difficulties.map((d) => [d.beatmapId, d.version, d.stars, d.lengthSec, d.md5]),
    [
      [7001, 'Hard', 4.2, 95, 'local-md5-7001'],
      [7002, 'Insane', 5.6, 95, 'local-md5-7002'],
    ],
  )
})

test('没提交过的自制谱（集合号 / 难度号不是正数）不进漫游；同一个在线集合在库里有两份只取先出现的', () => {
  const sets = localRoamSets([
    { sets: [meta({ beatmapSetId: -1, beatmapId: -1 })] },
    { sets: [meta({ beatmapId: -1 }), meta({ beatmapId: 7003 })] },
    { sets: [meta({ beatmapId: 7009, title: 'Duplicate' })] },
  ])
  assert.deepEqual(sets.map((s) => [s.setId, s.difficulties.map((d) => d.beatmapId), s.title]), [[700, [7003], 'Local Song']])
})

test('mania：键数取索引里的键数；长条占比落到圆圈 / 滑条数上，`lnRatio` 读回来就是库里的百分比；其余模式两个数都是 0', () => {
  const [m] = localRoamSets([{ sets: [meta({ mode: 'mania', keyCount: 7, longNotePercent: 37.5 })] }])
  const d = m!.difficulties[0]!
  assert.equal(d.keys, 7)
  assert.equal(d.sliders / (d.circles + d.sliders), 0.375)
  const [o] = localRoamSets([{ sets: [meta()] }])
  assert.deepEqual([o!.difficulties[0]!.circles, o!.difficulties[0]!.sliders, o!.difficulties[0]!.keys], [0, 0, 0])
})

test('过滤：本地集合不看年份与状态（本地没有），星级、时长、标签、模式照常筛', () => {
  const [local] = localRoamSets([{ sets: [meta()] }])
  const d = local!.difficulties[0]!
  const f = filters({ stars: [4, 5], category: 'loved', years: [2020, 2021] })
  assert.equal(eligible(local!, d, f), true, '类别、年份对本地集合不生效')
  assert.equal(eligible(local!, d, filters({ stars: [4.5, 5] })), false, '星级照筛')
  assert.equal(eligible(local!, d, filters({ lengthSec: [100, null] })), false, '时长照筛')
  assert.equal(eligible(local!, d, filters({ includeTags: ['jump'] })), false, '包含标签照筛')
  assert.equal(eligible(local!, d, filters({ excludeTags: ['practice'] })), false, '排除标签照筛')
  assert.equal(eligible(local!, d, filters({ mode: 'taiko' })), false, '模式照筛')
  const online = set({ year: 2015, status: 'loved', difficulties: [d] })
  assert.equal(eligible(online, d, f), false, '在线集合的年份仍然筛')
})

test('三档来源怎么合：在线只要镜像的；仅本地只要库的；混合是镜像的加上镜像里没有的库集合（同号留镜像那份）', () => {
  const online = [set({ setId: 1 }), set({ setId: 700 })]
  const local = localRoamSets([{ sets: [meta()] }, { sets: [meta({ beatmapSetId: 701, beatmapId: 7101 })] }])
  assert.deepEqual(combineRoamSources(online, local, 'online').map((s) => s.setId), [1, 700])
  assert.deepEqual(combineRoamSources(online, local, 'local').map((s) => [s.setId, s.local]), [[700, true], [701, true]])
  assert.deepEqual(combineRoamSources(online, local, 'mixed').map((s) => [s.setId, s.local ?? false]), [[1, false], [700, false], [701, true]])
})

test('排序：在线档库里已有的垫底（现状）；混合与仅本地不垫底，本地集合与在线的一样按分数排', () => {
  const local = localRoamSets([{ sets: [meta({ starRating: 4 })] }])
  const online = [set({ setId: 1, difficulties: [{ ...local[0]!.difficulties[0]!, beatmapId: 11, stars: 4.4 }] })]
  const ids = new Set([700])
  const rank = (source: 'online' | 'mixed') =>
    rankCandidates(combineRoamSources(online, local, source === 'online' ? 'mixed' : source), {
      filters: filters({ stars: [3.5, 4.5], exploration: 0 }),
      profile: EMPTY_PROFILE,
      excludeSetIds: new Set(),
      spentSetIds: spentSetIdsFor(source, ids),
      random: seededRandom(1),
    }).map((c: RoamCard) => [c.set.setId, c.tier])
  assert.deepEqual(rank('online'), [[1, 'fresh'], [700, 'spent']])
  assert.deepEqual(rank('mixed'), [[700, 'fresh'], [1, 'fresh']], '星级更贴合的本地集合排前面')
  assert.equal(spentSetIdsFor('local', ids).size, 0)
})

test('换档时列表留哪些卡：仅本地只留库里有的；在线不留本地转出来的卡；混合都留', () => {
  const [localSet] = localRoamSets([{ sets: [meta()] }])
  const localCard = { set: localSet!, diff: localSet!.difficulties[0]! } as RoamCard
  const onlineInLibrary = { set: set({ setId: 700 }), diff: localSet!.difficulties[0]! } as RoamCard
  const onlineOnly = { set: set({ setId: 2 }), diff: localSet!.difficulties[0]! } as RoamCard
  const inLibrary = (id: number): boolean => id === 700
  assert.deepEqual([localCard, onlineInLibrary, onlineOnly].map((c) => cardFitsSource(c, 'local', inLibrary)), [true, true, false])
  assert.deepEqual([localCard, onlineInLibrary, onlineOnly].map((c) => cardFitsSource(c, 'online', inLibrary)), [false, true, true])
  assert.deepEqual([localCard, onlineInLibrary, onlineOnly].map((c) => cardFitsSource(c, 'mixed', inLibrary)), [true, true, true])
})

// ---- 按来源档给候选的池（`createSourcedPool`）：仅本地不碰镜像；换到仅本地时在途的镜像补给中止，这一轮按本地的结果收尾 ----------------

function sourcedWorld(source: RoamSource) {
  const w = {
    source,
    rawCalls: 0,
    loads: 0,
    fresh: 0,
    rearms: 0,
    rawSets: [set({ setId: 1 })] as RoamSet[],
    local: localRoamSets([{ sets: [meta()] }]),
    loadError: null as Error | null,
    /** 在途的镜像补给：收到的信号与手动结束它的开关。 */
    inflight: null as null | { signal: AbortSignal | undefined; finish: (r: WaterResult) => void },
  }
  const raw: CandidatePool = {
    ensureWater(signal) {
      w.rawCalls += 1
      return new Promise<WaterResult>((resolve, reject) => {
        w.inflight = { signal, finish: resolve }
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    },
    sets: () => w.rawSets,
    pagesUsed: () => 0,
    rearm: () => void (w.rearms += 1),
  }
  const pool = createSourcedPool({
    raw,
    source: () => w.source,
    loadLocal: async () => {
      w.loads += 1
      if (w.loadError) throw w.loadError
      return w.local
    },
    freshQualified: () => w.fresh,
    waterLevel: () => 2,
  })
  return { w, pool }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

test('仅本地：不向镜像要水，读库；水位按库里达标的数算（够了 full，不够 exhausted）；候选只有库的', async () => {
  const { w, pool } = sourcedWorld('local')
  assert.equal(await pool.ensureWater(), 'exhausted')
  w.fresh = 2
  assert.equal(await pool.ensureWater(), 'full')
  assert.equal(w.rawCalls, 0)
  assert.equal(w.loads, 2, '每次补水重读库（库可能刚导入了新谱面）')
  assert.deepEqual(pool.sets().map((s) => s.setId), [700])
})

test('在线：只向镜像要水，不读库；候选只有镜像的（现状）', async () => {
  const { w, pool } = sourcedWorld('online')
  const p = pool.ensureWater()
  await flush()
  w.inflight!.finish('full')
  assert.equal(await p, 'full')
  assert.equal(w.loads, 0)
  assert.deepEqual(pool.sets().map((s) => s.setId), [1])
})

test('混合：先读库再向镜像要水，候选是两边合起来', async () => {
  const { w, pool } = sourcedWorld('mixed')
  const p = pool.ensureWater()
  await flush()
  assert.deepEqual(pool.sets().map((s) => s.setId), [1, 700], '镜像在翻页时，库的已经在候选里')
  w.inflight!.finish('exhausted')
  assert.equal(await p, 'exhausted')
  assert.equal(w.rawCalls, 1)
})

test('镜像补给在途时换到仅本地：补给的信号中止（不再翻页、不再发请求），这一轮不抛错，按本地的结果收尾、候选换成库的', async () => {
  const { w, pool } = sourcedWorld('online')
  const p = pool.ensureWater()
  await flush()
  const supply = w.inflight!.signal!
  w.source = 'local'
  w.fresh = 3
  pool.sourceChanged('local')
  assert.equal(supply.aborted, true)
  assert.equal(await p, 'full')
  assert.equal(w.rearms, 1, '换档清掉放弃冷却')
  assert.deepEqual(pool.sets().map((s) => s.setId), [700])
})

test('换到混合或在线不打断在途的补给；在途那一轮收尾时已是混合，库的也读进来', async () => {
  const { w, pool } = sourcedWorld('online')
  const p = pool.ensureWater()
  await flush()
  w.source = 'mixed'
  pool.sourceChanged('mixed')
  assert.equal(w.inflight!.signal!.aborted, false)
  w.inflight!.finish('full')
  assert.equal(await p, 'full')
  assert.deepEqual(pool.sets().map((s) => s.setId), [1, 700])
})

test('调用方自己的中止（离开漫游时联网闸门关上）照旧抛出，不被当成换档', async () => {
  const { w, pool } = sourcedWorld('online')
  const gate = new AbortController()
  const p = pool.ensureWater(gate.signal)
  await flush()
  gate.abort()
  await assert.rejects(p, { name: 'AbortError' })
  assert.equal(w.loads, 0)
})

test('读库失败：补水失败抛出（漫游台显示出错、重试），不吞', async () => {
  const { w, pool } = sourcedWorld('local')
  w.loadError = new Error('idb broke')
  await assert.rejects(pool.ensureWater(), /idb broke/)
})
