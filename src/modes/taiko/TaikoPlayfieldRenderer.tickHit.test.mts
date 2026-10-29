// 18g（D246）：鼓卷命中的 tick 的变换（200 ms 放大到 1.4 并淡出，OutQuint）——真实渲染器上的单测。
//
// **测的是哪一层**：`window.__owVisibility()` 里鼓卷的 tick 读数（真实 Pixi 状态：`alpha`，以及世界包围盒的高 / 墨迹直径 = 尺度）。
// 第一个 tick 是实心圆（`ArgonTickPiece.cs:45-53`），它的世界包围盒高就是直径，尺度 = 高 / 直径，不靠读代码认。
// 期望值：0 / 100 / 200 ms 的尺度与 alpha 手算（OutQuint(0.5) = 1 − 0.5⁵ = 0.96875），并与 `tickHitTransform` 的返回值逐项相等。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { tickHitTransform, TICK_HIT_DURATION_MS } from './drumRollTick.ts'
import { createRenderer, drumRollState, installBrowserStubs, officialBarHeight, readingOf, rulesetOf } from './taikoRendererTestKit.mts'
import type { TaikoDrumRollTickState } from './TaikoRuleset.ts'

const S = 20_000
const W = 1280
const H = 720
/** 0.1 = 官方 Multiplier 1（18h），鼓卷与 tick 同速。 */
const SPEED = 0.1
/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`；第一个 tick 的直径 = barHeight × ICON_SIZE（`ArgonTickPiece.cs:23,28-30`）。 */
const ICON_SIZE = 20 / 70
/** 命中的 tick：tick 在 S+100，判定（按键）在 S+110。 */
const TICK_AT = S + 100
const HIT_AT = S + 110

function hitTick(): TaikoDrumRollTickState {
  return { time: TICK_AT, hitWindowMs: 50, judged: true, result: HitResult.SmallBonus, judgedAtMs: HIT_AT }
}

/** 第一个 tick 的读数（尺度 = 世界包围盒的高 / 直径）。 */
function firstTickScale(bounds: { top: number; bottom: number }): number {
  const diameter = officialBarHeight(W, H) * ICON_SIZE
  return (bounds.bottom - bounds.top) / diameter
}

test('18g（D246）：命中的 tick 判定后 0 ms：尺度 1、alpha 1（等于 tickHitTransform(0)）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [hitTick()] })]), HIT_AT)
  const reading = readingOf(readHook(), S)!.drumRoll!.ticks![0]!
  const want = tickHitTransform(0)
  assert.ok(Math.abs(firstTickScale(reading.bounds) - want.scale) < 1e-6, `尺度 ${firstTickScale(reading.bounds)}，应为 ${want.scale}`)
  assert.ok(Math.abs(reading.alpha - want.alpha) < 1e-6, `alpha ${reading.alpha}，应为 ${want.alpha}`)
  assert.equal(want.scale, 1)
  assert.equal(want.alpha, 1)
})

test('18g（D246）：命中的 tick 判定后 100 ms：尺度 1.3875、alpha 0.03125（OutQuint 在 0.5 处 = 0.96875）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [hitTick()] })]), HIT_AT + 100)
  const reading = readingOf(readHook(), S)!.drumRoll!.ticks![0]!
  const want = tickHitTransform(100)
  assert.ok(Math.abs(want.scale - (1 + 0.4 * 0.96875)) < 1e-12, `tickHitTransform(100).scale 应为 1 + 0.4·0.96875 = 1.3875，实际 ${want.scale}`)
  assert.ok(Math.abs(want.alpha - 0.03125) < 1e-12, `tickHitTransform(100).alpha 应为 0.03125，实际 ${want.alpha}`)
  assert.ok(Math.abs(firstTickScale(reading.bounds) - want.scale) < 1e-6, `尺度 ${firstTickScale(reading.bounds)}，应为 ${want.scale}`)
  assert.ok(Math.abs(reading.alpha - want.alpha) < 1e-6, `alpha ${reading.alpha}，应为 ${want.alpha}`)
})

test('18g（D246）：命中的 tick 判定后 200 ms：淡出完毕，不再在场（与 TICK_HIT_DURATION_MS 一致）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  assert.equal(TICK_HIT_DURATION_MS, 200)
  assert.equal(tickHitTransform(200).alpha, 0)
  assert.equal(tickHitTransform(200).scale, 1.4)
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [hitTick()] })]), HIT_AT + TICK_HIT_DURATION_MS)
  const ticks = readingOf(readHook(), S)!.drumRoll!.ticks ?? []
  assert.equal(ticks.length, 0, '200 ms 时命中的 tick 已隐藏（窗口外且淡出完毕）')
})

test('18g（D246）：未命中的 tick 不做变换：判定窗口内 尺度 1、alpha 1（第一阶段的行为不变）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  // 被动 miss：`resolveTick` 的 `success = false` 分支，结果 `IgnoreMiss`（不是 SmallBonus），所以渲染器不做命中变换。
  const missed: TaikoDrumRollTickState = { time: TICK_AT, hitWindowMs: 50, judged: true, result: HitResult.IgnoreMiss, judgedAtMs: TICK_AT + 60 }
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [missed] })]), TICK_AT + 20)
  const reading = readingOf(readHook(), S)!.drumRoll!.ticks![0]!
  assert.ok(Math.abs(firstTickScale(reading.bounds) - 1) < 1e-6, `未命中的尺度应为 1，实际 ${firstTickScale(reading.bounds)}`)
  assert.equal(reading.alpha, 1, '未命中的 alpha 应为 1')
})

test('18g（D246）：HD 下命中的 tick：命中前后 alpha 始终为 0（HD 淡出先于命中完成，命中的变换乘在 0 上，裁定 5）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H, { visibility: buildVisibilityConfig('taiko', ['HD'], { increaseFirstObjectVisibility: false }) })
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [hitTick()] })]), HIT_AT + 100)
  const reading = readingOf(readHook(), S)!.drumRoll!.ticks![0]!
  assert.equal(reading.alpha, 0, 'HD 下命中后的 alpha 仍为 0')
})
