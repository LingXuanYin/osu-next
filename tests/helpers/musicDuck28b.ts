// 28b 第二阶段（音乐总线压低音色）端到端的读数与夹具。
//
// 读数全部来自产品里已有的两个只读钩子，不加新的：
//   - `window.__owMusicDuckState()`（`src/audio/AudioManager.ts` 的 `installDuckHook`，第一次 `duckMusic*` 时才注册）：
//     `volume` = duck 出口增益 `output.gain.value`，`cutoffHz` = duck 低通 `frequency.value`，`lowpassAttached` = 低通此刻是否接在链上，
//     `ctxSec` = 读的那一刻的 `AudioContext.currentTime`。
//   - `window.__owLoaderFilterAttached()` 与 16b 的双二阶探针（`loader16b.ts`）：载入屏扫频那一对。
// 另一类证据是输出端的采样（`installOutputTap`）：在 `ctx.destination` 前挂一个只读的 AudioWorklet（音频线程上），逐块记下 RMS、峰值、相邻样本最大差、
// 连续全零样本数。它回答「声音真的经过了这条链、有没有断」，节点参数回答不了这一点。
//
// 页内函数（`install*`）会被序列化进浏览器，不能引用本文件的外部标识符，所以常量写成字面量。

import { expect, type Page } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../../src/settings/schema.ts'

/**
 * 官方 `AudioFilter.MAX_LOWPASS_CUTOFF`（`AudioFilter.cs:16`）：低通直通值，也是产品 duck 模型里「没有压低」的截止。
 * 63 号票之后它不再是低通参数的实际读数：写进 `lowpass.frequency` 的扫频值夹到 0.45 × sampleRate（见 `SWEEP_CAP_MIN_HZ`），
 * 不生效时截止停在恒等值 sampleRate / 2（44.1 kHz 下 22050，48 kHz 下 24000），两者都不是 22049。
 */
export const PASS_THROUGH_HZ = 22049
/** 官方 `DuckParameters.DuckCutoffTo` 缺省（`MusicController.cs:612`）：确认框与进选歌页渐回都用它。 */
export const DUCK_CUTOFF_HZ = 300
/**
 * 63 号票：产品把写进低通的扫频值夹到 0.45 × sampleRate（`src/audio/trackFilters.ts` 的 `lowpassSweepCapHz`），恢复扫频只升到这里，
 * 过渡走完后截止停到恒等值 sampleRate / 2（不再生效）。钩子不给采样率；测试上下文的采样率不低于 44.1 kHz，所以夹值不低于这个数
 * （44.1 kHz 下恰是它，48 kHz 下是 21600）。判「没有压低」「渐回的截止」都以它为下限，不以 22048 为下限。
 */
export const SWEEP_CAP_MIN_HZ = 0.45 * 44_100

export interface DuckReading {
  volume: number
  cutoffHz: number
  lowpassAttached: boolean
  ctxSec: number
}

/** 采样器的一条记录：页面时钟 `at`（`performance.now()`）加上钩子读数。 */
export interface DuckSample extends DuckReading {
  at: number
}

interface DuckWindow {
  __owMusicDuckState?: () => DuckReading
  __owDuckSamples?: DuckSample[]
}

/** `page.addInitScript`：每 8 ms 读一次钩子（钩子还没注册时不记），记进 `window.__owDuckSamples`。用计时器不用 rAF：本机 rAF 只有约 32 fps（`tools/local/README.md`），一段 100 ms 的曲线只能读到 3 条。 */
export function installDuckSampler(): void {
  const w = window as unknown as DuckWindow
  const samples: DuckSample[] = []
  w.__owDuckSamples = samples
  setInterval(() => {
    const hook = w.__owMusicDuckState
    if (hook) samples.push({ at: performance.now(), ...hook() })
  }, 8)
}

export async function readDuckNow(page: Page): Promise<DuckReading | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as DuckWindow).__owMusicDuckState
    return hook ? hook() : null
  })
}

export async function duckSamples(page: Page): Promise<DuckSample[]> {
  return page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as DuckWindow).__owDuckSamples ?? [])) as DuckSample[])
}

/** 清空采样（之后的采样从此刻起算）。 */
export async function resetDuckSamples(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples = (window as unknown as DuckWindow).__owDuckSamples
    if (samples) samples.length = 0
  })
}

/**
 * 一条读数是否已经「没有压低」：音量回到 1、截止回到扫频的上限（或已停在恒等值）。
 * 截止的下限是 `SWEEP_CAP_MIN_HZ` 而不是 22048（63 号票）：恢复扫频只升到 0.45 × sampleRate，19.8 kHz 以上的低通听不出来；
 * 低通是否还在生效看 `lowpassAttached`（`waitDuckSettled` 两条一起要）。
 */
export function isSettled(r: Pick<DuckReading, 'volume' | 'cutoffHz'>): boolean {
  return r.volume >= 0.999 && r.cutoffHz >= SWEEP_CAP_MIN_HZ - 1
}

/** 等 duck 没有任何压低、低通也不再生效（截止停在恒等值 sampleRate / 2）。钩子还没注册（还没有过任何 duck）也算。 */
export async function waitDuckSettled(page: Page, timeoutMs = 15_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const r = await readDuckNow(page)
        return r === null || (isSettled(r) && !r.lowpassAttached)
      },
      { message: '等 duck 回到没有压低的状态（音量 1、截止回到扫频上限、低通不再生效）', timeout: timeoutMs },
    )
    .toBe(true)
}

