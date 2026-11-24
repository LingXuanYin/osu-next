// 342：判定误差条的线改成每侧一张画布，每帧在 JS 里画完（官方 `BarHitErrorMeter.cs:52,60` 的 `DrawablePool<JudgementLine>(50)`，`:437-484` 的加法混合、时长与曲线）。
// 四条守的行为：
//   A. 游玩中判定线不产生每条一个的 DOM 元素：`data-testid="hit-error-line"` 的数量为 0，而误差条的模型里有线。改前红。
//   B. 一条线的宽度与透明度：rAF 逐帧采样，与 CSS 同一组关键帧（`line-width` / `line-alpha`，缓动是 `app.css` 的 `--ease-out-quint` / `--ease-in-quint`）在同一时刻的值逐点一致。
//      参照是浏览器自己算的同一组关键帧（页面里一个暂停的探针元素，逐个设 `currentTime` 读 computed 值），不是我们自己的公式。
//   C1. 稀疏谱（每 300 ms 一个）在三个时刻的元件级 DPR 2 截图：刚出现、中段、即将消失。稀疏，线才走得完 5.1 s 的寿命。
//   C2. 密集谱（20/s）的堆叠时刻：屏上攒满 51 条（完整线的上限）。密集时超过上限的线会被提前快淡掉，所以「即将消失」只在 C1 里取。
// 截图写进 OW_ARTIFACT_DIR，附每条线的读数。谱面是合成的（`denseFixture`），都走 AT（autoplay）入口；B 的谱里只有一个物件，屏上只有一条线。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { readHitErrorLines } from './helpers/hitErrorLines'
import { startAutoplay } from './helpers/autoplay327'
import { denseFixture, evenTimes } from './helpers/watch27'

test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, trace: 'off' })

const OUT = process.env.OW_ARTIFACT_DIR ?? join('.tmp', 'c-meter342-art')
/** 每 300 ms 一个：屏上最多十来条，不会碰到 51 条的上限，线能走完 5.1 s 的寿命（C1）。 */
const SPARSE = denseFixture('osu', 342202, evenTimes(1000, 300, 60))
/** 20 个/s：屏上很快攒满 51 条线（完整的线的上限）（C2）。 */
const DENSE = denseFixture('osu', 342201, evenTimes(1000, 50, 1800))
/** B 的采样容差（scaleX 与 opacity 的绝对值）。改前是浏览器自己的 computed 值，只剩数值舍入。 */
const CURVE_TOL = 0.002

interface Sample {
  /** 这条线的年龄（ms）：DOM 时是 `line-width` 动画的 `currentTime`。 */
  readonly age: number
  readonly s: number
  readonly o: number
}

/** 量一条线（画面上的，左侧误差条里最早的那条）：rAF 逐帧，直到它的元素被拿掉。`s` 是 `scaleX()` 的 computed 值（`matrix(s, 0, 0, 1, 0, 0)`，恒等时是 `none`）。 */
function sampleLine(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const scale = (m: string): number => {
      if (m === 'none') return 1
      const v = /matrix\(([^,)]+)/.exec(m)
      return v ? Number(v[1]) : NaN
    }
    return new Promise<{ age: number; s: number; o: number }[]>((resolve) => {
      const el = document.querySelector<HTMLElement>('[data-testid="hud-hit-error-left-lines"] [data-testid="hit-error-line"]')
      if (!el) return resolve([])
      const out: { age: number; s: number; o: number }[] = []
      const frame = (): void => {
        if (!el.isConnected) return resolve(out)
        const anim = el.getAnimations().find((a) => (a as CSSAnimation).animationName?.endsWith('line-width'))
        if (anim) {
          const cs = getComputedStyle(el)
          out.push({ age: Number(anim.currentTime), s: scale(cs.transform), o: Number(cs.opacity) })
        }
        if (out.length > 0 && out[out.length - 1]!.age > 5300) return resolve(out)
        if (out.length > 2000) return resolve(out)
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
  })
}

/** 浏览器自己算的同一组关键帧，在给定的年龄上的值（探针元素暂停，逐个设 `currentTime`）。 */
function cssOracle(page: Page, ages: readonly number[]): Promise<{ s: number; o: number }[]> {
  return page.evaluate((ages) => {
    const scale = (m: string): number => {
      if (m === 'none') return 1
      const v = /matrix\(([^,)]+)/.exec(m)
      return v ? Number(v[1]) : NaN
    }
    const style = document.createElement('style')
    style.textContent = `
      @keyframes oracle-width { 0% { transform: scaleX(0); animation-timing-function: cubic-bezier(0.23, 1, 0.32, 1); } 1.9608% { transform: scaleX(1); animation-timing-function: cubic-bezier(0.755, 0.05, 0.855, 0.06); } 100% { transform: scaleX(0); } }
      @keyframes oracle-alpha { 0% { opacity: 0; animation-timing-function: cubic-bezier(0.23, 1, 0.32, 1); } 1.9608% { opacity: 0.6; animation-timing-function: linear; } 100% { opacity: 0; } }`
    document.head.append(style)
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;animation:oracle-width 5100ms linear both,oracle-alpha 5100ms linear both;animation-play-state:paused'
    document.body.append(probe)
    const anims = probe.getAnimations()
    const out = ages.map((age) => {
      for (const a of anims) a.currentTime = age
      const cs = getComputedStyle(probe)
      return { s: scale(cs.transform), o: Number(cs.opacity) }
    })
    probe.remove()
    style.remove()
    return out
  }, [...ages])
}

test('A. 游玩中判定线不产生每条一个的 DOM 元素，线在模型里照常有', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await startAutoplay(page, DENSE)
  await expect.poll(async () => (await readHitErrorLines(page, 'left')).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const counts = await page.evaluate(() => ({
    domLines: document.querySelectorAll('[data-testid="hit-error-line"]').length,
    modelLines: Number(document.querySelector('[data-testid="hud-hit-error-left"]')?.getAttribute('data-line-count') ?? 0),
  }))
  expect(counts.modelLines, '误差条的模型里应有线（否则下一条是空真）').toBeGreaterThan(0)
  expect(counts.domLines, '游玩中判定线不应每条一个 DOM 元素（线画在画布上）').toBe(0)
  expect(errors).toEqual([])
})

test('B. 一条线的宽度与透明度：rAF 逐帧采样，与 CSS 同一组关键帧在同一时刻的值一致', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  // 一个判定（AT 入口，谱里只有这一个物件）：屏上就一条线，采样的不会被别的线叠上。
  await startAutoplay(page, denseFixture('osu', 342102, [2000]))
  await expect.poll(async () => (await readHitErrorLines(page, 'left')).length, { timeout: 60_000 }).toBeGreaterThan(0)
  const samples = await sampleLine(page)
  expect(samples.length, `采样点太少（${samples.length}）`).toBeGreaterThan(100)
  expect(samples[samples.length - 1]!.age, `采样应覆盖整条线的寿命（5.1 s），实际到 ${samples[samples.length - 1]!.age} ms`).toBeGreaterThan(5000)
  const oracle = await cssOracle(
    page,
    samples.map((s) => s.age),
  )
  const dS = Math.max(...samples.map((s, i) => Math.abs(s.s - oracle[i]!.s)))
  const dO = Math.max(...samples.map((s, i) => Math.abs(s.o - oracle[i]!.o)))
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, 'motion-curve.json'), JSON.stringify({ tol: CURVE_TOL, maxScaleDiff: dS, maxAlphaDiff: dO, samples, oracle }))
  expect(dS, `宽度（scaleX）与 CSS 关键帧的最大偏差 ${dS}（容差 ${CURVE_TOL}）`).toBeLessThan(CURVE_TOL)
  expect(dO, `透明度与 CSS 关键帧的最大偏差 ${dO}（容差 ${CURVE_TOL}）`).toBeLessThan(CURVE_TOL)
  expect(errors).toEqual([])
})

