// #13：选歌页分组下拉的两个缺口——「按键数」（官方 `GroupMode.Variant`，只有 mania 提供）与「按获得评级」（官方 `GroupMode.RankAchieved`）。
// 期望值是官方字面（`pinned-b11b274d`）：
//   · `osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:238-246` Variant：ruleset 的 `AvailableVariants.Count() <= 1` 时回落成 None；
//     否则每个难度落进 `GetVariantForBeatmap(beatmap, mods)` 的组，组名 `GetVariantName`（mania：`{n}K`），order = 变体值；
//   · `:226-230`、`:469-475` RankAchieved：有本地成绩的难度进 `RankDisplayGroupDefinition(rank)`（order = `-(int)rank`，`BeatmapCarousel.cs:1208`），没有的进「Unplayed」（order `int.MaxValue`）；
//   · `:162-163` RankAchieved 时 `ShouldGroupBeatmapsTogether` 为假（每个难度单独成行）；
//   · `osu.Game/Screens/Select/FilterControl.cs:459-469` 下拉里只有变体数 > 1 的 ruleset 才有 Variant 一项；
//   · `osu.Game.Rulesets.Mania/ManiaRuleset.cs:519-523` `GetKeyCount` = `ManiaBeatmapConverter.GetColumnCount(…, mods)`；
//     `ManiaKeyMod.cs:19-28`、`ManiaModDualStages.cs:23-34` 对「本就是 mania 的谱面」早退，所以键位 mod 不改原生谱面的键数。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupModeForRuleset, groupRows, isGroupModeAvailable, GROUP_MODES, type SongSelectRow } from './songSelectFilter.ts'
import { setsGroupedTogether } from './songSelectCarousel.ts'
import { groupRankPalette, rankFromGroupKey } from './songSelectGroupRank.ts'
import { maniaKeyCount } from '../modes/mania/columns.ts'
import { localRankIndex, localRankKey } from '../scores/localRank.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from '../scores/types.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'

function makeDiff(overrides: Partial<StoredDifficultyMeta> = {}): StoredDifficultyMeta {
  return {
    difficultyFilename: 'diff.osu',
    title: 'Title',
    titleUnicode: 'Title',
    artist: 'Artist',
    artistUnicode: 'Artist',
    creator: 'Creator',
    version: 'Normal',
    tags: [],
    mode: 'mania',
    cs: 4,
    ar: 9,
    od: 8,
    hp: 5,
    bpmMin: 180,
    bpmMax: 180,
    lengthMs: 120_000,
    starRating: 5,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.mp3',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: -1,
    beatmapSetId: -1,
    beatmapMd5: 'hash',
    ...overrides,
  }
}

function makeSet(id: string): StoredBeatmapSetMeta {
  return { id, addedAt: 0, filename: `${id}.osz`, contentHash: id, sets: [] }
}

function row(setId: string, file: string, patch: Partial<StoredDifficultyMeta> = {}): SongSelectRow {
  return { set: makeSet(setId), diff: makeDiff({ difficultyFilename: file, beatmapMd5: `${setId}/${file}`, ...patch }) }
}

let n = 0
function score(row: SongSelectRow, patch: Partial<StoredScoreRecord>): StoredScoreRecord {
  n += 1
  return {
    id: `r${n}`,
    beatmapMd5: row.diff.beatmapMd5,
    mode: row.diff.mode,
    title: 't',
    artist: 'a',
    version: 'v',
    totalScore: 1000,
    accuracy: 0.9,
    highestCombo: 10,
    rank: ScoreRank.A,
    mods: [],
    playedAt: 1_000,
    ...patch,
  }
}

// ---- 键数：maniaKeyCount ----

test('maniaKeyCount：原生 mania 谱面的键数 = round(CS)，至少 1，超过 10 拆双舞台后取每舞台列数 × 2（奇数损失一列）', () => {
  assert.equal(maniaKeyCount(4), 4)
  assert.equal(maniaKeyCount(7), 7)
  assert.equal(maniaKeyCount(10), 10)
  assert.equal(maniaKeyCount(12), 12)
  assert.equal(maniaKeyCount(11), 10)
  assert.equal(maniaKeyCount(0), 1)
  assert.equal(maniaKeyCount(4.4), 4)
  assert.equal(maniaKeyCount(4.6), 5)
})

