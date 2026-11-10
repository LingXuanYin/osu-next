// 38f：osd.ts 的单测（提示条通道的逻辑层 + 启动壳层入口的去重与替换）。
// 时序对照官方 OnScreenDisplay.cs:103-123（500 ms 保持、1500 ms 淡出）；单槽对照 :92-96；按值去重对照
// framework TrackedSetting.cs:37-42（ValueChanged）；快捷键提示对照 OsuConfigManager.cs:258-285；
// 灯对照 TrackedSettingToast.cs:66-77（bool 一个灯、enum 每个值一个灯）。
// 38f 第二阶段（审查裁定 6）：提示走独立的 OSD 通道，不进通知托盘；32d 的帧率上限用例改读通道。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OSD_FADE_MS,
  OSD_HOLD_MS,
  createOsdChannel,
  describeMusicToast,
  describeTrackedSetting,
  shortcutFor,
  startTrackedSettingToasts,
  type OsdToast,
} from './osd.ts'
import { chord, globalOverrideKey, type GlobalShortcutOverrides } from './keybinds.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from './store.ts'
import { SETTINGS_SCHEMA, type FrameSyncMode } from './schema.ts'
import { getAll, resetNotificationsForTest } from '../shell/notifications.ts'

const NO_OVERRIDES: GlobalShortcutOverrides = {}

function toast(value: string): OsdToast {
  return { description: 'X', value, shortcut: '', lights: [] }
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

test('latest：每次 show 序号加一、记下时刻；订阅者每次 show 都收到通知，取消订阅后不再收', () => {
  const ch = createOsdChannel()
  assert.equal(ch.latest(), null)
  let n = 0
  const unsubscribe = ch.subscribe(() => n++)
  ch.show(toast('a'), 10)
  ch.show(toast('b'), 20)
  assert.equal(n, 2)
  const latest = ch.latest()
  assert.equal(latest?.toast.value, 'b')
  assert.equal(latest?.shownAtMs, 20)
  assert.equal(latest?.seq, 2, '序号是第几次 show，界面用它在「同一条再显示」时重启动画')
  unsubscribe()
  ch.show(toast('c'), 30)
  assert.equal(n, 2)
})

test('快捷键提示按当前绑定现算：默认 F10，改键后随之变；空绑定为空串', () => {
  assert.equal(shortcutFor(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, NO_OVERRIDES), 'F10')
  assert.equal(shortcutFor(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, NO_OVERRIDES), 'Tab')
  assert.equal(shortcutFor(SETTINGS_SCHEMA.fpsMeterEnabled, NO_OVERRIDES), '', '官方 ToggleFPSDisplay 默认无键')
  const rebound = { [globalOverrideKey('general', 'toggleFpsDisplay')]: [chord('f9')] } as GlobalShortcutOverrides
  assert.equal(shortcutFor(SETTINGS_SCHEMA.fpsMeterEnabled, rebound), 'F9', '改键后提示跟着变')
})

test('帧率上限的快捷键提示是固定的 Ctrl+F7（框架 FrameworkConfigManager.cs:62 的 shortcut，框架热键不可改）', () => {
  assert.equal(shortcutFor(SETTINGS_SCHEMA.frameSync, NO_OVERRIDES), 'Ctrl+F7')
})

test('HUD 模式的快捷键提示列出两个动作（切换界面、按住显示）', () => {
  assert.equal(shortcutFor(SETTINGS_SCHEMA.hudVisibilityMode, NO_OVERRIDES), '切换界面：Shift+Tab · 按住显示：Control')
})

test('describeTrackedSetting：布尔显示 开/关，枚举显示中文，展示名来自 DISPLAY_NAMES', () => {
  const fps = describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, NO_OVERRIDES)
  assert.deepEqual({ ...fps, lights: undefined }, { description: 'FPS 表', value: '开', shortcut: '', lights: undefined })
  assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.hudVisibilityMode, 'hideDuringGameplay', NO_OVERRIDES).value, '游玩中隐藏')
  assert.equal(describeTrackedSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, false, NO_OVERRIDES).value, '关')
})

