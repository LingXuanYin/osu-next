// 37b：背景视频、「故事板 / 视频」总开关、压暗 / 模糊 / 间奏减弱、同名背景、过渡屏癫痫卡、失败红闪开关——从真实入口（导入 → 选歌 → 开始游玩）出发。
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
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { failerOsz } from './helpers/failFixtures'
import { hideBreakOverlayForPixels } from './helpers/pauseMenu'
import {
  backdropState,
  grayPng,
  probeRgb,
  sbToPage,
  shotRegion,
  stageBox,
  storyboardState,
  waitBackdropSettled,
  waitTrackTime,
  type StoryboardVideoStateLike,
} from './helpers/framebuffer36c'
import { installLoaderClock, installFocusStub, advanceToAssembled, advanceToRelease, loaderRoot, setLoaderElapsed, startFromSelect, openLibraryWith } from './helpers/loader16b'
import { buildPng, buildSolidColorPng } from './helpers/pngTools'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(180_000)

const FIXTURES = path.resolve(process.cwd(), 'tests', 'fixtures', '37b-video')
const fixture = (name: string): Uint8Array => Uint8Array.from(readFileSync(path.join(FIXTURES, name)))
const AV1_A = fixture('clip-av1.mp4') // 4 s，testsrc2（彩色，有运动）
const AV1_B = fixture('clip-av1-b.mp4') // 4 s，色条（和 A 的字节不同）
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

/** 画布中央 300×100 px 里相邻像素（横向）亮度差的最大值：清晰的硬边大，被 σ 25 模糊过的小。 */
async function maxHorizontalStep(page: Page): Promise<number> {
  const b = await stageBox(page)
  const png = await shotRegion(page, { x: b.x + b.width / 2 - 150, y: b.y + b.height / 2 - 50, width: 300, height: 100 })
  let max = 0
  for (let y = 0; y < png.height; y++) {
    let prev = 0
    for (let x = 0; x < png.width; x++) {
      const [r, g, bl] = png.getPixel(x, y)
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl
      if (x > 0) max = Math.max(max, Math.abs(l - prev))
      prev = l
    }
  }
  return max
}

/** 失败现场：播放状态、背景与故事板层的状态、各视频实体的状态（写进断言信息）。 */
async function sceneDiagnostics(page: Page): Promise<string> {
  const playState = await page.getByTestId('gameplay').getAttribute('data-play-state').catch(() => null)
  const b = await backdropState(page)
  const sb = await storyboardState(page)
  return JSON.stringify({
    playState,
    backdrop: b && { mode: b.mode, dim: b.dim, tint: b.tint, blurSigma: b.blurSigma, imageSize: b.imageSize, redrawCount: b.redrawCount },
    underlay: sb?.underlay && { shown: sb.underlay.shown, visible: sb.underlay.visible, dim: sb.underlay.dim, tint: sb.underlay.tint },
    videos: sb?.underlay?.videos ?? [],
  })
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
test('视频：出现、在播、与音轨同步（±0.3 s）、不重播；放完淡出，露出压暗的静态背景', async ({ page }) => {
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

// 拔线：`scenePlayback()` 的 `rate` 恒为 1 → `playbackRate` 不是 1.5，红；
test('视频：DT 下播放速率等于游玩速率（1.5），且不靠反复 seek 硬追', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, playOsz('37b 视频 DT', 370002), { mods: ['DT'] })
  await expect.poll(async () => (await videos(page))[0]?.started ?? false, { timeout: 25_000 }).toBe(true)
  await expect.poll(async () => (await videos(page))[0]?.alpha ?? 0, { timeout: 25_000 }).toBeGreaterThan(0.5)
  const a = await readVideo(page)
  await page.waitForTimeout(1000)
  const b = await readVideo(page)
  expect(a.v!.playbackRate, '视频元素的 playbackRate = DT 的 1.5').toBeCloseTo(1.5, 5)
  const ratio = (b.v!.currentS - a.v!.currentS) / ((b.track - a.track) / 1000)
  near(ratio, 1, 0.12, '视频走的秒数 / 音轨走的秒数')
  near(b.v!.currentS, (b.track - START) / 1000, 0.3, 'DT 下视频位置与音轨位置的偏差')
  expect(b.v!.seekCount, '速率对了就不需要反复 seek').toBeLessThanOrEqual(2)
  expect(errors).toEqual([])
})

// 拔线：`scenePlayback()` 的 `playing` 恒为 true → 暂停时 currentS 照样前进，红。
test('视频：暂停时视频暂停', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, playOsz('37b 视频暂停', 370003))
  await expect.poll(async () => (await videos(page))[0]?.alpha ?? 0, { timeout: 25_000 }).toBeGreaterThan(0.99)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  const a = await readVideo(page)
  await page.waitForTimeout(900)
  const b = await readVideo(page)
  near(b.track, a.track, 1, '暂停中音轨不走')
  near(b.v!.currentS, a.v!.currentS, 0.03, '暂停中视频不走')
  expect(errors).toEqual([])
})

