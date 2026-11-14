// 27-2：回放失败的音频（`gameplayFailSequence.ts` 的扫频与低通排法）单测。
//
// 验收（27 票面「验收」第 5 条与 27-2 开工前裁定第 1 条，72 改排法后仍是这条关系）：任一墙钟时刻的截止频率等于 OutCubic(p(t))，
// p(t) = 1 − m₀·e^(−r·t/1000)；这里用**闭式**逐点对照，不借 `scheduleReplayLowpass` 自己的推导，所以两边不是同一套代码。
//
// 假的 `AudioParam` 按 Web Audio 的规则求值：`setValueAtTime` 定格，`linearRampToValueAtTime` 从上一个事件的
// 值与时刻线性接到自己，`setTargetAtTime` 指数趋近（`exponentialValueAt`），`cancelScheduledValues(t)` 删掉时刻 ≥ t 的事件。
// `AudioClock` 用的是它自己的真实类，假的只是 AudioContext 与它的 AudioParam。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioClock } from '../engine/AudioClock.ts'
import {
  engageReplayFailAudio,
  holdReplayLowpass,
  outCubic,
  replaySweepMultiplier,
  scheduleReplayLowpass,
  startReplaySweep,
  FAIL_FILTER_CUTOFF_HZ,
  FAIL_VOLUME_MULTIPLIER,
} from './gameplayFailSequence.ts'

type AutoEvent = { type: 'set' | 'lin' | 'exp' | 'target'; time: number; value: number; timeConstant?: number }

class FakeAudioParam {
  value: number
  private events: AutoEvent[] = []

  constructor(initial: number) {
    this.value = initial
  }

  /** 按排程顺序记下的全部事件（只读副本）。 */
  get log(): readonly AutoEvent[] {
    return [...this.events]
  }

  private push(event: AutoEvent): void {
    const last = this.events.at(-1)
    if (last && event.time < last.time) throw new Error(`automation event out of order: ${event.time} < ${last.time}`)
    this.events.push(event)
  }

  setValueAtTime(value: number, time: number): void {
    this.push({ type: 'set', time, value })
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.push({ type: 'lin', time, value })
  }

  /** 72：音高的衰减段是 `setValueAtTime` + 指数斜坡（几何插值），低通是 `setValueAtTime` + `setTargetAtTime`。 */
  exponentialRampToValueAtTime(value: number, time: number): void {
    this.push({ type: 'exp', time, value })
  }

  setValueCurveAtTime(): void {
    // 回放的低通与音高都不走曲线自动化；若有代码改用，这里直接报错，不静默求值。
    throw new Error('wall test: setValueCurveAtTime is not modelled')
  }

  setTargetAtTime(value: number, time: number, timeConstant?: number): void {
    this.push({ type: 'target', time, value, timeConstant })
  }

  /**
   * 指数趋近的值：最后一个时刻 ≤ t 的事件若是 `setTargetAtTime`，按 Web Audio 的指数趋近求值，起点取它之前最后一个 `setValueAtTime` 的值
   * （之后若跟着别的事件，那个事件接管，比如暂停时的定格）；否则等于 `valueAt`。音高斜坡与回放低通都是这一对事件。
   */
  exponentialValueAt(t: number): number {
    let target = -1
    for (let i = 0; i < this.events.length; i++) if (this.events[i]!.time <= t) target = i
    if (target < 0 || this.events[target]!.type !== 'target') return this.valueAt(t)
    const event = this.events[target]!
    let start = this.value
    for (let i = 0; i < target; i++) if (this.events[i]!.type === 'set') start = this.events[i]!.value
    return event.value + (start - event.value) * Math.exp(-(t - event.time) / event.timeConstant!)
  }

  cancelScheduledValues(time: number): void {
    this.events = this.events.filter((e) => e.time < time)
  }

