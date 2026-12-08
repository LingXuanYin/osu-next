// #160 Dash: the converter. Structure snapshots of the four source fixtures (time, kind, lane, chord), determinism, and
// the chart invariants on the fixtures and on synthetic beatmaps of every source mode. The obstacle rule is checked by an
// independent simulation of the runner (the latest press decides its lane): on the perfect path, and with any single
// press mistimed by the widest windows, the runner is never in an obstacle's lane when it passes.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo, type ControlPoint } from '../../beatmap/controlPoints.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import {
  convertDash,
  DASH_CONVERTER_VERSION,
  HOLD_MIN_MS,
  MIN_CROSS_LANE_GAP_MS,
  MIN_SAME_LANE_GAP_MS,
  type DashLane,
  type DashObject,
} from './convert.ts'
import { fixture, SOURCE_MODES, synthetic } from './dashTestKit.mts'

function convert(beatmap: Beatmap) {
  return convertDash({ beatmap, difficulty: beatmap.difficulty })
}

function shape(objects: readonly DashObject[]): Array<[number, number, string, number, string]> {
  return objects.map((o) => [o.time, o.endTime, o.kind, o.lane, o.dual ? 'chord' : ''])
}

test('osu! source: sides pick the lane, the slider is a hold, the spinner and the finish circle are chords', () => {
  const chart = convert(fixture('osu'))
  assert.equal(chart.mode, 'dash')
  assert.equal(chart.converterVersion, DASH_CONVERTER_VERSION)
  assert.deepEqual(shape(chart.objects), [
    [1000, 1000, 'tap', 1, ''], // x 256: centre band, seeded coin
    [1500, 1500, 'tap', 1, ''], // x 300: right
    [1500, 1500, 'obstacle', 0, ''],
    [2000, 2500, 'hold', 0, ''], // x 100: left, 500 ms slider
    [2750, 2750, 'obstacle', 1, ''],
    [3000, 3800, 'hold', 0, 'chord'], // spinner
    [3000, 3800, 'hold', 1, 'chord'],
    [4500, 4500, 'tap', 0, 'chord'], // finish
    [4500, 4500, 'tap', 1, 'chord'],
  ])
})

test('taiko source: don lane 0, kat lane 1, strong notes are chords, drum roll a lane 0 hold, swell a held chord', () => {
  assert.deepEqual(shape(convert(fixture('taiko')).objects), [
    [1000, 1000, 'tap', 0, ''],
    [1250, 1250, 'tap', 1, ''], // whistle
    [1500, 1500, 'tap', 1, ''], // clap
    [1500, 1500, 'obstacle', 0, ''],
    [1750, 1750, 'tap', 0, 'chord'], // finish
    [1750, 1750, 'tap', 1, 'chord'],
    [2000, 2500, 'hold', 0, ''],
    [2500, 2500, 'obstacle', 1, ''],
    [3000, 3500, 'hold', 0, 'chord'],
    [3000, 3500, 'hold', 1, 'chord'],
  ])
})

test('catch source: same side rule as osu!, the juice stream is a hold, the banana shower a held chord', () => {
  assert.deepEqual(shape(convert(fixture('catch')).objects), [
    [1000, 1000, 'tap', 0, ''],
    [1500, 1500, 'tap', 1, ''],
    [1750, 1750, 'obstacle', 0, ''],
    [2000, 2500, 'hold', 1, ''], // x 256 centre band, seeded coin
    [2500, 2500, 'obstacle', 0, ''],
    [3000, 3600, 'hold', 0, 'chord'],
    [3000, 3600, 'hold', 1, 'chord'],
    [4000, 4000, 'tap', 0, 'chord'], // finish
    [4000, 4000, 'tap', 1, 'chord'],
  ])
})

test('mania source: left half lane 0, right half lane 1; two notes in one half merge; the long note is a hold', () => {
  assert.deepEqual(shape(convert(fixture('mania')).objects), [
    [1000, 1000, 'tap', 0, ''], // columns 0 and 1 at once
    [1250, 1250, 'tap', 1, ''],
    [1500, 1500, 'tap', 1, ''],
    [1500, 1500, 'obstacle', 0, ''],
    [2000, 2500, 'hold', 1, ''],
    [2250, 2250, 'tap', 0, ''],
  ])
})