// 拔线：`resolveStoryboardVideo` 只取第一条 / 都用 `beatmap.videoFile` 的字节 → 第二条的 blob 大小不对，或 videos 只有一项，红。
test('视频：两条 Video 事件各建一个实体，各用自己路径的字节、各按自己的起点播放；取不到的那一条只影响它自己', async ({ page }) => {
  await page.addInitScript(() => {
    const sizes: number[] = []
    ;(window as unknown as { __37bBlobSizes: number[] }).__37bBlobSizes = sizes
    const orig = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob && obj.type.startsWith('video/')) sizes.push(obj.size)
      return orig(obj)
    }
  })
  const errors = collectPageErrors(page)
  const spec = osz({
    title: '37b 两条视频',
    setId: 370004,
    events: ['Video,0,"a.mp4"', 'Video,1500,"b.mp4"', 'Video,0,"missing.mp4"'],
    files: { 'a.mp4': AV1_A, 'b.mp4': AV1_B },
  })
  await begin(page, spec)
  await expect.poll(async () => (await videos(page)).length, { timeout: 25_000 }).toBe(2)
  const states = await videos(page)
  expect(states.map((v) => [v.path, v.startMs])).toEqual([
    ['a.mp4', 0],
    ['b.mp4', 1500],
  ])
  const sizes = await page.evaluate(() => (window as unknown as { __37bBlobSizes: number[] }).__37bBlobSizes)
  expect(sizes, '各用自己路径那份字节（不是都用第一条的）；missing.mp4 没有字节、不建').toEqual([AV1_A.byteLength, AV1_B.byteLength])
  await expect.poll(async () => (await videos(page)).every((v) => v.started), { timeout: 25_000 }).toBe(true)
  const r = await readVideo(page, 1)
  near(r.v!.currentS, (r.track - 1500) / 1000, 0.3, '第二条按自己的起点播放')
  expect((await videos(page)).every((v) => !v.errored)).toBe(true)
  expect(errors).toEqual([])
})

// 拔线：`placeVideo` 的 `hasScaleCommand` 恒 false → 有 Scale 命令也铺满，左侧采样点是视频色，红；视频实体不求值命令（缩放不生效）→ 同样红。
test('视频命令：有顶层 Scale 命令时按视频像素大小（不铺满），命令照常求值', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 视频命令', setId: 370016, events: [`Video,${START},"clip.mp4"`, ' S,0,0,600000,0.5'], files: { 'clip.mp4': AV1_A } }))
  await expect.poll(async () => (await videos(page))[0]?.alpha ?? 0, { timeout: 25_000 }).toBeGreaterThan(0.99)
  const box = await stageBox(page)
  const left = await edgeRgb(page, 'left')
  for (const c of left) near(c, DIM_070, 8, 'Scale 0.5：视频只占画布中央一块，左侧仍是压暗的静态背景')
  const centre = await lumaSpread(page, { x: box.x + box.width / 2 - 100, y: box.y + box.height / 2 - 50, width: 200, height: 100 })
  expect(centre, '画布中央有视频帧').toBeGreaterThan(4)
  await shot(page, 'video-scale-command')
  expect(errors).toEqual([])
})

// 拔线：视频被送进背景的模糊缓存（或把背景 σ 也套给视频）→ 画面中央的硬边被抹开，最大相邻差降到 1 左右，红。
test('视频不随背景模糊：模糊 1 时背景 σ = 25，视频帧仍然清晰', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, playOsz('37b 视频不模糊', 370017), { settings: { blur: 1 } })
  await expect.poll(async () => (await videos(page))[0]?.alpha ?? 0, { timeout: 25_000 }).toBeGreaterThan(0.99)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 25 })
  const step = await maxHorizontalStep(page)
  process.stdout.write(`[37b-blur-video] maxHorizontalStep=${step.toFixed(1)}\n`)
  expect(step, '视频的硬边没有被模糊抹开').toBeGreaterThan(4)
  await shot(page, 'video-blur-1')
  expect(errors).toEqual([])
})

