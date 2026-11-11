// 39g：`skin.ini` 的行为语义经真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染（断言读钩子 `__owOsuFeedback` / `__owOsuCursorLayer`，它们读的是 Pixi 节点这一帧真实的值，不读像素）。
// 像素与真实入口（设置页导入 .osk → 选歌 → 游玩）由 `tests/39g-skin-ini-behaviour.spec.ts` 覆盖。每个键一组用例：开着 / 关着 / 没声明各一条。
// 官方出处在每个用例的注释里（`pinned-b11b274d`）；期望值是手算的字面数字，算式写在注释里。
//
// 桩与夹具同 `OsuPlayfieldRenderer.legacyFeedback.test.mts`。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { applyImportedSkin, clearImportedSkin, currentSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot, OsuSliderReading } from './osuFeedbackStats.ts'

function near(actual: number, expected: number, tolerance = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

const WIDTH = 1280
const HEIGHT = 720

function mapOf(objects: string[], sliderMultiplier = 1.4): string {
  return `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${objects.join('\n')}
`
}

/** 单个圆 (100, 100) @ 1000。 */
const MAP_CIRCLE = mapOf(['100,100,1000,1,0,0:0:0:0:'])
/** 单段滑条：头 (200,200) @ 1000，长 200，速度 0.28 osu 像素 / ms（1.4 × 100 / 500），结束于 1714.29。 */
const MAP_SLIDER = mapOf(['200,200,1000,2,0,L|400:200,1,200'])
/** 同一条滑条，SliderMultiplier 0.5：速度 0.1，结束于 3000（慢滑条，球的帧长被拉长）。 */
const MAP_SLIDER_SLOW = mapOf(['200,200,1000,2,0,L|400:200,1,200'], 0.5)

interface SkinFixture {
  readonly files: Record<string, Uint8Array>
  readonly ini?: string
}

function layerOf(fixture: SkinFixture): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map(Object.entries(fixture.files)),
    ini: fixture.ini === undefined ? null : parseSkinIni(fixture.ini, { onWarning: () => {} }),
    comboColours: null,
  })
}

async function setup(t: TestContext, mapText: string, options: { readonly skin?: SkinFixture } = {}): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (options.skin) {
    await applyImportedSkin(new Uint8Array(0), layerOf(options.skin), 'skin-ini-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapText, { onWarning: () => {} }))
  return { stage, renderer, ruleset }
}

function feedback(): OsuFeedbackSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return read()
}

const CIRCLE_SKIN = { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }

// ---------------------------------------------------------------------------------------------
// HitCircleOverlayAboveNumber（`LegacyMainCirclePiece.cs:119-122`）
// ---------------------------------------------------------------------------------------------

/** 画出来的圈里，overlay 在数字之上吗（子节点下标越大越靠上）。 */
async function overlayIsAboveNumber(t: TestContext, mapText: string, ini: string | undefined): Promise<boolean> {
  const { renderer, ruleset } = await setup(t, mapText, { skin: { files: CIRCLE_SKIN, ini } })
  renderer.render(ruleset, 1000)
  const circle = feedback().circles.find((c) => c.kind === 'legacy')
  assert.ok(circle?.legacy, '应画出一个旧版命中圈')
  const { overlayChildIndex, numberChildIndex } = circle.legacy
  assert.ok(overlayChildIndex >= 0 && numberChildIndex >= 0, `overlay 与数字都应在圈里：${overlayChildIndex}, ${numberChildIndex}`)
  return overlayChildIndex > numberChildIndex
}

test('HitCircleOverlayAboveNumber: 没声明 → overlay 画在数字之上（官方缺省 true，`LegacyMainCirclePiece.cs:119`；`ChangeChildDepth(OverlaySprite, float.MinValue)` 把它压到最前）', async (t) => {
  assert.equal(await overlayIsAboveNumber(t, MAP_CIRCLE, '[General]\nVersion: 2.0\n'), true)
})

test('HitCircleOverlayAboveNumber: 1 → overlay 在数字之上', async (t) => {
  assert.equal(await overlayIsAboveNumber(t, MAP_CIRCLE, '[General]\nHitCircleOverlayAboveNumber: 1\n'), true)
})

