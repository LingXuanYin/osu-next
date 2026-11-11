// 39f：osu 转盘的旧版皮肤渲染（官方 `LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`，`pinned-b11b274d`）与皮肤的转盘开关。
//
// 入口：首页 → 设置页导入自造 `.osk` → 选歌页导入自造 `.osz` → 开始 → 游玩到转盘。皮肤零件全是纯色圆盘 / 圆环 / 方块（`tests/helpers/skin39f.ts`），
// 每一层一种颜色，屏幕上的尺寸与位置靠「某种颜色最左到最右（最上到最下）的像素」从真实画布截图里量出来（`page.screenshot()`，不读 DOM / CSS）。
//
// 期望值只来自本文件自己写的官方公式（出处逐条注在每个常量上），不 import 产品里被测的曲线函数；
// 产品代码只出现两处：`createOsuPlayfieldTransform`（osu!px ↔ 画布像素的唯一换算点）与读数钩子 `__owOsuFeedback`（读渲染器这一帧的真实状态：轨道时刻、读数文字）。
//
// 窗口坐标：官方转盘按 640×480 的窗口摆（`LegacySpinner.cs:24-25`），窗口原点在游玩区坐标里是 (−64, −56)（两边单位相同，纯平移；
// 盘心 `SPINNER_Y_CENTRE = 45 − 16 + 219 = 248`、x 居中 320 ⇒ 游玩区 (256, 192) 即 .osu 里转盘的位置）。
// 画布像素 = `createOsuPlayfieldTransform(宽, 高).toCanvas(窗口 x − 64, 窗口 y − 56)`，尺寸（窗口单位）× `transform.scale`。
//
// 官方常量（`LegacySpinner.cs` / `LegacyNewStyleSpinner.cs` / `LegacyOldStyleSpinner.cs`）：
//   SPRITE_SCALE = 0.625；新式整体缩放 = SPRITE_SCALE × (0.8 + 0.2 × OutQuad(完成度))（NewStyle:37-43、:145-147）；
//   approach circle：start 起 Duration 内线性 SPRITE × 1.86 → SPRITE × 0.1，不乘整体缩放（LegacySpinner.cs:197-198）；
//   spin (320, 364)、clear (320, 144)、SPM 底图左上 (233, 495 − 50)、SPM 数字右上 (400, 498 − 50)、bonus (320, 328)；
//   旧式 metre：贴图显示高 692 ⇒ 满高 692 × SPRITE_SCALE = 432.5，精灵顶恒在 y = 29，可见区 = [29 + 432.5 × (1 − 格数/10), 29 + 432.5]，左边贴窗口左缘（Old:56-131）。

import { test, expect, type Page } from '@playwright/test'
import { createOsuPlayfieldTransform, type PlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { hideHudForPixels } from './helpers/pauseMenu'
import { decodePng } from './helpers/skin39d'
import { driveSpinner, readFeedback, startSampler, stopSampler, type OsuFeedbackSnapshot } from './helpers/osu17b-fixtures'
import { COLOUR, COMMON_PARTS, NEW_STYLE, OLD_STYLE, SPIN_39F, buildSkinOsk39f, discPng, newStyleFiles, oldStyleFiles, ringPng, solidPng, spinnerOsz39f } from './helpers/skin39f'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// ---------------------------------------------------------------------------------------------
// 官方公式（本文件自己写；出处见文件头）
// ---------------------------------------------------------------------------------------------

const SPRITE_SCALE = 0.625
const outQuad = (p: number): number => 1 - (1 - Math.min(1, Math.max(0, p))) ** 2
/** `LegacyNewStyleSpinner.cs:145-147`：整体缩放。 */
const newStyleScale = (progress: number): number => SPRITE_SCALE * (0.8 + 0.2 * outQuad(progress))
/** `LegacySpinner.cs:197-198`：approach circle 的缩放（不乘整体缩放）。 */
const approachScale = (t: number): number => SPRITE_SCALE * (1.86 + (0.1 - 1.86) * Math.min(1, Math.max(0, (t - SPIN_39F.startMs) / (SPIN_39F.endMs - SPIN_39F.startMs))))
/** `LegacyNewStyleSpinner.cs:113-116`：fixedMiddle 由白到红，start 起线性 Duration。 */
const middleFade = (t: number): number => Math.min(1, Math.max(0, (t - SPIN_39F.startMs) / (SPIN_39F.endMs - SPIN_39F.startMs)))
/** 官方 `DrawableSpinner.Progress`：clamp(旋转量 / 360 / 需要圈数)。 */
const progressOf = (s: SpinnerBrief): number => (s.spinsRequired === 0 ? 1 : Math.min(1, Math.max(0, s.totalRotationDeg / 360 / s.spinsRequired)))
/** 官方 `Math.Truncate(spm).ToString("#0")`（`LegacySpinner.cs:139-143`）。 */
const spmText = (rpm: number): string => String(Math.trunc(rpm))
/** `DrawableSpinner.CurrentBonusScore`：50 × clamp(整圈数 − (需要圈数 + 2), 0, 最大加成圈数)。 */
const bonusScoreOf = (s: SpinnerBrief): number => 50 * Math.min(s.maximumBonusSpins, Math.max(0, s.completedFullSpins - (s.spinsRequired + 2)))

interface SpinnerBrief {
  readonly totalRotationDeg: number
  readonly spinsRequired: number
  readonly maximumBonusSpins: number
  readonly completedFullSpins: number
  readonly fullSpinTimesMs: readonly number[]
  readonly rpm: number
}

// ---------------------------------------------------------------------------------------------
// 页面侧
// ---------------------------------------------------------------------------------------------

interface Play {
  readonly box: { left: number; top: number; width: number; height: number }
  readonly transform: PlayfieldTransform
  /** 官方窗口坐标 → 页面（client）像素。 */
  readonly win: (x: number, y: number) => { x: number; y: number }
  /** 官方窗口单位 → 页面像素的缩放。 */
  readonly k: number
}

async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-39f.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

/** 首页 → （设置页导入皮肤）→ 选歌导入 .osz → 开始 → 等到时钟真正在走。`osk` 为 null 时不导入皮肤（内置外观）。 */
async function startPlay(page: Page, osk: Buffer | null): Promise<Play> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  if (osk) await importSkinViaSettings(page, osk)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: '39f-spin.osz', mimeType: 'application/octet-stream', buffer: spinnerOsz39f() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  // 量的是转盘各层的像素：左右两侧中部的判定误差条、左上楔形都在转盘的扫描行上（glow 直径量到 1250 对 468.75；旧式 metre 贴窗口左缘）。
  await hideHudForPixels(page)
  await waitForGameplayPlaying(page)
  // `ResizeObserver` 对画布尺寸的追加纠正是异步的（同 39d `importOszAndStart` 的说明）：等它落定再量舞台矩形。
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const win = (x: number, y: number): { x: number; y: number } => {
    const p = transform.toCanvas(x - 64, y - 56)
    return { x: box.left + p.x, y: box.top + p.y }
  }
  return { box, transform, win, k: transform.scale }
}

