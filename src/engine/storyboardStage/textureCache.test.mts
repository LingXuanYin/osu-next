// 36c 2a：故事板纹理缓存的单测（注入假解码器，不碰浏览器）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StoryboardTextureCache } from './textureCache.ts'
import type { ImageTextureHandle } from '../backdrop/imageTexture.ts'
import { makeTexture } from './fixtures.ts'
import { resourceCounts } from '../backdrop/resourceCounts.ts'

interface Harness {
  cache: StoryboardTextureCache
  decodeCalls: Array<{ bytes: Uint8Array; mime: string }>
  handles: Array<ImageTextureHandle & { disposeCount: number }>
  resolveCalls: string[]
  inFlightPeak: () => number
  release: () => void
}

function harness(options: { files: Record<string, Uint8Array>; gate?: boolean; maxConcurrent?: number; failOn?: (bytes: Uint8Array) => boolean }): Harness {
  const decodeCalls: Harness['decodeCalls'] = []
  const handles: Harness['handles'] = []
  const resolveCalls: string[] = []
  let inFlight = 0
  let peak = 0
  const waiting: Array<() => void> = []
  const cache = new StoryboardTextureCache({
    resolveAsset: (name) => {
      resolveCalls.push(name)
      return options.files[name]
    },
    maxConcurrent: options.maxConcurrent,
    decode: async (bytes, mime) => {
      decodeCalls.push({ bytes, mime })
      inFlight++
      peak = Math.max(peak, inFlight)
      if (options.gate) await new Promise<void>((resolve) => waiting.push(resolve))
      else await Promise.resolve()
      inFlight--
      if (options.failOn?.(bytes)) throw new Error('boom')
      const texture = makeTexture(32, 16)
      const handle = {
        texture,
        disposeCount: 0,
        dispose() {
          handle.disposeCount++
          texture.destroy(true)
        },
      }
      handles.push(handle)
      return handle
    },
  })
  return { cache, decodeCalls, handles, resolveCalls, inFlightPeak: () => peak, release: () => waiting.splice(0).forEach((r) => r()) }
}

const bytes = (n: number): Uint8Array => new Uint8Array([n])

test('request：同一路径只发起一次解码；就绪前 get 为 null，就绪后返回同一个纹理', async () => {
  const h = harness({ files: { 'a.png': bytes(1) } })
  assert.equal(h.cache.status('a.png'), 'idle')
  h.cache.request('a.png')
  h.cache.request('a.png')
  h.cache.request('a.png')
  assert.equal(h.cache.status('a.png'), 'loading')
  assert.equal(h.cache.get('a.png'), null)
  await h.cache.prefetch(['a.png'])
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(h.decodeCalls.length, 1)
  assert.equal(h.cache.status('a.png'), 'ready')
  const t = h.cache.get('a.png')
  assert.ok(t)
  assert.equal(h.cache.get('a.png'), t)
  assert.equal(h.cache.stats().decodedBytes, 32 * 16 * 4)
})

test('路径解析：先原样，再补 .png / .jpg / .jpeg；MIME 按最终文件名', async () => {
  const h = harness({ files: { 'sb/noext.jpg': bytes(2), 'sb/exact.png': bytes(3), 'sb/exact.png.png': bytes(9) } })
  await h.cache.prefetch(['sb/noext', 'sb/exact.png'])
  // 命中即停：sb/noext 依次试 原样、.png、.jpg（命中），不再试 .jpeg；sb/exact.png 原样命中。
  assert.deepEqual(h.resolveCalls.sort(), ['sb/exact.png', 'sb/noext', 'sb/noext.jpg', 'sb/noext.png'].sort())
  const mimes = h.decodeCalls.map((c) => c.mime).sort()
  assert.deepEqual(mimes, ['image/jpeg', 'image/png'])
  assert.equal(h.cache.status('sb/noext'), 'ready')
  assert.equal(h.cache.status('sb/exact.png'), 'ready')
})

test('找不到素材：记为 missing，只查一次，不再重试，也不解码', async () => {
  const h = harness({ files: {} })
  h.cache.request('nope.png')
  await h.cache.prefetch(['nope.png'])
  assert.equal(h.cache.status('nope.png'), 'missing')
  assert.equal(h.cache.get('nope.png'), null)
  const resolveCountAfterFirst = h.resolveCalls.length
  h.cache.request('nope.png')
  assert.equal(h.resolveCalls.length, resolveCountAfterFirst)
  assert.equal(h.decodeCalls.length, 0)
  assert.equal(h.cache.stats().missing, 1)
})

test('解码失败：记为 missing 并告警，不让整批 prefetch 失败，其余素材照常就绪', async () => {
  const warns: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => void warns.push(args)
  try {
    const h = harness({ files: { 'bad.png': bytes(13), 'ok.png': bytes(1) }, failOn: (b) => b[0] === 13 })
    await h.cache.prefetch(['bad.png', 'ok.png'])
    assert.equal(h.cache.status('bad.png'), 'missing')
    assert.equal(h.cache.status('ok.png'), 'ready')
    assert.equal(warns.length, 1)
    assert.match(String(warns[0][0]), /bad\.png/)
  } finally {
    console.warn = original
  }
})

