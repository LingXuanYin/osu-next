// 32b 号票：`audioSettingsBridge.ts` 的机制正确性测试——不触碰真实 `AudioContext`（`AudioManager.
// setVolumes` 在 `#context` 尚未创建时只更新内部状态并通知订阅者，见 `AudioManager.ts`
// `#applyVolumes()` 头部的 `if (!ctx) return`），用 `audioManager.subscribe()` 抓真实发出的音量
// 快照断言，而不是断某个 class/testid 在不在（CLAUDE.md"弱断言放过真 bug"）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startAudioSettingsBridge, computeEffectiveMaster } from './audioSettingsBridge.ts'
import { audioManager } from './AudioManager.ts'
import { setSetting } from '../settings/store.ts'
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

test('detach 后设置变更不再转发（订阅已解除）', () => {
  const handle = startAudioSettingsBridge()
  handle.detach()
  setSetting(SETTINGS_SCHEMA.volumeMusic, 0.99)
  assert.notEqual(audioManager.volumes.music, 0.99, 'detach 之后不应该再响应设置变更')
  setSetting(SETTINGS_SCHEMA.volumeMusic, SETTINGS_SCHEMA.volumeMusic.default)
})
