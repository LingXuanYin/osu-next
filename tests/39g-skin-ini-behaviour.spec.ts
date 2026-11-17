// 39g：`skin.ini` 的行为语义（官方 `pinned-b11b274d`）经真实入口的端到端：首页 → 设置页导入自造 `.osk` → 选歌页导入自造 `.osz` → 开始 → 游玩。
//
// 每个键一对「开 / 关」：关的那一局的皮肤只在这个键上与「没声明」的那一局不同（`CursorCentre` 的关局另外关了 `CursorRotate`，理由见下）；
// 没声明就是官方缺省（这些键缺省都是开）。断言读两类东西，都不是公式副本：
//   - 钩子（渲染器这一帧真正写进 Pixi 节点的值）：`__owOsuCursorLayer`（光标、拖尾）、`__owOsuFeedback`（滑条球的帧 / 着色、滑条体颜色）；
//   - 真实画布截图的像素（`page.screenshot()` 解码）：纯色贴图，位置 / 尺寸 / 转角 / 颜色靠某种颜色的像素量出来。
// 期望值只来自本文件自己写的官方公式（出处注在每处旁边），不 import 产品里被测的曲线函数。
//
// 光标族（`LegacyCursor.cs` / `LegacyCursorTrail.cs` / `OsuCursor.cs:116-126`）：
//   CursorExpand 关 → 按下不放大，开 → 100 ms 放大到 1.3 倍（`LegacyCursor.cs:16`、`:60-64`，`OsuCursor.cs:121-123`）；
//   CursorRotate 开 → `cursor` 图每 10 秒顺时针一圈（`:14`、`:54-58`）；CursorCentre 开 → 两张图以中心为原点，关 → 以左上角为原点（`:34`、`:43`）；
//   CursorTrailRotate 开 → 拖尾的片取光标图当前的转角，关 → 不转（`LegacyCursorTrail.cs:37`，`OsuCursorContainer.cs:94`）。
//   CursorCentre 关的那一局同时关了 CursorRotate：圆盘绕左上角转起来的话，一行像素量不出它的范围；这一局与「只关 CursorRotate」那一局只差 CursorCentre。
// 滑条球 / 滑条体 / 命中圈（`LegacySliderBall.cs`、`LegacySliderBody.cs`、`LegacyMainCirclePiece.cs:119-122`）：
//   SliderBall 色、AllowSliderBallTint（球吃连击色）、逐帧（sliderb0、sliderb1……按球速给的帧长轮播，`:48`、`:118-127`）、SliderBorder 色与 SliderTrackOverride 色（滑条体）、
//   HitCircleOverlayAboveNumber（overlay 压住数字）；一局里同时声明的几个键各有各的观测点（球心像素、边框带像素、体心像素、圈心有没有字形），互不干扰。
// LayeredHitSounds（`LegacySkinTransformer.cs:31-33`）：`= 0` 时 `isLayered` 的 hitnormal 不响，whistle 照响；没声明时两个都响。数 `AudioBufferSourceNode.start()`。
//
// 官方没有消费方、因此不实现的键（`SliderBallFlip`、`SpinnerFadePlayfield`）不在这里：见 `.scratch/rebuild/lane-reports-2026-10-01/39g-evidence/rules.md`。
//
// 拔线：每个键的先红后绿由节点单测满足（`src/modes/osu/OsuPlayfieldRenderer.skinIni.test.mts`、`src/audio/SamplePlayer.test.mts`）；这里的端到端只证明接线与像素。

import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { DEFAULT_DIM_LEVEL } from '../src/screens/background/backgroundVisuals.ts'
import type { OsuCursorReading } from '../src/modes/osu/osuCursorLayer.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { disableBreakLighten, importSkinViaSettings } from './helpers/catch19f-page'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { hitObjectScale, pressZAt, readFeedbackAt, type OsuFeedbackSnapshot } from './helpers/osu17b-fixtures'
import { decodePng } from './helpers/skin39d'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { BALL_GREYS, CURSOR_COLOUR, CURSOR_DISC_PX, LAYERED_MAP, OBJECTS_MAP, OVERLAY_RGB, buildSkinOsk39f, cursorOsz, cursorSkinFiles, layeredOsz, objectsOsz, objectsSkinFiles } from './helpers/skin39g'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(120_000)

type Rgb = readonly [number, number, number]
type Img = ReturnType<typeof decodePng>

