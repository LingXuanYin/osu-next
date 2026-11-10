// 32d 2b：设置变更提示（`osd.ts`）里「帧率上限」的文字（2a 审查裁定 3）：名字与档位文字与设置页下拉一致，不泄漏原始枚举值。
// 期望值是字面量，对照设置页下拉（`SettingsScreen.svelte` 的 `settings-frame-limit-select` 的 option 文案）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA, type FrameSyncMode } from './schema.ts'
import { resetSettingsStoreForTest, setSetting } from './store.ts'
import { startTrackedSettingToasts } from './osd.ts'
import { getAll, resetNotificationsForTest } from '../shell/notifications.ts'

const lastToast = (): string | undefined => getAll().at(-1)?.message

test('帧率上限变更的提示：「帧率上限：<与下拉一致的档位文字>」，五档逐档核对', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const handle = startTrackedSettingToasts()
  try {
    const expected: Array<[FrameSyncMode, string]> = [
      ['vsync', '帧率上限：垂直同步'],
      ['limit4x', '帧率上限：4 倍刷新率'],
      ['limit8x', '帧率上限：8 倍刷新率'],
      ['unlimited', '帧率上限：基本不限制'],
      ['limit2x', '帧率上限：2 倍刷新率'],
    ]
    for (const [value, text] of expected) {
      setSetting(SETTINGS_SCHEMA.frameSync, value)
      assert.equal(lastToast(), text, String(value))
    }
  } finally {
    handle.detach()
    resetNotificationsForTest()
  }
})
