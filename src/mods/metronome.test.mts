// 24b 号票：`metronome.ts` 纯计算单测。数值逐字对照票面/文件头注释引用的官方源码行为
// （`BeatSyncedContainer.cs`、`MetronomeBeat.cs`，`pinned-b11b274d`/`pinned-framework-2026.629.0`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DESIGN_FRAME_GAP_MS, advanceMetronome, beatIndexAt, createMetronomeState, lookaheadFloorMs } from './metronome.ts'
import type { TimingControlPoint } from '../beatmap/controlPoints.ts'

/** 24f：1.0x 下的前瞻窗口下限（谱面 ms）。下面大多数 24f 之前的用例都在 1.0x 下写，rate 参数一律传 1。 */
const FLOOR_1X_MS = lookaheadFloorMs(1)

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
  const firstHit = 4000
  // 一整小节 = 500*4 = 2000ms，提前起播时刻 = 2000。
  // 1500 这一拍贴着自己的拍点也不响（早于门槛）。
  assert.equal(advanceMetronome(createMetronomeState(), t, firstHit, 1500, 0, 1), null)
  // 115：1999 这一帧返回的是 2000 这一拍的前瞻排定（在 2000 响，不早于门槛）；此前整帧返回 null，门槛那一拍只能等反应式分支。
  const state = createMetronomeState()
  assert.deepEqual(advanceMetronome(state, t, firstHit, 1999, 0, 1), { pitchMultiplier: 1, boundaryTrackTimeMs: 2000 })
})

test('advanceMetronome: downbeat 用 pitchMultiplier=1，其余拍 0.5；boundaryTrackTimeMs 是这一拍自己的谱面时刻', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const firstHit = 0
  const state = createMetronomeState()
  const beat0 = advanceMetronome(state, t, firstHit, 0, 0, 1)
  assert.deepEqual(beat0, { pitchMultiplier: 1, boundaryTrackTimeMs: 0 })
  const beat1 = advanceMetronome(state, t, firstHit, 500, 0, 1)
  assert.deepEqual(beat1, { pitchMultiplier: 0.5, boundaryTrackTimeMs: 500 })
  const beat4 = advanceMetronome(state, t, firstHit, 2000, 0, 1)
  assert.deepEqual(beat4, { pitchMultiplier: 1, boundaryTrackTimeMs: 2000 }) // beatIndex=4, 4%4===0
})

// ppy/osu PR 38997：`BeatSyncedContainer.MinimumBeatLength` 缺省 50 ms（latest-20261126:BeatSyncedContainer.cs:72），
// `MetronomeBeat` 不设它，所以拍长低于 50 ms 就翻倍（:130-131）。BL 20 ms：20 → 40 → 80，拍号与拍点按 80 ms 步长算。
test('beatIndexAt: BL 20 ms 按翻倍后的 80 ms 步长数拍（MinimumBeatLength = 50）', () => {
  const t = tp({ time: 0, beatLength: 20 })
  assert.equal(beatIndexAt(t, 1000), 12) // trunc(1000 / 80)
  assert.equal(beatIndexAt(t, 79), 0)
  assert.equal(beatIndexAt(t, 80), 1)
})

test('advanceMetronome: BL 20 ms 的拍点在 80 ms 步长上，音高按翻倍后的拍号判；门槛仍用计时点原拍长', () => {
  const t = tp({ time: 0, beatLength: 20, timeSignature: 4 })
  const state = createMetronomeState()
  // 1361：步长 80 下是第 17 拍（1360），17 % 4 = 1 → 半音高；若按 20 ms 数则是第 68 拍、音高 1。
  assert.deepEqual(advanceMetronome(state, t, 0, 1361, 0, 1), { pitchMultiplier: 0.5, boundaryTrackTimeMs: 1360 })
  // 门槛：firstHit = 1000，一小节 = 20 × 4 = 80 ms（计时点原拍长，MetronomeBeat.OnNewBeat 读 timingPoint.BeatLength）；1360 在 920 之后，放行。
  const early = createMetronomeState()
  assert.equal(advanceMetronome(early, t, 100000, 1361, 0, 1), null, '早于第一个物件前一小节：不响')
})

