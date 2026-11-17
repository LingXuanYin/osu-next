// 46c：非选歌屏进入官方缩放链（票面 `.scratch/rebuild/issues/46c-scaling-chain.md` 的 Agent Brief）。
//
// 两个全局单位写在 `:root` 上（`main.ts` 装的写入方，公式在 `src/design/screenUnits.ts`）：
//   s1 = min(W/1024, H/768)                外层 `ScalingContainer(Everything)`：工具栏、设置抽屉；以及工具栏隐藏时的屏幕层（游玩期间的暂停层、失败层、跳过按钮，重开回来的过渡屏）
//   u  = min(W/1024, (H − 40·s1)/768)      屏幕层 `ScalingContainer(ExcludeOverlays)`、工具栏显示时：从选歌页进来的过渡屏、结算页
// 期望值都从这两条官方公式与官方常量手算（不 import 被测代码）。
//
// 每个用例在一次打开页面里依次换五个视口（1024×600、1280×720、1920×1080、2560×1440 与宽度受限的 900×1000），
// 读计算样式与几何：尺寸等于「官方单位数 × 本层单位」；关键元素之间的相对位置除以单位后与 1280×720 一致（容差 1.5 px 折算）；
// 没有横向滚动条；关键元素互不压住。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { failerOsz } from './helpers/failFixtures'
import { startSkipGameplay } from './helpers/skipIntroFixtures'
import { buildOsz as buildResultsOsz, playSliderRound } from './helpers/results46'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/framebuffer36c'
import { installTrackTimeCapture } from './helpers/trackTime'
import { expectToolbarHidden } from './helpers/toolbarHidden'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  advanceToRelease,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  setLoaderElapsed,
  startFromSelect,
} from './helpers/loader16b'

test.setTimeout(180_000)

/** 验收的五个视口；第二个是比例的参照。 */
const VIEWPORTS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 1024, height: 600 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 900, height: 1000 },
]
const REFERENCE = { width: 1280, height: 720 }

/** 官方两层缩放链（`OsuGame.cs:940-942`、`:1108`、`:183`；工具栏高 40，`Toolbar.cs:26`）。 */
function officialUnits(width: number, height: number): { s1: number; u: number } {
  const s1 = Math.min(width / 1024, height / 768)
  const u = Math.min(width / 1024, (height - 40 * s1) / 768)
  return { s1, u }
}

/** 计算样式里的长度读数的容差（px）：计算值被布局量化到 1/64 px。 */
const STYLE_TOL = 0.05
/** 几何比较的容差（px，折算成单位时除以本视口的单位）。 */
const GEOM_TOL = 1.5

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

async function setViewport(page: Page, vp: { width: number; height: number }): Promise<{ s1: number; u: number }> {
  await page.setViewportSize(vp)
  const expected = officialUnits(vp.width, vp.height)
  // resize 事件之后写入方重写两个变量；等它们到位再量。
  await expect
    .poll(async () => readRootUnits(page), { message: `${vp.width}×${vp.height}：:root 的 --s1 / --u` })
    .toEqual({ s1: expect.closeTo(expected.s1, 6), u: expect.closeTo(expected.u, 6) })
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  return expected
}

/**
 * 单位一变，带 CSS 过渡的长度会从旧值缓到新值（设置抽屉侧栏的 `transition: width` 是 32c 的收起动画，换视口时同样会走）。
 * 量落定之后的版式：等 `root` 子树里正在跑的 CSS 过渡走完。只看给定的子树——游玩中的 HUD 每帧都可能重新触发过渡，全页等不完。
 */
async function waitTransitionsSettled(page: Page, root: string, at: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate((sel) => {
          const host = document.querySelector(sel)
          return document.getAnimations().filter((a) => {
            const target = a instanceof CSSTransition ? (a.effect as KeyframeEffect | null)?.target : null
            return a.playState === 'running' && target instanceof Element && host !== null && host.contains(target)
          }).length
        }, root),
      { message: `${at}：${root} 里的 CSS 过渡走完` },
    )
    .toBe(0)
}

