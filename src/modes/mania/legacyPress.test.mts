import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacyPressTracker, type ColumnLightReading } from './legacyPress.ts'

// 期望值一律写成字面量，手算过程写在注释里。
// 键位区：松开后 80 ms 复原（LegacyKeyArea.cs:103-110）；再按下取消未到的复原（TargetGroupingTransformTracker.cs:242-253）。
// 列光：按下即时 1；松开后 250 ms 线性收到 0（LegacyColumnBackground.cs:80-101）。

const EPS = 1e-9

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: got ${actual}, want ${expected}`)
}

function light(tracker: LegacyPressTracker, column: number, wallMs: number): ColumnLightReading {
  const out: ColumnLightReading = { alpha: -1, scaleY: -1 }
  tracker.columnLight(column, wallMs, out)
  return out
}

test('键位区：按下即时，按下的那一刻就是按下图', () => {
  const t = new LegacyPressTracker(4)
  t.press(0, 1000)
  assert.equal(t.keyDown(0, 1000), true)
})

test('键位区：松开后 79 ms 仍是按下图，80 ms 复原', () => {
  // 手算：松开于 500，复原 = 500 + 80 = 580。579 < 580 → 按下图；580 不小于 580 → 抬起图。
  const t = new LegacyPressTracker(4)
  t.press(1, 0)
  t.release(1, 500)
  assert.equal(t.keyDown(1, 579), true)
  assert.equal(t.keyDown(1, 580), false)
})

test('键位区：松开后 40 ms 再按下，到 200 ms 仍是按下图（延迟的复原被取消）', () => {
  // 手算：松开于 1000，原定复原于 1080；1040 再按下，框架删掉排在后面的复原，所以 1080 仍是按下图。
  // 1240 = 1040 + 200，仍按住，仍是按下图。之后松开于 1300，新的复原于 1380：1379 仍按下，1380 复原。
  const t = new LegacyPressTracker(4)
  t.press(2, 0)
  t.release(2, 1000)
  t.press(2, 1040)
  assert.equal(t.keyDown(2, 1080), true)
  assert.equal(t.keyDown(2, 1240), true)
  t.release(2, 1300)
  assert.equal(t.keyDown(2, 1379), true)
  assert.equal(t.keyDown(2, 1380), false)
})

test('列光：按下 1、1（即时）', () => {
  // 手算：按下即时 FadeIn()、ScaleTo(One) 无时长；按住期间保持 1、1。
  const t = new LegacyPressTracker(4)
  t.press(3, 0)
  assert.deepEqual(light(t, 3, 0), { alpha: 1, scaleY: 1 })
  assert.deepEqual(light(t, 3, 9999), { alpha: 1, scaleY: 1 })
})

test('列光：松开后 125 ms 为 0.5、0.5；250 ms 为 0、0；之后保持 0', () => {
  // 手算：松开于 1000。125 ms 时 1 − 125/250 = 0.5；250 ms 时 1 − 250/250 = 0；300 ms 时 max(0, 1 − 300/250) = 0。
  const t = new LegacyPressTracker(4)
  t.press(0, 0)
  t.release(0, 1000)
  assert.deepEqual(light(t, 0, 1125), { alpha: 0.5, scaleY: 0.5 })
  assert.deepEqual(light(t, 0, 1250), { alpha: 0, scaleY: 0 })
  assert.deepEqual(light(t, 0, 1300), { alpha: 0, scaleY: 0 })
})

test('列光：淡出中再按下，立即回到 1、1', () => {
  // 手算：松开于 1000，1125 时为 0.5、0.5；此刻再按下，即时回到 1、1；之后按住期间保持 1、1。
  const t = new LegacyPressTracker(4)
  t.press(0, 0)
  t.release(0, 1000)
  assert.deepEqual(light(t, 0, 1125), { alpha: 0.5, scaleY: 0.5 })
  t.press(0, 1125)
  assert.deepEqual(light(t, 0, 1125), { alpha: 1, scaleY: 1 })
  assert.deepEqual(light(t, 0, 5000), { alpha: 1, scaleY: 1 })
})

test('列光：从没按过为 0、0；松开失配（没有按下就松开）忽略', () => {
  // 手算：列 2 从没按下；release(2, 100) 按「没有按住」忽略，之后仍是从没按过，读数 0、0，键位区抬起。
  const t = new LegacyPressTracker(4)
  t.release(2, 100)
  assert.deepEqual(light(t, 2, 100), { alpha: 0, scaleY: 0 })
  assert.equal(t.keyDown(2, 100), false)
})

test('越界列号：不抛错，不改别的列', () => {
  // 手算：4 列，合法列号 0..3。press(4)、press(-1)、release(7) 都忽略；列 0 仍按住，读数 1、1。
  // 列 1 从没按过，读数 0、0。release(4, 500) 也忽略，列 0 仍按住。
  const t = new LegacyPressTracker(4)
  t.press(0, 0)
  assert.doesNotThrow(() => t.press(4, 0))
  assert.doesNotThrow(() => t.press(-1, 0))
  assert.doesNotThrow(() => t.release(7, 10))
  assert.doesNotThrow(() => t.release(4, 500))
  assert.equal(t.keyDown(0, 600), true)
  assert.deepEqual(light(t, 0, 600), { alpha: 1, scaleY: 1 })
  assert.deepEqual(light(t, 1, 600), { alpha: 0, scaleY: 0 })
  assert.equal(t.keyDown(9, 0), false)
  assert.deepEqual(light(t, 9, 0), { alpha: 0, scaleY: 0 })
})

test('读数写进调用方对象：alpha 与 scaleY 同值', () => {
  // 手算：松开于 0，250 ms 线性到 0；时刻 62.5 时 1 − 62.5/250 = 0.75。
  const t = new LegacyPressTracker(2)
  t.press(1, 0)
  t.release(1, 0)
  const out: ColumnLightReading = { alpha: -1, scaleY: -1 }
  t.columnLight(1, 62.5, out)
  close(out.alpha, 0.75, 'alpha at 62.5 ms')
  close(out.scaleY, 0.75, 'scaleY at 62.5 ms')
})
