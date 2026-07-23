// Regression for eventTrackTimeMs() (src/engine/InputManager.ts) failing to scale a DOM input
// event's wall-clock dispatch age by the clock's *current playback rate* before subtracting it
// from the rate-scaled track time AudioClock.getCurrentTimeMs() returns.
//
// AudioClock.getCurrentTimeMs() (src/engine/AudioClock.ts:155-160) advances
// `elapsedSeconds * 1000 * this.rate` track-ms per real second while playing — exactly the
// multiplicative-rate model osu-framework's StopwatchClock uses (Rate applied to elapsed time
// before folding it into CurrentTime). eventTrackTimeMs() measures its correction (`age`) in
// wall-clock ms via `performance.now() - eventTimeStampMs`, so under any mod that changes the
// clock rate (DT/NC 1.5x, HT/DC 0.75x) that `age` must itself be scaled by `rate` before being
// subtracted from a track-time reading — otherwise every corrected input event carries a
// systematic timing error of `age * (rate - 1)`.
//
// This drives AudioClock + eventTrackTimeMs directly (no gameplay UI) — a from-scratch page
// against a throwaway dev server, same technique as tests/hitsound-beatmap-samples.spec.ts and
// tests/skin-parser-mania.spec.ts (dev mode serves raw /src/*.ts with on-the-fly transform, so
// `import('/src/engine/AudioClock.ts')` resolves to a stable path; the shared :4173 preview
// server code-splits these into hashed, undiscoverable chunks). Own dedicated port, never
// touching the shared instance the rest of the suite uses.
import { test, expect, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { join } from 'node:path'

const DEV_PORT = 5919
const BASE_URL = `http://127.0.0.1:${DEV_PORT}`

let devServer: ViteDevServer

test.beforeAll(async () => {
  devServer = await createServer({
    configFile: join(process.cwd(), 'vite.config.ts'),
    root: process.cwd(),
    server: { port: DEV_PORT, strictPort: true, host: '127.0.0.1' },
    logLevel: 'error',
  })
  await devServer.listen()
})

test.afterAll(async () => {
  await devServer.close()
})

interface Sample {
  /** clock.getCurrentTimeMs() read immediately before the corrected call, in the same tick. */
  nowBeforeMs: number
  /** eventTrackTimeMs(clock, eventTimeStampMs) result for a synthetic event `ageMs` in the past. */
  correctedMs: number
}

/** Drives AudioClock + eventTrackTimeMs() directly against a real decodeAudioData'd fixture (same
 *  synthetic-WAV technique as tests/hitsound-beatmap-samples.spec.ts's buildWav), at the given
 *  clock rate, then asks eventTrackTimeMs() to correct a synthetic input event that "physically
 *  happened" `ageMs` of real wall-clock time in the past. */
async function measureCorrection(page: Page, rate: number, ageMs: number): Promise<Sample> {
  return page.evaluate(
    async ({ rate, ageMs }) => {
      function buildWav(durationMs: number, sampleRate = 8000): ArrayBuffer {
        const total = Math.round((sampleRate * durationMs) / 1000)
        const view = new DataView(new ArrayBuffer(44 + total * 2))
        const ascii = (offset: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)) }
        ascii(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); ascii(8, 'WAVE')
        ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
        view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
        view.setUint16(32, 2, true); view.setUint16(34, 16, true)
        ascii(36, 'data'); view.setUint32(40, total * 2, true)
        for (let i = 0; i < total; i++) {
          const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.1
          view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true)
        }
        return view.buffer
      }

      const { AudioClock } = await import('/src/engine/AudioClock.ts')
      const { eventTrackTimeMs } = await import('/src/engine/InputManager.ts')

      const ctx = new AudioContext()
      const clock = new AudioClock(ctx)
      await clock.loadTrack(buildWav(10_000))
      clock.play(0, rate)

      // The actual synthetic "input event": one that physically happened `ageMs` of real wall-
      // clock time before this call — exactly the scenario eventTrackTimeMs() exists to correct.
      const nowBeforeMs = clock.getCurrentTimeMs()
      const eventTimeStampMs = performance.now() - ageMs
      const correctedMs = eventTrackTimeMs(clock, eventTimeStampMs)

      ctx.close()
      return { nowBeforeMs, correctedMs }
    },
    { rate, ageMs },
  )
}

const AGE_MS = 40

for (const [label, rate] of [['DT/NC (1.5x)', 1.5], ['HT/DC (0.75x)', 0.75], ['no mod (1x)', 1]] as const) {
  test(`eventTrackTimeMs scales the dispatch-age correction by the clock's rate: ${label}`, async ({ page }) => {
    await page.goto(`${BASE_URL}/`)
    const { nowBeforeMs, correctedMs } = await measureCorrection(page, rate, AGE_MS)

    const correctedDelta = nowBeforeMs - correctedMs
    const expectedRateScaledDelta = AGE_MS * rate
    const buggyUnscaledDelta = AGE_MS // what the pre-fix code (age not multiplied by rate) produces

    console.log(`[input-track-time-rate] rate=${rate} ageMs=${AGE_MS} correctedDelta=${correctedDelta.toFixed(2)} expected=${expectedRateScaledDelta.toFixed(2)} buggy=${buggyUnscaledDelta}`)

    // The fixed implementation must land on the rate-scaled correction, not the raw wall-clock age.
    expect(correctedDelta, `nowBefore - corrected must equal ageMs * rate (${expectedRateScaledDelta}), the unit-correct osu-framework StopwatchClock-style model`).toBeCloseTo(expectedRateScaledDelta, 0)

    // ...and, whenever rate != 1, that must be measurably different from the pre-fix "subtract the
    // raw wall-clock age" behaviour — the real A/B: before this fix, correctedDelta was always
    // exactly ageMs regardless of rate, which this assertion would have failed for both DT and HT.
    if (rate !== 1) {
      expect(Math.abs(correctedDelta - buggyUnscaledDelta), 'the rate-scaled correction must differ from the old unscaled-age correction').toBeGreaterThan(Math.abs(expectedRateScaledDelta - buggyUnscaledDelta) * 0.5)
    }
  })
}
