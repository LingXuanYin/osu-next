// 119（A-13）：片头节奏照官方 IntroTriangles（`osu.Game/Screens/Menu/IntroTriangles.cs:185-260`，pinned-b11b274d）。
//
// 三件事，各自用能抓到真问题的判据：
//   1. 真实时钟下页内 rAF 逐帧采样：把页面渲染出的欢迎字距、图标行间距与缩放、外层缩放、lazer logo 缩放与描画进度、
//      故障三角层的像素，逐帧对回 `introFrameAt(elapsed)` 的模型值（模型本身由 `introTimeline.test.mts` 对官方公式逐点核）；
//      再核「到点」与「瞬切」：三角层 1060 ms 第一帧就是满亮度（不是 100 ms 淡入）、1450 ms 当帧消失；图标行 1450/1650/1850 瞬切；
//      lazer logo 出现时已是 1.44 倍（不从小放大）、收尾缩到 0.4 附近；整段从起到终约 3000 ms。帧间隔统计写进采样 JSON。
//   2. 假时钟逐帧推进，在固定时刻做元件级截图（DPR 2，视口 1280×720）；同时断言图标行没有出界、收尾 logo 环外径与主菜单球径（200）对得上。
// 采样 JSON 与截图写进环境变量 OW_ARTIFACT_DIR（缺省 `.tmp/c-ux-intro-art`），远端 队列 跑完会拉回。
import fs from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { introFrameAt } from '../src/screens/menu/introTimeline.ts'
import { initialScreenUnitFor } from './helpers/screenUnit117'
import { frameStallMs } from './helpers/frameStall'

const OUT_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-ux-intro-art'
fs.mkdirSync(OUT_DIR, { recursive: true })

interface Sample {
  t: number
  el: number
  welcomeText: string | null
  spacing: number | null
  /** 125：欢迎字号与图标槽宽（px），按屏幕单位 u 换算回单位核。 */
  fontSize: number | null
  slotWidth: number | null
  gap: number | null
  innerScale: number | null
  outerScale: number | null
  logoScale: number | null
  logoProgress: number | null
  trianglesVisible: boolean
  /** 故障层画布上最亮像素的通道值与点亮像素数（126 起画布只盖官方容器与三角的出界余量，整张读）。 */
  litMax: number
  litCount: number
}

/**
 * 279：采样器在 `goto` **之前**装进页面（`addInitScript`），页面里一出现 `intro-screen` 就逐帧采，到它消失为止，结果放在 `window.__owIntroSamples`。
 * 此前是 `goto` 返回、`intro-screen` 可见之后才 `evaluate` 起采：远端 `goto` 偶发在片头已经走了 1 s 多之后才返回（长任务堵着 `load`），
 * 采样从那一刻才开始，欢迎文字（0–1450 ms）只剩几帧甚至没有（读到首帧 `el` = 1133 / 1333 / 1466 ms，欢迎字距帧数 18 / 7 / 0），判据红，产品没有错。
 * 现在采样从片头的第一帧起，与 Playwright 的往返无关；判据本身一字不改。
 *
 * `stallMs` > 0（`OW_FRAME_STALL_MS`，见 helpers/frameStall.ts）：在每个「到点出现」的时刻（1060 / 1450 / 2080 ms）之前最后一帧里占住主线程一次，
 * 让阈值之后的第一帧本身就是长帧——读数比阈值晚 `stallMs`，产品并没有晚出现。
 */
