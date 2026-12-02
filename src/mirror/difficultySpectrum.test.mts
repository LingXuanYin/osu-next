// 73c：卡片上的难度谱（官方 `DifficultySpectrumDisplay`）与展开后的难度列表（官方 `BeatmapCardDifficultyList`）的分组与排序。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DIFFICULTIES_BEFORE_COLLAPSING, difficultyRows, spectrumGroups } from './difficultySpectrum.ts'
import type { ListingDifficulty } from './types.ts'

const d = (mode: ListingDifficulty['mode'], version: string, stars: number): ListingDifficulty => ({ mode, version, stars })

test('难度谱：一个游玩模式一组（osu、taiko、catch、mania 的顺序），组内按星级从低到高，每个难度一个点', () => {
  const groups = spectrumGroups([d('mania', '4K', 3.3), d('osu', 'Hard', 4.1), d('osu', 'Easy', 1.6), d('taiko', 'Oni', 5)])
  assert.deepEqual(
    groups.map((g) => g.mode),
    ['osu', 'taiko', 'mania'],
  )
  assert.deepEqual(groups[0]!.dots, [1.6, 4.1])
  assert.equal(groups[0]!.count, 2)
  assert.equal(groups[0]!.collapsed, false)
})

test('难度谱：整套超过 12 个难度，所有组都收成「图标 + 个数」，不画点（官方 `DifficultySpectrumDisplay.cs:70,168`）', () => {
  const many = Array.from({ length: MAX_DIFFICULTIES_BEFORE_COLLAPSING + 1 }, (_, i) => d(i < 8 ? 'osu' : 'taiko', `D${i}`, i + 1))
  const groups = spectrumGroups(many)
  assert.equal(groups.length, 2)
  assert.ok(groups.every((g) => g.collapsed && g.dots.length === 0))
  assert.deepEqual(
    groups.map((g) => g.count),
    [8, 5],
  )
  // 刚好 12 个不收起。
  assert.equal(spectrumGroups(many.slice(0, MAX_DIFFICULTIES_BEFORE_COLLAPSING)).every((g) => !g.collapsed), true)
})

test('难度谱：没有难度（镜像没给）是空', () => {
  assert.deepEqual(spectrumGroups([]), [])
})

test('难度列表：模式分组，组内按星级升序；换组处标出间隔；星级相同保持原顺序', () => {
  const rows = difficultyRows([d('mania', '4K', 3.3), d('osu', 'Hard', 4.1), d('osu', 'Easy', 1.6), d('osu', 'Normal', 1.6), d('taiko', 'Oni', 5)])
  assert.deepEqual(
    rows.map((r) => `${r.mode}:${r.version}`),
    ['osu:Easy', 'osu:Normal', 'osu:Hard', 'taiko:Oni', 'mania:4K'],
  )
  assert.deepEqual(
    rows.map((r) => r.groupStart),
    [true, false, false, true, true],
  )
})
