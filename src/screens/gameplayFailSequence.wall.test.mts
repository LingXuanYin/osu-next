// 27-2：回放失败的墙钟音频（`gameplayFailSequence.ts` 的墙钟曲线与扫频排法）单测。
//
// 验收（27 票面「验收」第 5 条与 27-2 开工前裁定第 1 条）：任一墙钟时刻的截止频率等于 OutCubic(p(t))，
// p(t) = 1 − m₀·e^(−r·t/1000)；这里用**闭式**逐点对照，不借 AudioClock 自己的逆运算，所以两边不是同一套代码。
// 容差 = `REPLAY_LOWPASS_TOLERANCE_HZ`（分段线性插值的上界，推导写在 gameplayFailSequence.ts）。
//
// 假的 `AudioParam` 按 Web Audio 的规则求值：`setValueAtTime` 定格，`linearRampToValueAtTime` 从上一个事件的
// 值与时刻线性接到自己，`cancelScheduledValues(t)` 删掉时刻 ≥ t 的事件。`AudioClock` 用的是它自己的真实类，
// 假的只是 AudioContext 与它的 AudioParam。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioClock } from '../engine/AudioClock.ts'
import {
  applyReplayLowpassWallCurve,
  buildReplayLowpassWallCurve,
  engageReplayFailAudio,
  gameMsAtContextTime,
  holdReplayLowpass,
  outCubic,
  replaySweepMultiplier,
  startReplaySweep,
  REPLAY_LOWPASS_TOLERANCE_HZ,
  FAIL_FILTER_CUTOFF_HZ,
  FAIL_VOLUME_MULTIPLIER,
} from './gameplayFailSequence.ts'

type AutoEvent = { type: 'set' | 'lin' | 'target'; time: number; value: number; timeConstant?: number }

class FakeAudioParam {
  value: number
  private events: AutoEvent[] = []

