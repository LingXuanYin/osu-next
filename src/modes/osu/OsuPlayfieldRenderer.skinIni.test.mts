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
import { resetSettingsStoreForTest } from '../../settings/store.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuCursorReading } from './osuCursorLayer.ts'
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

async function setup(t: TestContext, mapText: string, options: { readonly skin?: SkinFixture; readonly cursorClock?: () => number } = {}): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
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
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, undefined, options.cursorClock ? { cursor: { clock: options.cursorClock } } : undefined)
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

// ---------------------------------------------------------------------------------------------
// 光标族：旧版光标 `LegacyCursor.cs`（`cursor` + `cursormiddle`）、旧版拖尾 `LegacyCursorTrail.cs`（`cursortrail`）；
// `CursorExpand` 在 `OsuCursor.cs:116-126`（皮肤链，对内置光标同样生效）
// ---------------------------------------------------------------------------------------------

const K = createOsuPlayfieldTransform(WIDTH, HEIGHT)
/** 光标 64×64、中心点 16×16、拖尾 32×32（边长认部件；没有 @2x，显示尺寸 = 像素）。 */
const CURSOR_FILES = { 'cursor.png': pngOfSize(64, 64), 'cursormiddle.png': pngOfSize(16, 16) }
const TRAIL_FILES = { 'cursortrail.png': pngOfSize(32, 32) }

interface CursorRig {
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  /** 墙钟（毫秒），测试手动推进。 */
  wall: number
}

async function cursorRig(t: TestContext, skin: SkinFixture | undefined): Promise<CursorRig> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const rig = { wall: 10_000 } as { wall: number; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }
  const { renderer, ruleset } = await setup(t, MAP_CIRCLE, { skin, cursorClock: () => rig.wall })
  return Object.assign(rig, { renderer, ruleset })
}

function cursorHook(): OsuCursorReading {
  const read = (globalThis as unknown as { window: { __owOsuCursorLayer?: () => OsuCursorReading } }).window.__owOsuCursorLayer
  assert.ok(read, '渲染器应当已经把 __owOsuCursorLayer 装到 window 上')
  return read()
}

/** 光标移到 (100, 100)，在 `pressAtMs` 按下，渲染到 `readAtMs`，返回那一刻的光标读数。 */
function pressedCursorAt(rig: CursorRig, pressAtMs: number, readAtMs: number): OsuCursorReading['cursor'] {
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 900 })
  rig.renderer.render(rig.ruleset, 900)
  rig.renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: pressAtMs })
  rig.renderer.render(rig.ruleset, readAtMs)
  return cursorHook().cursor
}

const outQuad = (x: number): number => x * (2 - x)

test('CursorExpand: 0 → 按下不放大（内置光标也一样：`OsuCursor.cs:121-126` 在 Expand 入口就返回）；1 与没声明 → 放大', async (t) => {
  const off = await cursorRig(t, { files: CIRCLE_SKIN, ini: '[General]\nCursorExpand: 0\n' })
  near(pressedCursorAt(off, 1000, 1100).expandScale, 1)
  const on = await cursorRig(t, { files: CIRCLE_SKIN, ini: '[General]\nCursorExpand: 1\n' })
  assert.ok(pressedCursorAt(on, 1000, 1100).expandScale > 1.2, '内置光标 100 ms 后 OutElasticHalf 已越过 1.2')
  const undeclared = await cursorRig(t, { files: CIRCLE_SKIN, ini: '[General]\nVersion: 2.0\n' })
  assert.ok(pressedCursorAt(undeclared, 1000, 1100).expandScale > 1.2)
})

test('旧版光标：画皮肤的 cursor 与 cursormiddle 两张图（显示尺寸 = 像素 × 光标尺寸 × 画布缩放），不画内置光标；没有 cursor.png 时 legacy 为 null', async (t) => {
  const rig = await cursorRig(t, { files: CURSOR_FILES })
  const c = pressedCursorAt(rig, 5000, 900)
  assert.ok(c.legacy, '应画旧版光标')
  near(c.legacy.widthPx, 64 * K.scale)
  near(c.legacy.middleWidthPx, 16 * K.scale)
  const none = await cursorRig(t, { files: CIRCLE_SKIN })
  assert.equal(pressedCursorAt(none, 5000, 900).legacy, null)
})

