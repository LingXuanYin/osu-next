// 39d 号票（osu 一侧）：命中圈 body/overlay 按贴图自身显示尺寸画，不再无条件拉成 `2*radius*scale`
// 的几何直径。官方出处见 `.tmp/39d-fix-r1.md` 尺寸规则表——`LegacyMainCirclePiece.cs:54,80-98`：
// `Sprite` 不设 `Size` ⇒ 按贴图 `DisplayWidth/Height`（原生像素/`ScaleAdjust`）画，
// `WithMaximumSize(OBJECT_DIMENSIONS*2=256)` 居中裁切；外层 `Size=OBJECT_DIMENSIONS`（128）再乘
// `Scale`（= `radius/OBJECT_RADIUS`）。body 吃连击色 tint（`HSPAColour` 感知亮度归一化），
// overlay 不吃 tint（`LegacyMainCirclePiece.cs` 只对 `CircleSprite.Colour` 赋值，`OverlaySprite`
// 从未绑定颜色）。
//
// 断言纪律：不读 DOM/CSS，只读 `page.screenshot()` 真实解码像素；期望尺寸从**夹具贴图的原生像素
// 尺寸 + 独立手算的官方公式**得出，不 import `OsuPlayfieldRenderer.ts` 里被测的
// `legacyCircleElementSize`（那是被测函数本身）。`createOsuPlayfieldTransform`/`csToRadius`/
// `normaliseComboColour` 是与本票尺寸公式无关的既有上游模块，允许 import 复用（39b 同款先例）。
//
// 用横向扫描一整行像素找「连续同色游程」量出真实渲染直径（`tests/helpers/skin39d.ts` 的
// `scanHorizontalRun`），不是只在单点采样——单点采样分辨不出「直径算错但采样点仍落在圆内」。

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
import { installTrackTimeCapture } from './helpers/trackTime'
import { driveSlider, readFeedback } from './helpers/osu17b-fixtures'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { csToRadius, OBJECT_RADIUS } from '../src/difficulty/difficultyRanges.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'
import {
  buildSolidColorPng,
  buildFramedSquarePng,
  decodePng,
  scanHorizontalRun,
  scanHorizontalSpan,
  buildOsuSkinOsk,
  buildOsuFixtureOsz,
  OSU_CIRCLE,
  OSU_SLIDER,
  buildOsuSliderFixtureOsz,
  buildOsuSpinnerFixtureOsz,
  OSU_SPINNER,
  OSU_SPINNER_SAFE_SCREENSHOT_TARGET_MS,
  buildOsuSliderHeadTailFixtureOsz,
  OSU_SLIDER_HEADTAIL,
} from './helpers/skin39d'

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39d-osu.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-39d-osu.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  // 装了谱面时钟钩子（`installTrackTimeCapture`）的用例：选歌页的试听也会起播，开始之前把钩子的锚点清掉，等这一局自己的主音轨起播再认。没装钩子时无事发生。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // 39d 修复：`Gameplay.svelte` 的 `ResizeObserver` 对画布尺寸的追加纠正是异步的——`playfield-stage`
  // 首次挂载时 `el.clientWidth` 量到的可能还不是最终布局尺寸，渲染器按那个初始值构造
  // `PlayfieldTransform` 之后，要等 `ResizeObserver` 回调（`renderer.resize()`）才追上真实最终尺寸。
  // `waitForGameplayPlaying()` 只保证 `clock`/`ruleset` 就绪，不保证这一步已经跑完——不等它，测试
  // 里读到的 `el.clientWidth`（此刻 DOM 布局已经是最终值）与渲染器实际在用的旧尺寸不一致，算出来的
  // `transform.scale` 会系统性偏大，导致本文件全部尺寸断言按错误的期望值失败（云端实测过，见
  // `.tmp/39d-fix-r1.md` 修复轮记录）。
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
}

