// 32b 号票：`audioSettingsBridge.ts` 的机制正确性测试——不触碰真实 `AudioContext`（`AudioManager.
// setVolumes` 在 `#context` 尚未创建时只更新内部状态并通知订阅者，见 `AudioManager.ts`
// `#applyVolumes()` 头部的 `if (!ctx) return`），用 `audioManager.subscribe()` 抓真实发出的音量
// 快照断言，而不是断某个 class/testid 在不在（CLAUDE.md"弱断言放过真 bug"）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  startAudioSettingsBridge,
  computeEffectiveMaster,
  focusFadeValueAt,
  FOCUS_LOST_FADE_MS,
  FOCUS_GAIN_FADE_MS,
  isOutputMuted,
  setOutputMuted,
} from './audioSettingsBridge.ts'
import { audioManager } from './AudioManager.ts'
import { getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

// `document`/`window` 在 node --test 下不存在——`audioSettingsBridge.ts` 已经用
// `typeof document === 'undefined'` 兜底成"恒 active"，这里显式核对这条兜底路径本身可用。
test('computeEffectiveMaster：active 时目标值就是设置值本身', () => {
  assert.equal(computeEffectiveMaster(0.6, 0.25, true), 0.6)
})

test('computeEffectiveMaster：失焦时目标值是 master*volumeInactive（官方默认 0.25）', () => {
  assert.equal(computeEffectiveMaster(0.6, 0.25, false), 0.15)
  assert.equal(computeEffectiveMaster(1, 0.25, false), 0.25)
  assert.equal(computeEffectiveMaster(0.8, 0, false), 0) // volumeInactive=0 等价于静音
})

test('无 document 环境下（node --test）恒判定为 active，master 直接生效', () => {
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.7)
  setSetting(SETTINGS_SCHEMA.volumeInactive, 0.25)
  const snapshots: number[] = []
  const unsub = audioManager.subscribe((v) => snapshots.push(v.master))

  const handle = startAudioSettingsBridge()
  assert.equal(audioManager.volumes.master, 0.7)

  handle.detach()
  unsub()
  // 复原，不影响其它测试文件共享的同一个 `audioManager` 单例默认值。
  setSetting(SETTINGS_SCHEMA.volumeMaster, SETTINGS_SCHEMA.volumeMaster.default)
  setSetting(SETTINGS_SCHEMA.volumeInactive, SETTINGS_SCHEMA.volumeInactive.default)
})

test('music/effect 设置变更即时转发给 audioManager', () => {
  const handle = startAudioSettingsBridge()
  setSetting(SETTINGS_SCHEMA.volumeMusic, 0.42)
  assert.equal(audioManager.volumes.music, 0.42)
  setSetting(SETTINGS_SCHEMA.volumeEffect, 0.13)
  assert.equal(audioManager.volumes.effect, 0.13)
  handle.detach()
  setSetting(SETTINGS_SCHEMA.volumeMusic, SETTINGS_SCHEMA.volumeMusic.default)
  setSetting(SETTINGS_SCHEMA.volumeEffect, SETTINGS_SCHEMA.volumeEffect.default)
})

test('打击音音量：起桥时取设置里的值，之后的变更即时转发给 audioManager（只动 hitsound，不动 effect）', () => {
  setSetting(SETTINGS_SCHEMA.volumeHitsound, 0.35)
  const effectSetting = getSetting(SETTINGS_SCHEMA.volumeEffect)
  const handle = startAudioSettingsBridge()
  assert.equal(audioManager.volumes.hitsound, 0.35, '起桥时读设置里的存值')
  setSetting(SETTINGS_SCHEMA.volumeHitsound, 0.8)
  assert.equal(audioManager.volumes.hitsound, 0.8)
  assert.equal(audioManager.volumes.effect, effectSetting, '打击音的变更不带动 effect')
  handle.detach()
  setSetting(SETTINGS_SCHEMA.volumeHitsound, 0.2)
  assert.equal(audioManager.volumes.hitsound, 0.8, 'detach 之后不再响应')
  setSetting(SETTINGS_SCHEMA.volumeHitsound, SETTINGS_SCHEMA.volumeHitsound.default)
  audioManager.setVolumes({ hitsound: SETTINGS_SCHEMA.volumeHitsound.default })
})

// 修复轮 3（F1）：官方 `updateActiveState`（`osu.Game/OsuGame.cs`，逐行核对见 `audioSettingsBridge.ts`
// 头注释）失焦 4000ms、回焦 400ms，且都是 `Easing.OutQuint`——此前实现用 `setTargetAtTime(v, now, 0.01)`
// 完全没有体现这两条，本组测试对着这三点直接断言。
test('常量：失焦淡出 4000ms、回焦淡回 400ms（官方 updateActiveState 硬编码值）', () => {
  assert.equal(FOCUS_LOST_FADE_MS, 4000)
  assert.equal(FOCUS_GAIN_FADE_MS, 400)
})

