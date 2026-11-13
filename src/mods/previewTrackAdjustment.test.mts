import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withSelectedModSetting } from './modSettings.ts'
import { previewTrackAdjustmentOf } from './previewTrackAdjustment.ts'

// 49e：选歌页预览音乐的速率与变调方式，和游玩音轨从同一处求出（速率 `clockRateForMods`、时间伸缩 `trackTempoOf`）。
// 官方：DT / HT 速率 = 速度，Adjust pitch 关 ⇒ 变速不变调（Tempo）、开 ⇒ 变调（Frequency）（`RateAdjustModHelper.cs:35-61`）；NC / DC 的 Frequency 钉在默认速率、
// 预览无法把 Frequency 与 Tempo 分开（见 `previewTrackAdjustmentOf` 注释），按「变调」；AS 速率 = 初始速率、Adjust pitch 缺省真 ⇒ 变调（`ModAdaptiveSpeed.cs:134-137`、`:50`）。
// 期望值手写，不 import 产品里的速率函数。

test('选歌页预览：DT / HT 的速率 = 速度设置，默认变速不变调，勾 Adjust pitch 后变调', () => {
  const dt = (key: string, value: number | boolean) => withSelectedModSetting('osu', {}, 'DT', key, value)
  assert.deepEqual(previewTrackAdjustmentOf('osu', [], {}), { rate: 1, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['DT'], {}), { rate: 1.5, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['HT'], {}), { rate: 0.75, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['DT'], dt('speed_change', 1.2)), { rate: 1.2, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['DT'], dt('adjust_pitch', true)), { rate: 1.5, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('taiko', ['HT'], withSelectedModSetting('taiko', {}, 'HT', 'adjust_pitch', true)), { rate: 0.75, preservePitch: false })
  // 与速率无关的 mod 不影响；设置值留在选中集合里而 mod 没选，不生效。
  assert.deepEqual(previewTrackAdjustmentOf('mania', ['HD', 'HR', 'DT'], {}), { rate: 1.5, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['HR'], dt('speed_change', 1.8)), { rate: 1, preservePitch: true })
})

test('选歌页预览：NC / DC 变速且变调（速率 = 速度设置）；AS 速率 = 初始速率、变调', () => {
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['NC'], {}), { rate: 1.5, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['DC'], {}), { rate: 0.75, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['NC'], withSelectedModSetting('osu', {}, 'NC', 'speed_change', 1.2)), { rate: 1.2, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('mania', ['DC'], withSelectedModSetting('mania', {}, 'DC', 'speed_change', 0.6)), { rate: 0.6, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['AS'], withSelectedModSetting('osu', {}, 'AS', 'initial_rate', 1.3)), { rate: 1.3, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['AS'], {}), { rate: 1, preservePitch: true }, 'AS 缺省初始速率 1：不变速')
})

// 官方 `ModTimeRamp` 的构造函数里 `FinalRate.BindValueChanged(_ => applyRateAdjustment(double.PositiveInfinity), true)`（`ModTimeRamp.cs:65-66`，注释 "for preview purpose at song select"），
// `ApplyToTrack` 再 `FinalRate.TriggerChange()`（`:69-73`）：选歌页没跑 `ApplyToBeatmap`，`beginRampTime = finalRateTime = 0`，时刻 +∞ 时 amount 夹到 1、ramp = FinalRate，
// `SpeedChange = Round(FinalRate, 2)`（`:80-98`）。所以预览取**终止速率**（默认 WU 1.5、WD 0.75），InitialRate 不参与；Adjust pitch 缺省真（`ModWindUp.cs:34`、`ModWindDown.cs:34`）⇒ 变调，
// 终止速率恰为 1 时 Frequency 为 1、不变调。期望值手写。
test('选歌页预览：WU / WD 取终止速率（默认 1.5 / 0.75）、变调；InitialRate 不参与；终止速率设成 1 就是原速不变调', () => {
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WU'], {}), { rate: 1.5, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WD'], {}), { rate: 0.75, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WU'], withSelectedModSetting('osu', {}, 'WU', 'final_rate', 1.8)), { rate: 1.8, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WD'], withSelectedModSetting('osu', {}, 'WD', 'final_rate', 0.6)), { rate: 0.6, preservePitch: false })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WU'], withSelectedModSetting('osu', {}, 'WU', 'initial_rate', 1.4)), { rate: 1.5, preservePitch: false }, 'InitialRate 不进预览速率')
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WD'], withSelectedModSetting('osu', {}, 'WD', 'final_rate', 1)), { rate: 1, preservePitch: true })
  // 四个模式的 WU / WD 一样；别的 mod 同选时不受影响；设置值留在选中集合里而 mod 没选，不生效。
  for (const mode of ['taiko', 'catch', 'mania'] as const) {
    assert.deepEqual(previewTrackAdjustmentOf(mode, ['HD', 'WU'], {}), { rate: 1.5, preservePitch: false }, mode)
    assert.deepEqual(previewTrackAdjustmentOf(mode, ['WD', 'HR'], {}), { rate: 0.75, preservePitch: false }, mode)
  }
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['HR'], withSelectedModSetting('osu', {}, 'WU', 'final_rate', 1.8)), { rate: 1, preservePitch: true })
})
