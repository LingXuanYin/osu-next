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
  assert.equal(advanceMetronome(state, t, firstHit, 1999, 0), null)
})

test('advanceMetronome: downbeat 用 pitchMultiplier=1，其余拍 0.5；boundaryTrackTimeMs 是这一拍自己的谱面时刻', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const firstHit = 0
  const state = createMetronomeState()
  const beat0 = advanceMetronome(state, t, firstHit, 0, 0)
  assert.deepEqual(beat0, { pitchMultiplier: 1, boundaryTrackTimeMs: 0 })
  const beat1 = advanceMetronome(state, t, firstHit, 500, 0)
  assert.deepEqual(beat1, { pitchMultiplier: 0.5, boundaryTrackTimeMs: 500 })
  const beat4 = advanceMetronome(state, t, firstHit, 2000, 0)
  assert.deepEqual(beat4, { pitchMultiplier: 1, boundaryTrackTimeMs: 2000 }) // beatIndex=4, 4%4===0
})

test('advanceMetronome: 同一拍在多帧内重复调用只触发一次', () => {
  const t = tp()
  const state = createMetronomeState()
  const first = advanceMetronome(state, t, 0, 0, 0)
  assert.notEqual(first, null)
  const second = advanceMetronome(state, t, 0, 5, 0) // 仍在 beatIndex=0 这一拍内
  assert.equal(second, null)
})

test('advanceMetronome: seek 大幅跳变导致不贴拍点边界时不触发（MISTIMED_ALLOWANCE=16ms）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 跳到 beatIndex=10 的拍中间（250ms 偏移，远超 16ms 门槛）
  const result = advanceMetronome(state, t, 0, 5250, 0)
  assert.equal(result, null)
})

test('advanceMetronome: seek 落在贴着拍点边界处仍然触发', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  const result = advanceMetronome(state, t, 0, 5001, 0) // beatIndex=10, 距边界仅 1ms
  assert.notEqual(result, null)
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 1（leader 第二次裁定）：前瞻调度改用谱面时间自适应窗口，不再需要调用方显式传
// `rate`——见 `metronome.ts` 文件头注释。`advanceMetronome` 现在只有 4 个参数（去掉了 `rate`）。
// -------------------------------------------------------------------------------------------

test('advanceMetronome: 还没有任何历史步长时（本局第一次调用）不前瞻——避免用凭空的窗口冒充真实节奏', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 第一次调用就已经贴近边界（距边界 20ms），但 recentFrameDeltaMs 还是空的——估计不出前瞻窗口，
  // 应该退化成"不前瞻"（这一拍如果确实没赶上反应式窗口就只能漏，与修复前的行为一致，不是回归）。
  const event = advanceMetronome(state, t, 0, 480, 0)
  assert.equal(event, null)
})

test('advanceMetronome: 建立稳定帧节奏之后，距下一拍边界在估计窗口内时前瞻排定（返回这一拍的 boundaryTrackTimeMs）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 用连续的 15ms 帧节奏铺到边界附近（不直接跳到目标时刻——一次性大步长本身会被记进历史、
  // 污染窗口估计，见 `estimatedLookaheadMs` 文档"先取后记"顺序的注释）——估计窗口稳定在
  // max(15,15,15)*2=30ms。
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0)
  // timeMs=470：距下一拍边界（500）还有 30ms，落在 30ms 的估计窗口内。
  const event = advanceMetronome(state, t, 0, 470, 0)
  assert.ok(event, '应该前瞻排定下一拍')
  assert.equal(event!.pitchMultiplier, 0.5, 'beatIndex=1，4%4!==0，非 downbeat')
  assert.equal(event!.boundaryTrackTimeMs, 500, '排定的应该是这一拍自己的谱面时刻，不是当前时刻')
})

test('advanceMetronome: 距下一拍边界超过估计窗口时不排定（避免排得太早）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 350; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0) // 估计窗口稳定在 30ms
  // timeMs=400：距下一拍边界还有 100ms，远超估计窗口。
  const event = advanceMetronome(state, t, 0, 400, 0)
  assert.equal(event, null)
})

