// 21e 1b-A2：失败掉落的公共纯函数与状态簿。期望值全是手算的字面数字（式子写在注释里），不调被测函数算期望。
// 出处：`FailAnimationContainer.cs`（`pinned-b11b274d`）`:133`（物件层淡出 duration/2 = 1250）、`:208`（`NextSingle(-90, 90)`）、`:221-229`（2500 ms、0.5 倍、下移 400，线性）。
//
// 拔线（在 mut-copy 副本里做，见 21e 1b-A2 报告）：u1 `failDropPose` 不乘 p → 姿态几条红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import {
  FAIL_DROP_DURATION_MS,
  FAIL_DROP_END_SCALE,
  FAIL_DROP_OFFSET_Y,
  FAIL_DROP_ROTATION_MAX_DEG,
  FAIL_DROP_ROTATION_MIN_DEG,
  FAIL_OBJECT_LAYER_FADE_MS,
  FailDropBook,
  applyFailDropAbout,
  applyFailDropAtCentre,
  failDropPose,
  failDropProgress,
  failDropRotationDeg,
  failObjectLayerAlpha,
  failRotateScaleAbout,
  resetFailDropTarget,
} from './failDrop.ts'

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

test('常量：官方字面值（2500、0.5、400、[-90, 90)、1250）', () => {
  assert.equal(FAIL_DROP_DURATION_MS, 2500)
  assert.equal(FAIL_DROP_END_SCALE, 0.5)
  assert.equal(FAIL_DROP_OFFSET_Y, 400)
  assert.equal(FAIL_DROP_ROTATION_MIN_DEG, -90)
  assert.equal(FAIL_DROP_ROTATION_MAX_DEG, 90)
  assert.equal(FAIL_OBJECT_LAYER_FADE_MS, 1250)
})

test('failDropProgress：起点后 0 / 937.5 / 1250 / 2500 ms 是 0 / 0.375 / 0.5 / 1（线性，没有缓动）', () => {
  // dropStart = 1000：937.5 / 2500 = 0.375；1250 / 2500 = 0.5；2500 / 2500 = 1。
  assert.equal(failDropProgress(1000, 1000, false), 0)
  assert.equal(failDropProgress(1937.5, 1000, false), 0.375)
  assert.equal(failDropProgress(2250, 1000, false), 0.5)
  assert.equal(failDropProgress(3500, 1000, false), 1)
})

test('failDropProgress：起点之前夹到 0，超过 2500 ms 夹到 1，非有限数当 0', () => {
  assert.equal(failDropProgress(500, 1000, false), 0)
  assert.equal(failDropProgress(9000, 1000, false), 1)
  assert.equal(failDropProgress(Number.NaN, 1000, false), 0)
})

test('failDropProgress：terminal 恒为 1，不看时间（返回键的 FinishTransforms(true)）', () => {
  assert.equal(failDropProgress(1000, 1000, true), 1)
  assert.equal(failDropProgress(0, 1000, true), 1)
  assert.equal(failDropProgress(Number.NaN, 1000, true), 1)
})

test('failObjectLayerAlpha：失败后 0 / 312.5 / 625 / 1250 ms 是 1 / 0.75 / 0.5 / 0；之前夹到 1，之后夹到 0', () => {
  // failStart = 1000：1 − 312.5/1250 = 0.75；1 − 625/1250 = 0.5；1 − 1250/1250 = 0。
  assert.equal(failObjectLayerAlpha(1000, 1000, false), 1)
  assert.equal(failObjectLayerAlpha(1312.5, 1000, false), 0.75)
  assert.equal(failObjectLayerAlpha(1625, 1000, false), 0.5)
  assert.equal(failObjectLayerAlpha(2250, 1000, false), 0)
  assert.equal(failObjectLayerAlpha(500, 1000, false), 1)
  assert.equal(failObjectLayerAlpha(9000, 1000, false), 0)
})

test('failObjectLayerAlpha：terminal 恒为 0', () => {
  assert.equal(failObjectLayerAlpha(1000, 1000, true), 0)
  assert.equal(failObjectLayerAlpha(0, 1000, true), 0)
})

test('failDropRotationDeg：random 0 → −90，0.25 → −45，0.5 → 0，0.75 → 45（−90 + 180 × random）', () => {
  assert.equal(failDropRotationDeg(0), -90)
  assert.equal(failDropRotationDeg(0.25), -45)
  assert.equal(failDropRotationDeg(0.5), 0)
  assert.equal(failDropRotationDeg(0.75), 45)
})

test('failDropPose：进度 0 → 恒等', () => {
  const pose = failDropPose(0, 60, 640)
  // −0 与 0 在这里等价（θ 为负时 θ·0 = −0），用 === 比较。
  assert.ok(pose.rotationRad === 0, `旋转 ${pose.rotationRad}`)
  assert.equal(pose.scaleFactor, 1)
  assert.equal(pose.offsetY, 0)
})

