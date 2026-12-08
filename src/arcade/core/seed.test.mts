// #160 S1: arcade seed (FNV-1a over the beatmap content) and the mulberry32 sequence, pinned to fixed vectors.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import { arcadeSeedOf, fnv1a32, mulberry32 } from './seed.ts'

function fixture(mode: 'osu' | 'mania'): Beatmap {
  return parseBeatmap(readFileSync(new URL(`./fixtures/${mode}-mini.osu`, import.meta.url), 'utf8'), { onWarning: () => {} })
}

test('fnv1a32 matches the published FNV-1a 32-bit vectors', () => {
  assert.equal(fnv1a32(''), 0x811c9dc5)
  assert.equal(fnv1a32('a'), 0xe40c292c)
  assert.equal(fnv1a32('foobar'), 0xbf9cf968)
})

test('mulberry32 sequences are pinned', () => {
  const a = mulberry32(0)
  assert.deepEqual([a(), a(), a()], [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197])
  const b = mulberry32(12345)
  assert.deepEqual([b(), b(), b()], [0.9797282677609473, 0.3067522644996643, 0.484205421525985])
  const c = mulberry32(0xffffffff)
  const d = mulberry32(-1)
  assert.equal(c(), d(), 'seeds are taken modulo 2^32')
})

test('arcade seed: pinned per fixture; the same content gives the same seed', () => {
  assert.equal(arcadeSeedOf(fixture('osu')), 2409802076)
  assert.equal(arcadeSeedOf(fixture('mania')), 1373272449)
  assert.equal(arcadeSeedOf(fixture('osu')), arcadeSeedOf(fixture('osu')))
})

test('arcade seed changes when one object moves by 1 ms, or when a difficulty value changes', () => {
  const bm = fixture('osu')
  const base = arcadeSeedOf(bm)
  const moved: Beatmap = { ...bm, hitObjects: bm.hitObjects.map((o, i) => (i === 2 ? { ...o, time: o.time + 1 } : o)) }
  assert.notEqual(arcadeSeedOf(moved), base)
  assert.notEqual(arcadeSeedOf(bm, { ...bm.difficulty, overallDifficulty: 6 }), base)
  assert.equal(arcadeSeedOf(bm, bm.difficulty), base)
})

test('arcade seed does not depend on metadata', () => {
  const bm = fixture('osu')
  assert.equal(arcadeSeedOf({ ...bm, metadata: { ...bm.metadata, title: 'other' } }), arcadeSeedOf(bm))
})
