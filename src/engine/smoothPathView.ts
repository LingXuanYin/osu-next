// 173：官方 `SmoothPath` 的 Pixi 实现（几何与路径纹理的计算在 `smoothPath.ts`，出处见那里的文件头）。
//
//   root（Container，挂着着色趟滤镜）
//     └ mesh（预备趟：每段一个四边形，片元写编码后的「离边缘归一化距离」，混合取 MAX）
//
// 着色趟（滤镜）读回距离 d，到路径纹理里取色、乘整体 alpha：对应官方 `sh_Path.fs`。官方的 `BufferedDrawNode` 把整条路径画进离屏缓冲再整体画回，
// 这里 Pixi 的滤镜就是那块离屏缓冲；路径的整体透明度（淡入淡出）也在这一步乘上，与官方「整块缓冲乘 alpha」一致。
// 不靠多重采样：边缘平滑来自路径纹理最外 2% 的 alpha 渐变（画布 173 起 `antialias:false`）。
//
// 只在浏览器里构造（`GlProgram.from` 要探测上下文；node 单测里用 taiko 测试工具的 document 桩，见 `taikoRendererTestKit.mts`）。

import { Buffer, BufferImageSource, BufferUsage, Container, Filter, Geometry, GlProgram, Mesh, RendererType, Shader, UniformGroup } from 'pixi.js'
import { SMOOTH_PATH_VERTEX_FLOATS, SmoothPathQuads, smoothPathTexturePixels, smoothPathTextureWidth, type SmoothPathColourAt, type SmoothPathPoint } from './smoothPath.ts'

const PREPASS_VERTEX = `
in vec2 aPosition;
in vec2 aStart;
in vec2 aEnd;

out vec2 vPosition;
out vec2 vStart;
out vec2 vEnd;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void)
{
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vPosition = aPosition;
    vStart = aStart;
    vEnd = aEnd;
}
`

/** `sh_PathPrepass.fs` + `sh_CircularProgressUtils.h` 的 `dstToLine` + `sh_Utils.h` 的 `encodeFloat`。导出给单测核结构。 */
export const SMOOTH_PATH_PREPASS_FRAGMENT = `precision highp float;
in vec2 vPosition;
in vec2 vStart;
in vec2 vEnd;
out vec4 finalColor;

uniform float uRadius;

float dstToLine(vec2 start, vec2 end, vec2 pixelPos)
{
    vec2 dir = end - start;
    float lineLengthSquared = dir.x * dir.x + dir.y * dir.y;
    if (lineLengthSquared < 0.000001)
        return distance(pixelPos, start);
    vec2 dir2 = pixelPos - start;
    float t = clamp(dot(dir2, dir), 0.0, lineLengthSquared) / lineLengthSquared;
    return distance(pixelPos, start + dir * t);
}

vec4 encodeFloat(float value)
{
    vec4 enc = value * vec4(1.0, 255.0, 65025.0, 16581375.0);
    enc = fract(enc);
    enc -= enc.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
    return enc;
}

void main(void)
{
    float dstFromEdge = clamp(1.0 - dstToLine(vStart, vEnd, vPosition) / uRadius, 0.0, 1.0);
    if (dstFromEdge == 1.0)
    {
        finalColor = vec4(1.0);
        return;
    }
    finalColor = encodeFloat(dstFromEdge);
}
`

const FILTER_VERTEX = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`

/** `sh_Path.fs`：解码距离、按距离到路径纹理取色；距离为 0（路径外）透明。再乘整体 alpha（官方是缓冲画回时的 DrawColourInfo）。 */
export const SMOOTH_PATH_COLOUR_FRAGMENT = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uPathTexture;
uniform float uAlpha;

float decodeFloat(vec4 frameBuffer)
{
    return dot(frameBuffer, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
}

void main(void)
{
    vec4 framebuffer = texture(uTexture, vTextureCoord);
    float dstFromEdge = framebuffer == vec4(1.0) ? 1.0 : decodeFloat(framebuffer);
    vec4 pathCol = texture(uPathTexture, vec2(dstFromEdge, 0.5));
    finalColor = pathCol * (float(dstFromEdge > 0.0) * uAlpha);
}
`

