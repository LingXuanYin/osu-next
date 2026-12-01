// 37b：背景视频的出现、在播、与音轨同步、放完淡出——从真实入口（导入 → 选歌 → 开始游玩）出发。
//
// 视频夹具是本仓自己用 ffmpeg 生成的（`tests/fixtures/37b-video/README.md` 有命令），AV1 装在 `.mp4` 里：开放编解码，Playwright 的 chromium 能解；
// 扩展名必须在官方白名单里（`.webm` 不在）。谱面是脚本生成的合成夹具，没有任何社区素材。
//
// 读数：故事板钩子 `__owStoryboardState()`（`underlay.videos[]`：currentS、targetS、playbackRate、alpha、seekCount、errored……）、背景钩子 `__owBackdropState()`、
// 画布像素（`page.screenshot()`）。不读 DOM——36c 之后背景与故事板都画在同一个 Pixi 帧缓冲里。
//
// 每条用例的「拔线」（让这条接线失效、用例必须红）写在用例头注释里；单测接缝上的先红证据在 `37b-evidence/`。

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { hideBreakOverlayForPixels } from './helpers/pauseMenu'
import {
  grayPng,
  probeRgb,
  sbToPage,
  shotRegion,
  stageBox,
  storyboardState,
  waitTrackTime,
  type StoryboardVideoStateLike,
} from './helpers/framebuffer36c'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(180_000)

const FIXTURES = path.resolve(process.cwd(), 'tests', 'fixtures', '37b-video')
const fixture = (name: string): Uint8Array => Uint8Array.from(readFileSync(path.join(FIXTURES, name)))
const AV1_A = fixture('clip-av1.mp4') // 4 s，testsrc2（彩色，有运动）
const VIDEO_MS = 4000
/** 静态背景的灰度；默认压暗 0.7（根 tint 0x4d）下读数约 200 × 77 / 255。 */
const BG_GRAY = 200
const DIM_070 = (BG_GRAY * 77) / 255

// ---------------------------------------------------------------------------
// 谱面夹具
// ---------------------------------------------------------------------------

interface OszSpec {
  title: string
  setId: number
  /** `[Events]` 里背景事件之后的行。 */
  events?: string[]
  files?: Record<string, Uint8Array>
  epilepsy?: boolean
  audioMs?: number
  /** 第一个圈的时刻（毫秒），缺省 300；第二个圈固定在 600000，保证读数期间本局不会完成。 */
  firstObjectMs?: number
  /** 首个圈的位置（osu! 像素，缺省 256,192 = 画布正中）。读画布中点亮度又要等到首个圈显示之后的用例要把它挪开（171）。 */
  firstObjectAt?: readonly [number, number]
}

function osz(spec: OszSpec): { name: string; mimeType: string; buffer: Buffer } {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
EpilepsyWarning: ${spec.epilepsy ? 1 : 0}

[Metadata]
Title:${spec.title}
TitleUnicode:${spec.title}
Artist:37b
ArtistUnicode:37b
Creator:37b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${spec.setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
0,0,"bg.png",0,0
${(spec.events ?? []).join('\n')}

[HitObjects]
${(spec.firstObjectAt ?? [256, 192]).join(',')},${spec.firstObjectMs ?? 300},5,0,0:0:0:0:
256,192,600000,5,0,0:0:0:0:
`
  const wav = synthSoundDataUri({ durationMs: spec.audioMs ?? 20000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const archive: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64')),
    'bg.png': Uint8Array.from(grayPng(BG_GRAY)),
  }
  for (const [name, bytes] of Object.entries(spec.files ?? {})) archive[name] = bytes
  return { name: `${spec.title}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(archive)) }
}

// ---------------------------------------------------------------------------
// 驱动
// ---------------------------------------------------------------------------

interface Settings {
  storyboard?: boolean
  dim?: number
  blur?: number
  lighten?: boolean
  fadeRed?: boolean
}

