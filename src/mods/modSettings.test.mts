import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { MOD_SETTING_RULES, type NumberSettingRule, type SettingRule } from './modSettingRules.ts'
import {
  defaultModSettings,
  deserializeModSettings,
  deserializeSelectedModSettings,
  isDefaultSetting,
  modSettingsViewFor,
  modSettingsViewOfSelected,
  normalizeNumberSetting,
  serializeModSettings,
  serializeSelectedModSettings,
  setModSetting,
  settingRulesFor,
  settingsOfSelected,
  usesDefaultConfiguration,
  withSelectedModSetting,
  type ModSettingValue,
  type ModSettingValues,
} from './modSettings.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

/** 规则表里每一对 (模式, mod)。期望值一律从规则表读，不在测试里手抄第二遍。 */
function pairs(): { mode: RulesetId; acronym: string; settings: readonly SettingRule[] }[] {
  return MOD_SETTING_RULES.flatMap((entry) => entry.rulesets.map((mode) => ({ mode, acronym: entry.acronym, settings: entry.settings })))
}

function settingOf(mode: RulesetId, acronym: string, key: string): SettingRule {
  const rule = settingRulesFor(mode, acronym).find((r) => r.key === key)
  if (rule === undefined) throw new Error(`${mode}/${acronym} 没有设置 ${key}`)
  return rule
}

function numberOf(mode: RulesetId, acronym: string, key: string): NumberSettingRule {
  const rule = settingOf(mode, acronym, key)
  if (rule.kind !== 'double' && rule.kind !== 'float' && rule.kind !== 'int') throw new Error(`${mode}/${acronym}.${key} 不是数字设置`)
  return rule
}

/** 一个与默认值不同的值（用来做往返测试）。 */
function nonDefault(rule: SettingRule): ModSettingValue {
  if (rule.kind === 'bool') return !rule.default
  if (rule.kind === 'enum') {
    const other = rule.members.find((m) => m.value !== rule.default)
    if (other === undefined) throw new Error(`${rule.key} 没有第二个成员`)
    return other.value
  }
  if (rule.kind === 'seed') return 12345
  if (rule.kind === 'difficulty') return rule.max
  return rule.max
}

// ---- 规则表自身 ---------------------------------------------------------------------------------

test('规则表：同一模式里每个 mod 只登记一次，设置键在一个 mod 里不重复', () => {
  for (const mode of MODES) {
    const entries = MOD_SETTING_RULES.filter((e) => e.rulesets.includes(mode))
    const acronyms = entries.map((e) => e.acronym)
    assert.equal(new Set(acronyms).size, acronyms.length, `${mode} 下 mod 缩写重复`)
    for (const entry of entries) {
      const keys = entry.settings.map((s) => s.key)
      assert.equal(new Set(keys).size, keys.length, `${mode}/${entry.acronym} 设置键重复`)
    }
  }
})

test('规则表：数字设置的默认值在域内；域的两端与默认值都在精度格上（取值后不变）', () => {
  for (const { mode, acronym, settings } of pairs()) {
    for (const rule of settings) {
      if (rule.kind !== 'double' && rule.kind !== 'float' && rule.kind !== 'int') continue
      const where = `${mode}/${acronym}.${rule.key}`
      assert.ok(rule.min <= rule.default && rule.default <= rule.max, where)
      assert.equal(normalizeNumberSetting(rule, rule.default, rule.min, rule.max), rule.default, `${where} 默认值`)
      assert.equal(normalizeNumberSetting(rule, rule.min, rule.min, rule.max), rule.min, `${where} 下限`)
      assert.equal(normalizeNumberSetting(rule, rule.max, rule.min, rule.max), rule.max, `${where} 上限`)
    }
  }
})

test('规则表：只有 WU / WD / AS 的 adjust_pitch 不露出面板（DT / HT 的自 23c 露出）', () => {
  for (const { mode, acronym, settings } of pairs()) {
    for (const rule of settings) {
      const hidden = rule.key === 'adjust_pitch' && ['WU', 'WD', 'AS'].includes(acronym)
      assert.equal(rule.panelVisible, !hidden, `${mode}/${acronym}.${rule.key}`)
    }
  }
  assert.ok(settingOf('osu', 'DT', 'adjust_pitch').key === 'adjust_pitch')
})

