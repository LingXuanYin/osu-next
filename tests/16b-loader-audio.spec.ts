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

/** 有读数之后的采样的平均间隔（ms）：采样器每个 rAF 取一次，这就是这次运行里帧循环的实测节拍（平均，长帧也算进去）。 */
function meanFrameGapMs(samples: readonly SweepSample[]): number {
  const at = samples.filter((s) => s.low !== null || s.high !== null).map((s) => s.at)
  if (at.length < 2) return Number.NaN
  return (at[at.length - 1]! - at[0]!) / (at.length - 1)
}

/** 滤镜被摘那一刻的记录（只存每个滤镜最后一次被拆下来时的截止频率）。 */
type DetachRecord = { lowpass?: { hz: number; ctxSec: number }; highpass?: { hz: number; ctxSec: number } }

/**
 * 滤镜被摘那一刻同步记一笔（D389-a）：产品把滤镜从链上摘掉时，`trackFilters.ts` 的 `#rewire()` 会先 `disconnect` 掉旧边；这里包一层 `AudioNode.disconnect`，
 * 拆之前读一次滤镜自己的截止频率。摘掉之后链上不再调用它，所以每个滤镜的最后一次记录就是摘掉那一刻的值。只在 spec 里装，不动 helper。
 * 会被序列化进浏览器，不能引用外部标识符。
 */