// 暂停菜单的遮罩用 `opacity:0` 关掉自己的绘制，不能用 `visibility:hidden`：后者让它退出命中测试，游玩光标（17c / 17e）会被当成悬停在舞台上而不淡出，
// 停在转盘的某一点上盖住要量的层（远端门禁 S9b 量到 circle 高 236 而不是 281.25，正是光标停在圈上缘）。`opacity:0` 仍挡着指针，光标按官方（`GlobalCursorDisplay.cs:76-91`）淡出。同 39d 的 `pauseGameplay`。
const HIDE_PAUSE_MENU = '[data-testid="pause-menu"] { opacity: 0 !important; }'

/** 读像素前等游玩光标淡完（17e：叠层盖住舞台时整块光标 / 拖尾 / 涟漪淡出到 0.05，`POP_MAX_MS` 450 ms 之内），再等一帧渲染。 */
async function waitCursorGone(page: Page): Promise<void> {
  await page.waitForFunction(
    () => ((window as unknown as { __owOsuCursorLayer?: () => { cursor: { alpha: number } } }).__owOsuCursorLayer?.().cursor.alpha ?? 0) <= 0.06,
    undefined,
    { timeout: 5000 },
  )
  await waitForNextRenderFrame(page)
}

/** 暂停（Esc）。暂停后 seek 是确定性的；暂停菜单的遮罩用 `opacity:0` 关掉自己的绘制（它与画布是兄弟节点）。 */
async function pauseNow(page: Page): Promise<void> {
  await page.addStyleTag({ content: HIDE_PAUSE_MENU })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await waitCursorGone(page)
}

async function seekPaused(page: Page, ms: number): Promise<OsuFeedbackSnapshot> {
  await seekToTrackTime(page, ms)
  await waitForNextRenderFrame(page)
  const snap = await readFeedback(page)
  expect(Math.abs(snap.trackTimeMs - ms), `seek 到 ${ms} ms 落在渲染里`).toBeLessThanOrEqual(2)
  return snap
}

/** 转盘（真实输入）：到 1300 在盘心右边 120 px 按下，之后按各阶段转速绕盘心转，最后一刻暂停。返回暂停时刻的玩法状态与读数。 */
async function spinAndPause(page: Page, play: Play, phases: ReadonlyArray<{ untilMs: number; rpm: number }>): Promise<{ spinner: SpinnerBrief; snap: OsuFeedbackSnapshot }> {
  const centre = play.win(320, 248)
  await page.addStyleTag({ content: HIDE_PAUSE_MENU })
  // 先按实况播过转盘的整组淡入（start − fadeIn 起 `FadeInFromZero`，`LegacyOldStyleSpinner.cs:92-96`）再定格，走玩家走的那条路径。
  // 起局后直接 seek 时走哪条路径看起局快慢：seek 落在转盘出现（start − preempt = −200）之前，转盘视图在 seek 之后才建、没经过「已建好、0 格、整组 alpha 在变」的帧；
  // 落在之后就经过了。旧式 metre 的遮罩正是在这种帧里坏掉的（门禁修复 39f metre），所以这条用例曾随起局快慢红绿摇摆（本机 seek 时刻 ≤ −202 绿、≥ −92 红）。
  await waitUntilTrackTime(page, SPIN_39F.startMs)
  await seekToTrackTime(page, 1100)
  await driveSpinner(page, { cx: centre.x, cy: centre.y, r: 120, startMs: 1300, phases, pauseAtEnd: true })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  // 17c：游玩光标与拖尾画在转盘之上（官方 `OsuCursorContainer`），停在盘上会盖住要量的层，而它的位置来自输入轨迹、不是真实鼠标，挪鼠标挪不走它。
  // 暂停菜单遮罩（`opacity:0`，仍挡着指针）盖住舞台时，17e 让光标 PopOut 到 0.05；鼠标挪到舞台右上角的边距里（官方 4:3 窗口之外，没有任何层）让悬停点确定落在遮罩上，
  // 再等光标淡完才读像素（不用固定睡眠）。
  await page.mouse.move(play.box.left + play.box.width - 30, play.box.top + 30)
  await waitCursorGone(page)
  return { spinner: await readSpinner(page), snap: await readFeedback(page) }
}

