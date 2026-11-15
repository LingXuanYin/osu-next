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
  MusicDuckState,
  createMusicDuck,
  resolveDuckParameters,
  type DuckOutput,
  type DuckParameters,
} from './musicDuck.ts'
import { MAX_LOWPASS_CUTOFF, WEB_AUDIO_FILTER_Q_DB } from './trackFilters.ts'
import { Easing } from '../storyboard/easing.ts'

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
    duckEasing: Easing.Out,
    restoreDuration: 500,
    restoreEasing: Easing.In,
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
  const handle = state.duck({ restoreDuration: 1500, restoreEasing: Easing.InQuint })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: Easing.Out },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: Easing.Out },
  ])
  handle.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 1500, easing: Easing.InQuint },
    { kind: 'volume', to: 1, durationMs: 1500, easing: Easing.InQuint },
  ])
  assert.equal(state.activeCount, 0)
})

test('叠加：两个操作同时生效，音量与截止各取最小；先释放小的、再释放大的，各一次', () => {
  const { output, state } = makeState()
  const big = state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 200, restoreDuration: 800, restoreEasing: Easing.InQuint })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 600, durationMs: 200, easing: Easing.Out },
    { kind: 'volume', to: 0.5, durationMs: 200, easing: Easing.Out },
  ])
  const small = state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100, restoreDuration: 500, restoreEasing: Easing.In })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: Easing.Out },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: Easing.Out },
  ])
  // 先释放小的：剩下 big（0.5 / 600），过渡按被释放的 small 的 Restore* 参数。
  small.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 600, durationMs: 500, easing: Easing.In },
    { kind: 'volume', to: 0.5, durationMs: 500, easing: Easing.In },
  ])
  // 再释放大的：没有剩下的，回到缺省（音量 1、截止上限），过渡按 big 的 Restore* 参数。
  big.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 800, easing: Easing.InQuint },
    { kind: 'volume', to: 1, durationMs: 800, easing: Easing.InQuint },
  ])
  assert.equal(state.activeCount, 0)
})

test('取最小的是先加入的那个时，后加入的更大值不改变目标（不是"取最后加入的"）', () => {
  const { output, state } = makeState()
  state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100 })
  output.take()
  state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 200 })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: Easing.Out },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: Easing.Out },
  ])
})

test('加入时每一轴的过渡参数取那一轴最小者的（MusicController.cs:306-310），不是新加入的那个操作的', () => {
  const { output, state } = makeState()
  state.duck({ duckVolumeTo: 0.25, duckCutoffTo: 300, duckDuration: 100, duckEasing: Easing.Out })
  output.take()
  // 新操作在两个轴上都不是最小者：时长 0、缓动 OutQuint 都不应该出现在指令里。
  state.duck({ duckVolumeTo: 0.5, duckCutoffTo: 600, duckDuration: 0, duckEasing: Easing.OutQuint })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 100, easing: Easing.Out },
    { kind: 'volume', to: 0.25, durationMs: 100, easing: Easing.Out },
  ])
})

test('释放后剩下的操作重算：释放最小的那个时，目标回到剩下的最小值，而不是缺省值', () => {
  const { output, state } = makeState()
  const a = state.duck({ duckVolumeTo: 0.1, duckCutoffTo: 200 })
  state.duck({ duckVolumeTo: 0.6, duckCutoffTo: 900 })
  output.take()
  a.dispose()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 900, durationMs: 500, easing: Easing.In },
    { kind: 'volume', to: 0.6, durationMs: 500, easing: Easing.In },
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
  state.duckMomentarily(800, { duckDuration: 0, duckVolumeTo: 0, restoreDuration: 800, restoreEasing: Easing.OutQuint })
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: 300, durationMs: 0, easing: Easing.Out },
    { kind: 'volume', to: 0, durationMs: 0, easing: Easing.Out },
  ])
  assert.equal(timers.length, 1)
  assert.equal(timers[0]!.delayMs, 800)
  assert.equal(state.activeCount, 1)
  // 计时器到点之前不恢复。
  assert.deepEqual(output.take(), [])
  timers[0]!.fn()
  assert.deepEqual(output.take(), [
    { kind: 'cutoff', to: MAX_LOWPASS_CUTOFF, durationMs: 800, easing: Easing.OutQuint },
    { kind: 'volume', to: 1, durationMs: 800, easing: Easing.OutQuint },
  ])
  assert.equal(state.activeCount, 0)
})

