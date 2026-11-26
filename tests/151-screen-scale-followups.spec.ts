// 151：131（屏幕舞台跟随工具栏偏移）、134（logo 直径）的连带问题，逐条照官方。
//
// 官方（pinned-b11b274d）：
//   1. 过渡屏 logo：占位（`LogoFacade`）边长 = `SizeForFlow × Scale` = 460 × 0.15（`LogoTrackingContainer.cs:94`、`PlayerLoader.cs:462`），
//      球径 = 占位 × `SCALE_ADJUST` 0.94（`OsuLogo.cs:42`、`:177`）⇒ 64.86 个屏幕单位。460 是本仓的贴图边长代用值（`IntroSequence.cs:21`）。
//   2. 过渡屏在屏幕栈里：区域 = 工具栏以下（`ScreenOffsetContainer.Padding.Top = toolbarOffset`，`OsuGame.cs:183`、`:1722`），
//      单位 = min(W/1024, (H − T)/768)，内容居中在区域里（`PlayerLoader.cs:213-220` `content` Anchor/Origin = Centre）。工具栏 `MoveToY` 500 ms OutQuint（`Toolbar.cs:287-298`）。
//   3. 选歌页的浮层高度上限以屏幕区域为准（浮层与页脚都在屏幕层里）：舞台被映射时排版盒不等于视口。
//   4. （核对，不成立）确认框挂在 `document.body` 下，不在舞台里（官方 `DialogOverlay` 在 `topMostOverlayContent`，`OsuGame.cs:1247`）。
//   5. 按钮区背景 `ButtonAreaBackground` 宽是区域的 2 倍、居中（`ButtonArea.cs:99-106`），随 `buttonsContainer` 从 −800 `MoveTo(0, 300, OutQuint)` 回位（`MainMenu.cs:294`）。
//   6. 默认背景被挂起：`MoveToX(-50, 500, InOutQuart)`（`BackgroundScreen.cs:16-18`、`:66-70`）。
// 期望值都从上面独立算，不 import 产品代码。逐帧读数写进 `OW_ARTIFACT_DIR`（`motion118.saveReading`）。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { gotoMainMenuInitial, gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { DEFAULT_FIXTURE, installLoaderClock, loaderOsz, loaderRoot, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { advanceHandoff, freezeHandoff, installHandoffClock, thawHandoff, waitForLogoSettled } from './helpers/sharedLogo05e'
import { openSongSelectMods, openSongSelectOptions, closeSongSelectMods } from './helpers/songSelect43d'
import { fitCurve, frameStats, saveReading, startSampler, stopSampler, values } from './helpers/motion118'
import { deleteSetViaMenu } from './helpers/panelMenu293'

test.setTimeout(150_000)
test.use({ storageState: parallaxOffAtBoot })

const outQuint = (p: number): number => 1 - (1 - p) ** 5
const inOutQuart = (p: number): number => (p < 0.5 ? 8 * p ** 4 : 1 - (-2 * p + 2) ** 4 / 2)

/** 过渡屏 logo 占位边长（屏幕单位）与球径。 */
const LOADER_BOX_UNITS = 460 * 0.15
const LOADER_BALL_UNITS = LOADER_BOX_UNITS * 0.94

function units(w: number, h: number): { s1: number; u: number; full: number } {
  const s1 = Math.min(w / 1024, h / 768)
  return { s1, u: Math.min(w / 1024, (h - 40 * s1) / 768), full: 40 * s1 }
}

function near(actual: number, want: number, tolerance: number, label: string): void {
  expect(Math.abs(actual - want), `${label}：应为 ${want}，实际 ${actual}`).toBeLessThanOrEqual(tolerance)
}

async function viewport(page: Page): Promise<{ w: number; h: number }> {
  const vp = page.viewportSize()
  if (!vp) throw new Error('没有视口')
  return { w: vp.width, h: vp.height }
}

async function rectOf(page: Page, selector: string): Promise<DOMRect> {
  return page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect)
}

async function toolbarShown(page: Page, shown: boolean): Promise<void> {
  await expect(page.locator('[data-testid="toolbar"][data-shown="true"]')).toHaveCount(shown ? 1 : 0)
}

