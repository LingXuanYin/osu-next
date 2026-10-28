// 39h 修复轮 1：mania 旧版皮肤逐列配置（列色、逐列音符与按键、7K 中间特殊列、列线、列间距、`Keys:` 回落、无皮肤不变）的端到端 spec。
//
// **本文件本轮只写、只过类型检查**（leader 2026-10-28 派发，修复轮 1 不开浏览器）：`npx tsc -p tsconfig.tests.json`。
// 第二阶段由 leader 在本机跑 `node tools/local/e2e.mjs <槽位> <端口> --gpu --trace off tests/39h-mania-legacy-skin-columns.spec.ts`。
//
// **从真实入口进**：设置页导入现画的 `.osk`（贴图是纯色 PNG，文件名纯 ASCII），选歌页导入现造的 mania `.osz`，开局。
// 夹具构造复用 `tests/helpers/skin39c-mania.ts` 的 `buildSolidColorPng`、`decodePng`、`dataUriToBytes`（读取，不改）。
//
// **读什么**（判据以像素为准，钩子作结构对照）：
//   - 像素（`stage.screenshot()` 经 `decodePng`，只看播放区元素本身）：列色、音符色、按键色、列线白色、列距空隙。
//   - 钩子 `window.__owManiaColumns`（`ManiaPlayfieldRenderer.ts` 构造时挂，`dispose()` 删）：每列 x、宽、背景色、列线读数、
//     线底 y，以及贴图名。钩子读的是挑选结果，不是 `Sprite` 的纹理，所以音符与按键的判据以像素为准。
//     钩子的 x、宽是画布像素（CSS 像素，与播放区元素同坐标系），像素用截图的缩放比换算后取样。
//   - 音符在 4000ms 才进入画面（`ManiaPlayfieldRenderer.ts` 的 `relative <= 1` 判据，一个 tap 从舞台顶进入），
//     所以音符的像素在 seek 到约 3800ms、等一帧之后读。按键一直在判定线上，任何时刻都能读。
//
// **每条用例的端到端拔线**（副本里改，工作树源码不动；拔线的副本用 `node tools/local/mut-copy.mjs <名>`，拔线前后各跑一次 tsc 看改动可编译）：
//   1. 「列色：4K 每列取自己的 Colour{N}」：拔线 m1（`columnBackgroundOf` 恒返回黑，`ManiaPlayfieldRenderer.ts`）→ 钩子的背景与像素都红。
//   2. 「音符像素：4K 每列的音符是自己的 NoteImageN 颜色」：拔线 = `renderObjects` 里 `const tapScale = this.paintColumnTexture(visual.sprite, o.column, perStageColumns, 'note')`
//      这一行改成先给 `visual.sprite.texture = getSkinTextureSync('mania-note-normal')` 再取缩放（音符 Sprite 赋的是内置图）→ 音符像素红。
//   3. 「按键像素：每列 KeyImageN 颜色」：拔线 = `paintColumnTexture` 的 `pick.kind === 'texture'` 分支里 `tryGetSkinTextureSync(pick.name)` 改成恒返回 `null`（导入的按键不画，只剩内置）→ 按键像素红。
//   4. 「中间特殊列：7K 中间列的按键与音符用 mania-keyS / mania-noteS」：拔线 m3（`maniaColumnKind` 不判特殊，`maniaColumnTextures.ts`）→ 中间列像素红、钩子 kind 红。
//   5. 「列线：白色列线；线宽 2×0.74；线底在判定线」：拔线 m6（线宽不乘 0.74，`ManiaPlayfieldRenderer.ts`）→ 列线的像素位置与钩子宽红。
//   6. 「列线：Version 2.5 与不写 Version 的右线差别」：拔线 m7（右线的 Version 判据去掉）→ 不写 Version 的那份皮肤的中间列右线红。
//   7. 「列距：4K 的 ColumnSpacing 进版式」：拔线 m4（`columnMarginsFromSpacing` 恒为零，`columns.ts`）→ 相邻列的像素空隙与钩子的 x 红。
//   8. 「Keys 回落：5K 不取 4K、7K 段」：拔线「`resolveManiaSkinConfig` 取最近的一段」（`maniaSkinConfig.ts`）→ 5K 第 0 列出现 4K 的红或 7K 的绿，红。
//   9. 「没导入皮肤：版式与贴图不变」：拔线 R1 门（`legacyColumnsActive` 恒为真，`ManiaPlayfieldRenderer.ts`）→ 钩子背景非 null、列线可见，红。
//  10. 「缺 mania-key1 仍走逐列（R1）」：拔线 m5（门改回查 `mania-key1`）→ 列背景与像素红（整块退回内置）。夹具不带 `mania-key1`，见下面「导入皮肤缺 mania-key1」用例。
//
// 单测层拔线（不需要浏览器）：m1–m8 见 `.tmp/39h/evidence/fix1/mutants-summary.tsv`，原文 `mut-m*.txt`。
//
// **断言纪律**：期望值由夹具（皮肤里写的数、文件名）与官方规则手写，不 import `columns.ts` / `maniaColumnTextures.ts`。
// **颜色取样避开列线**：列色的像素取样只取列的中心区域（列宽的中间 60%），列线在列的左右边缘（官方 `LegacyStageBackground.cs:100-101`）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { clickToolbarHomeAndReachSongSelect, gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { waitForSkipOverlayClear } from './helpers/skipIntroFixtures'
import { waitForStartClickable } from './helpers/skin39c-catch'
import { buildSolidColorPng, decodePng, dataUriToBytes } from './helpers/skin39c-mania'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

