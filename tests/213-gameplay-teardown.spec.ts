// 213：暂停菜单「退出」回选歌页，游玩屏的卸载不压在露面后的帧上。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：`Player.cs:1198` 的注释写明子组件的销毁是异步的（`disposal of child components is asynchronous`），
// 屏幕栈只把 Player 摘掉，销毁在后台线程做，不占 UI 帧。
//
// 本仓（213）：`Gameplay.svelte` 的卸载回调里，渲染器 / 场景 / 入场层 / Pixi 应用归还这一段（远端 7–15 ms）挪进 `deferredDisposal.ts` 的队列，
// 在空闲时段一项一个任务地做；下一局取 Pixi 应用之前先把排着的做完（141 的复用与归还语义不变，`141-pixi-app-reuse.spec.ts` 守）。
//
// 读法：DPR 2、1280×720（与 204 同一套选歌页：满屏卡片、大背景图），同一个浏览器里连走三遍「开局 → 暂停 → 退出」，退出那一刻起录 trace。
// 卸载在 trace 里靠 `performance.mark` 归因（名字见 `deferredDisposal.ts` 的 `TEARDOWN_MARKS`）：
//   · 同步段：卸载回调里同步做的那一段（`ow:teardown:sync:begin` 到 `:end`）。它跑在 Svelte 动画 `onfinish` 里，而动画事件在帧开头派发，
//     所在任务里还有 rAF、样式、布局、绘制：帧里别的活不算卸载的账，所以只量这一段本身。所在的整次 JS 调用（含 Svelte 摘 DOM 与销毁各子组件，远端 3–6 ms）只记注解。
//   · 切片：每个 `ow:teardown:slice:begin` 所在的任务（空闲回调，只做卸载的一项）——任务本身不超过 16.7 ms（票面的「单个长任务」）。
// 判据（每一遍都要过；远端读数见 `close-2026-11-14/c-teardown.md`）：
//   1. 同步段 ≤ `SYNC_SPAN_MAX_MS`（改前远端 4.1–12.2 ms，改后 0.6–1.3 ms）；
//   2. 每个切片任务 ≤ 16.7 ms（改后远端最大 6.4 ms）；
//   3. 卸载的重活确实做完了：切片数 ≥ 5（渲染器、喷泉、场景、入场层、Pixi 应用；清谱面皮肤层 218 起不在队列里，退出时同步做）、且最后一个切片在退出后 4 s 内结束。
// 另一条用例守「取 Pixi 应用之前先结清排着的归还」（`acquirePixiApp` 的 flush），读法见它自己的注释。
import { test, expect, type Page, type Browser } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz, TITLE, VERSION } from './helpers/results46'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { buildPng } from './helpers/pngTools'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { GAMEPLAY_CANVAS, expectGameplayCanvasDetached, rememberGameplayCanvas } from './helpers/gameplayCanvas'

test.setTimeout(240_000)
test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })

const FRAME_MS = 16.7
/** 卸载回调自己同步做的那一段（两个标记之间）的上限（ms）。改前远端 4.1 / 4.2 / 12.2（渲染器、场景、Pixi 应用归还都在里面），改后只剩摘监听、停音频、清钩子。 */
const SYNC_SPAN_MAX_MS = 2.5
const MARK = {
  syncBegin: 'ow:teardown:sync:begin',
  syncEnd: 'ow:teardown:sync:end',
  sliceBegin: 'ow:teardown:slice:begin',
  sliceEnd: 'ow:teardown:slice:end',
}

function mainOsz(setId: number): Buffer {
  let s = 204
  const bg = buildPng(1366, 768, (x, y) => {
    s = (s * 1664525 + 1013904223) >>> 0
    const n = (s / 4294967296) * 60
    return [Math.min(255, (x / 1366) * 180 + n) | 0, Math.min(255, (y / 768) * 160 + n) | 0, Math.min(255, 90 + n) | 0, 255]
  })
  const files = unzipSync(new Uint8Array(buildOsz(setId)))
  const name = Object.keys(files).find((n) => n.endsWith('.osu'))!
  files[name] = new TextEncoder().encode(new TextDecoder().decode(files[name]).replace('[TimingPoints]', '[Events]\n0,0,"bg.png",0,0\n\n[TimingPoints]'))
  files['bg.png'] = new Uint8Array(bg)
  return Buffer.from(zipSync(files))
}

