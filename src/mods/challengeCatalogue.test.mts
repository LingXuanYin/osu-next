import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHALLENGE_MODS,
  challengeModsForRuleset,
  challengeExclusionGroupsForRuleset,
  toggleModWithGroups,
} from './challengeCatalogue.ts'
import { EXCLUSION_GROUPS } from './catalogue.ts'

test('CHALLENGE_MODS 恰好是十个：AP/AL/SG/MU/AC，加 22l 的 SY（目录里放在 MU 之后，原因见 CHALLENGE_MODS 的注释），加 22g 的 AT/RX/SO，加 298 的 CN', () => {
  assert.deepEqual(
    CHALLENGE_MODS.map((m) => m.acronym).sort(),
    ['AC', 'AL', 'AP', 'AT', 'CN', 'MU', 'RX', 'SG', 'SO', 'SY'],
  )
})

test('osu! 看到全部十个', () => {
  assert.deepEqual(challengeModsForRuleset('osu').map((m) => m.acronym).sort(), ['AC', 'AL', 'AP', 'AT', 'CN', 'MU', 'RX', 'SG', 'SO', 'SY'])
})

test('taiko 只看到 SG/MU/AC，加 AT/CN/RX——没有 AP/AL/SO', () => {
  assert.deepEqual(challengeModsForRuleset('taiko').map((m) => m.acronym).sort(), ['AC', 'AT', 'CN', 'MU', 'RX', 'SG'])
})

test('catch 只看到 MU/AC/SY，加 AT/CN/RX', () => {
  assert.deepEqual(challengeModsForRuleset('catch').map((m) => m.acronym).sort(), ['AC', 'AT', 'CN', 'MU', 'RX', 'SY'])
})

test('mania 只看到 MU/AC，加 AT/CN（官方 mania 没有 Relax）', () => {
  assert.deepEqual(challengeModsForRuleset('mania').map((m) => m.acronym).sort(), ['AC', 'AT', 'CN', 'MU'])
})

test('AL/SG 互斥组在四个模式都出现（taiko 上是空操作，仍需登记以保持行为一致）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const groups = challengeExclusionGroupsForRuleset(mode)
    assert.ok(groups.some((g) => [...g].sort().join(',') === 'AL,SG'))
  }
})

test('EZ/AC 互斥组只在 osu/catch/mania 出现，taiko 没有（TaikoModEasy 不继承 ModEasyWithExtraLives）', () => {
  for (const mode of ['osu', 'catch', 'mania'] as const) {
    const groups = challengeExclusionGroupsForRuleset(mode)
    assert.ok(groups.some((g) => [...g].sort().join(',') === 'AC,EZ'))
  }
  assert.ok(!challengeExclusionGroupsForRuleset('taiko').some((g) => [...g].sort().join(',') === 'AC,EZ'))
})

test('toggleModWithGroups：合并 22 号票与本票的互斥组后，选 AC 顶掉已选的 EZ（osu）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['EZ'], 'AC', groups), ['AC'])
})

test('toggleModWithGroups：taiko 上选 AC 不顶掉已选的 EZ（不互斥）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('taiko')]
  assert.deepEqual(toggleModWithGroups(['EZ'], 'AC', groups).sort(), ['AC', 'EZ'])
})

test('toggleModWithGroups：选 SG 顶掉已选的 AL', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['AL'], 'SG', groups), ['SG'])
})

test('toggleModWithGroups：再点一次已选中的 mod 移除它', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['AC'], 'AC', groups), [])
})

test('toggleModWithGroups：跨组的 mod 可以同时选中（AC + MU）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['AC'], 'MU', groups).sort(), ['AC', 'MU'])
})

// ---- 22h-3 U10：mania 的 HD/FI/CO/FL 两两互斥（官方 6 对），其余三个模式 HD 与 FL 共存 ----
//
// 官方判定是 `ModUtils.CheckCompatibleSet` 按类型匹配（`ModUtils.cs:74-87`）：`ModHidden` 的子类
// （mania 的 HD、FI、CO）都算进 `typeof(ModHidden)`，所以 `ManiaModFlashlight.cs:16` 一条声明覆盖三个；
// 反过来 `ManiaModWithPlayfieldCover.cs:19` 覆盖 FL。本仓用显式四元组表达同一件事。
// 期望值手写：四个 acronym、六对无序对，不从产品代码推出。

