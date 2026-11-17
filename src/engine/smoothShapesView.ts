// 173：抗锯齿图元的 Pixi 网格（顶点数据与做法见 `smoothShapes.ts` 的文件头）。用法同 `Graphics`：每帧 `clear()` 再画；一次绘制调用画完这一批。
//
// 着色器程序在第一次渲染前才建（`GlProgram.from` 要探测浏览器上下文），所以 node 单测里可以随便构造、画、读。

import { Bounds, Buffer, BufferUsage, Geometry, GlProgram, Mesh, Shader } from 'pixi.js'
import { SMOOTH_SHAPE_VERTEX_FLOATS, SmoothShapeBatch, type SmoothFill, type SmoothShapeRecord } from './smoothShapes.ts'

const VERTEX = `#version 300 es
precision highp float;
in vec2 aPosition;
in vec2 aLocal;
in vec4 aShape;
in float aKind;
in vec4 aColor;

out vec2 vLocal;
out vec4 vShape;
out float vKind;
out vec4 vColor;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;

void main(void)
{
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
    vLocal = aLocal;
    vShape = aShape;
    vKind = aKind;
    vColor = aColor * uColor * uWorldColorAlpha;
}
`

/** GLSL ES 3.00（显式 `#version 300 es`：Pixi 对不带版本行的源码按 ES 1.00 编、只靠宏把 in / out 映射过去，那样 `fwidth` 要扩展、编不过）。
 *  有符号距离（内负外正）：圆弧带用 iq 的 `sdArc`（对称轴 +y，sc = (sin 半跨度, cos 半跨度)），圆角矩形用 `sdRoundBox`。覆盖率是一个设备像素宽的线性坡度。 */
export const SMOOTH_SHAPE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec4 vShape;
in float vKind;
in vec4 vColor;
out vec4 finalColor;

float sdArc(vec2 p, vec2 sc, float ra, float rb)
{
    p.x = abs(p.x);
    return ((sc.y * p.x > sc.x * p.y) ? length(p - sc * ra) : abs(length(p) - ra)) - rb;
}