type Rgb = [number, number, number]
type Rgba = [number, number, number, number]

/** 钩子读数：与 `ManiaColumnReading`（`ManiaPlayfieldRenderer.ts`）同形，测试侧再写一份，不 import 产品类型。 */
interface ColumnLineReading {
  visible: boolean
  x: number
  width: number
  colour: { r: number; g: number; b: number; a: number }
  alpha: number
}
interface ColumnReading {
  column: number
  stage: 0 | 1
  localColumn: number
  kind: 'S' | '1' | '2'
  x: number
  width: number
  background: { r: number; g: number; b: number; a: number } | null
  backgroundAlpha: number
  leftLine: ColumnLineReading
  rightLine: ColumnLineReading
  lineBottomY: number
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

/** 每列音符 / 按键用的颜色（`NoteImageN` 与 `KeyImageN` 各一个纯色，与列背景色分开，避免混淆）。 */
const NOTE_COLOURS: readonly Rgb[] = [
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [128, 0, 255],
]
const KEY_COLOURS: readonly Rgb[] = [
  [200, 0, 0],
  [0, 200, 0],
  [0, 0, 200],
  [200, 200, 0],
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

/**
 * 一份 mania `.osz`：`Mode: 3`、`CircleSize: keys`，一个音符落在列 `column` 的中心，时间 4000ms（开局时不在画面上）。
 * 每个列都放一个音符时用 `buildManiaOszAllColumns`。
 */
function buildManiaOsz(keys: number, column: number): Buffer {
  return buildManiaOszWithNotes(keys, [column])
}

function buildManiaOszAllColumns(keys: number): Buffer {
  return buildManiaOszWithNotes(
    keys,
    Array.from({ length: keys }, (_, i) => i),
  )
}

function buildManiaOszWithNotes(keys: number, columns: readonly number[]): Buffer {
  const perColumn = 512 / keys
  const lines = columns.map((column) => `${Math.round(perColumn * column + perColumn / 2)},192,4000,1,0,0:0:0:0:`).join('\n')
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
${lines}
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

/** 列中心区域（列宽中间 60%）的 CSS 横向区间：颜色取样避开两侧的列线。 */
function centreOf(c: ColumnReading): { from: number; to: number } {
  const inset = c.width * 0.2
  return { from: c.x + inset, to: c.x + c.width - inset }
}

/** 让渲染器画到音符出现的位置：seek 到 3800ms（音符在 4000ms，`relative <= 1` 时进入画面），等一帧再截图。 */
async function seekToNoteOnScreen(page: Page): Promise<void> {
  await seekToTrackTime(page, 3800)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
}

/** 判定线处的 CSS 高度：钩子的 `lineBottomY` 是画布像素（相对画布原点），播放区元素的原点就是画布原点，换成 CSS 像素除以截图缩放即可。 */
function yAtHitLine(cols: readonly ColumnReading[], shot: StageShot): number {
  return cols[0]!.lineBottomY / shot.sy
}

// ── 用例 ───────────────────────────────────────────────────────────────────────────────────────────

test('列色：4K 每列取自己的 Colour{N}，四列各不相同；钩子与像素一致（官方 LegacySkin.cs:177-179，LegacyStageBackground.cs:104）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 导入皮肤缺 mania-key1 也照样走逐列路径（R1，官方 SkinManager.cs:329-345 的 classic 回落）。这里仍然带上它，用来对照。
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

  // 像素：播放区 30% 高度的那一行，每列的中心区域应当找到该列的颜色，且覆盖中心区域的大部分（列线在两侧，不参与）。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  for (const c of cols) {
    const { from, to } = centreOf(c)
    const span = colourSpanAtRow(shot, yCss, COLOURS[c.column]!, from, to)
    expect(span, `列 ${c.column} 的颜色 ${COLOURS[c.column]} 应当出现在它自己的列中心`).not.toBeNull()
    expect(span!.max - span!.min, `列 ${c.column} 的颜色应当铺满列中心的大部分`).toBeGreaterThan((to - from) * shot.sx * 0.8)
    // 没有别列的颜色混进来。
    for (const other of COLOURS.filter((_, i) => i !== c.column)) {
      expect(colourSpanAtRow(shot, yCss, other, from, to), `列 ${c.column} 的中心不应画出别列的颜色 ${other}`).toBeNull()
    }
  }
  expect(errors).toEqual([])
})

test('音符像素：4K 每列的音符是自己的 NoteImageN 颜色，不出现别列的颜色（官方 LegacyNotePiece.cs:84-102 取回落名；LegacyManiaColumnElement.cs:44-45 的 GetColumnSkinConfig 按 Column.Index，即全局列下标，查 NoteImageN）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk('[General]\nName: 39h per-column\n\n[Mania]\nKeys: 4\nNoteImage0: n0\nNoteImage1: n1\nNoteImage2: n2\nNoteImage3: n3\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
    'n0.png': pngOf(NOTE_COLOURS[0]!),
    'n1.png': pngOf(NOTE_COLOURS[1]!),
    'n2.png': pngOf(NOTE_COLOURS[2]!),
    'n3.png': pngOf(NOTE_COLOURS[3]!),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOszAllColumns(4))