test('prefetch：并发不超过上限、重复路径只解码一次、全部落定后才返回', async () => {
  const files: Record<string, Uint8Array> = {}
  const paths: string[] = []
  for (let i = 0; i < 10; i++) {
    files[`f${i}.png`] = bytes(i)
    paths.push(`f${i}.png`)
  }
  const h = harness({ files, gate: true, maxConcurrent: 3 })
  const done = h.cache.prefetch([...paths, ...paths])
  let settled = false
  void done.then(() => (settled = true))
  for (let round = 0; round < 12; round++) {
    await new Promise((r) => setTimeout(r, 0))
    assert.ok(h.inFlightPeak() <= 3, `并发峰值 ${h.inFlightPeak()}`)
    h.release()
  }
  await done
  assert.equal(settled, true)
  assert.equal(h.decodeCalls.length, 10)
  assert.equal(h.inFlightPeak(), 3)
  assert.equal(h.cache.stats().ready, 10)
})

test('dispose：销毁全部已解码纹理（各一次）；解码还在途的，回来时立刻销毁；之后 request 是空操作', async () => {
  const h = harness({ files: { a: bytes(1), b: bytes(2) }, gate: true })
  h.cache.request('a')
  await new Promise((r) => setTimeout(r, 0))
  h.release()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(h.cache.status('a'), 'ready')
  h.cache.request('b') // 在途
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(h.cache.status('b'), 'loading')
  h.cache.dispose()
  h.cache.dispose()
  assert.equal(h.handles[0].disposeCount, 1)
  h.release()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(h.handles.length, 2)
  assert.equal(h.handles[1].disposeCount, 1, '晚到的解码结果必须当场销毁')
  assert.equal(h.cache.get('a'), null)
  assert.equal(h.cache.status('a'), 'idle', '销毁后条目清空，不再报告 ready')
  assert.equal(h.cache.stats().ready, 0)
  const calls = h.decodeCalls.length
  h.cache.request('c')
  assert.equal(h.decodeCalls.length, calls)
  assert.equal(h.cache.stats().decodedBytes, 0)
})

test('扩展名候选的最后一个是 .jpeg：只有 x.jpeg 时 x 也能找到', async () => {
  const h = harness({ files: { 'x.jpeg': bytes(5) } })
  await h.cache.prefetch(['x'])
  assert.deepEqual(h.resolveCalls, ['x', 'x.png', 'x.jpg', 'x.jpeg'])
  assert.equal(h.cache.status('x'), 'ready')
  assert.equal(h.decodeCalls[0].mime, 'image/jpeg')
})

test('dispose 之后 request 是空操作：不查素材、不进入 loading', async () => {
  const h = harness({ files: { 'a.png': bytes(1) } })
  h.cache.dispose()
  h.cache.request('a.png')
  assert.equal(h.cache.status('a.png'), 'idle')
  assert.equal(h.resolveCalls.length, 0)
  assert.equal(h.cache.stats().loading, 0)
})

test('默认并发上限是 4', async () => {
  const files: Record<string, Uint8Array> = {}
  const paths: string[] = []
  for (let i = 0; i < 10; i++) {
    files[`d${i}.png`] = bytes(i)
    paths.push(`d${i}.png`)
  }
  const h = harness({ files, gate: true })
  const done = h.cache.prefetch(paths)
  for (let round = 0; round < 14; round++) {
    await new Promise((r) => setTimeout(r, 0))
    h.release()
  }
  await done
  assert.equal(h.inFlightPeak(), 4)
  assert.equal(h.cache.stats().ready, 10)
})

test('maxConcurrent 给 0 或负数时仍至少有一个工作者（不会卡死在 prefetch 里）', async () => {
  for (const maxConcurrent of [0, -3]) {
    const h = harness({ files: { 'a.png': bytes(1), 'b.png': bytes(2) }, maxConcurrent })
    await h.cache.prefetch(['a.png', 'b.png'])
    assert.equal(h.cache.stats().ready, 2, `maxConcurrent=${maxConcurrent}`)
  }
})

test('dispose 发生在 prefetch 途中：已发起的照常收尾销毁，排队中的不再发起', async () => {
  const files: Record<string, Uint8Array> = {}
  const paths: string[] = []
  for (let i = 0; i < 5; i++) {
    files[`q${i}.png`] = bytes(i)
    paths.push(`q${i}.png`)
  }
  const h = harness({ files, gate: true, maxConcurrent: 1 })
  const done = h.cache.prefetch(paths)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(h.decodeCalls.length, 1)
  h.cache.dispose()
  h.release()
  await done
  assert.equal(h.decodeCalls.length, 1, '销毁之后不得再发起新的解码')
  assert.equal(h.handles[0].disposeCount, 1)
})

