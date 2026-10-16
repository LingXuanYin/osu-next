/**
 * 43i：`RawBeatmapLoader` 的两条保命性质的行为测试——它比 `songSelectStarRating.ts` 更贵一步
 * （一次 IndexedDB 读 + 解压 + 解析），却在 43i 的端到端里只被间接走过（12 条用例没有一条数读取次数），
 * 所以性质由本文件钉住：**同一难度的在途读取只发一次**、**结果在会话内常驻**。
 *
 * 与 `songSelectStarRating.test.mts` 同一个约定：依赖注入 + 自造夹具，不碰真实 IndexedDB。
 * `store` 是自己搭的最小 `KvStore` 假实现（与 `library.test.mts` 的内存版同类，但这里要数读取次数，
 * 所以带计数器）；归档用 `fflate.zipSync` 现造，MIT，不依赖任何真实社区谱面。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { RawBeatmapLoader } from './songSelectRawBeatmap.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { StoredBeatmapSet } from '../storage/library.ts'

const encoder = new TextEncoder()

/** 最小可解析难度——字段够 `parseBeatmap` 产出一个非 null 的谱面即可。 */
function osuFile(version: string): Uint8Array {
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
      '[TimingPoints]',
      '0,500,4,2,0,50,1,0',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '200,100,1500,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )
}

function archiveOf(files: Record<string, Uint8Array>): ArrayBuffer {
  return zipSync(files).buffer as ArrayBuffer
}

/** 数 `get` 次数的内存 store——"只读一次"这条性质唯一的判据。 */
function countingStore(data: ArrayBuffer | undefined): KvStore<StoredBeatmapSet> & { readonly reads: number } {
  let reads = 0
  return {
    get: async () => {
      reads += 1
      // 每次返回新的 `data` 引用：缓存若按对象身份而不是按我们给的键工作，下面的用例会看出差别。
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

test('同一难度的两个并发请求：只读一次 store、只解析一次，两边拿到同一个对象', async () => {
  const data = archiveOf({ 'a.osu': osuFile('Normal') })
  const store = countingStore(data)
  const loader = new RawBeatmapLoader({ store })

  const [first, second] = await Promise.all([loader.get('set-1', 'hash-1', 'a.osu'), loader.get('set-1', 'hash-1', 'a.osu')])

  assert.equal(store.reads, 1)
  assert.equal(loader.loads.value, 1)
  assert.ok(first)
  assert.equal(first, second, '两个并发调用方必须拿到同一个对象，而不是各解析一份')
})

test('解析过之后再取：命中会话缓存，不再读 store、不再解析', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const loader = new RawBeatmapLoader({ store })

  const first = await loader.get('set-1', 'hash-1', 'a.osu')
  const second = await loader.get('set-1', 'hash-1', 'a.osu')

  assert.equal(store.reads, 1)
  assert.equal(loader.loads.value, 1)
  assert.equal(first, second)
})

test('同一份归档的不同难度：各自读一次、各自缓存（归档字节相同，但不共用解析结果）', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal'), 'b.osu': osuFile('Hard') }))
  const loader = new RawBeatmapLoader({ store })

  const a = await loader.get('set-1', 'hash-1', 'a.osu')
  const b = await loader.get('set-1', 'hash-1', 'b.osu')
  const a2 = await loader.get('set-1', 'hash-1', 'a.osu')

  assert.equal(store.reads, 2, '两个难度各读一次；第三次命中缓存')
  assert.equal(loader.loads.value, 2)
  assert.notEqual(a, b)
  assert.equal(a, a2)
})

test('内容身份变了（重导入）：键变、重新读，不会复用旧身份下的解析结果', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const loader = new RawBeatmapLoader({ store })

  const before = await loader.get('set-1', 'hash-1', 'a.osu')
  const after = await loader.get('set-2', 'hash-2', 'a.osu')

  assert.equal(store.reads, 2)
  assert.equal(loader.loads.value, 2)
  assert.notEqual(before, after, '内容身份是缓存键的一部分，换身份必须换结果')
})

