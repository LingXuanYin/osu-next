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

test('选歌页预览：WU / WD 不变速（本仓当前的取法；官方预览取终止速率，见 previewTrackAdjustmentOf 注释），设置值不漏进速率', () => {
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WU'], {}), { rate: 1, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WD'], {}), { rate: 1, preservePitch: true })
  assert.deepEqual(previewTrackAdjustmentOf('osu', ['WU'], withSelectedModSetting('osu', {}, 'WU', 'initial_rate', 1.4)), { rate: 1, preservePitch: true })
})