// ---------------------------------------------------------------------------------------------
// 页面侧
// ---------------------------------------------------------------------------------------------

interface Play {
  readonly box: { left: number; top: number; width: number; height: number }
  /** osu 像素 → 页面（client）像素。 */
  readonly toClient: (x: number, y: number) => { x: number; y: number }
  /** 1 个 osu 像素 = 多少页面像素。 */
  readonly k: number
}

/** 首页 → 设置里导入 .osk → 选歌导入 .osz → 开始 → 等到时钟真正在走，再等画布尺寸落定。 */
async function startPlay(page: Page, osk: Buffer, osz: Buffer, name: string): Promise<Play> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page) // 开局暂停后要等背景 dim 到 0.7（`pauseNow`）：首个物件晚的夹具在开场之前算间奏，dim 停在 0.4
  await importSkinViaSettings(page, osk, `${name}.osk`)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400) // `ResizeObserver` 对画布尺寸的追加纠正是异步的
  await waitForNextRenderFrame(page)
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return {
    box,
    k: transform.scale,
    toClient: (x, y) => {
      const p = transform.toCanvas(x, y)
      return { x: box.left + p.x, y: box.top + p.y }
    },
  }
}

/** 暂停（Esc）并把暂停菜单藏起来（`opacity: 0`，不动它的显示与布局）；等背景 dim 走到默认值，之后截图的背景是稳定的。 */
async function pauseNow(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owBackdropState?: () => { dim: number } }).__owBackdropState?.().dim ?? Number.NaN), {
      timeout: 10000,
      message: '背景的 dim 应过渡到默认值（缺 __owBackdropState 钩子时读到 NaN）',
    })
    .toBe(DEFAULT_DIM_LEVEL)
}

/** 暂停态 seek 到 `ms`（钩子回报的谱面时刻在 ±2 ms 内才算落定，最多重读 3 次）。 */
async function seekPausedAt(page: Page, ms: number): Promise<OsuFeedbackSnapshot> {
  return readFeedbackAt(
    page,
    async (t) => {
      await seekToTrackTime(page, t)
      await waitForNextRenderFrame(page)
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
    },
    ms,
  )
}

/** 把指针停到舞台右上角的边距里（官方 4:3 窗口之外，没有任何物件），等光标拖尾淡完再读像素。 */
async function parkMouse(page: Page, play: Play): Promise<void> {
  await page.mouse.move(play.box.left + play.box.width - 30, play.box.top + 30)
  await page.waitForTimeout(800)
  await waitForNextRenderFrame(page)
}

async function shot(page: Page, name: string): Promise<Img> {
  const png = await page.screenshot()
  const dir = process.env.OW_39G_SHOTS
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${name}.png`), png)
  }
  return decodePng(png)
}

async function cursorHook(page: Page): Promise<OsuCursorReading> {
  const reading = await page.evaluate(() => (window as unknown as { __owOsuCursorLayer?: () => unknown }).__owOsuCursorLayer?.() ?? null)
  expect(reading, '钩子 __owOsuCursorLayer 应存在（渲染器已构造）').not.toBeNull()
  return reading as OsuCursorReading
}

// ---------------------------------------------------------------------------------------------
// 像素测量
// ---------------------------------------------------------------------------------------------

function rgbAt(img: Img, x: number, y: number): Rgb {
  const [r, g, b] = img.getPixel(Math.round(x), Math.round(y))
  return [r, g, b]
}

/** 以 (x, y) 为中心的 3 × 3 平均。 */
function meanRgbAt(img: Img, x: number, y: number): Rgb {
  const sum = [0, 0, 0]
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const p = rgbAt(img, x + dx, y + dy)
      for (let i = 0; i < 3; i++) sum[i]! += p[i]!
    }
  }
  return [sum[0]! / 9, sum[1]! / 9, sum[2]! / 9]
}

function expectRgb(got: Rgb, want: Rgb, tol: number, label: string): void {
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(got[i]! - want[i]!), `${label}：通道 ${i}，读到 ${got.map((v) => v.toFixed(0)).join(',')}，应为 ${want.map((v) => v.toFixed(0)).join(',')}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
  }
}

const closeTo =
  (rgb: Rgb, tol = 60) =>
  (p: readonly number[]): boolean =>
    Math.abs(p[0]! - rgb[0]) <= tol && Math.abs(p[1]! - rgb[1]) <= tol && Math.abs(p[2]! - rgb[2]) <= tol

