import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { get } from 'svelte/store'
import type { RulesetId } from '../beatmap/types.ts'
import { convertModsForRuleset, nextActiveModsState, activeModsStore, setActiveMods, setActiveModSetting, syncActiveModsToRuleset } from './activeMods.ts'

// 22m 号票（DEBTS D289）的单测。期望值全部手写，不 import 产品代码当期望值。
//
// 面板按模式（与 `catalogue.ts` 的 `CORE_RULESET_COVERAGE`、`challengeCatalogue.ts` 的 `RULESET_COVERAGE` 一致）：
//   FI、CO 只在 mania（`osu.Game.Rulesets.Mania/ManiaRuleset.cs:255`）；AS 不进 catch；AP、AL 只在 osu；
//   SG 在 osu、taiko；AC、MU 四模式都有。
//
// 互斥（官方 `IncompatibleMods`，`git show pinned-b11b274d:<path>` 逐条核过，双向声明）：
//   EZ↔HR：`osu.Game/Rulesets/Mods/ModEasy.cs:17`、`ModHardRock.cs:19`
//   EZ↔AC 只在非 taiko：`ModAccuracyChallenge.cs:33` 与 `ModEasyWithExtraLives.cs:35` 互相列出；
//     `TaikoModEasy : ModEasy`（`osu.Game.Rulesets.Taiko/Mods/TaikoModEasy.cs:10`），没有 ExtraLives。
//   速率簇 DT/HT/NC/DC/WU/WD/AS 两两互斥：`ModRateAdjust.cs:28`（含自身与 TimeRamp、AdaptiveSpeed）、
//     `ModTimeRamp.cs:36`、`ModAdaptiveSpeed.cs:39`、`ModWindUp.cs:36`、`ModWindDown.cs:36`。
//   AL↔SG：`osu.Game.Rulesets.Osu/Mods/OsuModAlternate.cs:18`、`OsuModSingleTap.cs:18`。
//   mania 的 HD/FI/CO/FL 两两互斥：`ManiaModWithPlayfieldCover.cs:19`、`ManiaModHidden.cs:34`、`ManiaModFadeIn.cs:21`、
//     `ManiaModCover.cs:25`、`ManiaModFlashlight.cs:16`。
//   AP 的官方冲突（SpunOut、Relax、Autoplay、Magnetised、Repel、TouchDevice，`OsuModAutopilot.cs:27-34`）
//     与面板里的 mod 没有交集；MU（`ModMuted.cs`）不声明任何冲突。

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

const PANEL: Readonly<Record<RulesetId, readonly string[]>> = {
  osu: ['EZ', 'HT', 'DC', 'HR', 'DT', 'NC', 'HD', 'FL', 'WU', 'WD', 'AS', 'AP', 'AL', 'SG', 'MU', 'AC'],
  taiko: ['EZ', 'HT', 'DC', 'HR', 'DT', 'NC', 'HD', 'FL', 'WU', 'WD', 'AS', 'SG', 'MU', 'AC'],
  catch: ['EZ', 'HT', 'DC', 'HR', 'DT', 'NC', 'HD', 'FL', 'WU', 'WD', 'MU', 'AC'],
  mania: ['EZ', 'HT', 'DC', 'HR', 'DT', 'NC', 'HD', 'FL', 'WU', 'WD', 'AS', 'FI', 'CO', 'MU', 'AC'],
}

const RATE_CLUSTER = ['DT', 'HT', 'NC', 'DC', 'WU', 'WD', 'AS']
const MANIA_VISIBILITY = ['HD', 'FI', 'CO', 'FL']

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function pairsAmong(list: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) out.push(pairKey(list[i]!, list[j]!))
  }
  return out
}

/** 手写的冲突对（无序）。与 `PANEL` 一样是独立的期望，不由产品代码生成。 */
const CONFLICTS: Readonly<Record<RulesetId, ReadonlySet<string>>> = {
  osu: new Set([pairKey('EZ', 'HR'), pairKey('EZ', 'AC'), pairKey('AL', 'SG'), ...pairsAmong(RATE_CLUSTER)]),
  taiko: new Set([pairKey('EZ', 'HR'), ...pairsAmong(RATE_CLUSTER)]),
  catch: new Set([pairKey('EZ', 'HR'), pairKey('EZ', 'AC'), ...pairsAmong(RATE_CLUSTER)]),
  mania: new Set([
    pairKey('EZ', 'HR'),
    pairKey('EZ', 'AC'),
    ...pairsAmong(RATE_CLUSTER),
    ...pairsAmong(MANIA_VISIBILITY),
  ]),
}

