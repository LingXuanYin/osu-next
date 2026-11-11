// 17f：内置滑条部件（Argon 的 tick 环、滑条球、折返箭头）与滑条共用时序（tick / 折返 / 尾的出现与判定过渡）接进真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 的接线。
//
// 数学在 `osuSliderParts.test.mts`（纯函数，期望值手算）；这里只证明渲染器把滑条状态正确地喂进去、又把结果读数写出来：
//   - 读数钩子 `window.__owOsuFeedback().sliders[]` 的 `ticks` / `arrows` / `argonBall`（渲染器这一帧真正写进节点的值，尺寸与位置是画布像素）；
//   - 嵌套物件的判定直接写在 `ruleset.sliderStates[0].nested[]` 上（同 `OsuPlayfieldRenderer.feedback.test.mts` 的做法）。
// 滑条体的配色与宽度、层序的像素叠放要读真实画布，在 `tests/17f-osu-argon-spinner.spec.ts`。
// 期望值是手算的字面数，式子写在注释里。出处（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/`）：
//   tick `Skinning/Argon/ArgonSliderScorePoint.cs:19-32`（外径 12、边框 3）、`Objects/Drawables/DrawableSliderTick.cs:75-92`；
//   滑条球 `Skinning/Argon/ArgonSliderBall.cs:19-45,77-95`；折返箭头 `Skinning/Argon/ArgonReverseArrow.cs:72-102`、`Objects/Drawables/DrawableSliderRepeat.cs:84-170`；
//   尾 `Objects/Drawables/DrawableSliderTail.cs:86-112`；出现时刻 `Objects/SliderEndCircle.cs:24-39`。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot, OsuSliderReading } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720

/** CS 5 的物件缩放：(1 − 0.7 × 0) / 2 × 1.00041 = 0.500205（`LegacyRulesetExtensions.cs:46-60`）。 */
const SCALE_CS5 = 0.5 * 1.00041

const MAP_HEAD = `osu file format v14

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
`

/** 1 段、长 200 的滑条（200,200 → 400,200），1000 ms 开始；速度 1.4 × 100 / 500 = 0.28 px/ms，一段 200 / 0.28 = 714.2857 ms，结束于 1714.2857；AR 5 → 滑条的 TimePreempt 1200。 */
const MAP_ONE = `${MAP_HEAD}200,200,1000,2,0,L|400:200,1,200\n`
/** 同上，2 段（折返一次）：一段 714.2857 ms，结束于 2428.5714。 */
const MAP_TWO = `${MAP_HEAD}200,200,1000,2,0,L|400:200,2,200\n`
/** 同上，3 段（折返两次）：结束于 3142.8571。 */
const MAP_THREE = `${MAP_HEAD}200,200,1000,2,0,L|400:200,3,200\n`

const SPAN = 200 / 0.28

async function setup(t: TestContext, map: string, skinFiles?: Record<string, Uint8Array>): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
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
  ruleset.loadBeatmap(parseBeatmap(map, { onWarning: () => {} }))
  return { renderer, ruleset }
}

function sliderAt(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): OsuSliderReading {
  renderer.render(ruleset, tMs)
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  const slider = read().sliders[0]
  assert.ok(slider, `t=${tMs} 滑条应当在场`)
  return slider
}

