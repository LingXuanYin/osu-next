// 32c 第一阶段（leader 裁定第 4 条）：Ctrl+O 开关设置抽屉的判断。真值表对照官方 `ToolbarButton.OnPressed`（`ToolbarButton.cs:197`）：
// 只有「命中设置动作」且「不是重复键」才切换。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldToggleSettingsFromHotkey } from './settingsHotkey.ts'

test('首次按下命中：切换（官方 ToolbarButton.cs:197 的 e.Action == Hotkey && !e.Repeat 为真）', () => {
  assert.equal(shouldToggleSettingsFromHotkey(true, false), true)
})

test('自动重复键：不切换（官方 !e.Repeat 为假）——按住不放不会反复开关', () => {
  assert.equal(shouldToggleSettingsFromHotkey(true, true), false)
})

test('没命中设置动作：不切换，无论是不是重复键', () => {
  assert.equal(shouldToggleSettingsFromHotkey(false, false), false)
  assert.equal(shouldToggleSettingsFromHotkey(false, true), false)
})