let prepassProgram: GlProgram | null = null
let colourProgram: GlProgram | null = null
const programs = (): { prepass: GlProgram; colour: GlProgram } => {
  prepassProgram ??= GlProgram.from({ vertex: PREPASS_VERTEX, fragment: SMOOTH_PATH_PREPASS_FRAGMENT, name: 'smooth-path-prepass' })
  colourProgram ??= GlProgram.from({ vertex: FILTER_VERTEX, fragment: SMOOTH_PATH_COLOUR_FRAGMENT, name: 'smooth-path-colour' })
  return { prepass: prepassProgram, colour: colourProgram }
}

/** 247：本文件的两个程序（启动期后台预链接用，`shaderWarmup.ts`）。只在浏览器里调。 */
export function smoothPathGlPrograms(): GlProgram[] {
  const p = programs()
  return [p.prepass, p.colour]
}

const STRIDE_BYTES = SMOOTH_PATH_VERTEX_FLOATS * 4

/** 1 × width 的路径纹理：像素已预乘（`smoothPathTexturePixels`），线性采样、夹边。 */
function makePathSource(pixels: Uint8Array<ArrayBuffer>, width: number): BufferImageSource {
  return new BufferImageSource({
    resource: pixels,
    width,
    height: 1,
    format: 'rgba8unorm',
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'linear',
    addressMode: 'clamp-to-edge',
    autoGenerateMipmaps: false,
    label: 'smooth-path-texture',
  })
}

/**
 * 一条平滑路径。坐标是调用方的局部单位（osu 的滑条体用 osu!px，`root` 外面再按画布比例缩放），半径同一单位。
 * 几何与路径纹理只在调用方说变了时重建；每帧只改整体 alpha。
 */
export class SmoothPathView {
  /** 挂着色趟滤镜的容器；放进场景树的是它。 */
  readonly root = new Container()
  private readonly quads = new SmoothPathQuads()
  private readonly vertexBuffer: Buffer
  private readonly indexBuffer: Buffer
  private indices = new Uint32Array(0)
  private readonly mesh: Mesh<Geometry, Shader>
  private readonly geometry: Geometry
  private readonly shader: Shader
  private readonly prepassUniforms = new UniformGroup({ uRadius: { value: 1, type: 'f32' } })
  private readonly colourUniforms = new UniformGroup({ uAlpha: { value: 1, type: 'f32' } })
  private readonly filter: Filter
  private ownAlpha = 1
  private pixels = new Uint8Array(2 * 4)
  private source = makePathSource(this.pixels, 2)

  constructor() {
    const { prepass, colour } = programs()
    this.vertexBuffer = new Buffer({ data: new Float32Array(SMOOTH_PATH_VERTEX_FLOATS * 4), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, label: 'smooth-path-vertices' })
    this.indexBuffer = new Buffer({ data: new Uint32Array(6), usage: BufferUsage.INDEX | BufferUsage.COPY_DST, label: 'smooth-path-indices' })
    const geometry = (this.geometry = new Geometry({
      attributes: {
        aPosition: { buffer: this.vertexBuffer, format: 'float32x2', stride: STRIDE_BYTES, offset: 0 },
        aStart: { buffer: this.vertexBuffer, format: 'float32x2', stride: STRIDE_BYTES, offset: 8 },
        aEnd: { buffer: this.vertexBuffer, format: 'float32x2', stride: STRIDE_BYTES, offset: 16 },
      },
      indexBuffer: this.indexBuffer,
      topology: 'triangle-list',
    }))
    const shader = (this.shader = new Shader({ glProgram: prepass, resources: { smoothPathPrepass: this.prepassUniforms } }))
    this.mesh = new Mesh<Geometry, Shader>({ geometry, shader })
    // `sh_PathPrepass` 的混合：RGB 与 alpha 都取 MAX（`Path.DrawNode.cs` 的 `SetBlend`），重叠的段取较大的距离。
    this.mesh.blendMode = 'max'
    this.mesh.label = 'smooth-path-prepass'
    this.filter = new Filter({
      glProgram: colour,
      resources: { smoothPathColour: this.colourUniforms, uPathTexture: this.source },
      compatibleRenderers: RendererType.WEBGL,
      // 预备趟的距离按设备像素算，着色趟逐像素取，分辨率跟随渲染器；不开多重采样（距离场不能在样本间平均）。
      resolution: 'inherit',
      antialias: 'off',
      padding: 0,
    })
    this.root.addChild(this.mesh)
    this.root.filters = [this.filter]
    this.root.label = 'smooth-path'
    // 预备趟写的是编码后的距离，不能乘颜色 / 透明度（Pixi 会把祖先的 alpha 乘进网格的 uColor，这里的着色器不用它），
    // 所以祖先容器的透明度（失败时物件层淡出等）在着色趟上乘：渲染前取一次链上的累计 alpha。
    this.root.onRender = () => {
      this.colourUniforms.uniforms.uAlpha = this.ownAlpha * this.root.getGlobalAlpha(false)
    }
  }

