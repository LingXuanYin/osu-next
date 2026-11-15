// 40：游玩内实时排行榜（E2E）。真实入口：选歌页 → 开始 / 本地成绩 → 回放 / 结算页「重试」；历史成绩是播种进成绩库的（形状同 `src/scores/scoreStore.ts`）。
//
// 运行：node tools/local/e2e.mjs 40 42129 --gpu --global-timeout <毫秒> tests/40-gameplay-leaderboard.spec.ts
//
// 覆盖票面四条验收：
//   1. 游玩中显示本机历史成绩排名，随当前分数实时更新（含看回放；名次每 1000 ms 重排一次，分数读数是活的）；
//   2. 可通过设置关闭（设置页的开关、游玩里的 Tab）；
//   3. 无历史成绩时只有本局一行（官方没有专门的空态）；
//   4. 官方出处表在 `src/screens/leaderboard/GameplayLeaderboard.svelte` 头注释。
// 另覆盖：折叠 / 展开（游玩中折叠，按住 Ctrl、暂停、回放时展开）、几何（位置 (36,115)、尺寸、行距、面板宽）、打完一局点「重试」时刚存下的成绩已在榜上。
// 几何的期望值是官方常量乘一个官方单位的屏幕像素（HUD 参考画布 1024 × 768 取短边）手算出来的，不 import 被测模块里的常量。
//
// 拔线照 CLAUDE.md「计划与流程」由先红后绿满足，不另建变异副本，见文件末尾。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, seekToTrackTime, waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, pressFrames, type FrameAction, type WatchFixture } from './helpers/watch27'
import { reloadAndSelectFirst } from './helpers/loader16b'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const DAY_MS = 24 * 60 * 60 * 1000

interface SeedScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  playedAt: number
  /** 回放帧；不给就是空回放（排行榜只读记录，不读回放）。 */
  frames?: FrameAction[]
}

/** 导入后把成绩写进 IndexedDB。md5、标题、模式从库元数据读，与产品落库时用的是同一批字段。 */
async function seedScores(page: Page, scores: SeedScore[]): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, scores }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      for (const { frames, ...score } of scores) {
        const record = { beatmapMd5: meta.beatmapMd5, mode: meta.mode, title: meta.title, artist: meta.artist, version: meta.version, rank: 3, mods: [] as string[], ...score }
        await put(recordsDb, 'records', record.id, record)
        await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: [], frames: frames ?? [] })
      }
      recordsDb.close()
      replaysDb.close()
    },
    { meta, scores },
  )
}

