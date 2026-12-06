import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import { MOD_SETTING_RULES, type SettingRule } from './modSettingRules.ts'
import { difficultySettingBounds, settingRulesFor, withSelectedModSetting, type ModSettingValue, type SelectedModSettings } from './modSettings.ts'
import {
  accuracyChallengeSettingsOf,
  adaptiveSpeedInitialRateOf,
  difficultyAdjustSettingsOf,
  failModSettingsOf,
  mirrorReflectionOf,
  mutedSettingsOf,
  randomSettingsOf,
  relaxPerfectTimingOf,
  timeRampRatesOf,
  trackTempoOf,
  visibilitySettingsOf,
} from './modSettingsConsumers.ts'

// 22i 露出表的单测：面板露出的每个设置项，改成非默认值之后，至少有一个消费方读到的值跟着变；
// 不露出的（WU / WD / AS 的 adjust_pitch：变速曲线上的时间伸缩本仓没有做，见 `src/mods/pitchPreservation.ts`），任何消费方都不读。
// 红线「面板不得出现可勾选但无效的设置」由前一半守。23c 起 DT / HT 的 adjust_pitch 露出，消费方是 `trackTempoOf`。

/** 本仓所有消费方读到的值（游玩、选歌页的速率）。 */
function readout(mode: RulesetId, acronym: string, selected: SelectedModSettings): string {
  return JSON.stringify({
    rate: clockRateForMods([acronym], selected),
    visibility: visibilitySettingsOf(mode, selected),
    accuracyChallenge: accuracyChallengeSettingsOf(mode, selected),
    muted: mutedSettingsOf(mode, selected),
    fail: failModSettingsOf(mode, selected),
    windUp: timeRampRatesOf(mode, selected, 'WU'),
    windDown: timeRampRatesOf(mode, selected, 'WD'),
    adaptive: mode === 'catch' ? null : adaptiveSpeedInitialRateOf(mode, selected),
    tempo: trackTempoOf(mode, [acronym], selected),
    difficultyAdjust: difficultyAdjustSettingsOf(mode, selected),
    random: mode === 'catch' ? null : randomSettingsOf(mode, selected),
    mirror: mirrorReflectionOf(mode, selected),
    relaxPerfectTiming: relaxPerfectTimingOf(mode, selected),
  })
}

/** 只改面板控件的域、不被别的消费方读的设置项（官方也没有别的读者）：它的效果在 `difficultySettingBounds` 里单独核。 */
const PANEL_DOMAIN_ONLY: ReadonlySet<string> = new Set(['DA.extended_limits'])

function nonDefault(rule: SettingRule): ModSettingValue {
  if (rule.kind === 'bool') return !rule.default
  if (rule.kind === 'enum') return rule.members.find((m) => m.value !== rule.default)!.value
  if (rule.kind === 'seed') return 12345
  // DA 的数值项默认空；换成一个与谱面（样本难度 5）不同的值。
  if (rule.kind === 'difficulty') return rule.readFrom === null ? 2 : 3
  return rule.default + rule.precision <= rule.max ? rule.default + rule.precision : rule.default - rule.precision
}

const cases = MOD_SETTING_RULES.flatMap((entry) =>
  entry.rulesets.flatMap((mode) => entry.settings.map((rule) => ({ mode, acronym: entry.acronym, rule }))),
)

test('露出的设置项：改成非默认值，消费方读到的值跟着变', () => {
  const unread: string[] = []
  for (const { mode, acronym, rule } of cases) {
    if (!rule.panelVisible || PANEL_DOMAIN_ONLY.has(`${acronym}.${rule.key}`)) continue
    const changed = withSelectedModSetting(mode, {}, acronym, rule.key, nonDefault(rule))
    if (readout(mode, acronym, changed) === readout(mode, acronym, {})) unread.push(`${mode} ${acronym}.${rule.key}`)
  }
  assert.deepEqual(unread, [])
})

test('DA 的 Extended Limits：只改滑块的域（非扩展 → 扩展），没有别的读者', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const rule = settingRulesFor(mode, 'DA').find((r) => r.key === 'overall_difficulty')!
    assert.ok(rule.kind === 'difficulty')
    const off = difficultySettingBounds(rule, {})
    const on = difficultySettingBounds(rule, { extended_limits: true })
    assert.ok(on.max > off.max, `${mode}：扩展域的上限更高`)
  }
})

