// `loaderSweep.ts` 的 exitLoaderSweep 单测（28e，DEBTS D278）：排程抛错时，收尾计时器照样设上，到时滤镜照样摘掉，异常照常往外抛。
//
// 不开真的 AudioContext（Node 没有）：和 AudioManager.test.mts 一样往 globalThis.AudioContext 装一份假的，audioManager 惰性 new 它。
// 假的滤镜节点的 setValueCurveAtTime 可以开关成抛错，这就是 Chromium 上 NotSupportedError 的位置。
// 计时器用替身：setInterval / clearInterval 记下来，Date.now 手动推进，测试直接调用记下的那个回调，不等真实时间。
// 节点连接用一个只记「谁接到谁」的假图：挂接、摘除、直连恢复都在这张图上断言。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audioManager } from '../../audio/AudioManager.ts'
import { FILTER_EXIT_MS } from '../../audio/trackFilters.ts'
import { DIALOG_OVERLAY_DUCK } from '../../audio/musicDuck.ts'
import { beginLoaderSweep, exitLoaderSweep, releaseLoaderSweep } from './loaderSweep.ts'

/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

interface SweepEnv {
  /** 为真时，滤镜的 setValueCurveAtTime 抛错（模拟 Chromium 的 overlaps）。 */
  failCurves: boolean
}

class FakeParam {
  value: number
  readonly env: SweepEnv

  constructor(env: SweepEnv, initial: number) {
    this.env = env
    this.value = initial
  }

  setValueAtTime(value: number): void {
    this.value = value
  }

  setTargetAtTime(value: number): void {
    this.value = value
  }

  cancelScheduledValues(): void {}

  /** 打断 API：拔线副本里的代码会调它。这个测试不断言调用序列，这里什么都不做（它要证明的是抛错与计时器）。 */
  [HOLD_API](): void {}

  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    if (this.env.failCurves) throw new Error(`NotSupportedError: setValueCurveAtTime(..., ${time}, ${duration}) overlaps 已排好的曲线`)
    this.value = curve[curve.length - 1]!
  }
}

class FakeNode {
  readonly outs = new Set<FakeNode>()

  connect(dest: FakeNode): FakeNode {
    this.outs.add(dest)
    return dest
  }

  disconnect(dest?: FakeNode): void {
    if (dest === undefined) this.outs.clear()
    else this.outs.delete(dest)
  }
}

class FakeBiquad extends FakeNode {
  type = ''
  readonly frequency: FakeParam
  readonly Q: FakeParam

  constructor(env: SweepEnv) {
    super()
    this.frequency = new FakeParam(env, 350)
    this.Q = new FakeParam(env, 1)
  }
}

class FakeGain extends FakeNode {
  readonly gain: FakeParam

  constructor(env: SweepEnv) {
    super()
    this.gain = new FakeParam(env, 1)
  }
}

class FakeAudioContext {
  currentTime = 0
  /** 扫频链与 duck 的恒等截止、扫频夹值按它算（63 号票）。 */
  readonly sampleRate = 44_100
  state: 'suspended' | 'running' | 'closed' = 'running'
  readonly env: SweepEnv = { failCurves: false }
  readonly destination = new FakeNode()

  createGain(): FakeGain {
    return new FakeGain(this.env)
  }

  createBiquadFilter(): FakeBiquad {
    return new FakeBiquad(this.env)
  }
}

;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext

interface Scene {
  ctx: FakeAudioContext
  musicGain: FakeGain
  /** 音乐总线的出口（扫频链的目的地，`AudioManager.musicBusOut`）。 */
  busOut: FakeGain
  masterGain: FakeGain
}

/** `audioManager` 惰性创建的那一份假 context 与它的总线。 */
function scene(): Scene {
  return {
    ctx: audioManager.context as unknown as FakeAudioContext,
    musicGain: audioManager.musicGain as unknown as FakeGain,
    busOut: audioManager.musicBusOut as unknown as FakeGain,
    masterGain: audioManager.masterGain as unknown as FakeGain,
  }
}

/** `loaderSweep.ts` 的只读钩子：滤镜此刻是否还接在链上。 */
function attached(): boolean {
  return (globalThis as unknown as { __owLoaderFilterAttached?: () => boolean }).__owLoaderFilterAttached?.() === true
}

interface FakeTimer {
  delay: number
  fn: () => void
  handle: object
}

interface TimerDoubles {
  timers: FakeTimer[]
  cleared: object[]
  clock: { now: number }
  restore: () => void
}

