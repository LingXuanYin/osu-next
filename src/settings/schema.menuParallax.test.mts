// #10 A12：视差由开关变成 0–2 的滑条。期望值是官方 latest-20261126 的字面量：
//   `OsuConfigManager.cs:141`  SetDefault(OsuSetting.MenuParallaxScale, 1.0f, 0.0f, 2.0f, 0.1f)（缺省 1、范围 0–2、步长 0.1）
//   `OsuConfigManager.cs:139`  旧的 MenuParallax 仍 SetDefault(…, true)，但标 [Obsolete]，只为迁移存在（`OsuGame.cs:1405-1406`）
//   迁移：`MenuParallaxScale = MenuParallax ? 1 : 0`。
// 都不在 `CreateTrackedSettings()` 白名单里，不弹 OSD。迁移本身（开机读 KV 时的一次性转换）见 `store.test.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MENU_PARALLAX_SCALE_MAX, MENU_PARALLAX_SCALE_MIN, SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'

test('menuParallaxScale：缺省 1、精度 0.1、范围 0–2、screen-local、不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.menuParallaxScale
  assert.equal(def.default, 1)
  assert.equal(def.precision, 0.1)
  assert.equal(MENU_PARALLAX_SCALE_MIN, 0)
  assert.equal(MENU_PARALLAX_SCALE_MAX, 2)
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})

test('menuParallax（旧开关）只剩迁移用：缺省仍是开（官方 OsuConfigManager.cs:139），不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.menuParallax
  assert.equal(def.default, true)
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})
