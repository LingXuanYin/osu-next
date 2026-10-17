// `argonBlob.ts` 单测（19f-b）。
//
// **独立预言（oracle）**：下面 `oracleAlpha` 是对 `sh_CircularBlobUtils.h:12-64`（framework @ `pinned-framework-2026.629.0`）的
// 第二份逐行直译，**不 import 任何产品代码**（只用 `statelessRng` 取 `noisePosition`，那是已有的独立验证过的模块）；写法刻意
// 与产品不同：用 vec2 小对象、`Math.hypot`、每点直接 `cos/sin`、`for` 里用 `int(ceil())`，没有整数格表、没有旋转递推、没有零带剪枝。
// 烘焙结果逐纹素对拍它；报告里的「最大误差」是 `|baked - round(255 * oracle)|` 的最大值（单位 = 1 个 8 位级别）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BLOB_AMPLITUDE, BLOB_FREQUENCY, BLOB_NOISE_RANGE, BLOB_TEXEL_PX, bakeBlobRows, blobAlphaAt, blobNoisePosition, blobParams, blobPathRadius, blobZeroBand } from './argonBlob.ts'

// ---- 预言：GLSL 直译 ------------------------------------------------------------------------------------------
type V2 = { x: number; y: number }
const v2 = (x: number, y: number): V2 => ({ x, y })
const fract = (x: number): number => x - Math.floor(x)
const mix = (a: number, b: number, t: number): number => a * (1 - t) + b * t
function oRandom(st: V2): number {
  return fract(Math.sin(st.x * 12.9898 + st.y * 78.233) * 43758.5453123)
}
function oNoise(st: V2): number {
  const i = v2(Math.floor(st.x), Math.floor(st.y))
  const f = v2(fract(st.x), fract(st.y))
  const a = oRandom(i)
  const b = oRandom(v2(i.x + 1, i.y))
  const c = oRandom(v2(i.x, i.y + 1))
  const d = oRandom(v2(i.x + 1, i.y + 1))
  const u = v2(f.x * f.x * (3 - 2 * f.x), f.y * f.y * (3 - 2 * f.y))
  return mix(a, b, u.x) + (c - a) * u.y * (1 - u.x) + (d - b) * u.x * u.y
}
function oSmoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1)
  return t * t * (3 - 2 * t)
}
function oracleAlpha(pixelPos: V2, innerRadius: number, texelSize: number, frequency: number, amplitude: number, noisePosition: V2): number {
  const HALF_PI = 1.57079632679
  const TWO_PI = 6.28318530718
  let pixelAngle = Math.atan2(0.5 - pixelPos.y, 0.5 - pixelPos.x) - HALF_PI
  if (pixelAngle < 0) pixelAngle += TWO_PI
  const complexity = (frequency + amplitude) * 0.5 + 1
  const pointCount = Math.ceil(5.0 * complexity)
  const searchRange = 0.1 * complexity
  const pathRadius = innerRadius * 0.25
  let shortestDistance = 1.0
  const startAngle = pixelAngle - searchRange * 0.5
  for (let i = 0; i < pointCount; i++) {
    const angle = startAngle + (searchRange * i) / pointCount
    const cs = v2(Math.cos(angle - HALF_PI), Math.sin(angle - HALF_PI))
    const noiseValue = oNoise(v2(noisePosition.x + cs.x * frequency, noisePosition.y + cs.y * frequency))
    const k = 0.5 - pathRadius - texelSize - noiseValue * 0.5 * amplitude
    const pos = v2(0.5 + cs.x * k, 0.5 + cs.y * k)
    shortestDistance = Math.min(shortestDistance, Math.hypot(pixelPos.x - pos.x, pixelPos.y - pos.y))
  }
  return oSmoothstep(texelSize, 0.0, shortestDistance - pathRadius)
}

