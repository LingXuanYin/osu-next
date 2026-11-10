// 18g 修复轮 2 → 39j：摇铃按皮肤分两条路。**内置皮肤**（以及导入皮肤里没有 `spinner-circle` 的）画 Argon 中心圆（`ArgonSwellCirclePiece`）；
// 导入皮肤带 `spinner-circle` 时画旧版 `LegacySwell`（用例见 `TaikoPlayfieldRenderer.legacySwell.test.mts`）。官方的门是 `spinner-circle`（`TaikoLegacySkinTransformer.cs:140-142`），
// 只导入一张 `spinner-osu`（修复轮 2 当年的「图标」画法）不再走旧路：官方此时走的是默认的 Argon 摇铃。
//
// **测的是哪一层**：渲染器里摇铃的图元结构（只读：`swellAssigned` 里摇铃的 `container.children`、`legacy`、`centre`），以及钩子读数（真实 Pixi 状态）。
// 期望值手算：本体直径 = barHeight × DEFAULT_SIZE（`DrawableSwell.cs:67`）；内置中心圆的星号直径 = ICON_SIZE × 本体直径（`ArgonCirclePiece.cs:20`，`ArgonSwellCirclePiece.cs:23-31`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Container } from 'pixi.js'
import { getSkinTextureScale } from './skinTextureBridge.ts'
import { createRenderer, installBrowserStubs, officialBarHeight, pngOfSize, readingOf, rulesetOf, swellState, withImportedSkin } from './taikoRendererTestKit.mts'

const S = 20_000
const W = 1280
const H = 720
/** 0.1 = 官方 Multiplier 1（18h）。 */
const SPEED = 0.1
const DURATION = 2000
/** `TaikoHitObject.cs:17` `DEFAULT_SIZE = 0.475f`。 */
const DEFAULT_SIZE = 0.475
/** `ArgonCirclePiece.cs:20` `ICON_SIZE = 20 / 70f`。 */
const ICON_SIZE = 20 / 70

/** 渲染器里摇铃的图形（只读）：`swellAssigned` 是渲染器的私有表，按物件下标登记。 */
interface SwellVisualView {
  readonly container: Container
  readonly centre: Container
  readonly legacy: unknown
}

function swellVisualOf(renderer: object): SwellVisualView {
  const visual = (renderer as unknown as { swellAssigned: Map<number, SwellVisualView> }).swellAssigned.get(0)
  assert.ok(visual, '摇铃应当有一份图形')
  return visual
}

test('18g 修复轮 2：内置皮肤（没有导入贴图）画 Argon 中心圆；星号的显示高 = ICON_SIZE × 本体直径', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  assert.equal(getSkinTextureScale('taiko-swell-circle'), undefined, '前提：内置皮肤没有 taiko-swell-circle 的定义值')
  renderer.render(rulesetOf([swellState(S, S + DURATION, 0, SPEED)]), S + 100)
  const visual = swellVisualOf(renderer)
  assert.equal(visual.legacy, null, '内置皮肤没有旧版摇铃')
  assert.ok(visual.container.children.includes(visual.centre), '内置皮肤挂 Argon 中心圆')
  assert.equal(visual.container.children.length, 3, '三件：扩张环、目标环、中心圆')
  const body = officialBarHeight(W, H) * DEFAULT_SIZE
  const r = readingOf(readHook(), S)!.taikoSwell!
  assert.ok(Math.abs(r.iconDiameter - ICON_SIZE * body) < 1e-6, `星号显示高 ${r.iconDiameter}，应为 ICON_SIZE × 本体直径 = ${ICON_SIZE * body}`)
  assert.ok(Math.abs(r.ringRadius - body / 2) < 1e-6, `黑底半径 ${r.ringRadius}，应为本体半径 ${body / 2}`)
})

test('39j：导入皮肤只有 spinner-osu（没有 spinner-circle）：官方门不满足，仍画 Argon 中心圆，不画旧版', async (t) => {
  const { onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { 'spinner-osu.png': pngOfSize(250, 250) }, 'swell-texture-fixture')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  assert.ok(getSkinTextureScale('taiko-swell') !== undefined, '前提：导入皮肤带 spinner-osu，taiko-swell 解析到导入的贴图')
  assert.equal(getSkinTextureScale('taiko-swell-circle'), undefined, '前提：没有 spinner-circle')
  renderer.render(rulesetOf([swellState(S, S + DURATION, 0, SPEED)]), S + 100)
  const visual = swellVisualOf(renderer)
  assert.equal(visual.legacy, null)
  assert.ok(visual.container.children.includes(visual.centre))
  assert.equal(visual.container.children.length, 3)
})
