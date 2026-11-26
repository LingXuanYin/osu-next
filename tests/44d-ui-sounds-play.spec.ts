// 44 段 D：界面音效在游玩、结算、加载、回放几处的端到端——结算入场时间线（E7）、暂停 / 失败菜单循环（E8）、跳过按钮确认音（E9）、
// 继续倒数（C12）、加载设置组与回放设置面板的滑条 / 复选框 / 折叠钮（C3 / C4 / C14）、游玩菜单与结算底栏与回放控件的悬停 / 点击（普查补行）。
//
// 运行：node tools/local/e2e.mjs 44d 42470 --gpu tests/44d-ui-sounds-play.spec.ts
//
// 读数：只读钩子 `window.__owUiSounds()`（`src/audio/ui/uiSounds.ts`，helper `tests/helpers/uiSounds44.ts`）。它记的是「被要求播放」的每一次触发，不测音质，
// 只断言触发条件与计数。期望值取官方常量与取值（出处 `pinned-b11b274d`，每条用例头注释写出）。
//
// 软断言：同一条用例里每一行规则各有自己的断言，拔线（44-evidence/segD）一次拔一根，红在对应行上。

import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz as buildSliderOsz, playSliderRound, type SliderScript } from './helpers/results46'
import {
  DEFAULT_FIXTURE,
  advanceToAssembled,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  nextFrames,
  openLibraryWith,
  reloadAndSelectFirst,
  setForcedFocus,
  setLoaderElapsed,
  startFromSelect,
} from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, expandWatchPanel, importWatchFixture, openWatch, pressFrames, seedWatchReplay, type WatchFixture } from './helpers/watch27'
import { readSkipCount, readSkipOverlay, startSkipGameplay, type SkipFixtureSpec } from './helpers/skipIntroFixtures'
import { byTag, clearUiSounds, playsOf, readUiSounds, uiSoundsAfterSettle, waitForUiSounds, type UiSoundEvent } from './helpers/uiSounds44'

test.setTimeout(150_000)

/** 软断言：同一条用例里的几处断言各自独立报告。 */
const sx = expect.configure({ soft: true })

/**
 * 等到日志里至少有 n 条符合谓词的事件，超时不抛错，返回此刻符合的事件（可能不足 n 条）。
 * 拔线时每一行规则的断言要各自红，不能让前一行的超时异常把后面的行吞掉，所以这里只取数，判对错交给紧随其后的软断言。
 */
async function heard(page: Page, predicate: (e: UiSoundEvent) => boolean, n = 1, timeoutMs = 1500): Promise<UiSoundEvent[]> {
  try {
    return await waitForUiSounds(page, predicate, n, timeoutMs)
  } catch {
    return (await readUiSounds(page)).events.filter(predicate)
  }
}

const eventsOf = async (page: Page): Promise<readonly UiSoundEvent[]> => (await readUiSounds(page)).events
const tagStarts = (events: readonly UiSoundEvent[], prefix: string): UiSoundEvent[] => events.filter((e) => e.tag.startsWith(prefix))
const samplesOf = (events: readonly UiSoundEvent[], sample: string): UiSoundEvent[] => events.filter((e) => e.kind === 'play' && e.sample === sample)

async function parkPointer(page: Page): Promise<void> {
  await page.mouse.move(8, 360)
  await page.waitForTimeout(60)
}

async function centre(page: Page, testid: string): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId(testid).boundingBox()
  expect(box, `${testid} 没有 bounding box`).not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
}

/**
 * 光标移到控件中央（触发 pointerenter），等一小会儿再读。先把控件滚进视口：回放设置面板在 1280×720 下比视口高，分析组的第二个开关起在视口之外，
 * 鼠标移到视口外不会触发 pointerenter（诊断读到 elementFromPoint 为 null，该行中心 y = 738.5 > 720）。
 */
async function hoverCentre(page: Page, testid: string): Promise<void> {
  await page.getByTestId(testid).scrollIntoViewIfNeeded()
  const c = await centre(page, testid)
  await page.mouse.move(c.x, c.y)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 结算页
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 结算页的手动时钟：挂载前冻结在 0（`window.__owResultsClockState.t`）。 */
async function installResultsClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { t: 0 }
    const w = window as unknown as { __owResultsClockState: { t: number }; __owResultsClock: { now(): number } }
    w.__owResultsClockState = state
    w.__owResultsClock = { now: () => state.t }
  })
}

async function readResultsClock(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owResultsClockState: { t: number } }).__owResultsClockState.t)
}

/** 把结算页的时钟推到「挂载后 `ms` 毫秒」（`base` 是结算页可见时的时钟读数），等三帧。 */
async function resultsAt(page: Page, base: number, ms: number): Promise<void> {
  await page.evaluate((t) => ((window as unknown as { __owResultsClockState: { t: number } }).__owResultsClockState.t = t), base + ms)
  await nextFrames(page, 3)
}

