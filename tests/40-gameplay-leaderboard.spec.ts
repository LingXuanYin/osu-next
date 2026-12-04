// 40：游玩内实时排行榜（E2E）。真实入口：选歌页 → 开始；历史成绩是播种进成绩库的（形状同 `src/scores/scoreStore.ts`）。
//
// 运行：node tools/local/e2e.mjs 40 42129 --gpu --global-timeout <毫秒> tests/40-gameplay-leaderboard.spec.ts
//
// 覆盖：历史成绩按总分排好、本局排在最后；几何（位置 (36,115)、尺寸、行距、面板宽）；折叠 / 展开（开场与按住 Ctrl、暂停时展开，Tab 在暂停菜单露出时照样切换）。
// 官方出处表在 `src/screens/leaderboard/GameplayLeaderboard.svelte` 头注释。
// 几何的期望值是官方常量乘一个官方单位的屏幕像素（HUD 参考画布 1024 × 768 取短边）手算出来的，不 import 被测模块里的常量。
//
// 拔线照 CLAUDE.md「计划与流程」由先红后绿满足，不另建变异副本，见文件末尾。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { seekToTrackTime, waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, type WatchFixture } from './helpers/watch27'
import { seedScores, type SeedScore } from './helpers/leaderboardSeed40'
import { reloadAndSelectFirst } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const DAY_MS = 24 * 60 * 60 * 1000

