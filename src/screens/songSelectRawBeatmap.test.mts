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