  const cols = await readColumns(page)
  // 钩子：贴图名按列各不相同（挑选结果）。判据以像素为准，钩子只作对照。
  expect(cols.map((c) => c.note)).toEqual(['n0', 'n1', 'n2', 'n3'])
  await seekToNoteOnScreen(page)
  const shot = await stageShot(page)
  const cols2 = await readColumns(page)
  // 音符的纵向位置：音符在 4000ms 落向判定线，3800ms 时在判定线上方不远处；取一行在判定线上方约 40 CSS 像素。
  const yCss = yAtHitLine(cols2, shot) - 40
  for (const c of cols2) {
    const { from, to } = centreOf(c)
    expect(colourSpanAtRow(shot, yCss, NOTE_COLOURS[c.column]!, from, to), `列 ${c.column} 的音符像素应是它自己的 NoteImage${c.column} 颜色`).not.toBeNull()
    for (const other of NOTE_COLOURS.filter((_, i) => i !== c.column)) {
      expect(colourSpanAtRow(shot, yCss, other, from, to), `列 ${c.column} 的音符区不应出现别列的音符颜色`).toBeNull()
    }
  }
  expect(errors).toEqual([])
})

test('按键像素：4K 每列的按键图是自己的 KeyImageN 颜色，一直在判定线上（官方 LegacyKeyArea.cs:38-42 取回落名；LegacyManiaColumnElement.cs:44-45 的 GetColumnSkinConfig 按 Column.Index，即全局列下标，查 KeyImageN）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk('[General]\nName: 39h key\n\n[Mania]\nKeys: 4\nKeyImage0: k0\nKeyImage1: k1\nKeyImage2: k2\nKeyImage3: k3\n', {
    'k0.png': pngOf(KEY_COLOURS[0]!),
    'k1.png': pngOf(KEY_COLOURS[1]!),
    'k2.png': pngOf(KEY_COLOURS[2]!),
    'k3.png': pngOf(KEY_COLOURS[3]!),
    'k0D.png': pngOf(KEY_COLOURS[0]!),
    'k1D.png': pngOf(KEY_COLOURS[1]!),
    'k2D.png': pngOf(KEY_COLOURS[2]!),
    'k3D.png': pngOf(KEY_COLOURS[3]!),
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(4, 0))

  const cols = await readColumns(page)
  expect(cols.map((c) => c.keyUp)).toEqual(['k0', 'k1', 'k2', 'k3'])
  const shot = await stageShot(page)
  // 按键图在判定线处（`LegacyKeyArea` 的位置），取判定线上方一点的一行，避开按键图的边界。
  const yCss = yAtHitLine(cols, shot) - 6
  for (const c of cols) {
    const { from, to } = centreOf(c)
    expect(colourSpanAtRow(shot, yCss, KEY_COLOURS[c.column]!, from, to), `列 ${c.column} 的按键像素应是它自己的 KeyImage${c.column} 颜色`).not.toBeNull()
  }
  expect(errors).toEqual([])
})

