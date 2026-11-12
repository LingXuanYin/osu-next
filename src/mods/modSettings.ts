// 22i 第一阶段：mod 设置的数据模型、取值与序列化。本模块只新增，不改其它文件：不碰选中集合（`activeMods.ts`）、面板、局内与回放录制，那些是第二阶段的接线。
//
// 规则（默认、域、精度、标签）全部来自 `modSettingRules.ts`，逐行带官方出处。本文件照下列官方实现写：
//   · 序列化，`osu.Game/Online/API/APIMod.cs`：
//       写（:36-47）只写 `!bindable.IsDefault` 的设置，键 = ToSnakeCase(属性名)，值 = GetUnderlyingSettingValue()
//       （数字、布尔、枚举的底层整数）；全默认时 settings 不写（:80）。
//       读（:49-78）按属性遍历：键不在字典里就跳过（:63-64），不认识的键忽略；设置失败只记日志、保持默认（:66-73）。
//   · 数字取值，`osu-framework/osu.Framework/Bindables/BindableNumber.cs:75-90`：先钳到 [MinValue, MaxValue]，
//       再在 decimal 里做 `Math.Round(x / Precision) * Precision`（银行家舍入，:84），最后 RangeConstrainedBindable 再钳一次。
//       decimal 的输入是 double 的 15 位有效数字（`decimal.CreateTruncating` 的规则，推断：未在本环境运行 .NET 验证）。
//   · IsDefault：数字用 `BindableNumber.cs:191-200`，|Value − Default| ≤ Precision / 2（`Utils/Precision.cs:86`）；
//       布尔、整数、枚举相等（`Bindable.cs:78`）。
//   · `Mod.UsesDefaultConfiguration`（`osu.Game/Rulesets/Mods/Mod.cs:147`）：全部设置都是默认值。
//   · 联动（BindValueChanged）：WU 见 `ModWindUp.cs:40-50`，WD 见 `ModWindDown.cs:40-50`，MU 见 `ModMuted.cs:58`。
//       值没变不发通知（`Bindable.cs:99`）。
//
// 线上形状 `ModSettingsWire` 就是 APIMod 的 `settings` 字典：{ 键: 数字 | 布尔 }，枚举写官方底层整数。
//
// 与官方的差异（都是有意的，写在这里，不悄悄省掉）：
//   · 类型不对的值（字符串给数字键、布尔给数字键）保持默认。官方 `Convert.ChangeType` 会把布尔转成 1/0；本仓的线上格式
//     不产生这种输入，不做这个转换。
//   · 枚举只接受已定义成员的官方整数。官方 `Enum.Parse` 还接受名字与未定义的整数；本仓没有对应的消费分支，保持默认。
//   · float 按 double 存，不模拟单精度存储；十进制舍入按 float 的 7 位有效数字做（同上面的推断）。

import type { ModSettingsView } from './catalogue.ts'
import type { RulesetId } from '../beatmap/types.ts'
import { MOD_SETTING_RULES, type DifficultySettingRule, type NumberSettingRule, type SettingRule } from './modSettingRules.ts'

/** 一个 mod 的设置值（内部形状）：数字、布尔，或枚举成员名；22f 起还有 `null`（DA 的数值项、RD 的 Seed 默认为空）。缺的键取规则表的默认值。 */
export type ModSettingValue = number | boolean | string | null
export type ModSettingValues = Readonly<Record<string, ModSettingValue>>

/** 线上形状（APIMod 的 `settings`）：只含非默认值，枚举写官方底层整数。 */
export type ModSettingsWire = Readonly<Record<string, number | boolean>>

/** 选中集合里每个 mod 的完整设置值（acronym → 值）。没有条目的 mod 取默认。 */
export type SelectedModSettings = Readonly<Record<string, ModSettingValues>>

type Draft = Record<string, ModSettingValue>

/** 某个 mod 在某个模式下的设置项，按规则表的声明顺序。没有设置项的返回空数组。 */
export function settingRulesFor(mode: RulesetId, acronym: string): readonly SettingRule[] {
  const entry = MOD_SETTING_RULES.find((e) => e.acronym === acronym && e.rulesets.includes(mode))
  return entry?.settings ?? []
}

function ruleByKey(rules: readonly SettingRule[], key: string): SettingRule | undefined {
  return rules.find((r) => r.key === key)
}

function valueOrDefault(rule: SettingRule, values: ModSettingValues): ModSettingValue {
  return values[rule.key] ?? rule.default
}

