// 117（A-02、A-09、A-14）：logo 自身几层容器的变换（seam：`createLogoMotion`、`rubberBand`）。
// 期望值是官方曲线的闭式，不调用产品的缓动实现（framework DefaultEasingFunction.cs）：
//   Out = 1 − (1 − p)²；OutQuint = 1 − (1 − p)⁵；OutElastic = 2^(−10p)·sin((p − 0.075)·2π/0.3) + 1 − 2^(−10)·sin(0.925·2π/0.3)·p。
// 官方出处见 `logoMotion.ts` 头注释（OsuLogo.cs:321-323、:344-347、:368-379、:385-398、:416-427、:440-454）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLogoMotion, rubberBand } from './logoMotion.ts'

const out = (p: number): number => 1 - (1 - p) ** 2
const outQuint = (p: number): number => 1 - (1 - p) ** 5
const ELASTIC_K = (2 * Math.PI) / 0.3
const outElastic = (p: number): number => 2 ** (-10 * p) * Math.sin((p - 0.075) * ELASTIC_K) + 1 - 2 ** -10 * Math.sin(0.925 * ELASTIC_K) * p

function near(actual: number, want: number, label: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - want) <= eps, `${label}：应为 ${want}，实际 ${actual}`)
}

test('悬停：500 ms OutElastic 放大到 1.1（有 Action 时）；离开从当前值 500 ms OutElastic 回 1', () => {
  const m = createLogoMotion()
  m.hover(1000, true, true)
  near(m.values(1000).hoverScale, 1, 't=0')
  near(m.values(1100).hoverScale, 1 + 0.1 * outElastic(0.2), 't=100')
  near(m.values(1500).hoverScale, 1.1, 't=500')
  m.hover(1600, false, true)
  near(m.values(1850).hoverScale, 1.1 + (1 - 1.1) * outElastic(0.5), '离开后 250 ms')
  near(m.values(2200).hoverScale, 1, '离开后 600 ms')
})

test('悬停：没有 Action（enlarge = false）时不放大（OsuLogo.cs:418）', () => {
  const m = createLogoMotion()
  m.hover(0, true, false)
  near(m.values(300).hoverScale, 1, '仍是 1')
})

test('按下：1000 ms Out 缩到 0.9；松开从当前值 500 ms OutElastic 回 1', () => {
  const m = createLogoMotion()
  m.press(0)
  near(m.values(250).bounceScale, 1 - 0.1 * out(0.25), '按下 250 ms')
  m.release(400)
  const from = 1 - 0.1 * out(0.4)
  near(m.values(400).bounceScale, from, '松开那一刻')
  near(m.values(500).bounceScale, from + (1 - from) * outElastic(0.2), '松开 100 ms')
  near(m.values(900).bounceScale, 1, '松开 500 ms')
})

test('拖动：偏移按 len^0.6 / len 收缩（橡皮筋），松开 800 ms OutElastic 回原点', () => {
  // 3-4-5：长度 5 → 5^0.6 = 2.6265…，方向不变。
  const p = rubberBand(30, 40)
  near(Math.hypot(p.x, p.y), 50 ** 0.6, '长度', 1e-9)
  near(p.x / p.y, 0.75, '方向', 1e-12)
  assert.deepEqual(rubberBand(0, 0), { x: 0, y: 0 })
  const m = createLogoMotion()
  m.drag(100, 30, 40)
  near(m.values(100).dragX, p.x, '拖动中 x')
  near(m.values(100).dragY, p.y, '拖动中 y')
  m.dragEnd(200)
  near(m.values(400).dragX, p.x * (1 - outElastic(0.25)), '松开 200 ms x')
  near(m.values(1000).dragY, 0, '松开 800 ms y')
})

test('节拍：60 ms Out 压到 1 − 0.02·adj，再 2 拍 OutQuint 回 1（快压慢弹，不是对称余弦）', () => {
  const m = createLogoMotion()
  m.beat(0, 500, 1, false)
  near(m.values(30).beatScale, 1 - 0.02 * out(0.5), '压缩途中')
  near(m.values(60).beatScale, 0.98, '压到底')
  near(m.values(60 + 250).beatScale, 0.98 + 0.02 * outQuint(0.25), '回弹 1/4')
  near(m.values(60 + 1000).beatScale, 1, '两拍后回到 1')
  // 下一拍在回弹途中到来：从当时的值重新压。
  const m2 = createLogoMotion()
  m2.beat(0, 500, 0.5, false)
  m2.beat(500, 500, 0.5, false)
  const at500 = 0.99 + 0.01 * outQuint(440 / 1000)
  near(m2.values(500).beatScale, at500, '第二拍起点 = 当前值')
  near(m2.values(530).beatScale, at500 + (0.99 - at500) * out(0.5), '第二拍压缩途中')
})

test('振幅层：曲目在走时按 Damp(底数 0.9，指数 = 帧间隔) 趋向 1 − max(0, 振幅 − 0.4)·0.04；不在走时保持', () => {
  const m = createLogoMotion()
  m.update(0, { running: true, kiai: false, maxAmplitude: 0.9 })
  m.update(16, { running: true, kiai: false, maxAmplitude: 0.9 })
  const target = 1 - 0.5 * 0.04
  near(m.values(16).amplitudeScale, 1 + (target - 1) * (1 - 0.9 ** 16), '一帧之后')
  const held = m.values(16).amplitudeScale
  m.update(100, { running: false, kiai: false, maxAmplitude: 0.9 })
  near(m.values(100).amplitudeScale, held, '不在走时不变')
})

test('三角纹速度：初值 0.5；拍后 60 ms 加 adj×3（kiai ×6），之后 Damp 回 0.5×2（在走，底数 0.995）或 0.5（不在走，底数 0.9）', () => {
  const m = createLogoMotion()
  near(m.values(0).trianglesVelocity, 0.5, '初值')
  m.update(0, { running: true, kiai: false, maxAmplitude: 0 })
  m.beat(0, 500, 0.8, false)
  m.update(59, { running: true, kiai: false, maxAmplitude: 0 })
  const v59 = 0.5 + (1 - 0.5) * (1 - 0.995 ** 59)
  near(m.values(59).trianglesVelocity, v59, '60 ms 之前还没加')
  m.update(60, { running: true, kiai: false, maxAmplitude: 0 })
  const v60 = v59 + 2.4
  near(m.values(60).trianglesVelocity, v60 + (1 - v60) * (1 - 0.995 ** 1), '60 ms 时加上 0.8×3 再 Damp 一毫秒')
  const k = createLogoMotion()
  k.update(0, { running: true, kiai: true, maxAmplitude: 0 })
  k.beat(0, 500, 1, true)
  k.update(60, { running: true, kiai: true, maxAmplitude: 0 })
  const kv = 6.5 + (2 - 6.5) * (1 - 0.995 ** 60) // 调度的提速先于这一帧的 Damp（框架 Scheduler 在 Update 之前跑）
  near(k.values(60).trianglesVelocity, kv, 'kiai 拍加 6，目标 2')
  const p = createLogoMotion()
  p.update(0, { running: false, kiai: false, maxAmplitude: 0 })
  p.beat(0, 1000, 0.4, false)
  p.update(60, { running: false, kiai: false, maxAmplitude: 0 })
  p.update(76, { running: false, kiai: false, maxAmplitude: 0 })
  const pv = 1.7 + (0.5 - 1.7) * (1 - 0.9 ** 60) // 60 ms 时先加 0.4×3，再 Damp 60 ms
  near(p.values(76).trianglesVelocity, pv + (0.5 - pv) * (1 - 0.9 ** 16), '不在走：快速回落到 0.5')
})