async function stageBoxAndClient(page: Page): Promise<{ width: number; height: number; left: number; top: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

/** 39d 修复：暂停后再 seek 是确定性的（`tests/39c-catch-gameplay.spec.ts` `seekToTrackTimeForScreenshot`
 *  头注释「暂停后 seek 天然确定」，advisor 核实过前提）——`performSeek()` 在暂停态下是纯同步的状态机
 *  重放，不像播放态下 seek 落地之后游戏会继续按真实时间流逝（会漂移到判定窗口关闭、甚至 miss）。
 *  暂停菜单遮罩会给截图整体叠一层半透明黑，用 `opacity:0` 关掉它自己的绘制（不影响
 *  `.stage` 画布，两者是兄弟节点）。不用 `visibility:hidden`（2026-11-11 门禁修复，17e 之后）：它同时让遮罩退出命中测试，
 *  `document.elementFromPoint` 落回游玩区、游玩光标判成「指针悬停在游玩区上」而不收起——产品里暂停菜单盖着游玩区、
 *  指针悬停的是叠层，游玩光标收起（官方 `GlobalCursorDisplay.cs:76-91`、`OsuCursorContainer.PopOut`、
 *  `GameplayMenuOverlay.cs:44` 的叠层吃满整屏的悬停）。`opacity:0` 保留遮罩的命中，用例里的游玩光标于是照产品行为淡出。 */
async function pauseGameplay(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') === 'paused', undefined, { timeout: 5000 })
  await waitForNextRenderFrame(page)
}

const CIRCLE_COMBO1: [number, number, number] = [12, 140, 36]

test('osu 命中圈 body/overlay：非标准尺寸贴图各自按自身显示尺寸参与计算（独立手算的官方公式）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BODY_NATIVE = 220 // < 256 上限，不需要裁切
  // overlay 选得比命中圈中央的连击数字（fontSize = 旧几何直径*0.4，与本票的贴图尺寸公式无关，
  // `OsuPlayfieldRenderer.ts` 明确保留了这一行不变）明显大，扫描行才能在数字上下文之外量出完整宽度。
  const OVERLAY_NATIVE = 150
  const OVERLAY_RGB: [number, number, number] = [40, 180, 220]

  const osk = buildOsuSkinOsk(
    {
      'hitcircle.png': buildSolidColorPng(BODY_NATIVE, BODY_NATIVE, [255, 255, 255, 255]), // 白×连击色=可预测的 tint 结果
      'hitcircleoverlay.png': buildSolidColorPng(OVERLAY_NATIVE, OVERLAY_NATIVE, [...OVERLAY_RGB, 255]),
      'approachcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]),
    },
    CIRCLE_COMBO1,
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvasPos = transform.toCanvas(OSU_CIRCLE.x, OSU_CIRCLE.y)
  const clientX = stageBox.left + canvasPos.x
  const clientY = stageBox.top + canvasPos.y

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_CIRCLE.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-nonstandard', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4) // 夹具 CircleSize:4
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedBodyDiameter = BODY_NATIVE * factor
  const expectedOverlayDiameter = OVERLAY_NATIVE * factor

  const expectedBodyRgb = normaliseComboColour({ r: CIRCLE_COMBO1[0], g: CIRCLE_COMBO1[1], b: CIRCLE_COMBO1[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)

  const isBodyColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedBodyRgb.r) < 10 && Math.abs(p[1] - expectedBodyRgb.g) < 10 && Math.abs(p[2] - expectedBodyRgb.b) < 10 && p[3] > 200
  const isOverlayColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - OVERLAY_RGB[0]) < 10 && Math.abs(p[1] - OVERLAY_RGB[1]) < 10 && Math.abs(p[2] - OVERLAY_RGB[2]) < 10 && p[3] > 200
  const isBodyOrOverlay = (p: [number, number, number, number]) => isBodyColour(p) || isOverlayColour(p)

  // 连击数字（"1"）叠在圆心正上方，字号固定用旧几何直径*0.4（`OsuPlayfieldRenderer.ts` 明确保留
  // 这一行不变，与本票尺寸公式无关）——中心行扫描会被数字笔画切成两段，量出「半个直径」。往上偏移
  // 一段安全距离（数字实际墨迹高度明显小于这个偏移量，且仍在 overlay 半径内）绕开它。
  const y = Math.round(clientY) - 32
  const scanMargin = Math.max(40, expectedBodyDiameter)
  const xStart = Math.max(0, Math.round(clientX - scanMargin))
  const xEnd = Math.min(decoded.width - 1, Math.round(clientX + scanMargin))

  const bodyRun = scanHorizontalRun(decoded, y, xStart, xEnd, isBodyOrOverlay)
  const overlayRun = scanHorizontalRun(decoded, y, xStart, xEnd, isOverlayColour)

  expect(bodyRun, `y=${y} 一整行应扫到命中圈 body/overlay 颜色的连续游程，实际没扫到（贴图/连击色可能没生效）`).not.toBeNull()
  expect(overlayRun, `y=${y} 一整行应扫到 overlay 颜色 ${OVERLAY_RGB} 的连续游程，实际没扫到`).not.toBeNull()

  const actualBodyDiameter = bodyRun!.end - bodyRun!.start + 1
  const actualOverlayDiameter = overlayRun!.end - overlayRun!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)

  expect(
    Math.abs(actualBodyDiameter - expectedBodyDiameter) <= tolerancePx,
    `body 真实渲染直径应 ≈ ${expectedBodyDiameter.toFixed(1)}px（贴图原生 ${BODY_NATIVE} × radius/OBJECT_RADIUS(${(radius / OBJECT_RADIUS).toFixed(3)}) × transform.scale(${transform.scale.toFixed(3)})），实际 ${actualBodyDiameter}px（游程 ${bodyRun!.start}-${bodyRun!.end}）——若接近旧几何公式 2*radius*scale=${(2 * radius * transform.scale).toFixed(1)}px 说明贴图显示尺寸未参与计算`,
  ).toBe(true)
  expect(
    Math.abs(actualOverlayDiameter - expectedOverlayDiameter) <= tolerancePx,
    `overlay 真实渲染直径应 ≈ ${expectedOverlayDiameter.toFixed(1)}px（贴图原生 ${OVERLAY_NATIVE} × 同一 factor），实际 ${actualOverlayDiameter}px（游程 ${overlayRun!.start}-${overlayRun!.end}）——若与 body 直径相同说明 overlay 在照抄 body 的尺寸，不是各自独立计算`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('osu 命中圈 overlay：超过 256 上限的导入贴图是裁切显示（官方 WithMaximumSize），不是整张压缩', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const NATIVE_SIZE = 400 // 显示尺寸(400,@2x未用,scale=1) > 256 上限，触发裁切
  const BORDER_PX = 72 // (400-256)/2=72：裁切边界恰好落在边框/中心分界线上
  const BORDER_RGB: [number, number, number] = [255, 0, 255]
  const CENTER_RGB: [number, number, number] = [0, 255, 0]

  const osk = buildOsuSkinOsk(
    {
      'hitcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]), // 透明占位，只为了让 hitcircle 这个逻辑名也解析到 legacy 层（不影响本测）
      'hitcircleoverlay.png': buildFramedSquarePng(NATIVE_SIZE, BORDER_PX, BORDER_RGB, CENTER_RGB),
      'approachcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]),
    },
    [200, 200, 200], // 不影响 overlay（overlay 不吃 tint）
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvasPos = transform.toCanvas(OSU_CIRCLE.x, OSU_CIRCLE.y)
  const clientX = stageBox.left + canvasPos.x
  const clientY = stageBox.top + canvasPos.y

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_CIRCLE.timeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-crop', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const CAP = 256
  const expectedOverlayDiameter = CAP * factor // 裁到 256 之后按 256 参与计算，不是 400

  const isBorderColour = (p: [number, number, number, number]) => Math.abs(p[0] - BORDER_RGB[0]) < 12 && Math.abs(p[1] - BORDER_RGB[1]) < 12 && Math.abs(p[2] - BORDER_RGB[2]) < 12 && p[3] > 200
  const isCenterColour = (p: [number, number, number, number]) => Math.abs(p[0] - CENTER_RGB[0]) < 12 && Math.abs(p[1] - CENTER_RGB[1]) < 12 && Math.abs(p[2] - CENTER_RGB[2]) < 12 && p[3] > 200

  // 连击数字见上一条用例头注释——往上偏移绕开，256 上限裁切后 overlay 半径 ≈110px，余量充足。
  const y = Math.round(clientY) - 32
  // 贴近渲染出来的最终圆边缘（预测直径的一半再往内收 3px 抗锯齿容差）——裁切结果应该在这里仍是
  // 纯中心色（边框已被完全裁掉）；若是「整图压缩」，越靠边缘越接近边框色。
  const edgeX = Math.round(clientX + expectedOverlayDiameter / 2 - 3)
  const edgePixel = decoded.getPixel(edgeX, y)

  expect(isBorderColour(edgePixel), `裁切后边缘 (${edgeX},${y}) 不应出现边框色 ${BORDER_RGB}，实际 ${edgePixel}——若命中说明整张贴图被压缩进小盒子，不是裁切`).toBe(false)
  expect(isCenterColour(edgePixel), `裁切后边缘 (${edgeX},${y}) 应仍是中心色 ${CENTER_RGB}（裁切=居中取 256×256、1:1 显示，边框整块消失），实际 ${edgePixel}`).toBe(true)

  // 关键反证，且是本测试唯一能分辨"裁切"与"整图等比缩放（stretch）"的一条——**中心色区域的渲染
  // 尺寸在这两种情形下数值完全相同**（这是代数恒等式，云端拔线实测踩过：裁切=原生 256 按 1:1
  // 显示成 256×factor；不裁切时是把整张 400 原生等比缩放显示成 400×factor，中心色占原图比例
  // 256/400，缩放后仍是 (256/400)×(400×factor)=256×factor——两条路径量出的"中心色宽度"永远相等，
  // 不能拿它分辨裁切有没有生效）。真正的区别只在于**边框色是否可见**：裁切会把边框整块丢弃（原生
  // 坐标系裁掉，不缩放），画面上永远不会出现边框色；stretch 是整图等比缩小，边框依然可见，只是
  // 挪到了更靠外的一圈。⇒ 扫描一个足够宽（覆盖"未裁切时的完整显示尺寸"）的区域，断言边框色
  // **一次都不出现**，而不是只查某个单点是不是中心色。
  const uncroppedDiameter = NATIVE_SIZE * factor
  const borderScanMargin = Math.max(80, uncroppedDiameter * 0.7)
  const borderScanXStart = Math.max(0, Math.round(clientX - borderScanMargin))
  const borderScanXEnd = Math.min(decoded.width - 1, Math.round(clientX + borderScanMargin))
  const borderRun = scanHorizontalSpan(decoded, y, borderScanXStart, borderScanXEnd, isBorderColour)
  expect(
    borderRun,
    `y=${y} 一整行（${borderScanXStart}-${borderScanXEnd}）不应扫到任何边框色 ${BORDER_RGB} 像素，实际扫到 ${JSON.stringify(borderRun)}——若命中说明裁切没有真的丢弃边框，只是整图等比缩小了（stretch），中心色区域的宽度这两种情形数值相同、单独测它分辨不出来，见上方注释`,
  ).toBeNull()

  // 中心色区域本身的尺寸公式（256×factor）已经由上一条用例（非标准尺寸，贴图未触发裁切）验证过
  // 同一条 `legacyCircleElementSize` 路径——这里只需确认它仍然存在且没有整体消失（不是本用例要
  // 分辨裁切/缩放的证据，见上方大段注释）。
  const centerScanMargin = Math.max(80, expectedOverlayDiameter * 0.6)
  const centerXStart = Math.max(0, Math.round(clientX - centerScanMargin))
  const centerXEnd = Math.min(decoded.width - 1, Math.round(clientX + centerScanMargin))
  const centerRun = scanHorizontalRun(decoded, y, centerXStart, centerXEnd, isCenterColour)
  expect(centerRun, `y=${y} 一整行应扫到中心色 ${CENTER_RGB} 的连续游程`).not.toBeNull()

  expect(errors).toEqual([])
})

test('osu 滑条球/反向箭头：非标准尺寸贴图各自按自身显示尺寸参与计算（独立手算的官方公式）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BALL_NATIVE = 150 // < 384 上限
  const ARROW_NATIVE = 100 // < 256 上限
  const BALL_RGB: [number, number, number] = [250, 140, 10]
  const ARROW_RGB: [number, number, number] = [10, 200, 250]

  // 39d 修复轮 3 核实方指出：滑条球/反向箭头**不吃连击色**（`LegacySliderBall.cs:91-95`、
  // `LegacyReverseArrow.cs:71`）。滑条球只在皮肤声明 `AllowSliderBallTint: 1` 时才吃连击色，本
  // 夹具没有声明这个键（`ComposedSkin.getConfig` 落到 `DefaultSkin` 的出厂值 `false`），tint 恒为
  // 纯白，贴图原色直接透传；反向箭头在导入皮肤路径下官方公式恒等于纯白（黑色分支只在贴图来自
  // 内置默认皮肤时可能触发，与导入皮肤场景无关）。两者都不需要再算 `normaliseComboColour`——
  // 修复轮 2 曾经把"吃连击色"当预期锁进本文件，是错的，已改正（见 `OsuPlayfieldRenderer.ts`
  // 对应改动）。连击色随便填，反正不生效。
  const expectedBallRgb = BALL_RGB
  const expectedArrowRgb = ARROW_RGB

  const osk = buildOsuSkinOsk(
    {
      'sliderb0.png': buildSolidColorPng(BALL_NATIVE, BALL_NATIVE, [...BALL_RGB, 255]),
      'reversearrow.png': buildSolidColorPng(ARROW_NATIVE, ARROW_NATIVE, [...ARROW_RGB, 255]),
    },
    [200, 200, 200],
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)

  const ballCanvas = transform.toCanvas(239, 192)
  const arrowCanvas = transform.toCanvas(414, 192)
  const ballClientX = stageBox.left + ballCanvas.x
  const arrowClientX = stageBox.left + arrowCanvas.x
  const clientY = stageBox.top + ballCanvas.y // 两者 y 相同（同一条水平直线滑条）

  await pauseGameplay(page)
  await seekToTrackTime(page, 1425)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-slider-ball-arrow', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedBallDiameter = BALL_NATIVE * factor
  const expectedArrowDiameter = ARROW_NATIVE * factor

  const isBallColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedBallRgb[0]) < 10 && Math.abs(p[1] - expectedBallRgb[1]) < 10 && Math.abs(p[2] - expectedBallRgb[2]) < 10 && p[3] > 200
  const isArrowColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - expectedArrowRgb[0]) < 10 && Math.abs(p[1] - expectedArrowRgb[1]) < 10 && Math.abs(p[2] - expectedArrowRgb[2]) < 10 && p[3] > 200

  const y = Math.round(clientY)
  // 17b：没人打的滑条在球经过的地方会出 tick miss 圆点（判定层在物件层之上，导入皮肤下也出），圆心行会被圆点截断游程；
  // 球是实心方块，取圆心行下方 0.3 倍直径的一行量宽度，不碰圆点。箭头那一行不变。
  const ballY = Math.round(clientY + expectedBallDiameter * 0.3)
  const ballMargin = Math.max(40, expectedBallDiameter)
  const ballXStart = Math.max(0, Math.round(ballClientX - ballMargin))
  const ballXEnd = Math.min(decoded.width - 1, Math.round(ballClientX + ballMargin))
  const ballRun = scanHorizontalRun(decoded, ballY, ballXStart, ballXEnd, isBallColour)

  const arrowMargin = Math.max(40, expectedArrowDiameter)
  const arrowXStart = Math.max(0, Math.round(arrowClientX - arrowMargin))
  const arrowXEnd = Math.min(decoded.width - 1, Math.round(arrowClientX + arrowMargin))
  const arrowRun = scanHorizontalRun(decoded, y, arrowXStart, arrowXEnd, isArrowColour)

  expect(ballRun, `y=${ballY} 滑条球位置 (${ballXStart}-${ballXEnd}) 应扫到球色 ${expectedBallRgb}（贴图原色 ${BALL_RGB} × 连击色 tint）的连续游程，实际没扫到`).not.toBeNull()
  expect(arrowRun, `y=${y} 反向箭头位置 (${arrowXStart}-${arrowXEnd}) 应扫到箭头色 ${expectedArrowRgb}（贴图原色 ${ARROW_RGB} × 连击色 tint）的连续游程，实际没扫到`).not.toBeNull()

  const actualBallDiameter = ballRun!.end - ballRun!.start + 1
  const actualArrowDiameter = arrowRun!.end - arrowRun!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)

  expect(
    Math.abs(actualBallDiameter - expectedBallDiameter) <= tolerancePx,
    `滑条球真实渲染直径应 ≈ ${expectedBallDiameter.toFixed(1)}px（贴图原生 ${BALL_NATIVE} × factor(${factor.toFixed(3)})），实际 ${actualBallDiameter}px（游程 ${ballRun!.start}-${ballRun!.end}）——若接近旧几何直径 2*radius*transform.scale=${(2 * radius * transform.scale).toFixed(1)}px 说明贴图显示尺寸未参与计算`,
  ).toBe(true)
  expect(
    Math.abs(actualArrowDiameter - expectedArrowDiameter) <= tolerancePx,
    `反向箭头真实渲染直径应 ≈ ${expectedArrowDiameter.toFixed(1)}px（贴图原生 ${ARROW_NATIVE} × 同一 factor，注意官方没有额外 0.5 倍数），实际 ${actualArrowDiameter}px（游程 ${arrowRun!.start}-${arrowRun!.end}）——若接近旧公式 diameterCanvasPx*0.5=${(2 * radius * transform.scale * 0.5).toFixed(1)}px 说明贴图显示尺寸未参与计算，仍在用旧的几何 0.5 倍数`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('osu 滑条球：超过 384 上限（比命中圈/反向箭头的 256 更大）的导入贴图裁切在 384，不是 256', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BALL_NATIVE = 450 // > 384 上限，触发裁切；若被误用 256 的上限会裁得更小，两者可分辨
  const BORDER_PX = (BALL_NATIVE - 384) / 2 // 33：裁切边界恰好落在边框/中心分界线上
  const BORDER_RGB: [number, number, number] = [255, 0, 255]
  const CENTER_RGB: [number, number, number] = [0, 255, 0]
  // 39d 修复轮 3 守护缺口（票面第 11 条）：改用带框夹具——纯色夹具量出的"中心色区域尺寸"在
  // "真实裁切"与"整图等比缩放到同一显示尺寸"两种情形下代数恒等（`tests/helpers/skin39d.ts`
  // 头注释同一处教训，命中圈/taiko 早就用了带框夹具，滑条球这条一直是纯色、分辨不出，核实方
  // 点名为非阻塞但要求本轮补上）。
  //
  // 39d 修复轮 3：滑条球不吃连击色（见上一条用例头注释同一处出处），本夹具没有声明
  // `AllowSliderBallTint`，tint 恒为纯白，贴图原色直接透传。

  const osk = buildOsuSkinOsk({ 'sliderb0.png': buildFramedSquarePng(BALL_NATIVE, BORDER_PX, BORDER_RGB, CENTER_RGB) }, [200, 200, 200])
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const ballCanvas = transform.toCanvas(239, 192)
  const ballClientX = stageBox.left + ballCanvas.x
  const clientY = stageBox.top + ballCanvas.y

  await pauseGameplay(page)
  await seekToTrackTime(page, 1425)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-slider-ball-crop', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const CAP = 384
  const expectedBallDiameter = CAP * factor
  const uncroppedDiameter = BALL_NATIVE * factor

  const isBorderColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - BORDER_RGB[0]) < 12 && Math.abs(p[1] - BORDER_RGB[1]) < 12 && Math.abs(p[2] - BORDER_RGB[2]) < 12 && p[3] > 200
  const isCenterColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - CENTER_RGB[0]) < 12 && Math.abs(p[1] - CENTER_RGB[1]) < 12 && Math.abs(p[2] - CENTER_RGB[2]) < 12 && p[3] > 200

  const y = Math.round(clientY)
  // 39d 修复轮 2 云端实测发现：裁到 384 之后球比跟随圈（`s.followRadius`，与贴图尺寸无关的固定
  // 几何值）还大——跟随圈的圆环描边这时候画在球的实心区域*内部*，会把"最长连续游程"从正中间切成
  // 两段，量出腰斩的假直径——中心色的测量沿用 `scanHorizontalSpan`（容忍中间断裂）。
  const centerScanMargin = Math.max(60, expectedBallDiameter * 0.6)
  const centerXStart = Math.max(0, Math.round(ballClientX - centerScanMargin))
  const centerXEnd = Math.min(decoded.width - 1, Math.round(ballClientX + centerScanMargin))
  const centerRun = scanHorizontalSpan(decoded, y, centerXStart, centerXEnd, isCenterColour)

  expect(centerRun, `y=${y} 滑条球位置 (${centerXStart}-${centerXEnd}) 应扫到中心色 ${CENTER_RGB} 的跨度，实际没扫到`).not.toBeNull()

  const actualDiameter = centerRun!.end - centerRun!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)

  expect(
    Math.abs(actualDiameter - expectedBallDiameter) <= tolerancePx,
    `滑条球裁切后真实渲染直径应 ≈ ${expectedBallDiameter.toFixed(1)}px（384 上限 × factor(${factor.toFixed(3)})），实际 ${actualDiameter}px（跨度 ${centerRun!.start}-${centerRun!.end}）`,
  ).toBe(true)

  // 关键反证：裁切 vs 整图等比缩放——两者的"中心色区域尺寸"代数恒等（裁切=原生 384 按 1:1 显示成
  // 384×factor；不裁切时整张 450 等比缩小，中心色占比 384/450，缩小后仍是 (384/450)×(450×factor)=
  // 384×factor），上面单测中心色尺寸分辨不出这两种情形。真正的区别只在边框色是否可见——裁切把
  // 边框整块丢弃（原生坐标系裁掉，不缩放），画面上永远不会出现边框色；等比缩放时边框依然可见，
  // 只是挪到了更靠外的一圈。扫描一个覆盖"未裁切时完整显示尺寸"的宽区域，断言边框色一次都不出现。
  const borderScanMargin = Math.max(80, uncroppedDiameter * 0.6)
  const borderScanXStart = Math.max(0, Math.round(ballClientX - borderScanMargin))
  const borderScanXEnd = Math.min(decoded.width - 1, Math.round(ballClientX + borderScanMargin))
  const borderRun = scanHorizontalSpan(decoded, y, borderScanXStart, borderScanXEnd, isBorderColour)
  expect(
    borderRun,
    `y=${y} 一整行（${borderScanXStart}-${borderScanXEnd}）不应扫到任何边框色 ${BORDER_RGB} 像素，实际扫到 ${JSON.stringify(borderRun)}——若命中说明裁切没有真的丢弃边框，只是整图等比缩小了（stretch）`,
  ).toBeNull()

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3（本机续作）：回归修复守护缺口——裁切上限必须按元素名逐个对齐官方，不是一律 256/384。
// 跟随圈/转盘在渲染阶段都是纯几何尺寸（不读贴图显示尺寸参与计算，见各用例头注释独立引用的渲染器
// 行号），裁不裁切只影响"贴图内容本身"，不影响这两个元素的显示尺寸数值——所以断言方式与命中圈/
// 滑条球那两条裁切用例（断言直径数值）不同，改成断言"边框图案是否还残留"，与 osu 命中圈 overlay
// 裁 256 用例的反向验证同一手法，只是这里期望的是"边框应该还在"（因为官方这两个元素不裁/裁得更宽）。
// ---------------------------------------------------------------------------------------------

