// 118：浮层动效的逐帧采样与曲线比对。
//
// 页面里一条 rAF 循环每帧读一次各目标元素的计算样式与包围盒（`performance.now()` 时间轴），输入事件在捕获阶段记处理时的 `performance.now()`（同一时间轴；事件与帧不是同一个相位，换算见 `InputEventRecord.t` 与 `helpers/framePhase.ts`）。
// Node 侧把采样与官方曲线比：已知「从哪到哪、什么缓动、名义时长」，在名义起点附近搜起点偏移、在名义时长附近搜时长，取最大误差最小的一组，
// 报告拟合出的起点（相对触发事件）、时长偏差与该组的最大误差（占总变化量的比例）。起点与时长都放开搜，是为了把「一帧的相位差」与「曲线不对」分开：
// 曲线形状对、只是晚了一帧的，误差很小、起点偏一帧；形状不对（线性、CSS ease、瞬切）的，任何偏移下误差都大。
import { expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eventOnFrameClock, eventPhaseLagMs } from './framePhase'

export interface Sample {
  readonly t: number
  readonly present: boolean
  readonly opacity: number
  readonly scale: number
  readonly rotate: number
  readonly tx: number
  readonly ty: number
  readonly width: number
  readonly height: number
  readonly top: number
  readonly rectTop: number
  readonly rectLeft: number
  readonly rectWidth: number
  readonly rectHeight: number
}

export interface InputEventRecord {
  readonly type: string
  /**
   * 帧时钟上的事件时刻 = `min(处理时的 performance.now(), 事件之后第一帧的 ts)`（200，`helpers/framePhase.ts`）：
   * 输入落在「帧开始之后、同一帧的 rAF 回调之前」时，这一帧的 `ts` 比事件早、采到的却已是事件之后的状态，直接拿 `performance.now()` 当原点会让动画起点偏出 −1 帧，
   * 按 `s.t >= 事件.t` 划帧会丢掉这一帧。拿来当动画原点、做 `s.t >= t` 的筛选都用它；原始时刻在 `rawT`。
   */
  readonly t: number
  /** 处理时的 `performance.now()`（造相位时再加 `OW_EVENT_PHASE_LAG_MS`）。 */
  readonly rawT: number
  /** 事件到达时采样器已有的帧数 = 事件之后第一条采样的下标；要按「动作之后」切采样，用 `series[name].slice(frameIndex)`。 */
  readonly frameIndex: number
  readonly key?: string
}

export interface SamplerResult {
  readonly frames: readonly number[]
  readonly series: Record<string, readonly Sample[]>
  readonly events: readonly InputEventRecord[]
}

/** 采样选项。 */
export interface SamplerOptions {
  /**
   * 在这一帧的 rAF 回调全部跑完、排版之后读，时刻仍记这一帧的 rAF 时刻。缺省 false：在 rAF 回调里读。
   * 做法：采样的 rAF 回调每帧改一个看不见的探针元素的宽，`ResizeObserver` 的回调在同一帧的「rAF 回调 → 样式与排版 → 尺寸观察 → 绘制」里
   * 排在排版之后、绘制之前（HTML「update the rendering」），读到的就是这一帧要画的值。不用 `MessageChannel` / `setTimeout`：
   * 输入之后 Chromium 会先排下一帧，排到画完之后的任务可能晚一帧才跑（本机实测：按键后第一帧的读数是第二帧的值）。
   * 在 rAF 回调里读时，读数排在页面自己同一帧的 rAF 写入之前（回调按登记先后跑，采样循环先登记），读到的是上一帧写的值：
   * 页面用 rAF 逐帧写的动画（131 的舞台 / 抽屉、135 的背景位移）整条晚一帧，遇到 60–80 ms 的卡顿帧，晚的就是那一整段，曲线拟合不出一个固定起点。
   * 画完再读，读到的就是这一帧画到屏上的值，WAAPI 驱动的元素读数不变（它按这一帧的时间轴取值）。
   */
  readonly afterFrame?: boolean
  /** 造「输入落在帧中」的相位：事件时刻记成实际到达 + 这么多毫秒。缺省取 `OW_EVENT_PHASE_LAG_MS`（没设为 0）。见 `helpers/framePhase.ts`。 */
  readonly eventPhaseLagMs?: number
}

