import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { DEFAULT_MOD_SETTINGS, MOD_RANKED, anyModUnranked, coreModsForRuleset, isModRanked, type ModSettingsView } from './catalogue.ts'
import { challengeModsForRuleset } from './challengeCatalogue.ts'
import { modSettingsViewOfSelected, withSelectedModSetting, type SelectedModSettings } from './modSettings.ts'

// 43j：官方 `Mod.Ranked` 的逐 mod 取值（出处在 `catalogue.ts` 的 `MOD_RANKED` 注释，逐条 `git show pinned-b11b274d:<path>` 核对）。

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

const panelAcronyms = (mode: RulesetId): string[] => [...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)].map((m) => m.acronym)

/** 默认配置下面板里每个 mod 的官方 `Ranked`。mania 的 HR 是唯一随模式变的一项（`ManiaModHardRock.cs:13`）。
 *  22h-3：HD/FI/FL 是 `UsesDefaultConfiguration`（`ModHidden.cs:17`、`ModFlashlight.cs:38`，mania 的子类不覆写）；
 *  CO 恒 true（`ManiaModCover.cs:31`）。 */
const EXPECTED_DEFAULT_RANKED: Readonly<Record<string, boolean>> = {
  EZ: true, HT: true, DC: true, HR: true, DT: true, NC: true,
  NF: true, SD: true, PF: true,
  HD: true, FI: true, FL: true, CO: true,
  WU: false, WD: false, AS: false, AP: false,
  AL: true, SG: true, MU: true, AC: true,
  // 22k：NR、HO、IN、CS（mania 与 taiko 的两个官方类都）没有 `Ranked` 覆写，沿用基类 `Mod.cs:117` 的 false；SW `TaikoModSwap.cs:24` 是 true。
  NR: false, HO: false, IN: false, CS: false, SW: true,
  // 22f：DA、RD 没有覆写（`Mod.cs:117`）；MR 在 osu、catch 没有覆写，mania 覆写为 `UsesDefaultConfiguration`（`ManiaModMirror.cs:17`，没有设置项，恒 true）。
  DA: false, RD: false, MR: false,
  // 22l：`ModSynesthesia.cs:13-20` 全文没有 `Ranked` 覆写，沿用基类 `Mod.cs:117` 的 false。
  SY: false,
  // #158：`CatchModRottenFruits.cs`（tag 2026.1204.0-tachyon）没有 `Ranked` 覆写，基类 false。
  RF: false,
  // 22g：AT、RX 没有 `Ranked` 覆写（基类 false，`Mod.cs:117`）；SO `Ranked => UsesDefaultConfiguration`（`OsuModSpunOut.cs:24`，无设置，恒 true）。
  // CN（`ModCinema.cs`）同样没有 `Ranked` 覆写，取基类 false。
  AT: false, CN: false, RX: false, SO: true,
  // 302：`ManiaModDualStages.cs` 没有 `Ranked` 覆写（基类 false，`Mod.cs:117`）；`ManiaModKey1/2/3/10.cs` 覆写为 false，
  // `ManiaModKey4`–`Key9` 没有覆写，沿用 `ManiaKeyMod.Ranked => UsesDefaultConfiguration`（键位没有设置，恒 true）。
  DS: false, '1K': false, '2K': false, '3K': false, '4K': true, '5K': true, '6K': true, '7K': true, '8K': true, '9K': true, '10K': false,
}

/** 把「某些设置不是默认值」的状态做成视图：`nonDefault` 里的键 `isDefault` 为假；`usesDefaultConfiguration` 随之为假。 */
function viewWith(nonDefault: readonly string[]): ModSettingsView {
  return { usesDefaultConfiguration: nonDefault.length === 0, isDefault: (key) => !nonDefault.includes(key) }
}

