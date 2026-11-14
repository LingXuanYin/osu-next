// 48r（二）：旧版光标粒子（`star2`）的逻辑核——官方 `LegacyCursorParticles.cs` + `ParticleSpewer.cs`（`pinned-b11b274d`）的移植，不碰 Pixi。
// 期望值是手算的字面数字（算式写在注释里）或官方源码里的常数（出处写在旁边），不 import 被测模块的常数。
//
// 官方：
//   - `LegacyCursorParticles.cs:56`、`:63`：break 路每秒 20、kiai 路每秒 60；寿命 `[300, 1000)`（`:145-146`、`:204`）；重力 240（`:151`）；
//     起止角 `RNG.NextDouble() * 4 - 2` / `RNG.NextSingle(-2, 2)`、终止缩放 `RNG.NextSingle(2)`（`:205-207`）；
//   - 初速（`:211-242`）：Left x∈[−460, 0) y∈[−40, 40)；Right x∈[0, 460) y 同；Omni x∈[−460, 460) y∈[−160, 160)；None 为 0；再加 `cursorVelocity * 40`；
//   - 光标速度（`:168-191`）：只在光标动的那一帧累计，`velocityFrameLength > 15` 才结算，激活状态一变（`:156`、`:193-198`）就清掉位置与累计（`cursorVelocity` 本身不清）；
//     没有光标位置（激活后还没动过）不出粒子（`:150`）；
//   - `ParticleSpewer.cs:63-109`：激活时第一颗立刻出，之后按 `timeElapsed / timeBetweenSpawns` 追帧，隔太久（> 1000 ms，含倒带）只出一颗；`:163`：未来的粒子不画；
//     `:230-244`：alpha = 1 − 进度，缩放 Lerp(1, EndScale)，角度 Lerp，位置 = Start + (Velocity + (0, 重力 × 寿命 / 1000 × 进度)) × 经过时间 / 1000。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo, type EffectControlPoint, type TimingControlPoint } from '../../beatmap/controlPoints.ts'
import {
  CursorParticleSpewer,
  cursorParticleDirection,
  cursorParticleKiaiActive,
  type CursorParticleFrame,
  type CursorParticlePose,
} from './osuCursorParticles.ts'

/** 按固定序列循环取值的随机源；每颗粒子按官方对象初始化器的顺序取：寿命、起始角、终止角、终止缩放、初速 x、初速 y。 */
function cycle(values: readonly number[]): () => number {
  let i = 0
  return () => values[i++ % values.length]!
}
/** 确定性随机源（mulberry32），只用来在大量粒子上覆盖值域。 */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function frame(timeMs: number, extra: Partial<CursorParticleFrame> = {}): CursorParticleFrame {
  return { timeMs, elapsedFrameMs: 16, active: true, hasPosition: true, x: 100, y: 100, screenScale: 1, ...extra }
}

/** 光标静止在 (100, 100)，从 `fromMs` 起每 16 ms 一帧到 `toMs`（含）。第一帧光标「动了一下」：先在 (99, 100) 放一帧再到 (100, 100)，让官方的「激活后光标动过」成立。 */
function runStill(s: CursorParticleSpewer, fromMs: number, toMs: number, step = 16): void {
  s.update(frame(fromMs - step, { x: 99 }))
  for (let t = fromMs; t <= toMs; t += step) s.update(frame(t, { elapsedFrameMs: step }))
}

test('朝向：只按左键 Left、只按右键 Right、两键 Omni、都不按 None（`LegacyCursorParticles.cs:120-141`）', () => {
  assert.equal(cursorParticleDirection(false, false), 'none')
  assert.equal(cursorParticleDirection(true, false), 'left')
  assert.equal(cursorParticleDirection(false, true), 'right')
  assert.equal(cursorParticleDirection(true, true), 'omni')
})

test('每秒颗数：break 路 20、kiai 路 60；激活后的 2 s 里（16 ms 一帧）出的数量落在 2 × perSecond ± 2（官方按 `timeElapsed / timeBetweenSpawns` 追帧，平均就是 perSecond）', () => {
  for (const perSecond of [20, 60]) {
    const s = new CursorParticleSpewer(perSecond, seeded(7))
    runStill(s, 1000, 3000)
    assert.ok(Math.abs(s.spawned - 2 * perSecond) <= 2, `perSecond ${perSecond}：2 s 出了 ${s.spawned} 颗`)
  }
})

