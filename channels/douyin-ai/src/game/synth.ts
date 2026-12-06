/**
 * 用节拍表现场合成整首配乐（PCM），并编码成 16-bit 单声道 WAV。
 * 不依赖任何外部音频素材；旋律音符与谱面音符逐一对齐。纯函数，无平台依赖。
 */
import { createRng, timingOf, validateSong, type SongSpec } from './chart'

export const SYNTH_SAMPLE_RATE = 22050

type Wave = 'sine' | 'triangle' | 'soft-square' | 'saw'

function midiToFreq(midi: number) {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function osc(wave: Wave, phase: number) {
  const s = Math.sin(phase)
  if (wave === 'sine') return s
  if (wave === 'soft-square') return Math.tanh(3 * s) * 0.8
  if (wave === 'triangle') return (2 / Math.PI) * Math.asin(s)
  // saw：前四个谐波
  return (s + Math.sin(2 * phase) / 2 + Math.sin(3 * phase) / 3 + Math.sin(4 * phase) / 4) * 0.55
}

interface ToneOptions {
  startSec: number
  durSec: number
  freq: number
  amp: number
  wave: Wave
  attackSec?: number
  decaySec?: number
  /** 频率随时间指数滑落到 freq * glideTo（kick 用） */
  glideTo?: number
  glideSec?: number
}

function addTone(buf: Float32Array, sr: number, o: ToneOptions) {
  const start = Math.max(0, Math.floor(o.startSec * sr))
  const len = Math.floor(o.durSec * sr)
  const end = Math.min(buf.length, start + len)
  const attack = Math.max(1, Math.floor((o.attackSec ?? 0.005) * sr))
  const decay = o.decaySec ?? o.durSec
  const release = Math.max(1, Math.floor(0.006 * sr))
  let phase = 0
  for (let i = start; i < end; i += 1) {
    const n = i - start
    const t = n / sr
    let f = o.freq
    if (o.glideTo !== undefined) {
      const g = Math.exp(-t / (o.glideSec ?? 0.05))
      f = o.freq * (o.glideTo + (1 - o.glideTo) * g)
    }
    phase += (2 * Math.PI * f) / sr
    let env = n < attack ? n / attack : Math.exp(-(t - attack / sr) / decay)
    const tail = end - i
    if (tail < release) env *= tail / release
    buf[i] += osc(o.wave, phase) * o.amp * env
  }
}

function addNoise(buf: Float32Array, sr: number, rng: () => number, startSec: number, durSec: number, amp: number, decaySec: number, bright: boolean) {
  const start = Math.max(0, Math.floor(startSec * sr))
  const end = Math.min(buf.length, start + Math.floor(durSec * sr))
  let prev = 0
  for (let i = start; i < end; i += 1) {
    const t = (i - start) / sr
    const white = rng() * 2 - 1
    // bright：一阶差分近似高通；否则一阶低通
    const v = bright ? white - prev : prev + (white - prev) * 0.35
    prev = bright ? white : v
    buf[i] += v * amp * Math.exp(-t / decaySec)
  }
}

/** 合成整首曲子，返回 [-1, 1] 的浮点采样 */
export function synthesizeSong(song: SongSpec, sampleRate = SYNTH_SAMPLE_RATE): Float32Array {
  validateSong(song)
  const sr = sampleRate
  const { beatMs, stepMs, barMs, songLengthMs } = timingOf(song)
  const beat = beatMs / 1000
  const step = stepMs / 1000
  const bar = barMs / 1000
  const offset = song.offsetMs / 1000
  const buf = new Float32Array(Math.ceil((songLengthMs / 1000 + 0.8) * sr))
  const rng = createRng(song.seed ^ 0x5eed)
  const stepsPerBar = song.beatsPerBar * song.stepsPerBeat
  const totalBars = song.leadInBars + song.bars.length + song.outroBars

  for (let b = 0; b < totalBars; b += 1) {
    const barStart = offset + b * bar
    const inLeadIn = b < song.leadInBars
    const melodyIndex = b - song.leadInBars
    const inMelody = melodyIndex >= 0 && melodyIndex < song.bars.length
    const isOutro = melodyIndex >= song.bars.length
    const chordIdx = ((melodyIndex % song.chordRoots.length) + song.chordRoots.length) % song.chordRoots.length
    const root = isOutro ? song.chordRoots[0] : song.chordRoots[chordIdx]
    const minor = isOutro ? song.chordMinor[0] : song.chordMinor[chordIdx]

    for (let k = 0; k < song.beatsPerBar; k += 1) {
      const t = barStart + k * beat
      if (isOutro && k > 0) break
      // kick
      addTone(buf, sr, { startSec: t, durSec: 0.22, freq: 150, glideTo: 0.3, glideSec: 0.04, amp: 0.55, wave: 'sine', attackSec: 0.002, decaySec: 0.09 })
      // 倒数节拍器
      if (inLeadIn) {
        addTone(buf, sr, { startSec: t, durSec: 0.06, freq: k === 0 ? 1760 : 1320, amp: 0.16, wave: 'sine', decaySec: 0.02 })
      }
      // clap：二、四拍
      if (inMelody && k % 2 === 1) {
        addNoise(buf, sr, rng, t, 0.16, 0.26, 0.05, false)
      }
    }

    // hi-hat：反拍八分
    if (!isOutro && b >= 1) {
      for (let s = 1; s < stepsPerBar; s += 2) {
        addNoise(buf, sr, rng, barStart + s * step, 0.05, 0.12, 0.012, true)
      }
    }

    // 和弦垫底
    if (b >= song.leadInBars - 1) {
      const third = minor ? 3 : 4
      const padLen = isOutro ? bar * 1.4 : bar
      for (const iv of [12, 12 + third, 19]) {
        addTone(buf, sr, { startSec: barStart, durSec: padLen, freq: midiToFreq(root + iv), amp: 0.045, wave: 'triangle', attackSec: 0.06, decaySec: padLen * 1.2 })
      }
    }

    // 贝斯：八分根音，第 4、8 格跳八度
    if (inMelody) {
      for (let s = 0; s < stepsPerBar; s += 1) {
        const midi = root + (s % 4 === 3 ? 12 : 0)
        addTone(buf, sr, { startSec: barStart + s * step, durSec: step * 0.9, freq: midiToFreq(midi), amp: 0.17, wave: 'saw', decaySec: 0.12 })
      }
    }

    // 旋律：节拍表里每个数字 = 一个圆圈 = 一个音
    if (inMelody) {
      const pattern = song.bars[melodyIndex]
      for (let s = 0; s < stepsPerBar; s += 1) {
        const ch = pattern[s]
        if (ch === '.') continue
        let len = 1
        while (s + len < stepsPerBar && pattern[s + len] === '.' && len < 3) len += 1
        const midi = song.scale[Number(ch) - 1]
        addTone(buf, sr, { startSec: barStart + s * step, durSec: step * len * 0.95, freq: midiToFreq(midi), amp: 0.2, wave: 'soft-square', attackSec: 0.004, decaySec: 0.16 + 0.05 * len })
      }
    }
  }

  let peak = 0
  for (let i = 0; i < buf.length; i += 1) {
    const a = Math.abs(buf[i])
    if (a > peak) peak = a
  }
  const gain = peak > 0 ? 0.89 / peak : 1
  for (let i = 0; i < buf.length; i += 1) buf[i] *= gain
  return buf
}

/** 浮点采样 → 16-bit PCM 单声道 WAV */
export function encodeWav(samples: Float32Array, sampleRate = SYNTH_SAMPLE_RATE): ArrayBuffer {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, dataBytes, true)
  let o = 44
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true)
    o += 2
  }
  return buffer
}
