// 48a：通关之后、等故事板尾声（尾声跳过按钮在场）这段窗口里的 Esc 与失焦。
// 合同：`.scratch/rebuild/issues/48a-outro-wait-esc-exit.md` 文末 Agent Brief。官方 `Player.cs`（pinned-b11b274d）：
//   - `checkScoreCompleted`：`HasPassed = true`（`:833`）、`ValidForResume = false`（`:837`），故事板还在放就只亮尾声按钮（`:839-847`）；
//   - Esc → `PerformExitWithConfirmation`（`:642-666`）：`pausingSupportedByCurrentState`（`:1054-1060`，要 `ValidForResume`）为假，不能暂停，
//     落到 `PerformExit` 的 `HasPassed` 分支立即结算（`:684-688`，`progressToResults(false)`，不带 1000 ms 延迟）；
//   - 失焦 → `updatePauseOnFocusLostState` 第一句返回（`:569`）：什么都不做，尾声放完照常结算。
// 实况与 Autoplay 观看一样。夹具同 37c 的尾声：一个 300 ms 的圆圈（实况不点，OD0 判 miss），故事板最晚事件 7000 ms。
// 运行：node tools/local/e2e.mjs c-play2 42662 --gpu tests/48a-outro-wait-exit.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { buildSolidColorPng } from './helpers/pngTools'

test.setTimeout(90_000)

/** 故事板最晚事件；尾声按钮从计分完成（≈700 ms）一直挂到这里。 */
const OUTRO_LATEST_MS = 7000

function outroOsz(title: string): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:48a
ArtistUnicode:48a
Creator:48a
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
Sprite,Foreground,Centre,"sb-fg.png",320,240
 F,0,0,${OUTRO_LATEST_MS},1,1

[HitObjects]
256,192,300,5,0,0:0:0:0:
`
  const uri = synthSoundDataUri({ durationMs: 12000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const audio = Uint8Array.from(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'))
  return Buffer.from(zipSync({ 'fixture.osu': new TextEncoder().encode(osuText), 'audio.wav': audio, 'sb-fg.png': Uint8Array.from(buildSolidColorPng(4, 4, [255, 0, 0, 255])) }))
}

async function importOsz(page: Page, title: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${title}.osz`, mimeType: 'application/octet-stream', buffer: outroOsz(title) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
}

async function start(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

interface StateLogEntry {
  state: string
  t: number
}

/** 记下 `data-play-state` 每一次变化与那一刻的谱面时间（同 37c）；游玩屏卸载后日志仍在 `window` 上。 */
async function logPlayStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owCurrentTrackTimeMs: () => number; __48aStates?: StateLogEntry[] }
    const log: StateLogEntry[] = []
    w.__48aStates = log
    const el = document.querySelector('[data-testid="gameplay"]')
    if (!el) return
    const push = (): void => {
      log.push({ state: el.getAttribute('data-play-state') ?? '', t: w.__owCurrentTrackTimeMs() })
    }
    push()
    new MutationObserver(push).observe(el, { attributes: true, attributeFilter: ['data-play-state'] })
  })
}

async function readStates(page: Page): Promise<StateLogEntry[]> {
  return page.evaluate(() => (window as unknown as { __48aStates?: StateLogEntry[] }).__48aStates ?? [])
}

/** 日志里出现过的状态，去掉 `finished`：进 `finished` 的同一拍 App 就换成结算页、游玩屏卸载，这一格常常来不及写进 DOM（37c 同样只断言没有 `resultsPending`）。 */
async function statesBeforeResults(page: Page): Promise<string[]> {
  return (await readStates(page)).map((s) => s.state).filter((s) => s !== 'finished')
}

/** 尾声按钮挂出（计分完成、故事板还在放），状态仍是 playing。 */
async function waitOutroWaiting(page: Page): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owSkipOutroOverlay?: () => { buttonState: string } | null }).__owSkipOutroOverlay?.()?.buttonState ?? null), {
      timeout: 10_000,
      message: '物件判完、故事板还在放时尾声按钮应挂出',
    })
    .toBe('visible')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
}

async function trackTime(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs())
}

test('实况等尾声时按 Esc：直接进结算页（不经 resultsPending），暂停菜单一次都没出现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importOsz(page, '48a Outro Esc')
  await start(page)
  await logPlayStates(page)
  await waitOutroWaiting(page)

  const tEsc = await trackTime(page)
  expect(tEsc, `按 Esc 时远早于故事板结束点 ${OUTRO_LATEST_MS}（结算页 3 s 内出现就不可能是等尾声放完）`).toBeLessThan(OUTRO_LATEST_MS - 3500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
  expect(await statesBeforeResults(page), '直接结算：不暂停（paused）、不排 1000 ms 延迟（resultsPending）').toEqual(['playing'])
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('实况等尾声时失焦、页面隐藏：不暂停，尾声放完照常进结算页（resultsPending 在故事板结束点之后）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importOsz(page, '48a Outro Blur')
  await start(page)
  await logPlayStates(page)
  await waitOutroWaiting(page)

  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const t0 = await trackTime(page)
  await expect.poll(() => trackTime(page), { message: '谱面时间照常在走（没有停钟）' }).toBeGreaterThan(t0 + 300)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 12_000 })
  expect(await statesBeforeResults(page), '一直在 playing，尾声放完才排结算').toEqual(['playing', 'resultsPending'])
  const pending = (await readStates(page)).find((s) => s.state === 'resultsPending')!
  expect(pending.t, '尾声放完才排结算').toBeGreaterThanOrEqual(OUTRO_LATEST_MS - 100)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('Autoplay 观看等尾声时按 Esc：进结算页，不是退回选歌页', async ({ page }) => {
  const errors = collectPageErrors(page)
  await importOsz(page, '48a Outro Watch')
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-at').click()
  await closeSongSelectMods(page)
  await start(page)
  await expect(page.getByTestId('watch-overlay'), '这是观看局').toHaveCount(1)
  await logPlayStates(page)
  await waitOutroWaiting(page)

  expect(await trackTime(page)).toBeLessThan(OUTRO_LATEST_MS - 3500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
  await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
  expect(await statesBeforeResults(page), '直接结算，不排 1000 ms 延迟').toEqual(['playing'])
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
