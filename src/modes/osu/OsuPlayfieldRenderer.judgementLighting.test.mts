// 48w：osu! 判定光（皮肤元素 `lighting`）接进真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset`（Node 里渲染，桩同 `OsuPlayfieldRenderer.synesthesia.test.mts`）。
//
// 读数走 `window.__owOsuFeedback().lightings` 与 `__owOsuFeedbackStats()`（渲染器这一帧真正写进 Pixi 节点的值与池的计数，不重算曲线）。曲线本身的数值在 `osuJudgementLighting.test.mts`，
// 这里只验证它被接到了对的物件、对的位置、对的颜色、对的层上。
//
// 官方（`pinned-b11b274d`）：`DrawableOsuJudgement.cs:29-35`（光是判定自己的子节点：居中、加色、`Depth = float.MaxValue` 即画在判定文字后面）、`:46`（判定时复制物件的强调色）、
// `:48-59`（位置取物件，缩放乘 `HitObject.Scale`）、`:73-87`（曲线）；`SkinnableLighting.cs:41-47`（命中且非 tick 取强调色，否则透明）。
// 期望值是手算的字面数：
//   物件缩放（CS 5）0.5 × 1.00041；画布缩放 `createOsuPlayfieldTransform(1280, 720).scale`；`lighting.png` 64 × 64、`@1x`。
//   光自己的缩放 dt = 100 ms：0.8 + 0.4 × OutQuad(1/6) = 0.8 + 0.4 × 11/36；透明度 dt = 100 ms：0.5。
//   SY 时值色板（`beatDivisorColour.ts` 的表，字面值）：1 白 0xffffff、2 红 0xe0435c、3 紫 0xb864e8。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { currentSkin, setBeatmapSkinLayer } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset, type OsuSpinnerState } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot, OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720
/** CS 5 的物件缩放：(1 − 0.7 × 0) / 2 × 1.00041。 */
const SCALE_CS5 = 0.5 * 1.00041
const K = createOsuPlayfieldTransform(WIDTH, HEIGHT).scale

const WHITE = 0xffffff
const RED = 0xe0435c
const PURPLE = 0xb864e8

/** dt = 100 ms 时的光缩放与透明度（算式见头注释）。 */
const LIGHT_SCALE_100 = 0.8 + (0.4 * 11) / 36
const LIGHT_ALPHA_100 = 0.5