/** 选歌页 → 设置（真实入口：设置抽屉里的控件）。 */
async function applySettings(page: Page, s: Settings): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const setRange = async (testid: string, level: number): Promise<void> => {
    await page.getByTestId(testid).evaluate((el, v) => {
      const input = el as HTMLInputElement
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, Math.round(level * 100))
  }
  if (s.dim !== undefined) await setRange('settings-background-dim', s.dim)
  if (s.blur !== undefined) await setRange('settings-background-blur', s.blur)
  if (s.storyboard !== undefined) await page.getByTestId('settings-storyboard-video-toggle').setChecked(s.storyboard)
  if (s.lighten !== undefined) await page.getByTestId('settings-lighten-during-breaks-toggle').setChecked(s.lighten)
  if (s.fadeRed !== undefined) await page.getByTestId('settings-fade-playfield-when-health-low-toggle').setChecked(s.fadeRed)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

async function importOsz(page: Page, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(file)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
}

/** 导入 → 选歌 →（可选）设置、mods → 开始游玩，等到时钟在走。 */
async function begin(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, opts: { settings?: Settings; mods?: readonly string[] } = {}): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  if (opts.settings) await applySettings(page, opts.settings)
  await importOsz(page, file)
  for (const acronym of opts.mods ?? []) {
    await openSongSelectMods(page)
    await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
    await closeSongSelectMods(page)
  }
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  // 本文件量的都是背景 / 故事板压暗后的亮度；间奏覆盖层（中央阴影）盖在画布中点上，截图读数会比 GL 读回高（160）。
  await hideBreakOverlayForPixels(page)
}

async function videos(page: Page): Promise<StoryboardVideoStateLike[]> {
  return (await storyboardState(page))?.underlay?.videos ?? []
}

async function readVideo(page: Page, index = 0): Promise<{ track: number; v: StoryboardVideoStateLike | null }> {
  return page.evaluate((i) => {
    const w = window as unknown as {
      __owCurrentTrackTimeMs: () => number
      __owStoryboardState?: () => { underlay: { videos: unknown[] } | null }
    }
    return { track: w.__owCurrentTrackTimeMs(), v: (w.__owStoryboardState?.().underlay?.videos[i] ?? null) as never }
  }, index)
}

/** 画布中央一块（宽高各取 40%，避开四周的 HUD）亮度的标准差：均匀的静态背景 ≈ 0，彩色视频帧明显更大。 */
async function lumaSpread(page: Page, box?: { x: number; y: number; width: number; height: number }): Promise<number> {
  const b = await stageBox(page)
  const png = await shotRegion(page, box ?? { x: b.x + b.width * 0.3, y: b.y + b.height * 0.3, width: b.width * 0.4, height: b.height * 0.4 })
  const luma: number[] = []
  for (let y = 4; y < png.height; y += 10) {
    for (let x = 4; x < png.width; x += 10) {
      const [r, g, b] = png.getPixel(x, y)
      luma.push(0.2126 * r + 0.7152 * g + 0.0722 * b)
    }
  }
  const mean = luma.reduce((a, b) => a + b, 0) / luma.length
  return Math.sqrt(luma.reduce((a, b) => a + (b - mean) ** 2, 0) / luma.length)
}

async function centerRgb(page: Page): Promise<[number, number, number]> {
  const b = await stageBox(page)
  return probeRgb(page, b.x + b.width / 2, b.y + b.height / 2, 12)
}

/**
 * 读画布两侧边缘（4:3 之外）的颜色：y 取画布高度的 25%，不取中线。
 * 中线上贴着左右两缘的是 Argon HUD 的判定误差条（官方 `ArgonSkin.cs:214-225`：两条 `HitErrorMeter`，Anchor CentreLeft / CentreRight；盒子 26 × 204，
 * 见 `hudLayout.ts` 的 `HIT_ERROR`），x = 20 处的 12 px 方块读到的是它的色条与半透明底（左缘中线实测 85.7,75.4,116.1，背景压暗 1 时 47.2），不是背景；
 * 25% 处（y = 180）上面是血条与排名卡（y ≤ 150）、下面是误差条（y ≥ 258），夹着的这一段只有背景（2026-11-11 本机逐 60 px 扫描：y = 90 / 150 / 210 / 510 起读数恒为压暗后的背景灰）。
 */
