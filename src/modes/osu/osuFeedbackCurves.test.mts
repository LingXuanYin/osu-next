// 17b S1 单测：osuFeedbackCurves.ts 的纯曲线。期望值全部从官方常数手算后写成字面量（不 import 被测模块的常数）。
// 手算要点都写在各用例的注释里；容差 1e-6（小数字面量只写到 9 位）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  argonBorderColourAt,
  argonBorderSizeAt,
  argonHitCircleAt,
  argonRingExplosionAlphaAt,
  argonRingExplosionSpec,
  argonRingPositionAt,
  argonSpinnerGeometry,
  argonTickMissAt,
  compileFollowCircle,
  defaultSpinnerDiscColourKey,
  drawArgonRingExplosion,
  followCircleAt,
  followCircleInto,
  followCircleTimelineMatches,
  followPointLinkSkipped,
  followPointStateAt,
  followPointsBetween,
  hitAnimationsOffFadeAlpha,
  judgementTextAt,
  judgementTextFor,
  kiaiFlashAlpha,
  kiaiFlashAlphaAt,
  lerpColourViaLinearRgb,
  missAlphaAt,
  shakeOffsetAt,
  spinnerRpmAlpha,
  spinnerRpmText,
  splitVerticalAlpha,
  splitVerticalAlphaInto,
  writeArgonBorderColour,
  writeArgonHitCircle,
  writeArgonRingPosition,
  writeArgonTickMiss,
  writeJudgementText,
  type ArgonRingDraw,
  type FollowPointEnd,
  type FollowPointStart,
} from './osuFeedbackCurves.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function near(actual: number, expected: number, tol = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≉ ${expected}`)
}

// ---------------------------------------------------------------------------------------------
// 摇晃：DrawableExtensions.cs:25-36，dur=30，四段 + 收尾，总长 120 ms
// ---------------------------------------------------------------------------------------------

test('shakeOffsetAt：单次按下，各段端点（+8 / -8 / +8 / -8 / 0）与总长 120 ms', () => {
  // [0,15] OutSine 0→+8；[15,45] InOutSine +8→-8；[45,75] -8→+8；[75,105] +8→-8；[105,120] InSine -8→0
  near(shakeOffsetAt([0], 0), 0)
  near(shakeOffsetAt([0], 15), 8)
  near(shakeOffsetAt([0], 30), 0) // InOutSine(0.5)=0.5：8 + (-16)·0.5
  near(shakeOffsetAt([0], 45), -8)
  near(shakeOffsetAt([0], 60), 0)
  near(shakeOffsetAt([0], 75), 8)
  near(shakeOffsetAt([0], 105), -8)
  near(shakeOffsetAt([0], 120), 0)
  near(shakeOffsetAt([0], 200), 0)
  near(shakeOffsetAt([0], -5), 0)
})

test('shakeOffsetAt：第一段 OutSine 在半程为 8·sin(π/4) = 4√2', () => {
  // 0-15ms 段，t=7.5 -> u=0.5，OutSine(0.5)=sin(π/4)=√2/2
  near(shakeOffsetAt([0], 7.5), 4 * Math.SQRT2)
  near(shakeOffsetAt([0], 7.5), 5.656854249, 1e-8)
})

test('shakeOffsetAt：连着两次按下，新链从旧链在按下时刻的位移接着走，旧链不再继续', () => {
  // 第一链在 50ms 落在第三段 [45,75]（-8→+8，InOutSine）：u=(50-45)/30=1/6，
  //   InOutSine(1/6)=(1-cos(π/6))/2，位移 = -8 + 16·(1-√3/2)/2 = -4√3 ≈ -6.928203230
  near(shakeOffsetAt([0, 50], 50), -4 * Math.sqrt(3), 1e-8)
  // 第二链 dt=10：第一段 OutSine(10/15=2/3)=sin(π/3)=√3/2，位移 = -4√3 + (8+4√3)·√3/2 = 6（精确）
  near(shakeOffsetAt([0, 50], 60), 6)
  // 若旧链仍在走，60ms 处应为 0（第一链第三段的中点）；这里不是 0，说明旧链已被替掉
  assert.notEqual(shakeOffsetAt([0], 60), shakeOffsetAt([0, 50], 60))
  // 第二链自己 65ms 到 +8、110ms 处（第二链 dt=60，第三段中点）为 0
  near(shakeOffsetAt([0, 50], 65), 8)
  near(shakeOffsetAt([0, 50], 110), 0)
})

test('shakeOffsetAt：两次按下间隔超过 120 ms 时，第二链从 0 起步（旧链已走完）', () => {
  // 旧链 120ms 时为 0，所以第二次按下（200ms）从 0 起步：200 时刻为 0，215 时刻为 +8
  near(shakeOffsetAt([0, 200], 200), 0)
  near(shakeOffsetAt([0, 200], 215), 8)
})

test('shakeOffsetAt：没有按下时为 0；按下列表可以乱序', () => {
  near(shakeOffsetAt([], 100), 0)
  near(shakeOffsetAt([50, 0], 60), 6)
})

// ---------------------------------------------------------------------------------------------
// 跟随点：FollowPointConnection.cs:20-21,58-122；FollowPointLifetimeEntry.cs:82
// ---------------------------------------------------------------------------------------------

const circleStart = (endTimeMs: number, x: number, y: number, timePreemptMs = 600): FollowPointStart => ({
  kind: 'circle',
  endTimeMs,
  endX: x,
  endY: y,
  timePreemptMs,
})

const circleEnd = (startTimeMs: number, x: number, y: number, overrides: Partial<FollowPointEnd> = {}): FollowPointEnd => ({
  kind: 'circle',
  startTimeMs,
  x,
  y,
  scale: 1,
  newCombo: false,
  ...overrides,
})

test('followPointsBetween：距离 200、首点 48、步长 32，末点不越过终点-32（d=48,80,112,144）', () => {
  // distance=(int)200=200；d 从 48 起，d < 200-32=168 为止：48,80,112,144 共 4 个
  // duration=3000-1000=2000，preempt=800·min(1,600/450)=800
  // fraction=0.24,0.40,0.56,0.72；fadeOut=1000+f·2000=1480,1800,2120,2440；fadeIn=fadeOut-800=680,1000,1320,1640
  const points = followPointsBetween(circleStart(1000, 0, 0), circleEnd(3000, 200, 0))
  assert.equal(points.length, 4)
  assert.deepEqual(
    points.map((p) => Math.round(p.endX)),
    [48, 80, 112, 144],
  )
  // 起点 = (f-0.1)·200：28, 60, 92, 124
  assert.deepEqual(
    points.map((p) => Math.round(p.startX)),
    [28, 60, 92, 124],
  )
  near(points[0]!.fadeOutMs, 1480)
  near(points[0]!.fadeInMs, 680)
  near(points[3]!.fadeInMs, 1640)
  near(points[0]!.rotationDeg, 0)
})

