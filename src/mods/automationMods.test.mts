// 22g 号票：自动化类 mod（AT / RX / SO）的目录、互斥、Ranked 与 Ctrl+Enter 的开局 mod 集，含 CN（Cinema）。
// 期望值手写，出处是官方源码（`pinned-b11b274d`）逐行读出来的，不从产品代码推出；每条的 file:line 在 `automationMods.ts` 的规则表里。
//
// 接缝：目录 / 互斥 / Ranked / 开局 mod 集是 mod 面板与选歌页消费的纯函数（`challengeCatalogue.ts`、`catalogue.ts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RulesetId } from '../beatmap/types.ts'
import { EXCLUSION_GROUPS, isModRanked, anyModUnranked } from './catalogue.ts'
import {
  challengeExclusionGroupsForRuleset,
  challengeModsForRuleset,
  toggleModWithGroups,
  withAutoplayMod,
} from './challengeCatalogue.ts'
import { hasAutoplayMod } from './automationMods.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
const automationOf = (mode: RulesetId): string[] =>
  challengeModsForRuleset(mode)
    .filter((m) => m.type === 'Automation')
    .map((m) => m.acronym)

const groupsOf = (mode: RulesetId): (readonly string[])[] => [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
/** 两个 acronym 在该模式的表里是否互斥（同在任意一组）。 */
const exclusive = (mode: RulesetId, a: string, b: string): boolean => groupsOf(mode).some((g) => g.includes(a) && g.includes(b))

test('自动化栏的成员与次序照官方 GetModsFor(Automation)：osu AT、CN、RX、AP、SO；taiko、catch AT、CN、RX；mania AT、CN', () => {
  // OsuRuleset.cs:195-202、TaikoRuleset.cs:167-172、CatchRuleset.cs:143-148、ManiaRuleset.cs:285-289：首项是 `MultiMod(Autoplay, Cinema)`，
  // 面板按 `ModSelectOverlay.cs:354` 的 `ModUtils.FlattenMod` 展开成两张卡，AT 在 CN 前。
  assert.deepEqual(automationOf('osu'), ['AT', 'CN', 'RX', 'AP', 'SO'])
  assert.deepEqual(automationOf('taiko'), ['AT', 'CN', 'RX'])
  assert.deepEqual(automationOf('catch'), ['AT', 'CN', 'RX'])
  assert.deepEqual(automationOf('mania'), ['AT', 'CN'])
})

test('四个新 mod 的名字与类型照官方：Autoplay / Cinema / Relax / Spun Out 都是 Automation', () => {
  // ModAutoplay.cs:16-19、ModCinema.cs:28-29（类型继承 ModAutoplay.cs:19）、ModRelax.cs:12-15、OsuModSpunOut.cs:18-21
  const byAcronym = new Map(challengeModsForRuleset('osu').map((m) => [m.acronym, m]))
  assert.equal(byAcronym.get('AT')?.name, 'Autoplay')
  assert.equal(byAcronym.get('CN')?.name, 'Cinema')
  assert.equal(byAcronym.get('RX')?.name, 'Relax')
  assert.equal(byAcronym.get('SO')?.name, 'Spun Out')
  for (const a of ['AT', 'CN', 'RX', 'SO']) assert.equal(byAcronym.get(a)?.type, 'Automation')
})

test('互斥（osu）：AT 与 RX、AP、SO、AS、AL、SG 互斥；RX 与 AP、AL、SG 互斥；AP 与 SO 互斥；RX 与 SO 不互斥', () => {
  // AT：ModAutoplay.cs:26（RX、AS）+ OsuModAutoplay.cs:15（AP、SO、AL、SG）；RX：ModRelax.cs:16（AT）+ OsuModRelax.cs:26（AP、AL、SG）；
  // AP：OsuModAutopilot.cs:27-35（SO、RX、AT）；SO：OsuModSpunOut.cs:23（AT、AP）；AL / SG：InputBlockingMod.cs:24（AT、RX）。
  const expectedPairs = [
    ['AT', 'RX'], ['AT', 'AP'], ['AT', 'SO'], ['AT', 'AS'], ['AT', 'AL'], ['AT', 'SG'],
    ['RX', 'AP'], ['RX', 'AL'], ['RX', 'SG'],
    ['AP', 'SO'],
  ]
  for (const [a, b] of expectedPairs) {
    assert.ok(exclusive('osu', a!, b!), `${a}-${b} 应互斥`)
    assert.ok(exclusive('osu', b!, a!), `${b}-${a} 应互斥`)
  }
  // RX 与 SO 官方两边都没列对方：可以同时选。
  assert.equal(exclusive('osu', 'RX', 'SO'), false)
  // 与无关的 mod 不互斥。
  for (const other of ['HD', 'HR', 'DT', 'NF', 'SD', 'FL', 'MU', 'AC']) {
    for (const a of ['AT', 'RX', 'SO']) assert.equal(exclusive('osu', a, other), false, `${a}-${other}`)
  }
})

test('互斥（taiko）：AT 与 RX、SG、AS；RX 与 SG', () => {
  // TaikoModAutoplay.cs:18（SG）；TaikoModRelax.cs:17（SG）；TaikoModSingleTap.cs:33（AT、RX）
  for (const [a, b] of [['AT', 'RX'], ['AT', 'SG'], ['AT', 'AS'], ['RX', 'SG']] as const) assert.ok(exclusive('taiko', a, b), `${a}-${b}`)
})

test('互斥（catch、mania）：catch 只有 AT 与 RX；mania 的 AT 与 AS；其余不互斥', () => {
  assert.ok(exclusive('catch', 'AT', 'RX'))
  assert.ok(exclusive('mania', 'AT', 'AS'))
  assert.equal(exclusive('mania', 'AT', 'HD'), false)
  assert.equal(exclusive('catch', 'AT', 'HD'), false)
})

test('互斥（CN，四个模式）：CN 与 AT、RX、AS、NF、SD、PF、AC 互斥；AT 与 NF、SD、PF 仍不互斥', () => {
  // ModAutoplay.cs:26（Cinema、RX、AS）+ ModCinema.cs:33（Autoplay、NoFail、ModFailCondition）；ModFailCondition.cs:14、ModNoFail.cs:21 反向列 Cinema；
  // SD、PF、AC 是 ModFailCondition 的子类（ModSuddenDeath.cs:14、ModPerfect.cs:14、ModAccuracyChallenge.cs:21）。
  for (const mode of MODES) {
    for (const other of ['AT', 'RX', 'AS', 'NF', 'SD', 'PF', 'AC']) {
      assert.ok(exclusive(mode, 'CN', other), `${mode} CN-${other} 应互斥`)
      assert.ok(exclusive(mode, other, 'CN'), `${mode} ${other}-CN 应互斥`)
    }
    // AT 与失败条件类不互斥（ModNoFail.cs:21、ModFailCondition.cs:14 列的是 Cinema，不是 Autoplay）：这是 CN 与 AT 唯一的规则差别。
    for (const other of ['NF', 'SD', 'PF']) assert.equal(exclusive(mode, 'AT', other), false, `${mode} AT-${other}`)
    for (const other of ['HD', 'HR', 'DT', 'MU']) assert.equal(exclusive(mode, 'CN', other), false, `${mode} CN-${other}`)
  }
})

test('互斥（CN，模式额外项）：osu 再与 AP、SO、AL、SG；taiko 再与 SG；catch、mania 没有额外项', () => {
  // OsuModCinema.cs:16（AP、SO、AL、SG，另有 Magnetised、Repel，本仓没有）；InputBlockingMod.cs:24 反向列 OsuModCinema；
  // TaikoModCinema.cs:19（SG），TaikoModSingleTap.cs:33 反向；CatchModCinema.cs:16 只有 MovingFast（本仓没有）；ManiaModCinema 没有覆写。
  for (const other of ['AP', 'SO', 'AL', 'SG']) assert.ok(exclusive('osu', 'CN', other), `osu CN-${other}`)
  assert.ok(exclusive('taiko', 'CN', 'SG'))
  assert.equal(exclusive('mania', 'CN', 'HD'), false)
  assert.equal(exclusive('catch', 'CN', 'HD'), false)
})

test('toggleModWithGroups：点 CN 顶掉已选的 AT、NF、SD；再点 AT 顶掉 CN', () => {
  assert.deepEqual(toggleModWithGroups(['HD', 'AT', 'NF', 'SD'], 'CN', groupsOf('osu')).sort(), ['CN', 'HD'])
  assert.deepEqual(toggleModWithGroups(['HD', 'CN'], 'AT', groupsOf('mania')).sort(), ['AT', 'HD'])
})

test('toggleModWithGroups：osu 点 AT 顶掉已选的 RX 与 AS，保留无关的 HD', () => {
  assert.deepEqual(toggleModWithGroups(['HD', 'RX', 'AS'], 'AT', groupsOf('osu')).sort(), ['AT', 'HD'])
})

test('toggleModWithGroups：osu 点 RX 不顶掉已选的 SO（同时开）', () => {
  assert.deepEqual(toggleModWithGroups(['SO'], 'RX', groupsOf('osu')).sort(), ['RX', 'SO'])
})

test('Ranked：AT、CN、RX 没有 Ranked 覆写（基类 false）；SO 是 UsesDefaultConfiguration（无设置，恒真）', () => {
  // Mod.cs:117（ModCinema.cs 同样没有覆写）；OsuModSpunOut.cs:24
  for (const mode of MODES) {
    assert.equal(isModRanked('AT', mode), false, `AT ${mode}`)
    assert.equal(isModRanked('CN', mode), false, `CN ${mode}`)
    assert.equal(isModRanked('RX', mode), false, `RX ${mode}`)
  }
  assert.equal(isModRanked('SO', 'osu'), true)
  assert.equal(anyModUnranked(['SO'], 'osu'), false)
  assert.equal(anyModUnranked(['SO', 'RX'], 'osu'), true)
  assert.equal(anyModUnranked(['AT'], 'mania'), true)
})

test('withAutoplayMod（Ctrl+Enter 的开局 mod 集）：把 AT 追加在末尾，顶掉与它不兼容的已选 mod（官方 SoloSongSelect.cs:117-120）', () => {
  assert.deepEqual(withAutoplayMod('osu', []), ['AT'])
  assert.deepEqual(withAutoplayMod('osu', ['HD', 'DT']), ['DT', 'HD', 'AT']) // 其余按面板顺序（DT 在 HD 之前），AT 在最后
  // RX、AP、AL 与 AT 不兼容：被去掉；SO 同样（OsuModAutoplay.cs:15）。
  assert.deepEqual(withAutoplayMod('osu', ['RX', 'HD', 'AP', 'SO', 'AL']), ['HD', 'AT'])
  // 已经选了 AT：不重复。
  assert.deepEqual(withAutoplayMod('osu', ['AT', 'HR']), ['HR', 'AT'])
  assert.deepEqual(withAutoplayMod('taiko', ['RX', 'SG', 'HD']), ['HD', 'AT'])
  assert.deepEqual(withAutoplayMod('mania', ['HD']), ['HD', 'AT'])
  assert.deepEqual(withAutoplayMod('catch', ['RX']), ['AT'])
  // 已选 CN 时 CN 与追加的 AT 互斥，CheckCompatibleSet 把双方都放进 invalid（ModUtils.cs:76-84），去掉之后再追加 AT：开出来是普通 Autoplay。
  assert.deepEqual(withAutoplayMod('osu', ['CN']), ['AT'])
  assert.deepEqual(withAutoplayMod('osu', ['HD', 'CN']), ['HD', 'AT'])
  assert.deepEqual(withAutoplayMod('mania', ['CN']), ['AT'])
})

test('withAutoplayMod：不改传进来的数组', () => {
  const selected = ['HD', 'RX']
  withAutoplayMod('osu', selected)
  assert.deepEqual(selected, ['HD', 'RX'])
})

test('hasAutoplayMod：AT 或 CN 在内即是 autoplay 局（官方 `OfType<ModAutoplay>()`，ReplayPlayer.cs:44、SoloSongSelect.cs:133）', () => {
  assert.equal(hasAutoplayMod(['AT']), true)
  assert.equal(hasAutoplayMod(['CN']), true)
  assert.equal(hasAutoplayMod(['HD', 'CN']), true)
  assert.equal(hasAutoplayMod(['HD']), false)
  assert.equal(hasAutoplayMod([]), false)
})
