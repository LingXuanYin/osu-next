// 36c：游玩背景与故事板画进同一个 Pixi 帧缓冲（方案 (b)）——见
// `.scratch/rebuild/issues/36c-additive-blend-over-transparent-canvas.md`「裁定（审 1b 后）」第 5 条，
// 与 `.scratch/rebuild/lane-reports-2026-10-01/36c-evidence/phase1b-design.md` §5。
//
// 编号沿用 1b §5「阶段二用例」的 11 条（第 1 条「19e 去隐藏后斜率回到 1」在 `19e-hit-lighting.spec.ts` 里）：
//   2 加法精灵叠背景（1b §4.1 的预测：HEAD 上红）    3 普通混合叠背景（对照）
//   4 dim 同乘（对照）                                5 Overlay 在 playfield 前（对照）
//   6 context alpha 与角落像素                        7 模糊 σ 对离线参照
//   8 模糊缓存                                        9 翻转原点 / alpha 取模 / 层遮罩
//  10 资源释放                                       11 加载期背景可见
// 12 mania 重开后布局尺寸（2b 回归里翻出的 `ManiaPlayfieldRenderer` 既有缺陷，见该用例注释）
// 另有一条「兜底渐变像素」（回归 14 个文件里 `getPixel(5,5)` 背景参照的前提）。
//
// 数值约定：默认 DimLevel 0.7 ⇒ `Gray(1-0.7)` = 0.3；Pixi tint 是 8 位量化，77/255 = 0.302。容差按 8 位取整与两条路径
// 的量化差给（每处写明）。所有像素读 `page.screenshot()`。

import { test, expect, type Page } from '@playwright/test'
import { buildPng } from './helpers/pngTools'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { waitForSkipOverlayClear, type SkipReading } from './helpers/skipIntroFixtures'
import { buildManiaFixtureOsz, buildManiaSkinOsk, KEY_TEXTURE_COLOUR } from './helpers/skin39c-mania'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { importSkinViaSettings } from './helpers/skinImport'
import {
  backdropState,
  buildFixtureOsz,
  effectiveSigma,
  expectNear,
  gaussianRow,
  grayPng,
  installSlowTrackDecode,
  officialBlurRow,
  parkPointerOffLoaderColumn,
  probeRgb,
  quitViaPauseMenu,
  resourceCounts,
  rmsAndMax,
  sbToPage,
  setBackdropVisual,
  setSlowDecodeMs,
  shotRegion,
  stageBox,
  startFixture,
  storyboardState,
  waitBackdropSettled,
  waitTrackTime,
} from './helpers/framebuffer36c'
import { fallbackGradientGeometry, FALLBACK_INNER_RGB, FALLBACK_OUTER_RGB } from '../src/engine/backdrop/layout.ts'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

// 50h：本文件逐像素对照背景管线（cover 铺图、兜底渐变、模糊剖面），参照里没有视差；游玩中背景栈视差把背景缩放 1.002、随光标平移约 1 px
// （`OsuScreenStack.cs:66-67`、`Player.cs:69`），阶跃边缘与渐变采样点都会挪。开机即关菜单视差：背景根节点的变换是单位阵（理由见 `parallaxOffAtBoot`）。
test.use({ storageState: parallaxOffAtBoot })

/** 默认 dim 0.7 之后的乘数（tint 0x4d = 77）。 */
const G = 77 / 255
/** 过渡屏上背景的颜色乘数：`PlayerLoader.cs:132` `OsuColour.Gray(0.8f)`（值写在官方源码里，这里独立写一份，不 import 产品常量）。 */
const LOADER_BACKGROUND_BRIGHTNESS = 0.8

const whitePng = grayPng(255)

