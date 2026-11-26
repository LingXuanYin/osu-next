// 27-3：观看控制面（E2E）。真实入口：选歌页 → 本地成绩 → 观看；回放是播种的（`tests/helpers/watch27.ts`）。
//
// 运行：node tools/local/e2e.mjs 27 42107 --gpu --global-timeout <毫秒> tests/27-3-watch-controls.spec.ts
//
// 覆盖票面四条验收与 27-3 第一阶段报告 3.4 的测试计划（追帧预算另见 `tests/27-3-seek-budget.spec.ts`）：
//   1. 拖进度条：画面时刻与成绩状态等于同一时刻经 `__owRequestSeek` 得到的读数；拖动中就在 seek。
//   2. ±10 / ±1 / 逐帧按钮各点一次；按住 +1 秒，连发间隔照官方（270、243、218.7、196.8 ms…）。
//   3. 逐帧（四个模式各一例）：一步不超过 1000/60 × mod 速率；前进一帧再后退一帧回到原处。
//   4. 倍速 0.50x、2.00x：判定结果与偏移和 1.00x 完全相同，`HitEvent.gameplayRate` 仍是 mod 速率。
//   5. 连续快速拖动：没有页面错误，播放照常。
//   6. 故事 270：用进度条拖过失败时刻、拖回之前、再拖过去，指示器随之出现、撤掉、再出现。
//   7. 键位：Space / 中键暂停不弹菜单、按住 Space 反复切换；Shift 快进只算一次、松开恢复；←/→ 与按住连跳；Ctrl+H；Esc 直接离开。
//   8. 实况：没有进度条、横幅；回放键不生效。
//   9. 设置页「显示回放设置浮层」（`HUDSettings.cs:30-36`）：在游玩 > HUD 里、HUD 可见性与按键计数器之间；关掉后观看时浮层不出现，
//      Ctrl+H 切的是同一个设置。
//
// 追帧摊到每帧（27-3d）另见 `tests/27-3d-catch-up.spec.ts`。
//
// 拔线照 CLAUDE.md「计划与流程」由先红后绿满足，不另建变异副本，见文件末尾。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import {
  dispatchRepeatKeydown,
  evenTimes,
  expandWatchPanel,
  importWatchFixture,
  openWatch,
  playState,
  pressFrames,
  progressPointFor,
  readScore,
  readTrackTime,
  readWatchProbe,
  requestSeekHook,
  seedWatchReplay,
  setRateSlider,
  waitCaughtUp,
  type WatchFixture,
  type WatchMode,
} from './helpers/watch27'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 60 个物件，1000 ms 起每 200 ms 一个：首 1000、末 12800。 */
const LONG_TIMES = evenTimes(1000, 200, 60)
const LONG_FIRST = LONG_TIMES[0]!
const LONG_LAST = LONG_TIMES[LONG_TIMES.length - 1]!

function longFixture(mode: WatchMode, setId: number, label: string): WatchFixture {
  return { mode, setId, label, objectTimes: LONG_TIMES, audioMs: 16000 }
}

