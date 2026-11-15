import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'
import { collectStoryboardSamples, getStoryboardSamplesInRange, type StoryboardSampleTrigger } from './audio.ts'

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

/** 值相同、读 `time` 时计数的采样列表：二分查找只读这个字段，读数就是它的复杂度。 */
function withTimeReadCounter(samples: readonly StoryboardSampleTrigger[], counter: { reads: number }): StoryboardSampleTrigger[] {
  return samples.map((s) => ({
    get time() {
      counter.reads++
      return s.time
    },
    path: s.path,
    volume: s.volume,
  }))
}

test('getStoryboardSamplesInRange: does not degrade for a query window far past a long, densely-packed sample list (binary search, not linear scan)', () => {
  const N = 20000
  const lines: string[] = []
  for (let i = 0; i < N; i++) lines.push(`Sample,${i * 10},Foreground,"a.wav"`)
  const sb = parseStoryboard(osuWithEvents(lines.join('\n')), null)
  const samples = collectStoryboardSamples(sb.layers)
  assert.equal(samples.length, N)

  // 用读取次数代替墙钟（全程不读任何时钟）：一次区间查询读 time 的次数应为 O(log N)，上限 4·⌈log₂N⌉。
  // 线性扫描在时间轴末尾要读约 N 次，一定超出上限。
  const counter = { reads: 0 }
  const counted = withTimeReadCounter(samples, counter)
  const readsIn = (fromMs: number, toMs: number): number => {
    counter.reads = 0
    getStoryboardSamplesInRange(counted, fromMs, toMs)
    return counter.reads
  }
  const bound = 4 * Math.ceil(Math.log2(N))
  const earlyReads = readsIn(100, 105)
  const lateReads = readsIn(N * 10 - 200, N * 10 - 195)
  assert.ok(earlyReads <= bound, `early window read time ${earlyReads} times, bound ${bound}`)
  assert.ok(lateReads <= bound, `late window read time ${lateReads} times, bound ${bound} (a linear scan reads ~${N})`)
})
