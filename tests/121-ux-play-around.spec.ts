// 121：游玩前后的观感 / 交互 parity（结算页返回键与数字排版、底栏反馈与退场淡出；恢复倒数门、点击门；暂停 / 失败菜单的选中、焦点与 Tab 循环）。
// 票面：`.scratch/rebuild/issues/121-ux-play-around.md`；每条的官方出处与实测见 `.scratch/rebuild/audit-2026-11-16/findings.md` 同编号一节。
// 动效按页内 rAF 逐帧采样（performance.now + 计算样式 / data 属性），与官方缓动比对；设了 `OW_ARTIFACT_DIR` 时把采样与元件级截图（DPR 2）写进去。
import { test, expect, type Page, type Locator } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { clickEmptySpotOnce } from './helpers/saveFailed21b'
import { buildFailOsz, buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { decodePng } from './helpers/pngTools'
import { installFocusStub } from './helpers/loader16b'
import { armFrameStall, frameStallMs } from './helpers/frameStall'

test.use({ deviceScaleFactor: 2, viewport: { width: 1280, height: 720 } })

const ART = process.env.OW_ARTIFACT_DIR

/** 产物文件名：`--repeat-each` 的第 2 轮起加 `-rN` 后缀，几轮的采样都留下来。 */
function artifactPath(name: string): string {
  const round = test.info().repeatEachIndex
  return join(ART!, round > 0 ? name.replace(/(\.[a-z]+)$/, `-r${round}$1`) : name)
}

function writeArtifact(name: string, data: unknown): void {
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(artifactPath(name), JSON.stringify(data, null, 1))
}

async function shot(locator: Locator, name: string): Promise<void> {
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  await locator.screenshot({ path: artifactPath(name) })
}

const outQuint = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 5)

/** 帧间隔统计（p50 / p95 / 最大，> 25 ms 的帧数）。 */
function frameStats(times: readonly number[]): { p50: number; p95: number; max: number; over25: number; frames: number } {
  const d = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b)
  const q = (p: number): number => (d.length === 0 ? 0 : d[Math.min(d.length - 1, Math.floor(p * d.length))]!)
  return { p50: q(0.5), p95: q(0.95), max: d.at(-1) ?? 0, over25: d.filter((x) => x > 25).length, frames: times.length }
}

// ---------------------------------------------------------------- 结算页

async function importSliderAndPickEz(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '121.osz', mimeType: 'application/octet-stream', buffer: buildOsz(912101) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await openSongSelectMods(page)
  const ez = page.getByTestId('mod-chip-ez')
  await ez.click()
  await expect(ez).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

async function playToResults(page: Page): Promise<void> {
  await installTrackTimeCapture(page)
  await importSliderAndPickEz(page)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
}

interface InkRuns {
  readonly text: string
  /** 每一段连续墨迹列的 [起, 止)（设备像素）。 */
  readonly runs: readonly (readonly [number, number])[]
  /** 相邻两段之间的空白列数（设备像素）。 */
  readonly gaps: readonly number[]
  /** 设备像素 / em。 */
  readonly pxPerEm: number
}

/**
 * 一个数值元素在屏幕上的墨迹列（真实合成后的像素，不是 canvas 量出来的字形盒）：同一元素截两张图，一张照常，一张把字色设成透明，
 * 两张有差的像素就是字形的墨迹；按列投影，连续的墨迹列是一段。字形之间不相互压住 ⇔ 段数等于可见字符数（每个字符自己一段）。
 */
async function inkRuns(page: Page, testid: string): Promise<InkRuns> {
  const locator = page.getByTestId(testid)
  const text = ((await locator.textContent()) ?? '').replace(/\s+/g, '')
  const fontPx = await locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  const inkedPng = await locator.screenshot()
  if (ART) {
    mkdirSync(ART, { recursive: true })
    writeFileSync(artifactPath(`121-c02-${testid}.png`), inkedPng)
  }
  const inked = decodePng(inkedPng)
  const style = await page.addStyleTag({ content: `[data-testid="${testid}"], [data-testid="${testid}"] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }` })
  const blank = decodePng(await locator.screenshot())
  await style.evaluate((el) => (el as HTMLElement).remove())
  const width = Math.min(inked.width, blank.width)
  const height = Math.min(inked.height, blank.height)
  const ink: boolean[] = []
  for (let x = 0; x < width; x++) {
    let hit = false
    for (let y = 0; y < height && !hit; y++) {
      const a = inked.getPixel(x, y)
      const b = blank.getPixel(x, y)
      hit = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) > 40
    }
    ink.push(hit)
  }
  const runs: [number, number][] = []
  for (let x = 0; x < width; x++) {
    if (!ink[x]) continue
    if (runs.length > 0 && runs.at(-1)![1] === x) runs.at(-1)![1] = x + 1
    else runs.push([x, x + 1])
  }
  return { text, runs, gaps: runs.slice(1).map((r, i) => r[0] - runs[i]![1]), pxPerEm: fontPx * dpr }
}

