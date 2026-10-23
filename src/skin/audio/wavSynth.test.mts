import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { decodeWavDataUri, synthSoundDataUri, zeroCrossingHz, zeroCrossingToleranceHz, type SoundSpec } from './wavSynth.ts'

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

// ---------------------------------------------------------------------
// 28d：扫频的相位（瞬时频率的积分）、噪声的确定性、无扫频层的字节不变
// ---------------------------------------------------------------------

const sha16 = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16)

test('无扫频、无噪声的层：字节与扫频修正前逐位相同（黄金哈希取自修正前的输出）', () => {
  const cases: Array<[string, SoundSpec, string]> = [
    ['sine440', { durationMs: 50, volume: 0.5, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }] }, '0204080559a3fcba'],
    ['triangle1200', { durationMs: 140, decayRate: 3.5, volume: 0.8, layers: [{ waveform: 'triangle', freqHz: 1200, weight: 1 }] }, '6c5ac6e9f507c1fc'],
    ['square1200', { durationMs: 60, decayRate: 8, volume: 0.6, layers: [{ waveform: 'square', freqHz: 1200, weight: 1 }] }, '709cbfb2e1493334'],
    [
      'twoLayerSine',
      {
        durationMs: 65,
        decayRate: 6,
        volume: 1,
        layers: [
          { waveform: 'sine', freqHz: 150, weight: 0.7 },
          { waveform: 'triangle', freqHz: 300, weight: 0.3 },
        ],
      },
      '95aa6a1bc0015621',
    ],
  ]
  for (const [name, spec, golden] of cases) assert.equal(sha16(synthSoundDataUri(spec)), golden, `${name} 的字节变了`)
})

test('noise 层：同一份 SoundSpec 两次合成字节相同，且与 Math.random 无关（种子固定）', () => {
  const spec: SoundSpec = {
    durationMs: 60,
    volume: 0.7,
    layers: [
      { waveform: 'noise', weight: 0.5, noiseFilter: 0.5 },
      { waveform: 'sine', freqHz: 300, weight: 0.5 },
    ],
  }
  const realRandom = Math.random
  try {
    // 两次合成各喂一条不同的"随机数"序列：只要噪声还走 Math.random，两份字节必然不同。
    let a = 0
    Math.random = () => (a++ * 0.618) % 1
    const first = synthSoundDataUri(spec)
    let b = 0
    Math.random = () => (b++ * 0.382 + 0.25) % 1
    const second = synthSoundDataUri(spec)
    assert.equal(first, second)
  } finally {
    Math.random = realRandom
  }
})

test('扫频的相位是瞬时频率的积分：400→1600 Hz、100 ms 的中段与尾段读数落在窗口中心的瞬时频率附近（容差见 zeroCrossingToleranceHz）', () => {
  const spec: SoundSpec = {
    durationMs: 100,
    volume: 1,
    decayRate: 0,
    attackMs: 1,
    layers: [{ waveform: 'sine', freqHz: 400, sweepToHz: 1600, weight: 1 }],
  }
  const { samples, sampleRate } = decodeWavDataUri(synthSoundDataUri(spec))
  const W = 20
  // 瞬时频率 f(t) = 400 + 1200·t/100ms。窗口读数 = 窗口内平均频率：中段窗口对称，等于 f(50ms) = 1000 Hz；
  // 尾段窗口 [80, 100] 的中心在 90 ms，等于 f(90ms) = 1480 Hz。
  const midHz = zeroCrossingHz(samples, sampleRate, 50 - W / 2, 50 + W / 2)
  const tailHz = zeroCrossingHz(samples, sampleRate, 100 - W, 100)
  const tol = zeroCrossingToleranceHz(W, sampleRate, 1600)
  assert.ok(Math.abs(midHz - 1000) <= tol, `中段 ${midHz.toFixed(1)} Hz 应在 1000 ± ${tol.toFixed(1)} Hz 内`)
  assert.ok(Math.abs(tailHz - 1480) <= tol, `尾段 ${tailHz.toFixed(1)} Hz 应在 1480 ± ${tol.toFixed(1)} Hz 内`)
})