/** 全部取默认值。 */
export function defaultModSettings(mode: RulesetId, acronym: string): ModSettingValues {
  const out: Draft = {}
  for (const rule of settingRulesFor(mode, acronym)) out[rule.key] = rule.default
  return Object.freeze(out)
}

// ---- 十进制取值 ------------------------------------------------------------------------------

/** 十进制数 m × 10^e（m 是 BigInt），用来照官方 decimal 做精确的除法与舍入。 */
interface Dec {
  readonly m: bigint
  readonly e: number
}

/** 取 `sig` 位有效数字：`Convert.ToDecimal(double)` 用 15 位，`float` 用 7 位（推断，见文件头）。 */
function toDec(x: number, sig: number): Dec {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(x.toPrecision(sig))
  if (match === null) throw new Error(`Cannot convert to decimal: ${x}`)
  const sign = match[1] ?? ''
  const intPart = match[2] ?? '0'
  const frac = match[3] ?? ''
  const exp = Number(match[4] ?? '0')
  const digits = BigInt(intPart + frac)
  return { m: sign === '-' ? -digits : digits, e: exp - frac.length }
}

/** 官方 `Math.Round(x / p) * p`，在 decimal 里做，银行家舍入（MidpointRounding.ToEven）。返回最近的 double。 */
function roundToPrecision(x: Dec, p: Dec): number {
  // x / p = (x.m / p.m) × 10^(x.e − p.e)
  const shift = x.e - p.e
  let num = shift >= 0 ? x.m * 10n ** BigInt(shift) : x.m
  const den = shift >= 0 ? p.m : p.m * 10n ** BigInt(-shift)
  const negative = num < 0n
  if (negative) num = -num
  let k = num / den
  const twiceRem = 2n * (num - k * den)
  if (twiceRem > den || (twiceRem === den && k % 2n === 1n)) k += 1n
  if (negative) k = -k
  return Number(`${k * p.m}e${p.e}`)
}

function clampTo(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi)
}

/** 数字设置的取值，官方 `BindableNumber.setValue`（`BindableNumber.cs:75-90`）：钳到 [min, max]、按精度取整（银行家舍入）、
 *  再钳一次。`min`、`max` 是调用时的域（`mute_combo_count` 的下限会随 `inverse_muting` 变）。 */
export function normalizeNumberSetting(rule: NumberSettingRule, raw: number, min: number, max: number): number {
  if (!Number.isFinite(raw)) throw new Error(`${rule.key}: not a finite number (${raw})`)
  const sig = rule.kind === 'float' ? 7 : 15
  const clamped = clampTo(raw, min, max)
  return clampTo(roundToPrecision(toDec(clamped, sig), toDec(rule.precision, 15)), min, max)
}

/** 官方 `IsDefault`：数字用 Precision / 2 的容差（`BindableNumber.cs:191-200`），布尔、整数、枚举相等（`Bindable.cs:78`）。
 *  22f：DA 的数值项（`DifficultyBindable`）与 RD 的 Seed 是可空的，默认空，`IsDefault` 比的是 Value 与 null。 */
export function isDefaultSetting(rule: SettingRule, value: ModSettingValue): boolean {
  if (rule.kind === 'difficulty' || rule.kind === 'seed') return value === null
  if (rule.kind === 'bool' || rule.kind === 'enum') return value === rule.default
  return typeof value === 'number' && Math.abs(value - rule.default) <= rule.precision / 2
}

const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
/** Seed 的值域：官方 `Bindable<int?>` 是 int32；界面的数字框只收非负数字（`SettingsNumberBox.cs` 的 `CanAddCharacter`），线上值可以是任意 int32。 */
function isSeedValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX
}

/** DA 数值项当前的域（滑块用）：Extended Limits 关时是 [min, max]，开时是扩展域；已有的值超出非扩展域时放宽到它（官方 `DifficultyBindable.Value` 对 `CurrentNumber` 的扩张，`:122-123`，最多到扩展域）。 */
export function difficultySettingBounds(rule: DifficultySettingRule, values: ModSettingValues): { min: number; max: number } {
  const extended = values.extended_limits === true
  const extendedMin = rule.extendedMin ?? rule.min
  const extendedMax = rule.extendedMax ?? rule.max
  let min = extended ? extendedMin : rule.min
  let max = extended ? extendedMax : rule.max
  const value = values[rule.key]
  if (typeof value === 'number') {
    min = Math.min(Math.max(Math.min(min, value), extendedMin), rule.min)
    max = Math.max(Math.min(Math.max(max, value), extendedMax), rule.max)
  }
  return { min, max }
}