// ---------------------------------------------------------------------------
// 用例 2：加法精灵叠在背景图上（1b §4.1 的预测在 HEAD 上必须红）
// ---------------------------------------------------------------------------
test('用例 2：Foreground 层的加法精灵叠在背景图上，像素 = dim 后的背景 + 精灵 × 0.5（官方 `bg + ΔC`）', async ({ page }) => {
  const osz = buildFixtureOsz({
    title: '36c additive over background',
    background: grayPng(100),
    files: { 'w.png': whitePng },
    events: `Sprite,Foreground,Centre,"w.png",30,100
 F,0,0,100000,0.5,0.5
 P,0,0,100000,A
 S,0,0,100000,6`,
  })
  await startFixture(page, osz, 'fixture-36c-additive.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  const at = sbToPage(stage, 30, 100)
  const [r, g, b] = await probeRgb(page, at.x, at.y)
  // 官方：背景整体乘 Gray(0.3)（100 → 30.2）；故事板容器同样乘 0.3，加法精灵 255×0.302×α0.5 = 38.5 直接加在背景上：68.7。
  // 隔离组路径（HEAD 的 `filter: brightness()` 容器）：组内加法得 127.5、brightness(0.3) → 38.5、alpha 0.5，
  // 再 source-over 到暗背景 30.2 上：38.5 + 0.5 × 30.2 = 53.6。两者相差 15，容差 3 区分得开。
  const expected = 100 * G + 255 * G * 0.5
  expectNear(r, expected, 3, 'R')
  expectNear(g, expected, 3, 'G')
  expectNear(b, expected, 3, 'B')
})

// ---------------------------------------------------------------------------
// 用例 3：普通混合 α<1 叠背景（对照：HEAD 上应绿，改后仍绿）
// ---------------------------------------------------------------------------
test('用例 3（对照）：Foreground 层 α0.5 的普通混合精灵叠在背景图上，像素 = 0.5 × 精灵 + 0.5 × 背景（均已乘 dim）', async ({ page }) => {
  const osz = buildFixtureOsz({
    title: '36c normal blend over background',
    background: grayPng(100),
    files: { 'w.png': grayPng(200) },
    events: `Sprite,Foreground,Centre,"w.png",30,100
 F,0,0,100000,0.5,0.5
 S,0,0,100000,6`,
  })
  await startFixture(page, osz, 'fixture-36c-normal.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  const at = sbToPage(stage, 30, 100)
  const [r, g, b] = await probeRgb(page, at.x, at.y)
  const expected = 0.5 * 200 * G + 0.5 * 100 * G
  expectNear(r, expected, 3, 'R')
  expectNear(g, expected, 3, 'G')
  expectNear(b, expected, 3, 'B')
})

// ---------------------------------------------------------------------------
// 用例 4：dim 对背景、Foreground、Overlay 同乘（对照）
// ---------------------------------------------------------------------------
test('用例 4（对照）：dim 0.7 把背景、Foreground 红精灵、Overlay 青精灵都乘 0.3', async ({ page }) => {
  const red = buildPng(8, 8, () => [255, 0, 0, 255])
  const cyan = buildPng(8, 8, () => [0, 255, 255, 255])
  const osz = buildFixtureOsz({
    title: '36c dim multiplies everything',
    background: grayPng(100),
    files: { 'red.png': red, 'cyan.png': cyan },
    events: `Sprite,Foreground,Centre,"red.png",30,100
 F,0,0,100000,1,1
 S,0,0,100000,6
Sprite,Overlay,Centre,"cyan.png",30,200
 F,0,0,100000,1,1
 S,0,0,100000,6`,
  })
  await startFixture(page, osz, 'fixture-36c-dim.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  const bg = await probeRgb(page, stage.x + 6 + 4, stage.y + 300)
  const fg = sbToPage(stage, 30, 100)
  const ov = sbToPage(stage, 30, 200)
  const redPx = await probeRgb(page, fg.x, fg.y)
  const cyanPx = await probeRgb(page, ov.x, ov.y)
  for (const c of bg) expectNear(c, 100 * G, 3, '背景')
  expectNear(redPx[0], 255 * G, 3, 'Foreground R')
  expectNear(redPx[1], 0, 3, 'Foreground G')
  expectNear(redPx[2], 0, 3, 'Foreground B')
  expectNear(cyanPx[0], 0, 3, 'Overlay R')
  expectNear(cyanPx[1], 255 * G, 3, 'Overlay G（此前若因 z-index 逃过 dim 会读到 255）')
  expectNear(cyanPx[2], 255 * G, 3, 'Overlay B')
})

// ---------------------------------------------------------------------------
// 用例 5：Overlay 层画在 playfield 前面（对照）
//
// 225：原先只有一个 1500 ms 的命中圈，用例读数的时刻（`waitTrackTime(1300)` 之后再加一次截图往返 300–530 ms）正好落在它 miss 的前后：
// 圈约 1700 ms 就消失，本局随即 `HasCompleted`，官方 `BreakTracker.IsBreakTime` 为真，`UserDimContainer` 的间奏减弱（`UserDimContainer.cs:22`、`:56-58`）把 dim 从 0.7
// 在 800 ms 里放到 0.4（青色读到 255 × 0.6 = 153，不是 255 × 0.3 = 77），圈也已不在，用例既不稳也没在比「谁在前面」。
// 改成一个 1500–599000 ms 的转盘（占住 playfield、本局在读数期间不会完成）加一个 600000 ms 的命中圈（同 `DEFAULT_CIRCLES` 的做法），读数时刻取 2500 ms 之后。
// 转盘在画面中心，Overlay 精灵若画在它后面，R 通道会读到转盘的颜色（无精灵的对照读数 R = 55），在前面则 R = 0、G = B = 255 × 0.302。
// ---------------------------------------------------------------------------
test('用例 5（对照）：Overlay 精灵压在 playfield 的转盘之上（读到 dim 后的青色，不是转盘的颜色）', async ({ page }) => {
  const cyan = buildPng(8, 8, () => [0, 255, 255, 255])
  const osz = buildFixtureOsz({
    title: '36c overlay in front of playfield',
    background: grayPng(100),
    files: { 'cyan.png': cyan },
    hitObjects: ['256,192,1500,12,0,599000,0:0:0:0:', '256,192,600000,5,0,0:0:0:0:'],
    events: `Sprite,Overlay,Centre,"cyan.png",320,240
 F,0,0,100000,1,1
 S,0,0,100000,25`,
  })
  await startFixture(page, osz, 'fixture-36c-overlay.osz')
  await waitTrackTime(page, 2500)
  const stage = await stageBox(page)
  const c = sbToPage(stage, 320, 240)
  const [r, g, b] = await probeRgb(page, c.x, c.y)
  expectNear(r, 0, 12, 'R（转盘若盖在精灵上面这里会明显大于 0）')
  expectNear(g, 255 * G, 8, 'G')
  expectNear(b, 255 * G, 8, 'B')
})

// ---------------------------------------------------------------------------
// 用例 6：画布不透明（context alpha:false）且空白处就是背景
// ---------------------------------------------------------------------------
test('用例 6：游玩画布的 WebGL context 是 alpha:false，空白处的像素 = 暗背景（不是透出 DOM）', async ({ page }) => {
  const osz = buildFixtureOsz({ title: '36c opaque canvas', background: grayPng(100) })
  await startFixture(page, osz, 'fixture-36c-opaque.osz')
  await waitTrackTime(page, 1500)
  const attrs = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="playfield-stage"] canvas') as HTMLCanvasElement | null
    if (!canvas) return null
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null
    return gl ? { alpha: gl.getContextAttributes()?.alpha ?? null } : { alpha: 'no-context' as const }
  })
  expect(attrs, '应能找到游玩 canvas 与它的 WebGL context').not.toBeNull()
  expect(attrs?.alpha, 'context 属性 alpha 必须为 false（`backgroundAlpha: 0` 会让它是 true）').toBe(false)
  const stage = await stageBox(page)
  const corner = await probeRgb(page, stage.x + 10, stage.y + 300)
  for (const c of corner) expectNear(c, 100 * G, 3, '画布空白处')
})

// ---------------------------------------------------------------------------
// 兜底渐变：与 CSS `radial-gradient(circle at 50% 40%, gray-800, gray-950)` 同一几何与端点
// ---------------------------------------------------------------------------
test('兜底渐变：没有背景图时，画面上各点的像素等于「圆心 (50%,40%)、最远角半径」的两端点渐变（dim 设为 0 以免压暗）', async ({ page }) => {
  const osz = buildFixtureOsz({ title: '36c fallback gradient' })
  await startFixture(page, osz, 'fixture-36c-gradient.osz')
  await waitTrackTime(page, 1500)
  if (await backdropState(page)) {
    await setBackdropVisual(page, { dim: 0, blurSigma: 0 })
    await waitBackdropSettled(page, { dim: 0, blurSigma: 0 })
  } else {
    // HEAD 对照路径（DOM 背景层没有钩子）：把压暗层的不透明度压到 0。接线之后走上面的钩子。
    await page.addStyleTag({ content: '[data-testid="gameplay-background-dim"] { opacity: 0 !important; transition: none !important; }' })
    await page.waitForTimeout(200)
  }
  const stage = await stageBox(page)
  const geo = fallbackGradientGeometry(stage.width, stage.height)
  // 避开 HUD（左上血条与分数、右上准确率、左下连击 `0x`、下中进度 `1 / 2`）：这些点都落在空白处。
  const points: Array<[number, number]> = [
    [0.04, 0.35],
    [0.04, 0.55],
    [0.04, 0.78],
    [0.2, 0.82],
    [0.5, 0.85],
    [0.96, 0.55],
    [0.96, 0.8],
    [0.8, 0.85],
  ]
  const lines: string[] = []
  for (const [fx, fy] of points) {
    const px = fx * stage.width
    const py = fy * stage.height
    const t = Math.min(1, Math.hypot(px - geo.cx, py - geo.cy) / geo.radius)
    const expected = [0, 1, 2].map((i) => FALLBACK_INNER_RGB[i] + (FALLBACK_OUTER_RGB[i] - FALLBACK_INNER_RGB[i]) * t)
    const got = await probeRgb(page, stage.x + px, stage.y + py, 6)
    lines.push(`(${fx},${fy}) t=${t.toFixed(3)} 期望 ${expected.map((v) => v.toFixed(1)).join(',')} 实测 ${got.map((v) => v.toFixed(1)).join(',')}`)
    for (let i = 0; i < 3; i++) expectNear(got[i], expected[i], 3, `渐变 (${fx},${fy}) 通道 ${i}`)
  }
  test.info().annotations.push({ type: 'gradient-samples', description: lines.join(' | ') })
})

