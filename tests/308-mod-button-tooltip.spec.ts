// 308：mod 卡的悬停提示（`ModButtonTooltip`，内容 = mod 的 Description + 互斥行）。
//
// 期望值来源（独立于产品代码写一遍）：官方 pinned-b11b274d 的
//   · 延迟 220 ms、半径 20 单位（`TooltipContainer.cs:38`、`:44`）；
//   · 淡入淡出各 200 ms OutQuint（`ModButtonTooltip.cs:51-52`）；
//   · 互斥行「Incompatible with:」与「Compatible with all mods」（`IncompatibilityDisplayingTooltip.cs:37`、`:57`）。
// 时序用页面里的 rAF 记录器量：pointerover 的 performance.now() 与提示可见的 rAF 时刻在同一时基上，不在 Node 侧轮询。
// 本 spec 的时序断言要在远端 GPU 机上看；工作机的软件渲染只用来看功能。

import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { selectDifficulty } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

const SET_TITLE = '308 mod tooltip'
const VERSION = '308-osu'
// 本 spec 在默认语言（zh）下跑；英文原文由 `modDescriptions.test.mts` 逐条对官方核对。
const EZ_DESCRIPTION_ZH = '圆圈更大，血量消耗更宽松，所需准确率更低，还有额外的生命！'
const PARTNERS_LABEL_ZH = '与以下 mod 互斥：'
const ALL_COMPATIBLE_ZH = '与所有 mod 兼容'

/** 220 ms 延迟、16 ms 一帧、采样粒度 22 ms：允许的上下沿。 */
const APPEAR_LOW_MS = 210
const APPEAR_HIGH_MS = 280
const FADE_HIGH_MS = 260
/** 官方 `TooltipContainer.AppearRadius`（`TooltipContainer.cs:44`），单位 = 选歌页的 u。 */
const OFFICIAL_APPEAR_RADIUS_UNITS = 20

type Sample = { readonly t: number; readonly alpha: number; readonly visible: boolean }

function buildOsz(): Buffer {
  const fixture = readFileSync(fileURLToPath(new URL('../src/difficulty/osu/fixtures/diffcalc-test.osu', import.meta.url)), 'utf8')
  let text = fixture.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  text = text.replace(
    /\[Difficulty\]/,
    `[Metadata]\nTitleUnicode:${SET_TITLE}\nTitle:${SET_TITLE}\nArtistUnicode:ppy\nArtist:ppy\nCreator:308\nVersion:${VERSION}\nTags:\nBeatmapID:0\nBeatmapSetID:308001\n\n[Difficulty]`,
  )
  if (!text.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 [Metadata]')
  const wav = Uint8Array.from(
    Buffer.from(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }).slice('data:audio/wav;base64,'.length), 'base64'),
  )
  return Buffer.from(zipSync({ [`${VERSION}.osu`]: new TextEncoder().encode(text), 'audio.wav': wav }))
}

/** 进选歌页、导入一张 osu 夹具、选中它、打开 Mods 面板。 */
async function openModsOnOsu(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '308-osu.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('search-match-count')).toHaveText(/1/, { timeout: 20_000 })
  await selectDifficulty(page, { set: SET_TITLE, version: VERSION })
  await expect(page.getByTestId('footer-mods')).toBeEnabled()
  await openSongSelectMods(page)
}

/** 页面里的记录器：指针移动（capture）、悬停进入 mod 卡的时刻、每帧提示的透明度与可见性。 */
async function installRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const rec = {
      moves: [] as { t: number; x: number; y: number }[],
      overAt: new Map<string, number>(),
      samples: [] as { t: number; alpha: number; visible: boolean }[],
      stop: false,
    }
    ;(window as unknown as { __tip308: typeof rec }).__tip308 = rec
    document.addEventListener('pointermove', (e) => rec.moves.push({ t: performance.now(), x: e.clientX, y: e.clientY }), true)
    document.addEventListener(
      'pointerover',
      (e) => {
        const chip = (e.target as Element).closest<HTMLElement>('[data-testid^="mod-chip-"]')
        if (chip !== null && !rec.overAt.has(chip.dataset.testid!)) rec.overAt.set(chip.dataset.testid!, performance.now())
      },
      true,
    )
    const loop = (): void => {
      const el = document.querySelector<HTMLElement>('[data-testid="mod-button-tooltip"]')
      if (el !== null) {
        const cs = getComputedStyle(el)
        rec.samples.push({ t: performance.now(), alpha: Number(cs.opacity), visible: cs.visibility === 'visible' })
      }
      if (!rec.stop) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
}

