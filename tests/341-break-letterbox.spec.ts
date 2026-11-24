// 341 号票：谱面开了 `LetterboxInBreaks`，休息段在游玩画面上下各加 12.5% 屏高的黑边，跟着休息段淡入淡出。
// 官方（`pinned-b11b274d`）：`osu.Game/Screens/Play/LetterboxOverlay.cs:24`（高 0.125，黑）、`:71-73`（按 `BREAK_FADE_DURATION`
// 淡入淡出：起于 `Start`，起于 `Start + Duration` 淡出）；`Player.cs:449-452`（`Alpha = LetterboxInBreaks ? 1 : 0`）。
//
// 夹具：合成谱（随仓库提交，不用社区谱面）。AR9，三个圆；休息段 [6000, 12000] 有效，收窄后 Start 6000、End 11675、Duration 5675，
// 所以淡入是 6000 → 6325，淡出是 11675 → 12000；另一个 600 ms 的休息段 [13000, 13600]（< 650，不画）。音频 18 s。
// 标志开、标志关各一份。
//
// 判据（期望值手写自官方，不 import 产品里的常量）：
//   · 休息段中间（8800，不暂停：暂停菜单会盖住画面）：游玩区截图中线那一列，从上、从下连续的近黑行数 ≈ 0.125 × 游玩区高（±2 px），
//     黑边节点的不透明度为 1。
//   · 进出休息段：页内 rAF 逐帧同时读谱面时间与黑边节点的不透明度，和官方时间表比（进：(t − 6000) / 325；出：(12000 − t) / 325，夹在 0..1）。
//     两个读数取自同一帧附近，容差 0.07（一帧约 0.05，留余量）。
//   · 短休息段（13300）：黑边不透明度为 0。
//   · 标志为 0：没有黑边节点，中线那一列的上下带都不是黑的。
// 截图与逐帧采样写进 OW_ARTIFACT_DIR/341/（远端门禁拉回）；缺省写到 .tmp/c-letterbox341-art/341/。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng } from './helpers/pngTools'

const ART_DIR = join(process.env.OW_ARTIFACT_DIR ?? '.tmp/c-letterbox341-art', '341')
/** 官方 `LetterboxOverlay.cs:24` 的 `letterbox_height`。 */
const BAR_RATIO = 0.125
/** 官方 `BREAK_FADE_DURATION` = `BreakPeriod.MIN_BREAK_DURATION / 2` = 650 / 2。 */
const FADE_MS = 325
/** 一帧约 16.7 ms，折合 0.051；余量给谱面时间与节点读数的错位。 */
const FRAME_TOL = 0.07
/** 近黑：RGB 每个通道都不超过这个值。 */
const BLACK_MAX = 3

interface Sample {
  t: number
  a: number | null
}

