// GPU 程序编译的 trace 读数（260 的读法抽出来，270 / 288 加了磁盘缓存未命中与 LoAF 对齐）。
//
// 每个 Skia 程序第一次用到时，GPU 进程主线程同步编一次（`shader_compile`，`disabled-by-default-skia.shaders`），编译期间合成停住。
// 无痕浏览器（e2e 的默认）没有程序磁盘缓存：`shader_compile` 就是真编译。持久 profile（`launchPersistentContext`）命中磁盘缓存时同样发 `shader_compile`，
// 但只花几毫秒；真编译要看同一时刻有没有 `cache_miss` / `driver_link_program`（260 普通 profile 读数：第二次打开 `shader_compile` 95–99 个，`cache_miss` 0–1 个）。
// 所以量持久 profile 时加 `CACHE_CATEGORIES`，数 `misses`。
import type { Page } from '@playwright/test'

export interface TraceEvent {
  name: string
  ph: string
  ts: number
  dur?: number
  pid: number
  tid: number
  cat?: string
  args?: { name?: string }
}

/** 数编译所需的最少类别：页内 `performance.mark` 与 Skia 的程序编译。 */
export const COMPILE_CATEGORIES: readonly string[] = ['blink.user_timing', 'disabled-by-default-skia.shaders']
/** 再加 GPU 程序磁盘缓存的事件（`cache_miss`、`driver_link_program`、`GpuPersistentCache::*`），持久 profile 用。 */
export const CACHE_CATEGORIES: readonly string[] = [...COMPILE_CATEGORIES, 'gpu', 'disabled-by-default-gpu.service']

/** 253 设置抽屉的空闲期光栅预编副本（`drawerAnimator.ts` 的 `prewarmDrawerRaster`）的起止标记名，与 260 同名。 */
export const DRAWER_GHOST_MARKS = { start: 'ow260-drawer-ghost-start', end: 'ow260-drawer-ghost-end' } as const

/**
 * 页内打点：253 抽屉副本的起止（抽屉行内写 `opacity: 0.001` 的那一段）。那段是 253 有意摊在主菜单空闲期的编译，落进哪个窗看空闲回调的时机，
 * 读数时从各窗扣掉（`compilesIn` 的 `ghost`）。
 */
export async function installDrawerGhostMarks(page: Page): Promise<void> {
  await page.addInitScript((names) => {
    let ghost: 'none' | 'on' | 'off' = 'none'
    new MutationObserver(() => {
      const drawer = document.querySelector<HTMLElement>('.settings-overlay')
      const on = !!drawer && drawer.style.opacity === '0.001'
      if (ghost === 'none' && on) {
        ghost = 'on'
        performance.mark(names.start)
      } else if (ghost === 'on' && !on) {
        ghost = 'off'
        performance.mark(names.end)
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] })
  }, DRAWER_GHOST_MARKS)
}

export function parseTrace(input: Buffer | TraceEvent[]): TraceEvent[] {
  if (Array.isArray(input)) return input
  const parsed = JSON.parse(input.toString('utf8')) as { traceEvents?: TraceEvent[] } | TraceEvent[]
  return Array.isArray(parsed) ? parsed : (parsed.traceEvents ?? [])
}

export interface GpuTrace {
  /** 页内标记名 → trace 时钟（µs），同名取第一个。 */
  marks: Map<string, number>
  /** GPU 进程的 `shader_compile`（完整事件）。 */
  compiles: TraceEvent[]
  /** GPU 进程的 `cache_miss`（只有录了 `CACHE_CATEGORIES` 才有）。 */
  misses: TraceEvent[]
  /** GPU 进程里各事件名的个数（只数编译与缓存相关的），整段 trace。 */
  totals: Record<string, number>
  /** 抽屉副本区间（µs）；没看到副本时两端都是 Infinity，看到开头没看到结尾时结尾是 Infinity。 */
  ghost: [number, number]
}

const CACHE_EVENT = /shader_compile|cache_miss|driver_link_program|GpuPersistentCache::/

export function readGpuTrace(events: TraceEvent[]): GpuTrace {
  const gpuPids = new Set(events.filter((e) => e.ph === 'M' && e.name === 'process_name' && /GPU/i.test(e.args?.name ?? '')).map((e) => e.pid))
  const onGpu = events.filter((e) => gpuPids.has(e.pid))
  const compiles = onGpu.filter((e) => e.name === 'shader_compile' && e.ph === 'X')
  const misses = onGpu.filter((e) => e.name === 'cache_miss')
  const totals: Record<string, number> = {}
  for (const e of onGpu) if (CACHE_EVENT.test(e.name) && e.ph !== 'E') totals[e.name] = (totals[e.name] ?? 0) + 1
  const marks = new Map<string, number>()
  for (const e of events) if ((e.cat ?? '').includes('blink.user_timing') && !marks.has(e.name)) marks.set(e.name, e.ts)
  const ghost: [number, number] = [marks.get(DRAWER_GHOST_MARKS.start) ?? Infinity, marks.get(DRAWER_GHOST_MARKS.end) ?? Infinity]
  return { marks, compiles, misses, totals, ghost }
}

/** 一次编译：相对窗起点的毫秒、编译耗时（ms，一位小数）、编译期间有没有磁盘缓存未命中。 */
export interface Compile {
  at: number
  ms: number
  miss: boolean
}

/**
 * `[from, to)`（trace 时钟 µs）里的编译。`ghost`：`exclude`（默认）扣掉抽屉副本期间的，`only` 只要副本期间的。
 * `miss`：编译事件的时间段里有一个 `cache_miss`（没录缓存类别时恒为 false）。
 */
export function compilesIn(t: GpuTrace, from: number, to: number, ghost: 'exclude' | 'only' = 'exclude'): Compile[] {
  const inGhost = (ts: number): boolean => ts >= t.ghost[0] && ts < t.ghost[1]
  return t.compiles
    .filter((c) => c.ts >= from && c.ts < to && inGhost(c.ts) === (ghost === 'only'))
    .map((c) => {
      const end = c.ts + (c.dur ?? 0)
      return { at: Math.round((c.ts - from) / 1000), ms: Math.round((c.dur ?? 0) / 100) / 10, miss: t.misses.some((m) => m.pid === c.pid && m.ts >= c.ts && m.ts <= end) }
    })
}

/** 一个窗的摘要：个数、合计毫秒、其中磁盘缓存未命中的个数与毫秒。 */
export function summarize(cs: Compile[]): { n: number; ms: number; miss: number; missMs: number } {
  const ms = (xs: Compile[]): number => Math.round(xs.reduce((s, c) => s + c.ms, 0))
  const missed = cs.filter((c) => c.miss)
  return { n: cs.length, ms: ms(cs), miss: missed.length, missMs: ms(missed) }
}
