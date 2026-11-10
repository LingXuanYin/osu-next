// 39m：导入皮肤的 osu 打击反馈（旧版部件）——真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染，断言读 `__owOsuFeedback` 钩子（它读的是 Pixi 节点这一帧真实的值，不读像素）。
// 像素由 tests/39m-osu-legacy-feedback.spec.ts 覆盖。曲线本身的数值（官方 file:line 与手算过程）在 `osuLegacyFeedbackCurves.test.mts`，这里只验证它们被接到了对的节点、对的层、对的皮肤层上。
//
// 桩同 `OsuPlayfieldRenderer.hitCircleNumber.test.mts`。期望值是手算的字面数字，算式写在注释里：
//   尺寸：贴图显示尺寸（原生像素 / `@2x`）× 物件缩放（CS 5 时 0.500205）× 画布缩放 `PlayfieldTransform.scale`；
//   命中变换、kiai 闪、判定、跟随圈、跟随点的官方出处与公式见各用例与曲线单测。
//
// 已知偏离（不是官方行为，只断言「不报错、画内置外观」，不当作官方行为）：官方在皮肤链末端还有 classic 默认皮肤层，各层都没带某个旧版部件时由它答出（classic 的贴图不是 MIT、不可抄）；
// 本仓此时画内置的 Argon 外观。登记在 DEBTS D405。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { applyImportedSkin, clearImportedSkin, currentSkin, setBeatmapSkinLayer } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot, OsuFeedbackStatsSnapshot, OsuJudgementReading, OsuLegacyJudgementReading } from './osuFeedbackStats.ts'
import { legacyKiaiFlashColour } from './osuLegacyFeedbackCurves.ts'

const WIDTH = 1280
const HEIGHT = 720
/** CS 5 的物件缩放：(1 − 0.7 × 0) / 2 × 1.00041。 */
const SCALE_CS5 = 0.5 * 1.00041

function mapOf(timing: string, objects: string[]): string {
  return `osu file format v14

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
${timing}

[HitObjects]
${objects.join('\n')}
`
}

const TIMING = '0,500,4,1,1,100,1,0'
/** 第 4 个字段之后的最后一个 1 是 kiai（effects 位 0）。 */
const TIMING_KIAI = '0,500,4,1,1,100,1,1'

/** 单个圆 (100, 100) @ 1000，再一个 (300, 100) @ 3000。 */
const MAP_CIRCLES = mapOf(TIMING, ['100,100,1000,1,0,0:0:0:0:', '300,100,3000,1,0,0:0:0:0:'])
const MAP_CIRCLES_KIAI = mapOf(TIMING_KIAI, ['100,100,1000,1,0,0:0:0:0:'])
/** 单段滑条：头 (200,200) @ 1000、长 200、结束于 1714.29，一个 tick（1500）、尾。 */
const MAP_SLIDER = mapOf(TIMING, ['200,200,1000,2,0,L|400:200,1,200'])
const MAP_SLIDER_KIAI = mapOf(TIMING_KIAI, ['200,200,1000,2,0,L|400:200,1,200'])
const MAP_SLIDER_TWO = mapOf(TIMING, ['200,200,1000,2,0,L|400:200,2,200'])
/** 圆 A (100,100) @ 1000，圆 B (300,100) @ 1800：之间 4 个跟随点（d = 48、80、112、144）。 */
const MAP_FOLLOW = mapOf(TIMING, ['100,100,1000,5,0,0:0:0:0:', '300,100,1800,1,0,0:0:0:0:'])

interface SkinFixture {
  readonly files: Record<string, Uint8Array>
  readonly ini?: string
}

interface SetupOptions {
  readonly skin?: SkinFixture
  /** 谱面自带层（逐层判定的用例用）。 */
  readonly beatmapSkin?: SkinFixture
  readonly random?: () => number
}

function layerOf(fixture: SkinFixture): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map(Object.entries(fixture.files)),
    ini: fixture.ini === undefined ? null : parseSkinIni(fixture.ini, { onWarning: () => {} }),
    comboColours: null,
  })
}

async function setup(t: TestContext, mapText: string, options: SetupOptions = {}): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (options.skin) {
    await applyImportedSkin(new Uint8Array(0), layerOf(options.skin), 'legacy-feedback-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  if (options.beatmapSkin) {
    setBeatmapSkinLayer(layerOf(options.beatmapSkin))
    stubs.onCleanup(() => setBeatmapSkinLayer(null))
  }
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, undefined, options.random ? { judgement: { random: options.random } } : undefined)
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

function stats(): OsuFeedbackStatsSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }).window.__owOsuFeedbackStats
  assert.ok(read)
  return read()
}

function near(actual: number, expected: number, label: string, tolerance = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

function rgbOf(c: { r: number; g: number; b: number }): number {
  return (c.r << 16) | (c.g << 8) | c.b
}

/** 一个物件缩放 × 画布缩放：osu 单位 → 画布像素。 */
function unitOf(): number {
  return SCALE_CS5 * createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
}

const CIRCLE_SKIN = { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }

function judgementsOf(): OsuJudgementReading[] {
  return feedback().judgements.filter((j) => j.kind === 'legacy')
}

function legacyOf(j: OsuJudgementReading): OsuLegacyJudgementReading {
  assert.ok(j.legacy, '应是旧版判定读数')
  return j.legacy
}

/** 逐帧推进（5 ms 一步），被动 miss 的判定时刻才是推进到的那一帧。 */
function advanceThrough(ruleset: OsuRuleset, endMs: number): void {
  for (let t = 0; t <= endMs; t += 5) ruleset.advance(t)
}

// ---------------------------------------------------------------------------------------------
// 命中后变换
// ---------------------------------------------------------------------------------------------

async function hitCircleAt(t: TestContext, version: string, tMs: number): Promise<{ body: number; overlay: number; numberAlpha: number; numberScale: number; alpha: number; overlayAlpha: number }> {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: CIRCLE_SKIN, ini: `[General]\nVersion: ${version}\n` } })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  renderer.render(ruleset, tMs)
  const c = feedback().circles.find((x) => x.index === 0)!
  assert.equal(c.kind, 'legacy')
  return { body: c.legacy!.bodyWidthPx, overlay: c.legacy!.overlayWidthPx, numberAlpha: c.numberAlpha, numberScale: c.legacy!.numberScale, alpha: c.alpha, overlayAlpha: c.legacy!.overlayAlpha }
}

test('命中后（皮肤 Version 2.0）：圆与 overlay 从判定时刻起 240 ms 线性淡出、放大到 1.4（Out）；数字只淡出 60 ms，不放大', async (t) => {
  // 手算：120 ms：alpha 1 − 120/240 = 0.5，缩放 1 + 0.4 × Out(0.5) = 1 + 0.4 × 0.75 = 1.3；数字 60 ms 已淡完。
  const D = 128 * unitOf()
  const r = await hitCircleAt(t, '2.0', 1120)
  near(r.alpha, 0.5, '圆 alpha')
  near(r.overlayAlpha, 0.5, 'overlay alpha')
  near(r.body, D * 1.3, '圆宽')
  near(r.overlay, D * 1.3, 'overlay 宽')
  near(r.numberAlpha, 0, '数字 120 ms 时已淡完')
  near(r.numberScale, 1, '数字不放大')
})

test('命中后（皮肤 Version 2.0）：数字 30 ms 时淡出一半（60 ms 线性）', async (t) => {
  const r = await hitCircleAt(t, '2.0', 1030)
  near(r.numberAlpha, 0.5, '数字 alpha')
})

test('命中后（皮肤 Version 1.0）：数字与圆一起 240 ms 淡出、放大到 1.4', async (t) => {
  const r = await hitCircleAt(t, '1.0', 1120)
  near(r.numberAlpha, 0.5, '数字 alpha')
  near(r.numberScale, 1.3, '数字缩放')
})

test('命中后：240 ms 之后圆淡完（alpha 0），此前的旧写法（200 ms、放大 1.08）不再出现', async (t) => {
  const r = await hitCircleAt(t, '2.0', 1240)
  near(r.alpha, 0, '240 ms 淡完')
  near(r.body, 128 * unitOf() * 1.4, '缩放到 1.4')
})

// ---------------------------------------------------------------------------------------------
// kiai 闪
// ---------------------------------------------------------------------------------------------

