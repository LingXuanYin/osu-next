// 132：点唱机浮层的进度条与播放列表开关（官方 `NowPlayingOverlay.cs`，pinned-b11b274d）。
//
// 进度条（`:205-214`、`:227-248`、`:321-349`、`:525-545`；`ProgressBar.cs`；osu-framework `SliderBar.cs`）：
//   - 高 5、指针停上去长到 10（`ResizeHeightTo` 500 ms OutQuint）；黄色填充 = 当前位置 / 总长；
//   - 点击 = seek 到点击处；拖动期间读数跟着指针（`Seeking`，官方 `Update()` 此时不覆盖），松手提交，之后读数回到跟着轨道走；
//   - 竖向位移比横向大的按下不是拖动（`SliderBar.OnDragStart`），不 seek；
//   - 键盘左右键各挪 总长 / 20，只在指针停在条上或条有焦点时生效（`HandleNonPositionalInput => IsHovered`）。
// 播放列表（`:195-202`、`:250-271`；`PlaylistOverlay.cs`；`PlaylistItem.cs`）：默认收着；列表钮开合，展开 = 高度 0 → 终值 600 ms OutQuint + 透明 0 → 1 600 ms OutQuint，
//   收起 = 高度 → 0 600 ms OutQuint + 透明 1 → 0 600 ms 线性；开着时列表钮变黄；行高 20，文字 = 标题 + 艺术家，当前曲目那行变黄；点行换曲。
// 锁住时收起列表、禁用列表钮：`38g-jukebox-lock-during-play.spec.ts`（那边的前置里列表开着，锁定后要看到它收起）。
//
// 动效逐帧采样（`helpers/motion118.ts`）；读数写进 `OW_ARTIFACT_DIR/118/`（远端门禁拉回）。
import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installJukeboxAudioProbe, readJukeboxAudioProbe } from './helpers/jukeboxLoadWindow'
import { closeJukeboxPopover, importSets, isSounding, openJukeboxPopover, rowOf, type TestSet } from './helpers/jukeboxFlow'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'
import { fitCurve, frameStats, pageNow, saveReading, startSampler, stopSampler, values, type Sample } from './helpers/motion118'
import { linearEase, outQuint } from '../src/design/officialEasing.ts'

test.setTimeout(150_000)

const SET_A: TestSet = { setId: 913201, title: '132 甲', audioSeconds: 40, lastObjectMs: 30_000 }
const SET_B: TestSet = { setId: 913202, title: '132 乙', audioSeconds: 50, lastObjectMs: 30_000 }

const YELLOW = 'rgb(255, 204, 34)' // 官方 `OsuColour.Yellow` #ffcc22（`OsuColour.cs:331`）

async function s1Of(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1')))
}

/** 导入两首、选中甲、点唱机浮层打开并等它稳定在播。 */
async function openPlayingPopover(page: Page): Promise<Locator> {
  await page.addInitScript(installJukeboxAudioProbe)
  await gotoSongSelect(page)
  const rows = await importSets(page, [SET_A, SET_B])
  await rowOf(rows, SET_A).click()
  const popover = await openJukeboxPopover(page)
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_A.title)
  await expect.poll(async () => (await readJukeboxAudioProbe(page)).filter(isSounding).length, { message: '前置：甲稳定在播', timeout: 15_000 }).toBe(1)
  // 弹出动画走完（500 ms 的位移 / 缩放），再取位置。
  await page.waitForTimeout(800)
  return popover
}

/** 正在出声那个元素的位置（秒）。 */
async function trackSeconds(page: Page): Promise<number> {
  const playing = (await readJukeboxAudioProbe(page)).filter(isSounding)
  expect(playing, '恰好一个元素在响').toHaveLength(1)
  return playing[0]!.currentTime
}

/** 进度条显示的比例：填充的包围盒宽 / 条的包围盒宽。 */
async function shownRatio(popover: Locator): Promise<number> {
  const fill = (await popover.getByTestId('jukebox-progress-fill').boundingBox())!
  const bar = (await popover.getByTestId('jukebox-progress').boundingBox())!
  return fill.width / bar.width
}

async function barBox(popover: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  return (await popover.getByTestId('jukebox-progress').boundingBox())!
}

/** 条上某个比例处的屏幕坐标，纵向落在条的正中。 */
async function barPoint(popover: Locator, ratio: number): Promise<{ x: number; y: number }> {
  const b = await barBox(popover)
  return { x: b.x + b.width * ratio, y: b.y + b.height / 2 }
}

