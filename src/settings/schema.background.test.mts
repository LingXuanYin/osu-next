// 37b：故事板与背景设置键的默认值。期望值是官方 `OsuConfigManager.cs` 的字面量（pinned-b11b274d），不从本仓常量推。
//   :128 `SetDefault(OsuSetting.ShowStoryboard, true)`
//   :142 `SetDefault(OsuSetting.DimLevel, 0.7, 0, 1, 0.01)`
//   :143 `SetDefault(OsuSetting.BlurLevel, 0, 0, 1, 0.01)`
//   :144 `SetDefault(OsuSetting.LightenDuringBreaks, true)`
//   :151 `SetDefault(OsuSetting.FadePlayfieldWhenHealthLow, true)`
// 都不在 `CreateTrackedSettings()` 白名单里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'

const { showStoryboard, dimLevel, blurLevel, lightenDuringBreaks, fadePlayfieldWhenHealthLow } = SETTINGS_SCHEMA

test('故事板与背景五个键：默认值照官方 OsuConfigManager', () => {
  assert.equal(showStoryboard.default, true)
  assert.equal(dimLevel.default, 0.7)
  assert.equal(blurLevel.default, 0)
  assert.equal(lightenDuringBreaks.default, true)
  assert.equal(fadePlayfieldWhenHealthLow.default, true)
})

test('五个键都是 screen-local、不弹 OSD（不在官方 CreateTrackedSettings 白名单里）', () => {
  for (const def of [showStoryboard, dimLevel, blurLevel, lightenDuringBreaks, fadePlayfieldWhenHealthLow]) {
    assert.equal(def.bridge, 'screen-local', def.key)
    assert.equal(def.tracked, false, def.key)
    assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key), def.key)
  }
})
