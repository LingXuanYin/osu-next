// 23c：变速不变调（DT / HT 的 Adjust pitch）的端到端。全部从真实入口走：首页 → 选歌页 → 导入夹具 → Mods 浮层点芯片
// （要变调时展开定制区勾上「Adjust pitch」）→ 开局。
//
// 契约（票面 `.scratch/rebuild/issues/23c-pitch-preservation.md`）：
//   · 验收 3：DT / HT 默认档听感不变调——客观判据是主音轨输出的基频：在出声的那条 `AudioBufferSourceNode` 上并接一个 `AnalyserNode`
//     （32768 点 FFT、无平滑，峰值做抛物线插值），基频与 1.0x（不开 mod）时的基频相差不超过 1%；
//   · 验收 5：勾上 Adjust pitch 后基频随速率变（DT ×1.5）；
//   · 验收 4：DT 打一局，时间伸缩与不伸缩（Adjust pitch）两局的判定结果逐条相同。点击按音轨时基（`helpers/trackTime.ts`，从出声 source 的
//     起播参数还原可听位置；伸缩音轨上乘回 tempo）等到每个物件的时刻、在同一帧里自旋到位再派发；每次派发时判定时钟与可听位置之差
//     不超过插值容差；
//   · CPU 代价：在真实游玩加载里给时间伸缩的 worker 计时（3 分钟立体声），读数写进 annotations。
//
// 夹具音轨由本文件自己合成（恒幅正弦，16-bit PCM WAV），不用 `failFixtures.ts` 的 `silentWav`：那份带指数衰减，后半段幅度太低。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildRateFixtureOsu, type CircleFixture } from './helpers/failFixtures'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { ALLOWABLE_ERROR_MS } from '../src/engine/clockInterpolation.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 16-bit PCM WAV（交错多声道）。 */
function wav(channels: readonly Float32Array[], sampleRate: number): Uint8Array {
  const n = channels[0]!.length
  const ch = channels.length
  const bytes = new Uint8Array(44 + n * ch * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) bytes[offset + i] = s.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + n * ch * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, ch, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * ch * 2, true)
  view.setUint16(32, ch * 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, n * ch * 2, true)
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) view.setInt16(44 + (i * ch + c) * 2, Math.round(Math.max(-1, Math.min(1, channels[c]![i]!)) * 32767), true)
  }
  return bytes
}

const SINE_HZ = 440

function sineTrack(seconds: number, sampleRate = 44100): Uint8Array {
  const n = Math.round(seconds * sampleRate)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * SINE_HZ * i) / sampleRate)
  return wav([x], sampleRate)
}

/** 类音乐信号（三和弦 + 每拍一次衰减噪声），立体声：给 CPU 计时用，与 `.tmp/23c-research/bench.tmp.mts` 的信号同形。 */
function musicLikeTrack(seconds: number, sampleRate: number): Uint8Array {
  const n = Math.round(seconds * sampleRate)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  let seed = 1
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const beat = Math.exp(-((t * 2) % 1) * 12)
    const chord = Math.sin(2 * Math.PI * 220 * t) + 0.6 * Math.sin(2 * Math.PI * 277.2 * t) + 0.5 * Math.sin(2 * Math.PI * 329.6 * t)
    left[i] = 0.2 * chord + 0.3 * beat * rnd()
    right[i] = 0.2 * chord + 0.3 * beat * rnd()
  }
  return wav([left, right], sampleRate)
}

