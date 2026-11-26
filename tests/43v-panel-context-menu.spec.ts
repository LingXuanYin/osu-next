// 43v：轮播面板的右键菜单、「仅看这一集」、难度面板上的本地成绩等级。官方出处与逐项做 / 不做的规则表在
//   `src/screens/songSelectPanelMenu.ts`、`songSelectScope.ts`、`src/scores/localRank.ts` 的文件头；评级小牌的对比度在 `src/scores/rankBadgeContrast.test.mts`。
//
// 本 spec 钉的是**用户看得到的结果**：菜单里有哪些项、选了之后列表 / 选中项 / 确认框 / 面板上的小牌怎样变；「仅看这一集」进入后列表剩什么、提示条出现与否、
// 怎样退出（点提示条、返回钮、Esc、任何筛选条件变化）、退出后选中项回到哪里；小牌显示哪条成绩的评级、多大、在面板的哪个位置。
// 菜单内容规则、取数规则、对比度的纯函数在各自的 `.test.mts` 里，不在这里重复。
//
// 夹具与入口：`tests/helpers/songSelect43v.ts`（借 43m 的合成谱面：Ash 3 个难度 / Birch 2 个 / Cedar 1 个，成绩直接写进 IndexedDB）。
//
// 拔线对照（每条都写明拔哪一处、哪条断言红；其中只有「先红后绿」的单测接缝取得了先红，本文件的断言是 DOM 接线的端到端检查，没有先红）：
//   · 菜单项：去掉 `songSelectPanelMenu.ts` 里的 `hide` 条目 ⇒「隐藏」用例的条目列表红；把 `canHide` 恒为真 ⇒ 最后一个可见难度的列表里多出 `hide`，红。
//   · 触发：去掉 `.ss-set` / `.ss-row` 的 `oncontextmenu` ⇒ 所有 `openSetMenu` / `openRowMenu` 等不到 `context-menu`，红；去掉 `data-has-context-menu` ⇒ 第一条用例的属性断言红。
//   · 「仅看这一集」：去掉 `filteredRows` 里的 `criteria.scopedSetId` ⇒ 进入后行数仍是搜索的结果（1 行），不是 3 行，红；
//     去掉 `$effect.pre` 里的退出 ⇒「筛选条件变化」那条用例提示条还在，红；去掉 Esc 分支 ⇒ Esc 清掉搜索文字而提示条还在，红；
//     `enterScope` 去掉「已处于该状态则返回原值」⇒ 第二次点条带覆盖进入前的选中项，退出后选中 Birch-E 而不是 Birch-H，红。
//   · 小牌：去掉 `localRanks` 的 `localRankKey` 的模式部分 / 把「总分最高」改成「评级最高」⇒ Ash-N 显示 X 而不是 A，红；删去 `{#if localRank}` 里的渲染 ⇒ 全部小牌断言红。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { frames, listScroll, official, openLibrary, pointerPoints, recordContextMenus, recommended, selectedVersion, settle, takeContextMenus } from './helpers/songSelect43m'
import { difficultyRow, setPanel } from './helpers/songSelect43o'
import { settleLeaderboard } from './helpers/songSelect43r'
import { closeMenu, contextMenuOf, menuItemIds, openRowMenu, openSetMenu, pick } from './helpers/panelMenu293'
import { ASH, BIRCH, CEDAR, clickAtRest, dismissNotifications, displayTitleOf, ensureExpanded, holdConfirm, openPanelLibrary, quiet, seedScoresFor, selectAtRest, type SeedScore } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
// 导入三份谱面、每次点击前等列表静止（`quiet`，约 0.4 s 一次），长一点的用例会超过默认的 30 s。
test.setTimeout(90_000)

const NOW = Date.now()
const DAY = 24 * 60 * 60_000
/** `ScoreRank`：F −1 / D 0 / C 1 / B 2 / A 3 / S 4 / SH 5 / X 6 / XH 7。 */
const RANK = { B: 2, A: 3, S: 4, X: 6 } as const

function score(id: string, totalScore: number, rank: number, patch: Partial<SeedScore> = {}): SeedScore {
  return { id, totalScore, accuracy: 0.95, highestCombo: 100, rank, mods: [], playedAt: NOW - DAY, ...patch }
}

