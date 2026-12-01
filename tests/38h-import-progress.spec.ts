// 38h 号票：导入进度通知照官方——进度按已完成计、完成通知可点。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   - 计数：`RealmArchiveModelImporter.cs:108-140`（开始 0；`Import` 返回之后才 `current++`）；完成通知可点：`:181-189` → `PresentImport`；
//   - 点完成通知：`OsuGame.cs:1072` → `PresentBeatmap`（`:704-772`，经 `PerformFromScreen` 退到选歌页或主菜单）；
//
// 每条用例都从真实入口出发：选歌页的 `.osz` 文件输入（`osz-file-input`）；通知读 DOM（`notification-item` 的 `data-kind` / `data-state`、进度条的 `aria-valuenow`、图标的 `data-icon`）。
// 「撑住」导入靠 IndexedDB 事务排队（`tests/helpers/toast38b.ts`：`holdLibraryMeta` 撑第一个文件，`holdLibraryMetaAtRead` 撑第 k 个），不改产品代码。
//
// 先红后绿：纯逻辑部分（计数时机、完成通知照发）的先红证据在单测接缝上
// （`src/storage/import.test.mts`、`importSummary.test.mts`、`src/shell/notifications.test.mts`、`presentBeatmap.test.mts`）；
// 本文件守的是接线：真实的 `handleFiles` 组合、托盘的 DOM、App 的屏幕路由。拔线对照记在每条用例的末尾注释里，由单测接缝上的拔线与本机构建副本核过，见交付报告。
import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import {
  awaitLibraryMetaHeld,
  buildImportOsz,
  cardBodyPoint,
  holdLibraryMetaAtRead,
  releaseLibraryMeta,
} from './helpers/toast38b'

const progressCards = (page: Page): Locator => page.locator('[data-testid="notification-item"][data-kind="progress"]')

/** 进度条读数（0-100 的整数）。进度条在 `role="progressbar"` 的轨道上，读 `aria-valuenow`。 */
async function barValue(card: Locator): Promise<number> {
  return Number(await card.getByRole('progressbar').getAttribute('aria-valuenow'))
}

/** 把「撑住」放行，吞掉没装钩子的情形。 */
async function release(page: Page): Promise<void> {
  await releaseLibraryMeta(page).catch(() => undefined)
}

test.describe('38h 进度按已完成计（官方 RealmArchiveModelImporter.cs:108-140）', () => {

  test('三个文件：撑在第 2 个文件之前时进度是 1/3（第 1 个已处理完），放行后依次到 3/3 并完成', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await holdLibraryMetaAtRead(page, 2)
    try {
      await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_201, '38h N3 one'), buildImportOsz(838_202, '38h N3 two'), buildImportOsz(838_203, '38h N3 three')])
      const card = progressCards(page)
      await expect(card.locator('.message')).toHaveText('正在导入谱面：已完成 1/3', { timeout: 15_000 })
      expect(await barValue(card), '1/3 取整 33').toBe(33)
      await awaitLibraryMetaHeld(page)
    } finally {
      await release(page)
    }
    const done = progressCards(page).filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    await expect(page.getByTestId('beatmap-set'), '三个都进了库').toHaveCount(3)
    expect(errors).toEqual([])
  })
})

test.describe('38h 完成通知可点（官方 RealmArchiveModelImporter.cs:181-189 → OsuGame.cs:1072 PresentBeatmap）', () => {
  /** 先导入一个，让它成为选中项；再一次导入两个新的（P、Q），等完成卡出现。 */
  async function importThenPending(page: Page): Promise<Locator> {
    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_300, '38h Existing')])
    await expect(progressCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    await expect(page.getByTestId('selected-title')).toHaveText('38h Existing')
    await page.getByTestId('notification-dismiss').first().click()
    await expect(page.getByTestId('notification-item')).toHaveCount(0)

    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_301, '38h Present P'), buildImportOsz(838_302, '38h Present Q')])
    const done = progressCards(page).filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    await expect(done).toHaveAttribute('data-state', 'done')
    // 导入完成之后选中不变（官方只在玩家点了完成通知时才跳到导入的谱面，`:181-189`；`reacquireSelectionAfterImport` 按原选中项认领）。
    await expect(page.getByTestId('selected-title')).toHaveText('38h Existing')
    return done
  }

  test('在选歌页点完成卡：选中导入的第一张谱面集（P，不是 Q），卡关掉', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const done = await importThenPending(page)
    const p = await cardBodyPoint(done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('selected-title'), '选中跳到导入的第一张').toHaveText('38h Present P', { timeout: 5000 })
    await expect(done, '点了之后卡关掉（官方 `CompletionClickAction` 返回 true）').toHaveCount(0, { timeout: 3000 })
    expect(errors).toEqual([])
    // 拔线：去掉 `completeProgress` 的 `onActivate`（`presentActivation`）⇒ 点了只是把卡关掉，选中仍是「38h Existing」，这一条红。
  })
})
