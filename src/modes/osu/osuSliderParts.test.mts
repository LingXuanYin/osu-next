// 17f：osu 滑条各部件（tick、折返箭头、滑条尾、滑条球）的出现 / 命中 / 漏接时间线与朝向（纯函数，不碰 Pixi）。
//
// 期望值是手算的字面数（式子写在注释里，来自官方源码，不 import 被测模块的常数来算）。
// 出处（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/`）：
//   tick `Objects/SliderTick.cs:18-32`、`Objects/Drawables/DrawableSliderTick.cs:56-87`；
//   折返 / 尾的出现 `Objects/SliderEndCircle.cs:24-39`、`Objects/Drawables/DrawableOsuHitObject.cs:155-174`（`ApplyRepeatFadeIn`）、
//        `DrawableSliderRepeat.cs:84-120`、`DrawableSliderTail.cs:86-112`；
//   折返箭头 `Skinning/Argon/ArgonReverseArrow.cs:72-102`；朝向 `DrawableSliderRepeat.cs:122-170`；
//   滑条球 `Skinning/Argon/ArgonSliderBall.cs:77-95`、方向 `Objects/Drawables/DrawableSliderBall.cs:58-76`；
//   缓动 `osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`（Out：t(2−t)；OutQuint：(t−1)^5+1；OutElasticHalf：见 `:130`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  argonBallAlphaAt,
  argonBallAngleDeg,
  argonBallArrowScaleAt,
  argonSliderPathColourAt,
  repeatArrowAngleRad,
  repeatArrowPoseInto,
  sliderEndCircleAppearMs,
  sliderTailPieceAlpha,
  sliderTickAppearMs,
  sliderTickPoseInto,
  type RepeatArrowPose,
  type SliderTickPose,
} from './osuSliderParts.ts'

