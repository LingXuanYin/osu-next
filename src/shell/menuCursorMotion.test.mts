// 17e 段 A：应用级菜单光标的运动模型（menuCursorMotion.ts）的单测。
//
// 期望值照官方源码（`pinned-b11b274d` 的 `osu.Game/Graphics/Cursor/MenuCursorContainer.cs`，行号写在各用例上；
// 缓动与插值公式取 `pinned-framework-2026.629.0`）独立抄写在本文件里，手算过程写在用例注释里，不从实现反推。
// 缓动的中间值不调用被测模块，而是把官方公式逐字抄成下面的函数再算（同 `src/modes/osu/cursorVisuals.test.mts` 的写法）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MenuCursorMotion } from './menuCursorMotion.ts'

// ---- 官方缓动（DefaultEasingFunction.cs，测试内独立抄写） ----

/** `OutQuint`：`--time * time * time * time * time + 1`。 */
const outQuint = (t: number): number => (t - 1) ** 5 + 1
/** `In`（= `InQuad`）：`time * time`。 */
const easeIn = (t: number): number => t * t
/** elastic_const = 2π / 0.3，elastic_const2 = 0.3 / 4（:13-14）；`OutElastic` 的偏移 2^-11，`OutElasticQuarter` 的偏移 2^-10 · sin((0.25 − c2) · c)。 */
const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const ELASTIC_OFFSET_FULL = 2 ** -11
const ELASTIC_OFFSET_QUARTER = 2 ** -10 * Math.sin((0.25 - ELASTIC_CONST2) * ELASTIC_CONST)
const outElastic = (t: number): number => 2 ** (-10 * t) * Math.sin((t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_FULL * t
const outElasticQuarter = (t: number): number => 2 ** (-10 * t) * Math.sin((0.25 * t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_QUARTER * t

function assertApprox(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

/** 已经淡入、停稳的光标（PopIn 的 250 / 400 ms 都走完）。 */
function settledCursor(): MenuCursorMotion {
  const m = new MenuCursorMotion()
  m.popIn(0)
  const p = m.pose(1000)
  assertApprox(p.alpha, 1, '淡入走完 alpha')
  assertApprox(p.scale, 1, '淡入走完 scale')
  return m
}

test('按下（MenuCursorContainer.cs:175-196）：缩放从 1 到 0.90、叠层透明度从 0 到 1，都是 800 ms OutQuint', () => {
  const m = settledCursor()
  m.mouseDown(100, 100, 1000, false)
  // :180 `activeCursor.Scale = 1`、:181 `ScaleTo(0.90, 800, OutQuint)`；:183-184 `AdditiveLayer.Alpha = 0` 再 `FadeInFromZero(800, OutQuint)`。
  const start = m.pose(1000)
  assertApprox(start.scale, 1, '按下瞬间 scale')
  assertApprox(start.additiveAlpha, 0, '按下瞬间叠层 alpha')
  for (const dt of [100, 250, 400, 799]) {
    const p = m.pose(1000 + dt)
    const e = outQuint(dt / 800)
    assertApprox(p.scale, 1 + (0.9 - 1) * e, `按下 ${dt} ms 的 scale`)
    assertApprox(p.additiveAlpha, e, `按下 ${dt} ms 的叠层 alpha`)
  }
  const end = m.pose(1800)
  assertApprox(end.scale, 0.9, '800 ms 后 scale')
  assertApprox(end.additiveAlpha, 1, '800 ms 后叠层 alpha')
  assertApprox(m.pose(5000).scale, 0.9, '按住不放 scale 停在 0.90')
})

test('按下一半时再按第二个键：缩放先回到 1 再重新向 0.90 走（:180 的瞬时赋值）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, false)
  assert.ok(m.pose(1200).scale < 1, '第一次按下已经在缩小')
  m.mouseDown(0, 0, 1200, false)
  assertApprox(m.pose(1200).scale, 1, '第二次按下的瞬间回到 1')
  assertApprox(m.pose(1200).additiveAlpha, 0, '叠层 alpha 回到 0')
  assertApprox(m.pose(1200 + 400).scale, 1 - 0.1 * outQuint(0.5), '之后重新走 800 ms OutQuint')
})

test('松开且没有任何键还按着（:199-216）：叠层先到 1 再 500 ms OutQuint 淡出，缩放从当前值 500 ms OutElastic 回到 1', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, false)
  // 按住 1000 ms：scale 0.9、叠层 1。
  m.mouseUp(false, 2000)
  // :203 `FadeOutFromOne(500, OutQuint)` = `FadeTo(1)`（瞬时）+ `FadeOut(500, OutQuint)`；:204 `ScaleTo(1, 500, OutElastic)` 起点是当前 scale 0.9。
  assertApprox(m.pose(2000).additiveAlpha, 1, '松开瞬间叠层 alpha 是 1')
  assertApprox(m.pose(2000).scale, 0.9, '松开瞬间 scale 还是 0.9')
  for (const dt of [50, 125, 250, 499]) {
    const p = m.pose(2000 + dt)
    assertApprox(p.additiveAlpha, 1 - outQuint(dt / 500), `松开 ${dt} ms 的叠层 alpha`)
    assertApprox(p.scale, 0.9 + 0.1 * outElastic(dt / 500), `松开 ${dt} ms 的 scale`)
  }
  assertApprox(m.pose(2500).additiveAlpha, 0, '500 ms 后叠层消失')
  assertApprox(m.pose(2500).scale, 1, '500 ms 后 scale 回到 1')
  // OutElastic 会越过 1（弹性回弹）：t = 0.2 附近的值大于 1，证明用的是弹性缓动而不是 OutQuint。
  assert.ok(m.pose(2000 + 100).scale > 1, '回弹越过 1')
})

test('松开时还有别的键按着：什么都不动（:201 的 HasAnyButtonPressed）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, false)
  const before = m.pose(1500)
  m.mouseUp(true, 1500)
  assert.deepEqual(m.pose(1500), before)
  assertApprox(m.pose(1800).scale, 0.9, '缩放继续向 0.90 走')
})

test('旋转（:143-172）：离按下点不到 80 不转；超过 80 后角度 = atan2(−dx, dy) 度 + 24.3，120 ms OutQuint', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(70, 0, 1100)
  assertApprox(m.pose(1500).rotation, 0, '距离 70 不到 80，不进入旋转')
  // 移到 (100, 0)：距离 100 > 80（:153），offset = (100, 0)，degrees = atan2(−100, 0) = −90° + 24.3 = −65.7（:160）。
  m.mouseMove(100, 0, 2000)
  assertApprox(m.pose(2000).rotation, 0, '转动从当前角 0 出发')
  assertApprox(m.pose(2060).rotation, -65.7 * outQuint(60 / 120), '60 ms 的角度')
  assertApprox(m.pose(2120).rotation, -65.7, '120 ms 后到位')
})