test('kiai 闪（圆）：拍点瞬时 0.3、加色、盖在 overlay 与数字之上，颜色 = 连击色 × kiai 色；0.3 经 OutSine 在 max(80, 拍长 − 80) ms 淡到 0', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES_KIAI, { skin: { files: CIRCLE_SKIN, ini: '[General]\nVersion: 2.0\n' } })
  const D = 128 * unitOf()
  renderer.render(ruleset, 1000)
  let flash = feedback().circles[0]!.legacy!.flash
  assert.equal(flash.visible, true)
  near(flash.alpha, 0.3, '拍点上的闪光 alpha')
  assert.equal(flash.blend, 'add')
  assert.equal(flash.childIndex, flash.siblingCount - 1, '闪光是圈里最后一层（盖在 overlay、数字之上）')
  near(flash.widthPx, D, '闪光与圆同宽')
  assert.equal(flash.tint, rgbOf(legacyKiaiFlashColour(currentSkin.getComboColour(1))), '颜色 = 连击色 × kiai 色')
  // 手算：拍长 500，淡出 420，OutSine；拍后 190 ms（圆的窗口到 1200 为止）：0.3 × (1 − sin(π/2 × 190/420)) = 0.3 × (1 − 0.652065) = 0.1043137766。
  renderer.render(ruleset, 1190)
  flash = feedback().circles[0]!.legacy!.flash
  near(flash.alpha, 0.1043137766, '拍后 190 ms')
})

test('kiai 闪（圆）：命中后是圆的子层——跟着圆 240 ms 淡出、放大（1.3 倍宽、alpha × 0.5）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES_KIAI, { skin: { files: CIRCLE_SKIN, ini: '[General]\nVersion: 2.0\n' } })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  // 手算：判定后 120 ms：kiai 闪值 0.3 × (1 − sin(π/2 × 120/420)) = 0.1698348783，圆 alpha 0.5，缩放 1.3。
  renderer.render(ruleset, 1120)
  const flash = feedback().circles[0]!.legacy!.flash
  near(flash.alpha, 0.0849174391, '闪光 alpha = 闪光值 × 圆 alpha')
  near(flash.widthPx, 128 * unitOf() * 1.3, '闪光随圆放大')
})

test('kiai 闪：不在 kiai 的谱面不闪', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: CIRCLE_SKIN } })
  renderer.render(ruleset, 1000)
  assert.equal(feedback().circles[0]!.legacy!.flash.visible, false)
  // 端到端读数里闪光的 alpha 也要是这一帧真实的值 0（不是新精灵的缺省 1 残留在不可见的节点上）。
  assert.equal(feedback().circles[0]!.legacy!.flash.alpha, 0)
})

test('kiai 闪（滑条尾）：尾圆片也是旧版圆片——命中后 240 ms 淡出、放大，kiai 闪跟着', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_KIAI, { skin: { files: CIRCLE_SKIN, ini: '[General]\nVersion: 2.0\n' } })
  const s = ruleset.sliderStates[0]!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  tail.judged = true
  tail.result = HitResult.SliderTailHit
  tail.judgedAtMs = 1700
  renderer.render(ruleset, 1820)
  const slider = feedback().sliders[0]!
  near(slider.tailAlpha, 0.5, '尾圆片 alpha（120 ms / 240）')
  near(slider.tailScale, 1.3, '尾圆片缩放')
  // 手算：最近一拍 1500，淡出已过 320 ms：0.3 × (1 − sin(π/2 × 320/420)) = 0.0207378754，× 尾 alpha 0.5。
  near(slider.tailFlashAlpha, 0.0103689377, '尾 kiai 闪')
})

// ---------------------------------------------------------------------------------------------
// 判定贴图
// ---------------------------------------------------------------------------------------------

const JUDGE_SKIN_FILES = {
  ...CIRCLE_SKIN,
  'hit300.png': pngOfSize(40, 40),
  'hit100.png': pngOfSize(60, 60),
  'hit50.png': pngOfSize(80, 80),
  'hit0.png': pngOfSize(100, 100),
}

test('判定（旧式，没有 particle300）：Great 画 hit300，画在物件层之上；缩放 0.6 → 1.1 → 0.9 → 1，透明度 120 ms 淡入', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: JUDGE_SKIN_FILES, ini: '[General]\nVersion: 2.0\n' } })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const centre = transform.toCanvas(100, 100)
  // 手算 48 ms：alpha 48 / 120 = 0.4；缩放 0.6 + 0.5 × 48 / 96 = 0.85；宽 40 × 物件缩放 × 画布缩放 × 0.85。
  renderer.render(ruleset, 1048)
  const [j] = judgementsOf()
  assert.ok(j, '应有一条旧版判定')
  assert.equal(j.result, HitResult.Great)
  const l = legacyOf(j)
  assert.equal(l.style, 'old')
  assert.equal(l.layer, 'above')
  near(j.alpha, 0.4, 'alpha')
  near(l.widthPx, 40 * unitOf() * 0.85, '宽')
  near(j.x, centre.x, 'x')
  near(j.y, centre.y, 'y')
  assert.equal(l.particles, null)
  assert.equal(l.overlay, null)
  // 这一条不走 Argon（没有文字、环）。
  assert.equal(feedback().judgements.filter((x) => x.kind === 'text').length, 0)
  assert.equal(stats().pools.judgementText.live, 0)
})

