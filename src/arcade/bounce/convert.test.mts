// #160 Bounce: the converter. Structure snapshots of the four source-mode fixtures, the formula tables (catcher reach,
// fall time, ball flight), determinism (twice, JSON round trip, no `Math.random`), and the invariants on synthetic maps
// of every source mode: ascending times, reachability, one brick per fruit, rows resolving in order, rhythm-locked flights.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { fixture, jsonRoundTrip, SOURCE_MODES, synthetic } from './bounceTestKit.mts'
import {
  BOUNCE_CONVERTER_VERSION,
  BOUNCE_DASH_SPEED,
  catcherReach,
  convertBounce,
  fallPreemptMs,
  FLIGHT_MIN_MS,
  flightMsFor,
  maxStep,
  MERGE_MS,
  REACH_SPEED,
  type BounceChart,
} from './convert.ts'

function convert(beatmap: Beatmap): BounceChart {
  return convertBounce({ beatmap, difficulty: beatmap.difficulty })
}

function shape(chart: BounceChart): unknown {
  return {
    objects: chart.objects.map((o) => [o.time, o.x, o.big, o.row, o.brickX, o.flightMs, o.samples.length]),
    rows: chart.rows.map((r) => [r.bricks, r.hue, r.resolveMs, r.fruits]),
  }
}

