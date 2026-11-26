// 118：壳层浮层的观感 parity——工具栏显隐（A-03）、Alt+Home（A-11）、工具栏结构（A-15、A-17）、点唱机浮层（A-07）、
// 确认框（A-05、E-07）、通知卡与托盘（A-06、E-06）、导入通知文案（E-16）。
//
// 动效都逐帧采样（`helpers/motion118.ts`：页面 rAF 每帧读计算样式与包围盒，输入事件记处理时的 `performance.now()` 与已采帧数，换算到帧时钟，见 `helpers/framePhase.ts`），再拿官方曲线去比：
// 起点（相对触发事件 + 官方延迟）、时长、最大误差。曲线、时长、延迟的官方出处写在每条用例的断言消息里。
// 阈值：起点 −20 ms … +max(60 ms, 3 帧 + 15 ms) + 名义起点附近的主线程卡顿（`motion118.ts` 的 `startLateMs` / `stallMs`：卡顿期间计时器与动画起点都顺延，
// 官方的延迟动作与变换起点同样按卡顿之后的时钟算；远端主菜单展开、刚进选歌页有 150–280 ms 的长帧，改前同样有）；
// 名义时长下的最大误差 ≤ 5%（缓动取样成 48 段 `linear()` 的折线误差 < 1%）。时长另外放开拟合一次，只写进读数（Out 系缓动尾部太平，时长不可辨，不断言）。
// 每条用例把读数（拟合结果、帧间隔统计）写进 `OW_ARTIFACT_DIR/118/`（远端门禁拉回）与 testInfo 附件。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { importSkinFileInSettings } from './helpers/skinImport'
import { gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { songSelectWithLibrary } from './helpers/songSelect43l'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { fitCurve, currentFrameMs, startLateMs, firstTime, frameStats, saveReading, startSampler, stopSampler, values, recordAnimations, readRecordedAnimations, parseLinearEasing, type CurveFit, type Sample } from './helpers/motion118'
import { armFrameStall } from './helpers/frameStall'
import { inQuad, inQuint, linearEase, outElasticHalf, outQuad, outQuart, outQuint } from '../src/design/officialEasing.ts'

test.setTimeout(120_000)

const START_EARLY_MS = -20

function expectFit(fit: CurveFit, nominalMs: number, what: string): void {
  expect(fit.startOffsetMs, `${what}：起点偏移 ${fit.startOffsetMs} ms`).toBeGreaterThanOrEqual(START_EARLY_MS)
  expect(fit.startOffsetMs, `${what}：起点偏移 ${fit.startOffsetMs} ms（容差 ${fit.allowedLateMs} ms，含卡顿 ${fit.stallMs} ms）`).toBeLessThanOrEqual(fit.allowedLateMs)
  expect(fit.samplesInWindow, `${what}：动画区间（名义 ${nominalMs} ms）里的采样数`).toBeGreaterThanOrEqual(2)
  expect(fit.maxError, `${what}：名义时长 ${nominalMs} ms 下的最大误差 ${fit.maxError}`).toBeLessThanOrEqual(0.05)
}

function eventTime(events: readonly { type: string; t: number; key?: string }[], type: string, key?: string, after = -Infinity): number {
  const e = events.find((x) => x.type === type && (key === undefined || x.key === key) && x.t > after)
  expect(e, `采样期间录到了 ${type}${key ? ` ${key}` : ''}`).toBeDefined()
  return e!.t
}

function between(series: readonly Sample[], from: number, to: number): Sample[] {
  return series.filter((s) => s.t >= from && s.t < to)
}

async function s1Of(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1')))
}

// ---------------------------------------------------------------------------------------------
// A-03 工具栏显隐
// ---------------------------------------------------------------------------------------------

test('118 A-03：Initial 主菜单上工具栏收着；展开后 200 ms 起 PopIn（MoveToY 500 OutQuint + FadeIn 125 OutQuint）；回 Initial 后 150 ms 起 PopOut（MoveToY 500 OutQuint + FadeOut 500 InQuint）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  // Initial 态工具栏收着（ButtonSystem.cs:462-475）：冷启动时从没显示过，DOM 上没有，或者在、但处于收起态。
  await expect(page.locator('[data-testid="toolbar"][data-shown="true"]'), 'Initial 态工具栏收着（ButtonSystem.cs:462-475）').toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(page.locator('[data-testid="toolbar"][data-shown="true"]'), '停一会儿也不自己出来').toHaveCount(0)
  const h = 40 * (await s1Of(page)) // Toolbar.HEIGHT = 40（Toolbar.cs:26），在外层缩放容器里

  await startSampler(page, { toolbar: '[data-testid="toolbar"]' })
  // 183：PopIn 的透明度只有 125 ms，主菜单展开那段（远端一帧 100–300 ms）里整段落在两帧之间，逐帧拟合读到的全是 0（最大误差 0.97–0.996，产品没错）：改读这条动画的声明。
  await recordAnimations(page, '[data-testid="toolbar"]')
  // 183：设了 OW_FRAME_STALL_MS 时，点击之后 120–500 ms（PopIn 前后）每一帧都占住主线程那么久：一段持续的慢帧期（远端主菜单展开那段一帧 100–300 ms），不是单个长帧（没设什么都不做）。
  await armFrameStall(page, { afterMs: 120, untilMs: 500, on: ['click'] })
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.waitForTimeout(900)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await page.waitForTimeout(900)
  const r = await stopSampler(page)

  const series = r.series.toolbar!
  const click = eventTime(r.events, 'click')
  const esc = eventTime(r.events, 'keydown', 'Escape')
  const showSeries = between(series, click, esc)
  const hideSeries = between(series, esc, Infinity)
  const showY = fitCurve(values(showSeries, (s) => s.rectTop), { startAt: click + 200, durationMs: 500, from: -h, to: 0, easing: outQuint })
  const showA = fitCurve(values(showSeries, (s) => s.opacity), { startAt: click + 200, durationMs: 125, from: 0, to: 1, easing: outQuint })
  const declared = await readRecordedAnimations(page)
  const hideY = fitCurve(values(hideSeries, (s) => s.rectTop), { startAt: esc + 150, durationMs: 500, from: 0, to: -h, easing: outQuint })
  const hideA = fitCurve(values(hideSeries, (s) => s.opacity), { startAt: esc + 150, durationMs: 500, from: 1, to: 0, easing: inQuint })
  const stats = frameStats(r.frames)
  await saveReading(testInfo, 'A-03-menu', { showY, showA, hideY, hideA, stats, firstMove: (firstTime(showSeries, (s) => s.rectTop > -h + 0.5) ?? NaN) - click })
  expectFit(showY, 500, '展开后 PopIn 的 Y（Toolbar.cs:287-292，ButtonSystem.cs:500-505 延迟 200）')
  // 展开后 PopIn 的透明度（Toolbar.cs:291 FadeIn(125, OutQuint)）：读动画声明，不数落在 125 ms 里的采样帧。逐帧拟合的结果（showA）仍写进读数。
  // 第一条在 toolbar 上起的 opacity 动画 = PopIn（之后的是 Esc 之后的 PopOut）。
  const popInA = declared.find((a) => a.props.includes('opacity'))
  const popInY = declared.find((a) => a.props.includes('translate'))
  expect(popInA, '展开后工具栏上起了一条透明度动画').toBeDefined()
  expect(popInY, '展开后工具栏上起了一条位移动画').toBeDefined()
  expect(popInA!.duration, 'PopIn 透明度时长（Toolbar.cs:291 FadeIn(125)）').toBe(125)
  expect(popInA!.delay).toBe(0)
  expect(popInA!.keyframes.map((k) => k.values.opacity), 'PopIn 透明度从 0 到 1').toEqual(['0', '1'])
  const easingPoints = parseLinearEasing(popInA!.keyframes[0]!.easing ?? '')
  expect(easingPoints, 'PopIn 透明度的缓动是官方公式取样成的 linear()').not.toBeNull()
  let easingErr = 0
  for (const [x, y] of easingPoints!) easingErr = Math.max(easingErr, Math.abs(y - outQuint(x)))
  expect(easingErr, 'PopIn 透明度缓动取样点与 OutQuint 的最大偏差').toBeLessThan(0.01)
  // 起点：与位移同一次状态切换里起（同一个 effect，Toolbar.svelte），起步时刻在 click + 200 之后、晚到不超过位移拟合允许的那么多。
  expect(popInA!.startTime, '透明度动画已起步').not.toBeNull()
  expect(popInA!.startTime! - click, `透明度动画起步在点击后 ${(popInA!.startTime! - click).toFixed(0)} ms（ButtonSystem.cs:500-505 延迟 200）`).toBeGreaterThanOrEqual(START_EARLY_MS + 200)
  expect(popInA!.startTime! - click - 200, '透明度动画起步晚到').toBeLessThanOrEqual(showY.allowedLateMs)
  expect(Math.abs((popInA!.startTime ?? 0) - (popInY!.startTime ?? 0)), '透明度与位移同一次切换里起步').toBeLessThanOrEqual(2 * currentFrameMs() + 5)
  expectFit(hideY, 500, '回 Initial 后 PopOut 的 Y（Toolbar.cs:294-299，ButtonSystem.cs:470-475 延迟 buttonArea.Alpha × 150）')
  expectFit(hideA, 500, '回 Initial 后 PopOut 的透明度（Toolbar.cs:298 FadeOut 500 InQuint）')
  expect(errors).toEqual([])
})

