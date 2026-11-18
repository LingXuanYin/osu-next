// 247：WebGL 程序在后台异步链接，不占主线程，也不让 GPU 进程主线程同步等。
//
// Pixi 第一次用到一个程序时同步编译、链接、立刻查询链接结果（`generateProgram`：`linkProgram` 之后紧跟 `getProgramParameter(LINK_STATUS)`），
// 主线程在这次查询上等 GPU 链完。远端冷启动一个程序 60–510 ms，期间页面停帧（过渡屏的加载圈、logo 停住，247）。
// 这里链接发出去之后只问 `COMPLETION_STATUS_KHR`（`KHR_parallel_shader_compile`），完成了再往下，主线程不在 `LINK_STATUS` 上干等。
// 但它在远端并不省 GPU 进程的时间：一个程序 GPU 进程照样停 100–200 ms，合成跟着停帧，期间的查询也要等它。所以调用方要把它放在什么都没在动的时候（启动期、挂载之前）。
// 这里用 Pixi 之后会用的**同一份源码**先异步链一遍，链完把程序对象交给调用方（`adopt`），由它装进 Pixi 的程序表，Pixi 之后不再自己链。
// 不交的只删掉、留浏览器程序缓存里那一份：同源再链多半命中（远端探针 5–10 ms），但不保证（10 个里有 2–3 个没命中，仍是 100–235 ms），
// 所以不靠它（`close-2026-11-14/c-loader.md` 247 节）。
// 官方在启动时的 `Loader` 里预编译着色器、编完才进片头（`osu.Game/Screens/Loader.cs:117-144`），这里同样在启动期做、片头等它（`main.ts`）。
//
// 一次只链一个（同时发出去不见得更快：GPU 进程那一侧照样一个一个做）。

/** 一个程序的源码（Pixi `GlProgram` 的 `vertex` / `fragment`，即它交给 `shaderSource` 的字符串）。 */
export interface ProgramSource {
  readonly vertex: string
  readonly fragment: string
  /**
   * 链接完成后把程序对象交出去（调用方直接拿它当渲染用的程序，见 `shaderWarmup.ts` 对 Pixi 的接法）。返回真 = 收下了，这里不再删它；
   * 不给或返回假 = 这里删掉，只留浏览器程序缓存里的那一份（缓存不保证命中：远端探针里 10 个有 2–3 个没命中）。
   */
  adopt?(program: WebGLProgram): boolean
}

export interface PrelinkOptions {
  /** 为假时停下（应用销毁）。 */
  alive(): boolean
  /** 等下一帧（产品里是 rAF）。 */
  nextFrame(): Promise<void>
  /** 一个程序最多等几帧（之后放弃这一个，Pixi 第一次用到时照旧同步链接）。默认 600（约 10 s）。 */
  maxFramesPerProgram?: number
}

export interface PrelinkResult {
  /** 有没有 `KHR_parallel_shader_compile`。没有时什么也不做（异步链接无从谈起，同步链接留给 Pixi 第一次用到时）。 */
  readonly parallel: boolean
  /** 链接完成的程序数。 */
  readonly linked: number
}

interface ParallelShaderCompile {
  readonly COMPLETION_STATUS_KHR: number
}

/** 逐个异步链接 `sources`（同源去重）。不会 reject。 */
export async function prelinkPrograms(gl: WebGLRenderingContext | WebGL2RenderingContext, sources: readonly ProgramSource[], options: PrelinkOptions): Promise<PrelinkResult> {
  const ext = gl.getExtension('KHR_parallel_shader_compile') as ParallelShaderCompile | null
  if (!ext) return { parallel: false, linked: 0 }
  const maxFrames = options.maxFramesPerProgram ?? 600
  const seen = new Set<string>()
  let linked = 0
  for (const source of sources) {
    const key = `${source.vertex}\u0000${source.fragment}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!options.alive() || gl.isContextLost()) break
    let program: WebGLProgram | null = null
    const shaders: WebGLShader[] = []
    try {
      program = gl.createProgram()
      for (const [type, text] of [
        [gl.VERTEX_SHADER, source.vertex],
        [gl.FRAGMENT_SHADER, source.fragment],
      ] as const) {
        const shader = gl.createShader(type)
        if (!shader || !program) throw new Error('createShader / createProgram returned null')
        gl.shaderSource(shader, text)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
        shaders.push(shader)
      }
      gl.linkProgram(program!)
      let frames = 0
      let done = false
      while (!(done = gl.getProgramParameter(program!, ext.COMPLETION_STATUS_KHR) === true)) {
        if (++frames > maxFrames) break
        await options.nextFrame()
        if (!options.alive() || gl.isContextLost()) break
      }
      if (done) {
        linked++
        if (source.adopt?.(program!)) program = null
      }
    } catch (error) {
      console.warn('[shaderPrelink] background link failed; Pixi links this program on first use instead:', error)
    } finally {
      if (!gl.isContextLost()) {
        // 着色器对象链完就可以删（挂在程序上的会等程序删掉时一起释放；Pixi 自己链完也是这样删的）。
        for (const shader of shaders) gl.deleteShader(shader)
        if (program) gl.deleteProgram(program)
      }
    }
  }
  return { parallel: true, linked }
}