test('HitCircleOverlayAboveNumber: 0 → 数字在 overlay 之上（不改深度，数字是后加的孩子）', async (t) => {
  assert.equal(await overlayIsAboveNumber(t, MAP_CIRCLE, '[General]\nHitCircleOverlayAboveNumber: 0\n'), false)
})

test('HitCircleOverlayAboveNumber: 老皮肤的拼写 HitCircleOverlayAboveNumer: 0 同样算数（`OsuLegacySkinTransformer.cs:308-312`）', async (t) => {
  assert.equal(await overlayIsAboveNumber(t, MAP_CIRCLE, '[General]\nHitCircleOverlayAboveNumer: 0\n'), false)
})

test('HitCircleOverlayAboveNumber: 滑条头同样是 LegacyMainCirclePiece（`LegacySliderHeadHitCircle`）——0 时数字在 overlay 之上', async (t) => {
  assert.equal(await overlayIsAboveNumber(t, MAP_SLIDER, '[General]\nHitCircleOverlayAboveNumber: 0\n'), false)
  assert.equal(await overlayIsAboveNumber(t, MAP_SLIDER, '[General]\nHitCircleOverlayAboveNumber: 1\n'), true)
})

// ---------------------------------------------------------------------------------------------
// 滑条球（`LegacySliderBall.cs`）：帧动画（`:48`、`:118-127`）、`SliderBall` 色（`:47`）、`AllowSliderBallTint`（`:91-95`）
// ---------------------------------------------------------------------------------------------

/** 每个物件缩放（CS 5：0.5 × 1.00041）× 画布缩放：皮肤贴图的 1 个显示像素 = 多少画布像素。 */
function unitOf(): number {
  return 0.5 * 1.00041 * createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
}

/** 三帧球：sliderb0 / sliderb1 / sliderb2 边长 40 / 50 / 60 px（用边长认帧）。 */
const BALL_FRAMES = { 'sliderb0.png': pngOfSize(40, 40), 'sliderb1.png': pngOfSize(50, 50), 'sliderb2.png': pngOfSize(60, 60), ...CIRCLE_SKIN }

async function ballAt(t: TestContext, mapText: string, skin: SkinFixture, tMs: number): Promise<OsuSliderReading> {
  const { renderer, ruleset } = await setup(t, mapText, { skin })
  renderer.render(ruleset, tMs)
  const slider = feedback().sliders[0]
  assert.ok(slider, '滑条应在场')
  assert.equal(slider.ballVisible, true)
  return slider
}

test('滑条球逐帧：sliderb0、sliderb1、sliderb2 按帧长轮播（快滑条速度 0.28 → 帧长 1000 / 60 ms，动画起点 = 开始时刻 − 提前量 1200 = −200）', async (t) => {
  // 手算：位置 = t − (−200)，周期 3 × 16.6667 = 50：1000 → 1200 % 50 = 0 → 帧 0；1020 → 20 → 帧 1；1040 → 40 → 帧 2；1050 → 0 → 帧 0。
  const skin = { files: BALL_FRAMES }
  const seen: number[] = []
  for (const tMs of [1000, 1020, 1040, 1050]) seen.push((await ballAt(t, MAP_SLIDER, skin, tMs)).ballFrame)
  assert.deepEqual(seen, [0, 1, 2, 0])
})

test('滑条球逐帧：帧显示尺寸取各帧自己的贴图（40 / 50 / 60 px × 物件缩放 × 画布缩放）', async (t) => {
  const skin = { files: BALL_FRAMES }
  near((await ballAt(t, MAP_SLIDER, skin, 1000)).ballWidthPx, 40 * unitOf())
  near((await ballAt(t, MAP_SLIDER, skin, 1020)).ballWidthPx, 50 * unitOf())
  near((await ballAt(t, MAP_SLIDER, skin, 1040)).ballWidthPx, 60 * unitOf())
})

