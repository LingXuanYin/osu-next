// #159 第 4 节：osu!taiko 竖屏纵向轨道 + 底部触屏鼓区（官方 `DrumTouchInputArea.cs`，`latest-20261126`）。
//
// 390×844 竖屏移动仿真（hasTouch、isMobile），触摸一律走 CDP `Input.dispatchTouchEvent`（多指同一个 touchStart 里按下）。
// 谱面：仓里的合成 taiko 演示谱（`src/testing/demoBeatmaps.ts`），只把 10000 ms（中心）、13000 ms（边）两个音符改成大音符（hitsound 4 / 6），
// 用来证明「两根手指同时按下都进了判定」：大音符的第二击要另一只手的同类动作在 30 ms 内按下才是 LargeBonus。
// 断言读的是产品自己的读数：`__owTaikoTrack()`（场景图里判定圈与音符的真实屏幕位置）、`__owGameplayRuleset().objectStates`（判定结果），
// 以及鼓区层的 DOM（`data-visible`、`data-pressed`）。
// 触摸档案：不用测试开关 `__owForceTaikoTouchDrum`，鼓区走产品自己的挂载路径（设备档案是触屏、真人游玩 → 游玩屏 `setTouchLayout(true)`，同 159c 的 mania 触屏层）；
// 仿真给出的指针信号记在用例注解里（见 `annotateDeviceProfile`），鼓区没挂上时先看这一条。轨道方向只看设置（缺省「自动」）与屏幕方向。

import { expect, type CDPSession, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { collectPageErrors } from './helpers/pageErrors'
import { demoOsuText, demoWavBytes } from '../src/testing/demoBeatmaps.ts'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })

const HIT_RESULT = { Miss: 1, LargeBonus: 12 } as const
/** 页内等到「音符时刻 − 这么多毫秒」才回到 Node 派发触摸：两次 CDP 往返约 10–40 ms，按下落在 Ok 窗（OD4 ±88 ms）之内。 */
const TOUCH_LEAD_MS = 30
/** 触摸打的音符：间隔 1 s（不打中间那些），每次派发之后有足够的余量等下一个；含两个大音符（10000 中心、13000 边）。
 *  从 8000 开始：进游玩之后先读几次布局，前几个音符时刻已经过去了。 */
const DRIVEN_TIMES: readonly number[] = [8000, 9000, 10000, 11000, 12000, 13000]

/** 演示谱的 taiko 版，10000（中心）、13000（边）改成大音符。 */
function strongDemoOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const text = demoOsuText('taiko').replace('256,192,10000,5,0\n', '256,192,10000,5,4\n').replace('256,192,13000,1,2\n', '256,192,13000,1,6\n')
  expect(text).toContain('256,192,10000,5,4')
  expect(text).toContain('256,192,13000,1,6')
  const bytes = zipSync({ 'taiko.osu': new TextEncoder().encode(text), 'audio.wav': demoWavBytes() }, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') })
  return { name: 'taiko-159d.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }
}

interface TrackSnapshot {
  direction: 'horizontal' | 'vertical'
  canvas: { width: number; height: number }
  hitTarget: { x: number; y: number }
  laneWidth: number
  hits: { index: number; time: number; x: number; y: number }[]
  inputDrumVisible: boolean
  touchDrumMounted: boolean
  trackTimeMs: number
}

interface HitRow {
  index: number
  time: number
  hitType: 'centre' | 'rim'
  isStrong: boolean
  result: number | null
  strongResult: number | null
}

const readTrack = (page: Page): Promise<TrackSnapshot> => page.evaluate(() => (window as unknown as { __owTaikoTrack: () => TrackSnapshot }).__owTaikoTrack())

const readHits = (page: Page): Promise<HitRow[]> =>
  page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset: () => { objectStates: readonly Record<string, unknown>[] } }).__owGameplayRuleset()
    return r.objectStates
      .filter((o) => o.kind === 'hit')
      .map((o) => ({ index: o.index, time: o.time, hitType: o.hitType, isStrong: o.isStrong, result: o.result, strongResult: o.strongResult }) as HitRow)
  })

const drivenOf = (hits: readonly HitRow[]): HitRow[] => hits.filter((h) => DRIVEN_TIMES.includes(h.time))

async function annotateDowns(page: Page, hits: readonly HitRow[]): Promise<void> {
  const downs = await page.evaluate(() => (window as unknown as { __159dDowns: unknown[] }).__159dDowns)
  test.info().annotations.push({ type: 'touch-downs', description: JSON.stringify(downs) })
  test.info().annotations.push({ type: 'hits', description: JSON.stringify(hits.map((h) => [h.time, h.hitType, h.isStrong, h.result, h.strongResult])) })
  console.log(`[159d] downs=${JSON.stringify(downs)}`)
  console.log(`[159d] hits=${JSON.stringify(hits.map((h) => [h.time, h.hitType, h.isStrong, h.result, h.strongResult]))}`)
}

