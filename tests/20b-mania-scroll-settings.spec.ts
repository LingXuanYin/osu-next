// 20b B 段：mania 滚动速度、滚动方向、长条按住高光、时值染色的端到端（票面「B 段」）。
//
// 真实入口：选歌页工具栏「设置」→ 「规则集 → osu!mania」三个控件 → 导入 `.osz` → 开局；游玩中调速走真实按键 F3 / F4。
// 读数：`window.__owManiaScroll()`（渲染器里的只读钩子，字段见 `ManiaScrollReading`）：读的是渲染器写进 Pixi 的时间跨度、位置、符号、颜色，
// 不是设置值本身。方向与染色另配一条像素证据（截图里找该颜色的像素，质心要落在读数的 y 上），
// 防止「读数对、画面没动」。
//
// 期望值全部在本文件手写（出处写在各用例里），不 import 生产模块的公式：
//   时间跨度 = 11485 / 速度 × (768 − 判定线位置) / (768 − 124.8)，内置外观（20j，Argon）判定线位置取官方回落 110（`Stage.HIT_TARGET_POSITION`）→ ×658/643.2（官方 `DrawableManiaRuleset.cs:168-176`、`:183`）；
//   Down 判定线 628、Up 140（768 框架：舞台上下各留 30，`ManiaArgonSkinTransformer.cs`），音符 y = 判定线 ∓ (物件时刻 − 现在) / 时间跨度 × 598；
//   高光（官方 `ArgonHoldNoteHittingLayer.cs:42-54`）：按下后等到下一个 160 ms 倍数才开始，之后每 80 ms 一段：升 OutSine 到 1、降 InSine 到 0.5；
//   松手后从当时的值线性淡出 80 ms；精灵不透明度 = 0.3 × 层 alpha。
//
// **拔线**（副本里做，见 .tmp/20b-b-evidence/）：写死时间跨度 → 速度用例红；方向写死 Down → 方向用例红；
// 高光 alpha 恒 1 / 栅格改 100 → 高光用例红；染色恒开或恒关 → 染色用例红；F3/F4 去掉写回 → 刷新后读回默认，红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { seekToTrackTime, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { decodePng } from './helpers/skin39c-mania'
import { evenTimes, openWatch, playState, pressFrames, readTrackTime, requestSeekHook } from './helpers/watch27'
import {
  NOTE,
  buildOsz20b,
  closeSettings,
  geometryOf,
  importOszAndStart,
  logicalYAt,
  openSettings,
  readScroll,
  setScrollDirection,
  setScrollSpeed,
  setTimingColouring,
  timeRangeFor,
} from './helpers/maniaScroll20b'

test.setTimeout(180_000)

const close = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

// ---- 滚动速度 ----

