// 39h 修复轮 1：mania 旧版皮肤逐列配置（列色、逐列音符与按键、7K 中间特殊列、列线、列间距、`Keys:` 回落、无皮肤不变）的端到端 spec。
//
// **第二阶段（2026-10-30）已在本机跑通**：整份 `--repeat-each 3` 30/30；下面十根拔线各自变红（判据与红的消息见各用例）。
// 复跑：`node tools/local/e2e.mjs <槽位> <端口> --gpu --trace off --repeat-each 3 tests/39h-mania-legacy-skin-columns.spec.ts`。
//
// **从真实入口进**：设置页导入现画的 `.osk`（贴图是纯色 PNG，文件名纯 ASCII），选歌页导入现造的 mania `.osz`，开局。
// 夹具构造复用 `tests/helpers/skin39c-mania.ts` 的 `buildSolidColorPng`、`decodePng`、`dataUriToBytes`（读取，不改）。
//
// **读什么**（判据以像素为准，钩子作结构对照）：
//   - 像素（`stage.screenshot()` 经 `decodePng`，只看播放区元素本身）：列色、音符色、按键色、列线白色、列距空隙。
//   - 钩子 `window.__owManiaColumns`（`ManiaPlayfieldRenderer.ts` 构造时挂，`dispose()` 删）：每列 x、宽、背景色、列线读数、
//     线底 y，以及贴图名。钩子读的是挑选结果，不是 `Sprite` 的纹理，所以音符与按键的判据以像素为准。
//     钩子的 x、宽是画布像素（CSS 像素，与播放区元素同坐标系），像素用截图的缩放比换算后取样。
//   - 音符的 `relative` = (4000 - 谱面时间) / 1500（默认 `DEFAULT_TIME_RANGE_MS`）：2500ms 进入画面，4000ms 正好在判定线上。
//     音符的像素在 seek 到 4000ms、等两帧之后读，取样在判定线两侧 16 CSS 像素的带里。
//     按键图贴列底、向上画（39k D394；官方 `LegacyKeyArea.cs:53`、`:86-87`，键位区是整列高的子元素 `Column.cs:98`），
//     取样在列底往上 16 CSS 像素的带里（`columnBottomBandHas`）。
//
// **每条用例的端到端拔线**（副本里改，工作树源码不动；拔线的副本用 `node tools/local/mut-copy.mjs <名>`，拔线前后各跑一次 tsc 看改动可编译）：
//   1. 「列色：4K 每列取自己的 Colour{N}」：拔线 m1（`columnBackgroundOf` 恒返回黑，`ManiaPlayfieldRenderer.ts`）→ 钩子的背景与像素都红。
//   2. 「音符像素：4K 每列的音符是自己的 NoteImageN 颜色」：拔线 = `renderObjects` 里 `const tapScale = this.paintColumnTexture(visual.sprite, o.column, perStageColumns, 'note')`
//      这一行改成先给 `visual.sprite.texture = getSkinTextureSync('mania-note-normal')` 再取缩放（音符 Sprite 赋的是内置图）→ 音符像素红。
//   3. 「按键像素：每列 KeyImageN 颜色」：拔线 = `paintColumnTexture` 的 `pick.kind === 'texture'` 分支里 `tryGetSkinTextureSync(pick.name)` 改成恒返回 `null`（导入的按键不画，只剩内置）→ 按键像素红。
//   4. 「中间特殊列：7K 中间列的按键与音符用 mania-keyS / mania-noteS」：拔线 m3（`maniaColumnKind` 不判特殊，`maniaColumnTextures.ts`）→ 中间列像素红、钩子 kind 红。
//   5. 「列线：白色列线；线宽 2×0.74；线底在判定线」：拔线 m6（线宽不乘 0.74，`ManiaPlayfieldRenderer.ts`）→ 钩子的左线宽与 2×0.74×gameScale（从截图尺寸算）对照，红；像素只判位置（白线的边缘落在哪一列），线宽差 0.5px 的像素分辨不出，不作判据。
//   6. 「列线：Version 2.5 与不写 Version 的右线差别」：拔线 m7（右线的 Version 判据去掉）→ 不写 Version 的那份皮肤的中间列右线红。
//   7. 「列距：4K 的 ColumnSpacing 进版式」：拔线 m4（`columnMarginsFromSpacing` 恒为零，`columns.ts`）→ 钩子的空隙比例与声明值不符，红；像素判据用 (48 + 1.6·s) × gameScale 的独立期望值，不读钩子，也红。
//   8. 「Keys 回落：5K 不取 4K、7K 段」：拔线「`resolveManiaSkinConfig` 取最近的一段」（`maniaSkinConfig.ts`）→ 5K 第 0 列出现 4K 的红或 7K 的绿，红。
//   9. 「没导入皮肤：版式与贴图不变」：拔线 R1 门（`legacyColumnsActive` 恒为真，`ManiaPlayfieldRenderer.ts`）→ 钩子背景非 null、列线可见红；像素：列边界 ±2 px 出现白线，或列中心与列外参考点相差超过 4，红（修复轮 1 加的像素判据）。
//  10. 「缺 mania-key1 仍走逐列（R1）」：拔线 m5（门改回查 `mania-key1`）→ 列背景与像素红（整块退回内置）。夹具不带 `mania-key1`，见下面「导入皮肤缺 mania-key1」用例。
//
// 单测层拔线（不需要浏览器）：m1–m8 见 `.tmp/39h/evidence/fix1/mutants-summary.tsv`，原文 `mut-m*.txt`。
//
// **断言纪律**：期望值由夹具（皮肤里写的数、文件名）与官方规则手写，不 import `columns.ts` / `maniaColumnTextures.ts`。
// 钩子的读数是对照，用 `expect.soft`；像素是判据，用硬断言。钩子先错也不挡住后面的像素断言，所以拔线时两者各自的结论都会报出来。
// **颜色取样避开列线**：列色的像素取样只取列的中心区域（列宽的中间 60%），列线在列的左右边缘（官方 `LegacyStageBackground.cs:100-101`）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { clickToolbarHomeAndReachSongSelect, gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { waitForSkipOverlayClear } from './helpers/skipIntroFixtures'
import { waitForStartClickable } from './helpers/skin39c-catch'
import { buildSolidColorPng, decodePng, dataUriToBytes } from './helpers/skin39c-mania'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

