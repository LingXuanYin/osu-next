// 33 段 C：mods 区文案（预设右键菜单、变速热键提示）随界面语言走。zh 的原样由各自既有单测守着
// （`modPresets.test.mts`、`modSpeedHotkey.test.mts`）。
// 英文照官方：预设菜单「Edit」「Delete」（`CommonStrings.MenuBarEdit`、`WebCommonStrings.ButtonsDelete`）；变速提示 `ToastStrings.SpeedChangedTo`「Speed changed to {0:N2}x」、
// 标题 `ModSelectOverlayStrings.ModCustomisation`「Mod Customisation」。期望值是本文件自己写的字面量。

import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESET_MENU_ENTRIES } from './modPresets.ts'
import { speedChangeToastText } from './modSpeedHotkey.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'

function inLanguage<T>(language: 'en' | 'ja' | 'ko', body: () => T): T {
  try {
    setSetting(SETTINGS_SCHEMA.language, language)
    return body()
  } finally {
    resetSettingsStoreForTest()
  }
}

const labelsOf = (): string[] => PRESET_MENU_ENTRIES.map((entry) => (entry.kind === 'item' ? entry.label : ''))

test('预设右键菜单：编辑 / 删除的文字随语言走（getter 每次现取）', () => {
  assert.deepEqual(labelsOf(), ['编辑', '删除'])
  inLanguage('en', () => assert.deepEqual(labelsOf(), ['Edit', 'Delete']))
  inLanguage('ja', () => assert.deepEqual(labelsOf(), ['編集', '削除']))
  inLanguage('ko', () => assert.deepEqual(labelsOf(), ['편집', '삭제']))
  assert.deepEqual(labelsOf(), ['编辑', '删除'], '复位之后回到 zh')
})

test('变速热键提示：英文照官方 Speed changed to {0:N2}x，带两个热键；ja / ko 是译文', () => {
  inLanguage('en', () => assert.equal(speedChangeToastText(1.05, 'Control+Arrowup', 'Control+Arrowdown'), 'Mod Customisation: Speed changed to 1.05x (Control+Arrowup / Control+Arrowdown)'))
  inLanguage('ja', () => assert.equal(speedChangeToastText(1, 'Control+Arrowup', 'Control+Arrowdown'), 'Mod カスタマイズ：速度を 1.00x に変更（Control+Arrowup / Control+Arrowdown）'))
  inLanguage('ko', () => assert.equal(speedChangeToastText(0.95, 'Control+Arrowup', 'Control+Arrowdown'), '모드 사용자 지정: 속도를 0.95x로 변경(Control+Arrowup / Control+Arrowdown)'))
})
