import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gotoSongSelect } from './helpers/navigation'
import { frames, globalSettled } from './helpers/songSelect43m'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { selectOption } from './helpers/dropdown'
import { outQuint } from '../src/design/officialEasing.ts'
import { groupStarPalette } from '../src/screens/songSelectStarColour.ts'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { setPanel } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'

// 票 340：选歌页细节一批。每项的先红用例都在这一份 spec 里，按票面 1–5 的顺序排。

test.use({ viewport: { width: 1024, height: 768 } })

const SET_TITLE = '340 polish title'
const SOURCE = '340 polish source'
const DIFFICULTY_COUNT = 8

function difficultyOsu(index: number): string {
  return buildMenuTestOsu({ setId: 340001, title: SET_TITLE, version: `340 Diff ${index}`, previewTimeMs: 0, lastObjectTimeMs: 1000 + index * 400 })
    .replace('Artist:05b-agent', 'Artist:340-artist')
    .replace('ArtistUnicode:05b-agent', 'ArtistUnicode:340-artist')
    .replace('Tags:', `Source:${SOURCE}\nTags:one two three`)
}

function fixture(): Buffer {
  const entries: Record<string, string> = {}
  for (let i = 0; i < DIFFICULTY_COUNT; i++) entries[`340-${i}.osu`] = difficultyOsu(i)
  return buildMenuTestOsz(entries, toneWav(4))
}

interface DetailFrame {
  readonly length: string | null
  readonly bpm: string | null
  readonly source: string | null
  readonly statCount: number
  readonly version: string | null
}

/** 页内执行：每个 rAF 读一次详情区的文字。函数必须自给自足（会被序列化进页面）。 */
function startDetailSampler(): void {
  const samples: DetailFrame[] = []
  const state = { samples, running: true }
  ;(window as unknown as { __ow340?: typeof state }).__ow340 = state
  const read = (): DetailFrame => ({
    length: document.querySelector('[data-testid="selected-length"] .ss-title-stat-value')?.getAttribute('data-value') ?? null,
    bpm: document.querySelector('[data-testid="selected-bpm"] .ss-title-stat-value')?.getAttribute('data-value') ?? null,
    source: document.querySelector('[data-testid="metadata-source"]')?.textContent?.trim() ?? null,
    statCount: document.querySelectorAll('[data-testid="object-stats"] strong').length,
    version: document.querySelector('[data-testid="selected-version"]')?.textContent?.trim() ?? null,
  })
  const tick = (): void => {
    if (!state.running) return
    samples.push(read())
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function stopDetailSampler(): DetailFrame[] {
  const state = (window as unknown as { __ow340?: { samples: DetailFrame[]; running: boolean } }).__ow340
  if (!state) return []
  state.running = false
  return state.samples
}

test('换难度时详情不闪：连续 7 次键盘换难度，每一帧长度、BPM、来源、物件统计都有值', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '340-polish.osz', mimeType: 'application/octet-stream', buffer: fixture() })
  const set = setPanel(page, SET_TITLE).first()
  await expect(set).toBeVisible({ timeout: 20_000 })
  await set.click()
  await globalSettled(page)
  // 先等第一份详情落下：之后每一帧都该有值（首次进入的占位不在本用例范围内）。
  await expect(page.getByTestId('selected-length').locator('.ss-title-stat-value')).not.toHaveAttribute('data-value', '—')
  await expect(page.getByTestId('metadata-source')).toHaveText(SOURCE)
  await expect(page.locator('[data-testid="object-stats"] strong').first()).toBeAttached()

  await page.evaluate(startDetailSampler)
  let previous = await page.getByTestId('selected-version').textContent()
  for (let step = 1; step <= 7; step++) {
    await page.keyboard.press('ArrowDown')
    // 全局选中只在落定后才换：每次按键都要等它落定，并确认难度名真的变了，用例才不会空转。
    await globalSettled(page)
    await expect(page.getByTestId('selected-version')).not.toHaveText(previous ?? '')
    previous = await page.getByTestId('selected-version').textContent()
  }
  const frames = await page.evaluate(stopDetailSampler)

  expect(frames.length).toBeGreaterThan(20)
  expect(frames.filter((f) => f.length === null || f.length === '—')).toEqual([])
  expect(frames.filter((f) => f.bpm === null || f.bpm === '—')).toEqual([])
  expect(frames.filter((f) => f.source !== SOURCE)).toEqual([])
  expect(frames.filter((f) => f.statCount === 0)).toEqual([])
  expect(errors).toEqual([])
})

// ── 2：套内难度面板的「谱师」前缀（官方 `PanelBeatmap.cs:211`，与独立面板的 mapped by 同一句）

const PAIR_TITLE = '340 pair title'
const PAIR_MAPPER = '340-pair-mapper'

function osuFor(setId: number, title: string, version: string, creator: string, lastObjectTimeMs: number): string {
  return buildMenuTestOsu({ setId, title, version, previewTimeMs: 0, lastObjectTimeMs })
    .replace('Creator:05b-agent', `Creator:${creator}`)
    .replace('Artist:05b-agent', 'Artist:340-artist')
    .replace('ArtistUnicode:05b-agent', 'ArtistUnicode:340-artist')
}

function pairFixture(): Buffer {
  return buildMenuTestOsz(
    {
      '340-pair-a.osu': osuFor(340003, PAIR_TITLE, '340 Pair A', PAIR_MAPPER, 1000),
      '340-pair-b.osu': osuFor(340003, PAIR_TITLE, '340 Pair B', PAIR_MAPPER, 1600),
    },
    toneWav(4),
  )
}

function artifactDir(info: TestInfo): string {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '340') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  return dir
}

async function importOsz(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
}