test('滑条球逐帧：慢滑条（速度 0.1）帧长拉到 25 ms（0.15 / 0.1 × 1000 / 60），不再是 1000 / 60', async (t) => {
  // 手算：周期 3 × 25 = 75：1000 → 1200 % 75 = 0 → 帧 0；1030 → 30 → 帧 1；1060 → 60 → 帧 2；按 1000 / 60 的帧长 1060 会落在帧 0（1260 % 50 = 10）。
  const skin = { files: BALL_FRAMES }
  const seen: number[] = []
  for (const tMs of [1000, 1030, 1060]) seen.push((await ballAt(t, MAP_SLIDER_SLOW, skin, tMs)).ballFrame)
  assert.deepEqual(seen, [0, 1, 2])
})

test('滑条球逐帧：只有单张 sliderb（没有 sliderb0）→ 一帧，不轮播（`GetTextures` 先探帧名、没有再取单张，`LegacySkinExtensions.cs:57-84`）', async (t) => {
  const skin = { files: { 'sliderb.png': pngOfSize(70, 70), ...CIRCLE_SKIN } }
  const a = await ballAt(t, MAP_SLIDER, skin, 1000)
  const b = await ballAt(t, MAP_SLIDER, skin, 1021)
  assert.equal(a.ballFrame, 0)
  assert.equal(b.ballFrame, 0)
  near(b.ballWidthPx, 70 * unitOf())
})

// ---------------------------------------------------------------------------------------------
// 滑条体（`LegacySliderBody.cs:18-23`）：边框色 `SliderBorder`（缺省白）、主体色 `SliderTrackOverride ?? 连击色`
// ---------------------------------------------------------------------------------------------

test('SliderBorder: [Colours] 声明的颜色作旧版滑条体的边框色；没声明为白（`LegacySliderBody.cs:19`）', async (t) => {
  const declared = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[Colours]\nSliderBorder: 12,34,56\n' }, 1100)
  assert.equal(declared.bodyBorderTint, 0x0c2238)
  const none = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[General]\nVersion: 2.0\n' }, 1100)
  assert.equal(none.bodyBorderTint, 0xffffff)
})

test('SliderTrackOverride: 声明时作滑条体的主体色（取代连击色）；没声明用连击色（`LegacySliderBody.cs:23`）', async (t) => {
  const declared = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[Colours]\nSliderTrackOverride: 200,100,50\n' }, 1100)
  assert.equal(declared.bodyTint, 0xc86432)
  const combo = currentSkin.getComboColour(1)
  const none = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[General]\nVersion: 2.0\n' }, 1100)
  assert.equal(none.bodyTint, (combo.r << 16) | (combo.g << 8) | combo.b)
})

function tintOf(slider: OsuSliderReading): number {
  return slider.ballTint
}

test('SliderBall: [Colours] 声明的颜色作球的着色；没声明为白（`LegacySliderBall.cs:47`）', async (t) => {
  const withColour = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[Colours]\nSliderBall: 255,128,0\n' }, 1100)
  assert.equal(tintOf(withColour), 0xff8000)
  const none = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[General]\nVersion: 2.0\n' }, 1100)
  assert.equal(tintOf(none), 0xffffff)
})

test('AllowSliderBallTint: 1 → 球吃连击色（覆盖 SliderBall 色，`:91-95`）；0 与没声明 → 用 SliderBall 色', async (t) => {
  const combo = currentSkin.getComboColour(1)
  const comboTint = (combo.r << 16) | (combo.g << 8) | combo.b
  const on = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[General]\nAllowSliderBallTint: 1\n[Colours]\nSliderBall: 255,128,0\n' }, 1100)
  assert.equal(tintOf(on), comboTint)
  const off = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[General]\nAllowSliderBallTint: 0\n[Colours]\nSliderBall: 255,128,0\n' }, 1100)
  assert.equal(tintOf(off), 0xff8000)
  const undeclared = await ballAt(t, MAP_SLIDER, { files: BALL_FRAMES, ini: '[Colours]\nSliderBall: 255,128,0\n' }, 1100)
  assert.equal(tintOf(undeclared), 0xff8000)
})