function installSweepDetachProbe(): void {
  const w = window as unknown as { __owSweepDetach: Record<string, { hz: number; ctxSec: number }> }
  w.__owSweepDetach = {}
  const sweepQ = 20 * Math.log10(0.7)
  const proto = AudioNode.prototype as unknown as { disconnect: (...args: unknown[]) => void }
  const original = proto.disconnect
  proto.disconnect = function (this: AudioNode, ...args: unknown[]): void {
    if (this instanceof BiquadFilterNode && Math.abs(this.Q.value - sweepQ) < 1e-3) {
      w.__owSweepDetach[this.type] = { hz: this.frequency.value, ctxSec: this.context.currentTime }
    }
    original.apply(this, args)
  }
}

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
  // 拔线：`scheduleEntry` 不调 → 低通停在 22049，红；挂接时不设直通值（`attach` 里删 `frequency.value = …`）→ `initialHz` 是缺省的 350，红；低通终点 1000 改成别的 → 终值断言红。
  // `releaseLoaderSweep` 不调 `detachNow` → 红（副本 ×2，「放行之后滤镜已摘」）：进场曲线的低通停在 1000 Hz、不是直通值，每帧的 tick 摘不掉它，只有放行或退场才摘。钩子修复之前这一根是绿的（钩子只看 `chain`，放行时已清空）；修复后由 `loaderSweep.ts` 的 `hookChain` 与单测「放行之后钩子报告不在链上」守住（同一变异：修复前的钩子单测绿，修复后红，段 A2 实测）。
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
    // 103：这里断言的 22049 / 1 是挂接那一刻的赋值，之后马上被 `scheduleEntry` 排的进场曲线（低通首点夹到 0.45 × sampleRate、高通 300）盖住，`loaderSweep.ts:54-56` 在同一段同步代码里先挂接再排程，
    // 所以听不到这个值。靠的是「挂接与排程同步」：以后两者一旦拆开（中间让出事件循环），22049 会停在参数上而它在 44.1 kHz 下并不恒等（63 的探针，最大逐样本差 0.0053）；
    // 到那时挂接的赋值要改成恒等值（`lowpassIdentityHz(sampleRate)` 与 `HIGHPASS_IDENTITY_HZ`），这两条断言同步改成 sampleRate / 2 与 0。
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
    // 采样门槛从本次运行实测的帧间隔推出（不写死点数）：采样器每个 rAF 取一次，健康时窗口内的采样数 ≈ 窗口长 ÷ 本次运行的平均帧间隔。
    // 门槛取其一半：容许丢掉一半的帧（过渡屏期间长帧常见，中位 43–65 ms、最长 207 ms），但抓得住采样器停摆。曲线的逐点判据不受影响。
    const gapMs = meanFrameGapMs(samples)
    const minLows = Math.floor(1700 / gapMs / 2)
    const minHighs = Math.floor(1200 / gapMs / 2)
    expect(lows.length, `低通采样点数（门槛 ≥ ${minLows}，本次平均帧间隔 ${gapMs.toFixed(1)} ms）`).toBeGreaterThanOrEqual(minLows)
    expect(highs.length, `高通采样点数（门槛 ≥ ${minHighs}，本次平均帧间隔 ${gapMs.toFixed(1)} ms）`).toBeGreaterThanOrEqual(minHighs)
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
    // 拔线：`scheduleExit` 不调 → Esc 之后滤镜不回落（终值仍是 1000 Hz），红；`exitLoaderSweep` 里的收尾间隔不收尾 → 只有每帧的 `tickLoaderSweep`（PlayerLoader.svelte:303）也没摘时才红（副本 ×10 ×3：26/30 绿、4/30 红）；间隔那一根的确定性覆盖见下面「加载页先卸载」那条用例。
    test(`进场 ${delayMs} ms 内按 Esc：不抛 NotSupportedError，300 ms 回到不生效并摘掉`, async ({ page }) => {
      await page.addInitScript(installSweepDetachProbe)
      const errors = await openFixture(page)

      // 前提「Esc 落在进场 300 ms 之内」按帧取样，遇到长帧会超（D389-a）：超了就换一次相位重来（最多三次）；每次超出都写 annotation，不当成红。
      // 相位没等到（进场期间没看到滤镜，或者加载屏已经走掉了还没发 Esc）也重来：回选歌页重开一次，写 annotation esc-missed。
      let escElapsed = Number.NaN
      let samples: SweepSample[] = []
      let attempts = 0
      let missed = false
      for (let attempt = 1; attempt <= 3; attempt++) {
        attempts = attempt
        if (missed) {
          await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
          missed = false
        }
        await page.evaluate(() => {
          ;(window as unknown as { __owSweepDetach: unknown }).__owSweepDetach = {}
        })
        await startSweepSampler(page)

        // 页内计时先装好（不经 Playwright 的轮询：轮询的延迟会把 Esc 推到进场一两秒之后，重试里就是这样超的）：
        // 只看这一次之后新建的低通扫频节点（`__owReadSweep` 取的是第一个匹配的，同一页面重试时会拿到上一次的节点），
        // 到它自己的 ctx 时间 `delayMs` 时，在同一帧里发 Esc。计时仍挂在 rAF 上（相位最准：setInterval 版本超出 14/30，rAF 版本 0/30）；
        // 15 s 的 setTimeout 兜底：加载屏已经走了还没发 Esc，或者帧一直不来，都记下页内状态（esc-missed），不挂着。
        const escAt = page.evaluate(
          (delay) =>
            new Promise<number>((resolve) => {
              const w = window as unknown as { __owBiquads: BiquadFilterNode[]; __owBiquadCreated: number[]; __owEscCtxSec?: number; __owEscDiag?: string }
              const isSweepLow = (n: BiquadFilterNode | undefined): boolean => n !== undefined && n.type === 'lowpass' && Math.abs(n.Q.value - 20 * Math.log10(0.7)) < 1e-3
              const before = w.__owBiquads.length
              let sawLoader = false
              let lastElapsed = Number.NaN
              let done = false
              const newSweepIndex = (): number => {
                let i = before
                while (i < w.__owBiquads.length && !isSweepLow(w.__owBiquads[i])) i++
                return i
              }
              const finish = (value: number, diag: string | null): void => {
                if (done) return
                done = true
                window.clearTimeout(deadline)
                if (diag !== null) w.__owEscDiag = diag
                resolve(value)
              }
              const diagnose = (present: boolean, node: BiquadFilterNode | undefined): string =>
                JSON.stringify({ sawLoader, loaderNow: present, newNodes: w.__owBiquads.length - before, ctxState: node?.context.state ?? 'none', lastElapsedMs: Math.round(lastElapsed) })
              const deadline = window.setTimeout(() => {
                const present = document.querySelector('[data-testid="player-loader"]') !== null
                finish(Number.NaN, diagnose(present, w.__owBiquads[newSweepIndex()]))
              }, 15000)
              const tick = (): void => {
                if (done) return
                const present = document.querySelector('[data-testid="player-loader"]') !== null
                sawLoader = sawLoader || present
                const i = newSweepIndex()
                const node = w.__owBiquads[i]
                if (node) {
                  lastElapsed = (node.context.currentTime - w.__owBiquadCreated[i]!) * 1000
                  if (lastElapsed >= delay) {
                    w.__owEscCtxSec = node.context.currentTime
                    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
                    finish(lastElapsed, null)
                    return
                  }
                }
                if (sawLoader && !present) {
                  finish(Number.NaN, diagnose(present, node))
                  return
                }
                requestAnimationFrame(tick)
              }
              tick()
            }),
          delayMs,
        )
        await startFromSelect(page)
        await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
        escElapsed = await escAt
        if (Number.isNaN(escElapsed)) {
          missed = true
          const diag = await page.evaluate(() => (window as unknown as { __owEscDiag?: string }).__owEscDiag ?? '')
          test.info().annotations.push({ type: 'esc-missed', description: `第 ${attempt} 次：进场期间没有等到 ${delayMs} ms 的相位（${diag}）${attempt < 3 ? '，回选歌页重来' : '，三次都没等到'}` })
          continue
        }

        await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
        await expect.poll(() => sweepAttached(page), { timeout: 5_000, message: '退场走完后滤镜被摘掉' }).toBe(false)
        samples = await stopSweepSampler(page)
        if (escElapsed < 300) break
        test.info().annotations.push({ type: 'esc-phase-overshoot', description: `第 ${attempt} 次：Esc 落在 ${escElapsed.toFixed(0)} ms（≥ 300 ms，长帧）${attempt < 3 ? '，换一次相位重来' : '，三次都超：照常验证退场，前提不计'}` })
      }
      expect(escElapsed, '三次都没等到进场期间的 Esc 相位（见 esc-missed 注解）').not.toBeNaN()

      // 终值取滤镜被摘那一刻同步记下的值（产品摘滤镜时调用 `AudioNode.disconnect`，探针在拆之前读截止频率），不靠采样碰巧落在退场末尾（D389-a）。
      const detach = await page.evaluate(() => (window as unknown as { __owSweepDetach: DetachRecord }).__owSweepDetach)
      // 诊断（annotation，不判红）：摘滤镜时距 Esc 过了多少音频时间，被摘那一刻的高通读数。墙钟兜底摘掉时，音频时间还没走完退场曲线。
      const escCtx = await page.evaluate(() => (window as unknown as { __owEscCtxSec?: number }).__owEscCtxSec ?? Number.NaN)
      const lowMs = ((detach.lowpass?.ctxSec ?? Number.NaN) - escCtx) * 1000
      const highMs = ((detach.highpass?.ctxSec ?? Number.NaN) - escCtx) * 1000
      test.info().annotations.push({
        type: 'esc-detach-timing',
        description: `摘低通距 Esc ${lowMs.toFixed(0)} ms、摘高通距 Esc ${highMs.toFixed(0)} ms；被摘那一刻高通 ${detach.highpass?.hz.toFixed(2) ?? '无'} Hz`,
      })
      expect(detach.lowpass, '滤镜被摘时记到了低通').toBeDefined()
      expect(detach.highpass, '滤镜被摘时记到了高通').toBeDefined()
      const finalLow = detach.lowpass?.hz ?? 0
      const finalHigh = detach.highpass?.hz ?? 99
      // 摘掉那一刻两个滤镜都已经在听不见的那一侧：低通 ≥ 20 kHz（可听上限），高通 < 20 Hz（可听下限）；产品也是这样声称「摘掉不改声音」。
      // 摘除的两条路（模型到达直通，音频时间约 299–300 ms；墙钟兜底，700 ms）都按这个判，不按音频时间分支。
      // 读数来自音频参数，它比产品的模型滞后：高通有一次残余 9.77 Hz（无负载），低通在负载下有两次在 Esc 后 12 ms 早摘，读数 20243、21552 Hz。
      // 这两次判的是可听范围，不是「严格回到 22049」：20 kHz 以上听不出，按严格口径它们会红，红的不是听得见的东西。
      expect(finalLow, '摘掉那一刻低通已经在可听上限（20 kHz）之上').toBeGreaterThanOrEqual(20000)
      expect(finalHigh, '摘掉那一刻高通已经在可听下限（20 Hz）之下').toBeLessThan(20)
      const lows = elapsedSeries(samples, 'low')
      // 退场期间低通单调不降（容差 50 Hz，采样与渲染线程的写回差几毫秒）。
      const afterEsc = lows.filter((s) => s.elapsedMs >= escElapsed + 10)
      for (let i = 1; i < afterEsc.length; i++) expect(afterEsc[i]!.hz, `低通在 Esc 之后不应回头（@${afterEsc[i]!.elapsedMs.toFixed(0)} ms）`).toBeGreaterThanOrEqual(afterEsc[i - 1]!.hz - 50)
      test.info().annotations.push({ type: 'esc-sweep', description: `Esc @${escElapsed.toFixed(0)} ms（第 ${attempts} 次相位）；被摘那一刻低通 ${finalLow.toFixed(0)} Hz、高通 ${finalHigh.toFixed(2)} Hz；采样 ${lows.length} 点` })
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

// D389-a 的间隔收尾那一根：加载页卸载之后，只剩 `exitLoaderSweep` 的收尾间隔能摘滤镜（`tickLoaderSweep` 只在加载页还在时每帧跑）。
// 上面的 Esc 用例用真实时钟，加载页的退场与音频退场同时走完，每帧的 tick 通常先摘掉，间隔那一根只剩 4/30 红。
// 这一条用手动时钟：Esc 之后在同一段同步代码里把加载页时钟推过退场，加载页下一帧就走完退场、回选歌页。
// 前提是「卸载那一刻两个滤镜还挂在链上」（158）：此后没有每帧的 tick，能摘滤镜的只剩收尾间隔。前提由 MutationObserver 在加载页离开 DOM 的那一刻同步读
// `__owLoaderFilterAttached()` 记下，不用「卸载距 Esc 的音频时间 < 300 ms」代替它：回选歌页那一帧要重挂选歌页，主线程被占 200-580 ms（远端实测），
// 观察器的读数因此总是晚于 300 ms；而这段时间里加载页的帧与收尾间隔同样被堵着，tick 并没有机会摘，音频时间读数与「tick 能不能摘」无关。
// 卸载那一刻已经摘掉了（每帧 tick 或收尾间隔先到）就没测到要测的相位，重来（最多三次，每次写 annotation `detached-before-unmount`）。
// 等卸载要等到观察器真的记到了它：选歌页在过渡屏期间一直挂着（`selectLeaving`），`song-select` 可见不等于加载页已卸载（158 之前读在卸载之前，读到 NaN）。
// 拔线 `d389a-interval-never-finishes`（收尾间隔里的 `detachSettled` 与墙钟兜底都拿掉）：卸载之后没有任何路径摘滤镜，红。
test.describe('16b 过渡屏：Esc 之后加载页先卸载（手动时钟）', () => {
  test('进场中按 Esc，加载页在滤镜摘掉之前卸载：之后仍由收尾间隔把两个滤镜摘掉，摘掉那一刻在可听范围之外', async ({ page }) => {
    await page.addInitScript(installSweepDetachProbe)
    await installLoaderClock(page)
    const errors = await openFixture(page)

    let attachedAtUnmount = false
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (attempt > 1) await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
      await page.evaluate(() => {
        ;(window as unknown as { __owSweepDetach: unknown }).__owSweepDetach = {}
      })
      await startFromSelect(page)
      await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
      await expect.poll(() => sweepAttached(page), { timeout: 5_000, message: '进场时滤镜挂在链上' }).toBe(true)

      // 同一段同步代码里：记下 Esc 时的音频时间，装上卸载观察器，发 Esc，再把加载页时钟推过退场（1000 ms，远超退场所需）。
      // 观察器在加载页离开 DOM 的那一刻（微任务，早于任何计时器）记下音频时间与「滤镜是否还挂着」。
      await page.evaluate(() => {
        const w = window as unknown as {
          __owBiquads: BiquadFilterNode[]
          __owLoaderClockState: { t: number }
          __owLoaderFilterAttached?: () => boolean
          __owEscSec?: number
          __owUnmountSec?: number
          __owAttachedAtUnmount?: boolean
        }
        const sweepQ = 20 * Math.log10(0.7)
        let low: BiquadFilterNode | undefined
        for (let i = w.__owBiquads.length - 1; i >= 0; i--) {
          const node = w.__owBiquads[i]!
          if (node.type === 'lowpass' && Math.abs(node.Q.value - sweepQ) < 1e-3) {
            low = node
            break
          }
        }
        const ctx = low!.context
        w.__owEscSec = ctx.currentTime
        w.__owUnmountSec = undefined
        w.__owAttachedAtUnmount = undefined
        const observer = new MutationObserver(() => {
          if (document.querySelector('[data-testid="player-loader"]') === null) {
            w.__owUnmountSec = ctx.currentTime
            w.__owAttachedAtUnmount = w.__owLoaderFilterAttached?.() ?? false
            observer.disconnect()
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        w.__owLoaderClockState.t += 1000
      })
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __owUnmountSec?: number }).__owUnmountSec !== undefined), { timeout: 10_000, message: '加载页卸载（观察器记到了）' })
        .toBe(true)
      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
      const seen = await page.evaluate(() => {
        const w = window as unknown as { __owEscSec?: number; __owUnmountSec?: number; __owAttachedAtUnmount?: boolean }
        return { lateMs: ((w.__owUnmountSec ?? Number.NaN) - (w.__owEscSec ?? Number.NaN)) * 1000, attached: w.__owAttachedAtUnmount === true }
      })
      attachedAtUnmount = seen.attached
      test.info().annotations.push({ type: 'unmount-timing', description: `第 ${attempt} 次：加载页卸载距 Esc ${seen.lateMs.toFixed(0)} ms；卸载那一刻滤镜${seen.attached ? '还挂着' : '已经摘掉'}` })
      if (attachedAtUnmount) break
      test.info().annotations.push({ type: 'detached-before-unmount', description: `第 ${attempt} 次：卸载之前滤镜已经摘掉${attempt < 3 ? '，重来' : '，三次都先摘'}` })
    }
    expect(attachedAtUnmount, '三次都没有在滤镜还挂着的时候卸载加载页（见 detached-before-unmount 注解）').toBe(true)

    // 卸载之后没有每帧的 tick：摘掉只能来自收尾间隔（或墙钟兜底）。
    await expect.poll(() => sweepAttached(page), { timeout: 5_000, message: '加载页卸载之后，收尾间隔把两个滤镜摘掉' }).toBe(false)
    const detach = await page.evaluate(() => (window as unknown as { __owSweepDetach: DetachRecord }).__owSweepDetach)
    expect(detach.lowpass, '滤镜被摘时记到了低通').toBeDefined()
    expect(detach.highpass, '滤镜被摘时记到了高通').toBeDefined()
    expect(detach.lowpass?.hz ?? 0, '摘掉那一刻低通已经在可听上限（20 kHz）之上').toBeGreaterThanOrEqual(20000)
    expect(detach.highpass?.hz ?? 99, '摘掉那一刻高通已经在可听下限（20 Hz）之下').toBeLessThan(20)
    expect(errors).toEqual([])
  })
})

