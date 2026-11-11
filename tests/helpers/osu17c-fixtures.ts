// 17c 端到端的夹具与页面侧 helper：osu 光标层（光标 / 拖尾 / 涟漪 / 游玩区边框）。
//
// 纪律（照 17b 的做法，`osu17b-fixtures.ts`）：
//   1. 谱面是自造的合成谱（纯 ASCII），只有两个物件（见 `mapOsz17c`），测试里没有判定在起作用，只有光标层在动；从真实入口（首页 → 选歌导入 `.osz` → 开始）进游玩。
//   2. 设置一律经设置页的真实控件改（`applySettings17c`），不直接写存储：证明「设置页 → 游玩」这条线是通的。
//   3. 读数是钩子 `window.__owOsuCursorLayer()`（`src/modes/osu/osuCursorLayer.ts`）：渲染器这一帧真正写进 Pixi 节点的值（画布像素）。
//      **预测值只用本文件和 spec 里写的官方常数与公式**（出处写在旁边，`pinned-b11b274d`），不 import 产品里的曲线函数。
//      产品代码只出现 `createOsuPlayfieldTransform`（osu!px ↔ 画布像素的唯一换算点）与读数的类型。

import { selectOption } from './dropdown'
import { expect, type Page } from '@playwright/test'
import type { OsuCursorReading } from '../../src/modes/osu/osuCursorLayer.ts'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'
import { gotoSongSelect } from './navigation'
import { closeSongSelectMods } from './songSelect43d'
import { installTrackTimeCapture } from './trackTime'
import { waitForGameplayPlaying } from './gameplayReady'
import { buildOsz17b } from './osu17b-fixtures'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export type { OsuCursorReading }

/** 官方 `OsuCursor.SIZE`（`OsuCursor.cs:25`）：光标外环的直径（osu px）。 */
export const CURSOR_SIZE_OSU = 28
/** 官方涟漪：直径 128 × 光标尺寸；`ScaleTo(0.1)` 再 `ScaleTo(1, 700, Easing.Out)`；alpha 0.1 线性到 0（`CursorRippleVisualiser.cs`）。 */
export const RIPPLE_SIZE_OSU = 128
export const RIPPLE_MS = 700
/** 官方拖尾（`CursorTrail.cs`）：片龄 300 ms 淡出，指数 4，起始 alpha 0.8；片宽 = 贴图宽 48 × 光标缩放 × 0.8（Argon 拖尾缩放）。 */
export const TRAIL_PART_WIDTH_OSU = 38.4
/** 片间距 = 48 / 2.5 × 0.4 = 7.68 局部单位，× 0.8 = 6.144 osu px（`CursorTrail.cs:201`、`ArgonCursorTrail.cs:14`）。 */
export const TRAIL_SPACING_OSU = 6.144

const NO_SAMPLE = '0:0:0:0:'

/**
 * 一份 osu 谱：`cs` 可调。第一个物件在 1.5 s、第二个在 30 s：
 *   - 第一个物件早，前奏跳过按钮（首个物件前 1 s 之前一直在，`skipIntroTarget.ts`）在开局半秒内就收了——它盖在游玩区右下，会吞掉落在它上面的指针事件；
 *   - 第二个物件晚，整局在 30 s 之前不会结束（所有物件判完才进结算）。测试都在 20 s 内做完，第一个物件的 miss 与光标层无关。
 */
