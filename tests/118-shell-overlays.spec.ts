// 118：壳层浮层的观感 parity——工具栏显隐（A-03）、点唱机浮层（A-07）、确认框（A-05）。
//
// 动效都逐帧采样（`helpers/motion118.ts`：页面 rAF 每帧读计算样式与包围盒，输入事件记处理时的 `performance.now()` 与已采帧数，换算到帧时钟，见 `helpers/framePhase.ts`），再拿官方曲线去比：
// 起点（相对触发事件 + 官方延迟）、时长、最大误差。曲线、时长、延迟的官方出处写在每条用例的断言消息里。
// 阈值：起点 −20 ms … +max(60 ms, 3 帧 + 15 ms) + 名义起点附近的主线程卡顿（`motion118.ts` 的 `startLateMs` / `stallMs`：卡顿期间计时器与动画起点都顺延，
// 官方的延迟动作与变换起点同样按卡顿之后的时钟算；远端主菜单展开、刚进选歌页有 150–280 ms 的长帧，改前同样有）；
// 名义时长下的最大误差 ≤ 5%（缓动取样成 48 段 `linear()` 的折线误差 < 1%）。时长另外放开拟合一次，只写进读数（Out 系缓动尾部太平，时长不可辨，不断言）。
// 每条用例把读数（拟合结果、帧间隔统计）写进 `OW_ARTIFACT_DIR/118/`（远端门禁拉回）与 testInfo 附件。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { songSelectWithLibrary } from './helpers/songSelect43l'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { fitCurve, currentFrameMs, firstTime, frameStats, saveReading, startSampler, stopSampler, values, recordAnimations, readRecordedAnimations, parseLinearEasing, type CurveFit, type Sample } from './helpers/motion118'
import { armFrameStall } from './helpers/frameStall'
import { inQuint, outElasticHalf, outQuad, outQuint } from '../src/design/officialEasing.ts'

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

