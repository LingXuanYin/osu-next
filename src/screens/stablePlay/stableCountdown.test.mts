// #198「对齐 stable」：开场倒数的节拍时刻与每帧读数（`stableCountdown.ts`）。
// 期望值手算（节拍表见各用例的注释）；`goTime` 的推法照 ppy/osu PR 21009 的 `CountdownOverlay.GetTimings`（MIT），用例里一步步写出来，不 import 被测模块的常量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countdownCuesBetween,
  countdownSampleNames,
  countdownSpritesAt,
  stableCountdownAllowedFor,
  stableCountdownTimings,
  type StableCountdownTimings,
} from './stableCountdown.ts'

function near(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

/** 只有一个计时点（`time`、`beatLength`）的谱面。 */
function single(time: number, beatLength: number) {
  return () => ({ time, beatLength })
}

test('normal：120 BPM、首物件 10000 → go 落在 9495（最后一个落在网格上、离首物件一拍以内的拍点），拍长 500', () => {
  // goTime 从 offset − 5 = −5 起，每次加一拍（500）：…, 9495（拍位 18.99 % 4 = 2.99，在 1.5..3.5 里，阈值 = 10000 − 500 / 2 = 9750，继续），
  // 9995（拍位 3.99，阈值 = 10000 − 500 = 9500，停）；退一拍 = 9495。够不够：9495 − 4 × 500 > 0。跳过落点 = 9495 − 6 × 500 = 6495。
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 500) })
  assert.deepEqual(t, { goTimeMs: 9495, beatLengthMs: 500, useCountdown: true, skipBoundaryMs: 6495 })
})

test('half：拍长翻倍成 1000，go = 8995', () => {
  // 每次加 1000：8995（拍位 17.99 % 4 = 1.99 → 阈值 10000 − 1000 / 2 = 9500，继续），9995（拍位 3.99 → 阈值 9000，停）；退一拍 = 8995。
  const t = stableCountdownTimings({ countdown: 'half', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 500) })
  assert.deepEqual(t, { goTimeMs: 8995, beatLengthMs: 1000, useCountdown: true, skipBoundaryMs: 2995 })
})

test('double：拍长减半成 250，go = 9745', () => {
  // 每次加 250：9745（拍位 19.49 % 4 = 3.49 → 阈值 10000 − 125 = 9875，继续），9995（拍位 3.99 → 阈值 9750，停）；退一拍 = 9745。
  const t = stableCountdownTimings({ countdown: 'double', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 500) })
  assert.deepEqual(t, { goTimeMs: 9745, beatLengthMs: 250, useCountdown: true, skipBoundaryMs: 8245 })
})

test('countdownOffset = 2：首物件先往前推 2 拍（9000）再找，go = 8495', () => {
  // 8495（拍位 16.99 % 4 = 0.99 → 阈值 9000 − 500 = 8500，继续），8995（拍位 1.99 → 阈值 9000 − 250 = 8750，停）；退一拍 = 8495。
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 2, firstObjectTimeMs: 10000, timingPointAt: single(0, 500) })
  assert.deepEqual(t, { goTimeMs: 8495, beatLengthMs: 500, useCountdown: true, skipBoundaryMs: 5495 })
})

test('拍长 ≤ 333 ms（快歌）先翻倍：200 BPM 的 300 → 600，go = 8995', () => {
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 300) })
  assert.deepEqual(t, { goTimeMs: 8995, beatLengthMs: 600, useCountdown: true, skipBoundaryMs: 5395 })
})

test('计时点不在 0：拍位按计时点起算（offset 37、拍长 400，go = 9232）', () => {
  // goTime 从 32 起每次加 400：9232（(9232 − 37) / 400 = 22.99 % 4 = 2.99 → 阈值 10000 − 200 = 9800，继续），9632（3.99 → 阈值 9600，停）；退一拍 = 9232。
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(37, 400) })
  assert.deepEqual(t, { goTimeMs: 9232, beatLengthMs: 400, useCountdown: true, skipBoundaryMs: 6832 })
})

test('计时点晚于首物件：先往回退到首物件前一拍以内，再照常找（go = 9495）', () => {
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(20000, 500) })
  assert.deepEqual(t, { goTimeMs: 9495, beatLengthMs: 500, useCountdown: true, skipBoundaryMs: 6495 })
})

test('首物件之前不够四拍：useCountdown 为假（首物件 1500 → go 995，995 − 2000 < 0）', () => {
  const t = stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 1500, timingPointAt: single(0, 500) })
  assert.equal(t?.useCountdown, false)
  assert.equal(t?.goTimeMs, 995)
})

test('Countdown = none、没有物件、拍长不正：没有倒数（null）', () => {
  assert.equal(stableCountdownTimings({ countdown: 'none', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 500) }), null)
  assert.equal(stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: null, timingPointAt: single(0, 500) }), null)
  assert.equal(stableCountdownTimings({ countdown: 'normal', countdownOffset: 0, firstObjectTimeMs: 10000, timingPointAt: single(0, 0) }), null)
})