async function installIntroSampler(page: Page, stallMs = 0): Promise<void> {
  await page.addInitScript((stall) => {
    const samples: Sample[] = []
    const state = { samples, done: false, firstSeenAt: null as number | null, longTasks: [] as number[][] }
    // 主线程长任务（开始时刻、时长，页内毫秒）：采样里读到的大间隔要对得上它，才说得清是页面卡住了而不是采样漏了。
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) state.longTasks.push([Math.round(e.startTime), Math.round(e.duration)])
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      /* 不支持 longtask 的浏览器：不记 */
    }
    ;(window as unknown as { __owIntroSamples: typeof state }).__owIntroSamples = state
    const stalled = new Set<number>()
    const scaleOf = (el: Element | null): number | null => {
      if (!el) return null
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
      return m.a
    }
    const step = (): void => {
      const stage = document.querySelector('[data-testid="intro-screen"]')
      if (!stage) {
        // 片头还没挂上就继续等；挂上之后又消失 = 采完。
        if (state.firstSeenAt !== null) {
          state.done = true
          return
        }
        requestAnimationFrame(step)
        return
      }
      if (state.firstSeenAt === null) state.firstSeenAt = performance.now()
      const welcome = document.querySelector('[data-testid="intro-welcome-text"]')
      const flow = document.querySelector('[data-testid="intro-rulesets"]')
      const outer = document.querySelector('[data-testid="intro-rulesets-outer"]')
      const logo = document.querySelector('[data-testid="intro-lazer-logo"]')
      const tri = document.querySelector('[data-testid="intro-triangles"]') as HTMLCanvasElement | null
      let litMax = 0
      let litCount = 0
      if (tri && tri.width > 0) {
        const ctx = tri.getContext('2d', { willReadFrequently: true })
        const d = ctx!.getImageData(0, 0, tri.width, tri.height).data
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3]!
          if (a > 0) {
            litCount++
            const m = Math.max(d[i]!, d[i + 1]!, d[i + 2]!) * (a / 255)
            if (m > litMax) litMax = m
          }
        }
      }
      samples.push({
        t: performance.now(),
        el: Number(stage.getAttribute('data-elapsed')),
        welcomeText: welcome ? (welcome.textContent ?? '') : null,
        spacing: welcome ? parseFloat(getComputedStyle(welcome).letterSpacing) : null,
        fontSize: welcome ? parseFloat(getComputedStyle(welcome).fontSize) : null,
        slotWidth: flow?.firstElementChild ? parseFloat(getComputedStyle(flow.firstElementChild).width) : null,
        gap: flow ? parseFloat(getComputedStyle(flow).columnGap) : null,
        innerScale: scaleOf(flow),
        outerScale: scaleOf(outer),
        logoScale: scaleOf(logo),
        logoProgress: logo ? Number(logo.getAttribute('data-progress')) : null,
        trianglesVisible: tri?.getAttribute('data-visible') === 'true',
        litMax,
        litCount,
      })
      if (stall > 0) {
        const el = samples[samples.length - 1]!.el
        for (const at of [1060, 1450, 2080]) {
          if (stalled.has(at) || el < at - 45 || el >= at) continue
          stalled.add(at)
          const end = performance.now() + stall
          while (performance.now() < end) {
            /* 占住主线程 */
          }
        }
      }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, stallMs)
}

/** 等采样器采完（`intro-screen` 消失），取回逐帧样本与片头第一帧的页内时刻。 */
async function collectIntroSamples(page: Page): Promise<{ samples: Sample[]; firstSeenAt: number | null; longTasks: number[][] }> {
  await page.waitForFunction(() => (window as unknown as { __owIntroSamples?: { done: boolean } }).__owIntroSamples?.done === true, null, { timeout: 30_000 })
  return page.evaluate(() => {
    const s = (window as unknown as { __owIntroSamples: { samples: Sample[]; firstSeenAt: number | null; longTasks: number[][] } }).__owIntroSamples
    return { samples: s.samples, firstSeenAt: s.firstSeenAt, longTasks: s.longTasks }
  })
}

function stats(samples: Sample[]) {
  const dts = samples.slice(1).map((s, i) => s.t - samples[i]!.t)
  const sorted = [...dts].sort((a, b) => a - b)
  const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0
  return { frames: samples.length, p50: q(0.5), p95: q(0.95), max: sorted[sorted.length - 1] ?? 0, over25: dts.filter((d) => d > 25).length }
}

/**
 * 某一项「到点就出现」的第一帧：它前一帧的时间轴读数。出现得对 ⇔ 前一帧还在阈值之前（出现的那一帧就是越过阈值之后的第一帧）。
 * 不写成「出现帧的读数 < 阈值 + 帧间隔」：那要求越过阈值之后的第一帧不能是长帧（远端偶发长帧时，
 * 越过阈值那一帧本身读数就超出一个帧间隔，产品并没有晚出现）。
 */