  /**
   * 按 Web Audio 求值：最后一个时刻 ≤ t 的事件 A；若 A 之后紧跟线性斜坡 B，则在 [A.time, B.time] 上线性插值；紧跟指数斜坡则按几何插值
   * `A.value·(B.value/A.value)^((t − A.time)/(B.time − A.time))`；否则保持 A.value。
   */
  valueAt(t: number): number {
    let a = -1
    for (let i = 0; i < this.events.length; i++) if (this.events[i]!.time <= t) a = i
    if (a < 0) return this.value
    const from = this.events[a]!
    const to = this.events[a + 1]
    if (!to || (to.type !== 'lin' && to.type !== 'exp')) return from.value
    const span = to.time - from.time
    if (span <= 0) return to.value
    const x = (t - from.time) / span
    if (to.type === 'exp') return from.value * Math.pow(to.value / from.value, x)
    return from.value + (to.value - from.value) * x
  }
}

class FakeGainNode {
  gain = new FakeAudioParam(1)
  connect(): void {}
  disconnect(): void {}
}

class FakeBufferSource {
  buffer: unknown = null
  playbackRate = new FakeAudioParam(1)
  connect(): void {}
  disconnect(): void {}
  start(): void {}
  stop(): void {}
}

class FakeAudioContext {
  currentTime = 0
  outputLatency: number | undefined = undefined
  baseLatency = 0
  destination = {}
  state: 'running' = 'running'
  createGain(): FakeGainNode {
    return new FakeGainNode()
  }
  /** 建过的所有 source，最后一个是此刻出声的那条（读它的 `playbackRate` 就是读「可听的速率」）。 */
  sources: FakeBufferSource[] = []
  createBufferSource(): FakeBufferSource {
    const source = new FakeBufferSource()
    this.sources.push(source)
    return source
  }
  decodeAudioData(): Promise<{ duration: number }> {
    return Promise.resolve({ duration: 120 })
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

/** 与 `AudioClock.test.mts` 的 `makeClock` 同一套约定：注入的墙钟钉死在 0，读数就是源时钟的值（不走插值的阻尼）。 */
function makeClock(ctx: FakeAudioContext): AudioClock {
  return new AudioClock(ctx as unknown as AudioContext, { now: () => 0 })
}

/** 闭式：墙钟上失败后经过 τ 秒，p(τ) = 1 − m₀·e^(−rτ)，截止频率 = S + (300 − S)·OutCubic(p)。 */
function closedFormHz(startHz: number, m0: number, rate: number, tauSec: number): number {
  const p = 1 - m0 * Math.exp(-rate * tauSec)
  return startHz + (FAIL_FILTER_CUTOFF_HZ - startHz) * outCubic(p)
}

/** 闭式：墙钟上经过 τ 秒，游戏时刻 g = T + 1000·(1 − m₀·e^(−rτ))（21d-1b 的读数表）。 */
function closedFormGameMs(failTimeMs: number, m0: number, rate: number, tauSec: number): number {
  return failTimeMs + 1000 * (1 - m0 * Math.exp(-rate * tauSec))
}

const START_HZ = 22049

test('扫频乘数 m(g)：T 之前为 1，T 处为 1，T + 500 为 0.5，T + 1000 及之后为 0', () => {
  assert.equal(replaySweepMultiplier(900, 1000), 1)
  assert.equal(replaySweepMultiplier(1000, 1000), 1)
  assert.equal(replaySweepMultiplier(1500, 1000), 0.5)
  assert.equal(replaySweepMultiplier(2000, 1000), 0)
  assert.equal(replaySweepMultiplier(3000, 1000), 0)
})

test('AudioClock 的扫频在墙钟上按闭式走：墙钟 1 s、3 s 的谱面推进约 632.12 ms、950.21 ms（r = 1，m₀ = 1）', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1000, 1) // 墙钟 1 s 起播，谱面 1000 ms
  clock.rampFrequencyByGameTime(1000, 1) // T_fail = 1000，m₀ = 1
  ctx.currentTime = 2 // 墙钟 1 s 之后
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (1000 + 632.12)) < 0.01, `墙钟 1 s：应为 1632.12，实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 4 // 墙钟 3 s 之后
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (1000 + 950.21)) < 0.01, `墙钟 3 s：应为 1950.21，实际 ${clock.getCurrentTimeMs()}`)
})

// 72：低通与音高排在同一个锚点上。音频时钟在调用方读时间与 `AudioClock` 排事件之间走过回调（本机实测 8.71 ms，浏览器里 `currentTime` 一步 384 帧），
// 低通若自己再读一次时间，起点就比音高的晚；浏览器又把落在过去的新事件挪到当前量子，两条参数挪的幅度不一样，低通偶发超前 11–14 ms。
// 这里让每读一次 `currentTime` 就走 8.71 ms：低通的两个事件（定格值与指数趋近）必须与音高的两个事件同一个起点，时间常数是音高的三分之一。
test('72 回放低通与音高排在同一个锚点上：每读一次 currentTime 走 8.71 ms，两条参数的起点（setValueAtTime）与衰减的起点相同', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.027
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1000, 1)
  let t = 1.5
  Object.defineProperty(ctx, 'currentTime', {
    configurable: true,
    get: () => {
      const v = t
      t += 0.00871
      return v
    },
  })
  const lowpass = new FakeAudioParam(START_HZ)
  startReplaySweep(clock, lowpass, 1000, 1, START_HZ)

  const pitchLog = ctx.sources.at(-1)!.playbackRate.log
  const pitchSet = pitchLog.filter((e) => e.type === 'set').at(-1)
  const pitchRamp = pitchLog.filter((e) => e.type === 'exp').at(-1)
  assert.ok(pitchSet && pitchRamp, '音高斜坡排了一对事件：起点与指数斜坡')
  // 指数斜坡的时间常数：v(t) = v0·(v1/v0)^((t − t0)/(t1 − t0)) = v0·e^(−(t − t0)/τ)。
  const pitchTau = -(pitchRamp.time - pitchSet.time) / Math.log(pitchRamp.value / pitchSet.value)
  const lowLog = lowpass.log
  const lowSet = lowLog.filter((e) => e.type === 'set').at(-1)
  const lowTarget = lowLog.filter((e) => e.type === 'target').at(-1)
  assert.ok(lowSet && lowTarget, `低通也要排一对事件：定格值与指数趋近，实际 ${JSON.stringify(lowLog)}`)
  assert.equal(lowSet.time, pitchSet.time, `定格值的起点：低通 ${lowSet.time} s，音高 ${pitchSet.time} s`)
  assert.equal(lowTarget.time, pitchSet.time, `指数趋近的起点：低通 ${lowTarget.time} s，音高 ${pitchSet.time} s`)
  assert.equal(lowTarget.value, FAIL_FILTER_CUTOFF_HZ)
  assert.ok(Math.abs(lowTarget.timeConstant! * 3 - pitchTau) < 1e-9, `低通的时间常数是音高的三分之一：${lowTarget.timeConstant} vs ${pitchTau}`)
  // 起点值：300 + (S − 300)·m₀³，m₀ = 音高起点 / 基准速率（基准 1）。
  assert.ok(Math.abs(lowSet.value - (FAIL_FILTER_CUTOFF_HZ + (START_HZ - FAIL_FILTER_CUTOFF_HZ) * pitchSet.value ** 3)) < 1e-6)
})

test('回放低通（m₀ = 1，r = 1 与 m₀ = 0.7，r = 1.5 中途接上）：任一墙钟时刻的截止频率等于 OutCubic(p(t)) 的闭式', async () => {
  for (const f of [
    { name: 'm₀ = 1，r = 1，失败那一刻起', rate: 1, readingMs: 1000, m0: 1 },
    { name: 'm₀ = 0.7，r = 1.5，读数 1300 处接上', rate: 1.5, readingMs: 1300, m0: 0.7 },
  ]) {
    const ctx = new FakeAudioContext()
    const clock = makeClock(ctx)
    await clock.loadTrack(new ArrayBuffer(0))
    ctx.currentTime = 1
    clock.play(f.readingMs, f.rate)
    const lowpass = new FakeAudioParam(START_HZ)
    startReplaySweep(clock, lowpass, 1000, f.rate, START_HZ)
    let worst = 0
    for (let tau = 0; tau <= 4; tau += 0.002) worst = Math.max(worst, Math.abs(lowpass.exponentialValueAt(1 + tau) - closedFormHz(START_HZ, f.m0, f.rate, tau)))
    assert.ok(worst < 1e-6, `${f.name}：最大偏差 ${worst} Hz`)
    assert.ok(Math.abs(lowpass.exponentialValueAt(1) - closedFormHz(START_HZ, f.m0, f.rate, 0)) < 1e-6, `${f.name}：起点就是 OutCubic 在 φ 处的值`)
    assert.ok(lowpass.exponentialValueAt(1 + 12) - FAIL_FILTER_CUTOFF_HZ < 1e-3, `${f.name}：渐近线之外保持在 300 Hz 附近`)
  }
})

test('游戏时钟读数与闭式一致（m₀ = 0.7，r = 1.5）：墙钟 τ 秒后 g = T + 1000·(1 − m₀·e^(−rτ))', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1300, 1.5)
  clock.rampFrequencyByGameTime(1000, 1.5 * 0.7)
  for (const tau of [0.25, 1, 2.5]) {
    ctx.currentTime = 1 + tau
    const got = clock.getCurrentTimeMs()
    const want = closedFormGameMs(1000, 0.7, 1.5, tau)
    assert.ok(Math.abs(got - want) < 0.01, `τ = ${tau}：应为 ${want}，实际 ${got}`)
  }
})

test('72 没在播放时不排：低通没有任何事件（时钟不排斜坡，低通跟着不排）', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  const lowpass = new FakeAudioParam(START_HZ)
  startReplaySweep(clock, lowpass, 1000, 1, START_HZ)
  assert.deepEqual(lowpass.log, [])
})

test('72 起点已越过 T_fail + 跨度（乘数 0）：低通直接落在 300 Hz，之后保持', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(2500, 1)
  const lowpass = new FakeAudioParam(START_HZ)
  startReplaySweep(clock, lowpass, 1000, 1, START_HZ)
  assert.equal(lowpass.exponentialValueAt(1), FAIL_FILTER_CUTOFF_HZ)
  assert.equal(lowpass.exponentialValueAt(3), FAIL_FILTER_CUTOFF_HZ)
})

test('72 scheduleReplayLowpass：没有时间常数（基准速率不为正，乘数不衰减）只定格在起点值，不排指数趋近', () => {
  const param = new FakeAudioParam(START_HZ)
  scheduleReplayLowpass(param, { anchorSec: 2, startMultiplier: 0.5, timeConstantSec: null }, START_HZ)
  assert.deepEqual(param.log, [{ type: 'set', time: 2, value: FAIL_FILTER_CUTOFF_HZ + (START_HZ - FAIL_FILTER_CUTOFF_HZ) * 0.125 }])
})

test('72 播放中途改速率（setUserRate）：音高重锚的同时低通按同一个锚点重排；不接监听时低通停在旧的时间常数上', async () => {
  const run = async (wired: boolean) => {
    const ctx = new FakeAudioContext()
    const clock = makeClock(ctx)
    await clock.loadTrack(new ArrayBuffer(0))
    const lowpass = new FakeAudioParam(START_HZ)
    if (wired) clock.onGameRampReanchor = (anchor) => scheduleReplayLowpass(lowpass, anchor, START_HZ)
    ctx.currentTime = 1
    clock.play(1000, 1)
    startReplaySweep(clock, lowpass, 1000, 1, START_HZ)
    ctx.currentTime = 1.5
    const before = lowpass.exponentialValueAt(1.5)
    clock.setUserRate(2) // 基准 1 → 2：谱面斜率不变，墙钟时间常数 D′/r 从 1 s 变成 0.5 s
    const rate = ctx.sources.at(-1)!.playbackRate
    let worst = 0
    for (let tau = 0.5; tau <= 3; tau += 0.002) {
      const m = rate.exponentialValueAt(1 + tau) / 2 // 可听速率 = 新基准 2 × 乘数
      worst = Math.max(worst, Math.abs(lowpass.exponentialValueAt(1 + tau) - (FAIL_FILTER_CUTOFF_HZ + (START_HZ - FAIL_FILTER_CUTOFF_HZ) * m ** 3)))
    }
    return { worst, jump: Math.abs(lowpass.exponentialValueAt(1.5) - before) }
  }
  const wired = await run(true)
  assert.ok(wired.worst < 1e-6, `重锚之后低通仍与音高同一个进度，最大偏差 ${wired.worst} Hz`)
  assert.ok(wired.jump < 1e-6, `重锚那一刻低通不跳变：${wired.jump} Hz`)
  const unwired = await run(false)
  assert.ok(unwired.worst > 20, `不接监听时低通应偏离（本条的区分力），实际最大偏差 ${unwired.worst} Hz`)
})

test('holdReplayLowpass 撤掉指数趋近并定格在给定值；engageReplayFailAudio 音量乘 0.5（以基准为准）、高通瞬时到 300', () => {
  const low = new FakeAudioParam(START_HZ)
  scheduleReplayLowpass(low, { anchorSec: 1, startMultiplier: 1, timeConstantSec: 1 }, START_HZ)
  holdReplayLowpass(low, 2, 9000)
  assert.equal(low.valueAt(2.5), 9000, '定格：之后的墙钟时刻都是定格值，不再沿旧曲线走')
  assert.equal(low.valueAt(4), 9000)
  assert.equal(low.exponentialValueAt(4), 9000, '指数趋近事件已撤掉')

  const high = new FakeAudioParam(1)
  const gain = new FakeGainNode()
  const clock = { setVolume: (v: number) => gain.gain.setValueAtTime(v, 0) }
  engageReplayFailAudio(clock, high, 0, 0.8)
  assert.equal(high.valueAt(0), FAIL_FILTER_CUTOFF_HZ)
  assert.ok(Math.abs(gain.gain.valueAt(0) - 0.8 * FAIL_VOLUME_MULTIPLIER) < 1e-12)
})

// 回放扫频的两条补间共用同一个进度（官方 `ReplayFailIndicator.cs:48` 的 `Clock = gameplayClockContainer`，`:137` 的 trackFreq 与 `:140` 的低通
// 都是这个游戏时钟上的补间）：任一时刻低通 = 300 + (S − 300)·m³，m = 此刻可听的播放速率 / 基准速率。这是 27-2 端到端「低通与音轨频率按墙钟排程」
// 读的同一条关系。读数在这里取自假的 `AudioParam`：播放速率读 source 的 `playbackRate`，低通读自己的 `exponentialValueAt`（同一对事件的指数求值）；
// 两边不借对方：m 来自 `AudioClock` 排给 source 的事件，低通来自 `scheduleReplayLowpass`。
// 不变量是两边的比较，同乘一个错的因子时不红，所以另核 m 的绝对衰减率 k = r·D/(D − T·r)（每秒；D352 下读数含 T·r，见 `startReplaySweep`）。
// 夹具覆盖：输出延迟（门禁机上约 27 ms，另取 64）、用户偏移、基准速率 0.75 / 1 / 1.5、从失败那一刻起与中途接上；
// 「帧里读过时刻之后、装斜坡之前音频时钟又走过一次回调」（门禁修复 09b 本机实测 8.71 ms）的一条：起点必须按锚点那一刻的读数算。
test('回放扫频：任一墙钟时刻低通 = 300 + (S − 300)·m³（低通与播放速率同一进度），m 按 k = r·D/(D − T·r) 衰减，读数含输出延迟与用户偏移（D352）', async () => {
  const fixtures = [
    { name: 'L = 27 ms，U = 0，r = 1，失败那一刻起', outputLatencySec: 0.027, userOffsetMs: 0, rate: 1, readingAtStartMs: 1000, callbackSec: 0 },
    { name: 'L = 64 ms，U = 0，r = 1，失败那一刻起', outputLatencySec: 0.064, userOffsetMs: 0, rate: 1, readingAtStartMs: 1000, callbackSec: 0 },
    { name: 'L = 27 ms，U = 20 ms，r = 1.5，中途接上（读数 1300）', outputLatencySec: 0.027, userOffsetMs: 20, rate: 1.5, readingAtStartMs: 1300, callbackSec: 0 },
    { name: 'L = 27 ms，U = −15 ms，r = 0.75，中途接上（读数 1200）', outputLatencySec: 0.027, userOffsetMs: -15, rate: 0.75, readingAtStartMs: 1200, callbackSec: 0 },
    { name: 'L = 48 ms，U = 0，r = 1，失败那一刻起，装斜坡之前音频时钟走过 8.71 ms', outputLatencySec: 0.048, userOffsetMs: 0, rate: 1, readingAtStartMs: 1000, callbackSec: 0.00871 },
  ]
  const failTimeMs = 1000
  for (const f of fixtures) {
    const ctx = new FakeAudioContext()
    ctx.outputLatency = f.outputLatencySec
    const clock = new AudioClock(ctx as unknown as AudioContext, { now: () => 0, userOffsetMs: f.userOffsetMs })
    await clock.loadTrack(new ArrayBuffer(0))
    ctx.currentTime = 1
    clock.play(f.readingAtStartMs, f.rate)
    // 调用方在 ctx = 1 读过时刻之后，音频时钟可能又走过一次回调才装上斜坡（`currentTime` 在同一个任务里也会变）。
    // 起点若按调用方读到的时刻算（09b 门禁修复之前的排法），这条夹具最大偏差 544.66 Hz。
    ctx.currentTime = 1 + f.callbackSec
    const lowpass = new FakeAudioParam(START_HZ)
    startReplaySweep(clock, lowpass, failTimeMs, clock.currentRate, START_HZ)
    const anchorSec = 1 + f.callbackSec
    const rate = ctx.sources.at(-1)!.playbackRate
    let worst = 0
    let worstTau = 0
    for (let tau = 0; tau <= 2.7; tau += 0.002) {
      const m = rate.exponentialValueAt(anchorSec + tau) / f.rate
      const want = FAIL_FILTER_CUTOFF_HZ + (START_HZ - FAIL_FILTER_CUTOFF_HZ) * m ** 3
      const dev = Math.abs(lowpass.exponentialValueAt(anchorSec + tau) - want)
      if (dev > worst) {
        worst = dev
        worstTau = tau
      }
    }
    assert.ok(worst < 1e-6, `${f.name}：低通与播放速率不在同一进度上，最大偏差 ${worst.toFixed(6)} Hz（τ = ${worstTau.toFixed(3)} s）`)
    const T = f.outputLatencySec * 1000 + f.userOffsetMs
    const k = (f.rate * 1000) / (1000 - T * f.rate)
    const kSeen = Math.log(rate.exponentialValueAt(anchorSec + 0.2) / rate.exponentialValueAt(anchorSec + 1.2))
    assert.ok(Math.abs(kSeen - k) < 1e-9, `${f.name}：m 的衰减率 ${kSeen.toFixed(6)} /s，应为 k = r·D/(D − T·r) = ${k.toFixed(6)} /s`)
  }
})
