// #160 Scanline converter: structure snapshots of the four source fixtures and of the shapes map, placement on the
// line, determinism (twice, JSON round trip, no Math.random) and invariants on long random maps of every source mode.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import { convertScanline, MIN_GAP_MS, MIN_SEPARATION, MIN_SPAN_MS, PREEMPT_MAX_MS, PREEMPT_MIN_MS, RELEASE_GAP_MS, SEPARATION_TAIL_MS, type ScanlineChart } from './convert.ts'
import { BAND_MAX_Y, BAND_MIN_Y, lineXOf, playfieldDistance } from './layout.ts'
import { beatmapOf, randomBeatmap, scanlineShapesBeatmap, SOURCE_MODES, sourceFixture } from './scanlineFixtures.mts'
import { lineProgressAt, nextTurnAfter, sweepAt } from './timing.ts'

function convert(beatmap: Beatmap): ScanlineChart {
  return convertScanline({ beatmap, difficulty: beatmap.difficulty })
}

/** `[kind, time, endTime, node times]` per object. */
function shape(beatmap: Beatmap): Array<[string, number, number, number[]]> {
  return convert(beatmap).objects.map((o) => [o.kind, o.time, o.endTime, o.nodes.map((n) => n.time)])
}

test('source fixtures: osu! (clicks, flat slider hold, spinner hold), taiko (a run drag, roll and swell holds), catch (juice stream drag), mania (clicks by column)', () => {
  assert.deepEqual(shape(sourceFixture('osu')), [
    ['click', 1000, 1000, []],
    ['click', 1500, 1500, []],
    ['hold', 2000, 2500, []],
    ['hold', 3000, 3800, []],
    ['click', 4500, 4500, []],
  ])
  assert.deepEqual(shape(sourceFixture('taiko')), [
    ['drag', 1000, 1750, [1250, 1500, 1750]],
    ['hold', 2000, 2500, []],
    ['hold', 3000, 3500, []],
  ])
  assert.deepEqual(shape(sourceFixture('catch')), [
    ['click', 1000, 1000, []],
    ['click', 1500, 1500, []],
    ['drag', 2000, 2500, [2250, 2500]],
    ['hold', 3000, 3600, []],
    ['click', 4000, 4000, []],
  ])
  assert.deepEqual(shape(sourceFixture('mania')), [
    ['click', 1000, 1000, []],
    ['click', 1250, 1250, []],
    ['click', 1500, 1500, []],
    ['click', 2000, 2000, []],
    ['click', 2250, 2250, []],
  ])
  // Mania: the column picks the row (column 0 at the top); taiko: rim notes high, centre notes low.
  const mania = convert(sourceFixture('mania')).objects
  assert.ok(mania[0]!.y < mania[1]!.y && mania[1]!.y < mania[2]!.y, 'columns 0, 1, 2 go down')
})

test('the shapes map: gap filter, merged strong chord, vertical slider drag, flat slider hold, spinner cut at the turn, drag cut before the next object', () => {
  assert.deepEqual(shape(scanlineShapesBeatmap()), [
    ['click', 1000, 1000, []],
    ['click', 1500, 1500, []],
    ['drag', 2500, 3500, [2750, 3000, 3250, 3500]],
    ['hold', 4000, 5000, []],
    ['hold', 5500, 6000, []],
    ['click', 6500, 6500, []],
    ['drag', 7000, 7900 - RELEASE_GAP_MS, [7250, 7500, 7900 - RELEASE_GAP_MS]],
    ['click', 7900, 7900, []],
  ])
  const objects = convert(scanlineShapesBeatmap()).objects
  assert.deepEqual(
    objects.map((o) => o.strong),
    [false, true, false, false, false, false, false, true],
    'the chord and the finish are strong',
  )
  // The vertical slider's nodes go down the screen with its path.
  const drag = objects[2]!
  for (let i = 1; i < drag.nodes.length; i++) assert.ok(drag.nodes[i]!.y > drag.nodes[i - 1]!.y)
})

test('placement: every head, node and hold end sits on the line at its time; the direction is the line direction', () => {
  for (const bm of [...SOURCE_MODES.map(sourceFixture), scanlineShapesBeatmap(), randomBeatmap(5)]) {
    const chart = convert(bm)
    const at = (t: number): number => lineXOf(lineProgressAt(chart.timing, t))
    for (const o of chart.objects) {
      assert.equal(o.x, at(o.time))
      for (const n of o.nodes) assert.equal(n.x, at(n.time))
      if (o.kind === 'hold') assert.equal(o.endX, at(o.endTime))
      const s = sweepAt(chart.timing, o.time)
      assert.equal(o.direction, Math.floor(s) % 2 === 0 ? 1 : -1)
    }
  }
})