test('判定（新式，带 particle300）：主体在物件层之下（0.9 → 1.05，1100 ms 线性），加色叠层在物件层之上，150 个加色粒子在主体之下', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, {
    skin: { files: { ...JUDGE_SKIN_FILES, 'particle300.png': pngOfSize(8, 8) }, ini: '[General]\nVersion: 2.0\n' },
    random: () => 0.75,
  })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  const unit = unitOf()
  const centre = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(100, 100)
  // 手算 60 ms：
  //   整体 alpha 60 / 120 = 0.5；主体缩放 0.9 + 0.15 × 60 / 1100 = 0.9081818；
  //   叠层 alpha = (0.5 × (1 − (60 − 40) / 300) = 0.4666667) × 整体 0.5 = 0.2333333，缩放 0.6 + 0.5 × 60 / 96 = 0.9125；
  //   粒子（随机源恒 0.75：距离 0.375、时长 1600/3 + 0.75 × 1600 × 2/3 = 1333.33、方向 1.5π）：粒子时间 160，进度 0.12，alpha (1 − 0.12) × (1 − 160 / 1600) = 0.792，× 整体 0.5 = 0.396；
  //   行程 0.375 × 0.12 × 140 = 6.3 osu 单位，方向 1.5π（sin = −1）向左。
  renderer.render(ruleset, 1060)
  const [j] = judgementsOf()
  const l = legacyOf(j!)
  assert.equal(l.style, 'new')
  assert.equal(l.layer, 'below')
  assert.notEqual(l.blend, 'add', '主体是普通混合（粒子与叠层才是加色）')
  near(j!.alpha, 0.5, '主体 alpha')
  near(l.widthPx, 40 * unit * 0.9081818, '主体宽')
  assert.ok(l.overlay, '新式非 miss 有叠层')
  assert.equal(l.overlay!.layer, 'above')
  assert.equal(l.overlay!.blend, 'add')
  near(l.overlay!.alpha, 0.2333333, '叠层 alpha')
  near(l.overlay!.widthPx, 40 * unit * 0.9125, '叠层宽')
  assert.ok(l.particles, '带粒子')
  assert.equal(l.particles!.count, 150)
  assert.equal(l.particles!.layer, 'below')
  assert.equal(l.particles!.blend, 'add')
  near(l.particles!.alphaMax, 0.396, '粒子 alpha')
  near(l.particles!.widthPx, 8 * unit, '粒子宽')
  near(j!.x, centre.x, '主体 x')
  near(j!.y, centre.y, '主体 y')
})

test('判定（Miss，Version 2.0）：hit0 旧式，缩放 1.6 → 1（100 ms In）、纵向 −5 再下落、旋转 0 → r（120 ms）；r = −8.6 + 17.2 × 随机数', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: JUDGE_SKIN_FILES, ini: '[General]\nVersion: 2.0\n' }, random: () => 0.75 })
  advanceThrough(ruleset, 3400)
  const miss = ruleset.circleStates[1]!
  assert.equal(miss.result, HitResult.Miss)
  const hitMs = miss.judgedAtMs!
  const centre = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(300, 100)
  const unit = unitOf()
  // 手算 120 ms：缩放 1（100 ms 已到）；纵向 −5 + 80 × In(120 / 1100) = −5 + 80 × 0.0119008 = −4.0479339；旋转 r = −8.6 + 0.75 × 17.2 = 4.3°（120 ms 到位）。
  renderer.render(ruleset, hitMs + 120)
  const j = judgementsOf().find((x) => x.result === HitResult.Miss)!
  assert.ok(j)
  near(legacyOf(j).widthPx, 100 * unit, '宽（缩放已到 1）')
  near(j.y, centre.y - 4.0479339 * unit, 'y')
  near(j.rotation, (4.3 * Math.PI) / 180, '旋转')
})

test('判定（Miss，Version 1.0）：没有纵向位移', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: JUDGE_SKIN_FILES, ini: '[General]\nVersion: 1.0\n' }, random: () => 0.75 })
  advanceThrough(ruleset, 3400)
  const hitMs = ruleset.circleStates[1]!.judgedAtMs!
  const centre = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(300, 100)
  renderer.render(ruleset, hitMs + 600)
  const j = judgementsOf().find((x) => x.result === HitResult.Miss)!
  near(j.y, centre.y, 'y')
})