test('C-02：结算页总分与准确率的字形不相互压住、小数点两侧留白', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await playToResults(page)

  // C-02：数字排版（等结算页入场动画走完再量）。指针移到角落，截图里不压着成绩卡。
  await page.mouse.move(4, 4)
  await page.waitForTimeout(2500)
  const scoreInk = await inkRuns(page, 'results-score')
  const accuracyInk = await inkRuns(page, 'results-accuracy')
  writeArtifact('121-c02-ink-runs.json', { score: scoreInk, accuracy: accuracyInk })
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(viewport)
    await page.waitForTimeout(300)
    await shot(page.getByTestId('results-card'), `121-c02-card-${viewport.width}x${viewport.height}.png`)
    await shot(page.getByTestId('results-bottom-bar'), `121-c08-bottom-bar-rest-${viewport.width}x${viewport.height}.png`)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  // 判据（屏幕像素）：每个字符的墨迹自成一段，相邻字形之间至少一列空白，不相互压住；小数点因此两侧都有空白，不会被夹没。
  // 不再要求「小数点两侧 ≥ 0.03em」：这一号字 0.03em ≈ 1.07 设备像素，判据落在像素取整上；官方 Torus 20 号、格宽 `m`、字距 −2 的同一位置估算也在 0.03em 上下。
  expect(scoreInk.runs.length, `总分 ${scoreInk.text} 的墨迹段 ${JSON.stringify(scoreInk.runs)}`).toBe(scoreInk.text.length)
  expect(accuracyInk.runs.length, `准确率 ${accuracyInk.text} 的墨迹段 ${JSON.stringify(accuracyInk.runs)}`).toBe(accuracyInk.text.length)
  const dot = accuracyInk.text.indexOf('.')
  expect(dot, '准确率里有小数点').toBeGreaterThan(0)
  for (const gap of [accuracyInk.gaps[dot - 1]!, accuracyInk.gaps[dot]!]) expect(gap, `小数点两侧的空白（设备像素 ${JSON.stringify(accuracyInk.gaps)}）`).toBeGreaterThanOrEqual(1)

  expect(errors).toEqual([])
})

