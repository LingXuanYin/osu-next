// 28b-2 第二阶段：音乐总线压低音色（duck）的端到端。
//
// 官方出处（`pinned-b11b274d`，规则表在票面「裁定（2026-10-23）」）：
//   - `DialogOverlay.cs:116-134`：弹层 `PopIn` 调 `Duck`（音量到 1、时长 100、恢复 100，只压低音色，不降音量）、`PopOut` 释放；
//   - `SongSelect.cs:718-734`（D170）：进选歌页时音乐没在播，`DuckMomentarily(0, …)`，音量到 0、恢复 800 ms OutQuint；`OnEntering`、`OnResuming` 都走；
//   - `SongSelect.cs:908-927`（D344）：没有结果的占位从隐藏变成显示的那一刻 `DuckMomentarily(400, 音量 1、截止 500、压低 250、恢复 2000)`；
//   - `MusicController.cs:296-344`、`:594-631`：`Duck` 返回可释放的句柄、`DuckMomentarily` 到点释放；`DuckParameters` 缺省（时长 100、音量 0.25、截止 300、Out；恢复 500、In）。
//
// 读数来源（`tests/helpers/musicDuck28b.ts` 头注释）：产品的只读钩子 `__owMusicDuckState`（duck 出口增益与低通截止的实际参数、`ctxSec`），
// 加上输出端采样（`ctx.destination` 之前）与音频图的真实连接（`AudioNode.connect/disconnect` 的记录）。后两者回答「声音真的经过了这条链」。
// 都不是听出来的：Playwright 听不到声音；听感归 所有者。
//
// 拔线（先红后绿满足，CLAUDE.md「计划与流程」）：这份 spec 在没有 duck 接线的集成分支代码上整份是红的（`__owMusicDuckState` 根本不存在），接线之后变绿。
// 每条用例末尾的「拔线」注释写它盯住的接线与会红的断言。

import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { importSkinFileInSettings } from './helpers/skinImport'
import { gotoSongSelect, reloadToSongSelect, useRealLoaderClock } from './helpers/navigation'
import { buildMenuBackgroundOsk } from './helpers/menu05b'
import {
  clickStart,
  closeJukeboxPopover,
  enterSongSelectFromMenu,
  goToMenu,
  importSets,
  leaveGameplay,
  openJukeboxPopover,
  type TestSet,
} from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installLongTaskProbe, readLongTasks, readPageStalls, watchLongTasks } from './helpers/longTaskProbe'
import {
  DEFAULT_FIXTURE,
  advanceToAssembled,
  advanceToRelease,
  installBiquadProbe,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  readSweepFilters,
  startFromSelect,
  startSweepSampler,
  stopSweepSampler,
  sweepAttached,
} from './helpers/loader16b'
import {
  DUCK_CUTOFF_HZ,
  PASS_THROUGH_HZ,
  analyzeArrivalRamp,
  arrivalStartBounds,
  arrivalSpanMaxSec,
  allowedStartOutliers,
  CUTOFF_EXCESS_LIMIT_HZ,
  ARRIVAL_ESTIMATE_SPAN_SEC,
  ARRIVAL_MID_SPAN_SEC,
  expectedReadings,
  blocksBetween,
  countDips,
  duckSamples,
  hideEveryDifficultyInStore,
  installDuckSampler,
  installGraphProbe,
  installOutputTap,
  isPlaceholderDuck,
  isSettled,
  minCutoff,
  quietEffectVolumeInStore,
  readDuckNow,
  readGraph,
  resetDuckSamples,
  summarizeTap,
  tapBlocks,
  tapSummaryBetween,
  waitTapPast,
  waitCtxPast,
  waitDuckSettled,
  worstDropAfterBottom,
  type DuckReading,
  type RampAnalysis,
} from './helpers/musicDuck28b'
import { openSetMenu, pick } from './helpers/panelMenu293'

test.setTimeout(120_000)

const SET: TestSet = { setId: 842801, title: '28b 压低音色 甲', audioSeconds: 40, lastObjectMs: 30_000 }

/** 确认框的压低：音量到 1、截止 300、压低 100 ms、恢复 100 ms（`DialogOverlay.cs:116-124`）。读数与目标的容差（Hz）。 */
const CUTOFF_TOLERANCE_HZ = 1

/** 用户暂停点唱机（浮层里的暂停钮），之后点唱机不在播。 */
async function pauseJukeboxByUser(page: Page): Promise<void> {
  const popover = await openJukeboxPopover(page)
  await popover.getByTestId('jukebox-play-pause').click()
  await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('播放')
  await closeJukeboxPopover(page)
}

/** 输出端最近几块的 RMS 够大（点唱机的音真的在往输出走）。 */
async function expectOutputAudible(page: Page, message: string): Promise<void> {
  await expect
    .poll(async () => summarizeTap((await tapBlocks(page)).slice(-6)).rms, { message, timeout: 20_000 })
    .toBeGreaterThan(0.02)
}

/** 输出端最近几块是静音（点唱机没在往输出走）。 */
async function expectOutputSilent(page: Page, message: string): Promise<void> {
  await expect
    .poll(async () => summarizeTap((await tapBlocks(page)).slice(-6)).peak, { message, timeout: 20_000 })
    .toBeLessThan(1e-4)
}

async function duckNowOrFail(page: Page): Promise<DuckReading> {
  const reading = await readDuckNow(page)
  expect(reading, '钩子 __owMusicDuckState 不存在：duck 没挂上音乐总线（或还没人调过 duckMusic）').not.toBeNull()
  return reading!
}

