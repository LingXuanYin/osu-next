// 38f 第一阶段：osd.ts 的单测（提示条通道的逻辑层 + 启动壳层入口的去重与托盘输出）。
// 时序对照官方 OnScreenDisplay.cs:103-123（500 ms 保持、1500 ms 淡出）；单槽对照 :92-96；按值去重对照
// framework TrackedSetting.cs:37-42（ValueChanged）；快捷键提示对照 OsuConfigManager.cs:258-285。

import test from 'node:test'
import assert from 'node:assert/strict'
import { OSD_FADE_MS, OSD_HOLD_MS, createOsdChannel, describeTrackedSetting, shortcutFor, startTrackedSettingToasts, type OsdToast } from './osd.ts'
import { chord, globalOverrideKey, type GlobalShortcutOverrides } from './keybinds.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from './store.ts'
import { SETTINGS_SCHEMA, type FrameSyncMode } from './schema.ts'
import { getAll, resetNotificationsForTest, subscribe } from '../shell/notifications.ts'

const NO_OVERRIDES: GlobalShortcutOverrides = {}

function toast(value: string): OsdToast {
  return { description: 'X', value, shortcut: '' }
}

test('官方时序：最后一次 show 之后 500 ms 保持、再 1500 ms 淡出，之后隐藏', () => {
  const ch = createOsdChannel()
  assert.equal(ch.phase(1000), 'hidden', '没有提示时隐藏')
  ch.show(toast('a'), 1000)
  assert.equal(ch.phase(1000), 'shown')
  assert.equal(ch.phase(1000 + OSD_HOLD_MS - 1), 'shown')
  assert.equal(ch.phase(1000 + OSD_HOLD_MS), 'fading')
  assert.equal(ch.phase(1000 + OSD_HOLD_MS + OSD_FADE_MS - 1), 'fading')
  assert.equal(ch.phase(1000 + OSD_HOLD_MS + OSD_FADE_MS), 'hidden')
  assert.equal(ch.current(1000 + OSD_HOLD_MS + OSD_FADE_MS), null)
  assert.equal(ch.current(1100)?.value, 'a')
})

test('官方常数：保持 500 ms、淡出 1500 ms（OnScreenDisplay.cs:116-122）', () => {
  assert.equal(OSD_HOLD_MS, 500)
  assert.equal(OSD_FADE_MS, 1500)
})

test('单槽：新的替换旧的，同一时刻只有一条；再次 show 会重新计时', () => {
  const ch = createOsdChannel()
  ch.show(toast('first'), 0)
  ch.show(toast('second'), 100)
  assert.equal(ch.current(200)?.value, 'second')
  ch.show(toast('third'), 2900)
  assert.equal(ch.phase(3000), 'shown', '第三次 show 在 2900，保持到 3400')
  assert.equal(ch.current(3000)?.value, 'third')
})

test('快捷键提示按当前绑定现算：默认 F10，改键后随之变；空绑定为空串', () => {
  assert.equal(shortcutFor(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, NO_OVERRIDES), 'F10')
  assert.equal(shortcutFor(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, NO_OVERRIDES), 'Tab')
  assert.equal(shortcutFor(SETTINGS_SCHEMA.fpsMeterEnabled, NO_OVERRIDES), '', '官方 ToggleFPSDisplay 默认无键')
  const rebound = { [globalOverrideKey('general', 'toggleFpsDisplay')]: [chord('f9')] } as GlobalShortcutOverrides
  assert.equal(shortcutFor(SETTINGS_SCHEMA.fpsMeterEnabled, rebound), 'F9', '改键后提示跟着变')
})

test('HUD 模式的快捷键提示列出两个动作（切换界面、按住显示）', () => {
  assert.equal(shortcutFor(SETTINGS_SCHEMA.hudVisibilityMode, NO_OVERRIDES), '切换界面：Shift+Tab · 按住显示：Control')
})

test('describeTrackedSetting：布尔显示 开/关，枚举显示中文，展示名来自 DISPLAY_NAMES', () => {
  assert.deepEqual(describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, NO_OVERRIDES), { description: 'FPS 表', value: '开', shortcut: '' })
  assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.hudVisibilityMode, 'hideDuringGameplay', NO_OVERRIDES).value, '游玩中隐藏')
  assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, false, NO_OVERRIDES).value, '关')
})

// ---------------------------------------------------------------------------------------------
// 启动壳层入口：按值去重、只对变化出提示、托盘里只有一条
// ---------------------------------------------------------------------------------------------

test('startTrackedSettingToasts：启动不出提示；同值重写不出；不同设置改动只留托盘里的一条（固定 id）', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const emissions: number[] = []
  const unsubscribe = subscribe((items) => emissions.push(items.length))

  const handle = startTrackedSettingToasts()
  assert.equal(getAll().length, 0, '启动时不出提示')

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false) // 与默认值相同：不是变化，不出
  assert.equal(getAll().length, 0, '同值写入不出提示')

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  const first = getAll()
  assert.equal(first.length, 1)
  assert.equal(first[0]!.message, 'FPS 表：开')

  const before = emissions.length
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true) // 同值再写：store 会通知，这里应当被挡掉
  assert.equal(emissions.length, before, '同值再写不产生托盘变化')

  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, false) // 另一个设置改动：替换，不堆叠
  const afterOther = getAll()
  assert.equal(afterOther.length, 1, '不同设置也只留一条')
  assert.equal(afterOther[0]!.id, 'settings-osd')
  assert.equal(afterOther[0]!.message, '游玩中鼠标按键：关')

  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, true)
  assert.equal(getAll().length, 1, '连改两次同一项也只留一条')
  assert.equal(getAll()[0]!.message, '游玩中鼠标按键：开')

  handle.detach()
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false)
  assert.equal(getAll()[0]!.message, '游玩中鼠标按键：开', 'detach 之后不再响应')

  unsubscribe()
  resetNotificationsForTest()
  resetSettingsStoreForTest()
})

test('startTrackedSettingToasts 不改设置本身：读取值仍是 store 里的值', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const handle = startTrackedSettingToasts()
  setSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, false)
  assert.equal(getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled), false)
  handle.detach()
  resetNotificationsForTest()
  resetSettingsStoreForTest()
})

// ---------------------------------------------------------------------------------------------
// 32d 2b：帧率上限的提示文字（2a 审查裁定 3）：名字与档位文字与设置页下拉一致，不泄漏原始枚举值。
// 期望值是字面量，对照设置页下拉（`SettingsScreen.svelte` 的 `settings-frame-limit-select` 的 option 文案）。
// ---------------------------------------------------------------------------------------------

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
      assert.equal(getAll().at(-1)?.message, text, String(value))
    }
  } finally {
    handle.detach()
    resetNotificationsForTest()
  }
})