test('followPointsBetween：距离 80 不出点，距离 100 出一个点（fraction 0.48）', () => {
  assert.equal(followPointsBetween(circleStart(1000, 0, 0), circleEnd(3000, 80, 0)).length, 0)
  const one = followPointsBetween(circleStart(1000, 0, 0), circleEnd(3000, 100, 0))
  assert.equal(one.length, 1)
  near(one[0]!.endX, 48)
  near(one[0]!.fadeOutMs, 1000 + 0.48 * 2000)
})

test('followPointStateAt：出现时 alpha 0 / 缩放 1.5 / 位置在起点；400 ms 后 alpha 1、缩放 1、位置在终点', () => {
  const p = followPointsBetween(circleStart(1000, 0, 0), circleEnd(3000, 200, 0))[0]!
  // 出现 680ms：alpha 0，缩放 1.5，位置 28
  const born = followPointStateAt(p, 680)!
  near(born.alpha, 0)
  near(born.scale, 1.5)
  near(born.x, 28)
  // 出现 + 200 = 880：alpha 0.5（线性），缩放 1.5 + (1-1.5)·OutQuad(0.5)=1.125，位置 28 + 20·0.75 = 43
  const mid = followPointStateAt(p, 880)!
  near(mid.alpha, 0.5)
  near(mid.scale, 1.125)
  near(mid.x, 43)
  // 出现 400 ms 后（1080）位置到终点 48，缩放到 1，alpha 为 1
  const settled = followPointStateAt(p, 1080)!
  near(settled.x, 48)
  near(settled.scale, 1)
  near(settled.alpha, 1)
  // 消失：fadeOut=1480 时 alpha 仍为 1，之后 400 ms 线性淡出，1680 为 0.5
  near(followPointStateAt(p, 1480)!.alpha, 1)
  near(followPointStateAt(p, 1680)!.alpha, 0.5)
  // 生命期外为 null：出现前 1 ms，消失结束（1480+400=1880）
  assert.equal(followPointStateAt(p, 679), null)
  assert.equal(followPointStateAt(p, 1880), null)
})

test('followPointStateAt：时长固定 400，不随终点物件的 TimeFadeIn 变（高 AR、HD 都一样；FollowPointConnection.cs:95，PR 38820）', () => {
  // 起点 preempt 300（AR > 10.3，TimeFadeIn = 400·300/450 = 266.7）：preempt = 800·min(1, 300/450) = 533.33，
  // fraction 0.24 → fadeOut = 1000 + 0.24·2000 = 1480，fadeIn = 1480 − 533.33 = 946.67。
  const p = followPointsBetween(circleStart(1000, 0, 0, 300), circleEnd(3000, 200, 0))[0]!
  near(p.fadeInMs, 1480 - 800 * (300 / 450))
  // 出现 + 200 ms：alpha 0.5（时长 400 的线性）；若按 TimeFadeIn 266.7 算则是 0.75
  near(followPointStateAt(p, p.fadeInMs + 200)!.alpha, 0.5)
  near(followPointStateAt(p, p.fadeInMs + 400)!.alpha, 1)
  // 消失：fadeOut + 400 才结束
  near(followPointStateAt(p, 1480 + 200)!.alpha, 0.5)
  assert.ok(followPointStateAt(p, 1480 + 399) !== null)
  assert.equal(followPointStateAt(p, 1480 + 400), null)
})

test('followPointLinkSkipped：没有终点、新连击、转盘两端跳过；滑条不跳过', () => {
  const circle = circleStart(1000, 0, 0)
  const slider: FollowPointStart = { ...circle, kind: 'slider' }
  const spinner: FollowPointStart = { ...circle, kind: 'spinner' }
  assert.equal(followPointLinkSkipped(circle, null), true)
  assert.equal(followPointLinkSkipped(circle, circleEnd(3000, 200, 0, { newCombo: true })), true)
  assert.equal(followPointLinkSkipped(spinner, circleEnd(3000, 200, 0)), true)
  assert.equal(followPointLinkSkipped(circle, circleEnd(3000, 200, 0, { kind: 'spinner' })), true)
  assert.equal(followPointLinkSkipped(slider, circleEnd(3000, 200, 0, { kind: 'slider' })), false)
  assert.equal(followPointsBetween(circle, null).length, 0)
  assert.equal(followPointsBetween(slider, circleEnd(3000, 200, 0, { kind: 'slider' })).length, 4)
})

// ---------------------------------------------------------------------------------------------
// kiai 闪光：KiaiFlash.cs:16-41（80 / 0.25 / OutQuint 80 ms 淡入 / OutSine D=max(80,BL-80) 淡出）
// ---------------------------------------------------------------------------------------------

test('kiaiFlashAlpha：拍前 80 ms 淡入到拍点的 0.25，之后按 OutSine 在 D=420 ms 内淡出（BL=500）', () => {
  const latest = { timeMs: 1000, beatLengthMs: 500, kiai: true }
  const previous = { timeMs: 500, beatLengthMs: 500, kiai: true }
  // 920：淡入起点，前一拍的淡出已在 D=420 处走完，所以是 0
  near(kiaiFlashAlpha(920, latest, previous), 0)
  // 960：OutQuint(0.5)=1-0.5^5=0.96875，0.25·0.96875 = 0.2421875
  near(kiaiFlashAlpha(960, latest, previous), 0.2421875)
  // 1000：拍点，峰值 0.25
  near(kiaiFlashAlpha(1000, latest, previous), 0.25)
  // 1210：淡出中点，OutSine(0.5)=sin(π/4)，0.25·(1-√2/2) = 0.073223305
  near(kiaiFlashAlpha(1210, latest, previous), 0.073223305, 1e-8)
  // 1420：淡出结束
  near(kiaiFlashAlpha(1420, latest, previous), 0)
})

test('kiaiFlashAlpha：BL=150 时前一拍的淡出被新一拍的淡入切断，切断值是前一拍在 920ms 的值', () => {
  // 前一拍 850，BL=150，D=max(80,70)=80；920 时前一拍的淡出走到 p=70/80=0.875，值 0.25·(1-sin(7π/16))≈0.0048036799
  // 960：淡入从这个切断值起，0.0048036799 + (0.25-0.0048036799)·0.96875 = 0.242337615
  const latest = { timeMs: 1000, beatLengthMs: 150, kiai: true }
  const previous = { timeMs: 850, beatLengthMs: 150, kiai: true }
  near(kiaiFlashAlpha(960, latest, previous), 0.242337615, 1e-8)
  // 若没有切断（从 0 起步），960 处应是 0.2421875，和上面差 1.5e-4，测试能分辨
  assert.ok(Math.abs(kiaiFlashAlpha(960, latest, previous) - 0.2421875) > 1e-4)
})

