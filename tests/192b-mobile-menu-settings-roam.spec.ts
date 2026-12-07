// #192 U2：手机竖屏（390×844 触屏）的主菜单、设置、漫游台抽屉。
// 断言读被测的性质本身：几何（getBoundingClientRect：在视口里、互不相交、热区不小于 44 px）、命中（elementFromPoint 落在元素自己身上）、
// 关闭钮真的能关。同一时刻的多个读数合进一次 page.evaluate（软件渲染下每次往返要 1.5–3 s）。
// 截图：设了 OW_192B_SHOTS（目录）时把各状态拍下来给视觉循环用（竖屏、横屏、桌面各一套）；不设不拍。
import { expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { installFastLoaderClock } from './helpers/navigation'
import { DEFAULT_FAKE_SETS, ROAM_FAKE_SETS, installFakeMirror } from './helpers/fakeMirror31'
import { collectPageErrors } from './helpers/pageErrors'
import { OSU_WEBSITE_URL, PROJECT_URL, SITE_URL, UPSTREAM_OSU_REPO_URL } from '../src/settings/projectLinks.ts'

test.setTimeout(150_000)

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const PORTRAIT = { width: 390, height: 844 } as const
const CANONICAL_URLS = [SITE_URL, PROJECT_URL, UPSTREAM_OSU_REPO_URL, OSU_WEBSITE_URL]
const TAP_MIN = 44

interface Box {
  x: number
  y: number
  r: number
  b: number
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5
}

function inViewport(b: Box, vw: number, vh: number): boolean {
  return b.x >= -0.5 && b.y >= -0.5 && b.r <= vw + 0.5 && b.b <= vh + 0.5
}

async function shot(page: Page, name: string): Promise<void> {
  const d = process.env.OW_192B_SHOTS
  if (!d) return
  mkdirSync(d, { recursive: true })
  await page.screenshot({ path: join(d, `${name}.png`) })
}

/** 按选择器读矩形与命中（中心点 elementFromPoint 落在元素或其后代上），一次往返。没有或零尺寸 → null。 */
async function readBoxes(page: Page, selectors: Record<string, string>): Promise<{ boxes: Record<string, (Box & { hit: boolean }) | null>; vw: number; vh: number }> {
  return page.evaluate((sel) => {
    const out: Record<string, { x: number; y: number; r: number; b: number; hit: boolean } | null> = {}
    for (const [name, s] of Object.entries(sel)) {
      const el = document.querySelector(s)
      const b = el?.getBoundingClientRect()
      if (!el || !b || b.width === 0 || b.height === 0) {
        out[name] = null
        continue
      }
      const h = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
      out[name] = { x: b.x, y: b.y, r: b.right, b: b.bottom, hit: h !== null && (h === el || el.contains(h)) }
    }
    return { boxes: out, vw: innerWidth, vh: innerHeight }
  }, selectors)
}

/** 等几个矩形连续两次读数相同（进场动效、logo 交接走完）。 */
async function settled(page: Page, selectors: Record<string, string>): Promise<Awaited<ReturnType<typeof readBoxes>>> {
  let prev = ''
  let last: Awaited<ReturnType<typeof readBoxes>> | null = null
  await expect
    .poll(
      async () => {
        last = await readBoxes(page, selectors)
        const key = JSON.stringify(Object.values(last.boxes).map((b) => (b ? [b.x, b.y, b.r, b.b].map(Math.round) : null)))
        const same = key === prev && Object.values(last.boxes).every((b) => b !== null)
        prev = key
        return same
      },
      { message: `${Object.keys(selectors).join(' / ')} 的矩形稳定下来`, timeout: 20_000, intervals: [300] },
    )
    .toBe(true)
  return last!
}

const PORTRAIT_MENU = {
  logo: '[data-testid="menu-logo"]',
  logo占位: '[data-testid="menu-portrait-logo-slot"]',
  模式胶囊: '[data-testid="menu-mode-pill"]',
  漫游: '[data-testid="menu-portrait-roam"]',
  单人: '[data-testid="menu-portrait-solo"]',
  找谱: '[data-testid="menu-portrait-browse"]',
  设置: '[data-testid="menu-portrait-settings"]',
  归属块: '[data-testid="menu-unofficial-notice"]',
  提示卡: '[data-testid="menu-tip"]',
  工具栏: '[data-testid="toolbar"]',
}

async function openPortraitMenu(page: Page): Promise<void> {
  await installFastLoaderClock(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 20_000 })
  await expect(menu).toHaveAttribute('data-phone-layout', 'portrait')
  await expect(page.getByTestId('menu-portrait')).toBeVisible()
}

