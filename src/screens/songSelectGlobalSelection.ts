// 43m-c-1：选歌页「全局选中」的防抖纯模块。轮播选中立即变；全局选中（详情、楔形、点唱机……）经过这里延后落定。
// 设计依据：`.scratch/rebuild/lane-reports-2026-10-01/43m-evidence/43m-c/phase1-design.md` §3.2、§3.3、§3.4、§3.6；
// 与票面「43m-c 设计裁定」冲突时以裁定为准。接线在 `SongSelect.svelte`（43m-c-2）。
//
// 本文件不 import 任何东西，类型也都是结构类型。DOM、帧源、时钟全部由调用方注入，所以整份文件可以拷进 `.tmp` 单独跑变异。
//
// 官方出处（`pinned-b11b274d`，路径省略 `osu.Game/`；帧率计在 framework `pinned-framework-2026.629.0`，路径省略 `osu.Framework/`）：
//   · `Screens/Select/SongSelect.cs:63-69`    `SELECTION_DEBOUNCE = 150`
//   · `Screens/Select/SongSelect.cs:427-431`  入队：换目标、计时清零（`debounceQueueSelection`）
//   · `Screens/Select/SongSelect.cs:433-451`  每帧累加（`updateDebounce`）：无待决返回（`:435`）；`:441` 任何键按住间隔 ×2；
//                                             `:444-445` 单帧截断；`:449` `>=` 到点
//   · `Screens/Select/SongSelect.cs:453-468`  执行（`performDebounceSelection`）：`:459-460` 已等于直接返回；`:464-467` `finally` 清队列
//   · `Screens/Select/SongSelect.cs:554-559`  `SelectAndRun`：先取消待决，再强设全局
//   · `Screens/Select/SongSelect.cs:588-593`  `ensureGlobalBeatmapValid`：首行 flush（`:593`）
//   · `Timing/FramedClock.cs:57`              250 ms 统计窗口；`:73-84` 每窗口 `ceil(帧数×1000/时长)`，窗口里没有帧记 0；`:104-106` 计数与时长累加

/** 全局选中落定前的等待（`SELECTION_DEBOUNCE`，`SongSelect.cs:63-69`）。按住任何键时间隔加倍（`:441`）。 */
export const SELECTION_DEBOUNCE_MS = 150

/** 帧率统计窗口（`FramedClock.cs:57`）。 */
const FPS_WINDOW_MS = 250

// ---- 防抖状态机 ------------------------------------------------------------------------------------------

export interface SelectionDebounce<T> {
  /** 待决目标；`null` 表示没有待决。`T` 本身不得是 `null`。 */
  readonly pending: T | null
  /** 待决目标已累计的毫秒数。入队、执行、取消时清零；没有待决时恒为 0。 */
  readonly elapsedMs: number
  /** 换目标并清零计时（`:427-431`）。 */
  queue(target: T): void
  /** 推进一帧（`:433-451`）。 */
  advance(input: { elapsedMs: number; fps: number; keyHeld: boolean }): void
  /** 有待决就立即执行（`:453`）；没有就什么都不做。 */
  flush(): void
  /** 清空待决与计时，不提交。 */
  cancel(): void
}

/**
 * 防抖状态机。
 *
 * 执行顺序与官方不同，是故意的。官方是「提交，`finally` 里再清队列」（`:457-467`）；这里是「先取出、清空，再判断、提交」。
 *   1. 提交过程中重入的 `flush()` 是空操作（待决已经没了），同一个目标不会被提交两次。官方靠「已等于」挡这件事，
 *      而那要求提交之后 `current()` 已经更新。
 *   2. 提交过程中新入队的目标（提交引起的回调又去选了别的行）保留下来，不会被 `finally` 抹掉。
 * 代价：提交抛异常时待决已经清空，不会留下一个反复触发的坏目标。
 */
