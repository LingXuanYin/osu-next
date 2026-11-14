// 39d 号票（mania 一侧）：note/key 按贴图自身显示尺寸画。官方出处见 `.tmp/39d-fix-r1.md` 尺寸
// 规则表——`LegacyNotePiece.cs:57-64`：宽=列宽（`DrawWidth`），高=`texture.DisplayHeight ×
// (WidthForNoteHeightScale ?? DrawWidth) / texture.DisplayWidth`（本仓宽度公式本身有既有的 0.9
// 列间隙设计，高度换算改用「本仓实际画出来的宽」保持贴图不变形，工作文件表格已记录这不是官方
// 公式原样，是保持宽高比不变形的适配）；`LegacyKeyArea.cs:44-57` + `osu-framework Sprite.cs:184-185`：
// key 图宽=列宽，**高=贴图自身原生显示高度，不做任何相对/封顶换算**。mania 没有裁切上限
// （`WithMaximumSize` 在 `LegacyNotePiece.cs` 全文零命中），所以没有第三条裁切用例。
//
// 断言纪律：不读 DOM/CSS，只读 `page.screenshot()` 真实解码像素；期望尺寸从**夹具贴图的原生像素
// 尺寸 + 独立手算的官方公式**得出，不 import `ManiaPlayfieldRenderer.ts` 里被测的尺寸计算逻辑。
// `createLayout`/`toCanvas` 是模块私有函数（未导出），与 `tests/39c-mania-skin.spec.ts` 同一做法
// ——本文件在 Node 侧独立重算一遍几何公式，不 import 生产代码的私有实现。
//
// 音符落在整拍网格上（`skin39d.ts` 的 `MANIA_TAP_TIME_MS` 是 `MANIA_TIMING_BEAT_LENGTH_MS` 的整数倍）
// ⇒ `closestBeatDivisor` 恒返回 1 ⇒ 时值染色 tint 恒为白（0xffffff，乘法不变），贴图颜色可以直接读，
// 不需要再叠一层 tint 换算。

import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

/** 视觉验证证据——不用 `test.info().attach()`（实测通过的测试不会把附件写进 `test-results/`，
 *  云端 `scp -r test-results` 拉不回本机，见 `.tmp/39d-fix-r1.md`），直接写文件，工作树里
 *  `test-results/` 本来就会被整份拉回本机。 */