function elapsedBefore(samples: readonly Sample[], appeared: Sample): number {
  const i = samples.indexOf(appeared)
  return i > 0 ? samples[i - 1]!.el : Number.NEGATIVE_INFINITY
}

/**
 * 真实时钟逐帧采样的全部判据。`lateStartMs` > 0：在 `goto` 与「片头可见」之后再等这么久才去读采样（279：远端 `goto` 偶发在片头已经走了 1 s 多之后才返回，
 * 采样若从这时才开始，欢迎文字那一段早就没了，红在「欢迎字距帧数 > 10」「字距随时间变大」上；产品的片头并没有错）。读采样的时刻晚不该影响采到什么。
 */
async function introRhythmCase(page: Page, lateStartMs: number): Promise<void> {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await installIntroSampler(page, frameStallMs())
  await page.goto('/')
  const gotoDoneAtMs = await page.evaluate(() => performance.now())
  await expect(page.getByTestId('intro-screen')).toBeVisible()
  if (lateStartMs > 0) await page.waitForTimeout(lateStartMs)
  const { samples, firstSeenAt, longTasks } = await collectIntroSamples(page)
  const st = stats(samples)
  // `goto` 返回的页内时刻与片头第一帧的页内时刻：前者晚于后者很多 = 这次远端 `goto` 返回得晚（旧写法从前者才开始采）。
  const timing = { gotoDoneAtMs, introFirstSeenAtMs: firstSeenAt, gotoLateByMs: firstSeenAt === null ? null : gotoDoneAtMs - firstSeenAt, firstSampleEl: samples[0]?.el ?? null, longTasks: longTasks.filter(([at]) => at >= (firstSeenAt ?? 0) - 100 && at <= (firstSeenAt ?? 0) + 3200) }
  fs.writeFileSync(path.join(OUT_DIR, '119-intro-samples.json'), JSON.stringify({ stats: st, timing, samples }, null, 1))
  // 每次运行另存一份（×N 复跑时上面那份只剩最后一次）：失败的那几次要回头看首帧的时间轴读数与帧间隔。
  fs.writeFileSync(path.join(OUT_DIR, `119-intro-samples-late${lateStartMs}-r${test.info().repeatEachIndex}.json`), JSON.stringify({ stats: st, timing, samples }))
  test.info().annotations.push({ type: 'frame-stats', description: JSON.stringify(st) })
  test.info().annotations.push({ type: 'goto-timing', description: JSON.stringify(timing) })
  const frameMs = Math.max(34, st.p95 * 1.5)
  // 125：片头在官方 ScalingContainer 里，长度都是屏幕单位。131：片头期间工具栏收起（toolbarOffset = 0，`OsuGame.cs:1722`），
  // 屏幕层单位等于 s1 = min(W/1024, H/768)，默认视口 1280×720 时 0.9375（此前按工具栏全显的 u）。
  const vp = page.viewportSize()!
  const u = initialScreenUnitFor(vp.width, vp.height)

  // 整段约 3000 ms（官方 logo_2）。
  const first = samples.find((s) => s.el > 0) ?? samples[0]!
  const last = samples[samples.length - 1]!
  expect(last.el, '最后一帧在 3000 ms 之前（再下一帧就切走）').toBeLessThan(3000)
  // 183：最后一帧之后那一帧（切走的那一帧）看不见，它的间隔未知：远端读到过 2899.9（最后一个间隔约 100 ms），按采样里最大的帧间隔放宽，而不只按 p95。
  expect(last.el, '最后一帧离 3000 不超过一个帧间隔（取本次采样最大的帧间隔）').toBeGreaterThan(3000 - Math.max(frameMs, st.max))
  expect(Math.abs(last.t - first.t - (last.el - first.el)), '时间轴 ms 与真实时钟一致（容一两帧的采样相位与卡顿）').toBeLessThan(100)

  // 1) 欢迎字距：每帧等于模型值，且真的在变（起 5，1450 前涨到约 9.95）。
  const welcomeFrames = samples.filter((s) => s.spacing !== null)
  // 279 → 282：279 曾把这两条改成按「采到的欢迎段时长 ÷ 最大帧间隔」与「模型在采到的首末帧之间的涨幅」折算，依据是远端冷启动「片头挂上后 1.0–1.35 s 不出帧」
  // （读到首个采样之后下一帧的读数直接是 1350 ms，`close-2026-11-14/c-flakes.md`）。282 证伪了这个读法：那几帧墙钟上只隔 93–212 ms，帧一直在出，
  // 是片头时间轴抢跑——零点取了挂载前那一帧的陈旧 rAF 时间戳（247 的同步链接加挂载占住主线程 0.9–1.4 s），欢迎文字被跳过，是产品缺陷，不是采样问题
  // （已修：`Intro.svelte` 的 `mountedAtMs`；`tests/282-intro-cold-start.spec.ts` 守着，`close-2026-11-14/c-intro.md`）。所以两条恢复固定阈值（leader 2026-11-19 裁定）：
  // 欢迎段 1450 ms 里帧数 > 10、字距涨幅 > 3u（900 ms 起才涨，1450 前到约 9.95）。逐帧对模型的相等判据不变。
  expect(welcomeFrames.length, '欢迎字距帧数').toBeGreaterThan(10)
  for (const s of welcomeFrames) {
    expect(Math.abs(s.spacing! - introFrameAt(s.el).welcomeSpacing * u), `el=${s.el} 字距（单位 × u）`).toBeLessThan(0.02)
    expect(Math.abs(s.fontSize! - 42 * u), `el=${s.el} 字号 42 个单位`).toBeLessThan(0.02)
  }
  const spacingRange = Math.max(...welcomeFrames.map((s) => s.spacing!)) - Math.min(...welcomeFrames.map((s) => s.spacing!))
  expect(spacingRange, '欢迎文字字距随时间变大').toBeGreaterThan(3 * u)

  // 2) 图标行：内层缩放与间距只取 {1,2,4} / {200,30,10}（瞬切，没有中间值）；外层每帧等于模型。
  const rulesetFrames = samples.filter((s) => s.innerScale !== null)
  expect(rulesetFrames.length).toBeGreaterThan(10)
  for (const s of rulesetFrames) {
    const m = introFrameAt(s.el)
    expect([1, 2, 4], `el=${s.el} 内层缩放不是三级之一`).toContain(Math.round(s.innerScale! * 1000) / 1000)
    expect(Math.abs(s.innerScale! - m.rulesetsScale), `el=${s.el} 内层缩放`).toBeLessThan(0.001)
    expect(Math.abs(s.gap! - m.rulesetsSpacing * u), `el=${s.el} 间距（单位 × u）`).toBeLessThan(0.01)
    expect(Math.abs(s.slotWidth! - 30 * u), `el=${s.el} 图标槽 30 个单位`).toBeLessThan(0.01)
    expect(Math.abs(s.outerScale! - m.rulesetsOuterScale), `el=${s.el} 外层缩放`).toBeLessThan(0.001)
  }
  const firstRuleset = rulesetFrames[0]!
  expect(firstRuleset.el, '图标行在 1450 的第一帧出现').toBeGreaterThanOrEqual(1450)
  expect(elapsedBefore(samples, firstRuleset), '图标行在越过 1450 之后的第一帧就出现（前一帧还在 1450 之前）').toBeLessThan(1450)
  // 183：「出现的第一帧还是初始那一档（缩放 1、间距 200）」只在这一帧落在 1450–1650 之内时才有意义：它越过 1650 时（长帧）读到的就该是下一档（逐帧对模型的循环已经逐帧核了），
  // 无条件断言会把远端偶发的长帧当成产品错误（`OW_FRAME_STALL_MS=250` 把长帧放在 1450 之前最后一帧里即红：Received 2）。
  if (firstRuleset.el < 1650) {
    expect(firstRuleset.innerScale).toBe(1)
    expect(Math.round(firstRuleset.gap! / u)).toBe(200)
  }
  // 间距的每次切换都落在 1650 / 1850 之后的第一帧，且一步到位。三档都被采到只在每一档（200 ms）里都有帧时才成立：第一帧在第一档里且之后最大帧间隔 < 200 ms 才要求三档齐全；
  // 否则要求观察到的档位恰好是模型在这些帧上取到的那几档，并且按 200 → 30 → 10 的顺序。
  const gaps = rulesetFrames.map((s) => Math.round(s.gap! / u))
  const modelGaps = Array.from(new Set(rulesetFrames.map((s) => Math.round(introFrameAt(s.el).rulesetsSpacing))))
  expect(Array.from(new Set(gaps)), '观察到的间距档位 = 模型在这些帧上取到的档位').toEqual(modelGaps)
  if (firstRuleset.el < 1650 && stats(rulesetFrames).max < 200) expect(Array.from(new Set(gaps)), '第一帧在第一档里、之后帧间隔都小于一档的长度：三档都采到').toEqual([200, 30, 10])
  expect(Array.from(new Set(gaps)), '按 200 → 30 → 10 的顺序').toEqual([200, 30, 10].filter((g) => gaps.includes(g)))

  // 3) lazer logo：出现的第一帧就是 1.2×1.2，不是小的；描画进度线性；收尾缩到 0.4 附近。
  const logoFrames = samples.filter((s) => s.logoScale !== null)
  expect(logoFrames.length).toBeGreaterThan(10)
  const lf = logoFrames[0]!
  expect(lf.el).toBeGreaterThanOrEqual(2080)
  expect(elapsedBefore(samples, lf), 'lazer logo 在越过 2080 之后的第一帧就出现（前一帧还在 2080 之前）').toBeLessThan(2080)
  expect(lf.logoScale!, '出现时 1.44 倍（官方先放大再收缩）').toBeGreaterThan(1.3)
  for (const s of logoFrames) {
    const m = introFrameAt(s.el)
    expect(Math.abs(s.logoScale! - m.lazerLogoScale) / m.lazerLogoScale, `el=${s.el} logo 缩放`).toBeLessThan(0.002)
    expect(Math.abs(s.logoProgress! - m.lazerLogoProgress), `el=${s.el} 进度`).toBeLessThan(0.001)
  }
  const peak = Math.max(...logoFrames.map((s) => s.logoScale!))
  expect(peak, '最大值出现在最前面').toBeCloseTo(lf.logoScale!, 2)
  expect(logoFrames[logoFrames.length - 1]!.logoScale!, '收尾前已收缩到出现时的一半以下（InQuint 最后几十毫秒才到底，终值 0.4 由单测钉住）').toBeLessThan(peak * 0.55)

  // 4) 故障三角层：1060 起、1450 止，开关瞬时；第一帧就是满亮度；开着的时候大多数帧里有像素。
  const triFrames = samples.filter((s) => s.trianglesVisible)
  // 183：开着的这 390 ms 里至少要有的帧数随帧间隔走：帧间隔正常时是 6 帧（原 > 5），遇到长帧（最大帧间隔大）时按窗口长度折算，至少 1 帧——没有帧落进去的窗口读不出任何东西。
  expect(triFrames.length).toBeGreaterThanOrEqual(Math.max(1, Math.min(6, Math.floor(390 / st.max))))
  expect(triFrames[0]!.el).toBeGreaterThanOrEqual(1060)
  expect(elapsedBefore(samples, triFrames[0]!), '三角层在越过 1060 之后的第一帧就出现（前一帧还在 1060 之前）').toBeLessThan(1060)
  expect(triFrames[0]!.litMax, '第一帧就是满亮度，不是淡入').toBeGreaterThan(150)
  expect(triFrames[triFrames.length - 1]!.el).toBeLessThan(1450)
  expect(triFrames.filter((s) => s.litCount > 0).length / triFrames.length, '开着时多数帧有三角').toBeGreaterThan(0.8)
  for (const s of samples.filter((x) => !x.trianglesVisible)) expect(s.litCount, `el=${s.el} 关闭后没有残留像素`).toBe(0)
  expect(errors).toEqual([])
}