test('stats：解码中计入 loading 与 decodeStarted，落定后移入 ready；缺失不计 decodeStarted', async () => {
  const h = harness({ files: { 'a.png': bytes(1), 'b.png': bytes(2) }, gate: true })
  h.cache.request('a.png')
  h.cache.request('b.png')
  h.cache.request('missing.png')
  await new Promise((r) => setTimeout(r, 0))
  let s = h.cache.stats()
  assert.equal(s.loading, 2)
  assert.equal(s.decodeStarted, 2)
  assert.equal(s.missing, 1)
  assert.equal(s.ready, 0)
  h.release()
  await new Promise((r) => setTimeout(r, 0))
  s = h.cache.stats()
  assert.equal(s.loading, 0)
  assert.equal(s.ready, 2)
  assert.equal(s.decodeStarted, 2)
})

test('prefetch 会等已由 request 发起、仍在途的那一次解码（不提前返回，也不重复解码）', async () => {
  const h = harness({ files: { 'a.png': bytes(1) }, gate: true })
  h.cache.request('a.png')
  const done = h.cache.prefetch(['a.png'])
  let settled = false
  void done.then(() => (settled = true))
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(settled, false, '解码还没完成，prefetch 不能返回')
  h.release()
  await done
  assert.equal(h.cache.status('a.png'), 'ready')
  assert.equal(h.decodeCalls.length, 1)
})

test('资源计数：每个就绪的纹理 +1，缺失与解码失败不计；dispose（含晚到的）后回到基线', async () => {
  const base = resourceCounts().imageTextures
  const warn = console.warn
  console.warn = () => {}
  try {
    const h = harness({ files: { 'a.png': bytes(1), 'b.png': bytes(2), 'bad.png': bytes(13) }, failOn: (b) => b[0] === 13 })
    await h.cache.prefetch(['a.png', 'b.png', 'bad.png', 'nope.png'])
    assert.equal(resourceCounts().imageTextures - base, 2)
    h.cache.dispose()
    assert.equal(resourceCounts().imageTextures - base, 0)
  } finally {
    console.warn = warn
  }
  const g = harness({ files: { 'late.png': bytes(3) }, gate: true })
  g.cache.request('late.png')
  await new Promise((r) => setTimeout(r, 0))
  g.cache.dispose()
  g.release()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(resourceCounts().imageTextures - base, 0, '晚到的解码结果当场销毁，不计入')
})

// 37c：来自皮肤的帧（键以 `skin:` 开头，`spriteFrames.ts`）：字节与 ScaleAdjust 问皮肤，不问故事板自己的归档。
test('皮肤键：字节取自皮肤、不碰归档；ScaleAdjust 随条目记下，故事板自己的文件恒为 1', async () => {
  const decodeCalls: Uint8Array[] = []
  const archiveCalls: string[] = []
  const cache = new StoryboardTextureCache({
    resolveAsset: (name) => {
      archiveCalls.push(name)
      return name === 'a.png' ? bytes(1) : undefined
    },
    decode: async (b) => {
      decodeCalls.push(b)
      const texture = makeTexture(32, 16)
      return { texture, dispose: () => texture.destroy(true) }
    },
    skin: { texture: (name) => (name === 'hd' ? { bytes: bytes(7), mime: 'image/png', scaleAdjust: 2 } : undefined) },
  })
  await cache.prefetch(['skin:hd', 'a.png', 'skin:none'])
  assert.equal(cache.status('skin:hd'), 'ready')
  assert.deepEqual(decodeCalls.map((b) => b[0]).sort(), [1, 7])
  assert.equal(cache.scaleAdjust('skin:hd'), 2)
  assert.equal(cache.scaleAdjust('a.png'), 1)
  assert.equal(cache.status('skin:none'), 'missing', '皮肤里没有的键不回落到归档（回落是计划帧时就决定了的）')
  assert.ok(!archiveCalls.some((n) => n.startsWith('skin:')), '皮肤键从不拿去问归档')
  cache.dispose()
})

// 108：皮肤键的解码 MIME 取皮肤给的（`SkinSpriteTexture.mime`），不按缓存键（`skin:hitcircle`，没有扩展名）猜——猜出来是 image/png，内置层的 SVG 就解码失败、精灵被当缺失。
test('皮肤键：解码用皮肤给的 MIME（SVG 不被猜成 image/png）；故事板自己的文件仍按文件名猜', async () => {
  const mimes: string[] = []
  const cache = new StoryboardTextureCache({
    resolveAsset: (name) => (name === 'a.jpg' ? bytes(1) : undefined),
    decode: async (_b, mime) => {
      mimes.push(mime)
      const texture = makeTexture(32, 16)
      return { texture, dispose: () => texture.destroy(true) }
    },
    skin: { texture: (name) => (name === 'hitcircle' ? { bytes: bytes(7), mime: 'image/svg+xml', scaleAdjust: 1 } : undefined) },
  })
  await cache.prefetch(['skin:hitcircle', 'a'])
  assert.equal(cache.status('skin:hitcircle'), 'ready')
  assert.deepEqual(mimes.sort(), ['image/jpeg', 'image/svg+xml'])
  cache.dispose()
})
