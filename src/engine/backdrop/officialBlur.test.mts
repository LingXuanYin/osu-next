// 36c 2a：官方背景模糊移植的单测。每条断言的期望值都来自**独立于被测函数**的推导：
//   - `Blur.KernelSize` 用闭式解（第一个满足 exp(-i²/2σ²) < 阈值 的整数 i，再减一）；
//   - `calculateBlurDownscale` 用手算的表（官方源码的公式代入后人工取整）；
//   - 采样表用 `sh_Blur.fs` 的逐行转写（含线性过滤的双线性采样仿真）当对照，比的是整段一维模糊的输出。
// 「离线参照数值」一节是 2a 交付物：把官方核与理想高斯、与 CSS blur() 的偏差钉成回归值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_BLUR_PAIRS,
  MAX_BLUR_SIGMA,
  blurKernelSize,
  calculateBlurDownscale,
  evalGaussian,
  planBlur,
  roundAwayFromZero,
  type BlurPlan,
} from './officialBlur.ts'

// ---------------------------------------------------------------------------
// roundAwayFromZero
// ---------------------------------------------------------------------------
test('roundAwayFromZero：正负半数都远离零（官方 MidpointRounding.AwayFromZero）', () => {
  assert.equal(roundAwayFromZero(2.5), 3)
  assert.equal(roundAwayFromZero(-2.5), -3)
  assert.equal(roundAwayFromZero(2.4), 2)
  assert.equal(roundAwayFromZero(-2.4), -2)
  assert.equal(roundAwayFromZero(0), 0)
})

// ---------------------------------------------------------------------------
// Blur.KernelSize
// ---------------------------------------------------------------------------
test('blurKernelSize：σ=0 为 0；闭式解对 σ 网格逐点一致', () => {
  assert.equal(blurKernelSize(0), 0)
  // 第一个使 exp(-i²/(2σ²)) < 0.1 的整数 i 是 floor(σ·√(2 ln 10)) + 1，半径为其减一（不小于 0）。
  const k = Math.sqrt(2 * Math.log(10))
  for (let sigma = 0.1; sigma <= 30; sigma += 0.0937) {
    const expected = Math.max(Math.floor(sigma * k), 0)
    assert.equal(blurKernelSize(sigma), expected, `σ=${sigma}`)
  }
})

test('blurKernelSize：官方文档里用到的几个具体值（σ 为降采样后的纹素 σ）', () => {
  assert.equal(blurKernelSize(10), 21)
  assert.equal(blurKernelSize(9), 19)
  assert.equal(blurKernelSize(5), 10)
  assert.equal(blurKernelSize(4), 8)
  assert.equal(blurKernelSize(1.6), 3)
})

test('blurKernelSize：σ 很大时封顶在 200（const int max_radius）', () => {
  assert.equal(blurKernelSize(1000), 200)
})

test('evalGaussian：用官方写死的 0.39894，不是精确的 1/√(2π)', () => {
  assert.equal(evalGaussian(0, 1), 0.39894)
  assert.notEqual(evalGaussian(0, 1), 1 / Math.sqrt(2 * Math.PI))
  assert.ok(Math.abs(evalGaussian(2, 2) - 0.39894 * Math.exp(-0.5) / 2) < 1e-15)
})

// ---------------------------------------------------------------------------
// Background.calculateBlurDownscale
// ---------------------------------------------------------------------------
test('calculateBlurDownscale：σ≤1 恒为 1（σ<1 时公式本身会给出 >1，所以这条守卫不是摆设）', () => {
  for (const s of [0, 0.3, 0.5, 1]) assert.equal(calculateBlurDownscale(s), 1)
  const unguarded = (sigma: number): number => Math.round((-0.18 * Math.log(0.004 * sigma)) / 0.2) / 5
  assert.ok(unguarded(0.5) > 1, '没有守卫时 σ=0.5 会放大 FrameBuffer')
})