test('规则表：本仓目录里没有 SettingSource 的 mod 没有设置项（HR、AP、AL、SG、FI，以及 HD 在非 osu 模式）', () => {
  for (const mode of MODES) {
    for (const acronym of ['HR', 'AP', 'AL', 'SG', 'FI']) assert.deepEqual(settingRulesFor(mode, acronym), [], `${mode}/${acronym}`)
  }
  for (const mode of ['taiko', 'catch', 'mania'] as const) assert.deepEqual(settingRulesFor(mode, 'HD'), [], `${mode}/HD`)
  assert.deepEqual(settingRulesFor('taiko', 'EZ'), [], 'TaikoModEasy 没有 Retries')
  assert.deepEqual(settingRulesFor('catch', 'AS'), [], '官方 catch 没有注册 AS')
  assert.deepEqual(settingRulesFor('osu', 'CO'), [], 'CO 只在 mania')
})

test('规则表（#158）：osu 的 RX 有 Perfect timing（布尔、默认关，OsuModRelax.cs:25-26，tag 2026.1204.0-tachyon）；taiko、catch 的 RX 没有设置', () => {
  assert.deepEqual(settingRulesFor('osu', 'RX'), [settingOf('osu', 'RX', 'perfect_timing')])
  const rule = settingOf('osu', 'RX', 'perfect_timing')
  assert.equal(rule.kind, 'bool')
  assert.equal(rule.default, false)
  assert.equal(rule.label, 'Perfect timing')
  for (const mode of ['taiko', 'catch'] as const) assert.deepEqual(settingRulesFor(mode, 'RX'), [], `${mode}/RX`)
  // APIMod 只写非默认值（APIMod.cs:36-47）：关着时线上为空，打开时写 perfect_timing: true，读回相同。
  assert.deepEqual(serializeModSettings('osu', 'RX', defaultModSettings('osu', 'RX')), {})
  const on = setModSetting('osu', 'RX', defaultModSettings('osu', 'RX'), 'perfect_timing', true)
  assert.deepEqual(serializeModSettings('osu', 'RX', on), { perfect_timing: true })
  assert.deepEqual(deserializeModSettings('osu', 'RX', { perfect_timing: true }), on)
})

// ---- 默认值与域 ---------------------------------------------------------------------------------

test('规则表：SD / PF 的四项设置：布尔，默认值照官方钉住（这里不从规则表读；表里改错了这里要红）', () => {
  // 官方默认：ModFailCondition.cs:16-17 的 Restart 是 new BindableBool()，即关；ModPerfect.cs:28 在构造里改成开。
  // OsuModSuddenDeath.cs:22-23 的 FailOnSliderTail 与 ManiaModPerfect.cs:14-15 的 RequirePerfectHits 都是 new BindableBool()，即关。
  for (const mode of MODES) {
    const sdRestart = settingOf(mode, 'SD', 'restart')
    assert.equal(sdRestart.kind, 'bool', `${mode}/SD.restart 类型`)
    assert.equal(sdRestart.default, false, `${mode}/SD.restart 默认值`)
    const pfRestart = settingOf(mode, 'PF', 'restart')
    assert.equal(pfRestart.kind, 'bool', `${mode}/PF.restart 类型`)
    assert.equal(pfRestart.default, true, `${mode}/PF.restart 默认值`)
  }
  const sliderTail = settingOf('osu', 'SD', 'fail_on_slider_tail')
  assert.equal(sliderTail.kind, 'bool', 'osu/SD.fail_on_slider_tail 类型')
  assert.equal(sliderTail.default, false, 'osu/SD.fail_on_slider_tail 默认值')
  const perfectHits = settingOf('mania', 'PF', 'require_perfect_hits')
  assert.equal(perfectHits.kind, 'bool', 'mania/PF.require_perfect_hits 类型')
  assert.equal(perfectHits.default, false, 'mania/PF.require_perfect_hits 默认值')
})

test('规则表：SD 的 fail_on_slider_tail 只在 osu，PF 的 require_perfect_hits 只在 mania（其余子类的 SD / PF 没有 SettingSource）', () => {
  assert.deepEqual(settingRulesFor('osu', 'SD').map((r) => r.key), ['fail_on_slider_tail', 'restart'])
  for (const mode of ['taiko', 'catch', 'mania'] as const) assert.deepEqual(settingRulesFor(mode, 'SD').map((r) => r.key), ['restart'], `${mode}/SD`)
  assert.deepEqual(settingRulesFor('mania', 'PF').map((r) => r.key), ['require_perfect_hits', 'restart'])
  for (const mode of ['osu', 'taiko', 'catch'] as const) assert.deepEqual(settingRulesFor(mode, 'PF').map((r) => r.key), ['restart'], `${mode}/PF`)
})