/** 进过渡屏（第一次进入，工具栏全显），过渡屏时钟冻结在 0：不放行、不挂游玩画面，版式不受时间影响。 */
async function enterFrozenLoader(page: Page): Promise<void> {
  useRealLoaderClock(page)
  await installLoaderClock(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await page.mouse.move(8, 360)
  await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
  await toolbarShown(page, true)
  await page.waitForTimeout(900)
}

/** 过渡屏此刻的读数：占位布局边长换成单位、内容层的中心 y（内容层自身的 0.7 → 1 缩放绕中心，不移动中心）、左列顶内边距、logo 球径、
 *  页脚返回钮宽（`ScreenBackButton.BUTTON_WIDTH = 240`，`ScreenBackButton.cs:20`；页脚 `ScreenFooter` 也在屏幕层的 `ScalingContainer` 里，`OsuGame.cs:1108-1130`）。 */
async function loaderReading(page: Page): Promise<{ unit: number; contentCy: number; cardsPadTop: number; diameter: number; backWidth: number }> {
  const unit = (await page.getByTestId('loader-logo').evaluate((el) => Number.parseFloat(getComputedStyle(el).width))) / LOADER_BOX_UNITS
  const c = await rectOf(page, '.loader-content')
  const cardsPadTop = await page.getByTestId('loader-cards').evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingTop))
  const { diameter } = await waitForLogoSettled(page)
  const backWidth = (await rectOf(page, '[data-testid="loader-back"]')).width
  return { unit, contentCy: c.top + c.height / 2, cardsPadTop, diameter, backWidth }
}

test.describe('第 1 条：过渡屏 logo 球径', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('从选歌页进来停稳后，球径 = 460 × 0.15 × 0.94 = 64.86 单位 × u，占位边长仍是 69 单位', async ({ page }) => {
    const errors = collectPageErrors(page)
    await enterFrozenLoader(page)
    const { u } = units(1280, 720)
    const r = await loaderReading(page)
    near(r.unit, u, 1e-3, '占位边长 / 69（单位）')
    near(r.diameter, LOADER_BALL_UNITS * u, 0.5, '球径')
    expect(errors).toEqual([])
  })
})

for (const vp of [
  { width: 1920, height: 1080 },
  { width: 900, height: 1000 }, // 宽度受限：单位恒为 W/1024，只有区域在变
]) {
  test.describe(`第 2 条：过渡屏跟随 Ctrl+T（${vp.width}×${vp.height}）`, () => {
    test.use({ viewport: vp })

    test('工具栏全显时区域在工具栏以下；Ctrl+T 收起后区域是整屏、单位 min(W/1024, H/768)；再按一次回到原样', async ({ page }) => {
      const errors = collectPageErrors(page)
      await enterFrozenLoader(page)
      const { w, h } = await viewport(page)
      const { s1, u, full } = units(w, h)
      const shown = await loaderReading(page)
      near(shown.unit, u, 1e-3, '全显：单位')
      near(shown.contentCy, (h + full) / 2, 1, '全显：内容中心 = 工具栏以下区域的中心')
      near(shown.cardsPadTop, full + 25 * u, 0.5, '全显：左列顶内边距 = 工具栏 + 25 单位')
      near(shown.diameter, LOADER_BALL_UNITS * u, 0.5, '全显：球径')
      near(shown.backWidth, 240 * u, 0.5, '全显：返回钮宽 240 单位')

      await page.keyboard.press('Control+t')
      await toolbarShown(page, false)
      await page.waitForTimeout(900)
      const hidden = await loaderReading(page)
      near(hidden.unit, s1, 1e-3, '收起：单位 = s1')
      near(hidden.contentCy, h / 2, 1, '收起：内容中心 = 整屏中心')
      near(hidden.cardsPadTop, 25 * s1, 0.5, '收起：左列顶内边距 = 25 单位')
      near(hidden.diameter, LOADER_BALL_UNITS * s1, 0.5, '收起：球径')
      near(hidden.backWidth, 240 * s1, 0.5, '收起：返回钮宽 240 单位（页脚同在屏幕层）')

      await page.keyboard.press('Control+t')
      await toolbarShown(page, true)
      await page.waitForTimeout(900)
      const back = await loaderReading(page)
      near(back.unit, u, 1e-3, '再显示：单位')
      near(back.contentCy, (h + full) / 2, 1, '再显示：内容中心')
      expect(errors).toEqual([])
    })
  })
}