async function resetSamples(page: Page): Promise<void> {
  await page.evaluate(() => {
    const rec = (window as unknown as { __tip308: { samples: unknown[]; moves: unknown[]; overAt: Map<string, number> } }).__tip308
    rec.samples.length = 0
    rec.moves.length = 0
    rec.overAt.clear()
  })
}

async function readSamples(page: Page): Promise<{ samples: Sample[]; overAt: Record<string, number>; moves: { t: number; x: number; y: number }[] }> {
  return page.evaluate(() => {
    const rec = (window as unknown as { __tip308: { samples: { t: number; alpha: number; visible: boolean }[]; moves: { t: number; x: number; y: number }[]; overAt: Map<string, number> } }).__tip308
    return { samples: rec.samples.slice(), overAt: Object.fromEntries(rec.overAt), moves: rec.moves.slice() }
  })
}

async function centreOf(page: Page, testid: string): Promise<{ x: number; y: number; box: { x: number; y: number; width: number; height: number } }> {
  const box = await page.getByTestId(testid).boundingBox()
  if (box === null) throw new Error(`${testid} 不可见`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}

test.describe('308 mod 卡悬停提示', () => {
  test.beforeEach(async ({ page }) => {
    await openModsOnOsu(page)
    await installRecorder(page)
  })

  test('卡片不再有原生 title，无障碍名仍来自卡片内容', async ({ page }) => {
    const chip = page.getByTestId('mod-chip-ez')
    await expect(chip).not.toHaveAttribute('title', /.*/)
    await expect(page.getByRole('button', { name: /EZ.*Easy/ })).toHaveCount(1)
  })

  test('停不满 220 ms 就离开：不弹', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await resetSamples(page)
    await page.mouse.move(x, y)
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 120)))
    await page.mouse.move(5, 5)
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 400)))
    const { samples } = await readSamples(page)
    expect(samples.filter((s) => s.visible), '不足 220 ms 就离开，提示不该显示').toHaveLength(0)
  })

  test('停满 220 ms 才弹；延迟在 220 ms 上下一帧内', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await resetSamples(page)
    await page.mouse.move(x, y)
    await expect.poll(async () => (await readSamples(page)).samples.some((s) => s.visible), { timeout: 2_000 }).toBe(true)
    const { samples, overAt } = await readSamples(page)
    const entered = overAt['mod-chip-ez']
    const shownAt = samples.find((s) => s.visible)!.t
    expect(entered, '记录到了进入卡片的时刻').toBeDefined()
    const delay = shownAt - entered!
    expect(delay, `延迟 ${delay.toFixed(1)} ms`).toBeGreaterThanOrEqual(APPEAR_LOW_MS)
    expect(delay, `延迟 ${delay.toFixed(1)} ms`).toBeLessThanOrEqual(APPEAR_HIGH_MS)
  })

  test('停留中光标移出 20 单位半径：计时重置，之后要再停满 220 ms', async ({ page }) => {
    const { x, y, box } = await centreOf(page, 'mod-chip-ez')
    // 半径按页面的单位算（官方 AppearRadius = 20 单位，`TooltipContainer.cs:44`），移出一步取 1.5 倍半径；
    // 卡的半宽要够装下这一步（否则光标离开了卡，测的就不是「半径之外重置」）。
    const u = Number.parseFloat(await page.getByTestId('song-select').evaluate((el) => getComputedStyle(el).getPropertyValue('--ss-u')))
    const radius = OFFICIAL_APPEAR_RADIUS_UNITS * u
    const step = Math.min(radius * 1.5, box.width / 2 - 2)
    expect(step, `卡的半宽 ${box.width / 2} 要大过半径 ${radius.toFixed(1)}`).toBeGreaterThan(radius + 1)
    await resetSamples(page)
    await page.mouse.move(x, y)
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)))
    await page.mouse.move(x + step, y, { steps: 1 })
    await expect.poll(async () => (await readSamples(page)).samples.some((s) => s.visible), { timeout: 2_000 }).toBe(true)
    const { samples, moves } = await readSamples(page)
    const lastMove = moves[moves.length - 1]!.t
    const shownAt = samples.find((s) => s.visible)!.t
    expect(shownAt - lastMove, '最后一次移动之后再停满 220 ms 才弹').toBeGreaterThanOrEqual(APPEAR_LOW_MS)
  })

  test('离开卡片：200 ms 内淡出到 0', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect.poll(async () => (await readSamples(page)).samples.some((s) => s.visible), { timeout: 2_000 }).toBe(true)
    await resetSamples(page)
    await page.mouse.move(5, 5)
    // 最后一帧不可见 = 淡出走完（中间帧都是可见的）。
    await expect
      .poll(async () => {
        const { samples } = await readSamples(page)
        return samples.length > 0 && !samples[samples.length - 1]!.visible
      }, { timeout: 2_000 })
      .toBe(true)
    const { samples, moves } = await readSamples(page)
    const leftAt = moves[moves.length - 1]!.t
    const hidden = samples.find((s) => !s.visible)!
    expect(hidden.t - leftAt, '淡出时长').toBeLessThanOrEqual(FADE_HIGH_MS)
    expect(samples.some((s) => s.alpha > 0 && s.alpha < 1), '淡出中途透明度在 0 与 1 之间（不是硬切）').toBe(true)
  })

  test('EZ 的互斥行列出 HR、DA；说明文字与标题行是当前语言的译文', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    await expect(page.getByTestId('mod-button-tooltip-description')).toHaveText(EZ_DESCRIPTION_ZH)
    await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(PARTNERS_LABEL_ZH)
    const partners = await page.getByTestId('mod-button-tooltip-partner').allTextContents()
    expect(partners).toEqual(expect.arrayContaining(['HR', 'DA']))
  })

  test('没有互斥对象的 mod（MU）：显示「Compatible with all mods」，不列图标', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-mu')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(ALL_COMPATIBLE_ZH)
    await expect(page.getByTestId('mod-button-tooltip-partner')).toHaveCount(0)
  })

  test('靠右下边缘：提示整个落在视口之内（夹取或翻到上方）', async ({ page }) => {
    const viewport = page.viewportSize()!
    // 先把卡列滚到底，让右下角的卡露出来；之后不再滚动，选中的卡的坐标才不会过期。
    // 在视口里、右下角最靠外的一张卡上取点：点取在卡的右下四分之一处，并且 elementFromPoint 命中的确实是这张卡
    //（卡有圆角，角上最外的像素可能不属于卡；滚动容器的裁切也可能盖住卡的一部分）。
    await page.getByTestId('mod-chips-scroll').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    const chips = page.locator('[data-testid^="mod-chip-"]')
    let target: { testid: string; x: number; y: number; score: number } | null = null
    for (let i = 0; i < (await chips.count()); i++) {
      const chip = chips.nth(i)
      const box = await chip.boundingBox()
      if (box === null) continue
      const testid = (await chip.getAttribute('data-testid'))!
      const x = box.x + box.width * 0.75
      const y = box.y + box.height * 0.75
      if (x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) continue
      const hit = await page.evaluate(
        ({ x, y, testid }) => document.elementFromPoint(x, y)?.closest('[data-testid^="mod-chip-"]')?.getAttribute('data-testid') === testid,
        { x, y, testid },
      )
      const score = box.x + box.width + box.y + box.height
      if (hit && (target === null || score > target.score)) target = { testid, x, y, score }
    }
    expect(target, '视口里找得到命中的卡').not.toBeNull()
    await page.mouse.move(target!.x, target!.y)
    const tip = page.getByTestId('mod-button-tooltip')
    await expect(tip, `在 ${target!.testid} 上停满之后应出现`).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    const box = await tip.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5)
  })

  test('面板关闭时提示随卡片一起卸载，不留在 body 上', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCount(1)
    await page.mouse.move(5, 5)
    await page.getByTestId('footer-mods').click()
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCount(0)
  })
})
