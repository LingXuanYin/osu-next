// 22h-4 端到端的页面侧 helper（HD / FL / Cover / Fade In 的四模式端到端：E1–E6）。
//
// 纪律（设计报告 §4.2 开头四条）：
//   1. 真实面板点 `mod-chip-xx`；
//   2. 读钩子 `window.__owVisibility()` 里的真实 Pixi 状态（精灵 alpha / position / 遮罩精灵几何），不读产品里的公式副本；
//   3. 预测值只用本文件自己的公式（从官方出处重写，下面每个函数注了出处），**不 import 产品里的计算函数**；产品代码只以类型出现；
//   4. 预测用钩子回报的 `trackTimeMs`，不用请求的 t。
//
// 夹具全部自造、纯 ASCII，不用社区谱面。时间线按「读数时刻」设计，见各 `*Map`。

import { expect, type Page } from '@playwright/test'
import { openSongSelectMods, closeSongSelectMods } from './songSelect43d'
import { waitForGameplayPlaying } from './gameplayReady'
import { disableBreakLighten, pauseOnce, seekPaused } from './catch19f-page'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture } from './trackTime'
import { readVisibility, SEEK_TOL_MS, type VisibilitySnapshot, type TaikoVisibilitySnapshot } from './visibility22h'
import { parkPointerOffLoaderColumn } from './loaderPointer'
import { GAMEPLAY_CANVAS } from './gameplayCanvas'

export type { VisibilitySnapshot, TaikoVisibilitySnapshot }
export { readVisibility, SEEK_TOL_MS }

export type Mode = 'osu' | 'taiko' | 'catch' | 'mania'

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具：见 `visibility22h4-fixtures.ts`（纯 node，视觉循环脚本共用），这里转出。
// ───────────────────────────────────────────────────────────────────────────────────────────
export * from './visibility22h4-fixtures'

// ───────────────────────────────────────────────────────────────────────────────────────────
// 进游玩（真实入口：选歌页导入 → 开 mod 面板点芯片 → 开始）
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 与 `19h-catch-fall-time.spec.ts` 的 `importOszWithModsAndStart` 同一手法：导入、点 mod 芯片、关面板、开始。 */
export async function startWithMods(page: Page, osz: Buffer, fixtureName: string, chips: readonly string[]): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  for (const chip of chips) {
    await openSongSelectMods(page)
    const el = page.getByTestId(`mod-chip-${chip}`)
    await el.click()
    await expect(el).toHaveClass(/active/)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** 面板当前选中的 acronym 集合（`.active` 的芯片，排序后）。 */
export async function activeChips(page: Page): Promise<string[]> {
  const list = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="mod-chip-"].active')).map((el) => (el.getAttribute('data-testid') ?? '').replace('mod-chip-', '').toUpperCase()),
  )
  return list.sort()
}