// 四种界面语言（与 33b 同一组 locale）：前缀的文字各不相同，溢出只能靠四种语言一起看。
const LANGUAGE_CASES = [
  { language: 'zh', locale: 'zh-CN' },
  { language: 'en', locale: 'en-US' },
  { language: 'ja', locale: 'ja-JP' },
  { language: 'ko', locale: 'ko-KR' },
] as const

for (const { language, locale } of LANGUAGE_CASES) {
  test.describe(`2 套内谱师前缀 ${language}`, () => {
    test.use({ locale, deviceScaleFactor: 2 })

    test('套内难度面板的谱师前缀与独立面板一致，文字不被截断', async ({ page }, info) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await importOsz(page, '340-pair.osz', pairFixture())
      await expect(setPanel(page, PAIR_TITLE).first()).toBeVisible({ timeout: 20_000 })
      // 独立面板：排序按难度时集合不归拢（`setsGroupedTogether` 为假），每个难度单独成行。前缀取自它的谱师文字，不在测试里另写翻译表。
      await selectOption(page.getByTestId('sort-select'), 'difficulty')
      const standalone = page.locator('[data-testid="beatmap-row"][data-panel-kind="standalone"]').filter({ hasText: PAIR_TITLE })
      await expect(standalone.first()).toBeVisible({ timeout: 20_000 })
      const standaloneMapper = (await standalone.first().getByTestId('row-mapper').textContent()) ?? ''
      expect(standaloneMapper.endsWith(PAIR_MAPPER)).toBe(true)
      const prefix = standaloneMapper.slice(0, -PAIR_MAPPER.length).trim()
      expect(prefix).not.toBe('')

      // 回到默认排序（标题）：集合归拢，难度在集内。
      await selectOption(page.getByTestId('sort-select'), 'title')
      const pair = setPanel(page, PAIR_TITLE).first()
      await expect(pair).toBeVisible({ timeout: 20_000 })
      await pair.click()
      const inSet = page.locator('[data-testid="beatmap-row"][data-panel-kind="beatmap"]')
      await expect(inSet).toHaveCount(2)
      await inSet.first().screenshot({ path: join(artifactDir(info), `item2-${language}.png`) })

      for (let i = 0; i < 2; i++) {
        const row = inSet.nth(i)
        await expect(row.getByTestId('row-mapper')).toHaveText(`${prefix} ${PAIR_MAPPER}`)
        // 标题行与谱师都是 nowrap + overflow hidden：被省略号截掉时 scrollWidth 大于 clientWidth。
        const clipped = await row.locator('.ss-row-title, [data-testid="row-mapper"]').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length)
        expect(clipped).toBe(0)
      }
      expect(errors).toEqual([])
    })
  })
}

// ── 3：星级胶囊滚动（官方 StarRatingDisplay.cs:147-153：时长 100 + 80×|Δ| ms、OutQuint；详情楔形 DifficultyDisplay.cs:106 为 animated）

type StarSample = { t: number; target: string | null; value: string | null }

const STAR_FRAME_MS = 17 // 一帧的时间容差（60 Hz 下约 16.7 ms）

function diffcalcOsu(): string {
  const text = readFileSync(fileURLToPath(new URL('../src/difficulty/osu/fixtures/diffcalc-test.osu', import.meta.url)), 'utf8')
  return text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
}

/** 官方 `FormatUtils.FormatStarRating`：向下取整到两位。 */
function floor2(value: number): number {
  return Math.floor(value * 100) / 100
}

/** 目标变化的一条记录：`old` 是这次变化之前的值，`cur` 是回调时读到的值，`counters` 是变化那一刻跟随器的诊断计数。 */
interface StarChange {
  readonly t: number
  readonly old: string | null
  readonly cur: string | null
  readonly text: string | null
  readonly started: number | null
  readonly hits: number | null
  readonly dropped: number | null
  readonly mods: string | null
}

/**
 * 页内执行：星级胶囊的显示值与目标逐条记。显示值用 MutationObserver 在 DOM 更新那一刻记（时刻 = 产品算出这个值的时刻，
 * 与它的滚动时钟同一参照系）；不用 rAF 逐帧读：rAF 回调的先后让采样总是晚一帧，±1 帧的带会被这一帧吃掉。
 * 目标（data-star-target）的每一次变化也逐条记（同一帧里的多次也不合并）。函数必须自给自足。
 */