test('advanceMetronome: 估计窗口随观测到的帧步长自适应放大（不需要显式传 rate 就能反映更快的谱面时间推进）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 每帧步长约 40ms（相当于同样 60fps 渲染节奏、但谱面时间以更高速率推进）——估计窗口
  // = max(40,40)*2 = 80ms，比 1x 节奏（约 33ms 量级）宽得多，自动吸收了"更快的速率"，
  // 不需要任何参数告诉它当前 rate 是多少。
  advanceMetronome(state, t, 0, 0, 0)
  advanceMetronome(state, t, 0, 40, 0)
  advanceMetronome(state, t, 0, 80, 0)
  // timeMs=430：距下一拍边界（500）还有 70ms——1x 节奏下的窗口（约 33ms）接不住，但这里的
  // 80ms 窗口能接住。
  const event = advanceMetronome(state, t, 0, 430, 0)
  assert.ok(event, '更快的谱面时间推进节奏应该撑开一个更宽的前瞻窗口')
  assert.equal(event!.boundaryTrackTimeMs, 500)
})

test('advanceMetronome: 前瞻分支不设"只排一次"门槛——同一拍在窗口内的连续多帧都会重新返回同一个事件', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  advanceMetronome(state, t, 0, 0, 0)
  advanceMetronome(state, t, 0, 15, 0)
  advanceMetronome(state, t, 0, 30, 0) // 估计窗口 30ms

  const first = advanceMetronome(state, t, 0, 475, 0) // 距边界 25ms，进窗口——第一次排定。
  assert.ok(first)
  assert.equal(first!.boundaryTrackTimeMs, 500)

  // 24d 号票修复轮 4（核实第 3 轮，leader 裁定修法 B）：撤销修复轮 3b 加的"只排一次"门槛——
  // 见 metronome.ts 文件头注释"暂停恰好落在已排未响窗口内"一节，那道门槛与
  // `SamplePlayer.#pendingMetronomeByBeat` 是两份可能失步的状态，暂停恰好落在"已排未响"窗口内
  // 会让这一拍永远排不回来（核实方 P-resume 4/4 复现）。本函数恢复成每帧都重新返回同一拍的
  // 事件，"同一拍只建一个 source"这件事完全交给 `SamplePlayer` 的 `has(beatKey)` 判断。
  const second = advanceMetronome(state, t, 0, 490, 0) // 距边界 10ms，仍在窗口内。
  assert.ok(second, '仍在窗口内应该继续返回同一拍的事件，供调用方按 beatKey 去重')
  assert.equal(second!.boundaryTrackTimeMs, 500)
})

test('advanceMetronome: 已经前瞻排定过的拍，真正到达自己的官方窗口时不会再触发一次（不双响）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0)

  const scheduled = advanceMetronome(state, t, 0, 470, 0)
  assert.ok(scheduled, '前提：这一拍确实被前瞻排定了')

  // 时间真正推进到 beatIndex=1 自己的官方窗口内（500ms 整，sinceLastBeat=0）——不应该再触发一次，
  // 因为它已经被前瞻调度处理过；重新触发就是双响（一次来自前瞻调度真正响起的 Web Audio 排定，
  // 一次来自这里误判成"新的一拍落进了窗口"）。
  const arrived = advanceMetronome(state, t, 0, 500, 0)
  assert.equal(arrived, null, 'beatIndex=1 已经被前瞻调度过，到达自己的窗口时不应该再触发一次')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 1（leader 第二次裁定第三条）：合成帧序列——拍点落在两帧之间、且距前一帧超过
// MISTIMED_ALLOWANCE 时，纯反应式路径会漏、前瞻路径能提前排上。
// -------------------------------------------------------------------------------------------

test('advanceMetronome: 拍点落在两帧之间（掉帧模拟）——纯反应式单独判定会漏，前瞻能在边界前一帧提前排定', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })

  // 对照组：只在"掉帧之后、迟到"的那一帧调用（模拟没有任何前瞻机会、纯反应式的世界）。
  // 距边界（500）20ms > MISTIMED_ALLOWANCE(16ms)，反应式判定本身就会漏——这是本条用例要验证的前提。
  const reactiveOnlyState = createMetronomeState()
  const reactiveOnlyResult = advanceMetronome(reactiveOnlyState, t, 0, 520, 0)
  assert.equal(reactiveOnlyResult, null, '前提：只反应式判定确实会漏掉这一拍（距边界 20ms > 16ms）')

  // 实验组：先用正常的 15ms 帧节奏建立"最近几帧步长"的估计，边界前一帧（470ms，距边界 30ms，
  // 落在 30ms 估计窗口内）应该被前瞻捕获；随后模拟掉帧，直接跳到 520ms（距边界 20ms，若没有
  // 前瞻会漏）——这一帧不应该再触发一次（已经在 470ms 那一帧排定过，`wasScheduled` 拦下反应式
  // 分支，见 `advanceMetronome` 实现）。
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0)
  const beforeBoundary = advanceMetronome(state, t, 0, 470, 0) // delta=15，估计窗口=30ms，距边界30ms
  assert.ok(beforeBoundary, '前瞻应该在边界前一帧（470ms，距边界 30ms）就排上')
  assert.equal(beforeBoundary!.boundaryTrackTimeMs, 500)

  const afterDroppedFrame = advanceMetronome(state, t, 0, 520, 0) // 模拟掉帧，直接跳到迟到 20ms 的那一帧
  assert.equal(afterDroppedFrame, null, '掉帧跳到 520ms（距边界 20ms）时不应该再触发一次——已经被前瞻排定过')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 1）：前瞻阈值必须把 outputLatencyMs 计入，否则
