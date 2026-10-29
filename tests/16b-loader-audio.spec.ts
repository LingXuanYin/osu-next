// 16b S2：过渡屏的声音面——点唱机让位、一次只有一条音轨、进退场扫频。
//
// 「一次只有一条音轨」是 API 层的间接证据（`installTrackProbe` 包 `HTMLMediaElement.play/pause` 与 `AudioBufferSourceNode.start/stop`，
// 数「正在响」的元素），不是听出来的；扫频读数是 `BiquadFilterNode.frequency.value` 与 `ctx.currentTime` 配对采样、与 S1 的曲线函数
// 逐点比较（容差写在断言里），也不是听出来的。听感归 所有者（见票面验收 11 之后的说明）。
//
// 官方出处：`PlayerLoader.cs:634-639`（进场两个滤镜与曲线）、`:668-669`（退场回落）、`:411-427`（`OnSuspending`：摘滤镜）。

import { expect, test, type Page } from '@playwright/test'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installBiquadProbe,
  installFocusStub,
  installLoaderClock,
  installTrackProbe,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  readSweepFilters,
  readTrackProbe,
  startFromSelect,
  startSweepSampler,
  stopSweepSampler,
  sweepAttached,
  seenLoaderPhases,
  watchLoaderPhases,
  type SweepSample,
} from './helpers/loader16b'
import { useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { highPassCutoffAt, lowPassCutoffAt, MAX_LOWPASS_CUTOFF } from '../src/audio/trackFilters.ts'

test.setTimeout(150_000)

/** 读数与曲线比较的容差：时间轴上 ±40 ms（`ctx.currentTime` 是量子粒度，`value` 是渲染线程最近一次写回，两者各差几毫秒；40 ms 远大于这些，远小于曲线本身的尺度）。 */
const TIME_TOLERANCE_MS = 40

async function openFixture(page: Page): Promise<string[]> {
  // 这个文件里要么装手动时钟（`installLoaderClock`，排在这里之前），要么量真实时序（扫频读数、Esc 300 ms 内回落）：都不吃 `navigation.ts` 缺省的快进时钟。
  useRealLoaderClock(page)
  await installFocusStub(page)
  await page.addInitScript(installTrackProbe)
  await page.addInitScript(installBiquadProbe)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  return errors
}

test.describe('16b 过渡屏：点唱机与音轨', () => {
  // 拔线：`handleLoaderRelease` 里删掉 `jukebox.pause()` → 放行后点唱机与游玩曲目同时在响，`max` 变 2，红；
  // 把 `jukebox.pause()` 挪到 `playGate.release()` 之后 → 事件顺序里 `track-start` 先于 `media-pause`，红；
  // `beginPlay` 里开局就 `jukebox.pause()`（让位提前到进场）→ 过渡屏期间点唱机已经停了，「过渡屏期间点唱机仍在响」那条红。
  test('过渡屏期间点唱机继续响；放行时先让位再起播游玩曲目；任何时刻最多一条音轨', async ({ page }) => {
    await installLoaderClock(page)
    const errors = await openFixture(page)

    // 前提：选歌页上点唱机确实在响（否则「最多一条」什么也证明不了）。
    await expect
      .poll(async () => (await readTrackProbe(page)).events.filter((e) => e.type === 'media-play').length, { message: '选歌页上点唱机应当已经起播', timeout: 20_000 })
      .toBeGreaterThanOrEqual(1)
    const before = await readTrackProbe(page)
    expect(before.events.at(-1)?.soundingAfter, '开局之前恰有一条在响').toBe(1)

    await startFromSelect(page)
    await advanceToAssembled(page)
    const duringLoader = await readTrackProbe(page)
    expect(duringLoader.events.at(-1)?.soundingAfter, '过渡屏期间（含游玩屏装配完成之后）点唱机仍是唯一在响的音轨').toBe(1)
    expect(duringLoader.events.filter((e) => e.type === 'track-start'), '放行之前游玩曲目不能起播').toHaveLength(0)
    expect(duringLoader.events.filter((e) => e.type === 'media-pause').length, '放行之前点唱机没有被暂停').toBe(before.events.filter((e) => e.type === 'media-pause').length)

    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await expect.poll(async () => (await readTrackProbe(page)).events.some((e) => e.type === 'track-start'), { timeout: 10_000 }).toBe(true)
    const after = await readTrackProbe(page)
    expect(after.max, `任何事件之后同时在响的音轨数的最大值（事件：${JSON.stringify(after.events.map((e) => [e.type, e.soundingAfter]))}）`).toBeLessThanOrEqual(1)
    const firstStart = after.events.findIndex((e) => e.type === 'track-start')
    const lastPauseBeforeStart = after.events.slice(0, firstStart).findLastIndex((e) => e.type === 'media-pause')
    expect(lastPauseBeforeStart, '游玩曲目起播之前点唱机已经暂停').toBeGreaterThan(-1)
    expect(after.events[firstStart]?.soundingAfter, '游玩曲目起播之后恰有一条在响').toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：Esc 分支里调 `jukebox.pause()` → 退回选歌页后点唱机已停，红。
  test('Esc 退出：点唱机不停轨', async ({ page }) => {
    await installLoaderClock(page)
    const errors = await openFixture(page)
    await expect.poll(async () => (await readTrackProbe(page)).events.some((e) => e.type === 'media-play'), { timeout: 20_000 }).toBe(true)
    await startFromSelect(page)
    await advanceToAssembled(page)
    const beforeEsc = await readTrackProbe(page)

    await page.keyboard.press('Escape')
    await advanceLoaderClock(page, 300)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    const after = await readTrackProbe(page)
    expect(after.events.slice(beforeEsc.events.length).filter((e) => e.type === 'media-pause'), 'Esc 之后没有任何暂停').toHaveLength(0)
    expect(after.events.at(-1)?.soundingAfter, '回到选歌页：点唱机仍在响').toBe(1)
    expect(after.events.filter((e) => e.type === 'track-start'), '没放行就没有游玩曲目起播').toHaveLength(0)
    expect(errors).toEqual([])
  })
})

/** 把采样按「进场后经过毫秒」排好：起点取低通节点创建那一刻的 `ctx.currentTime`（与排程同一个同步段）。 */
function elapsedSeries(samples: readonly SweepSample[], kind: 'low' | 'high'): Array<{ elapsedMs: number; hz: number }> {
  const out: Array<{ elapsedMs: number; hz: number }> = []
  for (const sample of samples) {
    const reading = sample[kind]
    if (!reading) continue
    out.push({ elapsedMs: (reading.ctxSec - reading.createdSec) * 1000, hz: reading.hz })
  }
  return out
}

test.describe('16b 过渡屏：进场扫频读数（真实时钟）', () => {
  // 拔线：`scheduleEntry` 不调 → 低通停在 22049，红；挂接时不设直通值（`attach` 里删 `frequency.value = …`）→ `initialHz` 是缺省的 350，红；
  // `releaseLoaderSweep` 不调 `detachNow` → 放行后 `sweepAttached` 仍为真，红；低通终点 1000 改成别的 → 终值断言红。
  test('低通 22049 → 1000（OutQuint，650 ms）、高通 300 → 0（线性，1250 ms）；挂接时是直通值；放行即摘', async ({ page }) => {
    // 钉住「刚起的 AudioContext 时钟前 80 ms 不前进」：加载页第一帧的 `detachSettled()` 读到 `now === 排程起点`。
    // 旧判据在这种读数下把还停在直通值 22049 的低通当成「已走完」摘掉，整段下扫一次也没响（16b2 实测）。
    await page.addInitScript(() => {
      ;(window as unknown as { __owFreezeAudioClockMs: number }).__owFreezeAudioClockMs = 80
    })
    const errors = await openFixture(page)
    await startSweepSampler(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await watchLoaderPhases(page)
    await expect.poll(async () => (await readSweepFilters(page)).low !== null, { timeout: 5_000 }).toBe(true)

    expect(await sweepAttached(page), '进场时两个滤镜挂在 musicGain → musicBusOut 之间').toBe(true)
    const first = await readSweepFilters(page)
    // 产品挂接时第一次给 `frequency.value` 赋的值（直接读 setter 的入参）：直通值，不是 BiquadFilterNode 缺省的 350。
    expect(first.low?.assignedHz, '低通挂接时显式设成直通值 22049').toBe(MAX_LOWPASS_CUTOFF)
    expect(first.high?.assignedHz, '高通挂接时显式设成直通值 1').toBe(1)
    // 创建之后的微任务里读到的值：渲染线程可能已经按排程走了一两个量子，但绝不是缺省的 350（低通在 [1000, 22049]、高通在 [0, 300]）。
    expect(first.low?.initialHz ?? 0).toBeGreaterThanOrEqual(1000)
    expect(first.low?.initialHz ?? 0).toBeLessThanOrEqual(MAX_LOWPASS_CUTOFF)
    expect(first.high?.initialHz ?? 999).toBeLessThanOrEqual(300)

    // 过渡屏最早也要 1800 + 500 ms 才放行：这段时间里采样，直到 1.4 s 后（高通走完 1250 ms 之后）。
    await expect.poll(async () => ((await readSweepFilters(page)).low?.ctxSec ?? 0) - (first.low?.createdSec ?? 0), { timeout: 10_000 }).toBeGreaterThan(1.4)
    const settled = await readSweepFilters(page)
    expect(settled.low?.hz ?? 0, '650 ms 之后低通停在 1000 Hz').toBeGreaterThan(995)
    expect(settled.low?.hz ?? 0).toBeLessThan(1005)

    // 采样与曲线比较。
    const samples = await stopSweepSampler(page)
    const lows = elapsedSeries(samples, 'low').filter((s) => s.elapsedMs > 0 && s.elapsedMs < 1700)
    const highs = elapsedSeries(samples, 'high').filter((s) => s.elapsedMs > 0 && s.elapsedMs < 1200)
    expect(lows.length, '低通采样点数').toBeGreaterThan(20)
    expect(highs.length, '高通采样点数').toBeGreaterThan(20)
    let worstLow = 0
    for (const s of lows) {
      const upper = lowPassCutoffAt(s.elapsedMs - TIME_TOLERANCE_MS)
      const lower = lowPassCutoffAt(s.elapsedMs + TIME_TOLERANCE_MS)
      expect(s.hz, `低通 @${s.elapsedMs.toFixed(0)} ms 应在 [${lower.toFixed(0)}, ${upper.toFixed(0)}]`).toBeGreaterThanOrEqual(lower - 1)
      expect(s.hz).toBeLessThanOrEqual(upper + 1)
      worstLow = Math.max(worstLow, Math.abs(s.hz - lowPassCutoffAt(s.elapsedMs)))
    }
    let worstHigh = 0
    for (const s of highs) {
      // 起点之前的 1 Hz 是挂接时的直通值；曲线在 t=0 瞬时跳到 300，所以容差窗的上沿在 t<容差时取 t=0 的 300，不取起点之前的 1。
      const upper = highPassCutoffAt(Math.max(0, s.elapsedMs - TIME_TOLERANCE_MS))
      const lower = highPassCutoffAt(s.elapsedMs + TIME_TOLERANCE_MS)
      expect(s.hz, `高通 @${s.elapsedMs.toFixed(0)} ms 应在 [${lower.toFixed(1)}, ${upper.toFixed(1)}]`).toBeGreaterThanOrEqual(lower - 0.5)
      expect(s.hz).toBeLessThanOrEqual(upper + 0.5)
      worstHigh = Math.max(worstHigh, Math.abs(s.hz - highPassCutoffAt(s.elapsedMs)))
    }
    test.info().annotations.push({ type: 'sweep-readings', description: `采样：低通 ${lows.length} 点 / 高通 ${highs.length} 点；与曲线中心值的最大差：低通 ${worstLow.toFixed(1)} Hz，高通 ${worstHigh.toFixed(2)} Hz；容差 ±${TIME_TOLERANCE_MS} ms` })

    // 放行：摘掉滤镜。
    // `released` 只持续约 300 ms，轮询会漏：等卸载，再读页内记下的相位。
    await loaderRoot(page).waitFor({ state: 'detached', timeout: 60_000 })
    expect(await seenLoaderPhases(page), '过渡屏走过 released（放行）才卸载').toContain('released')
    expect(await sweepAttached(page), '放行之后滤镜已摘').toBe(false)
    await waitForGameplayPlaying(page)
    expect(errors).toEqual([])
  })
})

test.describe('16b 过渡屏：Esc 退场扫频（真实时钟）', () => {
  for (const delayMs of [0, 120, 240]) {
    // 拔线：`scheduleExit` 不调 → Esc 之后滤镜不回落（终值仍是 1000 Hz），红；`exitLoaderSweep` 里 `setInterval` 不收尾 → `sweepAttached` 一直为真，红。
    test(`进场 ${delayMs} ms 内按 Esc：不抛 NotSupportedError，300 ms 回到不生效并摘掉`, async ({ page }) => {
      const errors = await openFixture(page)
      await startFromSelect(page)
      await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
      await expect.poll(async () => (await readSweepFilters(page)).low !== null, { timeout: 5_000 }).toBe(true)
      await startSweepSampler(page)

      // 等到进场后 `delayMs`（滤镜自己的 ctx 时间），然后在同一帧里发 Esc。
      const escElapsed = await page.evaluate(
        (delay) =>
          new Promise<number>((resolve) => {
            const read = (window as unknown as { __owReadSweep: () => { low: { ctxSec: number; createdSec: number } | null } }).__owReadSweep
            const tick = (): void => {
              const low = read().low
              if (low && (low.ctxSec - low.createdSec) * 1000 >= delay) {
                const elapsed = (low.ctxSec - low.createdSec) * 1000
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
                resolve(elapsed)
              } else requestAnimationFrame(tick)
            }
            tick()
          }),
        delayMs,
      )
      expect(escElapsed, 'Esc 确实落在进场 300 ms 之内（读的是发 Esc 那一刻滤镜自己的 ctx 时间）').toBeLessThan(300)

      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
      await expect.poll(() => sweepAttached(page), { timeout: 5_000, message: '退场走完后滤镜被摘掉' }).toBe(false)
      const samples = await stopSweepSampler(page)
      const lows = elapsedSeries(samples, 'low')
      const finalLow = lows.at(-1)?.hz ?? 0
      expect(finalLow, '退场结束：低通回到直通值（不再闷）').toBeGreaterThan(MAX_LOWPASS_CUTOFF - 5)
      const finalHigh = elapsedSeries(samples, 'high').at(-1)?.hz ?? 99
      expect(finalHigh, '退场结束：高通回到 0 附近').toBeLessThan(2)
      // 退场期间低通单调不降（容差 50 Hz，采样与渲染线程的写回差几毫秒）。
      const afterEsc = lows.filter((s) => s.elapsedMs >= escElapsed + 10)
      for (let i = 1; i < afterEsc.length; i++) expect(afterEsc[i]!.hz, `低通在 Esc 之后不应回头（@${afterEsc[i]!.elapsedMs.toFixed(0)} ms）`).toBeGreaterThanOrEqual(afterEsc[i - 1]!.hz - 50)
      test.info().annotations.push({ type: 'esc-sweep', description: `Esc @${escElapsed.toFixed(0)} ms；退场后低通终值 ${finalLow.toFixed(0)} Hz，高通终值 ${finalHigh.toFixed(2)} Hz；采样 ${lows.length} 点` })
      expect(errors).toEqual([])
    })
  }

  // 浏览器 API 层的直接检查：`cancelAndHoldAtTime` 之后接 `setValueCurveAtTime` 在进场曲线的各个相位上是否抛错。
  // 产品的 Esc 用例走的就是这个序列；这里把「抛不抛」与「抛的是什么」读出来，不依赖产品代码有没有 try/catch。
  test('API：进场曲线进行中 / 刚开始 / 走完之后，cancelAndHoldAtTime + setValueCurveAtTime 都不抛', async ({ page }) => {
    await page.goto('/')
    const result = await page.evaluate(async () => {
      const out: Array<{ offsetMs: number; threw: string | null; valueAfter: number }> = []
      for (const offsetMs of [0, 1, 100, 300, 649, 650, 700, 1500]) {
        const ctx = new AudioContext()
        await ctx.resume()
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = 22049
        const start = ctx.currentTime
        const entry = new Float32Array(64)
        for (let i = 0; i < 64; i++) entry[i] = 22049 + (1000 - 22049) * (1 - (1 - i / 63) ** 5)
        filter.frequency.setValueCurveAtTime(entry, start, 0.65)
        const at = start + offsetMs / 1000
        let threw: string | null = null
        try {
          filter.frequency.cancelAndHoldAtTime(at)
          const exit = new Float32Array(64)
          for (let i = 0; i < 64; i++) exit[i] = 1000 + (22049 - 1000) * (i / 63)
          filter.frequency.setValueCurveAtTime(exit, at, 0.3)
        } catch (err) {
          threw = `${(err as Error).name}: ${(err as Error).message}`
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
        out.push({ offsetMs, threw, valueAfter: filter.frequency.value })
        await ctx.close()
      }
      return out
    })
    test.info().annotations.push({ type: 'api-probe', description: JSON.stringify(result) })
    for (const row of result) expect(row.threw, `offset ${row.offsetMs} ms`).toBeNull()
  })
})