export function mapOsz17c(cs: number, setId: number, title: string): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:17c
ArtistUnicode:17c
Creator:17c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:${cs}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,1500,5,0,${NO_SAMPLE}
120,260,30000,1,0,${NO_SAMPLE}
`
  return buildOsz17b(text, '17c.osu', 40000)
}

export interface Settings17c {
  readonly trail?: boolean
  readonly ripple?: boolean
  readonly border?: 'none' | 'corners' | 'full'
  readonly cursorSize?: number
  readonly autoSize?: boolean
}

/** 打开设置抽屉，用真实控件改，再关上（首页 / 选歌页的工具栏入口）。 */
export async function applySettings17c(page: Page, s: Settings17c): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  if (s.trail !== undefined) await page.getByTestId('settings-osu-cursor-trail-toggle').setChecked(s.trail)
  if (s.ripple !== undefined) await page.getByTestId('settings-osu-cursor-ripples-toggle').setChecked(s.ripple)
  if (s.border !== undefined) await selectOption(page.getByTestId('settings-osu-playfield-border-style'), s.border)
  if (s.cursorSize !== undefined) await page.getByTestId('settings-gameplay-cursor-size').fill(String(s.cursorSize))
  if (s.autoSize !== undefined) await page.getByTestId('settings-auto-cursor-size-toggle').setChecked(s.autoSize)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

export interface Play17c {
  readonly box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
  /** osu!px → 页面客户端坐标（`page.mouse` 用）。 */
  readonly toClient: (x: number, y: number) => { x: number; y: number }
  /** osu!px → 舞台内的画布坐标（读数用）。 */
  readonly toCanvas: (x: number, y: number) => { x: number; y: number }
  /** 1 个 osu 像素的画布像素数（产品换算点给的）。 */
  readonly scale: number
}

/** 首页 → 选歌 →（可选）改设置 → 导入 .osz → 开始 → 等时钟真的在走。 */
export async function startPlay17c(page: Page, osz: Buffer, fileName: string, settings: Settings17c = {}): Promise<Play17c> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await applySettings17c(page, settings)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fileName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  return playGeometry(page)
}

/** 读舞台矩形并建换算（回放进入走别的入口，所以单独拿出来）。 */
export async function playGeometry(page: Page): Promise<Play17c> {
  await page.waitForTimeout(300) // `ResizeObserver` 追加纠正画布尺寸是异步的
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return {
    box,
    scale: transform.scale,
    toCanvas: (x, y) => transform.toCanvas(x, y),
    toClient: (x, y) => {
      const p = transform.toCanvas(x, y)
      return { x: box.left + p.x, y: box.top + p.y }
    },
  }
}

export async function readCursor(page: Page): Promise<OsuCursorReading> {
  const r = await page.evaluate(() => (window as unknown as { __owOsuCursorLayer?: () => unknown }).__owOsuCursorLayer?.() ?? null)
  expect(r, '钩子 __owOsuCursorLayer 应存在（osu 渲染器已构造）').not.toBeNull()
  return r as OsuCursorReading
}

/** 页内 rAF 逐帧采样：每帧把 `__owOsuCursorLayer()` 的读数收进数组。 */
export async function startCursorSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __ow17cSamples?: unknown[]; __ow17cStop?: () => void; __owOsuCursorLayer?: () => unknown }
    w.__ow17cSamples = []
    let stop = false
    w.__ow17cStop = () => {
      stop = true
    }
    const tick = (): void => {
      if (stop) return
      const snap = w.__owOsuCursorLayer?.()
      if (snap) w.__ow17cSamples!.push(snap)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export async function stopCursorSampler(page: Page): Promise<OsuCursorReading[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __ow17cSamples?: unknown[]; __ow17cStop?: () => void }
    w.__ow17cStop?.()
    return (w.__ow17cSamples ?? []) as never
  })
}

/** 舞台与画布此刻的系统指针样式（computed `cursor`）。 */
export async function readSystemCursor(page: Page): Promise<{ stage: string; canvas: string }> {
  return page.evaluate(() => {
    const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const canvas = stage.querySelector('canvas') as HTMLCanvasElement
    return { stage: getComputedStyle(stage).cursor, canvas: getComputedStyle(canvas).cursor }
  })
}

/** 应用级菜单光标这一帧写进节点的值（17e，钩子 `window.__owMenuCursor()`，类型见 `src/shell/MenuCursor.svelte`）。 */
export interface MenuCursorReading {
  readonly timeMs: number
  readonly hasPointer: boolean
  readonly x: number
  readonly y: number
  readonly alpha: number
  readonly scale: number
  readonly rotation: number
  readonly additiveAlpha: number
  readonly sizePx: number
}

export async function readMenuCursor(page: Page): Promise<MenuCursorReading> {
  const r = await page.evaluate(() => (window as unknown as { __owMenuCursor?: () => unknown }).__owMenuCursor?.() ?? null)
  expect(r, '钩子 __owMenuCursor 应存在（App 已挂载菜单光标）').not.toBeNull()
  return r as MenuCursorReading
}

/** 渲染器创建过的 Pixi 节点计数（池化断言用）。 */
export async function readCreatedNodes(page: Page): Promise<Record<string, number>> {
  const r = await page.evaluate(() => (window as unknown as { __owOsuFeedbackStats?: () => { created: Record<string, number> } }).__owOsuFeedbackStats?.().created ?? null)
  expect(r, '钩子 __owOsuFeedbackStats 应存在').not.toBeNull()
  return r as Record<string, number>
}

/**
 * 把鼠标移到某个 osu 坐标，并等渲染器再走 150 ms 的游玩时间（足够把这一下位置样本消化掉）。
 * 只靠钩子里的游玩时间，**不依赖光标精灵本身**：别的用例（拖尾、涟漪、边框）要的是「鼠标已经在那里」，它们的断言各自读各自的读数，
 * 光标精灵画没画对只由 E1b 与 E5 断言——这样拔掉任何一件，红的恰好是它自己的用例。
 */
export async function moveMouseToOsu(page: Page, play: Play17c, x: number, y: number): Promise<void> {
  const p = play.toClient(x, y)
  await page.mouse.move(p.x, p.y)
  const t0 = (await readCursor(page)).trackTimeMs
  await expect.poll(async () => (await readCursor(page)).trackTimeMs, { timeout: 5000, message: '游玩时间应在走' }).toBeGreaterThanOrEqual(t0 + 150)
}

/** 光标精灵在 osu 坐标 (x, y)（容差 1.5 画布像素）。 */
export async function expectCursorAt(page: Page, play: Play17c, x: number, y: number): Promise<void> {
  const want = play.toCanvas(x, y)
  await expect
    .poll(async () => {
      const c = (await readCursor(page)).cursor
      return c.visible ? Math.hypot(c.x - want.x, c.y - want.y) : Number.POSITIVE_INFINITY
    }, { timeout: 5000, message: `光标应落到 osu (${x}, ${y})` })
    .toBeLessThan(1.5)
}
