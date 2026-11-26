// 339：内置 taiko 打击音符（don / kat / 大 don / 大 kat）的截图，给视觉验收用（改 → 截图 → 亲眼看 PNG → 再改）。
//
// 截图落在 OW_ARTIFACT_DIR（远端拉回后用 Read 打开看）：
//   - 339-720p-notes.png：原生 1280×720、DPR 1，整屏（看整体与缩小后的边缘）；
//   - 339-zoom-notes-dpr3.png：同一画面 DPR 3 的局部放大（看环的边缘、图标的形状）；
//   - 339-zoom-hit-don-dpr3.png / 339-zoom-hit-kat-dpr3.png：don、kat 击中后 40 ms 的局部放大（看闪光叠在音符上的样子）。
// 时刻：谱面 2200 ms（判定之前），四个音符都还在判定线右侧、没有命中闪。本 spec 不做断言，只保证画面出得来。
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

const OUT = process.env.OW_ARTIFACT_DIR ?? path.resolve('.tmp', '339-art')

/** 四个音符：don（hitSound 0）、kat（whistle = 8）、大 don（finish = 4）、大 kat（whistle + finish = 12）。间隔 300 ms，四个都落在 720p 画面内。 */
const NOTES = [
  { t: 3000, kat: false, big: false },
  { t: 3300, kat: true, big: false },
  { t: 3600, kat: false, big: true },
  { t: 3900, kat: true, big: true },
]
const SHOT_AT_MS = 2200

function oszText(): string {
  const hits = NOTES.map((n, i) => `256,192,${n.t},${i === 0 ? 5 : 1},${(n.kat ? 8 : 0) | (n.big ? 4 : 0)},0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:339 Argon notes
TitleUnicode:339 Argon notes
Artist:339
ArtistUnicode:339
Creator:339
Version:Shots
Tags:
BeatmapID:0
BeatmapSetID:933390

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${hits}
`
}

async function startScene(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: '339-argon.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz17b(oszText(), '339-argon.osu', 9000),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30000 })
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 40000 })
  await waitForGameplayPlaying(page)
  await page.waitForFunction(
    (at) => ((window as unknown as { __owGameplayTrackTimeMs?: () => number }).__owGameplayTrackTimeMs?.() ?? 0) >= at,
    SHOT_AT_MS,
    { timeout: 60000 },
  )
}

/** 等到谱面时刻 t（与 18b 同一个精确时钟 `__owCurrentTrackTimeMs`）。 */
async function waitTrackTime(page: Page, t: number): Promise<void> {
  await page.evaluate(
    (at) =>
      new Promise<void>((resolve) => {
        const w = window as unknown as { __owCurrentTrackTimeMs: () => number }
        const poll = (): void => {
          if (w.__owCurrentTrackTimeMs() >= at) resolve()
          else setTimeout(poll, 1)
        }
        poll()
      }),
    t,
  )
}

test.describe('339 Argon 音符截图', () => {
  test.describe('原生 720p', () => {
    test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    test('整屏', async ({ page }) => {
      test.setTimeout(240000)
      mkdirSync(OUT, { recursive: true })
      await startScene(page)
      await page.screenshot({ path: path.join(OUT, '339-720p-notes.png') })
    })
  })

  test.describe('DPR 3 局部放大', () => {
    test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 })
    test('四个音符', async ({ page }) => {
      test.setTimeout(240000)
      mkdirSync(OUT, { recursive: true })
      await startScene(page)
      // 判定线 x ≈ 240、轨道中线 y ≈ 296（1280×720，`barTop = 135/480 H`、`barHeight = 200/768 H`）。四个音符在 2200 ms 时的中心 x 约 688 / 856 / 1024 / 1192。
      await page.screenshot({ path: path.join(OUT, '339-zoom-notes-dpr3.png'), clip: { x: 640, y: 210, width: 640, height: 170 } })
    })
  })

  // 击打后的一帧：don（f）在 3004 ms 击中，截图看闪光；kat（d）在 3304 ms 击中，再截一张。闪光层在贴图之上（见票 339 的图层序偏差）。
  test.describe('DPR 3 击打后', () => {
    test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 })
    test('don 与 kat 击中后的闪光', async ({ page }) => {
      test.setTimeout(240000)
      mkdirSync(OUT, { recursive: true })
      await startScene(page)
      const clip = { x: 130, y: 210, width: 380, height: 170 }
      await waitTrackTime(page, NOTES[0]!.t + 4)
      await page.keyboard.press('f')
      await waitTrackTime(page, NOTES[0]!.t + 40)
      await page.screenshot({ path: path.join(OUT, '339-zoom-hit-don-dpr3.png'), clip })
      await waitTrackTime(page, NOTES[1]!.t + 4)
      await page.keyboard.press('d')
      await waitTrackTime(page, NOTES[1]!.t + 40)
      await page.screenshot({ path: path.join(OUT, '339-zoom-hit-kat-dpr3.png'), clip })
    })
  })
})