test('进度条：拖到哪里，时刻与成绩状态就与同一时刻经 __owRequestSeek 得到的完全相同；拖动中就在 seek', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273001, 'drag'), pressFrames('osu', LONG_TIMES))
  await expect(page.getByTestId('watch-progress')).toHaveAttribute('data-interactive', 'true')

  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')

  const from = await progressPointFor(page, 2000, LONG_FIRST, LONG_LAST)
  const mid = await progressPointFor(page, 6000, LONG_FIRST, LONG_LAST)
  const to = await progressPointFor(page, 9000, LONG_FIRST, LONG_LAST)
  const box = (await page.getByTestId('watch-progress').boundingBox())!
  const msPerPx = (LONG_LAST - LONG_FIRST) / box.width
  const timeAt = (x: number): number => LONG_FIRST + ((x - box.x) / box.width) * (LONG_LAST - LONG_FIRST)

  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(mid.x, mid.y, { steps: 6 })
  // 还没松开：拖动中已经 seek 到指针下的时刻（`SongProgressBar.cs:47-64`）。
  await expect.poll(async () => Math.abs((await readTrackTime(page)) - timeAt(mid.x))).toBeLessThanOrEqual(msPerPx)
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await readTrackTime(page)) - timeAt(to.x))).toBeLessThanOrEqual(msPerPx)
  // 27-3d：挂着回放前跳之后 playfield 按帧追（每帧至多 10 ms），追上再读成绩。
  await waitCaughtUp(page)

  const draggedTime = await readTrackTime(page)
  const dragged = await readScore(page)
  expect(await playState(page)).toBe('replayPaused')
  expect(dragged.judgedCount).toBeGreaterThan(0)

  await requestSeekHook(page, 0)
  await requestSeekHook(page, draggedTime)
  const viaHook = await readScore(page)
  expect(await readTrackTime(page)).toBe(draggedTime)
  // 血量是逐步累加的浮点数：拖动途中追帧的步子从拖动经过的位置起算，与钩子从 0 起算的步子切法不同，末几位可以不同
  // （`gameplaySeek.catchUp.test.mts` 量到 4e-15）。其余字段逐位相同。
  expect({ ...viaHook, health: 0 }).toEqual({ ...dragged, health: 0 })
  expect(viaHook.health).toBeCloseTo(dragged.health, 9)
  test.info().annotations.push({ type: 'reading', description: `拖到 ${draggedTime.toFixed(1)} ms：${JSON.stringify(dragged)}` })
  expect(errors).toEqual([])
})

test('±10 / ±1 / 逐帧按钮各点一次；暂停钮切换图标；按住「前进 1 秒」的连发间隔照官方', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273002, 'buttons'), pressFrames('osu', LONG_TIMES))

  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await requestSeekHook(page, 0)
  await expect.poll(() => readTrackTime(page)).toBe(0)

  await expandWatchPanel(page)
  const click = async (testid: string): Promise<number> => {
    await page.getByTestId(testid).click()
    return readTrackTime(page)
  }
  expect(await click('watch-seek-forward-10')).toBe(10000)
  expect(await click('watch-seek-forward-1')).toBe(11000)
  expect(await click('watch-seek-back-1')).toBe(10000)
  expect(await click('watch-seek-back-10')).toBe(0)
  const stepped = await click('watch-step-forward')
  expect(stepped).toBeGreaterThan(0)
  expect(stepped).toBeLessThanOrEqual(1000 / 60 + 1e-9)
  expect(await click('watch-step-back')).toBeLessThan(stepped)
  expect(await playState(page)).toBe('replayPaused')

  // 暂停钮：普通按钮（不连发），图标随状态换（`PlaybackSettings.cs:163-176`）。
  const pauseButton = page.getByTestId('watch-toggle-pause')
  await expect(pauseButton.locator('svg')).toHaveAttribute('data-icon', 'play-circle')
  await pauseButton.click()
  await expect.poll(() => playState(page)).toBe('playing')
  await expect(pauseButton.locator('svg')).toHaveAttribute('data-icon', 'pause-circle')
  await pauseButton.click()
  await expect.poll(() => playState(page)).toBe('replayPaused')

  // 按住「前进 1 秒」1000 ms：按下即点一次，之后间隔 300 × 0.9ⁿ（下限 80），只在悬停时点（`RepeatingButtonBehaviour.cs:65-93`）。
  await requestSeekHook(page, 0)
  await expect.poll(() => readTrackTime(page)).toBe(0)
  const before = (await readWatchProbe(page)).commands.length
  await page.getByTestId('watch-seek-forward-1').hover()
  await page.mouse.down()
  await page.waitForTimeout(1000)
  await page.mouse.up()
  const clicks = (await readWatchProbe(page)).commands.slice(before).filter((c) => c.command === 'seekBy:1')
  const intervals = clicks.slice(1).map((c, i) => c.atMs - clicks[i]!.atMs)
  test.info().annotations.push({ type: 'reading', description: `按住 1000 ms：${clicks.length} 次点击，间隔 ${intervals.map((v) => v.toFixed(1)).join(', ')} ms` })
  const expected = [270, 243, 218.7, 196.83]
  expect(clicks.length).toBeGreaterThanOrEqual(5)
  for (let i = 0; i < expected.length; i++) expect(Math.abs(intervals[i]! - expected[i]!)).toBeLessThanOrEqual(15)
  expect(await readTrackTime(page)).toBe(Math.min(clicks.length * 1000, LONG_LAST))
  // 松开之后不再点。
  await page.waitForTimeout(400)
  expect((await readWatchProbe(page)).commands.slice(before).filter((c) => c.command === 'seekBy:1').length).toBe(clicks.length)
  expect(errors).toEqual([])
})