/** 起一条采样循环：`targets` 是「名字 → 选择器」。同一页面同时只跑一条。 */
export async function startSampler(page: Page, targets: Record<string, string>, options: SamplerOptions = {}): Promise<void> {
  await page.evaluate(([targets, afterFrame, phaseLag]) => {
    type W = { __m118?: { stop: boolean; frames: number[]; series: Record<string, unknown[]>; events: unknown[] } }
    const w = window as unknown as W
    if (w.__m118) w.__m118.stop = true
    const state = { stop: false, frames: [] as number[], series: {} as Record<string, unknown[]>, events: [] as unknown[] }
    w.__m118 = state
    for (const name of Object.keys(targets)) state.series[name] = []
    // 记处理时刻的 performance.now()，不用 event.timeStamp：CDP 合成的按键事件在有的 Chromium 构建里时间戳不在同一时间轴上。
    // 同时记下这一刻已采的帧数（`frameIndex`）：事件落在帧开始之后、同一帧的 rAF 回调之前时，这一帧的 ts 比事件时刻早、采到的却已是事件之后的状态，
    // Node 侧在 `stopSampler` 里据此把事件时刻换算到帧时钟（200）。`phaseLag` 是造相位的开关（`OW_EVENT_PHASE_LAG_MS`），平时为 0。
    const onEvent = (e: Event): void => {
      state.events.push({ type: e.type, rawT: performance.now() + phaseLag, frameIndex: state.frames.length, key: e instanceof KeyboardEvent ? e.key : undefined })
    }
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup']) window.addEventListener(type, onEvent, true)
    const num = (s: string): number => {
      const v = parseFloat(s)
      return Number.isFinite(v) ? v : 0
    }
    const pair = (s: string): [number, number] => {
      if (!s || s === 'none') return [0, 0]
      const parts = s.split(' ')
      return [num(parts[0] ?? '0'), num(parts[1] ?? '0')]
    }
    let probe: HTMLDivElement | null = null
    let observer: ResizeObserver | null = null
    let pendingT: number | null = null
    let flip = false
    if (afterFrame) {
      probe = document.createElement('div')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
      document.body.append(probe)
      observer = new ResizeObserver(() => {
        if (pendingT === null) return
        const t = pendingT
        pendingT = null
        read(t)
      })
      observer.observe(probe)
    }
    const frame = (now: number): void => {
      if (state.stop) {
        for (const type of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup']) window.removeEventListener(type, onEvent, true)
        observer?.disconnect()
        probe?.remove()
        return
      }
      if (probe) {
        pendingT = now
        flip = !flip
        probe.style.width = flip ? '2px' : '1px'
      } else read(now)
      requestAnimationFrame(frame)
    }
    const read = (now: number): void => {
      state.frames.push(now)
      for (const [name, selector] of Object.entries(targets)) {
        const el = document.querySelector<HTMLElement>(selector)
        if (!el) {
          state.series[name]!.push({ t: now, present: false })
          continue
        }
        const cs = getComputedStyle(el)
        const r = el.getBoundingClientRect()
        const [tx, ty] = pair(cs.translate)
        const scale = cs.scale === 'none' ? 1 : num(cs.scale.split(' ')[0] ?? '1')
        state.series[name]!.push({
          t: now,
          present: true,
          opacity: num(cs.opacity),
          scale,
          rotate: cs.rotate === 'none' ? 0 : num(cs.rotate),
          tx,
          ty,
          width: num(cs.width),
          height: num(cs.height),
          top: num(cs.top),
          rectTop: r.top,
          rectLeft: r.left,
          rectWidth: r.width,
          rectHeight: r.height,
        })
      }
    }
    requestAnimationFrame(frame)
  }, [targets, options.afterFrame === true, options.eventPhaseLagMs ?? eventPhaseLagMs()] as const)
}

/** 最近一次采样的帧间隔中位数（毫秒）。起点的容差按它放宽：本机远程桌面会话下 rAF 是 31 ms 一帧，动画在按键后第二、三帧才开始走。 */
let lastFrameMs = 16.7
/** 最近一次采样的全部帧时刻，给 `fitCurve` 算起点前后的主线程卡顿。 */
let lastFrames: readonly number[] = []

export function currentFrameMs(): number {
  return lastFrameMs
}

/**
 * 起点允许晚到多少（毫秒）：max(60, 3 帧 + 15)。事件落在一帧里的任意位置，到下一次 rAF 最多一帧；新起的 WAAPI 动画在下一帧提交时才定起点，又一帧；
 * 拟合起点的分辨率是一个采样间隔，再一帧；15 ms 是帧间隔的抖动。本机远程桌面会话一帧 31–33 ms，远端 16.7 ms。
 */
export function startLateMs(): number {
  return Math.max(60, 3 * lastFrameMs + 15)
}

/**
 * [from, to] 里主线程卡住的时长：每个和区间相交的帧间隔超出 2 帧的部分之和。
 * 卡顿期间计时器与动画的起点都会顺延（官方的 `Scheduler.AddDelayed` 与变换起点同样按卡顿之后的时钟算），所以起点容差要加上它。
 * 远端的主菜单展开、刚进选歌页都有 150–280 ms 的长帧，改前同样有（见量帧）。
 */
export function stallMs(frames: readonly number[], from: number, to: number): number {
  let sum = 0
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]!
    const b = frames[i]!
    if (b < from || a > to) continue
    sum += Math.max(0, b - a - 2 * lastFrameMs)
  }
  return sum
}