async function resetTrackTimeCapture(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
}

/** 真实入口：导入合成滑条谱面 → 选歌页开局 → 打一局，返回时结算页已经可见。 */
async function playToResults(page: Page, script: SliderScript): Promise<void> {
  await installTrackTimeCapture(page)
  await installResultsClock(page)
  await openLibraryWith(page, { name: '44d-results.osz', mimeType: 'application/octet-stream', buffer: buildSliderOsz(944001) })
  await resetTrackTimeCapture(page)
  await startFromSelect(page)
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, script)
}

const RESULTS_TAGS = ['results-swoosh', 'results-dink', 'results-impact', 'results-applause'] as const

/** 结算页入场时间线上的声音（按种类），取日志里的 `play` 事件。 */
function cueEvents(events: readonly UiSoundEvent[]): Record<(typeof RESULTS_TAGS)[number], UiSoundEvent[]> {
  const out = {} as Record<(typeof RESULTS_TAGS)[number], UiSoundEvent[]>
  for (const tag of RESULTS_TAGS) out[tag] = playsOf(byTag(events, tag))
  return out
}

/** 成绩卡上六枚评级小牌各自的出现时刻（DOM 上的 `data-appear-at`，有限值才出现）。 */
async function badgeAppearTimes(page: Page): Promise<number[]> {
  const raw = await page
    .locator('[data-testid^="results-rank-badge-"]')
    .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-appear-at'))))
  return raw.filter((t) => Number.isFinite(t)).sort((a, b) => a - b)
}

// 官方 `AccuracyCircle.cs`：swoosh `:218-227`（443 ms、音量 0.4）、徽章 dink `:299-312`（与徽章出现同刻、音高 1 + 0.05n、第 6 枚用 dink-max）、
// impact `:318-327`（评级字母出现 = 1950 ms，样本按评级 `:375-399`）、掌声 `:330-333`（impact 后 545 ms = 2495 ms，音量 0.8，`ResultsScreen.cs:261-313`）。
test('E7 结算入场时间线（X）：swoosh 443、六枚徽章 dink（音高 +5% 递增，最后一枚 dink-max）、impact 1950、掌声 2495；每一声只响一次，E19/E20/E21 为 0；入场弹出音一次', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await playToResults(page, 'hold')
  await expect(page.getByTestId('results-rank')).toHaveAttribute('data-rank', 'X')
  const base = await readResultsClock(page)

  // E18 入场弹出音（官方 `ResultsScreen.OnEntering`，`:407`）：进来就响一次，不等时间线。
  const atEntry = await eventsOf(page)
  sx(samplesOf(tagStarts(atEntry, 'results-pop-in'), 'resultsPopIn'), 'E18 入场弹出音一次').toHaveLength(1)
  const cuesAtEntry = cueEvents(atEntry)
  for (const tag of RESULTS_TAGS) sx(cuesAtEntry[tag], `时钟在 0：${tag} 还不该响`).toHaveLength(0)

  const dinkTimes = await badgeAppearTimes(page)
  sx(dinkTimes, 'X 的六枚徽章都出现').toHaveLength(6)

  // 一个个时刻推：每个时刻之前一毫秒该有的数、该时刻该有的数。
  const counts = async (): Promise<Record<string, number>> => {
    const c = cueEvents(await eventsOf(page))
    return { swoosh: c['results-swoosh'].length, dink: c['results-dink'].length, impact: c['results-impact'].length, applause: c['results-applause'].length }
  }
  await resultsAt(page, base, 442)
  sx(await counts(), '442 ms：swoosh 未到').toEqual({ swoosh: 0, dink: 0, impact: 0, applause: 0 })
  await resultsAt(page, base, 443)
  const afterSwoosh = cueEvents(await eventsOf(page))
  sx(afterSwoosh['results-swoosh'], '443 ms：swoosh 一次').toHaveLength(1)
  sx(afterSwoosh['results-swoosh'][0]?.sample).toBe('resultsSwooshUp')
  sx(afterSwoosh['results-swoosh'][0]?.volume, 'swoosh 音量 0.4').toBe(0.4)

  for (let i = 0; i < dinkTimes.length; i++) {
    const t = dinkTimes[i]!
    // 同一时刻有两枚时，推到它的前一毫秒时这一枚之后的还没到；先推到 t - 1，再推到 t。
    await resultsAt(page, base, t - 1)
    const before = (await counts()).dink
    await resultsAt(page, base, t)
    const after = (await counts()).dink
    sx(after - before, `第 ${i + 1} 枚徽章在 ${t} ms 响（该刻新增的 dink 数，同刻多枚时取总数）`).toBeGreaterThanOrEqual(1)
  }
  const dinks = cueEvents(await eventsOf(page))['results-dink']
  sx(dinks.map((e) => e.sample), '前五枚 dink、第六枚 dink-max').toEqual([
    'resultsBadgeDink',
    'resultsBadgeDink',
    'resultsBadgeDink',
    'resultsBadgeDink',
    'resultsBadgeDink',
    'resultsBadgeDinkMax',
  ])
  dinks.forEach((e, n) => sx(e.pitch, `第 ${n + 1} 枚 dink 的音高 1 + ${n} × 0.05`).toBeCloseTo(1 + n * 0.05, 9))

  await resultsAt(page, base, 1949)
  sx((await counts()).impact, '1949 ms：impact 未到').toBe(0)
  await resultsAt(page, base, 1950)
  const afterImpact = cueEvents(await eventsOf(page))['results-impact']
  sx(afterImpact, '1950 ms：impact 一次').toHaveLength(1)
  sx(afterImpact[0]?.sample, 'X 的 impact 样本').toBe('resultsRankImpactPassSS')

  await resultsAt(page, base, 2494)
  sx((await counts()).applause, '2494 ms：掌声未到').toBe(0)
  await resultsAt(page, base, 2495)
  const applause = cueEvents(await eventsOf(page))['results-applause']
  sx(applause, '2495 ms：掌声一次').toHaveLength(1)
  sx(applause[0]?.sample, 'X 的掌声样本（S 及以上同一档）').toBe('resultsApplauseS')
  sx(applause[0]?.volume, '掌声音量 0.8').toBe(0.8)

  // 走完：每一声只响一次，之后不再有。
  await resultsAt(page, base, 6000)
  await page.waitForTimeout(200)
  sx(await counts(), '时间线走完：各一次（dink 六次）').toEqual({ swoosh: 1, dink: 6, impact: 1, applause: 1 })

  // E19 / E20 / E21：这个站点没有对应的元素（单张常驻展开的成绩卡、没有头像用户名块、统计项常驻内联），官方 `LoadComplete` 的先后又让首次展示只响 E20 而不响 E19，
  // 所以整个入场过程这几个样本都不响。
  const all = await eventsOf(page)
  for (const sample of ['resultsPanelFocus', 'resultsTopAppear', 'resultsStatsPopIn', 'resultsStatsPopOut']) sx(samplesOf(all, sample), `${sample} 不响`).toHaveLength(0)

  // 底栏三个按钮（普查补行）：回放 / 重试走 Button 样本集，返回走缺省样本集；悬停加点击。
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'results-replay')
  const replayHover = await heard(page, (e) => e.tag === 'results-replay' && e.sample === 'hover:button')
  sx(replayHover, '回放钮悬停').toHaveLength(1)
  // 点回放会起新的一局：装了音轨时间捕获，换局之前先重置（同 46e 的「重看」做法）。
  await resetTrackTimeCapture(page)
  await page.mouse.down()
  await page.mouse.up()
  const replayClick = await heard(page, (e) => e.tag === 'results-replay' && e.sample === 'select:button')
  sx(replayClick, '回放钮点击').toHaveLength(1)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  expect(errors).toEqual([])
})