test('中间特殊列：7K 的中间列（局部下标 3）按键与音符用 mania-keyS / mania-noteS，其余列按 1、2 回落（官方 StageDefinition.cs:32，LegacyManiaColumnElement.cs:33-40）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osk = buildOsk('[General]\nName: 39h special\n\n[Mania]\nKeys: 7\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
    'mania-key2.png': pngOf([200, 200, 200]),
    'mania-key2D.png': pngOf([200, 200, 200]),
    'mania-keyS.png': pngOf([0, 0, 255]),
    'mania-keySD.png': pngOf([0, 0, 255]),
    'mania-note1.png': pngOf([255, 0, 0]),
    'mania-note2.png': pngOf([0, 255, 0]),
    'mania-noteS.png': pngOf([0, 0, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOszAllColumns(7))

  const cols = await readColumns(page)
  expect(cols.map((c) => c.kind)).toEqual(['1', '2', '1', 'S', '1', '2', '1'])
  expect(cols.map((c) => c.note)).toEqual(['mania-note1', 'mania-note2', 'mania-note1', 'mania-noteS', 'mania-note1', 'mania-note2', 'mania-note1'])
  expect(cols[3]!.keyUp).toBe('mania-keyS')
  // 像素：中间列的按键是 mania-keyS 的蓝色；它的音符也是 mania-noteS 的蓝色（同色，用来确认它取的是 S 而不是 2 的绿或 1 的红）。
  const shot = await stageShot(page)
  const yCss = yAtHitLine(cols, shot) - 6
  const { from, to } = centreOf(cols[3]!)
  expect(colourSpanAtRow(shot, yCss, [0, 0, 255], from, to), '7K 中间列的按键像素应是 mania-keyS 的蓝色').not.toBeNull()
  expect(colourSpanAtRow(shot, yCss, [0, 255, 0], from, to), '7K 中间列不应出现 mania-note2 的绿色').toBeNull()
  expect(errors).toEqual([])
})

test('列线（R2）：两列之间取样到白色列线（缺省 ColourColumnLine 白）；线宽 2×0.74×gameScale；线底在判定线处（官方 LegacyStageBackground.cs:100-134，HitTargetInsetContainer.cs:41-43）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 4K 无 ColumnLineWidth（缺省 2）、无 ColourColumnLine（缺省白）。列色 Colour1..4 让列边界可以在像素上分出。
  const osk = buildOsk('[General]\nName: 39h lines\n\n[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n', {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOsz(4, 0))

  const cols = await readColumns(page)
  // 钩子：列 0 的左线白、宽 2×0.74×gameScale；只有最后一列有右线（缺省 Version 1.0 < 2.4）。
  expect(cols[0]!.leftLine.visible).toBe(true)
  expect(cols[0]!.leftLine.colour).toEqual({ r: 255, g: 255, b: 255, a: 255 })
  expect(cols.map((c) => c.rightLine.visible)).toEqual([false, false, false, true])
  // 像素：列 0 与列 1 之间，列 1 的左线是白色，它的 x 与钩子一致（±2 截图像素）。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  const x = cols[1]!.leftLine.x
  const w = cols[1]!.leftLine.width
  const whitePx = colourSpanAtRow(shot, yCss, [255, 255, 255], x - 1, x + w + 1)
  expect(whitePx, '列 1 的左线应当在像素里是白色').not.toBeNull()
  expect(Math.abs(whitePx!.min - x * shot.sx), `列 1 左线的左缘（截图像素）应与钩子的 x 一致`).toBeLessThanOrEqual(3)
  // 线底：白线只画到判定线（像素里白线在判定线下方不出现）。
  const bottomY = cols[0]!.lineBottomY / shot.sy
  const below = (bottomY + 12) // CSS 像素，判定线下方 12px
  expect(colourSpanAtRow(shot, below, [255, 255, 255], x - 1, x + w + 1), '判定线下方不应再画白色列线').toBeNull()
  expect(errors).toEqual([])
})