/** 手写的期望：保留在目标模式面板里、且与其它留下的 mod 没有冲突的，按输入顺序。 */
function oracle(acronyms: readonly string[], mode: RulesetId): string[] {
  const present = [...new Set(acronyms)].filter((a) => PANEL[mode].includes(a))
  return present.filter((a) => !present.some((b) => b !== a && CONFLICTS[mode].has(pairKey(a, b))))
}

const ALL_ACRONYMS = [...new Set(MODES.flatMap((m) => PANEL[m]))]

test('convertModsForRuleset：空选中转到任何模式都还是空', () => {
  for (const mode of MODES) assert.deepEqual(convertModsForRuleset([], mode), [])
})

test('convertModsForRuleset：转到面板里没有的 mod 丢掉，其余保持先后顺序', () => {
  assert.deepEqual(convertModsForRuleset(['AP', 'AL', 'SG'], 'taiko'), ['SG'])
  assert.deepEqual(convertModsForRuleset(['AS', 'EZ'], 'catch'), ['EZ'])
  assert.deepEqual(convertModsForRuleset(['FI', 'HD', 'MU'], 'osu'), ['HD', 'MU'])
  assert.deepEqual(convertModsForRuleset(['MU', 'EZ', 'HD'], 'taiko'), ['MU', 'EZ', 'HD'])
})

test('convertModsForRuleset：互斥组内同时在的 mod 全部移除（官方 CheckValidForGameplay 对双向声明的整组标 invalid）', () => {
  assert.deepEqual(convertModsForRuleset(['FI', 'HD', 'MU'], 'mania'), ['MU'])
  assert.deepEqual(convertModsForRuleset(['HD', 'FL'], 'mania'), [])
  assert.deepEqual(convertModsForRuleset(['HD', 'FL'], 'osu'), ['HD', 'FL'])
  assert.deepEqual(convertModsForRuleset(['EZ', 'AC', 'MU'], 'taiko'), ['EZ', 'AC', 'MU'])
  assert.deepEqual(convertModsForRuleset(['EZ', 'AC', 'MU'], 'osu'), ['MU'])
  assert.deepEqual(convertModsForRuleset(['EZ', 'AC', 'MU'], 'catch'), ['MU'])
  assert.deepEqual(convertModsForRuleset(['EZ', 'HR', 'MU'], 'osu'), ['MU'])
  assert.deepEqual(convertModsForRuleset(['DT', 'WU', 'MU'], 'osu'), ['MU'])
  assert.deepEqual(convertModsForRuleset(['EZ', 'DT'], 'osu'), ['EZ', 'DT'])
  assert.deepEqual(convertModsForRuleset(['AL', 'SG'], 'osu'), [])
})

test('convertModsForRuleset：成对互斥表（手写）与转换结果逐对一致，每个模式的面板内全部无序对', () => {
  for (const mode of MODES) {
    for (const [i, a] of PANEL[mode].entries()) {
      for (const b of PANEL[mode].slice(i + 1)) {
        const expected = CONFLICTS[mode].has(pairKey(a, b)) ? [] : [a, b]
        assert.deepEqual(convertModsForRuleset([a, b], mode), expected, `${mode}: ${a}+${b}`)
      }
    }
  }
})

test('convertModsForRuleset：性质——任意不超过三个 mod 的选中集合，转到任意模式都满足五条', () => {
  const subsets: string[][] = []
  for (const a of ALL_ACRONYMS) {
    subsets.push([a])
    for (const b of ALL_ACRONYMS) {
      if (b <= a) continue
      subsets.push([a, b])
      for (const c of ALL_ACRONYMS) {
        if (c <= b) continue
        subsets.push([a, b, c])
      }
    }
  }
  assert.ok(subsets.length > 900, `枚举的子集数 ${subsets.length}`)

  for (const mode of MODES) {
    for (const input of subsets) {
      const out = convertModsForRuleset(input, mode)
      // (a) 只含目标模式面板里的 mod
      for (const m of out) assert.ok(PANEL[mode].includes(m), `${mode} 出现面板外的 ${m}（输入 ${input.join(',')}）`)
      // (b) 是输入的子序列（只删不加，不重排）
      let cursor = 0
      for (const m of input) if (cursor < out.length && out[cursor] === m) cursor += 1
      assert.equal(cursor, out.length, `${mode} 结果 ${out.join(',')} 不是输入 ${input.join(',')} 的子序列`)
      // (c) 目标模式下没有冲突对留下
      for (const [i, a] of out.entries()) {
        for (const b of out.slice(i + 1)) assert.equal(CONFLICTS[mode].has(pairKey(a, b)), false, `${mode} 残留冲突 ${a}+${b}`)
      }
      // (d) 再转一次不变
      assert.deepEqual(convertModsForRuleset(out, mode), out, `${mode} 不是幂等的（输入 ${input.join(',')}）`)
      // (e) 与手写期望一致
      assert.deepEqual(out, oracle(input, mode), `${mode} 与手写期望不一致（输入 ${input.join(',')}）`)
    }
  }
})

