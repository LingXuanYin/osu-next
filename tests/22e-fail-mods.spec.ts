// 22e-3：失败条件类 mod（NF / SD / PF）与 EZ 额外命的端到端，从真实入口进：首页 → 选歌 → 面板点芯片 → 游玩。
//
// 契约（票面「验收条件」「勘误」「第一段审查」裁定 2、「22e-2a 审查」裁定 5、「22e-2b 审查」裁定 1、2、4）：
//   - NF：`ModNoFail.cs:30` `PerformFail() => false`，血量归零不失败。
//   - SD：`ModSuddenDeath.cs:26-28`，单次 miss 即失败；默认 Restart 关（`ModFailCondition.cs:16-17`），失败演出照常。
//   - PF：`ModPerfect.cs:28-33`，非最高判定即失败；默认 Restart 开，失败那一帧不跑失败演出、不放失败音效、直接重开（`Player.cs:988-1005`）。
//     mania 的 PF（`ManiaModPerfect.cs:17-27`）：默认 Great 不失败，Good 及以下失败。
//   - EZ 额外命：`ModEasyWithExtraLives.cs:19-69`，默认 2 条命；`retries == 0` 才真失败，否则回满血、扣一条命。
//   - 面板：NF / SD / PF 两两互斥；AC 与 NF、AC 与 PF 互斥，SD 与 AC 可以同开；选中顺序是「其余按面板顺序，新加的在最后」。
//   - 回放里的 PF：`ReplayPlayer.cs:55-69` 的门，帧用完之后才放行失败；放行之后走回放失败指示器，不重开（27-2）。
//
// 读数全是真实状态：`__owGameplayRuleset().getScoreState()`、`__owLiveFailProbe()`、`data-play-state`、`__owReplayFailState()`、面板芯片的 `.active`、底栏摘要。
// 夹具与读数在 `tests/helpers/failMods22e.ts`。判定窗（官方）：osu! OD 0 ⇒ GREAT 80 / OK 140 / MEH 200 ms；mania OD 0 ⇒ PERFECT 22.4 / GREAT 64 / GOOD 97 ms。
//
// 每条用例末尾的「拔线」注释写明：去掉哪一处接线，哪条断言会红。这是按代码推出的预期，没有另建变异副本实跑
// （CLAUDE.md「计划与流程」：拔线即红由 /tdd 的先红后绿满足）；本 spec 写在 22e-2a、2b 的实现之后，第一次整份跑就是全绿，没有观察到先红。

import { test, expect } from '@playwright/test'
import { HitResult } from '../src/scoring/hitResult.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods } from './helpers/songSelect43d'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import {
  MANIA_KEY_CODES,
  beginPlay,
  chipActive,
  circleRow,
  clickAt,
  countRefills,
  footerModSequence,
  installRunSampler,
  liveFailProbe,
  maniaMap,
  osuMap,
  playState,
  pressFrames,
  pressKeyAt,
  readFailedRuns,
  readReplayFail,
  readRuleset,
  readRunSamples,
  seedReplay,
  stopRunSampler,
  type RunSample,
} from './helpers/failMods22e'

/** 第一个与第二个圆之间的点击偏差上限：Great 窗 80 ms 内留足余量；OK 窗 [80, 140] 里取 110，上下各留 30，所以 15 ms 的落点误差不会改判。 */
const ON_TIME_MS = 15

/** E2、E4 共用：HP 5、OD 0，五个圆间隔 1 s。第一个点 Great（不触发任何失败条件），第二个按用例决定。 */
const HIT_CIRCLES = [
  { x: 100, y: 100, timeMs: 2000 },
  { x: 400, y: 300, timeMs: 3000 },
  { x: 250, y: 200, timeMs: 4000 },
  { x: 100, y: 300, timeMs: 5000 },
  { x: 400, y: 100, timeMs: 6000 },
] as const

const hitMap = (setId: number, title: string) => osuMap({ setId, title, hp: 5, od: 0, circles: HIT_CIRCLES, audioMs: 9000 })

/** E1、E3 共用：HP 10，一个都不点，血量会被自动 miss 与被动掉血打到 0。 */
const lowHpMap = (setId: number, title: string, count: number) => osuMap({ setId, title, hp: 10, od: 5, circles: circleRow(count, 1500, 300), audioMs: 1500 + count * 300 + 3000 })

const stateNames = (log: readonly RunSample[]): string[] => log.map((s) => s.state ?? 'null')