test('判定（动画）：hit300-0.png、hit300-1.png 起的帧序列按 1000 / 60 ms 一帧、不循环，多帧动画不播缩放', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, {
    skin: { files: { ...CIRCLE_SKIN, 'hit300-0.png': pngOfSize(40, 40), 'hit300-1.png': pngOfSize(50, 50), 'hit300-2.png': pngOfSize(60, 60) }, ini: '[General]\nVersion: 2.0\n' },
  })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  const unit = unitOf()
  // 一帧 16.667 ms：0..16.67 第 0 帧（宽 40），16.67..33.3 第 1 帧（50），之后停在最后一帧（60，不循环）；多帧不缩放（缩放 1）。
  renderer.render(ruleset, 1010)
  let l = legacyOf(judgementsOf()[0]!)
  assert.equal(l.frameCount, 3)
  assert.equal(l.frame, 0)
  near(l.widthPx, 40 * unit, '第 0 帧宽')
  renderer.render(ruleset, 1020)
  l = legacyOf(judgementsOf()[0]!)
  assert.equal(l.frame, 1)
  near(l.widthPx, 50 * unit, '第 1 帧宽')
  renderer.render(ruleset, 1500)
  l = legacyOf(judgementsOf()[0]!)
  assert.equal(l.frame, 2, '停在最后一帧')
  near(l.widthPx, 60 * unit, '最后一帧宽')
})

test('判定（逐层）：谱面自带层先答；它没带的结果由玩家层答；各取各的图', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, {
    beatmapSkin: { files: { 'hit300.png': pngOfSize(70, 70) } },
    skin: { files: { ...JUDGE_SKIN_FILES }, ini: '[General]\nVersion: 2.0\n' },
  })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  renderer.render(ruleset, 1200)
  const great = judgementsOf().find((x) => x.result === HitResult.Great)!
  // 判定后 200 ms：旧式非 miss 的缩放已落定为 1，宽 = 图宽 × 物件缩放 × 画布缩放。谱面层的 hit300 宽 70、玩家层的宽 40：读到 70 才算谱面层赢。
  near(legacyOf(great).widthPx, 70 * unitOf(), '用的是谱面层的 70 宽图，不是玩家层的 40')
  advanceThrough(ruleset, 3400)
  renderer.render(ruleset, ruleset.circleStates[1]!.judgedAtMs! + 300)
  const miss = judgementsOf().find((x) => x.result === HitResult.Miss)!
  assert.ok(miss, '谱面层没有 hit0：由玩家层答')
  near(legacyOf(miss).widthPx, 100 * unitOf(), '用的是玩家层的 100 宽图（miss 缩放 100 ms 后已落定为 1）')
})

test('判定（已知偏离，非官方行为）：皮肤没带对应图的结果画内置的 Argon 判定，不报错', async (t) => {
  // 只带 hit300：Great 走旧版，Miss 没有 hit0 → 内置 Argon 文字（官方此时由 classic 默认层答出 hit0，贴图不是 MIT、不可抄）。
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { files: { ...CIRCLE_SKIN, 'hit300.png': pngOfSize(40, 40) }, ini: '[General]\nVersion: 2.0\n' } })
  ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
  advanceThrough(ruleset, 3400)
  renderer.render(ruleset, ruleset.circleStates[1]!.judgedAtMs! + 200)
  const all = feedback().judgements
  assert.ok(all.some((x) => x.kind === 'text' && x.result === HitResult.Miss), 'Miss 画内置文字')
})

// ---------------------------------------------------------------------------------------------
// 滑条 tick / 尾的判定
// ---------------------------------------------------------------------------------------------