test('不激活不出粒子；已有的粒子寿命到了（≤ 1000 ms）自己消失', () => {
  const s = new CursorParticleSpewer(60, seeded(1))
  for (let t = 1000; t <= 1500; t += 16) s.update(frame(t, { active: false, x: 100 + (t % 32) }))
  assert.equal(s.records().length, 0, '从没激活：一颗也没有')
  runStill(s, 2000, 2200)
  const pose: CursorParticlePose = { x: 0, y: 0, scale: 0, alpha: 0, angleRad: 0 }
  const visibleAt = (now: number): number => {
    let n = 0
    for (let i = 0; i < s.capacity; i++) if (s.poseInto(i, now, pose)) n++
    return n
  }
  assert.ok(visibleAt(2200) > 0)
  // 停止激活后，最晚出的一颗也在 1000 ms 内消失。
  for (let t = 2216; t <= 3500; t += 16) s.update(frame(t, { active: false }))
  assert.equal(visibleAt(3500), 0, '激活结束 1 s 之后一颗也不剩')
})

test('激活后光标没动过就不出（官方 `cursorScreenPosition` 为 null，`:150`）；动一下之后才出，起点是光标那一刻的位置', () => {
  const s = new CursorParticleSpewer(60, seeded(3))
  for (let t = 1000; t <= 1100; t += 16) s.update(frame(t)) // 激活，但光标没动
  assert.equal(s.records().length, 0)
  s.update(frame(1116, { x: 130, y: 70 })) // 光标动了：这一帧起可以出
  const recs = s.records()
  assert.ok(recs.length >= 1, '动过之后出粒子')
  assert.equal(recs[0]!.startX, 130)
  assert.equal(recs[0]!.startY, 70)
})

test('激活状态一变就清掉位置：关了再开，要光标重新动过才出（`:156`、`:193-198`）', () => {
  const s = new CursorParticleSpewer(60, seeded(4))
  runStill(s, 1000, 1100)
  const before = s.records().length
  assert.ok(before > 0)
  s.update(frame(1116, { active: false }))
  for (let t = 1132; t <= 1200; t += 16) s.update(frame(t, { active: true })) // 再次激活，光标静止
  assert.equal(s.records().length, before, '重新激活后光标没动，不再出新的')
  s.update(frame(1216, { x: 101 }))
  assert.ok(s.records().length > before, '光标动了才出')
})

test('寿命 [300, 1000)、起止角 [−2, 2)、终止缩放 [0, 2)：随机源取 0.25 时依次是 475、−1、−1、0.5', () => {
  // 取值顺序：寿命、起始角、终止角、终止缩放、初速 x、初速 y。0.25：寿命 300 + 0.25 × 700 = 475；起始角 0.25 × 4 − 2 = −1；终止角 −2 + 0.25 × 4 = −1；终止缩放 0.25 × 2 = 0.5。
  const s = new CursorParticleSpewer(20, cycle([0.25]))
  runStill(s, 1000, 1000)
  const p = s.records()[0]!
  assert.equal(p.durationMs, 475)
  assert.equal(p.startAngleRad, -1)
  assert.equal(p.endAngleRad, -1)
  assert.equal(p.endScale, 0.5)
})

test('初速：按键朝向决定区间——左 x∈[−460, 0) y∈[−40, 40)，右 x∈[0, 460)，双键 x∈[−460, 460) y∈[−160, 160)，都不按为 0（光标静止，没有速度项）', () => {
  const bounds = {
    left: { x: [-460, 0], y: [-40, 40] },
    right: { x: [0, 460], y: [-40, 40] },
    omni: { x: [-460, 460], y: [-160, 160] },
  } as const
  for (const direction of ['left', 'right', 'omni'] as const) {
    const s = new CursorParticleSpewer(60, seeded(11))
    s.direction = direction
    runStill(s, 1000, 6000)
    const recs = s.records()
    assert.ok(recs.length >= 60, `${direction}：样本够多（${recs.length}）`)
    const { x, y } = bounds[direction]
    for (const p of recs) {
      assert.ok(p.velocityX >= x[0] && p.velocityX < x[1], `${direction}：x ${p.velocityX} 在 [${x}) 内`)
      assert.ok(p.velocityY >= y[0] && p.velocityY < y[1], `${direction}：y ${p.velocityY} 在 [${y}) 内`)
    }
    // 区间是均匀铺满的，不是缩在一点：样本里 x 的极差至少占区间的 80%。
    const xs = recs.map((p) => p.velocityX)
    assert.ok(Math.max(...xs) - Math.min(...xs) > 0.8 * (x[1] - x[0]), `${direction}：x 铺满区间`)
  }
  const none = new CursorParticleSpewer(60, seeded(11))
  none.direction = 'none'
  runStill(none, 1000, 2000)
  for (const p of none.records()) {
    assert.equal(p.velocityX, 0)
    assert.equal(p.velocityY, 0)
  }
})