export async function stopSampler(page: Page): Promise<SamplerResult> {
  const raw = await page.evaluate(() => {
    type W = { __m118?: { stop: boolean; frames: number[]; series: Record<string, unknown[]>; events: unknown[] } }
    const state = (window as unknown as W).__m118!
    state.stop = true
    return { frames: state.frames, series: state.series, events: state.events } as unknown as {
      frames: number[]
      series: Record<string, Sample[]>
      events: { type: string; rawT: number; frameIndex: number; key?: string }[]
    }
  })
  // 事件时刻换算到帧时钟（见 `InputEventRecord.t`）：事件落在帧中时，用事件之后第一帧的 ts。
  const result: SamplerResult = { frames: raw.frames, series: raw.series, events: raw.events.map((e) => ({ ...e, t: eventOnFrameClock(e.rawT, raw.frames[e.frameIndex]) })) }
  const p50 = frameStats(result.frames).p50
  if (p50 > 0) lastFrameMs = p50
  lastFrames = result.frames
  return result
}

export async function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

/** 采样期间的帧间隔统计。 */
export function frameStats(frames: readonly number[]): { count: number; p50: number; p95: number; max: number; over25: number } {
  const gaps: number[] = []
  for (let i = 1; i < frames.length; i++) gaps.push(frames[i]! - frames[i - 1]!)
  const sorted = [...gaps].sort((a, b) => a - b)
  const q = (p: number): number => (sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!)
  return { count: gaps.length, p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1] ?? 0, over25: gaps.filter((g) => g > 25).length }
}

export interface CurveSpec {
  /** 名义起点（页面时间轴，毫秒）：触发时刻 + 官方延迟。 */
  readonly startAt: number
  readonly durationMs: number
  readonly from: number
  readonly to: number
  readonly easing: (t: number) => number
  /** 起点搜索的半宽（毫秒），缺省 startLateMs() 加上名义起点前 250 ms 到后 300 ms 之间的卡顿（`stallMs`）。 */
  readonly startSlackMs?: number
}

