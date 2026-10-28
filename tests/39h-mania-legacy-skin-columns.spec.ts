// 39h 第一阶段：mania 旧版皮肤逐列配置（列色、逐列贴图、中间特殊列、列间距、`Keys:` 回落、无皮肤不变）的端到端 spec。
//
// **本文件只写，不跑**（brief 第 9 条）：第一阶段不开浏览器，只过 `tsc -p tsconfig.tests.json`。第二阶段由 leader 在本机跑
// `node tools/local/e2e.mjs <槽位> <端口> --gpu --trace off tests/39h-mania-legacy-skin-columns.spec.ts`。
//
// **从真实入口进**：设置页导入现画的 `.osk`（贴图是纯色 PNG，文件名纯 ASCII），选歌页导入现造的 mania `.osz`，开局。
// 夹具构造复用 `tests/helpers/skin39c-mania.ts` 的 `buildSolidColorPng`、`decodePng`、`dataUriToBytes`（读取，不改）。
//
// **读什么**：
//   - 像素（`stage.screenshot()` 经 `decodePng`，只看播放区元素本身）：列色的颜色，列距的空隙宽度，`Keys:` 回落后列里没有别段的颜色。
//   - 钩子 `window.__owManiaColumns`（`ManiaPlayfieldRenderer.ts` 构造时挂，`dispose()` 删）：每列的 x、宽、背景色、音符与按键的贴图名。
//     钩子的 x、宽是画布像素（CSS 像素，与播放区元素同坐标系），像素用截图的缩放比换算后取样。
//   - 音符只在 4000ms 才出现，本文件的用例都在开局后的第一帧读，音符不在画面上，所以音符的贴图只由钩子对。
//
// **每条用例的端到端拔线**（副本里改什么，哪条要红；单测层的 m1–m4 见 `ManiaPlayfieldRenderer.skinColumns.test.mts` /
// `columnSpacing.test.mts`，原文 `.tmp/39h/evidence/seg1/mut-m*.txt`）：
//   - 「列色：4K 每列取自己的 Colour{N}」：拔线 m1（`columnBackgroundOf` 恒返回黑）→ 钩子背景与像素都红。
//   - 「逐列贴图：4K 每列取自己的 NoteImageN」：拔线 m2（`planFor` 的全局列下标恒为 0）→ 钩子的 note 名红。
//   - 「中间特殊列：7K 中间列取 mania-noteS」：拔线 m3（`maniaColumnKind` 不判特殊）→ 钩子的 kind 与 note 红。
//   - 「列距：4K 的 ColumnSpacing 进版式」：拔线 m4（`columnMarginsFromSpacing` 恒为零）→ 相邻列的像素空隙与钩子的 x 红。
//   - 「Keys 回落：5K 不取 4K、7K 段」：拔线「`resolveManiaSkinConfig` 取最近的一段」→ 5K 第 0 列出现 4K 的红色或 7K 的绿色，红。
//   - 「没导入皮肤：版式与贴图不变」：拔线「`legacyColumnsActive` 恒为真」→ 钩子背景非 null，红。
//
// **断言纪律**：期望值由夹具（皮肤里写的数、文件名）与官方规则手写，不 import `columns.ts` / `maniaColumnTextures.ts`。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { waitForSkipOverlayClear } from './helpers/skipIntroFixtures'
import { waitForStartClickable } from './helpers/skin39c-catch'
import { buildSolidColorPng, decodePng, dataUriToBytes } from './helpers/skin39c-mania'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

type Rgb = [number, number, number]
type Rgba = [number, number, number, number]

/** 钩子读数：与 `ManiaColumnReading`（`ManiaPlayfieldRenderer.ts`）同形，测试侧再写一份，不 import 产品类型。 */
interface ColumnReading {
  column: number
  stage: 0 | 1
  localColumn: number
  kind: 'S' | '1' | '2'
  x: number
  width: number
  background: { r: number; g: number; b: number; a: number } | null
  backgroundAlpha: number
  note: string | null
  holdHead: string | null
  holdBody: string | null
  holdTail: string | null
  keyUp: string | null
  keyDown: string | null
}