test('kiaiFlashAlpha：最近一拍不是 kiai 时，前一拍的淡出照常走完，不被切断', () => {
  // latest 不闪；前一拍 500（kiai，D=420）。700 处：p=200/420=10/21，OutSine = sin(5π/21)，值 0.25·(1-sin(5π/21))
  const previous = { timeMs: 500, beatLengthMs: 500, kiai: true }
  const latestOff = { timeMs: 1000, beatLengthMs: 500, kiai: false }
  near(kiaiFlashAlpha(700, latestOff, previous), 0.25 * (1 - Math.sin((5 * Math.PI) / 21)), 1e-8)
  near(kiaiFlashAlpha(1000, latestOff, previous), 0)
  // 没有 kiai 的前一拍也不闪
  near(kiaiFlashAlpha(700, latestOff, { ...previous, kiai: false }), 0)
})

test('kiaiFlashAlphaAt：经谱面查最近一拍与前一拍，结果与手算一致', () => {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(0, { kind: 'effect', time: 0, kiaiMode: true, scrollSpeed: 1 })
  // 960：提前 80 后时刻 1040，最近一拍 1000，前一拍 500；与上面 kiaiFlashAlpha 的 960 用例相同
  near(kiaiFlashAlphaAt(cp, 960), 0.2421875)
  near(kiaiFlashAlphaAt(cp, 1210), 0.073223305, 1e-8)
  // kiai 关时为 0
  const off = new ControlPointInfo()
  off.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  near(kiaiFlashAlphaAt(off, 960), 0)
})

// ---------------------------------------------------------------------------------------------
// 跟随圈：DefaultFollowCircle.cs:33-68（ArgonFollowCircle 同数）
// ---------------------------------------------------------------------------------------------

test('followCircleAt：未抓取时 scale 1、alpha 0', () => {
  const s = followCircleAt([], 500)
  near(s.scale, 1)
  near(s.alpha, 0)
})

test('followCircleAt：按下 300 ms 到 2.4、alpha 1（OutQuint）；150 ms 时 OutQuint(0.5)=0.96875', () => {
  const press = [{ kind: 'press' as const, timeMs: 0 }]
  const mid = followCircleAt(press, 150)
  near(mid.scale, 1 + 1.4 * 0.96875)
  near(mid.alpha, 0.96875)
  const end = followCircleAt(press, 300)
  near(end.scale, 2.4)
  near(end.alpha, 1)
  near(followCircleAt(press, 0).scale, 1)
})

test('followCircleAt：按住后脱手，150 ms 内到 2.88 并淡出（OutQuint）', () => {
  const ev = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'release' as const, timeMs: 300 },
  ]
  const s = followCircleAt(ev, 375)
  near(s.scale, 2.4 + 0.48 * 0.96875)
  near(s.alpha, 0.03125)
  const done = followCircleAt(ev, 450)
  near(done.scale, 2.88)
  near(done.alpha, 0)
})

test('followCircleAt：过渡中途切换，新过渡从冻结值起步（不跳变）', () => {
  // 按下 0，脱手 150：150 时冻结在 2.35625 与 alpha 0.96875；225 时 scale 2.35625+(2.88-2.35625)·0.96875
  const ev = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'release' as const, timeMs: 150 },
  ]
  near(followCircleAt(ev, 150).scale, 2.35625)
  near(followCircleAt(ev, 150).alpha, 0.96875)
  near(followCircleAt(ev, 225).scale, 2.35625 + (2.88 - 2.35625) * 0.96875)
  near(followCircleAt(ev, 225).alpha, 0.96875 * (1 - 0.96875))
})

test('followCircleAt：tick 在 scale>=2.352 时脉冲 2.592（40ms）再回 2.4（200ms）', () => {
  const ev = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'tick' as const, timeMs: 300 },
  ]
  near(followCircleAt(ev, 300).scale, 2.4) // 脉冲从 300 开始，300 时还是 2.4
  near(followCircleAt(ev, 320).scale, 2.4 + 0.192 * 0.96875) // 40ms 中点
  near(followCircleAt(ev, 340).scale, 2.592)
  near(followCircleAt(ev, 440).scale, 2.592 - 0.192 * 0.96875) // 回落段中点
  near(followCircleAt(ev, 540).scale, 2.4)
})

test('followCircleAt：scale 不够大时 tick 不脉冲，也不切断在途的按下过渡（官方不调用 ScaleTo）', () => {
  // 按下 0：100 ms 时 scale = 1 + 1.4·OutQuint(1/3) = 1 + 1.4·211/243 ≈ 2.2156378601 < 2.352，tick 不脉冲、不加过渡
  // 所以按下过渡照走：150 ms 时 OutQuint(0.5) → 2.35625；300 ms 时到 2.4
  const withTick = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'tick' as const, timeMs: 100 },
  ]
  near(followCircleAt(withTick, 100).scale, 2.2156378601)
  near(followCircleAt(withTick, 150).scale, 2.35625)
  near(followCircleAt(withTick, 300).scale, 2.4)
  // tick 只动 scale，alpha 不受影响：按下的 FadeIn 照常到 1
  near(followCircleAt(withTick, 300).alpha, 1)
})

test('followCircleAt：脉冲的 tick 替换在途的释放过渡（官方 AddTransform 冻结并替掉同属性过渡）', () => {
  // 释放 100：scale 过渡 150 ms 起点 ≈2.2156378601；tick 110 时 scale ≈2.4094684 ≥ 2.352，脉冲开始。
  // 释放的 scale 过渡在 110 冻结、被替掉，不再走到 2.88；脉冲第一段 40 ms 在 150 到 2.592，
  // 第二段 Then() 从 150 起 200 ms 到 2.4，200 时 u=50/200=0.25，OutQuint(0.25)=0.7626953125。
  // 释放的 alpha 过渡（FadeTo 0，150 ms）不受 tick 影响：200 时 u=100/150，OutQuint=242/243，alpha=0.8683127572·(1/243)。
  const ev = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'release' as const, timeMs: 100 },
    { kind: 'tick' as const, timeMs: 110 },
  ]
  near(followCircleAt(ev, 150).scale, 2.592)
  near(followCircleAt(ev, 200).scale, 2.592 - 0.192 * 0.7626953125)
  near(followCircleAt(ev, 200).alpha, 0.0035733035, 1e-7)
})

