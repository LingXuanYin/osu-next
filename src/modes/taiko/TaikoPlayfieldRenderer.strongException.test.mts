// 24b 号票修复轮：`nextUnjudgedIsStrongNonDrumRoll` 的两处官方语义修正——见 `TaikoPlayfieldRenderer.ts`
// 该函数头注释与 verify-24b 报告 §4（P2）。对照 `TaikoModSingleTap.cs:90-93`
// （`playfield.HitObjectContainer.AliveObjects.FirstOrDefault(h => h.Result?.HasResult != true)`）：
//   1. 判定完成看主判定（`judged`），不要求强音符第二击也定型（`strongJudged`）。
//   2. 只有"已经滚入 playfield"（`trackTimeMs >= obj.time - timeRangeMs`）的物件才参与判断，
//      谱面中段的空档（上一个已判完、下一个强音符还没滚入）应该锁键，不能提前放行。
// 这两条断言按官方旧实现（`judged && strongJudged` / 遍历全部物件不看 alive）都会红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextUnjudgedIsStrongNonDrumRoll } from './TaikoPlayfieldRenderer.ts'
import type { TaikoHitState } from './TaikoRuleset.ts'

const TIME_RANGE_MS = 1000
/** 18d（D225）起 `nextUnjudgedIsStrongNonDrumRoll` 多一个出场余量比例参数。这个文件测的是 24b 的两处语义修正，与余量无关，取 0（= 18d 之前的存活起点 `S − preempt`）；
 *  余量本身的断言在 `taikoPreempt.test.mts`。 */
const NO_ENTRY_MARGIN = 0

function hit(overrides: Partial<TaikoHitState>): TaikoHitState {
  return {
    kind: 'hit',
    index: 0,
    time: 0,
    hitType: 'centre',
    isStrong: false,
    scrollPxPerMs: 0.1,
    judged: false,
    result: null,
    strongJudged: false,
    strongResult: null,
    heldAction: null,
    firstHitTimeMs: null,
    samples: [],
    ...overrides,
  }
}

test('strong 音符主判已出、强击未定型时不再放行任意键（官方看 Result.HasResult，不看第二击）', () => {
  // 强音符主判已出（judged=true）但强击子判定还没定型（strongJudged=false）——官方视为
  // `Result.HasResult===true`，`AliveObjects.FirstOrDefault` 会跳过它去找下一个未判定物件。
  const objects: TaikoHitState[] = [
    hit({ index: 0, time: 1000, isStrong: true, judged: true, strongJudged: false }),
    hit({ index: 1, time: 1600, isStrong: false, judged: false }),
  ]
  // 两个物件都已滚入（trackTimeMs 足够晚）。下一个未判定物件是物件 1（普通音符），应该锁键。
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 1600, TIME_RANGE_MS, NO_ENTRY_MARGIN), false)
})

test('strong 音符主判已出、强击未定型时——旧实现（judged && strongJudged）会误放行，新实现不会', () => {
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, isStrong: true, judged: true, strongJudged: false })]
  const oldBehavior = (() => {
    for (const obj of objects) {
      const resolved = obj.judged && obj.strongJudged
      if (resolved) continue
      return obj.isStrong
    }
    return false
  })()
  assert.equal(oldBehavior, true, '前提：旧实现确实会在这个夹具上误放行')
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 1000, TIME_RANGE_MS, NO_ENTRY_MARGIN), false)
})

test('下一个未判定物件是强音符、但还没滚入 playfield（空档）——应该锁键，不提前放行', () => {
  const objects: TaikoHitState[] = [hit({ index: 0, time: 5000, isStrong: true, judged: false })]
  // trackTimeMs=3000，appearAt = 5000 - 1000 = 4000，还没滚入。
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3000, TIME_RANGE_MS, NO_ENTRY_MARGIN), false)
})

test('强音符已滚入 playfield 且未判定——放行任意键', () => {
  const objects: TaikoHitState[] = [hit({ index: 0, time: 5000, isStrong: true, judged: false })]
  // trackTimeMs=4200 >= appearAt(4000)。
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4200, TIME_RANGE_MS, NO_ENTRY_MARGIN), true)
})

test('全部物件已判定——返回 false', () => {
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, judged: true, strongJudged: true })]
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 9999, TIME_RANGE_MS, NO_ENTRY_MARGIN), false)
})