test('calculateBlurDownscale：手算表（-0.18·ln(0.004σ) 再按 0.2 取整）', () => {
  // 手算：σ=2 → 0.869/0.2=4.35→4；σ=5 → 0.704/0.2=3.52→4；σ=15 → 0.506/0.2=2.53→3；
  //       σ=25 → 0.4145/0.2=2.07→2；σ=100 → 0.165/0.2=0.82→1。
  const table: Array<[number, number]> = [
    [2, 0.8],
    [4, 0.8],
    [5, 0.8],
    [15, 0.6],
    [25, 0.4],
    [100, 0.2],
  ]
  for (const [sigma, expected] of table) {
    assert.ok(Math.abs(calculateBlurDownscale(sigma) - expected) < 1e-6, `σ=${sigma} → ${calculateBlurDownscale(sigma)}`)
  }
})

test('calculateBlurDownscale：结果是 0.2 的整数倍、随 σ 单调不增、在 (1, MAX_BLUR_SIGMA] 内落在 [0.2, 1]', () => {
  let prev = 1
  for (let sigma = 1.01; sigma <= MAX_BLUR_SIGMA; sigma += 0.05) {
    const s = calculateBlurDownscale(sigma)
    const steps = s / 0.2
    assert.ok(Math.abs(steps - Math.round(steps)) < 1e-5, `σ=${sigma} → ${s} 不是 0.2 的整数倍`)
    assert.ok(s <= prev + 1e-9, `σ=${sigma} 处上升了：${prev} → ${s}`)
    assert.ok(s >= 0.2 - 1e-6 && s <= 1 + 1e-6)
    prev = s
  }
})

// ---------------------------------------------------------------------------
// planBlur
// ---------------------------------------------------------------------------
test('planBlur：σ≤0 / NaN 返回 null（官方此时不做模糊趟）', () => {
  assert.equal(planBlur(0), null)
  assert.equal(planBlur(-3), null)
  assert.equal(planBlur(Number.NaN), null)
})

test('planBlur：核半径为 0 的极小 σ 也返回 null（官方 blurRadius 为 0 时不做模糊趟），刚过阈值就有一对采样', () => {
  // 半径 0 ⇔ exp(-0.5/σ'^2) < 0.1 ⇔ σ' < 0.466；此时 scale 取 1（σ ≤ 1），σ' = σ。
  assert.equal(blurKernelSize(0.4), 0)
  assert.equal(planBlur(0.4), null)
  assert.equal(blurKernelSize(0.5), 1)
  const plan = planBlur(0.5) as BlurPlan
  assert.ok(plan)
  assert.equal(plan.radius, 1)
  assert.equal(plan.offsets.length, 1)
  assert.equal(plan.offsets[0], 1.5)
})

test('planBlur：σ=25 的采样表（scale 0.4、σ\'=10、半径 21、11 对，偏移 1.5,3.5,…,21.5）', () => {
  const plan = planBlur(25) as BlurPlan
  assert.ok(plan)
  assert.ok(Math.abs(plan.scale - 0.4) < 1e-6)
  assert.ok(Math.abs(plan.sigmaTexels - 10) < 1e-5)
  assert.equal(plan.radius, 21)
  assert.equal(plan.offsets.length, 11)
  plan.offsets.forEach((o, k) => assert.equal(o, 2 * (k + 1) - 0.5))
  assert.equal(plan.weights.length, 11)
})

test('planBlur：归一化——中心 + 2 × 各对单侧权重 = 1，权重随偏移严格递减', () => {
  for (const sigma of [0.5, 1.2, 2, 5, 15, 25, 60, 100]) {
    const plan = planBlur(sigma)
    if (plan === null) continue
    const total = plan.centreWeight + 2 * plan.weights.reduce((a, b) => a + b, 0)
    assert.ok(Math.abs(total - 1) < 1e-12, `σ=${sigma} 总权重 ${total}`)
    for (let k = 1; k < plan.weights.length; k++) assert.ok(plan.weights[k] < plan.weights[k - 1])
    assert.ok(plan.centreWeight > 0)
  }
})