test.describe('22e-3 失败条件类 mod（端到端）', () => {
  test.setTimeout(120_000)

  test('E1 NF：血量归零之后判定照常进行，不失败、不出失败层，打完进结算页', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = lowHpMap(-22501, '22e E1 NF', 24)
    await beginPlay(page, m.osz, m.name, ['nf'], false)
    await installRunSampler(page)

    await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    test.info().annotations.push({ type: '22e-e1-states', description: [...new Set(stateNames(log))].join(',') })

    // 前提：血量真的到过 0，而且到 0 之后还有判定在进行（不是打完最后一个才到 0）。
    const zeroAt = log.findIndex((s) => s.health !== null && s.health <= 0)
    expect(zeroAt, '血量应当到过 0（否则这条证明不了 NF）').toBeGreaterThanOrEqual(0)
    const judgedAtZero = log[zeroAt]!.judged!
    const judgedMax = Math.max(...log.map((s) => s.judged ?? 0))
    test.info().annotations.push({ type: '22e-e1-judged', description: `归零时已判 ${judgedAtZero}，之后最多判到 ${judgedMax}` })
    expect(judgedMax, '血量归零之后判定应当继续').toBeGreaterThanOrEqual(judgedAtZero + 3)

    // 本题：从头到尾没有失败，没有失败演出，没有失败层。
    expect(log.some((s) => s.hasFailed === true), 'hasFailed 不应为真').toBe(false)
    expect(log.some((s) => s.state === 'failing' || s.state === 'failed' || s.state === 'restarting'), `状态不应进失败：${[...new Set(stateNames(log))].join(',')}`).toBe(false)
    expect(log.some((s) => s.failMenu), '失败层不应出现').toBe(false)
    expect(Math.max(...log.map((s) => s.soundStarts ?? 0)), '失败音效不应起播').toBe(0)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`failMods.ts` 的 `attachFailMods` 不为 NF 挂 `noFailVeto` ⇒ 血量归零的那次判定就失败，状态进 failing，`hasFailed` 为真、失败层出现，这里红。
  })

  test('E2 SD（Restart 关）：打出一个 miss 立即失败，失败音效与失败演出照常', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = hitMap(-22502, '22e E2 SD')
    await beginPlay(page, m.osz, m.name, ['sd'], false)
    await installRunSampler(page)

    // 第一个圆点 Great：SD 只看 miss，不因别的判定失败。
    await clickAt(page, HIT_CIRCLES[0], HIT_CIRCLES[0].timeMs, ON_TIME_MS)
    await expect.poll(() => readRuleset(page).then((r) => r.judgedCount)).toBe(1)
    const afterHit = await readRuleset(page)
    expect(afterHit.hits.map((h) => h.result), '第一个圆应是 Great').toEqual([HitResult.Great])
    expect(afterHit.hasFailed).toBe(false)
    expect(await playState(page)).toBe('playing')

    // 第二个圆不点：它自动 miss，SD 立即失败，进失败演出。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
    const probe = await liveFailProbe(page)
    const r = await readRuleset(page)
    test.info().annotations.push({ type: '22e-e2-fail', description: `health=${r.health} judged=${r.judgedCount} failTimeMs=${r.failTimeMs} soundStarts=${probe.soundStarts}` })
    expect(r.hasFailed).toBe(true)
    expect(r.hits.map((h) => h.result), 'Great 之后只有这一个 miss').toEqual([HitResult.Great, HitResult.Miss])
    expect(r.health, '血量没归零：失败的原因是 miss，不是血量').toBeGreaterThan(0)
    // SD 默认 Restart 关：失败演出照常——失败音效起播 1 次、演出开始时刻有值。
    expect(probe.soundStarts).toBe(1)
    expect(probe.sequenceStartedAtMs).not.toBeNull()
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    expect(Math.max(...log.map((s) => s.run ?? 0)), '没有重开').toBe(1)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`attachFailMods` 不为 SD 挂 `suddenDeathCondition` ⇒ 第二个圆 miss 后不失败、状态不进 failing，`toHaveAttribute('failing')` 超时，这里红。
  })

  test('E3 EZ 额外命：血量归零两次都回满血继续，第三次才失败', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = lowHpMap(-22503, '22e E3 EZ', 60)
    await beginPlay(page, m.osz, m.name, ['ez'], false)
    await installRunSampler(page)

    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 60_000 })
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    const refills = countRefills(log)
    const r = await readRuleset(page)
    test.info().annotations.push({ type: '22e-e3', description: `refills=${refills} judged=${r.judgedCount} failTimeMs=${r.failTimeMs} health=${r.health}` })
    // 一个都不点，血量只会降；向上跳只有额外命的回满血。默认 2 条命：两次回满，第三次归零才失败。
    expect(refills, '回满血恰好两次').toBe(2)
    expect(r.hasFailed).toBe(true)
    expect(r.health, '失败时血量在 0').toBeLessThanOrEqual(0)
    // 前两次归零没有失败：进 failing 之前没有 hasFailed 的样本，状态也只有 playing。
    const failingAt = log.findIndex((s) => s.state === 'failing')
    expect(failingAt).toBeGreaterThan(0)
    const before = log.slice(0, failingAt)
    expect(before.some((s) => s.hasFailed === true), '第三次之前 hasFailed 不应为真').toBe(false)
    expect(new Set(stateNames(before)), '第三次之前状态一直是 playing').toEqual(new Set(['playing']))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`attachFailMods` 的 EZ 分支不挂 `extraLivesVeto` ⇒ 第一次归零就失败：refills 为 0，这里红。
  })

  test('E4 PF（Restart 开）：打出一个非最高判定，不出失败层与失败音效，直接重开', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = hitMap(-22504, '22e E4 PF')
    await beginPlay(page, m.osz, m.name, ['pf'], false)
    await installRunSampler(page)

    // 第一个圆点 Great（最高判定）：PF 不失败，不重开。
    await clickAt(page, HIT_CIRCLES[0], HIT_CIRCLES[0].timeMs, ON_TIME_MS)
    await expect.poll(() => readRuleset(page).then((r) => r.judgedCount)).toBe(1)
    const afterGreat = await readRuleset(page)
    expect(afterGreat.hits.map((h) => h.result)).toEqual([HitResult.Great])
    expect(afterGreat.hasFailed, 'Great 是最高判定，PF 不失败').toBe(false)
    expect(await playState(page)).toBe('playing')
    expect(Math.max(...(await readRunSamples(page)).map((s) => s.run ?? 0)), 'Great 之后没有重开').toBe(1)

    // 第二个圆晚 110 ms 点：OK 窗 (80, 140] ⇒ OK，不是最高判定 ⇒ PF 失败，失败即重开。
    const overshoot = await clickAt(page, HIT_CIRCLES[1], HIT_CIRCLES[1].timeMs + 110, ON_TIME_MS)
    test.info().annotations.push({ type: '22e-e4-click', description: `第二个圆晚 110 ms 点，落点偏差 ${overshoot.toFixed(1)} ms` })
    await expect
      .poll(async () => (await readRunSamples(page)).some((s) => (s.run ?? 0) >= 2 && s.state === 'playing'), { timeout: 20_000, message: '应当换了一台 ruleset 并回到 playing（重开）' })
      .toBe(true)
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    const names = [...new Set(stateNames(log))].join(',')
    test.info().annotations.push({ type: '22e-e4-states', description: names })
    // 第一台 ruleset：失败发生了（产品读到过它的 hasFailed 为真），但没有走失败演出。
    // 不用采样序列证明这一条：失败即重开在同一帧里读到失败、派发重开、卸载这一局（16d），定时采样落不进这一小段（见 `installRunSampler`）。
    expect(await readFailedRuns(page), '第一局确实失败过（hasFailed 为真）').toContain(1)
    expect(log.some((s) => s.state === 'failing' || s.state === 'failed'), `不应进失败演出：${names}`).toBe(false)
    expect(log.some((s) => s.failMenu), '失败层不应出现').toBe(false)
    expect(Math.max(...log.map((s) => s.soundStarts ?? 0)), '失败音效不应起播').toBe(0)
    expect(log.some((s) => s.sequenceStartedAtMs !== null), '失败演出开始时刻应当为空').toBe(false)
    // 重开之后是新的一局：回到 loading 再到 playing，新 ruleset 从 0 个判定开始。
    const secondRun = log.filter((s) => s.run === 2)
    expect(secondRun[0]!.judged, '新一局从 0 个判定开始').toBe(0)
    expect(secondRun[0]!.hasFailed).toBe(false)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`failMods.ts` 的 `restartOnFail()` 恒返回 false ⇒ 失败走演出：状态进 failing、失败音效起播 1 次、失败层出现，这里红。
  })

  test('E5 mania 的 PF：打 Great 不失败，打 Good 重开', async ({ page }) => {
    const errors = collectPageErrors(page)
    const taps = [
      { column: 0, timeMs: 2000 },
      { column: 1, timeMs: 4000 },
      { column: 2, timeMs: 6000 },
      { column: 3, timeMs: 8000 },
    ]
    const m = maniaMap({ setId: -22505, title: '22e E5 mania PF', hp: 5, od: 0, taps, audioMs: 12000 })
    await beginPlay(page, m.osz, m.name, ['pf'], false)
    await installRunSampler(page)

    // 第一个音符晚 40 ms：PERFECT 窗 22.4 < 40 < GREAT 窗 64 ⇒ Great。mania 的 PF 默认 Great 不失败（`ManiaModPerfect.cs:22-24`）。
    const o1 = await pressKeyAt(page, { code: MANIA_KEY_CODES[0], key: 'd' }, taps[0]!.timeMs + 40, 12)
    await expect.poll(() => readRuleset(page).then((r) => r.judgedCount)).toBe(1)
    const afterGreat = await readRuleset(page)
    test.info().annotations.push({ type: '22e-e5-great', description: `落点偏差 ${o1.toFixed(1)} ms，命中偏移 ${afterGreat.hits[0]!.offsetMs.toFixed(1)} ms` })
    expect(afterGreat.hits.map((h) => h.result), '第一个音符应是 Great').toEqual([HitResult.Great])
    expect(afterGreat.hasFailed, 'mania 的 PF：Great 不失败').toBe(false)
    expect(await playState(page)).toBe('playing')
    expect(Math.max(...(await readRunSamples(page)).map((s) => s.run ?? 0)), 'Great 之后没有重开').toBe(1)

    // 第二个音符晚 80 ms：GREAT 窗 64 < 80 < GOOD 窗 97 ⇒ Good，低于 Great ⇒ PF 失败，失败即重开。
    const o2 = await pressKeyAt(page, { code: MANIA_KEY_CODES[1], key: 'f' }, taps[1]!.timeMs + 80, 12)
    test.info().annotations.push({ type: '22e-e5-good', description: `落点偏差 ${o2.toFixed(1)} ms` })
    await expect
      .poll(async () => (await readRunSamples(page)).some((s) => (s.run ?? 0) >= 2 && s.state === 'playing'), { timeout: 20_000, message: '应当换了一台 ruleset 并回到 playing（重开）' })
      .toBe(true)
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    expect(await readFailedRuns(page), '第一局确实失败过（产品读到过它的 hasFailed 为真，理由同 E4）').toContain(1)
    expect(log.some((s) => s.state === 'failing' || s.state === 'failed'), '不应进失败演出').toBe(false)
    expect(log.some((s) => s.failMenu), '失败层不应出现').toBe(false)
    expect(Math.max(...log.map((s) => s.soundStarts ?? 0)), '失败音效不应起播').toBe(0)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`failMods.ts` 的 `perfectCondition('mania')` 把 Great 也算失败（去掉 `result.type < HitResult.Great` 那一支，改成 `result.type !== result.maxResult`）
    //       ⇒ 第一个音符 Great 就重开：`afterGreat.hasFailed` 为真，这里红。
  })

  test('E6 面板互斥：NF 与 SD 互斥，AC 与 NF、PF 互斥，SD 与 AC 可以同开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const m = hitMap(-22506, '22e E6 panel')
    await page.getByTestId('osz-file-input').setInputFiles({ name: `${m.name}.osz`, mimeType: 'application/octet-stream', buffer: m.osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await openSongSelectMods(page)
    const active = async (): Promise<string[]> => {
      const out: string[] = []
      for (const a of ['NF', 'SD', 'PF', 'AC']) if (await chipActive(page, a)) out.push(a)
      return out
    }

    await page.getByTestId('mod-chip-nf').click()
    await expect(page.getByTestId('mod-chip-nf')).toHaveClass(/active/)
    expect(await active()).toEqual(['NF'])

    // 开 NF 后点 SD：NF 被移除。
    await page.getByTestId('mod-chip-sd').click()
    await expect(page.getByTestId('mod-chip-sd')).toHaveClass(/active/)
    expect(await active(), 'NF 与 SD 互斥').toEqual(['SD'])

    // 点 PF：SD 被移除（NF、SD、PF 两两互斥）。
    await page.getByTestId('mod-chip-pf').click()
    await expect(page.getByTestId('mod-chip-pf')).toHaveClass(/active/)
    expect(await active(), 'SD 与 PF 互斥').toEqual(['PF'])

    // 开 AC：PF 被移除（AC 与 PF 互斥）。
    await page.getByTestId('mod-chip-ac').click()
    await expect(page.getByTestId('mod-chip-ac')).toHaveClass(/active/)
    expect(await active(), 'AC 与 PF 互斥').toEqual(['AC'])

    // 开 AC 后点 NF：AC 被移除（AC 与 NF 互斥）。
    await page.getByTestId('mod-chip-nf').click()
    await expect(page.getByTestId('mod-chip-nf')).toHaveClass(/active/)
    expect(await active(), 'AC 与 NF 互斥').toEqual(['NF'])

    // SD 与 AC 可以同开：先 SD（顶掉 NF），再 AC（SD 留着）。
    await page.getByTestId('mod-chip-sd').click()
    await page.getByTestId('mod-chip-ac').click()
    await expect(page.getByTestId('mod-chip-ac')).toHaveClass(/active/)
    expect(await active(), 'SD 与 AC 不互斥').toEqual(['SD', 'AC'])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`catalogue.ts` 的 `toggleModInGroups` 只取第一个含该 acronym 的组（把 `for (const group of groups)` 改成 `groups.find(...)`）
    //       ⇒ AC 同属 [EZ,AC]、[AC,NF]、[AC,PF] 三组，只有第一组生效，AC 与 PF 或 AC 与 NF 不再互斥：这里红。
  })

  test('E7 选中顺序：先 NF、再 EZ、最后 HT，底栏显示 EZ NF HT', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const m = hitMap(-22507, '22e E7 order')
    await page.getByTestId('osz-file-input').setInputFiles({ name: `${m.name}.osz`, mimeType: 'application/octet-stream', buffer: m.osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await openSongSelectMods(page)

    await page.getByTestId('mod-chip-nf').click()
    await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('NF')
    // 新加的在最后：NF 先选，EZ 后选，第二步之后是 NF EZ。
    await page.getByTestId('mod-chip-ez').click()
    await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('NF EZ')
    expect(await footerModSequence(page)).toEqual(['NF', 'EZ'])
    // 再点 HT：其余按面板顺序（EZ 在 NF 前），新加的 HT 在最后。
    await page.getByTestId('mod-chip-ht').click()
    await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('EZ NF HT')
    expect(await footerModSequence(page)).toEqual(['EZ', 'NF', 'HT'])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`toggleModInGroups` 不再按 `panelOrder` 排其余的（把 `inPanelOrder(current.filter(...))` 改回 `current.filter(...)`，即点击先后）
    //       ⇒ 第三步是 NF EZ HT，这里红。
  })

  test('E8 回放里的 PF：帧在一个非最高判定之前用完，观看时不重开，走回放失败指示器', async ({ page }) => {
    const errors = collectPageErrors(page)
    // 夹具：20 个圆，全部在 (256,192)，从 1000 ms 起每 200 ms 一个。回放只在 1000 ms 点中第一个圆（Great，帧到 1050 ms 为止）。
    // 第二个圆（1200 ms）没有输入，自动 miss ⇒ PF 条件成立；此时帧已用完（1050 < 处理时刻），回放的门放行 ⇒ 失败。
    const m = osuMap({ setId: -22508, title: '22e E8 replay PF', hp: 5, od: 5, circles: circleRow(20, 1000, 200), audioMs: 8000 })
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `${m.name}.osz`, mimeType: 'application/octet-stream', buffer: m.osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await seedReplay(page, pressFrames(1000, 256, 192), ['PF'])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await waitForGameplayPlaying(page)
    await installRunSampler(page)

    await expect.poll(async () => (await readReplayFail(page)).visible, { timeout: 30_000, message: '回放失败指示器应当出现' }).toBe(true)
    const fail = await readReplayFail(page)
    const r = await readRuleset(page)
    test.info().annotations.push({ type: '22e-e8', description: `failTimeMs=${fail.failTimeMs} hasFailed=${r.hasFailed} 判定=${r.hits.map((h) => h.result).join(',')}` })
    expect(r.hasFailed).toBe(true)
    expect(r.hits[0]!.result, '回放里第一个圆是 Great').toBe(HitResult.Great)
    expect(fail.failTimeMs!, '门：帧用完（1050 ms）之后才放行').toBeGreaterThanOrEqual(1050)
    expect(fail.failTimeMs!, '失败来自 PF（第二个圆 miss），早于 HP 归零的时刻').toBeLessThan(2000)
    // 不重开：同一台 ruleset、状态一直是 playing，没有失败层。
    await stopRunSampler(page)
    const log = await readRunSamples(page)
    expect(new Set(log.map((s) => s.run).filter((v) => v !== null)), '观看时不重开（ruleset 没换）').toEqual(new Set([1]))
    expect(new Set(stateNames(log)), '状态一直是 playing').toEqual(new Set(['playing']))
    expect(log.some((s) => s.failMenu), '失败层不应出现').toBe(false)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`Gameplay.svelte` 的 `loop()` 里把 `if (!isWatching && scoreState?.hasFailed) dispatch({ type: 'fail' })`
    //       改成 `if ((!isWatching || restartOnFail(effectiveMods)) && scoreState?.hasFailed)` ⇒ 回放里 PF 失败也重开：ruleset 换了、状态出现 loading，这里红。
  })
})
