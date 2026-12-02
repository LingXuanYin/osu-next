// 41：首次运行向导（两步：语言 → 导入引导）的端到端 spec。
//
//   node tools/local/e2e.mjs 41 42141 --gpu tests/41-first-run.spec.ts
//
// 全部从真实入口走：清空存储、打开页面、等 Intro 播完、主菜单上弹出向导；点的是屏幕上的按钮，读的是 DOM 与 IndexedDB 里落盘的值。
// 期望值由本 spec 独立写出，不 import 产品的 `src/i18n`、`src/shell/firstRunSetup.ts`：
//   · 英文文案取自官方 `FirstRunSetupOverlayStrings.cs` / `FirstRunSetupBeatmapScreenStrings.cs` 的英文原文（`pinned-b11b274d`）；
//   · 弹出 / 走完 / 中途关掉的规则取自官方 `FirstRunSetupOverlay.cs:54-97`；
// 设置库里落盘的值用 `readStoredSetting` 直接读 IndexedDB，不经产品的设置模块。
//
// 存量 spec 不被向导挡住的机制（配置里预置「showFirstRunSetup = false」的存储）见 `tests/helpers/firstRunStorage41.ts`；本文件的 B 段用 `FIRST_VISIT_STORAGE` 覆盖它，才是新访客。
//
// 拔线（先红后绿满足，逐条）：
//   · `App.svelte` 里 `firstRun.startup()` 不调 ⇒ B1 的向导根本不出现，红；
//   · `firstRunSetup.ts` 的 `next()` 走完不调 `markDone` ⇒ B2 刷新后向导又弹出来，红。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { FIRST_VISIT_STORAGE, readStoredSetting } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'
import { DEFAULT_FAKE_SETS, installFakeMirror } from './helpers/fakeMirror31'

/** `bindPersistence` 的写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。 */
const PERSIST_WAIT_MS = 600

const wizard = (page: Page) => page.getByTestId('first-run-setup')
/**
 * 当前这一步。换步时离开的那一步还在 DOM 里走完 500 ms 的位移（官方 `WizardScreen.OnExiting`，`:80-87`），它已被标 `aria-hidden`、`inert`，
 * 所以「当前步」就是没有 `aria-hidden` 的那一个；步内的元素一律从它出发找，不会在换步的瞬间匹配到两份。
 */
const current = (page: Page) => wizard(page).locator('[data-testid="first-run-step"]:not([aria-hidden="true"])')
const languageButtons = (page: Page) => current(page).locator('[data-testid^="first-run-language-"]')

/** 空存储、打开页面，等向导弹出（要先穿过 3 s 的 Intro）。 */
async function openFirstVisit(page: Page): Promise<void> {
  await page.goto('/')
  await expect(wizard(page)).toBeVisible({ timeout: 15_000 })
}

// ───────────────────────────────────────────────────────────────────────────────
// B 弹出时机、走完不再弹、中途关掉下次仍弹、点通知回到原来的步骤
// ───────────────────────────────────────────────────────────────────────────────

test.describe('B 首次打开', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE, locale: 'en-US' })

  test('B1 先放 Intro、落到主菜单 Initial 态，再弹出向导的第一步（官方 Show() 先 PerformFromScreen(MainMenu)、ReturnToOsuLogo）', { tag: '@core' }, async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await page.goto('/')

    await expect(page.getByTestId('intro-screen')).toBeVisible()
    await expect(wizard(page), 'Intro 期间不弹').toHaveCount(0)

    await expect(wizard(page)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('main-menu'), '向导弹在主菜单之上').toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    await expect(wizard(page)).toHaveAttribute('data-step', 'welcome')
    await expect(page.getByTestId('first-run-title')).toHaveText('First-run setup')
    await expect(current(page).getByTestId('first-run-step-title')).toHaveText('Welcome')
    await expect(languageButtons(page)).toHaveCount(4)
    await expect(page.getByTestId('first-run-next')).toHaveText('Get started')
    await expect(page.getByTestId('toolbar'), '官方 ReturnToOsuLogo 之后工具栏是收起的').not.toBeVisible()
    expect(errors).toEqual([])
  })

  test('B2 走完两步：关闭、设置落盘为 false、刷新后不再弹', { tag: '@core' }, async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)

    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')
    await expect(current(page).getByTestId('first-run-step-title')).toHaveText('Obtaining Beatmaps')
    await expect(page.getByTestId('first-run-next')).toHaveText('Finish')
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key), '第一步走完设置不翻').not.toBe(false)

    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveCount(0)
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await page.waitForTimeout(PERSIST_WAIT_MS)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key)).toBe(false)

    await page.reload()
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(1500)
    await expect(wizard(page), '走完之后刷新不再弹').toHaveCount(0)
    expect(errors).toEqual([])
  })

  // #76：第二步原来只有本地 `.osz` 导入；加一个去谱面列表的入口。列表浮层与向导互斥（工具栏在向导开着时是 `blocked`，会把列表当场关掉），
  // 所以点它 = 向导收起（没走完，照官方发「点击继续」通知）、列表打开。
  test('B3 第二步有去谱面列表的按钮：点了列表打开，向导收起并留下继续的通知', async ({ page, baseURL }) => {
    test.setTimeout(60_000)
    // 列表一打开就会真搜镜像站；走 31 号 spec 的假镜像，不碰真实网络（CI 上真请求被 CORS 拦下，记成 console.error）。
    const fake = await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')

    await current(page).getByTestId('first-run-browse-listing').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
    await expect(wizard(page), '向导收起').toHaveCount(0)
    await expect(page.getByTestId('notification-item').first(), '没走完：发「点击继续」通知').toBeVisible()
    expect(fake.strayRequests, '没有请求漏到假镜像之外').toEqual([])
    expect(errors).toEqual([])
  })
})
