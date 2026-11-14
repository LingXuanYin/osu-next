// 49q：选歌页内容区左侧的渐变压暗层（官方 `SongSelect.cs:197-202`）。
//
// 官方（`pinned-b11b274d`）：`mainContent`（`:183-188`，`Padding.Bottom = ScreenFooter.HEIGHT`）里最底下的子项是一块 `Box`：`RelativeSizeAxes = Both`、`Width = 0.6`、
// `ColourInfo.GradientHorizontal(Black.Opacity(0.3), Black.Opacity(0))`，在详情楔形与轮播之下（先加入的先画）；按住揭示背景时整个 `mainContent` 淡出（`:976-978`），这块也一起。
// 空态文字与「本地」页签不另加垫底（`BeatmapLeaderboardWedge.cs:181-186`）——本 spec 不涉及它们。
//
// 内容区 = 本仓的 `.ss-body`（工具栏之下、页脚之上，吃揭示变量）。夹具：一个背景图是纯白的谱面集（借 43q 的四象限夹具，四象限都取白），
// 背景压暗恒 0.1（`SongSelect.cs:846`）⇒ 背景像素 = 255 × 0.9；压暗层在它之上乘 (1 − 0.3 × (1 − x / 0.6W))。
// 读像素：页面上除背景层与压暗层以外全部 `visibility: hidden`，截图，在同一行取点；再把压暗层 `display: none` 截一张作基准，比值 = 压暗层的乘数
// （比值不受背景压暗与屏幕缩放影响，也不受 8 位取整的绝对误差影响太多：背景 230 上一个灰阶是 0.4%）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { elementAt, official, openLibrary, pointerPoints } from './helpers/songSelect43m'
import { setPanel } from './helpers/songSelect43o'
import { bgOsz, screenshotPixels, waitForSettledImage, type BgSet, type Quadrants } from './helpers/songSelect43q'
import { dismissNotifications, quiet } from './helpers/songSelect43v'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const WHITE: Quadrants = [
  [255, 255, 255],
  [255, 255, 255],
  [255, 255, 255],
  [255, 255, 255],
]
const WHITE_SET: BgSet = { key: 'W', setId: 878001, title: '49q W', bg: { file: 'w-bg.png', colours: WHITE } }
const W = 1280
const H = 720
const DIM_WIDTH = 0.6 * W

const dimOf = (page: Page) => page.getByTestId('song-select-left-dim')
const bodyOf = (page: Page) => page.getByTestId('song-select-body')
const main = (page: Page) => page.getByTestId('song-select')

async function openWhite(page: Page): Promise<void> {
  await openLibrary(page, [bgOsz(WHITE_SET)], 1)
  await dismissNotifications(page)
  await waitForSettledImage(page, WHITE_SET.bg!.file)
  await quiet(page)
}

/** 压暗层在内容区行 y 上、横坐标 x 处的乘数 = 有层的屏幕像素 ÷ 无层的屏幕像素（红通道）。只留背景层与压暗层可见。 */
async function dimFactorAt(page: Page, xs: readonly number[], y: number): Promise<number[]> {
  const show = await page.addStyleTag({
    content:
      'body * { visibility: hidden !important } ' +
      'body .ss-background, body .ss-background *, body [data-testid="song-select-left-dim"] { visibility: visible !important }',
  })
  try {
    const withDim = await screenshotPixels(page)
    const off = await page.addStyleTag({ content: 'body [data-testid="song-select-left-dim"] { display: none !important }' })
    try {
      const without = await screenshotPixels(page)
      return xs.map((x) => withDim.getPixel(x, y)[0]! / without.getPixel(x, y)[0]!)
    } finally {
      await off.evaluate((el) => (el as Element).remove())
    }
  } finally {
    await show.evaluate((el) => (el as Element).remove())
  }
}

const expectedFactor = (x: number): number => 1 - 0.3 * Math.max(0, 1 - x / DIM_WIDTH)

