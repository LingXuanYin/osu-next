// Verifies the two behaviours PARITY.md #10 flagged as fully ignored before this pass:
// beatmap-native hitsound samples (HitSample.index/.filename) and per-timing-point volume
// (docs/AUDIO.md §1.7). hitsound.spec.ts already proves "a hit triggers *a* sound and a miss
// triggers none" against the real App.svelte flow; this file is the new coverage the task asked
// for — it did not exist before this pass, because nothing exercised these two paths yet.
//
// Why this doesn't drive the real app (unlike hitsound.spec.ts): proving "the beatmap's own wav
// was decoded, not the skin's" requires feeding SamplePlayer two byte-distinguishable WAVs and
// reading which one actually got decoded — that's a SamplePlayer-level fixture, not something
// clickable through the UI. It also sidesteps a real integration gap this pass found and is NOT
// allowed to fix (out of file ownership, see report): `App.svelte`'s startGameplay()/
// startReplayWatch() construct a SamplePlayer but never call `setBeatmapFiles(archive.files)`, so
// in the shipped app today beatmap-native samples never actually reach the lookup chain even
// though SamplePlayer fully supports them. Testing through the real app would therefore only prove
// the *old* (always-skin) behaviour regardless of what SamplePlayer does internally.
//
// So: real Playwright + real Chromium + real Web Audio (decodeAudioData actually runs, same as
// hitsound.spec.ts's catch case), but a from-scratch page rather than the shipped app — Vite's
// production preview build (what playwright.config.ts's shared webServer serves on :4173) code-
// splits SamplePlayer into a hashed, undiscoverable chunk, so there is no stable URL to import it
// from under the preview server. This file spins up its own throwaway `vite` dev server (dev mode
// serves raw /src/*.ts with on-the-fly transform, so `import('/src/audio/SamplePlayer.ts')` resolves
// to a real, stable path) on a dedicated port, separate from and never touching the shared :4173
// instance the rest of the suite uses. It reuses the project's own vite.config.ts (via `configFile`)
// so the Svelte plugin etc. stay identical to production — this file adds no new build config.
//
// Every resolution rule asserted below was independently verified against a live `curl` of the
// real ppy/osu source during this pass (not transcribed from docs/AUDIO.md without re-checking):
//   - readCustomSampleBanks / convertSoundType — custom sample index gates beatmap-folder lookup,
//     an explicit filename replaces only the base "normal" sample (additions still resolve through
//     the bank/index chain):
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs
//   - LegacySampleControlPoint.ApplyTo — object's own index/volume/bank wins only if >0 / specified,
//     else falls back to the control point's:
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs
//   - DrawableHitObject.MINIMUM_SAMPLE_VOLUME = 5, UpdateState() only calls PlaySamples() on
//     ArmedState.Hit (never Miss):
//     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs
import { test, expect, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { join } from 'node:path'

// Dedicated to this file only; never shared with playwright.config.ts's :4173 preview server.
const DEV_PORT = 5917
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

interface PlayEntry {
  /** Decoded AudioBuffer duration in seconds — the two fixture WAVs below have deliberately
   *  distinct durations (0.12s vs 0.26s) so this alone proves *which* byte source was played. */
  duration: number | null
  /** The GainNode's `.gain.value` at the moment SamplePlayer connected it downstream — captured
   *  before the Effect/Master gain chain (this player is wired straight to `ctx.destination`,
   *  matching the note in SamplePlayer.ts that it must not double-apply effect/master itself). */
  gain: number | null
}

/**
 * Runs the whole scenario battery inside the page and returns every capture. Lives in one
 * `page.evaluate` call (rather than one per scenario) so the five plays share one SamplePlayer
 * instance and one beatmap/timing-point setup, exactly like a single real play session would.
 */
async function runScenarios(page: Page): Promise<Record<'A' | 'B' | 'C' | 'D' | 'E', PlayEntry>> {
  return page.evaluate(async () => {
    function buildWav(durationMs: number, freq: number, sampleRate = 8000): Uint8Array {
      const total = Math.round((sampleRate * durationMs) / 1000)
      const view = new DataView(new ArrayBuffer(44 + total * 2))
      const ascii = (offset: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)) }
      ascii(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); ascii(8, 'WAVE')
      ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
      view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
      view.setUint16(32, 2, true); view.setUint16(34, 16, true)
      ascii(36, 'data'); view.setUint32(40, total * 2, true)
      for (let i = 0; i < total; i++) {
        const s = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.3
        view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true)
      }
      return new Uint8Array(view.buffer)
    }

    function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
      return new Promise((resolve, reject) => {
        const start = performance.now()
        function tick(): void {
          if (pred()) { resolve(); return }
          if (performance.now() - start > timeoutMs) { reject(new Error('timed out waiting for a play')); return }
          setTimeout(tick, 10)
        }
        tick()
      })
    }

    // ---- instrument the real AudioContext instance SamplePlayer will be constructed with, so
    // every real decodeAudioData -> createBufferSource -> connect -> start chain it runs is
    // observable without touching SamplePlayer's own code. ----
    const played: { duration: number | null; gain: number | null }[] = []
    let pendingEntry: { duration: number | null; gain: number | null } | null = null
    const ctx = new AudioContext()
    const origCreateBufferSource = ctx.createBufferSource.bind(ctx)
    ;(ctx as unknown as { createBufferSource: typeof ctx.createBufferSource }).createBufferSource = () => {
      const node = origCreateBufferSource()
      const entry = { duration: null as number | null, gain: null as number | null }
      pendingEntry = entry
      const origStart = node.start.bind(node)
      node.start = (...args: Parameters<typeof node.start>) => {
        entry.duration = node.buffer ? node.buffer.duration : null
        played.push(entry)
        return origStart(...args)
      }
      return node
    }
    const origCreateGain = ctx.createGain.bind(ctx)
    ;(ctx as unknown as { createGain: typeof ctx.createGain }).createGain = () => {
      const node = origCreateGain()
      const entry = pendingEntry
      const origConnect = node.connect.bind(node)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(node as any).connect = (...args: unknown[]) => {
        if (entry) entry.gain = node.gain.value
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (origConnect as any)(...args)
      }
      return node
    }

    // Two byte-distinguishable real WAVs: 120ms "beatmap" tone vs 260ms "skin" tone. Neither
    // extension nor filename gives away which is which to SamplePlayer — only the resolution
    // chain's own logic decides, exactly like it would for a real mapper-shipped .wav vs a
    // skin's fallback sample.
    const beatmapBytes = buildWav(120, 440)
    const skinBytes = buildWav(260, 220)
    const skinBlobUrl = URL.createObjectURL(new Blob([skinBytes], { type: 'audio/wav' }))

    const fakeSkin = {
      getSampleUrl: () => skinBlobUrl,
      getTextureUrl: () => null,
      getComboColour: () => ({ r: 0, g: 0, b: 0 }),
      getConfig: () => undefined,
    }

    const { SamplePlayer } = await import('/src/audio/SamplePlayer.ts')
    const player = new SamplePlayer(ctx, fakeSkin as never, ctx.destination)

    // Four sample control points spanning the volume/index rules under test:
    //   t=0    volume=20  index=0  (baseline: low-ish volume, no beatmap-sample gate of its own)
    //   t=1000 volume=90  index=0  (volume must track position, not stay pinned to t=0's 20)
    //   t=2000 volume=0   index=0  (MINIMUM_SAMPLE_VOLUME clamp: authored 0 must still play, at 5%)
    //   t=3000 volume=50  index=1  (index inherited from the *control point*, not just the object)
    const beatmap = {
      general: { sampleSet: 'Normal' },
      timingPoints: [
        { time: 0, sampleSet: 'Normal', sampleIndex: 0, volume: 20 },
        { time: 1000, sampleSet: 'Normal', sampleIndex: 0, volume: 90 },
        { time: 2000, sampleSet: 'Normal', sampleIndex: 0, volume: 0 },
        { time: 3000, sampleSet: 'Normal', sampleIndex: 1, volume: 50 },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any
    player.setBeatmap(beatmap)
    // The only beatmap-folder file offered has no numeric suffix, matching official's suffix rule
    // (suffix only appears for customSampleBank >= 2 — index 1 collapses to the bare name, same as
    // hitSoundSampleName()'s `customIndex > 1 ? customIndex : ''`).
    player.setBeatmapFiles(new Map([['normal-hitnormal.wav', beatmapBytes]]))

    const results: Record<string, { duration: number | null; gain: number | null }> = {}
    const baseSample = { normalSet: 'Normal' as const, additionSet: 'Normal' as const, volume: 0, filename: '' }
    const normalOnly = { normal: true, whistle: false, finish: false, clap: false }

    // A: object's own custom index = 1 (C>=1) at t=0 -> beatmap-folder gate open, must play the
    // beatmap wav (0.12s), at the t=0 control point's volume (20 -> 0.2).
    played.length = 0
    player.playHitSound(normalOnly, { ...baseSample, index: 1 }, 0)
    await waitFor(() => played.length >= 1)
    results.A = { ...played[0] }

    // B: object's own custom index = 0 *and* the governing control point's index is also 0 (C=0)
    // at t=500 (still under the t=0 control point) -> gate must stay closed, falls back to skin
    // (0.26s), volume still 20 -> 0.2 (same control point as A governs t=500 too).
    played.length = 0
    player.playHitSound(normalOnly, { ...baseSample, index: 0 }, 500)
    await waitFor(() => played.length >= 1)
    results.B = { ...played[0] }

    // C: same object (index=1) at t=1000 -> the *only* thing that should change from A is volume,
    // now governed by the t=1000 control point (90 -> 0.9). Proves volume tracks playback
    // position rather than being fixed at beatmap-load time.
    played.length = 0
    player.playHitSound(normalOnly, { ...baseSample, index: 1 }, 1000)
    await waitFor(() => played.length >= 1)
    results.C = { ...played[0] }

    // D: same object (index=1) at t=2000, where the control point authors volume=0 -> must not go
    // silent or hit literal 0 gain; clamps to MINIMUM_SAMPLE_VOLUME (5% -> 0.05).
    played.length = 0
    player.playHitSound(normalOnly, { ...baseSample, index: 1 }, 2000)
    await waitFor(() => played.length >= 1)
    results.D = { ...played[0] }

    // E: object specifies NO custom index (0) at t=3000, but the *control point* active there
    // carries sampleIndex=1 -> the effective (inherited) index is what must gate the lookup, not
    // just the object's own field. Must still resolve the beatmap wav, at that point's volume 50.
    played.length = 0
    player.playHitSound(normalOnly, { ...baseSample, index: 0 }, 3000)
    await waitFor(() => played.length >= 1)
    results.E = { ...played[0] }

    return results as never
  })
}

