// #17 PR-2：右侧 D 形评级盘的揭晓（照官方 V2 `ArgonScoreRankDisplay.cs`，`latest-20261126`）与分级环的分段（`GradedCirclesV2.cs:40-55`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS } from '../../scoring/scoreProcessor.ts'
import { TEXT_APPEAR_AT } from '../resultsAccuracyTimeline.ts'
import {
  ADDITIVE_DURATION,
  ADDITIVE_SCALE_TO,
  GLOW_FLASH_ALPHA,
  GLOW_FLASH_DURATION,
  GLOW_REST_ALPHA,
  LOW_RANK_FADE_DURATION,
  RANK_REVEAL_AT,
  RED_FLASH_DURATION,
  gradedRingSegments,
  rankDiscAt,
  resultsMood,
} from './rankDisc.ts'

const close = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`)

test('常量照官方 V2：揭晓时刻跟 PR-1 的评级落下（1950），闪光 0.7→0.3、1000 ms；叠加副本 1→1.2、500 ms；低评级淡入 300；红闪 2000', () => {
  assert.equal(RANK_REVEAL_AT, TEXT_APPEAR_AT)
  assert.equal(GLOW_REST_ALPHA, 0.3) // ArgonScoreRankDisplay.cs:172
  assert.equal(GLOW_FLASH_ALPHA, 0.7) // :298
  assert.equal(GLOW_FLASH_DURATION, 1000) // :299
  assert.equal(ADDITIVE_DURATION, 500) // :301-302
  assert.equal(ADDITIVE_SCALE_TO, 1.2) // :302
  assert.equal(LOW_RANK_FADE_DURATION, 300) // :306-307
  assert.equal(RED_FLASH_DURATION, 2000) // :343
})

test('揭晓之前：字形、叠加副本、光、红闪全是 0（`glowLayer.FadeOut()`、`rankSprite.FadeOut()`，:238-241）', () => {
  for (const rank of [ScoreRank.X, ScoreRank.A, ScoreRank.D]) {
    const s = rankDiscAt(rank, false, RANK_REVEAL_AT - 1)
    assert.deepEqual(s, { glyphAlpha: 0, additiveAlpha: 0, additiveScale: 1, glowAlpha: 0, redAlpha: 0 })
  }
})

test('高于 C：字形直接出现，叠加副本 500 ms OutQuint 淡出并放大到 1.2，光从 0.7 用 1000 ms OutSine 落回 0.3（:293-303）', () => {
  const r = 200
  const s = rankDiscAt(ScoreRank.B, false, RANK_REVEAL_AT + r)
  const q = applyEasing(Easing.OutQuint, r / 500)
  assert.equal(s.glyphAlpha, 1)
  close(s.additiveAlpha, 1 - q, '叠加副本不透明度')
  close(s.additiveScale, 1 + 0.2 * q, '叠加副本缩放')
  close(s.glowAlpha, 0.7 + (0.3 - 0.7) * applyEasing(Easing.OutSine, r / 1000), '光')
  assert.equal(s.redAlpha, 0)
  const at0 = rankDiscAt(ScoreRank.X, false, RANK_REVEAL_AT)
  close(at0.glowAlpha, 0.7, '揭晓那一刻光在峰值')
  close(at0.additiveAlpha, 1, '揭晓那一刻叠加副本满')
})

test('C 及以下（含 F）：字形与光 300 ms OutQuint 淡入，光的终值仍是 0.3，没有叠加副本（:304-308）', () => {
  for (const rank of [ScoreRank.C, ScoreRank.D, ScoreRank.F]) {
    const s = rankDiscAt(rank, false, RANK_REVEAL_AT + 120)
    const q = applyEasing(Easing.OutQuint, 120 / 300)
    close(s.glyphAlpha, q, '字形')
    close(s.glowAlpha, 0.3 * q, '光')
    assert.equal(s.additiveAlpha, 0)
  }
})

test('够 S 只因 miss 得 A：揭晓时整块红闪，2000 ms Out 退回（:339-349）', () => {
  close(rankDiscAt(ScoreRank.A, true, RANK_REVEAL_AT).redAlpha, 1, '揭晓那一刻全红')
  close(rankDiscAt(ScoreRank.A, true, RANK_REVEAL_AT + 500).redAlpha, 1 - applyEasing(Easing.Out, 500 / 2000), '红闪中途')
  assert.equal(rankDiscAt(ScoreRank.A, true, RANK_REVEAL_AT + 2000).redAlpha, 0)
  assert.equal(rankDiscAt(ScoreRank.A, false, RANK_REVEAL_AT + 10).redAlpha, 0)
})

test('终态（Infinity，不播时间线）：字形 1、光 0.3、叠加副本与红闪 0；NaN 按没开始算', () => {
  for (const rank of [ScoreRank.X, ScoreRank.D]) {
    const s = rankDiscAt(rank, true, Number.POSITIVE_INFINITY)
    assert.equal(s.glyphAlpha, 1)
    assert.equal(s.glowAlpha, 0.3)
    assert.equal(s.additiveAlpha, 0)
    assert.equal(s.redAlpha, 0)
  }
  assert.equal(rankDiscAt(ScoreRank.X, false, Number.NaN).glyphAlpha, 0)
})

test('分级环的段照 `GradedCirclesV2.cs:48-54`：D 拆成两半（贴 SS 的那半在最底下），首尾相接、没有缝；按模式的截断取', () => {
  for (const cutoffs of [BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS]) {
    const segs = gradedRingSegments(cutoffs)
    assert.deepEqual(
      segs.map((s) => s.rank),
      [ScoreRank.D, ScoreRank.X, ScoreRank.S, ScoreRank.A, ScoreRank.B, ScoreRank.C, ScoreRank.D],
    )
    assert.deepEqual(segs[0], { rank: ScoreRank.D, start: 0, end: cutoffs.c / 2 })
    assert.deepEqual(segs[1], { rank: ScoreRank.X, start: cutoffs.x - 0.01, end: 1 })
    assert.deepEqual(segs[2], { rank: ScoreRank.S, start: cutoffs.s, end: cutoffs.x - 0.01 })
    assert.deepEqual(segs[6], { rank: ScoreRank.D, start: cutoffs.c / 2, end: cutoffs.c })
    // 拼起来正好铺满一圈。
    const covered = segs.reduce((sum, s) => sum + (s.end - s.start), 0)
    close(covered, 1, '六段合起来一整圈')
  }
})

test('氛围：评级越高光越亮、压暗越轻；C 及以下明显压暗（本仓补的）', () => {
  const order = [ScoreRank.F, ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.SH, ScoreRank.X, ScoreRank.XH]
  for (let i = 1; i < order.length; i++) {
    const lo = resultsMood(order[i - 1]!)
    const hi = resultsMood(order[i]!)
    assert.ok(hi.wash >= lo.wash && hi.shade <= lo.shade, `评级 ${order[i]} 不比 ${order[i - 1]} 暗`)
  }
  assert.ok(resultsMood(ScoreRank.C).shade >= 0.2)
  assert.equal(resultsMood(ScoreRank.X).shade, 0)
  // 揭晓时整屏光的峰值（wash × 0.7 / 0.3）不超过 1。
  for (const rank of order) assert.ok((resultsMood(rank).wash * GLOW_FLASH_ALPHA) / GLOW_REST_ALPHA <= 1, `评级 ${rank} 的闪光峰值超过 1`)
})
