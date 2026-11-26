// 349：故事板纹理缓存的上传门控（单测，假解码、假上传口，不碰 GPU）。
// 解码完成只是排进上传队列；上传（`initSource`）之后才交给渲染。渲染拿到的纹理一定已经在 GPU 上，加载期之外不会有预算之外的上传。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StoryboardTextureCache } from './textureCache.ts'
import { makeTexture } from './fixtures.ts'
import { TextureUploadQueue } from '../backdrop/textureUploadQueue.ts'

interface Setup {
  cache: StoryboardTextureCache
  queue: TextureUploadQueue
  uploaded: unknown[]
  disposed: number
}

function setup(files: Record<string, Uint8Array>): Setup {
  const uploaded: unknown[] = []
  const queue = new TextureUploadQueue({ initSource: (source) => void uploaded.push(source) })
  const out: Setup = { cache: null as unknown as StoryboardTextureCache, queue, uploaded, disposed: 0 }
  out.cache = new StoryboardTextureCache({
    resolveAsset: (name) => files[name],
    uploads: queue,
    decode: async () => {
      const texture = makeTexture(32, 16)
      return {
        texture,
        dispose() {
          out.disposed++
          texture.destroy(true)
        },
      }
    },
  })
  return out
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

test('上传门控：解码完成但还没上传时 get 为 null、status 仍是 loading；上传之后才就绪', async () => {
  const h = setup({ 'a.png': new Uint8Array([1]) })
  const done = h.cache.prefetch(['a.png'])
  await flush()
  assert.equal(h.cache.get('a.png'), null, '未上传的纹理不交给渲染')
  assert.equal(h.cache.status('a.png'), 'loading')
  assert.equal(h.queue.pump(), 1)
  await done
  assert.notEqual(h.cache.get('a.png'), null, '上传之后就绪')
  assert.equal(h.cache.status('a.png'), 'ready')
  assert.equal(h.uploaded.length, 1)
})

test('prefetch 等上传落定：队列没排空之前 prefetch 不返回', async () => {
  const h = setup({ 'a.png': new Uint8Array([1]), 'b.png': new Uint8Array([2]) })
  let settled = false
  const done = h.cache.prefetch(['a.png', 'b.png']).then(() => {
    settled = true
  })
  await flush()
  assert.equal(h.queue.pump(), 1, '排 2 张：目标 clamp(1, 1, 32) = 1')
  await flush()
  assert.equal(settled, false, '还剩一张没上传')
  assert.equal(h.queue.pump(), 1)
  await done
  assert.equal(settled, true)
})

test('dispose 时排队中的解码结果：销毁、不进缓存、不再上传，等它的 prefetch 照常返回', async () => {
  const h = setup({ 'a.png': new Uint8Array([1]) })
  const done = h.cache.prefetch(['a.png'])
  await flush()
  h.cache.dispose()
  await done
  assert.equal(h.queue.pending, 0)
  assert.equal(h.queue.pump(), 0)
  assert.equal(h.uploaded.length, 0)
  assert.equal(h.disposed, 1, '排队中的那份解码结果当场销毁')
  assert.equal(h.cache.get('a.png'), null)
})
