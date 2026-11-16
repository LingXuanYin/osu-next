// 46b：每帧最先跑的一段，只读布局（`getBoundingClientRect` 一类），不写 DOM。
//
// 为什么要它：浏览器在一帧里按登记先后跑 rAF 回调。前面的回调写过样式（节拍属性、频谱环的路径、logo 的位置……），
// 后面的回调再读布局，浏览器就得当场把样式与布局算一遍（强制同步重算），算的是前面写脏的那一片。
// 逐帧读布局的几处（共享 logo 的层与占位、主菜单按钮的宽、视差容器）各自排在别人的写入之后，稳态里每帧都在强制重算。
//
// 做法：挂载之前（`main.ts`）起一条 rAF 循环，它每帧第一个跑（回调一开头就登记下一帧，之后谁登记都排在它后面）。
// 登记在这里的读取都在本帧任何写入之前：稳态里样式与布局还是上一帧画完时的干净状态，读取不触发重算；
// 有 CSS 过渡、动画在走时这一帧本来就要重算，读到的就是这一帧的值——与原先在各自回调里读到的相同，
// 因为原先那几处的读取本来就排在会挪动它们所读几何的写入（推屏、按钮行位移、视差）之前，排在它们之前的只有不改这些几何的写入。
//
// 读取回调只许读，不许写 DOM（写了就把后面的读取又变成强制重算）。消费方用 `perFrameReading` 取本帧读到的值；
// 读取段没在跑（单测、未经 `main.ts` 启动）或本帧的读取段已经过去才登记的，当场读，与原先一样。

export interface FrameReadScheduler {
  request(cb: () => void): unknown
}

export interface FrameReadPhase {
  /** 起读取段（幂等）。必须在任何逐帧循环之前调，读取段才是每帧第一个。 */
  start(scheduler?: FrameReadScheduler): void
  /** 读取段起着没有。 */
  running(): boolean
  /** 读取段每帧开头加一；没起时恒为 0。 */
  frameId(): number
  /** 登记一个只读布局的回调，每帧在读取段里调一次；返回注销函数。 */
  add(read: () => void): () => void
}

function defaultScheduler(): FrameReadScheduler {
  return { request: (cb) => requestAnimationFrame(() => cb()) }
}

export function createFrameReadPhase(): FrameReadPhase {
  const readers = new Set<() => void>()
  let started = false
  let frame = 0
  return {
    start(scheduler = defaultScheduler()) {
      if (started) return
      started = true
      const loop = (): void => {
        scheduler.request(loop) // 先登记下一帧：保证下一帧仍是第一个
        frame++
        for (const read of readers) read()
      }
      scheduler.request(loop)
    },
    running: () => started,
    frameId: () => frame,
    add(read) {
      readers.add(read)
      return () => {
        readers.delete(read)
      }
    },
  }
}

/** 全站共用的读取段（`main.ts` 挂载之前 `start()`）。 */
export const frameReads: FrameReadPhase = createFrameReadPhase()

export interface PerFrameReading<T> {
  /** 本帧读取段里读到的值；本帧读取段没读过（没在跑、或本帧之后才登记）就当场读。 */
  current(): T
  dispose(): void
}

/** 一个逐帧要用的布局量：登记进读取段，本帧之内直接用读取段读到的值。 */
export function perFrameReading<T>(phase: FrameReadPhase, read: () => T): PerFrameReading<T> {
  let value: T | undefined
  let readAt = -1
  const remove = phase.add(() => {
    value = read()
    readAt = phase.frameId()
  })
  return {
    current() {
      if (phase.running() && readAt === phase.frameId()) return value as T
      return read()
    },
    dispose: remove,
  }
}