// 官方 `AccuracyCircle.cs:375-399`（impact 按评级）、`ResultsScreen.cs:276-301`（掌声按评级）：D 与 default（含 F）同一档。
test('E7 结算入场时间线（D）：impact 与掌声用 D 档样本；dink 数等于出现的徽章数；重试、返回按钮的悬停 / 点击音', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await playToResults(page, 'none')
  await expect(page.getByTestId('results-rank')).toHaveText('D')
  const base = await readResultsClock(page)
  const dinkTimes = await badgeAppearTimes(page)

  await resultsAt(page, base, 6000)
  await page.waitForTimeout(200)
  const cues = cueEvents(await eventsOf(page))
  sx(cues['results-impact'].map((e) => e.sample), 'D 的 impact 样本').toEqual(['resultsRankImpactFailD'])
  sx(cues['results-applause'].map((e) => e.sample), 'D 的掌声样本').toEqual(['resultsApplauseD'])
  sx(cues['results-dink'], '徽章 dink 数 = 出现的徽章数').toHaveLength(dinkTimes.length)
  sx(cues['results-swoosh'], 'swoosh 一次').toHaveLength(1)

  // 重试钮：Button 样本集。
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'results-retry')
  sx(await heard(page, (e) => e.tag === 'results-retry' && e.sample === 'hover:button'), '重试钮悬停').toHaveLength(1)
  // 返回钮：缺省样本集；点击后回到选歌页。
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'results-back')
  sx(await heard(page, (e) => e.tag === 'results-back' && e.sample === 'hover:default'), '返回钮悬停').toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === 'results-back' && e.sample === 'select:default'), '返回钮点击').toHaveLength(1)
  expect(errors).toEqual([])
})

/** 日志里的「停」：一次性音的停止记录（kind `playStop`，带起播时的来源标记）。 */
const stopsOf = (events: readonly UiSoundEvent[]): UiSoundEvent[] => events.filter((e) => e.kind === 'playStop')

