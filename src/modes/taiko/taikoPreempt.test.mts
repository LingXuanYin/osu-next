// 22h-2（D207）单测：每个物件按自己的滚动速度算 preempt——本仓绘制几何的对应值
// （`x = hitTargetX + (S − t)·s_i·trackWidth/(base·timeRange)`，物件在画布右缘即 `S − t = timeRange·base/s_i`），
// 以及 SG 门（`nextUnjudgedIsStrongNonDrumRoll`）与渲染器共用同一条公式。
//
// 18d（D225）追加：出场余量（官方保守包围盒 `Inflate(100)`）折成的时间、与 preempt（HD 淡出起点）是两个量。期望值全部手算，不 import 被测常量。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taikoEntryMarginPx, taikoObjectAppearLeadMs, taikoObjectPreemptMs } from './taikoPreempt.ts'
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
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 2999, 1000, 0), false, '尚未滚入')
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3000, 1000, 0), true, '自己的 preempt 起算：已滚入')
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3500, 1000, 0), true, '旧公式在 3500 仍判 false（4000 才起算）')
})

test('SG 门：快速强音符的存活起点是 S − timeRange/2（比旧公式更晚才滚入）', () => {
  // SV 2：preempt = 500 → 存活自 4500。旧公式 4000 就放行。
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, judged: true }), hit({ index: 1, time: 5000, isStrong: true, scrollPxPerMs: 2 })]
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4000, 1000, 0), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4499, 1000, 0), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 4500, 1000, 0), true)
})

// ─────────────────────────────────────────────────────────────────────────────
// 18d（D225）：出场余量。官方 `ScrollingHitObjectContainer.cs:208` 的保守包围盒 `Inflate(100)` → taiko 的 `OverlappingScrollAlgorithm.GetDisplayStartTime`
// （`:21-27`）：`visibleDuration = (scrollLength + offset)·timeRange / multiplier / scrollLength`，`appearAt = S − visibleDuration`。
// ─────────────────────────────────────────────────────────────────────────────

test('出场余量 100 单位 = barHeight/2 像素：官方 1 单位 = barHeight/200 px（TaikoPlayfieldAdjustmentContainer 缩放）', () => {
  // 手算：1280×720 → barHeight = 720·200/768 = 187.5 → 余量 93.75；1920×1080 → 281.25 → 140.625；100 → 50。
  assert.equal(taikoEntryMarginPx(187.5), 93.75)
  assert.equal(taikoEntryMarginPx(281.25), 140.625)
  assert.equal(taikoEntryMarginPx(100), 50)
  assert.equal(taikoEntryMarginPx(200), 100, '恰为官方高 200 单位时，1 单位 = 1 px，余量就是 100')
})

test('出场提前量 = preempt·(1 + 余量/轨道宽)；同速物件', () => {
  // 1280×720：timeRange = ((16/9·480 − 160)/100·1000)/Math.fround(1.4)（手写官方 ComputeTimeRange）≈ 4952.38 ms；
  // hitTargetX = 240，轨道宽 1040，余量 93.75 → 比例 0.090144230…；提前量 = 4952.38 × 1.090144… ≈ 5398.8 ms。
  const timeRange = (((16 / 9) * 480 - 160) / 100 * 1000) / Math.fround(1.4)
  const ratio = 93.75 / 1040
  const lead = taikoObjectAppearLeadMs(timeRange, 0.35, 0.35, ratio)
  assert.ok(Math.abs(lead - timeRange * (1 + ratio)) < 1e-9)
  assert.ok(Math.abs(lead - 5398.8) < 0.1, `手算约 5398.8 ms，实际 ${lead}`)
  assert.ok(lead > taikoObjectPreemptMs(timeRange, 0.35, 0.35), '出场比 HD 淡出起点（S − preempt）早')
})

test('出场余量折成的时间也随该物件自己的滚速缩放（官方 `/ multiplier`）：SV 0.5 的物件提前量加倍，SV 2 的减半', () => {
  const ratio = 0.1
  assert.ok(Math.abs(taikoObjectAppearLeadMs(1000, 1, 1, ratio) - 1100) < 1e-9)
  assert.ok(Math.abs(taikoObjectAppearLeadMs(1000, 1, 0.5, ratio) - 2200) < 1e-9, 'preempt 2000 × 1.1')
  assert.ok(Math.abs(taikoObjectAppearLeadMs(1000, 1, 2, ratio) - 550) < 1e-9, 'preempt 500 × 1.1')
  // 同一个物理位置：不管 SV 多大，出场时物件都在轨道起点之外同样的余量（余量按像素固定，不是按时间固定）：
  // 屏上速度 ∝ s，走过余量的时间 = 余量像素 / 屏上速度；提前量 − preempt 恰为这个时间。
  for (const s of [0.5, 1, 2]) {
    const lead = taikoObjectAppearLeadMs(1000, 1, s, ratio)
    const preempt = taikoObjectPreemptMs(1000, 1, s)
    assert.ok(Math.abs((lead - preempt) / preempt - ratio) < 1e-12, `SV×${s}：余量占 preempt 的比例应恒为 ${ratio}`)
  }
})

test('余量比例不是有限正数（0、负、NaN、Infinity）：提前量退回 preempt，不产生 NaN / Infinity', () => {
  for (const bad of [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(taikoObjectAppearLeadMs(1000, 1, 1, bad), 1000)
    assert.equal(taikoObjectAppearLeadMs(1000, 1, 0.5, bad), 2000)
  }
})

test('SG 门的存活起点含出场余量（官方 AliveObjects 按含余量的 LifetimeStart 判）：比例 0.1 时 S=5000 的强音符自 3900 起算存活（同速，timeRange 1000）', () => {
  // 提前量 = 1000 × 1.1 = 1100 → 存活自 3900；比例 0 时是 4000。
  const objects: TaikoHitState[] = [hit({ index: 0, time: 5000, isStrong: true })]
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3899, 1000, 0.1), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3900, 1000, 0.1), true)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 3950, 1000, 0), false, '比例 0（18d 之前）在 3950 仍未存活')
})

test('SG 门：慢速强音符（SV 0.5）的存活起点 = S − 2·timeRange·(1 + 比例)', () => {
  const objects: TaikoHitState[] = [hit({ index: 0, time: 1000, judged: true }), hit({ index: 1, time: 9000, isStrong: true, scrollPxPerMs: 0.5 })]
  // 比例 0.1：提前量 = 2000 × 1.1 = 2200 → 存活自 6800。
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 6799, 1000, 0.1), false)
  assert.equal(nextUnjudgedIsStrongNonDrumRoll(objects, 6800, 1000, 0.1), true)
})