/** 等 `AudioContext.currentTime` 走过 `sec`（钩子的 `ctxSec`）。 */
export async function waitCtxPast(page: Page, sec: number, timeoutMs = 15_000): Promise<void> {
  await expect
    .poll(async () => (await readDuckNow(page))?.ctxSec ?? 0, { message: `等 AudioContext 时间走过 ${sec.toFixed(2)} s`, timeout: timeoutMs })
    .toBeGreaterThan(sec)
}

// ---------------------------------------------------------------------------------------------
// 渐回曲线（D170：`SongSelect.cs:721-732`，音量到 0、800 ms OutQuint 渐回）
// ---------------------------------------------------------------------------------------------

/** framework `Easing.OutQuint`：`1 - (1 - t)^5`。 */
export function outQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

/** `outQuint` 的反函数：给定 `[0, 1)` 里的值，求 t。 */
export function invOutQuint(v: number): number {
  return 1 - Math.pow(1 - v, 1 / 5)
}

/** 渐回时长（毫秒）：官方 `RestoreDuration = 800`。 */
export const ARRIVAL_RESTORE_MS = 800

export interface RampAnalysis {
  /** 从第一条「还没回到没压低」的读数起，到第一条已经回到的读数止（含）。 */
  window: DuckSample[]
  /** 窗口里音量严格在 (0.02, 0.98) 之间的读数个数：看到了曲线的中段，不是只看见两头。 */
  midRampCount: number
  /** 窗口第一条读数的音量。 */
  firstVolume: number
  /** 用音量反推「渐回起点」的 `ctxSec`：每条读数 `s - 0.8 * invOutQuint(v)`；只取 v 在 [0.05, 0.9] 的读数（那里反函数不病态）。 */
  startEstimates: number[]
  /** 起点估计的最大减最小（秒）：曲线形状对，各估计互相一致；形状不对（线性、起点不是 0、时长不是 800 ms）则散开。 */
  startSpreadSec: number
  /**
   * 窗口里 `cutoff` 偏离 `[min(m, SWEEP_CAP_MIN_HZ), m]` 的最大距离（Hz），`m = 300 + (22049 - 300) * volume`：低通与音量走同一条曲线（同一个 restore 的两个轴），
   * 直到扫频的夹值（63 号票：0.45 × sampleRate，不低于 `SWEEP_CAP_MIN_HZ`）。m 不超过 `SWEEP_CAP_MIN_HZ` 时区间退化成 m 一个点。
   */
  cutoffRelationWorstHz: number
  /**
   * 165：同一次钩子调用里三个属性读（`gain.value`、`frequency.value`、`currentTime`）各自取音频线程「最近一块」渲染的值，两块之间差几个渲染量子（`RENDER_QUANTUM_SEC`，约 2.9 ms），
   * 所以读数内部的时间错位是量子级的，与读数之间的间隔无关（远端 300 次渐回：钩子一次调用 ≤ 0.8 ms，`cutoff` 偏离恰是「最陡处斜率 × 一个量子」，起点估计的散开 ≤ 3 个量子）。
   * 错位的容许取「两个量子」与本窗口里实测的最小读数间隔（`ctxSec` 相邻读数的最小正差，健康时是 8.7 ms，读数被负载拉稀时随之变大）中较大的一个。
   */
  skewSec: number
  /**
   * `cutoffRelationWorstHz` 扣掉时间错位带来的那一份之后的最大值：每条读数的偏离减去 `该点斜率 × skewSec`，`该点斜率 = 21749 × (5 / 0.8) × (1 − 音量)^0.8` Hz/s（OutQuint 的导数换到截止轴上）。
   * 低通真的没跟上音量曲线（截止曲线被推迟、时长不同、缓动不同）时偏离是十到百倍的量级，扣掉错位也还在；只是读数时隔了一个量子时，这一项是 0。
   */
  cutoffExcessHz: number
  /** 起点估计里偏离中位数超过 `startBandSec` 的条数。 */
  startOutliers: number
  /** 起点估计与中位数的容许差（秒）：`ARRIVAL_START_BAND_BASE_SEC + skewSec`。 */
  startBandSec: number
  /** 窗口最后两条读数的 `ctxSec` 之差（秒）：第一条「已恢复」的读数最多比真正恢复的那一刻晚这么久。 */
  lastGapSec: number
  /** 窗口首尾的 `ctxSec` 之差（秒）。 */
  spanCtxSec: number
  /**
   * 82：窗口里相邻两条读数的 `ctxSec` 间隔的最大值（秒）。采样器是主线程上的 8 ms 计时器，页面长任务（离开游玩屏的卸载、导入）会让读数变稀（本机无负载 E3 ×10 红 2 次：窗口里只有 6 / 8 条，间隔约 100–140 ms，
   * 健康时 37–49 条、间隔约 14 ms）；读数「够不够」的最低条数由它推出（`expectedReadings`），不再是写死的常数。
   */
  maxGapSec: number
  /**
   * 156：起点锚定。压低是瞬时的（`DuckDuration = 0`，音量一步到 0），音量第一次读到不是 1 的那一刻就是压低发生的时刻（触发）；渐回的起点 = 各读数反推的起点（取中位数），
   * 应当紧跟着触发：`startLeadSec = 第一条未恢复读数的 ctxSec − 起点`，正值 = 起点比这条读数早（读数是在压低之后才读到的），负值 = 起点比它晚（释放压低的计时器被主线程堆积推迟了）。
   * 整条曲线平移（渐回晚开始 / 早开始 0.15 s）时它跟着平移，`startSpreadSec`（各读数反推的起点互相一致）看不出来。起点估计不足两条时为 NaN。界见 `arrivalStartBounds`。
   */
  startLeadSec: number
  /** 压低发生的时刻最多比第一条未恢复读数早多久（秒）：它前面那条读数还是没压低的，所以压低发生在这两条读数之间；前面没有读数（钩子在压低那一刻才注册）时取窗口里的最大读数间隔。 */
  startWindowSec: number
  /**
   * 渐回起点「晚到」的容许由这一段的读数间隔定：从第一条未恢复读数起，到音量第一次离开 0（≥ 0.02）的那条读数止，这一段里相邻读数 ctxSec 间隔的最大值（秒）。
   * 压低是瞬时的、音量先停在 0，渐回在「释放压低」那一刻才起步；释放被主线程堆积推迟时，采样器同样被堆积卡住，推迟的量正好显现为这一段里的一个大间隔；
   * 渐回被整体推迟 0.15 s 而读数照常密时，这一段里读数很密、却停在 0 达 0.15 s——间隔小、起点却晚，这才是要红的形状。第一条读数已经离开 0 时取 0。
   */
  flatGapSec: number
}