// 47a：官方 `ResultsScreen.OnExiting`（`ResultsScreen.cs:423`）只停掌声（`rankApplauseSound?.Stop()`），不停 swoosh / dink / impact。
test('47a 掌声起播后离开结算页：掌声被停（日志里 tag results-applause 一条停止记录），swoosh / dink / impact 不被停', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await playToResults(page, 'none')
  await expect(page.getByTestId('results-rank')).toHaveText('D')
  const base = await readResultsClock(page)

  await resultsAt(page, base, 2495)
  sx(playsOf(byTag(await eventsOf(page), 'results-applause')), '2495 ms：掌声已起播').toHaveLength(1)
  sx(stopsOf(await eventsOf(page)), '还在结算页：没有任何停止记录').toHaveLength(0)

  await clearUiSounds(page)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 10_000 })

  const stops = stopsOf(await eventsOf(page))
  sx(stops.map((e) => e.tag), '离开：只停掌声，一条').toEqual(['results-applause'])
  sx(stops[0]?.sample, '停的是 D 档掌声样本').toBe('resultsApplauseD')
  expect(errors).toEqual([])
})

test('47a 掌声起播之前离开结算页：掌声不起播，之后时钟再走也不触发，也没有停止记录', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await playToResults(page, 'none')
  await expect(page.getByTestId('results-rank')).toHaveText('D')
  const base = await readResultsClock(page)

  await resultsAt(page, base, 1000) // swoosh 与前面的徽章 dink 已响，impact（1950）与掌声（2495）未到
  sx(cueEvents(await eventsOf(page))['results-swoosh'], '1000 ms：swoosh 已响').toHaveLength(1)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 10_000 })

  // 离开之后把结算页的时钟推过全部时刻：卸载取消了帧回调，没到的声音不再触发。
  await resultsAt(page, base, 6000)
  await page.waitForTimeout(200)
  const events = await eventsOf(page)
  const cues = cueEvents(events)
  sx(cues['results-applause'], '掌声不起播').toHaveLength(0)
  sx(cues['results-impact'], 'impact 不起播').toHaveLength(0)
  sx(stopsOf(events), '没有起播过的掌声，也就没有停止记录（swoosh / dink 不被停）').toHaveLength(0)
  expect(errors).toEqual([])
})

// 官方 `AccuracyCircle` 的声音全在 `withFlair` 里（`:199-209`）；成绩详情页不播时间线（`ResultsScreen.cs:184-187`），但 `OnEntering` 的弹出音照响。
test('E7 成绩详情页（不播时间线）：入场弹出音一次，时间线上的声音一个都没有', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const fixture: WatchFixture = { mode: 'osu', setId: 944010, label: '44d detail', objectTimes: evenTimes(1000, 400, 10), audioMs: 8000 }
  await gotoSongSelect(page)
  await importWatchFixture(page, fixture)
  await seedWatchReplay(page, pressFrames('osu', fixture.objectTimes), [])
  await reloadAndSelectFirst(page)
  await clearUiSounds(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('results-accuracy-circle')).toHaveAttribute('data-elapsed', 'Infinity')
  await page.waitForTimeout(3500)

  const events = await eventsOf(page)
  sx(samplesOf(tagStarts(events, 'results-pop-in'), 'resultsPopIn'), '详情页也响入场弹出音').toHaveLength(1)
  const cues = cueEvents(events)
  for (const tag of RESULTS_TAGS) sx(cues[tag], `不播时间线：${tag} 不响`).toHaveLength(0)

  // 回放钮可用：悬停 + 点击都是 Button 样本集。
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'results-replay')
  sx(await heard(page, (e) => e.tag === 'results-replay' && e.sample === 'hover:button'), '详情页回放钮悬停').toHaveLength(1)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 暂停 / 继续倒数（demo 谱面）
// ───────────────────────────────────────────────────────────────────────────────────────────

