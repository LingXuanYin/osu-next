// 49k：集合面板展开时的折角——官方 `PanelBeatmapSet` 的结构：面板最底层是背景层（展开时整块淡入白色），左侧一条折角图标容器（收起宽 0、展开宽 18、高 22、内含 8 单位的右向 chevron），
// 内容区（谱面背景图 + 标题 / 艺术家 / 色块条，自带圆角）的左缘 = 图标容器当前宽度，所以展开后露出一条与面板同高、宽 18 的白条，背景图与文字都在白条右边
// （`Panel.cs:108-136,350-354`、`PanelBeatmapSet.cs:93-112,181-193`，`pinned-b11b274d`）。
//
// 旧版是浮在中间的 20×20 单位白方块、谱面背景图铺到折角下面，白方块压在艺术家行左侧（43n 报告的现象）。
// 判据是渲染后读出来的：白条与面板上下沿重合、宽 18u、背景图与文字的左缘都在白条右边、横向不重叠；收起后白条宽 0、背景图左缘 = 面板左缘；
// 动效读浏览器真正在跑的 CSS 过渡（时长 / 缓动 / 起止值），把过渡暂停并拨到指定时刻读计算样式，对着官方缓动公式（本文件独立写一遍，不 import 产品的）取点核对。
//
// 拔线：`.ss-set-chevron` 退回浮在中间的 20u 方块（无 `set-fold-bg` / `set-content`）→ 第一组整组红（选不到元素）；
// 折角宽的过渡不用 `--ss-elastic-quarter`（退回 OutQuint）→ 展开动效里 `linear()` 与过冲两条红；内容区不是 flex 兄弟、背景图铺到白条下 → 「背景图左缘 ≥ 白条右缘」红。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary } from './helpers/songSelect43m'
import { setPanel } from './helpers/songSelect43o'
import { SET_A, SET_B, bgOsz, screenshotPixels, type BgSet } from './helpers/songSelect43q'

/** 带背景图、标题特别长的集合：折角旁的文字被省略号截断时也不能压到白条。 */
const SET_LONG: BgSet = {
  key: 'L',
  setId: 877104,
  title: '49k A very long beatmap set title that must not reach under the white fold strip of the expanded panel',
  bg: { file: 'l-bg.png', colours: [[30, 120, 200], [200, 80, 160], [40, 180, 120], [230, 190, 60]] },
}
const SETS = [SET_A, SET_B, SET_LONG] as const

// 官方参数（`PanelBeatmapSet.cs:94-106,177-193`，`DURATION = 400`，`Panel.cs:35`）：独立写一遍。
const STRIP_UNITS = 18
const ICON_HEIGHT_UNITS = 22
const CHEVRON_UNITS = 8
const OUT_QUINT_CSS = 'cubic-bezier(0.23, 1, 0.32, 1)'

const outQuint = (t: number): number => 1 - Math.pow(1 - t, 5)
/** `DefaultEasingFunction.cs:132-133`（`pinned-framework-2026.629.0`）。 */
function outElasticQuarter(t: number): number {
  const c = (2 * Math.PI) / 0.3
  const c2 = 0.3 / 4
  const offset = Math.pow(2, -10) * Math.sin((0.25 - c2) * c)
  return Math.pow(2, -10 * t) * Math.sin((0.25 * t - c2) * c) + 1 - offset * t
}

async function openSets(page: Page): Promise<string[]> {
  const errors = collectPageErrors(page)
  await openLibrary(page, SETS.map((s) => bgOsz(s)), SETS.length)
  for (const set of SETS) await expect(setPanel(page, set.title).first().locator('[data-testid="set-background"]')).toHaveAttribute('data-bg-state', 'image', { timeout: 20_000 })
  return errors
}

const readU = (page: Page): Promise<number> => page.getByTestId('song-select').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
interface PanelReading {
  panel: Box
  white: Box & { opacity: number; background: string }
  chevron: Box & { opacity: number; width: number; height: number }
  content: Box
  background: Box
  title: Box
  artist: Box
  /** 白条 = 面板左缘到内容区左缘。 */
  strip: number
  expanded: boolean
}

