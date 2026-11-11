// 09b 乙段：游玩屏「局末交一个点」的接线逻辑（`Gameplay.svelte` 只调它）。出处：官方只有玩家自己的局写「上一局」
// （`SubmittingPlayer.cs:240-246`），一局只写一次；取点的筛选与口径在 `offsetSuggestion.ts`（甲段，有自己的单测），这里只钉
// 「谁交、交几次、用哪个偏移」。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRunOffsetRecorder } from './offsetRunRecorder.ts'
import { createOffsetSuggestionStore } from './offsetSuggestion.ts'
import { createHitEvent, type HitEvent } from '../../scoring/hitEvent.ts'
import { HitResult } from '../../scoring/hitResult.ts'

/** `count` 个命中事件（有判定窗、判为命中），误差全是 `timeOffsetMs`。 */
function lateHits(count: number, timeOffsetMs: number): HitEvent[] {
  return Array.from({ length: count }, () =>
    createHitEvent({ timeOffsetMs, gameplayRate: 1, result: HitResult.Great, hitObject: null, lastHitObject: null }),
  )
}

test('实况局交一次：点 = (这一局开始时的偏移, 命中误差中位数)，建议 = 偏移 − 中位数', () => {
  const store = createOffsetSuggestionStore()
  const recorder = createRunOffsetRecorder({ live: true, mods: ['HR'], globalOffsetMs: 10, store })
  recorder.submit(lateHits(60, 30))
  assert.equal(store.points().length, 1)
  assert.equal(store.suggestion(), -20)
})

test('回放与 autoplay（live: false）不交——官方只有玩家自己的局写「上一局」', () => {
  const store = createOffsetSuggestionStore()
  createRunOffsetRecorder({ live: false, mods: [], globalOffsetMs: 0, store }).submit(lateHits(60, 30))
  assert.equal(store.points().length, 0)
})

test('同一局只算一次：通关后再收到退出、或退出按钮连点两下，不产生第二个点', () => {
  const store = createOffsetSuggestionStore()
  const recorder = createRunOffsetRecorder({ live: true, mods: [], globalOffsetMs: 0, store })
  recorder.submit(lateHits(60, 30))
  recorder.submit(lateHits(60, 30))
  assert.equal(store.points().length, 1)
})

test('事件不足 50、或带变速 mod 的局不进历史；被拒绝的也算「这一局交过了」', () => {
  const store = createOffsetSuggestionStore()
  const short = createRunOffsetRecorder({ live: true, mods: [], globalOffsetMs: 0, store })
  short.submit(lateHits(49, 30))
  const dt = createRunOffsetRecorder({ live: true, mods: ['DT'], globalOffsetMs: 0, store })
  dt.submit(lateHits(60, 30))
  assert.equal(store.points().length, 0)
  // 被拒绝之后再交同一批够数的事件，仍然不算（一局一次，先到先算）。
  short.submit(lateHits(60, 30))
  assert.equal(store.points().length, 0)
})

test('偏移取创建时给的值（这一局开始时的偏移），之后设置变了也不影响这个点', () => {
  const store = createOffsetSuggestionStore()
  const recorder = createRunOffsetRecorder({ live: true, mods: [], globalOffsetMs: -20, store })
  recorder.submit(lateHits(60, -20)) // 偏移 −20 下命中误差中位数 −20
  assert.equal(store.points()[0]!.globalOffsetMs, -20)
  assert.equal(store.suggestion(), 0)
})