/** 起点的早侧误差（秒）：各读数反推的起点互相一致到约 0.1–3 ms（`startSpreadSec` 实测），`ctxSec` 按渲染量程（几 ms）步进；取 `startSpreadSec` 上限 0.06 的一半。 */
export const ARRIVAL_ANCHOR_SLACK_SEC = 0.03
/**
 * 起点的晚侧基础容许（秒）与每一秒「停在 0 的那段」读数间隔追加的倍数（`flatGapSec`）：渐回在「释放压低」那一刻才起步，释放是主线程上的计时器，主线程堆积（页面卸载 / 挂载的长任务）
 * 把它推迟的同时也把采样器（同一条主线程上的 8 ms 计时器）卡住，推迟的量显现为那一段里的一个大读数间隔。第一版用整个窗口的最大间隔定界，渐回整体推迟 0.15 s 的变异
 * 在远端 E2 ×5 只红 1 次、E3 一次都不红（E3 窗口里常有 100–230 ms 的无关间隔，把界放得太宽），所以改成只看停在 0 的那一段。
 * 标定（无变异，本机 ×20 + 远端 ×20）：起点晚于第一条未恢复读数的量 / 停在 0 那段的最大间隔 ≤ 1.43，且最大的晚量 0.119 s 出现在间隔 90 ms 时；
 * 变异（\`duckForArrival\` 释放延后 150 ms，远端）起点晚 0.09–0.122 s、间隔 32–52 ms。基础 20 ms + 1.5 倍：间隔 49 ms 时界 −0.0935 s，无变异最大晚量 0.07 s 在界内，变异大多出界。
 */
export const ARRIVAL_ANCHOR_LATE_BASE_SEC = 0.02
export const ARRIVAL_ANCHOR_LATE_PER_GAP = 1.5

/** `startLeadSec` 的界：[minLeadSec, maxLeadSec]。读数密时（间隔 14–50 ms）晚侧 ≈ 0.08–0.14 s，起点平移 0.15 s 的曲线两侧都出界；读数稀时界随之放宽，分辨不出就不假装分辨（界写在断言消息里）。 */
export function arrivalStartBounds(ramp: Pick<RampAnalysis, 'flatGapSec' | 'startWindowSec'>): { minLeadSec: number; maxLeadSec: number } {
  return { minLeadSec: -(ARRIVAL_ANCHOR_LATE_BASE_SEC + ARRIVAL_ANCHOR_LATE_PER_GAP * ramp.flatGapSec), maxLeadSec: ramp.startWindowSec + ARRIVAL_ANCHOR_SLACK_SEC }
}

/** Web Audio 的渲染量子：128 帧；测试上下文的采样率不低于 44.1 kHz（见 `SWEEP_CAP_MIN_HZ`），量子 ≤ 这个数。 */
export const RENDER_QUANTUM_SEC = 128 / 44_100
/** 起点估计与中位数的基础容许（秒），再加 `skewSec`：健康时各估计互相一致到 ≤ 3 个量子（9 ms），这里取 20 ms 再加错位。 */
export const ARRIVAL_START_BAND_BASE_SEC = 0.02
/** `cutoffExcessHz` 的界（Hz）：0.5% 的截止量程；扣掉错位之后健康读数 ≤ 5 Hz（插值与浮点），低通偏离曲线 10 ms 以上时最陡处就是 1000 Hz 以上。 */
export const CUTOFF_EXCESS_LIMIT_HZ = 0.005 * (PASS_THROUGH_HZ - DUCK_CUTOFF_HZ)
/** 音量到 0.999（`isSettled`）的时刻：OutQuint 800 ms，`(1 - x)^5 = 0.001` → x = 0.749 → 0.599 s。 */
export const ARRIVAL_SETTLE_SEC = (ARRIVAL_RESTORE_MS / 1000) * (1 - Math.pow(0.001, 1 / 5))
/** 窗口时长上界里除了「恢复时刻」「最后一个读数间隔」「起点晚于第一条读数的量」之外的余量（秒）。 */
export const ARRIVAL_SPAN_SLACK_SEC = 0.08

