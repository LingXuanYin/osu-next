// 32f：数值设置的精度只在设置定义里声明一处（票面裁定 5；恢复默认按钮判定「等于缺省」读它）。
// 期望值是官方 `SetDefault` 的第五个参数（pinned-b11b274d / pinned-framework-2026.629.0）：
//   音量三项  FrameworkConfigManager.cs:36-38      0.01
//   VolumeInactive                OsuConfigManager.cs:103    0.01
//   HitsoundVolume                OsuConfigManager.cs:106（latest-20261126）  默认 0.6、0..1、0.01
//   AudioOffset                   OsuConfigManager.cs:109    1
//   MenuCursorSize / GameplayCursorSize   :114 / :115       0.01
//   MenuParallaxScale             :141（latest-20261126）    默认 1、0..2、0.1
//   PositionalHitsoundsLevel      :141                      0.01
//   DimLevel / BlurLevel          :142 / :143               0.01
//   UIHoldActivationDelay         :191                      50
//   ComboColourNormalisationAmount :218                     0.01
//   DisplayStarsMinimum / Maximum :49 / :50                 0.1
//   ManiaRulesetSetting.ScrollSpeed  ManiaRulesetConfigManager.cs:24   0.1
//   ReplayAnalysisDisplayLength   ReplayAnalysisSettings.cs:29-36（BindableInt，Precision = 200）   200

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, type SettingKey } from './schema.ts'

const OFFICIAL_PRECISION: Partial<Record<SettingKey, number>> = {
  volumeMaster: 0.01,
  volumeMusic: 0.01,
  volumeEffect: 0.01,
  volumeHitsound: 0.01,
  volumeInactive: 0.01,
  audioOffsetMs: 1,
  menuCursorSize: 0.01,
  gameplayCursorSize: 0.01,
  menuParallaxScale: 0.1,
  hitSoundPositionalLevel: 0.01,
  dimLevel: 0.01,
  blurLevel: 0.01,
  uiHoldActivationDelay: 50,
  comboColourNormalisation: 0.01,
  songSelectStarMin: 0.1,
  songSelectStarMax: 0.1,
  maniaScrollSpeed: 0.1,
  replayAnalysisDisplayLength: 200,
  // #87 漫游缓存上限：官方没有这一项（漫游是本仓自己的功能），精度 1 = 整数集合数。
  roamCacheLimit: 1,
}

test('每个数值设置都声明了官方的精度', () => {
  for (const [key, expected] of Object.entries(OFFICIAL_PRECISION) as Array<[SettingKey, number]>) {
    assert.equal((SETTINGS_SCHEMA[key] as { precision?: number }).precision, expected, key)
  }
})

test('数值设置都在上面的表里：新增数值设置时必须同时给出官方精度', () => {
  const numeric = (Object.keys(SETTINGS_SCHEMA) as SettingKey[]).filter((k) => typeof SETTINGS_SCHEMA[k].default === 'number')
  assert.deepEqual([...numeric].sort(), (Object.keys(OFFICIAL_PRECISION) as SettingKey[]).sort())
})

test('打击音音量：默认 0.6（官方 OsuConfigManager.cs:106，latest-20261126）', () => {
  assert.equal(SETTINGS_SCHEMA.volumeHitsound.default, 0.6)
})

test('非数值设置不带精度', () => {
  for (const key of Object.keys(SETTINGS_SCHEMA) as SettingKey[]) {
    if (typeof SETTINGS_SCHEMA[key].default === 'number') continue
    assert.equal((SETTINGS_SCHEMA[key] as { precision?: number }).precision, undefined, key)
  }
})
