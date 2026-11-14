// 48i：mania 的内容框照官方填满画布（Minimum 支），双舞台在两等分格里各自居中。
//
// 复跑：`node tools/local/e2e.mjs c-mania 42680 --gpu tests/48i-mania-frame-fill.spec.ts`。
//
// 真实入口：选歌页导入 `.osz` 开局（内置外观 = Argon，不导皮肤）；视口在进页面之前设好。
// 读数：`window.__owManiaArgon()`（舞台内容框上下沿、判定线，画布像素）与 `window.__owManiaColumns()`（每列列背景矩形与所属舞台）。
// 期望值本文件手写，不 import 生产模块的公式（官方 pinned-b11b274d；框架 pinned-framework-2026.629.0）：
//   - `ManiaPlayfieldAdjustmentContainer.cs:54-60` + `DrawSizePreservingFillContainer.cs:44-70`：缩放 = min(W/1024, H/768)，内容框 = 画布 / 缩放，不留边；
//   - 内置外观舞台上下各留 30、判定线在舞台下沿之上 110（`ManiaArgonSkinTransformer.cs:146-148`、`Stage.cs:38`）；
//   - `ManiaPlayfield.cs:63-80` 一行的 GridContainer 把内容框宽等分成两格，`Stage.cs:70-73` 舞台在自己那格里居中 → 舞台中心 = 画布宽的 1/4 与 3/4。

import { test, expect, type Page } from '@playwright/test'
import type { ManiaArgonReading, ManiaColumnReading } from '../src/modes/mania/ManiaPlayfieldRenderer.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { decodePng } from './helpers/skin39c-mania'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'
import { buildOsz20b, importOszAndStart } from './helpers/maniaScroll20b'

test.setTimeout(120_000)

const close = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

async function stageBox(page: Page): Promise<{ width: number; height: number }> {
  return page.getByTestId('playfield-stage').evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
}

async function readArgon(page: Page): Promise<ManiaArgonReading> {
  const r = await page.evaluate(() => (window as unknown as { __owManiaArgon?: () => unknown }).__owManiaArgon?.() ?? null)
  expect(r, '渲染器应当已经把 window.__owManiaArgon 装上').not.toBeNull()
  return r as ManiaArgonReading
}

async function readColumns(page: Page): Promise<readonly ManiaColumnReading[]> {
  const r = await page.evaluate(() => (window as unknown as { __owManiaColumns?: () => unknown }).__owManiaColumns?.() ?? null)
  expect(r, '渲染器应当已经把 window.__owManiaColumns 装上').not.toBeNull()
  return r as readonly ManiaColumnReading[]
}

/** 每个舞台的水平中心（画布像素）：取它各列列背景矩形的最左、最右。 */
function stageCentres(cols: readonly ManiaColumnReading[]): number[] {
  return [0, 1].map((s) => {
    const own = cols.filter((c) => c.stage === s)
    if (own.length === 0) return Number.NaN
    return (Math.min(...own.map((c) => c.x)) + Math.max(...own.map((c) => c.x + c.width))) / 2
  })
}

