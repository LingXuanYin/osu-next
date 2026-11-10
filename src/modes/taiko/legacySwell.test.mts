// 39j：旧版摇铃 `LegacySwell` 的时间线与阻尼（`legacySwell.ts`）。期望值是对官方常数与缓动手算的字面数（OutQuad(x) = 1 − (1 − x)²；Out(x) = x(2 − x)），不由被测函数反算。
// 出处：`LegacySwell.cs`（LS）、`DrawableSwell.cs`（DS），pinned-b11b274d。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approachSizeAt, bodyAlphaAt, clearPoseAt, LegacySwellMotion, remainingText, remainingTextScaleTarget, SWELL_DISPLAY_POSITION, swellLifetimeEndMs, warningPoseAt } from './legacySwell.ts'

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol

test('39j 摇铃：偏移容器中心 = 摇铃中心 + (250, 100)（LS:24）', () => {
  assert.deepEqual({ ...SWELL_DISPLAY_POSITION }, { x: 250, y: 100 })
})

test('39j 摇铃 warning：StartTime 前在摇铃中心、缩放 1、不透明；起 200 ms 线性移到 (250,100)、Out 放大到 3、线性淡出（LS:155-157）', () => {
  const S = 1000
  const before = warningPoseAt(S - 500, S)
  assert.deepEqual({ ...before }, { x: 0, y: 0, scale: 1, alpha: 1 })
  const start = warningPoseAt(S, S)
  assert.deepEqual({ ...start }, { x: 0, y: 0, scale: 1, alpha: 1 })
  // p = 0.5：位置 125, 50；Out(0.5) = 0.75 ⇒ 缩放 1 + 2 × 0.75 = 2.5；alpha 0.5
  const mid = warningPoseAt(S + 100, S)
  assert.ok(near(mid.x, 125) && near(mid.y, 50) && near(mid.scale, 2.5) && near(mid.alpha, 0.5), JSON.stringify(mid))
  const end = warningPoseAt(S + 200, S)
  assert.ok(near(end.x, 250) && near(end.y, 100) && near(end.scale, 3) && near(end.alpha, 0), JSON.stringify(end))
  assert.ok(near(warningPoseAt(S + 5000, S).alpha, 0), '之后保持 0')
})

test('39j 摇铃主体透明度：StartTime 起 200 ms 线性淡入；判定时刻起 300 ms OutQuad 淡出，起点是那一刻的值（LS:159、:164-167）', () => {
  const S = 1000
  assert.equal(bodyAlphaAt(S - 1, S, null), 0)
  assert.ok(near(bodyAlphaAt(S + 100, S, null), 0.5))
  assert.ok(near(bodyAlphaAt(S + 300, S, null), 1))
  // 判定在 1500：1500 处 1；p = 0.5 ⇒ OutQuad = 0.75 ⇒ 1 − 0.75 = 0.25；300 ms 后 0
  assert.ok(near(bodyAlphaAt(1500, S, 1500), 1))
  assert.ok(near(bodyAlphaAt(1650, S, 1500), 0.25))
  assert.ok(near(bodyAlphaAt(1800, S, 1500), 0))
  // 淡入没完成就判定（1100 处 0.5）：淡出从 0.5 起；p = 0.5 ⇒ 0.5 × 0.25
  assert.ok(near(bodyAlphaAt(1250, S, 1100), 0.125))
  // 回退到判定之前：回到淡入曲线
  assert.ok(near(bodyAlphaAt(1050, S, 1500), 0.25))
})

test('39j 摇铃靶环：Size（不是 Scale）从贴图显示尺寸线性缩到 0.08，历时 swell.Duration（LS:160，框架 Sprite.cs:184-185）', () => {
  assert.equal(approachSizeAt(500, 1000, 2000, 100), 100)
  assert.ok(near(approachSizeAt(2000, 1000, 2000, 100), 50.04))
  assert.ok(near(approachSizeAt(3000, 1000, 2000, 100), 0.08))
  assert.ok(near(approachSizeAt(9000, 1000, 2000, 100), 0.08))
})

test('39j 摇铃倒计时：文字 = 所需 − 已打；缩放目标 = 1.6 − 0.6 × 剩余 / 所需（所需 10：没打 1.0、打 5 次 1.3、打满 1.6）', () => {
  assert.equal(remainingText(10, 0), '10')
  assert.equal(remainingText(10, 3), '7')
  assert.ok(near(remainingTextScaleTarget(10, 0), 1))
  assert.ok(near(remainingTextScaleTarget(10, 5), 1.3))
  assert.ok(near(remainingTextScaleTarget(10, 10), 1.6))
})