test('osu 跟随圈 sliderfollowcircle：官方上限 384（不是命中圈的 256），未超过 384 的导入贴图完整使用、不裁', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 要真实按住滑条（见下方「采样状态」），需要谱面时钟钩子 `__owCurrentTrackTimeMs`（`driveSlider` 读它）。
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const FOLLOW_NATIVE = 320 // 256 < 320 < 384：若误用命中圈的 256 上限会被裁掉边框，按 384 上限则不裁
  const BORDER_PX = (FOLLOW_NATIVE - 256) / 2 // 32：与"误用 256"这个上限的裁切边界对齐（boundary-alignment，同其它裁切用例手法）
  const BORDER_RGB: [number, number, number] = [255, 0, 255]
  const CENTER_RGB: [number, number, number] = [0, 255, 0]

  const osk = buildOsuSkinOsk({ 'sliderfollowcircle.png': buildFramedSquarePng(FOLLOW_NATIVE, BORDER_PX, BORDER_RGB, CENTER_RGB) }, [200, 200, 200])
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const toClient = (x: number, y: number): { x: number; y: number } => {
    const p = transform.toCanvas(x, y)
    return { x: stageBox.left + p.x, y: stageBox.top + p.y }
  }

  // 采样状态（2026-11-11 门禁修复：旧版这里「全程不发指针事件、读未跟踪的跟随圈」，39m 把导入皮肤的跟随圈换成
  // 官方旧版四态之后，未跟踪的跟随圈根本不画：`FollowCircle.cs:64-71`（`onHitObjectApplied`：`ScaleTo(1).FadeOut()`）+
  // `LegacyFollowCircle.cs:35-37`（`OnSliderRelease` 空）——只有按住滑条才会 `FadeTo(1)`（`LegacyFollowCircle.cs:31-32`）。
  // 产品照官方，所以这条用例改成真的按住滑条：真实时间里把指针按在滑条头、之后一直跟着球走（`driveSlider`），
  // 再暂停、seek 回稳态时刻读像素。）
  //   采样时刻 SAMPLE_MS = 1650：按下过渡（`LegacyFollowCircle.cs:31` 180 ms Out、60 ms 淡入）早在 800 + 180 之前走完；
  //   第一个 tick 在 800 + 500 = 1300（`SliderTickRate:1`、`beatLength 500` ⇒ tick 间隔 500 ms，`OSU_SLIDER`），其脉冲
  //   2.2 → 2 持续 200 ms（`LegacyFollowCircle.cs:45-52`）到 1500 之前走完；第二个 tick 在 1800。1650 落在两者之间的稳态：缩放 2、alpha 1。
  const SAMPLE_MS = 1650
  const PRESS_MS = OSU_SLIDER.timeMs
  const head = toClient(OSU_SLIDER.start.x, OSU_SLIDER.start.y)
  await seekToTrackTime(page, PRESS_MS - 300)
  await driveSlider(page, { headX: head.x, headY: head.y, boxLeft: stageBox.left, boxTop: stageBox.top, sliderIndex: 0, pressAtMs: PRESS_MS, releaseAtMs: null, untilMs: SAMPLE_MS + 100 })

  await pauseGameplay(page)
  await seekToTrackTime(page, SAMPLE_MS)
  // 游玩光标（17c）在暂停时淡出（`POP_MAX_MS` 450 ms 之后剩 0.05 不透明度），而它在 SAMPLE_MS 的位置恰是球心 = 跟随圈中心，读中心像素前等它淡完。
  await page.waitForFunction(() => ((window as unknown as { __owOsuCursorLayer?: () => { cursor: { alpha: number } } }).__owOsuCursorLayer?.().cursor.alpha ?? 0) <= 0.06, undefined, { timeout: 5000 })
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-followcircle-nocrop', png)
  const decoded = decodePng(png)

  // 跟随圈的显示尺寸 = 贴图自身显示尺寸 × 0.5（`LegacyFollowCircle.cs:15`：旧版跟随圈是命中圈分辨率的两倍）× 当前缩放 2
  // （`LegacyFollowCircle.cs:31`）× 物件缩放（`radius / OBJECT_RADIUS`）× 画布比例——即 `FOLLOW_NATIVE × factor`。
  // 这个数值里没有 `FOLLOW_AREA`（2.4 只属于 Argon 那一路，`DrawableSliderBall.cs`；旧版是字面的 2，
  // 见 `LegacyFollowCircle.cs:29-30` 注释）。裁切上限是 384（`OsuLegacySkinTransformer.cs:38,167`：
  // `OBJECT_DIMENSIONS * 3`），320 的原生尺寸不会被裁——被误按命中圈的 256 裁掉时，显示尺寸退成 256 × factor，
  // 边缘点会落到圈外，读到的是滑条主体 / 背景的灰阶。
  //
  // 此刻跟随圈 alpha = 1、normal 混合（`LegacyFollowCircle.cs:32`；`OsuPlayfieldRenderer.ts` 旧版那一路），
  // 边缘点读到的就是边框洋红本色、中心点读到的就是中心绿本色，不再有旧版（Argon 时期）40% 不透明度那种与灰阶底色的混合。
  // 仍用色相判据（哪个通道明显偏高）而不是绝对色值容差，不依赖抗锯齿与可能残留的 5% 光标。
  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedFollowDiameter = FOLLOW_NATIVE * 0.5 * 2 * factor

  // 前提：此刻跟随圈真的处在「按住」的稳态（可见、alpha 1、缩放 2）。`followScale` 是显示宽度 / 命中圈直径（`OsuPlayfieldRenderer.ts` 的读数钩子），
  // 独立手算期望：FOLLOW_NATIVE × 0.5 × 2 / (2 × OBJECT_RADIUS)。
  const snap = await readFeedback(page)
  const slider = snap.sliders.find((s) => s.index === 0)
  expect(slider, `前提：滑条 0 在场（t=${snap.trackTimeMs.toFixed(0)}）`).toBeDefined()
  expect(slider!.followVisible, '前提：按住滑条，跟随圈可见').toBe(true)
  expect(slider!.followAlpha, '前提：按住滑条的稳态，跟随圈 alpha 1（`LegacyFollowCircle.cs:32`）').toBeGreaterThan(0.99)
  expect(Math.abs(slider!.followScale - (FOLLOW_NATIVE * 0.5 * 2) / (2 * OBJECT_RADIUS)), `前提：稳态缩放 2；followScale ${slider!.followScale}`).toBeLessThan(0.03)

  const isBorderColour = (p: [number, number, number, number]) => p[0] > p[1] + 40 && p[2] > p[1] + 40
  const isCenterColour = (p: [number, number, number, number]) => p[1] > p[0] + 40 && p[1] > p[2] + 40

  // 球在 SAMPLE_MS 的位置：头在 (64,192)，第一程匀速 `length / spanDuration`（`velocity = 100 × SliderMultiplier / beatLength`，同 `buildOsuSliderHeadTailFixtureOsz` 头注释的公式）。
  const velocity = (100 * OSU_SLIDER.sliderMultiplier) / OSU_SLIDER.beatLength
  const ball = toClient(OSU_SLIDER.start.x + velocity * (SAMPLE_MS - OSU_SLIDER.timeMs), OSU_SLIDER.start.y)
  const y = Math.round(ball.y)
  const edgeX = Math.round(ball.x + expectedFollowDiameter / 2 - 3)
  const edgePixel = decoded.getPixel(edgeX, y)

  expect(
    isBorderColour(edgePixel),
    `跟随圈边缘 (${edgeX},${y}) 的 R/B 通道应明显高于 G 通道（边框洋红本色，官方上限 384，原生 ${FOLLOW_NATIVE} 未超限，不裁；期望直径 ${expectedFollowDiameter.toFixed(1)}px），实际 ${edgePixel}——若不满足说明被误按命中圈的 256 上限裁掉了边框`,
  ).toBe(true)

  const centerPixel = decoded.getPixel(Math.round(ball.x), y)
  expect(
    isCenterColour(centerPixel),
    `跟随圈中心 (${Math.round(ball.x)},${y}) 的 G 通道应明显高于 R/B 通道（中心绿本色），实际 ${centerPixel}`,
  ).toBe(true)

  expect(errors).toEqual([])
})