test('failDropPose：进度 0.375、θ = 60°、下移 640 → 旋转 22.5° = π/8、缩放 0.8125、下移 240', () => {
  // 60 × 0.375 = 22.5°；1 − 0.5 × 0.375 = 0.8125；640 × 0.375 = 240。
  const pose = failDropPose(0.375, 60, 640)
  assertClose(pose.rotationRad, Math.PI / 8, '旋转')
  assert.equal(pose.scaleFactor, 0.8125)
  assert.equal(pose.offsetY, 240)
})

test('failDropPose：进度 0.5、θ = −90° → 旋转 −45° = −π/4、缩放 0.75、下移 320', () => {
  const pose = failDropPose(0.5, -90, 640)
  assertClose(pose.rotationRad, -Math.PI / 4, '旋转')
  assert.equal(pose.scaleFactor, 0.75)
  assert.equal(pose.offsetY, 320)
})

test('failDropPose：进度 1、θ = 90° → 旋转 π/2、缩放 0.5、下移 640（终点）', () => {
  const pose = failDropPose(1, 90, 640)
  assertClose(pose.rotationRad, Math.PI / 2, '旋转')
  assert.equal(pose.scaleFactor, 0.5)
  assert.equal(pose.offsetY, 640)
})

test('failRotateScaleAbout：绕 (100, 200) 转 90°（顺时针，屏幕坐标 y 向下）并缩 0.5', () => {
  // 点 (200, 200)：相对枢轴 (100, 0)。顺时针 90°（y 向下）：(100, 0) → (0, 100)；× 0.5 → (0, 50)；回到 (100, 250)。
  const right = failRotateScaleAbout(100, 200, 200, 200, Math.PI / 2, 0.5)
  assertClose(right.x, 100, '右边的点 x')
  assertClose(right.y, 250, '右边的点 y')
  // 点 (100, 100)：相对枢轴 (0, −100)（正上方）。顺时针 90°：上 → 右，(0, −100) → (100, 0)；× 0.5 → (50, 0)；回到 (150, 200)。
  const above = failRotateScaleAbout(100, 200, 100, 100, Math.PI / 2, 0.5)
  assertClose(above.x, 150, '上方的点 x')
  assertClose(above.y, 200, '上方的点 y')
})

test('failRotateScaleAbout：枢轴自己不动；旋转 0 缩放 1 是恒等', () => {
  const pivot = failRotateScaleAbout(30, 40, 30, 40, 1.2, 0.5)
  assertClose(pivot.x, 30, '枢轴 x')
  assertClose(pivot.y, 40, '枢轴 y')
  const same = failRotateScaleAbout(30, 40, 77, -5, 0, 1)
  assertClose(same.x, 77, '恒等 x')
  assertClose(same.y, -5, '恒等 y')
})

// ---------------------------------------------------------------------------------------------
// 套用到裸 Pixi Container 上
// ---------------------------------------------------------------------------------------------

test('applyFailDropAbout：pivot 与 position 在枢轴上，position.y 加下移量，子节点落在 枢轴 + (0, 下移) + s·R·(q − 枢轴)', () => {
  const stage = new Container()
  const target = new Container()
  const child = new Container()
  stage.addChild(target)
  target.addChild(child)
  child.position.set(400, 150)
  // 枢轴 (300, 150)；进度 0.5、θ = 40°、下移 640：旋转 20°、缩放 0.75、下移 320。
  applyFailDropAbout(target, 300, 150, failDropPose(0.5, 40, 640))
  assert.equal(target.pivot.x, 300)
  assert.equal(target.pivot.y, 150)
  assert.equal(target.position.x, 300)
  assert.equal(target.position.y, 470)
  assertClose(target.rotation, (20 * Math.PI) / 180, '旋转')
  assert.equal(target.scale.x, 0.75)
  assert.equal(target.scale.y, 0.75)
  // 子节点相对枢轴 (100, 0)，× 0.75 = (75, 0)，顺时针 20°：(75·cos20°, 75·sin20°) = (70.47694655894313, 25.651510749425153)；
  // 加枢轴下移后的位置 (300, 470)：(370.47694655894313, 495.65151074942515)。
  const global = child.toGlobal({ x: 0, y: 0 })
  assertClose(global.x, 370.47694655894313, '子节点全局 x')
  assertClose(global.y, 495.65151074942515, '子节点全局 y')
})

test('applyFailDropAtCentre：pivot 不动（保持 0），position 是中心加下移量，旋转与缩放写姿态', () => {
  const target = new Container()
  // 进度 1、θ = −90°、下移 640：旋转 −π/2、缩放 0.5、下移 640。
  applyFailDropAtCentre(target, 250, 100, failDropPose(1, -90, 640))
  assert.equal(target.pivot.x, 0)
  assert.equal(target.pivot.y, 0)
  assert.equal(target.position.x, 250)
  assert.equal(target.position.y, 740)
  assertClose(target.rotation, -Math.PI / 2, '旋转')
  assert.equal(target.scale.x, 0.5)
  assert.equal(target.scale.y, 0.5)
})

