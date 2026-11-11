// 24f 号票：节拍器「前瞻窗口下限」在 `outputLatency > 0`（真实浏览器的常态）时的排定链路单测——
// 真实的 `AudioClock`（假 `AudioContext`，`outputLatency` = 64ms，量级取自本机 `--gpu` 实测的 56-72ms）+
// 真实的 `advanceMetronome` + 真实的 `SamplePlayer`，调用方的那几行胶水（`Gameplay.svelte`
// `advanceMutedMetronome`：`advanceMetronome(...)` → `clock.contextTimeAtTrackTime(...)` →
// `playMetronomeClick(...)`）在测试里逐字复刻。
//
// `metronome.test.mts` 只测纯函数（`outputLatencyMs` 只是个数字），测不到"窗口内的拍点换算成音频时刻后
// 是不是真的还在未来、`start(when)` 是不是在调用当场同步发生、暂停是不是把它取消"这条链——这里测。
// 用 `.mts` 的理由同 `AudioClock.test.mts`（不进 tsc、只靠 `node --test` 运行时断言）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioClock } from '../engine/AudioClock.ts'
import { AudioManager } from '../audio/AudioManager.ts'
import { SamplePlayer } from '../audio/SamplePlayer.ts'
import { advanceMetronome, createMetronomeState, lookaheadFloorMs } from './metronome.ts'
import type { TimingControlPoint } from '../beatmap/controlPoints.ts'

class FakeParam {
  value: number
  constructor(initial: number) {
    this.value = initial
  }
  setValueAtTime(): void {}
  setTargetAtTime(): void {}
  linearRampToValueAtTime(): void {}
  setValueCurveAtTime(): void {}
  cancelScheduledValues(): void {}
}

class FakeNode {
  gain = new FakeParam(1)
  pan = new FakeParam(0)
  connect(dest: unknown): unknown {
    return dest
  }
  disconnect(): void {}
}

class FakeSource {
  buffer: { duration: number } | null = null
  playbackRate = new FakeParam(1)
  onended: (() => void) | null = null
  /** `start(when)` 收到的 `when`；`undefined` = 没传（立即播放）；`null` = 还没 start。 */
  startedAt: number | undefined | null = null
  startedAtCtxTime: number | null = null
  stopped = false
  readonly ctx: FakeContext
  constructor(ctx: FakeContext) {
    this.ctx = ctx
  }
  connect(dest: unknown): unknown {
    return dest
  }
  disconnect(): void {}
  start(when?: number): void {
    this.startedAt = when
    this.startedAtCtxTime = this.ctx.currentTime
  }
  stop(): void {
    this.stopped = true
  }
}

class FakeContext {
  currentTime = 0
  baseLatency = 0.01
  outputLatency = 0.064
  state: 'running' = 'running'
  destination = {}
  sources: FakeSource[] = []
  addEventListener(): void {}
  removeEventListener(): void {}
  createGain(): FakeNode {
    return new FakeNode()
  }
  createStereoPanner(): FakeNode {
    return new FakeNode()
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource(this)
    this.sources.push(s)
    return s
  }
  resume(): Promise<void> {
    return Promise.resolve()
  }
  async decodeAudioData(buf: ArrayBuffer): Promise<{ duration: number }> {
    // 主音轨（空 ArrayBuffer）长；节拍器点击音（有字节）60ms。
    return { duration: buf.byteLength === 0 ? 120 : 0.06 }
  }
}

function tp(): TimingControlPoint {
  return { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false } as TimingControlPoint
}

async function setUp(outputLatencySec: number) {
  const ctx = new FakeContext()
  ctx.outputLatency = outputLatencySec
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = class {
    constructor() {
      return ctx
    }
  }
  const audio = new AudioManager()
  const clock = new AudioClock(ctx as unknown as AudioContext, { now: () => 0 })
  await clock.loadTrack(new ArrayBuffer(0))
  const player = new SamplePlayer({ audio })
  return { ctx, clock, player }
}

