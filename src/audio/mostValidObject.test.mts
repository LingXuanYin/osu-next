// `getMostValidObjectIndex` 单测——逐字对照 `GameplaySampleTriggerSource.GetMostValidObject()`
// 的真值表（见 `mostValidObject.ts` 头注释）。每条用例都问"如果实现是错的，它会红吗"：用
// 具体的多物件场景断言绝对索引，不是只断言"非 null"。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMostValidObjectState,
  getMostValidObjectIndex,
  resetMostValidObjectState,
  resolveMostValidPiece,
  type MostValidCandidate,
  type MostValidPieceCandidate,
} from './mostValidObject.ts'

function c(timeMs: number, allJudged = false): MostValidCandidate {
  return { timeMs, allJudged }
}

test('空候选列表：恒返回 null，且不写坏 state', () => {
  const state = createMostValidObjectState()
  assert.equal(getMostValidObjectIndex([], 1000, 50, state), null)
  assert.equal(state.index, null)
})

test('第一次调用、离最近的未判定物件足够近：选中它（isCloseEnoughToCurrentTime 成立）', () => {
  const entries = [c(100), c(200), c(300)]
  const state = createMostValidObjectState()
  // missWindowMs=50 → 阈值 = candidate.time - 100；referenceTime=50 >= 100-100=0 成立
  const index = getMostValidObjectIndex(entries, 50, 50, state)
  assert.equal(index, 0)
})

test('第一次调用、离最近的未判定物件太远：FirstOrDefault 兜底选第一个（不是"不选"）', () => {
  const entries = [c(1000), c(1100)]
  const state = createMostValidObjectState()
  // referenceTime=0，阈值=1000-100=900，0<900，"不够近"——但 state 此前是 null，回退到第一个。
  const index = getMostValidObjectIndex(entries, 0, 50, state)
  assert.equal(index, 0)
})

test('已经选过一个（不够近的）候选后，之后仍然不够近——保留旧值不重新回退到 FirstOrDefault', () => {
  const entries = [c(1000), c(1100), c(1200)]
  const state = createMostValidObjectState()
  getMostValidObjectIndex(entries, 0, 50, state) // 选中 0（FirstOrDefault）
  assert.equal(state.index, 0)
  // 物件 0 还没判定，referenceTime 仍然离候选很远——不应该因为"还是不够近"就跳去别处。
  const index = getMostValidObjectIndex(entries, 10, 50, state)
  assert.equal(index, 0)
})

test('已选中的物件被判定完之后，重新扫描找下一个未判定的', () => {
  const entries = [c(100, true), c(200), c(300)]
  const state = createMostValidObjectState()
  state.index = 0 // 模拟"之前选中过 0，现在它已经判完"
  const index = getMostValidObjectIndex(entries, 150, 50, state)
  assert.equal(index, 1) // 下一个未判定、且离 150 足够近（阈值 200-100=100，150>=100）
})

test('全部物件都已判定：LastOrDefault——回退到最后一个物件（不是 null）', () => {
  const entries = [c(100, true), c(200, true), c(300, true)]
  const state = createMostValidObjectState()
  const index = getMostValidObjectIndex(entries, 9999, 50, state)
  assert.equal(index, 2)
})

test('reset 之后重新从头找——不残留旧游标', () => {
  const entries = [c(100), c(200)]
  const state = createMostValidObjectState()
  getMostValidObjectIndex(entries, 50, 50, state)
  assert.equal(state.index, 0)
  resetMostValidObjectState(state)
  assert.equal(state.index, null)
})

// ---- 变异测试：把"missWindowMs*2 阈值"改成"*1"，确认这条用例真的会红 ----
// 场景：已经选过 index0（此前的某次调用），index0 现在判完了——重新扫描找到唯一候选 index1
// （time=1000），referenceTime=850、missWindowMs=100：正确阈值=1000-200=800，850>=800→
// "足够近"→选中 1；错误实现（阈值=1000-100=900）850>=900 为假→"不够近"→`state.index` 非
// null（旧值 0）→保留旧值 0，不会跳到 1。两个实现在这条用例上给出不同的索引。
test('missWindowMs 阈值必须是 2 倍——单倍会让"新物件"被误判成"不够近"从而保留过期游标', () => {
  const entries = [c(50, true), c(1000)]
  const state = createMostValidObjectState()
  state.index = 0 // 模拟"上一次选中的是 index0，现在已经判完"
  const index = getMostValidObjectIndex(entries, 850, 100, state)
  assert.equal(index, 1, '2x 阈值下 850 应该被判定为"离 1000 足够近"，选中新候选')
})