export interface CurveFit {
  /** 名义时长下拟合出的起点 − 名义起点（毫秒）。 */
  readonly startOffsetMs: number
  /** 起点允许晚到的上限（毫秒）= 搜索半宽：startLateMs() + 卡顿。 */
  readonly allowedLateMs: number
  /** 名义起点附近的主线程卡顿（毫秒），见 `stallMs`。 */
  readonly stallMs: number
  /** 名义时长、拟合起点下，采样与官方曲线的最大偏差 / |to − from|。这是断言用的误差。 */
  readonly maxError: number
  /** 起点与时长都放开拟合时：时长 − 名义时长（毫秒）。只作报告：Out 系缓动的尾巴很平，时长在尾部几乎不可辨，不拿来断言。 */
  readonly durationErrorMs: number
  /** 起点与时长都放开时的最大误差。 */
  readonly freeMaxError: number
  /** 名义参数（不拟合）下的最大偏差，供参考。 */
  readonly nominalMaxError: number
  /** 参与比对的采样数（落在动画区间内的）。 */
  readonly samplesInWindow: number
  /** 原始读数：[相对名义起点的毫秒, 值]，留作证据与排查。 */
  readonly points: readonly (readonly [number, number])[]
}

function curveError(samples: readonly { t: number; v: number }[], spec: CurveSpec, start: number, duration: number): { err: number; n: number } {
  const span = Math.abs(spec.to - spec.from) || 1
  let err = 0
  let n = 0
  for (const s of samples) {
    const p = duration <= 0 ? 1 : (s.t - start) / duration
    if (p < -0.2 || p > 1.3) continue
    const clamped = Math.min(1, Math.max(0, p))
    const expected = spec.from + (spec.to - spec.from) * spec.easing(clamped)
    err = Math.max(err, Math.abs(s.v - expected) / span)
    if (p >= 0 && p <= 1) n++
  }
  return { err, n }
}

/** 拿一列 (t, v) 去比官方曲线：起点在 −30 … +startSlack 内、时长在 ±20% 内搜，取最大误差最小的一组。 */
export function fitCurve(samples: readonly { t: number; v: number }[], spec: CurveSpec): CurveFit {
  const stall = Math.round(stallMs(lastFrames, spec.startAt - 250, spec.startAt + 300))
  const slack = spec.startSlackMs ?? Math.ceil(startLateMs() + stall)
  // 往早的方向只搜到 30 ms（断言的下限是 −20）：卡顿只会让起点变晚；往早搜得太宽，平坦段采样稀疏时会拟合到一个更早、误差更小的假起点。
  const early = Math.min(slack, 30)
  // 候选起点要让动画区间里至少有 2 个采样：搜索范围放宽到卡顿那么长以后，一条短曲线（125 ms 的 FadeIn）整段放进一个长帧的空档里，
  // 区间内没有采样，误差是 0，会被当成最优——那是退化解。只有所有候选都不够 2 个采样时才退回不加这条限制（随后的采样数断言会红）。
  const better = (cand: { err: number; n: number }, cur: { err: number; n: number }): boolean =>
    cand.n >= 2 && cur.n < 2 ? true : cand.n < 2 && cur.n >= 2 ? false : cand.err < cur.err
  let fixed = { err: Infinity, start: spec.startAt, n: 0 }
  for (let dt = -early; dt <= slack; dt += 1) {
    const { err, n } = curveError(samples, spec, spec.startAt + dt, spec.durationMs)
    if (better({ err, n }, fixed)) fixed = { err, start: spec.startAt + dt, n }
  }
  let best = { err: Infinity, start: spec.startAt, duration: spec.durationMs, n: 0 }
  const dMin = Math.round(spec.durationMs * 0.8)
  const dMax = Math.round(spec.durationMs * 1.2)
  const dStep = Math.max(1, Math.round(spec.durationMs / 100))
  for (let dt = -early; dt <= slack; dt += 1) {
    for (let d = dMin; d <= dMax; d += dStep) {
      const { err, n } = curveError(samples, spec, spec.startAt + dt, d)
      if (better({ err, n }, best)) best = { err, start: spec.startAt + dt, duration: d, n }
    }
  }
  return {
    startOffsetMs: Math.round((fixed.start - spec.startAt) * 10) / 10,
    allowedLateMs: slack,
    stallMs: stall,
    maxError: Math.round(fixed.err * 1000) / 1000,
    durationErrorMs: best.duration - spec.durationMs,
    freeMaxError: Math.round(best.err * 1000) / 1000,
    nominalMaxError: Math.round(curveError(samples, spec, spec.startAt, spec.durationMs).err * 1000) / 1000,
    samplesInWindow: fixed.n,
    points: samples.map((s) => [Math.round((s.t - spec.startAt) * 10) / 10, Math.round(s.v * 1000) / 1000] as const),
  }
}