function writeVisualPng(name: string, png: Buffer): void {
  const dir = 'test-results/39d-visual'
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/${name}.png`, png)
}
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hideHudForPixels, hidePauseMenuForPixels } from './helpers/pauseMenu'
import {
  buildSolidColorPng,
  decodePng,
  scanVerticalRun,
  scanHorizontalRun,
  buildManiaSkinOsk,
  buildManiaFixtureOsz,
  MANIA_TAP_TIME_MS,
  MANIA_KEYS,
  buildManiaHoldFixtureOsz,
  MANIA_HOLD_HEAD_TIME_MS,
  MANIA_HOLD_TAIL_TIME_MS,
} from './helpers/skin39d'
import { zipSync } from 'fflate'

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39d-mania.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39d-mania.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // 39d 修复：见 `tests/39d-osu-legacy-texture-sizes.spec.ts` 同名函数头注释——`ResizeObserver`
  // 追加纠正画布尺寸是异步的，不等它会读到与渲染器实际使用的旧尺寸不一致的 `el.clientWidth`。
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
}

async function stageBox(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

/** 39d 修复：见 `tests/39d-osu-legacy-texture-sizes.spec.ts` 同名函数头注释——暂停后再 seek 是
 *  确定性的，播放态下 seek 到音符自己的时刻后游戏会继续按真实时间流逝，容易漂过判定窗口/淡出
 *  窗口导致截图时物件已经消失（云端实测过，见 `.tmp/39d-fix-r1.md`）。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await hideHudForPixels(page) // 底部居中的歌曲进度（时间行 + 条）压在键区 / hold 头的扫描列上
}

// 版式几何推导——**不是**「没有导入皮肤」的本仓默认（90 等宽）。本文件的夹具皮肤*导入了*
// `skin.ini`（只是没写 `[Mania]` 段），这条路径回落的是官方旧版默认几何
// （`LegacySkin.cs:136-139` + `LegacyManiaSkinConfiguration.cs:67-80`：ColumnWidth 全填 48、
// HitPosition=124.8，**两者都已经是 x768 空间**，不需要再乘 1.6——`tests/39c-mania-skin.spec.ts`
// 第二条用例头注释与其「已导入的旧版皮肤没有当前键位数的 [Mania] 段」用例逐字同一个结论，
// 这里独立重算。「没有导入任何 `.osk`」才是 90 等宽那条默认路径，见
// `tests/39d-default-skin-unaffected.spec.ts`（那个文件全程不 import 皮肤，用的是另一套常量）。
// 云端实测核对过（游程中心 572 vs 预测 572.5，y=604 vs 预测 603，见 `.tmp/39d-fix-r1.md`）。
const LEGACY_DEFAULT_COLUMN_WIDTH = 48
const LEGACY_DEFAULT_HIT_POSITION = 124.8
const LOGICAL_COLUMN_WIDTH = LEGACY_DEFAULT_COLUMN_WIDTH
const HIT_LINE_FROM_TOP_LOGICAL = 768 - LEGACY_DEFAULT_HIT_POSITION // 643.2
const STAGE_WIDTH_LOGICAL = LOGICAL_COLUMN_WIDTH * MANIA_KEYS // 192
const START_X_LOGICAL = (1024 - STAGE_WIDTH_LOGICAL) / 2 // 416
const COLUMN0_CENTRE_X_LOGICAL = START_X_LOGICAL + LOGICAL_COLUMN_WIDTH / 2 // 440

function computeGameScale(canvasWidth: number, canvasHeight: number): { gameScale: number; gameOffsetX: number; gameOffsetY: number } {
  const gameScale = Math.min(canvasWidth / 1024, canvasHeight / 768)
  const gameOffsetX = (canvasWidth - 1024 * gameScale) / 2
  const gameOffsetY = (canvasHeight - 768 * gameScale) / 2
  return { gameScale, gameOffsetX, gameOffsetY }
}

test('mania 音符（tap）：非标准宽高比贴图按「本仓实际画出的宽 × 贴图自身宽高比」定高度，不是写死的 TAP_HEIGHT', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NOTE_W = 40
  // 1.5:1（高>宽）——高度基准是 LEGACY_DEFAULT_COLUMN_WIDTH(48)*gameScale（修复轮 2 起不再乘 0.9，
  // 见下方 `noteHeightBasisLogical` 注释），选 20/40=0.5 这个比例算出的期望值跟旧写死值
  // 22*gameScale 数值上太接近，拔线变异「formula 恒回落旧写死值」时两者容差内分辨不出来
  // （云端拔线实测踩过，见 `.tmp/39d-fix-r1.md`）——换成跟 22*gameScale 明显拉开距离的比例。
  const NOTE_H = 60
  const NOTE_RGB: [number, number, number] = [220, 50, 180]

  const osk = buildManiaSkinOsk({ 'mania-note1.png': buildSolidColorPng(NOTE_W, NOTE_H, [...NOTE_RGB, 255]) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaFixtureOsz())

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  // 整拍网格上的音符时刻——此刻 relative=0（`ScrollPositioner.positionAt(objectTime,objectTime)`
  // 恒为 0），音符精确落在判定线上（anchor(0.5,0.5) 居中锚定）。
  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_TAP_TIME_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-tap', png)
  const decoded = decodePng(png)

  // 39d 修复轮 2：这份夹具导入了皮肤（即使没有 `[Mania]` 段），`getSkinTextureScale('mania-note-normal')`
  // 有定义值，高度基准改成 `noteHeightScaleOverrideLogical ?? columnWidthLogical`——未声明
  // `WidthForNoteHeightScale`（本夹具没有 `[Mania]` 段，回落到官方合成默认配置）时官方链路
  // （`LegacySkin.cs:147-150`）落到 `MinimumColumnWidth`，合成默认配置的 `ColumnWidth` 全填
  // `DEFAULT_COLUMN_SIZE=48`，`MinimumColumnWidth` 也是 48——数值上与 `LOGICAL_COLUMN_WIDTH` 相等，
  // 但语义是两个不同的字段（此前这里用 `widthBasis=列宽*0.9` 是没意识到"宽度公式改了、高度基准
  // 不再共享同一个打过折扣的宽度值"，云端跑出的真实差异是 10% 的高度偏差）。
  const noteHeightBasisLogical = LOGICAL_COLUMN_WIDTH // = MinimumColumnWidth，见上方注释
  const expectedHeightCanvasPx = noteHeightBasisLogical * gameScale * (NOTE_H / NOTE_W)

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN0_CENTRE_X_LOGICAL * gameScale)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + HIT_LINE_FROM_TOP_LOGICAL * gameScale)

  const isNoteColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - NOTE_RGB[0]) < 10 && Math.abs(p[1] - NOTE_RGB[1]) < 10 && Math.abs(p[2] - NOTE_RGB[2]) < 10 && p[3] > 200

  const scanMargin = Math.max(40, expectedHeightCanvasPx)
  const yStart = Math.max(0, Math.round(hitLineYCanvas - scanMargin))
  const yEnd = Math.min(decoded.height - 1, Math.round(hitLineYCanvas + scanMargin))
  const run = scanVerticalRun(decoded, centreXCanvas, yStart, yEnd, isNoteColour)

  expect(run, `x=${centreXCanvas} 一整列应扫到音符颜色 ${NOTE_RGB} 的连续游程，实际没扫到`).not.toBeNull()

  const actualHeight = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, gameScale * 4)
  const oldFixedHeight = 22 * gameScale
  expect(
    Math.abs(actualHeight - expectedHeightCanvasPx) <= tolerancePx,
    `音符真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（高度基准 ${noteHeightBasisLogical}（MinimumColumnWidth）× gameScale × 贴图宽高比 ${NOTE_H}/${NOTE_W}），实际 ${actualHeight}px（游程 ${run!.start}-${run!.end}）——若接近旧写死值 ${oldFixedHeight.toFixed(1)}px 说明贴图宽高比未参与计算`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('mania key 图：高度取贴图自身原生显示高度，不是写死的 KEY_STRIP_HEIGHT、也不按列宽换算', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const KEY_SIZE = 50 // 明显不同于旧的写死高度 36
  const KEY_RGB: [number, number, number] = [30, 220, 90]

  const osk = buildManiaSkinOsk({
    'mania-key1.png': buildSolidColorPng(KEY_SIZE, KEY_SIZE, [...KEY_RGB, 255]),
    'mania-key1D.png': buildSolidColorPng(KEY_SIZE, KEY_SIZE, [...KEY_RGB, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaFixtureOsz())

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  // key strip 是时间无关的静态元素（不随谱面时间滚动），不需要 seek——与
  // `tests/39c-mania-skin.spec.ts` 同一前提，等 `waitForGameplayPlaying` 之后直接截图。
  // 不暂停，所以不经 `pauseGameplay`：自己让 HUD 不画（底部居中的歌曲进度压在 key 图的扫描列上，游程被截成 26 px）。
  await hideHudForPixels(page)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-key', png)
  const decoded = decodePng(png)

  const expectedHeightCanvasPx = KEY_SIZE * gameScale // 原生像素直接乘 gameScale，不乘列宽、不乘 0.9

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN0_CENTRE_X_LOGICAL * gameScale)
  // 39k D394：按键图底边贴列底、向上画（官方 `LegacyKeyArea.cs:53` Origin BottomCentre，`:86-87` 下行时锚在 BottomCentre；键位区是整列高的子元素 `Column.cs:98`）；
  // 旧版舞台上下留白为 0（`Stage.cs:176-177`），列底 = 1024×768 游戏区的底边。图高仍取贴图自身的原生高度。
  const columnBottomYCanvas = Math.round(box.top + gameOffsetY + 768 * gameScale)

  const isKeyColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - KEY_RGB[0]) < 10 && Math.abs(p[1] - KEY_RGB[1]) < 10 && Math.abs(p[2] - KEY_RGB[2]) < 10 && p[3] > 200

  // 底边贴列底，往上长——扫描从明显高过预测高度的位置开始，往下扫到列底（画布下沿）为止。
  const yStart = Math.max(0, Math.round(columnBottomYCanvas - (expectedHeightCanvasPx + 20)))
  const yEnd = Math.min(decoded.height - 1, columnBottomYCanvas)
  const run = scanVerticalRun(decoded, centreXCanvas, yStart, yEnd, isKeyColour)

  expect(run, `x=${centreXCanvas} 一整列应扫到 key 颜色 ${KEY_RGB} 的连续游程，实际没扫到`).not.toBeNull()

  const actualHeight = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, gameScale * 4)
  const oldFixedHeight = 36 * gameScale
  const ifUsedColumnWidth = LOGICAL_COLUMN_WIDTH * gameScale * 0.9 // 若误用了"按列宽换算"会落在这个数量级附近
  expect(
    Math.abs(actualHeight - expectedHeightCanvasPx) <= tolerancePx,
    `key 真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（贴图原生 ${KEY_SIZE} × gameScale(${gameScale.toFixed(3)})，不做任何相对换算），实际 ${actualHeight}px（游程 ${run!.start}-${run!.end}）——若接近旧写死值 ${oldFixedHeight.toFixed(1)}px 或按列宽换算的 ${ifUsedColumnWidth.toFixed(1)}px 说明公式没接对`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('mania 音符：导入皮肤声明 WidthForNoteHeightScale 时用它定高度，宽度按整列宽画（不打 0.9 折扣）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NOTE_W = 30
  const NOTE_H = 50 // 比例 5:3，跟已有第一条用例的 1.5:1 明显不同，互不巧合重合
  const NOTE_RGB: [number, number, number] = [90, 60, 240]

  // [Mania] 段：ColumnWidth 100,20,20,20（×1.6 后是 160,32,32,32，列0宽160），
  // WidthForNoteHeightScale:40（×1.6 后是 64）。
  // 39d 修复轮 3 守护缺口 N3：核实方拔线（导入皮肤时宽度恢复 ×0.9）实测本用例原来用列0宽32 时
  // 只差 3px（32*0.9375=30 vs 32*0.9375*0.9=27），容差 4px 吞掉了这个差异，4/4 全绿——列宽改大到
  // 160 后同样的 0.9 折扣差出 15px（160*0.9375*0.1≈15），是容差（4px）的 2 倍以上，才有真正的
  // 判别力。
  const skinIni = `[General]\nName: 39d mania Fixture Skin R2\nAuthor: 39d\n\n[Mania]\nKeys: 4\nColumnWidth: 100,20,20,20\nWidthForNoteHeightScale: 40\n`
  const osk = Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode(skinIni),
      'mania-note1.png': new Uint8Array(buildSolidColorPng(NOTE_W, NOTE_H, [...NOTE_RGB, 255])),
    }),
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaFixtureOsz()) // 默认 noteX=64 → 列0

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  // 本用例专属的列位置几何——ColumnWidth 与已有文件顶部的 LEGACY_DEFAULT 常量组不一样，
  // 不能复用那组，独立按 [160,32,32,32] 手算（公式见上方大段说明）。
  const COL0_WIDTH_LOGICAL = 160
  const STAGE_WIDTH_LOGICAL_R2 = 160 + 32 + 32 + 32 // 256
  const START_X_LOGICAL_R2 = (1024 - STAGE_WIDTH_LOGICAL_R2) / 2 // 384
  const COLUMN0_CENTRE_X_LOGICAL_R2 = START_X_LOGICAL_R2 + COL0_WIDTH_LOGICAL / 2 // 464
  const NOTE_HEIGHT_SCALE_OVERRIDE_LOGICAL = 40 * 1.6 // 64

  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_TAP_TIME_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-width-for-note-height-scale', png)
  const decoded = decodePng(png)

  const expectedWidthCanvasPx = COL0_WIDTH_LOGICAL * gameScale // 不打 0.9 折扣
  const expectedHeightCanvasPx = NOTE_HEIGHT_SCALE_OVERRIDE_LOGICAL * gameScale * (NOTE_H / NOTE_W)

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN0_CENTRE_X_LOGICAL_R2 * gameScale)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + HIT_LINE_FROM_TOP_LOGICAL * gameScale)

  const isNoteColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - NOTE_RGB[0]) < 10 && Math.abs(p[1] - NOTE_RGB[1]) < 10 && Math.abs(p[2] - NOTE_RGB[2]) < 10 && p[3] > 200

  // 高度：跟已有用例同一手法，竖直扫一整列。
  const heightScanMargin = Math.max(40, expectedHeightCanvasPx)
  const yStart = Math.max(0, Math.round(hitLineYCanvas - heightScanMargin))
  const yEnd = Math.min(decoded.height - 1, Math.round(hitLineYCanvas + heightScanMargin))
  const heightRun = scanVerticalRun(decoded, centreXCanvas, yStart, yEnd, isNoteColour)
  expect(heightRun, `x=${centreXCanvas} 一整列应扫到音符颜色 ${NOTE_RGB} 的连续游程，实际没扫到`).not.toBeNull()
  const actualHeight = heightRun!.end - heightRun!.start + 1

  // 宽度：在音符纵向范围内找一行水平扫描。39d 修复轮 2 云端实测发现：tap 精灵是
  // `sprite.anchor.set(0.5)`——**居中锚定**（`ManiaPlayfieldRenderer.ts:454`），不是"顶边贴判定线
  // 往下长"（那是 hold 头/尾/body 的锚点，`:476-478`，跟 tap 是两回事，此前这行注释是没查代码的
  // 臆断）——`position.y=hitLineYCanvas` 就是音符纵向中点，直接在这一行水平扫描即可，不需要用
  // `actualHeight` 往下偏移（偏移反而会扫到判定线以下、音符范围之外）。
  const widthScanY = hitLineYCanvas
  const widthScanMargin = Math.max(40, expectedWidthCanvasPx)
  const xStart = Math.max(0, Math.round(centreXCanvas - widthScanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(centreXCanvas + widthScanMargin))
  const widthRun = scanHorizontalRun(decoded, widthScanY, xStart, xEnd, isNoteColour)
  expect(widthRun, `y=${widthScanY} 一整行应扫到音符颜色 ${NOTE_RGB} 的连续游程，实际没扫到`).not.toBeNull()
  const actualWidth = widthRun!.end - widthRun!.start + 1

  const tolerancePx = Math.max(4, gameScale * 4)
  const oldWidthWith09 = COL0_WIDTH_LOGICAL * gameScale * 0.9
  const heightIfUsedColumnWidthInstead = COL0_WIDTH_LOGICAL * gameScale * (NOTE_H / NOTE_W)

  expect(
    Math.abs(actualWidth - expectedWidthCanvasPx) <= tolerancePx,
    `音符真实渲染宽度应 ≈ ${expectedWidthCanvasPx.toFixed(1)}px（列宽 ${COL0_WIDTH_LOGICAL} × gameScale，不打 0.9 折扣），实际 ${actualWidth}px（游程 ${widthRun!.start}-${widthRun!.end}）——若 ≈ ${oldWidthWith09.toFixed(1)}px 说明仍在用未导入皮肤那条 ×0.9 的旧公式`,
  ).toBe(true)
  expect(
    Math.abs(actualHeight - expectedHeightCanvasPx) <= tolerancePx,
    `音符真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（WidthForNoteHeightScale 声明值 ${NOTE_HEIGHT_SCALE_OVERRIDE_LOGICAL} × gameScale × 贴图宽高比 ${NOTE_H}/${NOTE_W}），实际 ${actualHeight}px（游程 ${heightRun!.start}-${heightRun!.end}）——若 ≈ ${heightIfUsedColumnWidthInstead.toFixed(1)}px 说明没有接上 WidthForNoteHeightScale，仍在用列宽当高度基准`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('mania 音符高度：未声明 WidthForNoteHeightScale 时回落 MinimumColumnWidth（全体列宽最小值），不是当前列自己的列宽', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NOTE_W = 30
  const NOTE_H = 60 // 比例 2:1
  const NOTE_RGB: [number, number, number] = [240, 160, 20]

  // 同一组 ColumnWidth（32,80,80,32，最小值 32），但不声明 WidthForNoteHeightScale——
  // 官方回落用的是全体列宽的最小值 32，不是列1自己的列宽 80。物件故意放在列1（宽80≠最小值32）
  // 才能分辨"回落到全局最小值"与"误用当前列自己的列宽"这两种实现。
  // 39h 修复轮 1（夹具改动，测量与判据不变）：物件在列 1，4K 的列 1 是类型 2（官方 `LegacyManiaColumnElement.cs:33-40`：
  // 到边缘的距离 1 为奇数 → "2"），音符贴图查 `mania-note2`，不查 `mania-note1`。原夹具只给 `mania-note1`，
  // 导入的皮肤在列 1 会回落到内置图，此处的尺寸与颜色判据就测不到导入的文件。补 `mania-note2.png`：尺寸与颜色同
  // `mania-note1`，所以宽高比、期望值与颜色判据都不变。
  const skinIni = `[General]\nName: 39d mania Fixture Skin R2b\nAuthor: 39d\n\n[Mania]\nKeys: 4\nColumnWidth: 20,50,50,20\n`
  const osk = Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode(skinIni),
      'mania-note1.png': new Uint8Array(buildSolidColorPng(NOTE_W, NOTE_H, [...NOTE_RGB, 255])),
      'mania-note2.png': new Uint8Array(buildSolidColorPng(NOTE_W, NOTE_H, [...NOTE_RGB, 255])),
    }),
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaFixtureOsz({ noteX: 192 })) // floor(192*4/512)=1 → 列1

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  const COL0_WIDTH_LOGICAL = 32
  const COL1_WIDTH_LOGICAL = 80
  const STAGE_WIDTH_LOGICAL_R2 = 32 + 80 + 80 + 32 // 224
  const START_X_LOGICAL_R2 = (1024 - STAGE_WIDTH_LOGICAL_R2) / 2 // 400
  const COLUMN1_CENTRE_X_LOGICAL_R2 = START_X_LOGICAL_R2 + COL0_WIDTH_LOGICAL + COL1_WIDTH_LOGICAL / 2 // 400+32+40=472
  const MINIMUM_COLUMN_WIDTH_LOGICAL = Math.min(COL0_WIDTH_LOGICAL, COL1_WIDTH_LOGICAL, COL1_WIDTH_LOGICAL, COL0_WIDTH_LOGICAL) // 32

  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_TAP_TIME_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-min-column-width-fallback', png)
  const decoded = decodePng(png)

  const expectedHeightCanvasPx = MINIMUM_COLUMN_WIDTH_LOGICAL * gameScale * (NOTE_H / NOTE_W)

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN1_CENTRE_X_LOGICAL_R2 * gameScale)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + HIT_LINE_FROM_TOP_LOGICAL * gameScale)

  const isNoteColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - NOTE_RGB[0]) < 10 && Math.abs(p[1] - NOTE_RGB[1]) < 10 && Math.abs(p[2] - NOTE_RGB[2]) < 10 && p[3] > 200

  const scanMargin = Math.max(40, expectedHeightCanvasPx)
  const yStart = Math.max(0, Math.round(hitLineYCanvas - scanMargin))
  const yEnd = Math.min(decoded.height - 1, Math.round(hitLineYCanvas + scanMargin))
  const run = scanVerticalRun(decoded, centreXCanvas, yStart, yEnd, isNoteColour)

  expect(run, `x=${centreXCanvas} 一整列应扫到音符颜色 ${NOTE_RGB} 的连续游程，实际没扫到`).not.toBeNull()

  const actualHeight = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, gameScale * 4)
  const heightIfUsedOwnColumnWidth = COL1_WIDTH_LOGICAL * gameScale * (NOTE_H / NOTE_W) // 若误用列1自己的80

  expect(
    Math.abs(actualHeight - expectedHeightCanvasPx) <= tolerancePx,
    `音符真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（MinimumColumnWidth=${MINIMUM_COLUMN_WIDTH_LOGICAL} × gameScale × 贴图宽高比 ${NOTE_H}/${NOTE_W}），实际 ${actualHeight}px（游程 ${run!.start}-${run!.end}）——若 ≈ ${heightIfUsedOwnColumnWidth.toFixed(1)}px 说明误用了当前列（列1，宽80）自己的列宽，不是全体列宽的最小值`,
  ).toBe(true)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3（本机续作）：守护缺口 N2（真实 hold note 端到端，恒回落 TAP_HEIGHT 的变异必须红）+
// 票面范围内没做完的 parity 第 7 条 mania 一半（hold 头/尾贴图名回落链）。以上四份既有用例全部
// 只用 tap（`buildManiaFixtureOsz`），核实方指出这是 N2 的根因——`buildManiaHoldFixtureOsz()`
// 补一个真实 hold（`type=128`）。头 anchor(0.5,0) 顶边贴判定线往下长、尾 anchor(0.5,1) 底边贴自己
// 的 y 往上长（`ManiaPlayfieldRenderer.ts:482-483`）——本文件两条新用例都只在
// `trackTimeMs===headTimeMs` 时采样（`relativeHead` 恒为 0，头精确落在判定线上，与已有 tap 用例
// 同一前提），尾的绝对位置不预测（那要牵涉 `ScrollPositioner` 内部实现，不在本票判据范围内），
// 只扫描量它自己的尺寸。
// ---------------------------------------------------------------------------------------------

test('mania hold 头/尾：真实 hold note 端到端量出头/尾高度（各自贴图宽高比 × noteHeightBasis），不回落写死的 TAP_HEIGHT；body 按整列宽画', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const HEAD_W = 40
  const HEAD_H = 64 // 比例 1.6:1，与旧写死值 22*gameScale 明显拉开距离（同已有 tap 用例头注释同一处教训）
  const TAIL_W = 40
  const TAIL_H = 100 // 比例 2.5:1，与头的比例、与旧写死值都明显不同，三者互不巧合重合
  // 全饱和三原色（每通道非 0 即 255），配合"通道领先量"判据而非绝对色值容差——见下方
  // `isHeadColour` 注释里的合成公式推导。
  const HEAD_RGB: [number, number, number] = [255, 0, 0]
  const TAIL_RGB: [number, number, number] = [0, 0, 255]
  const BODY_RGB: [number, number, number] = [0, 255, 0]

  const osk = buildManiaSkinOsk({
    'mania-note1H.png': buildSolidColorPng(HEAD_W, HEAD_H, [...HEAD_RGB, 255]),
    'mania-note1T.png': buildSolidColorPng(TAIL_W, TAIL_H, [...TAIL_RGB, 255]),
    'mania-note1L.png': buildSolidColorPng(10, 10, [...BODY_RGB, 255]), // body 拉伸铺满整列，原生尺寸不参与显示尺寸，随便给一张小图
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaHoldFixtureOsz())

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_HOLD_HEAD_TIME_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-hold-headtail', png)
  const decoded = decodePng(png)

  const noteHeightBasisLogical = LOGICAL_COLUMN_WIDTH // 无 [Mania] 段 ⇒ noteHeightScaleOverrideLogical 为 null ⇒ 回落列宽（同已有 tap 用例）
  const expectedHeadWidthCanvasPx = LOGICAL_COLUMN_WIDTH * gameScale // 不打 0.9 折扣（导入皮肤路径）
  const expectedHeadHeightCanvasPx = noteHeightBasisLogical * gameScale * (HEAD_H / HEAD_W)
  const expectedTailWidthCanvasPx = LOGICAL_COLUMN_WIDTH * gameScale
  const expectedTailHeightCanvasPx = noteHeightBasisLogical * gameScale * (TAIL_H / TAIL_W)
  const expectedBodyWidthCanvasPx = LOGICAL_COLUMN_WIDTH * gameScale // 不打 0.8 折扣（导入皮肤路径，`ManiaPlayfieldRenderer.ts:399`）

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN0_CENTRE_X_LOGICAL * gameScale)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + HIT_LINE_FROM_TOP_LOGICAL * gameScale)

  // 渲染路径审计（本用例三个采样点的完整路径）：
  //  - 位置/尺寸：头 `visual.head.position.set(headPos…)` 顶边贴判定线往下长、高度
  //    `noteHeightBasisLogical*gameScale*(tex.h/tex.w)`（`ManiaPlayfieldRenderer.ts:375-383`）；
  //    尾同理（`:388-394`）；body 位置 `set(headPos.x, min(headPos.y,tailPos.y))`、高
  //    `|headPos.y-tailPos.y|`（`:395-400`）。
  //  - tint：三者都被乘上同一 `tint`（`:402-404`），tint 来自节拍除数（`:317`
  //    `divisorTint(closestBeatDivisor(...))`）。本夹具头 4000ms、尾 5000ms，beatLength=500
  //    （`:501`，`[TimingPoints] 0,500`），两者都是 500 的整数倍 ⇒ 落在主拍 ⇒ 除数 1 ⇒
  //    `divisorTint(1) = 0xffffff`（`beatDivisorColour.ts`）——纯白即乘法恒等元，所以断言原始贴图色成立。
  //  - alpha：`visual.head.alpha = visual.body.alpha = visual.tail.alpha = alpha`（`:401`）。
  //    写这条判据时 `alpha = o.tailJudged ? … : o.isHolding ? 1 : 0.85`，本用例全程不发输入 ⇒ alpha=0.85，
  //    渲染结果是 `0.85*贴图色 + 0.15*其下已绘制像素`；77 之后长条判定之前恒为 1（官方长条判定前没有任何不透明度变化，
  //    `DrawableHoldNote.cs`），领先量只会更大，下面的判据不变。
  //  - z 序（已按工作树核实，不是推断）：键条 sprite 在第 1 帧由 `ensureKeyStrips` 经
  //    `this.stage.addChild(sprite)` 加入 stage（`:256`），hold 的容器随后才由 `acquireHold` 的
  //    `this.stage.addChild(container)` 加入（`:486`）——Pixi 后加入者画在上层，所以 **hold 盖在
  //    键条之上**，采样点处 hold 显式可见。
  //  - 无论下方是什么，按改前的 0.85 算对纯红头最坏情形是 `p[0]≈0.85*255=217`、非主导通道被 15% 底色抬到至多
  //    `0.15*255≈38`，领先量 ≥179；纯蓝尾、纯绿 body 同理。用"通道领先量 > 100"（远小于 179 的
  //    安全裕度，远大于任何单一底色干扰）代替绝对色值容差匹配，背景无关。
  const isHeadColour = (p: [number, number, number, number]) => p[0] > p[1] + 100 && p[0] > p[2] + 100
  const isTailColour = (p: [number, number, number, number]) => p[2] > p[0] + 100 && p[2] > p[1] + 100
  const isBodyColour = (p: [number, number, number, number]) => p[1] > p[0] + 100 && p[1] > p[2] + 100

  const tolerancePx = Math.max(4, gameScale * 4)
  const oldFixedHeight = 22 * gameScale // 若回落写死的 TAP_HEIGHT 会落在这个数量级附近（N2 守护）

  // 头：顶边贴 hitLineYCanvas，往下长。
  const headYStart = Math.max(0, Math.round(hitLineYCanvas) - 2)
  const headYEnd = Math.min(decoded.height - 1, Math.round(hitLineYCanvas + Math.max(60, expectedHeadHeightCanvasPx + 30)))
  const headRun = scanVerticalRun(decoded, centreXCanvas, headYStart, headYEnd, isHeadColour)
  expect(headRun, `x=${centreXCanvas} 判定线往下应扫到 hold 头颜色 ${HEAD_RGB} 的连续游程，实际没扫到`).not.toBeNull()
  const actualHeadHeight = headRun!.end - headRun!.start + 1
  expect(
    Math.abs(actualHeadHeight - expectedHeadHeightCanvasPx) <= tolerancePx,
    `hold 头真实渲染高度应 ≈ ${expectedHeadHeightCanvasPx.toFixed(1)}px（${noteHeightBasisLogical} × gameScale × 贴图宽高比 ${HEAD_H}/${HEAD_W}），实际 ${actualHeadHeight}px（游程 ${headRun!.start}-${headRun!.end}）——若接近旧写死值 ${oldFixedHeight.toFixed(1)}px 说明回落到了 TAP_HEIGHT，没用上真实贴图比例`,
  ).toBe(true)
  const headWidthScanY = Math.round((headRun!.start + headRun!.end) / 2)
  const headWidthMargin = Math.max(40, expectedHeadWidthCanvasPx)
  const headWidthRun = scanHorizontalRun(decoded, headWidthScanY, Math.max(0, Math.round(centreXCanvas - headWidthMargin)), Math.min(decoded.width - 1, Math.round(centreXCanvas + headWidthMargin)), isHeadColour)
  expect(headWidthRun, `y=${headWidthScanY} 应扫到 hold 头颜色的连续游程，实际没扫到`).not.toBeNull()
  const actualHeadWidth = headWidthRun!.end - headWidthRun!.start + 1
  expect(
    Math.abs(actualHeadWidth - expectedHeadWidthCanvasPx) <= tolerancePx,
    `hold 头真实渲染宽度应 ≈ ${expectedHeadWidthCanvasPx.toFixed(1)}px（列宽 × gameScale，不打 0.9 折扣），实际 ${actualHeadWidth}px`,
  ).toBe(true)

  // 尾：只知道"在判定线上方某处"，扫描整段可见区域找连续游程（不预测绝对 Y，只预测尺寸，
  // 与文件本节头注释一致）。
  const tailYStart = 0
  const tailYEnd = Math.max(0, Math.round(hitLineYCanvas) - 3)
  const tailRun = scanVerticalRun(decoded, centreXCanvas, tailYStart, tailYEnd, isTailColour)
  expect(tailRun, `x=${centreXCanvas} 判定线上方应扫到 hold 尾颜色 ${TAIL_RGB} 的连续游程，实际没扫到`).not.toBeNull()
  const actualTailHeight = tailRun!.end - tailRun!.start + 1
  expect(
    Math.abs(actualTailHeight - expectedTailHeightCanvasPx) <= tolerancePx,
    `hold 尾真实渲染高度应 ≈ ${expectedTailHeightCanvasPx.toFixed(1)}px（${noteHeightBasisLogical} × gameScale × 贴图宽高比 ${TAIL_H}/${TAIL_W}），实际 ${actualTailHeight}px（游程 ${tailRun!.start}-${tailRun!.end}）——若接近旧写死值 ${oldFixedHeight.toFixed(1)}px 说明回落到了 TAP_HEIGHT`,
  ).toBe(true)
  const tailWidthScanY = Math.round((tailRun!.start + tailRun!.end) / 2)
  const tailWidthMargin = Math.max(40, expectedTailWidthCanvasPx)
  const tailWidthRun = scanHorizontalRun(decoded, tailWidthScanY, Math.max(0, Math.round(centreXCanvas - tailWidthMargin)), Math.min(decoded.width - 1, Math.round(centreXCanvas + tailWidthMargin)), isTailColour)
  expect(tailWidthRun, `y=${tailWidthScanY} 应扫到 hold 尾颜色的连续游程，实际没扫到`).not.toBeNull()
  const actualTailWidth = tailWidthRun!.end - tailWidthRun!.start + 1
  expect(
    Math.abs(actualTailWidth - expectedTailWidthCanvasPx) <= tolerancePx,
    `hold 尾真实渲染宽度应 ≈ ${expectedTailWidthCanvasPx.toFixed(1)}px（列宽 × gameScale，不打 0.9 折扣），实际 ${actualTailWidth}px`,
  ).toBe(true)

  // body：夹在尾（上）与头（下）之间，两者中点那一行水平扫描量宽度——body 顶边 = min(headY,tailY)
  // = tailY（≈tailRun.end），底边 = headY（≈headRun.start），中间这一段理论上只有 body 色，不会
  // 跟头/尾的颜色混在一起（`ManiaPlayfieldRenderer.ts:395` `bodyHeight=|headPos.y-tailPos.y|`）。
  const bodyScanY = Math.round((tailRun!.end + headRun!.start) / 2)
  const bodyWidthMargin = Math.max(40, expectedBodyWidthCanvasPx)
  const bodyRun = scanHorizontalRun(decoded, bodyScanY, Math.max(0, Math.round(centreXCanvas - bodyWidthMargin)), Math.min(decoded.width - 1, Math.round(centreXCanvas + bodyWidthMargin)), isBodyColour)
  expect(bodyRun, `y=${bodyScanY}（尾与头之间）应扫到 hold body 颜色 ${BODY_RGB} 的连续游程，实际没扫到`).not.toBeNull()
  const actualBodyWidth = bodyRun!.end - bodyRun!.start + 1
  expect(
    Math.abs(actualBodyWidth - expectedBodyWidthCanvasPx) <= tolerancePx,
    `hold body 真实渲染宽度应 ≈ ${expectedBodyWidthCanvasPx.toFixed(1)}px（列宽 × gameScale，不打 0.8 折扣），实际 ${actualBodyWidth}px（游程 ${bodyRun!.start}-${bodyRun!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('mania hold 头/尾贴图缺失时回落链 note1H→note1、note1T→note1H→note1：不报错，回落后仍按回落到的那张贴图的宽高比定尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NOTE1_W = 30
  const NOTE1_H = 75 // 比例 2.5:1
  const NOTE1_RGB: [number, number, number] = [255, 0, 0] // 纯红：配合下方"通道领先量"判据（同上一用例 alpha=0.85 的合成理由）

  // 只提供 mania-note1.png——不提供 mania-note1H.png/mania-note1T.png/mania-note1L.png，
  // 头应回落到 note1H→note1 链的终点 note1；尾应回落到 note1T→note1H→note1 链的终点，同样是 note1。
  const osk = buildManiaSkinOsk({ 'mania-note1.png': buildSolidColorPng(NOTE1_W, NOTE1_H, [...NOTE1_RGB, 255]) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildManiaHoldFixtureOsz())

  const box = await stageBox(page)
  const { gameScale, gameOffsetX, gameOffsetY } = computeGameScale(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, MANIA_HOLD_HEAD_TIME_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('mania-hold-fallback-chain', png)
  const decoded = decodePng(png)

  // 回落命中的贴图仍然是"从导入皮肤解析到的"（只是走了候选表的第二/第三个候选），
  // `getSkinTextureScale('mania-note-head'/'mania-note-tail')` 仍然返回定义值——见
  // `LegacySkinLayer.getTextureUrl`/`#textureScaleCache` 按**逻辑名**（不是候选文件名）缓存，
  // 回落不改变这一点——所以尺寸公式仍走"贴图宽高比"分支，不会退化成 TAP_HEIGHT。
  const noteHeightBasisLogical = LOGICAL_COLUMN_WIDTH
  const expectedWidthCanvasPx = LOGICAL_COLUMN_WIDTH * gameScale
  const expectedHeightCanvasPx = noteHeightBasisLogical * gameScale * (NOTE1_H / NOTE1_W)

  const centreXCanvas = Math.round(box.left + gameOffsetX + COLUMN0_CENTRE_X_LOGICAL * gameScale)
  const hitLineYCanvas = Math.round(box.top + gameOffsetY + HIT_LINE_FROM_TOP_LOGICAL * gameScale)

  // 同上一用例：头/尾/body 共用同一 tint（节拍除数白，`:402-404`+`beatDivisorColour.ts`）与同一
  // alpha（`:401`；改前未持有时是 0.85，77 之后判定之前恒为 1），纯红贴图主导通道最低仍领先非主导通道
  // ≥179，用 >100 的领先量判据，背景无关。
  const isNote1Colour = (p: [number, number, number, number]) => p[0] > p[1] + 100 && p[0] > p[2] + 100

  const tolerancePx = Math.max(4, gameScale * 4)

  const headYStart = Math.max(0, Math.round(hitLineYCanvas) - 2)
  const headYEnd = Math.min(decoded.height - 1, Math.round(hitLineYCanvas + Math.max(60, expectedHeightCanvasPx + 30)))
  const headRun = scanVerticalRun(decoded, centreXCanvas, headYStart, headYEnd, isNote1Colour)
  expect(headRun, `x=${centreXCanvas} 判定线往下应扫到回落后头部颜色 ${NOTE1_RGB}（note1H 缺失应回落 note1），实际没扫到`).not.toBeNull()
  const actualHeadHeight = headRun!.end - headRun!.start + 1
  expect(
    Math.abs(actualHeadHeight - expectedHeightCanvasPx) <= tolerancePx,
    `回落后 hold 头真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（回落目标 note1 原生 ${NOTE1_H}/${NOTE1_W} 宽高比 × ${noteHeightBasisLogical} × gameScale），实际 ${actualHeadHeight}px（游程 ${headRun!.start}-${headRun!.end}）`,
  ).toBe(true)

  const tailYStart = 0
  const tailYEnd = Math.max(0, Math.round(hitLineYCanvas) - 3)
  const tailRun = scanVerticalRun(decoded, centreXCanvas, tailYStart, tailYEnd, isNote1Colour)
  expect(tailRun, `x=${centreXCanvas} 判定线上方应扫到回落后尾部颜色 ${NOTE1_RGB}（note1T/note1H 都缺失应回落 note1），实际没扫到`).not.toBeNull()
  const actualTailHeight = tailRun!.end - tailRun!.start + 1
  expect(
    Math.abs(actualTailHeight - expectedHeightCanvasPx) <= tolerancePx,
    `回落后 hold 尾真实渲染高度应 ≈ ${expectedHeightCanvasPx.toFixed(1)}px（同一回落目标 note1），实际 ${actualTailHeight}px（游程 ${tailRun!.start}-${tailRun!.end}）`,
  ).toBe(true)

  const headWidthScanY = Math.round((headRun!.start + headRun!.end) / 2)
  const widthMargin = Math.max(40, expectedWidthCanvasPx)
  const headWidthRun = scanHorizontalRun(decoded, headWidthScanY, Math.max(0, Math.round(centreXCanvas - widthMargin)), Math.min(decoded.width - 1, Math.round(centreXCanvas + widthMargin)), isNote1Colour)
  expect(headWidthRun, `y=${headWidthScanY} 应扫到回落后头部颜色的连续游程，实际没扫到`).not.toBeNull()
  const actualHeadWidth = headWidthRun!.end - headWidthRun!.start + 1
  expect(
    Math.abs(actualHeadWidth - expectedWidthCanvasPx) <= tolerancePx,
    `回落后 hold 头真实渲染宽度应 ≈ ${expectedWidthCanvasPx.toFixed(1)}px（列宽 × gameScale），实际 ${actualHeadWidth}px`,
  ).toBe(true)

  expect(errors).toEqual([])
})