function circles(list: ReadonlyArray<readonly [x: number, time: number, hitsound?: number]>, mode = 0, extra = ''): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    `Mode: ${mode}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '',
    '[HitObjects]',
    ...list.map(([x, time, hs]) => `${x},192,${time},1,${hs ?? 0}`),
    extra,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('formulas: catcher reach from CS, fall time from AR, ball flight locked to the beat', () => {
  assert.deepEqual([0, 4, 5, 7, 10, 12, -1].map(catcherReach), [0.13, 0.102, 0.095, 0.081, 0.06, 0.06, 0.13])
  assert.deepEqual([0, 5, 10].map(fallPreemptMs), [1600, 1100, 600])
  // 120 / 180 / 240 / 90 / 60 / 200 BPM.
  assert.deepEqual([500, 1000 / 3, 250, 2000 / 3, 1000, 300].map(flightMsFor), [500, 333.3333, 500, 333.3333, 500, 300])
  assert.equal(FLIGHT_MIN_MS, 280)
  assert.ok(BOUNCE_DASH_SPEED > REACH_SPEED * 1.4, 'the keyboard dash outruns the planned reach speed')
})

test('osu! source: x from the playfield, slider tail at the path end, spinner finale big, finish big; one brick each', () => {
  const chart = convert(fixture('osu'))
  assert.equal(chart.mode, 'bounce')
  assert.equal(chart.converterVersion, BOUNCE_CONVERTER_VERSION)
  assert.equal(chart.reach, 0.102)
  assert.equal(chart.preemptMs, 1100)
  assert.deepEqual(shape(chart), {
    objects: [
      [1000, 0.5, false, 0, 0.3571, 500, 1],
      [1500, 0.5859, false, 0, 0.6429, 500, 2],
      [2000, 0.1953, false, 0, 0.2143, 500, 1],
      [2500, 0.4688, false, 0, 0.7857, 500, 1],
      [3800, 0.5, true, 0, 0.0714, 500, 1],
      [4500, 0.7813, true, 0, 0.9286, 500, 2],
    ],
    rows: [[[0.0714, 0.2143, 0.3571, 0.6429, 0.7857, 0.9286], 2, 5000, [0, 1, 2, 3, 4, 5]]],
  })
})

test('taiko source: seeded x (don left, kat right), drum roll tail silent, swell finale big', () => {
  assert.deepEqual(shape(convert(fixture('taiko'))), {
    objects: [
      [1000, 0.2035, false, 0, 0.2143, 500, 1],
      [1250, 0.687, false, 0, 0.6429, 500, 2],
      [1500, 0.5637, false, 0, 0.5, 500, 2],
      [1750, 0.3364, true, 0, 0.3571, 500, 2],
      [2000, 0.3441, false, 0, 0.7857, 500, 1],
      [2500, 0.2824, false, 1, 0.3571, 500, 0],
      [3500, 0.4004, true, 1, 0.5, 500, 1],
    ],
    rows: [
      [[0.2143, 0.3571, 0.5, 0.6429, 0.7857], 0, 2500, [0, 1, 2, 3, 4]],
      [[0.3571, 0.5], 1, 4000, [5, 6]],
    ],
  })
})

test('catch source: x from the playfield, banana shower finale big', () => {
  assert.deepEqual(shape(convert(fixture('catch'))), {
    objects: [
      [1000, 0.125, false, 0, 0.0714, 500, 1],
      [1500, 0.875, false, 0, 0.9286, 500, 1],
      [2000, 0.5, false, 0, 0.3571, 500, 1],
      [2500, 0.7734, false, 0, 0.7857, 500, 1],
      [3600, 0.5, true, 0, 0.6429, 500, 1],
      [4000, 0.25, true, 0, 0.2143, 500, 2],
    ],
    rows: [[[0.0714, 0.2143, 0.3571, 0.6429, 0.7857, 0.9286], 2, 4500, [0, 1, 2, 3, 4, 5]]],
  })
})

test('mania source: x from the column centre, a chord merges into one big fruit, hold tail in its column and silent', () => {
  assert.deepEqual(shape(convert(fixture('mania'))), {
    objects: [
      [1000, 0.25, true, 0, 0.2143, 500, 1],
      [1250, 0.625, false, 0, 0.6429, 500, 2],
      [1500, 0.875, false, 0, 0.7857, 500, 1],
      [2000, 0.875, false, 0, 0.5, 500, 1],
      [2250, 0.125, false, 0, 0.0714, 500, 2],
      [2500, 0.875, false, 0, 0.3571, 500, 0],
    ],
    rows: [[[0.0714, 0.2143, 0.3571, 0.5, 0.6429, 0.7857], 2, 3000, [0, 1, 2, 3, 4, 5]]],
  })
})

test('determinism: converting twice is deep-equal; a JSON round trip of the beatmap converts to the same chart', () => {
  for (const mode of SOURCE_MODES) {
    for (const beatmap of [fixture(mode), synthetic(mode, 5)]) {
      const first = convert(beatmap)
      assert.deepEqual(convert(beatmap), first, `${mode} twice`)
      assert.deepEqual(convert(jsonRoundTrip(beatmap)), first, `${mode} JSON round trip`)
    }
  }
})

test('determinism: conversion never calls Math.random', (t) => {
  t.mock.method(Math, 'random', () => {
    throw new Error('Math.random called')
  })
  for (const mode of SOURCE_MODES) {
    convert(fixture(mode))
    convert(synthetic(mode, 9))
  }
})

test('determinism: the seed is the content, so another map gives another wall', () => {
  const a = convert(synthetic('osu', 1))
  const b = convert(synthetic('osu', 2))
  assert.notDeepEqual(
    a.rows.map((r) => [r.bricks.length, r.hue]),
    b.rows.map((r) => [r.bricks.length, r.hue]),
  )
})

test('reachability: a jump too far for its time is pulled in to REACH_SPEED x dt + reach; a slow jump is kept', () => {
  const chart = convert(circles([[0, 1000], [512, 1060], [0, 3000]]))
  const [a, b, c] = chart.objects
  assert.equal(a!.x, 0)
  assert.equal(b!.x, Math.floor(maxStep(60, chart.reach) * 1e4) / 1e4)
  assert.ok(b!.x < 0.3)
  assert.equal(c!.x, 0, 'two seconds is enough to get anywhere')
})

test('merge: fruits closer than MERGE_MS become one big fruit at the first time and the mean x', () => {
  const chart = convert(circles([[0, 1000], [256, 1000 + MERGE_MS - 1], [512, 2000], [512, 2000 + MERGE_MS]]))
  assert.deepEqual(
    chart.objects.map((o) => [o.time, o.x, o.big]),
    [
      [1000, 0.25, true],
      [2000, 1, false],
      [2000 + MERGE_MS, 1, false],
    ],
  )
})

test('taiko x: dons fall on the left, kats on the right, finishes in the middle band', () => {
  const list: Array<[number, number, number]> = []
  for (let i = 0; i < 30; i++) list.push([256, 1000 + i * 1500, [0, 2, 8, 4][i % 4]!])
  const chart = convert(circles(list, 1))
  chart.objects.forEach((o, i) => {
    const kind = i % 4
    if (kind === 0) assert.ok(o.x >= 0.08 && o.x <= 0.46, `don ${o.x}`)
    else if (kind === 3) assert.ok(o.x >= 0.3 && o.x <= 0.7, `finish ${o.x}`)
    else assert.ok(o.x >= 0.54 && o.x <= 0.92, `kat ${o.x}`)
  })
})

test('invariants on synthetic maps of every source mode', () => {
  for (const mode of SOURCE_MODES) {
    for (const [seed, cs] of [[1, 2], [2, 4], [3, 7], [4, 10]] as const) {
      const beatmap = synthetic(mode, seed, 200, { cs })
      const chart = convert(beatmap)
      const where = `${mode} seed ${seed}`
      const objects = chart.objects
      assert.ok(objects.length > 100, where)
      assert.equal(chart.reach, catcherReach(mode === 'osu' || mode === 'catch' ? cs : 4), `${where}: reach`)
      for (let i = 0; i < objects.length; i++) {
        const o = objects[i]!
        assert.ok(o.x >= 0 && o.x <= 1, `${where} #${i}: x in range`)
        assert.equal(o.x, Math.round(o.x * 1e4) / 1e4, `${where} #${i}: four decimals`)
        assert.ok(o.flightMs >= FLIGHT_MIN_MS && o.flightMs < FLIGHT_MIN_MS * 2, `${where} #${i}: flight range`)
        if (i === 0) continue
        const p = objects[i - 1]!
        assert.ok(o.time - p.time >= MERGE_MS, `${where} #${i}: ascending, merged`)
        assert.ok(Math.abs(o.x - p.x) <= maxStep(o.time - p.time, chart.reach) + 1e-9, `${where} #${i}: reachable`)
      }
      // Every fruit owns exactly one brick of its row; rows are filled in time order and resolve in order.
      let owned = 0
      let lastResolve = Number.NEGATIVE_INFINITY
      chart.rows.forEach((row, r) => {
        assert.equal(row.fruits.length, row.bricks.length, `${where} row ${r}: one fruit per brick`)
        assert.deepEqual([...row.bricks].sort((a, b) => a - b), row.bricks, `${where} row ${r}: bricks ascending`)
        const used = row.fruits.map((fi) => objects[fi]!.brickX)
        assert.deepEqual([...used].sort((a, b) => a - b), row.bricks, `${where} row ${r}: each brick owned once`)
        for (const fi of row.fruits) {
          assert.equal(objects[fi]!.row, r, `${where}: fruit ${fi} row`)
          assert.equal(fi, owned++, `${where}: rows take fruits in time order`)
          assert.ok(row.resolveMs >= objects[fi]!.time + objects[fi]!.flightMs, `${where} row ${r}: resolves after its last ball`)
        }
        assert.ok(row.resolveMs >= lastResolve, `${where} row ${r}: resolves in order`)
        assert.ok(row.bricks.length >= 1 && row.bricks.length <= 7, `${where} row ${r}: size`)
        if (r > 0) assert.notEqual(row.hue, chart.rows[r - 1]!.hue, `${where} row ${r}: colour changes`)
        lastResolve = row.resolveMs
      })
      assert.equal(owned, objects.length, `${where}: as many bricks as fruits`)
    }
  }
})

test('flight: the beat length at the fruit times a power of two', () => {
  for (const mode of SOURCE_MODES) {
    const beatmap = synthetic(mode, 6)
    for (const o of convert(beatmap).objects) {
      const beat = beatmap.controlPoints.timingPointAt(o.time).beatLength
      const k = Math.log2(o.flightMs / beat)
      // Tails and spin finales use the beat length at their head; across the timing change that may differ.
      const headBeats = [1000 / 3, 400].map((b) => Math.log2(o.flightMs / b))
      assert.ok([k, ...headBeats].some((v) => Math.abs(v - Math.round(v)) < 1e-4), `${mode} ${o.time}: ${o.flightMs}`)
    }
  }
})