const MANIA_VISIBILITY_GROUP = ['CO', 'FI', 'FL', 'HD'] as const

const MANIA_VISIBILITY_PAIRS: readonly (readonly [string, string])[] = [
  ['FI', 'HD'],
  ['FI', 'CO'],
  ['FI', 'FL'],
  ['HD', 'CO'],
  ['HD', 'FL'],
  ['CO', 'FL'],
]

test('U10 互斥：mania 的互斥表里有 HD/FI/CO/FL 这一组，四个成员一个不多一个不少；其余三个模式没有', () => {
  const mania = challengeExclusionGroupsForRuleset('mania')
  assert.deepEqual([...(mania.find((g) => g.includes('HD')) ?? [])].sort(), [...MANIA_VISIBILITY_GROUP])
  for (const mode of ['osu', 'taiko', 'catch'] as const) {
    assert.ok(!challengeExclusionGroupsForRuleset(mode).some((g) => g.includes('HD') || g.includes('CO')), `${mode} 不应有可见性组`)
  }
})

test('U10 互斥：mania 的六对两两互斥，两个方向都成立——选后一个顶掉前一个', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('mania')]
  for (const [a, b] of MANIA_VISIBILITY_PAIRS) {
    assert.deepEqual(toggleModWithGroups([a!], b!, groups), [b!], `mania：${a} 已选，点 ${b}`)
    assert.deepEqual(toggleModWithGroups([b!], a!, groups), [a!], `mania：${b} 已选，点 ${a}`)
  }
  // 自检：恰好 6 对 = 4 选 2，上面那个数组没有漏项。
  assert.equal(MANIA_VISIBILITY_PAIRS.length, (4 * 3) / 2)
})

test('U10 互斥：mania 里逐个点 FI→HD→CO→FL，最后只剩 FL（与面板点击同一路径）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('mania')]
  let selected: string[] = []
  for (const acronym of ['FI', 'HD', 'CO', 'FL']) {
    selected = toggleModWithGroups(selected, acronym, groups)
    assert.deepEqual(selected, [acronym], `点 ${acronym} 之后`)
  }
})

test('U10 互斥：osu!/taiko/catch 的 HD 与 FL 可以同时选中（HD 与 FL 之间没有互斥）', () => {
  for (const mode of ['osu', 'taiko', 'catch'] as const) {
    const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
    assert.deepEqual(toggleModWithGroups(['HD'], 'FL', groups).sort(), ['FL', 'HD'], `${mode}：HD 后点 FL`)
    assert.deepEqual(toggleModWithGroups(['FL'], 'HD', groups).sort(), ['FL', 'HD'], `${mode}：FL 后点 HD`)
  }
})

// ---- 22e-2a：AC 与 NF、PF 互斥（官方 `ModAccuracyChallenge.cs:33`：基类 ModFailCondition 含 ModNoFail，另列 ModPerfect）；
// SD 与 AC 不成组（同开）。四个模式都互斥。----

test('22e：AC 与 NF、AC 与 PF 成对互斥，四个模式都有；SD 与 AC 不成组', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const groups = challengeExclusionGroupsForRuleset(mode)
    assert.ok(groups.some((g) => [...g].sort().join(',') === 'AC,NF'), `${mode} 应有 AC,NF`)
    assert.ok(groups.some((g) => [...g].sort().join(',') === 'AC,PF'), `${mode} 应有 AC,PF`)
    assert.ok(!groups.some((g) => g.includes('AC') && g.includes('SD')), `${mode} 不应有 AC 与 SD 同组`)
  }
})

test('22e：选 AC 顶掉已选的 NF、PF；选 NF 或 PF 顶掉已选的 AC（两个方向）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['NF'], 'AC', groups), ['AC'])
  assert.deepEqual(toggleModWithGroups(['AC'], 'NF', groups), ['NF'])
  assert.deepEqual(toggleModWithGroups(['PF'], 'AC', groups), ['AC'])
  assert.deepEqual(toggleModWithGroups(['AC'], 'PF', groups), ['PF'])
})

test('22e：SD 与 AC 可以同开（选 AC 不顶掉已选的 SD；选 SD 不顶掉已选的 AC）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['SD'], 'AC', groups).sort(), ['AC', 'SD'])
  assert.deepEqual(toggleModWithGroups(['AC'], 'SD', groups).sort(), ['AC', 'SD'])
})

