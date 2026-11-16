// 49u：通知卡 / 托盘版式照官方——每张卡左侧都有宽 40 单位的图标区（info：info-circle，error：bomb，进度卡不变），托盘与卡片的尺寸进 `--s1` 缩放链。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/49u-notification-card-layout.spec.ts
//
// 官方（`pinned-b11b274d`）：
//   `Notification.cs:170-174` 所有通知都有 `IconContent`，`Width = 40`、铺满卡高；`:175-191` 内容区 `Padding(10)`；
//   `SimpleNotification.cs:31` 缺省图标 InfoCircle，`:66-97` 图标 16 单位、底色 `Background5`，`:83` 正文字号 14；`SimpleErrorNotification.cs:14` 图标 Bomb；
//   `NotificationOverlay.cs:38` `WIDTH = 320`，`NotificationOverlayToastTray.cs:55` `Padding(20)`；通知层在外层 `ScalingContainer(Everything)` 里（`OsuGame.cs:1184-1193`），
//   所以一个官方单位 = `--s1` = min(W / 1024, H / 768) 个 CSS 像素（`src/design/screenUnits.ts`；本文件的预测值自己按这个公式算，不 import 产品里的函数）。
//
// 三种卡（info / error / 进度）都是从真实入口造的：info = 设置页导入 `.osk`、error = `window.__owPushTestNotification`（`App.svelte`，测试钩子）、进度 = 选歌页导入 `.osz` 并撑住 IndexedDB。
//
// 拔线（先红后绿由本文件满足；还原即绿）：
//   w1 `NotificationTray.svelte` 的托盘宽改回 `320px` ⇒ N1、N2 的托盘宽度一条红；
//   w2 info / error 卡的图标区不画（回到只给进度卡画）⇒ 图标区宽度、文字起点、图标 path 三条红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { holdLibraryMeta, importOszProgressCard, importSkinCards, releaseLibraryMeta } from './helpers/toast38b'
import { waitForTrayAnimations } from './helpers/motion118'
import { ICONS } from '../src/shell/icons.ts'

/** 官方单位的像素数：外层 `ScalingContainer(Everything)`，目标绘制尺寸 1024 × 768（`OsuGame.cs:940`）。 */
const s1Of = (w: number, h: number): number => Math.min(w / 1024, h / 768)

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const boxOf = async (el: Locator): Promise<Box> => (await el.boundingBox())!

/** 同屏造三张卡：info（导入皮肤）、error（测试钩子）、进度（导入 `.osz`，撑住不让它结束）。 */
async function postThreeCards(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await importSkinCards(page, ['49u-skin'])
  await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('49u 错误卡的正文'))
  await holdLibraryMeta(page)
  await importOszProgressCard(page, '49u 进度卡')
  await expect(page.locator('[data-testid="notification-item"][data-kind="info"]')).toBeVisible()
  await expect(page.locator('[data-testid="notification-item"][data-kind="error"]')).toBeVisible()
  await expect(page.locator('[data-testid="notification-item"][data-kind="progress"][data-state="ongoing"]')).toBeVisible()
  await waitForTrayAnimations(page)
}


const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const

for (const viewport of VIEWPORTS) {
  const s1 = s1Of(viewport.width, viewport.height)

  test(`N1 ${viewport.width}x${viewport.height}：托盘宽 320·s1、内边距 20·s1；三种卡的图标区宽 40·s1 铺满卡高，文字左边缘对齐在图标区右侧 10·s1 处，字号 14·s1`, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await postThreeCards(page)

    const tray = page.getByTestId('notification-tray')
    const trayBox = await boxOf(tray)
    expect(trayBox.width, `托盘宽 = 320 × ${s1.toFixed(4)}`).toBeCloseTo(320 * s1, 0)
    const trayPadding = await tray.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))
    expect(trayPadding, '托盘内边距 20·s1').toBeCloseTo(20 * s1, 0)

    const textLefts: number[] = []
    for (const kind of ['info', 'error', 'progress'] as const) {
      const card = page.locator(`[data-testid="notification-item"][data-kind="${kind}"]`)
      const cardBox = await boxOf(card)
      expect(cardBox.width, `${kind} 卡宽 = 托盘宽 − 2 × 内边距`).toBeCloseTo((320 - 40) * s1, 0)

      const cell = card.getByTestId('notification-state')
      await expect(cell, `${kind} 卡有图标区`).toHaveCount(1)
      const cellBox = await boxOf(cell)
      expect(cellBox.width, `${kind} 卡图标区宽 = 40·s1`).toBeCloseTo(40 * s1, 0)
      expect(cellBox.height, `${kind} 卡图标区铺满卡高（上下各扣 1 px 描边）`).toBeCloseTo(cardBox.height - 2, 0)
      expect(cellBox.x - cardBox.x, `${kind} 卡图标区贴着卡片左侧（扣 1 px 描边）`).toBeCloseTo(1, 0)

      const message = card.locator('p.message')
      const messageBox = await boxOf(message)
      expect(messageBox.x - (cardBox.x + 1), `${kind} 卡文字起点 = 图标区 40·s1 + 内容内边距 10·s1`).toBeCloseTo(50 * s1, 0)
      textLefts.push(messageBox.x)
      const fontSize = await message.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
      expect(fontSize, `${kind} 卡正文字号 14·s1`).toBeCloseTo(14 * s1, 0)
    }
    expect(Math.max(...textLefts) - Math.min(...textLefts), `三张卡的文字左边缘 x 相同（${textLefts.join(' / ')}）`).toBeLessThanOrEqual(1)

    await releaseLibraryMeta(page)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test(`N2 ${viewport.width}x${viewport.height}：info 卡的图标是 info-circle、error 卡的是 bomb，path 与 ICONS 表逐字一致，画 16·s1 高`, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await postThreeCards(page)

    for (const [kind, name] of [
      ['info', 'info-circle'],
      ['error', 'bomb'],
    ] as const) {
      const icon = page.locator(`[data-testid="notification-item"][data-kind="${kind}"] [data-testid="notification-state"] svg.icon`)
      await expect(icon, `${kind} 卡的图标区里有一个图标`).toHaveCount(1)
      await expect(icon).toHaveAttribute('data-icon', name)
      expect(await icon.locator('path').getAttribute('d'), `${kind} 卡图标的 path 与 ICONS['${name}'] 一致`).toBe(ICONS[name].path)
      const iconBox = await boxOf(icon)
      expect(iconBox.height, `${kind} 卡图标高 16·s1`).toBeCloseTo(16 * s1, 0)
      // 图标在图标区正中。
      const cellBox = await boxOf(page.locator(`[data-testid="notification-item"][data-kind="${kind}"] [data-testid="notification-state"]`))
      expect(iconBox.x + iconBox.width / 2, `${kind} 卡图标水平居中`).toBeCloseTo(cellBox.x + cellBox.width / 2, 0)
      expect(iconBox.y + iconBox.height / 2, `${kind} 卡图标竖直居中`).toBeCloseTo(cellBox.y + cellBox.height / 2, 0)
    }

    await releaseLibraryMeta(page)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