test('压暗层：存在，左缘 = 内容区左缘，宽 = 内容区宽 × 0.6，上下沿 = 内容区上下沿且不盖页脚；aria-hidden、不拦截指针', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWhite(page)

  await expect(dimOf(page), '压暗层存在，只有一个').toHaveCount(1)
  await expect(dimOf(page)).toHaveAttribute('aria-hidden', 'true')
  await expect(dimOf(page)).toHaveCSS('pointer-events', 'none')
  const dim = (await dimOf(page).boundingBox())!
  const body = (await bodyOf(page).boundingBox())!
  const footer = (await page.getByTestId('song-select-footer').boundingBox())!
  expect(Math.abs(dim.x - body.x), `左缘 ${dim.x} vs 内容区 ${body.x}`).toBeLessThanOrEqual(1)
  expect(Math.abs(dim.width - body.width * 0.6), `宽 ${dim.width} vs ${body.width * 0.6}`).toBeLessThanOrEqual(1)
  expect(Math.abs(dim.y - body.y), `上沿 ${dim.y} vs 内容区 ${body.y}`).toBeLessThanOrEqual(1)
  expect(Math.abs(dim.y + dim.height - (body.y + body.height)), `下沿 ${dim.y + dim.height} vs 内容区 ${body.y + body.height}`).toBeLessThanOrEqual(1)
  expect(dim.y + dim.height, '不盖页脚').toBeLessThanOrEqual(footer.y + 0.5)
  expect(await dimOf(page).evaluate((el) => el.parentElement?.getAttribute('data-testid')), '压暗层在内容区里（随它一起淡出）').toBe('song-select-body')
  expect(errors).toEqual([])
  // 拔线：去掉压暗层元素 ⇒ `toHaveCount(1)` 红；宽改成 50% ⇒ 宽度断言红；`pointer-events: none` 去掉 ⇒ CSS 断言红。
})

test('压暗层的层序与指针：在背景之上、在楔形与轮播之下；点击、滚轮、右键按下与右键菜单都落到它下面的元素', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWhite(page)
  const O = official(W, H)
  const points = await pointerPoints(page, O.u)

  // 左列、中列空轨道上的落点同样穿过去：中列空轨道上 elementFromPoint 是 `.ss-body`（压暗层覆盖到的地方也是）。
  // 要在滚轮与右键之前读：滚一格之后弧形轮播的面板会挪到中列的空轨道上，同一个点就不再是空的了（远端先读到过）。
  expect(await elementAt(page, points.middle, 'ss-body'), '中列落点穿过压暗层到 .ss-body').toBe(true)
  // 左列里的楔形在压暗层之上：左列落点的最上层元素在左列里。
  expect(await elementAt(page, points.left, 'left'), '左列落点在左列里').toBe(true)

  // 取一个同时落在压暗层（左 60%）与轮播面板（右列从 50% 起）里的点：集合面板上、x = 0.55W 之后。
  const panel = (await setPanel(page, WHITE_SET.title).first().boundingBox())!
  const y = panel.y + panel.height / 2
  const x = Math.max(panel.x + 40, 0.55 * W)
  expect(x, '这个点在压暗层范围内').toBeLessThan(DIM_WIDTH)
  expect(x, '这个点在集合面板内').toBeLessThan(panel.x + panel.width)

  // 绘制顺序：elementFromPoint 不会返回 `pointer-events: none` 的层，所以另用 DOM 顺序 / 层叠读「谁画在上面」：压暗层的 z-index 小于左列、右列的堆叠位置。
  const order = await page.evaluate(() => {
    const dim = document.querySelector('[data-testid="song-select-left-dim"]')!
    const bg = document.querySelector('.ss-background')!
    const left = document.querySelector('[data-testid="song-select-left"]')!
    const right = document.querySelector('[data-testid="song-select-right"]')!
    // compareDocumentPosition 看树序；层叠看计算出的 z-index。
    const z = (el: Element) => getComputedStyle(el).zIndex
    return {
      dimAfterBg: !!(bg.compareDocumentPosition(dim) & Node.DOCUMENT_POSITION_FOLLOWING),
      dimBeforeLeft: !!(dim.compareDocumentPosition(left) & Node.DOCUMENT_POSITION_FOLLOWING),
      dimBeforeRight: !!(dim.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING),
      zDim: z(dim),
      zBg: z(bg),
      zLeft: z(left),
      zRight: z(right),
    }
  })
  expect(order.dimAfterBg, '压暗层在背景之后（树序）').toBe(true)
  expect(order.dimBeforeLeft && order.dimBeforeRight, '压暗层在两列之前（树序）').toBe(true)
  expect(Number(order.zDim), `压暗层 z-index ${order.zDim} 必须小于 0（画在内容之下）`).toBeLessThan(0)
  expect(Number(order.zDim) >= Number(order.zBg), `压暗层 z-index ${order.zDim} 不低于背景 ${order.zBg}（画在背景之上）`).toBe(true)

  // 事件落点：在点 (x, y) 上记下 pointerdown / wheel / contextmenu 的目标，不应该是压暗层，且在列表里。
  await page.evaluate(() => {
    const w = window as unknown as { __ow49qTargets: Array<{ type: string; button: number; target: string; inList: boolean; inDim: boolean }> }
    w.__ow49qTargets = []
    for (const type of ['pointerdown', 'wheel', 'contextmenu'] as const) {
      window.addEventListener(
        type,
        (e) => {
          const target = e.target as Element
          w.__ow49qTargets.push({
            type,
            button: (e as MouseEvent).button ?? -1,
            target: `${target.tagName.toLowerCase()}[${target.getAttribute('data-testid') ?? target.className}]`,
            inList: target.closest('[data-testid="beatmap-sets"]') !== null,
            inDim: target.closest('[data-testid="song-select-left-dim"]') !== null,
          })
        },
        { capture: true },
      )
    }
  })
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, 40)
  await page.mouse.down({ button: 'right' })
  await page.mouse.up({ button: 'right' })
  const seen = await page.evaluate(() => (window as unknown as { __ow49qTargets: Array<{ type: string; button: number; target: string; inList: boolean; inDim: boolean }> }).__ow49qTargets)
  for (const type of ['wheel', 'pointerdown', 'contextmenu']) {
    const hits = seen.filter((s) => s.type === type)
    expect(hits.length, `${type} 事件到达了页面`).toBeGreaterThan(0)
    for (const hit of hits) {
      expect(hit.inDim, `${type} 的目标不是压暗层：${hit.target}`).toBe(false)
      expect(hit.inList, `${type} 的目标在轮播里：${hit.target}`).toBe(true)
    }
  }
  // 右键菜单真的开了（contextmenu 到了面板的处理器），关掉。
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  expect(errors).toEqual([])
  // 拔线：压暗层 `pointer-events: none` 去掉 ⇒ wheel / pointerdown 的目标是压暗层，`inDim` 断言红；z-index 改成 0 或正数 ⇒ 层序断言红（盖在轮播之上）。
})