async function readRootUnits(page: Page): Promise<{ s1: number; u: number }> {
  return page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement)
    return { s1: parseFloat(cs.getPropertyValue('--s1')), u: parseFloat(cs.getPropertyValue('--u')) }
  })
}

/** 一个元素的计算样式里若干属性的 px 读数。 */
async function stylePx(locator: Locator, props: readonly string[]): Promise<Record<string, number>> {
  return locator.evaluate((el, names) => {
    const cs = getComputedStyle(el)
    return Object.fromEntries(names.map((n) => [n, parseFloat(cs.getPropertyValue(n))]))
  }, props)
}

async function rectOf(locator: Locator): Promise<Rect> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

function expectPx(actual: number, units: number, unitPx: number, what: string): void {
  const expected = units * unitPx
  expect(Math.abs(actual - expected), `${what}：读到 ${actual} px，期望 ${units} × ${unitPx} = ${expected} px`).toBeLessThanOrEqual(STYLE_TOL)
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5
}

function expectNoOverlap(rects: Record<string, Rect>, at: string): void {
  const names = Object.keys(rects)
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = rects[names[i]!]!
      const b = rects[names[j]!]!
      expect(overlaps(a, b), `${at}：${names[i]} 与 ${names[j]} 互相压住（${JSON.stringify(a)} / ${JSON.stringify(b)}）`).toBe(false)
    }
  }
}

/** 整页与给定的滚动容器都没有横向滚动。 */
async function expectNoHorizontalScroll(page: Page, at: string, containers: readonly Locator[] = []): Promise<void> {
  const doc = await page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
  })
  expect(doc.scrollWidth, `${at}：整页出现横向滚动（scrollWidth ${doc.scrollWidth} > clientWidth ${doc.clientWidth}）`).toBeLessThanOrEqual(doc.clientWidth)
  for (const c of containers) {
    const r = await c.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, testid: el.getAttribute('data-testid') }))
    expect(r.scrollWidth, `${at}：${r.testid} 出现横向滚动（scrollWidth ${r.scrollWidth} > clientWidth ${r.clientWidth}）`).toBeLessThanOrEqual(r.clientWidth)
  }
}

/**
 * 相对位置等比：`metrics` 是本视口下若干几何量（px），除以本层单位得到单位数，与参照视口（1280×720）的单位数比，差不超过 1.5 px 折算。
 * 返回本视口的单位数，参照视口时调用方把它存起来。
 */
function expectProportional(
  metrics: Record<string, number>,
  unitPx: number,
  reference: Record<string, number> | null,
  at: string,
): Record<string, number> {
  const inUnits = Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, v / unitPx]))
  if (reference !== null) {
    for (const [k, v] of Object.entries(inUnits)) {
      const ref = reference[k]
      expect(ref, `${at}：参照视口缺 ${k}`).toBeDefined()
      expect(Math.abs(v - ref!), `${at}：${k} = ${v.toFixed(3)} 单位，1280×720 是 ${ref!.toFixed(3)} 单位（容差 ${GEOM_TOL} px 折算）`).toBeLessThanOrEqual(
        GEOM_TOL / unitPx,
      )
    }
  }
  return inUnits
}

/** 按「参照视口先量」的顺序走五个视口：先量 1280×720 存参照，再量其余四个。 */
const VIEWPORTS_REFERENCE_FIRST = [REFERENCE, ...VIEWPORTS.filter((v) => v.width !== REFERENCE.width || v.height !== REFERENCE.height)]

function label(vp: { width: number; height: number }): string {
  return `${vp.width}×${vp.height}`
}

// ---------------------------------------------------------------------------------------------
// 1. 写入方、工具栏、设置抽屉（外层单位 s1）
// ---------------------------------------------------------------------------------------------

