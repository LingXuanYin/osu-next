// 43v：轮播面板的右键菜单——难度菜单「开始游玩」（开局的是被右键的那一行，不是当前选中的那一行）、集合菜单「删除」（推确认框；取消后集合还在，按住确认后消失）。
//   官方出处与逐项做 / 不做的规则表在 `src/screens/songSelectPanelMenu.ts` 的文件头；菜单内容规则的纯函数在对应的 `.test.mts` 里，不在这里重复。
//
// 本 spec 钉的是**用户看得到的结果**：菜单里有哪些项、选了之后列表 / 选中项 / 确认框怎样变。
//
// 夹具与入口：`tests/helpers/songSelect43v.ts`（借 43m 的合成谱面：Ash 3 个难度 / Birch 2 个 / Cedar 1 个，成绩直接写进 IndexedDB）。
//
// 拔线对照（每条都写明拔哪一处、哪条断言红；本文件的断言是 DOM 接线的端到端检查，没有先红）：
//   · 触发：去掉 `.ss-set` / `.ss-row` 的 `oncontextmenu` ⇒ 所有 `openSetMenu` / `openRowMenu` 等不到 `context-menu`，红。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { difficultyRow, setPanel } from './helpers/songSelect43o'
import { openRowMenu, openSetMenu, pick } from './helpers/panelMenu293'
import { CEDAR, holdConfirm, openPanelLibrary } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
// 导入三份谱面、每次点击前等列表静止（`quiet`，约 0.4 s 一次），长一点的用例会超过默认的 30 s。
test.setTimeout(90_000)

const matchCount = (page: Page) => page.getByTestId('search-match-count')
const ACTIVE = /\bactive\b/

// `menuItemIds` / `openSetMenu` / `openRowMenu` / `pick` / `closeMenu` 在 `tests/helpers/panelMenu293.ts`，各 spec 共用。

// ---- 菜单 -----------------------------------------------------------------------------------------------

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
