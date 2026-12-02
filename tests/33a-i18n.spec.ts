// 33 段 A：多语言基建的端到端 spec——语言切换（下拉切语言，工具栏与 `<html lang>` 当场变，刷新后保持）。
//
//   node tools/local/e2e.mjs 33a 42133 --gpu tests/33a-i18n.spec.ts
//
// 期望值全部由本 spec 独立写出，不 import 产品的 `src/i18n`：
//   · 文案取自四语言的译文表原文（逐字，shell.ts / generalSettings.ts 里的值），
//
// 拔线（先红后绿满足）：
//   · `src/main.ts` 的 `bindDocumentLanguage` 删掉 ⇒ A1 的 `<html lang>` 断言红。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { dropdownValue, selectOption } from './helpers/dropdown'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

/** `bindPersistence` 的写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。 */
const PERSIST_WAIT_MS = 600

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-language-select')).toBeVisible()
}

// ───────────────────────────────────────────────────────────────────────────────
// A1 语言：切换即时生效（不刷新）、写进 `<html lang>`、刷新后保持
// ───────────────────────────────────────────────────────────────────────────────

test.describe('A1 语言切换', () => {
  test.use({ locale: 'zh-CN' })

  test('下拉里切语言：工具栏文字与 html lang 当场变，刷新后保持', { tag: '@core' }, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)

    // 浏览器语言 zh-CN ⇒ 缺省 zh（`zh-*` 一律取 zh），html lang 写 zh-CN。
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-label', '设置')

    await openSettings(page)
    const trigger = page.getByTestId('settings-language-select')
    expect(await dropdownValue(trigger)).toBe('zh')
    // 语言小节三项的顺序：语言下拉、优先原始语言元数据、24 小时制（官方 `LanguageSettings.cs:24-40`）。
    const subsection = page.getByTestId('settings-subsection-general-language')
    await expect(subsection.locator('h3')).toHaveText('语言')
    const order = await subsection.locator('[data-testid="settings-language-select"], [data-testid="settings-show-unicode-toggle"], [data-testid="settings-prefer-24-hour-toggle"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
    expect(order).toEqual(['settings-language-select', 'settings-show-unicode-toggle', 'settings-prefer-24-hour-toggle'])

    await selectOption(trigger, 'en')
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-label', 'Settings')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(subsection.locator('h3')).toHaveText('Language')
    await expect(page.getByTestId('settings-nav-general')).toHaveText('General')

    await selectOption(trigger, 'ja')
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-label', '設定')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')

    await selectOption(trigger, 'ko')
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-label', '설정')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko')

    await page.waitForTimeout(PERSIST_WAIT_MS)
    await reloadToSongSelect(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-label', '설정')
    await openSettings(page)
    expect(await dropdownValue(page.getByTestId('settings-language-select'))).toBe('ko')

    expect(errors).toEqual([])
  })

  // #76：字体是 `font-display: block`，谚文字面按切片按需下载。语言一变文案同帧换成谚文；字体没到就是空白。
  // 本机回环下载瞬间完成，看不出来：把谚文字体的响应拖慢 1.5 s，读「`lang` 变成 ko 的那一刻」字体到没到。
  test('切到韩文：<html lang> 变成 ko 的那一刻，界面要用的谚文字面已经载好（不是切完才下，空白 0.5–1 s）', async ({ page }) => {
    test.setTimeout(120_000)
    await page.route(/noto-sans-kr[^/]*\.woff2/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    await gotoSongSelect(page)
    await openSettings(page)
    await page.evaluate(() => {
      const w = window as unknown as { __koFontReadyAtSwitch?: boolean }
      new MutationObserver(() => {
        if (document.documentElement.lang === 'ko' && w.__koFontReadyAtSwitch === undefined) {
          w.__koFontReadyAtSwitch = document.fonts.check('16px "Noto Sans KR Variable"', '설정 새로고침 사용자')
        }
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
    })
    await selectOption(page.getByTestId('settings-language-select'), 'ko')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko', { timeout: 15_000 })
    expect(await page.evaluate(() => (window as unknown as { __koFontReadyAtSwitch?: boolean }).__koFontReadyAtSwitch)).toBe(true)
  })
})
