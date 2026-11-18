// 177：选歌页挂起一整局之后重新露面的成本，以及挂起期间的持续成本。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   - `SongSelect.cs:691-695` `OnSuspending` → `this.FadeOut(300, OutQuint)`：被 suspend 的屏淡到 0 之后不 present、不 Update（framework `Drawable.UpdateSubTree` 在 `!IsPresent` 时跳过），
//     画好的东西（纹理）留着，回来时没有重建成本；
//   - `SongSelect.cs:671-689` `OnResuming` → `this.FadeIn(300, OutQuint)`。
//
// 本仓（177）：挂起期间选歌页不算样式、不排版、不画，子树里的动画暂停；回来时整棵子树的样式重算与重绘不落在露面那一帧（挪到它前一帧，那时根节点还是不透明度 0）。
// 读法：
//   - 挂起期间：一局游玩中录 1 s trace，Paint 与样式失效按节点归到选歌页子树（CDP `DOM.resolveNode` 后在页面里判 `contains`），子树里在跑的动画数（`getAnimations`）；
//     焦点、命中、键入都进不了选歌页。
//   - 露面：根节点摘掉 `is-exiting`（露面）时打 `performance.mark`，取那一帧起两帧内 `UpdateLayoutTree` 的元素数——整树重算是约 500 个元素，只动露面相关的几处是约 80 个。
//     元素数与机器快慢无关；帧间隔、淡入起步只记注解（远端成对读数见报告）。
import { test, expect, type Page, type Browser } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { installTrackTimeCapture } from './helpers/trackTime'
import { installLoaderClock, loaderRoot } from './helpers/loader16b'
import { buildOsz as buildResultsOsz, playSliderRound, TITLE as RESULTS_TITLE, VERSION as RESULTS_VERSION } from './helpers/results46'

test.setTimeout(180_000)
test.use({ viewport: { width: 1280, height: 720 } })

const SET_COUNT = 10
const fixtures = Array.from({ length: SET_COUNT }, (_, i) => {
  const n = String(i + 1).padStart(2, '0')
  return { setId: 917700 + i, title: `177 Reshow ${n}`, version: `R177-${n}` }
})
const LONG = fixtures[0]!

function oszOf(f: (typeof fixtures)[number], long: boolean) {
  const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: long ? 120_000 : 30_000 })
  return { name: `177-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(long ? 125 : 20)) }
}

/** 选歌页的库：十个谱面集（满屏卡片、难度面板带三角纹），外加结算页路径用的 46e 滑条。 */
async function openLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page
    .getByTestId('osz-file-input')
    .setInputFiles([...fixtures.map((f, i) => oszOf(f, i === 0)), { name: '177-results.osz', mimeType: 'application/octet-stream', buffer: buildResultsOsz(917799) }])
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(3)
}

const TRACE_CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking', 'blink.user_timing']

type Ev = { name: string; ph: string; ts: number; dur?: number; cat?: string; pid: number; tid: number; args?: Record<string, unknown> }

async function traced(browser: Browser, page: Page, name: string, body: () => Promise<void>): Promise<Ev[]> {
  const dir = test.info().outputPath('trace')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.json`)
  await browser.startTracing(page, { path: file, categories: TRACE_CATEGORIES })
  await body()
  await browser.stopTracing()
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { traceEvents?: Ev[] } | Ev[]
  fs.rmSync(file, { force: true })
  return Array.isArray(j) ? j : (j.traceEvents ?? [])
}

const nodeOf = (e: Ev): number => Number((e.args as { data?: { nodeId?: number } } | undefined)?.data?.nodeId ?? 0)

/** 这些 DOM 节点（trace 里的 backend node id）哪些在选歌页子树里。 */
async function inSelectSubtree(page: Page, ids: number[]): Promise<Set<number>> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.getDocument', { depth: 0 })
  const inside = new Set<number>()
  for (const id of ids) {
    try {
      const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: id })) as { object: { objectId?: string } }
      if (!object.objectId) continue
      const r = (await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: 'function () { const m = document.querySelector(\'[data-testid="song-select"]\'); return !!m && (m === this || m.contains(this)) }',
        returnByValue: true,
      })) as { result: { value?: boolean } }
      if (r.result.value) inside.add(id)
    } catch {
      // 节点已经不在了：不算在选歌页里
    }
  }
  await cdp.detach().catch(() => {})
  return inside
}

