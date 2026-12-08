// #158：「按键计数器样式」（经典 / Flow）。官方没有这一项：官方的 Flow 按键计数器由玩家在皮肤编辑器里加进 HUD（`FlowKeyCounterDisplay.cs:14-58`），
// 本仓没有皮肤编辑器，用这一项代替（PRODUCT.md 登记的偏离）。缺省经典（与官方默认 HUD 一致）；不弹 OSD（不在 `CreateTrackedSettings()` 白名单里）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from './store.ts'

test('keyCounterStyle：缺省经典、screen-local、不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.keyCounterStyle
  assert.equal(def.default, 'classic')
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})

test('keyCounterStyle：写入后读回，重置后回到缺省', (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  setSetting(SETTINGS_SCHEMA.keyCounterStyle, 'flow')
  assert.equal(getSetting(SETTINGS_SCHEMA.keyCounterStyle), 'flow')
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.keyCounterStyle), 'classic')
})
