// 39d 号票（taiko 一侧）：鼓点按贴图自身显示尺寸画，不再无条件拉成 `diameter`（几何算出的固定
// 直径）。官方出处见 `.tmp/39d-fix-r1.md` 尺寸规则表——`LegacyCirclePiece.cs:35,58-64,104-109`：
// `GetAnimation(prefix+"circle", maxSize:160)` 按贴图自身显示尺寸画、裁 160；`Update()` 里
// `c.Scale = DrawHeight/128`（`circle_piece_size.Y=128`）统一乘到全部子层——本仓目前只有底色一层
// （overlay 是完全缺失的可视层，登记 DEBT，不在本票范围，见工作文件表格）。
//
// 断言纪律：不读 DOM/CSS，只读 `page.screenshot()` 真实解码像素；期望尺寸从**夹具贴图的原生像素
// 尺寸 + 独立手算的官方公式**得出，不 import `TaikoPlayfieldRenderer.ts` 里被测的尺寸计算逻辑。
// `computeTaikoLayout` 是与本票尺寸公式无关的既有上游模块（算 `barHeight`/`hitTargetX`），允许
// import 复用。`DON_TINT=0xe0334d` 是渲染器自己的固定染色常量（`TaikoPlayfieldRenderer.ts:84`），
// 与皮肤配置无关，未导出，这里按字面值抄一份（不是"合理推断"，是抄同一个源码常量）。

// 18e（D230）改动——所有「原值 → 新值 + 理由」（判定的性质一个都不放宽：容差、通道领先判据、阈值原样保留）：
//   1. 打击音符 / 强音符边长系数 `barHeight * 0.5` → `barHeight * 0.475`（强音符 `0.5 * STRONG_SCALE` → `0.475 * STRONG_SCALE`）。
//      理由：官方 `TaikoHitObject.DEFAULT_SIZE = 0.475f`（`TaikoHitObject.cs:17`），`DrawableHit.cs:79` 取它作边长比例；本仓此前写 0.5，大约大 5%（D230）。
//      导入皮肤的每层缩放 `DrawHeight / 128` 以边长为基准（`LegacyCirclePiece.cs:106-107`），所以所有期望直径随之变；基准 128、上限 160 的规则本身没有改。
//   2. 大音符（swell）图标直径 `barHeight*0.42*1.1` → `barHeight*0.475/2*1.1`，理由见该用例处的注释。
//   3. 鼓卷 rollbody 用例不变：它扫的是横向游程（只看左缘与两级结构），不依赖高度。
//   4. 容差 `tolerancePx = 4` 原样保留。注意：4 px 比 0.5 → 0.475 在 100 px 贴图上造成的偏移（约 3.6 px）还大，所以这几条用例本身分不出 0.5 与 0.475；
//      分辨它们的是 `tests/18e-taiko-object-size.spec.ts`（钩子读真实包围盒、容差 0.5 px）。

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
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { computeTaikoLayout } from '../src/modes/taiko/layout.ts'
import { buildSolidColorPng, buildFramedSquarePng, buildConcentricRingsPng, decodePng, scanHorizontalRun, scanHorizontalSpan, scanVerticalRun, buildTaikoSkinOsk, buildTaikoSkinOskFiles, buildTaikoFixtureOsz, TAIKO_HIT, buildTaikoDrumRollFixtureOsz, TAIKO_DRUMROLL, buildTaikoSwellFixtureOsz, TAIKO_SWELL_SAMPLE_MS } from './helpers/skin39d'

/** `TaikoPlayfieldRenderer.ts:84`——非皮肤配置的固定染色常量，字面值抄一份，见文件头注释。 */
const DON_TINT: [number, number, number] = [0xe0, 0x33, 0x4d]

/** 39j：官方灰阶公式 `0.299 R + 0.587 G + 0.114 B`（BT.601），R、G、B 取同一个值（`LegacyTextureLoaderStore.cs:78-84`）。 */
function greyOf(rgb: [number, number, number]): [number, number, number] {
  const g = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2])
  return [g, g, g]
}

function multiplyTint(base: [number, number, number], tint: [number, number, number]): [number, number, number] {
  return [Math.floor((base[0] * tint[0]) / 255), Math.floor((base[1] * tint[1]) / 255), Math.floor((base[2] * tint[2]) / 255)]
}

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39d-taiko.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39d-taiko.osz', mimeType: 'application/octet-stream', buffer: osz })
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
 *  确定性的，播放态下 seek 到物件自己的时刻后游戏会继续按真实时间流逝，容易漂过判定窗口变成
 *  MISS（云端实测过：taiko 鼓点会在截图前已经判定失败并开始淡出，见 `.tmp/39d-fix-r1.md`）。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await hidePauseMenuForPixels(page)
}

