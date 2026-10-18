// 22h-2（D207）单测：每个物件按自己的滚动速度算 preempt——本仓绘制几何的对应值
// （`x = hitTargetX + (S − t)·s_i·trackWidth/(base·timeRange)`，物件在画布右缘即 `S − t = timeRange·base/s_i`），
// 以及 SG 门（`nextUnjudgedIsStrongNonDrumRoll`）与渲染器共用同一条公式。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taikoObjectPreemptMs } from './taikoPreempt.ts'
import { nextUnjudgedIsStrongNonDrumRoll } from './TaikoPlayfieldRenderer.ts'
import type { TaikoHitState } from './TaikoRuleset.ts'

test('与基准同速：preempt = timeRange', () => {
  assert.equal(taikoObjectPreemptMs(1000, 1, 1), 1000)
  assert.equal(taikoObjectPreemptMs(2000, 0.35, 0.35), 2000)
})

test('慢于基准（SV 0.5）：preempt 加倍；快于基准（SV 2）：减半', () => {
  assert.equal(taikoObjectPreemptMs(1000, 1, 0.5), 2000)
  assert.equal(taikoObjectPreemptMs(1000, 1, 2), 500)
  assert.equal(taikoObjectPreemptMs(1000, 1, 0.25), 4000)
})

test('基准不是 1 时按比值：base 1.4、obj 0.7 → 2×timeRange', () => {
  assert.ok(Math.abs(taikoObjectPreemptMs(1000, 1.4, 0.7) - 2000) < 1e-9)
})

test('任一速度不是正数（0、负、NaN）：退回 timeRange，不产生 Infinity / NaN', () => {
  assert.equal(taikoObjectPreemptMs(1000, 1, 0), 1000)
  assert.equal(taikoObjectPreemptMs(1000, 1, -1), 1000)
  assert.equal(taikoObjectPreemptMs(1000, 0, 1), 1000)
  assert.equal(taikoObjectPreemptMs(1000, 1, Number.NaN), 1000)
  assert.equal(taikoObjectPreemptMs(1000, Number.NaN, 1), 1000)
})

function hit(overrides: Partial<TaikoHitState>): TaikoHitState {
  return {
    kind: 'hit',
    index: 0,
    time: 0,
    hitType: 'centre',
    isStrong: false,
    scrollPxPerMs: 1,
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

test('SG 门：慢速强音符的存活起点是 S − 2·timeRange（旧公式 S − timeRange 在这里会晚放行）', () => {
  // 第一个物件（基准速度 1，已判完）；第二个是 SV 0.5 的强音符，S = 5000，timeRange = 1000 → preempt = 2000 → 存活自 3000。
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, judged: true }), hit({ index: 1, time: 5000, isStrong: true, scrollPxPerMs: 0.5 })]
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 2999, 1000), false, '尚未滚入')
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3000, 1000), true, '自己的 preempt 起算：已滚入')
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3500, 1000), true, '旧公式在 3500 仍判 false（4000 才起算）')
})

test('SG 门：快速强音符的存活起点是 S − timeRange/2（比旧公式更晚才滚入）', () => {
  // SV 2：preempt = 500 → 存活自 4500。旧公式 4000 就放行。
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, judged: true }), hit({ index: 1, time: 5000, isStrong: true, scrollPxPerMs: 2 })]
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4000, 1000), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4499, 1000), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4500, 1000), true)
})