// 39f 改写：这条用例原先只导入 `spinner-approachcircle.png`、按 `300 × scale` 断言——那是旧实现按逻辑名 `spinnerring` 取图再按写死的比例画。
// 现在导入皮肤的转盘按官方的选择规则画：皮肤带 `spinner-top`（没有 `spinner-background`）⇒ 新式（`OsuLegacySkinTransformer.cs:267-275`），
// approach circle 的尺寸 = 贴图显示尺寸 × `SPRITE_SCALE × (1.86 → 0.1 线性，Duration 内)`（`LegacySpinner.cs:197-198`），不乘整体缩放，
// 官方 `Sprite` 不设 `Size` 也没有 `WithMaximumSize`：整图使用、不裁切。
test('osu 转盘 spinner-approachcircle（新式，带 spinner-top）：按官方公式的尺寸画，原生尺寸远超命中圈的 256 / 跟随圈的 384 也整图使用、不裁切', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const RING_NATIVE = 400
  const BORDER_PX = (RING_NATIVE - 256) / 2 // 72：与"误用 256"上限的裁切边界对齐，同上一条用例手法
  const BORDER_RGB: [number, number, number] = [255, 255, 0]
  const CENTER_RGB: [number, number, number] = [0, 180, 255]

  // 带 `spinner-top`（用户皮肤里有它而没有 `spinner-background` ⇒ 新式）；approach circle 用「外圈 72 px 边框 + 中心色」的方块，方便看有没有被裁。
  const osk = buildOsuSkinOsk(
    {
      'spinner-top.png': buildSolidColorPng(100, 100, [200, 200, 200, 255]),
      'spinner-approachcircle.png': buildFramedSquarePng(RING_NATIVE, BORDER_PX, BORDER_RGB, CENTER_RGB),
    },
    [200, 200, 200],
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSpinnerFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvasPos = transform.toCanvas(256, 192) // 转盘位置恒为画面中心（parser.ts:739 强制改写为 256,192）
  const clientX = stageBox.left + canvasPos.x
  const clientY = stageBox.top + canvasPos.y

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_SPINNER_SAFE_SCREENSHOT_TARGET_MS)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-spinner-nocrop', png)
  const decoded = decodePng(png)

  // 手算（独立于产品代码）：approach circle 的缩放 = 0.625 × (1.86 + (0.1 − 1.86) × (t − start) / (end − start))；t − start = 500、Duration = 3000（夹具转盘 1000–4000）：
  //   0.625 × (1.86 − 1.76 × 500 / 3000) = 0.625 × 1.566667 = 0.979167；显示直径 = 400 × 0.979167 × transform.scale（窗口单位 = osu!px）。
  const approachScale = 0.625 * (1.86 + (0.1 - 1.86) * ((OSU_SPINNER_SAFE_SCREENSHOT_TARGET_MS - OSU_SPINNER.startMs) / (OSU_SPINNER.endMs - OSU_SPINNER.startMs)))
  const expectedRingDiameter = RING_NATIVE * approachScale * transform.scale

  const isBorderColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - BORDER_RGB[0]) < 12 && Math.abs(p[1] - BORDER_RGB[1]) < 12 && Math.abs(p[2] - BORDER_RGB[2]) < 12 && p[3] > 200
  const isCenterColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - CENTER_RGB[0]) < 12 && Math.abs(p[1] - CENTER_RGB[1]) < 12 && Math.abs(p[2] - CENTER_RGB[2]) < 12 && p[3] > 200

  const y = Math.round(clientY)
  const edgeX = Math.round(clientX + expectedRingDiameter / 2 - 3)
  const edgePixel = decoded.getPixel(edgeX, y)

  expect(
    isBorderColour(edgePixel),
    `转盘边缘 (${edgeX},${y}) 应仍能看到边框色 ${BORDER_RGB}（官方转盘贴图无裁切上限，原生 ${RING_NATIVE} 完整使用），实际 ${edgePixel}——若不是边框色说明被误裁了（例如误用命中圈的 256 或跟随圈的 384 上限），或尺寸公式不对`,
  ).toBe(true)
  // 再向外 4 px 就出了圆圈：画面上不该还有边框色（尺寸不能比官方公式大）。
  const outsidePixel = decoded.getPixel(Math.round(clientX + expectedRingDiameter / 2 + 4), y)
  expect(isBorderColour(outsidePixel), `转盘外缘之外 4 px (${Math.round(clientX + expectedRingDiameter / 2 + 4)},${y}) 不该是边框色，实际 ${outsidePixel}`).toBe(false)

  const centerPixel = decoded.getPixel(Math.round(clientX), y)
  expect(isCenterColour(centerPixel), `转盘中心 (${Math.round(clientX)},${y}) 应是中心色 ${CENTER_RGB}，实际 ${centerPixel}`).toBe(true)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3（本机续作）：票面范围内没做完的 parity 第 5 条——滑条头/尾专属贴图 + 缺失时的
