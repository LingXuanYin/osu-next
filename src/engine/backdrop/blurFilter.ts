// 36c 2a：官方背景模糊的 Pixi 滤镜（WebGL）。核与降采样比例来自 `officialBlur.ts`（出处与版本见该文件头）；
// 本文件只负责把采样表交给着色器、按官方的「先缩小再模糊再放大」摆放两趟。
//
// 着色器逐项对应 `osu.Framework/Resources/Shaders/sh_Blur.fs`（@ 2026.629.0）：
//   中心一次采样，权重 f0；每对采样位于 ±(i - 0.5) 纹素（i = 2,4,…），靠线性过滤一次取到相邻两个纹素的平均，
//   单侧权重 = gauss(x)·2 / total。权重在 CPU 侧预先归一化（见 officialBlur.ts 头注释的差异说明）。
//
// 边缘：每个采样坐标夹到输入帧内（`uInputClamp`，Pixi 滤镜系统提供，已内缩半个纹素），即向边缘复制；
//   官方 `BufferedContainer` 的帧缓冲在其可见矩形之外不存在内容，GL 路径的寻址模式我只核到
//   `DeferredFrameBuffer.cs:152-154` 是 Clamp，常规 GL 路径未逐行核实——2b 用边缘像素探针确认。
//
// 分辨率：滤镜取 `'inherit'`——继承被画进的那张缓存 RT 的分辨率，而缓存 RT 的分辨率由 `Backdrop`
//   设成 `DPR × scale`（见 Backdrop.ts 的 `#bake`）。所以两趟都直接在降采样后的纹素上做，之后由线性采样放大，
//   等价于官方「缩小的帧缓冲 → 以线性过滤画回屏幕」。采样偏移用 `uInputPixel`（物理纹素），不用 `uInputSize`
//   （后者是逻辑尺寸，DPR≠1 时差一个倍数；Pixi 自带 BlurFilter 的 strength 用的正是逻辑尺寸）。
//
// 只支持 WebGL（`compatibleRenderers = WEBGL`）：其他后端上这个滤镜被 Pixi 判为不兼容而跳过（背景不模糊），
//   2b 要在 `PixiApp.ts` 创建应用处钉 `preference: 'webgl'`。
//
// 注意：`GlProgram.from` 会探测浏览器上下文，node 里没有 `document`，所以滤镜**只能在浏览器里构造**。
//   node 单测覆盖 `BLUR_FRAGMENT_SOURCE` 的结构与 `uniformsFromPlan`，不构造 `Filter`。

import { Filter, GlProgram, RendererType, TexturePool, UniformGroup } from 'pixi.js'
import type { FilterSystem, RenderSurface, Texture } from 'pixi.js'
import { MAX_BLUR_PAIRS, type BlurPlan } from './officialBlur.ts'

const BLUR_VERTEX_SOURCE = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void)
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
}
`

/** 导出给单测做结构核对（uniform 声明、数组容量与 `MAX_BLUR_PAIRS` 一致）。
 *  开头必须是 precision 声明（95）：Pixi 的 `ensurePrecision` 只看源码最前面，没有就补 mediump；fp16 的 mediump 放不下 2048 纹素宽缓存 RT 的采样坐标（见单测注释）。官方 GLSL 同为 highp。 */
export const BLUR_FRAGMENT_SOURCE = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputPixel;
uniform vec4 uInputClamp;

uniform vec2 uDirection;
uniform float uCentreWeight;
uniform float uPairCount;
uniform float uOffsets[${MAX_BLUR_PAIRS}];
uniform float uWeights[${MAX_BLUR_PAIRS}];

void main(void)
{
    vec2 texelStep = uDirection * uInputPixel.zw;
    vec4 sum = texture(uTexture, clamp(vTextureCoord, uInputClamp.xy, uInputClamp.zw)) * uCentreWeight;

    for (int k = 0; k < ${MAX_BLUR_PAIRS}; k++)
    {
        if (float(k) >= uPairCount) break;
        vec2 d = texelStep * uOffsets[k];
        float w = uWeights[k];
        sum += texture(uTexture, clamp(vTextureCoord + d, uInputClamp.xy, uInputClamp.zw)) * w;
        sum += texture(uTexture, clamp(vTextureCoord - d, uInputClamp.xy, uInputClamp.zw)) * w;
    }

    finalColor = sum;
}
`

