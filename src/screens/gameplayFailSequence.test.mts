// 21 号票：`gameplayFailSequence.ts` 的机制测试——假 `AudioClock`/`AudioParam`，不依赖真实
// Web Audio（Node 没有），风格与 `src/engine/AudioClock.test.mts` 的 `FakeAudioParam` 一致。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  startFailAudioSequence,
  buildLowpassCutoffCurve,
  outCubic,
  FAIL_ANIMATION_DURATION_MS,
  FAIL_FILTER_CUTOFF_HZ,
  FAIL_VOLUME_MULTIPLIER,
  type FailAudioClock,
  type FailAudioParam,
} from './gameplayFailSequence.ts'

class FakeParam implements FailAudioParam {
  calls: Array<{ method: string; args: unknown[] }> = []
  setValueAtTime(value: number, startTime: number): void {
    this.calls.push({ method: 'setValueAtTime', args: [value, startTime] })
  }
  setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): void {
    this.calls.push({ method: 'setValueCurveAtTime', args: [values, startTime, duration] })
  }
  cancelScheduledValues(startTime: number): void {
    this.calls.push({ method: 'cancelScheduledValues', args: [startTime] })
  }
}

class FakeClock implements FailAudioClock {
  rampCalls: Array<{ targetRate: number; durationMs: number }> = []
  volume = 0.8
  /** 判定时钟速率——本模块绝不应该碰它，测试里只读不写，最后断言仍等于初始值。 */
  currentRate = 1
  rampFrequencyTo(targetRate: number, durationMs: number): void {
    this.rampCalls.push({ targetRate, durationMs })
  }
  setVolume(volume: number): void {
    this.volume = volume
  }
}

test('outCubic：起点 0、终点 1，且严格单调递增（OutCubic 形状）', () => {
  assert.equal(outCubic(0), 0)
  assert.equal(outCubic(1), 1)
  let last = -Infinity
  for (let i = 0; i <= 10; i++) {
    const v = outCubic(i / 10)
    assert.ok(v >= last, `outCubic 应该单调不减，t=${i / 10} 处退步了`)
    last = v
  }
  // OutCubic 前段快、后段慢——t=0.5 处应该已经越过线性插值的中点 0.5。
  assert.ok(outCubic(0.5) > 0.5, 'OutCubic 应该是"快出慢入"，中点应该超过线性值')
})

test('buildLowpassCutoffCurve：首尾精确落在 startHz/endHz，中间单调下降（startHz > endHz 时）', () => {
  const curve = buildLowpassCutoffCurve(22049, 300, 8)
  assert.equal(curve.length, 8)
  assert.equal(curve[0], 22049)
  assert.equal(curve[7], 300)
  for (let i = 1; i < curve.length; i++) {
    assert.ok(curve[i]! <= curve[i - 1]!, `曲线应该单调下降，i=${i} 处上升了`)
  }
})

test('startFailAudioSequence：三层效果全部触发（不是三选一），且都用对应的调用方式', () => {
  const clock = new FakeClock()
  const lowpass = new FakeParam()
  const highpass = new FakeParam()
  const nowSec = 12.5

  startFailAudioSequence(clock, { lowpassFrequency: lowpass, highpassFrequency: highpass }, nowSec, 22049)

  // 1) 频率补间：目标 0，历时官方的 2500ms。
  assert.deepEqual(clock.rampCalls, [{ targetRate: 0, durationMs: FAIL_ANIMATION_DURATION_MS }])

  // 2) 音量砍半：调用前是 0.8，调用后应该精确是 0.8 * 0.5。
  assert.equal(clock.volume, 0.8 * FAIL_VOLUME_MULTIPLIER)

  // 3a) 高通：瞬时跳变（setValueAtTime，不是补间曲线）。
  const highpassCall = highpass.calls.find((c) => c.method === 'setValueAtTime')
  assert.ok(highpassCall, '高通应该用 setValueAtTime 瞬时跳变')
  assert.deepEqual(highpassCall!.args, [FAIL_FILTER_CUTOFF_HZ, nowSec])
  assert.ok(!highpass.calls.some((c) => c.method === 'setValueCurveAtTime'), '高通不应该走补间曲线')

  // 3b) 低通：OutCubic 补间曲线，2500ms，终点精确是 300Hz。
  const lowpassCall = lowpass.calls.find((c) => c.method === 'setValueCurveAtTime')
  assert.ok(lowpassCall, '低通应该用 setValueCurveAtTime 补间')
  const [curve, startTime, duration] = lowpassCall!.args as [Float32Array, number, number]
  assert.equal(startTime, nowSec)
  assert.equal(duration, FAIL_ANIMATION_DURATION_MS / 1000)
  assert.equal(curve[0], 22049)
  assert.equal(curve[curve.length - 1], FAIL_FILTER_CUTOFF_HZ)

  // 判定时钟速率完全不受影响——本模块从未写过 currentRate，这里再显式确认一次没有任何旁路改动它。
  assert.equal(clock.currentRate, 1)
})

test('startFailAudioSequence：不是三选一——三层任意一层缺席都应该让这条测试失败', () => {
  const clock = new FakeClock()
  const lowpass = new FakeParam()
  const highpass = new FakeParam()
  startFailAudioSequence(clock, { lowpassFrequency: lowpass, highpassFrequency: highpass }, 0, 22049)

  const triggered = {
    frequency: clock.rampCalls.length > 0,
    volume: clock.volume !== 0.8,
    lowpass: lowpass.calls.some((c) => c.method === 'setValueCurveAtTime'),
    highpass: highpass.calls.some((c) => c.method === 'setValueAtTime'),
  }
  assert.deepEqual(triggered, { frequency: true, volume: true, lowpass: true, highpass: true })
})
