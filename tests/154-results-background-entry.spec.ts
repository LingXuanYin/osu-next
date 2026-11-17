// 154：结算页背景的进场过渡从「游玩屏结束那一刻背景的实际状态」起步，不是游玩背景的默认外观。
//
// 官方（`pinned-b11b274d`）背景是同一个实例从游玩屏连续过来；结算页 `OnEntering`（`ResultsScreen.cs:395-406`）：`BlurAmount = 10`（→ `BlurTo(10, 800, OutQuint)`，`BackgroundScreenBeatmap.cs:202`）、
// `FadeColour(Gray(0.5), 250)`（缓动缺省 None，颜色在线性光里插值，osu-framework `Interpolation.cs:258-278`）。起点是游玩结束那一刻的压暗与模糊（用户设置、间奏减弱都已计入）。
//
// 入口：选歌页 → 设置抽屉（真实控件）改背景暗度与模糊 → AT → 开始 → 游玩跑完 → 结算页，不改屏幕状态。
// 读数：页内一条 rAF 采样（帧内画完再读，`motion118.ts` 的 afterFrame 读法：`ResizeObserver` 探针），每帧记游玩背景钩子 `__owBackdropState()` 的 dim / blurSigma 与结算页背景 `.bg-stage` 的 filter。
// 判据（事先定，不按读数反推）：
//   1. 结算页第一帧的亮度 = 游玩最后一帧的亮度（1 − dim），容差 0.02（Pixi tint 8 位量化 0.002，加上两屏之间至多几帧里 dim 过渡的尾巴）；模糊容差 0.5 px。
//   2. 两个设置下各自成立：用户暗度 70%（默认）与 45%，模糊 0 与 20%（σ = 0.2 × 25 = 5）。旧写法的起点恒为亮度 0.3、模糊 0，两个设置下都与游玩最后一帧差很多。
//   3. 曲线：亮度 250 ms、线性时间、线性光插值（官方 `FadeColour`，缓动 None）；模糊 800 ms OutQuint；用 `motion118.fitCurve` 比，亮度最大偏差 ≤ 变化量的 6%、模糊 ≤ 8%（线性光与 sRGB 直接插值的差只有 4–8%，这一条分辨不了，由 `resultsBackground.test.mts` 的字面值钉；这里钉的是时长与缓动形状：线性 250 ms、OutQuint 800 ms）。
//
// 拔线：`Gameplay.svelte` 不发布交接 ⇒ 结算页取选歌页的起点（亮度 0.9），判据 1 红；`Results.svelte` 的起点恒取 0.3 / 0 ⇒ 判据 1 红；
//       亮度改成 sRGB 直接插值或缓动改成 OutQuint ⇒ 判据 3 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { DEFAULT_FIXTURE, installFocusStub, loaderOsz, openLibraryWith, startFromSelect, type LoaderFixture } from './helpers/loader16b'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { fitCurve, saveReading } from './helpers/motion118'

test.setTimeout(180_000)
test.use({ viewport: { width: 1280, height: 720 } })

const MAP: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 949940, title: '154 Results Background Entry', audioSeconds: 8, objectMs: 2_000, objectCount: 4, background: true }

async function selectAutoplay(page: Page): Promise<void> {
  await openSongSelectMods(page)
  const clear = page.getByTestId('mod-deselect-all')
  if (await clear.isEnabled()) await clear.click()
  await page.getByTestId('mod-chip-at').click()
  await expect(page.getByTestId('mod-chip-at')).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

/** 设置抽屉里的滑条（百分比，`input` 事件）。 */
async function setSlider(page: Page, testid: string, percent: number): Promise<void> {
  await page.getByTestId(testid).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, percent)
}

async function applyBackgroundSettings(page: Page, dimPercent: number, blurPercent: number): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await setSlider(page, 'settings-background-dim', dimPercent)
  await setSlider(page, 'settings-background-blur', blurPercent)
  await expect(page.getByTestId('settings-background-dim')).toHaveValue(String(dimPercent))
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