test('覆盖：四个模式下面板里的每个 acronym 都在 MOD_RANKED 里（不会落到「未知 => false」那条分支）', () => {
  for (const mode of MODES) {
    for (const acronym of panelAcronyms(mode)) {
      assert.ok(MOD_RANKED[acronym], `${mode} 面板里的 ${acronym} 没有 Ranked 条目`)
    }
  }
})

test('默认配置：逐 mod 等于官方取值，四个模式逐个核（mania 的 HR 是 false，其余模式 true）', () => {
  for (const mode of MODES) {
    for (const acronym of panelAcronyms(mode)) {
      const expected = acronym === 'HR' && mode === 'mania' ? false : acronym === 'MR' && mode === 'mania' ? true : EXPECTED_DEFAULT_RANKED[acronym]
      assert.equal(isModRanked(acronym, mode, DEFAULT_MOD_SETTINGS), expected, `${mode} ${acronym}`)
    }
  }
})

test('302：键位与 DS 的 Ranked 逐个按官方：1K、2K、3K、10K 覆写为 false（ManiaModKey*.cs:17），4K–9K 沿用 UsesDefaultConfiguration 为真（ManiaKeyMod.cs:17），DS 为 false（Mod.cs:117）', () => {
  for (const acronym of ['1K', '2K', '3K', '10K', 'DS']) assert.equal(isModRanked(acronym, 'mania'), false, acronym)
  for (const acronym of ['4K', '5K', '6K', '7K', '8K', '9K']) assert.equal(isModRanked(acronym, 'mania'), true, acronym)
})

test('默认参数等于 DEFAULT_MOD_SETTINGS', () => {
  assert.equal(isModRanked('EZ', 'osu'), isModRanked('EZ', 'osu', DEFAULT_MOD_SETTINGS))
  assert.equal(isModRanked('WU', 'osu'), false)
})

test('条件式是 mod 设置的函数：UsesDefaultConfiguration 一族（EZ/DC/HR/NC；22h 增 HD/FL；22e 增 NF）在任何设置被改后变 Unranked', () => {
  const changed = viewWith(['retries'])
  for (const acronym of ['EZ', 'DC', 'HR', 'NC', 'NF']) {
    assert.equal(isModRanked(acronym, 'osu', changed), false, `${acronym} 设置被改后应为 Unranked`)
    assert.equal(isModRanked(acronym, 'osu', viewWith([])), true, `${acronym} 全默认应为 Ranked`)
  }
  for (const acronym of ['HD', 'FL']) {
    assert.equal(isModRanked(acronym, 'osu', changed), false, `osu ${acronym} 设置被改后应为 Unranked`)
    assert.equal(isModRanked(acronym, 'osu', viewWith([])), true, `osu ${acronym} 全默认应为 Ranked`)
  }
})

test('22h 条件式（mania）：HD、FI、FL 是 UsesDefaultConfiguration——mania 的子类不覆写，设置被改后 Unranked', () => {
  const changed = viewWith(['retries'])
  for (const acronym of ['HD', 'FI', 'FL']) {
    assert.equal(isModRanked(acronym, 'mania', changed), false, `mania ${acronym} 设置被改后应为 Unranked`)
    assert.equal(isModRanked(acronym, 'mania', viewWith([])), true, `mania ${acronym} 全默认应为 Ranked`)
  }
})

test('条件式：HT/DT 只看速率这一项（SpeedChange.IsDefault），不看别的设置', () => {
  // 只改速率：HT/DT Unranked
  assert.equal(isModRanked('DT', 'osu', viewWith(['speed_change'])), false)
  assert.equal(isModRanked('HT', 'osu', viewWith(['speed_change'])), false)
  // 只改别的（比如 adjust_pitch）：HT/DT 仍 Ranked——官方 `Ranked => SpeedChange.IsDefault` 不看音高开关
  assert.equal(isModRanked('DT', 'osu', viewWith(['adjust_pitch'])), true)
  assert.equal(isModRanked('HT', 'osu', viewWith(['adjust_pitch'])), true)
  // 对照：NC/DC 是 UsesDefaultConfiguration，改 adjust_pitch 就 Unranked——同一次改动两族结果相反，才分得出两种写法
  assert.equal(isModRanked('NC', 'osu', viewWith(['adjust_pitch'])), false)
  assert.equal(isModRanked('DC', 'osu', viewWith(['adjust_pitch'])), false)
})

