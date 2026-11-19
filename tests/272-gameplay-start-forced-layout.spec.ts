// 272：起播窗口里不再每帧逼强制样式与排版（复查 D-N2 的长帧主体，来源 261 范围外发现 1、2）。
//
// 两处原因（`.scratch/rebuild/issues/272-gameplay-start-forced-layout.md`）：
//   1. `Gameplay.svelte` 帧循环每帧无条件 `stageEl.getBoundingClientRect()`，可它只在恢复门里用得上（官方 `OsuResumeOverlay.cs:68-83` 的 `PopIn` 才取一次光标位置）；
//   2. `keyCounterFade.ts` 首挂时 `getAnimations()` + `getComputedStyle().opacity`（官方 `KeyCounterDisplay.cs:70-80` 从自己记着的 Alpha 起，不读）。
//
// 量法：页内把会强制样式 / 排版的读取包一层（`getBoundingClientRect`、`getAnimations`、`getComputedStyle` 及其 `opacity` / `getPropertyValue` 读），
// 记下每次调用本身的耗时与调用者元素。窗口 = 点「开始」那一刻到 `playing` 之后 400 ms。浏览器里谁先读谁付强制排版的账，所以只按归因判：
// 游玩舞台在非恢复门时的矩形读取次数、按键计数器根元素上的 getAnimations / 样式读取次数，以及这两处读取的耗时和。
// 窗口内其余被包住的读取（过渡屏 logo、共享 logo 层、三角形，属 266 / 268）只记进 annotations，不入判据：它们的账在那两张票里清。
// 量长帧要关 tracing（`tools/local/README.md`）：Playwright 的 trace 会在每个动作前后给整页拍快照，本机 56–69 ms，混进读数。
//
// 运行：node tools/local/e2e.mjs c-gpstart 42740 --gpu --trace off tests/272-gameplay-start-forced-layout.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSettings, openSettings } from './helpers/skin39c-manage'

test.use({ trace: 'off' })
test.setTimeout(180_000)

/** 这两处读取（舞台矩形、按键计数器）的耗时上限（ms）。改前远端读数 30–32 ms（key-counter 的 getAnimations 11.9 + 16.9，舞台矩形 2.6），见 `close-2026-11-14/c-gpstart.md`。 */
const OWN_FORCED_MS_MAX = 2

interface Call {
  api: string
  ms: number
  who: string
}

interface Probe {
  on: boolean
  calls: Call[]
  playState: () => string | null
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: Probe = {
      on: false,
      calls: [],
      playState: () => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
    }
    ;(window as unknown as { __ow272: Probe }).__ow272 = probe
    const label = (el: unknown): string => {
      if (!(el instanceof Element)) return '?'
      return el.getAttribute('data-testid') ?? el.className?.toString().slice(0, 40) ?? el.tagName
    }
    const wrap = <T extends object>(owner: T, key: string, api: string, who: (self: unknown) => string): void => {
      const orig = (owner as Record<string, unknown>)[key] as (...a: unknown[]) => unknown
      ;(owner as Record<string, unknown>)[key] = function (this: unknown, ...args: unknown[]): unknown {
        if (!probe.on) return orig.apply(this, args)
        const t0 = performance.now()
        const r = orig.apply(this, args)
        probe.calls.push({ api: `${api}@${probe.playState() ?? '-'}`, ms: performance.now() - t0, who: who(this) })
        return r
      }
    }
    // 端到端的旁证（只记录）：窗口内 rAF 的最大帧间隔，以及长帧（> 50 ms，Long Animation Frames）里各脚本自报的强制样式 / 排版耗时。
    const raf: number[] = []
    const loaf: { start: number; dur: number; forced: number }[] = []
    ;(window as unknown as { __ow272raf: number[]; __ow272loaf: typeof loaf }).__ow272raf = raf
    ;(window as unknown as { __ow272raf: number[]; __ow272loaf: typeof loaf }).__ow272loaf = loaf
    const tick = (t: number): void => {
      if (probe.on) raf.push(t)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as Array<PerformanceEntry & { scripts?: Array<{ forcedStyleAndLayoutDuration?: number }> }>) {
          if (!probe.on) continue
          loaf.push({ start: e.startTime, dur: e.duration, forced: (e.scripts ?? []).reduce((s, x) => s + (x.forcedStyleAndLayoutDuration ?? 0), 0) })
        }
      }).observe({ type: 'long-animation-frame', buffered: false })
    } catch {
      // 浏览器不支持 LoAF：不记
    }
    wrap(Element.prototype, 'getBoundingClientRect', 'rect', label)
    wrap(Element.prototype, 'getAnimations', 'getAnimations', label)
    // 应用级光标层每帧的命中检测（`cursorDisplay.resolveHoveredProvider`）：也是一次同步布局读取。只记录，看强制排版的账有没有只是换了个付的人。
    wrap(Document.prototype, 'elementFromPoint', 'elementFromPoint', () => 'document')
    // `getComputedStyle(node).opacity` 的真正代价在属性读取上：包住 CSSStyleDeclaration 的读取，调用者记成 `computed`。
    const desc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'opacity')
    if (desc?.get) {
      const get = desc.get
      Object.defineProperty(CSSStyleDeclaration.prototype, 'opacity', {
        ...desc,
        get(this: CSSStyleDeclaration) {
          if (!probe.on) return get.call(this)
          const t0 = performance.now()
          const v = get.call(this)
          probe.calls.push({ api: `opacityRead@${probe.playState() ?? '-'}`, ms: performance.now() - t0, who: 'computed' })
          return v
        },
      })
    }
  })
}

