// 页面主线程长任务的取证探针（65 号票 d、e）：`PerformanceObserver` 记 `longtask`（≥ 50 ms，只有起点与时长）与 `long-animation-frame`（≥ 50 ms 的渲染帧，带脚本归因：谁的哪个函数占了多久）。
// 用法：`await page.addInitScript(installLongTaskProbe)`（要在页面导航之前装），用例末尾 `await readLongTasks(page)`；起点都是页面 `performance.now()` 的时刻。
// 探针只记账，不改页面行为；读取带超时，页面主线程卡死时返回 null 而不是把用例再拖住。

export interface LongTaskRecord {
  /** `longtask` 或 `loaf`（long-animation-frame）。 */
  readonly kind: 'longtask' | 'loaf'
  readonly start: number
  readonly dur: number
  /** 只有 `loaf`：这一帧里占时间的脚本（来源、函数、触发方式与各自耗时，ms）。 */
  readonly scripts?: ReadonlyArray<{ readonly url: string; readonly fn: string; readonly invoker: string; readonly dur: number }>
}

/** 会被序列化进浏览器，不能引用外部标识符。 */
export function installLongTaskProbe(): void {
  const records: unknown[] = []
  ;(window as unknown as { __owLongTasks: unknown[] }).__owLongTasks = records
  const observe = (type: string, onEntry: (e: PerformanceEntry) => void): void => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({ type, buffered: true })
    } catch {
      // 这个浏览器不报这一种：记录里就没有这一类
    }
  }
  // 每条记录同时 `console.log` 一行（前缀 `__owlt__`）：主线程卡死时页内数组读不出来，但卡完之后观察者回调照样会发出这一行，
  // Node 侧 `watchLongTasks` 监听控制台，随到随记进 annotation，trace 里也留着。
  const emit = (record: unknown): void => {
    records.push(record)
    console.log('__owlt__' + JSON.stringify(record))
  }
  observe('longtask', (e) => emit({ kind: 'longtask', start: Math.round(e.startTime), dur: Math.round(e.duration) }))
  observe('long-animation-frame', (e) => {
    const scripts = ((e as unknown as { scripts?: Array<{ sourceURL: string; sourceFunctionName: string; invoker: string; duration: number }> }).scripts ?? []).map((s) => ({
      url: s.sourceURL,
      fn: s.sourceFunctionName,
      invoker: s.invoker,
      dur: Math.round(s.duration),
    }))
    emit({ kind: 'loaf', start: Math.round(e.startTime), dur: Math.round(e.duration), scripts })
  })
  // 主线程心跳（10 ms 计时器）与可见性变化：rAF 停摆却没有长任务时，靠它们分辨「主线程在跑、帧没来」（合成器 / GPU 一侧，或页面被判为不可见）与「主线程被占住」。
  const w = window as unknown as { __owBeats: number[]; __owVisibility: { at: number; state: string }[] }
  w.__owBeats = []
  w.__owVisibility = [{ at: 0, state: document.visibilityState }]
  setInterval(() => w.__owBeats.push(Math.round(performance.now())), 10)
  document.addEventListener('visibilitychange', () => w.__owVisibility.push({ at: Math.round(performance.now()), state: document.visibilityState }))
}

export interface PageStalls {
  /** 窗口内相邻两次 10 ms 心跳的最大间隔（ms）与它出现的时刻；窗口内没有心跳时为 null。 */
  readonly timerMaxGapMs: number | null
  readonly timerMaxGapAt: number | null
  readonly timerBeats: number
  /** 页面可见性变化记录（含初始状态，`at` 为 0）。 */
  readonly visibility: ReadonlyArray<{ readonly at: number; readonly state: string }>
}

/** 取 `[fromMs, toMs]`（页面 `performance.now()`）内的心跳间隔与可见性记录；页面卡住读不到时返回 null。 */
export async function readPageStalls(page: import('@playwright/test').Page, fromMs: number, toMs: number, timeoutMs = 5000): Promise<PageStalls | null> {
  const read = page
    .evaluate(
      ([from, to]) => {
        const w = window as unknown as { __owBeats?: number[]; __owVisibility?: { at: number; state: string }[] }
        const beats = (w.__owBeats ?? []).filter((t) => t >= from && t <= to)
        let maxGap = -1
        let at = 0
        for (let i = 1; i < beats.length; i++) {
          const gap = beats[i]! - beats[i - 1]!
          if (gap > maxGap) {
            maxGap = gap
            at = beats[i - 1]!
          }
        }
        return { timerMaxGapMs: maxGap < 0 ? null : maxGap, timerMaxGapAt: maxGap < 0 ? null : at, timerBeats: beats.length, visibility: w.__owVisibility ?? [] }
      },
      [fromMs, toMs] as const,
    )
    .catch(() => null)
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))
  return Promise.race([read, timeout])
}

/**
 * 监听页面控制台里探针发出的长任务行，随到随写进 `info.annotations`（类型 `longtask` / `loaf`，描述是起点、时长与（loaf 的）占时 ≥ 20 ms 的脚本）。
 * 只记时长不小于 `minMs` 的；页面主线程卡死时，卡完之后的这几行照样会到，这时用例可能已经超时，所以不在用例末尾才汇总。
 */
export function watchLongTasks(page: import('@playwright/test').Page, info: import('@playwright/test').TestInfo, minMs = 100): void {
  page.on('console', (m) => {
    const text = m.text()
    if (!text.startsWith('__owlt__')) return
    const r = JSON.parse(text.slice('__owlt__'.length)) as LongTaskRecord
    if (r.dur < minMs) return
    const scripts = (r.scripts ?? []).filter((s) => s.dur >= 20).map((s) => `${s.dur}ms ${s.fn || s.invoker} ${s.url.slice(-70)}`)
    info.annotations.push({ type: r.kind, description: `start=${r.start} dur=${r.dur}${scripts.length > 0 ? ` scripts=${JSON.stringify(scripts)}` : ''}` })
  })
}

/** 取记录；页面卡住读不到（超过 `timeoutMs`）时返回 null。 */
export async function readLongTasks(page: import('@playwright/test').Page, timeoutMs = 5000): Promise<LongTaskRecord[] | null> {
  const read = page.evaluate(() => (window as unknown as { __owLongTasks?: LongTaskRecord[] }).__owLongTasks ?? []).catch(() => null)
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))
  return Promise.race([read, timeout])
}