interface Frame {
  readonly t: number
  /** 游玩背景钩子的读数（钩子不在时 null）：亮度 = 1 − dim；blur = σ。 */
  readonly play: { readonly brightness: number; readonly blur: number } | null
  /** 结算页背景 `.bg-stage` 的 filter 读数（不在时 null）。 */
  readonly results: { readonly brightness: number; readonly blur: number } | null
}

/** 页内采样：每帧画完之后读一次（afterFrame），收进 `window.__owBg154`。 */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    type W = { __owBg154?: { stop: boolean; frames: unknown[] }; __owBackdropState?: () => { dim: number; blurSigma: number } }
    const w = window as unknown as W
    const state = { stop: false, frames: [] as unknown[] }
    w.__owBg154 = state
    const probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
    document.body.append(probe)
    let pendingT: number | null = null
    let flip = false
    const read = (t: number): void => {
      let play: { brightness: number; blur: number } | null = null
      try {
        const s = w.__owBackdropState?.()
        if (s) play = { brightness: 1 - s.dim, blur: s.blurSigma }
      } catch {
        play = null
      }
      let results: { brightness: number; blur: number } | null = null
      const stage = document.querySelector('[data-testid="results-background"] .bg-stage') as HTMLElement | null
      if (stage) {
        const f = getComputedStyle(stage).filter
        const b = f.match(/blur\(([\d.]+)px\)/)
        const br = f.match(/brightness\(([\d.]+)\)/)
        results = { brightness: br ? Number(br[1]) : Number.NaN, blur: b ? Number(b[1]) : 0 }
      }
      state.frames.push({ t, play, results })
    }
    const observer = new ResizeObserver(() => {
      if (pendingT === null) return
      const t = pendingT
      pendingT = null
      read(t)
    })
    observer.observe(probe)
    const frame = (now: number): void => {
      if (state.stop) {
        observer.disconnect()
        probe.remove()
        return
      }
      pendingT = now
      flip = !flip
      probe.style.width = flip ? '2px' : '1px'
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

async function stopSampler(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const state = (window as unknown as { __owBg154: { stop: boolean; frames: unknown[] } }).__owBg154
    state.stop = true
    return state.frames as Frame[]
  })
}

// 官方亮度曲线（`FadeColour`：线性时间、线性光插值）；从 `from` 到 0.5，期望值用 IEC 61966-2-1 分段曲线独立算，不 import 产品里的函数。
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
const outQuint = (t: number): number => 1 - (1 - t) ** 5

const CASES = [
  { name: '默认暗度 70%、无模糊', dim: 70, blur: 0 },
  { name: '暗度 45%、模糊 20%（σ 5）', dim: 45, blur: 20 },
] as const