test('22e 同属两组：AC 同属 [EZ,AC] 与 [AC,NF]，点一次 AC 把 EZ 与 NF 都移除（取所有组的并集，不止第一组）', () => {
  // 对照：旧算法只取第一个含 AC 的组（此处是 [AC,NF]），会留下 EZ。
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['EZ', 'NF'], 'AC', groups), ['AC'])
  assert.deepEqual(toggleModWithGroups(['NF', 'EZ'], 'AC', groups), ['AC'])
})

test('22e：mania 的 HD/FI/CO/FL 组与 AC 同时存在时，点 AC 只顶掉 EZ/NF/PF，留下 HD（组外）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('mania')]
  assert.deepEqual(toggleModWithGroups(['HD', 'NF'], 'AC', groups).sort(), ['AC', 'HD'])
})

// ---- 22e-2b：核心与挑战混选时的顺序照官方 ----
// 面板顺序：核心集在前、挑战类在后（`SongSelect.svelte` 的 `availableMods`）。期望值手写（官方 UserModSelectOverlay.cs:32-51）。

test('顺序（22e-2b）：先 AL、再 NF、再 EZ → [NF, AL, EZ]：其余按面板顺序（核心 NF 在挑战 AL 前），EZ 在最后', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  let selected = toggleModWithGroups([], 'AL', groups)
  assert.deepEqual(selected, ['AL'])
  selected = toggleModWithGroups(selected, 'NF', groups)
  assert.deepEqual(selected, ['AL', 'NF'], '点 NF 时 AL 是其余，新加的 NF 在最后')
  selected = toggleModWithGroups(selected, 'EZ', groups)
  assert.deepEqual(selected, ['NF', 'AL', 'EZ'])
})

test('顺序（22e-2b）：取消挑战类后回到面板顺序：[NF, AL, EZ] 点 AL 取消 → [EZ, NF]（EZ 在面板上排在 NF 前）', () => {
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset('osu')]
  assert.deepEqual(toggleModWithGroups(['NF', 'AL', 'EZ'], 'AL', groups), ['EZ', 'NF'])
})

// ---- 22l：Synesthesia（SY） ----
//
// 官方只在 osu! 与 catch 注册（`OsuRuleset.cs:220`、`CatchRuleset.cs:158`）；taiko、mania 没有这个类。
// 类型 Fun、没有热键（`ClassicModHotkeyHandler.cs` 的表里无 SY）、没有 `IncompatibleMods`、没有设置（`ModSynesthesia.cs:13-20`）。

test('22l：SY 只进 osu! 与 catch 的面板，taiko、mania 没有', () => {
  for (const mode of ['osu', 'catch'] as const) assert.ok(challengeModsForRuleset(mode).some((m) => m.acronym === 'SY'), mode)
  for (const mode of ['taiko', 'mania'] as const) assert.ok(!challengeModsForRuleset(mode).some((m) => m.acronym === 'SY'), mode)
})

test('22l：SY 是 Fun 类、没有 classic 热键', () => {
  const sy = CHALLENGE_MODS.find((m) => m.acronym === 'SY')!
  assert.equal(sy.name, 'Synesthesia')
  assert.equal(sy.type, 'Fun')
  assert.equal(sy.classicHotkey, null)
})

test('22l：SY 在 Fun 栏里排在 MU 之后——catch 的官方次序（Muted … Synesthesia 末位，CatchRuleset.cs:150-159）', () => {
  const order = challengeModsForRuleset('catch').map((m) => m.acronym)
  assert.ok(order.indexOf('MU') < order.indexOf('SY'))
})

test('22l：SY 不与任何 mod 互斥——叠在别的 mod 上不会顶掉它们，别的 mod 也不会顶掉它', () => {
  for (const mode of ['osu', 'catch'] as const) {
    const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
    assert.deepEqual(toggleModWithGroups(['HD', 'DT', 'MU'], 'SY', groups).sort(), ['DT', 'HD', 'MU', 'SY'], mode)
    assert.deepEqual(toggleModWithGroups(['SY'], 'HR', groups).sort(), ['HR', 'SY'], mode)
  }
})