test('118 A-03：Ctrl+T 收起与展开都走动画；动画中途再按，从屏幕上的当前位置接着走，不跳；工具栏收着时 Ctrl+T 照样能叫回来', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const toolbar = page.getByTestId('toolbar')
  await expect(toolbar).toHaveAttribute('data-shown', 'true')
  const h = (await toolbar.boundingBox())!.height
  // 刚进选歌页的头一两秒有长帧（远端 150–280 ms，改前同样有）：两次按键只隔 200 ms，落进一个长帧里就采不到中间位置。等它过去。
  await page.waitForTimeout(1500)

  await startSampler(page, { toolbar: '[data-testid="toolbar"]' })
  await page.keyboard.press('Control+t')
  await page.waitForTimeout(200)
  await page.keyboard.press('Control+t')
  await page.waitForTimeout(800)
  const r = await stopSampler(page)
  await expect(toolbar).toHaveAttribute('data-shown', 'true')

  const series = r.series.toolbar!
  const first = eventTime(r.events, 'keydown', 't')
  const second = eventTime(r.events, 'keydown', 't', first + 50)
  const hideY = fitCurve(values(between(series, first, second), (s) => s.rectTop), { startAt: first, durationMs: 500, from: 0, to: -h, easing: outQuint })
  let maxJump = 0
  const present = series.filter((s) => s.present)
  for (let i = 1; i < present.length; i++) maxJump = Math.max(maxJump, Math.abs(present[i]!.rectTop - present[i - 1]!.rectTop))
  const atSecond = present.filter((s) => s.t <= second).at(-1)!.rectTop
  const stats = frameStats(r.frames)
  await saveReading(testInfo, 'A-03-ctrl-t', { hideY, maxJump, atSecond, h, stats })
  // 收起是用户触发，不带延迟（Toolbar.cs:274-283 ToggleVisibility → PopOut）。只比第二次按键之前那一段。
  expect(hideY.startOffsetMs, `Ctrl+T 收起的起点偏移 ${hideY.startOffsetMs} ms`).toBeLessThanOrEqual(hideY.allowedLateMs)
  expect(hideY.maxError, `Ctrl+T 收起的曲线误差 ${hideY.maxError}`).toBeLessThanOrEqual(0.05)
  expect(atSecond, '第二次按下时工具栏正走到半路（既不在原位也不在终点）').toBeLessThan(-0.5)
  expect(atSecond).toBeGreaterThan(-h + 0.5)
  // OutQuint 500 ms 起步最快：每毫秒 1% 行程，一帧（≤ 34 ms）不到 35%。瞬切或从终点重起会一帧跳过整段。
  expect(maxJump, `相邻两帧的最大位移 ${maxJump.toFixed(1)} px（工具栏高 ${h.toFixed(1)}）`).toBeLessThan(h * 0.4)

  // 收着时（hiddenByUser）Ctrl+T 照样叫得回来：官方工具栏收着也接收按键（Toolbar.cs:44-45）。
  await page.keyboard.press('Control+t')
  await expect(toolbar).toHaveAttribute('data-shown', 'false')
  await page.keyboard.press('Control+t')
  await expect(toolbar).toHaveAttribute('data-shown', 'true')
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// A-11 Alt+Home
// ---------------------------------------------------------------------------------------------

test('118 A-11：Alt+Home 等于点工具栏「首页」——选歌页上按下回到主菜单（GlobalActionContainer.cs Home，Toolbar.cs ToolbarHomeButton.Hotkey）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 页面没有重新加载：浏览器自己的 Alt+Home（回浏览器主页）会把页面整个重载、走 Intro 再落到主菜单，那不是这条动作。
  await page.evaluate(() => ((window as unknown as { __a11Marker?: number }).__a11Marker = 1))
  // 先等主菜单的退场（05e 交接）走完、从 DOM 撤掉：否则下面的「主菜单可见」读到的是刚才退场中的那份，旧代码上按了没反应也会绿（远端两次先红都这样）。
  await expect(page.getByTestId('main-menu')).toHaveCount(0)
  await page.keyboard.press('Alt+Home')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 2000 })
  await expect(page.getByTestId('song-select'), '选歌页退场').toHaveCount(0, { timeout: 3000 })
  expect(await page.evaluate(() => (window as unknown as { __a11Marker?: number }).__a11Marker), '同一个页面里切过去的，不是重新加载').toBe(1)
  await expect(page.getByTestId('intro-screen')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// A-15 / A-17 工具栏结构
// ---------------------------------------------------------------------------------------------

test('118 A-15 / A-17：左组 [设置, 首页]、右组 [点唱机, 时钟, 通知]；悬停出提示（标题、副标题、快捷键）；按下不缩放、点击有闪光；点唱机旁有音量条、按钮不随拍脉动', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const ids = (group: string): Promise<string[]> =>
    page.getByTestId(group).evaluate((el) => Array.from(el.querySelectorAll('button[data-testid]')).map((b) => b.getAttribute('data-testid')!))
  expect(await ids('toolbar-left'), '左组顺序（Toolbar.cs:118-130：设置、首页，规则集选择器本仓不做）').toEqual(['toolbar-settings', 'toolbar-home'])
  expect(await ids('toolbar-right'), '右组顺序（Toolbar.cs:150-190：点唱机、时钟、通知）').toEqual(['toolbar-jukebox-toggle', 'toolbar-clock', 'toolbar-notifications'])

  // 时钟：显示时间；点一下换显示模式（ToolbarClock.cs:74-90）。
  const clock = page.getByTestId('toolbar-clock')
  await expect(page.getByTestId('toolbar-clock-time')).toHaveText(/\d{1,2}:\d{2}:\d{2}/)
  const mode0 = await clock.getAttribute('data-mode')
  await clock.click()
  await expect(clock).not.toHaveAttribute('data-mode', mode0!)

  // 提示：悬停设置钮，提示淡入，含快捷键（ToolbarButton.cs:73-115、HotkeyDisplay）。
  await page.getByTestId('toolbar-settings').hover()
  const tip = page.getByTestId('toolbar-tooltip-settings')
  await expect.poll(() => tip.evaluate((el) => Number(getComputedStyle(el).opacity)), { message: '提示淡入到 1' }).toBeGreaterThan(0.99)
  await expect(tip).toContainText(/O/)

  // 按下不缩放（官方 OnMouseDown 返回 false，没有按下缩放）。
  const home = page.getByTestId('toolbar-home')
  const hb = (await home.boundingBox())!
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
  await page.mouse.down()
  const pressedScale = await home.evaluate((el) => [getComputedStyle(el).scale, getComputedStyle(el).transform])
  await page.mouse.move(0, 400)
  await page.mouse.up()
  expect(pressedScale, '按下时既无 scale 也无 transform').toEqual(['none', 'none'])

  // 点击闪光：FadeIn(50).Then().FadeOutFromOne(800, OutQuint)（ToolbarButton.cs:176）。点通知钮（只开合托盘，不切屏）。
  await startSampler(page, { flash: '[data-testid="toolbar-notifications"] .layer-flash', juke: '[data-testid="toolbar-jukebox-toggle"]' })
  await page.getByTestId('toolbar-notifications').click()
  await page.waitForTimeout(1100)
  const r = await stopSampler(page)
  await page.getByTestId('toolbar-notifications').click()
  const click = eventTime(r.events, 'click')
  const flash = r.series.flash!.filter((s) => s.present)
  const peak = Math.max(...flash.map((s) => s.opacity))
  const peakAt = flash.find((s) => s.opacity === peak)!.t - click
  // 淡出段从到顶那一帧起比（FadeIn(50) 那一段在一两帧之内，单独看不出曲线）。
  const peakT = flash.find((s) => s.opacity === peak)!.t
  const fade = fitCurve(values(flash.filter((s) => s.t >= peakT), (s) => s.opacity), { startAt: click + 50, durationMs: 800, from: 1, to: 0, easing: outQuint })
  const juke = r.series.juke!.filter((s) => s.present)
  const jukeSpread = Math.max(...juke.map((s) => s.opacity)) - Math.min(...juke.map((s) => s.opacity))
  await saveReading(testInfo, 'A-15-flash', { peak, peakAt, fade, jukeSpread, stats: frameStats(r.frames) })
  expect(peak, '闪光到顶').toBeGreaterThan(0.9)
  expect(peakAt, `闪光在点击后 ${peakAt.toFixed(0)} ms 到顶（官方 50 ms）`).toBeLessThan(50 + startLateMs() + 20)
  expect(fade.maxError, `闪光淡出曲线误差 ${fade.maxError}`).toBeLessThanOrEqual(0.08)
  expect(jukeSpread, '点唱机按钮的透明度不随拍变化（A-17：官方 ToolbarMusicButton 没有节拍脉动）').toBeLessThan(0.01)

  // 音量条（ToolbarMusicButton.cs:52-80）：3 宽、20 高，填充比例 = 主音量。
  const bar = page.getByTestId('toolbar-volume-bar')
  await expect(bar).toBeVisible()
  const s1 = await s1Of(page)
  const box = (await bar.boundingBox())!
  expect(Math.abs(box.height - 20 * s1), `音量条高 ${box.height.toFixed(2)} = 20·s1`).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// A-07 点唱机浮层
// ---------------------------------------------------------------------------------------------

test('118 A-07：点唱机浮层在屏幕右上（右 10、工具栏下 10），宽 400、播放器高 130；PopIn FadeIn 500 OutQuint + 缩放 0.9→1 500 OutElasticHalf；Esc 后 FadeOut 500 OutQuint + 缩放→0.9 500 OutQuint，走完才撤', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const s1 = await s1Of(page)
  const viewport = page.viewportSize()!
  await startSampler(page, { pop: '[data-testid="jukebox-popover"]', inner: '[data-testid="jukebox-popover"] .np-drag' })
  await page.getByTestId('toolbar-jukebox-toggle').click()
  const pop = page.getByTestId('jukebox-popover')
  await expect(pop).toBeVisible()
  await page.waitForTimeout(800)
  const popBox = (await pop.boundingBox())!
  const playerBox = (await pop.locator('.np-player').boundingBox())!
  const toolbarBox = (await page.getByTestId('toolbar').boundingBox())!
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  const r = await stopSampler(page)
  await expect(pop).toHaveCount(0)

  const click = eventTime(r.events, 'click')
  const esc = eventTime(r.events, 'keydown', 'Escape')
  const opIn = fitCurve(values(between(r.series.pop!, click, esc), (s) => s.opacity), { startAt: click, durationMs: 500, from: 0, to: 1, easing: outQuint })
  const scIn = fitCurve(values(between(r.series.inner!, click, esc), (s) => s.scale), { startAt: click, durationMs: 500, from: 0.9, to: 1, easing: outElasticHalf })
  const opOut = fitCurve(values(between(r.series.pop!, esc, Infinity), (s) => s.opacity), { startAt: esc, durationMs: 500, from: 1, to: 0, easing: outQuint })
  const scOut = fitCurve(values(between(r.series.inner!, esc, Infinity), (s) => s.scale), { startAt: esc, durationMs: 500, from: 1, to: 0.9, easing: outQuint })
  const removedAt = (firstTime(between(r.series.pop!, esc, Infinity), (s) => !s.present) ?? NaN) - esc
  await saveReading(testInfo, 'A-07-popover', { popBox, playerBox, opIn, scIn, opOut, scOut, removedAt, stats: frameStats(r.frames) })

  expect(Math.abs(popBox.x + popBox.width - (viewport.width - 10 * s1)), '右边距 10（NowPlayingOverlay.cs:79-83 Margin 10，OsuGame.cs:1240-1244 TopRight）').toBeLessThanOrEqual(1.5)
  expect(Math.abs(popBox.y - (toolbarBox.y + toolbarBox.height + 10 * s1)), '顶边在工具栏下 10').toBeLessThanOrEqual(1.5)
  expect(Math.abs(popBox.width - 400 * s1), '宽 400（NowPlayingOverlay.cs:38）').toBeLessThanOrEqual(1.5)
  expect(Math.abs(playerBox.height - 130 * s1), '播放器高 130（NowPlayingOverlay.cs:39）').toBeLessThanOrEqual(1.5)
  expectFit(opIn, 500, '浮层 PopIn 透明度（NowPlayingOverlay.cs:289-293）')
  expectFit(scIn, 500, '浮层 PopIn 缩放 OutElasticHalf')
  expectFit(opOut, 500, '浮层 PopOut 透明度（NowPlayingOverlay.cs:295-300）')
  expectFit(scOut, 500, '浮层 PopOut 缩放')
  expect(removedAt, `Esc 后 ${removedAt.toFixed(0)} ms 才撤（PopOut 走完）`).toBeGreaterThanOrEqual(480)
  expect(errors).toEqual([])
})

test('118 A-07：浮层开着时快速连点开关三次，最终是开着的，动画从当下接着走（缩放与透明度相邻两帧不跳）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const toggle = page.getByTestId('toolbar-jukebox-toggle')
  await startSampler(page, { pop: '[data-testid="jukebox-popover"]' })
  await toggle.click()
  await page.waitForTimeout(120)
  await toggle.click()
  await page.waitForTimeout(120)
  await toggle.click()
  await page.waitForTimeout(700)
  const r = await stopSampler(page)
  await expect(page.getByTestId('jukebox-popover')).toHaveAttribute('data-open', 'true')
  const present = r.series.pop!.filter((s) => s.present)
  let maxJump = 0
  for (let i = 1; i < present.length; i++) maxJump = Math.max(maxJump, Math.abs(present[i]!.opacity - present[i - 1]!.opacity))
  expect(maxJump, `透明度相邻两帧最大变化 ${maxJump.toFixed(3)}（瞬切会是 1）`).toBeLessThan(0.5)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// A-05 / E-07 确认框
// ---------------------------------------------------------------------------------------------

test('118 A-05：确认框 PopIn（内容 0.7→1 750 OutElasticHalf + FadeIn 500 OutQuint，环 20→100 750 OutQuint）、宽 500、压暗屏幕；取消后 PopOut（缩放→0.7 500 Out + FadeOut 500 OutQuint），走完才撤', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  const s1 = await s1Of(page)
  await expect(page.getByTestId('screen-dim')).toHaveCount(0)
  await recordAnimations(page, '[data-testid="confirm-dialog-content"], [data-testid="confirm-dialog-ring"]')
  await startSampler(page, { content: '[data-testid="confirm-dialog-content"]', ring: '[data-testid="confirm-dialog-ring"]', dim: '[data-testid="screen-dim"]' })
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.waitForTimeout(900)
  const contentBox = (await page.getByTestId('confirm-dialog-content').boundingBox())!
  await expect(page.getByTestId('screen-dim'), '框开着时屏幕压暗（OsuFocusedOverlayContainer.cs:144 → OsuGame.cs:276-277）').toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  const r = await stopSampler(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

  const open = eventTime(r.events, 'keydown', 'Delete')
  const esc = eventTime(r.events, 'keydown', 'Escape')
  const inS = between(r.series.content!, open, esc)
  // PopIn 的起点从对话框挂上、动画创建的那一刻算：按键到挂上之间是选歌页查这份谱面集的本地成绩数（异步读库，改前同样有，不属于本票），
  // 官方 PopIn 是对话框被推上来的那一刻起（`DialogOverlay.Push` → `Show`，变换按帧时钟在那次 Update 起步）。按键到挂上的时长另记 `mountAfterKeyMs`。
  // 202：动画创建即定起点（`overlayMotion.animateProp` 的 `startTime = performance.now()`）。挂上之后若紧跟一个长帧（远端 266 ms），第一个能采到对话框的帧已经落在曲线中段，
  // 拿「第一帧采到」当原点会把起点读成 −30 ms 以下（拟合的提前搜索只到 −30，读到边界）。原点改读动画创建时刻（`recordAnimations`，`performance.now()`），它就是官方起点。
  // 此前「第一帧采到」当原点成立，是因为动画 pending 到合成器首次提交才起步，恰好把长帧吞掉：那是 3 帧的晚起步，不是官方行为。
  const created = (await readRecordedAnimations(page)).filter((a) => a.props.includes('scale')).map((a) => a.createdAt)
  expect(created.length, '内容缩放动画有创建').toBeGreaterThan(0)
  const mounted = Math.min(...created)
  const scIn = fitCurve(values(inS, (s) => s.scale), { startAt: mounted, durationMs: 750, from: 0.7, to: 1, easing: outElasticHalf })
  const opIn = fitCurve(values(inS, (s) => s.opacity), { startAt: mounted, durationMs: 500, from: 0, to: 1, easing: outQuint })
  // 环的计算宽度（不是包围盒：包围盒还乘着外层内容的 0.7→1 缩放）。
  const ring = fitCurve(values(between(r.series.ring!, open, esc), (s) => s.width), { startAt: mounted, durationMs: 750, from: 20 * s1, to: 100 * s1, easing: outQuint })
  const outS = between(r.series.content!, esc, Infinity)
  const scOut = fitCurve(values(outS, (s) => s.scale), { startAt: esc, durationMs: 500, from: 1, to: 0.7, easing: outQuad })
  const opOut = fitCurve(values(outS, (s) => s.opacity), { startAt: esc, durationMs: 500, from: 1, to: 0, easing: outQuint })
  const removedAt = (firstTime(outS, (s) => !s.present) ?? NaN) - esc
  await saveReading(testInfo, 'A-05-dialog', { contentBox, mountAfterKeyMs: mounted - open, scIn, opIn, ring, scOut, opOut, removedAt, stats: frameStats(r.frames) })
  expect(Math.abs(contentBox.width - 500 * s1), `框宽 ${contentBox.width.toFixed(1)} = 500·s1（DialogOverlay.cs:54）`).toBeLessThanOrEqual(1.5)
  expectFit(scIn, 750, '内容 PopIn 缩放（PopupDialog.cs:316）')
  expectFit(opIn, 500, '内容 PopIn 透明度（PopupDialog.cs:317）')
  expectFit(ring, 750, '警示环 20→100（PopupDialog.cs:310-311,320）')
  expectFit(scOut, 500, '内容 PopOut 缩放（PopupDialog.cs:330 Easing.Out）')
  expectFit(opOut, 500, '内容 PopOut 透明度（PopupDialog.cs:331）')
  expect(removedAt, `取消后 ${removedAt.toFixed(0)} ms 才撤（DialogOverlay.cs:96 Delay(EXIT_DURATION).Expire()）`).toBeGreaterThanOrEqual(480)
  expect(errors).toEqual([])
})

test('118 E-07：设置里删皮肤的确认框是同一个组件，同样从 0.7 缩放、透明开始走 PopIn', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { buildManageFixtureOsk } = await import('./helpers/skin39c-manage')
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await importSkinFileInSettings(page, buildManageFixtureOsk(), 'fixture-118.osk')
  await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()
  await startSampler(page, { content: '[data-testid="confirm-dialog-content"]' })
  await page.getByTestId('settings-skin-restore-default').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.waitForTimeout(400)
  const r = await stopSampler(page)
  const present = r.series.content!.filter((s) => s.present)
  expect(present[0]!.scale, `第一帧缩放 ${present[0]!.scale}（从 0.7 起）`).toBeLessThan(0.85)
  expect(present[0]!.opacity, `第一帧透明度 ${present[0]!.opacity}`).toBeLessThan(0.6)
  expect(present.at(-1)!.opacity).toBeGreaterThan(0.95)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// A-06 / E-06 通知卡与托盘
// ---------------------------------------------------------------------------------------------

async function push(page: Page, message: string): Promise<void> {
  await page.evaluate((m) => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification(m), message)
}

test('118 A-06 / E-06：新卡进场（整张 FadeIn 200 线性、卡片从自身宽度 MoveToX 500 OutQuint、加亮层 2000 OutQuart 淡掉），旧卡让位 150 OutQuart；左键点 = 淡出 100 后撤、下面的卡补位', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await push(page, '118 第一张')
  const first = page.getByTestId('notification-item').filter({ hasText: '118 第一张' })
  await expect(first).toBeVisible()
  await page.waitForTimeout(700)
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-testid="notification-item"]')) {
      const slot = el.closest('.notification-slot')
      if (slot && el.textContent?.includes('118 第一张')) slot.setAttribute('data-probe', 'first')
    }
  })
  await startSampler(page, {
    firstSlot: '.notification-slot[data-probe="first"]',
    newSlot: '.notification-slot:not([data-probe])',
    newCard: '.notification-slot:not([data-probe]) .notification-item',
    newFlash: '.notification-slot:not([data-probe]) .initial-flash',
  })
  const t0 = await page.evaluate(() => performance.now())
  await push(page, '118 第二张')
  await page.waitForTimeout(2200)
  const r = await stopSampler(page)

  const newSlot = r.series.newSlot!.filter((s) => s.t >= t0)
  const width = r.series.newCard!.filter((s) => s.present).at(-1)!.rectWidth
  const fadeIn = fitCurve(values(newSlot, (s) => s.opacity), { startAt: t0, durationMs: 200, from: 0, to: 1, easing: linearEase })
  const slideIn = fitCurve(values(r.series.newCard!.filter((s) => s.t >= t0), (s) => s.tx), { startAt: t0, durationMs: 500, from: width, to: 0, easing: outQuint })
  const flash = fitCurve(values(r.series.newFlash!.filter((s) => s.t >= t0), (s) => s.opacity), { startAt: t0, durationMs: 2000, from: 1, to: 0, easing: outQuart })
  const firstS = r.series.firstSlot!.filter((s) => s.present && s.t >= t0)
  const y0 = firstS[0]!.rectTop
  const y1 = firstS.at(-1)!.rectTop
  const reflow = fitCurve(values(firstS, (s) => s.rectTop), { startAt: t0, durationMs: 150, from: y0, to: y1, easing: outQuart })
  await saveReading(testInfo, 'A-06-enter', { fadeIn, slideIn, flash, reflow, y0, y1, width, stats: frameStats(r.frames) })
  expectFit(fadeIn, 200, '新卡 FadeInFromZero(200)（Notification.cs:261）')
  expectFit(slideIn, 500, '新卡 MoveToX(0, 500, OutQuint)（Notification.cs:263-264）')
  expectFit(flash, 2000, '加亮层 FadeOutFromOne(2000, OutQuart)（Notification.cs:266）')
  expect(y1 - y0, '旧卡被新卡挤到下面').toBeGreaterThan(20)
  expectFit(reflow, 150, '旧卡让位 LayoutDuration 150 OutQuart（NotificationOverlayToastTray.cs:81-82）')

  // 左键点上面那张（新卡，完成态以外的 error 卡左键 = 关闭）：淡出 100 后撤，下面那张补位。
  // 淡出在整张（slot，官方 `Notification` 本身）上，不在卡片（`MainContent`）上。
  await startSampler(page, { leaving: '.notification-slot[data-leaving]', firstSlot: '.notification-slot[data-probe="first"]' })
  await page.getByTestId('notification-item').filter({ hasText: '118 第二张' }).click({ position: { x: 60, y: 10 } })
  await page.waitForTimeout(600)
  const r2 = await stopSampler(page)
  const click = eventTime(r2.events, 'click')
  const leaving = r2.series.leaving!.filter((s) => s.t >= click)
  const fadeOut = fitCurve(values(leaving, (s) => s.opacity), { startAt: click, durationMs: 100, from: 1, to: 0, easing: linearEase })
  const removedAt = (firstTime(leaving, (s) => !s.present) ?? NaN) - click
  const f2 = r2.series.firstSlot!.filter((s) => s.present && s.t >= click)
  const moveStart = (firstTime(f2, (s) => Math.abs(s.rectTop - f2[0]!.rectTop) > 0.5) ?? NaN) - click
  await saveReading(testInfo, 'A-06-close', { fadeOut, removedAt, moveStart, stats: frameStats(r2.frames) })
  expectFit(fadeOut, 100, '左键关闭 Close(false) → FadeOut(100)（Notification.cs:282）')
  expect(removedAt, `${removedAt.toFixed(0)} ms 后撤`).toBeGreaterThanOrEqual(90)
  expect(moveStart, `下面那张在第一张撤掉后（${moveStart.toFixed(0)} ms）才开始补位`).toBeGreaterThanOrEqual(90)
  expect(f2.at(-1)!.rectTop, '补位走完回到最上面').toBeLessThan(f2[0]!.rectTop - 20)
  expect(errors).toEqual([])
})

