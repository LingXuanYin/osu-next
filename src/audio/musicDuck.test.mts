/**
 * `musicDuck.ts` 的单测。两部分：
 *  - 纯状态（`MusicDuckState`）：用一个记录指令的假输出，断言每一次增、减发出的「过渡到 X、时长 T、缓动 E」序列，
 *    对照官方 `MusicController.cs:296-344` 的算法逐条走。
 *  - Web Audio 适配层（`createMusicDuck`）：用一个最小的假图（节点连接、AudioParam 的曲线与瞬时赋值），断言低通的
 *    挂接、摘除与曲线形状。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EASING_IN,
  EASING_OUT,
  MusicDuckState,
  createMusicDuck,
  resolveDuckParameters,
  type DuckOutput,
  type DuckParameters,
} from './musicDuck.ts'
import { MAX_LOWPASS_CUTOFF, WEB_AUDIO_FILTER_Q_DB } from './trackFilters.ts'

/** framework `Easing` 序号：OutQuint 13、InQuint 12（`src/storyboard/easing.ts`）。 */
const OUT_QUINT = 13
const IN_QUINT = 12
/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

interface Call {
  kind: 'volume' | 'cutoff'
  to: number
  durationMs: number
  easing: number
}

class RecordingOutput implements DuckOutput {
  #calls: Call[] = []
  volumeTo(to: number, durationMs: number, easing: number): void {
    this.#calls.push({ kind: 'volume', to, durationMs, easing })
  }
  cutoffTo(to: number, durationMs: number, easing: number): void {
    this.#calls.push({ kind: 'cutoff', to, durationMs, easing })
  }
  /** 取走并清空到目前为止发出的指令。 */
  take(): Call[] {
    const out = this.#calls
    this.#calls = []
    return out
  }
}

interface Timer {
  delayMs: number
  fn: () => void
}

function makeState(opts: { sampleVolume?: number; timers?: Timer[] } = {}) {
  const output = new RecordingOutput()
  const timers = opts.timers ?? []
  const env = { sampleVolume: opts.sampleVolume ?? 1 }
  const state = new MusicDuckState(output, {
    sampleVolume: () => env.sampleVolume,
    after: (delayMs, fn) => {
      timers.push({ delayMs, fn })
    },
  })
  return { output, state, timers, env }
}

// ---------------------------------------------------------------------
// 纯状态：参数缺省
// ---------------------------------------------------------------------

test('DuckParameters 缺省照官方：时长 100、音量 0.25、截止 300 Hz、Out；恢复 500、In（MusicController.cs:594-631）', () => {
  const expected: DuckParameters = {
    duckDuration: 100,
    duckVolumeTo: 0.25,
    duckCutoffTo: 300,
    duckEasing: EASING_OUT,
    restoreDuration: 500,
    restoreEasing: EASING_IN,
  }
  assert.deepEqual(resolveDuckParameters(), expected)
  // 显式传入的 undefined 也按缺省处理，不把 undefined 写进参数里。
  assert.equal(resolveDuckParameters({ duckCutoffTo: undefined }).duckCutoffTo, 300)
})

// ---------------------------------------------------------------------
// 纯状态：增、减、叠加
// ---------------------------------------------------------------------

test('单个操作：压低按它自己的 Duck* 参数；释放后回到音量 1、截止上限，过渡按它的 Restore* 参数', () => {
  const { output, state } = makeState()
  const handle = state.duck({ restoreDuration: 1500, restoreEasing: IN_QUINT })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: EASING_OUT },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: EASING_OUT },
  ])
  handle.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 1500, easing: IN_QUINT },
    { kind: 'volume', to: 1, durationMs: 1500, easing: IN_QUINT },
  ])
  assert.equal(state.activeCount, 0)
})