test('followCircleAt：滑条尾命中（end）后 scale→1（300ms）、alpha→0（150ms），之后的按键不再影响', () => {
  const ev = [
    { kind: 'press' as const, timeMs: 0 },
    { kind: 'end' as const, timeMs: 500 },
    { kind: 'press' as const, timeMs: 600 },
  ]
  // 尾命中在 500：scale 2.4→1，300 ms OutQuint；575 时 u=75/300=0.25，OutQuint(0.25)=0.7626953125，2.4-1.4·0.7626953125
  near(followCircleAt(ev, 575).scale, 1.3322265625)
  // alpha 1→0，150 ms OutQuint；575 时 u=0.5，OutQuint=0.96875
  near(followCircleAt(ev, 575).alpha, 0.03125)
  // 700 时 scale 仍在 300 ms 过渡中：u=200/300，OutQuint=1-(1/3)^5=242/243，2.4-1.4·242/243
  near(followCircleAt(ev, 700).scale, 1.0057613169)
  near(followCircleAt(ev, 700).alpha, 0)
  // 800 时 scale 到 1、alpha 到 0；600 的按下若被接受，800 时 scale 会停在 2.4 附近的过渡中
  const after = followCircleAt(ev, 800)
  near(after.scale, 1)
  near(after.alpha, 0)
})

// ---------------------------------------------------------------------------------------------
// 判定文字：DrawableOsuJudgement.cs:92-94；OsuArgonSkinTransformer.cs:32-38；ArgonJudgementPiece.cs:63-97
// ---------------------------------------------------------------------------------------------

test('judgementTextFor：tick 命中与滑条尾不出字（default 与 argon 各自的规则）', () => {
  assert.equal(judgementTextFor('default', HitResult.LargeTickHit), null)
  assert.equal(judgementTextFor('default', HitResult.SliderTailHit), null)
  assert.equal(judgementTextFor('default', HitResult.SmallTickHit), null)
  assert.equal(judgementTextFor('argon', HitResult.LargeTickHit), null)
  assert.equal(judgementTextFor('argon', HitResult.SliderTailHit), null)
  // argon 的 small tick hit 不在 osu 的 8 种池里（OsuPlayfield.cs:78-87），池外不出字（见下面的池外用例）
  assert.equal(judgementTextFor('argon', HitResult.SmallTickHit), null)
  // LargeTickMiss / IgnoreMiss 在 argon 是圆点，不出字
  assert.equal(judgementTextFor('argon', HitResult.LargeTickMiss), null)
  assert.equal(judgementTextFor('argon', HitResult.IgnoreMiss), null)
})

test('judgementTextFor：普通判定的描述（HitResult.cs 的 [Description]，全大写）', () => {
  assert.equal(judgementTextFor('default', HitResult.Great), 'GREAT')
  assert.equal(judgementTextFor('argon', HitResult.Ok), 'OK')
  assert.equal(judgementTextFor('default', HitResult.Meh), 'MEH')
  assert.equal(judgementTextFor('default', HitResult.Miss), 'MISS')
  assert.equal(judgementTextFor('argon', HitResult.Great), 'GREAT')
})

test('judgementTextFor：osu 只给 8 种判定建池，池外的判定两个皮肤都不出字', () => {
  // 建池的 8 种：OsuPlayfield.cs:78-87；池外的判定 JudgementPooler.Get 返回 null（JudgementPooler.cs:33-38），
  // 判定文字只在 OsuPlayfield.cs:197 经池取得，所以池外的判定不出字。Good、Perfect、SmallBonus、LargeBonus 原先会返回文字。
  for (const variant of ['default', 'argon'] as const) {
    assert.equal(judgementTextFor(variant, HitResult.Good), null)
    assert.equal(judgementTextFor(variant, HitResult.Perfect), null)
    assert.equal(judgementTextFor(variant, HitResult.SmallTickHit), null)
    assert.equal(judgementTextFor(variant, HitResult.SmallBonus), null)
    assert.equal(judgementTextFor(variant, HitResult.LargeBonus), null)
  }
})

test('judgementTextAt：默认皮肤命中，文字 X 0.8→1.2（1800ms OutQuint），本体 800ms 线性淡出', () => {
  const at = judgementTextAt('default', HitResult.Great, 1000, 1000)!
  near(at.textScaleX, 0.8)
  near(at.textScaleY, 1)
  near(at.pieceAlpha, 1)
  const later = judgementTextAt('default', HitResult.Great, 1000, 1900)!
  near(later.textScaleX, 0.8 + 0.4 * 0.96875)
  near(judgementTextAt('default', HitResult.Great, 1000, 1400)!.pieceAlpha, 0.5)
  assert.equal(judgementTextAt('default', HitResult.Great, 1000, 999), null)
  assert.equal(judgementTextAt('default', HitResult.LargeTickHit, 1000, 1100), null)
})

test('judgementTextAt：Argon 命中，文字 300ms OutQuint 淡入，1.0→1.2（1800ms OutQuint）', () => {
  near(judgementTextAt('argon', HitResult.Great, 1000, 1150)!.textAlpha, 0.96875)
  near(judgementTextAt('argon', HitResult.Great, 1000, 1900)!.textScaleX, 1 + 0.2 * 0.96875)
  near(judgementTextAt('argon', HitResult.Great, 1000, 1900)!.textScaleY, 1 + 0.2 * 0.96875)
  near(judgementTextAt('argon', HitResult.Great, 1000, 1400)!.pieceAlpha, 0.5)
})

test('judgementTextAt：Miss 动作（缩放 1.6→1 在 100ms In；偏移 0→100 与旋转 0→40 在 800ms InQuint）', () => {
  // In(0.5)=0.25 → 1.6-0.6·0.25 = 1.45；InQuint(0.5)=0.03125 → 偏移 3.125，旋转 1.25
  const argon = judgementTextAt('argon', HitResult.Miss, 1000, 1050)!
  near(argon.pieceScale, 1.45)
  near(argon.pieceAlpha, 0.9375)
  const argonLate = judgementTextAt('argon', HitResult.Miss, 1000, 1400)!
  near(argonLate.pieceOffsetY, 3.125)
  near(argonLate.pieceRotationDeg, 1.25)
  near(argonLate.pieceAlpha, 0.5)
  const def = judgementTextAt('default', HitResult.Miss, 1000, 1400)!
  near(def.pieceOffsetY, 3.125)
  near(def.textScaleX, 0.85)
  assert.equal(def.text, 'MISS')
})

// ---------------------------------------------------------------------------------------------
// miss：DrawableHitCircle.cs:220-222、DrawableSlider.cs:355、DrawableSliderTail.cs:104-106、
//       DrawableSliderRepeat.cs:96,106-108、DrawableSliderTick.cs:19,90-91
// ---------------------------------------------------------------------------------------------

