// 335：刷新提示的四语言版式。分包被拦住、开局失败之后，确认框里的标题、正文与按钮都应当在框内（文字不溢出），
// 截图写进 `OW_ARTIFACT_DIR`（云端门禁会拉回）供读图核对；没有这个环境变量时只做断言、不写图。

import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'

const LOCALES = [
  { tag: 'en', locale: 'en-US' },
  { tag: 'zh', locale: 'zh-CN' },
  { tag: 'ja', locale: 'ja-JP' },
  { tag: 'ko', locale: 'ko-KR' },
] as const

for (const { tag, locale } of LOCALES) {
  test.describe(`335 刷新提示版式（${tag}）`, () => {
    test.use({ locale })

    test('标题、正文与按钮都在确认框之内，截图留证', async ({ page }) => {
      await page.route('**/assets/browserAll-*.js', (route) => route.abort())
      await gotoSongSelect(page)
      await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
      await page.getByTestId('start-difficulty').first().click()

      const dialog = page.locator('[data-testid="confirm-dialog"][data-open="true"]')
      await expect(dialog).toBeVisible({ timeout: 20_000 })
      const outsideFrame = (): Promise<string[]> =>
        dialog.getByTestId('confirm-dialog-content').evaluate((box) => {
          const frame = box.getBoundingClientRect()
          return [...box.querySelectorAll('*')]
            .map((el) => ({ el, rect: el.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0)
            .filter(({ rect }) => rect.left < frame.left - 0.5 || rect.right > frame.right + 0.5 || rect.bottom > frame.bottom + 0.5)
            .map(({ el }) => `${el.tagName.toLowerCase()}.${String(el.className)}`)
        })
      const dir = process.env.OW_ARTIFACT_DIR

      // 进场动画（PopIn 750 ms）走完再量、再截
      await page.waitForTimeout(1500)
      expect(await outsideFrame()).toEqual([])
      if (dir) await page.screenshot({ path: join(dir, `stale-bundle-${tag}.png`) })

      // 窄视口：文字换行最多的时候，仍然不越出确认框
      await page.setViewportSize({ width: 960, height: 540 })
      await page.waitForTimeout(500)
      expect(await outsideFrame()).toEqual([])
      if (dir) await page.screenshot({ path: join(dir, `stale-bundle-${tag}-960.png`) })
    })
  })
}