for (const c of CASES) {
  test(`结算页背景进场起点 = 游玩结束时的实际状态，曲线照官方：${c.name}`, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await installFocusStub(page)
    await openLibraryWith(page, loaderOsz({ ...MAP, setId: MAP.setId + CASES.indexOf(c) }))
    await selectAutoplay(page)
    await applyBackgroundSettings(page, c.dim, c.blur)
    await startSampler(page)
    await startFromSelect(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
    // 800 ms 的模糊过渡走完再多采一会儿。
    await page.waitForTimeout(1500)
    const frames = await stopSampler(page)
    expect(errors).toEqual([])

    const firstResults = frames.findIndex((f) => f.results !== null)
    expect(firstResults, '采到了结算页背景').toBeGreaterThan(0)
    const lastPlay = [...frames.slice(0, firstResults)].reverse().find((f) => f.play !== null)
    expect(lastPlay, '结算页之前采到了游玩背景的读数（钩子 __owBackdropState）').toBeDefined()
    const play = lastPlay!.play!
    const entry = frames[firstResults]!.results!

    // 判据 1：第一帧 = 游玩最后一帧。
    expect(Math.abs(entry.brightness - play.brightness), `结算页第一帧亮度 ${entry.brightness}，游玩最后一帧 ${play.brightness}`).toBeLessThanOrEqual(0.02)
    expect(Math.abs(entry.blur - play.blur), `结算页第一帧模糊 ${entry.blur}，游玩最后一帧 ${play.blur}`).toBeLessThanOrEqual(0.5)
    // 前提不是退化的：起点既不是旧写法的默认外观（亮度 0.3、模糊 0），也不是终点。
    if (c.dim === 45) expect(play.brightness, '设置真的生效了（压暗 45% 且间奏减弱后，游玩背景比默认外观亮得多）').toBeGreaterThan(0.6)
    if (c.blur > 0) expect(play.blur, '游玩背景在模糊（0.2 × 25 = 5）').toBeCloseTo(5, 1)

    // 判据 3：曲线。采样取第一帧起到 1.3 s 之内。
    const t0 = frames[firstResults]!.t
    const series = frames.slice(firstResults).filter((f) => f.results !== null && f.t - t0 < 1300)
    const fromB = entry.brightness
    const a = toLinear(fromB)
    const b = toLinear(0.5)
    const brightnessSpec = {
      startAt: t0,
      durationMs: 250,
      from: fromB,
      to: 0.5,
      // 归一化后的曲线：(v − from) / (to − from) 随进度 p 的取值；线性时间、线性光插值。
      easing: (p: number) => (fromB === 0.5 ? 0 : (toSrgb(a + p * (b - a)) - fromB) / (0.5 - fromB)),
      startSlackMs: 250,
    }
    const brightnessFit = fitCurve(
      series.map((f) => ({ t: f.t, v: f.results!.brightness })),
      brightnessSpec,
    )
    const blurSpec = { startAt: t0, durationMs: 800, from: entry.blur, to: 10, easing: outQuint, startSlackMs: 250 }
    const blurFit = fitCurve(
      series.map((f) => ({ t: f.t, v: f.results!.blur })),
      blurSpec,
    )
    await saveReading(testInfo, `154-${c.dim}-${c.blur}`, { play, entry, brightnessFit: { ...brightnessFit, points: undefined }, blurFit: { ...blurFit, points: undefined }, series: series.map((f) => [Math.round(f.t - t0), f.results!.brightness, f.results!.blur]) })
    testInfo.annotations.push({ type: '154-fit', description: JSON.stringify({ play, entry, brightness: { startOffsetMs: brightnessFit.startOffsetMs, maxError: brightnessFit.maxError, n: brightnessFit.samplesInWindow }, blur: { startOffsetMs: blurFit.startOffsetMs, maxError: blurFit.maxError, n: blurFit.samplesInWindow } }) })

    if (fromB !== 0.5) {
      expect(brightnessFit.samplesInWindow, '亮度 250 ms 过渡里至少采到 2 帧').toBeGreaterThanOrEqual(2)
      expect(brightnessFit.maxError, `亮度曲线与官方的最大偏差（占变化量，起点偏移 ${brightnessFit.startOffsetMs} ms）`).toBeLessThanOrEqual(0.06)
    }
    if (entry.blur !== 10) {
      expect(blurFit.samplesInWindow, '模糊 800 ms 过渡里至少采到 4 帧').toBeGreaterThanOrEqual(4)
      expect(blurFit.maxError, `模糊曲线与官方 OutQuint 的最大偏差（占变化量，起点偏移 ${blurFit.startOffsetMs} ms）`).toBeLessThanOrEqual(0.08)
    }
    // 终点：99 钉下的目标。
    const end = series[series.length - 1]!.results!
    expect(end.blur).toBeCloseTo(10, 1)
    expect(end.brightness).toBeCloseTo(0.5, 2)
  })
}