// 拔线：实体失败时抛错而不是撤销 → console 有错；失败后不退回静态背景（仍在等视频）→ 像素那一条红。
test('视频：文件损坏（解码失败）时退回静态背景，不提示，console 无错误', async ({ page }) => {
  const errors = collectPageErrors(page)
  const garbage = Uint8Array.from({ length: 6000 }, (_, i) => (i * 37 + 11) & 0xff)
  await begin(page, osz({ title: '37b 视频损坏', setId: 370005, events: [`Video,${START},"clip.mp4"`], files: { 'clip.mp4': garbage } }))
  await expect.poll(async () => (await videos(page))[0]?.errored ?? false, { timeout: 25_000, message: '解码失败 → 实体撤销并标记失败' }).toBe(true)
  expect((await videos(page))[0]!.revoked, '撤销了 blob URL').toBe(true)
  await waitTrackTime(page, 1500)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, DIM_070, 8, '退回压暗 0.7 的静态背景')
  expect(errors).toEqual([])
})

// 格式探针（D367）：白名单里每个扩展名各一份真容器。页面里先用 `<video>` 自己试一遍能不能解码（canPlayType 与 loadeddata / error），
// 再走产品路径：播得了的必须出视频，播不了的必须退回静态背景，两种情形 console 都无错误。读数写进 annotations。
const FORMATS = [
  { file: 'clip-av1.mp4', mime: 'video/mp4', mustPlay: true },
  { file: 'clip-av1.m4v', mime: 'video/mp4', mustPlay: true },
  { file: 'legacy-h264.mp4', mime: 'video/mp4', mustPlay: false },
  { file: 'legacy-h264.mov', mime: 'video/quicktime', mustPlay: false },
  { file: 'legacy-mpeg4.avi', mime: 'video/x-msvideo', mustPlay: false },
  { file: 'legacy-flv1.flv', mime: 'video/x-flv', mustPlay: false },
  { file: 'legacy-wmv2.wmv', mime: 'video/x-ms-wmv', mustPlay: false },
  { file: 'legacy-mpeg1.mpg', mime: 'video/mpeg', mustPlay: false },
] as const

for (const f of FORMATS) {
  test(`格式探针（D367）：${f.file}——播得了就出视频，播不了就退回静态背景，console 无错误`, async ({ page }) => {
    const errors = collectPageErrors(page)
    const bytes = fixture(f.file)
    const ext = path.extname(f.file)
    await begin(page, osz({ title: `37b 格式 ${f.file}`, setId: 370100 + FORMATS.indexOf(f), events: [`Video,0,"v${ext}"`], files: { [`v${ext}`]: bytes } }))
    // 页面里直接试解码：同一份字节、同一个 MIME。
    const probe = await page.evaluate(
      async ({ data, mime }) => {
        const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }))
        const el = document.createElement('video')
        el.muted = true
        el.preload = 'auto'
        const outcome = await new Promise<string>((resolve) => {
          const timer = setTimeout(() => resolve('timeout'), 8000)
          el.addEventListener('loadeddata', () => (clearTimeout(timer), resolve('decoded')))
          el.addEventListener('error', () => (clearTimeout(timer), resolve('error')))
          el.src = url
        })
        el.removeAttribute('src')
        el.load()
        URL.revokeObjectURL(url)
        return { canPlayType: el.canPlayType(mime), outcome }
      },
      { data: Array.from(bytes), mime: f.mime },
    )
    // 产品路径：等实体出结果。
    await expect
      .poll(async () => {
        const v = (await videos(page))[0]
        return v ? (v.errored ? 'fallback' : v.readyState >= 2 && v.started ? 'plays' : 'pending') : 'none'
      }, { timeout: 30_000, message: '视频要么播起来、要么退回静态背景' })
      .toMatch(/^(plays|fallback)$/)
    const v = (await videos(page))[0]!
    const result = v.errored ? 'fallback' : 'plays'
    process.stdout.write(`[37b-format] ${f.file} canPlayType=${JSON.stringify(probe.canPlayType)} decode=${probe.outcome} product=${result}
`)
    test.info().annotations.push({ type: `format:${f.file}`, description: `canPlayType=${JSON.stringify(probe.canPlayType)} decode=${probe.outcome} product=${result}` })
    expect(result === 'plays', `产品路径与页面里直接解码一致（decode=${probe.outcome}）`).toBe(probe.outcome === 'decoded')
    if (f.mustPlay) expect(result, `${f.file} 应能播`).toBe('plays')
    if (result === 'fallback') {
      await waitTrackTime(page, 1000)
      await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
      // 等画面到位再读（容差不动）：读不到静态背景时把现场写进信息，并附整屏截图。
      await expect
        .poll(async () => (await centerRgb(page)).every((c) => Math.abs(c - DIM_070) <= 8), { timeout: 5000 })
        .toBe(true)
        .catch(async (e: unknown) => {
          await test.info().attach(`fallback-${f.file}`, { body: await page.screenshot(), contentType: 'image/png' })
          throw new Error(`播不了：退回压暗 0.7 的静态背景——读到 ${(await centerRgb(page)).map((c) => c.toFixed(1)).join(',')}，期望 ${DIM_070.toFixed(1)} ± 8；现场 ${await sceneDiagnostics(page)}\n${String(e)}`)
        })
    }
    expect(errors).toEqual([])
  })
}