test('advanceMetronome: 同一拍在多帧内重复调用只触发一次', () => {
  const t = tp()
  const state = createMetronomeState()
  const first = advanceMetronome(state, t, 0, 0, 0, 1)
  assert.notEqual(first, null)
  const second = advanceMetronome(state, t, 0, 5, 0, 1) // 仍在 beatIndex=0 这一拍内
  assert.equal(second, null)
})

test('advanceMetronome: seek 大幅跳变导致不贴拍点边界时不触发（MISTIMED_ALLOWANCE=16ms）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 跳到 beatIndex=10 的拍中间（250ms 偏移，远超 16ms 门槛）
  const result = advanceMetronome(state, t, 0, 5250, 0, 1)
  assert.equal(result, null)
})

test('advanceMetronome: seek 落在贴着拍点边界处仍然触发', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  const result = advanceMetronome(state, t, 0, 5001, 0, 1) // beatIndex=10, 距边界仅 1ms
  assert.notEqual(result, null)
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 1（leader 第二次裁定）：前瞻调度改用谱面时间自适应窗口，不再需要调用方显式传
// `rate`——见 `metronome.ts` 文件头注释。`advanceMetronome` 现在只有 4 个参数（去掉了 `rate`）。
// -------------------------------------------------------------------------------------------

test('advanceMetronome: 还没有任何历史步长时（本局第一次调用）前瞻窗口取下限，不是 0（24f）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 第一次调用就已经贴近边界（距边界 20ms），recentFrameDeltaMs 还是空的。24f 之前窗口恒为 0，这一拍
  // 只能等下一次调用——而开局头几次调用之间实测会隔 79-94ms，下一次调用时它已经迟到 > 16ms，永久丢失。
  const event = advanceMetronome(state, t, 0, 480, 0, 1)
  assert.ok(event, '没有历史时也必须把近在咫尺的下一拍排上')
  assert.equal(event!.boundaryTrackTimeMs, 500)
})

test('advanceMetronome: 建立稳定帧节奏之后，距下一拍边界在估计窗口内时前瞻排定（返回这一拍的 boundaryTrackTimeMs）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 用连续的 15ms 帧节奏铺到边界附近（不直接跳到目标时刻——一次性大步长本身会被记进历史、
  // 污染窗口估计，见 `estimatedLookaheadMs` 文档"先取后记"顺序的注释）——估计窗口稳定在
  // max(15,15,15)*2=30ms。
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0, 1)
  // timeMs=470：距下一拍边界（500）还有 30ms，落在 30ms 的估计窗口内。
  const event = advanceMetronome(state, t, 0, 470, 0, 1)
  assert.ok(event, '应该前瞻排定下一拍')
  assert.equal(event!.pitchMultiplier, 0.5, 'beatIndex=1，4%4!==0，非 downbeat')
  assert.equal(event!.boundaryTrackTimeMs, 500, '排定的应该是这一拍自己的谱面时刻，不是当前时刻')
})

test('advanceMetronome: 距下一拍边界超过窗口（估计值与下限的较大者）时不排定（避免排得太早）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 150; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0, 1) // 估计窗口稳定在 30ms，低于下限
  // 距下一拍边界比下限多 20ms：窗口是下限（估计值 30ms 更小），所以不排。
  const event = advanceMetronome(state, t, 0, 500 - FLOOR_1X_MS - 20, 0, 1)
  assert.equal(event, null)
})

