// 50h：菜单视差开关的设置键。期望值是官方 `OsuConfigManager.cs:135` 的字面量（pinned-b11b274d）：
//   `SetDefault(OsuSetting.MenuParallax, true)`；不在 `CreateTrackedSettings()` 白名单里（`:254` 起的列表只有 FPS、鼠标键、排行榜、HUD、Scaling、Skin、UIScale）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'

test('menuParallax：默认开（官方 OsuConfigManager.cs:135）、screen-local、不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.menuParallax
  assert.equal(def.default, true)
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})