// ---------------------------------------------------------------------------
// 总开关 + 过渡屏癫痫卡
// ---------------------------------------------------------------------------

async function cardState(page: Page): Promise<{ visible: string | null; opacity: number; count: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="loader-card-epilepsy"]') as HTMLElement | null
    return { visible: el?.getAttribute('data-visible') ?? null, opacity: el ? Number(getComputedStyle(el).opacity) : -1, count: document.querySelectorAll('[data-testid="loader-card-epilepsy"]').length }
  })
}

async function startCardTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __37bTrace: Array<{ t: number; opacity: number }>; __37bTraceOn: boolean }
    w.__37bTrace = []
    w.__37bTraceOn = true
    const tick = (): void => {
      if (!w.__37bTraceOn) return
      const el = document.querySelector('[data-testid="loader-card-epilepsy"]') as HTMLElement | null
      if (el) w.__37bTrace.push({ t: performance.now(), opacity: Number(getComputedStyle(el).opacity) })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopCardTrace(page: Page): Promise<Array<{ t: number; opacity: number }>> {
  return page.evaluate(() => {
    const w = window as unknown as { __37bTrace: Array<{ t: number; opacity: number }>; __37bTraceOn: boolean }
    w.__37bTraceOn = false
    return w.__37bTrace
  })
}

async function toggleStoryboardInLoader(page: Page, on: boolean): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-storyboard-video-toggle').setChecked(on)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

// 拔线：`PlayerLoader` 不把 `showStoryboard` 传给 `buildCards` → 关掉时卡仍可见，红；`storyboardShown` 不传给场景 → 关掉后 `shown` 仍为真、视频仍在，红；
// `.loader-card` 去掉 opacity 的 transition → 切换时 250 ms 内读不到中间值，红。
test('总开关：过渡屏上切换时癫痫卡 250 ms 淡出 / 淡回（仍在列表里），故事板与视频随之隐藏 / 回来，压暗不受影响', async ({ page }) => {
  await installLoaderClock(page)
  await installFocusStub(page)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await openLibraryWith(page, osz({ title: '37b 总开关', setId: 370006, epilepsy: true, events: [`Video,${START},"clip.mp4"`], files: { 'clip.mp4': AV1_A } }))
  await startFromSelect(page)
  await advanceToAssembled(page)
  await setLoaderElapsed(page, 1500) // 侧边的卡 750 ms 起、500 ms 淡入完（官方 `PlayerLoader` 的侧边显示），到这里整张卡在位

  // 开着进来：卡可见；视频已建出（Gameplay 在过渡屏后面装配）。
  expect(await cardState(page)).toMatchObject({ visible: 'true', count: 1 })
  await shot(page, 'loader-card-on')
  expect((await storyboardState(page))?.underlay?.shown).toBe(true)
  await expect.poll(async () => (await videos(page)).length).toBe(1)

  // 开 → 关：卡约 250 ms 淡到 0（页内每帧记一次不透明度，切换前开始记，切换后停），期间读得到中间值；故事板整层隐藏。
  await startCardTrace(page)
  await toggleStoryboardInLoader(page, false)
  await expect.poll(async () => (await cardState(page)).opacity, { timeout: 3000 }).toBe(0)
  const trace = await stopCardTrace(page)
  const fadeStart = trace.find((p) => p.opacity < 0.99)
  const fadeEnd = trace.find((p) => p.opacity === 0)
  expect(fadeStart && fadeEnd, `淡出过程中读到了中间值：${JSON.stringify(trace.filter((_, i) => i % 4 === 0))}`).toBeTruthy()
  expect(trace.some((p) => p.opacity > 0.02 && p.opacity < 0.98), '中间值').toBe(true)
  const fadeMs = fadeEnd!.t - fadeStart!.t
  test.info().annotations.push({ type: 'card-fade-ms', description: fadeMs.toFixed(0) })
  near(fadeMs, 250, 120, '癫痫卡淡出时长')
  expect(await cardState(page)).toMatchObject({ visible: 'false', count: 1 })
  expect((await storyboardState(page))?.underlay?.shown, '故事板整层隐藏').toBe(false)
  await shot(page, 'loader-card-off')
  expect((await backdropState(page))?.dim, '压暗不受影响（过渡屏期间固定档 0）').toBe(0)

  // 关 → 开：淡回 1，故事板回来。
  await toggleStoryboardInLoader(page, true)
  await expect.poll(async () => (await cardState(page)).opacity, { timeout: 3000 }).toBe(1)
  expect((await storyboardState(page))?.underlay?.shown, '故事板回来').toBe(true)

  // 放行后视频在播。
  // 点设置的交互都记在钟面 1500 ms；放行要求距上次交互严格大于 1500 ms（闲置，见 16b 的闲置用例），所以第一次就绪检查放到 3100。
  await advanceToRelease(page, 3100)
  await waitForGameplayPlaying(page)
  await expect.poll(async () => (await videos(page))[0]?.started ?? false, { timeout: 25_000 }).toBe(true)
  expect(errors).toEqual([])
})

// 拔线：`PlayerLoader` 不把 `showStoryboard` 传给 `buildCards`（恒 true）→ 关着进入卡也可见，红；进入时从 1 淡到 0（带动画）→ 轨迹里出现中间值，红；
// 关着时把卡从列表里去掉 → 停留时长按无卡的 1800，1800 时已去抖，红。
test('总开关关着进入过渡屏：癫痫卡不可见、进入时不播动画、卡仍在列表里（停留时长照旧计入）', async ({ page }) => {
  await installLoaderClock(page)
  await installFocusStub(page)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await applySettings(page, { storyboard: false })
  await importOsz(page, osz({ title: '37b 总开关关着进入', setId: 370018, epilepsy: true, events: [`Video,${START},"clip.mp4"`], files: { 'clip.mp4': AV1_A } }))
  await startCardTrace(page)
  await startFromSelect(page)
  await advanceToAssembled(page)
  expect(await cardState(page), '关着进入：卡在列表里，但不可见').toMatchObject({ visible: 'false', count: 1, opacity: 0 })
  const trace = await stopCardTrace(page)
  expect(trace.length, '过渡屏出现后每帧都记到了卡').toBeGreaterThan(3)
  expect(trace.every((p) => p.opacity === 0), `进入时直接定位，不播动画：${JSON.stringify([...new Set(trace.map((p) => p.opacity))])}`).toBe(true)
  // 停留时长 = 1800 + 卡数 × 500：卡不可见也算一张，1800 时还在等，2300 才去抖。
  await setLoaderElapsed(page, 1800)
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'waiting')
  await advanceToRelease(page, 2300)
  expect(errors).toEqual([])
})

