import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import type { KvStore } from '../storage/kvStore.ts'
import { activeModsStore, setActiveMods } from './activeMods.ts'
import { setModSetting, type SelectedModSettings } from './modSettings.ts'
import {
  applyPreset,
  deleteModPreset,
  isPresetActive,
  isPresetNameValid,
  listModPresets,
  newModPreset,
  presetIndexOfKey,
  presetMatchesSearch,
  presetModsMatchSelection,
  presetRowsOf,
  removePresetMods,
  saveModPreset,
  selectionOfPreset,
  type ModPreset,
  type ModSelection,
} from './modPresets.ts'

/** DA 调了 CS 与 Extended Limits、DT 调了速度、HR 没有设置项：存取之后逐字段相等。期望值是字面量（规则表的键与默认值），不从被测函数里算。 */
function selectionWithNonDefaultSettings(): ModSelection {
  const da = setModSetting('osu', 'DA', setModSetting('osu', 'DA', {}, 'extended_limits', true), 'circle_size', 7.5)
  const dt = setModSetting('osu', 'DT', {}, 'speed_change', 1.35)
  const settings: SelectedModSettings = { DA: da, DT: dt }
  return { acronyms: ['HR', 'DT', 'DA'], settings }
}

test('预设序列化往返：带非默认设置值的 mod 存取之后逐字段相等', () => {
  const selection = selectionWithNonDefaultSettings()
  const preset = newModPreset({ id: 'p1', ruleset: 'osu', name: 'daily', description: '', selection })

  // IndexedDB 存的是结构化克隆：往返之前先过一遍，证明预设里没有克隆不了或会丢的东西。
  const stored = structuredClone(preset)
  const back = selectionOfPreset(stored)

  assert.deepEqual(back.acronyms, ['HR', 'DT', 'DA'])
  assert.deepEqual(back.settings.DA, { circle_size: 7.5, drain_rate: null, overall_difficulty: null, approach_rate: null, extended_limits: true })
  assert.deepEqual(back.settings.DT, { speed_change: 1.35, adjust_pitch: false })
  assert.equal(back.settings.HR, undefined)
  assert.deepEqual(back, selection)
})

test('预设存的是线上形状：只写非默认值', () => {
  const preset = newModPreset({ id: 'p1', ruleset: 'osu', name: 'daily', description: 'x', selection: selectionWithNonDefaultSettings() })
  assert.deepEqual(preset.mods, [
    { acronym: 'HR' },
    { acronym: 'DT', settings: { speed_change: 1.35 } },
    { acronym: 'DA', settings: { circle_size: 7.5, extended_limits: true } },
  ])
  assert.equal(preset.name, 'daily')
  assert.equal(preset.description, 'x')
  assert.equal(preset.ruleset, 'osu')
})

