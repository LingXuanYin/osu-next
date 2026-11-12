// 36c 2a：游玩背景模糊的官方算法移植（纯函数，无 Pixi、无 DOM，node 可测）。
//
// 出处与版本（均为 MIT，版权声明已在 THIRD-PARTY-NOTICES.md 保留）：
//   - ppy/osu-framework @ 2026.629.0（`a0b031e7ff6c83d81da26fcbece7d25edbd222b4`，tag `pinned-framework-2026.629.0`）
//       `osu.Framework/Utils/Blur.cs:32-47`                    `Blur.KernelSize` / `Blur.EvalGaussian`（`:16-20`）
//       `osu.Framework/Resources/Shaders/sh_Blur.fs`            `blur()` 的权重与采样位置
//       `osu.Framework/Graphics/Containers/BufferedContainer.DrawNode.cs:58-78`
//                                                               `blurRadius = Blur.KernelSize(σ)`，半径为 0 的那个方向不做模糊趟
//   - ppy/osu @ b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d（tag `pinned-b11b274d`）
//       `osu.Game/Graphics/Backgrounds/Background.cs:76-114`    `blurSigma` setter 与 `calculateBlurDownscale`
//
// 与官方的一处**有意**差异（写在这里，不是悄悄的）：官方 `sh_Blur.fs` 在着色器里逐像素算
// `computeGauss`；这里把同一套算术提到 CPU 侧一次算好，作为 uniform 数组交给着色器。算术逐项相同
// （`factor = gauss(x)*2`、`totalFactor += 2*factor`、`x = i - 0.5`、`i += 2`、`i >= radius` 时停），
// 好处是核可以在 node 里直接做单测与离线对照。着色器侧只剩「中心 + 若干对线性采样」的求和循环。
//
// 单位：官方的 σ 以**物理像素**计（`GameHost.cs:479` 把 `Root.Size` 设为 `Window.ClientSize`，
// `SDL3Window.Windowing.cs:287` 的 `ClientSize = Size × Scale`）；帧缓冲按 `blurScale` 缩小后，
// 模糊 σ 也按同一比例缩小（`Background.cs:91` `BlurSigma = value * blurScale`），所以屏幕上的有效 σ 就是 `value`。
// 前提：界面缩放 = 1（默认值）；背景不在 UI 缩放容器之内的假设未逐条核实。

/** 官方 `Blur.EvalGaussian` 里写死的 `inv_sqrt_2_pi`（不是精确的 1/√(2π)，逐字照抄）。 */
const INV_SQRT_2PI = 0.39894

/** `Blur.KernelSize` 的上限（`const int max_radius = 200`）。 */
const MAX_KERNEL_RADIUS = 200

/** 官方 `Blur.KernelSize` 的默认截断阈值：保留峰值的 10% 以上。 */
const DEFAULT_CUTOFF = 0.1

/** `Background.calculateBlurDownscale` 里「按 0.2 步长取整」的步长。 */
const DOWNSCALE_STEP = 0.2

/**
 * 着色器 uniform 数组的容量上限。`planBlur` 的输入 σ 被夹在 `MAX_BLUR_SIGMA` 以内，此时
 * 降采样后的 σ' = σ·scale 不超过约 21（σ=100 → scale 0.2），半径 ≤ 42，线性采样对数 ≤ 21。
 * 官方没有这个上限——σ ≳ 143 时官方 `calculateBlurDownscale` 的取整结果为 0（帧缓冲尺寸为 0），
 * 那是官方自己的退化，本站不复现；游玩里 σ 的真实范围是 0..25（`USER_BLUR_FACTOR`=25）。
 */
export const MAX_BLUR_PAIRS = 24
export const MAX_BLUR_SIGMA = 100

/** 官方 `MathF.Round(x, MidpointRounding.AwayFromZero)`。JS 的 `Math.round` 是向 +∞，负半数不同。 */
export function roundAwayFromZero(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x))
}

/** 官方 `Blur.EvalGaussian(x, sigma)`：零均值一维高斯在 x 处的概率密度（用官方写死的常数）。 */
export function evalGaussian(x: number, sigma: number): number {
  return (INV_SQRT_2PI * Math.exp((-0.5 * x * x) / (sigma * sigma))) / sigma
}

/**
 * 官方 `Blur.KernelSize(sigma, cutoffThreshold)`：核内高斯值不低于「峰值 × 阈值」的最大半径。
 * 返回值是**整数半径**（单侧纹素数），σ=0 时为 0。
 */