test('模式：osu 与 catch 有倒数，taiko 与 mania 没有', () => {
  assert.equal(stableCountdownAllowedFor('osu'), true)
  assert.equal(stableCountdownAllowedFor('catch'), true)
  assert.equal(stableCountdownAllowedFor('taiko'), false)
  assert.equal(stableCountdownAllowedFor('mania'), false)
})

// 下面的读数都在 go = 10000、拍长 b = 500 上算（时间 = go + k·b）。
const T: StableCountdownTimings = { goTimeMs: 10000, beatLengthMs: 500, useCountdown: true, skipBoundaryMs: 7000 }
const at = (beats: number) => countdownSpritesAt(T, 10000 + beats * 500)

test('ready：−6 拍起 1 拍淡入，−4 拍起 1 拍淡出并放大到 1.2', () => {
  assert.equal(at(-6.5).ready.alpha, 0)
  near(at(-5.5).ready.alpha, 0.5, '−5.5 拍半透明')
  near(at(-5.5).ready.scale, 1, '淡入时不缩放')
  near(at(-4.5).ready.alpha, 1, '−4.5 拍全显')
  near(at(-3.5).ready.alpha, 0.5, '−3.5 拍淡出一半')
  near(at(-3.5).ready.scale, 1.1, '−3.5 拍放大一半')
  near(at(-3).ready.alpha, 0, '−3 拍消失')
})

test('count3 / 2 / 1：各自提前 0.2 拍从 1.4 缩到 1 并淡入，一拍后 0.2 拍淡出', () => {
  near(at(-3.3).count3.alpha, 0, 'count3 在 −3.2 拍之前不显示')
  near(at(-3.1).count3.alpha, 0.5, 'count3 淡入一半')
  near(at(-3.1).count3.scale, 1.2, 'count3 缩放一半')
  near(at(-2.5).count3.alpha, 1, 'count3 全显')
  near(at(-2.5).count3.scale, 1, 'count3 缩到 1')
  near(at(-2.1).count3.alpha, 0.5, 'count3 淡出一半')
  near(at(-2).count3.alpha, 0, 'count3 −2 拍消失')
  near(at(-1.5).count2.alpha, 1, 'count2 全显')
  near(at(-1.1).count1.alpha, 0.5, 'count1 淡入一半')
  near(at(-0.5).count1.alpha, 1, 'count1 全显')
  near(at(0).count1.alpha, 0, 'count1 在 go 时刻消失')
})

test('go：−0.6 拍起 0.8 拍从 1.4 缩到 1；−0.2 拍起 0.2 拍淡入；+0.3 拍起 0.3 拍淡出', () => {
  near(at(-0.4).go.alpha, 0, 'go 还没淡入')
  near(at(-0.2).go.scale, 1.2, '−0.2 拍缩放一半')
  near(at(-0.1).go.alpha, 0.5, 'go 淡入一半')
  near(at(0).go.alpha, 1, 'go 全显')
  near(at(0).go.scale, 1.1, 'go 时刻缩放 1.1')
  near(at(0.2).go.scale, 1, '+0.2 拍缩到 1')
  near(at(0.45).go.alpha, 0.5, 'go 淡出一半')
  near(at(0.6).go.alpha, 0, 'go 消失')
})

test('countdownCuesBetween：只报 (prev, now] 里跨过的拍；一帧跨太远（seek、跳过）不补放', () => {
  // ready 的声音在 −5.9 拍，count3s −3、count2s −2、count1s −1、gos 0。
  assert.deepEqual(countdownCuesBetween(T, 10000 - 5.9 * 500 - 10, 10000 - 5.9 * 500), ['ready'])
  assert.deepEqual(countdownCuesBetween(T, 10000 - 1500 - 1, 10000 - 1500 + 15), ['count3'])
  assert.deepEqual(countdownCuesBetween(T, 9990, 10010), ['go'])
  assert.deepEqual(countdownCuesBetween(T, 9000, 9000), [], '没动（暂停）不报')
  assert.deepEqual(countdownCuesBetween(T, 9010, 8990), [], '往回走不报')
  assert.deepEqual(countdownCuesBetween(T, 0, 9600), [], '一次跨过几拍是 seek，不补放')
})

test('countdownSampleNames：有 count3s 时逐拍用 count3s / count2s / count1s / gos；没有时四拍都用 count；readys 单独查', () => {
  const full = new Set(['readys', 'count3s', 'count2s', 'count1s', 'gos', 'count'])
  assert.deepEqual(countdownSampleNames((n) => full.has(n)), { ready: 'readys', count3: 'count3s', count2: 'count2s', count1: 'count1s', go: 'gos' })
  const onlyCount = new Set(['count'])
  assert.deepEqual(countdownSampleNames((n) => onlyCount.has(n)), { ready: null, count3: 'count', count2: 'count', count1: 'count', go: 'count' })
  const partial = new Set(['count3s', 'gos', 'count'])
  assert.deepEqual(countdownSampleNames((n) => partial.has(n)), { ready: null, count3: 'count3s', count2: null, count1: null, go: 'gos' }, '有 count3s 时不回落 count')
  assert.deepEqual(countdownSampleNames(() => false), { ready: null, count3: null, count2: null, count1: null, go: null })
})