async function startDemo(page: Page, mode: 'osu' | 'taiko' | 'catch' | 'mania'): Promise<void> {
  await installFocusStub(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  // 过渡屏放行是计时的（闲置、去抖，见 loaderPointer.ts 注释），机器忙时 playfield-stage 之后 HUD 可能超过默认 5 s 才出现（并入后 C12 catch 一次在此超时）。
  await expect(page.getByTestId('hud-health')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

const loopOf = (events: readonly UiSoundEvent[]): UiSoundEvent[] => events.filter((e) => e.tag === 'pause-menu-loop')
const lastGain = (events: readonly UiSoundEvent[]): number | undefined => loopOf(events).filter((e) => e.kind === 'loopGain').at(-1)?.volume

// 官方 `GameplayMenuOverlay.cs:306-341`：循环目标音量 = 窗口聚焦且菜单可见 ? 1 : 0；PopIn 200 ms 渐入、PopOut 200 ms 渐出后停止、窗口焦点变化 1000 ms 渐变。
test('E8 暂停菜单循环：出现时从 0 起循环并升到 1；失焦降到 0、回焦升回 1；点继续后降到 0 并停止；菜单按钮悬停 / 点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startDemo(page, 'osu')
  await page.waitForTimeout(500)
  await clearUiSounds(page)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  const start = await heard(page, (e) => e.kind === 'loopStart' && e.tag === 'pause-menu-loop')
  sx(start, '菜单出现：循环开始一次').toHaveLength(1)
  sx(start[0]?.sample).toBe('pauseLoop')
  sx(start[0]?.volume, '循环以音量 0 开始').toBe(0)
  await sx.poll(async () => lastGain(await eventsOf(page)), { timeout: 3000, message: '渐入走完，音量 1' }).toBe(1)

  // 窗口失焦：1000 ms 渐变到 0，渐变过程中先出现中间值。
  await clearUiSounds(page)
  await setForcedFocus(page, false)
  await page.waitForTimeout(300)
  const mid = lastGain(await eventsOf(page))
  sx(mid, '失焦 300 ms 时还在渐变中').toBeGreaterThan(0)
  sx(mid, '失焦 300 ms 时已经往下走').toBeLessThan(1)
  await sx.poll(async () => lastGain(await eventsOf(page)), { timeout: 4000, message: '失焦渐变走完，音量 0' }).toBe(0)
  // 回焦：菜单仍可见，升回 1。
  await setForcedFocus(page, true)
  await sx.poll(async () => lastGain(await eventsOf(page)), { timeout: 4000, message: '回焦渐变走完，音量 1' }).toBe(1)

  // 菜单按钮：Button 样本集，悬停加点击；键盘激活不响。
  await clearUiSounds(page)
  await parkPointer(page)
  await hoverCentre(page, 'pause-quit')
  const hover = await heard(page, (e) => e.tag === 'gameplay-menu:quit' && e.sample === 'hover:button')
  sx(hover, '菜单按钮悬停').toHaveLength(1)
  await hoverCentre(page, 'pause-resume')
  await page.mouse.down()
  await page.mouse.up()
  const click = await heard(page, (e) => e.tag === 'gameplay-menu:continue' && e.sample === 'select:button')
  sx(click, '继续按钮点击').toHaveLength(1)

  // 点继续之后菜单淡出：循环先降到 0 再停止。
  const stop = await heard(page, (e) => e.kind === 'loopStop' && e.tag === 'pause-menu-loop', 1, 4000)
  sx(stop, '菜单消失：循环停止一次').toHaveLength(1)
  sx(lastGain(await eventsOf(page)), '停止之前音量已降到 0').toBe(0)
  expect(errors).toEqual([])
})

// 官方 `DelayedResumeOverlay.cs:184-190`：倒数每变一档响一声（3、2、1、0），数到 0 那一声音高 0.5；点击门（osu!）不响。
for (const mode of ['taiko', 'catch', 'mania'] as const) {
  test(`C12 继续倒数（${mode}）：3、2、1、0 各响一次，音高 1、1、1、0.5`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startDemo(page, mode)
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await clearUiSounds(page)
    await page.getByTestId('pause-resume').click()
    await expect(page.getByTestId('resume-countdown')).toBeVisible()
    await expect(page.locator('[data-play-state="playing"]')).toHaveCount(1, { timeout: 6000 })

    const ticks = playsOf(tagStarts(await eventsOf(page), 'resume-countdown:'))
    sx(ticks.map((e) => e.tag), '倒数每一档一次，按 3、2、1、0 的顺序').toEqual(['resume-countdown:3', 'resume-countdown:2', 'resume-countdown:1', 'resume-countdown:0'])
    sx(ticks.map((e) => e.sample)).toEqual(Array(4).fill('resumeCountdown'))
    sx(ticks.map((e) => e.pitch), '音高 1、1、1、0.5').toEqual([1, 1, 1, 0.5])
    expect(errors).toEqual([])
  })
}

test('C12 继续倒数（osu!）：点击门不响倒数音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startDemo(page, 'osu')
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await clearUiSounds(page)
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-cursor')).toBeVisible()
  await page.getByTestId('resume-cursor').click()
  await expect(page.locator('[data-play-state="playing"]')).toHaveCount(1)
  sx(await uiSoundsAfterSettle(page, (e) => e.sample === 'resumeCountdown'), 'osu! 的点击门没有倒数音').toEqual([])
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 跳过按钮
// ───────────────────────────────────────────────────────────────────────────────────────────

const FIX_A: SkipFixtureSpec = { name: 'A', setId: 4_410_001, firstObjectMs: 9000 }
const FIX_SHORT: SkipFixtureSpec = { name: 'SHORT', setId: 4_410_002, firstObjectMs: 3000 }

async function waitSkipButtonReady(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const r = await readSkipOverlay(page)
      return r !== null && r.buttonState === 'visible' && r.buttonAlpha >= 0.99
    })
    .toBe(true)
}

