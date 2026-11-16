// 127：判定色改用官方值的视觉取证（元件级截图，deviceScaleFactor 2）。不断言观感；PNG 写进 `OW_ARTIFACT_DIR/shots/<阶段>-<名字>.png`，由人（或有读图能力的模型）去看。
// 同一份 spec 在一次运行里依次跑 `before` 与 `after` 两个阶段：`before` 用 `!important` 把 `--judgement-*` 令牌盖回 127 之前的自选值（等价于旧构建：画布侧在渲染器创建时读令牌），`after` 原样读 app.css。
// 判定的产生：回放里按「物件时刻 + 偏移」按键，偏移落在不同的命中窗里，漏按的物件判 Miss；判定出现后暂停在 +120 ms 处截图。
// 覆盖：osu HUD 判定字与误差条、taiko HUD 判定字、mania HUD 判定字、结算页明细。catch 没有判定飘字（官方也没有），结算页明细里有它的判定色。

import { mkdirSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { openWatch, pressFrames, type FrameAction, type WatchFixture, type WatchMode } from './helpers/watch27'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(240_000)
test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 720 } })

const DIR = `${process.env.OW_ARTIFACT_DIR ?? '.tmp/c-judge-art'}/shots`
mkdirSync(DIR, { recursive: true })

/** 127 之前 app.css 里的自选值（`--judgement-ignore-miss` 当时是借 `--gray-500`）。 */
const OLD_TOKENS: Record<string, string> = {
  '--judgement-perfect': 'hsl(255 75% 82%)',
  '--judgement-great': 'hsl(255 75% 69%)',
  '--judgement-good': 'hsl(150 55% 62%)',
  '--judgement-ok': 'hsl(150 55% 42%)',
  '--judgement-meh': 'hsl(32 85% 58%)',
  '--judgement-miss': 'hsl(325 88% 58%)',
  '--judgement-combo-break': 'hsl(16 88% 50%)',
  '--judgement-ignore-miss': 'hsl(245 6% 46%)',
}

async function injectOldTokens(page: Page): Promise<void> {
  const css = `:root{${Object.entries(OLD_TOKENS)
    .map(([k, v]) => `${k}:${v} !important`)
    .join(';')}}`
  await page.addInitScript((text) => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = text
      document.head.append(style)
    })
  }, css)
}

const fixture = (mode: WatchMode, setId: number, label: string, times: readonly number[]): WatchFixture => ({ mode, setId, label, objectTimes: times, audioMs: 20000 })

/** 每个物件一个偏移（ms）；`null` = 不按（判 Miss）。mania 的列与物件下标轮转一致。 */
function framesFor(mode: WatchMode, times: readonly number[], offsets: ReadonlyArray<number | null>): FrameAction[] {
  const out: FrameAction[] = []
  times.forEach((t, i) => {
    const off = offsets[i]
    if (off === null || off === undefined) return
    if (mode === 'mania') {
      const col = i % 4
      out.push({ timeMs: t + off, action: { column: col, action: 'press', timeMs: t + off } })
      out.push({ timeMs: t + off + 50, action: { column: col, action: 'release', timeMs: t + off + 50 } })
    } else {
      out.push(...pressFrames(mode, [t + off]))
    }
  })
  return out.sort((a, b) => a.timeMs - b.timeMs)
}

async function pauseAfter(page: Page, ms: number): Promise<void> {
  await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, ms, { polling: 'raf', timeout: 60_000 })
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused')
}

async function resume(page: Page): Promise<void> {
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
}

async function stageBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.getByTestId('playfield-stage').boundingBox()
  expect(box).toBeTruthy()
  return box!
}

for (const PHASE of ['before', 'after'] as const) {
  const out = (name: string): string => `${DIR}/${PHASE}-${name}.png`
  test.describe(PHASE, () => {
    test.beforeEach(async ({ page }) => {
      if (PHASE === 'before') await injectOldTokens(page)
    })

  test('osu HUD：判定字 GREAT / OK / MEH / MISS 与误差条', async ({ page }) => {
    const times = [2000, 3500, 5000, 6500, 8000]
    // Great 窗 ±50、Ok ±100、Meh ±150（OD5）；第 4、5 个不按。
    const offsets = [0, 75, 125, null, null]
    await openWatch(page, fixture('osu', 812701, '127 shots osu', times), framesFor('osu', times, offsets))
    const names = ['great', 'ok', 'meh', 'miss']
    for (let i = 0; i < names.length; i++) {
      const judgedAt = times[i]! + (offsets[i] ?? 160)
      await pauseAfter(page, judgedAt + 120)
      const s = await stageBox(page)
      await page.screenshot({ path: out(`osu-${names[i]}`), clip: { x: s.x + s.width / 2 - 180, y: s.y + s.height / 2 - 110, width: 360, height: 220 } })
      if (i === 3) {
        for (const side of ['left', 'right'] as const) {
          const m = await page.getByTestId(`hud-hit-error-${side}`).boundingBox()
          if (m) await page.screenshot({ path: out(`osu-hit-error-${side}`), clip: { x: Math.max(m.x - 12, 0), y: m.y - 12, width: m.width + 24, height: m.height + 24 } })
        }
      }
      await resume(page)
    }
  })

  test('taiko HUD：判定字 GREAT / OK / MISS', async ({ page }) => {
    const times = [2000, 3500, 5000, 6500]
    const offsets = [0, 60, null, null]
    await openWatch(page, fixture('taiko', 812702, '127 shots taiko', times), framesFor('taiko', times, offsets))
    const names = ['great', 'ok', 'miss']
    for (let i = 0; i < names.length; i++) {
      const judgedAt = times[i]! + (offsets[i] ?? 110)
      await pauseAfter(page, judgedAt + 120)
      const s = await stageBox(page)
      await page.screenshot({ path: out(`taiko-${names[i]}`), clip: { x: s.x, y: s.y, width: s.width * 0.45, height: s.height * 0.6 } })
      await resume(page)
    }
  })

  test('mania HUD：判定字 PERFECT / GREAT / GOOD / OK / MEH / MISS', async ({ page }) => {
    const times = [2000, 3500, 5000, 6500, 8000, 9500, 11000]
    // OD5 的窗：Perfect ±22、Great ±49、Good ±82、Ok ±112、Meh ±136、Miss 173。
    const offsets = [0, 40, 70, 100, 125, null, null]
    await openWatch(page, fixture('mania', 812703, '127 shots mania', times), framesFor('mania', times, offsets))
    const names = ['perfect', 'great', 'good', 'ok', 'meh', 'miss']
    for (let i = 0; i < names.length; i++) {
      const judgedAt = times[i]! + (offsets[i] ?? 180)
      await pauseAfter(page, judgedAt + 120)
      const s = await stageBox(page)
      await page.screenshot({ path: out(`mania-${names[i]}`), clip: { x: s.x, y: s.y, width: s.width, height: s.height * 0.7 } })
      await resume(page)
    }
  })

  test('结算页明细：每一档判定小牌（含 tick、滑条尾）', async ({ page }) => {
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '127-results.osz', mimeType: 'application/octet-stream', buffer: buildOsz(950927) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await playSliderRound(page, 'tickMiss')
    await expect(page.getByTestId('results-breakdown')).toBeVisible()
    await page.waitForTimeout(3000)
    await page.getByTestId('results-breakdown').screenshot({ path: out('results-breakdown') })
  })
  })
}
