// #159 第 3 节：手机竖屏（390×844、412×915）与横屏（844×390）下的主菜单、选歌页、设置、漫游台，和漫游台的触屏手势。
// 版式断言都读 getBoundingClientRect：要点名的几样东西整块在视口里、两两不相交；可点的东西用 elementFromPoint 在中心点验命中（不被别的层盖住）。
// 截图：设了 OW_159B_SHOTS（目录）时把每个状态拍一张，给视觉循环用；不设不拍。
import { expect, type Browser, type CDPSession, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { assertSeedReadable, test } from './helpers/seededTest'
import { enterRoamFromMainMenu, gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { demoOszPayload } from './helpers/demoOsz'
import { DEFAULT_FAKE_SETS, ROAM_FAKE_SETS, installFakeMirror } from './helpers/fakeMirror31'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { OSU_WEBSITE_URL, PROJECT_URL, SITE_URL, UPSTREAM_OSU_REPO_URL } from '../src/settings/projectLinks.ts'

test.setTimeout(120_000)

const CANONICAL_URLS = [SITE_URL, PROJECT_URL, UPSTREAM_OSU_REPO_URL, OSU_WEBSITE_URL]
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const PORTRAIT = { name: 'portrait-390', width: 390, height: 844 } as const
const LANDSCAPE = { name: 'landscape-844', width: 844, height: 390 } as const
/** 手指的点按目标下限（CSS px），WCAG 2.5.5 / 平台指南的 44。 */
const TAP_MIN = 44

interface Box {
  x: number
  y: number
  r: number
  b: number
}

async function shot(page: Page, name: string): Promise<void> {
  const d = process.env.OW_159B_SHOTS
  if (!d) return
  mkdirSync(d, { recursive: true })
  await page.screenshot({ path: join(d, `${name}.png`) })
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5
}

/** 按选择器读矩形（没有或零尺寸 → null）。 */
async function boxes(page: Page, selectors: Record<string, string>): Promise<{ boxes: Record<string, Box | null>; viewport: { w: number; h: number }; scroll: { w: number; h: number } }> {
  return page.evaluate((sel) => {
    const out: Record<string, { x: number; y: number; r: number; b: number } | null> = {}
    for (const [name, s] of Object.entries(sel)) {
      const el = document.querySelector(s)
      const b = el?.getBoundingClientRect()
      out[name] = b && b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, r: b.right, b: b.bottom } : null
    }
    return { boxes: out, viewport: { w: innerWidth, h: innerHeight }, scroll: { w: document.scrollingElement!.scrollWidth, h: document.scrollingElement!.scrollHeight } }
  }, selectors)
}

/** 点名的每一样都在、整块在视口里、两两不相交；页面不需要滚动。 */
function expectLaidOut(r: Awaited<ReturnType<typeof boxes>>, where: string, mayBleed: readonly string[] = []): void {
  expect(r.scroll, `${where}：页面不需要滚动`).toEqual(r.viewport)
  const entries = Object.entries(r.boxes)
  for (const [name, b] of entries) {
    expect(b, `${where}：${name} 在`).not.toBeNull()
    if (mayBleed.includes(name)) continue
    expect(b!.x >= -0.5 && b!.y >= -0.5 && b!.r <= r.viewport.w + 0.5 && b!.b <= r.viewport.h + 0.5, `${where}：${name} ${JSON.stringify(b)} 整块在视口 ${JSON.stringify(r.viewport)} 里`).toBe(true)
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [na, a] = entries[i]!
      const [nb, b] = entries[j]!
      expect(overlaps(a!, b!), `${where}：${na} ${JSON.stringify(a)} 与 ${nb} ${JSON.stringify(b)} 相交`).toBe(false)
    }
  }
}

