// 138：排行榜成绩卡的右键菜单滚动时跟着目标走，不收起。
//
// 官方（`../ppy-osu-ref/osu-framework` @ pinned-framework-2026.629.0）：`ContextMenuContainer.OnMouseDown` 取右键点下去的目标（`:68-98`），
// 菜单每帧在 `UpdateAfterChildren` 里按「目标此刻的左上角 + 按下时的相对偏移」重新落点、再按溢出夹回屏幕；目标不在场就收起（`:107-131`）。滚轮不关菜单。
// 120 / B-12 已让轮播面板的菜单这样（`tests/120-songselect-ux.spec.ts`）；本 spec 钉排行榜成绩卡（`BeatmapLeaderboardScore` 同样是 `IHasContextMenu`）。
// 夹具与入口借 43r（`tests/helpers/songSelect43r.ts`）：写 14 条成绩，卡片列表超出一屏、能滚。
// 设了 `OW_ARTIFACT_DIR`（远端）时把读数写进 `138/`。
import { test, expect } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { openRankingWithScores, settleLeaderboard, type SeedScore } from './helpers/songSelect43r'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const NOW = Date.now()
const DAY = 24 * 60 * 60_000
const MANY: SeedScore[] = Array.from({ length: 14 }, (_, i) => ({
  id: `f-${String(i + 1).padStart(2, '0')}`,
  totalScore: 900_000 - i * 10_000,
  accuracy: 0.95,
  highestCombo: 300,
  rank: 3,
  mods: [],
  playedAt: NOW - DAY,
}))

const ART = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '138') : null
function artifact(name: string, data: unknown): void {
  test.info().annotations.push({ type: `138:${name}`, description: JSON.stringify(data).slice(0, 2000) })
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(join(ART, `${name}.json`), JSON.stringify(data, null, 1))
}

test('菜单开着时滚动排行榜：菜单留着，并跟着它的卡片移动（ContextMenuContainer.cs:107-131）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, MANY)
  await expect(page.getByTestId('score-row')).toHaveCount(14)
  await settleLeaderboard(page)

  const card = page.getByTestId('score-row').nth(1)
  await card.click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  await page.waitForTimeout(500)
  const before = { menu: (await menu.boundingBox())!, card: (await card.boundingBox())! }

  // 指针挪到列表下半部再滚（不压在菜单上，也不碰菜单外按下的关闭条件：只是移动、不按键）。
  const wedge = (await page.getByTestId('score-wedge').boundingBox())!
  await page.mouse.move(wedge.x + wedge.width / 2, wedge.y + wedge.height * 0.75)
  await page.mouse.wheel(0, 150)
  await page.waitForTimeout(800)

  await expect(menu, '滚轮之后菜单仍在').toBeVisible()
  const after = { menu: (await menu.boundingBox())!, card: (await card.boundingBox())! }
  artifact('menu-follow', { before, after })
  const cardDy = after.card.y - before.card.y
  expect(Math.abs(cardDy), '卡片确实被滚动了').toBeGreaterThan(10)
  expect(after.menu.y - before.menu.y, '菜单跟着卡片走').toBeCloseTo(cardDy, 0)
  expect(after.menu.x, '水平方向不动').toBeCloseTo(before.menu.x, 0)

  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  expect(errors).toEqual([])
})

test('滚得很远（卡片滚出视野）菜单也不收起：目标还在场，只是不在眼前', async ({ page }) => {
  await openRankingWithScores(page, MANY)
  await expect(page.getByTestId('score-row')).toHaveCount(14)
  await settleLeaderboard(page)
  await page.getByTestId('score-row').nth(0).click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  const wedge = (await page.getByTestId('score-wedge').boundingBox())!
  await page.mouse.move(wedge.x + wedge.width / 2, wedge.y + wedge.height * 0.75)
  await page.mouse.wheel(0, 2000)
  await page.waitForTimeout(600)
  await expect(menu, '卡还在场（只是滚出了视野），菜单跟着它，不收起').toBeVisible()
})
