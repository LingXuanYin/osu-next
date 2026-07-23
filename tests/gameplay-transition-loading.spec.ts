// Regression guard for a real-machine bug report: "加载过渡画面过后还是会显示 加载中 这和加载过渡
// 画面的设计初衷完全相悖,也不符合官方实现。"
//
// Root cause (confirmed by reading the actual source): App.svelte's startGameplay() used to flip
// `transitionSessionReady` (the gate `enterGameplayFromTransition()` waits on, alongside the
// transition's own minimum-display timer) to true the instant it finished constructing the
// session's plain JS objects (ruleset/AudioClock/SamplePlayer) — well before GameplayScreen.svelte's
// own setup() (mounted only once the screen actually flipped to 'gameplay') had done any of the
// *real* slow work: canvas creation, audio decode, ruleset.loadBeatmap building the PIXI render
// tree, storyboard/video load. So the transition would exit, GameplayScreen would mount, and
// immediately show its own "加载中…" fallback while that real work ran — the loader's entire
// purpose (cover the load, never show a bare loading state) defeated by a readiness signal that
// meant "a JS object graph exists" rather than "this is actually playable now".
//
// Official reference (osu.Game/Screens/Play/PlayerLoader.cs): the real Player is fully constructed
// via LoadComponentAsync while the loader UI still covers the screen, and only pushed once
// CurrentPlayer.LoadState == LoadState.Ready (pushWhenLoaded()) — never on some cheaper, earlier
// proxy for "loading is in progress".
//
// The fix (src/App.svelte + src/ui/GameplayScreen.svelte): GameplayScreen now mounts underneath the
// still-visible GameplayTransition overlay the instant `session` exists, and its own onReady
// callback — fired only once its real setup() has actually finished — is what flips the gate; it
// separately holds off *starting* playback (`start` prop) until the screen has truly flipped away
// from 'transition'. This test proves the observable consequence: at no point between clicking a
// difficulty and gameplay actually being playable does the bare "加载中…" text ever appear.
import { test, expect, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'

function synthTone(durationMs: number): Uint8Array {
  const sampleRate = 22050
  const total = Math.round((durationMs / 1000) * sampleRate)
  const samples = new Int16Array(total)
  for (let i = 0; i < total; i++) samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 3000)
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

function buildSmallOsz(dir: string): string {
  const lines = [
    'osu file format v14', '',
    '[General]', 'AudioFilename: audio.wav', 'AudioLeadIn: 0', 'PreviewTime: -1', 'Countdown: 0',
    'SampleSet: Normal', 'StackLeniency: 0.7', 'Mode: 0', 'LetterboxInBreaks: 0', 'WidescreenStoryboard: 0', '',
    '[Metadata]', 'Title:osu!web Transition Loading Fixture', 'TitleUnicode:osu!web Transition Loading Fixture',
    'Artist:osu!web project', 'ArtistUnicode:osu!web project', 'Creator:osu!web', 'Version:Normal', 'Source:',
    'Tags:test fixture transition loading', 'BeatmapID:0', 'BeatmapSetID:-8', '',
    '[Difficulty]', 'HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:9',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    '[TimingPoints]', '0,500,4,1,0,100,1,0', '', '[HitObjects]',
  ]
  for (let t = 1000; t < 30_000; t += 600) {
    lines.push(`256,192,${t},1,0`)
  }
  const zipped = zipSync({
    'normal.osu': new TextEncoder().encode(lines.join('\n') + '\n'),
    'audio.wav': synthTone(30_000),
  })
  const path = join(dir, 'transition-loading-fixture.osz')
  writeFileSync(path, zipped)
  return path
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`) })
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.stack ?? err.message}`))
  return errors
}

test.describe('gameplay transition -> loading flash (real-machine "过渡画面结束后仍显示加载中" report)', () => {
  test('no bare "加载中" text ever appears once the select→gameplay transition has started', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)

    const dir = mkdtempSync(join(tmpdir(), 'osu-web-test-transition-'))
    const oszPath = buildSmallOsz(dir)

    await page.goto('/')
    await page.getByRole('button', { name: '展开菜单' }).click()
    await page.getByRole('button', { name: '开始游玩' }).click()
    await page.locator('input.file-input').setInputFiles(oszPath)
    const card = page.locator('.set-card', { hasText: 'Transition Loading Fixture' })
    await expect(card).toBeVisible({ timeout: 20_000 })
    await card.locator('.set-header').click()
    await card.locator('.diff-row').first().click()

    // We are now on the 'transition' screen (GameplayTransition.svelte's `.stage`). Skip its minimum
    // dwell immediately (clicking anywhere on the stage calls handleSkipClick) — this is the exact
    // moment the bug used to matter: `enterGameplayFromTransition()` used to be gated only on the
    // session's cheap JS-object construction (already done well before this click, since it starts
    // the instant the user picked a difficulty), so exiting the transition immediately handed off to
    // a not-yet-ready GameplayScreen and its own "加载中…" fallback.
    const stage = page.locator('.stage')
    await expect(stage).toBeVisible({ timeout: 10_000 })
    await stage.click({ position: { x: 5, y: 5 } })

    // Poll for the bare loading fallback text from right after the skip until gameplay is genuinely
    // playable (canvas visible) — this window is exactly where the reported bug showed up.
    let sawLoadingText = false
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const canvasVisible = await page.locator('.stage-host canvas').isVisible().catch(() => false)
      if (canvasVisible) break
      const bodyText = await page.locator('body').innerText()
      if (bodyText.includes('加载中')) {
        sawLoadingText = true
        break
      }
      await page.waitForTimeout(20)
    }

    expect(sawLoadingText, '"加载中…" should never appear after the select→gameplay transition has started skipping/finishing').toBe(false)

    // Gameplay must still genuinely become playable (the fix must not just hide the symptom by
    // getting stuck on the transition forever).
    await expect(page.locator('.stage-host canvas')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.progress-bar')).toBeVisible({ timeout: 5_000 })

    expect(errors, `expected no console/page errors, got:\n${errors.join('\n')}`).toEqual([])
  })
})