test('判定（滑条 tick miss / 尾 miss）：slidertickmiss、sliderendmiss 旧式，位置在各自的嵌套物件上，缩放 1.2 → 1，没有位移与旋转', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, {
    skin: { files: { ...CIRCLE_SKIN, 'slidertickmiss.png': pngOfSize(30, 30), 'sliderendmiss.png': pngOfSize(34, 34) }, ini: '[General]\nVersion: 2.0\n' },
  })
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  tick.judged = true
  tick.result = HitResult.LargeTickMiss
  tick.judgedAtMs = 1500
  tail.judged = true
  tail.result = HitResult.IgnoreMiss
  tail.judgedAtMs = 1700
  const unit = unitOf()
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  // 手算：判定后 150 ms（缩放 1.2 → 1 用了 100 ms，已到 1）；宽 = 图宽 × unit。
  renderer.render(ruleset, 1850)
  const byResult = (r: HitResult) => judgementsOf().find((x) => x.result === r)!
  const tickJ = byResult(HitResult.LargeTickMiss)
  const tailJ = byResult(HitResult.IgnoreMiss)
  near(legacyOf(tickJ).widthPx, 30 * unit, 'tick miss 宽')
  near(legacyOf(tailJ).widthPx, 34 * unit, '尾 miss 宽')
  near(tickJ.x, transform.toCanvas(tick.x, tick.y).x, 'tick miss x')
  near(tailJ.x, transform.toCanvas(tail.x, tail.y).x, '尾 miss x')
  near(tickJ.rotation, 0, '不旋转')
  near(tickJ.y, transform.toCanvas(tick.x, tick.y).y, '不位移')
  // 内置的圆点不再出（这两种结果由旧版贴图画）。
  assert.equal(stats().pools.judgementDot.live, 0)
})

test('判定（滑条 tick / 尾命中，皮肤 Version < 2 且带 sliderpoint30 / sliderpoint10）：向上 10 个单位（300 ms Out）再 60 ms 淡出；tick 与尾各用各的图', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, {
    skin: { files: { ...CIRCLE_SKIN, 'sliderpoint30.png': pngOfSize(20, 20), 'sliderpoint10.png': pngOfSize(12, 12) }, ini: '[General]\nVersion: 1.0\n' },
  })
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = 1500
  tail.judged = true
  tail.result = HitResult.SliderTailHit
  tail.judgedAtMs = 1680
  const unit = unitOf()
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  // 手算 tick 150 ms：位移 −10 × Out(0.5) = −7.5，alpha 1；330 ms：alpha 0.5。
  renderer.render(ruleset, 1650)
  const tickJ = judgementsOf().find((x) => x.result === HitResult.LargeTickHit)!
  assert.equal(legacyOf(tickJ).style, 'tick')
  assert.equal(legacyOf(tickJ).layer, 'above')
  near(legacyOf(tickJ).widthPx, 20 * unit, 'tick 命中宽（sliderpoint30）')
  near(tickJ.y, transform.toCanvas(tick.x, tick.y).y - 7.5 * unit, 'tick 命中位移')
  near(tickJ.alpha, 1, 'tick 命中 alpha')
  renderer.render(ruleset, 1830)
  const tickLate = judgementsOf().find((x) => x.result === HitResult.LargeTickHit)!
  near(tickLate.alpha, 0.5, '330 ms 淡出一半')
  const tailJ = judgementsOf().find((x) => x.result === HitResult.SliderTailHit)!
  near(legacyOf(tailJ).widthPx, 12 * unit, '尾命中宽（sliderpoint10）')
})

test('判定（压掉 miss）：Version < 2 且带 sliderpoint30，又没有 slidertickmiss 时，漏接 tick 什么都不画——旧版没有，内置的圆点也不画', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, { skin: { files: { ...CIRCLE_SKIN, 'sliderpoint30.png': pngOfSize(20, 20) }, ini: '[General]\nVersion: 1.0\n' } })
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  tick.judged = true
  tick.result = HitResult.LargeTickMiss
  tick.judgedAtMs = 1500
  renderer.render(ruleset, 1600)
  assert.equal(feedback().judgements.length, 0, '没有任何判定（旧版压掉，内置圆点也不出）')
  assert.equal(stats().pools.judgementDot.live, 0)
})

test('判定（Version ≥ 2 不触发 sliderpoint）：带 sliderpoint30 也不画 tick 命中；漏接 tick 照常（没有 slidertickmiss.png 时回落内置圆点，已知偏离）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, { skin: { files: { ...CIRCLE_SKIN, 'sliderpoint30.png': pngOfSize(20, 20) }, ini: '[General]\nVersion: 2.0\n' } })
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = 1500
  renderer.render(ruleset, 1600)
  assert.equal(judgementsOf().length, 0, 'Version 2.0 不用 sliderpoint30')
})

// ---------------------------------------------------------------------------------------------
// 跟随圈
// ---------------------------------------------------------------------------------------------

