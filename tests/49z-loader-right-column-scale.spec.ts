// 49z：过渡屏右栏随 `--loader-u` 缩放，窄视口下不压住 logo 与标题。
//
// 官方（`pinned-b11b274d`）：右栏是 `PlayerLoader` 的 `sideContent`，与左边的提示卡同在屏幕层的缩放链里（`PlayerLoader.cs:227-248`），栏内每一个长度都是官方单位数 × 本屏单位；
// 开关与滑条的 nub 50 × 15、边 3（`Nub.cs`、`OsuCheckbox.cs`、`RoundedSliderBar.cs:64-65` 轨道 5），恢复默认钮 `RevertToDefaultButton` 是 20 单位槽里的 14 单位圆（`SettingsItem.cs:197-200`）。
// 本屏单位：从选歌页进来工具栏显示，u = min(W/1024, (H − 40·s1)/768)，s1 = min(W/1024, H/768)（`OsuGame.cs:940-942`、`:1108`、`:183`）；≤ 720 宽是 16b2 的纵向版式，单位钉成 1 px。
// 期望值从这些公式与官方常量手算，不 import 被测代码。
//
// 88 / 144：窄视口（含又窄又矮的手机横屏）下，提示卡、logo、标题、艺术家、缩略图、难度名 / 星级、来源 / 谱师、mods、右栏、返回钮两两不重叠；
// 矮视口一屏放不下时整层纵向滚动（页脚留在滚动层外），每一项滚进视野后落在工具栏与页脚之间。
//
// 拔线：右栏根上的 `--settings-nub-*` 重声明去掉（nub 回到 app.css 的 px 令牌）→ 宽视口 nub 那条红；
// 恢复钮的圆 / 槽改回 px → 恢复钮那条红；窄视口的右栏回到绝对定位叠在内容上 → 窄视口那条红。
//
// 运行：node tools/local/e2e.mjs c-set2 42710 --gpu tests/49z-loader-right-column-scale.spec.ts

import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { DEFAULT_FIXTURE, advanceToAssembled, installFocusStub, installLoaderClock, loaderOsz, openLibraryWith, setLoaderElapsed, startFromSelect } from './helpers/loader16b'

test.setTimeout(150_000)

const WIDE: ReadonlyArray<{ width: number; height: number }> = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
]
const NARROW: ReadonlyArray<{ width: number; height: number }> = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
]
/** 88：手机横屏这类又窄又矮的视口，一屏放不下所有内容，整层改纵向滚动。 */
const NARROW_SHORT: ReadonlyArray<{ width: number; height: number }> = [
  { width: 480, height: 360 },
  { width: 640, height: 360 },
]

/** 官方两层缩放链（工具栏高 40，`Toolbar.cs:26`）。 */
function officialUnits(width: number, height: number): { s1: number; u: number } {
  const s1 = Math.min(width / 1024, height / 768)
  const u = Math.min(width / 1024, (height - 40 * s1) / 768)
  return { s1, u }
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

async function rectOf(locator: Locator): Promise<Rect> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

/** 滑条拇指 / 轨道用到的令牌，在输入框所在的继承链里放一个探针元素量出来（见调用处的说明）。 */
async function tokenLengths(input: Locator): Promise<{ nubWidth: number; nubHeight: number; nubBorder: number; trackHeight: number }> {
  return input.evaluate((el) => {
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:absolute;visibility:hidden;box-sizing:border-box;border-top:var(--settings-nub-border) solid;width:var(--settings-nub-width);height:var(--settings-nub-height)'
    const track = document.createElement('div')
    track.style.cssText = 'position:absolute;visibility:hidden;height:var(--settings-track-height)'
    el.parentElement!.append(probe, track)
    const out = {
      nubWidth: probe.getBoundingClientRect().width,
      nubHeight: probe.getBoundingClientRect().height,
      nubBorder: parseFloat(getComputedStyle(probe).borderTopWidth),
      trackHeight: track.getBoundingClientRect().height,
    }
    probe.remove()
    track.remove()
    return out
  })
}

async function setViewport(page: Page, vp: { width: number; height: number }): Promise<{ s1: number; u: number }> {
  await page.setViewportSize(vp)
  const expected = officialUnits(vp.width, vp.height)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const cs = getComputedStyle(document.documentElement)
          return { s1: parseFloat(cs.getPropertyValue('--s1')), u: parseFloat(cs.getPropertyValue('--u')) }
        }),
      { message: `${vp.width}×${vp.height}：:root 的 --s1 / --u` },
    )
    .toEqual({ s1: expect.closeTo(expected.s1, 6), u: expect.closeTo(expected.u, 6) })
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  return expected
}

