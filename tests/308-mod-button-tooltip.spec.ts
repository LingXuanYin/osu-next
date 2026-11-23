// 308：mod 卡的悬停提示（`ModButtonTooltip`，内容 = mod 的 Description + 互斥行）。
//
// 期望值来源（独立于产品代码写一遍）：官方 pinned-b11b274d 的
//   · 延迟 220 ms、半径 20 单位（`TooltipContainer.cs:38`、`:44`；单位是外层单位 s1，见下）；
//   · 淡入淡出各 200 ms OutQuint（`ModButtonTooltip.cs:51-52`）；
//   · 互斥行「Incompatible with:」与「Compatible with all mods」（`IncompatibilityDisplayingTooltip.cs:37`、`:57`）；
//   · 右边界留 5 单位（`TooltipContainer.cs` 的 `computeMouseTooltipPosition`，`:106-143`）。
// 时序用页面里的 rAF 记录器量：pointerover 的 performance.now() 与提示可见的 rAF 时刻在同一时基上，不在 Node 侧轮询。
// 本 spec 的时序断言要在远端 GPU 机上看；工作机的软件渲染只用来看功能。
// 语言：缺省跑 zh-CN（playwright.config.ts），英文原文用 `en-US` 的嵌套块单独断言。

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
// 缺省语言（zh-CN）的断言文字；英文原文由 `modDescriptions.test.mts` 逐条对官方核对，这里再在 en-US 下断言一次。
const EZ_DESCRIPTION_ZH = '圆圈更大，血量消耗更宽松，所需准确率更低，还有额外的生命！'
const PARTNERS_LABEL_ZH = '与以下 mod 互斥：'
const ALL_COMPATIBLE_ZH = '与所有 mod 兼容'
const EZ_DESCRIPTION_EN = 'Larger circles, more forgiving HP drain, less accuracy required, and extra lives!'
const PARTNERS_LABEL_EN = 'Incompatible with:'
const ALL_COMPATIBLE_EN = 'Compatible with all mods'

/**
 * 时序的上下界都是中心值 ± (采样粒度 + 2 × 最长帧间隔 + 5)，帧间隔取本次实测。
 * 采样每 22 ms 记一次（官方 AppearDelay/10），记到的时刻和事件时刻之间有帧级的误差：120 Hz 下见过 208.3 ms 的延迟（固定 210 ms 的下界会误红）。
 * 远端共享 GPU 机上固定的上界也误红过一次（实测 289.8 ms，旧上界 280 ms；原因未查证）。
 */
const OFFICIAL_APPEAR_DELAY_MS = 220
const SAMPLE_STEP_MS = 22
/** 官方淡出时长（`ModButtonTooltip.cs:51-52`）。 */
const FADE_MS = 200
/** 官方 `TooltipContainer.AppearRadius`（`TooltipContainer.cs:44`），单位 = 外层单位 s1（`screenUnits().s1`）。 */
const OFFICIAL_APPEAR_RADIUS_UNITS = 20
/** 官方右边界留 5 单位（`computeMouseTooltipPosition`），单位 = 外层单位 s1。 */
const OFFICIAL_EDGE_MARGIN_UNITS = 5

/** 时序的上下界（ms）：中心值 ± (采样粒度 + 2 × 最长帧间隔 + 5)。 */
function timingBounds(centerMs: number, gap: number): { low: number; high: number } {
  const slack = SAMPLE_STEP_MS + 2 * gap + 5
  return { low: centerMs - slack, high: centerMs + slack }
}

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

/** 窗口 [from, to] 内相邻两次采样（即两帧）之间的最长间隔：帧被拉长时，时序的上界跟着放宽。 */
function worstFrameGap(samples: readonly Sample[], from: number, to: number): number {
  const inWindow = samples.filter((s) => s.t >= from && s.t <= to)
  let worst = 0
  for (let i = 1; i < inWindow.length; i++) worst = Math.max(worst, inWindow[i]!.t - inWindow[i - 1]!.t)
  return worst
}

