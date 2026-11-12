// 44 段 A：确认对话框危险钮「按住」的刻度音（官方 `PopupDialogDangerousButton.DangerousConfirmContainer.progressChanged`，
// `PopupDialogDangerousButton.cs:112-128`）的触发条件与参数。期望值取自官方常量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DANGER_TICK_DEBOUNCE_MS, dangerTickSound } from './confirmDialogSounds.ts'

test('常量：刻度音节流 40 ms（PopupDialogDangerousButton.cs:117）', () => {
  assert.equal(DANGER_TICK_DEBOUNCE_MS, 40)
})

test('进度在涨才响（:114-115 进度下降时直接返回）；没有变化不响', () => {
  assert.equal(dangerTickSound({ progress: 0.3, previousProgress: 0.4, lastTickMs: null, nowMs: 1000 }), null)
  assert.equal(dangerTickSound({ progress: 0.3, previousProgress: 0.3, lastTickMs: null, nowMs: 1000 }), null)
  assert.notEqual(dangerTickSound({ progress: 0.31, previousProgress: 0.3, lastTickMs: null, nowMs: 1000 }), null)
})

test('距上次刻度音不足 40 ms 不响，够 40 ms 响（:117-118，含等号）', () => {
  assert.equal(dangerTickSound({ progress: 0.5, previousProgress: 0.4, lastTickMs: 1000, nowMs: 1039 }), null)
  assert.notEqual(dangerTickSound({ progress: 0.5, previousProgress: 0.4, lastTickMs: 1000, nowMs: 1040 }), null)
})

test('音高 = 1 + 进度，音量 = 0.1 + 进度 / 2（:122-123）', () => {
  const lo = dangerTickSound({ progress: 0, previousProgress: -0.01, lastTickMs: null, nowMs: 0 })
  assert.deepEqual(lo, { pitch: 1, volume: 0.1 })
  const hi = dangerTickSound({ progress: 1, previousProgress: 0.9, lastTickMs: null, nowMs: 0 })
  assert.deepEqual(hi, { pitch: 2, volume: 0.6 })
  const mid = dangerTickSound({ progress: 0.5, previousProgress: 0.4, lastTickMs: null, nowMs: 0 })
  assert.deepEqual(mid, { pitch: 1.5, volume: 0.35 })
})