function startStarSampler(): void {
  const samples: StarSample[] = []
  const changes: StarChange[] = []
  type Follower = { startedCount: { value: number }; cacheHitCount: { value: number }; droppedQueuedCount: { value: number }; mods: readonly string[] }
  const rafStamps: number[] = []
  const state = { samples, changes, rafStamps, running: true, observers: [] as MutationObserver[] }
  ;(window as unknown as { __ow340Star?: typeof state }).__ow340Star = state
  const follower = (window as unknown as { __ow43iStarFollower?: Follower }).__ow43iStarFollower
  const sampleDisplay = (): void => {
    const element = document.querySelector('[data-testid="selected-star"]')
    const target = element?.getAttribute('data-star-target') ?? null
    const value = element?.textContent?.trim() ?? null
    const last = samples[samples.length - 1]
    if (last && last.target === target && last.value === value) return
    samples.push({ t: performance.now(), target, value })
  }
  const targetObserver = new MutationObserver((records) => {
    const now = performance.now()
    for (const record of records) {
      if (!(record.target instanceof Element) || !record.target.matches('[data-testid="selected-star"]')) continue
      changes.push({
        t: now,
        old: record.oldValue,
        cur: record.target.getAttribute('data-star-target'),
        text: record.target.textContent?.trim() ?? null,
        started: follower?.startedCount.value ?? null,
        hits: follower?.cacheHitCount.value ?? null,
        dropped: follower?.droppedQueuedCount.value ?? null,
        mods: follower ? follower.mods.join(',') : null,
      })
    }
  })
  const displayObserver = new MutationObserver(() => {
    if (state.running) sampleDisplay()
  })
  targetObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-star-target'], attributeOldValue: true })
  displayObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-star-target'] })
  state.observers.push(targetObserver, displayObserver)
  // rAF 只记每一帧的时刻（`performance.now()`，与 t 同一时钟），不读显示值（读显示值的理由见上）：窗口里有几帧，中间值的下限要用它（见 DT 断言）。
  const tick = (): void => {
    if (!state.running) return
    rafStamps.push(performance.now())
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  sampleDisplay()
}

function stopStarSampler(): { samples: StarSample[]; changes: StarChange[]; rafStamps: number[] } {
  const state = (window as unknown as { __ow340Star?: { samples: StarSample[]; changes: StarChange[]; rafStamps: number[]; running: boolean; observers: MutationObserver[] } }).__ow340Star
  if (!state) return { samples: [], changes: [], rafStamps: [] }
  state.running = false
  for (const observer of state.observers) observer.disconnect()
  return { samples: state.samples, changes: state.changes, rafStamps: state.rafStamps }
}

async function toggleDt(page: Page): Promise<void> {
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await closeSongSelectMods(page)
}

test('开关 DT：详情楔形的星级逐帧滚动，中间值符合 100 + 80×|Δ| ms 与 OutQuint', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '340-dt.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ '340-dt.osu': diffcalcOsu() }, toneWav(4)) })
  const star = page.getByTestId('selected-star')
  await expect.poll(() => star.getAttribute('data-star-target'), { timeout: 20_000 }).toMatch(/^\d/)
  const from = Number(await star.getAttribute('data-star-target'))
  await expect.poll(async () => parseFloat((await star.textContent()) ?? ''), { timeout: 20_000 }).toBe(floor2(from))

  await page.evaluate(startStarSampler)
  const clickAt = await page.evaluate(() => performance.now())
  await toggleDt(page)
  await expect.poll(() => star.getAttribute('data-star-target'), { timeout: 20_000 }).not.toBe(String(from))
  // 等 1.5 秒再读终点：最长的一段滚动（100 + 80×Δ ms）落定之后，才能确定切换到底改了几次目标。
  await frames(page, 90)
  const to = Number(await star.getAttribute('data-star-target'))
  const log = await page.evaluate(stopStarSampler)
  const samples = log.samples.filter((s) => s.target !== null && s.value !== null)

  // 诊断产物（先于断言写盘，断言失败时也留着）：逐帧采样、目标变化的逐条记录、切换的时刻与起终点。
  const dir = artifactDir(info)
  writeFileSync(join(dir, 'item3-dt-samples.json'), JSON.stringify({ clickAt, from, to, frameMs: STAR_FRAME_MS, samples: log.samples, rafStamps: log.rafStamps }, null, 1))
  writeFileSync(join(dir, 'item3-dt-changes.json'), JSON.stringify(log.changes, null, 1))
  // 切 DT 只发布一次目标：官方切 mod 时每个难度 bindable 只被赋值一次（`BeatmapDifficultyCache.cs:209-222`、`:260-276`），中间值不发布。
  const targetChanges = log.changes.filter((c) => c.old !== c.cur)
  expect(targetChanges.length, `切 DT 期间 data-star-target 的变化：${JSON.stringify(targetChanges)}`).toBe(1)
  await expect.poll(async () => parseFloat((await star.textContent()) ?? ''), { timeout: 20_000 }).toBe(floor2(to))

  // 起点 t0：目标第一次变化的那一帧（防抖与 worker 计算之后才变，这里只看变化之后的采样）。
  const idx = samples.findIndex((s, i) => i > 0 && s.target !== samples[i - 1]!.target)
  expect(idx).toBeGreaterThan(0)
  const t0 = samples[idx]!.t
  const duration = 100 + 80 * Math.abs(to - from)
  const predicted = (t: number): number => from + (to - from) * outQuint(Math.min(1, Math.max(0, (t - t0) / duration)))
  const rolling = samples.slice(idx)

  // 确有中间值：显示既不是旧的也不是新的（不是跳变）。
  const intermediate = rolling.filter((s) => Number(s.value) > floor2(from) && Number(s.value) < floor2(to))
  // 中间值下限：原为 `≥ 3`，与页面在窗口里渲染了几帧无关。负载高时窗口内只画了几帧，3 就成了要求不了的数（c6598b7b0 上 3 次跑有 1 次不过）。
  // 现为 `≥ min(3, 窗口 [t0, t0+duration] 内 rAF 帧数 − 2)`：首帧与末帧一般分别是旧值与终值，中间值最多占另外的 n−2 帧；帧够多时仍是 3。逐帧 ±1 帧的带不动。
  const windowFrames = log.rafStamps.filter((f) => f >= t0 && f <= t0 + duration).length
  const required = Math.min(3, windowFrames - 2)
  writeFileSync(join(dir, 'item3-dt-window.json'), JSON.stringify({ t0, duration, windowFrames, required, intermediate: intermediate.length }, null, 1))
  expect(intermediate.length).toBeGreaterThanOrEqual(required)
  // 每一帧的显示值落在真实曲线的 ±一帧 区间内（容差 0.02 吃掉文字的向下取整）。
  const off = rolling
    .map((s) => {
      const a = predicted(s.t - STAR_FRAME_MS)
      const b = predicted(s.t + STAR_FRAME_MS)
      return { t: Math.round(s.t - t0), value: Number(s.value), lo: Math.min(a, b) - 0.02, hi: Math.max(a, b) + 0.02 }
    })
    .filter((s) => s.value < s.lo || s.value > s.hi)
  expect(off).toEqual([])
  // 滚动结束之后显示的就是新目标：样本只在显示变化时记，所以最后一条就是终值。
  expect(Number(samples.at(-1)!.value)).toBe(floor2(to))
  expect(errors).toEqual([])
})