// ---------------------------------------------------------------------------------------------
// 进度条
// ---------------------------------------------------------------------------------------------

test('132 进度条：贴在播放器底边、高 5·s1，填充跟着播放位置走；指针停上去长到 10·s1（500 ms OutQuint），移开收回 5·s1', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const s1 = await s1Of(page)
  const bar = await barBox(popover)
  const player = (await popover.locator('.np-player').boundingBox())!
  expect(Math.abs(bar.height - 5 * s1), `条高 ${bar.height.toFixed(2)} = 5·s1（NowPlayingOverlay.cs:209 progress_height / 2）`).toBeLessThanOrEqual(1)
  expect(Math.abs(bar.y + bar.height - (player.y + player.height)), '条贴在播放器底边（Anchor / Origin BottomCentre，:207-208）').toBeLessThanOrEqual(2.5)
  expect(bar.width, '条横贯播放器（RelativeSizeAxes X）').toBeGreaterThanOrEqual(player.width - 3)

  // 填充 = 播放位置 / 总长。
  const len = 40
  const r1 = await shownRatio(popover)
  const t1 = await trackSeconds(page)
  expect(Math.abs(r1 - t1 / len), `填充 ${r1.toFixed(3)} ≈ 位置 ${t1.toFixed(2)} / ${len}`).toBeLessThanOrEqual(0.02)
  await page.waitForTimeout(1500)
  const r2 = await shownRatio(popover)
  expect(r2 - r1, '1.5 s 后填充前进了（约 3.75%）').toBeGreaterThan(0.02)
  await expect(popover.getByTestId('jukebox-progress')).toHaveAttribute('aria-valuemax', '40')

  // 悬停长高：5 → 10，500 ms OutQuint（`:536`）；移开 10 → 5（`:542`）。
  await page.mouse.move(2, 2)
  await startSampler(page, { bar: '[data-testid="jukebox-progress"]' })
  const point = await barPoint(popover, 0.5)
  const enterAt = await pageNow(page)
  await page.mouse.move(point.x, point.y)
  await page.waitForTimeout(900)
  const leaveAt = await pageNow(page)
  await page.mouse.move(2, 2)
  await page.waitForTimeout(900)
  const r = await stopSampler(page)
  const bars = r.series.bar!
  const grow = fitCurve(
    values(bars.filter((s) => s.t >= enterAt && s.t < leaveAt), (s) => s.height),
    { startAt: enterAt, durationMs: 500, from: 5 * s1, to: 10 * s1, easing: outQuint },
  )
  const shrink = fitCurve(
    values(bars.filter((s) => s.t >= leaveAt), (s) => s.height),
    { startAt: leaveAt, durationMs: 500, from: 10 * s1, to: 5 * s1, easing: outQuint },
  )
  await saveReading(testInfo, '132-progress-hover', { s1, grow, shrink, stats: frameStats(r.frames) })
  expect(grow.maxError, `悬停长高：最大误差 ${grow.maxError}，起点偏移 ${grow.startOffsetMs} ms`).toBeLessThanOrEqual(0.06)
  expect(grow.samplesInWindow, '悬停长高：区间里的采样数').toBeGreaterThanOrEqual(2)
  expect(shrink.maxError, `移开收回：最大误差 ${shrink.maxError}，起点偏移 ${shrink.startOffsetMs} ms`).toBeLessThanOrEqual(0.06)
  expect(errors).toEqual([])
})

test('132 进度条：点一下 seek 到点击处（播放位置与填充都落在那里），点之后照常往前走', async ({ page }) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const p = await barPoint(popover, 0.5)
  await page.mouse.click(p.x, p.y)
  const t = await trackSeconds(page)
  expect(t, `点在 50% 处，位置 ${t.toFixed(2)} s 应该在 20 s 附近`).toBeGreaterThan(19.5)
  expect(t).toBeLessThan(21.5)
  await expect.poll(() => shownRatio(popover), { message: '填充落在 50% 附近' }).toBeGreaterThan(0.48)
  expect(await shownRatio(popover)).toBeLessThan(0.55)
  await expect(popover.getByTestId('jukebox-progress')).toHaveAttribute('aria-valuenow', /^(19|20|21)$/)
  // 提交之后读数回到跟着轨道走：再过 1.2 s 填充比点击时又前进了。
  const before = await shownRatio(popover)
  await page.waitForTimeout(1200)
  expect(await shownRatio(popover), '点击提交后填充继续前进').toBeGreaterThan(before + 0.015)
  expect(errors).toEqual([])
})

