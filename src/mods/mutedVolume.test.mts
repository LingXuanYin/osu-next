import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MUTED_COMBO_COUNT_MAX,
  MUTED_TRANSITION_SAMPLES,
  buildMutedVolumeCurve,
  computeMutedVolumes,
  minimumMuteComboCountFor,
  normalizeMutedSettings,
  outQuint,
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

// 24b 收尾票：改名，不改断言——`computeMutedVolumes` 算的是源头 adjustment（`mainVolumeAdjust`），
// 官方对**这一层**确实不做二次夹紧（`mutedVolume.ts` 头注释核实过的链路）；真正喂进硬件的
// `AggregateVolume` 才被夹紧到 [0,1]，那道夹紧在音频层（`AudioClock`/`SamplePlayer`），
// 不在这个纯计算函数里，因此本测试断言维持不变。
test('computeMutedVolumes：combo 超过 muteComboCount 时——trackVolume（mainVolumeAdjust 源头）可以变负，夹紧发生在音频层', () => {
  const v = computeMutedVolumes(200, base) // dimFactor = 2
  assert.equal(v.trackVolume, -1)
  assert.equal(v.metronomeVolume, 2)
})

test('outQuint：端点与官方公式 f(t)=(t-1)^5+1 逐点核对', () => {
  assert.equal(outQuint(0), 0)
  assert.equal(outQuint(1), 1)
  const t = 0.3
  const expected = Math.pow(t - 1, 5) + 1
  assert.ok(Math.abs(outQuint(t) - expected) < 1e-12)
})

test('buildMutedVolumeCurve：首尾采样点精确落在 from/to，长度=samples', () => {
  const curve = buildMutedVolumeCurve(1, 0)
  assert.equal(curve.length, MUTED_TRANSITION_SAMPLES)
  assert.equal(curve[0], 1)
  assert.equal(curve[curve.length - 1], 0)
})

test('buildMutedVolumeCurve：OutQuint 是加速到达型缓动——曲线中点已经越过线性中点', () => {
  const curve = buildMutedVolumeCurve(0, 1, 5)
  // t=0.5 时 outQuint(0.5) = 1-(0.5)^5 = 0.96875，远大于线性的 0.5
  assert.ok(curve[2]! > 0.9)
})