test.describe('3 星级胶囊滚动中途（DPR 2 截图）', () => {
  test.use({ deviceScaleFactor: 2 })

  test('开关 DT：滚动到中段时截一张详情楔形的星级胶囊（看中间态）', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '340-dt.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ '340-dt.osu': diffcalcOsu() }, toneWav(4)) })
    const star = page.getByTestId('selected-star')
    await expect.poll(() => star.getAttribute('data-star-target'), { timeout: 20_000 }).toMatch(/^\d/)
    const from = Number(await star.getAttribute('data-star-target'))
    await expect.poll(async () => parseFloat((await star.textContent()) ?? ''), { timeout: 20_000 }).toBe(floor2(from))
    // 中段的判定放在页面里做：进度 = (显示 − 起点) / (终点 − 起点)，取 0.5–0.95 之间。一检测到，就冻住页面的 performance.now()：
    // 滚动时钟读的就是它，冻住之后显示停在这一刻，截图与读值才一定是中段。光靠 Node 侧轮询不行：每次往返都远慢于 335 ms 的整段滚动，截到的会是终值。
    await page.evaluate((start) => {
      ;(window as unknown as { __ow340From?: number }).__ow340From = start
    }, from)
    const midRoll = page.waitForFunction(
      () => {
        const w = window as unknown as { __ow340From?: number; __ow340Now?: () => number }
        const el = document.querySelector('[data-testid="selected-star"]')
        const start = w.__ow340From
        const target = Number(el?.getAttribute('data-star-target'))
        const shown = parseFloat(el?.textContent ?? '')
        if (start === undefined || !Number.isFinite(target) || !Number.isFinite(shown) || target === start) return false
        const progress = (shown - start) / (target - start)
        if (!(progress > 0.5 && progress < 0.95)) return false
        const real = performance.now.bind(performance)
        const frozenAt = real()
        w.__ow340Now = real
        performance.now = () => frozenAt
        return true
      },
      undefined,
      { polling: 'raf', timeout: 20_000 },
    )
    await toggleDt(page)
    await midRoll
    const to = Number(await star.getAttribute('data-star-target'))
    // 冻结中：显示值就是中段的那一刻。截图前后各读一次，两次应当相同。
    const before = (await star.textContent())?.trim() ?? ''
    await star.screenshot({ path: join(artifactDir(info), 'item3-mid-roll-capsule.png') })
    const after = (await star.textContent())?.trim() ?? ''
    await page.evaluate(() => {
      const w = window as unknown as { __ow340Now?: () => number }
      if (w.__ow340Now) performance.now = w.__ow340Now
    })
    writeFileSync(join(artifactDir(info), 'item3-mid-roll-capsule.json'), JSON.stringify({ from, to, shownBefore: before, shownAfter: after }, null, 1))
    expect(Number(before)).toBeGreaterThan(floor2(from))
    expect(Number(before)).toBeLessThan(floor2(to))
    expect(after).toBe(before)
    expect(errors).toEqual([])
  })
})

// ── 4：斜切按钮按下回弹（官方 ShearedButton.cs:161-170：按下 ScaleTo(0.9, 2000, OutQuint)，松开 ScaleTo(1, 1000, OutElastic)）

type ScaleSample = { t: number; scale: number }

/** 页内执行：每个 rAF 读一次元素的 transform 缩放，持续 durationMs。函数必须自给自足。 */
function sampleScaleInPage(args: { selector: string; durationMs: number }): Promise<ScaleSample[]> {
  return new Promise<ScaleSample[]>((resolve) => {
    const samples: ScaleSample[] = []
    const start = performance.now()
    const tick = (): void => {
      const element = document.querySelector(args.selector)
      const matrix = element ? /matrix\(([^)]+)\)/.exec(getComputedStyle(element).transform) : null
      samples.push({ t: performance.now() - start, scale: matrix ? Number(matrix[1]!.split(',')[0]) : 1 })
      if (performance.now() - start < args.durationMs) requestAnimationFrame(tick)
      else resolve(samples)
    }
    requestAnimationFrame(tick)
  })
}

async function expectShearedPress(page: Page, selector: string): Promise<void> {
  // 先等按钮稳定再按（弹层开合有过渡，刚打开时位置还在动）：hover 会等到可操作、稳定，鼠标停在它此刻的位置上。
  await page.locator(selector).hover()
  await page.mouse.down()
  const pressed = await page.evaluate(sampleScaleInPage, { selector, durationMs: 400 })
  // 按住：2000 ms OutQuint，约 300 ms 时缩到 0.944 左右；既不是一下子到 0.9，也不是还停在 1。
  const mid = pressed.filter((s) => s.t >= 250 && s.t <= 400).map((s) => s.scale)
  expect(mid.some((v) => v > 0.9 && v < 0.975), `按住 250–400 ms 的缩放：${mid.map((v) => v.toFixed(3)).join(', ')}`).toBe(true)
  await expect(page.locator(selector)).toHaveCSS('transition-duration', /2s/)
  // 松开前把鼠标挪到按钮外 6 px（仍在它所在的面板里）：松手的 click 不落在按钮上，保存类按钮不会在采样前关掉弹层、把自己摘掉。
  const at = await page.locator(selector).boundingBox()
  expect(at).not.toBeNull()
  await page.mouse.move(at!.x - 6, at!.y + at!.height / 2)
  await page.mouse.up()
  // 松开：1000 ms OutElastic，过冲到 1 以上，最后回到 1。
  const released = await page.evaluate(sampleScaleInPage, { selector, durationMs: 1300 })
  expect(Math.max(...released.map((s) => s.scale)), '松开后的过冲').toBeGreaterThan(1.005)
  expect(released.at(-1)!.scale).toBeCloseTo(1, 2)
}

async function importSetFixture(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: '340-polish.osz', mimeType: 'application/octet-stream', buffer: fixture() })
  const set = setPanel(page, SET_TITLE).first()
  await expect(set).toBeVisible({ timeout: 20_000 })
  await set.click()
  await globalSettled(page)
}