test('跟随圈（旧版四态）：按下 → scale 2、alpha 1；tick 脉冲 2.2 → 2；漏接 → 中断（scale 4、alpha 0，100 ms）；显示尺寸 × 0.5', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_TWO, { skin: { files: { ...CIRCLE_SKIN, 'sliderfollowcircle.png': pngOfSize(256, 256) } } })
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  const repeat = s.nested.find((n) => n.kind === 'repeat')!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = tick.time
  repeat.judged = true
  repeat.result = HitResult.LargeTickMiss
  repeat.judgedAtMs = repeat.time
  assert.ok(tick.time > 1300 && tick.time + 200 < repeat.time, `前置：tick ${tick.time}、repeat ${repeat.time}`)
  const read = (tMs: number) => {
    renderer.render(ruleset, tMs)
    return feedback().sliders[0]!
  }
  // 图 256 × 0.5 = 128 = 圈直径，所以 followScale（跟随圈宽 / 圈直径）就是当前 scale。
  let r = read(1030)
  near(r.followScale, 1 + (30 / 180) * (2 - 30 / 180), '按下 30 ms 的 scale（1 + Out(1/6)）')
  near(r.followAlpha, 0.5, '按下 30 ms 的 alpha')
  assert.equal(r.followBlend, 'normal')
  r = read(1300)
  near(r.followScale, 2, '稳态 scale 2')
  near(r.followAlpha, 1, '稳态 alpha 1')
  r = read(tick.time + 100)
  near(r.followScale, 2.1, 'tick 脉冲 100 ms 后（2.2 → 2 线性 200 ms）')
  r = read(tick.time + 200)
  near(r.followScale, 2, '脉冲结束')
  r = read(repeat.time + 50)
  near(r.followScale, 3, '中断 50 ms：scale 2 → 4 线性')
  near(r.followAlpha, 0.5, '中断 50 ms：alpha 1 → 0 线性')
  r = read(repeat.time + 100)
  near(r.followScale, 4, '中断结束 scale 4')
  near(r.followAlpha, 0, '中断结束 alpha 0')
})

test('跟随圈（旧版）：帧动画取皮肤的 AnimationFramerate，从物件的动画起点（开始时刻 − 出现提前量）起循环；每帧各按自己的显示尺寸画', async (t) => {
  // AnimationFramerate 10 → 一帧 100 ms；两帧：256 与 128。动画起点 1000 − 1200 = −200，t = 1000：1200 % 200 = 0 → 第 0 帧；t = 1100：1300 % 200 = 100 → 第 1 帧。
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, {
    skin: { files: { ...CIRCLE_SKIN, 'sliderfollowcircle-0.png': pngOfSize(256, 256), 'sliderfollowcircle-1.png': pngOfSize(128, 128) }, ini: '[General]\nAnimationFramerate: 10\n' },
  })
  const s = ruleset.sliderStates[0]!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  renderer.render(ruleset, 1300)
  let r = feedback().sliders[0]!
  assert.equal(r.followFrame, 1, 't = 1300：1500 % 200 = 100 → 第 1 帧')
  near(r.followScale, 2 * 0.5, '第 1 帧是 128 宽：显示 128 × 0.5 × scale 2 → 圈直径的一半 × 2')
  renderer.render(ruleset, 1400)
  r = feedback().sliders[0]!
  assert.equal(r.followFrame, 0, 't = 1400：1600 % 200 = 0 → 第 0 帧')
  near(r.followScale, 2, '第 0 帧是 256 宽')
})

test('跟随圈（旧版）：只有帧序列、没有单张 sliderfollowcircle.png 也走旧版；没带跟随圈图的皮肤画内置 Argon 跟随圈（已知偏离，非官方行为）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, { skin: { files: { ...CIRCLE_SKIN, 'sliderfollowcircle-0.png': pngOfSize(256, 256) } } })
  const s = ruleset.sliderStates[0]!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  renderer.render(ruleset, 1300)
  assert.equal(feedback().sliders[0]!.followBlend, 'normal', '旧版 normal 混合')
  assert.equal(feedback().sliders[0]!.followFrame, 0)
})

test('跟随圈（已知偏离，非官方行为）：皮肤没带 sliderfollowcircle 时画内置 Argon 跟随圈（加色）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, { skin: { files: CIRCLE_SKIN } })
  const s = ruleset.sliderStates[0]!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  renderer.render(ruleset, 1300)
  assert.equal(feedback().sliders[0]!.followBlend, 'add')
  assert.equal(feedback().sliders[0]!.followFrame, -1)
})

// ---------------------------------------------------------------------------------------------
// 跟随点
// ---------------------------------------------------------------------------------------------

