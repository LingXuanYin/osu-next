// `catchOuterTransform.ts` 单测（19f-b，裁定 D 与 8）。随机量的预期值直接用 `statelessRng`（已有 Python 第二实现核过黄金向量）
// 按官方写法重算，series 编号与系数都是官方源码里的字面值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BANANA_END_SCALE,
  BANANA_RANDOM_SCALE_RANGE,
  DROPLET_SPIN_DEG,
  DROPLET_SPIN_EXTRA_MS,
  bananaAngleDeg,
  bananaOuter,
  bananaStartScale,
  caughtRotationDeg,
  catchRandomSeed,
  dropletRotationDeg,
  dropletStartRotationDeg,
  fruitTiltDeg,
  outerTransformAt,
} from './catchOuterTransform.ts'
import { nextSingle } from './statelessRng.ts'

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

test('常量（DrawableDroplet.cs:47-48、DrawableBanana.cs:52-53）', () => {
  assert.equal(DROPLET_SPIN_DEG, 720)
  assert.equal(DROPLET_SPIN_EXTRA_MS, 2000)
  assert.equal(BANANA_END_SCALE, 0.6)
  assert.equal(BANANA_RANDOM_SCALE_RANGE, 1.6)
})

test('RandomSeed = trunc(StartTime)（CatchHitObject.cs:147）', () => {
  assert.equal(catchRandomSeed(1234.9), 1234)
  assert.equal(catchRandomSeed(1234), 1234)
  assert.equal(catchRandomSeed(0.5), 0)
})

test('果实倾斜：(NextSingle(seed,1) - 0.5) * 40，黄金值 seed 1337 → nextSingle=0.7466571331', () => {
  assert.ok(close(fruitTiltDeg(1337), (0.7466571331 - 0.5) * 40, 1e-6))
  for (const seed of [0, 1, 42, 1337, 99999]) {
    assert.equal(fruitTiltDeg(seed), (nextSingle(seed, 1) - 0.5) * 40)
    assert.ok(fruitTiltDeg(seed) >= -20 && fruitTiltDeg(seed) < 20)
  }
})

test('水滴起始角：NextSingle(seed,1) * 20，范围 [0, 20)', () => {
  for (const seed of [0, 1, 42, 1337, 99999]) {
    assert.equal(dropletStartRotationDeg(seed), nextSingle(seed, 1) * 20)
    assert.ok(dropletStartRotationDeg(seed) >= 0 && dropletStartRotationDeg(seed) < 20)
  }
})

test('水滴自旋：720 度 / (P + 2000)，原点 = S − P，起点 = 起始角，不封顶（判定后继续转）', () => {
  const seed = 1337
  const S = 5000
  const s0 = dropletStartRotationDeg(seed)
  // P = 600：原点 4400
  assert.equal(dropletRotationDeg(seed, 4400, S, 600), s0)
  // 整个周期 (600 + 2000) ms 转 720 度
  assert.ok(close(dropletRotationDeg(seed, 4400 + 2600, S, 600), s0 + 720))
  assert.ok(close(dropletRotationDeg(seed, 4400 + 1300, S, 600), s0 + 360))
  // 不封顶：5 倍周期仍线性
  assert.ok(close(dropletRotationDeg(seed, 4400 + 2600 * 5, S, 600), s0 + 3600))
  // 出现之前（seek 回去）线性外推为负进度
  assert.ok(close(dropletRotationDeg(seed, 4400 - 1300, S, 600), s0 - 360))
  // P 是参数：换 1000 则周期 3000、原点 4000
  assert.ok(close(dropletRotationDeg(seed, 4000 + 1500, S, 1000), s0 + 360))
  // AR 3（P = 1440）：原点 S − 1440 = 3560，周期 3440
  assert.equal(dropletRotationDeg(seed, 3560, S, 1440), s0)
  assert.ok(close(dropletRotationDeg(seed, 3560 + 1720, S, 1440), s0 + 360))
  // 原点是 S − P，不是 S − L：L = 1767.27 时 t = S − P 处的转角不是起始角
  assert.ok(Math.abs(dropletRotationDeg(seed, S - 1767.2727272727273, S, 1440) - s0) > 1)
})

test('香蕉随机量：起始缩放 0.6 + 1.6*NextSingle(seed,3)；起止角 180*(NextSingle(seed,1|2)*2 - 1)', () => {
  for (const seed of [0, 7, 1337, 4242]) {
    assert.equal(bananaStartScale(seed), 0.6 + 1.6 * nextSingle(seed, 3))
    assert.equal(bananaAngleDeg(seed, 1), 180 * (nextSingle(seed, 1) * 2 - 1))
    assert.equal(bananaAngleDeg(seed, 2), 180 * (nextSingle(seed, 2) * 2 - 1))
    assert.ok(bananaStartScale(seed) >= 0.6 && bananaStartScale(seed) < 2.2)
    assert.ok(bananaAngleDeg(seed, 1) >= -180 && bananaAngleDeg(seed, 1) < 180)
  }
  // 两个角不是同一个值
  assert.notEqual(bananaAngleDeg(1337, 1), bananaAngleDeg(1337, 2))
})