test('斜切按钮按下回弹：取消全选（mod-deselect-all）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSetFixture(page)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await expect(page.getByTestId('mod-deselect-all')).toBeEnabled()
  await expectShearedPress(page, '[data-testid="mod-deselect-all"]')
  expect(errors).toEqual([])
})

test('斜切按钮按下回弹：已选 mod 过滤开关（selected-mods-filter）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSetFixture(page)
  await page.getByTestId('ranking-tab').click()
  await expectShearedPress(page, '[data-testid="selected-mods-filter"]')
  expect(errors).toEqual([])
})

test('斜切按钮按下回弹：预设弹层的保存按钮（mod-preset-submit）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importSetFixture(page)
  await openSongSelectMods(page)
  // 添加预设钮要求选中的 mod 非空（否则禁用），先选一个 mod。
  await page.getByTestId('mod-chip-hr').click()
  await page.getByTestId('mod-preset-add').click()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  await page.getByTestId('mod-preset-name').fill('340 preset')
  await expect(page.getByTestId('mod-preset-submit')).toBeEnabled()
  await expectShearedPress(page, '[data-testid="mod-preset-submit"]')
  expect(errors).toEqual([])
})

/** 页内执行：读元素此刻 transform 的缩放（矩阵的 a 项），1 表示没有缩放。函数必须自给自足。 */
function scaleOf(selector: string): number {
  const element = document.querySelector(selector)
  const matrix = element ? /matrix\(([^)]+)\)/.exec(getComputedStyle(element).transform) : null
  return matrix ? Number(matrix[1]!.split(',')[0]) : 1
}

test.describe('4 斜切按钮按下中途（DPR 2 截图）', () => {
  test.use({ deviceScaleFactor: 2 })

  test('斜切按钮按下回弹：静止与按住中途各截一张（取消全选），拍前拍后各读一次缩放', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importSetFixture(page)
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-hr').click()
    const selector = '[data-testid="mod-deselect-all"]'
    const button = page.locator(selector)
    await expect(button).toBeEnabled()
    await button.hover()
    const at = await button.boundingBox()
    expect(at).not.toBeNull()
    // 固定的页面坐标：静止与按住用同一个区域，图才能直接对照。
    const clip = { x: at!.x - 12, y: at!.y - 12, width: at!.width + 24, height: at!.height + 24 }
    const dir = artifactDir(info)
    const rest = await page.evaluate(scaleOf, selector)
    await page.screenshot({ path: join(dir, 'item4-rest.png'), clip })
    await page.mouse.down()
    // 等缩放过了 0.96（官方 ScaleTo(0.9, 2000, OutQuint) 约在 200 ms 时）再截：截图本身要几十毫秒，前后各读一次缩放作记录。
    await page.waitForFunction(
      (sel: string) => {
        const element = document.querySelector(sel)
        const matrix = element ? /matrix\(([^)]+)\)/.exec(getComputedStyle(element).transform) : null
        return matrix !== null && Number(matrix[1]!.split(',')[0]) < 0.96
      },
      selector,
      { polling: 'raf', timeout: 5_000 },
    )
    const before = await page.evaluate(scaleOf, selector)
    await page.screenshot({ path: join(dir, 'item4-mid-press.png'), clip })
    const after = await page.evaluate(scaleOf, selector)
    writeFileSync(join(dir, 'item4-press.json'), JSON.stringify({ rest, before, after, clip }, null, 1))
    expect(before).toBeLessThan(0.96)
    expect(before).toBeGreaterThan(0.9)
    // 松开前把鼠标挪出按钮 6 px（同上面的做法），免得松手的 click 落在它上面、把已选的 mod 取消掉。
    const pressedAt = await button.boundingBox()
    expect(pressedAt).not.toBeNull()
    await page.mouse.move(pressedAt!.x - 6, pressedAt!.y + pressedAt!.height / 2)
    await page.mouse.up()
    expect(errors).toEqual([])
  })
})

// ── 5：按难度分组时组标题用这一档的星级色（官方 osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:152-156：边框 = 星级色，底 = 星级色的 Darken(1f)，即一半亮度）

/** 页内执行：把一个 CSS 颜色规范化成 computed 的 rgb() 串，用来和 getComputedStyle 的结果逐字比较。 */
function normaliseColourInPage(css: string): string {
  const probe = document.createElement('div')
  probe.style.color = css
  document.body.append(probe)
  const computed = getComputedStyle(probe).color
  probe.remove()
  return computed
}

