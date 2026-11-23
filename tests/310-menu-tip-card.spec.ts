// 310：主菜单提示卡照官方版式（`MenuTipDisplay.cs:47-108`）：灯泡图标、标题行下面另起一段的正文、16 字号、外宽 620u、圆角 10、半透明底。
//
// 期望值从官方源码闭式来，单位 u 同 117（`unitFor`）：
//   · 文本宽 600、外边距 10 ⇒ 卡外宽 620、文字区 600（`MenuTipDisplay.cs:63-70`）；字号 16（`:90`、`:92-96`）；圆角 10（`:52`）；
//     底 #171A1C、alpha 0.75（`:57-58`）——色值不抄，取本仓 `--surface-2` 的同色阶 token，理由见票面「已知偏离」与报告；
//     描边 1px `--border-strong`：官方没有（`:47-62` 只有 Box），本仓有意保留——默认背景上卡与背景几乎同亮，无描边则看不出边界（报告 §5.1 的读数）。
//   · 行距与段距（framework `TextFlowContainer.cs` 的 `InnerFlow.ComputeLayoutPositions`）：每个子项的 rowHeight 把 `Spacing` 计进行高，
//     所以行距 = 行高 h + Spacing.Y（`MenuTipDisplay.cs:68` 的 `Spacing = (0, 2)`）；`AddParagraph` 先加一个段落换行，段距 = 0.5 × 行距（`ParagraphSpacing` 缺省 0.5，`:386`）。
//     h 是官方 Torus 字体 16 的 SpriteText 行高，资源字体不在仓库里，取 1.2 × 16 = 19.2u 近似（报告里标明），即行距 21.2u、段距 10.6u。
//     由此：标题行与正文的 offsetTop 相差 31.8u；一行正文的卡高 = 10 + 21.2 + 10.6 + 21.2 + 10 = 73u。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { MENU_TIP_POOL, menuTipText } from '../src/screens/menu/tips.ts'
import { setSetting } from '../src/settings/store.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildMenuBackgroundOsk, decodePng } from './helpers/menu05b'
import { importSkinFileInSettings } from './helpers/skinImport'

const PITCH = 21.2 // 行距（u）：行高 19.2 + Spacing.Y 2
const PARAGRAPH_GAP = PITCH * 0.5 // 段距（u）：ParagraphSpacing 0.5 × 行距
const CARD_PAD = 10 // 外边距（u）：`Margin = new MarginPadding(10)`
const ICON_W_RATIO = 352 / 512 // 灯泡字形的宽高比（FA5 viewBox）
const BORDER_PX = 1 // 卡的描边宽（CSS px，不随 u 缩放）
// 描边对卡外的对比度下限。这是回归下限，不是设计目标：改动前是 1.01（看不出边界），现在默认背景上峰值 1.86 ～ 2.58。
// WCAG 1.4.11 要 3:1，默认背景上本段没有达到（描边按 `--border-strong` 的原色是约 3.9:1，但 1px 边在小数像素位置只显出一部分）；报告 §5.1 写明。
const BORDER_MIN_CONTRAST = 1.5
const BRIGHT_RGB: [number, number, number] = [242, 240, 246] // 亮背景用的合成纯色（近白），不用真实皮肤资源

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
  borderStyle: string
  borderColor: string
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
      borderStyle: cs.borderTopStyle,
      borderColor: cs.borderTopColor,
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

type Rgb = [number, number, number]

