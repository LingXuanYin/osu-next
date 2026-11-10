// 16d：按住快捷键的驱动（键位跟踪 `holdHotkey.ts` + 按住进度 `holdToConfirm.ts` + 逐帧循环）。可注入时钟与帧调度，不真等。
// 期望值是官方曲线的字面量：按下是 Easing.Out（激活 200 ms 时，100 ms 处进度 1 − (1 − 0.5)² = 0.75），松开先停 200 ms 再 200 ms InSine 回 0
// （`HoldToConfirmContainer.cs:91-114`）；覆盖层 alpha = progress × finalFillAlpha(1)、音量乘数 = 1 − 它（`HoldToConfirmOverlay.cs:54-57`）；触发后撤掉音量调整（`HotkeyRetryOverlay.Confirm`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHoldDriver, type HoldDriverState } from './holdHotkeyDriver.ts'
import type { HoldHotkeyAction } from './holdHotkey.ts'

function setup(options: { delay?: () => number; actions?: readonly HoldHotkeyAction[] } = {}) {
  let now = 0
  let frames: Array<() => void> = []
  const changes: HoldDriverState[] = []
  const fired: HoldHotkeyAction[] = []
  const driver = createHoldDriver({
    overrides: () => ({}),
    actions: options.actions ?? ['quickRetry', 'quickExit'],
    activationDelayMs: options.delay ?? (() => 200),
    now: () => now,
    requestFrame: (cb) => {
      frames.push(cb)
      return frames.length
    },
    cancelFrame: () => {
      frames = []
    },
    onChange: (s) => changes.push({ ...s }),
    onFire: (a) => fired.push(a),
  })
  /** 走到 `to` 时刻并跑一帧。 */
  function advance(to: number): void {
    now = to
    const run = frames
    frames = []
    for (const cb of run) cb()
  }
  return { driver, changes, fired, advance, pendingFrames: () => frames.length, last: () => changes[changes.length - 1]! }
}

const keys = (...k: string[]): ReadonlySet<string> => new Set(k)

test('按住 quickRetry：100 ms 时覆盖层 0.75、音量乘 0.25；200 ms 触发一次，触发后音量恢复、覆盖层停在 1', () => {
  const { driver, advance, fired, last } = setup()
  assert.equal(driver.keydown('backquote', keys('backquote'), false), 'quickRetry')
  advance(100)
  assert.ok(Math.abs(last().overlayAlpha - 0.75) < 1e-9, `覆盖层 ${last().overlayAlpha}`)
  assert.ok(Math.abs(last().volumeMultiplier - 0.25) < 1e-9, `音量 ${last().volumeMultiplier}`)
  assert.deepEqual(fired, [])
  advance(200)
  assert.deepEqual(fired, ['quickRetry'])
  assert.equal(last().volumeMultiplier, 1, '触发后撤掉音量调整')
  assert.equal(last().overlayAlpha, 1, '覆盖层不撤（官方进度停在 1）')
  advance(400)
  assert.deepEqual(fired, ['quickRetry'], '只触发一次')
})

test('按住不满激活时长就松开：不触发；先停 200 ms，再 200 ms InSine 回落到 0，音量恢复，循环停止', () => {
  const { driver, advance, fired, last, pendingFrames } = setup()
  driver.keydown('backquote', keys('backquote'), false)
  advance(100)
  const held = last().overlayAlpha
  driver.keyup('backquote')
  advance(250) // 松开后 150 ms：仍在停住
  assert.ok(Math.abs(last().overlayAlpha - held) < 1e-9, '停住期间进度不动')
  advance(400) // 松开后 300 ms：回落走了 100 ms = InSine 的 0.5 处，进度 = p0 × cos(π/4)
  assert.ok(Math.abs(last().overlayAlpha - held * Math.cos(Math.PI / 4)) < 1e-9, `回落中 ${last().overlayAlpha}`)
  advance(500)
  assert.equal(last().overlayAlpha, 0)
  assert.equal(last().volumeMultiplier, 1)
  assert.deepEqual(fired, [])
  advance(600)
  assert.equal(pendingFrames(), 0, '回落走完后不再排帧')
})

test('键盘自动重复不重新开始按住：200 ms 触发的时刻以第一次按下为准', () => {
  const { driver, advance, fired } = setup()
  driver.keydown('backquote', keys('backquote'), false)
  advance(150)
  assert.equal(driver.keydown('backquote', keys('backquote'), true), 'quickRetry')
  advance(200)
  assert.deepEqual(fired, ['quickRetry'])
})

test('激活时长每次按下现取：设置里改成 0 时按下即触发（同一次 keydown 里）；改成 500 时 499 ms 不触发、500 ms 触发', () => {
  const zero = setup({ delay: () => 0 })
  zero.driver.keydown('backquote', keys('backquote'), false)
  assert.deepEqual(zero.fired, ['quickRetry'], '0 ms：按下即触发')

  const b = setup({ delay: () => 500 })
  b.driver.keydown('backquote', keys('backquote'), false)
  b.advance(499)
  assert.deepEqual(b.fired, [])
  b.advance(500)
  assert.deepEqual(b.fired, ['quickRetry'])
})

test('Ctrl+` 是 quickExit：触发的是 quickExit，不是 quickRetry', () => {
  const { driver, advance, fired } = setup()
  driver.keydown('control', keys('control'), false)
  assert.equal(driver.keydown('backquote', keys('control', 'backquote'), false), 'quickExit')
  advance(200)
  assert.deepEqual(fired, ['quickExit'])
})

test('actions 只含 quickRetry（结算页）：Ctrl+` 无命中、不触发、不排帧', () => {
  const { driver, advance, fired, pendingFrames } = setup({ actions: ['quickRetry'] })
  assert.equal(driver.keydown('backquote', keys('control', 'backquote'), false), null)
  advance(500)
  assert.deepEqual(fired, [])
  assert.equal(pendingFrames(), 0)
})

test('触发之后松开：进度不回落（官方已触发的 AbortConfirm 直接返回）', () => {
  const { driver, advance, last } = setup()
  driver.keydown('backquote', keys('backquote'), false)
  advance(200)
  driver.keyup('backquote')
  advance(900)
  assert.equal(last().overlayAlpha, 1)
})

test('dispose（卸载）：取消帧、音量乘数回到 1，之后不再触发', () => {
  const { driver, advance, fired, last, pendingFrames } = setup()
  driver.keydown('backquote', keys('backquote'), false)
  advance(100)
  driver.dispose()
  assert.equal(last().volumeMultiplier, 1)
  assert.equal(pendingFrames(), 0)
  advance(400)
  assert.deepEqual(fired, [])
})

test('releaseAll（窗口失焦）：按着的动作都松开，同松开键', () => {
  const { driver, advance, fired, last } = setup()
  driver.keydown('backquote', keys('backquote'), false)
  advance(100)
  driver.releaseAll()
  advance(700)
  assert.deepEqual(fired, [])
  assert.equal(last().overlayAlpha, 0)
})
