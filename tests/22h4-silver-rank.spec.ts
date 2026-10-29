// 22h-4：E5（银色评级：HD / FL / CO / FI 打出 X 或 S 时，结算页与本地排行榜的行都是银色）。
//
// 契约（票面「裁定」第 1 条、「补充裁定二」）：官方 `ModHidden.AdjustRank`（`ModHidden.cs:23-36`）与 `ModFlashlight.AdjustRank`（`ModFlashlight.cs:64-77`）逐字相同，都把 X、S 升成银色；
// `ManiaModCover` / `ManiaModFadeIn` 经基类继承同一条。本仓的触发集合在 `src/scoring/rank.ts` 的 `SILVER_RANK_MODS` / `hasSilverRankMod`；
// 两处调用点（22h-4 改）：`src/App.svelte` 的 `handleFinish`（结算页）与 `src/scores/LeaderboardPanel.svelte` 的 `rankDisplayFor`（排行榜行）。
//
// 银色怎么认（46g 裁定补记，2026-10-28）：字母照官方 `DrawableRank.GetRankLetter`（`DrawableRank.cs:70-84`）只有 SS、S，银色只换颜色。
// 所以银色靠三样一起认：`data-rank` 是枚举名 XH / SH（`scoreRankName`）；字母是 SS（XH）或 S（SH）；颜色是对应的银色令牌 `--rank-xh` / `--rank-sh`。
// 颜色读的是：结算页圈心字母的光晕层 `results-rank-glow`（`style:color` 就是 `var(--rank-*)`），排行榜读评级色块 `.lb-grade` 的底色。
//
// 测量：真实面板点芯片 → 打一局完美演奏 → 读结算页 `results-rank`；再回选歌页、打开排行榜，读这一局那一行的 `score-rank`。
//   * 完美演奏的做法与 `results-screen.spec.ts`、`local-scores.spec.ts` 相同：`playCirclesPreciselyUntilTimedIn`（前进式 seek 到每个物件的名义时刻再派发真实点击 / 按键，
//     派发时刻超出半窗就整局重开，重开后用 `reapplyChips` 把 mod 点回去）；
//   * 对照（nomod）：完美演奏的 `data-rank` 是 X、字母 SS、颜色 `--rank-x`；S 级对照是 `data-rank` S、字母 S、颜色 `--rank-s`。字母分不出银色，所以对照要读 `data-rank`；
//   * 结算页与排行榜行各是一处调用点，用 `expect.soft` 让两处都被读到：只改一处的拔线会让对应的那一条红、另一条绿，能区分是哪一处；
//   * 夹具自造：6 个圆圈（osu!）、8 个单点音符（mania 4K），HP 0；
//   * mania 的半窗：OD 0 的 PERFECT 窗口 22.4 ms（官方 `ManiaHitWindows.PERFECT_WINDOW_RANGE`），留 10 ms 余量取 12 ms；osu! 的 GREAT 窗口 OD 0 是 80 ms（`OsuHitWindows.GREAT_WINDOW_RANGE`），余量 15 ms 取 65 ms。
//
// 拔线（第二段做）：两处调用点各自退回 `includes('HD') || includes('FL')`：CO、FI 两条的对应断言红（osu! HD / FL 与 mania HD / FL 在拔线前后都是绿的，它们是前提对照）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { playCirclesPreciselyUntilTimedIn, type PreciseActionTarget } from './helpers/gameplayReady'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { MANIA_KEY_CODES, beginPlay, maniaRankMap, osuRankMap, osuRankMapS, osuToCanvas, reapplyChips, stageBox } from './helpers/visibility22h4'

const OSU_MAX_OVERSHOOT_MS = 65
const MANIA_MAX_OVERSHOOT_MS = 12
const KEY_LETTERS = ['d', 'f', 'j', 'k'] as const

/** 一处读数：字母的文本、`data-rank`（枚举名）与颜色的计算值。结算页与排行榜行各一份。 */
interface RankReading {
  text: string
  dataRank: string
  colour: string
}

