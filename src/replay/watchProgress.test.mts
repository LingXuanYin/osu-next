// 27-3a-1：watchProgress.ts 的单测。端点、中点、前奏段、长度为 0。27-3d：第二层（音轨层）的进度、叠放次序与追帧色。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audioProgressFraction, catchUpLayer, isHorizontalDrag, progressFraction, progressToTimeMs, progressTooltip } from './watchProgress.ts'

test('progressFraction：前奏段用 clockStart 作起点，isIntro 为真（SongProgress.cs:108-117）', () => {
  assert.deepEqual(progressFraction(0, 0, 2000, 10000), { fraction: 0, isIntro: true })
  assert.deepEqual(progressFraction(1000, 0, 2000, 10000), { fraction: 0.5, isIntro: true })
  assert.deepEqual(progressFraction(3000, 0, 5000, 5000), { fraction: 0.6, isIntro: true }) // 长度为 0 的谱面，前奏段照常算
})

test('progressFraction：物件段端点与中点（SongProgress.cs:121-127）', () => {
  assert.deepEqual(progressFraction(2000, 0, 2000, 10000), { fraction: 0, isIntro: false })
  assert.deepEqual(progressFraction(6000, 0, 2000, 10000), { fraction: 0.5, isIntro: false })
  assert.deepEqual(progressFraction(10000, 0, 2000, 10000), { fraction: 1, isIntro: false })
})

test('progressFraction：超过末物件先取小（Math.Min(current, LastHitTime)），结果为 1', () => {
  assert.deepEqual(progressFraction(12000, 0, 2000, 10000), { fraction: 1, isIntro: false })
})

test('progressFraction：长度为 0 时物件段恒为 0（SongProgress.cs:124-125）', () => {
  assert.deepEqual(progressFraction(7000, 0, 5000, 5000), { fraction: 0, isIntro: false })
})

test('progressToTimeMs：端点、中点、钳位（SongProgressBar.cs:85-86）', () => {
  assert.equal(progressToTimeMs(0, 2000, 10000), 2000)
  assert.equal(progressToTimeMs(0.5, 2000, 10000), 6000)
  assert.equal(progressToTimeMs(1, 2000, 10000), 10000)
  assert.equal(progressToTimeMs(-0.3, 2000, 10000), 2000)
  assert.equal(progressToTimeMs(1.7, 2000, 10000), 10000)
})

test('progressToTimeMs：长度为 0 时恒为首物件时刻', () => {
  assert.equal(progressToTimeMs(0.5, 5000, 5000), 5000)
})

test('isHorizontalDrag：|dx| < |dy| 不算拖动；相等算（SongProgressBar.cs:70-71）', () => {
  assert.equal(isHorizontalDrag(10, 5), true)
  assert.equal(isHorizontalDrag(5, 10), false)
  assert.equal(isHorizontalDrag(7, 7), true)
  assert.equal(isHorizontalDrag(-10, 5), true)
  assert.equal(isHorizontalDrag(0, 0), true)
})

test('progressTooltip：端点与中点（ArgonSongProgressBar.cs:49-54）', () => {
  assert.equal(progressTooltip(0, 2000, 10000), '0:00 (0%)')
  assert.equal(progressTooltip(0.5, 2000, 10000), '0:04 (50%)') // 8000 × 0.5 = 4000 ms
  assert.equal(progressTooltip(1, 2000, 10000), '0:08 (100%)')
})

test('progressTooltip：不加 Start。首物件 60 s、末物件 120 s 时中点显示 0:30，而不是 1:30（:49）', () => {
  assert.equal(progressTooltip(0.5, 60000, 120000), '0:30 (50%)')
})

test('progressTooltip：分钟取 floor(总分钟)，秒两位补零（:51-54）', () => {
  assert.equal(progressTooltip(1, 0, 185000), '3:05 (100%)')
  assert.equal(progressTooltip(0.5, 0, 125000), '1:02 (50%)') // 62500 ms → 1:02
})

test('progressTooltip：长度为 0 时时间恒为 0:00，百分比仍是指针位置', () => {
  assert.equal(progressTooltip(0.5, 5000, 5000), '0:00 (50%)')
})

test('audioProgressFraction：音轨时刻减首物件、钳到 [0, 长度] 再除长度（SongProgressBar.cs:19-24）', () => {
  assert.equal(audioProgressFraction(3000, 1000, 5000), 0.5)
  assert.equal(audioProgressFraction(500, 1000, 5000), 0, '前奏段钳成 0')
  assert.equal(audioProgressFraction(6000, 1000, 5000), 1, '过了末物件钳成 1')
})

test('audioProgressFraction：长度为 0 时恒为 1（`length == 0 ? 1`，:19）', () => {
  assert.equal(audioProgressFraction(0, 5000, 5000), 1)
})

test('catchUpLayer：两层一致时音轨层在下、不着追帧色', () => {
  assert.deepEqual(catchUpLayer(0.5, 0.5, 1000, 11_000), { audioOnTop: false, catchUpMix: 0 })
})

test('catchUpLayer：前跳后 playfield 落在音轨后面——音轨层在下（露出的那段是追帧段），差 ≥ 20 s 时全是追帧色（ArgonSongProgressBar.cs:137-150）', () => {
  assert.deepEqual(catchUpLayer(0.1, 0.9, 0, 100_000), { audioOnTop: false, catchUpMix: 1 })
})

test('catchUpLayer：playfield 在音轨前面时音轨层叠到上面；色按差值 / 20 s 走 OutQuint（差 1 s → 1 − 0.95^5）', () => {
  const r = catchUpLayer(0.5, 0.4, 0, 10_000)
  assert.equal(r.audioOnTop, true)
  assert.ok(Math.abs(r.catchUpMix - (1 - 0.95 ** 5)) < 1e-12, String(r.catchUpMix))
})
