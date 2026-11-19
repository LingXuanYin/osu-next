// 258：游玩期间设置里的「偏移向导」按钮不能是「点了没反应」。
// 官方没有偏移向导（只有一个没接上的字符串 `AudioSettingsStrings.cs:90`，搜索词 `OffsetSettings.cs:19`），所以没有官方的开关状态可对；
// 官方对应物是同一块里的偏移滑条（`AudioOffsetAdjustControl.cs`），它随设置抽屉在暂停 / 休息时可用（`Player.cs:547-559`，257）。
// 本仓的裁定：向导自带节拍轨与时钟，不碰游玩的时钟，所以游玩的时钟停着时（暂停）可开；时钟在走时（休息）按钮置灰并写明原因，
// 因为向导是整屏模态，开着它歌在放、局在走，玩家会在背后掉血、丢连击。
// 合同：`.scratch/rebuild/issues/258-offset-wizard-while-paused.md` 的 Agent Brief。
//
// 运行：node tools/local/e2e.mjs c-offsetwiz 42800 --gpu tests/258-offset-wizard-while-paused.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'

test.setTimeout(180_000)

const WIZARD_BUTTON = '[data-testid="settings-audio-offset-wizard"]'
const NOTE = '[data-testid="settings-audio-offset-wizard-note"]'

/** 进入一局。`firstObjectMs` 取大一点，开局这一段是官方的「开场前休息」（`BreakTracker.cs:66`）。 */
async function startPlay(page: Page, setId: number, firstObjectMs: number): Promise<void> {
  await gotoSongSelect(page)
  const objects = [0, 1000, 2000, 3000].map((d) => `256,192,${firstObjectMs + d},1,0,0:0:0:0:`)
  await importMap25e(page, mapOsz25e({ mode: 0, setId, objects, audioMs: 60_000 }))
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

async function pauseNow(page: Page): Promise<void> {
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expect(page.locator('[data-play-state="paused"]')).toHaveCount(1)
}

async function openDrawer(page: Page): Promise<void> {
  await page.keyboard.press('Control+o')
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.locator('.settings-overlay'), '抽屉滑入停稳').toHaveCSS('transform', 'none')
}

test('258：暂停中，偏移向导按钮可用，点了真的打开向导；退出后回到抽屉与暂停菜单', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825801, 2000)
  await pauseNow(page)
  await openDrawer(page)

  const button = page.locator(WIZARD_BUTTON)
  await expect(button, '暂停中向导可用').toBeEnabled()
  await expect(page.locator(NOTE), '可用时没有「先暂停」的提示').toHaveCount(0)
  await button.click()
  await expect(page.getByTestId('offset-wizard'), '点击后向导真的出现').toBeVisible()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await expect(page.locator('[data-play-state="paused"]'), '向导开着，游玩仍停着').toHaveCount(1)

  await page.getByTestId('offset-wizard-cancel').click()
  await expect(page.getByTestId('offset-wizard')).toBeHidden()
  await expect(page.getByTestId('settings-screen'), '退出后抽屉回来').toBeVisible()
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expect(page.locator('[data-play-state="paused"]'), '没有被向导的按键误恢复').toHaveCount(1)

  expect(errors).toEqual([])
})

test('258：休息中（局在走）开着抽屉，偏移向导按钮置灰并写明原因，不是点了没反应', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825802, 20_000)
  await expect(page.locator('[data-playing-state="break"]')).toHaveCount(1)
  await expect(page.locator('[data-play-state="playing"]')).toHaveCount(1)
  await openDrawer(page)

  const button = page.locator(WIZARD_BUTTON)
  await expect(button, '局在走时向导置灰').toBeDisabled()
  const note = page.locator(NOTE)
  await expect(note, '置灰的原因写在按钮旁').toBeVisible()
  await expect(note).not.toHaveText('')
  await expect(button, '原因与按钮关联（读屏）').toHaveAttribute('aria-describedby', 'settings-audio-offset-wizard-note')
  await button.click({ force: true })
  await page.waitForTimeout(300)
  await expect(page.getByTestId('offset-wizard')).toHaveCount(0)
  await expect(page.getByTestId('settings-screen'), '抽屉不受影响').toBeVisible()

  expect(errors).toEqual([])
})

test('258：不在游玩中（选歌页），偏移向导照旧可用，没有提示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.locator(WIZARD_BUTTON)).toBeEnabled()
  await expect(page.locator(NOTE)).toHaveCount(0)
  await page.locator(WIZARD_BUTTON).click()
  await expect(page.getByTestId('offset-wizard')).toBeVisible()

  expect(errors).toEqual([])
})
