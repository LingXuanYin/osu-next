// 247：WebGL 程序先全部发出去编译、链接，再逐个收。
//
// Pixi 第一次用到一个程序时同步编译、链接、立刻查询链接结果（`generateProgram`：`linkProgram` 之后紧跟 `getProgramParameter(LINK_STATUS)`），
// 远端冷启动一个程序 60–510 ms。原先这发生在过渡屏里第一次画游玩画面时，页面停帧（加载圈、logo 停住，247）。
// 现在启动期、挂载之前（片头出来之前，同官方 `Loader` 等 `ShaderPrecompiler`，`osu.Game/Screens/Loader.cs:117-144`）用 Pixi 之后会用的
// **同一份源码**把程序全部发出去，发完再逐个收：问链接结果、把程序对象交给调用方（`adopt`），由它装进 Pixi 的程序表，Pixi 之后不再自己链。
// 先全发再收，有 `KHR_parallel_shader_compile` 时驱动可以并行编；没有时也照样做，只是收的时候按顺序等。
//
// 为什么不放到片头 / 主菜单期间在后台链：远端（ANGLE）上并行编译并不省 GPU 进程的时间，每个程序仍要占住它 100–200 ms；
// 链接落在哪一段，哪一段就掉帧（片头 126 / 140 C、主菜单 140 B 都试过、都红过，报告「程序链接放在哪」一节）。
// 为什么收的时候不等计时器 / rAF：有 spec 装了假时钟（`page.clock.install` + `pauseAt`，119 / 125），计时器和 rAF 都不走，挂载前的任何异步等待都会把应用卡死。
// 不交的只删掉、留浏览器程序缓存里那一份：同源再链多半命中，但不保证（远端探针 10 个里有 2–3 个没命中，仍是 100–235 ms），所以不靠它。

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
  /** 有没有 `KHR_parallel_shader_compile`（打开了它，驱动可以并行编；没有时照样发，只是不并行）。 */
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
  const parallel = gl.getExtension('KHR_parallel_shader_compile') !== null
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
      console.warn('[shaderPrelink] could not issue a link; Pixi links this program on first use instead:', error)
      if (!gl.isContextLost()) {
        for (const shader of shaders) gl.deleteShader(shader)
        if (program) gl.deleteProgram(program)
      }
    }
  }
  let collected = false
  return {
    parallel,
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
          console.warn('[shaderPrelink] adopting a prelinked program failed; Pixi links it on first use instead:', error)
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
