// 43r：成绩卡右键菜单的内容规则（`scoreContextMenu.ts`）。期望值来自官方 `BeatmapLeaderboardScore.cs:614-641`（`pinned-b11b274d`）的字面结构：
//   · 「Use these mods」只在 `copyableMods.Length > 0` 时出现（`:623`），文字黄色（`MenuItemType.Highlighted`）；
//   · 分隔线只在前面已有项时加（`:631`）；
//   · 「Watch replay」在有回放入口时出现（`:634`）；「Delete」恒在（`:637`），红色（`Destructive`）；
//   · `copyableMods` = `Score.Mods` 里 `IsValidMod` 为真且 `Type != System` 的那些（`:621`），保持 `Score.Mods` 的顺序。
// Copy link（`:626`，要在线成绩 id）与 Export（`:636`，Q13 不做）本机没有对应项，所以菜单里不会出现。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyableMods, copyableModsFrom, scoreMenuEntries, SCORE_MENU_LABELS } from './scoreContextMenu.ts'

test('copyableModsFrom：System 类型的 mod 永远不复制（官方 :620 注释「system mods should never be copied across」）', () => {
  const defs = [
    { acronym: 'HD', type: 'DifficultyIncrease' },
    { acronym: 'TD', type: 'System' },
    { acronym: 'DT', type: 'DifficultyIncrease' },
  ] as const
  assert.deepEqual(copyableModsFrom(['HD', 'TD', 'DT'], defs), ['HD', 'DT'])
})

test('copyableModsFrom：保持成绩里 mods 的顺序，不按目录顺序重排；目录里没有的缩写丢掉', () => {
  const defs = [
    { acronym: 'HR', type: 'DifficultyIncrease' },
    { acronym: 'HD', type: 'DifficultyIncrease' },
  ] as const
  assert.deepEqual(copyableModsFrom(['HD', 'ZZ', 'HR'], defs), ['HD', 'HR'])
})

test('copyableMods：只留当前模式面板里有的 mod（FI 只在 mania 注册）', () => {
  assert.deepEqual(copyableMods(['DT', 'FI'], 'osu'), ['DT'])
  assert.deepEqual(copyableMods(['DT', 'FI'], 'mania'), ['DT', 'FI'])
})

test('copyableMods：无 mod 的成绩没有可复制的', () => {
  assert.deepEqual(copyableMods([], 'osu'), [])
})

test('302：成绩里的 DS 与 1K–10K 在 mania 里可复制、保持成绩里的顺序；osu! 的面板里没有它们，丢掉', () => {
  assert.deepEqual(copyableMods(['4K', 'DS'], 'mania'), ['4K', 'DS'])
  assert.deepEqual(copyableMods(['DS', '10K'], 'mania'), ['DS', '10K'])
  assert.deepEqual(copyableMods(['4K', 'DS'], 'osu'), [])
})

test('有可复制的 mod、有回放：套用 / 分隔线 / 观看回放 / 删除，顺序与官方一致', () => {
  const entries = scoreMenuEntries({ copyable: ['HD'] })
  assert.deepEqual(entries, [
    { kind: 'item', id: 'use-mods', label: SCORE_MENU_LABELS.useMods, tone: 'highlighted' },
    { kind: 'spacer' },
    { kind: 'item', id: 'watch-replay', label: SCORE_MENU_LABELS.watchReplay, tone: 'standard' },
    { kind: 'item', id: 'delete', label: SCORE_MENU_LABELS.delete, tone: 'destructive' },
  ])
})

test('没有可复制的 mod：不出「套用」，也就不出分隔线（官方 :631 `items.Count > 0` 才加）', () => {
  const entries = scoreMenuEntries({ copyable: [] })
  assert.deepEqual(
    entries.map((e) => (e.kind === 'item' ? e.id : e.kind)),
    ['watch-replay', 'delete'],
  )
})

test('菜单里没有 Copy link 与 Export：本机没有在线成绩，导出方向一律不做（Q13）', () => {
  const ids = scoreMenuEntries({ copyable: ['HD'] }).flatMap((e) => (e.kind === 'item' ? [e.id] : []))
  assert.equal(ids.includes('copy-link'), false)
  assert.equal(ids.includes('export'), false)
})

test('#50 D2 官方成绩（没有本地文件，官方 `Score.Files.Count <= 0` 就在 :629 返回）：只有「Use these mods」，没有分隔线、观看回放、删除；没有可复制的 mod 时菜单是空的', () => {
  const online = scoreMenuEntries({ copyable: ['HD'], local: false })
  assert.deepEqual(online.map((e) => (e.kind === 'item' ? e.id : e.kind)), ['use-mods'])
  assert.deepEqual(scoreMenuEntries({ copyable: [], local: false }), [])
})
