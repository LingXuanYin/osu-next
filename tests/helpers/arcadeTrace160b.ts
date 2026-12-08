// #160 Trace e2e: the synthetic fixture (an osu! beatmap with a synthesised WAV; no community beatmaps), the readers of the
// Trace renderer hook `window.__owArcadeTrace()` and the mode switch for both toolbar layouts.

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export const TRACE_TITLE = '160b arcade trace'

/** HitResult numbers the specs read (`src/scoring/hitResult.ts`). */
export const RESULT = { Miss: 1, Ok: 3, Great: 5, LargeTickMiss: 9, LargeTickHit: 10 } as const

/**
 * 120 BPM, 15 s of audio. In Trace this becomes:
 *   2000..5500  eight taps, one per beat, swinging left and right
 *   6000..7000  a curved slider hold (1000 ms)
 *   7500..8250  four half-beat taps
 *   8500..10000 a spinner (a coiled spin hold)
 *   10500..12500 taps, a chord at 11000 (one strong node) and a finish at 12500
 * `tailMs` adds one tap a second after that (and as much audio): a slow runner still has a run on screen to touch.
 */
export function traceOsz(tailMs = 0): { name: string; mimeType: string; buffer: Buffer } {
  const xs = [96, 416, 160, 352, 64, 448, 256, 200]
  const objects: string[] = []
  xs.forEach((x, i) => objects.push(`${x},192,${2000 + i * 500},${i === 0 ? 5 : 1},0,0:0:0:0:`))
  objects.push('120,200,6000,6,0,P|256:80|392:200,1,280,0|0,0:0|0:0,0:0:0:0:')
  ;[7500, 7750, 8000, 8250].forEach((t, i) => objects.push(`${[300, 380, 300, 220][i]},192,${t},1,0,0:0:0:0:`))
  objects.push('256,192,8500,12,0,10000,0:0:0:0:')
  objects.push('128,192,10500,5,0,0:0:0:0:', '384,192,11000,1,0,0:0:0:0:', '256,192,11000,1,0,0:0:0:0:', '160,192,11500,1,0,0:0:0:0:', '352,192,12000,1,0,0:0:0:0:', '256,192,12500,1,4,0:0:0:0:')
  for (let t = 13500; t <= 12500 + tailMs; t += 1000) objects.push(`${t % 2000 === 0 ? 160 : 352},192,${t},1,0,0:0:0:0:`)
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${TRACE_TITLE}
TitleUnicode:${TRACE_TITLE}
Artist:160b
ArtistUnicode:160b
Creator:160b
Version:Trace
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
  const wav = synthSoundDataUri({ durationMs: 15000 + tailMs, layers: [{ waveform: 'sine', freqHz: 220, weight: 1 }], volume: 0.03, decayRate: 0.2 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  const bytes = zipSync({ '160b.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') })
  return { name: '160b.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }
}

export interface TraceSnapshot {
  canvas: { width: number; height: number }
  frame: { x: number; width: number; barY: number }
  trackTimeMs: number
  spark: { x: number; y: number }
  nodes: { index: number; time: number; x: number; y: number; alpha: number }[]
  presses: number[]
  objects: [number, number, number | null, number | null][]
}

export function readTrace(page: Page): Promise<TraceSnapshot> {
  return page.evaluate(() => (window as unknown as { __owArcadeTrace: () => TraceSnapshot }).__owArcadeTrace())
}

/** Waits (in the page) until the Trace renderer has drawn a frame, then reads it. */
export async function readTraceWhenDrawn(page: Page): Promise<TraceSnapshot> {
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __owArcadeTrace?: unknown }).__owArcadeTrace === 'function'), { message: 'Trace renderer hook', timeout: 30_000 })
    .toBe(true)
  return readTrace(page)
}

/**
 * Keeps the latest Trace snapshot in the page (`window.__160bLastTrace`), refreshed every frame while the renderer exists:
 * the run can reach the results screen (renderer disposed) while the test is still between round trips.
 */
export async function recordTraceSnapshots(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owArcadeTrace?: () => unknown; __160bLastTrace?: unknown }
    const loop = (): void => {
      if (typeof w.__owArcadeTrace === 'function') w.__160bLastTrace = w.__owArcadeTrace()
      requestAnimationFrame(loop)
    }
    loop()
  })
}

export function lastRecordedTrace(page: Page): Promise<TraceSnapshot> {
  return page.evaluate(() => (window as unknown as { __160bLastTrace: TraceSnapshot }).__160bLastTrace)
}

/** Picks Trace in the toolbar: the full arcade group when it is shown, the collapsed mode menu on a phone in portrait. */
export async function selectTrace(page: Page): Promise<void> {
  const direct = page.getByTestId('toolbar-ruleset-trace')
  if (await direct.isVisible()) {
    await direct.click()
    await expect(direct).toHaveAttribute('aria-pressed', 'true')
    return
  }
  await page.getByTestId('toolbar-mode-menu').click()
  await page.getByTestId('toolbar-mode-option-trace').click()
  await expect(page.getByTestId('toolbar-mode-menu')).toHaveAttribute('data-mode', 'trace')
}

/**
 * Screenshot tour only: grabs the game canvas at the first frame whose drawn track time reaches each target. Runs as an
 * rAF callback registered after the game loop's, so it reads the drawing buffer of the frame just rendered, in the same
 * task (before the compositor clears it). A page screenshot lands hundreds of ms after it is asked for under software
 * rendering; this is exact. Collect with `takeTraceFrames`.
 */
export async function captureTraceFrames(page: Page, targets: readonly (readonly [string, number])[]): Promise<void> {
  await page.evaluate((list) => {
    type Frame = { name: string; at: number; drawnMs: number; url: string }
    const w = window as unknown as { __owArcadeTrace?: () => { trackTimeMs: number; canvas: { width: number; height: number } }; __160bFrames?: Frame[] }
    const frames: Frame[] = (w.__160bFrames = [])
    let next = 0
    const loop = (): void => {
      if (next >= list.length) return
      const read = w.__owArcadeTrace
      if (typeof read === 'function') {
        const snap = read()
        const drawnMs = snap.trackTimeMs
        if (drawnMs >= list[next]![1]) {
          // The game canvas is the one laid out at the renderer's size (other canvases, e.g. a background, may be larger).
          const canvas = Array.from(document.querySelectorAll('canvas')).find(
            (c) => Math.abs(c.clientWidth - snap.canvas.width) <= 1 && Math.abs(c.clientHeight - snap.canvas.height) <= 1,
          )
          if (canvas) frames.push({ name: list[next]![0], at: list[next]![1], drawnMs, url: canvas.toDataURL('image/png') })
          next++
        }
      }
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }, targets as [string, number][])
}

/** Frames grabbed so far by `captureTraceFrames`: name, asked time, drawn time, PNG bytes. */
export async function takeTraceFrames(page: Page): Promise<{ name: string; at: number; drawnMs: number; png: Buffer }[]> {
  const frames = await page.evaluate(() => (window as unknown as { __160bFrames?: { name: string; at: number; drawnMs: number; url: string }[] }).__160bFrames ?? [])
  return frames.map((f) => ({ name: f.name, at: f.at, drawnMs: f.drawnMs, png: Buffer.from(f.url.slice(f.url.indexOf(',') + 1), 'base64') }))
}
