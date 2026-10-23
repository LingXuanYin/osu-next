// 27-1：`gameplayFailSequence.ts` 的参数化（时长、音量幂等、相位起点、复位）单测。
//
// 与 `gameplayFailSequence.test.mts`（实况，原样不改）并列。假的 `AudioParam` 复刻 Web Audio 的
// 「`setValueCurveAtTime` 区间内不许再排别的自动化」规则（与 `src/engine/AudioClock.test.mts` 的
// `FakeAudioParam` 同一条规则），所以漏掉 `cancelScheduledValues` 的复位会在这里直接抛错。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  startFailAudioSequence,
  resetFailAudioSequence,
  buildLowpassCutoffCurve,
  outCubic,
  FAIL_ANIMATION_DURATION_MS,
  FAIL_FILTER_CUTOFF_HZ,
  type FailAudioClock,
  type FailAudioParam,
  type FailSequenceBase,
} from './gameplayFailSequence.ts'

class FakeParam implements FailAudioParam {
  calls: Array<{ method: string; args: unknown[] }> = []
  /** 仍然生效的 `setValueCurveAtTime` 区间 `[start, end)`；`null` 表示没有。 */
  private activeCurve: { start: number; end: number } | null = null

  private checkOverlap(time: number, method: string): void {
    if (this.activeCurve && time >= this.activeCurve.start && time < this.activeCurve.end) {
      throw new Error(`InvalidStateError: ${method} overlaps setValueCurveAtTime(…, ${this.activeCurve.start}, ${this.activeCurve.end})`)
    }
  }

  setValueAtTime(value: number, startTime: number): void {
    this.checkOverlap(startTime, 'setValueAtTime')
    this.calls.push({ method: 'setValueAtTime', args: [value, startTime] })
  }

  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void {
    this.checkOverlap(startTime, 'setValueCurveAtTime')
    this.activeCurve = { start: startTime, end: startTime + duration }
    this.calls.push({ method: 'setValueCurveAtTime', args: [values, startTime, duration] })
  }

  cancelScheduledValues(startTime: number): void {
    if (this.activeCurve && startTime <= this.activeCurve.end) this.activeCurve = null
    this.calls.push({ method: 'cancelScheduledValues', args: [startTime] })
  }

  methods(): string[] {
    return this.calls.map((c) => c.method)
  }
}

class FakeClock implements FailAudioClock {
  /** 每次 `rampFrequencyTo` 的实参个数与值：用 `args.length` 而不是 `fromRate === undefined` 判断，
   *  这样「实况调用只传两个参数」这件事本身会被断言。 */
  rampCalls: Array<Array<number | undefined>> = []
  volume: number
  volumeWrites: number[] = []
  /** 判定时钟速率：本模块绝不应该碰它。 */
  readonly currentRate = 1

  constructor(volume: number) {
    this.volume = volume
  }

  rampFrequencyTo(...args: [targetRate: number, durationMs: number, fromRate?: number]): void {
    this.rampCalls.push([...args])
  }

  setVolume(volume: number): void {
    this.volume = volume
    this.volumeWrites.push(volume)
  }
}

const LOWPASS_START = 22049
const BASE: FailSequenceBase = { rate: 1.5, volume: 0.6, lowpassHz: LOWPASS_START, highpassHz: 1 }

function setup(clockVolume = 0.8) {
  const clock = new FakeClock(clockVolume)
  const lowpass = new FakeParam()
  const highpass = new FakeParam()
  return { clock, lowpass, highpass, filters: { lowpassFrequency: lowpass, highpassFrequency: highpass } }
}

/** `OutCubic` 的官方公式（`DefaultEasingFunction.cs:62-63`），测试内独立抄写。 */
const officialOutCubic = (t: number): number => (t - 1) ** 3 + 1

// ---- 实况调用点：行为与改动前逐项相同 ----

test('实况调用（不传选项）：斜坡是 2500 ms 且只传两个参数，与改动前的调用形状相同', () => {
  const { clock, filters } = setup()
  startFailAudioSequence(clock, filters, 12.5, LOWPASS_START)
  assert.deepEqual(clock.rampCalls, [[0, FAIL_ANIMATION_DURATION_MS]])
  assert.equal(clock.rampCalls[0]!.length, 2)
})

test('实况调用（不传选项）：音量 = 调用时刻的 clock.volume × 0.5（旧行为）', () => {
  const { clock, filters } = setup(0.8)
  startFailAudioSequence(clock, filters, 0, LOWPASS_START)
  assert.deepEqual(clock.volumeWrites, [0.8 * 0.5])
})

