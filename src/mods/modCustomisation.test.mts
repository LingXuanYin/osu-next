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
import { addedModsRequiringConfiguration, customisationSections, enumOptionLabel, formatSettingValue, parseSeedText, shownDifficultyValue } from './modCustomisation.ts'
import { numberSettingBounds, settingRulesFor, type ModSettingValues } from './modSettings.ts'
import type { DifficultySettingRule, NumberSettingRule } from './modSettingRules.ts'

const PANEL = [...CORE_MODS, ...CHALLENGE_MODS]

function numberRule(mode: 'osu' | 'mania', acronym: string, key: string): NumberSettingRule {
  const rule = settingRulesFor(mode, acronym).find((r) => r.key === key)
  if (rule === undefined || rule.kind === 'bool' || rule.kind === 'enum' || rule.kind === 'difficulty' || rule.kind === 'seed') throw new Error(`${acronym}.${key}`)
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

// ---- 22f：DA / RD / MR 的定制区 ---------------------------------------------------------------------------------

function difficultyRule(mode: 'osu' | 'taiko' | 'catch' | 'mania', key: string): DifficultySettingRule {
  const rule = settingRulesFor(mode, 'DA').find((r) => r.key === key)
  if (rule === undefined || rule.kind !== 'difficulty') throw new Error(`DA.${key}`)
  return rule
}

test('分组（22f）：DA 的露出项与官方顺序（osu CS、HP、OD、AR、Extended Limits；taiko HP、OD、Scroll Speed、Extended Limits）；RD 露出 Seed（osu 另有 Angle sharpness）；osu 的 MR 露出 Flipped axes', () => {
  const keys = (mode: 'osu' | 'taiko' | 'catch' | 'mania', acronym: string): string[] => customisationSections(mode, [acronym], PANEL)[0]!.settings.map((r) => r.key)
  assert.deepEqual(keys('osu', 'DA'), ['circle_size', 'drain_rate', 'overall_difficulty', 'approach_rate', 'extended_limits'])
  assert.deepEqual(keys('taiko', 'DA'), ['drain_rate', 'overall_difficulty', 'scroll_speed', 'extended_limits'])
  assert.deepEqual(keys('osu', 'RD'), ['angle_sharpness', 'seed'])
  assert.deepEqual(keys('taiko', 'RD'), ['seed'])
  assert.deepEqual(keys('osu', 'MR'), ['reflection'])
  assert.deepEqual(customisationSections('catch', ['MR'], PANEL), [], 'catch、mania 的 MR 没有设置项')
})

test('枚举选项文字（22f）：MR 的轴没有 Description，官方取成员名（`OsuModMirror.cs:48-53`）', () => {
  assert.equal(enumOptionLabel('horizontal'), 'Horizontal')
  assert.equal(enumOptionLabel('vertical'), 'Vertical')
  assert.equal(enumOptionLabel('both'), 'Both')
})

test('数值文字（22f）：DA 的项同样去掉尾随 0；taiko 的 Scroll Speed 没有 x 后缀（它不是 MultiplierSettingsSlider）', () => {
  assert.equal(formatSettingValue('DA', difficultyRule('osu', 'approach_rate'), 9.3), '9.3')
  assert.equal(formatSettingValue('DA', difficultyRule('osu', 'circle_size'), 4), '4')
  assert.equal(formatSettingValue('DA', difficultyRule('taiko', 'scroll_speed'), 1.25), '1.25')
})

test('DA 的控件显示：设了值显示它；空的时候显示谱面自己的值（官方 ReadCurrentFromDifficulty），Scroll Speed 空时是 1；没有选中谱面时退到 0', () => {
  const beatmap = { circleSize: 4, approachRate: 9.2, overallDifficulty: 8, hpDrainRate: 5.5 }
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'approach_rate'), 7, beatmap), 7)
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'approach_rate'), null, beatmap), 9.2)
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'circle_size'), null, beatmap), 4)
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'overall_difficulty'), null, beatmap), 8)
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'drain_rate'), null, beatmap), 5.5)
  assert.equal(shownDifficultyValue(difficultyRule('taiko', 'scroll_speed'), null, beatmap), 1)
  assert.equal(shownDifficultyValue(difficultyRule('osu', 'approach_rate'), null, null), 0)
})

test('种子框（SettingsNumberBox.cs:36-52）：空是空；纯数字且在 int32 范围内是该整数；溢出是拒绝（保留原值）；字符只收数字', () => {
  assert.equal(parseSeedText(''), null)
  assert.equal(parseSeedText('0'), 0)
  assert.equal(parseSeedText('2026'), 2026)
  assert.equal(parseSeedText('2147483647'), 2147483647)
  assert.equal(parseSeedText('2147483648'), undefined)
  assert.equal(parseSeedText('12a'), undefined)
  assert.equal(parseSeedText('-5'), undefined)
  assert.equal(parseSeedText(' 5'), undefined)
})

// 49c：官方只有用户点 mod 卡（`ModPanel.Select()`）才置 `PendingConfiguration = Mod.RequiresConfiguration`（`ModPanel.cs:79-83`）；预设走 `ModPresetPanel.Select()`
// 直接改 `SelectedMods`（`ModPresetPanel.cs:91-101`），不置，所以应用带 DA 的预设不展开（`ModSelectOverlay.updateCustomisation`，`:380-405`）。`picked` = 用户点选过的 mod。
test('RequiresConfiguration（ModDifficultyAdjust.cs:28）：用户点选了 DA 才展开；已经选着、只取消、别的 mod 都不触发', () => {
  assert.equal(addedModsRequiringConfiguration(['HD'], ['HD', 'DA'], picked('DA')), true)
  assert.equal(addedModsRequiringConfiguration([], ['DA'], picked('DA')), true)
  assert.equal(addedModsRequiringConfiguration(['DA'], ['DA', 'HD'], picked('HD')), false)
  assert.equal(addedModsRequiringConfiguration(['DA', 'HD'], ['HD'], picked('DA')), false, '点的是取消：DA 不在新的选中集合里')
  assert.equal(addedModsRequiringConfiguration(['EZ'], ['HR'], picked('HR')), false)
  assert.equal(addedModsRequiringConfiguration(['AC'], ['AC', 'HD'], picked('AC', 'HD')), false, 'AC 官方明写 RequiresConfiguration => false（ModAccuracyChallenge.cs:35）')
})

test('预设 / 外部改选中带入 DA（没有用户点选）：不展开（ModPresetPanel.cs:91-101 不置 PendingConfiguration）', () => {
  assert.equal(addedModsRequiringConfiguration([], ['HD', 'DA'], picked()), false)
  assert.equal(addedModsRequiringConfiguration(['EZ'], ['HD', 'DA'], picked()), false)
  // 点的是别的卡、同时选中集合里多了 DA（来源不是点 DA 本身）：也不展开。
  assert.equal(addedModsRequiringConfiguration(['EZ'], ['HD', 'DA'], picked('HD')), false)
})

function picked(...acronyms: string[]): ReadonlySet<string> {
  return new Set(acronyms)
}