test('maniaKeyCount：键位 mod 与 DS 对原生 mania 谱面早退，不改键数（`ManiaKeyMod.cs:19-28`、`ManiaModDualStages.cs:23-34`）', () => {
  assert.equal(maniaKeyCount(4, ['7K']), 4)
  assert.equal(maniaKeyCount(7, ['4K']), 7)
  assert.equal(maniaKeyCount(7, ['1K']), 7)
  assert.equal(maniaKeyCount(4, ['DS']), 4)
  assert.equal(maniaKeyCount(4, ['DS', '9K', 'HD']), 4)
  assert.equal(maniaKeyCount(7, ['HD', 'DT']), 7)
})

// ---- 键数：分组 ----

test('groupRows(keyCount)：mania 按键数分组，order 是键数本身（4K 在 10K 之前，不按标题字符串排），标题 `{n}K`，身份与语言无关', () => {
  const rows = [row('a', 'a10', { cs: 10 }), row('b', 'b7', { cs: 7 }), row('c', 'c4', { cs: 4 }), row('d', 'd4', { cs: 4 }), row('e', 'e5', { cs: 5 })]
  const groups = groupRows(rows, 'keyCount', { ruleset: 'mania' })
  assert.deepEqual(
    groups.map((g) => ({ key: g.key, title: g.title, files: g.rows.map((r) => r.diff.difficultyFilename) })),
    [
      { key: 'keys:4', title: '4K', files: ['c4', 'd4'] },
      { key: 'keys:5', title: '5K', files: ['e5'] },
      { key: 'keys:7', title: '7K', files: ['b7'] },
      { key: 'keys:10', title: '10K', files: ['a10'] },
    ],
  )
})

test('groupRows(keyCount)：同一个集合里 4K 与 7K 两个难度，分别出现在两个组里（集合照样成组，`GroupedBeatmapSet(group, set)`）', () => {
  const rows = [row('s', 'four', { cs: 4 }), row('s', 'seven', { cs: 7 })]
  const groups = groupRows(rows, 'keyCount', { ruleset: 'mania' })
  assert.deepEqual(
    groups.map((g) => [g.key, g.rows.map((r) => r.diff.difficultyFilename)]),
    [
      ['keys:4', ['four']],
      ['keys:7', ['seven']],
    ],
  )
})

test('groupRows(keyCount)：非 mania 的 ruleset 没有这个分组方式，回落成不分组（`Grouping.cs:242-243` goto case None）', () => {
  const rows = [row('a', 'a', { mode: 'osu', cs: 4 }), row('b', 'b', { mode: 'osu', cs: 5 })]
  for (const ruleset of ['osu', 'taiko', 'catch'] as const) {
    const groups = groupRows(rows, 'keyCount', { ruleset })
    assert.equal(groups.length, 1, ruleset)
    assert.equal(groups[0]!.key, '', ruleset)
    assert.equal(groups[0]!.rows.length, 2, ruleset)
  }
})

test('groupModeForRuleset / isGroupModeAvailable：只有 mania 提供「按键数」，其余分组方式与模式无关；设置里存着的值不因此被改写', () => {
  const rulesets: RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
  for (const ruleset of rulesets) {
    for (const mode of GROUP_MODES) {
      if (mode === 'keyCount') continue
      assert.equal(isGroupModeAvailable(mode, ruleset), true, `${mode}/${ruleset}`)
      assert.equal(groupModeForRuleset(mode, ruleset), mode, `${mode}/${ruleset}`)
    }
  }
  assert.equal(isGroupModeAvailable('keyCount', 'mania'), true)
  assert.equal(groupModeForRuleset('keyCount', 'mania'), 'keyCount')
  for (const ruleset of ['osu', 'taiko', 'catch'] as const) {
    assert.equal(isGroupModeAvailable('keyCount', ruleset), false, ruleset)
    assert.equal(groupModeForRuleset('keyCount', ruleset), 'none', ruleset)
  }
})

// ---- 评级：分组 ----