async function readSpinner(page: Page): Promise<SpinnerBrief> {
  return page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset?: () => { spinnerStates: SpinnerBrief[] } }).__owGameplayRuleset?.()
    if (!r) throw new Error('没有 __owGameplayRuleset')
    const s = r.spinnerStates[0]!
    return { totalRotationDeg: s.totalRotationDeg, spinsRequired: s.spinsRequired, maximumBonusSpins: s.maximumBonusSpins, completedFullSpins: s.completedFullSpins, fullSpinTimesMs: [...s.fullSpinTimesMs], rpm: s.rpm }
  })
}

// ---------------------------------------------------------------------------------------------
// 像素测量
// ---------------------------------------------------------------------------------------------

type Px = [number, number, number, number]
type Img = ReturnType<typeof decodePng>
type Rgb = readonly [number, number, number]

/** 颜色谓词：三个通道都在 ±tol 内（图层不透明、叠在暗背景上时用）。 */
const colourIs =
  (rgb: Rgb, tol = 45) =>
  (p: Px): boolean =>
    Math.abs(p[0] - rgb[0]) <= tol && Math.abs(p[1] - rgb[1]) <= tol && Math.abs(p[2] - rgb[2]) <= tol

/** 沿一条线（axis = 'x'：固定 y 扫 x；'y'：固定 x 扫 y）满足谓词的第一个到最后一个像素（允许中间有间断）。 */
function spanAlong(img: Img, axis: 'x' | 'y', fixed: number, from: number, to: number, pred: (p: Px) => boolean): { start: number; end: number } | null {
  const max = axis === 'x' ? img.width - 1 : img.height - 1
  const lo = Math.max(0, Math.floor(from))
  const hi = Math.min(max, Math.ceil(to))
  let start: number | null = null
  let end: number | null = null
  for (let i = lo; i <= hi; i++) {
    const p = axis === 'x' ? img.getPixel(i, fixed) : img.getPixel(fixed, i)
    if (pred(p)) {
      if (start === null) start = i
      end = i
    }
  }
  return start !== null && end !== null ? { start, end } : null
}

const PX_TOL = 3
function near(actual: number, expected: number, tol: number, label: string): void {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual.toFixed(2)}，期望 ${expected.toFixed(2)}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}
function note(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value })
}

/**
 * 量一个居中的圆（圆盘 / 圆环外缘）：过盘心的一行给直径与中心 x；竖向取盘心左边 d/4 的那一列、从上往下第一个命中点，应在 cy − √(r² − (d/4)²)。
 * 不取过盘心的那一列：读数层画在最上面（clear 在盘心上方 (320, 144)、SPM 底图与 bonus 数字在盘的下半），会盖住圆的上下沿；d/4 偏移的那一列避开它们。
 */
function expectCentredCircle(img: Img, centre: { x: number; y: number }, pred: (p: Px) => boolean, diameter: number, label: string): void {
  const h = spanAlong(img, 'x', Math.round(centre.y), 0, img.width - 1, pred)
  const dx = diameter / 4
  const top = spanAlong(img, 'y', Math.round(centre.x - dx), 0, centre.y, pred)
  expect(h, `${label}：过盘心的一行上找得到这个颜色`).not.toBeNull()
  expect(top, `${label}：盘心左边 d/4 的一列上、盘心以上找得到这个颜色`).not.toBeNull()
  const width = h!.end - h!.start + 1
  const wantTop = centre.y - Math.sqrt((diameter / 2) ** 2 - dx ** 2)
  note(`${label}-measured`, `w=${width} cx=${(h!.start + h!.end + 1) / 2} chordTop=${top!.start} expected d=${diameter.toFixed(2)} c=(${centre.x.toFixed(1)}, ${centre.y.toFixed(1)}) chordTop=${wantTop.toFixed(1)}`)
  near(width, diameter, PX_TOL, `${label} 直径`)
  near((h!.start + h!.end + 1) / 2, centre.x, 2, `${label} 中心 x`)
  near(top!.start, wantTop, PX_TOL, `${label} 弦上沿（定中心 y）`)
}

/** 量一个矩形（宽 × 高、中心）。 */
function expectRect(img: Img, centre: { x: number; y: number }, pred: (p: Px) => boolean, w: number, fullH: number, label: string): void {
  // 画布底边以下的部分不在截图里：期望高度取到画布底为止（上沿不动）。
  const top = centre.y - fullH / 2
  const h = Math.min(fullH, img.height - top)
  centre = { x: centre.x, y: top + h / 2 }
  const hs = spanAlong(img, 'x', Math.round(centre.y), 0, img.width - 1, pred)
  const vs = spanAlong(img, 'y', Math.round(centre.x), 0, img.height - 1, pred)
  expect(hs, `${label}：过中心的一行上找得到这个颜色`).not.toBeNull()
  expect(vs, `${label}：过中心的一列上找得到这个颜色`).not.toBeNull()
  note(`${label}-measured`, `w=${hs!.end - hs!.start + 1} h=${vs!.end - vs!.start + 1} cx=${(hs!.start + hs!.end + 1) / 2} cy=${(vs!.start + vs!.end + 1) / 2} expected ${w.toFixed(2)}x${h.toFixed(2)} c=(${centre.x.toFixed(1)}, ${centre.y.toFixed(1)})`)
  near(hs!.end - hs!.start + 1, w, PX_TOL, `${label} 宽`)
  near(vs!.end - vs!.start + 1, h, PX_TOL, `${label} 高`)
  near((hs!.start + hs!.end + 1) / 2, centre.x, 2, `${label} 中心 x`)
  near((vs!.start + vs!.end + 1) / 2, centre.y, 2, `${label} 中心 y`)
}

