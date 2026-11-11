// 25d：osu! 回放分析叠层（点击标记、逐帧标记、光标轨迹、隐藏游玩光标）端到端。
//
// 运行：node tools/local/e2e.mjs 25d 42156 --gpu --global-timeout <毫秒> tests/25d-replay-analysis.spec.ts
//
// 入口：首页 → 选歌页 → 导入合成 .osz → 播种一条带回放的本地成绩 → 从排行榜打开回放（`tests/helpers/watch27.ts` 的 `openWatch`）→ 展开回放面板里的「分析设置」→ 点开关。
// 读数：钩子 `window.__owOsuReplayAnalysis()`（叠层这一帧交给 Pixi `Graphics` 的画单与 `Graphics` 自己的包围盒，画布像素）、`window.__owOsuCursorLayer()`（光标层，17c）、
// 以及页面截图的真实像素（点击标记的左右半环是不是真的画在对应一侧、折线上的点是不是粉色）。
// 预测值只用官方常数（`ReplayAnalysisOverlay.cs`、`ClickMarker.cs`、`FrameMarker.cs`、`CursorPathContainer.cs`，`pinned-b11b274d`）与测试自己手写的回放帧；画布换算用 `playGeometry`（全仓唯一的换算点）。
// 时刻全靠暂停后经 `__owRequestSeek` 落点，不靠墙钟。
//
// 拔线（由先红后绿满足，红在单测接缝上，见各单测文件头；本文件写在接线之后，端到端这一层没有接线前的红）：
//   - 点击 / 逐帧 / 轨迹各自的画法与存活窗口：`replayAnalysis.test.mts`、`OsuPlayfieldRenderer.replayAnalysis.test.mts`（含 Graphics 包围盒的「杂线」一例）；
//   - 实况里叠层不存在：节点单测「实况：没有挂回放时……」；本文件第 5 条在真实入口再验一次（`Gameplay.svelte` 只在 `isWatching` 时调 `setReplayAnalysis`，这一行接线只有端到端能证明）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { decodePng } from './helpers/pngTools'
import { playGeometry, readCursor, type Play17c } from './helpers/osu17c-fixtures'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, expandWatchPanel, importWatchFixture, openWatch, playState, requestSeekHook, waitCaughtUp, type FrameAction, type WatchFixture } from './helpers/watch27'
import type { OsuReplayAnalysisReading } from '../src/modes/osu/replayAnalysisLayer.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// 官方颜色（`OsuColour.cs:331`、`:387`、`:411`）。
const YELLOW = [0xff, 0xcc, 0x22] as const
const GRAY4 = [0x44, 0x44, 0x44] as const
const PINK2 = [0xeb, 0x47, 0x91] as const

const FIRST_MS = 500
const LAST_MS = 6000
const STEP_MS = 100

/** 回放帧：500–6000 每 100 ms 一帧；2000 左键按下、2100 全松、3000 右键按下、3100 全松。位置是时刻的确定函数（斜着走、上下锯齿），所以每一帧的坐标都能手算。 */
function frameXY(t: number): { x: number; y: number } {
  return { x: 100 + (t - FIRST_MS) / 10, y: (t / STEP_MS) % 2 === 0 ? 150 : 170 }
}

function analysisFrames(): FrameAction[] {
  const out: FrameAction[] = []
  for (let t = FIRST_MS; t <= LAST_MS; t += STEP_MS) {
    const { x, y } = frameXY(t)
    if (t === 2000) out.push({ timeMs: t, action: { kind: 'down', x, y, timeMs: t, action: 'primary' } })
    else if (t === 3000) out.push({ timeMs: t, action: { kind: 'down', x, y, timeMs: t, action: 'secondary' } })
    else if (t === 2100 || t === 3100) out.push({ timeMs: t, action: { kind: 'up', x, y, timeMs: t } })
    else out.push({ timeMs: t, action: { kind: 'move', x, y, timeMs: t } })
  }
  return out
}

/** 物件排到回放帧之后，回放拖到哪里都不会在中途判完整局而跳去结算。 */
function fixture(setId: number, label: string): WatchFixture {
  return { mode: 'osu', setId, label, objectTimes: evenTimes(2000, 1000, 6), audioMs: 9000 }
}

async function openAnalysisWatch(page: Page, setId: number, label: string): Promise<Play17c> {
  await openWatch(page, fixture(setId, label), analysisFrames())
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  return playGeometry(page)
}

const readAnalysis = (page: Page): Promise<OsuReplayAnalysisReading | null> =>
  page.evaluate(() => (window as unknown as { __owOsuReplayAnalysis?: () => unknown }).__owOsuReplayAnalysis?.() ?? null) as Promise<OsuReplayAnalysisReading | null>

