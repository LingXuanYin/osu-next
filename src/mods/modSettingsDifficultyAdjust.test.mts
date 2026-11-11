// 22f 段 B：DA（Difficulty Adjust）、RD（Random）、MR（Mirror）的设置项——可空默认（官方 `DifficultyBindable`、`Bindable<int?>`）、
// 域与精度、序列化与联动。期望值手写，出处是官方 pinned-b11b274d 的源码行，不从规则表读。
//
//   DA 基类 `osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs:38-59`：HP Drain、Accuracy（OD）、Extended Limits；`DifficultyBindable.cs`
//   osu  `OsuModDifficultyAdjust.cs:21-40`：CS、AR（AR 扩展域下限 −10）
//   taiko `TaikoModDifficultyAdjust.cs:15-22`：Scroll Speed（0.25–4，精度 0.05，无扩展）
//   catch `CatchModDifficultyAdjust.cs:17-38`：CS、AR、Spicy Patterns（HardRockOffsets）
//   mania `ManiaModDifficultyAdjust.cs:10-19`：OD 扩展域 −15…15
//   RD `ModRandom.cs:19-20`（Seed，`Bindable<int?>`）；osu `OsuModRandom.cs:30-36`（AngleSharpness 7，1–10，精度 0.1）
//   MR osu `OsuModMirror.cs:20-21,44-49`（Reflection：Horizontal 0、Vertical 1、Both 2）；catch、mania 没有设置项
//
// 设置面板的取值顺序：`GetOrderedSettingsSourceProperties`（SettingSourceAttribute.cs:276-279）——有 OrderPosition 的升序在前，其余按反射顺序（派生类先于基类）。
// DA：CS(0)、HP(1)、OD(2)、AR/Scroll Speed(3)，然后 Extended Limits（基类）；catch 的 HardRockOffsets 是派生类声明、在基类的 Extended Limits 之前。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import {
  deserializeModSettings,
  difficultySettingBounds,
  isDefaultSetting,
  nullableNumberSettingOfSelected,
  serializeModSettings,
  setModSetting,
  settingRulesFor,
  defaultModSettings,
  usesDefaultConfiguration,
  withSelectedModSetting,
  modsWithSettings,
} from './modSettings.ts'

interface Expected {
  readonly key: string
  readonly kind: string
  readonly min?: number
  readonly max?: number
  readonly extendedMin?: number
  readonly extendedMax?: number
  readonly precision?: number
}

const DIFFICULTY = (key: string, min: number, max: number, extendedMax: number, extendedMin?: number): Expected => ({
  key,
  kind: 'difficulty',
  min,
  max,
  extendedMax,
  ...(extendedMin === undefined ? {} : { extendedMin }),
  precision: 0.1,
})

const DA_RULES: Readonly<Record<RulesetId, readonly Expected[]>> = {
  osu: [
    DIFFICULTY('circle_size', 0, 10, 11),
    DIFFICULTY('drain_rate', 0, 10, 11),
    DIFFICULTY('overall_difficulty', 0, 10, 11),
    DIFFICULTY('approach_rate', 0, 10, 11, -10),
    { key: 'extended_limits', kind: 'bool' },
  ],
  taiko: [
    DIFFICULTY('drain_rate', 0, 10, 11),
    DIFFICULTY('overall_difficulty', 0, 10, 11),
    { key: 'scroll_speed', kind: 'difficulty', min: 0.25, max: 4, precision: 0.05 },
    { key: 'extended_limits', kind: 'bool' },
  ],
  catch: [
    DIFFICULTY('circle_size', 0, 10, 11),
    DIFFICULTY('drain_rate', 0, 10, 11),
    DIFFICULTY('overall_difficulty', 0, 10, 11),
    DIFFICULTY('approach_rate', 0, 10, 11),
    { key: 'hard_rock_offsets', kind: 'bool' },
    { key: 'extended_limits', kind: 'bool' },
  ],
  mania: [
    DIFFICULTY('drain_rate', 0, 10, 11),
    DIFFICULTY('overall_difficulty', 0, 10, 15, -15),
    { key: 'extended_limits', kind: 'bool' },
  ],
}

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`DA 的规则：${mode} 的设置项、顺序、域、精度照官方，数值项默认为空`, () => {
    const rules = settingRulesFor(mode, 'DA')
    assert.deepEqual(rules.map((r) => r.key), DA_RULES[mode].map((e) => e.key))
    rules.forEach((rule, i) => {
      const e = DA_RULES[mode][i]!
      assert.equal(rule.kind, e.kind, rule.key)
      if (e.kind === 'bool') {
        assert.equal(rule.default, false, `${rule.key} 默认`)
        return
      }
      assert.equal(rule.default, null, `${rule.key} 默认为空（沿用谱面）`)
      assert.ok(rule.kind === 'difficulty')
      assert.equal(rule.min, e.min, `${rule.key} min`)
      assert.equal(rule.max, e.max, `${rule.key} max`)
      assert.equal(rule.extendedMin, e.extendedMin, `${rule.key} extendedMin`)
      assert.equal(rule.extendedMax, e.extendedMax, `${rule.key} extendedMax`)
      assert.equal(rule.precision, e.precision, `${rule.key} precision`)
      assert.equal(rule.panelVisible, true, `${rule.key} 面板露出`)
    })
  })
}