/** 逐帧夹具：20 个物件；回放只在 1000 与 3000 ms 各按一次。原始帧在 1500–3000 之间是空的，合成的时刻表照官方录制节奏每 1000/60 × 速率一帧。 */
const STEP_TIMES = evenTimes(1000, 200, 20)
const STEP_CASES: ReadonlyArray<{ mode: WatchMode; mods: readonly string[]; rate: number; setId: number }> = [
  { mode: 'osu', mods: ['DT'], rate: 1.5, setId: 273011 },
  { mode: 'taiko', mods: [], rate: 1, setId: 273012 },
  { mode: 'catch', mods: [], rate: 1, setId: 273013 },
  { mode: 'mania', mods: [], rate: 1, setId: 273014 },
]

for (const c of STEP_CASES) {
  test(`逐帧（${c.mode}${c.mods.length ? ' + ' + c.mods.join('') : ''}）：一步不超过 1000/60 × ${c.rate}，前进一帧再后退一帧回到原处，逐帧会停钟`, async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await openWatch(page, { mode: c.mode, setId: c.setId, label: `step-${c.mode}`, objectTimes: STEP_TIMES, audioMs: 8000 }, pressFrames(c.mode, [1000, 3000]), c.mods)
    await expect.poll(() => readTrackTime(page), { timeout: 15_000 }).toBeGreaterThan(1500)
    const stepFrameCount = (await readWatchProbe(page)).stepFrameCount

    await page.keyboard.press('Period')
    await expect.poll(() => playState(page)).toBe('replayPaused')
    const t1 = await readTrackTime(page)
    await page.keyboard.press('Period')
    const t2 = await readTrackTime(page)
    await page.keyboard.press('Comma')
    const t3 = await readTrackTime(page)
    await page.keyboard.press('Comma')
    const t4 = await readTrackTime(page)
    test.info().annotations.push({ type: 'reading', description: `时刻表 ${stepFrameCount} 帧；t1 ${t1.toFixed(3)}、t2 ${t2.toFixed(3)}、t3 ${t3.toFixed(3)}、t4 ${t4.toFixed(3)}` })
    const spacing = (1000 / 60) * c.rate
    expect(t2 - t1).toBeGreaterThan(0)
    expect(t2 - t1).toBeLessThanOrEqual(spacing + 1e-9)
    expect(t3).toBe(t1)
    expect(t1 - t4).toBeGreaterThan(0)
    expect(t1 - t4).toBeLessThanOrEqual(spacing + 1e-9)
    expect(await playState(page)).toBe('replayPaused')
    expect(errors).toEqual([])
  })
}

/** 倍速夹具：20 个圆，回放全部按中；DT（mod 速率 1.5）。 */
const RATE_TIMES = evenTimes(1000, 200, 20)

type HitEventLite = { timeOffsetMs: number; gameplayRate: number; hasHitWindows: boolean; result: string }

async function watchToResults(page: Page, userRate: number): Promise<HitEventLite[]> {
  if (userRate !== 1) {
    await expandWatchPanel(page)
    await setRateSlider(page, userRate)
    await expect(page.getByTestId('watch-rate-text')).toHaveText(`${userRate.toFixed(2)}x`)
    const probe = await readWatchProbe(page)
    expect(probe.userRate).toBe(userRate)
    expect(probe.modRate).toBe(1.5)
    expect(probe.clockRate).toBeCloseTo(1.5 * userRate, 9)
  }
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
  return page.evaluate(() => (window as unknown as { __owLastHitEvents: HitEventLite[] }).__owLastHitEvents)
}

