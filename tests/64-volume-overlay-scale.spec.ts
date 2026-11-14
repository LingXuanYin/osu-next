// 64：音量浮层整块按外层单位 s1 等比（票面 `.scratch/rebuild/issues/64-volume-overlay-unscaled.md` 的 Agent Brief）。
//
// 官方 `VolumeOverlay` 挂在外层 `ScalingContainer(Everything)` 里（`OsuGame.cs:1141-1149` 的 `leftFloatingOverlayContent`、`:1195`），
// 所以浮层里任一长度 = 官方单位数 × s1，s1 = min(W/1024, H/768)（`OsuGame.cs:940-942`）。官方单位数：
//   · 渐变底宽 300、左边距与条间距 10（`VolumeOverlay.cs:31`、`:47-69`）；圆盘直径 Effect / Music 125、Master 150（`:72-74`）；
//   · 圆心数值字号 0.16 × 直径（`VolumeMeter.cs:207`）；名字标签 120 × 20、距圆盘 10、字号 16（`VolumeMeter.cs:39`、`:215-240`，`OsuFont.cs:16`）；
//   · 静音钮 30 × 30、图标 16（静音时 12）（`MuteButton.cs:42-45`、`:86-87`）。
// 拖动：官方的拖动位移在浮层的本地坐标里（外层单位），满量程 200 单位（`VolumeMeter.cs:345-355`）——所以屏幕上拖 200 × s1 个 CSS 像素才是满量程。
//
// 期望值都是「官方单位数 × 手算的 s1」，不 import 被测代码。尺寸取 `getComputedStyle`（不受选中放大 1.04 影响），容差 ±1 px。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(120_000)

type Viewport = { width: number; height: number }
const BASE: Viewport = { width: 1024, height: 768 }
const NARROW: Viewport = { width: 390, height: 844 }
const VIEWPORTS: readonly Viewport[] = [BASE, NARROW, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }]
/** 票面容差：±1 px。 */
const TOL = 1

const METERS = [
  { id: 'effect', units: 125 },
  { id: 'master', units: 150 },
  { id: 'music', units: 125 },
] as const

function s1Of(vp: Viewport): number {
  return Math.min(vp.width / 1024, vp.height / 768)
}

function label(vp: Viewport): string {
  return `${vp.width}×${vp.height}`
}