test('DA 的规则：数值项各读谱面的哪个难度值（官方 ReadCurrentFromDifficulty）；Scroll Speed 恒为 1', () => {
  const readFrom = (mode: RulesetId, key: string): unknown => {
    const rule = settingRulesFor(mode, 'DA').find((r) => r.key === key)
    assert.ok(rule && rule.kind === 'difficulty')
    return rule.readFrom
  }
  assert.equal(readFrom('osu', 'circle_size'), 'circleSize')
  assert.equal(readFrom('osu', 'approach_rate'), 'approachRate')
  assert.equal(readFrom('osu', 'overall_difficulty'), 'overallDifficulty')
  assert.equal(readFrom('osu', 'drain_rate'), 'hpDrainRate')
  assert.equal(readFrom('taiko', 'scroll_speed'), null)
})

test('RD 的规则：Seed 是可空整数（osu、taiko、mania），默认空；osu 另有 AngleSharpness（7，1–10，精度 0.1），派生类先于基类', () => {
  for (const mode of ['osu', 'taiko', 'mania'] as const) {
    const seed = settingRulesFor(mode, 'RD').find((r) => r.key === 'seed')
    assert.ok(seed && seed.kind === 'seed', `${mode} 的 Seed`)
    assert.equal(seed.default, null)
    assert.equal(seed.panelVisible, true)
  }
  assert.deepEqual(settingRulesFor('osu', 'RD').map((r) => r.key), ['angle_sharpness', 'seed'])
  assert.deepEqual(settingRulesFor('taiko', 'RD').map((r) => r.key), ['seed'])
  assert.deepEqual(settingRulesFor('mania', 'RD').map((r) => r.key), ['seed'])
  assert.deepEqual(settingRulesFor('catch', 'RD'), [], 'catch 没有 RD')
  const sharp = settingRulesFor('osu', 'RD')[0]!
  assert.ok(sharp.kind === 'float')
  assert.deepEqual([sharp.default, sharp.min, sharp.max, sharp.precision], [7, 1, 10, 0.1])
})

test('MR 的规则：osu 有 Reflection（水平 0、垂直 1、两者 2，默认水平）；catch、mania 没有设置项', () => {
  const rules = settingRulesFor('osu', 'MR')
  assert.deepEqual(rules.map((r) => r.key), ['reflection'])
  const reflection = rules[0]!
  assert.ok(reflection.kind === 'enum')
  assert.equal(reflection.default, 'horizontal')
  assert.deepEqual(reflection.members.map((m) => [m.value, m.official]), [['horizontal', 0], ['vertical', 1], ['both', 2]])
  assert.deepEqual(settingRulesFor('catch', 'MR'), [])
  assert.deepEqual(settingRulesFor('mania', 'MR'), [])
  assert.deepEqual(settingRulesFor('taiko', 'MR'), [], 'taiko 没有 MR')
})

// ---- 取值 --------------------------------------------------------------------------------------

test('DA 的值：全默认时每项为空；设值不按精度取整（DifficultyBindable 是 Bindable<float?>，没有舍入）', () => {
  const values = defaultModSettings('osu', 'DA')
  assert.equal(values.circle_size, null)
  assert.equal(values.extended_limits, false)
  const set = setModSetting('osu', 'DA', values, 'overall_difficulty', 7.35)
  assert.equal(set.overall_difficulty, 7.35)
  assert.equal(set.circle_size, null, '别的项不动')
})