test('初速的精确值：随机源 0.25 时，左键 x = −460 + 0.25 × 460 = −345、y = −40 + 0.25 × 80 = −20；右键 x = 0.25 × 460 = 115；双键 x = −460 + 0.25 × 920 = −230、y = −160 + 0.25 × 320 = −80', () => {
  const expected = { left: [-345, -20], right: [115, -20], omni: [-230, -80] } as const
  for (const direction of ['left', 'right', 'omni'] as const) {
    const s = new CursorParticleSpewer(20, cycle([0.25]))
    s.direction = direction
    runStill(s, 1000, 1000)
    const p = s.records()[0]!
    assert.deepEqual([p.velocityX, p.velocityY], expected[direction], direction)
  }
})

test('光标速度项：窗口累计超过 15 ms 才结算，速度 = 屏幕位移 / 累计帧长，再乘 40 加进初速（16 ms 一帧、每帧右移 16 屏幕像素 → 1 px/ms → +40）', () => {
  const s = new CursorParticleSpewer(60, cycle([0.5]))
  s.direction = 'none'
  // 屏幕缩放 2：每帧右移 8 osu px = 16 屏幕像素。第一帧只定位置（`cursorScreenPosition == null` 分支，不累计）。
  let x = 100
  const moves: number[] = []
  for (let t = 1000; t <= 1160; t += 16) {
    s.update(frame(t, { x, screenScale: 2 }))
    x += 8
    moves.push(s.records().length)
  }
  const recs = s.records()
  assert.ok(recs.length > 3)
  // 第一颗在第二帧（第一次累计 16 ms > 15，结算出 1 px/ms 之前）已经出了：此时速度项还是初值 0；之后的粒子速度项 +40。
  assert.equal(recs[0]!.velocityX, 0)
  assert.equal(recs[recs.length - 1]!.velocityX, 40)
})

test('光标速度项：8 ms 一帧时，第一次移动只定位置，第二次累计 8 ms（≤ 15）不结算，第三次累计 16 ms 才结算', () => {
  const s = new CursorParticleSpewer(60, cycle([0.5]))
  s.direction = 'none'
  s.update(frame(1000, { elapsedFrameMs: 8, x: 100 })) // 激活；还没有上一帧，不算移动
  s.update(frame(1008, { elapsedFrameMs: 8, x: 108 })) // 第一次移动：只定位置（`cursorScreenPosition == null` 分支），出第一颗
  s.update(frame(1016, { elapsedFrameMs: 8, x: 116 })) // 累计 8 ms：不结算
  const unsettled = s.records()
  assert.ok(unsettled.every((p) => p.velocityX === 0), '结算之前出的粒子没有速度项')
  s.update(frame(1024, { elapsedFrameMs: 8, x: 124 })) // 累计 16 ms > 15：速度 = 16 / 16 = 1 px/ms
  s.update(frame(1100, { elapsedFrameMs: 76, x: 124 })) // 光标没动：速度项沿用上一次的结果，粒子带 +40
  const recs = s.records()
  assert.equal(recs[0]!.velocityX, 0)
  assert.equal(recs[recs.length - 1]!.velocityX, 40)
})

test('位置：起点 + (初速 + (0, 240 × 寿命 / 1000 × 进度)) × 经过时间 / 1000；alpha = 1 − 进度；缩放 Lerp(1, 终止缩放)；角度 Lerp(起, 止)', () => {
  // 随机源序列：寿命取 1（→ 1000）、起始角 0.75（→ 1）、终止角 0.25（→ −1）、终止缩放 0.5（→ 1）、初速 x 1（→ 460）、初速 y 0.5（→ 0）。
  const s = new CursorParticleSpewer(20, cycle([1, 0.75, 0.25, 0.5, 1, 0.5]))
  s.direction = 'right'
  runStill(s, 1000, 1000)
  assert.equal(s.records().length, 1)
  const p = s.records()[0]!
  assert.equal(p.durationMs, 1000)
  const pose: CursorParticlePose = { x: 0, y: 0, scale: 0, alpha: 0, angleRad: 0 }
  const slot = 0 // 只出了一颗，在第 0 槽
  assert.ok(s.poseInto(slot, p.startTimeMs, pose))
  assert.deepEqual([pose.x, pose.y, pose.scale, pose.alpha, pose.angleRad], [100, 100, 1, 1, 1], '出生那一刻：在光标位置、缩放 1、不透明、起始角')
  // 经过 500 ms（进度 0.5）：x = 100 + 460 × 0.5 = 330；y = 100 + (0 + 240 × 1000 / 1000 × 0.5) × 0.5 = 100 + 60 = 160；alpha 0.5；缩放 Lerp(1, 1, .5) = 1；角度 Lerp(1, −1, .5) = 0。
  assert.ok(s.poseInto(slot, p.startTimeMs + 500, pose))
  assert.equal(pose.x, 330)
  assert.equal(pose.y, 160)
  assert.equal(pose.alpha, 0.5)
  assert.equal(pose.scale, 1)
  assert.equal(pose.angleRad, 0)
  // 到寿命终点 alpha 为 0：不再画。
  assert.equal(s.poseInto(slot, p.startTimeMs + 1000, pose), false)
})

