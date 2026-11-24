// 342：判定线的动效曲线（`hitErrorLineCurves.ts`）。期望值从原来的 CSS 关键帧（`line-width` / `line-alpha` / `line-quick`）手算：
//   - 0 → 100 ms：宽度按 --ease-out-quint 从 0 升到 1，透明度从 0 升到 0.6；
//   - 100 → 5100 ms：宽度按 --ease-in-quint 从 1 落到 0，透明度线性从 0.6 落到 0；
//   - 快淡（寿命短于 5100 ms）：宽度恒为 1，透明度从 0.6 线性落到 0，100 ms；从 0.6 起算，不接着当前透明度。
// 逐点对照浏览器自己算的同一组关键帧在 `tests/342-hit-error-canvas.spec.ts` 的 B 里做；这里守端点、分段边界、连续性与快淡。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cubicBezier, EASE_IN_QUINT, EASE_OUT_QUINT, lineLookInto, type LineLook } from './hitErrorLineCurves.ts'

const fresh = (): LineLook => ({ scaleX: NaN, alpha: NaN })

test('三次贝塞尔：线性的那条与端点', () => {
  const linear = cubicBezier(0, 0, 1, 1)
  assert.ok(Math.abs(linear(0.3) - 0.3) < 1e-7)
  assert.equal(linear(0), 0)
  assert.equal(linear(1), 1)
  for (const ease of [EASE_OUT_QUINT, EASE_IN_QUINT]) {
    assert.ok(Math.abs(ease(0)) < 1e-12)
    assert.ok(Math.abs(ease(1) - 1) < 1e-12)
  }
})

test('缓动单调不减（两条都是）', () => {
  for (const ease of [EASE_OUT_QUINT, EASE_IN_QUINT]) {
    let prev = -1
    for (let i = 0; i <= 400; i++) {
      const v = ease(i / 400)
      assert.ok(v >= prev - 1e-12, `第 ${i} 点回落：${prev} → ${v}`)
      prev = v
    }
  }
})

test('淡入段：0 → 100 ms 宽度与透明度都按 out-quint 走，100 ms 时到 1 与 0.6', () => {
  const start = 1000
  const end = start + 5100
  const l = fresh()
  lineLookInto(l, start + 50, start, end)
  assert.ok(Math.abs(l.scaleX - EASE_OUT_QUINT(0.5)) < 1e-12)
  assert.ok(Math.abs(l.alpha - 0.6 * EASE_OUT_QUINT(0.5)) < 1e-12)
  lineLookInto(l, start + 100, start, end)
  assert.ok(Math.abs(l.scaleX - 1) < 1e-12)
  assert.ok(Math.abs(l.alpha - 0.6) < 1e-12)
})

test('淡出段：100 → 5100 ms 宽度按 in-quint 落，透明度线性落；中点 2600 ms 是 0.5 与 0.3', () => {
  const start = 1000
  const end = start + 5100
  const l = fresh()
  lineLookInto(l, start + 2600, start, end)
  assert.ok(Math.abs(l.scaleX - (1 - EASE_IN_QUINT(0.5))) < 1e-12)
  assert.ok(Math.abs(l.alpha - 0.3) < 1e-12)
  // in-quint 起步慢：淡出的前半段宽度几乎不动。
  lineLookInto(l, start + 600, start, end)
  assert.ok(l.scaleX > 0.99, `600 ms 时宽度 ${l.scaleX}`)
})

test('寿命两端：起始之前与 5100 ms 之后都是 0；5099 ms 还有一点点', () => {
  const start = 1000
  const end = start + 5100
  const l = fresh()
  lineLookInto(l, start - 1, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, end, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, end - 1, start, end)
  assert.ok(l.scaleX > 0 && l.scaleX < 0.01, `5099 ms 时宽度 ${l.scaleX}`)
  assert.ok(l.alpha > 0 && l.alpha < 0.01, `5099 ms 时透明度 ${l.alpha}`)
})

test('快淡（endMs − startMs 短于 5100）：宽度恒为 1，从 0.6 线性落到 0，100 ms', () => {
  // `pushLine` 挤掉一条线时把它的 endMs 改成「挤掉的那一刻 + 100」，所以这里的快淡从 3000 开始。
  const start = 1000
  const quickStart = 3000
  const end = quickStart + 100
  const l = fresh()
  lineLookInto(l, quickStart, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [1, 0.6])
  lineLookInto(l, quickStart + 50, start, end)
  assert.ok(Math.abs(l.alpha - 0.3) < 1e-12)
  assert.equal(l.scaleX, 1)
  lineLookInto(l, end, start, end)
  assert.equal(l.alpha, 0)
})

test('快淡从 0.6 起算，不接着当前透明度：挤掉那一刻原来的线本来该是 0.372（年龄 2000 ms）', () => {
  // 原来的 CSS 换了动画名就从头开始（`.line.quick` 只有 `line-quick`），宽度与透明度都跳回 1 与 0.6；这里照做。
  const start = 1000
  const l = fresh()
  lineLookInto(l, 3000, start, 3100)
  assert.equal(l.alpha, 0.6)
  const normal = fresh()
  lineLookInto(normal, 3000, start, start + 5100)
  assert.ok(Math.abs(normal.alpha - 0.6 * (1 - (2000 - 100) / 5000)) < 1e-12)
  assert.ok(normal.alpha < 0.6)
})
