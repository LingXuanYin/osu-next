// 205：结算页准确率圈在播放期间不让页面每帧重画。
//
// 背景（197，`close-2026-11-14/c-post.md`）：圈的进度每帧改 `svg.ring` 里 `<path>` 的 `d`，2.5 s 的播放里主线程每一帧都有一次 Paint、
// 圈所在的合成层每一帧都重新光栅（本机 DPR 1 实测：窗口里 Paint 78 次 / 83 帧，圈的层 82 个光栅任务）。官方的圈是着色器画的 `CircularProgress`
// （`AccuracyCircle.cs:156`，进度由 `:269` 的 `ProgressTo` 驱动），进度只影响圈自己。
//
// 量法：结算页的时钟换成手动时钟（`window.__owResultsClock`，和 46g 同一个口子），把时间线推到 900 ms，之后在页内由 rAF 每帧推进 1000/60 ms、共 60 帧
// 走到 1900 ms：这一段里圈在填（OutPow10 从 0.80 走到 0.9985），圈之外没有别的东西在动（分级圈 950 ms 走完、背景 800 ms 走完、直方图 300 ms 走完；
// 评级字母 1950 ms 才出现）——除了分数 / 统计项的淡入，它们各 100 ms、错开 200 ms 一项，用 `!important` 把它们的不透明度钉成终值，让圈成为窗口里唯一的逐帧变化者。
// trace 里数窗口内主线程的 `Paint` 次数与 `RasterTask` 个数（两者都按页面文档、窗口内算）。
// 窗口的帧数是固定的 60（不随 rAF 帧率变），所以计数的比较不受 32 Hz / 60 Hz 影响。
//
// 第二条用例读圈在两个设备像素比下的终态像素（填充段着色、未填充段是灰底、端帽处的分界）：改画法（SVG → canvas）之后圈的样子不能变。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz, playSliderRound, TITLE, VERSION } from './helpers/results46'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { toolbarSlideDone } from './helpers/jukeboxFlow'
import { nextFrames } from './helpers/loader16b'
import { decodePng } from './helpers/pngTools'
import { ACCURACY_CIRCLE_RADIUS } from '../src/screens/resultsAccuracyTimeline.ts'

interface TraceEvent {
  readonly name: string
  readonly ph: string
  readonly ts: number
  readonly dur?: number
  readonly tid: number
  readonly pid: number
  readonly args?: { readonly data?: { readonly frame?: string }; readonly beginData?: { readonly frame?: string } }
}

const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing']

/** 窗口：圈的时间线 900 → 1900 ms，每帧 1000/60 ms，共 60 帧。 */
const WINDOW_FROM_MS = 900
const WINDOW_FRAMES = 60

/** 官方圈的几何单位（230 见方，`ExpandedPanelMiddleContent.cs:110-112`）。 */
const SIZE = 230
const OUTER = SIZE / 2

async function playToResults(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { t: 0 }
    const w = window as unknown as { __owResultsClockState: { t: number }; __owResultsClock: { now(): number } }
    w.__owResultsClockState = state
    w.__owResultsClock = { now: () => state.t }
  })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: '205.osz', mimeType: 'application/octet-stream', buffer: buildOsz(920500) }])
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(0)
  await selectDifficulty(page, { set: TITLE, version: VERSION })
  await expect(difficultyRow(page, VERSION).getByTestId('start-difficulty')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(800)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
  await page.mouse.move(4, 4)
}

async function setResultsClock(page: Page, ms: number): Promise<void> {
  await page.evaluate((t) => {
    ;(window as unknown as { __owResultsClockState: { t: number } }).__owResultsClockState.t = t
  }, ms)
  await nextFrames(page, 4)
}