// ---------------------------------------------------------------------
// 28c-B 号：`resolveMostValidPiece` ——嵌套层选择（`GetAllNested().OrderBy(EndTime)
// .SkipWhile(EndTime<=referenceTime).FirstOrDefault() ?? mostValidObject.HitObject`）。
// 三类官方典型场景各一条：mania 长条头/尾、滑条中段的 tick、转盘期间的 tick。
// ---------------------------------------------------------------------

function pc<T>(overrides: Partial<MostValidPieceCandidate<T>> & { timeMs: number; value: T }): MostValidPieceCandidate<T> {
  return { allJudged: false, ...overrides }
}

test('长条头/尾：头已结束、尾未结束——播尾的采样（对应官方 HoldNote 默认 NodeSamples[1]=空,若尾自己的值不同于头,必须选到尾而不是头）', () => {
  // 头 endTime=100（按下即算头结束）、尾 endTime=2000（整条长条结束）。referenceTime=500 落在
  // 两者之间：头已经"结束"（100<=500，被 SkipWhile 跳过），尾还没结束（2000>500）——选中尾。
  const entries = [
    pc({
      timeMs: 0,
      value: 'hold-fallback',
      nested: [
        { endTimeMs: 100, value: 'head-sample' },
        { endTimeMs: 2000, value: 'tail-sample' },
      ],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 500, 50, state)
  assert.equal(result, 'tail-sample')
})

test('长条头/尾：还没到头的结束时刻——两个嵌套子物件都"未结束"，按结束时间升序取最早的那个（头）', () => {
  const entries = [
    pc({
      timeMs: 0,
      value: 'hold-fallback',
      nested: [
        { endTimeMs: 100, value: 'head-sample' },
        { endTimeMs: 2000, value: 'tail-sample' },
      ],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 50, 50, state)
  assert.equal(result, 'head-sample')
})

test('滑条中段：referenceTime 落在两个 tick 之间——选下一个还没结束的 tick，不是已经过去的那个', () => {
  const entries = [
    pc({
      timeMs: 0,
      value: 'slider-head-sample',
      nested: [
        { endTimeMs: 200, value: 'tick-1' },
        { endTimeMs: 400, value: 'tick-2' },
        { endTimeMs: 600, value: 'tick-3' },
      ],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 350, 50, state)
  assert.equal(result, 'tick-2', 'tick-1(200) 已经过去；tick-2(400) 是剩下里最早的')
})

test('转盘期间的空击：所有嵌套 tick 都已经过去——退回候选自己（?? mostValidObject.HitObject）', () => {
  const entries = [
    pc({
      timeMs: 0,
      value: 'spinner-fallback-sample',
      nested: [
        { endTimeMs: 200, value: 'spin-tick-1' },
        { endTimeMs: 400, value: 'spin-tick-2' },
      ],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 9999, 50, state)
  assert.equal(result, 'spinner-fallback-sample')
})

test('候选没有 nested 字段（没有嵌套子物件）——恒退回候选自己的 value', () => {
  const entries = [pc({ timeMs: 0, value: 'plain' })]
  const state = createMostValidObjectState()
  assert.equal(resolveMostValidPiece(entries, 50, 50, state), 'plain')
})

test('候选已经整体判完（allJudged）——即使有 nested 也不看嵌套，直接退回候选自己（isAlreadyHit 分支）', () => {
  const entries = [
    pc({
      timeMs: 0,
      allJudged: true,
      value: 'already-hit-fallback',
      nested: [{ endTimeMs: 9999, value: 'should-not-be-picked' }],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 50, 50, state)
  assert.equal(result, 'already-hit-fallback')
})

test('没有任何候选——返回 null', () => {
  const state = createMostValidObjectState()
  assert.equal(resolveMostValidPiece([], 50, 50, state), null)
})

// ---- 变异测试：把 SkipWhile 的比较改成 `< referenceTime`（漏掉等号），确认用例会红 ----
// 场景：一个嵌套子物件的 endTime 恰好等于 referenceTime——官方 `<=` 应该跳过它（"已经结束"含
// 等于），错误实现的 `<` 会把它误判成"还没结束"从而选中它而不是下一个。
test('嵌套子物件 endTime 恰好等于 referenceTime——按官方 <= 应该跳过（"结束"含等于这一刻）', () => {
  const entries = [
    pc({
      timeMs: 0,
      value: 'fallback',
      nested: [
        { endTimeMs: 500, value: 'ends-exactly-now' },
        { endTimeMs: 600, value: 'next-one' },
      ],
    }),
  ]
  const state = createMostValidObjectState()
  const result = resolveMostValidPiece(entries, 500, 50, state)
  assert.equal(result, 'next-one', 'endTime===referenceTime 应该被跳过（<=），不是被选中')
})
