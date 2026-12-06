// 32c 第一阶段：浮层门的判断（「要建什么」5）。开着设置、点唱机、通知、右键菜单（43r）时屏幕热键都不响应；全关时响应。

import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { jukeboxSideOverlayClosures, drawerMustCloseFor, hotkeysAllowedFor, keyConsumedByOverlay, markKeyConsumedByOverlay, notificationsProcessingFor, offsetWizardBlockedFor, overlayActivationDisabledFor, isOverlayOpen, resetOverlayGateForTest, screenHotkeysEnabled, setOverlayOpen, type OverlayKind } from './overlayGate.ts'

const ALL_KINDS: readonly OverlayKind[] = ['settings', 'jukebox', 'notifications', 'contextMenu']

beforeEach(() => resetOverlayGateForTest())

test('全关时响应（纯判断与有状态入口一致）', () => {
  assert.equal(hotkeysAllowedFor(new Set()), true)
  assert.equal(screenHotkeysEnabled(), true)
})

test('开着设置、点唱机、通知、右键菜单任何一个时，屏幕热键都不响应', () => {
  for (const kind of ALL_KINDS) {
    assert.equal(hotkeysAllowedFor(new Set([kind])), false, `只开着 ${kind}`)
    setOverlayOpen(kind, true)
    assert.equal(isOverlayOpen(kind), true)
    assert.equal(screenHotkeysEnabled(), false, `有状态入口：${kind} 开着`)
    setOverlayOpen(kind, false)
    assert.equal(screenHotkeysEnabled(), true, `${kind} 关掉之后恢复`)
  }
})

test('多个浮层同时开着：关掉其中一个，只要还有开着的就不响应', () => {
  setOverlayOpen('settings', true)
  setOverlayOpen('jukebox', true)
  setOverlayOpen('settings', false)
  assert.equal(screenHotkeysEnabled(), false)
  setOverlayOpen('jukebox', false)
  assert.equal(screenHotkeysEnabled(), true)
})

test('同一浮层重复打开、重复关闭是幂等的', () => {
  setOverlayOpen('settings', true)
  setOverlayOpen('settings', true)
  setOverlayOpen('settings', false)
  assert.equal(screenHotkeysEnabled(), true)
})

// 游玩中抽屉不能开着（App.svelte 的不变量 effect 读它）。真值表：只有「抽屉开着且在游玩中」才要关。
test('drawerMustCloseFor：只有抽屉开着且壳层浮层被禁用才为真，四种组合逐一核', () => {
  assert.equal(drawerMustCloseFor(true, true), true, '游玩中抽屉开着：必须关')
  assert.equal(drawerMustCloseFor(true, false), false, '选歌页/菜单开着：正常，不关')
  assert.equal(drawerMustCloseFor(false, true), false, '游玩中但抽屉没开：无事')
  assert.equal(drawerMustCloseFor(false, false), false, '全关：无事')
})

// 38h（D391）：通知处理门的开关。官方 `NotificationOverlay.updateProcessingMode()`（`NotificationOverlay.cs:132-146`）看当前屏幕的 `OverlayActivationMode`：
// `Disabled` ⇒ 不处理 Post 并收走 toast。两处会是 `Disabled`：启动屏（Loader、Intro，`StartupScreen.cs:19`）与判定中（`Player.cs:559`，只有 `Playing`，休息与暂停不算）。
test('通知处理门：intro 期间关（StartupScreen.cs:19），主菜单、选歌页、结算页开', () => {
  assert.equal(notificationsProcessingFor({ screenName: 'intro', inGameplay: false, playingState: 'notPlaying' }), false)
  for (const screenName of ['menu', 'select', 'results']) {
    assert.equal(notificationsProcessingFor({ screenName, inGameplay: false, playingState: 'notPlaying' }), true, screenName)
  }
})