// ---------------------------------------------------------------------------
// 用例 7：模糊 σ 对离线参照（3 个 σ × DPR 1 / 2）
// ---------------------------------------------------------------------------
// 背景是一张 1280×720 的竖直阶跃图（左黑右白），dim 设 0，σ 用写入型钩子设。读舞台中线上的一行（边缘 ±120 CSS px），
// 与官方管线的 1D 仿真（`officialBlurRow`，核用产品代码的 `planBlur`）比 RMS / 最大偏差，并估计有效 σ。
// 判据校准：先量 σ=0（只有双线性放大与取整）当仪器基线，再给 σ>0 设界。HEAD 上没有 `__owSetBackdropVisual`，直接红。
for (const dpr of [1, 2]) {
  test.describe(`用例 7：模糊 σ（DPR ${dpr}）`, () => {
    test.use({ deviceScaleFactor: dpr })
    const stepPng = buildPng(1280, 720, (x) => (x < 640 ? [0, 0, 0, 255] : [255, 255, 255, 255]))

    test('σ = 0 / 5 / 15 / 25：舞台中线上的阶跃剖面 = 官方管线仿真（RMS ≤ 3.5、最大 ≤ 12，σ=0 作仪器基线）', async ({ page }) => {
      test.setTimeout(120000)
      const osz = buildFixtureOsz({ title: `36c blur dpr${dpr}`, background: stepPng, hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
      await startFixture(page, osz, `fixture-36c-blur-dpr${dpr}.osz`)
      await waitTrackTime(page, 1500)
      const stage = await stageBox(page)
      const N = Math.round(stage.width * dpr)
      // 模糊的输入 = 背景图被 cover 铺到舞台后、在屏幕物理像素上的样子：1280 个纹素的阶跃经精灵缩放（双线性）采样。
      // 舞台恰为 1280×720 且 DPR 1 时这是一一对应（阶跃保持锐利）；DPR 2 时每个纹素占 2 个物理像素，阶跃边缘有一圈双线性斜坡。
      // 把这一步放进参照，σ=0 那一档才是干净的仪器基线（不把图的放大误差记成模糊的误差）。
      const texW = 1280
      const texH = 720
      const fitScale = Math.max(stage.width / texW, stage.height / texH)
      const ideal = new Float64Array(N)
      for (let x = 0; x < N; x++) {
        const f = ((x + 0.5) / dpr - stage.width / 2) / fitScale + texW / 2 - 0.5
        const i0 = Math.floor(f)
        const t = f - i0
        const a = Math.min(texW - 1, Math.max(0, i0)) < texW / 2 ? 0 : 255
        const b = Math.min(texW - 1, Math.max(0, i0 + 1)) < texW / 2 ? 0 : 255
        ideal[x] = a * (1 - t) + b * t
      }
      const halfCss = 120
      const lo = Math.round((N / 2 / dpr - halfCss) * dpr)
      const hi = Math.round((N / 2 / dpr + halfCss) * dpr)
      const lines: string[] = []
      for (const sigma of [0, 5, 15, 25]) {
        await setBackdropVisual(page, { dim: 0, blurSigma: sigma })
        await waitBackdropSettled(page, { dim: 0, blurSigma: sigma })
        await waitForNextRenderFrame(page)
        await waitForNextRenderFrame(page)
        // 一行：取舞台 60% 高度处 4 个 CSS 像素高的带（避开 HUD 与空白处），逐列平均。
        const png = await shotRegion(page, { x: stage.x + stage.width / 2 - halfCss, y: stage.y + stage.height * 0.6, width: halfCss * 2, height: 4 })
        const measured = new Float64Array(png.width)
        for (let x = 0; x < png.width; x++) {
          let v = 0
          for (let y = 0; y < png.height; y++) v += png.getPixel(x, y)[0]
          measured[x] = v / png.height
        }
        expect(png.width, '截图宽度 = 物理像素数').toBe(hi - lo)
        const reference = officialBlurRow(ideal, sigma).slice(lo, hi)
        const cssModel = gaussianRow(ideal, sigma).slice(lo, hi)
        const { rms, max } = rmsAndMax(measured, reference)
        const vsCss = rmsAndMax(measured, cssModel)
        const effMeasured = effectiveSigma(measured)
        const effReference = effectiveSigma(reference)
        lines.push(`σ=${sigma}：对官方仿真 RMS ${rms.toFixed(2)} 最大 ${max.toFixed(1)}；有效 σ 实测 ${effMeasured.toFixed(2)} 参照 ${effReference.toFixed(2)}；（对理想高斯名义 σ：RMS ${vsCss.rms.toFixed(2)}）`)
        // 失败时把现场写进信息里（容差不动）：播放状态、暂停菜单、背景状态、读到的这一行的头尾，并附整屏截图。
        let scene = ''
        if (rms > 3.5 || max > 12) {
          const dom = await page.evaluate(() => ({
            playState: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
            pauseMenu: document.querySelectorAll('[data-testid="pause-menu"]').length,
            focus: document.hasFocus(),
          }))
          const b = await backdropState(page)
          scene = `；现场 ${JSON.stringify({ ...dom, backdrop: b && { mode: b.mode, dim: b.dim, tint: b.tint, blurSigma: b.blurSigma, cacheActive: b.cacheActive, redrawCount: b.redrawCount }, head: [measured[0], measured[1], measured[measured.length - 1]] })}`
          await test.info().attach(`blur-dpr${dpr}-sigma${sigma}-frame`, { body: await page.screenshot(), contentType: 'image/png' })
        }
        expect(rms, `σ=${sigma} 对官方仿真 RMS${scene}`).toBeLessThanOrEqual(3.5)
        expect(max, `σ=${sigma} 对官方仿真 最大偏差${scene}`).toBeLessThanOrEqual(12)
        if (sigma > 0) expectNear(effMeasured, effReference, Math.max(0.6, effReference * 0.04), `σ=${sigma} 有效 σ`)
      }
      test.info().annotations.push({ type: `blur-dpr${dpr}`, description: lines.join(' | ') })
    })
  })
}

// ---------------------------------------------------------------------------
// 用例 8：模糊缓存——稳态不重画，σ 变了才重画；dim 的变化不触发重画；产品自己的 800 ms 过渡每帧重画
// ---------------------------------------------------------------------------
test('用例 8a：模糊缓存的重绘计数——σ 稳态不变，dim 单独变化不重画，σ 变化恰好重画一次（钩子写入是瞬时的）', async ({ page }) => {
  const osz = buildFixtureOsz({ title: '36c blur cache', background: grayPng(120), hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
  await startFixture(page, osz, 'fixture-36c-blurcache.osz')
  await waitTrackTime(page, 1500)
  await setBackdropVisual(page, { dim: 0.3, blurSigma: 25 })
  await waitBackdropSettled(page, { dim: 0.3, blurSigma: 25 })
  await waitForNextRenderFrame(page)
  const settled = await backdropState(page)
  expect(settled, '缺少 __owBackdropState 钩子').not.toBeNull()
  expect(settled?.cacheActive, 'σ=25：缓存 RT 在显示').toBe(true)
  expect(settled?.plan?.scale, '官方降采样比例 0.4').toBeCloseTo(0.4, 6)
  const base = settled!.redrawCount
  // 稳态：约 60 个渲染帧，计数不变。
  for (let i = 0; i < 30; i++) await waitForNextRenderFrame(page)
  expect((await backdropState(page))!.redrawCount, '稳态下重绘计数不得变化').toBe(base)

  // dim 单独变化：tint 变、缓存不重画（缓存里只有背景，dim 是对根容器的颜色相乘）。
  await setBackdropVisual(page, { dim: 0.8, blurSigma: 25 })
  await waitBackdropSettled(page, { dim: 0.8, blurSigma: 25 })
  for (let i = 0; i < 5; i++) await waitForNextRenderFrame(page)
  const afterDim = await backdropState(page)
  expect(afterDim!.tint, 'dim 0.8 → tint 0x333333').toBe(0x333333)
  expect(afterDim!.redrawCount, 'dim 变化不得重画缓存').toBe(base)

  // σ 变化：恰好重画一次（瞬时写入，一帧里 σ 就到位）。
  await setBackdropVisual(page, { dim: 0.8, blurSigma: 5 })
  await waitBackdropSettled(page, { dim: 0.8, blurSigma: 5 })
  for (let i = 0; i < 5; i++) await waitForNextRenderFrame(page)
  const afterSigma = await backdropState(page)
  expect(afterSigma!.redrawCount, 'σ 25 → 5：重画一次').toBe(base + 1)
  for (let i = 0; i < 30; i++) await waitForNextRenderFrame(page)
  expect((await backdropState(page))!.redrawCount, 'σ 到位后重绘停止').toBe(base + 1)
  test.info().annotations.push({ type: 'redraw-counts', description: `σ=25 稳态 ${base}；dim 变化后 ${afterDim!.redrawCount}；σ→5 后 ${afterSigma!.redrawCount}` })
})

/** 导入并开始，但在点「开始」之前把主音轨解码延迟打开（只拖这一局）。`installSlowTrackDecode` 要在调用前装好。 */
async function startFixtureWithDelay(page: Page, osz: Buffer, name: string, delayMs: number): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await setSlowDecodeMs(page, delayMs)
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
}

test('用例 8b：产品自己的相位过渡（加载 σ 15 → 起播 σ 0，800 ms OutQuint）——加载稳态不重画，过渡每帧重画，到位后停', async ({ page }) => {
  test.setTimeout(120000)
  await installSlowTrackDecode(page)
  const osz = buildFixtureOsz({ title: '36c blur transition', background: grayPng(120), hitObjects: ['256,192,600000,5,0,0:0:0:0:'] })
  await startFixtureWithDelay(page, osz, 'fixture-36c-blurtransition.osz', 2500)
  // 页内逐帧采样：从加载期开始，到 `playing` 之后 1500 ms 结束。
  const samples = await page.evaluate(
    () =>
      new Promise<Array<{ t: number; play: string | null; sigma: number | null; planTexels: number | null; redraw: number | null; cache: boolean | null }>>((resolve) => {
        const out: Array<{ t: number; play: string | null; sigma: number | null; planTexels: number | null; redraw: number | null; cache: boolean | null }> = []
        const w = window as unknown as { __owBackdropState?: () => { blurSigma: number; redrawCount: number; cacheActive: boolean; plan: { sigmaTexels: number } | null } }
        const t0 = performance.now()
        let playingSince = -1
        const tick = (): void => {
          const now = performance.now()
          const st = w.__owBackdropState?.() ?? null
          const play = document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null
          out.push({ t: Math.round(now - t0), play, sigma: st ? st.blurSigma : null, planTexels: st?.plan ? st.plan.sigmaTexels : null, redraw: st ? st.redrawCount : null, cache: st ? st.cacheActive : null })
          if (play === 'playing' && playingSince < 0) playingSince = now
          if ((playingSince >= 0 && now - playingSince > 1500) || now - t0 > 15000) resolve(out)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
  // 钩子在 Pixi 与场景创建之后才挂上（点「开始」到那一刻之间还没有）；HEAD 上根本没有这个钩子，一帧都采不到。
  expect(samples.some((s) => s.sigma !== null), '缺少 __owBackdropState 钩子').toBe(true)
  const loading = samples.filter((s) => s.play === 'loading' && s.sigma !== null && Math.abs(s.sigma - 15) < 1e-6)
  // 过渡帧 = 起播之后 σ 还在 (0, 15) 里、且官方核半径 > 0（`planBlur` 非 null）的帧：σ 很小时官方 `blurKernelSize` 为 0，不做模糊趟，
  // 也就没有重画（尾巴上那几帧 σ > 0 但计划为空，是官方的行为，不是漏画）。
  const transition = samples.filter((s) => s.play === 'playing' && s.sigma! > 1e-6 && s.sigma! < 15 - 1e-6 && s.planTexels !== null)
  const settled = samples.filter((s) => s.play === 'playing' && Math.abs(s.sigma!) < 1e-6)
  test.info().annotations.push({
    type: 'phase-transition',
    description: `加载期 σ=15 帧数 ${loading.length}（重绘 ${[...new Set(loading.map((s) => s.redraw))].join(',')}）；过渡帧 ${transition.length}（重绘 ${transition.map((s) => s.redraw).join(',')}）；到位帧 ${settled.length}（重绘 ${[...new Set(settled.map((s) => s.redraw))].join(',')}，缓存显示 ${[...new Set(settled.map((s) => s.cache))].join(',')}）`,
  })
  {
    // 诊断（241）：过渡期每个新重画一行（距起播 ms、σ、核半径、重画计数），外加 rAF 样本间隔的最大值与起播后的帧间隔分布，失败时据此分辨「渲染帧稀」与「过渡被跳」。
    const playAt = samples.find((s) => s.play === 'playing')?.t ?? 0
    const rows: string[] = []
    let lastRedraw: number | null = null
    for (const s of samples) {
      if (s.play !== 'playing' || s.redraw === lastRedraw) continue
      lastRedraw = s.redraw
      rows.push(`${s.t - playAt}ms σ${s.sigma === null ? '?' : s.sigma.toFixed(2)} τ${s.planTexels === null ? '-' : s.planTexels.toFixed(2)} #${s.redraw}`)
    }
    const afterPlay = samples.filter((s) => s.play === 'playing')
    const gaps = afterPlay.slice(1).map((s, i) => s.t - afterPlay[i]!.t)
    test.info().annotations.push({ type: 'phase-transition-frames', description: `rAF 间隔最大 ${Math.max(0, ...gaps)} ms（起播后 ${afterPlay.length} 个样本）；重画：${rows.slice(0, 40).join(' | ')}` })
  }
  expect(loading.length, '加载期（σ=15）至少 15 帧').toBeGreaterThanOrEqual(15)
  const loadingTail = loading.slice(-12).map((s) => s.redraw)
  expect(new Set(loadingTail).size, '加载期稳态（σ=15 不变）：重绘计数不变').toBe(1)
  expect(loading[loading.length - 1].cache, '加载期缓存在显示').toBe(true)
  const distinctSigma = new Set(transition.map((s) => s.planTexels)).size
  const distinctRedraw = new Set(transition.map((s) => s.redraw)).size
  // 241：原来的「过渡期至少 6 个不同的 σ 档」数的是机器在那 400 ms（核半径 > 0 的那一段）里渲出了几帧，不是产品的性质：起播后头 450 ms 里有两个长帧
  // （首帧 `Gameplay` 游戏循环 100–140 ms 的脚本，加一帧 220–260 ms 没有脚本归因的帧；本机 123 / 119 ms，远端 150–260 ms），远端 10/10 只剩 4 帧可数。
  // 产品的性质有两条，都与帧率无关，换成直接量它们：
  //  ① σ 的时钟走的是 800 ms OutQuint：每个样本的活 σ（`getState(now)` 按当下时刻取值）反推出的「起点」`t − 800·(1 − (σ/15)^(1/5))` 彼此一致（±10 ms；远端 ×10 实测最大偏离 0.8 ms）；
  //     过渡被一步跳完、提前到位或拖长，反推的起点就散开；样本数至少 4 个（一步跳到 0 时没有过渡样本）；
  //  ② 每个渲出来的帧都重画：相邻两个过渡样本，后一个的 σ ≥ 1（核半径肯定 > 0）时，重画计数必须涨（样本在游戏循环之前读，计数滞后一帧，两帧之间涨不涨与帧间隔无关）。
  const curve = samples.filter((s) => s.play === 'playing' && s.sigma !== null && s.sigma > 0.01 && s.sigma < 15 - 0.01)
  expect(curve.length, '起播后 σ 从 15 逐步下降：过渡样本至少 4 个（一步跳到 0 时一个都没有）').toBeGreaterThanOrEqual(4)
  const starts = curve.map((s) => s.t - 800 * (1 - (s.sigma! / 15) ** 0.2))
  const medianStart = [...starts].sort((a, b) => a - b)[Math.floor(starts.length / 2)]!
  const spread = Math.max(...starts.map((x) => Math.abs(x - medianStart)))
  expect(spread, `σ 的时钟是 800 ms OutQuint：各样本反推的起点偏离中位数（${medianStart.toFixed(0)} ms）不超过 10 ms（实测各样本 ${starts.map((x) => (x - medianStart).toFixed(0)).join(' / ')}）`).toBeLessThanOrEqual(10)
  const notRedrawn: string[] = []
  let framePairs = 0
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!
    const b = samples[i]!
    if (!curve.includes(a) || !curve.includes(b) || b.sigma! < 1) continue
    framePairs++
    if (b.redraw! <= a.redraw!) notRedrawn.push(`${b.t} ms σ${b.sigma!.toFixed(2)} 重画 ${a.redraw}→${b.redraw}`)
  }
  test.info().annotations.push({ type: 'phase-transition-clock', description: `过渡样本 ${curve.length} 个，起点中位数 ${medianStart.toFixed(0)} ms，最大偏离 ${spread.toFixed(1)} ms；σ ≥ 1 的相邻样本对 ${framePairs} 对` })
  expect(notRedrawn, '过渡期里每个渲出来的帧（σ ≥ 1）都重画缓存：没有哪一对相邻样本的重画计数不涨').toEqual([])
  expect(distinctRedraw, '过渡期每出现一个新的 σ 就重画一次缓存').toBe(distinctSigma)
  expect(settled.length, '过渡结束后至少 10 帧').toBeGreaterThanOrEqual(10)
  expect(new Set(settled.map((s) => s.redraw)).size, 'σ 到位（0）后重绘停止').toBe(1)
  expect(settled[settled.length - 1].cache, 'σ=0：缓存不显示，直接画原图').toBe(false)
})

// ---------------------------------------------------------------------------
// 用例 9：翻转原点（D188）、alpha 取模（D186）、层遮罩（D187）
// ---------------------------------------------------------------------------
test('用例 9a（D188 AdjustOrigin）：左上原点的精灵水平翻转后仍落在原来的矩形里，左右镜像', async ({ page }) => {
  // 8×8 的双色精灵：左半红、右半绿；原点 TopLeft、位置 (400,100)、放大到 40×40 故事板像素；FlipH。
  // 官方：`AdjustOrigin` 把 TopLeft 换成 TopRight，翻转后矩形仍是 x∈[400,440]，但左右对调：左半绿、右半红。
  const twoTone = buildPng(8, 8, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 255, 0, 255]))
  const osz = buildFixtureOsz({
    title: '36c flip origin',
    background: grayPng(100),
    files: { 'two.png': twoTone },
    events: `Sprite,Foreground,TopLeft,"two.png",400,100
 F,0,0,100000,1,1
 S,0,0,100000,5
 P,0,0,100000,H`,
  })
  await startFixture(page, osz, 'fixture-36c-flip.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  const left = sbToPage(stage, 410, 120)
  const right = sbToPage(stage, 430, 120)
  const outside = sbToPage(stage, 380, 120)
  const [lr, lg] = await probeRgb(page, left.x, left.y, 6)
  const [rr, rg] = await probeRgb(page, right.x, right.y, 6)
  const out = await probeRgb(page, outside.x, outside.y, 6)
  expectNear(lr, 0, 6, '矩形左半 R（翻转后应是绿）')
  expectNear(lg, 255 * G, 6, '矩形左半 G')
  expectNear(rr, 255 * G, 6, '矩形右半 R（翻转后应是红）')
  expectNear(rg, 0, 6, '矩形右半 G')
  for (const c of out) expectNear(c, 100 * G, 4, '矩形左侧（未做原点调整时翻到这里）应是背景')
})

test('用例 9b（D186 alpha 取模）：alpha 命令值 1.5 画出来是 0.5（官方 `α %= 1`），不是被夹成 1', async ({ page }) => {
  const osz = buildFixtureOsz({
    title: '36c alpha modulo',
    background: grayPng(100),
    files: { 'g.png': grayPng(200) },
    events: `Sprite,Foreground,Centre,"g.png",30,100
 F,0,0,100000,1.5,1.5
 S,0,0,100000,6`,
  })
  await startFixture(page, osz, 'fixture-36c-alpha.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  const at = sbToPage(stage, 30, 100)
  const rgb = await probeRgb(page, at.x, at.y)
  const expected = (0.5 * 200 + 0.5 * 100) * G // 官方 α = 1.5 % 1 = 0.5；夹成 1 会读到 200 × G ≈ 60.4
  for (const c of rgb) expectNear(c, expected, 3, 'alpha 1.5 → 0.5')
  const sb = await storyboardState(page)
  if (sb?.underlay) expect(sb.underlay.sprites[0]?.alpha, '钩子读到的精灵 alpha').toBeCloseTo(0.5, 6)
})

test('用例 9c（D187 层遮罩）：普通层裁到 4:3 画布矩形（16:9 视口里侧栏上的越界精灵不画），Video 层不裁', async ({ page }) => {
  const red = buildPng(8, 8, () => [255, 0, 0, 255])
  const blue = buildPng(8, 8, () => [0, 0, 255, 255])
  const osz = buildFixtureOsz({
    title: '36c layer mask',
    background: grayPng(100),
    files: { 'red.png': red, 'blue.png': blue },
    events: `Sprite,Foreground,Centre,"red.png",-50,100
 F,0,0,100000,1,1
 S,0,0,100000,2.5
Sprite,Video,Centre,"blue.png",-50,300
 F,0,0,100000,1,1
 S,0,0,100000,2.5
Sprite,Foreground,Centre,"red.png",320,200
 F,0,0,100000,1,1
 S,0,0,100000,2.5`,
  })
  await startFixture(page, osz, 'fixture-36c-mask.osz')
  await waitTrackTime(page, 1500)
  const stage = await stageBox(page)
  // 1280×720 视口 + 4:3 故事板：画布 960 宽、左缘 x = 160；sb x = −50 → 160 − 75 = 85，在遮罩外、视口内。
  const maskedOut = sbToPage(stage, -50, 100)
  const videoOut = sbToPage(stage, -50, 300)
  const inside = sbToPage(stage, 320, 200)
  expect(maskedOut.x - stage.x, '探针落在 4:3 画布左缘（160）之外、视口之内').toBeGreaterThan(30)
  expect(maskedOut.x - stage.x).toBeLessThan(150)
  const m = await probeRgb(page, maskedOut.x, maskedOut.y, 8)
  const v = await probeRgb(page, videoOut.x, videoOut.y, 8)
  const inn = await probeRgb(page, inside.x, inside.y, 8)
  for (const c of m) expectNear(c, 100 * G, 4, 'Foreground 层越界精灵应被裁掉（只剩背景）')
  expectNear(v[0], 0, 5, 'Video 层精灵 R')
  expectNear(v[2], 255 * G, 6, 'Video 层精灵不遮罩：越界处仍画出（B ≈ 77）')
  expectNear(inn[0], 255 * G, 6, '画布内的 Foreground 精灵照常画出（对照：遮罩不是把整层吃掉）')
})

// ---------------------------------------------------------------------------
// 用例 10：资源释放——连续进出游玩 3 次，计数每次一致，最后一次离开后回到 0
// ---------------------------------------------------------------------------
test('用例 10：连续进出游玩 3 次，场景 / RT / 纹理 / 精灵壳的存活计数每次一致，离开后全部回到 0', async ({ page }) => {
  test.setTimeout(180000)
  const red = buildPng(8, 8, () => [255, 0, 0, 255])
  const osz = buildFixtureOsz({
    title: '36c resource release',
    background: grayPng(100),
    files: { 'red.png': red },
    events: `Sprite,Foreground,Centre,"red.png",100,100
 F,0,0,100000,1,1
Sprite,Overlay,Centre,"red.png",200,100
 F,0,0,100000,1,1`,
  })
  const errors = collectPageErrors(page)
  const perEntry: Array<Record<string, number>> = []
  for (let k = 1; k <= 3; k++) {
    if (k === 1) {
      await startFixture(page, osz, 'fixture-36c-release.osz')
    } else {
      // 音轨时基捕获是「每局一次」的闩锁：回选歌页重开一局之前要先复位（见 `trackTime.ts` 的诊断文字，19b / 19d 同样处理）。
      await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
      await page.getByTestId('start-difficulty').first().click()
      await parkPointerOffLoaderColumn(page)
      await expect(page.getByTestId('playfield-stage')).toBeVisible()
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20000 })
    }
    await waitTrackTime(page, 600)
    await expect.poll(async () => (await resourceCounts(page))?.imageTextures ?? -1, { timeout: 10000 }).toBeGreaterThanOrEqual(2)
    const c = await resourceCounts(page)
    expect(c, '缺少 __owGameplayResourceCounts 钩子').not.toBeNull()
    perEntry.push({ ...(c as unknown as Record<string, number>) })
    await quitViaPauseMenu(page)
  }
  // 退出菜单有 200 ms 淡出（`GameplayMenu.svelte` 的 `transition:fade`，duration 200，21b-1 第一阶段起）：场景与纹理在淡出结束后才释放，
  // 所以离开后要轮询到归零，不能在 song-select 出现的那一刻读（探针实测离开后约 116 ms 归零，之后一直为 0）。
  await expect.poll(() => resourceCounts(page), { timeout: 5000, message: '最后一次离开之后 5 秒内回到 0' }).toEqual({ scenes: 0, renderTextures: 0, fallbackTextures: 0, imageTextures: 0, stageSprites: 0 })
  const after = await resourceCounts(page)
  test.info().annotations.push({ type: 'resource-counts', description: `进入时：${JSON.stringify(perEntry)}；最后一次离开后：${JSON.stringify(after)}` })
  expect(perEntry[0].scenes, '第 1 次进入：一个场景').toBe(1)
  expect(perEntry[0].renderTextures, '加载期 σ=15 的模糊建出了缓存 RT').toBe(1)
  expect(perEntry[0].imageTextures, '故事板 1 张素材（两处引用同一路径）+ 背景图 1 张').toBe(2)
  expect(perEntry[0].fallbackTextures, '背景图已到位：渐变兜底纹理（整屏物理分辨率）已释放，不白占显存').toBe(0)
  expect(perEntry[0].stageSprites, '两个故事板各 1 个精灵壳').toBe(2)
  expect(perEntry[1], '第 2 次进入的计数与第 1 次相同（没有泄漏）').toEqual(perEntry[0])
  expect(perEntry[2], '第 3 次进入的计数与第 1 次相同').toEqual(perEntry[0])
  expect(after, '最后一次离开之后全部回到 0').toEqual({ scenes: 0, renderTextures: 0, fallbackTextures: 0, imageTextures: 0, stageSprites: 0 })
  expect(errors, '全程没有 console error / pageerror').toEqual([])
})

// ---------------------------------------------------------------------------
// 用例 11：加载期背景可见（回退守卫，HEAD 上绿）与取消路径同步销毁
// ---------------------------------------------------------------------------
test('用例 11（对照 / 回退守卫）：加载期（主音轨解码被拖慢）每一帧都看得到背景，没有纯黑帧；起播后过渡到 dim 0.7', async ({ page }) => {
  test.setTimeout(120000)
  await installSlowTrackDecode(page)
  // 谱面用默认的两个圈（300 ms 与 600000 ms）：第一个圈在开场不久，起播后 dim 才落到用户的 0.7；第二个很晚，本局读数期间不会 `isComplete()`。
  // 37b 之前这里只放一个 600000 ms 的圈。官方 `BreakTracker.cs:66`：`time < GameplayStartTime`（= 首个物件 − 2000，`DrawableRuleset.cs:64`）也算间奏，
  // 间奏里有效压暗 0.7 − 0.3 = 0.4（`UserDimContainer.cs:56-58`）；首个物件在 600 s 时，整局读数都在「开场之前」，读到的是 0.4 而不是 0.7，
  // 所以夹具要让首个物件早到，本用例钉的「起播后落到 dim 0.7」才成立（开场之前的 0.4 由 37b-background-video 的「开场之前算间奏」用例钉住）。
  const osz = buildFixtureOsz({ title: '36c loading background', background: grayPng(120) })
  await startFixtureWithDelay(page, osz, 'fixture-36c-loading.osz', 4000)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  const stage = await stageBox(page)
  const samples: Array<{ t: number; state: string | null; rgb: [number, number, number] }> = []
  const t0 = Date.now()
  // 47d：采样窗口限时（原来只限 8 个）。过渡屏放行（背景回白、dim 往 0.7 走）之后读到的是过渡中的值；放行时刻随环境和读像素的快慢变：
  // 本机 --gpu 没设窗口的运行里末样本最晚 t = 7.8 s 仍是 96（采样间隔拉长到 1 s 的变体）；远端 3b31d690 整份里第 7 个样本 t = 7.5 s 是 96、
  // 第 8 个 t = 8.2 s 读到 50（当时每次读约 1 s）；本机 --gpu 整份里还红过 1 次读到 38。8 个样本 × (250 ms + 每次读像素的耗时)
  // 读得慢时第 8 个样本就可能落在放行之后。窗口卡在 4 s 内起采，离已见过的最早放行至少隔 3 s；样本数下限（≥ 4）、非纯黑、末样本 96 ± 6 的断言原样保留，
  // 读得太慢（采不满 4 个）会在下面的样本数断言上红，不会静默放过。
  const LOADING_SAMPLING_WINDOW_MS = 4000
  for (let i = 0; i < 8 && Date.now() - t0 < LOADING_SAMPLING_WINDOW_MS; i++) {
    const state = await page.getByTestId('gameplay').getAttribute('data-play-state')
    const rgb = await probeRgb(page, stage.x + stage.width * 0.08, stage.y + stage.height * 0.5, 10)
    samples.push({ t: Date.now() - t0, state, rgb })
    if (state !== 'loading') break
    await page.waitForTimeout(250)
  }
  const loadingSamples = samples.filter((s) => s.state === 'loading')
  test.info().annotations.push({ type: 'loading-frames', description: JSON.stringify(samples) })
  expect(loadingSamples.length, '至少采到 4 帧加载态（主音轨解码被拖慢 4 s）').toBeGreaterThanOrEqual(4)
  for (const s of loadingSamples) for (const c of s.rgb) expect(c, `加载期 t=${s.t}ms 不得是纯黑帧：${s.rgb.join(',')}`).toBeGreaterThan(15)
  // 背景图解码完成后（几十毫秒内）：加载期用户 dim 为 0（本用例钉住的 `computeBackgroundVisual` 的 loading 相位），
  // 再乘上过渡屏的背景压暗（16b S3 改写，原值 → 新值如下）。
  //   原值：`expectNear(c, 120, 6, …)`（加载期读到未压暗的灰 120）。
  //   新值：`120 × LOADER_BACKGROUND_BRIGHTNESS`（= 96，容差不变）。
  //   理由：16b 之后「点开始」先进过渡屏，解码被拖慢的整个加载期都停在过渡屏后面；官方 `PlayerLoader.cs:123-134`、`:536` 在过渡屏上把背景
  //   `FadeColour(Gray(0.8f), 200)`，放行才回白（`Player.cs:1127-1131`）。采样点读的是 `page.screenshot()`，过渡屏的压暗层本来就在画面里。
  //   本用例要守住的两件事没变：加载期每一帧都看得到背景（上面的「非纯黑」断言原样保留）、起播后落到 dim 0.7（下面原样保留）。
  //   拔线（`.tmp/16b2-m1-mut/` 副本）：`playerEntryLayers.ts` 的压暗层不写 alpha（过渡屏不压背景）→ 读到 120，对不上 96，红。
  const last = loadingSamples[loadingSamples.length - 1]
  for (const c of last.rgb) expectNear(c, 120 * LOADER_BACKGROUND_BRIGHTNESS, 6, '加载期背景图（用户 dim 0、σ 15 的灰均匀图，过渡屏压到 0.8）')
  // 起播之后：800 ms 过渡到默认 dim 0.7 → 120 × 0.3。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20000 })
  await waitTrackTime(page, 1500)
  const playing = await probeRgb(page, stage.x + stage.width * 0.08, stage.y + stage.height * 0.5, 10)
  for (const c of playing) expectNear(c, 120 * G, 4, `起播后（dim 0.7，三通道读数 ${playing.map((v) => v.toFixed(1)).join(',')}）`)
})

test('用例 11b（取消路径）：加载中途离开——场景在卸载那一刻同步销毁，晚到的解码结果不留泄漏、不报错', async ({ page }) => {
  test.setTimeout(120000)
  const errors = collectPageErrors(page)
  await installSlowTrackDecode(page)
  const red = buildPng(8, 8, () => [255, 0, 0, 255])
  const osz = buildFixtureOsz({
    title: '36c cancel while loading',
    background: grayPng(120),
    files: { 'red.png': red },
    hitObjects: ['256,192,600000,5,0,0:0:0:0:'],
    events: `Sprite,Foreground,Centre,"red.png",100,100
 F,0,0,100000,1,1`,
  })
  await startFixtureWithDelay(page, osz, 'fixture-36c-cancel.osz', 3000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'loading')
  await expect.poll(async () => (await resourceCounts(page))?.scenes ?? -1, { timeout: 10000, message: '加载期场景已创建' }).toBe(1)
  const quit = await page.evaluate(() => {
    const fn = (window as unknown as { __owGameplayQuit?: () => void }).__owGameplayQuit
    if (!fn) return false
    fn()
    return true
  })
  expect(quit, '缺少 __owGameplayQuit 钩子').toBe(true)
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
  // 同步销毁：选歌页出现的那一刻场景已经没了（不等晚到的音轨解码）。
  const right = await resourceCounts(page)
  expect(right?.scenes, '卸载后立即：场景数 0').toBe(0)
  // 晚到的解码结果（3 s 延迟）回来之后：没有新场景、没有泄漏、没有页面错误。
  const delayed = await page.evaluate(() => (window as unknown as { __ow36cDelayedDecodes?: number }).__ow36cDelayedDecodes ?? 0)
  expect(delayed, '确实拖慢了主音轨的解码').toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(4500)
  const later = await resourceCounts(page)
  expect(later, '晚到的解码完成后全部为 0').toEqual({ scenes: 0, renderTextures: 0, fallbackTextures: 0, imageTextures: 0, stageSprites: 0 })
  await expect(page.getByTestId('gameplay')).toHaveCount(0)
  expect(errors, '取消路径没有 console error / pageerror').toEqual([])
})

// ---------------------------------------------------------------------------
// 用例 12：mania 重开之后，列与判定线的位置仍与舞台尺寸一致
// ---------------------------------------------------------------------------
// 起因（2b 回归，2026-10-16）：`ManiaPlayfieldRenderer` 的 `layoutCanvasSize` 初值是 960×540，只有 `resize()` 会更新，
// 构造函数只拿 `initialWidth/Height` 建一次布局、不更新它；`render()` 每帧却用 `layoutCanvasSize` 重建布局。
// 首局靠 `ResizeObserver.observe()` 的首次回调补一次 `resize()`；重开（`requestRestart`）新建渲染器后没有人补，按读码推断
// 重开之后 mania 一直用 960×540 布局画在 1280×720 的舞台上。判据取 `39c-mania-skin` 的 key strip 采样：
// 导入 `[Mania]` 皮肤（ColumnWidth 20,20,20,120 / HitPosition 300，key 贴图是不透明纯色 KEY_TEXTURE_COLOUR），
// 皮肤几何下列 3 中心、列底往上 4 个逻辑单位处必是 key 色（39k D394 起旧版按键图底边贴列底、向上画，官方 `LegacyKeyArea.cs:53`、`:86-87`；
// 旧版舞台上下留白为 0，`Stage.cs:176-177`，列底 = 1024×768 游戏区底边 768；夹具的按键图高 8），布局尺寸错了它就落到别处。
// 首局读数是对照（HEAD 上绿）；重开后的读数是被测量（HEAD 上预测红）。
// 读像素前要等跳过前奏的带子走完：可用期内它盖在画面上，读点可能落在带子里（16c S4b，见 `waitForSkipOverlayClear`）。
test('用例 12：mania 开局后重开一次——重开后列与判定线的位置仍与舞台尺寸一致（key strip 采样，与首局一致）', async ({ page }) => {
  test.setTimeout(120000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildManiaSkinOsk())
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-36c-mania.osz', mimeType: 'application/octet-stream', buffer: buildManiaFixtureOsz() })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)

  const stage = await stageBox(page)
  const gameScale = Math.min(stage.width / 1024, stage.height / 768)
  const gameOffsetX = (stage.width - 1024 * gameScale) / 2
  const gameOffsetY = (stage.height - 768 * gameScale) / 2
  const toPage = (xLogical: number, yLogical: number) => ({ x: stage.x + gameOffsetX + xLogical * gameScale, y: stage.y + gameOffsetY + yLogical * gameScale })
  // 皮肤几何（推导见 `39c-mania-skin.spec.ts` 头注释）：x768 空间列宽 [32,32,32,192]；跨度 [368, 656)；列 3 中心 x=560；
  // 按键图的取样 y = 列底往上 4 个逻辑单位（图高 8 的正中）。
  const KEY_PROBE_Y = 768 - 4
  const probes: Array<{ label: string; xLogical: number; expectKey: boolean }> = [
    { label: '列 3 中心', xLogical: 560, expectKey: true },
    { label: '跨度左边界内侧', xLogical: 368 + 8, expectKey: true },
    { label: '跨度右边界内侧', xLogical: 656 - 8, expectKey: true },
    { label: '跨度左边界外侧', xLogical: 368 - 8, expectKey: false },
    { label: '跨度右边界外侧', xLogical: 656 + 8, expectKey: false },
  ]
  const isKey = (p: [number, number, number]): boolean => Math.abs(p[0] - KEY_TEXTURE_COLOUR[0]) < 20 && Math.abs(p[1] - KEY_TEXTURE_COLOUR[1]) < 20 && Math.abs(p[2] - KEY_TEXTURE_COLOUR[2]) < 20
  const readAll = async (): Promise<Array<{ label: string; rgb: [number, number, number]; ok: boolean }>> => {
    const out: Array<{ label: string; rgb: [number, number, number]; ok: boolean }> = []
    for (const pr of probes) {
      const at = toPage(pr.xLogical, KEY_PROBE_Y)
      const rgb = await probeRgb(page, at.x, at.y, 2)
      out.push({ label: pr.label, rgb: rgb.map((v) => Math.round(v)) as [number, number, number], ok: isKey(rgb) === pr.expectKey })
    }
    return out
  }
  const skipDescription = (r: SkipReading | null): string =>
    JSON.stringify(r === null ? null : { clockTimeMs: r.clockTimeMs, inSkipPeriod: r.inSkipPeriod, buttonAlpha: r.buttonAlpha })
  const skipFirst = await waitForSkipOverlayClear(page)
  test.info().annotations.push({ type: 'skip-clear-first', description: skipDescription(skipFirst) })
  const first = await readAll()
  test.info().annotations.push({ type: 'mania-first-run', description: JSON.stringify(first) })
  for (const r of first) expect(r.ok, `首局（对照）：${r.label} 读到 ${r.rgb}`).toBe(true)

  // 暂停 → 重开 → 等回到 playing。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
  await page.getByTestId('pause-restart').click()
  await expect(page.getByTestId('pause-menu')).toHaveCount(0, { timeout: 10000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20000 })
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
  const skipAfterRestart = await waitForSkipOverlayClear(page)
  test.info().annotations.push({ type: 'skip-clear-after-restart', description: skipDescription(skipAfterRestart) })
  const second = await readAll()
  test.info().annotations.push({ type: 'mania-after-restart', description: JSON.stringify(second) })
  for (const r of second) expect(r.ok, `重开后：${r.label} 读到 ${r.rgb}（布局尺寸若退回 960×540，这些点都会错位）`).toBe(true)
  expect(errors, '全程没有 console error / pageerror').toEqual([])
})
