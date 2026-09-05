// Regression guard for a real-machine repro found while visually verifying the bent-slider geometry
// fix (osu-slider-tick-fixes.spec.ts's neighbour, sliderTube.ts): AT-autoplaying a real slider-heavy
// osu!std map, then using the progress bar to seek even once, left EVERY slider unrenderable for the
// rest of the session -- "TypeError: Cannot read properties of null (reading '0')" thrown from deep
// inside Pixi's own GlMeshAdaptor/BindGroup machinery on every subsequent frame.
//
// Root cause (confirmed by monkeypatching BindGroup#destroy/Shader#destroy on a live page and
// capturing the call stack): Pixi's default mesh shader is a SINGLETON scoped to the whole
// WebGLRenderer (`playfield.app`, one per gameplay session -- see engine/PixiApp.ts), not to
// src/modes/osu/renderer.ts's OsuRenderer, which is torn down and rebuilt on every seek/retry
// (OsuRuleset.loadBeatmap() calls the outgoing renderer's dispose() before constructing a fresh one).
// Every default-shader Mesh render (every slider body -- none of ours set a custom shader) points
// that ONE shared shader's `resources.uTexture` at whichever mesh is currently drawing, which
// subscribes the shared BindGroup to that texture's own "change" event. Pixi's BindGroup reacts to a
// bound resource's "change" event by destroying ITSELF. dispose() used to call `tex.destroy(true)` on
// its own (private, per-instance-looking) baked slider colour-ramp textures -- but destroying the
// CanvasSource fires that "change" event straight through to the *shared* adaptor-level BindGroup,
// permanently nulling its `.resources` the instant this renderer happened to be the last one to have
// drawn a slider with it. Every renderer's dispose() does this, so one seek anywhere poisoned slider
// rendering for the rest of the tab's life. Fixed by no longer destroying ramp textures' underlying
// CanvasSource in dispose() (renderer.ts's own dispose() has the full writeup) -- they are tiny
// (128x1px) and bounded per seek/retry, a trivial trade against a session-ending crash.
//
// A second, independent crash surfaced by the same investigation and fixed alongside this one:
// "Cannot read properties of null (reading 'updateElement')" from MeshPipe.updateRenderable, on
// completely ordinary AT-autoplay with NO seeking at all -- Pixi's MeshPipe caches auto-batching
// state directly on the Mesh instance (`mesh._gpuData`), which survives this project's own
// removeChild()-then-later-addChild() slider-visual pooling and can hand back a stale batcher
// reference. Fixed by opting slider body meshes out of auto-batching (`geometry.batchMode =
// 'no-batch'` in configureSlider) -- see that assignment's own doc for the full chain.
import { test, expect, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const BPM = 150
const BEAT_MS = 60000 / BPM
const TRACK_MS = 20_000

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

/** A short osu!std map that is nothing BUT bent (bezier) sliders, one every two beats, so a slider
 *  body is on screen almost continuously -- the shared mesh shader's uTexture binding is on some
 *  slider's ramp texture essentially the whole time, which is exactly the state that has to survive
 *  a seek's renderer dispose()/rebuild. */
function buildSliderOsz(dir: string): string {
  const lines = [
    'osu file format v14', '',
    '[General]', 'AudioFilename: audio.wav', 'AudioLeadIn: 0', 'PreviewTime: -1', 'Countdown: 0',
    'SampleSet: Normal', 'StackLeniency: 0.7', 'Mode: 0', 'LetterboxInBreaks: 0', 'WidescreenStoryboard: 0', '',
    '[Editor]', 'DistanceSpacing: 1', 'BeatDivisor: 4', 'GridSize: 4', 'TimelineZoom: 1', '',
    '[Metadata]', 'Title:osu!web Slider Texture Poison Fixture', 'TitleUnicode:osu!web Slider Texture Poison Fixture',
    'Artist:osu!web project', 'ArtistUnicode:osu!web project', 'Creator:osu!web', 'Version:Sliders', 'Source:',
    'Tags:test fixture slider texture poison', 'BeatmapID:0', 'BeatmapSetID:-5', '',
    '[Difficulty]', 'HPDrainRate:1', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:9',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    '[Events]', '', '[TimingPoints]', `0,${BEAT_MS},4,1,0,100,1,0`, '', '[HitObjects]',
  ]
  let i = 0
  for (let t = 1000; t < TRACK_MS - 1000; t += Math.round(BEAT_MS * 2)) {
    const newCombo = i % 4 === 0 ? 4 : 0
    // A sharp bend, same shape family as the real-machine bent-slider repro (three control points
    // with a tight turn in the middle), alternating which side it bends toward.
    const x = 120 + (i % 3) * 80
    const y = 120 + ((i * 37) % 3) * 60
    const bend = i % 2 === 0 ? 1 : -1
    const x2 = x + 60
    const y2 = y + 40 * bend
    const x3 = x + 20
    const y3 = y + 90 * bend
    // pixelLength=420, not the earlier much-shorter attempt: Pixi's Mesh.batched getter
    // auto-batches any MeshGeometry with <=100 vertices (Mesh.js), and the crash this guards only
    // happens on the NON-batched draw path (MeshPipe.execute -> GlMeshAdaptor.execute) -- a short
    // slider's tube comfortably fits under that threshold and, being auto-batched instead, would
    // only exercise the *other* Pixi-mesh-pooling crash this file's header already covers (which
    // doesn't need this reproduction at all). Long enough here that buildTubeGeometry's own
    // cross-section count comfortably clears 100 vertices.
    lines.push(`${x},${y},${t},${2 | newCombo},0,B|${x2}:${y2}|${x3}:${y3},1,420`)
    i++
  }
  const zipped = zipSync({
    'slider.osu': new TextEncoder().encode(lines.join('\n') + '\n'),
    'audio.wav': synthBeatWav(TRACK_MS),
  })
  const path = join(dir, 'slider-texture-poison-fixture.osz')
  writeFileSync(path, zipped)
  return path
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`) })
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.stack ?? err.message}`))
  return errors
}

