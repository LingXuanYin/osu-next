// 18g 修复轮 2：摇铃的画法按皮肤分。内置皮肤画 Argon 中心圆（`ArgonSwellCirclePiece`）；导入的皮肤提供了 `taiko-swell`（导入的 `spinner-osu`）时，
// 画这张贴图，照修复轮之前的样子（`git show 26e7f19:src/modes/taiko/TaikoPlayfieldRenderer.ts`：`acquireSwell` 的 `new Sprite(getSkinTextureSync('taiko-swell'))` 与
// `icon.tint = 0xffe066`；`renderSwell` 的 `icon.rotation = (trackTimeMs / 250) % 2π` 与 `icon.width = icon.height = radius × 1.1`）。
//
// **测的是哪一层**：渲染器里摇铃的图元结构（只读：`swellAssigned` 里摇铃的 `container.children`、`icon`、`centre`），以及钩子读数（真实 Pixi 状态）。
// 期望值手算：本体直径 = barHeight × DEFAULT_SIZE（`DrawableSwell.cs:67`）；导入的贴图直径 = 本体半径 × 1.1；旋转 = (trackTimeMs / 250) % 2π；
// 内置中心圆的星号直径 = ICON_SIZE × 本体直径（`ArgonCirclePiece.cs:20`，`ArgonSwellCirclePiece.cs:23-31`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Container, Sprite } from 'pixi.js'
import { getSkinTextureScale, getSkinTextureSync } from './skinTextureBridge.ts'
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
/** 修复轮之前的 `SWELL_ICON_PER_RADIUS`（`git show 26e7f19:src/modes/taiko/TaikoPlayfieldRenderer.ts`）。 */
const LEGACY_ICON_PER_RADIUS = 1.1
/** 修复轮之前的 tint（同一文件，`acquireSwell` 里的 `icon.tint = 0xffe066`）。 */
const LEGACY_TINT = 0xffe066

/** 渲染器里摇铃的图形（只读）：`swellAssigned` 是渲染器的私有表，按物件下标登记。 */
interface SwellVisualView {
  readonly container: Container
  readonly centre: Container
  readonly icon: Sprite | null
}

function swellVisualOf(renderer: object): SwellVisualView {
  const visual = (renderer as unknown as { swellAssigned: Map<number, SwellVisualView> }).swellAssigned.get(0)
  assert.ok(visual, '摇铃应当有一份图形')
  return visual
}

test('18g 修复轮 2：导入的皮肤提供了 taiko-swell 贴图时画贴图、不画 Argon 中心圆；贴图照修复轮之前的样子（居中、直径 = 本体半径 × 1.1、tint 0xffe066、每 250 ms 转一圈）', async (t) => {
  const { readHook, onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { 'spinner-osu.png': pngOfSize(250, 250) }, 'swell-texture-fixture')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  assert.ok(getSkinTextureScale('taiko-swell') !== undefined, '前提：导入皮肤带 spinner-osu，taiko-swell 解析到导入的贴图（getSkinTextureScale 有定义值）')
  const trackTimeMs = S + 100
  renderer.render(rulesetOf([swellState(S, S + DURATION, 0, SPEED)]), trackTimeMs)
  const visual = swellVisualOf(renderer)
  const icon = visual.icon
  assert.ok(icon, '导入皮肤：摇铃应挂贴图')
  assert.equal(icon.texture, getSkinTextureSync('taiko-swell'), '贴图是导入的那一张')
  assert.ok(visual.container.children.includes(icon), '贴图在摇铃的图元里')
  assert.ok(!visual.container.children.includes(visual.centre), '导入皮肤不挂 Argon 中心圆')
  assert.equal(visual.container.children.length, 3, '三件：扩张环、目标环、贴图')
  assert.equal(icon.tint, LEGACY_TINT)
  assert.equal(icon.anchor.x, 0.5)
  assert.equal(icon.anchor.y, 0.5)
  const radius = (officialBarHeight(W, H) * DEFAULT_SIZE) / 2
  assert.ok(Math.abs(icon.width - radius * LEGACY_ICON_PER_RADIUS) < 1e-6, `贴图宽 ${icon.width}，应为本体半径 × 1.1 = ${radius * LEGACY_ICON_PER_RADIUS}`)
  assert.ok(Math.abs(icon.height - radius * LEGACY_ICON_PER_RADIUS) < 1e-6, `贴图高 ${icon.height}，应为本体半径 × 1.1 = ${radius * LEGACY_ICON_PER_RADIUS}`)
  const wantRotation = (trackTimeMs / 250) % (Math.PI * 2)
  assert.ok(Math.abs(icon.rotation - wantRotation) < 1e-9, `旋转 ${icon.rotation}，应为 (trackTimeMs / 250) % 2π = ${wantRotation}`)
  const r = readingOf(readHook(), S)!.taikoSwell!
  assert.ok(Math.abs(r.ringRadius - radius) < 1e-6, `环半径 ${r.ringRadius}，应为本体半径 ${radius}`)
  assert.ok(Math.abs(r.iconDiameter - radius * LEGACY_ICON_PER_RADIUS) < 1e-6, `图标直径 ${r.iconDiameter}，应为本体半径 × 1.1 = ${radius * LEGACY_ICON_PER_RADIUS}`)
  assert.equal(r.centreRotationDeg, 0, '导入皮肤没有中心圆，旋转角为 0')
})

test('18g 修复轮 2：内置皮肤（没有导入贴图）画 Argon 中心圆、不挂贴图；星号的显示高 = ICON_SIZE × 本体直径', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  assert.equal(getSkinTextureScale('taiko-swell'), undefined, '前提：内置皮肤没有 taiko-swell 的定义值')
  renderer.render(rulesetOf([swellState(S, S + DURATION, 0, SPEED)]), S + 100)
  const visual = swellVisualOf(renderer)
  assert.equal(visual.icon, null, '内置皮肤不挂贴图')
  assert.ok(visual.container.children.includes(visual.centre), '内置皮肤挂 Argon 中心圆')
  assert.equal(visual.container.children.length, 3, '三件：扩张环、目标环、中心圆')
  const body = officialBarHeight(W, H) * DEFAULT_SIZE
  const r = readingOf(readHook(), S)!.taikoSwell!
  assert.ok(Math.abs(r.iconDiameter - ICON_SIZE * body) < 1e-6, `星号显示高 ${r.iconDiameter}，应为 ICON_SIZE × 本体直径 = ${ICON_SIZE * body}`)
  assert.ok(Math.abs(r.ringRadius - body / 2) < 1e-6, `黑底半径 ${r.ringRadius}，应为本体半径 ${body / 2}`)
})
