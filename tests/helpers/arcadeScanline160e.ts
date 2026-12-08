// #160 Scanline e2e: the synthetic fixture (an osu! beatmap with a synthesised WAV; no community beatmaps), the readers of
// the Scanline renderer hook `window.__owArcadeScanline()` and the mode switch for both toolbar layouts.

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export const SCANLINE_TITLE = '160e arcade scanline'

/** HitResult numbers the specs read (`src/scoring/hitResult.ts`). */
export const RESULT = { Miss: 1, Ok: 3, Great: 5, LargeTickMiss: 9, LargeTickHit: 10 } as const

/**
 * 120 BPM from 0, 16 s of audio. The line sweeps 2000 ms per edge-to-edge pass (left edge at 0, 4000, 8000, ...).
 * In Scanline this becomes:
 *   2000..5500   eight clicks, one per beat, at varied heights
 *   6000..7000   a drag: a vertical slider (nodes at 6250, 6500, 6750, 7000), the line moving left
 *   7500         a click
 *   8000..9000   a hold: a flat slider, the line moving right
 *   9500, 10000  clicks (a finish on the second)
 *   10500..11500 a drag: a curved slider, the line moving left
 *   12000..13500 clicks on half beats and beats
 */
export function scanlineOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const objects: string[] = []
  const ys = [96, 288, 160, 320, 64, 224, 128, 300]
  ys.forEach((y, i) => objects.push(`256,${y},${2000 + i * 500},${i === 0 ? 5 : 1},0,0:0:0:0:`))
  objects.push('256,70,6000,6,0,L|256:300,1,280,0|0,0:0|0:0,0:0:0:0:')
  objects.push('256,192,7500,1,0,0:0:0:0:')
  objects.push('100,250,8000,2,0,L|380:250,1,280,0|0,0:0|0:0,0:0:0:0:')
  objects.push('256,110,9500,5,0,0:0:0:0:', '256,280,10000,1,4,0:0:0:0:')
  objects.push('256,300,10500,6,0,P|180:200|256:90,1,280,0|0,0:0|0:0,0:0:0:0:')
  ;[12000, 12250, 12500, 13000, 13500].forEach((t, i) => objects.push(`256,${[120, 200, 280, 160, 240][i]},${t},1,${i === 4 ? 4 : 0},0:0:0:0:`))
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${SCANLINE_TITLE}
TitleUnicode:${SCANLINE_TITLE}
Artist:160e
ArtistUnicode:160e
Creator:160e
Version:Scanline
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:3
CircleSize:4
OverallDifficulty:5
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,60,1,0

[HitObjects]
${objects.join('\n')}
`
  const wav = synthSoundDataUri({ durationMs: 16000, layers: [{ waveform: 'sine', freqHz: 196, weight: 1 }], volume: 0.03, decayRate: 0.2 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  const bytes = zipSync({ '160e.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') })
  return { name: '160e.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }
}

export interface ScanlineObjectSnapshot {
  kind: 'click' | 'hold' | 'drag'
  time: number
  endTime: number
  x: number
  y: number
  head: number | null
  tail: number | null
  nodes: [number, number, number, number | null][]
}

export interface ScanlineSnapshot {
  canvas: { width: number; height: number }
  box: { x: number; y: number; width: number; height: number }
  trackTimeMs: number
  line: { x: number; direction: 1 | -1; sweep: number }
  held: boolean
  position: { x: number; y: number }
  drawn: { index: number; x: number; y: number; alpha: number }[]
  presses: number[]
  objects: ScanlineObjectSnapshot[]
}

export function readScanline(page: Page): Promise<ScanlineSnapshot> {
  return page.evaluate(() => (window as unknown as { __owArcadeScanline: () => ScanlineSnapshot }).__owArcadeScanline())
}

/** Waits (in the page) until the Scanline renderer exists, then reads it. */
export async function readScanlineWhenDrawn(page: Page): Promise<ScanlineSnapshot> {
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __owArcadeScanline?: unknown }).__owArcadeScanline === 'function'), { message: 'Scanline renderer hook', timeout: 30_000 })
    .toBe(true)
  return readScanline(page)
}

/**
 * Keeps the latest Scanline snapshot in the page (`window.__160eLast`), refreshed every frame while the renderer exists:
 * the run can reach the results screen (renderer disposed) while the test is still between round trips.
 */
export async function recordScanlineSnapshots(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owArcadeScanline?: () => unknown; __160eLast?: unknown }
    const loop = (): void => {
      if (typeof w.__owArcadeScanline === 'function') w.__160eLast = w.__owArcadeScanline()
      requestAnimationFrame(loop)
    }
    loop()
  })
}

export function lastRecordedScanline(page: Page): Promise<ScanlineSnapshot> {
  return page.evaluate(() => (window as unknown as { __160eLast: ScanlineSnapshot }).__160eLast)
}

/** Picks Scanline in the toolbar: the full arcade group when it is shown, the collapsed mode menu on a phone in portrait. */
export async function selectScanline(page: Page): Promise<void> {
  const direct = page.getByTestId('toolbar-ruleset-scanline')
  if (await direct.isVisible()) {
    await direct.click()
    await expect(direct).toHaveAttribute('aria-pressed', 'true')
    return
  }
  await page.getByTestId('toolbar-mode-menu').click()
  await page.getByTestId('toolbar-mode-option-scanline').click()
  await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('data-mode', 'scanline')
}