// 单条用例 60 秒（缺省 30 秒）：拔线时钩子软断言会各自报红，贴图等待与截图叠加起来超过 30 秒，像素断言就跑不到了。
test.setTimeout(60_000)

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
  // 末尾加一个远在 40 秒后的音符：谱面所有物件判定完即进入结算，结算会卸载 Gameplay（`__owRequestSeek` 等钩子随之删除）。
  // 用例里的等待（贴图解码、seek、截图）不能让谱面在中途结束，所以把结束点推到用例之外。
  const lines = [...columns.map((column) => `${Math.round(perColumn * column + perColumn / 2)},192,4000,1,0,0:0:0:0:`), `${Math.round(perColumn / 2)},192,40000,1,0,0:0:0:0:`].join('\n')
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

/**
 * 等钩子报出的贴图名到齐。导入的贴图第一次被挑中时是异步解码的：解码完成前，钩子与绘制都先用内置图
 * （`columnNameOf` 与 `paintColumnTexture` 同一套判定），所以刚开局读一次会是内置名（39h 第二阶段 2026-10-30 实测）。
 */
async function expectColumnNames(page: Page, field: 'note' | 'keyUp', want: readonly (string | null)[]): Promise<void> {
  // 先等至多 5 秒（解码通常不到 1 秒）。轮询不走 `readColumns`（它是硬断言）：钩子若在等待中被拆掉（谱面结束、结算），
  // 用例照样走到软断言报出最后一次的读数，而不是中止在「钩子没装上」。
  const deadline = Date.now() + 3000
  let got: (string | null)[] = []
  for (;;) {
    got = await page.evaluate((f) => {
      const fn = (window as unknown as { __owManiaColumns?: () => ReadonlyArray<Record<string, unknown>> }).__owManiaColumns
      return fn ? fn().map((c) => c[f] as string | null) : []
    }, field)
    if (JSON.stringify(got) === JSON.stringify(want) || Date.now() >= deadline) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  expect.soft(got, `钩子的 ${field} 贴图名`).toEqual(want)
}

interface StageShot {
  readonly png: ReturnType<typeof decodePng>
  /** 截图像素 / CSS 像素，两个方向各一个（播放区元素的 clientWidth/clientHeight 是 CSS 像素）。 */
  readonly sx: number
  readonly sy: number
  readonly cssWidth: number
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
  return { png, sx: png.width / size.width, sy: png.height / size.height, cssWidth: size.width, cssHeight: size.height }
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

/**
 * 让音符处在判定线上方、还没被判定的位置：seek 到 3600ms，此时音符（时间 4000ms）的 `relative` 约 0.27，离线约 100 CSS 像素。
 * 不取 4000ms：seek 之后游戏时钟照常走（`Gameplay.svelte` 的循环每帧读 `clock.getCurrentTimeMs()`），截图前的两帧与 capture 之间
 * 音符已经越过判定线、进入判定与淡出（39h 第二阶段 2026-10-30，`diag-3600.png` 与 4000ms 的截图对照）。
 * 等两帧再读：seek 同步写谱面时间，画布要等下一次渲染才反映它。
 */
async function seekToNoteApproaching(page: Page): Promise<void> {
  await seekToTrackTime(page, 3600)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
}

/** 判定线处的 CSS 高度：钩子的 `lineBottomY` 是画布像素（相对画布原点），播放区元素的原点就是画布原点，换成 CSS 像素除以截图缩放即可。 */
function yAtHitLine(cols: readonly ColumnReading[], shot: StageShot): number {
  return cols[0]!.lineBottomY / shot.sy
}

/**
 * 判定线附近的一段带（相对判定线的 CSS 像素偏移 `[fromDy, toDy]`，负数在线上方）里，这一列的中心区域是否出现 `rgb`。
 * 音符用：seek 到 3600ms 时音符离线约 100 CSS 像素，用 `[-110, 0]`。
 */
function hitLineBandHas(shot: StageShot, cols: readonly ColumnReading[], c: ColumnReading, rgb: Rgb, fromDy: number, toDy: number): boolean {
  const lineY = yAtHitLine(cols, shot)
  const { from, to } = centreOf(c)
  for (let dy = fromDy; dy <= toDy; dy++) {
    if (colourSpanAtRow(shot, lineY + dy, rgb, from, to) !== null) return true
  }
  return false
}

/**
 * 列底往上 16 CSS 像素的带里，这一列的中心区域是否出现 `rgb`。按键用：旧版键位区的图底边贴列底、向上画、高取图高
 * （官方 `LegacyKeyArea.cs:53` Origin BottomCentre，`:86-87` 下行时锚在 BottomCentre；键位区是整列高的子元素 `Column.cs:98`），
 * 夹具的按键图高 8 像素，整张落在这条带里；判定线在列底之上一百多 CSS 像素，不在带里。
 * 列底：旧版舞台上下留白为 0（官方 `Stage.cs:176-177` 读 `StagePaddingTop/Bottom`，旧版 `LegacySkin` 不答，按 0），
 * 即 1024×768 游戏区的底边；游戏区按 `min(宽/1024, 高/768)` 缩放后居中（与 `checkRightLinesInGaps` 同一换算）。
 */
function columnBottomBandHas(shot: StageShot, c: ColumnReading, rgb: Rgb): boolean {
  const gs = Math.min(shot.cssWidth / 1024, shot.cssHeight / 768)
  const bottomY = (shot.cssHeight + 768 * gs) / 2
  const { from, to } = centreOf(c)
  for (let dy = -16; dy <= -1; dy++) {
    if (colourSpanAtRow(shot, bottomY + dy, rgb, from, to) !== null) return true
  }
  return false
}

/**
 * 亮色（三个通道都大于 128，且通道之间相差小于 80，即白或近白）的横向跨度，`[xFrom, xTo)` 为 CSS 横向区间。
 * 列线是白色，抗锯齿后边缘的像素未必过 `near` 的阈值，所以列线用亮度判，不用 `near`。
 */
function brightSpanAtRow(shot: StageShot, yCss: number, xFromCss: number, xToCss: number): { min: number; max: number } | null {
  const y = Math.round(yCss * shot.sy)
  const x0 = Math.max(0, Math.floor(xFromCss * shot.sx))
  const x1 = Math.min(shot.png.width - 1, Math.ceil(xToCss * shot.sx))
  let min = -1
  let max = -1
  for (let x = x0; x <= x1; x++) {
    const p = shot.png.getPixel(x, y)
    const hi = Math.max(p[0], p[1], p[2])
    const lo = Math.min(p[0], p[1], p[2])
    if (lo > 128 && hi - lo < 80) {
      if (min < 0) min = x
      max = x
    }
  }
  return min < 0 ? null : { min, max }
}

/**
 * 右线的像素判据（39h 修复轮 1 裁定 4）：右线贴在列的右缘外侧，空隙的左端是它；Version 2.5 时每个空隙左端有白线，
 * 宽约 2 × 0.74 × gameScale；不写 Version 时空隙里只有舞台底色。最后一列的右线两份都在。
 * `gameScale` 从钩子的左线宽推出（左线宽 = 2 × 0.74 × gameScale，钩子没有单独的 gameScale 字段），再与截图尺寸按
 * `min(宽/1024, 高/768)` 算出的值核对。
 */
function checkRightLinesInGaps(shot: StageShot, cols: readonly ColumnReading[], hasRightLines: boolean, testInfo: TestInfo, label: string): void {
  const gs = cols[0]!.leftLine.width / (2 * 0.74)
  const gsCanvas = Math.min(shot.png.width / 1024, shot.png.height / 768)
  const rw = 2 * 0.74 * gs
  const yCss = shot.cssHeight * 0.3
  const probe: Record<string, unknown> = { label, gs: +gs.toFixed(4), gsCanvas: +gsCanvas.toFixed(4), rw: +rw.toFixed(3), sx: shot.sx, sy: shot.sy }
  expect(Math.abs(gs - gsCanvas) / gsCanvas, '钩子读出的 gameScale 应与截图尺寸算出的一致（1%）').toBeLessThan(0.01)
  for (let i = 0; i < 3; i++) {
    const gapLeft = cols[i]!.x + cols[i]!.width
    const gapRight = cols[i + 1]!.x
    expect.soft(gapRight - gapLeft, `列 ${i} 与列 ${i + 1} 之间的空隙应宽于右线（${rw.toFixed(2)}px）`).toBeGreaterThan(rw + 2)
    if (hasRightLines) {
      const span = brightSpanAtRow(shot, yCss, gapLeft - 1, gapLeft + rw + 1)
      expect(span, `列 ${i} 的右线在空隙左端应是白色`).not.toBeNull()
      const left = span!.min / shot.sx
      const width = (span!.max + 1 - span!.min) / shot.sx
      expect(Math.abs(left - gapLeft), `列 ${i} 的右线左缘应贴着列 ${i} 的右缘（实测 ${left.toFixed(2)}，应为 ${gapLeft.toFixed(2)}）`).toBeLessThanOrEqual(2)
      expect(Math.abs(width - rw), `列 ${i} 的右线宽应约为 ${rw.toFixed(2)}px（实测 ${width.toFixed(2)}px）`).toBeLessThanOrEqual(1.5)
      expect(brightSpanAtRow(shot, yCss, gapLeft + rw + 2, gapRight - 3), `列 ${i} 右线之外的空隙应是舞台底色`).toBeNull()
      probe[`gap${i}`] = { gapLeft: +gapLeft.toFixed(2), gap: +(gapRight - gapLeft).toFixed(2), lineLeft: +left.toFixed(2), lineWidth: +width.toFixed(2) }
    } else {
      expect(brightSpanAtRow(shot, yCss, gapLeft - 1, gapRight - 3), `列 ${i} 与列 ${i + 1} 之间不应有白色右线`).toBeNull()
      probe[`gap${i}`] = { gapLeft: +gapLeft.toFixed(2), gap: +(gapRight - gapLeft).toFixed(2), lineLeft: null }
    }
  }
  const last = cols[3]!.rightLine
  expect(brightSpanAtRow(shot, yCss, last.x - 1, last.x + last.width + 1), '最后一列的右线应是白色（两份皮肤都有）').not.toBeNull()
  probe.last = { x: +last.x.toFixed(2), width: +last.width.toFixed(2) }
  testInfo.annotations.push({ type: 'probe', description: JSON.stringify(probe) })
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
  expect.soft(cols.map((c) => c.background)).toEqual([
    { r: 255, g: 0, b: 0, a: 255 },
    { r: 0, g: 255, b: 0, a: 255 },
    { r: 0, g: 0, b: 255, a: 255 },
    { r: 255, g: 255, b: 0, a: 255 },
  ])
  expect.soft(cols.map((c) => c.backgroundAlpha)).toEqual([1, 1, 1, 1])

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

  // 钩子：贴图名按列各不相同（挑选结果）。判据以像素为准，钩子只作对照。
  await expectColumnNames(page, 'note', ['n0', 'n1', 'n2', 'n3'])
  await seekToNoteApproaching(page)
  const shot = await stageShot(page)
  const cols2 = await readColumns(page)
  for (const c of cols2) {
    expect(hitLineBandHas(shot, cols2, c, NOTE_COLOURS[c.column]!, -110, 0), `列 ${c.column} 的音符像素应是它自己的 NoteImage${c.column} 颜色`).toBe(true)
    for (const other of NOTE_COLOURS.filter((_, i) => i !== c.column)) {
      expect(hitLineBandHas(shot, cols2, c, other, -110, 0), `列 ${c.column} 的音符区不应出现别列的音符颜色`).toBe(false)
    }
  }
  expect(errors).toEqual([])
})

test('按键像素：4K 每列的按键图是自己的 KeyImageN 颜色，贴列底向上画（官方 LegacyKeyArea.cs:38-42 取回落名，:53、:86-87 底边贴列底；LegacyManiaColumnElement.cs:44-45 的 GetColumnSkinConfig 按 Column.Index，即全局列下标，查 KeyImageN）', async ({ page }) => {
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

  await expectColumnNames(page, 'keyUp', ['k0', 'k1', 'k2', 'k3'])
  const cols = await readColumns(page)
  const shot = await stageShot(page)
  // 按键图贴列底向上画（39k D394）：列底往上 16 CSS 像素的带里，每列中心区域应当是它自己的 KeyImageN 颜色。
  for (const c of cols) {
    expect(columnBottomBandHas(shot, c, KEY_COLOURS[c.column]!), `列 ${c.column} 的按键像素应是它自己的 KeyImage${c.column} 颜色，且贴着列底`).toBe(true)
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
    'mania-noteS.png': pngOf([255, 255, 0]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaOszAllColumns(7))

  const cols = await readColumns(page)
  expect.soft(cols.map((c) => c.kind)).toEqual(['1', '2', '1', 'S', '1', '2', '1'])
  await expectColumnNames(page, 'note', ['mania-note1', 'mania-note2', 'mania-note1', 'mania-noteS', 'mania-note1', 'mania-note2', 'mania-note1'])
  await expectColumnNames(page, 'keyUp', ['mania-key1', 'mania-key2', 'mania-key1', 'mania-keyS', 'mania-key1', 'mania-key2', 'mania-key1'])
  // 像素：中间列的按键是 mania-keyS 的蓝色（列底往上的带里找得到，没有 mania-key2 的绿）。
  const shot = await stageShot(page)
  const keyCols = await readColumns(page)
  expect(columnBottomBandHas(shot, keyCols[3]!, [0, 0, 255]), '7K 中间列的按键像素应是 mania-keyS 的蓝色').toBe(true)
  expect(columnBottomBandHas(shot, keyCols[3]!, [0, 255, 0]), '7K 中间列不应出现 mania-note2 / mania-key2 的绿色').toBe(false)
  // 音符在判定线上（4000ms）：中间列是 mania-noteS 的黄色（与 keyS 的蓝不同），不是 mania-note2 的绿，也不是 mania-note1 的红。
  await seekToNoteApproaching(page)
  const shot2 = await stageShot(page)
  const noteCols = await readColumns(page)
  expect(hitLineBandHas(shot2, noteCols, noteCols[3]!, [255, 255, 0], -110, 0), '7K 中间列的音符像素应是 mania-noteS 的黄色').toBe(true)
  expect(hitLineBandHas(shot2, noteCols, noteCols[3]!, [0, 255, 0], -110, 0), '7K 中间列的音符不应是 mania-note2 的绿色').toBe(false)
  expect(hitLineBandHas(shot2, noteCols, noteCols[3]!, [255, 0, 0], -110, 0), '7K 中间列的音符不应是 mania-note1 的红色').toBe(false)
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
  expect.soft(cols[0]!.leftLine.visible).toBe(true)
  expect.soft(cols[0]!.leftLine.colour).toEqual({ r: 255, g: 255, b: 255, a: 255 })
  expect.soft(cols.map((c) => c.rightLine.visible)).toEqual([false, false, false, true])
  // 像素：列 0 与列 1 之间，列 1 的左线是白色，它的 x 与钩子一致（±2 截图像素）。
  const shot = await stageShot(page)
  // 线宽：左线宽 = 2 × 0.74 × gameScale（官方 LegacyStageBackground.cs:121、:134 的 Scale.X = 0.74，LegacySkin.cs:279 的 ColumnLineWidth 缺省 2）。
  // gameScale = min(画布宽/1024, 画布高/768)（GAME_AREA 1024×768，与 ManiaPlayfieldRenderer.ts 的 createLayout 同一算式，这里手写不 import）。
  const gameScaleCanvas = Math.min(shot.png.width / 1024, shot.png.height / 768)
  expect.soft(Math.abs(cols[1]!.leftLine.width - 2 * 0.74 * gameScaleCanvas), `列 1 左线宽应为 2×0.74×gameScale（${(2 * 0.74 * gameScaleCanvas).toFixed(4)}）`).toBeLessThan(0.02)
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

test('列线（R2）：Version 2.5 的皮肤在每个空隙左端有白色右线，不写 Version 的同一份皮肤没有；最后一列的右线两份都在（官方 LegacyStageBackground.cs:101，LegacySkinDecoder.cs:69）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  // 只换 [General] Version 一行，其余字段同一份。两份都声明 ColumnSpacing：空隙（20 × 1.6 = 32 逻辑像素）宽于右线。
  // 官方右线贴在列的右缘外侧，不是最后一列的会被下一列的底色盖住（ColumnFlow.cs:53-61 按列序画，LegacyStageBackground.cs:58 不裁剪），
  // 所以右线的有无只能在空隙里看：判据读像素。钩子的 rightLine.visible 留作辅助。
  const body = '[Mania]\nKeys: 4\nColumnWidth: 30,30,30,30\nColumnSpacing: 20,20,20\nColour1: 255,0,0\nColour2: 0,255,0\nColour3: 0,0,255\nColour4: 255,255,0\n'
  const files = {
    'mania-key1.png': pngOf([200, 200, 200]),
    'mania-key1D.png': pngOf([200, 200, 200]),
  }
  await importSkinViaSettings(page, buildOsk(`[General]\nName: 39h v25\nVersion: 2.5\n\n${body}`, files))
  await importOszAndStart(page, buildManiaOsz(4, 0))
  const withV = await readColumns(page)
  expect.soft(withV.map((c) => c.rightLine.visible), '辅助：钩子的右线可见性').toEqual([true, true, true, true])
  checkRightLinesInGaps(await stageShot(page), withV, true, testInfo, 'Version 2.5')

  // 换成没写 Version 的皮肤，同一局里重新导入、重新开局（回主菜单后走真实的入口，不吞错）。
  await clickToolbarHomeAndReachSongSelect(page)
  await importSkinViaSettings(page, buildOsk(`[General]\nName: 39h no version\n\n${body}`, files))
  await importOszAndStart(page, buildManiaOsz(4, 0))
  const noV = await readColumns(page)
  expect.soft(noV.map((c) => c.rightLine.visible), '辅助：钩子的右线可见性').toEqual([false, false, false, true])
  checkRightLinesInGaps(await stageShot(page), noV, false, testInfo, '不写 Version')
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
    expect.soft(Math.abs(gap / cols[i]!.width - ratios[i]!), `钩子：列 ${i} 与列 ${i + 1} 的空隙比例`).toBeLessThan(1e-6)
  }
  // 像素（独立于钩子）：相邻列中心的像素距离 = (列宽 + 列距) × gameScale；列宽 = 30 × 1.6 = 48，列距 = 声明值 × 1.6
  // （官方解码的 1.6，`LegacyManiaSkinDecoder.cs:77-78`，这里手写）。gameScale 从截图尺寸算：游戏区 1024×768 缩放到播放区元素里，
  // 取 min(宽/1024, 高/768)。这样判据不依赖钩子的 x、宽，钩子给错了几何，像素照样会红。
  const shot = await stageShot(page)
  const yCss = shot.cssHeight * 0.3
  const gsPng = Math.min(shot.png.width / 1024, shot.png.height / 768)
  const spans = cols.map((c, i) => {
    const { from, to } = centreOf(c)
    return colourSpanAtRow(shot, yCss, COLOURS[i]!, from, to)
  })
  for (let i = 0; i < 4; i++) expect(spans[i], `列 ${i} 的颜色应当在像素里找得到`).not.toBeNull()
  const declared = [10, 20, 30]
  const mid = (s: { min: number; max: number }): number => (s.min + s.max) / 2
  for (let i = 0; i < 3; i++) {
    const pitchPx = mid(spans[i + 1]!) - mid(spans[i]!)
    const expectedPx = (48 + declared[i]! * 1.6) * gsPng
    expect(Math.abs(pitchPx - expectedPx), `像素：列 ${i} 到列 ${i + 1} 的中心距离（${pitchPx}px）应为 (48 + ${declared[i]! * 1.6}) × gameScale = ${expectedPx.toFixed(1)}px`).toBeLessThanOrEqual(3)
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
  expect.soft(cols.map((c) => c.background)).toEqual([black, black, black, black, black])
  await expectColumnNames(page, 'note', ['mania-note1', 'mania-note2', 'mania-noteS', 'mania-note2', 'mania-note1'])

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
  expect.soft(cols.map((c) => c.background)).toEqual([
    { r: 255, g: 0, b: 0, a: 255 },
    { r: 0, g: 255, b: 0, a: 255 },
    { r: 0, g: 0, b: 255, a: 255 },
    { r: 255, g: 255, b: 0, a: 255 },
  ])
  await expectColumnNames(page, 'note', ['mania-note1', 'mania-note2', 'mania-note2', 'mania-note1'])
  // 像素：列 0 的音符颜色是导入的 mania-note1（品红），不是内置图。
  await seekToNoteApproaching(page)
  const shot = await stageShot(page)
  const cols2 = await readColumns(page)
  expect(hitLineBandHas(shot, cols2, cols2[0]!, [255, 0, 255], -110, 0), '列 0 的音符像素应是导入的 mania-note1 品红').toBe(true)
  expect(errors).toEqual([])
})

// 20j 起没导入皮肤时是内置外观（官方 Argon）：旧版的列背景（`Colour{N}`，缺省黑）与白色列线一个都不画；Argon 自己的列背景是槽位色 Darken(3) 不透明度 0.8（`ArgonColumnBackground.cs:65`），
// 相邻两列之间隔 2 个逻辑单位（`ArgonColumnBackground`/`ManiaArgonSkinTransformer.cs` 的列间距 1 × 2）；音符仍取 `mania-note-normal`（钩子读的挑选结果）。
test('没导入皮肤：内置外观（Argon）不画旧版列背景与列线，列距 2 个逻辑单位，列色是 Argon 的槽位色底；音符取内置图（中间列也取 mania-note-normal）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildManiaOsz(7, 3))

  // 钩子：结构对照（辅助）。
  const cols = await readColumns(page)
  expect.soft(cols.every((c) => c.background === null)).toBe(true)
  expect.soft(cols.every((c) => c.leftLine.visible === false && c.rightLine.visible === false)).toBe(true)
  expect.soft(cols.every((c) => c.note === 'mania-note-normal')).toBe(true)
  // 列宽 60：列 0 不是特殊列，它的像素宽 / 60 就是缩放比；列距 2 个逻辑单位。
  const gapPx = 2 * (cols[0]!.width / 60)
  for (let i = 0; i < 6; i++) {
    expect.soft(Math.abs(cols[i + 1]!.x - (cols[i]!.x + cols[i]!.width) - gapPx), `无皮肤时列 ${i} 与列 ${i + 1} 之间应隔 2 个逻辑单位（${gapPx} px）`).toBeLessThan(1e-3)
  }
  const argon = await page.evaluate(() => {
    const reading = (window as unknown as { __owManiaArgon?: () => { stage: { columns: ReadonlyArray<{ background: { tint: number; alpha: number } }> } | null } }).__owManiaArgon?.()
    return reading?.stage ? reading.stage.columns.map((c) => ({ tint: c.background.tint, alpha: c.background.alpha })) : null
  })
  expect(argon, '没导入皮肤时应走内置外观（__owManiaArgon.stage 非空）').not.toBeNull()
  expect(argon!.length, 'Argon 的列背景读数应与列数一致').toBe(cols.length)

  // 像素判据（39h 修复轮 1）：与 seekToNoteApproaching 同一个截图时机。取样放在判定线以上、音符带以上：
  // 这张谱面 3600 ms 时判定线以上只有列 3 的 4000 ms 音符（判定线上方约 47–75 px），取样行全在判定线上方 150–200 px。
  await seekToNoteApproaching(page)
  const shot = await stageShot(page)
  const lineY = yAtHitLine(cols, shot)
  const rowsCss: number[] = []
  for (let y = lineY - 200; y <= lineY - 150; y += 5) rowsCss.push(y)
  const at = (xCss: number, yCss: number) => shot.png.getPixel(Math.round(xCss * shot.sx), Math.round(yCss * shot.sy))

  // (1) 列边界 ±2 px 内没有白色列线：非白 = 三个通道都 < 128。
  const boundaries = [cols[0]!.x, ...cols.map((c) => c.x + c.width)]
  let firstWhite: string | null = null
  for (const bx of boundaries) {
    for (const y of rowsCss) {
      for (let d = -2; d <= 2 && firstWhite === null; d++) {
        const xc = Math.round(bx * shot.sx) + d
        const yc = Math.round(y * shot.sy)
        const p = shot.png.getPixel(xc, yc)
        if (Math.max(p[0], p[1], p[2]) >= 128) firstWhite = `画布 (${xc}, ${yc}) = ${p.slice(0, 3).join(',')}`
      }
    }
  }
  // 两条像素判据都要评估完：失败项先攒进 pixelFailures，最后一条硬断言一起报出（否则第一条硬断言会把第二条挡住）。
  const pixelFailures: string[] = []
  if (firstWhite !== null) pixelFailures.push(`列边界 ±2 px 内出现白色列线像素（首处 ${firstWhite}）`)

  // (2) 列中心的像素 = Argon 列背景（槽位色 Darken(3)，不透明度 0.8，读数里的真实 tint / alpha）盖在列外参考点（同一 y，列区左右各 REF_GAP 外）的背景上：
  // 期望 = α × tint + (1 − α) × 参考，逐通道取最大差，不超过容差。
  // 容差 4：背景是中间略亮的径向渐变，参考点与列中心相距约 316 px，实测背景差 3，经 (1 − α) = 0.2 衰减后可以忽略；同一行相邻像素的最大通道差为 1（噪声，见下面的 noise）。
  // 旧版的黑底色列背景（0,0,0，不透明度 1）若被画出来，列中心会是 0.2 × 参考以内的近黑，与上面的期望差 ≥ 30，远超容差。
  const NO_SKIN_BG_TOLERANCE = 4
  const REF_GAP = 20
  const shotWidthCss = shot.png.width / shot.sx
  const refLeft = Math.max(0, cols[0]!.x - REF_GAP)
  const last = cols[cols.length - 1]!
  const refRight = Math.min(shotWidthCss - 1, last.x + last.width + REF_GAP)
  let worst = { diff: 0, where: '' }
  for (const c of cols) {
    const cx = c.x + c.width / 2
    for (const y of rowsCss) {
      const pc = at(cx, y)
      const bg = argon![c.column]!
      const tintRgb = [(bg.tint >> 16) & 255, (bg.tint >> 8) & 255, bg.tint & 255]
      for (const [side, xr] of [['左', refLeft], ['右', refRight]] as const) {
        const pr = at(xr, y)
        const want = tintRgb.map((t, k) => bg.alpha * t + (1 - bg.alpha) * pr[k]!)
        const diff = Math.max(Math.abs(pc[0] - want[0]!), Math.abs(pc[1] - want[1]!), Math.abs(pc[2] - want[2]!))
        if (diff > worst.diff) worst = { diff, where: `列 ${c.column} 中心 (${cx.toFixed(1)}, ${y.toFixed(1)}) = ${pc.slice(0, 3).join(',')}，期望 ${want.map((v) => v.toFixed(1)).join(',')}（tint ${tintRgb.join(',')}、α ${bg.alpha}，${side}侧参考 (${xr}) = ${pr.slice(0, 3).join(',')}）` }
      }
    }
  }

  // (3) 背景噪声（同一张图）：左右两段参考外 60 px 内，同一行相邻像素的最大通道差。
  let noise = 0
  for (const y of rowsCss) {
    for (const [from, to] of [[Math.max(0, refLeft - 60), refLeft], [refRight, Math.min(shotWidthCss - 1, refRight + 60)]] as const) {
      for (let x = from; x < to; x++) {
        const a = at(x, y)
        const b = at(x + 1, y)
        noise = Math.max(noise, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
      }
    }
  }
  testInfo.annotations.push({ type: 'pixel', description: JSON.stringify({ lineY, rows: [rowsCss[0], rowsCss[rowsCss.length - 1]], refLeft, refRight, worst: worst.diff, where: worst.where, noise, tolerance: NO_SKIN_BG_TOLERANCE }) })
  if (worst.diff > NO_SKIN_BG_TOLERANCE) pixelFailures.push(`列中心的像素与 Argon 列背景的期望最大通道差 ${worst.diff} 超过容差 ${NO_SKIN_BG_TOLERANCE}（${worst.where}）`)
  expect(pixelFailures, '没导入皮肤的像素判据：列边界无白色列线，且列中心是 Argon 的列背景色盖在背景上').toEqual([])

  expect(errors).toEqual([])
})