test('每个设置项的默认值等于规则表（模型的默认值接线）', () => {
  for (const { mode, acronym, settings } of pairs()) {
    const values = defaultModSettings(mode, acronym)
    assert.deepEqual(Object.keys(values).sort(), settings.map((s) => s.key).sort(), `${mode}/${acronym} 键集合`)
    for (const rule of settings) {
      assert.equal(values[rule.key], rule.default, `${mode}/${acronym}.${rule.key}`)
    }
  }
})

test('每个数字设置项的域等于规则表：低于下限钳到下限，高于上限钳到上限', () => {
  for (const { mode, acronym, settings } of pairs()) {
    for (const rule of settings) {
      if (rule.kind !== 'double' && rule.kind !== 'float' && rule.kind !== 'int') continue
      const where = `${mode}/${acronym}.${rule.key}`
      if (rule.key === 'mute_combo_count') continue // 下限随 inverse_muting 变，见联动用例
      assert.equal(normalizeNumberSetting(rule, rule.min - 1000, rule.min, rule.max), rule.min, `${where} 下溢`)
      assert.equal(normalizeNumberSetting(rule, rule.max + 1000, rule.min, rule.max), rule.max, `${where} 上溢`)
    }
  }
})

// ---- 取值规则：钳位与取整 -----------------------------------------------------------------------

test('数值取值：超出域先钳到域，再取整', () => {
  const speed = numberOf('osu', 'DT', 'speed_change')
  assert.equal(normalizeNumberSetting(speed, speed.max + 7, speed.min, speed.max), speed.max)
  assert.equal(normalizeNumberSetting(speed, speed.min - 7, speed.min, speed.max), speed.min)
  const accuracy = numberOf('osu', 'AC', 'minimum_accuracy')
  assert.equal(normalizeNumberSetting(accuracy, accuracy.max + 0.0006, accuracy.min, accuracy.max), accuracy.max)
  assert.equal(normalizeNumberSetting(accuracy, accuracy.min - 0.1, accuracy.min, accuracy.max), accuracy.min)
})

test('数值取值：按精度取整，中点银行家舍入（官方 Math.Round 的默认），十进制精确', () => {
  const speed = numberOf('osu', 'DT', 'speed_change') // 精度 0.01
  // 1.515 / 0.01 = 151.5 → 偶数 152。JS 的 1.515 / 0.01 = 151.49999999999997，朴素 Math.round 会得到 1.51。
  assert.equal(normalizeNumberSetting(speed, 1.515, speed.min, speed.max), 1.52)
  assert.equal(normalizeNumberSetting(speed, 1.525, speed.min, speed.max), 1.52) // 152.5 → 152
  assert.equal(normalizeNumberSetting(speed, 1.505, speed.min, speed.max), 1.5) // 150.5 → 150
  assert.equal(normalizeNumberSetting(speed, 1.5149, speed.min, speed.max), 1.51)
  assert.equal(normalizeNumberSetting(speed, 1.5151, speed.min, speed.max), 1.52)

  const delay = numberOf('osu', 'FL', 'follow_delay') // 精度 120，中点 300 → 2.5 → 2 → 240（官方注释里的例子）
  assert.equal(normalizeNumberSetting(delay, 300, delay.min, delay.max), 240)
  assert.equal(normalizeNumberSetting(delay, 360, delay.min, delay.max), 360)
  assert.equal(normalizeNumberSetting(delay, 420, delay.min, delay.max), 480) // 3.5 → 4
  assert.equal(normalizeNumberSetting(delay, delay.min - 20, delay.min, delay.max), delay.min)

  const coverage = numberOf('mania', 'CO', 'coverage') // float，精度 0.1
  assert.equal(normalizeNumberSetting(coverage, 0.25, coverage.min, coverage.max), 0.2) // 2.5 → 2
  assert.equal(normalizeNumberSetting(coverage, 0.35, coverage.min, coverage.max), 0.4) // 3.5 → 4

  const accuracy = numberOf('osu', 'AC', 'minimum_accuracy') // 精度 0.001
  assert.equal(normalizeNumberSetting(accuracy, 0.8555, accuracy.min, accuracy.max), 0.856) // 855.5 → 856
  assert.equal(normalizeNumberSetting(accuracy, 0.8545, accuracy.min, accuracy.max), 0.854) // 854.5 → 854

  const retries = numberOf('osu', 'EZ', 'retries') // int，精度 1
  assert.equal(normalizeNumberSetting(retries, 2.5, retries.min, retries.max), 2)
  assert.equal(normalizeNumberSetting(retries, 3.5, retries.min, retries.max), 4)
  assert.equal(normalizeNumberSetting(retries, retries.max + 1, retries.min, retries.max), retries.max)
})