test('132 进度条：拖动期间读数跟着指针（不被轨道覆盖），松手提交后回到跟着轨道走', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const start = await barPoint(popover, 0.2)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  const mid = await barPoint(popover, 0.45)
  await page.mouse.move(mid.x, mid.y, { steps: 6 })
  const end = await barPoint(popover, 0.7)
  await page.mouse.move(end.x, end.y, { steps: 6 })
  // 停住不动：轨道照常往前走（半秒 +1.25%），读数要一直停在指针处，不被轨道覆盖。
  await page.waitForTimeout(300)
  const held1 = await shownRatio(popover)
  const track1 = (await trackSeconds(page)) / 40
  await page.waitForTimeout(600)
  const held2 = await shownRatio(popover)
  const track2 = (await trackSeconds(page)) / 40
  await saveReading(testInfo, '132-progress-drag', { held1, held2, track1, track2 })
  expect(Math.abs(held1 - 0.7), `拖动中读数 ${held1.toFixed(3)} 停在指针（70%）`).toBeLessThanOrEqual(0.008)
  expect(Math.abs(held2 - held1), `停住 0.6 s 读数不动（${held1.toFixed(4)} → ${held2.toFixed(4)}）`).toBeLessThanOrEqual(0.002)
  expect(track2 - track1, `同一段时间轨道在前进（${track1.toFixed(4)} → ${track2.toFixed(4)}）：读数不动不是因为轨道停了`).toBeGreaterThan(0.008)
  await page.mouse.up()
  // 提交：读数回到跟着轨道，比指针处前进。
  await expect.poll(async () => (await shownRatio(popover)) - (await trackSeconds(page)) / 40, { message: '松手后读数重新咬住轨道', timeout: 3000 }).toBeLessThan(0.01)
  const after = await shownRatio(popover)
  expect(after, '松手后的读数落在 70% 之后不远（轨道从那里继续走）').toBeGreaterThan(0.7)
  expect(after).toBeLessThan(0.8)
  expect(errors).toEqual([])
})

test('132 进度条：竖向位移比横向大的按下不是拖动，不 seek（SliderBar.OnDragStart）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const before = await trackSeconds(page)
  const start = await barPoint(popover, 0.6)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 3, start.y - 40, { steps: 5 })
  await page.mouse.move(start.x + 80, start.y - 45, { steps: 5 }) // 判定放弃之后再横向拖也不算
  await page.mouse.up()
  await page.waitForTimeout(200)
  const after = await trackSeconds(page)
  expect(after, `没有 seek：位置 ${before.toFixed(2)} → ${after.toFixed(2)} s（60% 处是 24 s）`).toBeLessThan(before + 3)
  expect(await shownRatio(popover)).toBeLessThan(0.3)
  expect(errors).toEqual([])
})