/** 四个颜色：第 0..3 列的 `Colour1..Colour4`。 */
const COLOURS: readonly Rgb[] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
]

/** 一张纯色 8×8 PNG（不透明），文件内容由 `buildSolidColorPng` 生成。 */
function pngOf(rgb: Rgb): Uint8Array {
  const buf: Rgba = [rgb[0], rgb[1], rgb[2], 255]
  return buildSolidColorPng(8, 8, buf)
}

/** 一份 `.osk`：`skin.ini` + 若干 PNG（文件名纯 ASCII）。 */
function buildOsk(skinIni: string, files: Record<string, Uint8Array>): Buffer {
  const zipFiles: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(skinIni) }
  for (const [name, bytes] of Object.entries(files)) zipFiles[name] = bytes
  return Buffer.from(zipSync(zipFiles))
}

/** 一份 mania `.osz`：`Mode: 3`、`CircleSize: keys`，一个音符落在列 `column` 的中心，时间 4000ms（开局时不在画面上）。 */
function buildManiaOsz(keys: number, column: number): Buffer {
  const perColumn = 512 / keys
  const noteX = Math.round(perColumn * column + perColumn / 2)
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:39h mania fixture
TitleUnicode:39h mania fixture
Artist:39h
ArtistUnicode:39h
Creator:39h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-39901

[Difficulty]
HPDrainRate:5
CircleSize:${keys}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${noteX},192,4000,1,0,0:0:0:0:
`
  const audioBytes = dataUriToBytes(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-39h.osu': new TextEncoder().encode(osuText), 'audio.wav': audioBytes }))
}

/** 设置页导入 `.osk`（真实入口，同 `tests/39c-mania-skin.spec.ts` 的 `importSkinViaSettings`）。 */
async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39h.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

/** 选歌页导入 `.osz` 并开局（真实入口，同 39c 的 `importOszAndStart`）。 */
async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39h.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await waitForSkipOverlayClear(page)
}

/** 读钩子。渲染器没挂上就直接失败（说明构造路径或 dispose 有问题）。 */
async function readColumns(page: Page): Promise<ColumnReading[]> {
  const cols = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaColumns?: () => unknown }).__owManiaColumns
    return fn ? fn() : null
  })
  expect(cols, '渲染器应当已经把 window.__owManiaColumns 装上').not.toBeNull()
  return cols as ColumnReading[]
}

interface StageShot {
  readonly png: ReturnType<typeof decodePng>
  /** 截图像素 / CSS 像素，两个方向各一个（播放区元素的 clientWidth/clientHeight 是 CSS 像素）。 */
  readonly sx: number
  readonly sy: number
  readonly cssHeight: number
}

/** 只截播放区元素（原点就是它的左上角），缩放比从截图尺寸与元素 CSS 尺寸之比得出。 */
async function stageShot(page: Page): Promise<StageShot> {
  const stage = page.getByTestId('playfield-stage')
  const bytes = await stage.screenshot()
  const size = await stage.evaluate((el) => {
    const e = el as HTMLElement
    return { width: e.clientWidth, height: e.clientHeight }
  })
  const png = decodePng(bytes)
  return { png, sx: png.width / size.width, sy: png.height / size.height, cssHeight: size.height }
}

function near(px: Rgba, rgb: Rgb, tol = 40): boolean {
  return Math.abs(px[0] - rgb[0]) < tol && Math.abs(px[1] - rgb[1]) < tol && Math.abs(px[2] - rgb[2]) < tol && px[3] > 200
}

/**
 * 在截图的一行（CSS 高度 `yCss` 处）、CSS 横向区间 `[xFrom, xTo)` 里，找颜色接近 `rgb` 的像素的最左、最右位置。
 * 返回截图像素坐标；没有匹配返回 `null`。
 */
function colourSpanAtRow(shot: StageShot, yCss: number, rgb: Rgb, xFrom: number, xTo: number): { min: number; max: number } | null {
  const y = Math.round(yCss * shot.sy)
  const x0 = Math.max(0, Math.floor(xFrom * shot.sx))
  const x1 = Math.min(shot.png.width - 1, Math.ceil(xTo * shot.sx))
  let min = -1
  let max = -1
  for (let x = x0; x <= x1; x++) {
    if (near(shot.png.getPixel(x, y), rgb)) {
      if (min < 0) min = x
      max = x
    }
  }
  return min < 0 ? null : { min, max }
}

// ── 用例 ───────────────────────────────────────────────────────────────────────────────────────────

test('列色：4K 每列取自己的 Colour{N}，四列各不相同；像素与钩子一致（官方 LegacySkin.cs:177-179，LegacyStageBackground.cs:104）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 列背景要 KeyImage0 对应的按键图（mania-key1）才启用（ManiaLegacySkinTransformer.cs:142-143），所以夹具带上它。
  const osk = buildOsk('[General]\nName: 39h colour\n\n[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(4, 0))

  const cols = await readColumns(page)
  expect(cols.map((c) => c.background)).toEqual([
    { r: 255, g: 0, b: 0, a: 255 },
    { r: 0, g: 255, b: 0, a: 255 },
    { r: 0, g: 0, b: 255, a: 255 },
    { r: 255, g: 255, b: 0, a: 255 },
  ])
  expect(cols.map((c) => c.backgroundAlpha)).toEqual([1, 1, 1, 1])

  // 像素：播放区 30% 高度的那一行，每列的区间里应当找到该列的颜色，且覆盖整列宽的大部分。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  for (const c of cols) {
    const span = colourSpanAtRow(shot, yCss, COLOURS[c.column]!, c.x, c.x + c.width)
    expect(span, `列 ${c.column} 的颜色 ${COLOURS[c.column]} 应当出现在它自己的列里`).not.toBeNull()
    expect(span!.max - span!.min, `列 ${c.column} 的颜色应当铺满列宽的大部分`).toBeGreaterThan(c.width * shot.sx * 0.8)
  }
  expect(errors).toEqual([])
})

test('逐列贴图：4K 每列的音符取自己的 NoteImageN，四列各不相同（官方 LegacyNotePiece.cs:84-102，按全局列下标查 NoteImageN）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk('[General]\nName: 39h per-column\n\n[Mania]\nKeys: 4\nNoteImage0: n0\nNoteImage1: n1\nNoteImage2: n2\nNoteImage3: n3\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
    'n0.png': pngOf([255, 0, 0]),
    'n1.png': pngOf([0, 255, 0]),
    'n2.png': pngOf([0, 0, 255]),
    'n3.png': pngOf([255, 255, 0]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(4, 0))

  const cols = await readColumns(page)
  expect(cols.map((c) => c.note)).toEqual(['n0', 'n1', 'n2', 'n3'])
  expect(new Set(cols.map((c) => c.note)).size).toBe(4)
  expect(errors).toEqual([])
})

test('中间特殊列：7K 的中间列（局部下标 3）取 mania-noteS / mania-keyS，其余列按 1、2 回落（官方 StageDefinition.cs:32，LegacyManiaColumnElement.cs:33-40）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk('[General]\nName: 39h special\n\n[Mania]\nKeys: 7\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
    'mania-note1.png': pngOf([255, 0, 0]),
    'mania-note2.png': pngOf([0, 255, 0]),
    'mania-noteS.png': pngOf([0, 0, 255]),
    'mania-keyS.png': pngOf([0, 0, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(7, 3))

  const cols = await readColumns(page)
  expect(cols.map((c) => c.kind)).toEqual(['1', '2', '1', 'S', '1', '2', '1'])
  expect(cols.map((c) => c.note)).toEqual(['mania-note1', 'mania-note2', 'mania-note1', 'mania-noteS', 'mania-note1', 'mania-note2', 'mania-note1'])
  expect(cols[3]!.keyUp).toBe('mania-keyS')
  expect(errors).toEqual([])
})

test('列距：4K 的 ColumnSpacing 进版式，相邻列之间的像素空隙与声明的比例一致（官方 ColumnFlow.cs:125-146，LegacySkin.cs:263-275）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 列宽 30（× 1.6 = 48），列距 10、20、30（× 1.6 = 16、32、48）→ 空隙与列宽之比 10/30、20/30、30/30。
  // 颜色用 Colour1..4，让像素上能分出每一列。
  const osk = buildOsk('[General]\nName: 39h spacing\n\n[Mania]\nKeys: 4\nColumnWidth: 30,30,30,30\nColumnSpacing: 10,20,30\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(4, 0))

  const cols = await readColumns(page)
  const ratios = [10 / 30, 20 / 30, 30 / 30]
  // 钩子：空隙 = 下一列 x - (本列 x + 宽)，比例与声明一致。
  for (let i = 0; i < 3; i++) {
    const gap = cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)
    expect(Math.abs(gap / cols[i]!.width - ratios[i]!), `钩子：列 ${i} 与列 ${i + 1} 的空隙比例`).toBeLessThan(1e-6)
  }
  // 像素：每列的颜色跨度（截图里）加上两列之间的空隙，与钩子的几何一致（±4 截图像素）。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  const spans = cols.map((c, i) => colourSpanAtRow(shot, yCss, COLOURS[i]!, c.x - 3, c.x + c.width + 3))
  for (let i = 0; i < 4; i++) expect(spans[i], `列 ${i} 的颜色应当在像素里找得到`).not.toBeNull()
  for (let i = 0; i < 3; i++) {
    const gapPx = spans[i + 1]!.min - spans[i]!.max - 1
    const expectedPx = cols[i]!.width * shot.sx * ratios[i]!
    expect(Math.abs(gapPx - expectedPx), `像素：列 ${i} 与列 ${i + 1} 之间的空隙（${gapPx}px），应约为 ${expectedPx.toFixed(1)}px`).toBeLessThanOrEqual(4)
  }
  expect(errors).toEqual([])
})

test('Keys 回落：5K 谱面遇到只写了 4K、7K 两段的皮肤，两段都不生效；列背景为官方缺省黑，音符取回落名（官方 LegacySkin.cs:136-139）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk(
    '[General]\nName: 39h fallback\n\n[Mania]\nKeys: 4\nColour1: 255,0,0\nNoteImage0: n4\n[Mania]\nKeys: 7\nColour1: 0,255,0\nNoteImage0: n7\n',
    {
      'mania-key1.png': pngOf([200, 200, 200]),
      'mania-key1D.png': pngOf([200, 200, 200]),
      'mania-note1.png': pngOf([200, 200, 200]),
      'mania-note2.png': pngOf([200, 200, 200]),
      'mania-noteS.png': pngOf([200, 200, 200]),
      'n4.png': pngOf([255, 0, 0]),
      'n7.png': pngOf([0, 255, 0]),
    },
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(5, 0))

  const cols = await readColumns(page)
  const black = { r: 0, g: 0, b: 0, a: 255 }
  expect(cols.map((c) => c.background)).toEqual([black, black, black, black, black])
  expect(cols.map((c) => c.note)).toEqual(['mania-note1', 'mania-note2', 'mania-noteS', 'mania-note2', 'mania-note1'])

  // 像素：5K 第 0 列里不应出现 4K 的红（Colour1）或 7K 的绿（Colour1）。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  expect(colourSpanAtRow(shot, yCss, [255, 0, 0], cols[0]!.x, cols[0]!.x + cols[0]!.width), '5K 第 0 列不应画 4K 段的红').toBeNull()
  expect(colourSpanAtRow(shot, yCss, [0, 255, 0], cols[0]!.x, cols[0]!.x + cols[0]!.width), '5K 第 0 列不应画 7K 段的绿').toBeNull()
  expect(errors).toEqual([])
})

test('没导入皮肤：版式与贴图与改之前一样（无列背景，无列距，音符取内置图；中间列也取 mania-note-normal）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildManiaOsz(7, 3))

  const cols = await readColumns(page)
  expect(cols.every((c) => c.background === null)).toBe(true)
  expect(cols.every((c) => c.note === 'mania-note-normal')).toBe(true)
  for (let i = 0; i < 6; i++) {
    expect(Math.abs(cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)), `无皮肤时列 ${i} 与列 ${i + 1} 之间不应有空隙`).toBeLessThan(1e-6)
  }
  expect(errors).toEqual([])
})