test('跟随点（旧版帧动画）：从每个点自己的出现时刻起，按 AnimationFramerate 循环；尺寸取当前帧的显示尺寸', async (t) => {
  // AnimationFramerate 10 → 100 ms 一帧、两帧（32 × 16、16 × 8）。连线 A → B 距离 200：d = 48、80、112、144，淡出时刻 1000 + d / 200 × 800 = 1192、1320、1448、1576，
  // 出现时刻 = 淡出 − 800 = 392、520、648、776（preempt = 800 × min(1, 1200 / 450) = 800）。t = 1250 时各点的帧：(1250 − 392) / 100 = 8.58 → 第 0 帧；
  // (1250 − 520) / 100 = 7.3 → 第 1 帧（7 % 2）；(1250 − 648) / 100 = 6.02 → 第 0 帧；(1250 − 776) / 100 = 4.74 → 第 0 帧。
  const { renderer, ruleset } = await setup(t, MAP_FOLLOW, {
    skin: { files: { ...CIRCLE_SKIN, 'followpoint-0.png': pngOfSize(32, 16), 'followpoint-1.png': pngOfSize(16, 8) }, ini: '[General]\nAnimationFramerate: 10\n' },
  })
  renderer.render(ruleset, 1250)
  const points = [...feedback().followPoints].sort((a, b) => a.x - b.x)
  assert.equal(points.length, 4)
  assert.deepEqual(
    points.map((p) => p.frame),
    [0, 1, 0, 0],
  )
  for (const p of points) {
    assert.equal(p.blend, 'normal')
    const expectedWidthPerScale = (p.frame === 0 ? 32 : 16) * createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
    // 宽 = 帧宽 × 当前缩放 × 画布缩放：当前缩放在 (0.5, 0.75]（1.5 倍起步缩到 Scale = 0.500205 的过程），宽高比恒 2:1。
    assert.ok(p.widthPx > 0 && Math.abs(p.widthPx / p.heightPx - 2) < 1e-6, `点宽高比 2:1（读到 ${p.widthPx} × ${p.heightPx}）`)
    assert.ok(p.widthPx >= expectedWidthPerScale * SCALE_CS5 - 1e-6 && p.widthPx <= expectedWidthPerScale * SCALE_CS5 * 1.5 + 1e-6, '宽在 Scale 与 1.5 × Scale 之间')
  }
})

test('跟随点（旧版）：AnimationFramerate 没写时一帧 = 1000 / 帧数 ms；单张图恒第 0 帧', async (t) => {
  // 两帧、没有 AnimationFramerate → 一帧 500 ms。t = 1250：点 1（出现 392）：858 % 1000 → 第 1 帧（858 / 500 = 1.7 → 1）。
  const { renderer, ruleset } = await setup(t, MAP_FOLLOW, { skin: { files: { ...CIRCLE_SKIN, 'followpoint-0.png': pngOfSize(32, 16), 'followpoint-1.png': pngOfSize(16, 8) } } })
  renderer.render(ruleset, 1250)
  const first = [...feedback().followPoints].sort((a, b) => a.x - b.x)[0]!
  assert.equal(first.frame, 1)
})

test('跟随点（旧版）：单张图超过 128 × 64 的显示尺寸上限（OBJECT_RADIUS × 2、× 1）时居中裁到 128 × 64（WithMaximumSize）；单张图是第 0 帧', async (t) => {
  // 300 × 100 裁成 128 × 64（宽高比 2:1；不裁的话是 3:1）。
  const { renderer, ruleset } = await setup(t, MAP_FOLLOW, { skin: { files: { ...CIRCLE_SKIN, 'followpoint.png': pngOfSize(300, 100) } } })
  renderer.render(ruleset, 1250)
  const points = feedback().followPoints
  assert.equal(points.length, 4)
  for (const p of points) {
    assert.equal(p.frame, 0)
    assert.ok(Math.abs(p.widthPx / p.heightPx - 2) < 1e-6, '裁成 128 × 64 后宽高比 2:1')
    assert.ok(p.widthPx <= 128 * 1.5 * SCALE_CS5 * createOsuPlayfieldTransform(WIDTH, HEIGHT).scale + 1e-6, '宽不超过 128 × 缩放上限')
  }
})

test('跟随点（已知偏离，非官方行为）：皮肤没带 followpoint 时画内置 Argon 箭头（加色）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_FOLLOW, { skin: { files: CIRCLE_SKIN } })
  renderer.render(ruleset, 1250)
  const points = feedback().followPoints
  assert.equal(points.length, 4)
  for (const p of points) {
    assert.equal(p.blend, 'add')
    assert.equal(p.frame, -1)
  }
})
