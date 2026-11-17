// 17f：osu 内置外观（Argon）的转盘与其余滑条部件的端到端——真实入口、真实画布。
//
// 入口：首页 → 选歌页导入合成 .osz → 开始 → 游玩（`helpers/osu17b-fixtures.ts` 的 `startPlay17b`）。
// 读数两路：
//   - 钩子 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值；转盘的 `argon` 读数、滑条的 `argonBall` / `arrows` / `ticks`）；
//   - 真实画布像素：暂停态 seek 定格后 `page.screenshot()`，按 osu!px → 画布像素换算（`createOsuPlayfieldTransform`，与产品同一份）取行 / 列，读颜色与长度。
// 预测值是官方公式 / 常数的字面结果（出处在用例注释里），不 import 产品里的曲线函数。
// 设备像素比 2：滑条 tick 的边框只有 3 × Scale × 画布缩放 ≈ 2 个 CSS 像素，取 2 倍才读得出宽度。
//
// 拔线（每条用例的拔线写在用例前的注释里：在 `tools/local/mut-copy.mjs` 建的副本里改产品代码，用 `--from` 跑本 spec，都必须红）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { seekPaused } from './helpers/catch19f-page'
import { seekToTrackTime } from './helpers/gameplayReady'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { decodePng } from './helpers/pngTools'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import {
  SPIN_MAP,
  buildOsz17b,
  driveSpinner,
  hitObjectScale,
  readFeedback,
  spinOsz,
  startPlay17b,
  startSampler,
  stopSampler,
  type OsuFeedbackSnapshot,
  type StageBox,
} from './helpers/osu17b-fixtures'

test.use({ deviceScaleFactor: 2 })
const DPR = 2

const SCALE = hitObjectScale(5)
/** 官方 `ArgonMainCirclePiece`：`BORDER_THICKNESS = 128 × 2 / 58`，`GRADIENT_THICKNESS = 2.5 × BORDER_THICKNESS`，`OUTER_GRADIENT_SIZE = 128 − 4 × BORDER_THICKNESS`。 */
const BORDER_THICKNESS = (128 * 2) / 58
const GRADIENT_THICKNESS = 2.5 * BORDER_THICKNESS
const OUTER_GRADIENT_SIZE = 128 - 4 * BORDER_THICKNESS

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具：一条水平 3 段滑条（100,300 → 400,300，每段 300 px，速度 0.28 px/ms ⇒ 一段 1071.43 ms），2000 ms 开始。
// tick 速率 1、拍长 500 ms ⇒ 每段在 500、1000 ms 处各一个 tick（x = 240、380），第一段在 x = 300 处没有 tick（读滑条体的剖面用）。
// 折返 0 在 (400, 300)（3071.43），折返 1 在 (100, 300)（4142.86，头的位置）；尾在 (400, 300)（5214.29）。滑条的 TimePreempt = 1200（AR 5）。
// ───────────────────────────────────────────────────────────────────────────────────────────
const SLIDER = { startMs: 2000, spanMs: 300 / 0.28, head: { x: 100, y: 300 }, end: { x: 400, y: 300 } } as const