async function runningAnimationsInSelect(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const m = document.querySelector('[data-testid="song-select"]')!
    return document
      .getAnimations()
      .filter((a) => {
        const t = (a.effect as KeyframeEffect | null)?.target
        return a.playState === 'running' && t instanceof Element && (t === m || m.contains(t))
      })
      .map((a) => `${(a as CSSAnimation).animationName ?? 'script'} @ ${((a.effect as KeyframeEffect).target as Element).className.toString().slice(0, 40)}`)
  })
}

test('挂起期间：选歌页子树里没有在跑的动画、没有绘制与样式失效；焦点、命中、键入都进不了选歌页', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await selectDifficulty(page, { set: LONG.title, version: LONG.version })
  await page.waitForTimeout(800)
  await difficultyRow(page, LONG.version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(1500) // 选歌页淡出（300 ms）与过渡屏退场走完
  const root = page.getByTestId('song-select')
  await expect(root).toHaveAttribute('data-suspended', 'true')

  const running = await runningAnimationsInSelect(page)
  const events = await traced(browser, page, 'suspended', async () => {
    await page.waitForTimeout(1000)
  })
  const paints = events.filter((e) => e.name === 'Paint' && (e.cat ?? '').includes('devtools.timeline'))
  const inval = events.filter((e) => e.name === 'StyleRecalcInvalidationTracking' || e.name === 'StyleInvalidatorInvalidationTracking')
  const inside = await inSelectSubtree(page, [...new Set([...paints, ...inval].map(nodeOf).filter((x) => x > 0))])
  const paintIn = paints.filter((e) => inside.has(nodeOf(e)))
  const invalIn = inval.filter((e) => inside.has(nodeOf(e)))
  const reasons = invalIn.slice(0, 8).map((e) => JSON.stringify((e.args as { data?: { reason?: string; nodeName?: string } }).data ?? {}))
  test.info().annotations.push({ type: '177-suspended', description: JSON.stringify({ running: running.length, paintIn: paintIn.length, paintTotal: paints.length, invalIn: invalIn.length, invalTotal: inval.length }) })
  expect(running, '挂起期间选歌页子树里没有在跑的动画（官方被 suspend 的屏不 Update）').toEqual([])
  expect(paintIn.length, `挂起期间选歌页子树没有绘制（共 ${paints.length} 次 Paint）`).toBe(0)
  expect(invalIn.length, `挂起期间选歌页子树没有样式失效：${reasons.join(' ; ')}`).toBe(0)

  // 不接输入：命中、焦点（Tab 与脚本聚焦）。
  const probe = await page.evaluate(() => {
    const m = document.querySelector<HTMLElement>('[data-testid="song-select"]')!
    const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
    m.querySelector<HTMLInputElement>('[data-testid="search-input"]')?.focus()
    return { hitInSelect: hit !== null && m.contains(hit), focusAfterScriptFocus: m.contains(document.activeElement), ariaHidden: m.getAttribute('aria-hidden') }
  })
  expect(probe, '画面中心命中的不是选歌页；脚本聚焦搜索框不生效；读屏跳过').toEqual({ hitInSelect: false, focusAfterScriptFocus: false, ariaHidden: 'true' })
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    expect(await root.evaluate((m) => m.contains(document.activeElement)), `第 ${i + 1} 次 Tab 之后焦点不在选歌页里`).toBe(false)
  }
  expect(errors).toEqual([])
})