/** 导入夹具、播种成绩、重载选歌页并选中、点「开始」，等游玩真的开始。 */
async function startLive(page: Page, fixture: WatchFixture, seeds: SeedScore[]): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, fixture)
  if (seeds.length > 0) await seedScores(page, seeds)
  await reloadAndSelectFirst(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

interface RowRead {
  id: string
  tracked: boolean
  position: number
  role: string
  extended: boolean
  top: number
  panelWidth: number
  name: string
  score: string
  accuracy: string
  combo: string
  bodyOpacity: number
}

/** 所有行，按屏幕上从上到下排好。 */
async function readRows(page: Page): Promise<RowRead[]> {
  return page.evaluate(() => {
    const text = (el: Element, id: string): string => el.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
    return [...document.querySelectorAll<HTMLElement>('[data-testid="gameplay-leaderboard-row"]')]
      .map((el) => ({
        id: el.dataset.rowId ?? '',
        tracked: el.dataset.tracked === 'true',
        position: Number(el.dataset.position),
        role: el.dataset.role ?? '',
        extended: el.dataset.extended === 'true',
        top: el.getBoundingClientRect().top,
        panelWidth: (el.querySelector('.gl-panel') as HTMLElement).offsetWidth,
        name: text(el, 'gameplay-leaderboard-name'),
        score: text(el, 'gameplay-leaderboard-score'),
        accuracy: text(el, 'gameplay-leaderboard-accuracy'),
        combo: text(el, 'gameplay-leaderboard-combo'),
        bodyOpacity: Number(getComputedStyle(el.querySelector('.gl-body') as Element).opacity),
      }))
      .sort((a, b) => a.top - b.top)
  })
}

/** 一个官方单位的屏幕像素：HUD 参考画布 1024 × 768 取短边。 */
async function hudUnit(page: Page): Promise<number> {
  return page.evaluate(() => Math.min(window.innerWidth / 1024, window.innerHeight / 768))
}

/** 展开 / 折叠的过渡（500 ms）走完之后再读几何。 */
async function expectExpanded(page: Page, expanded: boolean): Promise<void> {
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-expanded', String(expanded))
}

/** 列表的显隐：行都是绝对定位，`flow` 本身没有盒子，Playwright 的 `toBeVisible` 读不出来，直接读计算样式。 */
async function expectFlowVisibility(page: Page, visibility: 'visible' | 'hidden'): Promise<void> {
  const flow = page.getByTestId('gameplay-leaderboard-flow')
  await expect
    .poll(() => flow.evaluate((el) => `${getComputedStyle(el).visibility} ${getComputedStyle(el).opacity}`), { timeout: 5000 })
    .toBe(visibility === 'visible' ? 'visible 1' : 'hidden 0')
}

// 57：首个物件 20000 ⇒ 开场时刻 18000，之前是 break（排行榜展开）；「游玩中折叠」要先 seek 进 18000 之后。物件每 2 s 一个铺到 42000（一直是 playing，不会在读数中途打完变回 break）。
const FIXTURE_LIVE: WatchFixture = { mode: 'osu', setId: 940001, label: '40 live', objectTimes: evenTimes(20_000, 2_000, 12), audioMs: 60_000 }

const HISTORY: SeedScore[] = [
  { id: 'hist-b', totalScore: 700_000, accuracy: 0.5, highestCombo: 80, playedAt: Date.now() - 2 * DAY_MS },
  { id: 'hist-a', totalScore: 900_000, accuracy: 0.75, highestCombo: 120, playedAt: Date.now() - 3 * DAY_MS },
  { id: 'hist-c', totalScore: 500_000, accuracy: 0.25, highestCombo: 40, playedAt: Date.now() - 4 * DAY_MS },
]

test('历史成绩按总分排好，本局排在最后；几何照官方；游玩中折叠，按住 Ctrl / 暂停时展开', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive(page, FIXTURE_LIVE, HISTORY)

  const board = page.getByTestId('gameplay-leaderboard')
  await expect(board).toBeVisible()
  await expect(board).toHaveAttribute('data-row-count', '4')
  // 57：开场时刻（20000 − 2000）之前是 break，排行榜展开（`DrawableGameplayLeaderboard.cs:119`）；走进判定区间（下面 seek 到 19000）才折叠。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await expectExpanded(page, true)
  const rows = await readRows(page)
  expect(rows.map((r) => r.id)).toEqual(['hist-a', 'hist-b', 'hist-c', 'tracked'])
  expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4])
  expect(rows.map((r) => r.score)).toEqual(['900,000', '700,000', '500,000', '0'])
  expect(rows.map((r) => r.accuracy)).toEqual(['75.00%', '50.00%', '25.00%', '100.00%'])
  expect(rows.map((r) => r.combo)).toEqual(['120x', '80x', '40x', '0x'])
  expect(rows.map((r) => r.name)).toEqual(['3 天前', '2 天前', '4 天前', '你'])
  // 角色与加宽：第 1 名取第一名的颜色并加宽；本局（第 4 名）取本局的颜色并加宽；其余默认、不加宽。
  expect(rows.map((r) => r.role)).toEqual(['first', 'default', 'default', 'tracked'])
  expect(rows.map((r) => r.extended)).toEqual([true, false, false, true])

  // 几何：整块在 (36, 115)、277.6 × 300；行距 38 + 2.5；游玩中折叠，面板宽 = 左层 + 19（加宽 77 + 19 = 96，不加宽 57 + 19 = 76）。
  const u = await hudUnit(page)
  const box = (await board.boundingBox())!
  expect(box.x).toBeCloseTo(36 * u, 0)
  expect(box.y).toBeCloseTo(115 * u, 0)
  expect(box.width).toBeCloseTo(277.6 * u, 0)
  expect(box.height).toBeCloseTo(300 * u, 0)
  rows.forEach((row, i) => expect(row.top).toBeCloseTo(115 * u + i * 40.5 * u, 0))
  // `offsetWidth` 取整，容差 1 px。
  const widthsMatch = (actual: number[], expectedUnits: number[]): boolean => actual.every((w, i) => Math.abs(w - expectedUnits[i]! * u) <= 1)
  // 开场之前（break）是展开的：面板宽 = 左层 + 文字层（258.6 / 238.6）。
  await expect.poll(async () => widthsMatch((await readRows(page)).map((r) => r.panelWidth), [258.6, 238.6, 238.6, 258.6]), { timeout: 4000 }).toBe(true)

  // 走进判定区间：折叠（500 ms 的过渡走完之后再读）。
  await seekToTrackTime(page, 19_000)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
  await expectExpanded(page, false)
  await expect.poll(async () => widthsMatch((await readRows(page)).map((r) => r.panelWidth), [96, 76, 76, 96]), { timeout: 4000, message: '折叠时的面板宽' }).toBe(true)
  await expect.poll(async () => (await readRows(page)).every((r) => r.bodyOpacity === 0), { timeout: 4000, message: '折叠时文字淡出' }).toBe(true)

  // 按住 Ctrl（`HoldForHUD`）：展开；松开：折叠。
  await page.keyboard.down('Control')
  await expectExpanded(page, true)
  await expect.poll(async () => widthsMatch((await readRows(page)).map((r) => r.panelWidth), [258.6, 238.6, 238.6, 258.6]), { timeout: 4000 }).toBe(true)
  expect((await readRows(page)).every((r) => r.bodyOpacity > 0.99)).toBe(true)
  await page.keyboard.up('Control')
  await expectExpanded(page, false)

  // 暂停（不在 Playing 态）：展开。暂停菜单露出时 Tab 不切换排行榜。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expectExpanded(page, true)
  await page.keyboard.press('Tab')
  await expect(board).toHaveAttribute('data-visible', 'true')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('Tab 切换排行榜：关掉后不可见，再按一次回来', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive(page, FIXTURE_LIVE, HISTORY)

  const board = page.getByTestId('gameplay-leaderboard')
  await expect(board).toHaveAttribute('data-visible', 'true')
  await expectFlowVisibility(page, 'visible')

  await page.keyboard.press('Tab')
  await expect(board).toHaveAttribute('data-visible', 'false')
  await expectFlowVisibility(page, 'hidden') // 100 ms 的淡出之后 visibility: hidden，不是只调透明度

  await page.keyboard.press('Tab')
  await expect(board).toHaveAttribute('data-visible', 'true')
  await expectFlowVisibility(page, 'visible')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('设置页「始终显示游玩排行榜」：默认开；关掉之后游玩里不显示', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const toggle = page.getByTestId('settings-gameplay-leaderboard-toggle')
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  await importWatchFixture(page, FIXTURE_LIVE)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-visible', 'false')
  await expectFlowVisibility(page, 'hidden')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('没有历史成绩：只有本局一行，名次 1', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive(page, FIXTURE_LIVE, [])

  await expect(page.getByTestId('gameplay-leaderboard')).toBeVisible()
  const rows = await readRows(page)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ id: 'tracked', tracked: true, position: 1, role: 'first', extended: true, score: '0', name: '你' })

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// 19 条历史成绩，从 50k 到 950k（每 50k 一条）；其中 500k 那条带回放，进「看回放」。
const CLIMB_TIMES = evenTimes(1000, 600, 12)
const CLIMB_FIXTURE: WatchFixture = { mode: 'osu', setId: 940002, label: '40 climb', objectTimes: CLIMB_TIMES, audioMs: 14_000 }
const CLIMB_HISTORY: SeedScore[] = Array.from({ length: 19 }, (_, i) => {
  const totalScore = 50_000 * (i + 1)
  return { id: `h${totalScore}`, totalScore, accuracy: 0.9, highestCombo: 10 + i, playedAt: Date.now() - (i + 1) * DAY_MS, frames: totalScore === 500_000 ? pressFrames('osu', CLIMB_TIMES) : [] }
})

test('看回放：排行榜照样显示、展开；本局分数读数随回放实时变，名次每 1000 ms 才重排一次；本局那一行始终在列表视口里', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, CLIMB_FIXTURE)
  await seedScores(page, CLIMB_HISTORY)
  await reloadAndSelectFirst(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(19, { timeout: 20_000 })
  await page.locator('[data-testid="score-row"][data-score-id="h500000"]').click()
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)

  const board = page.getByTestId('gameplay-leaderboard')
  await expect(board).toBeVisible()
  await expectExpanded(page, true) // 看回放恒为 NotPlaying：展开
  await expect(board).toHaveAttribute('data-row-count', '20') // 19 条历史（含这条回放自己）+ 本局

  const samples = await page.evaluate(async (maxMs) => {
    const out: { t: number; position: number; score: string; inView: boolean; top: number; bottom: number }[] = []
    const t0 = performance.now()
    while (performance.now() - t0 < maxMs) {
      const row = document.querySelector<HTMLElement>('[data-testid="gameplay-leaderboard-row"][data-tracked="true"]')
      if (!row) break
      const rect = row.getBoundingClientRect()
      const boardRect = document.querySelector('[data-testid="gameplay-leaderboard"]')!.getBoundingClientRect()
      out.push({
        t: performance.now() - t0,
        position: Number(row.dataset.position),
        score: row.querySelector('[data-testid="gameplay-leaderboard-score"]')?.textContent ?? '',
        inView: rect.top >= boardRect.top - 1 && rect.bottom <= boardRect.bottom + 1,
        top: Math.round(rect.top - boardRect.top),
        bottom: Math.round(rect.bottom - boardRect.top),
      })
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return out
  }, 12_000)

  expect(samples.length, '回放放了足够久，采到了足够多的样子').toBeGreaterThan(50)
  expect(samples[0]!.position, '开局本局 0 分，排在 19 条历史成绩之后').toBe(20)
  expect(Math.min(...samples.map((s) => s.position)), '分数涨上去之后名次往前走').toBeLessThanOrEqual(12)
  // 列表放不下（20 行 > 300 高）：本局那一行靠滚动保持在视口里，名次变了也是。
  const inViewAfterFirstSettle = samples.filter((s) => s.t > 1500)
  expect(inViewAfterFirstSettle.length).toBeGreaterThan(20)
  const outOfView = inViewAfterFirstSettle.filter((s) => !s.inView).map((s) => `t=${s.t.toFixed(0)} 名次${s.position} 行顶${s.top} 行底${s.bottom}`)
  expect(outOfView, '本局那一行始终落在 300 高的视口内（列出落到视口外的采样）').toEqual([])

  // 名次变化的时刻只出现在整秒的节拍上：相邻两次变化相隔约 k × 1000 ms（采样 40 ms、定时 100 ms、帧间隔 ≥ 31 ms，留 ±250 ms）。
  const changeTimes: number[] = []
  const scoreChangesBetween: number[] = []
  let lastChangeIndex = 0
  samples.forEach((s, i) => {
    if (i === 0 || s.position === samples[i - 1]!.position) return
    changeTimes.push(s.t)
    scoreChangesBetween.push(samples.slice(lastChangeIndex + 1, i + 1).filter((x, j, arr) => x.score !== (j === 0 ? samples[lastChangeIndex]!.score : arr[j - 1]!.score)).length)
    lastChangeIndex = i
  })
  expect(changeTimes.length, '名次至少变了两次，才能量节拍').toBeGreaterThanOrEqual(2)
  for (let i = 1; i < changeTimes.length; i++) {
    const gap = changeTimes[i]! - changeTimes[i - 1]!
    const offBeat = Math.abs(((gap + 500) % 1000) - 500)
    expect(gap, `第 ${i} 次名次变化与上一次相隔 ${gap.toFixed(0)} ms，不足一秒`).toBeGreaterThan(750)
    expect(offBeat, `第 ${i} 次名次变化与上一次相隔 ${gap.toFixed(0)} ms，不在整秒的节拍上`).toBeLessThan(250)
  }
  // 分数读数是活的：两次名次变化之间，分数读数也在变（不是跟名次一起每秒才变一次）。
  expect(
    scoreChangesBetween.some((n) => n >= 1),
    `分数读数在名次两次变化之间也要变（每次变化之间的读数变化次数：${scoreChangesBetween.join(',')}）`,
  ).toBe(true)

  // 回放放完进结算页；这一局的最终成绩与 ruleset 给的一致由 27 号票的用例负责，这里只确认走完没出错。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// ---- 实况打一局，结算页「重试」：刚存下的成绩已经在榜上 ----

const LIVE_CIRCLES = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

function liveOsz(setId: number): Buffer {
  const objects = LIVE_CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:40 retry
TitleUnicode:40 retry
Artist:40-agent
ArtistUnicode:40-agent
Creator:40-agent
Version:Retry
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'song.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

test('实况打完一局点「重试」：刚存下的成绩已在榜上，本局排在它后面；第一局开局时榜上只有本局', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'retry.osz', mimeType: 'application/octet-stream', buffer: liveOsz(940003) })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await page.getByTestId('start-difficulty').first().waitFor({ state: 'visible' })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await waitForGameplayPlaying(page)

  // 第一局：没有历史成绩。
  expect((await readRows(page)).map((r) => r.id)).toEqual(['tracked'])

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = LIVE_CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: odToHitWindows(0).great - 15 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
  const firstScoreText = (await page.getByTestId('results-score').textContent())!.trim()
  expect(Number(firstScoreText.replace(/,/g, ''))).toBeGreaterThan(100_000)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('results-retry').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)

  await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-row-count', '2', { timeout: 10_000 })
  const rows = await readRows(page)
  expect(rows.map((r) => r.tracked)).toEqual([false, true])
  expect(rows.map((r) => r.position)).toEqual([1, 2])
  expect(rows[0]!.score).toBe(firstScoreText)
  expect(rows[0]!.name).toBe('刚刚')
  expect(rows[1]!.score).toBe('0')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

// 拔线（先红后绿，不另建变异副本）：
//   · 单测接缝上的先红在 `src/screens/leaderboard/*.test.mts`、`src/scores/gameplayLeaderboardHistory.test.mts`、`src/settings/settingsSearch.test.mts`（模块 / 条目不存在时红，写完转绿）。
//   · 本文件只有端到端才能证明的接线：`App.svelte` 开局读历史并交给 `Gameplay`（没有它，「历史成绩按总分排好」与「重试」两条用例读不到历史行）、
//     `Gameplay.svelte` 挂载组件与 Tab / Ctrl 接线（没有它，所有用例读不到 `gameplay-leaderboard`）、设置页开关。这些接线是在组件与单测都绿之后才接上的，
//     所以接线之前本文件整体是红的（`gameplay-leaderboard` 元素不存在）；返回报告里写明「未取得先红」的具体项。
