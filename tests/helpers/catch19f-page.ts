// 19f 号票：像素 / 钩子测量的页面侧 helper（19f-a 的三份 spec 共用）。
//
// 测量纪律（19g 票面第 4 条「仪器不变式」，19f 照办）：
//   1. 像素断言一律是**正期望**——要测到某个预测值（接盘白条是白的、果实圆盘是连击色、漏接圆盘 = 背景 + α·(连击色 − 背景)），
//      「某处没有东西」不用「像素等于背景」单独证明，而用钩子读出「不在下落层」，再配一个同一帧里的正期望对照。
//   2. 每张用于断言的截图都配「页内 readPixels 读回」，在对照探针处逐通道 |Δ| ≤ 2 才采用；不一致重拍（最多 3 次），重拍次数如实计数，
//      仍不一致 ⇒ 该帧判无效（红）。不靠重拍把缺帧吞掉而不计数。
//   3. 先用已知量校准再设容差：见各 spec 的校准段（同一路径量「已知 = 1」的 α、「已知位置」的圆心）。

import { expect, type Page, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './gameplayReady'
import { hidePauseMenuForPixels } from './pauseMenu'
import { decodePng, at, type Image } from './catch19e-analysis'
import { DEFAULT_DIM_LEVEL } from '../../src/screens/background/backgroundVisuals.ts'
import type { CatchObjectsSnapshot } from '../../src/modes/catch/CatchPlayfieldRenderer.ts'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export type { CatchObjectsSnapshot, Image }
export { at }

export const CATCH_LAYERS = ['catch-dropped', 'catch-plateStack', 'catch-objects', 'catch-catcher', 'catch-hitExplosion', 'catch-trails'] as const
export type CatchLayer = (typeof CATCH_LAYERS)[number]

/**
 * 选歌页 → 设置抽屉 → 关掉「间奏时减弱压暗」（官方 `LightenDuringBreaks`，真实入口，与 37b spec 的 `applySettings` 同一条路）。**开局之前**调。
 *
 * 为什么：官方 `BreakTracker.cs:66` 把 `time < GameplayStartTime` 也算间奏，`GameplayStartTime` = 首个物件 − max(2000, preempt)（osu!，`DrawableOsuRuleset.cs:87`）或 − 2000（其余模式，`DrawableRuleset.cs:64`），
 * 间奏里有效压暗 = 用户压暗 − 0.3（`UserDimContainer.cs:56-58`）。首个物件晚于这个提前量的夹具，开局暂停时（轨道时刻 ≈ 0）背景 dim 是 0.4 而不是 0.7，
 * 之后 `seekPaused` 越过 `GameplayStartTime` 又回到 0.7（800 ms 的墙钟过渡）。用这些 spec 测的都不是间奏减暗：像素与差分的基线按 0.7 算，
 * 所以让 dim 恒为 0.7（`pauseOnce` 等的就是它），而不是把期望改成随时刻变的 0.4 / 0.7。间奏减暗本身由 37b-background-video 钉住。
 */
export async function disableBreakLighten(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-lighten-during-breaks-toggle').setChecked(false)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toHaveCount(0)
}

export async function importOszAndStart(page: Page, osz: Buffer, fixtureName: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

export async function importSkinViaSettings(page: Page, osk: Buffer, fileName = 'fixture-19f.osk'): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: fileName, mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

/** 开局立刻暂停（一局只能暂停一次）、隐藏暂停菜单遮罩、等背景 dim 走到默认值（见 19e spec `pauseOnceAndHideOverlays` 的说明）。
 *  前提：开局之前已 `disableBreakLighten`（各开局入口自己调）；否则首个物件晚的夹具在开场之前算间奏，dim 停在 0.4，这里等不到 0.7。 */
export async function pauseOnce(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owBackdropState?: () => { dim: number } }).__owBackdropState?.().dim ?? Number.NaN), {
      timeout: 10000,
      message: '背景的 dim 应过渡到默认值（缺 __owBackdropState 钩子时读到 NaN）',
    })
    .toBe(DEFAULT_DIM_LEVEL)
}