/** 起点估计的离群条数上限：偶发一条读数的 ctxSec 与音量对不上（负载下的偶发）不算曲线形状错；形状错（时长、缓动、整体平移）时偏离中位数的是一大片。 */
export function allowedStartOutliers(estimateCount: number): number {
  return Math.max(1, Math.floor(0.1 * estimateCount))
}

/** 窗口时长（首尾读数的 ctxSec 之差）的上界：真正恢复在起点之后 0.6 s；末条读数最多晚 `lastGapSec`；首条读数若早于起点（`startLeadSec < 0`，压低是瞬时的、渐回晚于它才开始）再加上早的那一份。 */
export function arrivalSpanMaxSec(ramp: Pick<RampAnalysis, 'lastGapSec' | 'startLeadSec'>): number {
  return ARRIVAL_SETTLE_SEC + ARRIVAL_SPAN_SLACK_SEC + ramp.lastGapSec + Math.max(0, -ramp.startLeadSec)
}

/** OutQuint 渐回里音量在 (0.02, 0.98)（`midRampCount` 的区间）停留的时长（秒）：800 ms × (invOutQuint(0.98) − invOutQuint(0.02)) ≈ 0.44 s。 */
export const ARRIVAL_MID_SPAN_SEC = (ARRIVAL_RESTORE_MS / 1000) * (invOutQuint(0.98) - invOutQuint(0.02))
/** 音量在 [0.05, 0.9]（`startEstimates` 的区间）停留的时长（秒）：800 ms × (invOutQuint(0.9) − invOutQuint(0.05)) ≈ 0.29 s。 */
export const ARRIVAL_ESTIMATE_SPAN_SEC = (ARRIVAL_RESTORE_MS / 1000) * (invOutQuint(0.9) - invOutQuint(0.05))

/** 窗口里按最大读数间隔 `maxGapSec` 推出的「至少该有几条」读数：`floor(span / 间隔) − 1`，夹在 `[floor, cap]` 里（`cap` 是读数不稀时原来写死的条数）。 */
export function expectedReadings(spanSec: number, maxGapSec: number, floor: number, cap: number): number {
  if (!(maxGapSec > 0)) return cap
  return Math.max(floor, Math.min(cap, Math.floor(spanSec / maxGapSec) - 1))
}

/** 分析一段采样里「进选歌页的渐回」。采样要从渐回开始之前清起（`resetDuckSamples`）。 */
export function analyzeArrivalRamp(samples: readonly DuckSample[]): RampAnalysis {
  const first = samples.findIndex((s) => !isSettled(s))
  if (first < 0) {
    return {
      window: [],
      midRampCount: 0,
      firstVolume: Number.NaN,
      startEstimates: [],
      startSpreadSec: Number.NaN,
      cutoffRelationWorstHz: Number.NaN,
      skewSec: Number.NaN,
      cutoffExcessHz: Number.NaN,
      startOutliers: 0,
      startBandSec: Number.NaN,
      lastGapSec: Number.NaN,
      spanCtxSec: 0,
      maxGapSec: 0,
      startLeadSec: Number.NaN,
      startWindowSec: Number.NaN,
      flatGapSec: Number.NaN,
    }
  }
  let end = samples.length - 1
  for (let i = first + 1; i < samples.length; i++) {
    if (isSettled(samples[i]!)) {
      end = i
      break
    }
  }
  const window = samples.slice(first, end + 1)
  const startEstimates = window
    .filter((s) => s.volume >= 0.05 && s.volume <= 0.9)
    .map((s) => s.ctxSec - (ARRIVAL_RESTORE_MS / 1000) * invOutQuint(s.volume))
  let minStep = Number.POSITIVE_INFINITY
  for (let i = 1; i < window.length; i++) {
    const step = window[i]!.ctxSec - window[i - 1]!.ctxSec
    if (step > 1e-6) minStep = Math.min(minStep, step)
  }
  const skewSec = Math.max(2 * RENDER_QUANTUM_SEC, minStep)
  let worst = 0
  let excess = 0
  for (const s of window) {
    const model = DUCK_CUTOFF_HZ + (PASS_THROUGH_HZ - DUCK_CUTOFF_HZ) * s.volume
    const low = Math.min(model, SWEEP_CAP_MIN_HZ)
    const off = s.cutoffHz < low ? low - s.cutoffHz : Math.max(0, s.cutoffHz - model)
    worst = Math.max(worst, off)
    const slope = (PASS_THROUGH_HZ - DUCK_CUTOFF_HZ) * (5 / (ARRIVAL_RESTORE_MS / 1000)) * Math.pow(Math.max(0, 1 - Math.min(s.volume, 1)), 0.8)
    excess = Math.max(excess, off - slope * skewSec)
  }
  const maxGapSec = window.slice(1).reduce((m, s, i) => Math.max(m, s.ctxSec - window[i]!.ctxSec), 0)
  let flatEnd = window.findIndex((s) => s.volume >= 0.02)
  if (flatEnd < 0) flatEnd = window.length - 1
  let flatGapSec = 0
  for (let i = 1; i <= flatEnd; i++) flatGapSec = Math.max(flatGapSec, window[i]!.ctxSec - window[i - 1]!.ctxSec)
  const sortedStarts = [...startEstimates].sort((a, b) => a - b)
  const startMedian = sortedStarts.length > 0 ? sortedStarts[Math.floor(sortedStarts.length / 2)]! : Number.NaN
  const startBandSec = ARRIVAL_START_BAND_BASE_SEC + skewSec
  return {
    window,
    skewSec,
    cutoffExcessHz: excess,
    startBandSec,
    startOutliers: startEstimates.filter((e) => Math.abs(e - startMedian) > startBandSec).length,
    lastGapSec: window.length >= 2 ? window[window.length - 1]!.ctxSec - window[window.length - 2]!.ctxSec : 0,
    startLeadSec: sortedStarts.length >= 2 ? window[0]!.ctxSec - sortedStarts[Math.floor(sortedStarts.length / 2)]! : Number.NaN,
    flatGapSec,
    startWindowSec: first > 0 ? window[0]!.ctxSec - samples[first - 1]!.ctxSec : maxGapSec,
    midRampCount: window.filter((s) => s.volume > 0.02 && s.volume < 0.98).length,
    firstVolume: window[0]!.volume,
    startEstimates,
    startSpreadSec: startEstimates.length >= 2 ? Math.max(...startEstimates) - Math.min(...startEstimates) : Number.NaN,
    cutoffRelationWorstHz: worst,
    spanCtxSec: window[window.length - 1]!.ctxSec - window[0]!.ctxSec,
    maxGapSec,
  }
}

