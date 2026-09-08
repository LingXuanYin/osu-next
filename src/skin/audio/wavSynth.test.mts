import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeWavDataUri, synthSoundDataUri } from './wavSynth.ts'

test('容器头：RIFF/WAVE/fmt /data 四个 chunk 齐全，16-bit / mono / 采样率透传', () => {
  const uri = synthSoundDataUri({ durationMs: 50, volume: 0.5, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }] })
  const decoded = decodeWavDataUri(uri)
  assert.equal(decoded.channels, 1)
  assert.equal(decoded.bitsPerSample, 16)
  assert.equal(decoded.sampleRate, 44100)
})

test('data URI 前缀正确，且解码失败时 decodeWavDataUri 明确抛错而不是静默返回垃圾数据', () => {
  assert.throws(() => decodeWavDataUri('data:audio/wav;base64,' + btoa('not a wav')), /RIFF|WAVE/)
  assert.throws(() => decodeWavDataUri('data:text/plain;base64,AAAA'), /not a WAV/)
})

test('时长换算正确：50ms @ 44100Hz ≈ 2205 个采样点（±1，取整误差）', () => {
  const uri = synthSoundDataUri({ durationMs: 50, volume: 0.5, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }] })
  const { samples } = decodeWavDataUri(uri)
  assert.ok(Math.abs(samples.length - 2205) <= 1)
})

test('峰值音量按 volume 归一化：单层正弦波的采样峰值应接近 volume * 32767', () => {
  const uri = synthSoundDataUri({
    durationMs: 100,
    volume: 0.8,
    decayRate: 0, // 关掉衰减，方便断言稳定态峰值
    attackMs: 1,
    layers: [{ waveform: 'sine', freqHz: 500, weight: 1 }],
  })
  const { samples } = decodeWavDataUri(uri)
  let peak = 0
  for (const s of samples) peak = Math.max(peak, Math.abs(s))
  const expected = 0.8 * 0x7fff
  assert.ok(Math.abs(peak - expected) / expected < 0.02, `峰值 ${peak} 应接近 ${expected}`)
})

test('包络：起音之后整体是衰减趋势（后半段的能量显著低于前半段）', () => {
  const uri = synthSoundDataUri({
    durationMs: 100,
    volume: 1,
    decayRate: 6,
    attackMs: 2,
    layers: [{ waveform: 'sine', freqHz: 500, weight: 1 }],
  })
  const { samples } = decodeWavDataUri(uri)
  const half = Math.floor(samples.length / 2)
  const rms = (arr: Int16Array) => Math.sqrt(arr.reduce((sum, v) => sum + v * v, 0) / arr.length)
  const firstHalf = rms(samples.slice(0, half))
  const secondHalf = rms(samples.slice(half))
  assert.ok(secondHalf < firstHalf * 0.5, `衰减不够：前半 RMS=${firstHalf}，后半 RMS=${secondHalf}`)
})

test('多层混音不削波：sine + noise 混合后所有采样点都在 Int16 范围内（编码函数本身保证，这里验证没有静默截断成一堆 ±32767）', () => {
  const uri = synthSoundDataUri({
    durationMs: 80,
    volume: 0.9,
    layers: [
      { waveform: 'sine', freqHz: 150, weight: 0.7 },
      { waveform: 'noise', weight: 0.5, noiseFilter: 0.5 },
    ],
  })
  const { samples } = decodeWavDataUri(uri)
  let clipped = 0
  for (const s of samples) if (Math.abs(s) >= 0x7fff) clipped++
  assert.ok(clipped < samples.length * 0.05, `削波采样点过多：${clipped}/${samples.length}`)
})

test('noise 波形确实产生非平凡的宽频信号（不是恒零/恒定值）', () => {
  const uri = synthSoundDataUri({ durationMs: 50, volume: 1, decayRate: 0, attackMs: 1, layers: [{ waveform: 'noise', weight: 1 }] })
  const { samples } = decodeWavDataUri(uri)
  const unique = new Set(samples)
  assert.ok(unique.size > samples.length * 0.5, 'noise 层应该产生大量不同的采样值')
})

test('sweepToHz 存在时频率会随时间变化（用零交叉点间隔递减/递增来间接验证，而不是重新实现 FFT）', () => {
  const uri = synthSoundDataUri({
    durationMs: 100,
    volume: 1,
    decayRate: 0,
    attackMs: 1,
    layers: [{ waveform: 'sine', freqHz: 400, sweepToHz: 1600, weight: 1 }],
  })
  const { samples, sampleRate } = decodeWavDataUri(uri)
  const zeroCrossings: number[] = []
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) zeroCrossings.push(i)
  }
  assert.ok(zeroCrossings.length > 4)
  const earlyGap = zeroCrossings[1] - zeroCrossings[0]
  const lateGap = zeroCrossings.at(-1)! - zeroCrossings.at(-2)!
  // 频率升高 → 周期变短 → 零交叉间隔变小。
  assert.ok(lateGap < earlyGap, `sweep 应让零交叉间隔变短：early=${earlyGap} late=${lateGap}`)
  void sampleRate
})

test('同一份 SoundSpec 的确定性部分（时长/包络/混音）不受 noise 随机性影响——采样点数与峰值稳定', () => {
  const spec = { durationMs: 60, volume: 0.6, layers: [{ waveform: 'sine' as const, freqHz: 700, weight: 1 }] }
  const a = decodeWavDataUri(synthSoundDataUri(spec))
  const b = decodeWavDataUri(synthSoundDataUri(spec))
  assert.equal(a.samples.length, b.samples.length)
  assert.deepEqual([...a.samples], [...b.samples], '不含 noise 层时应逐样本确定性相等')
})