// 形状下标 → `noisePosition` 的黄金值（`statelessRng` 已有独立 Python 第二实现核过；这里把 series 40/41 与 ×1000 钉死）
const GOLDEN_NOISE: ReadonlyArray<readonly [number, number, number]> = [
  [0, 908.449829, 942.697763],
  [1, 783.39231, 647.355855],
  [2, 860.633612, 441.773832],
  [3, 133.960009, 151.328981],
  [4, 706.439912, 551.743031],
  [5, 394.620121, 383.194864],
  [6, 579.96875, 496.237099],
  [7, 595.676303, 740.368247],
]

function bakeTile(innerRadius: number, seedIndex: number, n: number): Uint8Array {
  const out = new Uint8Array(n * n * 4)
  bakeBlobRows(out, n, 0, 0, n, blobParams(innerRadius, seedIndex))
  return out
}

function oracleTexel(innerRadius: number, seedIndex: number, n: number, i: number, j: number): number {
  const np = blobNoisePosition(seedIndex)
  return Math.round(255 * oracleAlpha(v2((i + 0.5) / n, (j + 0.5) / n), innerRadius, BLOB_TEXEL_PX / n, BLOB_FREQUENCY, BLOB_AMPLITUDE, v2(np.x, np.y)))
}

test('官方默认参数与 texel 常量（CircularBlob.cs:46,61,122,117）', () => {
  assert.equal(BLOB_FREQUENCY, 1.5)
  assert.equal(BLOB_AMPLITUDE, 0.3)
  assert.equal(BLOB_TEXEL_PX, 1.5)
  assert.equal(BLOB_NOISE_RANGE, 1000)
  assert.equal(blobPathRadius(0.5), 0.125)
  assert.equal(blobPathRadius(0.2), 0.05)
})

test('noisePosition：8 个形状的黄金值，且落在 [0, 1000)', () => {
  for (const [k, x, y] of GOLDEN_NOISE) {
    const n = blobNoisePosition(k)
    assert.ok(Math.abs(n.x - x) < 1e-5, `seed ${k} x ${n.x} ≠ ${x}`)
    assert.ok(Math.abs(n.y - y) < 1e-5, `seed ${k} y ${n.y} ≠ ${y}`)
    assert.ok(n.x >= 0 && n.x < 1000 && n.y >= 0 && n.y < 1000)
  }
  // 8 个形状两两不同
  const keys = new Set(GOLDEN_NOISE.map(([k]) => `${blobNoisePosition(k).x}|${blobNoisePosition(k).y}`))
  assert.equal(keys.size, 8)
})

test('blobParams 带官方默认 frequency / amplitude', () => {
  const p = blobParams(0.2, 3)
  assert.equal(p.innerRadius, 0.2)
  assert.equal(p.frequency, 1.5)
  assert.equal(p.amplitude, 0.3)
  assert.equal(p.noiseX, blobNoisePosition(3).x)
  assert.equal(p.noiseY, blobNoisePosition(3).y)
})

test('blobAlphaAt（产品直译）与独立预言逐点一致：4000 个随机点 × 5 个 inner radius，最大差 < 1e-12', () => {
  let state = 12345
  const rnd = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  let maxDiff = 0
  for (const r of [0.5, 0.4, 0.2, 0.08, 0.05]) {
    for (let n = 0; n < 800; n++) {
      const seed = n % 8
      const texel = 1.5 / 544
      const px = rnd()
      const py = rnd()
      const np = blobNoisePosition(seed)
      const a = blobAlphaAt(px, py, texel, blobParams(r, seed))
      const b = oracleAlpha(v2(px, py), r, texel, 1.5, 0.3, v2(np.x, np.y))
      maxDiff = Math.max(maxDiff, Math.abs(a - b))
    }
  }
  assert.ok(maxDiff < 1e-12, `max diff ${maxDiff}`)
})

