// 38f：globalHandlers.ts 的单测——全局动作的处理函数表（每个动作真做了什么）。
// 官方出处见 `globalHandlers.ts` 头注释。依赖都是注入的假对象；设置走真的设置存储（`resetSettingsStoreForTest` 复位）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { FRAME_SYNC_ORDER, createGlobalHandlers, nextFrameSync, type GlobalHandlerDeps } from './globalHandlers.ts'
import { GLOBAL_ACTION_RULES, resolveDispatchBindings } from './globalActions.ts'
import { createVolumeController, type VolumeBusPort, type VolumeMeterId } from './volumeControl.ts'
import { createOsdChannel } from '../settings/osd.ts'
import { SETTINGS_SCHEMA, type FrameSyncMode } from '../settings/schema.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { chord, globalOverrideKey } from '../settings/keybinds.ts'
import type { JukeboxSnapshot } from './jukebox.ts'

function fakeBus(initial: Record<VolumeMeterId, number> = { effect: 0.6, master: 0.6, music: 0.6, hitsound: 0.6 }) {
  const values = { ...initial }
  const port: VolumeBusPort = { read: (m) => values[m], write: (m, v) => void (values[m] = v) }
  return { values, port }
}

interface FakeJukebox {
  selectionLocked: boolean
  trackControlAllowed: boolean
  playing: boolean
  /** #73：试听占着音频且放回时会接着播。 */
  resumesAfterPreview: boolean
  queueLength: number
  currentIndex: number
  timeMs: number
  calls: string[]
}

function fakeJukebox(over: Partial<FakeJukebox> = {}): FakeJukebox & GlobalHandlerDeps['jukebox'] {
  const state: FakeJukebox = { selectionLocked: false, trackControlAllowed: true, playing: true, resumesAfterPreview: false, queueLength: 3, currentIndex: 1, timeMs: 1000, calls: [], ...over }
  return Object.assign(state, {
    getSnapshot: () => ({ queue: new Array(state.queueLength).fill(null), playing: state.playing, resumesAfterPreview: state.resumesAfterPreview, currentIndex: state.currentIndex }) as unknown as JukeboxSnapshot,
    playedSinceStartMs: () => state.timeMs,
    togglePlayPause: () => void state.calls.push('togglePlayPause'),
    next: () => void state.calls.push('next'),
    prev: () => void state.calls.push('prev'),
  })
}

function harness(over: Partial<GlobalHandlerDeps> = {}) {
  const bus = fakeBus()
  const volume = createVolumeController(bus.port, { setMuted: () => {} })
  const osd = createOsdChannel()
  const jukebox = fakeJukebox()
  const calls: string[] = []
  let clock = 5000
  const deps: GlobalHandlerDeps = {
    volume,
    osd,
    jukebox,
    now: () => clock,
    overrides: () => ({}),
    toolbarShortcutsEnabled: () => true,
    toggleToolbar: () => void calls.push('toggleToolbar'),
    toggleSettings: () => void calls.push('toggleSettings'),
    toggleNotifications: () => void calls.push('toggleNotifications'),
    goHome: () => void calls.push('home'),
    cycleFrameStatistics: () => void calls.push('cycleFrameStatistics'),
    toggleNowPlaying: () => {
      calls.push('toggleNowPlaying')
      return true
    },
    skins: {
      selectRandom: () => void calls.push('skin:random'),
      cycle: (dir) => void calls.push(`skin:cycle:${dir}`),
    },
    ...over,
  }
  return { handlers: createGlobalHandlers(deps), bus, volume, osd, jukebox, calls, tick: (ms: number) => (clock += ms) }
}

test('处理函数表覆盖分发表里的每一个动作，且没有多余的', () => {
  const { handlers } = harness()
  assert.deepEqual(Object.keys(handlers).sort(), GLOBAL_ACTION_RULES.map((r) => r.action).sort())
})

test('音量五个动作：交给音量控制器（键盘，非精确）；增减在浮层隐藏时只出浮层', () => {
  const h = harness()
  assert.equal(h.handlers.increaseVolume!('increaseVolume'), true)
  assert.equal(h.volume.overlay().visible, true)
  assert.equal(h.bus.values.master, 0.6, '首键不改音量')
  assert.equal(h.handlers.increaseVolume!('increaseVolume'), true)
  assert.equal(h.bus.values.master, 0.61)
  assert.equal(h.handlers.nextVolumeMeter!('nextVolumeMeter'), true)
  assert.equal(h.volume.overlay().selected, 'music')
  assert.equal(h.handlers.previousVolumeMeter!('previousVolumeMeter'), true)
  assert.equal(h.volume.overlay().selected, 'master')
  assert.equal(h.handlers.toggleMute!('toggleMute'), true)
  assert.equal(h.volume.muted(), true)
})