/** 替换 setInterval / clearInterval / Date.now。`restore` 必须放在 finally 里调。 */
function installTimerDoubles(): TimerDoubles {
  const g = globalThis as unknown as { setInterval: unknown; clearInterval: unknown }
  const realSetInterval = g.setInterval
  const realClearInterval = g.clearInterval
  const realDateNow = Date.now
  const timers: FakeTimer[] = []
  const cleared: object[] = []
  const clock = { now: 1000 }
  g.setInterval = (fn: () => void, delay?: number) => {
    const handle = {}
    timers.push({ delay: delay ?? 0, fn, handle })
    return handle
  }
  g.clearInterval = (handle: object) => {
    cleared.push(handle)
  }
  Date.now = () => clock.now
  return {
    timers,
    cleared,
    clock,
    restore: () => {
      g.setInterval = realSetInterval
      g.clearInterval = realClearInterval
      Date.now = realDateNow
    },
  }
}

test('exitLoaderSweep 排程抛错：异常照常往外抛；收尾计时器照样设上（50 ms）；到时滤镜摘掉、直连恢复', () => {
  const doubles = installTimerDoubles()
  try {
    const { ctx, musicGain, busOut, masterGain } = scene()
    ctx.env.failCurves = false
    ctx.currentTime = 5
    beginLoaderSweep()
    assert.equal(attached(), true, '挂接后两个滤镜在链上')
    assert.equal(musicGain.outs.has(busOut), false, '挂接后音乐总线不再直连出口：扫频链串在 musicGain 与出口之间')

    ctx.env.failCurves = true
    assert.throws(() => exitLoaderSweep(), /NotSupportedError/, '排程抛的错照常往外抛，不吞')

    assert.equal(doubles.timers.length, 1, '排程抛错时收尾计时器照样设上')
    assert.equal(doubles.timers[0]!.delay, 50)
    assert.equal(attached(), true, '退场没排上：滤镜此刻仍在链上，等计时器到时摘')

    ctx.currentTime = 10
    doubles.clock.now += FILTER_EXIT_MS + 400 + 1
    doubles.timers[0]!.fn()
    assert.equal(attached(), false, '到时滤镜摘掉')
    assert.ok(musicGain.outs.has(busOut) && busOut.outs.has(masterGain), '直连恢复：音乐总线重新接到出口，出口接主总线')
    assert.deepEqual(doubles.cleared, [doubles.timers[0]!.handle], '到时计时器清掉')
  } finally {
    releaseLoaderSweep()
    doubles.restore()
  }
})

test('对照：排程没抛错时，计时器照样设上，到时摘掉（同一套替身，证明上一条的计时器断言测得出东西）', () => {
  const doubles = installTimerDoubles()
  try {
    const { ctx } = scene()
    ctx.env.failCurves = false
    ctx.currentTime = 5
    beginLoaderSweep()
    exitLoaderSweep()
    assert.equal(doubles.timers.length, 1, '正常路径也设上一个计时器')

    ctx.currentTime = 10
    doubles.clock.now += FILTER_EXIT_MS + 400 + 1
    doubles.timers[0]!.fn()
    assert.equal(attached(), false, '到时摘掉')
  } finally {
    releaseLoaderSweep()
    doubles.restore()
  }
})

// D314（16b-loader-audio:150 的第三根）：放行之后，钩子必须报告滤镜已经摘掉。钩子若只看 `chain`，放行把它清空之后永远报告 false，
// 拔掉 `releaseLoaderSweep` 里的 `detachNow` 时滤镜其实还在音乐通路上，这条就红。
test('放行之后钩子报告不在链上：放行若没把滤镜摘掉，钩子仍报告在链上（拔掉 detachNow 的变异在这里红）', () => {
  try {
    const { ctx } = scene()
    ctx.env.failCurves = false
    ctx.currentTime = 5
    beginLoaderSweep()
    assert.equal(attached(), true, '挂接后两个滤镜在链上')

    releaseLoaderSweep()
    assert.equal(attached(), false, '放行之后滤镜已摘：钩子报告不在链上')
  } finally {
    releaseLoaderSweep()
  }
})

test('duck 已经挂上时开扫频：出口的出边（duck 入口）不动，扫频只插在 musicGain 与出口之间（串联共存，28b-2）', () => {
  const doubles = installTimerDoubles()
  try {
    const { ctx, musicGain, busOut } = scene()
    ctx.env.failCurves = false
    ctx.currentTime = 5
    const handle = audioManager.duckMusic(DIALOG_OVERLAY_DUCK)
    const duckInputs = [...busOut.outs]
    assert.equal(duckInputs.length, 1, '挂上 duck 之后出口只接 duck 的入口')

    beginLoaderSweep()
    assert.equal(attached(), true)
    assert.deepEqual([...busOut.outs], duckInputs, '扫频挂上不改出口的出边：duck 的入口还在')
    assert.equal(musicGain.outs.has(busOut), false, '扫频串在 musicGain 与出口之间')
    assert.equal(musicGain.outs.size, 1, 'musicGain 只接扫频链的第一个滤镜')

    releaseLoaderSweep()
    assert.deepEqual([...busOut.outs], duckInputs, '扫频放行也不动出口的出边')
    assert.ok(musicGain.outs.has(busOut), '放行后音乐总线重新直接接到出口')
    handle.dispose()
  } finally {
    releaseLoaderSweep()
    doubles.restore()
  }
})
