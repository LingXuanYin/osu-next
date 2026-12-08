// #160 Bounce e2e helpers: the synthetic beatmap (osu! source, circles only, a synthesised WAV; no community beatmaps),
// the mode switch for phones (collapsed mode menu) and desktops (toolbar group), and one-round-trip readings of the Bounce
// renderer hook (`window.__owBounce`) and the judge (`window.__owGameplayRuleset`).

import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export const BOUNCE_TITLE = '160f arcade bounce'

/** Circles every 600 ms from 1500 ms, sweeping across the playfield in a zigzag (no two neighbours on the same side). */
export const BOUNCE_CIRCLES: ReadonlyArray<{ readonly x: number; readonly t: number }> = Array.from({ length: 18 }, (_, i) => ({
  x: [40, 470, 140, 380, 256, 60, 450, 200][i % 8]!,
  t: 1500 + i * 600,
}))

export function buildBounceOsz(): Buffer {
  const objects = BOUNCE_CIRCLES.map((c, i) => `${c.x},192,${c.t},${i === 0 ? 5 : 1},${i % 4 === 0 ? 4 : 0},0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${BOUNCE_TITLE}
TitleUnicode:${BOUNCE_TITLE}
Artist:160f
ArtistUnicode:160f
Creator:160f
Version:Bounce
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
1500,600,4,2,0,60,1,0

[HitObjects]
${objects}
`
  const endMs = BOUNCE_CIRCLES.at(-1)!.t + 2500
  const wav = synthSoundDataUri({ durationMs: endMs, layers: [{ waveform: 'sine', freqHz: 294, weight: 1 }], volume: 0.04 })
  const wavBytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '160f.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

/** Picks Bounce in the toolbar: the collapsed mode menu on a phone in portrait, the arcade group elsewhere. */
export async function selectBounce(page: Page): Promise<void> {
  const menu = page.getByTestId('toolbar-mode-menu')
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByTestId('toolbar-mode-option-bounce').click()
    await expect(menu).toHaveAttribute('data-mode', 'bounce')
    return
  }
  await page.getByTestId('toolbar-ruleset-bounce').click()
  await expect(page.getByTestId('toolbar-ruleset-bounce')).toHaveAttribute('aria-pressed', 'true')
}

export interface BounceReading {
  readonly trackTimeMs: number
  readonly canvas: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
  readonly inner: { readonly x: number; readonly width: number }
  readonly catcherY: number
  readonly ballsInFlight: number
  readonly bricksBroken: number
  readonly totalBricks: number
  readonly fruits: ReadonlyArray<{ readonly time: number; readonly x: number; readonly result: number | null }>
}

/**
 * Renderer hook, judge states and the canvas box in one round trip; with `waitForMs` the page first waits (rAF polling,
 * bounded by `timeoutMs`) until the renderer has drawn a frame at or after that track time. `null` when the hooks are not
 * installed (yet).
 */
export function readBounce(page: Page, waitForMs = Number.NEGATIVE_INFINITY, timeoutMs = 30_000): Promise<BounceReading | null> {
  return page.evaluate(
    async ({ target, timeout }) => {
      type Hook = () => {
        trackTimeMs: number
        inner: { x: number; width: number }
        catcher: { y: number }
        ballsInFlight: number
        bricksBroken: number
        totalBricks: number
      }
      type Ruleset = { fruits?: ReadonlyArray<{ fruit: { time: number; x: number }; result: number | null }> }
      const w = window as unknown as { __owBounce?: Hook; __owGameplayRuleset?: () => Ruleset | null }
      const started = performance.now()
      await new Promise<void>((resolve) => {
        const poll = (): void => {
          const t = w.__owBounce?.().trackTimeMs ?? Number.NEGATIVE_INFINITY
          if (t >= target || performance.now() - started > timeout) resolve()
          else requestAnimationFrame(poll)
        }
        poll()
      })
      const hook = w.__owBounce?.()
      const fruits = w.__owGameplayRuleset?.()?.fruits
      const canvas = document.querySelector('[data-testid="playfield-stage"] canvas')
      if (hook === undefined || fruits === undefined || canvas === null) return null
      const rect = canvas.getBoundingClientRect()
      return {
        trackTimeMs: hook.trackTimeMs,
        canvas: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        inner: hook.inner,
        catcherY: hook.catcher.y,
        ballsInFlight: hook.ballsInFlight,
        bricksBroken: hook.bricksBroken,
        totalBricks: hook.totalBricks,
        fruits: fruits.map((s) => ({ time: s.fruit.time, x: s.fruit.x, result: s.result })),
      }
    },
    { target: waitForMs, timeout: timeoutMs },
  )
}
