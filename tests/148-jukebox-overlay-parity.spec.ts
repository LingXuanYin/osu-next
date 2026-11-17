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
  const artist = `148-artist-${setId}`
  const events = background ? '0,0,"bg.png",0,0' : ''
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
PreviewTime: -1

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:${artist}
ArtistUnicode:${artist}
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
  // 「导入完成」通知（右上角）会盖在浮层上、吃掉指针事件：等它自己收掉。
  await expect(page.getByTestId('notification-item')).toHaveCount(0, { timeout: 20_000 })
  await page.getByTestId('beatmap-set').filter({ hasText: title }).click()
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

// ---- ② 跑马灯 ------------------------------------------------------------------------------------------------------------------------------------

/** 元素子树里正在跑的无限循环动画（跑马灯的 `translate` 轨）。 */
async function loopingAnimations(locator: ReturnType<Page['locator']>): Promise<Array<{ duration: number; iterations: number }>> {
  return locator.evaluate((el) =>
    el
      .getAnimations({ subtree: true })
      .map((a) => {
        const t = a.effect!.getComputedTiming()
        return { duration: Number(t.duration), iterations: t.iterations as number }
      })
      .filter((a) => a.iterations === Infinity),
  )
}

// 先红：148 之前标题 / 艺术家 / 列表行都是截断加省略号，没有任何动画，也没有跑马灯元素。
test('跑马灯：标题放不下时循环滚动（一圈 = 1000 ms 停留 + (内容宽 + 15·s1) / (50·s1) 秒，补位份无缝衔接）；放得下的短标题不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [
    { setId: 148011, title: LONG_TITLE, background: null },
    { setId: 148012, title: SHORT_TITLE, background: null },
  ])
  await openJukeboxOn(page, LONG_TITLE)

  const title = page.locator('.track-title')
  await expect(title.getByTestId('marquee')).toHaveAttribute('data-scrolling', 'true')
  const s1 = s1Of(page)
  const contentWidth = await title.locator('.marquee-text').first().evaluate((el) => el.getBoundingClientRect().width)
  const loops = await loopingAnimations(title)
  expect(loops, '标题上有一条无限循环的动画').toHaveLength(1)
  const wantCycle = 1000 + ((contentWidth + 15 * s1) * 1000) / (50 * s1)
  expect(Math.abs(loops[0]!.duration - wantCycle), `一圈 ${loops[0]!.duration.toFixed(1)} ms，期望 ${wantCycle.toFixed(1)} ms`).toBeLessThan(wantCycle * 0.01)
  await expect(title.locator('.marquee-filler'), '滚动时有一份补位的内容').toHaveCount(1)
  await expect(title.getByTestId('jukebox-current-title'), '测试钩子只在主份上，补位份不带').toHaveCount(1)

  // 换到短标题（点「下一首」）：不再滚动，补位份撤掉，居中。
  await page.getByTestId('jukebox-next').click()
  await expect(page.getByTestId('jukebox-current-title')).toHaveText(SHORT_TITLE)
  await expect(title.getByTestId('marquee')).toHaveAttribute('data-scrolling', 'false')
  expect(await loopingAnimations(title), '短标题没有循环动画').toHaveLength(0)
  await expect(title.locator('.marquee-filler')).toHaveCount(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('跑马灯：播放列表行只在悬停（或聚焦）时滚动，InitialMoveDelay = 0；移开后停下', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [
    { setId: 148021, title: LONG_TITLE, background: null },
    { setId: 148022, title: SHORT_TITLE, background: null },
  ])
  await openJukeboxOn(page, SHORT_TITLE)
  const popover = page.getByTestId('jukebox-popover')
  await openJukeboxPlaylist(popover)
  await expect(popover.getByTestId('jukebox-queue-item'), '两个集合都在队列里').toHaveCount(2, { timeout: 10_000 })

  const rows = popover.getByTestId('jukebox-queue-item')
  const longRow = rows.filter({ hasText: '跑马灯' })
  const shortRow = rows.filter({ hasText: SHORT_TITLE })
  expect(await loopingAnimations(longRow), '没悬停时长标题行不滚动').toHaveLength(0)

  await longRow.hover()
  await expect.poll(async () => (await loopingAnimations(longRow)).length, { message: '悬停之后这一行开始滚动' }).toBe(1)
  const s1 = s1Of(page)
  const contentWidth = await longRow.locator('.marquee-text').first().evaluate((el) => el.getBoundingClientRect().width)
  const [loop] = await loopingAnimations(longRow)
  const wantCycle = ((contentWidth + 15 * s1) * 1000) / (50 * s1)
  expect(Math.abs(loop!.duration - wantCycle), `行内一圈 ${loop!.duration.toFixed(1)} ms，期望 ${wantCycle.toFixed(1)} ms（没有停留）`).toBeLessThan(wantCycle * 0.01)
  expect(await loopingAnimations(shortRow), '别的行不受影响').toHaveLength(0)

  await shortRow.hover()
  await expect.poll(async () => (await loopingAnimations(longRow)).length, { message: '指针移开之后停下' }).toBe(0)
  expect(await loopingAnimations(shortRow), '放得下的短标题行悬停也不滚').toHaveLength(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('跑马灯：prefers-reduced-motion 下不滚动，保留省略号', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gotoSongSelect(page)
  await importSets(page, [{ setId: 148031, title: LONG_TITLE, background: null }])
  await openJukeboxOn(page, LONG_TITLE)
  const title = page.locator('.track-title')
  await expect(title.getByTestId('marquee')).toHaveAttribute('data-scrolling', 'false')
  expect(await loopingAnimations(title)).toHaveLength(0)
  const overflow = await title.locator('.marquee-main').evaluate((el) => ({ textOverflow: getComputedStyle(el).textOverflow, clipped: el.scrollWidth > el.clientWidth }))
  expect(overflow.textOverflow).toBe('ellipsis')
  expect(overflow.clipped, '内容确实放不下').toBe(true)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---- ③ 播放器背景 --------------------------------------------------------------------------------------------------------------------------------

type Layer = { slide: string | null; x: number }

async function bgLayers(page: Page): Promise<Layer[]> {
  return page.locator('.np-player').evaluate((el) =>
    Array.from(el.querySelectorAll('[data-testid="jukebox-bg-layer"]')).map((l) => {
      const t = getComputedStyle(l).translate
      return { slide: l.getAttribute('data-slide'), x: t === 'none' ? 0 : parseFloat(t.split(' ')[0]!) }
    }),
  )
}

// 先红：148 之前播放器是纯色底，没有背景层。
test('背景：播放器里画当前谱面的背景图；点「下一首」新背景从右滑入、旧的滑向左，500 ms 之后只剩新的；「上一首」反向', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [
    { setId: 148041, title: '148 背景甲', background: [220, 40, 40] },
    { setId: 148042, title: '148 背景乙', background: [40, 40, 220] },
  ])
  await openJukeboxOn(page, '148 背景甲')
  await page.waitForTimeout(700)

  await expect.poll(async () => (await bgLayers(page)).length, { message: '当前曲目的背景层出现', timeout: 8000 }).toBe(1)
  const img = page.locator('.np-player [data-testid="jukebox-bg-layer"] img')
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: '背景图解码完成' }).toBe(true)
  expect(await img.getAttribute('src')).toMatch(/^blob:/)
  const s1 = s1Of(page)

  // 下一首：先把读数循环装好再点，免得错过 500 ms 的滑动窗口。
  await page.evaluate(() => {
    const w = window as unknown as { __148Samples?: Array<Array<{ slide: string | null; x: number }>> }
    w.__148Samples = []
    const read = (): void => {
      w.__148Samples!.push(
        Array.from(document.querySelectorAll('.np-player [data-testid="jukebox-bg-layer"]')).map((l) => {
          const t = getComputedStyle(l).translate
          return { slide: l.getAttribute('data-slide'), x: t === 'none' ? 0 : parseFloat(t.split(' ')[0]!) }
        }),
      )
      if (w.__148Samples!.length < 400) requestAnimationFrame(read)
    }
    requestAnimationFrame(read)
  })
  await page.getByTestId('jukebox-next').click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __148Samples: unknown[][] }).__148Samples.some((s) => s.length === 2)), { message: '换曲时两层并存（rAF 采样）', timeout: 8000 })
    .toBe(true)
  await expect.poll(async () => (await bgLayers(page)).length, { message: '滑完之后只剩新的一层', timeout: 3000 }).toBe(1)
  const samples = await page.evaluate(() => (window as unknown as { __148Samples: Array<Array<{ slide: string | null; x: number }>> }).__148Samples)
  const both = samples.filter((s) => s.length === 2)
  expect(both.length, '两层并存至少持续几帧').toBeGreaterThan(3)
  const incoming = both.map((s) => s.find((l) => l.slide === 'in')!.x)
  const outgoing = both.map((s) => s.find((l) => l.slide === 'out')!.x)
  // 官方：Next——新背景 +400 → 0，旧背景 0 → −400（`NowPlayingOverlay.cs:386-391`），单位 × s1。
  expect(Math.max(...incoming), `新背景起点 ≈ +400·s1 = ${(400 * s1).toFixed(1)}`).toBeGreaterThan(400 * s1 * 0.6)
  expect(Math.min(...incoming), '新背景滑到接近 0').toBeLessThan(400 * s1 * 0.4)
  expect(Math.min(...outgoing), `旧背景向 −400·s1 滑出`).toBeLessThan(-400 * s1 * 0.4)
  expect(Math.max(...outgoing), '旧背景从 0 起').toBeGreaterThan(-400 * s1 * 0.4)
  await expect.poll(async () => (await bgLayers(page))[0]?.x ?? NaN, { message: '新背景最终停在 0' }).toBeCloseTo(0, 0)

  // 上一首：方向反过来，新背景从左（−400）进来。
  await page.evaluate(() => {
    const w = window as unknown as { __148Samples?: Array<Array<{ slide: string | null; x: number }>> }
    w.__148Samples = []
    const read = (): void => {
      w.__148Samples!.push(
        Array.from(document.querySelectorAll('.np-player [data-testid="jukebox-bg-layer"]')).map((l) => {
          const t = getComputedStyle(l).translate
          return { slide: l.getAttribute('data-slide'), x: t === 'none' ? 0 : parseFloat(t.split(' ')[0]!) }
        }),
      )
      if (w.__148Samples!.length < 400) requestAnimationFrame(read)
    }
    requestAnimationFrame(read)
  })
  await page.getByTestId('jukebox-prev').click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __148Samples: unknown[][] }).__148Samples.some((s) => s.length === 2)), { message: '上一首：两层并存（rAF 采样）', timeout: 8000 })
    .toBe(true)
  await expect.poll(async () => (await bgLayers(page)).length, { timeout: 3000 }).toBe(1)
  const back = await page.evaluate(() => (window as unknown as { __148Samples: Array<Array<{ slide: string | null; x: number }>> }).__148Samples)
  const backBoth = back.filter((s) => s.length === 2)
  expect(Math.min(...backBoth.map((s) => s.find((l) => l.slide === 'in')!.x)), '上一首：新背景从左（−400·s1）进来').toBeLessThan(-400 * s1 * 0.6)
  expect(Math.max(...backBoth.map((s) => s.find((l) => l.slide === 'out')!.x)), '上一首：旧背景向右滑出').toBeGreaterThan(400 * s1 * 0.4)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('背景：没有背景图的谱面保持纯色底（没有背景层）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSets(page, [{ setId: 148051, title: SHORT_TITLE, background: null }])
  await openJukeboxOn(page, SHORT_TITLE)
  await page.waitForTimeout(1200)
  expect(await bgLayers(page)).toHaveLength(0)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