test.describe('截图（元件级，DPR 2）', () => {
  test.use({ deviceScaleFactor: 2 })

  /** 等到左侧误差条里有一条线的年龄落在 `[lo, hi]`（ms）；截左右两份，附读数（截图前后各读一次）。 */
  async function shootMoment(page: Page, record: Record<string, unknown>[], name: string, lo: number, hi: number, fixtureLabel: string): Promise<void> {
    if (hi > 0) {
      await page.waitForFunction(
        ({ lo, hi }) => {
          const meters = (window as unknown as { __owHitErrorLines?: () => { side: string; lines: { startMs: number }[] }[] }).__owHitErrorLines?.() ?? []
          const now = performance.now()
          return (meters.find((x) => x.side === 'left')?.lines ?? []).some((l) => now - l.startMs >= lo && now - l.startMs <= hi)
        },
        { lo, hi },
        { timeout: 30_000 },
      )
    }
    const readLines = (): Promise<{ ageMs: number; y: number; result: number; quick: boolean }[]> =>
      page.evaluate(() => {
        const now = performance.now()
        const meters = (window as unknown as { __owHitErrorLines?: () => { side: string; lines: { startMs: number; y: number; result: number; quick: boolean }[] }[] }).__owHitErrorLines?.() ?? []
        return (meters.find((m) => m.side === 'left')?.lines ?? []).map((l) => ({ ageMs: +(now - l.startMs).toFixed(1), y: l.y, result: l.result, quick: l.quick }))
      })
    const before = await readLines()
    for (const side of ['left', 'right']) {
      const box = await page.getByTestId(`hud-hit-error-${side}`).boundingBox()
      expect(box, `${side} 误差条的盒子`).not.toBeNull()
      await page.screenshot({ path: join(OUT, `shot-${fixtureLabel}-${name}-${side}.png`), clip: { x: box!.x - 6, y: box!.y - 6, width: box!.width + 12, height: box!.height + 12 } })
    }
    record.push({ fixture: fixtureLabel, moment: name, before, after: await readLines() })
  }

  test('C1. 稀疏谱：刚出现、中段、即将消失', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await startAutoplay(page, SPARSE)
    mkdirSync(OUT, { recursive: true })
    const record: Record<string, unknown>[] = []
    await shootMoment(page, record, 'fresh', 60, 120, 'sparse')
    await shootMoment(page, record, 'mid', 2400, 2600, 'sparse')
    await shootMoment(page, record, 'ending', 4800, 4950, 'sparse')
    writeFileSync(join(OUT, 'moments-sparse.json'), JSON.stringify(record, null, 1))
    expect(record.length, '三个时刻都应截到').toBe(3)
    expect(errors).toEqual([])
  })

  test('C2. 密集谱：堆叠时刻（屏上攒满 51 条）', async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await startAutoplay(page, DENSE)
    mkdirSync(OUT, { recursive: true })
    await page.waitForFunction(
      () => ((window as unknown as { __owHitErrorLines?: () => { side: string; lines: unknown[] }[] }).__owHitErrorLines?.() ?? []).some((m) => m.side === 'left' && m.lines.length >= 45),
      undefined,
      { timeout: 30_000 },
    )
    const record: Record<string, unknown>[] = []
    await shootMoment(page, record, 'stacked', 0, 0, 'dense')
    writeFileSync(join(OUT, 'moments-dense.json'), JSON.stringify(record, null, 1))
    expect(record.length, '堆叠时刻应截到').toBe(1)
    expect(errors).toEqual([])
  })
})