test('香蕉外层：进度 0 / 1 的端点值（原点 S − P，分母 P）；缩放含 HitObject.Scale', () => {
  const seed = 1337
  const objScale = 0.6
  // S = 1600，P = 600：原点 1000
  const a0 = bananaOuter(seed, objScale, 1000, 1600, 600, true)
  assert.equal(a0.progress, 0)
  assert.ok(close(a0.scale, objScale * bananaStartScale(seed)))
  assert.ok(close(a0.rotationDeg, bananaAngleDeg(seed, 1)))
  const a1 = bananaOuter(seed, objScale, 1600, 1600, 600, true)
  assert.equal(a1.progress, 1)
  assert.ok(close(a1.scale, objScale * 0.6))
  assert.ok(close(a1.rotationDeg, bananaAngleDeg(seed, 2)))
  const mid = bananaOuter(seed, objScale, 1300, 1600, 600, true)
  assert.ok(close(mid.progress, 0.5))
  assert.ok(close(mid.scale, objScale * (bananaStartScale(seed) + (0.6 - bananaStartScale(seed)) * 0.5)))
  assert.ok(close(mid.rotationDeg, (bananaAngleDeg(seed, 1) + bananaAngleDeg(seed, 2)) / 2))
  // P = 1440（AR 3）：进度 0.5 在 t = S − P/2 = 880
  const slow = bananaOuter(seed, objScale, 5000 - 720, 5000, 1440, true)
  assert.ok(close(slow.progress, 0.5))
  // P = 450（AR 10）：进度 0.5 在 t = S − 225
  const fast = bananaOuter(seed, objScale, 5000 - 225, 5000, 450, true)
  assert.ok(close(fast.progress, 0.5))
  // 与旧的 600 不同：同一个 t，P 不同进度不同
  assert.ok(Math.abs(bananaOuter(seed, objScale, 5000 - 300, 5000, 1440, true).progress - bananaOuter(seed, objScale, 5000 - 300, 5000, 600, true).progress) > 0.2)
})

test('香蕉：命中后进度封顶 1（DrawableBanana.cs:71-72）；漏接自由外推（:70 注释）', () => {
  const seed = 1337
  // S = 1600，P = 600，原点 1000；t = 2500 ⇒ 进度 1500/600 = 2.5
  const hit = bananaOuter(seed, 1, 1600 + 900, 1600, 600, true)
  assert.equal(hit.progress, 1)
  assert.ok(close(hit.scale, 0.6))
  assert.ok(close(hit.rotationDeg, bananaAngleDeg(seed, 2)))
  const miss = bananaOuter(seed, 1, 1600 + 900, 1600, 600, false)
  assert.ok(close(miss.progress, 1500 / 600))
  assert.ok(close(miss.scale, bananaStartScale(seed) + (0.6 - bananaStartScale(seed)) * 2.5))
  assert.ok(close(miss.rotationDeg, bananaAngleDeg(seed, 1) + (bananaAngleDeg(seed, 2) - bananaAngleDeg(seed, 1)) * 2.5))
  // 未到 1 之前 hit / miss 相同
  const early = bananaOuter(seed, 1, 1300, 1600, 600, false)
  assert.deepEqual(early, bananaOuter(seed, 1, 1300, 1600, 600, true))
})

test('outerTransformAt：四种 kind 的分派；果实不随时间变；tinyDroplet 同 droplet；香蕉 scaleMultiplier = 缩放 / objectScale', () => {
  const S = 5000
  const seed = catchRandomSeed(S)
  const P = 600
  const f1 = outerTransformAt('fruit', S, 0.6, 4500, P, false)
  const f2 = outerTransformAt('fruit', S, 0.6, 9000, P, true)
  assert.equal(f1.rotationDeg, fruitTiltDeg(seed))
  assert.deepEqual(f1, f2)
  assert.equal(f1.scaleMultiplier, 1)
  const d = outerTransformAt('droplet', S, 0.6, 4700, P, false)
  assert.equal(d.rotationDeg, dropletRotationDeg(seed, 4700, S, P))
  assert.equal(d.scaleMultiplier, 1)
  assert.deepEqual(outerTransformAt('tinyDroplet', S, 0.6, 4700, P, false), d)
  const b = outerTransformAt('banana', S, 0.6, 4700, P, false)
  const bo = bananaOuter(seed, 0.6, 4700, S, P, false)
  assert.equal(b.rotationDeg, bo.rotationDeg)
  assert.ok(close(b.scaleMultiplier, bo.scale / 0.6))
  // P 不同 ⇒ 同一个 t 的香蕉与水滴转角不同（原点 S − P 随 P 移动）
  assert.notEqual(outerTransformAt('banana', S, 0.6, 4700, 1440, false).rotationDeg, b.rotationDeg)
  assert.notEqual(outerTransformAt('droplet', S, 0.6, 4700, 450, false).rotationDeg, d.rotationDeg)
  // 签名：没有 aliveStartMs / fallMs 两个参数
  assert.equal(outerTransformAt.length, 6)
})

test('盘上冻结旋转：取判定那一刻的值（CaughtObject.cs:61），之后不再随 t 变化', () => {
  const S = 5000
  const P = 600
  const seed = catchRandomSeed(S)
  assert.equal(caughtRotationDeg('fruit', S, 0.6, 5000, P), fruitTiltDeg(seed))
  assert.equal(caughtRotationDeg('droplet', S, 0.6, 5000, P), dropletRotationDeg(seed, 5000, S, P))
  assert.equal(caughtRotationDeg('tinyDroplet', S, 0.6, 5010, P), dropletRotationDeg(seed, 5010, S, P))
  // 香蕉：命中后封顶
  assert.equal(caughtRotationDeg('banana', S, 0.6, 5200, P), bananaAngleDeg(seed, 2))
  assert.equal(caughtRotationDeg.length, 5)
})