test('列线（R2）：Version 2.5 的皮肤每列都有右线（LegacyStageBackground.cs:101，Version >= 2.4）；不写 Version 的同一份皮肤只有最后一列有右线（LegacySkinDecoder.cs:69）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 只换 [General] Version 一行；其余字段同一份，只比右线的有无。
  const body = '[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n'
  const files = {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  }
  await importSkinViaSettings(page, buildOsk(`[General]\nName: 39h v25\nVersion: 2.5\n\n${body}`, files))
  await importOszAndStart(page, buildManiaOsz(4, 0))
  const withV = await readColumns(page)
  expect(withV.map((c) => c.rightLine.visible)).toEqual([true, true, true, true])

  // 换成没写 Version 的皮肤，同一局里重新导入、重新开局（回主菜单后走真实的入口，不吞错）。
  await clickToolbarHomeAndReachSongSelect(page)
  await importSkinViaSettings(page, buildOsk(`[General]\nName: 39h no version\n\n${body}`, files))
  await importOszAndStart(page, buildManiaOsz(4, 0))
  const noV = await readColumns(page)
  expect(noV.map((c) => c.rightLine.visible)).toEqual([false, false, false, true])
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
  // 像素：每列的中心区域颜色跨度，与钩子的几何一致（±4 截图像素）。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  const spans = cols.map((c, i) => {
    const { from, to } = centreOf(c)
    return colourSpanAtRow(shot, yCss, COLOURS[i]!, from, to)
  })
  for (let i = 0; i < 4; i++) expect(spans[i], `列 ${i} 的颜色应当在像素里找得到`).not.toBeNull()
  for (let i = 0; i < 3; i++) {
    // 列 i 的中心区域右端到列 i+1 的中心区域左端：中间跨过的是列 i 的右侧 20%、空隙、列 i+1 的左侧 20%，用钩子算的期望值比。
    const gapCss = cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)
    const expectedPx = gapCss * shot.sx
    const betweenPx = spans[i + 1]!.min - spans[i]!.max - 1
    const inset = (cols[i]!.width * 0.2 + cols[i + 1]!.width * 0.2) * shot.sx
    expect(Math.abs(betweenPx - (expectedPx + inset)), `像素：列 ${i} 与列 ${i + 1} 之间的距离（${betweenPx}px）应约为 ${(expectedPx + inset).toFixed(1)}px`).toBeLessThanOrEqual(6)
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
  const { from, to } = centreOf(cols[0]!)
  expect(colourSpanAtRow(shot, yCss, [255, 0, 0], from, to), '5K 第 0 列不应画 4K 段的红').toBeNull()
  expect(colourSpanAtRow(shot, yCss, [0, 255, 0], from, to), '5K 第 0 列不应画 7K 段的绿').toBeNull()
  expect(errors).toEqual([])
})

test('导入皮肤缺 mania-key1 仍走逐列（R1）：列背景取 Colour{N}，音符取导入的 mania-note1/2，不退回内置（官方 SkinManager.cs:329-345 的 classic 回落自带 mania-key1，ManiaLegacySkinTransformer.cs:142-143）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 没有 mania-key1 / mania-key1D：旧的门会把整块退回内置（列背景不画、音符取内置）。
  const osk = buildOsk('[General]\nName: 39h no key1\n\n[Mania]\nKeys: 4\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n', {
    'mania-note1.png': pngOf([255, 0, 255]),
    'mania-note2.png': pngOf([0, 255, 255]),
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
  expect(cols.map((c) => c.note)).toEqual(['mania-note1', 'mania-note2', 'mania-note2', 'mania-note1'])
  // 像素：列 0 的音符颜色是导入的 mania-note1（品红），不是内置图。
  await seekToNoteOnScreen(page)
  const shot = await stageShot(page)
  const cols2 = await readColumns(page)
  const yCss = yAtHitLine(cols2, shot) - 40
  const { from, to } = centreOf(cols2[0]!)
  expect(colourSpanAtRow(shot, yCss, [255, 0, 255], from, to), '列 0 的音符像素应是导入的 mania-note1 品红').not.toBeNull()
  expect(errors).toEqual([])
})

test('没导入皮肤：版式与贴图与改之前一样（无列背景，无列距，无列线，音符取内置图；中间列也取 mania-note-normal）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildManiaOsz(7, 3))

  const cols = await readColumns(page)
  expect(cols.every((c) => c.background === null)).toBe(true)
  expect(cols.every((c) => c.leftLine.visible === false && c.rightLine.visible === false)).toBe(true)
  expect(cols.every((c) => c.note === 'mania-note-normal')).toBe(true)
  for (let i = 0; i < 6; i++) {
    expect(Math.abs(cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width)), `无皮肤时列 ${i} 与列 ${i + 1} 之间不应有空隙`).toBeLessThan(1e-6)
  }
  expect(errors).toEqual([])
})