async function read(page: Page, title: string): Promise<PanelReading> {
  return setPanel(page, title)
    .first()
    .evaluate((panel) => {
      const box = (el: Element): { left: number; right: number; top: number; bottom: number } => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
      }
      const q = (selector: string): HTMLElement => panel.querySelector<HTMLElement>(selector)!
      const white = q('[data-testid="set-fold-bg"]')
      const chevron = q('[data-testid="set-fold-icon"]')
      const content = q('[data-testid="set-content"]')
      const p = box(panel)
      const c = box(content)
      return {
        panel: p,
        white: { ...box(white), opacity: Number.parseFloat(getComputedStyle(white).opacity), background: getComputedStyle(white).backgroundColor },
        chevron: { ...box(chevron), opacity: Number.parseFloat(getComputedStyle(chevron).opacity), width: chevron.getBoundingClientRect().width, height: chevron.getBoundingClientRect().height },
        content: c,
        background: box(q('[data-testid="set-background"]')),
        title: box(q('[data-testid="set-title"]')),
        artist: box(q('[data-testid="set-artist"]')),
        strip: c.left - p.left,
        expanded: panel.getAttribute('aria-expanded') === 'true',
      }
    })
}

/** 等集合面板的折角过渡全部走完（面板自己的 `translate` 位移不算）。 */
async function foldSettled(page: Page, title: string): Promise<void> {
  await expect
    .poll(() => setPanel(page, title).first().evaluate((panel) => panel.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition && a.transitionProperty !== 'translate' && a.transitionProperty !== 'box-shadow' && (a.effect as KeyframeEffect | null)?.target !== panel).length), { timeout: 8000 })
    .toBe(0)
}

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
]) {
  test.describe(`49k 折角 ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport })

    test('展开稳定后：白条与面板同高、宽 18u，背景图与标题 / 艺术家的左缘都在白条右边，不重叠；折角图标 22u 高、居中', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = await openSets(page)
      const u = await readU(page)
      const panels = [SET_A, SET_LONG] as const
      // 展开长标题那个：A 是导入后默认展开的，这一点会让 A 收起，所以两个都量，只量处于展开状态的。
      await setPanel(page, SET_LONG.title).first().click()
      await expect(setPanel(page, SET_LONG.title).first()).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(800)
      for (const set of panels) await foldSettled(page, set.title)
      const expandedKeys: string[] = []
      for (const set of panels) {
        const r = await read(page, set.title)
        if (!r.expanded) continue
        expandedKeys.push(set.key)
        const tag = `[${set.key} ${viewport.width}]`
        test.info().annotations.push({ type: 'fold-geometry', description: `${tag} u=${u.toFixed(3)} 面板=${(r.panel.bottom - r.panel.top).toFixed(1)}px 白条=${r.strip.toFixed(2)}px(${(r.strip / u).toFixed(2)}u) 白层 上下差=${(r.white.top - r.panel.top).toFixed(2)}/${(r.white.bottom - r.panel.bottom).toFixed(2)} 图标 ${(r.chevron.width / u).toFixed(2)}u×${(r.chevron.height / u).toFixed(2)}u` })
        // 白层 = 整块面板底层：上下沿与面板重合（±1 px）、完全不透明、纯白。
        expect(Math.abs(r.white.top - r.panel.top), `${tag} 白层上沿 = 面板上沿`).toBeLessThanOrEqual(1)
        expect(Math.abs(r.white.bottom - r.panel.bottom), `${tag} 白层下沿 = 面板下沿`).toBeLessThanOrEqual(1)
        expect(r.white.opacity, `${tag} 展开后白层不透明度`).toBe(1)
        expect(r.white.background, `${tag} 白层是白色`).toBe('rgb(255, 255, 255)')
        // 白条宽 18u（±1 px）：内容区左缘 − 面板左缘。
        expect(Math.abs(r.strip - STRIP_UNITS * u), `${tag} 白条宽 ${(r.strip / u).toFixed(2)}u 应为 18u`).toBeLessThanOrEqual(1)
        // 内容区（背景图、文字）都在白条右边。
        for (const [name, b] of [['内容区', r.content], ['谱面背景图', r.background], ['标题', r.title], ['艺术家', r.artist]] as const) {
          expect(b.left, `${tag} ${name}左缘 ≥ 白条右缘`).toBeGreaterThanOrEqual(r.panel.left + r.strip - 0.5)
        }
        // 折角图标容器：宽 = 白条宽、高 22u、垂直居中（±1 px）。
        expect(Math.abs(r.chevron.width - STRIP_UNITS * u), `${tag} 图标容器宽`).toBeLessThanOrEqual(1)
        expect(Math.abs(r.chevron.height - ICON_HEIGHT_UNITS * u), `${tag} 图标容器高 22u`).toBeLessThanOrEqual(1)
        expect(Math.abs((r.chevron.top + r.chevron.bottom) / 2 - (r.panel.top + r.panel.bottom) / 2), `${tag} 图标垂直居中`).toBeLessThanOrEqual(1)
        expect(r.chevron.opacity, `${tag} 展开后图标不透明度`).toBe(1)
      }
      expect(expandedKeys.length, '至少量到一个展开的面板').toBeGreaterThanOrEqual(1)

      // 屏幕像素：白条在面板高度上整条都是白的（图标之外的上 / 下两点），内容区不是白的。
      const expandedTitle = expandedKeys.includes('L') ? SET_LONG.title : SET_A.title
      const box = (await setPanel(page, expandedTitle).first().boundingBox())!
      const img = await screenshotPixels(page)
      const px = (x: number, y: number): number[] => img.getPixel(Math.round(x), Math.round(y)).slice(0, 3)
      for (const f of [0.15, 0.85]) {
        const [r, g, b] = px(box.x + (STRIP_UNITS * u) / 2, box.y + box.height * f) as [number, number, number]
        expect(Math.min(r, g, b), `白条 ${Math.round(f * 100)}% 高处像素 ${[r, g, b]} 应是白`).toBeGreaterThanOrEqual(245)
      }
      // 内容区：背景图上取一点，不能是白。
      const [cr, cg, cb] = px(box.x + STRIP_UNITS * u + 40 * u, box.y + box.height / 2) as [number, number, number]
      expect(Math.min(cr, cg, cb), `内容区像素 ${[cr, cg, cb]} 不是白`).toBeLessThan(235)
      expect(errors).toEqual([])
    })

    test('收起稳定后：白条宽 0、白层与图标不可见，谱面背景图左缘 = 面板左缘', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = await openSets(page)
      const u = await readU(page)
      await setPanel(page, SET_B.title).first().click() // 展开 B、收起 A
      await expect(setPanel(page, SET_B.title).first()).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(900)
      await foldSettled(page, SET_A.title)
      const r = await read(page, SET_A.title)
      expect(r.expanded).toBe(false)
      expect(Math.abs(r.strip), `收起后白条宽 ${(r.strip / u).toFixed(2)}u`).toBeLessThanOrEqual(0.5)
      expect(r.chevron.width, '收起后图标容器宽 0').toBeLessThanOrEqual(0.5)
      expect(r.chevron.opacity, '收起后图标不可见').toBe(0)
      expect(r.white.opacity, '收起后白层不可见').toBe(0)
      expect(Math.abs(r.background.left - r.panel.left), '收起后谱面背景图左缘 = 面板左缘').toBeLessThanOrEqual(0.5)
      expect(errors).toEqual([])
    })
  })
}

// ---- 动效：读浏览器真正在跑的过渡，暂停后拨到指定时刻读计算样式 ----
interface Sampled {
  property: string
  target: string
  duration: number
  easing: string
  /** `[毫秒, 该时刻的计算值（数）]`。 */
  samples: Array<[number, number]>
}

/** 点一下面板、抓折角元素（白层、图标容器）上随之启动的过渡，暂停，在给定时刻取值。 */
async function sampleFold(page: Page, clickTitle: string, watchTitle: string, times: readonly number[]): Promise<Sampled[]> {
  await page.evaluate((title) => {
    const w = window as unknown as { __fold?: Array<{ anim: CSSTransition; target: Element; property: string }> }
    w.__fold = []
    const panel = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-set"]')].find((el) => el.textContent?.includes(title))!
    document.addEventListener(
      'transitionrun',
      (event) => {
        const e = event as TransitionEvent
        const target = e.target as HTMLElement
        if (!panel.contains(target) || target === panel) return
        const anim = document.getAnimations().filter((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === e.propertyName && (a.effect as KeyframeEffect | null)?.target === target).at(-1)
        if (anim) w.__fold!.push({ anim, target, property: e.propertyName })
      },
      true,
    )
  }, watchTitle)
  await setPanel(page, clickTitle).first().click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __fold: unknown[] }).__fold.length), { timeout: 5000 }).toBeGreaterThanOrEqual(2)
  return page.evaluate((times) => {
    const w = window as unknown as { __fold: Array<{ anim: CSSTransition; target: Element; property: string }> }
    const out: unknown[] = []
    for (const { anim, target, property } of w.__fold) {
      anim.pause()
      const timing = (anim.effect as KeyframeEffect).getTiming()
      const samples: Array<[number, number]> = []
      for (const t of times) {
        anim.currentTime = t
        const cs = getComputedStyle(target)
        samples.push([t, property === 'width' ? Number.parseFloat(cs.width) : Number.parseFloat(cs.getPropertyValue(property))])
      }
      out.push({ property, target: (target as HTMLElement).dataset.testid ?? target.className.toString(), duration: Number(timing.duration), easing: String(timing.easing), samples })
    }
    return out
  }, times) as Promise<Sampled[]>
}

test.describe('49k 折角动效', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('展开：白层 200 ms OutQuint 淡入、图标宽 600 ms OutElasticQuarter 到 18u、图标 400 ms OutQuint 淡入', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await openSets(page)
    const u = await readU(page)
    // A 是展开着的，先点 B 让 A 收起；再点 A 展开它，抓这一次展开的过渡。
    await setPanel(page, SET_B.title).first().click()
    await expect(setPanel(page, SET_B.title).first()).toHaveAttribute('aria-expanded', 'true')
    await page.waitForTimeout(900)
    await page.mouse.move(0, 0)
    const times = [50, 100, 200, 300, 400, 600]
    const seen = await sampleFold(page, SET_A.title, SET_A.title, times)
    test.info().annotations.push({ type: 'fold-expand', description: JSON.stringify(seen.map((s) => ({ p: s.property, t: s.target, d: s.duration, e: s.easing.slice(0, 40), s: s.samples.map(([t, v]) => [t, Number(v.toFixed(3))]) }))) })
    const by = (target: string, property: string): Sampled => {
      const hit = seen.find((s) => s.target === target && s.property === property)
      if (!hit) throw new Error(`没抓到 ${target} 的 ${property} 过渡；抓到：${seen.map((s) => `${s.target}.${s.property}`).join(', ')}`)
      return hit
    }
    const white = by('set-fold-bg', 'opacity')
    expect(white.duration, '白层淡入 200 ms（`PanelBeatmapSet.cs:181` DURATION / 2）').toBe(200)
    expect(white.easing, '白层 OutQuint').toBe(OUT_QUINT_CSS)
    expect(white.samples.find(([t]) => t === 200)![1], '约 200 ms 白层不透明度 ≈ 1').toBeGreaterThanOrEqual(0.999)
    for (const [t, v] of white.samples) expect(Math.abs(v - outQuint(Math.min(1, t / 200))), `白层 @${t} ms`).toBeLessThanOrEqual(0.02)

    const width = by('set-fold-icon', 'width')
    expect(width.duration, '图标宽 600 ms（`:182` DURATION × 1.5）').toBe(600)
    // OutElasticQuarter 不是三次贝塞尔：浏览器里是 `linear(...)`，按官方公式取样的分段近似；容差 = 1.5% × 18u + 0.3 px（取样段的逼近误差）。
    expect(width.easing.startsWith('linear('), '图标宽用 linear() 取样的 OutElasticQuarter').toBe(true)
    for (const [t, v] of width.samples) {
      const expected = STRIP_UNITS * u * outElasticQuarter(Math.min(1, t / 600))
      expect(Math.abs(v - expected), `图标宽 @${t} ms：${(v / u).toFixed(3)}u vs ${(expected / u).toFixed(3)}u`).toBeLessThanOrEqual(0.015 * STRIP_UNITS * u + 0.3)
    }
    // 过冲确实发生（OutElasticQuarter 在 0.5 附近超过终值 2.7%，即 18u × 1.027）。
    expect(Math.max(...width.samples.map(([, v]) => v)), '弹性过冲：采样里有超过 18u 的点').toBeGreaterThan(STRIP_UNITS * u + 0.1)

    const icon = by('set-fold-icon', 'opacity')
    expect(icon.duration, '图标淡入 400 ms（`:183`）').toBe(400)
    expect(icon.easing).toBe(OUT_QUINT_CSS)
    for (const [t, v] of icon.samples) expect(Math.abs(v - outQuint(Math.min(1, t / 400))), `图标不透明度 @${t} ms`).toBeLessThanOrEqual(0.02)
    expect(errors).toEqual([])
  })

  test('收起：白层 400 ms OutQuint 淡出、图标宽 400 ms OutQuint 到 0、图标 400 ms OutQuint 淡出', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await openSets(page)
    const u = await readU(page)
    await page.waitForTimeout(900) // A 已展开且稳定
    await page.mouse.move(0, 0)
    const times = [50, 100, 200, 300, 400]
    // 点 B：A 收起，抓 A 上的过渡。
    const seen = await sampleFold(page, SET_B.title, SET_A.title, times)
    test.info().annotations.push({ type: 'fold-collapse', description: JSON.stringify(seen.map((s) => ({ p: s.property, t: s.target, d: s.duration, e: s.easing.slice(0, 40), s: s.samples.map(([t, v]) => [t, Number(v.toFixed(3))]) }))) })
    const by = (target: string, property: string): Sampled => {
      const hit = seen.find((s) => s.target === target && s.property === property)
      if (!hit) throw new Error(`没抓到 ${target} 的 ${property} 过渡；抓到：${seen.map((s) => `${s.target}.${s.property}`).join(', ')}`)
      return hit
    }
    const white = by('set-fold-bg', 'opacity')
    const width = by('set-fold-icon', 'width')
    const icon = by('set-fold-icon', 'opacity')
    for (const [name, s] of [['白层', white], ['图标宽', width], ['图标不透明度', icon]] as const) {
      expect(s.duration, `${name}收起 400 ms（\`:187-189\`）`).toBe(400)
      expect(s.easing, `${name} OutQuint`).toBe(OUT_QUINT_CSS)
    }
    for (const [t, v] of white.samples) expect(Math.abs(v - (1 - outQuint(t / 400))), `白层 @${t} ms`).toBeLessThanOrEqual(0.02)
    for (const [t, v] of icon.samples) expect(Math.abs(v - (1 - outQuint(t / 400))), `图标不透明度 @${t} ms`).toBeLessThanOrEqual(0.02)
    for (const [t, v] of width.samples) expect(Math.abs(v - STRIP_UNITS * u * (1 - outQuint(t / 400))), `图标宽 @${t} ms`).toBeLessThanOrEqual(0.5)
    expect(errors).toEqual([])
  })
})

