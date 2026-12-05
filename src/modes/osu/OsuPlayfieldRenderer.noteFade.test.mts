// #123：osu!std 物件的淡入、出场压暗、approach 圈的亮度与尺寸、旧版滑条头随滑条淡出。
// 真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染，断言读 `__owOsuFeedback` 钩子（Pixi 节点这一帧真实写进去的值，不读像素）。
// 桩同 `OsuPlayfieldRenderer.legacyFeedback.test.mts`。期望值是手算的字面数字，算式写在注释里，不 import 被测模块的常数。
//
// 出处（`pinned-b11b274d`，只读，`git show` 核过）：
//   淡入：`DrawableHitCircle.cs:188` `CirclePiece.FadeInFromZero(TimeFadeIn)`；TimeFadeIn = 400 × min(1, preempt / 450)（`OsuHitObject.cs`）。
//   miss：`DrawableHitCircle.cs:221` `this.FadeOut(100)`（作用在 DrawableHitCircle 本身）；命中：`ArgonMainCirclePiece.cs:219,228` `this.FadeOut(...)`（作用在 ArgonMainCirclePiece），
//         旧版 `LegacyMainCirclePiece` 的命中淡出作用在圆的精灵上。三者都不是 `CirclePiece` 本身，所以淡入 transform 照样往下走，屏上 alpha = 淡入 × 判定后的淡出。
//   压暗：`DrawableOsuHitObject.cs:116-120` `applyDim`：`FadeColour(195,195,195)`，`InitialLifetimeOffset − MISS_WINDOW`（= preempt − 400）之后 100 ms `FadeColour(White)`；
//         颜色过渡在线性 RGB 里插值（framework `Interpolation.cs:249-281`）。作用对象：`DrawableHitCircle.cs:36`（CirclePiece，不含 ApproachCircle）、
//         `DrawableSlider.cs:44-50`（TailCircle、repeatContainer、Body；头自己压暗，tick、球、跟随圈不在里面）。
//         尾与折返是 DHO：`DrawableOsuHitObject.cs:86-90` 挂在它们的 `ApplyCustomUpdateState` 上，`DrawableHitObject.cs:491` 在绝对序列之外调用，
//         所以它们判定那一刻又被压暗一次（从判定时刻起算 preempt − 400 后再 100 ms 变白）；滑条自己判定（`DrawableSlider` 在 EndTime 判）时
//         重跑 `UpdateInitialTransforms` 的 `applyDim(piece)`，加在更早时刻的颜色 transform 把它之后的同属性 transform 全删掉（framework `TargetGroupingTransformTracker.cs:242-253`），回到白。
//   approach：`DrawableHitCircle.cs:190` `ApproachCircle.FadeTo(0.9f, …)`，颜色 = accent（`DefaultApproachCircle.cs:39`），`ScaleTo(1)`；
//         `DefaultApproachCircle.cs:24-26`：在撞上命中圈时消失，而不是盖到边框上。
//   滑条整体淡出：`DrawableSlider.cs:365` `this.FadeOut(240)`，滑条头是它的孩子。
//
// 线性 RGB 插值的手算（GAMMA 2.4）：lin(195/255) = ((0.76471 + 0.055) / 1.055)^2.4 = 0.54575；
//   一半：sRGB((0.54575 + 1) / 2 = 0.772875) = 1.055 × 0.772875^(1/2.4) − 0.055 = 0.89261 → × 255 = 227.6 → 228 = 0xE4。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import { getSkinTextureSync } from './skinTextureBridge.ts'
import type { OsuCircleReading, OsuFeedbackSnapshot, OsuSliderReading } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720

function mapOf(difficulty: { ar: number; od: number }, objects: string[]): string {
  return `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:${difficulty.od}
ApproachRate:${difficulty.ar}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${objects.join('\n')}
`
}