test('切条在浮层隐藏时不处理（返回 false，官方 VolumeOverlay.cs:114-125）', () => {
  const h = harness()
  assert.equal(h.handlers.nextVolumeMeter!('nextVolumeMeter'), false)
})

test('toggleFpsDisplay：翻转 FPS 表设置（官方 OsuGame.cs:1611 ToggleVisibility），返回 true', () => {
  resetSettingsStoreForTest()
  const h = harness()
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), false)
  assert.equal(h.handlers.toggleFpsDisplay!('toggleFpsDisplay'), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), true)
  assert.equal(h.handlers.toggleFpsDisplay!('toggleFpsDisplay'), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.fpsMeterEnabled), false)
  resetSettingsStoreForTest()
})

test('toggleGameplayMouseButtons：翻转「游玩中鼠标按键」设置（OsuGame.cs:1624-1627）', () => {
  resetSettingsStoreForTest()
  const h = harness()
  assert.equal(getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay), true)
  assert.equal(h.handlers.toggleGameplayMouseButtons!('toggleGameplayMouseButtons'), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay), false)
  assert.equal(h.handlers.toggleGameplayMouseButtons!('toggleGameplayMouseButtons'), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay), true)
  resetSettingsStoreForTest()
})

test('帧率上限循环：VSync → 2x → 4x → 8x → Unlimited → VSync（Game.cs:398-405，FrameSync.cs:11-26 的枚举顺序）', () => {
  assert.deepEqual(FRAME_SYNC_ORDER, ['vsync', 'limit2x', 'limit4x', 'limit8x', 'unlimited'])
  const walked: FrameSyncMode[] = []
  let mode: FrameSyncMode = 'vsync'
  for (let i = 0; i < 6; i++) {
    mode = nextFrameSync(mode)
    walked.push(mode)
  }
  assert.deepEqual(walked, ['limit2x', 'limit4x', 'limit8x', 'unlimited', 'vsync', 'limit2x'])
})

test('cycleFrameStatistics（Ctrl+F11）：交给注入的帧统计循环，处理了返回 true，不动帧率上限设置', () => {
  resetSettingsStoreForTest()
  const h = harness()
  const frameSyncBefore = getSetting(SETTINGS_SCHEMA.frameSync)
  assert.equal(h.handlers.cycleFrameStatistics!('cycleFrameStatistics'), true)
  assert.deepEqual(h.calls, ['cycleFrameStatistics'])
  assert.equal(getSetting(SETTINGS_SCHEMA.frameSync), frameSyncBefore)
  resetSettingsStoreForTest()
})

test('cycleFrameSync：把帧率上限设置写成下一档', () => {
  resetSettingsStoreForTest()
  const h = harness()
  assert.equal(getSetting(SETTINGS_SCHEMA.frameSync), 'limit2x', '前置：默认 2x')
  assert.equal(h.handlers.cycleFrameSync!('cycleFrameSync'), true)
  assert.equal(getSetting(SETTINGS_SCHEMA.frameSync), 'limit4x')
  setSetting(SETTINGS_SCHEMA.frameSync, 'unlimited')
  h.handlers.cycleFrameSync!('cycleFrameSync')
  assert.equal(getSetting(SETTINGS_SCHEMA.frameSync), 'vsync')
  resetSettingsStoreForTest()
})

test('工具栏四个热键（ToggleToolbar、ToggleSettings、ToggleNotifications、ToggleNowPlaying）：壳层可用时各调各的；游玩中（工具栏收起）一律不处理', () => {
  const h = harness()
  for (const action of ['toggleToolbar', 'toggleSettings', 'toggleNotifications', 'toggleNowPlaying']) {
    assert.equal(h.handlers[action]!(action), true, action)
  }
  assert.deepEqual(h.calls, ['toggleToolbar', 'toggleSettings', 'toggleNotifications', 'toggleNowPlaying'])

  const off = harness({ toolbarShortcutsEnabled: () => false })
  for (const action of ['toggleToolbar', 'toggleSettings', 'toggleNotifications', 'toggleNowPlaying']) {
    assert.equal(off.handlers[action]!(action), false, `${action} 游玩中不处理（Toolbar.cs:301-303 OverlayActivation.Disabled）`)
  }
  assert.deepEqual(off.calls, [])
})

test('118 A-11：Home（Alt+Home）等于点一下工具栏「主菜单」（ToolbarHomeButton.cs:16 Hotkey、ToolbarButton.cs:195-200 TriggerClick）；游玩中不处理', () => {
  const h = harness()
  assert.equal(h.handlers.home?.('home'), true)
  assert.deepEqual(h.calls, ['home'])

  const off = harness({ toolbarShortcutsEnabled: () => false })
  assert.equal(off.handlers.home?.('home'), false, '游玩中 OverlayActivation.Disabled，工具栏不收键')
  assert.deepEqual(off.calls, [])
})