  constructor(initial: number) {
    this.value = initial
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

  setValueCurveAtTime(): void {
    // 墙钟曲线全部走 `linearRampToValueAtTime` 分段线性；若有代码改用曲线自动化，这里直接报错，不静默求值。
    throw new Error('wall test: setValueCurveAtTime is not modelled')
  }

  setTargetAtTime(value: number, time: number, timeConstant?: number): void {
    // `valueAt` 不求它的值（音量 / 低通用例都不读）；播放速率的斜坡用 `exponentialValueAt`。
    this.push({ type: 'target', time, value, timeConstant })
  }

  /**
   * 播放速率的值：最后一个 `setTargetAtTime`（`time ≤ t`）按 Web Audio 的指数趋近求值，起点取它之前最后一个 `setValueAtTime` 的值；
   * 没有 `setTargetAtTime` 时等于 `valueAt`。只用于 `AudioClock.rampFrequencyByGameTime` 排出的那一对事件。
   */
  exponentialValueAt(t: number): number {
    let target = -1
    for (let i = 0; i < this.events.length; i++) if (this.events[i]!.type === 'target' && this.events[i]!.time <= t) target = i
    if (target < 0) return this.valueAt(t)
    const event = this.events[target]!
    let start = this.value
    for (let i = 0; i < target; i++) if (this.events[i]!.type === 'set') start = this.events[i]!.value
    return event.value + (start - event.value) * Math.exp(-(t - event.time) / event.timeConstant!)
  }

  cancelScheduledValues(time: number): void {
    this.events = this.events.filter((e) => e.time < time)
  }

  /** 按 Web Audio 求值：最后一个时刻 ≤ t 的事件 A；若 A 之后紧跟线性斜坡 B，则在 [A.time, B.time] 上线性插值，否则保持 A.value。 */
  valueAt(t: number): number {
    let a = -1
    for (let i = 0; i < this.events.length; i++) if (this.events[i]!.time <= t) a = i
    if (a < 0) return this.value
    const from = this.events[a]!
    const to = this.events[a + 1]
    if (!to || to.type !== 'lin') return from.value
    const span = to.time - from.time
    if (span <= 0) return to.value
    return from.value + (to.value - from.value) * ((t - from.time) / span)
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

test('墙钟低通曲线（m₀ = 1，r = 1）：任一墙钟时刻的截止频率等于 OutCubic(p(t))，容差 REPLAY_LOWPASS_TOLERANCE_HZ', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1000, 1)
  clock.rampFrequencyByGameTime(1000, 1)
  const lowpass = new FakeAudioParam(START_HZ)
  const nowSec = 1
  const points = buildReplayLowpassWallCurve({
    nowMs: 1000,
    failTimeMs: 1000,
    startHz: START_HZ,
    contextTimeOfGameMs: (g) => clock.contextTimeAtReading(g),
  })
  applyReplayLowpassWallCurve(lowpass, nowSec, points)
  let worst = 0
  for (let tau = 0; tau <= 4; tau += 0.002) {
    const wall = nowSec + tau
    const expected = closedFormHz(START_HZ, 1, 1, tau)
    worst = Math.max(worst, Math.abs(lowpass.valueAt(wall) - expected))
  }
  assert.ok(worst <= REPLAY_LOWPASS_TOLERANCE_HZ, `最大偏差 ${worst.toFixed(3)} Hz 超过容差 ${REPLAY_LOWPASS_TOLERANCE_HZ} Hz`)
  assert.ok(lowpass.valueAt(nowSec + 8) - FAIL_FILTER_CUTOFF_HZ < 1e-3, '渐近线之外保持在 300 Hz 附近')
})

test('墙钟低通曲线（中途接上：m₀ = 0.7，r = 1.5）：闭式对照仍成立，斜坡从 φ 处的 OutCubic 值接着走', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1300, 1.5) // 谱面 1300 ms 处恢复，基准 1.5
  clock.rampFrequencyByGameTime(1000, 1.5 * 0.7) // m₀ = 0.7（g = 1300，T = 1000）
  const lowpass = new FakeAudioParam(START_HZ)
  const points = buildReplayLowpassWallCurve({
    nowMs: 1300,
    failTimeMs: 1000,
    startHz: START_HZ,
    contextTimeOfGameMs: (g) => clock.contextTimeAtReading(g),
  })
  applyReplayLowpassWallCurve(lowpass, 1, points)
  let worst = 0
  for (let tau = 0; tau <= 3; tau += 0.002) {
    worst = Math.max(worst, Math.abs(lowpass.valueAt(1 + tau) - closedFormHz(START_HZ, 0.7, 1.5, tau)))
  }
  assert.ok(worst <= REPLAY_LOWPASS_TOLERANCE_HZ, `最大偏差 ${worst.toFixed(3)} Hz 超过容差`)
  // 起点就是 φ 处的值：OutCubic(0.3) 对应的截止频率
  assert.ok(Math.abs(lowpass.valueAt(1) - closedFormHz(START_HZ, 0.7, 1.5, 0)) < 1e-6)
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

test('曲线的墙钟时刻随游戏时间单调；渐近线之外（时钟停止在 contextTimeAtReading 给出 NEVER 时）截断', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1000, 1)
  clock.rampFrequencyByGameTime(1000, 1)
  const points = buildReplayLowpassWallCurve({
    nowMs: 1000,
    failTimeMs: 1000,
    startHz: START_HZ,
    contextTimeOfGameMs: (g) => clock.contextTimeAtReading(g),
  })
  for (let i = 1; i < points.length; i++) assert.ok(points[i]!.ctxTimeSec >= points[i - 1]!.ctxTimeSec, `第 ${i} 个点的墙钟时刻回退`)
  assert.equal(points.length, 128, '默认 128 个采样点，全部落在渐近线之内')
  const truncated = buildReplayLowpassWallCurve({
    nowMs: 1000,
    failTimeMs: 1000,
    startHz: START_HZ,
    contextTimeOfGameMs: (g) => (g > 1500 ? null : clock.contextTimeAtReading(g)),
  })
  assert.ok(truncated.length < points.length && truncated.length > 0, '返回 null 的样本直接截断，之前的点保留')
})

test('applyReplayLowpassWallCurve：先定格在 nowSec 的值，时刻已经过去的点跳过，每次调用都撤掉之前排的自动化', () => {
  const param = new FakeAudioParam(START_HZ)
  applyReplayLowpassWallCurve(param, 5, [
    { ctxTimeSec: 4.9, hz: 1000 }, // 已经过去
    { ctxTimeSec: 5.5, hz: 500 },
    { ctxTimeSec: 6, hz: 300 },
  ])
  assert.equal(param.valueAt(5), 1000, '起点是第一个点的值（它的时刻已经过去，取它的 hz 定格在 nowSec）')
  assert.ok(Math.abs(param.valueAt(5.75) - 400) < 1e-9, '线性接到 5.5 s 的 500 Hz 与 6 s 的 300 Hz 之间')
  // 每帧重排：5.2 s 时撤掉 5.5 s 与 6 s 的旧事件（时刻 ≥ 5.2 的全部删除），从 5.2 s 的 800 Hz 重新起排。
  applyReplayLowpassWallCurve(param, 5.2, [{ ctxTimeSec: 5.3, hz: 800 }])
  assert.equal(param.valueAt(5.25), 800, '重排之后旧的 5.5 s 与 6 s 的事件已撤掉，5.2 s 起保持 800 Hz')
  assert.equal(param.valueAt(5.75), 800, '6 s 那个 300 Hz 的点不再生效')
})