test('旧版光标按下放大：从 1 起 100 ms Easing.Out 到 1.3，松开 100 ms Easing.Out 收回（`LegacyCursor.cs:16-17`、`:60-69`）', async (t) => {
  const rig = await cursorRig(t, { files: CURSOR_FILES })
  // 手算：按下后 50 ms：t = 0.5 → 1 + 0.3 × OutQuad(0.5) = 1 + 0.3 × 0.75 = 1.225；100 ms 到 1.3；宽度 = 64 × 1.3 × 画布缩放。
  near(pressedCursorAt(rig, 1000, 1050).expandScale, 1.225)
  const done = pressedCursorAt(rig, 1000, 1100)
  near(done.expandScale, 1.3)
  near(done.legacy!.widthPx, 64 * 1.3 * K.scale, 1e-3)
  rig.renderer.onRulesetInput({ type: 'release', action: 'primary', timeMs: 1200 })
  // 收回 50 ms：从 1.3 起 t = 0.5 → 1.3 + (1 − 1.3) × 0.75 = 1.075。
  rig.renderer.render(rig.ruleset, 1250)
  near(cursorHook().cursor.expandScale, 1.075)
  rig.renderer.render(rig.ruleset, 1300)
  near(cursorHook().cursor.expandScale, 1)
})

test('CursorExpand: 0 → 旧版光标按下也不放大（`OsuCursor.cs:123`）；1 → 1.3', async (t) => {
  const off = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorExpand: 0\n' })
  near(pressedCursorAt(off, 1000, 1100).expandScale, 1)
  const on = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorExpand: 1\n' })
  near(pressedCursorAt(on, 1000, 1100).expandScale, 1.3)
})

/** 先在 1000 渲染一帧（旋转从第一帧起算），再到 `atMs` 渲染一帧，读光标。 */
function cursorRotationAt(rig: CursorRig, atMs: number): OsuCursorReading['cursor'] {
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  rig.renderer.render(rig.ruleset, 1000)
  rig.renderer.render(rig.ruleset, atMs)
  return cursorHook().cursor
}

test('CursorRotate: 没声明 / 1 → cursor 精灵顺时针每 10 秒一圈（`LegacyCursor.cs:14`、`:35`、`:54-58`）；0 → 不转', async (t) => {
  // 手算：1000 → 3500 过 2500 ms = 1/4 圈 = π/2。
  const undeclared = await cursorRig(t, { files: CURSOR_FILES })
  near(cursorRotationAt(undeclared, 3500).legacy!.rotationRad, Math.PI / 2)
  const on = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorRotate: 1\n' })
  near(cursorRotationAt(on, 3500).legacy!.rotationRad, Math.PI / 2)
  const off = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorRotate: 0\n' })
  near(cursorRotationAt(off, 3500).legacy!.rotationRad, 0)
})

test('CursorCentre: 没声明 / 1 → 两张精灵以中心为原点；0 → 以左上角为原点（`LegacyCursor.cs:34`、`:43`、`:49`）', async (t) => {
  const centred = await cursorRig(t, { files: CURSOR_FILES })
  assert.equal(pressedCursorAt(centred, 5000, 900).legacy!.anchor, 0.5)
  const on = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorCentre: 1\n' })
  assert.equal(pressedCursorAt(on, 5000, 900).legacy!.anchor, 0.5)
  const off = await cursorRig(t, { files: CURSOR_FILES, ini: '[General]\nCursorCentre: 0\n' })
  assert.equal(pressedCursorAt(off, 5000, 900).legacy!.anchor, 0)
})

/** 沿 y = 100 从 x = 50 起每帧右移 40 osu 像素、每帧游玩时间 16 ms、墙钟 `wallStep` ms，一共 `frames` 帧。返回最后一帧的游玩时间。 */
function sweepRight(rig: CursorRig, startMs: number, frames: number, wallStep = 16): number {
  let t = startMs
  for (let i = 0; i < frames; i++) {
    rig.ruleset.applyInput({ kind: 'move', x: 50 + 40 * i, y: 100, timeMs: t })
    rig.renderer.render(rig.ruleset, t)
    if (i < frames - 1) {
      t += 16
      rig.wall += wallStep
    }
  }
  return t
}

