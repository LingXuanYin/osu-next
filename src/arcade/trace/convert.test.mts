// #160 Trace converter: structure snapshots of the four source fixtures and of the Trace shapes map, determinism, and
// the chart invariants (ascending, holds end after they start, minimum gap, one finger can always lift before the next node).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import {
  convertTrace,
  displayBeatLength,
  TRACE_COLOUR_SLOTS,
  TRACE_CONVERTER_VERSION,
  TRACE_MIN_GAP_MS,
  traceHoldMinMs,
  type TraceChart,
} from './convert.ts'
import { beatmapOf, randomBeatmap, SOURCE_MODES, sourceFixture, traceShapesBeatmap } from './traceFixtures.mts'

function convert(bm: Beatmap): TraceChart {
  return convertTrace({ beatmap: bm, difficulty: bm.difficulty })
}

/** [time, endTime, kind, lateral (3 decimals), strong, colour, curve length or 0]. */
function shape(chart: TraceChart): Array<[number, number, string, number, boolean, number, number]> {
  return chart.objects.map((o) => [o.time, o.endTime, o.kind, Math.round(o.lateral * 1000) / 1000, o.strong, o.colour, o.curve?.length ?? 0])
}

test('snapshot: the four source fixtures', () => {
  const expected: Record<(typeof SOURCE_MODES)[number], ReturnType<typeof shape>> = {
    osu: [
      [1000, 1000, 'tap', 0, false, 0, 0],
      [1500, 1500, 'tap', 0.155, false, 0, 0],
      [2000, 2500, 'hold', -0.548, false, 0, 14],
      [3000, 3800, 'spin', 0, false, 1, 21],
      [4500, 4500, 'tap', 0.506, true, 2, 0],
    ],
    // Taiko objects have no position: the lateral is a seeded walk, drum rolls are straight holds.
    taiko: [
      [1000, 1000, 'tap', -0.28, false, 0, 0],
      [1250, 1250, 'tap', -0.393, false, 0, 0],
      [1500, 1500, 'tap', -0.831, false, 0, 0],
      [1750, 1750, 'tap', -0.215, true, 0, 0],
      [2000, 2500, 'hold', -0.02, false, 0, 0],
      [3000, 3500, 'spin', -0.217, false, 1, 14],
    ],
    catch: [
      [1000, 1000, 'tap', -0.675, false, 0, 0],
      [1500, 1500, 'tap', 0.325, false, 0, 0],
      [2000, 2500, 'hold', 0, false, 0, 14],
      [3000, 3600, 'spin', 0, false, 1, 16],
      [4000, 4000, 'tap', -0.45, true, 2, 0],
    ],
    // The 1000 chord merges into one strong node; the hold note at 2000 overlaps the 2250 tap, is cut to 2140 and so
    // becomes a tap.
    mania: [
      [1000, 1000, 'tap', -0.675, true, 0, 0],
      [1250, 1250, 'tap', -0.025, false, 0, 0],
      [1500, 1500, 'tap', 0.625, false, 0, 0],
      [2000, 2000, 'tap', 0.675, false, 0, 0],
      [2250, 2250, 'tap', 0.025, false, 0, 0],
    ],
  }
  for (const mode of SOURCE_MODES) {
    const chart = convert(sourceFixture(mode))
    assert.equal(chart.mode, 'trace', mode)
    assert.equal(chart.converterVersion, TRACE_CONVERTER_VERSION, mode)
    assert.deepEqual(shape(chart), expected[mode], mode)
    assert.deepEqual(chart.timing, [{ time: 0, beatLength: 500, meter: 4 }], mode)
  }
})

test('snapshot: chords merge, dense notes thin, holds are cut before the next node, short spans and cut holds become taps', () => {
  const chart = convert(traceShapesBeatmap())
  assert.deepEqual(shape(chart), [
    [1000, 1000, 'tap', -0.548, false, 0, 0],
    [1250, 1250, 'tap', -0.197, true, 0, 0],
    [1500, 1890, 'hold', 0, false, 0, 11],
    [2000, 2000, 'tap', 0.506, false, 0, 0],
    [2250, 2500, 'hold', 0.506, false, 0, 7],
    [2750, 2750, 'tap', 0.152, false, 1, 0],
    [3000, 3000, 'tap', 0.155, false, 1, 0],
    [3500, 4500, 'spin', 0, false, 2, 26],
    [4700, 5700, 'hold', -0.548, false, 0, 26],
    [5900, 5900, 'tap', 0, true, 0, 0],
  ])
  const spin = chart.objects[7]!
  assert.ok(Math.max(...spin.curve!) > 0.15 && Math.min(...spin.curve!) < -0.15, 'the spin rail coils both ways')
  assert.equal(spin.curve!.at(-1), spin.lateral, 'and comes back to its head')
  const repeat = chart.objects[8]!.curve!
  const peak = repeat.indexOf(Math.max(...repeat))
  assert.ok(peak > 0 && peak < repeat.length - 1, 'a repeat slider goes out and back')
  assert.ok(Math.abs(repeat.at(-1)! - repeat[0]!) < 1e-9)
  assert.equal(chart.objects[2]!.curve![0], 0, 'every curve starts at its head')
  assert.ok(chart.objects[2]!.curve!.at(-1)! > 0.3, 'the cut slider keeps the part of its path it still covers')
})