test.describe('第 2 条：过渡屏跟随 Ctrl+T 的逐帧曲线（1280×720）', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('单位与内容中心逐帧跟着工具栏收起（OutQuint 500 ms），与工具栏同一帧起步', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await enterFrozenLoader(page)
    const { w, h } = await viewport(page)
    const { s1, u, full } = units(w, h)
    await startSampler(page, { toolbar: '[data-testid="toolbar"]', box: '[data-testid="loader-logo"]', content: '.loader-content' }, { afterFrame: true })
    await page.keyboard.press('Control+t')
    await page.waitForTimeout(900)
    const r = await stopSampler(page)
    const key = r.events.find((e) => e.type === 'keydown' && e.key === 't')!.t
    // 1280×720 高度受限：单位 = (H − T)/768，与 T 成线性，所以也是一条 OutQuint。
    const unit = values(r.series.box!, (s) => s.width / LOADER_BOX_UNITS)
    const centre = values(r.series.content!, (s) => s.rectTop + s.rectHeight / 2)
    const bar = values(r.series.toolbar!, (s) => s.rectTop + s.rectHeight)
    const unitFit = fitCurve(unit, { startAt: key, durationMs: 500, from: u, to: s1, easing: outQuint })
    const centreFit = fitCurve(centre, { startAt: key, durationMs: 500, from: (h + full) / 2, to: h / 2, easing: outQuint })
    const barFit = fitCurve(bar, { startAt: key, durationMs: 500, from: full, to: 0, easing: outQuint })
    await saveReading(testInfo, '151-loader-ctrl-t', { unitFit, centreFit, barFit, stats: frameStats(r.frames) })
    expect(unit.filter((s) => s.v > u + 0.05 * (s1 - u) && s.v < u + 0.95 * (s1 - u)).length, '滑动中途的采样数').toBeGreaterThanOrEqual(3)
    expect(unitFit.maxError, `单位曲线误差 ${unitFit.maxError}`).toBeLessThanOrEqual(0.05)
    expect(centreFit.maxError, `内容中心曲线误差 ${centreFit.maxError}`).toBeLessThanOrEqual(0.05)
    expect(Math.abs(unitFit.startOffsetMs - barFit.startOffsetMs), `单位起点 ${unitFit.startOffsetMs} ms，工具栏 ${barFit.startOffsetMs} ms`).toBeLessThanOrEqual(20)
    expect(errors).toEqual([])
  })
})

test.describe('第 3 条：选歌页浮层的高度上限以舞台排版盒为准（900×1000，宽度受限）', () => {
  test.use({ viewport: { width: 900, height: 1000 } })

  /** 把浮层撑到高度上限（测试页注入样式，只为读出 max-height 的使用值），返回它的屏上矩形与 `--ss-edge`。 */
  async function stretched(page: Page, selector: string): Promise<{ top: number; bottom: number; edge: number }> {
    const style = await page.addStyleTag({ content: `${selector} { height: 100000px !important; }` })
    const r = await rectOf(page, selector)
    const edge = await page.locator(selector).first().evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-edge')))
    await style.evaluate((el) => (el as Element).remove())
    return { top: r.top, bottom: r.bottom, edge }
  }

  test('工具栏全显与 Ctrl+T 收起后：Mods 浮层与选项弹层顶到「工具栏底 + 边距」为止，页脚贴着视口底', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE)) // 有一张谱面，Mods 按钮才可用
    await page.waitForTimeout(1200)
    const { w, h } = await viewport(page)
    const { full } = units(w, h)
    const footerShown = await rectOf(page, '[data-testid="song-select-footer"]')
    near(footerShown.bottom, h, 1, '全显：页脚底')

    await openSongSelectMods(page)
    const modsShown = await stretched(page, '.ss-mod-window')
    near(modsShown.top, full + modsShown.edge, 1, '全显：Mods 浮层顶')
    await closeSongSelectMods(page)

    await page.keyboard.press('Control+t')
    await toolbarShown(page, false)
    await page.waitForTimeout(900)
    const footerHidden = await rectOf(page, '[data-testid="song-select-footer"]')
    near(footerHidden.bottom, h, 1, '收起：页脚底仍贴视口底')
    await openSongSelectMods(page)
    const modsHidden = await stretched(page, '.ss-mod-window')
    near(modsHidden.top, modsHidden.edge, 1, '收起：Mods 浮层顶 = 边距（区域顶是视口顶）')
    await closeSongSelectMods(page)
    await openSongSelectOptions(page)
    const optionsHidden = await stretched(page, '.ss-options-panel')
    near(optionsHidden.top, optionsHidden.edge, 1, '收起：选项弹层顶 = 边距')
    expect(errors).toEqual([])
  })
})

test.describe('第 4 条（核对）：确认框不在舞台里', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('Ctrl+T 收起工具栏（舞台带变换）时打开的确认框挂在 body 下、铺满视口', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
    await page.keyboard.press('Control+t')
    await toolbarShown(page, false)
    await page.waitForTimeout(900)
    expect(await page.getByTestId('screen-fit').evaluate((el) => getComputedStyle(el).scale), '舞台此刻带缩放').not.toBe('none')
    await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
    const dialog = page.getByTestId('confirm-dialog')
    await expect(dialog).toBeVisible()
    expect(await dialog.evaluate((el) => el.closest('[data-testid="screen-fit"]') === null && el.parentElement === document.body), '挂在 body 下').toBe(true)
    const r = await rectOf(page, '[data-testid="confirm-dialog"]')
    near(r.top, 0, 0.5, '遮罩顶')
    near(r.left, 0, 0.5, '遮罩左')
    near(r.width, 1280, 0.5, '遮罩宽')
    near(r.height, 720, 0.5, '遮罩高')
    expect(errors).toEqual([])
  })
})