/** 一段采样里「从没压低 → 压低」的次数：截止从 ≥ 20000 掉到 ≤ 2000 算一次。 */
export function countDips(samples: readonly Pick<DuckSample, 'cutoffHz'>[]): number {
  let high = false
  let dips = 0
  for (const s of samples) {
    if (s.cutoffHz >= 20_000) high = true
    else if (s.cutoffHz <= 2_000 && high) {
      dips++
      high = false
    }
  }
  return dips
}

/**
 * 这条读数只可能来自「没有结果」占位的压低（D344：音量 1、截止压到 500）：音量几乎是 1，截止却明显低于直通，低通挂着。
 * 进选歌页的渐回（D170）里截止 = min(300 + 21749 × 音量, 扫频夹值)，音量 ≥ 0.98 时截止 ≥ min(21600, `SWEEP_CAP_MIN_HZ`) = 19845，不会满足这个条件；
 * 确认框的压低（音量 1、截止 300）要有人开确认框才有。
 */
export function isPlaceholderDuck(s: Pick<DuckReading, 'volume' | 'cutoffHz' | 'lowpassAttached'>): boolean {
  return s.volume >= 0.98 && s.cutoffHz <= 15_000 && s.lowpassAttached
}

/** 采样里截止的最小值；没有采样时是 +Infinity。 */
export function minCutoff(samples: readonly Pick<DuckSample, 'cutoffHz'>[]): number {
  return samples.reduce((m, s) => Math.min(m, s.cutoffHz), Number.POSITIVE_INFINITY)
}

/** 从截止最低的那一条起，相邻两条读数之间截止下降得最多的幅度（Hz）。恢复阶段单调上升时它是 0；中途又压了一次会是几千。 */
export function worstDropAfterBottom(samples: readonly Pick<DuckSample, 'cutoffHz'>[]): number {
  let bottom = 0
  for (let i = 1; i < samples.length; i++) if (samples[i]!.cutoffHz < samples[bottom]!.cutoffHz) bottom = i
  let worst = 0
  for (let i = bottom + 1; i < samples.length; i++) worst = Math.max(worst, samples[i - 1]!.cutoffHz - samples[i]!.cutoffHz)
  return worst
}

// ---------------------------------------------------------------------------------------------
// 输出端采样（声音真的经过了这条链）
// ---------------------------------------------------------------------------------------------

export interface TapBlock {
  /** 这一块第一个样本的播放时刻（worklet 里的 `currentTime`，与钩子的 `ctxSec` 同一个时间轴）。 */
  t: number
  rms: number
  peak: number
  /** 块内相邻样本差的最大绝对值（含与上一块最后一个样本之间的那一步）。 */
  maxDiff: number
  /** 块内最长的连续全零样本数（含从上一块带进来的）。 */
  longestZeroRun: number
  /**
   * 这一块与上一块在音频时间轴上不相邻（`currentFrame` 不连续）。采样在音频线程上，音频线程每个渲染量程都跑，正常恒为 false；只记账，`summarizeTap` 的 `gaps` 数它，
   * 不参与任何判据。留着它是为了能在 annotation 里证明「这一次的采样没有漏块」（见 `installOutputTap` 的说明）。
   */
  gapBefore: boolean
}

interface TapWindow {
  __owTapBlocks?: TapBlock[]
}

