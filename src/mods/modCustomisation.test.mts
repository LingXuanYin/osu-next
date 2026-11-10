// 22i：Mods 浮层定制区要渲染什么（纯数据）。期望值照官方手写（`git show pinned-b11b274d:<path>`）：
//   · 分组：`osu.Game/Overlays/Mods/ModCustomisationPanel.cs:174-189`，按 SelectedMods 的顺序，有设置控件的 mod 才有一组，组标题是 `Mod.Name`
//     （`ModCustomisationSection.cs:56`）。本仓只露出 `panelVisible` 的设置项（票面红线）。
//   · 数值文字：`OsuSliderBar.cs:86` → `NumberFormattingExtensions.ToStandardFormattedString(value, 5, asPercentage)`：去掉尾随 0 之后的小数位数做 N{位数}；
//     百分比按 `0.{位数−2 个 0}%`。速率类用 `MultiplierSettingsSlider`（`MultiplierSettingsSlider.cs:21` 尾加 "x"），AC 用 `SettingsPercentageSlider`
//     （`ModAccuracyChallenge.cs:54,106`），MU 的连击数 0 显示 "always muted"（`ModMuted.cs:46,117-120`）。
//   · 枚举选项文字：`PlayfieldCoveringWrapper.cs:157-169`（Along scroll / Against scroll）、`ModAccuracyChallenge.cs:95-103` →
//     `GameplayAccuracyCounterStrings.cs:25,30`（Standard / Maximum achievable）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORE_MODS } from './catalogue.ts'
import { CHALLENGE_MODS } from './challengeCatalogue.ts'
import { customisationSections, enumOptionLabel, formatSettingValue } from './modCustomisation.ts'
import { numberSettingBounds, settingRulesFor, type ModSettingValues } from './modSettings.ts'
import type { NumberSettingRule } from './modSettingRules.ts'

const PANEL = [...CORE_MODS, ...CHALLENGE_MODS]

function numberRule(mode: 'osu' | 'mania', acronym: string, key: string): NumberSettingRule {
  const rule = settingRulesFor(mode, acronym).find((r) => r.key === key)
  if (rule === undefined || rule.kind === 'bool' || rule.kind === 'enum') throw new Error(`${acronym}.${key}`)
  return rule
}

test('分组：按选中顺序，只给有露出设置项的 mod 一组；标题是 mod 名，组内是露出的项（DT 的 adjust_pitch 自 23c 露出，WU 的不露出）', () => {
  const sections = customisationSections('osu', ['HD', 'NF', 'DT', 'FL'], PANEL)
  assert.deepEqual(
    sections.map((s) => [s.acronym, s.name, s.type, s.settings.map((r) => r.key)]),
    [
      ['HD', 'Hidden', 'DifficultyIncrease', ['only_fade_approach_circles']],
      // 声明顺序：`ModDoubleTime.cs:24-33`（SpeedChange 在前、AdjustPitch 在后）。
      ['DT', 'Double Time', 'DifficultyIncrease', ['speed_change', 'adjust_pitch']],
      ['FL', 'Flashlight', 'DifficultyIncrease', ['follow_delay', 'size_multiplier', 'combo_based_size']],
    ],
  )
  assert.deepEqual(
    customisationSections('osu', ['WU'], PANEL).map((s) => s.settings.map((r) => r.key)),
    [['initial_rate', 'final_rate']],
  )
  assert.deepEqual(customisationSections('osu', ['NF', 'HR'], PANEL), [])
  // taiko 的 HD 没有设置项（`TaikoModHidden.cs` 没有 SettingSource）
  assert.deepEqual(customisationSections('taiko', ['HD'], PANEL), [])
})

test('数值文字：速率带 x、AC 是百分比、MU 连击数 0 是 always muted、其余去掉尾随 0（千分位照 N 格式）', () => {
  assert.equal(formatSettingValue('DT', numberRule('osu', 'DT', 'speed_change'), 1.5), '1.5x')
  assert.equal(formatSettingValue('DT', numberRule('osu', 'DT', 'speed_change'), 1.55), '1.55x')
  assert.equal(formatSettingValue('WU', numberRule('osu', 'WU', 'final_rate'), 2), '2x')
  assert.equal(formatSettingValue('AC', numberRule('osu', 'AC', 'minimum_accuracy'), 0.9), '90%')
  assert.equal(formatSettingValue('AC', numberRule('osu', 'AC', 'minimum_accuracy'), 0.955), '95.5%')
  assert.equal(formatSettingValue('MU', numberRule('osu', 'MU', 'mute_combo_count'), 0), 'always muted')
  assert.equal(formatSettingValue('MU', numberRule('osu', 'MU', 'mute_combo_count'), 100), '100')
  assert.equal(formatSettingValue('FL', numberRule('osu', 'FL', 'follow_delay'), 1200), '1,200')
  assert.equal(formatSettingValue('FL', numberRule('osu', 'FL', 'size_multiplier'), 1), '1')
  assert.equal(formatSettingValue('CO', numberRule('mania', 'CO', 'coverage'), 0.2), '0.2')
})

test('枚举选项文字照官方', () => {
  assert.equal(enumOptionLabel('alongScroll'), 'Along scroll')
  assert.equal(enumOptionLabel('againstScroll'), 'Against scroll')
  assert.equal(enumOptionLabel('maximumAchievable'), 'Maximum achievable')
  assert.equal(enumOptionLabel('standard'), 'Standard')
})

test('滑块的域：MU 打开 Start muted 时连击数下限是 1（`ModMuted.cs:58`），其余是规则表的静态域', () => {
  const rule = numberRule('osu', 'MU', 'mute_combo_count')
  const values: ModSettingValues = { inverse_muting: true, enable_metronome: true, mute_combo_count: 100, affects_hit_sounds: true }
  assert.deepEqual(numberSettingBounds('MU', rule, values), { min: 1, max: 500 })
  assert.deepEqual(numberSettingBounds('MU', rule, { ...values, inverse_muting: false }), { min: 0, max: 500 })
  assert.deepEqual(numberSettingBounds('DT', numberRule('osu', 'DT', 'speed_change'), {}), { min: 1.01, max: 2 })
})
