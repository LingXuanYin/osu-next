// 22l：Synesthesia（SY）接进真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 的接线：渲染器把物件状态里的强调色（`accent`）顶替连击色写进各部件的 `tint`。
//
// 读数走 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值，不重算）。期望值是手算的字面数：
//   拍长 500、偏移 0；时值色板 1 白 `0xffffff`、2 红 `0xe0435c`、3 紫 `0xb864e8`、4 蓝 `0x4d8cff`（`beatDivisorColour.ts` 的表，这里是字面值）。
//   官方部件与皮肤的对应（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/`，逐条记在 `.scratch/rebuild/lane-reports-2026-10-01/22l-evidence/seg2-parts.md`）：
//     圆 / 滑条头：`Skinning/Argon/ArgonMainCirclePiece.cs:120`、`Skinning/Legacy/LegacyMainCirclePiece.cs:126` 绑 AccentColour；
//     滑条身 / 球 / 跟随圈取滑条自己的强调色（滑条开始时刻）：`Skinning/Default/PlaySliderBody.cs:39-40`、`Skinning/Argon/ArgonSliderBall.cs:63`、`Skinning/Argon/ArgonFollowCircle.cs:48`；
//     tick：`Skinning/Argon/ArgonSliderScorePoint.cs:36-37`（边框绑 AccentColour，取 tick 自己的时刻）；
//     折返箭头：`Skinning/Argon/ArgonReverseArrow.cs:76-77`（图标 = 强调色 `Darken(4)`，取折返自己的时刻）；
//     导入皮肤的尾圆片：`LegacyMainCirclePiece` 同一个类（`OsuLegacySkinTransformer.cs:185-187`），取滑条结束时刻的色。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720

const WHITE = 0xffffff
const RED = 0xe0435c
const PURPLE = 0xb864e8
/** 蓝 `0x4d8cff` 的 `Darken(4)`：每个分量除以 5 取整（77 → 15、140 → 28、255 → 51），`ArgonReverseArrow.cs:77`。 */
const BLUE_DARKENED = (15 << 16) | (28 << 8) | 51