test('归档缺失（store 返回 undefined）：返回 null、不抛错、也不进缓存（下次仍然真的重试）', async () => {
  const store = countingStore(undefined)
  const loader = new RawBeatmapLoader({ store })

  assert.equal(await loader.get('set-1', 'hash-1', 'a.osu'), null)
  assert.equal(await loader.get('set-1', 'hash-1', 'a.osu'), null)
  assert.equal(store.reads, 2, 'null 不进缓存——归档可能在别处被补上，第一次的 null 不该粘住')
})

test('难度不在归档里（parse 返回 null）：同样返回 null 且不进缓存', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const loader = new RawBeatmapLoader({ store })

  assert.equal(await loader.get('set-1', 'hash-1', 'missing.osu'), null)
  assert.equal(await loader.get('set-1', 'hash-1', 'missing.osu'), null)
  assert.equal(store.reads, 2)
})

test('解析成功时至少让出一次主线程（注入的 yield 被调用）', async () => {
  let yields = 0
  const loader = new RawBeatmapLoader({
    store: countingStore(archiveOf({ 'a.osu': osuFile('Normal') })),
    yieldToEventLoop: async () => {
      yields += 1
      await new Promise<void>((resolve) => setImmediate(resolve))
    },
  })

  await loader.get('set-1', 'hash-1', 'a.osu')

  assert.ok(yields >= 1, `解析前必须让出主线程，实际让出 ${yields} 次`)
})

test('归档缺失时不调用 yield——没有解析要做，不必假装让出', async () => {
  let yields = 0
  const loader = new RawBeatmapLoader({
    store: countingStore(undefined),
    yieldToEventLoop: async () => {
      yields += 1
    },
  })

  await loader.get('set-1', 'hash-1', 'a.osu')

  assert.equal(yields, 0)
})

test('forget(contentHash)：只丢那个身份下的缓存，别的身份的解析结果留着', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const loader = new RawBeatmapLoader({ store })

  await loader.get('set-1', 'hash-1', 'a.osu')
  await loader.get('set-2', 'hash-2', 'a.osu')
  loader.forget('hash-1')

  await loader.get('set-2', 'hash-2', 'a.osu') // 命中，不读
  assert.equal(store.reads, 2)

  await loader.get('set-1', 'hash-1', 'a.osu') // 已丢，重读
  assert.equal(store.reads, 3)
})

test('forget 前缀不误伤：`hash-1` 不匹配 `hash-10|a.osu`', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const loader = new RawBeatmapLoader({ store })

  await loader.get('set-10', 'hash-10', 'a.osu')
  loader.forget('hash-1')

  await loader.get('set-10', 'hash-10', 'a.osu')
  assert.equal(store.reads, 1, '分隔符把身份隔开了，hash-1 不该连 hash-10 一起丢')
})

// ---- D162：`forget` 之后在途读取不再写回缓存 ---------------------------------------------------
//
// `get` 里有一段 `await`（读 store、让出主线程、解压解析）。集合在这段时间里被删除 / 被替换时，
// 旧实现会在解析完成那一刻无条件 `resolved.set`，把 `forget` 撤销。下面几条用**可控的** `yieldToEventLoop` /
// store 把读取卡在 await 上，其间 `forget`，放行后检查缓存——不靠挂钟、不靠赛跑。

/** 一道手动放行的闸：`wait()` 挂起，`open()` 放行；`reached` 在有人开始等的那一刻兑现（让测试知道读取已经停在这里）。 */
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

test('D162：读取停在「让出主线程」时 forget——放行后调用方仍拿到解析结果，但该身份不在缓存里', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const parked = gate()
  const loader = new RawBeatmapLoader({ store, yieldToEventLoop: parked.wait })

  const pending = loader.get('set-1', 'hash-1', 'a.osu')
  await parked.reached // 读取此刻停在 `await this.yield()` 上：store 已读完，解析还没开始
  assert.equal(loader.cachedCount('hash-1'), 0)

  loader.forget('hash-1')
  parked.open()
  const beatmap = await pending

  assert.ok(beatmap, '在途读取的调用方不该因为 forget 拿不到结果')
  assert.equal(loader.cachedCount('hash-1'), 0, 'forget 之后在途读取完工，不得把已失效的身份写回缓存（旧实现会写回，forget 被撤销）')
  assert.deepEqual(loader.cachedContentHashes(), [])

  // 缓存里确实没有：再取一次要真的重读。
  await loader.get('set-1', 'hash-1', 'a.osu')
  assert.equal(store.reads, 2)
})

