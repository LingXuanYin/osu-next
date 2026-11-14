// 56：成绩详情页的星级按成绩的 mods 现算（端到端）。
//
// 官方 `ExpandedPanelMiddleContent.cs:67-72`（pinned-b11b274d）：谱面在库，就按成绩的 ruleset 与 mods 向全局难度缓存要星级（同步等结果），算不出才用谱面信息里存的无 mod 星级。
// 此前本仓详情页只从全局星级缓存取，缓存里没有这组 mods 时带 mod 的成绩显示「—」；刷新页面之后缓存为空，所有带 mod 的历史成绩都是「—」。
//
// 运行：node tools/local/e2e.mjs c-res 42670 --gpu tests/56-score-detail-live-star-rating.spec.ts
//
// 期望值：`expectedDisplay`（Node 里用同一份难度计算器独立算的星级文字），再与选歌页对同一组 mods 显示的星级（`selected-star`）交叉对一遍。
// 拔线：详情页取星级的入口不现算（只查缓存）→ 详情页显示「—」，红。

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { DEFAULT_FIXTURE, expectedDisplay, loaderOsz, openLibraryWith, reloadAndSelectFirst, seedReplayScore, type LoaderFixture } from './helpers/loader16b'

test.setTimeout(120_000)

interface StarWatchWindow {
  __ow56StarTexts?: string[]
}

/** 记下详情页星级元素出现过的全部文字（含第一帧）：「第一帧就是终值」要看的是出现过的每一个值，不是最后一个。 */
async function watchResultsStars(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as StarWatchWindow
    w.__ow56StarTexts = []
    const scan = (): void => {
      const el = document.querySelector('[data-testid="results-stars"]')
      if (!el) return
      const text = (el.textContent ?? '').trim()
      const seen = w.__ow56StarTexts!
      if (seen[seen.length - 1] !== text) seen.push(text)
    }
    scan()
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
}

async function seenStarTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => [...((window as unknown as StarWatchWindow).__ow56StarTexts ?? [])])
}

async function openSeededScore(page: Page, fixture: LoaderFixture, mods: readonly string[]): Promise<void> {
  await openLibraryWith(page, loaderOsz(fixture))
  await seedReplayScore(page, mods)
  // 刷新：进程内的全局星级缓存清空，这是「刷新页面之后」的状态。
  await reloadAndSelectFirst(page)
  await watchResultsStars(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
}

test('刷新后打开带 DT 的历史成绩：详情页星级是 DT 下的星级（等于选歌页对 DT 显示的星级），第一帧就是它、不先显示「—」', async ({ page }) => {
  const errors = collectPageErrors(page)
  const fixture: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 956001 }
  const dt = await expectedDisplay(fixture, ['DT'])
  const unmodded = await expectedDisplay(fixture, [])
  expect(dt.stars, '前提：DT 的星级与无 mod 的不同，读到无 mod 值就说明没现算').not.toBe(unmodded.stars)

  await openSeededScore(page, fixture, ['DT'])
  await expect(page.getByTestId('results-stars')).toHaveText(dt.stars)
  expect(await seenStarTexts(page), '详情页从第一帧起就是终值，没有「—」，也没有无 mod 的星级').toEqual([dt.stars])

  // 与选歌页对同一组 mods 显示的星级交叉对一遍（选歌页的星级由 43i 的端到端对着官方 oracle 验过）。
  await page.getByTestId('results-back').click()
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await closeSongSelectMods(page)
  await expect(page.getByTestId('selected-star')).toContainText(dt.stars, { timeout: 20_000 })
  expect(errors).toEqual([])
})

test('无 mod 的历史成绩：详情页星级是无 mod 星级，第一帧就是它', async ({ page }) => {
  const errors = collectPageErrors(page)
  const fixture: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 956002 }
  const unmodded = await expectedDisplay(fixture, [])
  await openSeededScore(page, fixture, [])
  await expect(page.getByTestId('results-stars')).toHaveText(unmodded.stars)
  expect(await seenStarTexts(page)).toEqual([unmodded.stars])
  expect(errors).toEqual([])
})
