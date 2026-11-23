// 335：分包加载失败后整页开不了局，要提示刷新。
//
// 首次 goto 之前拦住 Pixi 环境分包 `browserAll-*.js`，开局必然失败（`PixiApp.ts` 的 `app.init` 动态 import 它）。期望：
//   · 出现刷新提示（确认框：标题「游戏已更新」、正文「刷新页面后继续」、刷新钮），不再是「谱面加载失败」；
//   · 不自动刷新：提示出现之后页面状态保持（标记还在），直到玩家点按钮；
//   · 解除拦截、点刷新之后页面重新加载，之后能正常开局。
// 对照用例：不是分包加载失败的装配错误（分包的内容解析失败，模块求值抛 SyntaxError）仍走原来的「谱面加载失败」通知，不出现刷新提示。

import { expect, test, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

const BROWSER_ALL = '**/assets/browserAll-*.js'
const OPEN_DIALOG = '[data-testid="confirm-dialog"][data-open="true"]'
const MARKER = '__owNoAutoReload335'

async function startOsuDifficulty(page: Page, mods: readonly string[] = []): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  if (mods.length > 0) {
    await openSongSelectMods(page)
    for (const mod of mods) await page.getByTestId(`mod-chip-${mod.toLowerCase()}`).click()
    await closeSongSelectMods(page)
  }
  await page.getByTestId('start-difficulty').first().click()
}

test.describe('335：分包加载失败后提示刷新', () => {
  test('分包加载失败：提示刷新，不自动刷新，点刷新后能正常开局', async ({ page }, testInfo) => {
    // 记录一条事实：Vite 的 `vite:preloadError` 在这条失败上是否也会派发（只记录，不作断言；识别靠的是错误文字本身）。
    await page.addInitScript(() => {
      window.addEventListener('vite:preloadError', () => {
        ;(window as unknown as Record<string, unknown>).__owPreloadErrorSeen = true
      })
    })
    await page.route(BROWSER_ALL, (route) => route.abort())
    await gotoSongSelect(page)
    await startOsuDifficulty(page)

    const dialog = page.locator(OPEN_DIALOG)
    await expect(dialog).toBeVisible({ timeout: 20_000 })
    await expect(dialog).toContainText('游戏已更新')
    await expect(dialog).toContainText('刷新页面后继续')
    await expect(page.locator('[data-testid="notification-item"]')).not.toContainText('谱面加载失败')
    const preloadSeen = await page.evaluate(() => (window as unknown as Record<string, unknown>).__owPreloadErrorSeen === true)
    testInfo.annotations.push({ type: 'vite:preloadError', description: preloadSeen ? '派发了' : '没有派发' })

    // 不自动刷新：标记留在页面上，提示也一直在。
    await page.evaluate((key) => {
      ;(window as unknown as Record<string, unknown>)[key] = true
    }, MARKER)
    await page.waitForTimeout(3000)
    expect(await page.evaluate((key) => (window as unknown as Record<string, unknown>)[key] === true, MARKER)).toBe(true)
    await expect(dialog).toBeVisible()

    // 解除拦截，点刷新：页面重新加载，之后能正常开局。
    await page.unroute(BROWSER_ALL)
    const reloaded = page.waitForEvent('load')
    await dialog.getByTestId('confirm-dialog-confirm').click()
    await reloaded
    expect(await page.evaluate((key) => (window as unknown as Record<string, unknown>)[key] ?? null, MARKER)).toBeNull()

    await gotoSongSelect(page)
    await startOsuDifficulty(page)
    await waitForGameplayPlaying(page)
  })

  test('时间伸缩 worker 脚本 404（DT 开局）：同样提示刷新，不显示 undefined', async ({ page }) => {
    await page.route('**/assets/timeStretchWorker-*.js', (route) => route.abort())
    await gotoSongSelect(page)
    await startOsuDifficulty(page, ['DT'])

    const dialog = page.locator(OPEN_DIALOG)
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    await expect(dialog).toContainText('刷新页面后继续')
    await expect(page.locator('[data-testid="notification-item"]')).not.toContainText('undefined')
  })

  test('时间伸缩 worker 脚本 HTTP 404（DT 开局）：同样提示刷新，不显示 undefined（服务器明确回 404，不是中断请求）', async ({ page }) => {
    await page.route('**/assets/timeStretchWorker-*.js', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }))
    await gotoSongSelect(page)
    await startOsuDifficulty(page, ['DT'])

    const dialog = page.locator(OPEN_DIALOG)
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    await expect(dialog).toContainText('刷新页面后继续')
    await expect(page.locator('[data-testid="notification-item"]')).not.toContainText('undefined')
  })

  test('不是分包加载失败的装配错误：仍显示原来的「谱面加载失败」，不出现刷新提示', async ({ page }) => {
    await page.route(BROWSER_ALL, (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const broken = ;' }))
    await gotoSongSelect(page)
    await startOsuDifficulty(page)

    await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toContainText('谱面加载失败', { timeout: 20_000 })
    await expect(page.locator(OPEN_DIALOG)).toHaveCount(0)
  })
})
