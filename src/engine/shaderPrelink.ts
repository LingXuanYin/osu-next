// 247：WebGL 程序在后台异步链接，不占主线程，也不让 GPU 进程主线程同步等。
//
// Pixi 第一次用到一个程序时同步编译、链接、立刻查询链接结果（`generateProgram`：`linkProgram` 之后紧跟 `getProgramParameter(LINK_STATUS)`），
// 主线程在这次查询上等 GPU 链完。远端冷启动一个程序 60–510 ms，期间页面停帧（过渡屏的加载圈、logo 停住，247）。
// `KHR_parallel_shader_compile` 让链接在驱动 / ANGLE 的工作线程上做：链接发出去之后只问 `COMPLETION_STATUS_KHR`（不阻塞），完成了再往下。
// 这里用 Pixi 之后会用的**同一份源码**先异步链一遍；链完浏览器的程序缓存里就有了它，Pixi 之后同步链接同源程序时命中缓存
// （远端探针：同一上下文里同源再链 5–10 ms，新源 60–90 ms，`close-2026-11-14/c-loader.md` 247 节）。
// 官方在启动时的 `Loader` 里预编译着色器、编完才进片头（`osu.Game/Screens/Loader.cs:117-144`），这里同样在启动期做，只是放在后台、不让片头等。
//
// 一次只链一个：探针里 6 个同时发出去时最长帧到 67–217 ms，一个一个来时 17 ms。

/** 一个程序的源码（Pixi `GlProgram` 的 `vertex` / `fragment`，即它交给 `shaderSource` 的字符串）。 */
export interface ProgramSource {
  readonly vertex: string
  readonly fragment: string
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
      if (done) linked++
    } catch (error) {
      console.warn('[shaderPrelink] background link failed; Pixi links this program on first use instead:', error)
    } finally {
      if (!gl.isContextLost()) {
        for (const shader of shaders) gl.deleteShader(shader)
        if (program) gl.deleteProgram(program)
      }
    }
  }
  return { parallel: true, linked }
}