async function annotateDeviceProfile(page: Page): Promise<void> {
  const signals = await page.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, anyFine: matchMedia('(any-pointer: fine)').matches, maxTouchPoints: navigator.maxTouchPoints }))
  test.info().annotations.push({ type: 'device-signals', description: JSON.stringify(signals) })
}

async function startGameplay(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __159dDowns: unknown[]; __owCurrentTrackTimeMs?: () => number }
    // 诊断：每次触摸按下时的事件时间戳、页内此刻与音轨时间（失败时写进注解）。
    w.__159dDowns = []
    window.addEventListener(
      'pointerdown',
      (e) => w.__159dDowns.push({ type: e.pointerType, ts: Math.round(e.timeStamp), now: Math.round(performance.now()), track: Math.round(w.__owCurrentTrackTimeMs?.() ?? NaN) }),
      true,
    )
  })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await annotateDeviceProfile(page)
  await page.getByTestId('osz-file-input').setInputFiles(strongDemoOsz())
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 20000 })
  await start.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 鼓块四分之一圆的几何（读 SVG 路径的包围盒：圆心是靠中线、靠底的那个角，半径是边长）。 */
async function segmentGeometry(seg: Locator): Promise<{ cornerX: number; cornerY: number; r: number; left: boolean }> {
  return seg.evaluate((el) => {
    const b = (el as SVGGraphicsElement).getBoundingClientRect()
    const left = (el as HTMLElement).dataset.testid!.includes('-left-')
    return { cornerX: left ? b.right : b.left, cornerY: b.bottom, r: b.width, left }
  })
}

/** 一块鼓块里稳妥落在它自己分区内的点：中心块取 0.6 倍半径，边块取 0.9 倍半径（在中心圈 0.8 之外），方向朝斜上外侧 45°。 */
async function pointIn(page: Page, which: 'left-centre' | 'right-centre' | 'left-rim' | 'right-rim'): Promise<{ x: number; y: number }> {
  const g = await segmentGeometry(page.getByTestId(`taiko-touch-segment-${which}`))
  const k = which.endsWith('centre') ? 0.6 : 0.9
  const d = (g.r * k) / Math.SQRT2
  return { x: g.cornerX + (g.left ? -d : d), y: g.cornerY - d }
}

async function touchStart(cdp: CDPSession, points: readonly { x: number; y: number }[], firstId: number): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: firstId + i, radiusX: 4, radiusY: 4, force: 1 })) })
}