test('实况调用（不传选项）：低通曲线与 buildLowpassCutoffCurve(起点, 300) 逐点相等，时长 2.5 s；高通瞬时到 300', () => {
  const { clock, lowpass, highpass, filters } = setup()
  startFailAudioSequence(clock, filters, 3, LOWPASS_START)
  const expected = buildLowpassCutoffCurve(LOWPASS_START, FAIL_FILTER_CUTOFF_HZ)
  const curveCall = lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!
  assert.deepEqual(Array.from(curveCall.args[0] as Float32Array), Array.from(expected))
  assert.deepEqual(curveCall.args.slice(1), [3, 2.5])
  assert.deepEqual(highpass.calls.find((c) => c.method === 'setValueAtTime')!.args, [FAIL_FILTER_CUTOFF_HZ, 3])
})

test('实况调用：不接触判定时钟速率（currentRate 保持 1）', () => {
  const { clock, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START)
  assert.equal(clock.currentRate, 1)
})

// ---- 时长参数化 ----

test('回放 durationMs: 1000：斜坡 1000 ms、相对基准速率，低通整条曲线历时 1 s', () => {
  const { clock, lowpass, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, base: BASE })
  assert.deepEqual(clock.rampCalls, [[0, 1000, 1.5]])
  const curveCall = lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!
  assert.equal(curveCall.args[2], 1)
  const curve = curveCall.args[0] as Float32Array
  assert.equal(curve[0], LOWPASS_START)
  assert.equal(curve[curve.length - 1], FAIL_FILTER_CUTOFF_HZ)
})

// ---- 音量幂等 ----

test('音量以调用方的基准为准：clock.volume=0.8、base.volume=0.6 → 结果 0.3，不是 0.4', () => {
  const { clock, filters } = setup(0.8)
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, base: BASE })
  assert.equal(clock.volume, 0.6 * 0.5)
})

test('音量幂等：同一基准连续调用两次，结果仍是 base × 0.5（不累乘成 0.15）', () => {
  const { clock, filters } = setup(0.8)
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, base: BASE })
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, base: BASE })
  assert.equal(clock.volume, 0.6 * 0.5)
  assert.deepEqual(clock.volumeWrites, [0.6 * 0.5, 0.6 * 0.5])
})

// ---- 相位起点 ----

test('相位起点 φ=500（T=1000，基准 1.5）：斜坡从 φ 处的值 0.75 起算，时长 500 ms，终点 0', () => {
  const { clock, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 500, base: BASE })
  assert.deepEqual(clock.rampCalls, [[0, 500, 0.75]])
})

test('相位起点 φ=500：低通曲线第一个点精确是 φ 处的值 3018.625，最后一个点是 300，时长 0.5 s', () => {
  const { clock, lowpass, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 500, base: BASE })
  const curveCall = lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!
  const curve = curveCall.args[0] as Float32Array
  assert.equal(curve[0], 3018.625)
  assert.equal(curve[curve.length - 1], FAIL_FILTER_CUTOFF_HZ)
  assert.equal(curveCall.args[2], 0.5)
})

test('相位起点 φ=500：低通曲线每个点都等于整条 OutCubic 曲线在同一时刻的值（接着走，不是另起一条）', () => {
  const { clock, lowpass, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 500, base: BASE })
  const curve = lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!.args[0] as Float32Array
  const n = curve.length
  for (let i = 0; i < n; i++) {
    // 第 i 个点对应整条曲线上的时刻 t = 0.5 + 0.5 × i/(n−1)（φ/T = 0.5）。
    const t = 0.5 + 0.5 * (i / (n - 1))
    const expected = LOWPASS_START + (FAIL_FILTER_CUTOFF_HZ - LOWPASS_START) * officialOutCubic(t)
    assert.ok(Math.abs(curve[i]! - expected) < 0.01, `第 ${i} 个点应为 ${expected}，实际 ${curve[i]}`)
  }
  // 同时确认本模块的 outCubic 与官方公式在这些点上一致（不是两边同错）。
  assert.ok(Math.abs(outCubic(0.5) - officialOutCubic(0.5)) < 1e-12)
})

test('相位起点 φ=0 与缺省完全相同（取整条曲线，斜坡从基准速率起算）', () => {
  const a = setup()
  startFailAudioSequence(a.clock, a.filters, 0, LOWPASS_START, { durationMs: 1000, base: BASE })
  const b = setup()
  startFailAudioSequence(b.clock, b.filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 0, base: BASE })
  assert.deepEqual(a.clock.rampCalls, b.clock.rampCalls)
  assert.deepEqual(a.lowpass.methods(), b.lowpass.methods())
  const curveA = a.lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!.args[0] as Float32Array
  const curveB = b.lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')!.args[0] as Float32Array
  assert.deepEqual(Array.from(curveA), Array.from(curveB))
})

test('φ 为负数按 0 处理（与 φ=0 的排法一致）', () => {
  const { clock, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: -5, base: BASE })
  assert.deepEqual(clock.rampCalls, [[0, 1000, 1.5]])
})