test('CursorTrailRotate: 没声明 / 1 → 旧版拖尾的片随光标转；0 → 不转（`LegacyCursorTrail.cs:37`；转角取光标当前的转角，`OsuCursorContainer.cs:94`）', async (t) => {
  const readParts = async (ini: string | undefined): Promise<OsuCursorReading['trail']['parts']> => {
    const rig = await cursorRig(t, { files: { ...CURSOR_FILES, ...TRAIL_FILES }, ini })
    const end = sweepRight(rig, 1000, 6)
    rig.wall += 50
    rig.renderer.render(rig.ruleset, end + 900)
    assert.ok(cursorHook().cursor.legacy!.rotationRad > 0.5, '光标已转过一段')
    return cursorHook().trail.parts
  }
  // 手算：光标从 1000 起转，渲染到 1080 + 900 = 1980，过 980 ms → 2π × 0.098。
  const turn = (2 * Math.PI * 980) / 10000
  for (const ini of [undefined, '[General]\nCursorTrailRotate: 1\n']) {
    const parts = await readParts(ini)
    assert.ok(parts.length > 0, '拖尾有片')
    for (const p of parts) near(p.rotationRad, turn)
  }
  const off = await readParts('[General]\nCursorTrailRotate: 0\n')
  assert.ok(off.length > 0)
  for (const p of off) near(p.rotationRad, 0)
})

test('旧版拖尾：有 cursormiddle → 贴图中心为原点、加色、片寿命 500 ms、线性淡出；片宽 = 像素 / 1.6 × 光标尺寸（`LegacyCursorTrail.cs:45-62`、`:66-67`）', async (t) => {
  const rig = await cursorRig(t, { files: { ...CURSOR_FILES, ...TRAIL_FILES }, ini: '[General]\nCursorCentre: 0\n' })
  const end = sweepRight(rig, 1000, 6)
  const parts = cursorHook().trail.parts
  assert.ok(parts.length > 0)
  assert.equal(parts[0]!.anchor, 0.5, '不是分离拖尾：原点固定为中心，不看 CursorCentre')
  // 手算：片宽 = 32 / 1.6 = 20 osu px（拖尾自己没有缩放）。
  near(parts[0]!.widthPx, 20 * K.scale, 1e-3)
  rig.wall += 400
  rig.renderer.render(rig.ruleset, end)
  const aged = cursorHook().trail.parts
  assert.equal(aged.length, parts.length, '400 ms 后片还在（Argon 的 300 ms 已经没了）')
  near(aged[0]!.alpha, 1 - aged[0]!.ageMs / 500, 1e-9)
  rig.wall += 150
  rig.renderer.render(rig.ruleset, end)
  assert.equal(cursorHook().trail.parts.length, 0, '超过 500 ms 全部消失')
})

test('旧版拖尾：没有 cursormiddle → 分离拖尾，每 1000 / 60 ms 在当前位置落一片，原点按 CursorCentre，片寿命 150 ms（`LegacyCursorTrail.cs:44-52`、`:66`、`:78-85`）', async (t) => {
  const readFirst = async (ini: string | undefined): Promise<{ anchor: number; count: number; lastCount: number }> => {
    const rig = await cursorRig(t, { files: { 'cursor.png': pngOfSize(64, 64), ...TRAIL_FILES }, ini })
    sweepRight(rig, 1000, 4, 17) // 墙钟每帧 17 ms ≥ 16.67：每帧落一片
    const parts = cursorHook().trail.parts
    const count = parts.length
    rig.wall += 160
    rig.renderer.render(rig.ruleset, 1048)
    return { anchor: parts[0]!.anchor, count, lastCount: cursorHook().trail.parts.length }
  }
  const centred = await readFirst(undefined)
  assert.equal(centred.anchor, 0.5)
  assert.equal(centred.count, 4, '四帧各落一片（`lastTrailTime` 起始为 0，第一帧就满足间隔）')
  assert.equal(centred.lastCount, 1, '160 ms 后前面的片都过了 150 ms，只剩这一帧新落的')
  const topLeft = await readFirst('[General]\nCursorCentre: 0\n')
  assert.equal(topLeft.anchor, 0)
})