test('写入方与外层：:root 的 --s1 / --u 随 resize 重算（选歌页 --ss-u 同值）；工具栏高 40·s1；设置抽屉宽 570·s1（侧栏 170·s1、内容 400·s1）、推屏 28.5·s1，挂 data-theme="settings"', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(REFERENCE)
  await gotoSongSelect(page)

  // 写入方与选歌页：同一视口下 --ss-u 与 --u 相同；工具栏的几何按 s1 等比。
  let toolbarRef: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `选歌页 ${label(vp)}`
    const { s1, u } = await setViewport(page, vp)
    const ssU = await page.getByTestId('song-select').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
    expect(Math.abs(ssU - u), `${at}：选歌页的 --ss-u（${ssU}）应等于全局 --u（${u}）`).toBeLessThanOrEqual(1e-6)

    const bar = await rectOf(page.getByTestId('toolbar'))
    expectPx(bar.height, 40, s1, `${at}：工具栏高`)
    expect(bar.width, `${at}：工具栏全宽`).toBeCloseTo(vp.width, 1)
    const home = await rectOf(page.getByTestId('toolbar-home'))
    const settings = await rectOf(page.getByTestId('toolbar-settings'))
    const notifications = await rectOf(page.getByTestId('toolbar-notifications'))
    // 按钮的 1 px 透明描边与工具栏底边的 1 px 描边不进缩放（Toolbar.svelte 样式头注释），按钮的高与上缘各叠了 2–3 px 不缩放的量；
    // 这里比的是只差半根描边的量：左右边距、两钮之间的间距、按钮的竖直中心。
    const metrics = {
      homeLeft: home.x,
      homeCenterY: home.y + home.height / 2,
      // 118 A-15：设置钮照官方移到左组（[设置, 首页]，Toolbar.cs:118-130），与右组的通知钮之间隔着整条工具栏的空白，宽高比不同的视口里不成比例；
      // 原值「设置钮右缘到通知钮左缘」→ 新值「设置钮左缘」与「设置钮右缘到首页钮左缘」（同组内的间距）。
      settingsLeft: settings.x,
      settingsToHome: home.x - (settings.x + settings.width),
      notificationsRightGap: vp.width - (notifications.x + notifications.width),
      notificationsCenterY: notifications.y + notifications.height / 2,
    }
    const inUnits = expectProportional(metrics, s1, toolbarRef, `${at}：工具栏`)
    if (toolbarRef === null) toolbarRef = inUnits
    expectNoOverlap({ home, settings, notifications }, `${at}：工具栏按钮`)
    await expectNoHorizontalScroll(page, at)
  }

  // 设置抽屉：打开一次，五个视口各量一遍。
  await page.setViewportSize(REFERENCE)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const drawer = page.locator('.settings-overlay')
  await expect.poll(async () => (await drawer.boundingBox())?.x).toBe(0) // 进场位移走完

  // data-theme：抽屉根节点的色相是 settings 那一档，不是 :root 的兜底。
  const hues = await page.evaluate(() => ({
    root: getComputedStyle(document.documentElement).getPropertyValue('--ov-hue').trim(),
    settings: getComputedStyle(document.querySelector('[data-testid="settings-screen"]')!).getPropertyValue('--ov-hue').trim(),
  }))
  expect(hues.settings, '设置抽屉的 --ov-hue 取 [data-theme="settings"] 的 222').toBe('222')
  expect(hues.settings, '与 :root 的兜底色相不同').not.toBe(hues.root)

  let drawerRef: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `设置抽屉 ${label(vp)}`
    const { s1 } = await setViewport(page, vp)
    await waitTransitionsSettled(page, '.settings-overlay', at)
    const box = await rectOf(drawer)
    expectPx(box.width, 570, s1, `${at}：抽屉宽`)
    expectPx(box.y, 40, s1, `${at}：抽屉顶（让开 40·s1 的工具栏）`)
    const nav = await rectOf(page.getByTestId('settings-nav'))
    const body = await rectOf(page.getByTestId('settings-body'))
    expectPx(nav.width, 170, s1, `${at}：侧栏宽`)
    expectPx(body.width, 400, s1, `${at}：内容列宽`)
    const bodyPad = await stylePx(page.getByTestId('settings-body'), ['padding-left', 'padding-right'])
    expectPx(bodyPad['padding-left']!, 12, s1, `${at}：内容列左内边距（官方 CONTENT_PADDING.Left）`)
    expectPx(bodyPad['padding-right']!, 22, s1, `${at}：内容列右内边距（官方 CONTENT_PADDING.Right）`)
    // 推屏：底下的屏幕右移 28.5·s1（到位后）。
    await expect
      .poll(async () => page.locator('.screen-stage').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).m41), { message: `${at}：推屏（124 起是 transform 的 x 分量）` })
      .toBeCloseTo(28.5 * s1, 1)
    const inUnits = expectProportional({ navLeft: nav.x, bodyLeft: body.x, bodyTop: body.y }, s1, drawerRef, `${at}：骨架`)
    if (drawerRef === null) drawerRef = inUnits
    expectNoOverlap({ nav, body }, at)
    await expectNoHorizontalScroll(page, at, [page.getByTestId('settings-body')])
  }

  // resize 之后变量跟着变（上面每个视口都等过）；再缩回参照视口确认双向都会重算。
  await setViewport(page, REFERENCE)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 2. 跳过按钮与暂停层（游玩中，工具栏隐藏 ⇒ s1）