float sdRoundBox(vec2 p, vec2 b, vec2 rTopBottom)
{
    float r = p.y > 0.0 ? rTopBottom.y : rTopBottom.x;
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main(void)
{
    float d = vKind < 0.5 ? sdArc(vLocal, vShape.zw, vShape.x, vShape.y) : sdRoundBox(vLocal, vShape.xy, vShape.zw);
    float w = max(fwidth(d), 1e-4);
    float cover = clamp(0.5 - d / w, 0.0, 1.0);
    finalColor = clamp(vColor, 0.0, 1.0) * cover;
}
`

let sharedShader: Shader | null = null
const STRIDE_BYTES = SMOOTH_SHAPE_VERTEX_FLOATS * 4

/** 所有抗锯齿图元共用一个着色器（没有自己的资源；网格管线每次绘制前填它的全局 / 局部 uniform 组）。第一次渲染前才建：`GlProgram.from` 要探测浏览器上下文。 */
function smoothShapeShader(): Shader {
  sharedShader ??= new Shader({ glProgram: GlProgram.from({ vertex: VERTEX, fragment: SMOOTH_SHAPE_FRAGMENT, name: 'smooth-shapes' }), resources: {} })
  return sharedShader
}

function shapeGeometry(vertexBuffer: Buffer, indexBuffer: Buffer): Geometry {
  const attr = (format: 'float32' | 'float32x2' | 'float32x4', offset: number) => ({ buffer: vertexBuffer, format, stride: STRIDE_BYTES, offset })
  return new Geometry({
    attributes: {
      aPosition: attr('float32x2', 0),
      aLocal: attr('float32x2', 8),
      aShape: attr('float32x4', 16),
      aKind: attr('float32', 32),
      aColor: attr('float32x4', 36),
    },
    indexBuffer,
    topology: 'triangle-list',
  })
}

function quadIndices(count: number): Uint32Array<ArrayBuffer> {
  const indices = new Uint32Array(count * 6)
  for (let q = 0; q < count; q++) {
    const v = q * 4
    const o = q * 6
    // 角序 TL、TR、BR、BL → 两个三角形。
    indices[o] = v
    indices[o + 1] = v + 1
    indices[o + 2] = v + 2
    indices[o + 3] = v
    indices[o + 4] = v + 2
    indices[o + 5] = v + 3
  }
  return indices
}

/**
 * 一份不再改动的图元几何（画一次、多个 `SmoothShapeMesh` 共用；Argon 接盘与残影就是这样共用几何，19f / D68 的「持久几何」）。
 * 用完由持有者 `destroy(true)`。
 */
const staticBounds = new WeakMap<Geometry, Bounds>()

export function staticSmoothShapeGeometry(draw: (batch: SmoothShapeBatch) => void): Geometry {
  const batch = new SmoothShapeBatch()
  draw(batch)
  const vertexBuffer = new Buffer({ data: batch.vertices.slice(0, batch.count * 4 * SMOOTH_SHAPE_VERTEX_FLOATS), usage: BufferUsage.VERTEX, label: 'smooth-shapes-static-vertices' })
  const indexBuffer = new Buffer({ data: quadIndices(batch.count), usage: BufferUsage.INDEX, label: 'smooth-shapes-static-indices' })
  const geometry = shapeGeometry(vertexBuffer, indexBuffer)
  staticBounds.set(geometry, new Bounds(batch.minX, batch.minY, batch.maxX, batch.maxY))
  return geometry
}

/** 用一份共享几何画的网格（不拥有几何，`destroy()` 不碰它）。`tint` / `alpha` / `blendMode` 照常生效。 */
export class SmoothShapeMesh extends Mesh<Geometry, Shader> {
  constructor(geometry: Geometry) {
    super({ geometry })
    this.onRender = () => {
      if (!this.shader) this.shader = smoothShapeShader()
    }
  }

  /** 包围盒是图元本身（不含抗锯齿外扩），与同一几何的 `Graphics` 一致。 */
  override get bounds(): Bounds {
    return staticBounds.get(this.geometry) ?? this.geometry.bounds
  }
}

/** 一批抗锯齿图元（一个网格、一次绘制）。坐标与 `Graphics` 一样是自己的局部坐标；`tint` / `alpha` / `blendMode` 照常生效。 */
export class SmoothShapes extends Mesh<Geometry, Shader> {
  private readonly batch = new SmoothShapeBatch()
  private readonly vertexBuffer: Buffer
  private readonly indexBuffer: Buffer
  private indices = new Uint32Array(0)
  private dirty = false
  private readonly shapeBounds = new Bounds(0, 0, 0, 0)

  constructor() {
    const vertexBuffer = new Buffer({ data: new Float32Array(SMOOTH_SHAPE_VERTEX_FLOATS * 4), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, label: 'smooth-shapes-vertices' })
    const indexBuffer = new Buffer({ data: new Uint32Array(6), usage: BufferUsage.INDEX | BufferUsage.COPY_DST, label: 'smooth-shapes-indices' })
    const geometry = shapeGeometry(vertexBuffer, indexBuffer)
    // 着色器在第一次渲染前才建（`GlProgram.from` 要探测浏览器上下文；不渲染的 node 单测里不碰它）。
    super({ geometry })
    this.vertexBuffer = vertexBuffer
    this.indexBuffer = indexBuffer
    this.renderable = false
    // 画完一帧的所有图元之后、渲染之前才上传一次（同一帧里多次 clear / 画不重复上传）。
    this.onRender = () => {
      if (!this.shader) this.shader = smoothShapeShader()
      this.flush()
    }
  }

  /** 已画的图元数（测试与读数用）。 */
  get shapeCount(): number {
    return this.batch.count
  }

  /** 已画的图元（测试与读数用）。 */
  get records(): readonly SmoothShapeRecord[] {
    return this.batch.records
  }

  /** 包围盒是图元本身（不含抗锯齿外扩），与画同样形状的 `Graphics` 一致；不等上传，画完立即可读。 */
  override get bounds(): Bounds {
    const b = this.batch
    this.shapeBounds.set(b.minX, b.minY, b.maxX, b.maxY)
    return this.shapeBounds
  }

  clear(): this {
    this.batch.clear()
    this.dirty = true
    this.renderable = false
    this.onViewUpdate()
    return this
  }

  arc(cx: number, cy: number, radius: number, start: number, end: number, width: number, fill: SmoothFill): this {
    this.batch.arc(cx, cy, radius, start, end, width, fill)
    return this.touched()
  }

  ring(cx: number, cy: number, radius: number, width: number, fill: SmoothFill): this {
    this.batch.ring(cx, cy, radius, width, fill)
    return this.touched()
  }

  disc(cx: number, cy: number, radius: number, fill: SmoothFill): this {
    this.batch.disc(cx, cy, radius, fill)
    return this.touched()
  }

  roundRect(x: number, y: number, w: number, h: number, radius: number, fill: SmoothFill, bottomRadius = radius): this {
    this.batch.roundRect(x, y, w, h, radius, fill, bottomRadius)
    return this.touched()
  }

  private touched(): this {
    this.dirty = true
    this.renderable = true
    this.onViewUpdate()
    return this
  }

  /** 把这一批写进 GPU 缓冲（包围盒随之更新）。渲染前自动调；要在渲染前读包围盒时也可以手动调。 */
  flush(): void {
    if (!this.dirty) return
    this.dirty = false
    const n = this.batch.count
    if (n === 0) return
    if (this.indices.length < n * 6) this.indices = quadIndices(Math.max(n, this.indices.length / 3))
    this.vertexBuffer.data = this.batch.vertices.subarray(0, n * 4 * SMOOTH_SHAPE_VERTEX_FLOATS)
    this.indexBuffer.data = this.indices.subarray(0, n * 6)
  }

  /** 销毁自己的几何（着色器是共用的，留着）。 */
  override destroy(options?: Parameters<Mesh['destroy']>[0]): void {
    const geometry = this.geometry
    super.destroy(options)
    geometry.destroy(true)
  }
}
