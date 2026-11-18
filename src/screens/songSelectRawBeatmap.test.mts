/**
 * 43i / 250：`RawBeatmapLoader`——选歌页按难度算属性，谱面对象不进主线程（250）。
 *
 * 钉住的性质：数值与直接解析计算相同；解析过的难度换 mods 只发键（不再读 store、不再发字节）；算的一侧丢了解析结果时带字节重发；
 * 归档缺失 / 难度不在归档里时 reject 且不记账；D162 的 `forget`（在途请求不留、不记账，只作废那个身份）。
 *
 * 依赖注入 + 自造夹具，不碰真实 IndexedDB 与 Worker：`store` 是带读取计数的内存假实现，算的一侧注入一份真的 `ArchiveBeatmapCache`
 * （就是 Worker 里跑的那段代码），外面包一层记录每次请求带没带字节。归档用 `fflate.zipSync` 现造，MIT，不依赖任何真实社区谱面。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { RawBeatmapLoader, type ArchiveDifficultyRef } from './songSelectRawBeatmap.ts'
import { ArchiveBeatmapCache, type ArchiveDifficultyOutcome, type ArchiveDifficultyRequest } from '../difficulty/archiveDifficulty.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import { calculateOsuDifficulty } from '../difficulty/osu/calculator.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSet } from '../storage/library.ts'

const encoder = new TextEncoder()

/** 最小可解析难度；`spacing` 不同，星级就不同（用来区分「算的是哪一个难度」）。 */
function osuText(version: string, spacing = 500): string {
  return [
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
    '[TimingPoints]',
    '0,500,4,2,0,50,1,0',
    '',
    '[HitObjects]',
    ...Array.from({ length: 12 }, (_, i) => `${100 + (i % 3) * 150},${100 + (i % 2) * 120},${1000 + i * spacing},1,0,0:0:0:0:`),
    '',
  ].join('\n')
}

const NORMAL = osuText('Normal', 500)
const HARD = osuText('Hard', 180)

function archiveOf(files: Record<string, string>): ArrayBuffer {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, encoder.encode(text)]))).buffer as ArrayBuffer
}

/** 数 `get` 次数的内存 store。 */
function countingStore(data: ArrayBuffer | undefined): KvStore<StoredBeatmapSet> & { readonly reads: number } {
  let reads = 0
  return {
    get: async () => {
      reads += 1
      return data === undefined ? undefined : { id: 'set-1', addedAt: 0, filename: 'a.osz', data }
    },
    set: async () => {},
    del: async () => {},
    keys: async () => [],
    values: async () => [],
    get reads() {
      return reads
    },
  }
}

/** 算的一侧：真的 `ArchiveBeatmapCache`，记录每次请求带没带字节；`reset()` 模拟 Worker 重建（解析结果全丢）。 */
function parser(): {
  calculate: (request: ArchiveDifficultyRequest) => Promise<ArchiveDifficultyOutcome>
  forgetParsed: (prefix: string) => void
  readonly requests: Array<{ key: string; withBytes: boolean; retain: boolean }>
  readonly cache: ArchiveBeatmapCache
  reset(): void
} {
  let cache = new ArchiveBeatmapCache()
  const requests: Array<{ key: string; withBytes: boolean; retain: boolean }> = []
  return {
    calculate: (request) => {
      requests.push({ key: request.key, withBytes: request.archive !== null, retain: request.retain })
      return cache.calculate(request)
    },
    forgetParsed: (prefix) => cache.forget(prefix),
    requests,
    get cache() {
      return cache
    },
    reset() {
      cache = new ArchiveBeatmapCache()
    },
  }
}

const ref = (contentHash: string, difficultyFilename: string, setId = 'set-1'): ArchiveDifficultyRef => ({ setId, contentHash, difficultyFilename, metadata: { version: difficultyFilename } })

async function expectedStars(text: string, mods: readonly string[]): Promise<number> {
  return (await calculateOsuDifficulty(parseBeatmap(text), mods)).starRating
}