function osz(circles: readonly CircleFixture[], name: string, audio: Uint8Array): Buffer {
  return Buffer.from(zipSync({ [`${name}.osu`]: new TextEncoder().encode(buildRateFixtureOsu(circles)), 'audio.wav': audio }))
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 页面操作
// ───────────────────────────────────────────────────────────────────────────────────────────

interface RunSetup {
  /** 芯片缩写（小写）。 */
  readonly chips: readonly string[]
  /** 要勾上 Adjust pitch 的 mod（大写缩写）。 */
  readonly adjustPitch?: string
  /** 49d：要改的数值设置（大写缩写、设置键、值），在定制区里填。 */
  readonly settings?: readonly { readonly acronym: string; readonly key: string; readonly value: number }[]
}

/** 首页 → 选歌页 → 导入 → Mods 浮层点芯片（→ 展开定制区勾 Adjust pitch）→ 开局 → 等起播。 */
async function startRun(page: Page, oszBuffer: Buffer, name: string, setup: RunSetup): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: oszBuffer })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })
  if (setup.chips.length > 0) {
    await openSongSelectMods(page)
    for (const chip of setup.chips) {
      const el = page.getByTestId(`mod-chip-${chip}`)
      await el.click()
      await expect(el).toHaveClass(/active/)
    }
    if (setup.adjustPitch || (setup.settings?.length ?? 0) > 0) {
      // 先点芯片再展开：选中集合一变定制区就收起（官方 `ModCustomisationPanel.cs:170-173`）。展开方式同 22i：鼠标移到头部上。
      await page.getByTestId('mod-customisation-header').hover()
      await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
    }
    if (setup.adjustPitch) {
      const toggle = page.getByTestId(`mod-setting-${setup.adjustPitch.toLowerCase()}-adjust_pitch`)
      await expect(toggle).not.toBeChecked() // 官方默认不变调（`ModDoubleTime.cs:32-33`、`ModHalfTime.cs:32-33`）
      await toggle.setChecked(true)
    }
    for (const s of setup.settings ?? []) {
      await page.getByTestId(`mod-setting-${s.acronym.toLowerCase()}-${s.key}`).fill(String(s.value))
    }
    await closeSongSelectMods(page)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await waitForGameplayPlaying(page, 30_000)
}

/** 在每条时长超过 3 秒的 `AudioBufferSourceNode`（主音轨；打击音都很短）起播时并接一个 AnalyserNode，记在 `window.__23cMain`。 */
async function installMainTrackAnalyser(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const nativeStart = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>) {
      if (this.buffer && this.buffer.duration > 3) {
        const analyser = this.context.createAnalyser()
        analyser.fftSize = 32768
        analyser.smoothingTimeConstant = 0
        this.connect(analyser)
        ;(window as unknown as { __23cMain: unknown }).__23cMain = {
          analyser,
          playbackRate: this.playbackRate.value,
          bufferDurationSec: this.buffer.duration,
        }
      }
      return nativeStart.apply(this, args)
    } as typeof AudioBufferSourceNode.prototype.start
  })
}

interface PitchReading {
  readonly peakHz: number
  readonly playbackRate: number
  readonly bufferDurationSec: number
  readonly trackTimeMs: number
}

/** 等谱面时刻到 `atMs`（主音轨已经响了足够久，分析窗里全是它），读一次主音轨输出的频谱峰。 */
async function readMainTrackPitch(page: Page, atMs: number): Promise<PitchReading> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs?: () => number }).__owGameplayTrackTimeMs?.() ?? -Infinity), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(atMs)
  return page.evaluate(() => {
    const w = window as unknown as {
      __23cMain: { analyser: AnalyserNode; playbackRate: number; bufferDurationSec: number }
      __owGameplayTrackTimeMs: () => number
    }
    const { analyser } = w.__23cMain
    const bins = new Float32Array(analyser.frequencyBinCount)
    analyser.getFloatFrequencyData(bins)
    const binHz = analyser.context.sampleRate / analyser.fftSize
    let k = Math.ceil(100 / binHz)
    for (let i = k; i < Math.floor(2000 / binHz); i++) if (bins[i]! > bins[k]!) k = i
    const a = bins[k - 1]!
    const b = bins[k]!
    const c = bins[k + 1]!
    const p = (0.5 * (a - c)) / (a - 2 * b + c)
    return { peakHz: (k + p) * binHz, playbackRate: w.__23cMain.playbackRate, bufferDurationSec: w.__23cMain.bufferDurationSec, trackTimeMs: w.__owGameplayTrackTimeMs() }
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 验收 3 / 5：基频
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 第一个物件在 5000 ms：读数（3200 ms）之前没有任何判定，不会有 miss 带来的失败演出（它会扫频）。 */
const PITCH_CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 5000 },
  { x: 400, y: 300, timeMs: 5600 },
]
const PITCH_AT_MS = 3200

