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
//   - 没有导入皮肤时是内置外观（20j，官方 Argon）：4 列各宽 60、相邻两列间隔 2，舞台 [388, 636)，判定线 768-30-110=628（`ManiaArgonSkinTransformer.cs`、
//     `Stage.HIT_TARGET_POSITION`），它没有旧版按键图；导入了旧版皮肤但缺对应段时走官方旧版默认，见第二条用例。
//   - 皮肤版式与内置外观的判定线 y（480 vs 628）与舞台跨度（[368, 656) vs [388, 636)）都明显不同。
//
// 断言用 key strip（旧版按键图，纹理来自 `getSkinTextureSync('mania-key')`；39k D394 起它的底边贴列底、向上画，不再贴判定线，
// 官方 `LegacyKeyArea.cs:53` Origin BottomCentre、`:86-87` 下行时锚在 BottomCentre，键位区是整列高的子元素 `Column.cs:98`）：夹具皮肤把 `mania-key1.png`/`mania-key1D.png` 都画成
// `KEY_TEXTURE_COLOUR` 不透明纯色（`legacyNames.ts:79` 的 `'mania-key': ['mania-key1']` 映射），
// 在「皮肤几何」预测点采样应为该色。取样的 y 在列底往上 4 个逻辑单位（旧版舞台上下留白为 0，`Stage.cs:176-177`，列底 = 1024×768 游戏区底边 768；
// 夹具的按键图高 8，取图的正中）；判定线（HitPosition）不再能由按键图的位置读出：第一条用例读渲染器写进 Pixi 的判定线位置，
// 并（47j）用夹具皮肤里一张纯色的 `mania-stage-hint.png` 读屏上像素——hint 图画在判定线上（官方 `LegacyHitTarget.cs:45`），它出现的位置就是判定线在屏幕上的位置。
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
import { seekPaused } from './helpers/catch19f-page'
import { hideHudForPixels, hidePauseMenuForPixels } from './helpers/pauseMenu'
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