test('planBlur：对 σ∈(0, MAX_BLUR_SIGMA] 的网格，线性采样对数不超过 uniform 数组容量，且 σ 被夹在上限内', () => {
  let maxPairs = 0
  for (let sigma = 0.01; sigma <= MAX_BLUR_SIGMA; sigma += 0.01) {
    const plan = planBlur(sigma)
    if (plan === null) continue
    maxPairs = Math.max(maxPairs, plan.offsets.length)
    assert.ok(plan.offsets.length <= MAX_BLUR_PAIRS)
  }
  // 记录实测最大值：σ≤25（游玩里真实范围）时的最大对数也一并钉住。
  let maxPairsGameplay = 0
  for (let sigma = 0.01; sigma <= 25; sigma += 0.01) maxPairsGameplay = Math.max(maxPairsGameplay, planBlur(sigma)?.offsets.length ?? 0)
  assert.ok(maxPairsGameplay <= 12, `游玩范围内最大对数 ${maxPairsGameplay}`)
  assert.ok(maxPairs <= MAX_BLUR_PAIRS)
  assert.equal(planBlur(5000)?.sigmaScreen, MAX_BLUR_SIGMA)
})

// ---------------------------------------------------------------------------
// 对照：sh_Blur.fs 的逐行转写 vs 采样表仿真
// ---------------------------------------------------------------------------

/** 线性过滤 + clamp-to-edge 的一维纹理采样；`p` 以纹素中心为整数（纹素 j 的中心在 j）。 */
function sampleLinear(signal: readonly number[], p: number): number {
  const lo = Math.floor(p)
  const f = p - lo
  const at = (i: number): number => signal[Math.min(signal.length - 1, Math.max(0, i))]
  return at(lo) * (1 - f) + at(lo + 1) * f
}

/** `sh_Blur.fs` `blur()` 的逐行转写（权重在循环里现算，不用 `planBlur`）。 */
function shaderBlurLiteral(signal: readonly number[], index: number, sigma: number, radius: number): number {
  let factor = evalGaussian(0, sigma)
  let sum = sampleLinear(signal, index) * factor
  let totalFactor = factor
  for (let i = 2; i <= 200; i += 2) {
    const x = i - 0.5
    factor = evalGaussian(x, sigma) * 2
    totalFactor += 2 * factor
    sum += sampleLinear(signal, index + x) * factor
    sum += sampleLinear(signal, index - x) * factor
    if (i >= radius) break
  }
  return sum / totalFactor
}