test('真实时钟逐帧采样：欢迎字距、图标行瞬切与缩放、lazer logo 缩放与描画、故障三角层都对上官方时间轴', { tag: '@gpu' }, async ({ page }) => {
  await introRhythmCase(page, 0)
})

const VIEWPORTS = [{ w: 1280, h: 720 }] as const
// 截图时刻（ms，片头时间轴）：欢迎文字前后两个字距、故障层、图标行三级与收尾前、lazer logo 出现 / 停住 / 收缩中 / 收尾。
const SHOT_TIMES = [600, 1000, 1300, 1500, 1700, 1900, 2070, 2090, 2400, 2800, 2900, 2990] as const

for (const vp of VIEWPORTS) {
  test.describe(`元件级截图 ${vp.w}x${vp.h}`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2 })

    test('假时钟逐帧推进，固定时刻截图；图标行不出界，收尾 logo 环外径对上主菜单球径', { tag: '@gpu' }, async ({ page }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      const start = Date.UTC(2026, 10, 10)
      await page.clock.install({ time: start })
      await page.clock.pauseAt(start + 1000)
      await page.goto('/')
      const elapsed = async (): Promise<number> => {
        const v = await page.getByTestId('intro-screen').getAttribute('data-elapsed')
        return Number(v)
      }
      await expect(page.getByTestId('intro-screen')).toBeVisible()
      const tag = `${vp.w}x${vp.h}`
      let ringOuter = 0
      for (const target of SHOT_TIMES) {
        for (let i = 0; i < 400 && (await elapsed()) < target; i++) await page.clock.runFor(16)
        const el = await elapsed()
        expect(el, `推进到 ${target}`).toBeGreaterThanOrEqual(target)
        expect(el).toBeLessThan(target + 40)
        // 元件：优先取当前可见的最内层部件，退到整个舞台中心区域。
        const clip = await page.evaluate(() => {
          const pick = (id: string): Element | null => document.querySelector(`[data-testid="${id}"]`)
          const el = pick('intro-lazer-logo') ?? pick('intro-rulesets') ?? pick('intro-welcome-text')
          const vw = window.innerWidth
          const vh = window.innerHeight
          if (!el) return { x: vw / 2 - 300, y: vh / 2 - 100, width: 600, height: 200, kind: 'stage', left: 0, right: 0 }
          const r = el.getBoundingClientRect()
          const pad = 16
          const x = Math.max(0, r.left - pad)
          const y = Math.max(0, r.top - pad)
          const x2 = Math.min(vw, r.right + pad)
          const y2 = Math.min(vh, r.bottom + pad)
          return { x, y, width: x2 - x, height: y2 - y, kind: el.getAttribute('data-testid') ?? '', left: r.left, right: r.right }
        })
        if (clip.kind === 'intro-rulesets') {
          expect(clip.left, `${tag} el=${el} 图标行左缘在视口内`).toBeGreaterThanOrEqual(0)
          expect(clip.right, `${tag} el=${el} 图标行右缘在视口内`).toBeLessThanOrEqual(vp.w)
        }
        await page.screenshot({ path: path.join(OUT_DIR, `119-${tag}-t${String(target).padStart(4, '0')}-${clip.kind}.png`), clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height } })
        if (target === 2990) {
          ringOuter = await page.evaluate(() => {
            const svg = document.querySelector('[data-testid="intro-lazer-logo"]')
            const c = svg?.querySelector('circle') // 最外层的那一圈（125 起是 highlight 层）
            return c ? c.getBoundingClientRect().width : 0
          })
        }
      }
      // 收尾环：环外径（含描边 480~502 个单位）按当前总缩放换算。InQuint 在最后几毫秒才收到底，2990 时还是 0.5 倍左右；
      // 落到 0.4 倍的值（500 个单位 x 0.4 = 200）由 introTimeline.test.mts 的 2999 那一行钉住。
      // 117（A-01）：lazer logo 的 960 见方是官方屏幕单位，换算回单位时除掉。131：片头工具栏收起，单位是 s1。
      const modelScale = introFrameAt(await elapsed()).lazerLogoScale
      const u = initialScreenUnitFor(vp.w, vp.h)
      expect(ringOuter / modelScale / u, `${tag} 环外径按缩放与屏幕单位换算回单位`).toBeGreaterThan(470)
      expect(ringOuter / modelScale / u).toBeLessThan(510)
      expect(errors).toEqual([])
    })
  })
}

