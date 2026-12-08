// #160 Dash: shared pieces of the Dash unit tests (not product code). The four hand-written source fixtures of the arcade
// core (read only), and synthetic beatmaps of every source mode generated from a test-only LCG (dense streams, chords,
// long notes, sliders, spinners, two timing points and a break), so the converter's invariants are exercised on more than
// the handful of objects of the fixtures.

import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import type { ReplayFrame } from '../../replay/types.ts'

export const SOURCE_MODES = ['osu', 'taiko', 'catch', 'mania'] as const

export function fixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`../core/fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

const MODE_NUMBER: Record<RulesetId, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

/** Test-only linear congruential generator (not the product's PRNG on purpose). */
function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** A synthetic `.osu` text of `mode` with about `count` objects. */
export function syntheticOsu(mode: RulesetId, seed: number, count = 160): string {
  const rnd = lcg(seed)
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)]!
  const beat1 = 1000 / 3 // 180 BPM
  const beat2 = 400 // 150 BPM from the second timing point on
  const change = 1000 + beat1 * 4 * 24
  const breakStart = change + beat2 * 4 * 6
  const breakEnd = breakStart + 4000
  const lines: string[] = []
  const keys = 7
  let t = 1000
  for (let n = 0; n < count; n++) {
    const beat = t < change ? beat1 : beat2
    if (t >= breakStart && t < breakEnd) t = breakEnd + beat
    const hs = pick([0, 0, 0, 2, 4, 8, 10])
    const x = Math.floor(rnd() * 512)
    const y = Math.floor(rnd() * 384)
    const roll = rnd()
    if (mode === 'mania') {
      const chord = roll < 0.25 ? 2 : roll < 0.3 ? 3 : 1
      const cols = new Set<number>()
      while (cols.size < chord) cols.add(Math.floor(rnd() * keys))
      for (const c of cols) {
        const cx = Math.floor(((c + 0.5) * 512) / keys)
        if (rnd() < 0.2) lines.push(`${cx},192,${Math.round(t)},128,${hs},${Math.round(t + beat * pick([0.5, 1, 2]))}:0:0:0:0:`)
        else lines.push(`${cx},192,${Math.round(t)},1,${hs}`)
      }
    } else if (roll < 0.12) {
      const length = pick([70, 140, 280])
      lines.push(`${x},${y},${Math.round(t)},2,${hs},L|${Math.min(512, x + length)}:${y},${pick([1, 2])},${length}`)
      t += (length / 140) * beat * 1 // travel of one span at 1.4 x 100 px per beat
    } else if (roll < 0.14) {
      lines.push(`256,192,${Math.round(t)},12,${hs},${Math.round(t + beat * 2)}`)
      t += beat * 2
    } else {
      lines.push(`${x},${y},${Math.round(t)},${rnd() < 0.1 ? 5 : 1},${hs}`)
    }
    t += beat * pick([0.25, 0.25, 0.5, 0.5, 1, 1, 2])
  }
  return [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'AudioLeadIn: 0',
    'PreviewTime: -1',
    'Countdown: 0',
    'SampleSet: Normal',
    'StackLeniency: 0.7',
    `Mode: ${MODE_NUMBER[mode]}`,
    '',
    '[Metadata]',
    `Title:Dash synthetic ${mode} ${seed}`,
    'Artist:synthetic',
    'Creator:synthetic',
    `Version:${mode}`,
    'BeatmapID:0',
    'BeatmapSetID:-1',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    `CircleSize:${mode === 'mania' ? keys : 4}`,
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[Events]',
    `2,${Math.round(breakStart)},${Math.round(breakEnd)}`,
    '',
    '[TimingPoints]',
    `0,${beat1},4,1,0,100,1,0`,
    `${Math.round(change)},${beat2},4,1,0,100,1,0`,
    '',
    '[HitObjects]',
    ...lines,
    '',
  ].join('\n')
}

export function synthetic(mode: RulesetId, seed: number, count?: number): Beatmap {
  return parseBeatmap(syntheticOsu(mode, seed, count), { onWarning: () => {} })
}

/** Feeds frames the way the play screen does (advance to the frame time, then the input), then runs to `endMs`. */
export function play(ruleset: ModeRuleset, frames: readonly ReplayFrame[], endMs: number): void {
  for (const f of frames) {
    ruleset.advance(f.timeMs)
    ruleset.applyInput(f.action)
  }
  ruleset.advance(endMs)
}
