// `src/modes/catch/catchMirror.ts` 的单测。seam 是导出的三个函数：`mirrorCatchX`、`mirrorCatchObjects`、
// `mirrorCatchJuiceStreamPath`。
//
// 期望值按官方 `CatchModMirror.cs`（pinned-b11b274d）与 `CatchHitObject.EffectiveX = clamp(OriginalX + XOffset, 0, 512)`
// （CatchHitObject.cs:72）手算：每类物件的 OriginalX、XOffset 怎么变，有效位置就怎么变。WIDTH = 512（CatchPlayfield.cs:24）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import type { CatchGameplayObject, CatchObjectKind } from './convert.ts'
import { mirrorCatchJuiceStreamPath, mirrorCatchObjects, mirrorCatchX } from './catchMirror.ts'

/** `CatchPlayfield.WIDTH`（CatchPlayfield.cs:24）。 */
const WIDTH = 512

/** 官方 `CatchHitObject.EffectiveX` 的 clamp（CatchHitObject.cs:72）。 */
function clampX(v: number): number {
  return Math.min(WIDTH, Math.max(0, v))
}

function obj(kind: CatchObjectKind, x: number, extra: Partial<CatchGameplayObject> = {}): CatchGameplayObject {
  return {
    kind,
    time: 1000,
    x,
    maxResult: HitResult.Great,
    comboColourIndex: 2,
    indexInBeatmap: 7,
    kiai: true,
    hyperDashTarget: null,
    samples: [],
    ...extra,
  }
}

const ALL_KINDS: readonly CatchObjectKind[] = ['fruit', 'droplet', 'tinyDroplet', 'banana']

test('每类物件的有效位置 x 变成 512 - x（水果、果汁流的嵌套 droplet/tinyDroplet、香蕉）：边界 0↔512，256 不动', () => {
  for (const kind of ALL_KINDS) {
    const out = mirrorCatchObjects([obj(kind, 100), obj(kind, 0), obj(kind, 512), obj(kind, 256)])
    assert.deepEqual(
      out.map((o) => o.x),
      [412, 512, 0, 256],
      kind,
    )
  }
})

test('混合的物件流：每个物件都被镜像，种类与顺序不变（不漏掉任何一类）', () => {
  const mixed = [obj('fruit', 10), obj('droplet', 20), obj('banana', 30), obj('tinyDroplet', 40)]
  const out = mirrorCatchObjects(mixed)
  assert.deepEqual(
    out.map((o) => [o.kind, o.x]),
    [
      ['fruit', 502],
      ['droplet', 492],
      ['banana', 482],
      ['tinyDroplet', 472],
    ],
  )
})

test('除 x 与 hyperDashTarget 之外的字段原样保留（时间、判定、连击色、序号、kiai、采样组的引用）', () => {
  const samples: CatchGameplayObject['samples'] = []
  const src = obj('droplet', 77, { samples })
  const [out] = mirrorCatchObjects([src])
  assert.ok(out)
  assert.equal(out.kind, 'droplet')
  assert.equal(out.time, 1000)
  assert.equal(out.maxResult, HitResult.Great)
  assert.equal(out.comboColourIndex, 2)
  assert.equal(out.indexInBeatmap, 7)
  assert.equal(out.kiai, true)
  assert.equal(out.samples, samples)
})

test('返回新数组与新对象，入参不被修改；双镜像恒等', () => {
  const src = [obj('fruit', 37.5), obj('banana', 0)]
  const before = JSON.stringify(src)
  const once = mirrorCatchObjects(src)
  assert.notEqual(once, src)
  assert.notEqual(once[0], src[0])
  assert.equal(JSON.stringify(src), before)
  assert.deepEqual(
    mirrorCatchObjects(once).map((o) => o.x),
    [37.5, 0],
  )
})

test('hyperDashTarget 指向的 x 跟着镜像（它指向的物件的位置变了），time 不变，null 保持 null', () => {
  const fruit = obj('fruit', 100, { hyperDashTarget: { x: 300, time: 1500 } })
  const plain = obj('droplet', 200)
  const out = mirrorCatchObjects([fruit, plain])
  assert.deepEqual(out[0]?.hyperDashTarget, { x: 212, time: 1500 })
  assert.equal(out[1]?.hyperDashTarget, null)
})

test('与官方逐字一致（I4）：镜像后有效位置 clamp(512-O + (-X), 0, 512) == 512 - clamp(O + X, 0, 512)，对 O、X 的网格（含越界）', () => {
  const offsets = [-40, -0.5, 0, 0.5, 100, 256, 499.5, 512, 540]
  const xOffsets = [-80, -20, -1, 0, 1, 19.5, 300, 470, 512]
  for (const O of offsets) {
    for (const X of xOffsets) {
      // 官方：OriginalX → WIDTH - OriginalX，XOffset → -XOffset（CatchModMirror.cs:57-58）
      const official = clampX(WIDTH - O + -X)
      // 我们：转谱之后只剩有效位置 clamp(O + X, 0, 512)，镜像成 512 - 它
      const ours = mirrorCatchX(clampX(O + X))
      assert.equal(ours, official, `O=${O} X=${X}`)
    }
  }
})

test('香蕉的 XOffset 用 512 - XOffset（CatchModMirror.cs:85）：香蕉的 OriginalX 恒为 0，有效位置就是 XOffset', () => {
  // Banana 与 BananaShower 都不给 OriginalX 赋值（BananaShower.cs:42-47），XOffset 是 0..512 的绝对随机值（CatchBeatmapProcessor.cs:83）
  const x = 123.25
  assert.equal(mirrorCatchObjects([obj('banana', x)])[0]?.x, WIDTH - x)
  // 反例：若照水果那样用 -XOffset（CatchModMirror.cs:58），有效位置 clamp(0 - X, 0, 512) 恒为 0
  assert.equal(clampX(0 + -x), 0)
})

test('果汁流路径：控制点的 x 取反，y 与类型不变，入参不被修改（CatchModMirror.cs:70-77）', () => {
  const path = [
    { x: 0, y: 0, type: 'B' },
    { x: 40, y: 12, type: 'L' },
    { x: -15.5, y: -3, type: 'B' },
  ]
  const before = JSON.stringify(path)
  const out = mirrorCatchJuiceStreamPath(path)
  assert.deepEqual(out, [
    { x: 0, y: 0, type: 'B' },
    { x: -40, y: 12, type: 'L' },
    { x: 15.5, y: -3, type: 'B' },
  ])
  assert.equal(JSON.stringify(path), before)
})

test('果汁流镜像后，嵌套物件的位置（起点 + 路径点）与镜像前的有效位置对称：(512 - O) + (-p.x) == 512 - (O + p.x)', () => {
  const O = 100
  const p = { x: 40, y: 12, type: 'L' }
  const mirroredPoint = mirrorCatchJuiceStreamPath([p])[0]
  assert.ok(mirroredPoint)
  assert.equal(WIDTH - O + mirroredPoint.x, mirrorCatchX(O + p.x))
})
