// Argon 图集的 Pixi 侧（19f-b）：把烘好的 RGBA8 白色 premultiplied 图集传成一个带三线性 mipmap 的纹理源，
// 再按 tile 切出 `Texture`（共用同一个源，所以所有 Argon 精灵能进同一个 draw call）。
//
// **三线性 mipmap（「审 2a 后」第 2 条）**：`autoGenerateMipmaps` 让 Pixi 在上传后 `generateMipmap`（盒滤波；数据是
// premultiplied，盒滤波对它是正确的平均）；`minFilter` / `mipmapFilter` 都是 `linear` ⇒ `LINEAR_MIPMAP_LINEAR`。
// Pixi 不替 WebGL 路径设置 mip 级上限（`lodMaxClamp` 只在 WebGPU 生效），而 tile 间隙只留到第 `ARGON_ATLAS_MIP_LEVELS` 级
// （`argonAtlas.ts` 头注释的表），所以上传后要自己把 `TEXTURE_MAX_LEVEL` 钉在这一级——
// 没有它，缩小很多时会采到第 5 级以上，邻 tile 的内容会渗进来。做法：给一个探针容器挂 `onRender`（这是 Pixi 里唯一不经渲染器引用
// 就能拿到 renderer 的地方；`create()` 收到的只有 stage），每帧确认 `GlTexture` 还是同一个（上下文丢失后重建会换）。
// 同一处读到 **上传 + 生成 mip 的实测耗时**（首次 `getGlSource` = 初始化 + `texImage2D` + `generateMipmap`，`gl.finish()` 之后计时），
// 供 19f-b 报告与 `__owCatchAtlas` 钩子。
//
// 图集对象在渲染器生命周期内一直存在（`autoGarbageCollect` 默认关，不会因为长时间没有物件而被 Pixi 卸载再重传）；
// 烘好的 CPU 数据缓存在 `argonAtlasBake.ts` 的页面会话里，渲染器重建时只重新上传。

import { BufferImageSource, Container, Rectangle, Texture, type Renderer } from 'pixi.js'
import { ARGON_ATLAS_MIP_LEVELS, type ArgonTileKey } from './argonAtlas.ts'
import type { ArgonAtlasBake } from './argonAtlasBake.ts'

/** WebGL2 的 `TEXTURE_MAX_LEVEL`（WebGL1 的类型里没有这个常量）。 */
const GL_TEXTURE_MAX_LEVEL = 0x813d

interface GlRendererLike {
  readonly gl?: WebGL2RenderingContext
  readonly texture?: {
    getGlSource(source: unknown): { texture: WebGLTexture; target: number }
    bindSource(source: unknown, location: number): void
  }
}

export interface ArgonAtlasStats {
  /** 图集尺寸与大小（字节，不含 mip；含 mip 约 ×4/3）。 */
  readonly width: number
  readonly height: number
  readonly bytes: number
  readonly mode: 'worker' | 'sliced'
  readonly bakeMs: number
  readonly workerFallbackReason: string | null
  /** 203：数据来源，见 `ArgonAtlasBake.cache`。 */
  readonly cache: 'hit' | 'miss' | 'off'
  /** 首帧上传 + 生成 mip 的耗时（`gl.finish()` 之后）；还没渲染过为 `null`。 */
  uploadMs: number | null
  /** 上传后读回的 `TEXTURE_MAX_LEVEL`；WebGL1 / WebGPU 没有这个参数时为 `null`。 */
  glMaxLevel: number | null
  /** 源的 mip 级数（含第 0 级）；还没渲染过为 `null`。 */
  mipLevelCount: number | null
}

export class ArgonAtlasTextures {
  readonly source: BufferImageSource
  readonly tiles: ReadonlyMap<ArgonTileKey, Texture>
  readonly stats: ArgonAtlasStats
  private readonly probe: Container
  private appliedGlSource: unknown = null

  constructor(bake: ArgonAtlasBake) {
    const { layout, data } = bake
    this.source = new BufferImageSource({
      resource: data,
      width: layout.width,
      height: layout.height,
      format: 'rgba8unorm',
      // 数据本身已是 premultiplied（R=G=B=A=coverage），不要在上传时再乘一次（19e `bakeGlowAlpha` 同款）。
      alphaMode: 'premultiplied-alpha',
      scaleMode: 'linear',
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
      autoGenerateMipmaps: true,
      addressMode: 'clamp-to-edge',
    })
    const tiles = new Map<ArgonTileKey, Texture>()
    for (const [key, r] of layout.rects) tiles.set(key, new Texture({ source: this.source, frame: new Rectangle(r.x, r.y, r.w, r.h), label: key }))
    this.tiles = tiles
    this.stats = {
      width: layout.width,
      height: layout.height,
      bytes: layout.width * layout.height * 4,
      mode: bake.mode,
      bakeMs: bake.bakeMs,
      workerFallbackReason: bake.workerFallbackReason,
      cache: bake.cache,
      uploadMs: null,
      glMaxLevel: null,
      mipLevelCount: null,
    }
    this.probe = new Container()
    this.probe.label = 'argon-atlas-probe' // 不以 `catch-` 开头：`__owCatchLayers` 只数那六层
  }

  /** 挂上探针（必须已在场景里，`onRender` 才会被调用）。 */
  attach(parent: Container): void {
    parent.addChild(this.probe)
    this.probe.onRender = (renderer: Renderer) => this.onRender(renderer)
  }

  private onRender(renderer: Renderer): void {
    const r = renderer as unknown as GlRendererLike
    const gl = r.gl
    const textures = r.texture
    if (!gl || !textures || typeof textures.getGlSource !== 'function' || typeof gl.texStorage2D !== 'function') return // WebGPU / WebGL1：没有 TEXTURE_MAX_LEVEL
    const t0 = performance.now()
    const glSource = textures.getGlSource(this.source) // 首次 = 初始化 + 上传 + generateMipmap
    if (glSource === this.appliedGlSource) return
    // 把图集绑到 0 号单元（Pixi 的绑定缓存同步更新），再钉 mip 上限。
    textures.bindSource(this.source, 0)
    gl.texParameteri(glSource.target, GL_TEXTURE_MAX_LEVEL, ARGON_ATLAS_MIP_LEVELS)
    gl.finish()
    const t1 = performance.now()
    if (this.stats.uploadMs === null) this.stats.uploadMs = t1 - t0
    this.stats.glMaxLevel = gl.getTexParameter(glSource.target, GL_TEXTURE_MAX_LEVEL) as number
    this.stats.mipLevelCount = this.source.mipLevelCount
    this.appliedGlSource = glSource
  }

  destroy(): void {
    this.probe.onRender = null
    this.probe.destroy()
    for (const texture of this.tiles.values()) texture.destroy(false)
    this.source.destroy()
  }
}