test('倍速 0.50x 与 2.00x：判定结果与偏移和 1.00x 完全相同，HitEvent.gameplayRate 仍是 mod 速率 1.5', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await openWatch(page, { mode: 'osu', setId: 273021, label: 'rate', objectTimes: RATE_TIMES, audioMs: 8000 }, pressFrames('osu', RATE_TIMES), ['DT'])
  const base = await watchToResults(page, 1)

  const runs: Record<string, HitEventLite[]> = {}
  for (const rate of [0.5, 2]) {
    await page.getByTestId('results-replay').click()
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)
    runs[String(rate)] = await watchToResults(page, rate)
  }

  expect(base.length).toBe(RATE_TIMES.length)
  // 前提：判定全由回放帧按中产生。被动 miss 的偏移是越过判定窗之后第一次更新的时刻，随帧节奏变（官方同样如此），不在这条比较之内。
  const MISS = 1 // `HitResult.Miss`（`src/scoring/hitResult.ts`）
  for (const e of base) expect(e.result).not.toBe(MISS)
  for (const e of base) expect(e.gameplayRate).toBe(1.5)
  for (const [rate, events] of Object.entries(runs)) {
    test.info().annotations.push({ type: 'reading', description: `${rate}x：${events.length} 个判定，结果 ${[...new Set(events.map((e) => e.result))].join('/')}` })
    expect(events.map((e) => [e.result, e.timeOffsetMs, e.gameplayRate])).toEqual(base.map((e) => [e.result, e.timeOffsetMs, e.gameplayRate]))
  }
  expect(errors).toEqual([])
})

test('连续快速拖动：没有页面错误，松开后照常播放', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273031, 'scrub'), pressFrames('osu', LONG_TIMES))
  // 音频：数拖动期间起播的短采样（打击音；主音轨每次 seek 也会重新起播，按时长排除）。没有 seek 时的静音门（26 号票），
  // 一次 10% → 90% 的前跳就会把跨过的物件的打击音成串补放，所以上限取这一跳跨过的物件数。
  await page.evaluate(() => {
    const w = window as unknown as { __owScrubShortStarts: number }
    w.__owScrubShortStarts = 0
    const original = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>) {
      if (this.buffer !== null && this.buffer.duration < 2) w.__owScrubShortStarts += 1
      return original.apply(this, args)
    }
  })
  const crossedPerSweep = LONG_TIMES.filter((t) => t > LONG_FIRST + 0.1 * (LONG_LAST - LONG_FIRST) && t < LONG_FIRST + 0.9 * (LONG_LAST - LONG_FIRST)).length
  const box = (await page.getByTestId('watch-progress').boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.1, y)
  await page.mouse.down()
  for (let i = 0; i < 12; i++) {
    await page.mouse.move(box.x + box.width * (i % 2 === 0 ? 0.9 : 0.1), y, { steps: 4 })
  }
  await page.mouse.move(box.x + box.width * 0.3, y, { steps: 4 })
  await page.mouse.up()
  const shortStarts = await page.evaluate(() => (window as unknown as { __owScrubShortStarts: number }).__owScrubShortStarts)
  test.info().annotations.push({ type: 'reading', description: `拖动期间起播的短采样 ${shortStarts} 个；一次前跳跨过 ${crossedPerSweep} 个物件` })
  expect(shortStarts).toBeLessThan(crossedPerSweep)
  expect(await playState(page)).toBe('playing')
  const t0 = await readTrackTime(page)
  await expect.poll(() => readTrackTime(page)).toBeGreaterThan(t0 + 200)
  expect(errors).toEqual([])
})

/** 27-2 的失败夹具：60 个圆、HP 5，只在 1000 ms 点中第一个，之后全部被动 miss（失败时刻约 2349.5 ms）。 */
type FailState = { visible: boolean; soundStarts: number; failTimeMs: number | null }
const readFailState = (page: Page): Promise<FailState> =>
  page.evaluate(() => (window as unknown as { __owReplayFailState: () => FailState }).__owReplayFailState())