test('118 A-06 / E-06：× 钮 = 甩出（向左飞、带重力下落、绕左上角逆时针转，占位高度按 1 + X/300 收缩，整张 FadeOut 600 In）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await push(page, '118 甩出')
  const card = page.getByTestId('notification-item').filter({ hasText: '118 甩出' })
  await expect(card).toBeVisible()
  await page.waitForTimeout(700)
  await startSampler(page, { slot: '.notification-slot[data-leaving]', drag: '.notification-slot[data-leaving] .notification-drag' })
  await card.getByTestId('notification-dismiss').click()
  await page.waitForTimeout(800)
  const r = await stopSampler(page)
  const click = eventTime(r.events, 'click')
  const drag = r.series.drag!.filter((s) => s.present && s.t >= click)
  const slot = r.series.slot!.filter((s) => s.present && s.t >= click)
  const fade = fitCurve(values(slot, (s) => s.opacity), { startAt: click, durationMs: 600, from: 1, to: 0, easing: inQuad })
  const removedAt = (firstTime(r.series.slot!.filter((s) => s.t >= click + 50), (s) => !s.present) ?? NaN) - click
  const last = drag.at(-1)!
  await saveReading(testInfo, 'A-06-fling', { fade, removedAt, last: { tx: last.tx, ty: last.ty, rotate: last.rotate }, heights: slot.map((s) => s.height), stats: frameStats(r.frames) })
  expectFit(fade, 600, '甩出 FadeOut(600, Easing.In)（Notification.cs:280）')
  expect(last.tx, '向左飞').toBeLessThan(-50)
  expect(last.ty, '带重力往下落').toBeGreaterThan(5)
  expect(last.rotate, '逆时针转（min(0, X·0.1)）').toBeLessThan(-3)
  expect(slot.at(-1)!.height, '占位高度收缩').toBeLessThan(slot[0]!.height * 0.6)
  expect(removedAt, `${removedAt.toFixed(0)} ms 后撤`).toBeGreaterThanOrEqual(560)
  expect(errors).toEqual([])
})