const PITCH_CASES: ReadonlyArray<{ title: string; setup: RunSetup; expectedRatio: number; tempo: number }> = [
  { title: '不开 mod（1.0x 基准）', setup: { chips: [] }, expectedRatio: 1, tempo: 1 },
  { title: 'DT 默认（不变调）', setup: { chips: ['dt'] }, expectedRatio: 1, tempo: 1.5 },
  { title: 'DT + Adjust pitch（变调）', setup: { chips: ['dt'], adjustPitch: 'DT' }, expectedRatio: 1.5, tempo: 1 },
  { title: 'HT 默认（不变调）', setup: { chips: ['ht'] }, expectedRatio: 1, tempo: 0.75 },
  { title: 'HT + Adjust pitch（变调）', setup: { chips: ['ht'], adjustPitch: 'HT' }, expectedRatio: 0.75, tempo: 1 },
  // 49d：NC / DC 的 Frequency 钉在默认速率（1.5 / 0.75），Tempo = 速度 ÷ 默认速率（`ModNightcore.cs:41-58`、`ModDaycore.cs:31-48`）：
  // 默认速度时就是 Frequency 1.5 / 0.75、不伸缩（与 49d 之前相同）；速度改了，音高仍是默认速率的音高，差额由时间伸缩补。
  { title: 'NC 默认（速度 1.5：Frequency 1.5、不伸缩）', setup: { chips: ['nc'] }, expectedRatio: 1.5, tempo: 1 },
  { title: 'NC 速度 1.2（Frequency 钉 1.5、Tempo 0.8）', setup: { chips: ['nc'], settings: [{ acronym: 'NC', key: 'speed_change', value: 1.2 }] }, expectedRatio: 1.5, tempo: 0.8 },
  { title: 'DC 默认（速度 0.75：Frequency 0.75、不伸缩）', setup: { chips: ['dc'] }, expectedRatio: 0.75, tempo: 1 },
  { title: 'DC 速度 0.6（Frequency 钉 0.75、Tempo 0.8）', setup: { chips: ['dc'], settings: [{ acronym: 'DC', key: 'speed_change', value: 0.6 }] }, expectedRatio: 0.75, tempo: 0.8 },
]