function near(actual: number, expected: number, eps: number, message: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：实际 ${actual}，期望 ${expected}（容差 ${eps}）`)
}

/** 物件缩放 × 画布比例：1 个「物件 osu!px」的画布像素数。 */
function unitPx(): number {
  return SCALE_CS5 * createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
}

test('tick（内置）：出现时刻、淡入、弹出缩放、外径 12 与边框 3 随物件缩放、连击色（ArgonSliderScorePoint）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_ONE)
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  near(tick.time, 1500, 1e-6, '前置：tick 在 1500（一段 714.29 ms，间隔 500 ms）')
  // 出现 = 1500 − [(1500 − 1000) / 2 + 0.66 × 1200] = 1500 − 1042 = 458（官方的 0.66 是 C# 的 `0.66f`，提升成 double 是 fround(0.66)）。
  const appear = 1500 - (250 + Math.fround(0.66) * 1200)
  const u = unitPx()
  const combo = currentSkin.getComboColour(s.comboIndex)

  assert.equal(sliderAt(renderer, ruleset, appear - 20).ticks.length, 0, '出现之前不画')
  let r = sliderAt(renderer, ruleset, appear + 75).ticks[0]!
  near(r.alpha, 0.5, 1e-6, '出现后 75 ms 淡入到一半')
  assert.equal(r.kind, 'argon')
  // 弹出 0.5 → 1：OutElasticHalf(0.125) 不是整数，这里取 300 ms（= 0.5 的进度）读：0.5 + 0.5 × 0.984130859375 = 0.9920654296875。
  r = sliderAt(renderer, ruleset, appear + 300).ticks[0]!
  near(r.alpha, 1, 1e-9, '淡入完成')
  near(r.scale, 0.9920654296875, 1e-9, '弹出缩放')
  near(r.outerDiameterPx, 12 * u * 0.9920654296875, 1e-4, '外径 = 12 × 物件缩放 × 弹出缩放')
  near(r.borderPx, 3 * u * 0.9920654296875, 1e-4, '边框 = 3 × 物件缩放 × 弹出缩放')
  assert.equal(r.tint, (combo.r << 16) | (combo.g << 8) | combo.b, '边框是连击色')
  r = sliderAt(renderer, ruleset, appear + 700).ticks[0]!
  near(r.scale, 1, 1e-9, '弹出走完')
  near(r.outerDiameterPx, 12 * u, 1e-4, '稳态外径')
  near(r.borderPx, 3 * u, 1e-4, '稳态边框')
  near(r.x, createOsuPlayfieldTransform(WIDTH, HEIGHT).toCanvas(tick.x, tick.y).x, 1e-6, 'tick 在嵌套物件的坐标上')

  // 命中（1500）：75 ms 后 alpha = 1 − OutQuint(0.5) = 0.03125，缩放 = 1 + 0.5 × Out(0.5) = 1.375；150 ms 后不再画。
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = 1500
  r = sliderAt(renderer, ruleset, 1575).ticks[0]!
  near(r.alpha, 0.03125, 1e-9, '命中后 75 ms 的 alpha')
  near(r.scale, 1.375, 1e-9, '命中后 75 ms 的缩放')
  near(r.outerDiameterPx, 12 * u * 1.375, 1e-4, '命中后 75 ms 的外径')
  assert.equal(sliderAt(renderer, ruleset, 1650).ticks.length, 0, '命中后 150 ms 不再画')

  // 漏接：只淡出，缩放保持 1。
  tick.result = HitResult.LargeTickMiss
  r = sliderAt(renderer, ruleset, 1575).ticks[0]!
  near(r.alpha, 0.03125, 1e-9, '漏接后 75 ms 的 alpha')
  near(r.scale, 1, 1e-9, '漏接不放大')
})

test('滑条球（内置）：直径 110.345 与边框 11.03 随物件缩放；开始时刻起 200 ms 淡入、箭头缩放 0 → 1；结束后 50 ms 淡出；朝向随前进方向（折返后掉头）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_TWO)
  const s = ruleset.sliderStates[0]!
  const u = unitPx()
  // 官方 `OUTER_GRADIENT_SIZE = 128 − 4 × (128 × 2 / 58) = 110.3448…`，`GRADIENT_THICKNESS = 2.5 × 128 × 2 / 58 = 11.0345…`。
  const outer = 128 - (4 * 128 * 2) / 58
  const thickness = (2.5 * 128 * 2) / 58

  assert.equal(sliderAt(renderer, ruleset, 999).argonBall, null, '开始之前没有球')
  let r = sliderAt(renderer, ruleset, 1100)
  assert.ok(r.argonBall, '开始后有 Argon 球')
  const ball = r.argonBall!
  // 物件缩放在节点单测里取 `s.radius / 64`，与手算的 0.500205 差 1e-7 量级，容差取 1e-4 个画布像素。
  near(ball.diameterPx, outer * u, 1e-4, '球直径')
  near(ball.borderPx, thickness * u, 1e-4, '球边框宽')
  // 100 ms：OutQuint(0.5) = 0.96875；方向箭头 OutElasticHalf(0.5) = 0.984130859375。
  near(ball.alpha, 0.96875, 1e-9, '开始后 100 ms 的 alpha')
  near(ball.arrowScale, 0.984130859375, 1e-9, '开始后 100 ms 的箭头缩放')
  // 第一段向右走：旋转 0；第二段向左走：旋转 −180（`−90 − atan2(back.x − front.x, back.y − front.y)`，向右 back − front = (−d, 0) → 0，向左 (+d, 0) → −180）。
  near(ball.rotationDeg, 0, 1e-9, '第一段朝右')
  r = sliderAt(renderer, ruleset, 1000 + SPAN + 300)
  near(r.argonBall!.rotationDeg, -180, 1e-9, '折返之后朝左')
  near(r.argonBall!.alpha, 1, 1e-12, '稳态 alpha')
  near(r.argonBall!.arrowScale, 1, 1e-9, '稳态箭头缩放')
  near(r.argonBall!.arrowWidthPx, 28.8 * u, 1e-4, '箭头宽 = 48 × 0.6')
  near(r.argonBall!.arrowHeightPx, 38.4 * u, 1e-4, '箭头高 = 48 × 0.8')

  // 结束后：25 ms 处 alpha = 1 − OutQuint(0.5) = 0.03125，箭头缩放 1 − 0.1 × OutQuint(25 / 200) = 1 − 0.1 × (1 − 0.875^5)；50 ms 后球消失。
  r = sliderAt(renderer, ruleset, s.endTime + 25)
  near(r.argonBall!.alpha, 0.03125, 1e-9, '结束后 25 ms 的 alpha')
  near(r.argonBall!.arrowScale, 1 - 0.1 * (1 - Math.pow(0.875, 5)), 1e-9, '结束后 25 ms 的箭头缩放')
  assert.equal(sliderAt(renderer, ruleset, s.endTime + 51).argonBall, null, '结束后 51 ms 球已消失')
})

test('折返箭头（内置）：位置在折返点、朝向（尾端的指向路径内侧）、淡入延后 P / 3、待命循环、命中放大与淡出', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_THREE)
  const s = ruleset.sliderStates[0]!
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const u = unitPx()
  const repeats = s.nested.filter((n) => n.kind === 'repeat')
  assert.equal(repeats.length, 2)
  // 第一个折返在 (400, 200)（尾端），第二个在 (200, 200)（头端）。出现：第一个 = 1000 − 1200 = −200；第二个 = StartTime − 2 × 一段 = (1000 + 2 × 714.2857) − 1428.5714 = 1000。
  const first = transform.toCanvas(repeats[0]!.x, repeats[0]!.y)

  // 滑条蛇形生长默认开启：第一个折返的箭头先延后 P / 3 = 400 再淡入 150 ms（−200 + 400 = 200 起）。
  let arrows = sliderAt(renderer, ruleset, 200 + 60).arrows
  assert.equal(arrows.length, 1, '只有第一个折返在场')
  let a = arrows[0]!
  assert.equal(a.kind, 'argon')
  assert.equal(a.repeatIndex, 0)
  near(a.alpha, 0.4, 1e-9, '淡入 60 / 150')
  near(a.x, first.x, 1e-6, '箭头在折返点')
  near(a.y, first.y, 1e-6, '箭头在折返点')
  // 偶数序号在尾端，指向路径内侧：路径向右走到 (400, 200)，箭头指向 −x，即 π。
  near(Math.abs(a.rotationRad), Math.PI, 1e-9, '尾端箭头指向路径内侧')
  // 待命循环：相位 = (t − 出现时刻) mod 300。t = 260 → 460 mod 300 = 160：缩放 1.3 − 0.3 × Out(0.5) = 1.075，边饰位移 −12 + 12 × 0.75 = −3。
  near(a.mainScale, 1.075, 1e-9, '循环主体缩放')
  near(a.edgeX, -3, 1e-9, '循环边饰位移')
  near(a.unitPx, u, 1e-6, '箭头随物件缩放')

  // 两个折返同时在场：t = 1100 时第一个已淡入（alpha 1），第二个（出现 1000）淡入 min(714, 150) = 150 ms，不延后：100 / 150。
  arrows = sliderAt(renderer, ruleset, 1100).arrows
  assert.equal(arrows.length, 2)
  const second = arrows.find((x) => x.repeatIndex === 1)!
  near(second.alpha, 100 / 150, 1e-9, '第二个折返 100 ms 淡入')
  near(second.x, transform.toCanvas(repeats[1]!.x, repeats[1]!.y).x, 1e-6, '第二个箭头在头端折返点')
  near(second.rotationRad, 0, 1e-9, '奇数序号在头端，指向沿路径正向（+x）')

  // 第一个折返在 1714.29 命中：150 ms 后整个箭头缩放 1 + 0.5 × Out(150 / 300) = 1.375，alpha = 1 − 0.75 = 0.25（`min(300, 一段)` 的 Out 淡出）。
  repeats[0]!.judged = true
  repeats[0]!.result = HitResult.LargeTickHit
  repeats[0]!.judgedAtMs = 1000 + SPAN
  a = sliderAt(renderer, ruleset, 1000 + SPAN + 150).arrows.find((x) => x.repeatIndex === 0)!
  near(a.scale, 1.375, 1e-9, '命中后 150 ms 的放大')
  near(a.alpha, 0.25, 1e-9, '命中后 150 ms 的 alpha')
  assert.equal(sliderAt(renderer, ruleset, 1000 + SPAN + 300).arrows.some((x) => x.repeatIndex === 0), false, '命中后 300 ms 淡完')
})

test('导入皮肤：折返箭头是贴图精灵，朝向同样按官方规则（尾端指向路径内侧）；尾的圆片按官方时序淡入、命中后在 800 ms 寿命内按 240 ms 的旧版命中变换淡出（39m）', async (t) => {
  const skin = {
    'hitcircle.png': pngOfSize(128, 128),
    'hitcircleoverlay.png': pngOfSize(128, 128),
    'sliderendcircle.png': pngOfSize(128, 128),
    'sliderendcircleoverlay.png': pngOfSize(128, 128),
    'reversearrow.png': pngOfSize(64, 64),
  }
  const { renderer, ruleset } = await setup(t, MAP_ONE, skin)
  const s = ruleset.sliderStates[0]!
  assert.equal(sliderAt(renderer, ruleset, 300).arrows.length, 0, '单段滑条没有折返箭头')
  // 尾：单段滑条的尾（RepeatIndex 0）随滑条出现（−200），圆片淡入 TimeFadeIn = 400 × min(1, 1200 / 450) = 400 ms，蛇形生长开启时先延后 P / 3 = 400 ms。
  // 读 t = 400：400 − (−200 + 400) = 200 → alpha 0.5。
  let r = sliderAt(renderer, ruleset, 400)
  assert.equal(r.tailVisible, true)
  near(r.tailAlpha, 0.5, 1e-9, '尾圆片淡入到一半')
  // 尾命中（判定时刻 1700）：滑条在 +800 ms 之内一直在场画着尾；39m 起尾圆片也走 `LegacyMainCirclePiece` 的命中变换（官方尾圆片就是它，没有数字）：
  // 从尾自己的判定时刻起 240 ms 线性淡出、放大到 1.4（Out）。手算 +120 ms：alpha 0.5、缩放 1 + 0.4 × Out(0.5) = 1 + 0.4 × 0.75 = 1.3；+240 ms 起 alpha 0。
  const tail = s.nested.find((n) => n.kind === 'tail')!
  tail.judged = true
  tail.result = HitResult.SliderTailHit
  tail.judgedAtMs = 1700
  r = sliderAt(renderer, ruleset, 1700 + 120)
  near(r.tailAlpha, 0.5, 1e-9, '命中后 120 ms 尾圆片淡出一半')
  near(r.tailScale, 1.3, 1e-9, '命中后 120 ms 尾圆片放大到 1.3')
  r = sliderAt(renderer, ruleset, 1700 + 799)
  assert.equal(r.tailVisible, true, '命中后 799 ms 滑条仍在场、尾圆片节点还在')
  near(r.tailAlpha, 0, 1e-9, '命中后 240 ms 起尾圆片已淡完')
  renderer.render(ruleset, 1700 + 801)
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback!
  assert.equal(read().sliders.length, 0, '命中后 801 ms 滑条回池')
})

test('滑条体（内置）：淡入 / 淡出时整体透明度交给滤镜（读数 = bodyAlpha），稳态不挂滤镜；导入皮肤从不挂', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_ONE)
  const s = ruleset.sliderStates[0]!
  // 淡入：progress = (t − (StartTime − TimePreempt)) / FadeIn；取一半处。
  const half = s.startTime - s.preemptMs + s.fadeInMs / 2
  let r = sliderAt(renderer, ruleset, half)
  near(r.bodyAlpha, 0.5, 1e-9, '淡入一半的 bodyAlpha')
  assert.ok(r.bodyFadeFilterAlpha !== null, '淡入中整体 alpha 走滤镜')
  near(r.bodyFadeFilterAlpha!, 0.5, 1e-9, '滤镜 alpha = bodyAlpha')
  r = sliderAt(renderer, ruleset, s.startTime + 10)
  assert.equal(r.bodyAlpha, 1)
  assert.equal(r.bodyFadeFilterAlpha, null, '稳态不挂滤镜')
  // 淡出：结束后线性 240 ms，120 ms 处一半。
  r = sliderAt(renderer, ruleset, s.endTime + 120)
  near(r.bodyAlpha, 0.5, 1e-9, '淡出一半的 bodyAlpha')
  near(r.bodyFadeFilterAlpha!, 0.5, 1e-9, '淡出时滤镜 alpha = bodyAlpha')
})

test('导入皮肤的滑条体：多带描边（阴影 / 边框 / 主体）用替换混合叠画，整体 alpha 走滤镜（39g；官方是一根管、整体乘 alpha，不是每带各自混合）', async (t) => {
  const skin = {
    'hitcircle.png': pngOfSize(128, 128),
    'hitcircleoverlay.png': pngOfSize(128, 128),
  }
  const { renderer, ruleset } = await setup(t, MAP_ONE, skin)
  const s = ruleset.sliderStates[0]!
  const r = sliderAt(renderer, ruleset, s.startTime - s.preemptMs + s.fadeInMs / 2)
  near(r.bodyAlpha, 0.5, 1e-9, '淡入一半的 bodyAlpha')
  near(r.bodyFadeFilterAlpha!, 0.5, 1e-9, '旧版滑条体恒挂滤镜，滤镜 alpha = bodyAlpha')
})

test('导入皮肤的折返箭头：贴图精灵，朝向与内置同一条规则', async (t) => {
  const skin = {
    'hitcircle.png': pngOfSize(128, 128),
    'hitcircleoverlay.png': pngOfSize(128, 128),
    'reversearrow.png': pngOfSize(64, 64),
  }
  const { renderer, ruleset } = await setup(t, MAP_TWO, skin)
  const a = sliderAt(renderer, ruleset, 800).arrows[0]!
  assert.equal(a.kind, 'legacy')
  assert.equal(a.repeatIndex, 0)
  near(Math.abs(a.rotationRad), Math.PI, 1e-9, '尾端折返的箭头指向路径内侧（旧实现指向外侧）')
})
