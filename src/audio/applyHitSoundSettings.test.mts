// 28b-fix 号：`applyHitSoundSettings` 纯胶水层测试——`SamplePlayer.setAlwaysPlayFirstComboBreak`/
// `setPanLevel` 落到设置（票面第 5 条，此前零调用）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { applyHitSoundSettings, type HitSoundSettingsTarget } from './applyHitSoundSettings.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'

function fakeTarget(): HitSoundSettingsTarget & { comboCalls: boolean[]; panCalls: number[] } {
  const comboCalls: boolean[] = []
  const panCalls: number[] = []
  return {
    comboCalls,
    panCalls,
    setAlwaysPlayFirstComboBreak: (enabled) => comboCalls.push(enabled),
    setPanLevel: (level) => panCalls.push(level),
  }
}

test('applyHitSoundSettings：调用时立即用当前设置值灌一遍（默认值）', () => {
  resetSettingsStoreForTest()
  const target = fakeTarget()

  const unsubscribe = applyHitSoundSettings(target)

  assert.deepEqual(target.comboCalls, [true], '官方 OsuSetting.AlwaysPlayFirstComboBreak 默认 true')
  assert.deepEqual(target.panCalls, [0.2], '官方 OsuSetting.PositionalHitsoundsLevel 默认 0.2')
  unsubscribe()
})

test('applyHitSoundSettings：设置变更后订阅者收到新值', () => {
  resetSettingsStoreForTest()
  const target = fakeTarget()
  const unsubscribe = applyHitSoundSettings(target)

  setSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak, false)
  setSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel, 0.5)

  assert.deepEqual(target.comboCalls, [true, false])
  assert.deepEqual(target.panCalls, [0.2, 0.5])
  unsubscribe()
  resetSettingsStoreForTest()
})

test('applyHitSoundSettings：返回的取消订阅函数生效后，设置变更不再驱动 target', () => {
  resetSettingsStoreForTest()
  const target = fakeTarget()
  const unsubscribe = applyHitSoundSettings(target)
  unsubscribe()

  setSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak, false)
  setSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel, 0.9)

  assert.deepEqual(target.comboCalls, [true], '取消订阅之后不应该再收到任何变更')
  assert.deepEqual(target.panCalls, [0.2])
  resetSettingsStoreForTest()
})

test('applyHitSoundSettings：getSetting 读到的值与灌入 target 的值一致（不是两套独立状态）', () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel, 0.33)
  const target = fakeTarget()
  const unsubscribe = applyHitSoundSettings(target)

  assert.equal(target.panCalls[0], getSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel))
  unsubscribe()
  resetSettingsStoreForTest()
})
