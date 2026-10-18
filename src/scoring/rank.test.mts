import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank, adjustRankForSilverMods, hasSilverRankMod, SILVER_RANK_MODS } from './rank.ts'

// 22h-3 U12：银色升级的 mod 集合收成 `hasSilverRankMod`（HD、FL、CO、FI）。
// 期望值手写：官方 `AdjustRank` 的出处见 `rank.ts` 的 `SILVER_RANK_MODS` 注释（ModHidden.cs:23、ModFlashlight.cs:64；
// ModAccuracyChallenge.cs:91 恒等）。调用点（App.svelte、LeaderboardPanel.svelte）归 22h-4，这里只测纯函数。

const SILVER = ['HD', 'FL', 'CO', 'FI'] as const

test('银色集合恰好是 HD、FL、CO、FI（官方四个 AdjustRank 实现）', () => {
  assert.deepEqual([...SILVER_RANK_MODS].sort(), ['CO', 'FI', 'FL', 'HD'])
})

test('U12：HD、FL、CO、FI 各自一条都触发银色（CO/FI 是 ModHidden 子类，继承 AdjustRank）', () => {
  for (const acronym of SILVER) assert.equal(hasSilverRankMod([acronym]), true, acronym)
})

test('U12：不触发银色的 mod 与空集合：难度、速率、挑战、输入类都不成立（AC 的 AdjustRank 恒等）', () => {
  assert.equal(hasSilverRankMod([]), false)
  for (const acronym of ['HR', 'EZ', 'DT', 'NC', 'HT', 'DC', 'WU', 'WD', 'AS', 'AP', 'AL', 'SG', 'MU', 'AC']) {
    assert.equal(hasSilverRankMod([acronym]), false, acronym)
  }
})

test('U12：多个 mod 组合——含一个银色 mod 就触发，不含则不触发', () => {
  assert.equal(hasSilverRankMod(['HR', 'DT', 'CO']), true)
  assert.equal(hasSilverRankMod(['HR', 'DT', 'EZ']), false)
  assert.equal(hasSilverRankMod(['DT', 'FI']), true)
  assert.equal(hasSilverRankMod(['AC', 'MU']), false)
})

test('U12：X 与 S 在任一银色 mod 下升到 XH、SH；其余评级原样返回', () => {
  for (const acronym of SILVER) {
    const silver = hasSilverRankMod([acronym])
    assert.equal(adjustRankForSilverMods(ScoreRank.X, silver), ScoreRank.XH, `${acronym}：X→XH`)
    assert.equal(adjustRankForSilverMods(ScoreRank.S, silver), ScoreRank.SH, `${acronym}：S→SH`)
    for (const rank of [ScoreRank.F, ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.SH, ScoreRank.XH]) {
      assert.equal(adjustRankForSilverMods(rank, silver), rank, `${acronym}：${rank} 原样`)
    }
  }
})

test('U12：没有银色 mod 时 X、S 不升级（签名与语义不变）', () => {
  const none = hasSilverRankMod(['HR', 'DT'])
  assert.equal(adjustRankForSilverMods(ScoreRank.X, none), ScoreRank.X)
  assert.equal(adjustRankForSilverMods(ScoreRank.S, none), ScoreRank.S)
})