test('旋转总是沿最短方向（:162-166）：目标 192.99° 时从 0 出发转到 −167.01°', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  // 移到 (−20, −100)：距离 √10400 ≈ 101.98 > 80；offset = (−20, −100)，degrees = atan2(20, −100) = 180° − atan(0.2) = 168.690° + 24.3 = 192.990°。
  // diff = (192.990 − 0) % 360 = 192.990 > 180 ⇒ −360 ⇒ −167.010（:164-166），目标 = 0 + diff。
  m.mouseMove(-20, -100, 2000)
  const degrees = (Math.atan2(20, -100) * 180) / Math.PI + 24.3
  assertApprox(degrees, 192.99, '手算的度数', 0.01)
  assertApprox(m.pose(2120).rotation, degrees - 360, '转到 −167.01°，不是 +192.99°')
})

test('离按下点超过 60 时，按下点向当前位置漂移：每帧 t = 0.04 / 帧时长（:131-141，Interpolation.ValueAt(0.04, …, 0, ElapsedFrameTime)）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(200, 0, 1010) // 距离 200 > 60（同时已进入旋转）
  m.update(90) // 一帧 90 ms ⇒ t = 0.04 / 90；按下点 (0, 0) → (200, 0)：x += 200 × 0.04 / 90 = 0.0889
  // 以漂移后的按下点为圆心，正下方 (pivotX, 100) 的 offset = (0, 100) ⇒ atan2(−0, 100) = 0 ⇒ 24.3°；
  // 圆心要是没漂移（仍是 (0, 0)），offset = (0.0889, 100) ⇒ 24.249°，差 0.05°，容差 1e-6 分得开。
  const pivotX = (200 * 0.04) / 90
  m.mouseMove(pivotX, 100, 1400)
  assertApprox(m.pose(1520).rotation, 24.3, '以漂移后的按下点为圆心：正下方是 24.3°', 1e-6)
})

test('离按下点不到 60 时按下点不漂移；帧时长为 0 时也不动（ValueAt 在 duration = 0 时返回起点）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(50, 0, 1010) // 距离 50 ≤ 60
  m.update(90)
  m.mouseMove(0, 100, 1400) // 圆心仍在 (0, 0)：offset (0, 100) ⇒ 24.3°（若 x 漂移了会偏离）
  assertApprox(m.pose(1520).rotation, 24.3, '圆心没动', 1e-9)
  const n = settledCursor()
  n.mouseDown(0, 0, 1000, true)
  n.mouseMove(200, 0, 1010)
  n.update(0)
  n.mouseMove(0, 100, 1400)
  assertApprox(n.pose(1520).rotation, 24.3, '帧时长 0 圆心没动', 1e-9)
})