export function createSelectionDebounce<T>(opts: {
  current: () => T | null
  equals: (a: T, b: T) => boolean
  commit: (target: T) => void
}): SelectionDebounce<T> {
  let pending: T | null = null
  let elapsedMs = 0

  // 执行（`performDebounceSelection`，`:455-467`）：先取出、清空，再判「已等于」，再提交。
  function execute(): void {
    const target = pending
    if (target === null) return
    pending = null
    elapsedMs = 0
    const cur = opts.current()
    if (cur !== null && opts.equals(cur, target)) return
    opts.commit(target)
  }

  return {
    get pending() {
      return pending
    },
    get elapsedMs() {
      return elapsedMs
    },
    queue(target) {
      pending = target
      elapsedMs = 0
    },
    advance(input) {
      if (pending === null) return
      // `:444-445`：`FramesPerSecond > 0` 时单帧按 `1000/fps` 封顶，挡住一帧长卡顿一口气把计时推到点。fps 为 0 时不截断（`:444` 的条件）。
      const step = input.fps > 0 ? Math.min(1000 / input.fps, input.elapsedMs) : input.elapsedMs
      elapsedMs += step
      // `:441`：每帧现读。任何键按住，间隔加倍；松开后下一帧就回到 150。
      const interval = input.keyHeld ? SELECTION_DEBOUNCE_MS * 2 : SELECTION_DEBOUNCE_MS
      if (elapsedMs >= interval) execute()
    },
    flush() {
      execute()
    },
    cancel() {
      pending = null
      elapsedMs = 0
    },
  }
}

// ---- 帧率计 ----------------------------------------------------------------------------------------------

export interface FpsMeter {
  /** 最近一个统计窗口的帧率（向上取整）；窗口里没有帧记 0；初始为 0。 */
  readonly fps: number
  /** 喂入一帧的间隔（毫秒）。 */
  frame(elapsedMs: number): void
}

/**
 * 照 `FramedClock.ProcessFrame` 移植（`FramedClock.cs:57,73-84,104-106`）。
 * 计算放在一次 `frame()` 的开头：用的是到此为止的整个窗口，这一次的帧才计入新窗口。
 * 窗口时长为 0 时（所有帧间隔都是 0）结果是 `Infinity`；驱动只在时间不动时才会遇到，那时 dt 也是 0，提交不受影响（见 `createGlobalSelectionLoop`）。
 */
export function createFpsMeter(): FpsMeter {
  let fps = 0
  let timeUntilNextCalculation = 0
  let framesSinceLastCalculation = 0
  let timeSinceLastCalculation = 0
  return {
    get fps() {
      return fps
    },
    frame(elapsedMs) {
      if (timeUntilNextCalculation <= 0) {
        timeUntilNextCalculation += FPS_WINDOW_MS
        fps = framesSinceLastCalculation === 0 ? 0 : Math.ceil((framesSinceLastCalculation * 1000) / timeSinceLastCalculation)
        timeSinceLastCalculation = 0
        framesSinceLastCalculation = 0
      }
      framesSinceLastCalculation++
      timeUntilNextCalculation -= elapsedMs
      timeSinceLastCalculation += elapsedMs
    },
  }
}

// ---- 按住任何键 ------------------------------------------------------------------------------------------

/** 键盘事件用到的字段（`KeyboardEvent` 的子集，结构类型，单测直接造对象）。 */
export interface KeyLike {
  readonly code: string
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
}

export interface KeysDown {
  /** 有任何键按住（修饰键也算）。 */
  readonly any: boolean
  keydown(e: KeyLike): void
  keyup(e: KeyLike): void
  /** 清空（窗口失焦、标签页隐藏时调用）。 */
  clear(): void
}

/**
 * 修饰键组。标志为假时，组内的键码全部视为已松开（自愈）。键码取浏览器的 `KeyboardEvent.code`。
 * Meta 一组含 `OSLeft` / `OSRight`，部分平台与旧浏览器报的是这两个。
 */
