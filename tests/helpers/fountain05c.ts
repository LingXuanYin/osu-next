// 05c 共用夹具与驱动：游玩内 kiai 喷泉（以及主菜单喷泉的皮肤粒子 / 发射音）的端到端。
//
// 夹具全是脚本生成的（谱面文本、纯色 PNG、合成 WAV），不含任何第三方素材，可提交。像素证据一律读 `page.screenshot()`
// （Chromium 合成器的真实输出）。粒子是随机的，所以每个判据都是「多张截图累加」，并带一个「对照区」证明喷泉确实在那一带喷过。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { buildSolidColorPng } from './menu05b'
import { decodePng } from './pngTools'
import { waitForGameplayPlaying } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

/** 本夹具里 kiai 开始的谱面时间（毫秒）：在此之前没有喷泉，基线截图取在它之前。 */
export const KIAI_AT_MS = 4500

export type Rgb = readonly [number, number, number]
export type Pixel = [number, number, number, number]
export type Decoded = ReturnType<typeof decodePng>

// ---------------------------------------------------------------------------
// 谱面夹具
// ---------------------------------------------------------------------------

export interface FountainOszOptions {
  /** 标题；导入按整份内容去重，每个用例用不同标题。 */
  title: string
  /** 故事板：Foreground 层铺满整屏的深灰底（Overlay 以外的图层）。 */
  underlay?: boolean
  /** 故事板：Overlay 层的深灰矩形，左上角在故事板坐标 `(x, y)`、覆盖到右下之外（会盖住喷泉）。 */
  overlayRectFrom?: { x: number; y: number }
  /** 同一位置连续出现的圆圈（`x,y` 是谱面坐标，`times` 是击打时间）：让它们在 kiai 起点之后约 0.1 s 到 0.9 s 之间一直不透明地挂在屏上。 */
  circles?: { x: number; y: number; times: readonly number[] }
  /** 谱面自带的素材（文件名 → 字节）。 */
  files?: Record<string, Uint8Array>
}

/** 一个纯灰的小 PNG（放大后仍是均匀灰）。 */
function gray(level: number): Uint8Array {
  return buildSolidColorPng(8, 8, [level, level, level])
}

