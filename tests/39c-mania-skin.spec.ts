// 39c-mania 号票（票面 `.scratch/rebuild/issues/39c-skin-reaches-everywhere.md` 第一节）：
// 皮肤 `[Mania]` 段的 `ColumnWidth`/`HitPosition` 真正影响游玩里的真实像素几何（列宽、判定线
// 高度），不再是零调用方模块。夹具构造复制自 `tests/39b-imported-skin-gameplay.spec.ts` 的手写
// PNG 编解码/`.osz`/`.osk` 打包手法（见 `tests/helpers/skin39c-mania.ts` 头注释），本文件不改动
// 39b 原件。
//
// 断言纪律（CLAUDE.md 硬规则）：不读 DOM/CSS，只读 `page.screenshot()` 真实解码后的像素——断的是
// 「皮肤给出的非默认 ColumnWidth/HitPosition 是否被用来算几何」，不是「代码路径有没有被调用」。
//
// 几何推导（与 `src/modes/mania/ManiaPlayfieldRenderer.ts` 的 `createLayout`/`toCanvas` 逐字同构，
// 本文件在 Node 侧重算一遍，不 import 生产代码里的私有函数）：
//   - 夹具 `.osk` 的 `[Mania]` 段：`Keys: 4`，`ColumnWidth: 20,20,20,120`（x480 原始单位），
//     `HitPosition: 300`。解码器 `legacyManiaSkinDecoder.ts` 的 `parseArrayValue`/
//     `applyManiaConfigLine` 把它们换算到 x768 空间：
//       columnWidth = [20,20,20,120].map(w => w * 1.6) = [32,32,32,192]
//       hitPosition = (480 - clamp(300,240,480)) * 1.6 = (480-300)*1.6 = 288
//   - `createLayout`：单舞台（4K 不拆分），`stageWidthLogical = sum(columnWidth) = 288`，
//     `startXLogical = (1024 - 288) / 2 = 368`；`hitLineYLogical = 768 - hitPosition = 480`。
//   - 列 3（最宽那列，索引从 0 起）中心 `columnScreenXFromWidths(3, widths) = 32+32+32 + 192/2 = 192`，
//     `centreXLogical = 368 + 192 = 560`。
//   - 默认版式（没有导入皮肤；导入了旧版皮肤但缺对应段时走官方旧版默认，见第二条用例）：4 列等宽 `LOGICAL_COLUMN_WIDTH=90`，
//     `stageWidthLogical=360`，`startXLogical=(1024-360)/2=332`，`hitLineYLogical=768-150=618`
//     （`STAGE_BOTTOM_MARGIN(60)+HIT_LINE_FROM_BOTTOM(90)`）。列 3 中心
//     `columnScreenX(3,4,360)=90*3+45=315`，`centreXLogical=332+315=647`。
//   - 两种版式算出的判定线 y（480 vs 618）与列 3 中心 x（560 vs 647）都明显不同——足够在
//     `gameScale` 任意缩放下分辨（相差均 > 60 逻辑单位，乘最小缩放比也不会被舍入抹平）。
//
// 断言用 key strip（`keyStrips[column]`，锚点 `(0.5,0)`，顶边贴在判定线，纹理来自
// `getSkinTextureSync('mania-key')`）：夹具皮肤把 `mania-key1.png`/`mania-key1D.png` 都画成
// `KEY_TEXTURE_COLOUR` 不透明纯色（`legacyNames.ts:79` 的 `'mania-key': ['mania-key1']` 映射），
// 在「皮肤几何」预测点采样应为该色，在「默认几何」预测点采样不应为该色（要么落进相邻窄列、要么
// 落在判定线上方/下方的空白）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildManiaSkinOsk, buildManiaSkinOskWithoutManiaSection, buildManiaFixtureOsz, KEY_TEXTURE_COLOUR, decodePng } from './helpers/skin39c-mania'

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39c-mania.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39c-mania.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

// 皮肤 `[Mania]` 段解码后的 x768 空间常量（推导见头注释）。
const SKIN_COLUMN_WIDTHS = [32, 32, 32, 192] as const
const SKIN_HIT_POSITION = 288
const DEFAULT_LOGICAL_COLUMN_WIDTH = 90
const DEFAULT_HIT_LINE_FROM_TOP = 768 - (60 + 90) // 618

function columnScreenXFromWidths(localColumn: number, widths: readonly number[]): number {
  let x = 0
  for (let i = 0; i < localColumn; i++) x += widths[i] ?? 0
  return x + (widths[localColumn] ?? 0) / 2
}