function sliderOsz(): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:17f SLIDER
TitleUnicode:17f SLIDER
Artist:17f
ArtistUnicode:17f
Creator:17f
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:917301

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${SLIDER.head.x},${SLIDER.head.y},${SLIDER.startMs},2,0,L|${SLIDER.end.x}:${SLIDER.end.y},3,300
`
  return buildOsz17b(text, '17f-slider.osu', 14000)
}

type Rgb = readonly [number, number, number]

interface Shot {
  /** 画布内 CSS 坐标（相对视口）取像素。 */
  at(clientX: number, clientY: number): Rgb
}

async function shoot(page: Page): Promise<Shot> {
  const png = decodePng(await page.screenshot())
  return {
    at: (cx, cy) => {
      const [r, g, b] = png.getPixel(Math.round(cx * DPR), Math.round(cy * DPR))
      return [r, g, b]
    },
  }
}

const within = (a: Rgb, b: Rgb, tol: number): boolean => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol
const isWhite = (p: Rgb): boolean => p[0] >= 235 && p[1] >= 235 && p[2] >= 235
const rgbOf = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]
const scaleRgb = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k]

async function sliderReading(page: Page): Promise<NonNullable<OsuFeedbackSnapshot['sliders'][number]>> {
  const snap = await readFeedback(page)
  const s = snap.sliders[0]
  expect(s, '滑条在场').toBeTruthy()
  return s!
}

async function atTime(page: Page, tMs: number): Promise<void> {
  await seekPaused(page, tMs)
}

/** 开局立刻暂停（一局只能暂停一次）。 */
async function startSliderPlay(page: Page): Promise<{ box: StageBox; toClient: (x: number, y: number) => { x: number; y: number }; k: number; u: number }> {
  const play = await startPlay17b(page, sliderOsz(), '17f-slider')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await page.waitForTimeout(1500) // 背景 dim 走到默认值
  const k = createOsuPlayfieldTransform(play.box.width, play.box.height).scale
  return { ...play, k, u: SCALE * k }
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 滑条体（`ArgonSliderBody`）
// 拔线：副本里 `OsuPlayfieldRenderer.ts` 的 `updateSliderVisual` 内置分支把内层描边（`innerWidth`）那一笔删掉，或边框宽取 `2 * s.radius * k`（旧的整圈粗线）——剖面里「边框 / 内部」分层与外缘位置整条红。
// （173 起滑条体按路径纹理着色，对应的拔线是 `argonSliderPathColourAt` 的边框占比或半径写错。）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E1 滑条体：垂直于直滑条读剖面——< 44.14×Scale 是连击色 ÷ 5（不透明度 0.98），44.14–55.17×Scale 是连击色，> 55.17×Scale 没有滑条体', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { toClient, k } = await startSliderPlay(page)
  // 开始后 50 ms：身体不透明（淡入在开始时刻完成）、球在 x ≈ 114，离读取位置 x = 300 很远；折返箭头与 tick 都不在 x = 300 附近（tick 在 240、380）。
  await atTime(page, SLIDER.startMs + 50)
  const slider = await sliderReading(page)
  const combo = rgbOf(slider.argonBall!.fillTint)
  const shot = await shoot(page)
  const c = toClient(300, SLIDER.head.y)
  // 背景：离中线 > 70 个物件 osu!px 处的像素（没有任何滑条部件），同一条竖线上取两侧平均。
  const farOsu = 70 * k
  const bgAbove = shot.at(c.x, c.y - farOsu)
  const bgBelow = shot.at(c.x, c.y + farOsu)
  const bg: Rgb = [(bgAbove[0] + bgBelow[0]) / 2, (bgAbove[1] + bgBelow[1]) / 2, (bgAbove[2] + bgBelow[2]) / 2]
  const innerOfficial: Rgb = [0, 1, 2].map((i) => 0.98 * (combo[i]! / 5) + 0.02 * bg[i]!) as unknown as Rgb

  // 路径纹理里边框 / 体心的过渡带（pathD 单位）：中点与半宽。
  const pathRadius = (OUTER_GRADIENT_SIZE / 2) * SCALE
  const texW = Math.trunc(Math.max(pathRadius, 1)) * 2
  const lastBorderTexel = Math.floor(0.2 * (texW - 1))
  const splitFrom = (OUTER_GRADIENT_SIZE / 2) * (1 - (lastBorderTexel + 1.5) / texW)
  const splitTo = (OUTER_GRADIENT_SIZE / 2) * (1 - (lastBorderTexel + 0.5) / texW)
  const innerSplit = { mid: (splitFrom + splitTo) / 2, half: (splitTo - splitFrom) / 2 }
  // 路径半径坐标：d = 距中线（画布像素）/ (Scale × 画布缩放)，官方的 55.17 / 44.14 就在这个单位里。
  let sawInner = 0
  let sawBorder = 0
  let sawOutside = 0
  for (let dy = -75; dy <= 75; dy += 0.5) {
    // 在边界 ±1.5 个设备像素内的行不判（抗锯齿）。
    const d = Math.abs(dy)
    const pathD = (d * k) / (SCALE * k) // = d / SCALE
    const nearBoundary = (target: number): boolean => Math.abs(pathD - target) * SCALE * k * DPR < 1.5
    if (nearBoundary(OUTER_GRADIENT_SIZE / 2 - GRADIENT_THICKNESS) || nearBoundary(OUTER_GRADIENT_SIZE / 2)) continue
    // 173：外缘的抗锯齿带在半径以内（官方路径纹理最外 2% 的 alpha 渐变，`SmoothPath.cs:56-66`；纹理宽 2R 格、线性采样，
    // 第 2 格中心才完全不透明，约 0.04 R）。这一带不判。
    if (pathD > (OUTER_GRADIENT_SIZE / 2) * (1 - 0.04) && pathD < OUTER_GRADIENT_SIZE / 2) continue
    // 173：边框 / 体心的分界也在纹理里——纹理宽 W = 2·trunc(R) 格（R = 路径半径，物件 osu!px），第 i 格是 ColourAt(i / (W − 1))、格心在 u = (i + 0.5) / W；
    // 线性采样下颜色从最后一格边框（i_b = floor(0.2 (W − 1))）过渡到下一格，过渡带 u ∈ [(i_b + 0.5) / W, (i_b + 1.5) / W]（不正好落在 44.14 上）。这一带两侧 1.5 个设备像素不判。
    if (Math.abs(pathD - innerSplit.mid) <= innerSplit.half + 1.5 / (SCALE * k * DPR)) continue
    const p = shot.at(c.x, c.y + dy * k)
    if (pathD < OUTER_GRADIENT_SIZE / 2 - GRADIENT_THICKNESS) {
      expect(within(p, innerOfficial, 2), `距中线 ${pathD.toFixed(1)}（< 44.14）：${p} 应 ≈ ${innerOfficial.map((v) => v.toFixed(1))}（连击色 ÷ 5 与背景以 0.98 混合）`).toBe(true)
      sawInner++
    } else if (pathD < OUTER_GRADIENT_SIZE / 2) {
      expect(within(p, combo, 2), `距中线 ${pathD.toFixed(1)}（44.14–55.17）：${p} 应 ≈ 连击色 ${combo}`).toBe(true)
      sawBorder++
    } else {
      expect(within(p, bg, 2), `距中线 ${pathD.toFixed(1)}（> 55.17）：${p} 应是背景 ${bg.map((v) => v.toFixed(1))}，没有滑条体`).toBe(true)
      sawOutside++
    }
  }
  expect(sawInner, '内部区有读数').toBeGreaterThan(20)
  expect(sawBorder, '边框区有读数').toBeGreaterThan(10)
  expect(sawOutside, '外侧有读数').toBeGreaterThan(10)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 滑条 tick（`ArgonSliderScorePoint`）
// 拔线：副本里 `drawTick` 的内置分支把环改回白色（`color: 0xffffff`）或外径写成旧的 16 × 物件缩放——颜色与外径两处读数都红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E2 滑条 tick：外径 12 × Scale、边框宽 3 × Scale、边框是连击色、里面透明（露出滑条体）；出现 150 ms 淡入、600 ms 弹出到 1', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { toClient, k, u } = await startSliderPlay(page)
  // 第一个 tick 在 2500；出现 = 2500 − (250 + 0.66 × 1200 = 1042) = 1458。弹出走完（600 ms）之后 2200 才读（球在 x ≈ 156，离 tick（240）远）。
  await atTime(page, 1458 + 75)
  let slider = await sliderReading(page)
  expect(slider.ticks.length, '出现后 75 ms：两个 tick 里只有第一个已经出现').toBeGreaterThanOrEqual(1)
  const early = slider.ticks.find((t) => t.alpha > 0)!
  expect(early.alpha, '75 ms 淡入到一半').toBeCloseTo(0.5, 1)
  await atTime(page, 2200)
  slider = await sliderReading(page)
  const tick = slider.ticks[0]!
  expect(tick.kind).toBe('argon')
  expect(tick.alpha).toBeCloseTo(1, 6)
  expect(tick.scale).toBeCloseTo(1, 6)
  expect(tick.outerDiameterPx / (12 * u)).toBeCloseTo(1, 3)
  expect(tick.borderPx / (3 * u)).toBeCloseTo(1, 3)
  const combo = rgbOf(slider.argonBall!.fillTint)
  const interior = scaleRgb(combo, 0.98 / 5)
  const shot = await shoot(page)
  // 读 tick 中心这一行：环的像素 ≈ 连击色，环里面 ≈ 滑条体内部色。
  const centre = toClient(240, SLIDER.head.y)
  const outer = tick.outerDiameterPx // 画布像素 = CSS 像素
  const ringPixels: number[] = []
  const step = 1 / DPR
  for (let dx = -outer / 2 - 4; dx <= outer / 2 + 4; dx += step) {
    const p = shot.at(centre.x + dx, centre.y)
    if (within(p, combo, 16)) ringPixels.push(dx)
  }
  expect(ringPixels.length, '环上有连击色的像素').toBeGreaterThan(2)
  const left = Math.min(...ringPixels)
  const right = Math.max(...ringPixels)
  expect(right - left + step, `外径（读到 ${(right - left + step).toFixed(2)} 个 CSS 像素，应 ≈ 12 × Scale × 画布缩放 = ${outer.toFixed(2)}）`).toBeGreaterThan(outer - 1.5)
  expect(right - left + step).toBeLessThan(outer + 1.5)
  // 边框宽：从左缘起连续的环像素数。
  let run = 0
  for (let dx = left; dx <= right; dx += step) {
    if (within(shot.at(centre.x + dx, centre.y), combo, 16)) run++
    else break
  }
  const borderPx = run * step
  expect(borderPx, `边框宽（读到 ${borderPx.toFixed(2)}，应 ≈ 3 × Scale × 画布缩放 = ${(3 * u).toFixed(2)}）`).toBeGreaterThan(3 * u - 1)
  expect(borderPx).toBeLessThan(3 * u + 1)
  // 里面透明：中心像素是滑条体内部色，不是连击色、不是白。
  const mid = shot.at(centre.x, centre.y)
  expect(within(mid, interior, 6), `环心 ${mid} 应露出滑条体内部色 ≈ ${interior.map((v) => v.toFixed(0))}`).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 滑条球（`ArgonSliderBall`）
// 拔线：副本里 `ArgonBallView.update` 把填充精灵挂到会转的节点上（渐变随球转），或 `argonBallAngleDeg` 恒返回 0（球不转向）——反向段的方向与渐变两条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E3 滑条球：直径 110.345×Scale、白边 11.03×Scale、填充上沿连击色下沿 ÷ 1.5（渐变不随转向变）、箭头指向前进方向，折返之后掉头', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, k, u } = await startSliderPlay(page)

  for (const [label, tMs, dir] of [
    ['第一段（向右）', SLIDER.startMs + 300, 1],
    ['折返之后（向左）', SLIDER.startMs + SLIDER.spanMs + 300, -1],
  ] as const) {
    await atTime(page, tMs)
    const slider = await sliderReading(page)
    const ball = slider.argonBall!
    expect(ball.alpha, `${label}：球已淡入`).toBeCloseTo(1, 6)
    expect(ball.diameterPx / (OUTER_GRADIENT_SIZE * u), `${label}：读数直径`).toBeCloseTo(1, 3)
    expect(ball.borderPx / (GRADIENT_THICKNESS * u), `${label}：读数边框宽`).toBeCloseTo(1, 3)
    expect(ball.rotationDeg, `${label}：球的朝向`).toBeCloseTo(dir === 1 ? 0 : -180, 3)
    const combo = rgbOf(ball.fillTint)
    const shot = await shoot(page)
    const cx = box.left + slider.ballX
    const cy = box.top + slider.ballY
    const radius = (OUTER_GRADIENT_SIZE * u) / 2
    const step = 1 / DPR

    // 竖直扫过球心：第一段白色是上边框，最后一段白色是下边框；外径 = 两者外缘之间，边框宽 = 上边框的白色游程。
    let top = Number.NaN
    for (let dy = -radius - 6; dy <= 0; dy += step) {
      if (isWhite(shot.at(cx, cy + dy))) {
        top = dy
        break
      }
    }
    let bottom = Number.NaN
    for (let dy = radius + 6; dy >= 0; dy -= step) {
      if (isWhite(shot.at(cx, cy + dy))) {
        bottom = dy
        break
      }
    }
    expect(Number.isNaN(top) || Number.isNaN(bottom), `${label}：上下边框都读得到`).toBe(false)
    const diameter = bottom - top + step
    expect(diameter, `${label}：像素直径 ${diameter.toFixed(2)}，应 ≈ ${(OUTER_GRADIENT_SIZE * u).toFixed(2)}`).toBeGreaterThan(OUTER_GRADIENT_SIZE * u - 2)
    expect(diameter).toBeLessThan(OUTER_GRADIENT_SIZE * u + 2)
    let run = 0
    for (let dy = top; dy <= 0; dy += step) {
      if (isWhite(shot.at(cx, cy + dy))) run++
      else break
    }
    const border = run * step
    expect(border, `${label}：像素边框宽 ${border.toFixed(2)}，应 ≈ ${(GRADIENT_THICKNESS * u).toFixed(2)}`).toBeGreaterThan(GRADIENT_THICKNESS * u - 1.5)
    expect(border).toBeLessThan(GRADIENT_THICKNESS * u + 1.5)

    // 渐变：离球心水平偏移 0.45 r（在方向箭头之外），取外径 25% 与 75% 处的行；竖向渐变 上 ×1 → 下 ×1/1.5，所以这两行是 1 − (1/3) × 0.25 与 1 − (1/3) × 0.75。
    const gx = cx + 0.45 * radius
    const upper = shot.at(gx, cy - radius + 0.25 * 2 * radius)
    const lower = shot.at(gx, cy - radius + 0.75 * 2 * radius)
    expect(within(upper, scaleRgb(combo, 1 - (1 / 3) * 0.25), 7), `${label}：上行 ${upper} 应 ≈ 连击色 × ${(1 - 0.25 / 3).toFixed(3)}`).toBe(true)
    expect(within(lower, scaleRgb(combo, 1 - (1 / 3) * 0.75), 7), `${label}：下行 ${lower} 应 ≈ 连击色 × ${(1 - 0.75 / 3).toFixed(3)}（渐变方向不随球转向变）`).toBe(true)

    // 箭头方向：球心这一行（dy = 0）上，`>` 形箭头只在尖端一侧有白像素（缺口一侧是空的）。
    let sum = 0
    let count = 0
    for (let dx = -0.6 * radius; dx <= 0.6 * radius; dx += step) {
      if (isWhite(shot.at(cx + dx, cy))) {
        sum += dx
        count++
      }
    }
    expect(count, `${label}：球心行上读到箭头的白像素`).toBeGreaterThan(2)
    expect(Math.sign(sum / count), `${label}：箭头尖端朝 ${dir === 1 ? '右（前进方向）' : '左（前进方向）'}`).toBe(dir)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 折返箭头（`ArgonReverseArrow`）与层序
// 拔线：副本里 `ArrowSlot.updateArgon` 把胶囊宽高写成 `20 × 40`（对调）或 `acquireSlider` 里把箭头槽挪到 `partsContainer` 最上面（盖住球）——胶囊尺寸、「球盖住箭头」两条红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E4 折返箭头：40×20 的白色胶囊 + 连击色 ÷ 5 的双箭头；待命循环 300 ms 一周（周期起点 35 ms 缩放 1.3、边饰 −12）；尾端箭头指向路径内侧、头端指向沿路径正向', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, k, u } = await startSliderPlay(page)
  // 折返 0 出现 = 2000 − 1200 = 800；蛇形生长默认开启，淡入延后 P / 3 = 400 再 150 ms ⇒ 1350 起不透明。2000 = 800 + 4 × 300，循环相位 0。
  await atTime(page, 2000)
  let slider = await sliderReading(page)
  let arrow = slider.arrows.find((a) => a.repeatIndex === 0)!
  expect(arrow, '折返 0 在场').toBeTruthy()
  expect(arrow.kind).toBe('argon')
  expect(arrow.alpha).toBeCloseTo(1, 6)
  expect(arrow.mainScale, '循环相位 0：缩放 1').toBeCloseTo(1, 6)
  expect(arrow.edgeX, '循环相位 0：边饰位移 0').toBeCloseTo(0, 6)
  expect(Math.abs(arrow.rotationRad), '尾端（偶数序号）的箭头指向路径内侧 = 向左').toBeCloseTo(Math.PI, 6)
  const combo = rgbOf((await sliderReading(page)).argonBall?.fillTint ?? 0)
  expect(arrow.iconTint, '双箭头图标是连击色 Darken(4)（÷ 5）').toBe((Math.round(combo[0] / 5) << 16) | (Math.round(combo[1] / 5) << 8) | Math.round(combo[2] / 5))
  const shot = await shoot(page)
  const ax = box.left + arrow.x
  const ay = box.top + arrow.y
  const step = 1 / DPR
  // 胶囊高：在图标之外（水平偏移 9 个物件 osu!px，仍在胶囊的直段内）竖直读白色游程，应 = 20 × Scale × 画布缩放。
  const sx = ax + 9 * u
  let yTop = Number.NaN
  let yBottom = Number.NaN
  for (let dy = -16 * u; dy <= 16 * u; dy += step) {
    if (isWhite(shot.at(sx, ay + dy))) {
      if (Number.isNaN(yTop)) yTop = dy
      yBottom = dy
    }
  }
  expect(yBottom - yTop + step, `胶囊高（读到 ${(yBottom - yTop + step).toFixed(2)}，应 ≈ ${(20 * u).toFixed(2)}）`).toBeGreaterThan(20 * u - 1.5)
  expect(yBottom - yTop + step).toBeLessThan(20 * u + 1.5)
  // 胶囊宽：中心行上，白色像素的最左与最右（限在 ±24 个物件 osu!px 内，避开边饰）≈ 40 × Scale × 画布缩放。
  let xLeft = Number.NaN
  let xRight = Number.NaN
  for (let dx = -24 * u; dx <= 24 * u; dx += step) {
    if (isWhite(shot.at(ax + dx, ay))) {
      if (Number.isNaN(xLeft)) xLeft = dx
      xRight = dx
    }
  }
  expect(xRight - xLeft + step, `胶囊宽（读到 ${(xRight - xLeft + step).toFixed(2)}，应 ≈ ${(40 * u).toFixed(2)}）`).toBeGreaterThan(40 * u - 2)
  expect(xRight - xLeft + step).toBeLessThan(40 * u + 2)
  // 图标：胶囊中心 16×16 范围里有比白色深的像素（连击色 ÷ 5 一路），且最暗的一个不比连击色 ÷ 5 亮出太多。
  let darkest: Rgb = [255, 255, 255]
  for (let dx = -8 * u; dx <= 8 * u; dx += step) {
    for (let dy = -8 * u; dy <= 8 * u; dy += step) {
      const p = shot.at(ax + dx, ay + dy)
      if (p[0] + p[1] + p[2] < darkest[0] + darkest[1] + darkest[2]) darkest = p
    }
  }
  expect(within(darkest, scaleRgb(combo, 1 / 5), 60), `图标最暗的像素 ${darkest} 应接近连击色 ÷ 5 = ${scaleRgb(combo, 1 / 5).map((v) => v.toFixed(0))}`).toBe(true)

  // 循环的 35 ms 处：2035 ⇒ 缩放 1.3、边饰 −12；2185（相位 185）⇒ 第二段 (185 − 35) / 250 = 0.6，Out(0.6) = 0.84 ⇒ 缩放 1.3 − 0.3 × 0.84 = 1.048，边饰 −12 + 12 × 0.84 = −1.92。
  await atTime(page, 2035)
  arrow = (await sliderReading(page)).arrows.find((a) => a.repeatIndex === 0)!
  expect(arrow.mainScale).toBeCloseTo(1.3, 3)
  expect(arrow.edgeX).toBeCloseTo(-12, 2)
  await atTime(page, 2185)
  arrow = (await sliderReading(page)).arrows.find((a) => a.repeatIndex === 0)!
  expect(arrow.mainScale).toBeCloseTo(1.048, 3)
  expect(arrow.edgeX).toBeCloseTo(-1.92, 2)

  // 头端（奇数序号）：折返 1 在 2000 出现，之后指向沿路径正向（向右）。
  await atTime(page, 2300)
  slider = await sliderReading(page)
  const head = slider.arrows.find((a) => a.repeatIndex === 1)!
  expect(head, '折返 1 在场').toBeTruthy()
  expect(head.rotationRad, '头端箭头指向沿路径正向 = 向右').toBeCloseTo(0, 6)
  expect(k).toBeGreaterThan(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E5 层序（同一像素的叠放）：滑条头盖住折返箭头，滑条球盖住折返箭头', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, toClient, u } = await startSliderPlay(page)

  // 头 > 箭头：折返 1 在头的位置，出现 = 2000（淡入 150 ms）。2100 时箭头 alpha = 100 / 150 = 2/3，白色胶囊（半宽 20 × 此刻缩放 1.164 个物件局部单位）盖在头圈的这一点上。
  // 头在上 ⇒ 这一点是头圈的暗色（连击色 ÷ 5 一路，至少一个通道远低于 255）；箭头在上 ⇒ 2/3 的白混进来，每个通道都 ≥ 0.667 × 255 = 170。
  // 读点：头圈中心左侧 14 个物件局部单位（× u 是画布像素），在胶囊直段内、在双箭头图标（半宽 8 × 1.164）之外。
  // 不读右侧：滑条球 2000 起从头的位置出发（0.28 px/ms），2100 时球心在头右侧 28 osu!px = 56 个局部单位、半径 55.17，右侧 +14 处被球盖住——
  // 读到的是球的填充（189,72,52），不是头圈，箭头无论在头之上还是之下都读不出来（GPU 下的探针里，上一版的「读右侧 14、比 2000 与 2100 两个时刻」就栽在这里）。
  // 球左缘在头右侧 0.83 个局部单位，左侧 −14 处在球外；下面显式断言这一点，防止以后球的出场方式变了而读点悄悄失效。
  const p = toClient(SLIDER.head.x, SLIDER.head.y)
  await atTime(page, 2100)
  const slider = await sliderReading(page)
  const arrow = slider.arrows.find((a) => a.repeatIndex === 1)!
  expect(arrow.alpha, '2100 时折返 1 已经出现一部分').toBeGreaterThan(0.5)
  const readX = p.x - 14 * u
  const ballLeft = box.left + slider.ballX - (OUTER_GRADIENT_SIZE / 2) * u
  expect(ballLeft, '读点在滑条球之外（球不盖住它，读到的才是头与箭头的叠放）').toBeGreaterThan(readX + 2)
  const after = (await shoot(page)).at(readX, p.y)
  expect(Math.min(...after), `滑条头在箭头之上：头圈内这一点 ${after} 应是头圈的暗色（箭头在上会混进 2/3 的白，各通道 ≥ 170）`).toBeLessThan(120)

  // 球 > 箭头：球走到折返 0（3071.43）时与箭头重合。读球心右侧 18 个物件 osu!px 处（在胶囊范围内、方向箭头之外）：球在上是填充渐变色（不是白）。
  await atTime(page, SLIDER.startMs + SLIDER.spanMs)
  const s2 = await sliderReading(page)
  const combo = rgbOf(s2.argonBall!.fillTint)
  const bx = box.left + s2.ballX + 18 * u
  const by = box.top + s2.ballY
  const px = (await shoot(page)).at(bx, by)
  expect(isWhite(px), `球在箭头之上：重合处 ${px} 不应是白色（胶囊的白）`).toBe(false)
  expect(within(px, scaleRgb(combo, 1 - 0.5 / 3), 22), `球在箭头之上：重合处 ${px} 应是球的填充 ≈ 连击色 × 0.833`).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 转盘（`ArgonSpinner`）：真实输入转起来，读渲染器每帧写进去的环弧 / 进度弧 / bonus 读数
// 拔线：副本里 `ArgonSpinnerAnimator.step` 把环弧的目标恒写成未完成的 0.31 / 0.02，或 `drawProgressArcs` 不隐藏背景——完成后的两条断言红。
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E6 转盘：完成度到 1 之后环弧向 0.50 / 0.044 逐帧单调逼近，进度弧背景隐藏；bonus 读数出现（整数分或 MAX）；盘与刻度在场', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, spinOsz(), '17f-spin')
  await startSampler(page)
  await seekToTrackTime(page, SPIN_MAP.startMs + 100)
  const centre = toClient(256, 192)
  // 1300–6900 以 420 rpm 转（7 转 / 秒）：需要圈数 ≈ 17，转够之后还有 bonus 圈。最后暂停。
  await driveSpinner(page, { cx: centre.x, cy: centre.y, r: 120, startMs: 1300, phases: [{ untilMs: 6900, rpm: 420 }], pauseAtEnd: true })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  const samples = (await stopSampler(page)).filter((s: OsuFeedbackSnapshot) => s.spinners[0]?.argon)
  await hidePauseMenuForPixels(page)
  // 下面三处下限（样本 > 30、开始转之前 > 3、过渡帧 > 4）按 `--gpu` 下（RDP 会话 rAF 约 32 Hz）的实测留余量：样本 187、开始前 6、过渡 13（2026-11-10）。
  // 软件渲染下帧率掉到约 5 Hz，读不到这么多样本——这个 spec 要带 `--gpu` 跑（tools/local/README.md），不为软件渲染放宽。
  test.info().annotations.push({ type: 'e6-samples', description: `n=${samples.length} before=${samples.filter((x) => x.trackTimeMs < 1290).length}` })
  expect(samples.length, '有转盘读数的样本').toBeGreaterThan(30)
  const argon = (s: OsuFeedbackSnapshot) => s.spinners[0]!.argon!

  // 开始转之前：环弧 0.31 / 0.02，进度弧背景可见。
  const before = samples.filter((s) => s.trackTimeMs < 1290)
  expect(before.length).toBeGreaterThan(3)
  for (const s of before) {
    expect(argon(s).ringFill).toBeCloseTo(0.31, 6)
    expect(argon(s).ringInnerRadius).toBeCloseTo(0.02, 6)
    expect(argon(s).progressBackgroundVisible).toBe(true)
    expect(argon(s).tickCount).toBe(25)
  }
  // 转够之后：背景隐藏；环弧收敛到 0.50 / 0.044。
  const last = samples[samples.length - 1]!
  expect(argon(last).progressBackgroundVisible, '完成后进度弧背景隐藏').toBe(false)
  expect(argon(last).ringFill, '完成后弧长 → 0.50').toBeGreaterThan(0.49)
  expect(argon(last).ringInnerRadius, '完成后内径 → 0.044').toBeGreaterThan(0.043)
  // 过渡是逐帧单调逼近（DampContinuously(40)），不是跳变：相邻样本的增量不超过 (0.5 − 0.31) × (1 − 0.5^(Δt / 40))（+ 浮点余量）；同一帧重复读到的样本 Δt = 0。
  let transitions = 0
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i]!.trackTimeMs - samples[i - 1]!.trackTimeMs
    const delta = argon(samples[i]!).ringFill - argon(samples[i - 1]!).ringFill
    expect(delta, `t=${samples[i]!.trackTimeMs.toFixed(0)}：环弧弧长不回退`).toBeGreaterThanOrEqual(-1e-9)
    if (dt > 0) expect(delta, `t=${samples[i]!.trackTimeMs.toFixed(0)}：一帧（${dt.toFixed(1)} ms）的增量`).toBeLessThanOrEqual((0.5 - 0.31) * (1 - Math.pow(0.5, dt / 40)) + 1e-6)
    if (delta > 1e-4) transitions++
  }
  test.info().annotations.push({ type: 'e6-transitions', description: String(transitions) })
  expect(transitions, '过渡跨了多帧').toBeGreaterThan(4)
  // bonus 读数：转够 + 2 圈之后每多一圈出现整数分（50 的倍数）或 MAX。
  const bonus = samples.filter((s) => argon(s).bonusAlpha > 0)
  expect(bonus.length, '出现过 bonus 读数').toBeGreaterThan(0)
  for (const s of bonus) expect(argon(s).bonusText, 'bonus 文字：50 的倍数的整数分，或 MAX').toMatch(/^(MAX|[1-9]\d*0)$/)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