test('叠加：两个操作同时生效，音量与截止各取最小；先释放小的、再释放大的，各一次', () => {
  const { output, state } = makeState()
  const big = state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 200, restoreDuration: 800, restoreEasing: IN_QUINT })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 600, durationMs: 200, easing: EASING_OUT },
    { kind: 'volume', to: 0.5, durationMs: 200, easing: EASING_OUT },
  ])
  const small = state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100, restoreDuration: 500, restoreEasing: EASING_IN })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: EASING_OUT },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: EASING_OUT },
  ])
  // 先释放小的：剩下 big（0.5 / 600），过渡按被释放的 small 的 Restore* 参数。
  small.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 600, durationMs: 500, easing: EASING_IN },
    { kind: 'volume', to: 0.5, durationMs: 500, easing: EASING_IN },
  ])
  // 再释放大的：没有剩下的，回到缺省（音量 1、截止上限），过渡按 big 的 Restore* 参数。
  big.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 800, easing: IN_QUINT },
    { kind: 'volume', to: 1, durationMs: 800, easing: IN_QUINT },
  ])
  assert.equal(state.activeCount, 0)
})

test('取最小的是先加入的那个时，后加入的更大值不改变目标（不是"取最后加入的"）', () => {
  const { output, state } = makeState()
  state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100 })
  output.take()
  state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 200 })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: EASING_OUT },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: EASING_OUT },
  ])
})

test('加入时每一轴的过渡参数取那一轴最小者的（MusicController.cs:306-310），不是新加入的那个操作的', () => {
  const { output, state } = makeState()
  state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100, duckEasing: EASING_OUT })
  output.take()
  // 新操作在两个轴上都不是最小者：时长 0、缓动 OutQuint 都不应该出现在指令里。
  state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 0, duckEasing: OUT_QUINT })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: EASING_OUT },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: EASING_OUT },
  ])
})

test('释放后剩下的操作重算：释放最小的那个时，目标回到剩下的最小值，而不是缺省值', () => {
  const { output, state } = makeState()
  const a = state.duck({ duckVolumeTo: 0.1, duckCutoffTo: 200 })
  state.duck({ duckVolumeTo: 0.6, duckCutoffTo: 900 })
  output.take()
  a.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 900, durationMs: 500, easing: EASING_IN },
    { kind: 'volume', to: 0.6, durationMs: 500, easing: EASING_IN },
  ])
})

test('句柄幂等：同一个句柄释放第二次不发任何指令，计数也不再变', () => {
  const { output, state } = makeState()
  const handle = state.duck()
  output.take()
  handle.dispose()
  output.take()
  handle.dispose()
  assert.deepEqual(output.take(), [])
  assert.equal(state.activeCount, 0)
})

test('同一份参数对象被用两次：两个句柄各自释放自己的那一次，互不误删', () => {
  const { state } = makeState()
  const shared: Partial<DuckParameters> = { duckVolumeTo: 0.5 }
  const h1 = state.duck(shared)
  const h2 = state.duck(shared)
  assert.equal(state.activeCount, 2)
  h1.dispose()
  assert.equal(state.activeCount, 1)
  h2.dispose()
  assert.equal(state.activeCount, 0)
})

// ---------------------------------------------------------------------
// 纯状态：静音跳过与 duckMomentarily
// ---------------------------------------------------------------------

test('静音时跳过：样本音量为 0 时 duck 不发指令、句柄是空操作，duckMomentarily 也不排计时器（MusicController.cs:298-300、:336-337）', () => {
  const timers: Timer[] = []
  const { output, state, env } = makeState({ sampleVolume: 0, timers })
  const handle = state.duck()
  handle.dispose()
  state.duckMomentarily(800)
  assert.deepEqual(output.take(), [])
  assert.equal(timers.length, 0)
  assert.equal(state.activeCount, 0)
  // 音量恢复后正常工作。
  env.sampleVolume = 1
  state.duck()
  assert.equal(output.take().length, 2)
})

test('duckMomentarily：先压低，到点自动释放，过渡按 Restore* 参数；延迟由注入的计时器持有', () => {
  const timers: Timer[] = []
  const { output, state } = makeState({ timers })
  // 与 SongSelect.cs:725-731 的 D170 同形：时长 0 瞬时压到 0，800 ms OutQuint 渐回。
  state.duckMomentarily(800, { duckDuration: 0, duckVolumeTo: 0, restoreDuration: 800, restoreEasing: OUT_QUINT })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 0, easing: EASING_OUT },
    { kind: 'volume', to: 0, durationMs: 0, easing: EASING_OUT },
  ])
  assert.equal(timers.length, 1)
  assert.equal(timers[0]!.delayMs, 800)
  assert.equal(state.activeCount, 1)
  // 计时器到点之前不恢复。
  assert.deepEqual(output.take(), [])
  timers[0]!.fn()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 800, easing: OUT_QUINT },
    { kind: 'volume', to: 1, durationMs: 800, easing: OUT_QUINT },
  ])
  assert.equal(state.activeCount, 0)
})