/** 窗口 [cx ± half] × [cy ± half] 里满足谓词的像素的外接框与中心（颜色质心）；一个都没有为 null。 */
function scanBox(img: Img, cx: number, cy: number, half: number, pred: (p: readonly number[]) => boolean): { minX: number; maxX: number; minY: number; maxY: number; meanX: number; meanY: number; count: number } | null {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let sx = 0
  let sy = 0
  let count = 0
  const x0 = Math.max(0, Math.floor(cx - half))
  const x1 = Math.min(img.width - 1, Math.ceil(cx + half))
  const y0 = Math.max(0, Math.floor(cy - half))
  const y1 = Math.min(img.height - 1, Math.ceil(cy + half))
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!pred(img.getPixel(x, y))) continue
      count++
      sx += x
      sy += y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return count === 0 ? null : { minX, maxX, minY, maxY, meanX: sx / count, meanY: sy / count, count }
}

function note(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value })
}

// ---------------------------------------------------------------------------------------------
// 光标族
// ---------------------------------------------------------------------------------------------

interface CursorFlags {
  readonly expand: boolean
  readonly rotate: boolean
  readonly centre: boolean
  readonly trailRotate: boolean
}

interface CursorRun {
  readonly play: Play
  /** 静止光标的两次读数与截图（相隔约 1.4 s）。 */
  readonly rest: { readonly at: { x: number; y: number }; readonly h0: OsuCursorReading; readonly s0: Img; readonly h1: OsuCursorReading; readonly s1: Img }
  /** 来回扫过一段之后立刻读：拖尾的片。 */
  readonly sweep: OsuCursorReading
  /** 按住鼠标 400 ms 后的读数与截图。 */
  readonly pressed: { readonly h: OsuCursorReading; readonly s: Img }
}

/** 光标探针：到舞台中央静止 → 扫一段拖尾 → 回中央、等拖尾淡完 → 按住。全程真实鼠标，不暂停。 */
async function cursorProbe(page: Page, ini: Record<string, string | number>, name: string): Promise<CursorRun> {
  const play = await startPlay(page, buildSkinOsk39f(cursorSkinFiles(), { general: ini }), cursorOsz(), name)
  const at = play.toClient(256, 192)
  await page.mouse.move(at.x - 100, at.y - 80)
  await page.mouse.move(at.x, at.y, { steps: 6 })
  await page.waitForTimeout(900) // 拖尾（旧版 500 ms，墙钟）淡完
  const h0 = await cursorHook(page)
  const s0 = await shot(page, `${name}-rest0`)
  await page.waitForTimeout(1400)
  const h1 = await cursorHook(page)
  const s1 = await shot(page, `${name}-rest1`)
  await page.mouse.move(at.x - 180, at.y + 120)
  await page.mouse.move(at.x, at.y, { steps: 10 })
  const sweep = await cursorHook(page)
  await shot(page, `${name}-sweep`)
  await page.waitForTimeout(900)
  await page.mouse.down()
  await page.waitForTimeout(400)
  const h = await cursorHook(page)
  const s = await shot(page, `${name}-pressed`)
  await page.mouse.up()
  return { play, rest: { at, h0, s0, h1, s1 }, sweep, pressed: { h, s } }
}

const isDisc = (p: readonly number[]): boolean => closeTo(CURSOR_COLOUR.disc)(p) || closeTo(CURSOR_COLOUR.marker)(p)
const isMarker = closeTo(CURSOR_COLOUR.marker)

/** 圆盘在截图里的外接框（洋红圆盘与绿色记号一起，都在圆内）。 */
function discBox(img: Img, run: CursorRun) {
  const box = scanBox(img, run.rest.at.x, run.rest.at.y, CURSOR_DISC_PX * run.play.k * 1.6, isDisc)
  expect(box, '截图里找得到光标圆盘').not.toBeNull()
  return box!
}

/** 绿色记号相对于圆盘中心的方位（弧度，屏幕坐标：x 向右、y 向下，顺时针为正）。 */
function markerAngle(img: Img, run: CursorRun, centre: { x: number; y: number }): number {
  const m = scanBox(img, centre.x, centre.y, CURSOR_DISC_PX * run.play.k, isMarker)
  expect(m, '截图里找得到圆盘上的绿色记号').not.toBeNull()
  return Math.atan2(m!.meanY - centre.y, m!.meanX - centre.x)
}

/** 把角度差折到 (−π, π]。 */
function wrap(a: number): number {
  let r = a
  while (r > Math.PI) r -= 2 * Math.PI
  while (r <= -Math.PI) r += 2 * Math.PI
  return r
}