test('resetFailDropTarget：套用之后复原成恒等（pivot、position 归零，旋转 0，缩放 1）', () => {
  const target = new Container()
  applyFailDropAbout(target, 300, 150, failDropPose(0.5, 40, 640))
  resetFailDropTarget(target)
  assert.equal(target.pivot.x, 0)
  assert.equal(target.pivot.y, 0)
  assert.equal(target.position.x, 0)
  assert.equal(target.position.y, 0)
  assert.equal(target.rotation, 0)
  assert.equal(target.scale.x, 1)
  assert.equal(target.scale.y, 1)
})

// ---------------------------------------------------------------------------------------------
// FailDropBook
// ---------------------------------------------------------------------------------------------

/** 依次吐出给定数的随机源（用完就抛，防止测试悄悄多消耗随机数）。 */
function sequence(values: readonly number[]): () => number {
  let i = 0
  return () => {
    const v = values[i++]
    if (v === undefined) throw new Error('随机源用完了')
    return v
  }
}

test('FailDropBook：失败开始那一刻在场的物件起点是失败那一刻；之后才进场的物件起点是它第一次被套用的那一帧；θ 每个物件一次', () => {
  // 随机数 0 → −90°，0.5 → 0°，0.75 → 45°（−90 + 180 × random）。
  const book = new FailDropBook(sequence([0, 0.5, 0.75]))
  assert.equal(book.active, false)
  assert.equal(book.layerAlpha(123), 1, '没开始时物件层不透明')

  book.set({ failStartTrackMs: 5000, terminal: false }, ['a', 'b'])
  assert.equal(book.active, true)
  assert.equal(book.failStartTrackMs, 5000)
  assert.equal(book.terminal, false)

  const a = book.recordFor('a', 5016)
  assert.deepEqual(a, { thetaDeg: -90, dropStartTrackMs: 5000 })
  const b = book.recordFor('b', 5016)
  assert.deepEqual(b, { thetaDeg: 0, dropStartTrackMs: 5000 })
  // 失败之后才进场：起点是这一帧。
  const c = book.recordFor('c', 5200)
  assert.deepEqual(c, { thetaDeg: 45, dropStartTrackMs: 5200 })
  // 已有的记录不变（θ 与起点只定一次）。
  assert.equal(book.recordFor('a', 9999), a)
  assert.equal(book.recordFor('c', 9999), c)
})

test('FailDropBook：progressOf 与 layerAlpha 按各自的起点算；terminal 之后进度 1、透明度 0，记录与起点不变', () => {
  const book = new FailDropBook(sequence([0, 0.5]))
  book.set({ failStartTrackMs: 5000, terminal: false }, ['a'])
  const a = book.recordFor('a', 5016)
  const late = book.recordFor('late', 5500)
  // a 起点 5000：5000 + 1250 → 0.5。late 起点 5500：5500 + 625 → 0.25。物件层起点 5000：5000 + 625 → alpha 0.5。
  assert.equal(book.progressOf(a, 6250), 0.5)
  assert.equal(book.progressOf(late, 6125), 0.25)
  assert.equal(book.layerAlpha(5625), 0.5)

  book.set({ failStartTrackMs: 5000, terminal: true })
  assert.equal(book.terminal, true)
  assert.equal(book.progressOf(a, 5001), 1)
  assert.equal(book.progressOf(late, 5001), 1)
  assert.equal(book.layerAlpha(5001), 0)
  assert.equal(book.failStartTrackMs, 5000)
  assert.equal(book.recordFor('a', 9999), a)
})

test('FailDropBook：已经在进行时再传非 null（返回键）不改起点，也不重新记 presentKeys', () => {
  const book = new FailDropBook(sequence([0.5]))
  book.set({ failStartTrackMs: 5000, terminal: false }, ['a'])
  book.set({ failStartTrackMs: 7000, terminal: true }, ['zzz'])
  assert.equal(book.failStartTrackMs, 5000)
  assert.deepEqual([...book.entries()].map(([k]) => k), ['a'])
})

test('FailDropBook：presentKeys 里的重复键只消耗一次随机数', () => {
  const book = new FailDropBook(sequence([0.5]))
  book.set({ failStartTrackMs: 100, terminal: false }, ['a', 'a'])
  assert.deepEqual([...book.entries()].map(([k]) => k), ['a'])
})

test('FailDropBook：set(null) 复原——不在进行、记录清空、物件层透明度回到 1；再开始时重新抽 θ', () => {
  const book = new FailDropBook(sequence([0, 1 - Number.EPSILON]))
  book.set({ failStartTrackMs: 5000, terminal: true }, ['a'])
  book.set(null)
  assert.equal(book.active, false)
  assert.equal(book.failStartTrackMs, null)
  assert.equal(book.terminal, false)
  assert.equal([...book.entries()].length, 0)
  assert.equal(book.layerAlpha(9999), 1)
  // 再次开始：新的记录，随机数重新抽（第二个值 ≈ 1 → θ 趋近 90 但小于 90）。
  book.set({ failStartTrackMs: 8000, terminal: false })
  const again = book.recordFor('a', 8010)
  assert.equal(again.dropStartTrackMs, 8010)
  assert.ok(again.thetaDeg < 90 && again.thetaDeg > 89.99, `θ ${again.thetaDeg}`)
})