/** key strip 渲染宽度是列逻辑宽度的 0.9 倍、居中（`ManiaPlayfieldRenderer.ts:391`
 *  `sprite.width = columnWidthsLogical[local] * gameScale * 0.9`），列间因此天然留有 0.1 倍列宽的
 *  空隙——扫一行像素时相邻列的 key strip 不会连成一片，可以按「连续同色游程」精确切出每一列的
 *  真实渲染宽度，而不是只在预测的单点上采样（单点采样分辨不出「列宽算错但采样点仍落在某个 key
 *  strip 内」这种情况，F1 核实结论）。 */
function scanKeyStripRuns(
  decoded: { getPixel: (x: number, y: number) => [number, number, number, number] },
  y: number,
  xStart: number,
  xEnd: number,
  isKeyColour: (p: [number, number, number, number]) => boolean,
): Array<{ start: number; end: number }> {
  const runs: Array<{ start: number; end: number }> = []
  const MERGE_GAP_PX = 3 // 画布缩放引入的抗锯齿边缘容差，不代表真实的列间隙
  let runStart: number | null = null
  let lastKeyX: number | null = null
  for (let x = xStart; x <= xEnd; x++) {
    const key = isKeyColour(decoded.getPixel(x, y))
    if (key) {
      if (runStart === null) runStart = x
      lastKeyX = x
    } else if (runStart !== null && lastKeyX !== null && x - lastKeyX > MERGE_GAP_PX) {
      runs.push({ start: runStart, end: lastKeyX })
      runStart = null
      lastKeyX = null
    }
  }
  if (runStart !== null && lastKeyX !== null) runs.push({ start: runStart, end: lastKeyX })
  return runs
}