/** 暂停态 seek 到 `tMs`，读钩子；钩子回报的 `trackTimeMs` 不在 ±SEEK_TOL_MS 内就再读（最多 3 次）。 */
export async function readAt<T extends VisibilitySnapshot = VisibilitySnapshot>(page: Page, tMs: number): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seekPaused(page, tMs)
    const snap = await readVisibility<T>(page)
    expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
    if (Math.abs(snap!.trackTimeMs - tMs) <= SEEK_TOL_MS) return snap!
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里（钩子回报的 trackTimeMs 一直不在 ±${SEEK_TOL_MS} ms 内）`)
}

export async function twoFrames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 预测公式（本文件自己从官方出处重写；`pinned-b11b274d`）
// ───────────────────────────────────────────────────────────────────────────────────────────

export const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x)

/** 官方 `DifficultyRange(AR, 1800, 1200, 450)`（`OsuHitObject.cs:37,42,47`）。 */
export function osuPreemptMs(ar: number): number {
  if (ar > 5) return 1200 - (750 * (ar - 5)) / 5
  if (ar < 5) return 1200 + (600 * (5 - ar)) / 5
  return 1200
}

/** osu! HD 圆圈（含滑条头）：淡入 0.4P 自 S−P 起，淡出自 S−P+0.4P 起、时长 0.3P（`OsuModHidden.cs:45-46,164-165`）。 */
export function expectOsuHdCircle(t: number, S: number, P: number): number {
  const fadeInEnd = 0.4 * P
  const fadeIn = clamp01((t - (S - P)) / fadeInEnd)
  const fadeOutStart = S - P + fadeInEnd
  const fadeOut = 1 - clamp01((t - fadeOutStart) / (0.3 * P))
  return Math.min(fadeIn, fadeOut)
}

/** osu! HD 滑条本体：默认淡入 F = 400·min(1, P/450)；淡出自 S−P+F 起、到终点，`Easing.Out`（`OsuModHidden.cs:123,164-173`）。`1 − Out(u) = (1 − u)²`。 */
export function expectOsuHdSliderBody(t: number, S: number, P: number, E: number): number {
  const F = 400 * Math.min(1, P / 450)
  const fadeIn = clamp01((t - (S - P)) / F)
  const start = S - P + F
  const u = clamp01((t - start) / (E - start))
  return Math.min(fadeIn, (1 - u) * (1 - u))
}

/** osu! HD 滑条 tick：自己的 preempt（`SliderTick.cs:22-31`：首段 offset = 0.66P）；淡出时长 d = min(preempt − 150, 1000)，自 T−d 起（`OsuModHidden.cs:175-177`）；
 *  进场 150 ms 线性（`DrawableSliderTick.cs` 的 ANIM_DURATION），锚在 T − preempt。 */
export function expectOsuHdTick(t: number, T: number, S: number, P: number): { alpha: number; preempt: number; d: number } {
  const preempt = (T - S) / 2 + P * 0.66 // 单段滑条的第一段：SpanStartTime = S
  const d = Math.min(preempt - 150, 1000)
  const entrance = clamp01((t - (T - preempt)) / 150)
  const fadeOut = 1 - clamp01((t - (T - d)) / d)
  return { alpha: entrance * fadeOut, preempt, d }
}

/** taiko 的 timeRange（`TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`，`:62-86`）：宽高比夹到 [5:4, 16:9]；`(aspect·480 − 160)/100·1000/1.4`。SV 1 时 preempt = timeRange。 */
export function taikoTimeRangeMs(stageW: number, stageH: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, stageW / stageH))
  return (((aspect * 480 - 160) / 100) * 1000) / 1.4
}

/** taiko HD（`TaikoModHidden.cs:25,31,51-57`）：自 S−preempt 起淡出，时长 0.375·preempt。 */
export function expectTaikoHd(t: number, S: number, preempt: number): number {
  return 1 - clamp01((t - (S - preempt)) / (0.375 * preempt))
}

/** catch 的 preempt P：`DifficultyRange(AR, 1800, 1200, 450)` 取 `(int)`（`CatchHitObject.cs:153`）。 */
export function catchPreemptMs(ar: number): number {
  return Math.trunc(osuPreemptMs(ar))
}

/** catch HD（`CatchModHidden.cs:20-21,55-59`）：offset = 0.6P，duration = offset − 0.44P。 */
export function expectCatchHd(t: number, S: number, P: number): number {
  const offset = 0.6 * P
  const duration = offset - 0.44 * P
  return 1 - clamp01((t - (S - offset)) / duration)
}

/** mania HD / FI 的覆盖量（`ManiaModHidden.cs:26-30,60-65`），参考高度 768。 */
export function expectManiaHdCoverage(combo: number, isBreak: boolean): number {
  return isBreak ? 0 : Math.min(400, 160 + combo * 0.5) / 768
}

// ---- FL ------------------------------------------------------------------------------------

/** 官方默认尺寸（`*ModFlashlight.cs` 的 `DefaultFlashlightSize`）。 */
export const FL_DEFAULT_SIZE: Readonly<Record<Mode, number>> = { osu: 125, taiko: 200, catch: 203.125, mania: 50 }

/** FL 目标尺寸（playfield 单位）：`default × (休息 ? 2.5 : comboBased ? comboScale : 1)`（`ModFlashlight.cs:162-182`；catch `CatchModFlashlight.cs:50-58`）。 */
export function expectFlSize(mode: Mode, combo: number, isBreak: boolean): number {
  const comboBased = mode !== 'mania' // `ManiaModFlashlight.cs:25`：默认 false
  let size = FL_DEFAULT_SIZE[mode]
  if (isBreak) return size * 2.5
  if (comboBased) {
    if (mode === 'catch') size *= combo >= 200 ? 0.77 : combo >= 100 ? 0.885 : 1
    else size *= combo >= 200 ? 0.625 : combo >= 100 ? 0.8125 : 1
  }
  return size
}

// ---- 几何（画布 = 舞台元素的 clientWidth × clientHeight）-------------------------------------------

export interface Stage {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

/** 官方 `DrawSizePreservingFillContainer`（1024×768，Minimum）。 */
export const gameScale = (s: Stage): number => Math.min(s.width / 1024, s.height / 768)

/** osu!、catch：osu!pixel → 画布 = `gameScale × 0.8·1024/512`（`OsuPlayfieldAdjustmentContainer` / `CatchPlayfieldAdjustmentContainer` 的 0.8 与 ScalingContainer 的 1.6）。 */
export const playfieldScale = (s: Stage): number => gameScale(s) * 1.6

/** taiko：官方 `TaikoPlayfieldAdjustmentContainer.Update`（`:32-59`）。返回 playfield（高 200 单位）的屏上高度 = FL 1 个「单位」×200。 */
export function taikoBarHeightPx(s: Stage): number {
  const base = 200 / 768
  const aspect = s.width / s.height
  let rel = base
  if (aspect > 16 / 9) rel *= aspect / (16 / 9)
  else if (aspect < 5 / 4) rel *= aspect / (5 / 4)
  rel = Math.min(rel, 1 / 3)
  return s.height * rel
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 按步推进（密集夹具、跟随 / dim 用）：每一步 `__owRequestSeek(timeMs)` → 派发动作 → 等两帧 → 读钩子与 ruleset
// ───────────────────────────────────────────────────────────────────────────────────────────
// 为什么用 seek 而不是真实经过时间：与 `playCirclesPreciselyUntilTimedIn`（`gameplayReady.ts`）同一做法——seek 是同步的、不经过 rAF 调度，
// 派发时刻等于步的命名时刻，不受并发负载影响；这里额外在每一步之后等两帧，让渲染器读到这一步的 combo / 光标，再读钩子。
// 只向前 seek（不回退），所以不会撤销已经做出的判定。

export type StepAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'click'; readonly clientX: number; readonly clientY: number }
  | { readonly kind: 'key'; readonly code: string; readonly key: string }
  | { readonly kind: 'pointer'; readonly type: 'pointerdown' | 'pointermove' | 'pointerup'; readonly clientX: number; readonly clientY: number; readonly buttons: number }

export interface Step {
  readonly timeMs: number
  readonly action: StepAction
  /** 缺省为真：动作之后等两帧、读钩子与 ruleset。设为假时只 seek + 派发（紧凑循环用，不等帧、不读）。 */
  readonly read?: boolean
}

export interface StepReading {
  /** 步的命名时刻。 */
  readonly timeMs: number
  readonly trackTimeMs: number
  readonly combo: number
  readonly fl: { readonly cx: number; readonly cy: number; readonly radiusPx: number; readonly dim: number; readonly targetSizeUnits: number } | null
  readonly cover: { readonly coverage: number; readonly gradientAlpha: number; readonly scrollTopPx: number; readonly scrollLengthPx: number; readonly filledEdgePx: number; readonly direction: string } | null
  /** osu!：每条滑条的 `tracking`（ruleset 公开状态，诊断用）。 */
  readonly tracking: readonly boolean[] | null
}

export interface StepResult {
  /** 只含 `read !== false` 的步，按步序。 */
  readonly readings: StepReading[]
  /** 每一步（含不读的）派发之后立刻读到的谱面时间 − 步的命名时刻，取绝对值最大者；超过半个判定窗说明这次调度无效。 */
  readonly maxAbsOvershootMs: number
}

export async function stepThrough(page: Page, steps: readonly Step[]): Promise<StepResult> {
  return page.evaluate(async (scheduled) => {
    type W = {
      __owRequestSeek: (t: number) => void
      __owVisibility?: () => {
        trackTimeMs: number
        flashlight: { cx: number; cy: number; radiusPx: number; dim: number; targetSizeUnits: number } | null
        cover: { coverage: number; gradientAlpha: number; scrollTopPx: number; scrollLengthPx: number; filledEdgePx: number; direction: string } | null
      }
      __owGameplayRuleset?: () => { currentCombo?: number; sliderStates?: readonly { tracking: boolean }[] } | null
      __owCurrentTrackTimeMs?: () => number
    }
    const w = window as unknown as W
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const out: StepReading[] = []
    let maxAbsOvershootMs = 0
    for (const s of scheduled) {
      w.__owRequestSeek(s.timeMs)
      const a = s.action
      if (a.kind === 'click') {
        const init = { clientX: a.clientX, clientY: a.clientY, button: 0, bubbles: true, cancelable: true }
        stageEl.dispatchEvent(new PointerEvent('pointerdown', init))
        stageEl.dispatchEvent(new PointerEvent('pointerup', init))
      } else if (a.kind === 'key') {
        const init = { key: a.key, code: a.code, bubbles: true, cancelable: true }
        window.dispatchEvent(new KeyboardEvent('keydown', init))
        window.dispatchEvent(new KeyboardEvent('keyup', init))
      } else if (a.kind === 'pointer') {
        // pointermove 的 `button` 是 -1（W3C：自上次事件以来按键没变）；pointerdown 的 `button` 是 0。
        const init = { clientX: a.clientX, clientY: a.clientY, button: a.type === 'pointerdown' ? 0 : -1, buttons: a.buttons, bubbles: true, cancelable: true }
        stageEl.dispatchEvent(new PointerEvent(a.type, init))
      }
      const nowMs = w.__owCurrentTrackTimeMs?.() ?? Number.NaN
      const over = Math.abs(nowMs - s.timeMs)
      if (!(over <= maxAbsOvershootMs)) maxAbsOvershootMs = Number.isNaN(over) ? Number.POSITIVE_INFINITY : over
      if (s.read === false) continue
      await frames()
      const snap = w.__owVisibility?.()
      const rs = w.__owGameplayRuleset?.()
      out.push({
        timeMs: s.timeMs,
        trackTimeMs: snap ? snap.trackTimeMs : Number.NaN,
        combo: rs?.currentCombo ?? Number.NaN,
        fl: snap?.flashlight ? { cx: snap.flashlight.cx, cy: snap.flashlight.cy, radiusPx: snap.flashlight.radiusPx, dim: snap.flashlight.dim, targetSizeUnits: snap.flashlight.targetSizeUnits } : null,
        cover: snap?.cover
          ? { coverage: snap.cover.coverage, gradientAlpha: snap.cover.gradientAlpha, scrollTopPx: snap.cover.scrollTopPx, scrollLengthPx: snap.cover.scrollLengthPx, filledEdgePx: snap.cover.filledEdgePx, direction: snap.cover.direction }
          : null,
        tracking: rs?.sliderStates ? rs.sliderStates.map((x) => x.tracking) : null,
      })
    }
    return { readings: out, maxAbsOvershootMs }
  }, steps)
}

/** 舞台元素的 clientWidth / clientHeight 与页面位置。 */
export async function stageBox(page: Page): Promise<Stage> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 读 WebGL 帧缓冲的像素（不含 DOM HUD）：`readbackPoints`（`catch19f-page.ts`）的同一手法，那份没导出，这里自持一份。
// 点用页面 CSS 坐标；返回 RGB。必须在 rAF 回调里读（同一手法已被 19f 的截图 / 读回对照验证过）。
// ───────────────────────────────────────────────────────────────────────────────────────────

export async function readGlPixels(page: Page, pts: readonly (readonly [number, number])[]): Promise<([number, number, number] | null)[]> {
  return page.evaluate(
    ({ points, sel }) =>
      new Promise<([number, number, number] | null)[]>((resolve, reject) => {
        requestAnimationFrame(() => {
          // 游玩画布（`GAMEPLAY_CANVAS`，`gameplayCanvas.ts`）：找不到就报错，不回退到页上别的 canvas（221）。
          const c = document.querySelector(sel) as HTMLCanvasElement | null
          if (!c) return reject(new Error(`找不到游玩画布（${sel}）；不回退到页上别的 canvas`))
          const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGL2RenderingContext | null
          if (!gl) return resolve(points.map(() => null))
          const rect = c.getBoundingClientRect()
          const W = gl.drawingBufferWidth
          const H = gl.drawingBufferHeight
          const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          const out = points.map(([x, y]) => {
            const buf = new Uint8Array(4)
            const dx = Math.floor(((x! - rect.left) * W) / rect.width)
            const dy = Math.floor(((y! - rect.top) * H) / rect.height)
            gl.readPixels(dx, H - dy - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
            return [buf[0]!, buf[1]!, buf[2]!] as [number, number, number]
          })
          gl.bindFramebuffer(gl.FRAMEBUFFER, prev)
          resolve(out)
        })
      }),
    { points: pts.map((p) => [p[0], p[1]] as [number, number]), sel: GAMEPLAY_CANVAS },
  )
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 其余页面侧小工具
// ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * osu!pixel（512×384）→ 舞台元素内的画布像素。本文件自己的换算，出处是官方 `OsuPlayfieldAdjustmentContainer` 与 `ScalingContainer`：
 * 1024×768 的游戏区域按 `min(W/1024, H/768)` 缩放并居中；其中 0.8 的居中框（102.4 / 76.8 单位），框内 512×384 的内容放大 1.6 倍，
 * 并因 `AlignWithStoryboard`（恒为真）整体下移 8 × 1.6 = 12.8 单位。**不 import 产品里的 `createOsuPlayfieldTransform`。**
 */
export function osuToCanvas(s: Stage, osuX: number, osuY: number): { x: number; y: number } {
  const gs = gameScale(s)
  const originX = (s.width - 1024 * gs) / 2 + 102.4 * gs
  const originY = (s.height - 768 * gs) / 2 + (76.8 + 12.8) * gs
  return { x: originX + osuX * 1.6 * gs, y: originY + osuY * 1.6 * gs }
}

/** 钩子 `objects` 里第一个 `kind` 与 `time` 都对得上的读数。 */
export function findObject(snap: VisibilitySnapshot, kind: string, time: number): VisibilitySnapshot['objects'][number] | undefined {
  return snap.objects.find((o) => o.kind === kind && o.time === time)
}

/** `window.__owCatchPlate()` 的返回（只取本 spec 用的两项）。 */
export interface CatchPlateReading {
  readonly plate: readonly { readonly kind: string }[]
  readonly hitLighting: readonly { readonly kind: string; readonly startTimeMs: number }[]
}

export async function readCatchPlate(page: Page): Promise<CatchPlateReading> {
  const r = await page.evaluate(() => {
    const fn = (window as unknown as { __owCatchPlate?: () => unknown }).__owCatchPlate
    return fn ? fn() : null
  })
  expect(r, '钩子 __owCatchPlate 应存在').not.toBeNull()
  return r as CatchPlateReading
}

/** 把面板里当前选中的 mod 全部点掉（只点 `.active` 的芯片；面板按需打开，结束时关掉）。 */
export async function clearAllChips(page: Page): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of await activeChips(page)) {
    const el = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
    await el.click()
    await expect(el).not.toHaveClass(/active/)
  }
  expect(await activeChips(page), '清空之后不应还有选中的芯片').toEqual([])
}

/** 在已经打开的选歌页上点一个芯片（面板按需打开）。 */
export async function clickChip(page: Page, acronym: string): Promise<void> {
  await openSongSelectMods(page)
  await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
}

/** 导入一张谱面并等到它的第一个难度出现（选歌页上，不开局）。 */
export async function importOnly(page: Page, osz: Buffer, fixtureName: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

/**
 * 整局重开后让 `chips` 处于选中（`playCirclesPreciselyUntilTimedIn` 的 `beforeRestartClick` 要的形状）。
 *
 * 语义是「**确保选中**」，不是「点一下」：22m 之后 `activeMods` 在离开选歌页之后保留（`src/mods/activeMods.ts`），
 * 重开回到选歌页时芯片可能已经是选中的，再点一下就是取消选中。所以已经选中的不再点，只断言它选中。
 * 返回时 `chips` 全部选中；面板已经关闭。
 */
export function reapplyChips(chips: readonly string[]): (page: Page) => Promise<void> {
  return async (page) => {
    for (const chip of chips) {
      await openSongSelectMods(page)
      const el = page.getByTestId(`mod-chip-${chip}`)
      const alreadyActive = await el.evaluate((node) => node.classList.contains('active'))
      if (!alreadyActive) await el.click()
      await expect(el).toHaveClass(/active/)
    }
    await closeSongSelectMods(page)
  }
}

/** 首页 → 选歌页 → 导入 → 点芯片 → 开局 →（可选）暂停。进游玩只经 `navigation.ts` 的 `gotoSongSelect`。`pause` 缺省为真：停在暂停态，之后用 seek 定位。 */
export async function beginPlay(page: Page, osz: Buffer, fixtureName: string, chips: readonly string[], pause = true): Promise<void> {
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await gotoSongSelect(page)
  if (pause) await disableBreakLighten(page) // `pauseOnce` 等 dim 到 0.7：首个物件晚的夹具在开场之前算间奏（0.4）
  await startWithMods(page, osz, fixtureName, chips)
  if (pause) await pauseOnce(page)
}

/**
 * FL 钩子的 `radiusPx` 与「size 单位」之间的换算（每 1 个 size 单位对应多少画布像素）。出处与口径：
 *   - osu!、catch：圆斑半径 = size × playfield 缩放（`playfieldScale`）；
 *   - taiko：圆斑半径 = size × `barHeight / 200`（官方 playfield 局部单位高 200，`TaikoPlayfield.BASE_HEIGHT`）；
 *   - mania：光带总高 = size × `gameScale`，钩子读的是**半高**，所以每单位 `gameScale / 2`。
 * 「半径 = size、总高 = size」是票面裁定第 2 条的自写读法（着色器不在参照树里，标「未回源」），不是官方值。
 */
export function flRadiusPerUnitPx(mode: Mode, s: Stage): number {
  switch (mode) {
    case 'osu':
    case 'catch':
      return playfieldScale(s)
    case 'taiko':
      return taikoBarHeightPx(s) / 200
    case 'mania':
      return gameScale(s) / 2
  }
}
