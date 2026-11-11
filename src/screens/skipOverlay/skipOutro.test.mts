// 37c：尾声跳过的接缝——官方 `Player.checkScoreCompleted()` 的出现条件 / 放行条件（`Player.cs:805-850`）与按钮的时间轴参数（`Player.cs:514-517`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideOutro, outroSkipOverlayParams } from './skipOutro.ts'
import { createSkipOverlayModel } from './skipOverlayModel.ts'

const base = { completed: true, storyboardDisplayed: true, latestEventTimeMs: 6000, trackTimeMs: 1000, skipRequested: false }

test('通关、故事板在显示、尾声没放完：出现按钮、不放行（官方 `storyboardStillRunning` → `skipOutroOverlay.Show()`，`Player.cs:839-846`）', () => {
  assert.deepEqual(decideOutro(base), { overlay: true, progress: false, withDelay: true })
})

test('还没通关：既没有按钮也不放行（`checkScoreCompleted` 在 `!HasCompleted` 时 `skipOutroOverlay.Hide()`，`Player.cs:818-826`）', () => {
  assert.deepEqual(decideOutro({ ...base, completed: false }), { overlay: false, progress: false, withDelay: true })
})

test('尾声放完（trackTime ≥ latestEventTime）：不再出现按钮，放行并带 1000ms 延迟（`progressToResults(true)`，`Player.cs:849`）', () => {
  assert.deepEqual(decideOutro({ ...base, trackTimeMs: 6000 }), { overlay: false, progress: true, withDelay: true })
  assert.deepEqual(decideOutro({ ...base, trackTimeMs: 5999.9 }), { overlay: true, progress: false, withDelay: true })
})

test('没有故事板（latestEventTime 为 null）：官方 `HasStoryboardEnded` 默认真，直接放行、没有按钮', () => {
  assert.deepEqual(decideOutro({ ...base, latestEventTimeMs: null }), { overlay: false, progress: true, withDelay: true })
})

test('故事板没有显示（官方 `ContentDisplayed` 为假：总开关关着，或压暗满格且没有 Overlay / 采样）：不等尾声，没有按钮（`Player.cs:839`）', () => {
  assert.deepEqual(decideOutro({ ...base, storyboardDisplayed: false }), { overlay: false, progress: true, withDelay: true })
})

test('玩家点了跳过：立刻放行、不带延迟（`RequestSkip = () => progressToResults(false)`，`Player.cs:516`、`:868`）', () => {
  assert.deepEqual(decideOutro({ ...base, skipRequested: true }), { overlay: false, progress: true, withDelay: false })
  // 尾声恰好同一帧放完：跳过仍然优先，不再带延迟。
  assert.deepEqual(decideOutro({ ...base, skipRequested: true, trackTimeMs: 7000 }), { overlay: false, progress: true, withDelay: false })
})

test('按钮参数：startTime = 故事板最晚事件，displayTime = 本局起播值（`Player.cs:514`，`SkipOverlay.cs:139`）；最晚事件为 null 时官方取 0', () => {
  assert.deepEqual(outroSkipOverlayParams(6000, -1700), { startTimeMs: 6000, displayTimeMs: -1700 })
  assert.deepEqual(outroSkipOverlayParams(null, -1700), { startTimeMs: 0, displayTimeMs: -1700 })
})

test('按钮的可用期：从起播值到 latestEventTime − 1000（`SkipOverlay.cs:121`、`:190-195`）；之后不可用', () => {
  const { startTimeMs, displayTimeMs } = outroSkipOverlayParams(6000, -1700)
  const model = createSkipOverlayModel({ startTimeMs, displayTimeMs, nowMs: 0 })
  model.step({ currentTimeMs: 1000, nowMs: 16 })
  assert.equal(model.snapshot().expired, false)
  assert.equal(model.snapshot().inSkipPeriod, true)
  model.step({ currentTimeMs: 4999, nowMs: 32 })
  assert.equal(model.snapshot().inSkipPeriod, true)
  model.step({ currentTimeMs: 5000, nowMs: 48 })
  assert.equal(model.snapshot().inSkipPeriod, false)
})

test('故事板短到按钮没有可用期（latestEventTime − 1000 ≤ 起播值）：按钮过期、不画（`SkipOverlay.cs:143-147`）', () => {
  const { startTimeMs, displayTimeMs } = outroSkipOverlayParams(-800, -1700)
  assert.equal(createSkipOverlayModel({ startTimeMs, displayTimeMs, nowMs: 0 }).snapshot().expired, true)
})