test('皮肤 [Mania] 段的 ColumnWidth/HitPosition 真正改变了游玩里判定线与列的真实像素位置', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await importSkinViaSettings(page, buildManiaSkinOsk())
  await importOszAndStart(page, buildManiaFixtureOsz())

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    return { width: el.clientWidth, height: el.clientHeight }
  })

  const gameScale = Math.min(stageBox.width / 1024, stageBox.height / 768)
  const gameOffsetX = (stageBox.width - 1024 * gameScale) / 2
  const gameOffsetY = (stageBox.height - 768 * gameScale) / 2
  const toCanvas = (xLogical: number, yLogical: number) => ({
    x: gameOffsetX + xLogical * gameScale,
    y: gameOffsetY + yLogical * gameScale,
  })

  // 皮肤几何预测点：列 3 中心、判定线略下方几像素（anchor (0.5,0)，顶边贴判定线）。
  const skinStartX = (1024 - SKIN_COLUMN_WIDTHS.reduce((a, b) => a + b, 0)) / 2
  const skinCol3CentreX = skinStartX + columnScreenXFromWidths(3, SKIN_COLUMN_WIDTHS)
  const skinHitLineY = 768 - SKIN_HIT_POSITION
  const skinPoint = toCanvas(skinCol3CentreX, skinHitLineY + 6)

  // 默认几何预测点：同一列 3 中心、默认判定线略下方——皮肤生效时这里不应该是 key strip 颜色。
  const defaultStartX = (1024 - DEFAULT_LOGICAL_COLUMN_WIDTH * 4) / 2
  const defaultCol3CentreX = defaultStartX + (DEFAULT_LOGICAL_COLUMN_WIDTH * 3 + DEFAULT_LOGICAL_COLUMN_WIDTH / 2)
  const defaultHitLineY = DEFAULT_HIT_LINE_FROM_TOP
  const defaultPoint = toCanvas(defaultCol3CentreX, defaultHitLineY + 6)

  const png = await page.screenshot()
  const decoded = decodePng(png)

  const colourAt = (x: number, y: number) => decoded.getPixel(Math.round(x), Math.round(y))
  const skinPixel = colourAt(skinPoint.x, skinPoint.y)
  const defaultPixel = colourAt(defaultPoint.x, defaultPoint.y)

  const isKeyColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - KEY_TEXTURE_COLOUR[0]) < 20 && Math.abs(p[1] - KEY_TEXTURE_COLOUR[1]) < 20 && Math.abs(p[2] - KEY_TEXTURE_COLOUR[2]) < 20 && p[3] > 200

  expect(isKeyColour(skinPixel), `皮肤几何预测点 (${skinPoint.x.toFixed(1)},${skinPoint.y.toFixed(1)}) 应采样到 key strip 颜色 ${KEY_TEXTURE_COLOUR}，实际 ${skinPixel}`).toBe(true)
  expect(isKeyColour(defaultPixel), `默认几何预测点 (${defaultPoint.x.toFixed(1)},${defaultPoint.y.toFixed(1)}) 皮肤生效时不应采样到 key strip 颜色，实际 ${defaultPixel}（若为 true 说明几何仍是默认版式，皮肤配置未生效）`).toBe(false)

  // 修复轮 1（F1）：单点采样只能分辨判定线高度，分辨不出列宽——只拔掉 `ColumnWidth`（保留
  // `HitPosition`）时默认等宽版式在列 3 的单点采样仍会命中 key strip（核实方拔线 m1 实测）。
  // 改扫判定线下方一整行像素，把 4 条 key strip 的连续同色游程按真实渲染宽度切出来，逐列比对皮肤
  // 给出的 [32,32,32,192]（x768 空间，`ManiaPlayfieldRenderer.ts:391` 乘 0.9 后再乘 gameScale）——
  // 这才是票面「断言真实像素列宽变了」要求的证据，等宽版式（4 列各 90*0.9）与它逐列都对不上。
  const scanY = Math.round(skinPoint.y)
  const scanXStart = Math.max(0, Math.round(gameOffsetX))
  const scanXEnd = Math.min(decoded.width - 1, Math.round(gameOffsetX + 1024 * gameScale))
  const runs = scanKeyStripRuns(decoded, scanY, scanXStart, scanXEnd, isKeyColour)

  expect(runs.length, `判定线下方 y=${scanY} 一整行应扫到 4 条 key strip 游程（对应 4 列），实际扫到 ${runs.length} 条：${JSON.stringify(runs)}`).toBe(4)

  const expectedWidthsCanvasPx = SKIN_COLUMN_WIDTHS.map(w => w * 0.9 * gameScale)
  const WIDTH_TOLERANCE_PX = Math.max(3, gameScale * 4) // 抗锯齿 + 采样行未必落在 sprite 竖直中点的容差
  for (let i = 0; i < 4; i++) {
    const run = runs[i]!
    const actualWidth = run.end - run.start + 1
    const expectedWidth = expectedWidthsCanvasPx[i]!
    expect(
      Math.abs(actualWidth - expectedWidth) <= WIDTH_TOLERANCE_PX,
      `列 ${i} 真实渲染宽度应 ≈ ${expectedWidth.toFixed(1)}px（皮肤 ColumnWidth[${i}]=${SKIN_COLUMN_WIDTHS[i]} × 0.9 × gameScale=${gameScale.toFixed(3)}），实际 ${actualWidth}px（游程 ${run.start}-${run.end}）——若接近等宽版式的 ${(DEFAULT_LOGICAL_COLUMN_WIDTH * 0.9 * gameScale).toFixed(1)}px 说明列宽仍是默认值，皮肤 ColumnWidth 未生效`,
    ).toBe(true)
  }

  expect(errors).toEqual([])
})

