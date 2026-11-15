// 47x：默认 Argon 外观下游玩排行榜的位置按玩法取（E2E）。合同：`.scratch/rebuild/issues/47x-taiko-leaderboard-position.md` 文末 Agent Brief。
// 官方（pinned-b11b274d）：
//   osu.Game.Rulesets.Taiko/Skinning/Argon/TaikoArgonSkinTransformer.cs:38-43  Anchor = Origin = BottomLeft、Position (36, −140)、Height 140
//   osu.Game/Skinning/ArgonSkin.cs:118-119                                     osu / catch：(36, 115)（TopLeft，高是组件缺省的 300）
//   osu.Game.Rulesets.Mania/Skinning/Argon/ManiaArgonSkinTransformer.cs:47-48 mania：(36, 115)
//   连击（taiko 也是 BottomLeft (36, −66)、Scale 1.3，`TaikoArgonSkinTransformer.cs:45-46`）在排行榜底边之下，两者不相交。
// 期望值按官方常量手算（一个官方单位 u = min(宽 / 1024, 高 / 768) 个屏幕像素），容差 1 u。osu 的位置由 `40-gameplay-leaderboard.spec.ts` 钉着。
//
// 运行：node tools/local/e2e.mjs c-play4 42943 --gpu tests/47x-taiko-leaderboard-position.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, type WatchFixture } from './helpers/watch27'
import { seedScores, type SeedScore } from './helpers/leaderboardSeed40'
import { reloadAndSelectFirst } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const DAY_MS = 24 * 60 * 60 * 1000

/** 三条历史 + 本局 = 4 行，内容高 4 × 38 + 3 × 2.5 = 159.5 > 140：taiko 的框里要滚动。 */
const HISTORY: SeedScore[] = [
  { id: 'hist-a', totalScore: 900_000, accuracy: 0.75, highestCombo: 120, playedAt: Date.now() - 3 * DAY_MS },
  { id: 'hist-b', totalScore: 700_000, accuracy: 0.5, highestCombo: 80, playedAt: Date.now() - 2 * DAY_MS },
  { id: 'hist-c', totalScore: 500_000, accuracy: 0.25, highestCombo: 40, playedAt: Date.now() - 4 * DAY_MS },
]

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

async function rectOf(page: Page, testid: string): Promise<Rect> {
  return page.getByTestId(testid).evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

async function start(page: Page, fixture: WatchFixture): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, fixture)
  await seedScores(page, HISTORY)
  await reloadAndSelectFirst(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  // HUD 入场动画（缩放 0.7 → 1）走完再量。
  await expect
    .poll(() => page.getByTestId('hud').evaluate((el) => getComputedStyle(el).transform === 'none' && Number(getComputedStyle(el).opacity) === 1), { timeout: 15_000 })
    .toBe(true)
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-row-count', '4')
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

test('taiko：排行榜在左下，左边 36、底边 = HUD 高 − 140、高 140（1280×720 与 1024×768）；与连击不相交；4 行在 140 的框里滚动', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await start(page, { mode: 'taiko', setId: 947001, label: '47x taiko', objectTimes: evenTimes(20_000, 2_000, 10), audioMs: 50_000 })

  for (const size of [
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(size)
    const u = Math.min(size.width / 1024, size.height / 768)
    const label = `${size.width}×${size.height}`
    await expect.poll(async () => Math.abs((await rectOf(page, 'gameplay-leaderboard')).height - 140 * u), { message: `${label} 排行榜高 140 u` }).toBeLessThan(u)
    const board = await rectOf(page, 'gameplay-leaderboard')
    expect(Math.abs(board.x - 36 * u), `${label} 左边 = 36 u（实测 ${board.x.toFixed(2)}）`).toBeLessThan(u)
    expect(Math.abs(board.y + board.height - (size.height - 140 * u)), `${label} 底边 = 高 − 140 u（实测 ${(board.y + board.height).toFixed(2)}）`).toBeLessThan(u)
    const combo = await rectOf(page, 'hud-combo-box')
    expect(intersects(board, combo), `${label} 排行榜 ${JSON.stringify(board)} 与连击 ${JSON.stringify(combo)} 不相交`).toBe(false)
  }

  // 4 行放不下 140：本局那一行（最后一名）滚到视口里，上沿渐隐、下沿到底不渐隐（`DrawableGameplayLeaderboard.cs:162-177`）。
  const viewport = page.locator('[data-testid="gameplay-leaderboard"] .gl-viewport')
  await expect(viewport).toHaveAttribute('data-fade-top', 'true')
  await expect(viewport).toHaveAttribute('data-fade-bottom', 'false')
  const board = await rectOf(page, 'gameplay-leaderboard')
  const tracked = await page.locator('[data-testid="gameplay-leaderboard-row"][data-tracked="true"]').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom }
  })
  expect(tracked.top >= board.y - 1 && tracked.bottom <= board.y + board.height + 1, `本局那一行在框里：${JSON.stringify(tracked)} / ${JSON.stringify(board)}`).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('mania：排行榜仍在左上 (36, 115)、高 300', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await start(page, { mode: 'mania', setId: 947002, label: '47x mania', objectTimes: evenTimes(20_000, 2_000, 10), audioMs: 50_000 })
  const vp = page.viewportSize()!
  const u = Math.min(vp.width / 1024, vp.height / 768)
  const board = await rectOf(page, 'gameplay-leaderboard')
  expect(Math.abs(board.x - 36 * u), `左边（实测 ${board.x.toFixed(2)}）`).toBeLessThan(u)
  expect(Math.abs(board.y - 115 * u), `上边（实测 ${board.y.toFixed(2)}）`).toBeLessThan(u)
  expect(Math.abs(board.height - 300 * u), `高（实测 ${board.height.toFixed(2)}）`).toBeLessThan(u)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