/**
 * `page.addInitScript`：在每个连到 `ctx.destination` 的节点上多接一个只读采样节点（输出恒为零）。
 * 必须在页面脚本之前装（包 `AudioNode.prototype.connect`，`AudioManager` 建 `masterGain → destination` 那一刻就被接住）。
 *
 * 55 号票（d）：采样跑在**音频线程**上（`AudioWorkletProcessor`，每 2048 样本向主线程发一条汇总），不是主线程上的 `ScriptProcessorNode`。
 * ScriptProcessor 的 `onaudioprocess` 在主线程上，采样得看主线程的脸色；它的 `playbackTime` 本身还有抖动，拿它判块是否相邻会把正常的块判成缺口
 * （本机主线程没有压力时，一段 32 块的基线里 29 块被标缺口），所以没法用它记连续性。音频线程上的采样不依赖主线程：消息排队，晚到但一块不少，
 * `gapBefore` 用 `currentFrame` 是否连续记账（正常恒为 false）。「全零段 +8、相邻差 3 倍基线」两条判据原样不动，突跳出现在连续样本之内照样红。
 * 注意：远端 E9 红的那几个相邻差（0.057–0.23）不是漏块读出来的假突跳——换成音频线程采样、`gaps` 为 0 之后本机无负载就是 0.047–0.066，
 * 那是输出里真有的界面采样起音（见 `quietEffectVolumeInStore`），不是音乐链的跳变。界面采样隔掉之后输出里剩下的 1–3.5 倍基线的最大差是 duck 自己的：
 * c-meas 取证（`close-2026-11-14/c-meas.md` 63 一节）定位在恢复扫频逼近奈奎斯特的最后约 100 ms 与扫完到摘除之间的奈奎斯特振荡，
 * 外加低通接上 / 摘掉的重接瞬态；排程起点并不晚（实际曲线只比排程晚约 1 个采样）。63 号票的修法见 `src/audio/musicDuck.ts` 头注释。
 *
 * 页内函数会被序列化进浏览器，worklet 的源码写成字符串、经 Blob URL 载入（`audioWorklet.addModule`）。节点要等模块载完才能建：模块没载完之前连上来的源先排队，载完后补接。
 */
export function installOutputTap(): void {
  const blocks: TapBlock[] = []
  ;(window as unknown as TapWindow).__owTapBlocks = blocks
  const BLOCK_FRAMES = 2048
  const workletSource = `
    class OwOutputTap extends AudioWorkletProcessor {
      constructor() {
        super()
        this.prev = 0
        this.zeroRun = 0
        this.expectFrame = -1
        this.reset(0)
      }
      reset(startSec) {
        this.frames = 0
        this.startSec = startSec
        this.peak = 0
        this.sumSq = 0
        this.maxDiff = 0
        this.longest = this.zeroRun
        this.gap = false
      }
      process(inputs) {
        const channel = inputs[0] && inputs[0][0]
        const n = channel ? channel.length : 128
        if (this.frames === 0) {
          this.startSec = currentTime
          this.gap = this.expectFrame >= 0 && currentFrame !== this.expectFrame
        }
        this.expectFrame = currentFrame + n
        for (let i = 0; i < n; i++) {
          const x = channel ? channel[i] : 0
          const a = Math.abs(x)
          if (a > this.peak) this.peak = a
          this.sumSq += x * x
          const d = Math.abs(x - this.prev)
          if (d > this.maxDiff) this.maxDiff = d
          this.prev = x
          if (a < 1e-9) {
            this.zeroRun++
            if (this.zeroRun > this.longest) this.longest = this.zeroRun
          } else {
            this.zeroRun = 0
          }
        }
        this.frames += n
        if (this.frames >= ${BLOCK_FRAMES}) {
          this.port.postMessage({ t: this.startSec, rms: Math.sqrt(this.sumSq / this.frames), peak: this.peak, maxDiff: this.maxDiff, longestZeroRun: this.longest, gapBefore: this.gap })
          this.reset(0)
        }
        return true
      }
    }
    registerProcessor('ow-output-tap', OwOutputTap)
  `
  const originalConnect = AudioNode.prototype.connect as unknown as (this: AudioNode, ...args: unknown[]) => unknown
  const tapped = new WeakSet<AudioNode>()
  interface TapState {
    node: AudioWorkletNode | null
    pending: AudioNode[]
  }
  const states = new WeakMap<BaseAudioContext, TapState>()
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]): unknown {
    const result = originalConnect.apply(this, args)
    if (args[0] instanceof AudioDestinationNode && !tapped.has(this)) {
      tapped.add(this)
      const ctx = this.context
      let state = states.get(ctx)
      if (!state) {
        const fresh: TapState = { node: null, pending: [] }
        state = fresh
        states.set(ctx, fresh)
        const url = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }))
        void ctx.audioWorklet.addModule(url).then(() => {
          const node = new AudioWorkletNode(ctx, 'ow-output-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
          node.port.onmessage = (event: MessageEvent<TapBlock>): void => {
            blocks.push(event.data)
          }
          originalConnect.call(node, ctx.destination)
          fresh.node = node
          for (const source of fresh.pending) originalConnect.call(source, node)
          fresh.pending.length = 0
        })
      }
      if (state.node) originalConnect.call(this, state.node)
      else state.pending.push(this)
    }
    return result
  } as unknown as typeof AudioNode.prototype.connect
}

export async function tapBlocks(page: Page): Promise<TapBlock[]> {
  return page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as TapWindow).__owTapBlocks ?? [])) as TapBlock[])
}

/** 一块的时长（秒）以上限估：2048 样本、采样率不低于 44.1 kHz ⇒ 不超过 0.047 s。 */
const TAP_BLOCK_MAX_SEC = 0.047