/** AR10：preempt 450、TimeFadeIn 400，圆在 1000 出现于 550。OD5：Meh 窗 150，Miss 窗 400。 */
const MAP_AR10 = mapOf({ ar: 10, od: 5 }, ['100,100,1000,5,0,0:0:0:0:'])
/** AR10、OD0：Meh 窗 200（`OsuHitWindows` 的 Meh 200/150/100），在 805 按下是 −195 ms 的 Meh。 */
const MAP_AR10_OD0 = mapOf({ ar: 10, od: 0 }, ['100,100,1000,5,0,0:0:0:0:'])
/** AR5：preempt 1200，圆在 2000 出现于 800；压暗从 1600（= 2000 − 400）起 100 ms 变白。 */
const MAP_AR5 = mapOf({ ar: 5, od: 5 }, ['100,100,2000,5,0,0:0:0:0:'])
/** AR5 滑条：头 (200,200) @ 2000，长 200，两段（一次折返），每段 200 / (100 × 1.4 / 500) = 714.29 ms：折返在 2714.29，结束于 3428.57。tick 在 2500、3000 附近（一拍一个）。 */
const MAP_AR5_SLIDER_TWO = mapOf({ ar: 5, od: 5 }, ['200,200,2000,6,0,L|400:200,2,200'])
/** AR5 单段滑条：结束于 2714.29。 */
const MAP_AR5_SLIDER = mapOf({ ar: 5, od: 5 }, ['200,200,2000,6,0,L|400:200,1,200'])
/** 短滑条：长 30，30 / 0.28 = 107.14 ms，头 @ 1000、结束于 1107.14（AR5）。 */
const MAP_SHORT_SLIDER = mapOf({ ar: 5, od: 5 }, ['200,200,1000,6,0,L|230:200,1,30'])

const CIRCLE_SKIN = { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }

async function setup(t: TestContext, mapText: string, legacySkin = false): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset; stage: Container }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (legacySkin) {
    await applyImportedSkin(new LegacySkinLayer({ files: new Map(Object.entries(CIRCLE_SKIN)), ini: null, comboColours: null }), 'note-fade-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapText, { onWarning: () => {} }))
  return { renderer, ruleset, stage }
}

function feedback(): OsuFeedbackSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return read()
}

function circleAt(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number, index = 0): OsuCircleReading {
  renderer.render(ruleset, tMs)
  const c = feedback().circles.find((x) => x.index === index)
  assert.ok(c, `${tMs} ms 时圆 ${index} 应在场`)
  return c
}

function sliderAt(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): OsuSliderReading {
  renderer.render(ruleset, tMs)
  const s = feedback().sliders[0]
  assert.ok(s, `${tMs} ms 时滑条应在场`)
  return s
}

function near(actual: number, expected: number, label: string, tolerance = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

function hex(n: number): string {
  return '0x' + n.toString(16).padStart(6, '0')
}

function tintIs(actual: number, expected: number, label: string): void {
  assert.equal(hex(actual), hex(expected), label)
}

/** 0xRRGGBB 逐通道乘灰度 g/255（Pixi 的 tint 相乘；四舍五入到 8 位）。 */
function times(rgb: number, grey: number): number {
  const ch = (shift: number): number => Math.round((((rgb >> shift) & 0xff) * grey) / 255)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

/** 逐帧推进（5 ms 一步），被动判定落在推进到的那一帧。 */
function advanceThrough(ruleset: OsuRuleset, fromMs: number, endMs: number): void {
  for (let t = fromMs; t <= endMs; t += 5) ruleset.advance(t)
}

// ---------------------------------------------------------------------------------------------
// 1. 早判定不丢淡入进度
// ---------------------------------------------------------------------------------------------

for (const legacy of [false, true]) {
  const label = legacy ? '旧版' : 'Argon'
  test(`早 miss（${label}，AR10，t − 300）：判定后第一帧 alpha = 淡入 150/400 = 0.375，之后 淡入 × miss 淡出 一路往下`, async (t) => {
    const { renderer, ruleset } = await setup(t, MAP_AR10, legacy)
    ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 700 })
    assert.equal(ruleset.circleStates[0]!.result, HitResult.Miss, '−300 ms 的按下在 Miss 窗里')
    near(circleAt(renderer, ruleset, 700).alpha, 0.375, '700：0.375 × 1')
    // 720：淡入 170/400 = 0.425，miss 1 − 20/100 = 0.8 → 0.34。
    near(circleAt(renderer, ruleset, 720).alpha, 0.34, '720：0.425 × 0.8')
    // 760：淡入 210/400 = 0.525，miss 0.4 → 0.21。
    near(circleAt(renderer, ruleset, 760).alpha, 0.21, '760：0.525 × 0.4')
  })

  test(`早命中（${label}，AR10、OD0，t − 195 的 Meh）：判定那一帧 alpha = 淡入 255/400 = 0.6375，不跳到 1`, async (t) => {
    const { renderer, ruleset } = await setup(t, MAP_AR10_OD0, legacy)
    ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 805 })
    assert.equal(ruleset.circleStates[0]!.result, HitResult.Meh)
    near(circleAt(renderer, ruleset, 805).alpha, 0.6375, '805：淡入 0.6375 × 命中淡出 1')
  })
}

// ---------------------------------------------------------------------------------------------
// 2. 出场压暗（applyDim）
// ---------------------------------------------------------------------------------------------