test.describe('gameplay slider rendering survives a seek (real-machine "跳转后滑条全黑/崩溃" report)', () => {
  test('seeking mid-play does not poison slider rendering for the rest of the session', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)

    const dir = mkdtempSync(join(tmpdir(), 'osu-web-test-slider-poison-'))
    const oszPath = buildSliderOsz(dir)

    await page.goto('/')
    await page.getByRole('button', { name: '展开菜单' }).click()
    await page.getByRole('button', { name: '开始游玩' }).click()
    await page.locator('input.file-input').setInputFiles(oszPath)
    const card = page.locator('.set-card', { hasText: 'Slider Texture Poison Fixture' })
    await expect(card).toBeVisible({ timeout: 20_000 })
    await card.locator('.set-header').click()

    await card.locator('.diff-row').first().hover()
    await page.getByRole('button', { name: /AT|自动播放/ }).first().click()
    await expect(page.locator('.stage-host canvas')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(2000) // clear the transition overlay's minimum dwell, let a slider or two draw

    const bar = page.locator('.progress-bar')
    const box = await bar.boundingBox()
    expect(box, 'progress bar should be interactive (canSeek) once autoplay is watching a replay').not.toBeNull()

    // Several seeks, like the real bug report ("多次使用进度条跳转") -- each one disposes and
    // rebuilds the OsuRenderer, i.e. each one is an independent chance to poison the shared shader.
    // Kept inside the first third of the (short, 20s) track deliberately: where they land doesn't
    // matter for the bug (any dispose()/rebuild is an equal chance to poison the shared shader), but
    // landing close to the end would let AT autoplay finish the map and dismiss the canvas for
    // .stage-host before the post-seek assertions below run, failing for an unrelated reason.
    for (const frac of [0.05, 0.15, 0.1, 0.25]) {
      const x = box!.x + box!.width * frac
      const y = box!.y + box!.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(700)
    }
    await page.waitForTimeout(1500)

    // The actual reported crash: the poisoned shared BindGroup threw on every subsequent slider
    // render, logged as an uncaught page error (not swallowed anywhere) -- checked before the
    // screenshot diff below because that failure throws a much less legible
    // "Element is not attached to the DOM" once the canvas itself stops rendering/gets torn down,
    // rather than pointing straight at the real page error.
    expect(errors, `expected no console/page errors after seeking, got:\n${errors.join('\n')}`).toEqual([])

    // The playfield must still be genuinely animating (a slider ball travelling, approach circles
    // shrinking) -- not stuck on whatever the poisoned shader last managed to draw.
    const canvas = page.locator('.stage-host canvas')
    const shot1 = await canvas.screenshot()
    await page.waitForTimeout(1000)
    const shot2 = await canvas.screenshot()
    expect(Buffer.compare(shot1, shot2), 'canvas should keep animating after several seeks, not freeze on the last renderable frame').not.toBe(0)
  })
})
