// #198「对齐 stable」：休息段的 section-pass / section-fail（`stableSection.ts`）。期望值手算。
//
// 夹具：谱面休息段 [1000, 11000]，收窄成 Period(1000, 10675)，时长 9675，中点 h = 1000 + 9675 / 2 = 5837.5。
// 闪烁表（相对 h）：(0, 100) 亮、(100, 200) 灭、(200, 300) 亮、(300, 400) 灭、(400, 1400) 亮、(1400, 1600) 从 1 线性淡到 0。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { breakCentreOpacity, stableSectionAt, stableSectionCueBetween, stableSectionInfoAlpha, stableSectionPassing } from './stableSection.ts'
import type { BreakDisplayPeriod } from './breakOverlayModel.ts'

const P: BreakDisplayPeriod = { start: 1000, end: 10675, duration: 9675 }
const H = 5837.5

test('中点之前不显示，中点之后按闪烁表亮灭', () => {
  assert.equal(stableSectionAt([P], H - 1), 0)
  assert.equal(stableSectionAt([P], H), 0, '恰好中点：区间是开的')
  assert.equal(stableSectionAt([P], H + 50), 1)
  assert.equal(stableSectionAt([P], H + 150), 0)
  assert.equal(stableSectionAt([P], H + 250), 1)
  assert.equal(stableSectionAt([P], H + 350), 0)
  assert.equal(stableSectionAt([P], H + 900), 1)
  assert.equal(stableSectionAt([P], H + 1500), 0.5, '淡出一半')
  assert.equal(stableSectionAt([P], H + 1600), 0)
})

test('休息段之外、谱面开始之前：不显示', () => {
  assert.equal(stableSectionAt([P], 500), 0)
  assert.equal(stableSectionAt([], H + 50), 0)
})

test('短休息段：休息段结束（收窄终点 + 325）之后立即不显示', () => {
  // [0, 1300] → Period(0, 975)，时长 975，中点 487.5；闪烁表的最后一段亮到 1887.5，但休息段在 1300 结束。
  const short: BreakDisplayPeriod = { start: 0, end: 975, duration: 975 }
  assert.equal(stableSectionAt([short], 487.5 + 500), 1)
  assert.equal(stableSectionAt([short], 1301), 0)
})

test('通过与否：血量 ≥ 0.5 为通过（与故事板 Pass 层同一条判据）', () => {
  assert.equal(stableSectionPassing(0.5), true)
  assert.equal(stableSectionPassing(0.49), false)
  assert.equal(stableSectionPassing(1), true)
})

test('出声：谱面时间走过中点的那一帧报一次；暂停、往回走、一步跨太远（seek）不报', () => {
  assert.equal(stableSectionCueBetween([P], H - 10, H + 6), true)
  assert.equal(stableSectionCueBetween([P], H - 10, H - 1), false)
  assert.equal(stableSectionCueBetween([P], H + 1, H + 20), false)
  assert.equal(stableSectionCueBetween([P], H, H), false)
  assert.equal(stableSectionCueBetween([P], H + 5, H - 5), false)
  assert.equal(stableSectionCueBetween([P], 0, H + 1), false)
})

test('原生信息块给 section 图让位：图亮着（含闪烁灭段）时信息块为 0，图之外信息块为 1，两者不同时可见', () => {
  // 淡出：h − 200 → h；淡回：h + 1600 → h + 1800。
  assert.equal(stableSectionInfoAlpha([P], 3000), 1, '休息段前半')
  assert.equal(stableSectionInfoAlpha([P], H - 200), 1)
  assert.equal(stableSectionInfoAlpha([P], H - 100), 0.5)
  assert.equal(stableSectionInfoAlpha([P], H), 0)
  assert.equal(stableSectionInfoAlpha([P], H + 150), 0, '闪烁的灭段里信息块也不回来')
  assert.equal(stableSectionInfoAlpha([P], H + 1600), 0)
  assert.equal(stableSectionInfoAlpha([P], H + 1700), 0.5)
  assert.equal(stableSectionInfoAlpha([P], H + 1800), 1)
  assert.equal(stableSectionInfoAlpha([P], 500), 1, '第一段之前')
  assert.equal(stableSectionInfoAlpha([], H), 1)
  // 两者的可见性互斥：逐 10 ms 扫整段，section 图可见的每一刻信息块都是 0；图消失 200 ms 之后信息块回到 1。
  for (let t = P.start; t <= P.end + 500; t += 10) {
    if (stableSectionAt([P], t) > 0) assert.equal(stableSectionInfoAlpha([P], t), 0, `t=${t}`)
  }
})

test('短休息段：section 图被休息段结束截断时，信息块从截断那一刻起淡回', () => {
  // 谱面休息段 [0, 1300] → Period(0, 975)，中点 487.5；图在 975 + 325 = 1300 截断（早于 487.5 + 1600）。
  const S: BreakDisplayPeriod = { start: 0, end: 975, duration: 975 }
  assert.equal(stableSectionInfoAlpha([S], 1300), 0)
  assert.equal(stableSectionInfoAlpha([S], 1400), 0.5)
  assert.equal(stableSectionInfoAlpha([S], 1500), 1)
})

test('剩余秒数、剩余时间条与信息块同一段让位：section 图亮着时三样都是 0，图消失后同时淡回', () => {
  // 覆盖层本身全显（fadeAlpha 1）的休息段中段。
  const at = (t: number) => breakCentreOpacity(1, stableSectionInfoAlpha([P], t))
  assert.deepEqual(at(3000), { counter: null, remaining: null, info: null }, '让位之外不写行内透明度')
  assert.deepEqual(at(H - 100), { counter: 0.5, remaining: 0.5, info: 0.5 })
  assert.deepEqual(at(H + 50), { counter: 0, remaining: 0, info: 0 })
  assert.deepEqual(at(H + 1700), { counter: 0.5, remaining: 0.5, info: 0.5 })
  assert.deepEqual(at(H + 1800), { counter: null, remaining: null, info: null })
  for (let t = P.start; t <= P.end + 500; t += 10) {
    if (stableSectionAt([P], t) > 0) assert.deepEqual(at(t), { counter: 0, remaining: 0, info: 0 }, `t=${t}`)
  }
  // 覆盖层自己在淡入淡出时，两者相乘。
  assert.deepEqual(breakCentreOpacity(0.4, 0.5), { counter: 0.2, remaining: 0.2, info: 0.2 })
})