test('星级等于直接解析计算的值；集内两个难度各算各的', async () => {
  const side = parser()
  const loader = new RawBeatmapLoader({ store: countingStore(archiveOf({ 'a.osu': NORMAL, 'b.osu': HARD })), ...side })

  const a = await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  const b = await loader.starRating(ref('hash-1', 'b.osu'), 'osu', ['DT'])

  assert.equal(a, await expectedStars(NORMAL, []))
  assert.equal(b, await expectedStars(HARD, ['DT']))
  assert.notEqual(a, b)
})

test('解析过之后换 mods：只发键，不再读 store、不再发字节', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  const hr = await loader.starRating(ref('hash-1', 'a.osu'), 'osu', ['HR'])

  assert.equal(hr, await expectedStars(NORMAL, ['HR']))
  assert.equal(store.reads, 1)
  assert.equal(loader.loads.value, 1)
  assert.deepEqual(
    side.requests.map((r) => r.withBytes),
    [true, false],
  )
  assert.equal(side.cache.size, 1)
})

test('算的一侧丢了解析结果（Worker 重建过）：只发键回 not-cached ⇒ 读 store 带字节重发，结果照样正确', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  side.reset()
  const dt = await loader.starRating(ref('hash-1', 'a.osu'), 'osu', ['DT'])

  assert.equal(dt, await expectedStars(NORMAL, ['DT']))
  assert.deepEqual(
    side.requests.map((r) => r.withBytes),
    [true, false, true],
  )
  assert.equal(store.reads, 2)
  assert.equal(loader.cachedCount('hash-1'), 1)
})

test('内容身份变了（重导入）：键变、重新读，不复用旧身份的解析结果', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const loader = new RawBeatmapLoader({ store, ...parser() })

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  await loader.starRating(ref('hash-2', 'a.osu', 'set-2'), 'osu', [])

  assert.equal(store.reads, 2)
})

test('归档缺失（store 返回 undefined）：reject、不记账（下次仍然真的重试）', async () => {
  const store = countingStore(undefined)
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await assert.rejects(loader.starRating(ref('hash-1', 'a.osu'), 'osu', []))
  await assert.rejects(loader.starRating(ref('hash-1', 'a.osu'), 'osu', []))
  assert.equal(store.reads, 2)
  assert.equal(side.requests.length, 0, '没有字节可发')
  assert.equal(loader.cachedCount('hash-1'), 0)
})

test('难度不在归档里：reject、两边都不留', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await assert.rejects(loader.starRating(ref('hash-1', 'missing.osu'), 'osu', []))
  await assert.rejects(loader.starRating(ref('hash-1', 'missing.osu'), 'osu', []))
  assert.equal(store.reads, 2)
  assert.equal(loader.cachedCount('hash-1'), 0)
  assert.equal(side.cache.size, 0)
})

test('forget(contentHash)：只丢那个身份（这边的账与算的一侧的解析结果），别的身份留着', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  await loader.starRating(ref('hash-2', 'a.osu', 'set-2'), 'osu', [])
  loader.forget('hash-1')
  assert.equal(side.cache.size, 1, '算的一侧只剩 hash-2')

  await loader.starRating(ref('hash-2', 'a.osu', 'set-2'), 'osu', ['HR']) // 只发键，不读
  assert.equal(store.reads, 2)

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', ['HR']) // 已丢，重读
  assert.equal(store.reads, 3)
})

test('forget 前缀不误伤：`hash-1` 不匹配 `hash-10|a.osu`', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  await loader.starRating(ref('hash-10', 'a.osu', 'set-10'), 'osu', [])
  loader.forget('hash-1')

  await loader.starRating(ref('hash-10', 'a.osu', 'set-10'), 'osu', ['HR'])
  assert.equal(store.reads, 1, '分隔符把身份隔开了，hash-1 不该连 hash-10 一起丢')
  assert.equal(side.cache.size, 1)
})

// ---- D162：`forget` 之后在途请求不留、不记账 ---------------------------------------------------
//
// `attributes` 里有两段 `await`（读 store、等计算）。集合在这段时间里被删除 / 被替换时，旧实现会在完工那一刻无条件落缓存，
// 把 `forget` 撤销。下面用**可控的** store / 计算把请求卡在 await 上，其间 `forget`，放行后检查两边——不靠挂钟、不靠赛跑。

