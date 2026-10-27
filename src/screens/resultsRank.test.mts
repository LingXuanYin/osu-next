import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import { RANK_LETTER_SPACING_EM, computeRankDisplay } from './resultsRank.ts'

test('评级字距 = 官方 RankText 的 Spacing(-15) / 字号(76)，约 −0.2em（46e，D271）', () => {
  assert.ok(Math.abs(RANK_LETTER_SPACING_EM - -15 / 76) < 1e-12)
  assert.ok(RANK_LETTER_SPACING_EM < -0.19 && RANK_LETTER_SPACING_EM > -0.2)
})

test('失败恒显示 F，不看 rank/mods', () => {
  assert.deepEqual(computeRankDisplay(ScoreRank.X, true, true), { text: 'F', silver: false, cssVar: '--rank-f' })
  assert.deepEqual(computeRankDisplay(ScoreRank.D, true, false), { text: 'F', silver: false, cssVar: '--rank-f' })
})

test('非失败态、无 HD/FL：X→SS、S→S，其余原样', () => {
  assert.equal(computeRankDisplay(ScoreRank.X, false, false).text, 'SS')
  assert.equal(computeRankDisplay(ScoreRank.S, false, false).text, 'S')
  assert.equal(computeRankDisplay(ScoreRank.A, false, false).text, 'A')
  assert.equal(computeRankDisplay(ScoreRank.B, false, false).text, 'B')
  assert.equal(computeRankDisplay(ScoreRank.C, false, false).text, 'C')
  assert.equal(computeRankDisplay(ScoreRank.D, false, false).text, 'D')
  for (const r of [ScoreRank.X, ScoreRank.S, ScoreRank.A, ScoreRank.B, ScoreRank.C, ScoreRank.D]) {
    assert.equal(computeRankDisplay(r, false, false).silver, false)
  }
})

test('非失败态、开 HD/FL：X→XH、S→SH，且标记 silver', () => {
  const xh = computeRankDisplay(ScoreRank.X, false, true)
  assert.equal(xh.text, 'XH')
  assert.equal(xh.silver, true)
  assert.equal(xh.cssVar, '--rank-xh')

  const sh = computeRankDisplay(ScoreRank.S, false, true)
  assert.equal(sh.text, 'SH')
  assert.equal(sh.silver, true)
  assert.equal(sh.cssVar, '--rank-sh')
})

test('开 HD/FL 但评级本身不是 S/X：不受影响、不标 silver（adjustRankForSilverMods 语义）', () => {
  const a = computeRankDisplay(ScoreRank.A, false, true)
  assert.equal(a.text, 'A')
  assert.equal(a.silver, false)
})

test('已经是 ScoreRank.XH/SH 输入（未来若上游直接产出银色 rank）也能正确识别', () => {
  // adjustRankForSilverMods(XH, false) === XH（非 X/S 时原样返回），确认幂等。
  const xh = computeRankDisplay(ScoreRank.XH, false, false)
  assert.equal(xh.text, 'XH')
  assert.equal(xh.silver, true)
})