test('advanceMetronome: 估计窗口随观测到的帧步长自适应放大，超过下限时以估计值为准（不需要显式传 rate）', () => {
  const t = tp({ time: 0, beatLength: 1000, timeSignature: 4 })
  const state = createMetronomeState()
  // 每帧步长 150ms（谱面时间以很高的速率推进，或主线程持续卡顿）——估计窗口 = 150*2 = 300ms，
  // 超过下限（FLOOR_1X_MS），自动吸收了"更快的速率"，不需要任何参数告诉它当前 rate 是多少。
  advanceMetronome(state, t, 0, 0, 0, 1)
  advanceMetronome(state, t, 0, 150, 0, 1)
  advanceMetronome(state, t, 0, 300, 0, 1)
  assert.ok(300 > FLOOR_1X_MS, '前提：估计窗口确实比下限宽，否则这条用例分辨不出估计值在起作用')
  // 此刻历史是 [150,150]，窗口 300ms（先取后记）。timeMs=650：距下一拍边界（1000）350ms，窗口外。
  assert.equal(advanceMetronome(state, t, 0, 650, 0, 1), null, '距 350ms，超过估计窗口 300ms')
  // 上一次调用的步长 350 进了历史，窗口变成 700ms——这是"先取后记"之后窗口随大步长放大的预期行为。
  // timeMs=720：距 280ms，落在窗口内；而下限（更小）单独接不住 280ms 这个距离。
  const event = advanceMetronome(state, t, 0, 720, 0, 1)
  assert.ok(event, '距 280ms，落在估计窗口内，而下限单独接不住这个距离')
  assert.equal(event!.boundaryTrackTimeMs, 1000)
})

test('advanceMetronome: 前瞻分支不设"只排一次"门槛——同一拍在窗口内的连续多帧都会重新返回同一个事件', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  advanceMetronome(state, t, 0, 0, 0, 1)
  advanceMetronome(state, t, 0, 15, 0, 1)
  advanceMetronome(state, t, 0, 30, 0, 1) // 估计窗口 30ms

  const first = advanceMetronome(state, t, 0, 475, 0, 1) // 距边界 25ms，进窗口——第一次排定。
  assert.ok(first)
  assert.equal(first!.boundaryTrackTimeMs, 500)

  // 24d 号票修复轮 4（核实第 3 轮，leader 裁定修法 B）：撤销修复轮 3b 加的"只排一次"门槛——
  // 见 metronome.ts 文件头注释"暂停恰好落在已排未响窗口内"一节，那道门槛与
  // `SamplePlayer.#pendingMetronomeByBeat` 是两份可能失步的状态，暂停恰好落在"已排未响"窗口内
  // 会让这一拍永远排不回来（核实方 P-resume 4/4 复现）。本函数恢复成每帧都重新返回同一拍的
  // 事件，"同一拍只建一个 source"这件事完全交给 `SamplePlayer` 的 `has(beatKey)` 判断。
  const second = advanceMetronome(state, t, 0, 490, 0, 1) // 距边界 10ms，仍在窗口内。
  assert.ok(second, '仍在窗口内应该继续返回同一拍的事件，供调用方按 beatKey 去重')
  assert.equal(second!.boundaryTrackTimeMs, 500)
})

