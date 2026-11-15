// 69：「命中光效」开关的设置键。期望值是官方 `OsuConfigManager.cs:146` 的字面量（pinned-b11b274d）：
//   `SetDefault(OsuSetting.HitLighting, true)`；不在 `CreateTrackedSettings()` 白名单里（`:254` 起的列表只有 FPS、鼠标键、排行榜、HUD、Scaling、Skin、UIScale）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from './store.ts'

test('hitLighting：默认开（官方 OsuConfigManager.cs:146）、screen-local、不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.hitLighting
  assert.equal(def.default, true)
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})

test('hitLighting：写入后读回，重置后回到缺省', (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  assert.equal(getSetting(SETTINGS_SCHEMA.hitLighting), true)
  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  assert.equal(getSetting(SETTINGS_SCHEMA.hitLighting), false)
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.hitLighting), true)
})