async function touchEndAll(cdp: CDPSession): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** 按每个音符的时刻打：小音符一根手指（中心 / 边左右交替），大音符左右两根手指同一个 touchStart 按下。 */
async function drumThrough(page: Page, cdp: CDPSession, notes: readonly HitRow[]): Promise<void> {
  const where = {
    'left-centre': await pointIn(page, 'left-centre'),
    'right-centre': await pointIn(page, 'right-centre'),
    'left-rim': await pointIn(page, 'left-rim'),
    'right-rim': await pointIn(page, 'right-rim'),
  }
  let id = 1
  for (const [i, n] of notes.entries()) {
    const side = i % 2 === 0 ? 'left' : 'right'
    const kind = n.hitType === 'rim' ? 'rim' : 'centre'
    const points = n.isStrong ? [where[`left-${kind}`], where[`right-${kind}`]] : [where[`${side}-${kind}`]]
    await waitUntilTrackTime(page, n.time - TOUCH_LEAD_MS)
    await touchStart(cdp, points, id)
    id += points.length
    await touchEndAll(cdp)
  }
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** 「按住以暂停」整组（文字 + 按钮）与按钮本身，都不和四块鼓区的包围矩形相交（#159：挂了 taiko 触屏鼓区时按钮挪到右上，同 159c 的 mania 触屏层）。 */
async function expectHoldForMenuClearOfDrum(page: Page): Promise<void> {
  // 一次 `page.evaluate` 读完：CI 软件渲染下游玩中每次 locator 往返 1.5–3 s，逐个 boundingBox 会把整条用例拖过 30 s。
  const { segments, groups } = await page.evaluate(() => {
    const rect = (testId: string) => {
      const el = document.querySelector(`[data-testid="${testId}"]`)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    return {
      segments: ['left-centre', 'right-centre', 'left-rim', 'right-rim'].map((which) => ({ which, box: rect(`taiko-touch-segment-${which}`) })),
      groups: ['hold-for-menu', 'hold-for-menu-button'].map((testId) => ({ testId, box: rect(testId) })),
    }
  })
  for (const { which, box } of segments) {
    expect(box, `鼓块 ${which} 不在页面上`).not.toBeNull()
    expect(box!.width * box!.height, `鼓块 ${which} 没有面积`).toBeGreaterThan(0)
  }
  for (const { testId, box } of groups) {
    expect(box, `${testId} 不在页面上`).not.toBeNull()
    expect(box!.width * box!.height, `${testId} 没有面积`).toBeGreaterThan(0)
    segments.forEach(({ box: seg }, i) => expect(intersects(box!, seg!), `${testId} ${JSON.stringify(box)} 压在第 ${i} 块鼓区 ${JSON.stringify(seg)} 上`).toBe(false))
  }
}

/** 纵向布局：等到音符进场，读判定圈与场上音符的屏幕位置；再在同一次 `page.evaluate` 里读两次（中间按 rAF 等渲染走过至少 100 ms），两次都在场的音符 y 都更大。
 *  两次读放在页面里做：CI 软件渲染下每次往返要好几秒，分两趟读时场上的音符会整批换掉。 */
async function expectVerticalLayout(page: Page): Promise<void> {
  await expect.poll(async () => (await readTrack(page)).hits.length, { message: '等第一个音符进场' }).toBeGreaterThan(0)
  const a = await readTrack(page)
  expect(a.direction).toBe('vertical')
  expect(a.touchDrumMounted).toBe(true)
  expect(a.inputDrumVisible, '纵向且有触屏鼓区：不画输入鼓面').toBe(false)
  expect(Math.abs(a.hitTarget.x - 195)).toBeLessThan(1)
  const rimTop = await page.getByTestId('taiko-touch-segment-left-rim').evaluate((el) => (el as SVGGraphicsElement).getBoundingClientRect().top)
  expect(a.hitTarget.y, `判定圈 ${a.hitTarget.y} 应在鼓区顶边 ${rimTop} 之上`).toBeLessThan(rimTop)
  expect(a.hitTarget.y, '判定圈在屏幕下部').toBeGreaterThan(844 * 0.6)
  const [first, second] = await page.evaluate(async () => {
    const read = (window as unknown as { __owTaikoTrack: () => TrackSnapshot }).__owTaikoTrack
    const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    const deadline = performance.now() + 10_000
    let before = read()
    while (before.hits.length === 0 && performance.now() < deadline) {
      await frame()
      before = read()
    }
    let after = read()
    while (after.trackTimeMs - before.trackTimeMs < 100 && performance.now() < deadline) {
      await frame()
      after = read()
    }
    return [before, after] as const
  })
  expect(second.trackTimeMs - first.trackTimeMs, '两次读数之间渲染往前走了至少 100 ms').toBeGreaterThanOrEqual(100)
  const pairs = first.hits.flatMap((before) => {
    const after = second.hits.find((h) => h.index === before.index)
    return after ? [{ before, after }] : []
  })
  expect(pairs.length, `两次读数之间至少有一个音符一直在场（前 ${first.hits.length} 个，后 ${second.hits.length} 个，相隔 ${second.trackTimeMs - first.trackTimeMs} ms）`).toBeGreaterThan(0)
  for (const { before, after } of pairs) {
    expect(after.y, `音符 ${before.index} 往下落：${before.y} → ${after.y}`).toBeGreaterThan(before.y)
    expect(Math.abs(before.x - 195)).toBeLessThan(1)
    expect(Math.abs(after.x - 195)).toBeLessThan(1)
  }
}

test('竖屏 390×844：轨道纵向（判定圈在底部、鼓区之上，音符往下落）；中心与边各一根手指同一刻按下，两块都亮起按下反馈，抬起后都松开；键盘一按鼓区隐藏', { tag: '@core' }, async ({ page }) => {
  // CI 软件渲染下游玩中每次 locator 往返 1.5–3 s，整条要二十几次往返，30 s 上限不够；放宽到 90 s（谱面约 42 s，这条在 CI 上约 30 s 跑完），断言不变。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startGameplay(page)
  const drum = page.getByTestId('taiko-touch-drum')
  await expect(drum, '开局鼓区隐藏（官方 `DrumTouchInputArea` 开局 Hide）').toHaveAttribute('data-visible', 'false')
  await expectVerticalLayout(page)
  await expectHoldForMenuClearOfDrum(page)

  const cdp = await page.context().newCDPSession(page)
  const lc = page.getByTestId('taiko-touch-segment-left-centre')
  const rr = page.getByTestId('taiko-touch-segment-right-rim')
  await touchStart(cdp, [await pointIn(page, 'left-centre'), await pointIn(page, 'right-rim')], 1)
  await expect(drum).toHaveAttribute('data-visible', 'true')
  await expect(lc).toHaveAttribute('data-pressed', 'true')
  await expect(rr).toHaveAttribute('data-pressed', 'true')
  await expect(page.getByTestId('taiko-touch-segment-right-centre')).toHaveAttribute('data-pressed', 'false')
  await expect(page.getByTestId('taiko-touch-segment-left-rim')).toHaveAttribute('data-pressed', 'false')
  await touchEndAll(cdp)
  await expect(lc).toHaveAttribute('data-pressed', 'false')
  await expect(rr).toHaveAttribute('data-pressed', 'false')
  // 键盘一按，鼓区隐藏（官方 `OnKeyDown` → `Hide()`）。
  await page.keyboard.press('f')
  await expect(drum).toHaveAttribute('data-visible', 'false')
  expect(errors).toEqual([])
})

// 按时刻打音符的两条标 @gpu（同 `gameplay-real-input.spec.ts` 的键盘用例）：软件渲染下本机一帧约 50 ms，CDP 触摸从事件时间戳到处理函数排队 150–400 ms，
// 处理之前的帧已经按「过了漏判窗」把音符判成 Miss（2026-12-06 本机读数，`[159d] downs=` 那一行）；`--gpu` 下排队约 50 ms，按下落在 Great 窗里。
test('竖屏 390×844：触屏按时刻打中心与边都判对，大音符两指同按拿到第二击（LargeBonus）', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await startGameplay(page)
  const cdp = await page.context().newCDPSession(page)
  expect((await readTrack(page)).direction).toBe('vertical')
  // 触屏打间隔 1 s 的 6 个音符（中心、边都有，含两个大音符）。
  const notes = drivenOf(await readHits(page))
  expect(notes.map((n) => [n.time, n.hitType, n.isStrong])).toEqual([
    [8000, 'centre', false],
    [9000, 'rim', false],
    [10000, 'centre', true],
    [11000, 'rim', false],
    [12000, 'centre', false],
    [13000, 'rim', true],
  ])
  await drumThrough(page, cdp, notes)
  await page.waitForTimeout(200)
  const judged = drivenOf(await readHits(page))
  await annotateDowns(page, judged)
  for (const n of judged) {
    expect(n.result, `${n.time} ms 的${n.hitType === 'rim' ? '边' : '中心'}音符应当判中`).not.toBeNull()
    expect(n.result, `${n.time} ms 的音符判成了 Miss`).not.toBe(HIT_RESULT.Miss)
  }
  for (const n of judged.filter((x) => x.isStrong)) {
    expect(n.strongResult, `${n.time} ms 的大音符：两根手指同时按下，第二击应当是 LargeBonus`).toBe(HIT_RESULT.LargeBonus)
  }
  expect(errors).toEqual([])
})

test.describe('横屏手机 844×390', () => {
  test.use({ viewport: { width: 844, height: 390 } })

  test('轨道横向，鼓区在官方位置（底部中点两侧的四分之一圆，半径 = 0.45 × 高），触屏按时刻打中心与边都判对', { tag: '@gpu' }, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startGameplay(page)
    const cdp = await page.context().newCDPSession(page)
    const s = await readTrack(page)
    expect(s.direction).toBe('horizontal')
    expect(s.touchDrumMounted).toBe(true)
    expect(s.inputDrumVisible).toBe(true)
    const rim = await segmentGeometry(page.getByTestId('taiko-touch-segment-left-rim'))
    expect(Math.abs(rim.r - 0.45 * 390)).toBeLessThan(1)
    const unit = Math.min(844 / 1024, 390 / 768)
    expect(Math.abs(rim.cornerX - (422 - 2 * unit))).toBeLessThan(1)
    expect(Math.abs(rim.cornerY - (390 + 20 * unit))).toBeLessThan(1)
    await expectHoldForMenuClearOfDrum(page)

    const notes = drivenOf(await readHits(page))
    await drumThrough(page, cdp, notes)
    await page.waitForTimeout(200)
    const judged = drivenOf(await readHits(page))
    await annotateDowns(page, judged)
    for (const n of judged) {
      expect(n.result, `${n.time} ms 的音符应当判中`).not.toBeNull()
      expect(n.result, `${n.time} ms 的音符判成了 Miss`).not.toBe(HIT_RESULT.Miss)
      if (n.isStrong) expect(n.strongResult, `${n.time} ms 大音符的第二击`).toBe(HIT_RESULT.LargeBonus)
    }
    expect(errors).toEqual([])
  })
})