function expectTapSize(r: Awaited<ReturnType<typeof boxes>>, names: readonly string[], where: string): void {
  for (const n of names) {
    const b = r.boxes[n]!
    expect(Math.min(b.r - b.x, b.b - b.y), `${where}：${n} 的点按目标 ${JSON.stringify(b)} 不小于 ${TAP_MIN} px`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
  }
}

/** 中心点命中的就是这个元素（或它的后代）：没有别的层盖在上面，点得到。 */
async function hitAtCentre(page: Page, selector: string, index = 0): Promise<boolean> {
  return page.evaluate(
    ([s, i]) => {
      const el = document.querySelectorAll(s)[i as number]
      if (!el) return false
      const b = el.getBoundingClientRect()
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
      return hit !== null && (hit === el || el.contains(hit))
    },
    [selector, index] as const,
  )
}

/** 竖屏模式提示横幅（另一路的组件）显示时写在根上的高；这里直接写一个值，看顶部区是否排到它下面。 */
const BANNER_PX = 90

/** 竖屏：根上写了横幅高之后，`selector` 的顶落在工具栏底 + 横幅高之下（再撤掉，版式回原样）。 */
async function expectBelowBanner(page: Page, selector: string, where: string): Promise<void> {
  const toolbarBottom = (await boxes(page, { 工具栏: '[data-testid="toolbar"]' })).boxes['工具栏']!.b
  await page.evaluate((px) => document.documentElement.style.setProperty('--mode-fit-banner-h', `${px}px`), BANNER_PX)
  await expect
    .poll(async () => (await boxes(page, { x: selector })).boxes['x']!.y, { message: `${where}：${selector} 排在横幅之下` })
    .toBeGreaterThanOrEqual(toolbarBottom + BANNER_PX - 1)
  await page.evaluate(() => document.documentElement.style.removeProperty('--mode-fit-banner-h'))
}

/** 等到几个矩形连续两次读数相同（进场动效走完）。 */
async function settled(page: Page, selectors: Record<string, string>): Promise<Awaited<ReturnType<typeof boxes>>> {
  let prev = ''
  let last: Awaited<ReturnType<typeof boxes>> | null = null
  await expect
    .poll(
      async () => {
        last = await boxes(page, selectors)
        const key = JSON.stringify(last.boxes)
        const same = key === prev && Object.values(last.boxes).every((b) => b !== null)
        prev = key
        return same
      },
      { message: `${Object.keys(selectors).join(' / ')} 的矩形稳定下来`, timeout: 15_000, intervals: [300] },
    )
    .toBe(true)
  return last!
}

// ---- 主菜单：归属块与第三方部署提示 ---------------------------------------------------------------------------------------

async function openPhoneMenu(browser: Browser, origin: string, lang: string, viewport: { width: number; height: number }, baseURL: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = firstRunDismissedStorage(origin, { [SETTINGS_SCHEMA.language.key]: lang, [SETTINGS_SCHEMA.menuParallax.key]: false })
  const context = await browser.newContext({ viewport, ...PHONE, storageState: state })
  await assertSeedReadable(context, state)
  const page = await context.newPage()
  if (origin !== new URL(baseURL).origin) {
    // 假主机（同 tests/117）：请求原样转给本地 preview，页面的 `location.hostname` 仍是假主机。
    await page.route(`${origin}/**`, async (route) => {
      const u = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: new URL(u.pathname + u.search, baseURL).href }) })
    })
  }
  await page.goto(`${origin}/`)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial', { timeout: 20_000 })
  await expect(page.getByTestId('menu-tip')).toBeVisible({ timeout: 15_000 })
  return { page, close: () => context.close() }
}

const MENU_PARTS = {
  归属块: '[data-testid="menu-unofficial-notice"]',
  提示卡: '[data-testid="menu-tip"]',
  logo: '[data-testid="menu-logo"]',
}