test('132 进度条：指针停在条上时左右键各挪 总长 / 20（40 s → 2 s）；指针不在条上、条也没有焦点时不响应', async ({ page }) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  // 指针不在条上、条没有焦点：右键不 seek（位置只按播放前进）。
  await page.mouse.move(2, 2)
  const t0 = await trackSeconds(page)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(150)
  const t1 = await trackSeconds(page)
  expect(t1 - t0, `没有悬停也没有焦点：右键不动位置（${t0.toFixed(2)} → ${t1.toFixed(2)}）`).toBeLessThan(1)

  const p = await barPoint(popover, 0.5)
  await page.mouse.move(p.x, p.y)
  await page.waitForTimeout(100)
  const a = await trackSeconds(page)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(150)
  const b = await trackSeconds(page)
  expect(b - a, `悬停时右键 +2 s（${a.toFixed(2)} → ${b.toFixed(2)}）`).toBeGreaterThan(1.7)
  expect(b - a).toBeLessThan(2.6)
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(150)
  const c = await trackSeconds(page)
  expect(b - c, `悬停时左键 −2 s（${b.toFixed(2)} → ${c.toFixed(2)}）`).toBeGreaterThan(1.5)
  expect(b - c).toBeLessThan(2.6)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 播放列表
// ---------------------------------------------------------------------------------------------

test('132 播放列表：默认收着；列表钮展开（高 0 → 终值 600 ms OutQuint，透明 0 → 1 600 ms OutQuint），再点收起（高 → 0 600 ms OutQuint，透明 1 → 0 600 ms 线性），走完才撤', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const s1 = await s1Of(page)
  await expect(popover.getByTestId('jukebox-playlist'), '默认收着（官方列表钮才展开，NowPlayingOverlay.cs:250-271）').toHaveCount(0)
  const toggle = popover.getByTestId('jukebox-playlist-toggle')
  await expect(toggle).toBeEnabled()
  const normalColour = await toggle.evaluate((el) => getComputedStyle(el).color)
  expect(normalColour).not.toBe(YELLOW)

  await page.mouse.move(2, 2)
  await startSampler(page, { list: '[data-testid="jukebox-playlist"]' })
  await toggle.click()
  await expect(popover.getByTestId('jukebox-playlist')).toHaveAttribute('data-open', 'true')
  await page.waitForTimeout(1000)
  const finalBox = (await popover.getByTestId('jukebox-playlist').boundingBox())!
  const viewport = page.viewportSize()!
  const expectedH = Math.min(viewport.height - 200 * s1, 510 * s1) // min(父高 − 30 − 130, 510)，再扣一个工具栏高 40（本仓的一处小偏离，见报告）
  expect(Math.abs(finalBox.height - expectedH), `列表终高 ${finalBox.height.toFixed(1)} ≈ ${expectedH.toFixed(1)}`).toBeLessThanOrEqual(2)
  const player = (await popover.locator('.np-player').boundingBox())!
  expect(Math.abs(finalBox.y - (player.y + player.height + 10 * s1)), '列表在播放器下 10（`playlistContainer.Y = player_height + margin`，:217-221）').toBeLessThanOrEqual(2.5)
  expect(Math.abs(finalBox.width - 400 * s1), '与播放器等宽').toBeLessThanOrEqual(2.5)
  await expect(toggle, '开着时列表钮变黄（:261）').toHaveCSS('color', YELLOW)
  const clickOpen = await pageNow(page)
  void clickOpen

  await page.mouse.move(2, 2)
  const closeAt = await pageNow(page)
  await toggle.click()
  await expect(popover.getByTestId('jukebox-playlist')).toHaveCount(0, { timeout: 3000 })
  const r = await stopSampler(page)
  const list = r.series.list!
  const clicks = r.events.filter((e) => e.type === 'click')
  expect(clicks.length, '采样里录到两次点击（开、关）').toBeGreaterThanOrEqual(2)
  const openClick = clicks[0]!.t
  const closeClick = clicks[1]!.t
  void closeAt
  const between = (from: number, to: number): Sample[] => list.filter((s) => s.t >= from && s.t < to)
  const hIn = fitCurve(values(between(openClick, closeClick), (s) => s.height), { startAt: openClick, durationMs: 600, from: 0, to: finalBox.height, easing: outQuint })
  const oIn = fitCurve(values(between(openClick, closeClick), (s) => s.opacity), { startAt: openClick, durationMs: 600, from: 0, to: 1, easing: outQuint })
  const hOut = fitCurve(values(between(closeClick, Infinity), (s) => s.height), { startAt: closeClick, durationMs: 600, from: finalBox.height, to: 0, easing: outQuint })
  const oOut = fitCurve(values(between(closeClick, Infinity), (s) => s.opacity), { startAt: closeClick, durationMs: 600, from: 1, to: 0, easing: linearEase })
  const removedAt = (list.filter((s) => s.t >= closeClick).find((s) => !s.present)?.t ?? NaN) - closeClick
  await saveReading(testInfo, '132-playlist-motion', { s1, finalHeight: finalBox.height, hIn, oIn, hOut, oOut, removedAt, stats: frameStats(r.frames) })
  for (const [what, fit] of [
    ['展开高度 600 OutQuint（PlaylistOverlay.cs:117-121）', hIn],
    ['展开透明 600 OutQuint', oIn],
    ['收起高度 600 OutQuint（:123-127）', hOut],
    ['收起透明 600 线性（FadeOut 缺省缓动）', oOut],
  ] as const) {
    expect(fit.startOffsetMs, `${what}：起点偏移 ${fit.startOffsetMs} ms`).toBeGreaterThanOrEqual(-20)
    expect(fit.startOffsetMs, `${what}：起点偏移 ${fit.startOffsetMs} ms（容差 ${fit.allowedLateMs}）`).toBeLessThanOrEqual(fit.allowedLateMs)
    expect(fit.samplesInWindow, `${what}：区间采样数`).toBeGreaterThanOrEqual(2)
    expect(fit.maxError, `${what}：最大误差 ${fit.maxError}`).toBeLessThanOrEqual(0.06)
  }
  expect(removedAt, `收起后 ${removedAt.toFixed(0)} ms 才撤（动画走完）`).toBeGreaterThanOrEqual(560)
  await expect(toggle, '收起后列表钮回到常态色').not.toHaveCSS('color', YELLOW)
  expect(errors).toEqual([])
})

