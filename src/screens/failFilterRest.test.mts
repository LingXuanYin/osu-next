// 103：失败演出的高低通不生效时必须严格恒等（低通停在 sampleRate / 2、高通停在 0），扫频写进参数的低通值夹到 0.45 × sampleRate；模型（官方 22049 口径的起点）不变。
// 官方 pinned-b11b274d：`FailAnimationContainer.cs:88-89`（两个 `AudioFilter`）、`AudioFilter.cs:68-81`（构造时高通 1、低通 22049，随后 `updateFilter` → `ensureDetached`）、
// `:87-103`（低通 `Cutoff >= 22049`、高通 `Cutoff <= 1` 时摘除，其余挂上）、`:125-126`；`ReplayFailIndicator.cs:65` 同理。官方不生效时滤镜不在混音器上，音乐完全不过滤波器；
// 本仓不断开重接（会产生瞬态，63 的结论），改停在 Chromium 把系数设成恒等的截止上：`trackFilters.ts` 的 `lowpassIdentityHz` / `HIGHPASS_IDENTITY_HZ`。
// 期望值手算：44.1 kHz → 低通 22050、夹值 0.45 × 44100 = 19845；48 kHz → 24000、21600。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFailFilters } from './failFilterRest.ts'
import {
  FAIL_FILTER_CUTOFF_HZ,
  buildLowpassCutoffCurve,
  resetFailAudioSequence,
  scheduleReplayLowpass,
  startFailAudioSequence,
  type FailAudioClock,
  type FailAudioParam,
  type ReplayLowpassParam,
} from './gameplayFailSequence.ts'

class FakeBiquad {
  type = ''
  readonly frequency = { value: 350 }
}

function fakeContext(sampleRate: number): { sampleRate: number; created: FakeBiquad[]; createBiquadFilter(): BiquadFilterNode } {
  const created: FakeBiquad[] = []
  return {
    sampleRate,
    created,
    createBiquadFilter(): BiquadFilterNode {
      const node = new FakeBiquad()
      created.push(node)
      return node as unknown as BiquadFilterNode
    },
  }
}

test('createFailFilters：44.1 kHz 下低通停在 22050（= sampleRate / 2）、高通停在 0；不是 22049 / 1', () => {
  const ctx = fakeContext(44_100)
  const filters = createFailFilters(ctx)
  assert.equal(ctx.created.length, 2)
  assert.equal(filters.lowpass.type, 'lowpass')
  assert.equal(filters.highpass.type, 'highpass')
  assert.equal(filters.lowpass.frequency.value, 22_050)
  assert.equal(filters.highpass.frequency.value, 0)
  assert.equal(filters.restLowpassHz, 22_050)
  assert.equal(filters.restHighpassHz, 0)
})

test('createFailFilters：48 kHz 下 24000 / 0；扫频夹值 21600；模型起点仍是 sampleRate / 2 − 1', () => {
  const filters = createFailFilters(fakeContext(48_000))
  assert.equal(filters.lowpass.frequency.value, 24_000)
  assert.equal(filters.highpass.frequency.value, 0)
  assert.equal(filters.sweepCapHz, 21_600)
  assert.equal(filters.modelLowpassStartHz, 23_999)
})

test('createFailFilters：44.1 kHz 下扫频夹值 19845，模型起点 22049（官方 MAX_LOWPASS_CUTOFF）', () => {
  const filters = createFailFilters(fakeContext(44_100))
  assert.equal(filters.sweepCapHz, 19_845)
  assert.equal(filters.modelLowpassStartHz, 22_049)
})

class RecordingParam implements FailAudioParam {
  curve: Float32Array | null = null
  curveStart = 0
  curveDuration = 0
  values: Array<[number, number]> = []
  cancelledAt: number[] = []
  setValueAtTime(value: number, startTime: number): void {
    this.values.push([value, startTime])
  }
  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void {
    this.curve = values
    this.curveStart = startTime
    this.curveDuration = duration
  }
  cancelScheduledValues(startTime: number): void {
    this.cancelledAt.push(startTime)
  }
}

const clock: FailAudioClock = { rampFrequencyTo() {}, setVolume() {}, volume: 1 }

test('实况失败扫频：曲线首点夹到 19845，其余点是 min(夹值, 模型曲线)，终点 300', () => {
  const lowpass = new RecordingParam()
  const highpass = new RecordingParam()
  startFailAudioSequence(clock, { lowpassFrequency: lowpass, highpassFrequency: highpass }, 1, 22_049, { lowpassCapHz: 19_845 })
  const model = buildLowpassCutoffCurve(22_049, FAIL_FILTER_CUTOFF_HZ)
  const curve = lowpass.curve!
  assert.equal(curve.length, model.length)
  assert.equal(curve[0], 19_845)
  for (let i = 0; i < curve.length; i++) assert.equal(curve[i], Math.min(19_845, model[i]!))
  assert.equal(curve[curve.length - 1], FAIL_FILTER_CUTOFF_HZ)
  assert.ok(Array.from(curve).every((hz) => hz <= 19_845), '写进参数的值没有一个超过 0.45 × sampleRate')
})