test('烘焙结果与独立预言逐纹素对拍：5 个 radius × 3 个形状 × 整张 96² tile，最大误差 ≤ 1 个 8 位级别', (t) => {
  const n = 96
  let maxErr = 0
  let exact = 0
  let total = 0
  let nonzero = 0
  for (const r of [0.5, 0.4, 0.2, 0.08, 0.05]) {
    for (const seed of [0, 3, 7]) {
      const tile = bakeTile(r, seed, n)
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const o = (j * n + i) * 4
          const got = tile[o + 3]
          assert.equal(tile[o], got, 'R = A（白色 premultiplied）')
          assert.equal(tile[o + 1], got)
          assert.equal(tile[o + 2], got)
          const want = oracleTexel(r, seed, n, i, j)
          const err = Math.abs(got - want)
          maxErr = Math.max(maxErr, err)
          if (err === 0) exact++
          if (got > 0) nonzero++
          total++
        }
      }
    }
  }
  t.diagnostic(`96² 全量对拍：${total} 个纹素，逐字节相同 ${exact}，最大误差 ${maxErr} 级（/255），非零纹素 ${nonzero}`)
  assert.ok(maxErr <= 1, `max err ${maxErr}`)
  // 取整方式（四舍五入，不是向下取整）：向下取整会让边缘纹素约一半差 1 级，逐字节相同率掉到 99% 以下
  assert.ok(exact / total >= 0.9999, `逐字节相同率 ${exact / total}`)
  assert.ok(nonzero > total * 0.1, '形状不能是空的')
})

test('烘焙结果与独立预言对拍：满尺寸 tile（544² / 240² / 576²）每 5 个纹素抽一个，最大误差 ≤ 1 级', (t) => {
  let maxErr = 0
  let samples = 0
  for (const [r, n, seed] of [
    [0.5, 544, 2],
    [0.4, 240, 5],
    [0.08, 576, 6],
    [0.05, 496, 1],
    [0.2, 496, 4],
  ] as const) {
    const tile = bakeTile(r, seed, n)
    for (let j = 1; j < n; j += 5) {
      for (let i = 2; i < n; i += 5) {
        const err = Math.abs(tile[(j * n + i) * 4 + 3] - oracleTexel(r, seed, n, i, j))
        maxErr = Math.max(maxErr, err)
        samples++
      }
    }
  }
  t.diagnostic(`满尺寸抽样：${samples} 个纹素，最大误差 ${maxErr} 级（/255）`)
  assert.ok(maxErr <= 1, `max err ${maxErr}`)
})

test('零带证明：预言在 r >= 0.5 或 r <= inner 处恰为 0（烘焙据此跳过，产品代码不能多跳）', () => {
  let state = 987
  const rnd = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  let outside = 0
  let insideNonZero = 0
  for (const r of [0.5, 0.4, 0.2, 0.08, 0.05]) {
    for (const n of [96, 544]) {
      const texel = 1.5 / n
      const band = blobZeroBand(r, 0.3, texel)
      for (let k = 0; k < 3000; k++) {
        const seed = k % 8
        const np = blobNoisePosition(seed)
        const px = rnd()
        const py = rnd()
        const rad = Math.hypot(px - 0.5, py - 0.5)
        const a = oracleAlpha(v2(px, py), r, texel, 1.5, 0.3, v2(np.x, np.y))
        if (rad >= band.outer || rad <= band.inner) {
          outside++
          assert.equal(a, 0, `r=${rad} 在零带 (${band.inner}, ${band.outer}) 外但 alpha=${a}`)
        } else if (a > 0) insideNonZero++
      }
    }
  }
  assert.ok(outside > 3000, '抽样里要有足够多的零带点')
  assert.ok(insideNonZero > 1000, '零带之内要有足够多的非零点（否则零带证明是空洞的）')
})

test('零带的紧度：带内紧邻边界的点确有非零 alpha（外缘 0.5 以内、内缘 inner 以外）', () => {
  // 外缘：在若干形状里找到半径 ∈ [0.49, 0.5) 的非零点；内缘：对 inner radius 0.05（洞大）找到 ∈ (inner, inner+0.02] 的非零点
  let outer = 0
  let innerHit = 0
  for (const seed of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const np = blobNoisePosition(seed)
    for (let k = 0; k < 720; k++) {
      const ang = (k / 720) * 2 * Math.PI
      const n = 544
      const texel = 1.5 / n
      for (const rad of [0.499, 0.495, 0.49]) {
        const a = oracleAlpha(v2(0.5 + Math.cos(ang) * rad, 0.5 + Math.sin(ang) * rad), 0.5, texel, 1.5, 0.3, v2(np.x, np.y))
        if (a > 0) outer++
      }
      const band = blobZeroBand(0.05, 0.3, texel)
      for (const d of [0.002, 0.01, 0.02]) {
        const a = oracleAlpha(v2(0.5 + Math.cos(ang) * (band.inner + d), 0.5 + Math.sin(ang) * (band.inner + d)), 0.05, texel, 1.5, 0.3, v2(np.x, np.y))
        if (a > 0) innerHit++
      }
    }
  }
  assert.ok(outer > 0, '外缘附近应有非零 alpha')
  assert.ok(innerHit > 0, '内缘附近应有非零 alpha')
})

