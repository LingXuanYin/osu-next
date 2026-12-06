// #160: deterministic randomness for arcade converters. Converters never use `Math.random`; whatever needs a random choice
// draws from `mulberry32(arcadeSeedOf(beatmap))`.
//
// The seed is a 32-bit FNV-1a hash of the beatmap content: every object's `time|x|y|kind|endTime` and the four difficulty
// values. The same content gives the same seed on every machine and every import, and it does not need the beatmap md5
// (a ruleset never sees it). The official `LegacyRandom` / `StatelessRng` are deliberately not reused: their semantics are
// part of the official port and borrowing them would couple arcade conversion to it.

import type { Beatmap, DifficultySection } from '../../beatmap/types.ts'
import { objectEndTime } from './rhythm.ts'

const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193

/** FNV-1a, 32 bits, over the UTF-16 code units of `text` (the arcade seed only hashes ASCII, so it equals the byte form). */
export function fnv1a32(text: string, basis: number = FNV_OFFSET_BASIS): number {
  let hash = basis >>> 0
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return hash >>> 0
}

/** Seed of a beatmap. `difficulty` defaults to the beatmap's own; arcade rulesets pass the raw (not mod-baked) one. */
export function arcadeSeedOf(beatmap: Beatmap, difficulty: DifficultySection = beatmap.difficulty): number {
  let hash = FNV_OFFSET_BASIS
  for (const o of beatmap.hitObjects) {
    hash = fnv1a32(`${o.time}|${o.x}|${o.y}|${o.kind}|${objectEndTime(beatmap, o)};`, hash)
  }
  hash = fnv1a32(`${difficulty.hpDrainRate}|${difficulty.circleSize}|${difficulty.overallDifficulty}|${difficulty.approachRate}`, hash)
  return hash
}

/** mulberry32: a 32-bit state PRNG. Returns a generator of floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed | 0
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