export function blurKernelSize(sigma: number, cutoffThreshold: number = DEFAULT_CUTOFF): number {
  if (sigma === 0) return 0
  const centre = evalGaussian(0, sigma)
  const threshold = cutoffThreshold * centre
  for (let i = 0; i < MAX_KERNEL_RADIUS; i++) {
    if (evalGaussian(i, sigma) < threshold) return Math.max(i - 1, 0)
  }
  return MAX_KERNEL_RADIUS
}

/**
 * 官方 `Background.calculateBlurDownscale(sigma)`（`Background.cs:100-114`）：按 σ 决定帧缓冲的降采样比例。
 * σ ≤ 1 时为 1；否则 `-0.18·ln(0.004σ)` 再按 0.2 步长取整（`AwayFromZero`）。
 * 取整边界附近的 float32 运算用 `Math.fround` 复现；最后的乘 0.2 改成精确的整数除 5，得到干净的 0.4 / 0.6 / 0.8
 * （官方的 float32 结果是 0.4000000059604645 之类）。原因：这个数会乘进缓存 RT 的分辨率，
 * 带着 1e-8 量级的噪声会让 `ceil(宽 × 分辨率)` 多出一个像素。差异在 1e-8 量级，对模糊结果没有可见影响。
 */
export function calculateBlurDownscale(sigma: number): number {
  if (sigma <= 1) return 1
  const scale = Math.fround(-0.18 * Math.fround(Math.log(Math.fround(0.004 * sigma))))
  return roundAwayFromZero(Math.fround(scale / DOWNSCALE_STEP)) / 5
}

/** 一趟（一个方向）模糊的参数；横纵两趟共用同一份（官方 X、Y 的 σ 相同）。 */
export interface BlurPlan {
  /** 输入的屏幕 σ（物理像素）。 */
  readonly sigmaScreen: number
  /** 帧缓冲相对屏幕物理像素的缩放（0.2 的整数倍，≤ 1）。 */
  readonly scale: number
  /** 降采样后帧缓冲里的 σ'（纹素）= `sigmaScreen * scale`。 */
  readonly sigmaTexels: number
  /** `Blur.KernelSize(σ')`。 */
  readonly radius: number
  /** 中心采样的归一化权重（`factor0 / totalFactor`）。 */
  readonly centreWeight: number
  /** 线性采样对：偏移（纹素，`i - 0.5`，`i = 2,4,…`）与**单侧**归一化权重（`factor / totalFactor`）。 */
  readonly offsets: readonly number[]
  readonly weights: readonly number[]
}

/**
 * 给定屏幕 σ（物理像素），算出官方管线实际使用的降采样比例与一趟模糊的采样表。
 * σ ≤ 0（或半径为 0）时返回 `null`：官方这时 `blurRadius.X > 0 || …` 不成立，不做任何模糊趟
 * （`BufferedContainer.DrawNode.cs:73`），调用方直接显示未模糊的内容。
 */
export function planBlur(sigmaScreen: number): BlurPlan | null {
  if (!(sigmaScreen > 0)) return null
  const sigma = Math.min(sigmaScreen, MAX_BLUR_SIGMA)
  const scale = calculateBlurDownscale(sigma)
  const sigmaTexels = sigma * scale
  const radius = blurKernelSize(sigmaTexels)
  if (radius <= 0) return null

  // sh_Blur.fs：factor = gauss(0); total = factor; for (i = 2; i <= 200; i += 2) { x = i - 0.5;
  //   factor = gauss(x) * 2; total += 2 * factor; …; if (i >= radius) break; }
  const f0 = evalGaussian(0, sigmaTexels)
  let total = f0
  const offsets: number[] = []
  const rawWeights: number[] = []
  for (let i = 2; i <= MAX_KERNEL_RADIUS; i += 2) {
    const x = i - 0.5
    const factor = evalGaussian(x, sigmaTexels) * 2
    total += 2 * factor
    offsets.push(x)
    rawWeights.push(factor)
    if (i >= radius) break
  }
  if (offsets.length > MAX_BLUR_PAIRS) {
    throw new Error(`planBlur: ${offsets.length} sample pairs exceed the limit ${MAX_BLUR_PAIRS} (sigma=${sigmaScreen})`)
  }
  return {
    sigmaScreen: sigma,
    scale,
    sigmaTexels,
    radius,
    centreWeight: f0 / total,
    offsets,
    weights: rawWeights.map((w) => w / total),
  }
}