test('272：起播窗口内强制样式与排版的总耗时有上限；舞台矩形只在恢复门读；按键计数器首挂不读计算样式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installProbe(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-key-counter-toggle').check()
  await closeSettings(page)
  await importMap25e(page, mapOsz25e({ mode: 0, setId: 827201, objects: [2000, 3000, 4000].map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 8000 }))
  await page.waitForTimeout(500)

  await page.evaluate(() => {
    const p = (window as unknown as { __ow272: Probe }).__ow272
    p.calls = []
    p.on = true
  })
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400)
  const calls = await page.evaluate(() => {
    const p = (window as unknown as { __ow272: Probe }).__ow272
    p.on = false
    return p.calls
  })

  const side = await page.evaluate(() => {
    const w = window as unknown as { __ow272raf: number[]; __ow272loaf: { start: number; dur: number; forced: number }[] }
    const gaps = w.__ow272raf.slice(1).map((t, i) => t - w.__ow272raf[i]!)
    return { maxGap: Math.max(0, ...gaps), frames: w.__ow272raf.length, loaf: w.__ow272loaf }
  })
  test.info().annotations.push({
    type: '272-frames',
    description: JSON.stringify({
      maxGapMs: Math.round(side.maxGap * 10) / 10,
      frames: side.frames,
      longFrames: side.loaf.map((l) => ({ dur: Math.round(l.dur), forced: Math.round(l.forced * 10) / 10 })),
    }),
  })
  const total = calls.reduce((s, c) => s + c.ms, 0)
  const byKey = new Map<string, { n: number; ms: number }>()
  for (const c of calls) {
    const k = `${c.api} ${c.who}`
    const e = byKey.get(k) ?? { n: 0, ms: 0 }
    e.n++
    e.ms += c.ms
    byKey.set(k, e)
  }
  const summary = [...byKey].map(([k, v]) => `${k} ×${v.n} ${v.ms.toFixed(1)}ms`).sort()
  test.info().annotations.push({ type: '272-total-ms', description: total.toFixed(1) })
  test.info().annotations.push({ type: '272-by-caller', description: summary.join(' | ').slice(0, 3000) })

  const stageRectOutsideGate = calls.filter((c) => c.api.startsWith('rect@') && !c.api.endsWith('@resumeGate') && c.who === 'playfield-stage')
  const counterReads = calls.filter((c) => c.who === 'key-counter' || (c.api.startsWith('opacityRead@') && c.who === 'computed'))
  expect(stageRectOutsideGate.length, `舞台矩形在非恢复门时被读了 ${stageRectOutsideGate.length} 次：${summary.join(' | ')}`).toBe(0)
  expect(counterReads.length, `按键计数器首挂读了计算样式 ${counterReads.length} 次：${summary.join(' | ')}`).toBe(0)
  const ownMs = [...stageRectOutsideGate, ...counterReads].reduce((s, c) => s + c.ms, 0)
  expect(ownMs, `这两处读取的耗时 ${ownMs.toFixed(1)} ms（窗口内全部被包住的读取共 ${total.toFixed(1)} ms）：${summary.join(' | ')}`).toBeLessThanOrEqual(OWN_FORCED_MS_MAX)
  expect(errors).toEqual([])
})
