// 263：DPR 1.5 下滚动选歌页轮播，页面的帧跟得上滚动。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：轮播的滚动位置、显示哪些面板、面板的弧形横向偏移都在同一帧里算（`Graphics/Carousel/Carousel.cs:954-973` `Update`、
// `:1010-1020` `UpdateAfterChildren`），滚动不会跑在面板前面，也不会把面板的更新挤掉。
//
// 来历（`close-2026-11-14/c-perf2.md` 的 263 一节）：Chromium 在设备像素比 ≥ 1.5 时把可滚动的列表（`.ss-list`）交给合成线程滚（DPR 1 时不交），
// 合成线程按「滚动优先」调度，主线程的帧（面板弧形偏移、虚拟化、logo）跟不上，2 s 滚轮窗口里只出 49–82 帧（DPR 1 时 120 帧），本机合成线程忙时翻倍。
// 把 DPR 1 时的 `--enable-prefer-compositing-to-lcd-text` 打开就在 DPR 1 复现；在 DPR 1.5 关掉它就消失。
//
// 读法：合成重库夹具（六个谱面集、23 个难度，每集一张 1920×1080 的照片感背景，不用真实谱面），DPR 1.5、1280×720。导入后静置，
// 先量 1000 ms 静置窗口的帧数，再把指针移到列表上、每 90 ms 一格滚轮（交替上下，共 6 格），量此后 2000 ms 的帧数。页内 rAF 只记时刻。
// 判据：滚动窗口里每 1000 ms 的帧数 ≥ 静置窗口的 `MIN_RATIO`。远端改前 0.41–0.68（49–82 / 120），改后 0.96–1.0。Playwright 的 trace 关掉。
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { toneWav } from './helpers/menu05b'
import { buildPng } from './helpers/pngTools'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, trace: 'off' })
test.setTimeout(150_000)

const MIN_RATIO = 0.85

function photoPng(seed: number): Buffer {
  let s = seed >>> 0
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const W = 1920
  const H = 1080
  const blobs = Array.from({ length: 8 }, () => ({ x: rnd() * W, y: rnd() * H, r: 150 + rnd() * 400, c: [rnd() * 255, rnd() * 255, rnd() * 255] as const }))
  return buildPng(W, H, (x, y) => {
    let r = (x / W) * 90 + 30
    let g = (y / H) * 80 + 20
    let b = 60
    for (const k of blobs) {
      const w = Math.exp(-((x - k.x) ** 2 + (y - k.y) ** 2) / (k.r * k.r))
      r += k.c[0] * w * 0.6
      g += k.c[1] * w * 0.6
      b += k.c[2] * w * 0.6
    }
    const n = (rnd() - 0.5) * 24
    const c = (v: number): number => Math.max(0, Math.min(255, v + n)) | 0
    return [c(r), c(g), c(b), 255]
  })
}

function osuText(setId: number, title: string, artist: string, version: string, od: number, objects: number): string {
  const lines: string[] = []
  for (let i = 0; i < objects; i++) lines.push(`${(i * 97) % 512},${(i * 53) % 384},${2000 + i * 180},1,0,0:0:0:0:`)
  return [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'PreviewTime: 1000',
    'Mode: 0',
    '',
    '[Metadata]',
    `Title:${title}`,
    `TitleUnicode:${title}`,
    `Artist:${artist}`,
    `ArtistUnicode:${artist}`,
    'Creator:c-perf2 mapper',
    `Version:${version}`,
    'Source:Synthetic Heavy Library',
    'Tags:synthetic heavy compositing library fixture',
    'BeatmapID:0',
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    `OverallDifficulty:${od}`,
    `ApproachRate:${Math.min(10, od + 1)}`,
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[Events]',
    '0,0,"bg.png",0,0',
    '',
    '[TimingPoints]',
    '0,400,4,2,0,50,1,0',
    '',
    '[HitObjects]',
    ...lines,
    '',
  ].join('\n')
}

const SETS = [
  { diffs: 1, title: 'Hope and Fate (Extended Mix)', artist: 'Synthetic Artist A' },
  { diffs: 8, title: 'Under the Scarlet Sky pt.2 (Instrumental)', artist: 'Synthetic Corporation' },
  { diffs: 2, title: 'iL', artist: 'Synthetic Ice' },
  { diffs: 4, title: 'The End of Everything We Knew', artist: 'Synthetic Gutter' },
  { diffs: 1, title: 'Download Remix', artist: 'Synthetic RainB' },
  { diffs: 6, title: 'Yuuaku no Inori - Anima immortalis est.', artist: 'Synthetic Circus' },
]
const NAMES = ['Easy', 'Normal', 'Hard', 'Insane', 'Expert', 'Extra', 'Lunatic', 'Ultimate']

function heavyLibrary(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  const audio = toneWav(60)
  return SETS.map((s, i) => {
    const setId = 2630101 + i
    const files: Record<string, Uint8Array> = { 'audio.wav': audio, 'bg.png': new Uint8Array(photoPng(263 + i * 7)) }
    for (let d = 0; d < s.diffs; d++) files[`${s.artist} - ${s.title} (c-perf2) [${NAMES[d]}].osu`] = new TextEncoder().encode(osuText(setId, s.title, s.artist, NAMES[d]!, 2 + d, 40 + d * 30))
    return { name: `${setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files, { level: 1 })) }
  })
}

/** 页内：从现在起记 `ms` 毫秒的 rAF 时刻，返回帧数（只记时刻，不给帧添活）。 */
function countFrames(page: Page, ms: number): Promise<{ frames: number; gaps: number[] }> {
  return page.evaluate(
    (span) =>
      new Promise<{ frames: number; gaps: number[] }>((resolve) => {
        const t0 = performance.now()
        const ts: number[] = []
        const loop = (t: number): void => {
          if (t - t0 > span) {
            const gaps = ts.slice(1).map((x, i) => +(x - ts[i]!).toFixed(1))
            resolve({ frames: ts.length, gaps: gaps.sort((a, b) => b - a).slice(0, 5) })
            return
          }
          ts.push(t)
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      }),
    ms,
  )
}

test('DPR 1.5 滚轮滚动轮播：滚动 2 s 里的帧数不少于静置时的 85%（Carousel.cs:954-973、:1010-1020）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(heavyLibrary())
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 120_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 60_000 }).toBe(SETS.length)
  await page.waitForTimeout(10_000)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(500)

  const idle = await countFrames(page, 1000)
  const scrolling = countFrames(page, 2000)
  await page.mouse.move(960, 360)
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, i % 2 === 0 ? 240 : -240)
    await page.waitForTimeout(90)
  }
  const wheel = await scrolling
  const ratio = wheel.frames / 2 / idle.frames
  test.info().annotations.push({ type: '263:frames', description: JSON.stringify({ idle, wheel, ratio: +ratio.toFixed(3) }) })
  expect(idle.frames, '静置窗口采到了帧').toBeGreaterThan(20)
  expect(ratio, `滚动窗口每秒帧数 / 静置窗口每秒帧数（静置 ${idle.frames} 帧 / 1 s，滚动 ${wheel.frames} 帧 / 2 s，最长间隔 ${JSON.stringify(wheel.gaps)}）`).toBeGreaterThanOrEqual(MIN_RATIO)
  expect(errors).toEqual([])
})