/** 完全落在 `[fromSec, toSec]` 里的块。 */
export function blocksBetween(blocks: readonly TapBlock[], fromSec: number, toSec: number): TapBlock[] {
  return blocks.filter((b) => b.t >= fromSec && b.t + TAP_BLOCK_MAX_SEC <= toSec)
}

export interface TapSummary {
  blocks: number
  /** 各块 RMS 的均方根（整段的 RMS）。 */
  rms: number
  peak: number
  maxDiff: number
  longestZeroRun: number
  /** 峰值低于 1e-4 的块数：整块都是静音。 */
  silentBlocks: number
  /** 与上一块在音频时间轴上不相邻的块数（音频线程采样，正常为 0）。只记账，不参与任何判据。 */
  gaps: number
}

export function summarizeTap(blocks: readonly TapBlock[]): TapSummary {
  const n = blocks.length
  return {
    blocks: n,
    rms: n === 0 ? 0 : Math.sqrt(blocks.reduce((s, b) => s + b.rms * b.rms, 0) / n),
    peak: blocks.reduce((m, b) => Math.max(m, b.peak), 0),
    maxDiff: blocks.reduce((m, b) => Math.max(m, b.maxDiff), 0),
    longestZeroRun: blocks.reduce((m, b) => Math.max(m, b.longestZeroRun), 0),
    silentBlocks: blocks.filter((b) => b.peak < 1e-4).length,
    gaps: blocks.filter((b) => b.gapBefore).length,
  }
}

/**
 * 等到采样器已经收到覆盖到 `sec`（ctx 时间）的块。采样在音频线程上，块经消息送回主线程：主线程忙时消息晚到（一块不少），
 * 只等 `ctx.currentTime` 走过 `sec` 不保证窗口尾部的块已经到了，所以读块之前先等这个。
 */
export async function waitTapPast(page: Page, sec: number, timeoutMs = 15_000): Promise<void> {
  await page.waitForFunction(
    (target) => {
      const blocks = (window as unknown as TapWindow).__owTapBlocks ?? []
      const last = blocks[blocks.length - 1]
      return last !== undefined && last.t + 0.047 >= target
    },
    sec,
    { timeout: timeoutMs },
  )
}

/** 取一段 ctx 时间里的输出汇总：先等钩子读数走过 `toSec`、采样器收到覆盖到 `toSec` 的块。 */
export async function tapSummaryBetween(page: Page, fromSec: number, toSec: number): Promise<TapSummary> {
  await waitCtxPast(page, toSec + 0.1)
  await waitTapPast(page, toSec)
  return summarizeTap(blocksBetween(await tapBlocks(page), fromSec, toSec))
}

// ---------------------------------------------------------------------------------------------
// 库的持久化状态（E8：进场时筛选就没有结果）
// ---------------------------------------------------------------------------------------------

/**
 * 把库里全部难度的 `beatmapMd5` 写进隐藏难度库（`osu-web-library-hidden`，`src/storage/libraryFlags.ts` 的 `hiddenDifficultiesStore`）。
 * 界面里隐藏不掉一份谱面集的最后一个可见难度（`canHideDifficulty`），所以只能直接写产品自己的持久库：它是「进场时筛选结果就是空」唯一能持久的形状
 * （搜索与筛选在选歌页重新挂载时回到初值，见 `SongSelect.svelte` 的 `searchQuery`）。返回写入的个数。
 */
export async function hideEveryDifficultyInStore(page: Page): Promise<number> {
  return page.evaluate(async () => {
    function openDb(name: string, store: string): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(name)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store)
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }
    const metaDb = await openDb('osu-web-library-meta', 'meta')
    const sets = await new Promise<Array<{ sets: Array<{ beatmapMd5: string }> }>>((resolve, reject) => {
      const req = metaDb.transaction('meta', 'readonly').objectStore('meta').getAll()
      req.onsuccess = () => resolve(req.result as Array<{ sets: Array<{ beatmapMd5: string }> }>)
      req.onerror = () => reject(req.error)
    })
    const md5s = sets.flatMap((s) => s.sets.map((d) => d.beatmapMd5)).filter((m) => m !== '')
    const hiddenDb = await openDb('osu-web-library-hidden', 'hidden')
    await new Promise<void>((resolve, reject) => {
      const tx = hiddenDb.transaction('hidden', 'readwrite')
      for (const md5 of md5s) tx.objectStore('hidden').put(true, md5)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    return md5s.length
  })
}

/** 设置页「音效」滑块的最小非零档（`SETTINGS_SCHEMA.volumeEffect` 的步长）。 */
const QUIET_EFFECT_VOLUME = 0.01

