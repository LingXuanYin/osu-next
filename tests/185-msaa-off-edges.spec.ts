import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { syncCanvasFrames } from './helpers/frameSync'
import { seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { hideHudForPixels, waitForBackdropSettled } from './helpers/pauseMenu'
import { buildOsz17b, readFeedbackAt, startPlay17b } from './helpers/osu17b-fixtures'
import { buildMapOsz, pause, readVis, seekPaused, startGame } from './helpers/skin39j'
import { decodePng } from './helpers/pngTools'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { evenTimes, expandWatchPanel, openWatch, playState, requestSeekHook, waitCaughtUp, type FrameAction, type WatchFixture } from './helpers/watch27'
import { playGeometry, type Play17c } from './helpers/osu17c-fixtures'
import type { OsuReplayAnalysisReading } from '../src/modes/osu/replayAnalysisLayer.ts'
import {
  circleEdgeCoverage,
  fractionalPart,
  horizontalEdgeCoverage,
  layerPartialRatio,
  modeColour,
  regionPartialRatio,
  verticalEdgeCoverage,
  type Pixels,
  type Rgb,
} from './helpers/edgeCoverage185'

// 185：画布不开 MSAA（173）之后，仍是阶梯边的几类图元要自带抗锯齿：taiko 鼓卷 tick 的 V 形字形与首 tick 圆、摇铃的星号、鼓卷胶囊的上下直边、鼓面中缝的竖边，
// osu Argon 转盘盘面的圆边（模板遮罩），回放分析层（光标轨迹、点击标记、逐帧标记）。
//
// 判据同 173：边缘上有没有「部分覆盖」的像素（硬台阶几乎没有，平滑的边按几何必然有；读数函数见 `helpers/edgeCoverage185.ts`）。门槛取在「先红读数」与「改后读数」之间，两个读数都写进了报告。
// 每个用例在 DPR 1 与 2 各跑一遍；截图（设备像素）落在 `OW_185_SHOTS`（本机）或 `OW_ARTIFACT_DIR`（远端队列），供三轮目测。

test.use({ storageState: parallaxOffAtBoot })
test.setTimeout(150_000)

function saveShot(name: string, png: Buffer): void {
  const dir = process.env.OW_185_SHOTS ?? process.env.OW_ARTIFACT_DIR
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), png)
}

function note(_page: Page, label: string, value: unknown): void {
  test.info().annotations.push({ type: `185-${label}`, description: JSON.stringify(value) })
}

// ---------------------------------------------------------------------------------------------
// taiko：鼓卷（胶囊上下缘、tick 字形与首 tick 圆）、摇铃星号、中缝
// ---------------------------------------------------------------------------------------------

/** 谱面：2000 起一条鼓卷（长 300），7000–9000 一个摇铃。读数时刻：3900（鼓卷整条在轨道上、首 tick 离判定圈还远）、7300（摇铃中）。 */
const TAIKO_MAP = { setId: -18501, rolls: [{ t: 4200, length: 300 }], swells: [{ start: 7000, end: 9000 }] } as const
const ROLL_MS = 3900
const SWELL_MS = 7300
/** 部分覆盖占比的门槛：平滑的边按几何 ≥ 0.8（0.1–0.9 带占 80%），硬台阶 ≈ 0。字形与小图形的门槛更低（见各处）。 */
const LINE_MIN_RATIO = 0.6