/** 原生 12K（`CircleSize:12`，官方 `ManiaBeatmapConverter` 对半拆成两个 6 键舞台）：每舞台一个音符，末尾一个远端音符推迟谱面结束。 */
function osz12k(name: string): Buffer {
  const xOf = (column: number): number => Math.round((512 / 12) * (column + 0.5))
  const notes = [
    `${xOf(0)},192,3000,1,0,0:0:0:0:`,
    `${xOf(6)},192,3200,1,0,0:0:0:0:`,
    `${xOf(11)},192,40000,1,0,0:0:0:0:`,
  ].join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:48i dual stage
TitleUnicode:48i dual stage
Artist:48i
ArtistUnicode:48i
Creator:48i
Version:12K
Tags:
BeatmapID:0
BeatmapSetID:-48901

[Difficulty]
HPDrainRate:0
CircleSize:12
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${notes}
`
  return buildOsz22h4(name, osu, 45_000)
}

async function startAt(page: Page, viewport: { width: number; height: number }, osz: Buffer): Promise<void> {
  await page.setViewportSize(viewport)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, osz)
  await pauseOnce(page)
}

// ---- 单舞台：内容框填满画布 ----

test('1280×1024 单舞台（内置外观）：缩放 1.25、内容框 1024×819.2，舞台带上下缘 37.5 / 986.5 px，判定线 849 px，舞台水平居中', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startAt(page, { width: 1280, height: 1024 }, buildOsz20b('fixture-48i-1280x1024'))
  expect(await stageBox(page), '播放区铺满视口').toEqual({ width: 1280, height: 1024 })
  // 手算：缩放 = min(1280/1024, 1024/768) = 1.25；内容框高 1024 / 1.25 = 819.2；舞台带 [30, 819.2 − 30] × 1.25 = [37.5, 986.5]；
  // 判定线 (819.2 − 30 − 110) × 1.25 = 849；滚动长度 (819.2 − 30 − 30 − 110) × 1.25 = 811.5。
  // 改前（1024×768 的框居中、上下各留 32 px）：舞台带 [69.5, 954.5]、判定线 817。
  const a = await readArgon(page)
  expect(a.active, '没导入皮肤：Argon 路径').toBe(true)
  close(a.stageTopY, 37.5, 0.01, '舞台带上缘')
  close(a.stageBottomY, 986.5, 0.01, '舞台带下缘')
  close(a.hitLineY, 849, 0.01, '判定线')
  close(a.scrollLength, 811.5, 0.01, '滚动长度')
  const [centre] = stageCentres(await readColumns(page))
  close(centre!, 640, 0.5, '舞台中心 x')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('1920×1080 单舞台（内置外观，回归）：内容框高仍是 768，舞台几何与改前一致', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startAt(page, { width: 1920, height: 1080 }, buildOsz20b('fixture-48i-1920x1080'))
  expect(await stageBox(page), '播放区铺满视口').toEqual({ width: 1920, height: 1080 })
  // 手算：缩放 = min(1920/1024, 1080/768) = 1.40625；内容框 1365.33×768；舞台带 [30, 738] × 1.40625 = [42.1875, 1037.8125]；判定线 628 × 1.40625 = 883.125。
  const a = await readArgon(page)
  close(a.stageTopY, 42.1875, 0.01, '舞台带上缘')
  close(a.stageBottomY, 1037.8125, 0.01, '舞台带下缘')
  close(a.hitLineY, 883.125, 0.01, '判定线')
  close(a.scrollLength, 598 * 1.40625, 0.01, '滚动长度')
  const [centre] = stageCentres(await readColumns(page))
  close(centre!, 960, 0.5, '舞台中心 x')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- 双舞台：两等分格里各自居中 ----

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const) {
  test(`原生 12K 双舞台 ${viewport.width}×${viewport.height}（内置外观）：两个舞台中心在画布宽的 1/4 与 3/4，每个舞台 6 列`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAt(page, viewport, osz12k(`fixture-48i-12k-${viewport.width}`))
    const box = await stageBox(page)
    expect(box, '播放区铺满视口').toEqual(viewport)
    const cols = await readColumns(page)
    expect(cols.filter((c) => c.stage === 0), '舞台 0 有 6 列').toHaveLength(6)
    expect(cols.filter((c) => c.stage === 1), '舞台 1 有 6 列').toHaveLength(6)
    // 手算（1280×720）：缩放 0.9375，内容框宽 1365.33，格宽 682.67，舞台中心 341.33 与 1024 单位 → 320 与 960 px；1920×1080 → 480 与 1440 px。
    // 改前（两舞台各宽 6 × 62 = 372、中间隔 60、整体在 1024 宽的框里居中，框左缘 160 px）：舞台中心 296 与 728 单位 → 1280×720 时 437.5 与 842.5 px。
    const [c0, c1] = stageCentres(cols)
    close(c0!, viewport.width / 4, 0.5, '舞台 0 中心 x')
    close(c1!, (viewport.width * 3) / 4, 0.5, '舞台 1 中心 x')
    // 每列宽 60 × 缩放，与单舞台相同（双舞台只改舞台的水平位置）。
    const gs = Math.min(viewport.width / 1024, viewport.height / 768)
    for (const c of cols) close(c.width, 60 * gs, 0.01, `列 ${c.column} 宽`)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---- 音符帽：600×900、二倍像素下帽条上没有对角细线（像素） ----

interface TapReading {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

test.describe('二倍像素', () => {
  test.use({ viewport: { width: 600, height: 900 }, deviceScaleFactor: 2 })

  test('600×900、DPR 2（内置外观）：单点的帽条内部全是帽色（白），没有音符身透上来的对角细线', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAt(page, { width: 600, height: 900 }, buildOsz20b('fixture-48i-600x900'))
    await seekPaused(page, 900)
    const taps = await page.evaluate(
      () => (window as unknown as { __owManiaScroll?: () => { taps: TapReading[] } }).__owManiaScroll?.().taps ?? [],
    )
    expect(taps.length, '900 ms 时画面里至少有一个单点').toBeGreaterThan(0)
    const stage = page.getByTestId('playfield-stage')
    const png = decodePng(await stage.screenshot())
    const box = await stageBox(page)
    const sx = png.width / box.width
    const sy = png.height / box.height
    expect(sx, '截图是二倍像素').toBeCloseTo(2, 5)
    // 帽条（`ArgonNotePiece.cs`）：音符底边往上 6.8 单位高、整宽、圆头半径 3.4，颜色 = 白 × 节拍色（时值着色关 → 白）。
    // 只看条的内部：上下各让 1.2 单位、左右各让 3.4 + 1.2 单位（避开抗锯齿的边和圆头）。改前这块里有一条约 14 设备像素长的对角线（音符身的色透上来）。
    const offenders: string[] = []
    for (const tap of taps) {
      const gs = tap.width / 60
      const top = tap.y - (6.8 - 1.2) * gs
      const bottom = tap.y - 1.2 * gs
      const left = tap.x - (30 - 4.6) * gs
      const right = tap.x + (30 - 4.6) * gs
      for (let py = Math.ceil(top * sy); py < Math.floor(bottom * sy); py++) {
        for (let px = Math.ceil(left * sx); px < Math.floor(right * sx); px++) {
          const [r, g, b] = png.getPixel(px, py)
          if (Math.min(r, g, b) < 252) offenders.push(`单点 ${tap.index} 设备像素 (${px}, ${py}) = ${r},${g},${b}`)
        }
      }
    }
    expect(offenders, `帽条内部不是白色的设备像素：\n${offenders.slice(0, 20).join('\n')}`).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
