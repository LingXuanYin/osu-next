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
//
// **changedExistingAssertions（39d 修复轮 3）**：原本靠 4 条 key strip 之间 0.1 倍列宽的天然间隙
// 把它们切成 4 段独立游程，逐列比对宽度（旧：`expectedWidthsCanvasPx = SKIN_COLUMN_WIDTHS.map(w =>
// w*0.9*gameScale)`）。39d 修复轮 3 把导入皮肤时 key 的宽度公式改成官方的整列宽（无 0.9
// 折扣，`LegacyKeyArea.cs:55-56`）——4 条 key strip 从此严丝合缝地拼接成一整条（全部同色、零间隙），
// 逐列切分从像素上不再可能：任何两种「内部分配方式各不相同、但列宽总和相同」的假设在渲染出的像素上
// 完全无法区分（这是"颜色统一 + 零间隙"的代数必然，不是实现疏漏）。
// 改为**测总跨度的左右边界**——探针点卡在"皮肤版式跨度内、其余两种候选版式跨度外"的位置，同时能
// 分辨"完全没导入皮肤的本仓默认版式（360 宽）"与"导入皮肤但没 [Mania] 段的官方旧版默认版式
// （192 宽）"这两种误判。逐列内部数值是否读对，由 `tests/39d-mania-legacy-texture-sizes.spec.ts`
// 的 note 宽度用例（用不等列宽夹具、比对某一列自己的渲染宽度）覆盖，不是本文件重复的范围。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { waitForSkipOverlayClear } from './helpers/skipIntroFixtures'
import { buildManiaSkinOsk, buildManiaSkinOskWithoutManiaSection, buildManiaFixtureOsz, buildSolidColorPng, KEY_TEXTURE_COLOUR, decodePng } from './helpers/skin39c-mania'
import { waitForStartClickable } from './helpers/skin39c-catch'
import { unzipSync, zipSync } from 'fflate'

// 39h 第二阶段（逐列贴图）夹具补全：4K 的第 1、2 列是类型 2，旧版组件按 `mania-key2` 取按键图
// （官方 `LegacyManiaColumnElement.cs:28-40` 的 FallbackColumnIndex，`LegacyKeyArea.cs:38-42` 的查找名）。
// 本夹具原先只有 `mania-key1`，这两列回落到内置图，于是「皮肤跨度内、旧版默认跨度左侧之外」（逻辑 x=400，
// 落在列 1 里）的探针不再是 key 颜色。补上与 `mania-key1` 同色的 `mania-key2`（D 同）：探针的位置、
// 判据都不动，只是把夹具补到真实皮肤会有的文件。
function withColumnTypeTwoKeys(osk: Buffer): Buffer {
  const files: Record<string, Uint8Array> = unzipSync(new Uint8Array(osk))
  files['mania-key2.png'] = buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR)
  files['mania-key2D.png'] = buildSolidColorPng(8, 8, KEY_TEXTURE_COLOUR)
  return Buffer.from(zipSync(files))
}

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
  await waitForStartClickable(page, startButton) // 43k/D77：同 39c-catch，见 skin39c-catch.ts 该函数头注释
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // 16c S4b：跳过前奏的带子在可用期内盖在画面上，下面读像素的用例要等它走完（见 waitForSkipOverlayClear）。
  await waitForSkipOverlayClear(page)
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

/** 39d 修复轮 3：导入皮肤时 4 条 key strip 严丝合缝拼接、零间隙、全部同色（见文件头
 *  changedExistingAssertions 说明），逐列切分不再可能——改成在给定的画布 x 坐标上采样一个点，
 *  判断它是不是 key 颜色。调用方用"卡在某个候选版式跨度内、其它候选版式跨度外"的探针点组合来
 *  分辨到底是哪种版式在生效，而不是数游程条数。 */
function isKeyColourAt(
  decoded: { getPixel: (x: number, y: number) => [number, number, number, number] },
  x: number,
  y: number,
  isKeyColour: (p: [number, number, number, number]) => boolean,
): boolean {
  return isKeyColour(decoded.getPixel(Math.round(x), y))
}

