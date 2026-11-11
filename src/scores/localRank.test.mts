// 43v：难度面板上的本地成绩等级（官方 `PanelLocalRankDisplay`，`pinned-b11b274d`，`osu.Game/Screens/Select/PanelLocalRankDisplay.cs`）的取数规则。期望值是官方字面：
//   · `:90` 订阅的集合是 `BeatmapHash == beatmap.Hash && !DeletePending` 的成绩（本站：`beatmapMd5` 相同；删除 = 记录被删，不会出现在输入里）；
//   · `:103-104` 再按规则集过滤（`ruleset.Value.Equals(s.Ruleset)`），取 `MaxBy(TotalScore, -Date.Ticks)` ⇒ **总分**最高者，同分取**最早**的那条（不是评级最高者）；
//   · `:111-112` 显示它的 `Rank`；没有成绩时整个小牌隐藏（`Alpha = 0`）。
// 本站的「评级」是成绩里存的原始评级，银色升级（HD / FL 等把 S、X 升成 SH、XH）是展示层的职责（`resultsRank.ts`），与排行榜、结算页同一口径。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localRankIndex, localRankKey, type LocalRankTarget } from './localRank.ts'
import { ScoreRank } from '../scoring/rank.ts'
import type { StoredScoreRecord } from './types.ts'

/** 单测的入口：和轮播一样，先建表、再按难度查表。 */
function localRankOf(records: readonly StoredScoreRecord[], target: LocalRankTarget) {
  return localRankIndex(records).get(localRankKey(target)) ?? null
}

let n = 0
function record(patch: Partial<StoredScoreRecord>): StoredScoreRecord {
  n += 1
  return {
    id: `r${n}`,
    beatmapMd5: 'md5-a',
    mode: 'osu',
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

const target = { beatmapMd5: 'md5-a', mode: 'osu' } as const

test('没有这个难度的成绩：不显示（null）', () => {
  assert.equal(localRankOf([], target), null)
  assert.equal(localRankOf([record({ beatmapMd5: 'md5-other' })], target), null)
})

test('取总分最高的那条的评级，不是评级最高的那条', () => {
  const rows = [record({ totalScore: 900_000, rank: ScoreRank.A }), record({ totalScore: 800_000, rank: ScoreRank.S }), record({ totalScore: 700_000, rank: ScoreRank.X })]
  assert.equal(localRankOf(rows, target)?.rank, ScoreRank.A)
})

test('总分相同取最早游玩的那条（官方 `-Date.Ticks`）', () => {
  const rows = [record({ totalScore: 500, rank: ScoreRank.B, playedAt: 3_000 }), record({ totalScore: 500, rank: ScoreRank.C, playedAt: 1_000 }), record({ totalScore: 500, rank: ScoreRank.A, playedAt: 2_000 })]
  assert.equal(localRankOf(rows, target)?.rank, ScoreRank.C)
  assert.equal(localRankOf([...rows].reverse(), target)?.rank, ScoreRank.C, '与输入顺序无关')
})

test('别的难度（md5）与别的规则集的成绩不参与', () => {
  const rows = [
    record({ totalScore: 999_999, rank: ScoreRank.X, beatmapMd5: 'md5-other' }),
    record({ totalScore: 999_998, rank: ScoreRank.S, mode: 'taiko' }),
    record({ totalScore: 100, rank: ScoreRank.D }),
  ]
  assert.equal(localRankOf(rows, target)?.rank, ScoreRank.D)
})

test('失败的一局（F）只要总分最高就显示 F：显示的是那条成绩自己的评级', () => {
  const rows = [record({ totalScore: 300, rank: ScoreRank.F }), record({ totalScore: 200, rank: ScoreRank.B })]
  const shown = localRankOf(rows, target)
  assert.equal(shown?.rank, ScoreRank.F)
  assert.equal(shown?.colourVar, '--rank-f')
})

test('银色升级：S / X 带 HD、FL 等升成 SH / XH，颜色令牌跟着换；A 带 HD 不变', () => {
  assert.deepEqual(localRankOf([record({ rank: ScoreRank.S, mods: ['HD'] })], target), { rank: ScoreRank.SH, colourVar: '--rank-sh' })
  assert.deepEqual(localRankOf([record({ rank: ScoreRank.X, mods: ['FL'] })], target), { rank: ScoreRank.XH, colourVar: '--rank-xh' })
  assert.deepEqual(localRankOf([record({ rank: ScoreRank.A, mods: ['HD'] })], target), { rank: ScoreRank.A, colourVar: '--rank-a' })
  assert.deepEqual(localRankOf([record({ rank: ScoreRank.S, mods: ['DT'] })], target), { rank: ScoreRank.S, colourVar: '--rank-s' })
})