// ---------------------------------------------------------------------------------------------

test('游玩中（工具栏隐藏，单位 s1）：跳过按钮 100·s1 高、方块 60·s1；暂停层标题 48·s1、间距 50·s1、按钮高 70·s1、信息 18·s1，几何等比；暂停层是名为「已暂停」的 dialog', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(REFERENCE)
  await startSkipGameplay(page, { name: 'A', setId: 1_646_301, firstObjectMs: 9000 })
  await expect(page.getByTestId('skip-overlay')).toHaveCount(1)
  await expectToolbarHidden(page, '游玩中工具栏隐藏')
  // 暂停：音轨停住，跳过按钮留在前奏里，两者可以在同一组视口里量。
  await page.keyboard.press('Escape')
  const menu = page.getByTestId('pause-menu')
  await expect(menu).toBeVisible()

  // D317：无障碍树里能按名字取到暂停层这个 dialog。
  await expect(page.getByRole('dialog', { name: '已暂停' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: '已暂停' })).toHaveAttribute('aria-modal', 'true')

  let pauseRef: Record<string, number> | null = null
  let skipRef: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `暂停 ${label(vp)}`
    const { s1, u } = await setViewport(page, vp)

    // 跳过按钮（官方 `SkipOverlay.cs:77-78` 带子高 100；方块 60、圆角 15；剩余时间条高 5）。
    const skipRoot = await stylePx(page.getByTestId('skip-overlay'), ['height'])
    expectPx(skipRoot.height!, 100, s1, `${at}：跳过带子高`)
    const aspect = await stylePx(page.getByTestId('skip-button'), ['width', 'height', 'border-top-left-radius'])
    expectPx(aspect.width!, 60, s1, `${at}：跳过方块宽`)
    expectPx(aspect.height!, 60, s1, `${at}：跳过方块高`)
    expectPx(aspect['border-top-left-radius']!, 15, s1, `${at}：跳过方块圆角`)
    expectPx((await stylePx(page.getByTestId('skip-remaining'), ['height'])).height!, 5, s1, `${at}：剩余时间条高`)
    if (u !== s1) expect(Math.abs(aspect.width! - 60 * u), `${at}：跳过方块按 s1，不是 u`).toBeGreaterThan(STYLE_TOL)

    // 暂停层（官方 `GameplayMenuOverlay.cs`：标题 48 `:112`、三块间距 50 `:104`、按钮高 70 `:39`、信息 18 `:132`；按钮字 28，`DialogButton.cs:166`）。
    const titleStyle = await stylePx(menu.locator('h2'), ['font-size'])
    expectPx(titleStyle['font-size']!, 48, s1, `${at}：标题字号`)
    expectPx((await stylePx(menu.locator('.panel'), ['row-gap'])) ['row-gap']!, 50, s1, `${at}：三块间距`)
    const buttonH = await page.getByTestId('pause-resume').evaluate((el) => el.getBoundingClientRect().height)
    expectPx(buttonH, 70, s1, `${at}：按钮高`)
    expectPx((await stylePx(menu.locator('.info p').first(), ['font-size']))['font-size']!, 18, s1, `${at}：信息字号`)
    expectPx((await stylePx(page.getByTestId('pause-resume').locator('.label'), ['font-size']))['font-size']!, 28, s1, `${at}：按钮字号`)
    if (u !== s1) expect(Math.abs(buttonH - 70 * u), `${at}：按钮高按 s1，不是 u`).toBeGreaterThan(STYLE_TOL)

    const title = await rectOf(menu.locator('h2'))
    const buttons = await rectOf(menu.locator('.buttons'))
    const info = await rectOf(menu.locator('.info'))
    const panel = await rectOf(menu.locator('.panel'))
    const inUnits = expectProportional(
      {
        titleTop: title.y - panel.y,
        titleHeight: title.height,
        buttonsTop: buttons.y - panel.y,
        buttonsHeight: buttons.height,
        infoTop: info.y - panel.y,
        infoHeight: info.height,
        panelCentreFromViewportCentre: panel.y + panel.height / 2 - vp.height / 2,
      },
      s1,
      pauseRef,
      `${at}：暂停层`,
    )
    if (pauseRef === null) pauseRef = inUnits
    expectNoOverlap({ title, buttons, info }, `${at}：暂停层三块`)

    const band = await rectOf(page.getByTestId('skip-band'))
    const skipButton = await rectOf(page.getByTestId('skip-button'))
    const skipUnits = expectProportional(
      { bandHeight: band.height, bandCentreFromViewportCentre: band.y + band.height / 2 - 0.7 * vp.height, buttonTopInBand: skipButton.y - band.y },
      s1,
      skipRef,
      `${at}：跳过按钮`,
    )
    if (skipRef === null) skipRef = skipUnits
    await expectNoHorizontalScroll(page, at)
  }
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 3. 失败层（游玩中，s1）
// ---------------------------------------------------------------------------------------------

