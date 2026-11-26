// 348：主菜单常驻一行说明——本项目是 osu! 的非官方网页复刻，与 ppy 无关，并指路官方。
//
// 覆盖票面 Agent Brief 的验收：
//   1. 四语各一次：主菜单上出现整句说明与链接文字；链接 href = https://osu.ppy.sh、target = _blank、rel 含 noopener noreferrer。
//   2. 键盘：Tab 能到链接，焦点环可见；焦点在链接上按 Enter 打开官方页（新标签），主菜单不展开（主菜单自己的 Enter 不抢它）。
//   3. 悬停：平时半透明，悬停（真实 hover，不 force）到不透明。
//   4. 视觉：1280×720 与 1920×1080 的整屏（初始态、展开态、悬停态）截图与几何读数写进 OW_ARTIFACT_DIR/348/；说明不与
//      提示卡、logo、按钮、工具栏相交，整句完整落在视口内。截图排在断言之前，断言失败时基线图也留着。
//
// 外站：新标签打开的 osu.ppy.sh 由 `context.route` 兜成本地桩页，门禁不依赖外网。
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

test.use({ storageState: parallaxOffAtBoot })

const OFFICIAL_URL = 'https://osu.ppy.sh'

/** 四语的文案（照票面 Agent Brief 的定稿，标点照写；项目名由 `APP_NAME` 渲染，这里写的是它的字面值）。 */
const CASES = [
  {
    locale: 'zh-CN',
    sentence: 'su!webo 是 osu! 的非官方网页复刻，与 ppy 无关。',
    link: '去玩官方 osu! →',
  },
  {
    locale: 'en-US',
    sentence: 'su!webo is an unofficial web recreation of osu!, not affiliated with ppy.',
    link: 'Play the official osu! →',
  },
  {
    locale: 'ja-JP',
    sentence: 'su!webo は osu! の非公式ウェブ版リメイクで、ppy とは関係ありません。',
    link: '公式 osu! をプレイ →',
  },
  {
    locale: 'ko-KR',
    sentence: 'su!webo는 osu!의 비공식 웹 리메이크이며 ppy와 관련이 없습니다.',
    link: '공식 osu! 플레이 →',
  },
] as const

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

async function boxOf(page: Page, testid: string): Promise<Box | null> {
  const loc = page.getByTestId(testid).first()
  if ((await loc.count()) === 0) return null
  return loc.boundingBox()
}

function artifactDir(info: TestInfo): string {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '348') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  return dir
}

async function gotoMenu(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
}