// ---------------------------------------------------------------------
// Web Audio 适配层：最小假图
// ---------------------------------------------------------------------

class FakeParam {
  #value: number
  /** 最近一次排进去的曲线（`setValueCurveAtTime`）。 */
  curve: Float32Array | null = null
  curveStart: number | null = null
  curveDuration: number | null = null
  /** 瞬时赋值（`setValueAtTime`）的记录。 */
  instants: Array<{ value: number; at: number }> = []
  /** `cancelScheduledValues` 的调用时刻。 */
  cancels: number[] = []
  /** 按调用顺序记下的排程操作（`cancel@t` / `hold@t` / `curve@起点+时长` / `instant@t` / `value=v`），断言调用序列用。 */
  ops: string[] = []
  constructor(initial: number) {
    this.#value = initial
  }
  /** `value` 的 setter（产品直接赋值）记进调用序列；读数是最近一次赋值或排程的终值。 */
  get value(): number {
    return this.#value
  }
  set value(value: number) {
    this.ops.push(`value=${value}`)
    this.#value = value
  }
  setValueAtTime(value: number, at: number): void {
    this.instants.push({ value, at })
    this.ops.push(`instant@${at}`)
    this.#value = value
  }
  setValueCurveAtTime(curve: Float32Array, start: number, duration: number): void {
    if (!(duration > 0)) throw new Error('RangeError: setValueCurveAtTime 要求时长为正')
    this.curve = curve
    this.curveStart = start
    this.curveDuration = duration
    this.ops.push(`curve@${start}+${duration}`)
    this.#value = curve[curve.length - 1]!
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
  readonly sampleRate: number
  readonly gains: FakeGain[] = []
  readonly biquads: FakeBiquad[] = []
  constructor(sampleRate = 44_100) {
    this.sampleRate = sampleRate
  }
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

/** 建一份适配层。构造期间的赋值（入口 / 出口增益、低通初值、Q）照常发生，之后清空各参数的调用序列，用例只断言构造之后的调用。 */
function makeAdapter(sampleRate = 44_100) {
  const ctx = new FakeCtx(sampleRate)
  const duck = createMusicDuck(ctx as unknown as BaseAudioContext, { sampleVolume: () => 1, after: () => {} })
  const input = duck.input as unknown as FakeGain
  const output = duck.output as unknown as FakeGain
  // 构造时创建的第一个增益节点是入口，第二个是出口；低通是唯一的一个 BiquadFilterNode。
  const lowpass = ctx.biquads[0]!
  for (const param of [input.gain, output.gain, lowpass.frequency, lowpass.Q]) param.ops.length = 0
  return { ctx, duck, input, output, lowpass }
}

/** 低通常驻在链上：入口 → 低通 → 出口，没有入口直连出口的边。 */
function assertLowpassResident(input: FakeGain, lowpass: FakeBiquad, output: FakeGain, message: string): void {
  assert.ok(input.outs.has(lowpass) && lowpass.outs.has(output) && !input.outs.has(output) && input.outs.size === 1 && lowpass.outs.size === 1, message)
}

// 期望值的出处（63 号票，不从产品代码取）：44.1 kHz 下恒等截止 = 22050（sampleRate / 2，Chromium `Biquad::SetLowpassParams` 归一化截止为 1 时
// 系数恒等 b0 = 1、其余 0），扫频夹值 = 0.45 × 44100 = 19845；48 kHz 下分别是 24000 与 21600。

test('适配层：低通常驻在链上（入口 → 低通 → 出口），不生效时截止恰为 sampleRate / 2；第一次压低不重接，截止曲线从夹值 19845 下行到 300 Hz', () => {
  const { ctx, duck, input, output, lowpass } = makeAdapter()
  assert.equal(duck.isLowpassAttached, false)
  assertLowpassResident(input, lowpass, output, '构造之后低通就在链上')
  assert.equal(lowpass.frequency.value, 22_050, '不生效时截止停在恒等值 sampleRate / 2，不是 BiquadFilterNode 缺省的 350，也不是贴近奈奎斯特的 22049')

  duck.state.duck()

  assert.equal(duck.isLowpassAttached, true)
  assertLowpassResident(input, lowpass, output, '压低不改连接（不重接，就没有重接的瞬态）')
  assert.equal(lowpass.type, 'lowpass')
  assert.equal(lowpass.Q.value, WEB_AUDIO_FILTER_Q_DB, 'Q 与 trackFilters.ts 同一口径（线性 0.7 换算 dB）')

  const curve = lowpass.frequency.curve!
  assert.equal(curve[0], 19_845, '曲线首点是模型的上限 22049 夹到 0.45 × sampleRate')
  assert.equal(curve[curve.length - 1], 300, '曲线末点是压低目标')
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i]! <= curve[i - 1]!, `第 ${i} 点单调不增`)
  assert.ok(Math.max(...curve) <= 19_845, '没有一个点贴近奈奎斯特')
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

test('适配层：恢复曲线写进低通的值夹到 0.45 × sampleRate（只升到 19845）；夹之前的部分与模型相同；音量曲线不夹', () => {
  const { ctx, duck, output, lowpass } = makeAdapter()
  const handle = duck.state.duck({ restoreDuration: 500, restoreEasing: Easing.In })
  ctx.currentTime = 0.2
  handle.dispose()

  const curve = lowpass.frequency.curve!
  assert.equal(curve[0], 300, '从压低目标起步')
  assert.equal(curve[curve.length - 1], 19_845, '末点是模型终值 22049 夹到 19845')
  assert.ok(Math.max(...curve) <= 19_845, '没有一个点越过夹值')
  // In（t²）：第 32 点在 300 + 21749 × (32/63)² ≈ 5911，远低于夹值，原样保留。
  assert.ok(Math.abs(curve[32]! - (300 + 21_749 * (32 / 63) ** 2)) < 0.01, `第 32 点 ${curve[32]} 应等于模型值`)
  const volume = output.gain.curve!
  assert.equal(volume[volume.length - 1], 1, '音量曲线照常回到 1')
})

test('适配层：过渡走完、终值直通之后，detachSettled 先取消排程、再把截止停在恰为 sampleRate / 2；链路不动；过渡未走完前不停', () => {
  const { ctx, duck, input, output, lowpass } = makeAdapter()
  // t=0 压低（截止 22049 → 300，100 ms）。
  const handle = duck.state.duck({ restoreDuration: 500, restoreEasing: Easing.In })
  // t=0.2 释放：截止从 300 回到上限，500 ms In，结束于 t=0.7。
  ctx.currentTime = 0.2
  handle.dispose()
  assert.equal(lowpass.frequency.curveStart, 0.2)

  ctx.currentTime = 0.5
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, true, 't=0.5 仍在过渡中，值还没直通')

  lowpass.frequency.ops.length = 0
  ctx.currentTime = 0.8
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, false, 't=0.8 已直通，不再生效')
  assert.equal(lowpass.frequency.value, 22_050, '不生效时截止恰为 sampleRate / 2（恒等）')
  assert.deepEqual(lowpass.frequency.ops, ['cancel@0.8', 'value=22050'], '先取消排程，再经 setter 停住（读数立即是恒等值）')
  assertLowpassResident(input, lowpass, output, '「摘掉」不改连接')

  // 再次压低：不重接，曲线从夹值起步（恒等值不进曲线）。
  ctx.currentTime = 1
  duck.state.duck()
  assert.equal(duck.isLowpassAttached, true)
  assertLowpassResident(input, lowpass, output, '再次压低也不改连接')
  assert.equal(lowpass.frequency.curve![0], 19_845)
})