/** 露面时刻（根节点摘掉 `is-exiting`）打 mark；返回露面那一帧起两帧内最大的一次样式重算元素数，与露面前一帧（醒来）的。 */
async function armReveal(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="song-select"]')!
    const w = window as unknown as { __r177: { reveal: number; raf: number[]; fadeStart: number } }
    w.__r177 = { reveal: 0, raf: [], fadeStart: 0 }
    const mo = new MutationObserver(() => {
      if (w.__r177.reveal === 0 && !el.classList.contains('is-exiting')) {
        w.__r177.reveal = Number(document.timeline.currentTime)
        performance.mark('r177-reveal')
        mo.disconnect()
      }
    })
    mo.observe(el, { attributes: true, attributeFilter: ['class'] })
    const t0 = performance.now()
    const tick = (t: number): void => {
      w.__r177.raf.push(t)
      if (w.__r177.reveal !== 0 && w.__r177.fadeStart === 0) {
        const a = el.getAnimations().find((x) => (x.effect as KeyframeEffect | null)?.target === el && x.playState === 'running')
        if (a && a.startTime !== null) w.__r177.fadeStart = Number(a.startTime)
      }
      if (performance.now() - t0 < 4000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function readReveal(page: Page, events: Ev[]): Promise<{ revealElements: number; frames: number[]; fadeStartAfterReveal: number }> {
  const mark = events.find((e) => e.name === 'r177-reveal')
  expect(mark, 'trace 里有露面时刻').toBeTruthy()
  const ult = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X' && e.pid === mark!.pid)
  // 露面发生在一帧的 rAF 回调里，mark 打在回调之后的微任务里；回调里已经可能有被强制提前的样式重算（量几何），所以窗口从这一帧 rAF 回调的起点算起，到 mark 后 40 ms（约两帧）。
  const fires = events.filter((e) => e.name === 'FireAnimationFrame' && e.pid === mark!.pid && e.ts <= mark!.ts)
  const start = fires.length > 0 ? Math.max(...fires.map((e) => e.ts)) : mark!.ts - 16_000
  const after = ult.filter((e) => e.ts >= start && e.ts <= mark!.ts + 40_000)
  const revealElements = Math.max(0, ...after.map((e) => Number((e.args as { elementCount?: number } | undefined)?.elementCount ?? 0)))
  const r = await page.evaluate(() => (window as unknown as { __r177: { reveal: number; raf: number[]; fadeStart: number } }).__r177)
  const from = r.raf.filter((t) => t >= r.reveal - 0.5)
  return { revealElements, frames: from.slice(1, 6).map((t, i) => Math.round((t - from[i]!) * 10) / 10), fadeStartAfterReveal: Math.round((r.fadeStart - r.reveal) * 10) / 10 }
}

test('过渡屏 Esc 回来：露面那一帧不重算整棵选歌页（样式重算 ≤ 200 个元素）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installLoaderClock(page)
  await openLibrary(page)
  await selectDifficulty(page, { set: fixtures[3]!.title, version: fixtures[3]!.version })
  await page.waitForTimeout(800)
  const readings: unknown[] = []
  for (const phase of ['cold', 'warm']) {
    await difficultyRow(page, fixtures[3]!.version).getByTestId('start-difficulty').click()
    await expect(loaderRoot(page)).toHaveCount(1)
    await page.waitForTimeout(1500) // 选歌页的淡出走完
    // 251 / B-N2 起选歌页在按 Esc 之后两帧就露面（与过渡屏的退场交叉，不等它走完），所以按键也录进 trace、露面探针在按键之前装好。
    await armReveal(page)
    const events = await traced(browser, page, `loader-${phase}`, async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
      // 过渡屏时钟是手动的：把它退场的 300 ms 一次推完。
      await page.evaluate(() => {
        ;(window as unknown as { __owLoaderClockState: { t: number } }).__owLoaderClockState.t += 300
      })
      await expect(loaderRoot(page)).toHaveCount(0, { timeout: 10_000 })
      await page.waitForTimeout(600)
    })
    const r = await readReveal(page, events)
    readings.push({ phase, ...r })
    expect(r.revealElements, `${phase}：露面那一帧样式重算的元素数（整树约 500）`).toBeLessThanOrEqual(200)
    await page.waitForTimeout(800)
  }
  test.info().annotations.push({ type: '177-loader-reveal', description: JSON.stringify(readings) })
  expect(errors).toEqual([])
})

test('结算页 Esc 回来：露面那一帧不重算整棵选歌页（样式重算 ≤ 200 个元素）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await openLibrary(page)
  await selectDifficulty(page, { set: RESULTS_TITLE, version: RESULTS_VERSION })
  await page.waitForTimeout(800)
  const readings: unknown[] = []
  for (const phase of ['cold', 'warm']) {
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await difficultyRow(page, RESULTS_VERSION).getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await playSliderRound(page, 'tickMiss')
    await expect(page.getByTestId('results')).toBeVisible()
    await page.waitForTimeout(1500)
    await armReveal(page)
    const events = await traced(browser, page, `results-${phase}`, async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
      await page.waitForTimeout(600)
    })
    const r = await readReveal(page, events)
    readings.push({ phase, ...r })
    expect(r.revealElements, `${phase}：露面那一帧样式重算的元素数（整树约 500）`).toBeLessThanOrEqual(200)
    expect(await page.getByTestId('search-input').inputValue(), '游玩里按的键没有落进选歌页的搜索框').toBe('')
    await page.waitForTimeout(800)
  }
  test.info().annotations.push({ type: '177-results-reveal', description: JSON.stringify(readings) })
  expect(errors).toEqual([])
})
