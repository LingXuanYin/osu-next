// 247：WebGL 程序提前发出去链接，用到之前才收。
//
// Pixi 第一次用到一个程序时同步编译、链接、立刻查询链接结果（`generateProgram`：`linkProgram` 之后紧跟 `getProgramParameter(LINK_STATUS)`），
// 主线程在这次查询上等 GPU 链完。远端冷启动一个程序 60–510 ms，期间页面停帧（过渡屏的加载圈、logo 停住，247）。
// `KHR_parallel_shader_compile` 让链接在驱动 / ANGLE 的工作线程上做。这里用 Pixi 之后会用的**同一份源码**在启动期（片头之前）把程序发出去链接，
// 发的时候一次查询也不做；到第一次要用（过渡屏里借出渲染器）时才收：问链接结果、把程序对象交给调用方（`adopt`），由它装进 Pixi 的程序表，Pixi 之后不再自己链。
// 那时链接早已在后台完成，收只剩几次往返。
//
// 为什么中途一次也不问：任何查询都要往 GPU 进程跑一趟、等它答。片头、主菜单第一次画某类内容时 GPU 进程在现编 Skia 程序（100–200 ms），
// 这时去问，主线程就跟着停这么久：每帧问一次完成状态的做法，远端冷启动片头掉 90–160 ms 的帧（126 / 140 C），放到片头之后又在主菜单留下 125–210 ms 的长任务（140 B）。
// 不交的只删掉、留浏览器程序缓存里那一份：同源再链多半命中，但不保证（远端探针 10 个里有 2–3 个没命中，仍是 100–235 ms），所以不靠它。
// 官方在启动时的 `Loader` 里预编译着色器（`osu.Game/Screens/Loader.cs:117-144`）。

/** 一个程序的源码（Pixi `GlProgram` 的 `vertex` / `fragment`，即它交给 `shaderSource` 的字符串）。 */
export interface ProgramSource {
  readonly vertex: string
  readonly fragment: string
  /**
   * 收的时候把程序对象交出去（调用方查链接结果、直接拿它当渲染用的程序，见 `shaderWarmup.ts` 对 Pixi 的接法）。返回真 = 收下了，这里不再删它；
   * 不给、返回假或抛错 = 这里删掉，只留浏览器程序缓存里的那一份。
   */
  adopt?(program: WebGLProgram): boolean
}

export interface PendingPrograms {
  /** 有没有 `KHR_parallel_shader_compile`。没有时什么也不发（没有它链接会占住 GPU 进程主线程，片头会停；同步链接留给 Pixi 第一次用到时）。 */
  readonly parallel: boolean
  /** 发出去的程序数（同源去重后）。 */
  readonly issued: number
  /** 收：逐个交给 `adopt`，返回收下的个数。只收一次；`alive()` 为假或上下文丢了时不交，程序删掉（上下文丢了时不再调 GL）。不会抛。 */
  collect(alive: () => boolean): number
}

interface Issued {
  readonly source: ProgramSource
  readonly program: WebGLProgram
  readonly shaders: readonly WebGLShader[]
}

/** 把 `sources`（同源去重）发出去编译、链接。不查询任何结果。不会抛。 */
export function issuePrograms(gl: WebGLRenderingContext | WebGL2RenderingContext, sources: readonly ProgramSource[]): PendingPrograms {
  if (!gl.getExtension('KHR_parallel_shader_compile')) return { parallel: false, issued: 0, collect: () => 0 }
  const issued: Issued[] = []
  const seen = new Set<string>()
  for (const source of sources) {
    const key = `${source.vertex}\u0000${source.fragment}`
    if (seen.has(key) || gl.isContextLost()) continue
    seen.add(key)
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
      issued.push({ source, program: program!, shaders })
    } catch (error) {
      console.warn('[shaderPrelink] could not issue a background link; Pixi links this program on first use instead:', error)
      if (!gl.isContextLost()) {
        for (const shader of shaders) gl.deleteShader(shader)
        if (program) gl.deleteProgram(program)
      }
    }
  }
  let collected = false
  return {
    parallel: true,
    issued: issued.length,
    collect(alive) {
      if (collected) return 0
      collected = true
      let adopted = 0
      for (const { source, program, shaders } of issued) {
        if (gl.isContextLost()) return adopted
        let keep = false
        try {
          keep = alive() && source.adopt?.(program) === true
        } catch (error) {
          console.warn('[shaderPrelink] adopting a background-linked program failed; Pixi links it on first use instead:', error)
        }
        if (keep) adopted++
        // 着色器对象链完就可以删（挂在程序上的会等程序删掉时一起释放；Pixi 自己链完也是这样删的）。
        for (const shader of shaders) gl.deleteShader(shader)
        if (!keep) gl.deleteProgram(program)
      }
      return adopted
    },
  }
}