for (const c of PITCH_CASES) {
  test(`基频：${c.title}——主音轨输出的基频 = ${SINE_HZ} Hz × ${c.expectedRatio}（±1%）`, async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await installMainTrackAnalyser(page)
    await startRun(page, osz(PITCH_CIRCLES, `pitch-23c-${c.title.length}`, sineTrack(8)), `pitch-23c-${c.title.length}`, c.setup)
    const r = await readMainTrackPitch(page, PITCH_AT_MS)
    test.info().annotations.push({
      type: 'reading',
      description: `${c.title}：峰 ${r.peakHz.toFixed(2)} Hz；source.playbackRate ${r.playbackRate}；出声缓冲时长 ${r.bufferDurationSec.toFixed(3)} s；读数时谱面 ${r.trackTimeMs.toFixed(0)} ms`,
    })
    const expected = SINE_HZ * c.expectedRatio
    expect(Math.abs(r.peakHz - expected), `峰 ${r.peakHz.toFixed(2)} Hz，期望 ${expected} Hz ± 1%`).toBeLessThanOrEqual(expected * 0.01)
    // 出声的是不是伸缩音轨：时长 = 原始 8 s / tempo。
    expect(r.bufferDurationSec).toBeCloseTo(8 / c.tempo, 2)
    expect(errors).toEqual([])
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 验收 4：时间伸缩不改判定
// ───────────────────────────────────────────────────────────────────────────────────────────

const JUDGE_CIRCLES: CircleFixture[] = Array.from({ length: 12 }, (_, i) => ({ x: 100 + (i % 2) * 300, y: 100 + (i % 3) * 100, timeMs: 1000 + i * 350 }))

interface HitEventLite {
  readonly result: number
  readonly timeOffsetMs: number
  readonly gameplayRate: number
}

/** 按音轨时基等到每个物件的时刻点下去：rAF 粗等到差 60 ms，再在同一帧里自旋到位（读 `AudioContext.currentTime` 的外推）后派发。
 *  返回每次派发那一刻音轨时基相对物件时刻的超出量（ms）。 */
async function clickOnTrackTime(page: Page, circles: readonly CircleFixture[]): Promise<number[]> {
  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stage.width, stage.height)
  const targets = circles.map((c) => {
    const p = transform.toCanvas(c.x, c.y)
    return { clientX: stage.left + p.x, clientY: stage.top + p.y, timeMs: c.timeMs }
  })
  return page.evaluate(async (scheduled) => {
    const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const overshoots: number[] = []
    for (const t of scheduled) {
      while (w.__owCurrentTrackTimeMs() < t.timeMs - 60) await new Promise((r) => requestAnimationFrame(r))
      const spinStart = performance.now()
      let now = w.__owCurrentTrackTimeMs()
      while (now < t.timeMs && performance.now() - spinStart < 200) now = w.__owCurrentTrackTimeMs()
      const init = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      el.dispatchEvent(new PointerEvent('pointerdown', init))
      el.dispatchEvent(new PointerEvent('pointerup', init))
      overshoots.push(now - t.timeMs)
    }
    return overshoots
  }, targets)
}

async function playJudgeRun(page: Page, setup: RunSetup, label: string): Promise<{ events: HitEventLite[]; overshoots: number[] }> {
  await startRun(page, osz(JUDGE_CIRCLES, `judge-23c-${label}`, sineTrack(8)), `judge-23c-${label}`, setup)
  const overshoots = await clickOnTrackTime(page, JUDGE_CIRCLES)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  const events = await page.evaluate(() =>
    ((window as unknown as { __owLastHitEvents?: readonly HitEventLite[] }).__owLastHitEvents ?? []).map((e) => ({
      result: e.result,
      timeOffsetMs: e.timeOffsetMs,
      gameplayRate: e.gameplayRate,
    })),
  )
  return { events, overshoots }
}

test('判定：DT 时间伸缩（默认）与不伸缩（Adjust pitch）两局，按音轨时基同样点下去，判定结果逐条相同；两局里判定时钟与可听位置的差都在插值容差内', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const runs: Record<string, { events: HitEventLite[]; overshoots: number[] }> = {}
  const errors: string[] = []
  for (const [label, setup] of [
    ['stretch', { chips: ['dt'] }],
    ['adjust-pitch', { chips: ['dt'], adjustPitch: 'DT' }],
  ] as const) {
    // 两局各用一个新上下文：选中的 mod 与设置会跨局保留（22m），同一上下文里第二局点芯片就成了取消。
    const context = await browser.newContext({ baseURL: baseURL ?? undefined })
    const page = await context.newPage()
    errors.push(...collectPageErrors(page))
    await installTrackTimeCapture(page)
    runs[label] = await playJudgeRun(page, setup, label)
    await context.close()
  }
  const a = runs['stretch']!
  const b = runs['adjust-pitch']!
  for (const [label, r] of Object.entries(runs)) {
    test.info().annotations.push({
      type: 'reading',
      description: `${label}：偏移 [${r.events.map((e) => e.timeOffsetMs.toFixed(1)).join(', ')}]；派发超出 [${r.overshoots.map((o) => o.toFixed(1)).join(', ')}]`,
    })
  }
  expect(a.events.length).toBe(JUDGE_CIRCLES.length)
  expect(b.events.length).toBe(JUDGE_CIRCLES.length)
  expect(a.events.map((e) => [e.result, e.gameplayRate])).toEqual(b.events.map((e) => [e.result, e.gameplayRate]))
  // 偏移 = 派发那一刻判定读的时间 − 物件时刻；派发超出 = 同一刻音轨时基（从出声 source 的参数还原的可听位置）− 物件时刻。
  // 两者之差就是判定时钟与可听位置在这一刻的差，只应剩判定时钟的帧间插值残差，不超过官方插值容差
  // `ALLOWABLE_ERROR_MS`（≈33.3 ms，`src/engine/clockInterpolation.ts`，`InterpolatingFramedClock.cs:22`）。伸缩音轨若与判定时钟
  // 对不齐（起播偏移或速率没按 tempo 换算），这个差是几百毫秒到几秒，且逐物件变大。两局各自都要满足，不拿两局的偏移互相比：
  // 插值残差每局不同（本机实测 ±13 ms 量级），与伸不伸缩无关。
  for (const [label, r] of Object.entries(runs)) {
    r.events.forEach((e, i) => {
      const gap = e.timeOffsetMs - r.overshoots[i]!
      expect(Math.abs(gap), `${label} 第 ${i} 个物件：判定时钟比可听位置 ${gap >= 0 ? '快' : '慢'} ${Math.abs(gap).toFixed(1)} ms`).toBeLessThanOrEqual(ALLOWABLE_ERROR_MS)
    })
  }
  expect(errors).toEqual([])
})