async function centreOf(page: Page, testid: string): Promise<{ x: number; y: number; box: { x: number; y: number; width: number; height: number } }> {
  const box = await page.getByTestId(testid).boundingBox()
  if (box === null) throw new Error(`${testid} 不可见`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}

/** 外层单位 s1（CSS px）：`main.ts` 写在 `:root` 上的 `--s1`（`screenUnits().s1`）。提示的半径、边距都以它为单位。 */
async function unitOf(page: Page): Promise<number> {
  return Number.parseFloat(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--s1')))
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

  test('停满 220 ms 才弹：延迟在 220 ms ± （采样粒度 + 两帧间隔 + 5）之内', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await resetSamples(page)
    await page.mouse.move(x, y)
    await expect.poll(async () => (await readSamples(page)).samples.some((s) => s.visible), { timeout: 2_000 }).toBe(true)
    const { samples, overAt } = await readSamples(page)
    const entered = overAt['mod-chip-ez']
    const shownAt = samples.find((s) => s.visible)!.t
    expect(entered, '记录到了进入卡片的时刻').toBeDefined()
    const delay = shownAt - entered!
    const gap = worstFrameGap(samples, entered! - 100, shownAt + 100)
    const { low, high } = timingBounds(OFFICIAL_APPEAR_DELAY_MS, gap)
    const msg = `延迟 ${delay.toFixed(1)} ms（界 ${low.toFixed(1)}–${high.toFixed(1)} ms，最长帧间隔 ${gap.toFixed(1)} ms）`
    expect(delay, msg).toBeGreaterThanOrEqual(low)
    expect(delay, msg).toBeLessThanOrEqual(high)
  })

  test('停留中光标移出 20 单位半径：计时重置，之后要再停满 220 ms', async ({ page }) => {
    const { x, y, box } = await centreOf(page, 'mod-chip-ez')
    // 半径按页面的单位算，移出一步取 1.5 倍半径；卡的半宽要够装下这一步（否则光标离开了卡，测的就不是「半径之外重置」）。
    const radius = OFFICIAL_APPEAR_RADIUS_UNITS * (await unitOf(page))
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
    const gapAfterMove = worstFrameGap(samples, lastMove - 100, shownAt + 100)
    expect(shownAt - lastMove, '最后一次移动之后再停满 220 ms 才弹').toBeGreaterThanOrEqual(timingBounds(OFFICIAL_APPEAR_DELAY_MS, gapAfterMove).low)
  })

  test('离开卡片：淡出约 200 ms 后到 0（界内，不是瞬时切换）', async ({ page }) => {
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
    const fadeGap = worstFrameGap(samples, leftAt - 100, hidden.t + 100)
    const fade = timingBounds(FADE_MS, fadeGap)
    const fadeMsg = `淡出时长 ${(hidden.t - leftAt).toFixed(1)} ms（界 ${fade.low.toFixed(1)}–${fade.high.toFixed(1)} ms，最长帧间隔 ${fadeGap.toFixed(1)} ms）`
    expect(hidden.t - leftAt, fadeMsg).toBeGreaterThanOrEqual(fade.low)
    expect(hidden.t - leftAt, fadeMsg).toBeLessThanOrEqual(fade.high)
    expect(samples.some((s) => s.alpha > 0 && s.alpha < 1), '淡出中途透明度在 0 与 1 之间（不是硬切）').toBe(true)
  })

  test('EZ 的互斥行列出 HR、DA；说明文字与标题行是当前语言的译文（zh）', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    await expect(page.getByTestId('mod-button-tooltip-description')).toHaveText(EZ_DESCRIPTION_ZH)
    await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(PARTNERS_LABEL_ZH)
    const partners = await page.getByTestId('mod-button-tooltip-partner').allTextContents()
    expect(partners).toEqual(expect.arrayContaining(['HR', 'DA']))
  })

  test('没有互斥对象的 mod（MU）：标题行是「与所有 mod 兼容」（zh），不列徽章', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-mu')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(ALL_COMPATIBLE_ZH)
    await expect(page.getByTestId('mod-button-tooltip-partner')).toHaveCount(0)
  })

  test('面板关闭时提示随卡片一起卸载，不留在 body 上', async ({ page }) => {
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCount(1)
    await page.mouse.move(5, 5)
    await page.getByTestId('footer-mods').click()
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCount(0)
  })

  test('键盘关面板、指针还停在卡上：重开之后不露出上一次的内容', async ({ page }) => {
    // 回归守卫。它不证明卸载时的 reset：去掉 reset 的变异下这条仍绿，因为 Chromium 在浮层变 inert 时就派发了 pointerleave，
    // 旧状态在卸载前已经淡完。reset 的语义由单测（modButtonTooltip.test.mts「卸载重置」）证明。
    const { x, y } = await centreOf(page, 'mod-chip-ez')
    await page.mouse.move(x, y)
    await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
    // 用键盘关：聚焦关闭钮再回车，指针不动（还在 EZ 卡上）
    await page.getByTestId('footer-mods-close').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('mods-overlay')).toHaveCount(0, { timeout: 5_000 })
    // 指针挪到页脚的开关上再重开：此刻指针不在任何卡上
    await page.mouse.move(5, 5)
    await page.getByTestId('footer-mods').click()
    await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'open', { timeout: 5_000 })
    await resetSamples(page)
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)))
    const { samples } = await readSamples(page)
    expect(samples.filter((s) => s.visible), '重开之后 300 ms 内不该有提示露出（旧内容不能从旧透明度淡出）').toHaveLength(0)
  })

  test.describe('英文（en-US）', () => {
    test.use({ locale: 'en-US' })

    test('EZ 的说明是官方英文原文，互斥标题是 Incompatible with:，列出 HR、DA', async ({ page }) => {
      const { x, y } = await centreOf(page, 'mod-chip-ez')
      await page.mouse.move(x, y)
      await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
      await expect(page.getByTestId('mod-button-tooltip-description')).toHaveText(EZ_DESCRIPTION_EN)
      await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(PARTNERS_LABEL_EN)
      const partners = await page.getByTestId('mod-button-tooltip-partner').allTextContents()
      expect(partners).toEqual(expect.arrayContaining(['HR', 'DA']))
    })

    test('MU 没有互斥：Compatible with all mods', async ({ page }) => {
      const { x, y } = await centreOf(page, 'mod-chip-mu')
      await page.mouse.move(x, y)
      await expect(page.getByTestId('mod-button-tooltip')).toHaveCSS('visibility', 'visible', { timeout: 2_000 })
      await expect(page.getByTestId('mod-button-tooltip-label')).toHaveText(ALL_COMPATIBLE_EN)
    })
  })

  test.describe('靠右边缘夹取（1024×768，卡列贴右缘）', () => {
    test.use({ viewport: { width: 1024, height: 768 } })

    test('右边界夹到视口减 5 单位；前提（光标 + 宽度越过边界）不成立就报错，不静默通过', async ({ page }) => {
      const viewport = page.viewportSize()!
      // 先把卡列滚到底，让右下角的卡露出来；之后不再滚动，选中的卡的坐标才不会过期。
      // 点取在卡的右下四分之一处，且 elementFromPoint 命中的确实是这张卡（卡有圆角，角上最外的像素可能不属于卡）。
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
      const margin = OFFICIAL_EDGE_MARGIN_UNITS * (await unitOf(page))
      // 前提：不夹的话提示会越过右边界。光标 x 加上宽度已经超过 视口宽 − 5u，未夹取的右缘必然越过（夹取只会往左挪）。
      const precondition = target!.x + box!.width > viewport.width - margin
      expect(precondition, `前提不成立（光标 ${target!.x.toFixed(1)} + 宽 ${box!.width.toFixed(1)} 没有越过 ${(viewport.width - margin).toFixed(1)}）：这张卡在此布局下测不到夹取，换一张或换视口`).toBe(true)
      // 结果：夹到右边界恰好留 5 单位（不是只要「在视口里」就算过）
      expect(Math.abs(box!.x + box!.width - (viewport.width - margin)), `右缘 ${(box!.x + box!.width).toFixed(2)}`).toBeLessThanOrEqual(0.5)
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5)
    })
  })
})
