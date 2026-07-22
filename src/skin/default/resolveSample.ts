// Maps a logical hitsound name (docs/FORMATS.md §3.7's 12-file sample-set × hit-type matrix, plus
// the taiko-prefixed mirror, slider loop/tick sounds, and spinner sounds) to a synthesized WAV
// data URi. Anything outside that documented matrix (menu clicks, combo-break, applause, etc.)
// returns null — this skin only covers gameplay judgement audio.

import { synthToneDataUri, type ToneSpec } from './wavSynth'

interface SampleSetTuning {
  pitch: number
  volume: number
}

const SAMPLESET_TUNING: Record<string, SampleSetTuning> = {
  normal: { pitch: 1, volume: 0.9 },
  soft: { pitch: 0.82, volume: 0.65 },
  drum: { pitch: 0.62, volume: 0.85 },
}

export function resolveSample(rawName: string): string | null {
  const lower = rawName.trim().toLowerCase()

  const hit = lower.match(/^(?:taiko-)?(normal|soft|drum)-hit(normal|whistle|finish|clap)$/)
  if (hit) {
    const tuning = SAMPLESET_TUNING[hit[1]]
    return synthToneDataUri(hitTypeSpec(hit[2], tuning))
  }

  const slider = lower.match(/^(normal|soft|drum)-(slidertick|sliderslide|sliderwhistle)$/)
  if (slider) {
    const tuning = SAMPLESET_TUNING[slider[1]]
    return synthToneDataUri(sliderSpec(slider[2], tuning))
  }

  if (/^spinnerspin$/.test(lower)) {
    return synthToneDataUri({ freqHz: 500, sweepToHz: 700, durationMs: 300, waveform: 'sine', volume: 0.3 })
  }
  if (/^spinnerbonus-max$/.test(lower)) {
    return synthToneDataUri({ freqHz: 1200, durationMs: 180, waveform: 'triangle', volume: 0.7 })
  }
  if (/^spinnerbonus$/.test(lower)) {
    return synthToneDataUri({ freqHz: 900, durationMs: 150, waveform: 'triangle', volume: 0.6 })
  }

  return null
}

function hitTypeSpec(type: string, tuning: SampleSetTuning): ToneSpec {
  switch (type) {
    case 'normal':
      return { freqHz: 1000 * tuning.pitch, durationMs: 70, waveform: 'sine', volume: tuning.volume }
    case 'whistle':
      return {
        freqHz: 1200 * tuning.pitch,
        sweepToHz: 1700 * tuning.pitch,
        durationMs: 130,
        waveform: 'triangle',
        volume: tuning.volume * 0.6,
      }
    case 'finish':
      return { freqHz: 150 * tuning.pitch, durationMs: 160, waveform: 'sine', volume: tuning.volume * 0.9 }
    case 'clap':
      return { freqHz: 0, durationMs: 70, waveform: 'noise', volume: tuning.volume * 0.55 }
    default:
      return { freqHz: 800, durationMs: 60, waveform: 'sine', volume: 0.5 }
  }
}

function sliderSpec(kind: string, tuning: SampleSetTuning): ToneSpec {
  switch (kind) {
    case 'slidertick':
      return { freqHz: 1800 * tuning.pitch, durationMs: 30, waveform: 'sine', volume: tuning.volume * 0.5 }
    case 'sliderslide':
      return { freqHz: 300 * tuning.pitch, durationMs: 300, waveform: 'sine', volume: tuning.volume * 0.25 }
    case 'sliderwhistle':
      return {
        freqHz: 1200 * tuning.pitch,
        sweepToHz: 1600 * tuning.pitch,
        durationMs: 300,
        waveform: 'triangle',
        volume: tuning.volume * 0.3,
      }
    default:
      return { freqHz: 800, durationMs: 50, waveform: 'sine', volume: 0.3 }
  }
}