// 拔线：`Gameplay` 不读 `showStoryboard`（场景的 `storyboardShown` 恒 true）→ 关着进来也建视频，blob 数 > 0，红。
test('总开关：关着进入游玩——故事板整层不显示、视频不取字节不建 <video>；压暗与模糊不受影响', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __37bVideoBlobs: number }
    w.__37bVideoBlobs = 0
    const orig = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob && obj.type.startsWith('video/')) w.__37bVideoBlobs++
      return orig(obj)
    }
  })
  const errors = collectPageErrors(page)
  await begin(page, playOsz('37b 总开关关', 370007), { settings: { storyboard: false } })
  await waitTrackTime(page, 1500)
  const sb = await storyboardState(page)
  expect(sb?.underlay?.shown, '故事板整层不显示').toBe(false)
  expect(sb?.underlay?.videos, '视频不建').toEqual([])
  expect(await page.evaluate(() => (window as unknown as { __37bVideoBlobs: number }).__37bVideoBlobs), '没有取视频字节').toBe(0)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, DIM_070, 8, '静态背景照常，压暗 0.7')
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 压暗、模糊、间奏减弱、同名背景
// ---------------------------------------------------------------------------

/** 一个盖满画布中心的故事板精灵（Foreground，灰度 = 背景灰度，F 一直 1），用来读「故事板层」的亮度。 */
const sbSprite = ['Sprite,Foreground,Centre,"sb.png",320,240', ' F,0,0,600000,1,1', ' S,0,0,600000,60']
const sbFile = { 'sb.png': Uint8Array.from(buildSolidColorPng(8, 8, [BG_GRAY, BG_GRAY, BG_GRAY, 255])) }

// 拔线：`Gameplay` 不读 `dimLevel`（`userDimLevel` 恒默认 0.7）→ 背景与故事板的 dim 都不随设置变，两条都红。
test('压暗 0：背景与故事板层都是原亮度，故事板照常显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 压暗零', setId: 370008, events: sbSprite, files: sbFile }), { settings: { dim: 0 } })
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 0, blurSigma: 0 })
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, BG_GRAY, 6, '压暗 0：故事板精灵与背景都是原亮度')
  const sb = (await storyboardState(page))!.underlay!
  expect(sb.dim).toBe(0)
  expect(sb.shown).toBe(true)
  await shot(page, 'dim-0')
  expect(errors).toEqual([])
})

test('压暗 1：背景全黑，故事板整层不显示（无 Overlay 层元素、无音效）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 压暗一', setId: 370009, events: sbSprite, files: sbFile }), { settings: { dim: 1 } })
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 1, blurSigma: 0 })
  await expect.poll(async () => (await storyboardState(page))!.underlay!.shown, { timeout: 5000 }).toBe(false)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, 0, 3, '压暗 1：全黑')
  await shot(page, 'dim-1')
  expect(errors).toEqual([])
})