// 47j (b)：HitPosition 的像素级证据。旧版判定线的 hint 图（`mania-stage-hint`，官方 `LegacyHitTarget.cs:27,45,53-55`）横向铺满舞台宽、
// 纵向缩放 0.9 × 1.6025、中心在判定线上；产品实现见 `ManiaLegacyStage.updateHitTarget`。夹具加一张纯色、有别于按键图（绿）的 hint 图（品红，高 40），
// 它画出来的位置就是判定线在屏幕上的位置：皮肤 HitPosition 算出的判定线 y（逻辑 480）上下应读到品红，内置外观的判定线 y（628）读不到。
const STAGE_HINT_COLOUR: [number, number, number, number] = [255, 0, 255, 255]
const STAGE_HINT_HEIGHT_PX = 40
/** 官方 hint 图的纵向缩放：`Scale = new Vector2(0.9f, 1.6025f)`（`LegacyHitTarget.cs:45`，导入皮肤的版面里 x 方向是拉伸到舞台宽，所以只剩 y 的 0.9 × 1.6025）。 */
const STAGE_HINT_SCALE_Y = 0.9 * 1.6025
function withStageHint(osk: Buffer): Buffer {
  const files: Record<string, Uint8Array> = unzipSync(new Uint8Array(osk))
  files['mania-stage-hint.png'] = buildSolidColorPng(8, STAGE_HINT_HEIGHT_PX, STAGE_HINT_COLOUR)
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
/** 旧版按键图在列底往上 4 个逻辑单位处（图高 8 的正中），见文件头注释（39k D394）。 */
const KEY_PROBE_Y_LOGICAL = 768 - 4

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

  await importSkinViaSettings(page, withStageHint(withColumnTypeTwoKeys(buildManiaSkinOsk())))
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

  // 皮肤几何预测点：列 3 中心、列底往上 4 个逻辑单位（旧版按键图底边贴列底，见文件头注释）。
  const skinStartX = (1024 - SKIN_COLUMN_WIDTHS.reduce((a, b) => a + b, 0)) / 2
  const skinCol3CentreX = skinStartX + columnScreenXFromWidths(3, SKIN_COLUMN_WIDTHS)
  const skinHitLineY = 768 - SKIN_HIT_POSITION
  const skinPoint = toCanvas(skinCol3CentreX, KEY_PROBE_Y_LOGICAL)

  const png = await page.screenshot()
  const decoded = decodePng(png)

  const colourAt = (x: number, y: number) => decoded.getPixel(Math.round(x), Math.round(y))
  const skinPixel = colourAt(skinPoint.x, skinPoint.y)

  const isKeyColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - KEY_TEXTURE_COLOUR[0]) < 20 && Math.abs(p[1] - KEY_TEXTURE_COLOUR[1]) < 20 && Math.abs(p[2] - KEY_TEXTURE_COLOUR[2]) < 20 && p[3] > 200

  expect(isKeyColour(skinPixel), `皮肤几何预测点 (${skinPoint.x.toFixed(1)},${skinPoint.y.toFixed(1)}) 应采样到 key strip 颜色 ${KEY_TEXTURE_COLOUR}，实际 ${skinPixel}`).toBe(true)
  // 判定线（HitPosition 288 → 768 − 288 = 480）：旧版按键图已不贴判定线，像素读不出它，改读渲染器写进 Pixi 的判定线位置
  // （`__owManiaColumns` 的 `lineBottomY`，画布像素，与舞台元素同坐标系）；皮肤没生效时它是内置外观的 628。
  const hitLineY = await page.evaluate(() => (window as unknown as { __owManiaColumns: () => ReadonlyArray<{ lineBottomY: number }> }).__owManiaColumns()[0]!.lineBottomY)
  expect(Math.abs(hitLineY - toCanvas(0, skinHitLineY).y), `判定线应在皮肤 HitPosition 算出的 y=${skinHitLineY}（画布 ${toCanvas(0, skinHitLineY).y.toFixed(1)}），实际 ${hitLineY}`).toBeLessThan(0.5)

  // 47j (b)：HitPosition 的像素级证据（上面那条读数是渲染器自报的值，屏上画面没有核对）。hint 图的几何：横向铺满舞台宽 [skinStartX, skinStartX + 288)，
  // 纵向 = 图高 × 0.9 × 1.6025 = 40 × 1.4422 = 57.69，中心在判定线（逻辑 480）上，即 [451.2, 508.8]。1 px 的判定线在 480 上，探针避开它。
  // 读像素的画面要定格：实时游玩里夹具的小节线（拍长 500、4/4，每 2000 ms 一条）和 4000 处的音符会扫过判定线附近，恰好落在探针点上就是假红。
  // 暂停并定格在谱面时刻 1000：下一条小节线（2000）此刻在判定线之上 1000 ms（约 407 逻辑单位），音符（4000）更远，hint 区里只有 hint 图与那条 1 px 判定线。
  // 不用 `pauseOnce`：它还要等 `__owBackdropState().dim`，本夹具没有背景图、没有这个钩子。暂停菜单与 HUD 藏起来（不让遮罩、HUD 改像素），再 seek。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await hideHudForPixels(page)
  await seekPaused(page, 1000)
  const pausedDecoded = decodePng(await page.screenshot())
  const isHintColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - STAGE_HINT_COLOUR[0]) < 20 && Math.abs(p[1] - STAGE_HINT_COLOUR[1]) < 20 && Math.abs(p[2] - STAGE_HINT_COLOUR[2]) < 20 && p[3] > 200
  const hintHalf = (STAGE_HINT_HEIGHT_PX * STAGE_HINT_SCALE_Y) / 2 // 28.84
  const BUILTIN_HIT_LINE_LOGICAL = 628 // 没导入皮肤时内置外观的判定线（768 − 30 − 110）
  const hintProbe = (label: string, xLogical: number, yLogical: number, expectHint: boolean): void => {
    const point = toCanvas(xLogical, yLogical)
    const pixel = pausedDecoded.getPixel(Math.round(point.x), Math.round(point.y))
    expect(
      isHintColour(pixel),
      `hint 探针「${label}」（逻辑 (${xLogical.toFixed(1)}, ${yLogical.toFixed(1)})，画布 (${point.x.toFixed(1)}, ${point.y.toFixed(1)})）应${expectHint ? '' : '不'}是 hint 色 ${STAGE_HINT_COLOUR}，实际 ${pixel}`,
    ).toBe(expectHint)
  }
  for (const column of [0, 3]) {
    const x = skinStartX + columnScreenXFromWidths(column, SKIN_COLUMN_WIDTHS)
    hintProbe(`列 ${column} 判定线之上 10`, x, skinHitLineY - 10, true)
    hintProbe(`列 ${column} 判定线之下 10`, x, skinHitLineY + 10, true)
    // 纵向缩放 0.9 × 1.6025：半高 28.84；缩放写成 1（半高 20）会让 ±24 落到外面，写成别的会让 ±34 落进来。
    hintProbe(`列 ${column} 判定线之上 24（缩放内）`, x, skinHitLineY - 24, true)
    hintProbe(`列 ${column} 判定线之下 24（缩放内）`, x, skinHitLineY + 24, true)
    hintProbe(`列 ${column} 判定线之上 ${Math.round(hintHalf + 5)}（缩放外）`, x, skinHitLineY - (hintHalf + 5), false)
    hintProbe(`列 ${column} 判定线之下 ${Math.round(hintHalf + 5)}（缩放外）`, x, skinHitLineY + (hintHalf + 5), false)
    // 内置外观的判定线 y（628）同一列：读不到 hint 色（皮肤没生效时判定线会落在这里）。
    hintProbe(`列 ${column} 内置外观判定线 y=${BUILTIN_HIT_LINE_LOGICAL}`, x, BUILTIN_HIT_LINE_LOGICAL, false)
  }
  // 横向铺满舞台宽：舞台左右边界内侧读到、外侧读不到。
  hintProbe('舞台左边界内侧', skinStartX + 8, skinHitLineY - 10, true)
  hintProbe('舞台左边界外侧', skinStartX - 8, skinHitLineY - 10, false)
  hintProbe('舞台右边界内侧', skinStartX + 288 - 8, skinHitLineY - 10, true)
  hintProbe('舞台右边界外侧', skinStartX + 288 + 8, skinHitLineY - 10, false)

  // 修复轮 1（F1）：单点采样只能分辨判定线高度，分辨不出列宽——只拔掉 `ColumnWidth`（保留
  // `HitPosition`）时默认等宽版式在列 3 的单点采样仍会命中 key strip（核实方拔线 m1 实测）。
  //
  // 39d 修复轮 3（changedExistingAssertions，见文件头注释）：4 条 key strip 现在无缝拼接、零间隙、
  // 全部同色——逐列切游程比宽度不再可能。改成量"4 条 key strip 拼起来的总跨度"的左右边界，用卡在
  // "皮肤版式跨度内、其余候选版式跨度外"的探针点分辨到底是哪种版式：
  //   - 皮肤版式（本用例）：[368, 656)，宽 288（=32+32+32+192）。
  //   - 内置外观 Argon（没导入皮肤）：[388, 636)，宽 248（=4×62）——它没有旧版按键图，这里只用来说明「落在皮肤跨度之外」的点不会出现 key 颜色。
  //   - 官方旧版默认（导入皮肤但缺 [Mania] 段）：[416, 608)，宽 192（=48*4）——比皮肤版式左右各
  //     窄 48 个逻辑单位。
  // 逐列内部数值（[32,32,32,192] 这个具体分配，而不只是总和 288）是否读对，由
  // `tests/39d-mania-legacy-texture-sizes.spec.ts` 的 note 宽度用例覆盖（用不等列宽夹具比对某一列
  // 自己的渲染宽度），不是本文件重复的范围。
  const scanY = Math.round(skinPoint.y)
  const EDGE_MARGIN_LOGICAL = 8 // 留够抗锯齿容差，同时小到不会跨进下一个候选版式的跨度
  const probes: Array<{ label: string; xLogical: number; expectKey: boolean }> = [
    { label: '皮肤跨度左边界内侧', xLogical: skinStartX + EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '皮肤跨度左边界外侧', xLogical: skinStartX - EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '皮肤跨度右边界内侧', xLogical: skinStartX + 288 - EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '皮肤跨度右边界外侧', xLogical: skinStartX + 288 + EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '皮肤跨度内、旧版默认跨度左侧之外', xLogical: 400, expectKey: true },
    { label: '皮肤跨度内、旧版默认跨度右侧之外', xLogical: 620, expectKey: true },
  ]
  for (const probe of probes) {
    const canvasPoint = toCanvas(probe.xLogical, KEY_PROBE_Y_LOGICAL)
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
//   - 对照没有导入皮肤时的内置外观（Argon，4 列各宽 60、间隔 2）：舞台 [388, 636)——它没有旧版按键图，所以本用例只量旧版按键图的列宽（48 × 4）。
//     默认判定线 124.8 由 `src/skin/import/loadOsk.test.mts` 的字面值断言钉住；判定线接线由上一条用例读判定线位置钉住。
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
  const legacyPoint = toCanvas(legacyCol3CentreX, KEY_PROBE_Y_LOGICAL)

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
    { label: '旧版默认跨度左边界外侧', xLogical: legacyStartX - EDGE_MARGIN_LOGICAL, expectKey: false },
    { label: '旧版默认跨度右边界内侧', xLogical: legacyStartX + 192 - EDGE_MARGIN_LOGICAL, expectKey: true },
    { label: '旧版默认跨度右边界外侧', xLogical: legacyStartX + 192 + EDGE_MARGIN_LOGICAL, expectKey: false },
  ]
  for (const probe of legacyProbes) {
    const canvasPoint = toCanvas(probe.xLogical, KEY_PROBE_Y_LOGICAL)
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
