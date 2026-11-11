// 39j 号票（taiko 导入旧版皮肤）端到端 spec 的共用夹具与页面侧 helper。
//
// 纪律同 18g / 22h：预期值由 spec 里手写的官方公式给出，不 import 产品里的计算函数；产品代码只以类型出现（`import type`，编译期消失）。
// 夹具全是脚本生成的（谱面文本、纯色 PNG、合成 WAV），纯 ASCII 命名，不含任何第三方素材。

import { expect, test, type Browser, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import type { TaikoEffectsSnapshot } from '../../src/modes/taiko/effectsHook.ts'
import type { TaikoDrumReading, TaikoLegacyScrollerReading, VisibilitySnapshot } from '../../src/modes/shared/visibilityHook.ts'
import { gotoSongSelect } from './navigation'
import { installTrackTimeCapture } from './trackTime'
import { collectPageErrors } from './pageErrors'
import { waitForGameplayPlaying, waitForNextRenderFrame, seekToTrackTime } from './gameplayReady'
import { hidePauseMenuForPixels } from './pauseMenu'
import { parkPointerOffLoaderColumn } from './loaderPointer'
import { buildPng, buildSolidColorPng, decodePng } from './pngTools'

export { buildPng, buildSolidColorPng, decodePng }
export type Rgb = [number, number, number]
export type Decoded = ReturnType<typeof decodePng>

// ---------------------------------------------------------------------------
// 贴图
// ---------------------------------------------------------------------------

export function solid(w: number, h: number, rgb: Rgb, alpha = 255): Buffer {
  return buildSolidColorPng(w, h, [rgb[0], rgb[1], rgb[2], alpha])
}

/** 竖条图案：左 `stripeFrac` 宽是 `stripe`，其余是 `rest`，全不透明（卷轴的图案：看得见横向位移）。 */
export function stripes(w: number, h: number, stripeFrac: number, stripe: Rgb, rest: Rgb): Buffer {
  return buildPng(w, h, (x) => {
    const c = x < w * stripeFrac ? stripe : rest
    return [c[0], c[1], c[2], 255]
  })
}

/** 圆环：外半径 = 边长 / 2，内半径 = 外半径 × `innerFrac`，环内与环外透明（靶环：不盖住下面的圆盘）。 */
export function ring(size: number, innerFrac: number, rgb: Rgb): Buffer {
  const r = size / 2
  return buildPng(size, size, (x, y) => {
    const d = Math.hypot(x + 0.5 - r, y + 0.5 - r)
    return d <= r && d >= r * innerFrac ? [rgb[0], rgb[1], rgb[2], 255] : [0, 0, 0, 0]
  })
}

/** 皮肤 `.osk`；`ini` 为 null = 压缩包里没有 `skin.ini`（官方 `Version` 取最新版 2.7，D313）。 */
export const SKIN_INI_V27 = '[General]\nName: 39j fixture\nAuthor: 39j\nVersion: 2.7\n'
export function buildOsk(files: Record<string, Buffer>, ini: string | null = SKIN_INI_V27): Buffer {
  const entries: Record<string, Uint8Array> = {}
  if (ini !== null) entries['skin.ini'] = new TextEncoder().encode(ini)
  for (const [name, buf] of Object.entries(files)) entries[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(entries))
}

/** 摇铃剩余次数用的分数字体：`score-0` ~ `score-9`，每个字形一种纯色（可区分），20 × 30。 */
export const DIGIT_RGB: readonly Rgb[] = [
  [250, 20, 20],
  [20, 250, 20],
  [20, 20, 250],
  [250, 250, 20],
  [250, 20, 250],
  [20, 250, 250],
  [250, 130, 20],
  [130, 20, 250],
  [20, 130, 250],
  [200, 200, 200],
]
export const DIGIT_W = 20
export const DIGIT_H = 30
export function digitFiles(): Record<string, Buffer> {
  const files: Record<string, Buffer> = {}
  DIGIT_RGB.forEach((rgb, d) => {
    files[`score-${d}.png`] = solid(DIGIT_W, DIGIT_H, rgb)
  })
  return files
}

// ---------------------------------------------------------------------------
// 谱面
// ---------------------------------------------------------------------------

export interface TaikoMap {
  /** 每个 fixture 一个不同的 `BeatmapSetID`，别让两局的谱面混成一局。 */
  setId: number
  hits?: readonly { t: number; kat?: boolean }[]
  rolls?: readonly { t: number; length: number }[]
  swells?: readonly { start: number; end: number }[]
  /** kiai 区间；红线 120 BPM（拍长 500 ms），拍点在 0、500、1000 …。 */
  kiai?: { from: number; to: number }
  /** 内联故事板：前景层 `n` 个不同贴图路径的精灵。 */
  storyboardSprites?: number
  /** 谱面归档里自带的 `skin.ini` 文本（D339）。 */
  embeddedSkinIni?: string
  od?: number
  audioMs?: number
  mode?: 1 | 2
}

export function buildMapOsz(spec: TaikoMap): Buffer {
  const lines: { t: number; text: string }[] = []
  for (const h of spec.hits ?? []) lines.push({ t: h.t, text: `256,192,${h.t},1,${h.kat ? 2 : 0},0:0:0:0:` })
  for (const r of spec.rolls ?? []) lines.push({ t: r.t, text: `256,192,${r.t},2,0,L|${256 + r.length}:192,1,${r.length}` })
  for (const s of spec.swells ?? []) lines.push({ t: s.start, text: `256,192,${s.start},12,0,${s.end},0:0:0:0:` })
  lines.sort((a, b) => a.t - b.t)
  const timing = ['0,500,4,2,0,50,1,0']
  if (spec.kiai) {
    timing.push(`${spec.kiai.from},-100,4,2,0,50,0,1`)
    timing.push(`${spec.kiai.to},-100,4,2,0,50,0,0`)
  }
  const sprites = spec.storyboardSprites ?? 0
  const events = Array.from({ length: sprites }, (_, i) => `Sprite,Foreground,Centre,"sb-${i}.png",320,240\n F,0,0,1000,1,1`).join('\n')
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${spec.mode ?? 1}

[Metadata]
Title:39j Fixture ${spec.setId}
TitleUnicode:39j Fixture ${spec.setId}
Artist:39j
ArtistUnicode:39j
Creator:39j
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${spec.setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:${spec.od ?? 5}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${events}

[TimingPoints]
${timing.join('\n')}

[HitObjects]
${lines.map((l) => l.text).join('\n')}
`
  const base64 = synthSoundDataUri({ durationMs: spec.audioMs ?? 20000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const audio = Uint8Array.from(Buffer.from(base64.slice(base64.indexOf(',') + 1), 'base64'))
  const entries: Record<string, Uint8Array> = { [`fixture-39j-${spec.setId}.osu`]: new TextEncoder().encode(text), 'audio.wav': audio }
  if (spec.embeddedSkinIni !== undefined) entries['skin.ini'] = new TextEncoder().encode(spec.embeddedSkinIni)
  for (let i = 0; i < sprites; i++) entries[`sb-${i}.png`] = new Uint8Array(solid(1, 1, [255, 255, 255]))
  return Buffer.from(zipSync(entries))
}

// ---------------------------------------------------------------------------
// 官方布局（手写，`TaikoPlayfieldAdjustmentContainer.cs`，同 18g 的 `officialBarHeight`）：1 个播放场单位 = barHeight / 200 像素
// ---------------------------------------------------------------------------

export interface Layout {
  barHeight: number
  barTop: number
  unit: number
  laneY: number
  hitX: number
}

export function layoutOf(width: number, height: number): Layout {
  let relative = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relative *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relative *= aspect / (5 / 4)
  const barHeight = height * Math.min(relative, 1 / 3)
  const barTop = (height * 135) / 480
  const unit = barHeight / 200
  return { barHeight, barTop, unit, laneY: barTop + barHeight / 2, hitX: unit * 256 }
}

// ---------------------------------------------------------------------------
// 页面侧
// ---------------------------------------------------------------------------

export interface Session {
  page: Page
  errors: string[]
  close(): Promise<void>
}

/** 一个全新的浏览器上下文（独立的 IndexedDB：没有任何导入的皮肤与谱面）。多局的用例每局一个，免得谱面库里旧的一局被当成新的。 */
export async function newSession(browser: Browser): Promise<Session> {
  const baseURL = test.info().project.use.baseURL
  const context = await browser.newContext(baseURL ? { baseURL } : {})
  const page = await context.newPage()
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  return { page, errors, close: () => context.close() }
}

export async function importSkin(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39j.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const close = page.getByTestId('settings-close')
  if (await close.count()) await close.click()
  else await page.keyboard.press('Escape')
}

export async function startGame(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39j.osz', mimeType: 'application/octet-stream', buffer: osz })
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await start.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // `ResizeObserver` 追加纠正画布尺寸是异步的（同 39d 的 `importOszAndStart`）。
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
}

/** 暂停（Escape）并把暂停菜单藏起来（它盖在画面上）。 */
export async function pause(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
}

/** 暂停态下按 Escape：先露出恢复门（taiko 是倒计时），走完回到游玩。 */
export async function resume(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
  await waitForNextRenderFrame(page)
}

/** 暂停态 seek 并等一帧。 */
export async function seekPaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
}

export interface StageBox {
  width: number
  height: number
  left: number
  top: number
}

export async function stageBox(page: Page): Promise<StageBox> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

export async function shot(page: Page): Promise<Decoded> {
  return decodePng(await page.screenshot())
}

/** 画布坐标（相对舞台左上角）的像素。 */
export function pixelAt(img: Decoded, box: StageBox, x: number, y: number): Rgb {
  const p = img.getPixel(Math.round(box.left + x), Math.round(box.top + y))
  return [p[0], p[1], p[2]]
}

export function closeTo(p: readonly number[], want: readonly number[], tol: number): boolean {
  return p.every((v, i) => Math.abs(v - want[i]!) <= tol)
}

/** 页面里现在的谱面时刻（`installTrackTimeCapture` 装的钩子，读 AudioContext 时钟）。 */
export async function waitTrackPrecise(page: Page, targetMs: number): Promise<number> {
  return page.evaluate(
    (t) =>
      new Promise<number>((resolve, reject) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const poll = (): void => {
          const now = w.__owCurrentTrackTimeMs()
          if (!Number.isFinite(now)) reject(new Error('__owCurrentTrackTimeMs 没有有限读数'))
          else if (now >= t) resolve(now)
          else setTimeout(poll, 1)
        }
        poll()
      }),
    targetMs,
  )
}

// ---------------------------------------------------------------------------
// 钩子
// ---------------------------------------------------------------------------

export type TaikoVis = VisibilitySnapshot & { hitTargetX: number; drum: TaikoDrumReading; scroller: TaikoLegacyScrollerReading | null }

export async function readVis(page: Page): Promise<TaikoVis> {
  const snap = await page.evaluate(() => (window as unknown as { __owVisibility?: () => unknown }).__owVisibility?.() ?? null)
  expect(snap, '钩子 __owVisibility 应当存在').not.toBeNull()
  return snap as TaikoVis
}

export async function readFx(page: Page): Promise<TaikoEffectsSnapshot> {
  const snap = await page.evaluate(() => (window as unknown as { __owTaikoEffects?: () => unknown }).__owTaikoEffects?.() ?? null)
  expect(snap, '钩子 __owTaikoEffects 应当存在').not.toBeNull()
  return snap as TaikoEffectsSnapshot
}

export interface SwellRuleState {
  time: number
  endTime: number
  requiredHits: number
  hitsSoFar: number
  judged: boolean
  result: number | null
  pressLog: { timeMs: number; deliveredAtMs: number; isCentre: boolean }[]
}

/** ruleset 里每个摇铃的真实状态。 */
export async function readSwells(page: Page): Promise<SwellRuleState[]> {
  const r = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: { kind: string }[] } | null }).__owGameplayRuleset?.()
    return rs ? rs.objectStates.filter((o) => o.kind === 'swell') : null
  })
  expect(r, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return r as unknown as SwellRuleState[]
}

export async function hitSoundLog(page: Page): Promise<{ kind: string; sampleNames: string[] }[]> {
  return page.evaluate(() => (window as unknown as { __owHitSoundLog?: { kind: string; sampleNames: string[] }[] }).__owHitSoundLog?.slice() ?? [])
}
