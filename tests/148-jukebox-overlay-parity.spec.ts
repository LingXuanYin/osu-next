// 148：点唱机浮层的三项官方行为（`.scratch/rebuild/issues/148-jukebox-overlay-remaining-parity.md`）：整体橡皮筋拖动、标题 / 艺术家 / 列表行跑马灯、播放器背景随换曲滑动。
// 官方依据（`pinned-b11b274d`）：`NowPlayingOverlay.cs:501-523`（拖动）、`:112-143` + `MarqueeContainer.cs`（跑马灯）、`:380-399` + `:460-499`（背景）、`PlaylistItem.cs:45-53,116-125`（列表行悬停才滚）。
// 期望值手算自官方公式，不 import 被测代码：拖动位移 = s1 × (d / s1)^0.7（d 是屏幕上的位移像素）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildSolidColorPng } from './helpers/pngTools'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'

test.setTimeout(120_000)

const LONG_TITLE = '148 跑马灯 A Very Long Title That Certainly Does Not Fit In Three Hundred And Seventy Units Of The Player Header'
const SHORT_TITLE = '148 短标题'

function synthWav(durationMs = 4000): Uint8Array {
  const sampleRate = 8000
  const numSamples = Math.floor((sampleRate * durationMs) / 1000)
  const buffer = new ArrayBuffer(44 + numSamples * 2)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + numSamples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, numSamples * 2, true)
  return new Uint8Array(buffer)
}

function buildOsz(setId: number, title: string, background: [number, number, number] | null): Buffer {
  const events = background ? '0,0,"bg.png",0,0' : ''
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
PreviewTime: -1

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:148-artist
ArtistUnicode:148-artist
Creator:148
Version:Normal
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${events}

[TimingPoints]
0,1000,4,2,0,60,1,0

[HitObjects]
100,100,300,5,0,0:0:0:0:
400,100,900,1,0,0:0:0:0:
`
  const files: Record<string, Uint8Array> = { 'a.osu': new TextEncoder().encode(osu), 'audio.wav': synthWav() }
  if (background) files['bg.png'] = buildSolidColorPng(64, 36, [background[0], background[1], background[2], 255])
  return Buffer.from(zipSync(files))
}

async function importSets(page: Page, sets: Array<{ setId: number; title: string; background: [number, number, number] | null }>): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(
    sets.map((s) => ({ name: `s${s.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz(s.setId, s.title, s.background) })),
  )
  for (const s of sets) await expect(page.getByText(s.title).first()).toBeVisible({ timeout: 20_000 })
}

/** 选中标题为 `title` 的集合（点集合面板），再点开工具栏的点唱机浮层。 */
async function openJukeboxOn(page: Page, title: string): Promise<void> {
  await page.getByText(title).first().click()
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(page.getByTestId('jukebox-current-title')).toContainText(title)
}

function s1Of(page: Page): number {
  const vp = page.viewportSize()!
  return Math.min(vp.width / 1024, vp.height / 768)
}

async function translateOf(page: Page): Promise<{ x: number; y: number }> {
  return page.locator('.np-drag').evaluate((el) => {
    const v = getComputedStyle(el).translate
    if (v === 'none') return { x: 0, y: 0 }
    const [x = '0', y = '0'] = v.split(' ')
    return { x: parseFloat(x), y: parseFloat(y) }
  })
}

// ---- ① 整体拖动 ----------------------------------------------------------------------------------------------------------------------------------

// 先红：148 之前浮层没有任何拖动，位移恒为 0。
test('拖动：在播放器上按住拖 120 px，浮层位移 = s1 × (120 / s1)^0.7（橡皮筋，小于 120）；松手 800 ms OutElastic 回 (0, 0)', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [{ setId: 148001, title: SHORT_TITLE, background: null }])
  await openJukeboxOn(page, SHORT_TITLE)
  // 进场动画（500 ms）走完再拖。
  await page.waitForTimeout(700)

  const player = page.locator('.np-player')
  const box = (await player.boundingBox())!
  const x0 = box.x + box.width * 0.5
  const y0 = box.y + box.height * 0.3
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + i * 10, y0)
  await page.waitForTimeout(100)
  const s1 = s1Of(page)
  const dragging = await translateOf(page)
  const want = s1 * Math.pow(120 / s1, 0.7)
  expect(dragging.x, `拖 120 px 时位移 ${dragging.x.toFixed(2)}，期望 ${want.toFixed(2)}（s1 = ${s1.toFixed(4)}）`).toBeGreaterThan(want - 1.5)
  expect(dragging.x).toBeLessThan(want + 1.5)
  expect(dragging.x, '橡皮筋：位移小于鼠标拖过的距离').toBeLessThan(120)
  expect(Math.abs(dragging.y)).toBeLessThan(0.5)

  await page.mouse.up()
  await expect.poll(async () => Math.abs((await translateOf(page)).x), { timeout: 1500, message: '松手之后 800 ms 左右回到 0' }).toBeLessThan(0.5)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('点击（按下不动）不触发拖动：点随机钮仍照常切换，位移保持 0；拖起来之后抬起不触发按钮', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [{ setId: 148002, title: SHORT_TITLE, background: null }])
  await openJukeboxOn(page, SHORT_TITLE)
  await page.waitForTimeout(700)

  const shuffle = page.getByTestId('jukebox-shuffle')
  const before = await shuffle.getAttribute('aria-pressed')
  await shuffle.click()
  await expect(shuffle).not.toHaveAttribute('aria-pressed', before ?? 'true')
  expect((await translateOf(page)).x).toBe(0)

  // 从随机钮上按下、拖开 60 px 再抬起：这是一次拖动，不是点击，随机钮的状态不变。
  const state = await shuffle.getAttribute('aria-pressed')
  const box = (await shuffle.boundingBox())!
  const x0 = box.x + box.width / 2
  const y0 = box.y + box.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(x0 + i * 10, y0)
  await page.mouse.up()
  await page.waitForTimeout(200)
  expect(await shuffle.getAttribute('aria-pressed'), '拖起来之后抬起，不触发按钮').toBe(state)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