function makeMemoryStore<T>(): KvStore<T> {
  const map = new Map<string, T>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => {
      map.set(key, structuredClone(value))
    },
    del: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

const preset = (id: string, ruleset: ModPreset['ruleset'], name: string, acronyms: string[] = ['HD']): ModPreset =>
  newModPreset({ id, ruleset, name, description: '', selection: { acronyms, settings: {} } })

test('列表：只列当前模式的预设，按名字升序', async () => {
  const store = makeMemoryStore<ModPreset>()
  await saveModPreset(store, preset('b', 'osu', 'beta'))
  await saveModPreset(store, preset('a', 'osu', 'alpha'))
  await saveModPreset(store, preset('m', 'mania', 'alpha-mania'))
  await saveModPreset(store, preset('c', 'osu', 'Charlie'))
  assert.deepEqual((await listModPresets(store, 'osu')).map((p) => p.name), ['alpha', 'beta', 'Charlie'])
  assert.deepEqual((await listModPresets(store, 'mania')).map((p) => p.name), ['alpha-mania'])
  assert.deepEqual(await listModPresets(store, 'taiko'), [])
})

test('保存同一个 id 是覆盖（编辑），不会多出一条', async () => {
  const store = makeMemoryStore<ModPreset>()
  await saveModPreset(store, preset('a', 'osu', 'old'))
  await saveModPreset(store, { ...preset('a', 'osu', 'new', ['HR']), description: 'edited' })
  const listed = await listModPresets(store, 'osu')
  assert.equal(listed.length, 1)
  assert.equal(listed[0]!.name, 'new')
  assert.equal(listed[0]!.description, 'edited')
  assert.deepEqual(listed[0]!.mods, [{ acronym: 'HR' }])
})

test('删除直接生效：不再出现在列表里，存储里也没有任何残留（没有回收站）', async () => {
  const store = makeMemoryStore<ModPreset>()
  await saveModPreset(store, preset('a', 'osu', 'alpha'))
  await saveModPreset(store, preset('b', 'osu', 'beta'))
  await deleteModPreset(store, 'a')
  assert.deepEqual((await listModPresets(store, 'osu')).map((p) => p.name), ['beta'])
  assert.deepEqual(await store.keys(), ['b'])
  assert.equal(await store.get('a'), undefined)
})

const dtAt = (speed: number): SelectedModSettings => ({ DT: setModSetting('osu', 'DT', {}, 'speed_change', speed) })

test('「当前选中」与预设是否一致：同一组 mod 就算顺序不同也一致，多一个、少一个、设置值不同都不一致', () => {
  const saved = newModPreset({ id: 'a', ruleset: 'osu', name: 'x', description: '', selection: { acronyms: ['HD', 'DT'], settings: dtAt(1.35) } })
  assert.equal(isPresetActive(saved, { acronyms: ['DT', 'HD'], settings: dtAt(1.35) }), true)
  assert.equal(isPresetActive(saved, { acronyms: ['HD', 'DT', 'HR'], settings: dtAt(1.35) }), false)
  assert.equal(isPresetActive(saved, { acronyms: ['HD'], settings: {} }), false)
  // DT 的速度不同（官方 `Mod.Equals` 比类型加每个设置值，`Mod.cs:242-249`）。
  assert.equal(isPresetActive(saved, { acronyms: ['HD', 'DT'], settings: dtAt(1.5) }), false)
  assert.equal(isPresetActive(saved, { acronyms: ['HD', 'DT'], settings: {} }), false)
  // 设置值写成「条目是默认值」与「没有条目」是同一回事。
  const plain = newModPreset({ id: 'b', ruleset: 'osu', name: 'y', description: '', selection: { acronyms: ['DT'], settings: {} } })
  assert.equal(isPresetActive(plain, { acronyms: ['DT'], settings: dtAt(1.5) }), true)
})

test('应用：写进选中 store 之后整份覆盖，包括设置值；原来选中的、与预设无关的 mod 与它们的设置值都不留', () => {
  const preset = newModPreset({
    id: 'p',
    ruleset: 'osu',
    name: 'x',
    description: '',
    selection: { acronyms: ['HD', 'DA'], settings: { DA: setModSetting('osu', 'DA', {}, 'circle_size', 7.5) } },
  })
  setActiveMods(['EZ', 'DT'], dtAt(1.2))
  assert.deepEqual(get(activeModsStore).settings.DT, { speed_change: 1.2, adjust_pitch: false })

  applyPreset(preset)

  const now = get(activeModsStore)
  assert.deepEqual(now.acronyms, ['HD', 'DA'])
  assert.deepEqual(now.settings.DA, { circle_size: 7.5, drain_rate: null, overall_difficulty: null, approach_rate: null, extended_limits: false })
  assert.equal(now.settings.DT, undefined)
  assert.equal(isPresetActive(preset, now), true)
})

test('取消应用（再点一下已选中的预设）：只拿掉与预设里「同一个 mod、同样设置」的那些，别的保留', () => {
  const preset = newModPreset({ id: 'p', ruleset: 'osu', name: 'x', description: '', selection: { acronyms: ['HR', 'DT'], settings: dtAt(1.35) } })
  const kept = removePresetMods({ acronyms: ['HD', 'HR', 'DT'], settings: dtAt(1.35) }, preset)
  assert.deepEqual(kept.acronyms, ['HD'])
  assert.deepEqual(kept.settings, {})
  // DT 设置值不同：官方 `Except` 用 `Mod.Equals`，不相等就不拿掉。
  const sameName = removePresetMods({ acronyms: ['HD', 'HR', 'DT'], settings: dtAt(1.2) }, preset)
  assert.deepEqual(sameName.acronyms, ['HD', 'DT'])
  assert.deepEqual(sameName.settings.DT, { speed_change: 1.2, adjust_pitch: false })
})

test('预设里的 mod 行：按官方 AsOrdered（类型枚举序、再按缩写）排，只列非默认的设置，布尔写 On / Off', () => {
  const da = setModSetting('osu', 'DA', setModSetting('osu', 'DA', {}, 'extended_limits', true), 'circle_size', 7.5)
  const preset = newModPreset({
    id: 'p',
    ruleset: 'osu',
    name: 'x',
    description: '',
    selection: { acronyms: ['DA', 'HR', 'DT', 'EZ', 'AP'], settings: { DA: da, ...dtAt(1.35) } },
  })
  assert.deepEqual(
    presetRowsOf(preset).map((r) => [r.acronym, r.name, r.settings]),
    [
      ['EZ', 'Easy', []],
      ['DT', 'Double Time', [{ label: 'Speed increase', value: '1.35' }]],
      ['HR', 'Hard Rock', []],
      ['DA', 'Difficulty Adjust', [{ label: 'Circle Size', value: '7.5' }, { label: 'Extended Limits', value: 'On' }]],
      ['AP', 'Autopilot', []],
    ],
  )
})

test('Mods 搜索框过滤预设：词按空格拆开，每个词都要被名字、描述、mod 名或缩写里的某一项包含（不分大小写）', () => {
  const preset = newModPreset({ id: 'p', ruleset: 'osu', name: 'Daily Grind', description: 'my warm up', selection: { acronyms: ['HD', 'DT'], settings: {} } })
  assert.equal(presetMatchesSearch(preset, ''), true)
  assert.equal(presetMatchesSearch(preset, '   '), true)
  assert.equal(presetMatchesSearch(preset, 'daily'), true)
  assert.equal(presetMatchesSearch(preset, 'WARM'), true)
  assert.equal(presetMatchesSearch(preset, 'hd'), true)
  assert.equal(presetMatchesSearch(preset, 'double'), true)
  assert.equal(presetMatchesSearch(preset, 'daily hidden'), true)
  assert.equal(presetMatchesSearch(preset, 'daily nofail'), false)
  assert.equal(presetMatchesSearch(preset, 'zzz'), false)
})

test('预设热键：主键盘 1–9、0 依次对应前十个预设；带 Ctrl / Alt / Meta、按键重复、别的键都不响应', () => {
  const key = (code: string, extra: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; repeat: boolean }> = {}) => ({ code, ctrlKey: false, altKey: false, metaKey: false, repeat: false, ...extra })
  assert.equal(presetIndexOfKey(key('Digit1')), 0)
  assert.equal(presetIndexOfKey(key('Digit9')), 8)
  assert.equal(presetIndexOfKey(key('Digit0')), 9)
  assert.equal(presetIndexOfKey(key('Numpad1')), null)
  assert.equal(presetIndexOfKey(key('KeyA')), null)
  assert.equal(presetIndexOfKey(key('Digit1', { ctrlKey: true })), null)
  assert.equal(presetIndexOfKey(key('Digit1', { altKey: true })), null)
  assert.equal(presetIndexOfKey(key('Digit1', { metaKey: true })), null)
  assert.equal(presetIndexOfKey(key('Digit1', { repeat: true })), null)
})

