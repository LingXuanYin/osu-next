// #135 漫游台整曲播放中开始游玩，从电台当前位置接续：适用条件（`resumeFromRadio.ts`）。每个条件各一条反例，全满足一条。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROAM_RESUME_MIN_REMAINING_MS, roamResumeAtMs, type RoamResumeInput, type RoamResumeJukebox } from './resumeFromRadio.ts'

const TRACK = 'roam:940100'
const FULL: RoamResumeJukebox = { trackId: TRACK, playing: true, buffering: false, timeMs: 20_000 }
const OK: RoamResumeInput = {
  enabled: true,
  radioTrackId: TRACK,
  atPress: { ...FULL, timeMs: 15_000 },
  atRelease: FULL,
  availability: 'available',
  firstObjectMs: 1500,
  lastObjectEndMs: 52_000,
}

test('#135 全满足：接续点 = 放行那一刻点唱机的时刻', () => {
  assert.equal(roamResumeAtMs(OK), 20_000)
})

test('#135 开关关：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, enabled: false }), null)
})

test('#135 不是从漫游台按的开始（结算页下一张、重开）：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, atPress: null }), null)
})

test('#135 按开始时是官方试听（缓冲中）：从头开，即使放行时已经转正成整曲', () => {
  assert.equal(roamResumeAtMs({ ...OK, atPress: { ...FULL, buffering: true } }), null)
})

test('#135 按开始时点唱机没在放（玩家暂停了）：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, atPress: { ...FULL, playing: false } }), null)
})

test('#135 按开始时放的是别的曲目：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, atPress: { ...FULL, trackId: 'roam:1' } }), null)
})

test('#135 放行时点唱机已经不在放这首整曲（放完、换了、缓冲）：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, playing: false } }), null)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, trackId: 'roam:2' } }), null)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, buffering: true } }), null)
})

test('#135 电台自动对这一局不可用（RX / AP / AS / CN、观看、不是漫游）：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, availability: 'blocked' }), null)
  assert.equal(roamResumeAtMs({ ...OK, availability: 'none' }), null)
})

test('#135 接续点不晚于第一个物件（开头本来就近）：从头开', () => {
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, timeMs: 1500 } }), null)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, timeMs: 900 } }), null)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, timeMs: 1501 } }), 1501)
  assert.equal(roamResumeAtMs({ ...OK, firstObjectMs: null }), null, '没有物件')
})

test('#135 接续点之后到最后一个物件不足 30 s：从头开；恰好 30 s 接续', () => {
  assert.equal(ROAM_RESUME_MIN_REMAINING_MS, 30_000)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, timeMs: 22_001 } }), null)
  assert.equal(roamResumeAtMs({ ...OK, atRelease: { ...FULL, timeMs: 22_000 } }), 22_000)
})