test('实况失败扫频从中途续排（phaseMs > 0）：同样夹值；起点已低于夹值时不动', () => {
  const lowpass = new RecordingParam()
  const filters = { lowpassFrequency: lowpass, highpassFrequency: new RecordingParam() }
  const base = { rate: 1, volume: 1, lowpassHz: 22_049, highpassHz: 0 }
  startFailAudioSequence(clock, filters, 0, 22_049, { durationMs: 1000, phaseMs: 20, base, lowpassCapHz: 19_845 })
  assert.equal(lowpass.curve![0], 19_845, '中途起点的模型值仍高于夹值：夹住')
  startFailAudioSequence(clock, filters, 0, 22_049, { durationMs: 1000, phaseMs: 600, base, lowpassCapHz: 19_845 })
  assert.equal(lowpass.curve![0], buildLowpassCutoffCurve(22_049, FAIL_FILTER_CUTOFF_HZ, 64, 0.6)[0], '起点已经低于夹值：与不夹时相同')
})

test('不传夹值时与改动前相同（首点是调用方给的起点）', () => {
  const lowpass = new RecordingParam()
  startFailAudioSequence(clock, { lowpassFrequency: lowpass, highpassFrequency: new RecordingParam() }, 0, 22_049)
  assert.equal(lowpass.curve![0], 22_049)
})

test('复位：回到调用方给的静息值（恒等值），不是 22049 / 1', () => {
  const lowpass = new RecordingParam()
  const highpass = new RecordingParam()
  const filters = createFailFilters(fakeContext(44_100))
  resetFailAudioSequence(clock, { lowpassFrequency: lowpass, highpassFrequency: highpass }, 5, {
    rate: 1,
    volume: 1,
    lowpassHz: filters.restLowpassHz,
    highpassHz: filters.restHighpassHz,
  })
  assert.deepEqual(lowpass.values, [[22_050, 5]])
  assert.deepEqual(highpass.values, [[0, 5]])
})

class ReplayParam extends RecordingParam implements ReplayLowpassParam {
  targets: Array<{ value: number; start: number; timeConstant: number }> = []
  setTargetAtTime(value: number, startTime: number, timeConstant: number): void {
    this.targets.push({ value, start: startTime, timeConstant })
  }
}

/** 把排好的事件按 Web Audio 的规则求值：最后一个 `setValueAtTime(t0)` 保持，之后第一条 `setTargetAtTime` 从它的起点起指数趋近。 */
function valueAt(param: ReplayParam, t: number): number {
  const [holdValue, holdStart] = param.values[param.values.length - 1]!
  const target = param.targets[param.targets.length - 1]
  if (!target || t < target.start) return holdValue
  // `setTargetAtTime` 从它起点那一刻的当前值出发。
  const startValue = target.start <= holdStart ? holdValue : holdValue
  return target.value + (startValue - target.value) * Math.exp(-(t - target.start) / target.timeConstant)
}

test('回放扫频：模型起点高于夹值时，先停在 19845，到模型降到夹值那一刻起接上原来的指数趋近，之后与不夹时逐点相同', () => {
  const S = 22_049
  const cap = 19_845
  const anchor = { anchorSec: 10, startMultiplier: 1, timeConstantSec: 0.9 }
  const free = new ReplayParam()
  scheduleReplayLowpass(free, anchor, S)
  const capped = new ReplayParam()
  scheduleReplayLowpass(capped, anchor, S, cap)
  assert.deepEqual(capped.values[capped.values.length - 1], [cap, 10])
  assert.equal(capped.targets.length, 1)
  const tau = anchor.timeConstantSec / 3
  const tc = tau * Math.log((S - FAIL_FILTER_CUTOFF_HZ) / (cap - FAIL_FILTER_CUTOFF_HZ))
  assert.ok(Math.abs(capped.targets[0]!.start - (10 + tc)) < 1e-9, '趋近从模型到达夹值的那一刻开始')
  assert.equal(capped.targets[0]!.value, FAIL_FILTER_CUTOFF_HZ)
  assert.equal(capped.targets[0]!.timeConstant, tau)
  for (const dt of [0, 0.01, tc - 1e-6, tc + 0.05, 0.3, 0.9]) {
    const expected = Math.min(cap, valueAt(free, 10 + dt))
    const actual = dt < tc ? cap : cap + (FAIL_FILTER_CUTOFF_HZ - cap) * (1 - Math.exp(-(dt - tc) / tau))
    assert.ok(Math.abs(actual - expected) < 1e-6, `dt=${dt}：期望 ${expected}，实得 ${actual}`)
  }
})

test('回放扫频：起点本来就不高于夹值（乘数已经降下来）时与不夹时相同', () => {
  const anchor = { anchorSec: 3, startMultiplier: 0.5, timeConstantSec: 0.6 }
  const free = new ReplayParam()
  scheduleReplayLowpass(free, anchor, 22_049)
  const capped = new ReplayParam()
  scheduleReplayLowpass(capped, anchor, 22_049, 19_845)
  assert.deepEqual(capped.values, free.values)
  assert.deepEqual(capped.targets, free.targets)
})

test('回放扫频：没有时间常数（不衰减）时只把起点夹到夹值', () => {
  const capped = new ReplayParam()
  scheduleReplayLowpass(capped, { anchorSec: 1, startMultiplier: 1, timeConstantSec: null }, 22_049, 19_845)
  assert.deepEqual(capped.values, [[19_845, 1]])
  assert.equal(capped.targets.length, 0)
})