  /** 路径的点（前 `count` 个）与半径（局部单位）。 */
  setPath(points: readonly SmoothPathPoint[], count: number, radius: number): void {
    this.quads.build(points, count, radius)
    const quadCount = this.quads.quadCount
    this.prepassUniforms.uniforms.uRadius = radius
    this.mesh.visible = quadCount > 0
    if (quadCount === 0) return
    if (this.indices.length < quadCount * 6) {
      this.indices = new Uint32Array(Math.max(quadCount * 6, this.indices.length * 2))
      for (let q = 0; q < this.indices.length / 6; q++) {
        const v = q * 4
        const o = q * 6
        // 角序 TL、TR、BR、BL → 两个三角形。
        this.indices[o] = v
        this.indices[o + 1] = v + 1
        this.indices[o + 2] = v + 2
        this.indices[o + 3] = v
        this.indices[o + 4] = v + 2
        this.indices[o + 5] = v + 3
      }
    }
    // 子数组的长度就是这次要画的量（Pixi 按索引缓冲的长度画、按顶点缓冲的长度算包围盒）。
    this.vertexBuffer.data = this.quads.vertices.subarray(0, quadCount * 4 * SMOOTH_PATH_VERTEX_FLOATS)
    this.indexBuffer.data = this.indices.subarray(0, quadCount * 6)
  }

  /** 按 `colourAt` 重建路径纹理（`SmoothPath.validateTexture`）。半径决定纹理宽：宽没变就原地改像素再上传，变了换一张新的。 */
  setColours(radius: number, colourAt: SmoothPathColourAt): void {
    const width = smoothPathTextureWidth(radius)
    if (this.source.width === width) {
      smoothPathTexturePixels(radius, colourAt, this.pixels)
      this.source.update()
      return
    }
    const old = this.source
    this.pixels = smoothPathTexturePixels(radius, colourAt)
    this.source = makePathSource(this.pixels, width)
    // 先换绑再销毁旧的：被绑定组引用着的纹理一销毁，Pixi 会把绑定组本身一起销毁（`BindGroup.onResourceChange`）。
    this.filter.resources.uPathTexture = this.source
    old.destroy()
  }

  /** 整条路径的不透明度（官方缓冲画回时的 alpha）。祖先容器的透明度在渲染时再乘上去（见构造函数里的 `onRender`）。 */
  set alpha(value: number) {
    this.ownAlpha = value
  }

  get alpha(): number {
    return this.ownAlpha
  }

  /** 销毁容器、网格、几何缓冲、着色器、滤镜与路径纹理（共享的两个程序留着给别的路径）。容器已被上层连带销毁时只收拾其余资源。 */
  destroy(): void {
    if (!this.root.destroyed) {
      this.root.filters = null
      this.root.destroy({ children: true })
    }
    this.geometry.destroy(true)
    this.shader.destroy(false)
    this.filter.destroy(false)
    this.source.destroy()
  }
}
