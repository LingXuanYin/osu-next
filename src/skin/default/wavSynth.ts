// Procedural WAV synthesis for hitsound placeholders. getSampleUrl() must return synchronously
// (see skin/types.ts), so rather than rendering through an async OfflineAudioContext this walks a
// short sample-by-sample envelope by hand and packs it into a standard 16-bit PCM WAV container —
// pure math, no external audio assets, no copyright risk. Clearly a placeholder tone, not a
// sampled hit sound; see DefaultSkin.ts "known gaps".

export type Waveform = 'sine' | 'triangle' | 'square' | 'noise'

export interface ToneSpec {
  freqHz: number
  /** Optional linear pitch sweep target (whistle-like sounds sweep upward). */
  sweepToHz?: number
  durationMs: number
  waveform: Waveform
  /** Peak amplitude, 0..1. */
  volume: number
}

const SAMPLE_RATE = 22050

export function synthToneDataUri(spec: ToneSpec): string {
  const sampleCount = Math.max(1, Math.round((spec.durationMs / 1000) * SAMPLE_RATE))
  const samples = new Int16Array(sampleCount)
  const attackSamples = Math.min(sampleCount, Math.round(SAMPLE_RATE * 0.003))

  for (let i = 0; i < sampleCount; i++) {
    const t = i / SAMPLE_RATE
    const progress = i / sampleCount
    const freq = spec.sweepToHz !== undefined ? spec.freqHz + (spec.sweepToHz - spec.freqHz) * progress : spec.freqHz
    const phase = 2 * Math.PI * freq * t

    let raw: number
    switch (spec.waveform) {
      case 'sine':
        raw = Math.sin(phase)
        break
      case 'triangle':
        raw = (2 / Math.PI) * Math.asin(Math.sin(phase))
        break
      case 'square':
        raw = Math.sin(phase) >= 0 ? 1 : -1
        break
      case 'noise':
        raw = Math.random() * 2 - 1
        break
      default:
        raw = 0
    }

    // Fast attack + exponential decay so every synthesized tone reads as a short percussive "hit"
    // rather than a sustained beep.
    const attackEnv = i < attackSamples ? i / attackSamples : 1
    const decayEnv = Math.exp(-4 * progress)
    const sample = raw * spec.volume * attackEnv * decayEnv
    samples[i] = Math.max(-1, Math.min(1, sample)) * 0x7fff
  }

  return pcmToWavDataUri(samples, SAMPLE_RATE)
}

function pcmToWavDataUri(samples: Int16Array, sampleRate: number): string {
  const blockAlign = 2 // mono, 16-bit
  const byteRate = sampleRate * blockAlign
  const dataSize = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true)
  }

  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000 // avoid blowing the call-stack limit of String.fromCharCode(...spread)
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }

  return `data:audio/wav;base64,${btoa(binary)}`
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}