test('D162：读取停在「读 store」时 forget——同样不写回（代次在读取开始时记下，不是读完 store 之后）', async () => {
  const storeGate = gate()
  const data = archiveOf({ 'a.osu': osuFile('Normal') })
  let reads = 0
  const store: KvStore<StoredBeatmapSet> = {
    get: async () => {
      reads += 1
      await storeGate.wait()
      return { id: 'set-1', addedAt: 0, filename: 'a.osz', data }
    },
    set: async () => {},
    del: async () => {},
    keys: async () => [],
    values: async () => [],
  }
  const loader = new RawBeatmapLoader({ store, yieldToEventLoop: async () => {} })

  const pending = loader.get('set-1', 'hash-1', 'a.osu')
  await storeGate.reached
  loader.forget('hash-1')
  storeGate.open()
  const beatmap = await pending

  assert.ok(beatmap)
  assert.equal(loader.cachedCount('hash-1'), 0)
  assert.equal(reads, 1)
})

test('D162：forget 之后再取同一个键——不并进旧的在途读取；旧读取完工也不会把新的在途读取从表里摘掉', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const gates: Array<() => void> = []
  const loader = new RawBeatmapLoader({
    store,
    yieldToEventLoop: () => new Promise<void>((resolve) => gates.push(resolve)),
  })

  const stale = loader.get('set-1', 'hash-1', 'a.osu')
  await new Promise<void>((resolve) => setImmediate(resolve)) // 让 stale 走到它的 yield
  assert.equal(gates.length, 1)

  loader.forget('hash-1')
  const fresh = loader.get('set-1', 'hash-1', 'a.osu')
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(loader.loads.value, 2, 'forget 之后的请求要重新发起读取，不能并进 forget 之前的那个')
  assert.equal(gates.length, 2)

  gates[0]() // 旧读取完工
  const staleResult = await stale
  assert.ok(staleResult)
  assert.equal(loader.cachedCount('hash-1'), 0, '旧读取不写回')

  // 旧读取的 finally 不能把新读取的在途记录删掉：此刻再来一个请求应当并进 `fresh`，不再发起第三次读取。
  const joined = loader.get('set-1', 'hash-1', 'a.osu')
  assert.equal(loader.loads.value, 2)

  gates[1]() // 新读取完工
  const [freshResult, joinedResult] = await Promise.all([fresh, joined])
  assert.ok(freshResult)
  assert.equal(joinedResult, freshResult, '并进在途读取的调用方拿到同一个对象')
  assert.equal(loader.cachedCount('hash-1'), 1, 'forget 之后才开始的读取正常落缓存')
})

test('D162：forget 只作废那个身份的在途读取——别的身份在飞的读取照常落缓存', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal') }))
  const parked = gate()
  const loader = new RawBeatmapLoader({ store, yieldToEventLoop: parked.wait })

  const pending = loader.get('set-2', 'hash-2', 'a.osu')
  await parked.reached
  loader.forget('hash-1')
  parked.open()
  await pending

  assert.equal(loader.cachedCount('hash-2'), 1)
  assert.deepEqual(loader.cachedContentHashes(), ['hash-2'])
})

test('cachedCount / cachedContentHashes 只数、不暴露内容：按身份前缀计数，`hash-1` 不误数 `hash-10`', async () => {
  const store = countingStore(archiveOf({ 'a.osu': osuFile('Normal'), 'b.osu': osuFile('Hard') }))
  const loader = new RawBeatmapLoader({ store })

  await loader.get('set-1', 'hash-1', 'a.osu')
  await loader.get('set-1', 'hash-1', 'b.osu')
  await loader.get('set-10', 'hash-10', 'a.osu')

  assert.equal(loader.cachedCount('hash-1'), 2)
  assert.equal(loader.cachedCount('hash-10'), 1)
  assert.equal(loader.cachedCount('hash-nope'), 0)
  assert.deepEqual(loader.cachedContentHashes().sort(), ['hash-1', 'hash-10'])
})