async function expectMenuClean(page: Page, where: string, thirdParty: boolean): Promise<void> {
  const parts: Record<string, string> = { ...MENU_PARTS }
  if (thirdParty) parts['第三方提示'] = '[data-testid="menu-third-party-notice"]'
  await settled(page, MENU_PARTS)
  // 按钮行与归属块分开比：同一行的按钮彼此贴边、logo 压在按钮行上（官方如此），只要求它们不压归属块、提示卡、第三方提示。
  const all = await boxes(page, parts)
  const buttonBoxes = await page.locator('[data-testid^="menu-button-"]').evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0).map((b) => ({ x: b.x, y: b.y, r: b.right, b: b.bottom })),
  )
  buttonBoxes.forEach((b, i) => (all.boxes[`按钮 ${i}`] = b))
  expect(all.scroll, `${where}：页面不需要滚动`).toEqual(all.viewport)
  for (const name of ['归属块', '提示卡', ...(thirdParty ? ['第三方提示'] : [])]) {
    const b = all.boxes[name]!
    expect(b, `${where}：${name} 在`).not.toBeNull()
    expect(b.x >= -0.5 && b.y >= -0.5 && b.r <= all.viewport.w + 0.5 && b.b <= all.viewport.h + 0.5, `${where}：${name} ${JSON.stringify(b)} 整块在视口里`).toBe(true)
    for (const [other, ob] of Object.entries(all.boxes)) {
      if (other === name || ob === null) continue
      if (name === '第三方提示' && other === '归属块') continue // 第三方提示是归属块的一部分
      if (name === '归属块' && other === '第三方提示') continue
      expect(overlaps(b, ob), `${where}：${name} ${JSON.stringify(b)} 与 ${other} ${JSON.stringify(ob)} 相交`).toBe(false)
    }
  }
  const links = await page.getByTestId('menu-attribution-link').evaluateAll((as) =>
    as.map((a) => {
      let o = 1
      for (let e: Element | null = a; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity)
      return { href: a.getAttribute('href'), text: a.textContent, opacity: o, fontPx: parseFloat(getComputedStyle(a).fontSize) }
    }),
  )
  expect(links.map((l) => l.href), `${where}：四条链接的 href`).toEqual(CANONICAL_URLS)
  expect(links.map((l) => l.text), `${where}：可见文字就是地址原文`).toEqual(CANONICAL_URLS)
  for (const [i, l] of links.entries()) {
    expect(l.opacity, `${where}：${l.href} 不透明`).toBe(1)
    expect(l.fontPx, `${where}：${l.href} 字号不小于 12 px`).toBeGreaterThanOrEqual(12)
    expect(await hitAtCentre(page, '[data-testid="menu-attribution-link"]', i), `${where}：${l.href} 中心点点得到`).toBe(true)
  }
  if (thirdParty) {
    await expect(page.getByTestId('menu-third-party-link')).toHaveText(SITE_URL)
    expect(await hitAtCentre(page, '[data-testid="menu-third-party-link"]'), `${where}：第三方提示里的链接点得到`).toBe(true)
  }
}

test('@core #159：手机竖屏（390×844、412×915）与横屏（844×390）下主菜单的归属块四条链接完整可见可点、不压按钮与提示卡；第三方域名下的提示同样完整', async ({ browser, baseURL }) => {
  test.setTimeout(240_000)
  for (const [origin, thirdParty] of [
    [new URL(baseURL!).origin, false],
    ['https://thirdparty.test', true],
  ] as const) {
    // 底部元素组的预留高按块高定，多核一种免责句更长的语言。
    for (const [vp, lang] of [[PORTRAIT, 'zh'], [PORTRAIT, 'en'], [{ name: 'portrait-412', width: 412, height: 915 }, 'zh'], [LANDSCAPE, 'zh'], [LANDSCAPE, 'en']] as const) {
      const where = `${thirdParty ? '第三方域名' : '本地'} ${vp.name} ${lang}`
      const { page, close } = await openPhoneMenu(browser, origin, lang, { width: vp.width, height: vp.height }, baseURL!)
      const errors = collectPageErrors(page)
      await expectMenuClean(page, `${where} Initial`, thirdParty)
      await shot(page, `${vp.name}-${lang}-menu-initial${thirdParty ? '-thirdparty' : ''}`)
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      await expectMenuClean(page, `${where} TopLevel`, thirdParty)
      await shot(page, `${vp.name}-${lang}-menu-top${thirdParty ? '-thirdparty' : ''}`)
      expect(errors).toEqual([])
      await close()
    }
  }
})