function mapOf(objects: string[]): string {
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
0,500,4,1,1,100,1,0

[HitObjects]
${objects.join('\n')}
`
}

/** 拍长 500：1000 = 2 拍（白）、1250 = 2.5 拍（1/2，红）、1333 = 2.67 拍（1/3，紫）。三个圆在同一连击。 */
const MAP_CIRCLES = mapOf(['100,100,1000,5,0,0:0:0:0:', '100,200,1250,1,0,0:0:0:0:', '100,300,1333,1,0,0:0:0:0:'])
/** 单段滑条：头 (200,200) @ 1000，长 200，结束于 1714.29，一个 tick（1500）与尾。 */
const MAP_SLIDER = mapOf(['200,200,1000,2,0,L|400:200,1,200'])
/** 转盘：1250–2750（SY 下 2.5 拍，红），在屏幕中央。 */
const MAP_SPINNER = mapOf(['256,192,1250,12,0,2750,0:0:0:0:'])

const LIGHTING_64 = { 'lighting.png': pngOfSize(64, 64) }

interface SetupOptions {
  readonly skin?: Record<string, Uint8Array>
  readonly beatmapSkin?: Record<string, Uint8Array>
  readonly mods?: readonly string[]
  /** 设置「命中光效」（69）；不给就是缺省（开）。走真实的设置存储，渲染器读它的路径与产品一致。 */
  readonly hitLighting?: boolean
}

async function setup(t: TestContext, mapText: string, options: SetupOptions = {}): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (options.skin) await withImportedSkin(stubs.onCleanup, options.skin, 'lighting-fixture')
  if (options.beatmapSkin) {
    setBeatmapSkinLayer(new LegacySkinLayer({ files: new Map(Object.entries(options.beatmapSkin)), ini: null, comboColours: null }))
    stubs.onCleanup(() => setBeatmapSkinLayer(null))
  }
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  if (options.hitLighting !== undefined) setSetting(SETTINGS_SCHEMA.hitLighting, options.hitLighting)
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapText, { onWarning: () => {} }), { mods: options.mods ?? [] })
  return { stage, renderer, ruleset }
}

function feedback(): OsuFeedbackSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return read()
}

function stats(): OsuFeedbackStatsSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }).window.__owOsuFeedbackStats
  assert.ok(read, '渲染器应当已经把 __owOsuFeedbackStats 装到 window 上')
  return read()
}

function near(actual: number, expected: number, label: string, tolerance = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

/** 真实按下，圆被判成 Great（判定时刻 = 按下时刻）。 */
function hit(ruleset: OsuRuleset, x: number, y: number, timeMs: number): void {
  ruleset.applyInput({ kind: 'down', x, y, timeMs })
}

function lightingBelowLayer(stage: Container): Container | undefined {
  return stage.children.find((c) => c.label === 'osu-judgement-below') as Container | undefined
}

test('皮肤带 lighting：命中一个圆，读到一个判定光——圆心、加色、画在物件层之下，尺寸 = 图的显示尺寸 × 物件缩放 × 画布缩放 × 光自己的缩放，透明度随曲线', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000)
  assert.equal(ruleset.circleStates[0]!.result, HitResult.Great, '前提：判成 Great')
  renderer.render(ruleset, 1100)
  const lights = feedback().lightings
  assert.equal(lights.length, 1)
  const light = lights[0]!
  const centre = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(100, 100)
  near(light.x, centre.x, 'x')
  near(light.y, centre.y, 'y')
  assert.equal(light.blend, 'add', '加色（官方 `Blending = Additive`）')
  assert.equal(light.layer, 'below', '光是判定自己的子节点，留在物件层之下（只有判定文字代理到物件层之上）')
  near(light.scale, LIGHT_SCALE_100, '光自己的缩放')
  near(light.widthPx, 64 * SCALE_CS5 * K * LIGHT_SCALE_100, '宽')
  near(light.heightPx, 64 * SCALE_CS5 * K * LIGHT_SCALE_100, '高')
  near(light.alpha, LIGHT_ALPHA_100, '透明度')
  assert.equal(light.result, HitResult.Great)
  assert.equal(light.hitMs, 1000)
})

test('颜色：不开 SY 时是该物件的强调色（连击色），与同一帧里圆自己的 accentTint 一致，不是白', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  const snap = feedback()
  const circle = snap.circles.find((c) => c.index === 0)!
  const comboColour = currentSkin.getComboColour(ruleset.circleStates[0]!.comboIndex)
  const want = (comboColour.r << 16) | (comboColour.g << 8) | comboColour.b
  assert.notEqual(want, WHITE, '前提：连击色不是白，否则这条断言区分不出「取了强调色」与「没着色」')
  assert.equal(snap.lightings[0]!.tint, want)
  assert.equal(snap.lightings[0]!.tint, circle.accentTint, '与圆自己读到的强调色同源')
})

test('颜色：开 SY 时是各物件自己的时值色（1250 红、1333 紫），不是连击色', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64, mods: ['SY'] })
  hit(ruleset, 100, 100, 1000)
  hit(ruleset, 100, 200, 1250)
  hit(ruleset, 100, 300, 1333)
  renderer.render(ruleset, 1400)
  const byHit = new Map(feedback().lightings.map((l) => [l.hitMs, l.tint]))
  assert.equal(byHit.size, 3)
  assert.equal(byHit.get(1000), WHITE)
  assert.equal(byHit.get(1250), RED)
  assert.equal(byHit.get(1333), PURPLE)
})

test('miss 不出光：没有读数，也没有为它建节点（透明的光画出来看不见）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  for (let tMs = 0; tMs <= 1400; tMs += 5) ruleset.advance(tMs) // 都不按：1000 的圆被动 miss
  assert.equal(ruleset.circleStates[0]!.result, HitResult.Miss, '前提：第一个圆 miss')
  renderer.render(ruleset, 1250)
  assert.equal(feedback().lightings.length, 0)
  assert.deepEqual(stats().pools.judgementLighting, { live: 0, free: 0 })
})

test('滑条：头命中在头的位置出光；tick 与尾（SliderTailHit 也算 tick 类）不出光；滑条自己的判定不显示（非 Classic），所以没有尾位置的光', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER, { skin: LIGHTING_64 })
  hit(ruleset, 200, 200, 1000)
  // 光标跟着球走，tick 与尾都命中。
  for (let tMs = 1000; tMs <= 1800; tMs += 5) {
    const progress = Math.min(1, (tMs - 1000) / 714.29)
    ruleset.applyInput({ kind: 'move', x: 200 + 200 * progress, y: 200, timeMs: tMs })
    ruleset.advance(tMs)
  }
  const slider = ruleset.sliderStates[0]!
  assert.ok(slider.nested.every((n) => n.result === HitResult.LargeTickHit || n.result === HitResult.SliderTailHit), '前提：tick 与尾都命中')
  renderer.render(ruleset, 1800)
  const lights = feedback().lightings
  assert.equal(lights.length, 1, '只有滑条头出光')
  const head = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(200, 200)
  near(lights[0]!.x, head.x, '头的 x')
  near(lights[0]!.y, head.y, '头的 y')
})

/** 转一阵把转盘转成命中，再摆到结束时刻 2750 之后 100 ms；返回转盘状态。 */
function spinSpinnerAndRender(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset): OsuSpinnerState {
  const stepMs = 4
  for (let i = 0; i <= 216; i++) {
    const angle = (i * 20 * Math.PI) / 180
    const tMs = 1260 + i * stepMs
    ruleset.applyInput({ kind: i === 0 ? 'down' : 'move', x: 256 + 50 * Math.sin(angle), y: 192 - 50 * Math.cos(angle), timeMs: tMs })
    ruleset.advance(tMs)
  }
  for (let tMs = 2200; tMs <= 2800; tMs += 5) ruleset.advance(tMs)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.judged && spinner.result !== null && spinner.result !== HitResult.Miss, `前提：转盘命中（${spinner.result}）`)
  renderer.render(ruleset, 2850) // 结束时刻 2750 + 100
  return spinner
}

test('转盘（开 SY）：命中的转盘在转盘中心出光，缩放取转盘自己的缩放，颜色取开始时刻 1250 的时值色（红）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SPINNER, { skin: LIGHTING_64, mods: ['SY'] })
  const spinner = spinSpinnerAndRender(renderer, ruleset)
  const lights = feedback().lightings
  assert.equal(lights.length, 1)
  const centre = createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(256, 192)
  near(lights[0]!.x, centre.x, '转盘中心 x')
  near(lights[0]!.y, centre.y, '转盘中心 y')
  near(lights[0]!.widthPx, 64 * spinner.scale * K * LIGHT_SCALE_100, '宽 = 64 × 转盘自己的缩放 × 画布缩放 × 光缩放')
  assert.equal(lights[0]!.hitMs, 2750, '判定时刻是转盘的结束时刻')
  assert.equal(lights[0]!.tint, RED)
})

test('转盘（不开 SY）：颜色是转盘的连击色，不是白也不是红', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SPINNER, { skin: LIGHTING_64 })
  const spinner = spinSpinnerAndRender(renderer, ruleset)
  const c = currentSkin.getComboColour(spinner.comboIndex)
  const want = (c.r << 16) | (c.g << 8) | c.b
  assert.notEqual(want, WHITE)
  assert.notEqual(want, RED)
  assert.equal(feedback().lightings[0]!.tint, want)
})

test('光的寿命 1400 ms：1300 ms 时还在（透明度 0.1），1400 ms 起回池、读数为空', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 2300)
  assert.equal(feedback().lightings.length, 1)
  near(feedback().lightings[0]!.alpha, 0.1, '1300 ms 的透明度（1 − (1300 − 400) / 1000）')
  renderer.render(ruleset, 2400)
  assert.equal(feedback().lightings.length, 0)
  assert.deepEqual(stats().pools.judgementLighting, { live: 0, free: 1 })
})

/** 光的层里的精灵数（层本身只是容器；没有光时它是空的）。 */
function lightingSpriteCount(stage: Container): number {
  const layer = lightingBelowLayer(stage)!.children.find((c) => c.label === 'osu-judgement-lighting') as Container | undefined
  return layer === undefined ? 0 : layer.children.length
}

test('设置「命中光效」关：不出光，也不建光的精灵（官方 `DrawableOsuJudgement.cs:75-79`：关时 `Lighting.Alpha = 0`，不播过渡）', async (t) => {
  const { renderer, ruleset, stage } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64, hitLighting: false })
  hit(ruleset, 100, 100, 1000)
  assert.equal(ruleset.circleStates[0]!.result, HitResult.Great, '前提：判成 Great')
  renderer.render(ruleset, 1100)
  assert.equal(feedback().lightings.length, 0)
  assert.deepEqual(stats().pools.judgementLighting, { live: 0, free: 0 })
  assert.equal(lightingSpriteCount(stage), 0)
})

test('设置「命中光效」开（缺省）：同样的命中出光——与关的那条成对，证明区别只在设置', async (t) => {
  const { renderer, ruleset, stage } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64, hitLighting: true })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  assert.equal(feedback().lightings.length, 1)
  assert.equal(lightingSpriteCount(stage), 1)
})

test('设置按判定读：开着时出生的光，中途关掉也放完；关着时出生的判定，中途打开也不补光；之后新出生的判定按当时的设置', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000) // 开着：出光
  renderer.render(ruleset, 1100)
  assert.deepEqual(
    feedback().lightings.map((l) => l.hitMs),
    [1000],
  )

  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  hit(ruleset, 100, 200, 1250) // 关着出生：不出光
  renderer.render(ruleset, 1300)
  assert.deepEqual(
    feedback().lightings.map((l) => l.hitMs),
    [1000],
    '1000 那条是开着时出生的，关了设置也放完；1250 的没有光',
  )

  setSetting(SETTINGS_SCHEMA.hitLighting, true)
  renderer.render(ruleset, 1350)
  assert.deepEqual(
    feedback().lightings.map((l) => l.hitMs),
    [1000],
    '1250 是关着时出生的，打开设置也不给它补光（官方 `ApplyHitAnimations` 只在判定那一刻读）',
  )

  hit(ruleset, 100, 300, 1333) // 打开后出生：出光
  renderer.render(ruleset, 1400)
  assert.deepEqual(
    feedback()
      .lightings.map((l) => l.hitMs)
      .sort((a, b) => a - b),
    [1000, 1333],
    '之后新出生的判定按当时的设置（开）出光',
  )
})

async function expectNoLightingNodes(t: TestContext, skin: Record<string, Uint8Array> | undefined): Promise<void> {
  const { renderer, ruleset, stage } = await setup(t, MAP_CIRCLES, { skin })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  assert.equal(feedback().lightings.length, 0)
  assert.deepEqual(stats().pools.judgementLighting, { live: 0, free: 0 })
  assert.equal(
    lightingBelowLayer(stage)!.children.some((c) => c.label === 'osu-judgement-lighting'),
    false,
    '连光的层都不建',
  )
}

test('没导入皮肤（内置外观）：渲染器里没有判定光节点，命中也不出', async (t) => {
  await expectNoLightingNodes(t, undefined)
})

test('皮肤没带 lighting 这张图（只带了别的元素）：没有判定光节点，命中也不出（官方此时落到 classic 层或资源库同名贴图，那些不可抄，内置外观以命中闪光代替）', async (t) => {
  await expectNoLightingNodes(t, { 'hit300.png': pngOfSize(32, 32) })
})

test('光在 below 里排在最前（Depth = MaxValue，画在该判定的环、旧版主体与粒子后面），判定文字在物件层之上的 above 里', async (t) => {
  const { renderer, ruleset, stage } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  const below = lightingBelowLayer(stage)!
  assert.equal(below.children[0]!.label, 'osu-judgement-lighting')
  const above = stage.children.find((c) => c.label === 'osu-judgement-above') as Container
  assert.ok(stage.children.indexOf(below) < stage.children.indexOf(above), 'below 在 above 之下')
  assert.ok(above.children.length > 0, '同一刻判定文字在 above 里')
})

test('光与旧版判定贴图并存：皮肤同时带 lighting 与 hit300，两个都出（光不依赖判定画的是哪一路）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: { ...LIGHTING_64, 'hit300.png': pngOfSize(40, 20) } })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  const snap = feedback()
  assert.equal(snap.lightings.length, 1)
  assert.equal(snap.judgements.filter((j) => j.kind === 'legacy').length, 1)
})

test('皮肤链：谱面皮肤层先于玩家皮肤层答 lighting（取第一个有这张图的层，尺寸也取它的）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64, beatmapSkin: { 'lighting.png': pngOfSize(32, 32) } })
  hit(ruleset, 100, 100, 1000)
  renderer.render(ruleset, 1100)
  near(feedback().lightings[0]!.widthPx, 32 * SCALE_CS5 * K * LIGHT_SCALE_100, '宽取谱面层的 32，不是玩家层的 64')
})

test('池化：同一批判定第二轮不新建节点，光的池 live + free 不增长（稳态零分配）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_CIRCLES, { skin: LIGHTING_64 })
  hit(ruleset, 100, 100, 1000)
  hit(ruleset, 100, 200, 1250)
  hit(ruleset, 100, 300, 1333)
  const pass = (): void => {
    for (let tMs = 1400; tMs <= 2400; tMs += 16) renderer.render(ruleset, tMs)
  }
  const sizeOf = (s: OsuFeedbackStatsSnapshot): number => s.pools.judgementLighting.live + s.pools.judgementLighting.free
  pass()
  const first = stats()
  assert.equal(sizeOf(first), 3, '前提：三个判定同时在场过')
  renderer.render(ruleset, 6000) // 全部过期、回池
  assert.deepEqual(stats().pools.judgementLighting, { live: 0, free: 3 })
  pass()
  const second = stats()
  assert.deepEqual(second.created, first.created, '第二轮没有新建任何 Pixi 节点')
  assert.equal(sizeOf(second), 3)
})
