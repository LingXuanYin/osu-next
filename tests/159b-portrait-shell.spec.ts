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

/**
 * 触屏点按目标：元素的点击热区（元素盒子与它 `::after` 热区的并集）里一个 `w` × `h` 的方框，四边中点与中心都点在这个元素上（`elementFromPoint` 命中它或它的后代）。
 * 方框放在并集的中心（热区只往一边伸时，跟着热区走）；比方框宽的控件（搜索框）放在左端，右边可能叠着暂时的通知卡片；贴着视口边沿时挪进视口（伸出视口的那截热区点不到，不算数）。
 * 量的是真实的点击热区，不是视觉盒子。
 */
async function expectTapTarget(page: Page, selector: string, where: string, w = 44, h = 44, scroll = false): Promise<void> {
  const r = await page.evaluate(
    ([sel, w, h, scroll]) => {
      const W = w as number
      const H = h as number
      const out: { i: number; misses: string[]; rect: string; after: string }[] = []
      document.querySelectorAll(sel as string).forEach((el, i) => {
        // 在段内滚动的容器里（设置的分区导航）先滚到看得全，再量：点它之前用户也会先滚过去（只对这一处开，别处 overflow: hidden 的容器不许被滚动）。
        if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const b = el.getBoundingClientRect()
        if (b.width === 0 || b.height === 0) return
        // 在滚动容器里滚到视口外的项不量：它们先要滚进来才点得到。
        if (b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth) return
        // 并集：`::after` 绝对定位时，计算样式里的 left / top / width / height 是用值（相对元素的内边距盒；这些按钮没有边框）。
        const a = getComputedStyle(el, '::after')
        let ux0 = b.x
        let uy0 = b.y
        let ux1 = b.right
        let uy1 = b.bottom
        if (a.content !== 'none' && a.position === 'absolute') {
          const ax = b.x + parseFloat(a.left)
          const ay = b.y + parseFloat(a.top)
          ux0 = Math.min(ux0, ax)
          uy0 = Math.min(uy0, ay)
          ux1 = Math.max(ux1, ax + parseFloat(a.width))
          uy1 = Math.max(uy1, ay + parseFloat(a.height))
        }
        const cx = Math.min(innerWidth - W / 2, Math.max(W / 2, ux1 - ux0 > W ? ux0 + W / 2 : (ux0 + ux1) / 2))
        const cy = (uy0 + uy1) / 2
        // 四边各往里收 1 px：热区的边按子像素落（`::after` 的 44 px 由百分比算出，可能是 43.98），压在边上的采样点不算数。
        const y0 = Math.min(innerHeight - H + 1, Math.max(1, cy - H / 2 + 1))
        const y1 = y0 + H - 2
        const x0 = cx - W / 2 + 1
        const x1 = cx + W / 2 - 1
        const misses: string[] = []
        // 采四条边的中点与中心（不采四角：圆角按钮的角在命中测试里本来就不算）。
        const mx = (x0 + x1) / 2
        const my = (y0 + y1) / 2
        for (const [x, y] of [[mx, y0], [mx, y1], [x0, my], [x1, my], [mx, my]] as const) {
          const hit = document.elementFromPoint(x, y)
          if (hit === null || !(hit === el || el.contains(hit))) {
            const hb = hit?.getBoundingClientRect()
            misses.push(`(${x.toFixed(1)}, ${y.toFixed(1)}) → ${hit?.outerHTML.slice(0, 80) ?? 'null'} @${hb ? `${hb.x.toFixed(1)},${hb.y.toFixed(1)} ${hb.width.toFixed(1)}×${hb.height.toFixed(1)}` : ''}`)
          }
        }
        out.push({ i, misses, rect: `${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.width.toFixed(1)}×${b.height.toFixed(1)}`, after: `${a.content} ${a.position} t${a.top} l${a.left} w${a.width} h${a.height}` })
      })
      return out
    },
    [selector, w, h, scroll] as const,
  )
  expect(r.length, `${where}：${selector} 至少有一个`).toBeGreaterThan(0)
  for (const { i, misses, rect, after } of r) expect(misses, `${where}：${selector}[${i}]（${rect}，::after ${after}）的 ${w.toFixed(1)}×${h} 点击热区`).toEqual([])
}