test('118 A-03：Initial 主菜单上工具栏收着；展开后 200 ms 起 PopIn（MoveToY 500 OutQuint + FadeIn 125 OutQuint）；回 Initial 后 150 ms 起 PopOut（MoveToY 500 OutQuint + FadeOut 500 InQuint）', { tag: '@gpu' }, async ({ page }, testInfo) => {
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

// ---------------------------------------------------------------------------------------------
// A-07 点唱机浮层
// ---------------------------------------------------------------------------------------------

test('118 A-07：点唱机浮层在屏幕右上（右 10、工具栏下 10），宽 400、播放器高 130；PopIn FadeIn 500 OutQuint + 缩放 0.9→1 500 OutElasticHalf；Esc 后 FadeOut 500 OutQuint + 缩放→0.9 500 OutQuint，走完才撤', { tag: '@gpu' }, async ({ page }, testInfo) => {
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

// ---------------------------------------------------------------------------------------------
// A-05 确认框
// ---------------------------------------------------------------------------------------------

test('118 A-05：确认框 PopIn（内容 0.7→1 750 OutElasticHalf + FadeIn 500 OutQuint，环 20→100 750 OutQuint）、宽 500、压暗屏幕；取消后 PopOut（缩放→0.7 500 Out + FadeOut 500 OutQuint），走完才撤', { tag: '@gpu' }, async ({ page }, testInfo) => {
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

// #10 A1：确认框按钮照官方 a39553d（ppy/osu PR 38357）。量的是进了框之后的几何与计算样式，单位 = `--s1`（舞台缩放抵消）。
//   `PopupDialog.cs:172` 内容区内边距 `Top = 60, Bottom = 30`（本仓上边距是登记过的偏离，只核下边距 30）；`:240` 按钮之间 `Spacing = (5)`；
//   `DialogButton.cs:28` 悬停 400 ms；`:104-112` 圆角 5、阴影黑 0.05 半径 6；`:255-262` 悬停时文字 ×1.02、字距 1.4。
test('#10 A1：确认框按钮间距 5、框下内边距 30、色块圆角 5 与阴影 0.05/6、悬停 400 ms OutQuint、悬停文字 ×1.02 字距 1.4', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  const s1 = await s1Of(page)
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.waitForTimeout(1000) // 进场缩放（750 ms OutElasticHalf）走完
  const dialog = (await page.getByTestId('confirm-dialog-content').boundingBox())!
  const confirm = (await page.getByTestId('confirm-dialog-confirm').boundingBox())!
  const cancel = (await page.getByTestId('confirm-dialog-cancel').boundingBox())!
  expect(Math.abs(cancel.y - (confirm.y + confirm.height) - 5 * s1), `按钮间距 ${(cancel.y - confirm.y - confirm.height).toFixed(2)} = 5·s1（PopupDialog.cs:240）`).toBeLessThanOrEqual(1)
  // 框有 1 px 细边：取消钮底到框外沿 = 内边距 30 + 边 1。
  const bottomGap = dialog.y + dialog.height - (cancel.y + cancel.height)
  expect(Math.abs(bottomGap - (30 * s1 + 1)), `框下内边距 ${bottomGap.toFixed(2)} = 30·s1 + 1（PopupDialog.cs:172）`).toBeLessThanOrEqual(1)

  const style = (testId: string): Promise<{ radius: number; shadow: string; bgTransition: string; labelTransform: string; labelSpacing: string; labelDuration: string; bgDuration: string }> =>
    page.getByTestId(testId).evaluate((el) => {
      const bg = getComputedStyle(el.querySelector('.dbtn-bg')!)
      const label = getComputedStyle(el.querySelector('.dbtn-label, .progress-label')!)
      return {
        radius: parseFloat(bg.borderTopLeftRadius),
        shadow: bg.boxShadow,
        bgTransition: bg.transitionProperty,
        labelTransform: label.transform,
        labelSpacing: label.letterSpacing,
        labelDuration: label.transitionDuration,
        bgDuration: bg.transitionDuration,
      }
    })
  const idle = await style('confirm-dialog-cancel')
  expect(Math.abs(idle.radius - 5 * s1), `色块圆角 ${idle.radius} = 5·s1（DialogButton.cs:104）`).toBeLessThanOrEqual(0.5)
  // 阴影 `0 0 6·s1 rgba(0,0,0,.05)`：计算样式里颜色在前。
  expect(idle.shadow, '阴影黑 0.05（DialogButton.cs:111）').toMatch(/rgba\(0, 0, 0, 0\.05\)/)
  expect(Math.abs(parseFloat(idle.shadow.replace(/rgba?\([^)]*\)/, '').trim().split(/\s+/)[2]!) - 6 * s1), '阴影半径 6·s1（DialogButton.cs:112）').toBeLessThanOrEqual(0.5)
  expect(idle.bgDuration, '退出是悬停时长的一半 200 ms（DialogButton.cs:267-272）').toBe('0.2s')

  await page.getByTestId('confirm-dialog-cancel').hover()
  await page.waitForTimeout(700)
  const hover = await style('confirm-dialog-cancel')
  expect(hover.bgDuration, '悬停 400 ms（DialogButton.cs:28）').toBe('0.4s')
  expect(hover.labelDuration, '悬停时文字过渡 400 ms').toBe('0.4s')
  const scale = parseFloat(/^matrix\(([-\d.e]+)/.exec(hover.labelTransform)?.[1] ?? 'NaN')
  expect(Math.abs(scale - 1.02), `悬停文字缩放 ${scale} = 1.02（DialogButton.cs:259）`).toBeLessThanOrEqual(0.002)
  expect(Math.abs(parseFloat(hover.labelSpacing) - 1.4 * s1), `悬停字距 ${hover.labelSpacing} = 1.4·s1（DialogButton.cs:258）`).toBeLessThanOrEqual(0.1)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})