// ---- 写入与联动 ------------------------------------------------------------------------------

function numberOf(draft: Draft, key: string): number {
  const v = draft[key]
  if (typeof v !== 'number') throw new Error(`${key} is not a number`)
  return v
}

/** 数字设置当前的域。`mute_combo_count` 的下限随 `inverse_muting`：官方 `InverseMuting.BindValueChanged(… ? 1 : 0, true)`（`ModMuted.cs:58`）。 */
function boundsOf(acronym: string, rule: NumberSettingRule, draft: Draft): { min: number; max: number } {
  if (acronym === 'MU' && rule.key === 'mute_combo_count') return { min: draft.inverse_muting === true ? 1 : 0, max: rule.max }
  return { min: rule.min, max: rule.max }
}

/** 数字设置当前的域（定制区的滑块用）：`values` 里缺的键取默认。规则同上面的 `boundsOf`。 */
export function numberSettingBounds(acronym: string, rule: NumberSettingRule, values: ModSettingValues): { min: number; max: number } {
  return boundsOf(acronym, rule, { ...values })
}

/** 把 `raw` 转成这个设置的值：类型检查，数字走 `normalizeNumberSetting`。类型不对直接抛错（这是调用方的错，不是线上数据）。 */
function coerce(acronym: string, rule: SettingRule, draft: Draft, raw: ModSettingValue): ModSettingValue {
  if (rule.kind === 'bool') {
    if (typeof raw !== 'boolean') throw new Error(`${rule.key} needs a boolean`)
    return raw
  }
  if (rule.kind === 'enum') {
    if (typeof raw !== 'string' || !rule.members.some((m) => m.value === raw)) throw new Error(`${rule.key} is not a defined member: ${String(raw)}`)
    return raw
  }
  if (rule.kind === 'difficulty') {
    // `DifficultyBindable.Value`（:114-129）：空就是空；数字先钳到扩展域（即使 Extended Limits 没开），不按精度取整。
    if (raw === null) return null
    if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(`${rule.key} needs a number or null`)
    return clampTo(raw, rule.extendedMin ?? rule.min, rule.extendedMax ?? rule.max)
  }
  if (rule.kind === 'seed') {
    if (raw === null) return null
    if (!isSeedValue(raw)) throw new Error(`${rule.key} needs an int32 integer or null: ${String(raw)}`)
    return raw
  }
  if (typeof raw !== 'number') throw new Error(`${rule.key} needs a number`)
  const { min, max } = boundsOf(acronym, rule, draft)
  return normalizeNumberSetting(rule, raw, min, max)
}

/** 写入一个设置（官方的 `Value = …`）：取值；值没变就什么也不做（`Bindable.cs:99`）；变了就跑联动。 */
function assign(acronym: string, rules: readonly SettingRule[], draft: Draft, key: string, raw: ModSettingValue): void {
  const rule = ruleByKey(rules, key)
  if (rule === undefined) throw new Error(`${acronym} has no setting ${key}`)
  const next = coerce(acronym, rule, draft, raw)
  if (draft[key] === next) return
  draft[key] = next
  propagate(acronym, rules, draft, key)
}