test('常量型取值不受设置影响：AL/SG/MU/AC/SD/PF 恒 Ranked，WU/WD/AS/AP 恒 Unranked；22h 的 mania CO 恒 Ranked', () => {
  const changed = viewWith(['speed_change', 'adjust_pitch', 'retries'])
  for (const acronym of ['AL', 'SG', 'MU', 'AC', 'SD', 'PF']) assert.equal(isModRanked(acronym, 'osu', changed), true, acronym)
  for (const acronym of ['WU', 'WD', 'AS', 'AP']) assert.equal(isModRanked(acronym, 'osu', DEFAULT_MOD_SETTINGS), false, acronym)
  // CO（`ManiaModCover.cs:31`）`Ranked => true`：Coverage、Direction 改了也仍是 Ranked。
  assert.equal(isModRanked('CO', 'mania', changed), true, 'CO 设置被改后仍 Ranked')
  assert.equal(isModRanked('CO', 'mania', DEFAULT_MOD_SETTINGS), true, 'CO 默认 Ranked')
})

test('mania 的 HR 是模式覆写：设置全默认也 Unranked；其余三个模式 Ranked', () => {
  assert.equal(isModRanked('HR', 'mania'), false)
  for (const mode of ['osu', 'taiko', 'catch'] as const) assert.equal(isModRanked('HR', mode), true, mode)
})

test('表里没有的 acronym 回落到官方基类默认 false（Mod.cs:117）', () => {
  assert.equal(isModRanked('ZZ', 'osu'), false)
})

test('anyModUnranked：空集合 Ranked；只要有一个 Unranked 就整体 Unranked；取消后恢复', () => {
  assert.equal(anyModUnranked([], 'osu'), false)
  assert.equal(anyModUnranked(['DT'], 'osu'), false)
  assert.equal(anyModUnranked(['DT', 'HR'], 'osu'), false)
  assert.equal(anyModUnranked(['DT', 'WU'], 'osu'), true)
  assert.equal(anyModUnranked(['DT', 'HR'], 'mania'), true)
  assert.equal(anyModUnranked(['DT'], 'mania'), false)
})

// 22i（D175）：逐个 mod 取它自己的设置视图，视图来自真实的设置模型（`modSettings.ts`）。
test('anyModUnranked：DT 速率改成非默认 → Unranked；改回默认 → Ranked（官方 ModDoubleTime.cs:22 SpeedChange.IsDefault）', () => {
  const viewOf = (selected: SelectedModSettings) => (acronym: string) => modSettingsViewOfSelected('osu', selected, acronym)
  const changed = withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.3)
  assert.equal(anyModUnranked(['DT', 'HR'], 'osu', viewOf(changed)), true)
  const restored = withSelectedModSetting('osu', changed, 'DT', 'speed_change', 1.5)
  assert.equal(anyModUnranked(['DT', 'HR'], 'osu', viewOf(restored)), false)
})

test('anyModUnranked：设置视图逐个 mod 取——HD 改了设置只让 HD Unranked，DT 的速率是默认值不受牵连', () => {
  const selected = withSelectedModSetting('osu', {}, 'HD', 'only_fade_approach_circles', true)
  const viewOf = (acronym: string) => modSettingsViewOfSelected('osu', selected, acronym)
  assert.equal(anyModUnranked(['DT'], 'osu', viewOf), false)
  assert.equal(anyModUnranked(['DT', 'HD'], 'osu', viewOf), true)
})