/** 改视口，等 :root 的 `--s1` 跟上，再等两帧让布局稳定。 */
async function setViewport(page: Page, vp: Viewport): Promise<void> {
  await page.setViewportSize(vp)
  await expect
    .poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1'))), { message: `${label(vp)}：:root 的 --s1` })
    .toBeCloseTo(s1Of(vp), 6)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

/** Alt+↑ 呼出浮层（隐藏时第一次只出浮层、不改音量，`VolumeOverlay.cs:100-112`）；已经在显示就不再按，免得改了音量。 */
async function showOverlay(page: Page): Promise<void> {
  const overlay = page.getByTestId('volume-overlay')
  if ((await overlay.getAttribute('data-visible')) !== 'true') await page.keyboard.press('Alt+ArrowUp')
  await expect(overlay).toHaveAttribute('data-visible', 'true')
}

type Reading = { name: string; got: number; want: number; /** `min`：只要求 ≥ want − TOL（标签宽是下限）。 */ min?: boolean }

/** 一次读完浮层里所有锚点；期望值在这里用官方单位数 × s1 算。 */
async function readGeometry(page: Page, s1: number): Promise<Reading[]> {
  const got = await page.evaluate(() => {
    const q = (testid: string): Element => {
      const el = document.querySelector(`[data-testid="${testid}"]`)
      if (!el) throw new Error(`找不到 ${testid}`)
      return el
    }
    const px = (v: string): number => parseFloat(v)
    const size = (el: Element): { w: number; h: number } => {
      const cs = getComputedStyle(el)
      return { w: px(cs.width), h: px(cs.height) }
    }
    const meters: Record<string, { w: number; h: number; left: number; labelW: number; labelH: number; labelFont: number; valueFont: number; gap: number }> = {}
    for (const id of ['effect', 'master', 'music']) {
      const dial = q(`volume-meter-dial-${id}`)
      const lab = q(`volume-meter-label-${id}`)
      const d = size(dial)
      const l = size(lab)
      meters[id] = {
        w: d.w,
        h: d.h,
        left: dial.getBoundingClientRect().left,
        labelW: l.w,
        labelH: l.h,
        labelFont: px(getComputedStyle(lab).fontSize),
        valueFont: px(getComputedStyle(q(`volume-meter-value-${id}`)).fontSize),
        gap: px(getComputedStyle(q(`volume-meter-${id}`)).columnGap),
      }
    }
    const mute = q('volume-mute-toggle')
    return {
      meters,
      backdropW: size(q('volume-backdrop')).w,
      flowGap: px(getComputedStyle(q('volume-flow')).rowGap),
      muteW: size(mute).w,
      muteH: size(mute).h,
      muteFont: px(getComputedStyle(mute).fontSize),
    }
  })

  const out: Reading[] = [
    { name: '渐变底宽', got: got.backdropW, want: 300 * s1 },
    { name: '条间距', got: got.flowGap, want: 10 * s1 },
    { name: '静音钮宽', got: got.muteW, want: 30 * s1 },
    { name: '静音钮高', got: got.muteH, want: 30 * s1 },
    { name: '静音钮图标字号', got: got.muteFont, want: 16 * s1 },
  ]
  for (const { id, units } of METERS) {
    const m = got.meters[id]!
    out.push(
      { name: `${id} 圆盘宽`, got: m.w, want: units * s1 },
      { name: `${id} 圆盘高`, got: m.h, want: units * s1 },
      { name: `${id} 圆盘左缘距视口左缘`, got: m.left, want: 10 * s1 },
      { name: `${id} 圆心数值字号`, got: m.valueFont, want: 0.16 * units * s1 },
      { name: `${id} 标签高`, got: m.labelH, want: 20 * s1 },
      { name: `${id} 标签宽（下限）`, got: m.labelW, want: 120 * s1, min: true },
      { name: `${id} 标签字号`, got: m.labelFont, want: 16 * s1 },
      { name: `${id} 圆盘到标签的间距`, got: m.gap, want: 10 * s1 },
    )
  }
  return out
}

function offenders(readings: readonly Reading[]): string[] {
  return readings
    .filter((r) => (r.min ? r.got < r.want - TOL : Math.abs(r.got - r.want) > TOL))
    .map((r) => `${r.name}：读到 ${r.got.toFixed(2)} px，期望 ${r.min ? '≥ ' : ''}${r.want.toFixed(2)} px`)
}

// 先红：64 之前浮层的长度都是固定 px，390×844 下 Master 圆盘仍是 150 px（期望 57.13）、渐变底仍是 300 px（期望 114.26）；
// 1920×1080 / 2560×1440 下仍是 1024×768 的大小；1024×768 下只有标签字号一项不对（14 px，期望 16）。
test('等比：浮层的几何与字号 = 官方单位数 × s1（四个视口，±1 px）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(BASE)
  await gotoSongSelect(page)

  // 四个视口都量完再断言：失败信息一次列全每个视口的违例（先红时能看到 390×844 / 1920×1080 / 2560×1440 各自红在哪）。
  const bad: string[] = []
  for (const vp of VIEWPORTS) {
    await setViewport(page, vp)
    await showOverlay(page)
    for (const line of offenders(await readGeometry(page, s1Of(vp)))) bad.push(`${label(vp)}（s1 = ${s1Of(vp).toFixed(4)}）${line}`)
  }
  expect(bad, '不等比的锚点（容差 ±1 px）').toEqual([])
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 静音时图标缩到 12、右留 2（`MuteButton.cs:86-87`）。
test('静音时图标字号 = 12 × s1', async ({ page }) => {
  const errors = collectPageErrors(page)
  const vp: Viewport = { width: 1920, height: 1080 }
  await page.setViewportSize(vp)
  await gotoSongSelect(page)
  await setViewport(page, vp)
  await page.keyboard.press('Control+F4')
  await expect(page.getByTestId('volume-overlay')).toHaveAttribute('data-muted', 'true')
  const font = await page.getByTestId('volume-mute-toggle').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  expect(Math.abs(font - 12 * s1Of(vp)), `静音图标字号 ${font.toFixed(2)} px，期望 ${(12 * s1Of(vp)).toFixed(2)}`).toBeLessThanOrEqual(TOL)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 光晕半径（票面「已知偏离」一条：MAX 光晕、进度弧光晕、选中发光的半径同样按 s1；选中发光官方半径 10，`VolumeMeter.cs:196-201`）。
// 本仓三处自绘光晕的 CSS 半径（单位数）：选中发光 box-shadow 模糊 10、扩散 2；MAX 进度弧 drop-shadow 模糊 4；MAX 数值 text-shadow 模糊 8。
// 先红：这三处若仍是固定 px，1920×1080（s1 = 1.406）下分别读到 10 / 4 / 8 px，期望 14.06 / 5.63 / 11.25 px；390×844（s1 = 0.381）下期望 3.81 / 1.52 / 3.05 px。
for (const vp of [{ width: 1920, height: 1080 }, NARROW]) {
  test(`光晕半径 = 单位数 × s1：${label(vp)} 下选中发光、MAX 进度弧、MAX 数值`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(vp)
    await gotoSongSelect(page)
    await setViewport(page, vp)
    await showOverlay(page)
    const s1 = s1Of(vp)

    // 主音量滚到 MAX（条上滚轮，每格 +1 级并加速）；鼠标停在 Master 圆盘上，它同时是选中的那一条。
    const box = await page.getByTestId('volume-meter-dial-master').boundingBox()
    if (!box) throw new Error('Master 圆盘没有包围盒')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3)
    for (let i = 0; i < 80 && (await page.getByTestId('volume-meter-master').getAttribute('data-value')) !== 'MAX'; i++) {
      await page.mouse.wheel(0, -100)
      await page.waitForTimeout(30)
    }
    await expect(page.getByTestId('volume-meter-master')).toHaveAttribute('data-value', 'MAX')

    /** 计算样式里最后一段形如「… <模糊>px [<扩散>px]」的长度（逗号分隔的多重阴影只取第一重）。 */
    const lengths = (v: string): number[] => (v.split(/\)\s*,\s*/)[0]!.match(/-?[\d.]+px/g) ?? []).map(parseFloat)
    // 选中发光的 box-shadow 有 500 ms 的过渡，视口刚变过时也在重新补间：轮询到稳定值。computed 值形如「<色> 0px 0px <模糊>px <扩散>px」。
    await expect
      .poll(
        async () => {
          const shadow = await page.getByTestId('volume-meter-dial-master').evaluate((el) => getComputedStyle(el).boxShadow)
          const [, , blur = NaN, spread = NaN] = lengths(shadow)
          return Math.abs(blur - 10 * s1) <= TOL / 2 && Math.abs(spread - 2 * s1) <= TOL / 2
        },
        { message: `${label(vp)}：选中发光 box-shadow 模糊 10·s1 = ${(10 * s1).toFixed(2)}、扩散 2·s1 = ${(2 * s1).toFixed(2)}`, timeout: 5000 },
      )
      .toBe(true)
    const read = async (selector: string, prop: 'filter' | 'textShadow'): Promise<number> =>
      page.locator(selector).evaluate((el, p) => getComputedStyle(el)[p as 'filter' | 'textShadow'], prop).then((v) => lengths(v)[2] ?? NaN)
    expect(Math.abs((await read('[data-testid="volume-meter-master"] .vm-fill-max', 'filter')) - 4 * s1), 'MAX 进度弧 drop-shadow 模糊半径').toBeLessThanOrEqual(TOL / 2)
    expect(Math.abs((await read('[data-testid="volume-meter-value-master"].vm-value-max', 'textShadow')) - 8 * s1), 'MAX 数值 text-shadow 模糊半径').toBeLessThanOrEqual(TOL / 2)
    expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

/** 主音量条上读到的整数（`data-value`：0–99 是数字，≥ 99.5% 是 MAX）。 */
async function masterPercent(page: Page): Promise<number> {
  const text = await page.getByTestId('volume-meter-master').getAttribute('data-value')
  return text === 'MAX' ? 100 : Number(text)
}

/** 在 Master 条的圆盘上半部（避开圆心下方的静音钮）按下，向下拖 `dyPx` 个 CSS 像素后松开。 */
async function dragMasterDown(page: Page, dyPx: number): Promise<void> {
  const box = await page.getByTestId('volume-meter-dial-master').boundingBox()
  if (!box) throw new Error('Master 圆盘没有包围盒')
  const x = box.x + box.width / 2
  const y = box.y + box.height * 0.3
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + dyPx)
  await page.mouse.up()
}

// 拖动灵敏度：官方 200 个外层单位 = 满量程（`VolumeMeter.cs:345-355`），所以屏幕上 0.2 × 200 × s1 个 CSS 像素 = 20%。
// 先红：64 之前 390×844 下拖 15.23 px 只降约 7.6%（15.23 / 200），1024×768 下拖 40 px 降 20% 本来就对。
for (const vp of [NARROW, BASE]) {
  test(`拖动：${label(vp)} 下向下拖 0.2 × 200 × s1 个 CSS 像素，主音量降 20%（±1）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(vp)
    await gotoSongSelect(page)
    await setViewport(page, vp)
    await showOverlay(page)

    const before = await masterPercent(page)
    expect(before, '前置：主音量缺省 60%（38f T4）').toBe(60)
    await dragMasterDown(page, 0.2 * 200 * s1Of(vp))
    const after = await masterPercent(page)
    expect(before - after, `${label(vp)}：拖 ${(0.2 * 200 * s1Of(vp)).toFixed(2)} px 后主音量 ${before} → ${after}`).toBeGreaterThanOrEqual(19)
    expect(before - after).toBeLessThanOrEqual(21)
    expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// 不重载、只改窗口大小：浮层跟着新的 s1 立即更新（`--s1` 由全局写入方在 resize 时重写）。
test('同一页面里视口从 1024×768 改成 390×844，Master 圆盘直径从 150 变成 57.1 ± 1 px', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(BASE)
  await gotoSongSelect(page)
  const diameter = (): Promise<number> => page.getByTestId('volume-meter-dial-master').evaluate((el) => parseFloat(getComputedStyle(el).width))

  await setViewport(page, BASE)
  expect(Math.abs((await diameter()) - 150)).toBeLessThanOrEqual(TOL)
  await setViewport(page, NARROW)
  await expect.poll(async () => Math.abs((await diameter()) - 57.1) <= TOL, { message: '390×844：Master 圆盘直径 57.1 ± 1 px' }).toBe(true)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
