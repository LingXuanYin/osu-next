// Regression guard for a real-machine bug report: "自动演奏多次使用进度条跳转后,谱面完全卡住不动,
// 音乐没问题" — rapid repeated progress-bar seeks during autoplay could freeze the PixiJS playfield
// (music kept going since AudioClock is an independent clock) and throw console errors reading a
// destroyed slider's tube geometry. Root cause + fix live in seekReplayTo (src/ui/GameplayScreen.svelte):
// each seek's chunked re-sim (`pump`, requestAnimationFrame-driven) tears down and rebuilds the whole
// OsuRenderer via ruleset.loadBeatmap(), and a rapid re-seek supersedes an in-flight pump mid-walk —
// PixiJS's own ticker rendering independently in between chunks could catch a pooled/exiting visual
// mid-transition. The fix freezes rendering (`playfield.app.stop()`) for the seek's whole lifetime,
// lifted only once by whichever seek is the last to actually finish (`app.start()`, same
// "newest owner is responsible" rule already used for the sample-playback-disabled gate).
//
// The bundled 48s demo beatmap is deliberately NOT used here: it is short/sparse enough that a whole
// from-0 re-sim finishes inside a single SEEK_CHUNK_BUDGET_MS chunk, so seekGeneration's
// "superseded by a newer seek" branch never actually fires — the exact concurrency window this test
// (and the fix) cares about would go completely unexercised. This file instead builds a synthetic,
// denser/longer osu!std fixture at test-run time so a seek's re-sim genuinely spans several rAF
// frames, making repeated rapid seeks actually race a still-in-flight pump.
//
// TRACK_MS/OBJECT_STEP_MS were 4min/250 (~940 objects) back when SEEK_CHUNK_BUDGET_MS was 16ms. Once
// that budget was raised to 100ms (a from-0 re-sim no longer competes with rendering for the whole
// seek — see SEEK_CHUNK_BUDGET_MS's own doc in GameplayScreen.svelte — so the old render-frame-sized
// budget was needlessly throttling every seek), the old fixture finished its walk inside a single
// ~100ms chunk: same wall-clock work, ~6x fewer chunks to fit it in, no longer "several".
//
// Densifying (smaller OBJECT_STEP_MS) to compensate does NOT work past a few thousand objects: this
// project's difficulty calculator/import pipeline has a steep (looks worse than linear) cost cliff
// somewhere around ~2500-3000 objects that blew the 20s import timeout well before the re-sim itself
// got denser enough to matter. Instead this lengthens TRACK_MS (more total simulated ms for the walk
// to cross, i.e. more SEEK_SIM_STEP_MS-sized loop iterations) while keeping OBJECT_STEP_MS scaled up
// in step so the object COUNT stays fixed at a known-import-safe ~2000 — total re-sim iteration count
// is what the chunked pump's `while` loop bounds on, independent of how sparse the objects within it
// are.
import { test, expect, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const BPM = 180
const BEAT_MS = 60000 / BPM
const TRACK_MS = 12 * 60_000
const OBJECT_STEP_MS = 360

function synthBeatWav(durationMs: number): Uint8Array {
  const sampleRate = 22050
  const total = Math.round((durationMs / 1000) * sampleRate)
  const samples = new Int16Array(total)
  for (let beat = 0; beat < durationMs / BEAT_MS; beat++) {
    const start = Math.round(((beat * BEAT_MS) / 1000) * sampleRate)
    const dur = Math.round(0.08 * sampleRate)
    for (let i = 0; i < dur; i++) {
      const idx = start + i
      if (idx >= total) break
      const v = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.25 * Math.exp(-10 * (i / dur))
      samples[idx] = Math.max(-1, Math.min(1, samples[idx] / 0x7fff + v)) * 0x7fff
    }
  }
  const dataSize = samples.length * 2
  const out = new ArrayBuffer(44 + dataSize)
  const view = new DataView(out)
  const ascii = (o: number, t: string): void => { for (let i = 0; i < t.length; i++) view.setUint8(o + i, t.charCodeAt(i)) }
  ascii(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  ascii(36, 'data'); view.setUint32(40, dataSize, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
  return new Uint8Array(out)
}

/** A 12-minute, ~1990-object osu!std map (circles + linear sliders) — long enough that a seek to a
 *  far target genuinely takes several chunked rAF frames to re-simulate (see file header). */
function buildSeekStressOsz(dir: string): string {
  const lines = [
    'osu file format v14', '',
    '[General]', 'AudioFilename: audio.wav', 'AudioLeadIn: 0', 'PreviewTime: -1', 'Countdown: 0',
    'SampleSet: Normal', 'StackLeniency: 0.7', 'Mode: 0', 'LetterboxInBreaks: 0', 'WidescreenStoryboard: 0', '',
    '[Editor]', 'DistanceSpacing: 1', 'BeatDivisor: 4', 'GridSize: 4', 'TimelineZoom: 1', '',
    '[Metadata]', 'Title:osu!web Seek Stability Fixture', 'TitleUnicode:osu!web Seek Stability Fixture',
    'Artist:osu!web project', 'ArtistUnicode:osu!web project', 'Creator:osu!web', 'Version:Stress', 'Source:',
    'Tags:test fixture seek stability', 'BeatmapID:0', 'BeatmapSetID:-4', '',
    '[Difficulty]', 'HPDrainRate:1', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:9',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    '[Events]', '', '[TimingPoints]', `0,${BEAT_MS},4,1,0,100,1,0`, '', '[HitObjects]',
  ]
  let comboIndex = 0
  for (let t = 2000; t < TRACK_MS - 2000; t += OBJECT_STEP_MS) {
    const newCombo = comboIndex % 4 === 0 ? 4 : 0
    const x = 60 + Math.round((392 * ((comboIndex * 37) % 100)) / 100)
    const y = 60 + Math.round((264 * ((comboIndex * 53) % 100)) / 100)
    if (comboIndex % 3 === 2) {
      const x2 = Math.max(60, Math.min(452, x + (comboIndex % 2 === 0 ? 80 : -80)))
      const y2 = Math.max(60, Math.min(324, y + (comboIndex % 3 === 0 ? 60 : -60)))
      lines.push(`${x},${y},${t},${2 | newCombo},0,L|${x2}:${y2},1,100`)
    } else {
      lines.push(`${x},${y},${t},${1 | newCombo},0`)
    }
    comboIndex++
  }
  const zipped = zipSync({
    'stress.osu': new TextEncoder().encode(lines.join('\n') + '\n'),
    'audio.wav': synthBeatWav(TRACK_MS),
  })
  const path = join(dir, 'seek-stability-fixture.osz')
  writeFileSync(path, zipped)
  return path
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`) })
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.stack ?? err.message}`))
  return errors
}

async function importAndExpand(page: Page, file: string, titleSubstring: string) {
  await page.goto('/')
  await page.getByRole('button', { name: '展开菜单' }).click()
  await page.getByRole('button', { name: '开始游玩' }).click()
  await page.locator('input.file-input').setInputFiles(file)
  const card = page.locator('.set-card', { hasText: titleSubstring })
  await expect(card).toBeVisible({ timeout: 20_000 })
  await card.locator('.set-header').click()
  return card
}

test.describe('gameplay seek stability (real-machine autoplay + progress-bar freeze/crash report)', () => {
  test('rapid repeated progress-bar seeks during autoplay do not freeze the playfield or throw', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)

    const dir = mkdtempSync(join(tmpdir(), 'osu-web-test-seek-'))
    const oszPath = buildSeekStressOsz(dir)
    const card = await importAndExpand(page, oszPath, 'Seek Stability Fixture')

    // AT/自动播放 (not a regular diff-row click) — the exact entry point the bug report used, and
    // the one this footer button requires a focused difficulty for (see SongSelect.svelte).
    await card.locator('.diff-row').first().hover()
    await page.getByRole('button', { name: /AT|自动播放/ }).first().click()
    await expect(page.locator('.stage-host canvas')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(2000) // let the opening approach-circle wave settle before seeking

    const bar = page.locator('.progress-bar')
    const box = await bar.boundingBox()
    expect(box, 'progress bar should be interactive (canSeek) once autoplay is watching a replay').not.toBeNull()

    // 6 rapid progress-bar seeks to random positions (mouse down+up, ~25ms apart) to repeatedly
    // supersede an in-flight chunked re-sim, then a 7th deliberately far one (see below).
    for (let i = 0; i < 6; i++) {
      const frac = 0.05 + Math.random() * 0.8
      const x = box!.x + box!.width * frac
      const y = box!.y + box!.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(25)
    }
    // Final seek targets far into the track so its own chunked walk (the one that ends up owning
    // the gate — see seekReplayTo's doc) takes long enough to reliably observe mid-flight below,
    // rather than possibly finishing within a single Playwright round trip.
    const finalX = box!.x + box!.width * 0.92
    const finalY = box!.y + box!.height / 2
    await page.mouse.move(finalX, finalY)
    await page.mouse.down()
    await page.mouse.up()

    // The "定位中…" indicator (`.seeking-note`) is only ever shown while a chunked re-sim spans more
    // than one frame (GameplayScreen.svelte's own doc on it) — i.e. exactly the multi-frame window
    // seekReplayTo's `playfield.app.stop()`/`start()` guards. If this fixture weren't dense enough to
    // force that, the indicator would never appear and the assertions below would be vacuous.
    await expect(page.locator('.seeking-note'), 'fixture should be dense enough to make the chunked re-sim span multiple frames').toBeVisible({ timeout: 2000 })

    // Assertion 1: WHILE the re-sim is still chunking, PixiJS must not be rendering — read
    // `window.__owTickerRunning()` (a test-only hook mirroring the ticker's own `started` flag)
    // rather than diffing canvas screenshots: a WebGL canvas without `preserveDrawingBuffer` can
    // legitimately read back different bytes on two captures of the SAME unchanged frame (the
    // browser's own buffer-swap), which made a pixel-diff version of this exact assertion flaky
    // regardless of whether the ticker was actually running — confirmed while writing this test.
    const runningMidFlight = await page.evaluate(() => (window as unknown as { __owTickerRunning?: () => boolean }).__owTickerRunning?.())
    expect(runningMidFlight, 'PixiJS ticker must be stopped while a chunked re-sim is still in flight').toBe(false)

    // Let the last (owning) seek finish its own chunked walk and resume real playback.
    await expect(page.locator('.seeking-note')).not.toBeVisible({ timeout: 15_000 })

    // Assertion 2: once the re-sim is done, rendering resumes — not stuck stopped on whatever frame
    // the final seek's re-sim left it at (the reported "完全卡住不动").
    const runningAfter = await page.evaluate(() => (window as unknown as { __owTickerRunning?: () => boolean }).__owTickerRunning?.())
    expect(runningAfter, 'PixiJS ticker must resume once the seeks finish, not stay stopped').toBe(true)

    // Assertion 3: the playfield is genuinely animating again a few seconds later — a real-world,
    // user-visible corroboration of assertion 2 (kept as a screenshot diff here because it spans a
    // full second of real autoplay motion, which dwarfs any buffer-swap noise).
    await page.waitForTimeout(1500)
    const doneShot1 = await page.locator('.stage-host canvas').screenshot()
    await page.waitForTimeout(1000)
    const doneShot2 = await page.locator('.stage-host canvas').screenshot()
    expect(Buffer.compare(doneShot1, doneShot2), 'canvas should resume animating once the seeks finish, not stay frozen').not.toBe(0)

    // Assertion 4: none of the above threw or logged a console error — the reported
    // "Geometry.setResource ... reading '0'" / "Filter/updateRenderable ... null" failure mode.
    expect(errors, `expected no console/page errors, got:\n${errors.join('\n')}`).toEqual([])
  })
})
