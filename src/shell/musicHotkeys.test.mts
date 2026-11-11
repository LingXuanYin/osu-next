// 38f 第一阶段：musicHotkeys.ts 的单测。锁的来源是 jukebox.ts（选中锁、允许控制音轨），这里只测读锁之后的判断。
// 期望值对照官方 MusicKeyBindingHandler.cs:34-73 与 MusicController.cs:39（restart_cutoff_point = 5000）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { MUSIC_TOAST_TEXT, MUSIC_TOAST_TITLE, RESTART_CUTOFF_MS, musicOutcome, type MusicAction, type MusicLocks, type MusicSnapshot } from './musicHotkeys.ts'
import { t } from '../i18n/index.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

const OPEN: MusicLocks = { selectionLocked: false, trackControlAllowed: true }
const SELECTION_LOCKED: MusicLocks = { selectionLocked: true, trackControlAllowed: true }
const TRACK_LOCKED: MusicLocks = { selectionLocked: false, trackControlAllowed: false }
const BOTH_LOCKED: MusicLocks = { selectionLocked: true, trackControlAllowed: false }

const MIDDLE: MusicSnapshot = { playing: false, queueLength: 3, currentIndex: 1, currentTimeMs: 1000 }
const ACTIONS: readonly MusicAction[] = ['musicPlay', 'musicNext', 'musicPrev']

const NOT_HANDLED = { handled: false, toast: null }

test('官方常数：重播截止 5000 ms（MusicController.cs:39）', () => {
  assert.equal(RESTART_CUTOFF_MS, 5000)
})

test('按键重复：三个动作都不处理，也不弹提示（MusicKeyBindingHandler.cs:34-35）', () => {
  for (const action of ACTIONS) {
    assert.deepEqual(musicOutcome(action, true, OPEN, MIDDLE), NOT_HANDLED, action)
  }
})

test('允许控制音轨为假：三个动作都不处理（官方 AllowTrackControl 检查先于动作分支）', () => {
  for (const action of ACTIONS) {
    assert.deepEqual(musicOutcome(action, false, TRACK_LOCKED, MIDDLE), NOT_HANDLED, action)
  }
})

test('播放暂停：按切换前的状态弹文案；选中锁不挡它（官方 TogglePause 只看 AllowTrackControl）', () => {
  assert.deepEqual(musicOutcome('musicPlay', false, OPEN, { ...MIDDLE, playing: true }), { handled: true, toast: 'pause' })
  assert.deepEqual(musicOutcome('musicPlay', false, OPEN, { ...MIDDLE, playing: false }), { handled: true, toast: 'play' })
  assert.deepEqual(musicOutcome('musicPlay', false, SELECTION_LOCKED, { ...MIDDLE, playing: false }), { handled: true, toast: 'play' })
})

test('下一首：选中锁挡一次（不消费键、不弹）；未锁且队列非空时弹「下一首」', () => {
  assert.deepEqual(musicOutcome('musicNext', false, SELECTION_LOCKED, MIDDLE), NOT_HANDLED, '选中被锁')
  assert.deepEqual(musicOutcome('musicNext', false, OPEN, MIDDLE), { handled: true, toast: 'next' })
})

test('下一首：队列为空时消费键，但不弹（官方 onSuccess 只在成功时调）', () => {
  assert.deepEqual(musicOutcome('musicNext', false, OPEN, { ...MIDDLE, queueLength: 0 }), { handled: true, toast: null })
})

test('上一首：选中锁挡一次；播放超过截止时长是「重新播放」，否则是「上一首」', () => {
  assert.deepEqual(musicOutcome('musicPrev', false, SELECTION_LOCKED, MIDDLE), NOT_HANDLED, '选中被锁')
  assert.deepEqual(musicOutcome('musicPrev', false, OPEN, { ...MIDDLE, currentTimeMs: RESTART_CUTOFF_MS }), { handled: true, toast: 'restart' }, '恰好到截止时长算重播')
  assert.deepEqual(musicOutcome('musicPrev', false, OPEN, { ...MIDDLE, currentTimeMs: RESTART_CUTOFF_MS - 1 }), { handled: true, toast: 'prev' })
})

test('上一首：没有当前曲目时不会走重播分支（官方 #element 不存在）', () => {
  const idle = { ...MIDDLE, currentIndex: -1, currentTimeMs: 99999 }
  assert.deepEqual(musicOutcome('musicPrev', false, OPEN, idle), { handled: true, toast: 'prev' })
  assert.deepEqual(musicOutcome('musicPrev', false, OPEN, { ...idle, queueLength: 0 }), { handled: true, toast: null })
})

test('两把锁各挡一次：选中锁只挡换曲（上一首、下一首），不挡播放暂停；允许控制音轨三个都挡', () => {
  assert.equal(musicOutcome('musicPlay', false, SELECTION_LOCKED, MIDDLE).handled, true)
  assert.equal(musicOutcome('musicNext', false, SELECTION_LOCKED, MIDDLE).handled, false)
  assert.equal(musicOutcome('musicPrev', false, SELECTION_LOCKED, MIDDLE).handled, false)
  for (const action of ACTIONS) {
    assert.equal(musicOutcome(action, false, BOTH_LOCKED, MIDDLE).handled, false, `${action} 双锁`)
  }
})

test('提示文案齐全（值文案；标题在 MUSIC_TOAST_TITLE），随界面语言取词', () => {
  assert.deepEqual(Object.keys(MUSIC_TOAST_TEXT).sort(), ['next', 'pause', 'play', 'prev', 'restart'])
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.language, 'zh')
  assert.equal(t(MUSIC_TOAST_TEXT.restart), '重新播放')
  assert.equal(t(MUSIC_TOAST_TITLE), '音乐播放')
  setSetting(SETTINGS_SCHEMA.language, 'en')
  assert.equal(t(MUSIC_TOAST_TEXT.restart), 'Restart track') // 官方 ToastStrings.RestartTrack
  assert.equal(t(MUSIC_TOAST_TITLE), 'Music Playback') // 官方 ToastStrings.MusicPlayback
  resetSettingsStoreForTest()
})