async function analysis(page: Page): Promise<OsuReplayAnalysisReading> {
  const r = await readAnalysis(page)
  expect(r, '钩子 __owOsuReplayAnalysis 应存在（观看里叠层已挂上）').not.toBeNull()
  return r!
}

/** 落点并等到叠层按这个时刻画过一帧（前跳要等 playfield 追上，27-3d）。 */
async function seekAndSettle(page: Page, targetMs: number): Promise<void> {
  await requestSeekHook(page, targetMs)
  await waitCaughtUp(page)
  await expect.poll(async () => (await analysis(page)).trackTimeMs, { timeout: 5000 }).toBe(targetMs)
}

/** 把指针停到屏幕左下角（离开游玩区的读点与右缘的面板），等回放面板收起、指针拖尾淡完。 */
async function parkMouse(page: Page): Promise<void> {
  const viewport = page.viewportSize()!
  await page.mouse.move(8, viewport.height - 8)
  await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'false')
  await page.waitForTimeout(700)
}

/** 展开面板，点一个分析开关（真实的鼠标点击），再停好指针。 */
async function setToggle(page: Page, testid: string, on: boolean): Promise<void> {
  await expandWatchPanel(page)
  const box = page.getByTestId(testid)
  if (on) await box.check()
  else await box.uncheck()
  await parkMouse(page)
}

/** 经滑块的 `input` 事件设显示长度（`<input type="range">` 不能 `fill`；走的是组件自己的 `oninput`）。 */
async function setLengthSlider(page: Page, ms: number): Promise<void> {
  await expandWatchPanel(page)
  await page.getByTestId('watch-analysis-length-slider').evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, ms)
  await expect(page.getByTestId('watch-analysis-length-text')).toHaveText(`${ms} ms`)
  await parkMouse(page)
}

type Rgb = readonly [number, number, number]
const near = (p: readonly number[], c: Rgb, tolerance: number): boolean => Math.abs(p[0]! - c[0]) <= tolerance && Math.abs(p[1]! - c[1]) <= tolerance && Math.abs(p[2]! - c[2]) <= tolerance

/** 截一块以舞台坐标 (cx, cy) 为中心、边长 `size` 的区域，回像素读取器（坐标相对区域左上角）。 */
async function shotAround(page: Page, play: Play17c, cx: number, cy: number, size = 40): Promise<{ at: (x: number, y: number) => [number, number, number, number]; half: number; size: number }> {
  const half = Math.floor(size / 2)
  const x0 = Math.round(play.box.left + cx) - half
  const y0 = Math.round(play.box.top + cy) - half
  const png = decodePng(await page.screenshot({ clip: { x: x0, y: y0, width: size, height: size } }))
  return { at: (x, y) => png.getPixel(x, y), half, size }
}

/** 逐帧标记的半环只有 0.8 个 osu 像素宽，抗锯齿后到不了纯黄；改按色相判「偏黄」（红绿都明显高于蓝，灰与粉都不满足）。 */
const yellowish = (p: readonly number[]): boolean => p[0]! - p[2]! > 50 && p[1]! - p[2]! > 40

/** 区域里黄色像素（官方 `Yellow`）在中线左 / 右各有几个（中线两侧各留 `gap` 像素，避开两半环之间的缝；逐帧标记整个只有 ~5 像素宽，半环就在中线两侧 1–3 像素里，所以那里留 0）。 */
function yellowSides(shot: Awaited<ReturnType<typeof shotAround>>, isYellow: (p: readonly number[]) => boolean = (p) => near(p, YELLOW, 24), gap = 3): { left: number; right: number } {
  let left = 0
  let right = 0
  for (let y = 0; y < shot.size; y++) {
    for (let x = 0; x < shot.size; x++) {
      if (!isYellow(shot.at(x, y))) continue
      if (x < shot.half - gap) left += 1
      else if (x > shot.half + gap) right += 1
    }
  }
  return { left, right }
}

/** 以 (cx, cy) 为中心的窗口里离 `colour` 最近的像素的色差（三通道最大差）；线只有两三个像素宽，抗锯齿后正中心那个像素不一定是满覆盖。 */
function closestInWindow(shot: Awaited<ReturnType<typeof shotAround>>, colour: Rgb, radius: number): number {
  let best = 255
  for (let y = shot.half - radius; y <= shot.half + radius; y++) {
    for (let x = shot.half - radius; x <= shot.half + radius; x++) {
      const p = shot.at(x, y)
      best = Math.min(best, Math.max(Math.abs(p[0] - colour[0]), Math.abs(p[1] - colour[1]), Math.abs(p[2] - colour[2])))
    }
  }
  return best
}

