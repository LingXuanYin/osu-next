// 09b：全局音频偏移键。期望值是官方 `OsuConfigManager.cs:109` 的字面量（pinned-b11b274d）：
//   `SetDefault(OsuSetting.AudioOffset, 0, -500.0, 500.0, 1)`。不在 `CreateTrackedSettings()` 白名单里（`:254` 起的列表）。
// 范围与步进的常量在 `offset/offsetMath.ts`（有自己的单测），这里只钉键本身。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'

test('audioOffsetMs：默认 0（官方符号：正值 = 物件提前出现），screen-local，不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.audioOffsetMs
  assert.equal(def.default, 0)
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
  assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key))
})
