// 39i：旧版血条（官方 `LegacyHealthDisplay.cs`、`HealthDisplay.cs`，`pinned-b11b274d`）的显示状态机。期望值由官方公式独立手算：
//   填充色 `getFillColour`（`LegacyHealthDisplay.cs:93-102`）、标记取哪张图（`:127-133`、`:151-157`）、填充宽度每帧追目标（`:75-77`，OutQuint、帧间隔夹在 0–200 ms）、
//   标记位置（`:79`）、鼓起 1.2 → 0.8（`:242-246`）、闪光（`:233-240`）、开局的涨血动画（`HealthDisplay.cs:105-139`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FILL_OFFSET, createLegacyHealthState, fillWidthStep, legacyFillColour, legacyHealthView, legacyMarker, markerPosition, stepLegacyHealth, type LegacyHealthState } from './legacyHealthModel.ts'

function near(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}`)
}

test('填充色：≥ 0.5 是白；0.2–0.5 从白线性变黑（t = (0.5 − hp) / 0.5）；< 0.2 从黑线性变红（t = (0.2 − hp) / 0.2）', () => {
  assert.deepEqual(legacyFillColour(1), { r: 255, g: 255, b: 255 })
  assert.deepEqual(legacyFillColour(0.5), { r: 255, g: 255, b: 255 })
  // hp 0.3：t = 0.4，白 × 0.6 = 153
  for (const c of ['r', 'g', 'b'] as const) near(legacyFillColour(0.3)[c], 153)
  // hp 0.2：t = 0.6，白 × 0.4 = 102（刚好不进 < 0.2 的分支）
  for (const c of ['r', 'g', 'b'] as const) near(legacyFillColour(0.2)[c], 102)
  // hp 0.1：t = 0.5，黑 → 红的一半 = (127.5, 0, 0)
  near(legacyFillColour(0.1).r, 127.5)
  near(legacyFillColour(0.1).g, 0)
  assert.deepEqual(legacyFillColour(0), { r: 255, g: 0, b: 0 })
})

test('标记：旧式按血量换 ki / kidanger（< 0.5）/ kidanger2（< 0.2），不着色；新式用 marker，着填充色，≥ 0.5 加色混合', () => {
  assert.deepEqual(legacyMarker(0.7, 'old'), { texture: 'scorebar-ki', tint: null, additive: false })
  assert.deepEqual(legacyMarker(0.5, 'old'), { texture: 'scorebar-ki', tint: null, additive: false })
  assert.deepEqual(legacyMarker(0.49, 'old'), { texture: 'scorebar-kidanger', tint: null, additive: false })
  assert.deepEqual(legacyMarker(0.2, 'old'), { texture: 'scorebar-kidanger', tint: null, additive: false })
  assert.deepEqual(legacyMarker(0.19, 'old'), { texture: 'scorebar-kidanger2', tint: null, additive: false })
  const high = legacyMarker(0.8, 'new')
  assert.deepEqual({ texture: high.texture, additive: high.additive, tint: high.tint }, { texture: 'scorebar-marker', additive: true, tint: { r: 255, g: 255, b: 255 } })
  const low = legacyMarker(0.3, 'new')
  assert.equal(low.additive, false)
  near(low.tint!.r, 153)
})

test('填充条的位置：旧式 (3, 10) × 1.6，新式 (7.5, 7.8) × 1.6（LegacyHealthDisplay.cs:187、:196）', () => {
  near(FILL_OFFSET.old.x, 4.8)
  near(FILL_OFFSET.old.y, 16)
  near(FILL_OFFSET.new.x, 12)
  near(FILL_OFFSET.new.y, 12.48)
})

test('填充宽度每帧追目标：宽 = 当前 + (目标 − 当前) × OutQuint(夹到 [0, 200] 的帧间隔 / 200)', () => {
  assert.equal(fillWidthStep(10, 110, 0), 10)
  // 16 ms：OutQuint(0.08) = 1 − 0.92^5 = 0.34092…，所以 0 → 100 走到 34.09…
  near(fillWidthStep(0, 100, 16), 100 * (1 - Math.pow(0.92, 5)))
  // 帧间隔夹在 200：1000 ms 与 200 ms 一样，一步到位
  assert.equal(fillWidthStep(0, 100, 1000), 100)
  assert.equal(fillWidthStep(80, 20, 200), 20)
})

test('标记的位置 = 填充条位置 + (填充宽, 新式取填充高的一半、旧式 0)（LegacyHealthDisplay.cs:79）', () => {
  assert.deepEqual(markerPosition('old', FILL_OFFSET.old, 100, 30), { x: 104.8, y: 16 })
  const m = markerPosition('new', FILL_OFFSET.new, 100, 30)
  near(m.x, 112)
  near(m.y, 12.48 + 15)
})

/** 以 `dt` 为帧间隔、从 `from` 推到 `to`（含），每帧血量由 `healthAt` 给。 */
function run(state: LegacyHealthState, from: number, to: number, healthAt: (t: number) => number, dt = 10, hitsAt: (t: number) => number = () => 0): void {
  for (let t = from; t <= to; t += dt) stepLegacyHealth(state, { nowMs: t, dtMs: dt, health: healthAt(t), hitCount: hitsAt(t), maxFillWidth: 100 })
}

test('开局涨血动画：每 150 ms 把显示值抬 0.05（150 ms 线性），抬满时直接到位；每一步都闪一次（HealthDisplay.cs:105-139）', () => {
  const s = createLegacyHealthState(1, 0)
  const view = (t: number): number => legacyHealthView(s, t).current
  let flashes = 0
  let lastFlashAt = -1
  for (let t = 0; t <= 3100; t += 10) {
    const before = s.flashAtMs
    stepLegacyHealth(s, { nowMs: t, dtMs: 10, health: 1, hitCount: 0, maxFillWidth: 100 })
    if (s.flashAtMs !== null && s.flashAtMs !== before) {
      flashes++
      lastFlashAt = s.flashAtMs
    }
    if (t === 140) assert.equal(view(t), 0, '第一次触发在 150 ms')
    if (t === 150) near(view(t), 0)
    if (t === 220) near(view(t), 0.05 * (70 / 150))
    if (t === 300) near(view(t), 0.05)
    if (t === 450) near(view(t), 0.1)
  }
  assert.equal(flashes, 20, '0.05 × 20 = 1，共 20 步，每步一次闪光')
  assert.equal(lastFlashAt, 3000)
  assert.equal(view(3100), 1)
  assert.equal(view(3000), 1, '最后一步抬满：transform 直接走完（FinishInitialAnimation）')
})

test('开局涨血中血量一变，立刻结束动画、显示值取当前血量（HealthDisplay.cs:84-90）', () => {
  const s = createLegacyHealthState(1, 0)
  run(s, 0, 500, () => 1)
  assert.ok(legacyHealthView(s, 500).current < 0.5)
  run(s, 510, 520, () => 0.9)
  assert.equal(legacyHealthView(s, 520).current, 0.9)
  run(s, 530, 600, () => 0.9)
  assert.equal(legacyHealthView(s, 600).current, 0.9, '动画已结束，不再往上抬')
})

test('开局血量是 0（taiko 的累积血条）：不涨血，显示值就是血量（HealthDisplay.cs:107）', () => {
  const s = createLegacyHealthState(0, 0)
  run(s, 0, 400, () => 0)
  assert.equal(legacyHealthView(s, 400).current, 0)
  run(s, 410, 420, () => 0.25)
  assert.equal(legacyHealthView(s, 420).current, 0.25)
})

test('动画结束后显示值跟血量逐帧一致，填充宽度追着它走（OutQuint 阻尼）', () => {
  const s = createLegacyHealthState(0.5, 0)
  run(s, 0, 4000, (t) => (t < 3500 ? 0.5 : 0.8), 10)
  // 填充宽度追到 0.8 × 100，帧间隔 10 ms，足够收敛
  near(legacyHealthView(s, 4000).fillWidth, 80, 0.01)
  assert.equal(legacyHealthView(s, 4000).current, 0.8)
})

// 下面几例都从血量 0 起步（没有开局涨血动画），再把血量抬到要测的值：开局涨血时显示值逐帧在涨，标记每帧都会鼓起，会盖掉要测的东西。
test('血量上升时标记鼓起：缩放 1.2 → 0.8，150 ms 线性，之后停在 0.8；没鼓起过是 1', () => {
  const s = createLegacyHealthState(0, 0)
  run(s, 0, 90, () => 0)
  assert.equal(legacyHealthView(s, 90).markerScale, 1, '血量一直不变：从没鼓起过')
  stepLegacyHealth(s, { nowMs: 100, dtMs: 10, health: 0.6, hitCount: 0, maxFillWidth: 100 })
  near(legacyHealthView(s, 100).markerScale, 1.2)
  near(legacyHealthView(s, 100 + 75).markerScale, 1.0)
  near(legacyHealthView(s, 100 + 150).markerScale, 0.8)
  near(legacyHealthView(s, 100 + 1000).markerScale, 0.8)
})

test('血量下降不鼓起（HealthChanged(increase) 只在上升时调 Bulge，LegacyHealthDisplay.cs:82-87）：标记停在上次鼓起之后的 0.8，不回到 1.2', () => {
  const s = createLegacyHealthState(0, 0)
  stepLegacyHealth(s, { nowMs: 100, dtMs: 10, health: 0.6, hitCount: 0, maxFillWidth: 100 })
  stepLegacyHealth(s, { nowMs: 1000, dtMs: 10, health: 0.4, hitCount: 0, maxFillWidth: 100 })
  near(legacyHealthView(s, 1000).markerScale, 0.8)
})

test('命中判定闪一次（同一帧多次命中只闪一次，AddOnce），闪光副本缩放 1 → 2（≥ 0.5 加色）或 1.6、透明度 1 → 0，120 ms OutQuad', () => {
  const s = createLegacyHealthState(0, 0)
  stepLegacyHealth(s, { nowMs: 100, dtMs: 10, health: 0.8, hitCount: 0, maxFillWidth: 100 })
  assert.equal(legacyHealthView(s, 200).explode, null, '血量涨了但没有命中判定：不闪')
  stepLegacyHealth(s, { nowMs: 3510, dtMs: 10, health: 0.8, hitCount: 3, maxFillWidth: 100 })
  // 60 ms：OutQuad(0.5) = 0.75
  const mid = legacyHealthView(s, 3510 + 60).explode!
  near(mid.scale, 1 + 1 * 0.75)
  near(mid.alpha, 1 - 0.75)
  assert.equal(mid.epic, true)
  assert.equal(legacyHealthView(s, 3510 + 120).explode!.alpha, 0)
  assert.equal(legacyHealthView(s, 3510 + 130).explode, null, '走完就收起')
  // 低血量：不加色，目标 1.6
  const low = createLegacyHealthState(0, 0)
  stepLegacyHealth(low, { nowMs: 100, dtMs: 10, health: 0.3, hitCount: 0, maxFillWidth: 100 })
  stepLegacyHealth(low, { nowMs: 3510, dtMs: 10, health: 0.3, hitCount: 1, maxFillWidth: 100 })
  const lowMid = legacyHealthView(low, 3510 + 60).explode!
  near(lowMid.scale, 1 + 0.6 * 0.75)
  assert.equal(lowMid.epic, false)
  // 闪光时标记也鼓一下（`Flash` 先 `Bulge()`，:235）
  near(legacyHealthView(low, 3510).markerScale, 1.2)
})