test('φ 恰好等于时长：直接落到终值——斜坡零长、起点 0；低通瞬时到 300，不排曲线；音量仍是 base × 0.5', () => {
  const { clock, lowpass, highpass, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 1000, base: BASE })
  assert.deepEqual(clock.rampCalls, [[0, 0, 0]])
  assert.ok(!lowpass.calls.some((c) => c.method === 'setValueCurveAtTime'), 'φ ≥ 时长时不应该再排低通曲线')
  assert.deepEqual(lowpass.calls.find((c) => c.method === 'setValueAtTime')!.args, [FAIL_FILTER_CUTOFF_HZ, 0])
  assert.deepEqual(highpass.calls.find((c) => c.method === 'setValueAtTime')!.args, [FAIL_FILTER_CUTOFF_HZ, 0])
  assert.equal(clock.volume, 0.6 * 0.5)
})

test('φ 超过时长（1500 > 1000）同样直接落到终值', () => {
  const { clock, lowpass, filters } = setup()
  startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 1500, base: BASE })
  assert.deepEqual(clock.rampCalls, [[0, 0, 0]])
  assert.ok(!lowpass.calls.some((c) => c.method === 'setValueCurveAtTime'))
})

test('φ > 0 却没有 base：直接抛错（起点是相对基准速率的乘数，不能猜）', () => {
  const { clock, filters } = setup()
  assert.throws(() => startFailAudioSequence(clock, filters, 0, LOWPASS_START, { durationMs: 1000, phaseMs: 300 }), /base/)
  // 抛错之前不能留下任何已排好的调度。
  assert.deepEqual(clock.rampCalls, [])
})

// ---- 同一时刻重复排、复位、倒放后再前进 ----

test('同一时刻再排一次（先 cancel 再排）不违反 setValueCurveAtTime 的重叠规则', () => {
  const { clock, filters } = setup()
  startFailAudioSequence(clock, filters, 1, LOWPASS_START, { durationMs: 1000, base: BASE })
  assert.doesNotThrow(() => startFailAudioSequence(clock, filters, 1, LOWPASS_START, { durationMs: 1000, phaseMs: 400, base: BASE }))
})

test('复位：撤掉曲线，频率回到基准速率，音量回到失败前的基准，高通与低通回到失败前的值', () => {
  const { clock, lowpass, highpass, filters } = setup()
  startFailAudioSequence(clock, filters, 2, LOWPASS_START, { durationMs: 1000, phaseMs: 300, base: BASE })
  resetFailAudioSequence(clock, filters, 2.2, BASE)

  // 频率：零长斜坡到基准速率（撤掉原斜坡并立即落到基准）。
  assert.deepEqual(clock.rampCalls.at(-1), [1.5, 0, 1.5])
  // 音量：回到基准（不是基准 × 0.5）。
  assert.equal(clock.volume, 0.6)
  // 低通：先撤掉排好的曲线，再瞬时回到失败前的值。
  assert.deepEqual(lowpass.calls.slice(-2), [
    { method: 'cancelScheduledValues', args: [2.2] },
    { method: 'setValueAtTime', args: [LOWPASS_START, 2.2] },
  ])
  // 高通：同样先撤、再回到 1 Hz。
  assert.deepEqual(highpass.calls.slice(-2), [
    { method: 'cancelScheduledValues', args: [2.2] },
    { method: 'setValueAtTime', args: [1, 2.2] },
  ])
})

test('倒放越过 T_fail 后再前进：复位 → 重新排，排布与第一次完全相同，音量仍是 base × 0.5（不累乘）', () => {
  const first = setup()
  startFailAudioSequence(first.clock, first.filters, 2, LOWPASS_START, { durationMs: 1000, phaseMs: 0, base: BASE })

  const second = setup()
  startFailAudioSequence(second.clock, second.filters, 2, LOWPASS_START, { durationMs: 1000, phaseMs: 0, base: BASE })
  resetFailAudioSequence(second.clock, second.filters, 2.1, BASE)
  startFailAudioSequence(second.clock, second.filters, 2.4, LOWPASS_START, { durationMs: 1000, phaseMs: 0, base: BASE })

  // 再前进时排出来的斜坡与第一次完全一样（参数相同，不因为经历过复位而改变）。
  assert.deepEqual(second.clock.rampCalls.at(-1), first.clock.rampCalls.at(-1))
  assert.equal(second.clock.volume, 0.6 * 0.5)
  assert.equal(first.clock.volume, 0.6 * 0.5)
})

test('复位是 base 的函数：不管之前排过多少次，复位后的音量与频率都只由基准决定', () => {
  const { clock, filters } = setup(0.8)
  for (let i = 0; i < 3; i++) {
    startFailAudioSequence(clock, filters, i, LOWPASS_START, { durationMs: 1000, base: BASE })
  }
  resetFailAudioSequence(clock, filters, 9, BASE)
  assert.equal(clock.volume, 0.6)
  assert.deepEqual(clock.rampCalls.at(-1), [1.5, 0, 1.5])
})
