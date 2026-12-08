// #159 第 4 节：osu!mania 触屏（竖屏 4K、7K）与 osu!standard 横屏触屏。移动仿真（hasTouch、isMobile），多指用 CDP `Input.dispatchTouchEvent`。
// 断言读判定核心自己的状态（`__owGameplayRuleset()`），不读像素；触摸点按触屏层的几何算（mania：下半屏等分；osu!：`createOsuPlayfieldTransform`）。
// 夹具全部自造（合成音频 + 手写 .osu），不用社区谱面。HP 0：整局漏接也不失败。OD 0：判定窗最宽，CDP 往返的抖动落在窗内。

import { expect, type CDPSession, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'
import { installTrackTimeCapture } from './helpers/trackTime'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 2 })

const PORTRAIT = { width: 390, height: 844 }
const LANDSCAPE = { width: 844, height: 390 }

/** 按下比物件时刻早这么多毫秒（页内等待解除 → CDP 往返）。OD 0 的 mania Great 窗 ±64、osu! Great ±80，留足余量。 */
const LEAD_MS = 25

function mapText(mode: 0 | 3, title: string, setId: number, cs: number, objects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}
StackLeniency: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:159c
ArtistUnicode:159c
Creator:159c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:${cs}
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${objects.join('\n')}
`
}

/** mania 列 c（共 n 列）的 x：列 = floor(x × n / 512)，取列中心。 */
const maniaX = (column: number, keys: number): number => Math.floor(((column + 0.5) * 512) / keys)
const tap = (column: number, keys: number, t: number): string => `${maniaX(column, keys)},192,${t},1,0,0:0:0:0:`
const hold = (column: number, keys: number, head: number, tail: number): string => `${maniaX(column, keys)},192,${head},128,0,${tail}:0:0:0:0:`

/** 4K：3000 列 0 与列 3 同时；列 1 长条 4000–5500（两指按住，中途先抬一指）；末尾远端音符让这一局不在用例中途结束。 */
const MANIA_4K = { keys: 4, chordMs: 3000, holdHeadMs: 4000, holdTailMs: 5500, endMs: 30000 }
/** 7K：3000 列 0、列 3（特殊列）、列 6 三指同时。 */
const MANIA_7K = { keys: 7, chordMs: 3000, endMs: 30000 }

/** `endMs`：末尾远端音符的时刻，音频比它长 2 s。缺省 30 s；横屏那条用例要多走几趟往返（读版式、按下、截图、松开），在 CI 的慢机软件渲染下
 *  30 s 的谱面会在它读到「松开」之前播完、退到结算屏（触摸区随游玩屏卸掉，`data-pressed` 的断言读到的是 element(s) not found），所以它用 120 s 的。 */
function mania4kOsz(endMs: number = MANIA_4K.endMs): Buffer {
  const k = MANIA_4K.keys
  return buildOsz22h4(
    'fixture-159c-4k',
    mapText(3, '159c mania 4K touch', -159041, k, [tap(0, k, MANIA_4K.chordMs), tap(3, k, MANIA_4K.chordMs), hold(1, k, MANIA_4K.holdHeadMs, MANIA_4K.holdTailMs), tap(2, k, endMs)]),
    endMs + 2000,
  )
}

/** 横屏用例的谱面长度（见 `mania4kOsz`）。 */
const MANIA_4K_LANDSCAPE_END_MS = 120_000

function mania7kOsz(): Buffer {
  const k = MANIA_7K.keys
  return buildOsz22h4(
    'fixture-159c-7k',
    mapText(3, '159c mania 7K touch', -159071, k, [tap(0, k, MANIA_7K.chordMs), tap(3, k, MANIA_7K.chordMs), tap(6, k, MANIA_7K.chordMs), tap(1, k, MANIA_7K.endMs)]),
    32000,
  )
}

/** osu!：3000 圆圈 (256, 192)，4000 圆圈 (120, 300)；末尾远端圆圈。 */
const OSU = { circles: [{ t: 3000, x: 256, y: 192 }, { t: 4000, x: 120, y: 300 }], endMs: 30000 }

function osuOsz(): Buffer {
  return buildOsz22h4(
    'fixture-159c-osu',
    mapText(0, '159c osu touch', -159001, 4, [...OSU.circles.map((c, i) => `${c.x},${c.y},${c.t},${i === 0 ? 5 : 1},0,0:0:0:0:`), `400,100,${OSU.endMs},1,0,0:0:0:0:`]),
    32000,
  )
}

async function startMap(page: Page, osz: Buffer, name: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 20000 })
  await start.click()
  await waitForGameplayPlaying(page)
}

async function waitUntilTrackTime(page: Page, targetMs: number): Promise<void> {
  await page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      const poll = (): void => {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t) resolve()
        else requestAnimationFrame(poll)
      }
      poll()
    })
  }, targetMs)
}

/** 多指触摸：记着当前按着的触点，每次事件把全部仍按着的触点一起发（CDP 的约定）。 */
class Touches {
  private readonly active = new Map<number, { x: number; y: number }>()
  private readonly cdp: CDPSession
  constructor(cdp: CDPSession) {
    this.cdp = cdp
  }
  private points() {
    return [...this.active].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 4, radiusY: 4, force: 1 }))
  }
  async down(id: number, x: number, y: number): Promise<void> {
    await this.downAll([{ id, x, y }])
  }
  /** 几根手指在同一次触摸事件里一起落下（同一帧多个 pointerdown，不受 CDP 往返先后影响）。 */
  async downAll(points: readonly { id: number; x: number; y: number }[]): Promise<void> {
    for (const p of points) this.active.set(p.id, { x: p.x, y: p.y })
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this.points() })
  }
  async move(id: number, x: number, y: number): Promise<void> {
    this.active.set(id, { x, y })
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this.points() })
  }
  async up(id: number): Promise<void> {
    this.active.delete(id)
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: this.points() })
  }
}

interface ColumnObjectReading {
  kind: 'tap' | 'hold'
  column: number
  judged?: boolean
  result?: number | null
  headJudged?: boolean
  headResult?: number | null
  tailJudged?: boolean
  tailResult?: number | null
  bodyBroken?: boolean
}

async function readColumnObjects(page: Page): Promise<ColumnObjectReading[]> {
  return page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset: () => { columnObjects: readonly ColumnObjectReading[] } }).__owGameplayRuleset()
    return r.columnObjects.map((o) => ({ ...o }))
  })
}

/** HitResult：Miss = 1（`src/scoring/hitResult.ts` 的枚举序），None = 0。命中 = 判过且不是 Miss / None。 */
const isHit = (result: number | null | undefined): boolean => typeof result === 'number' && result > 1

/** 触屏层每列中心（视口坐标）：下半屏全宽等分。 */
async function maniaColumnCentres(page: Page, keys: number): Promise<{ xs: number[]; y: number }> {
  const area = page.getByTestId('mania-touch-area')
  await expect(area).toBeAttached()
  const box = (await area.boundingBox())!
  return { xs: Array.from({ length: keys }, (_, c) => box.x + ((c + 0.5) * box.width) / keys), y: box.y + box.height / 2 }
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** mania 触屏层的版式读数，一次 `page.evaluate` 读完。CI 的软件渲染下游玩中每次 locator 往返 1.5–3 s，谱面 30 s 就结束，逐项读会拖过结尾、进了结算屏。 */
const readManiaTouchLayout = (page: Page) =>
  page.evaluate(() => {
    const rect = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const area = document.querySelector('[data-testid="mania-touch-area"]')
    const stage = document.querySelector('[data-testid="playfield-stage"]')
    return {
      area: rect(area),
      cells: area ? [...area.querySelectorAll('.mania-touch-receptor')].map((el) => rect(el)!) : [],
      touchAction: stage ? getComputedStyle(stage).touchAction : null,
      cols: (window as unknown as { __owManiaColumns: () => readonly { x: number; width: number }[] }).__owManiaColumns(),
      holdForMenu: rect(document.querySelector('[data-testid="hold-for-menu"]')),
      holdForMenuButton: rect(document.querySelector('[data-testid="hold-for-menu-button"]')),
    }
  })

type ManiaTouchLayout = Awaited<ReturnType<typeof readManiaTouchLayout>>

/** 等到触摸区里每列一格都在，再读一次版式。 */
async function settledManiaTouchLayout(page: Page, keys: number): Promise<ManiaTouchLayout> {
  await expect(page.getByTestId('mania-touch-area')).toBeAttached()
  await expect.poll(async () => (await readManiaTouchLayout(page)).cells.length, { message: '触摸区里每列一格' }).toBe(keys)
  return readManiaTouchLayout(page)
}

/** 同 `expectHoldForMenuClearOfTouchCells`，但只用已读好的版式，不再往返。 */
function expectHoldClear(layout: ManiaTouchLayout): void {
  const box = layout.area!
  for (const [testId, hb] of [['hold-for-menu', layout.holdForMenu], ['hold-for-menu-button', layout.holdForMenuButton]] as const) {
    expect(hb, `${testId} 不在页面上`).not.toBeNull()
    expect(hb!.width * hb!.height, `${testId} 没有面积`).toBeGreaterThan(0)
    expect(intersects(hb!, box), `${testId} ${JSON.stringify(hb)} 压在触摸区 ${JSON.stringify(box)} 上`).toBe(false)
    layout.cells.forEach((cell, i) => expect(intersects(hb!, cell), `${testId} 压在第 ${i} 列的触摸格上`).toBe(false))
  }
}

/** 「按住以暂停」整组（文字 + 按钮）与按钮本身，都不和触摸区、任何一格相交（#159：挂了触屏层时按钮挪到右上）。 */
async function expectHoldForMenuClearOfTouchCells(page: Page): Promise<void> {
  const area = page.getByTestId('mania-touch-area')
  const areaBox = (await area.boundingBox())!
  const cells = await area.locator('.mania-touch-receptor').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }),
  )
  expect(cells.length).toBeGreaterThan(0)
  for (const testId of ['hold-for-menu', 'hold-for-menu-button']) {
    const box = await page.getByTestId(testId).boundingBox()
    expect(box, `${testId} 不在页面上`).not.toBeNull()
    expect(box!.width * box!.height, `${testId} 没有面积`).toBeGreaterThan(0)
    expect(intersects(box!, areaBox), `${testId} ${JSON.stringify(box)} 压在触摸区 ${JSON.stringify(areaBox)} 上`).toBe(false)
    cells.forEach((cell, i) => expect(intersects(box!, cell), `${testId} 压在第 ${i} 列的触摸格上`).toBe(false))
  }
}

test.describe('竖屏 390×844', () => {
  test.use({ viewport: PORTRAIT })

  test('mania 4K：触屏层挂上、每列一格占下半屏；舞台铺满屏宽', { tag: '@core' }, async ({ page }) => {
    // 谱面 30 s 就结束：触摸区挂上之后，要读的东西在一次 `page.evaluate` 里读完（`readManiaTouchLayout`），断言在 Node 这边做。
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await startMap(page, mania4kOsz(), 'fixture-159c-4k')
    const layout = await settledManiaTouchLayout(page, MANIA_4K.keys)
    const box = layout.area!
    expect(box.width).toBeCloseTo(PORTRAIT.width, 0)
    expect(box.height).toBeCloseTo(PORTRAIT.height / 2, 0)
    expect(box.y + box.height).toBeCloseTo(PORTRAIT.height, 0)
    expect(layout.touchAction).toBe('none')
    const left = layout.cols[0]!.x
    const right = layout.cols[layout.cols.length - 1]!.x + layout.cols[layout.cols.length - 1]!.width
    expect(right - left, `舞台没有铺满屏宽：[${left}, ${right}]`).toBeGreaterThan(PORTRAIT.width * 0.95)
    expectHoldClear(layout)
    expect(errors).toEqual([])
  })

  test('mania 4K：两指同时按不同列都判定命中；长条两指按住、中途抬一指不断，按到尾抬起命中', { tag: '@gpu' }, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await startMap(page, mania4kOsz(), 'fixture-159c-4k')
    const cdp = await page.context().newCDPSession(page)
    const touches = new Touches(cdp)
    const { xs, y } = await maniaColumnCentres(page, MANIA_4K.keys)

    await waitUntilTrackTime(page, MANIA_4K.chordMs - LEAD_MS)
    await touches.downAll([
      { id: 1, x: xs[0]!, y },
      { id: 2, x: xs[3]!, y },
    ])
    await page.waitForTimeout(60)
    await expect(page.getByTestId('mania-touch-area')).toHaveAttribute('data-pressed', '0,3')
    await page.screenshot({ path: testInfo.outputPath('mania-4k-portrait.png') })
    await touches.up(1)
    await touches.up(2)

    await waitUntilTrackTime(page, MANIA_4K.holdHeadMs - LEAD_MS)
    await touches.down(3, xs[1]! - 10, y)
    await waitUntilTrackTime(page, MANIA_4K.holdHeadMs + 400)
    await touches.down(4, xs[1]! + 10, y + 40) // 同列第二指
    await waitUntilTrackTime(page, MANIA_4K.holdHeadMs + 800)
    await touches.up(3) // 先抬第一指：长条不能断
    await waitUntilTrackTime(page, MANIA_4K.holdTailMs - LEAD_MS)
    await touches.up(4)
    await waitUntilTrackTime(page, MANIA_4K.holdTailMs + 400)

    const objs = await readColumnObjects(page)
    const chord = objs.filter((o) => o.kind === 'tap' && (o.column === 0 || o.column === 3))
    expect(chord).toHaveLength(2)
    for (const o of chord) expect(isHit(o.result), `列 ${o.column} 的音符没判中：${JSON.stringify(o)}`).toBe(true)
    const h = objs.find((o) => o.kind === 'hold')!
    expect(isHit(h.headResult), `长条头：${JSON.stringify(h)}`).toBe(true)
    expect(h.bodyBroken, '同列还有一指按着，先抬的那一指不该让长条断').toBe(false)
    expect(isHit(h.tailResult), `长条尾：${JSON.stringify(h)}`).toBe(true)
    expect(errors).toEqual([])
  })

  test('mania 7K：三指同时按列 0、3、6 都判定命中', { tag: '@gpu' }, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await startMap(page, mania7kOsz(), 'fixture-159c-7k')
    await expect(page.getByTestId('mania-touch-area').locator('.mania-touch-receptor')).toHaveCount(7)
    await expectHoldForMenuClearOfTouchCells(page)
    const cdp = await page.context().newCDPSession(page)
    const touches = new Touches(cdp)
    const { xs, y } = await maniaColumnCentres(page, MANIA_7K.keys)

    await waitUntilTrackTime(page, MANIA_7K.chordMs - LEAD_MS)
    await touches.downAll([
      { id: 1, x: xs[0]!, y },
      { id: 2, x: xs[3]!, y },
      { id: 3, x: xs[6]!, y },
    ])
    await page.waitForTimeout(60)
    await expect(page.getByTestId('mania-touch-area')).toHaveAttribute('data-pressed', '0,3,6')
    await page.screenshot({ path: testInfo.outputPath('mania-7k-portrait.png') })
    await touches.up(1)
    await touches.up(2)
    await touches.up(3)
    await waitUntilTrackTime(page, MANIA_7K.chordMs + 300)

    const chord = (await readColumnObjects(page)).filter((o) => o.kind === 'tap' && [0, 3, 6].includes(o.column))
    expect(chord).toHaveLength(3)
    for (const o of chord) expect(isHit(o.result), `列 ${o.column}：${JSON.stringify(o)}`).toBe(true)
    expect(errors).toEqual([])
  })
})

test.describe('横屏 844×390', () => {
  test.use({ viewport: LANDSCAPE })

  test('mania 4K：横屏照桌面版式（舞台不铺满），触屏层仍是下半屏全宽每列一格', async ({ page }, testInfo) => {
    // 版式在一次 `page.evaluate` 里读完；整条在 CI 的软件渲染下要几十秒，放宽到 90 s。之后还要按下、截图、松开，谱面用 120 s 的（`mania4kOsz`），
    // 不在读到「松开」之前播完。
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await startMap(page, mania4kOsz(MANIA_4K_LANDSCAPE_END_MS), 'fixture-159c-4k')
    const area = page.getByTestId('mania-touch-area')
    const layout = await settledManiaTouchLayout(page, MANIA_4K.keys)
    const box = layout.area!
    expect(box.width).toBeCloseTo(LANDSCAPE.width, 0)
    expect(box.height).toBeCloseTo(LANDSCAPE.height / 2, 0)
    const cols = layout.cols
    const stageWidth = cols[cols.length - 1]!.x + cols[cols.length - 1]!.width - cols[0]!.x
    expect(stageWidth, '横屏舞台照桌面版式，不铺满').toBeLessThan(LANDSCAPE.width * 0.5)
    expectHoldClear(layout)
    const cdp = await page.context().newCDPSession(page)
    const touches = new Touches(cdp)
    const xs = Array.from({ length: MANIA_4K.keys }, (_, c) => box.x + ((c + 0.5) * box.width) / MANIA_4K.keys)
    const y = box.y + box.height / 2
    await touches.down(1, xs[1]!, y)
    await expect(area).toHaveAttribute('data-shown', 'true')
    await expect(area).toHaveAttribute('data-pressed', '1')
    await page.waitForTimeout(600)
    await page.screenshot({ path: testInfo.outputPath('mania-4k-landscape.png') })
    await touches.up(1)
    await expect(area).toHaveAttribute('data-pressed', '')
    expect(errors).toEqual([])
  })

  test('osu!：手指直接点圆圈判定命中（两个圆圈各点一次）', { tag: '@gpu' }, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await startMap(page, osuOsz(), 'fixture-159c-osu')
    await expect(page.getByTestId('mania-touch-area')).toHaveCount(0)
    const cdp = await page.context().newCDPSession(page)
    const touches = new Touches(cdp)
    const stage = await page.getByTestId('playfield-stage').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, width: el.clientWidth, height: el.clientHeight }
    })
    const transform = createOsuPlayfieldTransform(stage.width, stage.height)

    for (const [i, c] of OSU.circles.entries()) {
      const p = transform.toCanvas(c.x, c.y)
      await waitUntilTrackTime(page, c.t - LEAD_MS)
      await touches.down(i + 1, stage.left + p.x, stage.top + p.y)
      await page.waitForTimeout(40)
      if (i === 0) await page.screenshot({ path: testInfo.outputPath('osu-landscape.png') })
      await touches.up(i + 1)
    }
    await waitUntilTrackTime(page, OSU.circles[1]!.t + 300)

    const circles = await page.evaluate(() => {
      const r = (window as unknown as { __owGameplayRuleset: () => { circleStates: readonly { time: number; judged: boolean; result: number | null }[] } }).__owGameplayRuleset()
      return r.circleStates.map((c) => ({ time: c.time, judged: c.judged, result: c.result }))
    })
    for (const c of OSU.circles) {
      const s = circles.find((x) => x.time === c.t)
      expect(s, `没找到 ${c.t} 的圆圈`).toBeDefined()
      expect(isHit(s!.result), `圆圈 ${c.t}：${JSON.stringify(s)}`).toBe(true)
    }
    expect(errors).toEqual([])
  })
})