test('118 A-11：Home 在分发表里（general 分类、不处理按键重复、intro 期间不分发），默认绑定 Alt+Home 能解到它', () => {
  const rule = GLOBAL_ACTION_RULES.find((r) => r.action === 'home')
  assert.deepEqual(rule, { action: 'home', category: 'general', allowRepeat: false, needsReady: true })
  assert.deepEqual(resolveDispatchBindings({}).get('home'), [chord('alt', 'home')])
})

test('toggleNowPlaying：工具栏按钮不在（被 Ctrl+T 收起等）时 deps 回 false，键不被吃掉', () => {
  const h = harness({ toggleNowPlaying: () => false })
  assert.equal(h.handlers.toggleNowPlaying!('toggleNowPlaying'), false)
})

test('音乐热键：下一首成功 → 点唱机 next、OSD 弹「音乐播放 / 下一首」带当前快捷键提示', () => {
  const h = harness()
  assert.equal(h.handlers.musicNext!('musicNext'), true)
  assert.deepEqual(h.jukebox.calls, ['next'])
  const shown = h.osd.latest()
  assert.equal(shown?.toast.description, '音乐播放')
  assert.equal(shown?.toast.value, '下一首')
  assert.equal(shown?.toast.shortcut, 'Media Next / F5')
  assert.equal(shown?.shownAtMs, 5000)
})

test('音乐热键：上一首（播过 5 秒是重播）、播放暂停（按切换前的状态选文案）', () => {
  const restart = harness()
  restart.jukebox.timeMs = 6000
  assert.equal(restart.handlers.musicPrev!('musicPrev'), true)
  assert.equal(restart.osd.latest()?.toast.value, '重新播放')
  assert.deepEqual(restart.jukebox.calls, ['prev'])

  const prev = harness()
  assert.equal(prev.handlers.musicPrev!('musicPrev'), true)
  assert.equal(prev.osd.latest()?.toast.value, '上一首')

  const play = harness()
  assert.equal(play.handlers.musicPlay!('musicPlay'), true)
  assert.equal(play.osd.latest()?.toast.value, '暂停', '正在播，按下去是暂停')
  assert.deepEqual(play.jukebox.calls, ['togglePlayPause'])
})

test('音乐热键：选中被锁（结算页）时上一首、下一首不处理、不换曲、不弹提示；播放暂停照常', () => {
  const h = harness()
  h.jukebox.selectionLocked = true
  assert.equal(h.handlers.musicNext!('musicNext'), false)
  assert.equal(h.handlers.musicPrev!('musicPrev'), false)
  assert.deepEqual(h.jukebox.calls, [])
  assert.equal(h.osd.latest(), null)
  assert.equal(h.handlers.musicPlay!('musicPlay'), true)
  assert.deepEqual(h.jukebox.calls, ['togglePlayPause'])
})

test('音乐热键：不允许控制音轨（游玩中）时三个都不处理', () => {
  const h = harness()
  h.jukebox.trackControlAllowed = false
  for (const action of ['musicNext', 'musicPrev', 'musicPlay']) assert.equal(h.handlers[action]!(action), false, action)
  assert.deepEqual(h.jukebox.calls, [])
  assert.equal(h.osd.latest(), null)
})

test('音乐热键：改键之后提示里的快捷键跟着变（提示读当前绑定）', () => {
  const h = harness({ overrides: () => ({ [globalOverrideKey('audioControl', 'musicNext')]: [chord('f8')] }) })
  h.handlers.musicNext!('musicNext')
  assert.match(h.osd.latest()?.toast.shortcut ?? '', /F8/)
})

test('皮肤三键：随机、上一个、下一个各调皮肤库的对应入口（OsuGame.cs:1636-1657），都返回 true；提示条不在这里出（由 currentSkinId 的设置变更提示出）', () => {
  const h = harness()
  assert.equal(h.handlers.randomSkin!('randomSkin'), true)
  assert.equal(h.handlers.nextSkin!('nextSkin'), true)
  assert.equal(h.handlers.previousSkin!('previousSkin'), true)
  assert.deepEqual(h.calls, ['skin:random', 'skin:cycle:1', 'skin:cycle:-1'])
  assert.equal(h.osd.latest(), null)
})

test('#73 试听占着音频时按播放 / 暂停键：提示按放回意图说（意图是接着播，按下去就是暂停）', () => {
  const held = harness()
  held.jukebox.playing = false
  held.jukebox.resumesAfterPreview = true
  assert.equal(held.handlers.musicPlay!('musicPlay'), true)
  assert.equal(held.osd.latest()?.toast.value, '暂停')
  const heldNoIntent = harness()
  heldNoIntent.jukebox.playing = false
  assert.equal(heldNoIntent.handlers.musicPlay!('musicPlay'), true)
  assert.equal(heldNoIntent.osd.latest()?.toast.value, '播放')
})