test('deterministic: same chart twice, after a JSON round trip of the source objects, and without Math.random', () => {
  const original = Math.random
  Math.random = () => {
    throw new Error('Math.random must not be used by the Scanline converter')
  }
  try {
    for (const bm of [...SOURCE_MODES.map(sourceFixture), scanlineShapesBeatmap(), randomBeatmap(11), randomBeatmap(12, 300, 1)]) {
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

test('the taiko scatter depends on the content seed: a 1 ms change moves it', () => {
  const bm = randomBeatmap(21, 120, 1)
  const a = convert(bm).objects.map((o) => o.y)
  const shifted: Beatmap = { ...bm, hitObjects: bm.hitObjects.map((o, i) => (i === bm.hitObjects.length - 1 ? { ...o, time: o.time + 1 } : o)) }
  assert.notDeepEqual(convert(shifted).objects.map((o) => o.y), a)
})

test('invariants on every fixture and on long random maps of all four source modes', () => {
  const maps = [...SOURCE_MODES.map(sourceFixture), scanlineShapesBeatmap(), ...([0, 1, 2, 3] as const).flatMap((mode) => [randomBeatmap(1 + mode, 400, mode), randomBeatmap(9 + mode, 800, mode)])]
  for (const [m, bm] of maps.entries()) {
    const chart = convert(bm)
    const objects = chart.objects
    assert.ok(objects.length > 0, `map ${m}`)
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i]!
      const where = `map ${m} object ${i} (${o.kind} at ${o.time})`
      const next = objects[i + 1]
      // Ascending, spaced, no overlap: one finger plays everything.
      if (next !== undefined) {
        assert.ok(next.time - o.time >= MIN_GAP_MS, where)
        if (o.kind !== 'click') assert.ok(next.time - o.endTime >= RELEASE_GAP_MS - 1e-9, where)
      }
      if (o.kind === 'click') {
        assert.equal(o.endTime, o.time, where)
        assert.equal(o.nodes.length, 0, where)
      } else {
        assert.ok(o.endTime - o.time >= (o.nodes.length > 0 && o.kind === 'drag' ? 0 : MIN_SPAN_MS), where)
        assert.ok(o.endTime > o.time, where)
      }
      if (o.kind === 'hold') {
        assert.equal(o.nodes.length, 0, where)
        assert.ok(o.endTime <= nextTurnAfter(chart.timing, o.time) + 1e-6, `${where}: a hold never crosses a turn`)
      }
      if (o.kind === 'drag') {
        assert.ok(o.nodes.length >= 1, where)
        assert.equal(o.nodes[o.nodes.length - 1]!.time, o.endTime, where)
        for (let k = 0; k < o.nodes.length; k++) assert.ok(o.nodes[k]!.time > (k === 0 ? o.time : o.nodes[k - 1]!.time), where)
      }
      for (const p of [o, ...o.nodes]) {
        assert.ok(p.y >= BAND_MIN_Y - 1e-9 && p.y <= BAND_MAX_Y + 1e-9, `${where}: y ${p.y}`)
        assert.ok(p.x >= 0 && p.x <= 1, where)
      }
      assert.ok(o.preemptMs >= PREEMPT_MIN_MS && o.preemptMs <= PREEMPT_MAX_MS, where)
    }
  }
})

test('separation: a head never lands on top of an object still on screen unless no shift could clear it', () => {
  let close = 0
  let total = 0
  for (const mode of [0, 1, 2, 3] as const) {
    const objects = convert(randomBeatmap(31 + mode, 600, mode)).objects
    for (let i = 1; i < objects.length; i++) {
      const o = objects[i]!
      const p = objects[i - 1]!
      if (p.endTime + SEPARATION_TAIL_MS < o.time - o.preemptMs) continue
      total++
      const points = [p, ...p.nodes, ...(p.kind === 'hold' ? [{ x: p.endX, y: p.y }] : [])]
      if (points.some((q) => playfieldDistance(o.x, o.y, q.x, q.y) < MIN_SEPARATION - 1e-9)) close++
    }
  }
  assert.ok(total > 200, String(total))
  assert.ok(close / total < 0.02, `${close} / ${total} heads crowd their predecessor`)
})

test('a beatmap without timing points or objects still converts', () => {
  assert.equal(convert(beatmapOf([])).objects.length, 0)
  const chart = convert(beatmapOf(['256,192,1000,1,0'], { timing: [] }))
  assert.equal(chart.objects.length, 1)
  assert.equal(chart.timing.sections.length, 1)
})
