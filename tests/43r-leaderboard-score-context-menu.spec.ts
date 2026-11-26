// 43r：排行榜成绩卡的右键菜单。官方 `BeatmapLeaderboardScore.cs:614-641`（`IHasContextMenu.ContextMenuItems`，`pinned-b11b274d`）：
//   套用这条成绩的 mods（`SelectedMods.Value = copyableMods`）、复制链接（要在线成绩，本站不做）、观看回放、导出（Q13 不做）、删除（推确认框）。
// 逐项做 / 不做的依据：`.scratch/rebuild/lane-reports-2026-10-01/43r-evidence/official-rules.md`。
//
// 本 spec 钉的是**用户看得到的结果**：菜单里有哪些项、「套用」之后 Mods 浮层里被选中的 chip 与页脚摘要、删除后列表与刷新后的列表、
// 取消确认后还在、观看回放仍可用（清空本地成绩走难度面板右键菜单，由 43v、49o 覆盖；30 号票起点卡片是进详情页，菜单里的「观看回放」仍直接进回放）。菜单内容规则与落点算法的纯函数在 `src/scores/scoreContextMenu.test.mts`、
// `src/shell/contextMenuLayout.test.mts`，不在这里重复。
//
// 夹具与入口：`tests/helpers/songSelect43r.ts`（ppy 自造的 MIT 谱面，成绩直接写进 IndexedDB）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { openRankingWithScores, selectAndOpenRanking, settleLeaderboard, type SeedScore } from './helpers/songSelect43r'
import { waitForConfirmDialogSettled } from './helpers/motion118'

test.use({ viewport: { width: 1280, height: 720 } })

const NOW = Date.now()
const DAY = 24 * 60 * 60_000

function score(id: string, totalScore: number, patch: Partial<SeedScore> = {}): SeedScore {
  return { id, totalScore, accuracy: 0.95, highestCombo: 300, rank: 3, mods: [], playedAt: NOW - DAY, ...patch }
}

/** 三条成绩，按分数 900,000 / 800,000 / 700,000 排列；中间那条带 HR + HD。 */
const THREE: SeedScore[] = [score('m-1', 900_000), score('m-2', 800_000, { mods: ['HR', 'HD'] }), score('m-3', 700_000)]

/** 监视 `getReplay`：每次从回放库按 id 取，就记一条。 */
async function watchReplayReads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = []
    ;(window as unknown as { __owReplayGets: string[] }).__owReplayGets = log
    const original = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'replays' && this.transaction.db.name === 'osu-web-scores-replays') log.push(String(args[0]))
      return original.apply(this, args)
    }
  })
}

async function replayReads(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __owReplayGets: string[] }).__owReplayGets)
}

async function totals(page: Page): Promise<string[]> {
  return page.getByTestId('score-total').allTextContents()
}

async function openMenuOn(page: Page, index: number): Promise<void> {
  await page.getByTestId('score-row').nth(index).click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
}

async function menuItemIds(page: Page): Promise<string[]> {
  return page.getByTestId('context-menu').locator('[role="menuitem"]').evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')!.replace('context-menu-item-', '')))
}

/** Mods 浮层里被选中的 chip 缩写（界面上的选中态：`aria-pressed`），读完关掉浮层。 */
async function selectedChips(page: Page): Promise<string[]> {
  await openSongSelectMods(page)
  const pressed = await page.locator('[data-testid^="mod-chip-"][aria-pressed="true"]').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('data-testid')!.replace('mod-chip-', '').toUpperCase()))
  await closeSongSelectMods(page)
  return pressed.sort()
}

