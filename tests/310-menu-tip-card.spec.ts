// 310：主菜单提示卡照官方版式（`MenuTipDisplay.cs:47-108`）：灯泡图标、标题行下面另起一段的正文、16 字号、外宽 620u、圆角 10、半透明底。
//
// 期望值从官方源码闭式来，单位 u 同 117（`unitFor`）：
//   · 文本宽 600、外边距 10 ⇒ 卡外宽 620、文字区 600（`MenuTipDisplay.cs:63-70`）；字号 16（`:90`、`:92-96`）；圆角 10（`:52`）；
//     底 #171A1C、alpha 0.75（`:57-58`）——色值不抄，取本仓 `--surface-2` 的同色阶 token，理由见票面「已知偏离」与报告；
//   · 行距与段距（framework `TextFlowContainer.cs` 的 `InnerFlow.ComputeLayoutPositions`）：每个子项的 rowHeight 把 `Spacing` 计进行高，
//     所以行距 = 行高 h + Spacing.Y（`MenuTipDisplay.cs:68` 的 `Spacing = (0, 2)`）；`AddParagraph` 先加一个段落换行，段距 = 0.5 × 行距（`ParagraphSpacing` 缺省 0.5，`:386`）。
//     h 是官方 Torus 字体 16 的 SpriteText 行高，资源字体不在仓库里，取 1.2 × 16 = 19.2u 近似（报告里标明），即行距 21.2u、段距 10.6u。
//     由此：标题行与正文的 offsetTop 相差 31.8u；一行正文的卡高 = 10 + 21.2 + 10.6 + 21.2 + 10 = 73u。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { MENU_TIP_POOL, menuTipText } from '../src/screens/menu/tips.ts'
import { setSetting } from '../src/settings/store.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

const PITCH = 21.2 // 行距（u）：行高 19.2 + Spacing.Y 2
const PARAGRAPH_GAP = PITCH * 0.5 // 段距（u）：ParagraphSpacing 0.5 × 行距
const CARD_PAD = 10 // 外边距（u）：`Margin = new MarginPadding(10)`
const ICON_W_RATIO = 352 / 512 // 灯泡字形的宽高比（FA5 viewBox）

function unitFor(w: number, h: number): number {
  const s1 = Math.min(w / 1024, h / 768)
  return Math.min(w / 1024, (h - 40 * s1) / 768)
}

async function openTopLevel(page: Page): Promise<void> {
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('menu-logo').click()
  await expect(menu).toHaveAttribute('data-stage', 'topLevel')
  await page.mouse.move(5, 5)
  await expect(page.getByTestId('menu-tip')).toBeVisible()
  await page.waitForTimeout(800) // 与 117 同：按钮与提示卡的入场走完再量
}

/** 把正文的文本节点的字换成 `text`（不换节点本身：Svelte 还持有它）。 */
async function setBodyText(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    const body = document.querySelector<HTMLElement>('[data-testid="menu-tip"] .mm-tip-body')!
    const node = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode() as Text | null
    if (!node) throw new Error('正文没有文本节点')
    node.textContent = t
  }, text)
}