const MAP = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
100,100,1000,5,0,0:0:0:0:
100,200,1250,1,0,0:0:0:0:
100,300,1333,1,0,0:0:0:0:
200,100,2000,6,0,L|410:100,1,210
200,200,4000,6,0,L|305:200,2,105
200,300,6250,6,0,L|410:300,1,210
`
// 1 拍 500 ms，每拍 140 px。圈：1000（2 拍整，白）、1250（2.5 拍，红）、1333（1/3，紫）。
// 滑条 A：头 2000（白），210 px = 750 ms，尾 2750 = 5.5 拍（红），tick 在 2500（白）。
// 滑条 B：头 4000（白），一段 105 px = 375 ms、往返两段，折返 4375 = 8.75 拍（1/4，蓝），尾 4750（红）。
// 滑条 C：头 6250 = 12.5 拍（红），尾 7000 = 14 拍（白），tick 在 6750 = 13.5 拍（红）。

async function setup(t: TestContext, mods: readonly string[], skinFiles?: Record<string, Uint8Array>): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (skinFiles) await withImportedSkin(stubs.onCleanup, skinFiles)
  const renderer = await OsuPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  return { renderer, ruleset }
}

function read(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): OsuFeedbackSnapshot {
  renderer.render(ruleset, tMs)
  const hook = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(hook, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return hook()
}

const rgbToTint = (c: { r: number; g: number; b: number }): number => (c.r << 16) | (c.g << 8) | c.b

test('内置外观：开 SY，圆按各自时值取色（白 / 红 / 紫），不再是连击色', async (t) => {
  const { renderer, ruleset } = await setup(t, ['SY'])
  const circles = read(renderer, ruleset, 1100).circles.filter((c) => !c.sliderHead).sort((a, b) => a.index - b.index)
  assert.deepEqual(circles.map((c) => c.accentTint), [WHITE, RED, PURPLE])
  assert.deepEqual(circles.map((c) => c.kind), ['argon', 'argon', 'argon'])
})

test('内置外观：不开 SY，圆还是皮肤的连击色（开关之外的一切不变）', async (t) => {
  const { renderer, ruleset } = await setup(t, [])
  const circles = ruleset.circleStates.filter((c) => c.sliderRef === null)
  const shown = read(renderer, ruleset, 1100).circles.filter((c) => !c.sliderHead).sort((a, b) => a.index - b.index)
  assert.deepEqual(shown.map((c) => c.accentTint), circles.map((c) => rgbToTint(currentSkin.getComboColour(c.comboIndex))))
})

test('内置外观：滑条的 tick 取自己的时刻（滑条 C 的 tick 在 6750，红），滑条身 / 球取滑条头的时刻（6250，红）', async (t) => {
  const { renderer, ruleset } = await setup(t, ['SY'])
  const slider = read(renderer, ruleset, 6700).sliders.find((s) => s.index === 2)!
  assert.deepEqual(slider.ticks.map((tick) => tick.tint), [RED])
  assert.equal(slider.bodyTint, RED)
  assert.equal(slider.argonBall!.fillTint, RED)
})

test('内置外观：滑条 A 的头是白、tick 在 2500 也是白——与尾（红）无关，滑条身取头的时刻', async (t) => {
  const { renderer, ruleset } = await setup(t, ['SY'])
  const slider = read(renderer, ruleset, 2600).sliders.find((s) => s.index === 0)!
  assert.equal(slider.bodyTint, WHITE)
  assert.deepEqual(slider.ticks.map((tick) => tick.tint), [WHITE])
  assert.equal(read(renderer, ruleset, 2000).circles.find((c) => c.sliderHead && c.index === 3)!.accentTint, WHITE)
})

test('内置外观：折返箭头的图标是它自己时刻（4375，蓝）强调色的 Darken(4)，不是滑条头的白', async (t) => {
  const { renderer, ruleset } = await setup(t, ['SY'])
  const slider = read(renderer, ruleset, 4300).sliders.find((s) => s.index === 1)!
  assert.deepEqual(slider.arrows.map((a) => a.iconTint), [BLUE_DARKENED])
})

test('导入皮肤（旧版）：圆体与 kiai 闪随时值色；尾圆片取滑条结束时刻的色（滑条 A 的尾 2750 是红，头是白）', async (t) => {
  const skin = {
    'hitcircle.png': pngOfSize(128, 128),
    'hitcircleoverlay.png': pngOfSize(128, 128),
    'sliderendcircle.png': pngOfSize(128, 128),
    'sliderendcircleoverlay.png': pngOfSize(128, 128),
  }
  const { renderer, ruleset } = await setup(t, ['SY'], skin)
  const snapshot = read(renderer, ruleset, 1100)
  const circles = snapshot.circles.filter((c) => !c.sliderHead).sort((a, b) => a.index - b.index)
  assert.deepEqual(circles.map((c) => c.kind), ['legacy', 'legacy', 'legacy'])
  assert.deepEqual(circles.map((c) => c.accentTint), [WHITE, RED, PURPLE])
  // kiai 闪的屏上色 = 强调色 × kiai 色（`osuLegacyFeedbackCurves.ts` 的 `legacyKiaiFlashColour`；手算：红 (224,67,92) 的 kiai 色 (249,92,117) → (219,24,42)，紫 (184,100,232) 的 (209,125,255) → (151,49,232)，白不变）。
  assert.deepEqual(circles.map((c) => c.legacy!.flash.tint), [0xffffff, (219 << 16) | (24 << 8) | 42, (151 << 16) | (49 << 8) | 232])

  const tail = read(renderer, ruleset, 2700).sliders.find((s) => s.index === 0)!
  assert.equal(tail.tailVisible, true)
  assert.equal(tail.tailTint, RED)
})