/** WCAG 2.x 相对亮度。 */
function luminanceOf([r, g, b]: Rgb): number {
  const lin = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG 2.x 对比度（1 ～ 21）。 */
function contrastOf(a: Rgb, b: Rgb): number {
  const la = luminanceOf(a)
  const lb = luminanceOf(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

interface CardMeasure {
  /** 卡外 2 css px 处的背景像素。 */
  outside: Rgb
  /** 描边那一列的像素（取对卡外对比度最大的一列）：有描边时是描边的颜色，没有时只是卡的底。 */
  border: Rgb
  /** 那一列的设备像素下标。 */
  borderCol: number
  /** 卡内左侧留白（只有底，没有字）。 */
  inside: Rgb
  /** 正文字色对卡内底的对比度（WCAG AA 正文要 4.5）。 */
  bodyText: number
  /** 标题字色对卡内底的对比度。 */
  titleText: number
  /** 描边（卡左缘那一列）对卡外背景。 */
  borderContrast: number
  /** 卡内底对卡外背景：没有描边时就是边界的全部对比度，改动前是 1.01 量级，看不出卡的边界。 */
  cardContrast: number
}

/**
 * 从真实截图量卡的边界与字的对比度（像素经 `decodePng` 解码，不读 CSS 数值去推）。调用前卡要已经入场完。
 * 采样点都在卡左侧的同一条水平线上：卡外 3 px、卡的左缘那一列、卡内左侧 4 px（留白里没有字）。
 */
interface CardGeo {
  dpr: number
  left: number
  top: number
  width: number
  height: number
  midY: number
  bodyColor: string
  titleColor: string
  opacity: string
  parentOpacity: string
}

function readCardGeo(page: Page): Promise<CardGeo> {
  return page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')!
    const r = card.getBoundingClientRect()
    return {
      dpr: window.devicePixelRatio,
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      midY: r.top + r.height / 2,
      bodyColor: getComputedStyle(card.querySelector<HTMLElement>('.mm-tip-body')!).color,
      titleColor: getComputedStyle(card.querySelector<HTMLElement>('.mm-tip-title')!).color,
      opacity: getComputedStyle(card).opacity,
      parentOpacity: getComputedStyle(card.parentElement!).opacity,
    }
  })
}

/**
 * 截一帧「卡已完全显示」的图：截图前后各读一次几何与样式，前后一致且不透明度都是 1 才算数，读数与截图同一帧。
 * 入场是 600 ms 延迟后 800 ms 淡入，退场在 1000 + 80×字数 ms 后开始（`MenuTipDisplay.cs:110-118`）；
 * 短提示的完整显示只有几百毫秒，所以不能先等一段时间再量，只能等它显示好了就截。
 */
async function captureSteady(page: Page): Promise<{ geo: CardGeo; png: Buffer }> {
  const shown = (): boolean => {
    const c = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')
    return !!c && getComputedStyle(c).opacity === '1' && getComputedStyle(c.parentElement!).opacity === '1'
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    await page.waitForFunction(shown, undefined, { timeout: 20_000 })
    const before = await readCardGeo(page)
    const png = await page.screenshot()
    const after = await readCardGeo(page)
    if (JSON.stringify(before) === JSON.stringify(after) && before.opacity === '1' && before.parentOpacity === '1') return { geo: before, png }
  }
  throw new Error('30 次尝试都没截到完全显示的提示卡')
}

async function measureCard(page: Page): Promise<CardMeasure & { png: Buffer }> {
  const { geo, png } = await captureSteady(page)
  const img = decodePng(png)
  // Chromium 把盒子的边对齐到整数设备像素：描边的第一列是 round(left × dpr)，宽 round(1 × dpr) 个设备像素。
  // 卡外取左侧 2 css px，卡内取描边之后 2 css px（那里是内边距，没有字）。
  const edge = Math.round(geo.left * geo.dpr)
  const borderDev = Math.round(BORDER_PX * geo.dpr)
  const pad = 2 * geo.dpr
  const row = Math.floor(geo.midY * geo.dpr)
  const at = (col: number): Rgb => {
    const [r, g, b] = img.getPixel(col, row)
    return [r, g, b]
  }
  const outside = at(edge - pad)
  // 描边占的列是 edge ～ edge+borderDev-1；小数位置可能让它偏到左邻列，所以在 edge-1 ～ edge+borderDev-1 里取对卡外对比度最大的一列。
  // 右侧不取：那是卡的底，亮背景下对比度更高，会被误认成描边。
  let borderCol = edge
  for (let col = edge - 1; col <= edge + borderDev - 1; col++) {
    if (contrastOf(at(col), outside) > contrastOf(at(borderCol), outside)) borderCol = col
  }
  const border = at(borderCol)
  const inside = at(edge + borderDev + pad)
  const toRgb = (value: string): Rgb => {
    const c = parseColor(value)
    return [c.r, c.g, c.b]
  }
  return {
    outside,
    border,
    borderCol,
    inside,
    bodyText: contrastOf(toRgb(geo.bodyColor), inside),
    titleText: contrastOf(toRgb(geo.titleColor), inside),
    borderContrast: contrastOf(border, outside),
    cardContrast: contrastOf(inside, outside),
    png,
  }
}

/** 读数与截图存档：`OW_ARTIFACT_DIR` 下的 `310/`（与 117 同一约定，远端门禁会拉回来）；没设时落在本用例的输出目录。 */
function saveArtifact(name: string, data: string | Buffer): void {
  const base = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '310') : test.info().outputPath()
  mkdirSync(base, { recursive: true })
  writeFileSync(join(base, name), data)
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

    test('标题行与正文分行：正文另起一段（标题行到正文 = 1.5 行距）；字号 16u；正文常规字重、标题半粗；正文文字区 600u 减两侧 1px 描边；卡外宽 620u', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      const r = await read(page)
      expect(Math.abs(r.cardW - 620 * u), `卡外宽 ${r.cardW}，应为 ${620 * u}`).toBeLessThan(1)
      // 描边占去两侧各 1 px：卡外宽 620u 不变，文字区少两道描边。
      expect(Math.abs(r.bodyW - (600 * u - 2 * BORDER_PX)), `正文宽 ${r.bodyW}，应为 ${600 * u - 2 * BORDER_PX}`).toBeLessThan(1)
      expect(Math.abs(r.bodyFont - 16 * u), `正文字号 ${r.bodyFont}`).toBeLessThan(0.05)
      expect(Math.abs(r.titleFont - 16 * u), `标题字号 ${r.titleFont}`).toBeLessThan(0.05)
      expect(r.bodyWeight, '正文字重').toBe('400')
      expect(Number(r.titleWeight), '标题字重应为半粗').toBeGreaterThanOrEqual(600)
      // offsetTop / offsetHeight 取整（±1 px），所以这两条用 1 px 的容差。
      expect(Math.abs(r.titleH - PITCH * u), `标题行高 ${r.titleH}`).toBeLessThan(1)
      expect(Math.abs(r.bodyTop - r.titleTop - (PITCH + PARAGRAPH_GAP) * u), `标题到正文 ${r.bodyTop - r.titleTop}，应为 ${(PITCH + PARAGRAPH_GAP) * u}`).toBeLessThan(1)
      expect(errors).toEqual([])
    })

    test('一行正文的卡高 73u 加上下各 1px 描边（上下边距 10 + 标题行 21.2 + 段距 10.6 + 正文行 21.2 + 边距 10）', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      await setBodyText(page, 'Tip')
      const r = await read(page)
      const expected = 2 * CARD_PAD + PITCH + PARAGRAPH_GAP + PITCH
      expect(Math.abs(r.cardH - (expected * u + 2 * BORDER_PX)), `一行卡高 ${r.cardH}，应为 ${expected * u + 2 * BORDER_PX}`).toBeLessThan(1)
      expect(errors).toEqual([])
    })

    test('卡：圆角 10u；1px 描边（--border-strong）；底是 --surface-2 的 0.75 半透明（色相与明度取本仓同色阶 token）；无外阴影', async ({ page }) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      await openTopLevel(page)
      const r = await read(page)
      expect(Math.abs(r.radius - 10 * u), `圆角 ${r.radius}，应为 ${10 * u}`).toBeLessThan(0.05)
      expect(r.borderW, '描边宽').toBe(BORDER_PX)
      expect(r.borderStyle, '描边样式').toBe('solid')
      const borderToken = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.borderTopStyle = 'solid'
        probe.style.borderTopColor = 'var(--border-strong)'
        document.body.appendChild(probe)
        const c = getComputedStyle(probe).borderTopColor
        probe.remove()
        return c
      })
      expect(r.borderColor, '描边色应是 --border-strong').toBe(borderToken)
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

    test('卡的边界在默认背景上看得出：描边对卡外的对比度 ≥ 1.5（回归下限，改动前 1.01；WCAG 1.4.11 的 3:1 未达到，报告 §5.1）；正文与标题对卡底都 ≥ 4.5（WCAG AA 正文）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openTopLevel(page)
      const { png, ...m } = await measureCard(page)
      saveArtifact(`tip-default-${vp.width}x${vp.height}.json`, JSON.stringify(m, null, 2))
      saveArtifact(`tip-default-${vp.width}x${vp.height}.png`, png)
      expect(m.borderContrast, `默认背景：描边（第 ${m.borderCol} 列）对卡外 ${m.borderContrast.toFixed(2)}（卡内对卡外 ${m.cardContrast.toFixed(2)}）`).toBeGreaterThanOrEqual(BORDER_MIN_CONTRAST)
      expect(m.bodyText, `默认背景：正文对卡底 ${m.bodyText.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
      expect(m.titleText, `默认背景：标题对卡底 ${m.titleText.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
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

test.describe('亮背景：合成的 menu-background（纯色 PNG，不用真实皮肤资源）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('导入亮色皮肤后，卡的描边与两段字都看得清（对比度见断言）；截图与读数存档', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await importSkinFileInSettings(page, buildMenuBackgroundOsk(BRIGHT_RGB), 'menu-bright.osk')
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden({ timeout: 15_000 })
    // 提示卡的入场只在挂载、展开时放一次（`tips.ts` 的 envelope）；设置页来回走一趟，它早已放完、不会再放。
    // 所以重新载入页面，按默认用例的同一套步骤展开（皮肤已导入，应当仍在）。
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await expect(page.getByTestId('menu-skin-background')).toBeVisible()
    await expect(page.getByTestId('menu-tip')).toBeVisible()
    await page.mouse.move(5, 5)
    const { png, ...m } = await measureCard(page)
    saveArtifact('tip-bright-1920x1080.png', png)
    saveArtifact('tip-bright-1920x1080.json', JSON.stringify(m, null, 2))
    expect(m.borderContrast, `亮背景：描边（第 ${m.borderCol} 列）对卡外 ${m.borderContrast.toFixed(2)}`).toBeGreaterThanOrEqual(BORDER_MIN_CONTRAST)
    expect(m.bodyText, `亮背景：正文对卡底 ${m.bodyText.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
    expect(m.titleText, `亮背景：标题对卡底 ${m.titleText.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
    expect(errors).toEqual([])
  })
})