test('nextActiveModsState：模式相同时返回同一个对象（调用方据此不发通知）', () => {
  const state = { acronyms: ['EZ'], ruleset: 'osu' as const, settings: {} }
  assert.equal(nextActiveModsState(state, 'osu'), state)
})

test('nextActiveModsState：模式不同时转换并记下新模式', () => {
  assert.deepEqual(nextActiveModsState({ acronyms: ['AP', 'EZ'], ruleset: 'osu', settings: {} }, 'taiko'), { acronyms: ['EZ'], ruleset: 'taiko', settings: {} })
})

test('nextActiveModsState：还没有模式（null）时，按第一个模式转换', () => {
  assert.deepEqual(nextActiveModsState({ acronyms: ['AP', 'FI'], ruleset: null, settings: {} }, 'taiko'), { acronyms: [], ruleset: 'taiko', settings: {} })
  assert.deepEqual(nextActiveModsState({ acronyms: ['AP', 'EZ'], ruleset: null, settings: {} }, 'osu'), { acronyms: ['AP', 'EZ'], ruleset: 'osu', settings: {} })
})

beforeEach(() => {
  activeModsStore.set({ acronyms: [], ruleset: null, settings: {} })
})

test('store：setActiveMods 写入后读到同一份，ruleset 不变', () => {
  setActiveMods(['EZ'])
  assert.deepEqual(get(activeModsStore), { acronyms: ['EZ'], ruleset: null, settings: {} })
})

test('store：已经有模式之后 setActiveMods 写入，模式不被丢掉（写入只改 acronyms）', () => {
  syncActiveModsToRuleset('taiko')
  setActiveMods(['EZ'])
  assert.deepEqual(get(activeModsStore), { acronyms: ['EZ'], ruleset: 'taiko', settings: {} })
})

test('store：取消订阅再重新订阅（选歌页卸载、重新挂载）之后选中的 mod 不变', () => {
  setActiveMods(['EZ', 'DT'])
  const unsubscribeFirst = activeModsStore.subscribe(() => {})
  unsubscribeFirst()
  const unsubscribeSecond = activeModsStore.subscribe(() => {})
  unsubscribeSecond()
  assert.deepEqual(get(activeModsStore).acronyms, ['EZ', 'DT'])
})

test('store：syncActiveModsToRuleset 换模式时转换并写回；同一模式再调用不发通知', () => {
  setActiveMods(['AP', 'EZ'])
  syncActiveModsToRuleset('osu')
  assert.deepEqual(get(activeModsStore), { acronyms: ['AP', 'EZ'], ruleset: 'osu', settings: {} })

  syncActiveModsToRuleset('taiko')
  assert.deepEqual(get(activeModsStore), { acronyms: ['EZ'], ruleset: 'taiko', settings: {} })

  let calls = 0
  const unsubscribe = activeModsStore.subscribe(() => {
    calls += 1
  })
  syncActiveModsToRuleset('taiko')
  unsubscribe()
  assert.equal(calls, 1, '只有订阅时的那一次立即回调，同一模式的 sync 不应再通知')
})

// ---- 22i：选中集合带设置值 ----------------------------------------------------------------------
// 官方出处（`git show pinned-b11b274d:<path>`）：
//   取消选中 → 设置回默认：`osu.Game/Overlays/Mods/ModSelectOverlay.cs:440-458`（不在 SelectedMods 里的 ModState 调
//     `Mod.ResetSettingsToDefaults()`，`osu.Game/Rulesets/Mods/Mod.cs:266`）。
//   换模式 → 同名设置照抄、按新域钳位：`osu.Game/OsuGameBase.cs:745-750`（`CopyCommonSettingsFrom`），
//     `osu.Game/Rulesets/Mods/Mod.cs:185-215`（源 mod 全默认时什么都不抄；只抄源里非默认、目标里同名同类型的设置）。
// 期望值手写：osu FL size_multiplier 域 [0.5, 2]，mania [0.5, 3]（`OsuModFlashlight.cs:34-38`、`ManiaModFlashlight.cs:18-23`）。

test('store：改设置值写进选中集合；读回逐字段相等', () => {
  syncActiveModsToRuleset('osu')
  setActiveMods(['DT'])
  setActiveModSetting('osu', 'DT', 'speed_change', 1.3)
  assert.deepEqual(get(activeModsStore).settings, { DT: { speed_change: 1.3, adjust_pitch: false } })
})

