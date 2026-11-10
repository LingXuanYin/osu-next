// 20b：游玩中 F3 / F4 调滚动速度的门（官方 `AllowCriticalSettingsAdjustment`）与动作判定。
// 官方（pinned-b11b274d）：
//   - `osu.Game/Rulesets/UI/Scrolling/DrawableScrollingRuleset.cs:75`：`AllowScrollSpeedAdjustment = UserScrollSpeedAdjustment && player?.AllowCriticalSettingsAdjustment != false`；
//   - `osu.Game/Screens/Play/Player.cs:123`：基类 `AllowCriticalSettingsAdjustment = true`（回放播放器 `ReplayPlayer : Player` 沿用）；
//   - `osu.Game/Screens/Play/SubmittingPlayer.cs:174-189`：单人游玩（`SoloPlayer : SubmittingPlayer`）里，
//     `!IsBreakTime && CurrentTime − GameplayStartTime > 10000` 为假、`IsPaused` 为假、才允许。
// 期望值手写，不 import 被测函数的中间量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowCriticalSettingsAdjustment, scrollSpeedAmountFor } from './scrollSpeedHotkey.ts'
import { chord, globalOverrideKey } from '../settings/keybinds.ts'

const base = { watching: false, paused: false, isBreakTime: false, currentTimeMs: 5000, gameplayStartTimeMs: 1000 }

test('单人游玩：开局 10 秒内可以调（SubmittingPlayer.cs:182-183）', () => {
  assert.equal(allowCriticalSettingsAdjustment({ ...base, currentTimeMs: 1000 }), true)
  assert.equal(allowCriticalSettingsAdjustment({ ...base, currentTimeMs: 11000 }), true, '正好 10000 ms：不大于 10000，仍可调')
})

test('单人游玩：开局超过 10 秒、又不在休息里，不可调', () => {
  assert.equal(allowCriticalSettingsAdjustment({ ...base, currentTimeMs: 11001 }), false)
  assert.equal(allowCriticalSettingsAdjustment({ ...base, currentTimeMs: 60000 }), false)
})

test('单人游玩：休息时间里随时可调（官方 IsBreakTime 豁免）', () => {
  assert.equal(allowCriticalSettingsAdjustment({ ...base, currentTimeMs: 60000, isBreakTime: true }), true)
})

test('单人游玩：暂停中不可调，哪怕在开局 10 秒内或休息里（SubmittingPlayer.cs:185-186）', () => {
  assert.equal(allowCriticalSettingsAdjustment({ ...base, paused: true }), false)
  assert.equal(allowCriticalSettingsAdjustment({ ...base, paused: true, isBreakTime: true, currentTimeMs: 60000 }), false)
})

test('回放 / autoplay（ReplayPlayer，基类恒为 true，Player.cs:123）：随时可调', () => {
  assert.equal(allowCriticalSettingsAdjustment({ ...base, watching: true, currentTimeMs: 60000 }), true)
  assert.equal(allowCriticalSettingsAdjustment({ ...base, watching: true, paused: true }), true)
})

test('动作：F4 是提高（+1），F3 是降低（−1）（GlobalActionContainer.cs:177-178 的缺省键位）；别的键不是', () => {
  assert.equal(scrollSpeedAmountFor('f4', new Set(['f4'] as const), {}), 1)
  assert.equal(scrollSpeedAmountFor('f3', new Set(['f3'] as const), {}), -1)
  assert.equal(scrollSpeedAmountFor('f5', new Set(['f5'] as const), {}), null)
})

test('动作：修饰键要精确相等（Shift+F4 不命中绑在 F4 上的槽位，KeyCombinationMatchingMode.Modifiers）', () => {
  assert.equal(scrollSpeedAmountFor('f4', new Set(['shift', 'f4'] as const), {}), null)
})

test('动作：改键后按新键位走（覆盖里把 increaseScrollSpeed 改绑到 F8）', () => {
  const overrides = { [globalOverrideKey('inGame', 'increaseScrollSpeed')]: [chord('f8')] }
  assert.equal(scrollSpeedAmountFor('f8', new Set(['f8'] as const), overrides), 1)
  assert.equal(scrollSpeedAmountFor('f4', new Set(['f4'] as const), overrides), null)
})