test('压暗（Argon 圆）：出场是 (195,195,195)，1600 起 100 ms 在线性 RGB 里变白；approach 圈不压暗', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5)
  const early = circleAt(renderer, ruleset, 1000)
  tintIs(early.dimTint, 0xc3c3c3, '1000：195')
  tintIs(early.approachTint, early.accentTint, 'approach 圈只有强调色，不乘压暗')
  tintIs(circleAt(renderer, ruleset, 1600).dimTint, 0xc3c3c3, '1600：变白刚开始')
  tintIs(circleAt(renderer, ruleset, 1650).dimTint, 0xe4e4e4, '1650：一半（线性 RGB）= 228')
  tintIs(circleAt(renderer, ruleset, 1700).dimTint, 0xffffff, '1700：白')
  tintIs(circleAt(renderer, ruleset, 1900).dimTint, 0xffffff, '1900：白')
})

test('压暗（旧版圆）：圆体 = 连击色 × 195，overlay 与数字 = 195；approach 圈仍是连击色', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5, true)
  const early = circleAt(renderer, ruleset, 1000)
  tintIs(early.dimTint, 0xc3c3c3, 'overlay 195')
  tintIs(early.legacy!.bodyTint, times(early.accentTint, 195), '圆体 = 连击色 × 195/255')
  tintIs(early.legacy!.numberTint, 0xc3c3c3, '数字 195')
  tintIs(early.approachTint, early.accentTint, 'approach 不压暗')
  const late = circleAt(renderer, ruleset, 1700)
  tintIs(late.dimTint, 0xffffff, '1700 白')
  tintIs(late.legacy!.bodyTint, late.accentTint, '1700 圆体 = 连击色')
})

test('压暗（Argon 滑条）：身体、折返压暗，tick 不压暗；头自己压暗（同圆）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5_SLIDER_TWO)
  // 1500：tick（2500，自己的 preempt = 500 + 600 = 1100，1400 出现）与折返（2714，`sliderEndCircleAppearMs`）都已出现。
  const s = sliderAt(renderer, ruleset, 1500)
  tintIs(s.bodyDimTint, 0xc3c3c3, '身体 195')
  assert.ok(s.arrows.length > 0, '折返箭头在场')
  tintIs(s.arrows[0]!.dimTint, 0xc3c3c3, '折返 195')
  assert.ok(s.ticks.length > 0, 'tick 在场')
  tintIs(s.ticks[0]!.tint, s.bodyTint, 'tick 只有强调色，不乘压暗')
  tintIs(feedback().circles.find((c) => c.sliderHead)!.dimTint, 0xc3c3c3, '头 195')
  tintIs(sliderAt(renderer, ruleset, 1650).bodyDimTint, 0xe4e4e4, '1650 身体一半')
  tintIs(sliderAt(renderer, ruleset, 1700).bodyDimTint, 0xffffff, '1700 身体白')
})

test('压暗（折返在自己判定那一刻重新压暗，滑条判定后回到白）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5_SLIDER_TWO)
  // 不按：头在 2150 之后被动 miss，折返在 2714.29 到期即判（没在跟踪 → miss），miss 淡出 min(300, 714) = 300 ms。
  advanceThrough(ruleset, 0, 2800)
  const repeat = ruleset.sliderStates[0]!.nested.find((n) => n.kind === 'repeat')!
  assert.ok(repeat.judged && repeat.judgedAtMs !== null, '折返已判')
  const judgedAt = repeat.judgedAtMs
  const s = sliderAt(renderer, ruleset, judgedAt + 50)
  const arrow = s.arrows.find((a) => a.repeatIndex === 0)
  assert.ok(arrow, '折返箭头还在淡出')
  // 重新压暗：判定时刻起 1200 − 400 = 800 ms 都是 195。
  tintIs(arrow.dimTint, 0xc3c3c3, '判定后 50 ms：195')
  tintIs(s.bodyDimTint, 0xffffff, '身体不受折返判定影响')
})

