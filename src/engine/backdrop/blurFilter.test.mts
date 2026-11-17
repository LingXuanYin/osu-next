// 36c 2a：模糊滤镜的着色器源码与 uniform 填充的结构性单测。
//
// 边界（如实写明）：node 里没有 GL 上下文，也没有 `document`（`GlProgram` 构造要探测浏览器精度），
// 所以这里**不能**证明着色器能编译、也不能证明 Pixi 的滤镜管线按预期摆放两趟——那些由 2b 在浏览器里验证。
// 这里钉住的是：着色器里的常量与 JS 侧共享常量一致（数组容量），采样偏移用物理纹素（不用逻辑尺寸）、
// 每个采样坐标都夹到输入帧内、uniform 填充补零、循环退出条件与采样对数一致。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BLUR_FRAGMENT_SOURCE, uniformsFromPlan } from './blurFilter.ts'
import { MAX_BLUR_PAIRS, planBlur, type BlurPlan } from './officialBlur.ts'

test('着色器：uniform 数组容量与 MAX_BLUR_PAIRS 一致，循环上界同值', () => {
  assert.match(BLUR_FRAGMENT_SOURCE, new RegExp(`uniform float uOffsets\\[${MAX_BLUR_PAIRS}\\];`))
  assert.match(BLUR_FRAGMENT_SOURCE, new RegExp(`uniform float uWeights\\[${MAX_BLUR_PAIRS}\\];`))
  assert.match(BLUR_FRAGMENT_SOURCE, new RegExp(`for \\(int k = 0; k < ${MAX_BLUR_PAIRS}; k\\+\\+\\)`))
})

// 95：Pixi 的 `ensurePrecision` 只认「源码开头」的 precision 声明，没有就补它的默认值 mediump。mediump 在 D3D11 上是 fp32，但在 Linux NVIDIA 的 GLES 上是 fp16：
// 纹理坐标 0.5..1 的间距 2^-11，落在 2048 宽的缓存 RT（DPR 2 × 缩放 0.8）上就是 1 纹素，采样偏移被吃掉，剖面出现成对的重复值（远端 36c 用例 7 DPR 2 σ=5 最大偏差 17.7）。
test('着色器：开头声明 highp 精度（Pixi 只认源码开头的 precision 声明，缺省补 mediump，fp16 平台上坐标放不下 2048 纹素）', () => {
  assert.match(BLUR_FRAGMENT_SOURCE, /^precision highp float;\n/)
})

test('着色器：采样步长用 uInputPixel（物理纹素），不用 uInputSize（逻辑尺寸，DPR≠1 时会差一个倍数）', () => {
  assert.match(BLUR_FRAGMENT_SOURCE, /uniform vec4 uInputPixel;/)
  assert.match(BLUR_FRAGMENT_SOURCE, /uDirection \* uInputPixel\.zw/)
  assert.doesNotMatch(BLUR_FRAGMENT_SOURCE, /uInputSize/)
})

test('着色器：每一次 texture() 采样的坐标都夹在 uInputClamp 内（向边缘复制）', () => {
  const samples = BLUR_FRAGMENT_SOURCE.match(/texture\(uTexture, [^;]+\)/g) ?? []
  assert.equal(samples.length, 3, '中心 1 次 + 循环里正负各 1 次')
  for (const s of samples) assert.match(s, /clamp\([^,]+, uInputClamp\.xy, uInputClamp\.zw\)/, s)
})

test('着色器：中心权重与成对权重的用法与 sh_Blur.fs 一致（中心 × centre；每对 ± 各 × w）', () => {
  assert.match(BLUR_FRAGMENT_SOURCE, /\* uCentreWeight;/)
  assert.match(BLUR_FRAGMENT_SOURCE, /if \(float\(k\) >= uPairCount\) break;/)
  assert.equal((BLUR_FRAGMENT_SOURCE.match(/\* w;/g) ?? []).length, 2)
  assert.match(BLUR_FRAGMENT_SOURCE, /vTextureCoord \+ d/)
  assert.match(BLUR_FRAGMENT_SOURCE, /vTextureCoord - d/)
  // 第 k 对用第 k 个偏移与第 k 个权重；输出就是求和本身（权重已在 CPU 侧归一化，不再缩放）。
  assert.match(BLUR_FRAGMENT_SOURCE, /vec2 d = texelStep \* uOffsets\[k\];/)
  assert.match(BLUR_FRAGMENT_SOURCE, /float w = uWeights\[k\];/)
  assert.match(BLUR_FRAGMENT_SOURCE, /finalColor = sum;/)
})

test('uniformsFromPlan：采样表补零到固定容量，其余字段原样', () => {
  const plan = planBlur(25) as BlurPlan
  const u = uniformsFromPlan(plan)
  assert.equal(u.offsets.length, MAX_BLUR_PAIRS)
  assert.equal(u.weights.length, MAX_BLUR_PAIRS)
  assert.equal(u.pairCount, 11)
  assert.equal(u.centreWeight, plan.centreWeight)
  for (let k = 0; k < 11; k++) {
    assert.equal(u.offsets[k], plan.offsets[k])
    assert.ok(Math.abs(u.weights[k] - plan.weights[k]) < 1e-7, 'Float32 精度内一致')
  }
  for (let k = 11; k < MAX_BLUR_PAIRS; k++) {
    assert.equal(u.offsets[k], 0)
    assert.equal(u.weights[k], 0)
  }
})

test('uniformsFromPlan：不同 σ 得到不同的对数，且总权重（Float32 后）仍为 1 ± 1e-6', () => {
  for (const sigma of [1.2, 5, 15, 25, 60]) {
    const plan = planBlur(sigma) as BlurPlan
    const u = uniformsFromPlan(plan)
    let total = u.centreWeight
    for (let k = 0; k < u.pairCount; k++) total += 2 * u.weights[k]
    assert.ok(Math.abs(total - 1) < 1e-6, `σ=${sigma} total=${total}`)
    assert.equal(u.pairCount, plan.offsets.length)
  }
})

test('着色器声明的每个自定义 uniform 都在 BlurPass 的 UniformGroup 里有同名键（Pixi 靠名字绑定；提供方是滤镜系统的除外）', () => {
  const source = readFileSync(fileURLToPath(new URL('./blurFilter.ts', import.meta.url)), 'utf8')
  const declared = [...BLUR_FRAGMENT_SOURCE.matchAll(/uniform\s+\w+\s+(\w+)(?:\[\d+\])?;/g)].map((m) => m[1])
  const providedByPixi = new Set(['uTexture', 'uInputPixel', 'uInputClamp'])
  const custom = declared.filter((n) => !providedByPixi.has(n))
  assert.deepEqual(custom.sort(), ['uCentreWeight', 'uDirection', 'uOffsets', 'uPairCount', 'uWeights'])
  for (const name of custom) assert.match(source, new RegExp(`\\b${name}: \\{ value:`), `BlurPass 里缺 ${name}`)
  // 数组 uniform 的 size 必须等于着色器里的容量。
  assert.equal((source.match(/size: MAX_BLUR_PAIRS/g) ?? []).length, 2)
})