/** 主菜单按钮名（`.mm-button-text`）：字号不小于 12 px，整段落在自己的按钮里，不压图标。 */
async function expectMenuButtonText(page: Page, where: string): Promise<void> {
  const rows = await page.locator('[data-testid^="menu-button-"]').evaluateAll((els) =>
    els
      .map((el) => {
        const b = el.getBoundingClientRect()
        const text = el.querySelector('.mm-button-text')
        const icon = el.querySelector('.mm-button-icon')
        if (!text || b.width < 20) return null
        const tb = text.getBoundingClientRect()
        const ib = icon?.getBoundingClientRect() ?? null
        return {
          id: el.getAttribute('data-testid'),
          font: parseFloat(getComputedStyle(text).fontSize),
          inside: tb.x >= b.x - 0.5 && tb.right <= b.right + 0.5 && tb.y >= b.y - 0.5 && tb.bottom <= b.bottom + 0.5,
          // 图标盒子比字形大，按钮名的行框上沿也比字顶高一截：盒子之间本来就有交叠（横屏 Play 子菜单的「单人游戏」约 14%，截图里字形不相碰）。容差取图标盒子高的 20%。
          overIcon: ib !== null && tb.y < ib.bottom - ib.height * 0.2 && ib.y < tb.bottom - 0.5 && tb.x < ib.right && ib.x < tb.right,
          icon: ib === null ? null : { x: ib.x, r: ib.right, y: ib.y, b: ib.bottom },
          text: tb,
          button: { x: b.x, r: b.right, y: b.y, b: b.bottom },
        }
      })
      .filter((r) => r !== null),
  )
  expect(rows.length, `${where}：有展开的按钮`).toBeGreaterThan(0)
  for (const r of rows) {
    expect(r.font, `${where}：${r.id} 的按钮名字号`).toBeGreaterThanOrEqual(12)
    expect(r.inside, `${where}：${r.id} 的按钮名 ${JSON.stringify(r.text)} 落在按钮 ${JSON.stringify(r.button)} 里`).toBe(true)
    expect(r.overIcon, `${where}：${r.id} 的按钮名 ${JSON.stringify(r.text)} 不压图标 ${JSON.stringify(r.icon)}`).toBe(false)
  }
}