test('不露出的设置项（adjust_pitch）：没有消费方读', () => {
  const read: string[] = []
  const hidden: string[] = []
  for (const { mode, acronym, rule } of cases) {
    if (rule.panelVisible) continue
    hidden.push(`${acronym}.${rule.key}`)
    const changed = withSelectedModSetting(mode, {}, acronym, rule.key, nonDefault(rule))
    if (readout(mode, acronym, changed) !== readout(mode, acronym, {})) read.push(`${mode} ${acronym}.${rule.key}`)
  }
  assert.deepEqual(read, [])
  assert.deepEqual([...new Set(hidden)].sort(), ['AS.adjust_pitch', 'WD.adjust_pitch', 'WU.adjust_pitch'])
})

// 逐个消费方钉住映射（期望值手写，不从规则表读）。
test('可见性：HD / FL / CO 的设置映射到 VisibilitySettings', () => {
  let osu: SelectedModSettings = {}
  osu = withSelectedModSetting('osu', osu, 'HD', 'only_fade_approach_circles', true)
  osu = withSelectedModSetting('osu', osu, 'FL', 'follow_delay', 480)
  osu = withSelectedModSetting('osu', osu, 'FL', 'size_multiplier', 1.5)
  osu = withSelectedModSetting('osu', osu, 'FL', 'combo_based_size', false)
  assert.deepEqual(visibilitySettingsOf('osu', osu), {
    onlyFadeApproachCircles: true,
    flashlightFollowDelayMs: 480,
    flashlightSizeMultiplier: 1.5,
    flashlightComboBasedSize: false,
  })
  let mania: SelectedModSettings = {}
  mania = withSelectedModSetting('mania', mania, 'CO', 'coverage', 0.2)
  mania = withSelectedModSetting('mania', mania, 'CO', 'direction', 'againstScroll')
  assert.deepEqual(visibilitySettingsOf('mania', mania), {
    flashlightSizeMultiplier: 1,
    flashlightComboBasedSize: false,
    coverCoverage: 0.2,
    coverDirection: 'against',
  })
})

test('AC / MU：设置映射到各自的设置对象', () => {
  let s: SelectedModSettings = {}
  s = withSelectedModSetting('taiko', s, 'AC', 'minimum_accuracy', 0.75)
  s = withSelectedModSetting('taiko', s, 'AC', 'accuracy_judge_mode', 'standard')
  assert.deepEqual(accuracyChallengeSettingsOf('taiko', s), { minimumAccuracy: 0.75, mode: 'standard' })
  s = withSelectedModSetting('taiko', s, 'MU', 'inverse_muting', true)
  s = withSelectedModSetting('taiko', s, 'MU', 'enable_metronome', false)
  s = withSelectedModSetting('taiko', s, 'MU', 'mute_combo_count', 40)
  s = withSelectedModSetting('taiko', s, 'MU', 'affects_hit_sounds', false)
  assert.deepEqual(mutedSettingsOf('taiko', s), { inverseMuting: true, enableMetronome: false, muteComboCount: 40, affectsHitSounds: false })
})

test('失败类：EZ 命数、SD / PF / AC 的失败即重开、osu SD 滑条尾、mania PF 完美判定', () => {
  assert.deepEqual(failModSettingsOf('osu', {}), {
    easyExtraLives: 2,
    suddenDeathFailOnSliderTail: false,
    perfectRequirePerfectHits: false,
    restartOnFail: { SD: false, PF: true, AC: false },
  })
  let s: SelectedModSettings = {}
  s = withSelectedModSetting('mania', s, 'EZ', 'retries', 0)
  s = withSelectedModSetting('mania', s, 'PF', 'require_perfect_hits', true)
  s = withSelectedModSetting('mania', s, 'PF', 'restart', false)
  s = withSelectedModSetting('mania', s, 'SD', 'restart', true)
  s = withSelectedModSetting('mania', s, 'AC', 'restart', true)
  assert.deepEqual(failModSettingsOf('mania', s), {
    easyExtraLives: 0,
    suddenDeathFailOnSliderTail: false,
    perfectRequirePerfectHits: true,
    restartOnFail: { SD: true, PF: false, AC: true },
  })
  // taiko 的 EZ 没有额外命（`TaikoModEasy.cs`），命数为 null。
  assert.equal(failModSettingsOf('taiko', {}).easyExtraLives, null)
  assert.equal(failModSettingsOf('osu', withSelectedModSetting('osu', {}, 'SD', 'fail_on_slider_tail', true)).suddenDeathFailOnSliderTail, true)
})

