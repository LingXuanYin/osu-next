// 33 段 C：设置变更提示条（`osd.ts`）的文案随界面语言走（zh 的原样由 `osd.test.mts` 守着）。
// 期望值是本文件自己写的字面量：英文照官方（`OsuConfigManager.CreateTrackedSettings` 里的 `GlobalActionKeyBindingStrings`、
// `CommonStrings.Enabled.ToLower()`、framework `FrameSync` 的 Description 等），ja / ko 是本仓自译。

import test from 'node:test'
import assert from 'node:assert/strict'
import { describeTrackedSetting } from './osd.ts'
import { SETTINGS_SCHEMA } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'

function inLanguage<T>(language: 'en' | 'ja' | 'ko', body: () => T): T {
  try {
    setSetting(SETTINGS_SCHEMA.language, language)
    return body()
  } finally {
    resetSettingsStoreForTest()
  }
}

test('英文：设置名、布尔值与枚举值照官方（Toggle FPS counter / enabled / disabled / Hide during gameplay / 2x refresh rate）', () => {
  inLanguage('en', () => {
    const fps = describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, {})
    assert.equal(fps.description, 'Toggle FPS counter')
    assert.equal(fps.value, 'enabled')
    assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, false, {}).value, 'disabled')
    assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, true, {}).description, 'Toggle gameplay mouse buttons')
    const hud = describeTrackedSetting(SETTINGS_SCHEMA.hudVisibilityMode, 'hideDuringGameplay', {})
    assert.equal(hud.description, 'HUD overlay visibility mode')
    assert.equal(hud.value, 'Hide during gameplay')
    assert.match(hud.shortcut, /^Toggle interface: .+ · Hold to show: .+$/)
    const frame = describeTrackedSetting(SETTINGS_SCHEMA.frameSync, 'limit2x', {})
    assert.equal(frame.description, 'Frame limiter')
    assert.equal(frame.value, '2x refresh rate')
    assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.volumeMaster, 0.5, {}).description, 'Master volume')
  })
})

test('日文、韩文：设置名与值是译文，不含另一种语言的文字', () => {
  inLanguage('ja', () => {
    const fps = describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, {})
    assert.equal(fps.description, 'FPS カウンターの切り替え')
    assert.equal(fps.value, '有効')
    assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.frameSync, 'unlimited', {}).value, '実質無制限')
  })
  inLanguage('ko', () => {
    const fps = describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, {})
    assert.equal(fps.description, 'FPS 카운터 전환')
    assert.equal(fps.value, '사용')
    assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.frameSync, 'unlimited', {}).value, '사실상 무제한')
  })
})
