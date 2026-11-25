// 342：判定线的动效曲线（`hitErrorLineCurves.ts`）。期望值按官方 `BarHitErrorMeter.cs`（b11b274）手算：
//   - 淡入 100 ms：透明度 `FadeTo(0.6, 100, OutQuint)`（:479）、宽度 `ResizeWidthTo(1, 100, OutQuint)`（:480）；
//   - 淡出 5000 ms：透明度 `FadeOut(5000)`（:482）未给缓动，框架默认 `Easing.None`，即线性（`osu.Framework/Graphics/TransformSequenceExtensions.cs:67`）；
//     宽度 `ResizeWidthTo(0, 5000, InQuint)`（:483）；
//   - 挤掉（超出 `max_concurrent_judgements` = 50，:52）：`ClearTransforms()`（:417）之后 `FadeOut(100)`（:418）：宽度冻结在挤掉那一刻，
//     透明度从那一刻的值线性淡到 0（框架默认线性，`osu.Framework/Graphics/TransformableExtensions.cs:307`）。
// OutQuint = 1 − (1 − t)⁵，InQuint = t⁵：`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:81-85`。
// 浏览器那边的逐点对照在 `tests/342-hit-error-canvas.spec.ts` 的 B；这里守数值、分段边界、连续性和挤掉的行为。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineLookInto, LINE_LIFE_MS, type LineLook } from './hitErrorLineCurves.ts'
import { HitErrorMeterModel } from './hitErrorMeterModel.ts'
import { HitResult } from '../../scoring/hitResult.ts'

const fresh = (): LineLook => ({ scaleX: NaN, alpha: NaN })
const outQuint = (t: number): number => 1 - (1 - t) ** 5
const inQuint = (t: number): number => t ** 5
const START = 1000
const EVICTED_AT = 3000

test('淡入段（:479-480）：透明度与宽度都是 OutQuint，不是线性；100 ms 落在 0.6 与 1', () => {
  const l = fresh()
  lineLookInto(l, START + 25, START)
  assert.ok(Math.abs(l.scaleX - outQuint(0.25)) < 1e-12, `宽度 ${l.scaleX}`)
  assert.ok(Math.abs(l.alpha - 0.6 * outQuint(0.25)) < 1e-12, `透明度 ${l.alpha}`)
  lineLookInto(l, START + 100, START)
  assert.deepEqual([l.scaleX, l.alpha], [1, 0.6])
})

test('淡出段（:482-483）：透明度线性降到 0，宽度 InQuint 降到 0；中点 2600 ms 是 0.3 与 1 − 0.5⁵', () => {
  const l = fresh()
  lineLookInto(l, START + 2600, START)
  assert.ok(Math.abs(l.alpha - 0.3) < 1e-12, `透明度 ${l.alpha}`)
  assert.ok(Math.abs(l.scaleX - (1 - inQuint(0.5))) < 1e-12, `宽度 ${l.scaleX}`)
})

test('分段边界连续：100 ms 两侧宽度与透明度都不跳', () => {
  const before = fresh()
  const after = fresh()
  lineLookInto(before, START + 99.999, START)
  lineLookInto(after, START + 100.001, START)
  assert.ok(Math.abs(before.scaleX - after.scaleX) < 1e-4)
  assert.ok(Math.abs(before.alpha - after.alpha) < 1e-4)
})

test('寿命两端：起始之前与 5100 ms 之后都是 0；5099 ms 还有一点点', () => {
  const l = fresh()
  lineLookInto(l, START - 1, START)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, START + LINE_LIFE_MS, START)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, START + LINE_LIFE_MS - 1, START)
  assert.ok(l.scaleX > 0 && l.scaleX < 0.01, `5099 ms 时宽度 ${l.scaleX}`)
  assert.ok(l.alpha > 0 && l.alpha < 0.01, `5099 ms 时透明度 ${l.alpha}`)
})

test('挤掉的线（:417-418）：宽度冻结在挤掉那一刻，透明度从那一刻的值线性淡到 0（100 ms）', () => {
  // 挤掉那一刻线的年龄是 2000 ms：淡出段的 p = 0.38。
  const p = (EVICTED_AT - START - 100) / 5000
  const scale = 1 - inQuint(p)
  const alpha = 0.6 * (1 - p)
  const l = fresh()
  lineLookInto(l, EVICTED_AT, START, EVICTED_AT)
  assert.ok(Math.abs(l.scaleX - scale) < 1e-12 && Math.abs(l.alpha - alpha) < 1e-12, `挤掉那一刻 宽度 ${l.scaleX} 透明度 ${l.alpha}`)
  lineLookInto(l, EVICTED_AT + 50, START, EVICTED_AT)
  assert.ok(Math.abs(l.scaleX - scale) < 1e-12, `宽度应冻结在 ${scale}，实际 ${l.scaleX}`)
  assert.ok(Math.abs(l.alpha - alpha / 2) < 1e-12, `透明度应线性减半到 ${alpha / 2}，实际 ${l.alpha}`)
  lineLookInto(l, EVICTED_AT + 100, START, EVICTED_AT)
  assert.equal(l.alpha, 0)
})

test('挤掉的线不从满宽、0.6 重开（改前的做法）：挤掉之后 1 ms，宽度与透明度都还是挤掉那一刻的值', () => {
  const l = fresh()
  lineLookInto(l, EVICTED_AT + 1, START, EVICTED_AT)
  assert.ok(l.scaleX < 1, `宽度应是挤掉那一刻的值，不是 1：${l.scaleX}`)
  assert.ok(l.alpha < 0.6, `透明度应从挤掉那一刻的值起算，不是 0.6：${l.alpha}`)
})

test('模型：超出 50 条时挤掉最早还要活很久的那条，记下挤掉的时刻；已经在快淡的不再挤', () => {
  const m = new HitErrorMeterModel([{ result: HitResult.Great, lengthMs: 50 }])
  for (let i = 0; i < 51; i++) m.pushLine(0, HitResult.Great, START)
  const first = m.lines[0]!
  m.pushLine(0, HitResult.Great, EVICTED_AT)
  assert.equal(first.evictedMs, EVICTED_AT, '第一条应在 3000 ms 被挤掉')
  assert.equal(first.endMs, EVICTED_AT + 100)
  m.pushLine(0, HitResult.Great, EVICTED_AT + 10)
  assert.equal(first.evictedMs, EVICTED_AT, '已经在快淡的那条不再挤')
  assert.equal(m.lines[1]!.evictedMs, EVICTED_AT + 10, '第二条接着被挤')
})