/** 颜色令牌在页面里解析出的计算颜色（和元素的 computed color 同一种格式，才能做字符串相等）。 */
async function tokenColour(page: Page, cssVar: string): Promise<string> {
  return page.evaluate((v: string) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${v})`
    document.body.append(probe)
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  }, cssVar)
}

/** 结算页：圈心字母的文本与 `data-rank`，颜色取光晕层（`style:color` 就是评级的 `var(--rank-*)`）。 */
async function readResultsRank(page: Page): Promise<RankReading> {
  return page.evaluate((): RankReading => {
    const el = document.querySelector('[data-testid="results-rank"]') as HTMLElement
    const glow = document.querySelector('[data-testid="results-rank-glow"]') as HTMLElement
    return { text: (el.textContent ?? '').trim(), dataRank: el.getAttribute('data-rank') ?? '', colour: getComputedStyle(glow).color }
  })
}

/** 排行榜行：字母的文本与 `data-rank`，颜色取评级色块（`.lb-grade` 的底色是 `var(--lb-rank)`）。 */
async function readLeaderboardRank(page: Page): Promise<RankReading> {
  return page.evaluate((): RankReading => {
    const el = document.querySelector('[data-testid="score-rank"]') as HTMLElement
    const block = el.closest('.lb-grade') as HTMLElement
    return { text: (el.textContent ?? '').trim(), dataRank: el.getAttribute('data-rank') ?? '', colour: getComputedStyle(block).backgroundColor }
  })
}

/** 银色的三样：`data-rank` 是 XH / SH；字母照官方是 XH→SS、SH→S；颜色是同名的银色令牌。 */
async function expectSilverReading(page: Page, reading: RankReading, what: string): Promise<void> {
  expect.soft(reading.dataRank, `${what}：data-rank 应为 XH 或 SH，实际「${reading.dataRank}」`).toMatch(/^(XH|SH)$/)
  const letter = reading.dataRank === 'SH' ? 'S' : 'SS'
  expect.soft(reading.text, `${what}：字母应为 ${letter}（官方 GetRankLetter），实际「${reading.text}」`).toBe(letter)
  expect
    .soft(reading.colour, `${what}：颜色应是 --rank-${reading.dataRank.toLowerCase()} 令牌`)
    .toBe(await tokenColour(page, `--rank-${reading.dataRank.toLowerCase()}`))
}

/** 不是银色的对照：`data-rank` 与颜色都是普通的 X / S，字母照常。 */
async function expectNotSilverReading(page: Page, reading: RankReading, rank: 'X' | 'S', what: string): Promise<void> {
  const letter = rank === 'X' ? 'SS' : 'S'
  expect(reading.dataRank, `${what}：不是银色，data-rank 应为 ${rank}`).toBe(rank)
  expect(reading.text, `${what}：字母`).toBe(letter)
  expect(reading.colour, `${what}：颜色应是 --rank-${rank.toLowerCase()} 令牌`).toBe(await tokenColour(page, `--rank-${rank.toLowerCase()}`))
}

async function playToResults(page: Page, testInfo: TestInfo, mode: 'osu' | 'mania', chips: readonly string[], setId: number): Promise<RankReading> {
  if (mode === 'osu') {
    const m = osuRankMap(setId)
    await beginPlay(page, m.osz, m.name, chips, false)
    const stage = await stageBox(page)
    const targets: PreciseActionTarget[] = m.targets.map((c) => {
      const p = osuToCanvas(stage, c.x, c.y)
      return { kind: 'click', timeMs: c.timeMs, clientX: stage.left + p.x, clientY: stage.top + p.y }
    })
    await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: OSU_MAX_OVERSHOOT_MS, beforeRestartClick: reapplyChips(chips) })
  } else {
    const m = maniaRankMap(setId)
    await beginPlay(page, m.osz, m.name, chips, false)
    const targets: PreciseActionTarget[] = m.targets.map((c) => ({ kind: 'key', timeMs: c.timeMs, code: MANIA_KEY_CODES[c.column]!, key: KEY_LETTERS[c.column]! }))
    await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: MANIA_MAX_OVERSHOOT_MS, beforeRestartClick: reapplyChips(chips) })
  }
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  return readResultsRank(page)
}

// ─── 对照与 S 级 ──────────────────────────────────────────────────────────────────────────────────────

/** 回选歌页、重新选中这张难度、打开排行榜，读唯一一行的评级。 */
async function leaderboardRank(page: Page): Promise<RankReading> {
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  return readLeaderboardRank(page)
}

for (const mode of ['osu', 'mania'] as const) {
  test(`E5 ${mode} nomod 对照：完美演奏的结算页与排行榜行都是 X（字母 SS，不是银色）`, async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    const resultsRank = await playToResults(page, testInfo, mode, [], mode === 'osu' ? -22481 : -22482)
    await expectNotSilverReading(page, resultsRank, 'X', '结算页：nomod 完美演奏')
    const rowRank = await leaderboardRank(page)
    await expectNotSilverReading(page, rowRank, 'X', '排行榜行：nomod 完美演奏')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

/**
 * S 级（不是 X）：14 个圆圈，最后一个故意晚 110 ms 点（OD 0 的 GREAT 窗口 80 ms、OK 窗口 140 ms ⇒ 判 OK）：13 个 GREAT + 1 个 OK。
 * 官方的名次按准确率分段（`ScoreProcessor.cs:34-39,559-573`：S ≥ 0.95）：准确率 = (300·14 − 200) / (300·14) = 0.9524 ≥ 0.95、没有 miss ⇒ S；
 * 12 个物件时一个 OK 只有 0.9444，是 A（第二段首次跑到的实际读数，夹具改 14 个的由来）。
 * nomod 显示 S（对照，证明这一局确实是 S），HD 显示银色 SH。半窗取 20 ms：点击落点在 [90, 130] ms 内，一定是 OK 而不是 GREAT。
 */
async function playSGrade(page: Page, testInfo: TestInfo, chips: readonly string[], setId: number): Promise<RankReading> {
  const m = osuRankMapS(setId)
  await beginPlay(page, m.osz, m.name, chips, false)
  const stage = await stageBox(page)
  const targets: PreciseActionTarget[] = m.targets.map((c) => {
    const p = osuToCanvas(stage, c.x, c.y)
    return { kind: 'click', timeMs: c.timeMs + (c.late ? 110 : 0), clientX: stage.left + p.x, clientY: stage.top + p.y }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: 20, beforeRestartClick: reapplyChips(chips) })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  return readResultsRank(page)
}

test('E5 osu S 级对照：nomod 的结算页与排行榜行是 S（data-rank S，字母 S，颜色 --rank-s）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  const resultsRank = await playSGrade(page, testInfo, [], -22483)
  await expectNotSilverReading(page, resultsRank, 'S', '结算页：nomod、13 GREAT + 1 OK')
  await expectNotSilverReading(page, await leaderboardRank(page), 'S', '排行榜行：nomod、13 GREAT + 1 OK')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E5 osu HD S 级：结算页与排行榜行都是银色 SH（data-rank SH，字母 S，颜色 --rank-sh）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  const resultsRank = await playSGrade(page, testInfo, ['hd'], -22484)
  testInfo.annotations.push({ type: '22h4-e5-osu-hd-s-results', description: `${resultsRank.dataRank} / ${resultsRank.text}` })
  expect.soft(resultsRank.dataRank, `结算页应是 SH，实际「${resultsRank.dataRank}」`).toBe('SH')
  await expectSilverReading(page, resultsRank, '结算页')
  const rowRank = await leaderboardRank(page)
  testInfo.annotations.push({ type: '22h4-e5-osu-hd-s-leaderboard', description: `${rowRank.dataRank} / ${rowRank.text}` })
  expect.soft(rowRank.dataRank, `排行榜行应是 SH，实际「${rowRank.dataRank}」`).toBe('SH')
  await expectSilverReading(page, rowRank, '排行榜行')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

const CASES: readonly { mode: 'osu' | 'mania'; chip: string; setId: number; note: string }[] = [
  { mode: 'osu', chip: 'hd', setId: -22471, note: '前提对照：拔线前后都应绿' },
  { mode: 'osu', chip: 'fl', setId: -22472, note: '前提对照：拔线前后都应绿' },
  { mode: 'mania', chip: 'hd', setId: -22473, note: '前提对照：拔线前后都应绿' },
  { mode: 'mania', chip: 'fl', setId: -22474, note: '前提对照：拔线前后都应绿' },
  { mode: 'mania', chip: 'co', setId: -22475, note: '22h-4 之前红（CO 不在旧集合里）' },
  { mode: 'mania', chip: 'fi', setId: -22476, note: '22h-4 之前红（FI 不在旧集合里）' },
]

for (const c of CASES) {
  test(`E5 ${c.mode} ${c.chip.toUpperCase()}：完美演奏的结算页与排行榜行都是银色评级（${c.note}）`, async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    const resultsRank = await playToResults(page, testInfo, c.mode, [c.chip], c.setId)
    testInfo.annotations.push({ type: `22h4-e5-${c.mode}-${c.chip}-results`, description: `${resultsRank.dataRank} / ${resultsRank.text}` })
    // 结算页（App.svelte 的调用点）。
    await expectSilverReading(page, resultsRank, '结算页')

    // 排行榜行（LeaderboardPanel.svelte 的调用点）：回选歌页、重新选中这张难度、打开排行榜。
    const rowRank = await leaderboardRank(page)
    testInfo.annotations.push({ type: `22h4-e5-${c.mode}-${c.chip}-leaderboard`, description: `${rowRank.dataRank} / ${rowRank.text}` })
    await expectSilverReading(page, rowRank, '排行榜行')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
