// 327：快进追帧期间压掉每帧的额外开销。守的是票面 Acceptance 的行为，五条：
//   A. 追帧中误差条不建线（`__owHitErrorLines` 的读数里没有线），追上那一帧才补建。改前红。
//   B. 追上后误差条的线（条数、顺序、平均箭头）与一次追完（`__owRequestSeek`）逐项一致，计分与判定计数一致；往回跳到 0 后线清空、计分回到开局。
//      改前改后都要过（改前就能跑，证明这一条不依赖改动）。
//   C. 稳态游玩 2 s 内 `document.getAnimations()` 的调用次数远低于每帧一次（悬停检测不再每帧扫判定线的动画）。改前红。
//   D. 横幅的帧循环不读布局：宽高、文字宽度的读取只在它们变了的时候发生（ResizeObserver 缓存）。改前红。
//   E. 横幅的滚动速度与当前的单位一致：窗口缩放之后（E1），以及在别的语言下挂载之后（E2）。改前改后都要过。
// 谱面、回放都是合成的（`denseFixture`），导入后用 AT（autoplay）mod 开始：这是产品里真实的 autoplay 入口（`mod-chip-at`）。
//
// 运行：node tools/local/e2e.mjs c-seek327 <端口> --gpu --trace off tests/327-seek-catchup-hud.spec.ts
// 注意：计数类（A、B、C、D）与几何类（E）不看时序的绝对值；帧率与耗时读数要在独显上量，见 tests/327-seek-catchup-perf.spec.ts 的头注释。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { switchLanguage } from './helpers/noCjkResidual33'
import { pageWait, pauseBeforeFirstJudgement, readHitMeter, startAutoplay, type HitMeterReading } from './helpers/autoplay327'
import { denseFixture, evenTimes, progressPointFor, readScore, readWatchProbe, requestSeekHook, waitCaughtUp, type ScoreSnapshot } from './helpers/watch27'
import { gotoSongSelect } from './helpers/navigation'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })

/** 20 个/s、90 s：追上 60 s 那一刻，屏上正好攒满 51 条完整的线（判定比线的寿命 5.1 s 密，线数达到上限）。 */
const DENSE_TS = evenTimes(1000, 50, 1800)
const FIXTURE = denseFixture('osu', 327201, DENSE_TS)
const FIRST_MS = DENSE_TS[0]!
const LAST_MS = DENSE_TS[DENSE_TS.length - 1]!
const SEEK_TO_MS = 60_000
/** `HitErrorMeterModel` 的上限：稳态下屏上完整的线是 51 条（`BarHitErrorMeter` 的 50 条上限加上新建的那一条）。 */
const CAP_LINES = 51
const NEW_CONTEXT = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } as const

/** 进度条上 `timeMs` 的位置点一下：与 27-3d 的做法一样，seek 在下一个 rAF 才发生。 */
async function seekByProgress(page: Page, timeMs: number): Promise<void> {
  const at = await progressPointFor(page, timeMs, FIRST_MS, LAST_MS)
  await page.mouse.click(at.x, at.y)
}