function expectCursor(run: CursorRun, flags: CursorFlags): void {
  const { play, rest, sweep, pressed } = run
  const k = play.k
  const w = CURSOR_DISC_PX
  const legacy0 = rest.h0.cursor.legacy
  const legacy1 = rest.h1.cursor.legacy
  expect(legacy0, '皮肤带 cursor.png：画的是旧版光标').not.toBeNull()
  expect(rest.h0.cursor.visible, '光标在画').toBe(true)

  // CursorCentre（`LegacyCursor.cs:34`、`:43`）：钩子读两张精灵的原点；像素读圆盘相对光标位置的外接框（静止、没按下、CursorRotate 关时圆盘不动）。
  expect(legacy0!.anchor, `CursorCentre ${flags.centre ? '开' : '关'}：精灵原点`).toBe(flags.centre ? 0.5 : 0)
  if (!flags.rotate) {
    const box = discBox(rest.s0, run)
    const tol = 5
    if (flags.centre) {
      expect(Math.abs((box.minX + box.maxX) / 2 - rest.at.x), 'CursorCentre 开：圆盘以光标为中心（x）').toBeLessThanOrEqual(tol)
      expect(Math.abs((box.minY + box.maxY) / 2 - rest.at.y), 'CursorCentre 开：圆盘以光标为中心（y）').toBeLessThanOrEqual(tol)
    } else {
      expect(Math.abs(box.minX - rest.at.x), 'CursorCentre 关：圆盘左缘在光标上（x）').toBeLessThanOrEqual(tol)
      expect(Math.abs(box.minY - rest.at.y), 'CursorCentre 关：圆盘上缘在光标上（y）').toBeLessThanOrEqual(tol)
    }
    expect(Math.abs(box.maxX - box.minX + 1 - w * k), `圆盘直径 ${w} × ${k.toFixed(3)}`).toBeLessThanOrEqual(tol)
  }

  // CursorRotate（`LegacyCursor.cs:14`、`:54-58`）：转角钩子；两次读数相隔 Δt（读数自带的谱面时刻）⇒ 2π × Δt / 10000。像素读记号方位的变化。
  const dt = rest.h1.trackTimeMs - rest.h0.trackTimeMs
  const dRot = legacy1!.rotationRad - legacy0!.rotationRad
  expect(dt, '两次读数之间谱面时间走了').toBeGreaterThan(500)
  if (flags.rotate) {
    expect(Math.abs(dRot - (2 * Math.PI * dt) / 10000), `CursorRotate 开：转角增量 ${dRot.toFixed(4)} 应为 2π × ${dt.toFixed(0)} / 10000`).toBeLessThanOrEqual(0.01)
    const a0 = markerAngle(rest.s0, run, rest.at)
    const a1 = markerAngle(rest.s1, run, rest.at)
    // 截图与读数不是同一刻（截图耗时几十到一百多毫秒 ≈ 0.1 rad）：容差放宽，但「转了约 dRot」与「没转」差得远。
    expect(Math.abs(wrap(a1 - a0) - dRot), `CursorRotate 开：记号方位变化 ${wrap(a1 - a0).toFixed(3)} 应约为 ${dRot.toFixed(3)}`).toBeLessThanOrEqual(0.3)
  } else {
    expect(legacy0!.rotationRad, 'CursorRotate 关：转角恒为 0').toBe(0)
    expect(legacy1!.rotationRad).toBe(0)
    const a0 = markerAngle(rest.s0, run, flags.centre ? rest.at : { x: rest.at.x + (w * k) / 2, y: rest.at.y + (w * k) / 2 })
    const a1 = markerAngle(rest.s1, run, flags.centre ? rest.at : { x: rest.at.x + (w * k) / 2, y: rest.at.y + (w * k) / 2 })
    expect(Math.abs(wrap(a1 - a0)), 'CursorRotate 关：记号方位不变').toBeLessThanOrEqual(0.05)
    expect(Math.abs(a0), '没转：记号在圆盘右缘（方位 0）').toBeLessThanOrEqual(0.1)
  }

  // CursorTrailRotate（`LegacyCursorTrail.cs:37`；转角取光标图当前的转角，`OsuCursorContainer.cs:94`）：拖尾的每一片读它的 rotation。
  const parts = sweep.trail.parts
  expect(parts.length, '扫过一段之后拖尾有片').toBeGreaterThan(5)
  const cursorRot = sweep.cursor.legacy!.rotationRad
  if (flags.rotate) expect(cursorRot, '光标转角已经离开 0（否则分不出拖尾转没转）').toBeGreaterThan(0.5)
  for (const p of parts) {
    expect(Math.abs(p.rotationRad - (flags.trailRotate ? cursorRot : 0)), `CursorTrailRotate ${flags.trailRotate ? '开：片的转角 = 光标转角' : '关：片不转'}`).toBeLessThanOrEqual(1e-6)
    // 有 cursormiddle：不是分离拖尾，原点固定为中心，不看 CursorCentre（`LegacyCursorTrail.cs:44-56`）。
    expect(p.anchor).toBe(0.5)
  }

  // CursorExpand（`OsuCursor.cs:121-123`、`LegacyCursor.cs:16`、`:60-64`）：按住 400 ms 后，开 → 1.3 倍，关 → 不放大；像素读圆盘的实际宽度。
  const expandWant = flags.expand ? 1.3 : 1
  expect(Math.abs(pressed.h.cursor.expandScale - expandWant), `CursorExpand ${flags.expand ? '开' : '关'}：按下后放大倍数`).toBeLessThanOrEqual(0.01)
  const pressedBox = scanBox(pressed.s, rest.at.x, rest.at.y, CURSOR_DISC_PX * k * 2, isDisc)
  expect(pressedBox, '按下后的截图里找得到圆盘').not.toBeNull()
  expect(Math.abs(pressedBox!.maxX - pressedBox!.minX + 1 - w * k * expandWant), `按下后圆盘的实际宽度应为 ${w} × ${expandWant} × ${k.toFixed(3)}`).toBeLessThanOrEqual(6)
  note('cursor-pressed-width', `${(pressedBox!.maxX - pressedBox!.minX + 1).toFixed(1)} px（期望 ${(w * k * expandWant).toFixed(1)}）`)
}

