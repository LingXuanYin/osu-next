// 179：`TextureOwner` 的懒取（`once`）与登记（`trackCrop` 不重复登记原图）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture } from 'pixi.js'
import { TextureOwner } from './textureSetRetirement.ts'

test('179 TextureOwner.once：同一个 key 只加载一次（同一个 Promise），失败不缓存，销毁后清空', async () => {
  const owner = new TextureOwner()
  let loads = 0
  const first = owner.once('a', async () => ({ n: ++loads }))
  assert.equal(owner.once('a', async () => ({ n: ++loads })), first)
  assert.deepEqual(await first, { n: 1 })
  assert.equal(loads, 1)

  let attempts = 0
  await assert.rejects(owner.once('flaky', async () => Promise.reject(new Error(`boom ${++attempts}`))))
  assert.deepEqual(await owner.once('flaky', async () => ({ ok: ++attempts })), { ok: 2 }, '失败不缓存：下一次重取')

  owner.destroyAll()
  assert.deepEqual(await owner.once('a', async () => ({ n: ++loads })), { n: 2 }, '销毁后槽位清空')
})

test('179 TextureOwner.trackCrop：已经按「拥有 source」登记过的原图不会被改登记成「借用 source」', () => {
  const owner = new TextureOwner()
  const source = Texture.WHITE.source
  const raw = new Texture({ source })
  owner.track(raw)
  assert.equal(owner.trackCrop(raw), raw)
  // 若被改登记成借用：销毁时先 destroy(false)，之后 `destroyed` 为真，拥有 source 的那一遍就被跳过。这里只验证登记表没有重复项：销毁一次，不抛。
  const destroySource = source.destroy
  let sourceDestroys = 0
  source.destroy = () => {
    sourceDestroys += 1
  }
  try {
    owner.destroyAll()
  } finally {
    source.destroy = destroySource
  }
  assert.equal(sourceDestroys, 1, '原图按「拥有 source」销毁：source 被销毁一次')
})