test('未来的粒子不画（倒带之后，`ParticleSpewer.cs:161-163`）；隔太久（> 1000 ms）或往回跳只出一颗，不追补（`:81-87`）', () => {
  const s = new CursorParticleSpewer(60, seeded(5))
  runStill(s, 5000, 5100)
  const pose: CursorParticlePose = { x: 0, y: 0, scale: 0, alpha: 0, angleRad: 0 }
  let shown = 0
  for (let i = 0; i < s.capacity; i++) if (s.poseInto(i, 2000, pose)) shown++
  assert.equal(shown, 0, '倒带到 2000：5000 之后出的粒子都是未来的')
  const before = s.records().length
  s.update(frame(2000, { elapsedFrameMs: 3100, x: 101 })) // 跳了 3 s：只出一颗
  assert.equal(s.records().length, before + 1)
})

// ---------------------------------------------------------------------------------------------
// kiai 路的激活条件（`LegacyCursorParticles.cs:76-103`）
// ---------------------------------------------------------------------------------------------

function effect(time: number, kiaiMode: boolean): EffectControlPoint {
  return { kind: 'effect', time, kiaiMode, scrollSpeed: 1 }
}
function timing(time: number): TimingControlPoint {
  return { kind: 'timing', time, beatLength: 500, timeSignature: 4, omitFirstBarLine: false }
}
/** kiai：[2000, 8000)。 */
function kiaiCurve(): ControlPointInfo {
  const cpi = new ControlPointInfo()
  cpi.add(0, timing(0))
  cpi.add(2000, effect(2000, true))
  cpi.add(8000, effect(8000, false))
  return cpi
}

test('kiai 路：当前在 kiai 内、且有一个 kiai 中的滑条正在跟随 → 激活；当前不在 kiai、滑条不在 kiai 里、没在跟随，都不激活', () => {
  const cpi = kiaiCurve()
  const tracking = { startTime: 3000, endTime: 4000, tracking: true }
  const notTracking = { startTime: 3000, endTime: 4000, tracking: false }
  const outsideKiai = { startTime: 1000, endTime: 2500, tracking: true } // 开始时刻（1000 + 1）不在 kiai：官方 `HitObject.Kiai` 取开始时刻
  assert.equal(cursorParticleKiaiActive(cpi, 3500, [tracking], [], false), true)
  assert.equal(cursorParticleKiaiActive(cpi, 3500, [notTracking], [], false), false, '没在跟随')
  assert.equal(cursorParticleKiaiActive(cpi, 2200, [outsideKiai], [], false), false, '滑条自己不在 kiai')
  assert.equal(cursorParticleKiaiActive(cpi, 9000, [tracking], [], false), false, '当前时刻不在 kiai')
  assert.equal(cursorParticleKiaiActive(cpi, 1000, [tracking], [], false), false, '当前时刻在 kiai 之前')
  assert.equal(cursorParticleKiaiActive(cpi, 3500, [], [], false), false, '没有物件')
})

test('kiai 路：官方 `HitObject.Kiai` 在开始时刻 + 1 ms 取效果点（`HitObject.cs:158`）——开始于 kiai 起点前 1 ms 的物件算 kiai', () => {
  const cpi = kiaiCurve()
  const justBefore = { startTime: 1999, endTime: 3000, tracking: true }
  const wayBefore = { startTime: 1998, endTime: 3000, tracking: true }
  assert.equal(cursorParticleKiaiActive(cpi, 2500, [justBefore], [], false), true)
  assert.equal(cursorParticleKiaiActive(cpi, 2500, [wayBefore], [], false), false)
})

test('kiai 路：转盘正在被转（开始之后、结束之前、没判定、按着键）且在 kiai 里 → 激活；松开键、已判定、不在 kiai 都不激活', () => {
  const cpi = kiaiCurve()
  const spinner = { startTime: 3000, endTime: 5000, judged: false }
  assert.equal(cursorParticleKiaiActive(cpi, 4000, [], [spinner], true), true)
  assert.equal(cursorParticleKiaiActive(cpi, 4000, [], [spinner], false), false, '没按着键')
  assert.equal(cursorParticleKiaiActive(cpi, 4000, [], [{ ...spinner, judged: true }], true), false, '已判定')
  assert.equal(cursorParticleKiaiActive(cpi, 2900, [], [spinner], true), false, '还没开始')
  assert.equal(cursorParticleKiaiActive(cpi, 5000, [], [spinner], true), false, '已经结束')
  assert.equal(cursorParticleKiaiActive(cpi, 4000, [], [{ ...spinner, startTime: 500, endTime: 4500 }], true), false, '转盘开始于 kiai 之前')
})
