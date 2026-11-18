// 124 / D-05：载入时把游玩里会用到的 WebGL 程序先编译、链接一遍。
// 官方在启动时预编译常用着色器（`osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`），游玩中不临时编译。
// Pixi 在某个渲染管线第一次画东西时才编译它的程序，而 WebGL 的编译链接是同步的（`getProgramParameter` 等它完成）：
// osu 第一个滑条第一次走「不合批的 Graphics」（顶点多于 400 的描边，`GraphicsContextSystem` 的 `batchMode: 'auto'`）时，那一帧本机 34.5 ms、远端 350 ms。
// 这里在载入期（过渡屏还在、游玩没开始）把每条管线各画一次到一张 1×1 的离屏纹理上，之后游玩里同一程序直接复用。
// 每条管线单独一个任务（中间让出），冷缓存下一个程序远端约 100 ms：全挤在一个任务里，过渡屏的动画会停一大段（C-06 / F-05 的同类问题）。

//
// 247：同一批程序在建应用时（启动期预建 = 片头之前）就发出去链接（`issueGameplayPrograms`），这一遍之前才收、装进 Pixi 的程序表；
// 这一遍里 Pixi 不再链接它们，只剩建缓冲、绑定之类的小活。没有 `KHR_parallel_shader_compile` 的浏览器不提前发，这一遍照旧同步编。

import {
  AlphaFilter,
  Container,
  DefaultBatcher,
  GlProgramData,
  Graphics,
  Mesh,
  MeshGeometry,
  RenderTexture,
  Sprite,
  Texture,
  defaultValue,
  extractAttributesFromGlProgram,
  getUboData,
  getUniformData,
  type GlProgram,
  type Renderer,
  type WebGLRenderer,
} from 'pixi.js'
import { officialBlurGlProgram } from './backdrop/blurFilter.ts'
import { issuePrograms, type ProgramSource } from './shaderPrelink.ts'
import { SmoothPathView, smoothPathGlPrograms } from './smoothPathView.ts'
import { ClippedSprite, SmoothShapes, WorldCircleClip, smoothShapeGlPrograms } from './smoothShapesView.ts'

/** 每条管线的最小样本：合批的 Graphics / Sprite（批处理程序）、不合批的 Graphics（GraphicsPipe 自己的程序）、Mesh、带 AlphaFilter 的容器（滤镜程序与它的离屏回合）、平滑路径与抗锯齿图元（173）。 */
const SAMPLES: ReadonlyArray<() => Container> = [
  () => new Sprite(Texture.WHITE),
  () => new Graphics().circle(0, 0, 1).fill(0xffffff),
  () => {
    const unbatched = new Graphics()
    unbatched.context.batchMode = 'no-batch'
    return unbatched.moveTo(0, 0).lineTo(1, 1).stroke({ width: 2, color: 0xffffff, cap: 'round', join: 'round' })
  },
  () =>
    new Mesh({
      geometry: new MeshGeometry({ positions: new Float32Array([0, 0, 1, 0, 1, 1]), uvs: new Float32Array([0, 0, 1, 0, 1, 1]), indices: new Uint32Array([0, 1, 2]) }),
      texture: Texture.WHITE,
    }),
  () => {
    const filtered = new Container()
    filtered.addChild(new Graphics().rect(0, 0, 1, 1).fill(0xffffff))
    filtered.filters = [new AlphaFilter({ alpha: 0.5 })]
    return filtered
  },
  // 173：osu 滑条体的平滑路径（预备趟网格 + 着色趟滤镜，`smoothPathView.ts`）。
  () => {
    const path = new SmoothPathView()
    path.setPath([{ x: 0, y: 0 }, { x: 1, y: 0 }], 2, 1)
    path.setColours(1, () => [1, 1, 1, 1])
    const holder = new Container()
    holder.addChild(path.root)
    holder.on('destroyed', () => path.destroy())
    return holder
  },
  // 173：带抗锯齿的圆 / 环 / 弧（osu 的 tick 圈、Argon 转盘的弧与中心环）。
  () => new SmoothShapes().ring(0, 0, 1, 1, { color: 0xffffff }),
  // 185：被圆形裁剪按距离抹边的图元与贴图精灵（Argon 转盘的盘面；两个带 `#define CLIP` 的程序变体）。
  () => {
    const frame = new Container()
    const clip = new WorldCircleClip(frame, 1)
    frame.addChild(new SmoothShapes(clip).ring(0, 0, 1, 1, { color: 0xffffff }), new ClippedSprite(Texture.WHITE, clip))
    return frame
  },
]

const yieldTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * 247：上面这些管线（加上游玩场景的背景模糊）实际用到的 WebGL 程序。合批的 Sprite / Graphics 用批处理器的默认程序（Pixi 的 `DefaultBatcher` 在模块里只建一个，
 * 这里先建一个批处理器，之后渲染用的就是这一个程序对象）；不合批的 Graphics、不带自定义着色器的 Mesh 用各自管线适配器的程序（Pixi 内部字段，取不到就跳过：
 * 那一条照旧在逐条渲染时同步编）；其余是滤镜与本仓自定义图元的程序。
 */