for (const dpr of [1, 2] as const) {
  test.describe(`taiko DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr })

    test('鼓卷：胶囊上下缘、首 tick 圆与 V 形 tick 字形，中缝竖边，摇铃星号的边缘都有部分覆盖像素', async ({ page }) => {
      const errors = collectPageErrors(page)
      await installTrackTimeCapture(page)
      await gotoSongSelect(page)
      await startGame(page, buildMapOsz(TAIKO_MAP))
      await pause(page)
      await hideHudForPixels(page)
      await waitForBackdropSettled(page)

      // ---- 鼓卷 ----
      await seekPaused(page, ROLL_MS)
      await waitForNextRenderFrame(page)
      const vis = await readVis(page)
      const roll = vis.objects.find((o) => o.kind === 'drumroll')
      expect(roll, '3900 ms 时鼓卷在场').toBeDefined()
      const dr = roll!.drumRoll!
      expect(dr.style).toBe('capsule')
      const img = await shotDevice(page, `taiko-roll-dpr${dpr}.png`)
      const body = dr.body
      const h = body.bottom - body.top
      // 上缘 / 下缘落在像素中间（否则读数没有意义）。
      expect(fractionalPart(body.top * dpr), `上缘位置 ${body.top * dpr}`).toBeGreaterThan(0.15)
      expect(fractionalPart(body.top * dpr)).toBeLessThan(0.85)
      expect(fractionalPart(body.bottom * dpr), `下缘位置 ${body.bottom * dpr}`).toBeGreaterThan(0.15)
      expect(fractionalPart(body.bottom * dpr)).toBeLessThan(0.85)
      const x0 = (body.left + h) * dpr
      const x1 = Math.min(body.right - h, vis.hitTargetX + 600) * dpr
      const top = horizontalEdgeCoverage(img, body.top * dpr, 1, x0, x1)
      const bottom = horizontalEdgeCoverage(img, body.bottom * dpr, -1, x0, x1)
      note(page, 'capsule-top', top)
      note(page, 'capsule-bottom', bottom)
      expect(top.valid, '胶囊上缘有足够的样点').toBeGreaterThan(40)
      expect.soft(top.ratio, `胶囊上缘部分覆盖占比 ${top.partial}/${top.valid}`).toBeGreaterThanOrEqual(LINE_MIN_RATIO)
      expect.soft(bottom.ratio, `胶囊下缘部分覆盖占比 ${bottom.partial}/${bottom.valid}`).toBeGreaterThanOrEqual(LINE_MIN_RATIO)

      // tick：首个（时刻最小的）是实心圆，其余是 V 形字形。底色是胶囊（取 tick 左侧 6 个像素处）、前景白。
      const ticks = [...(dr.ticks ?? [])].sort((a, b) => a.time - b.time)
      expect(ticks.length, '3900 ms 时至少有首 tick 与一个 V 形 tick').toBeGreaterThanOrEqual(2)
      const white: Rgb = [255, 255, 255]
      const tickReading = (t: (typeof ticks)[number]): ReturnType<typeof regionPartialRatio> => {
        const b = t.bounds
        const bg = modeColour(img, (b.left - 8) * dpr, (b.top - 3) * dpr, (b.left - 3) * dpr, (b.bottom + 3) * dpr)
        return regionPartialRatio(img, (b.left - 2) * dpr, (b.top - 2) * dpr, (b.right + 2) * dpr, (b.bottom + 2) * dpr, bg, white)
      }
      const dot = tickReading(ticks[0]!)
      note(page, 'tick-dot', dot)
      expect(dot.touched, '首 tick 圆画出来了').toBeGreaterThan(20)
      // 圆的轮廓长 π·d（设备像素），平滑的边每个轮廓像素都是部分覆盖，门槛取轮廓长的一半；硬台阶是 0。
      const dotDiameter = (ticks[0]!.bounds.right - ticks[0]!.bounds.left) * dpr
      expect.soft(dot.partial, `首 tick 圆的部分覆盖像素 ${dot.partial}（轮廓长 ${(Math.PI * dotDiameter).toFixed(0)}）`).toBeGreaterThanOrEqual(0.5 * Math.PI * dotDiameter)
      // V 形：只取整个落在胶囊里的（压着胶囊端头的那个底色不平）。每个 V 形至少有两条贯穿全高的斜边，门槛取 1.5 × 高（设备像素；贴图按 720p 显示尺寸的两倍烘，DPR 1 是 2 倍缩小，边上有一部分像素恰好落在整值上，读 710 对 2 × 高 = 750，旧代码是 0）。
      const inside = ticks.slice(1).filter((t) => t.bounds.left > body.left + h && t.bounds.right < body.right - h)
      expect(inside.length, '落在胶囊里的 V 形 tick').toBeGreaterThanOrEqual(2)
      const chevrons = inside.map(tickReading)
      note(page, 'tick-chevrons', chevrons)
      const cPartial = chevrons.reduce((s, r) => s + r.partial, 0)
      const cNeed = inside.reduce((s, t) => s + 1.5 * (t.bounds.bottom - t.bounds.top) * dpr, 0)
      expect.soft(cPartial, `V 形 tick 的部分覆盖像素 ${cPartial}（门槛 ${cNeed.toFixed(0)}）`).toBeGreaterThanOrEqual(cNeed)

      // ---- 中缝（鼓面外圈段，Gray(38)；竖边外是外圈底色 Gray(51)，只量没被内盘段（Gray(48)）盖住的那一截）----
      const split = vis.drum.split
      const edgeL = split.outer.left * dpr
      const edgeR = split.outer.right * dpr
      expect(fractionalPart(edgeL), `中缝左边位置 ${edgeL}`).toBeGreaterThan(0.15)
      expect(fractionalPart(edgeL)).toBeLessThan(0.85)
      const yTop0 = (split.outer.top + 3) * dpr
      const yTop1 = (split.inner.top - 2) * dpr
      const yBot0 = (split.inner.bottom + 2) * dpr
      const yBot1 = (split.outer.bottom - 3) * dpr
      // 边的位置要落在像素中间才有读数意义：落在像素边界附近的那一侧不参与。
      const mid = (v: number): boolean => fractionalPart(v) > 0.15 && fractionalPart(v) < 0.85
      const sides = [
        ...(mid(edgeL) ? [verticalEdgeCoverage(img, edgeL, 1, yTop0, yTop1, 8), verticalEdgeCoverage(img, edgeL, 1, yBot0, yBot1, 8)] : []),
        ...(mid(edgeR) ? [verticalEdgeCoverage(img, edgeR, -1, yTop0, yTop1, 8), verticalEdgeCoverage(img, edgeR, -1, yBot0, yBot1, 8)] : []),
      ]
      note(page, 'split-sides', sides)
      const sValid = sides.reduce((s, r) => s + r.valid, 0)
      const sPartial = sides.reduce((s, r) => s + r.partial, 0)
      expect(sValid, '中缝竖边有足够的样点').toBeGreaterThan(10)
      expect.soft(sPartial / sValid, `中缝竖边部分覆盖占比 ${sPartial}/${sValid}`).toBeGreaterThanOrEqual(LINE_MIN_RATIO)

      // ---- 摇铃星号 ----
      await seekPaused(page, SWELL_MS)
      await waitForNextRenderFrame(page)
      const swellVis = await readVis(page)
      const swell = swellVis.objects.find((o) => o.kind === 'swell')
      expect(swell?.taikoSwell, '7300 ms 时摇铃在场').toBeDefined()
      const swellImg = await shotDevice(page, `taiko-swell-dpr${dpr}.png`)
      const iconD = swell!.taikoSwell!.iconDiameter
      const half = iconD / 2 + 1
      const sx0 = (swell!.x - half) * dpr
      const sx1 = (swell!.x + half) * dpr
      const sy0 = (swell!.y - half) * dpr
      const sy1 = (swell!.y + half) * dpr
      const sbg = modeColour(swellImg, sx0, sy0, sx1, sy1)
      const star = regionPartialRatio(swellImg, sx0, sy0, sx1, sy1, sbg, white)
      note(page, 'swell-star', star)
      expect(star.touched, '星号画出来了').toBeGreaterThan(40)
      // 三条贯穿全高的辐条，六条长边：门槛取 2 × 图标高。
      expect.soft(star.partial, `星号的部分覆盖像素 ${star.partial}（门槛 ${(2 * iconD * dpr).toFixed(0)}）`).toBeGreaterThanOrEqual(2 * iconD * dpr)

      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}

/** 整页截图，返回设备像素的读取器。 */
async function shotDevice(page: Page, name: string): Promise<Pixels> {
  const png = await page.screenshot()
  saveShot(name, png)
  return decodePng(png)
}

// ---------------------------------------------------------------------------------------------
// osu Argon 转盘盘面的圆边（模板遮罩）
// ---------------------------------------------------------------------------------------------

const SPINNER = { startMs: 4000, endMs: 7000, sampleMs: 4600 } as const

function osuText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:185 EDGE
TitleUnicode:185 EDGE
Artist:185
ArtistUnicode:185
Creator:185
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:918501

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,${SPINNER.startMs},12,0,${SPINNER.endMs}
`
}

async function pauseAndSettle(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owBackdropState?: () => { dim: number } }).__owBackdropState?.().dim ?? Number.NaN), { timeout: 10000 })
    .toBe(DEFAULT_DIM_LEVEL)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(800)
}

