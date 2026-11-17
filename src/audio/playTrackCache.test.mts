// 49f：游玩屏重开复用解码与时间伸缩结果的缓存。接缝是缓存的公开方法（`decoded` / `stretched` / `release`）；解码与伸缩换成计数的假实现，
// 断言「第二次起不再调用」「什么时候不命中」。端到端（真实 `decodeAudioData`、真实 worker、重开经过过渡屏）在 `tests/49f-restart-track-cache.spec.ts`。

import test from 'node:test'
import assert from 'node:assert/strict'
import { PlayTrackCache, decodeForPlay } from './playTrackCache.ts'

interface Harness {
  cache: PlayTrackCache
  decodeCalls: ArrayBuffer[]
  stretchCalls: { track: AudioBuffer; tempo: number }[]
}

function harness(): Harness {
  const decodeCalls: ArrayBuffer[] = []
  const stretchCalls: { track: AudioBuffer; tempo: number }[] = []
  let serial = 0
  const cache = new PlayTrackCache({
    decode: async (_context, bytes) => {
      decodeCalls.push(bytes)
      return { id: `decoded-${++serial}` } as unknown as AudioBuffer
    },
    stretch: async (_context, track, tempo) => {
      stretchCalls.push({ track, tempo })
      return { id: `stretched-${++serial}`, tempo } as unknown as AudioBuffer
    },
  })
  return { cache, decodeCalls, stretchCalls }
}

const context = (): BaseAudioContext => ({}) as BaseAudioContext

test('decoded：同一份字节、同一个 context，第二次起不再解码，拿到的是同一个 buffer', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  const first = await cache.decoded(ctx, bytes)
  const second = await cache.decoded(ctx, bytes)
  assert.equal(second, first)
  assert.equal(decodeCalls.length, 1)
})

test('decoded：第一次还没解完时的并发调用共用同一次解码', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  const [a, b] = await Promise.all([cache.decoded(ctx, bytes), cache.decoded(ctx, bytes)])
  assert.equal(a, b)
  assert.equal(decodeCalls.length, 1)
})

test('decoded：字节身份不同（哪怕内容相同）就重新解码，而且只保留当前这一首——换回旧的那份也要重新解码', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const a = new ArrayBuffer(8)
  const b = new ArrayBuffer(8)
  const decodedA = await cache.decoded(ctx, a)
  const decodedB = await cache.decoded(ctx, b)
  assert.notEqual(decodedB, decodedA)
  assert.equal(decodeCalls.length, 2)
  const decodedAAgain = await cache.decoded(ctx, a)
  assert.notEqual(decodedAAgain, decodedA, '旧的那份已经被换掉了')
  assert.equal(decodeCalls.length, 3)
})

test('decoded：换了 AudioContext（采样率可能不同）就重新解码', async () => {
  const { cache, decodeCalls } = harness()
  const bytes = new ArrayBuffer(8)
  await cache.decoded(context(), bytes)
  await cache.decoded(context(), bytes)
  assert.equal(decodeCalls.length, 2)
})

test('stretched：同一份字节、同一个 tempo，第二次起不再伸缩，拿到同一个 buffer；伸缩的输入是解码缓存里的那个 buffer', async () => {
  const { cache, decodeCalls, stretchCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  const decoded = await cache.decoded(ctx, bytes)
  const first = await cache.stretched(ctx, bytes, 1.5)
  const second = await cache.stretched(ctx, bytes, 1.5)
  assert.equal(second, first)
  assert.equal(stretchCalls.length, 1)
  assert.equal(stretchCalls[0]!.track, decoded)
  assert.equal(stretchCalls[0]!.tempo, 1.5)
  assert.equal(decodeCalls.length, 1)
})

test('stretched：先调 stretched（还没调过 decoded）也只解码一次，之后的 decoded 命中', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  await cache.stretched(ctx, bytes, 0.75)
  await cache.decoded(ctx, bytes)
  assert.equal(decodeCalls.length, 1)
})