test('holdReplayLowpass 撤掉曲线并定格在给定值；engageReplayFailAudio 音量乘 0.5（以基准为准）、高通瞬时到 300', () => {
  const low = new FakeAudioParam(START_HZ)
  applyReplayLowpassWallCurve(low, 1, [
    { ctxTimeSec: 1, hz: START_HZ },
    { ctxTimeSec: 3, hz: 300 },
  ])
  holdReplayLowpass(low, 2, 9000)
  assert.equal(low.valueAt(2.5), 9000, '定格：之后的墙钟时刻都是定格值，不再沿旧曲线走')
  assert.equal(low.valueAt(4), 9000)

  const high = new FakeAudioParam(1)
  const gain = new FakeGainNode()
  const clock = { setVolume: (v: number) => gain.gain.setValueAtTime(v, 0) }
  engageReplayFailAudio(clock, high, 0, 0.8)
  assert.equal(high.valueAt(0), FAIL_FILTER_CUTOFF_HZ)
  assert.ok(Math.abs(gain.gain.valueAt(0) - 0.8 * FAIL_VOLUME_MULTIPLIER) < 1e-12)
})

test('输出延迟 L = 64 ms 时扫频期间的墙钟低通（toCtx = contextTimeAtReading）：贴着闭式；「g + L·基准速率」的 A 式在同一条曲线上偏数百 Hz', async () => {
  // 夹具：ctx.outputLatency = 0.064（L = 64、U = 0、T = 64），ctx = 1 时 play(1000, 1)，rampFrequencyByGameTime(1000, 1)（T_fail = 1000，m₀ = 1，r = 1，D′ = 1 s）。
  //   buffer 起点 A = 1000 + 64·1 = 1064；谱面斜坡 m(τ) = e^(−τ)，I(τ) = 1 − e^(−τ)；track(τ) = 1064 + 1000(1 − e^(−τ))；
  //   读数 R(τ) = track − T·m = 2064 − 1064·e^(−τ)（τ = 0 时 1000 ✓）。
  //   低通跟的是读数：q(τ) = (R − T_fail)/D = 1.064·(1 − e^(−τ))，hz(τ) = S + (300 − S)·OutCubic(q)。
  //   闭式不借 AudioClock 的逆运算；q ≤ 0.999 对应 τ ≤ −ln(1 − 0.999/1.064) = 2.795 s，比较到 τ = 2.7。
  // A 式 toCtx(g) = contextTimeAtTrackTime(g + 64·1)（U = 0）：它解 track = g + 64，即 g_A(τ) = track − 64 = 2000 − 1000·e^(−τ)，
  //   比读数 R 少 64·(1 − e^(−τ)) 个谱面毫秒（τ = 1：40.5；τ = 2：55.3），hz 差 (300 − S)·OutCubic′(q)·Δq，量级数百 Hz。
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.064
  const clock = makeClock(ctx)
  await clock.loadTrack(new ArrayBuffer(0))
  ctx.currentTime = 1
  clock.play(1000, 1)
  clock.rampFrequencyByGameTime(1000, 1)
  const hzClosedForm = (tau: number): number => START_HZ + (FAIL_FILTER_CUTOFF_HZ - START_HZ) * outCubic(1.064 * (1 - Math.exp(-tau)))
  const worstAgainstClosedForm = (toCtx: (g: number) => number | null): number => {
    const lowpass = new FakeAudioParam(START_HZ)
    const points = buildReplayLowpassWallCurve({ nowMs: 1000, failTimeMs: 1000, startHz: START_HZ, contextTimeOfGameMs: toCtx })
    applyReplayLowpassWallCurve(lowpass, 1, points)
    let worst = 0
    for (let tau = 0; tau <= 2.7; tau += 0.002) worst = Math.max(worst, Math.abs(lowpass.valueAt(1 + tau) - hzClosedForm(tau)))
    return worst
  }
  const worstB = worstAgainstClosedForm((g) => clock.contextTimeAtReading(g))
  assert.ok(worstB <= REPLAY_LOWPASS_TOLERANCE_HZ, `B：最大偏差 ${worstB.toFixed(3)} Hz 超过容差 ${REPLAY_LOWPASS_TOLERANCE_HZ} Hz`)
  const worstA = worstAgainstClosedForm((g) => clock.contextTimeAtTrackTime(g + clock.outputLatencyMs * clock.currentRate))
  assert.ok(worstA > 200, `A 式应偏数百 Hz（本条的区分力），实际最大偏差 ${worstA.toFixed(1)} Hz`)
  // 起点换算：此刻（ctx = 1.5，τ = 0.5）的游戏时间 = R(0.5) = 2064 − 1064·e^(−0.5) = 1418.651378065758。
  const gameNow = gameMsAtContextTime(1.5, (g) => clock.contextTimeAtReading(g), 1000, 1800)
  assert.ok(gameNow !== null && Math.abs(gameNow - 1418.651378065758) < 1e-6, `gameMsAtContextTime = ${gameNow}`)
})