test('missAlphaAt：圆 100ms 线性、滑条身体 240ms、尾 100ms、重复点 min(300,SpanDuration)、tick 150ms OutQuint', () => {
  near(missAlphaAt('circle', 1000, 999), 1)
  near(missAlphaAt('circle', 1000, 1050), 0.5)
  near(missAlphaAt('circle', 1000, 1100), 0)
  near(missAlphaAt('sliderBody', 1000, 1120), 0.5)
  near(missAlphaAt('sliderTail', 1000, 1050), 0.5)
  near(missAlphaAt('sliderRepeat', 1000, 1150), 0.5) // span 缺省为 ∞ → 300
  near(missAlphaAt('sliderRepeat', 1000, 1100, 200), 0.5) // min(300,200)=200
  near(missAlphaAt('sliderRepeat', 1000, 1100, 500), 1 - 100 / 300) // min(300,500)=300
  near(missAlphaAt('sliderTick', 1000, 1075), 0.03125)
})

// ---------------------------------------------------------------------------------------------
// Argon 命中圈：ArgonMainCirclePiece.cs:158-233
// ---------------------------------------------------------------------------------------------

test('argonHitCircleAt：击中开始的各项值（光效开）', () => {
  const t0 = argonHitCircleAt(1000, true, 1000)
  near(t0.numberAlpha, 1)
  near(t0.borderSizeRatio, 1)
  near(t0.outerGradientSizeRatio, 1) // 延迟 12.5ms 才开始
  near(t0.flashAlpha, 0)
  near(t0.wholeAlpha, 1)
  near(argonHitCircleAt(1000, true, 1037.5).numberAlpha, 0.5) // FadeOut(75)
  near(argonHitCircleAt(1000, true, 1075).flashAlpha, 0.96875) // FadeTo(1,150,OutQuint)
  near(argonHitCircleAt(1000, true, 1400).borderSizeRatio, 0.8) // 400ms 后到 0.8
  near(argonHitCircleAt(1000, true, 1400).wholeAlpha, 0.25) // FadeOut(800,OutQuad)，OutQuad(0.5)=0.75
  near(argonHitCircleAt(1000, true, 1800).wholeAlpha, 0)
  near(argonHitCircleAt(1000, true, 1150).fillAlpha, 0)
  near(argonHitCircleAt(1000, true, 1150).kiaiAlpha, 0)
  near(argonHitCircleAt(1000, true, 1092.5).outerGradientWhite, 1)
  near(argonHitCircleAt(1000, true, 1092.5).outerGradientAlpha, 1)
  near(argonHitCircleAt(1000, true, 1242.5).outerGradientAlpha, 0)
})

test('argonHitCircleAt：光效关时闪光在 150ms 到峰值、再 150ms 淡出；整圈 640ms 淡出', () => {
  near(argonHitCircleAt(1000, false, 1150).flashAlpha, 1)
  near(argonHitCircleAt(1000, false, 1225).flashAlpha, 0.03125)
  near(argonHitCircleAt(1000, false, 1320).wholeAlpha, 0.25) // 640ms 的中点
  near(argonHitCircleAt(1000, false, 1640).wholeAlpha, 0)
})

// ---------------------------------------------------------------------------------------------
// Argon 滑条 tick miss 圆点：ArgonJudgementPieceSliderTickMiss.cs:41-47；OsuArgonSkinTransformer.cs:36-38
// ---------------------------------------------------------------------------------------------

test('argonTickMissAt：τ=0、75、150、300、600、601 的缩放与透明度，判定前为 null', () => {
  // 手算（官方常数）：
  //   缩放：ScaleTo(1.4f) 瞬时，ScaleTo(1f, 150, Easing.Out)。Easing.Out(t) = t·(2−t)（DefaultEasingFunction.cs:52）。
  //         缩放 = 1.4 + (1 − 1.4)·Out(τ/150)，τ ≥ 150 时为 1。
  //   透明度：FadeOutFromOne(600)，默认 Easing.None（线性，TransformableExtensions.cs:315）。透明度 = 1 − τ/600，τ ≥ 600 时为 0。
  const at = (tMs: number) => argonTickMissAt(HitResult.LargeTickMiss, 1000, tMs)!
  // τ=0：Out(0)=0 → 缩放 1.4；透明度 1
  near(at(1000).scale, 1.4)
  near(at(1000).alpha, 1)
  // τ=75：t=0.5，Out(0.5)=0.5·1.5=0.75 → 缩放 1.4 − 0.4·0.75 = 1.1；透明度 1 − 75/600 = 0.875
  near(at(1075).scale, 1.1)
  near(at(1075).alpha, 0.875)
  // τ=150：t=1，Out(1)=1 → 缩放 1.4 − 0.4 = 1；透明度 1 − 150/600 = 0.75
  near(at(1150).scale, 1)
  near(at(1150).alpha, 0.75)
  // τ=300：缩放 1；透明度 1 − 300/600 = 0.5
  near(at(1300).scale, 1)
  near(at(1300).alpha, 0.5)
  // τ=600：透明度到 0；τ=601：仍为 0，缩放 1
  near(at(1600).alpha, 0)
  near(at(1601).alpha, 0)
  near(at(1601).scale, 1)
  // 判定时刻之前为 null
  assert.equal(argonTickMissAt(HitResult.LargeTickMiss, 1000, 999), null)
})

test('argonTickMissAt：IgnoreMiss 同一条曲线；其他判定返回 null（只对 LargeTickMiss、IgnoreMiss 成立）', () => {
  // IgnoreMiss 与 LargeTickMiss 走同一个 PlayAnimation：τ=75 缩放 1.1、透明度 0.875（手算同上）
  const ignore = argonTickMissAt(HitResult.IgnoreMiss, 1000, 1075)!
  near(ignore.scale, 1.1)
  near(ignore.alpha, 0.875)
  // 普通 Miss、普通命中、tick 命中都不是圆点
  assert.equal(argonTickMissAt(HitResult.Miss, 1000, 1075), null)
  assert.equal(argonTickMissAt(HitResult.Great, 1000, 1075), null)
  assert.equal(argonTickMissAt(HitResult.LargeTickHit, 1000, 1075), null)
})

// ---------------------------------------------------------------------------------------------
// 17b S2b：边框颜色变换（ArgonMainCirclePiece.cs:185-191）、竖向 alpha 拆层、线性空间颜色插值（Interpolation.cs:224-281）
// ---------------------------------------------------------------------------------------------