const menuOf = contextMenuOf
const bannerOf = (page: Page) => page.getByTestId('scope-banner')
const matchCount = (page: Page) => page.getByTestId('search-match-count')
const ACTIVE = /\bactive\b/

// `menuItemIds` / `openSetMenu` / `openRowMenu` / `pick` / `closeMenu` 在 `tests/helpers/panelMenu293.ts`，各 spec 共用。

/** 点集合面板色块条进入「仅看这一集」。 */
async function enterScope(page: Page, title: string): Promise<void> {
  await clickAtRest(page, setPanel(page, title).first().getByTestId('set-spread'))
  await expect(bannerOf(page)).toBeVisible()
}

/** 先写成绩、刷新、等 Ash 展开（刷新后选中项被恢复）。 */
async function seedAndReload(page: Page, seeds: ReadonlyArray<readonly [string, readonly SeedScore[]]>): Promise<void> {
  for (const [version, scores] of seeds) await seedScoresFor(page, version, scores)
  await reloadToSongSelect(page)
  await expect(matchCount(page)).toHaveText('6 个匹配', { timeout: 60_000 })
  await dismissNotifications(page)
  await ensureExpanded(page, ASH.title)
}

// ---- 菜单 -----------------------------------------------------------------------------------------------

test('右键集合面板：收起的集合是 展开 / 分隔线 / 删除，展开的集合只有 删除；没有隐藏难度就没有「恢复所有隐藏」；展开 = 点这个面板', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(page.getByTestId('beatmap-set').first()).toHaveAttribute('data-has-context-menu', '')
  await expect(page.getByTestId('beatmap-row').first()).toHaveAttribute('data-has-context-menu', '')

  await expect(setPanel(page, BIRCH.title)).toHaveAttribute('aria-expanded', 'false')
  await openSetMenu(page, BIRCH.title)
  expect(await menuItemIds(page)).toEqual(['expand', 'delete'])
  await expect(menuOf(page).locator('[role="separator"]')).toHaveCount(1)
  await expect(page.getByTestId('context-menu-item-expand')).toHaveText('展开')
  await expect(page.getByTestId('context-menu-item-delete')).toHaveText('删除')
  await expect(page.getByTestId('context-menu-item-expand')).toHaveAttribute('data-tone', 'highlighted')
  await expect(page.getByTestId('context-menu-item-delete')).toHaveAttribute('data-tone', 'destructive')
  await closeMenu(page)

  // 已展开的集合没有「展开」，没有它也就没有分隔线。
  await expect(setPanel(page, ASH.title)).toHaveAttribute('aria-expanded', 'true')
  await openSetMenu(page, ASH.title)
  expect(await menuItemIds(page)).toEqual(['delete'])
  await expect(menuOf(page).locator('[role="separator"]')).toHaveCount(0)
  await closeMenu(page)

  // 展开 = 点面板：Birch 展开、选中它的推荐难度，Ash 收起。右键本身没有选中任何东西（上面两次右键之后选中项仍是 Ash-E）。
  await expect(selectedVersion(page)).toHaveText(await recommended(ASH))
  await openSetMenu(page, BIRCH.title)
  await pick(page, 'expand')
  await expect(setPanel(page, BIRCH.title)).toHaveAttribute('aria-expanded', 'true')
  await expect(setPanel(page, ASH.title)).toHaveAttribute('aria-expanded', 'false')
  await expect(selectedVersion(page)).toHaveText(await recommended(BIRCH))
  expect(errors).toEqual([])
})

test('集合菜单「删除」：推既有的确认框；取消后集合还在；按住确认后集合消失', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

  await openSetMenu(page, CEDAR.title)
  await pick(page, 'delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  await expect(matchCount(page)).toHaveText('6 个匹配')

  await openSetMenu(page, CEDAR.title)
  await pick(page, 'delete')
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await expect(setPanel(page, CEDAR.title)).toHaveCount(0)
  await expect(matchCount(page)).toHaveText('5 个匹配')
  expect(errors).toEqual([])
})