interface Reading {
  cardW: number
  cardH: number
  titleTop: number
  titleH: number
  bodyTop: number
  bodyW: number
  bodyFont: number
  titleFont: number
  bodyWeight: string
  titleWeight: string
  radius: number
  borderW: number
  shadow: string
  bg: string
  cornerShape: string
  iconIn: boolean
  iconAria: string | null
  iconH: number
  iconW: number
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')!
    const title = card.querySelector<HTMLElement>('.mm-tip-title')!
    const body = card.querySelector<HTMLElement>('.mm-tip-body')!
    const icon = card.querySelector<SVGSVGElement>('svg[data-icon="lightbulb"]')
    const cs = getComputedStyle(card)
    const titleBold = title.querySelector('b') ?? title
    const iconStyle = icon ? getComputedStyle(icon) : null
    return {
      cardW: card.offsetWidth,
      cardH: card.offsetHeight,
      titleTop: title.offsetTop,
      titleH: title.offsetHeight,
      bodyTop: body.offsetTop,
      bodyW: body.offsetWidth,
      bodyFont: Number.parseFloat(getComputedStyle(body).fontSize),
      titleFont: Number.parseFloat(getComputedStyle(title).fontSize),
      bodyWeight: getComputedStyle(body).fontWeight,
      titleWeight: getComputedStyle(titleBold).fontWeight,
      radius: Number.parseFloat(cs.borderTopLeftRadius),
      borderW: Number.parseFloat(cs.borderTopWidth),
      shadow: cs.boxShadow,
      bg: cs.backgroundColor,
      cornerShape: cs.getPropertyValue('corner-shape'),
      iconIn: icon !== null && title.contains(icon),
      iconAria: icon ? icon.getAttribute('aria-hidden') : null,
      iconH: iconStyle ? Number.parseFloat(iconStyle.height) : Number.NaN,
      iconW: iconStyle ? Number.parseFloat(iconStyle.width) : Number.NaN,
    }
  })
}