test('determinism: converting twice is deep-equal; a JSON round trip of the beatmap converts to the same chart', () => {
  for (const mode of SOURCE_MODES) {
    for (const beatmap of [fixture(mode), synthetic(mode, 7)]) {
      const first = convert(beatmap)
      assert.deepEqual(convert(beatmap), first, mode)
      const copy = JSON.parse(JSON.stringify(beatmap)) as Beatmap
      // `ControlPointInfo` is a class: rebuild it from a JSON copy of its points.
      const info = new ControlPointInfo()
      for (const point of JSON.parse(JSON.stringify(beatmap.controlPoints.allControlPoints)) as ControlPoint[]) info.add(point.time, point)
      copy.controlPoints = info
      assert.deepEqual(convert(copy), first, `${mode} JSON round trip`)
    }
  }
})

test('determinism: conversion never calls Math.random', (t) => {
  t.mock.method(Math, 'random', () => {
    throw new Error('Math.random called')
  })
  for (const mode of SOURCE_MODES) {
    assert.ok(convert(fixture(mode)).objects.length > 0, mode)
    assert.ok(convert(synthetic(mode, 3)).objects.length > 0, mode)
  }
})

/** osu! circles all in the centre band, one beat apart: every lane is a seeded coin. */
function centreBand(offsetMs: number): Beatmap {
  const objects = Array.from({ length: 32 }, (_, i) => `256,192,${1000 + offsetMs + i * 500},1,0`)
  const text = ['osu file format v14', '[General]', 'Mode: 0', '[Difficulty]', 'OverallDifficulty:5', 'SliderMultiplier:1.4', '[TimingPoints]', '0,500,4,1,0,100,1,0', '[HitObjects]', ...objects, ''].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('the seed matters: the same content gives the same lanes, moving every object by 1 ms reseeds them', () => {
  const lanes = (b: Beatmap) => convert(b).objects.filter((o) => o.kind === 'tap').map((o) => o.lane)
  assert.deepEqual(lanes(centreBand(0)), lanes(centreBand(0)))
  assert.notDeepEqual(lanes(centreBand(0)), lanes(centreBand(1)))
  assert.ok(new Set(lanes(centreBand(0))).size === 2, 'the coin lands on both lanes')
})

// ---- invariants ----------------------------------------------------------------------------------------------------

/** Widest windows at OD 0 (EZ cannot widen them further: OD is clamped at 0). */
const LATE_MS = 120
const EARLY_CONSUME_MS = 165

interface Press {
  readonly time: number
  /** `null`: a chord, whose two presses can land in either order. */
  readonly lane: DashLane | null
}

/** Lane of the runner at `t`, or `null` when it is undecidable (chord or simultaneous presses of both lanes last). */
function runnerAt(presses: readonly Press[], t: number): DashLane | null | 'start' {
  let latest = Number.NEGATIVE_INFINITY
  for (const p of presses) if (p.time <= t) latest = Math.max(latest, p.time)
  if (latest === Number.NEGATIVE_INFINITY) return 'start'
  const lanes = new Set(presses.filter((p) => p.time === latest).map((p) => p.lane))
  if (lanes.size !== 1 || lanes.has(null)) return null
  return [...lanes][0]!
}

function checkInvariants(objects: readonly DashObject[], where: string): { notes: number; obstacles: number } {
  for (let i = 1; i < objects.length; i++) assert.ok(objects[i]!.time >= objects[i - 1]!.time, `${where}: ascending at ${i}`)
  const notes = objects.filter((o) => o.kind !== 'obstacle')
  const obstacles = objects.filter((o) => o.kind === 'obstacle')
  for (const o of objects) {
    if (o.kind === 'hold') {
      assert.ok(o.endTime > o.time, `${where}: hold end after start at ${o.time}`)
      assert.ok(o.endTime - o.time >= HOLD_MIN_MS, `${where}: hold at least ${HOLD_MIN_MS} ms at ${o.time}`)
    } else {
      assert.equal(o.endTime, o.time, `${where}: ${o.kind} has no duration at ${o.time}`)
    }
  }
  for (const lane of [0, 1] as const) {
    const inLane = notes.filter((o) => o.lane === lane)
    for (let i = 1; i < inLane.length; i++) {
      assert.ok(inLane[i]!.time >= inLane[i - 1]!.endTime + MIN_SAME_LANE_GAP_MS, `${where}: lane ${lane} spacing at ${inLane[i]!.time}`)
    }
  }
  for (let i = 1; i < notes.length; i++) {
    const gap = notes[i]!.time - notes[i - 1]!.time
    assert.ok(gap === 0 || gap >= MIN_CROSS_LANE_GAP_MS, `${where}: cross-lane spacing at ${notes[i]!.time}`)
  }
  const byTime = new Map<number, DashObject[]>()
  for (const o of notes) byTime.set(o.time, [...(byTime.get(o.time) ?? []), o])
  for (const [time, group] of byTime) {
    assert.ok(group.length <= 2, `${where}: at most one object per lane at ${time}`)
    const dual = group.length === 2
    assert.ok(group.every((o) => o.dual === dual), `${where}: chord flag matches at ${time}`)
    if (dual) assert.deepEqual(group.map((o) => o.lane).sort(), [0, 1], `${where}: chord spans both lanes at ${time}`)
  }

  // Obstacles: independent runner simulation.
  const perfect: Press[] = [...byTime].map(([time, group]) => ({ time, lane: group.length === 2 ? null : group[0]!.lane }))
  for (const ob of obstacles) {
    const lane = runnerAt(perfect, ob.time)
    assert.ok(lane === 0 || lane === 1, `${where}: perfect path decides the runner at the obstacle ${ob.time}`)
    assert.notEqual(lane, ob.lane, `${where}: perfect path avoids the obstacle at ${ob.time}`)
    for (const o of notes) {
      assert.ok(!(o.lane === ob.lane && o.time <= ob.time && o.endTime >= ob.time), `${where}: no hold of the obstacle lane spans ${ob.time}`)
    }
    for (let i = 0; i < perfect.length; i++) {
      if (Math.abs(perfect[i]!.time - ob.time) > 2000) continue
      for (const delta of [-EARLY_CONSUME_MS, -LATE_MS, LATE_MS]) {
        const moved = perfect.map((p, j) => (j === i ? { ...p, time: p.time + delta } : p))
        const runner = runnerAt(moved, ob.time)
        assert.ok(runner !== ob.lane && runner !== null && runner !== 'start', `${where}: obstacle ${ob.time} survives press ${perfect[i]!.time} moved by ${delta}`)
      }
    }
  }
  return { notes: notes.length, obstacles: obstacles.length }
}

test('invariants on the four fixtures', () => {
  for (const mode of SOURCE_MODES) checkInvariants(convert(fixture(mode)).objects, mode)
})

test('invariants on synthetic beatmaps of every source mode (streams, chords, long notes, sliders, spinners, a break)', () => {
  for (const mode of SOURCE_MODES) {
    let notes = 0
    let obstacles = 0
    for (const seed of [1, 2, 3, 4, 5]) {
      const beatmap = synthetic(mode, seed)
      const chart = convert(beatmap)
      const counts = checkInvariants(chart.objects, `${mode} #${seed}`)
      notes += counts.notes
      obstacles += counts.obstacles
      for (const b of beatmap.breaks) {
        assert.ok(chart.objects.every((o) => o.kind !== 'obstacle' || o.time < b.startTime || o.time > b.endTime), `${mode} #${seed}: no obstacle in a break`)
      }
      assert.ok(chart.objects.some((o) => o.kind === 'hold'), `${mode} #${seed}: has holds`)
      assert.ok(chart.objects.some((o) => o.dual), `${mode} #${seed}: has chords`)
      assert.ok(new Set(chart.objects.filter((o) => o.kind !== 'obstacle').map((o) => o.lane)).size === 2, `${mode} #${seed}: uses both lanes`)
    }
    assert.ok(obstacles > 0, `${mode}: obstacles appear`)
    assert.ok(obstacles < notes / 3, `${mode}: obstacles stay a minority (${obstacles} / ${notes})`)
  }
})
