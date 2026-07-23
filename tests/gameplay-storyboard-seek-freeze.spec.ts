// Regression guard for a real-machine bug report: "带故事板、视频的谱面,自动演奏多次使用进度条
// 跳转后,整个网页卡住不动" — DISTINCT from (and more severe than) the already-fixed P0 (see
// gameplay-seek-stability.spec.ts): P0 was a PixiJS-canvas-specific render-state bug (playfield.app's
// own ticker getting stuck), fixed by pausing/resuming that ticker around a chunked replay re-sim.
// This report is about the WHOLE PAGE hanging specifically on storyboard/video beatmaps — a
// completely separate DOM/CSS-driven rendering path (src/storyboard/StoryboardRenderer.ts +
// src/ui/GameplayBackground.svelte), not PixiJS at all.
//
// Root cause (confirmed by reading the actual source, NOT the same as the bug's own "已知线索" guess
// about the video element / chunked-pump replay): StoryboardRenderer.update() is called once per
// rendered frame with the current AudioClock time, and evaluates every sprite's per-property command
// timeline (fade/scale/rotate/move/vectorScale/colour/additive/flipH/flipV) via a helper that used to
// rescan that timeline from index 0 on EVERY call — i.e. O(total commands with startTime <= t) per
// property per sprite per FRAME, unbounded and strictly growing the further into the track you are
// (whether you got there via normal forward playback or a seek). A real storyboard-heavy beatmap can
// have hundreds of thousands of total commands; near the end of a long track this made every single
// animation frame redo a huge linear scan, which — since GameplayBackground's storyboard `update()`
// runs synchronously in the exact same per-frame callstack as everything else on the page (it isn't a
// second thread/worker) — starves the browser's own rendering/input pump, reading as the whole page
// being frozen, not just a PixiJS-canvas symptom.
//
// The video element itself was independently checked and ruled out as a contributing factor:
// GameplayBackground's video currentTime is driven off `playbackTimeMs`, which GameplayScreen's
// seekReplayTo() only assigns ONCE per *completed* chunked re-sim (to the final target) — never once
// per intermediate chunk — so a rapid-fire seek burst does not, by itself, spam `video.currentTime`
// re-seeks. This fixture therefore stresses the storyboard path alone (the actual root cause); no
// video track is needed to reproduce the bug.
//
// Official reference for the correct, non-regressing design (osu-framework, read at $OW_REF_ROOT/osu-framework,
// HEAD a88a540): osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs's
// `UpdateTransforms` (lines ~63-214) keeps a per-target-member cursor
// (`lastAppliedTransformIndices`/`getLastAppliedIndex()`/`setLastAppliedIndex()`) so a normal forward
// frame only processes transforms added/activated since the last update — amortised O(new work),
// never O(everything that has ever happened before the current time) — and only resets that cursor
// wholesale (`resetLastAppliedCache()`) on an actual clock rewind
// (Transformable.cs:152 `rewinding = lastUpdateTransformsTime > time`). The fix in
// src/storyboard/StoryboardRenderer.ts ports exactly this: each sprite/property timeline now keeps a
// small `{ index, base }`/`{ index, value }` cursor, advanced forward across frames, reset to 0 only
// when StoryboardRenderer.update() detects the clock went backwards.
//
// This test proves the fix with a relative (self-normalising, machine-speed-independent) comparison
// rather than an absolute "N seconds" threshold: it measures how long 30 real animation frames take
// to fire (via requestAnimationFrame, which reflects genuine main-thread/page responsiveness, not an
// internal implementation hook) once EARLY in the track (almost no elapsed storyboard commands) vs
// once LATE in the track (essentially all of this fixture's ~34.5 MILLION expanded commands elapsed)
// after repeated progress-bar seeks — exactly the reported repro shape ("多次使用进度条跳转"). The
// storyboard uses `L` (loop) groups — collectLoopCommands (StoryboardRenderer.ts) expands a handful of
// literal source lines per sprite into tens of thousands of actual timed commands each, exactly how
// real elaborate storyboards (particle effects etc.) reach huge effective command counts from a
// modest source file — which keeps this fixture's *source* small/fast to generate, zip and parse while
// still reaching a scale where the pre-fix O(elapsed commands)-per-frame cost dominates real frame
// time. Calibrated empirically while writing this fix (see this batch's own report): at this exact
// fixture size, the pre-fix renderer showed a ~7x late/early frame-pacing ratio (~190ms/frame once
// deep in the track — a real, visible near-freeze) against the fixed renderer's ~1.0x (flat).
import { test, expect, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const TRACK_MS = 4 * 60_000
const OBJECT_STEP_MS = 800

// Minimal valid 1x1 transparent PNG (well-known fixture bytes) — every storyboard sprite below
// references this single shared file, so StoryboardRenderer.prepare() only ever resolves/decodes one
// real image; the whole point of this fixture is command-timeline *density*, not asset load cost.
const ONE_PX_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function synthTone(durationMs: number): Uint8Array {
  const sampleRate = 22050
  const total = Math.round((durationMs / 1000) * sampleRate)
  const samples = new Int16Array(total)
  for (let i = 0; i < total; i++) samples[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 3000)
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

/** One sprite's worth of source lines: a single `L` (loop) group starting at t=0, `LOOP_ITERATIONS`
 *  times, each iteration containing one F/S/R/M/V/C command (5ms long, relative to the loop) — i.e.
 *  8 populated timelines (M and V each drive two: x/y and vsx/vsy). `collectLoopCommands`
 *  (StoryboardRenderer.ts) expands this into `LOOP_ITERATIONS * 6` real timed Command objects spread
 *  evenly across `LOOP_ITERATIONS * LOOP_PERIOD_MS` ms — chosen below to span the whole track. */
const LOOP_PERIOD_MS = 5
function buildSpriteCommands(iterations: number): string[] {
  return [
    ` L,0,${iterations}`,
    `  F,0,0,${LOOP_PERIOD_MS},0,1`,
    `  S,0,0,${LOOP_PERIOD_MS},1,1.05`,
    `  R,0,0,${LOOP_PERIOD_MS},0,0.02`,
    `  M,0,0,${LOOP_PERIOD_MS},200,150,205,155`,
    `  V,0,0,${LOOP_PERIOD_MS},1,1,1.02,1.02`,
    `  C,0,0,${LOOP_PERIOD_MS},255,255,255,220,220,220`,
  ]
}

/** Builds an .osz with a sparse, valid osu!std hit-object timeline (autoplay-friendly, deliberately
 *  NOT the stress variable here) plus an embedded [Events] storyboard with `spriteCount` sprites, each
 *  a single loop-expanded command group (see buildSpriteCommands) spanning the whole `trackMs` —
 *  total *expanded* storyboard commands = spriteCount * 6 * iterations, where
 *  iterations = trackMs / LOOP_PERIOD_MS. */
function buildStoryboardStressOsz(dir: string, spriteCount: number, trackMs: number): string {
  const iterations = Math.floor(trackMs / LOOP_PERIOD_MS)
  const events = ['[Events]', '']
  for (let s = 0; s < spriteCount; s++) {
    events.push(`4,0,0,"sb.png",320,240`)
    events.push(...buildSpriteCommands(iterations))
  }
  const totalExpandedCommands = spriteCount * 6 * iterations
  const lines = [
    'osu file format v14', '',
    '[General]', 'AudioFilename: audio.wav', 'AudioLeadIn: 0', 'PreviewTime: -1', 'Countdown: 0',
    'SampleSet: Normal', 'StackLeniency: 0.7', 'Mode: 0', 'LetterboxInBreaks: 0', 'WidescreenStoryboard: 1', '',
    '[Editor]', 'DistanceSpacing: 1', 'BeatDivisor: 4', 'GridSize: 4', 'TimelineZoom: 1', '',
    '[Metadata]', 'Title:osu!web Storyboard Freeze Fixture', 'TitleUnicode:osu!web Storyboard Freeze Fixture',
    'Artist:osu!web project', 'ArtistUnicode:osu!web project', 'Creator:osu!web', 'Version:StoryboardStress', 'Source:',
    `Tags:test fixture storyboard freeze (${totalExpandedCommands} expanded commands)`, 'BeatmapID:0', 'BeatmapSetID:-5', '',
    '[Difficulty]', 'HPDrainRate:1', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:9',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    ...events, '',
    '[TimingPoints]', '0,500,4,1,0,100,1,0', '', '[HitObjects]',
  ]
  let comboIndex = 0
  for (let t = 2000; t < TRACK_MS - 2000; t += OBJECT_STEP_MS) {
    const newCombo = comboIndex % 4 === 0 ? 4 : 0
    const x = 80 + Math.round((360 * ((comboIndex * 37) % 100)) / 100)
    const y = 80 + Math.round((240 * ((comboIndex * 53) % 100)) / 100)
    lines.push(`${x},${y},${t},${1 | newCombo},0`)
    comboIndex++
  }
  const pngBytes = Uint8Array.from(Buffer.from(ONE_PX_PNG_BASE64, 'base64'))
  const zipped = zipSync({
    'stress.osu': new TextEncoder().encode(lines.join('\n') + '\n'),
    'audio.wav': synthTone(TRACK_MS),
    'sb.png': pngBytes,
  })
  const path = join(dir, 'storyboard-freeze-fixture.osz')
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

/** Wall-clock time for 30 real requestAnimationFrame callbacks to fire — a direct, implementation-
 *  agnostic proxy for "is the page's main thread actually keeping up", unlike a pixel/canvas diff
 *  (see gameplay-seek-stability.spec.ts's own note on why that's unreliable) and unlike an internal
 *  test-only hook: heavy synchronous work anywhere on the page (this bug: StoryboardRenderer.update())
 *  delays this exactly the way it would delay any other rAF-driven work, painting, or input handling. */
async function measureFramePacingMs(page: Page): Promise<number> {
  return await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const N = 30
        let n = 0
        const t0 = performance.now()
        function step(): void {
          n++
          if (n < N) requestAnimationFrame(step)
          else resolve(performance.now() - t0)
        }
        requestAnimationFrame(step)
      }),
  )
}