/** `Gameplay.svelte` `advanceMutedMetronome` 的逐字复刻（三行胶水）。 */
function step(state: ReturnType<typeof createMetronomeState>, clock: AudioClock, player: SamplePlayer): void {
  const nowMs = clock.getCurrentTimeMs()
  const event = advanceMetronome(state, tp(), 0, nowMs, clock.outputLatencyMs, clock.currentRate)
  if (event) player.playMetronomeClick(event.pitchMultiplier, clock.contextTimeAtTrackTime(event.boundaryTrackTimeMs), event.boundaryTrackTimeMs)
}

function metronomeSources(ctx: FakeContext): FakeSource[] {
  return ctx.sources.filter((s) => s.buffer && s.buffer.duration < 1)
}

test('24f outputLatency=64ms、1.0x：窗口 = 下限 + outputLatency × rate，窗口内的拍在调用当场同步 start(when)，when 在未来 d/r − L 处', async () => {
  const { ctx, clock, player } = await setUp(0.064)
  await player.warmMetronomeClick()
  ctx.currentTime = 10
  clock.play(-150, 1) // 拍点 0 在起播后 150ms（听到的时间轴）
  assert.equal(clock.outputLatencyMs, 64)

  ctx.currentTime = 10.02 // 起播后 20ms：d = 130ms，大于 1.0x 下限（114），但落在 下限 + outputLatency（178）之内
  assert.ok(130 > lookaheadFloorMs(1), '前提：这个距离单靠下限接不住')
  const state = createMetronomeState()
  step(state, clock, player)

  const sources = metronomeSources(ctx)
  assert.equal(sources.length, 1, '拍 0 应该已经排上了一个 source')
  const s = sources[0]!
  assert.ok(s.startedAt !== null, 'start() 必须在 playMetronomeClick 返回之前（同一个同步调用栈里）就发生，不能等微任务')
  assert.equal(typeof s.startedAt, 'number')
  assert.ok((s.startedAt as number) > ctx.currentTime, 'when 必须在未来')
  // 到达时刻比"听到"早 outputLatency（真实毫秒，D352：不除以速率）：真实提前量 = d/r − L = 130/1 − 64 = 66ms。
  assert.ok(Math.abs(((s.startedAt as number) - ctx.currentTime) * 1000 - 66) < 1e-6, `实际提前量 ${(((s.startedAt as number) - ctx.currentTime) * 1000).toFixed(6)}ms`)
  assert.equal(s.startedAtCtxTime, 10.02, 'start() 发生在当前这个 ctx 时刻（同步），不是之后')

  // 对照：同一个距离、outputLatency 不计入阈值时（outputLatencyMs=0）下限单独接不住 130ms。
  const control = advanceMetronome(createMetronomeState(), tp(), 0, -130, 0, 1)
  assert.equal(control, null, '对照：outputLatency 不计入时，130ms 在窗口外')
})

test('24f outputLatency=64ms、1.5x（DT）：下限按速率放大，窗口 = 下限 + L × r，真实提前量 = d/r − L（D352）', async () => {
  const { ctx, clock, player } = await setUp(0.064)
  await player.warmMetronomeClick()
  ctx.currentTime = 10
  clock.play(-300, 1.5) // 听到的时间轴上拍点 0 在起播后 200ms 真实时间处（300 / 1.5）
  assert.equal(clock.currentRate, 1.5)
  ctx.currentTime = 10.05 // 起播后真实 50ms，谱面时间前进 75ms，d = 225ms
  assert.ok(Math.abs(clock.getCurrentTimeMs() - -225) < 1e-6)
  assert.ok(225 > lookaheadFloorMs(1), '前提：1.0x 的下限接不住这个距离')
  assert.ok(225 <= lookaheadFloorMs(1.5) + 64 * 1.5, '前提：1.5x 的下限 + outputLatency × rate 接得住（179 + 96 = 275）')
  const state = createMetronomeState()
  step(state, clock, player)
  const s = metronomeSources(ctx)[0]!
  assert.ok(s, '拍 0 应该排上')
  assert.ok((s.startedAt as number) > ctx.currentTime)
  // D352：L 是真实毫秒，到达比听到早 64 真实 ms，不再除以速率。真实提前量 = d/r − L = 225/1.5 − 64 = 150 − 64 = 86ms。
  // 手算 when：play(-300, 1.5) 在 ctx 10：A = -300 + 64·1.5 = -204；contextTimeAtTrackTime(0) = 10 + (0 − (−204))/1500 = 10.136；
  // 当前 ctx 10.05 → 提前 86ms。（旧实现 (225 − 64)/1.5 = 107.333…ms：把 L 当成谱面毫秒除了一次速率。）
  assert.ok(Math.abs(((s.startedAt as number) - ctx.currentTime) * 1000 - 86) < 1e-6, `实际提前量 ${(((s.startedAt as number) - ctx.currentTime) * 1000).toFixed(6)}ms`)
})