// 官方 `SkipOverlay.cs:428`（`Button.OnClick` 里 `sampleConfirm.Play()`，按钮可用时）；按钮是 `OsuClickableContainer`（`:314`），所以也带缺省样本集的悬停与点击。
test('E9 跳过按钮：鼠标悬停播悬停音、点击播点击音与确认音各一次', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitSkipButtonReady(page)
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'skip-band')
  sx(await heard(page, (e) => e.tag === 'skip-band:intro' && e.sample === 'hover:default'), '带子悬停').toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await page.waitForTimeout(300)
  const events = await eventsOf(page)
  sx(samplesOf(tagStarts(events, 'skip-confirm:'), 'skipConfirm'), '确认音一次').toHaveLength(1)
  sx(samplesOf(tagStarts(events, 'skip-band:'), 'select:default'), '点击音一次').toHaveLength(1)
  expect(errors).toEqual([])
})

test('E9 跳过按钮：键盘跳过只响确认音（没有点击音、悬停音）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_A)
  await waitSkipButtonReady(page)
  await clearUiSounds(page)
  await page.keyboard.press('Space')
  await expect.poll(() => readSkipCount(page), { timeout: 3000 }).toBe(1)
  await page.waitForTimeout(300)
  const events = await eventsOf(page)
  sx(samplesOf(tagStarts(events, 'skip-confirm:'), 'skipConfirm'), '确认音一次').toHaveLength(1)
  sx(tagStarts(events, 'skip-band:'), '键盘激活不响带子的悬停 / 点击音').toHaveLength(0)
  expect(errors).toEqual([])
})

