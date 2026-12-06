// 17c 段 A：光标层纯函数的单测（cursorVisuals.ts）。
//
// 期望值照官方源码（pinned-b11b274d / pinned-framework-2026.629.0）独立抄写在本文件里，每条注明 file:line，
// 手算过程写在用例注释里，不从实现反推。缓动的中间值不调用被测模块的 applyEasing，而是在下面把官方公式
// 逐字抄成测试内的函数再算（照 src/replay/failIndicator.test.mts:25-27 的写法）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGON_TRAIL_INTERVAL_MULTIPLIER,
  TRAIL_PART_LIFETIME_MS,
  cursorBlockedFlashTintAt,
  cursorContractScaleAt,
  cursorExpandScaleAt,
  cursorPopInAt,
  cursorPopOutAt,
  cursorRippleAt,
  legacyCursorRippleAt,
  cursorScaleFor,
  cursorScaleForCircleSize,
  gameplayCursorVisible,
  playfieldBorderGeometry,
  playfieldBorderTransitionAt,
  trailIntervalPx,
  trailPartAlpha,
} from './cursorVisuals.ts'

// ---- 官方公式（测试内独立抄写，不依赖被测模块） ----

/** DefaultEasingFunction.cs:50-52：`time * (2 - time)`，Easing.Out（序号 1）与 Easing.OutQuad（序号 4）同式。 */
const outQuad = (t: number): number => t * (2 - t)
/** DefaultEasingFunction.cs:84-85：`--time * time * time * time * time + 1`。 */
const outQuint = (t: number): number => (t - 1) ** 5 + 1
/** DefaultEasingFunction.cs:13（elastic_const）、:14（elastic_const2）、:24（elastic_offset_half）、:129-130。 */
const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const ELASTIC_OFFSET_HALF = 2 ** -10 * Math.sin((0.5 - ELASTIC_CONST2) * ELASTIC_CONST)
const outElasticHalf = (t: number): number =>
  2 ** (-10 * t) * Math.sin((0.5 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_HALF * t

function assertApprox(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

function rippleOf(elapsedMs: number, cursorScale: number) {
  const pose = cursorRippleAt(elapsedMs, cursorScale)
  assert.ok(pose !== null, `${elapsedMs} ms 处应仍有涟漪，实际为 null`)
  return pose
}

// ---- 光标缩放（OsuCursor.cs:103-114、:133-134） ----

// 官方 latest-20261126 OsuCursor.cs:133：GetScaleForCircleSize = 1.8f × CalculateScaleFromCircleSize(cs)（无 fudge）
// = 1.8 × (1 − 0.7 × (cs − 5) / 5) / 2 = 0.9 × (1 − 0.14 × (cs − 5))。float32 往返，容差 1e-6。
const CS_EPS = 1e-6

test('GetScaleForCircleSize：CS 5 时为 0.9', () => {
  assertApprox(cursorScaleForCircleSize(5), 0.9, 'CS 5', CS_EPS)
})

test('GetScaleForCircleSize：CS 7 时为 0.9 × (1 − 0.28) = 0.648', () => {
  assertApprox(cursorScaleForCircleSize(7), 0.648, 'CS 7', CS_EPS)
})

test('GetScaleForCircleSize：CS 4 时为 0.9 × 1.14 = 1.026', () => {
  assertApprox(cursorScaleForCircleSize(4), 1.026, 'CS 4', CS_EPS)
})

test('GetScaleForCircleSize：CS 10 时为 0.9 × 0.3 = 0.27；CS 0 时为 0.9 × 1.7 = 1.53（两端）', () => {
  assertApprox(cursorScaleForCircleSize(10), 0.27, 'CS 10', CS_EPS)
  assertApprox(cursorScaleForCircleSize(0), 1.53, 'CS 0', CS_EPS)
})

test('光标缩放：自动尺寸关时只乘用户尺寸与 mod 缩放，谱面 CS 不参与', () => {
  assertApprox(cursorScaleFor({ userScale: 1.5, modScaleAdjust: 0.8, autoSize: false, circleSize: 7 }), 1.2, '关闭自动尺寸')
})

test('光标缩放：自动尺寸开、CS 7、用户尺寸 1、mod 1 时为 0.648', () => {
  assertApprox(cursorScaleFor({ userScale: 1, modScaleAdjust: 1, autoSize: true, circleSize: 7 }), 0.648, '自动尺寸 CS 7', CS_EPS)
})

test('光标缩放：自动尺寸开但没有谱面（CS 为 null，对应官方 state == null）时不乘 CS 因子', () => {
  assertApprox(cursorScaleFor({ userScale: 1, modScaleAdjust: 1, autoSize: true, circleSize: null }), 1, '无谱面')
})

test('光标缩放：三个因子相乘，用户 2、mod 0.5、自动尺寸开、CS 5 时为 2 × 0.5 × 0.9 = 0.9', () => {
  assertApprox(cursorScaleFor({ userScale: 2, modScaleAdjust: 0.5, autoSize: true, circleSize: 5 }), 0.9, '三因子', CS_EPS)
})

// ---- 按下放大与松开收回（SkinnableCursor.cs:11-23） ----

test('按下放大：t = 0 时为 1，t = 400 ms 时为 1.2，之前为 1、之后保持 1.2', () => {
  assertApprox(cursorExpandScaleAt(0), 1, '放大起点')
  assertApprox(cursorExpandScaleAt(400), 1.2, '放大终点（400 ms）')
  assertApprox(cursorExpandScaleAt(-5), 1, '起点之前')
  assertApprox(cursorExpandScaleAt(600), 1.2, '终点之后')
})

test('按下放大：OutElasticHalf 中间值，t = 200 ms 为 1 + 0.2 × E(0.5) = 1.196826171875', () => {
  // E(0.5) = 2^-5 · sin((0.25 − 0.075) · C) + 1 − h · 0.5，sin(7π/6) = −1/2，h = 2^-10 · 1/2
  //        = −0.015625 + 1 − 0.000244140625 = 0.984130859375
  assertApprox(outElasticHalf(0.5), 0.984130859375, '官方公式 E(0.5) 手算')
  assertApprox(cursorExpandScaleAt(200), 1 + 0.2 * outElasticHalf(0.5), 'OutElasticHalf 中间值')
  assertApprox(cursorExpandScaleAt(200), 1.196826171875, 'OutElasticHalf 中间值（手算写死）')
})

test('按下放大：OutElasticHalf 在 t = 100 ms 时越过 1.2（有超出，是官方行为）', () => {
  // E(0.25) = 2^-2.5 · sin(π/3) + 1 − h · 0.25 ≈ 1.152971，1 + 0.2 × 1.152971 ≈ 1.230594
  assertApprox(cursorExpandScaleAt(100), 1 + 0.2 * outElasticHalf(0.25), 'OutElasticHalf t=0.25')
  assert.ok(cursorExpandScaleAt(100) > 1.2, '弹性曲线应超过终值 1.2')
})

test('松开收回：起点是调用方传入的当前值，OutQuad 400 ms 收回到 1', () => {
  assertApprox(cursorContractScaleAt(0, 1.2), 1.2, '收回起点（1.2）')
  assertApprox(cursorContractScaleAt(400, 1.2), 1, '收回终点（400 ms）')
  assertApprox(cursorContractScaleAt(-1, 1.2), 1.2, '起点之前')
  assertApprox(cursorContractScaleAt(500, 0.6), 1, '终点之后')
})

test('松开收回：中间值 t = 200 ms 时 from + (1 − from) × outQuad(0.5)', () => {
  // outQuad(0.5) = 0.5 × 1.5 = 0.75
  assertApprox(cursorContractScaleAt(200, 1.2), 1.2 + (1 - 1.2) * outQuad(0.5), '从 1.2 收回')
  assertApprox(cursorContractScaleAt(200, 1.2), 1.05, '从 1.2 收回（手算写死）')
  assertApprox(cursorContractScaleAt(200, 0.6), 0.9, '从 0.6 收回（手算写死）')
  assertApprox(cursorContractScaleAt(100, 0.6), 0.6 + 0.4 * outQuad(0.25), '从 0.6、t = 0.25')
})

// ---- 叠层盖住与移开（OsuCursorContainer.cs:129-139） ----

test('淡入：透明度 300 ms、缩放 400 ms，均为 OutQuint，起点由调用方传入', () => {
  const from = { alpha: 0.05, scale: 0.8 }
  const start = cursorPopInAt(0, from)
  assertApprox(start.alpha, 0.05, '淡入起点透明度')
  assertApprox(start.scale, 0.8, '淡入起点缩放')
  // t = 150 ms：透明度 t = 0.5，缩放 t = 0.375
  // alpha = 0.05 + 0.95 × 0.96875 = 0.9703125；scale = 0.8 + 0.2 × 0.904632568359375
  const mid = cursorPopInAt(150, from)
  assertApprox(mid.alpha, from.alpha + (1 - from.alpha) * outQuint(150 / 300), '淡入中间透明度')
  assertApprox(mid.alpha, 0.9703125, '淡入中间透明度（手算写死）')
  assertApprox(mid.scale, from.scale + (1 - from.scale) * outQuint(150 / 400), '淡入中间缩放')
  assertApprox(mid.scale, 0.980926513671875, '淡入中间缩放（手算写死）')
  // 透明度在 300 ms 到 1，缩放在 400 ms 到 1；300 ms 时缩放尚未到 1
  const at300 = cursorPopInAt(300, from)
  assertApprox(at300.alpha, 1, '300 ms 时透明度到 1')
  assertApprox(at300.scale, 0.9998046875, '300 ms 时缩放未到 1（outQuint(0.75) 手算）')
  const at400 = cursorPopInAt(400, from)
  assertApprox(at400.scale, 1, '400 ms 时缩放到 1')
  assertApprox(cursorPopInAt(900, from).alpha, 1, '之后保持 1')
})

test('淡出：透明度到 0.05、缩放到 0.8，均为 450 ms OutQuint，起点由调用方传入', () => {
  const from = { alpha: 1, scale: 1 }
  const start = cursorPopOutAt(0, from)
  assertApprox(start.alpha, 1, '淡出起点透明度')
  assertApprox(start.scale, 1, '淡出起点缩放')
  // t = 225 ms：t = 0.5，outQuint(0.5) = 0.96875
  // alpha = 1 + (0.05 − 1) × 0.96875 = 0.0796875；scale = 1 + (0.8 − 1) × 0.96875 = 0.80625
  const mid = cursorPopOutAt(225, from)
  assertApprox(mid.alpha, 0.0796875, '淡出中间透明度（手算写死）')
  assertApprox(mid.scale, 0.80625, '淡出中间缩放（手算写死）')
  const end = cursorPopOutAt(450, from)
  assertApprox(end.alpha, 0.05, '450 ms 时透明度 0.05')
  assertApprox(end.scale, 0.8, '450 ms 时缩放 0.8')
  // 起点不是 1 时同样收到终值
  const endFromHalf = cursorPopOutAt(450, { alpha: 0.5, scale: 0.9 })
  assertApprox(endFromHalf.alpha, 0.05, '从 0.5 出发，450 ms 时透明度 0.05')
  assertApprox(endFromHalf.scale, 0.8, '从 0.9 出发，450 ms 时缩放 0.8')
})

// ---- 涟漪（CursorRippleVisualiser.cs:78-90、:102-106；OBJECT_DIMENSIONS = 128，OsuHitObject.cs:22、:27） ----

test('涟漪：t = 0、光标缩放 1 时直径 12.8、透明度 0.1（票面锚点）', () => {
  // 直径 = 128 × 1 × (0.1 + 0.9 × outQuad(0)) = 12.8；透明度 = 0.1 × (1 − 0)
  const pose = rippleOf(0, 1)
  assertApprox(pose.diameterPx, 12.8, '涟漪起始直径')
  assertApprox(pose.alpha, 0.1, '涟漪起始透明度')
})

test('涟漪：t = 350 ms、光标缩放 1 时直径 99.2、透明度 0.05', () => {
  // ripple.ScaleTo(1, 700, Easing.Out)：Easing.Out 与 outQuad 同式，outQuad(0.5) = 0.75
  // 比例 = 0.1 + 0.9 × 0.75 = 0.775；直径 = 128 × 0.775 = 99.2；透明度 = 0.1 × (1 − 0.5) = 0.05
  const pose = rippleOf(350, 1)
  assertApprox(pose.diameterPx, 99.2, '中间直径')
  assertApprox(pose.alpha, 0.05, '中间透明度（FadeOutFromOne 线性）')
})

test('涟漪：直径随光标缩放线性变化，t = 350 ms、缩放 0.58 时为 128 × 0.58 × 0.775 = 57.536', () => {
  assertApprox(rippleOf(350, 0.58).diameterPx, 57.536, '光标缩放 0.58')
})

test('涟漪：t = 175 ms、缩放 1 时直径 63.2、透明度 0.075', () => {
  // outQuad(0.25) = 0.4375，比例 = 0.1 + 0.9 × 0.4375 = 0.49375，直径 = 63.2；透明度 = 0.1 × 0.75
  const pose = rippleOf(175, 1)
  assertApprox(pose.diameterPx, 63.2, 't = 175 ms 直径')
  assertApprox(pose.alpha, 0.075, 't = 175 ms 透明度')
})

test('涟漪：到 700 ms 返回 null，之后也是 null；699 ms 仍有极小透明度', () => {
  assert.equal(cursorRippleAt(700, 1), null, '700 ms 为 null')
  assert.equal(cursorRippleAt(1000, 1), null, '1000 ms 为 null')
  const almost = rippleOf(699, 1)
  assertApprox(almost.alpha, 0.1 * (1 - 699 / 700), '699 ms 透明度')
  assert.ok(almost.alpha > 0 && almost.alpha < 0.001, '699 ms 时透明度应接近 0')
})

test('皮肤涟漪（48r）：t = 0 时 80 × 40 的图、光标缩放 2 → 16 × 8，透明度 1（不乘内置环的 0.1）；350 ms 缩放 0.775、透明度 0.5；700 ms 起为 null', () => {
  const start = legacyCursorRippleAt(0, 2, 80, 40)
  assert.ok(start !== null)
  assertApprox(start.widthPx, 80 * 2 * 0.1, '起始宽')
  assertApprox(start.heightPx, 40 * 2 * 0.1, '起始高')
  assertApprox(start.alpha, 1, '起始透明度')
  // 350 ms：t = 0.5，OutQuad(0.5) = 0.75 → 缩放 0.1 + 0.9 × 0.75 = 0.775。
  const half = legacyCursorRippleAt(350, 2, 80, 40)
  assert.ok(half !== null)
  assertApprox(half.widthPx, 80 * 2 * 0.775, '350 ms 宽')
  assertApprox(half.alpha, 0.5, '350 ms 透明度')
  assert.equal(legacyCursorRippleAt(700, 2, 80, 40), null)
})

// ---- 拖尾一片的透明度（推断曲线，票面裁定 H；ArgonCursorTrail.cs:16、:26；CursorTrail.cs:129） ----

test('拖尾透明度：片龄 0 时为 0.8，片龄 150 ms 时为 0.05（票面锚点）', () => {
  // 0.8 × (1 − 0)^4 = 0.8；0.8 × (1 − 0.5)^4 = 0.8 × 0.0625 = 0.05
  assertApprox(trailPartAlpha(0), 0.8, '片龄 0')
  assertApprox(trailPartAlpha(150), 0.05, '片龄 150')
})

test('拖尾透明度：片龄 75 ms 时为 0.8 × 0.75^4 = 0.253125；225 ms 时为 0.8 × 0.25^4 = 0.003125', () => {
  assertApprox(trailPartAlpha(75), 0.253125, '片龄 75')
  assertApprox(trailPartAlpha(225), 0.003125, '片龄 225')
})

test('拖尾透明度：片龄达到 300 ms 时为 0，之后也为 0；片龄 299 ms 时仍为正', () => {
  assert.equal(TRAIL_PART_LIFETIME_MS, 300, 'FadeDuration 300（CursorTrail.cs:129）')
  assert.equal(trailPartAlpha(300), 0, '片龄 300')
  assert.equal(trailPartAlpha(500), 0, '片龄 500')
  assert.ok(trailPartAlpha(299) > 0, '片龄 299 应仍为正')
})

// ---- 拖尾间距（CursorTrail.cs:201；ArgonCursorTrail.cs:14） ----

test('拖尾间距：Argon 的 IntervalMultiplier 为 0.4（ArgonCursorTrail.cs:14）', () => {
  assert.equal(ARGON_TRAIL_INTERVAL_MULTIPLIER, 0.4)
})

test('拖尾间距：贴图显示宽 40、光标缩放 1、Argon 乘数时为 40 / 2.5 × 0.4 = 6.4', () => {
  assertApprox(trailIntervalPx(40, 1, ARGON_TRAIL_INTERVAL_MULTIPLIER), 6.4, '间距 6.4')
})

test('拖尾间距：光标缩放 0.58 时为 40 × 0.58 / 2.5 × 0.4 = 3.712', () => {
  assertApprox(trailIntervalPx(40, 0.58, ARGON_TRAIL_INTERVAL_MULTIPLIER), 3.712, '缩放后间距')
})

test('拖尾间距：贴图显示宽 6.25、缩放 1、Argon 乘数时恰为 1（便于整数位置测试）；乘数 1 时为 2.5', () => {
  assertApprox(trailIntervalPx(6.25, 1, ARGON_TRAIL_INTERVAL_MULTIPLIER), 1, '间距 1')
  assertApprox(trailIntervalPx(6.25, 1, 1), 2.5, '默认乘数 1（CursorTrail.cs:165）')
})

// ---- 边框几何（PlayfieldBorder.cs:24-27；OsuPlayfield.cs:170-172；LegacyRulesetExtensions.cs:46-58） ----
// 官方 `OBJECT_RADIUS * -CalculateScaleFromCircleSize(CS, true)` 全程是 float（OBJECT_RADIUS 是 const float，
// MarginPadding 是 float）。期望值按 float32 逐步舍入手算（Python struct 'f' 独立核过）：
//   s = f(f(f(1 − f(0.7f × f((CS − 5) / 5))) / 2) × 1.00041f)，r = f(64 × s)。
// 51 R1 / P1-41 之前本仓按 double 算（CS 5 → 32.01312），与 float 差 < 4e-6 px。

test('边框几何：CS 5 时外扩约 32.013，矩形为 [−r, 512 + r] × [−r, 384 + r]', () => {
  // s = f(0.5 × 1.00041f) = 0.5002049803733826；r = f(64 × s) = 32.013118743896484
  const g = playfieldBorderGeometry('none', 5)
  assertApprox(g.outsetPx, 32.013118743896484, '外扩量 r')
  assertApprox(g.rect.x, -32.013118743896484, '矩形左')
  assertApprox(g.rect.y, -32.013118743896484, '矩形上')
  assertApprox(g.rect.width, 576.026237487793, '矩形宽 512 + 2r')
  assertApprox(g.rect.height, 448.02623748779297, '矩形高 384 + 2r')
  assertApprox(g.thicknessPx, 2, '线宽（PlayfieldBorder.cs:27）')
})

test('边框几何：角落档（Corners）臂长为 0.05 × 矩形边长（PlayfieldBorder.cs:26、:105）', () => {
  const g = playfieldBorderGeometry('corners', 5)
  assertApprox(g.armLengthHPx, 28.80131187438965, '横臂 0.05 × 576.026237487793')
  assertApprox(g.armLengthVPx, 22.40131187438965, '竖臂 0.05 × 448.02623748779297')
})

test('边框几何：完整档（Full）臂长为 0.5 × 矩形边长（PlayfieldBorder.cs:112）', () => {
  const g = playfieldBorderGeometry('full', 5)
  assertApprox(g.armLengthHPx, 288.0131187438965, '横臂 0.5 × 576.026237487793')
  assertApprox(g.armLengthVPx, 224.01311874389648, '竖臂 0.5 × 448.02623748779297')
})

test('边框几何：无（None）档臂长为 0，外扩与矩形照算', () => {
  const g = playfieldBorderGeometry('none', 5)
  assert.equal(g.armLengthHPx, 0)
  assert.equal(g.armLengthVPx, 0)
  assertApprox(g.rect.width, 576.026237487793, '无档的矩形仍按 CS 外扩')
})

test('边框几何：CS 4 时 r = f(64 × f(f(1.14f / 2) × 1.00041f)) = 36.49495315551758', () => {
  // DifficultyRange(4) = (4 − 5) / 5 = −0.2；1 − 0.7f × (−0.2f) 在 float 上是 1.14f；s = 0.5702336430549622
  assertApprox(playfieldBorderGeometry('none', 4).outsetPx, 36.49495315551758, 'CS 4 外扩（手算写死）')
})

test('边框几何：CS 10 时 r = f(64 × f(0.15f × 1.00041f)) = 9.603936195373535', () => {
  assertApprox(playfieldBorderGeometry('none', 10).outsetPx, 9.603936195373535, 'CS 10 外扩')
})

test('边框几何：外扩量随 CS 变化，不是常数 32（M2 的反例）', () => {
  assert.ok(Math.abs(playfieldBorderGeometry('none', 10).outsetPx - 32) > 20, 'CS 10 与 32 相差很大')
  assert.ok(Math.abs(playfieldBorderGeometry('none', 5).outsetPx - 32) < 0.02, 'CS 5 与 32 只差 0.013')
  assert.notEqual(playfieldBorderGeometry('none', 5).outsetPx, 32, 'CS 5 不是精确的 32')
})

// ---- 样式切换的过渡（PlayfieldBorder.cs:24、:96-110、:143-155，500 ms，OutQuint） ----

test('样式过渡：无 → 角落，起点 0，500 ms 时透明度 1、臂长比例 0.05', () => {
  const from = { alpha: 0, armRatio: 0 }
  const start = playfieldBorderTransitionAt('corners', 0, from)
  assertApprox(start.alpha, 0, '起点透明度')
  assertApprox(start.armRatio, 0, '起点臂长比例')
  const mid = playfieldBorderTransitionAt('corners', 250, from)
  // t = 0.5，outQuint = 0.96875：alpha = 0.96875，armRatio = 0.05 × 0.96875 = 0.0484375
  assertApprox(mid.alpha, 0.96875, '中间透明度')
  assertApprox(mid.armRatio, 0.0484375, '中间臂长比例')
  const end = playfieldBorderTransitionAt('corners', 500, from)
  assertApprox(end.alpha, 1, '500 ms 透明度')
  assertApprox(end.armRatio, 0.05, '500 ms 臂长比例')
  assertApprox(playfieldBorderTransitionAt('corners', 900, from).armRatio, 0.05, '之后保持')
})

test('样式过渡：有 → 无，起点 alpha 1、臂长 0.5，250 ms 时各为 0.03125、0.015625，500 ms 时都为 0', () => {
  const from = { alpha: 1, armRatio: 0.5 }
  const mid = playfieldBorderTransitionAt('none', 250, from)
  assertApprox(mid.alpha, 0.03125, '中间透明度')
  assertApprox(mid.armRatio, 0.015625, '中间臂长比例')
  const end = playfieldBorderTransitionAt('none', 500, from)
  assert.equal(end.alpha, 0)
  assert.equal(end.armRatio, 0)
})

test('样式过渡：角落 → 完整，臂长比例 0.05 到 0.5，透明度保持 1', () => {
  const from = { alpha: 1, armRatio: 0.05 }
  const end = playfieldBorderTransitionAt('full', 500, from)
  assertApprox(end.alpha, 1, '透明度')
  assertApprox(end.armRatio, 0.5, '臂长比例')
})

// ---- 游玩光标的判定（GlobalCursorDisplay.cs:76-91；DrawableRuleset.cs:318-326、:390） ----
// 系统指针不再按游玩区判定：17e 起全站隐藏、由应用级菜单光标代替（`src/shell/cursorDisplay.ts` 等），原来的 `systemPointerHidden` 随之删除。
// `hovered` = 游玩区此刻是不是指针悬停处的光标提供者（暂停、恢复、失败等叠层盖住游玩区时不是，由 `cursorDisplay.isProviderHovered` 给出）。

test('游玩光标显示：回放时总显示，不论悬停与触屏（DrawableRuleset.cs:322-326，回放时光标直接 Show）', () => {
  assert.equal(gameplayCursorVisible({ replay: true, hovered: false, lastInputTouch: true, showDuringTouch: false }), true)
})

test('游玩光标显示：游玩区不是悬停的提供者时不显示（GlobalCursorDisplay.cs:76-91：叠层盖住时它不再是提供者）', () => {
  assert.equal(gameplayCursorVisible({ replay: false, hovered: false, lastInputTouch: false, showDuringTouch: true }), false)
  assert.equal(gameplayCursorVisible({ replay: false, hovered: false, lastInputTouch: true, showDuringTouch: true }), false)
})

test('游玩光标显示：最近一次输入来自触屏且「触屏时显示光标」关着时不显示，开着时显示', () => {
  assert.equal(gameplayCursorVisible({ replay: false, hovered: true, lastInputTouch: true, showDuringTouch: false }), false)
  assert.equal(gameplayCursorVisible({ replay: false, hovered: true, lastInputTouch: true, showDuringTouch: true }), true)
})

test('游玩光标显示：鼠标输入、游玩区是悬停的提供者时显示（触屏开关不影响鼠标）', () => {
  assert.equal(gameplayCursorVisible({ replay: false, hovered: true, lastInputTouch: false, showDuringTouch: false }), true)
})

// ---- 输入拦截的闪红（InputBlockingMod.cs:27、:98；Interpolation.cs:281-298 的颜色在线性空间插值） ----

/** 官方 `Colour4.ToSRGB` 的单通道（GAMMA 2.4），测试内独立抄写。 */
const linearToSrgb01 = (c: number): number => (c === 1 ? 1 : c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

test('拦截闪红：t = 0 为纯红 0xff0000，t >= 1000 ms 回到白（无着色）0xffffff；t 为负仍是红', () => {
  assert.equal(cursorBlockedFlashTintAt(0), 0xff0000)
  assert.equal(cursorBlockedFlashTintAt(-5), 0xff0000)
  assert.equal(cursorBlockedFlashTintAt(1000), 0xffffff)
  assert.equal(cursorBlockedFlashTintAt(5000), 0xffffff)
})

test('拦截闪红：红通道恒为 255，绿蓝通道 = ToSRGB(OutQuint(t / 1000))（线性空间插值；手算 100 ms：OutQuint(0.1) = 1 − 0.9^5 = 0.40951 → 171）', () => {
  const tint = cursorBlockedFlashTintAt(100)
  const eased = outQuint(100 / 1000)
  assertApprox(eased, 0.40951, 'OutQuint(0.1)', 1e-9)
  const expected = Math.round(linearToSrgb01(eased) * 255)
  assert.equal(expected, 171, '手算值')
  assert.equal((tint >> 16) & 0xff, 255, '红通道')
  assert.equal((tint >> 8) & 0xff, expected, '绿通道')
  assert.equal(tint & 0xff, expected, '蓝通道')
  const half = cursorBlockedFlashTintAt(500)
  assert.equal((half >> 8) & 0xff, Math.round(linearToSrgb01(0.96875) * 255), '500 ms：OutQuint(0.5) = 0.96875')
})