/** 从一列采样里取某个读数（只取元素在 DOM 上的帧）。 */
export function values(series: readonly Sample[], pick: (s: Sample) => number): { t: number; v: number }[] {
  return series.filter((s) => s.present).map((s) => ({ t: s.t, v: pick(s) }))
}

/** 采样里第一次满足条件的时刻（没有则 null）。 */
export function firstTime(series: readonly Sample[], pred: (s: Sample) => boolean): number | null {
  for (const s of series) if (pred(s)) return s.t
  return null
}

/** 把一次读数写进 `OW_ARTIFACT_DIR`（远端门禁拉回）与 testInfo 附件。 */
export async function saveReading(testInfo: TestInfo, name: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data, null, 1)
  await testInfo.attach(name, { body: json, contentType: 'application/json' })
  const dir = process.env.OW_ARTIFACT_DIR
  if (!dir) return
  const sub = join(dir, '118')
  mkdirSync(sub, { recursive: true })
  writeFileSync(join(sub, `${name}-r${testInfo.repeatEachIndex}.json`), json)
}

/** 118：卡片进场（卡片从自身宽度滑入 500 ms、旧卡让位 150 ms）期间包围盒在动，量版式要等托盘里的位移与透明度轨走完（加亮层 2000 ms 的淡出不影响几何，不等）。供 49u、shell-toolbar-jukebox 用。 */
export async function waitForTrayAnimations(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.getAnimations().filter((a) => {
              // 只等 118 的脚本轨（WAAPI）；卡片自己的常驻 CSS 动画（进度卡的进度条、加载圈）不算
              if (a instanceof CSSAnimation || a instanceof CSSTransition) return false
              const target = (a.effect as KeyframeEffect | null)?.target
              return target instanceof Element && target.closest('[data-testid="notification-tray"]') !== null && !target.classList.contains('initial-flash')
            }).length,
        ),
      { message: '托盘里的进场 / 让位动画走完', timeout: 5000 },
    )
    .toBe(0)
}

/** 118：确认框 PopIn（内容 0.7 → 1 750 ms OutElasticHalf、环 750 ms、图标延迟 100 再 750 ms）期间按钮在动，按包围盒按住 / 移指针的用例要等它走完。 */
export async function waitForConfirmDialogSettled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const content = document.querySelector('[data-testid="confirm-dialog-content"]')
          return content ? content.getAnimations({ subtree: true }).length : -1
        }),
      { message: '确认框 PopIn 走完' },
    )
    .toBe(0)
}

// ---- 动画声明的记录（183）--------------------------------------------------------------------------------------------------
// 短动画（工具栏 PopIn 的 `FadeIn(125)`）靠逐帧采样去拟合，在主菜单展开那段的长帧（远端 100–300 ms 一帧）里整段落在两帧之间，
// 采到的点全在曲线之外（拟合误差 0.3–1.0，产品没错）。这些动画都是 WAAPI（`overlayMotion.ts` 的 `animateProp`）：
// 起一条动画时把它的声明（时长、延迟、关键帧与缓动串）与它**真正起步的时间线时刻**（`animation.ready` 之后的 `startTime`）记下来，
// 判据读声明，不依赖有没有帧落在这 125 ms 里。

