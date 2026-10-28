// 18g（D246）：鼓卷 tick 的位置、尺寸、未命中时的样子、HD 淡出——真实渲染器（`create()` → `render()` → 钩子读数）上的单测。
//
// **测的是哪一层**：`window.__owVisibility()` 里鼓卷的 `ticks`（真实 Pixi 状态：图形的局部坐标、容器原点、图形的 alpha、世界包围盒）。
// 期望值由官方常数与下面手写的公式算出（`taikoRendererTestKit.mts` 的 `official*`）。命中后的 200 ms 变换未接（见交付报告），这里不测它。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { createRenderer, drumRollState, installBrowserStubs, officialBarHeight, officialLaneCentreY, officialPreemptMs, officialPxPerMs, officialHitTargetX, readingOf, rulesetOf } from './taikoRendererTestKit.mts'
import type { TaikoDrumRollTickState } from './TaikoRuleset.ts'

const S = 20_000
const W = 1280
const H = 720
/** 0.1 = 官方 Multiplier 1（18h），鼓卷与 tick 同速。 */
const SPEED = 0.1

/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`；`TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`；`TaikoStrongableHitObject.cs:20` `STRONG_SCALE = 1 / 0.65f`。 */
const ICON_SIZE = 20 / 70
const DEFAULT_SIZE = 0.475
const STRONG_SCALE = 1 / 0.65
/** `TaikoModHidden.cs:31` `fade_out_duration = 0.375f`。 */
const HD_FADE_DURATION = 0.375

function tick(time: number, judged = false, result: HitResult | null = null, hitWindowMs = 50): TaikoDrumRollTickState {
  return { time, hitWindowMs, judged, result, judgedAtMs: judged ? time : null }
}

test('18g（D246）：tick 的位置与 ruleset 的 tick 时刻一一对应（同一条滚动轴，以鼓卷时刻为原点）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ticks = [tick(S + 100), tick(S + 200), tick(S + 300)]
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks })]), S)
  const reading = readingOf(readHook(), S)!
  const readTicks = reading.drumRoll!.ticks!
  assert.equal(readTicks.length, 3, '三个 tick 都在窗口内')
  const pxPerMs = officialPxPerMs(W, H)
  const headX = reading.x
  assert.ok(Math.abs(headX - officialHitTargetX(W, H)) < 1e-6, '头心（物件时刻）落在判定线上')
  for (let i = 0; i < ticks.length; i++) {
    const r = readTicks[i]
    assert.equal(r.time, ticks[i].time)
    assert.ok(Math.abs(r.x - headX - (ticks[i].time - S) * pxPerMs) < 1e-6, `tick ${i} 的 x 偏移应为 (tick.time − 鼓卷时刻) × 滚速 = ${(ticks[i].time - S) * pxPerMs}`)
    assert.ok(Math.abs(r.y - officialLaneCentreY(W, H)) < 1e-6, 'tick 竖直居中在轨道中线（DrawableTaikoHitObject.cs:138-139 的 CentreLeft）')
  }
})

test('18g（D246）：普通鼓卷的首个 tick 是实心圆，直径 = playfield 高 × ICON_SIZE（ArgonTickPiece.cs:23,28-30）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [tick(S + 100), tick(S + 200)] })]), S)
  const first = readingOf(readHook(), S)!.drumRoll!.ticks![0]
  const d = first.bounds.right - first.bounds.left
  const want = officialBarHeight(W, H) * ICON_SIZE
  assert.ok(Math.abs(d - want) < 1e-6, `首个 tick 直径 ${d}，应为 barHeight × ICON_SIZE = ${want}`)
  assert.ok(Math.abs(first.bounds.bottom - first.bounds.top - want) < 1e-6, '圆是正的')
})

test('18g（D246）：强鼓卷的图形直径 = 普通的 × STRONG_SCALE（DrawableDrumRollTick.cs:51 的 DEFAULT_STRONG_SIZE）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { isStrong: true, ticks: [tick(S + 100)] })]), S)
  const first = readingOf(readHook(), S)!.drumRoll!.ticks![0]
  const d = first.bounds.right - first.bounds.left
  const want = officialBarHeight(W, H) * ICON_SIZE * STRONG_SCALE
  assert.ok(Math.abs(d - want) < 1e-6, `强鼓卷首个 tick 直径 ${d}，应为 ${want}`)
})

test('18g（D246）：非首个 tick 是 V 形图标（不是圆），高度 = 同一个图形直径（ArgonTickPiece.cs:56-63）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [tick(S + 100), tick(S + 200)] })]), S)
  const second = readingOf(readHook(), S)!.drumRoll!.ticks![1]
  const h = second.bounds.bottom - second.bounds.top
  const want = officialBarHeight(W, H) * ICON_SIZE
  assert.ok(Math.abs(h - want) < 0.5, `V 形高度 ${h}，应为图形直径 ${want}（本仓的线宽是近似，容许半个像素）`)
  assert.ok(second.bounds.right - second.bounds.left < want, 'V 形比圆窄（AngleLeft 的 Scale.X = 0.8 再加笔画）')
})

test('18g（D246）：未命中的 tick 没有任何变换：尺寸、位置、alpha 与未判定时完全一样，到判定窗口结束为止（DrawableDrumRollTick.cs:77-86 无 Miss 分支）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const missTime = S + 200
  const hitWindowMs = 50
  const at = missTime + 10
  // 同一个 tick：先以未判定渲染一次作为参照，再以未命中渲染（判定窗口内）。
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [tick(missTime, false, null, hitWindowMs)] })]), at)
  const unjudged = readingOf(readHook(), S)!.drumRoll!.ticks!.find((r) => r.time === missTime)!
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [tick(missTime, true, HitResult.IgnoreMiss, hitWindowMs)] })]), at)
  const missed = readingOf(readHook(), S)!.drumRoll!.ticks!.find((r) => r.time === missTime)!
  assert.ok(missed, '判定窗口内未命中的 tick 仍然画着')
  assert.equal(missed.alpha, unjudged.alpha, '未命中：alpha 不变')
  assert.equal(missed.alpha, 1, '非 HD：alpha 为 1')
  assert.equal(missed.x, unjudged.x, '未命中：位置不变')
  assert.deepEqual(missed.bounds, unjudged.bounds, '未命中：尺寸（世界包围盒）不变，没有 1.4 倍')
  // 超过判定窗口之后原样移除（`DrawableHitObject.cs:487-488`），不淡出。
  renderer.render(rulesetOf([drumRollState(S, S + 300, 0, SPEED, { ticks: [tick(missTime, true, HitResult.IgnoreMiss, hitWindowMs)] })]), missTime + hitWindowMs + 1)
  const after = readingOf(readHook(), S)!.drumRoll!.ticks!.find((r) => r.time === missTime)
  assert.equal(after, undefined, '超过判定窗口后原样移除，不淡出')
})

test('18g（D246）：HD 下 tick 与 hit 同一条淡出规则：起点 tick − preempt，线性，时长 0.375·preempt（TaikoModHidden.cs:47-57）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  // 关掉「增强第一个物件的可见性」：这一条只测普通淡出（第一个物件的增强可见见下一条）。
  const renderer = await createRenderer(W, H, { visibility: buildVisibilityConfig('taiko', ['HD'], { increaseFirstObjectVisibility: false }) })
  t.after(() => renderer.dispose())
  const tickTime = S + 400
  const preempt = officialPreemptMs(W, H)
  const fadeStart = tickTime - preempt
  const ruleset = rulesetOf([drumRollState(S, S + 600, 0, SPEED, { ticks: [tick(tickTime)] })])
  for (const f of [0.2, 0.5, 0.9]) {
    // 淡出是线性的：在 fadeStart + f·0.375·preempt 时 alpha = 1 − f。
    const at = fadeStart + f * preempt * HD_FADE_DURATION
    renderer.render(ruleset, at)
    const r = readingOf(readHook(), S)!.drumRoll!.ticks!.find((x) => x.time === tickTime)!
    assert.ok(Math.abs(r.alpha - (1 - f)) < 1e-9, `淡出进度 ${f} 时 tick alpha 应为 ${1 - f}，实际 ${r.alpha}`)
  }
})

test('18g（D246）：HD + 增强第一个物件可见（默认开）：第一个鼓卷的 tick 整体不淡出（ModWithVisibilityAdjustment.cs:80-82，含嵌套物件）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const visibility = buildVisibilityConfig('taiko', ['HD'])
  assert.equal(visibility.increaseFirstObjectVisibility, true, '前提：增强第一个物件的可见性开着（默认）')
  const renderer = await createRenderer(W, H, { visibility })
  t.after(() => renderer.dispose())
  const tickTime = S + 400
  const preempt = officialPreemptMs(W, H)
  const at = tickTime - preempt + 0.5 * preempt * HD_FADE_DURATION
  // 下标 0：第一个物件。
  renderer.render(rulesetOf([drumRollState(S, S + 600, 0, SPEED, { ticks: [tick(tickTime)] })]), at)
  const r = readingOf(readHook(), S)!.drumRoll!.ticks!.find((x) => x.time === tickTime)!
  assert.equal(r.alpha, 1, '第一个物件的 tick 在增强可见下 alpha 恒为 1（TaikoModHidden.cs:40-43 空操作）')
})

test('18g（D246）：非 HD 下 tick 的 alpha 恒为 1', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([drumRollState(S, S + 600, 0, SPEED, { ticks: [tick(S + 400)] })]), S + 300)
  const r = readingOf(readHook(), S)!.drumRoll!.ticks![0]
  assert.equal(r.alpha, 1)
})