/** 官方的 BindValueChanged 联动，在 `changedKey` 的值真的变了之后执行，顺序与官方一致。 */
function propagate(acronym: string, rules: readonly SettingRule[], draft: Draft, changedKey: string): void {
  const precisionOf = (key: string): number => {
    const rule = ruleByKey(rules, key)
    if (rule === undefined || !(rule.kind === 'double' || rule.kind === 'float' || rule.kind === 'int')) throw new Error(`${key} is not a numeric setting`)
    return rule.precision
  }
  if (acronym === 'WU') {
    // ModWindUp.cs:40-44：InitialRate 变动后，若 ≥ FinalRate，则 FinalRate = 新 Initial + FinalRate.Precision。
    if (changedKey === 'initial_rate' && numberOf(draft, 'initial_rate') >= numberOf(draft, 'final_rate')) {
      assign(acronym, rules, draft, 'final_rate', numberOf(draft, 'initial_rate') + precisionOf('final_rate'))
    }
    // ModWindUp.cs:46-50：FinalRate 变动后，若 ≤ InitialRate，则 InitialRate = 新 Final − InitialRate.Precision。
    if (changedKey === 'final_rate' && numberOf(draft, 'final_rate') <= numberOf(draft, 'initial_rate')) {
      assign(acronym, rules, draft, 'initial_rate', numberOf(draft, 'final_rate') - precisionOf('initial_rate'))
    }
  }
  if (acronym === 'WD') {
    // ModWindDown.cs:40-44：InitialRate 变动后，若 ≤ FinalRate，则 FinalRate = 新 Initial − FinalRate.Precision。
    if (changedKey === 'initial_rate' && numberOf(draft, 'initial_rate') <= numberOf(draft, 'final_rate')) {
      assign(acronym, rules, draft, 'final_rate', numberOf(draft, 'initial_rate') - precisionOf('final_rate'))
    }
    // ModWindDown.cs:46-50：FinalRate 变动后，若 ≥ InitialRate，则 InitialRate = 新 Final + InitialRate.Precision。
    if (changedKey === 'final_rate' && numberOf(draft, 'final_rate') >= numberOf(draft, 'initial_rate')) {
      assign(acronym, rules, draft, 'initial_rate', numberOf(draft, 'final_rate') + precisionOf('initial_rate'))
    }
  }
  if (acronym === 'DA' && changedKey === 'extended_limits' && draft.extended_limits === false) {
    // 关掉 Extended Limits：`updateExtents`（`DifficultyBindable.cs:132-136`）把控件的 `CurrentNumber` 收回非扩展域，
    // 绑定着它的滑块把超出的值带回来（`DifficultyAdjustSettingsControl.cs:64-70`）。没有控件时官方不收回；设置只在控件里改，所以按控件在场处理。
    for (const rule of rules) {
      if (rule.kind !== 'difficulty') continue
      const value = draft[rule.key]
      if (typeof value === 'number') draft[rule.key] = clampTo(value, rule.min, rule.max)
    }
  }
  if (acronym === 'MU' && changedKey === 'inverse_muting') {
    // ModMuted.cs:58 改了 MuteComboCount 的 MinValue；官方随即按新下限重钳当前值（RangeConstrainedBindable.cs:124-134）。
    assign(acronym, rules, draft, 'mute_combo_count', numberOf(draft, 'mute_combo_count'))
  }
}

/** 设置一个 mod 的一个值（官方的 `Value = …` 加上它的联动）。返回新的完整值；`values` 里缺的键按默认补齐。 */
export function setModSetting(mode: RulesetId, acronym: string, values: ModSettingValues, key: string, raw: ModSettingValue): ModSettingValues {
  const rules = settingRulesFor(mode, acronym)
  const draft: Draft = {}
  for (const rule of rules) draft[rule.key] = valueOrDefault(rule, values)
  assign(acronym, rules, draft, key, raw)
  return Object.freeze(draft)
}

// ---- 序列化（APIMod）------------------------------------------------------------------------

function toWireValue(rule: SettingRule, value: ModSettingValue): number | boolean {
  if (rule.kind === 'enum') {
    const member = rule.members.find((m) => m.value === value)
    if (member === undefined) throw new Error(`${rule.key} is not a defined member: ${String(value)}`)
    return member.official
  }
  if (typeof value === 'boolean' || typeof value === 'number') return value
  throw new Error(`${rule.key} has a wrong value type or is empty (defaults are not written to the wire shape): ${String(value)}`)
}

/** 线上值 → 内部值。类型不对，或枚举整数不是已定义的成员，返回 undefined（调用方保持默认）。 */
function fromWireValue(rule: SettingRule, raw: unknown): ModSettingValue | undefined {
  if (rule.kind === 'bool') return typeof raw === 'boolean' ? raw : undefined
  if (rule.kind === 'seed') return isSeedValue(raw) ? raw : undefined
  if (rule.kind === 'enum') {
    if (typeof raw !== 'number') return undefined
    return rule.members.find((m) => m.official === raw)?.value
  }
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
}

/** 序列化（官方 `APIMod(Mod)`，`APIMod.cs:36-47`）：只写非默认值，键按规则表的顺序；全默认时返回 {}。 */
export function serializeModSettings(mode: RulesetId, acronym: string, values: ModSettingValues): ModSettingsWire {
  const out: Record<string, number | boolean> = {}
  for (const rule of settingRulesFor(mode, acronym)) {
    const value = valueOrDefault(rule, values)
    if (isDefaultSetting(rule, value)) continue
    out[rule.key] = toWireValue(rule, value)
  }
  return out
}