/** 165：渐回窗口的原始读数写进 `OW_ARTIFACT_DIR`（远端跑完拉回），用来看各条断言的读数在负载下怎么散开。 */
function dumpSamples(name: string, samples: readonly unknown[]): void {
  const dir = process.env.OW_ARTIFACT_DIR
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${name}-r${test.info().repeatEachIndex}.json`), JSON.stringify(samples))
}

function note(type: string, value: unknown): void {
  test.info().annotations.push({ type, description: JSON.stringify(value) })
}

/** 进选歌页渐回的共同断言（E2、E3）：形状、起点、时长、低通与音量走同一条曲线。期望值是 OutQuint 的闭式与官方常量（800 ms、0 → 1、300 → 22049），不从产品代码里取。 */
function expectArrivalRamp(ramp: RampAnalysis): void {
  // 82：读数条数的下限由本次窗口里实测的最大读数间隔推出（`expectedReadings`），读数不稀时就是原来写死的 8 / 5 / 4；
  // 页面长任务把采样器（主线程上的 8 ms 计时器）卡住时读数变稀（本机无负载 E3 ×10 红 2 次：窗口里 6 / 8 条、间隔约 100–140 ms，健康时 37–49 条），条数下限随之降到「该间隔下本该有的条数」，
  // 但不低于 3 / 2 / 2（反推起点要两条才有「互相一致」）；其余五条形状断言（第一条不是 1、起点一致、截止跟曲线、时长）不放宽。
  const needWindow = expectedReadings(ramp.spanCtxSec, ramp.maxGapSec, 3, 8)
  // 音量在 (0.02, 0.98) 里只停留 ≈ 0.44 s、在 [0.05, 0.9] 里只停留 ≈ 0.29 s（OutQuint 前快后慢），所以这两条按各自的停留时长推，不按整个窗口。
  const needMid = expectedReadings(ARRIVAL_MID_SPAN_SEC, ramp.maxGapSec, 2, 5)
  const needEstimates = expectedReadings(ARRIVAL_ESTIMATE_SPAN_SEC, ramp.maxGapSec, 2, 4)
  expect(ramp.window.length, `读到了渐回（有一条还没回到没压低的读数；窗口里最大读数间隔 ${(ramp.maxGapSec * 1000).toFixed(0)} ms，至少 ${needWindow} 条）`).toBeGreaterThanOrEqual(needWindow)
  expect(ramp.firstVolume, '第一条未恢复的读数还在曲线上，没有直接是 1').toBeLessThanOrEqual(0.9)
  expect(ramp.midRampCount, `读到了曲线中段（音量在 0.02 与 0.98 之间）的读数（至少 ${needMid} 条）`).toBeGreaterThanOrEqual(needMid)
  expect(ramp.startEstimates.length, `够用来估计起点的读数（音量 0.05 到 0.9；至少 ${needEstimates} 条）`).toBeGreaterThanOrEqual(needEstimates)
  // 165：各读数反推的起点互相一致，容许差 = 20 ms + 本窗口实测的读数错位（`skewSec`，量子级，读数被负载拉稀时随最小读数间隔放大）；偶发一条读数的 ctxSec 与音量对不上
  // （远端高负载下 spread 0.061 那一次）不算形状错，允许 max(1, 10%) 条离群。形状错（时长 1.5 倍、缓动不对、起点不是 0）时偏离中位数的是一大片，离群条数远超这个数。
  expect(
    ramp.startOutliers,
    `各读数反推出的「渐回起点」互相一致（OutQuint、800 ms、起点 0、终点 1）：偏离中位数超过 ${(ramp.startBandSec * 1000).toFixed(1)} ms 的读数不超过 ${allowedStartOutliers(ramp.startEstimates.length)} / ${ramp.startEstimates.length} 条（最大减最小 ${(ramp.startSpreadSec * 1000).toFixed(1)} ms）；形状不对时它们会散开`,
  ).toBeLessThanOrEqual(allowedStartOutliers(ramp.startEstimates.length))
  // 156：起点锚定。音量第一次读到不是 1 的那一刻就是压低发生（触发，`DuckDuration = 0`，一步到 0），渐回起点紧跟着它：起点比这条读数早不超过「它前面那条没压低的读数到它的间隔」加 30 ms，
  // 比它晚不超过 20 ms + 1.5 × 停在 0 那一段里最大的读数间隔（释放压低的计时器被主线程堆积推迟，采样器同样被推迟，界随读数间隔放宽，见 `arrivalStartBounds`）。
  // 整条曲线平移 0.15 s（渐回早开始、或晚开始）时 `startSpreadSec`（各读数互相一致）照样放行，只有这一条在读数密时红。
  const startBounds = arrivalStartBounds(ramp)
  expect(ramp.startLeadSec, `渐回起点不晚于「第一条未恢复读数」太多（曲线没有被整体推迟：起点晚了，开头会停在 0 一阵；界 ${startBounds.minLeadSec.toFixed(3)} s，停在 0 那一段的最大读数间隔 ${(ramp.flatGapSec * 1000).toFixed(0)} ms）`).toBeGreaterThanOrEqual(startBounds.minLeadSec)
  expect(ramp.startLeadSec, `渐回起点不早于「压低发生」之前（它前面那条读数是没压低的，相隔 ${(ramp.startWindowSec * 1000).toFixed(0)} ms；曲线没有被整体提前：起点早了，第一条读数就已经在曲线中间；界 ${startBounds.maxLeadSec.toFixed(3)} s）`).toBeLessThanOrEqual(startBounds.maxLeadSec)
  // 165：截止与音量是两个 AudioParam，钩子里一次读到的两个值可能差一个渲染量子（最陡处 21749 × 6.25 Hz/s × 2.9 ms ≈ 395 Hz，原来的固定界 435 只比它高 10%）；
  // 偏离里扣掉「该点斜率 × 本窗口的读数错位」，剩下的才是低通没跟上音量曲线。
  expect(
    ramp.cutoffExcessHz,
    `低通截止跟着同一条曲线：300 + (22049 - 300) × 音量，到扫频夹值（0.45 × sampleRate）为止（原始最大偏离 ${ramp.cutoffRelationWorstHz.toFixed(0)} Hz，扣掉 ${(ramp.skewSec * 1000).toFixed(1)} ms 读数错位）`,
  ).toBeLessThanOrEqual(CUTOFF_EXCESS_LIMIT_HZ)
  expect(ramp.spanCtxSec, '从第一条未恢复读数到第一条已恢复读数的 ctx 时间：音量到 0.999 约 0.60 s（800 ms 的 OutQuint；截止此前已到夹值）').toBeGreaterThan(0.4)
  // 上界不再写死 0.95：真正恢复在起点之后 0.6 s，末条读数最多晚「最后一个读数间隔」（本机 16 个忙等进程下读数间隔最大 700 ms，窗口 1.21 s 那次红在这里），首条读数早于起点的量也加上。
  expect(ramp.spanCtxSec, `窗口时长不超过 恢复时刻 0.6 s + 余量 + 最后一个读数间隔 ${(ramp.lastGapSec * 1000).toFixed(0)} ms`).toBeLessThanOrEqual(arrivalSpanMaxSec(ramp))
}

// ---------------------------------------------------------------------------------------------
// E1 确认框压低音色
// ---------------------------------------------------------------------------------------------

test.describe('28b-2 音乐总线压低音色', () => {
  test('E1 选歌页打开确认框：低通截止压到 300 Hz、音量仍是 1、声音真的变暗；关掉后恢复并摘掉低通', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await page.addInitScript(installGraphProbe)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await expectOutputAudible(page, '前提：点唱机在播，输出端有声音')
    await waitDuckSettled(page)

    // 基线：没开确认框时的输出（同一段播放里取，之后比较）。
    const baseFrom = (await duckNowOrFail(page)).ctxSec
    const base = await tapSummaryBetween(page, baseFrom, baseFrom + 1.0)
    expect(base.rms, '基线有声音').toBeGreaterThan(0.02)
    expect((await readGraph(page)).bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - DUCK_CUTOFF_HZ) < 50), '开框之前：没有 300 Hz 的低通挡在路上').toHaveLength(0)

    // 真实入口：删除谱面集的确认框（`ConfirmDialog` 的一处挂接点覆盖全部确认框）。入口是集合面板右键菜单的「删除」：先开菜单，再从点「删除」那一刻起算。
    await openSetMenu(page, page.getByTestId('beatmap-set'))
    const clickedAt = await page.evaluate(() => performance.now())
    await pick(page, 'delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect
      .poll(async () => (await readDuckNow(page))?.cutoffHz ?? PASS_THROUGH_HZ, { message: '打开后低通截止压到 300 Hz', timeout: 5_000 })
      .toBeLessThanOrEqual(DUCK_CUTOFF_HZ + CUTOFF_TOLERANCE_HZ)
    const open = await duckNowOrFail(page)
    expect(open.cutoffHz).toBeGreaterThanOrEqual(DUCK_CUTOFF_HZ - CUTOFF_TOLERANCE_HZ)
    expect(open.volume, '只压低音色，不降音量（DuckVolumeTo = 1）').toBeGreaterThanOrEqual(0.999)
    expect(open.lowpassAttached, '低通接在链上').toBe(true)
    const graphOpen = await readGraph(page)
    expect(graphOpen.reaches, '点唱机的声音经真实连接通到输出').toBe(true)
    expect(
      graphOpen.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - DUCK_CUTOFF_HZ) <= CUTOFF_TOLERANCE_HZ),
      '300 Hz 的低通是点唱机到输出的必经之路（它真的接在路上，不只是参数被设了）',
    ).toHaveLength(1)

    // 声音真的变暗：440 Hz 的正弦过 300 Hz、Q 0.7 的二阶低通，幅度是 1 / sqrt((1 - r²)² + (r / Q)²)，r = 440 / 300，约 0.418。
    const settledAt = open.ctxSec
    const dimmed = await tapSummaryBetween(page, settledAt + 0.2, settledAt + 1.0)
    const ratio = dimmed.rms / base.rms
    note('E1-ratio', { baseRms: base.rms, dimmedRms: dimmed.rms, ratio, expected: 0.418 })
    expect(ratio, '开框后输出的 RMS 是基线的 0.25 到 0.6 倍（理论 0.418）').toBeGreaterThan(0.25)
    expect(ratio).toBeLessThan(0.6)

    // 打开期间音量始终是 1。
    const whileOpen = (await duckSamples(page)).filter((s) => s.at >= clickedAt)
    expect(whileOpen.length).toBeGreaterThan(5)
    expect(Math.min(...whileOpen.map((s) => s.volume)), '打开期间每条读数的音量都是 1').toBeGreaterThanOrEqual(0.999)

    // 关掉：截止回到扫频上限，低通不再生效（`detachSettled` 的轮询把截止停到恒等值 sampleRate / 2），输出回到基线。
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect
      .poll(async () => {
        const r = await readDuckNow(page)
        return r !== null && isSettled(r) && !r.lowpassAttached
      }, { message: '关掉后截止回到扫频上限、低通不再生效', timeout: 5_000 })
      .toBe(true)
    const closed = await duckNowOrFail(page)
    expect(closed.volume).toBeGreaterThanOrEqual(0.999)
    expect((await readGraph(page)).bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - DUCK_CUTOFF_HZ) < 50), '关掉后 300 Hz 的低通不在路上').toHaveLength(0)
    const restored = await tapSummaryBetween(page, closed.ctxSec + 0.2, closed.ctxSec + 1.0)
    expect(restored.rms / base.rms, '关掉后输出回到基线').toBeGreaterThan(0.85)
    expect(restored.rms / base.rms).toBeLessThan(1.15)
    expect(errors).toEqual([])
    // 拔线：`ConfirmDialog.svelte` 的 `$effect` 里不调 `duckMusic`（确认框不 duck）→ 「截止压到 300 Hz」那条红，钩子都可能不存在；
    //   把 `DIALOG_OVERLAY_DUCK` 的 `duckVolumeTo` 改成缺省 0.25 → 「音量仍是 1」红；
    //   `AudioManager.#armDuckPoll` 不轮询 `detachSettled` → 「低通摘掉」红；
    //   `#ensureDuck` 里 duck 的出口不接回 `masterGain`（或入口没接 `musicBusOut`）→ 图里没有路径，「声音经真实连接通到输出」红。
  })

  // ---------------------------------------------------------------------------------------------
  // E2 / E3 进选歌页（D170）：音乐没在播时，音量从 0 以 800 ms OutQuint 渐回
  // ---------------------------------------------------------------------------------------------

  test('E2 从主菜单进选歌页、音乐没在播：开播的增益曲线从 0 起，800 ms OutQuint 渐回（D170）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await expectOutputAudible(page, '前提：导入后点唱机在播')
    await pauseJukeboxByUser(page)
    await goToMenu(page)
    await expectOutputSilent(page, '前提：进选歌页之前点唱机没在播（用户暂停）')
    await waitDuckSettled(page)

    await resetDuckSamples(page)
    await enterSongSelectFromMenu(page)
    await expect.poll(async () => (await duckSamples(page)).some((s) => !isSettled(s)), { message: '进选歌页之后读到了压低', timeout: 5_000 }).toBe(true)
    await waitDuckSettled(page)
    const samples = await duckSamples(page)
    const ramp = analyzeArrivalRamp(samples)
    dumpSamples('E2-samples', samples)
    note('E2-ramp', { n: ramp.window.length, mid: ramp.midRampCount, first: ramp.firstVolume, spread: ramp.startSpreadSec, lead: ramp.startLeadSec, startWindow: ramp.startWindowSec, flatGapMs: Math.round(ramp.flatGapSec * 1000), cutoffWorst: ramp.cutoffRelationWorstHz, span: ramp.spanCtxSec, maxGapMs: Math.round(ramp.maxGapSec * 1000) })
    expectArrivalRamp(ramp)
    await expectOutputAudible(page, '渐回之后音乐开播了（OnEntering 从预览点重开）')
    expect(errors).toEqual([])
    // 拔线：`jukebox.duckForArrival()` 不调 duck，或把增益直接设成 1（`SONG_SELECT_ARRIVAL_DUCK` 的 `duckVolumeTo` 改 1）→ 「读到了压低」或「第一条读数从 0 起」红；
    //   `restoreEasing` 改成别的曲线或 `restoreDuration` 改成别的时长 → 「各读数反推的起点互相一致」红、时长红。
  })

  test('E3 从游玩回到选歌页、音乐没在播：同样的渐回（OnResuming，D170）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET])
    await expectOutputAudible(page, '前提：导入后点唱机在播')
    await clickStart(page, rows, SET)
    await waitForGameplayPlaying(page)
    await waitDuckSettled(page)

    await resetDuckSamples(page)
    await leaveGameplay(page)
    await expect.poll(async () => (await duckSamples(page)).some((s) => !isSettled(s)), { message: '回到选歌页之后读到了压低', timeout: 5_000 }).toBe(true)
    await waitDuckSettled(page)
    const e3samples = await duckSamples(page)
    const ramp = analyzeArrivalRamp(e3samples)
    dumpSamples('E3-samples', e3samples)
    note('E3-ramp', { n: ramp.window.length, mid: ramp.midRampCount, first: ramp.firstVolume, spread: ramp.startSpreadSec, lead: ramp.startLeadSec, startWindow: ramp.startWindowSec, flatGapMs: Math.round(ramp.flatGapSec * 1000), cutoffWorst: ramp.cutoffRelationWorstHz, span: ramp.spanCtxSec, maxGapMs: Math.round(ramp.maxGapSec * 1000) })
    expectArrivalRamp(ramp)
    await expectOutputAudible(page, '渐回之后音乐接着播（OnResuming 强制播放）')
    expect(errors).toEqual([])
    // 拔线：同 E2（`duckForArrival` 在 `onMount` 里被 'resume' 分支绕过，或增益直接设成 1）→ 「读到了压低」红。
  })

  test('E4 音乐正在播时进选歌页：不压低', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await expectOutputAudible(page, '前提：导入后点唱机在播')
    await goToMenu(page)
    await expectOutputAudible(page, '前提：回主菜单之后点唱机仍在播（点唱机跨屏不打断）')
    await waitDuckSettled(page)

    await resetDuckSamples(page)
    await enterSongSelectFromMenu(page)
    const from = (await duckNowOrFail(page)).ctxSec
    await waitCtxPast(page, from + 1.6)
    const samples = await duckSamples(page)
    expect(samples.length, '观察窗口里读到足够多的读数，否则这次观察没有意义').toBeGreaterThanOrEqual(25)
    const worst = samples.reduce((m, s) => Math.min(m, s.volume), 1)
    note('E4', { n: samples.length, minVolume: worst, minCutoff: minCutoff(samples), anyAttached: samples.some((s) => s.lowpassAttached) })
    expect(samples.every((s) => isSettled(s) && !s.lowpassAttached), '音乐在播时进选歌页：音量一直是 1、截止一直不低于扫频上限、低通从没生效').toBe(true)
    await expectOutputAudible(page, '进选歌页之后音乐仍在播')
    expect(errors).toEqual([])
    // 拔线：`duckForArrival` 去掉 `if (this.#playing) return` → 进场的压低出现，「音量一直是 1」红。
  })

  // ---------------------------------------------------------------------------------------------
  // E5 载入屏扫频与 duck 串联共存
  // ---------------------------------------------------------------------------------------------

  test('E5 载入屏扫频还挂着时打开确认框：扫频的低通与 duck 的低通都在路上，各走各的参数，输出是两者相乘', async ({ page }) => {
    // 手动加载页时钟（16b 的做法）：载入屏停在 waiting，扫频挂着；设置抽屉里的「删除皮肤」确认框是载入屏期间唯一够得着的确认框（16b-loader-flow 已证设置抽屉能在载入屏上打开）。
    await installLoaderClock(page)
    await installFocusStub(page)
    await page.addInitScript(installBiquadProbe)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await page.addInitScript(installGraphProbe)
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))

    // 先在选歌页的设置抽屉里导入一份皮肤（之后抽屉里才有「删除」钮）。
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await importSkinFileInSettings(page, buildMenuBackgroundOsk(), '28b-skin.osk')
    await expect(page.getByTestId('settings-skin-restore-default')).toBeVisible()
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await waitDuckSettled(page)

    await startFromSelect(page)
    await advanceToAssembled(page)
    // 扫频进场走完：低通停在 1000 Hz（`LOWPASS_ENTRY_MS` 650 ms 之后）。
    await expect
      .poll(async () => (await readSweepFilters(page)).low?.hz ?? 0, { message: '扫频低通走到 1000 Hz', timeout: 10_000 })
      .toBeGreaterThan(995)
    expect(await sweepAttached(page), '前提：扫频挂着').toBe(true)
    const sweepOnlyFrom = (await duckNowOrFail(page)).ctxSec
    const sweepOnly = await tapSummaryBetween(page, sweepOnlyFrom, sweepOnlyFrom + 0.8)
    expect(sweepOnly.rms, '前提：扫频挂着时输出有声音（440 Hz 过 1000 Hz 低通，约 0.98 倍）').toBeGreaterThan(0.02)
    const graphBefore = await readGraph(page)
    expect(graphBefore.reaches).toBe(true)
    expect(graphBefore.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - 1000) < 20), '前提：1000 Hz 的扫频低通在路上').toHaveLength(1)

    // 载入屏上开设置抽屉，点「删除」开确认框。
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-skin-restore-default').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect
      .poll(async () => (await readDuckNow(page))?.cutoffHz ?? PASS_THROUGH_HZ, { message: 'duck 的低通压到 300 Hz', timeout: 5_000 })
      .toBeLessThanOrEqual(DUCK_CUTOFF_HZ + CUTOFF_TOLERANCE_HZ)
    const both = await duckNowOrFail(page)
    const sweepWhile = (await readSweepFilters(page)).low
    expect(sweepWhile?.hz ?? 0, '扫频低通仍在自己的曲线上（1000 Hz），不被 duck 带走').toBeGreaterThan(990)
    expect(sweepWhile?.hz ?? 0).toBeLessThan(1010)
    expect(await sweepAttached(page), '扫频仍挂着').toBe(true)
    const graphBoth = await readGraph(page)
    expect(graphBoth.reaches, '两条链都挂着时，点唱机的声音仍然通到输出').toBe(true)
    expect(graphBoth.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - 1000) < 20), '扫频的 1000 Hz 低通在路上').toHaveLength(1)
    expect(graphBoth.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - DUCK_CUTOFF_HZ) <= CUTOFF_TOLERANCE_HZ), 'duck 的 300 Hz 低通在路上').toHaveLength(1)
    // 输出是两者相乘：相对只有扫频时约 0.418。
    const bothSummary = await tapSummaryBetween(page, both.ctxSec + 0.2, both.ctxSec + 1.0)
    const ratio = bothSummary.rms / sweepOnly.rms
    note('E5-ratio', { sweepOnlyRms: sweepOnly.rms, bothRms: bothSummary.rms, ratio, expected: 0.418 })
    expect(ratio, '两条链串联：输出 RMS 是只有扫频时的 0.25 到 0.6 倍（理论 0.418）；任一条断了不是 1 就是 0').toBeGreaterThan(0.25)
    expect(ratio).toBeLessThan(0.6)

    // 关掉确认框：duck 摘掉，扫频不受影响。
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect
      .poll(async () => {
        const r = await readDuckNow(page)
        return r !== null && isSettled(r) && !r.lowpassAttached
      }, { message: 'duck 恢复、低通不再生效', timeout: 5_000 })
      .toBe(true)
    const sweepAfter = (await readSweepFilters(page)).low
    expect(sweepAfter?.hz ?? 0, 'duck 摘掉之后扫频低通还是 1000 Hz').toBeGreaterThan(990)
    expect(sweepAfter?.hz ?? 0).toBeLessThan(1010)
    expect(await sweepAttached(page)).toBe(true)
    const graphAfter = await readGraph(page)
    expect(graphAfter.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - 1000) < 20), 'duck 摘掉之后扫频的低通仍在路上').toHaveLength(1)
    expect(graphAfter.bottlenecks.filter((b) => b.type === 'lowpass' && Math.abs(b.hz - DUCK_CUTOFF_HZ) < 50), 'duck 的低通不再在路上').toHaveLength(0)

    // 放行：扫频摘掉，duck 不受影响。
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await expect.poll(() => sweepAttached(page), { message: '放行之后扫频摘掉', timeout: 5_000 }).toBe(false)
    await waitDuckSettled(page)
    expect(errors).toEqual([])
    // 拔线：`AudioManager.#ensureDuck` 挂 duck 时把 `musicBusOut` 的入边断开（扫频链接不到出口）→ 「声音仍通到输出」或「1000 Hz 低通在路上」红；
    //   `loaderSweep.beginLoaderSweep` 改回接 `masterGain`（绕过出口）→ duck 挂上后 duck 的低通不在扫频的必经路上，「输出是两者相乘」红；
    //   duck 的 `dispose` 不恢复 → 「duck 恢复并摘掉低通」红。
  })

  // ---------------------------------------------------------------------------------------------
  // E6 / E7 / E8 没有结果的占位压低音色（D344）
  // ---------------------------------------------------------------------------------------------

  test('E6 选歌页筛选从有结果变没结果：压低一次；一直没有不再压；没有 → 有不压；有 → 没有 再压一次', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await expectOutputAudible(page, '前提：音乐在播（进场时的压低都不是这条用例要看的）')
    await waitDuckSettled(page)
    const search = page.getByTestId('search-input')

    // 阶段 1：有 → 无。截止从 22049 掉到 500（压低 250 ms Out），停 400 ms，再 2000 ms 的 In 缓动恢复。
    await resetDuckSamples(page)
    await search.fill('zzzqqq')
    await expect(page.getByTestId('no-search-results')).toBeVisible()
    await expect
      .poll(async () => minCutoff(await duckSamples(page)), { message: '占位出现后截止压到 500 Hz 附近', timeout: 5_000 })
      .toBeLessThan(800)
    // 一直没有结果：截止爬到 6000 Hz 以上（恢复到一半）再改一个还是没有结果的搜索。若这时又压一次，截止会从几千 Hz 掉回 500。
    await expect
      .poll(async () => (await readDuckNow(page))?.cutoffHz ?? 0, { message: '等恢复爬过 6000 Hz', timeout: 8_000 })
      .toBeGreaterThan(6_000)
    await search.fill('zzzqqqx')
    await expect(page.getByTestId('no-search-results')).toBeVisible()
    await waitDuckSettled(page)
    const phase1 = await duckSamples(page)
    const phase1Count = phase1.length
    note('E6-phase1', { dips: countDips(phase1), minCutoff: minCutoff(phase1), worstDropAfterBottom: worstDropAfterBottom(phase1), minVolume: Math.min(...phase1.map((s) => s.volume)) })
    expect(countDips(phase1), '有 → 无：压低恰好一次').toBe(1)
    expect(minCutoff(phase1), '压到 500 Hz（DuckCutoffTo = 500）').toBeGreaterThan(450)
    expect(minCutoff(phase1)).toBeLessThan(560)
    expect(worstDropAfterBottom(phase1), '一直没有结果：恢复期间截止只升不降，没有第二次压低').toBeLessThanOrEqual(50)
    expect(Math.min(...phase1.map((s) => s.volume)), '只压低音色，音量一直是 1（DuckVolumeTo = 1）').toBeGreaterThanOrEqual(0.999)

    // 阶段 2：无 → 有。占位收起，不压。
    await search.fill('')
    await expect(page.getByTestId('no-search-results')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
    const quietFrom = (await duckNowOrFail(page)).ctxSec
    await waitCtxPast(page, quietFrom + 1.2)
    const phase2 = (await duckSamples(page)).slice(phase1Count)
    expect(phase2.length, '观察窗口里读到足够多的读数').toBeGreaterThanOrEqual(15)
    expect(phase2.every((s) => isSettled(s) && !s.lowpassAttached), '无 → 有：不压低').toBe(true)
    const phase2Count = phase1Count + phase2.length

    // 阶段 3：有 → 无，再压一次。
    await search.fill('zzzqqq')
    await expect(page.getByTestId('no-search-results')).toBeVisible()
    await expect
      .poll(async () => minCutoff((await duckSamples(page)).slice(phase2Count)), { message: '第二次出现占位，再压一次', timeout: 5_000 })
      .toBeLessThan(800)
    await waitDuckSettled(page)
    const phase3 = (await duckSamples(page)).slice(phase2Count)
    expect(countDips(phase3), '无 → 有 → 无：再压一次').toBe(1)
    expect(errors).toEqual([])
    // 拔线：`SongSelect.svelte` 里「占位显示中」改成「有结果变没结果」的边沿（`isNoResultsPlaceholderAppearing` 的调用换成别的判据）不影响 E6，由 E7、E8 抓；
    //   这条抓：不调 `duckMusicMomentarily`（阶段 1 的「压低恰好一次」红）；`SONG_SELECT_NO_RESULTS_DUCK` 的 `duckCutoffTo` 改别的值（「压到 500 Hz」红）、
    //   `duckVolumeTo` 改 0.25（「音量一直是 1」红）；`isNoResultsPlaceholderAppearing` 去掉 `!wasShown`（每次筛选都压 → 「一直没有结果不再压」红）。
  })

  test('E7 库是空的时进选歌页：占位出现，压低一次（空库与筛选没有结果是官方同一个占位）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()
    await expect.poll(async () => (await duckSamples(page)).length, { message: '进选歌页之后钩子有读数', timeout: 5_000 }).toBeGreaterThan(0)
    // 进场渐回（D170，空库里没有音乐在播）与占位的压低（D344）叠在一起：渐回里截止 = 300 + 21749 × 音量，音量 ≥ 0.98 时截止 ≥ 21600；
    // 占位的压低是「音量 1、截止压到 500」。所以「音量 ≥ 0.98 而截止 ≤ 15000、低通挂着」只可能来自占位的压低（`isPlaceholderDuck`）。
    await expect
      .poll(async () => (await duckSamples(page)).some(isPlaceholderDuck), { message: '空库的占位压低了音色（音量 1、截止 ≤ 15000、低通挂着）', timeout: 8_000 })
      .toBe(true)
    await waitDuckSettled(page, 10_000)
    const samples = await duckSamples(page)
    const bottoms = samples.filter(isPlaceholderDuck)
    note('E7', { n: samples.length, placeholderReadings: bottoms.length, minCutoffAtFullVolume: minCutoff(bottoms), dips: countDips(samples.filter((s) => s.volume >= 0.98)) })
    expect(minCutoff(bottoms), '占位的压低压到 500 Hz 附近（DuckCutoffTo = 500）').toBeLessThan(700)
    expect(errors).toEqual([])
    // 拔线：`isNoResultsPlaceholderShown` 里去掉 `setCount === 0`（空库不算占位显示）→ 只剩进场渐回，没有「音量 1 而截止被压低」的读数，红；
    //   把「占位显示中」改成「有结果变没结果」的边沿 → 空库进场从没有过「有结果」，同样红。
  })

  test('E8 进场时筛选就没有结果（已隐藏的难度是库里持久的筛选）：占位出现，压低一次', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await waitDuckSettled(page)
    expect(await hideEveryDifficultyInStore(page), '把库里全部难度写进已隐藏库').toBeGreaterThan(0)

    await reloadToSongSelect(page)
    await expect(page.getByTestId('no-search-results'), '进场时库里有谱面集、可见项为 0：占位是「没有匹配」那一个').toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('empty-library')).toHaveCount(0)
    // 判据同 E7（`isPlaceholderDuck`）：进场渐回（若有）里音量 ≥ 0.98 时截止 ≥ 21600，所以这样的读数只可能来自占位的压低。
    await expect
      .poll(async () => (await duckSamples(page)).some(isPlaceholderDuck), { message: '进场时筛选就没有结果：占位压低了音色（音量 1、截止 ≤ 15000、低通挂着）', timeout: 8_000 })
      .toBe(true)
    await waitDuckSettled(page, 10_000)
    const samples = await duckSamples(page)
    const bottoms = samples.filter(isPlaceholderDuck)
    note('E8', { n: samples.length, placeholderReadings: bottoms.length, minCutoffAtFullVolume: minCutoff(bottoms) })
    expect(minCutoff(bottoms), '占位的压低压到 500 Hz 附近（DuckCutoffTo = 500）').toBeLessThan(700)
    expect(errors).toEqual([])
    // 拔线：同 E7：把「占位显示中」改成「有结果变没结果」的边沿 → 进场时一直是「没有结果」、没有「有」，不压，红；
    //   `isNoResultsPlaceholderShown` 去掉 `visibleCount === 0` → 红。
  })

  // ---------------------------------------------------------------------------------------------
  // E9 播放中开关确认框不断音
  // ---------------------------------------------------------------------------------------------

  test('E9 播放中开关确认框：输出不比基线多出全零段或突跳', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await page.addInitScript(installOutputTap)
    // 55 号票（d）：输出端采样量的是整个输出，点删除、点取消钮时界面采样（4–5 个同时起、峰值 0.39–0.48）的起音在输出上就是 0.047–0.064 的相邻样本差，
    // 超过基线（纯 440 Hz 正弦的斜率 0.0113）的 3 倍；那不是音乐链的突跳。E9 要看的是音乐链，所以先把音效音量调到最小的非零档（产品自己的设置，`quietEffectVolumeInStore`；
    // 不能是 0：音效音量为 0 时官方 `MusicController.Duck` 整段不做，确认框就不压低音乐了）。设置在应用启动时读，所以先开一次站点把值写进去，再走 `gotoSongSelect` 的正式入口。
    await page.goto('/')
    await quietEffectVolumeInStore(page)
    await gotoSongSelect(page)
    await importSets(page, [SET])
    await expectOutputAudible(page, '前提：点唱机在播，输出端有声音')
    await waitDuckSettled(page)

    // 基线：同一段播放里、不开关确认框的 1.5 s。
    const baseFrom = (await duckNowOrFail(page)).ctxSec
    const base = await tapSummaryBetween(page, baseFrom, baseFrom + 1.5)

    // 开关一次：从点开之前一刻到恢复之后。入口是集合面板右键菜单的「删除」：菜单先开好，窗口从点「删除」之前一刻起。
    await openSetMenu(page, page.getByTestId('beatmap-set'))
    const toggleFrom = (await duckNowOrFail(page)).ctxSec
    await pick(page, 'delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect
      .poll(async () => (await readDuckNow(page))?.cutoffHz ?? PASS_THROUGH_HZ, { timeout: 5_000 })
      .toBeLessThanOrEqual(DUCK_CUTOFF_HZ + CUTOFF_TOLERANCE_HZ)
    await waitCtxPast(page, (await duckNowOrFail(page)).ctxSec + 0.5)
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await waitDuckSettled(page)
    const toggleTo = (await duckNowOrFail(page)).ctxSec + 0.3
    await waitCtxPast(page, toggleTo + 0.1)
    await waitTapPast(page, toggleTo)
    const toggleBlocks = blocksBetween(await tapBlocks(page), toggleFrom, toggleTo)
    const toggle = summarizeTap(toggleBlocks)
    // 55 号票（d）：`installOutputTap` 现在跑在音频线程上（AudioWorklet），块一块不少、只是消息可能晚到（读块之前 `waitTapPast`）；`gaps` 记「块在音频时间轴上不相邻」的个数，应恒为 0，只记账、不参与判据。
    // 全零段 +8 的判据不变；相邻差的上限 63 号票起从 3 倍收紧到 2 倍基线（票面验收「负载 ×10 全部 ≤ 2.0」）：改前 16 个忙等进程下 ×10 中位 2.8 倍、最大 3.8 倍
    // （c-meas 取证），残余出在恢复扫频逼近奈奎斯特的最后约 100 ms，另有扫完到摘除之间的奈奎斯特振荡爆发；3 倍只抓得住其中一部分。
    // `top` 记最大差最大的三个块（相对点开那一刻的 ctx 秒数），红了能直接看是点开 / 恢复 / 停到恒等值哪一刻。
    const top = [...toggleBlocks]
      .sort((a, b) => b.maxDiff - a.maxDiff)
      .slice(0, 3)
      .map((b) => ({ t: +(b.t - toggleFrom).toFixed(3), maxDiff: +b.maxDiff.toFixed(4), peak: +b.peak.toFixed(3) }))
    note('E9', { base, toggle, maxDiffRatio: toggle.maxDiff / base.maxDiff, gaps: { base: base.gaps, toggle: toggle.gaps }, top })

    expect(base.blocks, '基线窗口里有足够多的块').toBeGreaterThanOrEqual(20)
    expect(toggle.blocks, '开关窗口里有足够多的块').toBeGreaterThanOrEqual(20)
    expect(base.silentBlocks, '基线没有整块静音').toBe(0)
    expect(toggle.silentBlocks, '开关期间没有整块静音').toBe(0)
    expect(toggle.longestZeroRun, '开关期间最长全零段不比基线多出 8 个样本').toBeLessThanOrEqual(base.longestZeroRun + 8)
    expect(toggle.maxDiff, '开关期间相邻样本最大差不超过基线的 2 倍（没有突跳、没有奈奎斯特振荡；纯 440 Hz 正弦的基线差只是它自己的斜率）').toBeLessThanOrEqual(base.maxDiff * 2)
    expect(errors).toEqual([])
    // 拔线（先红）：63 号票改前的产品（低通重接、扫频升到 22049、停在 22049 等轮询摘除）在 16 个忙等进程下 ×10 有超过 2 倍的（见 63 报告）。
    //   55 号票记下的几根仍然成立：挂低通时先把入口断开、过一会儿再接（重接中间留 120 ms 空档）→ 比基线大 10 倍；
    //   低通接上那一刻往输出里叠 50 ms 的 0.5 直流 → 比基线大 27 倍。「最长全零段」在这里不灵：音效音量 0.01 时输出里还有界面采样的非零样本，空档里不是全零。
  })

  // ---------------------------------------------------------------------------------------------
  // E10 16b 冻结窗口开在扫频那一对建出来的时候
  // ---------------------------------------------------------------------------------------------

  // 冻结窗口与取样窗口（65 号票 d，只在 E10 里取这两个值，`installBiquadProbe` 对 16b 的默认行为不变）。
  // 窗口开在扫频那一对建出来的那一刻，页面这时正忙着把载入屏拉起来：远端 20 次取证里窗口前后每 50–100 ms 就有一个长任务，rAF 样本的间隔 50–270 ms，
  // 开窗口之后第一个样本最晚出现在 214 ms、第二个最晚在 367 ms（`c-ins5/d/` 的读数）。原来的 200 ms 窗口（头 180 ms 取样）里只有 0–3 个样本，远端 20 次里 8 次读到 0 或 1 个，「至少两条」红。
  // 取样窗口 = 冻结时长减一个安全量（`SAMPLE_SAFETY_MS`：样本的页面时刻与探针读时钟之间隔着几毫秒，贴着窗口末尾的样本不算数）。五条断言不变。
  const E10_FREEZE_MS = 1000
  const E10_SAMPLE_SAFETY_MS = 20
  const E10_SAMPLE_WINDOW_MS = E10_FREEZE_MS - E10_SAMPLE_SAFETY_MS

  test('E10 没音乐时进选歌页（先建 duck 的低通）、再进载入屏：16b 冻结窗口开在扫频那一对上，不开在 duck 的低通上', async ({ page }) => {
    // 钉住 AudioContext 时钟前 `E10_FREEZE_MS` 不前进（`loader16b.ts` 的探针，16b `tests/16b-loader-audio.spec.ts` 同一个机制）。
    await page.addInitScript((ms) => {
      ;(window as unknown as { __owFreezeAudioClockMs: number }).__owFreezeAudioClockMs = ms
    }, E10_FREEZE_MS)
    useRealLoaderClock(page)
    await installFocusStub(page)
    await page.addInitScript(installBiquadProbe)
    await page.addInitScript(installLongTaskProbe)
    watchLongTasks(page, test.info(), 80)
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))

    // 前提：进选歌页时点唱机不在播（那时库是空的），duck 的低通先于扫频那一对建出来。
    const before = await page.evaluate(() => {
      const nodes = (window as unknown as { __owBiquads?: BiquadFilterNode[] }).__owBiquads ?? []
      return nodes.map((n) => ({ type: n.type }))
    })
    expect(before.length, '载入屏之前页面里已经建过双二阶滤镜（duck 的低通）').toBeGreaterThanOrEqual(1)
    expect(before.every((n) => n.type === 'lowpass'), '它们都是低通（duck 的），没有扫频的高通').toBe(true)

    await startSweepSampler(page)
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await expect.poll(async () => (await readSweepFilters(page)).low !== null, { message: '扫频那一对建出来了', timeout: 10_000 }).toBe(true)
    // 采样要覆盖冻结窗口之后：窗口 `E10_FREEZE_MS`，再多采 400 ms。
    await expect
      .poll(async () => {
        const read = (await readSweepFilters(page)).low
        return read === null ? 0 : (read.ctxSec - read.createdSec) * 1000
      }, { message: '时钟走过冻结窗口', timeout: 10_000 })
      .toBeGreaterThan(400)
    const samples = await stopSweepSampler(page)
    const lows = samples.filter((s) => s.low !== null)
    const firstLow = lows[0]!
    const freeze = await page.evaluate(() => {
      const w = window as unknown as { __owFreezeWindow?: { openedAtMs: number; lowIndex: number; nodesAtOpen: number } }
      return { window: w.__owFreezeWindow ?? null }
    })
    expect(freeze.window, '冻结窗口开过').not.toBeNull()
    // 采样落在窗口的头 `E10_SAMPLE_WINDOW_MS`（窗口 `E10_FREEZE_MS`）里的那些。
    const inWindow = lows.filter((s) => s.at >= freeze.window!.openedAtMs && s.at < freeze.window!.openedAtMs + E10_SAMPLE_WINDOW_MS)
    note('E10', { n: lows.length, inWindow: inWindow.length, created: firstLow.low!.createdSec, ctxInWindow: inWindow.map((s) => s.low!.ctxSec), ctxLast: lows[lows.length - 1]!.low!.ctxSec })
    note('E10-window', { ...freeze.window, duckLowpassCount: before.length })
    // 取证（65 号票 d）：每个 rAF 样本相对 `openedAtMs` 的页内时刻（窗口前 300 ms 到窗口后 700 ms）、窗口内相邻样本的最大间隔、覆盖窗口那一段的最大间隔、窗口附近的长任务。
    {
      const openedAt = freeze.window!.openedAtMs
      const longTasks = (await readLongTasks(page)) ?? []
      const rel = (at: number): number => +(at - openedAt).toFixed(1)
      const around = samples.filter((s) => s.at >= openedAt - 300 && s.at <= openedAt + 700).map((s) => rel(s.at))
      const afterOpen = samples.filter((s) => s.at >= openedAt).map((s) => rel(s.at))
      const gaps = (xs: number[]): number[] => xs.slice(1).map((x, i) => +(x - xs[i]!).toFixed(1))
      const inRel = inWindow.map((s) => rel(s.at))
      const lastBefore = samples.filter((s) => s.at < openedAt).map((s) => rel(s.at)).slice(-1)
      const firstAfter = samples.filter((s) => s.at >= openedAt + E10_SAMPLE_WINDOW_MS).map((s) => rel(s.at)).slice(0, 1)
      const span = [...lastBefore, ...inRel, ...firstAfter]
      // 窗口之后到采样停下之前的 rAF 样本（页内时刻）、最大间隔；同一段里 10 ms 心跳计时器的最大间隔与页面可见性变化：rAF 不来、心跳照常 ⇒ 主线程没被占住，帧没来。
      const rafAfter = afterOpen.filter((t) => t <= E10_FREEZE_MS + 300)
      const stalls = await readPageStalls(page, openedAt - 100, openedAt + E10_FREEZE_MS + 300)
      note('E10-frames', {
        rafAfterOpenCount: rafAfter.length,
        rafMaxGapAfterOpen: Math.max(0, ...gaps(rafAfter)),
        rafLastAfterOpen: rafAfter[rafAfter.length - 1] ?? null,
        timerMaxGapMs: stalls?.timerMaxGapMs ?? null,
        timerMaxGapAtRel: stalls?.timerMaxGapAt == null ? null : rel(stalls.timerMaxGapAt),
        timerBeats: stalls?.timerBeats ?? null,
        visibility: Array.isArray(stalls?.visibility) ? stalls!.visibility.map((v) => ({ at: rel(v.at), state: v.state })) : null,
        stallsRaw: stalls === null ? null : Object.keys(stalls),
      })
      note('E10-forensic', {
        windowMs: E10_FREEZE_MS,
        sampleWindowMs: E10_SAMPLE_WINDOW_MS,
        secondAfterOpen: afterOpen[1] ?? null,
        inWindowCount: inRel.length,
        inWindowRel: inRel,
        maxGapInWindow: Math.max(0, ...gaps(inRel)),
        maxGapSpanningWindow: Math.max(0, ...gaps(span)),
        firstAfterOpen: samples.filter((s) => s.at >= openedAt).map((s) => rel(s.at))[0] ?? null,
        aroundRel: around,
        longtasks: longTasks.filter((t) => t.kind === 'longtask' && t.start + t.dur >= openedAt - 100 && t.start <= openedAt + 400).map((t) => ({ start: rel(t.start), dur: +t.dur.toFixed(1) })),
        loafs: longTasks
          .filter((t) => t.kind === 'loaf' && t.start + t.dur >= openedAt - 100 && t.start <= openedAt + 400)
          .map((t) => ({ start: rel(t.start), dur: +t.dur.toFixed(1), scripts: (t.scripts ?? []).filter((s) => s.dur >= 20).map((s) => `${s.dur}ms ${s.fn || s.invoker} ${s.url.slice(-60)}`) })),
        longtasksTotal: longTasks.filter((t) => t.kind === 'longtask').length,
      })
    }
    // 按节点序号与事件先后判断，不比较墙钟间隔（间隔随机器负载漂）：
    //  - 窗口跟着的低通是载入屏之前已建的滤镜之后才建的（序号不小于 `before.length`），即不是 duck 的低通；
    //  - 开窗口那一刻页面里恰好建了「这一对」为止的滤镜（低通序号 + 2 个）：窗口是紧跟着这一对建出来才开的，不是在更早的事件上开的。
    expect(freeze.window!.lowIndex, '窗口跟着的低通排在 duck 的低通之后（序号不小于载入屏之前已建的滤镜数）').toBeGreaterThanOrEqual(before.length)
    expect(freeze.window!.nodesAtOpen, '开窗口时页面里已建的滤镜恰是到扫频那一对为止（低通序号 + 2）').toBe(freeze.window!.lowIndex + 2)
    expect(inWindow.length, '窗口里读到至少两条读数（窗口若开在更早的 duck 低通上，进载入屏时早已过期，这里一条都没有）').toBeGreaterThanOrEqual(2)
    expect(
      inWindow.every((s) => s.low!.ctxSec === s.low!.createdSec),
      '扫频那一对建出来之后的头 180 ms：`ctx.currentTime` 的读数停在低通建出来时的值（冻结窗口开在这一对上）',
    ).toBe(true)
    expect(lows[lows.length - 1]!.low!.ctxSec - firstLow.low!.createdSec, '窗口之后时钟照常前进').toBeGreaterThan(0.3)
    expect(errors).toEqual([])
    // 拔线：`loader16b.ts` 的冻结窗口改回开在第一个 `createBiquadFilter`（duck 的低通，选歌页进场就建了）→ 记录里 `lowIndex` 不再是扫频那个低通的序号（离线 harness 实测 -1，小于
    //   `before.length`），「序号不小于已建滤镜数」红；窗口在进载入屏前几秒就过期，`inWindow` 为空，「至少两条读数」红。离线 harness 用假 Web Audio 把真探针与变异探针各跑一遍：
    //   真探针 lowIndex=1、nodesAtOpen=3 全过，变异探针 lowIndex=-1 红（`.tmp/28b-run/e10-harness.tmp.mts`）。浏览器里没另开变异副本。
  })
})