test('advanceMetronome: 已经前瞻排定过的拍，真正到达自己的官方窗口时不会再触发一次（不双响）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0, 1)

  const scheduled = advanceMetronome(state, t, 0, 470, 0, 1)
  assert.ok(scheduled, '前提：这一拍确实被前瞻排定了')

  // 时间真正推进到 beatIndex=1 自己的官方窗口内（500ms 整，sinceLastBeat=0）——不应该再触发一次，
  // 因为它已经被前瞻调度处理过；重新触发就是双响（一次来自前瞻调度真正响起的 Web Audio 排定，
  // 一次来自这里误判成"新的一拍落进了窗口"）。
  const arrived = advanceMetronome(state, t, 0, 500, 0, 1)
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
  const reactiveOnlyResult = advanceMetronome(reactiveOnlyState, t, 0, 520, 0, 1)
  assert.equal(reactiveOnlyResult, null, '前提：只反应式判定确实会漏掉这一拍（距边界 20ms > 16ms）')

  // 实验组：先用正常的 15ms 帧节奏建立"最近几帧步长"的估计，边界前一帧（470ms，距边界 30ms，
  // 落在 30ms 估计窗口内）应该被前瞻捕获；随后模拟掉帧，直接跳到 520ms（距边界 20ms，若没有
  // 前瞻会漏）——这一帧不应该再触发一次（已经在 470ms 那一帧排定过，`wasScheduled` 拦下反应式
  // 分支，见 `advanceMetronome` 实现）。
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 455; frameMs += 15) advanceMetronome(state, t, 0, frameMs, 0, 1)
  const beforeBoundary = advanceMetronome(state, t, 0, 470, 0, 1) // delta=15，估计窗口=30ms，距边界30ms
  assert.ok(beforeBoundary, '前瞻应该在边界前一帧（470ms，距边界 30ms）就排上')
  assert.equal(beforeBoundary!.boundaryTrackTimeMs, 500)

  const afterDroppedFrame = advanceMetronome(state, t, 0, 520, 0, 1) // 模拟掉帧，直接跳到迟到 20ms 的那一帧
  assert.equal(afterDroppedFrame, null, '掉帧跳到 520ms（距边界 20ms）时不应该再触发一次——已经被前瞻排定过')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 1）：前瞻阈值必须把 outputLatencyMs 计入，否则
// AudioClock.contextTimeAtTrackTime() 不加 outputLatencyMs 的"到达时间轴"换算会把实际提前量
// 吃掉 outputLatencyMs 那么多——见 metronome.ts 本函数内「前瞻」一节的完整代数推导。
// -------------------------------------------------------------------------------------------

test('advanceMetronome: 前瞻阈值把 outputLatencyMs 计入——不补偿时排不进的窗口，补偿之后能排上', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })

  // 24f：窗口下限（FLOOR_1X_MS）之下的距离不再需要靠 outputLatency 才能排上，所以用"比下限多 20ms"
  // 的距离来分辨 outputLatency 是否计入阈值。边界在 500。
  const timeMs = 500 - FLOOR_1X_MS - 20
  const state0 = createMetronomeState()
  for (let frameMs = 0; frameMs <= 150; frameMs += 15) advanceMetronome(state0, t, 0, frameMs, 0, 1) // 估计窗口稳定在 30ms，低于下限
  const withoutLatency = advanceMetronome(state0, t, 0, timeMs, 0, 1)
  assert.equal(withoutLatency, null, '不补偿 outputLatency 时，距离比窗口（下限）多 20ms，不应该排定')

  const state1 = createMetronomeState()
  for (let frameMs = 0; frameMs <= 150; frameMs += 15) advanceMetronome(state1, t, 0, frameMs, 32, 1)
  // 同样的距离，outputLatencyMs=32 把阈值抬到 下限+32，20 < 32——应该排上。
  const withLatency = advanceMetronome(state1, t, 0, timeMs, 32, 1)
  assert.ok(withLatency, '把 outputLatencyMs 计入阈值之后，同样的距离应该能排上——这正是核实第 2 轮缺陷 1 的修法')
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
  for (let frameMs = 0; frameMs <= 470 && event?.boundaryTrackTimeMs !== 500; frameMs += 15) event = advanceMetronome(state, t, 0, frameMs, 32, 1)
  assert.ok(event, '在 470ms 之前应该已经排定过这一拍')
  assert.equal(event!.boundaryTrackTimeMs, 500, 'outputLatencyMs 只用于比较阈值，不参与 boundaryTrackTimeMs 的计算——那是纯粹的谱面时间轴位置')
})

// -------------------------------------------------------------------------------------------
// 24f 号票：前瞻窗口下限。判据与数据见 metronome.ts 文件头「24f 号票」一节。
// -------------------------------------------------------------------------------------------