test('focusFadeValueAt：起点/终点钳位，未到时长前不能提前到达目标值', () => {
  assert.equal(focusFadeValueAt(0, 1, 0.25, 4000), 1, 'elapsed<=0 应该还是起点')
  assert.equal(focusFadeValueAt(4000, 1, 0.25, 4000), 0.25, 'elapsed>=duration 应该正好是终点')
  assert.equal(focusFadeValueAt(10000, 1, 0.25, 4000), 0.25, '超过 duration 不外插')
  const mid = focusFadeValueAt(2000, 1, 0.25, 4000)
  assert.ok(mid < 1 && mid > 0.25, `4000ms 淡出中点应严格介于起终点之间，实际 ${mid}`)
  // OutQuint 是"先快后慢"，中点（t=0.5）应该已经比线性中点（0.625）更接近终点 0.25。
  assert.ok(mid < 0.625, `中点 ${mid} 应该比线性插值的 0.625 更接近目标值（OutQuint 先快）`)
})

test('focusFadeValueAt：回焦方向（升）同样按 OutQuint 走，不是线性', () => {
  const mid = focusFadeValueAt(200, 0.25, 1, 400)
  assert.ok(mid > 0.625, `回焦中点 ${mid} 应该比线性插值 0.625 更接近目标值 1（OutQuint 先快）`)
})

test('detach 后设置变更不再转发（订阅已解除）', () => {
  const handle = startAudioSettingsBridge()
  handle.detach()
  setSetting(SETTINGS_SCHEMA.volumeMusic, 0.99)
  assert.notEqual(audioManager.volumes.music, 0.99, 'detach 之后不应该再响应设置变更')
  setSetting(SETTINGS_SCHEMA.volumeMusic, SETTINGS_SCHEMA.volumeMusic.default)
})

// 38f 第二阶段（审查裁定 3）：静音是输出端的乘 0，不动存储里的 `volumeMaster`。官方 `MasterVolumeMeter.cs:32-38`：
// `IsMuted` 为真时给 `AudioManager` 挂一个值为 0 的 Volume 调整、为假时摘掉；音量设置本身不变，也不持久化。
test('computeEffectiveMaster：静音时目标值恒为 0，不论设置值与焦点', () => {
  assert.equal(computeEffectiveMaster(0.6, 0.25, true, true), 0)
  assert.equal(computeEffectiveMaster(0.6, 0.25, false, true), 0)
  assert.equal(computeEffectiveMaster(0.6, 0.25, true, false), 0.6)
})

test('静音：输出端主增益变 0，存储里的 volumeMaster 不变；取消静音回到设置值', () => {
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.7)
  const handle = startAudioSettingsBridge()
  try {
    assert.equal(audioManager.volumes.master, 0.7)
    setOutputMuted(true)
    assert.equal(isOutputMuted(), true)
    assert.equal(audioManager.volumes.master, 0, '静音：输出端为 0')
    assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.7, '存储里的 volumeMaster 不变')
    setOutputMuted(false)
    assert.equal(audioManager.volumes.master, 0.7, '取消静音：还原')
  } finally {
    setOutputMuted(false)
    handle.detach()
    setSetting(SETTINGS_SCHEMA.volumeMaster, SETTINGS_SCHEMA.volumeMaster.default)
  }
})

test('静音期间改 volumeMaster：输出仍是 0，取消静音后是新值（官方静音调整与音量值互不相干）', () => {
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.7)
  const handle = startAudioSettingsBridge()
  try {
    setOutputMuted(true)
    setSetting(SETTINGS_SCHEMA.volumeMaster, 0.4)
    assert.equal(audioManager.volumes.master, 0)
    setOutputMuted(false)
    assert.equal(audioManager.volumes.master, 0.4)
  } finally {
    setOutputMuted(false)
    handle.detach()
    setSetting(SETTINGS_SCHEMA.volumeMaster, SETTINGS_SCHEMA.volumeMaster.default)
  }
})

test('静音开着时新启动的桥一上来就是静音（模块级的运行时状态，不随桥实例）；detach 后不再响应静音切换', () => {
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.7)
  setOutputMuted(true)
  const handle = startAudioSettingsBridge()
  try {
    assert.equal(audioManager.volumes.master, 0)
  } finally {
    handle.detach()
  }
  audioManager.setVolumes({ master: 0.33 })
  setOutputMuted(false)
  assert.equal(audioManager.volumes.master, 0.33, 'detach 之后切换静音不再改输出')
  setSetting(SETTINGS_SCHEMA.volumeMaster, SETTINGS_SCHEMA.volumeMaster.default)
})
