// 49n 诊断（临时，不留）：右键分组标题后菜单被谁关掉。把右键之后窗口上出现的 scroll / wheel / blur / resize / pointerdown / keydown 记下来，菜单没了就把记录写进断言消息。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { openLibrary, settle } from './helpers/songSelect43m'
import { clickAtRest, dismissNotifications } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

const groupHeader = (page: Page, key: string): Locator => page.locator(`[data-testid="group-header"][data-group-key="${key}"]`)

async function prepare(page: Page): Promise<void> {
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
    const list = (): HTMLElement => document.querySelector('[data-testid="beatmap-sets"]') as HTMLElement
    for (const type of ['scroll', 'wheel', 'blur', 'resize', 'pointerdown', 'pointerup', 'keydown', 'contextmenu']) {
      window.addEventListener(type, (e) => w.__ev.push(`${Math.round(performance.now())} ${type} ${tag(e.target)} top=${list().scrollTop} h=${list().scrollHeight}`), true)
    }
    w.__ev.push(`${Math.round(performance.now())} start top=${list().scrollTop} h=${list().scrollHeight}`)
  })
}

test('diag：右键分组标题 B 之后 1.5 s 内菜单还在吗，窗口上发生了什么', async ({ page }) => {
  await prepare(page)
  const box = await groupHeader(page, 'B').boundingBox()
  const list = await page.getByTestId('beatmap-sets').boundingBox()
  const fits = !!box && !!list && box.y >= list.y && box.y + box.height <= list.y + list.height
  await page.evaluate((note) => (window as unknown as { __ev: string[] }).__ev.push(`${Math.round(performance.now())} NOTE ${note}`), `fits=${fits} box=${JSON.stringify(box)} list=${JSON.stringify(list)}`)
  await clickAtRest(page, groupHeader(page, 'B'), 'right')
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const ev = await page.evaluate(() => (window as unknown as { __ev: string[] }).__ev)
  expect(await page.getByTestId('context-menu').count(), ev.join('\n')).toBe(1)
})

test('diag：不右键，settle 之后静置 2.5 s，列表自己滚不滚', async ({ page }) => {
  await prepare(page)
  await page.waitForTimeout(2500)
  const ev = await page.evaluate(() => (window as unknown as { __ev: string[] }).__ev)
  expect(ev.filter((line) => line.includes(' scroll ')).length, ev.join('\n')).toBe(0)
})