/** 计算值里的颜色：`rgb(r g b / a)`、`rgba(r, g, b, a)` 或 `color(srgb r g b / a)`（0–1），统一成 0–255 与 0–1。 */
function parseColor(value: string): { r: number; g: number; b: number; a: number } {
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(value)
  if (srgb) {
    return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a: srgb[4] === undefined ? 1 : Number(srgb[4]) }
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(value)
  if (!rgb) throw new Error(`读不出颜色：${value}`)
  return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) }
}

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test.describe(`310 视口 ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp })

    test('灯泡在标题行里：16u 高（1em，与标题同字号）、宽按字形比例、装饰性（aria-hidden）', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      const r = await read(page)
      expect(r.iconIn, '灯泡不在标题行里').toBe(true)
      expect(r.iconAria, '灯泡应是装饰性的').toBe('true')
      expect(Math.abs(r.iconH - 16 * u), `灯泡高 ${r.iconH}，应为 ${16 * u}`).toBeLessThan(0.5)
      expect(Math.abs(r.iconW - 16 * u * ICON_W_RATIO), `灯泡宽 ${r.iconW}`).toBeLessThan(0.5)
      expect(errors).toEqual([])
    })

    test('标题行与正文分行：正文另起一段（标题行到正文 = 1.5 行距）；字号 16u；正文常规字重、标题半粗；正文文字区 600u；卡外宽 620u', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      const r = await read(page)
      expect(Math.abs(r.cardW - 620 * u), `卡外宽 ${r.cardW}，应为 ${620 * u}`).toBeLessThan(1)
      expect(Math.abs(r.bodyW - 600 * u), `正文宽 ${r.bodyW}，应为 ${600 * u}`).toBeLessThan(1)
      expect(Math.abs(r.bodyFont - 16 * u), `正文字号 ${r.bodyFont}`).toBeLessThan(0.05)
      expect(Math.abs(r.titleFont - 16 * u), `标题字号 ${r.titleFont}`).toBeLessThan(0.05)
      expect(r.bodyWeight, '正文字重').toBe('400')
      expect(Number(r.titleWeight), '标题字重应为半粗').toBeGreaterThanOrEqual(600)
      // offsetTop / offsetHeight 取整（±1 px），所以这两条用 1 px 的容差。
      expect(Math.abs(r.titleH - PITCH * u), `标题行高 ${r.titleH}`).toBeLessThan(1)
      expect(Math.abs(r.bodyTop - r.titleTop - (PITCH + PARAGRAPH_GAP) * u), `标题到正文 ${r.bodyTop - r.titleTop}，应为 ${(PITCH + PARAGRAPH_GAP) * u}`).toBeLessThan(1)
      expect(errors).toEqual([])
    })

    test('一行正文的卡高 73u（上下边距 10 + 标题行 21.2 + 段距 10.6 + 正文行 21.2 + 边距 10）', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      await setBodyText(page, 'Tip')
      const r = await read(page)
      const expected = 2 * CARD_PAD + PITCH + PARAGRAPH_GAP + PITCH
      expect(Math.abs(r.cardH - expected * u), `一行卡高 ${r.cardH}，应为 ${expected * u}`).toBeLessThan(1)
      expect(errors).toEqual([])
    })

    test('卡：圆角 10u；底是 --surface-2 的 0.75 半透明（色相与明度取本仓同色阶 token）；无描边、无外阴影', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      const r = await read(page)
      expect(Math.abs(r.radius - 10 * u), `圆角 ${r.radius}，应为 ${10 * u}`).toBeLessThan(0.05)
      expect(r.borderW, '无描边').toBe(0)
      expect(r.shadow, '无外阴影').toBe('none')
      const surface2 = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.backgroundColor = 'var(--surface-2)'
        document.body.appendChild(probe)
        const c = getComputedStyle(probe).backgroundColor
        probe.remove()
        return c
      })
      const bg = parseColor(r.bg)
      const token = parseColor(surface2)
      expect(Math.abs(bg.a - 0.75), `底的 alpha ${bg.a}`).toBeLessThan(0.01)
      for (const k of ['r', 'g', 'b'] as const) expect(Math.abs(bg[k] - token[k]), `底的 ${k} 通道 ${bg[k]} 与 --surface-2 ${token[k]} 不同`).toBeLessThan(1.5)
      if (await page.evaluate(() => CSS.supports('corner-shape', 'superellipse(1.3219)'))) {
        // K = log2(2.5)：CSS 的 superellipse(K) 指数是 2^K（css-borders-4 §3.7），与框架的 CornerExponent 2.5 对齐。
        expect(r.cornerShape, '支持 corner-shape 的浏览器里应是超椭圆').toContain('superellipse')
      }
      expect(errors).toEqual([])
    })
  })
}

for (const [lang, locale] of [
  ['en', 'en-US'],
  ['zh', 'zh-CN'],
  ['ja', 'ja-JP'],
  ['ko', 'ko-KR'],
] as const) {
  test.describe(`310 四种语言：${lang}`, () => {
    test.use({ locale, viewport: { width: 1280, height: 720 } })

    test('池里每条提示都放得下：正文没有横向溢出、标题没有横向溢出、卡在视口之内', async ({ page }) => {
      const errors = collectPageErrors(page)
      setSetting(SETTINGS_SCHEMA.language, lang)
      const texts = MENU_TIP_POOL.map((tip) => menuTipText(tip, {}))
      await openTopLevel(page)
      const rows = await page.evaluate((all) => {
        const card = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')!
        const title = card.querySelector<HTMLElement>('.mm-tip-title')!
        const body = card.querySelector<HTMLElement>('.mm-tip-body')!
        const node = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode() as Text
        return all.map((text) => {
          node.textContent = text
          const rect = card.getBoundingClientRect()
          return {
            text,
            bodyOverflow: body.scrollWidth - body.clientWidth,
            titleOverflow: title.scrollWidth - title.clientWidth,
            top: rect.top,
            bottom: rect.bottom,
            vh: window.innerHeight,
          }
        })
      }, texts)
      expect(rows.length, '池里的条数').toBe(MENU_TIP_POOL.length)
      for (const row of rows) {
        expect(row.bodyOverflow, `正文横向溢出：${row.text}`).toBeLessThanOrEqual(0.5)
        expect(row.titleOverflow, `标题横向溢出：${row.text}`).toBeLessThanOrEqual(0.5)
        expect(row.top, `卡超出视口顶：${row.text}`).toBeGreaterThanOrEqual(0)
        expect(row.bottom, `卡超出视口底：${row.text}`).toBeLessThanOrEqual(row.vh)
      }
      expect(errors).toEqual([])
    })
  })
}
