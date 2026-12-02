// #9：组标题的层与折角位置，照官方 `Panel` / `PanelGroup` / `PanelGroupStarDifficulty`（`../ppy-osu-ref/osu` @ pinned-b11b274d）。
//
//   选中层       `Panel.cs:277-290` `updateSelectedState`：只在 `Expanded || Selected` 时淡入；组标题永远不是 Selected（`BeatmapCarousel.cs:397-405` 组不可被选中），所以收起的组标题没有这一层。
//   键盘选中层   `Panel.cs:152-158,225-237`：`KeyboardSelected` 时是 Highlight1 0.1→0.4 的横向渐变（淡入后停在 0.5）；点组标题会把键盘光标放在它上面（`Carousel.cs:145-152` `Activate` → `setKeyboardSelection`），
//                收起时 `BeatmapCarousel.cs:359-366` 只收起不动光标，所以「点一下收起」之后的收起组标题带这层渐亮，是官方行为。
//   折角位置     `Panel.cs:113-125` 图标区（`iconContainer`）从 TopLevelContent 的左缘起；标题在图标区右侧 10 单位（`PanelGroup.cs:94` `X = 10`、`PanelGroupStarDifficulty.cs:96` `Margin.Left = 10`），
//                图标区宽收起 5、展开 20（`PanelGroup.cs:121`、`PanelGroupStarDifficulty.cs:180`）。
//
// 期望值独立写出：单位 u 读 `--ss-u` 的计算值，不 import 产品的 `src/screens/songSelect*.ts`。
import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { selectOption } from './helpers/dropdown'
import { openLibrary } from './helpers/songSelect43m'

interface HeaderReading {
  title: string
  expanded: boolean
  cursor: boolean
  /** 选中层（`.pl-selection`）、悬停层、键盘选中层（`::after`）此刻的不透明度。 */
  selection: number
  hover: number
  keyboardLayer: number
  /** 折角区与标题的左缘，相对面板左缘，单位 u；折角区的宽，单位 u。 */
  chevronLeft: number
  chevronWidth: number
  titleLeft: number
  /** 左端色带：宽（`--ss-strip-w`，单位 u）；画出来的第一层背景渐变里色带的颜色与结束处（单位 u）；此刻 `--ov-highlight1` 的计算色。 */
  stripWidth: number
  stripPaint: string
  stripStopU: number
  /** 渐变角（度）：斜切后应是 90 + atan(0.2)。 */
  stripAngleDeg: number
  highlight1: string
}

