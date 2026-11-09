// 39e：皮肤位图数字字体——osu 命中圈数字、catch 接盘区连击数（taiko 摇铃数字挂载后的端到端归 39j）。见 `.scratch/rebuild/issues/39e-skin-number-fonts.md`。
//
// 夹具自造：每个数字一块互不相同的纯色字形（`default-N.png` / `score-N.png`，32×48，ASCII 文件名），
// 所以「画布上这个位置是不是皮肤字形、是哪个数字」读真实渲染出来的像素就能分清，不靠 DOM / CSS。
// 数字行的位置、字形包围盒从测试钩子 `window.__owLegacyGlyphs()` 读（它读的是真实 Pixi 精灵的世界包围盒，不是公式副本）；
// 像素在同一张截图上核对（钩子说「这里有数字 3」，像素必须真的是数字 3 的颜色），尺寸与间距用像素扫描量、对照官方公式手算的期望。
//
// 官方出处（pinned-b11b274d）：命中圈数字 `LegacyMainCirclePiece.cs:151`、`OsuLegacySkinTransformer.cs:259`（整体 0.8 倍）；
// 字距 `LegacySpriteText.cs:55`（-Overlap）、`LegacySkinExtensions.cs:153-154,179-180`（缺省前缀 default、缺省字距 -2）；
// catch 连击数 `CatchComboDisplay.cs`、`LegacyCatchComboCounter.cs`、`CatcherArea.cs:49-57`、`CatchLegacySkinTransformer.cs:23`（逐层 HasFont）。
// 变换时序（缩放、淡出、爆开副本）由 `src/modes/catch/legacyCatchComboCounter.test.mts` 钉死，这里读它在真实页面里的结果。
//
// 暂停态 seek 是确定性的（同步重放，不吃真实时间），截图前关掉暂停菜单的半透明壳（只影响它自己的绘制）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { buildSolidColorPng, decodePng, dataUriToBytes, waitForStartClickable } from './helpers/skin39c-catch'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { computeTransform, toCanvas, CATCHER_LINE_Y } from '../src/modes/catch/CatchPlayfieldRenderer.ts'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

// ---------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------

type Rgb = readonly [number, number, number]

/** 数字 0-9 各一个纯色：彼此、以及与背景、内置圈身的颜色都分得开。 */
const DIGIT_RGB: readonly Rgb[] = [
  [255, 0, 0],
  [0, 200, 0],
  [0, 0, 255],
  [255, 255, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [128, 0, 255],
  [0, 128, 128],
  [128, 128, 0],
]
/** 另一套（顺序反过来）：两层都有字体时分得出字形取自哪一层。 */
const DIGIT_RGB_ALT: readonly Rgb[] = [...DIGIT_RGB].reverse()

const GLYPH_W = 32
const GLYPH_H = 48

function digitFiles(prefix: string, colours: readonly Rgb[] = DIGIT_RGB): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (let n = 0; n < 10; n++) out[`${prefix}-${n}.png`] = buildSolidColorPng(GLYPH_W, GLYPH_H, [colours[n]![0], colours[n]![1], colours[n]![2], 255])
  return out
}

function buildOsk(files: Record<string, Uint8Array>, iniText = '[General]\nName: 39e fixture\n'): Buffer {
  return Buffer.from(zipSync({ 'skin.ini': new TextEncoder().encode(iniText), ...files }))
}

function buildOsz(osuText: string, setId: number, audioMs: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const audio = dataUriToBytes(synthSoundDataUri({ durationMs: audioMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.02 }))
  const header = osuText.replace('{SET}', String(setId))
  return Buffer.from(zipSync({ 'fixture-39e.osu': new TextEncoder().encode(header), 'audio.wav': audio, ...extraFiles }))
}

