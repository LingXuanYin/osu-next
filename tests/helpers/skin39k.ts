// 39k 端到端共用件：夹具（带透明区的 PNG、旧版皮肤 `.osk`、mania `.osz`）、设置页与开局的真实入口、舞台截图的像素读取、钩子读数。
//
// 读数钩子：`window.__owManiaLegacy()`（旧版舞台组件，类型见 `ManiaLegacyReading`）、`window.__owManiaScroll()`（滚动读数，含小节线与键条）。
// 判据以画布像素为准（`stageShot` 截播放区元素，`decodePng` 解码）；钩子读数是结构对照。期望值由夹具里写的数与官方规则手写，不 import 被测函数。
//
// 坐标约定：gameScale = min(宽/1024, 高/768)；内容框照官方填满画布（48i，`DrawSizePreservingFillContainer.cs:44-70`）= 画布 / gameScale，左上角贴画布左上角。
// x 按「1024 宽、水平居中」的框写（单舞台在内容框里水平居中，与填满的框给出同一个像素）：4K 单舞台默认列宽 48，舞台宽 192，左缘 416、右缘 608；
// y 从内容框顶边起算：旧版舞台留白 0，舞台 y 从 0 到内容框高（不比 4:3 高的窗口是 768），下行判定线 = 内容框高 − 124.8（768 时 643.2），上行 124.8。

import { zipSync } from 'fflate'
import { crc32, deflateSync } from 'node:zlib'
import { expect, type Page } from '@playwright/test'
import type { ManiaLegacyReading, ManiaScrollReading } from '../../src/modes/mania/ManiaPlayfieldRenderer.ts'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { decodePng, dataUriToBytes } from './skin39c-mania'
import { waitForGameplayPlaying } from './gameplayReady'
import { waitForSkipOverlayClear } from './skipIntroFixtures'
import { waitForStartClickable } from './skin39c-catch'
import { parkPointerOffLoaderColumn } from './loaderPointer'
import { importSkinFileInSettings } from './skinImport'

export type { ManiaLegacyReading, ManiaScrollReading }

export type Rgb = readonly [number, number, number]
type Rgba = readonly [number, number, number, number]

// ---- 夹具 ----

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

/** 一张 RGBA PNG，像素由 `pixel(x, y)` 给（8 位、非隔行）。 */
export function png(w: number, h: number, pixel: (x: number, y: number) => Rgba): Uint8Array {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc(h * (1 + w * 4))
  let o = 0
  for (let y = 0; y < h; y++) {
    raw[o++] = 0
    for (let x = 0; x < w; x++) {
      const p = pixel(x, y)
      raw[o++] = p[0]
      raw[o++] = p[1]
      raw[o++] = p[2]
      raw[o++] = p[3]
    }
  }
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]),
  )
}

export const solid = (w: number, h: number, c: Rgb): Uint8Array => png(w, h, () => [c[0], c[1], c[2], 255])

/** 上半透明、下半不透明的纯色图（键位区用：不透明部分的上沿决定它是贴列底往上画还是贴判定线往下画）。 */
export const bottomHalf = (w: number, h: number, c: Rgb): Uint8Array => png(w, h, (_x, y) => (y >= h / 2 ? [c[0], c[1], c[2], 255] : [0, 0, 0, 0]))

export function buildOsk(skinIni: string, files: Record<string, Uint8Array>): Buffer {
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(skinIni), ...files }))
}

/** `[General] Version` 与 `[Mania]`（4 键）的 skin.ini。 */
export function skinIni(maniaLines: readonly string[] = [], version = '2.5'): string {
  return `[General]\nName: 39k fixture\nVersion: ${version}\n\n[Mania]\nKeys: 4\n${maniaLines.join('\n')}\n`
}

/**
 * 一份 4K mania `.osz`。`objects`：物件行（x 落点：64 列 0、192 列 1、320 列 2、448 列 3）；末尾总有一个 40 秒后的单点，推迟谱面结束
 * （全部判完会进结算、卸载 Gameplay，钩子随之消失）。`extraFiles`：谱面自带的皮肤文件（放在 `.osz` 根）。
 */