test('24f 开局：头两次调用之间隔了一次长停顿，夹在中间的拍在停顿开始之前（第 1 次调用）就排上，第 2 次调用不再重复', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 复现诊断记录的开局：第 1 次调用在边界前 75ms（还没有任何历史），随后一次 105ms 的停顿，第 2 次调用时
  // 边界已经过去 30ms（> MISTIMED_ALLOWANCE 16ms）。24f 之前：第 1 次调用窗口为 0 不排，第 2 次调用
  // 看到的是"迟到 30ms 的新拍"，标记已处理、不发事件——这一拍永久丢失。
  assert.ok(75 <= FLOOR_1X_MS, '前提：第 1 次调用的距离在下限之内')
  const first = advanceMetronome(state, t, 0, -75, 0, 1)
  assert.ok(first, '第 1 次调用（无历史）必须把 75ms 之后的边界排上')
  assert.equal(first!.boundaryTrackTimeMs, 0)
  assert.equal(first!.pitchMultiplier, 1, 'beatIndex=0，downbeat')
  const second = advanceMetronome(state, t, 0, 30, 0, 1)
  assert.equal(second, null, '这一拍第 1 次调用已经排定，第 2 次调用（迟到 30ms）不补发、不双响')
})

test('24f 下限边界：距离恰好等于下限（outputLatency=0）时排上，多 1ms 时不排', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const inside = advanceMetronome(createMetronomeState(), t, 0, 500 - FLOOR_1X_MS, 0, 1)
  assert.ok(inside, '距离 = 下限，落在窗口内')
  assert.equal(inside!.boundaryTrackTimeMs, 500)
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 500 - FLOOR_1X_MS - 1, 0, 1), null, '距离 = 下限 + 1，窗口外')
})

test('24f 稳态：正常帧节奏（估计窗口 < 下限）下，下限接住估计窗口接不住的停顿', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 每 30ms 一帧一路走到离边界 FLOOR_1X_MS - 4 处：估计窗口一直是 60ms，下限更宽。
  assert.ok(60 < FLOOR_1X_MS - 10, '前提：估计窗口 60ms 比下限小得多')
  const lastStep = 500 - (FLOOR_1X_MS - 4)
  let last = null
  for (let frameMs = 0; frameMs <= lastStep + 30; frameMs += 30) {
    const e = advanceMetronome(state, t, 0, frameMs, 0, 1)
    if (e && e.boundaryTrackTimeMs === 500) { last = { frameMs, e }; break } // frameMs=0 那一帧是第 0 拍自己的反应式触发，不算
  }
  assert.ok(last, '距边界进入下限之后，必须在停顿开始之前（仍是正常帧节奏的这一帧）把这一拍排上')
  assert.equal(last!.e.boundaryTrackTimeMs, 500)
  assert.ok(500 - last!.frameMs > 60, '排定发生在旧窗口（60ms）还够不着的距离上——这正是下限的作用')
  const afterStall = advanceMetronome(state, t, 0, 500 + 40, 0, 1) // 随后一次长停顿：这一拍已经迟到 40ms
  assert.equal(afterStall, null, '停顿之后不补发（官方语义）、也不双响')
})

test('24f 不补发：窗口之外的拍被一次长停顿越过时，按官方语义跳过（本修复不做"迟到也补发"）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 150; frameMs += 30) advanceMetronome(state, t, 0, frameMs, 0, 1)
  // 距边界比窗口多 10ms：排不上；随后停顿让这一拍迟到 30ms（> 16ms）——官方 AllowMistimedEventFiring=false 同样跳过。
  const tooFar = advanceMetronome(state, t, 0, 500 - FLOOR_1X_MS - 10, 0, 1)
  assert.equal(tooFar, null)
  const late = advanceMetronome(state, t, 0, 530, 0, 1)
  assert.equal(late, null, '迟到 30ms 的拍不补发')
  // 下一拍照常响：停顿过去之后恢复正常。
  const next = advanceMetronome(state, t, 0, 1000 - FLOOR_1X_MS + 5, 0, 1)
  assert.ok(next, '下一拍不受影响')
  assert.equal(next!.boundaryTrackTimeMs, 1000)
})