/** 危险确认钮要按住（`ConfirmDialog` 的按住确认，官方 `HoldToConfirmContainer`）：按下 650 ms 再松开。 */
async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const box = await page.getByTestId('confirm-dialog-confirm').boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test('右键成绩卡出现菜单：有 mods 的卡是 套用 / 分隔线 / 观看回放 / 删除，没有 mods 的卡没有「套用」；没有 Copy link 与 Export', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)

  // 触发区域打 `data-has-context-menu`（43m-b 据此让右键绝对滚动让路）。
  await expect(page.getByTestId('score-slot').first()).toHaveAttribute('data-has-context-menu', '')

  await openMenuOn(page, 1) // HR + HD
  expect(await menuItemIds(page)).toEqual(['use-mods', 'watch-replay', 'delete'])
  await expect(page.getByTestId('context-menu').locator('[role="separator"]')).toHaveCount(1)
  await expect(page.getByTestId('context-menu-item-use-mods')).toHaveText('套用这些 mods')
  await expect(page.getByTestId('context-menu-item-watch-replay')).toHaveText('观看回放')
  await expect(page.getByTestId('context-menu-item-delete')).toHaveText('删除')
  await expect(page.getByTestId('context-menu-item-use-mods')).toHaveAttribute('data-tone', 'highlighted')
  await expect(page.getByTestId('context-menu-item-delete')).toHaveAttribute('data-tone', 'destructive')
  const text = (await page.getByTestId('context-menu').textContent()) ?? ''
  expect(text).not.toMatch(/复制链接|Copy link|导出|Export/i)

  // 官方 :623 `copyableMods.Length > 0` 才出「套用」。分隔线跟着它走（:631）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  await openMenuOn(page, 0) // 无 mods
  expect(await menuItemIds(page)).toEqual(['watch-replay', 'delete'])
  await expect(page.getByTestId('context-menu').locator('[role="separator"]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('套用这些 mods：选歌页当前 mods 变成这条成绩的 mods（读 Mods 浮层的选中 chip 与页脚摘要），并替换原有选择', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)

  // 先自己选一个 DT：套用应当是「替换」（官方 `SelectedMods.Value = copyableMods`），不是追加。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await closeSongSelectMods(page)
  expect(await selectedChips(page)).toEqual(['DT'])

  await openMenuOn(page, 1) // HR + HD
  await page.getByTestId('context-menu-item-use-mods').click()
  await expect(page.getByTestId('context-menu')).toHaveCount(0)

  expect(await selectedChips(page)).toEqual(['HD', 'HR'])
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('HR HD')

  // 无 mods 的卡没有「套用」：当前选择不会被清掉。
  await openMenuOn(page, 0)
  await expect(page.getByTestId('context-menu-item-use-mods')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('HR HD')
  expect(errors).toEqual([])
})

test('删除单条成绩：确认框；取消后那条还在；按住确认后那条消失、其余仍在，刷新后仍然不在', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)
  expect(await totals(page)).toEqual(['900,000', '800,000', '700,000'])

  // 取消：确认框出现，列表不变，菜单已收起。
  await openMenuOn(page, 1)
  await page.getByTestId('context-menu-item-delete').click()
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  expect(await totals(page)).toEqual(['900,000', '800,000', '700,000'])

  // 点一下立即松开不删（按住确认，官方 `HoldToConfirmContainer`）；真正按住才删。
  await openMenuOn(page, 1)
  await page.getByTestId('context-menu-item-delete').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect.poll(() => totals(page)).toEqual(['900,000', '700,000'])
  await expect(page.getByTestId('score-row')).toHaveCount(2)

  // 刷新后仍然不在（落了库，不只是界面状态）。
  await reloadToSongSelect(page)
  await selectAndOpenRanking(page)
  await expect(page.getByTestId('score-row')).toHaveCount(2)
  await settleLeaderboard(page)
  expect(await totals(page)).toEqual(['900,000', '700,000'])
  expect(errors).toEqual([])
})