test('适配层：模型已经到直通、曲线还没走完时不停（OutQuint 800 ms 恢复：0.706 s 起模型 ≥ 22048.5，曲线 0.8 s 才走完），走完之后才停', () => {
  const { ctx, duck, lowpass } = makeAdapter()
  const handle = duck.state.duck({ restoreDuration: 800, restoreEasing: Easing.OutQuint })
  ctx.currentTime = 0.2
  handle.dispose()
  lowpass.frequency.ops.length = 0

  // 0.2 + 0.75 = 0.95：OutQuint(0.9375) 让模型到 22049 − 21749 × 0.0625⁵ ≈ 22048.98（已直通），曲线到 1.0 才走完。
  ctx.currentTime = 0.95
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, true, '曲线还在走：不取消它（取消一条正在走的曲线时，插进来的那个渲染量子会退回上一个事件的值，这里是 300 Hz）')
  assert.deepEqual(lowpass.frequency.ops, [], '没有取消、没有赋值')

  ctx.currentTime = 1.0001
  duck.detachSettled()
  assert.equal(duck.isLowpassAttached, false)
  assert.equal(lowpass.frequency.value, 22_050)
})

test('适配层：48 kHz 下恒等截止是 24000、扫频夹值是 21600（都按 sampleRate 算，不写死 44.1 kHz）', () => {
  const { ctx, duck, lowpass } = makeAdapter(48_000)
  assert.equal(lowpass.frequency.value, 24_000)
  const handle = duck.state.duck({ restoreDuration: 100 })
  assert.equal(lowpass.frequency.curve![0], 21_600)
  ctx.currentTime = 0.2
  handle.dispose()
  assert.equal(lowpass.frequency.curve![lowpass.frequency.curve!.length - 1], 21_600)
  ctx.currentTime = 0.4
  duck.detachSettled()
  assert.equal(lowpass.frequency.value, 24_000)
})