/** 当前挂载的组标题的读数。单位 u 现读 `--ss-u`，不假设窗口大小。 */
async function readHeaders(page: Page): Promise<HeaderReading[]> {
  return page.getByTestId('beatmap-sets').evaluate((list) =>
    [...list.querySelectorAll<HTMLElement>('.ss-group-header')].map((h) => {
      // 一单位的像素数：直接读 `--ss-u`（`px` 长度）；用探针元素量会被布局的 1/64 px 取整带偏 1.5%。
      const u = Number.parseFloat(getComputedStyle(h).getPropertyValue('--ss-u'))
      const box = h.getBoundingClientRect()
      const chevron = h.querySelector<HTMLElement>('.ss-group-chevron')!.getBoundingClientRect()
      const title = h.querySelector<HTMLElement>('.ss-group-title')!.getBoundingClientRect()
      const opacity = (el: Element, pseudo?: string) => Number(getComputedStyle(el, pseudo).opacity)
      // 画出来的第一层背景是「色带 → 透明」的渐变：`linear-gradient(<角度>, <色> <结束处>px, rgba(0, 0, 0, 0) <结束处>px)`。
      // 斜切之后角度是 101.31deg（垂直于 / 形左缘），结束处 = (面板顶边内缩 54u × 0.2 + 色带宽) × cos 11.31deg；这里还原成色带宽再与期望比。没有斜切时是 `to right`，结束处就是色带宽。
      const firstLayer = /^linear-gradient\((to right|([\d.]+)deg), (.+?) ([\d.]+)px, rgba\(0, 0, 0, 0\) [\d.]+px\)/.exec(getComputedStyle(h).backgroundImage)
      const slanted = firstLayer?.[2] !== undefined
      const cosShear = slanted ? Math.cos(((Number(firstLayer![2]) - 90) * Math.PI) / 180) : 1
      const shearInsetU = slanted ? 54 * 0.2 : 0
      const swatch = document.createElement('span')
      swatch.style.color = 'var(--ov-highlight1)'
      h.append(swatch)
      const highlight1 = getComputedStyle(swatch).color
      swatch.remove()
      return {
        stripWidth: Number.parseFloat(getComputedStyle(h).getPropertyValue('--ss-strip-w')) / u,
        stripPaint: firstLayer?.[3] ?? '（没有色带层）',
        stripAngleDeg: slanted ? Number(firstLayer![2]) : 90,
        stripStopU: firstLayer ? Number(firstLayer[4]) / cosShear / u - shearInsetU : -1,
        highlight1,
        title: h.querySelector('[data-testid="group-header-title"]')!.textContent!.trim(),
        expanded: h.getAttribute('aria-expanded') === 'true',
        cursor: h.getAttribute('data-keyboard-selected') === 'true',
        selection: opacity(h.querySelector('.pl-selection')!),
        hover: opacity(h.querySelector('.pl-hover')!),
        keyboardLayer: opacity(h, '::after'),
        chevronLeft: (chevron.left - box.left) / u,
        chevronWidth: chevron.width / u,
        titleLeft: (title.left - box.left) / u,
      }
    }),
  )
}

/** 指针停到轮播之外，并把进行中的有限动画跳到终点（折角宽度 500 ms、层淡入淡出 100–1000 ms），之后读数是静止态。 */
async function parkPointerAndSettle(page: Page): Promise<void> {
  await page.mouse.move(3, 700)
  const finish = () =>
    page.getByTestId('song-select').evaluate((root) => {
      for (const a of root.getAnimations({ subtree: true })) {
        const timing = a.effect?.getComputedTiming()
        if (a.playState === 'running' && timing && timing.endTime !== Infinity) a.finish()
      }
    })
  await finish()
  await page.waitForTimeout(150)
  await finish()
}

async function groupBy(page: Page, value: 'difficulty' | 'artist'): Promise<void> {
  await expect(page.getByTestId('group-select')).toBeEnabled({ timeout: 60_000 })
  await selectOption(page.getByTestId('group-select'), value)
  await expect(page.getByTestId('group-header').first()).toBeVisible()
}

function headerByTitle(page: Page, title: string): Locator {
  return page.getByTestId('group-header').filter({ has: page.getByTestId('group-header-title').getByText(title, { exact: true }) })
}

const near = (actual: number, expected: number) => Math.abs(actual - expected) < 0.25

