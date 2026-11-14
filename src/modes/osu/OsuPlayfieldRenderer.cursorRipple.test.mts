// 48r（一）：旧版皮肤的 `cursor-ripple` 换掉内置涟漪图。经真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染，断言读钩子 `__owOsuCursorLayer`
// （渲染器这一帧真正写进 Pixi 节点的值，不读像素）。桩与夹具同 `OsuPlayfieldRenderer.skinIni.test.mts`。
//
// 官方（`pinned-b11b274d`）：
//   - `OsuLegacySkinTransformer.cs:221-241`：皮肤有 `cursor-ripple` 就用 `GetAnimation("cursor-ripple", false, false)`（单张、不动画）；stable 的 50% 缩放 / 20% 透明在 `:226-237` 被注释掉，不加；
//   - `CursorRippleVisualiser.cs:72-90`：`ripple.ScaleTo(0.1).ScaleTo(1, 700, Easing.Out)`，整体 `FadeOutFromOne(700)`（线性），加色；`:51` 的 `r.Scale = CursorScale`；
//     内置的 `DefaultCursorRipple` 才有环自己的 `Alpha = 0.1`（`:105`），皮肤图没有，所以皮肤涟漪的透明度从 1 起。
// 期望值是手算的字面数字（算式写在注释里），不 import 被测模块的曲线函数。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuCursorReading } from './osuCursorLayer.ts'

const WIDTH = 1280
const HEIGHT = 720
const K = createOsuPlayfieldTransform(WIDTH, HEIGHT)

const MAP = `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
50,50,60000,5,0,0:0:0:0:
`

interface Rig {
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  wall: number
}

async function rigWith(t: TestContext, files: Record<string, Uint8Array> | undefined): Promise<Rig> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (files) {
    await applyImportedSkin(new Uint8Array(0), new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: null, comboColours: null }), '48r-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const rig = { wall: 10_000 } as Rig
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, undefined, { cursor: { clock: () => rig.wall } })
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  return Object.assign(rig, { renderer, ruleset })
}

function hook(): OsuCursorReading {
  const read = (globalThis as unknown as { window: { __owOsuCursorLayer?: () => OsuCursorReading } }).window.__owOsuCursorLayer
  assert.ok(read, '渲染器应当已经把 __owOsuCursorLayer 装到 window 上')
  return read()
}

function near(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

/** 光标移到 (100, 200)，在 1000 按下，渲染到 `atMs`。 */
function pressAndRender(rig: Rig, atMs: number): void {
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  rig.renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  rig.renderer.render(rig.ruleset, atMs)
}

test('cursor-ripple：皮肤带这张图时，涟漪精灵的纹理来自皮肤，显示尺寸 = 像素 / @2x 倍率 × 光标尺寸 × (0.1 + 0.9 × OutQuad)，透明度从 1 线性到 0', async (t) => {
  const rig = await rigWith(t, { 'cursor-ripple.png': pngOfSize(80, 80) })
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  setSetting(SETTINGS_SCHEMA.autoCursorSize, false)
  setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 2)
  pressAndRender(rig, 1000)
  let ripples = hook().ripples
  assert.equal(ripples.length, 1)
  assert.equal(ripples[0]!.source, 'skin')
  assert.equal(ripples[0]!.textureWidthPx, 80, '纹理是皮肤的那张 80 × 80，不是内置的环')
  // 起点：80 × 光标尺寸 2 × 0.1 = 16 osu px；皮肤图本身不透明（没有内置环那个 0.1）。
  near(ripples[0]!.widthPx, 16 * K.scale, '起始宽')
  near(ripples[0]!.alpha, 1, '起始 alpha 1')
  rig.renderer.render(rig.ruleset, 1350)
  ripples = hook().ripples
  // 350 ms：t = 0.5，OutQuad(0.5) = 0.75 → 80 × 2 × (0.1 + 0.9 × 0.75) = 124；alpha = 1 − 0.5。
  near(ripples[0]!.widthPx, 124 * K.scale, '350 ms 的宽')
  near(ripples[0]!.alpha, 0.5, '350 ms 的 alpha')
  rig.renderer.render(rig.ruleset, 1700)
  assert.equal(hook().ripples.length, 0, '700 ms 后消失')
})

test('cursor-ripple：@2x 的图按 ScaleAdjust 2 折半；宽高各按自己的像素（不假定正方形）', async (t) => {
  const rig = await rigWith(t, { 'cursor-ripple@2x.png': pngOfSize(120, 60) })
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  setSetting(SETTINGS_SCHEMA.autoCursorSize, false)
  setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 1)
  pressAndRender(rig, 1350)
  const ripple = hook().ripples[0]!
  // 显示尺寸 120 / 2 = 60 × 30 osu px；350 ms 的缩放 0.775 → 46.5 × 23.25。
  near(ripple.widthPx, 46.5 * K.scale, '宽')
  near(ripple.heightPx, 23.25 * K.scale, '高')
})

test('cursor-ripple：没有这张图（皮肤里别的图、或没导入皮肤）时仍是内置的环：纹理不是皮肤的，直径 128 × 光标尺寸，alpha 峰值 0.1', async (t) => {
  for (const files of [undefined, { 'cursor.png': pngOfSize(64, 64) }]) {
    const rig = await rigWith(t, files)
    setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
    setSetting(SETTINGS_SCHEMA.autoCursorSize, false)
    setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 1)
    pressAndRender(rig, 1000)
    const ripple = hook().ripples[0]!
    assert.equal(ripple.source, 'builtin')
    near(ripple.widthPx, 12.8 * K.scale, '内置环起始直径 128 × 0.1')
    near(ripple.alpha, 0.1, '内置环 alpha 0.1')
  }
})

test('cursor-ripple：「光标涟漪」设置关着时，有皮肤图也不出涟漪（出不出只看设置）', async (t) => {
  const rig = await rigWith(t, { 'cursor-ripple.png': pngOfSize(80, 80) })
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, false)
  pressAndRender(rig, 1000)
  assert.equal(hook().ripples.length, 0)
})
