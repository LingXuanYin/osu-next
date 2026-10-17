// `catchFall.ts` 单测（19f-a 裁定 B 与 10；19h-a 改成按 AR 取值）。
//
// 预期值的出处：官方 `DrawableCatchRuleset.cs:32,44`（T）、`CatchHitObject.cs:153`（P）、`ScrollingHitObjectContainer.cs:208-242`（L）、
// `ConstantScrollAlgorithm.cs:21-22`（位置）。数值是 `.scratch/rebuild/lane-reports-2026-10-01/19h-evidence/phase1-design.md` §1 A4 与 §4.1 的表，
// 这里的断言不 import 任何计算 T / P / L 的产品函数来当预期值（只在 P 上与 `arToPreemptMs` 比，那是 P 唯一出处的钉定）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CATCHER_LINE_Y,
  FALL_LENGTH,
  FALL_TIME_RANGE_MAX_MS,
  FALL_TIME_RANGE_MIN_MS,
  LIFETIME_BOUNDING_INFLATE,
  SPAWN_Y,
  catchFallModel,
  catchFallY,
  catchLifetimeStartMs,
} from './catchFall.ts'
import * as catchFall from './catchFall.ts'
import { arToPreemptMs } from '../../difficulty/difficultyRanges.ts'

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

test('常量：起点 -100、接盘线 340、滚动长度 440、包围盒外扩 100、T 夹值 [50, 20000]；旧的 600 ms 出处与钳位函数已删除', () => {
  assert.equal(SPAWN_Y, -100)
  assert.equal(CATCHER_LINE_Y, 340)
  assert.equal(FALL_LENGTH, 440)
  assert.equal(FALL_LENGTH, CATCHER_LINE_Y - SPAWN_Y)
  assert.equal(LIFETIME_BOUNDING_INFLATE, 100)
  assert.equal(FALL_TIME_RANGE_MIN_MS, 50)
  assert.equal(FALL_TIME_RANGE_MAX_MS, 20000)
  const exported = Object.keys(catchFall)
  for (const gone of ['CATCH_FALL_DURATION_MS', 'catchFallDurationMs', 'catchFallProgress', 'catchFallAppearAtMs']) assert.ok(!exported.includes(gone), `${gone} 应已删除（19h 裁定 1、2）`)
})

test('AR → 模型：AR 3 / 5 / 9 / 10 / 11 的 T、P、L（官方 DifficultyRange(AR, 1800, 1200, 450)；L = T + 100·T/440）', () => {
  const rows: [number, number, number][] = [
    // AR, T = P, L
    [3, 1440, 1767.2727272727273],
    [5, 1200, 1472.7272727272727],
    [9, 600, 736.3636363636364],
    [10, 450, 552.2727272727273],
    [11, 300, 368.1818181818182],
    [0, 1800, 2209.090909090909],
    [7, 900, 1104.5454545454545],
  ]
  for (const [ar, t, l] of rows) {
    const m = catchFallModel(ar)
    assert.equal(m.timeRangeMs, t, `AR ${ar} 的 T`)
    assert.equal(m.timePreemptMs, t, `AR ${ar} 的 P`)
    assert.ok(close(m.lifetimeLeadMs, l, 1e-9), `AR ${ar} 的 L：${m.lifetimeLeadMs} vs ${l}`)
    // L 的定义式，换一种写法再算一遍
    assert.ok(close(m.lifetimeLeadMs, t * (1 + 100 / 440), 1e-9))
  }
})

test('T 不取整、P 取整：AR 来自 HR 的 9.8000002（float32）时 T = 479.99997、P = 479、L = 589.09（两者不能共用一个数）', () => {
  const m = catchFallModel(Math.fround(7 * 1.4))
  assert.equal(Math.fround(7 * 1.4), 9.800000190734863)
  assert.equal(m.timeRangeMs, 479.9999713897705)
  assert.equal(m.timePreemptMs, 479)
  assert.ok(close(m.lifetimeLeadMs, 589.0908739783547, 1e-9))
  assert.notEqual(m.timeRangeMs, m.timePreemptMs)
  // P 的唯一出处是 arToPreemptMs
  assert.equal(m.timePreemptMs, arToPreemptMs(9.800000190734863))
  // 另一个例子：AR 9.3（谱面里写的 9.3 存进 C# float 变成 9.300000190734863）
  const n = catchFallModel(9.3)
  assert.equal(n.timeRangeMs, 1200 + (450 - 1200) * ((Math.fround(9.3) - 5) / 5))
  assert.ok(Math.abs(n.timeRangeMs - 555) > 1e-5 && Math.abs(n.timeRangeMs - 555) < 1e-3, `T 应带 float32 的偏差，实际 ${n.timeRangeMs}`)
  assert.equal(n.timePreemptMs, 554)
})

test('AR 先 float32 再算：双精度的 9.3 与 float32 的 9.3 给出同一个 T（fround32 在入口做）', () => {
  assert.equal(catchFallModel(9.3).timeRangeMs, catchFallModel(Math.fround(9.3)).timeRangeMs)
  assert.equal(catchFallModel(7.7).timeRangeMs, catchFallModel(Math.fround(7.7)).timeRangeMs)
})