/** 工具栏的每个按钮：触屏下点击热区 44 × 44（竖屏按钮等宽 = min(44, 视口宽 / 按钮数)）。 */
async function expectToolbarTapTargets(page: Page, where: string): Promise<void> {
  const { count, vw } = await page.evaluate(() => ({ count: [...document.querySelectorAll('[data-testid="toolbar"] .toolbar-btn')].filter((b) => b.getBoundingClientRect().width > 0).length, vw: innerWidth }))
  const w = vw < 500 ? Math.min(44, vw / count) - 0.1 : 44
  await expectTapTarget(page, '[data-testid="toolbar"] .toolbar-btn', `${where} 工具栏（${count} 个按钮）`, w)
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

/**
 * 竖屏选到 osu!（适合横屏）时，模式提示条（`platform/ModeFitBanner.svelte`）真的出现：它把自己占的高写在根上的 `--mode-fit-banner-h`，
 * `selector` 的顶排在提示条底之下，`clear` 里的元素与提示条不相交；关掉提示条之后变量撤掉，`selector` 回到上面。
 */
async function expectBelowBanner(page: Page, selector: string, where: string, clear: readonly string[] = []): Promise<void> {
  const banner = page.getByTestId('mode-fit-banner')
  if ((await banner.count()) === 0) await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(banner, `${where}：竖屏选到 osu! 时出现模式提示条`).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--mode-fit-banner-h')), { message: `${where}：提示条把占的高写在根上` }).not.toBe('')
  await page.waitForTimeout(600) // 提示条的进场位移（400 ms）走完
  const read = async (): Promise<{ banner: Box; top: number; clear: Record<string, Box> }> => {
    const named: Record<string, string> = { 提示条: '[data-testid="mode-fit-banner"]', x: selector }
    clear.forEach((c, i) => (named[`c${i}`] = c))
    const b = (await boxes(page, named)).boxes
    return { banner: b['提示条']!, top: b['x']!.y, clear: Object.fromEntries(clear.map((c, i) => [c, b[`c${i}`]!])) }
  }
  await expect.poll(async () => { const r = await read(); return r.top - r.banner.b }, { message: `${where}：${selector} 排在提示条之下` }).toBeGreaterThanOrEqual(0)
  const withBanner = await read()
  for (const [c, box] of Object.entries(withBanner.clear)) {
    const hit = box.x < withBanner.banner.r && withBanner.banner.x < box.r && box.y < withBanner.banner.b && withBanner.banner.y < box.b
    expect(hit, `${where}：${c} ${JSON.stringify(box)} 与提示条 ${JSON.stringify(withBanner.banner)} 不相交`).toBe(false)
  }
  await shot(page, `${where.split(' ')[0]}-${selector.includes('roam') ? 'roam' : 'songselect'}-banner`)
  await page.getByTestId('mode-fit-banner-dismiss').click()
  await expect(banner).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--mode-fit-banner-h')), `${where}：提示条关掉后根上的变量撤掉`).toBe('')
  await expect.poll(async () => (await boxes(page, { x: selector })).boxes['x']!.y, { message: `${where}：提示条关掉后 ${selector} 回到上面` }).toBeLessThan(withBanner.top - 20)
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
  // #192 U2：竖屏主菜单没有 Initial 态（四个主入口一直在），一进来就是 TopLevel。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', viewport.height > viewport.width ? 'topLevel' : 'initial', { timeout: 20_000 })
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
  // #192 U2：竖屏的纵向主入口与模式胶囊同样不得压归属块、提示卡、第三方提示（桌面按钮行在竖屏不显示，零尺寸的不算）。
  const all = await boxes(page, parts)
  const buttonBoxes = await page.locator('[data-testid^="menu-button-"], button[data-testid^="menu-portrait-"], [data-testid="menu-mode-pill"]').evaluateAll((els) =>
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
      if (vp.height > vp.width) {
        // #192 U2：竖屏是纵向主入口（没有 Initial、没有 Play 子菜单）：版式整体由 `192b-mobile-menu-settings-roam.spec.ts` 量，这里核归属块不被入口压住、入口名字号与工具栏热区。
        await expectMenuClean(page, `${where} 竖屏`, thirdParty)
        await shot(page, `${vp.name}-${lang}-menu-portrait${thirdParty ? '-thirdparty' : ''}`)
        if (!thirdParty) {
          const fonts = await page.locator('button[data-testid^="menu-portrait-"] .mm-pbtn-label').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)))
          expect(fonts.length, `${where}：竖屏主入口`).toBe(4)
          for (const f of fonts) expect(f, `${where}：竖屏主入口的名字字号`).toBeGreaterThanOrEqual(12)
          await expectToolbarTapTargets(page, where)
        }
        expect(errors).toEqual([])
        await close()
        continue
      }
      await expectMenuClean(page, `${where} Initial`, thirdParty)
      await shot(page, `${vp.name}-${lang}-menu-initial${thirdParty ? '-thirdparty' : ''}`)
      await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      await expectMenuClean(page, `${where} TopLevel`, thirdParty)
      await shot(page, `${vp.name}-${lang}-menu-top${thirdParty ? '-thirdparty' : ''}`)
      if (!thirdParty) {
        // 触屏下按钮名不小于 12 px（横屏的按钮系统缩得最小）；Play 子菜单的四个按钮同样量。
        await expect.poll(() => page.locator('[data-testid^="menu-button-"] .mm-button-text').first().evaluate((t) => parseFloat(getComputedStyle(t).fontSize))).toBeGreaterThanOrEqual(12)
        await page.waitForTimeout(600)
        await expectMenuButtonText(page, `${where} TopLevel`)
        await expectToolbarTapTargets(page, where)
        await page.getByTestId('menu-button-play').click()
        await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'play')
        await page.waitForTimeout(800)
        await shot(page, `${vp.name}-${lang}-menu-play`)
        await expectMenuButtonText(page, `${where} Play`)
      }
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
      const ok = hit !== null && hit.closest('[data-testid="roam-stage"]') !== null && hit.closest('button, a, input, [role="slider"], [data-roam-drawer], [data-screen-footer], .rs-strip') === null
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
      // #192 U2：竖屏主菜单一进来就是 TopLevel（logo 在竖屏等于「单人游戏」，不再点它）。
      if (vp.width > vp.height) await page.getByTestId('menu-logo').click()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
      await page.getByTestId('toolbar-settings').click()
      await expect(page.getByTestId('settings-screen')).toBeVisible()
      const r = await settled(page, { 工具栏: '[data-testid="toolbar"]', 分区导航: '[data-testid="settings-nav"]', 搜索框: '[data-testid="settings-search"]', 关闭: '[data-testid="settings-close"]' })
      expectLaidOut(r, `${vp.name} 设置`)
      const screen = (await boxes(page, { 设置: '[data-testid="settings-screen"]' })).boxes['设置']!
      expect(screen.x >= -0.5 && screen.r <= vp.width + 0.5, `${vp.name}：设置面板横向在视口里 ${JSON.stringify(screen)}`).toBe(true)
      await shot(page, `${vp.name}-settings`)
      await expect(page.getByTestId('settings-screen')).toHaveAttribute('data-touch', '')
      for (const sel of ['[data-testid="settings-close"]', '[data-testid="settings-search"]', '.settings-nav-item']) await expectTapTarget(page, sel, `${vp.name} 设置`, 44, 44, sel === '.settings-nav-item')
      await expectToolbarTapTargets(page, `${vp.name} 设置`)
      expect(errors).toEqual([])
    })

    test(`#159 ${vp.name}：选歌页的详情、筛选栏、页脚按钮、返回钮、logo 不出视口、不相交`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
      await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 15_000 })
      // logo 照官方贴在页脚右下、有一截伸出屏外（桌面同样），不进「整块在视口里」；只要求它不压别的东西。
      // #192：竖屏页脚不再放 logo（被切成半个圆），换成 footer-play，它与其余四个页脚按钮同样整块在视口里、不相交、≥44、点得到。横屏的 logo 整颗收进页脚右端，仍按可伸出的算。
      const portrait = vp.width < vp.height
      const r = await settled(page, {
        详情列: '[data-testid="song-select-left"]',
        筛选栏: '[data-testid="song-select-controls"]',
        返回: '[data-testid="footer-back"]',
        Mods: '[data-testid="footer-mods"]',
        随机: '.ss-footer-button-random',
        选项: '[data-testid="footer-options"]',
        ...(portrait ? { 开始: '[data-testid="footer-play"]' } : { logo: '[data-testid="song-select-logo"]' }),
      })
      expectLaidOut(r, `${vp.name} 选歌页`, ['logo'])
      expectTapSize(r, ['返回', 'Mods', '随机', '选项', ...(portrait ? ['开始'] : [])], `${vp.name} 选歌页`)
      for (const sel of ['[data-testid="footer-back"]', '[data-testid="footer-mods"]', '.ss-footer-button-random', '[data-testid="footer-options"]', ...(portrait ? ['[data-testid="footer-play"]'] : [])]) expect(await hitAtCentre(page, sel), `${vp.name}：${sel} 点得到`).toBe(true)
      await shot(page, `${vp.name}-songselect`)
      // 导入完成的通知卡片会暂时叠在筛选栏右边：点掉它再量。
      for (const b of await page.getByTestId('notification-item').getByTestId('notification-dismiss').all()) await b.click()
      await expect(page.getByTestId('notification-item')).toHaveCount(0)
      await expect(page.getByTestId('notification-item-leaving')).toHaveCount(0)
      await expect(page.getByTestId('song-select')).toHaveAttribute('data-touch', '')
      // #192：手机上星级、排序、分组收进「筛选」抽屉（抽屉里的控件由 192c 量），主页面上量「筛选」钮；竖屏详情段变矮，页签在段内滚到看得见再量。
      for (const sel of ['[data-testid="details-tab"]', '[data-testid="ranking-tab"]']) {
        await expectTapTarget(page, sel, `${vp.name} 选歌页`, 44, 44, portrait)
      }
      for (const sel of ['.ss-filter-control', '[data-testid="filter-toggle"]']) {
        await expectTapTarget(page, sel, `${vp.name} 选歌页`)
      }
      await expectToolbarTapTargets(page, `${vp.name} 选歌页`)
      // 选中的那一行停在轮播这一段的正中，不被详情段、筛选栏盖住（竖屏选到 osu! 时提示条在场，下面关掉它之后再看一次）。
      const selectedRow = '[data-testid="beatmap-row"].active'
      await expect.poll(() => hitAtCentre(page, selectedRow), { message: `${vp.name}：选中的行露在外面` }).toBe(true)
      if (vp.width < vp.height) {
        await expectBelowBanner(page, '[data-testid="song-select-left"]', `${vp.name} 选歌页`, ['.ss-filter-control--search', '[data-testid="details-tab"]'])
        await expect.poll(() => hitAtCentre(page, selectedRow), { message: `${vp.name}：提示条关掉后选中的行仍露在外面` }).toBe(true)
      }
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
      await expect(page.getByTestId('roam-stage')).toHaveAttribute('data-touch', '')
      for (const id of ['roam-save', 'roam-air-toggle', 'roam-next', 'roam-start', 'roam-another', 'roam-footer-mods', 'roam-footer-tuning', 'roam-footer-history', 'roam-back']) {
        await expectTapTarget(page, `[data-testid="${id}"]`, `${vp.name} 漫游台`)
      }
      await expectToolbarTapTargets(page, `${vp.name} 漫游台`)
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