test('blobZeroBand 黄金值：outer = 0.5；inner = 0.5 − 2·pathR − 2·texel − amp/2', () => {
  const texel = 1.5 / 544
  const b = blobZeroBand(0.05, 0.3, texel)
  assert.equal(b.outer, 0.5)
  assert.ok(Math.abs(b.inner - (0.5 - 2 * 0.0125 - 2 * texel - 0.15)) < 1e-15)
  const c = blobZeroBand(0.5, 0.3, texel)
  assert.ok(Math.abs(c.inner - (0.5 - 0.25 - 2 * texel - 0.15)) < 1e-15)
})

test('按行切分与一次烘完逐字节相同（任意切分点）', () => {
  const n = 64
  const p = blobParams(0.2, 4)
  const whole = new Uint8Array(n * n * 4)
  bakeBlobRows(whole, n, 0, 0, n, p)
  const parts = new Uint8Array(n * n * 4)
  for (const [a, b] of [
    [0, 1],
    [1, 17],
    [17, 17],
    [17, 63],
    [63, 64],
  ] as const) {
    bakeBlobRows(parts, n, 0, 0, n, p, a, b)
  }
  assert.deepEqual(parts, whole)
})

test('只写自己的矩形：图集里别处不被碰（含 originX/originY 偏移与衬边）', () => {
  const n = 40
  const W = 100
  const H = 90
  const out = new Uint8Array(W * H * 4).fill(0xab)
  bakeBlobRows(out, W, 21, 13, n, blobParams(0.5, 1))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inside = x >= 21 && x < 21 + n && y >= 13 && y < 13 + n
      const v = out[(y * W + x) * 4]
      if (!inside) assert.equal(v, 0xab, `(${x},${y}) 被写了`)
    }
  }
  // 内部与原点在 0 的烘焙相同
  const ref = bakeTile(0.5, 1, n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) assert.equal(out[((13 + j) * W + 21 + i) * 4 + 3], ref[(j * n + i) * 4 + 3])
})

test('确定性：同参数烘两次逐字节相同；不同形状不同；不同 radius 不同', () => {
  const a = bakeTile(0.2, 2, 48)
  const b = bakeTile(0.2, 2, 48)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, bakeTile(0.2, 3, 48))
  assert.notDeepEqual(a, bakeTile(0.4, 2, 48))
})

test('形状性质：整体在圆盘内、大 radius 的描边更粗、最大值饱和到 255', () => {
  const n = 128
  const thick = bakeTile(0.5, 0, n)
  const thin = bakeTile(0.05, 0, n)
  const sum = (d: Uint8Array): number => {
    let s = 0
    for (let k = 3; k < d.length; k += 4) s += d[k]
    return s
  }
  assert.ok(sum(thick) > sum(thin) * 4, '0.5 的描边面积应远大于 0.05')
  let max = 0
  for (let k = 3; k < thick.length; k += 4) max = Math.max(max, thick[k])
  assert.equal(max, 255)
  // 四个角（r > 0.5）恒 0
  for (const [i, j] of [
    [0, 0],
    [n - 1, 0],
    [0, n - 1],
    [n - 1, n - 1],
  ]) {
    assert.equal(thick[(j * n + i) * 4 + 3], 0)
  }
  // inner 0.05 的盘心（洞）为 0
  assert.equal(thin[((n / 2) * n + n / 2) * 4 + 3], 0)
})