// 49d：NC 速度 1.2（Frequency 1.5 × Tempo 0.8，总速率 1.2）。判定时钟的读数仍按总速率 1.2 前进，可听位置（出声 source 的起播参数还原、伸缩音轨上乘回 tempo）与它的差
// 同样只剩帧间插值残差；每条判定记着的 `gameplayRate` 是 1.2。
test('判定：NC 速度 1.2（Frequency 1.5、Tempo 0.8）按音轨时基点下去，每条 gameplayRate = 1.2，判定时钟与可听位置的差在插值容差内', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  const context = await browser.newContext({ baseURL: baseURL ?? undefined })
  const page = await context.newPage()
  errors.push(...collectPageErrors(page))
  await installTrackTimeCapture(page)
  const r = await playJudgeRun(page, { chips: ['nc'], settings: [{ acronym: 'NC', key: 'speed_change', value: 1.2 }] }, 'nc-1.2')
  await context.close()
  test.info().annotations.push({
    type: 'reading',
    description: `NC 1.2：偏移 [${r.events.map((e) => e.timeOffsetMs.toFixed(1)).join(', ')}]；派发超出 [${r.overshoots.map((o) => o.toFixed(1)).join(', ')}]`,
  })
  expect(r.events.length).toBe(JUDGE_CIRCLES.length)
  for (const e of r.events) expect(e.gameplayRate).toBeCloseTo(1.2, 9)
  r.events.forEach((e, i) => {
    const gap = e.timeOffsetMs - r.overshoots[i]!
    expect(Math.abs(gap), `NC 1.2 第 ${i} 个物件：判定时钟比可听位置 ${gap >= 0 ? '快' : '慢'} ${Math.abs(gap).toFixed(1)} ms`).toBeLessThanOrEqual(ALLOWABLE_ERROR_MS)
  })
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// CPU 代价（本机实测，读数进 annotations）
// ───────────────────────────────────────────────────────────────────────────────────────────

for (const c of [
  { chip: 'dt', tempo: 1.5 },
  { chip: 'ht', tempo: 0.75 },
] as const) {
  test(`CPU：3 分钟立体声音轨，${c.chip.toUpperCase()} 的时间伸缩在 worker 里的耗时与同期主线程最长帧间隔`, async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page) // 只为 `__owAudioContext`（读解码采样率）
    // 给 worker 计时：构造到第一条消息（= 伸缩完成、结果转回主线程）；同时记主线程 rAF 时间戳。
    await page.addInitScript(() => {
      const w = window as unknown as { __23cWorkers: { url: string; startMs: number; endMs: number | null }[]; __23cFrames: number[] }
      w.__23cWorkers = []
      w.__23cFrames = []
      const NativeWorker = window.Worker
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options)
          const record = { url: String(url), startMs: performance.now(), endMs: null as number | null }
          w.__23cWorkers.push(record)
          this.addEventListener('message', () => {
            record.endMs ??= performance.now()
          })
        }
      }
      const tick = (t: number): void => {
        if (w.__23cFrames.length < 20_000) w.__23cFrames.push(t)
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await startRun(page, osz([{ x: 256, y: 192, timeMs: 170_000 }], `cpu-23c-${c.chip}`, musicLikeTrack(180, 16000)), `cpu-23c-${c.chip}`, { chips: [c.chip] })
    const m = await page.evaluate(() => {
      const w = window as unknown as {
        __23cWorkers: { url: string; startMs: number; endMs: number | null }[]
        __23cFrames: number[]
        __owAudioContext?: AudioContext
      }
      const job = w.__23cWorkers.find((r) => r.url.includes('timeStretchWorker'))
      if (!job || job.endMs === null) return null
      const frames = w.__23cFrames.filter((t) => t >= job.startMs - 100 && t <= job.endMs! + 100)
      let maxGap = 0
      for (let i = 1; i < frames.length; i++) maxGap = Math.max(maxGap, frames[i]! - frames[i - 1]!)
      return { workerMs: job.endMs - job.startMs, maxFrameGapMs: maxGap, frames: frames.length, sampleRate: w.__owAudioContext?.sampleRate ?? null }
    })
    expect(m, '时间伸缩的 worker 没有被调起，或还没有返回').not.toBeNull()
    test.info().annotations.push({
      type: 'cpu',
      description: `${c.chip.toUpperCase()}（tempo ${c.tempo}）：180 s 立体声（解码到 ${m!.sampleRate ?? '?'} Hz）worker 耗时 ${m!.workerMs.toFixed(0)} ms（含拷贝与转移）；同期主线程最长帧间隔 ${m!.maxFrameGapMs.toFixed(1)} ms（${m!.frames} 帧）`,
    })
    expect(errors).toEqual([])
  })
}
