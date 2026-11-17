// 106：HUD 键在暂停层 / 失败层上照样起作用；改键之后空出来的 Tab / Shift+Tab 不让浏览器挪焦点（E2E）。合同：`.scratch/rebuild/issues/106-hud-keys-unbound-tab-and-overlay.md` 文末分诊。
// 官方（pinned-b11b274d）：
//   osu.Game/Screens/Play/HUDOverlay.cs:389-424             `OnPressed`：Shift+Tab / Tab 不看暂停层或失败层，照样处理
//   osu.Game/Screens/Play/GameplayMenuOverlay.cs:209-231    菜单只吃 上 / 下 / 确认 / 返回，其余返回 false
//   osu-framework OverlayContainer.cs:30                    `BlockNonPositionalInput` 缺省 false
// 没有处理者的键官方什么也不做。本仓里没人接的 Shift+Tab 会走浏览器的焦点后退，焦点一离开页面就触发窗口失焦而暂停。
//
// 运行：node tools/local/e2e.mjs c-play4 42811 --gpu tests/106-hud-keys-overlay.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { failerOsz } from './helpers/failFixtures'
import { seekToTrackTime, waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, type WatchFixture } from './helpers/watch27'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { selectOption } from './helpers/dropdown'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

const FIXTURE_LIVE: WatchFixture = { mode: 'osu', setId: 948106, label: '106 live', objectTimes: evenTimes(20_000, 2_000, 12), audioMs: 60_000 }

async function storedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (k) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const req = db.transaction('kv', 'readonly').objectStore('kv').get(k)
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      }),
    key,
  )
}

async function startFromSongSelect(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

/** 在 window 上挂一个只读 keydown 监听，记下每次按键到达时 `defaultPrevented` 的值（游玩屏的监听先注册，所以读到的是它处理之后的结果）。 */
async function recordKeydownDefaultPrevented(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __keydownLog: { key: string; shift: boolean; prevented: boolean }[] }
    w.__keydownLog = []
    window.addEventListener('keydown', (e) => w.__keydownLog.push({ key: e.key, shift: e.shiftKey, prevented: e.defaultPrevented }))
  })
}

async function keydownLog(page: Page): Promise<{ key: string; shift: boolean; prevented: boolean }[]> {
  return page.evaluate(() => (window as unknown as { __keydownLog: { key: string; shift: boolean; prevented: boolean }[] }).__keydownLog)
}

test.describe('106：HUD 键与暂停层 / 失败层、未绑定的 Tab', () => {
  test('暂停层上按 Shift+Tab 与 Tab：设置照常变化、提示条弹出', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importWatchFixture(page, FIXTURE_LIVE)
    await startFromSongSelect(page)
    await seekToTrackTime(page, 19_000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const beforeInterface = await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('osd-toast')).toBeVisible()
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key), '暂停层上 Shift+Tab 轮换 HUD 可见性').not.toBe(beforeInterface)
    await expect(page.getByTestId('pause-menu')).toBeVisible()

    const beforeBoard = (await storedSetting(page, SETTINGS_SCHEMA.gameplayLeaderboardEnabled.key)) ?? SETTINGS_SCHEMA.gameplayLeaderboardEnabled.default
    await page.keyboard.press('Tab')
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.gameplayLeaderboardEnabled.key), '暂停层上 Tab 翻转排行榜设置').toBe(!beforeBoard)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('失败层上按 Shift+Tab：设置照常变化、提示条弹出', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })

    const before = await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('osd-toast')).toBeVisible()
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key), '失败层上 Shift+Tab 轮换 HUD 可见性').not.toBe(before)
    await expect(page.getByTestId('fail-menu')).toBeVisible()
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('把「切换游戏内界面」改到 F8 之后，播放中按 Shift+Tab / Tab 的默认行为被吃掉，游玩不暂停', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-global').click()
    await selectOption(page.getByTestId('keybinds-global-category-select'), 'inGame')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="toggleInGameInterface"][data-slot-index="0"]')
    await slot.click()
    await page.keyboard.press('F8')
    await expect(slot).toHaveText('F8')
    await page.getByTestId('settings-keybinds-subpanel-back').click()
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()

    await importWatchFixture(page, FIXTURE_LIVE)
    await startFromSongSelect(page)
    await seekToTrackTime(page, 19_000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    await recordKeydownDefaultPrevented(page)

    const mode = await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)
    await page.keyboard.press('Shift+Tab')
    await page.waitForTimeout(300)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    expect(await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key), '旧键不再轮换').toEqual(mode)
    const log = await keydownLog(page)
    const tabs = log.filter((k) => k.key === 'Tab')
    expect(tabs.length, '收到了这次 Shift+Tab').toBeGreaterThan(0)
    expect(
      tabs.every((k) => k.prevented),
      `没人接的 Shift+Tab 要吃掉浏览器的焦点后退：${JSON.stringify(tabs)}`,
    ).toBe(true)

    // 缺省 Tab（切换排行榜）也吃掉，这条本来就成立，是对照。
    await page.keyboard.press('Tab')
    const after = (await keydownLog(page)).filter((k) => k.key === 'Tab' && !k.shift)
    expect(after.length).toBeGreaterThan(0)
    expect(after.every((k) => k.prevented)).toBe(true)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