test('像素（纯白背景）：内容区最左侧约为背景 × 0.7，沿渐变线性回到 0.6 宽处的 1.0，之后与背景相同', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWhite(page)
  const body = (await bodyOf(page).boundingBox())!
  const y = Math.round(body.y + body.height / 2)
  const xs = [2, Math.round(0.15 * W), Math.round(0.3 * W), Math.round(0.45 * W), Math.round(DIM_WIDTH) + 6, Math.round(0.8 * W)]
  const factors = await dimFactorAt(page, xs, y)
  xs.forEach((x, i) => {
    // 容差 0.02：背景是 255 × 0.9 = 229.5，一个灰阶 = 0.44%；渐变在整数像素上取样，再留 2 个灰阶的余量。
    expect(Math.abs(factors[i]! - expectedFactor(x)), `x=${x}：比值 ${factors[i]!.toFixed(4)}，期望 ${expectedFactor(x).toFixed(4)}`).toBeLessThanOrEqual(0.02)
  })
  expect(factors[0]!, '最左侧约 0.7').toBeGreaterThan(0.68)
  expect(factors[0]!, '最左侧约 0.7').toBeLessThan(0.72)
  expect(factors.at(-1)!, '0.6 宽之外没有压暗').toBeGreaterThan(0.99)
  expect(errors).toEqual([])
  // 拔线：渐变终点改成 40% ⇒ 0.45W 处比值 1.0，期望 ≈ 0.925，红；起点不透明度改成 0.5 ⇒ 最左侧约 0.5，红。
})

test('按住揭示背景：压暗层与内容区一起淡出，松手后恢复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWhite(page)
  const O = official(W, H)
  const points = await pointerPoints(page, O.u)
  const body = (await bodyOf(page).boundingBox())!
  const y = Math.round(body.y + body.height / 2)
  const bodyOpacity = () => bodyOf(page).evaluate((el) => getComputedStyle(el).opacity)

  expect((await dimFactorAt(page, [2], y))[0]!, '静息：最左侧约 0.7').toBeLessThan(0.72)
  expect(await bodyOpacity()).toBe('1')

  await page.mouse.move(points.middle.x, points.middle.y)
  await page.mouse.down()
  await expect(main(page)).toHaveAttribute('data-bg-reveal', 'revealed', { timeout: 3000 })
  await expect.poll(bodyOpacity, { timeout: 3000 }).toBe('0')
  expect((await dimFactorAt(page, [2], y))[0]!, '揭示中：压暗层已随内容区淡没，比值 1').toBeGreaterThan(0.99)

  await page.mouse.up()
  await expect(main(page)).toHaveAttribute('data-bg-reveal', 'idle')
  await expect.poll(bodyOpacity, { timeout: 3000 }).toBe('1')
  expect((await dimFactorAt(page, [2], y))[0]!, '松手后恢复，约 0.7').toBeLessThan(0.72)
  expect(errors).toEqual([])
  // 拔线：压暗层放到 `.ss-body` 之外（直接放在 `<main>` 里）⇒ 揭示中它不淡出，比值仍约 0.7，红。
})
