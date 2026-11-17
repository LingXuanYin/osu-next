import { test, expect, type Page, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import { syncCanvasFrames } from './helpers/frameSync'
import { collectPageErrors } from './helpers/pageErrors'
import { seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { buildOsz17b, hitObjectScale, readFeedbackAt, startPlay17b } from './helpers/osu17b-fixtures'
import { decodePng } from './helpers/skin39d'

// 173：游玩画布照官方不开 MSAA（`antialias:false`），滑条体的边缘平滑改由官方的路径纹理做（`SmoothPath`：路径纹理最外 2% 的 alpha 渐变，
// `osu.Framework/Graphics/Lines/SmoothPath.cs:56-66`；产品侧 `src/engine/smoothPath.ts`、`smoothPathView.ts`）。
//
// 判据量的是滑条尾端的圆头：圆弧边缘上，每条径向都会穿过一段「部分覆盖」的像素。
//   - 有抗锯齿（官方路径纹理的渐变，或改前的 MSAA）：环带里有相当比例的像素介于背景与边框色之间；
//   - 没有抗锯齿（只关 MSAA、滑条体还是 Graphics 描边）：边缘是硬台阶，环带里几乎没有中间值——这条用例就红。
// 同一张图上再核颜色：边框带是连击色、体心是 Darken(4) 的连击色以 0.98 叠在背景上（`ArgonSliderBody.cs:39-47`），证明着色趟真的按路径纹理取色。

test.setTimeout(120_000)

type Rgb = readonly [number, number, number]

/** CS 4、一条从 (100, 192) 到 (400, 192) 的直线滑条（2000 ms 起，长 300 osu!px），尾端圆头周围没有别的物件。 */
const SLIDER = { x0: 100, x1: 400, y: 192, startMs: 2000, sampleMs: 2300, cs: 4 } as const
/** 只截图看观感（不参与判据）：Argon 转盘的弧与中心环（173 起是带抗锯齿的图元，`engine/smoothShapesView.ts`）。 */
const SPINNER = { startMs: 4000, endMs: 7000, sampleMs: 4600 } as const

function osuText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:173 EDGE
TitleUnicode:173 EDGE
Artist:173
ArtistUnicode:173
Creator:173
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:917301

[Difficulty]
HPDrainRate:0
CircleSize:${SLIDER.cs}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${SLIDER.x0},${SLIDER.y},${SLIDER.startMs},6,0,L|${SLIDER.x1}:${SLIDER.y},1,300
256,192,${SPINNER.startMs},12,0,${SPINNER.endMs}
`
}

/** Argon 滑条体的路径半径（osu!px）：`OUTER_GRADIENT_SIZE / 2 × Scale`（`ArgonSliderBody.cs:19-24`，`ArgonMainCirclePiece.cs:27-31`）。 */
const ARGON_PATH_RADIUS_OSU = ((128 - ((128 * 2) / 58) * 4) / 2) * hitObjectScale(SLIDER.cs)

async function pauseAndSettle(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owBackdropState?: () => { dim: number } }).__owBackdropState?.().dim ?? Number.NaN), { timeout: 10000 })
    .toBe(DEFAULT_DIM_LEVEL)
  // 指针停到舞台外，等光标拖尾淡完。
  await page.mouse.move(5, 5)
  await page.waitForTimeout(800)
}

/** 截图落盘：本机 `OW_173_SHOTS`，远端队列 `OW_ARTIFACT_DIR`（跑完拉回）。 */
function saveShot(name: string, png: Buffer): void {
  const dir = process.env.OW_173_SHOTS ?? process.env.OW_ARTIFACT_DIR
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), png)
}

for (const dpr of [1, 2] as const) {
  test.describe(`DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr })
    test('滑条体：画布不开 MSAA 时圆头边缘仍是平滑的（官方路径纹理的 2% 渐变），边框与体心颜色照官方', async ({ page }, info) => {
      await runEdgeProbe(page, info, dpr)
    })
  })
}