test('皮肤 [Mania] 段的 ColumnWidth/HitPosition 真正改变了游玩里判定线与列的真实像素位置', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await importSkinViaSettings(page, withColumnTypeTwoKeys(buildManiaSkinOsk()))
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
  //
  // 39d 修复轮 3（changedExistingAssertions，见文件头注释）：4 条 key strip 现在无缝拼接、零间隙、
  // 全部同色——逐列切游程比宽度不再可能。改成量"4 条 key strip 拼起来的总跨度"的左右边界，用卡在
  // "皮肤版式跨度内、其余候选版式跨度外"的探针点分辨到底是哪种版式：
  //   - 皮肤版式（本用例）：[368, 656)，宽 288（=32+32+32+192）。
  //   - 本仓无皮肤默认：[332, 692)，宽 360（=90*4）——比皮肤版式左右各多出 36 个逻辑单位。
  //   - 官方旧版默认（导入皮肤但缺 [Mania] 段）：[416, 608)，宽 192（=48*4）——比皮肤版式左右各
  //     窄 48 个逻辑单位。
  // 逐列内部数值（[32,32,32,192] 这个具体分配，而不只是总和 288）是否读对，由
  // `tests/39d-mania-legacy-texture-sizes.spec.ts` 的 note 宽度用例覆盖（用不等列宽夹具比对某一列
  // 自己的渲染宽度），不是本文件重复的范围。
  const scanY = Math.round(skinPoint.y)
  const EDGE_MARGIN_LOGICAL = 8 // 留够抗锯齿容差，同时小到不会跨进下一个候选版式的跨度
  const probes: Array<{ label: string; xLogical: number; expectKey: boolean }> = [
    { label: '皮肤跨度左边界内侧', xLogical: skinStartX + EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '皮肤跨度左边界外侧（落在无皮肤默认跨度内）', xLogical: skinStartX - EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '皮肤跨度右边界内侧', xLogical: skinStartX + 288 - EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '皮肤跨度右边界外侧（落在无皮肤默认跨度内）', xLogical: skinStartX + 288 + EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '皮肤跨度内、旧版默认跨度左侧之外', xLogical: 400, expectKey: true },
    { label: '皮肤跨度内、旧版默认跨度右侧之外', xLogical: 620, expectKey: true },
  ]
  for (const probe of probes) {
    const canvasPoint = toCanvas(probe.xLogical, skinHitLineY + 6)
    const actual = isKeyColourAt(decoded, canvasPoint.x, scanY, isKeyColour)
    expect(
      actual,
      `探针「${probe.label}」（逻辑 x=${probe.xLogical}，画布 x=${canvasPoint.x.toFixed(1)}）应${probe.expectKey ? '' : '不'}是 key strip 颜色，实际${actual ? '是' : '不是'}`,
    ).toBe(probe.expectKey)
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

  // 39d 修复轮 3（changedExistingAssertions，见文件头注释）：4 列这里本来就等宽（48 each），
  // 「逐列内部分配」在这条用例里从一开始就无意义（4 个值全相等，没有"顺序读没读对"这回事）——
  // 唯一有意义的判据是"总跨度落在旧版默认（192 宽）还是本仓无皮肤默认（360 宽）"，改成量总跨度
  // 边界，跟上一条用例同一手法：
  //   - 官方旧版默认（本用例）：[416, 608)，宽 192。
  //   - 本仓无皮肤默认：[332, 692)，宽 360——比旧版默认左右各多出 84 个逻辑单位。
  const scanY = Math.round(legacyPoint.y)
  const EDGE_MARGIN_LOGICAL = 8
  const legacyProbes: Array<{ label: string; xLogical: number; expectKey: boolean }> = [
    { label: '旧版默认跨度左边界内侧', xLogical: legacyStartX + EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '旧版默认跨度左边界外侧（落在无皮肤默认跨度内）', xLogical: legacyStartX - EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '旧版默认跨度右边界内侧', xLogical: legacyStartX + 192 - EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '旧版默认跨度右边界外侧（落在无皮肤默认跨度内）', xLogical: legacyStartX + 192 + EDGE_MARGIN_LOGICAL, expectKey: false },
  ]
  for (const probe of legacyProbes) {
    const canvasPoint = toCanvas(probe.xLogical, legacyHitLineY + 6)
    const actual = isKeyColourAt(decoded, canvasPoint.x, scanY, isKeyColour)
    expect(
      actual,
      `探针「${probe.label}」（逻辑 x=${probe.xLogical}，画布 x=${canvasPoint.x.toFixed(1)}）应${probe.expectKey ? '' : '不'}是 key strip 颜色，实际${actual ? '是' : '不是'}`,
    ).toBe(probe.expectKey)
  }

  expect(errors).toEqual([])
})

// 两条 e2e 覆盖的失效模式不同：第一条用例的夹具显式声明 `Keys: 4`，验证 ColumnWidth/HitPosition
// 真的作用于像素几何；「皮肤只有 7K 段、查询 4K」这种精确匹配到字段级的场景由单元测试
// `src/modes/mania/maniaSkinConfig.test.mts` case b/c 覆盖（不是 e2e）；第二条用例验证「皮肤完全
// 没有 [Mania] 段、查询 4K」回落到官方旧版默认列宽而不是本仓无皮肤默认。两者几何推导公式相同，
// 不构成重复。