export function buildFountainOsz(o: FountainOszOptions): Buffer {
  const events: string[] = []
  const files: Record<string, Uint8Array> = {}
  if (o.underlay) {
    events.push('Sprite,Foreground,Centre,"under.png",320,240', ' F,0,0,16000,1,1', ' S,0,0,16000,120')
    files['under.png'] = gray(30)
  }
  if (o.overlayRectFrom) {
    events.push(`Sprite,Overlay,TopLeft,"over.png",${o.overlayRectFrom.x},${o.overlayRectFrom.y}`, ' F,0,0,16000,1,1', ' S,0,0,16000,60')
    files['over.png'] = gray(60)
  }
  // 最后一个物件放得很远：本局在读数的几秒里不会 `isComplete()`（进结算页会卸载游玩屏）。
  const hitObjects: string[] = []
  if (o.circles) {
    o.circles.times.forEach((t, i) => hitObjects.push(`${o.circles!.x},${o.circles!.y},${t},${i === 0 ? 5 : 1},0,0:0:0:0:`))
  }
  hitObjects.push('256,192,600000,5,0,0:0:0:0:')
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
WidescreenStoryboard: 0

[Metadata]
Title:${o.title}
TitleUnicode:${o.title}
Artist:05c
ArtistUnicode:05c
Creator:05c
Version:Fountain
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:0
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${events.join('\n')}

[TimingPoints]
0,500,4,2,0,100,1,0
${KIAI_AT_MS},-100,4,2,0,100,0,1

[Colours]
Combo1 : 0,200,0

[HitObjects]
${hitObjects.join('\n')}
`
  const wavDataUri = synthSoundDataUri({ durationMs: 14000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const archive: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64')),
    ...files,
    ...(o.files ?? {}),
  }
  return Buffer.from(zipSync(archive))
}

/** 只带一张 `star2.png`（纯色）的 `.osk`——没有 `skin.ini`（`loadOsk` 允许）。 */
export function buildStar2Osk(rgb: Rgb): Buffer {
  return Buffer.from(zipSync({ 'star2.png': buildSolidColorPng(16, 16, rgb) }))
}

// ---------------------------------------------------------------------------
// 驱动
// ---------------------------------------------------------------------------

export async function closeSettings(page: Page): Promise<void> {
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

/** 选歌页上经工具栏打开设置、导入一份 `.osk`、关上。 */
export async function importSkinViaSettings(page: Page, osk: Buffer, name = 'fountain-05c.osk'): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  await closeSettings(page)
}

/** 选歌页上经工具栏打开设置，把某个复选框设成 `checked`，关上。 */
export async function setCheckboxInSettings(page: Page, testId: string, checked: boolean): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const box = page.getByTestId(testId)
  await box.scrollIntoViewIfNeeded()
  if ((await box.isChecked()) !== checked) await box.click()
  await expect(box).toBeChecked({ checked })
  await closeSettings(page)
}

/** 已经在选歌页上：导入一份谱面并点开始，等到游玩进入 `playing`；之后把鼠标挪到舞台边角并等光标拖尾散去。 */
export async function startOszFromSongSelect(page: Page, osz: Buffer, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await waitForGameplayPlaying(page)
  // 17c 的自绘光标：读游玩画面像素之前先把鼠标移到舞台边角，等拖尾淡掉。
  await page.mouse.move(2, 2)
  await page.waitForTimeout(1200)
}

export async function trackTimeMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
}

export async function waitTrackAtLeast(page: Page, ms: number, timeout = 15000): Promise<void> {
  await page.waitForFunction((t) => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t, ms, { timeout })
}

export interface Shot {
  readonly png: Decoded
  /** 截图的 PNG 原字节（`OW_05C_SHOTS` 设了目录时落盘给人看）。 */
  readonly raw: Buffer
  /** 截图前一刻的谱面时间（毫秒）。 */
  readonly trackMs: number
}

/** 视觉验证用：`OW_05C_SHOTS` 指向目录时，把这批截图里均匀抽出的几张写进去（文件名带谱面时间）；没设就什么也不做。 */
export function saveShotsForReview(shots: readonly Shot[], prefix: string, maxFiles = 6): void {
  const dir = process.env.OW_05C_SHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const step = Math.max(1, Math.floor(shots.length / maxFiles))
  for (let i = 0; i < shots.length; i += step) writeFileSync(join(dir, `${prefix}-${String(Math.round(shots[i]!.trackMs)).padStart(5, '0')}.png`), shots[i]!.raw)
}

/** 谱面时间在 `[fromMs, toMs]` 之内连续截图，最多 `maxShots` 张。 */
export async function burstShots(page: Page, fromMs: number, toMs: number, maxShots = 14): Promise<Shot[]> {
  await waitTrackAtLeast(page, fromMs)
  const shots: Shot[] = []
  while (shots.length < maxShots) {
    const trackMs = await trackTimeMs(page)
    if (trackMs > toMs) break
    const raw = await page.screenshot()
    shots.push({ png: decodePng(raw), raw, trackMs })
  }
  return shots
}

// ---------------------------------------------------------------------------
// 像素判据
// ---------------------------------------------------------------------------

export type ColourTest = (r: number, g: number, b: number) => boolean

/**
 * 自绘粒子（强调色 hsl(268, 85%, 72%) = (180, 123, 244)，加法混合）叠在中性灰上的样子：蓝 > 红 > 绿，三个差值与透明度成正比（满不透明时 64 / 121 / 57）。
 * 蓝 > 红这一条把判定字「MISS」的粉红（红 > 蓝）排除在外；深灰底上最淡的边缘不计。
 */
export const isViolet: ColourTest = (r, g, b) => b - r >= 10 && b - g >= 20 && r - g >= 8
/** 纯绿 `star2` 叠在中性灰上。 */
export const isGreen: ColourTest = (r, g, b) => g - r >= 100 && g - b >= 100
/** 纯红 `star2` 叠在中性灰上。 */
export const isRed: ColourTest = (r, g, b) => r - g >= 100 && r - b >= 100

export interface Rect {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export function countInRect(png: Decoded, rect: Rect, test: ColourTest): number {
  let n = 0
  const x0 = Math.max(0, Math.floor(rect.x0))
  const y0 = Math.max(0, Math.floor(rect.y0))
  const x1 = Math.min(png.width, Math.ceil(rect.x1))
  const y1 = Math.min(png.height, Math.ceil(rect.y1))
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const [r, g, b] = png.getPixel(x, y)
      if (test(r, g, b)) n++
    }
  }
  return n
}

export function countInDisc(png: Decoded, cx: number, cy: number, radius: number, test: ColourTest, innerRadius = 0): number {
  let n = 0
  const x0 = Math.max(0, Math.floor(cx - radius))
  const y0 = Math.max(0, Math.floor(cy - radius))
  const x1 = Math.min(png.width, Math.ceil(cx + radius))
  const y1 = Math.min(png.height, Math.ceil(cy + radius))
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (d > radius || d < innerRadius) continue
      const [r, g, b] = png.getPixel(x, y)
      if (test(r, g, b)) n++
    }
  }
  return n
}

export function sumOver(shots: readonly Shot[], count: (png: Decoded) => number): number {
  return shots.reduce((acc, s) => acc + count(s.png), 0)
}

// ---------------------------------------------------------------------------
// 发射音：数 `AudioBufferSourceNode.start()`
// ---------------------------------------------------------------------------

export interface SourceStart {
  duration: number
  loop: boolean
}

/** 在 `goto` 之前调用：记录每一次 `AudioBufferSourceNode.start()`（时长与是否循环）。 */
export async function installAudioSourceStartCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const starts: { duration: number; loop: boolean }[] = []
    ;(window as unknown as { __ow05cStarts: typeof starts }).__ow05cStarts = starts
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (starts.length > 4000) starts.splice(0, starts.length - 4000)
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
  })
}

export async function readSourceStarts(page: Page): Promise<SourceStart[]> {
  return page.evaluate(() => (window as unknown as { __ow05cStarts?: SourceStart[] }).__ow05cStarts?.slice() ?? [])
}

/** 发射音的合成时长（毫秒）：`starFountainSoundOutput.ts` 的 `shootSoundSpec()`。一次性、不循环、时长吻合的起播数。 */
export const SHOOT_SOUND_SECONDS = 0.7
export function countShootStarts(starts: readonly SourceStart[]): number {
  return starts.filter((s) => !s.loop && Math.abs(s.duration - SHOOT_SOUND_SECONDS) < 0.01).length
}