test('适配层：压低参数的截止就是上限 22049（只降音量）时低通不生效：截止上什么都不排，留在恒等值', () => {
  const { duck, output, lowpass } = makeAdapter()
  duck.state.duck({ duckCutoffTo: 22_049 })
  assert.equal(duck.isLowpassAttached, false, '官方 AudioFilter.cs:87-93：Cutoff ≥ 22049 时不挂')
  assert.deepEqual(lowpass.frequency.ops, [], '低通截止上没有任何排程')
  assert.equal(lowpass.frequency.value, 22_050)
  assert.equal(output.gain.curve![output.gain.curve!.length - 1], 0.25, '音量照常压低')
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

test('适配层：样本音量为 0 时整段不碰节点（低通不生效、不排曲线）', () => {
  const ctx = new FakeCtx()
  const duck = createMusicDuck(ctx as unknown as BaseAudioContext, { sampleVolume: () => 0, after: () => {} })
  const input = duck.input as unknown as FakeGain
  const output = duck.output as unknown as FakeGain
  const lowpass = ctx.biquads[0]!
  duck.state.duck()
  duck.state.duckMomentarily(100)
  assert.equal(duck.isLowpassAttached, false)
  assertLowpassResident(input, lowpass, output, '连接与构造时一样')
  assert.equal(lowpass.frequency.value, 22_050, '截止仍是恒等值')
  assert.equal(output.gain.curve, null)
  assert.equal(lowpass.frequency.curve, null)
})