/** 着色器 uniform 的值：由采样表补零到固定容量。纯函数，单测直接断言。 */
export interface BlurUniformValues {
  readonly centreWeight: number
  readonly pairCount: number
  readonly offsets: Float32Array
  readonly weights: Float32Array
}

export function uniformsFromPlan(plan: BlurPlan): BlurUniformValues {
  const offsets = new Float32Array(MAX_BLUR_PAIRS)
  const weights = new Float32Array(MAX_BLUR_PAIRS)
  plan.offsets.forEach((o, i) => (offsets[i] = o))
  plan.weights.forEach((w, i) => (weights[i] = w))
  return { centreWeight: plan.centreWeight, pairCount: plan.offsets.length, offsets, weights }
}

class BlurPass extends Filter {
  readonly #uniforms: UniformGroup

  constructor(program: GlProgram, horizontal: boolean) {
    const uniforms = new UniformGroup({
      uDirection: { value: new Float32Array(horizontal ? [1, 0] : [0, 1]), type: 'vec2<f32>' },
      uCentreWeight: { value: 1, type: 'f32' },
      uPairCount: { value: 0, type: 'f32' },
      uOffsets: { value: new Float32Array(MAX_BLUR_PAIRS), type: 'f32', size: MAX_BLUR_PAIRS },
      uWeights: { value: new Float32Array(MAX_BLUR_PAIRS), type: 'f32', size: MAX_BLUR_PAIRS },
    })
    super({ glProgram: program, resources: { blurUniforms: uniforms }, compatibleRenderers: RendererType.WEBGL })
    this.#uniforms = uniforms
  }

  setValues(values: BlurUniformValues): void {
    const u = this.#uniforms.uniforms
    u.uCentreWeight = values.centreWeight
    u.uPairCount = values.pairCount
    u.uOffsets = values.offsets
    u.uWeights = values.weights
  }
}

/** 247：背景模糊的程序（启动期后台预链接用，`shaderWarmup.ts`；`GlProgram.from` 按源码缓存，与滤镜里用的是同一个）。只在浏览器里调。 */
export function officialBlurGlProgram(): GlProgram {
  return GlProgram.from({ vertex: BLUR_VERTEX_SOURCE, fragment: BLUR_FRAGMENT_SOURCE, name: 'official-background-blur' })
}

/** 两趟（横、纵）官方模糊。用法：`container.filters = [filter]`，每次 σ 变化先 `setPlan`。 */
export class OfficialBlurFilter extends Filter {
  readonly #passX: BlurPass
  readonly #passY: BlurPass

  constructor() {
    const program = officialBlurGlProgram()
    // 与 Pixi 自带 `BlurFilter` 同一手法：外层滤镜自己不带程序，`apply` 里依次跑两个单趟滤镜。
    super({ compatibleRenderers: RendererType.WEBGL, resources: {}, padding: 0, resolution: 'inherit' })
    this.#passX = new BlurPass(program, true)
    this.#passY = new BlurPass(program, false)
  }

  /** 换一份采样表。降采样比例不在这里生效——它体现在缓存 RT 的分辨率上，由调用方负责。 */
  setPlan(plan: BlurPlan): void {
    const values = uniformsFromPlan(plan)
    this.#passX.setValues(values)
    this.#passY.setValues(values)
  }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const temp = TexturePool.getSameSizeTexture(input)
    this.#passX.apply(filterManager, input, temp, true)
    this.#passY.apply(filterManager, temp, output, clearMode)
    TexturePool.returnTexture(temp)
  }

  override destroy(): void {
    this.#passX.destroy()
    this.#passY.destroy()
    super.destroy()
  }
}