/** 采样表在 GLSL 里的求和循环的仿真：中心 × centreWeight + Σ w_k·(s(c+o_k) + s(c−o_k))。 */
function planBlurSim(signal: readonly number[], index: number, plan: BlurPlan): number {
  let sum = sampleLinear(signal, index) * plan.centreWeight
  for (let k = 0; k < plan.offsets.length; k++) {
    sum += (sampleLinear(signal, index + plan.offsets[k]) + sampleLinear(signal, index - plan.offsets[k])) * plan.weights[k]
  }
  return sum
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

test('采样表仿真与 sh_Blur.fs 逐行转写逐点相同（随机信号，含边缘 clamp，多个 σ）', () => {
  const rand = lcg(20261016)
  for (const sigmaScreen of [0.8, 1.5, 2, 5, 12.5, 15, 25, 40]) {
    const plan = planBlur(sigmaScreen)
    if (plan === null) continue
    const signal = Array.from({ length: 96 }, () => rand())
    for (let i = 0; i < signal.length; i++) {
      const literal = shaderBlurLiteral(signal, i, plan.sigmaTexels, plan.radius)
      const sim = planBlurSim(signal, i, plan)
      assert.ok(Math.abs(literal - sim) < 1e-12, `σ=${sigmaScreen} i=${i}: ${literal} vs ${sim}`)
    }
  }
})

test('常数信号经模糊后保持不变（归一化 + 边缘向边缘复制）', () => {
  for (const sigmaScreen of [2, 15, 25]) {
    const plan = planBlur(sigmaScreen) as BlurPlan
    const signal = new Array(64).fill(0.37)
    for (let i = 0; i < signal.length; i++) assert.ok(Math.abs(planBlurSim(signal, i, plan) - 0.37) < 1e-12)
  }
})

// ---------------------------------------------------------------------------
// 离线参照数值（2a 交付物）：官方核的「有效 σ」与形状
// ---------------------------------------------------------------------------

/** 一维冲激响应：对 delta 信号做一趟，返回关于中心对称的核（下标 = 纹素偏移）。 */
function impulseKernel(plan: BlurPlan): Map<number, number> {
  const half = 80
  const delta = new Array(2 * half + 1).fill(0)
  delta[half] = 1
  const kernel = new Map<number, number>()
  for (let i = 0; i < delta.length; i++) {
    // 输出像素 i 的值 = 核在 (i - half) 处的值（核对称）。
    kernel.set(i - half, planBlurSim(delta, i, plan))
  }
  return kernel
}

function kernelSigma(kernel: Map<number, number>): number {
  let s = 0
  let v = 0
  for (const [m, w] of kernel) {
    s += w
    v += w * m * m
  }
  return Math.sqrt(v / s)
}

test('离线参照：官方核的有效 σ（屏幕物理像素）= 采样表冲激响应的标准差 / scale——钉成回归值', () => {
  // 这些值是 2a 用 node 离线算出的（见交付报告「离线参照」），截断在峰值 10% 让它们略小于名义 σ：
  // σ=25 → 23.14，15 → 13.95，5 → 4.57，2 → 2.09（σ=2 时线性采样对的近似反而略大）。
  const expected: Array<[number, number, number]> = [
    [25, 23.139, 0.01],
    [15, 13.95, 0.01],
    [5, 4.572, 0.01],
    [2, 2.089, 0.01],
  ]
  for (const [sigma, eff, tol] of expected) {
    const plan = planBlur(sigma) as BlurPlan
    const effective = kernelSigma(impulseKernel(plan)) / plan.scale
    assert.ok(Math.abs(effective - eff) < tol, `σ=${sigma}：有效 σ ${effective.toFixed(3)}，期望 ${eff}`)
  }
})

test('离线参照：官方核相对理想高斯（同名义 σ\'）的总变差距离，σ 越小越大', () => {
  const tvAgainstGaussian = (sigma: number): number => {
    const plan = planBlur(sigma) as BlurPlan
    const kernel = impulseKernel(plan)
    let total = 0
    for (const w of kernel.values()) total += w
    let gauss = 0
    for (let m = -80; m <= 80; m++) gauss += Math.exp((-0.5 * m * m) / (plan.sigmaTexels * plan.sigmaTexels))
    let tv = 0
    for (const [m, w] of kernel) tv += Math.abs(w / total - Math.exp((-0.5 * m * m) / (plan.sigmaTexels * plan.sigmaTexels)) / gauss)
    return tv / 2
  }
  const tv25 = tvAgainstGaussian(25)
  const tv5 = tvAgainstGaussian(5)
  const tv2 = tvAgainstGaussian(2)
  assert.ok(Math.abs(tv25 - 0.033) < 0.004, `TV(25)=${tv25}`)
  assert.ok(Math.abs(tv5 - 0.063) < 0.006, `TV(5)=${tv5}`)
  assert.ok(Math.abs(tv2 - 0.127) < 0.01, `TV(2)=${tv2}`)
  assert.ok(tv25 < tv5 && tv5 < tv2)
})