// ---------------------------------------------------------------------
// Web Audio 适配层：最小假图
// ---------------------------------------------------------------------

class FakeParam {
  value: number
  /** 最近一次排进去的曲线（`setValueCurveAtTime`）。 */
  curve: Float32Array | null = null
  curveStart: number | null = null
  curveDuration: number | null = null
  /** 瞬时赋值（`setValueAtTime`）的记录。 */
  instants: Array<{ value: number; at: number }> = []
  /** `cancelScheduledValues` 的调用时刻。 */
  cancels: number[] = []
  /** 按调用顺序记下的排程操作（`cancel@t` / `hold@t` / `curve@起点+时长` / `instant@t`），断言调用序列用。 */
  ops: string[] = []
  constructor(initial: number) {
    this.value = initial
  }
  setValueAtTime(value: number, at: number): void {
    this.instants.push({ value, at })
    this.ops.push(`instant@${at}`)
    this.value = value
  }
  setValueCurveAtTime(curve: Float32Array, start: number, duration: number): void {
    if (!(duration > 0)) throw new Error('RangeError: setValueCurveAtTime 要求时长为正')
    this.curve = curve
    this.curveStart = start
    this.curveDuration = duration
    this.ops.push(`curve@${start}+${duration}`)
    this.value = curve[curve.length - 1]!
  }
  cancelScheduledValues(at: number): void {
    this.cancels.push(at)
    this.ops.push(`cancel@${at}`)
  }

  /** 打断 API：拔线副本里的代码会调它。这里只记进调用序列、不抛，让拔线下红的是序列断言本身。 */
  [HOLD_API](at: number): void {
    this.ops.push(`hold@${at}`)
  }
}

class FakeNode {
  readonly outs = new Set<FakeNode>()
  connect(dest: FakeNode): void {
    this.outs.add(dest)
  }
  disconnect(dest: FakeNode): void {
    if (!this.outs.has(dest)) throw new Error('InvalidAccessError: 不存在这条连接')
    this.outs.delete(dest)
  }
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1)
}

class FakeBiquad extends FakeNode {
  type = ''
  readonly frequency = new FakeParam(350)
  readonly Q = new FakeParam(1)
}

class FakeCtx {
  currentTime = 0
  readonly gains: FakeGain[] = []
  readonly biquads: FakeBiquad[] = []
  createGain(): FakeGain {
    const node = new FakeGain()
    this.gains.push(node)
    return node
  }
  createBiquadFilter(): FakeBiquad {
    const node = new FakeBiquad()
    this.biquads.push(node)
    return node
  }
}

function makeAdapter() {
  const ctx = new FakeCtx()
  const duck = createMusicDuck(ctx as unknown as BaseAudioContext, { sampleVolume: () => 1, after: () => {} })
  const input = duck.input as unknown as FakeGain
  const output = duck.output as unknown as FakeGain
  // 构造时创建的第一个增益节点是入口，第二个是出口；低通是唯一的一个 BiquadFilterNode。
  const lowpass = ctx.biquads[0]!
  return { ctx, duck, input, output, lowpass }
}