test.describe('#9 组标题的层与折角位置', () => {
  test('收起、不是键盘光标所在项的组标题没有选中层、悬停层、键盘选中层（按难度分组与按艺术家分组）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    for (const mode of ['difficulty', 'artist'] as const) {
      await groupBy(page, mode)
      await parkPointerAndSettle(page)
      const readings = await readHeaders(page)
      const idle = readings.filter((r) => !r.expanded && !r.cursor)
      expect(idle.length, `${mode}：至少要有一个收起且不是光标的组标题可读`).toBeGreaterThan(0)
      for (const r of idle) {
        expect(r.selection, `${mode} 的「${r.title}」选中层`).toBe(0)
        expect(r.hover, `${mode} 的「${r.title}」悬停层`).toBe(0)
        expect(r.keyboardLayer, `${mode} 的「${r.title}」键盘选中层`).toBe(0)
      }
      // 展开的组标题（官方 `Expanded`）点亮选中层。
      for (const r of readings.filter((x) => x.expanded)) expect(r.selection, `${mode} 的展开组「${r.title}」选中层`).toBe(1)
    }
    expect(errors).toEqual([])
  })

  test('点一下收起的组标题，光标停在它上面：键盘选中层亮到 0.5，选中层仍是 0（官方 Activate 把键盘选中放到被点的面板）', async ({ page }) => {
    await openLibrary(page)
    await groupBy(page, 'difficulty')
    await parkPointerAndSettle(page)
    const target = (await readHeaders(page)).find((r) => !r.expanded && !r.cursor)!
    const header = headerByTitle(page, target.title)
    await header.click() // 展开
    await expect(header).toHaveAttribute('aria-expanded', 'true')
    await header.click() // 再点收起：光标仍在它上面
    await expect(header).toHaveAttribute('aria-expanded', 'false')
    await parkPointerAndSettle(page)
    await expect.poll(async () => (await readHeaders(page)).find((r) => r.title === target.title)?.keyboardLayer).toBeCloseTo(0.5, 2)
    const after = (await readHeaders(page)).find((r) => r.title === target.title)!
    expect(after.cursor).toBe(true)
    expect(after.selection).toBe(0)
    expect(after.expanded).toBe(false)
  })

  test('折角区贴着组标题左缘，标题在它右侧 10 单位（收起 5 + 10、展开 20 + 10），普通组标题与星级组标题一致', async ({ page }) => {
    await openLibrary(page)
    for (const mode of ['artist', 'difficulty'] as const) {
      await groupBy(page, mode)
      await parkPointerAndSettle(page)
      // 折角宽度是 500 ms 的 OutQuint 过渡；跳到终点之后仍可能有一帧在途，所以轮询到违规列表为空。
      await expect
        .poll(
          async () => {
            const readings = await readHeaders(page)
            if (!(readings.some((r) => r.expanded) && readings.some((r) => !r.expanded))) return [`${mode}：要同时有展开与收起的组标题`]
            const violations: string[] = []
            for (const r of readings) {
              const iconWidth = r.expanded ? 20 : 5
              if (!near(r.chevronLeft, 0)) violations.push(`${mode} 的「${r.title}」折角区左缘 ${r.chevronLeft.toFixed(2)}u，期望 0`)
              if (!near(r.chevronWidth, iconWidth)) violations.push(`${mode} 的「${r.title}」折角区宽 ${r.chevronWidth.toFixed(2)}u，期望 ${iconWidth}`)
              if (!near(r.titleLeft, iconWidth + 10)) violations.push(`${mode} 的「${r.title}」标题左缘 ${r.titleLeft.toFixed(2)}u，期望 ${iconWidth + 10}`)
            }
            return violations
          },
          { timeout: 5000 },
        )
        .toEqual([])
    }
  })

  test('普通组标题左端有 Highlight1 色带：宽 = 图标区宽（收起 5、展开 20），画出来的色带结束处与宽度一致（PanelGroup.cs:61-65,133）', async ({ page }) => {
    await openLibrary(page)
    await groupBy(page, 'artist')
    await parkPointerAndSettle(page)
    await expect
      .poll(
        async () => {
          const readings = await readHeaders(page)
          if (!(readings.some((r) => r.expanded) && readings.some((r) => !r.expanded))) return ['要同时有展开与收起的普通组标题']
          const violations: string[] = []
          for (const r of readings) {
            const width = r.expanded ? 20 : 5
            if (!near(r.stripWidth, width)) violations.push(`「${r.title}」色带宽 ${r.stripWidth.toFixed(2)}u，期望 ${width}`)
            if (Math.abs(r.stripAngleDeg - (90 + (Math.atan(0.2) * 180) / Math.PI)) > 0.05) violations.push(`「${r.title}」色带渐变角 ${r.stripAngleDeg}deg，期望 90 + atan(0.2) ≈ 101.31deg`)
            if (!near(r.stripStopU, width)) violations.push(`「${r.title}」色带画到 ${r.stripStopU.toFixed(2)}u，期望 ${width}`)
            if (r.stripPaint !== r.highlight1) violations.push(`「${r.title}」色带颜色 ${r.stripPaint}，期望 Highlight1 ${r.highlight1}`)
          }
          return violations
        },
        { timeout: 5000 },
      )
      .toEqual([])
  })
})
