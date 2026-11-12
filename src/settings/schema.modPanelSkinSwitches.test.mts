// 51 R2（P2-44、P2-45）：mod 面板两项、谱面皮肤三开关、成绩榜 Selected Mods 过滤都收进 `SETTINGS_SCHEMA`（spec 313 单一来源）。
// 缺省值是迁移前各自独立存储里的缺省（官方 `OsuConfigManager.cs:46` 的 `BeatmapDetailModsFilter` 默认关；`ModSelectHotkeyStyle` 默认 Sequential、
// `ModSelectTextSearchStartsActive` 默认开；`ComposedSkinSwitches` 三个开关默认开），不在官方 `CreateTrackedSettings()` 白名单里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, TRACKED_SETTING_KEYS } from './schema.ts'
import { DEFAULT_COMPOSED_SKIN_SWITCHES } from '../skin/import/ComposedSkin.ts'

test('三个谱面皮肤开关的设置键：缺省与 ComposedSkin 的缺省开关一致、singleton（驱动 currentSkin）、不弹 OSD', () => {
  const pairs = [
    [SETTINGS_SCHEMA.beatmapSkinsEnabled, DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapSkins],
    [SETTINGS_SCHEMA.beatmapColoursEnabled, DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapColours],
    [SETTINGS_SCHEMA.beatmapHitsoundsEnabled, DEFAULT_COMPOSED_SKIN_SWITCHES.beatmapHitsounds],
  ] as const
  for (const [def, expected] of pairs) {
    assert.equal(def.default, expected, def.key)
    assert.equal(def.bridge, 'singleton', def.key)
    assert.equal(def.tracked, false, def.key)
    assert.ok(!TRACKED_SETTING_KEYS.some((k) => k === def.key), def.key)
  }
})

test('成绩榜 Selected Mods 过滤：缺省关（OsuConfigManager.cs:46）、screen-local、不弹 OSD', () => {
  const def = SETTINGS_SCHEMA.selectedModsFilter
  assert.equal(def.default, false)
  assert.equal(def.bridge, 'screen-local')
  assert.equal(def.tracked, false)
})

test('mod 面板两项：缺省 Sequential / 开（迁移前独立存储里的缺省，官方 OsuConfigManager 同）', () => {
  assert.equal(SETTINGS_SCHEMA.modSelectHotkeyStyle.default, 'sequential')
  assert.equal(SETTINGS_SCHEMA.modSelectTextSearchStartsActive.default, true)
})