test('argonBorderColourAt：800 ms 线性，上端 alpha 1 → 0.5、下端 1 → 0，混合比例 0 → 1；命中前、命中后停在端点', () => {
  // 手算（官方 :188-191）：命中时刻 H = 1000。起点白（alpha 1），终点 GradientVertical(accent.Opacity(0.5), accent.Opacity(0))，缓动缺省 None。
  //   p = (t − H) / 800。上端 alpha = 1 + (0.5 − 1)·p；下端 alpha = 1 + (0 − 1)·p。
  const at = (t: number) => argonBorderColourAt(1000, t)
  for (const t of [900, 1000]) {
    near(at(t).colourMix, 0)
    near(at(t).topAlpha, 1)
    near(at(t).bottomAlpha, 1)
  }
  // t = 1400：p = 0.5 → 上端 0.75，下端 0.5
  near(at(1400).colourMix, 0.5)
  near(at(1400).topAlpha, 0.75)
  near(at(1400).bottomAlpha, 0.5)
  // t = 1200：p = 0.25 → 上端 0.875，下端 0.75
  near(at(1200).topAlpha, 0.875)
  near(at(1200).bottomAlpha, 0.75)
  // t = 1800 及之后：p = 1 → 上端 0.5，下端 0
  for (const t of [1800, 2500]) {
    near(at(t).colourMix, 1)
    near(at(t).topAlpha, 0.5)
    near(at(t).bottomAlpha, 0)
  }
})

test('splitVerticalAlpha：两层（flat 与纹理自带 1→0 竖向渐变的 gradient，normal 叠加）在上、中、下三处正好是线性渐变', () => {
  // 叠加后的 alpha(y) = 1 − (1 − flat)·(1 − gradient·(1 − y))，y 上 0、下 1。
  const composite = (flat: number, gradient: number, y: number) => 1 - (1 - flat) * (1 - gradient * (1 - y))
  // (top, bottom) = (0.75, 0.5)：flat = 0.5，gradient = (0.75 − 0.5) / (1 − 0.5) = 0.5
  //   y=0：1 − 0.5·(1 − 0.5) = 0.75；y=1：1 − 0.5·1 = 0.5；y=0.5：1 − 0.5·(1 − 0.25) = 0.625（= 两端的中点）
  const a = splitVerticalAlpha(0.75, 0.5)
  near(a.flat, 0.5)
  near(a.gradient, 0.5)
  near(composite(a.flat, a.gradient, 0), 0.75)
  near(composite(a.flat, a.gradient, 0.5), 0.625)
  near(composite(a.flat, a.gradient, 1), 0.5)
  // 终态 (0.5, 0)：flat = 0，gradient = 0.5 / 1 = 0.5 → y=0 为 0.5，y=1 为 0
  const b = splitVerticalAlpha(0.5, 0)
  near(b.flat, 0)
  near(b.gradient, 0.5)
  near(composite(b.flat, b.gradient, 0), 0.5)
  near(composite(b.flat, b.gradient, 1), 0)
  // 起点 (1, 1)：整条 1，gradient 取 0（不除以 0）
  const c = splitVerticalAlpha(1, 1)
  near(c.flat, 1)
  near(c.gradient, 0)
})

test('lerpColourViaLinearRgb：线性 RGB 里插值（Interpolation.cs:249-281），两端与钳位', () => {
  // 手算：白 → 黑 t = 0.5：线性 0.5 → sRGB 1.055·0.5^(1/2.4) − 0.055 = 0.7354 → ×255 = 187.5 → 188 = 0xbc。
  assert.equal(lerpColourViaLinearRgb(0xffffff, 0x000000, 0.5), 0xbcbcbc)
  // 红 → 蓝 t = 0.5：R 线性 1 → 0 取 0.5 → 0xbc；G 恒 0；B 线性 0 → 1 取 0.5 → 0xbc。
  assert.equal(lerpColourViaLinearRgb(0xff0000, 0x0000ff, 0.5), 0xbc00bc)
  // 两端与钳位
  assert.equal(lerpColourViaLinearRgb(0x336699, 0xffffff, 0), 0x336699)
  assert.equal(lerpColourViaLinearRgb(0x336699, 0xffffff, 1), 0xffffff)
  assert.equal(lerpColourViaLinearRgb(0x336699, 0xffffff, -3), 0x336699)
  assert.equal(lerpColourViaLinearRgb(0x336699, 0xffffff, 7), 0xffffff)
  // 两端相同：不变
  assert.equal(lerpColourViaLinearRgb(0x336699, 0x336699, 0.37), 0x336699)
})

// ---------------------------------------------------------------------------------------------
// Argon 判定环爆：ArgonJudgementPiece.cs:101-169
// ---------------------------------------------------------------------------------------------

test('argonRingExplosionSpec：Meh 3 小环 × 0.3、Ok / Good 4 小环 × 0.6、Great / Perfect 4 小 + 4 大 × 1；非命中为 null', () => {
  // :103 travel = 52；:122-137 的分支。
  assert.deepEqual(argonRingExplosionSpec(HitResult.Meh), { smallCount: 3, largeCount: 0, travel: 15.6 })
  assert.deepEqual(argonRingExplosionSpec(HitResult.Ok), { smallCount: 4, largeCount: 0, travel: 31.2 })
  assert.deepEqual(argonRingExplosionSpec(HitResult.Good), { smallCount: 4, largeCount: 0, travel: 31.2 })
  assert.deepEqual(argonRingExplosionSpec(HitResult.Great), { smallCount: 4, largeCount: 4, travel: 52 })
  assert.deepEqual(argonRingExplosionSpec(HitResult.Perfect), { smallCount: 4, largeCount: 4, travel: 52 })
  assert.equal(argonRingExplosionSpec(HitResult.Miss), null)
  assert.equal(argonRingExplosionSpec(HitResult.LargeTickMiss), null)
  // 命中类但 switch 没有分支（滑条 tick）：环爆建出来了，环数为 0
  assert.deepEqual(argonRingExplosionSpec(HitResult.LargeTickHit), { smallCount: 0, largeCount: 0, travel: 52 })
})

test('drawArgonRingExplosion：固定随机序列下每个环的方向（0..360 弧度直取）与距离（travel/2..travel），顺序为先方向后距离、小环在前', () => {
  const seq = [0.25, 0.5, 0, 1, 0.75, 0.2]
  let i = 0
  const random = () => seq[i++ % seq.length]!
  const out: ArgonRingDraw[] = []
  // Ok：4 个小环，travel 31.2。每个环抽两个数：方向 = 360·u1，距离 = 15.6 + 15.6·u2。
  drawArgonRingExplosion({ smallCount: 4, largeCount: 0, travel: 31.2 }, random, out)
  assert.equal(out.length, 4)
  // 环 0：u = 0.25、0.5 → 方向 90，距离 15.6 + 7.8 = 23.4
  near(out[0]!.directionRad, 90)
  near(out[0]!.distance, 23.4)
  // 环 1：u = 0、1 → 方向 0，距离 15.6 + 15.6 = 31.2
  near(out[1]!.directionRad, 0)
  near(out[1]!.distance, 31.2)
  // 环 2：u = 0.75、0.2 → 方向 270，距离 15.6 + 3.12 = 18.72
  near(out[2]!.directionRad, 270)
  near(out[2]!.distance, 18.72)
  // 环 3：序列绕回：u = 0.25、0.5 → 同环 0
  near(out[3]!.directionRad, 90)
  near(out[3]!.distance, 23.4)
  // 数组复用：再抽一次 Meh（3 个环，travel 15.6），长度缩成 3，元素对象还是原来那几个。序列从头：环 0 的距离 = 7.8 + 7.8·0.5 = 11.7
  const first = out[0]!
  i = 0
  drawArgonRingExplosion({ smallCount: 3, largeCount: 0, travel: 15.6 }, random, out)
  assert.equal(out.length, 3)
  assert.equal(out[0], first)
  near(out[0]!.distance, 11.7)
})