/** 导入夹具、播种成绩、重载选歌页并选中、点「开始」，等游玩真的开始。 */
async function startLive(page: Page, fixture: WatchFixture, seeds: SeedScore[]): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, fixture)
  if (seeds.length > 0) await seedScores(page, seeds)
  await reloadAndSelectFirst(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

interface RowRead {
  id: string
  tracked: boolean
  position: number
  role: string
  extended: boolean
  top: number
  panelWidth: number
  name: string
  score: string
  accuracy: string
  combo: string
  bodyOpacity: number
}

/** 所有行，按屏幕上从上到下排好。 */
async function readRows(page: Page): Promise<RowRead[]> {
  return page.evaluate(() => {
    const text = (el: Element, id: string): string => el.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
    return [...document.querySelectorAll<HTMLElement>('[data-testid="gameplay-leaderboard-row"]')]
      .map((el) => ({
        id: el.dataset.rowId ?? '',
        tracked: el.dataset.tracked === 'true',
        position: Number(el.dataset.position),
        role: el.dataset.role ?? '',
        extended: el.dataset.extended === 'true',
        top: el.getBoundingClientRect().top,
        panelWidth: (el.querySelector('.gl-panel') as HTMLElement).offsetWidth,
        name: text(el, 'gameplay-leaderboard-name'),
        score: text(el, 'gameplay-leaderboard-score'),
        accuracy: text(el, 'gameplay-leaderboard-accuracy'),
        combo: text(el, 'gameplay-leaderboard-combo'),
        bodyOpacity: Number(getComputedStyle(el.querySelector('.gl-body') as Element).opacity),
      }))
      .sort((a, b) => a.top - b.top)
  })
}

/** 一个官方单位的屏幕像素：HUD 参考画布 1024 × 768 取短边。 */
async function hudUnit(page: Page): Promise<number> {
  return page.evaluate(() => Math.min(window.innerWidth / 1024, window.innerHeight / 768))
}

/** 展开 / 折叠的过渡（500 ms）走完之后再读几何。 */
async function expectExpanded(page: Page, expanded: boolean): Promise<void> {
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-expanded', String(expanded))
}

// 57：首个物件 20000 ⇒ 开场时刻 18000，之前是 break（排行榜展开）；「游玩中折叠」要先 seek 进 18000 之后。物件每 2 s 一个铺到 42000（一直是 playing，不会在读数中途打完变回 break）。
const FIXTURE_LIVE: WatchFixture = { mode: 'osu', setId: 940001, label: '40 live', objectTimes: evenTimes(20_000, 2_000, 12), audioMs: 60_000 }

const HISTORY: SeedScore[] = [
  { id: 'hist-b', totalScore: 700_000, accuracy: 0.5, highestCombo: 80, playedAt: Date.now() - 2 * DAY_MS },
  { id: 'hist-a', totalScore: 900_000, accuracy: 0.75, highestCombo: 120, playedAt: Date.now() - 3 * DAY_MS },
  { id: 'hist-c', totalScore: 500_000, accuracy: 0.25, highestCombo: 40, playedAt: Date.now() - 4 * DAY_MS },
]

test('历史成绩按总分排好，本局排在最后；几何照官方；游玩中折叠，按住 Ctrl / 暂停时展开', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive(page, FIXTURE_LIVE, HISTORY)

  const board = page.getByTestId('gameplay-leaderboard')
  await expect(board).toBeVisible()
  await expect(board).toHaveAttribute('data-row-count', '4')
  // 57：开场时刻（20000 − 2000）之前是 break，排行榜展开（`DrawableGameplayLeaderboard.cs:119`）；走进判定区间（下面 seek 到 19000）才折叠。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await expectExpanded(page, true)
  const rows = await readRows(page)
  expect(rows.map((r) => r.id)).toEqual(['hist-a', 'hist-b', 'hist-c', 'tracked'])
  expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4])
  expect(rows.map((r) => r.score)).toEqual(['900,000', '700,000', '500,000', '0'])
  expect(rows.map((r) => r.accuracy)).toEqual(['75.00%', '50.00%', '25.00%', '100.00%'])
  expect(rows.map((r) => r.combo)).toEqual(['120x', '80x', '40x', '0x'])
  expect(rows.map((r) => r.name)).toEqual(['3 天前', '2 天前', '4 天前', '你'])
  // 角色与加宽：第 1 名取第一名的颜色并加宽；本局（第 4 名）取本局的颜色并加宽；其余默认、不加宽。
  expect(rows.map((r) => r.role)).toEqual(['first', 'default', 'default', 'tracked'])
  expect(rows.map((r) => r.extended)).toEqual([true, false, false, true])

  // 几何：整块在 (36, 115)、277.6 × 300；行距 38 + 2.5；游玩中折叠，面板宽 = 左层 + 19（加宽 77 + 19 = 96，不加宽 57 + 19 = 76）。
  const u = await hudUnit(page)
  const box = (await board.boundingBox())!
  expect(box.x).toBeCloseTo(36 * u, 0)
  expect(box.y).toBeCloseTo(115 * u, 0)
  expect(box.width).toBeCloseTo(277.6 * u, 0)
  expect(box.height).toBeCloseTo(300 * u, 0)
  rows.forEach((row, i) => expect(row.top).toBeCloseTo(115 * u + i * 40.5 * u, 0))
  // `offsetWidth` 取整，容差 1 px。
  const widthsMatch = (actual: number[], expectedUnits: number[]): boolean => actual.every((w, i) => Math.abs(w - expectedUnits[i]! * u) <= 1)
  // 开场之前（break）是展开的：面板宽 = 左层 + 文字层（258.6 / 238.6）。
  // 用上面在 break 里读到的那一次（`rows`）：break 按真实时间走，CI 慢时到这里音轨可能已经走出 break、开始折叠，再读就是在追一个过渡。
  expect(widthsMatch(rows.map((r) => r.panelWidth), [258.6, 238.6, 238.6, 258.6]), 'break 里展开时的面板宽').toBe(true)

  // 走进判定区间：折叠（500 ms 的过渡走完之后再读）。
  await seekToTrackTime(page, 19_000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await expectExpanded(page, false)
  await expect.poll(async () => widthsMatch((await readRows(page)).map((r) => r.panelWidth), [96, 76, 76, 96]), { timeout: 4000, message: '折叠时的面板宽' }).toBe(true)
  await expect.poll(async () => (await readRows(page)).every((r) => r.bodyOpacity === 0), { timeout: 4000, message: '折叠时文字淡出' }).toBe(true)

  // 按住 Ctrl（`HoldForHUD`）：展开；松开：折叠。
  await page.keyboard.down('Control')
  await expectExpanded(page, true)
  await expect.poll(async () => widthsMatch((await readRows(page)).map((r) => r.panelWidth), [258.6, 238.6, 238.6, 258.6]), { timeout: 4000 }).toBe(true)
  expect((await readRows(page)).every((r) => r.bodyOpacity > 0.99)).toBe(true)
  await page.keyboard.up('Control')
  await expectExpanded(page, false)

  // 暂停（不在 Playing 态）：展开。106：暂停菜单露出时 Tab 照样切换排行榜（官方 `HUDOverlay.OnPressed` 不看暂停层，`HUDOverlay.cs:389-424`；
  // `GameplayMenuOverlay.OnPressed` 只吃上 / 下 / 确认 / 返回，`GameplayMenuOverlay.cs:209-231`）；之前断言「不切换」是 40 号票的本仓做法，没有官方依据。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expectExpanded(page, true)
  await page.keyboard.press('Tab')
  await expect(board).toHaveAttribute('data-visible', 'false')
  await page.keyboard.press('Tab')
  await expect(board).toHaveAttribute('data-visible', 'true')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// 拔线（先红后绿，不另建变异副本）：
//   · 单测接缝上的先红在 `src/screens/leaderboard/*.test.mts`、`src/scores/gameplayLeaderboardHistory.test.mts`、`src/settings/settingsSearch.test.mts`（模块 / 条目不存在时红，写完转绿）。
//   · 本文件只有端到端才能证明的接线：`App.svelte` 开局读历史并交给 `Gameplay`（没有它，「历史成绩按总分排好」与「重试」两条用例读不到历史行）、
//     `Gameplay.svelte` 挂载组件与 Tab / Ctrl 接线（没有它，所有用例读不到 `gameplay-leaderboard`）、设置页开关。这些接线是在组件与单测都绿之后才接上的，
//     所以接线之前本文件整体是红的（`gameplay-leaderboard` 元素不存在）；返回报告里写明「未取得先红」的具体项。