/** 一道手动放行的闸：`wait()` 挂起，`open()` 放行；`reached` 在有人开始等的那一刻兑现。 */
function gate(): { wait: () => Promise<void>; open: () => void; reached: Promise<void> } {
  let open!: () => void
  let reachedResolve!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  const reached = new Promise<void>((resolve) => {
    reachedResolve = resolve
  })
  return {
    wait: () => {
      reachedResolve()
      return opened
    },
    open,
    reached,
  }
}

test('D162：请求停在「读 store」时 forget——调用方照常拿到值，但请算的一侧不留（retain: false），这边也不记账', async () => {
  const storeGate = gate()
  const data = archiveOf({ 'a.osu': NORMAL })
  const store: KvStore<StoredBeatmapSet> = {
    get: async () => {
      await storeGate.wait()
      return { id: 'set-1', addedAt: 0, filename: 'a.osz', data }
    },
    set: async () => {},
    del: async () => {},
    keys: async () => [],
    values: async () => [],
  }
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  const pending = loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  await storeGate.reached
  loader.forget('hash-1')
  storeGate.open()

  assert.equal(await pending, await expectedStars(NORMAL, []))
  assert.deepEqual(side.requests, [{ key: 'hash-1|a.osu', withBytes: true, retain: false }])
  assert.equal(side.cache.size, 0, '算的一侧不得留下已失效身份的解析结果')
  assert.equal(loader.cachedCount('hash-1'), 0)
  assert.deepEqual(loader.cachedContentHashes(), [])
})

test('D162：请求已经发出、停在「等计算」时 forget——算的一侧先留后忘，这边不记账；之后再来要重新带字节', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL }))
  const computeGate = gate()
  const side = parser()
  const loader = new RawBeatmapLoader({
    store,
    calculate: (request) => {
      // 与 Worker 同序：同步段（查缓存、解析、落缓存）立即做完，结果卡在闸后面才交回。
      const result = side.calculate(request)
      return computeGate.wait().then(() => result)
    },
    forgetParsed: side.forgetParsed,
  })

  const pending = loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  await computeGate.reached
  assert.equal(side.cache.size, 1, '前提：请求的同步段已经把解析结果留下了')
  loader.forget('hash-1')
  assert.equal(side.cache.size, 0)
  computeGate.open()
  await pending

  assert.equal(loader.cachedCount('hash-1'), 0, '结果回来时代次已变：不记账（否则下次只发键，而对方已经丢了）')
  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', ['HR'])
  assert.deepEqual(
    side.requests.map((r) => r.withBytes),
    [true, true],
  )
})

test('D162：forget 只作废那个身份——别的身份在飞的请求照常留、照常记账', async () => {
  const storeGate = gate()
  const data = archiveOf({ 'a.osu': NORMAL })
  const store: KvStore<StoredBeatmapSet> = {
    get: async () => {
      await storeGate.wait()
      return { id: 'set-2', addedAt: 0, filename: 'a.osz', data }
    },
    set: async () => {},
    del: async () => {},
    keys: async () => [],
    values: async () => [],
  }
  const side = parser()
  const loader = new RawBeatmapLoader({ store, ...side })

  const pending = loader.starRating(ref('hash-2', 'a.osu', 'set-2'), 'osu', [])
  await storeGate.reached
  loader.forget('hash-1')
  storeGate.open()
  await pending

  assert.equal(loader.cachedCount('hash-2'), 1)
  assert.deepEqual(loader.cachedContentHashes(), ['hash-2'])
  assert.equal(side.cache.size, 1)
})

test('cachedCount / cachedContentHashes 只数、不暴露内容：按身份前缀计数，`hash-1` 不误数 `hash-10`', async () => {
  const store = countingStore(archiveOf({ 'a.osu': NORMAL, 'b.osu': HARD }))
  const loader = new RawBeatmapLoader({ store, ...parser() })

  await loader.starRating(ref('hash-1', 'a.osu'), 'osu', [])
  await loader.starRating(ref('hash-1', 'b.osu'), 'osu', [])
  await loader.starRating(ref('hash-10', 'a.osu', 'set-10'), 'osu', [])

  assert.equal(loader.cachedCount('hash-1'), 2)
  assert.equal(loader.cachedCount('hash-10'), 1)
  assert.equal(loader.cachedCount('hash-nope'), 0)
  assert.deepEqual(loader.cachedContentHashes().sort(), ['hash-1', 'hash-10'])
})
