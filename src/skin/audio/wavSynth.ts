// 手写 16-bit PCM WAV 容器编码 + 一个小型逐样本包络合成器。`SkinSource.getSampleUrl()` 必须
// 同步返回（CLAUDE.md「四条接缝」），所以这里不用 `OfflineAudioContext`（异步）渲染音频，而是
// 用纯数学逐样本算出波形、手工拼 RIFF/WAVE 容器头，跟 `svg/primitives.ts` 生成纹理是同一套思路：
// 运行期计算出结果、编码成 `data:` URI，不落地任何二进制资源。
//
// RIFF 容器结构（chunk 顺序/字段宽度）是 WAV 文件格式规范本身的公开结构，不属于任何一方的版权
// 表达；`hitSounds.ts` 里每个具体音效的音高/包络设计依据见该文件顶部注释与逐条注释。

const SAMPLE_RATE = 44100
const BITS_PER_SAMPLE = 16
const BYTES_PER_SAMPLE = BITS_PER_SAMPLE / 8

/** 噪声层的确定性种子：第 i 层用 `NOISE_SEED_BASE + i`，i 是它在 `SoundSpec.layers` 里的序号。每次合成都从这个
 *  种子重新开始，所以同一份 `SoundSpec` 恒得同一段字节（缓存与测试断言都依赖这一点）。同一份 spec 内各噪声层的
 *  种子不同，序列互不相关；不同 spec 的同序号噪声层会得到相同的白噪声序列，只影响"两个音逐样本是否相同"，
 *  包络与滤波各不相同，听感上不构成问题。 */
const NOISE_SEED_BASE = 0x6f0c3a91

/** 每个噪声层的运行状态：一阶低通的上一个输出值，以及它自己的白噪声源。 */
interface NoiseState {
  prev: number
  white: () => number
}

/** xorshift32（Marsaglia 2003）：确定性的白噪声源，输出落在 [-1, 1)，与原来 `Math.random() * 2 - 1` 同一值域。
 *  种子不能为 0（为 0 时序列恒为 0）。 */
function makeNoiseSource(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return (x / 0x100000000) * 2 - 1
  }
}

export type Waveform = 'sine' | 'triangle' | 'square' | 'noise'

export interface ToneLayer {
  waveform: Waveform
  /** 起始频率（Hz）。`noise` 波形忽略此字段。 */
  freqHz?: number
  /** 若给出，瞬时频率在音符时值内线性滑向这个目标（用于类似"哨声"的上扬音高）。相位是瞬时频率的积分，见 `layerSample`。 */
  sweepToHz?: number
  /** 这一层在混音里的相对峰值权重，0..1；多层叠加后整体按 `SoundSpec.volume` 归一化。 */
  weight: number
  /** 仅 `noise` 波形：0..1，一阶低通的平滑系数。越大越"闷"（低频占比越高），
   *  0 = 不滤波的全频白噪声。 */
  noiseFilter?: number
}

export interface SoundSpec {
  durationMs: number
  layers: ToneLayer[]
  /** 起音时长（毫秒）。默认 3ms 的快速起音，读起来是"打击感"而不是渐入的"鸣响感"。 */
  attackMs?: number
  /** 指数衰减速率：`exp(-decayRate * progress)`，progress 是 0..1 的归一化播放进度。
   *  越大衰减越快（更短促的"点"感），越小衰减越慢（更长的"拖尾"感）。 */
  decayRate?: number
  /** 整体峰值音量，0..1，混音后统一乘上。 */
  volume: number
}

/** 生成一段声音并编码成 `data:audio/wav;base64,...`。同步、无副作用、纯函数——给定同一个
 *  `SoundSpec` 恒返回同一段字节，方便测试直接断言波形属性。 */
export function synthSoundDataUri(spec: SoundSpec): string {
  return pcmToWavDataUri(synthSoundSamples(spec), SAMPLE_RATE)
}

/** 合成采样率（Hz）。`synthSoundSamples` 的输出按它解释。 */
export const SYNTH_SAMPLE_RATE = SAMPLE_RATE

