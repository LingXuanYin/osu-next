import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MUTED_COMBO_COUNT_MAX,
  computeMutedVolumes,
  minimumMuteComboCountFor,
  normalizeMutedSettings,
} from './mutedVolume.ts'

const base = normalizeMutedSettings({})

test('normalizeMutedSettings：默认值——不反转、开节拍器、muteComboCount=100、静音打击音', () => {
  assert.deepEqual(base, {
    inverseMuting: false,
    enableMetronome: true,
    muteComboCount: 100,
    affectsHitSounds: true,
  })
})

test('minimumMuteComboCountFor：反转时下限 1，避免除零', () => {
  assert.equal(minimumMuteComboCountFor(false), 0)
  assert.equal(minimumMuteComboCountFor(true), 1)
})

test('normalizeMutedSettings：反转但传 muteComboCount=0 会被夹到下限 1', () => {
  const s = normalizeMutedSettings({ inverseMuting: true, muteComboCount: 0 })
  assert.equal(s.muteComboCount, 1)
})

test('normalizeMutedSettings：夹到上限 500', () => {
  const s = normalizeMutedSettings({ muteComboCount: 9999 })
  assert.equal(s.muteComboCount, MUTED_COMBO_COUNT_MAX)
})

test('computeMutedVolumes：TestZeroFinalCombo——muteComboCount=0 时恒为"完全静音、节拍器满音量"', () => {
  const settings = normalizeMutedSettings({ muteComboCount: 0 })
  for (const combo of [0, 1, 50, 999]) {
    const v = computeMutedVolumes(combo, settings)
    assert.equal(v.trackVolume, 0)
    assert.equal(v.metronomeVolume, 1)
  }
})

test('computeMutedVolumes：combo=0 时正常模式——track 满音量、节拍器静音', () => {
  const v = computeMutedVolumes(0, base)
  assert.equal(v.trackVolume, 1)
  assert.equal(v.metronomeVolume, 0)
})

test('computeMutedVolumes：combo == muteComboCount 时 dimFactor=1——track 静音、节拍器满音量', () => {
  const v = computeMutedVolumes(100, base)
  assert.equal(v.trackVolume, 0)
  assert.equal(v.metronomeVolume, 1)
})

test('computeMutedVolumes：combo 中点线性插值', () => {
  const v = computeMutedVolumes(50, base)
  assert.equal(v.trackVolume, 0.5)
  assert.equal(v.metronomeVolume, 0.5)
})

test('computeMutedVolumes：InverseMuting 时曲线整体反过来——combo=0 静音，达到 muteComboCount 满音量', () => {
  const settings = normalizeMutedSettings({ inverseMuting: true, muteComboCount: 100 })
  const atZero = computeMutedVolumes(0, settings)
  assert.equal(atZero.trackVolume, 0)
  assert.equal(atZero.metronomeVolume, 1)
  const atFull = computeMutedVolumes(100, settings)
  assert.equal(atFull.trackVolume, 1)
  assert.equal(atFull.metronomeVolume, 0)
})

test('computeMutedVolumes：combo 超过 muteComboCount 时官方不做二次夹紧——trackVolume 可以变负', () => {
  const v = computeMutedVolumes(200, base) // dimFactor = 2
  assert.equal(v.trackVolume, -1)
  assert.equal(v.metronomeVolume, 2)
})