// 拔线：`storyboardMustAlwaysBePresent` 恒 false → 有 Overlay 元素时压暗 1 仍整层隐藏，`overlay.shown` 为假，红。
test('压暗 1：有 Overlay 层元素的故事板整层不隐藏，只是被压成全黑（DimmableStoryboard.cs:59、:91）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const ov = ['Sprite,Overlay,Centre,"sb.png",320,240', ' F,0,0,600000,1,1', ' S,0,0,600000,60']
  await begin(page, osz({ title: '37b 压暗一有 Overlay', setId: 370010, events: ov, files: sbFile }), { settings: { dim: 1 } })
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 1, blurSigma: 0 })
  const sb = (await storyboardState(page))!
  expect(sb.underlay!.shown, 'underlay 整层不隐藏').toBe(true)
  expect(sb.overlay!.shown, 'overlay 整层不隐藏').toBe(true)
  expect(sb.overlay!.dim).toBe(1)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, 0, 3, 'Overlay 的精灵被压成全黑')
  expect(errors).toEqual([])
})

// 左半暗右半亮的背景（256×256，在 x = 128 处硬切），模糊才看得见。
const stepBg = Uint8Array.from(buildPng(256, 256, (x) => (x < 128 ? [40, 40, 40, 255] : [220, 220, 220, 255])))

// 拔线：`Gameplay` 不读 `blurLevel` → 背景 σ 不随设置，红。
test('模糊 1：背景 σ = 1 × 25，背景的硬边被抹开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 模糊一', setId: 370011, files: { 'bg.png': stepBg } }), { settings: { blur: 1, dim: 0 } })
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 0, blurSigma: 25 })
  const s = (await backdropState(page))!
  expect(s.blurSigma).toBeCloseTo(25, 6)
  expect(s.cacheActive, '模糊缓存启用').toBe(true)
  // 硬边在画布正中（背景铺满画布，横向 1280 px 对应图的 256 列）。
  const box = await stageBox(page)
  const y = box.y + box.height / 2 + 60
  const nearEdge = await probeRgb(page, box.x + box.width / 2 - 30, y, 6)
  const farEdge = await probeRgb(page, box.x + box.width / 2 - 300, y, 6)
  near(farEdge[0], 40, 6, '离边缘 300 px 处仍是暗部原值')
  expect(nearEdge[0] - farEdge[0], '离边缘 30 px 处被模糊抬亮（σ 25 px，约 +20）').toBeGreaterThan(8)
  await shot(page, 'blur-1')
  expect(errors).toEqual([])
})

const BREAK = ['2,3000,9000']

// 拔线：`isBreakNow` 恒 false → 间奏里压暗不减弱，红。
test('间奏减弱（默认开）：间奏里压暗减 0.3，背景与故事板层都减', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 间奏开', setId: 370012, events: [...BREAK, ...sbSprite], files: sbFile }))
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
  await shot(page, 'break-before')
  await waitTrackTime(page, 3600)
  await waitBackdropSettled(page, { dim: 0.4, blurSigma: 0 })
  expect((await storyboardState(page))!.underlay!.dim, '故事板层同样减弱').toBeCloseTo(0.4, 6)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, BG_GRAY * 0.6, 8, '间奏里故事板精灵亮度 = 原亮度 × (1 − 0.4)')
  await shot(page, 'break-lighten-on')
  expect(errors).toEqual([])
})

// 拔线：`lightenDuringBreaks` 不读设置（恒 true）→ 关掉后间奏里仍减弱，红。
test('间奏减弱关掉：间奏里压暗不变', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 间奏关', setId: 370013, events: [...BREAK, ...sbSprite], files: sbFile }), { settings: { lighten: false } })
  await waitTrackTime(page, 3600)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
  expect((await storyboardState(page))!.underlay!.dim).toBeCloseTo(0.7, 6)
  const rgb = await centerRgb(page)
  for (const c of rgb) near(c, DIM_070, 8, '间奏里亮度不变')
  await shot(page, 'break-lighten-off')
  expect(errors).toEqual([])
})