export function buildOsz(objects: readonly string[], extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const lines = [...objects, '64,192,40000,1,0,0:0:0:0:'].join('\n')
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39k fixture
TitleUnicode:39k fixture
Artist:39k
ArtistUnicode:39k
Creator:39k
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39951

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines}
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 45000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39k.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes, ...extraFiles }))
}

// ---- 真实入口 ----

export async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 96：同 maniaScroll20b 的 openSettings——等抽屉滑完（`transform: none`）再返回。
  await expect(page.locator('.settings-overlay'), '设置抽屉滑入停稳').toHaveCSS('transform', 'none')
}

export async function closeSettings(page: Page): Promise<void> {
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 设置页：导入 `.osk`（已在设置页里时用；等导入真的完成，47e：共用实现在 `./skinImport`）。 */
export async function importOsk(page: Page, osk: Buffer): Promise<void> {
  await importSkinFileInSettings(page, osk, 'fixture-39k.osk')
}

/** 选歌页导入 `.osz` 并开局。 */
export async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39k.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await waitForSkipOverlayClear(page)
}

// ---- 读数 ----

export async function readLegacy(page: Page): Promise<ManiaLegacyReading> {
  const reading = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaLegacy?: () => unknown }).__owManiaLegacy
    return fn ? fn() : null
  })
  expect(reading, '渲染器应当已经把 window.__owManiaLegacy 装上').not.toBeNull()
  return reading as ManiaLegacyReading
}

export async function readScroll(page: Page): Promise<ManiaScrollReading> {
  const reading = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaScroll?: () => unknown }).__owManiaScroll
    return fn ? fn() : null
  })
  expect(reading, '渲染器应当已经把 window.__owManiaScroll 装上').not.toBeNull()
  return reading as ManiaScrollReading
}

// ---- 像素 ----

export interface StageShot {
  readonly png: ReturnType<typeof decodePng>
  /** 截图像素 / CSS 像素。 */
  readonly sx: number
  readonly sy: number
  /** 逻辑坐标 → CSS 像素：x = ox + 逻辑 x × gs（x 按 1024 宽的居中框写），y = oy + 逻辑 y × gs（内容框填满画布，oy 恒为 0）。 */
  readonly gs: number
  readonly ox: number
  readonly oy: number
  /** 内容框高（逻辑单位）= 播放区高 / gs；不比 4:3 高的窗口是 768。 */
  readonly frameHeight: number
}

/** 只截播放区元素（原点是它的左上角）。 */
export async function stageShot(page: Page): Promise<StageShot> {
  const stage = page.getByTestId('playfield-stage')
  const bytes = await stage.screenshot()
  const size = await stage.evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  const decoded = decodePng(bytes)
  const gs = Math.min(size.width / 1024, size.height / 768)
  return { png: decoded, sx: decoded.width / size.width, sy: decoded.height / size.height, gs, ox: (size.width - 1024 * gs) / 2, oy: 0, frameHeight: size.height / gs }
}

/** 逻辑框架里 (x, y) 处的截图像素。 */
export function pixelAt(shot: StageShot, logicalX: number, logicalY: number): Rgba {
  const x = Math.round((shot.ox + logicalX * shot.gs) * shot.sx)
  const y = Math.round((shot.oy + logicalY * shot.gs) * shot.sy)
  return shot.png.getPixel(x, y)
}

/** CSS 像素坐标处的截图像素（逻辑框架外的区域用它）。 */
export function pixelAtCss(shot: StageShot, cssX: number, cssY: number): Rgba {
  return shot.png.getPixel(Math.round(cssX * shot.sx), Math.round(cssY * shot.sy))
}

export function isColour(p: Rgba, rgb: Rgb, tol = 40): boolean {
  return Math.abs(p[0] - rgb[0]) < tol && Math.abs(p[1] - rgb[1]) < tol && Math.abs(p[2] - rgb[2]) < tol && p[3] > 200
}