test('stretched：tempo 变了（DT 换 HT）不会命中旧的那份；解码结果同一首可以继续用；只保留当前 tempo——换回去也要重新伸缩', async () => {
  const { cache, decodeCalls, stretchCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  const dt = await cache.stretched(ctx, bytes, 1.5)
  const ht = await cache.stretched(ctx, bytes, 0.75)
  assert.notEqual(ht, dt)
  assert.deepEqual(stretchCalls.map((c) => c.tempo), [1.5, 0.75])
  assert.equal(decodeCalls.length, 1, '同一首的解码结果与 tempo 无关')
  const dtAgain = await cache.stretched(ctx, bytes, 1.5)
  assert.notEqual(dtAgain, dt)
  assert.deepEqual(stretchCalls.map((c) => c.tempo), [1.5, 0.75, 1.5])
})

test('stretched：换谱面（字节身份不同）连解码带伸缩都重做', async () => {
  const { cache, decodeCalls, stretchCalls } = harness()
  const ctx = context()
  await cache.stretched(ctx, new ArrayBuffer(8), 1.5)
  await cache.stretched(ctx, new ArrayBuffer(8), 1.5)
  assert.equal(decodeCalls.length, 2)
  assert.equal(stretchCalls.length, 2)
})

test('release：之后的 decoded / stretched 都重新做', async () => {
  const { cache, decodeCalls, stretchCalls } = harness()
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  await cache.stretched(ctx, bytes, 1.5)
  cache.release()
  await cache.stretched(ctx, bytes, 1.5)
  assert.equal(decodeCalls.length, 2)
  assert.equal(stretchCalls.length, 2)
})

test('release：释放时还在解码的那一次，晚到的结果不会回填进缓存', async () => {
  let resolveFirst: ((b: AudioBuffer) => void) | undefined
  let calls = 0
  const cache = new PlayTrackCache({
    decode: () => {
      calls += 1
      if (calls === 1) return new Promise<AudioBuffer>((resolve) => (resolveFirst = resolve))
      return Promise.resolve({ id: 'second' } as unknown as AudioBuffer)
    },
    stretch: async () => ({}) as AudioBuffer,
  })
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  const pending = cache.decoded(ctx, bytes)
  cache.release()
  resolveFirst!({ id: 'first' } as unknown as AudioBuffer)
  assert.deepEqual(await pending, { id: 'first' })
  const fresh = await cache.decoded(ctx, bytes)
  assert.deepEqual(fresh, { id: 'second' })
  assert.equal(calls, 2)
})

test('失败不缓存：解码拒绝一次之后，下一次调用重新解码', async () => {
  let calls = 0
  const cache = new PlayTrackCache({
    decode: async () => {
      calls += 1
      if (calls === 1) throw new Error('decode boom')
      return { id: 'ok' } as unknown as AudioBuffer
    },
    stretch: async () => ({}) as AudioBuffer,
  })
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  await assert.rejects(cache.decoded(ctx, bytes), /decode boom/)
  assert.deepEqual(await cache.decoded(ctx, bytes), { id: 'ok' })
  assert.equal(calls, 2)
})

test('失败不缓存：伸缩拒绝一次之后，下一次调用重新伸缩，解码结果仍然复用', async () => {
  let decodes = 0
  let stretches = 0
  const cache = new PlayTrackCache({
    decode: async () => {
      decodes += 1
      return { id: 'decoded' } as unknown as AudioBuffer
    },
    stretch: async () => {
      stretches += 1
      if (stretches === 1) throw new Error('worker boom')
      return { id: 'stretched' } as unknown as AudioBuffer
    },
  })
  const ctx = context()
  const bytes = new ArrayBuffer(8)
  await assert.rejects(cache.stretched(ctx, bytes, 1.5), /worker boom/)
  assert.deepEqual(await cache.stretched(ctx, bytes, 1.5), { id: 'stretched' })
  assert.equal(stretches, 2)
  assert.equal(decodes, 1)
})

test('decodeForPlay：交给 decodeAudioData 的是一份拷贝，原始字节不会被中和（重开时同一份字节还要再用）', async () => {
  const received: ArrayBuffer[] = []
  const fakeContext = {
    decodeAudioData: (data: ArrayBuffer): Promise<AudioBuffer> => {
      received.push(data)
      structuredClone(data, { transfer: [data] }) // 真实的 `decodeAudioData` 会让传入的 ArrayBuffer 失效（detached）
      return Promise.resolve({ id: 'decoded' } as unknown as AudioBuffer)
    },
  } as unknown as BaseAudioContext
  const bytes = new Uint8Array([1, 2, 3, 4]).buffer
  await decodeForPlay(fakeContext, bytes)
  assert.notEqual(received[0], bytes)
  assert.equal(bytes.byteLength, 4, '原始字节没有被中和')
  await decodeForPlay(fakeContext, bytes)
  assert.equal(received.length, 2)
})

// 105：结算页「重试」每次从归档重新切一份字节（对象身份必变），缓存要按调用方给的稳定键（归档对象 + 音频文件名）认，不按字节对象认。
// 键缺省时仍按字节身份（上面各条）。
const key = (source: object, name = 'audio.mp3') => ({ source, name })

test('105 稳定键：同一键、字节是内容相同的另一份对象，decoded 命中缓存，不再解码', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const archive = {}
  const first = await cache.decoded(ctx, new ArrayBuffer(8), key(archive))
  const second = await cache.decoded(ctx, new ArrayBuffer(8), key(archive))
  assert.equal(second, first)
  assert.equal(decodeCalls.length, 1)
})

test('105 稳定键：stretched 同样——同键同 tempo、字节对象换了，不再解码、不再伸缩', async () => {
  const { cache, decodeCalls, stretchCalls } = harness()
  const ctx = context()
  const archive = {}
  const first = await cache.stretched(ctx, new ArrayBuffer(8), 1.5, key(archive))
  const second = await cache.stretched(ctx, new ArrayBuffer(8), 1.5, key(archive))
  assert.equal(second, first)
  assert.equal(decodeCalls.length, 1)
  assert.equal(stretchCalls.length, 1)
})

test('105 稳定键：换键（别的归档，或同归档别的音频文件）不命中，且只保留当前这一首', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const archiveA = {}
  const archiveB = {}
  await cache.decoded(ctx, new ArrayBuffer(8), key(archiveA))
  await cache.decoded(ctx, new ArrayBuffer(8), key(archiveB))
  assert.equal(decodeCalls.length, 2, '换归档')
  await cache.decoded(ctx, new ArrayBuffer(8), key(archiveB, 'other.mp3'))
  assert.equal(decodeCalls.length, 3, '同归档换音频文件')
  await cache.decoded(ctx, new ArrayBuffer(8), key(archiveA))
  assert.equal(decodeCalls.length, 4, '换回旧的也要重新解码')
})

test('105 稳定键：release 之后同键也不命中', async () => {
  const { cache, decodeCalls } = harness()
  const ctx = context()
  const archive = {}
  await cache.decoded(ctx, new ArrayBuffer(8), key(archive))
  cache.release()
  await cache.decoded(ctx, new ArrayBuffer(8), key(archive))
  assert.equal(decodeCalls.length, 2)
})