test('24f 窗口外的拍仍然可以被反应式分支接住（迟到 < 16ms 的原有行为不变）', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  for (let frameMs = 0; frameMs <= 150; frameMs += 30) advanceMetronome(state, t, 0, frameMs, 0, 1)
  assert.equal(advanceMetronome(state, t, 0, 500 - FLOOR_1X_MS - 10, 0, 1), null, '窗口外，不排')
  const reactive = advanceMetronome(state, t, 0, 510, 0, 1) // 迟到 10ms，< 16ms
  assert.ok(reactive, '迟到 < 16ms 由反应式分支触发，与修复前一致')
  assert.equal(reactive!.boundaryTrackTimeMs, 500)
})

test('24f 估计窗口超过下限时以估计值为准（下限不是上限、不压低已观测到的窗口）', () => {
  const step = FLOOR_1X_MS
  const beatLength = 20 * step
  const t = tp({ time: 0, beatLength, timeSignature: 4 })
  const state = createMetronomeState()
  // 步长 = 下限本身 ⇒ 估计窗口 = 2 × 下限。
  advanceMetronome(state, t, 0, 0, 0, 1)
  advanceMetronome(state, t, 0, step, 0, 1)
  advanceMetronome(state, t, 0, 2 * step, 0, 1)
  // 距边界 1.5 × 下限：落在估计窗口（2 × 下限）内，下限单独接不住。
  const event = advanceMetronome(state, t, 0, beatLength - 1.5 * step, 0, 1)
  assert.ok(event, '估计窗口比下限宽时，必须按估计窗口排')
  assert.equal(event!.boundaryTrackTimeMs, beatLength)
})

test('24f 重开：新建的状态（历史为空）与开局一样吃到下限', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  // 跑一段把历史填满的游玩，再"重开"（Gameplay.svelte 的 setUpMutedMod 每局新建状态）。
  const used = createMetronomeState()
  for (let frameMs = 0; frameMs <= 300; frameMs += 30) advanceMetronome(used, t, 0, frameMs, 0, 1)
  const fresh = createMetronomeState()
  const event = advanceMetronome(fresh, t, 0, 500 - FLOOR_1X_MS + 5, 0, 1)
  assert.ok(event, '新状态没有历史，窗口仍然是下限')
})

test('24f 下限公式：lookaheadFloorMs(r) = r × DESIGN_FRAME_GAP_MS − 16（速率 r 是谱面 ms / 真实 ms）', () => {
  for (const r of [0.75, 1, 1.5, 2]) {
    assert.equal(lookaheadFloorMs(r), r * DESIGN_FRAME_GAP_MS - 16, `r=${r}`)
  }
  assert.ok(lookaheadFloorMs(2) > lookaheadFloorMs(1.5) && lookaheadFloorMs(1.5) > lookaheadFloorMs(1) && lookaheadFloorMs(1) > lookaheadFloorMs(0.75), '下限随速率单调增大')
  assert.equal(advanceMetronome.length, 6, 'rate 与 outputLatencyMs 一样是必填参数：第 6 个形参，没有默认值（有默认值时 Function.length 会少算）')
})

test('24f 速率不是有限正数时下限退回 0（不返回 NaN/Infinity），窗口只剩观测值', () => {
  for (const r of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(lookaheadFloorMs(r), 0, `r=${r}`)
  }
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  // 无历史 + 无效速率：下限为 0，窗口为 0，距边界 20ms 的拍也不预排（回到 24f 之前的行为，而不是每帧乱排）。
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 480, 0, Number.NaN), null)
  // D352：触发阈值里输出延迟那一项是 outputLatencyMs × rate，速率无效时按 0 算——不让 NaN 进比较（NaN 比较恒为假 = 每帧都排）。
  for (const r of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(advanceMetronome(createMetronomeState(), t, 0, 480, 32, r), null, `r=${r}：输出延迟 32ms 也不能把窗口算成 NaN`)
  }
})

