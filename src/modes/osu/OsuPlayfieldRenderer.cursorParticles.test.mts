// 48r（二）：旧版皮肤的 `star2` 光标粒子，经真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染，断言读钩子 `__owOsuCursorLayer`（粒子精灵这一帧真正写进 Pixi 节点的值）。
// 粒子逻辑本身（每秒颗数、初速区间、光标速度、kiai 判据）在 `osuCursorParticles.test.mts`；这里只验接线：谁的皮肤、什么时候出、画在哪一层、池化不变量。
//
// 官方（`pinned-b11b274d`）：`OsuLegacySkinTransformer.cs:243-247`（有 `star2` 才有这个部件）、`OsuCursorContainer.cs:43-47`（拖尾 < 涟漪 < 粒子 < 光标）、
// `LegacyCursorParticles.cs:46-52`（`StarBreakAdditive` 缺省 (255, 182, 193)、`ScaleAdjust *= 1.6`）、`:56`、`:72-73`（break 路绑 `IsBreakTime`）、`:76-87`（kiai 路）、`:106-141`（朝向）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuCursorReading } from './osuCursorLayer.ts'
import type { OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720
const K = createOsuPlayfieldTransform(WIDTH, HEIGHT)

/** 0–2000 无 kiai，2000 起 kiai（第二个时间点的效果位 1）。滑条头 (200, 200) @ 3000，长 200，速度 0.28 osu 像素 / ms，结束于 3714。 */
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
2000,500,4,1,1,100,1,1

[HitObjects]
200,200,3000,2,0,L|400:200,1,200
50,50,60000,5,0,0:0:0:0:
`

interface Rig {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  wall: number
}

interface RigOptions {
  readonly files?: Record<string, Uint8Array>
  readonly ini?: string
  /** `visibility.gameplayStartTimeMs`：早于它算 break。 */
  readonly gameplayStartMs?: number
  readonly breaks?: ReadonlyArray<{ startTime: number; endTime: number }>
}

/**
 * 固定取值的随机源：全取中值。手算：寿命 300 + 0.5 × 700 = 650 ms；起止角 0；终止缩放 0.5 × 2 = 1（粒子不变大小）；
 * 左键初速 x = −460 + 0.5 × 460 = −230、右键 +230、y 为 0。
 */
const MIDDLE = (): number => 0.5

async function rigWith(t: TestContext, options: RigOptions = {}): Promise<Rig> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (options.files) {
    const ini = options.ini === undefined ? null : parseSkinIni(options.ini, { onWarning: () => {} })
    await applyImportedSkin(new Uint8Array(0), new LegacySkinLayer({ files: new Map(Object.entries(options.files)), ini, comboColours: null }), '48r-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const rig = { wall: 10_000 } as Rig
  const stage = new Container()
  const visibility = { ...buildVisibilityConfig('osu', []), breaks: options.breaks ?? [], gameplayStartTimeMs: options.gameplayStartMs ?? 0 }
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, { visibility }, { cursor: { clock: () => rig.wall, particleRng: MIDDLE } })
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  return Object.assign(rig, { stage, renderer, ruleset })
}

function hook(): OsuCursorReading {
  const read = (globalThis as unknown as { window: { __owOsuCursorLayer?: () => OsuCursorReading } }).window.__owOsuCursorLayer
  assert.ok(read, '渲染器应当已经把 __owOsuCursorLayer 装到 window 上')
  return read()
}

function stats(): OsuFeedbackStatsSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }).window.__owOsuFeedbackStats
  assert.ok(read)
  return read()
}

const STAR = { 'star2.png': pngOfSize(40, 40) }

/** 光标在 (100, 100) 附近来回抖（每帧换 1 个 osu 像素），从 `fromMs` 到 `toMs` 每 16 ms 一帧。返回最后一帧的游玩时间。 */
function wiggle(rig: Rig, fromMs: number, toMs: number): number {
  let t = fromMs
  let flip = 0
  for (; t <= toMs; t += 16) {
    rig.ruleset.applyInput({ kind: 'move', x: 100 + (flip++ % 2), y: 100, timeMs: t })
    rig.renderer.render(rig.ruleset, t)
  }
  return t - 16
}

test('皮肤没有 star2（没导入皮肤、或皮肤里没有这张图）：光标层没有粒子节点，break 里动光标也不出', async (t) => {
  for (const files of [undefined, { 'cursor.png': pngOfSize(64, 64) }]) {
    const rig = await rigWith(t, { files, gameplayStartMs: 100_000 })
    wiggle(rig, 1000, 2000)
    const particles = hook().particles
    assert.equal(particles.nodeCount, 0)
    assert.equal(particles.parts.length, 0)
    assert.equal(rig.stage.getChildByLabel('osu-cursor-particles', true), null, '粒子层也不建')
  }
})

test('皮肤有 star2：构造时预建 20 + 60 个精灵；加色；颜色缺省 StarBreakAdditive (255, 182, 193)；显示尺寸 = 像素 / (@2x 倍率 × 1.6) × 粒子缩放 × 画布缩放', async (t) => {
  const rig = await rigWith(t, { files: STAR, gameplayStartMs: 100_000 }) // 开局之前：整局都是 break
  assert.equal(hook().particles.nodeCount, 80, '20（break 路）+ 60（kiai 路）')
  wiggle(rig, 1000, 1400)
  const { parts, tint } = hook().particles
  assert.ok(parts.length > 0, 'break 里动光标：有粒子')
  assert.equal(tint, 0xffb6c1, '缺省色 (255, 182, 193)')
  for (const p of parts) {
    assert.equal(p.spewer, 'break')
    assert.equal(p.textureWidthPx, 40)
    // 手算：40 / 1.6 = 25 osu 像素；终止缩放取 1（随机源 0.5 × 2），粒子全程缩放 1。
    assert.ok(Math.abs(p.widthPx - 25 * K.scale) < 1e-6, `宽 = 25 × 画布缩放 ${25 * K.scale}，实际 ${p.widthPx}`)
    assert.ok(Math.abs(p.heightPx - 25 * K.scale) < 1e-6)
  }
  assert.ok(parts.every((p) => p.blend === 'add'), '加色')
})

test('StarBreakAdditive：skin.ini 的 [Colours] 声明的颜色作粒子的着色', async (t) => {
  const rig = await rigWith(t, { files: STAR, ini: '[Colours]\nStarBreakAdditive: 10,20,30\n', gameplayStartMs: 100_000 })
  wiggle(rig, 1000, 1200)
  assert.equal(hook().particles.tint, 0x0a141e)
})

test('@2x 的 star2 按 ScaleAdjust 2 再除 1.6：80 px 的图显示 25 osu 像素', async (t) => {
  const rig = await rigWith(t, { files: { 'star2@2x.png': pngOfSize(80, 80) }, gameplayStartMs: 100_000 })
  wiggle(rig, 1000, 1200)
  const p = hook().particles.parts[0]!
  assert.ok(Math.abs(p.widthPx - 25 * K.scale) < 1e-6)
})

test('break 路：开局之前与间奏里出（`BreakTracker.cs:54-68`）；开局之后、不在间奏里、没算完不出；已有的粒子寿命到了消失', async (t) => {
  // 开局 5000；间奏 [8000, 12000]（有效区间 [8000, 12000 − 325]）。
  const rig = await rigWith(t, { files: STAR, gameplayStartMs: 5000, breaks: [{ startTime: 8000, endTime: 12000 }] })
  wiggle(rig, 1000, 1600)
  assert.equal(hook().particles.breakActive, true, '开局之前')
  assert.ok(hook().particles.parts.length > 0)
  wiggle(rig, 6000, 7600)
  assert.equal(hook().particles.breakActive, false, '开局之后')
  assert.equal(hook().particles.parts.length, 0, '开局之后：前面的粒子寿命（≤ 1000 ms）早到了，也没有新的')
  wiggle(rig, 8200, 8800)
  assert.equal(hook().particles.breakActive, true, '间奏里')
  assert.ok(hook().particles.parts.length > 0)
})

test('break 路的朝向随左右键：只按左键粒子向左飞，只按右键向右飞（`LegacyCursorParticles.cs:120-141`、`:217-229`）', async (t) => {
  for (const [action, sign] of [['primary', -1], ['secondary', 1]] as const) {
    const rig = await rigWith(t, { files: STAR, gameplayStartMs: 100_000 })
    // 第一帧只是激活；按键在光标动一下之前；光标动一下之后静止。第一颗出生时朝向已经是按键的朝向。
    rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
    rig.renderer.render(rig.ruleset, 1000)
    rig.renderer.onRulesetInput({ type: 'press', action, timeMs: 1008 })
    rig.ruleset.applyInput({ kind: 'move', x: 101, y: 100, timeMs: 1016 })
    rig.renderer.render(rig.ruleset, 1016)
    for (let ms = 1032; ms <= 1516; ms += 16) rig.renderer.render(rig.ruleset, ms)
    const at = K.toCanvas(101, 100)
    const parts = hook().particles.parts
    assert.ok(parts.length > 5)
    // 随机源取中值：横向初速 ∓230（−460 + 0.5 × 460 / 0.5 × 460），纵向 0；光标静止没有速度项，所以所有粒子都在光标的同一侧。
    for (const p of parts) assert.ok((p.x - at.x) * sign > 0, `${action}：粒子在光标${sign < 0 ? '左' : '右'}侧（${p.x} vs ${at.x}）`)
  }
})

test('kiai 路：kiai 里有个 kiai 中的滑条正在跟随时出（每秒 60 个）；break 路在这时不出', async (t) => {
  const rig = await rigWith(t, { files: STAR, gameplayStartMs: 0 })
  // 3000 按下头，之后每帧让光标跟着球走。
  rig.ruleset.applyInput({ kind: 'move', x: 200, y: 200, timeMs: 2990 })
  rig.ruleset.advance(2990)
  rig.renderer.render(rig.ruleset, 2990)
  rig.ruleset.applyInput({ kind: 'down', x: 200, y: 200, timeMs: 3000, action: 'primary' })
  rig.renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 3000 })
  for (let ms = 3000; ms <= 3700; ms += 16) {
    rig.ruleset.applyInput({ kind: 'move', x: 200 + 0.28 * (ms - 3000), y: 200, timeMs: ms })
    rig.ruleset.advance(ms)
    rig.renderer.render(rig.ruleset, ms)
  }
  assert.equal(rig.ruleset.sliderStates[0]!.tracking, true, '前提：滑条在跟随')
  const reading = hook().particles
  assert.equal(reading.kiaiActive, true)
  assert.equal(reading.breakActive, false)
  assert.ok(reading.parts.length > 0)
  assert.ok(reading.parts.every((p) => p.spewer === 'kiai'))
})

test('kiai 路：不在 kiai 里（1000–2000）、或滑条没在跟随（没按键）时不出', async (t) => {
  const rig = await rigWith(t, { files: STAR, gameplayStartMs: 0 })
  rig.ruleset.applyInput({ kind: 'move', x: 200, y: 200, timeMs: 1000 })
  for (let ms = 1000; ms <= 1800; ms += 16) {
    rig.ruleset.applyInput({ kind: 'move', x: 200 + (ms % 3), y: 200, timeMs: ms })
    rig.ruleset.advance(ms)
    rig.renderer.render(rig.ruleset, ms)
  }
  assert.equal(hook().particles.kiaiActive, false, '不在 kiai')
  for (let ms = 3000; ms <= 3500; ms += 16) {
    rig.ruleset.applyInput({ kind: 'move', x: 200 + (ms % 3), y: 200, timeMs: ms })
    rig.ruleset.advance(ms)
    rig.renderer.render(rig.ruleset, ms)
  }
  assert.equal(hook().particles.kiaiActive, false, '没按键：滑条不在跟随')
  assert.equal(hook().particles.parts.length, 0)
})

test('层次：粒子层在涟漪之上、光标精灵之下（`OsuCursorContainer.cs:41-47`，光标由 `CursorContainer.cs:38` 的 Add 追加在最后）', async (t) => {
  const rig = await rigWith(t, { files: STAR })
  const particles = rig.stage.getChildByLabel('osu-cursor-particles', true)
  const ripples = rig.stage.getChildByLabel('osu-cursor-ripples', true)
  const cursor = rig.stage.getChildByLabel('osu-cursor-sprite', true)
  assert.ok(particles && ripples && cursor)
  const siblings = particles.parent!.children
  assert.ok(siblings.indexOf(ripples) < siblings.indexOf(particles), '涟漪在粒子之下')
  assert.ok(siblings.indexOf(particles) < siblings.indexOf(cursor), '粒子在光标之下')
})

test('池化：粒子精灵全部在构造时建好（80 个），喷了 2 s、一路满载之后节点创建数不再增长', async (t) => {
  const rig = await rigWith(t, { files: STAR, gameplayStartMs: 100_000 })
  assert.equal(hook().particles.nodeCount, 80)
  // 第一遍把谱面物件的池也热起来（滑条 1800 起在场，它们的节点是第一次出现时才建的，与粒子无关）；第二遍是倒带重来。
  wiggle(rig, 1000, 3000)
  const created = stats().created
  wiggle(rig, 1000, 3000)
  assert.ok(hook().particles.parts.length > 10, '第二遍也在喷')
  assert.deepEqual(stats().created, created, '第二遍之后没有新建节点（粒子精灵不再增长）')
})