// 官方 `BreakTracker.cs:66`：`time < GameplayStartTime` 也算间奏，`GameplayStartTime` = 首个物件 − max(2000, preempt)（`DrawableRuleset.cs:64`、`DrawableOsuRuleset.cs:87`）。
// 首个圈在 7000 ms、AR 9（preempt 600）→ GameplayStartTime = 5000：之前有效压暗 0.7 − 0.3 = 0.4（`UserDimContainer.cs:56-58`），之后回到 0.7。
// 36c 用例 11 曾经就是这个情形的无意读数（首个圈在 600 s，整局都在开场之前）。
// 171：首个圈挪到左上角（40,40）。它在 7000 − 600 = 6400 ms 起淡入、落在画布正中的话，本机帧慢 + 截图要 1 s 左右时，读数落在圈的存续期里（152 / 108 / 77，随圈的透明度变）；
// 压暗本身 5000 ms 起按官方 800 ms OutQuint 回到 0.7，5710 ms 已落定（本机逐帧读过，见 close-2026-11-14/c-37b.md）。
// 拔线：`isBreakTimeFor` 里 `time < gameplayStartMs` 的判据去掉 → 开场之前读到 0.7，红；`gameplayStartMs` 恒为 0 → 同样红。
test('间奏减弱：开场之前（早于首个物件 − 2000 ms）也算间奏，过了之后回到用户压暗', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 开场之前', setId: 370019, firstObjectMs: 7000, firstObjectAt: [40, 40], events: sbSprite, files: sbFile }))
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 0.4, blurSigma: 0 })
  expect((await storyboardState(page))!.underlay!.dim, '故事板层同样减弱').toBeCloseTo(0.4, 6)
  const intro = await centerRgb(page)
  for (const c of intro) near(c, BG_GRAY * 0.6, 8, '开场之前：故事板精灵亮度 = 原亮度 × (1 − 0.4)')
  await shot(page, 'intro-lighten')
  await waitTrackTime(page, 6200)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
  expect((await storyboardState(page))!.underlay!.dim).toBeCloseTo(0.7, 6)
  const after = await centerRgb(page)
  for (const c of after) near(c, DIM_070, 8, '过了 GameplayStartTime：回到用户压暗 0.7')
  expect(errors).toEqual([])
})

const SAME_NAME = ['Sprite,Background,Centre,"BG.PNG",320,240', ' F,0,0,600000,1,1', ' S,0,0,600000,60']

// 拔线：`gameplayVisualTargets` 不看 `replacesBackground` → 背景 dim 不取 1，红；把 1 也给故事板 → 故事板里那张图变黑，红。
test('同名背景：故事板 Background 层有与谱面背景同名的图（大小写不同也算）时，背景压暗取 1，故事板层仍按用户压暗', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 同名背景', setId: 370014, events: SAME_NAME }))
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 1, blurSigma: 0 })
  const sb = (await storyboardState(page))!.underlay!
  expect(sb.dim, '故事板层不跟着取 1，吃用户压暗').toBeCloseTo(0.7, 6)
  expect(sb.shown).toBe(true)
  const bar = await edgeRgb(page, 'left') // 4:3 画布之外的左侧：只有背景
  for (const c of bar) near(c, 0, 3, '背景全黑')
  const mid = await centerRgb(page)
  for (const c of mid) near(c, DIM_070, 8, '故事板里的同名图按压暗 0.7 显示，不是全黑')
  await shot(page, 'same-name-on')
  expect(errors).toEqual([])
})

// 拔线：总开关关着时仍取 1（`gameplayVisualTargets` 的 `showStoryboard &&` 去掉）→ 背景全黑，红。
test('同名背景：总开关关着时不生效，背景照常压暗', async ({ page }) => {
  const errors = collectPageErrors(page)
  await begin(page, osz({ title: '37b 同名背景总开关关', setId: 370015, events: SAME_NAME }), { settings: { storyboard: false } })
  await waitTrackTime(page, 1500)
  await waitBackdropSettled(page, { dim: 0.7, blurSigma: 0 })
  const bar = await edgeRgb(page, 'left')
  for (const c of bar) near(c, DIM_070, 8, '总开关关着：背景照常压暗 0.7，不取 1')
  await shot(page, 'same-name-off')
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 设置页、失败红闪
// ---------------------------------------------------------------------------

test('设置页：「游玩 → 谱面」里有「故事板与视频」，「游玩 → 背景」里有压暗、模糊、间奏减弱、血量低时淡出 playfield；默认值 0.7 / 0 / 开 / 开 / 开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const beatmap = page.getByTestId('settings-subsection-gameplay-beatmap')
  const background = page.getByTestId('settings-subsection-gameplay-background')
  await expect(beatmap.getByTestId('settings-storyboard-video-toggle')).toBeChecked()
  await expect(background.getByTestId('settings-background-dim')).toHaveValue('70')
  await expect(background.getByTestId('settings-background-blur')).toHaveValue('0')
  await expect(background.getByTestId('settings-lighten-during-breaks-toggle')).toBeChecked()
  await expect(background.getByTestId('settings-fade-playfield-when-health-low-toggle')).toBeChecked()
  await expect(background.getByTestId('settings-background-dim-value')).toContainText('70')
  // 官方顺序：谱面 → 背景 → HUD。
  const order = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid^="settings-subsection-gameplay-"]')).map((e) => e.getAttribute('data-testid')))
  expect(order.indexOf('settings-subsection-gameplay-background')).toBe(order.indexOf('settings-subsection-gameplay-beatmap') + 1)
  expect(order.indexOf('settings-subsection-gameplay-hud')).toBe(order.indexOf('settings-subsection-gameplay-background') + 1)
  await beatmap.scrollIntoViewIfNeeded()
  await shot(page, 'settings-gameplay-beatmap')
  await background.scrollIntoViewIfNeeded()
  await shot(page, 'settings-gameplay-background')
  expect(errors).toEqual([])
})

