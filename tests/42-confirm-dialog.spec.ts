// 42 号票第二段：确认框的键盘路径（D184 数字键 1、Esc 取消）。
// 裁定见 `.scratch/rebuild/issues/42-safety-prompts.md`「裁定（2026-10-22）」与「第一段审查」的「第二段要改的」。
// 每条用例的标题里点名它守的是哪条裁定。拔线（M1–M9）在 `.tmp/42-m*-mut/` 的副本里做，工作树源码不为变异而改。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { songSelectWithLibrary } from './helpers/songSelect43l'
import { waitForConfirmDialogSettled } from './helpers/motion118'

test.setTimeout(120_000)

const CANCEL_ID = 'confirm-dialog-cancel'

// ---------------------------------------------------------------------------------------------
// 进入各个删除入口
// ---------------------------------------------------------------------------------------------

/** 选歌页已有三份谱面（`songSelectWithLibrary`）。选中第一份，Shift+Delete 开删除谱面集的框；焦点落在取消钮上。 */
async function selectAndOpenDeleteByKeyboard(page: Page): Promise<void> {
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId(CANCEL_ID), '焦点在取消钮上（43l 初始焦点）').toBeFocused()
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
}

// ---------------------------------------------------------------------------------------------
// 键盘（D184、D231；裁定「本仓照做的」1–3 条与「偏离官方的一处」）
// ---------------------------------------------------------------------------------------------

test('D184 数字键 1 = 危险钮，立即删除谱面集（裁定「本仓照做的」1、3；D231 键盘路径）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Digit1')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set'), '数字键 1 删掉了一份谱面集').toHaveCount(2)
  // 194：框一按就收、焦点随即回到搜索框，数字键自己的字符不能跟过去（不吃默认动作时，`1` 会落进搜索框、把列表筛成一份）。
  await expect(page.getByTestId('search-input'), '数字键只确认，不往搜索框里打字').toHaveValue('')
  expect(errors).toEqual([])
})

test('Esc 取消（裁定「本仓照做的」，43l 既有）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectAndOpenDeleteByKeyboard(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  expect(errors).toEqual([])
})