test('24f 窗口随当前速率缩放：同一个距离，高速率的窗口接得住、低速率的接不住', () => {
  const t = tp({ time: 0, beatLength: 1000, timeSignature: 4 })
  // 距边界 d 落在 lookaheadFloorMs(1) 与 lookaheadFloorMs(2) 之间。
  const d = Math.round((lookaheadFloorMs(1) + lookaheadFloorMs(2)) / 2)
  assert.ok(lookaheadFloorMs(1) < d && d < lookaheadFloorMs(2))
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 1000 - d, 0, 1), null, '1.0x：窗口接不住')
  const fast = advanceMetronome(createMetronomeState(), t, 0, 1000 - d, 0, 2)
  assert.ok(fast, '2.0x：窗口接得住')
  assert.equal(fast!.boundaryTrackTimeMs, 1000, '速率只决定窗口大小，不改变拍点位置')
  // 0.75x：窗口比 1.0x 窄——1.0x 下恰好排得上的距离，在 0.75x 下排不上。
  const dEdge = lookaheadFloorMs(1)
  assert.ok(advanceMetronome(createMetronomeState(), t, 0, 1000 - dEdge, 0, 1), '1.0x 边界上排得上')
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 1000 - dEdge, 0, 0.75), null, '0.75x 窗口更窄')
})

test('24f 速率只用来给窗口定大小：观测步长大于下限时与速率无关（谱面时间已经隐含了速率）', () => {
  const t = tp({ time: 0, beatLength: 4000, timeSignature: 4 })
  const mk = (rate: number) => {
    const st = createMetronomeState()
    for (const ms of [0, 300, 600, 900]) advanceMetronome(st, t, 0, ms, 0, rate) // 步长 300ms，观测窗口 600ms，> 任何一个常见速率的下限
    return st
  }
  // 距边界 500ms：落在观测窗口 600ms 内。
  const a = advanceMetronome(mk(1), t, 0, 3500, 0, 1)
  const b = advanceMetronome(mk(0.75), t, 0, 3500, 0, 0.75)
  assert.ok(a && b, '观测窗口足够宽时，两个速率都排得上')
})
test('24f 恢复 / seek 回退：重复调用与回退不产生有效步长，窗口也不会掉回 0', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  // 暂停恢复后第一次调用的谱面时间紧接着暂停前最后一次（步长 ~0）、seek 回退得到负步长——
  // `recordFrameDelta` 都不计入历史，历史可能一直为空。窗口不依赖历史，所以仍然是下限。
  advanceMetronome(state, t, 0, 100, 0, 1)
  advanceMetronome(state, t, 0, 100, 0, 1) // 同一时刻重复调用：步长 0
  advanceMetronome(state, t, 0, 90, 0, 1) // 回退：步长 < 0
  assert.deepEqual(state.recentFrameDeltaMs, [], '前提：历史仍然为空')
  const event = advanceMetronome(state, t, 0, 500 - FLOOR_1X_MS + 5, 0, 1)
  assert.ok(event, '历史为空时窗口也不是 0')
})

// -------------------------------------------------------------------------------------------
// 115：官方 `AllowMistimedEventFiring = false`（`MetronomeBeat.cs:24`）跳过的是「离自己那一拍超过 MISTIMED_ALLOWANCE 才响」的点击
// （`BeatSyncedContainer.cs` 文档：「cases where the event is to be fired more than MISTIMED_ALLOWANCE from the related beat will be skipped」）。
// 官方的点击与主音轨走同一条输出管线，`TimeSinceLastBeat` 就是点击相对这一拍晚了多少；本仓 `timeMs` 是听到的时间（已减输出延迟），
// 点击真正相对这一拍晚多少要在到达时间轴上量：`timeMs + outputLatencyMs × rate − 拍点`（推导见 `advanceMetronome` 的「前瞻」一节）。
// -------------------------------------------------------------------------------------------