test('IsDefault：数字用 Precision / 2 的容差，布尔、枚举相等', () => {
  const speed = numberOf('osu', 'DT', 'speed_change')
  assert.equal(isDefaultSetting(speed, speed.default), true)
  assert.equal(isDefaultSetting(speed, speed.default + speed.precision / 4), true) // 差 ≤ Precision / 2
  assert.equal(isDefaultSetting(speed, speed.default + speed.precision), false)
  const pitch = settingOf('osu', 'DT', 'adjust_pitch')
  if (pitch.kind !== 'bool') throw new Error('adjust_pitch 应为布尔')
  assert.equal(isDefaultSetting(pitch, pitch.default), true)
  assert.equal(isDefaultSetting(pitch, !pitch.default), false)
  const mode = settingOf('osu', 'AC', 'accuracy_judge_mode')
  if (mode.kind !== 'enum') throw new Error('accuracy_judge_mode 应为枚举')
  assert.equal(isDefaultSetting(mode, mode.default), true)
  assert.equal(isDefaultSetting(mode, nonDefault(mode)), false)
})

// ---- 联动（官方 BindValueChanged）---------------------------------------------------------------

test('WU 联动：初始 ≥ 终止时，终止 = 新初始 + 终止精度（ModWindUp.cs:40-44）', () => {
  const values = setModSetting('osu', 'WU', defaultModSettings('osu', 'WU'), 'initial_rate', 1.8)
  assert.equal(values.initial_rate, 1.8)
  assert.equal(values.final_rate, 1.81)
})

test('WU 联动：终止 ≤ 初始时，初始 = 新终止 − 初始精度（ModWindUp.cs:46-50）', () => {
  const values = setModSetting('osu', 'WU', defaultModSettings('osu', 'WU'), 'final_rate', 0.9)
  assert.equal(values.final_rate, 0.9)
  assert.equal(values.initial_rate, 0.89)
})

test('WD 联动：初始压到域的下限以下时，初始先钳到自己的下限，终止跟到 初始下限 − 终止精度（ModWindDown.cs:40-44，域的钳位在联动内生效）', () => {
  const initial = numberOf('osu', 'WD', 'initial_rate')
  const final = numberOf('osu', 'WD', 'final_rate')
  const values = setModSetting('osu', 'WD', defaultModSettings('osu', 'WD'), 'initial_rate', initial.min - 1)
  assert.equal(values.initial_rate, initial.min)
  assert.equal(values.final_rate, final.min) // initial.min − final.precision 恰好是终止的下限
})

test('WD 联动：终止 ≥ 初始时，初始 = 新终止 + 初始精度（ModWindDown.cs:46-50）', () => {
  const values = setModSetting('osu', 'WD', defaultModSettings('osu', 'WD'), 'final_rate', 1.5)
  assert.equal(values.final_rate, 1.5)
  assert.equal(values.initial_rate, 1.51)
})

test('MU 联动：下限随 inverse_muting（ModMuted.cs:58）：反转时 0 被钳到 1；关掉后下限回到 0 但值保持 1', () => {
  const combo = numberOf('osu', 'MU', 'mute_combo_count')
  const base = defaultModSettings('osu', 'MU')
  assert.equal(setModSetting('osu', 'MU', base, 'mute_combo_count', combo.min).mute_combo_count, combo.min)
  const inverted = setModSetting('osu', 'MU', base, 'inverse_muting', true)
  assert.equal(inverted.mute_combo_count, combo.default)
  assert.equal(setModSetting('osu', 'MU', inverted, 'mute_combo_count', 0).mute_combo_count, 1) // 反转时的下限是 1（ModMuted.cs:58）
  const zeroed = setModSetting('osu', 'MU', { ...base, mute_combo_count: combo.min }, 'inverse_muting', true)
  assert.equal(zeroed.mute_combo_count, 1)
  const released = setModSetting('osu', 'MU', zeroed, 'inverse_muting', false)
  assert.equal(released.mute_combo_count, 1)
  assert.equal(setModSetting('osu', 'MU', base, 'mute_combo_count', combo.max + 100).mute_combo_count, combo.max)
})

