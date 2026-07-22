// Hit-object stacking: when circles/slider-heads land close together in time and
// position, nudge them along the (1,1) diagonal so overlapping objects stay readable
// (the little "staircase" of circles you see in dense osu! patterns).
// Algorithm and constants verified against docs/ALGORITHMS.md / docs/FORMATS.md §1.5
// (osu.Game.Rulesets.Osu.Beatmaps.OsuBeatmapProcessor.applyStacking, format version >= 6).
//
// Simplification: the reference implementation splits huge beatmaps into chunks and runs a
// "pass 1" that only widens the chunk's working window before the real reverse pass (pass 2)
// assigns heights — that chunking is an implementation detail for processing very large maps
// incrementally. We always process the whole beatmap in one range, which makes pass 1 a no-op,
// so only pass 2 (the actual height-assignment algorithm) is implemented here.

import type { Beatmap, HitObject, Slider } from './types'
import { arToPreemptMs, csToRadius, csToScale } from './difficultyRanges'
import { buildSliderPath, positionAtSlide, type Vec2 } from './sliderPath'

const STACK_DISTANCE = 3 // osu!pixels

export interface StackedObject {
  object: HitObject
  stackHeight: number
}

function governingTiming(beatmap: Beatmap, time: number): { beatLength: number; sliderVelocityMultiplier: number } {
  let beatLength = beatmap.timingPoints.find((tp) => tp.uninherited)?.beatLength ?? 1000
  let sliderVelocityMultiplier = 1
  for (const tp of beatmap.timingPoints) {
    if (tp.time > time) break
    if (tp.uninherited) {
      beatLength = tp.beatLength
      sliderVelocityMultiplier = 1
    } else {
      sliderVelocityMultiplier = Math.min(10, Math.max(0.1, tp.sliderVelocityMultiplier))
    }
  }
  return { beatLength, sliderVelocityMultiplier }
}

function sliderDurationMs(beatmap: Beatmap, slider: Slider): number {
  const { beatLength, sliderVelocityMultiplier } = governingTiming(beatmap, slider.time)
  const pixelsPerBeat = beatmap.difficulty.sliderMultiplier * 100 * sliderVelocityMultiplier
  if (pixelsPerBeat <= 0 || !Number.isFinite(beatLength) || beatLength <= 0) return 0
  return (slider.length * beatLength / pixelsPerBeat) * slider.slides
}

interface Resolved {
  object: HitObject
  startTime: number
  endTime: number
  pos: Vec2
  endPos: Vec2
  stackHeight: number
}

function resolve(beatmap: Beatmap): Resolved[] {
  return beatmap.hitObjects.map((object) => {
    const pos = { x: object.x, y: object.y }
    if (object.kind === 'slider') {
      const path = buildSliderPath(object.curveType, object.controlPoints, object.length)
      const endPos = positionAtSlide(path, object.slides, 1)
      return { object, startTime: object.time, endTime: object.time + sliderDurationMs(beatmap, object), pos, endPos, stackHeight: 0 }
    }
    const endTime = object.kind === 'spinner' || object.kind === 'maniaHold' ? object.endTime : object.time
    return { object, startTime: object.time, endTime, pos, endPos: pos, stackHeight: 0 }
  })
}

function dist(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y) }

/**
 * Computes stack heights for standard-mode hit objects, following the reverse-pass
 * algorithm used by osu!(stable/lazer) for format version >= 6 beatmaps.
 */
export function computeStacking(beatmap: Beatmap): StackedObject[] {
  const objs = resolve(beatmap)
  const preempt = arToPreemptMs(beatmap.difficulty.approachRate)
  const threshold = Math.floor(preempt) * beatmap.general.stackLeniency

  for (let i = objs.length - 1; i > 0; i--) {
    let objectI = objs[i]
    if (objectI.stackHeight !== 0 || objectI.object.kind === 'spinner') continue

    if (objectI.object.kind === 'circle') {
      let n = i
      while (--n >= 0) {
        const objectN = objs[n]
        if (objectN.object.kind === 'spinner') continue
        if (Math.trunc(objectI.startTime) - Math.trunc(objectN.endTime) > threshold) break

        if (objectN.object.kind === 'slider' && dist(objectN.endPos, objectI.pos) < STACK_DISTANCE) {
          const offset = objectI.stackHeight - objectN.stackHeight + 1
          for (let j = n + 1; j <= i; j++) {
            if (dist(objectN.endPos, objs[j].pos) < STACK_DISTANCE) objs[j].stackHeight -= offset
          }
          break
        }
        if (dist(objectN.pos, objectI.pos) < STACK_DISTANCE) {
          objectN.stackHeight = objectI.stackHeight + 1
          objectI = objectN
        }
      }
    } else if (objectI.object.kind === 'slider') {
      let n = i
      while (--n >= 0) {
        const objectN = objs[n]
        if (objectN.object.kind === 'spinner') continue
        if (objectI.startTime - objectN.startTime > threshold) break
        if (dist(objectN.endPos, objectI.pos) < STACK_DISTANCE) {
          objectN.stackHeight = objectI.stackHeight + 1
          objectI = objectN
        }
      }
    }
  }

  return objs.map(({ object, stackHeight }) => ({ object, stackHeight }))
}

export function stackOffsetFor(stackHeight: number, circleSize: number): Vec2 {
  const scale = csToScale(circleSize)
  return { x: stackHeight * scale * -6.4, y: stackHeight * scale * -6.4 }
}

export { csToRadius }