/**
 * Regression for the "regular skin must not resolve custom-sample-bank-suffixed names" rule
 * (osu.Game/Skinning/LegacySkin.cs `UseCustomSampleBanks` / `getLegacyLookupNames`'s
 * `.Where(name => !name.EndsWith(hitSample.Suffix))` branch for a non-beatmap-embedded skin).
 * No beatmap files are registered at all, so this isolates the skin-layer lookup entirely —
 * `fakeSkin.getSampleUrl` returns a distinct, byte-distinguishable sample depending on whether it
 * is asked for the suffixed name ("normal-hitnormal2") or the unsuffixed one ("normal-hitnormal"),
 * so which one SamplePlayer actually resolved is directly observable via decoded buffer duration.
 */
async function runSkinSuffixScenario(page: Page): Promise<{ duration: number | null }> {
  return page.evaluate(async () => {
    function buildWav(durationMs: number, freq: number, sampleRate = 8000): Uint8Array {
      const total = Math.round((sampleRate * durationMs) / 1000)
      const view = new DataView(new ArrayBuffer(44 + total * 2))
      const ascii = (offset: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)) }
      ascii(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); ascii(8, 'WAVE')
      ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
      view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
      view.setUint16(32, 2, true); view.setUint16(34, 16, true)
      ascii(36, 'data'); view.setUint32(40, total * 2, true)
      for (let i = 0; i < total; i++) {
        const s = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.3
        view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true)
      }
      return new Uint8Array(view.buffer)
    }

    function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
      return new Promise((resolve, reject) => {
        const start = performance.now()
        function tick(): void {
          if (pred()) { resolve(); return }
          if (performance.now() - start > timeoutMs) { reject(new Error('timed out waiting for a play')); return }
          setTimeout(tick, 10)
        }
        tick()
      })
    }

    const played: { duration: number | null }[] = []
    let pendingEntry: { duration: number | null } | null = null
    const ctx = new AudioContext()
    const origCreateBufferSource = ctx.createBufferSource.bind(ctx)
    ;(ctx as unknown as { createBufferSource: typeof ctx.createBufferSource }).createBufferSource = () => {
      const node = origCreateBufferSource()
      const entry = { duration: null as number | null }
      pendingEntry = entry
      const origStart = node.start.bind(node)
      node.start = (...args: Parameters<typeof node.start>) => {
        entry.duration = node.buffer ? node.buffer.duration : null
        played.push(entry)
        return origStart(...args)
      }
      return node
    }
    const origCreateGain = ctx.createGain.bind(ctx)
    ;(ctx as unknown as { createGain: typeof ctx.createGain }).createGain = () => {
      const node = origCreateGain()
      const entry = pendingEntry
      const origConnect = node.connect.bind(node)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(node as any).connect = (...args: unknown[]) => {
        void entry
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (origConnect as any)(...args)
      }
      return node
    }

    // Distinct durations: 0.30s stands in for the (illegal-for-this-layer) suffixed sample,
    // 0.18s for the correct unsuffixed one.
    const suffixedBytes = buildWav(300, 440)
    const unsuffixedBytes = buildWav(180, 220)
    const suffixedUrl = URL.createObjectURL(new Blob([suffixedBytes], { type: 'audio/wav' }))
    const unsuffixedUrl = URL.createObjectURL(new Blob([unsuffixedBytes], { type: 'audio/wav' }))

    const fakeSkin = {
      getSampleUrl: (name: string) => (name === 'normal-hitnormal2' ? suffixedUrl : (name === 'normal-hitnormal' ? unsuffixedUrl : null)),
      getTextureUrl: () => null,
      getComboColour: () => ({ r: 0, g: 0, b: 0 }),
      getConfig: () => undefined,
    }

    const { SamplePlayer } = await import('/src/audio/SamplePlayer.ts')
    const player = new SamplePlayer(ctx, fakeSkin as never, ctx.destination)
    // No setBeatmapFiles() call at all — the beatmap layer never enters into this, only the skin.

    const baseSample = { normalSet: 'Normal' as const, additionSet: 'Normal' as const, volume: 0, filename: '' }
    const normalOnly = { normal: true, whistle: false, finish: false, clap: false }

    // Custom sample bank index = 2 -> hitSoundSampleName() produces the suffixed name
    // "normal-hitnormal2", but a regular (non-beatmap-embedded) skin must never resolve it.
    player.playHitSound(normalOnly, { ...baseSample, index: 2 }, 0)
    await waitFor(() => played.length >= 1)
    return { duration: played[0].duration }
  })
}