test('39j 摇铃阻尼：倒计时缩放 DampContinuously(…, 17.5, |Δt|)；圆盘旋转 → 180 × 命中数（半衰期 130）；圆盘缩放每次命中 +0.02（≤ 0.94）再向 0.8 阻尼（半衰期 120）', () => {
  const m = new LegacySwellMotion()
  m.snap(10, 0)
  assert.ok(near(m.textScale, 1) && near(m.circleScale, 0.8) && near(m.circleRotationDeg, 0))
  // 一次命中、Δt = 16：圆盘 0.8 → 0.82 → 0.8 + 0.02 × 0.5^(16/120)；文字目标 1.0 → 1.06：1 + 0.06 × (1 − 0.5^(16/17.5))；旋转 180 × (1 − 0.5^(16/130))
  m.step(16, 100, 10, 1, null)
  const circle = 0.8 + 0.02 * Math.pow(0.5, 16 / 120)
  assert.ok(near(m.circleScale, circle, 1e-9), `圆盘缩放 ${m.circleScale}，应为 ${circle}`)
  const text = 1 + (1.06 - 1) * (1 - Math.pow(0.5, 16 / 17.5))
  assert.ok(near(m.textScale, text, 1e-9), `倒计时缩放 ${m.textScale}，应为 ${text}`)
  const rotation = 180 * (1 - Math.pow(0.5, 16 / 130))
  assert.ok(near(m.circleRotationDeg, rotation, 1e-9), `旋转 ${m.circleRotationDeg}，应为 ${rotation}`)
  // 暂停（Δt = 0）：状态原样
  const before = { c: m.circleScale, t: m.textScale, r: m.circleRotationDeg }
  m.step(0, 100, 10, 1, null)
  assert.deepEqual({ c: m.circleScale, t: m.textScale, r: m.circleRotationDeg }, before)
  // 回退（Δt < 0）按 |Δt| 阻尼
  m.step(-16, 90, 10, 1, null)
  assert.ok(m.textScale > before.t, '文字缩放继续向目标 1.06 逼近')
  // 连续命中封顶 0.94
  const cap = new LegacySwellMotion()
  cap.snap(100, 0)
  cap.step(0, 0, 100, 20, null)
  assert.ok(near(cap.circleScale, 0.94), `命中 20 次但 Δt = 0（不阻尼）：封顶 0.94，实际 ${cap.circleScale}`)
})

test('39j 摇铃阻尼：判定时刻起圆盘再放大 0.05（OutQuad，300 ms），阻尼作用在变换值上', () => {
  const m = new LegacySwellMotion()
  m.snap(10, 10)
  // Δt = 0：阻尼不推进，读到变换值：判定后 150 ms ⇒ OutQuad(0.5) = 0.75 ⇒ 0.8 + 0.05 × 0.75
  m.step(0, 5150, 10, 10, 5000)
  assert.ok(near(m.circleScale, 0.8 + 0.05 * 0.75), `圆盘缩放 ${m.circleScale}`)
})

test('39j 摇铃完成图：判定时刻瞬间显示；240 ms Out 上移 144 到 Y = −184、缩放 0.4 → 1；360 ms 后 300 ms 线性淡出（LS:173-185）', () => {
  const J = 5000
  // 起点：Y = −40、Alpha 0；命中那一刻 Alpha 直接到 1，缩放 0.4
  const none = clearPoseAt(J - 1, J, true)
  assert.deepEqual({ ...none }, { y: -40, scale: 1, alpha: 0 })
  const at0 = clearPoseAt(J, J, true)
  assert.ok(near(at0.y, -40) && near(at0.scale, 0.4) && near(at0.alpha, 1), JSON.stringify(at0))
  // 120 ms（p = 0.5，Out = 0.75）：Y = −40 − 144 × 0.75 = −148；缩放 0.4 + 0.6 × 0.75 = 0.85
  const mid = clearPoseAt(J + 120, J, true)
  assert.ok(near(mid.y, -148) && near(mid.scale, 0.85) && near(mid.alpha, 1), JSON.stringify(mid))
  const end = clearPoseAt(J + 240, J, true)
  assert.ok(near(end.y, -184) && near(end.scale, 1) && near(end.alpha, 1), JSON.stringify(end))
  assert.ok(near(clearPoseAt(J + 359, J, true).alpha, 1))
  assert.ok(near(clearPoseAt(J + 510, J, true).alpha, 0.5), '360 + 150 ms：淡出一半')
  assert.ok(near(clearPoseAt(J + 660, J, true).alpha, 0))
  assert.ok(near(clearPoseAt(J + 700, J, true).y, -184), '淡出后位置停在终点')
  // 只在命中时播
  assert.equal(clearPoseAt(J + 120, J, false).alpha, 0)
  assert.equal(clearPoseAt(J + 120, null, true).alpha, 0)
})

test('39j 摇铃寿命：命中 = 判定时刻 + 660（与结束后 300 取大）；未命中 = 结束 + 300', () => {
  assert.equal(swellLifetimeEndMs(3000, 2800, true), 3460)
  assert.equal(swellLifetimeEndMs(3000, 2000, true), 3300)
  assert.equal(swellLifetimeEndMs(3000, 3000, false), 3300)
  assert.equal(swellLifetimeEndMs(3000, null, false), 3300)
})