function fillerOsz(i: number) {
  const n = String(i + 1).padStart(2, '0')
  const osu = buildMenuTestOsu({ setId: 921300 + i, title: `213 Filler ${n}`, version: `F213-${n}`, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
  return { name: `213-${i}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(20)) }
}

async function setup(page: Page): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: '213-main.osz', mimeType: 'application/octet-stream', buffer: mainOsz(921399) }, ...Array.from({ length: 11 }, (_, i) => fillerOsz(i))])
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(3)
  await selectDifficulty(page, { set: TITLE, version: VERSION })
  await expect(difficultyRow(page, VERSION).getByTestId('start-difficulty')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
}

interface Ev {
  name: string
  ph: string
  ts: number
  dur?: number
  pid: number
  tid: number
}

const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'v8']

async function traced(browser: Browser, page: Page, name: string, body: () => Promise<void>): Promise<Ev[]> {
  const dir = test.info().outputPath('trace')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.json`)
  await browser.startTracing(page, { path: file, categories: CATEGORIES })
  await body()
  await browser.stopTracing()
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { traceEvents?: Ev[] } | Ev[]
  if (process.env.OW_ARTIFACT_DIR) fs.copyFileSync(file, path.join(process.env.OW_ARTIFACT_DIR, `213-${name}.json`))
  fs.rmSync(file, { force: true })
  return Array.isArray(j) ? j : (j.traceEvents ?? [])
}

const ms = (us: number): number => Math.round(us / 100) / 10

interface Reading {
  /** 同步段所在的那次最外层 JS 调用（ms，只记注解）；没找到为 -1。 */
  syncCallMs: number
  /** 同步段本身（两个标记之间，ms）。 */
  syncSpanMs: number
  /** 退出点击到同步段开始、露面到同步段开始（ms）。 */
  syncAtMs: number
  syncAfterRevealMs: number
  /** 每个切片所在任务的时长（ms）。 */
  sliceTaskMs: number[]
  /** 最后一个切片结束距退出点击（ms）。 */
  lastSliceEndMs: number
}

function read(events: readonly Ev[]): Reading {
  const click = events.find((e) => e.name === 'ow:test:click')
  const reveal = events.find((e) => e.name === 'ow:test:reveal')
  if (!click || !reveal) throw new Error('trace 里没有点击 / 露面标记')
  const main = events.filter((e) => e.pid === click.pid && e.tid === click.tid && e.ph === 'X')
  const taskOf = (ts: number): Ev | undefined => main.find((e) => e.name === 'RunTask' && e.ts <= ts && ts <= e.ts + (e.dur ?? 0))
  const outerCallOf = (ts: number): Ev | undefined =>
    main
      .filter((e) => (e.name === 'FunctionCall' || e.name === 'v8.callFunction') && e.ts <= ts && ts <= e.ts + (e.dur ?? 0))
      .sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0))[0]
  const marks = (name: string): Ev[] => events.filter((e) => e.name === name && e.pid === click.pid).sort((a, b) => a.ts - b.ts)
  const syncBegin = marks(MARK.syncBegin)
  const syncEnd = marks(MARK.syncEnd)
  expect(syncBegin.length, '游玩屏卸载一次（同步段起点标记）').toBe(1)
  expect(syncEnd.length, '同步段终点标记').toBe(1)
  const call = outerCallOf(syncBegin[0]!.ts)
  const sliceBegin = marks(MARK.sliceBegin)
  const sliceEnd = marks(MARK.sliceEnd)
  return {
    syncCallMs: call ? ms(call.dur ?? 0) : -1,
    syncSpanMs: ms(syncEnd[0]!.ts - syncBegin[0]!.ts),
    syncAtMs: ms(syncBegin[0]!.ts - click.ts),
    syncAfterRevealMs: ms(syncBegin[0]!.ts - reveal.ts),
    sliceTaskMs: sliceBegin.map((b) => ms(taskOf(b.ts)?.dur ?? 0)),
    lastSliceEndMs: sliceEnd.length === 0 ? -1 : ms(sliceEnd[sliceEnd.length - 1]!.ts - click.ts),
  }
}

