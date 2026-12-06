// #160 S1: `extractRhythm` on the four synthetic source-mode fixtures (`fixtures/*-mini.osu`, hand-written, ASCII only).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../../beatmap/types.ts'
import { extractRhythm } from './rhythm.ts'

function fixture(mode: RulesetId): Beatmap {
  return parseBeatmap(readFileSync(new URL(`./fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

function shape(beatmap: Beatmap): Array<[number, number, string, number | null, string]> {
  return extractRhythm(beatmap).map((e) => [e.time, e.endTime, e.kind, e.column, e.accent])
}

test('fixtures are ASCII and parse as their own source mode', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const text = readFileSync(new URL(`./fixtures/${mode}-mini.osu`, import.meta.url), 'utf8')
    assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(text), mode)
    assert.equal(fixture(mode).general.mode, mode)
  }
})

test('osu! source: circles are taps, the slider is a span of one full travel, the spinner a spin; accents from samples', () => {
  // Slider: 140 px at 1.4 x 100 px per 500 ms beat = 500 ms.
  assert.deepEqual(shape(fixture('osu')), [
    [1000, 1000, 'tap', null, 'normal'],
    [1500, 1500, 'tap', null, 'whistle'],
    [2000, 2500, 'span', null, 'normal'],
    [3000, 3800, 'spin', null, 'normal'],
    [4500, 4500, 'tap', null, 'finish'],
  ])
})

test('taiko source: rim (whistle / clap) and strong (finish) come through the accent; drum roll is a span, swell a spin', () => {
  assert.deepEqual(shape(fixture('taiko')), [
    [1000, 1000, 'tap', null, 'normal'],
    [1250, 1250, 'tap', null, 'whistle'],
    [1500, 1500, 'tap', null, 'clap'],
    [1750, 1750, 'tap', null, 'finish'],
    [2000, 2500, 'span', null, 'normal'],
    [3000, 3500, 'spin', null, 'normal'],
  ])
})

test('catch source: juice stream is a span, banana shower a spin', () => {
  assert.deepEqual(shape(fixture('catch')), [
    [1000, 1000, 'tap', null, 'normal'],
    [1500, 1500, 'tap', null, 'normal'],
    [2000, 2500, 'span', null, 'normal'],
    [3000, 3600, 'spin', null, 'normal'],
    [4000, 4000, 'tap', null, 'finish'],
  ])
})

test('mania source: columns from x (4K), x is the column centre, hold notes are spans; equal times keep the file order', () => {
  const events = extractRhythm(fixture('mania'))
  assert.deepEqual(
    events.map((e) => [e.time, e.endTime, e.kind, e.column, e.accent]),
    [
      [1000, 1000, 'tap', 0, 'normal'],
      [1000, 1000, 'tap', 1, 'normal'],
      [1250, 1250, 'tap', 2, 'whistle'],
      [1500, 1500, 'tap', 3, 'normal'],
      [2000, 2500, 'span', 3, 'normal'],
      [2250, 2250, 'tap', 0, 'clap'],
    ],
  )
  assert.deepEqual(
    events.map((e) => e.x),
    [64, 192, 320, 448, 448, 64],
  )
  assert.ok(events.every((e) => e.source === 'mania' && e.beatLength === 500 && e.spanCount === 1))
})

test('slider paths are only sampled on request: absolute osu! pixels from head to end', () => {
  const plain = extractRhythm(fixture('osu'))
  assert.ok(plain.every((e) => e.path === null))
  const sampled = extractRhythm(fixture('osu'), { samplePaths: true })
  const slider = sampled.find((e) => e.kind === 'span')!
  assert.ok(slider.path !== null && slider.path.length >= 2)
  assert.deepEqual(slider.path[0], { x: 100, y: 100 })
  const last = slider.path[slider.path.length - 1]!
  assert.ok(Math.abs(last.x - 240) < 1e-3 && Math.abs(last.y - 100) < 1e-3, JSON.stringify(last))
  assert.ok(sampled.filter((e) => e.kind !== 'span').every((e) => e.path === null))
})

test('deterministic: same output twice, after a JSON round trip of the source objects, and without Math.random', () => {
  const original = Math.random
  Math.random = () => {
    throw new Error('Math.random must not be used by arcade conversion')
  }
  try {
    for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
      const bm = fixture(mode)
      const a = extractRhythm(bm, { samplePaths: true })
      const b = extractRhythm(bm, { samplePaths: true })
      assert.deepEqual(a, b, mode)
      const copy: Beatmap = { ...bm, hitObjects: JSON.parse(JSON.stringify(bm.hitObjects)) }
      assert.deepEqual(extractRhythm(copy, { samplePaths: true }), a, mode)
    }
  } finally {
    Math.random = original
  }
})