test('滚动速度：设置页默认 8、标签 1435ms；游玩读数的时间跨度 = 11485/速度 × 658/643.2；F4 / F3 调速并写回设置；暂停中不可调；刷新后设置页是新值', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 默认值（官方 `ManiaRulesetConfigManager.cs:24`：8.0；标签 `ManiaSettingsSubsection.cs:44`：截断整数的毫秒）。
  await openSettings(page)
  await expect(page.getByTestId('settings-mania-scroll-speed')).toHaveValue('8')
  await expect(page.getByTestId('settings-mania-scroll-speed-value')).toHaveText('1435ms（速度 8.0）')
  await expect(page.getByTestId('settings-mania-scroll-direction')).toHaveAttribute('data-value', 'down')
  await expect(page.getByTestId('settings-mania-timing-colouring-toggle')).not.toBeChecked()
  await closeSettings(page)

  await importOszAndStart(page, buildOsz20b('fixture-20b-speed'))
  let r = await readScroll(page)
  expect(r.speed).toBe(8)
  close(r.timeRangeMs, 1468.6587, 1e-3, '默认速度 8 的时间跨度（11485/8 × 658/643.2）')

  // F4 × 12：8 → 20（步长 1，官方 `DrawableManiaRuleset.cs:139`）。
  for (let i = 0; i < 12; i++) await page.keyboard.press('F4')
  await expect.poll(async () => (await readScroll(page)).speed).toBe(20)
  await waitForNextRenderFrame(page) // 时间跨度每帧重算：设置变了、下一帧才换算
  r = await readScroll(page)
  close(r.timeRangeMs, 587.4635, 1e-3, '速度 20 的时间跨度（11485/20 × 658/643.2）')
  // F3 降一格、F4 再升回去。
  await page.keyboard.press('F3')
  await expect.poll(async () => (await readScroll(page)).speed).toBe(19)
  await page.keyboard.press('F4')
  await expect.poll(async () => (await readScroll(page)).speed).toBe(20)

  // 暂停中不可调（官方 `SubmittingPlayer.cs:185-186`：`IsPaused` 时 `AllowCriticalSettingsAdjustment` 为假）。
  await pauseOnce(page)
  await page.keyboard.press('F4')
  await waitForNextRenderFrame(page)
  expect((await readScroll(page)).speed, '暂停中按 F4 不应改速度').toBe(20)

  // 音符的位置按新的时间跨度算（读渲染器写进 Pixi 的 y，不是设置值）。
  const g = await geometryOf(page)
  await seekPaused(page, 1000)
  r = await readScroll(page)
  const tap = r.taps.find((t) => t.index === 0)
  expect(tap, '列 0 的单点应在场').toBeDefined()
  close(tap!.y, g.yOf(logicalYAt('down', 20, NOTE.tapBlue, r.trackTimeMs)), 0.01, '速度 20 的单点 y')

  // 写回的是设置：等持久化防抖（300 ms）走完，刷新后设置页读到 20。
  await page.waitForTimeout(600)
  await reloadToSongSelect(page)
  await openSettings(page)
  await expect(page.getByTestId('settings-mania-scroll-speed')).toHaveValue('20')
  await expect(page.getByTestId('settings-mania-scroll-speed-value')).toHaveText('574ms（速度 20.0）')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('滚动速度：设置页改成 20，游玩读数的时间跨度与音符位置都是速度 20 的（不是 8）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await setScrollSpeed(page, 20)
  await expect(page.getByTestId('settings-mania-scroll-speed-value')).toHaveText('574ms（速度 20.0）')
  await closeSettings(page)
  await importOszAndStart(page, buildOsz20b('fixture-20b-speed20'))
  await pauseOnce(page)
  const g = await geometryOf(page)
  await seekPaused(page, 1000)
  const r = await readScroll(page)
  expect(r.speed).toBe(20)
  close(r.timeRangeMs, 587.4635, 1e-3, '时间跨度')
  const tap = r.taps.find((t) => t.index === 0)!
  close(tap.y, g.yOf(logicalYAt('down', 20, NOTE.tapBlue, r.trackTimeMs)), 0.01, '速度 20 的单点 y')
  // 同一时刻速度 8 的位置不是这里：两个速度下音符的 y 不同（拔线：时间跨度写死 → 这条与上一条同时红）。
  const at8 = g.yOf(logicalYAt('down', 8, NOTE.tapBlue, r.trackTimeMs))
  expect(Math.abs(tap.y - at8), '速度 20 与速度 8 的单点 y 应当明显不同').toBeGreaterThan(20)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('F3 / F4 的门：开局 10 秒后（又不在休息）不可调；seek 回开局 10 秒内又可调（官方 SubmittingPlayer.cs:182-183）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildOsz20b('fixture-20b-gate'))
  await seekToTrackTime(page, 15000)
  await waitForNextRenderFrame(page)
  await page.keyboard.press('F4')
  await waitForNextRenderFrame(page)
  expect((await readScroll(page)).speed, '开局 15 秒时按 F4 不应改速度').toBe(8)
  await seekToTrackTime(page, 500)
  await waitForNextRenderFrame(page)
  await page.keyboard.press('F4')
  await expect.poll(async () => (await readScroll(page)).speed).toBe(9)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('回放观看：F3 / F4 不受开局 10 秒门与暂停的限制（官方 ReplayPlayer 沿用 Player.AllowCriticalSettingsAdjustment = true）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const times = evenTimes(1000, 200, 70)
  await openWatch(page, { mode: 'mania', setId: 273201, label: 'fixture-20b-watch', objectTimes: times, audioMs: 18000 }, pressFrames('mania', times))
  await requestSeekHook(page, 13000)
  await waitForNextRenderFrame(page)
  expect(await readTrackTime(page), '夹具前提：已离开开局 10 秒').toBeGreaterThan(12000)
  await page.keyboard.press('F4')
  await expect.poll(async () => (await readScroll(page)).speed, '观看中过了开局 10 秒按 F4 仍应调速').toBe(9)
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await page.keyboard.press('F3')
  await expect.poll(async () => (await readScroll(page)).speed, '回放暂停中按 F3 仍应调速').toBe(8)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 滚动方向 ----

for (const direction of ['down', 'up'] as const) {
  test(`方向 ${direction}：判定线、键条（位置与翻转）、单点、长条（头尾与身）、小节线的纵向位置与贴图符号各自等于算式`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    if (direction === 'up') {
      await openSettings(page)
      await setScrollDirection(page, 'up')
      await closeSettings(page)
    }
    await importOszAndStart(page, buildOsz20b(`fixture-20b-dir-${direction}`))
    await pauseOnce(page)
    const g = await geometryOf(page)
    const sign = direction === 'down' ? 1 : -1
    const hitLine = g.yOf(direction === 'down' ? 628 : 140)

    await seekPaused(page, 1000)
    let r = await readScroll(page)
    expect(r.direction).toBe(direction)
    expect(r.speed).toBe(8)
    expect(r.timingColouring, '时值染色默认关').toBe(false)
    close(r.hitLineY, hitLine, 0.01, '判定线 y')
    for (const strip of r.keyStrips.slice(0, 4)) {
      close(strip.y, hitLine, 0.01, '键条 y')
      expect(strip.scaleSign, `键条的纵向符号（Down 不翻、Up 翻）`).toBe(sign)
    }
    const tap0 = r.taps.find((t) => t.index === 0)!
    const tap1 = r.taps.find((t) => t.index === 1)!
    close(tap0.y, g.yOf(logicalYAt(direction, 8, NOTE.tapBlue, r.trackTimeMs)), 0.01, '列 0 单点 y')
    close(tap1.y, g.yOf(logicalYAt(direction, 8, NOTE.tapRed, r.trackTimeMs)), 0.01, '列 1 单点 y')
    expect(tap0.scaleSign, '单点贴图的纵向符号').toBe(sign)
    expect([tap0.tint, tap1.tint], '时值染色关：单点全白').toEqual([0xffffff, 0xffffff])
    // 小节线：500 ms 一拍、4 拍一小节 → 第 1 条在 2000 ms。
    const bar = r.barLines.find((b) => b.line === 1)
    expect(bar, `小节线 @2000 应在场（现有 ${JSON.stringify(r.barLines)}）`).toBeDefined()
    // 官方默认小节线（`DefaultBarLine.cs`，20j D408）：线锚在中心、离时刻位置 0.5 个逻辑单位（Down 在上方、Up 在下方）。
    close(bar!.y, g.yOf(logicalYAt(direction, 8, 2000, r.trackTimeMs)) + (direction === 'down' ? -0.5 : 0.5) * g.gs, 0.01, '小节线 y')

    await seekPaused(page, 8000)
    r = await readScroll(page)
    const hold = r.holds.find((h) => h.index === 3)
    expect(hold, `列 2 的短长条应在场（现有 ${JSON.stringify(r.holds.map((h) => h.index))}）`).toBeDefined()
    const headY = g.yOf(logicalYAt(direction, 8, NOTE.shortHeadMs, r.trackTimeMs))
    const tailY = g.yOf(logicalYAt(direction, 8, NOTE.shortTailMs, r.trackTimeMs))
    close(hold!.headY, headY, 0.01, '长条头 y')
    close(hold!.tailY, tailY, 0.01, '长条尾 y')
    // 内置外观的长条（20j，官方 Argon）：头、尾都是高 42 的音符件，各自锚在时刻所在的那条边上；
    // Down 身从尾件的上沿（尾底边 − 42）铺到头件的中线（头底边 − 21），Up 身从头件的中线（头顶边 + 21）铺到尾件的下沿（尾顶边 + 42）。
    if (direction === 'down') {
      close(hold!.bodyTopY, tailY - 42 * g.gs, 0.01, '长条身顶边')
      close(hold!.bodyHeight, headY - 21 * g.gs - (tailY - 42 * g.gs), 0.01, '长条身高度')
    } else {
      close(hold!.bodyTopY, headY + 21 * g.gs, 0.01, '长条身顶边')
      close(hold!.bodyHeight, tailY + 42 * g.gs - (headY + 21 * g.gs), 0.01, '长条身高度')
    }
    expect([hold!.headScaleSign, hold!.tailScaleSign, hold!.bodyScaleSign], '内置外观：头尾整体镜像，身是纯色矩形不翻').toEqual([sign, sign, 1])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---- 时值染色（读数 + 像素） ----

interface ColumnLite {
  readonly stage: number
  readonly localColumn: number
  readonly x: number
  readonly width: number
}

/** 截图里指定列的 x 范围内、满足 `match` 的像素：数量与 y 的质心、范围（舞台内 CSS 像素）；`rows` 给出时只数这个 y 范围（含两端）里的像素。 */
async function probeColour(page: Page, column: number, match: (r: number, g: number, b: number) => boolean, rows?: { from: number; to: number }): Promise<{ count: number; centroidY: number; minY: number; maxY: number }> {
  const cols = (await page.evaluate(() => (window as unknown as { __owManiaColumns: () => unknown }).__owManiaColumns())) as ColumnLite[]
  const col = cols.find((c) => c.stage === 0 && c.localColumn === column)
  expect(col, `列 ${column} 应在读数里`).toBeDefined()
  const bytes = await page.getByTestId('playfield-stage').screenshot()
  const png = decodePng(bytes)
  const size = await page.getByTestId('playfield-stage').evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  const sx = png.width / size.width
  const sy = png.height / size.height
  let count = 0
  let sum = 0
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const pyFrom = rows ? Math.max(0, Math.ceil(rows.from * sy)) : 0
  const pyTo = rows ? Math.min(png.height - 1, Math.floor(rows.to * sy)) : png.height - 1
  for (let py = pyFrom; py <= pyTo; py++) {
    for (let px = Math.round(col!.x * sx); px <= Math.round((col!.x + col!.width) * sx); px++) {
      const p = png.getPixel(px, py)
      if (p[3] < 200 || !match(p[0], p[1], p[2])) continue
      count++
      sum += py / sy
      minY = Math.min(minY, py / sy)
      maxY = Math.max(maxY, py / sy)
    }
  }
  return { count, centroidY: count > 0 ? sum / count : Number.NaN, minY, maxY }
}

const isBlue = (r: number, g: number, b: number): boolean => b >= 150 && b - r >= 60 && b - g >= 20
const isRed = (r: number, g: number, b: number): boolean => r >= 150 && r - g >= 60 && r - b >= 40

for (const direction of ['down', 'up'] as const) {
  test(`时值染色开（方向 ${direction}）：单点与长条头尾按各自的节拍分数着色、长条身不上色；画面里该颜色的像素落在读数的 y 上`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await openSettings(page)
    await setTimingColouring(page, true)
    if (direction === 'up') await setScrollDirection(page, 'up')
    await closeSettings(page)
    await importOszAndStart(page, buildOsz20b(`fixture-20b-colour-${direction}`))
    await pauseOnce(page)
    const g = await geometryOf(page)

    await seekPaused(page, 1000)
    let r = await readScroll(page)
    expect(r.timingColouring).toBe(true)
    // 列 0 的单点在 1125（1/4 拍 → 除数 4，蓝），列 1 的单点在 1250（1/2 拍 → 除数 2，红）；色值是本仓自选（beatDivisorColour.ts），分组照官方。
    const tap0 = r.taps.find((t) => t.index === 0)!
    const tap1 = r.taps.find((t) => t.index === 1)!
    expect(tap0.tint).toBe(0x4d8cff)
    expect(tap1.tint).toBe(0xe0435c)
    // 内置外观（20j，Argon）：音符 = 槽位色的身体 × 节拍色（官方乘法），白色的帽条与 V 形图标 × 节拍色 = 节拍色本身。
    // 列 0（黄 0xe6bd37）× 蓝 0x4d8cff：身体乘成暗绿，蓝色像素只有帽条与图标；列 1（橙 0xef7f34）× 红 0xe0435c：身体整块偏红。
    // 音符锚在时刻所在的那条边上（Down 底边、Up 顶边，读数里的 y 就是它），音符高 42：像素的一端贴着读数的 y，另一端不超出 42 个单位。
    const noteHeight = 42 * g.gs
    const checkWithinNote = (probe: { count: number; minY: number; maxY: number }, y: number, label: string): void => {
      if (direction === 'down') {
        close(probe.maxY, y, 2.5, `${label}：下界贴音符底边`)
        expect(probe.minY, `${label}：上界不超出音符`).toBeGreaterThanOrEqual(y - noteHeight - 2)
      } else {
        close(probe.minY, y, 2.5, `${label}：上界贴音符顶边`)
        expect(probe.maxY, `${label}：下界不超出音符`).toBeLessThanOrEqual(y + noteHeight + 2)
      }
    }
    // 只数音符区：键区（槽位色，列 1 的橙色也满足「红」）与判定条在判定线一侧，不在这一段里（出生侧一半 = 离判定线 36 个逻辑单位以外）。
    const rows = direction === 'down' ? { from: 0, to: g.yOf(628 - 36) } : { from: g.yOf(140 + 36), to: Number.POSITIVE_INFINITY }
    const blue = await probeColour(page, 0, isBlue, rows)
    expect(blue.count, '列 0 应画出蓝色像素').toBeGreaterThan(50)
    checkWithinNote(blue, tap0.y, '蓝色像素')
    const red = await probeColour(page, 1, isRed, rows)
    expect(red.count, '列 1 应画出红色像素').toBeGreaterThan(50)
    checkWithinNote(red, tap1.y, '红色像素')

    await seekPaused(page, 8000)
    r = await readScroll(page)
    const hold = r.holds.find((h) => h.index === 3)!
    // 头 8250（1/2 拍，红）；尾 8625（距 8500 是 1/4 拍，蓝）；身不乘节拍色（官方 DrawableHoldNoteBody 不读这个设置），
    // 是列 2（粉 0xe05ca9）槽位色的 Darken(0.6)：224 / 1.6 = 140、92 / 1.6 = 57.5 → 58、169 / 1.6 = 105.6 → 106，即 0x8c3a6a。
    expect(hold.headTint).toBe(0xe0435c)
    expect(hold.tailTint).toBe(0x4d8cff)
    expect(hold.bodyTint).toBe(0x8c3a6a)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---- 长条按住高光 ----

const outSine = (p: number): number => Math.sin((p * Math.PI) / 2)
const inSine = (p: number): number => 1 - Math.cos((p * Math.PI) / 2)

/** 官方 `ArgonHoldNoteHittingLayer.cs:42-48`：首次按下（起始 alpha 0），按下后等到下一个 160 的倍数，之后每 80 ms 一段。 */
function layerAlphaAt(t: number, pressTime: number): number {
  const start = pressTime + (160 - (pressTime % 160))
  if (t < start) return 0
  const q = t - start
  const k = Math.floor(q / 160)
  const p = q - 160 * k
  if (p < 80) {
    const from = k === 0 ? 0 : 0.5
    return from + (1 - from) * outSine(p / 80)
  }
  return 1 - 0.5 * inSine((p - 80) / 80)
}

interface HighlightSample {
  readonly t: number
  readonly layerAlpha: number
  readonly alpha: number
  readonly visible: boolean
  readonly tint: number
  readonly pressTime: number | null
  readonly releaseTime: number | null
  readonly headTint: number
}

/** 页内用 rAF 逐帧采样长条（索引 2）的高光读数；同一渲染帧只记一次（读数自带那一帧的游玩时刻）。 */
async function sampleHighlight(page: Page, durationMs: number): Promise<HighlightSample[]> {
  return page.evaluate(
    (duration) =>
      new Promise<HighlightSample[]>((resolve) => {
        const fn = (window as unknown as { __owManiaScroll: () => { trackTimeMs: number; holds: Array<{ index: number; headTint: number; highlight: Omit<HighlightSample, 't' | 'headTint'> }> } }).__owManiaScroll
        const out: HighlightSample[] = []
        const started = performance.now()
        let last = Number.NaN
        const tick = (): void => {
          const r = fn()
          if (r.trackTimeMs !== last) {
            last = r.trackTimeMs
            const hold = r.holds.find((h) => h.index === 2)
            if (hold) out.push({ t: r.trackTimeMs, headTint: hold.headTint, ...hold.highlight })
          }
          if (performance.now() - started < duration) requestAnimationFrame(tick)
          else resolve(out)
        }
        tick()
      }),
    durationMs,
  )
}

for (const colouring of [false, true]) {
  test(`长条高光（时值染色${colouring ? '开' : '关'}）：按下后等到下一个 160 ms 倍数才开始，80 ms 一段、160 ms 一周期，逐帧等于算式；松手后线性淡出 80 ms`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    if (colouring) {
      await openSettings(page)
      await setTimingColouring(page, true)
      await closeSettings(page)
    }
    await importOszAndStart(page, buildOsz20b(`fixture-20b-highlight-${colouring ? 'on' : 'off'}`))

    // 列 0 的长条头在 3250：到点附近按下并保持（真实按键）。高光的时刻全部取渲染器读数里的 pressTime / releaseTime，
    // 不依赖按键落在哪一毫秒；只要落在判定窗里（OD 5 的 Meh 窗 ±136 ms）长条头就被接住、进入按住状态。
    await waitUntilTrackTime(page, NOTE.longHeadMs - 20)
    // 96：「按下时刻」另外读按键事件自己的游玩时刻（页内 keydown 捕获监听里读 `__owCurrentTrackTimeMs`），不拿渲染器「第一帧看到按住」的时刻去和长条头比 40 ms
    // （`ManiaPlayfieldRenderer.ts:2120-2140` 的 pressTime 是渲染这一帧的游玩时刻：按键往返 + 输入处理 + 最多一帧，本机 `--gpu` 帧 31 ms，改前本机 16 条红 3 条）。
    await page.evaluate(() => {
      const w = window as unknown as { __owCurrentTrackTimeMs: () => number; __ow20bKeyAt?: number }
      w.__ow20bKeyAt = undefined
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'd' && w.__ow20bKeyAt === undefined) w.__ow20bKeyAt = w.__owCurrentTrackTimeMs()
        },
        true,
      )
    })
    await page.keyboard.down('d')
    const held = await sampleHighlight(page, 900)
    await page.keyboard.up('d')
    const faded = await sampleHighlight(page, 300)

    // ---- 按住期：逐帧等于算式 ----
    const pressTime = held.find((s) => s.pressTime !== null)?.pressTime
    expect(pressTime, '按住期应当读到按下时刻').toBeDefined()
    const press = pressTime as number
    const keyAt = await page.evaluate(() => (window as unknown as { __ow20bKeyAt?: number }).__ow20bKeyAt)
    expect(keyAt, '页内读到了按键事件的游玩时刻').toBeDefined()
    // 按键事件落在长条头的判定窗里（OD 5 的 Meh 窗 ±136 ms）：头被接住、进入按住状态，后面的高光读数才成立（这条是原来 ±40 ms 想守的前提，往返延迟不该让它红）。
    close(keyAt as number, NOTE.longHeadMs, 136, '按键事件的游玩时刻应落在长条头的判定窗里')
    // 渲染器读到的按下时刻（pressTime）= 按键之后的第一个渲染帧：不早于按键事件，至多晚 2 帧（输入处理 + 一帧量化）再留 20 ms。
    const gaps = held.slice(1).map((s, i) => s.t - held[i]!.t).sort((a, b) => a - b)
    const frameGap = gaps[Math.floor(gaps.length / 2)] ?? 17
    const lag = press - (keyAt as number)
    test.info().annotations.push({ type: '20b-press-lag', description: JSON.stringify({ keyAt, press, lagMs: Math.round(lag * 10) / 10, frameGap: Math.round(frameGap * 10) / 10 }) })
    expect(lag, `渲染器读到的按下时刻不早于按键事件（差 ${lag.toFixed(1)} ms）`).toBeGreaterThanOrEqual(-2)
    expect(lag, `渲染器读到的按下时刻至多晚按键事件 2 帧 + 20 ms（差 ${lag.toFixed(1)} ms，帧间隔 ${frameGap.toFixed(1)} ms）`).toBeLessThanOrEqual(2 * frameGap + 20)
    const start = press + (160 - (press % 160))
    const steady = held.filter((s) => s.releaseTime === null && s.t >= start)
    expect(steady.length, `起点 ${start} 之后至少采到 15 帧（共 ${held.length} 帧，按下 ${press}）`).toBeGreaterThan(15)
    for (const s of held.filter((x) => x.releaseTime === null)) {
      const layer = layerAlphaAt(s.t, press)
      close(s.layerAlpha, layer, 1e-6, `t=${s.t.toFixed(1)} 的层 alpha`)
      close(s.alpha, 0.3 * layer, 1e-6, `t=${s.t.toFixed(1)} 的精灵不透明度`)
      if (layer > 0.01) {
        expect(s.visible, `t=${s.t.toFixed(1)} 层 alpha ${layer} 应当可见`).toBe(true)
        // 高光颜色 = 列的槽位色 Lighten(0.2)，不随时值着色变（官方 `ArgonHoldNoteHittingLayer` 绑的是 holdNote.AccentColour）：
        // 列 0 是黄 0xe6bd37，各通道 × 1.2：230 → 255（夹住）、189 → 227、55 → 66，即 0xffe342；开时头的节拍色仍是 0xe0435c，高光不跟。
        expect(s.tint, `t=${s.t.toFixed(1)} 高光色`).toBe(0xffe342)
        expect(s.headTint).toBe(colouring ? 0xe0435c : 0xffffff)
      }
    }
    // 起点之前层 alpha 保持 0；起点之后确实在起伏：峰值 1、谷值 0.5（不是常数）。
    expect(Math.max(...held.filter((s) => s.t < start).map((s) => s.layerAlpha), 0), '起点之前').toBe(0)
    // 帧间隔约 16.7 ms，离峰、谷最近的一帧至多差 8.4 ms：该处值约 0.99、0.58，所以界取 0.9 与 0.65。
    expect(Math.max(...steady.map((s) => s.layerAlpha)), '峰值').toBeGreaterThan(0.9)
    expect(Math.min(...steady.map((s) => s.layerAlpha)), '谷值').toBeLessThan(0.65)
    // 周期 160 ms：峰值帧（层 alpha > 0.99，只在峰值 ±10.3 ms 内）的时刻对 160 取余，都聚在 起点 + 80 的相位上。
    for (const s of steady.filter((x) => x.layerAlpha > 0.99)) {
      const offset = (((s.t - (start + 80)) % 160) + 160) % 160
      expect(Math.min(offset, 160 - offset), `峰值帧 t=${s.t.toFixed(1)} 距峰值相位`).toBeLessThan(11)
    }

    // ---- 松手：线性淡出 80 ms ----
    const releaseTime = faded.find((s) => s.releaseTime !== null)?.releaseTime
    expect(releaseTime, '松手后应当读到松手时刻').toBeDefined()
    const release = releaseTime as number
    const fromRelease = faded.filter((s) => s.releaseTime !== null)
    // 松手那一帧的值 = 淡出的起点；采样可能漏掉那一帧，所以从第一条读数反推起点：值 / (1 − 已淡出的比例)。
    const first = fromRelease.find((s) => s.t >= release)!
    const fromAlpha = first.layerAlpha / Math.max(1e-9, 1 - (first.t - release) / 80)
    expect(fromAlpha, '淡出起点（松手时的层 alpha）在稳态的谷、峰之间').toBeGreaterThanOrEqual(0.5 - 0.05)
    expect(fromAlpha).toBeLessThanOrEqual(1 + 1e-6)
    for (const s of fromRelease.filter((x) => x.t < release + 80)) {
      close(s.layerAlpha, fromAlpha * (1 - (s.t - release) / 80), 1e-6, `松手后 t=${s.t.toFixed(1)} 的层 alpha`)
    }
    const done = fromRelease.filter((s) => s.t >= release + 80)
    expect(done.length, '采样应覆盖淡出结束之后').toBeGreaterThan(3)
    for (const s of done) {
      expect(s.layerAlpha).toBe(0)
      expect(s.visible, '淡完不可见').toBe(false)
    }
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---- 持久化 ----

test('持久化：设置页改成 速度 12.5 / 上行 / 时值染色开，刷新后设置页读回，开局读数也是它们', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await setScrollSpeed(page, 12.5)
  await setScrollDirection(page, 'up')
  await setTimingColouring(page, true)
  await expect(page.getByTestId('settings-mania-scroll-speed-value')).toHaveText('918ms（速度 12.5）')
  await closeSettings(page)
  await page.waitForTimeout(600) // 持久化防抖 300 ms
  await reloadToSongSelect(page)
  await openSettings(page)
  await expect(page.getByTestId('settings-mania-scroll-speed')).toHaveValue('12.5')
  await expect(page.getByTestId('settings-mania-scroll-direction')).toHaveAttribute('data-value', 'up')
  await expect(page.getByTestId('settings-mania-timing-colouring-toggle')).toBeChecked()
  await closeSettings(page)
  await importOszAndStart(page, buildOsz20b('fixture-20b-persist'))
  const r = await readScroll(page)
  expect(r.speed).toBe(12.5)
  expect(r.direction).toBe('up')
  expect(r.timingColouring).toBe(true)
  close(r.timeRangeMs, timeRangeFor(12.5), 1e-3, '时间跨度')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