test('WU / WD / AS：速率设置', () => {
  assert.deepEqual(timeRampRatesOf('osu', {}, 'WU'), { initialRate: 1, finalRate: 1.5 })
  assert.deepEqual(timeRampRatesOf('osu', {}, 'WD'), { initialRate: 1, finalRate: 0.75 })
  assert.deepEqual(timeRampRatesOf('osu', withSelectedModSetting('osu', {}, 'WU', 'final_rate', 1.8), 'WU'), { initialRate: 1, finalRate: 1.8 })
  assert.equal(adaptiveSpeedInitialRateOf('mania', {}), 1)
  assert.equal(adaptiveSpeedInitialRateOf('mania', withSelectedModSetting('mania', {}, 'AS', 'initial_rate', 1.25)), 1.25)
})

// 23c：音轨的时间伸缩倍数（官方 `RateAdjustModHelper.cs:45-46`：`AdjustPitch` 为真走 Frequency、为假走 Tempo）。
// 只有 DT / HT 有这个开关且默认不变调（`ModDoubleTime.cs:32-33`、`ModHalfTime.cs:32-33`）；NC / DC 固定走 Frequency；WU / WD / AS 不露出。
test('DT / HT：不勾 Adjust pitch 时音轨按速率时间伸缩，勾上则不伸缩；其它 mod 不伸缩', () => {
  assert.equal(trackTempoOf('osu', [], {}), 1)
  assert.equal(trackTempoOf('osu', ['DT'], {}), 1.5)
  assert.equal(trackTempoOf('taiko', ['HT'], {}), 0.75)
  assert.equal(trackTempoOf('mania', ['DT', 'HD'], withSelectedModSetting('mania', {}, 'DT', 'speed_change', 1.3)), 1.3)
  assert.equal(trackTempoOf('osu', ['DT'], withSelectedModSetting('osu', {}, 'DT', 'adjust_pitch', true)), 1)
  assert.equal(trackTempoOf('catch', ['HT'], withSelectedModSetting('catch', {}, 'HT', 'adjust_pitch', true)), 1)
  // 默认速度的 NC / DC（Tempo = 速度 ÷ 默认速率 = 1）与 WU / WD / AS（开关不露出、按默认变调）不伸缩。
  for (const acronym of ['NC', 'DC', 'WU', 'WD', 'AS']) assert.equal(trackTempoOf('osu', [acronym], {}), 1, acronym)
  // 设置值留在选中集合里、mod 本身没选：不伸缩。
  assert.equal(trackTempoOf('osu', ['HR'], withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.8)), 1)
})

// 49d：NC / DC 的 Frequency 钉在默认速率（1.5 / 0.75），Tempo = 速度 ÷ 默认速率（`ModNightcore.cs:41-58`、`ModDaycore.cs:31-48`）。
// 期望值是手算的：1.2 ÷ 1.5 = 0.8、2 ÷ 1.5 = 4/3、0.6 ÷ 0.75 = 0.8。
test('NC / DC：速度不等于默认值时，音轨伸缩 速度 ÷ 默认速率，等于默认值时不伸缩', () => {
  const near = (actual: number, expected: number, label: string): void => assert.ok(Math.abs(actual - expected) < 1e-12, `${label}：${actual} ≠ ${expected}`)
  const nc = (speed: number) => withSelectedModSetting('osu', {}, 'NC', 'speed_change', speed)
  const dc = (speed: number) => withSelectedModSetting('osu', {}, 'DC', 'speed_change', speed)
  near(trackTempoOf('osu', ['NC'], nc(1.5)), 1, 'NC 1.5')
  near(trackTempoOf('osu', ['NC'], nc(1.2)), 0.8, 'NC 1.2')
  near(trackTempoOf('osu', ['NC'], nc(2)), 4 / 3, 'NC 2.0')
  near(trackTempoOf('osu', ['DC'], dc(0.75)), 1, 'DC 0.75')
  near(trackTempoOf('osu', ['DC'], dc(0.6)), 0.8, 'DC 0.6')
  // 四个模式的 NC / DC 都一样；别的 mod 同选时不受影响。
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    near(trackTempoOf(mode, ['HD', 'NC'], withSelectedModSetting(mode, {}, 'NC', 'speed_change', 1.2)), 0.8, `${mode} NC 1.2`)
    near(trackTempoOf(mode, ['DC', 'HR'], withSelectedModSetting(mode, {}, 'DC', 'speed_change', 0.6)), 0.8, `${mode} DC 0.6`)
  }
  // 设置值留在选中集合里、mod 本身没选：不伸缩。
  assert.equal(trackTempoOf('osu', [], nc(1.2)), 1)
  // DT / HT / WU / WD / AS 的结果不变（DT / HT 仍是速率本身；WU / WD / AS 恒 1，哪怕设置里留着别的值）。
  assert.equal(trackTempoOf('osu', ['DT'], withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.2)), 1.2)
  assert.equal(trackTempoOf('osu', ['HT'], withSelectedModSetting('osu', {}, 'HT', 'speed_change', 0.6)), 0.6)
  assert.equal(trackTempoOf('osu', ['WU'], withSelectedModSetting('osu', {}, 'WU', 'final_rate', 1.8)), 1)
  assert.equal(trackTempoOf('osu', ['WD'], withSelectedModSetting('osu', {}, 'WD', 'final_rate', 0.6)), 1)
  assert.equal(trackTempoOf('osu', ['AS'], withSelectedModSetting('osu', {}, 'AS', 'initial_rate', 1.3)), 1)
})