function buildOsz(letterbox: boolean): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 18000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const objects = [3000, 3500, 4000, 14000].map((t, i) => `${100 + i * 60},150,${t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
LetterboxInBreaks: ${letterbox ? 1 : 0}
StackLeniency: 0.7

[Metadata]
Title:341 letterbox
TitleUnicode:341 letterbox
Artist:341-agent
ArtistUnicode:341-agent
Creator:341-agent
Version:letterbox
Tags:
BeatmapID:-1
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,6000,12000
2,13000,13600

[HitObjects]
${objects}
`
  return Buffer.from(zipSync({ 'letterbox.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

async function startGameplay(page: Page, letterbox: boolean): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'letterbox.osz', mimeType: 'application/octet-stream', buffer: buildOsz(letterbox) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 黑边节点的读数（只读钩子 `__owBreakLetterboxState`）；标志为 0 时没有节点，返回 null。 */
async function readLetterbox(page: Page): Promise<{ alpha: number; visible: boolean } | null> {
  return page.evaluate(() => (window as unknown as { __owBreakLetterboxState?: () => { alpha: number; visible: boolean } | null }).__owBreakLetterboxState?.() ?? null)
}

/** 页内 rAF 逐帧采样：每一帧同时读谱面时间与黑边节点的不透明度（标志为 0 时 a 为 null）。 */
async function sampleLetterbox(page: Page, durationMs: number): Promise<Sample[]> {
  return page.evaluate(
    (ms: number) =>
      new Promise<Array<{ t: number; a: number | null }>>((resolve) => {
        const w = window as unknown as {
          __owGameplayTrackTimeMs: () => number
          __owBreakLetterboxState?: () => { alpha: number; visible: boolean } | null
        }
        const out: Array<{ t: number; a: number | null }> = []
        const t0 = performance.now()
        const tick = (): void => {
          const r = w.__owBreakLetterboxState?.() ?? null
          out.push({ t: w.__owGameplayTrackTimeMs(), a: r === null ? null : r.alpha })
          if (performance.now() - t0 < ms) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    durationMs,
  )
}

/** 游玩区（`playfield-stage`）的截图，写进 ART_DIR；返回解码后的像素与游玩区的 CSS 高。 */
async function stageShot(page: Page, name: string): Promise<{ png: ReturnType<typeof decodePng>; height: number }> {
  const box = await page.getByTestId('playfield-stage').boundingBox()
  expect(box, '游玩区有包围盒').not.toBeNull()
  mkdirSync(ART_DIR, { recursive: true })
  const buf = await page.screenshot({ path: join(ART_DIR, name), clip: box! })
  return { png: decodePng(buf), height: box!.height }
}

/**
 * 中线那一列上、下两条黑边的边缘（截图像素）：`topEnd` 是上黑边的下缘，`bottomStart` 是下黑边的上缘。
 * 上缘从顶部找第一段近黑再往下量，顶部可能压着一两行 DOM 细线，跳过它；下缘从中线往下找第一个近黑行，
 * 不从底部量——底部的进度条是 DOM，压在下黑边上。没有黑边时 `topEnd` 为 0，`bottomStart` 为图高。
 */
function blackBandEdges(png: ReturnType<typeof decodePng>): { topEnd: number; bottomStart: number } {
  const x = Math.floor(png.width / 2)
  const half = Math.floor(png.height / 2)
  const black = (y: number): boolean => {
    const [r, g, b] = png.getPixel(x, y)
    return r <= BLACK_MAX && g <= BLACK_MAX && b <= BLACK_MAX
  }
  let first = 0
  while (first < half && !black(first)) first++
  let topEnd = 0
  if (first < half) {
    topEnd = first
    while (topEnd < png.height && black(topEnd)) topEnd++
  }
  let bottomStart = png.height
  for (let y = half; y < png.height; y++) {
    if (black(y)) {
      bottomStart = y
      break
    }
  }
  return { topEnd, bottomStart }
}

test('341 标志开：休息段中间，游玩区上下各一段 12.5% 高的黑边，黑边节点不透明度为 1', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startGameplay(page, true)
  await seekToTrackTime(page, 8800)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await waitForNextRenderFrame(page)

  // 8800 在淡入（6000–6325）之后、淡出（11675–12000）之前：不透明度恰为 1。
  expect(await readLetterbox(page), '标志开：黑边节点存在且全显').toEqual({ alpha: 1, visible: true })

  const { png, height } = await stageShot(page, 'A01-break-mid-on.png')
  const scale = png.height / height
  const edges = blackBandEdges(png)
  const bar = png.height * BAR_RATIO
  expect(Math.abs(edges.topEnd - bar), `上黑边下缘在 ${edges.topEnd} px，期望 ${bar.toFixed(1)} px`).toBeLessThanOrEqual(2 * scale)
  expect(Math.abs(png.height - edges.bottomStart - bar), `下黑边上缘在 ${edges.bottomStart} px，期望 ${(png.height - bar).toFixed(1)} px`).toBeLessThanOrEqual(2 * scale)
  expect(errors).toEqual([])
})

test('341 标志开：进出休息段，黑边逐帧淡入淡出（325 ms 线性）；短休息段不加黑边', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startGameplay(page, true)

  await seekToTrackTime(page, 5800)
  const entry = await sampleLetterbox(page, 800)
  await seekToTrackTime(page, 11500)
  const exit = await sampleLetterbox(page, 900)
  await seekToTrackTime(page, 13300)
  const short = await sampleLetterbox(page, 300)

  mkdirSync(ART_DIR, { recursive: true })
  writeFileSync(join(ART_DIR, 'fade-entry.json'), JSON.stringify(entry, null, 1))
  writeFileSync(join(ART_DIR, 'fade-exit.json'), JSON.stringify(exit, null, 1))
  writeFileSync(join(ART_DIR, 'short-break.json'), JSON.stringify(short, null, 1))

  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
  for (const s of entry) {
    expect(s.a, `进：t=${s.t} 处没有黑边节点`).not.toBeNull()
    expect(Math.abs(s.a! - clamp01((s.t - 6000) / FADE_MS)), `进：t=${s.t} 的不透明度是 ${s.a}`).toBeLessThanOrEqual(FRAME_TOL)
  }
  for (const s of exit) {
    expect(s.a, `出：t=${s.t} 处没有黑边节点`).not.toBeNull()
    expect(Math.abs(s.a! - clamp01((12000 - s.t) / FADE_MS)), `出：t=${s.t} 的不透明度是 ${s.a}`).toBeLessThanOrEqual(FRAME_TOL)
  }
  // 确实是渐变而不是跳变：进、出各有不少于 5 帧处于中间值。
  expect(entry.filter((s) => s.a! > 0.02 && s.a! < 0.98).length).toBeGreaterThanOrEqual(5)
  expect(exit.filter((s) => s.a! > 0.02 && s.a! < 0.98).length).toBeGreaterThanOrEqual(5)
  // 短休息段（600 ms < 650）：不画黑边。
  for (const s of short) expect(s.a, `短休息段 t=${s.t}`).toBe(0)

  // 视觉取证：淡入、淡出中途各截一张，给人看半透明的黑边像不像。数值不断言，截图前后的读数写进 JSON。
  const shots: Array<{ name: string; before: unknown; after: unknown }> = []
  for (const [name, at] of [
    ['A03-fade-in-mid.png', 6150],
    ['A04-fade-out-mid.png', 11840],
  ] as const) {
    await seekToTrackTime(page, at)
    const before = await readLetterbox(page)
    await stageShot(page, name)
    shots.push({ name, before, after: await readLetterbox(page) })
  }
  writeFileSync(join(ART_DIR, 'fade-shots.json'), JSON.stringify(shots, null, 1))
  expect(errors).toEqual([])
})

test('341 标志为 0：休息段中间没有黑边节点，游玩区上下带都不是黑的', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startGameplay(page, false)
  await seekToTrackTime(page, 8800)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await waitForNextRenderFrame(page)

  expect(await readLetterbox(page), '标志为 0：没有黑边节点').toBeNull()
  const { png } = await stageShot(page, 'A02-break-mid-off.png')
  expect(blackBandEdges(png), '没有黑边：上缘没有近黑行，下缘在图底').toEqual({ topEnd: 0, bottomStart: png.height })
  expect(errors).toEqual([])
})
