// 49o：Options 弹层的「清空本地成绩」与面板右键菜单的同名项清同一批成绩——该难度的全部本地成绩，不看排行榜的 Selected Mods 过滤。
//
// 官方（`pinned-b11b274d`）：`FooterButtonOptions.Popover.cs:71` Options 弹层的条目就是 `SongSelect.GetForwardActions(beatmap)`，与面板右键菜单同一个列表；
// `SoloSongSelect.cs:88` 该项推 `BeatmapClearScoresDialog(beatmap)`，`BeatmapClearScoresDialog.cs:19-27` 确认后 `ScoreManager.Delete(beatmapInfo)`（`ScoreManager.cs:183-190`）删该谱面全部成绩。
//
// 夹具：借 43v 的 Ash / Birch / Cedar，给 Ash-N 写两条 mod 组合不同的成绩（无 mod、HR），给 Ash-E 写一条。打开 Selected Mods、不选任何 mod ⇒ 排行榜只显示 mods 与当前选择相同（空）的那条
// （官方 `LeaderboardManager.cs:181-184`）。改动前：Options 入口取的是排行榜分区里显示的那条（无 mod），HR 那条清不掉。
//
// 拔线：`requestClearSelectedScores` 改回取排行榜列出的成绩（`listedScores`，按 Selected Mods 过滤过）⇒ 前两条用例确认框写「全部 1 条」、关掉过滤后排行榜仍剩 HR 那条，红；
//       `requestClearScores` 的过滤条件去掉 mode ⇒ 不影响本夹具（同一 md5 只有一个 mode），不在本 spec 的覆盖范围内。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { difficultyRow } from './helpers/songSelect43o'
import { settleLeaderboard } from './helpers/songSelect43r'
import { ASH, clickAtRest, dismissNotifications, ensureExpanded, holdConfirm, openPanelLibrary, seedScoresFor, selectAtRest, type SeedScore } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const NOW = Date.now()
const DAY = 24 * 60 * 60_000
const RANK_A = 3 // 43v 的 RANK.A

function score(id: string, totalScore: number, mods: string[]): SeedScore {
  return { id, totalScore, accuracy: 0.95, highestCombo: 100, rank: RANK_A, mods, playedAt: NOW - DAY }
}

const NORMAL_SCORES = [score('n-plain', 900_000, []), score('n-hr', 800_000, ['HR'])] as const
const EASY_SCORES = [score('e-plain', 500_000, [])] as const

const matchCount = (page: Page) => page.getByTestId('search-match-count')
const badge = (page: Page, version: string) => difficultyRow(page, version).getByTestId('row-local-rank')

/** 进选歌页、给 Ash-N（两条）与 Ash-E（一条）写成绩、刷新、选中 Ash-N、打开排行榜。返回时排行榜里是 Ash-N 的两条。 */
async function openRankingOfAshN(page: Page): Promise<void> {
  await openPanelLibrary(page)
  await seedScoresFor(page, 'Ash-N', NORMAL_SCORES)
  await seedScoresFor(page, 'Ash-E', EASY_SCORES)
  await reloadToSongSelect(page)
  await expect(matchCount(page)).toHaveText('6 个匹配', { timeout: 60_000 })
  await dismissNotifications(page)
  await ensureExpanded(page, ASH.title)
  await selectAtRest(page, 'Ash-N')
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(2, { timeout: 20_000 })
  await settleLeaderboard(page)
}

/** 打开 Selected Mods（没选任何 mod ⇒ 排行榜只剩 mods 为空的那条）。 */
async function turnFilterOn(page: Page): Promise<void> {
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('score-row'), '前提：Selected Mods 打开、没选 mod，排行榜只显示无 mod 那条').toHaveCount(1)
  await expect(page.getByTestId('score-total')).toHaveText(['900,000'])
  await settleLeaderboard(page)
}

async function turnFilterOff(page: Page): Promise<void> {
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'false')
  await settleLeaderboard(page)
}

test('Options 弹层「清空本地成绩」：Selected Mods 打开时也清该难度的全部成绩（两条都没了），不只是排行榜里显示的那条', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingOfAshN(page)
  await turnFilterOn(page)

  await page.getByTestId('footer-options').click()
  await page.getByTestId('options-clear-scores').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect.soft(page.getByTestId('confirm-dialog'), '确认框写的是这个难度的全部条数（官方 BeatmapClearScoresDialog 删谱面全部成绩）').toContainText('全部 2 条')
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

  await expect(page.getByTestId('score-row'), '过滤仍开着：无 mod 那条没了').toHaveCount(0)
  await turnFilterOff(page)
  await expect(page.getByTestId('score-row'), '关掉 Selected Mods 之后排行榜也是空的（HR 那条也被清了）').toHaveCount(0)
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await expect(badge(page, 'Ash-N'), '面板上的小牌也没了').toHaveCount(0)
  await expect(badge(page, 'Ash-E'), '别的难度不受影响').toHaveCount(1)
  expect(errors).toEqual([])
})

test('对照：同样的数据从面板右键菜单清空，结果相同（两条都没了）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingOfAshN(page)
  await turnFilterOn(page)

  await clickAtRest(page, difficultyRow(page, 'Ash-N').first().locator('.ss-row-title'), 'right')
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.getByTestId('context-menu-item-clear-scores').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toContainText('全部 2 条')
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

  await expect(page.getByTestId('score-row')).toHaveCount(0)
  await turnFilterOff(page)
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await expect(badge(page, 'Ash-E')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('Selected Mods 关着时 Options 入口照旧：确认框写全部 2 条、取消不动、按住确认清掉该难度全部成绩；别的难度的成绩不受影响；刷新后仍然没有', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingOfAshN(page)

  await page.getByTestId('footer-options').click()
  await page.getByTestId('options-clear-scores').click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('[Ash-N]')
  await expect(page.getByTestId('confirm-dialog')).toContainText('全部 2 条')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('score-row'), '取消不动').toHaveCount(2)

  await page.getByTestId('footer-options').click()
  await page.getByTestId('options-clear-scores').click()
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  await expect(badge(page, 'Ash-N')).toHaveCount(0)
  await expect(badge(page, 'Ash-E')).toHaveCount(1)

  await reloadToSongSelect(page)
  await expect(matchCount(page)).toHaveText('6 个匹配', { timeout: 60_000 })
  await ensureExpanded(page, ASH.title)
  await expect(badge(page, 'Ash-N')).toHaveCount(0)
  await expect(badge(page, 'Ash-E')).toHaveCount(1)
  expect(errors).toEqual([])
})
