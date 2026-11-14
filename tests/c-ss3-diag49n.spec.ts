// 49n 诊断（临时，不留）：右键分组标题后菜单被谁关掉。把右键之后窗口上出现的 scroll / wheel / blur / resize / pointerdown / keydown 记下来，菜单没了就把记录写进断言消息。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { openLibrary, settle } from './helpers/songSelect43m'
import { clickAtRest, dismissNotifications } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const groupHeader = (page: Page, key: string): Locator => page.locator(`[data-testid="group-header"][data-group-key="${key}"]`)

test('diag：右键分组标题 B 之后 1.5 s 内菜单还在吗，窗口上发生了什么', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header').first()).toBeVisible()
  await settle(page)
  await page.evaluate(() => {
    const w = window as unknown as { __ev: string[] }
    w.__ev = []
    const tag = (t: EventTarget | null): string => {
      const el = t as HTMLElement | null
      if (!el || !el.tagName) return String(t)
      return `${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? el.className}]`
    }
    for (const type of ['scroll', 'wheel', 'blur', 'resize', 'pointerdown', 'pointerup', 'keydown', 'contextmenu']) {
      window.addEventListener(type, (e) => w.__ev.push(`${Math.round(performance.now())} ${type} ${tag(e.target)}`), true)
    }
  })
  await clickAtRest(page, groupHeader(page, 'B'), 'right')
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const ev = await page.evaluate(() => (window as unknown as { __ev: string[] }).__ev)
  const listTop = await page.getByTestId('beatmap-sets').evaluate((el) => el.scrollTop)
  expect(await page.getByTestId('context-menu').count(), `scrollTop=${listTop}\n${ev.join('\n')}`).toBe(1)
})
