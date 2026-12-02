// #10 A1：暂停 / 失败菜单的按钮与版式照官方 latest-20261126 的重设计（ppy/osu a39553d、945c002）。
// 量的是渲染出来的几何与计算样式（单位 = `--s1`，所以舞台缩放抵消），不比像素。
//   DialogButton.cs:25-28（宽 0.8 / 0.9、hover_duration 400）、:137、:143-148（圆角 5、阴影 0.05 / 6）、:165-173（TrianglesV2）、:271-274（字距、字 ×1.02、光晕 ×1.08）、:279-284（离开用一半时长）
//   GameplayMenuOverlay.cs:37（按钮高 80）、:99-157（4 行网格）、:116-117（标题半粗、字距 5）、:130、:133（按钮组左右内边距 50、间隙 2）
//   FailOverlay.cs:29（保存成绩横栏进 FooterContent）
import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { failerOsz } from './helpers/failFixtures'
import { demoOszPayload } from './helpers/demoOsz'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

type OszUpload = { name: string; mimeType: string; buffer: Buffer }

async function startGame(page: Page, osz: OszUpload): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
}

function s1Of(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1')))
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

async function rectOf(locator: Locator): Promise<Rect> {
  const b = await locator.boundingBox()
  if (!b) throw new Error('元素没有盒子')
  return { x: b.x, y: b.y, w: b.width, h: b.height }
}

/** 按钮的伪元素 / 子元素的计算样式快照。 */
interface ButtonStyle {
  background: string
  block: { width: number; radius: number; shadow: string; transitionDuration: string; transitionTimingFunction: string }
  glow: { width: number; opacity: number; transitionDuration: string; transitionProperty: string; transitionTimingFunction: string }
  tri: { opacity: string; blend: string; width: number; transitionDuration: string }
  label: { letterSpacing: string; transform: string; transitionDuration: string; transitionProperty: string; transitionTimingFunction: string }
}

function styleOf(button: Locator): Promise<ButtonStyle> {
  return button.evaluate((el) => {
    const px = (v: string): number => parseFloat(v)
    const after = getComputedStyle(el, '::after')
    const before = getComputedStyle(el, '::before')
    const tri = getComputedStyle(el.querySelector('.tri-block')!)
    const label = getComputedStyle(el.querySelector('.label')!)
    return {
      background: getComputedStyle(el).backgroundColor,
      block: { width: px(after.width), radius: px(after.borderTopLeftRadius), shadow: after.boxShadow, transitionDuration: after.transitionDuration, transitionTimingFunction: after.transitionTimingFunction },
      glow: { width: px(before.width), opacity: px(before.opacity), transitionDuration: before.transitionDuration, transitionProperty: before.transitionProperty, transitionTimingFunction: before.transitionTimingFunction },
      tri: { opacity: tri.opacity, blend: tri.mixBlendMode, width: px(tri.width), transitionDuration: tri.transitionDuration },
      label: { letterSpacing: label.letterSpacing, transform: label.transform, transitionDuration: label.transitionDuration, transitionProperty: label.transitionProperty, transitionTimingFunction: label.transitionTimingFunction },
    }
  })
}

/** 把计算样式里的时长列表（"0.2s, 0.4s"，只写一个值时对每个属性都适用）转成 `count` 个毫秒数。 */
function ms(list: string, count: number): number[] {
  const parts = list.split(',').map((d) => Math.round(parseFloat(d) * 1000))
  return Array.from({ length: count }, (_, i) => parts[i % parts.length]!)
}

async function hoverByMouseMove(page: Page, button: Locator): Promise<void> {
  const r = await rectOf(button)
  // 选中靠 `mousemove`（官方 `GameplayMenuOverlay.cs:301-305`）：先进再动一下。
  await page.mouse.move(r.x + r.w / 2 - 40, r.y + r.h / 2)
  await page.mouse.move(r.x + r.w / 2 - 30, r.y + r.h / 2 + 2)
  await expect(button).toHaveAttribute('data-selected', 'true')
}

const TOL = 0.75

test.describe('#10 A1：暂停 / 失败菜单按钮（官方 latest-20261126）', () => {
  test.setTimeout(120_000)

  test('暂停菜单：按钮高 80、间隙 2、左右内边距 50；色块圆角 5、阴影 0.05 / 6；没有行底；标题半粗、字距 5', async ({ page }) => {
    await startGame(page, demoOszPayload('osu'))
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.mouse.move(8, 8)

    const s1 = await s1Of(page)
    const menu = await rectOf(page.getByTestId('pause-menu'))
    const ids = ['pause-resume', 'pause-restart', 'pause-quit']
    const rects: Rect[] = []
    for (const id of ids) rects.push(await rectOf(page.getByTestId(id)))

    for (const r of rects) expect(Math.abs(r.h - 80 * s1), '按钮高 80（GameplayMenuOverlay.cs:37）').toBeLessThanOrEqual(TOL)
    for (let i = 1; i < rects.length; i++) expect(Math.abs(rects[i]!.y - (rects[i - 1]!.y + rects[i - 1]!.h) - 2 * s1), '按钮间隙 2（:133）').toBeLessThanOrEqual(TOL)
    expect(Math.abs(rects[0]!.x - menu.x - 50 * s1), '左内边距 50（:130）').toBeLessThanOrEqual(TOL)
    expect(Math.abs(menu.x + menu.w - (rects[0]!.x + rects[0]!.w) - 50 * s1), '右内边距 50（:130）').toBeLessThanOrEqual(TOL)

    const st = await styleOf(page.getByTestId('pause-restart'))
    expect(st.background, '没有整行灰底（DialogButton.cs 去掉了 backgroundContainer）').toBe('rgba(0, 0, 0, 0)')
    expect(Math.abs(st.block.radius - 5 * s1), '色块圆角 5（DialogButton.cs:137）').toBeLessThanOrEqual(0.25)
    expect(st.block.shadow, '阴影黑 0.05、半径 6（:143-148）').toMatch(/rgba\(0, 0, 0, 0\.05\)/)
    expect(Math.abs(parseFloat(st.block.shadow.match(/\)\s+\S+\s+\S+\s+([\d.]+)px/)?.[1] ?? 'NaN') - 6 * s1)).toBeLessThanOrEqual(0.25)
    expect(Math.abs(st.block.width - 0.8 * rects[1]!.w), '闲置色块宽 = 按钮宽 × 0.8（:25）').toBeLessThanOrEqual(TOL)
    expect(st.tri.opacity, '三角纹 Alpha 0.1（:168）').toBe('0.1')
    expect(st.tri.blend, '三角纹 Additive（:170）').toBe('plus-lighter')

    // 三角纹是 v2（描边，:165-173）：画布真的画了东西，而且只画描边（环的中心是空的，色块底色透出来），不是实心三角。
    const paint = await page.getByTestId('pause-restart').locator('[data-triangles] canvas').evaluate(async (canvas: HTMLCanvasElement) => {
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      const ctx = canvas.getContext('2d')!
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let painted = 0
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) painted++
      return { painted, total: canvas.width * canvas.height }
    })
    expect(paint.painted, '画布上有三角形的像素').toBeGreaterThan(0)
    expect(paint.painted / paint.total, '只有描边：覆盖率远小于实心三角').toBeLessThan(0.2)

    // 标题：半粗、字距 5（:116-117）；没有按钮组阴影（官方去掉了 EdgeEffect）。
    const title = await page.locator('#pause-menu-title').evaluate((el) => {
      const cs = getComputedStyle(el)
      return { weight: cs.fontWeight, spacing: parseFloat(cs.letterSpacing) }
    })
    expect(title.weight).toBe('600')
    expect(Math.abs(title.spacing - 5 * s1)).toBeLessThanOrEqual(0.1)
    expect(await page.locator('[data-testid="pause-menu"] .buttons').evaluate((el) => getComputedStyle(el).boxShadow), '按钮组没有阴影').toBe('none')

    // 4 行网格：标题在按钮上方那条弹性行的正中，信息文字在按钮下方那条弹性行的正中（暂停层页脚为空）。
    const titleRect = await rectOf(page.locator('#pause-menu-title'))
    const infoRect = await rectOf(page.locator('[data-testid="pause-menu"] .info'))
    const btnTop = rects[0]!.y
    const btnBottom = rects[2]!.y + rects[2]!.h
    expect(Math.abs(titleRect.y + titleRect.h / 2 - (menu.y + btnTop) / 2), '标题在上弹性行正中').toBeLessThanOrEqual(1.5)
    expect(Math.abs(infoRect.y + infoRect.h / 2 - (btnBottom + menu.y + menu.h) / 2), '信息文字在下弹性行正中').toBeLessThanOrEqual(1.5)
  })

  test('悬停（选中）：时长 400 ms、色块宽 0.9、光晕 0.9 × 1.08、字 ×1.02；离开用 200 ms（光晕宽仍 400 ms）', async ({ page }) => {
    await startGame(page, demoOszPayload('osu'))
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.mouse.move(8, 8)
    const button = page.getByTestId('pause-restart')
    const width = (await rectOf(button)).w

    const rest = await styleOf(button)
    expect(ms(rest.block.transitionDuration, 1), '色块离开 / 闲置：hover_duration / 2').toEqual([200])
    expect(rest.glow.opacity).toBe(0)
    expect(Math.abs(rest.glow.width - 0.8 * width), '从没选中过：光晕宽 = 初值 idle_width 0.8（DialogButton.cs:100）').toBeLessThanOrEqual(TOL)
    expect(rest.block.transitionTimingFunction, '缓动 OutQuint').toBe('cubic-bezier(0.22, 1, 0.36, 1)')

    await hoverByMouseMove(page, button)
    const during = await styleOf(button)
    expect(ms(during.block.transitionDuration, 1), '选中：hover_duration 400').toEqual([400])
    expect(ms(during.tri.transitionDuration, 1)).toEqual([400])
    expect(ms(during.label.transitionDuration, 2)).toEqual([400, 400])
    expect(ms(during.glow.transitionDuration, 2), '光晕：淡入 400、宽 400').toEqual([400, 400])
    for (const f of [during.block.transitionTimingFunction, during.glow.transitionTimingFunction, during.label.transitionTimingFunction]) {
      // 多个属性时是逗号分隔的列表；每一项都得是 OutQuint（DialogButton.cs:271-275）。
      const rest = f.split('cubic-bezier(0.22, 1, 0.36, 1)').join('').split(',').join('').trim()
      expect(f, '选中的缓动 OutQuint').toContain('cubic-bezier(0.22, 1, 0.36, 1)')
      expect(rest, '没有别的缓动曲线').toBe('')
    }

    // 走完 400 ms 之后读终值。软件渲染的 CI runner 上单次 `styleOf`（含伪元素的计算样式）的往返就要 3–4.5 s（2026-12-02 run 46791904250 的 trace），
    // 3 s 的轮询一次读数都等不到；超时放到与用例时限相称（过渡本身 400 ms，读到终值就立刻通过，不会变慢）。
    await expect.poll(async () => (await styleOf(button)).block.width, { timeout: 20_000 }).toBeCloseTo(0.9 * width, 0)
    await expect.poll(async () => (await styleOf(button)).glow.width, { timeout: 20_000 }).toBeCloseTo(0.9 * 1.08 * width, 0)
    await expect.poll(async () => (await styleOf(button)).glow.opacity, { timeout: 20_000 }).toBe(1)
    await expect.poll(async () => (await styleOf(button)).tri.width, { timeout: 20_000 }).toBeCloseTo(0.9 * width, 0)
    await expect.poll(async () => (await styleOf(button)).label.transform, { timeout: 20_000, message: '字 ×1.02（:272）' }).toMatch(/^matrix\(1\.02, 0, 0, 1\.02,/)
    const s1 = await s1Of(page)
    await expect
      .poll(async () => Math.abs(parseFloat((await styleOf(button)).label.letterSpacing) - 1.4 * s1), { timeout: 20_000, message: '字距 1.4（:85）' })
      .toBeLessThanOrEqual(0.1)

    // 离开：取消选中。
    await page.mouse.move(8, 8)
    await expect(button).toHaveAttribute('data-selected', 'false')
    const leaving = await styleOf(button)
    expect(ms(leaving.block.transitionDuration, 1), '离开：hover_duration / 2（:279）').toEqual([200])
    expect(ms(leaving.label.transitionDuration, 2)).toEqual([200, 200])
    expect(ms(leaving.glow.transitionDuration, 2), '光晕淡出 200（:284），宽仍 400（:280）').toEqual([200, 400])
    expect(leaving.glow.transitionProperty).toBe('opacity, width')
    // 选中过一次之后，光晕的闲置宽回到 idle_width × 1.08（:280）。
    await expect.poll(async () => (await styleOf(button)).glow.width, { timeout: 20_000 }).toBeCloseTo(0.864 * width, 0)
  })

  test('Esc 暂停后鼠标悬停：按钮与色块上没有焦点环（官方没有环）；方向键选中时才有可见的环，鼠标再动就收掉', async ({ page }) => {
    await startGame(page, demoOszPayload('osu'))
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape') // 上一次输入是键盘：Chromium 会把程序聚焦判成 :focus-visible
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.mouse.move(8, 8)

    const ringOf = (testid: string) =>
      page.getByTestId(testid).evaluate((el) => ({
        button: getComputedStyle(el).outlineStyle,
        block: getComputedStyle(el, '::after').outlineStyle,
        focused: document.activeElement === el,
      }))

    await hoverByMouseMove(page, page.getByTestId('pause-restart'))
    await page.waitForTimeout(500)
    expect(await ringOf('pause-restart'), '鼠标选中：没有环').toEqual({ button: 'none', block: 'none', focused: false })

    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
    expect(await ringOf('pause-quit'), '键盘选中：色块上有环，选中态可见').toEqual({ button: 'none', block: 'solid', focused: true })

    await hoverByMouseMove(page, page.getByTestId('pause-resume'))
    await page.waitForTimeout(500)
    expect(await ringOf('pause-resume'), '鼠标再选别的：新的没有环').toEqual({ button: 'none', block: 'none', focused: false })
    expect(await ringOf('pause-quit'), '键盘选中的旧环收掉').toEqual({ button: 'none', block: 'none', focused: false })
  })

  test('失败菜单：保存成绩横栏是网格最后一行（在流里、贴底、高 50），标题与信息文字各占一条等高的弹性行', async ({ page }) => {
    await startGame(page, failerOsz())
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await page.mouse.move(8, 8)

    const s1 = await s1Of(page)
    const menu = await rectOf(page.getByTestId('fail-menu'))
    const bar = await rectOf(page.getByTestId('fail-save-bar'))
    const retry = await rectOf(page.getByTestId('fail-retry'))
    const quit = await rectOf(page.getByTestId('fail-quit'))
    const title = await rectOf(page.locator('#fail-menu-title'))
    const info = await rectOf(page.locator('[data-testid="fail-menu"] .info'))

    expect(Math.abs(bar.y + bar.h - (menu.y + menu.h)), '横栏贴着菜单底边').toBeLessThanOrEqual(TOL)
    expect(Math.abs(bar.h - 50 * s1), '横栏高 50（FailOverlay.cs:34）').toBeLessThanOrEqual(TOL)
    expect(Math.abs(bar.w - menu.w), '横栏全宽').toBeLessThanOrEqual(TOL)
    expect(Math.abs(retry.h - 80 * s1)).toBeLessThanOrEqual(TOL)
    expect(Math.abs(quit.y - (retry.y + retry.h) - 2 * s1)).toBeLessThanOrEqual(TOL)

    // 上弹性行 = 按钮组上沿到菜单顶；下弹性行 = 横栏上沿到按钮组下沿；两条等高（GameplayMenuOverlay.cs:102-108），按钮组落在两者之间。
    const buttonsBottom = quit.y + quit.h
    const rowAbove = retry.y - menu.y
    const rowBelow = bar.y - buttonsBottom
    expect(Math.abs(rowAbove - rowBelow), '两条弹性行等高').toBeLessThanOrEqual(1.5)
    expect(Math.abs(title.y + title.h / 2 - (menu.y + rowAbove / 2)), '标题在上弹性行正中').toBeLessThanOrEqual(1.5)
    expect(Math.abs(info.y + info.h / 2 - (buttonsBottom + rowBelow / 2)), '信息文字在下弹性行正中').toBeLessThanOrEqual(1.5)
  })
})