/** 数字（白色方块）的外接框：在一个页面像素矩形区里找谓词命中的最小外接框。 */
function boundsIn(img: Img, rect: { x0: number; y0: number; x1: number; y1: number }, pred: (p: Px) => boolean): { x0: number; y0: number; x1: number; y1: number } | null {
  let b: { x0: number; y0: number; x1: number; y1: number } | null = null
  for (let y = Math.max(0, Math.floor(rect.y0)); y <= Math.min(img.height - 1, Math.ceil(rect.y1)); y++) {
    for (let x = Math.max(0, Math.floor(rect.x0)); x <= Math.min(img.width - 1, Math.ceil(rect.x1)); x++) {
      if (!pred(img.getPixel(x, y))) continue
      if (!b) b = { x0: x, y0: y, x1: x, y1: y }
      else {
        b.x0 = Math.min(b.x0, x)
        b.y0 = Math.min(b.y0, y)
        b.x1 = Math.max(b.x1, x)
        b.y1 = Math.max(b.y1, y)
      }
    }
  }
  return b
}

/** 各层的颜色谓词（与 `skin39f.ts` 的 `COLOUR` 对应；中间层经 fixedMiddle 着色后是 (255, 255·(1−f), 255·(1−f))）。 */
const isBottom = colourIs(COLOUR.bottom)
const isTop = colourIs(COLOUR.top)
const isApproach = colourIs(COLOUR.approach)
const isSpin = colourIs(COLOUR.spin)
const isClear = colourIs(COLOUR.clear)
const isRpm = colourIs(COLOUR.rpm)
const isMiddle = (p: Px): boolean => p[0] > 230 && p[1] > 40 && p[1] < 245 && Math.abs(p[1] - p[2]) < 14 && p[0] - p[1] > 12
// 数字是纯白方块（`score-N.png`）。SPM 数字叠在暗背景上、不淡出：近纯白即可。
const isDigit = (p: Px): boolean => Math.min(p[0], p[1], p[2]) > 200
// bonus 数字会淡出（alpha 约 0.67–1），叠在 bottom 盘 (220, 30, 30) 与 top 盘 (30, 200, 30) 上被混色，不再是纯白。搜索框（盘心下方 ±80 × ±45 画布像素）里除数字外只有这两张盘，
// 蓝通道都约为 30；数字混合后蓝通道 ≥ 30 + 225 × 0.67 ≈ 180。所以只认蓝通道高。框的四角离盘心 ≤ 184 px，在 bottom 盘（直径 375 ⇒ 半径 187.5）之内，够不到 glow 环。
const isBonusDigit = (p: Px): boolean => p[2] > 110