test('argonRingPositionAt / argonRingExplosionAlphaAt：0.3 倍距离起、600 ms OutQuint 到完整距离；整体 1000 ms OutQuint 淡出', () => {
  // 方向 0（朝 +x），距离 40，命中时刻 H = 1000。起点 x = 40·0.3 = 12。OutQuint(0.5) = 1 − 0.5^5 = 0.96875。
  const at = (t: number) => argonRingPositionAt(0, 40, 1000, t)
  near(at(1000).x, 12)
  near(at(1300).x, 12 + 28 * 0.96875) // 39.125
  near(at(1600).x, 40)
  near(at(2500).x, 40)
  near(at(1300).y, 0)
  // 方向 π/2（朝 +y，弧度直取）：cos ≈ 0、sin = 1 → y 同上
  const down = argonRingPositionAt(Math.PI / 2, 40, 1000, 1600)
  near(down.x, 0)
  near(down.y, 40)
  // 整体透明度：1 − OutQuint(p)：t = 1000 为 1；t = 1500（p = 0.5）为 1 − 0.96875 = 0.03125；t = 2000 为 0
  near(argonRingExplosionAlphaAt(1000, 1000), 1)
  near(argonRingExplosionAlphaAt(1000, 1500), 0.03125)
  near(argonRingExplosionAlphaAt(1000, 2000), 0)
})

// ---------------------------------------------------------------------------------------------
// 转盘：RPM 取整、淡入、完成态几何
// ---------------------------------------------------------------------------------------------

test('spinnerRpmText：向零截断取整，负数与非有限值', () => {
  assert.equal(spinnerRpmText(523.7), '523')
  assert.equal(spinnerRpmText(-12.9), '-12')
  assert.equal(spinnerRpmText(-0.4), '0')
  assert.equal(spinnerRpmText(Number.NaN), '0')
})

test('spinnerRpmAlpha：开始转之后按 TimeFadeIn 线性淡入，之前为 0', () => {
  near(spinnerRpmAlpha(1000, 1200, 400), 0.5)
  near(spinnerRpmAlpha(1000, 900, 400), 0)
  near(spinnerRpmAlpha(1000, 1500, 400), 1)
  near(spinnerRpmAlpha(null, 2000, 400), 0)
})

test('argonSpinnerGeometry / defaultSpinnerDiscColourKey：完成态的几何与颜色（ArgonSpinnerRingArc.cs:17-20,47-48）', () => {
  const idle = argonSpinnerGeometry(false)
  near(idle.ringFill, 0.31)
  near(idle.ringInnerRadius, 0.02)
  near(idle.progressBackgroundAlpha, 1)
  const done = argonSpinnerGeometry(true)
  near(done.ringFill, 0.5)
  near(done.ringInnerRadius, 0.044)
  near(done.progressBackgroundAlpha, 0)
  assert.equal(defaultSpinnerDiscColourKey(true), 'yellowLight')
  assert.equal(defaultSpinnerDiscColourKey(false), 'blueDark')
})

test('argonBorderSizeAt：起点 128，终点 128 × 0.8 + 4.4138 = 106.8138（边框厚度补在尺寸里，不是 102.4）；中间按 OutElasticHalf', () => {
  // 手算：BORDER_THICKNESS = 128 × 2/58 = 4.41379；终点 = 102.4 + 4.41379 = 106.81379。
  const at = (t: number) => argonBorderSizeAt(1000, t)
  assert.equal(at(900), 128, '命中前停在 128')
  assert.equal(at(1000), 128, '命中那一刻 128')
  assert.ok(Math.abs(at(1400) - 106.81379) < 1e-4, `400 ms 后 ${at(1400)}`)
  assert.ok(Math.abs(at(5000) - 106.81379) < 1e-4, '之后停在终点')
  // 中间：OutElasticHalf(p) = 2^(−10p) · sin((0.5p − 0.075) · 2π / 0.3) + 1 − offset·p（framework DefaultEasingFunction.cs:129-130），
  //   offset = 2^(−10) · sin((0.5 − 0.075) · 2π / 0.3)：sin(8.9012) = sin(2.6180) = 0.5，offset = 0.00048828（让 p = 1 时正好回到 1）。
  //   p = 0.25：2^(−2.5) = 0.1767767；sin((0.125 − 0.075) · 20.94395) = sin(1.0471976) = 0.8660254；乘积 0.1530931；再减 0.00048828 × 0.25 = 0.00012207；e = 1.152971。
  //   尺寸 = 128 + (106.81379 − 128) × 1.152971 = 128 − 21.18621 × 1.152971 = 128 − 24.42709 = 103.57291。
  assert.ok(Math.abs(at(1100) - 103.57291) < 1e-3, `100 ms 处 ${at(1100)}`)
})

// ---------------------------------------------------------------------------------------------
// 17b S2b-F1：编译一次、逐帧只读（followCircleInto）与「写进复用对象」的读数（write*）
// ---------------------------------------------------------------------------------------------

