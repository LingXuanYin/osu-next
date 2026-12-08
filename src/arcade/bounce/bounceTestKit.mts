// #160 Bounce: shared pieces of the Bounce unit tests (not product code). The four hand-written source fixtures of the
// arcade core (read only); synthetic beatmaps of every source mode from a test-only LCG (streams, jumps, chords, long
// notes, repeating sliders, spinners, two timing points, a break), so the converter invariants run on more than the
// handful of objects of the fixtures; and a helper that plays frames into a ruleset like the replay player does.

import { readFileSync } from 'node:fs'
import { ControlPointInfo, type ControlPoint } from '../../beatmap/controlPoints.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import type { ReplayFrame } from '../../replay/types.ts'

export const SOURCE_MODES = ['osu', 'taiko', 'catch', 'mania'] as const

export function fixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`../core/fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

const MODE_NUMBER: Record<RulesetId, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

/** Test-only linear congruential generator (deliberately not the product's PRNG). */
function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** A synthetic `.osu` text of `mode` with about `count` objects: 180 BPM, then 150 BPM, a 4 s break in between. */
export function syntheticOsu(mode: RulesetId, seed: number, count = 160, difficulty: { cs?: number; ar?: number } = {}): string {
  const rnd = lcg(seed)
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)]!
  const beat1 = 1000 / 3
  const beat2 = 400
  const change = 1000 + beat1 * 4 * 20
  const breakStart = change + beat2 * 4 * 4
  const breakEnd = breakStart + 4000
  const keys = 7
  const lines: string[] = []
  let t = 1000
  for (let n = 0; n < count; n++) {
    const beat = t < change ? beat1 : beat2
    if (t >= breakStart && t < breakEnd) t = breakEnd + beat
    const hs = pick([0, 0, 0, 2, 4, 8])
    const x = Math.floor(rnd() * 512)
    const y = Math.floor(rnd() * 384)
    const roll = rnd()
    if (mode === 'mania') {
      const chord = roll < 0.2 ? 2 : 1
      const cols = new Set<number>()
      while (cols.size < chord) cols.add(Math.floor(rnd() * keys))
      for (const c of cols) {
        const cx = Math.floor(((c + 0.5) * 512) / keys)
        if (rnd() < 0.2) lines.push(`${cx},192,${Math.round(t)},128,${hs},${Math.round(t + beat * pick([0.25, 1, 2]))}:0:0:0:0:`)
        else lines.push(`${cx},192,${Math.round(t)},1,${hs}`)
      }
    } else if (roll < 0.12) {
      const length = pick([70, 140, 280])
      const slides = pick([1, 2, 3])
      lines.push(`${x},${y},${Math.round(t)},2,${hs},L|${Math.min(512, x + length)}:${y},${slides},${length}`)
      t += (length / 140) * beat * slides
    } else if (roll < 0.14) {
      lines.push(`256,192,${Math.round(t)},12,${hs},${Math.round(t + beat * 4)}`)
      t += beat * 4
    }
    if (mode !== 'mania' && roll >= 0.14) lines.push(`${x},${y},${Math.round(t)},${n === 0 ? 5 : 1},${hs}`)
    t += beat * pick([0.25, 0.5, 0.5, 1, 1, 2])
  }
  return [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    `Mode: ${MODE_NUMBER[mode]}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    `CircleSize:${mode === 'mania' ? keys : (difficulty.cs ?? 4)}`,
    'OverallDifficulty:7',
    `ApproachRate:${difficulty.ar ?? 8}`,
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[Events]',
    `2,${breakStart},${breakEnd}`,
    '',
    '[TimingPoints]',
    `0,${beat1},4,1,0,100,1,0`,
    `${change},${beat2},4,1,0,100,1,0`,
    '',
    '[HitObjects]',
    ...lines,
    '',
  ].join('\n')
}

export function synthetic(mode: RulesetId, seed: number, count?: number, difficulty?: { cs?: number; ar?: number }): Beatmap {
  return parseBeatmap(syntheticOsu(mode, seed, count, difficulty), { onWarning: () => {} })
}

/** A JSON round trip of a parsed beatmap (`ControlPointInfo` is a class: rebuilt from a JSON copy of its points). */
export function jsonRoundTrip(beatmap: Beatmap): Beatmap {
  const copy = JSON.parse(JSON.stringify(beatmap)) as Beatmap
  const info = new ControlPointInfo()
  for (const point of JSON.parse(JSON.stringify(beatmap.controlPoints.allControlPoints)) as ControlPoint[]) info.add(point.time, point)
  return { ...copy, controlPoints: info }
}

/**
 * Plays `frames` into `ruleset` up to `endMs` the way the play screen does: the replay player driven by a 60 Hz loop
 * (every frame applied before advancing past its time). Drain steps follow the loop's grid (the official no-drain check
 * looks at each step's end), so a replay compared with a live run must use the same grid.
 */
export function play(ruleset: ModeRuleset, frames: readonly ReplayFrame[], endMs: number): void {
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  const step = 1000 / 60
  for (let k = 0; k * step < endMs; k++) player.advanceTo(ruleset, k * step)
  player.advanceTo(ruleset, endMs)
  patch.restore()
}