/** 等 `root` 子树里正在跑的 CSS 过渡走完（换视口时带过渡的长度会从旧值缓到新值）。 */
async function waitTransitionsSettled(page: Page, root: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate((sel) => {
        const host = document.querySelector(sel)
        return document.getAnimations().filter((a) => {
          const target = a instanceof CSSTransition ? (a.effect as KeyframeEffect | null)?.target : null
          return a.playState === 'running' && target instanceof Element && host !== null && host.contains(target)
        }).length
      }, root),
    )
    .toBe(0)
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5
}

async function setup(page: Page): Promise<void> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await parkPointerOffLoaderColumn(page)
  await advanceToAssembled(page)
  // 右栏 750 ms 起 500 ms 滑入，到 1300 ms 在位；仍早于首次就绪检查（无卡 1800 ms）。
  await setLoaderElapsed(page, 1300)
  await expect(page.getByTestId('loader-side')).toBeVisible()
}

test('49z 宽视口：开关与滑条的 nub 50 × 15、轨道 5、恢复钮的圆 14、槽 20，都是官方单位数 × 本屏单位 u', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setup(page)

  // 让「恢复默认」钮亮起来：压暗从缺省 70% 改到 50%。
  const dim = page.getByTestId('loader-setting-background-dim-input')
  await dim.evaluate((el) => {
    const input = el as HTMLInputElement
    input.value = '50'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const revert = page.getByTestId('loader-setting-background-dim-revert')
  await expect(revert).toHaveAttribute('data-state', 'shown')

  for (const vp of WIDE) {
    const at = `${vp.width}×${vp.height}`
    const { u } = await setViewport(page, vp)
    await waitTransitionsSettled(page, '[data-testid="loader-side"]')
    // 亮起来的动画（500 ms）走完再量圆的外框。
    // （`fill: 'forwards'` 的动画走完之后仍在 `getAnimations()` 里，只数还在跑的。）
    await expect
      .poll(() => revert.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length), { message: `${at}：恢复钮动画走完` })
      .toBe(0)

    // 开关的 nub：复选框本体（border-box 50 × 15，边 3）。
    const toggle = await rectOf(page.getByTestId('loader-setting-storyboard-video-input'))
    expect(toggle.width, `${at}：开关 nub 宽 50·u = ${50 * u}`).toBeCloseTo(50 * u, 0)
    expect(toggle.height, `${at}：开关 nub 高 15·u = ${15 * u}`).toBeCloseTo(15 * u, 0)
    // 边宽：Chrome 把边框宽度取整到设备像素（≥ 1 时向下取整），所以 3·u 落在 ⌊3·u⌋（DSF 1）。
    const toggleBorder = await page.getByTestId('loader-setting-storyboard-video-input').evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))
    expect(toggleBorder, `${at}：开关 nub 边 3·u = ${3 * u}，取整到设备像素`).toBe(Math.max(1, Math.floor(3 * u)))

    // 滑条：nub（拇指）50 × 15、轨道高 5，输入框本身高 15（= nub 高）。
    // 拇指是 UA 影子节点，`getComputedStyle(el, '::-webkit-slider-thumb')` 不给它的几何（读到的是输入框自己的）；
    // 它的宽、高、边、轨道高只读 `--settings-nub-*` / `--settings-track-height`（`LoaderSettingsGroups.svelte` 的拇指规则），
    // 所以在输入框同一个继承链里放一个探针元素，用同样的令牌取值量出来。
    const tokens = await tokenLengths(dim)
    expect(tokens.nubWidth, `${at}：滑条 nub 宽 50·u`).toBeCloseTo(50 * u, 0)
    expect(tokens.nubHeight, `${at}：滑条 nub 高 15·u`).toBeCloseTo(15 * u, 0)
    expect(tokens.nubBorder, `${at}：滑条 nub 边 3·u，取整到设备像素`).toBe(Math.max(1, Math.floor(3 * u)))
    expect(tokens.trackHeight, `${at}：滑条轨道高 5·u`).toBeCloseTo(5 * u, 0)
    expect((await rectOf(dim)).height, `${at}：滑条输入框高 15·u`).toBeCloseTo(15 * u, 0)

    // 恢复默认钮：20 单位的槽里一个 14 单位的圆。
    const circle = await rectOf(revert)
    expect(circle.width, `${at}：恢复钮直径 14·u = ${14 * u}`).toBeCloseTo(14 * u, 0)
    expect(circle.height, `${at}：恢复钮直径 14·u`).toBeCloseTo(14 * u, 0)
    const slot = await rectOf(revert.locator('xpath=..'))
    expect(slot.width, `${at}：恢复钮槽宽 20·u = ${20 * u}`).toBeCloseTo(20 * u, 0)
  }
  expect(errors).toEqual([])
})