test('值没变时不跑联动，返回的对象内容不变', () => {
  const base = defaultModSettings('osu', 'WU')
  const initial = numberOf('osu', 'WU', 'initial_rate')
  assert.deepEqual(setModSetting('osu', 'WU', base, 'initial_rate', initial.default), base)
})

// ---- 序列化（APIMod）---------------------------------------------------------------------------

test('序列化：全默认时线上形状为空（APIMod.cs:80，settings 不写）', () => {
  for (const { mode, acronym } of pairs()) {
    assert.deepEqual(serializeModSettings(mode, acronym, defaultModSettings(mode, acronym)), {}, `${mode}/${acronym}`)
  }
})

test('序列化：只写非默认值，键是 snake_case，按规则表顺序', () => {
  const values = setModSetting('osu', 'DT', defaultModSettings('osu', 'DT'), 'speed_change', 1.25)
  assert.deepEqual(serializeModSettings('osu', 'DT', values), { speed_change: 1.25 })
  const both = setModSetting('osu', 'DT', values, 'adjust_pitch', true)
  assert.deepEqual(Object.keys(serializeModSettings('osu', 'DT', both)), ['speed_change', 'adjust_pitch'])
})

test('序列化：枚举写官方底层整数（APIMod 写的是 GetUnderlyingSettingValue）', () => {
  const ac = setModSetting('osu', 'AC', defaultModSettings('osu', 'AC'), 'accuracy_judge_mode', 'standard')
  assert.deepEqual(serializeModSettings('osu', 'AC', ac), { accuracy_judge_mode: 1 })
  const cover = setModSetting('mania', 'CO', defaultModSettings('mania', 'CO'), 'direction', 'againstScroll')
  assert.deepEqual(serializeModSettings('mania', 'CO', cover), { direction: 1 })
})

test('序列化：PF 全默认时线上形状为 {}；restart 关掉时写出 {"restart":false}（官方默认开，ModPerfect.cs:28）', () => {
  for (const mode of MODES) {
    assert.deepEqual(serializeModSettings(mode, 'PF', defaultModSettings(mode, 'PF')), {}, `${mode}/PF 全默认`)
    const off = setModSetting(mode, 'PF', defaultModSettings(mode, 'PF'), 'restart', false)
    assert.equal(JSON.stringify(serializeModSettings(mode, 'PF', off)), '{"restart":false}', `${mode}/PF restart=false`)
  }
})

test('序列化：SD 的 restart 开时写出；osu 的 fail_on_slider_tail 与 restart 都开时按规则表顺序（派生类先于基类）', () => {
  const restartOnly = setModSetting('taiko', 'SD', defaultModSettings('taiko', 'SD'), 'restart', true)
  assert.deepEqual(serializeModSettings('taiko', 'SD', restartOnly), { restart: true })
  const both = setModSetting('osu', 'SD', setModSetting('osu', 'SD', defaultModSettings('osu', 'SD'), 'restart', true), 'fail_on_slider_tail', true)
  assert.deepEqual(Object.keys(serializeModSettings('osu', 'SD', both)), ['fail_on_slider_tail', 'restart'])
  assert.deepEqual(serializeModSettings('osu', 'SD', both), { fail_on_slider_tail: true, restart: true })
})

test('反序列化：PF 缺 restart 键时取默认开；{"restart":false} 读回为关；mania 缺 require_perfect_hits 时取默认关', () => {
  assert.equal(deserializeModSettings('osu', 'PF', {}).restart, true)
  assert.equal(deserializeModSettings('osu', 'PF', { restart: false }).restart, false)
  assert.equal(deserializeModSettings('mania', 'PF', { restart: false }).require_perfect_hits, false)
})

test('序列化往返：每个设置项都改成非默认值，序列化 → JSON → 反序列化后逐键相等', () => {
  for (const { mode, acronym, settings } of pairs()) {
    let values = defaultModSettings(mode, acronym)
    for (const rule of settings) values = setModSetting(mode, acronym, values, rule.key, nonDefault(rule))
    const wire = serializeModSettings(mode, acronym, values)
    const back = deserializeModSettings(mode, acronym, JSON.parse(JSON.stringify(wire)) as Record<string, unknown>)
    assert.deepEqual(back, values, `${mode}/${acronym} 往返`)
  }
})