async function runEdgeProbe(page: Page, info: TestInfo, dpr: number): Promise<void> {
  // 着色器编不过时 Pixi 只在控制台报错、那一批不画：页面错误一律算红。
  const errors = collectPageErrors(page)

  const play = await startPlay17b(page, buildOsz17b(osuText(), '173 EDGE.osu', 6000), '173-edge', { breakLighten: false })
  await pauseAndSettle(page)
  await syncCanvasFrames(page)
  const snap = await readFeedbackAt(
    page,
    async (t) => {
      await seekToTrackTime(page, t)
      await waitForNextRenderFrame(page)
    },
    SLIDER.sampleMs,
  )
  const slider = snap.sliders[0]!
  expect(slider.bodyAlpha, '取样时刻滑条体完全不透明').toBe(1)
  const combo: Rgb = [(slider.bodyTint >> 16) & 255, (slider.bodyTint >> 8) & 255, slider.bodyTint & 255]

  const o = play.toClient(0, 0)
  const k = play.toClient(1, 0).x - o.x
  const tail = play.toClient(SLIDER.x1, SLIDER.y)
  const rCss = ARGON_PATH_RADIUS_OSU * k
  const half = Math.ceil(rCss * 1.6)
  const clip = { x: Math.round(tail.x - half), y: Math.round(tail.y - half), width: 2 * half, height: 2 * half }
  const png = await page.screenshot({ clip })
  saveShot(`tail-cap-dpr${dpr}-${info.repeatEachIndex}.png`, png)
  // 整条滑条（看观感用，不参与判据）。
  const head = play.toClient(SLIDER.x0, SLIDER.y)
  const wide = { x: Math.round(head.x - 2 * rCss), y: Math.round(head.y - 2 * rCss), width: Math.round(tail.x - head.x + 4 * rCss), height: Math.round(4 * rCss) }
  saveShot(`slider-dpr${dpr}-${info.repeatEachIndex}.png`, await page.screenshot({ clip: wide }))
  const img = decodePng(png)
  expect(img.width, '截图是设备像素').toBe(clip.width * dpr)
  // 下面都在设备像素里量：圆心、半径、环带宽都乘 DPR。
  const cx = (tail.x - clip.x) * dpr
  const cy = (tail.y - clip.y) * dpr
  const r = rCss * dpr
  const px = (x: number, y: number): Rgb => {
    const p = img.getPixel(Math.round(x), Math.round(y))
    return [p[0], p[1], p[2]]
  }
  const mean = (x: number, y: number): Rgb => {
    const acc = [0, 0, 0]
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) px(x + dx, y + dy).forEach((v, i) => (acc[i]! += v / 9))
    return acc as unknown as Rgb
  }
  // 背景：圆头外 1.4 R 处（右、右上、右下）的平均。
  const bgSamples = [mean(cx + 1.4 * r, cy), mean(cx + r, cy - r), mean(cx + r, cy + r)]
  const bg = [0, 1, 2].map((i) => (bgSamples[0]![i]! + bgSamples[1]![i]! + bgSamples[2]![i]!) / 3) as unknown as Rgb

  // 颜色：边框带（离中线 0.9 R，正上方，尾端点左侧 1.3 R 处是直段，避开 380 处的 tick 圈）是连击色；体心是 0.98 × 连击色 / 5 叠在背景上。
  const border = mean(cx - 1.3 * r, cy - 0.9 * r)
  const centre = mean(cx - 1.3 * r, cy)
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(border[i]! - combo[i]!), `边框带通道 ${i}：${border.map((v) => v.toFixed(0))}，连击色 ${combo}`).toBeLessThanOrEqual(8)
    const wantCentre = bg[i]! + 0.98 * (combo[i]! / 5 - bg[i]!)
    expect(Math.abs(centre[i]! - wantCentre), `体心通道 ${i}：${centre.map((v) => v.toFixed(0))}，应为 ${wantCentre.toFixed(1)}`).toBeLessThanOrEqual(6)
  }

  // 圆头边缘：尾端点右侧的半圆上，离圆心 [0.95 R − 2, R + 2]（设备像素）的环带。官方的渐变带是半径的 2%、全在半径以内（`SmoothPath.cs:56-66`），
  // DPR 2 时约 0.8–3.8 个设备像素，所以环带往里多留 5% R。覆盖率 = 像素在「背景 → 连击色」上的投影。
  const span = [0, 1, 2].map((i) => combo[i]! - bg[i]!)
  const span2 = span.reduce((s, v) => s + v * v, 0)
  expect(span2, '连击色与背景要分得开').toBeGreaterThan(60 * 60)
  let ring = 0
  let partial = 0
  let inside = 0
  for (let y = Math.floor(cy - r - 3); y <= Math.ceil(cy + r + 3); y++) {
    for (let x = Math.ceil(cx + 2); x <= Math.ceil(cx + r + 3); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (d < 0.95 * r - 2 || d > r + 2) continue
      const p = img.getPixel(x, y)
      const cover = ((p[0] - bg[0]!) * span[0]! + (p[1] - bg[1]!) * span[1]! + (p[2] - bg[2]!) * span[2]!) / span2
      ring++
      if (cover > 0.15 && cover < 0.85) partial++
      if (cover >= 0.85) inside++
    }
  }
  const ratio = partial / ring
  info.annotations.push({ type: '173-edge', description: `dpr=${dpr} r=${r.toFixed(2)}px ring=${ring} partial=${partial} inside=${inside} ratio=${ratio.toFixed(3)} bg=${bg.map((v) => v.toFixed(0))} combo=${combo}` })
  expect(inside, '环带里有被边框盖满的像素（圆头确实画在这里）').toBeGreaterThan(ring * 0.2)
  // 先红（只关 MSAA、滑条体仍是 Graphics 描边）远端读到 0 / 722；官方路径纹理本机 11.5%、远端 14.1%；改前 MSAA 远端 8.3–13.3%。门槛取 5%。
  expect(ratio, `圆头边缘的部分覆盖像素占环带 ${(ratio * 100).toFixed(1)}%（硬台阶时近 0）`).toBeGreaterThanOrEqual(0.05)

  // 转盘（只截图）。
  await seekToTrackTime(page, SPINNER.sampleMs)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
  const sc = play.toClient(256, 192)
  const sr = Math.round(200 * k)
  saveShot(`spinner-dpr${dpr}-${info.repeatEachIndex}.png`, await page.screenshot({ clip: { x: Math.round(sc.x - sr), y: Math.round(sc.y - sr), width: 2 * sr, height: 2 * sr } }))
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
}