test('失败层（单位 s1）：标题、间距、按钮与 70·s1；保存成绩横栏高 50·s1、按钮宽 300·s1；几何等比；失败层是名为「失败」的 dialog', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(REFERENCE)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  const menu = page.getByTestId('fail-menu')
  await expect(menu).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('dialog', { name: '失败' })).toBeVisible()

  let ref: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `失败 ${label(vp)}`
    const { s1, u } = await setViewport(page, vp)
    expectPx((await stylePx(menu.locator('h2'), ['font-size']))['font-size']!, 48, s1, `${at}：标题字号`)
    expectPx((await stylePx(menu.locator('.panel'), ['row-gap']))['row-gap']!, 50, s1, `${at}：三块间距`)
    const buttonH = await page.getByTestId('fail-retry').evaluate((el) => el.getBoundingClientRect().height)
    expectPx(buttonH, 70, s1, `${at}：按钮高`)
    // 保存成绩横栏（官方 `FailOverlay.cs:29-56`：高 50、内边距 10、按钮宽 300）。
    const bar = await rectOf(page.getByTestId('fail-save-bar'))
    const saveButton = await rectOf(page.getByTestId('fail-save-button'))
    expectPx(bar.height, 50, s1, `${at}：保存横栏高`)
    expectPx(saveButton.width, 300, s1, `${at}：保存按钮宽`)
    expectPx(saveButton.height, 30, s1, `${at}：保存按钮高（50 − 2 × 10）`)
    expect(bar.y + bar.height, `${at}：横栏贴底`).toBeCloseTo(vp.height, 1)
    if (u !== s1) expect(Math.abs(bar.height - 50 * u), `${at}：横栏按 s1，不是 u`).toBeGreaterThan(STYLE_TOL)

    const title = await rectOf(menu.locator('h2'))
    const buttons = await rectOf(menu.locator('.buttons'))
    const info = await rectOf(menu.locator('.info'))
    const panel = await rectOf(menu.locator('.panel'))
    const inUnits = expectProportional(
      {
        titleTop: title.y - panel.y,
        buttonsTop: buttons.y - panel.y,
        buttonsHeight: buttons.height,
        infoTop: info.y - panel.y,
        saveButtonFromCentre: saveButton.x + saveButton.width / 2 - vp.width / 2,
      },
      s1,
      ref,
      `${at}：失败层`,
    )
    if (ref === null) ref = inUnits
    expectNoOverlap({ title, buttons, info, bar }, `${at}：失败层`)
    await expectNoHorizontalScroll(page, at)
  }
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 4. 过渡屏：从选歌页进来（工具栏显示，单位 u）；重开回来（工具栏隐藏，单位 s1）
// ---------------------------------------------------------------------------------------------

