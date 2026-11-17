// 103：失败演出的高低通整局串在音乐通路上，不生效时必须严格恒等；扫频写进低通参数的值夹到 0.45 × sampleRate（E2E，真实 Chromium）。合同：`.scratch/rebuild/issues/103-fail-animation-filters-not-identity.md` 文末分诊。
// 官方（pinned-b11b274d）：`FailAnimationContainer.cs:88-89`、`AudioFilter.cs:68-81`（构造 22049 / 1，随后摘除）、`:87-103`（`Cutoff >= 22049` / `<= 1` 时摘除）、`:125-126`；`ReplayFailIndicator.cs:65`。
// 官方不生效时滤镜不在混音器上；本仓不断开重接（63 的结论），停在 Chromium 把系数设成恒等的截止上：低通 sampleRate / 2、高通 0。
// 期望值手算：写进参数的低通上限 = 0.45 × sampleRate（44.1 kHz 为 19845）；静息值 = sampleRate / 2。
//
// 运行：node tools/local/e2e.mjs c-play4 42813 --gpu tests/103-fail-filter-rest.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { failerOsz } from './helpers/failFixtures'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, type WatchFixture } from './helpers/watch27'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const FIXTURE_LIVE: WatchFixture = { mode: 'osu', setId: 948103, label: '103 live', objectTimes: evenTimes(20_000, 2_000, 12), audioMs: 60_000 }

interface FilterReading {
  lowpassHz: number | null
  highpassHz: number | null
  lowpassStartHz: number
}

const readFilters = (page: Page): Promise<FilterReading> =>
  page.evaluate(() => (window as unknown as { __owReplayFailAudioProbe: () => FilterReading }).__owReplayFailAudioProbe())

const sampleRateOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __owReplayFailAudioCtx: () => AudioContext }).__owReplayFailAudioCtx().sampleRate)

test.describe('103：失败演出滤波器的静息值与扫频夹值', () => {
  test('失败之前：低通停在 sampleRate / 2、高通停在 0；这两个值在离线渲染里逐样本恒等', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importWatchFixture(page, FIXTURE_LIVE)
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await waitForGameplayPlaying(page)

    const sampleRate = await sampleRateOf(page)
    const rest = await readFilters(page)
    expect(rest.lowpassHz, `低通静息值（采样率 ${sampleRate}）：恒等截止 sampleRate / 2，不是 22049`).toBe(sampleRate / 2)
    expect(rest.highpassHz, '高通静息值：0，不是 1').toBe(0)
    expect(rest.lowpassStartHz, '模型起点不变：sampleRate / 2 − 1（44.1 kHz 下即官方 22049）').toBe(sampleRate / 2 - 1)

    // 离线渲染：用读到的这两个值各建一个滤波器、串起来，白噪声过去，输出必须与输入逐样本相等（差 < 1e-7）。
    const maxDiff = await page.evaluate(
      async ({ sr, low, high }) => {
        const frames = sr
        const offline = new OfflineAudioContext(1, frames, sr)
        const buffer = offline.createBuffer(1, frames, sr)
        const data = buffer.getChannelData(0)
        let seed = 12345
        for (let i = 0; i < frames; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0
          data[i] = (seed / 0xffffffff) * 2 - 1
        }
        const source = offline.createBufferSource()
        source.buffer = buffer
        const lowpass = offline.createBiquadFilter()
        lowpass.type = 'lowpass'
        lowpass.frequency.value = low
        const highpass = offline.createBiquadFilter()
        highpass.type = 'highpass'
        highpass.frequency.value = high
        source.connect(lowpass)
        lowpass.connect(highpass)
        highpass.connect(offline.destination)
        source.start()
        const out = (await offline.startRendering()).getChannelData(0)
        let worst = 0
        for (let i = 0; i < frames; i++) worst = Math.max(worst, Math.abs(out[i]! - data[i]!))
        return worst
      },
      { sr: sampleRate, low: rest.lowpassHz!, high: rest.highpassHz! },
    )
    test.info().annotations.push({ type: 'reading', description: `静息链 ${sampleRate} Hz：低通 ${rest.lowpassHz}、高通 ${rest.highpassHz}；离线 1 s 白噪声，最大逐样本差 ${maxDiff}` })
    expect(maxDiff, '静息链输出与输入逐样本相等').toBeLessThan(1e-7)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('实况失败扫频：写进低通参数的值从不超过 0.45 × sampleRate，并走到 300 Hz', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })

    // 页面里逐帧采样低通与高通的参数读数，直到失败演出走完（2.5 s）后再多采一会儿。
    const samples = await page.evaluate(
      () =>
        new Promise<Array<{ state: string; low: number; high: number }>>((resolve) => {
          const out: Array<{ state: string; low: number; high: number }> = []
          const probe = (window as unknown as { __owReplayFailAudioProbe: () => { lowpassHz: number; highpassHz: number } }).__owReplayFailAudioProbe
          let failingSince = 0
          const frame = (): void => {
            const state = document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? 'gone'
            const reading = probe()
            out.push({ state, low: reading.lowpassHz, high: reading.highpassHz })
            if (state === 'failing' && failingSince === 0) failingSince = performance.now()
            const finished = failingSince !== 0 && performance.now() - failingSince > 3200
            if (finished || performance.now() > 60_000 + 0) resolve(out)
            else requestAnimationFrame(frame)
          }
          frame()
        }),
    )
    const sampleRate = await sampleRateOf(page)
    const cap = 0.45 * sampleRate
    const failing = samples.filter((s) => s.state === 'failing')
    expect(failing.length, '采到了失败演出期间的读数').toBeGreaterThan(10)
    // `data-play-state` 变成 failing 的头几帧，扫频的自动化还没被音频线程接走，读到的仍是静息值（恰好 sampleRate / 2，恒等）：那不是扫频值，不参与夹值的判断。
    // 本机读到过这几帧（远端没有）；旧实现的起点是 22049 / sampleRate/2 − 1，不等于静息值，照样会被这条抓到。
    const swept = failing.filter((s) => s.low !== sampleRate / 2)
    expect(swept.length, '采到了扫频期间的读数').toBeGreaterThan(10)
    const peak = Math.max(...swept.map((s) => s.low))
    test.info().annotations.push({ type: 'reading', description: `${sampleRate} Hz：演出期间低通读数峰值 ${peak} Hz（上限 ${cap} Hz）；末读数 ${failing[failing.length - 1]!.low} Hz` })
    expect(peak, `扫频期间低通读数不超过 0.45 × sampleRate（${cap}）`).toBeLessThanOrEqual(cap + 1e-3)
    expect(failing[failing.length - 1]!.low, '扫频走到 300 Hz').toBeCloseTo(300, 0)
    // 失败之前（playing 读数）：静息值。
    const before = samples.filter((s) => s.state === 'playing')
    expect(before.length).toBeGreaterThan(0)
    expect(before.every((s) => s.low === sampleRate / 2 && s.high === 0), '失败之前每一帧都是静息值').toBe(true)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