test('groupRows(rankAchieved)：按本地最佳成绩的评级分组，order = -(int)rank：SS（银）在最前，D 之后是 F，没打过的「Unplayed」垫底', () => {
  const rows = [
    row('a', 'unplayed'),
    row('b', 'rankD'),
    row('c', 'rankXH'),
    row('d', 'rankA'),
    row('e', 'rankF'),
    row('f', 'rankSH'),
    row('g', 'rankX'),
    row('h', 'rankS'),
    row('i', 'rankB'),
    row('j', 'rankC'),
  ]
  const scores = [
    score(rows[1]!, { rank: ScoreRank.D }),
    score(rows[2]!, { rank: ScoreRank.XH }),
    score(rows[3]!, { rank: ScoreRank.A }),
    score(rows[4]!, { rank: ScoreRank.F }),
    score(rows[5]!, { rank: ScoreRank.SH }),
    score(rows[6]!, { rank: ScoreRank.X }),
    score(rows[7]!, { rank: ScoreRank.S }),
    score(rows[8]!, { rank: ScoreRank.B }),
    score(rows[9]!, { rank: ScoreRank.C }),
  ]
  const groups = groupRows(rows, 'rankAchieved', { ruleset: 'mania', localRanks: localRankIndex(scores) })
  assert.deepEqual(
    groups.map((g) => [g.key, g.rows[0]!.diff.difficultyFilename]),
    [
      ['rank:XH', 'rankXH'],
      ['rank:X', 'rankX'],
      ['rank:SH', 'rankSH'],
      ['rank:S', 'rankS'],
      ['rank:A', 'rankA'],
      ['rank:B', 'rankB'],
      ['rank:C', 'rankC'],
      ['rank:D', 'rankD'],
      ['rank:F', 'rankF'],
      ['rank:unplayed', 'unplayed'],
    ],
  )
  assert.deepEqual(
    groups.map((g) => g.title),
    ['银色 SS', 'SS', '银色 S', 'S', 'A', 'B', 'C', 'D', 'F', '未游玩'],
  )
})

test('groupRows(rankAchieved)：取的是总分最高那一局的评级，不是评级最高的那一局（`BeatmapCarousel.cs:833-852`）；同分取最早', () => {
  const a = row('a', 'a')
  const b = row('b', 'b')
  const scores = [
    score(a, { totalScore: 900_000, rank: ScoreRank.A }),
    score(a, { totalScore: 800_000, rank: ScoreRank.S }),
    score(b, { totalScore: 500, rank: ScoreRank.B, playedAt: 3_000 }),
    score(b, { totalScore: 500, rank: ScoreRank.C, playedAt: 1_000 }),
  ]
  const groups = groupRows([a, b], 'rankAchieved', { ruleset: 'mania', localRanks: localRankIndex(scores) })
  assert.deepEqual(groups.map((g) => [g.key, g.rows[0]!.diff.difficultyFilename]), [
    ['rank:A', 'a'],
    ['rank:C', 'b'],
  ])
})

test('groupRows(rankAchieved)：HD 打出的 S 显示成银色 S（SH），与普通 S 分开两组', () => {
  const plain = row('a', 'plain')
  const hidden = row('b', 'hidden')
  const scores = [score(plain, { rank: ScoreRank.S }), score(hidden, { rank: ScoreRank.S, mods: ['HD'] })]
  const groups = groupRows([plain, hidden], 'rankAchieved', { ruleset: 'mania', localRanks: localRankIndex(scores) })
  assert.deepEqual(groups.map((g) => [g.key, g.rows[0]!.diff.difficultyFilename]), [
    ['rank:SH', 'hidden'],
    ['rank:S', 'plain'],
  ])
})

test('groupRows(rankAchieved)：总分最高的一局是失败（F）就进 F 组，不是「Unplayed」', () => {
  const failed = row('a', 'failed')
  const groups = groupRows([failed], 'rankAchieved', { ruleset: 'mania', localRanks: localRankIndex([score(failed, { rank: ScoreRank.F })]) })
  assert.deepEqual(groups.map((g) => g.key), ['rank:F'])
})