test('E9 跳过按钮：按钮不可用（太短不出现）时按 Space 没有确认音', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startSkipGameplay(page, FIX_SHORT)
  await clearUiSounds(page)
  await page.keyboard.press('Space')
  sx(await uiSoundsAfterSettle(page, (e) => e.sample === 'skipConfirm', 500), '不可用时没有确认音').toEqual([])
  expect(await readSkipCount(page)).toBe(0)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 加载设置组
// ───────────────────────────────────────────────────────────────────────────────────────────

async function clearNotifications(page: Page): Promise<void> {
  const items = page.getByTestId('notification-item')
  const deadline = Date.now() + 15_000
  while ((await items.count()) > 0) {
    if (Date.now() > deadline) throw new Error('通知点不完')
    await page.getByTestId('notification-dismiss').first().click()
    await page.waitForTimeout(300)
  }
}

/** 取一个滑条的 `input` 触发（页内同步派发若干次，间隔 0 ms，用来验证 30 ms 节流）。 */
async function fireSlider(page: Page, testid: string, values: readonly number[]): Promise<void> {
  await page.getByTestId(testid).evaluate((el, vs) => {
    const input = el as HTMLInputElement
    for (const v of vs) {
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }, values)
}

// 官方 `OsuSliderBar.cs`：用户改值才响、值没变不响、距上次播放 ≤ 30 ms 不响，音高 = 0.99 + RNG(0.02) + 归一化值 × 0.2，到 0 或 1 的端点再减 0.5；
// `RoundedSliderBar.cs:120` 悬停 + 点击音（缺省样本集）；拖动之后不响点击（框架 `ClickDragDistance` 10 px）；`OsuCheckbox.cs` 勾选 / 取消音只在用户改值时响，悬停音铺满整行；
// 折叠钮是 `IconButton`（`SettingsToolboxGroup.cs:119`）：Button 样本集，悬停加点击。
test('C3 / C4 加载设置组：滑条的悬停、刻度音（节流、端点音高、值没变不响）、拖动后不响点击；复选框的勾选音与悬停；折叠钮的悬停 / 点击', async ({ page }) => {
  test.setTimeout(180_000)
  await installLoaderClock(page)
  await installFocusStub(page)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await advanceToAssembled(page)
  await page.getByTestId('notification-item').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  await clearNotifications(page)
  await setLoaderElapsed(page, 1300)

  const slider = 'loader-setting-background-dim-input'
  const sliderTag = 'loader-slider:background-dim'
  const sliderEvents = async (sample: string): Promise<UiSoundEvent[]> => samplesOf(byTag(await eventsOf(page), sliderTag), sample)

  // 悬停音（缺省样本集）。
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, slider)
  sx(await heard(page, (e) => e.tag === sliderTag && e.sample === 'hover:default'), '滑条悬停').toHaveLength(1)

  // 刻度音：一次派发两个不同的值（间隔 0 ms ≤ 30 ms）只响第一个。
  await clearUiSounds(page)
  await fireSlider(page, slider, [40, 50])
  const tickA = await sliderEvents('notchTick')
  sx(tickA, '30 ms 内的第二次改值被节流').toHaveLength(1)
  // 归一化 0.4：0.99 + RNG(0.02) + 0.4 × 0.2 = 1.07 … 1.09。
  sx(tickA[0]?.pitch, '音高下界').toBeGreaterThanOrEqual(1.07 - 1e-9)
  sx(tickA[0]?.pitch, '音高上界').toBeLessThan(1.09 + 1e-9)

  // 过了节流窗口：与上次播放的值相同（官方 `lastSampleValue` 只在播放时更新，上面被节流的 50 没有更新它）不响；值变了才响。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await fireSlider(page, slider, [40])
  sx((await sliderEvents('notchTick')).length, '与上次播放的值（40）相同不响').toBe(0)
  await page.waitForTimeout(80)
  await fireSlider(page, slider, [60])
  sx((await sliderEvents('notchTick')).length, '值变了（40 → 60）响一次').toBe(1)

  // 端点：到 100（归一化 1）音高再减 0.5，0.99 + RNG(0.02) + 0.2 − 0.5 = 0.69 … 0.71。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await fireSlider(page, slider, [100])
  const tickEnd = await sliderEvents('notchTick')
  sx(tickEnd, '端点改值响一次').toHaveLength(1)
  sx(tickEnd[0]?.pitch, '端点音高下界').toBeGreaterThanOrEqual(0.69 - 1e-9)
  sx(tickEnd[0]?.pitch, '端点音高上界').toBeLessThan(0.71 + 1e-9)

  // 点击音：原地按下松开（没有拖动）响；拖动超过 10 px 之后松开不响。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  const c = await centre(page, slider)
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === sliderTag && e.sample === 'select:default'), '原地点击响点击音').toHaveLength(1)
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await page.mouse.move(c.x - 30, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x - 5, c.y, { steps: 5 })
  await page.mouse.up()
  sx(await uiSoundsAfterSettle(page, (e) => e.tag === sliderTag && e.sample === 'select:default'), '拖动过之后松开不响点击音').toEqual([])
  sx((await sliderEvents('notchTick')).length, '拖动改值时有刻度音').toBeGreaterThanOrEqual(1)

  // 复选框：整行悬停音；用户勾选 / 取消才响开关音。故事板开关缺省是开的：点一下关、再点一下开。
  const rowId = 'loader-setting-storyboard-video'
  const checkTag = 'loader-toggle:storyboard-video'
  await parkPointer(page)
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await hoverCentre(page, rowId)
  sx(await heard(page, (e) => e.tag === checkTag && e.sample === 'hover:default'), '复选框整行悬停').toHaveLength(1)
  await clearUiSounds(page)
  await page.getByTestId(`${rowId}-input`).click()
  const off = await heard(page, (e) => e.tag === checkTag && (e.sample === 'checkOn' || e.sample === 'checkOff'))
  sx(off.map((e) => e.sample), '取消勾选响 check-off').toEqual(['checkOff'])
  await clearUiSounds(page)
  await page.getByTestId(`${rowId}-input`).click()
  const on = await heard(page, (e) => e.tag === checkTag && (e.sample === 'checkOn' || e.sample === 'checkOff'))
  sx(on.map((e) => e.sample), '重新勾选响 check-on').toEqual(['checkOn'])

  // 折叠钮：Button 样本集，悬停加点击。
  await parkPointer(page)
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await hoverCentre(page, 'loader-settings-toggle-visual')
  sx(await heard(page, (e) => e.tag === 'loader-group-toggle:visual' && e.sample === 'hover:button'), '折叠钮悬停').toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === 'loader-group-toggle:visual' && e.sample === 'select:button'), '折叠钮点击').toHaveLength(1)
  await setForcedFocus(page, true)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 回放
// ───────────────────────────────────────────────────────────────────────────────────────────

const WATCH_TIMES = evenTimes(1000, 200, 60)
const WATCH_FIXTURE: WatchFixture = { mode: 'osu', setId: 944020, label: '44d watch', objectTimes: WATCH_TIMES, audioMs: 16000 }