function expectXY(actual: { x: number; y: number }, expected: { x: number; y: number }, label: string): void {
  expect(Math.abs(actual.x - expected.x), `${label} x：${actual.x} 对 ${expected.x}`).toBeLessThan(0.01)
  expect(Math.abs(actual.y - expected.y), `${label} y：${actual.y} 对 ${expected.y}`).toBeLessThan(0.01)
}

test('1 分析设置默认全关；点击标记：位置等于那一帧的光标坐标，左右键在像素上可区分；到点即消失', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const play = await openAnalysisWatch(page, 625001, '25d clicks')

  // 默认：回放面板里有「分析设置」一组，四个开关都没勾、显示长度 800；叠层挂着但什么都没画，也没折叠整份回放（故事 275）。
  await expandWatchPanel(page)
  await expect(page.getByTestId('watch-analysis-group')).toBeVisible()
  for (const id of ['watch-analysis-click-markers', 'watch-analysis-frame-markers', 'watch-analysis-cursor-path', 'watch-analysis-hide-cursor']) {
    await expect(page.getByTestId(id)).not.toBeChecked()
  }
  await expect(page.getByTestId('watch-analysis-length-slider')).toHaveValue('800')
  await expect(page.getByTestId('watch-analysis-length-text')).toHaveText('800 ms')
  await parkMouse(page)
  await seekAndSettle(page, 2000)
  const idle = await analysis(page)
  expect(idle.trackBuilt).toBe(false)
  expect([idle.clicks.visible, idle.frames.visible, idle.path.visible]).toEqual([false, false, false])

  // 打开点击标记。2000 ms：左键刚按下，标记在第 2000 ms 那一帧的坐标 (250, 150)。
  await setToggle(page, 'watch-analysis-click-markers', true)
  await seekAndSettle(page, 2000)
  const left = await analysis(page)
  expect(left.clicks.visible).toBe(true)
  expect([left.frames.visible, left.path.visible], '只开了点击标记').toEqual([false, false])
  expect(left.clicks.markers).toHaveLength(1)
  expect(left.clicks.markers[0]!.button).toBe('left')
  expect(left.clicks.markers[0]!.timeMs).toBe(2000)
  const at2000 = frameXY(2000)
  expectXY(left.clicks.markers[0]!, play.toCanvas(at2000.x, at2000.y), '左键点击标记')
  // 与光标层是两条独立的数据路径：光标精灵这一刻画在回放帧的光标位置，点击标记必须与它重合。
  const cursor = (await readCursor(page)).cursor
  expect(cursor.visible).toBe(true)
  expectXY(left.clicks.markers[0]!, { x: cursor.x, y: cursor.y }, '点击标记与光标精灵')
  expect(left.clicks.markers[0]!.diameterPx).toBeCloseTo(16 * play.scale, 6)

  // 像素：左键点击只画左半环（黄），右半一点黄都没有。
  const leftShot = await shotAround(page, play, left.clicks.markers[0]!.x, left.clicks.markers[0]!.y)
  const leftYellow = yellowSides(leftShot)
  expect(leftYellow.left, `左键点击：左半环的黄色像素数 ${leftYellow.left}`).toBeGreaterThan(8)
  expect(leftYellow.right, `左键点击：右半没有黄色，实际 ${leftYellow.right}`).toBe(0)

  // 3000 ms：右键按下（显示长度 800，左键点击 2000 + 800 = 2800 早已消失），标记只有右键、在 (350, 150)，黄色在右半。
  await seekAndSettle(page, 3000)
  const right = await analysis(page)
  expect(right.clicks.markers.map((m) => m.button)).toEqual(['right'])
  const at3000 = frameXY(3000)
  expectXY(right.clicks.markers[0]!, play.toCanvas(at3000.x, at3000.y), '右键点击标记')
  const rightYellow = yellowSides(await shotAround(page, play, right.clicks.markers[0]!.x, right.clicks.markers[0]!.y))
  expect(rightYellow.right, `右键点击：右半环的黄色像素数 ${rightYellow.right}`).toBeGreaterThan(8)
  expect(rightYellow.left, `右键点击：左半没有黄色，实际 ${rightYellow.left}`).toBe(0)

  // 存活是半开区间：左键点击 2000 + 800 = 2800，2799 还在，2800 就没了（`LifetimeStart ≤ 现在 < LifetimeEnd`）。
  await seekAndSettle(page, 2799)
  expect((await analysis(page)).clicks.markers.map((m) => m.timeMs)).toEqual([2000])
  await seekAndSettle(page, 2800)
  expect((await analysis(page)).clicks.markers).toHaveLength(0)

  // 关掉：标记层不再显示。
  await setToggle(page, 'watch-analysis-click-markers', false)
  await seekAndSettle(page, 2000)
  expect((await analysis(page)).clicks.visible).toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('2 逐帧标记：每一帧一个采样点，按住的帧画深灰圆加对应半环，没按的画粉色小圆', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const play = await openAnalysisWatch(page, 625002, '25d frames')
  await setToggle(page, 'watch-analysis-frame-markers', true)

  // 4000 ms、显示长度 800：(3200, 4000] 里每 100 ms 一帧，3300…4000 共 8 帧，都没有键按着；位置逐个等于手算的坐标。
  await seekAndSettle(page, 4000)
  const r = await analysis(page)
  expect(r.frames.visible).toBe(true)
  expect([r.clicks.visible, r.path.visible], '只开了逐帧标记').toEqual([false, false])
  expect(r.frames.markers.map((m) => m.timeMs)).toEqual([3300, 3400, 3500, 3600, 3700, 3800, 3900, 4000])
  r.frames.markers.forEach((m) => {
    const p = frameXY(m.timeMs)
    expectXY(m, play.toCanvas(p.x, p.y), `第 ${m.timeMs} ms 的采样点`)
    expect([m.left, m.right]).toEqual([false, false])
    expect(m.discRadiusPx).toBeCloseTo(1.25 * play.scale, 6)
  })
  // 像素：空闲的采样点是粉色（官方 `Pink2`）实心小圆，圆心那个像素就是粉的。
  const idleMarker = r.frames.markers[3]!
  const idleShot = await shotAround(page, play, idleMarker.x, idleMarker.y, 20)
  expect(near(idleShot.at(idleShot.half, idleShot.half), PINK2, 40), `采样点圆心像素 ${idleShot.at(idleShot.half, idleShot.half)}`).toBe(true)

  // 2000 ms：左键按下的那一帧，圆变深灰（官方 `Gray4`）、画左半环；右键按下（3000）的那一帧画右半环。
  await seekAndSettle(page, 2000)
  const held = await analysis(page)
  const last = held.frames.markers[held.frames.markers.length - 1]!
  expect(last.timeMs).toBe(2000)
  expect([last.left, last.right]).toEqual([true, false])
  expect(last.discRadiusPx).toBeCloseTo(2 * play.scale, 6)
  const heldShot = await shotAround(page, play, last.x, last.y, 24)
  expect(near(heldShot.at(heldShot.half, heldShot.half), GRAY4, 24), `按住的采样点圆心像素 ${heldShot.at(heldShot.half, heldShot.half)}`).toBe(true)
  const heldYellow = yellowSides(heldShot, yellowish, 0)
  expect(heldYellow.left, '左键按住：左半环有黄色').toBeGreaterThan(0)
  expect(heldYellow.right, '左键按住：右半没有黄色').toBe(0)

  await seekAndSettle(page, 3000)
  const rightHeld = (await analysis(page)).frames.markers.at(-1)!
  expect([rightHeld.timeMs, rightHeld.left, rightHeld.right]).toEqual([3000, false, true])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('3 光标轨迹：折线顶点是存活帧的坐标，线上的点是粉色；显示长度 200 / 800 / 2000 三档改变折线长度', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const play = await openAnalysisWatch(page, 625003, '25d path')
  await setToggle(page, 'watch-analysis-cursor-path', true)
  await seekAndSettle(page, 4000)

  // 800（默认）：(3200, 4000] 8 个顶点。
  const r800 = await analysis(page)
  expect(r800.path.visible).toBe(true)
  expect([r800.clicks.visible, r800.frames.visible], '只开了光标轨迹').toEqual([false, false])
  expect(r800.path.vertices.map((v) => v.timeMs)).toEqual([3300, 3400, 3500, 3600, 3700, 3800, 3900, 4000])
  r800.path.vertices.forEach((v) => {
    const p = frameXY(v.timeMs)
    expectXY(v, play.toCanvas(p.x, p.y), `第 ${v.timeMs} ms 的顶点`)
  })
  expect(r800.path.segments).toBe(7)
  expect(r800.path.lineWidthPx).toBeCloseTo(2 * play.scale, 6)
  // Pixi 按绘制指令算出来的包围盒 = 顶点范围向外各扩半个线宽（线宽 2 osu 像素，即官方 `PathRadius 1`）。
  const xs = r800.path.vertices.map((v) => v.x)
  const ys = r800.path.vertices.map((v) => v.y)
  const half = r800.path.lineWidthPx / 2
  const b = r800.path.boundsPx!
  expect(Math.abs(b.minX - (Math.min(...xs) - half))).toBeLessThan(0.6)
  expect(Math.abs(b.maxX - (Math.max(...xs) + half))).toBeLessThan(0.6)
  expect(Math.abs(b.minY - (Math.min(...ys) - half))).toBeLessThan(0.6)
  expect(Math.abs(b.maxY - (Math.max(...ys) + half))).toBeLessThan(0.6)
  // 像素：相邻两个顶点的中点在折线中线上，是粉色（官方 `Pink2`）。
  const mid = { x: (r800.path.vertices[2]!.x + r800.path.vertices[3]!.x) / 2, y: (r800.path.vertices[2]!.y + r800.path.vertices[3]!.y) / 2 }
  const midShot = await shotAround(page, play, mid.x, mid.y, 20)
  expect(closestInWindow(midShot, PINK2, 2), `折线中点附近最接近粉色的像素色差`).toBeLessThanOrEqual(30)

  // 三档：同一个时刻 4000，(3800, 4000] 2 个顶点；(3200, 4000] 8 个；(2000, 4000] 20 个（每 100 ms 一帧）。
  const counts: Record<number, number> = {}
  for (const ms of [200, 2000, 800]) {
    await setLengthSlider(page, ms)
    await expect.poll(async () => (await analysis(page)).displayLengthMs).toBe(ms)
    counts[ms] = (await analysis(page)).path.vertices.length
  }
  expect(counts).toEqual({ 200: 2, 800: 8, 2000: 20 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('4 隐藏游玩光标：光标本体消失、轨迹还在；这个开关只对回放生效，回到实况光标照常', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const play = await openAnalysisWatch(page, 625004, '25d hide')

  // 600 ms（第一个物件还没出现）：光标在回放帧的位置，周围亮像素很多（外环、内环、中心点、光晕）。
  await seekAndSettle(page, 600)
  const before = await readCursor(page)
  expect(before.cursor.rootAlpha).toBe(1)
  const countBright = async (): Promise<number> => {
    const shot = await shotAround(page, play, before.cursor.x, before.cursor.y, 60)
    let n = 0
    for (let y = 0; y < shot.size; y++) for (let x = 0; x < shot.size; x++) if (shot.at(x, y)[0] + shot.at(x, y)[1] + shot.at(x, y)[2] > 200) n += 1
    return n
  }
  await parkMouse(page)
  const shown = await countBright()
  expect(shown, `光标周围的亮像素 ${shown}`).toBeGreaterThan(30)

  await setToggle(page, 'watch-analysis-hide-cursor', true)
  await seekAndSettle(page, 600)
  expect((await readCursor(page)).cursor.rootAlpha).toBe(0)
  const hidden = await countBright()
  expect(hidden, `隐藏之后光标周围的亮像素 ${hidden}`).toBe(0)

  // 同时打开光标轨迹：光标本体仍然不画，折线照常画（粉色的点在）。
  await setToggle(page, 'watch-analysis-cursor-path', true)
  await seekAndSettle(page, 1500)
  const r = await analysis(page)
  expect(r.path.visible).toBe(true)
  expect(r.path.vertices.length).toBeGreaterThan(2)
  expect((await readCursor(page)).cursor.rootAlpha).toBe(0)
  const v1 = r.path.vertices[r.path.vertices.length - 3]!
  const v2 = r.path.vertices[r.path.vertices.length - 2]!
  const midShot = await shotAround(page, play, (v1.x + v2.x) / 2, (v1.y + v2.y) / 2, 20)
  expect(closestInWindow(midShot, PINK2, 2), `隐藏光标后折线中点附近最接近粉色的像素色差`).toBeLessThanOrEqual(30)

  // 回实况：开关存在设置里，但实况里没有叠层、不隐藏光标；回放面板、钩子都不存在（故事 275）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay')).toHaveCount(0)
  await expect(page.getByTestId('watch-analysis-group')).toHaveCount(0)
  expect(await readAnalysis(page), '实况里没有叠层钩子').toBeNull()
  expect((await readCursor(page)).cursor.rootAlpha, '实况里「隐藏游玩光标」不生效').toBe(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('5 实况：没有回放面板、没有分析设置，叠层钩子也不存在', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, fixture(625005, '25d live'))
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-controls')).toHaveCount(0)
  await expect(page.getByTestId('watch-analysis-group')).toHaveCount(0)
  expect(await readAnalysis(page), '实况里没有叠层钩子').toBeNull()
  expect((await readCursor(page)).cursor.rootAlpha).toBe(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
