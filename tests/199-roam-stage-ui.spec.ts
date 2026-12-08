// #199 漫游台的视觉三项：开始钮里的下载进度贴着斜切左缘（2）、全屏封面先铺模糊的小图再淡入大图（3）、选歌页与漫游台共用一个 ScreenFooter（5）。
// 全部走 `tests/helpers/fakeMirror31.ts` 的假镜像，没有真实网络；每条末尾断言没有页面错误、没有越界请求。
import { expect, type Page, type Route } from '@playwright/test'
import { test } from './helpers/seededTest'
import { enterRoamFromMainMenu, gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { DEFAULT_FAKE_SETS, ROAM_FAKE_SETS, installFakeMirror } from './helpers/fakeMirror31'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(120_000)

const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const

/** 官方大图（`covers/fullsize.jpg`）的请求在这里扣住，放行后交给假镜像原来的处理器（后登记的路由先匹配）。 */
async function holdFullsizeCovers(page: Page): Promise<{ held: () => number[]; release: (setId: number) => void }> {
  const waiting = new Map<number, Route[]>()
  const released = new Set<number>()
  await page.route(/\/beatmaps\/\d+\/covers\/fullsize\.jpg/, async (route) => {
    const id = Number(/\/beatmaps\/(\d+)\//.exec(route.request().url())?.[1] ?? 0)
    if (released.has(id)) return route.fallback()
    waiting.set(id, [...(waiting.get(id) ?? []), route])
  })
  return {
    held: () => [...waiting.keys()],
    release: (id) => {
      released.add(id)
      for (const r of waiting.get(id) ?? []) void r.fallback()
      waiting.delete(id)
    },
  }
}

/** 封面两层此刻的样子（一次 evaluate 读完）。 */
async function coverLayers(page: Page) {
  return page.evaluate(() => {
    const read = (sel: string) => {
      const el = document.querySelector<HTMLImageElement>(sel)
      if (!el) return null
      const cs = getComputedStyle(el)
      let opacity = 1
      for (let e: Element | null = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
      return { src: el.currentSrc || el.src, opacity, filter: cs.filter, transform: cs.transform, complete: el.complete, natural: el.naturalWidth, display: cs.display, visibility: cs.visibility }
    }
    return { base: read('[data-testid="roam-cover-base"]'), full: read('[data-testid="roam-cover"]'), setId: Number(document.querySelector('[data-testid="roam-card"]')?.getAttribute('data-set-id') ?? 0) }
  })
}

test('#199 漫游台开始钮：下载中的进度填充从斜切左缘贴边铺起，左边没有缝', async ({ page, baseURL }) => {
  const errors = collectPageErrors(page)
  const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
  const hold = fake.holdDownloads()
  await gotoMainMenuInitial(page)
  await enterRoamFromMainMenu(page)
  await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('roam-start').click()
  await expect(page.getByTestId('roam-start')).toHaveAttribute('data-phase', 'downloading')
  const fill = page.locator('[data-testid="roam-start"] .rs-start-progress')
  await expect(fill).toHaveCount(1)
  // 不定进度的那段来回走：停在起点（`left: 0`，正是左缝会露出来的那一帧）再量。
  const r = await page.evaluate(() => {
    const btn = document.querySelector<HTMLElement>('[data-testid="roam-start"]')!
    const bar = btn.querySelector<HTMLElement>('.rs-start-progress')!
    for (const a of bar.getAnimations()) {
      a.pause()
      a.currentTime = 0
    }
    const b = btn.getBoundingClientRect()
    // 按钮的底（`::before`）是斜切的平行四边形：用它自己的计算变换算出每一高度上的左缘。
    const cs = getComputedStyle(btn, '::before')
    const m = new DOMMatrix(cs.transform === 'none' ? undefined : cs.transform)
    const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat)
    const baseLeft = (y: number): number => b.left + ox + m.a * (0 - ox) + m.c * (y - oy) + m.e
    // 读法一（布局引擎的包围盒）：填充是同一个斜切的平行四边形，包围盒的左缘是它左下角的 x、上下缘是按钮的上下缘。
    const fr = bar.getBoundingClientRect()
    // 读法二（命中测试，走填充真实的变换后形状）：按钮斜切左缘往里 3 px 的点，在三个高度上都落在填充里。
    // （Chromium 对斜切元素的命中边缘有约 1 px 的出入，所以往里取 3 px，不拿命中测试去量亚像素的距离。）
    const inside = [0.2, 0.5, 0.8].map((f) => ({ f, hit: document.elementsFromPoint(baseLeft(b.height * f) + 3, b.top + b.height * f).includes(bar) }))
    return {
      button: { top: b.top, bottom: b.bottom },
      fill: { left: fr.left, top: fr.top, bottom: fr.bottom },
      baseBottomLeft: baseLeft(b.height),
      inside,
      before: { transform: cs.transform, origin: cs.transformOrigin },
    }
  })
  const where = JSON.stringify(r)
  expect(Math.abs(r.fill.left - r.baseBottomLeft), `填充左下角 ${r.fill.left} 与按钮斜切左下角 ${r.baseBottomLeft} 的距离；${where}`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(r.fill.top - r.button.top), `填充顶边贴着按钮顶边；${where}`).toBeLessThanOrEqual(0.5)
  expect(Math.abs(r.fill.bottom - r.button.bottom), `填充底边贴着按钮底边；${where}`).toBeLessThanOrEqual(0.5)
  for (const row of r.inside) expect(row.hit, `高度 ${row.f}：斜切左缘往里 3 px 就是填充（没有缝）；${where}`).toBe(true)
  hold.release()
  expect(fake.strayRequests).toEqual([])
  expect(errors).toEqual([])
  // 拔线：`.rs-start-progress` 的 `transform-origin` 换回 `bottom left` ⇒ 填充整体右移 (h / 2)·0.2 ≈ 5 px：左下角差 5 px，半高以下往里 3 px 的点落在缝里，红。
})

test('#199 漫游台封面：先铺模糊放大的小图，大图隐藏加载、解码完再淡入；换卡后旧卡的大图不盖到新卡上', async ({ page, baseURL }) => {
  const errors = collectPageErrors(page)
  const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
  const covers = await holdFullsizeCovers(page)
  await gotoMainMenuInitial(page)
  await enterRoamFromMainMenu(page)
  const current = page.getByTestId('roam-card')
  await expect(current).toBeVisible({ timeout: 20_000 })
  const first = Number(await current.getAttribute('data-set-id'))
  await expect.poll(() => covers.held(), { timeout: 10_000 }).toContain(first)

  // 大图扣着：小图（官方 `covers/card.jpg`）已铺上、模糊并放大一点；大图在 DOM 里但完全透明。
  await expect
    .poll(async () => {
      const b = (await coverLayers(page)).base
      return b !== null && b.natural > 0 && b.opacity === 1
    }, { timeout: 10_000 })
    .toBe(true)
  const waiting = await coverLayers(page)
  expect(waiting.base!.src).toMatch(new RegExp(`/beatmaps/${first}/covers/card\\.jpg`))
  expect(waiting.base!.filter).toMatch(/blur\(/)
  const scale = Number(/^matrix\(([^,]+),/.exec(waiting.base!.transform)?.[1] ?? 1)
  expect(scale, '小图放大一点（盖住模糊的边）').toBeGreaterThan(1.02)
  expect(scale).toBeLessThan(1.2)
  expect(waiting.full, '大图在隐藏状态下加载').not.toBeNull()
  expect(waiting.full!.src).toMatch(new RegExp(`/beatmaps/${first}/covers/fullsize\\.jpg`))
  expect(waiting.full!.opacity, '大图没加载完之前看不见').toBe(0)

  // 放行：加载、解码完才淡入，最后不透明。
  covers.release(first)
  await expect.poll(async () => (await coverLayers(page)).full?.opacity ?? -1, { timeout: 10_000 }).toBe(1)
  const shown = await coverLayers(page)
  expect(shown.full!.complete && shown.full!.natural > 0, '淡入的是加载完的图').toBe(true)

  // 换卡：新卡的大图也扣着；这时放行旧卡（再进一次同一地址的请求不会有，旧卡的结果只可能来自已经扣住的那次）——新卡上始终是自己的小图、自己的大图（透明）。
  await page.getByTestId('roam-another').click()
  await expect.poll(async () => Number(await current.getAttribute('data-set-id')), { timeout: 20_000 }).not.toBe(first)
  const second = Number(await current.getAttribute('data-set-id'))
  await expect.poll(() => covers.held(), { timeout: 10_000 }).toContain(second)
  const after = await coverLayers(page)
  expect(after.base!.src).toMatch(new RegExp(`/beatmaps/${second}/covers/card\\.jpg`))
  expect(after.full!.src).toMatch(new RegExp(`/beatmaps/${second}/covers/fullsize\\.jpg`))
  expect(after.full!.opacity, '新卡的大图还没好，不显示').toBe(0)
  covers.release(second)
  await expect.poll(async () => (await coverLayers(page)).full?.opacity ?? -1, { timeout: 10_000 }).toBe(1)
  expect((await coverLayers(page)).full!.src).toMatch(new RegExp(`/beatmaps/${second}/covers/`))
  expect(fake.strayRequests).toEqual([])
  expect(errors).toEqual([])
})

test('#199 漫游台封面：大图全部失败时停在模糊的小图上，并记一条错误', async ({ page, baseURL }) => {
  const errors = collectPageErrors(page)
  const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
  // 官方大图两张（fullsize、cover@2x）与回退地址都失败；小图（card.jpg）照常。
  fake.failOfficialCovers(/\/covers\/(fullsize|cover@2x)\.jpg$/)
  fake.failFallbackCovers(true)
  await gotoMainMenuInitial(page)
  await enterRoamFromMainMenu(page)
  const current = page.getByTestId('roam-card')
  await expect(current).toBeVisible({ timeout: 20_000 })
  const id = Number(await current.getAttribute('data-set-id'))
  await expect.poll(() => fake.fallbackCoverRequests.filter((u) => u.endsWith(`/${id}`)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(() => errors.some((e) => e.includes('[roam]') && e.includes('cover')), { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => (await coverLayers(page)).base?.opacity ?? 0, { message: '小图淡入走完' }).toBe(1)
  const layers = await coverLayers(page)
  expect(layers.base!.src).toMatch(new RegExp(`/beatmaps/${id}/covers/card\\.jpg`))
  expect(layers.base!.opacity).toBe(1)
  expect(layers.base!.filter).toMatch(/blur\(/)
  expect(layers.full === null || layers.full.opacity === 0, '没有大图盖上来').toBe(true)
  expect(fake.strayRequests).toEqual([])
  expect(errors.filter((e) => !(e.includes('[roam]') && e.includes('cover')))).toEqual([])
})

/** 底栏、返回钮此刻的矩形（同一时刻一次读完）。 */
async function footerGeometry(page: Page, backTestId: string) {
  return page.evaluate((backId) => {
    const rect = (el: Element | null) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: b.x, y: b.y, w: b.width, h: b.height }
    }
    const footers = [...document.querySelectorAll('[data-screen-footer]')]
    return { count: footers.length, footer: rect(footers[0] ?? null), back: rect(document.querySelector(`[data-testid="${backId}"]`)) }
  }, backTestId)
}

const VIEWPORTS = [
  { name: 'desktop-1280', width: 1280, height: 720, phone: false },
  { name: 'landscape-844', width: 844, height: 390, phone: true },
  { name: 'portrait-390', width: 390, height: 844, phone: true },
] as const

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, ...(vp.phone ? PHONE : {}) })

    test(`${vp.name === 'desktop-1280' ? '@core ' : ''}#199 ${vp.name}：选歌页与漫游台是同一个底栏：高度、顶边、返回钮的矩形一致`, async ({ page, baseURL }) => {
      const errors = collectPageErrors(page)
      const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
      await gotoSongSelect(page)
      const select = await footerGeometry(page, 'footer-back')
      // 选歌页的返回钮回到主菜单，再从主菜单进漫游台（同一个页面、同一个视口）。
      await page.getByTestId('footer-back').click()
      await expect(page.getByTestId('song-select')).toHaveCount(0, { timeout: 10_000 })
      await enterRoamFromMainMenu(page)
      await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
      const roam = await footerGeometry(page, 'roam-back')
      expect(select.count, '选歌页上只有一个共享底栏').toBe(1)
      expect(roam.count, '漫游台上只有一个共享底栏').toBe(1)
      const s = select.footer!
      const r = roam.footer!
      expect(Math.abs(s.h - r.h), `底栏高度：选歌页 ${s.h}，漫游台 ${r.h}`).toBeLessThanOrEqual(0.5)
      expect(Math.abs(s.y - r.y), `底栏顶边：选歌页 ${s.y}，漫游台 ${r.y}`).toBeLessThanOrEqual(0.5)
      expect(s.y + s.h, '底栏贴着视口底').toBeCloseTo(vp.height, 0)
      for (const k of ['x', 'y', 'w', 'h'] as const) {
        expect(Math.abs(select.back![k] - roam.back![k]), `返回钮 ${k}：选歌页 ${JSON.stringify(select.back)}，漫游台 ${JSON.stringify(roam.back)}`).toBeLessThanOrEqual(0.5)
      }
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
    })
  })
}
