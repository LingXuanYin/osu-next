// #159：触屏流畅档（见 mobileQuality.ts）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOUCH_DPR_CAP, backgroundVideoAllowed, currentBackgroundVideoAllowed, currentRenderResolution, renderResolution, touchProfileActive } from './mobileQuality.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'

test('设置缺省开（触屏设备默认走流畅档）', () => {
  assert.equal(SETTINGS_SCHEMA.touchPerformanceProfile.default, true)
})

test('像素比上限是 2', () => {
  assert.equal(TOUCH_DPR_CAP, 2)
})

test('触屏 + 开：像素比封顶到 2；不足 2 的原样', () => {
  assert.equal(renderResolution(3, 'touch', true), 2)
  assert.equal(renderResolution(2.75, 'touch', true), 2)
  assert.equal(renderResolution(1.5, 'touch', true), 1.5)
  assert.equal(renderResolution(1, 'touch', true), 1)
})

test('触屏 + 关、或桌面：像素比原样（桌面不变）', () => {
  assert.equal(renderResolution(3, 'touch', false), 3)
  assert.equal(renderResolution(3, 'desktop', true), 3)
  assert.equal(renderResolution(1.25, 'desktop', true), 1.25)
})

test('像素比不是正数时按 1', () => {
  assert.equal(renderResolution(0, 'desktop', true), 1)
  assert.equal(renderResolution(Number.NaN, 'touch', true), 1)
})

test('故事板视频：只有触屏 + 开时不播', () => {
  assert.equal(backgroundVideoAllowed('touch', true), false)
  assert.equal(backgroundVideoAllowed('touch', false), true)
  assert.equal(backgroundVideoAllowed('desktop', true), true)
  assert.equal(touchProfileActive('desktop', true), false)
})

test('Node 里（没有 window）：设备档案是缺省的桌面，读数与设置无关', () => {
  resetSettingsStoreForTest()
  assert.equal(getSetting(SETTINGS_SCHEMA.touchPerformanceProfile), true)
  assert.equal(currentRenderResolution(), 1)
  assert.equal(currentBackgroundVideoAllowed(), true)
  setSetting(SETTINGS_SCHEMA.touchPerformanceProfile, false)
  assert.equal(currentBackgroundVideoAllowed(), true)
  resetSettingsStoreForTest()
})