/** 反序列化（官方 `APIMod.ToMod`，`APIMod.cs:49-78`）：按规则表的顺序逐个设置，缺的键取默认，不认识的键忽略。
 *  `wire` 为 undefined（格式 1 的回放没有这个字段）时全部取默认。 */
export function deserializeModSettings(mode: RulesetId, acronym: string, wire: Readonly<Record<string, unknown>> | undefined): ModSettingValues {
  let values = defaultModSettings(mode, acronym)
  if (wire === undefined) return values
  for (const rule of settingRulesFor(mode, acronym)) {
    if (!Object.prototype.hasOwnProperty.call(wire, rule.key)) continue
    const local = fromWireValue(rule, wire[rule.key])
    if (local === undefined) continue
    values = setModSetting(mode, acronym, values, rule.key, local)
  }
  return values
}

// ---- 视图与选中集合 --------------------------------------------------------------------------

/** 官方 `Mod.UsesDefaultConfiguration`：全部设置都是默认值。没有设置项的 mod 为 true。 */
export function usesDefaultConfiguration(mode: RulesetId, acronym: string, values: ModSettingValues): boolean {
  return settingRulesFor(mode, acronym).every((rule) => isDefaultSetting(rule, valueOrDefault(rule, values)))
}

/** 给 `catalogue.ts` 的 `ModSettingsView`（Ranked 判断用）。该 mod 没有这个设置键时 `isDefault` 为 true。 */
export function modSettingsViewFor(mode: RulesetId, acronym: string, values: ModSettingValues): ModSettingsView {
  const rules = settingRulesFor(mode, acronym)
  return {
    usesDefaultConfiguration: usesDefaultConfiguration(mode, acronym, values),
    isDefault: (key) => {
      const rule = ruleByKey(rules, key)
      return rule === undefined || isDefaultSetting(rule, valueOrDefault(rule, values))
    },
  }
}

/** 选中集合里某个 mod 的设置值；没有条目（从未设置过）取默认。 */
export function settingsOfSelected(mode: RulesetId, selected: SelectedModSettings, acronym: string): ModSettingValues {
  return selected[acronym] ?? defaultModSettings(mode, acronym)
}

/** 选中集合（可缺省）里某个 mod 的一个设置值；没有条目取规则表默认。该 mod 在这个模式没有这个键时抛错（调用方接错了）。 */
export function settingOfSelected(mode: RulesetId, selected: SelectedModSettings | undefined, acronym: string, key: string): ModSettingValue {
  const rule = ruleByKey(settingRulesFor(mode, acronym), key)
  if (rule === undefined) throw new Error(`${acronym} in ${mode} has no setting ${key}`)
  return valueOrDefault(rule, selected?.[acronym] ?? {})
}

/** `settingOfSelected` 的数字版；值不是数字时抛错。 */
export function numberSettingOfSelected(mode: RulesetId, selected: SelectedModSettings | undefined, acronym: string, key: string): number {
  const value = settingOfSelected(mode, selected, acronym, key)
  if (typeof value !== 'number') throw new Error(`${acronym}.${key} is not a number`)
  return value
}

/** `settingOfSelected` 的可空数字版（DA 的数值项）：空返回 null，不是数字也不是空时抛错。 */
export function nullableNumberSettingOfSelected(mode: RulesetId, selected: SelectedModSettings | undefined, acronym: string, key: string): number | null {
  const value = settingOfSelected(mode, selected, acronym, key)
  if (value !== null && typeof value !== 'number') throw new Error(`${acronym}.${key} is not a number`)
  return value
}

/** `settingOfSelected` 的布尔版；值不是布尔时抛错。 */
export function boolSettingOfSelected(mode: RulesetId, selected: SelectedModSettings | undefined, acronym: string, key: string): boolean {
  const value = settingOfSelected(mode, selected, acronym, key)
  if (typeof value !== 'boolean') throw new Error(`${acronym}.${key} is not a boolean`)
  return value
}

/** 分数倍率（`src/scoring/scoreMultiplier.ts` 的 `ModLike`）要的 mod 形状：设置键是官方属性名（camelCase），
 *  由本模型的 snake_case 键机械换回（官方 `ToSnakeCase` 的逆）；`usesDefaultConfiguration` 照官方 `Mod.cs:147`。 */