test('store：取消选中的 mod，设置值丢掉；再选中时取默认（官方 ResetSettingsToDefaults）', () => {
  syncActiveModsToRuleset('osu')
  setActiveMods(['DT', 'HD'])
  setActiveModSetting('osu', 'DT', 'speed_change', 1.3)
  setActiveModSetting('osu', 'HD', 'only_fade_approach_circles', true)
  setActiveMods(['HD'])
  assert.deepEqual(get(activeModsStore).settings, { HD: { only_fade_approach_circles: true } })
  setActiveMods(['HD', 'DT'])
  assert.equal(get(activeModsStore).settings.DT, undefined)
})

test('store：选中集合与设置值一起写入（速度热键换 mod 时用）；不在选中里的设置照样丢掉', () => {
  syncActiveModsToRuleset('osu')
  setActiveMods(['HD', 'DT'])
  setActiveModSetting('osu', 'HD', 'only_fade_approach_circles', true)
  setActiveMods(['HD', 'HT'], { HD: { only_fade_approach_circles: true }, HT: { speed_change: 0.95, adjust_pitch: false }, NC: { speed_change: 1.2 } })
  assert.deepEqual(get(activeModsStore).acronyms, ['HD', 'HT'])
  assert.deepEqual(get(activeModsStore).settings, { HD: { only_fade_approach_circles: true }, HT: { speed_change: 0.95, adjust_pitch: false } })
})

test('store：取消订阅再重新订阅（选歌页卸载、重新挂载）之后设置值不变', () => {
  syncActiveModsToRuleset('mania')
  setActiveMods(['CO'])
  setActiveModSetting('mania', 'CO', 'coverage', 0.8)
  const unsubscribeFirst = activeModsStore.subscribe(() => {})
  unsubscribeFirst()
  const unsubscribeSecond = activeModsStore.subscribe(() => {})
  unsubscribeSecond()
  assert.deepEqual(get(activeModsStore).settings, { CO: { coverage: 0.8, direction: 'alongScroll' } })
})

test('nextActiveModsState：换模式时同名的非默认设置照抄并按新域钳位，新模式没有的键丢掉', () => {
  const fromOsu = nextActiveModsState(
    {
      acronyms: ['FL', 'SD'],
      ruleset: 'osu',
      settings: {
        FL: { follow_delay: 240, size_multiplier: 2, combo_based_size: false },
        SD: { fail_on_slider_tail: true, restart: true },
      },
    },
    'mania',
  )
  assert.deepEqual(fromOsu.acronyms, ['FL', 'SD'])
  assert.deepEqual(fromOsu.settings, {
    FL: { size_multiplier: 2, combo_based_size: false },
    SD: { restart: true },
  })
  const fromMania = nextActiveModsState({ acronyms: ['FL'], ruleset: 'mania', settings: { FL: { size_multiplier: 3, combo_based_size: true } } }, 'osu')
  assert.deepEqual(fromMania.settings, { FL: { follow_delay: 120, size_multiplier: 2, combo_based_size: true } })
})

test('nextActiveModsState：换模式时没有设置项、或被丢掉的 mod，设置也丢掉', () => {
  const next = nextActiveModsState(
    { acronyms: ['HD', 'DT', 'AP'], ruleset: 'osu', settings: { HD: { only_fade_approach_circles: true }, DT: { speed_change: 1.2, adjust_pitch: false } } },
    'taiko',
  )
  assert.deepEqual(next.acronyms, ['HD', 'DT'])
  // taiko 的 HD 没有设置项（`TaikoModHidden.cs` 无 SettingSource），条目不留；DT 原样。
  assert.deepEqual(next.settings, { DT: { speed_change: 1.2, adjust_pitch: false } })
})

// 302：DS 与 1K–10K 只在 mania 的面板里：换到 osu 时整行丢掉；留在 mania 时原样保留。键位之间互斥（两个以上全部移除），DS 不入组。
test('302：换模式——mania 的 DS 与键位换到 osu 时丢掉；mania 之内保留；键位互斥时只剔键位，DS 留着', () => {
  assert.deepEqual(convertModsForRuleset(['4K', 'DS', 'EZ'], 'osu'), ['EZ'])
  assert.deepEqual(convertModsForRuleset(['4K', 'DS', 'EZ'], 'mania'), ['4K', 'DS', 'EZ'])
  assert.deepEqual(convertModsForRuleset(['4K', '7K', 'DS'], 'mania'), ['DS'])
})
