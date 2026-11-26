// 349：纹理上传队列的单测（假的上传口，不碰 GPU）。预算照官方 `Renderer.cs:278-295`：
// 张数目标 = clamp(开始这一帧时的排队数 / 2, 1, 32)；每传完一张先判张数、再把像素累加进去判像素（超过 2 MP 就停，超出的那一张已经算进去）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TextureSource } from 'pixi.js'
import { TextureUploadQueue, UPLOAD_MAX_PIXELS_PER_FRAME, UPLOAD_MAX_TEXTURES_PER_FRAME } from './textureUploadQueue.ts'

function src(width: number, height: number): TextureSource {
  return { pixelWidth: width, pixelHeight: height } as unknown as TextureSource
}

function recorder(): { sink: { initSource(source: TextureSource): void }; uploaded: TextureSource[] } {
  const uploaded: TextureSource[] = []
  return { sink: { initSource: (source) => void uploaded.push(source) }, uploaded }
}

test('预算常量与官方一致：每帧最多 32 张、累计 2 MP（Renderer.cs:53-54）', () => {
  assert.equal(UPLOAD_MAX_TEXTURES_PER_FRAME, 32)
  assert.equal(UPLOAD_MAX_PIXELS_PER_FRAME, 2 * 1024 * 1024)
})

test('张数目标 = clamp(排队数 / 2, 1, 32)：排 1 张传 1 张，排 10 张每帧 5 张，排 200 张封顶 32', () => {
  const one = recorder()
  const q1 = new TextureUploadQueue(one.sink)
  q1.enqueue(src(4, 4))
  assert.equal(q1.pump(), 1)

  const ten = recorder()
  const q10 = new TextureUploadQueue(ten.sink)
  for (let i = 0; i < 10; i++) q10.enqueue(src(4, 4))
  assert.equal(q10.pump(), 5, '排队 10 张：目标 clamp(5, 1, 32) = 5')
  assert.equal(q10.pending, 5)

  const many = recorder()
  const q200 = new TextureUploadQueue(many.sink)
  for (let i = 0; i < 200; i++) q200.enqueue(src(4, 4))
  assert.equal(q200.pump(), UPLOAD_MAX_TEXTURES_PER_FRAME, '排队很多时封顶 32')
})

test('像素预算：6 张 1920×1080 时，第 2 张把累计推过 2 MP，算完即停（先判张数，再加像素）', () => {
  const r = recorder()
  const q = new TextureUploadQueue(r.sink)
  for (let i = 0; i < 6; i++) q.enqueue(src(1920, 1080))
  // 目标 clamp(6/2, 1, 32) = 3；第 1 张后累计 2,073,600 未超 2 MP，第 2 张后累计 4,147,200 超过，停在 2 张。
  assert.equal(q.pump(), 2)
  assert.equal(q.pending, 4)
})

test('单张超过预算也照传：每帧至少 1 张（4096² 一张就是 16.8 MP）', () => {
  const r = recorder()
  const q = new TextureUploadQueue(r.sink)
  q.enqueue(src(4096, 4096))
  q.enqueue(src(4096, 4096))
  assert.equal(q.pump(), 1)
  assert.equal(q.pending, 1)
})

test('FIFO：先排的先传', () => {
  const r = recorder()
  const q = new TextureUploadQueue(r.sink)
  const a = src(2, 2)
  const b = src(2, 2)
  const c = src(2, 2)
  q.enqueue(a)
  q.enqueue(b)
  q.enqueue(c)
  assert.equal(q.pump(), 1, '排 3 张：目标 clamp(3 / 2, 1, 32) = 1')
  assert.equal(r.uploaded[0], a)
  assert.equal(q.pump(), 1, '排 2 张：目标 1')
  assert.equal(r.uploaded[1], b)
})

test('enqueue 的承诺：上传完成后落定为 true；取消后落定为 false，且之后不再上传', async () => {
  const r = recorder()
  const q = new TextureUploadQueue(r.sink)
  const kept = src(2, 2)
  const dropped = src(2, 2)
  const keptDone = q.enqueue(kept)
  const droppedDone = q.enqueue(dropped)
  q.cancel(dropped)
  assert.equal(await droppedDone, false)
  q.pump()
  assert.equal(await keptDone, true)
  assert.deepEqual(r.uploaded, [kept])
})

test('clear：全部排队项的承诺落定为 false，队列清空，之后的 pump 什么也不做', async () => {
  const r = recorder()
  const q = new TextureUploadQueue(r.sink)
  const p1 = q.enqueue(src(2, 2))
  const p2 = q.enqueue(src(2, 2))
  q.clear()
  assert.equal(await p1, false)
  assert.equal(await p2, false)
  assert.equal(q.pending, 0)
  assert.equal(q.pump(), 0)
  assert.equal(r.uploaded.length, 0)
})

test('无上传口（sink 为 null，单测与无 GPU 环境）：enqueue 立即为 true，队列不占位，pump 为 0', async () => {
  const q = new TextureUploadQueue(null)
  assert.equal(await q.enqueue(src(8, 8)), true)
  assert.equal(q.pending, 0)
  assert.equal(q.pump(), 0)
})

test('空队列 pump 返回 0', () => {
  const q = new TextureUploadQueue({ initSource: () => undefined })
  assert.equal(q.pump(), 0)
})