// L1（leader 2026-09-23 裁定）端到端：已导入一份**没有任何 `[Mania]` 段**的旧版皮肤时，查不到当前
// 键位数配置不回落本仓「没有导入皮肤」的 90/150 版式，而是官方 `LegacySkin.cs:136-139` 现造的旧版
// 默认几何（`LegacyManiaSkinConfiguration.cs:67-80`：ColumnWidth 全填 48、HitPosition=124.8，
// x768 空间）。与上面那条用例共用的几何推导公式（`createLayout`/`toCanvas` 逐字同构，本文件在
// Node 侧重算）：
//   - 4K 单舞台，keys=4 时旧版默认 columnWidth = [48,48,48,48]，stageWidthLogical = 192，
//     startXLogical = (1024-192)/2 = 416；hitPositionLogical = 124.8，hitLineYLogical = 768-124.8 = 643.2。
//   - 列 3 中心 columnScreenXFromWidths(3,[48,48,48,48]) = 48*3 + 24 = 168，centreXLogical = 416+168 = 584。
//   - 对照本仓「没有导入皮肤」默认版式（4 列等宽 90）：stageWidthLogical=360、startXLogical=332、
//     hitLineYLogical=618，列 3 中心 647——两者列宽（48 vs 90）与判定线 y（643.2 vs 618）都不同。
//     本用例只量列宽：扫描行在两种判定线位置下都落在 key strip（高 36）里，分辨不出 124.8 与 150。
//     默认判定线 124.8 由 `src/skin/import/loadOsk.test.mts` 的字面值断言钉住；判定线接线由上一条用例的 HitPosition 拔线钉住。
test('已导入的旧版皮肤没有当前键位数的 [Mania] 段时，回落官方旧版默认列宽（48）而不是本仓无皮肤默认（90）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await importSkinViaSettings(page, buildManiaSkinOskWithoutManiaSection())
  await importOszAndStart(page, buildManiaFixtureOsz())

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    return { width: el.clientWidth, height: el.clientHeight }
  })

  const gameScale = Math.min(stageBox.width / 1024, stageBox.height / 768)
  const gameOffsetX = (stageBox.width - 1024 * gameScale) / 2
  const gameOffsetY = (stageBox.height - 768 * gameScale) / 2
  const toCanvas = (xLogical: number, yLogical: number) => ({
    x: gameOffsetX + xLogical * gameScale,
    y: gameOffsetY + yLogical * gameScale,
  })

  const LEGACY_DEFAULT_COLUMN_WIDTHS = [48, 48, 48, 48] as const
  const LEGACY_DEFAULT_HIT_POSITION = 124.8

  const legacyStartX = (1024 - LEGACY_DEFAULT_COLUMN_WIDTHS.reduce((a, b) => a + b, 0)) / 2
  const legacyCol3CentreX = legacyStartX + columnScreenXFromWidths(3, LEGACY_DEFAULT_COLUMN_WIDTHS)
  const legacyHitLineY = 768 - LEGACY_DEFAULT_HIT_POSITION
  const legacyPoint = toCanvas(legacyCol3CentreX, legacyHitLineY + 6)

  const png = await page.screenshot()
  const decoded = decodePng(png)

  const isKeyColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - KEY_TEXTURE_COLOUR[0]) < 20 && Math.abs(p[1] - KEY_TEXTURE_COLOUR[1]) < 20 && Math.abs(p[2] - KEY_TEXTURE_COLOUR[2]) < 20 && p[3] > 200

  const legacyPixel = decoded.getPixel(Math.round(legacyPoint.x), Math.round(legacyPoint.y))
  expect(isKeyColour(legacyPixel), `旧版默认几何预测点 (${legacyPoint.x.toFixed(1)},${legacyPoint.y.toFixed(1)}) 应采样到 key strip 颜色 ${KEY_TEXTURE_COLOUR}，实际 ${legacyPixel}`).toBe(true)

  const scanY = Math.round(legacyPoint.y)
  const scanXStart = Math.max(0, Math.round(gameOffsetX))
  const scanXEnd = Math.min(decoded.width - 1, Math.round(gameOffsetX + 1024 * gameScale))
  const runs = scanKeyStripRuns(decoded, scanY, scanXStart, scanXEnd, isKeyColour)

  expect(runs.length, `判定线下方 y=${scanY} 一整行应扫到 4 条 key strip 游程（对应 4 列），实际扫到 ${runs.length} 条：${JSON.stringify(runs)}`).toBe(4)

  const expectedWidthCanvasPx = LEGACY_DEFAULT_COLUMN_WIDTHS[0] * 0.9 * gameScale
  const defaultWidthCanvasPx = DEFAULT_LOGICAL_COLUMN_WIDTH * 0.9 * gameScale
  const WIDTH_TOLERANCE_PX = Math.max(3, gameScale * 4)
  for (let i = 0; i < 4; i++) {
    const run = runs[i]!
    const actualWidth = run.end - run.start + 1
    expect(
      Math.abs(actualWidth - expectedWidthCanvasPx) <= WIDTH_TOLERANCE_PX,
      `列 ${i} 真实渲染宽度应 ≈ ${expectedWidthCanvasPx.toFixed(1)}px（官方旧版默认 ColumnWidth=48 × 0.9 × gameScale=${gameScale.toFixed(3)}），实际 ${actualWidth}px（游程 ${run.start}-${run.end}）——若接近本仓无皮肤默认的 ${defaultWidthCanvasPx.toFixed(1)}px 说明仍在回落错误的版式`,
    ).toBe(true)
  }

  expect(errors).toEqual([])
})

// 两条 e2e 覆盖的失效模式不同：第一条用例的夹具显式声明 `Keys: 4`，验证 ColumnWidth/HitPosition
// 真的作用于像素几何；「皮肤只有 7K 段、查询 4K」这种精确匹配到字段级的场景由单元测试
// `src/modes/mania/maniaSkinConfig.test.mts` case b/c 覆盖（不是 e2e）；第二条用例验证「皮肤完全
// 没有 [Mania] 段、查询 4K」回落到官方旧版默认列宽而不是本仓无皮肤默认。两者几何推导公式相同，
// 不构成重复。