export interface RecordedAnimation {
  /** `animate()` 被调用的时刻（`performance.now()`）。 */
  readonly createdAt: number
  /** 动画起步的时间线时刻（`animation.ready` 之后的 `startTime`；延迟另算）。没等到起步为 null。 */
  readonly startTime: number | null
  readonly duration: number
  readonly delay: number
  /** 关键帧里出现过的属性名（不含 offset / easing / composite）。 */
  readonly props: readonly string[]
  readonly keyframes: readonly { offset: number | null; easing: string | null; values: Record<string, string> }[]
}

/** 此后在匹配 `selector` 的元素上起的 WAAPI 动画都被记下来。同一页面重复调用以最后一次的选择器为准。 */
export async function recordAnimations(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    type Rec = { createdAt: number; startTime: number | null; duration: number; delay: number; props: string[]; keyframes: { offset: number | null; easing: string | null; values: Record<string, string> }[] }
    const w = window as unknown as { __a118?: { selector: string; list: Rec[] } }
    if (w.__a118) {
      w.__a118.selector = sel
      return
    }
    const state = { selector: sel, list: [] as Rec[] }
    w.__a118 = state
    const original = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
      const animation = original.call(this, keyframes, options)
      if (this.matches(state.selector) && Array.isArray(keyframes)) {
        const timing = typeof options === 'number' ? { duration: options } : (options ?? {})
        const props = new Set<string>()
        const frames = keyframes.map((k) => {
          const values: Record<string, string> = {}
          for (const [name, value] of Object.entries(k)) {
            if (name === 'offset' || name === 'easing' || name === 'composite') continue
            props.add(name)
            values[name] = String(value)
          }
          return { offset: typeof k.offset === 'number' ? k.offset : null, easing: typeof k.easing === 'string' ? k.easing : null, values }
        })
        const record: Rec = { createdAt: performance.now(), startTime: null, duration: Number(timing.duration ?? 0), delay: Number(timing.delay ?? 0), props: [...props], keyframes: frames }
        state.list.push(record)
        void animation.ready.then(
          () => {
            record.startTime = animation.startTime === null ? null : Number(animation.startTime)
          },
          () => undefined,
        )
      }
      return animation
    }
  }, selector)
}

/** 读到目前为止记下的动画声明。 */
export async function readRecordedAnimations(page: Page): Promise<RecordedAnimation[]> {
  return page.evaluate(() => (window as unknown as { __a118?: { list: unknown[] } }).__a118?.list ?? []) as Promise<RecordedAnimation[]>
}

/** 解析 CSS `linear(...)` 缓动串成 [位置, 值] 点（位置缺省按等分补齐）；不是 `linear(...)` 返回 null。 */
export function parseLinearEasing(css: string): Array<readonly [number, number]> | null {
  const match = /^linear\((.*)\)$/.exec(css.trim())
  if (!match) return null
  const stops = match[1]!.split(',').map((part) => part.trim().split(/\s+/))
  const values = stops.map((tokens) => Number(tokens[0]))
  const positions: Array<number | null> = stops.map((tokens) => (tokens[1] !== undefined ? parseFloat(tokens[1]) / 100 : null))
  if (positions[0] === null) positions[0] = 0
  if (positions[positions.length - 1] === null) positions[positions.length - 1] = 1
  for (let i = 0; i < positions.length; i++) {
    if (positions[i] !== null) continue
    let j = i
    while (positions[j] === null) j++
    const a = positions[i - 1]!
    const b = positions[j]!
    for (let k = i; k < j; k++) positions[k] = a + ((b - a) * (k - i + 1)) / (j - i + 1)
  }
  return values.map((v, i) => [positions[i]!, v] as const)
}