/** 窄视口里要两两不重叠的元素（有就量，没有的略过，如无 mod 时的 `loader-mods`）。滚动层里的各项在滚动偏移 0 处量；`loader-back` 在滚动层外。 */
const SCROLLED_ITEMS: ReadonlyArray<{ name: string; selector: string }> = [
  { name: 'cards', selector: '[data-testid="loader-cards"]' },
  { name: 'logo', selector: '[data-testid="loader-logo"]' },
  { name: 'title', selector: '[data-testid="loader-title"]' },
  { name: 'artist', selector: '[data-testid="loader-artist"]' },
  { name: 'thumbnail', selector: '[data-testid="loader-thumbnail"]' },
  { name: 'difficulty', selector: '[data-testid="loader-difficulty"]' },
  { name: 'stars', selector: '[data-testid="loader-stars"]' },
  { name: 'lines', selector: '.loader-lines' },
  { name: 'mods', selector: '[data-testid="loader-mods"]' },
  { name: 'side', selector: '[data-testid="loader-side"]' },
]

async function rectsAtScrollTop(page: Page): Promise<Record<string, Rect>> {
  return page.evaluate((items) => {
    const scroller = document.querySelector<HTMLElement>('[data-testid="loader-scroll"]')
    if (scroller) scroller.scrollTop = 0
    const out: Record<string, { x: number; y: number; width: number; height: number }> = {}
    for (const { name, selector } of items) {
      const el = document.querySelector(selector)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      out[name] = { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    return out
  }, SCROLLED_ITEMS as Array<{ name: string; selector: string }>)
}

function expectNoOverlap(rects: Record<string, Rect>, at: string): void {
  const names = Object.keys(rects)
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      expect(overlaps(rects[names[i]!]!, rects[names[j]!]!), `${at}：${names[i]} 与 ${names[j]} 互相压住（${JSON.stringify(rects[names[i]!])} / ${JSON.stringify(rects[names[j]!])}）`).toBe(false)
    }
  }
}

async function noHorizontalPageScroll(page: Page, at: string): Promise<void> {
  const doc = await page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
  })
  expect(doc.scrollWidth, `${at}：整页没有横向滚动`).toBeLessThanOrEqual(doc.clientWidth)
}

