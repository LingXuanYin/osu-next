// 46b：每帧最先跑的「只读布局」段。接缝是 `createFrameReadPhase` 与 `perFrameReading` 的公开行为：
// 读取段在同一帧里排在其他 rAF 回调之前；本帧读到的值，本帧之内直接用；读取段没在跑时当场读（与原先逐帧当场读等价）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createFrameReadPhase, perFrameReading, type FrameReadScheduler } from './frameReads.ts'

/** 假的 rAF：`request` 排进下一帧的队列；`runFrame()` 按登记先后跑完这一帧的队列（回调里新登记的排进再下一帧）。 */
function fakeFrames(): FrameReadScheduler & { runFrame(): void; requestOther(cb: () => void): void } {
  let queue: (() => void)[] = []
  return {
    request(cb) {
      queue.push(cb)
    },
    requestOther(cb) {
      queue.push(cb)
    },
    runFrame() {
      const now = queue
      queue = []
      for (const cb of now) cb()
    },
  }
}

test('读取段先起跑：之后起跑的逐帧循环每帧都排在它后面，读取先于本帧任何写入', () => {
  const frames = fakeFrames()
  const phase = createFrameReadPhase()
  const order: string[] = []
  // 一个写入方的逐帧循环（比如频谱环）：在读取段之后起跑，读取回调也是之后才登记的。
  const writer = (): void => {
    order.push('write')
    frames.requestOther(writer)
  }
  phase.start(frames)
  frames.requestOther(writer)
  phase.add(() => order.push('read'))
  frames.runFrame()
  frames.runFrame()
  frames.runFrame()
  assert.deepEqual(order, ['read', 'write', 'read', 'write', 'read', 'write'])
})

test('start 幂等：重复启动不会让读取段一帧跑两次', () => {
  const frames = fakeFrames()
  const phase = createFrameReadPhase()
  let reads = 0
  phase.add(() => reads++)
  phase.start(frames)
  phase.start(frames)
  frames.runFrame()
  frames.runFrame()
  assert.equal(reads, 2)
})

test('注销之后不再读', () => {
  const frames = fakeFrames()
  const phase = createFrameReadPhase()
  let reads = 0
  const remove = phase.add(() => reads++)
  phase.start(frames)
  frames.runFrame()
  remove()
  frames.runFrame()
  assert.equal(reads, 1)
})

test('perFrameReading：读取段起着时，本帧里多次取值只在读取段读一次，取到的是读取段那一刻的值', () => {
  const frames = fakeFrames()
  const phase = createFrameReadPhase()
  let layoutWidth = 100
  let reads = 0
  const width = perFrameReading(phase, () => {
    reads++
    return layoutWidth
  })
  phase.start(frames)
  const seen: number[] = []
  const consumer = (): void => {
    seen.push(width.current())
    layoutWidth += 10 // 本帧里稍后的写入：本帧不再读，下一帧开头读到
    seen.push(width.current())
    frames.requestOther(consumer)
  }
  frames.requestOther(consumer)
  frames.runFrame()
  frames.runFrame()
  assert.deepEqual(seen, [100, 100, 110, 110])
  assert.equal(reads, 2)
  width.dispose()
})

test('perFrameReading：读取段没在跑（单测、未经 main.ts 启动）时每次都当场读', () => {
  const phase = createFrameReadPhase()
  let layoutWidth = 5
  let reads = 0
  const width = perFrameReading(phase, () => {
    reads++
    return layoutWidth
  })
  assert.equal(width.current(), 5)
  layoutWidth = 7
  assert.equal(width.current(), 7)
  assert.equal(reads, 2)
  width.dispose()
})

test('perFrameReading：本帧读取段跑过之后才登记的（帧中途挂载），本帧当场读，下一帧起由读取段读', () => {
  const frames = fakeFrames()
  const phase = createFrameReadPhase()
  phase.start(frames)
  frames.runFrame()
  let reads = 0
  const value = perFrameReading(phase, () => ++reads)
  assert.equal(value.current(), 1) // 本帧的读取段已经过去：当场读
  assert.equal(value.current(), 2) // 仍不在读取段里：每次当场读
  frames.runFrame()
  assert.equal(value.current(), 3) // 读取段读了一次
  assert.equal(value.current(), 3)
  value.dispose()
})