/** `synthSoundDataUri` 的前半段：同一份 `SoundSpec` 恒得同一段 16-bit 单声道采样（`SYNTH_SAMPLE_RATE`）。
 *  09b 的向导要把点击摆进一条节拍轨，需要裸采样，所以单独导出（票面 D8）。 */
export function synthSoundSamples(spec: SoundSpec): Int16Array {
  const sampleCount = Math.max(1, Math.round((spec.durationMs / 1000) * SAMPLE_RATE))
  const attackSamples = Math.min(sampleCount, Math.max(1, Math.round((SAMPLE_RATE * (spec.attackMs ?? 3)) / 1000)))
  const decayRate = spec.decayRate ?? 5
  const samples = new Int16Array(sampleCount)

  // 每个 noise 层各自持有一份一阶低通的运行状态（层与层之间不共享滤波器历史）与一个确定性白噪声源（种子见
  // `NOISE_SEED_BASE`）。两者都在这一次调用里从零开始，所以同一份 `SoundSpec` 恒得同一段字节。
  const noiseState: NoiseState[] = spec.layers.map((_, li) => ({ prev: 0, white: makeNoiseSource(NOISE_SEED_BASE + li) }))

  let peak = 0
  const raw = new Float64Array(sampleCount)

  for (let i = 0; i < sampleCount; i++) {
    const t = i / SAMPLE_RATE
    const progress = i / sampleCount

    let mix = 0
    for (let li = 0; li < spec.layers.length; li++) {
      const layer = spec.layers[li]
      mix += layerSample(layer, t, progress, noiseState, li) * layer.weight
    }

    const attackEnv = i < attackSamples ? i / attackSamples : 1
    const decayEnv = Math.exp(-decayRate * progress)
    const value = mix * attackEnv * decayEnv
    raw[i] = value
    const abs = Math.abs(value)
    if (abs > peak) peak = abs
  }

  // 归一化到 `spec.volume`：多层叠加后原始峰值不一定是 1，按实际峰值缩放到目标响度，
  // 避免"多层加起来削波"或"单层音量设太保守导致偏小声"两种情况。
  const scale = peak > 1e-9 ? spec.volume / peak : 0
  for (let i = 0; i < sampleCount; i++) {
    const clamped = Math.max(-1, Math.min(1, raw[i] * scale))
    samples[i] = Math.round(clamped * 0x7fff)
  }

  return samples
}

function layerSample(layer: ToneLayer, t: number, progress: number, noiseState: NoiseState[], layerIndex: number): number {
  if (layer.waveform === 'noise') {
    const state = noiseState[layerIndex]!
    const white = state.white()
    const k = layer.noiseFilter ?? 0
    const filtered = state.prev + (white - state.prev) * (1 - k)
    state.prev = filtered
    return filtered
  }

  const f0 = layer.freqHz ?? 440
  // 相位 = 瞬时频率对时间的积分。无扫频时瞬时频率恒为 f0，相位就是 2π·f0·t（与扫频修正前逐位相同）。
  // 有扫频时瞬时频率 f(t) = f0 + (f1 − f0)·t/T（T 为音符时值），积分得 f0·t + (f1 − f0)·t²/(2T)；
  // `progress` = t/T，所以 t²/(2T) = t·progress/2。
  const phase =
    layer.sweepToHz !== undefined ? 2 * Math.PI * (f0 * t + ((layer.sweepToHz - f0) * t * progress) / 2) : 2 * Math.PI * f0 * t

  switch (layer.waveform) {
    case 'sine':
      return Math.sin(phase)
    case 'triangle':
      return (2 / Math.PI) * Math.asin(Math.sin(phase))
    case 'square':
      return Math.sin(phase) >= 0 ? 1 : -1
    default:
      return 0
  }
}

/** 16-bit 单声道 PCM → 完整的 RIFF/WAVE 字节（`decodeAudioData` 可直接吃）。 */
export function pcmToWavBytes(samples: Int16Array, sampleRate: number): Uint8Array {
  const blockAlign = BYTES_PER_SAMPLE // mono
  const byteRate = sampleRate * blockAlign
  const dataSize = samples.length * BYTES_PER_SAMPLE
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size (PCM)
  view.setUint16(20, 1, true) // audio format 1 = PCM
  view.setUint16(22, 1, true) // channel count = mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, BITS_PER_SAMPLE, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * BYTES_PER_SAMPLE, samples[i], true)
  }

  return new Uint8Array(buffer)
}

