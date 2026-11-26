// 41：首次运行向导（两步：语言 → 导入引导）的端到端 spec。
//
//   node tools/local/e2e.mjs 41 42141 --gpu tests/41-first-run.spec.ts
//
// 全部从真实入口走：清空存储、打开页面、等 Intro 播完、主菜单上弹出向导；点的是屏幕上的按钮，读的是 DOM 与 IndexedDB 里落盘的值。
// 期望值由本 spec 独立写出，不 import 产品的 `src/i18n`、`src/shell/firstRunSetup.ts`：
//   · 英文文案取自官方 `FirstRunSetupOverlayStrings.cs` / `FirstRunSetupBeatmapScreenStrings.cs` 的英文原文（`pinned-b11b274d`）；
//   · 弹出 / 走完 / 中途关掉的规则取自官方 `FirstRunSetupOverlay.cs:54-97`；
//   · 语言预选：浏览器语言在 en / zh / ja / ko 之内取对应项，其余落 en（spec 故事 332；官方机制见 `ScreenWelcome.cs:88`、`OsuGameBase.cs:180,443`）。
// 设置库里落盘的值用 `readStoredSetting` 直接读 IndexedDB，不经产品的设置模块。
//
// 存量 spec 不被向导挡住的机制（配置里预置「showFirstRunSetup = false」的存储）见 `tests/helpers/firstRunStorage41.ts`；本文件用 `FIRST_VISIT_STORAGE` 覆盖它的各 describe
// 才是新访客；`D 设置页重开` 等用例用缺省（预置）存储，模拟「走完向导之后」的浏览器。
//
// 拔线（先红后绿满足，逐条）：
//   · `App.svelte` 里 `firstRun.startup()` 不调 ⇒ B1 的向导根本不出现，红；
//   · `FirstRunSetup.svelte` 第一步高亮写死 en ⇒ C 的 zh-CN / ja 两条红；
//   · 语言按钮的 `onclick` 不写 `setSetting` ⇒ C 的「点别的语言立即切换」红；
//   · `firstRunSetup.ts` 的 `hide()` 里不发通知 ⇒ B3 找不到「点击继续」通知，红；
//   · `firstRunSetup.ts` 的 `next()` 走完不调 `markDone` ⇒ B2 刷新后向导又弹出来，红；`hide()` 里也调 `markDone` ⇒ B3 刷新后不再弹，红；
//   · `SettingsScreen.svelte` 的「运行设置向导」不接 `onRunSetupWizard` ⇒ D 红；
//   · `SongSelect.svelte` 空库页没有导入按钮 ⇒ E 红。

import { test, expect, type Page } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { FIRST_VISIT_STORAGE, readStoredSetting } from './helpers/firstRunStorage41'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { withPersistentPage } from './helpers/persistentPage'

/** `bindPersistence` 的写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。 */
const PERSIST_WAIT_MS = 600

const REPO_URL = 'https://github.com/LingXuanYin/suwebo'

const wizard = (page: Page) => page.getByTestId('first-run-setup')
/**
 * 当前这一步。换步时离开的那一步还在 DOM 里走完 500 ms 的位移（官方 `WizardScreen.OnExiting`，`:80-87`），它已被标 `aria-hidden`、`inert`，
 * 所以「当前步」就是没有 `aria-hidden` 的那一个；步内的元素一律从它出发找，不会在换步的瞬间匹配到两份。
 */
const current = (page: Page) => wizard(page).locator('[data-testid="first-run-step"]:not([aria-hidden="true"])')
const languageButtons = (page: Page) => current(page).locator('[data-testid^="first-run-language-"]')
const selectedLanguage = (page: Page) => current(page).locator('[data-testid^="first-run-language-"][data-selected="true"]')