test('groupRows(rankAchieved)：一个集合里几个难度各有各的评级，分进各自的组，没成绩的那个进「Unplayed」', () => {
  const rows = [row('s', 'easy'), row('s', 'normal'), row('s', 'hard')]
  const scores = [score(rows[0]!, { rank: ScoreRank.S }), score(rows[1]!, { rank: ScoreRank.A })]
  const groups = groupRows(rows, 'rankAchieved', { ruleset: 'mania', localRanks: localRankIndex(scores) })
  assert.deepEqual(groups.map((g) => [g.key, g.rows.map((r) => r.diff.difficultyFilename)]), [
    ['rank:S', ['easy']],
    ['rank:A', ['normal']],
    ['rank:unplayed', ['hard']],
  ])
})

test('groupRows(rankAchieved)：同一难度在别的模式下的成绩不算（成绩按模式分开记）；没传成绩表时全部是「Unplayed」', () => {
  const r = row('a', 'a', { mode: 'osu' })
  const other = score(r, { mode: 'taiko', rank: ScoreRank.S })
  assert.equal(localRankIndex([other]).has(localRankKey({ beatmapMd5: r.diff.beatmapMd5, mode: 'osu' })), false)
  assert.deepEqual(groupRows([r], 'rankAchieved', { ruleset: 'osu', localRanks: localRankIndex([other]) }).map((g) => g.key), ['rank:unplayed'])
  assert.deepEqual(groupRows([r], 'rankAchieved', { ruleset: 'osu' }).map((g) => g.key), ['rank:unplayed'])
})

test('groupRows(rankAchieved)：四个模式都能用', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const r = row('a', 'a', { mode })
    const groups = groupRows([r], 'rankAchieved', { ruleset: mode, localRanks: localRankIndex([score(r, { rank: ScoreRank.B })]) })
    assert.deepEqual(groups.map((g) => g.key), ['rank:B'], mode)
  }
})

// ---- 评级：面板形态与组标题配色 ----

test('setsGroupedTogether：按获得评级时每个难度单独成行（`Grouping.cs:162-163`）；按键数不改变集合成组', () => {
  assert.equal(setsGroupedTogether('title', 'rankAchieved'), false)
  assert.equal(setsGroupedTogether('artist', 'rankAchieved'), false)
  assert.equal(setsGroupedTogether('title', 'keyCount'), true)
  assert.equal(setsGroupedTogether('title', 'none'), true)
})

test('rankFromGroupKey：只认评级组的身份键', () => {
  assert.equal(rankFromGroupKey('rank:XH'), ScoreRank.XH)
  assert.equal(rankFromGroupKey('rank:X'), ScoreRank.X)
  assert.equal(rankFromGroupKey('rank:D'), ScoreRank.D)
  assert.equal(rankFromGroupKey('rank:F'), ScoreRank.F)
  assert.equal(rankFromGroupKey('rank:unplayed'), null)
  assert.equal(rankFromGroupKey('keys:4'), null)
  assert.equal(rankFromGroupKey('rank:ZZ'), null)
  assert.equal(rankFromGroupKey(''), null)
})

test('groupRankPalette：边框 / 发光取评级色，底色是它减半（Darken 1），SS / S 与银色的标题字用字母色，F 的折角用 Content1（`PanelGroupRankDisplay.cs:142-181`）', () => {
  const x = groupRankPalette(ScoreRank.X)
  assert.equal(x.colour, 'var(--rank-x)')
  assert.equal(x.surface, 'color-mix(in srgb, var(--rank-x) 50%, black)')
  assert.equal(x.icon, 'var(--ov-background5)')
  assert.equal(x.title, 'var(--rank-letter-gold-top)')
  assert.equal(groupRankPalette(ScoreRank.SH).title, 'var(--rank-letter-silver-top)')
  assert.equal(groupRankPalette(ScoreRank.S).colour, 'var(--rank-s)')
  const f = groupRankPalette(ScoreRank.F)
  assert.equal(f.icon, 'var(--ov-content1)')
  assert.equal(f.title, 'var(--rank-letter-f)')
  const a = groupRankPalette(ScoreRank.A)
  assert.equal(a.title, 'var(--ov-content1)')
  assert.equal(a.icon, 'var(--ov-background5)')
})