test('DA 的值：写入先钳到扩展域（DifficultyBindable.cs:120-126），即使 Extended Limits 没开；域外的值钳到扩展域边界', () => {
  const clampOf = (mode: RulesetId, key: string, raw: number): unknown => setModSetting(mode, 'DA', defaultModSettings(mode, 'DA'), key, raw)[key]
  assert.equal(clampOf('osu', 'circle_size', 11), 11)
  assert.equal(clampOf('osu', 'circle_size', 12), 11)
  assert.equal(clampOf('osu', 'circle_size', -1), 0, 'CS 没有扩展下限')
  assert.equal(clampOf('osu', 'approach_rate', -12), -10)
  assert.equal(clampOf('osu', 'approach_rate', -10), -10)
  assert.equal(clampOf('mania', 'overall_difficulty', 20), 15)
  assert.equal(clampOf('mania', 'overall_difficulty', -20), -15)
  assert.equal(clampOf('taiko', 'scroll_speed', 5), 4, 'Scroll Speed 没有扩展域')
  assert.equal(clampOf('taiko', 'scroll_speed', 0.1), 0.25)
  assert.equal(clampOf('taiko', 'drain_rate', 11), 11)
})

test('DA 的值：关掉 Extended Limits 时，超出非扩展域的值被收回到非扩展域（控件绑定的 CurrentNumber 被重新钳位，DifficultyBindable.cs:132-136）', () => {
  let v = setModSetting('osu', 'DA', defaultModSettings('osu', 'DA'), 'extended_limits', true)
  v = setModSetting('osu', 'DA', v, 'circle_size', 11)
  v = setModSetting('osu', 'DA', v, 'approach_rate', -7)
  v = setModSetting('osu', 'DA', v, 'overall_difficulty', 6)
  assert.deepEqual([v.circle_size, v.approach_rate, v.overall_difficulty], [11, -7, 6])
  v = setModSetting('osu', 'DA', v, 'extended_limits', false)
  assert.deepEqual([v.circle_size, v.approach_rate, v.overall_difficulty], [10, 0, 6])
  assert.equal(v.drain_rate, null, '空仍然是空')
})

test('DA 的值：设为 null 回到默认', () => {
  let v = setModSetting('osu', 'DA', defaultModSettings('osu', 'DA'), 'approach_rate', 9)
  v = setModSetting('osu', 'DA', v, 'approach_rate', null)
  assert.equal(v.approach_rate, null)
  assert.equal(usesDefaultConfiguration('osu', 'DA', v), true)
})

test('滑块的域：Extended Limits 关时是非扩展域，开时是扩展域；已有的值超出非扩展域时域跟着放宽到它（DifficultyBindable 对 CurrentNumber 的扩张）', () => {
  const rule = settingRulesFor('osu', 'DA').find((r) => r.key === 'approach_rate')!
  assert.ok(rule.kind === 'difficulty')
  const off = defaultModSettings('osu', 'DA')
  assert.deepEqual(difficultySettingBounds(rule, off), { min: 0, max: 10 })
  const on = setModSetting('osu', 'DA', off, 'extended_limits', true)
  assert.deepEqual(difficultySettingBounds(rule, on), { min: -10, max: 11 })
  const wire = deserializeModSettings('osu', 'DA', { approach_rate: 10.5 })
  assert.equal(wire.approach_rate, 10.5)
  assert.deepEqual(difficultySettingBounds(rule, wire), { min: 0, max: 10.5 })
})

test('Seed 的值：空或 0…int.MaxValue 的整数；非整数与越界抛错（调用方的错）', () => {
  const base = defaultModSettings('osu', 'RD')
  assert.equal(base.seed, null)
  assert.equal(setModSetting('osu', 'RD', base, 'seed', 0).seed, 0)
  assert.equal(setModSetting('osu', 'RD', base, 'seed', 2147483647).seed, 2147483647)
  assert.equal(setModSetting('osu', 'RD', setModSetting('osu', 'RD', base, 'seed', 5), 'seed', null).seed, null)
  assert.throws(() => setModSetting('osu', 'RD', base, 'seed', 1.5))
  assert.throws(() => setModSetting('osu', 'RD', base, 'seed', 2147483648))
})

// ---- IsDefault、序列化 ------------------------------------------------------------------------

test('IsDefault：数值项为空才是默认（设成与谱面相同的值也不是默认，Bindable<float?>.IsDefault 比的是 Value 与 null）', () => {
  const rule = settingRulesFor('osu', 'DA').find((r) => r.key === 'circle_size')!
  assert.equal(isDefaultSetting(rule, null), true)
  assert.equal(isDefaultSetting(rule, 4), false)
  assert.equal(isDefaultSetting(rule, 0), false)
  const seed = settingRulesFor('osu', 'RD').find((r) => r.key === 'seed')!
  assert.equal(isDefaultSetting(seed, null), true)
  assert.equal(isDefaultSetting(seed, 0), false)
})