const CURSOR_CASES: ReadonlyArray<{ readonly name: string; readonly ini: Record<string, string | number>; readonly flags: CursorFlags }> = [
  { name: 'cursor-default', ini: {}, flags: { expand: true, rotate: true, centre: true, trailRotate: true } },
  { name: 'cursor-expand0', ini: { CursorExpand: 0 }, flags: { expand: false, rotate: true, centre: true, trailRotate: true } },
  { name: 'cursor-rotate0', ini: { CursorRotate: 0 }, flags: { expand: true, rotate: false, centre: true, trailRotate: true } },
  { name: 'cursor-centre0', ini: { CursorCentre: 0, CursorRotate: 0 }, flags: { expand: true, rotate: false, centre: false, trailRotate: true } },
  { name: 'cursor-trailrotate0', ini: { CursorTrailRotate: 0 }, flags: { expand: true, rotate: true, centre: true, trailRotate: false } },
]

for (const c of CURSOR_CASES) {
  test(`光标族 ${c.name}：${JSON.stringify(c.ini)}（没声明的键取官方缺省：开）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    const run = await cursorProbe(page, c.ini, c.name)
    expectCursor(run, c.flags)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------
// 滑条球 / 滑条体 / 命中圈
// ---------------------------------------------------------------------------------------------

const COMBO: Rgb = [12, 140, 36] // buildSkinOsk39f 写的 Combo1
/** 圈半径（osu 像素）：`LegacyRulesetExtensions.cs:46-60`，CS 5。 */
const CIRCLE_RADIUS_OSU = 64 * hitObjectScale(5)

/** 官方 `LegacySliderBody.cs:27-44` 的体心颜色（sRGB 直接插值，通道 0..255）：`Darken(0.1)` → `lighten(accent, 0.5)`，中心线 t = 1（173 起按路径纹理着色，不再离散成带）；再以 0.7 的不透明度叠在背景上。 */
function bodyCentreOver(accent: Rgb, bg: Rgb): Rgb {
  const lighten = (c: number): number => Math.min(1, (c / 255) * (1 + 0.5 * 0.25) + 0.25) * 255
  const t = 1
  const body = accent.map((c) => c / 1.1 + t * (lighten(c) - c / 1.1))
  return [0, 1, 2].map((i) => bg[i]! + 0.7 * (body[i]! - bg[i]!)) as unknown as Rgb
}

interface ObjectsRun {
  readonly play: Play
  /** 圈心 40 × 40 里有多少个字形像素（白）：overlay 压在数字之上时为 0。 */
  readonly glyphPixels: number
  /** 圈心像素（3 × 3 平均）。 */
  readonly circleCentre: Rgb
  /** 三个时刻的球读数与球心像素。 */
  readonly balls: ReadonlyArray<{ readonly slider: OsuFeedbackSnapshot['sliders'][number]; readonly pixel: Rgb }>
  readonly body: { readonly border: readonly [Rgb, Rgb]; readonly centre: Rgb; readonly bg: Rgb }
  /** 淡出中：整体 alpha 滤镜的读数（稳态为 null）、边框带像素（上）与背景。 */
  readonly fade: { readonly alpha: number | null; readonly border: Rgb; readonly bg: Rgb }
}

/** 暂停后读：2900 的圈心（字形），5408 / 5425 / 5442 的球（动画起点 5000 − 1200，帧长 1000 / 60：这三刻落在帧 0 / 1 / 2 的中段），5425 的滑条体。 */
async function objectsProbe(page: Page, ini: Record<string, string | number>, frames: boolean, colours: Record<string, string>, name: string): Promise<ObjectsRun> {
  const play = await startPlay(page, buildSkinOsk39f(objectsSkinFiles(frames), { general: ini, colours }), objectsOsz(), name)
  await pauseNow(page)
  await parkMouse(page, play)

  await seekPausedAt(page, 2900)
  const circle = play.toClient(OBJECTS_MAP.circle.x, OBJECTS_MAP.circle.y)
  const overlayShot = await shot(page, `${name}-circle`)
  const glyph = scanBox(overlayShot, circle.x, circle.y, 20, (p) => Math.min(p[0]!, p[1]!, p[2]!) > 150)

  const balls: Array<{ slider: OsuFeedbackSnapshot['sliders'][number]; pixel: Rgb }> = []
  let bodyRead: ObjectsRun['body'] | null = null
  for (const t of [5408, 5425, 5442]) {
    const snap = await seekPausedAt(page, t)
    const img = await shot(page, `${name}-t${t}`)
    const slider = snap.sliders[0]!
    expect(slider.ballVisible, `${t} ms 球在场`).toBe(true)
    balls.push({ slider, pixel: meanRgbAt(img, play.box.left + slider.ballX, play.box.top + slider.ballY) })
    if (t === 5425) {
      const cy = play.toClient(OBJECTS_MAP.slider.x, OBJECTS_MAP.slider.y).y
      const x = play.toClient(360, OBJECTS_MAP.slider.y).x
      const r = CIRCLE_RADIUS_OSU * play.k
      // 边框带：离中线 0.8125 R ~ 0.922 R（`LegacySliderBody.cs:35` 的 border_portion 0.1875 与 `:34` 的 shadow_portion），取 0.87 R 处，上下各一点。
      bodyRead = {
        border: [meanRgbAt(img, x, cy - 0.87 * r), meanRgbAt(img, x, cy + 0.87 * r)],
        centre: meanRgbAt(img, x, cy),
        // 背景：离中线 1.8 R 处上下各一点的平均（体与阴影之外）。
        bg: [0, 1, 2].map((i) => (meanRgbAt(img, x, cy - 1.8 * r)[i]! + meanRgbAt(img, x, cy + 1.8 * r)[i]!) / 2) as unknown as Rgb,
      }
    }
  }
  // 淡出（结束 5714.3 之后 240 ms 线性）：5834 是一半左右。整体 alpha 乘在平滑路径的着色趟上（173），读钩子给的 alpha 与边框带像素。
  const fadeSnap = await seekPausedAt(page, 5834)
  const fadeImg = await shot(page, `${name}-fadeout`)
  const cy = play.toClient(OBJECTS_MAP.slider.x, OBJECTS_MAP.slider.y).y
  const x = play.toClient(360, OBJECTS_MAP.slider.y).x
  const r = CIRCLE_RADIUS_OSU * play.k
  const fade = {
    alpha: fadeSnap.sliders[0]!.bodyFadeFilterAlpha,
    border: meanRgbAt(fadeImg, x, cy - 0.87 * r),
    bg: [0, 1, 2].map((i) => (meanRgbAt(fadeImg, x, cy - 1.8 * r)[i]! + meanRgbAt(fadeImg, x, cy + 1.8 * r)[i]!) / 2) as unknown as Rgb,
  }
  return { play, glyphPixels: glyph?.count ?? 0, circleCentre: meanRgbAt(overlayShot, circle.x, circle.y), balls, body: bodyRead!, fade }
}

function expectBody(run: ObjectsRun, border: Rgb, accent: Rgb, label: string): void {
  expectRgb(run.body.border[0], border, 10, `${label} SliderBorder：边框带（上）`)
  expectRgb(run.body.border[1], border, 10, `${label} SliderBorder：边框带（下）`)
  expectRgb(run.body.centre, bodyCentreOver(accent, run.body.bg), 16, `${label} 滑条体心（SliderTrackOverride ?? 连击色）`)
}

test('滑条球 / 滑条体 / 命中圈：没声明任何键（逐帧球）——球白色逐帧、边框白、体色取连击色、overlay 压住数字', async ({ page }) => {
  const errors = collectPageErrors(page)
  const run = await objectsProbe(page, {}, true, {}, 'objects-default')
  // 逐帧（`LegacySliderBall.cs:48`、`:118-127`）：三个时刻的帧序号 0 / 1 / 2，球心像素是三档灰度（球没着色：白）。
  expect(run.balls.map((b) => b.slider.ballFrame), '逐帧：帧序号').toEqual([0, 1, 2])
  for (const [i, b] of run.balls.entries()) expectRgb(b.pixel, [BALL_GREYS[i]!, BALL_GREYS[i]!, BALL_GREYS[i]!], 8, `逐帧：${i} 号帧的球心`)
  // SliderBall / AllowSliderBallTint 没声明：白（`LegacySliderBall.cs:47`）。
  for (const b of run.balls) expect(b.slider.ballTint).toBe(0xffffff)
  // 体色没声明 SliderTrackOverride：取连击色（经 0.2 的归一化提亮，见下一条用例的说明）；钩子读到的体色离声明的 Combo1 不远，体心像素按它算。
  const bodyTint = run.balls[1]!.slider.bodyTint
  const accent: Rgb = [(bodyTint >> 16) & 255, (bodyTint >> 8) & 255, bodyTint & 255]
  expectRgb(accent, COMBO, 16, '没声明 SliderTrackOverride：体色取连击色')
  expectBody(run, [255, 255, 255], accent, 'default')
  // HitCircleOverlayAboveNumber 没声明：官方缺省 true，overlay 压住数字，圈心读到的全是 overlay 的颜色。
  expect(run.glyphPixels, 'overlay 压在数字之上：看不到字形').toBe(0)
  expectRgb(run.circleCentre, OVERLAY_RGB, 8, '圈心是 overlay 颜色')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

const DECLARED = {
  general: { HitCircleOverlayAboveNumber: 0 } as Record<string, string | number>,
  colours: { SliderBall: '255,128,0', SliderBorder: '255,0,255', SliderTrackOverride: '200,100,50' } as Record<string, string>,
}

test('滑条球 / 滑条体 / 命中圈：声明 SliderBall、SliderBorder、SliderTrackOverride、HitCircleOverlayAboveNumber: 0（单张球，没有逐帧）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const run = await objectsProbe(page, DECLARED.general, false, DECLARED.colours, 'objects-declared')
  // SliderBall：球按声明的橙色着色（白球 × (255, 128, 0)）。
  for (const b of run.balls) {
    expect(b.slider.ballTint, 'SliderBall 色进了球的 tint').toBe(0xff8000)
    expectRgb(b.pixel, [255, 128, 0], 8, 'SliderBall：球心像素')
  }
  // 单张 sliderb：没有帧序列，三个时刻同一帧（逐帧的「关」）。
  expect(run.balls.map((b) => b.slider.ballFrame)).toEqual([0, 0, 0])
  // SliderBorder / SliderTrackOverride：边框带是声明的洋红，体心是声明的主体色。
  expect(run.balls[1]!.slider.bodyTint, 'SliderTrackOverride 进了体色（取代连击色，不经归一化）').toBe(0xc86432)
  expectBody(run, [255, 0, 255], [200, 100, 50], 'declared')
  // 淡出一半左右：整体 alpha 作用在整根「管」上，边框带的像素 = 背景 + alpha × (边框色 − 背景)（各带用替换混合叠画，不会让里层透出外层）。
  const a = run.fade.alpha
  expect(a, '淡出中旧版滑条体走整体 alpha 滤镜').not.toBeNull()
  expect(a!, '淡出读数在 0 与 1 之间').toBeGreaterThan(0.2)
  expect(a!).toBeLessThan(0.8)
  const want = [0, 1, 2].map((i) => run.fade.bg[i]! + a! * ([255, 0, 255][i]! - run.fade.bg[i]!)) as unknown as Rgb
  expectRgb(run.fade.border, want, 14, `淡出（滤镜 alpha ${a!.toFixed(2)}）：边框带像素`)
  // HitCircleOverlayAboveNumber: 0：数字画在 overlay 之上，圈心看得到白色字形。
  expect(run.glyphPixels, '数字在 overlay 之上：圈心有字形像素').toBeGreaterThan(10)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('滑条球 / 滑条体 / 命中圈：AllowSliderBallTint: 1 → 球吃连击色，覆盖 SliderBall 声明的橙色', async ({ page }) => {
  const errors = collectPageErrors(page)
  const run = await objectsProbe(page, { ...DECLARED.general, AllowSliderBallTint: 1 }, false, DECLARED.colours, 'objects-allowtint')
  for (const b of run.balls) {
    // 球吃的是滑条的强调色 = 皮肤连击色经 `ComboColourNormalisationAmount`（官方缺省 0.2，对最终连击色无条件做，`DrawableHitObject` 渲染层）提亮之后的值：
    // 离声明的 Combo1 (12,140,36) 不远（实测 (13,152,39)），离声明的 SliderBall 橙色 (255,128,0) 很远；屏幕上球心像素就是钩子读到的 tint。
    const tint: Rgb = [(b.slider.ballTint >> 16) & 255, (b.slider.ballTint >> 8) & 255, b.slider.ballTint & 255]
    expectRgb(tint, COMBO, 16, 'AllowSliderBallTint 开：球的 tint 取连击色（不是 SliderBall 的橙色）')
    expectRgb(b.pixel, tint, 8, 'AllowSliderBallTint：球心像素 = 球的 tint')
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// LayeredHitSounds
// ---------------------------------------------------------------------------------------------

/** 官方 / 本仓内置音色的时长指纹（`src/skin/audio/hitSounds.ts` 的 `hitSoundSpec`）：hitnormal 65 ms、hitwhistle 140 ms，按时长分别数，不受别的一次性音效污染。 */
const HITNORMAL_SEC = 0.065
const HITWHISTLE_SEC = 0.14

async function playLayered(page: Page, ini: Record<string, string | number>): Promise<{ hitNormal: boolean; whistle: boolean }> {
  await page.addInitScript(() => {
    const starts: { duration: number; loop: boolean }[] = []
    ;(window as unknown as { __owAudioSourceStarts: typeof starts }).__owAudioSourceStarts = starts
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
  })
  const play = await startPlay(page, buildSkinOsk39f({}, { general: ini }), layeredOsz(), 'layered')
  const target = play.toClient(LAYERED_MAP.x, LAYERED_MAP.y)
  await page.mouse.move(target.x, target.y)
  const before = await page.evaluate(() => (window as unknown as { __owAudioSourceStarts: unknown[] }).__owAudioSourceStarts.length)
  await pressZAt(page, LAYERED_MAP.t - 15)
  await page.waitForTimeout(500)
  return page.evaluate(
    ({ from, normalSec, whistleSec }) => {
      const starts = (window as unknown as { __owAudioSourceStarts: { duration: number; loop: boolean }[] }).__owAudioSourceStarts.slice(from)
      return {
        hitNormal: starts.some((s) => !s.loop && Math.abs(s.duration - normalSec) < 0.01),
        whistle: starts.some((s) => !s.loop && Math.abs(s.duration - whistleSec) < 0.01),
      }
    },
    { from: before, normalSec: HITNORMAL_SEC, whistleSec: HITWHISTLE_SEC },
  )
}

test('LayeredHitSounds: 没声明 → whistle 与隐式的 hitnormal 都响', async ({ page }) => {
  const errors = collectPageErrors(page)
  const played = await playLayered(page, {})
  expect(played.hitNormal, '没声明：isLayered 的 hitnormal 照响').toBe(true)
  expect(played.whistle, 'whistle 照响').toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('LayeredHitSounds: 0 → isLayered 的 hitnormal 不响，whistle 照响', async ({ page }) => {
  const errors = collectPageErrors(page)
  const played = await playLayered(page, { LayeredHitSounds: 0 })
  expect(played.hitNormal, 'LayeredHitSounds 0：层叠的 hitnormal 静音').toBe(false)
  expect(played.whistle, 'whistle 不受影响').toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