function pcmToWavDataUri(samples: Int16Array, sampleRate: number): string {
  const bytes = pcmToWavBytes(samples, sampleRate)
  let binary = ''
  const chunkSize = 0x8000 // 避免 String.fromCharCode(...spread) 撞调用栈上限
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }

  return `data:audio/wav;base64,${btoa(binary)}`
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

/** 解析一段 `data:audio/wav;base64,...` 的容器头，供测试断言用（生产代码不需要反解自己刚编好的
 *  数据，这个函数只服务 `wavSynth.test.mts`）。 */
export function decodeWavDataUri(dataUri: string): {
  sampleRate: number
  bitsPerSample: number
  channels: number
  samples: Int16Array
} {
  const prefix = 'data:audio/wav;base64,'
  if (!dataUri.startsWith(prefix)) throw new Error('not a WAV data URI')
  const binary = atob(dataUri.slice(prefix.length))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  if (bytes.length < 44) throw new Error('malformed RIFF/WAVE header: shorter than the fixed 44-byte header')
  const view = new DataView(bytes.buffer)

  const riff = readAscii(view, 0, 4)
  const wave = readAscii(view, 8, 4)
  if (riff !== 'RIFF' || wave !== 'WAVE') throw new Error('malformed RIFF/WAVE header')
  const fmtTag = readAscii(view, 12, 4)
  if (fmtTag !== 'fmt ') throw new Error('missing fmt chunk')

  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)
  const dataTag = readAscii(view, 36, 4)
  if (dataTag !== 'data') throw new Error('missing data chunk')
  const dataSize = view.getUint32(40, true)

  const samples = new Int16Array(dataSize / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true)

  return { sampleRate, bitsPerSample, channels, samples }
}

/** 测试专用：窗口 [fromMs, toMs] 内的过零率折算成频率（Hz），量法同 28b-1 的读数：窗口内的过零点数 / (2 × 窗口秒数)。
 *  窗口取在采样点上时，读数是窗口内瞬时频率的平均；对称窗口（中段）等于窗口中心的瞬时频率。 */
export function zeroCrossingHz(samples: Int16Array, sampleRate: number, fromMs: number, toMs: number): number {
  const i0 = Math.round((fromMs / 1000) * sampleRate)
  const i1 = Math.min(samples.length - 1, Math.round((toMs / 1000) * sampleRate))
  let crossings = 0
  for (let i = i0 + 1; i <= i1; i++) {
    const a = samples[i - 1]!
    const b = samples[i]!
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) crossings++
  }
  return crossings / (2 * ((toMs - fromMs) / 1000))
}

/** 测试专用：`zeroCrossingHz` 读数的容差（Hz），三项相加：
 *  1. 计数量化：窗口内过零点数是整数。真实相位推进 Φ 满足 |N − Φ/π| < 1，而 Φ/π = 2·f̄·W，故读数偏差 < 1/(2W)。
 *  2. 采样网格：窗口端点取在采样点上，端点挪动一个采样点等于窗口长度变 1/SR，读数相对偏差 ≤ 1/(SR·W)，
 *     即 `maxHz / (SR·W)`（`maxHz` 取窗口内最高的瞬时频率）。
 *  3. 斜坡 `rampHz`，由调用方给：端点窗口的平均频率偏离端点 |Δf|·(W/2)/T（线性扫频）；对称的中段窗口取 0。
 *  @param windowMs 窗口长度 W（毫秒）。 */
export function zeroCrossingToleranceHz(windowMs: number, sampleRate: number, maxHz: number, rampHz = 0): number {
  const w = windowMs / 1000
  return 1 / (2 * w) + maxHz / (sampleRate * w) + rampHz
}

function readAscii(view: DataView, offset: number, length: number): string {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i))
  return s
}