test('过渡屏：从选歌页进来工具栏显示，左列宽 320·u、内边距 25·u、间距 20·u，缩略图 300×60·u，标题 36·u（1280×720 读数是 × 0.88867 而不是 × 0.9375），右栏（16e 设置组）宽 320·u、组宽 270·u；重开回来左列宽 320·s1、顶部不让工具栏', async ({ page }) => {
  await installLoaderClock(page)
  await installFocusStub(page)
  const errors = collectPageErrors(page)
  await page.setViewportSize(REFERENCE)
  await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, epilepsy: true })) // 带一张癫痫提示卡：左列里有卡可量
  await startFromSelect(page)
  // 点完「开始」指针还停在右侧：右栏（16e）滑进来会盖住它、触发悬停预览与悬停闸（`PlayerLoader.cs:514-537`），挪到左缘（16e 门禁修复）。
  await parkPointerOffLoaderColumn(page)
  await advanceToAssembled(page) // 手动时钟停在 700 ms：进场缩放（650 ms）走完，过渡屏停在 waiting
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'none')
  await expect(page.getByTestId('toolbar'), '从选歌页进过渡屏：工具栏显示').toBeVisible()

  const cards = page.getByTestId('loader-cards')
  const card = page.getByTestId('loader-card-epilepsy')
  await expect(card).toBeVisible()
  // 右栏（16e）在 750 ms 起 500 ms 滑入：推到 1300 ms 它已到位，仍早于首次就绪检查（一张卡 2300 ms）。
  await setLoaderElapsed(page, 1300)
  const side = page.getByTestId('loader-side')
  let ref: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `过渡屏（首次进入）${label(vp)}`
    const { s1, u } = await setViewport(page, vp)
    const col = await stylePx(cards, ['width', 'padding-left', 'padding-top', 'row-gap'])
    expectPx(col.width!, 320, u, `${at}：左列宽（官方 CONTAINER_WIDTH 270 + 2 × 25）`)
    expectPx(col['padding-left']!, 25, u, `${at}：左列内边距`)
    expectPx(col['row-gap']!, 20, u, `${at}：左列间距`)
    expect(Math.abs(col['padding-top']! - (40 * s1 + 25 * u)), `${at}：左列顶内边距 = 工具栏 40·s1 + 25·u`).toBeLessThanOrEqual(STYLE_TOL)
    if (u !== s1) expect(Math.abs(col.width! - 320 * s1), `${at}：左列宽按 u，不是 s1`).toBeGreaterThan(STYLE_TOL)
    const thumb = await stylePx(page.getByTestId('loader-thumbnail'), ['width', 'height'])
    expectPx(thumb.width!, 300, u, `${at}：缩略图宽`)
    expectPx(thumb.height!, 60, u, `${at}：缩略图高`)
    expectPx((await stylePx(page.getByTestId('loader-title'), ['font-size']))['font-size']!, 36, u, `${at}：标题字号`)
    expectPx((await stylePx(page.getByTestId('loader-difficulty'), ['font-size']))['font-size']!, 26, u, `${at}：难度名字号`)
    expectPx((await stylePx(card, ['padding-top']))['padding-top']!, 10, u, `${at}：提示卡内边距（PlayerLoaderDisclaimer 10）`)
    // 右栏与左列同一层（官方 `sideContent` 与 `disclaimers` 是兄弟，`PlayerLoader.cs:227-248`）：宽 320·u、贴右、顶在工具栏下；组宽 270·u。
    const sideRect = await rectOf(side)
    expectPx(sideRect.width, 320, u, `${at}：右栏宽`)
    expect(sideRect.x + sideRect.width, `${at}：右栏贴右`).toBeCloseTo(vp.width, 1)
    expectPx(sideRect.y, 40, s1, `${at}：右栏顶在工具栏下`)
    expectPx((await rectOf(page.getByTestId('loader-settings-group-visual'))).width, 270, u, `${at}：右栏组宽`)

    const thumbRect = await rectOf(page.getByTestId('loader-thumbnail'))
    const titleRect = await rectOf(page.getByTestId('loader-title'))
    const artistRect = await rectOf(page.getByTestId('loader-artist'))
    const diffRect = await rectOf(page.getByTestId('loader-difficulty'))
    const logoRect = await rectOf(page.getByTestId('loader-logo'))
    const cardRect = await rectOf(card)
    const toolbarRect = await rectOf(page.getByTestId('toolbar'))
    const inUnits = expectProportional(
      {
        logoToThumb: thumbRect.y - logoRect.y,
        titleToThumb: thumbRect.y - titleRect.y,
        thumbToDifficulty: diffRect.y - thumbRect.y,
        logoWidth: logoRect.width,
        thumbFromCentre: thumbRect.x + thumbRect.width / 2 - vp.width / 2,
        cardLeft: cardRect.x,
        cardWidth: cardRect.width,
        cardTopBelowToolbar: cardRect.y - (toolbarRect.y + toolbarRect.height),
      },
      u,
      ref,
      `${at}：过渡屏`,
    )
    if (ref === null) ref = inUnits
    expectNoOverlap({ card: cardRect, logo: logoRect, title: titleRect, artist: artistRect, thumb: thumbRect, toolbar: toolbarRect, side: sideRect }, at)
    await expectNoHorizontalScroll(page, at)
  }

  // 窄视口（≤ 720 宽）是 16b2 按 360 × 640 定的纵向版式，固定像素、不进缩放链（u 在这里只有 0.35）：卡片内边距仍是 10 px，缩略图 300 × 60 px。
  {
    await setViewport(page, { width: 360, height: 640 })
    const cardPad = await stylePx(card, ['padding-left'])
    expect(cardPad['padding-left'], '360×640：卡片内边距 10 px（单位钉成 1 px）').toBeCloseTo(10, 2)
    const thumb = await stylePx(page.getByTestId('loader-thumbnail'), ['width', 'height'])
    expect(thumb, '360×640：缩略图 300 × 60 px').toEqual({ width: expect.closeTo(300, 2), height: expect.closeTo(60, 2) })
  }

  // 放行进游玩，暂停，「重试」：重开回到过渡屏（16d），工具栏隐藏，单位 s1。
  await setViewport(page, REFERENCE)
  await advanceToRelease(page, 2300) // 一张卡：停留 1800 + 1 × 500（`playerLoaderRules.ts` 的 pushDelayMs，官方 `PlayerLoader.cs:57`）
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1200)
  await expect(loaderRoot(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-restart').click()
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-restart', 'normal')
  await expectToolbarHidden(page, '重开回到过渡屏：工具栏隐藏')
  for (const vp of [REFERENCE, { width: 1920, height: 1080 }]) {
    const at = `过渡屏（重开）${label(vp)}`
    const { s1, u } = await setViewport(page, vp)
    const col = await stylePx(page.getByTestId('loader-cards'), ['width', 'padding-left', 'padding-top'])
    expectPx(col.width!, 320, s1, `${at}：左列宽（工具栏隐藏，屏幕层单位 = s1）`)
    expectPx(col['padding-left']!, 25, s1, `${at}：左列内边距`)
    expectPx(col['padding-top']!, 25, s1, `${at}：左列顶内边距（不让工具栏）`)
    const sideRect = await rectOf(page.getByTestId('loader-side'))
    expectPx(sideRect.width, 320, s1, `${at}：右栏宽（同一层，单位 s1）`)
    expectPx(sideRect.y, 0, s1, `${at}：右栏顶（工具栏隐藏，不让）`)
    expect(Math.abs(col.width! - 320 * u), `${at}：重开这一支按 s1，不是 u`).toBeGreaterThan(STYLE_TOL)
  }
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 5. 结算页（工具栏显示，单位 u）
// ---------------------------------------------------------------------------------------------

test('结算页（单位 u）：成绩卡宽 360·u、准确率圈 230·u、总分 60·u；底栏高 50·u、按钮宽 300·u；几何等比；根节点挂 data-theme="results"', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(REFERENCE)
  await installTrackTimeCapture(page) // playSliderRound 按音轨时间点按键，必须排在第一次 goto 之前
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '46c-results.osz', mimeType: 'application/octet-stream', buffer: buildResultsOsz(1_646_302) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'none')
  const results = page.getByTestId('results')
  await expect(results).toBeVisible()
  await expect(page.getByTestId('toolbar'), '结算页工具栏显示').toBeVisible()
  // 入场动画（600 ms）与准确率圈的时间线（圈的缩放、字母的位移）走完再量几何。
  await expect.poll(() => results.evaluate((el) => el.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
  await expect(page.getByTestId('results-accuracy-circle')).toHaveAttribute('data-elapsed', 'Infinity', { timeout: 15_000 })

  const hues = await page.evaluate(() => ({
    root: getComputedStyle(document.documentElement).getPropertyValue('--ov-hue').trim(),
    results: getComputedStyle(document.querySelector('[data-testid="results"]')!).getPropertyValue('--ov-hue').trim(),
  }))
  expect(hues.results, '结算页的 --ov-hue 取 [data-theme="results"] 的 38').toBe('38')
  expect(hues.results, '与 :root 的兜底色相不同').not.toBe(hues.root)

  let ref: Record<string, number> | null = null
  for (const vp of VIEWPORTS_REFERENCE_FIRST) {
    const at = `结算 ${label(vp)}`
    const { s1, u } = await setViewport(page, vp)
    const card = page.getByTestId('results-card')
    expectPx((await stylePx(card, ['width'])).width!, 360, u, `${at}：成绩卡宽（官方 ScorePanel.EXPANDED_WIDTH）`)
    if (u !== s1) expect(Math.abs((await stylePx(card, ['width'])).width! - 360 * s1), `${at}：卡宽按 u，不是 s1`).toBeGreaterThan(STYLE_TOL)
    const circle = page.getByTestId('results-accuracy-circle')
    expectPx((await stylePx(circle, ['width'])).width!, 230, u, `${at}：准确率圈`)
    expectPx((await stylePx(page.getByTestId('results-score'), ['font-size']))['font-size']!, 60, u, `${at}：总分字号`)
    const bar = page.getByTestId('results-bottom-bar')
    const barRect = await rectOf(bar)
    expectPx(barRect.height, 50, u, `${at}：底栏高`)
    expectPx((await stylePx(bar, ['column-gap']))['column-gap']!, 5, u, `${at}：底栏按钮间距`)
    const back = await rectOf(page.getByTestId('results-back'))
    expectPx(back.width, 300, u, `${at}：底栏按钮宽`)
    // 视觉第 1 轮发现：按钮没写字号时落在 UA 的 13.33 px、不缩放。文字钮取字阶 Caption1 的单位数 14。
    expectPx((await stylePx(page.getByTestId('results-back'), ['font-size']))['font-size']!, 14, u, `${at}：底栏按钮字号`)
    expect(barRect.y + barRect.height, `${at}：底栏贴底`).toBeCloseTo(vp.height, 1)

    const cardRect = await rectOf(card)
    const circleRect = await rectOf(circle)
    const scoreRect = await rectOf(page.getByTestId('results-score'))
    const titleRect = await rectOf(page.getByTestId('results-title'))
    const scroll = await rectOf(page.getByTestId('results-scroll'))
    const toolbarRect = await rectOf(page.getByTestId('toolbar'))
    expect(Math.abs(scroll.y - (toolbarRect.y + toolbarRect.height)), `${at}：内容从工具栏底（40·s1）下面起`).toBeLessThanOrEqual(GEOM_TOL)
    const inUnits = expectProportional(
      {
        cardTopInScroll: cardRect.y - scroll.y,
        titleTopInCard: titleRect.y - cardRect.y,
        circleTopInCard: circleRect.y - cardRect.y,
        scoreTopInCard: scoreRect.y - cardRect.y,
        cardHeight: cardRect.height,
        backFromCentre: back.x + back.width / 2 - vp.width / 2,
      },
      u,
      ref,
      `${at}：结算页`,
    )
    if (ref === null) ref = inUnits
    expectNoOverlap({ title: titleRect, circle: circleRect, score: scoreRect, toolbar: toolbarRect, bar: barRect }, at)
    await expectNoHorizontalScroll(page, at, [page.getByTestId('results-scroll')])
  }
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