for (const c of CASES) {
  test.describe(`四语 ${c.locale}`, () => {
    test.use({ locale: c.locale })

    test(`主菜单上有一行说明与指向官方的链接（${c.locale}）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoMenu(page)

      const notice = page.getByTestId('menu-unofficial-notice')
      await expect(notice).toHaveCount(1)
      await expect(notice).toBeVisible()
      await expect(notice).toContainText(c.sentence)

      const link = notice.getByRole('link', { name: c.link })
      await expect(link).toHaveAttribute('href', OFFICIAL_URL)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)
      await expect(link).toHaveAttribute('rel', /noreferrer/)

      expect(errors).toEqual([])
    })
  })
}

test('键盘：Tab 到链接，焦点环可见；Enter 打开官方页（新标签），主菜单不展开', async ({ page, context }) => {
  const errors = collectPageErrors(page)
  await context.route(`${OFFICIAL_URL}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title>' }))
  await gotoMenu(page)

  const menu = page.getByTestId('main-menu')
  const link = page.getByTestId('menu-unofficial-notice').getByRole('link', { name: 'Play the official osu! →' })
  await expect(menu).toHaveAttribute('data-stage', 'initial')

  // Tab 序里到达链接（有界：最多 12 次，够覆盖 logo 与它之前的可聚焦元素）。
  for (let i = 0; i < 12; i++) {
    if (await link.evaluate((el) => el === document.activeElement)) break
    await page.keyboard.press('Tab')
  }
  await expect(link).toBeFocused()
  expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')

  const popupPromise = page.waitForEvent('popup', { timeout: 10_000 })
  await page.keyboard.press('Enter')
  const popup = await popupPromise
  await expect.poll(() => popup.url(), { timeout: 10_000 }).toBe(`${OFFICIAL_URL}/`)
  // 链接的 Enter 归链接：主菜单没有因为这一下按键展开。
  await expect(menu).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('悬停：平时半透明，悬停到不透明', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMenu(page)

  const notice = page.getByTestId('menu-unofficial-notice')
  await expect(notice).toBeVisible()
  await page.mouse.move(5, 5)
  await expect.poll(() => notice.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBeCloseTo(0.5, 1)

  await notice.hover()
  await expect.poll(() => notice.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBe(1)

  expect(errors).toEqual([])
})

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`视觉：${vp.width}×${vp.height} 整屏截图与几何（初始、展开、悬停）`, async ({ page }, info) => {
    const errors = collectPageErrors(page)
    test.setTimeout(120_000)
    await page.setViewportSize(vp)
    await gotoMenu(page)
    // 提示卡挂载后 600 ms 不可见、800 ms 淡入（`tips.ts` 的包络）：等它淡入到可见，截图才能看到它和说明的相对位置。
    await expect(page.getByTestId('menu-tip')).toBeVisible()
    await page.waitForTimeout(1700)

    const dir = artifactDir(info)
    const tag = `${vp.width}x${vp.height}`
    await page.mouse.move(5, 5)
    await page.screenshot({ path: join(dir, `${tag}-initial.png`) })
    const initialGeometry = {
      viewport: vp,
      notice: await boxOf(page, 'menu-unofficial-notice'),
      tip: await boxOf(page, 'menu-tip'),
      logo: await boxOf(page, 'menu-logo'),
      toolbar: await boxOf(page, 'toolbar'),
    }
    writeFileSync(join(dir, `${tag}-initial-geometry.json`), JSON.stringify(initialGeometry, null, 1))

    // 展开态：按钮行与 logo 的位置变了，说明也要躲得开。
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await page.mouse.move(5, 5)
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(dir, `${tag}-expanded.png`) })
    const expandedGeometry = {
      viewport: vp,
      notice: await boxOf(page, 'menu-unofficial-notice'),
      tip: await boxOf(page, 'menu-tip'),
      logo: await boxOf(page, 'menu-logo'),
      play: await boxOf(page, 'menu-button-play'),
      settings: await boxOf(page, 'menu-button-settings'),
      toolbar: await boxOf(page, 'toolbar'),
    }
    writeFileSync(join(dir, `${tag}-expanded-geometry.json`), JSON.stringify(expandedGeometry, null, 1))

    // 悬停态：回到初始态再悬停（展开态里点说明不会收起菜单，但先收起更容易比对）。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    await page.waitForTimeout(600)
    const notice = page.getByTestId('menu-unofficial-notice')
    await notice.hover()
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(dir, `${tag}-hover.png`) })

    // 断言放在截图之后：红的基线也要留下图。
    const noticeBox = initialGeometry.notice
    expect(noticeBox, '说明应挂在主菜单上').not.toBeNull()
    if (noticeBox) {
      expect(noticeBox.x, '整句在视口内（左）').toBeGreaterThanOrEqual(0)
      expect(noticeBox.y, '整句在视口内（上）').toBeGreaterThanOrEqual(0)
      expect(noticeBox.x + noticeBox.width, '整句在视口内（右）').toBeLessThanOrEqual(vp.width)
      expect(noticeBox.y + noticeBox.height, '整句在视口内（下）').toBeLessThanOrEqual(vp.height)
      for (const [name, box] of [
        ['提示卡', initialGeometry.tip],
        ['logo', initialGeometry.logo],
        ['工具栏', initialGeometry.toolbar],
      ] as const) {
        if (box) expect(overlaps(noticeBox, box), `初始态：说明与${name}不相交`).toBe(false)
      }
      for (const [name, box] of [
        ['提示卡', expandedGeometry.tip],
        ['logo', expandedGeometry.logo],
        ['开始游玩', expandedGeometry.play],
        ['设置', expandedGeometry.settings],
        ['工具栏', expandedGeometry.toolbar],
      ] as const) {
        if (box) expect(overlaps(noticeBox, box), `展开态：说明与${name}不相交`).toBe(false)
      }
    }

    expect(errors).toEqual([])
  })
}