test('DA：各模式的设置映射到 DifficultyAdjustValues（空的项为 null；taiko 的 Scroll Speed、catch 的 Spicy Patterns）', () => {
  assert.deepEqual(difficultyAdjustSettingsOf('osu', {}), {
    circleSize: null,
    approachRate: null,
    overallDifficulty: null,
    hpDrainRate: null,
    scrollSpeed: null,
    hardRockOffsets: false,
  })
  let osu: SelectedModSettings = {}
  osu = withSelectedModSetting('osu', osu, 'DA', 'circle_size', 6)
  osu = withSelectedModSetting('osu', osu, 'DA', 'drain_rate', 4)
  osu = withSelectedModSetting('osu', osu, 'DA', 'overall_difficulty', 8)
  osu = withSelectedModSetting('osu', osu, 'DA', 'approach_rate', 9.5)
  assert.deepEqual(difficultyAdjustSettingsOf('osu', osu), { circleSize: 6, approachRate: 9.5, overallDifficulty: 8, hpDrainRate: 4, scrollSpeed: null, hardRockOffsets: false })
  let taiko: SelectedModSettings = {}
  taiko = withSelectedModSetting('taiko', taiko, 'DA', 'scroll_speed', 2)
  taiko = withSelectedModSetting('taiko', taiko, 'DA', 'overall_difficulty', 3.5)
  assert.deepEqual(difficultyAdjustSettingsOf('taiko', taiko), { circleSize: null, approachRate: null, overallDifficulty: 3.5, hpDrainRate: null, scrollSpeed: 2, hardRockOffsets: false })
  const mania = withSelectedModSetting('mania', {}, 'DA', 'overall_difficulty', 12)
  assert.deepEqual(difficultyAdjustSettingsOf('mania', mania), { circleSize: null, approachRate: null, overallDifficulty: 12, hpDrainRate: null, scrollSpeed: null, hardRockOffsets: false })
  assert.equal(difficultyAdjustSettingsOf('catch', withSelectedModSetting('catch', {}, 'DA', 'hard_rock_offsets', true)).hardRockOffsets, true)
})

test('RD：Seed 与 AngleSharpness；MR：Reflection', () => {
  assert.deepEqual(randomSettingsOf('osu', {}), { seed: null, angleSharpness: 7 })
  let osu: SelectedModSettings = {}
  osu = withSelectedModSetting('osu', osu, 'RD', 'seed', 42)
  osu = withSelectedModSetting('osu', osu, 'RD', 'angle_sharpness', 3.5)
  assert.deepEqual(randomSettingsOf('osu', osu), { seed: 42, angleSharpness: 3.5 })
  assert.deepEqual(randomSettingsOf('mania', withSelectedModSetting('mania', {}, 'RD', 'seed', 7)), { seed: 7, angleSharpness: 7 })
  assert.equal(mirrorReflectionOf('osu', {}), 'horizontal')
  assert.equal(mirrorReflectionOf('osu', withSelectedModSetting('osu', {}, 'MR', 'reflection', 'both')), 'both')
  assert.equal(mirrorReflectionOf('catch', {}), 'horizontal')
})
