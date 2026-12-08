// #160 Dash e2e: the synthetic fixture (an osu! beatmap with circles on both sides, a stream, a finish circle, sliders and a
// spinner, so the Dash converter produces taps, holds, chords and obstacles) packed with a synthesised WAV. No community
// beatmaps. Also the `__owDashTrack` reading type shared by the spec.

import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export const DASH_TITLE = '160c arcade dash'
const BEAT = 500
/** First object time (ms) of the default fixture. */
const START = 1500

/** One source object: `kind` c = circle, f = circle with finish, s = slider of `beats`, p = spinner of `beats`. */
type Piece = { at: number; side: 'l' | 'r' | 'c'; kind: 'c' | 'f' | 's' | 'p'; beats?: number }

function pattern(): Piece[] {
  const out: Piece[] = []
  let b = 0
  const put = (side: Piece['side'], kind: Piece['kind'] = 'c', beats = 0, step = 1): void => {
    out.push({ at: b, side, kind, beats })
    b += kind === 's' || kind === 'p' ? beats + 1 : step
  }
  for (let i = 0; i < 6; i++) put(i % 2 === 0 ? 'l' : 'r')
  for (const side of ['l', 'l', 'r', 'r', 'l', 'l', 'l', 'r', 'r', 'r'] as const) put(side)
  put('c', 'f')
  put('l', 's', 2)
  put('r')
  put('r')
  for (let i = 0; i < 4; i++) put(i % 2 === 0 ? 'l' : 'r', 'c', 0, 0.25)
  b += 0.75
  put('r', 's', 2)
  put('l')
  put('l')
  put('c', 'f')
  put('c', 'p', 2)
  for (const side of ['r', 'r', 'l', 'l', 'r', 'l'] as const) put(side)
  put('c', 'f')
  return out
}

/** `startMs`: time of the first object; the pattern and the timing point shift with it. */
export function dashOsuText(startMs = START): string {
  const objects = pattern().map((p, i) => {
    const t = Math.round(startMs + p.at * BEAT)
    const x = p.side === 'l' ? 96 : p.side === 'r' ? 416 : 256
    const nc = i === 0 ? 5 : 1
    if (p.kind === 'p') return `256,192,${t},12,0,${t + (p.beats ?? 2) * BEAT}`
    if (p.kind === 's') {
      // 1.4 x 100 px per beat: `beats` beats of travel.
      const length = 140 * (p.beats ?? 2)
      const dir = p.side === 'l' ? 1 : -1
      return `${x},192,${t},${2 | (nc & 4)},0,L|${x + dir * Math.min(length, 300)}:192,1,${length}`
    }
    return `${x},192,${t},${nc},${p.kind === 'f' ? 4 : 0},0:0:0:0:`
  })
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${DASH_TITLE}
TitleUnicode:${DASH_TITLE}
Artist:160c
ArtistUnicode:160c
Creator:160c
Version:Dash
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${startMs},${BEAT},4,2,0,60,1,0

[HitObjects]
${objects.join('\n')}
`
}

export function dashLastObjectMs(startMs = START): number {
  const pieces = pattern()
  const last = pieces[pieces.length - 1]!
  return startMs + (last.at + (last.beats ?? 0)) * BEAT
}

export function buildDashOsz(startMs = START): Buffer {
  const wav = synthSoundDataUri({ durationMs: dashLastObjectMs(startMs) + 2500, layers: [{ waveform: 'sine', freqHz: 330, weight: 1 }], volume: 0.04 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '160c.osu': new TextEncoder().encode(dashOsuText(startMs)), 'audio.wav': wavBytes }))
}

/** Shape of `window.__owDashTrack()` (`src/arcade/dash/trackHook.ts`). */
export interface DashTrack {
  presentation: 'depth' | 'side'
  canvas: { width: number; height: number }
  runner: { lane: 0 | 1; x: number; y: number }
  judge: [{ x: number; y: number }, { x: number; y: number }]
  objects: { kind: 'tap' | 'hold' | 'obstacle'; lane: 0 | 1; time: number; x: number; y: number; scale: number }[]
  trackTimeMs: number
}