// ---------------------------------------------------------------------------------------------
// 新式
// ---------------------------------------------------------------------------------------------
test('新式（完成度 0，start + 500 ms）：各层的屏幕尺寸与位置等于官方公式的手算值（含盘心的真实渲染位置）；spin / SPM 底图的位置；内置 Argon 与它的 RPM 读数不画', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f(newStyleFiles()))
  await pauseNow(page)
  const snap = await seekPaused(page, SPIN_39F.startMs + 500)
  const reading = snap.spinners[0]!
  expect(reading.legacy?.style, '有 spinner-top、没有 spinner-background ⇒ 新式').toBe('new')
  expect(reading.argon, '选了新式：不画 Argon').toBeNull()
  expect(reading.rpmVisible, '选了新式：Argon 的 RPM 读数不显示').toBe(false)

  const img = decodePng(await page.screenshot())
  const centre = play.win(320, 248)
  const s = newStyleScale(0) // 0.5
  expectCentredCircle(img, centre, isBottom, NEW_STYLE.bottom * s * play.k, 'bottom')
  expectCentredCircle(img, centre, isTop, NEW_STYLE.top * s * play.k, 'top')
  expectCentredCircle(img, centre, isMiddle, NEW_STYLE.middle * s * play.k, 'middle')
  // approach circle 不乘整体缩放：400 × SPRITE × (1.86 − 1.76 × (500 / 4000))，随时间缩小（轨道时刻取钩子读到的那一帧）。
  expectCentredCircle(img, centre, isApproach, NEW_STYLE.approach * approachScale(snap.trackTimeMs) * play.k, 'approach')
  // spin 在 (320, 364) 居中，100 × 40 × SPRITE。
  expectRect(img, play.win(320, 364), isSpin, COMMON_PARTS.spin.w * SPRITE_SCALE * play.k, COMMON_PARTS.spin.h * SPRITE_SCALE * play.k, 'spin')
  // SPM 底图：左上 (233, 495 − 50)，160 × 60 × SPRITE。
  const rpmTopLeft = play.win(233, 445)
  const rpmW = COMMON_PARTS.rpm.w * SPRITE_SCALE * play.k
  const rpmH = COMMON_PARTS.rpm.h * SPRITE_SCALE * play.k
  expectRect(img, { x: rpmTopLeft.x + rpmW / 2, y: rpmTopLeft.y + rpmH / 2 }, isRpm, rpmW, rpmH, 'spm-background')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('新式（转够 + 加成圈，真实输入）：整体缩放到 SPRITE × 1.0、glow 显出；clear 出现；bonus 与 SPM 读数用皮肤的分数字形，位置与缩放符合官方', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f(newStyleFiles()))
  // 1300–3400 以 420 rpm（7 转 / 秒）转：需要 10 圈、加成从第 13 圈起，转到约 14.7 圈（加成约 100 分）；3400 暂停（转盘 1000–5000 还没结束）。
  const { spinner, snap } = await spinAndPause(page, play, [{ untilMs: 3400, rpm: 420 }])
  const progress = progressOf(spinner)
  expect(progress, '转够了').toBe(1)
  const bonusScore = bonusScoreOf(spinner)
  expect(bonusScore, '有加成分，且没有满额（满额走另一条时间线）').toBeGreaterThan(0)
  expect(bonusScore).toBeLessThan(50 * spinner.maximumBonusSpins)
  const reading = snap.spinners[0]!
  const legacy = reading.legacy!
  expect(legacy.style).toBe('new')
  note('spinner-state', JSON.stringify({ ...spinner, fullSpinTimesMs: spinner.fullSpinTimesMs.slice(-3), t: snap.trackTimeMs, progress, bonusScore }))

  const img = decodePng(await page.screenshot())
  const centre = play.win(320, 248)
  const s = newStyleScale(progress) // 0.625
  expectCentredCircle(img, centre, isBottom, NEW_STYLE.bottom * s * play.k, 'bottom（完成度 1）')
  expectCentredCircle(img, centre, isTop, NEW_STYLE.top * s * play.k, 'top（完成度 1）')
  expectCentredCircle(img, centre, isMiddle, NEW_STYLE.middle * s * play.k, 'middle（完成度 1）')
  // glow：加色混合、着色 (3, 151, 255)、alpha = 完成度 = 1。它在 bottom 之下，只在 bottom 之外露出一圈：整盘的最外缘，直径 500 × s。
  // 最近一次加成 tick 命中后 200 ms 内 glow 闪白（`LegacyNewStyleSpinner.cs:127-129`），颜色在白与 (3, 151, 255) 之间，所以只认「蓝通道高、绿通道不低」（approach 的黄、bottom 的红、top 的绿都不满足）。
  const isGlow = (p: Px): boolean => p[2] > 200 && p[1] > 100
  expectCentredCircle(img, centre, isGlow, NEW_STYLE.glow * s * play.k, 'glow（完成度 1）')
  // clear：转够后升入，稳定后缩放 SPRITE，位置 (320, 144)。
  expectRect(img, play.win(320, 144), isClear, COMMON_PARTS.clear.w * SPRITE_SCALE * play.k, COMMON_PARTS.clear.h * SPRITE_SCALE * play.k, 'clear')

  // bonus：整圈数变化之后的非满额时间线（`LegacySpinner.cs:119-137`）：缩放 SPRITE × 2 → SPRITE × 1.28（800 ms OutQuad），位置 (320, 328) 居中；数字高 30 × 缩放。
  const lastChange = spinner.fullSpinTimesMs[spinner.fullSpinTimesMs.length - 1]!
  const dt = snap.trackTimeMs - lastChange
  expect(dt, '暂停时离最近一次整圈变化不到 800 ms，bonus 读数还在').toBeLessThan(800)
  const bonusScale = SPRITE_SCALE * 2 + (SPRITE_SCALE * 1.28 - SPRITE_SCALE * 2) * outQuad(dt / 800)
  expect(legacy.bonus?.text, 'bonus 文字 = 50 × 加成圈数').toBe(String(bonusScore))
  const bonusCentre = play.win(320, 328)
  const bonusBox = boundsIn(img, { x0: bonusCentre.x - 80, y0: bonusCentre.y - 45, x1: bonusCentre.x + 80, y1: bonusCentre.y + 45 }, isBonusDigit)
  expect(bonusBox, 'bonus 数字在 (320, 328) 附近').not.toBeNull()
  note('bonus-measured', `box=${JSON.stringify(bonusBox)} expected scale=${bonusScale.toFixed(4)} h=${(30 * bonusScale * play.k).toFixed(2)} c=(${bonusCentre.x.toFixed(1)}, ${bonusCentre.y.toFixed(1)}) dt=${dt.toFixed(1)}`)
  near(bonusBox!.y1 - bonusBox!.y0 + 1, 30 * bonusScale * play.k, PX_TOL, 'bonus 数字高')
  near((bonusBox!.x0 + bonusBox!.x1 + 1) / 2, bonusCentre.x, 3, 'bonus 数字中心 x')
  near((bonusBox!.y0 + bonusBox!.y1 + 1) / 2, bonusCentre.y, 3, 'bonus 数字中心 y')

  // SPM：`Math.Truncate(spm)`；数字右上角在 (400, 498 − 50)、缩放 SPRITE × 0.9 = 0.5625，数字高 30 × 0.5625。
  expect(legacy.spm?.text, 'SPM 文字 = 截断后的整数').toBe(spmText(spinner.rpm))
  const spmTopRight = play.win(400, 448)
  const spmBox = boundsIn(img, { x0: spmTopRight.x - 80 * play.k, y0: spmTopRight.y - 6 * play.k, x1: spmTopRight.x + 10 * play.k, y1: spmTopRight.y + 30 * play.k }, isDigit)
  expect(spmBox, 'SPM 数字在 (400, 448) 左下').not.toBeNull()
  note('spm-measured', `box=${JSON.stringify(spmBox)} expected right=${spmTopRight.x.toFixed(1)} top=${spmTopRight.y.toFixed(1)} h=${(30 * 0.5625 * play.k).toFixed(2)}`)
  near(spmBox!.x1 + 1, spmTopRight.x, 3, 'SPM 数字右边缘')
  near(spmBox!.y0, spmTopRight.y, 3, 'SPM 数字上边缘')
  near(spmBox!.y1 - spmBox!.y0 + 1, 30 * 0.5625 * play.k, PX_TOL, 'SPM 数字高')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 旧式
