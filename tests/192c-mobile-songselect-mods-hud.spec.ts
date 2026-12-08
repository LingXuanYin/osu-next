// #192 U3：手机竖屏 / 横屏下的选歌页、找谱浮层、Mods 浮层、竖屏游玩 HUD 与结算。
// 截图：设了 OW_192C_SHOTS（目录）时跑「截图」用例，把每个状态拍一张，给视觉循环用；不设不跑。
import { expect, type Browser, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { demoOszPayload } from './helpers/demoOsz'
import { DEFAULT_FAKE_SETS, installFakeMirror } from './helpers/fakeMirror31'
import { buildOsz, TITLE, VERSION } from './helpers/results46'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const
const PORTRAIT = { name: 'portrait', width: 390, height: 844 } as const
const LANDSCAPE = { name: 'landscape', width: 844, height: 390 } as const
const DESKTOP = { name: 'desktop', width: 1280, height: 720 } as const

const SHOT_DIR = process.env.OW_192C_SHOTS

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`) })
}

async function newPage(browser: Browser, baseURL: string, vp: { width: number; height: number }, touch: boolean): Promise<Page> {
  const origin = new URL(baseURL).origin
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...(touch ? PHONE : {}), storageState: firstRunDismissedStorage(origin), baseURL })
  return context.newPage()
}

type Box = { x: number; y: number; w: number; h: number } | null

/** 一次 evaluate 读一批元素的 `getBoundingClientRect`（键以 `css:` 开头按 CSS 选择器，否则按 testid）。 */
async function boxes(page: Page, keys: readonly string[]): Promise<Record<string, Box>> {
  return page.evaluate((list) => {
    const out: Record<string, { x: number; y: number; w: number; h: number } | null> = {}
    for (const key of list) {
      const el = key.startsWith('css:') ? document.querySelector(key.slice(4)) : document.querySelector(`[data-testid="${key}"]`)
      if (!el) {
        out[key] = null
        continue
      }
      const r = el.getBoundingClientRect()
      out[key] = { x: r.left, y: r.top, w: r.width, h: r.height }
    }
    return out
  }, keys as string[])
}

function must(b: Box, name: string): NonNullable<Box> {
  expect(b, `${name} 不在页面上`).not.toBeNull()
  return b!
}

function intersects(a: NonNullable<Box>, b: NonNullable<Box>): boolean {
  return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
}

function expectInViewport(b: NonNullable<Box>, name: string, vw: number, vh: number): void {
  expect.soft(b.x, `${name} 左缘出视口`).toBeGreaterThanOrEqual(-0.5)
  expect.soft(b.y, `${name} 上缘出视口`).toBeGreaterThanOrEqual(-0.5)
  expect.soft(b.x + b.w, `${name} 右缘出视口`).toBeLessThanOrEqual(vw + 0.5)
  expect.soft(b.y + b.h, `${name} 下缘出视口`).toBeLessThanOrEqual(vh + 0.5)
}

function expectTapTarget(b: NonNullable<Box>, name: string): void {
  expect.soft(b.w, `${name} 宽不足 44`).toBeGreaterThanOrEqual(44 - 0.5)
  expect.soft(b.h, `${name} 高不足 44`).toBeGreaterThanOrEqual(44 - 0.5)
}

/** 详情卡里 CS / AR / OD / HP（各模式的难度数值）的数字：一次 evaluate 读齐，每个数字的矩形整个落在详情卡（标题楔形）内、也在左列的可见区里，
 *  中心点命中它自己（没有被别的层盖住），不和筛选栏（搜索框、筛选钮）相交。 */
async function expectStatValuesVisible(page: Page, where: string): Promise<void> {
  const r = await page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: b.left, y: b.top, w: b.width, h: b.height }
    }
    const values = [...document.querySelectorAll('[data-testid="difficulty-stats"] .ss-stat')].map((stat) => {
      const v = stat.querySelector('strong')!
      const b = v.getBoundingClientRect()
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      const over = hit === null ? 'null' : `${hit.tagName.toLowerCase()}${hit.getAttribute('data-testid') ? `[${hit.getAttribute('data-testid')}]` : ''}.${String(hit.getAttribute('class') ?? '').split(' ').join('.')}`
      return { stat: stat.getAttribute('data-stat') ?? '', text: v.textContent ?? '', box: box(v)!, hit: hit !== null && (hit === v || v.contains(hit)), over }
    })
    return {
      values,
      card: box(document.querySelector('[data-testid="title-wedge"]')),
      col: box(document.querySelector('[data-testid="song-select-left"]')),
      controls: box(document.querySelector('[data-testid="song-select-controls"]')),
      search: box(document.querySelector('[data-testid="search-input"]')),
      filter: box(document.querySelector('[data-testid="filter-toggle"]')),
    }
  })
  expect(r.values.length, `${where}：难度数值不足 4 项`).toBeGreaterThanOrEqual(4)
  const card = must(r.card, `${where} 详情卡`)
  const col = must(r.col, `${where} 左列`)
  const inside = (a: NonNullable<Box>, b: NonNullable<Box>) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5
  for (const v of r.values) {
    const name = `${where}：${v.stat} 的数值 ${v.text} ${JSON.stringify(v.box)}`
    expect.soft(v.box.h, `${name} 没有高`).toBeGreaterThan(0)
    expect.soft(inside(v.box, card), `${name} 不在详情卡 ${JSON.stringify(card)} 内`).toBe(true)
    expect.soft(inside(v.box, col), `${name} 被左列的可见区 ${JSON.stringify(col)} 裁掉`).toBe(true)
    expect.soft(v.hit, `${name} 被别的层（${v.over}）盖住`).toBe(true)
    for (const [k, b] of [['筛选栏', r.controls], ['搜索框', r.search], ['筛选钮', r.filter]] as const) expect.soft(intersects(v.box, must(b, k)), `${name} 与${k} ${JSON.stringify(b)} 相交`).toBe(false)
  }
}

async function dismissNotifications(page: Page): Promise<void> {
  for (const b of await page.getByTestId('notification-item').getByTestId('notification-dismiss').all()) await b.click({ timeout: 2000 }).catch(() => {})
}

test('@core #192 U3 竖屏选歌页：空库「在线找谱」开找谱、「去漫游」进漫游台；页脚五钮（含开始）在视口内、互不相交、≥44；筛选收进抽屉（× 与点背景都能关）；Mods 盖过提示横幅、卡片全宽、页脚不相交；找谱全宽、筛选默认收起、能关；列表占视口高六成以上', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const vw = PORTRAIT.width
  const vh = PORTRAIT.height
  const page = await newPage(browser, baseURL!, PORTRAIT, true)
  await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
  await gotoSongSelect(page)

  // 空库：主列没有一整段空白，导入入口在视口内。
  await expect(page.getByTestId('song-select')).toHaveAttribute('data-library', 'empty')
  await expect(page.getByTestId('song-select')).toHaveAttribute('data-phone-layout', 'portrait')
  const empty = await boxes(page, ['empty-library-import', 'empty-library-browse', 'empty-library-roam', 'filter-toggle'])
  for (const k of ['empty-library-browse', 'empty-library-roam', 'empty-library-import'] as const) {
    expectInViewport(must(empty[k], k), k, vw, vh)
    expectTapTarget(empty[k]!, k)
  }
  expectTapTarget(must(empty['filter-toggle'], '筛选钮'), '筛选钮')
  // 空库的两个主出口：「在线找谱」打开找谱浮层（关掉回到选歌页）；「去漫游」进漫游台（选歌页退出）。
  await page.getByTestId('empty-library-browse').click()
  await expect(page.getByTestId('beatmap-listing')).toBeVisible()
  await page.getByTestId('listing-close').click()
  await expect(page.getByTestId('beatmap-listing')).toBeHidden()
  await page.getByTestId('empty-library-roam').click()
  await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('song-select')).toHaveCount(0, { timeout: 10_000 })
  await gotoSongSelect(page)
  await expect(page.getByTestId('song-select')).toHaveAttribute('data-library', 'empty')

  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 20_000 })
  await dismissNotifications(page)
  await expect(page.getByTestId('footer-play')).toBeEnabled({ timeout: 10_000 })
  // 选中谱面时详情卡的难度数值完整可见（提示横幅在场）。
  await page.waitForTimeout(700) // 详情卡进场（600 ms）走完
  await expectStatValuesVisible(page, '提示横幅在场')

  // 页脚：返回、Mods、随机、选项、开始；竖屏不画 logo（被切成半个圆的那颗）。
  const footerKeys = ['footer-back', 'footer-mods', 'css:.ss-footer-button-random', 'footer-options', 'footer-play'] as const
  const footer = await boxes(page, [...footerKeys, 'filter-toggle', 'sort-select', 'star-range', 'song-select-logo'])
  const footerBoxes = footerKeys.map((k) => must(footer[k], k))
  footerKeys.forEach((k, i) => {
    expectInViewport(footerBoxes[i], k, vw, vh)
    expectTapTarget(footerBoxes[i], k)
  })
  for (let i = 0; i < footerBoxes.length; i++) for (let j = i + 1; j < footerBoxes.length; j++) expect.soft(intersects(footerBoxes[i], footerBoxes[j]), `${footerKeys[i]} 与 ${footerKeys[j]} 相交`).toBe(false)
  // 竖屏不占用共享 logo：页脚右下的 facade 不占位，共享 logo 淡出（或者整颗都在视口内，不被切成半个圆）。
  expect.soft(must(footer['song-select-logo'], 'logo facade').w, '竖屏页脚还给 logo 留了位置').toBe(0)
  await expect
    .poll(
      () =>
        page.evaluate((size) => {
          const logo = document.querySelector('[data-testid="menu-logo"]')
          if (!logo) return 'ok'
          let alpha = 1
          for (let el: Element | null = logo; el; el = el.parentElement) {
            const cs = getComputedStyle(el)
            if (cs.display === 'none' || cs.visibility === 'hidden') return 'ok'
            alpha *= parseFloat(cs.opacity)
          }
          if (alpha < 0.05) return 'ok'
          const r = logo.getBoundingClientRect()
          return r.left >= 0 && r.top >= 0 && r.right <= size.w && r.bottom <= size.h ? 'ok' : `logo 出视口：${r.left},${r.top},${r.right},${r.bottom} alpha ${alpha}`
        }, { w: vw, h: vh }),
      { timeout: 5000 },
    )
    .toBe('ok')
  // 星级、排序、分组不在主页面上，收进了抽屉。
  expect(footer['sort-select'], '排序下拉还在主页面上').toBeNull()
  expect(footer['star-range'], '星级滑条还在主页面上').toBeNull()

  // 筛选抽屉：× 关、点背景关；里面的控件 ≥44。
  await page.getByTestId('filter-toggle').click()
  await expect(page.getByTestId('filter-sheet')).toBeVisible()
  // 等抽屉升起停稳（连续两次读到同一个顶边）再量。
  let lastTop = Number.NaN
  await expect
    .poll(async () => {
      const top = (await boxes(page, ['filter-sheet']))['filter-sheet']?.y ?? Number.NaN
      const still = top === lastTop
      lastTop = top
      return still
    }, { intervals: [100] })
    .toBe(true)
  const sheet = await boxes(page, ['filter-sheet-close', 'css:[data-testid="filter-sheet-controls"] [data-testid="sort-select"]', 'sort-direction', 'css:[data-testid="filter-sheet-controls"] [data-testid="group-select"]'])
  for (const [k, b] of Object.entries(sheet)) {
    expectTapTarget(must(b, k), k)
    expectInViewport(b!, k, vw, vh)
  }
  await page.getByTestId('filter-sheet-close').click()
  await expect(page.getByTestId('filter-sheet')).toBeHidden()
  await page.getByTestId('filter-toggle').click()
  await expect(page.getByTestId('filter-sheet')).toBeVisible()
  await page.getByTestId('filter-sheet-backdrop').click({ position: { x: vw / 2, y: 120 } })
  await expect(page.getByTestId('filter-sheet')).toBeHidden()

  // Mods：提示横幅在场时整块盖在它上面（横幅中心点命中的是 Mods 浮层）；卡片全宽；「全部取消」与「Ranked 倍率」不相交，两者 ≥44。
  await expect(page.getByTestId('mode-fit-banner')).toBeVisible()
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'open', { timeout: 5000 })
  const modsHit = await page.evaluate(() => {
    const banner = document.querySelector('[data-testid="mode-fit-banner"]')!.getBoundingClientRect()
    const hit = document.elementFromPoint(banner.left + banner.width / 2, banner.top + banner.height / 2)
    return hit?.closest('[data-testid="mods-overlay"]') !== null
  })
  expect(modsHit, '提示横幅的中心点上不是 Mods 浮层（浮层在横幅底下）').toBe(true)
  const mods = await boxes(page, ['mods-overlay', 'mod-chip-hd', 'mod-deselect-all', 'mod-ranking-status', 'mod-preset-column', 'footer-mods-close', 'footer-mods'])
  const overlay = must(mods['mods-overlay'], 'Mods 浮层')
  expectInViewport(overlay, 'Mods 浮层', vw, vh)
  expect.soft(must(mods['mod-chip-hd'], 'HD 卡').w, 'Mod 卡没有占满宽').toBeGreaterThanOrEqual(vw * 0.8)
  const presets = must(mods['mod-preset-column'], '预设栏')
  expect.soft(presets.w, '预设栏不是顶部横条').toBeGreaterThanOrEqual(vw * 0.8)
  expect.soft(presets.h, '预设栏太高').toBeLessThanOrEqual(vh * 0.15)
  const deselect = must(mods['mod-deselect-all'], '全部取消')
  const ranking = must(mods['mod-ranking-status'], 'Ranked 倍率')
  expect.soft(intersects(deselect, ranking), '「全部取消」与「Ranked 倍率」相交').toBe(false)
  expect.soft(intersects(deselect, must(mods['footer-mods'], 'footer-mods')), '「全部取消」压在 Mods 钮上').toBe(false)
  for (const k of ['mod-deselect-all', 'mod-ranking-status', 'footer-mods-close'] as const) {
    expectTapTarget(mods[k]!, k)
    expectInViewport(mods[k]!, k, vw, vh)
  }
  await page.getByTestId('mod-chip-hd').click()
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'exiting')
  await expect(page.getByTestId('footer-mods-badge')).toHaveText('1')

  // 找谱：全宽，筛选默认收起、点开出现，× 关。
  await page.getByTestId('toolbar-listing-toggle').click()
  await expect(page.getByTestId('beatmap-listing')).toBeVisible()
  await expect(page.locator('#listing-filter-rows')).toHaveCount(0)
  await expect(page.getByTestId('listing-filter-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('listing-download').first()).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(800) // 浮层升起
  const listing = await boxes(page, ['css:.listing-panel', 'listing-close', 'listing-filter-toggle', 'css:[data-testid="listing-download"]'])
  const panel = must(listing['css:.listing-panel'], '找谱面板')
  expect.soft(panel.x, '找谱面板没贴左缘').toBeLessThanOrEqual(0.5)
  expect.soft(panel.w, '找谱面板不是全宽').toBeGreaterThanOrEqual(vw - 1)
  for (const k of ['listing-close', 'listing-filter-toggle', 'css:[data-testid="listing-download"]'] as const) {
    expectTapTarget(must(listing[k], k), k)
    expectInViewport(listing[k]!, k, vw, vh)
  }
  await page.getByTestId('listing-filter-toggle').click()
  await expect(page.locator('#listing-filter-rows')).toBeVisible()
  await page.getByTestId('listing-close').click()
  await expect(page.getByTestId('beatmap-listing')).toBeHidden()

  // 列表的高：横幅收起后，从列表顶到页脚顶不少于视口高的 60%。
  await page.getByTestId('mode-fit-banner-dismiss').click()
  await expect(page.getByTestId('mode-fit-banner')).toBeHidden()
  await page.waitForTimeout(500)
  const list = await boxes(page, ['beatmap-sets', 'css:.ss-footer', 'song-select-controls'])
  const listBox = must(list['beatmap-sets'], '曲目列表')
  const footerTop = must(list['css:.ss-footer'], '页脚').y
  const controls = must(list['song-select-controls'], '筛选栏')
  expect.soft(listBox.y, '列表顶压在筛选栏底下').toBeGreaterThanOrEqual(controls.y + controls.h - 0.5)
  expect.soft((Math.min(listBox.y + listBox.h, footerTop) - listBox.y) / vh, '列表不足视口高的 60%').toBeGreaterThanOrEqual(0.6)
  await expectStatValuesVisible(page, '提示横幅收起')
  await page.context().close()
})

test('@core #192 U3 竖屏游玩与结算：分数、准确率、连击、时间的字不小于下限，连击不压时间；结算各块不出视口左右缘，重试与返回在视口内、≥44', async ({ browser, baseURL }) => {
  test.setTimeout(150_000)
  const vw = PORTRAIT.width
  const vh = PORTRAIT.height
  const page = await newPage(browser, baseURL!, PORTRAIT, true)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: '192c.osz', mimeType: 'application/octet-stream', buffer: buildOsz(919200) }])
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 20_000 })
  await dismissNotifications(page)
  await selectDifficulty(page, { set: TITLE, version: VERSION })
  await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
  await expect(page.getByTestId('hud-root')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('hud-root')).toHaveAttribute('data-phone-layout', 'portrait')
  await page.waitForTimeout(2500)

  const hud = await page.evaluate(() => {
    const q = (sel: string) => document.querySelector(sel)
    const rect = (sel: string) => {
      const r = q(sel)?.getBoundingClientRect()
      return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
    }
    const cellH = (sel: string) => {
      const cells = [...document.querySelectorAll(`${sel} svg`)].map((e) => e.getBoundingClientRect().height)
      return cells.length > 0 ? Math.max(...cells) : 0
    }
    const font = (sel: string) => (q(sel) ? parseFloat(getComputedStyle(q(sel)!).fontSize) : 0)
    return {
      scoreDigit: cellH('[data-testid="hud-score-box"]'),
      accuracyDigit: cellH('[data-testid="hud-accuracy"]'),
      comboDigit: cellH('[data-testid="hud-combo-box"]'),
      comboLabel: font('[data-testid="hud-combo-box"] .label'),
      accuracyLabel: font('[data-testid="hud-accuracy-box"] .label'),
      time: font('[data-testid="hud-song-progress-info"]'),
      health: rect('[data-testid="hud-health-fill"]'),
      combo: rect('[data-testid="hud-combo-box"]'),
      info: rect('[data-testid="hud-song-progress-info"]'),
    }
  })
  expect.soft(hud.scoreDigit, '分数的数码管字太小').toBeGreaterThanOrEqual(15.5)
  expect.soft(hud.accuracyDigit, '准确率的数码管字太小').toBeGreaterThanOrEqual(15.5)
  expect.soft(hud.comboDigit, '连击的数码管字太小').toBeGreaterThanOrEqual(15.5)
  expect.soft(hud.comboLabel, '连击标签太小').toBeGreaterThanOrEqual(10)
  expect.soft(hud.accuracyLabel, '准确率标签太小').toBeGreaterThanOrEqual(10)
  expect.soft(hud.time, '歌曲进度的时间太小').toBeGreaterThanOrEqual(13)
  expect.soft(must(hud.health, '血条').h, '血条太细').toBeGreaterThanOrEqual(5)
  expect.soft(intersects(must(hud.combo, '连击'), must(hud.info, '时间')), '连击压在歌曲进度的时间上').toBe(false)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
  await expect(page.getByTestId('results')).toHaveAttribute('data-phone-layout', 'portrait')
  await page.waitForTimeout(1500)
  const results = await boxes(page, ['results-retry', 'results-back', 'results-replay', 'css:.bm-wedge', 'results-title', 'results-played-on', 'results-hero', 'results-pane-judgements', 'css:.carousel-wrap'])
  for (const k of ['results-retry', 'results-back', 'results-replay'] as const) {
    expectTapTarget(must(results[k], k), k)
    expectInViewport(results[k]!, k, vw, vh)
  }
  expect.soft(intersects(results['results-retry']!, results['results-back']!), '重试与返回相交').toBe(false)
  expect.soft(intersects(results['results-retry']!, results['results-replay']!), '重试与回放相交').toBe(false)
  for (const k of ['css:.bm-wedge', 'results-title', 'results-hero', 'results-pane-judgements', 'css:.carousel-wrap'] as const) {
    const b = must(results[k], k)
    expect.soft(b.x, `${k} 左缘出视口`).toBeGreaterThanOrEqual(-0.5)
    expect.soft(b.x + b.w, `${k} 右缘出视口`).toBeLessThanOrEqual(vw + 0.5)
  }
  // 「游玩于」一行不被挤成一字一行（旧版在竖屏只剩一个字宽）。
  const playedOn = must(results['results-played-on'], '游玩于')
  expect.soft(playedOn.w, '「游玩于」被挤窄').toBeGreaterThanOrEqual(150)
  expect.soft(playedOn.h, '「游玩于」折成多行').toBeLessThanOrEqual(40)
  await page.context().close()
})

test.describe('截图', () => {
  test.skip(!SHOT_DIR, '只在 OW_192C_SHOTS 设了目录时跑')
  for (const vp of [PORTRAIT, LANDSCAPE, DESKTOP]) {
    test(`截图 ${vp.name}`, async ({ browser, baseURL }) => {
      test.setTimeout(240_000)
      const touch = vp !== DESKTOP
      const page = await newPage(browser, baseURL!, vp, touch)
      await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
      await gotoSongSelect(page)
      await page.waitForTimeout(800)
      await shot(page, `${vp.name}-ss-empty`)
      await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
      await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('osz-file-input').setInputFiles([{ name: '192c.osz', mimeType: 'application/octet-stream', buffer: buildOsz(919200) }])
      await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(1)
      await dismissNotifications(page)
      await page.waitForTimeout(1200)
      await shot(page, `${vp.name}-ss-populated`)
      if (touch) {
        await page.getByTestId('filter-toggle').click()
        await page.waitForTimeout(700)
        await shot(page, `${vp.name}-filter-sheet`)
        await page.getByTestId('filter-sheet-close').click()
        await page.waitForTimeout(500)
      }

      await page.getByTestId('footer-mods').click()
      await page.waitForTimeout(1000)
      await page.getByTestId('mod-chip-hd').click()
      await page.getByTestId('mod-chip-dt').click()
      await page.waitForTimeout(600)
      await shot(page, `${vp.name}-mods`)
      await page.getByTestId('footer-mods-close').click()
      await page.waitForTimeout(800)
      await shot(page, `${vp.name}-ss-with-mods`)
      await page.getByTestId('footer-mods').click()
      await page.waitForTimeout(800)
      await page.getByTestId('mod-deselect-all').click()
      await page.getByTestId('footer-mods-close').click()
      await page.waitForTimeout(800)

      await page.getByTestId('toolbar-listing-toggle').click()
      await expect(page.getByTestId('beatmap-listing')).toBeVisible()
      await page.waitForTimeout(2000)
      await shot(page, `${vp.name}-listing`)
      if (vp === PORTRAIT) {
        await page.getByTestId('listing-filter-toggle').click()
        await page.waitForTimeout(400)
        await shot(page, `${vp.name}-listing-filters`)
      }
      await page.keyboard.press('Escape')
      await page.waitForTimeout(800)

      await selectDifficulty(page, { set: TITLE, version: VERSION })
      await expect(difficultyRow(page, VERSION).getByTestId('start-difficulty')).toBeVisible({ timeout: 20_000 })
      await page.waitForTimeout(600)
      await shot(page, `${vp.name}-ss-selected`)
      if (vp === PORTRAIT) {
        await page.getByTestId('details-tab').evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
        await page.waitForTimeout(300)
        await shot(page, `${vp.name}-ss-selected-tabs`)
        await page.getByTestId('song-select-left').evaluate((el) => (el.scrollTop = 0))
      }
      await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
      await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(4500)
      await shot(page, `${vp.name}-hud`)
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
      await page.waitForTimeout(3500)
      await shot(page, `${vp.name}-results`)
      await page.context().close()
    })
  }
})