// 回放扫频的两条补间共用同一个进度（官方 `ReplayFailIndicator.cs:48` 的 `Clock = gameplayClockContainer`，`:137` 的 trackFreq 与 `:140` 的低通
// 都是这个游戏时钟上的补间）：任一时刻低通 = 300 + (S − 300)·m³，m = 此刻可听的播放速率 / 基准速率。这是 27-2 端到端「低通与音轨频率按墙钟排程」
// 读的同一条关系。读数在这里取自假的 `AudioParam`：播放速率读 source 的 `playbackRate`（`setValueAtTime` + `setTargetAtTime` 的指数求值），
// 低通读 `valueAt`；两边不借对方：m 来自 `startReplaySweep` 让 `AudioClock` 排给 source 的事件，低通来自 `buildReplayLowpassWallCurve` + `contextTimeAtReading`。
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
    const toCtx = (g: number): number | null => clock.contextTimeAtReading(g)
    // 调用方在 ctx = 1 读过时刻之后，音频时钟可能又走过一次回调才装上斜坡（`currentTime` 在同一个任务里也会变）。
    // 起点若按调用方读到的时刻算（09b 门禁修复之前的排法），这条夹具最大偏差 544.66 Hz。
    ctx.currentTime = 1 + f.callbackSec
    startReplaySweep(clock, failTimeMs, clock.currentRate)
    // 低通曲线每帧重排（`lowpassFollow`）：取装斜坡之后的下一帧（16 ms 后）。装斜坡那一刻读数有一个台阶（速率离散跳变，读数 R 台阶 T·(r_旧 − r_新)，
    // 见 AudioClock.ts 文件头），读数的逆在台阶里不单调，只有那一帧受影响，下一帧起读数连续、逆单调。
    const frameSec = 1.016 + f.callbackSec
    ctx.currentTime = frameSec
    const after = gameMsAtContextTime(frameSec, toCtx, f.readingAtStartMs - 400, f.readingAtStartMs + 800)
    assert.ok(after !== null, `${f.name}：下一帧读数的逆映射要落在区间里`)
    const lowpass = new FakeAudioParam(START_HZ)
    applyReplayLowpassWallCurve(lowpass, frameSec, buildReplayLowpassWallCurve({ nowMs: after, failTimeMs, startHz: START_HZ, contextTimeOfGameMs: toCtx }))
    const rate = ctx.sources.at(-1)!.playbackRate
    let worst = 0
    let worstTau = 0
    for (let tau = frameSec - 1; tau <= 2.7; tau += 0.002) {
      const m = rate.exponentialValueAt(1 + tau) / f.rate
      const want = FAIL_FILTER_CUTOFF_HZ + (START_HZ - FAIL_FILTER_CUTOFF_HZ) * m ** 3
      const dev = Math.abs(lowpass.valueAt(1 + tau) - want)
      if (dev > worst) {
        worst = dev
        worstTau = tau
      }
    }
    assert.ok(worst <= REPLAY_LOWPASS_TOLERANCE_HZ, `${f.name}：低通与播放速率不在同一进度上，最大偏差 ${worst.toFixed(2)} Hz（τ = ${worstTau.toFixed(3)} s），容差 ${REPLAY_LOWPASS_TOLERANCE_HZ} Hz`)
    const T = f.outputLatencySec * 1000 + f.userOffsetMs
    const k = (f.rate * 1000) / (1000 - T * f.rate)
    const kSeen = Math.log(rate.exponentialValueAt(1.2) / rate.exponentialValueAt(2.2))
    assert.ok(Math.abs(kSeen - k) < 1e-9, `${f.name}：m 的衰减率 ${kSeen.toFixed(6)} /s，应为 k = r·D/(D − T·r) = ${k.toFixed(6)} /s`)
  }
})