function oszFixture(setId: number, title: string): { name: string; mimeType: string; buffer: Buffer } {
  const osu = buildMenuTestOsu({ setId, version: 'Normal', previewTimeMs: 0, lastObjectTimeMs: 3000, title })
  return { name: `41-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'normal.osu': osu }, toneWav(4)) }
}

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

  test('B1 先放 Intro、落到主菜单 Initial 态，再弹出向导的第一步（官方 Show() 先 PerformFromScreen(MainMenu)、ReturnToOsuLogo）', async ({ page }) => {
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

  test('B2 走完两步：关闭、设置落盘为 false、刷新后不再弹', async ({ page }) => {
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

  test('B2b Enter 就是「下一步」（官方 GlobalAction.Select → NextButton）', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await page.keyboard.press('Enter')
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')
    await page.keyboard.press('Enter')
    await expect(wizard(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('B3 中途关掉：设置不翻、发「点击继续」通知、点它回到原来的那一步；刷新后仍弹', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)

    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')
    await page.getByTestId('first-run-close').click()
    await expect(wizard(page)).toHaveCount(0)

    const notice = page.getByTestId('notification-item').filter({ hasText: 'Click to resume first-run setup at any point' })
    await expect(notice).toBeVisible()
    await page.waitForTimeout(PERSIST_WAIT_MS)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key), '中途关掉设置不翻').not.toBe(false)

    await notice.click()
    await expect(wizard(page)).toBeVisible()
    await expect(wizard(page), '回到关掉时的那一步').toHaveAttribute('data-step', 'beatmaps')
    await expect(notice, '点过的通知收走').toHaveCount(0)

    await page.getByTestId('first-run-close').click()
    await expect(wizard(page)).toHaveCount(0)
    await page.reload()
    await expect(wizard(page), '中途关掉，下次打开仍然弹，从第一步开始').toBeVisible({ timeout: 15_000 })
    await expect(wizard(page)).toHaveAttribute('data-step', 'welcome')
    expect(errors).toEqual([])
  })

  test('B3b Esc：第二步退回第一步，第一步关闭（带通知）；点浮层之外也是关闭', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')

    await page.keyboard.press('Escape')
    await expect(wizard(page)).toHaveAttribute('data-step', 'welcome')
    await expect(page.getByTestId('notification-item')).toHaveCount(0)

    await page.getByTestId('first-run-back').click()
    await expect(wizard(page), '第一步的返回钮就是关闭').toHaveCount(0)
    const notice = page.getByTestId('notification-item').filter({ hasText: 'Click to resume first-run setup at any point' })
    await expect(notice).toBeVisible()
    await notice.click()
    await expect(wizard(page)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(wizard(page), '第一步按 Esc 关闭').toHaveCount(0)
    await page.getByTestId('notification-item').filter({ hasText: 'Click to resume first-run setup at any point' }).click()
    await expect(wizard(page)).toBeVisible()

    await page.getByTestId('first-run-backdrop').click({ position: { x: 6, y: 6 } })
    await expect(wizard(page), '点浮层之外关闭').toHaveCount(0)
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// C 第一步：语言预选、点别的语言立即切换、元数据复选框
// ───────────────────────────────────────────────────────────────────────────────

const PRESELECT_CASES: ReadonlyArray<{ readonly locale: string; readonly expected: 'en' | 'zh' | 'ja' | 'ko' }> = [
  { locale: 'zh-CN', expected: 'zh' },
  { locale: 'ja', expected: 'ja' },
  { locale: 'de-DE', expected: 'en' },
  { locale: 'ko-KR', expected: 'ko' },
  { locale: 'zh-TW', expected: 'zh' },
  { locale: 'en-GB', expected: 'en' },
]

for (const { locale, expected } of PRESELECT_CASES) {
  test.describe(`C1 语言预选：浏览器语言 ${locale}`, () => {
    test.use({ storageState: FIRST_VISIT_STORAGE, locale })

    test(`初始高亮项是 ${expected}`, async ({ page }) => {
      test.setTimeout(60_000)
      const errors = collectPageErrors(page)
      await openFirstVisit(page)
      await expect(selectedLanguage(page)).toHaveCount(1)
      await expect(selectedLanguage(page)).toHaveAttribute('data-language', expected)
      for (const code of ['en', 'zh', 'ja', 'ko']) {
        await expect(current(page).getByTestId(`first-run-language-${code}`)).toHaveAttribute('data-selected', code === expected ? 'true' : 'false')
      }
      await expect(page.locator('html')).toHaveAttribute('lang', expected === 'zh' ? 'zh-CN' : expected)
      expect(errors).toEqual([])
    })
  })
}

test.describe('C2 点别的语言立即切换；元数据复选框', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE, locale: 'en-US' })

  test('点日语按钮：当场换语言（html lang、标题、按钮文字）并落盘；再点英语换回来', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await expect(selectedLanguage(page)).toHaveAttribute('data-language', 'en')

    await current(page).getByTestId('first-run-language-ja').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
    await expect(current(page).getByTestId('first-run-language-ja')).toHaveAttribute('data-selected', 'true')
    await expect(current(page).getByTestId('first-run-language-en')).toHaveAttribute('data-selected', 'false')
    await expect(current(page).getByTestId('first-run-step-title')).not.toHaveText('Welcome')
    await expect(page.getByTestId('first-run-next')).not.toHaveText('Get started')
    // 语言按钮上写的是各语言的本语名称，不随界面语言变（官方 `Language.GetDescription()`）。
    await expect(current(page).getByTestId('first-run-language-en')).toHaveText('English')
    await expect(current(page).getByTestId('first-run-language-zh')).toHaveText('简体中文')
    await expect(current(page).getByTestId('first-run-language-ja')).toHaveText('日本語')
    await expect(current(page).getByTestId('first-run-language-ko')).toHaveText('한국어')

    await page.waitForTimeout(PERSIST_WAIT_MS)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.language.key)).toBe('ja')

    await current(page).getByTestId('first-run-language-en').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(current(page).getByTestId('first-run-step-title')).toHaveText('Welcome')
    await expect(page.getByTestId('first-run-next')).toHaveText('Get started')
    expect(errors).toEqual([])
  })

  test('「优先显示原始语言元数据」复选框：第一步里可见可用、缺省不勾、勾选落盘', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)

    const box = current(page).getByTestId('first-run-show-unicode')
    await expect(box).toBeVisible()
    await expect(box).toBeEnabled()
    await expect(box).not.toBeChecked()
    // 限定在向导这一步里找：设置抽屉在主菜单空闲时预挂载（124 / 140），收起的抽屉里有同名的一项，全页找会撞上严格模式。
    await expect(current(page).getByText('Prefer metadata in original language')).toBeVisible()

    await box.check()
    await expect(box).toBeChecked()
    await page.waitForTimeout(PERSIST_WAIT_MS)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showUnicode.key)).toBe(true)

    await box.uncheck()
    await expect(box).not.toBeChecked()
    await page.waitForTimeout(PERSIST_WAIT_MS)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showUnicode.key)).toBe(false)
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// B4 第二步：导入引导直接把人带到导入入口
// ───────────────────────────────────────────────────────────────────────────────

test.describe('B4 第二步：本地导入引导', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE, locale: 'en-US' })

  test('空库显示 0 个；点「导入」弹出文件选择器；选好后进度走通知、计数涨到 1', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveAttribute('data-step', 'beatmaps')

    const count = current(page).getByTestId('first-run-beatmap-count')
    await expect(count).toHaveAttribute('data-count', '0')
    await expect(count).toHaveText('You currently have 0 beatmaps loaded!')
    await expect(current(page).getByTestId('first-run-import-background')).not.toBeVisible()

    const chooser = page.waitForEvent('filechooser')
    await current(page).getByTestId('first-run-import-files').click()
    const fileChooser = await chooser
    expect(fileChooser.isMultiple(), '可以一次选多个').toBe(true)
    await fileChooser.setFiles([oszFixture(41001, 'First Run Beatmap')])

    await expect(count).toHaveAttribute('data-count', '1', { timeout: 60_000 })
    await expect(count).toHaveText('You currently have 1 beatmap loaded!')
    await expect(current(page).getByTestId('first-run-import-background'), '导入开始后出现「后台导入、可以继续」的说明').toBeVisible()

    // 走完之后选歌页里真的有它。
    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveCount(0)
    await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('set-title')).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByTestId('set-title')).toHaveText('First Run Beatmap')
    expect(errors).toEqual([])
  })

  test('导入文件夹的入口也在这一步：点它弹出目录选择器', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await openFirstVisit(page)
    await page.getByTestId('first-run-next').click()
    await expect(current(page).getByTestId('first-run-import-folder')).toBeVisible()
    const chooser = page.waitForEvent('filechooser')
    await current(page).getByTestId('first-run-import-folder').click()
    const fileChooser = await chooser
    // 目录选择器没有 `multiple` 属性（`isMultiple()` 为假）；它是 `webkitdirectory` 的输入框，一次选一个目录。
    expect(await fileChooser.element().evaluate((el) => (el as HTMLInputElement).webkitdirectory), '是目录选择器').toBe(true)
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// D 设置页「快捷操作」：重开向导；外链
// ───────────────────────────────────────────────────────────────────────────────

test.describe('D 设置页', () => {
  // 缺省存储 = 配置里预置的「已走完向导」。
  test.use({ locale: 'en-US' })

  async function openSettings(page: Page): Promise<void> {
    await revealToolbar(page) // 118 A-03：主菜单 Initial 态工具栏收着（官方 `ButtonSystem.cs:462-475`），刷新后回到的就是 Initial；先叫出来再点（已在显示时什么也不做）
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-subsection-general-quick-actions')).toBeVisible()
  }

  test('D1 通用 → 快捷操作 → 运行设置向导：关抽屉、弹出向导第一步；走完之后同样可以再开', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(1000)
    await expect(wizard(page), '预置存储下不自动弹').toHaveCount(0)

    await openSettings(page)
    const subsections = await page.locator('section[data-section="general"] [data-testid^="settings-subsection-"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
    expect(subsections, '官方 GeneralSection.cs:25-26：快捷操作在语言之前').toEqual(['settings-subsection-general-quick-actions', 'settings-subsection-general-language'])
    await expect(page.getByTestId('settings-run-setup-wizard')).toHaveText('Run setup wizard')
    await page.getByTestId('settings-run-setup-wizard').click()

    await expect(wizard(page)).toBeVisible()
    await expect(wizard(page)).toHaveAttribute('data-step', 'welcome')
    await expect(page.getByTestId('settings-screen'), '抽屉让位给向导').toBeHidden()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

    await page.getByTestId('first-run-next').click()
    await page.getByTestId('first-run-next').click()
    await expect(wizard(page)).toHaveCount(0)

    await openSettings(page)
    await page.getByTestId('settings-run-setup-wizard').click()
    await expect(wizard(page), '走完之后也能再开').toBeVisible()
    await expect(wizard(page)).toHaveAttribute('data-step', 'welcome')
    expect(errors).toEqual([])
  })

  test('D2 在选歌页打开设置、点运行设置向导：先回主菜单，再弹出向导（官方 PerformFromScreen(MainMenu)）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    await page.getByTestId('settings-run-setup-wizard').click()

    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect(page.getByTestId('song-select')).toHaveCount(0)
    await expect(wizard(page)).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    expect(errors).toEqual([])
  })

  test('D3 外链：设置页里指向「了解更多 / 反馈问题」的链接都是本项目仓库，新窗口打开；没有指向官方站点的链接', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)

    for (const testId of ['settings-link-learn-more', 'settings-link-report-issue']) {
      const link = page.getByTestId(testId)
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', REPO_URL)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)
    }
    const hrefs = await page.getByTestId('settings-screen').locator('a[href]').evaluateAll((els) => els.map((el) => el.getAttribute('href')))
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) {
      expect(href, '设置页里每一个外链都指向本项目仓库').toBe(REPO_URL)
      expect(href).not.toMatch(/ppy\.sh|ppy\/osu/i)
    }
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// E 空库页的出路（D256）：跳过了向导的人，在空库态也要一眼找到导入
// ───────────────────────────────────────────────────────────────────────────────

test.describe('E 空库的选歌页', () => {
  test.use({ locale: 'en-US' })

  test('E1 导入入口在首屏可见区域内；点它弹出文件选择器；选好后列表里出现', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()

    const button = page.getByTestId('empty-library-import')
    await expect(button).toBeVisible()
    const box = await button.boundingBox()
    const viewport = page.viewportSize()
    expect(box, '导入按钮有位置').not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(box!.y, '上沿在首屏内').toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height, '下沿在首屏内（不用滚动）').toBeLessThanOrEqual(viewport!.height)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)

    const chooser = page.waitForEvent('filechooser')
    await button.click()
    const fileChooser = await chooser
    await fileChooser.setFiles([oszFixture(41002, 'Empty Library Entry')])
    await expect(page.getByTestId('set-title')).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByTestId('empty-library')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

// ───────────────────────────────────────────────────────────────────────────────
// F 存量机制自证：预置的「已走完向导」存储在各种上下文里都生效
// ───────────────────────────────────────────────────────────────────────────────

test.describe('F 存量 spec 不被向导挡住的机制', () => {
  test.use({ locale: 'en-US' })

  test('F1 缺省上下文（配置里的 storageState）：主菜单上没有向导，设置库里是预置的 false', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(1500)
    await expect(wizard(page)).toHaveCount(0)
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key)).toBe(false)
    expect(errors).toEqual([])
  })

  test('F2 browser.newContext() 建的上下文继承它（43l、23c 等存量 spec 这样建上下文）', async ({ browser, baseURL }) => {
    test.setTimeout(60_000)
    const context = await browser.newContext({ baseURL: baseURL ?? undefined })
    try {
      const page = await context.newPage()
      await page.goto('/')
      await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
      await page.waitForTimeout(1500)
      await expect(wizard(page)).toHaveCount(0)
    } finally {
      await context.close()
    }
  })

  test('F3 落盘的持久化上下文（withPersistentPage，10b 用）：helper 写入同一份预置，没有向导', async ({}, testInfo) => {
    test.setTimeout(60_000)
    await withPersistentPage(testInfo, async (page) => {
      await page.goto('/')
      await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
      await page.waitForTimeout(1500)
      await expect(wizard(page)).toHaveCount(0)
      expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key)).toBe(false)
    })
  })
})