test('灯：bool 一个灯、亮 = 真；enum 每个值一个灯、只亮当前值（TrackedSettingToast.cs:66-77）', () => {
  assert.deepEqual(describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true, NO_OVERRIDES).lights, [true])
  assert.deepEqual(describeTrackedSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false, NO_OVERRIDES).lights, [false])
  assert.deepEqual(describeTrackedSetting(SETTINGS_SCHEMA.hudVisibilityMode, 'hideDuringGameplay', NO_OVERRIDES).lights, [false, true, false])
  assert.deepEqual(describeTrackedSetting(SETTINGS_SCHEMA.frameSync, 'limit4x', NO_OVERRIDES).lights, [false, false, true, false, false], '五档按官方枚举顺序')
})

test('音乐热键的提示：标题「音乐播放」、值按动作与结果、快捷键提示 = 该动作的全部绑定；没有灯', () => {
  const next = describeMusicToast('musicNext', 'next', NO_OVERRIDES)
  assert.equal(next.description, '音乐播放')
  assert.equal(next.value, '下一首')
  assert.equal(next.shortcut, 'Mediatracknext / F5')
  assert.deepEqual(next.lights, [])
  const rebound = { [globalOverrideKey('audioControl', 'musicNext')]: [chord('f8')] } as GlobalShortcutOverrides
  assert.equal(describeMusicToast('musicNext', 'next', rebound).shortcut, 'F8 / F5', '改键后提示跟着变（改的是第一个槽，第二个槽仍是 F5）')
  assert.equal(describeMusicToast('musicPlay', 'pause', NO_OVERRIDES).value, '暂停')
  assert.equal(describeMusicToast('musicPrev', 'restart', NO_OVERRIDES).value, '重新播放')
})

// ---------------------------------------------------------------------------------------------
// 启动壳层入口：按值去重、只对变化出提示、新替旧、不进通知托盘
// ---------------------------------------------------------------------------------------------

test('startTrackedSettingToasts：启动不出提示；同值重写不出；换一个设置也是替换；连改同一项只留最新；不进托盘', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const channel = createOsdChannel()
  let clock = 1000
  const handle = startTrackedSettingToasts({ channel, now: () => clock })
  assert.equal(channel.latest(), null, '启动时不出提示')

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false) // 与默认值相同：不是变化，不出
  assert.equal(channel.latest(), null, '同值写入不出提示')

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
  assert.equal(channel.latest()?.seq, 1)
  assert.equal(channel.latest()?.toast.description, 'FPS 表')
  assert.equal(channel.latest()?.toast.value, '开')

  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true) // 同值再写：store 会通知，这里应当被挡掉
  assert.equal(channel.latest()?.seq, 1, '同值再写不产生新提示')

  clock = 1200
  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, false) // 另一个设置改动：替换，不堆叠
  assert.equal(channel.latest()?.seq, 2)
  assert.equal(channel.latest()?.toast.description, '游玩中鼠标按键')
  assert.equal(channel.latest()?.toast.value, '关')
  assert.equal(channel.latest()?.shownAtMs, 1200)
  assert.equal(channel.current(1300)?.description, '游玩中鼠标按键', '同一时刻只有这一条')

  setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, true)
  assert.equal(channel.latest()?.toast.value, '开', '连改两次同一项，最新的替换旧的')

  assert.equal(getAll().length, 0, '设置变更提示不进通知托盘')

  handle.detach()
  setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, false)
  assert.equal(channel.latest()?.toast.description, '游玩中鼠标按键', 'detach 之后不再响应')

  resetNotificationsForTest()
  resetSettingsStoreForTest()
})

test('startTrackedSettingToasts 不改设置本身：读取值仍是 store 里的值', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const handle = startTrackedSettingToasts({ channel: createOsdChannel(), now: () => 0 })
  setSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, false)
  assert.equal(getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled), false)
  handle.detach()
  resetNotificationsForTest()
  resetSettingsStoreForTest()
})

// ---------------------------------------------------------------------------------------------
// 39l：当前皮肤（官方 `OsuSetting.Skin` 在 CreateTrackedSettings 里，OsuConfigManager.cs:292-306）：标题「皮肤」，值是皮肤名，
// 额外一行「随机皮肤：<随机键位>」（无论切的是哪个动作，额外行都写随机的键位，:300-305），没有灯。
// 设置里存的是皮肤 id，名字由调用方（皮肤库）经 valueLabel 查。
// ---------------------------------------------------------------------------------------------

