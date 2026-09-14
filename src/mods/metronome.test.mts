// 24b 号票：`metronome.ts` 纯计算单测。数值逐字对照票面/文件头注释引用的官方源码行为
// （`BeatSyncedContainer.cs`、`MetronomeBeat.cs`，`pinned-b11b274d`/`pinned-framework-2026.629.0`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceMetronome, beatIndexAt, createMetronomeState } from './metronome.ts'
import type { TimingControlPoint } from '../beatmap/controlPoints.ts'

function tp(overrides: Partial<TimingControlPoint> = {}): TimingControlPoint {
  return { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false, ...overrides }
}

test('beatIndexAt: 整拍边界与拍与拍之间', () => {
  const t = tp()
  assert.equal(beatIndexAt(t, 0), 0)
  assert.equal(beatIndexAt(t, 499), 0)
  assert.equal(beatIndexAt(t, 500), 1)
  assert.equal(beatIndexAt(t, 2000), 4)
})

test('beatIndexAt: timingPoint.Time 之前额外减 1（早于时序点的倒数第一拍）', () => {
  const t = tp({ time: 1000 })
  // currentTrackTime=500 < TimingPoint.Time=1000: trunc((500-1000)/500) = trunc(-1) = -1, 再 -1 = -2
  assert.equal(beatIndexAt(t, 500), -2)
  // currentTrackTime=999 < 1000: trunc((999-1000)/500)=trunc(-0.002)=0，再 -1 = -1
  assert.equal(beatIndexAt(t, 999), -1)
})

test('beatIndexAt: omitFirstBarLine 额外减 1', () => {
  const t = tp({ omitFirstBarLine: true })
  assert.equal(beatIndexAt(t, 500), 0) // 不 omit 时是 1
})

test('advanceMetronome: 提前一整小节起播，之前不响', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  const firstHit = 4000
  // 一整小节 = 500*4 = 2000ms，提前起播时刻 = 2000
  assert.equal(advanceMetronome(state, t, firstHit, 1999), null)
})

test('advanceMetronome: downbeat 用 pitchMultiplier=1，其余拍 0.5', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const firstHit = 0
  const state = createMetronomeState()
  const beat0 = advanceMetronome(state, t, firstHit, 0)
  assert.deepEqual(beat0, { pitchMultiplier: 1 })
  const beat1 = advanceMetronome(state, t, firstHit, 500)
  assert.deepEqual(beat1, { pitchMultiplier: 0.5 })
  const beat4 = advanceMetronome(state, t, firstHit, 2000)
  assert.deepEqual(beat4, { pitchMultiplier: 1 }) // beatIndex=4, 4%4===0
})

test('advanceMetronome: 同一拍在多帧内重复调用只触发一次', () => {
  const t = tp()
  const state = createMetronomeState()
  const first = advanceMetronome(state, t, 0, 0)
  assert.notEqual(first, null)
  const second = advanceMetronome(state, t, 0, 5) // 仍在 beatIndex=0 这一拍内
  assert.equal(second, null)
})

test('advanceMetronome: seek 大幅跳变导致不贴拍点边界时不触发（MISTIMED_ALLOWANCE=16ms）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 跳到 beatIndex=10 的拍中间（250ms 偏移，远超 16ms 门槛）
  const result = advanceMetronome(state, t, 0, 5250)
  assert.equal(result, null)
})

test('advanceMetronome: seek 落在贴着拍点边界处仍然触发', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  const result = advanceMetronome(state, t, 0, 5001) // beatIndex=10, 距边界仅 1ms
  assert.notEqual(result, null)
})