test.describe('5 按难度分组的组标题（DPR 2 截图）', () => {
  test.use({ deviceScaleFactor: 2 })

  test('按难度分组：组标题左端的色带用这一档的星级色，底色减半，其他分组不动', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '340-polish.osz', mimeType: 'application/octet-stream', buffer: fixture() })
    await expect(setPanel(page, SET_TITLE).first()).toBeVisible({ timeout: 20_000 })
    await selectOption(page.getByTestId('group-select'), 'difficulty')
    const header = page.getByTestId('group-header').first()
    await expect(header).toBeVisible({ timeout: 20_000 })
    await header.screenshot({ path: join(artifactDir(info), 'item5-difficulty-header.png') })
    // 鼠标移开再拍一张：组标题右半边偏亮的原因还没核实（怀疑是悬停层），静止底色看这一张。
    await page.mouse.move(0, 0)
    await frames(page, 30)
    await header.screenshot({ path: join(artifactDir(info), 'item5-difficulty-header-unhovered.png') })
    // 分组键是组的星数（官方 `(int)stars`，身份与界面语言无关）；配色取值照官方 PanelGroupStarDifficulty.cs:150-159，取值函数 `groupStarPalette` 有单测。
    const starNumber = parseInt((await header.getAttribute('data-group-key')) ?? '', 10)
    expect(Number.isFinite(starNumber)).toBe(true)
    const palette = groupStarPalette(starNumber)
    const expected = await page.evaluate(normaliseColourInPage, palette.colour)
    // 底色：`contentBackground.Colour = ratingColour.Darken(1f)`，framework 的 Darken 是 RGB 乘 1/(1+1)，即 sRGB 减半 = `color-mix(in srgb, … 50%, black)`。
    const expectedSurface = await page.evaluate(normaliseColourInPage, palette.surface)
    // 标题：`starRatingText.Colour = colourProvider.Content1`（:159），恒为 Content1。
    const expectedTitle = await page.evaluate(normaliseColourInPage, palette.title)
    await expect.poll(() => header.evaluate(stripColourOf)).toBe(expected)
    await expect.poll(() => header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(expectedSurface)
    await expect.poll(() => header.getByTestId('group-header-title').evaluate((el) => getComputedStyle(el).color)).toBe(expectedTitle)
    // 折角：取令牌（`PanelGroupStarDifficulty.cs:158`：≥7 为 Content1，否则 Background5）；色带宽等于折角区宽（见 expectStripCoversChevron），色带画在组标题自己的 background 上，不加元素、不用 `::before`。
    await expect.poll(() => header.evaluate((el) => el.style.getPropertyValue('--ss-group-icon'))).toBe(starNumber >= 7 ? 'var(--ov-content1)' : 'var(--ov-background5)')
    await expectStripCoversChevron(header, artifactDir(info), 'colour-first')
    await shotBothStates(page, header, artifactDir(info), 'colour-first')

    // 其他分组不动：按艺术家分组时没有色带（宽 0，第一层透明），底色与标题都不是星级色。
    await selectOption(page.getByTestId('group-select'), 'artist')
    const artistHeader = page.getByTestId('group-header').first()
    await expect(artistHeader).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => artistHeader.evaluate((el) => getComputedStyle(el).getPropertyValue('--ss-strip-w').trim())).toBe('0px')
    await expect.poll(() => artistHeader.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(expectedSurface)
    await expect.poll(() => artistHeader.getByTestId('group-header-title').evaluate((el) => getComputedStyle(el).color)).not.toBe(expectedTitle)
    expect(errors).toEqual([])
  })
})

/** 把 diffcalc 夹具的时间按 `factor` 压缩（同一张图提速）：物件时间、定时点时间与拍长、转盘结束时间一起乘 factor；
 *  继承点（负拍长）是速率倍数，不动。这是合成谱面，用来在无 mod 下造出 9 星以上的星级（分组用无 mod 星级）。 */
function compressedDiffcalcOsu(factor: number): string {
  let section = ''
  return diffcalcOsu()
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith('[')) {
        section = trimmed
        return line
      }
      if (trimmed === '' || trimmed.startsWith('//')) return line
      if (section === '[TimingPoints]') {
        const f = trimmed.split(',')
        f[0] = String(Math.round(Number(f[0]) * factor))
        if (f[6] === '1' && Number(f[1]) > 0) f[1] = String(Number((Number(f[1]) * factor).toFixed(6)))
        return f.join(',')
      }
      if (section === '[HitObjects]') {
        const f = trimmed.split(',')
        f[2] = String(Math.round(Number(f[2]) * factor))
        if ((Number(f[3]) & 8) !== 0 && f[5] !== undefined) f[5] = String(Math.round(Number(f[5]) * factor))
        return f.join(',')
      }
      return line
    })
    .join('\n')
}

/** 短谱：只留前 `objects` 个物件（无 mod 星级不到 1，用来造低于 1 星的分组）。 */
function shortDiffcalcOsu(objects: number): string {
  let section = ''
  let kept = 0
  return diffcalcOsu()
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith('[')) {
        section = trimmed
        return true
      }
      if (section !== '[HitObjects]' || trimmed === '' || trimmed.startsWith('//')) return true
      kept += 1
      return kept <= objects
    })
    .join('\n')
}

const SHORT_OBJECTS = 6

/** 压缩系数：0.6 ≈ 1.67 倍速。DT（1.5 倍速）把夹具的星级从 6.52 抬到 9.47，所以更快一点的合成谱面应当能到 9 星以上。 */
const FAST_FACTOR = 0.6