test('118 A-06 / E-06：到期转走 = 从 flow 拿出、原地右移 400 + FadeOut 各 600 OutQuint；托盘开合 = 横移 320 600 OutQuint + 淡入淡出 300 OutQuint', async ({ page }, testInfo) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const s1 = await s1Of(page)
  await push(page, '118 转走')
  await expect(page.getByTestId('notification-item').filter({ hasText: '118 转走' })).toBeVisible()
  await page.mouse.move(10, 600)
  await startSampler(page, { slot: '.notification-slot[data-leaving]' })
  await expect(page.getByTestId('notification-item').filter({ hasText: '118 转走' })).toHaveCount(0, { timeout: 15_000 })
  await page.waitForTimeout(900)
  const r = await stopSampler(page)
  const slot = r.series.slot!.filter((s) => s.present)
  expect(slot.length, '录到了转走中的卡').toBeGreaterThan(3)
  const start = slot[0]!.t
  const move = fitCurve(values(slot, (s) => s.tx), { startAt: start, durationMs: 600, from: 0, to: 400 * s1, easing: outQuint, startSlackMs: 40 })
  const fade = fitCurve(values(slot, (s) => s.opacity), { startAt: start, durationMs: 600, from: 1, to: 0, easing: outQuint, startSlackMs: 40 })
  await saveReading(testInfo, 'A-06-forward', { move, fade, stats: frameStats(r.frames) })
  expect(move.maxError, `转走右移曲线误差 ${move.maxError}`).toBeLessThanOrEqual(0.05)
  expect(Math.abs(move.durationErrorMs)).toBeLessThanOrEqual(60)
  expect(fade.maxError, `转走淡出曲线误差 ${fade.maxError}`).toBeLessThanOrEqual(0.05)

  // 托盘开合：先放一张卡，收起再展开。
  await push(page, '118 托盘')
  await expect(page.getByTestId('notification-item').filter({ hasText: '118 托盘' })).toBeVisible()
  await page.waitForTimeout(600)
  await startSampler(page, { tray: '[data-testid="notification-tray"]' })
  await page.getByTestId('toolbar-notifications').click()
  await page.waitForTimeout(800)
  await page.getByTestId('toolbar-notifications').click()
  await page.waitForTimeout(800)
  const r2 = await stopSampler(page)
  const c1 = eventTime(r2.events, 'click')
  const c2 = eventTime(r2.events, 'click', undefined, c1 + 50)
  const outS = between(r2.series.tray!, c1, c2)
  const inS = between(r2.series.tray!, c2, Infinity)
  const moveOut = fitCurve(values(outS, (s) => s.tx), { startAt: c1, durationMs: 600, from: 0, to: 320 * s1, easing: outQuint })
  const fadeOut = fitCurve(values(outS, (s) => s.opacity), { startAt: c1, durationMs: 300, from: 1, to: 0, easing: outQuint })
  const moveIn = fitCurve(values(inS, (s) => s.tx), { startAt: c2, durationMs: 600, from: 320 * s1, to: 0, easing: outQuint })
  const fadeIn = fitCurve(values(inS, (s) => s.opacity), { startAt: c2, durationMs: 300, from: 0, to: 1, easing: outQuint })
  const removed = outS.some((s) => !s.present)
  await saveReading(testInfo, 'A-06-tray', { moveOut, fadeOut, moveIn, fadeIn, removed, stats: frameStats(r2.frames) })
  expectFit(moveOut, 600, '托盘收起 MoveToX(WIDTH, 600, OutQuint)（NotificationOverlay.cs:245）')
  expectFit(fadeOut, 300, '托盘收起 FadeTo(0, 300, OutQuint)（NotificationOverlay.cs:246）')
  expectFit(moveIn, 600, '托盘展开 MoveToX(0, 600, OutQuint)（NotificationOverlay.cs:232）')
  expectFit(fadeIn, 300, '托盘展开 FadeTo(1, 300, OutQuint)（NotificationOverlay.cs:233）')
  expect(removed, '收起走完后托盘撤下').toBe(true)
  await expect(page.getByTestId('notification-item').filter({ hasText: '118 托盘' }), '展开后卡还在').toBeVisible()
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// E-16 导入通知文案
// ---------------------------------------------------------------------------------------------

test('118 E-16：导入一份谱面，完成卡写出「artist - title (creator)」（RealmArchiveModelImporter.cs:174-183 Imported {name}!）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osu = buildMenuTestOsu({ setId: 911801, version: '118-import', title: '118 import', previewTimeMs: 300, lastObjectTimeMs: 3000 })
  await page.getByTestId('osz-file-input').setInputFiles({ name: '118.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(1)) })
  const done = page.locator('[data-testid="notification-item"][data-kind="progress"][data-state="done"]')
  await expect(done).toContainText('05b-agent - 118 import (05b-agent)', { timeout: 30_000 })
  expect(errors).toEqual([])
})