test('压暗（旧版尾）：出场 195；尾判定（结束前 36 ms）到滑条判定（结束）之间又是 195，之后白', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5_SLIDER, true)
  tintIs(sliderAt(renderer, ruleset, 1500).tailDimTint, 0xc3c3c3, '1500：尾 195')
  tintIs(sliderAt(renderer, ruleset, 1900).tailDimTint, 0xffffff, '1900：尾白')
  // 跟着球走（每 5 ms 一个 move，x = 200 + 200 × (t − 2000) / 714.29），尾在跟踪中于 2714.29 − 36 = 2678.29 判（`SliderEventGenerator.TAIL_LENIENCY`）。
  // 漏接的尾在 EndTime 才判、与滑条同一帧，没有重新压暗的窗口，所以这里要跟住。
  advanceThrough(ruleset, 0, 1995)
  ruleset.applyInput({ kind: 'down', x: 200, y: 200, timeMs: 2000 })
  for (let ms = 2000; ms <= 2700; ms += 5) {
    ruleset.applyInput({ kind: 'move', x: 200 + (200 * (ms - 2000)) / (200 / 0.28), y: 200, timeMs: ms })
    ruleset.advance(ms)
  }
  const tail = ruleset.sliderStates[0]!.nested.find((n) => n.kind === 'tail')!
  assert.ok(tail.judged && tail.result === HitResult.SliderTailHit, '尾已判且命中')
  const mid = sliderAt(renderer, ruleset, 2705)
  assert.ok(mid.tailVisible, '尾在场（命中后 240 ms 淡出）')
  tintIs(mid.tailDimTint, 0xc3c3c3, '2705：尾判定后、滑条判定前，195')
  for (let ms = 2705; ms <= 2730; ms += 5) ruleset.advance(ms)
  const after = sliderAt(renderer, ruleset, 2730)
  assert.ok(after.tailVisible, '尾还在淡出')
  tintIs(after.tailDimTint, 0xffffff, '2730：滑条已判，回到白')
})

// ---------------------------------------------------------------------------------------------
// 3. approach 圈：贴图白、只在渲染层乘一次 0.9；收缩到 1 时环的内缘正好落在命中圈外缘
// ---------------------------------------------------------------------------------------------

test('approach（Argon）：满 alpha 0.9；尺寸按贴图几何，缩放到 1 时环的内缘 = 命中圈外缘', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_AR5)
  // 内置贴图：画布 144 单位（环内缘半径 64、环宽 4.855、外缘 68.855，再留 3 单位透明边，2 × ceil(71.855) = 144），一个单位 = 命中圈直径 / 128。
  // 2000（scale 1）：精灵宽 = 直径 × 144/128，环内缘直径 = 精灵宽 × 128/144 = 直径。
  const atHit = circleAt(renderer, ruleset, 2000)
  near(atHit.approachWidthPx, atHit.diameterPx * (144 / 128), '2000：宽 = 直径 × 144/128')
  // 800（出现，scale 4）。
  near(circleAt(renderer, ruleset, 800).approachWidthPx, circleAt(renderer, ruleset, 800).diameterPx * 4 * (144 / 128), '800：scale 4')
  // 淡入 min(2 × TimeFadeIn 400, preempt 1200) = 800 ms，800 + 800 = 1600 时走完，alpha 0.9。
  near(circleAt(renderer, ruleset, 1600).approachAlpha, 0.9, '1600：0.9')
})

test('Argon 边框：贴图四周留了透明边（画布 134），精灵边长 = 外径 × 134/128，屏上外径（环的外缘）仍是命中圈直径', async (t) => {
  const { renderer, ruleset, stage } = await setup(t, MAP_AR5)
  const c = circleAt(renderer, ruleset, 1500)
  const border = getSkinTextureSync('argon-circle-border')
  const sprites: Sprite[] = []
  const walk = (node: Container): void => {
    for (const child of node.children) {
      if (child instanceof Sprite && child.texture === border && child.visible) sprites.push(child)
      if (child instanceof Container) walk(child)
    }
  }
  walk(stage)
  assert.equal(sprites.length, 1, '一个在场的边框精灵')
  // 贴图里环的外缘半径 64、画布半边 67 ⇒ 屏上外径 = 精灵边长 × 128/134。
  near(sprites[0]!.width, c.diameterPx * (134 / 128), '精灵边长 = 直径 × 134/128')
  near(sprites[0]!.width * (128 / 134), c.diameterPx, '屏上外径 = 直径（不变）')
  near(c.borderWidthPx, c.diameterPx, '读数是外径')
})

// ---------------------------------------------------------------------------------------------
// 4. 旧版滑条头乘滑条整体淡出
// ---------------------------------------------------------------------------------------------

test('旧版滑条头：命中后的 240 ms 淡出再乘滑条结束后的 240 ms 淡出', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SHORT_SLIDER, true)
  ruleset.applyInput({ kind: 'down', x: 200, y: 200, timeMs: 1000 })
  advanceThrough(ruleset, 1000, 1150)
  // 1150：头命中淡出 1 − 150/240 = 0.375；滑条 1107.14 结束，1 − 42.857/240 = 0.82143；乘积 0.30804。
  const head = circleAt(renderer, ruleset, 1150)
  assert.ok(head.sliderHead)
  near(head.alpha, 0.375 * (1 - (1150 - 1000 - 30 / 0.28) / 240), '1150：0.375 × 0.82143', 1e-3)
})
