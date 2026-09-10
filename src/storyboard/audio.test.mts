import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'
import { collectStoryboardSamples, getStoryboardSamplesInRange } from './audio.ts'

function osuWithEvents(eventsBody: string): string {
  return `osu file format v14\n\n[Events]\n${eventsBody}\n`
}

test('collectStoryboardSamples: gathers Sample events from every layer, sorted ascending by time', () => {
  const sb = parseStoryboard(
    osuWithEvents(['Sample,3000,Foreground,"c.wav",80', 'Sample,1000,Background,"a.wav"', 'Sample,2000,Foreground,"b.wav",50'].join('\n')),
    null,
  )
  const samples = collectStoryboardSamples(sb.layers)
  assert.deepEqual(
    samples.map((s) => s.time),
    [1000, 2000, 3000],
  )
  assert.equal(samples[0].volume, 100) // 缺省音量
  assert.equal(samples[2].volume, 80)
})

test('getStoryboardSamplesInRange: half-open (fromMs, toMs] — a sample exactly at fromMs is not re-triggered, one exactly at toMs is', () => {
  const sb = parseStoryboard(osuWithEvents(['Sample,1000,Foreground,"a.wav"', 'Sample,2000,Foreground,"b.wav"'].join('\n')), null)
  const samples = collectStoryboardSamples(sb.layers)
  assert.deepEqual(getStoryboardSamplesInRange(samples, 1000, 2000).map((s) => s.time), [2000])
  assert.deepEqual(getStoryboardSamplesInRange(samples, 999, 1000).map((s) => s.time), [1000])
})

test('getStoryboardSamplesInRange: seeking backwards (toMs <= fromMs) never re-triggers already-played samples', () => {
  const sb = parseStoryboard(osuWithEvents('Sample,1000,Foreground,"a.wav"'), null)
  const samples = collectStoryboardSamples(sb.layers)
  assert.deepEqual(getStoryboardSamplesInRange(samples, 2000, 1000), [])
  assert.deepEqual(getStoryboardSamplesInRange(samples, 500, 500), [])
})

test('getStoryboardSamplesInRange: an empty sample list always returns empty, regardless of range', () => {
  assert.deepEqual(getStoryboardSamplesInRange([], 0, 999999), [])
})

test('getStoryboardSamplesInRange: does not degrade for a query window far past a long, densely-packed sample list (binary search, not linear scan)', () => {
  const N = 20000
  const lines: string[] = []
  for (let i = 0; i < N; i++) lines.push(`Sample,${i * 10},Foreground,"a.wav"`)
  const sb = parseStoryboard(osuWithEvents(lines.join('\n')), null)
  const samples = collectStoryboardSamples(sb.layers)
  assert.equal(samples.length, N)

  const early = performance.now()
  for (let i = 0; i < 500; i++) getStoryboardSamplesInRange(samples, 100 + i, 105 + i)
  const earlyMs = performance.now() - early

  const late = performance.now()
  for (let i = 0; i < 500; i++) getStoryboardSamplesInRange(samples, N * 10 - 200 + i, N * 10 - 195 + i)
  const lateMs = performance.now() - late

  assert.ok(lateMs < earlyMs * 10 + 5, `late query (${lateMs}ms) should not be far slower than early query (${earlyMs}ms)`)
})