for (const dpr of [1, 2] as const) {
  test.describe(`osu 转盘 DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr })

    test('Argon 转盘盘面的圆边（盘是圆形容器，里面的内容被它裁）有部分覆盖像素', async ({ page }) => {
      const errors = collectPageErrors(page)
      const play = await startPlay17b(page, buildOsz17b(osuText(), '185 EDGE.osu', 9000), '185-edge', { breakLighten: false })
      await pauseAndSettle(page)
      await syncCanvasFrames(page)
      const snap = await readFeedbackAt(
        page,
        async (t) => {
          await seekToTrackTime(page, t)
          await waitForNextRenderFrame(page)
        },
        SPINNER.sampleMs,
      )
      const spinner = snap.spinners[0]
      expect(spinner?.argon, '内置转盘').toBeTruthy()
      const o = play.toClient(0, 0)
      const k = play.toClient(1, 0).x - o.x
      const c = play.toClient(256, 192)
      const R = 192 * k * spinner!.argon!.discScale
      const img = await shotDevice(page, `spinner-dpr${dpr}.png`)
      // 只量左右进度弧所在的两段（±22 度）：那里是灰弧的外缘正好压在盘面圆边上（上下是白环，在圆内，不碰边）。
      const edge = circleEdgeCoverage(img, c.x * dpr, c.y * dpr, R * dpr, { minContrast: 30, inset: 3, angleOk: (d) => d < 22 || d > 338 || (d > 158 && d < 202) })
      note(page, 'spinner-mask', { ...edge, radiusDevicePx: R * dpr })
      expect(edge.valid, '盘面圆边有足够的样点').toBeGreaterThan(40)
      expect.soft(edge.ratio, `盘面圆边部分覆盖占比 ${edge.partial}/${edge.valid}`).toBeGreaterThanOrEqual(0.66)
      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}

// ---------------------------------------------------------------------------------------------
// 回放分析层：光标轨迹、点击标记、逐帧标记
// ---------------------------------------------------------------------------------------------

const FIRST_MS = 500
const LAST_MS = 6000
const STEP_MS = 100

/** 回放帧：500–6000 每 100 ms 一帧；2000 左键按下、2100 全松（同 25d）。位置斜着走、上下锯齿，路径有斜边。 */
function frameXY(t: number): { x: number; y: number } {
  return { x: 100 + (t - FIRST_MS) / 10, y: (t / STEP_MS) % 2 === 0 ? 150 : 170 }
}

function analysisFrames(): FrameAction[] {
  const out: FrameAction[] = []
  for (let t = FIRST_MS; t <= LAST_MS; t += STEP_MS) {
    const { x, y } = frameXY(t)
    if (t === 2000) out.push({ timeMs: t, action: { kind: 'down', x, y, timeMs: t, action: 'primary' } })
    else if (t === 2100) out.push({ timeMs: t, action: { kind: 'up', x, y, timeMs: t } })
    else out.push({ timeMs: t, action: { kind: 'move', x, y, timeMs: t } })
  }
  return out
}

const readAnalysis = (page: Page): Promise<OsuReplayAnalysisReading> =>
  page.evaluate(() => (window as unknown as { __owOsuReplayAnalysis?: () => unknown }).__owOsuReplayAnalysis?.()) as Promise<OsuReplayAnalysisReading>

async function seekAndSettle(page: Page, targetMs: number): Promise<void> {
  await requestSeekHook(page, targetMs)
  await waitCaughtUp(page)
  await expect.poll(async () => (await readAnalysis(page)).trackTimeMs, { timeout: 5000 }).toBe(targetMs)
}

async function parkMouse(page: Page): Promise<void> {
  const viewport = page.viewportSize()!
  await page.mouse.move(8, viewport.height - 8)
  await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'false')
  await page.waitForTimeout(700)
}

async function setToggle(page: Page, testid: string, on: boolean): Promise<void> {
  await expandWatchPanel(page)
  const box = page.getByTestId(testid)
  if (on) await box.check()
  else await box.uncheck()
  await parkMouse(page)
}

for (const dpr of [1, 2] as const) {
  test.describe(`回放分析层 DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr })

    test('光标轨迹、点击标记的外环、逐帧标记的圆点都有部分覆盖像素', async ({ page }) => {
      const errors = collectPageErrors(page)
      const fixture: WatchFixture = { mode: 'osu', setId: 625185, label: '185 analysis', objectTimes: evenTimes(2000, 1000, 6), audioMs: 9000 }
      await openWatch(page, fixture, analysisFrames())
      await page.keyboard.press('Space')
      await expect.poll(() => playState(page)).toBe('replayPaused')
      const play: Play17c = await playGeometry(page)

      const shotAt = async (name: string): Promise<Pixels> => shotDevice(page, name)
      const around = (m: { x: number; y: number }, r: number) => ({ x0: (play.box.left + m.x - r) * dpr, y0: (play.box.top + m.y - r) * dpr, x1: (play.box.left + m.x + r) * dpr, y1: (play.box.top + m.y + r) * dpr })

      // ---- 光标轨迹（粉色折线）：开 / 关两张截图的差 ----
      await seekAndSettle(page, 4000)
      const pathOff = await shotAt(`replay-path-off-dpr${dpr}.png`)
      await setToggle(page, 'watch-analysis-cursor-path', true)
      await seekAndSettle(page, 4000)
      const pathOn = await shotAt(`replay-path-on-dpr${dpr}.png`)
      const path = (await readAnalysis(page)).path
      expect(path.vertices.length, '轨迹有顶点').toBeGreaterThan(4)
      const xs = path.vertices.map((v) => v.x)
      const ys = path.vertices.map((v) => v.y)
      // 末端的光标精灵两张截图里一样，差里不会有它；框取整条折线的包围盒。
      const pathBox = { x0: (play.box.left + Math.min(...xs) - 4) * dpr, y0: (play.box.top + Math.min(...ys) - 4) * dpr, x1: (play.box.left + Math.max(...xs) + 4) * dpr, y1: (play.box.top + Math.max(...ys) + 4) * dpr }
      const pathReading = layerPartialRatio(pathOn, pathOff, pathBox.x0, pathBox.y0, pathBox.x1, pathBox.y1)
      note(page, 'replay-path', pathReading)
      expect(pathReading.touched, '折线画出来了').toBeGreaterThan(60)
      expect.soft(pathReading.ratio, `折线的部分覆盖占比 ${pathReading.partial}/${pathReading.touched}`).toBeGreaterThanOrEqual(0.2)
      await setToggle(page, 'watch-analysis-cursor-path', false)

      // ---- 逐帧标记（4000 ms 时 8 个空闲的粉色小圆）----
      await seekAndSettle(page, 4000)
      const framesOff = await shotAt(`replay-frames-off-dpr${dpr}.png`)
      await setToggle(page, 'watch-analysis-frame-markers', true)
      await seekAndSettle(page, 4000)
      const framesOn = await shotAt(`replay-frames-on-dpr${dpr}.png`)
      const frames = (await readAnalysis(page)).frames.markers
      expect(frames.length, '逐帧标记').toBeGreaterThan(4)
      let fTouched = 0
      let fPartial = 0
      for (const m of frames) {
        const b = around(m, 4)
        const r = layerPartialRatio(framesOn, framesOff, b.x0, b.y0, b.x1, b.y1)
        fTouched += r.touched
        fPartial += r.partial
      }
      note(page, 'replay-frames', { touched: fTouched, partial: fPartial })
      expect(fTouched, '逐帧标记画出来了').toBeGreaterThan(20)
      expect.soft(fPartial / fTouched, `逐帧标记的部分覆盖占比 ${fPartial}/${fTouched}`).toBeGreaterThanOrEqual(0.2)
      await setToggle(page, 'watch-analysis-frame-markers', false)

      // ---- 点击标记（2000 ms 左键）：外环外沿（右半没有黄色半环，只量右半）----
      await setToggle(page, 'watch-analysis-click-markers', true)
      await seekAndSettle(page, 2000)
      const clicks = (await readAnalysis(page)).clicks.markers
      expect(clicks).toHaveLength(1)
      const clickImg = await shotAt(`replay-click-dpr${dpr}.png`)
      const m = clicks[0]!
      const ring = circleEdgeCoverage(clickImg, (play.box.left + m.x) * dpr, (play.box.top + m.y) * dpr, (m.diameterPx / 2) * dpr, {
        minContrast: 20,
        inset: 1.5 * dpr,
        angleOk: (deg) => deg < 60 || deg > 300,
      })
      note(page, 'replay-click-ring', ring)
      expect(ring.valid, '点击标记外环有足够的样点').toBeGreaterThan(30)
      expect.soft(ring.ratio, `点击标记外环的部分覆盖占比 ${ring.partial}/${ring.valid}`).toBeGreaterThanOrEqual(0.5)
      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
}