// 归还排在空闲时段之后，下一局取 Pixi 应用之前必须先把它做完（`PixiApp.ts` 的 `acquirePixiApp` 先 `flush`）：
// 否则池里的应用还算「借着」，下一局会另建一个不入池的（141 的复用被悄悄打破，每局重付 188 ms 的 `app.init`）。
// 让空闲回调永远不触发，上一局的重活就一直排着，只有 `acquirePixiApp` 的 flush 能把它们做完：退出后立刻再开一局，Pixi 应用仍整页只初始化一次、是同一块 canvas。
test('退出后立刻再开一局，上一局的归还还排着：取 Pixi 应用之前先结清，应用仍是同一个（141 的复用不被打破）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const w = window as unknown as { __inits213: number; __canvas213?: HTMLCanvasElement }
    w.__inits213 = 0
    ;(globalThis as unknown as { __PIXI_APP_INIT__?: (app: unknown) => void }).__PIXI_APP_INIT__ = (): void => {
      w.__inits213++
    }
    // 空闲回调永远不触发：队列只能被 flush 清空。
    window.requestIdleCallback = (): number => 0
    window.cancelIdleCallback = (): void => {}
  })
  await setup(page)
  const probe = (): Promise<{ inits: number; same: boolean; canvases: number }> =>
    page.evaluate((sel) => {
      const w = window as unknown as { __inits213: number; __canvas213?: HTMLCanvasElement }
      const canvas = document.querySelector<HTMLCanvasElement>(sel)
      if (canvas && !w.__canvas213) w.__canvas213 = canvas
      return { inits: w.__inits213, same: canvas !== null && canvas === w.__canvas213, canvases: document.querySelectorAll(sel).length }
    }, GAMEPLAY_CANVAS)
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await waitForGameplayPlaying(page)
    const during = await probe()
    expect(during.inits, `第 ${round + 1} 局：Pixi 应用整页只初始化一次`).toBe(1)
    expect(during.same, `第 ${round + 1} 局：用的是第一局那一块 canvas`).toBe(true)
    expect(during.canvases, `第 ${round + 1} 局：游玩中 canvas 恒为 1 个`).toBe(1)
    await rememberGameplayCanvas(page)
    await page.waitForTimeout(800)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
    // 卸载同步做的那一步：canvas 已移出 DOM（归还本身还排着）。
    await expectGameplayCanvasDetached(page)
  }
  expect(errors).toEqual([])
})

test('暂停菜单「退出」回选歌页：游玩屏卸载的重活不压在退出后的帧里（DPR 2）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await setup(page)
  const readings: Reading[] = []
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await waitForGameplayPlaying(page)
    await page.waitForTimeout(4000)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.waitForTimeout(1500)
    const events = await traced(browser, page, `round${round}`, async () => {
      await page.evaluate(() => {
        const ss = document.querySelector<HTMLElement>('[data-testid="song-select"]')!
        const mo = new MutationObserver(() => {
          if (!ss.classList.contains('is-exiting')) {
            performance.mark('ow:test:reveal')
            mo.disconnect()
          }
        })
        mo.observe(ss, { attributes: true, attributeFilter: ['class'] })
        performance.mark('ow:test:click')
      })
      await page.getByTestId('pause-quit').click()
      await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
      await page.waitForTimeout(4000)
    })
    readings.push(read(events))
    await page.waitForTimeout(600)
  }
  test.info().annotations.push({ type: '213-readings', description: JSON.stringify(readings) })
  for (const [i, r] of readings.entries()) {
    const label = `第 ${i + 1} 遍 ${JSON.stringify(r)}`
    expect(r.syncSpanMs, `${label}：卸载回调里同步做的那段不超过 ${SYNC_SPAN_MAX_MS} ms`).toBeLessThanOrEqual(SYNC_SPAN_MAX_MS)
    expect(r.sliceTaskMs.length, `${label}：卸载的重活做完了（切片数）`).toBeGreaterThanOrEqual(5)
    expect(Math.max(...r.sliceTaskMs), `${label}：每个切片任务不超过一帧`).toBeLessThanOrEqual(FRAME_MS)
    expect(r.lastSliceEndMs, `${label}：最后一个切片在退出后 4 s 内结束`).toBeLessThan(4000)
  }
  expect(errors).toEqual([])
})
