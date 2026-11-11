// 18e（D250）：taiko 输入鼓面照官方 Argon——只亮被敲的那一象限，闪光走游玩时间——端到端 spec（真实键盘 → `attachInput` → 钩子读四个象限的 alpha）。
//
// 契约（票面「范围追加 D250」验收，各自一条用例，拔线时各红各自那条）：
//   G1. 无 mod：按 D（左咔 `rimLeft`）只亮左外圈，其余三块整段采样恒为 0；峰值 ≤ 0.5（官方单按一次 `FadeTo(min(alpha + 0.5, 1))`），降段按游玩时间走：
//       alpha = 0.5 × (1 − (t − S − 40) / 750)⁵（`FadeOut(750, OutQuint)`），对游玩时间线性化后斜率 = −1/750。→ 拔线 m7（象限压回两类）红；m8（改回墙钟）不红（第二段实测：无 mod 时游玩时间与墙钟同速，G1 分辨不出，分辨靠 G2、G3）。
//   G2. DT：同一条曲线对游玩时间的斜率不变（−1/750），对墙钟的斜率 = −1.5/750 ⇒ 降段墙钟时长 = 750 / 1.5 = 500 ms = 无 mod 的 2/3。→ 拔线 m8（改回墙钟）红；m7 也红（隔离判据）。
//   G3. 暂停：按键之后立即暂停，闪光冻结（alpha 与 trackTimeMs 在 1.2 s 墙钟内逐位不变）；暂停期间的按键不闪。→ 拔线 m8 红；m7 也红（隔离判据与「暂停期间按 J」读到被 F 带亮的 centreRight）。
//
//   G4. 发光剖面（第二段补）：冻结的闪光帧减同状态的无闪光参考帧，沿圆心向左上 35° 的射线，各点各通道 = 官方 Glow 曲线 colour × 0.66 × α × (1 − d / 50 单位)²（±3 级）。→ 拔线 m10（发光不透明度压成 0）红。
//
// 官方（`pinned-b11b274d`）：`ArgonInputDrum.cs:195-218`（`TaikoHalfDrum.OnPressed`：`FadeTo(min(alpha + 0.5, 1), 40, OutQuint)` 接 `FadeOut(750, OutQuint)`）；
// 鼓面在 `Playfield` 里、`Playfield` 挂在 `FrameStabilityContainer` 之下（`DrawableRuleset.cs:177-187`）⇒ 闪光走游玩时钟。
//
// 测量纪律（同 18d / 22h-2）：
//   - 期望曲线是本文件手写的官方公式；读数是钩子 `__owVisibility().drum.alpha`（真实 Pixi 容器 alpha）与同一次读数里的 `trackTimeMs`，墙钟来自页内 `performance.now()`。
//   - 页内每个 rAF 读一次钩子（无副作用），不依赖 Playwright 往返的时刻；起点 S 不假设，从降段的线性化拟合里得出。
//   - 「某象限没亮」用整段采样恒为 0 证明，同一条轨迹里另一象限的正期望（峰值、降段）做对照。
//   - 判据阈值定之前先读现场值，留档在 annotations（`18e-drum-readings`）；本机 `--gpu` 下 rAF 约 32 fps（CLAUDE.md），所以峰值判据取「≥ 0.40」（升段 40 ms 可能落在两帧之间，
//     峰值之后一帧 ≤ 31 ms ⇒ alpha ≥ 0.5 × (1 − 31/750)⁵ ≈ 0.40），斜率判据取比值容差而不是帧数。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { buildOsz } from './helpers/visibility22h'
import { decodePng } from './helpers/skin39d'
import { getStageBox, saveJson, seekPaused } from './helpers/catch19f-page'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'

// ---------------------------------------------------------------------------------------------------------------------------------
// 夹具（自造，非社区谱面）：一行红线 120 BPM；唯一的物件在 30000，按键发生在开局后几秒内，离它很远（不会判到它）。
// ---------------------------------------------------------------------------------------------------------------------------------

