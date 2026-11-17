// 170：逐帧数「布局算了几遍」。Chromium 的 trace（`devtools.timeline`）里每次布局是一条 `Layout` 事件，每次样式重算是一条 `UpdateLayoutTree`，
// 每帧的开头是主线程上的 `BeginMainThreadFrame`。按它们切帧，数每帧里的 `Layout`：稳态每帧最多一次（帧末的渲染更新里做）；
// 一帧里出现第二次，就是有人在脚本里读几何 / 计算样式、把前面写脏的布局提前算了一遍，后面又有写入把它再弄脏（先写后读，或者读之前已被 JS 之外的东西弄脏）。
//
// 用法：`startFrameTrace(browser, page)` → 页面里在要量的那一刻 `performance.mark('ow-window')` → `stopFrameTrace(browser)`，
// 返回窗口起点（那条 mark）之后 `windowMs` 内逐帧的布局次数、样式重算次数与「脚本 + 布局」合计耗时。

import type { Browser, Page } from '@playwright/test'

interface TraceEvent {
  readonly name: string
  readonly ph: string
  readonly ts: number
  readonly dur?: number
  readonly tid: number
  readonly pid: number
  readonly args?: { readonly data?: { readonly frame?: string }; readonly beginData?: { readonly frame?: string } }
}

export interface TracedFrame {
  /** 相对窗口起点（ms）。 */
  readonly atMs: number
  readonly layouts: number
  readonly styleRecalcs: number
  /** 这一帧里 rAF 回调、样式重算、布局的并集耗时（ms；嵌套的只算一次）。 */
  readonly workMs: number
}

export interface FrameTraceSummary {
  readonly frames: readonly TracedFrame[]
  readonly maxLayoutsPerFrame: number
  /** 一帧里布局超过一遍的帧数 / 总帧数。 */
  readonly framesOverOne: number
  readonly frameCount: number
  readonly totalLayouts: number
  readonly totalWorkMs: number
  readonly maxWorkMs: number
}

/** `BeginMainThreadFrame` 在 `...timeline.frame` 这个类别里：少了它切不出帧（读数是 0 帧）。 */
const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing']

export async function startFrameTrace(browser: Browser, page: Page): Promise<void> {
  await browser.startTracing(page, { categories: CATEGORIES })
}

/** 在页面里装一个观察器：工具栏的 `data-shown` 变 `true` 的那一刻打 `performance.mark('ow-window')`（样式重算之前，同一个任务里）。 */
export async function markWhenToolbarShown(page: Page): Promise<void> {
  await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="toolbar"]')
    if (!bar) throw new Error('工具栏不在 DOM 里')
    const obs = new MutationObserver(() => {
      if (bar.getAttribute('data-shown') === 'true') {
        performance.mark('ow-window')
        obs.disconnect()
      }
    })
    obs.observe(bar, { attributes: true, attributeFilter: ['data-shown'] })
  })
}

export async function stopFrameTrace(browser: Browser, windowMs: number, markName = 'ow-window'): Promise<FrameTraceSummary> {
  const buffer = await browser.stopTracing()
  return summarizeFrameTrace((JSON.parse(buffer.toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents, windowMs, markName)
}

/** 纯函数，便于对着存下来的 trace 复算。 */
export function summarizeFrameTrace(events: readonly TraceEvent[], windowMs: number, markName: string): FrameTraceSummary {
  const mark = events.find((e) => e.name === markName)
  if (!mark) throw new Error(`trace 里没有 ${markName}`)
  const t0 = mark.ts
  const t1 = t0 + windowMs * 1000
  // 主线程：BeginMainThreadFrame 所在的线程。
  const mainTid = events.find((e) => e.name === 'BeginMainThreadFrame' && e.pid === mark.pid)?.tid ?? mark.tid
  const main = events.filter((e) => e.tid === mainTid && e.pid === mark.pid)
  // 191：只数页面自己的文档。主线程上还会出现别的文档的布局：Chrome 在页面加载一段时间之后下载 favicon，渲染进程为它建一个 512×512 的 SVG 图像文档，
  // 在窗口里固定多出 2 次 `Layout`（根节点 `#document`、7 个对象，前面紧跟 `ResourceSendRequest favicon.svg`），与页面的样式、布局无关。
  // 页面文档 = 窗口里第一个 rAF 回调（`FireAnimationFrame`）所在的文档：图像文档不跑 rAF。
  const pageDoc = main.find((e) => e.name === 'FireAnimationFrame' && e.ts >= t0)?.args?.data?.frame
  const ofPage = (e: TraceEvent): boolean => pageDoc === undefined || (e.args?.beginData?.frame ?? pageDoc) === pageDoc
  const begins = main.filter((e) => e.name === 'BeginMainThreadFrame').map((e) => e.ts).sort((a, b) => a - b)
  const frames: TracedFrame[] = []
  for (let i = 0; i < begins.length; i++) {
    const start = begins[i]!
    const end = begins[i + 1] ?? Number.POSITIVE_INFINITY
    // 整帧都在窗口里的才算；窗口起点所在的那一帧（含打 mark 的任务）也算进来：mark 在 timer 任务里，下一个 BeginMainThreadFrame 才是出现之后的第一帧。
    if (start < t0 || end > t1) continue
    const inFrame = main.filter((e) => e.ph === 'X' && e.ts >= start && e.ts < end)
    const layouts = inFrame.filter((e) => e.name === 'Layout' && ofPage(e)).length
    const styleRecalcs = inFrame.filter((e) => e.name === 'UpdateLayoutTree' && ofPage(e)).length
    const spans = inFrame.filter((e) => e.name === 'FireAnimationFrame' || ((e.name === 'Layout' || e.name === 'UpdateLayoutTree') && ofPage(e))).map((e) => [e.ts, e.ts + (e.dur ?? 0)] as const).sort((a, b) => a[0] - b[0])
    let work = 0
    let cursor = -Infinity
    for (const [s, e] of spans) {
      const from = Math.max(s, cursor)
      if (e > from) work += e - from
      cursor = Math.max(cursor, e)
    }
    frames.push({ atMs: Math.round((start - t0) / 100) / 10, layouts, styleRecalcs, workMs: Math.round(work / 10) / 100 })
  }
  const totalWorkMs = frames.reduce((s, f) => s + f.workMs, 0)
  return {
    frames,
    maxLayoutsPerFrame: frames.reduce((m, f) => Math.max(m, f.layouts), 0),
    framesOverOne: frames.filter((f) => f.layouts > 1).length,
    frameCount: frames.length,
    totalLayouts: frames.reduce((s, f) => s + f.layouts, 0),
    totalWorkMs: Math.round(totalWorkMs * 100) / 100,
    maxWorkMs: frames.reduce((m, f) => Math.max(m, f.workMs), 0),
  }
}