test('T 夹在 [50, 20000]，P 不夹（官方 DifficultyRangeInt 没有夹值）', () => {
  // 下限：AR 13 的原始值 = 1200 + (450 − 1200)·(8/5) = 0
  const hi = catchFallModel(13)
  assert.equal(hi.timeRangeMs, 50)
  assert.equal(hi.timePreemptMs, 0)
  assert.ok(close(hi.lifetimeLeadMs, 50 + (100 * 50) / 440, 1e-12))
  // 下限边界：原始值恰好 50 的 AR 不被改动，再大一点被夹
  assert.ok(Math.abs(catchFallModel(12.666666).timeRangeMs - 50.00005) < 1e-3)
  assert.equal(catchFallModel(12.7).timeRangeMs, 50)
  // 上限：AR −155 的原始值 = 1200 + 600·32 = 20400
  const lo = catchFallModel(-155)
  assert.equal(lo.timeRangeMs, 20000)
  assert.equal(lo.timePreemptMs, 20400)
  assert.ok(close(lo.lifetimeLeadMs, 20000 + (100 * 20000) / 440, 1e-9))
  // 夹值之前的合法范围内不动
  assert.equal(catchFallModel(-150).timeRangeMs, 19800)
  assert.equal(catchFallModel(11).timeRangeMs, 300)
})

test('位置：纯线性，S − T 时 = SPAWN_Y、S 时 = CATCHER_LINE_Y、中点 = 120；速度 = 440 / T，过线前后相同', () => {
  for (const ar of [3, 5, 9, 10, 11]) {
    const m = catchFallModel(ar)
    const T = m.timeRangeMs
    assert.ok(close(catchFallY(5000, 5000 - T, m), SPAWN_Y, 1e-9), `AR ${ar}：S − T 在 SPAWN_Y`)
    assert.equal(catchFallY(5000, 5000, m), CATCHER_LINE_Y)
    assert.ok(close(catchFallY(5000, 5000 - T / 2, m), 120, 1e-9))
    const v = (catchFallY(5000, 5000 + 300, m) - catchFallY(5000, 5000 + 100, m)) / 200
    const v0 = (catchFallY(5000, 5000 - 100, m) - catchFallY(5000, 5000 - 300, m)) / 200
    assert.ok(close(v, 440 / T, 1e-12) && close(v0, 440 / T, 1e-12), `AR ${ar}：速度 440/T`)
  }
})

test('裁定 B 与 19h 裁定 2：越过接盘线继续下落（不封顶），开头不足一个 T 的物件也不钳位（与其它物件同速）', () => {
  const m9 = catchFallModel(9)
  // 过线 250 ms：340 + 440·250/600
  assert.ok(close(catchFallY(1000, 1250, m9), 340 + (440 * 250) / 600, 1e-9))
  assert.ok(close(catchFallY(1000, 1250, m9), 523.3333333, 1e-5))
  assert.ok(catchFallY(1000, 1250, m9) > CATCHER_LINE_Y)
  // 起点之前不钳位：S = 5000 的物件在 t = 0 远在 SPAWN_Y 之上
  assert.ok(catchFallY(5000, 0, m9) < SPAWN_Y)
  assert.ok(close(catchFallY(5000, 0, m9), 340 - (440 * 5000) / 600, 1e-9))
  // 开头不足 T 的物件：S = 500，t = 0 在 AR9 下 −26.667（旧钳位值 −100），AR10 下 −148.889
  assert.ok(close(catchFallY(500, 0, m9), -26.666666666666686, 1e-9))
  assert.ok(close(catchFallY(500, 250, m9), 156.66666666666666, 1e-9))
  assert.ok(close(catchFallY(500, 0, catchFallModel(10)), -148.88888888888889, 1e-9))
  assert.ok(close(catchFallY(500, 0, catchFallModel(3)), 187.22222222222223, 1e-9))
  // 没有 judged 参数；model 是第三个必填参数
  assert.equal(catchFallY.length, 3)
})

test('位置用的是 T，不是 P：HR 的 AR 9.8000002 下 t = S − 240 时 Y = 119.999987（用 P 算是 119.540710）', () => {
  const m = catchFallModel(Math.fround(7 * 1.4))
  const y = catchFallY(5000, 5000 - 240, m)
  assert.ok(close(y, 119.99998689, 1e-6), `实际 ${y}`)
  assert.ok(Math.abs(y - (340 - (440 * 240) / m.timePreemptMs)) > 0.4, 'T 与 P 在这里差 0.46 playfield px，必须分得开')
  // 相对旧的 600：164.000000
  assert.ok(Math.abs(y - (340 - (440 * 240) / 600)) > 40)
})

test('存活起点 = S − L（不是 S − T，也不是 S − 600）：AR 3 / 5 / 9 / 10 的 S − L 与存活起点处的 Y', () => {
  const rows: [number, number, number][] = [
    // AR, S=5000 时的 S − L，S − L + 25 时的 Y
    [3, 3232.727272727273, -192.36111111111111],
    [5, 3527.2727272727275, -190.83333333333334],
    [9, 4263.636363636364, -181.66666666666666],
    [10, 4447.727272727273, -175.55555555555554],
  ]
  for (const [ar, start, yAt] of rows) {
    const m = catchFallModel(ar)
    assert.ok(close(catchLifetimeStartMs(5000, m), start, 1e-9), `AR ${ar}：S − L`)
    assert.ok(close(catchFallY(5000, catchLifetimeStartMs(5000, m) + 25, m), yAt, 1e-9), `AR ${ar}：S − L + 25 的 Y`)
    // 存活起点处物件中心在 playfield Y = −200（SPAWN_Y − 100）
    assert.ok(close(catchFallY(5000, catchLifetimeStartMs(5000, m), m), -200, 1e-9), `AR ${ar}：存活起点处 Y = −200`)
  }
  // 开头不足一个 L 的物件：存活起点为负
  assert.ok(catchLifetimeStartMs(300, catchFallModel(9)) < 0)
})

test('model 必填：没有任何默认值（不留 600 的后门）', () => {
  assert.equal(catchFallY.length, 3)
  assert.equal(catchLifetimeStartMs.length, 2)
  assert.equal(catchFallModel.length, 1)
})