function buildFixture18eDrumOsz(beatmapSetId: number): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:18e Taiko Drum Flash
TitleUnicode:18e Taiko Drum Flash
Artist:18e
ArtistUnicode:18e
Creator:18e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
256,192,30000,1,0,0:0:0:0:
`
  return buildOsz('fixture-taiko18e-drum', text, 36000)
}

interface Quadrants {
  readonly rimLeft: number
  readonly centreLeft: number
  readonly centreRight: number
  readonly rimRight: number
}
interface Sample {
  readonly track: number
  readonly wall: number
  readonly alpha: Quadrants
}
type TraceWindow = { __owDrumTrace?: Sample[]; __owDrumTraceOn?: boolean; __owVisibility?: () => { trackTimeMs: number; drum: { alpha: Quadrants } } | null }

/** 页内每个 rAF 记一条（游玩时间、墙钟、四个象限的 alpha）。 */
async function startTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as TraceWindow
    w.__owDrumTrace = []
    w.__owDrumTraceOn = true
    const tick = (): void => {
      if (!w.__owDrumTraceOn) return
      const snap = w.__owVisibility?.()
      if (snap) w.__owDrumTrace!.push({ track: snap.trackTimeMs, wall: performance.now(), alpha: snap.drum.alpha })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}
async function stopTrace(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as TraceWindow
    w.__owDrumTraceOn = false
    return w.__owDrumTrace ?? []
  })
}

/** 最小二乘直线 y = a + b·x。 */
function fitLine(xs: readonly number[], ys: readonly number[]): { a: number; b: number; maxResidual: number } {
  const n = xs.length
  const mx = xs.reduce((s, x) => s + x, 0) / n
  const my = ys.reduce((s, y) => s + y, 0) / n
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) * (xs[i]! - mx)
    sxy += (xs[i]! - mx) * (ys[i]! - my)
  }
  const b = sxy / sxx
  const a = my - b * mx
  let maxResidual = 0
  for (let i = 0; i < n; i++) maxResidual = Math.max(maxResidual, Math.abs(ys[i]! - (a + b * xs[i]!)))
  return { a, b, maxResidual }
}

/**
 * 降段线性化：官方降段 alpha = peak × (1 − x)⁵（x = 降段已过时间 / 750，`1 − OutQuint(x)`），所以 (alpha / peak)^(1/5) = 1 − x 对时间是直线，
 * 斜率 = −1 / 750（每个游玩 ms）。取峰值之后、alpha ∈ [0.01, 0.35] 的采样（升段与零段不在内），分别对游玩时间与墙钟拟合。
 */
function analyseFall(samples: readonly Sample[], quadrant: keyof Quadrants): { peak: number; points: number; track: ReturnType<typeof fitLine>; wall: ReturnType<typeof fitLine> } {
  const alphas = samples.map((s) => s.alpha[quadrant])
  const peak = Math.max(...alphas)
  const peakIndex = alphas.indexOf(peak)
  const pts = samples.slice(peakIndex + 1).filter((s) => s.alpha[quadrant] >= 0.01 && s.alpha[quadrant] <= 0.35)
  const u = pts.map((s) => Math.pow(s.alpha[quadrant] / 0.5, 1 / 5))
  return { peak, points: pts.length, track: fitLine(pts.map((s) => s.track), u), wall: fitLine(pts.map((s) => s.wall), u) }
}

let currentRec: Record<string, unknown> | null = null
test.afterEach(async ({}, testInfo) => {
  if (currentRec) testInfo.annotations.push({ type: '18e-drum-readings', description: JSON.stringify(currentRec) })
  currentRec = null
})

async function startWithMods(page: Page, beatmapSetId: number, mods: readonly string[]): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: '18e-drum.osz', mimeType: 'application/octet-stream', buffer: buildFixture18eDrumOsz(beatmapSetId) })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  for (const acronym of mods) {
    await openSongSelectMods(page)
    await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
    await closeSongSelectMods(page)
    const summary = await page.getByTestId('footer-mods-summary-mods').textContent()
    expect((summary ?? '').split(/\s+/).includes(acronym), `页脚摘要应含 ${acronym}，实际「${summary}」`).toBe(true)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // `ResizeObserver` 追加纠正画布尺寸是异步的：等它落定。
  await page.waitForTimeout(400)
}

/** 按一次 D（左咔）并采样到闪光结束；返回整条轨迹。 */
async function pressRimLeftAndTrace(page: Page): Promise<Sample[]> {
  await startTrace(page)
  await page.waitForTimeout(150) // 前置：按键之前的静止段，四个象限都应是 0
  await page.keyboard.press('d')
  await page.waitForTimeout(1500) // 无 mod 的闪光 790 ms；DT 约 527 ms
  return stopTrace(page)
}

/**
 * G4 用：按 D，并在页内同一个 rAF 回调里读到 rimLeft ≥ 0.4 就派发 Esc（keydown + keyup，派到焦点元素上、冒泡到 window，与真按键同一条监听路径）。
 * 升段 40 ms 之后闪光按 0.5 × (1 − x)⁵ 往下走，≥ 0.40 的窗口只有峰值帧加一帧（本机 `--gpu` 下 rAF 约 31 ms，两帧约 62 ms，门禁实测 `atLeast04` 为 1–2）。
 * 原来的写法是页内等到 ≥ 0.4，再回到 Playwright 发 Esc、等 `data-play-state === 'paused'`：这一来一回本机 18–108 ms 不等（暂停定格读到 0.30 / 0.36，对「冻结的闪光应在 [0.40, 0.50]」红）。
 * 暂停是 keydown 里同步的（`Gameplay.svelte` `onGlobalKeydown` → `requestPause` → `pauseClock`），暂停之后渲染循环不再推进，容器 alpha 就停在回调里读到的那一帧，所以定格值 ≥ 0.4 由构造保证，不靠时间碰巧。
 * 监视先于按键装好（`evaluate` 先发、`press` 后发，按键前 alpha 恒为 0 不会误触）。5 s 内没读到 ≥ 0.4 就拒绝，消息里带这段时间读到的最大 alpha 与帧数，区分「按键没送到」（最大 0，再看 data-play-state 是不是已经不在 playing）和「帧太稀漏过窗口」（最大 > 0）。
 * 返回触发暂停那一帧读到的 alpha。
 */
async function pressRimLeftAndPauseAtPeak(page: Page): Promise<number> {
  const armed = page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const w = window as unknown as TraceWindow
        const deadline = performance.now() + 5000
        let maxAlpha = 0
        let frames = 0
        const tick = (): void => {
          const alpha = w.__owVisibility?.()?.drum.alpha.rimLeft ?? 0
          frames++
          maxAlpha = Math.max(maxAlpha, alpha)
          if (alpha >= 0.4) {
            const target = document.activeElement ?? document.body
            for (const type of ['keydown', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
            resolve(alpha)
          } else if (performance.now() > deadline) {
            const playState = document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state')
            reject(new Error(`5 s 内 rimLeft 没读到 ≥ 0.4：最大 ${maxAlpha}，共 ${frames} 帧，data-play-state = ${playState}`))
          } else {
            requestAnimationFrame(tick)
          }
        }
        requestAnimationFrame(tick)
      }),
  )
  const [pausedAt] = await Promise.all([armed, page.keyboard.press('d')])
  return pausedAt
}

function expectIsolation(samples: readonly Sample[], lit: keyof Quadrants): void {
  for (const other of ['rimLeft', 'centreLeft', 'centreRight', 'rimRight'] as const) {
    if (other === lit) continue
    const max = Math.max(...samples.map((s) => s.alpha[other]))
    expect.soft(max, `按 ${lit} 之后 ${other} 在整段采样里应恒为 0，最大值 ${max}`).toBe(0)
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// G1：无 mod
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D250）：按左咔只亮左外圈，其余三块恒为 0；峰值 ≤ 0.5；降段按游玩时间（对游玩时间斜率 −1/750，对墙钟也是 −1/750）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startWithMods(page, -18560, [])

  const samples = await pressRimLeftAndTrace(page)
  const rec: Record<string, unknown> = { samples: samples.length }
  currentRec = rec
  expect(samples.length, '前置：整段应采到足够的帧').toBeGreaterThan(30)
  expect(samples[0]!.alpha, '前置：采样开始时四个象限都应是 0').toEqual({ rimLeft: 0, centreLeft: 0, centreRight: 0, rimRight: 0 })

  expectIsolation(samples, 'rimLeft')
  const fall = analyseFall(samples, 'rimLeft')
  rec.fall = { peak: fall.peak, points: fall.points, trackSlope: fall.track.b, trackResidual: fall.track.maxResidual, wallSlope: fall.wall.b, wallResidual: fall.wall.maxResidual }
  const trackRate = (samples[samples.length - 1]!.track - samples[0]!.track) / (samples[samples.length - 1]!.wall - samples[0]!.wall)
  rec.trackRate = trackRate
  expect.soft(Math.abs(trackRate - 1), `前置：无 mod 时游玩时间应与墙钟同速，实测比值 ${trackRate}`).toBeLessThanOrEqual(0.05)

  expect(fall.peak, '被敲的象限应亮起').toBeGreaterThan(0)
  expect.soft(fall.peak, `峰值 ${fall.peak} 不得超过单按一次的 0.5`).toBeLessThanOrEqual(0.5 + 1e-9)
  expect.soft(fall.peak, `峰值 ${fall.peak}：升段 40 ms 之后至多隔一帧（≤ 31 ms）采样，alpha 应 ≥ 0.40`).toBeGreaterThanOrEqual(0.4)
  expect(fall.points, '前置：降段里应有足够的采样点做拟合').toBeGreaterThanOrEqual(8)
  expect.soft(fall.track.maxResidual, `降段线性化后对游玩时间的拟合残差 ${fall.track.maxResidual}（(alpha/0.5)^(1/5) 应是时间的直线）`).toBeLessThanOrEqual(0.02)
  expect.soft(Math.abs(fall.track.b * 750 + 1), `降段对游玩时间的斜率 ${fall.track.b}，应为 −1/750 = ${-1 / 750}（偏差 ${Math.abs(fall.track.b * 750 + 1)}）`).toBeLessThanOrEqual(0.04)
  expect.soft(Math.abs(fall.wall.b * 750 + 1), `无 mod：降段对墙钟的斜率 ${fall.wall.b}，应同为 −1/750（偏差 ${Math.abs(fall.wall.b * 750 + 1)}）`).toBeLessThanOrEqual(0.08)

  await saveJson(testInfo, '18e-drum-flash-nomod.json', { rec, samples })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// G2：DT
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D250）：DT 下闪光仍走游玩时间——降段对游玩时间的斜率不变（−1/750），对墙钟的斜率 = −1.5/750（墙钟时长 500 ms = 无 mod 的 2/3）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startWithMods(page, -18561, ['DT'])

  const samples = await pressRimLeftAndTrace(page)
  const rec: Record<string, unknown> = { samples: samples.length }
  currentRec = rec
  expect(samples.length, '前置：整段应采到足够的帧').toBeGreaterThan(20)
  const trackRate = (samples[samples.length - 1]!.track - samples[0]!.track) / (samples[samples.length - 1]!.wall - samples[0]!.wall)
  rec.trackRate = trackRate
  expect(Math.abs(trackRate - 1.5), `前置：DT 下游玩时间应是墙钟的 1.5 倍，实测比值 ${trackRate}`).toBeLessThanOrEqual(0.08)

  expectIsolation(samples, 'rimLeft')
  const fall = analyseFall(samples, 'rimLeft')
  const wallDurationMs = -1 / fall.wall.b
  rec.fall = { peak: fall.peak, points: fall.points, trackSlope: fall.track.b, wallSlope: fall.wall.b, wallDurationMs, trackResidual: fall.track.maxResidual, wallResidual: fall.wall.maxResidual }
  expect(fall.peak, '被敲的象限应亮起').toBeGreaterThan(0)
  expect(fall.points, '前置：降段里应有足够的采样点做拟合（DT 降段只有约 500 ms 墙钟）').toBeGreaterThanOrEqual(6)
  expect.soft(Math.abs(fall.track.b * 750 + 1), `DT：降段对游玩时间的斜率 ${fall.track.b}，应仍为 −1/750（偏差 ${Math.abs(fall.track.b * 750 + 1)}）`).toBeLessThanOrEqual(0.04)
  expect.soft(Math.abs(wallDurationMs - 500), `DT：降段墙钟时长 ${wallDurationMs} ms，应为 750 / 1.5 = 500 ms（无 mod 是 750 ms，墙钟时长之比 2/3）`).toBeLessThanOrEqual(40)
  expect.soft(Math.abs(wallDurationMs / 750 - 2 / 3), `DT / 无 mod 的墙钟时长之比 ${wallDurationMs / 750}，应为 2/3`).toBeLessThanOrEqual(0.06)

  await saveJson(testInfo, '18e-drum-flash-dt.json', { rec, samples })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// G3：暂停冻结
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D250）：按键之后立即暂停——闪光冻结（alpha 与 trackTimeMs 在 1.2 s 墙钟内逐位不变）；暂停期间的按键不闪', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startWithMods(page, -18562, [])

  await page.keyboard.press('f') // 左咚 centreLeft
  // 第二段（2026-10-21）修刺激里的竞态：Playwright 两次 `keyboard.press` 之间只隔几毫秒，比一帧（本机 `--gpu` 下约 31 ms）短，暂停常常落在按键之后、下一次渲染之前。
  // 渲染器只在 `render(…, trackTimeMs)` 里推进闪光，而暂停把游玩时钟冻在上一次渲染的时刻，这时按键的时刻（`correctedTrackTimeMs`）比冻结时刻还晚——「回退到按下之前就丢弃」
  // 把这次闪光整个丢掉，读到 0（官方同样：同一帧内按下又冻结，FadeTo 停在起点 0；不是产品缺陷）。先等钩子读到闪光已被渲染出来（alpha > 0），再暂停；
  // 被判的性质（暂停后 alpha 与 trackTimeMs 逐位不变、暂停期间按键不闪）与全部判据不变。诊断读数见 `.tmp/18e-shots/<g3debug 时间戳>/g3debug.json`。
  await page.waitForFunction(() => ((window as unknown as TraceWindow).__owVisibility?.()?.drum.alpha.centreLeft ?? 0) > 0, null, { polling: 'raf', timeout: 5000 })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)

  const read = async (): Promise<{ track: number; alpha: Quadrants }> =>
    page.evaluate(() => {
      const snap = (window as unknown as TraceWindow).__owVisibility?.()
      if (!snap) throw new Error('钩子 __owVisibility 不存在')
      return { track: snap.trackTimeMs, alpha: snap.drum.alpha }
    })
  const first = await read()
  const rec: Record<string, unknown> = { first }
  currentRec = rec
  expect(first.alpha.centreLeft, '前置：暂停那一刻 centreLeft 的闪光尚在进行（按键到暂停之间不得超过 790 ms 游玩时间）').toBeGreaterThan(0)
  await page.waitForTimeout(1200)
  const second = await read()
  rec.second = second
  expect.soft(second.track, `暂停期间 trackTimeMs 应不动：${first.track} → ${second.track}`).toBe(first.track)
  expect.soft(second.alpha.centreLeft, `暂停期间 alpha 应冻结：${first.alpha.centreLeft} → ${second.alpha.centreLeft}`).toBe(first.alpha.centreLeft)
  expectIsolation([{ track: first.track, wall: 0, alpha: first.alpha }, { track: second.track, wall: 1200, alpha: second.alpha }], 'centreLeft')

  // 暂停期间按 J（centreRight）：输入被闸门挡掉，不闪。
  await page.keyboard.press('j')
  await page.waitForTimeout(200)
  const third = await read()
  rec.third = third
  expect.soft(third.alpha.centreRight, `暂停期间按 J 不应点亮 centreRight，读到 ${third.alpha.centreRight}`).toBe(0)

  await saveJson(testInfo, '18e-drum-flash-pause.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// G4：发光的径向剖面（第二段补，2026-10-21：视觉循环第 1 轮读到「33 层同心加色圆」比官方曲线暗、外缘被截断）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18e（D250）：发光剖面——冻结的闪光帧减同状态的无闪光参考帧，沿圆心向左上 35° 的射线，各点各通道 = 官方 Glow 曲线 colour × 0.66 × α × (1 − d / 50 单位)²（±3 级）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startWithMods(page, -18563, [])

  // 官方公式（手写，不 import 产品）：barHeight = 画布高 × 200/768（16:9）、鼓面 1 单位 = 0.9 × barHeight / 200、圆心 (0.45 × barHeight, 轨道中线)、咔外圈半径 90 单位、发光半径 50 单位。
  const stage = await getStageBox(page)
  expect(stage.width, '前置：画布宽应随视口').toBe(1280)
  const bar = (stage.height * 200) / 768
  const unit = (0.9 * bar) / 200
  const centreX = 0.45 * bar
  const centreY = (stage.height * 135) / 480 + bar / 2
  const rimR = 90 * unit
  const glowR = 50 * unit

  const pausedAt = await pressRimLeftAndPauseAtPeak(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await page.waitForTimeout(1500) // 背景 dim 过渡；闪光已冻结，不随时间变
  const frozen = await page.evaluate(() => {
    const snap = (window as unknown as TraceWindow).__owVisibility?.()
    return snap ? { track: snap.trackTimeMs, alpha: snap.drum.alpha } : null
  })
  expect(frozen, '钩子 __owVisibility 应存在').not.toBeNull()
  const lit = decodePng(await page.screenshot())
  // 同一暂停状态回拨到 0（游玩时间回退到按下之前 → 闪光丢弃），再截一张参考帧。
  await seekPaused(page, 0)
  await page.waitForFunction(() => ((window as unknown as TraceWindow).__owVisibility?.()?.drum.alpha.rimLeft ?? 1) === 0, null, { polling: 'raf', timeout: 5000 })
  await page.waitForTimeout(300)
  const ref = decodePng(await page.screenshot())

  const alpha = frozen!.alpha.rimLeft
  const rec: Record<string, unknown> = { pausedAt, frozen, centreX, centreY, rimR, glowR }
  currentRec = rec
  expect(alpha, '前置：冻结的闪光应在 [0.40, 0.50]（升段刚完成）').toBeGreaterThanOrEqual(0.4)
  expect(frozen!.alpha.centreLeft + frozen!.alpha.centreRight + frozen!.alpha.rimRight, '前置：其余三个象限为 0').toBe(0)
  const colour = [126, 215, 253]
  const theta = (35 * Math.PI) / 180
  const rows: { d: number; diff: number[]; want: number[]; res: number[] }[] = []
  for (let d = 2; d <= glowR - 4; d += 2) {
    const x = Math.round(centreX - Math.sin(theta) * (rimR + d))
    const y = Math.round(centreY - Math.cos(theta) * (rimR + d))
    const a = lit.getPixel(x, y)
    const b = ref.getPixel(x, y)
    const diff = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    // 取样点取整到像素之后，实际离圆边的距离（按像素中心算）与名义的 d 差至多 0.7 px，曲线在 d ≈ 4 px 处每 px 变 3 级——用实际距离算期望，不让取整噪声进判据。
    const dActual = Math.hypot(x + 0.5 - centreX, y + 0.5 - centreY) - rimR
    const k = Math.pow(1 - dActual / glowR, 2)
    const want = colour.map((c) => c * 0.66 * alpha * k)
    rows.push({ d, diff, want: want.map((v) => +v.toFixed(1)), res: diff.map((v, i) => +(v - want[i]!).toFixed(1)) })
  }
  rec.rows = rows
  expect(rows.length, '前置：射线上应有足够的取样点').toBeGreaterThanOrEqual(15)
  const worst = rows.reduce((m, r) => Math.max(m, ...r.res.map((v) => Math.abs(v))), 0)
  rec.worst = worst
  expect.soft(worst, `发光剖面与官方曲线的最大残差 ${worst} 级（应 ≤ 3；逐点见 18e-drum-readings）：${JSON.stringify(rows.filter((r) => r.res.some((v) => Math.abs(v) > 3)).slice(0, 4))}`).toBeLessThanOrEqual(3)
  // 外缘不被截断：离边 80% 发光半径处官方曲线是 (0.2)² = 0.04 × colour × 0.66 × α——蓝通道 ≈ 3：读数应 ≥ 1。
  const edge = rows.find((r) => r.d >= 0.8 * glowR - 2)
  rec.edge = edge
  expect.soft(edge?.diff[2] ?? 0, `离边 80% 发光半径处蓝通道差分 ${edge?.diff[2]}，官方曲线约 ${edge?.want[2]}（外缘被截断时读到 0）`).toBeGreaterThanOrEqual(1)

  await saveJson(testInfo, '18e-drum-glow-profile.json', rec)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