test('taiko 鼓点：非标准尺寸贴图按自身显示尺寸参与计算（独立手算的官方公式，含 DrawHeight/128 缩放系数）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NATIVE_SIZE = 100 // < 160 上限，不需要裁切

  const osk = buildTaikoSkinOsk(buildSolidColorPng(NATIVE_SIZE, NATIVE_SIZE, [255, 255, 255, 255])) // 白×DON_TINT=可预测颜色
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-nonstandard', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 // isStrong=false（夹具 hitSound=0，没有 finish 音效）
  const expectedDrumDiameter = NATIVE_SIZE * (diameter / 128)

  const expectedRgb = multiplyTint([255, 255, 255], DON_TINT)
  const isDrumColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedRgb[0]) < 10 && Math.abs(p[1] - expectedRgb[1]) < 10 && Math.abs(p[2] - expectedRgb[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const scanMargin = Math.max(40, expectedDrumDiameter)
  const xStart = Math.max(0, Math.round(centreX - scanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(centreX + scanMargin))

  const run = scanHorizontalRun(decoded, centreY, xStart, xEnd, isDrumColour)
  expect(run, `y=${centreY} 一整行应扫到鼓点颜色 ${expectedRgb} 的连续游程，实际没扫到`).not.toBeNull()

  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, 4)
  const oldGeometryDiameter = diameter
  expect(
    Math.abs(actualDiameter - expectedDrumDiameter) <= tolerancePx,
    `鼓点真实渲染直径应 ≈ ${expectedDrumDiameter.toFixed(1)}px（贴图原生 ${NATIVE_SIZE} × diameter(${diameter.toFixed(1)})/128），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）——若接近旧几何直径 ${oldGeometryDiameter.toFixed(1)}px 说明贴图显示尺寸未参与计算`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 鼓点：超过 160 上限的导入贴图是裁切显示（官方 WithMaximumSize），不是整张压缩', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NATIVE_SIZE = 250
  const BORDER_PX = 45 // (250-160)/2=45：裁切边界恰好落在边框/中心分界线上
  const BORDER_RGB: [number, number, number] = [255, 255, 0]
  const CENTER_RGB: [number, number, number] = [0, 200, 255]

  const osk = buildTaikoSkinOsk(buildFramedSquarePng(NATIVE_SIZE, BORDER_PX, BORDER_RGB, CENTER_RGB))
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-crop', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475
  const CAP = 160
  const expectedDrumDiameter = CAP * (diameter / 128)

  // 39j：`taikohitcircle` 载入时转灰阶（官方 `LegacyTextureLoaderStore`），之后才被 don 着色——期望色是「灰度 × 着色」。
  const expectedBorderRgb = multiplyTint(greyOf(BORDER_RGB), DON_TINT)
  const expectedCenterRgb = multiplyTint(greyOf(CENTER_RGB), DON_TINT)
  const isBorderColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedBorderRgb[0]) < 12 && Math.abs(p[1] - expectedBorderRgb[1]) < 12 && Math.abs(p[2] - expectedBorderRgb[2]) < 12 && p[3] > 200
  const isCenterColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedCenterRgb[0]) < 12 && Math.abs(p[1] - expectedCenterRgb[1]) < 12 && Math.abs(p[2] - expectedCenterRgb[2]) < 12 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const edgeX = Math.round(centreX + expectedDrumDiameter / 2 - 3)
  const edgePixel = decoded.getPixel(edgeX, centreY)

  expect(isBorderColour(edgePixel), `裁切后边缘 (${edgeX},${centreY}) 不应出现边框色 ${expectedBorderRgb}，实际 ${edgePixel}——若命中说明整张贴图被压缩进小盒子，不是裁切`).toBe(false)
  expect(isCenterColour(edgePixel), `裁切后边缘 (${edgeX},${centreY}) 应仍是中心色 ${expectedCenterRgb}，实际 ${edgePixel}`).toBe(true)

  // 关键反证（与 `tests/39d-osu-legacy-texture-sizes.spec.ts` 同名用例同一处教训）：中心色区域的
  // 渲染尺寸在"裁切"与"整图等比缩放（stretch）"两种情形下数值完全相同（代数恒等式：裁切=原生
  // 160 按 1:1 显示成 160×(diameter/128)；不裁切时是把整张 250 原生等比缩放，中心色占比
  // 160/250，缩放后仍是 (160/250)×(250×(diameter/128))=160×(diameter/128)——两条路径量出的
  // "中心色宽度"永远相等）。真正的区别只在边框色是否可见——裁切把边框整块丢弃，stretch 只是让
  // 边框跟着一起缩小、挪到更靠外的一圈但仍然可见。扫描一个足够宽（覆盖未裁切时的完整显示尺寸）
  // 的区域，断言边框色一次都不出现，而不是只查中心色区域的宽度。
  const uncroppedDiameter = NATIVE_SIZE * (diameter / 128)
  const borderScanMargin = Math.max(60, uncroppedDiameter * 0.7)
  const borderScanXStart = Math.max(0, Math.round(centreX - borderScanMargin))
  const borderScanXEnd = Math.min(decoded.width - 1, Math.round(centreX + borderScanMargin))
  const borderRun = scanHorizontalSpan(decoded, centreY, borderScanXStart, borderScanXEnd, isBorderColour)
  expect(
    borderRun,
    `y=${centreY} 一整行（${borderScanXStart}-${borderScanXEnd}）不应扫到任何边框色 ${expectedBorderRgb} 像素，实际扫到 ${JSON.stringify(borderRun)}——若命中说明裁切没有真的丢弃边框，只是整图等比缩小了`,
  ).toBeNull()

  const centerScanMargin = Math.max(60, expectedDrumDiameter * 0.6)
  const xStart = Math.max(0, Math.round(centreX - centerScanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(centreX + centerScanMargin))
  const centerRun = scanHorizontalRun(decoded, centreY, xStart, xEnd, isCenterColour)
  expect(centerRun, `y=${centreY} 一整行应扫到中心色 ${expectedCenterRgb} 的连续游程`).not.toBeNull()

  expect(errors).toEqual([])
})