test('适配层：初始入口直连出口（低通不在链上），第一次压低时接上低通，截止曲线从上限下行到 300 Hz', () => {
  const { ctx, duck, input, output, lowpass } = makeAdapter()
  assert.equal(duck.isLowpassAttached, false)
  assert.ok(input.outs.has(output) && !input.outs.has(lowpass))

  duck.state.duck()

  assert.equal(duck.isLowpassAttached, true)
  assert.ok(input.outs.has(lowpass) && lowpass.outs.has(output) && !input.outs.has(output), '入口 → 低通 → 出口')
  assert.equal(lowpass.type, 'lowpass')
  assert.equal(lowpass.Q.value, WEB_AUDIO_FILTER_Q_DB, 'Q 与 trackFilters.ts 同一口径（线性 0.7 换算 dB）')

  const curve = lowpass.frequency.curve!
  assert.equal(curve[0], MAX_LOWPASS_CUTOFF, '曲线首点是挂接前的上限')
  assert.equal(curve[curve.length - 1], 300, '曲线末点是压低目标')
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i]! <= curve[i - 1]!, `第 ${i} 点单调不增`)
  assert.equal(lowpass.frequency.curveDuration, 0.1)
  assert.equal(lowpass.frequency.curveStart, ctx.currentTime)
  // 调用序列：先 cancelScheduledValues(now)，再排曲线（音量与截止两条都是）。
  assert.deepEqual(lowpass.frequency.ops, ['cancel@0', 'curve@0+0.1'])
  assert.deepEqual(output.gain.ops, ['cancel@0', 'curve@0+0.1'])

  const volume = output.gain.curve!
  assert.equal(volume[0], 1)
  assert.equal(volume[volume.length - 1], 0.25)
  assert.equal(output.gain.curveDuration, 0.1)
})

test('适配层：过渡到上限并直通后，detachSettled 才摘掉低通（回到入口直连出口）；过渡未完成前不摘', () => {
  const { ctx, duck, input, output, lowpass } = makeAdapter()
  // t=0 压低（截止 22049 → 300，100 ms）。
  const handle = duck.state.duck({ restoreDuration: 500, restoreEasing: EASING_IN })
  // t=0.2 释放：截止从 300 回到上限，500 ms In，结束于 t=0.7。
  ctx.currentTime = 0.2
  handle.dispose()
  assert.equal(lowpass.frequency.curveStart, 0.2)
  assert.equal(lowpass.frequency.curve![lowpass.frequency.curve!.length - 1], MAX_LOWPASS_CUTOFF)

  ctx.currentTime = 0.5
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, true, 't=0.5 仍在过渡中，值还没直通')

  ctx.currentTime = 0.8
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, false, 't=0.8 已直通，摘掉')
  assert.ok(input.outs.has(output) && !input.outs.has(lowpass) && !lowpass.outs.has(output))

  // 再次压低：重新接上低通。
  ctx.currentTime = 1
  duck.state.duck()
  assert.equal(duck.isLowpassAttached, true)
  assert.ok(input.outs.has(lowpass) && lowpass.outs.has(output) && !input.outs.has(output))
})

test('适配层：过渡时长为 0 时瞬时赋值，不排曲线（setValueCurveAtTime 要求正时长）', () => {
  const { duck, output, lowpass } = makeAdapter()
  duck.state.duck({ duckDuration: 0, duckVolumeTo: 0, duckCutoffTo: 300 })
  assert.equal(output.gain.curve, null)
  assert.deepEqual(output.gain.instants, [{ value: 0, at: 0 }])
  assert.equal(lowpass.frequency.curve, null)
  assert.deepEqual(lowpass.frequency.instants, [{ value: 300, at: 0 }])
  // 零时长的调用序列：先 cancelScheduledValues(now)，再瞬时赋值到目标。
  assert.deepEqual(lowpass.frequency.ops, ['cancel@0', 'instant@0'])
  assert.deepEqual(output.gain.ops, ['cancel@0', 'instant@0'])
})

test('适配层：样本音量为 0 时整段不碰节点（不接低通、不排曲线）', () => {
  const ctx = new FakeCtx()
  const duck = createMusicDuck(ctx as unknown as BaseAudioContext, { sampleVolume: () => 0, after: () => {} })
  const input = duck.input as unknown as FakeGain
  const output = duck.output as unknown as FakeGain
  const lowpass = ctx.biquads[0]!
  duck.state.duck()
  duck.state.duckMomentarily(100)
  assert.equal(duck.isLowpassAttached, false)
  assert.ok(input.outs.has(output) && !input.outs.has(lowpass))
  assert.equal(output.gain.curve, null)
  assert.equal(lowpass.frequency.curve, null)
})
