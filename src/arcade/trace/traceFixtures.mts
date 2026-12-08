// #160 Trace unit-test fixtures (not product code): the four shared source fixtures and a synthetic osu! beatmap builder.

import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'

export const SOURCE_MODES = ['osu', 'taiko', 'catch', 'mania'] as const

export function sourceFixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`../core/fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

/** A synthetic beatmap: `objects` are raw `[HitObjects]` lines; 120 BPM unless `timing` is given; SV 1.4 (a 140 px slider lasts 500 ms). */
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
 * The Trace-specific shapes in one osu! map (120 BPM):
 *   1000 circle (new combo)                          -> tap
 *   1050 circle (50 ms later)                        -> dropped (closer than the minimum gap)
 *   1250 two circles at once                         -> one strong tap (chord)
 *   1500 curved slider of 1000 ms, next node at 2000 -> hold cut to 1890 (110 ms before the next node), with a curve
 *   2000 circle                                      -> tap
 *   2250 slider of 250 ms                            -> hold of exactly the minimum length
 *   2750 circle (new combo)                          -> tap, palette slot 1
 *   3000 slider of 125 ms                            -> tap (shorter than a hold)
 *   3500 spinner to 4500 (new combo)                 -> spin hold, palette slot 2
 *   4700 slider with one repeat (1000 ms)            -> hold whose curve goes out and back
 *   5900 circle with a finish                        -> strong tap
 */
export function traceShapesBeatmap(): Beatmap {
  return beatmapOf([
    '100,192,1000,5,0',
    '110,192,1050,1,0',
    '200,192,1250,1,0',
    '300,192,1250,1,0',
    '256,100,1500,2,0,P|356:200|256:300,1,280',
    '400,192,2000,1,0',
    '400,192,2250,2,0,L|470:192,1,70',
    '256,192,2750,5,0',
    '300,192,3000,2,0,L|335:192,1,35',
    '256,192,3500,12,0,4500',
    '100,300,4700,2,0,L|240:300,2,140',
    '256,192,5900,1,4',
  ])
}

/** A long pseudo-random osu! map (deterministic) mixing circles, sliders, spinners and dense runs, for invariants. */
export function randomBeatmap(seed: number, count = 400): Beatmap {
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
    if (roll < 0.55) {
      lines.push(`${x},${y},${t},${1 | nc},${rand() < 0.1 ? 4 : 0}`)
      t += [0, 62, 125, 250, 500][Math.floor(rand() * 5)]!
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
  return beatmapOf(lines, { timing: ['0,500,4,1,0,100,1,0', `${Math.floor(t / 2)},333.333,3,1,0,100,1,0`] })
}