/** 暂停态 seek：`AudioClock.seek()` 暂停分支精确定格；`data-play-state` 仍须是 paused。 */
export async function seekPaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
}

export async function readObjects(page: Page): Promise<CatchObjectsSnapshot | null> {
  return page.evaluate(() => (window as unknown as { __owCatchObjects?: () => CatchObjectsSnapshot }).__owCatchObjects?.() ?? null)
}

export interface JudgedState {
  kind: string
  time: number
  x: number
  judged: boolean
  judgedAtMs: number | null
  result: unknown
  maxResult: unknown
  /** 48g：谱面层的连击色序号（官方 `ComboIndexWithOffsets`）；玩家层与内置层用 `indexInBeatmap + 1`。原名 `comboColourIndex`。 */
  comboIndexWithOffsets: number
  indexInBeatmap: number
  hyperDashTarget: unknown
}

export async function readJudged(page: Page): Promise<JudgedState[] | null> {
  return page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset?: () => { objectStates: JudgedState[] } | null }).__owGameplayRuleset?.()
    return r
      ? r.objectStates.map((o) => ({
          kind: o.kind,
          time: o.time,
          x: o.x,
          judged: o.judged,
          judgedAtMs: o.judgedAtMs,
          result: o.result,
          maxResult: o.maxResult,
          comboIndexWithOffsets: o.comboIndexWithOffsets,
          indexInBeatmap: o.indexInBeatmap,
          hyperDashTarget: o.hyperDashTarget,
        }))
      : null
  })
}

/** 设置六层的 `visible`：`visibleLayers` 里的显示，其余隐藏。钩子缺失（基线）时返回 false。 */
export async function showOnlyLayers(page: Page, visibleLayers: readonly CatchLayer[]): Promise<boolean> {
  return page.evaluate(
    ([all, keep]) => {
      const fn = (window as unknown as { __owCatchLayerVisible?: (label: string, visible: boolean) => boolean }).__owCatchLayerVisible
      if (!fn) return false
      return all!.map((l) => fn(l, keep!.includes(l))).every(Boolean)
    },
    [[...CATCH_LAYERS], [...visibleLayers]] as const,
  )
}

export interface StageBox {
  width: number
  height: number
  left: number
  top: number
}

export async function getStageBox(page: Page): Promise<StageBox> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

export interface Clip {
  x: number
  y: number
  width: number
  height: number
}

/** 以 (cx, cy)（页面 CSS px）为中心的整数对齐截图区；整数对齐 ⇒ 截图与读回取同一个设备像素。 */
export function clipAround(cx: number, cy: number, halfW: number, halfH: number, bounds?: StageBox): Clip {
  let x = Math.floor(cx - halfW)
  let y = Math.floor(cy - halfH)
  let w = Math.ceil(cx + halfW) - x
  let h = Math.ceil(cy + halfH) - y
  if (bounds) {
    const x1 = Math.min(bounds.left + bounds.width, x + w)
    const y1 = Math.min(bounds.top + bounds.height, y + h)
    x = Math.max(bounds.left, x)
    y = Math.max(bounds.top, y)
    w = x1 - x
    h = y1 - y
  }
  return { x, y, width: w, height: h }
}

export const px = (img: Image, clip: Clip, dpr: number, xCss: number, yCss: number): [number, number, number] => {
  const i = Math.floor((xCss - clip.x) * dpr)
  const j = Math.floor((yCss - clip.y) * dpr)
  if (i < 0 || j < 0 || i >= img.width || j >= img.height) throw new Error(`像素越界：css (${xCss}, ${yCss}) 不在 clip ${JSON.stringify(clip)} 内`)
  return [at(img, i, j, 0), at(img, i, j, 1), at(img, i, j, 2)]
}