test('D352 触发阈值里的 outputLatency 乘速率：1.5x、L = 64，d = 260 排上（下限 179 + 96 = 275 ≥ 260，不乘速率只有 243），d = 280 不排', async () => {
  // 下限 lookaheadFloorMs(1.5) = 1.5·130 − 16 = 179。阈值 = 179 + L·r = 179 + 64·1.5 = 275（谱面 ms）。
  // d = 260：新阈值内；旧阈值 179 + 64 = 243 之外（旧实现不排）。d = 280：两者都在窗口外。
  // d = 260 排上后的真实提前量 = 260/1.5 − 64 = 173.333… − 64 = 109.333…ms，必须在未来。
  assert.equal(lookaheadFloorMs(1.5), 179)
  const outside = advanceMetronome(createMetronomeState(), tp(), 0, -280, 64, 1.5)
  assert.equal(outside, null, 'd = 280 > 275，窗口外')

  const { ctx, clock, player } = await setUp(0.064)
  await player.warmMetronomeClick()
  ctx.currentTime = 10
  clock.play(-260, 1.5)
  const state = createMetronomeState()
  step(state, clock, player)
  const s = metronomeSources(ctx)[0]!
  assert.ok(s, 'd = 260 在乘了速率的窗口 275 之内，应该排上')
  assert.ok(Math.abs(((s.startedAt as number) - ctx.currentTime) * 1000 - (260 / 1.5 - 64)) < 1e-6, `实际提前量 ${(((s.startedAt as number) - ctx.currentTime) * 1000).toFixed(6)}ms，期望 109.333…`)
})

test('24f 暂停（stopAllLoops）取消窗口内已排定、尚未起播的拍——暂停之后不会再有节拍器 source 发声；已经起播的不被截断', async () => {
  const { ctx, clock, player } = await setUp(0.064)
  await player.warmMetronomeClick()
  ctx.currentTime = 10
  clock.play(-150, 1)
  ctx.currentTime = 10.02
  const state = createMetronomeState()
  step(state, clock, player)
  const s = metronomeSources(ctx)[0]!
  assert.ok((s.startedAt as number) > ctx.currentTime, '前提：这一拍已排到未来、尚未起播')
  assert.equal(player.getMetronomeClickCount(), 1)

  player.stopAllLoops() // Gameplay.svelte 暂停路径（:463）
  assert.equal(s.stopped, true, '尚未起播的排定必须被 stop() 取消')
  assert.equal(player.getMetronomeClickCount(), 0, '被取消的排定不计入"真正响过"')

  // 暂停期间时钟停了、调用方不再喂帧；就算之后墙钟走过这一拍，也不会有任何新的 start。
  clock.pause()
  const before = metronomeSources(ctx).length
  ctx.currentTime = 11
  assert.equal(metronomeSources(ctx).length, before, '暂停之后没有新的节拍器 source')
})

test('24f 重复调用同一拍（窗口内每帧都会再调一次）不会重复建 source', async () => {
  const { ctx, clock, player } = await setUp(0.064)
  await player.warmMetronomeClick()
  ctx.currentTime = 10
  clock.play(-150, 1)
  const state = createMetronomeState()
  for (const t of [10.02, 10.05, 10.08]) {
    ctx.currentTime = t
    step(state, clock, player)
  }
  assert.equal(metronomeSources(ctx).length, 1, '同一拍在窗口内被连续调用三次，只建一个 source')
})