/** 每个 rAF 记一次：`behind` 是音轨减 playfield（谱面毫秒），`lines` 是误差条线的数量（两侧合计，读 `__owHitErrorLines`）。 */
function sampleCatchUp(page: Page, jumpedPastMs: number, settleFrames: number): Promise<{ behind: number; lines: number }[]> {
  return page.evaluate(
    ({ jumpedPastMs, settleFrames }) =>
      new Promise<{ behind: number; lines: number }[]>((resolve) => {
        const out: { behind: number; lines: number }[] = []
        let settled = 0
        const frame = (): void => {
          const p = (window as unknown as { __owWatchProbe: () => { trackTimeMs: number; playfieldTimeMs: number } }).__owWatchProbe()
          const meters = (window as unknown as { __owHitErrorLines?: () => { lines: unknown[] }[] }).__owHitErrorLines?.() ?? []
          out.push({ behind: p.trackTimeMs - p.playfieldTimeMs, lines: meters.reduce((n, m) => n + m.lines.length, 0) })
          if (p.trackTimeMs > jumpedPastMs && p.playfieldTimeMs === p.trackTimeMs) settled++
          if (settled >= settleFrames || out.length > 5000) resolve(out)
          else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),
    { jumpedPastMs, settleFrames },
  )
}

test('A. 追帧中不建误差线；追上之后才补建', async ({ browser }) => {
  test.setTimeout(300_000)
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  await startAutoplay(page, FIXTURE)
  await pauseBeforeFirstJudgement(page)
  const sampling = sampleCatchUp(page, SEEK_TO_MS - 1000, 30)
  await seekByProgress(page, SEEK_TO_MS)
  const samples = await sampling
  const catching = samples.filter((s) => s.behind > 200)
  expect(catching.length, '追帧断成了多帧').toBeGreaterThan(1)
  expect(catching.filter((s) => s.lines > 0).length, '追帧中 DOM 里出现了误差线（应该攒到追上为止）').toBe(0)
  expect(samples[samples.length - 1]!.lines, '追上后没有补建误差线').toBeGreaterThan(0)
  expect(errors).toEqual([])
  await ctx.close()
})

interface SeekVariant {
  hit: HitMeterReading
  score: ScoreSnapshot
  targetMs: number
  /** 只有分段前跳那一段有：之后往回跳到 0。 */
  back?: { hit: HitMeterReading; score: ScoreSnapshot }
}

/** 从暂停处（判定为零）前跳到 `SEEK_TO_MS`：`drag` 是进度条点击（分帧追），`hook` 是测试钩子（一次追完）；各自新开上下文，两者的起点一样。 */
async function runSeekVariant(browser: Browser, how: 'drag' | 'hook', hookTargetMs: number | null): Promise<SeekVariant> {
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  try {
    await startAutoplay(page, FIXTURE)
    await pauseBeforeFirstJudgement(page)
    if (how === 'drag') {
      await seekByProgress(page, SEEK_TO_MS)
      await expect.poll(async () => (await readWatchProbe(page)).trackTimeMs, { timeout: 10_000 }).toBeGreaterThan(SEEK_TO_MS - 1000)
    } else {
      await requestSeekHook(page, hookTargetMs!)
    }
    await waitCaughtUp(page, 60_000)
    await pageWait(page, 300)
    const targetMs = (await readWatchProbe(page)).trackTimeMs
    const variant: SeekVariant = { hit: await readHitMeter(page), score: await readScore(page), targetMs }
    if (how === 'drag') {
      await requestSeekHook(page, 0)
      await waitCaughtUp(page, 30_000)
      variant.back = { hit: await readHitMeter(page), score: await readScore(page) }
    }
    expect(errors).toEqual([])
    return variant
  } finally {
    await ctx.close()
  }
}

test('B. 追上后误差条与一次追完一致；计分一致；往回跳到 0 后线清空、计分回到开局', async ({ browser }) => {
  test.setTimeout(420_000)
  const split = await runSeekVariant(browser, 'drag', null)
  const oneShot = await runSeekVariant(browser, 'hook', split.targetMs)
  expect(split.hit.lines.length, '追上后屏上的完整线条数（上限 51）').toBe(CAP_LINES)
  expect(split.hit.lines, '线的顺序与内容（判定、y）').toEqual(oneShot.hit.lines)
  expect(split.hit.avgY, '平均箭头（data-y，4 位小数）').toBe(oneShot.hit.avgY)
  expect({ ...split.score, health: 0 }).toEqual({ ...oneShot.score, health: 0 })
  expect(split.score.health).toBeCloseTo(oneShot.score.health, 9)
  expect(split.back!.hit.lines.length, '往回跳到 0 后线没有清空').toBe(0)
  expect(split.back!.score.judgedCount, '往回跳到 0 后判定计数没有回到开局').toBe(0)
})

test('C. 稳态游玩时悬停检测不每帧扫描动画', async ({ browser }, testInfo) => {
  test.setTimeout(180_000)
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  await startAutoplay(page, FIXTURE)
  // 原值：`await pageWait(page, 1500)`，自动游玩开始后固定等 1.5 s 才开窗。
  // 新值：等误差条的入场动画（`meter-grow`、`marker-scale`，见 `HitErrorMeter.svelte`）都跑完，并且没有还在跑的有限动画，再开窗。
  // 理由：窗口压在入场动画上时，悬停监测把 transform / scale 当成在动（`hoverWatch.ts` 的 PAINT_ONLY_PROPS 不含它们），每帧调一次 getAnimations，计数超过阈值。
  // 条件用动画自己的状态，不用固定延时。无限动画（如 triangles 的时钟）不算：悬停监测本来就不把 `iterations === Infinity` 的动画当在动。
  await page.waitForFunction(
    () => {
      const anims = document.getAnimations()
      const entry = anims.filter((a) => /-(meter-grow|marker-scale)$/.test((a as CSSAnimation).animationName ?? ''))
      const finiteRunning = anims.some((a) => {
        if (a.playState !== 'running') return false // 刚创建还没起步的动画 playState 也是 running（`pending` 是另一个布尔，不是状态值）
        const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity
        return typeof end === 'number' && Number.isFinite(end)
      })
      return entry.length > 0 && entry.every((a) => a.playState === 'finished') && !finiteRunning
    },
    null,
    { timeout: 30_000, polling: 50 },
  )
  await page.evaluate(() => {
    // 记录（342 收尾）：每次调用时还在跑的有限动画，按「目标选择器 | 动画名或属性」计数，红的时候能看出是谁触发了扫描。
    const counts = { anim: 0, frames: 0, running: {} as Record<string, number> }
    ;(window as unknown as { __ow327: typeof counts }).__ow327 = counts
    const orig = document.getAnimations.bind(document)
    const describe = (a: Animation): string => {
      const t = (a.effect as KeyframeEffect | null)?.target
      const sel = t ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ''}${t.getAttribute('data-testid') ? `[data-testid=${t.getAttribute('data-testid')}]` : ''}${typeof t.className === 'string' && t.className ? `.${t.className.trim().split(/\s+/).join('.')}` : ''}` : '?'
      const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? ''
      const props = (a.effect as KeyframeEffect | null)?.getKeyframes?.().flatMap((k) => Object.keys(k).filter((x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x))) ?? []
      return `${sel} | ${name} | ${[...new Set(props)].join(',')}`
    }
    document.getAnimations = function () {
      counts.anim++
      const list = orig()
      for (const a of list) {
        if (a.playState !== 'running') continue
        const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity
        if (typeof end !== 'number' || !Number.isFinite(end)) continue
        const k = describe(a)
        counts.running[k] = (counts.running[k] ?? 0) + 1
      }
      return list
    }
    const tick = (): void => {
      counts.frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await pageWait(page, 2000)
  const c = await page.evaluate(() => (window as unknown as { __ow327: { anim: number; frames: number; running: Record<string, number> } }).__ow327)
  const out = process.env.OW_ARTIFACT_DIR ?? join('.tmp', 'c-meter342-art')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, `327c-r${testInfo.repeatEachIndex}.json`), JSON.stringify({ ...c, limit: Math.floor(c.frames * 0.4) }))
  expect(c.frames, '2 s 内 rAF 帧数').toBeGreaterThan(20)
  expect(c.anim, `2 s 内 getAnimations 调用 ${c.anim} 次，rAF ${c.frames} 帧`).toBeLessThanOrEqual(Math.floor(c.frames * 0.4))
  expect(errors).toEqual([])
  await ctx.close()
})

test('D. 横幅的帧循环不读布局（尺寸、文字宽度的读取只在变化时发生）', async ({ browser }) => {
  test.setTimeout(180_000)
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  await startAutoplay(page, FIXTURE)
  await pageWait(page, 1000)
  await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>('[data-testid="watch-banner"]')
    if (!host || !host.parentElement) throw new Error('没有横幅')
    const parent = host.parentElement
    const text = host.querySelector<HTMLElement>('p')
    const counts = { reads: 0, frames: 0 }
    ;(window as unknown as { __ow327: typeof counts }).__ow327 = counts
    const watched = (el: Element): boolean => el === host || el === parent || el === text
    const hook = (proto: object, prop: string): void => {
      const desc = Object.getOwnPropertyDescriptor(proto, prop)
      if (!desc?.get) throw new Error(`没有 ${prop} 的 getter`)
      const get = desc.get
      Object.defineProperty(proto, prop, {
        configurable: true,
        get(this: Element) {
          if (watched(this)) counts.reads++
          return get.call(this)
        },
      })
    }
    hook(Element.prototype, 'clientWidth')
    hook(Element.prototype, 'clientHeight')
    hook(HTMLElement.prototype, 'offsetWidth')
    const tick = (): void => {
      counts.frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await pageWait(page, 2000)
  const c = await page.evaluate(() => (window as unknown as { __ow327: { reads: number; frames: number } }).__ow327)
  expect(c.frames, '2 s 内 rAF 帧数').toBeGreaterThan(20)
  expect(c.reads, `2 s 内横幅相关的布局读取 ${c.reads} 次，rAF ${c.frames} 帧`).toBeLessThanOrEqual(2)
  expect(errors).toEqual([])
  await ctx.close()
})

/** 横幅文字的平均滚动速度（屏幕像素 / 毫秒）：取 `windowMs` 内 translateX 的变化。 */
function bannerSpeedPxPerMs(page: Page, windowMs: number): Promise<number> {
  return page.evaluate(
    (ms) =>
      new Promise<number>((resolve) => {
        const p = document.querySelector<HTMLElement>('[data-testid="watch-banner"] p')
        if (!p) throw new Error('没有横幅文字')
        const xOf = (): number => {
          const m = /translateX\(([-0-9.]+)px\)/.exec(p.style.transform)
          return m ? Number(m[1]) : Number.NaN
        }
        const start = performance.now()
        const x0 = xOf()
        const step = (): void => {
          const now = performance.now()
          if (now - start >= ms) resolve((x0 - xOf()) / (now - start))
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
    windowMs,
  )
}

/** 一个官方单位的屏幕像素：与 `hudUnit` 一样取短边（横幅挂在游玩浮层里，浮层的宽高就是单位的来源）。 */
function bannerUnitPx(page: Page): Promise<number> {
  return page.evaluate(() => {
    const host = document.querySelector<HTMLElement>('[data-testid="watch-banner"]')
    const parent = host?.parentElement
    if (!parent) throw new Error('没有横幅的父元素')
    return Math.min(parent.clientWidth / 1024, parent.clientHeight / 768)
  })
}

/** 官方横幅每秒左移 50 个单位（`ScrollingMessage.cs:34`，0.05 / ms），单位换成屏幕像素是 `u`：速度应为 0.05 × u 像素每毫秒。 */
function expectSpeedMatchesUnit(speed: number, unit: number, label: string): void {
  const expected = 0.05 * unit
  expect(Math.abs(speed - expected) / expected, `${label}：速度 ${speed.toFixed(4)} px/ms，应为 ${expected.toFixed(4)}`).toBeLessThan(0.05)
}

test('E1. 窗口缩放后横幅的滚动速度与新单位一致', async ({ browser }) => {
  test.setTimeout(180_000)
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  await startAutoplay(page, FIXTURE)
  await pageWait(page, 500)
  expectSpeedMatchesUnit(await bannerSpeedPxPerMs(page, 800), await bannerUnitPx(page), '缩放前')
  await page.setViewportSize({ width: 960, height: 640 })
  await pageWait(page, 300)
  expectSpeedMatchesUnit(await bannerSpeedPxPerMs(page, 800), await bannerUnitPx(page), '缩放后')
  expect(errors).toEqual([])
  await ctx.close()
})

test('E2. 在另一种语言下挂载的横幅，滚动速度与单位一致', async ({ browser }) => {
  test.setTimeout(180_000)
  const ctx = await browser.newContext(NEW_CONTEXT)
  const page = await ctx.newPage()
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await switchLanguage(page, 'ja')
  await startAutoplay(page, FIXTURE)
  await pageWait(page, 500)
  const text = await page.locator('[data-testid="watch-banner"] p').innerText()
  expect(text.length, '横幅文字为空').toBeGreaterThan(0)
  expectSpeedMatchesUnit(await bannerSpeedPxPerMs(page, 800), await bannerUnitPx(page), 'ja 下挂载')
  expect(errors).toEqual([])
  await ctx.close()
})
