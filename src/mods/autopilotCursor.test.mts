import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceAutopilotFrame, createAutopilotCursorState, type AutopilotFrame } from './autopilotCursor.ts'

const frames: AutopilotFrame[] = [
  { time: 0, x: 0, y: 0 },
  { time: 1000, x: 100, y: 100 },
  { time: 2000, x: 200, y: 200 },
]

test('第一次调用总是立刻落到第 0 帧（currentFrame 从 -1 起步，current 为 null 时无条件前进）', () => {
  const state = createAutopilotCursorState()
  const pos = advanceAutopilotFrame(state, frames, -500)
  assert.deepEqual(pos, { x: 0, y: 0 })
  assert.equal(state.currentFrame, 0)
})

test('时间还没到下一帧一半路程时不前进', () => {
  const state = createAutopilotCursorState()
  advanceAutopilotFrame(state, frames, 0) // 落到帧 0
  const pos = advanceAutopilotFrame(state, frames, 400) // |1000-400|=600 > |0-400|=400，不前进
  assert.equal(pos, null)
  assert.equal(state.currentFrame, 0)
})

test('距离下一帧更近时前进一帧（邻近snapping，不插值）', () => {
  const state = createAutopilotCursorState()
  advanceAutopilotFrame(state, frames, 0)
  const pos = advanceAutopilotFrame(state, frames, 600) // |1000-600|=400 <= |0-600|=600，前进
  assert.deepEqual(pos, { x: 100, y: 100 })
  assert.equal(state.currentFrame, 1)
})

test('恰好等距时前进（<=，不是 <）', () => {
  const state = createAutopilotCursorState()
  advanceAutopilotFrame(state, frames, 0)
  const pos = advanceAutopilotFrame(state, frames, 500) // |1000-500|=500 == |0-500|=500 → 前进
  assert.deepEqual(pos, { x: 100, y: 100 })
})

test('到达最后一帧后不再前进，恒返回 null', () => {
  const state = createAutopilotCursorState()
  advanceAutopilotFrame(state, frames, 0)
  advanceAutopilotFrame(state, frames, 1000)
  advanceAutopilotFrame(state, frames, 2000)
  assert.equal(state.currentFrame, 2)
  const pos = advanceAutopilotFrame(state, frames, 999999)
  assert.equal(pos, null)
  assert.equal(state.currentFrame, 2)
})

test('空帧数组：恒返回 null，不抛异常', () => {
  const state = createAutopilotCursorState()
  assert.equal(advanceAutopilotFrame(state, [], 0), null)
})

test('单帧数组：第一次调用落到唯一帧，之后恒 null', () => {
  const single: AutopilotFrame[] = [{ time: 500, x: 42, y: 7 }]
  const state = createAutopilotCursorState()
  assert.deepEqual(advanceAutopilotFrame(state, single, 0), { x: 42, y: 7 })
  assert.equal(advanceAutopilotFrame(state, single, 10000), null)
})

test('依次推进整条帧序列，逐帧落点与帧数组一致', () => {
  const state = createAutopilotCursorState()
  const times = [0, 999, 1999, 5000]
  const landed = times.map((t) => advanceAutopilotFrame(state, frames, t))
  assert.deepEqual(landed, [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    { x: 200, y: 200 },
    null,
  ])
})