test('跟随圈：编译一次的时间线在任意时刻的读数 = 只折叠不晚于该时刻的事件的结果（含乱序输入、同时刻事件、end 之后的事件）', () => {
  const scripts: Array<Array<{ kind: 'press' | 'release' | 'end' | 'tick'; timeMs: number }>> = [
    [
      { kind: 'press', timeMs: 100 },
      { kind: 'tick', timeMs: 400 },
      { kind: 'tick', timeMs: 700 },
      { kind: 'release', timeMs: 900 },
      { kind: 'press', timeMs: 1000 },
      { kind: 'end', timeMs: 1500 },
      { kind: 'press', timeMs: 1600 }, // end 之后不再响应
    ],
    // 乱序输入：按（时刻、输入顺序）排。
    [
      { kind: 'tick', timeMs: 400 },
      { kind: 'release', timeMs: 900 },
      { kind: 'press', timeMs: 100 },
      { kind: 'end', timeMs: 1500 },
    ],
    // 同一时刻三个事件：输入顺序在前的先处理。
    [
      { kind: 'press', timeMs: 100 },
      { kind: 'release', timeMs: 100 },
      { kind: 'press', timeMs: 100 },
    ],
    [],
  ]
  const out = { scale: 0, alpha: 0 }
  const ref = { scale: 0, alpha: 0 }
  for (const events of scripts) {
    const timeline = compileFollowCircle(events)
    for (let t = -50; t <= 2000; t += 7) {
      followCircleInto(timeline, t, out)
      // 参照：只把不晚于 t 的事件交给编译，再读 t（这就是旧 `followCircleAt` 的做法：遇到晚于 t 的事件就停）。
      followCircleInto(compileFollowCircle(events.filter((e) => e.timeMs <= t)), t, ref)
      near(out.scale, ref.scale, 1e-12)
      near(out.alpha, ref.alpha, 1e-12)
      const wrapped = followCircleAt(events, t)
      near(wrapped.scale, ref.scale, 1e-12)
      near(wrapped.alpha, ref.alpha, 1e-12)
    }
  }
})

test('跟随圈：followCircleTimelineMatches 按调用方给的顺序逐项比种类与时刻，长度、种类、时刻、顺序任一不同都判不同', () => {
  const events = [
    { kind: 'press' as const, timeMs: 100 },
    { kind: 'tick' as const, timeMs: 400 },
  ]
  const timeline = compileFollowCircle(events)
  assert.equal(followCircleTimelineMatches(timeline, events), true)
  assert.equal(followCircleTimelineMatches(timeline, [{ kind: 'press', timeMs: 100 }, { kind: 'tick', timeMs: 400 }]), true, '内容相同的另一份数组也算相同')
  assert.equal(followCircleTimelineMatches(timeline, [events[0]!]), false, '少一个')
  assert.equal(followCircleTimelineMatches(timeline, [...events, { kind: 'release', timeMs: 900 }]), false, '多一个')
  assert.equal(followCircleTimelineMatches(timeline, [events[0]!, { kind: 'tick', timeMs: 401 }]), false, '时刻不同')
  assert.equal(followCircleTimelineMatches(timeline, [events[0]!, { kind: 'release', timeMs: 400 }]), false, '种类不同')
  assert.equal(followCircleTimelineMatches(timeline, [events[1]!, events[0]!]), false, '顺序不同')
})

test('write* 写进同一个复用对象：先写一个状态再写另一个，结果与各自新建的一致（不残留上一次的字段）', () => {
  // 判定文字：Miss（缩放 / 下落 / 旋转都有值）之后写默认皮肤的 Great（这些字段要回到 1 / 0 / 0）。
  const text = { text: '', pieceAlpha: 0, pieceScale: 1, pieceOffsetY: 0, pieceRotationDeg: 0, textAlpha: 1, textScaleX: 1, textScaleY: 1 }
  assert.equal(writeJudgementText(text, 'argon', HitResult.Miss, 1000, 1050), true)
  assert.deepEqual(text, judgementTextAt('argon', HitResult.Miss, 1000, 1050))
  assert.equal(writeJudgementText(text, 'default', HitResult.Great, 2000, 2300), true)
  assert.deepEqual(text, judgementTextAt('default', HitResult.Great, 2000, 2300))
  // 不出字的判定、判定前：返回 false（调用方不读 out）。
  assert.equal(writeJudgementText(text, 'argon', HitResult.LargeTickHit, 2000, 2300), false)
  assert.equal(writeJudgementText(text, 'argon', HitResult.Great, 2000, 1999), false)
  // tick miss 圆点。
  const dot = { scale: 0, alpha: 0 }
  assert.equal(writeArgonTickMiss(dot, HitResult.LargeTickMiss, 1000, 1075), true)
  assert.deepEqual(dot, argonTickMissAt(HitResult.LargeTickMiss, 1000, 1075))
  assert.equal(writeArgonTickMiss(dot, HitResult.Great, 1000, 1075), false)
  assert.equal(writeArgonTickMiss(dot, HitResult.IgnoreMiss, 1000, 999), false)
  // 环的位置。
  const pos = { x: 0, y: 0 }
  writeArgonRingPosition(pos, 1.2, 40, 1000, 1100)
  assert.deepEqual(pos, argonRingPositionAt(1.2, 40, 1000, 1100))
  writeArgonRingPosition(pos, 4, 10, 1000, 1500)
  assert.deepEqual(pos, argonRingPositionAt(4, 10, 1000, 1500))
  // 命中圈各层：光效开 / 关两种、命中前后。
  const hit = {
    numberAlpha: 9,
    fillAlpha: 9,
    borderSizeRatio: 9,
    kiaiSizeRatio: 9,
    kiaiAlpha: 9,
    outerGradientSizeRatio: 9,
    outerGradientWhite: 9,
    outerGradientAlpha: 9,
    flashAlpha: 9,
    wholeAlpha: 9,
  }
  for (const [lighting, t] of [
    [true, 1100],
    [false, 1200],
    [true, 900],
    [false, 5000],
  ] as const) {
    writeArgonHitCircle(hit, 1000, lighting, t)
    assert.deepEqual(hit, argonHitCircleAt(1000, lighting, t))
  }
  // 边框颜色与竖向 alpha 拆分。
  const colour = { colourMix: 9, topAlpha: 9, bottomAlpha: 9 }
  const split = { flat: 9, gradient: 9 }
  for (const t of [900, 1000, 1200, 1800, 3000]) {
    writeArgonBorderColour(colour, 1000, t)
    assert.deepEqual(colour, argonBorderColourAt(1000, t))
    splitVerticalAlphaInto(split, colour.topAlpha, colour.bottomAlpha)
    assert.deepEqual(split, splitVerticalAlpha(colour.topAlpha, colour.bottomAlpha))
  }
})

test('打击动画关：圆圈整体 60 ms Easing.Out 淡出（#10 A4，e643ee3 `DrawableHitCircle.cs:217-222`）', () => {
  // OutQuad：进度 p = t(2 - t)。t = 0.5 -> 0.75 -> alpha 0.25；t = 0.25 -> 0.4375 -> alpha 0.5625。
  near(hitAnimationsOffFadeAlpha(1000, 999), 1)
  near(hitAnimationsOffFadeAlpha(1000, 1000), 1)
  near(hitAnimationsOffFadeAlpha(1000, 1015), 0.5625)
  near(hitAnimationsOffFadeAlpha(1000, 1030), 0.25)
  near(hitAnimationsOffFadeAlpha(1000, 1060), 0)
  near(hitAnimationsOffFadeAlpha(1000, 5000), 0)
})
