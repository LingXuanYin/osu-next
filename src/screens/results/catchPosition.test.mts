// #17 PR-3：catch 的接盘位置分布（纯函数）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { createHitEvent, type HitEvent } from '../../scoring/hitEvent.ts'
import { CATCH_PLAYFIELD_WIDTH, catchPositionBins, catchPositionSummary } from './catchPosition.ts'

function ev(result: HitResult, x: number | null): HitEvent {
  return createHitEvent({ timeOffsetMs: 0, gameplayRate: 1, result, hitObject: null, lastHitObject: null, position: x === null ? null : { x, y: 0 }, hasHitWindows: false })
}

test('宽 512 的 playfield 切成等宽的格，接住与漏接分开数', () => {
  const out = catchPositionBins([ev(HitResult.Great, 0), ev(HitResult.Great, 15), ev(HitResult.Miss, 16), ev(HitResult.LargeTickHit, 511.9), ev(HitResult.SmallTickMiss, 512)], 32)
  assert.equal(out.bins.length, 32)
  assert.deepEqual(out.bins[0], { caught: 2, missed: 0 })
  assert.deepEqual(out.bins[1], { caught: 0, missed: 1 })
  // 512 恰在右缘：落进最后一格，不越界。
  assert.deepEqual(out.bins[31], { caught: 1, missed: 1 })
  assert.equal(out.caught, 3)
  assert.equal(out.missed, 2)
  assert.equal(out.peak, 2)
})

test('果实、水滴、小水滴的命中与漏接都算；香蕉等奖励判定与没有位置的事件不算', () => {
  const out = catchPositionBins(
    [
      ev(HitResult.Great, 100),
      ev(HitResult.Miss, 100),
      ev(HitResult.LargeTickHit, 100),
      ev(HitResult.LargeTickMiss, 100),
      ev(HitResult.SmallTickHit, 100),
      ev(HitResult.SmallTickMiss, 100),
      ev(HitResult.LargeBonus, 100),
      ev(HitResult.SmallBonus, 100),
      ev(HitResult.IgnoreMiss, 100),
      ev(HitResult.Great, null),
    ],
    32,
  )
  assert.equal(out.caught, 3)
  assert.equal(out.missed, 3)
})

test('越界的位置夹进两端；没有事件时全是 0', () => {
  const out = catchPositionBins([ev(HitResult.Miss, -40), ev(HitResult.Miss, 900)], 8)
  assert.deepEqual([out.bins[0]!.missed, out.bins[7]!.missed], [1, 1])
  const empty = catchPositionBins([], 8)
  assert.equal(empty.peak, 0)
  assert.equal(empty.caught + empty.missed, 0)
})

test('摘要：接住数、总数、漏接最集中的是左 / 中 / 右三分之一里的哪一块', () => {
  const third = CATCH_PLAYFIELD_WIDTH / 3
  const events = [ev(HitResult.Great, 10), ev(HitResult.Miss, third * 2 + 30), ev(HitResult.Miss, third * 2 + 40), ev(HitResult.Miss, 10)]
  const s = catchPositionSummary(catchPositionBins(events, 32).bins)
  assert.equal(s.caught, 1)
  assert.equal(s.total, 4)
  assert.equal(s.worstThird, 'right')
  // 没有漏接：没有「最集中」。
  assert.equal(catchPositionSummary(catchPositionBins([ev(HitResult.Great, 10)], 32).bins).worstThird, null)
})
