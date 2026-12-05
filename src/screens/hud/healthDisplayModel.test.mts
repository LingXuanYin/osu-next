// 07b：血条与血量低红边的逻辑。
//   血条（`ArgonHealthDisplay.cs`，`pinned-b11b274d`）：显示值按 `DampContinuously(半衰期 50 ms)` 追当前血量（`:157-159`）；
//     失误（命中判定但血量减少）时「损伤」那一段（显示值 → 失误前的发光值）停留 500 ms 再收回（`:205-210`）；
//     血量回到 ≥ 发光值时提前结束（`:169-170`）；主条 / 发光条的透明度按 `DampContinuously(半衰期 40 ms)` 追 0 或 1（`:161-162`）。
//   红边（`FailingLayer.cs`）：目标透明度 = clamp(0.4 × (1 − 血量 / 0.2), 0, 0.4)（`:105`）；每帧 `Lerp(当前, 目标, 帧间隔ms × 0.01)`（`:107`）；
//     只在掉血式血量处理（`DrainingHealthProcessor`）+ 设置 `FadePlayfieldWhenHealthLow` + `ShowHealth` 全真时显示（`:97`）。
//     taiko 用 `AccumulatingHealthProcessor`，所以没有红边；osu / catch / mania 都是 Draining。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHealthDisplay, dampContinuously, revertHealthDisplay, stepHealthDisplay } from './healthDisplayModel.ts'
import { failingLayerShown, failingTargetAlpha, stepFailingAlpha } from './failingLayer.ts'

test('DampContinuously：每过一个半衰期，离目标的距离减半', () => {
  assert.equal(dampContinuously(0, 1, 50, 0), 0)
  assert.equal(dampContinuously(0, 1, 50, 50), 0.5)
  assert.equal(dampContinuously(0, 1, 50, 100), 0.75)
  assert.equal(dampContinuously(0.2, 1, 0, 16), 1) // 半衰期 0：一步到位
})

function run(state: ReturnType<typeof createHealthDisplay>, health: number, fromMs: number, toMs: number, missedAt?: number): void {
  for (let t = fromMs; t < toMs; t += 10) stepHealthDisplay(state, { health, nowMs: t, dtMs: 10, missed: missedAt !== undefined && t === missedAt })
}

test('血条：显示值追当前血量；没有失误时发光值跟着走，没有损伤段', () => {
  const s = createHealthDisplay(1)
  run(s, 0.5, 0, 500)
  assert.ok(Math.abs(s.healthBar - 0.5) < 0.001)
  assert.ok(Math.abs(s.glowBar - 0.5) < 0.001)
  assert.equal(s.missing, false)
})

test('血条：失误 → 发光值停在原处 500 ms（损伤段 = 显示值到发光值），之后收回', () => {
  const s = createHealthDisplay(1)
  run(s, 0.5, 0, 400, 0)
  assert.equal(s.missing, true)
  assert.equal(s.glowBar, 1) // 还停在失误前
  assert.ok(s.healthBar < 0.51)
  run(s, 0.5, 400, 490)
  assert.equal(s.glowBar, 1) // 490 ms：还没到 500 ms
  run(s, 0.5, 490, 1500)
  assert.equal(s.missing, false)
  assert.ok(Math.abs(s.glowBar - 0.5) < 0.001)
})

test('血条：血量回到 ≥ 发光值时损伤段提前结束', () => {
  const s = createHealthDisplay(1)
  run(s, 0.5, 0, 100, 0)
  assert.equal(s.missing, true)
  run(s, 1, 100, 200)
  assert.equal(s.missing, false)
})

test('血条：血量为 0 时主条淡出（透明度追 0），血量 > 0 时追 1', () => {
  const s = createHealthDisplay(1)
  run(s, 0, 0, 400)
  assert.ok(s.mainAlpha < 0.01)
  run(s, 0.6, 400, 900)
  assert.ok(s.mainAlpha > 0.99)
})

test('红边目标透明度：血量 ≥ 0.2 为 0；越低越红；血量 0 时 0.4', () => {
  assert.equal(failingTargetAlpha(1), 0)
  assert.equal(failingTargetAlpha(0.2), 0)
  assert.ok(Math.abs(failingTargetAlpha(0.1) - 0.2) < 1e-12)
  assert.ok(Math.abs(failingTargetAlpha(0.05) - 0.3) < 1e-12)
  assert.equal(failingTargetAlpha(0), 0.4)
  assert.equal(failingTargetAlpha(-0.5), 0.4)
})

test('红边每帧向目标插值：当前 + (目标 − 当前) × 帧间隔 × 0.01', () => {
  assert.ok(Math.abs(stepFailingAlpha(0, 0, 16) - 0.4 * 0.16) < 1e-12)
  assert.ok(Math.abs(stepFailingAlpha(0.4, 1, 16) - (0.4 - 0.4 * 0.16)) < 1e-12)
  assert.equal(stepFailingAlpha(0.2, 0, 100), 0.4) // 帧间隔 ≥ 100 ms：一步到位（系数 1）
})

test('红边显示条件：掉血式血量处理 + 设置开 + 显示血量；taiko（累积式）永远不显示', () => {
  assert.equal(failingLayerShown({ mode: 'osu', setting: true, showHealth: true }), true)
  assert.equal(failingLayerShown({ mode: 'catch', setting: true, showHealth: true }), true)
  assert.equal(failingLayerShown({ mode: 'mania', setting: true, showHealth: true }), true)
  assert.equal(failingLayerShown({ mode: 'taiko', setting: true, showHealth: true }), false)
  assert.equal(failingLayerShown({ mode: 'osu', setting: false, showHealth: true }), false)
  assert.equal(failingLayerShown({ mode: 'osu', setting: true, showHealth: false }), false)
})

// #121：漫游实况局失败之后按 Backspace 回退，血量从 0 回到落点的值。官方失败是终局：血量归零时 `finishMissDisplay` 不把光晕放回（`ArgonHealthDisplay.cs:218-232` 的 `Current.Value > 0`），
// 光晕就一直是红的。回退撤掉判定时（失误计数变小）把失误显示收掉，光晕与损伤段回到平常的颜色。有意偏离官方，见 #121。
test('#121 回退撤掉判定：归零后一直红着的光晕回到平常的颜色，损伤段回到白', () => {
  const s = createHealthDisplay(1)
  run(s, 0, 0, 1200, 0)
  assert.ok(s.glow.red > 0.9, '血量归零：光晕停在红')
  revertHealthDisplay(s, 1200)
  run(s, 1, 1200, 1300)
  assert.equal(s.missing, false)
  assert.deepEqual(s.glow, { base: 1, white: 0, red: 0 })
  assert.deepEqual(s.damageColour, [255, 255, 255])
})