// 8 单位的 chevron 图标尺寸与偏移（`PanelBeatmapSet.cs:97-105`：`Size = 8`、`X = 1`）：图标本身随单位放大。
test.describe('49k 折角图标', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('展开的面板里 chevron 8u、居中偏右 1u、深色（Background5）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = await openSets(page)
    const u = await readU(page)
    await page.waitForTimeout(900)
    const svg = setPanel(page, SET_A.title).first().locator('[data-testid="set-fold-icon"] svg')
    const size = await svg.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const cr = el.parentElement!.getBoundingClientRect()
      return { w: r.width, h: r.height, dx: (r.left + r.right) / 2 - (cr.left + cr.right) / 2, colour: getComputedStyle(el).color }
    })
    expect(Math.abs(size.w - CHEVRON_UNITS * u), `chevron 宽 ${(size.w / u).toFixed(2)}u`).toBeLessThanOrEqual(0.6)
    expect(Math.abs(size.h - CHEVRON_UNITS * u)).toBeLessThanOrEqual(0.6)
    expect(Math.abs(size.dx - 1 * u), `chevron 水平偏移 ${(size.dx / u).toFixed(2)}u 应为 +1u（\`PanelBeatmapSet.cs:103\` X = 1）`).toBeLessThanOrEqual(0.6)
    test.info().annotations.push({ type: 'chevron', description: `宽 ${(size.w / u).toFixed(2)}u 偏移 ${(size.dx / u).toFixed(2)}u 颜色 ${size.colour}` })
    expect(errors).toEqual([])
  })
})