// 回放图标钮：官方 `IconButton` ← `OsuAnimatedButton`，Button 样本集，悬停加点击；连发钮（`RepeatingButtonBehaviour`）鼠标点击发生在按下时，点击音在松开时（`PlaybackSettings.cs:179-183`）。
// 回放设置面板的滑条 / 复选框 / 折叠钮与加载设置组同一套规则（`ReplaySettingsOverlay.cs:56-63`）。
test('C14 回放控件：图标钮悬停 / 点击、连发钮松开时一次点击音、折叠钮、倍速滑条的刻度音、复选框的勾选音', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openWatch(page, WATCH_FIXTURE, pressFrames('osu', WATCH_TIMES))
  await expandWatchPanel(page)

  // 暂停钮：普通图标钮，悬停 + 点击。
  await clearUiSounds(page)
  await hoverCentre(page, 'watch-toggle-pause')
  sx(await heard(page, (e) => e.tag === 'watch-button:watch-toggle-pause' && e.sample === 'hover:button'), '暂停钮悬停').toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === 'watch-button:watch-toggle-pause' && e.sample === 'select:button'), '暂停钮点击').toHaveLength(1)

  // 连发钮：按下松开一次，点击音只在松开时响一次。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await hoverCentre(page, 'watch-seek-forward-1')
  await page.mouse.down()
  await page.waitForTimeout(60)
  sx(samplesOf(byTag(await eventsOf(page), 'watch-button:watch-seek-forward-1'), 'select:button'), '按住期间不响点击音').toHaveLength(0)
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === 'watch-button:watch-seek-forward-1' && e.sample === 'select:button'), '松开时响一次点击音').toHaveLength(1)

  // 折叠钮（播放组）。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await hoverCentre(page, 'watch-playback-group-toggle')
  sx(await heard(page, (e) => e.tag === 'watch-group-toggle:playback' && e.sample === 'hover:button'), '播放组折叠钮悬停').toHaveLength(1)

  // 倍速滑条：刻度音，归一化后的音高公式。
  const min = Number(await page.getByTestId('watch-rate-slider').getAttribute('min'))
  const max = Number(await page.getByTestId('watch-rate-slider').getAttribute('max'))
  const target = min + (max - min) * 0.5
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await fireSlider(page, 'watch-rate-slider', [target])
  const tick = samplesOf(byTag(await eventsOf(page), 'watch-slider:rate'), 'notchTick')
  sx(tick, '倍速滑条改值响一次刻度音').toHaveLength(1)
  sx(tick[0]?.pitch, '音高下界（归一化 0.5：0.99 + 0.1）').toBeGreaterThanOrEqual(1.09 - 1e-9)
  sx(tick[0]?.pitch, '音高上界').toBeLessThan(1.11 + 1e-9)

  // 分析设置组（osu! 回放才有，25d）：折叠钮、显示长度滑条、四个开关，规则与上面同一套，各自的接线各验一次。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await hoverCentre(page, 'watch-analysis-group-toggle')
  sx(await heard(page, (e) => e.tag === 'watch-group-toggle:analysis' && e.sample === 'hover:button'), '分析组折叠钮悬停').toHaveLength(1)
  const lenMin = Number(await page.getByTestId('watch-analysis-length-slider').getAttribute('min'))
  const lenMax = Number(await page.getByTestId('watch-analysis-length-slider').getAttribute('max'))
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await fireSlider(page, 'watch-analysis-length-slider', [lenMin + (lenMax - lenMin) * 0.25])
  sx(samplesOf(byTag(await eventsOf(page), 'watch-slider:analysis-length'), 'notchTick'), '显示长度滑条改值响一次刻度音').toHaveLength(1)
  for (const [id, tag] of [
    ['watch-analysis-click-markers', 'click-markers'],
    ['watch-analysis-frame-markers', 'frame-markers'],
    ['watch-analysis-cursor-path', 'cursor-path'],
    ['watch-analysis-hide-cursor', 'hide-cursor'],
  ] as const) {
    await page.waitForTimeout(80)
    await clearUiSounds(page)
    await hoverCentre(page, id)
    sx(await heard(page, (e) => e.tag === 'watch-toggle-row' && e.sample === 'hover:default'), `分析开关 ${tag} 整行悬停`).toHaveLength(1)
    await clearUiSounds(page)
    await page.getByTestId(id).click()
    const heardCheck = await heard(page, (e) => e.tag === `watch-toggle:${tag}` && (e.sample === 'checkOn' || e.sample === 'checkOff'))
    sx(heardCheck.map((e) => e.sample), `分析开关 ${tag} 勾选响 check-on`).toEqual(['checkOn'])
  }
  expect(errors).toEqual([])
})

// 官方 `ReplayFailIndicator.cs:101-107`：「前往结算」是 `RoundedButton`（`OsuButton`，Button 样本集），悬停加点击。
test('C14 回放失败指示器：「前往结算」钮的悬停 / 点击', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  const fixture: WatchFixture = { mode: 'osu', setId: 944030, label: '44d fail', objectTimes: WATCH_TIMES, audioMs: 16000, hp: 5 }
  await openWatch(page, fixture, pressFrames('osu', [1000]))
  await expect(page.getByTestId('replay-fail-goto-results')).toBeVisible({ timeout: 45_000 })
  await parkPointer(page)
  await clearUiSounds(page)
  await hoverCentre(page, 'replay-fail-goto-results')
  sx(await heard(page, (e) => e.tag === 'replay-fail-goto-results' && e.sample === 'hover:button'), '前往结算钮悬停').toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  sx(await heard(page, (e) => e.tag === 'replay-fail-goto-results' && e.sample === 'select:button'), '前往结算钮点击').toHaveLength(1)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  expect(errors).toEqual([])
})