test('115 开局拍与起播重合：听到的时间刚过拍点 5ms、输出延迟 32ms 时这一拍会晚 37ms 才响，按官方语义跳过，不发事件', () => {
  // 24d / 24f 误差用例的夹具：第一个物件 500 → 节拍器门槛 = 500 − 500×4 = −1500，起播也在 −1500（`first − 2000`）。
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const state = createMetronomeState()
  assert.equal(advanceMetronome(state, t, 500, -1495, 32, 1), null, '起播后第一帧：−1500 这一拍的点击此刻才能起播，比拍点晚 5 + 32 = 37ms ≥ 16ms')
  assert.equal(advanceMetronome(state, t, 500, -1488, 32, 1), null, '之后的帧也不补发')
  // 下一拍照常前瞻排定（到达时间轴上距 −1000 不超过下限）。
  let next = null
  for (let ms = -1480; ms <= -1000 && next === null; ms += 16) next = advanceMetronome(state, t, 500, ms, 32, 1)
  assert.ok(next, '−1000 这一拍照常排上')
  assert.equal(next!.boundaryTrackTimeMs, -1000)
})

test('115 反应式分支的 16ms 量在到达时间轴上：听到的迟到 + 输出延迟 × 速率 < 16 才响', () => {
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  // 输出延迟 10ms：听到的时间晚 5ms → 点击晚 15ms，响；晚 7ms → 17ms，不响。
  assert.ok(advanceMetronome(createMetronomeState(), t, 0, 505, 10, 1), '5 + 10 = 15 < 16，响')
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 507, 10, 1), null, '7 + 10 = 17 ≥ 16，不响')
  // 输出延迟是真实 ms，换成谱面 ms 乘速率：1.5x 下 10ms 延迟 = 15 谱面 ms，听到晚 2ms → 17，不响。
  assert.equal(advanceMetronome(createMetronomeState(), t, 0, 502, 10, 1.5), null, '2 + 10 × 1.5 = 17 ≥ 16，不响')
  assert.ok(advanceMetronome(createMetronomeState(), t, 0, 502, 10, 1), '同一个距离在 1.0x 下是 12，响')
})

test('115 节拍器第一拍（第一个物件前一整小节）能提前排定：门槛按「这一拍响的时刻」判，不按「这一帧听到的时刻」判', () => {
  // 官方 `MetronomeBeat.OnNewBeat`：`Clock.CurrentTime < firstHitTime − BeatLength × 拍号` 就不响——判的是点击发声那一刻的时钟。
  // 前瞻排定的点击在自己的拍点上响，所以门槛那一拍（2000）在 2000 响，照官方要响；它不能因为排定发生在 2000 之前就被挡掉——
  // 挡掉之后只剩反应式分支，输出延迟 32ms 下它必然晚 ≥ 32ms（上一条用例的跳过规则），第一拍就永远不响。
  const t = tp({ time: 0, beatLength: 500, timeSignature: 4 })
  const firstHit = 4000
  const state = createMetronomeState()
  const events: number[] = []
  for (let ms = 1600; ms <= 2100; ms += 16) {
    const e = advanceMetronome(state, t, firstHit, ms, 32, 1)
    if (e) events.push(e.boundaryTrackTimeMs)
  }
  assert.ok(events.includes(2000), `门槛那一拍（2000）要被前瞻排上，实际事件：${JSON.stringify(events)}`)
  assert.ok(events.every((b) => b >= 2000), `门槛之前的拍（1500）不响，实际事件：${JSON.stringify(events)}`)
})