/** 页内执行：色带宽 = `background-image` 第一层的第一个色标（硬边渐变，见 `.ss-group-header` 的 `background`），即画出来的宽，不读自定义属性；无色带时是 0。自给自足。 */
function stripWidthOf(el: Element): number {
  return parseFloat(/^linear-gradient\(to right, .+? ([\d.]+)px, /.exec(getComputedStyle(el).backgroundImage)?.[1] ?? '0')
}

/** 页内执行：折角宽（`.ss-group-chevron` 的布局宽，px）。自给自足。 */
function chevronWidthOf(el: Element): number {
  return el.querySelector('.ss-group-chevron')!.getBoundingClientRect().width
}

type StripSample = { t: number; strip: number; chevron: number }

/** 页内执行：开始逐帧记色带宽与折角宽，两者在同一个 rAF 回调里读。自给自足。 */
function startStripSampler(el: Element): void {
  const state = { running: true, samples: [] as StripSample[] }
  ;(window as unknown as { __ow340Strip?: typeof state }).__ow340Strip = state
  const tick = (): void => {
    if (!state.running) return
    const strip = parseFloat(/^linear-gradient\(to right, .+? ([\d.]+)px, /.exec(getComputedStyle(el).backgroundImage)?.[1] ?? '0')
    const chevron = el.querySelector('.ss-group-chevron')!.getBoundingClientRect().width
    state.samples.push({ t: performance.now(), strip, chevron })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

/** 页内执行：停止采样，收回记录。 */
function stopStripSampler(): StripSample[] {
  const state = (window as unknown as { __ow340Strip?: { running: boolean; samples: StripSample[] } }).__ow340Strip
  if (!state) return []
  state.running = false
  return state.samples
}

/**
 * 色带宽与折角宽同为收起 5、展开 20 单位（`PanelGroupStarDifficulty.cs:180` 的 iconContainer，500 ms OutQuint）。单位取自标题的左边距（`calc(var(--ss-u) × 10)`），不取色带或折角。
 * 收起与展开的稳态各比一次绝对值；展开途中从收起态开始逐帧采样，每帧色带宽与折角宽之差都要 < 1 px（两者同一过渡同一时钟，钉住同步），
 * 且途中至少有一帧既不是收起也不是展开的宽（否则只是在两端各比了一次）。采样记录写进 `dir`，文件名带 `tier`（四条用例共用一个 `dir`，不带它会互相覆盖）；结束时收回收起态，调用方的截图按当前态切换。
 */
async function expectStripCoversChevron(header: Locator, dir: string, tier: string): Promise<void> {
  const page = header.page()
  const unit = await header.getByTestId('group-header-title').evaluate((el) => parseFloat(getComputedStyle(el).marginLeft) / 10)
  const restPx = (open: boolean): number => (open ? 20 : 5) * unit
  const isOpen = (): Promise<boolean> => header.evaluate((el) => el.classList.contains('is-expanded'))
  const settle = async (open: boolean): Promise<void> => {
    await expect.poll(() => header.evaluate(stripWidthOf)).toBeCloseTo(restPx(open), 0)
    await expect.poll(() => header.evaluate(chevronWidthOf)).toBeCloseTo(restPx(open), 0)
  }
  if (await isOpen()) {
    await header.click()
    await expect.poll(isOpen).toBe(false)
    await frames(page, 45)
  }
  await settle(false)
  await header.evaluate(startStripSampler)
  await header.click()
  await frames(page, 45)
  const samples = await header.evaluate(stopStripSampler)
  writeFileSync(join(dir, `item5-strip-open-samples-${tier}.json`), JSON.stringify({ unit, samples }, null, 1))
  expect(samples.length, '展开途中采到了帧').toBeGreaterThan(0)
  expect(Math.max(...samples.map((s) => Math.abs(s.strip - s.chevron))), '展开途中逐帧：色带宽与折角宽之差（px）').toBeLessThan(1)
  const midway = samples.filter((s) => Math.abs(s.chevron - restPx(false)) > 1 && Math.abs(s.chevron - restPx(true)) > 1)
  expect(midway.length, '展开途中至少有一帧既不是收起也不是展开').toBeGreaterThanOrEqual(1)
  await settle(true)
  await header.click()
  await expect.poll(isOpen).toBe(false)
  await settle(false)
  // 色带组标题不再画底边线：底边颜色透明（`.ss-group-header.has-star-strip` 的 `border-bottom-color`）。
  await expect.poll(() => header.evaluate((el) => getComputedStyle(el).borderBottomColor)).toBe('rgba(0, 0, 0, 0)')
}

/** 色带的颜色：组标题底色的第一层（硬边渐变，见 `.ss-group-header` 的 `background`）的起始色；无色带时这一层是透明的。 */
function stripColourOf(el: Element): string {
  return /^linear-gradient\(to right, (.+?) [\d.]+px, /.exec(getComputedStyle(el).backgroundImage)?.[1] ?? 'none'
}

/** 收起与展开各拍一张：点组标题切换展开（组标题点击不选中任何东西），动效 500 ms 落定后再拍。 */
async function shotBothStates(page: Page, header: Locator, dir: string, tier: string): Promise<void> {
  const open = await header.evaluate((el) => el.classList.contains('is-expanded'))
  await header.screenshot({ path: join(dir, `item5-${tier}-${open ? 'expanded' : 'collapsed'}.png`) })
  await header.click()
  await expect.poll(() => header.evaluate((el) => el.classList.contains('is-expanded'))).toBe(!open)
  await frames(page, 45)
  await header.screenshot({ path: join(dir, `item5-${tier}-${open ? 'collapsed' : 'expanded'}.png`) })
}

test.describe('5 按难度分组：9 星以上的组标题用灰（合成谱面，DPR 2 截图）', () => {
  test.use({ deviceScaleFactor: 2 })

  test('按难度分组：星级 ≥9 的组标题色带与底色用灰 Gray(0.2f)，标题恒为 Content1', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '340-fast.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ '340-fast.osu': compressedDiffcalcOsu(FAST_FACTOR) }, toneWav(4)) })
    await expect(page.getByTestId('selected-star')).toBeVisible({ timeout: 20_000 })
    await selectOption(page.getByTestId('group-select'), 'difficulty')
    const header = page.getByTestId('group-header').first()
    await expect(header).toBeVisible({ timeout: 20_000 })
    const starNumber = parseInt((await header.getAttribute('data-group-key')) ?? '', 10)
    // 前提：这张合成谱面的无 mod 星级要到 9 星以上，否则这条用例没有验到灰。
    expect(starNumber, `合成谱面的分组键（星数）：${await header.getAttribute('data-group-key')}`).toBeGreaterThanOrEqual(9)
    await header.screenshot({ path: join(artifactDir(info), 'item5-difficulty-header-9plus.png') })
    // 同上：鼠标移开后拍静止底色，并记下这一刻的层状态（右半边偏亮可能来自 `::after` 的键盘选中层，移开鼠标不会清掉它）。
    await page.mouse.move(0, 0)
    await frames(page, 30)
    await header.screenshot({ path: join(artifactDir(info), 'item5-difficulty-header-9plus-unhovered.png') })
    const layers = await header.evaluate((el) => ({ keyboardSelected: el.getAttribute('data-keyboard-selected'), afterOpacity: getComputedStyle(el, '::after').opacity, surface: getComputedStyle(el).backgroundColor }))
    writeFileSync(join(artifactDir(info), 'item5-header-layers-9plus.json'), JSON.stringify(layers, null, 1))
    // 字面量：Gray(0.2f) = #333 = rgb(51 51 51)（官方 PanelGroupStarDifficulty.cs:152）；底色 = Darken(1f)，即减半；标题 = Content1（:159）。
    // 不用产品的 groupStarPalette 算期望值：实现错了，测试会跟着错。
    const expectedGrey = await page.evaluate(normaliseColourInPage, 'rgb(51 51 51)')
    const expectedSurface = await page.evaluate(normaliseColourInPage, 'color-mix(in srgb, rgb(51 51 51) 50%, black)')
    const expectedTitle = await page.evaluate(normaliseColourInPage, 'var(--ov-content1)')
    await expect.poll(() => header.evaluate(stripColourOf)).toBe(expectedGrey)
    await expect.poll(() => header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(expectedSurface)
    await expect.poll(() => header.getByTestId('group-header-title').evaluate((el) => getComputedStyle(el).color)).toBe(expectedTitle)
    // 脉冲（选中层的渐变）用组色：官方 `Panel.cs:277-284` 取 `AccentColour`（没有时白），组标题的 `AccentColour = ratingColour`（`PanelGroupStarDifficulty.cs:154`）。没设时回落到白，右半边泛白。
    const pulse9 = await header.getByTestId('panel-pulse-box').evaluate((el) => getComputedStyle(el).backgroundImage)
    expect(pulse9, '脉冲不是白色（组标题的 --pl-accent 为组色）').not.toContain('color(srgb 1 1 1')
    expect(pulse9, '脉冲是灰 rgb(51 51 51)').toContain('color(srgb 0.2 0.2 0.2')
    // 折角取 Content1（≥7，`PanelGroupStarDifficulty.cs:158`）；色带盖住折角区；收起与展开各拍一张（9 星以上那一档）。
    await expect.poll(() => header.evaluate((el) => el.style.getPropertyValue('--ss-group-icon'))).toBe('var(--ov-content1)')
    await expectStripCoversChevron(header, artifactDir(info), '9plus')
    await shotBothStates(page, header, artifactDir(info), '9plus')
    expect(errors).toEqual([])
  })

  test('按难度分组：6 星的组标题（未压缩的 diffcalc 夹具，DPR 2 截图，折角是 Background5）', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '340-six.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ '340-six.osu': diffcalcOsu() }, toneWav(4)) })
    await expect(page.getByTestId('selected-star')).toBeVisible({ timeout: 20_000 })
    await selectOption(page.getByTestId('group-select'), 'difficulty')
    const header = page.getByTestId('group-header').first()
    await expect(header).toBeVisible({ timeout: 20_000 })
    // 前提：无 mod 星级 6.52，分组取整为 6（`(int)stars`）。6 星的折角取 Background5（官方 :158，< 7 星），它压在减半后的底色上，这一档最容易看不清。
    expect(await header.getAttribute('data-group-key')).toBe('6')
    await header.screenshot({ path: join(artifactDir(info), 'item5-difficulty-header-6star.png') })
    const styles = await header.evaluate((el) => {
      const chevron = el.querySelector('.ss-group-chevron')
      return { chevron: chevron ? getComputedStyle(chevron).color : null, surface: getComputedStyle(el).backgroundColor, expanded: el.classList.contains('is-expanded') }
    })
    writeFileSync(join(artifactDir(info), 'item5-header-6star.json'), JSON.stringify(styles, null, 1))
    // 脉冲用组色（官方 `Panel.cs:277-284` 取 `AccentColour`，组标题 = ratingColour，`PanelGroupStarDifficulty.cs:154`）；没设时回落到白。
    const pulse6 = await header.getByTestId('panel-pulse-box').evaluate((el) => getComputedStyle(el).backgroundImage)
    expect(pulse6, '脉冲不是白色（组标题的 --pl-accent 为组色）').not.toContain('color(srgb 1 1 1')
    // 折角取 Background5（< 7，`PanelGroupStarDifficulty.cs:158`）；色带是 6 星的全幅星级色，宽盖住折角区；收起与展开各拍一张。
    await expect.poll(() => header.evaluate((el) => el.style.getPropertyValue('--ss-group-icon'))).toBe('var(--ov-background5)')
    const expectedStar6 = await page.evaluate(normaliseColourInPage, groupStarPalette(6).colour)
    await expect.poll(() => header.evaluate(stripColourOf)).toBe(expectedStar6)
    await expectStripCoversChevron(header, artifactDir(info), '6star')
    await shotBothStates(page, header, artifactDir(info), '6star')
    expect(errors).toEqual([])
  })

  test('按难度分组：低于 1 星的组标题（短谱，分组键 0，折角是 Background5）', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: '340-short.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ '340-short.osu': shortDiffcalcOsu(SHORT_OBJECTS) }, toneWav(4)) })
    await expect(page.getByTestId('selected-star')).toBeVisible({ timeout: 20_000 })
    await selectOption(page.getByTestId('group-select'), 'difficulty')
    const header = page.getByTestId('group-header').first()
    await expect(header).toBeVisible({ timeout: 20_000 })
    expect(await header.getAttribute('data-group-key'), '前提：短谱的无 mod 星级不到 1，分组键为 0').toBe('0')
    const expected = await page.evaluate(normaliseColourInPage, groupStarPalette(0).colour)
    const expectedSurface = await page.evaluate(normaliseColourInPage, groupStarPalette(0).surface)
    await expect.poll(() => header.evaluate(stripColourOf)).toBe(expected)
    await expect.poll(() => header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(expectedSurface)
    await expect.poll(() => header.evaluate((el) => el.style.getPropertyValue('--ss-group-icon'))).toBe('var(--ov-background5)')
    await expectStripCoversChevron(header, artifactDir(info), 'below1')
    await shotBothStates(page, header, artifactDir(info), 'below1')
    expect(errors).toEqual([])
  })
})