const OSU_HEADER = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:39e Fixture
TitleUnicode:39e Fixture
Artist:39e
ArtistUnicode:39e
Creator:39e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-{SET}

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
`

/** 同一连击 12 个圈（@8000、8050…8550，网格摆开不重叠），再一个新连击的圈（@8600）。AR 5：t = 7950 时全部完全不透明。 */
function osuComboMap(setId: number): Buffer {
  const lines: string[] = []
  for (let i = 0; i < 12; i++) {
    const col = i % 4
    const row = Math.floor(i / 4)
    lines.push(`${90 + col * 110},${80 + row * 100},${8000 + i * 50},${i === 0 ? 5 : 1},0,0:0:0:0:`)
  }
  lines.push(`${90 + 4 * 110},${80 + 100},8600,5,0,0:0:0:0:`)
  return buildOsz(OSU_HEADER + lines.join('\n') + '\n', setId, 12000)
}

const CATCH_HEADER = OSU_HEADER.replace('Mode: 0', 'Mode: 2').replace('ApproachRate:5', 'ApproachRate:9').replace('CircleSize:5', 'CircleSize:4')

/** 三个接住的果实（x = 256 = 接盘初始位置）@6000 / 6100 / 6200，再一个远处的 @30000 撑住曲目长度。 */
function catchThreeMap(setId: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const lines = ['256,100,6000,5,0,0:0:0:0:', '256,100,6100,1,0,0:0:0:0:', '256,100,6200,1,0,0:0:0:0:', '256,100,30000,5,0,0:0:0:0:']
  return buildOsz(CATCH_HEADER + lines.join('\n') + '\n', setId, 32000, extraFiles)
}

/** 每 100ms 一个接住的果实，3000 → 38000：连击数一直在涨，根不会自己淡出，HUD 的淡入淡出才读得出来。 */
function catchStreamMap(setId: number, extraFiles: Record<string, Uint8Array> = {}): Buffer {
  const lines: string[] = []
  for (let t = 3000; t <= 38000; t += 100) lines.push(`256,100,${t},${t === 3000 ? 5 : 1},0,0:0:0:0:`)
  return buildOsz(CATCH_HEADER + lines.join('\n') + '\n', setId, 40000, extraFiles)
}

// ---------------------------------------------------------------------
// 驱动
// ---------------------------------------------------------------------

async function importSkinViaSettings(page: Page, osk: Buffer, options: { beatmapSkins?: boolean } = {}): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  if (osk.length > 0) {
    await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39e.osk', mimeType: 'application/octet-stream', buffer: osk })
    await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  }
  if (options.beatmapSkins === false) await page.getByTestId('settings-beatmap-skins-toggle').uncheck()
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39e.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 暂停并把暂停菜单的半透明壳藏掉（它是 `.stage` 的兄弟节点，只影响自己的绘制）。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { visibility: hidden !important; }' })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await waitForNextRenderFrame(page)
}

async function seekPaused(page: Page, targetMs: number): Promise<void> {
  await seekToTrackTime(page, targetMs)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
}

interface StageBox {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

async function getStageBox(page: Page): Promise<StageBox> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

interface GlyphReading {
  readonly mount: string
  readonly key: string
  readonly kind: 'glyphs' | 'builtin'
  readonly text: string
  readonly alpha: number
  readonly scale: number
  readonly glyphs: readonly { readonly textureName: string; readonly bounds: { x: number; y: number; width: number; height: number } }[]
  readonly bounds: { x: number; y: number; width: number; height: number } | null
}

async function readGlyphs(page: Page): Promise<{ mode: string; entries: GlyphReading[] }> {
  const snapshot = await page.evaluate(() => {
    const fn = (window as unknown as { __owLegacyGlyphs?: () => unknown }).__owLegacyGlyphs
    return fn ? fn() : null
  })
  expect(snapshot, '渲染器应当已经把 __owLegacyGlyphs 装到 window 上').not.toBeNull()
  return snapshot as { mode: string; entries: GlyphReading[] }
}

type Png = ReturnType<typeof decodePng>

async function shot(page: Page): Promise<Png> {
  return decodePng(await page.screenshot())
}

function isColour(pixel: [number, number, number, number], rgb: Rgb, tolerance = 10): boolean {
  return Math.abs(pixel[0] - rgb[0]) <= tolerance && Math.abs(pixel[1] - rgb[1]) <= tolerance && Math.abs(pixel[2] - rgb[2]) <= tolerance
}

/** 字形包围盒中心在整页截图里的像素（画布像素 + 舞台在页面里的偏移）。 */
function pixelAtCentre(png: Png, stage: StageBox, bounds: { x: number; y: number; width: number; height: number }): [number, number, number, number] {
  return png.getPixel(Math.round(stage.left + bounds.x + bounds.width / 2), Math.round(stage.top + bounds.y + bounds.height / 2))
}

/** 沿 `y` 这一行，从 `fromX` 起（含）第一个颜色匹配 `rgb` 的 x；`limit` 内找不到返回 null。 */
function firstMatchX(png: Png, y: number, fromX: number, rgb: Rgb, limit = 200): number | null {
  for (let x = fromX; x < fromX + limit; x++) if (isColour(png.getPixel(x, y), rgb)) return x
  return null
}

/** 以 (x, y) 为中心的一段连续同色像素的左右边缘（含）：从中心向两侧找。 */
function runExtent(png: Png, x: number, y: number, rgb: Rgb): { left: number; right: number } {
  let left = x
  while (isColour(png.getPixel(left - 1, y), rgb)) left--
  let right = x
  while (isColour(png.getPixel(right + 1, y), rgb)) right++
  return { left, right }
}

function entryOf(entries: readonly GlyphReading[], mount: string, key?: string): GlyphReading {
  const found = entries.find((e) => e.mount === mount && (key === undefined || e.key === key))
  expect(found, `应有 ${mount}${key === undefined ? '' : ':' + key} 的读数（现有 ${entries.map((e) => `${e.mount}:${e.key}`).join(',') || '无'}）`).toBeTruthy()
  return found!
}

// ---------------------------------------------------------------------
// osu 命中圈数字
// ---------------------------------------------------------------------

test.describe('39e osu 命中圈数字', () => {
  test.setTimeout(120_000)

  test('内置外观：同一连击里第 n 个圈显示 n，新连击重新从 1 开始，超过 9 不回绕', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, osuComboMap(3901))
    await pauseGameplay(page)
    await seekPaused(page, 7950)
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('osu')
    const circles = entries.filter((e) => e.mount === 'hitCircle')
    expect(circles.length).toBe(13)
    expect(circles.every((e) => e.kind === 'builtin')).toBe(true)
    expect(circles.map((e) => e.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1'])
    expect(errors).toEqual([])
  })

  test('导入带数字图集的 .osk：圈上的数字像素来自皮肤字形，字形缩放 = 0.8 × 圈身缩放，字距按缺省 HitCircleOverlap（-2）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('default')))
    await importOszAndStart(page, osuComboMap(3902))
    await pauseGameplay(page)
    await seekPaused(page, 7950)
    const { entries } = await readGlyphs(page)
    const circles = entries.filter((e) => e.mount === 'hitCircle').sort((a, b) => Number(a.key) - Number(b.key))
    expect(circles.length).toBe(13)
    expect(circles.every((e) => e.kind === 'glyphs')).toBe(true)
    expect(circles.map((e) => e.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1'])

    const stage = await getStageBox(page)
    const png = await shot(page)
    // 每个字形精灵所在的像素就是对应数字的纯色
    for (const circle of circles) {
      expect(circle.glyphs.length).toBe(circle.text.length)
      circle.glyphs.forEach((glyph, i) => {
        const digit = Number(circle.text[i])
        expect(glyph.textureName).toBe(`default-${digit}`)
        const pixel = pixelAtCentre(png, stage, glyph.bounds)
        expect(isColour(pixel, DIGIT_RGB[digit]!), `圈 ${circle.key} 的数字 ${circle.text} 第 ${i} 位：中心像素 ${JSON.stringify(pixel)}，期望数字 ${digit} 的颜色 ${JSON.stringify(DIGIT_RGB[digit])}`).toBe(true)
      })
    }

    // 尺寸：数字 "1" 的字形宽 = 32 × 0.8 × (半径 / 64) × 画布缩放。半径读 ruleset（CS 5 → 32.01…），缩放用产品的玩法区变换。
    const radius = await page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { circleStates: { radius: number }[] } }).__owGameplayRuleset().circleStates[0]!.radius)
    const canvasScale = createOsuPlayfieldTransform(stage.width, stage.height).scale
    const unitPx = 0.8 * (radius / 64) * canvasScale
    const first = circles[0]!.glyphs[0]!.bounds
    const cx = Math.round(stage.left + first.x + first.width / 2)
    const cy = Math.round(stage.top + first.y + first.height / 2)
    const extent = runExtent(png, cx, cy, DIGIT_RGB[1]!)
    expect(Math.abs(extent.right - extent.left + 1 - GLYPH_W * unitPx), `数字 1 的字形宽：期望 ${GLYPH_W * unitPx}，量到 ${extent.right - extent.left + 1}`).toBeLessThanOrEqual(2)

    // 字距：第 12 个圈的 "12"，两个字形左边缘的间距 = (字形宽 - Overlap) × 单位 = (32 + 2) × 单位
    const twelve = circles[11]!
    const g1 = twelve.glyphs[0]!.bounds
    const rowY = Math.round(stage.top + g1.y + g1.height / 2)
    const startX = Math.round(stage.left + g1.x) - 8
    const left1 = firstMatchX(png, rowY, startX, DIGIT_RGB[1]!)
    const left2 = firstMatchX(png, rowY, startX, DIGIT_RGB[2]!)
    expect(left1).not.toBeNull()
    expect(left2).not.toBeNull()
    expect(Math.abs(left2! - left1! - (GLYPH_W + 2) * unitPx), `"12" 两字形左边缘间距：期望 ${(GLYPH_W + 2) * unitPx}，量到 ${left2! - left1!}`).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('HitCircleOverlap 变了字距跟着变：声明 12 → 两字形左边缘间距 = (32 - 12) × 单位', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('default'), '[General]\nName: 39e overlap\n\n[Fonts]\nHitCircleOverlap: 12\n'))
    await importOszAndStart(page, osuComboMap(3903))
    await pauseGameplay(page)
    await seekPaused(page, 7950)
    const { entries } = await readGlyphs(page)
    const twelve = entries.filter((e) => e.mount === 'hitCircle').sort((a, b) => Number(a.key) - Number(b.key))[11]!
    expect(twelve.text).toBe('12')
    const stage = await getStageBox(page)
    const png = await shot(page)
    const radius = await page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { circleStates: { radius: number }[] } }).__owGameplayRuleset().circleStates[0]!.radius)
    const unitPx = 0.8 * (radius / 64) * createOsuPlayfieldTransform(stage.width, stage.height).scale
    const g1 = twelve.glyphs[0]!.bounds
    const rowY = Math.round(stage.top + g1.y + g1.height / 2)
    const startX = Math.round(stage.left + g1.x) - 8
    const left1 = firstMatchX(png, rowY, startX, DIGIT_RGB[1]!)
    const left2 = firstMatchX(png, rowY, startX, DIGIT_RGB[2]!)
    expect(left1).not.toBeNull()
    expect(left2).not.toBeNull()
    expect(Math.abs(left2! - left1! - (GLYPH_W - 12) * unitPx), `"12" 两字形左边缘间距：期望 ${(GLYPH_W - 12) * unitPx}，量到 ${left2! - left1!}`).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------
// catch 接盘区连击数
// ---------------------------------------------------------------------

test.describe('39e catch 接盘区连击数', () => {
  test.setTimeout(120_000)

  /** 暂停、跳到三个果实都接住之后 500ms（缩放 / 爆开副本 / 数字都走完，根还在保持期），返回连击数字形与整页截图。 */
  async function showCounter(page: Page): Promise<{ counter: GlyphReading; png: Png; stage: StageBox }> {
    await pauseGameplay(page)
    await seekPaused(page, 6200) // 三个果实在同一帧判定
    await seekPaused(page, 6700) // 6200 + 500：计数器已换成 3，弹跳与爆开副本都结束，根 alpha 仍是 1（要到 7200 才开始淡出）
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('catch')
    const root = entryOf(entries, 'catchComboRoot')
    expect(root.alpha).toBeCloseTo(1, 6)
    const counter = entryOf(entries, 'catchCombo')
    return { counter, png: await shot(page), stage: await getStageBox(page) }
  }

  test('导入带连击数字体（score-0..9）的 .osk：连击数在接盘上方，字形像素来自皮肤；位置与尺寸照官方', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchThreeMap(3911))
    const { counter, png, stage } = await showCounter(page)
    expect(counter.text).toBe('3')
    expect(counter.glyphs.map((g) => g.textureName)).toEqual(['score-3'])
    expect(counter.scale).toBeCloseTo(1, 6)
    const pixel = pixelAtCentre(png, stage, counter.glyphs[0]!.bounds)
    expect(isColour(pixel, DIGIT_RGB[3]!), `中心像素 ${JSON.stringify(pixel)}，期望数字 3 的颜色`).toBe(true)

    // 位置：接盘 X（256）、接盘线上方 175 单位（CatcherArea.cs:49-57）；像素量出的字形中心要落在那里
    const transform = computeTransform(stage.width, stage.height)
    const expected = toCanvas(transform, 256, CATCHER_LINE_Y - 175)
    const cx = Math.round(stage.left + expected.x)
    const cy = Math.round(stage.top + expected.y)
    expect(isColour(png.getPixel(cx, cy), DIGIT_RGB[3]!), `预期中心 (${cx}, ${cy}) 的像素 ${JSON.stringify(png.getPixel(cx, cy))} 应是数字 3 的颜色`).toBe(true)
    const horizontal = runExtent(png, cx, cy, DIGIT_RGB[3]!)
    expect(Math.abs((horizontal.left + horizontal.right) / 2 - cx), '字形水平居中在接盘 X 上').toBeLessThanOrEqual(2)
    // 尺寸：字形宽 = 32 × 0.8（根缩放）× 画布缩放（计数器缩放此刻是 1）
    expect(Math.abs(horizontal.right - horizontal.left + 1 - GLYPH_W * 0.8 * transform.scale)).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('根的显隐：保持期之后线性淡出（3 个果实最后一次涨连击在 6200：7200 起 300ms），淡出后不再画', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchThreeMap(3912))
    await pauseGameplay(page)
    await seekPaused(page, 6200)
    await seekPaused(page, 7350)
    expect(entryOf((await readGlyphs(page)).entries, 'catchComboRoot').alpha).toBeCloseTo(0.5, 2)
    await seekPaused(page, 7600)
    expect(entryOf((await readGlyphs(page)).entries, 'catchComboRoot').alpha).toBeCloseTo(0, 6)
    const stage = await getStageBox(page)
    const png = await shot(page)
    const expected = toCanvas(computeTransform(stage.width, stage.height), 256, CATCHER_LINE_Y - 175)
    expect(isColour(png.getPixel(Math.round(stage.left + expected.x), Math.round(stage.top + expected.y)), DIGIT_RGB[3]!), '淡出后那个位置不再是字形颜色').toBe(false)
    expect(errors).toEqual([])
  })

  test('没有 .osk、谱面自带 score-0..9、谱面皮肤开：显示，字形取自谱面层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, catchThreeMap(3913, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB[3]!), '谱面层的数字 3').toBe(true)
    expect(errors).toEqual([])
  })

  test('谱面皮肤关、没有玩家皮肤：谱面层的 score-N 不算数，什么也不画', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, Buffer.alloc(0), { beatmapSkins: false })
    await importOszAndStart(page, catchThreeMap(3914, digitFiles('score', DIGIT_RGB)))
    await pauseGameplay(page)
    await seekPaused(page, 6700)
    const off = await readGlyphs(page)
    expect(off.mode).toBe('catch')
    expect(off.entries, '没有哪一层提供连击数字体').toEqual([])
    expect(errors).toEqual([])
  })

  test('两层都有字体（玩家层是另一套颜色）：谱面皮肤开，数字 3 取自谱面层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score', DIGIT_RGB_ALT)))
    await importOszAndStart(page, catchThreeMap(3915, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB[3]!), '两层都有：数字 3 取自谱面层').toBe(true)
    expect(errors).toEqual([])
  })

  test('两层都有字体，谱面皮肤关：谱面层被挡掉，数字 3 取自玩家层', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score', DIGIT_RGB_ALT)), { beatmapSkins: false })
    await importOszAndStart(page, catchThreeMap(3916, digitFiles('score', DIGIT_RGB)))
    const { counter, png, stage } = await showCounter(page)
    expect(isColour(pixelAtCentre(png, stage, counter.glyphs[0]!.bounds), DIGIT_RGB_ALT[3]!), '谱面层被开关挡掉，数字 3 取自玩家层').toBe(true)
    expect(errors).toEqual([])
  })

  test('没有任何皮肤：什么也不画（已知偏离：官方沿链落到 classic 的位图数字，本仓不画）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, catchThreeMap(3917))
    await pauseGameplay(page)
    await seekPaused(page, 6700)
    const { mode, entries } = await readGlyphs(page)
    expect(mode).toBe('catch')
    expect(entries).toEqual([])
    expect(errors).toEqual([])
  })

  test('跟着 HUD（真实时钟）：设为 never → 300ms OutQuint 淡出；设回 always → 淡回；连击数一直在更新', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, buildOsk(digitFiles('score')))
    await importOszAndStart(page, catchStreamMap(3918))
    // 连击涨起来：等到 4500 之后
    await page.waitForFunction(() => ((window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? 0) > 4500, undefined, { timeout: 15000 })
    await page.evaluate(() => {
      const w = window as unknown as { __owSamples?: [number, number, number][]; __owLegacyGlyphs?: () => { entries: { mount: string; alpha: number; text: string }[] } }
      w.__owSamples = []
      const loop = (): void => {
        const snapshot = w.__owLegacyGlyphs?.()
        const root = snapshot?.entries.find((e) => e.mount === 'catchComboRoot')
        const counter = snapshot?.entries.find((e) => e.mount === 'catchCombo')
        w.__owSamples!.push([performance.now(), root ? root.alpha : -1, counter ? Number(counter.text) : -1])
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    await page.waitForTimeout(500)
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-hud-visibility-mode').selectOption('never')
    await page.waitForTimeout(900)
    await page.getByTestId('settings-hud-visibility-mode').selectOption('always')
    await page.waitForTimeout(900)
    const samples = await page.evaluate(() => (window as unknown as { __owSamples: [number, number, number][] }).__owSamples)

    // 帧间隔（本机 --gpu 下约 31 ms，软件渲染约 17 ms）：容差取两帧
    const dts = samples.slice(1).map((s, i) => s[0] - samples[i]![0]).sort((a, b) => a - b)
    const frame = dts[Math.floor(dts.length / 2)]!
    const tolerance = 2 * frame
    testInfo.annotations.push({ type: 'hud-fade-frame-ms', description: `帧间隔中位数 ${frame.toFixed(1)} ms，样本 ${samples.length} 个` })

    // 淡出：第一个低于 1 的样本，到第一个落到 0 的样本
    const downStart = samples.findIndex((s) => s[1] >= 0 && s[1] < 0.999)
    expect(downStart, '设为 never 之后根 alpha 应该开始下降').toBeGreaterThan(0)
    const downEnd = samples.findIndex((s, i) => i > downStart && s[1] <= 0.001)
    expect(downEnd, '根 alpha 应该淡到 0').toBeGreaterThan(downStart)
    const downMs = samples[downEnd]![0] - samples[downStart - 1]![0]
    testInfo.annotations.push({ type: 'hud-fade-out', description: `淡出历时 ${downMs.toFixed(1)} ms（前一帧到落到 0 的那一帧）；alpha ${samples.slice(downStart - 1, downEnd + 1).map((s) => s[1].toFixed(3)).join(' ')}` })
    expect(Math.abs(downMs - 300)).toBeLessThanOrEqual(tolerance + 20)
    for (let i = downStart; i <= downEnd; i++) expect(samples[i]![1], '淡出单调不增').toBeLessThanOrEqual(samples[i - 1]![1] + 1e-9)
    // OutQuint：在 150ms 处约 0.03（线性的话是 0.5）——前半程已经下去了一大半
    const mid = samples.slice(downStart - 1, downEnd + 1).reduce((best, s) => (Math.abs(s[0] - (samples[downStart - 1]![0] + 150)) < Math.abs(best[0] - (samples[downStart - 1]![0] + 150)) ? s : best))
    expect(mid[1], 'OutQuint 的前半程已经走完大半（线性是 0.5）').toBeLessThan(0.25)

    // 淡回
    const upStart = samples.findIndex((s, i) => i > downEnd && s[1] > 0.001)
    expect(upStart, '设回 always 之后根 alpha 应该开始上升').toBeGreaterThan(downEnd)
    const upEnd = samples.findIndex((s, i) => i > upStart && s[1] >= 0.999)
    expect(upEnd, '根 alpha 应该淡回 1').toBeGreaterThan(upStart)
    const upMs = samples[upEnd]![0] - samples[upStart - 1]![0]
    testInfo.annotations.push({ type: 'hud-fade-in', description: `淡入历时 ${upMs.toFixed(1)} ms；alpha ${samples.slice(upStart - 1, upEnd + 1).map((s) => s[1].toFixed(3)).join(' ')}` })
    expect(Math.abs(upMs - 300)).toBeLessThanOrEqual(tolerance + 20)
    for (let i = upStart; i <= upEnd; i++) expect(samples[i]![1], '淡入单调不减').toBeGreaterThanOrEqual(samples[i - 1]![1] - 1e-9)

    // 隐藏期间连击数照常更新（整数、单调不减，且中途有变化）
    const counts = samples.slice(downStart, downEnd + 1).map((s) => s[2])
    expect(counts.every((c) => c >= 0)).toBe(true)
    expect(counts[counts.length - 1]!, '淡出的 300ms 里计数器还在涨').toBeGreaterThan(counts[0]!)
    expect(errors).toEqual([])
  })
})
