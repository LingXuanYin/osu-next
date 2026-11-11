// 32c 第一阶段：抽屉尺寸、时序与推屏。期望值从官方字面量与公式算出（字面量旁注出处），不是抄实现的返回值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dampContinuously } from '../engine/clockInterpolation.ts'
import {
  SETTINGS_CONTENT_WIDTH,
  SETTINGS_DRAWER_FADE_MS,
  SETTINGS_DRAWER_SLIDE_MS,
  SETTINGS_DRAWER_WIDTH,
  SETTINGS_SIDEBAR_WIDTH,
  settingsPushTarget,
  stepSettingsPush,
} from './settingsDrawerMotion.ts'

// 官方字面量（与 `settingsDrawerMotion.ts` 的常数分开写，改实现常数时这里的期望不会跟着变）。
const OFFICIAL_SIDEBAR_WIDTH = 170 // SettingsSidebar.cs:23
const OFFICIAL_PANEL_WIDTH = 400 // SettingsPanel.cs:44
const OFFICIAL_WIDTH = 570 // SettingsPanel.cs:49（= 170 + 400）
const OFFICIAL_TRANSITION_MS = 600 // SettingsPanel.cs:37
const OFFICIAL_SIDE_OVERLAY_RATIO = 0.05 // OsuGame.cs:108
const OFFICIAL_HALF_LIFE_MS = 100 // OsuGame.cs:1744

test('尺寸：侧栏 170 : 内容 400，合计 570（官方 SettingsPanel.WIDTH）', () => {
  assert.equal(SETTINGS_SIDEBAR_WIDTH, OFFICIAL_SIDEBAR_WIDTH)
  assert.equal(SETTINGS_CONTENT_WIDTH, OFFICIAL_PANEL_WIDTH)
  assert.equal(SETTINGS_DRAWER_WIDTH, OFFICIAL_WIDTH)
  assert.equal(SETTINGS_DRAWER_WIDTH, OFFICIAL_SIDEBAR_WIDTH + OFFICIAL_PANEL_WIDTH)
})

test('时序：滑动 600 ms；透明度 300 ms（官方 TRANSITION_LENGTH / 2）', () => {
  assert.equal(SETTINGS_DRAWER_SLIDE_MS, OFFICIAL_TRANSITION_MS)
  assert.equal(SETTINGS_DRAWER_FADE_MS, OFFICIAL_TRANSITION_MS / 2)
})

// 46c：设置面板挂在屏幕层之外（官方 `leftFloatingOverlayContent`，`OsuGame.cs:1147`、`:1227`），尺寸是外层单位，令牌写成 `calc(var(--s1) * N)`。
test('CSS 令牌与官方尺寸逐字一致：app.css 里的侧栏与内容宽度（外层单位 --s1）', () => {
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8')
  assert.match(css, /--settings-sidebar-width:\s*calc\(var\(--s1\) \* 170\);/)
  assert.match(css, /--settings-content-width:\s*calc\(var\(--s1\) \* 400\);/)
  assert.match(css, /--settings-drawer-width:\s*calc\(var\(--settings-sidebar-width\)\s*\+\s*var\(--settings-content-width\)\);/)
  assert.equal(SETTINGS_SIDEBAR_WIDTH, Number(/--settings-sidebar-width:\s*calc\(var\(--s1\) \* (\d+)\)/.exec(css)![1]))
  assert.equal(SETTINGS_CONTENT_WIDTH, Number(/--settings-content-width:\s*calc\(var\(--s1\) \* (\d+)\)/.exec(css)![1]))
})

test('推屏目标：抽屉宽度的 5%（官方 SIDE_OVERLAY_OFFSET_RATIO × SettingsPanel.WIDTH）', () => {
  assert.equal(settingsPushTarget(true), OFFICIAL_WIDTH * OFFICIAL_SIDE_OVERLAY_RATIO)
  assert.equal(settingsPushTarget(false), 0)
})

test('推屏的一步：等于官方公式 target + (current − target) × 0.5^(dt / 100)', () => {
  const target = OFFICIAL_WIDTH * OFFICIAL_SIDE_OVERLAY_RATIO
  for (const [current, dt] of [
    [0, 16.7],
    [5, 33.3],
    [20, 8],
    [target, 16.7],
  ] as const) {
    const expected = target + (current - target) * Math.pow(0.5, dt / OFFICIAL_HALF_LIFE_MS)
    assert.ok(Math.abs(stepSettingsPush(current, target, dt) - expected) < 1e-9, `current=${current} dt=${dt}`)
  }
})

test('推屏的一步：经过一个半衰期，误差减半', () => {
  const target = OFFICIAL_WIDTH * OFFICIAL_SIDE_OVERLAY_RATIO
  const after = stepSettingsPush(0, target, OFFICIAL_HALF_LIFE_MS)
  assert.ok(Math.abs(after - target / 2) < 1e-9)
})

test('推屏：帧间隔为 0 时不动', () => {
  const target = settingsPushTarget(true)
  assert.equal(stepSettingsPush(7, target, 0), 7)
  assert.equal(stepSettingsPush(0, 0, 0), 0)
})

test('推屏：与 dampContinuously 的值一致（同一半衰期）', () => {
  const target = settingsPushTarget(true)
  assert.equal(stepSettingsPush(3, target, 16), dampContinuously(3, target, OFFICIAL_HALF_LIFE_MS, 16))
})

test('推屏：目标为 0 时误差小于 0.2 px 就吸附归零；目标为正时不吸附', () => {
  assert.equal(stepSettingsPush(0.1, 0, 16), 0)
  assert.ok(stepSettingsPush(0.5, 0, 16) > 0)
  assert.ok(stepSettingsPush(0.1, settingsPushTarget(true), 0) > 0)
})
