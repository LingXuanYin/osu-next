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
  // 不依赖界面语言：说明里只有这一个链接。
  const link = page.getByTestId('menu-unofficial-notice').getByRole('link')
  // 说明的半透明在里层（见组件头注释）：未聚焦时 0.5，聚焦链接时到 1（`:focus-within`）。
  const noticeBody = page.getByTestId('menu-unofficial-notice-body')
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await expect.poll(() => noticeBody.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBeCloseTo(0.5, 1)

  // Tab 序里到达链接（有界：最多 12 次，够覆盖 logo 与它之前的可聚焦元素）。
  for (let i = 0; i < 12; i++) {
    if (await link.evaluate((el) => el === document.activeElement)) break
    await page.keyboard.press('Tab')
  }
  await expect(link).toBeFocused()
  expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
  await expect.poll(() => noticeBody.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBe(1)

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
  // 半透明在里层（外层跟退场的 alpha 走，见组件头注释）。
  const body = page.getByTestId('menu-unofficial-notice-body')
  await expect(notice).toBeVisible()
  await page.mouse.move(5, 5)
  await expect.poll(() => body.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBeCloseTo(0.5, 1)

  await notice.hover()
  await expect.poll(() => body.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBe(1)

  expect(errors).toEqual([])
})

test('退场：说明跟着菜单淡出，与提示卡逐帧同步（不拖尾）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMenu(page)
  await expect(page.getByTestId('menu-tip')).toBeVisible()
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  // 按钮展开（150 ms 延迟 + 300 ms 淡入）走完、退场前的状态稳定：等提示卡不透明度到 1，且说明的有效不透明度连续两次读数相同。
  await expect.poll(() => page.evaluate(() => Number(getComputedStyle(document.querySelector<HTMLElement>('.mm-tip')!).opacity)), { timeout: 10000 }).toBe(1)
  let prevRest = -1
  await expect.poll(async () => {
    const v = await page.evaluate(() => {
      const n = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice"]')!
      const b = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice-body"]')
      return Number(getComputedStyle(n).opacity) * (b ? Number(getComputedStyle(b).opacity) : 1)
    })
    const stable = v === prevRest
    prevRest = v
    return stable
  }, { timeout: 10000, intervals: [100] }).toBe(true)

  // 说明的有效不透明度 = 外层 × 里层（里层是平时的半透明；没有里层就只看外层）。提示卡的不透明度是退场时整组底部元素的 alpha。
  const rest = await page.evaluate(() => {
    const n = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice"]')
    const b = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice-body"]')
    const t = document.querySelector<HTMLElement>('.mm-tip')
    if (!n || !t) return null
    return [Number(getComputedStyle(n).opacity) * (b ? Number(getComputedStyle(b).opacity) : 1), Number(getComputedStyle(t).opacity)] as const
  })
  expect(rest, '退场前说明与提示卡都在').not.toBeNull()
  if (!rest) return
  expect(rest[1], '退场前提示卡不透明度为 1').toBeCloseTo(1, 3)

  // 退场期间每帧采样（rAF）。元素脱离文档（主菜单卸载）就停。
  const sampling = page.evaluate(
    () =>
      new Promise<Array<readonly [number, number]>>((resolve) => {
        const out: Array<readonly [number, number]> = []
        const t0 = performance.now()
        const step = (): void => {
          const n = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice"]')
          const b = document.querySelector<HTMLElement>('[data-testid="menu-unofficial-notice-body"]')
          const t = document.querySelector<HTMLElement>('.mm-tip')
          if (!n || !t || !n.isConnected || !t.isConnected) return resolve(out)
          out.push([Number(getComputedStyle(n).opacity) * (b ? Number(getComputedStyle(b).opacity) : 1), Number(getComputedStyle(t).opacity)])
          if (performance.now() - t0 < 1200) requestAnimationFrame(step)
          else resolve(out)
        }
        requestAnimationFrame(step)
      }),
  )
  await page.getByTestId('menu-button-play').click()
  const samples = await sampling

  const fading = samples.filter(([, t]) => t < 0.999)
  expect(fading.length, '采样窗口里提示卡确实在淡出').toBeGreaterThan(5)
  const worst = Math.max(...samples.map(([n, t]) => Math.abs(n - rest[0] * t)))
  expect(worst, `每帧说明的有效不透明度 = 平时的 ${rest[0].toFixed(2)} × 提示卡的不透明度（误差 ≤ 0.02）`).toBeLessThanOrEqual(0.02)

  expect(errors).toEqual([])
})

for (const c of CASES) {
  test.describe(`四语几何 ${c.locale}`, () => {
    test.use({ locale: c.locale })

    for (const vp of [
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
    ]) {
      test(`说明一行、在视口内、不压提示卡与 logo（${vp.width}×${vp.height}）`, async ({ page }) => {
        const errors = collectPageErrors(page)
        await page.setViewportSize(vp)
        await gotoMenu(page)
        await expect(page.getByTestId('menu-tip')).toBeVisible()
        const notice = page.getByTestId('menu-unofficial-notice')
        await expect(notice).toBeVisible()

        const box = await notice.boundingBox()
        expect(box, '说明有几何').not.toBeNull()
        if (!box) return
        const lineHeight = Number.parseFloat(await notice.evaluate((el) => getComputedStyle(el).lineHeight))
        expect(box.x, '整句在视口内（左）').toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, '整句在视口内（右）').toBeLessThanOrEqual(vp.width)
        expect(box.y + box.height, '整句在视口内（下）').toBeLessThanOrEqual(vp.height)
        expect(box.height, '一行（行框不超过 1.5 行高）').toBeLessThanOrEqual(lineHeight * 1.5)

        const tip = await boxOf(page, 'menu-tip')
        const logo = await boxOf(page, 'menu-logo')
        expect(tip, '提示卡在').not.toBeNull()
        expect(logo, 'logo 在').not.toBeNull()
        expect(overlaps(box, tip!), '说明不压提示卡').toBe(false)
        expect(overlaps(box, logo!), '说明不压 logo').toBe(false)

        expect(errors).toEqual([])
      })
    }
  })
}

test.describe('英文界面的截图', () => {
  test.use({ locale: 'en-US' })

  test('视觉：英文整句一行（1280×720，初始态与悬停态）', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: 1280, height: 720 })
    await gotoMenu(page)
    await expect(page.getByTestId('menu-tip')).toBeVisible()
    await page.waitForTimeout(1700)
    const dir = artifactDir(info)
    await page.mouse.move(5, 5)
    await page.screenshot({ path: join(dir, 'en-US-1280x720-initial.png') })
    await page.getByTestId('menu-unofficial-notice').hover()
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(dir, 'en-US-1280x720-hover.png') })
    expect(errors).toEqual([])
  })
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
    // 记录用（不断言）：截图那一刻提示卡的出场阶段。1920 悬停图里卡不在画面上，这里记下它处在 Web Animation 的哪一段。
    const tipPhase = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')
      if (!el) return null
      return {
        cardOpacity: getComputedStyle(el).opacity,
        animations: el.getAnimations().map((a) => ({ playState: a.playState, currentTime: a.currentTime, endTime: a.effect?.getComputedTiming().endTime ?? null })),
      }
    })
    writeFileSync(join(dir, `${tag}-hover-tip.json`), JSON.stringify(tipPhase, null, 1))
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
