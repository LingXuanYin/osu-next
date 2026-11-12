// 44 段 C（C11 logo 悬停心跳）：官方 `OsuLogo.OnNewBeat`（`osu.Game/Screens/Menu/OsuLogo.cs:291-318`，`pinned-b11b274d`）：
//   `beatIndex < 0` 直接返回（`:300`）；`Action != null && IsHovered`（`:303`）时，延迟 `early_activation` = 60 ms（`:103,305`）播：
//   `beatIndex % TimeSignature.Numerator == 0` 播 downbeat 样本（`:307-310`），否则播 heartbeat 样本，音高 `1 - BeatSampleVariance / 2 + RNG.NextDouble(BeatSampleVariance)`，
//   `BeatSampleVariance` = 0.1（`:59`）。期望值手写字面量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LOGO_BEAT_SAMPLE_VARIANCE, logoHeartbeat } from './logoHeartbeat.ts'

const base = { beatIndex: 1, timeSignature: 4, hasAction: true, hovered: true }

test('常量照官方：样本音高变化 0.1，延迟 60 ms', () => {
  assert.equal(LOGO_BEAT_SAMPLE_VARIANCE, 0.1) // OsuLogo.cs:59
  assert.equal(logoHeartbeat(base, () => 0)!.delayMs, 60) // OsuLogo.cs:103,305
})

test('拍号 % 分子 == 0 播 downbeat（音高 1），其余拍播 heartbeat', () => {
  assert.equal(logoHeartbeat({ ...base, beatIndex: 0 }, () => 0)!.sample, 'menuLogoDownbeat')
  assert.equal(logoHeartbeat({ ...base, beatIndex: 4 }, () => 0)!.sample, 'menuLogoDownbeat')
  assert.equal(logoHeartbeat({ ...base, beatIndex: 8 }, () => 0)!.sample, 'menuLogoDownbeat')
  for (const beatIndex of [1, 2, 3, 5, 6, 7]) assert.equal(logoHeartbeat({ ...base, beatIndex }, () => 0)!.sample, 'menuLogoHeartbeat', `拍 ${beatIndex}`)
  assert.equal(logoHeartbeat({ ...base, beatIndex: 4 }, () => 0.9)!.pitch, 1, 'downbeat 没有音高随机')
})

test('拍号分子取计时点的（3/4 拍：每 3 拍一个 downbeat）', () => {
  assert.equal(logoHeartbeat({ ...base, beatIndex: 3, timeSignature: 3 }, () => 0)!.sample, 'menuLogoDownbeat')
  assert.equal(logoHeartbeat({ ...base, beatIndex: 4, timeSignature: 3 }, () => 0)!.sample, 'menuLogoHeartbeat')
  assert.equal(logoHeartbeat({ ...base, beatIndex: 6, timeSignature: 3 }, () => 0)!.sample, 'menuLogoDownbeat')
})

test('heartbeat 音高落在 [0.95, 1.05)：随机源 0 取下界、逼近 1 取上界', () => {
  assert.equal(logoHeartbeat(base, () => 0)!.pitch, 0.95)
  assert.ok(Math.abs(logoHeartbeat(base, () => 0.5)!.pitch - 1) < 1e-12)
  assert.ok(logoHeartbeat(base, () => 0.999999)!.pitch < 1.05)
})

test('拍号为负（第一个计时点之前）不响', () => {
  assert.equal(logoHeartbeat({ ...base, beatIndex: -1 }, () => 0), null)
  assert.equal(logoHeartbeat({ ...base, beatIndex: -4 }, () => 0), null)
})

test('没有点击动作（过渡屏悬停、片头）或没有悬停时不响', () => {
  assert.equal(logoHeartbeat({ ...base, hasAction: false }, () => 0), null)
  assert.equal(logoHeartbeat({ ...base, hovered: false }, () => 0), null)
})