test('按下之后、第一次移动之前，按下点不漂移（官方的 lastMovePosition 此时是上一次拖动留下的旧值，本仓在按下时把它置为按下点，见 menuCursorMotion.ts）', () => {
  const m = settledCursor()
  m.mouseDown(500, 500, 1000, true)
  m.update(16) // 没有移动事件：「当前位置」就是按下点，距离 0，不漂移
  m.update(16)
  m.mouseMove(500, 600, 1100) // 正下方 100：圆心若没动，offset = (0, 100) ⇒ 24.3°
  assertApprox(m.pose(1220).rotation, 24.3, '圆心没有被旧位置拉偏', 1e-9)
})

test('松开（:206-210）：旋转中的光标用 400 × (0.5 + |当前角| / 960) ms OutElasticQuarter 回到 0；之后移动不再旋转', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(100, 0, 2000) // → −65.7°
  m.mouseUp(false, 3000) // 此刻角度 −65.7
  const duration = 400 * (0.5 + 65.7 / 960)
  assertApprox(m.pose(3000).rotation, -65.7, '松开瞬间角度', 1e-9)
  for (const f of [0.1, 0.35, 0.8]) {
    assertApprox(m.pose(3000 + duration * f).rotation, -65.7 * (1 - outElasticQuarter(f)), `回到 0 走了 ${f}`, 1e-9)
  }
  assertApprox(m.pose(3000 + duration).rotation, 0, '到时回到 0')
  m.mouseMove(500, 500, 4000)
  assertApprox(m.pose(4200).rotation, 0, '松开后的移动不再旋转')
})

test('cursorRotation 关：按下后拖多远都不旋转（:185-190 的 cursorRotate 判断）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, false)
  m.mouseMove(300, 300, 1100)
  assertApprox(m.pose(1500).rotation, 0, '不旋转')
})

test('已经在旋转时再按一下，不重设旋转的圆心（:187 的注释）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(100, 0, 1100) // 进入旋转，圆心 (0,0)
  m.mouseDown(100, 0, 1200, true) // 第二键：圆心仍是 (0,0)，不是 (100,0)
  m.mouseMove(0, 100, 1300) // 以 (0,0) 为圆心：正下方，距离 100，度数 24.3
  assertApprox(m.pose(1300 + 120).rotation, 24.3 - 0, '圆心没有被重设', 1e-9)
})

test('PopIn / PopOut（:219-235）：淡入 250 ms OutQuint 到 1、缩放 400 ms OutQuint 回 1；淡出 250 ms OutQuint 到 0、缩放 250 ms In 到 0.6', () => {
  const m = new MenuCursorMotion()
  // 初始是「已收起」：alpha 0、scale 0.6。
  assertApprox(m.pose(0).alpha, 0, '初始 alpha')
  assertApprox(m.pose(0).scale, 0.6, '初始 scale')
  m.popIn(0)
  assertApprox(m.pose(100).alpha, outQuint(100 / 250), 'PopIn 100 ms 的 alpha')
  assertApprox(m.pose(100).scale, 0.6 + 0.4 * outQuint(100 / 400), 'PopIn 100 ms 的 scale')
  assertApprox(m.pose(250).alpha, 1, '250 ms alpha 到 1')
  assertApprox(m.pose(400).scale, 1, '400 ms scale 到 1')
  m.popOut(1000)
  assertApprox(m.pose(1100).alpha, 1 - outQuint(100 / 250), 'PopOut 100 ms 的 alpha')
  assertApprox(m.pose(1100).scale, 1 - 0.4 * easeIn(100 / 250), 'PopOut 100 ms 的 scale（Easing.In）')
  assertApprox(m.pose(1250).alpha, 0, '250 ms alpha 到 0')
  assertApprox(m.pose(1250).scale, 0.6, '250 ms scale 到 0.6')
})

test('PopIn / PopOut 在没有拖动时把旋转 400 ms OutQuint 拉回 0；旋转中（Rotating）不动旋转（:224-225、:233-234）', () => {
  const m = settledCursor()
  m.mouseDown(0, 0, 1000, true)
  m.mouseMove(100, 0, 1100)
  assertApprox(m.pose(1300).rotation, -65.7, '已转到 −65.7')
  m.popOut(1400)
  assertApprox(m.pose(2000).rotation, -65.7, '拖动中 PopOut 不动旋转')
  m.mouseUp(false, 2000)
  m.popIn(2000)
  // 松开已经把旋转交给 OutElasticQuarter；PopIn 此刻（NotDragging）又 `RotateTo(0, 400, OutQuint)`，后发的覆盖先发的（同一属性最新变换为准）。
  assertApprox(m.pose(2000 + 200).rotation, -65.7 * (1 - outQuint(200 / 400)), 'PopIn 的 RotateTo 覆盖松开的回弹')
})