/**
 * 把「音效」音量写成最小的非零档 0.01（持久设置 `volumeEffect`，`src/settings/schema.ts`，默认 0.6；应用启动时 `bindPersistence` 从 IndexedDB 的 `settings` / `kv` 读进来）。
 * 写完要重新打开站点才生效：先 `page.goto('/')` 打开一次站点写进去，再走 `gotoSongSelect` 的正式入口。
 *
 * 55 号票（d）：E9 量的是「点唱机的音乐链在开关确认框时不断音、不突跳」，输出端采样量的是**整个输出**——界面采样（点删除钮、点取消钮时同时起 4–5 个采样，峰值 0.39–0.48）也在里面，
 * 它们的起音在输出上就是 0.047–0.064 的相邻样本差（本机无负载 3/3、16 个忙等进程 5/5，最大差的那一块与采样起点同一时刻，见 55 报告），超过基线 0.0113 的 3 倍（0.034）。
 * 那不是音乐链的突跳。音效总线降到 0.01，界面采样在输出上只剩约 1/60（0.6 → 0.01）。
 *
 * **不能写 0**：官方 `MusicController.Duck`（`MusicController.cs:298-300`）在样本音量为 0 时整段不做，本仓照做（`AudioManager.duckMusic`、`musicDuck.ts:116`），
 * 写成 0 则确认框根本不压低音乐，`__owMusicDuckState` 钩子也永远不会出现，E9 就不再量压低了。非零时 duck 的行为与音量大小无关（只比较是否为 0）。
 */
export async function quietEffectVolumeInStore(page: Page): Promise<void> {
  // 设置键只经 `SETTINGS_SCHEMA` 访问（`noBareStringKeys.test.mts` 查全仓裸字符串键）。
  await page.evaluate(async ([settingKey, volume]) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('settings')
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(volume, settingKey)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, [SETTINGS_SCHEMA.volumeEffect.key, QUIET_EFFECT_VOLUME] as const)
}

// ---------------------------------------------------------------------------------------------
// 音频图的真实连接（E5：扫频与 duck 串联共存）
// ---------------------------------------------------------------------------------------------

export interface GraphBottleneck {
  /** 双二阶滤镜在页面里的创建序号（`createBiquadFilter` 的第几个，从 0 起）。 */
  id: number
  type: string
  hz: number
}

export interface GraphReport {
  /** 此刻有没有一条点唱机的媒体源经由真实连接通到 `ctx.destination`。 */
  reaches: boolean
  /** 从该媒体源到输出的**每一条**路径都必经的双二阶滤镜（去掉它，源就到不了输出），按创建序号排序。 */
  bottlenecks: GraphBottleneck[]
}

/**
 * `page.addInitScript`：包 `AudioNode.prototype.connect / disconnect`，记下页面里所有 AudioNode 之间的真实连接，再暴露 `window.__owGraph()`。
 * 先调浏览器自己的 `connect` / `disconnect`，成功了才记（真实 Web Audio 对不存在的边 `disconnect` 会抛 InvalidAccessError，假 AudioContext 不会）。
 * 报告回答的是：点唱机的声音要到输出，必须经过哪几个滤镜。节点参数读数回答不了「滤镜真的接在路上」这一点。
 */
export function installGraphProbe(): void {
  const edges = new Map<AudioNode, Set<AudioNode>>()
  const biquads: BiquadFilterNode[] = []
  const sources: AudioNode[] = []
  const proto = AudioNode.prototype as unknown as { connect: (...args: unknown[]) => unknown; disconnect: (...args: unknown[]) => void }
  const originalConnect = proto.connect
  const originalDisconnect = proto.disconnect
  proto.connect = function (this: AudioNode, ...args: unknown[]): unknown {
    const result = originalConnect.apply(this, args)
    const destination = args[0]
    if (destination instanceof AudioNode) {
      let out = edges.get(this)
      if (!out) edges.set(this, (out = new Set()))
      out.add(destination)
    }
    return result
  }
  proto.disconnect = function (this: AudioNode, ...args: unknown[]): void {
    originalDisconnect.apply(this, args)
    const destination = args[0]
    if (destination instanceof AudioNode) edges.get(this)?.delete(destination)
    else if (args.length === 0) edges.delete(this)
  }
  const originalBiquad = BaseAudioContext.prototype.createBiquadFilter
  BaseAudioContext.prototype.createBiquadFilter = function (this: BaseAudioContext): BiquadFilterNode {
    const node = originalBiquad.call(this)
    biquads.push(node)
    return node
  }
  const originalMediaSource = AudioContext.prototype.createMediaElementSource
  AudioContext.prototype.createMediaElementSource = function (this: AudioContext, element: HTMLMediaElement): MediaElementAudioSourceNode {
    const node = originalMediaSource.call(this, element)
    sources.push(node)
    return node
  }
  const reaches = (from: AudioNode, skip: AudioNode | null): boolean => {
    const seen = new Set<AudioNode>([from])
    const queue: AudioNode[] = [from]
    while (queue.length > 0) {
      const node = queue.shift()!
      for (const next of edges.get(node) ?? []) {
        if (next === skip || seen.has(next)) continue
        if (next instanceof AudioDestinationNode) return true
        seen.add(next)
        queue.push(next)
      }
    }
    return false
  }
  ;(window as unknown as { __owGraph: () => GraphReport }).__owGraph = () => {
    const live = sources.filter((source) => reaches(source, null))
    const source = live[live.length - 1]
    if (!source) return { reaches: false, bottlenecks: [] }
    const bottlenecks: GraphBottleneck[] = []
    biquads.forEach((node, id) => {
      if (!reaches(source, node)) bottlenecks.push({ id, type: node.type, hz: node.frequency.value })
    })
    return { reaches: true, bottlenecks }
  }
}

export async function readGraph(page: Page): Promise<GraphReport> {
  return page.evaluate(() => {
    const report = (window as unknown as { __owGraph?: () => GraphReport }).__owGraph
    if (!report) throw new Error('没装 installGraphProbe')
    return report()
  })
}
