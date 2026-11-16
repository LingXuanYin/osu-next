// 119（A-13）：官方 IntroTriangles.cs GlitchingTriangles（`Update()` 里按 22 ms 节拍生成、FadeOutFromOne(120)）的纯模型核验。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createGlitchTriangles, stepGlitchTriangles, GLITCH_FADE_MS, GLITCH_SPAWN_MS } from './introGlitch.ts'

function seq(values: number[]): () => number {
  let i = 0
  return () => values[i++ % values.length]!
}

test('第一帧立即生成一个；之后每帧至多一个，间隔以 22 ms 为节拍累加（官方 lastGenTime 的写法）', () => {
  const g = createGlitchTriangles()
  assert.equal(GLITCH_SPAWN_MS, 22)
  assert.equal(stepGlitchTriangles(g, 1060, seq([0.1])).length, 1, '首帧生成')
  // 官方首次生成时 lastGenTime = t + 22，下一个要等 now - lastGenTime > 22，即 now > t + 44。
  assert.equal(stepGlitchTriangles(g, 1083, seq([0.1])).length, 1, '1083 < 1104，不生成')
  assert.equal(stepGlitchTriangles(g, 1105, seq([0.1])).length, 2, '1105 > 1104 才生成下一个')
  assert.equal(stepGlitchTriangles(g, 1120, seq([0.1])).length, 2, 'lastGen 已累加到 1126，1120 不生成')
  // 一次大跳帧也只补一个（官方是每帧一次 if，不是 while）；旧的早已淡完。
  assert.equal(stepGlitchTriangles(g, 1500, seq([0.1])).length, 1, '跳帧后只剩新生成的 1 个')
})

test('尺寸 (rng+0.2)×80，位置取 rng 的 (x,y)，outlineOnly 取 rng()<0.5；120 ms 线性淡出后移除', () => {
  const g = createGlitchTriangles()
  // 调用顺序：outlineOnly、size、x、y（与官方对象初始化器的求值顺序一致）。
  const alive = stepGlitchTriangles(g, 0, seq([0.2, 0.5, 0.25, 0.75]))
  assert.equal(alive.length, 1)
  const t = alive[0]!
  assert.equal(t.outlineOnly, true)
  assert.ok(Math.abs(t.size - 56) < 1e-9)
  assert.deepEqual([t.x, t.y], [0.25, 0.75])
  assert.ok(Math.abs(t.alpha - 1) < 1e-9)
  const later = stepGlitchTriangles(g, 60, seq([0.9, 0, 0, 0]))
  const first = later.find((a) => a.id === t.id)!
  assert.ok(Math.abs(first.alpha - 0.5) < 1e-9, '60 ms 时 alpha 0.5')
  assert.equal(GLITCH_FADE_MS, 120)
  const gone = stepGlitchTriangles(g, 121, seq([0.9, 0, 0, 0]))
  assert.equal(gone.find((a) => a.id === t.id), undefined)
})