/** 竖屏主菜单的版式：TopLevel、各块在视口里且互不相交、纵向次序、拇指区、热区、logo 落在占位中心、四条归属链接完整可点。 */
async function expectPortraitMenu(page: Page, where: string): Promise<void> {
  const menu = page.getByTestId('main-menu')
  // 竖屏没有「只剩 logo」的 Initial 态：一进来就是 TopLevel，工具栏出现。
  await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  // 矮的竖屏（高 ≤ 740）上提示卡让位（`MainMenu.svelte` 的 `@media (max-height: 740px)`），不在点名之列。
  const selectors: Record<string, string> = { ...PORTRAIT_MENU }
  if (page.viewportSize()!.height <= 740) delete selectors['提示卡']
  const r = await settled(page, selectors)
  const b = r.boxes
  for (const [name, box] of Object.entries(b)) expect(inViewport(box!, r.vw, r.vh), `${where}：${name} ${JSON.stringify(box)} 整块在视口里`).toBe(true)
  // 两两不相交（logo 与它自己的占位除外）。
  const names = Object.keys(b).filter((n) => n !== 'logo占位')
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) expect(overlaps(b[names[i]!]!, b[names[j]!]!), `${where}：${names[i]} ${JSON.stringify(b[names[i]!])} 与 ${names[j]} ${JSON.stringify(b[names[j]!])} 相交`).toBe(false)
  // logo 停在上部占位的中心；模式胶囊在 logo 下面；四个入口自上而下纵排在胶囊之下、归属块之上。
  const centre = (x: Box): { x: number; y: number } => ({ x: (x.x + x.r) / 2, y: (x.y + x.b) / 2 })
  expect(Math.abs(centre(b['logo']!).x - centre(b['logo占位']!).x), `${where}：logo 水平落在占位中心`).toBeLessThan(2)
  expect(Math.abs(centre(b['logo']!).y - centre(b['logo占位']!).y), `${where}：logo 竖直落在占位中心`).toBeLessThan(2)
  expect(b['模式胶囊']!.y, `${where}：模式胶囊在 logo 下面`).toBeGreaterThanOrEqual(b['logo']!.b - 0.5)
  const order = ['模式胶囊', '漫游', '单人', '找谱', '设置', '归属块']
  for (let i = 1; i < order.length; i++) expect(b[order[i]!]!.y, `${where}：${order[i]} 在 ${order[i - 1]} 下面`).toBeGreaterThanOrEqual(b[order[i - 1]!]!.b - 0.5)
  // 拇指区：四个入口的中心都在视口高 40% 以下。
  for (const n of ['漫游', '单人', '找谱', '设置']) {
    expect(centre(b[n]!).y, `${where}：${n} 在视口高 40% 以下（拇指区）`).toBeGreaterThan(r.vh * 0.4)
    expect(Math.min(b[n]!.r - b[n]!.x, b[n]!.b - b[n]!.y), `${where}：${n} 的点按目标不小于 ${TAP_MIN} px`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
    expect(b[n]!.hit, `${where}：${n} 中心点点得到`).toBe(true)
  }
  expect(b['模式胶囊']!.b - b['模式胶囊']!.y, `${where}：模式胶囊高不小于 44 px`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
  await expect(page.getByTestId('menu-mode-pill')).toHaveAttribute('data-mode', /.+/)
  // 桌面的横排按钮行在竖屏不显示。
  expect(await page.locator('.mm-area').evaluate((el) => getComputedStyle(el).display), `${where}：桌面按钮行不显示`).toBe('none')
  // 四条归属链接：地址原文、不透明、字号不小于 12、中心点点得到。
  const links = await page.getByTestId('menu-attribution-link').evaluateAll((as) =>
    as.map((a) => {
      let o = 1
      for (let e: Element | null = a; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity)
      const bb = a.getBoundingClientRect()
      const hit = document.elementFromPoint(bb.x + bb.width / 2, bb.y + bb.height / 2)
      return { href: a.getAttribute('href'), text: a.textContent, opacity: o, fontPx: parseFloat(getComputedStyle(a).fontSize), hit: hit !== null && (hit === a || a.contains(hit)) }
    }),
  )
  expect(links.map((l) => l.href)).toEqual(CANONICAL_URLS)
  expect(links.map((l) => l.text)).toEqual(CANONICAL_URLS)
  for (const l of links) {
    expect(l.opacity, `${where}：${l.href} 不透明`).toBe(1)
    expect(l.fontPx, `${where}：${l.href} 字号`).toBeGreaterThanOrEqual(12)
    expect(l.hit, `${where}：${l.href} 中心点点得到`).toBe(true)
  }
}

test.describe('portrait-390', () => {
  test.use({ viewport: PORTRAIT, ...PHONE })

  test('@core #192 U2：竖屏主菜单是纵向版式（logo、模式胶囊、四个主入口、归属块互不相交、都在视口里），入口打开设置与找谱；竖屏设置有顶栏 ×、横向分区标签、全宽正文，× 真能关', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPortraitMenu(page)
    await expectPortraitMenu(page, 'portrait-390')
    await shot(page, 'portrait-menu')

    // ---- 设置：入口打开设置；竖屏的顶栏、横排分区标签、全宽正文 ----
    await page.getByTestId('menu-portrait-settings').click()
    await expect(page.locator('.settings-overlay')).toHaveAttribute('data-shown', 'true')
    const s = await settled(page, {
      工具栏: '[data-testid="toolbar"]',
      顶栏: '[data-testid="settings-header"]',
      关闭: '[data-testid="settings-close"]',
      标签条: '[data-testid="settings-nav"]',
      正文: '[data-testid="settings-body"]',
      搜索框: '[data-testid="settings-search"]',
      设置: '[data-testid="settings-screen"]',
    })
    const sb = s.boxes
    for (const n of ['顶栏', '关闭', '标签条', '搜索框', '设置']) expect(inViewport(sb[n]!, s.vw, s.vh), `设置：${n} ${JSON.stringify(sb[n])} 整块在视口里`).toBe(true)
    expect(sb['顶栏']!.y, '设置顶栏在工具栏之下').toBeGreaterThanOrEqual(sb['工具栏']!.b - 0.5)
    expect(Math.min(sb['关闭']!.r - sb['关闭']!.x, sb['关闭']!.b - sb['关闭']!.y), '× 的热区不小于 44').toBeGreaterThanOrEqual(TAP_MIN - 0.5)
    expect(sb['关闭']!.hit, '× 点得到').toBe(true)
    expect(sb['设置']!.x, '设置面板贴视口左边').toBeLessThan(0.5)
    expect(sb['设置']!.r, '设置面板铺满视口宽').toBeGreaterThan(s.vw - 0.5)
    expect(sb['标签条']!.y, '分区标签在顶栏之下').toBeGreaterThanOrEqual(sb['顶栏']!.b - 0.5)
    expect(sb['标签条']!.r - sb['标签条']!.x, '分区标签条占满宽').toBeGreaterThan(s.vw - 1)
    expect(sb['正文']!.y, '正文在分区标签之下').toBeGreaterThanOrEqual(sb['标签条']!.b - 0.5)
    expect(sb['正文']!.x, '正文从左边开始（单列，不让给侧栏）').toBeLessThan(0.5)
    expect(sb['正文']!.r - sb['正文']!.x, '正文全宽').toBeGreaterThan(s.vw - 1)
    // 分区标签：排成一行（同一个顶边）、每个高不小于 44；最后一个在条里滚到视野外，点前面的标签条可以横向滚过去。
    const tabs = await page.locator('.settings-nav-item').evaluateAll((els) => {
      const nav = els[0]!.parentElement!
      return { tops: els.map((e) => Math.round(e.getBoundingClientRect().top)), heights: els.map((e) => e.getBoundingClientRect().height), scrollW: nav.scrollWidth, clientW: nav.clientWidth, overflowX: getComputedStyle(nav).overflowX }
    })
    expect(new Set(tabs.tops).size, `分区标签排成一行 ${JSON.stringify(tabs.tops)}`).toBe(1)
    for (const h of tabs.heights) expect(h, '分区标签高不小于 44').toBeGreaterThanOrEqual(TAP_MIN - 0.5)
    expect(tabs.overflowX, '标签条可横向滚动').toBe('auto')
    await shot(page, 'portrait-settings')
    // 点最后一个分区：它成为当前分区，标签滚进条里可见的范围。
    const lastTab = page.locator('.settings-nav-item').last()
    await lastTab.scrollIntoViewIfNeeded()
    await lastTab.click()
    await expect(lastTab).toHaveClass(/selected/)
    await expect
      .poll(() => lastTab.evaluate((el) => {
        const b = el.getBoundingClientRect()
        return b.left >= -0.5 && b.right <= innerWidth + 0.5
      }), { message: '当前分区的标签在条里看得见' })
      .toBe(true)
    // × 真能关。
    await page.getByTestId('settings-close').click()
    await expect(page.locator('.settings-overlay')).not.toHaveAttribute('data-shown', 'true')

    // ---- 找谱：入口打开谱面列表浮层，它自己的关闭钮关掉 ----
    await page.getByTestId('menu-portrait-browse').click()
    await expect(page.getByTestId('beatmap-listing')).toBeVisible()
    await shot(page, 'portrait-listing')
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toBeHidden()
    expect(errors).toEqual([])
  })

  test('@core #192 U2：竖屏漫游台的三个抽屉是全宽底部抽屉（贴底、铺满宽、盖过横竖屏提示条），屏内 × 与点遮罩都能关', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await openPortraitMenu(page)
    await page.getByTestId('menu-portrait-roam').click()
    await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
    // 竖屏选到 osu!（缺省模式，适合横屏）时提示条在场：抽屉要盖过它。
    const banner = page.getByTestId('mode-fit-banner')
    await expect(banner).toBeVisible()
    await page.waitForTimeout(600) // 提示条的进场位移（400 ms）走完

    // 台上没有任何东西越出视口右边、下边（旧版右下角留着半个裁出屏的共享 logo）：漫游台与共享 logo 的每个看得见的元素（不透明、非零尺寸），
    // 矩形越过视口右边或下边时，要有一个祖先在视口之内就把它裁掉（overflow 不是 visible、裁剪边在视口里）；裁剪边落在屏幕边上或屏外的，就是被屏幕切掉了。
    // 开始游玩、换一首两个入口在视口里、≥ 44 px、中心点点得到。
    await expect(page.getByTestId('roam-start')).toBeEnabled({ timeout: 20_000 })
    const stage = await page.evaluate(() => {
      const vw = innerWidth
      const vh = innerHeight
      const visible = (el: Element): boolean => {
        let alpha = 1
        for (let e: Element | null = el; e; e = e.parentElement) {
          const cs = getComputedStyle(e)
          if (cs.display === 'none' || cs.visibility === 'hidden') return false
          alpha *= parseFloat(cs.opacity)
        }
        return alpha > 0.05
      }
      const out: string[] = []
      const els = [...document.querySelectorAll('[data-testid="roam-stage"], [data-testid="roam-stage"] *, [data-testid="menu-logo"], [data-testid="menu-logo"] *')]
      for (const el of els) {
        const b = el.getBoundingClientRect()
        if (b.width < 0.5 || b.height < 0.5 || !visible(el)) continue
        if (b.right <= vw + 0.5 && b.bottom <= vh + 0.5) continue
        // 祖先的裁剪边：最靠里的右边、下边。
        let clipR = Infinity
        let clipB = Infinity
        let clipL = -Infinity
        let clipT = -Infinity
        for (let e = el.parentElement; e; e = e.parentElement) {
          const cs = getComputedStyle(e)
          const c = e.getBoundingClientRect()
          if (cs.overflowX !== 'visible') {
            clipR = Math.min(clipR, c.right)
            clipL = Math.max(clipL, c.left)
          }
          if (cs.overflowY !== 'visible') {
            clipB = Math.min(clipB, c.bottom)
            clipT = Math.max(clipT, c.top)
          }
        }
        // 整个被裁没了（滚出可见区的内容）不算。
        if (Math.min(b.right, clipR) - Math.max(b.left, clipL) < 0.5 || Math.min(b.bottom, clipB) - Math.max(b.top, clipT) < 0.5) continue
        const cutRight = b.right > vw + 0.5 && clipR > vw - 0.5
        const cutBottom = b.bottom > vh + 0.5 && clipB > vh - 0.5
        if (cutRight || cutBottom) {
          const id = el.getAttribute('data-testid') ?? (el.getAttribute('class') ?? el.tagName).toString().split(' ')[0]
          out.push(`${id} ${Math.round(b.left)},${Math.round(b.top)}..${Math.round(b.right)},${Math.round(b.bottom)}`)
        }
      }
      const entry = (id: string) => {
        const el = document.querySelector(`[data-testid="${id}"]`)!
        const b = el.getBoundingClientRect()
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
        return { x: b.x, y: b.y, r: b.right, b: b.bottom, hit: hit !== null && (hit === el || el.contains(hit)) }
      }
      return { vw, vh, out, start: entry('roam-start'), another: entry('roam-another'), back: entry('roam-back'), row: ['roam-footer-mods', 'roam-footer-tuning', 'roam-footer-history'].map(entry) }
    })
    expect(stage.out, '越出视口右边、下边的元素').toEqual([])
    for (const [name, b] of [['开始游玩', stage.start], ['换一首', stage.another]] as const) {
      expect(inViewport(b, stage.vw, stage.vh), `${name} ${JSON.stringify(b)} 在视口里`).toBe(true)
      expect(Math.min(b.r - b.x, b.b - b.y), `${name} 的点按目标不小于 ${TAP_MIN} px`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
      expect(b.hit, `${name} 中心点点得到`).toBe(true)
    }
    // 收掉 logo 之后三个抽屉按钮下移到返回钮之上：不压返回钮。
    for (const b of stage.row) expect(overlaps(b, stage.back), `抽屉按钮 ${JSON.stringify(b)} 压在返回钮 ${JSON.stringify(stage.back)} 上`).toBe(false)
    await shot(page, 'portrait-roam-stage')

    for (const [kind, closeBy] of [['history', 'close'], ['tuning', 'backdrop'], ['mods', 'close']] as const) {
      const id = `roam-${kind}`
      await page.getByTestId(`roam-footer-${kind}`).click()
      await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', kind)
      const sheet = await settled(page, { 抽屉: `[data-testid="${id}"]`, 指示条: `[data-testid="${id}-handle"]`, 关闭: `[data-testid="${id}-close"]`, 提示条: '[data-testid="mode-fit-banner"]', 状态条: '[data-testid="roam-strip"]' })
      const sb = sheet.boxes
      expect(sb['抽屉']!.x, `${kind}：贴左边`).toBeLessThan(0.5)
      expect(sb['抽屉']!.r, `${kind}：铺满宽`).toBeGreaterThan(sheet.vw - 0.5)
      expect(Math.abs(sb['抽屉']!.b - sheet.vh), `${kind}：贴底`).toBeLessThan(1)
      expect(sb['指示条']!.y, `${kind}：拖动指示条在抽屉顶上`).toBeLessThan(sb['关闭']!.y)
      expect(Math.min(sb['关闭']!.r - sb['关闭']!.x, sb['关闭']!.b - sb['关闭']!.y), `${kind}：× 的热区不小于 44`).toBeGreaterThanOrEqual(TAP_MIN - 0.5)
      expect(sb['关闭']!.hit, `${kind}：× 点得到`).toBe(true)
      // 层级：提示条的中心点命中的是抽屉这一层（遮罩或面板），不是提示条——提示条没有浮在打开的抽屉上面。
      const top = await page.evaluate((bx) => {
        const hit = document.elementFromPoint((bx.x + bx.r) / 2, (bx.y + bx.b) / 2)
        return { inSheet: hit?.closest('.bs-root') != null, inBanner: hit?.closest('[data-testid="mode-fit-banner"]') != null }
      }, sb['提示条']!)
      expect(top, `${kind}：提示条位置上命中的是抽屉层`).toEqual({ inSheet: true, inBanner: false })
      // 底部抽屉不占右侧一栏：台上的状态条不为它让位（桌面侧栏开着时状态条右缩 360 单位）。
      expect(sb['状态条']!.r, `${kind}：状态条仍铺满宽`).toBeGreaterThan(sheet.vw - 0.5)
      // 抽屉里视口内的每个控件都有 44 × 44 的点按区：从中心上下左右各偏 21 px 的点仍命中它自己（含 `::after` 扩出的热区）。
      const small = await page.evaluate((testid) => {
        const root = document.querySelector(`[data-testid="${testid}"]`)!
        const out: string[] = []
        for (const el of root.querySelectorAll<HTMLElement>('[data-roam-drawer] button, [data-roam-drawer] input[type="range"]')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.top < 0 || r.bottom > innerHeight - 22 || r.top < root.getBoundingClientRect().top + 60) continue
          const cx = r.x + r.width / 2
          const cy = r.y + r.height / 2
          for (const [dx, dy] of [[0, -21], [0, 21], [-21, 0], [21, 0]] as const) {
            const hit = document.elementFromPoint(cx + dx, cy + dy)
            if (hit === null || !(hit === el || el.contains(hit))) {
              out.push(`${el.dataset['testid'] ?? el.className} @(${dx},${dy})`)
              break
            }
          }
        }
        return out
      }, id)
      expect(small, `${kind}：点按区小于 44 的控件`).toEqual([])
      // 内容是桌面抽屉的同一份：调谐抽屉里有它的控件。
      if (kind === 'tuning') await expect(page.getByTestId(id).locator('[data-roam-drawer]')).toBeVisible()
      await shot(page, `portrait-roam-${kind}`)
      if (closeBy === 'close') await page.getByTestId(`${id}-close`).click()
      else await page.mouse.click(sheet.vw / 2, Math.max(8, sb['抽屉']!.y / 2))
      await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-drawer', 'none')
      await expect(page.getByTestId(id)).toHaveCount(0)
    }
    expect(errors).toEqual([])
  })
})