const MODIFIER_GROUPS: readonly { readonly flag: 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'; readonly codes: readonly string[] }[] = [
  { flag: 'shiftKey', codes: ['ShiftLeft', 'ShiftRight', 'Shift'] },
  { flag: 'ctrlKey', codes: ['ControlLeft', 'ControlRight', 'Control'] },
  { flag: 'altKey', codes: ['AltLeft', 'AltRight', 'Alt'] },
  { flag: 'metaKey', codes: ['MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'Meta'] },
]

/**
 * 官方 `HasAnyButtonPressed` 的口径（`SongSelect.cs:441`）：键盘上任何键按住，修饰键也算（framework `Input/States/KeyboardState.cs:10`，`Keys` 是 `ButtonStates<Key>`）。
 * 键标识用 `code || key`。每个事件先按修饰键标志自愈，再记入或删除这个键本身；同一个键重复 keydown 是幂等的。
 * 这不替代 `SongSelect.svelte` 的 `heldKeys`：后者刻意不记修饰键（`:2436-2438,2462`），两者服务不同的判断。
 */
export function createKeysDown(): KeysDown {
  const held = new Set<string>()

  function identityOf(e: KeyLike): string {
    return e.code || e.key
  }

  function heal(e: KeyLike): void {
    for (const group of MODIFIER_GROUPS) {
      if (e[group.flag]) continue
      for (const code of group.codes) held.delete(code)
    }
  }

  return {
    get any() {
      return held.size > 0
    },
    keydown(e) {
      heal(e)
      held.add(identityOf(e))
    },
    keyup(e) {
      heal(e)
      held.delete(identityOf(e))
    },
    clear() {
      held.clear()
    },
  }
}

// ---- 点唱机回声 ------------------------------------------------------------------------------------------

export type JukeboxEchoDecision = 'ignore' | 'flush' | 'adopt'

/**
 * 点唱机换曲的回声怎么处理（设计报告 §3.4；裁定第 2 条：待决的赢，照官方）。判定顺序即优先级，命中即返回：
 *   1. 驱动中（点唱机同步 emit 的是我们自己命令它产生的回声）→ `ignore`；
 *   2. 点唱机没有曲目 → `ignore`；
 *   3. 点唱机曲目就是全局 → `ignore`（异步回声，空操作）；
 *   4. 有待决 → `flush`：先落定待决，调用方 flush 之后再判一次（对应 `ensureGlobalBeatmapValid` 的首行，`SongSelect.cs:593`）；
 *   5. 其余：用户在点唱机上换了曲目 → `adopt`，只收养进全局与轮播，不再驱动点唱机（防回环，§3.4 第 3 条）。
 */
export function decideJukeboxEcho(input: { driving: boolean; currentKey: string | null; globalKey: string | null; hasPending: boolean }): JukeboxEchoDecision {
  if (input.driving) return 'ignore'
  if (input.currentKey === null) return 'ignore'
  if (input.currentKey === input.globalKey) return 'ignore'
  if (input.hasPending) return 'flush'
  return 'adopt'
}

// ---- 行的身份 --------------------------------------------------------------------------------------------

/** `SongSelectRow` 里用到的字段（`songSelectFilter.ts:24` 的 `set` 与 `diff`，字段类型见 `storage/library.ts:17-19`、`:30-37`）。结构类型，不 import。 */
export interface RowIdentityLike {
  readonly set: { readonly id: string; readonly contentHash: string }
  readonly diff: { readonly difficultyFilename: string; readonly beatmapMd5: string }
}

/**
 * 行的身份键。须与 `SongSelect.svelte:802` 的 `selectionKey` 逐字节相同；43m-c-2 接线时那边改为调用本函数，
 * 「已等于」与全局比较共用这一份，不再写两遍。
 */
export function rowIdentityKey(row: RowIdentityLike): string {
  return JSON.stringify([row.set.id, row.set.contentHash, row.diff.difficultyFilename, row.diff.beatmapMd5])
}

// ---- 逐帧驱动 --------------------------------------------------------------------------------------------

/**
 * 帧源，即 rAF 的注入形式。`request` 的回调收到的 `time` 与 `now()` 必须是同一个时间基（浏览器里都是 `performance.now()`）。
 */
export interface FrameSource {
  request(cb: (time: number) => void): number
  cancel(handle: number): void
  now(): number
}

export interface GlobalSelectionLoop<T> {
  /** 待决目标；`null` 表示没有待决。 */
  readonly pending: T | null
  /** 喂给防抖的帧率（`createFpsMeter` 的结果）。 */
  readonly fps: number
  /** 防抖循环在跑：有待决，并且持有一个帧请求或正搭在常驻帧上、或正在处理一帧。常驻帧不算。 */
  readonly running: boolean
  /** 启动常驻帧（273）：之后每一帧都进帧率计，不管有没有待决。没有 `ambient` 时什么都不做；重复调用幂等。 */
  run(): void
  /** 入队：换目标，计时种子设为 `now()`；循环没在跑就启动。 */
  queue(target: T): void
  /** 立即执行待决，然后停。 */
  flush(): void
  /** 清空待决（不提交），取消已请求的帧，然后停。常驻帧不受影响。 */
  cancel(): void
  /** 卸载 / 挂起：等同 `cancel()`，**不** flush（裁定第 3 条），并停掉常驻帧。 */
  dispose(): void
  /** 强设全局（`SelectAndRun`，`SongSelect.cs:554-559`）：先取消待决；已等于就返回 `false`，否则提交并返回 `true`。 */
  commitNow(target: T): boolean
}

/**
 * 逐帧驱动（设计报告 §3.2 做法 ②、§3.6；裁定第 9 条）。
 *   · 种子：入队时取 `source.now()`，之后每帧累加 `time − 种子`。种子只许往后挪：rAF 的 `time` 是这一帧的开始时刻，
 *     可能早于入队时读到的 `now()`；若退回去，入队之前那一段会被算进来，提交就会提前，违背「从不提前」。
 *   · 与官方的差别（裁定第 9 条）：官方首帧把入队前的那段也算了进去，最多早一帧到点；这里最多晚一帧。
 *   · 帧源在每次启动循环时取一次，用到这一轮停下为止。
 *   · 帧率计每帧更新（273，官方 `FramedClock.ProcessFrame` 每帧都跑，`FramedClock.cs:73-84`）。做法：`ambient` 是常驻帧源，`run()` 之后每一帧都喂帧率计；
 *     防抖启动时若 `source()` 就是 `ambient`，直接搭在常驻帧上（不另请求帧），取用的是已经跑了若干窗口的帧率。此前帧率计只在防抖循环里喂，
 *     每次防抖的头几帧用的是上一轮剩下的（甚至是 0 的）帧率，截断因此与官方不同。
 *     `source()` 不是 `ambient`（测试注入帧源，要自己推帧、不许有别的帧请求出现）时，防抖走自己的帧请求与自己的帧率计，与 273 之前一致：
 *     只喂同一轮里相邻两帧的间隔，循环启动后的第一帧不喂，停下时清掉上一帧时刻，停着的那段空档不进帧率计。
 *   · 常驻帧停着（`dispose()` 之后、还没 `run()`）的空档同样不进帧率计：停下时清掉上一帧时刻。
 *   · 提交过程中可能重入（`cancel` / `dispose` / `commitNow` / `flush` / `queue`）。每次重入之后都先核对是不是还是同一轮，再决定请求还是停。
 *   · 提交（或 `keyHeld`）抛异常：防抖停下，不留「在跑却没有帧请求」的状态；常驻帧不受影响；下一次入队会重新启动。
 */
export function createGlobalSelectionLoop<T>(opts: {
  source: () => FrameSource
  /** 常驻帧源（见上）。不给就没有常驻帧，帧率计只在防抖循环里喂。 */
  ambient?: FrameSource
  keyHeld: () => boolean
  current: () => T | null
  equals: (a: T, b: T) => boolean
  commit: (target: T) => void
}): GlobalSelectionLoop<T> {
  const debounce = createSelectionDebounce<T>({ current: opts.current, equals: opts.equals, commit: opts.commit })
  /** 帧率计与「上一帧时刻」成对：时刻只用来算相邻两帧的间隔，停下时清空。 */
  interface Feed {
    readonly meter: FpsMeter
    last: number | null
  }
  const ownFeed: Feed = { meter: createFpsMeter(), last: null } // 防抖自己的帧请求用，跨轮保留
  const ambientFeed: Feed = { meter: createFpsMeter(), last: null } // 常驻帧用

  // 常驻帧
  let ambientOn = false
  let ambientHandle: number | null = null
  let ambientRun = 0 // 每次 run、dispose 换一个号；过期的回调据此跳过

  // 防抖一轮
  let frame: FrameSource | null = null // 本轮取到的帧源；null 表示循环停着
  let onAmbient = false // 本轮搭在常驻帧上，没有自己的帧请求
  let feed: Feed = ownFeed // 本轮用的帧率计
  let handle: number | null = null // 已请求、尚未触发的那一帧（只有自己的帧请求才有）
  let seed = 0 // 计时种子时刻
  let runId = 0 // 每次启动、停下都换一个号；过期的回调据此跳过

  function run(): void {
    if (opts.ambient === undefined || ambientOn) return
    ambientOn = true
    ambientFeed.last = null
    ambientRun++
    requestAmbient(opts.ambient, ambientRun)
  }

  function requestAmbient(src: FrameSource, id: number): void {
    ambientHandle = src.request((time) => onAmbientFrame(time, id))
  }

  function sleep(): void {
    if (opts.ambient !== undefined && ambientHandle !== null) opts.ambient.cancel(ambientHandle)
    ambientHandle = null
    ambientOn = false
    ambientFeed.last = null
    ambientRun++
  }

  function onAmbientFrame(time: number, id: number): void {
    if (id !== ambientRun || !ambientOn || opts.ambient === undefined) return
    ambientHandle = null
    const src = opts.ambient
    try {
      if (ambientFeed.last !== null) ambientFeed.meter.frame(time - ambientFeed.last)
      ambientFeed.last = time
      if (onAmbient && frame !== null) {
        const rid = runId
        advanceAt(time)
        // 提交里若已重入（停过，或开了新的一轮），这一帧到此为止；否则没有待决就停（常驻帧不停）。
        if (rid === runId && frame !== null && debounce.pending === null) stop()
      }
    } finally {
      // 提交抛异常：防抖已经在 `advanceAt` 里停了，常驻帧照常请求下一帧；同一帧里 dispose 过就不请求。
      if (id === ambientRun && ambientOn) requestAmbient(src, id)
    }
  }

  function start(): FrameSource {
    const src = opts.source()
    frame = src
    runId++
    if (ambientOn && src === opts.ambient) {
      onAmbient = true
      feed = ambientFeed
      handle = null
    } else {
      onAmbient = false
      feed = ownFeed
      ownFeed.last = null
      requestNext(src, runId)
    }
    return src
  }

  function requestNext(src: FrameSource, id: number): void {
    handle = src.request((time) => onFrame(time, id))
  }

  function stop(): void {
    if (frame !== null && handle !== null) frame.cancel(handle)
    handle = null
    frame = null
    onAmbient = false
    ownFeed.last = null
    runId++
  }

  /** 一帧的防抖部分（帧率计已经喂过）。抛异常时防抖停下再抛。 */
  function advanceAt(time: number): void {
    const dt = Math.max(0, time - seed)
    seed = Math.max(seed, time)
    try {
      debounce.advance({ elapsedMs: dt, fps: feed.meter.fps, keyHeld: opts.keyHeld() })
    } catch (err) {
      stop()
      throw err
    }
  }

  function onFrame(time: number, id: number): void {
    if (id !== runId || frame === null) return
    handle = null
    const src = frame
    if (ownFeed.last !== null) ownFeed.meter.frame(time - ownFeed.last)
    ownFeed.last = time
    advanceAt(time)
    // 提交里若已重入（停过，或开了新的一轮），这一帧到此为止。
    if (id !== runId || frame === null) return
    if (debounce.pending !== null) requestNext(src, id)
    else stop()
  }

  function queue(target: T): void {
    debounce.queue(target)
    const src = frame ?? start()
    seed = src.now()
  }

  function flush(): void {
    try {
      debounce.flush()
    } finally {
      // 提交里若又入队了新目标，循环继续（它仍有待决）。
      if (debounce.pending === null) stop()
    }
  }

  function cancel(): void {
    debounce.cancel()
    stop()
  }

  function commitNow(target: T): boolean {
    cancel()
    const cur = opts.current()
    if (cur !== null && opts.equals(cur, target)) return false
    opts.commit(target)
    return true
  }

  function dispose(): void {
    cancel()
    sleep()
  }

  return {
    get pending() {
      return debounce.pending
    },
    get fps() {
      return (frame !== null ? feed : ambientOn ? ambientFeed : ownFeed).meter.fps
    },
    get running() {
      return frame !== null
    },
    run,
    queue,
    flush,
    cancel,
    dispose,
    commitNow,
  }
}
