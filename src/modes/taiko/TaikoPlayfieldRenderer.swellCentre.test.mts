// 18g（D245/D246）：摇铃中心圆（官方 `ArgonSwellCirclePiece`）的渲染单测——真实渲染器（`create()` → `render()` → 钩子读数）上的单测。
//
// **测的是哪一层**：`window.__owVisibility()` 里摇铃的读数（真实 Pixi 状态：`centreRotationDeg` 由中心圆容器的 `rotation` 换算，
// `iconDiameter` 是星号墨迹的显示高，`ringRadius` 是中心圆黑底的局部包围盒半宽）。以及渲染器内部的摇铃本体结构（只读，见下）。
// 期望值：旋转目标 `completion × Duration / 8` 度（`DefaultSwell.cs:145-146`），阻尼按官方 `DampContinuously` 的 `dampContinuously`（引擎里逐字对应）算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { createRenderer, installBrowserStubs, officialBarHeight, readingOf, rulesetOf, swellState } from './taikoRendererTestKit.mts'

const S = 20_000
const W = 1280
const H = 720
/** 0.1 = 官方 Multiplier 1（18h）。 */
const SPEED = 0.1
/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`。 */
const ICON_SIZE = 20 / 70
/** `TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`：摇铃本体的边长（相对 playfield 高）。 */
const DEFAULT_SIZE = 0.475
/** 摇铃时长 2000 ms，`requiredHits` = 10（`swellState` 夹具）。 */
const DURATION = 2000
const END = S + DURATION

/** 把摇铃的命中数设成 `hits`，然后按给定的游玩时刻渲染（不改 ruleset 以外的状态）。 */
function swellAt(hits: number, objTime = S) {
  const swell = swellState(objTime, END, 0, SPEED)
  swell.hitsSoFar = hits
  return { swell, ruleset: rulesetOf([swell]) }
}

test('18g（D245）：中心圆新出现时直接到目标：completion 0.5 → 旋转 Duration/16 = 125 度（DefaultSwell.cs:145-146，回退/新出现不做阻尼）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const { ruleset } = swellAt(5)
  renderer.render(ruleset, S + 1)
  const r = readingOf(readHook(), S)!.taikoSwell!
  assert.ok(Math.abs(r.centreRotationDeg - (DURATION * 0.5) / 8) < 1e-6, `旋转 ${r.centreRotationDeg}，应为 ${(DURATION * 0.5) / 8}`)
})

test('18g（D245）：中心圆每帧阻尼：completion 1，经过一个 500 ms 的半衰期，旋转 = dampContinuously(0, 250, 500, 500) = 125 度', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const { swell, ruleset } = swellAt(0)
  renderer.render(ruleset, S + 100) // 新出现：旋转 0
  assert.equal(readingOf(readHook(), S)!.taikoSwell!.centreRotationDeg, 0)

  swell.hitsSoFar = 10 // 满进度：目标 250 度
  renderer.render(ruleset, S + 600) // 帧间增量 500 ms
  const want = dampContinuously(0, (DURATION * 1) / 8, 500, 500)
  const got = readingOf(readHook(), S)!.taikoSwell!.centreRotationDeg
  assert.ok(Math.abs(got - want) < 1e-6, `旋转 ${got}，应为 dampContinuously 的 ${want}`)
  assert.ok(Math.abs(want - 125) < 1e-9, '手算：250 的一半 = 125')
})

test('18g（D245）：暂停（帧间增量为 0）时中心圆的旋转不动', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const { swell, ruleset } = swellAt(0)
  renderer.render(ruleset, S + 100)
  swell.hitsSoFar = 10
  renderer.render(ruleset, S + 600)
  const before = readingOf(readHook(), S)!.taikoSwell!.centreRotationDeg
  renderer.render(ruleset, S + 600) // 同一时刻再渲染一次：增量为 0
  const after = readingOf(readHook(), S)!.taikoSwell!.centreRotationDeg
  assert.equal(after, before, '暂停时旋转角原样保留')
})

test('18g（D245）：星号的显示高 = ICON_SIZE × 本体直径（ArgonSwellCirclePiece.cs:29 的 Size 相对父级，本体 = barHeight × DEFAULT_SIZE）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const { ruleset } = swellAt(0)
  renderer.render(ruleset, S + 100)
  const r = readingOf(readHook(), S)!.taikoSwell!
  const body = officialBarHeight(W, H) * DEFAULT_SIZE
  assert.ok(Math.abs(r.iconDiameter - ICON_SIZE * body) < 1e-6, `星号显示高 ${r.iconDiameter}，应为 ICON_SIZE × 本体直径 = ${ICON_SIZE * body}`)
  assert.ok(Math.abs(r.ringRadius - body / 2) < 1e-6, `黑底半径 ${r.ringRadius}，应为本体半径 ${body / 2}`)
})

test('18g（D245）、48e：摇铃本体的图元：三层（扩张环、目标环、中心圆）；中心圆里是黑底、外圈、内圈、闪层、星号，没有进度弧（去掉自绘的进度弧）', async (t) => {
  installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const { ruleset } = swellAt(5)
  renderer.render(ruleset, S + 100)
  // 摇铃的渲染状态按物件下标登记在渲染器上（只读检查结构，不改它）。
  const visuals = (renderer as unknown as { swellAssigned: Map<number, { container: { children: unknown[] }; centre: { children: unknown[] } }> }).swellAssigned
  const visual = visuals.get(0)
  assert.ok(visual, '摇铃应当有一份图形')
  assert.equal(visual.container.children.length, 3, '本体三层：扩张环、目标环、中心圆（去掉了原来的进度环与图标精灵）')
  // 48e：`ArgonSwellCirclePiece` 继承 `ArgonCirclePiece` 的闪层（`ArgonCirclePiece.cs:66-74`，在两个环之后），星号是子类之后才加的（`ArgonSwellCirclePiece.cs:23-31`），在闪层之上。
  assert.equal(visual.centre.children.length, 5, '中心圆五件：黑底、外圈、内圈、闪层、星号')
})