// 欢迎语在各种视口里的版式：官方文字是屏幕单位里的一行、居中、不出界。字距动画 900 ms 起、到 1450 ms 欢迎语淡出，
// 所以「字距最大」的那一刻是 1450 ms 之前的最后几帧。读数合进一次 evaluate：字距、行数、左右缘、中心都取自同一帧。
// 竖屏手机上屏幕单位按长边算（844 / 1024），文字按这个单位排会比视口宽，折成两行、左缘贴着 0。
const WELCOME_VIEWPORTS = [
  { name: '竖屏 390x844 触屏', w: 390, h: 844, touch: true },
  { name: '竖屏 360x640 触屏', w: 360, h: 640, touch: true },
  { name: '横屏 844x390 触屏', w: 844, h: 390, touch: true },
  { name: '桌面 1280x720', w: 1280, h: 720, touch: false },
] as const

for (const vp of WELCOME_VIEWPORTS) {
  test.describe(`欢迎语版式 ${vp.name}`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h }, hasTouch: vp.touch, isMobile: vp.touch, deviceScaleFactor: vp.touch ? 2 : 1 })

    test('字距最大那一刻：只有一行，左右都在视口内，中心对上视口中心', async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      const start = Date.UTC(2026, 10, 10)
      await page.clock.install({ time: start })
      await page.clock.pauseAt(start + 1000)
      await page.goto('/')
      await expect(page.getByTestId('intro-screen')).toBeVisible()
      const elapsed = async (): Promise<number> => Number(await page.getByTestId('intro-screen').getAttribute('data-elapsed'))
      // 推进到 1450 ms 之前的最后几帧（16 ms 一步，停在 1420 之后）。
      for (let i = 0; i < 400 && (await elapsed()) < 1420; i++) await page.clock.runFor(16)
      const m = await page.evaluate(() => {
        const stage = document.querySelector('[data-testid="intro-screen"]')!
        const p = document.querySelector('[data-testid="intro-welcome-text"]') as HTMLElement | null
        if (!p) return null
        const cs = getComputedStyle(p)
        const range = document.createRange()
        range.selectNodeContents(p)
        const lineTops = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top)))
        const lineHeight = range.getClientRects()[0]?.height ?? 0
        const r = p.getBoundingClientRect()
        const spacing = parseFloat(cs.letterSpacing)
        const contentHeight = r.height - parseFloat(cs.paddingBottom)
        // 文字笔画的左右缘：元素盒去掉末字之后留的那一份字距（右侧负边距抵掉了它，字距增大时仍以屏心为中）。
        const inkLeft = r.left
        const inkRight = r.right - spacing
        return {
          el: Number(stage.getAttribute('data-elapsed')),
          text: p.textContent,
          fontSize: parseFloat(cs.fontSize),
          spacing,
          lines: lineTops.size,
          lineHeight,
          contentHeight,
          inkLeft,
          inkRight,
          centerOffset: (inkLeft + inkRight) / 2 - window.innerWidth / 2,
          vw: window.innerWidth,
        }
      })
      expect(m, '1420 ms 前后欢迎语还在').not.toBeNull()
      test.info().annotations.push({ type: 'welcome-metrics', description: JSON.stringify(m) })
      expect(m!.el).toBeLessThan(1450)
      expect(m!.text).toBe('welcome to osu!next')
      expect(m!.lines, `${vp.name} 一行`).toBe(1)
      expect(m!.contentHeight, `${vp.name} 内容高小于两倍行高`).toBeLessThan(2 * m!.lineHeight)
      expect(m!.inkLeft, `${vp.name} 左缘在视口内`).toBeGreaterThanOrEqual(0)
      expect(m!.inkRight, `${vp.name} 右缘在视口内`).toBeLessThanOrEqual(m!.vw)
      expect(Math.abs(m!.centerOffset), `${vp.name} 中心偏差`).toBeLessThanOrEqual(2)
      expect(errors).toEqual([])
    })
  })
}