// ---------------------------------------------------------------------------------------------
const METRE_FULL = OLD_STYLE.metre.h * SPRITE_SCALE // 432.5
const METRE_TOP_Y = 29

for (const point of [
  { label: '低进度点', untilMs: 2400 },
  { label: '高进度点', untilMs: 4000 },
]) {
  test(`旧式 metre（声明 SpinnerNoBlink: 1，${point.label}）：可见区的上沿随格数落在手算位置，下沿恒在满高处，左边贴窗口左缘；background 取 SpinnerBackground；circle 以盘心为中心；格数在暂停态逐帧恒定`, async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const BACKGROUND: [number, number, number] = [60, 120, 200]
    const play = await startPlay(page, buildSkinOsk39f(oldStyleFiles(), { general: { SpinnerNoBlink: 1 }, colours: { SpinnerBackground: BACKGROUND.join(',') } }))
    // 150 rpm（2.5 转 / 秒）从 1300 转到 untilMs：低点约 2.75 圈（完成度 0.27）、高点约 6.75 圈（0.67）。
    const { spinner, snap } = await spinAndPause(page, play, [{ untilMs: point.untilMs, rpm: 150 }])
    const progress = progressOf(spinner)
    // 不闪烁：格数 = floor(完成度 × 100 / 10)（`LegacyOldStyleSpinner.cs:104-112`）。
    const bars = Math.floor(Math.floor(progress * 100) / 10)
    note('old-style-state', JSON.stringify({ progress, bars, t: snap.trackTimeMs }))
    expect(bars, '这个进度点有格数').toBeGreaterThan(0)
    const legacy = snap.spinners[0]!.legacy!
    expect(legacy.style).toBe('old')
    expect(snap.spinners[0]!.rpmVisible, '选了旧式：Argon 的 RPM 读数不显示').toBe(false)

    const img = decodePng(await page.screenshot())
    // metre：精灵左上 (0, 29)，宽 400 × 0.625 = 250；可见区 = [29 + 432.5 × (1 − 格数/10), 29 + 432.5]。
    const isMetre = colourIs(COLOUR.metre)
    const visibleTop = METRE_TOP_Y + METRE_FULL * (1 - bars / 10)
    const visibleBottom = METRE_TOP_Y + METRE_FULL
    const column = Math.round(play.win(40, 0).x)
    const vertical = spanAlong(img, 'y', column, 0, img.height - 1, isMetre)
    expect(vertical, 'metre 在窗口 x = 40 的那一列上').not.toBeNull()
    note('metre-measured', `bars=${bars} top=${vertical!.start} bottom=${vertical!.end + 1} expected top=${play.win(0, visibleTop).y.toFixed(1)} bottom=${play.win(0, visibleBottom).y.toFixed(1)}`)
    near(vertical!.start, play.win(0, visibleTop).y, PX_TOL, `metre 可见区上沿（${bars} 格）`)
    near(vertical!.end + 1, play.win(0, visibleBottom).y, PX_TOL, 'metre 可见区下沿（精灵底）')
    // 横向量 metre 的右缘：取可见区下沿上 50 窗口单位的一行（窗口 y = 411.5）。这一行上没有别的层压在 metre 右缘（x = 250）上：
    // approach 圆环最低到 y = 92 + 312 = 404（低进度点、半径 156），SPM 底图从 y = 445 起，spin 在 y 351–376 且 x 在 289–351。
    const rowY = Math.round(play.win(0, visibleBottom - 50).y)
    const horizontal = spanAlong(img, 'x', rowY, 0, img.width - 1, isMetre)
    expect(horizontal, 'metre 在可见区内的一行上').not.toBeNull()
    near(horizontal!.start, play.win(0, 0).x, PX_TOL, 'metre 左缘贴窗口左缘')
    near(horizontal!.end + 1, play.win(OLD_STYLE.metre.w * SPRITE_SCALE, 0).x, PX_TOL, 'metre 右缘 = 400 × SPRITE')

    // metre 画在 background 与 circle 之上（`LegacyOldStyleSpinner.cs:46-71` 的层序），完成度高时它的 250 px 宽（窗口 x 0–250）会盖住这两层的左缘，
    // 所以这两层只量不被盖的边：background 量右缘（窗口 x = 320 + 200）；circle 量过盘心的一列（窗口 x = 320，metre 够不到）给直径与中心 y，再用右缘定中心 x。
    // background：640 × 480 × SPRITE = 400 × 300，居中，着色 SpinnerBackground。在盘上方（窗口 y = 130）量一行。
    const bgRow = Math.round(play.win(0, 130).y)
    const background = spanAlong(img, 'x', bgRow, play.win(320, 0).x, img.width - 1, colourIs(BACKGROUND, 14))
    expect(background, 'background 着色取 SpinnerBackground').not.toBeNull()
    near(background!.end + 1, play.win(320 + (OLD_STYLE.background.w * SPRITE_SCALE) / 2, 0).x, PX_TOL, 'background 右缘')
    const circleDiameter = OLD_STYLE.circle * SPRITE_SCALE * play.k
    // 补充证据（不替代下面的像素）：渲染器这一帧写进 Pixi 的圆图尺寸；像素量不到（被别的层盖住）时，先靠这条把「渲染器写对了」与「画面上被盖了」分开。
    const circleLayer = legacy.layers.find((l) => l.name === 'spinner-circle')
    expect(circleLayer, '钩子里有 spinner-circle 层').toBeDefined()
    near(circleLayer!.width, circleDiameter, 0.5, '钩子读到的 circle 宽（画布像素）')
    near(circleLayer!.height, circleDiameter, 0.5, '钩子读到的 circle 高（画布像素）')
    const circleColumn = spanAlong(img, 'y', Math.round(play.win(320, 0).x), 0, img.height - 1, colourIs(COLOUR.circle))
    expect(circleColumn, 'circle 在过盘心的一列上').not.toBeNull()
    near(circleColumn!.end - circleColumn!.start + 1, circleDiameter, PX_TOL, 'circle 高（直径）')
    near((circleColumn!.start + circleColumn!.end + 1) / 2, play.win(320, 248).y, 2, 'circle 中心 y')
    const circleRow = spanAlong(img, 'x', Math.round(play.win(320, 248).y), play.win(320, 248).x, img.width - 1, colourIs(COLOUR.circle))
    near(circleRow!.end + 1, play.win(320, 248).x + circleDiameter / 2, PX_TOL, 'circle 右缘 = 盘心 x + 半径')

    // 暂停态下逐帧读格数：声明了不闪烁 ⇒ 恒为 floor(完成度 / 10)。
    await startSampler(page)
    await page.waitForTimeout(1200)
    const samples = (await stopSampler(page)).filter((x) => x.spinners[0]?.legacy?.metre)
    expect(samples.length, '暂停态下有逐帧读数').toBeGreaterThan(10)
    expect(new Set(samples.map((x) => x.spinners[0]!.legacy!.metre!.bars)), '声明 SpinnerNoBlink: 1 ⇒ 格数恒定').toEqual(new Set([bars]))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('旧式 metre（不声明 SpinnerNoBlink ⇒ 闪烁）：转够（100%）之后格数仍按 99% 计，在 9 与 10 之间跳；background 缺省着色 (100, 100, 100)', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const play = await startPlay(page, buildSkinOsk39f(oldStyleFiles()))
  const { spinner, snap } = await spinAndPause(page, play, [{ untilMs: 3400, rpm: 420 }])
  expect(progressOf(spinner), '转够了').toBe(1)
  expect(snap.spinners[0]!.legacy?.style).toBe('old')

  // background 缺省着色：白色贴图 × (100, 100, 100)。取 background 内、盘与 metre 之外的一点（窗口 (500, 120)）。
  const img = decodePng(await page.screenshot())
  const at = play.win(500, 120)
  const pixel = img.getPixel(Math.round(at.x), Math.round(at.y))
  note('background-pixel', JSON.stringify(pixel))
  expect(colourIs([100, 100, 100], 8)(pixel), `background 缺省着色 (100, 100, 100)，实际 ${pixel}`).toBe(true)

  // 暂停态下逐帧采样：完成度 1 ⇒ 按 99 计，基础 9 格，以 0.9 的概率多一格 ⇒ 只会读到 9 与 10，两个都会出现。最多采 12 秒，两个值都见到就停。
  await startSampler(page)
  const seen = new Set<number>()
  const deadline = Date.now() + 12_000
  let all: number[] = []
  while (Date.now() < deadline) {
    await page.waitForTimeout(500)
    const snaps = await page.evaluate(() => ((window as unknown as { __ow17bSamples?: Array<{ spinners: Array<{ legacy: { metre: { bars: number } | null } | null }> }> }).__ow17bSamples ?? []).map((s) => s.spinners[0]?.legacy?.metre?.bars ?? -1))
    all = snaps
    for (const b of snaps) seen.add(b)
    if (seen.has(9) && seen.has(10)) break
  }
  await stopSampler(page)
  note('blink-samples', `n=${all.length} seen=${[...seen].sort().join(',')}`)
  expect([...seen].sort((a, b) => a - b), '只会是 9 与 10，且两个都出现').toEqual([9, 10])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// SpinnerFrequencyModulate / SpinnerFadePlayfield：同一条端到端里读转盘循环音事件的 frequencyRatio 与游玩区透明度
// ---------------------------------------------------------------------------------------------
interface LoopSample {
  readonly ratio: number
  readonly progress: number
  readonly t: number
}

const FREQUENCY_CONFIGS: Array<{ name: string; general: Record<string, string | number>; modulated: boolean }> = [
  { name: '频率调制未声明（缺省开）、淡出 playfield 声明 1', general: { SpinnerFadePlayfield: 1 }, modulated: true },
  { name: '频率调制声明 1、淡出 playfield 声明 0', general: { SpinnerFrequencyModulate: 1, SpinnerFadePlayfield: 0 }, modulated: true },
  { name: '频率调制声明 0、淡出 playfield 未声明', general: { SpinnerFrequencyModulate: 0 }, modulated: false },
]

for (const cfg of FREQUENCY_CONFIGS) {
  test(`转盘循环音的频率与游玩区透明度：${cfg.name}`, async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const play = await startPlay(page, buildSkinOsk39f(newStyleFiles(), { general: cfg.general }))
    // 页内记录：转盘循环音事件（接在产品的监听器前面，事件照旧往下传）带着事件发出那一刻的转盘完成度；每帧记录游玩区的透明度。
    await page.evaluate(() => {
      type Ruleset = { soundListener: ((e: unknown) => void) | null; setSoundListener: (l: ((e: unknown) => void) | null) => void; spinnerStates: Array<{ totalRotationDeg: number; spinsRequired: number }> }
      const w = window as unknown as { __owGameplayRuleset: () => Ruleset; __owCurrentTrackTimeMs: () => number; __owFailObjects: () => { layerAlpha: number }; __ow39f?: unknown }
      const ruleset = w.__owGameplayRuleset()
      const rec = { loops: [] as LoopSample[], opacity: [] as Array<{ t: number; layer: number; stage: string; canvas: string }>, stop: false }
      const previous = ruleset.soundListener
      ruleset.setSoundListener((e) => {
        const event = e as { kind: string; loopId?: string; frequencyRatio?: number }
        if (event.kind === 'loop' && String(event.loopId).startsWith('spinner')) {
          const s = ruleset.spinnerStates[0]!
          const progress = s.spinsRequired === 0 ? 1 : Math.min(1, Math.max(0, s.totalRotationDeg / 360 / s.spinsRequired))
          rec.loops.push({ ratio: event.frequencyRatio ?? NaN, progress, t: w.__owCurrentTrackTimeMs() })
        }
        previous?.(e)
      })
      const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const tick = (): void => {
        if (rec.stop) return
        const canvas = stage.querySelector('canvas')
        rec.opacity.push({ t: w.__owCurrentTrackTimeMs(), layer: w.__owFailObjects().layerAlpha, stage: getComputedStyle(stage).opacity, canvas: canvas ? getComputedStyle(canvas).opacity : 'none' })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      w.__ow39f = rec
    })
    const centre = play.win(320, 248)
    await seekToTrackTime(page, 600)
    // 1300–3000 以 420 rpm 转，不暂停（转盘 1000–5000 里，完成度从 0 升到 1）。
    await driveSpinner(page, { cx: centre.x, cy: centre.y, r: 120, startMs: 1300, phases: [{ untilMs: 3000, rpm: 420 }], pauseAtEnd: false })
    const rec = await page.evaluate(() => {
      const r = (window as unknown as { __ow39f: { loops: LoopSample[]; opacity: Array<{ t: number; layer: number; stage: string; canvas: string }>; stop: boolean } }).__ow39f
      r.stop = true
      return { loops: r.loops, opacity: r.opacity }
    })
    note('loop-events', `n=${rec.loops.length} progress ${Math.min(...rec.loops.map((l) => l.progress)).toFixed(3)}..${Math.max(...rec.loops.map((l) => l.progress)).toFixed(3)} ratio ${Math.min(...rec.loops.map((l) => l.ratio)).toFixed(3)}..${Math.max(...rec.loops.map((l) => l.ratio)).toFixed(3)}`)
    expect(rec.loops.length, '收到过转盘循环音事件').toBeGreaterThan(20)
    expect(Math.max(...rec.loops.map((l) => l.progress)), '事件覆盖了转盘转起来的过程').toBeGreaterThan(0.5)
    for (const l of rec.loops) {
      // 官方 `DrawableSpinner.cs:282-283`：开 ⇒ 0.5 + 完成度（不是转速）；关 ⇒ 频率停在 1。
      near(l.ratio, cfg.modulated ? 0.5 + l.progress : 1, 1e-9, `t=${l.t.toFixed(0)} 的转盘音频率`)
    }
    // SpinnerFadePlayfield 开 / 关 / 不声明：官方没有消费方，游玩区在转盘期间的透明度都不变（物件层、舞台、画布）。
    const during = rec.opacity.filter((o) => o.t >= 1300 && o.t <= 3000)
    expect(during.length, '转盘期间有逐帧透明度记录').toBeGreaterThan(10)
    expect(new Set(rec.opacity.map((o) => `${o.layer}|${o.stage}|${o.canvas}`)).size, '转盘前后与期间的游玩区透明度一致').toBe(1)
    expect(rec.opacity[0]!.layer).toBe(1)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------
// 选择：两张都没有 ⇒ 内置转盘
// ---------------------------------------------------------------------------------------------
for (const c of [
  { name: '没有导入皮肤', osk: null as Buffer | null },
  { name: '皮肤只带零件（spinner-approachcircle、spinner-glow、spinner-circle，没有 top 与 background）', osk: buildSkinOsk39f({ 'spinner-approachcircle.png': ringPng(400, 10, COLOUR.approach), 'spinner-glow.png': discPng(300, COLOUR.glow), 'spinner-circle.png': discPng(300, COLOUR.circle), 'spinner-spin.png': solidPng(100, 40, COLOUR.spin) }) },
]) {
  test(`选择：${c.name} ⇒ 画内置转盘（Argon），Argon 的 RPM 读数显示，不混用户的零件`, async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const play = await startPlay(page, c.osk)
    await pauseNow(page)
    const snap = await seekPaused(page, SPIN_39F.startMs + 500)
    const reading = snap.spinners[0]!
    expect(reading.legacy, '没有新式 / 旧式').toBeNull()
    expect(reading.argon, '内置转盘：有 Argon 读数').not.toBeNull()
    expect(reading.rpmVisible, '内置转盘：RPM 读数显示').toBe(true)
    // 用户的零件不画：屏幕上找不到 approach 圆环的黄色、spin 的橙色。
    const img = decodePng(await page.screenshot())
    const centre = play.win(320, 248)
    expect(boundsIn(img, { x0: centre.x - 400, y0: centre.y - 360, x1: centre.x + 400, y1: centre.y + 340 }, isApproach), '不画用户的 approach circle').toBeNull()
    expect(boundsIn(img, { x0: centre.x - 400, y0: centre.y - 360, x1: centre.x + 400, y1: centre.y + 340 }, isSpin), '不画用户的 spin').toBeNull()
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