// AudioClock.contextTimeAtTrackTime() 不加 outputLatencyMs 的"到达时间轴"换算会把实际提前量
// 吃掉 outputLatencyMs 那么多——见 metronome.ts 本函数内「前瞻」一节的完整代数推导。
// -------------------------------------------------------------------------------------------

test('advanceMetronome: 前瞻阈值把 outputLatencyMs 计入——不补偿时排不进的窗口，补偿之后能排上', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })

  const state0 = createMetronomeState()
  for (let frameMs = 0; frameMs <= 350; frameMs += 15) advanceMetronome(state0, t, 0, frameMs, 0) // 估计窗口稳定在 30ms
  // timeMs=450：距下一拍边界（500）还有 50ms，超过 30ms 窗口——不补偿 outputLatency 时不该排。
  const withoutLatency = advanceMetronome(state0, t, 0, 450, 0)
  assert.equal(withoutLatency, null, '不补偿 outputLatency 时，50ms 超出 30ms 窗口，不应该排定')

  const state1 = createMetronomeState()
  for (let frameMs = 0; frameMs <= 350; frameMs += 15) advanceMetronome(state1, t, 0, frameMs, 32)
  // 同样距边界 50ms，outputLatencyMs=32 把阈值抬到 30+32=62ms，50 < 62——应该排上。
  const withLatency = advanceMetronome(state1, t, 0, 450, 32)
  assert.ok(withLatency, '把 outputLatencyMs 计入阈值之后，同样的 50ms 距离应该能排上——这正是核实第 2 轮缺陷 1 的修法')
  assert.equal(withLatency!.boundaryTrackTimeMs, 500)
})

test('advanceMetronome: outputLatencyMs 只影响"是否该排"的阈值，不改变排定目标 boundaryTrackTimeMs 本身', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 24d 号票修复轮 3b：一拍只排一次——outputLatencyMs=32 把阈值抬高之后，排定可能提前发生在循环
  // 内的某一帧（不再保证恰好是循环之后单独调用的那一帧），这里改成抓循环内第一个"排到 500 这一拍"
  // 的事件（frameMs=0 那一帧本身贴着 beatIndex=0 的反应式窗口，会先返回 boundaryTrackTimeMs=0，
  // 不是本用例要看的那次排定）。
  let event: ReturnType<typeof advanceMetronome> = null
  for (let frameMs = 0; frameMs <= 470 && event?.boundaryTrackTimeMs !== 500; frameMs += 15) event = advanceMetronome(state, t, 0, frameMs, 32)
  assert.ok(event, '在 470ms 之前应该已经排定过这一拍')
  assert.equal(event!.boundaryTrackTimeMs, 500, 'outputLatencyMs 只用于比较阈值，不参与 boundaryTrackTimeMs 的计算——那是纯粹的谱面时间轴位置')
})