test('a chord takes its longest member: a tap and a hold note at the same time make one hold', () => {
  const chart = convert(beatmapOf(['64,192,1000,1,0', '192,192,1000,128,0,2000:0:0:0:0:', '320,192,2500,1,0'], { mode: 3 }))
  assert.deepEqual(shape(chart), [
    [1000, 2000, 'hold', -0.225, true, 0, 0],
    [2500, 2500, 'tap', 0.225, false, 0, 0],
  ])
})

test('colour: mania (no combos) advances the palette every 8 nodes', () => {
  const lines: string[] = []
  for (let i = 0; i < 20; i++) lines.push(`${64 + (i % 4) * 128},192,${1000 + i * 250},1,0`)
  const chart = convert(beatmapOf(lines, { mode: 3 }))
  assert.deepEqual(
    chart.objects.map((o) => o.colour),
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2],
  )
})

test('timing: beat lengths fold into [240, 1200] ms; the look-ahead and the pulse follow them', () => {
  assert.equal(displayBeatLength(500), 500)
  assert.equal(displayBeatLength(150), 300)
  assert.equal(displayBeatLength(2000), 1000)
  assert.equal(displayBeatLength(Number.NaN), 500)
  assert.equal(displayBeatLength(-1), 500)
  assert.equal(traceHoldMinMs(500), 250)
  assert.equal(traceHoldMinMs(1000), 500)
  const chart = convert(beatmapOf(['256,192,1000,1,0'], { timing: ['0,150,4,1,0,100,1,0', '5000,2000,3,1,0,100,1,0'] }))
  assert.deepEqual(chart.timing, [
    { time: 0, beatLength: 300, meter: 4 },
    { time: 5000, beatLength: 1000, meter: 3 },
  ])
  assert.deepEqual(convert(beatmapOf(['256,192,1000,1,0'], { timing: [] })).timing, [{ time: 0, beatLength: 500, meter: 4 }])
})

test('deterministic: same chart twice, after a JSON round trip of the source objects, and without Math.random', () => {
  const original = Math.random
  Math.random = () => {
    throw new Error('Math.random must not be used by the Trace converter')
  }
  try {
    for (const bm of [...SOURCE_MODES.map(sourceFixture), traceShapesBeatmap(), randomBeatmap(11)]) {
      const a = convert(bm)
      assert.deepEqual(convert(bm), a)
      const copy: Beatmap = { ...bm, hitObjects: JSON.parse(JSON.stringify(bm.hitObjects)) }
      assert.deepEqual(convert(copy), a)
      assert.deepEqual(JSON.parse(JSON.stringify(a)), a, 'the chart itself is plain data')
    }
  } finally {
    Math.random = original
  }
})

test('the taiko walk depends on the content seed: a 1 ms change moves it', () => {
  const a = convert(sourceFixture('taiko'))
  const bm = sourceFixture('taiko')
  const shifted: Beatmap = { ...bm, hitObjects: bm.hitObjects.map((o, i) => (i === bm.hitObjects.length - 1 ? { ...o, time: o.time + 1 } : o)) }
  const b = convert(shifted)
  assert.notDeepEqual(
    b.objects.map((o) => o.lateral),
    a.objects.map((o) => o.lateral),
  )
})

test('invariants on every fixture and on long random maps', () => {
  const maps = [...SOURCE_MODES.map(sourceFixture), traceShapesBeatmap(), randomBeatmap(1), randomBeatmap(2), randomBeatmap(3, 800)]
  for (const [m, bm] of maps.entries()) {
    const chart = convert(bm)
    const objects = chart.objects
    assert.ok(objects.length > 0, `map ${m}`)
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i]!
      const where = `map ${m} object ${i} at ${o.time}`
      if (o.kind === 'tap') {
        assert.equal(o.endTime, o.time, where)
        assert.equal(o.curve, null, where)
      } else {
        assert.ok(o.endTime > o.time, where)
        assert.ok(o.endTime - o.time >= TRACE_MIN_GAP_MS, where)
      }
      assert.ok(o.lateral >= -1 && o.lateral <= 1, where)
      assert.ok(Number.isInteger(o.colour) && o.colour >= 0 && o.colour < TRACE_COLOUR_SLOTS, where)
      if (o.curve !== null) {
        assert.ok(o.curve.length >= 2, where)
        assert.equal(o.curve[0], o.lateral, where)
        assert.ok(o.curve.every((v) => v >= -1 && v <= 1), where)
      }
      const next = objects[i + 1]
      if (next === undefined) continue
      assert.ok(next.time > o.time, `${where}: ascending`)
      assert.ok(next.time - o.time >= TRACE_MIN_GAP_MS, `${where}: minimum gap`)
      assert.ok(next.time - o.endTime >= TRACE_MIN_GAP_MS, `${where}: room to lift before the next node`)
    }
  }
  const big = convert(randomBeatmap(3, 800))
  assert.ok(big.objects.some((o) => o.kind === 'hold') && big.objects.some((o) => o.kind === 'spin'), 'the random map covers every kind')
})