function near(actual: number, expected: number, eps = 1e-9, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message ?? ''} 实际 ${actual}，期望 ${expected}（容差 ${eps}）`)
}

// ---------------------------------------------------------------------------------------------
// tick
// ---------------------------------------------------------------------------------------------

test('tick 的出现时刻 = StartTime − (StartTime − SpanStartTime) / 2 − offset：首段 offset = 0.66 × 滑条 TimePreempt，其后各段 200', () => {
  // 滑条起点 10000、每段 500、两段、P = 1200。首段 tick（10250）：125 + 792 = 917 → 9333。
  near(sliderTickAppearMs(10250, 10000, 500, 2, 1200), 10250 - 917, 1e-3)
  // 第二段 tick（10750，段起点 10500）：125 + 200 = 325 → 10425；不随 P 变。
  assert.equal(sliderTickAppearMs(10750, 10000, 500, 2, 1200), 10425)
  assert.equal(sliderTickAppearMs(10750, 10000, 500, 2, 600), 10425)
})

test('tick 出现：淡入 150 ms（线性）、缩放自 0.5 经 600 ms OutElasticHalf 到 1', () => {
  const p: SliderTickPose = { alpha: 0, scale: 0 }
  sliderTickPoseInto(p, 9000, 9333, null, false)
  assert.equal(p.alpha, 0, '出现之前不画')
  sliderTickPoseInto(p, 9333, 9333, null, false)
  near(p.alpha, 0, 1e-12)
  near(p.scale, 0.5, 1e-12)
  sliderTickPoseInto(p, 9333 + 75, 9333, null, false)
  near(p.alpha, 0.5, 1e-12)
  // OutElasticHalf(0.5) = 2^-5 × sin((0.25 − 0.075) × 2π/0.3) + 1 − 2^-10 × sin(0.425 × 2π/0.3) × 0.5 = 0.984130859375 → 0.5 + 0.5 × 0.984130859375。
  sliderTickPoseInto(p, 9333 + 300, 9333, null, false)
  near(p.alpha, 1, 1e-12)
  near(p.scale, 0.9920654296875, 1e-9)
  sliderTickPoseInto(p, 9333 + 600, 9333, null, false)
  near(p.scale, 1, 1e-9)
  sliderTickPoseInto(p, 9333 + 2000, 9333, null, false)
  near(p.scale, 1, 1e-9)
})

test('tick 命中：150 ms OutQuint 淡出，并从命中时刻的缩放值放大到 1.5 倍（150 ms Out）', () => {
  const p: SliderTickPose = { alpha: 0, scale: 0 }
  // 出现 9333，命中在 +300（淡入已完成，缩放 0.9920654296875）。
  const hit = 9333 + 300
  sliderTickPoseInto(p, hit, 9333, hit, true)
  near(p.alpha, 1, 1e-12)
  near(p.scale, 0.9920654296875, 1e-9)
  // +75 ms：OutQuint(0.5) = 0.96875 → alpha 0.03125；Out(0.5) = 0.75 → 0.9920654296875 × (1 + 0.5 × 0.75) = 1.3640899658203125。
  sliderTickPoseInto(p, hit + 75, 9333, hit, true)
  near(p.alpha, 0.03125, 1e-12)
  near(p.scale, 1.3640899658203125, 1e-9)
  sliderTickPoseInto(p, hit + 150, 9333, hit, true)
  near(p.alpha, 0, 1e-12)
  near(p.scale, 1.5 * 0.9920654296875, 1e-9)
})

test('tick 漏接：只做 150 ms OutQuint 淡出，不放大', () => {
  const p: SliderTickPose = { alpha: 0, scale: 0 }
  const miss = 9333 + 700 // 弹出（600 ms）已走完，缩放 1
  sliderTickPoseInto(p, miss + 75, 9333, miss, false)
  near(p.alpha, 0.03125, 1e-12)
  near(p.scale, 1, 1e-9)
  sliderTickPoseInto(p, miss + 150, 9333, miss, false)
  near(p.alpha, 0, 1e-12)
})

// ---------------------------------------------------------------------------------------------
// 折返与滑条尾的出现
// ---------------------------------------------------------------------------------------------

test('折返 / 尾的出现：第一个随滑条出现（起点 − P），其后的在同端前一个物件被判定时出现（StartTime − 2 × 一段时长）', () => {
  // 三段滑条（一段 500 ms，起点 10000，P = 1200）：折返 0（10500）、折返 1（11000）、尾（RepeatIndex 2，11500）。
  assert.equal(sliderEndCircleAppearMs(0, 10500, 10000, 1200, 500), 8800, '第一个折返随滑条出现：10000 − 1200')
  assert.equal(sliderEndCircleAppearMs(1, 11000, 10000, 1200, 500), 10000, '第二个折返在 10000 出现')
  assert.equal(sliderEndCircleAppearMs(2, 11500, 10000, 1200, 500), 10500, '尾在 10500 出现')
  // 单段滑条的尾（RepeatIndex 0，StartTime = 终点 10500）与滑条同时出现。
  assert.equal(sliderEndCircleAppearMs(0, 10500, 10000, 1200, 500), 8800)
})

const ARROW_BASE = { appearMs: 8800, repeatIndex: 0, spanDurationMs: 500, sliderPreemptMs: 1200, snakingIn: true, judgedAtMs: null as number | null, hit: false }

function arrowAt(t: number, o: Partial<typeof ARROW_BASE> = {}): RepeatArrowPose {
  const out: RepeatArrowPose = { alpha: 0, scale: 1, mainScale: 1, edgeX: 0 }
  repeatArrowPoseInto(out, t, { ...ARROW_BASE, ...o })
  return out
}

test('箭头淡入：第一个折返 150 ms，滑条蛇形生长开启时先延后 P / 3；后面的折返 min(一段时长, 150) ms', () => {
  // 第一个折返：出现 8800，延后 1200 / 3 = 400，淡入 150。
  near(arrowAt(8800).alpha, 0, 1e-12)
  near(arrowAt(9199).alpha, 0, 1e-12)
  near(arrowAt(9200 + 75).alpha, 0.5, 1e-12)
  near(arrowAt(9200 + 150).alpha, 1, 1e-12)
  // 没开蛇形生长：不延后。
  near(arrowAt(8800 + 75, { snakingIn: false }).alpha, 0.5, 1e-12)
  // 后面的折返：不延后（RepeatIndex > 0），淡入 min(500, 150) = 150；一段只有 100 ms 时淡入 100。
  near(arrowAt(10000 + 75, { appearMs: 10000, repeatIndex: 1 }).alpha, 0.5, 1e-12)
  near(arrowAt(10000 + 50, { appearMs: 10000, repeatIndex: 1, spanDurationMs: 100 }).alpha, 0.5, 1e-12)
  near(arrowAt(10000 + 100, { appearMs: 10000, repeatIndex: 1, spanDurationMs: 100 }).alpha, 1, 1e-12)
})

test('箭头待命循环：周期 300 ms，相位 0 在出现时刻；35 ms 处缩放 1.3、边饰位移 −12；285 ms 起回到约 1 与约 0', () => {
  const at = (phase: number): RepeatArrowPose => arrowAt(8800 + phase)
  near(at(0).mainScale, 1, 1e-12)
  near(at(0).edgeX, 0, 1e-12)
  // 17.5 ms：Out(0.5) = 0.75 → 缩放 1 + 0.3 × 0.75 = 1.225，位移 −12 × 0.75 = −9。
  near(at(17.5).mainScale, 1.225, 1e-12)
  near(at(17.5).edgeX, -9, 1e-12)
  near(at(35).mainScale, 1.3, 1e-12)
  near(at(35).edgeX, -12, 1e-12)
  // 160 ms：第二段 (160 − 35) / 250 = 0.5 → Out = 0.75 → 1.3 − 0.3 × 0.75 = 1.075，位移 −12 + 12 × 0.75 = −3。
  near(at(160).mainScale, 1.075, 1e-12)
  near(at(160).edgeX, -3, 1e-12)
  near(at(285).mainScale, 1, 1e-12)
  near(at(285).edgeX, 0, 1e-12)
  // 官方 ValueAt 不夹取：285–300 之间 Out 缓动略微外推，缩放偏差 < 0.002、位移偏差 < 0.05。
  assert.ok(Math.abs(at(299).mainScale - 1) < 0.002 && Math.abs(at(299).edgeX) < 0.05)
  // 一周之后相位回到 0。
  near(at(300 + 17.5).mainScale, 1.225, 1e-9)
  near(at(900 + 35).edgeX, -12, 1e-9)
  assert.equal(at(100).scale, 1, '待命时整个箭头的缩放是 1')
})

test('折返命中：整个箭头 1 → 1.5，历时 min(300, 一段时长) ms，Out 缓动；循环不再进行', () => {
  const judged = 9600 + 17.5 // 命中那一刻处在循环的 17.5 ms 处
  const before = arrowAt(judged - 1, { judgedAtMs: judged, hit: true })
  assert.equal(before.scale, 1, '判定之前不放大')
  // 150 ms：Out(0.5) = 0.75 → 1 + 0.5 × 0.75 = 1.375；300 ms：1.5。
  const mid = arrowAt(judged + 150, { judgedAtMs: judged, hit: true })
  near(mid.scale, 1.375, 1e-12)
  const end = arrowAt(judged + 300, { judgedAtMs: judged, hit: true })
  near(end.scale, 1.5, 1e-12)
  // 不再循环：循环量停在命中那一刻的值，之后随时间不变。
  const frozen = arrowAt(judged + 1, { judgedAtMs: judged, hit: true })
  near(arrowAt(judged + 100, { judgedAtMs: judged, hit: true }).mainScale, frozen.mainScale, 1e-12)
  near(arrowAt(judged + 100, { judgedAtMs: judged, hit: true }).edgeX, frozen.edgeX, 1e-12)
  // 一段只有 100 ms：历时 100 ms。
  near(arrowAt(judged + 50, { judgedAtMs: judged, hit: true, spanDurationMs: 100 }).scale, 1.375, 1e-12)
  near(arrowAt(judged + 100, { judgedAtMs: judged, hit: true, spanDurationMs: 100 }).scale, 1.5, 1e-12)
})

test('折返命中 / 漏接的淡出：命中 min(300, 一段时长) ms Out，漏接同样历时线性', () => {
  const judged = 9700
  // 命中 150 ms：1 − Out(0.5) = 0.25；漏接 150 ms：1 − 0.5 = 0.5。
  near(arrowAt(judged + 150, { judgedAtMs: judged, hit: true }).alpha, 0.25, 1e-12)
  near(arrowAt(judged + 150, { judgedAtMs: judged, hit: false }).alpha, 0.5, 1e-12)
  near(arrowAt(judged + 300, { judgedAtMs: judged, hit: true }).alpha, 0, 1e-12)
  // 一段 100 ms：历时 100。
  near(arrowAt(judged + 50, { judgedAtMs: judged, hit: false, spanDurationMs: 100 }).alpha, 0.5, 1e-12)
  // 漏接不放大。
  assert.equal(arrowAt(judged + 150, { judgedAtMs: judged, hit: false }).scale, 1)
})

test('滑条尾的圆片（导入皮肤）：漏接 100 ms 线性淡出，命中 800 ms 后消失；第一个尾的淡入延后 P / 3', () => {
  const o = { appearMs: 8800, fadeInMs: 400, delayMs: 0, judgedAtMs: null as number | null, hit: false }
  near(sliderTailPieceAlpha(8800, o), 0, 1e-12)
  near(sliderTailPieceAlpha(9000, o), 0.5, 1e-12)
  near(sliderTailPieceAlpha(9200, o), 1, 1e-12)
  near(sliderTailPieceAlpha(8800 + 200, { ...o, delayMs: 400 }), 0, 1e-12, '延后 400 ms 才开始淡入')
  near(sliderTailPieceAlpha(8800 + 600, { ...o, delayMs: 400 }), 0.5, 1e-12)
  // 后面的尾没有淡入（fadeInMs 0）：出现即全显。
  near(sliderTailPieceAlpha(10500, { ...o, appearMs: 10500, fadeInMs: 0 }), 1, 1e-12)
  // 漏接：100 ms 线性淡出。
  near(sliderTailPieceAlpha(11550, { ...o, appearMs: 10500, fadeInMs: 0, judgedAtMs: 11500, hit: false }), 0.5, 1e-12)
  near(sliderTailPieceAlpha(11600, { ...o, appearMs: 10500, fadeInMs: 0, judgedAtMs: 11500, hit: false }), 0, 1e-12)
  // 命中：800 ms 内保持，之后消失。
  near(sliderTailPieceAlpha(12299, { ...o, appearMs: 10500, fadeInMs: 0, judgedAtMs: 11500, hit: true }), 1, 1e-12)
  near(sliderTailPieceAlpha(12300, { ...o, appearMs: 10500, fadeInMs: 0, judgedAtMs: 11500, hit: true }), 0, 1e-12)
})

test('滑条尾的圆片：打击动画关时命中后 60 ms Out 淡出，取代 800 ms 后瞬间消失（#10 A4，e643ee3 `DrawableSliderTail.cs:108-117`）', () => {
  const o = { appearMs: 10500, fadeInMs: 0, delayMs: 0, judgedAtMs: 11500 as number | null, hit: true, hitAnimations: false }
  // Easing.Out 是 OutQuad：t = 0.5 时进度 0.75，alpha = 0.25。
  near(sliderTailPieceAlpha(11499, o), 1, 1e-12)
  near(sliderTailPieceAlpha(11500, o), 1, 1e-12)
  near(sliderTailPieceAlpha(11530, o), 0.25, 1e-12)
  near(sliderTailPieceAlpha(11560, o), 0, 1e-12)
  near(sliderTailPieceAlpha(12000, o), 0, 1e-12)
  // 开：保持原来的 800 ms。
  near(sliderTailPieceAlpha(11530, { ...o, hitAnimations: true }), 1, 1e-12)
  near(sliderTailPieceAlpha(12300, { ...o, hitAnimations: true }), 0, 1e-12)
  // 不写字段 = 开（老调用方不变）。
  near(sliderTailPieceAlpha(11530, { appearMs: 10500, fadeInMs: 0, delayMs: 0, judgedAtMs: 11500, hit: true }), 1, 1e-12)
  // 漏接不受开关影响：100 ms 线性。
  near(sliderTailPieceAlpha(11550, { ...o, hit: false }), 0.5, 1e-12)
})

// ---------------------------------------------------------------------------------------------
// 折返箭头的朝向（`DrawableSliderRepeat.cs:122-170`）
// ---------------------------------------------------------------------------------------------

test('折返箭头朝向：偶数序号在滑条尾端、指向路径内侧（沿路径倒回去）；奇数序号在头端、指向沿路径正向', () => {
  const line = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
  ]
  near(repeatArrowAngleRad(line, 0)!, Math.PI, 1e-12, '序号 0：在 (100, 0)，指向 (50, 0)，即 −x')
  near(repeatArrowAngleRad(line, 1)!, 0, 1e-12, '序号 1：在 (0, 0)，指向 (50, 0)，即 +x')
  near(repeatArrowAngleRad(line, 2)!, Math.PI, 1e-12, '序号 2 又回到尾端')
  // 竖直向下的滑条：尾端箭头向上（−y），头端箭头向下（+y）。
  const down = [
    { x: 10, y: 0 },
    { x: 10, y: 80 },
  ]
  near(repeatArrowAngleRad(down, 0)!, -Math.PI / 2, 1e-12)
  near(repeatArrowAngleRad(down, 1)!, Math.PI / 2, 1e-12)
})

test('折返箭头朝向：环形滑条（起点终点重合）跳过与折返点重合的点，取第一个不重合的相邻点；起点处重复的点同样跳过', () => {
  const loop = [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 50, y: 50 },
    { x: 0, y: 50 },
    { x: 0, y: 0 },
  ]
  near(repeatArrowAngleRad(loop, 0)!, Math.PI / 2, 1e-12, '尾端 (0, 0)：倒着数第一个不重合的是 (0, 50)，指向 +y')
  near(repeatArrowAngleRad(loop, 1)!, 0, 1e-12, '头端 (0, 0)：正着数第一个不重合的是 (50, 0)，指向 +x')
  const dup = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]
  near(repeatArrowAngleRad(dup, 1)!, 0, 1e-12)
  assert.equal(repeatArrowAngleRad([{ x: 1, y: 1 }], 0), null, '不足两个点：不改朝向')
})

// ---------------------------------------------------------------------------------------------
// 滑条球
// ---------------------------------------------------------------------------------------------

test('滑条球：开始时刻起 200 ms OutQuint 淡入；结束判定时刻起 50 ms OutQuint 淡出', () => {
  assert.equal(argonBallAlphaAt(4999, 5000, 7000), 0)
  near(argonBallAlphaAt(5000, 5000, 7000), 0, 1e-12)
  // 100 ms：OutQuint(0.5) = 0.96875。
  near(argonBallAlphaAt(5100, 5000, 7000), 0.96875, 1e-12)
  near(argonBallAlphaAt(5200, 5000, 7000), 1, 1e-12)
  near(argonBallAlphaAt(6999, 5000, 7000), 1, 1e-12)
  // 结束后 25 ms：1 − 0.96875 = 0.03125；50 ms 全透明。
  near(argonBallAlphaAt(7025, 5000, 7000), 0.03125, 1e-12)
  near(argonBallAlphaAt(7050, 5000, 7000), 0, 1e-12)
})

test('滑条球方向箭头缩放：开始时刻从 0 经 200 ms OutElasticHalf 到默认值；结束后 200 ms OutQuint 缩到 0.9', () => {
  assert.equal(argonBallArrowScaleAt(4999, 5000, 7000), 0)
  near(argonBallArrowScaleAt(5000, 5000, 7000), 0, 1e-12)
  // OutElasticHalf(0.5) = 0.984130859375。
  near(argonBallArrowScaleAt(5100, 5000, 7000), 0.984130859375, 1e-9)
  near(argonBallArrowScaleAt(5200, 5000, 7000), 1, 1e-9)
  near(argonBallArrowScaleAt(7000, 5000, 7000), 1, 1e-9)
  near(argonBallArrowScaleAt(7100, 5000, 7000), 0.903125, 1e-12, '1 − 0.1 × OutQuint(0.5)')
  near(argonBallArrowScaleAt(7200, 5000, 7000), 0.9, 1e-12)
})

test('滑条球方向：旋转 = −90 − atan2(back.x − front.x, back.y − front.y)（度）；两点距离 < 0.01 时保持上一次的角度', () => {
  // 向右走：diff = back − front = (−1, 0)；atan2(−1, 0) = −90° → −90 + 90 = 0（图标朝右）。
  near(argonBallAngleDeg(1, 0, 0, 0, 123), 0, 1e-9)
  // 向下走（y 向下）：diff = (0, −1)；atan2(0, −1) = 180° → −90 − 180 = −270（即顺时针 90°，朝下）。
  near(argonBallAngleDeg(0, 1, 0, 0, 123), -270, 1e-9)
  // 向左：diff = (1, 0)；atan2(1, 0) = 90° → −180。
  near(argonBallAngleDeg(-1, 0, 0, 0, 123), -180, 1e-9)
  // 向上：diff = (0, 1)；atan2(0, 1) = 0° → −90。
  near(argonBallAngleDeg(0, -1, 0, 0, 123), -90, 1e-9)
  assert.equal(argonBallAngleDeg(0.004, 0.004, 0, 0, 77), 77, '距离 √(2) × 0.004 < 0.01：保持上一次')
})

// ---------------------------------------------------------------------------------------------
// 滑条体的配色
// ---------------------------------------------------------------------------------------------

test('滑条体路径取色（`ArgonSliderBody.DrawableSliderPath.ColourAt`）：最外 0.2 是连击色边框、不透明；里面是 Darken(4)（各色道 ÷ 5），不透明度 0.98', () => {
  // 边框占比 = BorderSize × BORDER_PORTION = GRADIENT_THICKNESS / path_radius（`ArgonSliderBody.cs:26-29`）
  //   = (128 × 2 / 58 × 2.5) / ((128 − 128 × 2 / 58 × 4) / 2) = 11.0345 / 55.1724 = 0.2。
  // 内部色：AccentColour（不透明度 BodyAlpha 0.98，`OsuArgonSkinTransformer.cs:57`）.Darken(4) = ÷ 5，alpha 不变。
  const at = argonSliderPathColourAt({ r: 255, g: 128, b: 64 })
  const near4 = (actual: readonly number[], want: readonly number[], label: string): void =>
    want.forEach((w, k) => assert.ok(Math.abs(actual[k]! - w) < 1e-6, `${label} 通道 ${k}：期望 ${w}，实际 ${actual[k]}`))
  near4(at(0), [1, 128 / 255, 64 / 255, 1], '最外缘')
  near4(at(0.199), [1, 128 / 255, 64 / 255, 1], '边框内缘')
  near4(at(0.201), [51 / 255, 25.6 / 255, 12.8 / 255, 0.98], '内部外缘')
  near4(at(1), [51 / 255, 25.6 / 255, 12.8 / 255, 0.98], '中心线')
})
