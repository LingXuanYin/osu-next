// 43u：`modFooterContent.ts` 的单测。期望值对着官方 `ModSelectFooterContent.cs:135-163`、`VerticalAttributeDisplay.cs:74-120`、
// `BeatmapAttributesDisplay.cs:155-157`、`ModSelectOverlay.cs:262-280,601-631` 手写。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, resolveGlobalBindings, type PhysicalKey } from '../settings/keybinds.ts'
import {
  attributeEffect,
  deselectAllModsApplies,
  displaysStackedVertically,
  formatAttributeValue,
  formatBpm,
  isDeselectAllEnabled,
  matchDeselectAllMods,
  preselectedAcronym,
  roundBpm,
  STACK_PROJECTION_UNITS,
} from './modFooterContent.ts'

test('displaysStackedVertically：最后一个按钮的右缘超过「内容区右缘 − 640」才叠放（严格大于）', () => {
  assert.equal(STACK_PROJECTION_UNITS, 640)
  // 内容区右缘 1000，投影线 360：
  assert.equal(displaysStackedVertically(361, 1000, 640), true)
  assert.equal(displaysStackedVertically(360, 1000, 640), false)
  assert.equal(displaysStackedVertically(100, 1000, 640), false)
})

test('attributeEffect：差在 0.01 以内 = 没变；变小 = 降低；变大 = 提高（官方 `Precision.AlmostEquals(.., 0.01)`）', () => {
  assert.equal(attributeEffect(8, 8), 'none')
  assert.equal(attributeEffect(8, 8.01), 'none')
  assert.equal(attributeEffect(8, 7.99), 'none')
  assert.equal(attributeEffect(8, 8.0101), 'increase')
  assert.equal(attributeEffect(8, 4), 'reduction')
  assert.equal(attributeEffect(4, 5.6), 'increase')
})

test('formatAttributeValue：C# "0.0#"——至少一位小数、至多两位，不补零到两位', () => {
  assert.equal(formatAttributeValue(8), '8.0')
  assert.equal(formatAttributeValue(7.5), '7.5')
  assert.equal(formatAttributeValue(7.25), '7.25')
  assert.equal(formatAttributeValue(5.6), '5.6')
  assert.equal(formatAttributeValue(9.333333), '9.33')
  assert.equal(formatAttributeValue(0), '0.0')
})

test('roundBpm：BPM × 速率，C# 默认舍入（整数中点向偶数取整）；formatBpm 写成「N BPM」', () => {
  assert.equal(roundBpm(180, 1.5), 270)
  assert.equal(roundBpm(150, 1.5), 225)
  assert.equal(roundBpm(121, 1.5), 182) // 181.5 → 偶数 182
  assert.equal(roundBpm(123, 1.5), 184) // 184.5 → 偶数 184
  assert.equal(roundBpm(100, 0.75), 75)
  assert.equal(formatBpm(270), '270 BPM')
})

test('preselectedAcronym：没有搜索词 ⇒ 无预选；有 ⇒ 缩写或名称完全相等者优先（不分大小写），否则第一个可见 mod', () => {
  const visible = [
    { acronym: 'HR', name: 'Hard Rock' },
    { acronym: 'HD', name: 'Hidden' },
    { acronym: 'DT', name: 'Double Time' },
  ]
  assert.equal(preselectedAcronym('', visible), null)
  assert.equal(preselectedAcronym('h', visible), 'HR')
  assert.equal(preselectedAcronym('hd', visible), 'HD')
  assert.equal(preselectedAcronym('HIDDEN', visible), 'HD')
  assert.equal(preselectedAcronym('double time', visible), 'DT')
  assert.equal(preselectedAcronym('zzz', []), null)
})

test('isDeselectAllEnabled：已选里有非 System 类型才可用', () => {
  const typeOf = (a: string) => (a === 'SYS' ? 'System' : 'DifficultyIncrease')
  assert.equal(isDeselectAllEnabled([], typeOf), false)
  assert.equal(isDeselectAllEnabled(['SYS'], typeOf), false)
  assert.equal(isDeselectAllEnabled(['SYS', 'HR'], typeOf), true)
})

test('deselectAllModsApplies：Mods 浮层开着、搜索框没有焦点、定制区收起，三个条件同时满足才触发', () => {
  const ok = { footerPanel: 'mods' as const, searchBoxFocused: false, customisationCollapsed: true }
  assert.equal(deselectAllModsApplies(ok), true)
  assert.equal(deselectAllModsApplies({ ...ok, footerPanel: 'options' }), false)
  assert.equal(deselectAllModsApplies({ ...ok, footerPanel: null }), false)
  assert.equal(deselectAllModsApplies({ ...ok, searchBoxFocused: true }), false)
  assert.equal(deselectAllModsApplies({ ...ok, customisationCollapsed: false }), false)
})

test('matchDeselectAllMods：默认 Backspace 命中；Shift+Backspace（修饰键不一致）不命中；改键后新键位生效', () => {
  const press = (...keys: PhysicalKey[]) => ({ pressed: new Set(keys), trigger: keys[keys.length - 1]! })
  const defaults = resolveGlobalBindings('songSelect', {})
  const bs = press('backspace')
  assert.equal(matchDeselectAllMods(defaults, bs.pressed, bs.trigger), true)
  const shifted = press('shift', 'backspace')
  assert.equal(matchDeselectAllMods(defaults, shifted.pressed, shifted.trigger), false)
  const rebound = resolveGlobalBindings('songSelect', { [globalOverrideKey('songSelect', 'deselectAllMods')]: [chord('delete')] })
  const del = press('delete')
  assert.equal(matchDeselectAllMods(rebound, del.pressed, del.trigger), true)
  assert.equal(matchDeselectAllMods(rebound, bs.pressed, bs.trigger), false)
})