test('既有入口：菜单里的观看回放取被右键的那一条回放', async ({ page }) => {
  const errors = collectPageErrors(page)
  await watchReplayReads(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)

  // 菜单里的「观看回放」：取的是被右键的那一条（m-3），而不是别的。
  await openMenuOn(page, 2)
  await page.getByTestId('context-menu-item-watch-replay').click()
  await expect.poll(() => replayReads(page)).toEqual(['m-3'])
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('既有入口：点卡片本身打开那一条的成绩详情页（30 号票，官方 PresentScore），不经过菜单；回放从详情页的「回放」进', async ({ page }) => {
  const errors = collectPageErrors(page)
  await watchReplayReads(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)
  await page.getByTestId('score-row').nth(0).click()
  // 详情页：成绩由 m-1 的回放重新模拟（读的是 m-1 那一条），没有「重试」、没有游玩屏。
  await expect(page.getByTestId('results')).toBeVisible()
  await expect.poll(() => replayReads(page)).toEqual(['m-1'])
  await expect(page.getByTestId('results-retry')).toHaveCount(0)
  await expect(page.getByTestId('playfield-stage')).toHaveCount(0)
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  // 回放走详情页的「回放」按钮。
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  expect(errors).toEqual([])
})

test('菜单行为：左上角落在指针处、尺寸随选歌页单位；Esc 收起并把焦点还给卡片；点菜单外收起；菜单开着时方向键归菜单', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)
  await page.evaluate(() => {
    window.addEventListener(
      'contextmenu',
      (event) => ((window as unknown as { __owLastContextMenu: { x: number; y: number } }).__owLastContextMenu = { x: event.clientX, y: event.clientY }),
      true,
    )
  })

  const card = page.getByTestId('score-row').nth(1)
  await card.click({ button: 'right' })
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  const pointer = await page.evaluate(() => (window as unknown as { __owLastContextMenu: { x: number; y: number } }).__owLastContextMenu)
  await expect.poll(async () => (await menu.boundingBox())?.x).toBeCloseTo(pointer.x, 0)
  const rect = (await menu.boundingBox())!
  expect(rect.y).toBeCloseTo(pointer.y, 0)

  // 官方字号 17 个单位；单位取选歌页的 `--ss-u`（菜单挂在 body 下，读不到那个变量，靠 `unit` 传）。
  const u = await page.getByTestId('score-wedge').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
  const fontSize = await page.getByTestId('context-menu-item-delete').evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
  expect(u).toBeGreaterThan(0)
  expect(fontSize).toBeCloseTo(17 * u, 1)

  // 键盘归菜单：↓ 落到第一项（焦点在菜单上，不是选歌页的轮播）；Esc 收起，焦点回到那张卡。
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('context-menu-item-use-mods')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('context-menu-item-watch-replay')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(card).toBeFocused()
  await expect(page.getByTestId('song-select')).toBeVisible()

  // 点菜单外：收起，点击照常落到被点的东西上（这里点排行榜标签，不会有任何东西被吃掉）。
  await card.click({ button: 'right' })
  await expect(menu).toBeVisible()
  await page.getByTestId('ranking-tab').click()
  await expect(menu).toHaveCount(0)
  expect(errors).toEqual([])
})

test('落点越界：指针靠近视口右 / 下缘时菜单往回移，整个留在视口内，越界方向的菜单边沿贴齐视口', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWithScores(page, THREE)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settleLeaderboard(page)
  const viewport = page.viewportSize()!
  const menu = page.getByTestId('context-menu')

  // 事件坐标就是视口坐标，处理器只读 clientX / clientY：在视口右下角附近对第一张卡的槽派发一次 `contextmenu`。
  for (const [x, y] of [
    [viewport.width - 6, viewport.height - 6],
    [viewport.width - 6, Math.round(viewport.height / 2)],
    [Math.round(viewport.width / 3), viewport.height - 6],
  ] as const) {
    await page.getByTestId('score-slot').first().evaluate(
      (el, [cx, cy]) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 2 })),
      [x, y],
    )
    await expect(menu).toBeVisible()
    await expect.poll(async () => (await menu.boundingBox())?.width).toBeGreaterThan(0)
    // 等落点算完（量到尺寸之前菜单是 visibility: hidden，boundingBox 仍有值，所以等位置稳定）。
    await page.waitForTimeout(400)
    const box = (await menu.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5)
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5)
    // 官方算式：越界量 = 指针 + 菜单尺寸 − 视口，往回移越界量（≤ 菜单尺寸）⇒ 越界的方向恰好贴齐视口，不越界的方向左上角就在指针上。
    if (x + box.width > viewport.width) expect(box.x + box.width).toBeCloseTo(viewport.width, 0)
    else expect(box.x).toBeCloseTo(x, 0)
    if (y + box.height > viewport.height) expect(box.y + box.height).toBeCloseTo(viewport.height, 0)
    else expect(box.y).toBeCloseTo(y, 0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  expect(errors).toEqual([])
})
