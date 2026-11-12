// 44 段 A：界面音效的纯规则（触发条件、音高、节流、声像）。期望值全部取自官方 `.cs` 里的常量与公式，
// 出处逐行写在 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md`；这里的断言不重算被测公式。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLICK_PITCH_VARIATION,
  HOVER_PITCH_VARIATION,
  SAMPLE_DEBOUNCE_MS,
  SFX_STEREO_STRENGTH,
  clickOutcome,
  cursorTapOnDown,
  cursorTapOnUp,
  cursorTapSound,
  enoughTimePassed,
  hoverOutcome,
  panFromRatio,
  randomPitch,
  uiSoundsAudible,
} from './uiSoundRules.ts'

test('常量照官方：节流 20 ms、声像强度 0.6、悬停 ±2%、点击 ±1%', () => {
  assert.equal(SAMPLE_DEBOUNCE_MS, 20) // OsuGameBase.cs:100
  assert.equal(SFX_STEREO_STRENGTH, 0.6) // OsuGameBase.cs:95
  assert.equal(HOVER_PITCH_VARIATION, 0.02) // HoverSounds.cs:46
  assert.equal(CLICK_PITCH_VARIATION, 0.01) // HoverClickSounds.cs:59
})

test('randomPitch：落在 [1 - v, 1 + v)，随机源 0 取下界、逼近 1 取上界（开区间）', () => {
  assert.equal(randomPitch(0.02, () => 0), 0.98)
  assert.equal(randomPitch(0.02, () => 0.5), 1)
  assert.ok(randomPitch(0.02, () => 0.999999) < 1.02)
  assert.equal(randomPitch(0.01, () => 0), 0.99)
})

test('enoughTimePassed：没有上一次必过；含等号（>=）与不含等号（>）两种比较', () => {
  assert.equal(enoughTimePassed(null, 5, 20, true), true)
  assert.equal(enoughTimePassed(100, 119, 20, true), false)
  assert.equal(enoughTimePassed(100, 120, 20, true), true) // HoverSampleDebounceComponent.cs:36 用 >=
  assert.equal(enoughTimePassed(100, 120, 20, false), false) // NotificationOverlay.cs:264 用 >
  assert.equal(enoughTimePassed(100, 121, 20, false), true)
})

test('hoverOutcome：按着鼠标键进入控件不播也不记时间戳（HoverSampleDebounceComponent.cs:33-34）', () => {
  const out = hoverOutcome({ buttonsPressed: true, enabled: true, lastPlaybackMs: null, nowMs: 1000 })
  assert.deepEqual(out, { play: false, markTimestamp: false })
})

test('hoverOutcome：距上次不足 20 ms 不播也不更新；够 20 ms 播并更新（:36-42）', () => {
  assert.deepEqual(hoverOutcome({ buttonsPressed: false, enabled: true, lastPlaybackMs: 1000, nowMs: 1019 }), { play: false, markTimestamp: false })
  assert.deepEqual(hoverOutcome({ buttonsPressed: false, enabled: true, lastPlaybackMs: 1000, nowMs: 1020 }), { play: true, markTimestamp: true })
  assert.deepEqual(hoverOutcome({ buttonsPressed: false, enabled: true, lastPlaybackMs: null, nowMs: 0 }), { play: true, markTimestamp: true })
})

test('hoverOutcome：禁用态不出声，但时间戳照样更新（官方 OnHover 在 PlayHoverSample 之外更新，HoverSounds.cs:43-44）', () => {
  assert.deepEqual(hoverOutcome({ buttonsPressed: false, enabled: false, lastPlaybackMs: null, nowMs: 50 }), { play: false, markTimestamp: true })
})

test('clickOutcome：只有左键响；禁用态播禁用样本（HoverClickSounds.cs:37、:52、:59）', () => {
  assert.equal(clickOutcome({ button: 0, enabled: true }), 'select')
  assert.equal(clickOutcome({ button: 0, enabled: false }), 'disabled')
  assert.equal(clickOutcome({ button: 2, enabled: true }), null)
  assert.equal(clickOutcome({ button: 1, enabled: false }), null)
})

test('clickOutcome：构造时指定的按键集合同样生效（buttons 参数，HoverClickSounds.cs:34、:37）', () => {
  assert.equal(clickOutcome({ button: 2, enabled: true, buttons: [0, 2] }), 'select')
  assert.equal(clickOutcome({ button: 0, enabled: true, buttons: [2] }), null)
})

test('panFromRatio：横向位置 0..1 线性映射到 ±0.6（MenuCursorContainer.cs:243）', () => {
  assert.equal(panFromRatio(0), -0.6)
  assert.equal(panFromRatio(0.5), 0)
  assert.equal(panFromRatio(1), 0.6)
  assert.ok(Math.abs(panFromRatio(0.25) - -0.3) < 1e-12)
})

test('E12 光标点击音：只在菜单光标是当前光标时响；按下基准 1，松开基准 0.8（MenuCursorContainer.cs:177、:193、:212-213）', () => {
  assert.equal(cursorTapOnDown(true), 1)
  assert.equal(cursorTapOnDown(false), null)
  assert.equal(cursorTapOnUp(true, false), 0.8)
  assert.equal(cursorTapOnUp(false, false), null)
})

test('E12 光标点击音：仍有别的键按着时，松开不播（:201 的 !HasAnyButtonPressed）', () => {
  assert.equal(cursorTapOnUp(true, true), null)
})

test('E12 cursorTapSound：音量 = 基准，音高 = 基准 − 0.01 + 随机[0, 0.02)，声像随光标横向位置（:243-245）', () => {
  const lo = cursorTapSound(1, 0, 1000, () => 0)
  assert.equal(lo.volume, 1)
  assert.ok(Math.abs(lo.pitch - 0.99) < 1e-12)
  assert.equal(lo.pan, -0.6)
  const hi = cursorTapSound(0.8, 1000, 1000, () => 0.999999)
  assert.equal(hi.volume, 0.8)
  assert.ok(hi.pitch < 0.81 && hi.pitch >= 0.79)
  assert.equal(hi.pan, 0.6)
  assert.equal(cursorTapSound(1, 500, 1000, () => 0.5).pan, 0)
})

test('E12 cursorTapSound：视口宽度为 0 时声像取 0，不产生 NaN', () => {
  assert.equal(cursorTapSound(1, 10, 0, () => 0.5).pan, 0)
})

test("uiSoundsAudible：effect 音量为 0 无声（不新增设置项，沿用 volumeEffect）；主音量为 0 或上下文没在运行也不播", () => {
  assert.equal(uiSoundsAudible({ effect: 0.6, master: 0.6, contextRunning: true }), true)
  assert.equal(uiSoundsAudible({ effect: 0, master: 0.6, contextRunning: true }), false)
  assert.equal(uiSoundsAudible({ effect: 0.6, master: 0, contextRunning: true }), false)
  assert.equal(uiSoundsAudible({ effect: 0.6, master: 0.6, contextRunning: false }), false)
})
