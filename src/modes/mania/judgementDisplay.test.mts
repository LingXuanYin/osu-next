// 20h 段 2：judgementDisplay.ts 的单测（mania 判定字的纯函数）。
//
// 期望值一律写成数字字面量，旁边注释写出算式；不 import 生产模块的常数或缓动来算期望（避免自己验自己）。
// 数值比较用 |a − b| < 1e-6，不用 assert.equal 比浮点。
// 检查点来源：20h-evidence/seg1/notes-03-design.txt §2 (c)–(i)；常数已对 pinned-b11b274d 原文核过，见实现文件的常数表。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import {
  judgementText,
  judgementLifetimeMs,
  judgementFrame,
  legacyFrameIndex,
  judgementCentreY,
  judgementRings,
} from './judgementDisplay.ts'

const EPS = 1e-6

function near(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${what}：实际 ${actual}，期望 ${expected}`)
}

// 按序给出 randomUnit 的取值。多取会抛错；少取由 calls() 断言。
function sequence(values: readonly number[]): { next: () => number; calls: () => number } {
  let i = 0
  return {
    next: () => {
      if (i >= values.length) throw new Error(`randomUnit 被调用超过 ${values.length} 次`)
      return values[i++]!
    },
    calls: () => i,
  }
}

type RingWant = { readonly angle: number; readonly distance: number; readonly size: number }

function checkRings(
  rings: ReadonlyArray<{ readonly angleRad: number; readonly distance: number; readonly size: number; readonly thickness: number }>,
  want: readonly RingWant[],
): void {
  assert.equal(rings.length, want.length, '环的个数')
  want.forEach((w, i) => {
    near(rings[i]!.angleRad, w.angle, `环 ${i} 角度（弧度）`)
    near(rings[i]!.distance, w.distance, `环 ${i} 距离`)
    assert.equal(rings[i]!.size, w.size, `环 ${i} 直径`)
    assert.equal(rings[i]!.thickness, 4, `环 ${i} 粗细`)
  })
}

// —— 文字与生存期 ——

test('judgementText：六个判定结果各有文字；IgnoreHit、IgnoreMiss、ComboBreak、None 返回 null', () => {
  assert.equal(judgementText(HitResult.Perfect), 'PERFECT')
  assert.equal(judgementText(HitResult.Great), 'GREAT')
  assert.equal(judgementText(HitResult.Good), 'GOOD')
  assert.equal(judgementText(HitResult.Ok), 'OK')
  assert.equal(judgementText(HitResult.Meh), 'MEH')
  assert.equal(judgementText(HitResult.Miss), 'MISS')
  assert.equal(judgementText(HitResult.IgnoreHit), null)
  assert.equal(judgementText(HitResult.IgnoreMiss), null)
  assert.equal(judgementText(HitResult.ComboBreak), null)
  assert.equal(judgementText(HitResult.None), null)
})

test('judgementLifetimeMs：argon 800（FadeOutFromOne(800)），legacy 220（20 + 160 + 40）', () => {
  assert.equal(judgementLifetimeMs('argon'), 800)
  assert.equal(judgementLifetimeMs('legacy'), 220)
})

test('judgementFrame：不出判定字的结果返回不可见的帧（alpha 0、没有环）', () => {
  for (const family of ['argon', 'legacy'] as const) {
    const f = judgementFrame({ result: HitResult.IgnoreHit, family, ageMs: 0 })
    near(f.alpha, 0, `${family} 的 alpha`)
    near(f.ringAlpha, 0, `${family} 的 ringAlpha`)
  }
})

// —— Argon 命中（检查点 (c)） ——

test('argon 命中 t=0：件 alpha 1、文字 1、环 alpha 1、环位置比例 0.3（起点）', () => {
  const f = judgementFrame({ result: HitResult.Perfect, family: 'argon', ageMs: 0 })
  near(f.scale, 1, '件 scale 命中不缩放')
  near(f.childScale, 1, '文字 childScale = 1 + 0.4 × OutQuint(0)，OutQuint(0) = (0 − 1)^5 + 1 = 0')
  near(f.alpha, 1, '件 alpha = 1 − 0/800')
  near(f.offsetY, 0, '命中不漂移')
  near(f.rotationDeg, 0, '命中不转')
  near(f.ringAlpha, 1, '环 alpha = 1 − OutQuint(0/1000) = 1 − 0')
  near(f.ringTravelFraction, 0.3, '环位置比例 = 0.3 + 0.7 × OutQuint(0) = 0.3')
})

test('argon 命中 t=400：文字 1.28614879、件 alpha 0.5、环 alpha 0.07776、环位置比例 0.99711934', () => {
  const f = judgementFrame({ result: HitResult.Great, family: 'argon', ageMs: 400 })
  // 文字 = 1 + 0.4 × OutQuint(400/1800)；OutQuint(2/9) = (2/9 − 1)^5 + 1 = 1 − (7/9)^5 = 1 − 16807/59049 = 0.71537198
  near(f.childScale, 1.28614879, '文字 childScale')
  // 件 alpha = 1 − 400/800
  near(f.alpha, 0.5, '件 alpha')
  // 环 alpha = 1 − OutQuint(400/1000) = 1 − OutQuint(0.4) = 1 − (1 − 0.6^5) = 0.6^5 = 0.07776
  near(f.ringAlpha, 0.07776, '环 alpha')
  // 环位置比例 = 0.3 + 0.7 × OutQuint(400/600)；OutQuint(2/3) = 1 − (1/3)^5 = 242/243；0.3 + 0.7 × 242/243 = 0.99711934
  near(f.ringTravelFraction, 0.99711934, '环位置比例')
  near(f.scale, 1, '件 scale')
  near(f.offsetY, 0, '命中不漂移')
  near(f.rotationDeg, 0, '命中不转')
})

test('argon 命中：超过终点钳在终值（t=5000：文字 1.4、件 alpha 0、环 alpha 0、环位置比例 1）', () => {
  const f = judgementFrame({ result: HitResult.Perfect, family: 'argon', ageMs: 5000 })
  near(f.childScale, 1.4, '文字 = 1 + 0.4 × OutQuint(1) = 1.4')
  near(f.alpha, 0, '件 alpha = 1 − 800/800 = 0')
  near(f.ringAlpha, 0, '环 alpha = 1 − OutQuint(1) = 0')
  near(f.ringTravelFraction, 1, '环位置比例 = 0.3 + 0.7 × OutQuint(1) = 1')
})

// —— Argon Miss（检查点 (d)） ——

test('argon Miss t=0：件 scale 1.6、不漂、不转、alpha 1、没有环，文字不动', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'argon', ageMs: 0 })
  near(f.scale, 1.6, '件 scale = 1.6')
  near(f.childScale, 1, '文字不放大（Miss 分支没有 JudgementText 的 ScaleTo）')
  near(f.alpha, 1, '件 alpha = 1')
  near(f.offsetY, 0, '漂移 = 100 × InQuint(0) = 0')
  near(f.rotationDeg, 0, '转角 = 40 × InQuint(0) = 0')
  near(f.ringAlpha, 0, 'Miss 没有环')
  near(f.ringTravelFraction, 0, 'Miss 没有环')
})

test('argon Miss t=50：件 scale 1.45（1.6 − 0.6 × In(0.5)，In(p) = p²）', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'argon', ageMs: 50 })
  // scale = 1.6 + (1 − 1.6) × In(50/100) = 1.6 − 0.6 × 0.25 = 1.45
  near(f.scale, 1.45, '件 scale')
})

test('argon Miss t=100：件 scale 已到 1', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'argon', ageMs: 100 })
  near(f.scale, 1, '件 scale = 1.6 − 0.6 × In(1) = 1')
})

test('argon Miss t=400：漂移 3.125、转角 1.25、alpha 0.5，没有环', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'argon', ageMs: 400 })
  // 漂移 = 100 × InQuint(400/800) = 100 × 0.5^5 = 3.125（向下漂 100，官方 MoveToOffset(0, 100)，不随方向）
  near(f.offsetY, 3.125, '漂移')
  // 转角 = 40 × InQuint(0.5) = 40 × 0.03125 = 1.25
  near(f.rotationDeg, 1.25, '转角')
  // alpha = 1 − 400/800
  near(f.alpha, 0.5, '件 alpha')
  near(f.scale, 1, '件 scale 已到 1')
  near(f.ringAlpha, 0, 'Miss 没有环')
})

test('argon Miss：超过终点钳在终值（t=5000：漂移 100、转角 40、alpha 0）', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'argon', ageMs: 5000 })
  near(f.offsetY, 100, '漂移 = 100 × InQuint(1) = 100')
  near(f.rotationDeg, 40, '转角 = 40 × InQuint(1) = 40')
  near(f.alpha, 0, 'alpha = 1 − 800/800 = 0')
})

// —— 旧版命中（检查点 (e)） ——

test('legacy 命中：件 alpha 先 OutQuad 淡入 20 ms，180 ms 前保持 1，In 40 ms 淡出，220 ms 为 0', () => {
  const alphaAt = (ageMs: number): number => judgementFrame({ result: HitResult.Great, family: 'legacy', ageMs }).alpha
  // [0,20)：OutQuad(t/20) = p(2 − p)
  near(alphaAt(0), 0, 'alpha(0) = OutQuad(0) = 0')
  near(alphaAt(10), 0.75, 'alpha(10) = OutQuad(0.5) = 0.5 × 1.5 = 0.75')
  // [20,180)：1
  near(alphaAt(100), 1, 'alpha(100) = 1（保持段）')
  // [180,220)：1 − In((t − 180)/40)
  near(alphaAt(200), 0.75, 'alpha(200) = 1 − In(0.5) = 1 − 0.25 = 0.75')
  near(alphaAt(220), 0, 'alpha(220) = 0（生存期终点）')
})

test('legacy 命中：子件 scale 分段（0.8→1 线性 40 ms；40 ms 瞬时 0.85；→0.7 线性 40 ms；保持 100 ms；→0.4 In 40 ms）', () => {
  const scaleAt = (ageMs: number): number => judgementFrame({ result: HitResult.Perfect, family: 'legacy', ageMs }).childScale
  near(scaleAt(0), 0.8, 'childScale(0) = 0.8')
  near(scaleAt(20), 0.9, 'childScale(20) = 0.8 + 0.2 × 20/40 = 0.9')
  near(scaleAt(39), 0.995, 'childScale(39) = 0.8 + 0.2 × 39/40 = 0.995')
  near(scaleAt(40), 0.85, 'childScale(40) = 0.85（瞬时跳到 0.85）')
  near(scaleAt(60), 0.775, 'childScale(60) = 0.85 − 0.15 × 20/40 = 0.775')
  near(scaleAt(80), 0.7, 'childScale(80) = 0.7')
  near(scaleAt(180), 0.7, 'childScale(180) = 0.7（保持段结束）')
  near(scaleAt(200), 0.625, 'childScale(200) = 0.7 − 0.3 × In(0.5) = 0.7 − 0.3 × 0.25 = 0.625')
  near(scaleAt(220), 0.4, 'childScale(220) = 0.4')
})

test('legacy 命中：件本身不缩放、不漂移、不转、没有环', () => {
  const f = judgementFrame({ result: HitResult.Ok, family: 'legacy', ageMs: 100 })
  near(f.scale, 1, '件 scale = 1')
  near(f.offsetY, 0, '不漂移')
  near(f.rotationDeg, 0, '命中不转')
  near(f.ringAlpha, 0, '旧版没有环')
  near(f.ringTravelFraction, 0, '旧版没有环')
})

test('legacy 命中：超过终点钳在终值（t=5000：alpha 0、子件 scale 0.4）', () => {
  const f = judgementFrame({ result: HitResult.Perfect, family: 'legacy', ageMs: 5000 })
  near(f.alpha, 0, 'alpha = 0')
  near(f.childScale, 0.4, 'childScale = 0.4')
})

// —— 旧版 Miss（检查点 (f)） ——

test('legacy Miss：子件 scale 1.2 → 1（100 ms Out），转角 R × Out(t/100)，R = 8', () => {
  const at = (ageMs: number) => judgementFrame({ result: HitResult.Miss, family: 'legacy', ageMs, legacyMissRotationDeg: 8 })
  const f0 = at(0)
  near(f0.childScale, 1.2, 'childScale(0) = 1.2')
  near(f0.rotationDeg, 0, 'rotationDeg(0) = 0')
  const f50 = at(50)
  // childScale = 1.2 + (1 − 1.2) × OutQuad(0.5) = 1.2 − 0.2 × 0.75 = 1.05
  near(f50.childScale, 1.05, 'childScale(50)')
  // rotationDeg = 8 × OutQuad(0.5) = 8 × 0.75 = 6
  near(f50.rotationDeg, 6, 'rotationDeg(50)')
  const f100 = at(100)
  near(f100.childScale, 1, 'childScale(100) = 1')
  near(f100.rotationDeg, 8, 'rotationDeg(100) = R')
  near(f100.offsetY, 0, '旧版 Miss 不漂移')
  // Miss 件的 alpha 与命中相同：OutQuad(10/20) = 0.75
  near(at(10).alpha, 0.75, 'alpha(10)')
  near(at(400).alpha, 0, '生存期 220 之后 alpha 0')
})

test('legacy Miss：没有传 legacyMissRotationDeg 时转角为 0', () => {
  const f = judgementFrame({ result: HitResult.Miss, family: 'legacy', ageMs: 100 })
  near(f.rotationDeg, 0, '缺省转角 0')
})

// —— 帧序号（缓动见 judgementFrame；帧长 50 见 ManiaLegacySkinTransformer.cs:198） ——

test('legacyFrameIndex：floor(age/50) mod N', () => {
  assert.equal(legacyFrameIndex(0, 4), 0)
  assert.equal(legacyFrameIndex(49, 4), 0) // floor(0.98) = 0
  assert.equal(legacyFrameIndex(50, 4), 1) // floor(1) = 1
  assert.equal(legacyFrameIndex(199, 4), 3) // floor(3.98) = 3
  assert.equal(legacyFrameIndex(200, 4), 0) // floor(4) = 4，4 mod 4 = 0
  assert.equal(legacyFrameIndex(260, 4), 1) // floor(5.2) = 5，5 mod 4 = 1
})

// —— 中心 y（检查点 (g)） ——

test('judgementCentreY argon：Down = hitLineY − 180（本仓 618 → 438），Up = hitLineY + 180（本仓 150 → 330）', () => {
  near(judgementCentreY({ direction: 'down', family: 'argon', hitLineY: 618 }), 438, 'argon Down：618 − 180')
  near(judgementCentreY({ direction: 'up', family: 'argon', hitLineY: 150 }), 330, 'argon Up：150 + 180')
})

test('judgementCentreY legacy，内容框高 768：Down = scorePosition，Up = 768 − scorePosition（hitLineY 不参与，传入值无关）', () => {
  const base = { family: 'legacy', frameHeight: 768, hitPosition: 124.8 } as const
  near(judgementCentreY({ ...base, direction: 'down', hitLineY: 618, scorePosition: 480 }), 480, 'legacy Down，scorePosition 480')
  near(judgementCentreY({ ...base, direction: 'up', hitLineY: 150, scorePosition: 480 }), 288, 'legacy Up：768 − 480')
  near(judgementCentreY({ ...base, direction: 'down', hitLineY: 618, scorePosition: 300 }), 300, 'legacy Down，scorePosition 300')
  near(judgementCentreY({ ...base, direction: 'up', hitLineY: 150, scorePosition: 300 }), 468, 'legacy Up：768 − 300')
})

test('judgementCentreY legacy，内容框高不是 768（48i：Minimum 填满画布，如 1280×1024 → 819.2）：两支各按自己的锚点跟着内容框走', () => {
  // 官方 `LegacyManiaJudgementPiece.cs:50-66`：hitPositionFromTop = 480 × 1.6 − hitPosition = 768 − 124.8 = 643.2，半值 321.6。父容器是 `HitPositionPaddedContainer`
  // （Down 底部、Up 顶部内边距 = hitPosition，`HitPositionPaddedContainer.cs:39-41`），铺满舞台（旧版舞台留白 0）= 内容框 [0, 819.2]。
  const base = { family: 'legacy', frameHeight: 819.2, hitPosition: 124.8 } as const
  // scorePosition 480 > 321.6：Down 锚在底（819.2 − 124.8），Y = 480 − 643.2 → 819.2 − 124.8 + 480 − 643.2 = 531.2；Up 锚在顶（124.8），Y = 643.2 − 480 → 288。
  near(judgementCentreY({ ...base, direction: 'down', hitLineY: 694.4, scorePosition: 480 }), 531.2, 'Down，scorePosition 480：随内容框下沿走')
  near(judgementCentreY({ ...base, direction: 'up', hitLineY: 124.8, scorePosition: 480 }), 288, 'Up，scorePosition 480：锚在顶，不变')
  // scorePosition 300 ≤ 321.6：Down 锚在顶，Y = 300 → 300；Up 锚在底，Y = −300 → 819.2 − 300 = 519.2。
  near(judgementCentreY({ ...base, direction: 'down', hitLineY: 694.4, scorePosition: 300 }), 300, 'Down，scorePosition 300：锚在顶，不变')
  near(judgementCentreY({ ...base, direction: 'up', hitLineY: 124.8, scorePosition: 300 }), 519.2, 'Up，scorePosition 300：随内容框下沿走')
})

// —— 环（检查点 (h)；随机源是固定序列：每个环先取角度、再取距离） ——

test('judgementRings Meh：3 个小环（直径 9），travel 15.6 = 52 × 0.3，距离 = 7.8 + 7.8 × u', () => {
  const rs = sequence([0, 0, 0.5, 0.5, 0.25, 0.25])
  const rings = judgementRings({ result: HitResult.Meh, randomUnit: rs.next })
  assert.equal(rs.calls(), 6, '每个环取两次：角度一次、距离一次')
  checkRings(rings, [
    // 角度 = 360 × 0 = 0；距离 = 15.6/2 + 15.6/2 × 0 = 7.8
    { angle: 0, distance: 7.8, size: 9 },
    // 角度 = 360 × 0.5 = 180；距离 = 7.8 + 7.8 × 0.5 = 11.7
    { angle: 180, distance: 11.7, size: 9 },
    // 角度 = 360 × 0.25 = 90；距离 = 7.8 + 7.8 × 0.25 = 9.75
    { angle: 90, distance: 9.75, size: 9 },
  ])
})

test('judgementRings Ok、Good：4 个小环（直径 9），travel 31.2 = 52 × 0.6，距离 = 15.6 + 15.6 × u', () => {
  for (const result of [HitResult.Ok, HitResult.Good]) {
    const rs = sequence([0, 0, 0.5, 0.5, 0.25, 0.75, 0.75, 0.25])
    const rings = judgementRings({ result, randomUnit: rs.next })
    assert.equal(rs.calls(), 8, '4 个环，每个两次')
    checkRings(rings, [
      // 距离 = 15.6 + 15.6 × 0 = 15.6
      { angle: 0, distance: 15.6, size: 9 },
      // 角度 180；距离 = 15.6 + 15.6 × 0.5 = 23.4
      { angle: 180, distance: 23.4, size: 9 },
      // 角度 90；距离 = 15.6 + 15.6 × 0.75 = 27.3
      { angle: 90, distance: 27.3, size: 9 },
      // 角度 270；距离 = 15.6 + 15.6 × 0.25 = 19.5
      { angle: 270, distance: 19.5, size: 9 },
    ])
  }
})

test('judgementRings Great、Perfect：4 个小环（直径 9）+ 4 个大环（直径 14），travel 52，距离 = 26 + 26 × u', () => {
  const values = [
    0, 0, // 小环 0：角度 0，距离 26 + 0 = 26
    0.5, 0.5, // 小环 1：角度 180，距离 26 + 13 = 39
    0.25, 0.75, // 小环 2：角度 90，距离 26 + 19.5 = 45.5
    0.75, 0.25, // 小环 3：角度 270，距离 26 + 6.5 = 32.5
    0.125, 0.5, // 大环 0：角度 45，距离 26 + 13 = 39
    0.625, 0, // 大环 1：角度 225，距离 26
    0.875, 0.875, // 大环 2：角度 315，距离 26 + 22.75 = 48.75
    0.375, 0.625, // 大环 3：角度 135，距离 26 + 16.25 = 42.25
  ]
  const want: RingWant[] = [
    { angle: 0, distance: 26, size: 9 },
    { angle: 180, distance: 39, size: 9 },
    { angle: 90, distance: 45.5, size: 9 },
    { angle: 270, distance: 32.5, size: 9 },
    { angle: 45, distance: 39, size: 14 },
    { angle: 225, distance: 26, size: 14 },
    { angle: 315, distance: 48.75, size: 14 },
    { angle: 135, distance: 42.25, size: 14 },
  ]
  for (const result of [HitResult.Great, HitResult.Perfect]) {
    const rs = sequence(values)
    const rings = judgementRings({ result, randomUnit: rs.next })
    assert.equal(rs.calls(), 16, '8 个环，每个两次')
    checkRings(rings, want)
  }
})

test('judgementRings：Miss 与其余结果返回空数组，且不取随机数', () => {
  for (const result of [HitResult.Miss, HitResult.IgnoreHit, HitResult.ComboBreak, HitResult.SmallTickHit]) {
    const rs = sequence([])
    assert.deepEqual(judgementRings({ result, randomUnit: rs.next }), [])
    assert.equal(rs.calls(), 0)
  }
})
