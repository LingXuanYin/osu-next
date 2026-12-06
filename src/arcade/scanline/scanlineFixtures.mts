// #160 Scanline unit-test fixtures (not product code): the four shared source fixtures, a synthetic beatmap builder and
// a long pseudo-random map for invariants.

import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'

export const SOURCE_MODES = ['osu', 'taiko', 'catch', 'mania'] as const

export function sourceFixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`../core/fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

/** A synthetic beatmap: `objects` are raw `[HitObjects]` lines; 120 BPM unless `timing` is given; SV 1.4 (140 px = 500 ms). */
export function beatmapOf(objects: readonly string[], options: { mode?: 0 | 1 | 2 | 3; timing?: readonly string[]; od?: number; cs?: number } = {}): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    `Mode: ${options.mode ?? 0}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    `CircleSize:${options.cs ?? 4}`,
    `OverallDifficulty:${options.od ?? 5}`,
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    ...(options.timing ?? ['0,500,4,1,0,100,1,0']),
    '',
    '[HitObjects]',
    ...objects,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

/**
 * The Scanline shapes in one osu! map (120 BPM, sweeps of 4 beats = 2000 ms from 0):
 *   1000 circle                                     -> click at the middle of the first sweep
 *   1040 circle (40 ms later)                       -> dropped (closer than the minimum gap)
 *   1500 two circles at once                        -> one strong click
 *   2500 vertical slider of 1000 ms (y 80 -> 300)   -> drag, nodes every 250 ms
 *   4000 horizontal slider of 1000 ms               -> hold (starts on the turn at 4000, runs to 5000)
 *   5500 spinner to 7000                            -> hold cut at the next turn (6000)
 *   6500 circle                                     -> click
 *   7000 slider with one repeat (1000 ms), next 7900 -> drag, cut to 7810 (90 ms before the next object)
 *   7900 circle with a finish                       -> strong click
 */
export function scanlineShapesBeatmap(): Beatmap {
  return beatmapOf([
    '100,192,1000,5,0',
    '110,192,1040,1,0',
    '200,100,1500,1,0',
    '300,300,1500,1,0',
    '256,80,2500,2,0,L|256:290,1,280',
    '100,200,4000,2,0,L|380:200,1,280',
    '256,192,5500,12,0,7000',
    '256,300,6500,1,0',
    '100,100,7000,2,0,L|170:240,2,140',
    '256,192,7900,1,4',
  ])
}

/** A long pseudo-random osu! map (deterministic) mixing circles, sliders, spinners, dense runs and a BPM change. */
export function randomBeatmap(seed: number, count = 400, mode: 0 | 1 | 2 | 3 = 0): Beatmap {
  let state = seed >>> 0
  const rand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const lines: string[] = []
  let t = 500
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * 512)
    const y = Math.floor(rand() * 384)
    const roll = rand()
    const nc = rand() < 0.15 ? 4 : 0
    const hitsound = [0, 2, 4, 8][Math.floor(rand() * 4)]!
    if (roll < 0.55) {
      lines.push(`${x},${y},${t},${1 | nc},${hitsound}`)
      t += [0, 62, 125, 125, 250, 500][Math.floor(rand() * 6)]!
    } else if (roll < 0.9) {
      const len = 35 + Math.floor(rand() * 280)
      const slides = 1 + Math.floor(rand() * 3)
      lines.push(`${x},${y},${t},${2 | nc},0,B|${(x + 60) % 512}:${(y + 80) % 384}|${(x + 120) % 512}:${y},${slides},${len}`)
      t += Math.round(((len * slides) / 140) * 500) - [0, 125, 250][Math.floor(rand() * 3)]!
    } else {
      const d = 300 + Math.floor(rand() * 1500)
      lines.push(`256,192,${t},${8 | nc},0,${t + d}`)
      t += d - [0, 60, 300][Math.floor(rand() * 3)]!
    }
    t = Math.max(t, 501 + i)
  }
  const middle = Math.floor(t / 2)
  return beatmapOf(lines, { mode, timing: ['0,500,4,1,0,100,1,0', `${middle},333.333,3,1,0,100,1,0`, `${middle + 7777},410,4,1,0,100,1,0`] })
}