test('通知处理门：判定中关，休息、暂停、过渡屏期间开（Player.cs:547-559）', () => {
  assert.equal(notificationsProcessingFor({ screenName: 'play', inGameplay: true, playingState: 'playing' }), false)
  assert.equal(notificationsProcessingFor({ screenName: 'play', inGameplay: true, playingState: 'break' }), true)
  assert.equal(notificationsProcessingFor({ screenName: 'play', inGameplay: true, playingState: 'notPlaying' }), true)
  // 过渡屏（`phase: 'loader'`）时 `inGameplay` 为假：壳层照常可用（`PlayerLoader.cs:59`）。
  assert.equal(notificationsProcessingFor({ screenName: 'play', inGameplay: false, playingState: 'playing' }), true)
})

// 257：官方 `Player.cs:547-559`——只有 `playingState == Playing` 才是 `OverlayActivation.Disabled`，暂停 / 休息 / 失败 / 通过 / 看回放都是 `UserTriggered`，设置抽屉与工具栏快捷键可用。
test('overlayActivationDisabledFor：只有游玩相位里的判定中才禁用', () => {
  assert.equal(overlayActivationDisabledFor(true, 'playing'), true, '判定中：禁用')
  assert.equal(overlayActivationDisabledFor(true, 'break'), false, '暂停 / 休息：可用')
  assert.equal(overlayActivationDisabledFor(true, 'notPlaying'), false, '失败 / 通过 / 回放：可用')
  assert.equal(overlayActivationDisabledFor(false, 'playing'), false, '过渡屏期间（相位不是游玩）：可用（PlayerLoader.cs:59）')
  assert.equal(overlayActivationDisabledFor(false, 'break'), false)
})

test('keyConsumedByOverlay：只认被标记过的那一个事件', () => {
  const a = new Event('keydown')
  const b = new Event('keydown')
  assert.equal(keyConsumedByOverlay(a), false)
  markKeyConsumedByOverlay(a)
  assert.equal(keyConsumedByOverlay(a), true)
  assert.equal(keyConsumedByOverlay(b), false)
})

// 258：偏移向导的可用性。
test('offsetWizardBlockedFor：游玩的时钟停着才放行，不在游玩相位照旧可用', () => {
  for (const s of ['paused', 'resumeGate', 'replayPaused', 'failed'] as const) assert.equal(offsetWizardBlockedFor(true, s), false, s)
  for (const s of ['playing', 'failing', 'resultsPending', 'finished', 'loading', 'restarting'] as const) assert.equal(offsetWizardBlockedFor(true, s), true, s)
  for (const s of ['playing', 'paused', 'loading'] as const) assert.equal(offsetWizardBlockedFor(false, s), false, `非游玩相位 ${s}`)
})

// ppy/osu PR 38604：点唱机加入 singleDisplaySideOverlays（OsuGame.cs:1269）：名单里任何一个打开，其余全部收起。
const NONE = { settings: false, notifications: false, firstRun: false, login: false, jukebox: false }

test('点唱机开着时，设置、通知、首次运行向导、登录任何一个打开都会收起点唱机', () => {
  for (const kind of ['settings', 'notifications', 'firstRun', 'login'] as const) {
    const prev = { ...NONE, jukebox: true }
    const next = { ...prev, [kind]: true }
    assert.deepEqual(jukeboxSideOverlayClosures(prev, next), { closeJukebox: true, closeSettings: false, closeNotifications: false }, kind)
  }
})

test('点唱机打开时，开着的设置与通知被收起；都没开则什么也不收', () => {
  const prev = { ...NONE, settings: true, notifications: true }
  assert.deepEqual(jukeboxSideOverlayClosures(prev, { ...prev, jukebox: true }), { closeJukebox: false, closeSettings: true, closeNotifications: true })
  assert.deepEqual(jukeboxSideOverlayClosures(NONE, { ...NONE, jukebox: true }), { closeJukebox: false, closeSettings: false, closeNotifications: false })
})

test('没有新打开的浮层时不收任何东西（点唱机早就开着，设置继续开着也不收）', () => {
  const state = { ...NONE, jukebox: true, settings: true }
  assert.deepEqual(jukeboxSideOverlayClosures(state, state), { closeJukebox: false, closeSettings: false, closeNotifications: false })
  assert.deepEqual(jukeboxSideOverlayClosures({ ...state, settings: true }, { ...state, settings: false }), { closeJukebox: false, closeSettings: false, closeNotifications: false })
})