test('故事 270：用进度条拖回失败之前，指示器撤掉；再拖过失败时刻，指示器回来、音效再响，失败时刻不变', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openWatch(page, { ...longFixture('osu', 273041, 'fail'), hp: 5 }, pressFrames('osu', [1000]))
  await expect.poll(async () => (await readFailState(page)).visible, { timeout: 30_000 }).toBe(true)
  const first = await readFailState(page)
  expect(first.failTimeMs).not.toBeNull()

  const before = await progressPointFor(page, 1500, LONG_FIRST, LONG_LAST)
  await page.mouse.click(before.x, before.y)
  await expect.poll(async () => (await readFailState(page)).visible).toBe(false)
  expect((await readFailState(page)).failTimeMs).toBeNull()

  const after = await progressPointFor(page, 5000, LONG_FIRST, LONG_LAST)
  await page.mouse.click(after.x, after.y)
  await expect.poll(async () => (await readFailState(page)).visible).toBe(true)
  const again = await readFailState(page)
  expect(again.failTimeMs).toBe(first.failTimeMs)
  await expect.poll(async () => (await readFailState(page)).soundStarts).toBe(first.soundStarts + 1)
  test.info().annotations.push({ type: 'reading', description: `T_fail ${String(first.failTimeMs)} ms；两次 soundStarts ${first.soundStarts} → ${(await readFailState(page)).soundStarts}` })
  expect(errors).toEqual([])
})

test('键位：Space 与中键暂停不弹菜单；按住 Space 反复切换；←/→ 与按住连跳；Shift 快进只算一次、松开恢复；Ctrl+H 连横幅一起隐藏', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273051, 'keys'), pressFrames('osu', LONG_TIMES))

  // Space：回放暂停，不弹暂停菜单（裁定 7）。
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('playing')

  // 中键：同一个动作。
  const stage = (await page.getByTestId('playfield-stage').boundingBox())!
  await page.mouse.move(stage.x + stage.width / 3, stage.y + stage.height / 2)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.up({ button: 'middle' })
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await page.mouse.down({ button: 'middle' })
  await page.mouse.up({ button: 'middle' })
  await expect.poll(() => playState(page)).toBe('playing')

  // 按住 Space：系统重复键照样切换（裁定 5）。按下 + 三次重复 = 四次切换，回到在走。
  await page.keyboard.down('Space')
  for (let i = 0; i < 3; i++) await dispatchRepeatKeydown(page, 'Space', ' ')
  await page.keyboard.up('Space')
  const toggles = (await readWatchProbe(page)).commands.filter((c) => c.command === 'togglePauseReplay').length
  expect(toggles).toBe(2 + 2 + 4)
  expect(await playState(page)).toBe('playing')
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)

  // 暂停着，从 0 开始量下面的跳距。
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await requestSeekHook(page, 0)
  await expect.poll(() => readTrackTime(page)).toBe(0)

  // →：+5 s × 用户倍速（`ReplayPlayer.cs:182-188`）；按住时每次重复都跳。
  await page.keyboard.press('ArrowRight')
  expect(await readTrackTime(page)).toBe(5000)
  await page.keyboard.down('ArrowLeft')
  await dispatchRepeatKeydown(page, 'ArrowLeft', 'ArrowLeft')
  await page.keyboard.up('ArrowLeft')
  expect(await readTrackTime(page)).toBe(0)
  await page.keyboard.down('ArrowRight')
  await dispatchRepeatKeydown(page, 'ArrowRight', 'ArrowRight')
  await page.keyboard.up('ArrowRight')
  expect(await readTrackTime(page)).toBe(10000)

  // Shift 快进：0.5 → 1.0；按住的重复不再翻倍；松开回 0.5（`ReplayPlayer.cs:197-202`、`:230-238`）。
  await expandWatchPanel(page)
  await setRateSlider(page, 0.5)
  expect((await readWatchProbe(page)).userRate).toBe(0.5)
  await page.keyboard.down('Shift')
  expect((await readWatchProbe(page)).userRate).toBe(1)
  await dispatchRepeatKeydown(page, 'ShiftLeft', 'Shift', { shiftKey: true })
  await dispatchRepeatKeydown(page, 'ShiftLeft', 'Shift', { shiftKey: true })
  expect((await readWatchProbe(page)).userRate).toBe(1)
  await expect(page.getByTestId('watch-rate-text')).toHaveText('1.00x')
  await page.keyboard.up('Shift')
  expect((await readWatchProbe(page)).userRate).toBe(0.5)
  // ← 的跳距乘用户倍速：0.5 × 5 s。
  await page.keyboard.press('ArrowLeft')
  expect(await readTrackTime(page)).toBe(7500)

  // Ctrl+H：面板与横幅同一个容器，一起隐藏、一起回来（`ReplayOverlay.cs:36-75`）。
  await expect(page.getByTestId('watch-banner')).toBeVisible()
  await page.keyboard.press('Control+KeyH')
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'false')
  await expect(page.getByTestId('watch-banner')).toBeHidden()
  await expect(page.getByTestId('watch-cog')).toBeHidden()
  await page.keyboard.press('Control+KeyH')
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('watch-banner')).toBeVisible()
  expect(errors).toEqual([])
})

