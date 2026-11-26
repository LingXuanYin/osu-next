// 46d 2b（D262）：全站默认文字阴影，以及官方 `Shadow = false` 的元素本仓也没有阴影。
//
// 官方（pinned-b11b274d / pinned-framework-2026.629.0）：`OsuSpriteText` 构造时设 `Shadow = true`（OsuSpriteText.cs:17-21）；
// 框架缺省阴影 (0, 0.06 × 字号)、不模糊，alpha 再乘文字色 max(R,G,B)²（SpriteText.cs:194、213、508-509；
// SpriteText.DrawNode.cs:55-61）。本仓的换算与 05d 跑马灯相同（`src/screens/menu/MainMenu.svelte` 的 `.mm-ticker*`）：
// 偏移 `0 0.06em`、不模糊、alpha = 0.2 × (max/255)²，颜色用相对色语法从文字色算。
// 断言读计算样式（getComputedStyle），不读 CSS 源码。
// HUD 计数器（官方 ArgonCounterTextComponent.cs:147 的 Shadow = false）在 46d2b-fixed-width.spec.ts 的游玩用例里断言。
import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'

const DEMO_OSU = demoOszPayload('osu')

interface ShadowParts {
  r: number
  g: number
  b: number
  alpha: number
  xPx: number
  yPx: number
  blurPx: number
}

/** 拆计算值 `color(srgb …) 0px 1.44px 0px` 或 `rgba(…) 0px 1.44px 0px`；只接受恰好一层，其余返回 undefined。 */
function parseShadow(value: string): ShadowParts | undefined {
  if (value === 'none') return undefined
  const lengths = [...value.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]))
  if (lengths.length !== 3) return undefined
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/.exec(value)
  if (srgb) {
    return {
      r: Number(srgb[1]) * 255,
      g: Number(srgb[2]) * 255,
      b: Number(srgb[3]) * 255,
      alpha: srgb[4] === undefined ? 1 : Number(srgb[4]),
      xPx: lengths[0]!,
      yPx: lengths[1]!,
      blurPx: lengths[2]!,
    }
  }
  const rgba = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(value)
  if (!rgba) return undefined
  return {
    r: Number(rgba[1]),
    g: Number(rgba[2]),
    b: Number(rgba[3]),
    alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
    xPx: lengths[0]!,
    yPx: lengths[1]!,
    blurPx: lengths[2]!,
  }
}

function parseRgb(value: string): { r: number; g: number; b: number } | undefined {
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(value)
  return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) } : undefined
}

interface Computed {
  textShadow: string
  color: string
  fontSizePx: number
}

async function computedOf(page: Page, selector: string): Promise<Computed | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)
    if (!el) return null
    const cs = getComputedStyle(el)
    return { textShadow: cs.textShadow, color: cs.color, fontSizePx: Number.parseFloat(cs.fontSize) }
  }, selector)
}

/** 官方换算：偏移 0.06 × 字号（竖直），模糊 0，阴影色黑，alpha = 0.2 × (max(R,G,B)/255)²。 */
function expectDefaultShadow(c: Computed, label: string): void {
  const shadow = parseShadow(c.textShadow)
  expect(shadow, `${label}：阴影应恰好一层、可解析，实际 ${c.textShadow}`).toBeDefined()
  const rgb = parseRgb(c.color)
  expect(rgb, `${label}：文字颜色可解析（${c.color}）`).toBeDefined()
  const max = Math.max(rgb!.r, rgb!.g, rgb!.b) / 255
  expect([shadow!.r, shadow!.g, shadow!.b], `${label}：阴影色为黑`).toEqual([0, 0, 0])
  expect(shadow!.xPx, `${label}：水平偏移为 0`).toBeCloseTo(0, 2)
  expect(shadow!.yPx, `${label}：竖直偏移 = 0.06 × 字号（${c.fontSizePx}px）`).toBeCloseTo(0.06 * c.fontSizePx, 1)
  expect(shadow!.blurPx, `${label}：不模糊`).toBeCloseTo(0, 2)
  expect(shadow!.alpha, `${label}：alpha = 0.2 × max²（max=${max.toFixed(3)}）`).toBeCloseTo(0.2 * max * max, 2)
}

test.describe('全站默认阴影（主菜单 / 设置，无需谱面）', () => {
  test('提示卡与主菜单按钮的文字带官方换算的默认阴影', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('menu-tip')).toBeVisible({ timeout: 15_000 })
    expectDefaultShadow((await computedOf(page, '[data-testid="menu-tip"]'))!, '提示卡')

    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('menu-button-settings')).toBeVisible()
    expectDefaultShadow((await computedOf(page, '[data-testid="menu-button-settings"] .mm-button-text'))!, '主菜单「设置」文字')

    expect(errors).toEqual([])
  })

  test('设置页的控件（关闭按钮，一个 button）的文字带默认阴影', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    expectDefaultShadow((await computedOf(page, '[data-testid="settings-close"]'))!, '设置页「关闭」按钮')
    expect(errors).toEqual([])
  })
})

test.describe('官方 Shadow = false 的元素（选歌页，导入 demo 谱面）', () => {
  test('星级胶囊没有阴影（官方 StarRatingDisplay.cs:134 的 Shadow = false）；同一页的普通文字仍有默认阴影', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    const set = page.locator('[data-testid="beatmap-set"]', { hasText: 'osu!standard' }).first()
    await set.waitFor({ state: 'visible', timeout: 60_000 })
    await set.click()
    await expect(page.getByTestId('row-star').first()).toBeVisible({ timeout: 15_000 })

    const rowStar = await computedOf(page, '[data-testid="row-star"]')
    expect(rowStar?.textShadow, '列表里的星级胶囊：text-shadow 应为 none').toBe('none')
    const selectedStar = await computedOf(page, '[data-testid="selected-star"]')
    expect(selectedStar?.textShadow, '详情里的星级徽章：text-shadow 应为 none').toBe('none')
    // 官方 ModSwitchTiny.cs:93（Shadow = false）对应 Mods 浮层里的芯片缩写字。
    await page.getByTestId('footer-mods').click()
    await expect(page.getByTestId('mods-overlay')).toBeVisible({ timeout: 15_000 })
    const acronym = await computedOf(page, '[data-testid="mod-panel"] .ss-mod-chip-acronym')
    expect(acronym?.textShadow, 'Mods 芯片的缩写字：text-shadow 应为 none').toBe('none')
    await page.getByTestId('footer-mods-close').click()
    await expect(page.getByTestId('mods-overlay')).toBeHidden({ timeout: 15_000 })
    expectDefaultShadow((await computedOf(page, '[data-testid="set-title"]'))!, '选歌页曲名（普通文字）')
    expect(errors).toEqual([])
  })
})