// 耦合回落（body 用了回落名时 overlay 也必须用回落名的 overlay，不能各自独立回落）。
// `buildOsuSliderHeadTailFixtureOsz()` 用 slides:1（单程），头尾落在不同坐标，互不重叠。
// ---------------------------------------------------------------------------------------------

test('osu 滑条头/尾：sliderstartcircle 存在但 sliderstartcircleoverlay 缺失时头部 overlay 整体隐藏（耦合，不回落 hitcircleoverlay）；尾部两张都提供时正常使用专属贴图', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const HIT_NATIVE = 120
  const HIT_OVERLAY_NATIVE = 90
  const START_NATIVE = 140 // 与 HIT_NATIVE 不同，尺寸也能分辨"是不是真的用了专属贴图"
  const END_NATIVE = 160
  const END_OVERLAY_NATIVE = 70

  const HIT_RGB: [number, number, number] = [10, 10, 200] // hitcircle：不应出现在头/尾的位置
  const HIT_OVERLAY_RGB: [number, number, number] = [10, 200, 10] // hitcircleoverlay：不应出现在头的位置（耦合隐藏）
  const START_RGB: [number, number, number] = [220, 40, 40] // sliderstartcircle
  const END_RGB: [number, number, number] = [220, 150, 0] // sliderendcircle
  const END_OVERLAY_RGB: [number, number, number] = [180, 0, 220] // sliderendcircleoverlay

  const osk = buildOsuSkinOsk(
    {
      'hitcircle.png': buildSolidColorPng(HIT_NATIVE, HIT_NATIVE, [...HIT_RGB, 255]),
      'hitcircleoverlay.png': buildSolidColorPng(HIT_OVERLAY_NATIVE, HIT_OVERLAY_NATIVE, [...HIT_OVERLAY_RGB, 255]),
      'sliderstartcircle.png': buildSolidColorPng(START_NATIVE, START_NATIVE, [...START_RGB, 255]),
      // 故意不提供 sliderstartcircleoverlay.png——耦合决策：head overlay 应整体隐藏，不回落 hitcircleoverlay。
      'sliderendcircle.png': buildSolidColorPng(END_NATIVE, END_NATIVE, [...END_RGB, 255]),
      'sliderendcircleoverlay.png': buildSolidColorPng(END_OVERLAY_NATIVE, END_OVERLAY_NATIVE, [...END_OVERLAY_RGB, 255]),
    },
    // 连击色故意传纯白 [255,255,255] 而不是灰——之所以选白色当探针，是因为早期渲染路径审计曾
    // 认为"白色 = 乘法恒等元"，从而暴露出一个头/尾不对称（该判断已被下面第二条 ⚠️ 证伪，且不对称
    // 已由 D31 修复；这里保留作历史脉络）。当前实现：头部 body 走跟普通命中圈同一份
    // `circleStates`/`CircleVisual`，会被 `visual.body.tint = tint` 乘上连击色
    // （`OsuPlayfieldRenderer.ts:175-176`；`OsuRuleset.ts:172` 注释确认"head 单独在 circleStates 里，
    // 与普通圆圈同款渲染"）；尾部 body 自 2026-10-01 起同样被染色（`visual.tail.tint = ...`，
    // `OsuPlayfieldRenderer.ts:281`），而 `visual.tailOverlay` **永不染色**（`OsuPlayfieldRenderer.ts`
    // 尾分支只有 `:272`/`:281` 两处 tint/visible，overlay 分支 `:284-301` 无任何 `.tint`）。
    //
    // ⚠️ 修正（leader 复核，2026-09-30）：此前以为"传白 [255,255,255] 就是乘法恒等元"——**错的**。
    // `ComposedSkin.getComboColour` 无条件对最终连击色做 `normaliseComboColour(amount=0.2)`
    // （`ComposedSkin.ts:136`），而白**不是**归一化的不动点：`normaliseComboColour([255,255,255],0.2)
    // = [235,235,235]`（已单独跑公式确认）。所以头部 body 实际渲染色 = `START_RGB * [235,235,235]/255`，
    // 不是原始 `START_RGB`——按原始色断言会差 `220*20/255≈17.3`，超过容差 10，首次云端运行必红。
    // 修法：用已 import 的 `normaliseComboColour` + `DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT` 在
    // 测试里**独立算出**归一化后的连击色（这是上游既有模块、不是被测尺寸函数），再逐通道乘出头部
    // 期望色。
    //
    // ⚠️ 再修正（2026-10-01，D31 核销）：尾部 body **也**吃连击色。官方尾部是
    // `new LegacyMainCirclePiece("sliderendcircle", false)`（`OsuLegacySkinTransformer.cs:185-187`），
    // 与头部同一个类；该类 `accentColour.BindValueChanged` 只给 `CircleSprite.Colour` 赋值
    // （`LegacyMainCirclePiece.cs:146`），故规则是"body 染、overlay 不染"。本仓此前尾部两个 sprite
    // 一处 `.tint` 都没有（头尾不对称），本轮已在 `OsuPlayfieldRenderer.ts` 尾分支补上 body 的 tint
    // ⇒ 尾部 body 期望色同样要乘归一化连击色，overlay 仍按原色。
    [255, 255, 255],
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderHeadTailFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const headCanvas = transform.toCanvas(OSU_SLIDER_HEADTAIL.start.x, OSU_SLIDER_HEADTAIL.start.y)
  const tailCanvas = transform.toCanvas(OSU_SLIDER_HEADTAIL.end.x, OSU_SLIDER_HEADTAIL.end.y)
  const headClientX = stageBox.left + headCanvas.x
  const tailClientX = stageBox.left + tailCanvas.x
  const clientY = stageBox.top + headCanvas.y // 同一条水平直线滑条，头尾 y 相同

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_SLIDER_HEADTAIL.sampleTimeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-slider-headtail-coupled', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedStartDiameter = START_NATIVE * factor
  const expectedEndDiameter = END_NATIVE * factor
  const expectedEndOverlayDiameter = END_OVERLAY_NATIVE * factor
  const tolerancePx = Math.max(4, transform.scale * 4)

  // 连击色 [255,255,255] 经 `ComposedSkin.getComboColour` 的 `normaliseComboColour(0.2)` 得
  // [235,235,235]（白不是不动点）。**头/尾 body 都**被它乘性 tint（尾部染色 = 2026-10-01 D31 补上，
  // 官方尾部与头部同为 `LegacyMainCirclePiece`，其 `CircleSprite.Colour` 由 `accentColour` 驱动），
  // overlay 两端都不吃 tint（官方全程无 `OverlaySprite.Colour`）。独立复算一次（不 import
  // 被测的渲染器——`normaliseComboColour` 是与尺寸/染色判定无关的既有上游模块，见文件头注释）。
  const comboNorm = normaliseComboColour({ r: 255, g: 255, b: 255 }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const tinted = (rgb: [number, number, number]): [number, number, number] => [
    Math.round((rgb[0] * comboNorm.r) / 255),
    Math.round((rgb[1] * comboNorm.g) / 255),
    Math.round((rgb[2] * comboNorm.b) / 255),
  ]
  const expectedStartRgb = tinted(START_RGB) // 头：吃 tint
  // 尾 body 也吃 tint（D31 已修：官方尾部走同一个 `LegacyMainCirclePiece`，其 `CircleSprite.Colour`
  // 由 `accentColour` 驱动 ⇒ body 染）；尾 overlay 仍不吃（官方无任何 `OverlaySprite.Colour`）。
  const expectedEndRgb = tinted(END_RGB)

  const colourMatch = (rgb: [number, number, number]) => (p: [number, number, number, number]) =>
    Math.abs(p[0] - rgb[0]) < 10 && Math.abs(p[1] - rgb[1]) < 10 && Math.abs(p[2] - rgb[2]) < 10 && p[3] > 200
  const isStartColour = colourMatch(expectedStartRgb)
  const isHitColour = colourMatch(tinted(HIT_RGB)) // 头部位置上不该出现的 hitcircle，若出现也是被 tint 过的（同一 circleStates 路径），按染色后期望值判
  const isHitOverlayColour = colourMatch(HIT_OVERLAY_RGB) // overlay 不吃 tint（`LegacyMainCirclePiece` 只对 CircleSprite 赋色），按原色判
  const isEndColour = colourMatch(expectedEndRgb) // 尾 body 吃 tint（D31）
  const isEndOverlayColour = colourMatch(END_OVERLAY_RGB) // 尾 overlay 不吃 tint

  const y = Math.round(clientY)

  const headMargin = Math.max(40, expectedStartDiameter)
  const headXStart = Math.max(0, Math.round(headClientX - headMargin))
  const headXEnd = Math.min(decoded.width - 1, Math.round(headClientX + headMargin))
  // ⚠️ 2026-10-01 云端首跑修正：**量直径要用 span（最左/最右命中的跨度），不能用最长的连续 run**。
  // 命中圈 body 正中央叠着连击数字（`visual.number`，字号 = 旧几何直径*0.4，本票未动），数字笔画的
  // 颜色既不是 body 色也不是 overlay 色，会把 body 的颜色从中间切成左右两段——`scanHorizontalRun`
  // 于是只量到"左半段"（实测 57px，而 body 真实直径 119px，bbox 已证 119×119）。`scanHorizontalSpan`
  // 取首个到末个命中像素的跨度，跨过数字造成的洞，量到的才是真实直径。判据（expectedStartDiameter、
  // 容差）一律未动。
  const startSpan = scanHorizontalSpan(decoded, y, headXStart, headXEnd, isStartColour)
  expect(startSpan, `y=${y} 头部位置 (${headXStart}-${headXEnd}) 应扫到 sliderstartcircle 被连击色 tint 后的渲染色 ${expectedStartRgb}（贴图原色 ${START_RGB} × 归一化连击色 ${[comboNorm.r, comboNorm.g, comboNorm.b]}）的像素，实际一个都没扫到`).not.toBeNull()
  const actualStartDiameter = startSpan!.end - startSpan!.start + 1
  expect(
    Math.abs(actualStartDiameter - expectedStartDiameter) <= tolerancePx,
    `滑条头真实渲染直径应 ≈ ${expectedStartDiameter.toFixed(1)}px（sliderstartcircle 原生 ${START_NATIVE} × factor），实际 ${actualStartDiameter}px（跨度 ${startSpan!.start}-${startSpan!.end}）`,
  ).toBe(true)

  const hitAtHeadRun = scanHorizontalSpan(decoded, y, headXStart, headXEnd, (p) => isHitColour(p) || isHitOverlayColour(p))
  expect(
    hitAtHeadRun,
    `y=${y} 头部位置 (${headXStart}-${headXEnd}) 不应出现 hitcircle 色 ${HIT_RGB} 或 hitcircleoverlay 色 ${HIT_OVERLAY_RGB}，实际扫到 ${JSON.stringify(hitAtHeadRun)}——出现说明耦合回落没生效（overlay 独立回落了，或 body 没用上专属贴图）`,
  ).toBeNull()

  const tailMargin = Math.max(40, expectedEndDiameter)
  const tailXStart = Math.max(0, Math.round(tailClientX - tailMargin))
  const tailXEnd = Math.min(decoded.width - 1, Math.round(tailClientX + tailMargin))
  // 尾部 body 的外径测量同头部：用 **span**（最左到最右命中），因为正中叠着连击数字会把颜色切开；
  // 且 overlay（70 原生 < body 160 原生）覆盖 body 中心一段，故 body 的外观要按 **body∪overlay**
  // 联合色来量（两段 body 中间夹的 overlay 也算 body 的占地）。overlay 自身仍单独按 overlay 色量
  // （它是不透明顶层，但同样会被正中的数字切开，所以也用 span）。
  const endBodySpan = scanHorizontalSpan(decoded, y, tailXStart, tailXEnd, (p) => isEndColour(p) || isEndOverlayColour(p))
  const endOverlaySpan = scanHorizontalSpan(decoded, y, tailXStart, tailXEnd, isEndOverlayColour)
  expect(endBodySpan, `y=${y} 尾部位置 (${tailXStart}-${tailXEnd}) 应扫到 sliderendcircle(染后 ${expectedEndRgb})∪sliderendcircleoverlay 色的像素，实际一个都没扫到`).not.toBeNull()
  expect(endOverlaySpan, `y=${y} 尾部位置应扫到 sliderendcircleoverlay 色 ${END_OVERLAY_RGB} 的像素，实际一个都没扫到`).not.toBeNull()
  const actualEndDiameter = endBodySpan!.end - endBodySpan!.start + 1
  const actualEndOverlayDiameter = endOverlaySpan!.end - endOverlaySpan!.start + 1
  expect(
    Math.abs(actualEndDiameter - expectedEndDiameter) <= tolerancePx,
    `滑条尾真实渲染直径应 ≈ ${expectedEndDiameter.toFixed(1)}px（sliderendcircle 原生 ${END_NATIVE} × factor），实际 ${actualEndDiameter}px`,
  ).toBe(true)
  expect(
    Math.abs(actualEndOverlayDiameter - expectedEndOverlayDiameter) <= tolerancePx,
    `滑条尾 overlay 真实渲染直径应 ≈ ${expectedEndOverlayDiameter.toFixed(1)}px（sliderendcircleoverlay 原生 ${END_OVERLAY_NATIVE} × factor），实际 ${actualEndOverlayDiameter}px`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('osu 滑条头/尾：sliderstartcircle/sliderendcircle 都缺失时整体回落 hitcircle/hitcircleoverlay（耦合，不是半套贴图，不报错）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const HIT_NATIVE = 130
  const HIT_OVERLAY_NATIVE = 95
  const HIT_RGB: [number, number, number] = [30, 160, 210]
  const HIT_OVERLAY_RGB: [number, number, number] = [240, 90, 20]

  const osk = buildOsuSkinOsk(
    {
      'hitcircle.png': buildSolidColorPng(HIT_NATIVE, HIT_NATIVE, [...HIT_RGB, 255]),
      'hitcircleoverlay.png': buildSolidColorPng(HIT_OVERLAY_NATIVE, HIT_OVERLAY_NATIVE, [...HIT_OVERLAY_RGB, 255]),
      // 故意不提供 sliderstartcircle*/sliderendcircle*——两端都应整体回落 hitcircle/hitcircleoverlay。
    },
    // 连击色同样传纯白（与上一用例同探针）——白色**不是**乘法恒等
    // （`normaliseComboColour([255,255,255],0.2)=[235,235,235]`）。回落后头部走 `circleStates`
    // 共用渲染、尾部走 `visual.tail`，**两端 body 都吃这层 tint**（尾部染色是 2026-10-01 D31 补上的，
    // 见上一用例头注释），overlay 都不吃。
    [255, 255, 255],
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderHeadTailFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const headCanvas = transform.toCanvas(OSU_SLIDER_HEADTAIL.start.x, OSU_SLIDER_HEADTAIL.start.y)
  const tailCanvas = transform.toCanvas(OSU_SLIDER_HEADTAIL.end.x, OSU_SLIDER_HEADTAIL.end.y)
  const headClientX = stageBox.left + headCanvas.x
  const tailClientX = stageBox.left + tailCanvas.x
  const clientY = stageBox.top + headCanvas.y

  await pauseGameplay(page)
  await seekToTrackTime(page, OSU_SLIDER_HEADTAIL.sampleTimeMs)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-slider-headtail-fallback', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedHitDiameter = HIT_NATIVE * factor
  const expectedHitOverlayDiameter = HIT_OVERLAY_NATIVE * factor
  const tolerancePx = Math.max(4, transform.scale * 4)

  // 同上：连击色 [255,255,255] 归一化后是 [235,235,235]（白不是不动点）。头部 body 回落 hitcircle
  // 后仍走 circleStates 渲染、尾部 body 回落 hitcircle 后仍是 `visual.tail`（2026-10-01 D31 起被赋连击色
  // tint）⇒ **两端 body 都吃 tint**；overlay 两端都不吃。
  const comboNorm = normaliseComboColour({ r: 255, g: 255, b: 255 }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const tintedHit = (): [number, number, number] => [
    Math.round((HIT_RGB[0] * comboNorm.r) / 255),
    Math.round((HIT_RGB[1] * comboNorm.g) / 255),
    Math.round((HIT_RGB[2] * comboNorm.b) / 255),
  ]
  const matchColour = (rgb: [number, number, number]) => (p: [number, number, number, number]) =>
    Math.abs(p[0] - rgb[0]) < 10 && Math.abs(p[1] - rgb[1]) < 10 && Math.abs(p[2] - rgb[2]) < 10 && p[3] > 200
  // overlay 从不吃 tint（全文件无 `.overlay.tint=`）⇒ 两端 overlay 都按原始 hitcircleoverlay 色判。
  const isHitOverlayColour = matchColour(HIT_OVERLAY_RGB)
  // body 期望色：头/尾都吃 tint（D31 已修——尾部 `visual.tail` 也在尾分支里被赋连击色 tint，
  // 与头部同为 `LegacyMainCirclePiece` 的 body 语义）。回落后仍是同一个 `visual.tail` sprite，
  // 故回落用例的两端 body 期望色一致。
  const hitBodyExpectedFor = (): [number, number, number] => tintedHit()
  const isHitColourTinted = matchColour(tintedHit())

  const y = Math.round(clientY)

  for (const [label, clientX] of [
    ['头', headClientX] as const,
    ['尾', tailClientX] as const,
  ]) {
    const margin = Math.max(40, expectedHitDiameter)
    const xStart = Math.max(0, Math.round(clientX - margin))
    const xEnd = Math.min(decoded.width - 1, Math.round(clientX + margin))
    const isHitBody = isHitColourTinted
    // 量直径用 **span**（最左到最右），不用最长连续 run：正中叠着连击数字会把 body/overlay 的颜色
    // 从中间切成两段（2026-10-01 云端首跑实测：连续 run 只量到 ~52px，而 body 真实直径 110px）。
    // 判据与容差未动。
    const bodySpan = scanHorizontalSpan(decoded, y, xStart, xEnd, (p) => isHitBody(p) || isHitOverlayColour(p))
    const overlaySpan = scanHorizontalSpan(decoded, y, xStart, xEnd, isHitOverlayColour)
    const expectedBodyRgb = hitBodyExpectedFor()
    expect(bodySpan, `y=${y} ${label}部位置 (${xStart}-${xEnd}) 应扫到 hitcircle(${expectedBodyRgb})/overlay 色的像素，实际一个都没扫到`).not.toBeNull()
    expect(
      overlaySpan,
      `y=${y} ${label}部位置应扫到 hitcircleoverlay 色 ${HIT_OVERLAY_RGB} 的像素，实际一个都没扫到——耦合回落时 overlay 应恒随 hitcircleoverlay 出现，不是缺失`,
    ).not.toBeNull()
    const actualBodyDiameter = bodySpan!.end - bodySpan!.start + 1
    const actualOverlayDiameter = overlaySpan!.end - overlaySpan!.start + 1
    expect(
      Math.abs(actualBodyDiameter - expectedHitDiameter) <= tolerancePx,
      `${label}部真实渲染直径应 ≈ ${expectedHitDiameter.toFixed(1)}px（回落 hitcircle 原生 ${HIT_NATIVE} × factor），实际 ${actualBodyDiameter}px`,
    ).toBe(true)
    expect(
      Math.abs(actualOverlayDiameter - expectedHitOverlayDiameter) <= tolerancePx,
      `${label}部 overlay 真实渲染直径应 ≈ ${expectedHitOverlayDiameter.toFixed(1)}px（回落 hitcircleoverlay 原生 ${HIT_OVERLAY_NATIVE} × factor），实际 ${actualOverlayDiameter}px`,
    ).toBe(true)
  }

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3（本机续作）：票面范围内没做完的 parity 第 7 条（osu 一半）——`sliderb0` 候选优先级
// 与只提供 `sliderb` 时的回落，`legacyNames.ts` 里 `sliderball:['sliderb0','sliderb']` 这一行的
// 候选顺序此前没有 e2e 守护。
// ---------------------------------------------------------------------------------------------

test('osu 滑条球：sliderb0 与 sliderb 同时提供时优先命中 sliderb0（官方 GetTextures 帧序列查找顺序）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const SLIDERB0_NATIVE = 120
  const SLIDERB_NATIVE = 160 // 尺寸也不同，双重区分："用了哪个文件"与"量出来的尺寸对不对"
  const SLIDERB0_RGB: [number, number, number] = [255, 60, 60]
  const SLIDERB_RGB: [number, number, number] = [60, 60, 255]

  const osk = buildOsuSkinOsk(
    {
      'sliderb0.png': buildSolidColorPng(SLIDERB0_NATIVE, SLIDERB0_NATIVE, [...SLIDERB0_RGB, 255]),
      'sliderb.png': buildSolidColorPng(SLIDERB_NATIVE, SLIDERB_NATIVE, [...SLIDERB_RGB, 255]),
    },
    [200, 200, 200],
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const ballCanvas = transform.toCanvas(239, 192)
  const clientX = stageBox.left + ballCanvas.x
  const clientY = stageBox.top + ballCanvas.y

  await pauseGameplay(page)
  await seekToTrackTime(page, 1425)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-sliderb0-priority', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedDiameter = SLIDERB0_NATIVE * factor

  const isSliderb0Colour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - SLIDERB0_RGB[0]) < 10 && Math.abs(p[1] - SLIDERB0_RGB[1]) < 10 && Math.abs(p[2] - SLIDERB0_RGB[2]) < 10 && p[3] > 200
  const isSliderbColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - SLIDERB_RGB[0]) < 10 && Math.abs(p[1] - SLIDERB_RGB[1]) < 10 && Math.abs(p[2] - SLIDERB_RGB[2]) < 10 && p[3] > 200

  const y = Math.round(clientY)
  const margin = Math.max(50, SLIDERB_NATIVE * factor)
  const xStart = Math.max(0, Math.round(clientX - margin))
  const xEnd = Math.min(decoded.width - 1, Math.round(clientX + margin))
  const run0 = scanHorizontalRun(decoded, y, xStart, xEnd, isSliderb0Colour)
  const runB = scanHorizontalSpan(decoded, y, xStart, xEnd, isSliderbColour)

  expect(run0, `y=${y} 滑条球位置应扫到 sliderb0 色 ${SLIDERB0_RGB} 的连续游程，实际没扫到——两个候选同时存在时应优先命中 sliderb0`).not.toBeNull()
  expect(runB, `y=${y} 滑条球位置不应出现 sliderb 色 ${SLIDERB_RGB}，实际扫到 ${JSON.stringify(runB)}——出现说明候选顺序反了，用了 sliderb 而不是 sliderb0`).toBeNull()

  const actualDiameter = run0!.end - run0!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `滑条球真实渲染直径应 ≈ ${expectedDiameter.toFixed(1)}px（sliderb0 原生 ${SLIDERB0_NATIVE} × factor，不是 sliderb 的 ${SLIDERB_NATIVE}），实际 ${actualDiameter}px（游程 ${run0!.start}-${run0!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})

test('osu 滑条球：只提供 sliderb（无 sliderb0）时仍正确回落渲染，不报错、不使用默认皮肤几何', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const SLIDERB_NATIVE = 140
  const SLIDERB_RGB: [number, number, number] = [90, 220, 40]

  const osk = buildOsuSkinOsk({ 'sliderb.png': buildSolidColorPng(SLIDERB_NATIVE, SLIDERB_NATIVE, [...SLIDERB_RGB, 255]) }, [200, 200, 200])
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const ballCanvas = transform.toCanvas(239, 192)
  const clientX = stageBox.left + ballCanvas.x
  const clientY = stageBox.top + ballCanvas.y

  await pauseGameplay(page)
  await seekToTrackTime(page, 1425)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-sliderb-fallback', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedDiameter = SLIDERB_NATIVE * factor

  const isSliderbColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - SLIDERB_RGB[0]) < 10 && Math.abs(p[1] - SLIDERB_RGB[1]) < 10 && Math.abs(p[2] - SLIDERB_RGB[2]) < 10 && p[3] > 200

  // 17b：没人打的滑条在球经过的地方会出 tick miss 圆点（判定层在物件层之上，导入皮肤下也出），圆心行会被圆点截断游程；
  // 球是实心方块，取圆心行下方 0.3 倍直径的一行量宽度，不碰圆点。
  const y = Math.round(clientY + expectedDiameter * 0.3)
  const margin = Math.max(50, expectedDiameter)
  const xStart = Math.max(0, Math.round(clientX - margin))
  const xEnd = Math.min(decoded.width - 1, Math.round(clientX + margin))
  const run = scanHorizontalRun(decoded, y, xStart, xEnd, isSliderbColour)

  expect(run, `y=${y} 滑条球位置应扫到 sliderb 色 ${SLIDERB_RGB} 的连续游程，实际没扫到——只提供 sliderb（无 sliderb0）时应回落到它，不是渲染失败/报错`).not.toBeNull()
  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `滑条球真实渲染直径应 ≈ ${expectedDiameter.toFixed(1)}px（sliderb 原生 ${SLIDERB_NATIVE} × factor），实际 ${actualDiameter}px（游程 ${run!.start}-${run!.end}）`,
  ).toBe(true)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 39d 修复轮 3：上面两条 `sliderb` 用例只覆盖了"默认不吃连击色"这条**负路径**（皮肤未声明
// `AllowSliderBallTint` ⇒ `visual.ball.tint = 0xffffff`，`OsuPlayfieldRenderer.ts:217-218`）。
// 只测负路径的话，把整行 `allowSliderBallTint ? … : 0xffffff` 换成常量 `0xffffff` 的变异**不会**
// 被任何用例抓到——需要一条声明了 `AllowSliderBallTint: 1` 的**正路径**用例，守护"声明为真时球
// 确实吃连击色"。（此空白此前登记在 `.tmp/39d-fix-r3.md` 的"本轮未做"一节，本轮按 leader 裁定补上。）
//
// 正路径断言设计：用纯白贴图 sliderb.png（tint 是乘性滤镜 `finalRGB = texRGB*tintRGB/255`，
// 白色贴图 ⇒ 结果恒等于 tint 本身，没有被测的尺寸/裁切公式之外的未知量）；连击色取纯红
// `Combo1: 255,0,0`，经 `normaliseComboColour`（`ComposedSkin.ts:136` 无条件对最终连击色应用，
// 与是否声明 `AllowSliderBallTint` 无关）后仍是红色主导（HSPA 只做感知亮度插值，红仍是最大通道），
// 断言时用"主导通道领先"代替绝对色值——不确定归一化的精确输出值就不要假装知道它。
// 采样点：滑条球本体中心（`ballPositionForRender` 的位置，`OsuPlayfieldRenderer.ts:306-307`），
// 球 alpha 恒为 1（`updateSliderVisual` 只对 `visual.follow` 设 alpha，从不设 `visual.ball.alpha`，
// 见 `:315` 与全文件 grep），所以球像素完全遮住其下一切——没有跟随圈 0.4 的合成问题（且球排在
// 跟随圈之下、跟随圈是半透明白细环，即便扫到边缘也只会轻微抬亮，不改变红色主导）。
// ---------------------------------------------------------------------------------------------

test('osu 滑条球：皮肤声明 AllowSliderBallTint:1 时球吃连击色（正路径，守护负路径之外的变异）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const BALL_NATIVE = 120
  const COMBO_RED: [number, number, number] = [255, 0, 0]

  // 纯白贴图——tint 乘性滤镜下结果恰等于 tint 本身。
  const osk = buildOsuSkinOsk(
    { 'sliderb0.png': buildSolidColorPng(BALL_NATIVE, BALL_NATIVE, [255, 255, 255, 255]) },
    COMBO_RED,
    { AllowSliderBallTint: 1 },
  )
  await importSkinViaSettings(page, osk)
  await importOszAndStart(page, buildOsuSliderFixtureOsz())

  const stageBox = await stageBoxAndClient(page)
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const ballCanvas = transform.toCanvas(239, 192) // 与上面两条 sliderb 用例同一采样点（1425ms 时的球位置）
  const clientX = stageBox.left + ballCanvas.x
  const clientY = stageBox.top + ballCanvas.y

  await pauseGameplay(page)
  await seekToTrackTime(page, 1425)
  await waitForNextRenderFrame(page)
  const png = await page.screenshot()
  writeVisualPng('osu-sliderb-allow-tint', png)
  const decoded = decodePng(png)

  const radius = csToRadius(4)
  const factor = (radius / OBJECT_RADIUS) * transform.scale
  const expectedDiameter = BALL_NATIVE * factor

  // ⚠️ 2026-10-01 云端首跑修正：判据必须**贴近球的实际渲染色**（纯 255,0,0），不能只要求"红主导"。
  // 滑条**主体描边**也被连击色染色（`OsuPlayfieldRenderer.ts:247,254`，alpha 0.85 叠在深色轨道上 ⇒
  // 实测 218,1,2），而纯白贴图 × 纯红 tint 的**球**是饱和的 255,0,0。原判据 `r>g+80 && r>b+80` 对
  // 两者都成立，扫描于是把整条主体一起量进去（实测 168px = 主体跨度，非球直径 102.6px）。这里改用
  // 与球色（贴图白 × 归一化纯红 tint = 255,0,0）的容差匹配，主体描边（R=218, 差 37）被排除。
  // 归一化纯红仍是 [255,0,0]（`normaliseComboColour` 实测，HSPA 对纯红是定点），故期望色就取纯红。
  const ballRgb = normaliseComboColour({ r: COMBO_RED[0], g: COMBO_RED[1], b: COMBO_RED[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  const isBallColour = (p: [number, number, number, number]) =>
    Math.abs(p[0] - ballRgb.r) < 15 && Math.abs(p[1] - ballRgb.g) < 15 && Math.abs(p[2] - ballRgb.b) < 15 && p[3] > 200

  const y = Math.round(clientY)
  const margin = Math.max(50, expectedDiameter)
  const xStart = Math.max(0, Math.round(clientX - margin))
  const xEnd = Math.min(decoded.width - 1, Math.round(clientX + margin))
  const run = scanHorizontalRun(decoded, y, xStart, xEnd, isBallColour)

  expect(
    run,
    `y=${y} 滑条球位置应扫到球色 ${[ballRgb.r, ballRgb.g, ballRgb.b]}（白贴图 × 归一化纯红连击色 tint）的连续游程，实际没扫到——说明 AllowSliderBallTint:1 时球没有吃连击色（仍走了白色分支）`,
  ).not.toBeNull()
  const actualDiameter = run!.end - run!.start + 1
  const tolerancePx = Math.max(4, transform.scale * 4)
  expect(
    Math.abs(actualDiameter - expectedDiameter) <= tolerancePx,
    `声明 AllowSliderBallTint 不改变球尺寸：应 ≈ ${expectedDiameter.toFixed(1)}px（sliderb0 原生 ${BALL_NATIVE} × factor），实际 ${actualDiameter}px`,
  ).toBe(true)

  expect(errors).toEqual([])
})