/** 以 (xCss, yCss) 为中心 (2r+1)² 设备像素的均值（压量化噪声；只用于平坦区域）。 */
export const patchMean = (img: Image, clip: Clip, dpr: number, xCss: number, yCss: number, r = 1): [number, number, number] => {
  const ci = Math.floor((xCss - clip.x) * dpr)
  const cj = Math.floor((yCss - clip.y) * dpr)
  const sum = [0, 0, 0]
  let n = 0
  for (let j = cj - r; j <= cj + r; j++) {
    for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= img.width || j >= img.height) throw new Error(`patch 越界：(${i}, ${j})`)
      for (let c = 0; c < 3; c++) sum[c]! += at(img, i, j, c)
      n++
    }
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n]
}

async function readbackPoints(page: Page, pts: readonly (readonly [number, number])[]): Promise<(number[] | null)[]> {
  return page.evaluate(
    (pts) =>
      new Promise<(number[] | null)[]>((resolve) => {
        requestAnimationFrame(() => {
          const c = (document.querySelector('[data-testid="playfield-stage"] canvas') ?? document.querySelector('canvas')) as HTMLCanvasElement | null
          const gl = (c?.getContext('webgl2') ?? c?.getContext('webgl')) as WebGL2RenderingContext | null
          if (!c || !gl) return resolve(pts.map(() => null))
          const rect = c.getBoundingClientRect()
          const W = gl.drawingBufferWidth
          const H = gl.drawingBufferHeight
          const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          const out = pts.map(([x, y]) => {
            const buf = new Uint8Array(4)
            const dx = Math.floor(((x! - rect.left) * W) / rect.width)
            const dy = Math.floor(((y! - rect.top) * H) / rect.height)
            gl.readPixels(dx, H - dy - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
            return [buf[0]!, buf[1]!, buf[2]!]
          })
          gl.bindFramebuffer(gl.FRAMEBUFFER, prev)
          resolve(out)
        })
      }),
    pts.map((p) => [p[0], p[1]] as [number, number]),
  )
}

export interface ShotRecord {
  tag: string
  clip: Clip
  retries: number
  consistent: boolean
  points: { css: [number, number]; shot: number[]; readback: number[] | null }[]
  png: string
}

/** 在 `clip` 内截一张图并与页内读回对照。`probes` 是对照探针（页面 CSS px，须落在 clip 内，建议取平坦且内容确定的位置：
 *  接盘白条中心、背景角）。返回解码后的图像与记录；不一致重拍最多 3 次。 */
export async function shoot(
  page: Page,
  testInfo: TestInfo,
  tag: string,
  clip: Clip,
  dpr: number,
  probes: readonly (readonly [number, number])[],
): Promise<{ img: Image; record: ShotRecord }> {
  const attempts: ShotRecord['points'][] = []
  let png = await page.screenshot({ clip })
  let img = await decodePng(png)
  let consistent = false
  let points: ShotRecord['points'] = []
  for (let attempt = 0; attempt <= 3; attempt++) {
    const rb = await readbackPoints(page, probes)
    points = probes.map(([x, y], q) => ({ css: [x, y] as [number, number], shot: px(img, clip, dpr, x, y), readback: rb[q] ?? null }))
    consistent = points.every((p) => p.readback !== null && p.shot.every((v, c) => Math.abs(v - p.readback![c]!) <= 2))
    if (consistent) break
    attempts.push(points)
    if (attempt < 3) {
      png = await page.screenshot({ clip })
      img = await decodePng(png)
    }
  }
  const file = testInfo.outputPath(`${tag}.png`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, png)
  await testInfo.attach(`${tag}.png`, { path: file, contentType: 'image/png' })
  return { img, record: { tag, clip, retries: attempts.length, consistent, points, png: file } }
}

export async function saveJson(testInfo: TestInfo, name: string, value: unknown): Promise<void> {
  const file = testInfo.outputPath(name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v), 2))
  await testInfo.attach(name, { path: file, contentType: 'application/json' })
}