test('序列化（APIMod.cs:36-47）：空的数值项不写；设了的写数字；全默认时 {}', () => {
  assert.deepEqual(serializeModSettings('osu', 'DA', defaultModSettings('osu', 'DA')), {})
  const v = withSelectedModSetting('osu', withSelectedModSetting('osu', {}, 'DA', 'approach_rate', 9.5), 'DA', 'extended_limits', true)
  assert.deepEqual(serializeModSettings('osu', 'DA', v['DA']!), { approach_rate: 9.5, extended_limits: true })
  assert.deepEqual(serializeModSettings('osu', 'RD', setModSetting('osu', 'RD', defaultModSettings('osu', 'RD'), 'seed', 42)), { seed: 42 })
  assert.deepEqual(serializeModSettings('osu', 'MR', setModSetting('osu', 'MR', defaultModSettings('osu', 'MR'), 'reflection', 'both')), { reflection: 2 })
  assert.deepEqual(serializeModSettings('osu', 'MR', defaultModSettings('osu', 'MR')), {})
})

test('反序列化：DA 的数字原样读回；Seed 可以是负整数（官方 Bindable<int?>，oracle 用过 -5、-123456789）；非整数、越界、类型不对保持空', () => {
  const da = deserializeModSettings('osu', 'DA', { circle_size: 6, approach_rate: 9.5, extended_limits: false })
  assert.deepEqual([da.circle_size, da.approach_rate, da.overall_difficulty], [6, 9.5, null])
  assert.equal(deserializeModSettings('mania', 'RD', { seed: -5 }).seed, -5)
  assert.equal(deserializeModSettings('mania', 'RD', { seed: -2147483648 }).seed, -2147483648)
  for (const bad of [1.5, 2147483648, '12', true, null]) assert.equal(deserializeModSettings('mania', 'RD', { seed: bad }).seed, null, String(bad))
  assert.equal(deserializeModSettings('osu', 'DA', { circle_size: '6' }).circle_size, null)
  assert.equal(deserializeModSettings('osu', 'DA', { circle_size: null }).circle_size, null)
  assert.equal(deserializeModSettings('osu', 'MR', { reflection: 1 }).reflection, 'vertical')
})

test('序列化往返：DA、RD、MR 各项改成非默认值，序列化 → JSON → 反序列化后逐键相等', () => {
  let da = defaultModSettings('catch', 'DA')
  for (const [k, raw] of [['circle_size', 3.5], ['drain_rate', 4], ['overall_difficulty', 6.2], ['approach_rate', 9], ['hard_rock_offsets', true], ['extended_limits', true]] as const) {
    da = setModSetting('catch', 'DA', da, k, raw)
  }
  const wire = JSON.parse(JSON.stringify(serializeModSettings('catch', 'DA', da))) as Record<string, unknown>
  assert.deepEqual(deserializeModSettings('catch', 'DA', wire), da)
  const rd = setModSetting('osu', 'RD', setModSetting('osu', 'RD', defaultModSettings('osu', 'RD'), 'seed', 99), 'angle_sharpness', 3.5)
  assert.deepEqual(deserializeModSettings('osu', 'RD', JSON.parse(JSON.stringify(serializeModSettings('osu', 'RD', rd))) as Record<string, unknown>), rd)
})

test('视图与 Ranked 的基础：DA 全默认为默认配置；设了任何一项就不是', () => {
  assert.equal(usesDefaultConfiguration('osu', 'DA', defaultModSettings('osu', 'DA')), true)
  assert.equal(usesDefaultConfiguration('osu', 'DA', setModSetting('osu', 'DA', defaultModSettings('osu', 'DA'), 'drain_rate', 5)), false)
  assert.equal(usesDefaultConfiguration('osu', 'RD', setModSetting('osu', 'RD', defaultModSettings('osu', 'RD'), 'seed', 1)), false)
})

test('消费方读取：空的数值项读到 null，设了的读到数；分数倍率的键是官方属性名（camelCase），空的项不进倍率计算', () => {
  const selected = withSelectedModSetting('osu', {}, 'DA', 'approach_rate', 9)
  assert.equal(nullableNumberSettingOfSelected('osu', selected, 'DA', 'approach_rate'), 9)
  assert.equal(nullableNumberSettingOfSelected('osu', selected, 'DA', 'circle_size'), null)
  assert.equal(nullableNumberSettingOfSelected('osu', undefined, 'DA', 'circle_size'), null)
  const [da] = modsWithSettings('osu', ['DA'], selected)
  assert.equal(da!.settings.approachRate, 9)
  assert.equal(da!.settings.circleSize, null)
  assert.equal(da!.settings.drainRate, null)
  assert.equal(da!.settings.overallDifficulty, null)
  assert.equal(da!.usesDefaultConfiguration, false)
})