test('当前皮肤的提示：标题「皮肤」、值是 valueLabel 查出的名字、额外行「随机皮肤：Ctrl+Shift+R」、没有灯', () => {
  assert.equal(SETTINGS_SCHEMA.currentSkinId.tracked, true, '官方 Skin 在追踪白名单里')
  const names: Record<string, string> = { 'id-1': '示例皮肤 A' }
  const toast = describeTrackedSetting(SETTINGS_SCHEMA.currentSkinId, 'id-1', NO_OVERRIDES, (def, value) => (def === SETTINGS_SCHEMA.currentSkinId ? names[String(value)] : undefined))
  assert.deepEqual(toast, { description: '皮肤', value: '示例皮肤 A', shortcut: '随机皮肤：Control+Shift+R', lights: [] })
})

test('当前皮肤的提示：额外行读随机键位的当前绑定（改键后跟着变，不是改了哪个动作就写哪个动作）', () => {
  const rebound = { [globalOverrideKey('general', 'randomSkin')]: [chord('control', 'shift', 'u')] } as GlobalShortcutOverrides
  assert.equal(shortcutFor(SETTINGS_SCHEMA.currentSkinId, rebound), '随机皮肤：Control+Shift+U')
  const unbound = { [globalOverrideKey('general', 'randomSkin')]: [null] } as GlobalShortcutOverrides
  assert.equal(shortcutFor(SETTINGS_SCHEMA.currentSkinId, unbound), '', '随机键被清空：没有额外行')
})

test('startTrackedSettingToasts：当前皮肤变更出提示，值经 valueLabel 查名；同值再写不出；启动不出', () => {
  resetSettingsStoreForTest()
  const channel = createOsdChannel()
  const handle = startTrackedSettingToasts({ channel, now: () => 7, valueLabel: (def, value) => (def === SETTINGS_SCHEMA.currentSkinId ? `名字:${String(value)}` : undefined) })
  try {
    assert.equal(channel.latest(), null)
    setSetting(SETTINGS_SCHEMA.currentSkinId, 'abc')
    assert.equal(channel.latest()?.toast.description, '皮肤')
    assert.equal(channel.latest()?.toast.value, '名字:abc')
    setSetting(SETTINGS_SCHEMA.currentSkinId, 'abc')
    assert.equal(channel.latest()?.seq, 1, '同值再写不产生新提示')
    // 其它设置不受 valueLabel 影响
    setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, true)
    assert.equal(channel.latest()?.toast.value, '开')
  } finally {
    handle.detach()
    resetSettingsStoreForTest()
  }
})

// ---------------------------------------------------------------------------------------------
// 32d 2b：帧率上限的提示文字（2a 审查裁定 3）：名字与档位文字与设置页下拉一致，不泄漏原始枚举值。
// 期望值是字面量，对照设置页下拉（`SettingsScreen.svelte` 的 `settings-frame-limit-select` 的 option 文案）。
// ---------------------------------------------------------------------------------------------

test('帧率上限变更的提示：「帧率上限」+「与下拉一致的档位文字」，五档逐档核对', () => {
  resetSettingsStoreForTest()
  resetNotificationsForTest()
  const channel = createOsdChannel()
  const handle = startTrackedSettingToasts({ channel, now: () => 0 })
  try {
    const expected: Array<[FrameSyncMode, string]> = [
      ['vsync', '垂直同步'],
      ['limit4x', '4 倍刷新率'],
      ['limit8x', '8 倍刷新率'],
      ['unlimited', '基本不限制'],
      ['limit2x', '2 倍刷新率'],
    ]
    for (const [value, text] of expected) {
      setSetting(SETTINGS_SCHEMA.frameSync, value)
      assert.equal(channel.latest()?.toast.description, '帧率上限', String(value))
      assert.equal(channel.latest()?.toast.value, text, String(value))
    }
  } finally {
    handle.detach()
    resetNotificationsForTest()
  }
})
