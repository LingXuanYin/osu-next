// 206：设置抽屉收起后进入 `content-visibility: hidden`（不画、不命中、不进可访问性树），打开帧不再因翻转继承属性整树重算。
// 收起的时序在 `drawerAnimator.ts`：收起时写 `data-leaving`（滑出的 600 ms 里照常画），位移动画播完才清掉；展开立即清掉。
// 本 spec 管「最终必须收起」：不管怎么开合、动画怎么被打断或定格，停稳之后抽屉都要是 `content-visibility: hidden`，且没有残留的 `data-leaving`。
//   ① 收起中途重新打开、再立刻关上；连点开关；
//   ② 动画被暂停 / 跳时间之后放行（开发者工具的动画面板、自动化里定格都是这样做的）。
// 判据读计算样式，不读时序：等动画走完之后（轮询，不靠固定等待）。
//
//   node tools/local/e2e.mjs c-drawer 42921 --gpu tests/206-drawer-leaving.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar } from './helpers/navigation'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const DRAWER = '.settings-overlay'

async function drawerState(page: Page): Promise<{ cv: string; leaving: string | null; shown: string | null; animations: number }> {
  return page.evaluate((sel) => {
    const d = document.querySelector<HTMLElement>(sel)!
    return { cv: getComputedStyle(d).contentVisibility, leaving: d.dataset.leaving ?? null, shown: d.dataset.shown ?? null, animations: d.getAnimations().length }
  }, DRAWER)
}

async function expectSettledClosed(page: Page, label: string): Promise<void> {
  await expect
    .poll(async () => drawerState(page), { message: `${label}：停稳后抽屉应进入 content-visibility: hidden 且没有残留 data-leaving`, timeout: 6000 })
    .toMatchObject({ cv: 'hidden', leaving: null, shown: 'false', animations: 0 })
}

/** 抽屉第一次挂载很贵：先开关一次，被测的是已挂载之后的开合。 */
async function mountDrawer(page: Page): Promise<void> {
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-close').click()
  await expectSettledClosed(page, '预挂载')
}

test('收起中途重新打开、再立刻关上：最终进入 content-visibility: hidden', async ({ page }) => {
  const errors = collectPageErrors(page)
  await mountDrawer(page)
  const toggle = page.getByTestId('toolbar-settings')

  await toggle.click() // 开
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(900)
  await page.getByTestId('settings-close').click() // 关（开始滑出）
  await page.waitForTimeout(200)
  await toggle.click() // 滑出中途重新打开
  await page.waitForTimeout(100)
  await expect.poll(async () => (await drawerState(page)).cv, { message: '重新打开之后抽屉可见' }).toBe('visible')
  await toggle.click() // 立刻再关
  await expectSettledClosed(page, '收起中途重开再关')

  // 再开一次仍然正常（没有被残留状态卡住）
  await toggle.click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect.poll(async () => (await drawerState(page)).cv).toBe('visible')
  await page.getByTestId('settings-close').click()
  await expectSettledClosed(page, '再开再关')
  expect(errors).toEqual([])
})

test('连点开关：停手之后抽屉与最后一次点击一致', async ({ page }) => {
  const errors = collectPageErrors(page)
  await mountDrawer(page)
  const toggle = page.getByTestId('toolbar-settings')
  for (let i = 0; i < 7; i++) {
    await toggle.click()
    await page.waitForTimeout(40 + (i % 3) * 60)
  }
  // 七次点击：开关开关开关开，最后是开
  await expect.poll(async () => (await drawerState(page)).cv, { message: '奇数次点击后抽屉是开的', timeout: 6000 }).toBe('visible')
  expect((await drawerState(page)).shown).toBe('true')
  await toggle.click()
  await expectSettledClosed(page, '连点之后再关')
  expect(errors).toEqual([])
})

test('动画被暂停 / 跳时间之后放行：抽屉最终进入 content-visibility: hidden', async ({ page }) => {
  const errors = collectPageErrors(page)
  await mountDrawer(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(900)
  await page.getByTestId('settings-close').click()
  // 收起刚开始：定格到 300 ms 再放行（开发者工具的动画面板 / 自动化截图都会这样）
  await page.evaluate((sel) => {
    for (const a of document.querySelector(sel)!.getAnimations()) {
      a.pause()
      a.currentTime = 300
    }
  }, DRAWER)
  expect((await drawerState(page)).cv, '定格期间抽屉仍画着').toBe('visible')
  await page.evaluate((sel) => document.querySelector(sel)!.getAnimations().forEach((a) => a.play()), DRAWER)
  await expectSettledClosed(page, '定格后放行')
  expect(errors).toEqual([])
})
