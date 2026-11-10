import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clockRateForMods } from './rateMods.ts'

test('无 mods / undefined 时速率恒为 1', () => {
  assert.equal(clockRateForMods([]), 1)
  assert.equal(clockRateForMods(undefined), 1)
})

test('DT/NC → 1.5，HT/DC → 0.75', () => {
  assert.equal(clockRateForMods(['DT']), 1.5)
  assert.equal(clockRateForMods(['NC']), 1.5)
  assert.equal(clockRateForMods(['HT']), 0.75)
  assert.equal(clockRateForMods(['DC']), 0.75)
})

test('不影响速率的 mod（HR/EZ/HD 等）被忽略，不抛错、不改变速率', () => {
  assert.equal(clockRateForMods(['HD', 'HR']), 1)
  assert.equal(clockRateForMods(['DT', 'HD']), 1.5)
})

test('未识别的 acronym 原样忽略', () => {
  assert.equal(clockRateForMods(['XX']), 1)
})

// 22i：速率读选中集合里的设置值。官方 `ModUtils.CalculateRateWithMods`（`osu.Game/Utils/ModUtils.cs:288-297`）对每个
// `IApplicableToRate` 取 `ApplyToRate(0, rate)`：DT/HT/NC/DC 乘 `SpeedChange`（`ModRateAdjust.cs`）；WU/WD 在 time 0 处是
// `Math.Round(InitialRate, 2)`（`ModTimeRamp.cs:91-98`，amount 夹到 0）；AS 乘 `InitialRate`（`ModAdaptiveSpeed.cs:160`）。
test('DT/HT/NC/DC 读 speed_change；没给设置时取默认', () => {
  assert.equal(clockRateForMods(['DT'], { DT: { speed_change: 1.3, adjust_pitch: false } }), 1.3)
  assert.equal(clockRateForMods(['NC'], { NC: { speed_change: 1.75 } }), 1.75)
  assert.equal(clockRateForMods(['HT'], { HT: { speed_change: 0.6, adjust_pitch: false } }), 0.6)
  assert.equal(clockRateForMods(['DC'], { DC: { speed_change: 0.9 } }), 0.9)
  assert.equal(clockRateForMods(['DT'], {}), 1.5)
  assert.equal(clockRateForMods(['DT'], { HT: { speed_change: 0.6, adjust_pitch: false } }), 1.5)
})

test('WU/WD/AS 取 time 0 处的速率，即 initial_rate；默认都是 1', () => {
  assert.equal(clockRateForMods(['WU']), 1)
  assert.equal(clockRateForMods(['WD']), 1)
  assert.equal(clockRateForMods(['AS']), 1)
  assert.equal(clockRateForMods(['WU'], { WU: { initial_rate: 1.2, final_rate: 1.5, adjust_pitch: true } }), 1.2)
  assert.equal(clockRateForMods(['WD'], { WD: { initial_rate: 1.5, final_rate: 0.75, adjust_pitch: true } }), 1.5)
  assert.equal(clockRateForMods(['AS'], { AS: { initial_rate: 0.8, adjust_pitch: true } }), 0.8)
})