test('预设名：全是空白就不能保存（官方 `string.IsNullOrWhiteSpace`）', () => {
  assert.equal(isPresetNameValid(''), false)
  assert.equal(isPresetNameValid('  \t '), false)
  assert.equal(isPresetNameValid(' a '), true)
})

test('mod 列表与选中是否一致（编辑弹层的「使用当前 mods」据此判断）', () => {
  const saved = [{ acronym: 'HD' }, { acronym: 'HR' }]
  assert.equal(presetModsMatchSelection('osu', saved, { acronyms: [], settings: {} }), false)
  assert.equal(presetModsMatchSelection('osu', saved, { acronyms: ['HR', 'HD'], settings: {} }), true)
})

// 302：mania 的 DS 与 1K–10K 进了目录；预设里存的这些 acronym 要出行。进目录之前 `presetRowsOf` 的 `catalogue.find` 找不到，会整行丢掉。
test('302：mania 的预设保留 DS 与键位：存进去的 acronym 都出行，名字与类型取目录', () => {
  const preset = newModPreset({ id: 'p302', ruleset: 'mania', name: 'keys', description: '', selection: { acronyms: ['DS', '4K'], settings: {} } })
  assert.deepEqual(presetRowsOf(preset).map((r) => [r.acronym, r.name, r.type]), [['4K', 'Four Keys', 'Conversion'], ['DS', 'Dual Stages', 'Conversion']])
})