export interface ModWithSettings {
  readonly acronym: string
  readonly settings: Readonly<Record<string, ModSettingValue>>
  readonly usesDefaultConfiguration: boolean
}

function snakeToCamel(key: string): string {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
}

/** 选中的 mod（按给定顺序）连同它们的设置值，供分数倍率计算。没有条目的 mod 取默认值。 */
export function modsWithSettings(mode: RulesetId, acronyms: readonly string[], selected: SelectedModSettings | undefined): ModWithSettings[] {
  return acronyms.map((acronym) => {
    const values = settingsOfSelected(mode, selected ?? {}, acronym)
    const settings: Record<string, ModSettingValue> = {}
    for (const [key, value] of Object.entries(values)) settings[snakeToCamel(key)] = value
    return { acronym, settings, usesDefaultConfiguration: usesDefaultConfiguration(mode, acronym, values) }
  })
}

/** 从选中集合给出某个 mod 的 ModSettingsView（Ranked 判断、面板等消费方用）。 */
export function modSettingsViewOfSelected(mode: RulesetId, selected: SelectedModSettings, acronym: string): ModSettingsView {
  return modSettingsViewFor(mode, acronym, settingsOfSelected(mode, selected, acronym))
}

/**
 * 换模式时的设置搬运，官方 `Mod.CopyCommonSettingsFrom`（`osu.Game/Rulesets/Mods/Mod.cs:185-215`，`OsuGameBase.cs:745-750` 调用）：
 * 源 mod 全默认时什么都不抄（`:187-188`）；否则逐个目标设置，源里有同名、非默认（`:195-196`）、类型兼容（`:198-204`）的就照抄，
 * 写入时按目标的域钳位、按精度取整（`BindableNumber.setValue`，即 `setModSetting`）。返回 undefined 表示目标全取默认。
 */
export function copyCommonSettings(fromMode: RulesetId, toMode: RulesetId, acronym: string, values: ModSettingValues): ModSettingValues | undefined {
  const targetRules = settingRulesFor(toMode, acronym)
  if (targetRules.length === 0 || usesDefaultConfiguration(fromMode, acronym, values)) return undefined
  const sourceRules = settingRulesFor(fromMode, acronym)
  let out = defaultModSettings(toMode, acronym)
  let copied = false
  for (const target of targetRules) {
    const source = ruleByKey(sourceRules, target.key)
    if (source === undefined) continue
    const value = valueOrDefault(source, values)
    if (isDefaultSetting(source, value)) continue
    // 官方要求 bindable 类型互相可赋值；本表里 BindableDouble / BindableFloat / BindableInt / BindableBool / 枚举各是一种 kind。
    if (target.kind !== source.kind) continue
    out = setModSetting(toMode, acronym, out, target.key, value)
    copied = true
  }
  return copied ? out : undefined
}

/** 改选中集合里一个 mod 的一个值，返回新的集合（不改原对象）。 */
export function withSelectedModSetting(
  mode: RulesetId,
  selected: SelectedModSettings,
  acronym: string,
  key: string,
  raw: ModSettingValue,
): SelectedModSettings {
  return { ...selected, [acronym]: setModSetting(mode, acronym, settingsOfSelected(mode, selected, acronym), key, raw) }
}

/** 选中集合 → 线上形状：只写 `acronyms` 里的 mod，且只写有非默认值的（没有的不写）。 */
export function serializeSelectedModSettings(
  mode: RulesetId,
  acronyms: readonly string[],
  selected: SelectedModSettings,
): Record<string, ModSettingsWire> {
  const out: Record<string, ModSettingsWire> = {}
  for (const acronym of new Set(acronyms)) {
    const wire = serializeModSettings(mode, acronym, settingsOfSelected(mode, selected, acronym))
    if (Object.keys(wire).length > 0) out[acronym] = wire
  }
  return out
}

/** 线上形状 → 选中集合。没有设置项的 mod 不进集合（读它时取默认，结果相同）。wire 为 undefined 时返回空集合。 */
export function deserializeSelectedModSettings(mode: RulesetId, wire: Readonly<Record<string, unknown>> | undefined): SelectedModSettings {
  const out: Record<string, ModSettingValues> = {}
  if (wire === undefined) return out
  for (const acronym of Object.keys(wire)) {
    if (settingRulesFor(mode, acronym).length === 0) continue
    const entry = wire[acronym]
    const perMod = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : undefined
    out[acronym] = deserializeModSettings(mode, acronym, perMod)
  }
  return out
}