// 拔线：红闪恒不出现 → 默认开的那条红。
test('失败红闪：默认开，失败演出里出现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOsz(page, failerOsz())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('fail-red-flash')).toBeVisible({ timeout: 30_000 })
  expect(errors).toEqual([])
})

// 拔线：`failRedFlashEnabled` 不读设置（恒 true）→ 关掉后红闪仍出现，红。
test('失败红闪：「血量低时淡出 playfield」关掉后失败演出里不出现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await applySettings(page, { fadeRed: false })
  await importOsz(page, failerOsz())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', /failing|failed/, { timeout: 30_000 })
  await page.waitForTimeout(900)
  await expect(page.getByTestId('fail-red-flash')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 撤销顺序（D88 的另一处）：负载下快速切换两份带视频的谱面
// ---------------------------------------------------------------------------

// 负载：CPU 6 倍节流 + 主线程周期性忙等（间隔 400 ms、停顿 200 ms，各 ±50%），与 02c 的 `cpu:6,jank:400/200/0.5` 同形。
// 拔线：`StoryboardVideoEntity.#release` 里把 `revokeObjectUrl` 挪到 `pause/removeAttribute/load` 之前（或删掉 `load()`）→ 单测里的撤销顺序断言红
// （`StoryboardStage.test.mts` 的 TEARDOWN 与 `GameplayScene.test.mts` 的销毁顺序）；浏览器里本机没有稳定复现出 `ERR_FILE_NOT_FOUND`（见返回报告）。
test('撤销顺序：负载下快速切换两份带视频的谱面 ×10，0 次 ERR_FILE_NOT_FOUND', async ({ page }) => {
  test.setTimeout(900_000)
  await page.addInitScript(() => {
    const busy = (ms: number): void => {
      const t = performance.now()
      while (performance.now() - t < ms) {
        /* 忙等 */
      }
    }
    const jit = (x: number): number => x * (0.5 + Math.random())
    const loop = (): void => {
      setTimeout(() => {
        busy(jit(200))
        loop()
      }, jit(400))
    }
    loop()
  })
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  const errors = collectPageErrors(page)
  const failedBlobs: string[] = []
  page.on('requestfailed', (req) => {
    if (req.url().startsWith('blob:')) failedBlobs.push(`${req.resourceType()} ${req.failure()?.errorText ?? ''}`)
  })
  await gotoSongSelect(page)
  const a = osz({ title: '37b 撤销甲', setId: 370201, events: ['Video,0,"clip.mp4"'], files: { 'clip.mp4': AV1_A } })
  const b = osz({ title: '37b 撤销乙', setId: 370202, events: ['Video,0,"clip.mp4"'], files: { 'clip.mp4': AV1_B } })
  await page.getByTestId('osz-file-input').setInputFiles([a, b])
  const sets = page.getByTestId('beatmap-set')
  await expect(sets).toHaveCount(2, { timeout: 60_000 })
  let cycles = 0
  for (let i = 0; i < 10; i++) {
    // 每轮换到另一份：点没展开的那一份，等它展开（选中），再点它的「开始」。
    const other = page.locator('[data-testid="beatmap-set"][aria-expanded="false"]').first()
    const setId = await other.getAttribute('data-set-id')
    await other.click()
    await expect(page.locator(`[data-testid="beatmap-set"][data-set-id="${setId}"]`)).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toBeVisible({ timeout: 60_000 })
    // 不用 `waitForGameplayPlaying`：它的起播捕获只认页面里第一次起播的主音轨，同一页面第二局起会抛错。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 60_000 })
    await expect.poll(async () => (await videos(page)).length, { timeout: 60_000 }).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 30_000 })
    cycles++
  }
  expect(cycles).toBe(10)
  const notFound = errors.filter((e) => e.includes('ERR_FILE_NOT_FOUND'))
  test.info().annotations.push({ type: 'teardown-race', description: `cycles=${cycles} blobRequestFailed=${failedBlobs.length} errors=${errors.length}` })
  expect(failedBlobs, '没有被撤销的 blob 取流失败').toEqual([])
  expect(notFound).toEqual([])
  expect(errors).toEqual([])
})