test('taiko 鼓点 overlay：第二层贴图独立于底色显示尺寸、不吃 DON_TINT 染色', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BASE_NATIVE = 140 // 比 overlay 大，露出外圈方便量底色直径（两者同心）
  const OVERLAY_NATIVE = 80
  const OVERLAY_RGB: [number, number, number] = [0, 200, 255]

  const osk = buildTaikoSkinOskFiles({
    'taikohitcircle.png': buildSolidColorPng(BASE_NATIVE, BASE_NATIVE, [255, 255, 255, 255]), // 白×DON_TINT
    'taikohitcircleoverlay.png': buildSolidColorPng(OVERLAY_NATIVE, OVERLAY_NATIVE, [...OVERLAY_RGB, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-overlay', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 // 夹具 hitSound=0，非 strong
  const expectedBaseDiameter = BASE_NATIVE * (diameter / 128)
  const expectedOverlayDiameter = OVERLAY_NATIVE * (diameter / 128)

  const expectedBaseRgb = multiplyTint([255, 255, 255], DON_TINT)
  const isBaseColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedBaseRgb[0]) < 10 && Math.abs(p[1] - expectedBaseRgb[1]) < 10 && Math.abs(p[2] - expectedBaseRgb[2]) < 10 && p[3] > 200
  // 39j：`taikohitcircleoverlay` 同样载入时转灰阶（不着色），所以屏上是灰度而不是贴图原本的 (0, 200, 255)。
  const overlayGrey = greyOf(OVERLAY_RGB)
  const isOverlayColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - overlayGrey[0]) < 10 && Math.abs(p[1] - overlayGrey[1]) < 10 && Math.abs(p[2] - overlayGrey[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)

  // 底色被居中的 overlay 从中间切成两截——用 span（首尾像素跨度，容忍中间被打断），不是 run。
  const baseScanMargin = Math.max(60, expectedBaseDiameter * 0.6)
  const baseXStart = Math.max(0, Math.round(centreX - baseScanMargin))
  const baseXEnd = Math.min(decoded.width - 1, Math.round(centreX + baseScanMargin))
  const baseSpan = scanHorizontalSpan(decoded, centreY, baseXStart, baseXEnd, isBaseColour)

  // overlay 本身在中心是连续的一整块——用 run。
  const overlayScanMargin = Math.max(40, expectedOverlayDiameter)
  const overlayXStart = Math.max(0, Math.round(centreX - overlayScanMargin))
  const overlayXEnd = Math.min(decoded.width - 1, Math.round(centreX + overlayScanMargin))
  const overlayRun = scanHorizontalRun(decoded, centreY, overlayXStart, overlayXEnd, isOverlayColour)

  expect(baseSpan, `y=${centreY} 应扫到底色 ${expectedBaseRgb} 的跨度（首尾像素，容忍被 overlay 从中间打断），实际没扫到`).not.toBeNull()
  expect(overlayRun, `y=${centreY} 应扫到 overlay 颜色 ${OVERLAY_RGB} 的连续游程，实际没扫到——overlay 层可能没有渲染出来`).not.toBeNull()

  const actualBaseDiameter = baseSpan!.end - baseSpan!.start + 1
  const actualOverlayDiameter = overlayRun!.end - overlayRun!.start + 1
  const tolerancePx = Math.max(4, 4)

  expect(
    Math.abs(actualBaseDiameter - expectedBaseDiameter) <= tolerancePx,
    `底色真实渲染直径应 ≈ ${expectedBaseDiameter.toFixed(1)}px（贴图原生 ${BASE_NATIVE} × diameter(${diameter.toFixed(1)})/128），实际 ${actualBaseDiameter}px（跨度 ${baseSpan!.start}-${baseSpan!.end}）`,
  ).toBe(true)
  expect(
    Math.abs(actualOverlayDiameter - expectedOverlayDiameter) <= tolerancePx,
    `overlay 真实渲染直径应 ≈ ${expectedOverlayDiameter.toFixed(1)}px（贴图原生 ${OVERLAY_NATIVE} × 同一系数），实际 ${actualOverlayDiameter}px（游程 ${overlayRun!.start}-${overlayRun!.end}）——若与底色直径相同说明 overlay 在照抄底色尺寸`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 大鼓：taiko-big 贴图存在时优先使用它自己的显示尺寸（含 STRONG_SCALE 放大后的 diameter）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const STRONG_SCALE = 1 / 0.65 // TaikoPlayfieldRenderer.ts 字面常量，未导出，字面抄一份
  // 39d 修复轮 2 云端实测发现：'taiko-big' 走的是跟 'taiko-don'/'taiko-kat' 同一条 `getSkinTexture()`
  // 管线，会被同一个 `MAX_DISPLAY_SIZE=160` 裁切（`skinTextureBridge.ts`——这是官方行为的正确镜像，
  // 大鼓贴图跟普通贴图共用同一套 `maxSize:160`，不是本票的锅）。选 180 会先被裁到 160 才参与后续
  // 尺寸公式，此前按"未裁切的 180"手算期望值是测试自己的推导漏了这一步——改成明显小于 160 的值，
  // 绕开裁切，让这条用例只测"有没有用上 taiko-big 自己的贴图"这一件事，裁切行为已有专门的
  // 「超过 160 上限」用例覆盖（本文件第二条已有用例）。
  const BIG_NATIVE = 150 // 明显不同于任何"普通尺寸"的候选值，且 < 160 上限，不触发裁切

  const osk = buildTaikoSkinOskFiles({ 'taikobigcircle.png': buildSolidColorPng(BIG_NATIVE, BIG_NATIVE, [255, 255, 255, 255]) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz({ strong: true }))

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-big-found', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 * STRONG_SCALE
  const expectedDiameter = BIG_NATIVE * (diameter / 128)

  const expectedRgb = multiplyTint([255, 255, 255], DON_TINT)
  const isDrumColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedRgb[0]) < 10 && Math.abs(p[1] - expectedRgb[1]) < 10 && Math.abs(p[2] - expectedRgb[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  // 48f：量竖直游程，不量横向。没代理的物件层在输入鼓区域右缘（180 单位）被裁（官方 `TaikoPlayfield.cs:134-141` 的 `Masking = true`）。
  // 这颗大鼓在命中点（256 单位）上直径约 171 单位，左缘落在约 170 单位，左边约 10 单位被裁掉（官方同样裁），横向游程因此不再是直径。
  // 竖直方向：条带高 200 单位，鼓点上下都在条带之内，不受裁切。
  const scanMargin = Math.max(60, expectedDiameter)
  const yStart = Math.max(0, Math.round(centreY - scanMargin))
  const yEnd = Math.min(decoded.height - 1, Math.round(centreY + scanMargin))
  const run = scanVerticalRun(decoded, centreX, yStart, yEnd, isDrumColour)

  expect(run, `x=${centreX} 应扫到鼓点颜色 ${expectedRgb} 的竖直连续游程，实际没扫到`).not.toBeNull()

  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, 4)
  const normalSizeFallbackDiameter = diameter // 若误判成没有 taiko-big、走默认皮肤几何回落
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `大鼓真实渲染直径应 ≈ ${expectedDiameter.toFixed(1)}px（taiko-big 贴图原生 ${BIG_NATIVE} × diameter(${diameter.toFixed(1)})/128，diameter 已含 STRONG_SCALE），实际 ${actualDiameter}px（竖直游程 ${run!.start}-${run!.end}）——若 ≈ ${normalSizeFallbackDiameter.toFixed(1)}px 说明没有找到/没有使用 taiko-big 贴图`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 大鼓：taiko-big 贴图缺失时回落到普通尺寸贴图（自己的原生尺寸，不是 taiko-big 的），不报错', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const STRONG_SCALE = 1 / 0.65
  const NORMAL_NATIVE = 120 // 明显不同于用例 2 的 180，用来分辨到底用的是哪张贴图的原生尺寸

  // 故意不提供 taikobigcircle.png——'taiko-big' 在导入皮肤与默认皮肤里都不存在，
  // tryLoadOptionalTexture 应该 catch 住、回落，而不是抛错导致整页崩溃。
  const osk = buildTaikoSkinOskFiles({ 'taikohitcircle.png': buildSolidColorPng(NORMAL_NATIVE, NORMAL_NATIVE, [255, 255, 255, 255]) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz({ strong: true }))

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-big-fallback', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 * STRONG_SCALE
  const expectedDiameter = NORMAL_NATIVE * (diameter / 128)

  const expectedRgb = multiplyTint([255, 255, 255], DON_TINT)
  const isDrumColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedRgb[0]) < 10 && Math.abs(p[1] - expectedRgb[1]) < 10 && Math.abs(p[2] - expectedRgb[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const scanMargin = Math.max(60, expectedDiameter)
  const xStart = Math.max(0, Math.round(centreX - scanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(centreX + scanMargin))
  const run = scanHorizontalRun(decoded, centreY, xStart, xEnd, isDrumColour)

  expect(run, `y=${centreY} 应扫到鼓点颜色 ${expectedRgb} 的连续游程，实际没扫到`).not.toBeNull()

  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, 4)
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `回落后大鼓真实渲染直径应 ≈ ${expectedDiameter.toFixed(1)}px（普通尺寸贴图原生 ${NORMAL_NATIVE} × diameter(${diameter.toFixed(1)})/128，diameter 仍含 STRONG_SCALE），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 鼓点：非正方形贴图按自己的宽/高各自缩放（不再强制 width=height=原生宽度这一个数）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 39d 修复轮 3 核实方指出的生产缺陷：`drumBaseSize` 只取 `texture.width` 后同时赋给 width 和
  // height，非正方形贴图会被强制拉成正方形（官方 `LegacyCirclePiece.cs` 的 `Update()`：
  // `c.Scale=DrawHeight/128` 统一乘到每层，但缩放前的基准尺寸是贴图自己的宽/高，可以不相等）。
  // 宽高比 2:1，足够跟"强制正方形"的错误结果（宽会被误用成高）明显区分。
  const NATIVE_W = 150
  const NATIVE_H = 75

  const osk = buildTaikoSkinOsk(buildSolidColorPng(NATIVE_W, NATIVE_H, [255, 255, 255, 255]))
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-nonsquare', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 // 夹具 hitSound=0，非 strong
  const scaleFactor = diameter / 128
  const expectedWidth = NATIVE_W * scaleFactor
  const expectedHeight = NATIVE_H * scaleFactor

  const expectedRgb = multiplyTint([255, 255, 255], DON_TINT)
  const isDrumColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedRgb[0]) < 10 && Math.abs(p[1] - expectedRgb[1]) < 10 && Math.abs(p[2] - expectedRgb[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)

  const widthScanMargin = Math.max(60, expectedWidth)
  const widthRun = scanHorizontalRun(decoded, centreY, Math.max(0, Math.round(centreX - widthScanMargin)), Math.min(decoded.width - 1, Math.round(centreX + widthScanMargin)), isDrumColour)
  expect(widthRun, `y=${centreY} 一整行应扫到鼓点颜色 ${expectedRgb} 的连续游程，实际没扫到`).not.toBeNull()
  const actualWidth = widthRun!.end - widthRun!.start + 1

  const heightScanMargin = Math.max(60, expectedHeight)
  const heightRun = scanVerticalRun(decoded, centreX, Math.max(0, Math.round(centreY - heightScanMargin)), Math.min(decoded.height - 1, Math.round(centreY + heightScanMargin)), isDrumColour)
  expect(heightRun, `x=${centreX} 一整列应扫到鼓点颜色 ${expectedRgb} 的连续游程，实际没扫到`).not.toBeNull()
  const actualHeight = heightRun!.end - heightRun!.start + 1

  const tolerancePx = 4
  const wrongForcedSquareSize = NATIVE_W * scaleFactor // 若误用 width 强制赋给 height，高会算成这个（是宽的两倍）
  expect(
    Math.abs(actualWidth - expectedWidth) <= tolerancePx,
    `鼓点真实渲染宽度应 ≈ ${expectedWidth.toFixed(1)}px（贴图原生宽 ${NATIVE_W} × diameter/128），实际 ${actualWidth}px（游程 ${widthRun!.start}-${widthRun!.end}）`,
  ).toBe(true)
  expect(
    Math.abs(actualHeight - expectedHeight) <= tolerancePx,
    `鼓点真实渲染高度应 ≈ ${expectedHeight.toFixed(1)}px（贴图原生高 ${NATIVE_H} × diameter/128），实际 ${actualHeight}px（游程 ${heightRun!.start}-${heightRun!.end}）——若 ≈ ${wrongForcedSquareSize.toFixed(1)}px 说明高被误用宽的值强制拉成正方形`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 鼓点 overlay：只提供带帧号的 taikohitcircleoverlay-0（无裸名）时优先命中，官方帧序列查找', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BASE_NATIVE = 140
  const OVERLAY_NATIVE = 80
  const OVERLAY_RGB: [number, number, number] = [255, 120, 0]

  // 39d 修复轮 3：官方 `getDrawableFor("circleoverlay", animatable:true)` 优先查帧序列第 0 帧
  // `taikohitcircleoverlay-0`（`LegacySkinExtensions.cs:67-81`）——本夹具**只**提供带帧号的文件、
  // 不提供裸名 `taikohitcircleoverlay.png`，只有候选表把 `-0` 排在裸名之前才能命中。
  const osk = buildTaikoSkinOskFiles({
    'taikohitcircle.png': buildSolidColorPng(BASE_NATIVE, BASE_NATIVE, [255, 255, 255, 255]),
    'taikohitcircleoverlay-0.png': buildSolidColorPng(OVERLAY_NATIVE, OVERLAY_NATIVE, [...OVERLAY_RGB, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-overlay-frame0', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475
  const expectedOverlayDiameter = OVERLAY_NATIVE * (diameter / 128)

  const isOverlayColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - OVERLAY_RGB[0]) < 10 && Math.abs(p[1] - OVERLAY_RGB[1]) < 10 && Math.abs(p[2] - OVERLAY_RGB[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const scanMargin = Math.max(40, expectedOverlayDiameter)
  const run = scanHorizontalRun(decoded, centreY, Math.max(0, Math.round(centreX - scanMargin)), Math.min(decoded.width - 1, Math.round(centreX + scanMargin)), isOverlayColour)

  expect(
    run,
    `y=${centreY} 应扫到 overlay 颜色 ${OVERLAY_RGB} 的连续游程，实际没扫到——只提供 taikohitcircleoverlay-0.png（无裸名）时若查不到说明候选表没有把带帧号的名字排在裸名之前`,
  ).not.toBeNull()

  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = 4
  expect(
    Math.abs(actualDiameter - expectedOverlayDiameter) <= tolerancePx,
    `overlay 真实渲染直径应 ≈ ${expectedOverlayDiameter.toFixed(1)}px（贴图原生 ${OVERLAY_NATIVE} × diameter/128），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3（本机续作）：票面范围内没做完的 parity 第 3 条大鼓 overlay 一半——上一条用例只覆盖
// 普通 `taiko-hit-overlay` 的帧序列候选（`taikohitcircleoverlay-0` 优先于裸名），大鼓
// `taiko-big-overlay`（`legacyNames.ts` 的 `'taiko-big-overlay':['taikobigcircleoverlay-0',
// 'taikobigcircleoverlay']`）同一套规则此前没有独立守护——`overlayElementNameForScale`
// （`TaikoPlayfieldRenderer.ts:536`）与候选解析是两个独立的地方，各自都可能错。
// ---------------------------------------------------------------------------------------------

test('taiko 大鼓 overlay：只提供带帧号的 taikobigcircleoverlay-0（无裸名）时优先命中，与普通 overlay 同一套帧序列规则', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const STRONG_SCALE = 1 / 0.65 // TaikoPlayfieldRenderer.ts 字面常量，未导出，字面抄一份（同其它大鼓用例）
  const BIG_NATIVE = 130 // < 160 上限，不触发裁切
  const OVERLAY_NATIVE = 70
  const OVERLAY_RGB: [number, number, number] = [255, 120, 0]

  // 故意只提供 taikobigcircleoverlay-0.png（不提供裸名 taikobigcircleoverlay.png）——只有候选表
  // 把带帧号的名字排在裸名之前才能命中。taikobigcircle.png（大鼓底色）必须提供，否则
  // `bigBaseTexture` 为 null，overlayElementNameForScale 会恒定回落 'taiko-hit-overlay'（普通尺寸），
  // 不会走到本用例要测的 'taiko-big-overlay' 分支。
  const osk = buildTaikoSkinOskFiles({
    'taikobigcircle.png': buildSolidColorPng(BIG_NATIVE, BIG_NATIVE, [255, 255, 255, 255]),
    'taikobigcircleoverlay-0.png': buildSolidColorPng(OVERLAY_NATIVE, OVERLAY_NATIVE, [...OVERLAY_RGB, 255]),
  })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoFixtureOsz({ strong: true }))

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_HIT.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-big-overlay-frame0', png)
  const decoded = decodePng(png)

  const diameter = layout.barHeight * 0.475 * STRONG_SCALE
  const expectedOverlayDiameter = OVERLAY_NATIVE * (diameter / 128)

  const isOverlayColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - OVERLAY_RGB[0]) < 10 && Math.abs(p[1] - OVERLAY_RGB[1]) < 10 && Math.abs(p[2] - OVERLAY_RGB[2]) < 10 && p[3] > 200

  const centreX = Math.round(box.left + layout.hitTargetX)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const scanMargin = Math.max(40, expectedOverlayDiameter)
  const run = scanHorizontalRun(decoded, centreY, Math.max(0, Math.round(centreX - scanMargin)), Math.min(decoded.width - 1, Math.round(centreX + scanMargin)), isOverlayColour)

  expect(
    run,
    `y=${centreY} 应扫到大鼓 overlay 颜色 ${OVERLAY_RGB} 的连续游程，实际没扫到——只提供 taikobigcircleoverlay-0.png（无裸名）时若查不到说明候选表没有把带帧号的名字排在裸名之前，或 overlayElementNameForScale 没有正确指向 'taiko-big-overlay'`,
  ).not.toBeNull()

  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = 4
  expect(
    Math.abs(actualDiameter - expectedOverlayDiameter) <= tolerancePx,
    `大鼓 overlay 真实渲染直径应 ≈ ${expectedOverlayDiameter.toFixed(1)}px（贴图原生 ${OVERLAY_NATIVE} × diameter(${diameter.toFixed(1)})/128，diameter 已含 STRONG_SCALE），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})


// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3：`taiko-rollbody`（鼓连打长条）与 `taiko-swell`（大音符图标）的**不裁切**守护。
// 修复轮 3 的产品代码在 `src/modes/taiko/skinTextureBridge.ts:17-19` 给这两个元素名加了
// `return Infinity` 的显示尺寸上限（对齐官方 `LegacyDrumRoll.cs:54,60` / `LegacySwell.cs:101`
// 全都裸 `GetTexture`、从不 `WithMaximumSize`），此前它们跟圆形贴图一样被误按 `160` 裁。
// 这两条用例守护"声明了不裁就真的不裁"——若把 `Infinity` 改回 `160`（拔线变异），断言必须红。
//
// 渲染路径（已按工作树逐行核实，不是凭官方源码推断）：
//  - 鼓连打 `renderDrumRoll`（`TaikoPlayfieldRenderer.ts:587-610`）：`body.width = max(2, endX-startX)`、
//    `body.height = barHeight*0.475`（18e：原 0.5）都是**纯几何**——裁切只改"贴图哪一段被显示"，不改盒子尺寸；
//    `body.anchor.set(0,0.5)`（`:679`）左对齐。`body.tint = 0xffb84d`（`:679` 固定字面常量）。
//    未判定且没打过 tick ⇒ `ratio=0` ⇒ `body.alpha = 0.45`（`:608`）——采样像素是
//    `0.45*贴图×tint + 0.55*其下`，其下是深色轨道条（`this.bar` `0x14141c` alpha 0.92，`:496`）。
//  - 大音符 `renderSwell`（`TaikoPlayfieldRenderer.ts:612-641`）：`icon.width=icon.height=radius*1.1`
//    纯几何；`icon.anchor.set(0.5)`（`:703`）居中；`icon.tint = 0xffe066`（`:702` 固定常量）；
//    `icon.rotation=(trackTimeMs/250)%(2π)`（`:636`）——**会旋转**，贴图必须是中心对称的分环图。
//    未判定 ⇒ `fadeOut=0` ⇒ `container.alpha = 1`（`:639`）——不透明，直接读合成色。
//    （39j 起上面这条大音符路径只描述内置摇铃；导入皮肤的摇铃由 `LegacySwell` 画，见该用例处的改写说明。）
// ---------------------------------------------------------------------------------------------

test('taiko 鼓连打 rollbody：官方无裁切上限（Infinity），超过圆形贴图 160 上限的导入贴图整图使用、不裁', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NATIVE = 250 // 远超 160；裁到 160 时边框会被整块丢弃
  const BORDER_PX = 45 // (250-160)/2=45：裁切边界恰落在边框/内芯分界
  const BORDER_RGB: [number, number, number] = [255, 0, 255] // 洋红边框
  const CENTER_RGB: [number, number, number] = [0, 255, 0] // 绿色内芯

  const osk = buildTaikoSkinOskFiles({ 'taiko-roll-middle.png': buildFramedSquarePng(NATIVE, BORDER_PX, BORDER_RGB, CENTER_RGB) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoDrumRollFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_DRUMROLL.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-drumroll-nocrop', png)
  const decoded = decodePng(png)

  // trackTime === obj.time ⇒ startX === hitTargetX、endX = hitTargetX + (end-time)*scroll*…
  // 本夹具 300 osu-px、SliderMultiplier=1.4、tickRate=1：duration 由 `computeDrumRollTiming` 定。
  //
  // 采样几何：
  // **纵向中心行（18d / D224 改写）**——原值 `barTop + barHeight/2 - height/2`（= `barTop + barHeight*0.25`）→ 新值
  // `barTop + barHeight/2`（轨道中线）。理由：那个原值当年（2026-10-01 云端首跑）是照着产品**当时的画法**量出来的：
  // 渲染器把鼓卷容器放在 `barTop + barHeight/2 - height/2`、精灵锚点又是 `0.5`，竖直方向扣了两次，长条中心因此高出轨道中线
  // `height/2`（实测截图：长条占 y203–295，中心 y≈249，而中线 y=296 落在其下方的深色轨道上，量到 `45,17,33`）。
  // 当年的注释据此把"中心行不是中线"判成"不是产品缺陷"，让断言迁就了画错的位置；官方（`DrawableTaikoHitObject.cs:129,138-139`
  // 的 `OriginPosition` / `Anchor = CentreLeft`）里鼓卷与同时刻的打击音符同一条中线，所以那是产品缺陷（D224），18d 已修
  // （`TaikoPlayfieldRenderer.renderDrumRoll` 的容器 y = `barTop + barHeight/2`）。本断言改回量轨道中线这一行：
  // 对修后的画法它是长条的真中心行；对修前的画法它正好是长条的下边缘，扫不到两级结构而红——拿它当 D224 的像素级回归，不是迁就。
  // **横向**：本帧 trackTime==obj.time ⇒ 长条左端在判定线上；导入皮肤的主体拉满 `[头心, 尾心]`（官方 `LegacyDrumRoll` 的
  // `body` 不向左伸出半径），贴图是**整张 250×250 拉伸进主体**；原代码取 `rollLeftX+2` 落在左边缘抗锯齿斜坡上。
  // 沿中心行**扫描游程**：框色与内芯色各扫一条最长游程，两条都存在即证明"边框/内芯两级结构都在"；
  // 再断言框色游程左端贴近判定线。通道领先判据与阈值 40 **原样保留，未放松**。
  const rollCentreY = Math.round(box.top + layout.barTop + layout.barHeight / 2)
  const rollLeftX = Math.round(box.left + layout.hitTargetX)
  const scanXStart = Math.max(0, rollLeftX - 4)
  const scanXEnd = Math.min(decoded.width - 1, rollLeftX + 600)

  // 18b（D240）：鼓卷 tint 是官方 idle 色 #eeaa00=(238,170,0)，容器 alpha 恒 1。洋红边框 (255,0,255)×tint/255=(238,0,0)，R 主导、G=0；
  // 绿色内芯 (0,255,0)×tint/255=(0,170,0)，G 主导。用"通道领先"判据、阈值 40：边框 R-G=238>40；内芯 G-R=170>40，都远大于阈值。
  const rollIsBorder = (p: [number, number, number, number]) => p[0] > p[1] + 40 && p[0] > p[2] + 40
  const rollIsCenter = (p: [number, number, number, number]) => p[1] > p[0] + 40 && p[1] > p[2] + 40

  const borderRun = scanHorizontalRun(decoded, rollCentreY, scanXStart, scanXEnd, rollIsBorder)
  const centerRun = scanHorizontalRun(decoded, rollCentreY, scanXStart, scanXEnd, rollIsCenter)

  expect(
    borderRun,
    `y=${rollCentreY} 未扫到洋红边框色（R 主导）的连续游程——若整行都是内芯色说明贴图被误按 160 裁掉了边框`,
  ).not.toBeNull()
  expect(
    centerRun,
    `y=${rollCentreY} 未扫到绿色内芯色（G 主导）的连续游程——边框/内芯两级结构应都在`,
  ).not.toBeNull()

  // 18b（D240）改写——原值：最长边框游程的左端应贴着判定线（x≈rollLeftX ± 6），内芯游程在边框游程右侧。
  // 新值：内芯游程的左侧、右侧各有一段边框色，左侧那段的起点不早于判定线。
  // 理由：鼓卷容器 alpha 从「0.45 起」改成官方的恒 1，头圆与第一个 tick 的实心圆现在不透明，盖住了条最左端的边框，
  // 可见的边框游程不再从判定线开始；最长的边框游程也变成了条右端那一段。两级结构（边框—内芯—边框）与「整图不裁」的判别力不变：
  // 裁到 160 时边框整块丢弃，内芯两侧都扫不到边框色。
  const leftBorder = scanHorizontalRun(decoded, rollCentreY, scanXStart, centerRun!.start, rollIsBorder)
  const rightBorder = scanHorizontalRun(decoded, rollCentreY, centerRun!.end, scanXEnd, rollIsBorder)
  expect(leftBorder, `内芯游程 ${centerRun!.start}-${centerRun!.end} 左侧应扫到洋红边框（条的最左一段）`).not.toBeNull()
  expect(leftBorder!.start >= rollLeftX - 6, `左侧边框游程不应早于判定线 x=${rollLeftX}，实际起点 ${leftBorder!.start}`).toBe(true)
  expect(rightBorder, `内芯游程 ${centerRun!.start}-${centerRun!.end} 右侧应扫到洋红边框（条的最右一段）`).not.toBeNull()
  expect(borderRun!.end <= scanXEnd && centerRun!.start < rightBorder!.start, `边框—内芯—边框：内芯 ${centerRun!.start}-${centerRun!.end} 应在右侧边框 ${rightBorder!.start}-${rightBorder!.end} 之左`).toBe(true)

  expect(errors).toEqual([])
})

test('taiko 大音符 swell：官方无裁切上限（Infinity），超 160 上限的导入 spinner-circle 整图使用、外环不被裁掉', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NATIVE = 250
  const RING_PX = 45
  const RING_RGB: [number, number, number] = [255, 0, 255]
  const CENTER_RGB: [number, number, number] = [0, 255, 0]

  // 39j 改写——原值：皮肤放 `spinner-osu.png`，摇铃是它的单张图标（居中于判定线、直径 `barHeight*0.475/2*1.1`、乘固定着色 0xffe066）。
  // 新值：皮肤放 `spinner-circle.png`（旧版摇铃的门），摇铃是官方 `LegacySwell`：主体容器中心在摇铃中心 + (250, 100) 单位，`spinner-circle` 缩放 0.8（`LegacySwell.cs:77-82`），
  // 不着色；摇铃出现时命中数 0、不转。理由：39j 起导入皮肤的摇铃走整组 `spinner-*`（票面「Key interfaces」），`spinner-osu` 只剩完成图一个角色，单放它摇铃回落内置外观。
  // 本用例判的性质不变：超 160 的整图不被裁（内芯在中心、外环在 0.45 倍直径处）。
  // 中心对称分环图（旋转不变）——见 `buildConcentricRingsPng` 头注释。
  const osk = buildTaikoSkinOskFiles({ 'spinner-circle.png': buildConcentricRingsPng(NATIVE, RING_PX, RING_RGB, CENTER_RGB) })
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildTaikoSwellFixtureOsz())

  const box = await stageBox(page)
  const layout = computeTaikoLayout(box.width, box.height)

  await pauseGameplay(page)
  await seekToTrackTime(page, TAIKO_SWELL_SAMPLE_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('taiko-swell-nocrop', png)
  const decoded = decodePng(png)

  // 播放场单位 = barHeight / 200 像素。采样时刻 = 摇铃开始后 500 ms：主体已淡入完（200 ms），摇铃停在判定线上（`clampedX = hitTargetX`）。
  const unit = layout.barHeight / 200
  const circleDiameter = NATIVE * 0.8 * unit
  const centreX = Math.round(box.left + layout.hitTargetX + 250 * unit)
  const centreY = Math.round(box.top + layout.barTop + layout.barHeight / 2 + 100 * unit)

  // 洋红外环 (255,0,255) 与绿色内芯 (0,255,0) 都不着色。主体 alpha = 1，直接读合成色。
  // 取水平方向：中心点应是内芯（G 主导）；距中心 circleDiameter*0.45 处应仍是外环（R 主导）——若被按 160 裁掉外环，该处会变成内芯色。
  const swIsRing = (p: [number, number, number, number]) => p[0] > p[1] + 40 && p[2] > p[1] + 40
  const swIsCenter = (p: [number, number, number, number]) => p[1] > p[0] + 40 && p[1] > p[2] + 40

  const centerPixel = decoded.getPixel(centreX, centreY)
  expect(swIsCenter(centerPixel), `大音符中心 (${centreX},${centreY}) 应是绿色内芯（G 主导），实际 ${centerPixel}`).toBe(true)

  const ringOffset = Math.round(circleDiameter * 0.45) // 内芯半径 = (250/2-45)/250*circleDiameter=0.32*circleDiameter；0.45 处必在外环带内
  const ringX = Math.min(decoded.width - 1, centreX + ringOffset)
  const ringPixel = decoded.getPixel(ringX, centreY)
  expect(
    swIsRing(ringPixel),
    `大音符外环 (${ringX},${centreY}) 应是洋红外环色（R、B 主导），实际 ${ringPixel}——若已是绿色内芯说明贴图被误按 160 裁掉了外环`,
  ).toBe(true)

  expect(errors).toEqual([])
})