test('右键难度面板：开始游玩 / 分隔线 / 收藏 / 标记为已游玩 / 清空本地成绩 / 隐藏；标记之后菜单换成「标记为未游玩」、收藏之后换成「取消收藏」；右键不选中这一行', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(difficultyRow(page, 'Ash-E')).toHaveClass(ACTIVE)

  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])
  await expect(menuOf(page).locator('[role="separator"]')).toHaveCount(1)
  await expect(page.getByTestId('context-menu-item-play')).toHaveText('开始游玩')
  await expect(page.getByTestId('context-menu-item-favourite')).toHaveText('收藏')
  await expect(page.getByTestId('context-menu-item-favourite')).toHaveAttribute('data-tone', 'standard')
  await expect(page.getByTestId('context-menu-item-mark-played')).toHaveText('标记为已游玩')
  await expect(page.getByTestId('context-menu-item-clear-scores')).toHaveText('清空本地成绩')
  await expect(page.getByTestId('context-menu-item-hide')).toHaveText('隐藏')
  await expect(page.getByTestId('context-menu-item-play')).toHaveAttribute('data-tone', 'highlighted')
  await expect(page.getByTestId('context-menu-item-hide')).toHaveAttribute('data-tone', 'destructive')
  await expect(difficultyRow(page, 'Ash-N')).not.toHaveClass(ACTIVE)
  await pick(page, 'mark-played')
  await expect(difficultyRow(page, 'Ash-N')).not.toHaveClass(ACTIVE)

  // 标记之后重开：二选一的那项换成「标记为未游玩」（状态只从菜单读）。
  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-not-played', 'clear-scores', 'hide'])
  await expect(page.getByTestId('context-menu-item-mark-not-played')).toHaveText('标记为未游玩')
  await pick(page, 'mark-not-played')
  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])

  // 收藏（293）：点了之后重开换成「取消收藏」，位置与语气不变；再点回来。
  await pick(page, 'favourite')
  await expect(difficultyRow(page, 'Ash-N')).not.toHaveClass(ACTIVE)
  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'unfavourite', 'mark-played', 'clear-scores', 'hide'])
  await expect(page.getByTestId('context-menu-item-unfavourite')).toHaveText('取消收藏')
  await expect(page.getByTestId('context-menu-item-unfavourite')).toHaveAttribute('data-tone', 'standard')
  await pick(page, 'unfavourite')
  await openRowMenu(page, 'Ash-N')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores', 'hide'])
  await closeMenu(page)
  expect(errors).toEqual([])
})

test('难度菜单「开始游玩」：开局的是被右键的这一行，不是当前选中的那一行', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(difficultyRow(page, 'Ash-E')).toHaveClass(ACTIVE)
  await openRowMenu(page, 'Ash-H')
  await pick(page, 'play')
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
  expect(errors).toEqual([])
})

test('难度菜单「隐藏」与集合菜单「恢复所有隐藏」：隐藏后列表少一个；集合菜单出现恢复项，点它全部回来；最后一个可见难度没有「隐藏」', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await expect(matchCount(page)).toHaveText('6 个匹配')

  await openRowMenu(page, 'Ash-N')
  await pick(page, 'hide')
  await expect(matchCount(page)).toHaveText('5 个匹配')
  await expect(difficultyRow(page, 'Ash-N')).toHaveCount(0)

  await openSetMenu(page, ASH.title)
  expect(await menuItemIds(page)).toEqual(['restore-all-hidden', 'delete'])
  await expect(menuOf(page).locator('[role="separator"]')).toHaveCount(0)
  await expect(page.getByTestId('context-menu-item-restore-all-hidden')).toHaveText('恢复所有隐藏')
  await pick(page, 'restore-all-hidden')
  await expect(matchCount(page)).toHaveText('6 个匹配')
  await expect(difficultyRow(page, 'Ash-N')).toHaveCount(1)

  // 别的集合没有隐藏难度，它的菜单里没有恢复项。
  await openSetMenu(page, BIRCH.title)
  expect(await menuItemIds(page)).toEqual(['expand', 'delete'])
  await closeMenu(page)

  // Ash 只剩 Ash-E 可见时，Ash-E 的菜单没有「隐藏」（官方 `CanHide`）。
  await openRowMenu(page, 'Ash-N')
  await pick(page, 'hide')
  await openRowMenu(page, 'Ash-H')
  await pick(page, 'hide')
  await expect(matchCount(page)).toHaveText('4 个匹配')
  await openRowMenu(page, 'Ash-E')
  expect(await menuItemIds(page)).toEqual(['play', 'favourite', 'mark-played', 'clear-scores'])
  await closeMenu(page)

  // 两个都隐藏之后，集合菜单的「恢复所有隐藏」一次全部恢复（这是唯一的恢复入口，官方 `PanelBeatmapSet.cs:278-279`）。
  await openSetMenu(page, ASH.title)
  await pick(page, 'restore-all-hidden')
  await expect(matchCount(page)).toHaveText('6 个匹配')
  expect(errors).toEqual([])
})