// 139：F-07 / F-08 单独一条用例、自己进结算页：同一条用例里先做 C-02 的三次改视口与六张元件截图再按 Esc 时，远端读到按键后第一帧 47–57 ms，
// 不改视口、不截图的流程里是 9–38 ms（改视口那一项本机单独试过不重现这 40 ms，来源没拆开）。起步阈值在干净的流程里量。
test('C-01 / F-07 / F-08：结算页按 Esc 回到选歌（100 ms 线性淡出，起步不超过 2 帧）', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await playToResults(page)
  await page.mouse.move(4, 4)
  await page.waitForTimeout(2500)

  // F-07 / F-08：按 Esc，逐帧读结算页的不透明度与定位。
  await page.evaluate(() => {
    const w = window as unknown as { __s121: unknown[]; __k121: number }
    w.__s121 = []
    window.addEventListener('keydown', () => (w.__k121 = performance.now()), { capture: true, once: true })
    const tick = (): void => {
      const el = document.querySelector('[data-testid="results"], [data-testid="results-leaving"]')
      w.__s121.push({
        t: performance.now(),
        op: el ? Number(getComputedStyle(el).opacity) : null,
        pos: el ? getComputedStyle(el).position : null,
        id: el?.getAttribute('data-testid') ?? null,
        ss: document.querySelector('[data-testid="song-select"]') !== null,
        // Svelte 的过渡是 Web Animation：读它自己的时长与当前时间，曲线按动画时间比，不受采样回调与样式生效之间的帧差影响。
        animDur: el?.getAnimations()[0] ? Number(el.getAnimations()[0]!.effect!.getTiming().duration) : null,
        animT: el?.getAnimations()[0] ? Number(el.getAnimations()[0]!.currentTime) : null,
      })
      if (w.__s121.length < 90) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('results')).toHaveCount(0)
  await page.waitForTimeout(800)
  await expect(page.getByTestId('song-select')).toBeVisible()
  const { samples, keyAt } = await page.evaluate(() => {
    const w = window as unknown as { __s121: { t: number; op: number | null; pos: string | null; id: string | null; ss: boolean; animDur: number | null; animT: number | null }[]; __k121: number }
    return { samples: w.__s121, keyAt: w.__k121 }
  })
  const after = samples.filter((s) => s.t >= keyAt)
  const fading = after.filter((s) => s.op !== null && s.op > 0.001 && s.op < 0.999)
  const gone = after.find((s) => s.op === null)
  const animated = fading.filter((s) => s.animT !== null)
  const curve = animated.map((s) => ({ t: s.t - keyAt, animT: s.animT!, op: s.op!, expected: 1 - s.animT! / 100 }))
  const fadeStart = animated.length > 0 ? animated[0]!.t - animated[0]!.animT! - keyAt : null
  writeArtifact('121-f08-results-exit.json', { keyAt, fadeStart, samples: after, curve, frames: frameStats(after.map((s) => s.t)) })
  expect(fading.length, `淡出中的帧：${JSON.stringify(after.slice(0, 12))}`).toBeGreaterThanOrEqual(1)
  expect(fading.every((s) => s.pos === 'fixed'), '淡出中的结算页固定定位盖在新屏幕上，不把它挤开').toBe(true)
  expect(fading.every((s) => s.id === 'results-leaving'), '淡出中的结算页不再顶着 results 的 testid').toBe(true)
  // 时长与曲线：动画自己的时长是 100 ms（`ResultsScreen.cs:420-421`），每个淡出帧的不透明度 = 1 − 动画时间 / 100（线性，缓动缺省 None）。
  expect(animated.length, '淡出帧上读得到动画').toBeGreaterThanOrEqual(1)
  for (const s of animated) expect(s.animDur, '淡出动画时长').toBe(100)
  for (const p of curve) expect(Math.abs(p.op - p.expected), `动画时间 ${p.animT.toFixed(1)} 不透明度 ${p.op}`).toBeLessThan(0.03)
  expect(gone, '结算页卸载').toBeDefined()
  expect(gone!.t - keyAt, '不是一帧就没').toBeGreaterThan(60)
  expect(gone!.t - keyAt, '没有卡住').toBeLessThan(600)
  // 139：按键到淡出起步 ≤ 2 帧（票面验收 1）。129 之后选歌页不再重挂，剩下的开销是结算页退场自己的：Svelte 过渡先建一段空动画、下一帧才建真动画（远端 58–166 ms，
  // 见 close-2026-11-14/c-stack.md）；139 起结算页的退场在状态切换那次刷新里直接起 Web Animation（`src/shell/immediateTransition.ts`）。
  // 帧长取本次运行实测的帧间隔中位数（本机 --gpu 约 31 ms、远端约 16.7 ms，不写死）。
  const frameMs = frameStats(after.map((s) => s.t)).p50
  // 拆成两段读：按键 → 第一帧画出「正在离开」的结算页（`leavingFrame`：换屏本身的主线程开销，选歌页整页重挂原先就落在这里），与那一帧 → 淡出动画真正起步。
  const leavingFrame = after.find((s) => s.id === 'results-leaving')
  test.info().annotations.push({ type: '129-f08-fade-start', description: JSON.stringify({ fadeStart, leavingFrameMs: leavingFrame ? leavingFrame.t - keyAt : null, frameMs, firstFrames: after.slice(0, 8).map((s) => ({ t: +(s.t - keyAt).toFixed(1), id: s.id, animT: s.animT })) }) })
  expect(fadeStart, '读得到淡出起步时刻').not.toBeNull()
  expect(fadeStart!, `按键到淡出起步 ${fadeStart!.toFixed(1)} ms，帧长 ${frameMs.toFixed(1)} ms：不超过 2 帧`).toBeLessThanOrEqual(2 * frameMs)
  expect(errors).toEqual([])
})

test('C-01 / C-08：底栏按钮有静息底色、悬停层 500 ms OutQuint 淡入、按下缩小；鼠标侧键「后退」回到选歌', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await playToResults(page)
  await page.waitForTimeout(1500)

  const retry = page.getByTestId('results-retry')
  const bar = page.getByTestId('results-bottom-bar')
  const restBg = await retry.locator('.bb-face').evaluate((el) => getComputedStyle(el).backgroundColor)
  const barBg = await bar.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(restBg, '静息底色看得见（不是透明，也不等于底栏色）').not.toBe('rgba(0, 0, 0, 0)')
  expect(restBg).not.toBe(barBg)

  // 悬停：逐帧读加色层的不透明度，与 OutQuint（500 ms）比。
  const box = (await retry.boundingBox())!
  await page.evaluate(() => {
    const w = window as unknown as { __h121: { t: number; op: number; animT: number | null; animDur: number | null }[]; __e121: number }
    w.__h121 = []
    const btn = document.querySelector('[data-testid="results-retry"]')!
    btn.addEventListener('pointerenter', () => (w.__e121 = performance.now()), { once: true })
    const tick = (): void => {
      const layer = btn.querySelector('.bb-hover')
      const anim = layer?.getAnimations()[0] ?? null
      w.__h121.push({
        t: performance.now(),
        op: layer ? Number(getComputedStyle(layer).opacity) : -1,
        animT: anim ? Number(anim.currentTime) : null,
        animDur: anim ? Number(anim.effect!.getTiming().duration) : null,
      })
      if (w.__h121.length < 60) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await armFrameStall(page, { on: ['pointermove'] })
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(900)
  const hover = await page.evaluate(() => {
    const w = window as unknown as { __h121: { t: number; op: number; animT: number | null; animDur: number | null }[]; __e121: number }
    return { samples: w.__h121, enterAt: w.__e121 }
  })
  const hoverCurve = hover.samples.filter((s) => s.t >= hover.enterAt).map((s) => ({ t: s.t - hover.enterAt, op: s.op, expected: outQuint((s.t - hover.enterAt) / 500) }))
  writeArtifact('121-c08-hover.json', { ...hover, curve: hoverCurve, frames: frameStats(hover.samples.map((s) => s.t)) })
  await shot(bar, '121-c08-bottom-bar-hover-retry.png')
  expect(hoverCurve.at(-1)?.op, '悬停层淡入到 1').toBeCloseTo(1, 2)
  // 曲线按过渡自己的时间比（CSS transition 的 currentTime）：起步落在哪一帧受当时帧长影响，不是曲线误差。CSS 里的 OutQuint 是 `linear()` 采样，容差 0.03。
  const hoverRun = hover.samples.filter((s) => s.animT !== null && s.animT < 500)
  expect(hoverRun.length, '悬停层淡入期间读得到过渡').toBeGreaterThanOrEqual(3)
  for (const s of hoverRun) expect(s.animDur, '悬停层淡入时长').toBe(500)
  for (const s of hoverRun) expect(Math.abs(s.op - outQuint(s.animT! / 500)), `悬停层 过渡时间 ${s.animT!.toFixed(1)} 不透明度 ${s.op}`).toBeLessThan(0.03)

  // 按下：内容缩小（2000 ms OutQuint 到 0.75），松开回弹到 1。
  await page.mouse.down()
  await page.waitForTimeout(400)
  const pressedScale = await retry.locator('.bb-face').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a)
  await shot(bar, '121-c08-bottom-bar-pressed-retry.png')
  // 松开前移到按钮外，免得真的触发重试。
  await page.mouse.move(box.x + box.width / 2, box.y - 200)
  await page.mouse.up()
  expect(pressedScale, '按下 400 ms 时已经明显缩小').toBeLessThan(0.85)
  expect(pressedScale).toBeGreaterThan(0.74)
  await page.waitForTimeout(1300)
  const releasedScale = await retry.locator('.bb-face').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a)
  expect(releasedScale, '松开后回到 1').toBeCloseTo(1, 2)

  // 键盘焦点环画在看得见的内容层上。
  await retry.focus()
  await page.keyboard.press('Shift')
  await shot(bar, '121-c08-bottom-bar-focus.png')

  // C-01：鼠标侧键「后退」（button 3）。
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown', { button: 3, buttons: 8, bubbles: true })))
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('results')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------- 恢复确认门

async function startDemo(page: Page, mode: 'osu' | 'taiko' | 'catch' | 'mania'): Promise<void> {
  await installFocusStub(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('hud-health')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

interface CountdownSample {
  readonly t: number
  readonly count: string | null
  readonly elapsed: number | null
  readonly state: string | null
  readonly gateOpacity: number | null
  readonly outerScale: number | null
  readonly textScale: number | null
  readonly outerW: number | null
  readonly fontPx: number | null
}

test('C-03：mania 倒数门有圆盘、进度环与弹出；200 / 867 / 1533 ms 换数字，2200 ms 放行；整门透明度随数字降低', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startDemo(page, 'mania')
  await page.waitForTimeout(1500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(400)

  await page.evaluate((stall) => {
    const w = window as unknown as { __c121: unknown[]; __r121: number }
    w.__c121 = []
    let stalled = false
    document.querySelector('[data-testid="pause-resume"]')!.addEventListener('click', () => (w.__r121 = performance.now()), { capture: true, once: true })
    const scaleOf = (el: Element | null): number | null => (el ? new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).a : null)
    const tick = (): void => {
      const cd = document.querySelector('[data-testid="resume-countdown"]')
      const outer = cd?.querySelector('.cd-outer') ?? null
      const num = cd?.querySelector('[data-testid="resume-countdown-number"]') ?? null
      w.__c121.push({
        t: performance.now(),
        count: cd ? cd.getAttribute('data-count') : null,
        elapsed: cd ? Number(cd.getAttribute('data-elapsed')) : null,
        state: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
        gateOpacity: cd ? Number(getComputedStyle(cd).opacity) : null,
        outerScale: scaleOf(outer),
        textScale: scaleOf(num),
        outerW: cd ? cd.getBoundingClientRect().width : null,
        fontPx: num ? parseFloat(getComputedStyle(num).fontSize) : null,
      })
      // 183：OW_FRAME_STALL_MS 设了时，在「2」换档（867 ms）之前最后一帧里占住主线程一次：越过阈值的第一帧本身是长帧（没设什么都不做）。
      const elapsedNow = cd ? Number(cd.getAttribute('data-elapsed')) : null
      if (stall > 0 && !stalled && elapsedNow !== null && elapsedNow >= 800 && elapsedNow < 867) {
        stalled = true
        const end = performance.now() + stall
        while (performance.now() < end) {
          /* 占住主线程 */
        }
      }
      if (w.__c121.length < 400) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, frameStallMs())
  await armFrameStall(page, { afterFrames: 0, on: ['click'] })
  await page.getByTestId('pause-resume').click()
  await page.waitForTimeout(300)
  await shot(page.getByTestId('resume-countdown'), '121-c03-countdown-300ms.png')
  await page.waitForTimeout(700)
  await shot(page.getByTestId('resume-countdown'), '121-c03-countdown-1000ms.png')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 6000 })
  await page.waitForTimeout(500)
  const { samples, clickAt } = await page.evaluate(() => {
    const w = window as unknown as { __c121: CountdownSample[]; __r121: number }
    return { samples: w.__c121, clickAt: w.__r121 }
  })
  const rel = samples.filter((s) => s.t >= clickAt).map((s) => ({ ...s, t: s.t - clickAt }))
  writeArtifact('121-c03-countdown.json', { clickAt, samples: rel, frames: frameStats(rel.filter((s) => s.count !== null).map((s) => s.t)) })

  // 时间线按门自己的墙钟（`data-elapsed` = 门挂载后的 performance.now 差，与数字同一次刷新写入）判：每一档都在越过阈值后的第一帧换上
  // （官方 `countdownStartTime = now + 200`、2000 ms 分三档，`DelayedResumeOverlay.cs:134,165`）。按采样回调的墙钟判会把远端并行负载下 100 ms 级的卡顿算进来。
  const clocked = rel.filter((s) => s.count !== null && s.elapsed !== null)
  // 183：采样回调排在门自己的回调之前（先登记），读到的 data-elapsed 是上一帧门写的值——它对应的是前一个采样帧的时刻（相差门回调与采样回调在同一帧里的先后，< 1 ms），不是本帧的。
  // 起点要用「前一帧的 t − 这一帧读到的 elapsed」；用本帧的 t 会把起点估晚一个帧间隔（远端首帧是 60 ms 长帧时，起点晚估 60 ms，放行读成 2174 ms < 2199，红）。
  const firstClocked = rel.findIndex((s) => s.count !== null && s.elapsed !== null && s.elapsed > 0)
  expect(firstClocked, '门出现之后读到过门内时间').toBeGreaterThan(0)
  const startWall = rel[firstClocked - 1]!.t - rel[firstClocked]!.elapsed!
  expect(startWall, `点击到门的时钟起步 ${startWall.toFixed(1)} ms`).toBeLessThan(300)
  expect(clocked.some((s) => s.count === '' && s.elapsed! < 200), '出现后先有一段没有数字（countdownStartTime = now + 200）').toBe(true)
  const switchAt = (count: string, threshold: number): void => {
    const i = clocked.findIndex((s) => s.count === count)
    expect(i, `「${count}」出现过`).toBeGreaterThan(0)
    expect(clocked[i]!.elapsed!, `「${count}」出现时门内时间`).toBeGreaterThanOrEqual(Math.floor(threshold))
    // 183：`data-elapsed` 是 `Math.round(elapsedMs)`（ResumeGate.svelte）：前一帧真实时间在 [阈值 − 0.5, 阈值) 时读数四舍五入成 ceil(阈值)，而档位还没换（真实值 < 阈值）。
    // 所以上界是「≤ ceil(阈值)」，不是「< ceil(阈值)」：写成 `<` 时 60 Hz 下每次运行约 4%（31 ms 帧约 2%）红在 `200 不小于 200`（蒙特卡洛见 c-tests3/121-c03-rounding-montecarlo.txt）。真正晚换档（前一帧读数 > ceil）照样红。
    expect(clocked[i - 1]!.elapsed!, `「${count}」前一帧门内时间`).toBeLessThanOrEqual(Math.ceil(threshold))
  }
  switchAt('3', 200)
  switchAt('2', 200 + 2000 / 3)
  switchAt('1', 200 + 4000 / 3)
  // 放行：门内时间走满 2200 的那一帧放行（墙钟按门的起步算，容一个最长帧）。
  const lastGate = clocked.at(-1)!
  // 183：同 switchAt，读数是四舍五入的 elapsedMs：门放行前最后一帧真实值在 [2199.5, 2200) 时读数就是 2200（本机变异体首轮读到 Received 2200）。
  expect(lastGate.elapsed!, '门最后一帧还没走满').toBeLessThanOrEqual(2200)
  const tPlay = rel.find((s) => s.state === 'playing')!.t - startWall
  const longest = frameStats(rel.map((s) => s.t)).max
  expect(tPlay, `门起步后 ${tPlay.toFixed(1)} ms 放行`).toBeGreaterThanOrEqual(2200 - 1)
  expect(tPlay, `门起步后 ${tPlay.toFixed(1)} ms 放行（最长帧 ${longest} ms）`).toBeLessThan(2200 + longest + 20)

  // 尺寸：外圆 200 单位（mania 1 单位 = s1 = 720 / 768）、数字 70 单位。
  const s1 = 720 / 768
  const sized = rel.find((s) => s.count === '2')!
  expect(sized.outerW!, '外圆直径').toBeCloseTo(200 * s1, 0)
  expect(sized.fontPx!, '数字字号').toBeCloseTo(70 * s1, 0)
  // 透明度：「3」1、「2」0.733、「1」0.467。
  expect(rel.find((s) => s.count === '3')!.gateOpacity!).toBeCloseTo(1, 2)
  expect(sized.gateOpacity!).toBeCloseTo(0.2 + 0.8 * (2 / 3), 2)
  expect(rel.find((s) => s.count === '1')!.gateOpacity!).toBeCloseTo(0.2 + 0.8 * (1 / 3), 2)
  // 弹出：外圆从 0 起 200 ms OutQuint 长到 1（前几帧明显小于 1）。
  // 门的时间线按它自己的墙钟（`data-elapsed`，与缩放同一次刷新写入）比：采样回调可能排在门的回调之前、读到上一帧的值，按墙钟比会把这一帧差算成曲线误差。
  const popFrames = rel.filter((s) => s.outerScale !== null && s.elapsed !== null && s.elapsed < 200)
  expect(popFrames.length).toBeGreaterThanOrEqual(1)
  for (const s of popFrames) expect(Math.abs(s.outerScale! - outQuint(s.elapsed! / 200)), `外圆 门内时间 ${s.elapsed}`).toBeLessThan(0.03)
  expect(popFrames[0]!.outerScale!, '第一帧还没长满').toBeLessThan(0.95)
  // 每档数字从 0.25 弹到 1（200 ms OutQuint，`resumeCountdown.ts` 的 `textScale`）。183：不写「「2」出现那一帧的缩放 < 0.9」——它要求越过阈值之后的第一帧落在换档后 74 ms 之内，
  // 那一帧本身是长帧（远端偶发）时读到的已经是 1，产品并没有错（`OW_FRAME_STALL_MS=250` 把长帧放在 867 ms 之前最后一帧里即红）。改成每一档出现的那一帧：缩放与官方闭式在门自己的时钟上逐点比，
  // 与帧落在哪无关；帧落得早（常态）时闭式值远小于 1，数字不弹（一直是 1）的实现照样红。
  for (const [count, threshold] of [['3', 200], ['2', 200 + 2000 / 3], ['1', 200 + 4000 / 3]] as const) {
    const first = clocked.find((s) => s.count === count)!
    const expected = 0.25 + 0.75 * outQuint((first.elapsed! - threshold) / 200)
    expect(Math.abs(first.textScale! - expected), `「${count}」出现那一帧（门内时间 ${first.elapsed}）数字缩放 ${first.textScale}，官方 ${expected.toFixed(3)}`).toBeLessThan(0.03)
  }
  expect(errors).toEqual([])
})

test('C-04 / C-07：osu! 点击门淡入、提示字在游玩区 0.4 处、光标 4→1 缩回；指针停在橙色光标上按 Z 放行，指针不在上面时 Z 不放行', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startDemo(page, 'osu')
  // 指针放在游玩区中间，暂停时光标就记在这里。
  const stage = (await page.getByTestId('playfield-stage').boundingBox())!
  const cx = stage.x + stage.width / 2
  const cy = stage.y + stage.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.move(cx + 2, cy + 2)
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(400)

  await page.evaluate(() => {
    const w = window as unknown as { __g121: unknown[]; __r121: number }
    w.__g121 = []
    document.querySelector('[data-testid="pause-resume"]')!.addEventListener('click', () => (w.__r121 = performance.now()), { capture: true, once: true })
    const tick = (): void => {
      const gate = document.querySelector('[data-testid="resume-gate"]')
      const inner = gate?.querySelector('.resume-cursor-scale') ?? null
      const tr = inner ? getComputedStyle(inner).transform : 'none'
      const cursorAnim = inner?.getAnimations()[0] ?? null
      const gateAnim = gate?.getAnimations()[0] ?? null
      w.__g121.push({
        t: performance.now(),
        op: gate ? Number(getComputedStyle(gate).opacity) : null,
        cursorScale: inner ? (tr === 'none' ? 1 : new DOMMatrixReadOnly(tr).a) : null,
        cursorT: cursorAnim ? Number(cursorAnim.currentTime) : null,
        cursorDur: cursorAnim ? Number(cursorAnim.effect!.getTiming().duration) : null,
        gateT: gateAnim ? Number(gateAnim.currentTime) : null,
        gateDur: gateAnim ? Number(gateAnim.effect!.getTiming().duration) : null,
      })
      if (w.__g121.length < 90) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  // 用键盘点「继续」：指针不动，留在游玩区中间（不在暂停前光标所在的位置之外）。
  await page.getByTestId('pause-resume').focus()
  await armFrameStall(page, { afterFrames: 0, on: ['click'] })
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await page.waitForTimeout(1500)
  const { samples, clickAt } = await page.evaluate(() => {
    const w = window as unknown as {
      __g121: { t: number; op: number | null; cursorScale: number | null; cursorT: number | null; cursorDur: number | null; gateT: number | null; gateDur: number | null }[]
      __r121: number
    }
    return { samples: w.__g121, clickAt: w.__r121 }
  })
  const rel = samples.filter((s) => s.op !== null).map((s) => ({ ...s, t: s.t - samples.find((x) => x.op !== null)!.t }))
  writeArtifact('121-c07-gate-in.json', { clickAt, samples: rel, frames: frameStats(rel.map((s) => s.t)) })
  // 淡入 500 ms OutQuint：第一帧不是 1，之后贴着曲线（帧时间差容差）。
  expect(rel[0]!.op!, `门第一帧不透明度 ${rel[0]!.op}`).toBeLessThan(0.9)
  expect(rel.at(-1)!.op!).toBeCloseTo(1, 2)
  // 光标 4 → 1（1000 ms OutQuint）：第一帧接近 4，最后为 1。
  expect(rel[0]!.cursorScale!, `光标第一帧缩放 ${rel[0]!.cursorScale}`).toBeGreaterThan(2.5)
  expect(rel.at(-1)!.cursorScale!).toBeCloseTo(1, 2)
  // 曲线按动画自己的时间比（Web Animation 的 currentTime）：起步落在哪一帧受门挂载那一帧的长短影响，不是曲线本身的误差。
  const cursorRun = rel.filter((s) => s.cursorT !== null && s.cursorT < 1000)
  expect(cursorRun.length, '光标缩回期间读得到动画').toBeGreaterThanOrEqual(3)
  for (const s of cursorRun) expect(s.cursorDur, '光标缩回时长').toBe(1000)
  for (const s of cursorRun) expect(Math.abs(s.cursorScale! - (4 - 3 * outQuint(s.cursorT! / 1000))), `光标 动画时间 ${s.cursorT!.toFixed(1)}`).toBeLessThan(0.05)
  const gateRun = rel.filter((s) => s.gateT !== null && s.gateT < 500)
  expect(gateRun.length, '门淡入期间读得到动画').toBeGreaterThanOrEqual(3)
  for (const s of gateRun) expect(s.gateDur, '门淡入时长').toBe(500)
  for (const s of gateRun) expect(Math.abs(s.op! - outQuint(s.gateT! / 500)), `门 动画时间 ${s.gateT!.toFixed(1)}`).toBeLessThan(0.03)

  // 提示字：游玩区单位 = min(1280, 960) × 0.8 / 512 = 1.5；字号 30 × 1.5、顶在 360 − 38.4 × 1.5。
  const message = page.getByTestId('resume-gate').locator('.message')
  const fontPx = await message.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const top = (await message.boundingBox())!.y - stage.y
  expect(fontPx).toBeCloseTo(45, 0)
  expect(Math.abs(top - (360 - 38.4 * 1.5)), `提示字顶 ${top}`).toBeLessThan(2)
  await shot(page.getByTestId('resume-gate'), '121-c07-gate-1280x720.png')

  // 指针不在光标上：Z 不放行。
  const cursor = page.getByTestId('resume-cursor')
  const cb = (await cursor.boundingBox())!
  await page.mouse.move(cb.x + cb.width / 2 + 200, cb.y + cb.height / 2 + 120)
  await page.waitForTimeout(600) // 变色是 400 ms OutQuint，等它走完再读
  await expect(cursor).toHaveAttribute('data-hovered', 'false')
  const cursorColourAway = await cursor.evaluate((el) => getComputedStyle(el).color)
  await page.keyboard.press('z')
  await page.waitForTimeout(200)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resumeGate')

  // 悬停：400 ms OutQuint 变白。
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2)
  await expect(cursor).toHaveAttribute('data-hovered', 'true')
  await page.waitForTimeout(500)
  const cursorColourHover = await cursor.evaluate((el) => getComputedStyle(el).color)
  await shot(page.getByTestId('resume-gate'), '121-c07-gate-cursor-hover.png')
  expect(cursorColourAway).toBe('rgb(255, 165, 0)')
  expect(cursorColourHover).toBe('rgb(255, 255, 255)')

  // Z 放行：门淡出（500 ms OutQuint）期间仍在、但不再挡输入。
  await page.keyboard.down('z')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 2000 })
  const fadingOp = await page.evaluate(() => {
    const g = document.querySelector('[data-testid="resume-gate"]')
    return g ? Number(getComputedStyle(g).opacity) : null
  })
  await page.keyboard.up('z')
  await expect(page.getByTestId('resume-gate')).toHaveCount(0, { timeout: 2000 })
  expect(fadingOp, '放行后门在淡出（不是一帧消失）').not.toBeNull()
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------- 暂停 / 失败菜单

async function menuState(page: Page, root: string): Promise<{ testid: string; selected: string; glow: number; focused: boolean }[]> {
  return page.getByTestId(root).evaluate((el) =>
    Array.from(el.querySelectorAll<HTMLElement>('.menu-button')).map((b) => ({
      testid: b.dataset.testid ?? '',
      selected: b.dataset.selected ?? '',
      glow: Number(getComputedStyle(b, '::before').opacity),
      focused: document.activeElement === b,
    })),
  )
}

test('C-05：暂停菜单同一时刻只亮一项（悬停不亮、鼠标移动才选中）；鼠标离开选中的那一项即取消选中、焦点离开', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startDemo(page, 'osu')
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(400)

  const retry = (await page.getByTestId('pause-restart').boundingBox())!
  await page.mouse.move(retry.x + retry.width / 2, retry.y + retry.height / 2)
  await page.mouse.move(retry.x + retry.width / 2 + 4, retry.y + retry.height / 2)
  await expect(page.getByTestId('pause-restart')).toHaveAttribute('data-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')
  await page.waitForTimeout(500)
  const afterDown = await menuState(page, 'pause-menu')
  await shot(page.getByTestId('pause-menu').locator('.buttons'), '121-c05-hover-retry-then-down.png')
  writeArtifact('121-c05-after-down.json', afterDown)
  expect(afterDown.find((b) => b.testid === 'pause-restart')!.glow, '鼠标下的「重试」没被选中就不亮').toBe(0)
  expect(afterDown.find((b) => b.testid === 'pause-quit')!.glow).toBe(1)

  // 鼠标移到「继续」（移动选中），再移出菜单：取消选中，焦点不留在按钮上。
  const cont = (await page.getByTestId('pause-resume').boundingBox())!
  await page.mouse.move(cont.x + cont.width / 2, cont.y + cont.height / 2)
  await page.mouse.move(cont.x + cont.width / 2 + 4, cont.y + cont.height / 2)
  await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
  await page.mouse.move(cont.x + cont.width / 2, 20)
  await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'false')
  await page.waitForTimeout(400)
  const afterLeave = await menuState(page, 'pause-menu')
  await shot(page.getByTestId('pause-menu').locator('.buttons'), '121-c05-mouse-left.png')
  writeArtifact('121-c05-after-leave.json', afterLeave)
  expect(afterLeave.every((b) => b.selected === 'false' && b.glow === 0 && !b.focused), JSON.stringify(afterLeave)).toBe(true)
  // 键盘照常：↓ 从第一项开始（无选中时 SelectNext 落到第一个）。
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('pause-resume')).toHaveAttribute('data-selected', 'true')
  expect(errors).toEqual([])
})

test('C-11：失败层的 Tab / Shift+Tab 在对话框里循环，焦点不跑出去', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '121-fail.osz', mimeType: 'application/octet-stream', buffer: buildFailOsz(912102) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page)
  await clickEmptySpotOnce(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 90_000 })
  await page.waitForTimeout(400)

  const trail: string[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    trail.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? 'null'))
  }
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab')
    trail.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? 'null'))
  }
  writeArtifact('121-c11-tab-trail.json', trail)
  const inside = await page.evaluate(() => document.querySelector('[data-testid="fail-menu"]')!.contains(document.activeElement))
  expect(trail.every((id) => id !== 'BODY' && id !== 'null'), JSON.stringify(trail)).toBe(true)
  expect(inside).toBe(true)
  expect(new Set(trail.slice(0, 6)).size, '循环经过对话框里的每一个可聚焦元素').toBeGreaterThanOrEqual(3)
  expect(errors).toEqual([])
})