test('49z 窄视口（≤ 720 宽，竖屏）：提示卡、logo、标题、艺术家、缩略图、难度、来源 / 谱师、右栏、返回钮两两不重叠，右栏在视口内（144）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setup(page)

  for (const vp of NARROW) {
    const at = `${vp.width}×${vp.height}`
    await setViewport(page, vp)
    await waitTransitionsSettled(page, '[data-testid="player-loader"]')
    const rects = await rectsAtScrollTop(page)
    for (const required of ['logo', 'title', 'artist', 'thumbnail', 'difficulty', 'lines', 'side']) expect(rects[required], `${at}：${required} 在页面里`).toBeDefined()
    const side = rects.side!
    const back = await rectOf(page.getByTestId('loader-back'))
    expectNoOverlap({ ...rects, back }, at)
    // 右栏本身还在：在视口里、有可见的高度，里面的滑条够得着。
    expect(side.x, `${at}：右栏左缘在视口内`).toBeGreaterThanOrEqual(-0.5)
    expect(side.x + side.width, `${at}：右栏右缘在视口内`).toBeLessThanOrEqual(vp.width + 0.5)
    expect(side.y + side.height, `${at}：右栏下缘在视口内`).toBeLessThanOrEqual(vp.height + 0.5)
    expect(side.height, `${at}：右栏有可见高度`).toBeGreaterThan(60)
    // 栏内比栏高时可以滚到底：最后一个控件进视野。
    const reach = await page.getByTestId('loader-side-scroll').evaluate((el) => {
      const scroll = el as HTMLElement
      const scrollable = scroll.scrollHeight > scroll.clientHeight
      scroll.scrollTop = scroll.scrollHeight
      const bar = scroll.getBoundingClientRect()
      const groups = scroll.querySelectorAll('.loader-settings-group')
      const last = groups[groups.length - 1]?.getBoundingClientRect()
      return { scrollable, lastBottom: last?.bottom ?? 0, barBottom: bar.bottom }
    })
    expect(reach.scrollable, `${at}：右栏里的设置比栏高，栏内可滚`).toBe(true)
    expect(reach.lastBottom, `${at}：右栏滚到底，最后一组落在栏内`).toBeLessThanOrEqual(reach.barBottom + 1)
    await noHorizontalPageScroll(page, at)
  }
  expect(errors).toEqual([])
})

test('49z 窄而矮的视口（手机横屏）：各项两两不重叠，整层可纵向滚动，每一项滚进视野后落在工具栏与页脚之间（88）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await setup(page)

  for (const vp of NARROW_SHORT) {
    const at = `${vp.width}×${vp.height}`
    await setViewport(page, vp)
    await waitTransitionsSettled(page, '[data-testid="player-loader"]')
    const rects = await rectsAtScrollTop(page)
    for (const required of ['logo', 'title', 'difficulty', 'stars', 'lines', 'side']) expect(rects[required], `${at}：${required} 在页面里`).toBeDefined()
    expectNoOverlap(rects, at)

    // 一屏放不下：滚动层自己可纵向滚动，页脚留在滚动层外。
    const scroller = page.getByTestId('loader-scroll')
    const m = await scroller.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, overflowY: getComputedStyle(el).overflowY }))
    expect(m.overflowY, `${at}：滚动层 overflow-y`).toBe('auto')
    expect(m.scrollHeight, `${at}：内容比视口高，滚动层可滚`).toBeGreaterThan(m.clientHeight)
    expect(await page.getByTestId('loader-footer').evaluate((el) => el.closest('[data-testid="loader-scroll"]') === null), `${at}：页脚在滚动层外`).toBe(true)

    // 每一项滚进视野（nearest）后，完整落在滚动层的可视区里，也就是工具栏与页脚之间（滚动偏移取整到设备像素，容差 1 px）。
    for (const item of ['loader-difficulty', 'loader-stars', 'loader-source', 'loader-mapper', 'loader-side']) {
      const target = page.getByTestId(item)
      await target.evaluate((el) => el.scrollIntoView({ block: 'nearest' }))
      const view = await rectOf(scroller)
      const r = await rectOf(target)
      expect(r.y, `${at}：${item} 滚进视野后上缘在可视区内`).toBeGreaterThanOrEqual(view.y - 1)
      expect(r.y + r.height, `${at}：${item} 滚进视野后下缘在可视区内`).toBeLessThanOrEqual(view.y + view.height + 1)
    }
    // 滚到底，右栏下缘在页脚之上。
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const sideEnd = await rectOf(page.getByTestId('loader-side'))
    const footer = await rectOf(page.getByTestId('loader-footer'))
    expect(sideEnd.y + sideEnd.height, `${at}：滚到底，右栏下缘在页脚之上`).toBeLessThanOrEqual(footer.y + 0.5)
    await noHorizontalPageScroll(page, at)
  }
  expect(errors).toEqual([])
})