test.describe('gameplay storyboard seek freeze (real-machine "整个网页卡住不动" report)', () => {
  test('repeated progress-bar seeks into a command-dense storyboard do not blow up per-frame cost', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)

    const dir = mkdtempSync(join(tmpdir(), 'osu-web-test-sb-freeze-'))
    // 120 sprites, each a loop spanning the whole 4-minute track = 120 * 6 * 48,000 ≈ 34.5 million
    // expanded commands (see buildStoryboardStressOsz's doc) — dense enough that by ~90% through the
    // track nearly every one of them has already elapsed for every sprite (see file header for the
    // calibrated pre-fix/post-fix numbers at exactly this size).
    const oszPath = buildStoryboardStressOsz(dir, 120, TRACK_MS)
    const card = await importAndExpand(page, oszPath, 'Storyboard Freeze Fixture')

    await card.locator('.diff-row').first().hover()
    await page.getByRole('button', { name: /AT|自动播放/ }).first().click()
    // Generous timeout: parsing/preparing ~34.5M expanded storyboard commands (StoryboardRenderer's
    // constructor-time prepare()) legitimately takes several seconds — that one-time cost is NOT what
    // this test is about (see below; it's the PER-FRAME update() cost that must stay bounded).
    await expect(page.locator('.stage-host canvas')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1500) // let the opening approach-circle wave settle

    // EARLY measurement: almost no storyboard commands have elapsed yet.
    const earlyMs = await measureFramePacingMs(page)

    // Repeated progress-bar seeks (the exact reported repro shape — "多次使用进度条跳转"), ending
    // deep in the track so nearly all ~34.5 million expanded commands are behind the playhead.
    const bar = page.locator('.progress-bar')
    const box = await bar.boundingBox()
    expect(box, 'progress bar should be interactive (canSeek) once autoplay is watching a replay').not.toBeNull()

    const fracs = [0.2, 0.5, 0.35, 0.7, 0.55, 0.9]
    for (const frac of fracs) {
      const x = box!.x + box!.width * frac
      const y = box!.y + box!.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(120)
    }
    // Let the last seek's chunked re-sim fully finish and real playback resume.
    await expect(page.locator('.seeking-note')).not.toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(500) // settle a beat into steady playback at the late position

    // LATE measurement: same probe, now with ~90% of this fixture's storyboard commands elapsed.
    const lateMs = await measureFramePacingMs(page)

    console.log(`frame-pacing probe (30 rAF frames): early=${earlyMs.toFixed(1)}ms late=${lateMs.toFixed(1)}ms ratio=${(lateMs / earlyMs).toFixed(2)}x`)

    // The core assertion: per-frame cost must not blow up with elapsed-command count. Bound of 3x+300ms
    // sits comfortably between the fixed renderer's measured ~1.0x (flat — see file header) and the
    // pre-fix renderer's measured ~7x (~190ms/frame once deep in the track) at this exact fixture size
    // — this is the assertion that FAILS against the pre-fix StoryboardRenderer.ts and PASSES against
    // the fixed one (verified by running this same test against both; see this batch's report).
    expect(lateMs, 'late-track frame pacing should stay close to the early baseline, not blow up with elapsed storyboard command count').toBeLessThan(earlyMs * 3 + 300)
    // Sanity absolute cap: even allowing for CI noise, 30 real frames should never take multiple
    // seconds once the seek has settled — guards against a regression where BOTH early and late are
    // bad (which the relative check alone wouldn't catch).
    expect(lateMs, '30 real animation frames should not take multiple seconds once settled').toBeLessThan(2000)

    expect(errors, `expected no console/page errors, got:\n${errors.join('\n')}`).toEqual([])
  })
})