test.describe('205 准确率圈播放期间的重画', () => {
  test('填充窗口里页面每帧不重画：主线程 Paint 与光栅任务都只剩零星几次', async ({ page, browser }) => {
    test.setTimeout(120_000)
    await playToResults(page)
    // 进结算页的工具栏滑入（500 ms）要先走完才开窗（214）。舞台补间（`App.svelte` 的 `stepToolbarTween`，131）每帧改 `.screen-fit` 的排版盒与变换；
    // 下面的 `display: none` 拦不住它（补间照样在跑），窗口压上它，舞台的重排与重绘就算进了圈的 Paint（压上时可到 24，阈值 25）。
    // 等的是舞台恒等（`toolbarSlideDone`：工具栏偏移到位的信号），不用固定延时；阈值不动。
    await toolbarSlideDone(page)
    // 圈之外的逐帧变化者拿掉或钉成终值，让窗口里只剩圈在变：分数与统计项的淡入（各 100 ms，错开 200 ms 一项）钉成不透明；
    // 工具栏（里面的时钟按真实时间走）与结算页背景层（`.rs-background`，自己的合成层、自己的光栅节奏，不归圈）不参与。
    await page.addStyleTag({
      content:
        '[data-testid="results-score"], [data-testid="results-accuracy"], [data-testid="results-max-combo"], [data-testid^="results-breakdown-count-"] { opacity: 1 !important; } [data-testid="toolbar"], .rs-background { display: none !important; }',
    })
    await setResultsClock(page, WINDOW_FROM_MS)
    const fillBefore = Number(await page.getByTestId('results-accuracy-circle').getAttribute('data-fill'))

    await browser.startTracing(page, { categories: CATEGORIES })
    const fillAfter = await page.evaluate(
      ({ from, frames }) =>
        new Promise<number>((resolve) => {
          const state = (window as unknown as { __owResultsClockState: { t: number } }).__owResultsClockState
          let t = from
          let n = 0
          performance.mark('ow-window-start')
          const step = (): void => {
            t += 1000 / 60
            state.t = t
            n++
            if (n < frames) requestAnimationFrame(step)
            else
              // 再等两帧：最后一次推进之后的那一帧也要画出来、记进窗口。
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  performance.mark('ow-window-end')
                  resolve(Number(document.querySelector('[data-testid="results-accuracy-circle"]')!.getAttribute('data-fill')))
                }),
              )
          }
          requestAnimationFrame(step)
        }),
      { from: WINDOW_FROM_MS, frames: WINDOW_FRAMES },
    )
    const events = (JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents

    const start = events.find((e) => e.name === 'ow-window-start')
    const end = events.find((e) => e.name === 'ow-window-end')
    if (!start || !end) throw new Error('trace 里没有窗口的两条 mark')
    const mainTid = events.find((e) => e.name === 'BeginMainThreadFrame' && e.pid === start.pid)?.tid ?? start.tid
    const main = events.filter((e) => e.tid === mainTid && e.pid === start.pid && e.ts >= start.ts && e.ts <= end.ts)
    const frames = main.filter((e) => e.name === 'BeginMainThreadFrame').length
    const paints = main.filter((e) => e.name === 'Paint' && e.ph === 'X').length
    // `RasterTask` 在光栅线程上，不在主线程；按进程取、时间落在窗口里。
    const rasters = events.filter((e) => e.name === 'RasterTask' && e.ph === 'X' && e.pid === start.pid && e.ts >= start.ts && e.ts <= end.ts).length
    test.info().annotations.push({ type: '205-reading', description: JSON.stringify({ frames, paints, rasters, fillBefore, fillAfter }) })
    console.log('205-reading', JSON.stringify({ frames, paints, rasters, fillBefore, fillAfter }))

    // 窗口真的在跑、圈真的在填：否则下面的「很少」是空话。
    expect(frames, '窗口里主线程帧数').toBeGreaterThanOrEqual(WINDOW_FRAMES - 5)
    expect(fillAfter, '窗口里圈在填充').toBeGreaterThan(fillBefore)
    // 阈值（读数：圈每帧重画的旧画法，本机 Paint 120–159 / 光栅 75–84，远端 Paint 119–120 / 光栅 75–84；画在 canvas 上之后本机 Paint 2 / 光栅 0，远端 Paint 4–8 / 光栅 15–31）。
    // 远端剩下的光栅任务不是圈：按层归因是底栏文字、评级徽章层与结算页根层各自零星几次（c-ring/205/ 的 D2RASTER 读数），所以光栅阈值放在新旧读数之间：光栅 50、Paint 25（旧画法 Paint ≥ 119、光栅 ≥ 74）。
    expect(paints, `窗口 ${frames} 帧里主线程 Paint 的次数`).toBeLessThanOrEqual(25)
    expect(rasters, `窗口 ${frames} 帧里的光栅任务数`).toBeLessThanOrEqual(50)
  })

  for (const dpr of [1, 2]) {
    test.describe(`DPR ${dpr}`, () => {
      test.use({ deviceScaleFactor: dpr })

      test('终态像素：填充段着色、未填充段是灰底、分界在填充比例处', async ({ page }) => {
        test.setTimeout(120_000)
        await playToResults(page)
        await setResultsClock(page, 1e9)
        await expect(page.getByTestId('results-accuracy-circle')).toHaveAttribute('data-elapsed', 'Infinity')
        // 只留圈：评级字母与徽章拿掉（不在本条要读的范围，也会盖住圈的一部分像素之外的东西）。
        await page.addStyleTag({ content: '[data-testid="results-accuracy-circle"] .letter, [data-testid="results-accuracy-circle"] .badge-layer { visibility: hidden !important; }' })
        await nextFrames(page, 3)
        const circle = page.getByTestId('results-accuracy-circle')
        const fill = Number(await circle.getAttribute('data-fill'))
        expect(fill).toBeGreaterThan(0.05)
        expect(fill).toBeLessThan(0.95)
        const png = decodePng(await circle.screenshot())
        const k = png.width / SIZE
        const rMid = OUTER * (1 - ACCURACY_CIRCLE_RADIUS / 2)
        const at = (f: number): [number, number, number] => {
          const theta = -Math.PI / 2 + 2 * Math.PI * f
          const p = png.getPixel(Math.round((OUTER + rMid * Math.cos(theta)) * k), Math.round((OUTER + rMid * Math.sin(theta)) * k))
          return [p[0], p[1], p[2]]
        }
        const chroma = ([r, g, b]: [number, number, number]): number => Math.max(r, g, b) - Math.min(r, g, b)
        const lum = ([r, g, b]: [number, number, number]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
        // 4 个像素以外：圈的中线上每单位 650/230≈2.8 px，0.006 圈 ≈ 3.9 单位。
        const filled = [fill * 0.25, fill * 0.5, fill * 0.9].map(at)
        const cap = 0.006
        const justIn = at(fill - cap)
        const justOut = at(fill + cap)
        const empty = [fill + (1 - fill) * 0.25, fill + (1 - fill) * 0.6, fill + (1 - fill) * 0.95].map(at)
        test.info().annotations.push({ type: '205-pixels', description: JSON.stringify({ dpr, fill, filled, justIn, justOut, empty }) })
        console.log('205-pixels', JSON.stringify({ dpr, fill, filled, justIn, justOut, empty }))
        // 填充段是渐变（顶 hsl(150 70% 55%) → 底 hsl(150 55% 85%)，亮度 150 以上），未填充段是 Gray(47) × 0.5 的暗底（亮度 50 以下）。
        for (const px of filled) expect(lum(px), `填充段（${px}）应是亮的渐变`).toBeGreaterThan(150)
        for (const px of empty) expect(lum(px), `未填充段（${px}）应是暗灰底`).toBeLessThan(50)
        for (const px of filled) expect(chroma(px), `填充段（${px}）不是灰`).toBeGreaterThanOrEqual(45)
        // 分界：填充比例之内 0.006 圈是亮的，之外 0.006 圈是暗灰底。
        expect(lum(justIn), '分界之内').toBeGreaterThan(150)
        expect(lum(justOut), '分界之外').toBeLessThan(50)
      })
    })
  }
})