function gameplayPrograms(renderer: WebGLRenderer): GlProgram[] {
  const pipes = renderer.renderPipes as unknown as { graphics?: { _adaptor?: { shader?: { glProgram?: GlProgram } } }; mesh?: { _adaptor?: { _shader?: { glProgram?: GlProgram } } } }
  const programs: Array<GlProgram | undefined> = [
    new DefaultBatcher({ maxTextures: renderer.limits.maxBatchableTextures }).shader.glProgram,
    pipes.graphics?._adaptor?.shader?.glProgram,
    pipes.mesh?._adaptor?._shader?.glProgram,
    new AlphaFilter().glProgram,
    ...smoothPathGlPrograms(),
    ...smoothShapeGlPrograms(),
    officialBlurGlProgram(),
  ]
  return programs.filter((p): p is GlProgram => p !== undefined && !!p.vertex && !!p.fragment)
}

/** Pixi 着色器系统里按 `GlProgram._key` 存链好的程序的表（内部字段；`GlShaderSystem._getProgramData` 先查它，查不到才自己同步链接）。 */
type ProgramTable = Record<string, GlProgramData | undefined>

/**
 * 247：把后台链好的程序装进 Pixi 的程序表，Pixi 第一次用到时直接取，不再同步链接。装法与 Pixi 自己的 `generateProgram` 链接之后那几步逐句相同
 * （`pixi.js` 8.19 `rendering/renderers/gl/shader/program/generateProgram.mjs`：读属性、uniform、uniform 块，取 uniform 位置与默认值）。
 * 链接失败、表里已经有了（Pixi 抢先链过）、或拿不到表时不收，交回去删掉，Pixi 照旧自己链。
 */
function adoptInto(table: ProgramTable, gl: WebGL2RenderingContext | WebGLRenderingContext, program: GlProgram, webGLProgram: WebGLProgram): boolean {
  if (table[program._key] || !gl.getProgramParameter(webGLProgram, gl.LINK_STATUS)) return false
  program._attributeData = extractAttributesFromGlProgram(webGLProgram, gl, !/^[ \t]*#[ \t]*version[ \t]+300[ \t]+es[ \t]*$/m.test(program.vertex ?? ''))
  program._uniformData = getUniformData(webGLProgram, gl)
  program._uniformBlockData = getUboData(webGLProgram, gl as WebGL2RenderingContext)
  const uniformData: Record<string, { location: WebGLUniformLocation; value: number | boolean | Float32Array | Int32Array | Uint32Array | boolean[] }> = {}
  for (const name in program._uniformData) {
    const data = program._uniformData[name]!
    uniformData[name] = { location: gl.getUniformLocation(webGLProgram, name)!, value: defaultValue(data.type, data.size) }
  }
  table[program._key] = new GlProgramData(webGLProgram, uniformData)
  return true
}

/**
 * 247：把游玩用到的程序发出去链接（见 `shaderPrelink.ts`），返回「收」：查链接结果、装进 Pixi 的程序表。发的时候不查询任何东西；
 * 收要往 GPU 进程问几次，放到第一次借出时（过渡屏里）做。`alive()` 为假（应用销毁）时不收。都不会抛。
 */
export function issueGameplayPrograms(renderer: Renderer, alive: () => boolean): () => void {
  try {
    const webgl = renderer as WebGLRenderer
    const gl = webgl.gl
    const table = (webgl.shader as unknown as { _programDataHash?: ProgramTable })._programDataHash
    const sources: ProgramSource[] = gameplayPrograms(webgl).map((program) => ({
      vertex: program.vertex!,
      fragment: program.fragment!,
      // 装之前再确认一次：上下文没换（换了 Pixi 会换一张新表）、表还在。
      adopt: (webGLProgram) => {
        const current = (webgl.shader as unknown as { _programDataHash?: ProgramTable })._programDataHash
        return !!table && current === table && webgl.gl === gl && adoptInto(table, gl, program, webGLProgram)
      },
    }))
    const pending = issuePrograms(gl, sources)
    prelinkLog.push({ parallel: pending.parallel, issued: pending.issued, adopted: null, at: Math.round(performance.now()) })
    return () => {
      try {
        const adopted = pending.collect(alive)
        prelinkLog.push({ parallel: pending.parallel, issued: pending.issued, adopted, at: Math.round(performance.now()) })
      } catch (error) {
        console.warn('[shaderWarmup] collecting background-linked programs failed; programs compile on first use instead:', error)
      }
    }
  } catch (error) {
    console.warn('[shaderWarmup] background link failed; programs compile on first use instead:', error)
    return () => undefined
  }
}

/** 247：后台预链接的结果（只读诊断；`window.__owShaderPrelink()` 读副本）。 */
const prelinkLog: Array<{ parallel: boolean; issued: number; adopted: number | null; at: number }> = []
if (typeof window !== 'undefined') {
  ;(window as unknown as { __owShaderPrelink?: () => unknown }).__owShaderPrelink = () => prelinkLog.slice()
}

/**
 * 逐条画一遍。`alive()` 为假（游玩屏已经卸载、Pixi 应用已销毁）时停下。从不抛：预热失败只意味着游玩里第一次用到时再编译。
 */
export async function warmGameplayShaders(renderer: Renderer, alive: () => boolean): Promise<void> {
  // 离屏目标只建一张、各条共用。每条建一张时远端读到每条 120–290 ms 的长任务，而同一上下文里第二个程序的编译链接只要约 16 ms（远端探针），成本在新建渲染目标这一侧。
  const target = RenderTexture.create({ width: 1, height: 1 })
  try {
    for (const make of SAMPLES) {
      await yieldTask()
      if (!alive()) return
      const sample = make()
      try {
        renderer.render({ container: sample, target })
      } catch (error) {
        console.warn('[shaderWarmup] warm-up render failed; this pipeline compiles on first use instead:', error)
      } finally {
        sample.destroy({ children: true })
      }
    }
  } finally {
    if (alive()) target.destroy(true)
  }
}