test.describe('beatmap-native hitsound samples + per-timing-point volume (docs/AUDIO.md §1.7)', () => {
  test('custom sample index gates the beatmap-folder lookup (C>=1 plays the map\'s own wav, C=0 falls back to skin, and an index inherited from the control point still gates it)', async ({ page }) => {
    await page.goto(`${BASE_URL}/`)
    const results = await runScenarios(page)

    expect(results.A.duration, 'C=1 (object-specified): must decode the beatmap\'s own 0.12s wav, not the skin\'s').toBeCloseTo(0.12, 2)
    expect(results.B.duration, 'C=0: must ignore the beatmap folder entirely and fall back to the skin\'s 0.26s wav').toBeCloseTo(0.26, 2)
    expect(results.E.duration, 'C=0 on the object but the active control point carries index=1: the *effective* index must still open the gate and play the beatmap wav').toBeCloseTo(0.12, 2)
  })

  test('sample volume tracks the SampleControlPoint active at playback position, clamped to MINIMUM_SAMPLE_VOLUME (5%)', async ({ page }) => {
    await page.goto(`${BASE_URL}/`)
    const results = await runScenarios(page)

    expect(results.A.gain, 't=0 control point authors volume=20 -> 0.20 gain').toBeCloseTo(0.2, 3)
    expect(results.C.gain, 't=1000 control point authors volume=90 -> 0.90 gain (must move off the t=0 value, i.e. volume is NOT fixed at beatmap-load time)').toBeCloseTo(0.9, 3)
    expect(results.D.gain, 't=2000 control point authors volume=0 -> must clamp to MINIMUM_SAMPLE_VOLUME=0.05, never 0 (an authored-silent point must still be audible)').toBeCloseTo(0.05, 3)
  })

  test('a regular (non-beatmap-embedded) skin must resolve the unsuffixed name for a custom sample bank, never the suffixed one', async ({ page }) => {
    await page.goto(`${BASE_URL}/`)
    const result = await runSkinSuffixScenario(page)

    expect(result.duration, 'index=2 against a plain skin: must decode the unsuffixed 0.18s sample ("normal-hitnormal"), not the 0.30s one keyed under the suffixed "normal-hitnormal2" name').toBeCloseTo(0.18, 2)
  })
})