// ---- 另两种竖屏手机：矮的（375×667，提示卡让位）与高的（412×915），版式同样成立 ----
for (const vp of [
  { width: 375, height: 667 },
  { width: 412, height: 915 },
] as const) {
  test.describe(`portrait-${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp, ...PHONE })
    test(`#192 U2：${vp.width}×${vp.height} 竖屏主菜单的版式`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await openPortraitMenu(page)
      await expectPortraitMenu(page, `portrait-${vp.width}x${vp.height}`)
      await shot(page, `portrait-${vp.width}x${vp.height}-menu`)
      expect(errors).toEqual([])
    })
  })
}

// ---- 视觉循环用：横屏手机与桌面各拍一套（不设 OW_192B_SHOTS 时跳过；这几屏的版式断言在 159b 与桌面 spec 里）----
for (const [name, use] of [
  ['landscape-844', { viewport: { width: 844, height: 390 }, ...PHONE }],
  ['desktop-1280', { viewport: { width: 1280, height: 720 } }],
] as const) {
  test.describe(name, () => {
    test.use(use)
    test(`#192 U2 截图：${name} 的主菜单、设置、漫游抽屉`, async ({ page, baseURL }) => {
      test.skip(!process.env.OW_192B_SHOTS, '只在视觉循环里拍')
      await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
      await installFastLoaderClock(page)
      await page.goto('/')
      const menu = page.getByTestId('main-menu')
      await expect(menu).toHaveAttribute('data-stage', 'initial', { timeout: 20_000 })
      await page.waitForTimeout(800)
      await shot(page, `${name}-menu-initial`)
      await page.getByTestId('menu-logo').click()
      await expect(menu).toHaveAttribute('data-stage', 'topLevel')
      await page.waitForTimeout(900)
      await shot(page, `${name}-menu-top`)
      await page.getByTestId('toolbar-settings').click()
      await expect(page.locator('.settings-overlay')).toHaveAttribute('data-shown', 'true')
      await page.waitForTimeout(900)
      await shot(page, `${name}-settings`)
      await page.getByTestId('settings-close').click()
      await expect(page.locator('.settings-overlay')).not.toHaveAttribute('data-shown', 'true')
      await page.getByTestId('menu-button-play').click()
      await page.getByTestId('menu-button-roam').click()
      await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('roam-footer-tuning').click()
      await page.waitForTimeout(700)
      await shot(page, `${name}-roam-tuning`)
    })
  })
}