// ---- 设置、选歌页、漫游台的版式；漫游台手势 ------------------------------------------------------------------------------------

/** CDP 单指：按下 → 分几步移动 → 抬起。产品读到的是 pointerType = touch 的指针事件。 */
async function swipe(cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, steps = 6): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] })
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, id: 1 }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** 台上一块空地：不在按钮、链接、进度条、页脚、状态条、抽屉上（这些地方手势不收）。 */
async function emptyStagePoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const p = await page.evaluate(
    ([fx, fy]) => {
      const x = innerWidth * fx
      const y = innerHeight * fy
      const hit = document.elementFromPoint(x, y)
      const ok = hit !== null && hit.closest('[data-testid="roam-stage"]') !== null && hit.closest('button, a, input, [role="slider"], [data-roam-drawer], .rs-footer, .rs-strip') === null
      return { x, y, ok, hit: hit?.outerHTML.slice(0, 120) ?? null }
    },
    [fx, fy] as const,
  )
  expect(p.ok, `(${p.x}, ${p.y}) 是台上的空地，命中 ${p.hit}`).toBe(true)
  return { x: p.x, y: p.y }
}

for (const vp of [PORTRAIT, LANDSCAPE]) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, ...PHONE })

    test(`#159 ${vp.name}：设置面板与工具栏不出视口、不相交`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoMainMenuInitial(page)
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      await page.getByTestId('toolbar-settings').click()
      await expect(page.getByTestId('settings-screen')).toBeVisible()
      const r = await settled(page, { 工具栏: '[data-testid="toolbar"]', 分区导航: '[data-testid="settings-nav"]', 搜索框: '[data-testid="settings-search"]', 关闭: '[data-testid="settings-close"]' })
      expectLaidOut(r, `${vp.name} 设置`)
      const screen = (await boxes(page, { 设置: '[data-testid="settings-screen"]' })).boxes['设置']!
      expect(screen.x >= -0.5 && screen.r <= vp.width + 0.5, `${vp.name}：设置面板横向在视口里 ${JSON.stringify(screen)}`).toBe(true)
      await shot(page, `${vp.name}-settings`)
      expect(errors).toEqual([])
    })

    test(`#159 ${vp.name}：选歌页的详情、筛选栏、页脚按钮、返回钮、logo 不出视口、不相交`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
      await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 15_000 })
      // logo 照官方贴在页脚右下、有一截伸出屏外（桌面同样），不进「整块在视口里」；只要求它不压别的东西。
      const r = await settled(page, {
        详情列: '[data-testid="song-select-left"]',
        筛选栏: '[data-testid="song-select-controls"]',
        返回: '[data-testid="footer-back"]',
        Mods: '[data-testid="footer-mods"]',
        随机: '.ss-footer-button-random',
        选项: '[data-testid="footer-options"]',
        logo: '[data-testid="song-select-logo"]',
      })
      expectLaidOut(r, `${vp.name} 选歌页`, ['logo'])
      expectTapSize(r, ['返回', 'Mods', '随机', '选项'], `${vp.name} 选歌页`)
      for (const sel of ['[data-testid="footer-back"]', '[data-testid="footer-mods"]', '.ss-footer-button-random', '[data-testid="footer-options"]']) expect(await hitAtCentre(page, sel), `${vp.name}：${sel} 点得到`).toBe(true)
      await shot(page, `${vp.name}-songselect`)
      if (vp.width < vp.height) await expectBelowBanner(page, '[data-testid="song-select-left"]', `${vp.name} 选歌页`)
      expect(errors).toEqual([])
    })

    test(`${vp.name === PORTRAIT.name ? '@core ' : ''}#159 ${vp.name}：漫游台不出视口、不相交；上滑 / 左滑换一首，下滑 / 右滑不换卡，抽屉里滑不换，点按开局`, async ({ page, baseURL }) => {
      const errors = collectPageErrors(page)
      await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
      await gotoMainMenuInitial(page)
      await enterRoamFromMainMenu(page)
      const card = page.getByTestId('roam-card')
      await expect(card).toBeVisible({ timeout: 20_000 })
      const r = await settled(page, {
        状态条: '[data-testid="roam-strip"]',
        标题: '[data-testid="roam-title"]',
        开始: '[data-testid="roam-start"]',
        换一首: '[data-testid="roam-another"]',
        引用: '[data-testid="roam-upstream-credit"]',
        Mods: '[data-testid="roam-footer-mods"]',
        调谐: '[data-testid="roam-footer-tuning"]',
        记录: '[data-testid="roam-footer-history"]',
        返回: '[data-testid="roam-back"]',
      })
      expectLaidOut(r, `${vp.name} 漫游台`)
      expectTapSize(r, ['开始', '换一首', 'Mods', '调谐', '记录', '返回'], `${vp.name} 漫游台`)
      for (const id of ['roam-start', 'roam-another', 'roam-upstream-link', 'roam-footer-mods', 'roam-footer-tuning', 'roam-footer-history', 'roam-back']) {
        expect(await hitAtCentre(page, `[data-testid="${id}"]`), `${vp.name}：${id} 点得到`).toBe(true)
      }
      await shot(page, `${vp.name}-roam`)
      if (vp.width < vp.height) await expectBelowBanner(page, '[data-testid="roam-strip"]', `${vp.name} 漫游台`)

      const cdp = await page.context().newCDPSession(page)
      const at = await emptyStagePoint(page, vp.width < vp.height ? 0.5 : 0.75, vp.width < vp.height ? 0.4 : 0.3)
      const dist = 120
      const setOf = async (): Promise<string | null> => card.getAttribute('data-set-id')

      // 上滑 = 换一首
      let before = await setOf()
      await swipe(cdp, at, { x: at.x, y: at.y - dist })
      await expect(card, '上滑换到下一张').not.toHaveAttribute('data-set-id', before!, { timeout: 10_000 })
      // 左滑 = 换一首
      before = await setOf()
      await swipe(cdp, at, { x: at.x - dist, y: at.y })
      await expect(card, '左滑换到下一张').not.toHaveAttribute('data-set-id', before!, { timeout: 10_000 })
      // 下滑、右滑 = 上一首：电台的流只进不退，在播的这一首从头放，卡不换
      before = await setOf()
      await swipe(cdp, at, { x: at.x, y: at.y + dist })
      await swipe(cdp, at, { x: at.x + dist, y: at.y })
      await page.waitForTimeout(600)
      await expect(card, '下滑 / 右滑不跳过当前卡').toHaveAttribute('data-set-id', before!)
      // 抽屉开着：在抽屉里上滑是抽屉自己的事，不换卡
      await page.getByTestId('roam-footer-history').click()
      await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', 'history')
      const drawer = (await boxes(page, { 抽屉: '[data-roam-drawer]' })).boxes['抽屉']!
      const inDrawer = { x: (drawer.x + drawer.r) / 2, y: (drawer.y + drawer.b) / 2 }
      await swipe(cdp, inDrawer, { x: inDrawer.x, y: inDrawer.y - dist })
      await page.waitForTimeout(600)
      await expect(card, '抽屉里滑动不换卡').toHaveAttribute('data-set-id', before!)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', 'none')

      // 点按 = 开始游玩
      await expect(page.getByTestId('roam-start')).toBeEnabled({ timeout: 20_000 })
      await page.waitForTimeout(500)
      await swipe(cdp, at, at, 0)
      await expect(page.getByTestId('player-loader')).toBeVisible({ timeout: 15_000 })
      expect(errors).toEqual([])
    })
  })
}
