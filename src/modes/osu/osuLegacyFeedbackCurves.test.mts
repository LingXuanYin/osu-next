// 39m 单测：osuLegacyFeedbackCurves.ts 的纯曲线与规则。期望值全部从官方源码（pinned-b11b274d）手算后写成字面量，
// 不 import 被测模块的常数、不重写它的式子。每个用例的注释里写手算过程与官方 file:line。容差 1e-6。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import {
  compileLegacyFollowCircle,
  drawLegacyParticle,
  legacyAnimationFrameIndex,
  legacyFollowCircleAt,
  legacyFollowCircleTimelineMatches,
  legacyFrameLengthMs,
  legacyHitCircleAt,
  legacyJudgementNewMainScale,
  legacyJudgementOverlayAlpha,
  legacyJudgementOverlayScale,
  legacyKiaiFlashAlpha,
  legacyKiaiFlashAlphaAt,
  legacyKiaiFlashColour,
  legacyKiaiTint,
  legacySliderBallFrameLengthMs,
  writeLegacyJudgementOld,
  writeLegacyParticle,
  writeLegacyTickHit,
  type LegacyJudgementOldParams,
  type LegacyJudgementPieceState,
} from './osuLegacyFeedbackCurves.ts'

function near(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

// ---------------------------------------------------------------------------------------------
// 命中后变换：LegacyMainCirclePiece.cs:160-193
// ---------------------------------------------------------------------------------------------

test('命中后变换：圆与 overlay 240 ms 线性淡出、缩放 1 → 1.4（Out，t(2−t)）；120 ms 时 alpha 0.5、缩放 1 + 0.4 × 0.75 = 1.3', () => {
  const before = legacyHitCircleAt(1000, 2.0, 999)
  near(before.bodyAlpha, 1)
  near(before.bodyScale, 1)
  const start = legacyHitCircleAt(1000, 2.0, 1000)
  near(start.bodyAlpha, 1)
  near(start.bodyScale, 1)
  const mid = legacyHitCircleAt(1000, 2.0, 1120)
  near(mid.bodyAlpha, 0.5)
  near(mid.bodyScale, 1.3)
  const end = legacyHitCircleAt(1000, 2.0, 1240)
  near(end.bodyAlpha, 0)
  near(end.bodyScale, 1.4)
  near(legacyHitCircleAt(1000, 2.0, 5000).bodyScale, 1.4)
})

test('命中后数字：版本 > 1.0 只淡出 60 ms（240 / 4）不缩放；版本 ≤ 1.0 与圆一起 240 ms 淡出并放大到 1.4（:177-186）', () => {
  const v2 = legacyHitCircleAt(1000, 2.0, 1030)
  near(v2.numberAlpha, 0.5) // 30 / 60
  near(v2.numberScale, 1)
  near(legacyHitCircleAt(1000, 2.0, 1060).numberAlpha, 0)
  near(legacyHitCircleAt(1000, 2.0, 1200).numberScale, 1)
  // 2.7（没有 skin.ini 的皮肤官方取最新版）同属 > 1.0
  near(legacyHitCircleAt(1000, 2.7, 1030).numberAlpha, 0.5)
  const v1 = legacyHitCircleAt(1000, 1.0, 1120)
  near(v1.numberAlpha, 0.5)
  near(v1.numberScale, 1.3)
  // 皮肤链不答版本：null > 1.0m 为假，走旧版那一支
  const unknown = legacyHitCircleAt(1000, undefined, 1120)
  near(unknown.numberAlpha, 0.5)
  near(unknown.numberScale, 1.3)
})

test('打击动画关（#10 A4，e643ee3 `LegacyMainCirclePiece.cs:177-190`）：版本 > 1.0 的数字不再单独 60 ms 淡出，圆与旧版数字的其余行为不变', () => {
  // 开（缺省）：1030 时数字 alpha 0.5。关：数字这一层不动（整物件的 60 ms 淡出由渲染层乘上）。
  near(legacyHitCircleAt(1000, 2.0, 1030, true).numberAlpha, 0.5)
  near(legacyHitCircleAt(1000, 2.0, 1030, false).numberAlpha, 1)
  near(legacyHitCircleAt(1000, 2.0, 1060, false).numberAlpha, 1)
  near(legacyHitCircleAt(1000, 2.0, 1200, false).numberScale, 1)
  // 圆与 overlay 仍走 240 ms 线性淡出 + 放大到 1.4（那一段 e643ee3 没碰）。
  near(legacyHitCircleAt(1000, 2.0, 1120, false).bodyAlpha, 0.5)
  near(legacyHitCircleAt(1000, 2.0, 1240, false).bodyScale, 1.4)
  // 版本 <= 1.0（含不答版本）：数字本来就跟圆一起，开关不影响。
  near(legacyHitCircleAt(1000, 1.0, 1120, false).numberAlpha, 0.5)
  near(legacyHitCircleAt(1000, undefined, 1120, false).numberScale, 1.3)
})

// ---------------------------------------------------------------------------------------------
// kiai 闪：LegacyKiaiFlashingDrawable.cs:23-55
// ---------------------------------------------------------------------------------------------

test('kiai 闪：拍点处瞬时到 0.3（没有淡入与提前量），再 max(80, 拍长 − 80) ms OutSine 淡到 0', () => {
  const beat = { timeMs: 1000, beatLengthMs: 500, kiai: true }
  near(legacyKiaiFlashAlpha(999.999, beat, null), 0)
  near(legacyKiaiFlashAlpha(920, beat, null), 0) // 没有提前 80 ms 的淡入（Argon 才有）
  near(legacyKiaiFlashAlpha(1000, beat, null), 0.3)
  // 淡出长 420；中点 OutSine(0.5) = sin(π/4)：0.3 × (1 − 0.70710678) = 0.087867966
  near(legacyKiaiFlashAlpha(1210, beat, null), 0.087867966, 1e-8)
  near(legacyKiaiFlashAlpha(1420, beat, null), 0)
  near(legacyKiaiFlashAlpha(3000, beat, null), 0)
  // 拍长 100：淡出长 max(80, 20) = 80；中点 0.087867966
  near(legacyKiaiFlashAlpha(1040, { timeMs: 1000, beatLengthMs: 100, kiai: true }, null), 0.087867966, 1e-8)
  near(legacyKiaiFlashAlpha(1080, { timeMs: 1000, beatLengthMs: 100, kiai: true }, null), 0)
})

test('kiai 闪：最近一拍不在 kiai 时什么都不触发，前一个 kiai 拍的淡出照常走完；不在 kiai 的拍不闪', () => {
  const previous = { timeMs: 500, beatLengthMs: 500, kiai: true }
  const latestOff = { timeMs: 1000, beatLengthMs: 500, kiai: false }
  // 前一拍淡出长 420，到 920 结束；1000 时已是 0
  near(legacyKiaiFlashAlpha(710, latestOff, previous), 0.087867966, 1e-8)
  near(legacyKiaiFlashAlpha(1000, latestOff, previous), 0)
  near(legacyKiaiFlashAlpha(1000, latestOff, { ...previous, kiai: false }), 0)
  // 拍长 1000 的 kiai 拍（淡出 920）后接一个非 kiai 拍（拍点 1200，比如换了计时点）：前一拍的淡出不被切断
  const longPrevious = { timeMs: 0, beatLengthMs: 1000, kiai: true }
  near(legacyKiaiFlashAlpha(460, { timeMs: 300, beatLengthMs: 1000, kiai: false }, longPrevious), 0.087867966, 1e-8) // 460 / 920 = 0.5：OutSine(0.5) = sin(π/4)
})

test('kiai 闪：经谱面查最近一拍（提前量 0），kiai 关时为 0', () => {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(0, { kind: 'effect', time: 0, kiaiMode: true, scrollSpeed: 1 })
  near(legacyKiaiFlashAlphaAt(cp, 1000), 0.3)
  near(legacyKiaiFlashAlphaAt(cp, 1210), 0.087867966, 1e-8)
  // 995 落在拍点 500 的淡出之后（500 + 420 = 920 已走完），下一拍 1000 还没到：0
  near(legacyKiaiFlashAlphaAt(cp, 995), 0)
  const off = new ControlPointInfo()
  off.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  near(legacyKiaiFlashAlphaAt(off, 1000), 0)
})

test('kiai 色：add = max(25, 300 − R − G − B)，每通道 min(255, c + add)（LegacyMainCirclePiece.cs:137-144）', () => {
  // (255,128,0)：300 − 383 < 25 → add 25 → (255, 153, 25)（255 + 25 封顶 255）
  assert.deepEqual(legacyKiaiTint({ r: 255, g: 128, b: 0 }), { r: 255, g: 153, b: 25 })
  // (10,20,30)：300 − 60 = 240 → (250, 260→255, 270→255)
  assert.deepEqual(legacyKiaiTint({ r: 10, g: 20, b: 30 }), { r: 250, g: 255, b: 255 })
  // 黑：add 300 → 全 255
  assert.deepEqual(legacyKiaiTint({ r: 0, g: 0, b: 0 }), { r: 255, g: 255, b: 255 })
  // 屏上颜色 = 连击色 × kiai 色 / 255（父层 CircleSprite.Colour 是连击色，子层相乘）
  assert.deepEqual(legacyKiaiFlashColour({ r: 255, g: 128, b: 0 }), { r: 255, g: 77, b: 0 }) // 128 × 153 / 255 = 76.8
  assert.deepEqual(legacyKiaiFlashColour({ r: 10, g: 20, b: 30 }), { r: 10, g: 20, b: 30 })
})

// ---------------------------------------------------------------------------------------------
// 帧动画：LegacySkinExtensions.cs:22-56、:227-240；framework Animation.cs / AnimationClockComposite.cs
// ---------------------------------------------------------------------------------------------

test('帧长：AnimationFramerate > 0 时 1000 / 值，未声明或不大于 0 时 1000 / 帧数（:227-240）', () => {
  near(legacyFrameLengthMs(4, undefined), 250)
  near(legacyFrameLengthMs(4, '30'), 33.333333333, 1e-8)
  near(legacyFrameLengthMs(4, '0'), 250)
  near(legacyFrameLengthMs(4, '-5'), 250)
  near(legacyFrameLengthMs(4, 'abc'), 250)
  near(legacyFrameLengthMs(3, '10'), 100)
})

test('帧序号：从起点第 0 帧起，循环时 位置 % 总长，不循环时停在最后一帧；起点之前显示第 0 帧', () => {
  // 3 帧、每帧 100 ms，起点 1000
  assert.equal(legacyAnimationFrameIndex(1000, 1000, 3, 100, true), 0)
  assert.equal(legacyAnimationFrameIndex(1099.9, 1000, 3, 100, true), 0)
  assert.equal(legacyAnimationFrameIndex(1100, 1000, 3, 100, true), 1)
  assert.equal(legacyAnimationFrameIndex(1299, 1000, 3, 100, true), 2)
  assert.equal(legacyAnimationFrameIndex(1300, 1000, 3, 100, true), 0) // 总长 300，回到第 0 帧
  assert.equal(legacyAnimationFrameIndex(1750, 1000, 3, 100, true), 1) // 750 % 300 = 150
  assert.equal(legacyAnimationFrameIndex(500, 1000, 3, 100, true), 0)
  // 5 帧、每帧 1000/60 ms、不循环（判定贴图）：16.67 起第 1 帧，83.33 起第 5 帧即最后一帧，之后停住
  const frameMs = 1000 / 60
  assert.equal(legacyAnimationFrameIndex(0, 0, 5, frameMs, false), 0)
  assert.equal(legacyAnimationFrameIndex(frameMs + 0.1, 0, 5, frameMs, false), 1)
  assert.equal(legacyAnimationFrameIndex(4 * frameMs + 0.1, 0, 5, frameMs, false), 4)
  assert.equal(legacyAnimationFrameIndex(5000, 0, 5, frameMs, false), 4)
  // 单帧恒为 0
  assert.equal(legacyAnimationFrameIndex(12345, 0, 1, 100, true), 0)
})

// ---------------------------------------------------------------------------------------------
// 旧式判定：LegacyJudgementPieceOld.cs:38-101
// ---------------------------------------------------------------------------------------------

function oldAt(params: Partial<LegacyJudgementOldParams> & { result: HitResult }, dt: number): LegacyJudgementPieceState {
  const out: LegacyJudgementPieceState = { alpha: 0, scale: 1, offsetY: 0, rotationDeg: 0 }
  writeLegacyJudgementOld(out, { version: 2.0, rotationDeg: 0, multiFrame: false, forceTransforms: false, finalScale: 1, ...params }, dt)
  return out
}

test('旧式判定（非 miss）：透明度 120 ms 淡入、500 ms 起 600 ms 淡出；缩放 0.6 →（96 ms）1.1，停到 120，→（24 ms）0.9，跳到 0.95，→（24 ms）1', () => {
  const at = (dt: number) => oldAt({ result: HitResult.Great }, dt)
  // 透明度：FadeInFromZero(120)；Delay(500).FadeOut(600)
  near(at(0).alpha, 0)
  near(at(48).alpha, 0.4)
  near(at(120).alpha, 1)
  near(at(499).alpha, 1)
  near(at(800).alpha, 0.5)
  near(at(1100).alpha, 0)
  // 缩放：t = 0.8 → 96 ms 到 1.1；t = 1.0 → 120 ms；t = 1.2 → 144 ms 到 0.9；跳 0.95；t = 1.4 → 168 ms 到最终缩放
  near(at(0).scale, 0.6)
  near(at(48).scale, 0.85) // 0.6 + 0.5 × 0.5
  near(at(96).scale, 1.1)
  near(at(110).scale, 1.1) // 96..120 没有过渡，停在 1.1
  near(at(120).scale, 1.1)
  near(at(132).scale, 1.0) // 1.1 → 0.9 的中点
  near(at(143.999).scale, 0.9, 1e-3)
  near(at(144).scale, 0.95) // ScaleTo(0.95f) 瞬时
  near(at(156).scale, 0.975)
  near(at(168).scale, 1)
  near(at(900).scale, 1)
  // 没有位移也没有旋转
  near(at(300).offsetY, 0)
  near(at(300).rotationDeg, 0)
})

test('旧式判定（Miss）：缩放 1.6 → 1（100 ms In）；版本 > 1.0 时纵向 −5 再向下 80（1100 ms In）；旋转 0 → r（120 ms）→ 2r（再 980 ms In）', () => {
  const at = (dt: number, version = 2.0) => oldAt({ result: HitResult.Miss, version, rotationDeg: 4 }, dt)
  near(at(0).scale, 1.6)
  near(at(50).scale, 1.45) // 1.6 − 0.6 × In(0.5) = 1.6 − 0.6 × 0.25
  near(at(100).scale, 1)
  near(at(0).offsetY, -5)
  near(at(550).offsetY, 15) // −5 + 80 × 0.25
  near(at(1100).offsetY, 75)
  near(at(0).rotationDeg, 0)
  near(at(60).rotationDeg, 2)
  near(at(120).rotationDeg, 4)
  near(at(610).rotationDeg, 5) // 4 + 4 × In(490 / 980 = 0.5) = 4 + 4 × 0.25
  near(at(1100).rotationDeg, 8)
  // 版本 ≤ 1.0：没有位移
  near(at(550, 1.0).offsetY, 0)
  near(oldAt({ result: HitResult.Miss, version: undefined, rotationDeg: 4 }, 550).offsetY, 0) // 皮肤链不答版本：null > 1.0m 为假
  // 旋转角取反（−8.6..8.6 的另一侧）
  near(oldAt({ result: HitResult.Miss, rotationDeg: -8 }, 120).rotationDeg, -8)
})

test('旧式判定（漏接 tick / 尾）：缩放 1.2 → 1（100 ms In）；没有位移与旋转；淡出提前到 250 ms 起（顶掉默认的 500 ms 起）', () => {
  for (const result of [HitResult.LargeTickMiss, HitResult.IgnoreMiss]) {
    const at = (dt: number) => oldAt({ result, rotationDeg: 5 }, dt)
    near(at(0).scale, 1.2)
    near(at(50).scale, 1.15)
    near(at(100).scale, 1)
    near(at(300).offsetY, 0)
    near(at(300).rotationDeg, 0)
    near(at(120).alpha, 1)
    near(at(250).alpha, 1)
    near(at(550).alpha, 0.5) // 250 起 600 ms：中点 550
    near(at(850).alpha, 0)
    near(at(1000).alpha, 0)
  }
})

test('旧式判定（多帧动画）：不播缩放、旋转、位移，淡入淡出照播（:52）；以 forceTransforms 构造时照样播缩放（新式的叠层）', () => {
  const miss = oldAt({ result: HitResult.Miss, multiFrame: true, rotationDeg: 4 }, 50)
  near(miss.scale, 1)
  near(miss.offsetY, 0)
  near(miss.rotationDeg, 0)
  near(miss.alpha, 50 / 120)
  const hit = oldAt({ result: HitResult.Great, multiFrame: true }, 48)
  near(hit.scale, 1)
  near(hit.alpha, 0.4)
  // 叠层：多帧动画 + forceTransforms + 最终缩放 1.05
  const forced = oldAt({ result: HitResult.Great, multiFrame: true, forceTransforms: true, finalScale: 1.05 }, 168)
  near(forced.scale, 1.05)
  near(oldAt({ result: HitResult.Great, multiFrame: true, forceTransforms: true, finalScale: 1.05 }, 48).scale, 0.85)
})

// ---------------------------------------------------------------------------------------------
// 新式判定：LegacyJudgementPieceNew.cs:65-109
// ---------------------------------------------------------------------------------------------

test('新式判定主体：缩放 0.9 → 1.05 线性历时 1100 ms（所有结果同一条）；多帧动画不播', () => {
  near(legacyJudgementNewMainScale(0, false), 0.9)
  near(legacyJudgementNewMainScale(550, false), 0.975)
  near(legacyJudgementNewMainScale(1100, false), 1.05)
  near(legacyJudgementNewMainScale(550, true), 1)
})

test('新式判定叠层：透明度 Hide() 置 0，Delay(−16) 起 56 ms Out 升到 0.5（dt = 40），再 300 ms 线性淡出；缩放是旧式非 miss 时间线，最终 1.05', () => {
  near(legacyJudgementOverlayAlpha(-16), 0)
  // dt = 0 时已走了 16 / 56：Out(x) = x(2 − x) = 0.285714 × 1.714286 = 0.489796 → × 0.5
  near(legacyJudgementOverlayAlpha(0), 0.244897959, 1e-8)
  near(legacyJudgementOverlayAlpha(40), 0.5)
  near(legacyJudgementOverlayAlpha(190), 0.25)
  near(legacyJudgementOverlayAlpha(340), 0)
  near(legacyJudgementOverlayAlpha(900), 0)
  near(legacyJudgementOverlayScale(0), 0.6)
  near(legacyJudgementOverlayScale(96), 1.1)
  near(legacyJudgementOverlayScale(132), 1.0)
  near(legacyJudgementOverlayScale(144), 0.95)
  near(legacyJudgementOverlayScale(168), 1.05)
})

test('粒子：抽取顺序 距离（< 0.5）、时长（533.3..1600）、方向（0..2π）；位置与透明度从判定前 100 ms 起算', () => {
  const seq = [0.5, 0.5, 0.25]
  let i = 0
  const spec = { distance: 0, durationMs: 0, direction: 0 }
  drawLegacyParticle(() => seq[i++]!, spec)
  near(spec.distance, 0.25)
  near(spec.durationMs, 1600 / 3 + 0.5 * (1600 - 1600 / 3), 1e-9) // 1066.6667
  near(spec.direction, Math.PI / 2)
  assert.equal(i, 3)
  // 取一颗确定的：距离 0.25、时长 800、方向 0（sin 0 = 0，cos 0 = 1，即向下）
  const p = { x: 0, y: 0, alpha: 0 }
  const fixed = { distance: 0.25, durationMs: 800, direction: 0 }
  // dt = 0：粒子时间 100，进度 0.125，行程 0.03125 × 140 = 4.375；透明度 (1 − 0.125) × (1 − 100 / 1600) = 0.875 × 0.9375
  writeLegacyParticle(p, fixed, 0)
  near(p.x, 0)
  near(p.y, 4.375)
  near(p.alpha, 0.8203125)
  // dt = 700：粒子时间 800，进度 1：行程 0.25 × 140 = 35，透明度 0
  writeLegacyParticle(p, fixed, 700)
  near(p.y, 35)
  near(p.alpha, 0)
  // 方向 π/2：sin = 1 → 向右
  writeLegacyParticle(p, { distance: 0.5, durationMs: 1000, direction: Math.PI / 2 }, 400) // 时间 500，进度 0.5，行程 0.25 × 140 = 35
  near(p.x, 35)
  near(p.y, 0, 1e-9)
})

test('tick / 尾命中（LegacyJudgementPieceSliderTickHit）：向上位移 10（300 ms Out），随后 60 ms 淡出，没有淡入', () => {
  const s = { alpha: 0, offsetY: 0 }
  writeLegacyTickHit(s, 0)
  near(s.alpha, 1)
  near(s.offsetY, 0)
  writeLegacyTickHit(s, 150) // Out(0.5) = 0.75
  near(s.offsetY, -7.5)
  near(s.alpha, 1)
  writeLegacyTickHit(s, 300)
  near(s.offsetY, -10)
  near(s.alpha, 1)
  writeLegacyTickHit(s, 330)
  near(s.alpha, 0.5)
  writeLegacyTickHit(s, 360)
  near(s.alpha, 0)
  near(s.offsetY, -10)
})

// ---------------------------------------------------------------------------------------------
// 旧版跟随圈：LegacyFollowCircle.cs:23-58、FollowCircle.cs
// ---------------------------------------------------------------------------------------------

const press = (timeMs: number, remainingMs = 5000) => ({ kind: 'press' as const, timeMs, remainingMs })

test('旧版跟随圈：无事件时 scale 1、alpha 0', () => {
  const s = legacyFollowCircleAt([], 500)
  near(s.scale, 1)
  near(s.alpha, 0)
})

test('旧版跟随圈（按下）：scale 1 → 2（min(180, 剩余) ms Out），alpha 0 → 1（min(60, 剩余) ms 线性），不看当前 alpha', () => {
  const ev = [press(1000)]
  near(legacyFollowCircleAt(ev, 1000).scale, 1)
  near(legacyFollowCircleAt(ev, 1000).alpha, 0)
  near(legacyFollowCircleAt(ev, 1030).alpha, 0.5)
  near(legacyFollowCircleAt(ev, 1060).alpha, 1)
  // Out(0.5) = 0.75 → 1.75；180 ms 到 2
  near(legacyFollowCircleAt(ev, 1090).scale, 1.75)
  near(legacyFollowCircleAt(ev, 1180).scale, 2)
  near(legacyFollowCircleAt(ev, 4000).scale, 2)
  near(legacyFollowCircleAt(ev, 4000).alpha, 1)
  // 剩余只有 100 ms：缩放 100 ms 到 2，alpha 60 ms 到 1（60 < 100）
  const short = [press(1000, 100)]
  near(legacyFollowCircleAt(short, 1050).scale, 1.75)
  near(legacyFollowCircleAt(short, 1100).scale, 2)
  // 剩余 30 ms：缩放 30 ms 到 2，alpha 30 ms 到 1
  const tiny = [press(1000, 30)]
  near(legacyFollowCircleAt(tiny, 1015).alpha, 0.5)
  near(legacyFollowCircleAt(tiny, 1030).scale, 2)
  // 剩余 0：瞬时
  const zero = [press(1000, 0)]
  near(legacyFollowCircleAt(zero, 1000).scale, 2)
  near(legacyFollowCircleAt(zero, 1000).alpha, 1)
})

test('旧版跟随圈（松开）：什么都不做', () => {
  const ev = [press(1000), { kind: 'release' as const, timeMs: 2000, remainingMs: 0 }]
  near(legacyFollowCircleAt(ev, 2500).scale, 2)
  near(legacyFollowCircleAt(ev, 2500).alpha, 1)
})

test('旧版跟随圈（tick）：缩放已 ≥ 2 才脉冲，瞬时到 2.2 再 200 ms 线性回 2；缩放 < 2 时不动它', () => {
  const ev = [press(1000), { kind: 'tick' as const, timeMs: 2000, remainingMs: 0 }]
  near(legacyFollowCircleAt(ev, 1999).scale, 2)
  near(legacyFollowCircleAt(ev, 2000).scale, 2.2)
  near(legacyFollowCircleAt(ev, 2100).scale, 2.1)
  near(legacyFollowCircleAt(ev, 2200).scale, 2)
  near(legacyFollowCircleAt(ev, 3000).scale, 2)
  // 按下之后 90 ms 的 tick：缩放还在 1.75（< 2），不脉冲，按下的过渡继续到 2
  const early = [press(1000), { kind: 'tick' as const, timeMs: 1090, remainingMs: 0 }]
  near(legacyFollowCircleAt(early, 1090).scale, 1.75)
  near(legacyFollowCircleAt(early, 1180).scale, 2)
  // 脉冲还没落回 2 时（2.1）又来一个 tick：缩放 ≥ 2，再脉冲
  const dense = [press(1000), { kind: 'tick' as const, timeMs: 2000, remainingMs: 0 }, { kind: 'tick' as const, timeMs: 2100, remainingMs: 0 }]
  near(legacyFollowCircleAt(dense, 2100).scale, 2.2)
  near(legacyFollowCircleAt(dense, 2200).scale, 2.1)
  // 没按下时（缩放 1）的 tick 不脉冲
  near(legacyFollowCircleAt([{ kind: 'tick' as const, timeMs: 2000, remainingMs: 0 }], 2000).scale, 1)
})

test('旧版跟随圈（结束）：scale → 1.6（200 ms Out），alpha → 0（200 ms In）；之后不再响应追踪切换', () => {
  const ev = [press(1000), { kind: 'end' as const, timeMs: 3000, remainingMs: 0 }]
  near(legacyFollowCircleAt(ev, 3000).scale, 2)
  near(legacyFollowCircleAt(ev, 3000).alpha, 1)
  near(legacyFollowCircleAt(ev, 3100).scale, 1.7) // 2 − 0.4 × Out(0.5) = 2 − 0.4 × 0.75
  near(legacyFollowCircleAt(ev, 3100).alpha, 0.75) // 1 − In(0.5) = 1 − 0.25
  near(legacyFollowCircleAt(ev, 3200).scale, 1.6)
  near(legacyFollowCircleAt(ev, 3200).alpha, 0)
  const after = [...ev, press(3500)]
  near(legacyFollowCircleAt(after, 3600).alpha, 0)
  near(legacyFollowCircleAt(after, 3600).scale, 1.6)
})

test('旧版跟随圈（中断）：scale → 4、alpha → 0，100 ms 线性；之后再按下又会弹出来', () => {
  const ev = [press(1000), { kind: 'break' as const, timeMs: 2000, remainingMs: 0 }]
  near(legacyFollowCircleAt(ev, 2050).scale, 3)
  near(legacyFollowCircleAt(ev, 2050).alpha, 0.5)
  near(legacyFollowCircleAt(ev, 2100).scale, 4)
  near(legacyFollowCircleAt(ev, 2100).alpha, 0)
  near(legacyFollowCircleAt(ev, 5000).scale, 4)
  const again = [...ev, press(3000)]
  near(legacyFollowCircleAt(again, 3000).scale, 1)
  near(legacyFollowCircleAt(again, 3000).alpha, 0)
  near(legacyFollowCircleAt(again, 3090).scale, 1.75)
  near(legacyFollowCircleAt(again, 3180).scale, 2)
  near(legacyFollowCircleAt(again, 3180).alpha, 1)
})

test('旧版跟随圈：事件顺序不影响结果；时间线只在事件（含按下的剩余时间）变了才算不同', () => {
  const a = [press(1000), { kind: 'tick' as const, timeMs: 2000, remainingMs: 0 }]
  const timeline = compileLegacyFollowCircle(a)
  assert.equal(legacyFollowCircleTimelineMatches(timeline, a), true)
  assert.equal(legacyFollowCircleTimelineMatches(timeline, [...a]), true)
  assert.equal(legacyFollowCircleTimelineMatches(timeline, [press(1000, 4000), a[1]!]), false)
  assert.equal(legacyFollowCircleTimelineMatches(timeline, [a[0]!]), false)
  assert.equal(legacyFollowCircleTimelineMatches(timeline, [press(1001), a[1]!]), false)
  const shuffled = [a[1]!, a[0]!]
  near(legacyFollowCircleAt(shuffled, 2100).scale, 2.1)
})

// 39g：滑条球的帧长（`LegacySliderBall.cs:118-120`）：max(0.15 / 滑条速度 × SIXTY_FRAME_TIME, SIXTY_FRAME_TIME)，SIXTY_FRAME_TIME = 1000 / 60（`LegacySkinExtensions.cs:225`）；速度是 osu 像素 / ms。
// 手算：速度 0.28（SliderMultiplier 1.4、拍长 500）：0.15 / 0.28 × 16.6667 = 8.9286 < 16.6667 → 16.6667；速度 0.1：0.15 / 0.1 × 16.6667 = 25；速度 0.05：50；0.15 恰好 1 × 16.6667。
test('滑条球帧长：慢滑条（速度 < 0.15）拉长，快滑条夹在 1000 / 60', () => {
  near(legacySliderBallFrameLengthMs(0.28), 1000 / 60)
  near(legacySliderBallFrameLengthMs(0.15), 1000 / 60)
  near(legacySliderBallFrameLengthMs(0.1), 25)
  near(legacySliderBallFrameLengthMs(0.05), 50)
})