test.describe('第 5、6 条：主菜单按钮区背景与默认背景（1280×720）', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('第 5 条：返回主菜单时按钮区背景宽 2W、居中，右缘随按钮行从 −800 单位 300 ms OutQuint 回位，全程不比官方多露缺口', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.waitForTimeout(1500)
    const W = 1280
    const { u } = units(W, 720)
    await startSampler(page, { band: '.mm-band' }, { afterFrame: true })
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await page.waitForTimeout(900)
    const r = await stopSampler(page)
    const series = r.series.band!.filter((s) => s.present)
    expect(series.length, '采到了按钮区背景').toBeGreaterThan(5)
    // 官方右缘 = 区域中心 + 宽的一半 + 按钮行位移 = 1.5W + x；这里换成 x（单位）去比按钮行的回位曲线。
    const x = values(r.series.band!, (s) => (s.rectLeft + s.rectWidth - 1.5 * W) / u)
    const fit = fitCurve(x, { startAt: series[0]!.t, durationMs: 300, from: -800, to: 0, easing: outQuint, startSlackMs: 80 })
    // 官方右缘已经过了视口右缘的帧里，本仓也必须盖到视口右缘（不比官方多露缺口）。
    let worstGap = 0
    for (const s of series) {
      const right = s.rectLeft + s.rectWidth
      const k = outQuint(Math.min(1, Math.max(0, (s.t - series[0]!.t - fit.startOffsetMs) / 300)))
      if (1.5 * W - 800 * u * (1 - k) >= W + 2) worstGap = Math.max(worstGap, W - right)
    }
    const last = series.at(-1)!
    await saveReading(testInfo, '151-menu-band-resume', { fit, worstGap, last: { left: last.rectLeft, width: last.rectWidth }, stats: frameStats(r.frames) })
    near(last.rectWidth, 2 * W, 1, '静止：宽 2W')
    near(last.rectLeft, -W / 2, 1, '静止：左缘 −W/2（居中）')
    expect(fit.maxError, `右缘曲线误差 ${fit.maxError}`).toBeLessThanOrEqual(0.05)
    expect(worstGap, '官方盖住视口时本仓露出的缺口').toBeLessThanOrEqual(0.5)
    expect(errors).toEqual([])
  })

  test('第 6 条：离开主菜单进选歌页时，默认背景 0 → −50 单位，500 ms InOutQuart', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await gotoMainMenuInitial(page)
    await page.mouse.move(5, 5)
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await toolbarShown(page, true)
    await page.waitForTimeout(1000)
    const { u } = units(1280, 720)
    await startSampler(page, { bg: '[data-testid="menu-background-screen"]' }, { afterFrame: true })
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    await page.waitForTimeout(800)
    const r = await stopSampler(page)
    const click = r.events.find((e) => e.type === 'click')!.t
    const xs = values(r.series.bg!, (s) => s.tx / u)
    const fit = fitCurve(xs, { startAt: click, durationMs: 500, from: 0, to: -50, easing: inOutQuart })
    const lastPresent = xs.at(-1)!
    await saveReading(testInfo, '151-menu-bg-suspend', { fit, lastPresent, stats: frameStats(r.frames) })
    // 点「开始游玩」之后选歌页挂载，远端读到过 466 ms 的长帧：区间里的采样可能只剩两三个，逐点的形状由下一条（交接时钟定格）守。
    expect(fit.samplesInWindow, '滑出区间里的采样数').toBeGreaterThanOrEqual(2)
    expect(fit.maxError, `曲线误差 ${fit.maxError}`).toBeLessThanOrEqual(0.05)
    expect(lastPresent.v, `主菜单卸载前最后一帧背景 x = ${lastPresent.v}`).toBeLessThan(-49)
    expect(errors).toEqual([])
  })

  test('第 6 条（交接时钟定格）：t = 0 / 125 / 250 / 375 / 500 ms 的背景 x = 0 / −1.5625 / −25 / −48.4375 / −50 单位', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installHandoffClock(page)
    await gotoMainMenuInitial(page)
    await page.mouse.move(5, 5)
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await toolbarShown(page, true)
    await page.waitForTimeout(1000)
    const { u } = units(1280, 720)
    const bgX = async (): Promise<number> =>
      (await page.getByTestId('menu-background-screen').evaluate((el) => Number.parseFloat(getComputedStyle(el).translate.split(' ')[0] || '0') || 0)) / u
    await freezeHandoff(page)
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    near(await bgX(), 0, 0.01, 't=0')
    let t = 0
    for (const [at, want] of [[125, -50 * inOutQuart(0.25)], [250, -25], [375, -50 * inOutQuart(0.75)], [500, -50]] as const) {
      await advanceHandoff(page, at - t)
      t = at
      near(await bgX(), want, 0.05, `t=${at}`)
    }
    await thawHandoff(page)
    expect(errors).toEqual([])
  })
})