test('横幅：横幅写着谁、哪张谱面、哪天录的', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273061, 'banner'), pressFrames('osu', LONG_TIMES))
  const banner = page.getByTestId('watch-banner')
  await expect(banner).toContainText('27-3 - 27-3 watch banner (27-3) [banner]')
  await expect(banner).toContainText('2026年2月1日 08:30')
  await expect(banner).toContainText('你')
  expect(errors).toEqual([])
})

test('回放中按 Esc：直接回选歌页，不弹暂停菜单', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await openWatch(page, longFixture('osu', 273071, 'esc'), pressFrames('osu', LONG_TIMES))
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('实况：进度条只读（07b 起实况也画进度条）、没有横幅；←、.、Space 不做回放动作', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, longFixture('osu', 273081, 'live'))
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  // 07b：实况复用同一件进度条（官方 `ArgonSongProgress` 在实况里也在，只是 `Interactive` 为假）：在、但只读、不接指针。
  await expect(page.getByTestId('watch-progress')).toHaveAttribute('data-interactive', 'false')
  expect(await page.getByTestId('watch-progress').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none')
  await expect(page.getByTestId('watch-overlay')).toHaveCount(0)

  await expect.poll(() => readTrackTime(page)).toBeGreaterThan(1500)
  const t0 = await readTrackTime(page)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Period')
  await page.keyboard.press('Space')
  expect(await playState(page)).toBe('playing')
  expect(await readTrackTime(page)).toBeGreaterThanOrEqual(t0)
  expect(await page.evaluate(() => (window as unknown as { __owWatchProbe: () => { commands: unknown[] } }).__owWatchProbe().commands.length)).toBe(0)
  expect(errors).toEqual([])
})

test('设置页「显示回放设置浮层」：排在 HUD 可见性与按键计数器之间；关掉后观看时浮层不出现，Ctrl+H 打开后设置页随之勾上', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, longFixture('osu', 273091, 'setting'))
  await seedWatchReplay(page, pressFrames('osu', LONG_TIMES), [])
  await reloadAndSelectFirst(page)

  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const toggle = page.getByTestId('settings-replay-settings-overlay-toggle')
  await expect(toggle).toBeChecked()
  const y = async (testid: string): Promise<number> => (await page.getByTestId(testid).boundingBox())!.y
  expect(await y('settings-hud-visibility-mode')).toBeLessThan(await y('settings-replay-settings-overlay-toggle'))
  expect(await y('settings-replay-settings-overlay-toggle')).toBeLessThan(await y('settings-key-counter-toggle'))
  await expect(page.getByTestId('settings-subsection-gameplay-hud')).toContainText('显示回放设置浮层')
  await toggle.uncheck()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'false')
  await expect(page.getByTestId('watch-banner')).toBeHidden()
  await page.keyboard.press('Control+KeyH')
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('watch-banner')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-replay-settings-overlay-toggle')).toBeChecked()
  expect(errors).toEqual([])
})

// 拔线（票面「端到端的补充」）由先红后绿满足，红在单测接缝上：
//   - 「时刻表换成原始帧，mania 必须红」：合成时刻表的构造是 `watchSeek.ts` 的 `buildStepFrameTimes`（27-3a-1）与 `stepEventsFromFrames.ts`（27-3a-2），
//     两者的单测都先红后绿。本文件的逐帧用例断言一步不超过 1000/60 × 速率，原始帧在 1500–3000 之间是空的，换回原始帧一步就是约 1400 ms。
//   - 「恢复弹菜单，必须红」：`gameplayPlayState.watch.test.mts` 的 Esc → `quitRun` 先红后绿（27-3a-2）。
//   本文件写在接线之后，端到端这一层没有接线前的红。