const EDGE_Y_RATIO = 0.25
async function edgeRgb(page: Page, side: 'left' | 'right'): Promise<[number, number, number]> {
  const b = await stageBox(page)
  return probeRgb(page, side === 'left' ? b.x + 20 : b.x + b.width - 20, b.y + b.height * EDGE_Y_RATIO, 12)
}

/** 视觉轮的截图：设了 `OW_37B_SHOTS`（目录）就写到那里，否则不存（用例里的像素断言不依赖它）。 */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_37B_SHOTS
  if (dir) await page.screenshot({ path: path.join(dir, `${name}.png`) })
}

function near(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected.toFixed(1)} ± ${tol}，实测 ${actual.toFixed(1)}`).toBeLessThanOrEqual(tol)
}

// ---------------------------------------------------------------------------
// 视频
// ---------------------------------------------------------------------------

const START = 500
const playOsz = (title: string, setId: number, extra: Partial<OszSpec> = {}) =>
  osz({ title, setId, events: [`Video,${START},"clip.mp4"`], files: { 'clip.mp4': AV1_A }, ...extra })

// 拔线：`Gameplay.svelte` 不给场景传 `resolveVideo`（或 `resolveStoryboardVideo` 恒返回 null）→ `videos` 恒为空，红；
// `StoryboardStage.update` 不驱动视频 → `started` 恒为假，红；放完后不淡出（`videoAlpha` 恒 1）→ 末尾 alpha 与像素两条红。
test('视频：出现、在播、与音轨同步（±0.3 s）、不重播；放完淡出，露出压暗的静态背景', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, playOsz('37b 视频播放', 370001))
  await expect.poll(async () => (await videos(page))[0]?.started ?? false, { timeout: 25_000, message: '视频应该被建出来并起播' }).toBe(true)
  await expect.poll(async () => (await videos(page))[0]?.alpha ?? 0, { timeout: 25_000, message: '起点后 500 ms 淡入到 1' }).toBeGreaterThan(0.99)

  const reads: Array<{ track: number; v: StoryboardVideoStateLike }> = []
  for (let i = 0; i < 5; i++) {
    const r = await readVideo(page)
    expect(r.v, '视频实体在').not.toBeNull()
    reads.push({ track: r.track, v: r.v! })
    await page.waitForTimeout(350)
  }
  for (let i = 1; i < reads.length; i++) expect(reads[i]!.v.currentS, '视频的 currentTime 在推进').toBeGreaterThan(reads[i - 1]!.v.currentS)
  for (const { track, v } of reads) near(v.currentS, (track - START) / 1000, 0.3, '视频位置与音轨位置的偏差')
  expect(reads[0]!.v.playbackRate).toBe(1)
  expect(reads[0]!.v.errored).toBe(false)
  const spread = await lumaSpread(page)
  test.info().annotations.push({ type: 'luma-spread-video', description: spread.toFixed(2) })
  expect(spread, '视频帧画在画布上（不是均匀的静态背景）').toBeGreaterThan(4)
  // 没有顶层 Scale 命令：铺满画布——左右两侧的边缘也是视频的颜色（有色相，不是均匀灰的静态背景）。
  for (const side of ['left', 'right'] as const) {
    const rgb = await edgeRgb(page, side)
    expect(Math.max(...rgb) - Math.min(...rgb), `画布${side === 'left' ? '左' : '右'}缘处是视频的颜色（有色相）：${rgb.map((c) => c.toFixed(0)).join(',')}`).toBeGreaterThan(12)
  }
  await shot(page, 'video-playing')

  // 放完：起点 + 时长 − 500 起 500 ms 淡出，之后不重播。
  await waitTrackTime(page, START + VIDEO_MS + 700, 30_000)
  const end = await readVideo(page)
  expect(end.v!.alpha, '放完后视频完全淡出').toBe(0)
  expect(end.v!.seekCount, '全程只有起播前后的少数几次对齐，不是反复 seek').toBeLessThan(4)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, DIM_070, 8, '放完后画布中心 = 压暗 0.7 的静态背景')
  expect(await lumaSpread(page), '放完后画面是均匀的静态背景').toBeLessThan(2)
  await shot(page, 'video-ended-reveal')
  expect(errors).toEqual([])
})