test('132 播放列表：行高 20·s1、文字 = 标题 + 艺术家；当前曲目那行黄、其余白；点另一行换曲；浮层收起再弹出，列表还开着', async ({ page }) => {
  const errors = collectPageErrors(page)
  const popover = await openPlayingPopover(page)
  const s1 = await s1Of(page)
  await openJukeboxPlaylist(popover)
  const items = popover.getByTestId('jukebox-queue-item')
  await expect(items).toHaveCount(2)
  const first = (await items.first().boundingBox())!
  expect(Math.abs(first.height - 20 * s1), `行高 ${first.height.toFixed(1)} = 20·s1（PlaylistItem.cs:36）`).toBeLessThanOrEqual(1)
  const titles = await popover.getByTestId('jukebox-queue-item-title').allTextContents()
  expect([...titles].sort(), '队列里就这两首（顺序按库）').toEqual([SET_A.title, SET_B.title].sort())
  await expect(items.first().locator('.queue-artist'), '艺术家跟在标题后面').toHaveText('05b-agent')

  const current = popover.locator('[data-testid="jukebox-queue-item"].is-current')
  await expect(current).toHaveCount(1)
  await expect(current, '当前曲目那行文字变黄（PlaylistItem.cs:90）').toHaveCSS('color', YELLOW)
  await expect(current).toContainText(SET_A.title)
  const other = items.filter({ hasText: SET_B.title })
  await expect(other).toHaveCSS('color', 'rgb(255, 255, 255)')

  // 点另一行：点唱机换到它，选中黄移过去。
  await other.click()
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(SET_B.title)
  await expect(popover.locator('[data-testid="jukebox-queue-item"].is-current')).toContainText(SET_B.title)
  await expect(items.filter({ hasText: SET_A.title })).toHaveCSS('color', 'rgb(255, 255, 255)')

  // 浮层收起再弹出：列表是浮层的子件，留着开着的状态（官方 `PlaylistOverlay` 不随浮层收起而收）。
  await closeJukeboxPopover(page)
  const reopened = await openJukeboxPopover(page)
  await expect(reopened.getByTestId('jukebox-playlist')).toHaveAttribute('data-open', 'true')
  await expect(reopened.getByTestId('jukebox-queue-item')).toHaveCount(2)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 视觉取证（日常回归跳过）：设了 OW_132_SHOT_DIR 才跑。DPR 2，三个视口各截一组：条悬停（元件级）、列表开着（右上角一列）。
// ---------------------------------------------------------------------------------------------
test.describe('132 视觉取证', () => {
  test.use({ deviceScaleFactor: 2 })
  test.skip(!process.env.OW_132_SHOT_DIR, '没设 OW_132_SHOT_DIR')
  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [800, 600],
  ] as const) {
    test(`截图 ${w}x${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h })
      const popover = await openPlayingPopover(page)
      const dir = process.env.OW_132_SHOT_DIR!
      await page.waitForTimeout(8000) // 导入完成的通知卡盖在浮层标题上，等它自己收走
      const p = await barPoint(popover, 0.4)
      await page.mouse.click(p.x, p.y)
      await page.mouse.move(p.x + 30, p.y)
      await page.waitForTimeout(900)
      await popover.screenshot({ path: `${dir}/popover-bar-hover-${w}x${h}.png` })
      await openJukeboxPlaylist(popover)
      await page.mouse.move(2, 2)
      await page.waitForTimeout(400)
      const s1 = await s1Of(page)
      const colW = Math.round(430 * s1)
      await page.screenshot({ path: `${dir}/popover-playlist-${w}x${h}.png`, clip: { x: w - colW, y: 0, width: colW, height: h } })
    })
  }
})