// ---- 本地成绩等级 -----------------------------------------------------------------------------------------

test('面板上的本地成绩等级：取总分最高那条的评级（不是评级最高的），同分取最早，银色升级；没有成绩的难度没有小牌；可读名称；尺寸 32×16 单位、在图标与文字之间', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await seedAndReload(page, [
    ['Ash-N', [score('n1', 900_000, RANK.A), score('n2', 800_000, RANK.X)]], // 总分最高的是 A，不是评级最高的 X
    ['Ash-E', [score('e1', 500_000, RANK.B, { playedAt: NOW - 3 * DAY }), score('e2', 500_000, RANK.S, { playedAt: NOW - DAY })]], // 同分 ⇒ 最早的 B
    ['Ash-H', [score('h1', 400_000, RANK.S, { mods: ['HD'] })]], // S + HD ⇒ SH（银色）
  ])

  const badge = (version: string) => difficultyRow(page, version).getByTestId('row-local-rank')
  await expect(badge('Ash-N')).toHaveAttribute('data-rank', 'A')
  await expect(badge('Ash-E')).toHaveAttribute('data-rank', 'B')
  await expect(badge('Ash-H')).toHaveAttribute('data-rank', 'SH')
  await expect(badge('Ash-N').getByRole('img')).toHaveAttribute('aria-label', '评级 A')
  await expect(badge('Ash-E').getByRole('img')).toHaveAttribute('aria-label', '评级 B')
  await expect(badge('Ash-H').getByRole('img')).toHaveAttribute('aria-label', '评级 S（银色）')
  await expect(badge('Ash-N').locator('.drawable-rank-letter')).toHaveText('A')
  await expect(badge('Ash-H').locator('.drawable-rank-letter')).toHaveText('S')

  // 尺寸：官方 40 × 20、缩放 0.8 = 32 × 16 单位（`PanelBeatmap.cs:122-127`）；位置：图标之后、文字之前，垂直居中。
  const O = official(1280, 720)
  const row = difficultyRow(page, 'Ash-N').first()
  // 量版面之前等列表静止：刷新后点开 Ash 会有约 0.7 s 的居中滚动与面板位置阻尼（官方 `Carousel.cs:969,996-997`），下面四个盒子是分四次读的，
  // 行还在动时两次读数之间隔一帧就会错开（门禁修复 43v :226：远端「垂直居中」差 1.8–3.8 px，逐帧看小牌相对行的偏移始终是 −0.51 px）。
  await quiet(page)
  const rowBox = (await row.boundingBox())!
  const rank = (await badge('Ash-N').boundingBox())!
  const icon = (await row.locator('.ss-diff-icon').boundingBox())!
  const text = (await row.locator('.ss-row-text').boundingBox())!
  expect(Math.abs(rank.width - 32 * O.u), `宽 ${rank.width}，期望 ${32 * O.u}`).toBeLessThan(1)
  expect(Math.abs(rank.height - 16 * O.u), `高 ${rank.height}，期望 ${16 * O.u}`).toBeLessThan(1)
  expect(rank.x, '在图标右边').toBeGreaterThanOrEqual(icon.x + icon.width - 0.5)
  expect(rank.x + rank.width, '在文字左边').toBeLessThanOrEqual(text.x + 0.5)
  expect(Math.abs(rank.y + rank.height / 2 - (rowBox.y + rowBox.height / 2)), '垂直居中').toBeLessThan(1)

  // 没有成绩的集合里没有小牌。
  await clickAtRest(page, setPanel(page, BIRCH.title).first().getByTestId('set-title'))
  await expect(setPanel(page, BIRCH.title)).toHaveAttribute('aria-expanded', 'true')
  await expect(difficultyRow(page, 'Birch-E')).toHaveCount(1)
  await expect(page.getByTestId('row-local-rank')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('清空本地成绩：没有成绩的难度也列这一项；确认框里写着难度与条数；取消后小牌还在；按住确认后小牌消失、别的难度的还在；刷新后仍然没有', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await seedAndReload(page, [
    ['Ash-N', [score('n1', 900_000, RANK.A), score('n2', 800_000, RANK.X)]],
    ['Ash-E', [score('e1', 500_000, RANK.B)]],
  ])
  const badge = (version: string) => difficultyRow(page, version).getByTestId('row-local-rank')
  await expect(badge('Ash-N')).toHaveCount(1)
  await expect(badge('Ash-E')).toHaveCount(1)
  await expect(badge('Ash-H')).toHaveCount(0)

  // 没有成绩的难度：菜单里仍有，确认框写 0 条。
  await openRowMenu(page, 'Ash-H')
  expect(await menuItemIds(page)).toContain('clear-scores')
  await pick(page, 'clear-scores')
  await expect(page.getByTestId('confirm-dialog')).toContainText('[Ash-H]')
  await expect(page.getByTestId('confirm-dialog')).toContainText('全部 0 条')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

  // 有成绩：取消不动，按住确认才清；清的是这个难度的全部成绩（两条），别的难度不受影响。
  await openRowMenu(page, 'Ash-N')
  await pick(page, 'clear-scores')
  await expect(page.getByTestId('confirm-dialog')).toContainText('[Ash-N]')
  await expect(page.getByTestId('confirm-dialog')).toContainText('全部 2 条')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(badge('Ash-N')).toHaveCount(1)

  await openRowMenu(page, 'Ash-N')
  await pick(page, 'clear-scores')
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(badge('Ash-N')).toHaveCount(0)
  await expect(badge('Ash-E')).toHaveCount(1)

  await reloadToSongSelect(page)
  await expect(matchCount(page)).toHaveText('6 个匹配', { timeout: 60_000 })
  await ensureExpanded(page, ASH.title)
  await expect(badge('Ash-N')).toHaveCount(0)
  await expect(badge('Ash-E')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('排行榜里删掉最高的那条成绩，面板上的小牌实时换成剩下的最高分（不用刷新）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await seedAndReload(page, [['Ash-N', [score('n1', 900_000, RANK.A), score('n2', 800_000, RANK.X)]]])
  const badge = difficultyRow(page, 'Ash-N').getByTestId('row-local-rank')
  await expect(badge).toHaveAttribute('data-rank', 'A')

  await selectAtRest(page, 'Ash-N')
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(2)
  await settleLeaderboard(page)
  await page.getByTestId('score-row').first().click({ button: 'right' })
  await page.getByTestId('context-menu-item-delete').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('score-row')).toHaveCount(1)

  await expect(badge).toHaveAttribute('data-rank', 'X')
  await expect(badge.getByRole('img')).toHaveAttribute('aria-label', '评级 SS')
  expect(errors).toEqual([])
})

// ---- 仅看这一集 -------------------------------------------------------------------------------------------

test('仅看这一集（集合面板）：展开的集合上点色块条进入——搜索与隐藏之外的难度都不再套用搜索；提示条；Esc 退出并回到进入前的选中项，不清搜索文字', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  // 隐藏 Ash-H：「仅看这一集」只显示非隐藏的难度。
  await openRowMenu(page, 'Ash-H')
  await pick(page, 'hide')
  await expect(matchCount(page)).toHaveText('5 个匹配')
  // 搜索只留下 Ash-N：选中项被迫换到 Ash-N，列表只有 1 个难度行。
  await page.getByTestId('search-input').fill('Ash-N')
  await expect(difficultyRow(page, 'Ash-N')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await expect(selectedVersion(page)).toHaveText('Ash-N')
  await expect(bannerOf(page)).toHaveCount(0)

  await enterScope(page, ASH.title)
  await expect(bannerOf(page)).toContainText('暂时显示')
  await expect(bannerOf(page)).toContainText('的全部难度')
  await expect(page.getByTestId('scope-banner-title')).toHaveText(displayTitleOf(ASH))
  // 列表只有这一集；搜索文字不再套用（Ash-E 回来了），隐藏的 Ash-H 不在。
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(2)
  await expect(difficultyRow(page, 'Ash-E')).toHaveCount(1)
  await expect(difficultyRow(page, 'Ash-H')).toHaveCount(0)
  await expect(page.getByTestId('search-input')).toHaveValue('Ash-N')

  // 限定期间换选一个难度，退出后仍回到进入前的选中项（Ash-N）。
  await selectAtRest(page, 'Ash-E')
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await page.keyboard.press('Escape')
  await expect(bannerOf(page)).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await expect(selectedVersion(page)).toHaveText('Ash-N')
  await expect(difficultyRow(page, 'Ash-N')).toHaveClass(ACTIVE)
  await expect(page.getByTestId('search-input'), 'Esc 先退出限定，没有顺带清掉搜索文字').toHaveValue('Ash-N')
  expect(errors).toEqual([])
})

test('仅看这一集（入口与退出）：收起的集合上条带不可点；点提示条、点返回钮都退出并回到进入前的选中项；已处于该状态时再点条带不覆盖进入前的选中项', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  const strip = setPanel(page, BIRCH.title).first().getByTestId('set-spread')

  // 收起：条带是装饰（不可点、读屏隐藏、没有键盘入口），点它 = 点面板（展开），不进入。
  expect(await strip.evaluate((el) => el.tagName)).toBe('SPAN')
  await expect(strip).toHaveAttribute('aria-hidden', 'true')
  await expect(strip).not.toHaveClass(/is-actionable/)
  await expect(page.getByTestId('set-spread-key'), '键盘入口只有展开的 Ash 有一颗，收起的 Birch 没有').toHaveCount(1)
  await clickAtRest(page, strip)
  await expect(setPanel(page, BIRCH.title)).toHaveAttribute('aria-expanded', 'true')
  await expect(bannerOf(page)).toHaveCount(0)

  // 展开：条带可点。49p：面板自己是 `role="button"`，里面不放 `<button>`——条带仍是 span（鼠标路径），键盘 / 读屏入口是面板后面紧跟的 `set-spread-key` 按钮（名称不变）。
  // 先把选中项换成不是推荐难度的 Birch-H，再进入。
  await expect(strip).toHaveClass(/is-actionable/)
  expect(await strip.evaluate((el) => el.tagName)).toBe('SPAN')
  await expect(page.getByTestId('set-spread-key')).toHaveCount(1)
  await expect(page.getByTestId('set-spread-key')).toHaveAttribute('aria-label', '仅看这一集')
  await selectAtRest(page, 'Birch-H')
  await expect(selectedVersion(page)).toHaveText('Birch-H')
  await clickAtRest(page, strip)
  await expect(bannerOf(page)).toBeVisible()
  await expect(page.getByTestId('scope-banner-title')).toHaveText(displayTitleOf(BIRCH))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(2)

  // 已处于该状态：条带不再可点（键盘入口也撤掉）；换选 Birch-E 后再点它，进入前的选中项不被覆盖。
  expect(await strip.evaluate((el) => el.tagName)).toBe('SPAN')
  await expect(strip).not.toHaveClass(/is-actionable/)
  await expect(page.getByTestId('set-spread-key')).toHaveCount(0)
  await selectAtRest(page, 'Birch-E')
  await clickAtRest(page, strip)
  await expect(bannerOf(page)).toHaveCount(1)

  // 点提示条退出 ⇒ 选中项回到进入前的 Birch-H，列表回到全部三个集合。
  await clickAtRest(page, bannerOf(page))
  await expect(bannerOf(page)).toHaveCount(0)
  await expect(selectedVersion(page)).toHaveText('Birch-H')
  await expect(difficultyRow(page, 'Birch-H')).toHaveClass(ACTIVE)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

  // 返回钮同样退出。
  await clickAtRest(page, strip)
  await expect(bannerOf(page)).toBeVisible()
  await page.getByTestId('scope-banner-back').click()
  await expect(bannerOf(page)).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('仅看这一集：搜索、排序方向、排序方式、星级下限、分组方式——任何一个变了就退出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  const lower = page.getByTestId('star-range-lower')

  async function scopedThen(name: string, change: () => Promise<unknown>): Promise<void> {
    await ensureExpanded(page, ASH.title)
    await enterScope(page, ASH.title)
    await change()
    await expect(bannerOf(page), `${name}之后退出限定`).toHaveCount(0)
  }

  await scopedThen('搜索文字', () => page.getByTestId('search-input').fill('Ash'))
  await scopedThen('排序方向', () => page.getByTestId('sort-direction').click())
  await scopedThen('排序方式', () => selectOption(page.getByTestId('sort-select'), 'artist'))
  await scopedThen('星级下限', async () => {
    await lower.focus()
    await page.keyboard.press('ArrowRight')
  })
  await scopedThen('分组方式', () => selectOption(page.getByTestId('group-select'), 'artist'))
  expect(errors).toEqual([])
})

test('仅看这一集（单独成行的难度面板）：「按星级」排序下只有选中的那一行的色块条可点；进入后只剩这一集的难度、条带不再显示；点提示条退出并回到选中项', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await selectOption(page.getByTestId('sort-select'), 'difficulty')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(6)
  await expect(difficultyRow(page, 'Ash-E')).toHaveClass(ACTIVE)

  // 条带：Ash 与 Birch 的 5 个难度各有一条（Cedar 只有一个难度，没有可比的），只有选中的那行是按钮。
  await expect(page.locator('button[data-testid="standalone-spread"]')).toHaveCount(1)
  await expect(difficultyRow(page, 'Ash-E').locator('button[data-testid="standalone-spread"]')).toHaveCount(1)
  await expect(page.locator('span[data-testid="standalone-spread"]')).toHaveCount(4)

  await clickAtRest(page, difficultyRow(page, 'Ash-E').locator('button[data-testid="standalone-spread"]'))
  await expect(bannerOf(page)).toBeVisible()
  await expect(page.getByTestId('scope-banner-title')).toHaveText(displayTitleOf(ASH))
  await expect(page.getByTestId('beatmap-row')).toHaveCount(3)
  await expect(page.getByTestId('standalone-spread')).toHaveCount(0)

  await selectAtRest(page, 'Ash-H')
  await expect(selectedVersion(page)).toHaveText('Ash-H')
  await clickAtRest(page, bannerOf(page))
  await expect(bannerOf(page)).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(6)
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await expect(difficultyRow(page, 'Ash-E')).toHaveClass(ACTIVE)
  expect(errors).toEqual([])
})

// ---- 右键绝对滚动让路 ---------------------------------------------------------------------------------------

test('右键按住拖动：从面板上按下不开始绝对滚动，松开在面板上时 43r 菜单打开（contextmenu 被接管）；从空白处按下照常绝对滚动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page) // 全部 16 个集合：列表够长，滚动才有读数
  const O = official(1280, 720)
  const pts = await pointerPoints(page, O.u)
  const box = (await page.getByTestId('beatmap-sets-box').boundingBox())! // 136：轮播盒（列表露在外面的那块）
  const farY = box.y + (3 * box.height) / 4
  await recordContextMenus(page)
  await settle(page)
  const before = (await listScroll(page)).scrollTop

  // 面板上按下 → 拖到列表 3/4 高度的另一个面板上松开：列表没动，松开处的面板菜单打开。
  await page.mouse.move(pts.list.x, pts.list.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(pts.list.x, farY, { steps: 5 })
  await frames(page, 3)
  expect((await listScroll(page)).scrollTop, '按下处是面板：不开始绝对滚动').toBeCloseTo(before, 0)
  await page.mouse.up({ button: 'right' })
  await frames(page, 3)
  expect((await takeContextMenus(page)).map((m) => m.defaultPrevented), 'contextmenu 被面板的菜单接管').toEqual([true])
  await expect(menuOf(page)).toBeVisible()
  await closeMenu(page)

  // 空白处（中列）按下：绝对滚动照常，列表跳到离选中项很远的地方。
  await page.mouse.move(pts.middle.x, farY)
  await page.mouse.down({ button: 'right' })
  await frames(page, 3)
  await settle(page)
  await page.mouse.up({ button: 'right' })
  await frames(page, 3)
  expect(Math.abs((await listScroll(page)).scrollTop - before), '空白处按下：绝对滚动').toBeGreaterThan(150)
  expect(errors).toEqual([])
})