test('反序列化：不认识的键忽略；越界的值钳到域；类型不对或枚举整数未定义保持默认', () => {
  const dt = (wire: Record<string, unknown>): ModSettingValues => deserializeModSettings('osu', 'DT', wire)
  assert.deepEqual(dt({ speed_change: 1.25, nope: 3 }), { ...defaultModSettings('osu', 'DT'), speed_change: 1.25 })
  assert.equal(dt({ speed_change: 9 }).speed_change, 2)
  assert.equal(dt({ speed_change: -1 }).speed_change, 1.01)
  assert.deepEqual(dt({ speed_change: 'fast', adjust_pitch: 1 }), defaultModSettings('osu', 'DT'))
  assert.deepEqual(dt({ speed_change: Number.NaN }), defaultModSettings('osu', 'DT'))
  const ac = deserializeModSettings('osu', 'AC', { accuracy_judge_mode: 7 })
  assert.equal(ac.accuracy_judge_mode, 'maximumAchievable')
  assert.deepEqual(deserializeModSettings('osu', 'DT', {}), defaultModSettings('osu', 'DT'))
  assert.deepEqual(deserializeModSettings('osu', 'DT', undefined), defaultModSettings('osu', 'DT'))
})

// ---- 视图（ModSettingsView）-------------------------------------------------------------------

test('视图：全默认 → usesDefaultConfiguration 为真；改一个 → 为假且只有那个键不是默认', () => {
  const base = defaultModSettings('osu', 'DT')
  const plain = modSettingsViewFor('osu', 'DT', base)
  assert.equal(plain.usesDefaultConfiguration, true)
  assert.equal(plain.isDefault('speed_change'), true)
  assert.equal(plain.isDefault('nope'), true)

  const changed = modSettingsViewFor('osu', 'DT', setModSetting('osu', 'DT', base, 'speed_change', 1.25))
  assert.equal(changed.usesDefaultConfiguration, false)
  assert.equal(changed.isDefault('speed_change'), false)
  assert.equal(changed.isDefault('adjust_pitch'), true)
})

test('视图：没有设置项的 mod 视为默认配置（官方 UsesDefaultConfiguration 对空集合为真）', () => {
  assert.equal(usesDefaultConfiguration('osu', 'HR', defaultModSettings('osu', 'HR')), true)
})

// ---- 选中集合 -----------------------------------------------------------------------------------

test('选中集合：没有条目的 mod 取默认；写入返回新集合，不改原对象', () => {
  const before = {}
  assert.deepEqual(settingsOfSelected('osu', before, 'DT'), defaultModSettings('osu', 'DT'))
  const after = withSelectedModSetting('osu', before, 'DT', 'speed_change', 1.25)
  assert.equal(settingsOfSelected('osu', after, 'DT').speed_change, 1.25)
  assert.deepEqual(before, {})
  assert.equal(modSettingsViewOfSelected('osu', before, 'DT').usesDefaultConfiguration, true)
  assert.equal(modSettingsViewOfSelected('osu', after, 'DT').usesDefaultConfiguration, false)
  assert.equal(modSettingsViewOfSelected('osu', after, 'DT').isDefault('speed_change'), false)
})

test('选中集合：存 → 读逐字段相等，只写选中的 mod 与有非默认值的 mod', () => {
  let selected = withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.25)
  selected = withSelectedModSetting('osu', selected, 'AC', 'accuracy_judge_mode', 'standard')
  const wire = serializeSelectedModSettings('osu', ['DT', 'HR', 'AC', 'MU'], selected)
  assert.deepEqual(wire, { DT: { speed_change: 1.25 }, AC: { accuracy_judge_mode: 1 } })
  const back = deserializeSelectedModSettings('osu', JSON.parse(JSON.stringify(wire)) as Record<string, unknown>)
  for (const acronym of ['DT', 'AC', 'MU']) {
    assert.deepEqual(settingsOfSelected('osu', back, acronym), settingsOfSelected('osu', selected, acronym), acronym)
  }
  assert.deepEqual(Object.keys(back).sort(), ['AC', 'DT'])
})

test('选中集合：线上形状里没有设置项的 mod 不进集合；不认识的缩写忽略', () => {
  const back = deserializeSelectedModSettings('osu', { DT: { speed_change: 1.25 }, ZZ: { x: 1 }, HR: { x: 1 } })
  assert.deepEqual(Object.keys(back), ['DT'])
  assert.deepEqual(deserializeSelectedModSettings('osu', undefined), {})
})
