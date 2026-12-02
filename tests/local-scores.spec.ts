import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { clickUnlessSelected } from './helpers/songSelect43o'

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

function buildOsu(version: string, setId: number, circles: CircleFixture[] = CIRCLES): string {
  const objects = circles.map((c) => `${c.x},${c.y},${c.timeMs},${c === circles[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:29 号票 本地成绩
TitleUnicode:29 号票 本地成绩
Artist:29-agent
ArtistUnicode:29-agent
Creator:29-agent
Version:${version}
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
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'song.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 完美演奏一局：导入谱面 → 开始 → 精确点击全部命中圈 → 等结算页出现。
 *
 * 02b 号票收口轮（2026-09-23）：原先自己实现的"rAF 轮询 __owCurrentTrackTimeMs() 等到命名时刻
 * 再点击"手法与 `gameplay-osu-tracer.spec.ts`/`results-screen.spec.ts` 曾经的写法完全同形，
 * 本文件里跟着它的 `expect(originalRankText).toBe('SS')`（第 135 号测试）同样精确到 Great 级别，
 * 同样会在 GPU 并发争用下把点击落点判晚。改用两处已经收口的共用实现
 * `playCirclesPreciselyUntilTimedIn()`（`tests/helpers/gameplayReady.ts`，前进式确定性 seek +
 * 先证明再算数 + 经选歌页整局重开，详见该函数头注释）。 */
async function playOnePerfectRound(
  page: import('@playwright/test').Page,
  testInfo: import('@playwright/test').TestInfo,
  circles: CircleFixture[] = CIRCLES,
): Promise<void> {
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  // 与夹具 OverallDifficulty:0 一致，不手写常量——见 difficultyRanges.ts GREAT_WINDOW_RANGE。
  const greatWindowMs = odToHitWindows(0).great
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: greatWindowMs - 15 })

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

async function selectFirstDifficulty(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局
  await page.getByTestId('start-difficulty').first().waitFor({ state: 'visible' })
}

test('打完一局后排行榜标签能看到这条成绩，点击可重放且判定结果与原局一致', { tag: '@gpu' }, async ({ page }) => {
  // #17 PR-1：结算页数字要滚 3 s 多才到终值，每次等滚完（`waitForResultsSettled`）都加这一段；原来的 30 s 总时限不够。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const osz = buildOsz(buildOsu('Round1', 900101))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'round1.osz', mimeType: 'application/octet-stream', buffer: osz })
  await selectFirstDifficulty(page)

  // 打之前：排行榜标签是空态。
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await page.getByTestId('details-tab').click()

  await playOnePerfectRound(page, test.info())
  // #17 PR-1：分数、准确率、判定计数从 0 滚到终值，等滚完再读。
  await waitForResultsSettled(page)
  const originalScoreText = await page.getByTestId('results-score').textContent()
  const originalRankText = await page.getByTestId('results-rank').textContent()
  const originalAccuracyText = await page.getByTestId('results-accuracy').textContent()
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel.StartHidden`，`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  // 30 号票：这些统计之后在成绩详情页由回放重新算出，必须与原局结算页逐项一致。
  const originalUrText = await page.getByTestId('results-unstable-rate').textContent()
  const originalGreatText = await page.getByTestId('results-breakdown-count-great').textContent()
  const originalAvgErrorText = await page.getByTestId('results-average-error').textContent()
  // 完美演奏——弱断言"两边一致"不足以防住"两边同时错"（CLAUDE.md 记录的教训），这里先钉死一个
  // 具体的非零下限：4 个圆圈全部 300 分内命中，总分不可能是 0 或退化值。
  expect(Number(originalScoreText!.replace(/,/g, ''))).toBeGreaterThan(100_000)
  // 结算页展示层把非银色 `ScoreRank.X` 渲染成文本 "SS"（`src/screens/resultsRank.ts`
  // `computeRankDisplay` 的 `case ScoreRank.X: return { text: 'SS', ... }`，`Results.svelte:135-137`
  // 直接渲染 `rankDisplay.text`）——这里断言的是结算页真正会显示的文本，不是内部枚举名。
  expect(originalRankText).toBe('SS')

  // 303：统计面板还开着，返回键先收面板（官方 `ResultsScreen.OnBackButton`，`:427-436`）：先收起它，再返回选歌页。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeHidden()
  await page.getByTestId('results-back').click()
  await selectFirstDifficulty(page)
  await page.getByTestId('ranking-tab').click()

  await expect(page.getByTestId('score-empty')).not.toBeVisible()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await expect(page.getByTestId('score-total')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('score-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('score-accuracy')).toHaveText(originalAccuracyText!)

  // 点击重放：判定结果必须与原局逐字段一致，不是"看起来差不多"。
  // 第 3 次终态核实（opus，2026-09-23）K1：观看回放是另一次真正的跨局边界（新的 `Gameplay`
  // 挂载，`loadTrack()` 重新 decode 出全新的 `AudioBuffer` 对象）——`playOnePerfectRound` 那一局
  // 的主音轨此刻已经 stop() 过，这里不先 reset 的话 `trackTime.ts` 现在会显式抛错（见该文件
  // 「第 3 次终态核实」K1 段），不是像旧版本那样静默给错数字。本用例不读 `__owCurrentTrackTimeMs()`，
  // 之前能侥幸不报错纯属旧实现的静默容忍，不是真的不需要跨这道边界。
  // 30 号票：点卡片先进成绩详情页，统计由回放重新算出，与原局结算页逐项一致（总分 / 评级 / 准确率 / 最大连击 / 判定计数 / UR / 平均偏差）。
  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('results-score')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('results-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('results-accuracy')).toHaveText(originalAccuracyText!)
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '4')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText(originalGreatText!)
  // 303：详情页是新的结算页实例，统计面板默认隐藏：先点卡展开（原值：统计随页出现即可见 → 新值：先点卡）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText(originalUrText!)
  await expect(page.getByTestId('results-average-error')).toHaveText(originalAvgErrorText!)

  // 从详情页的「回放」进回放，放完的结算页同样一致。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await waitForResultsSettled(page)
  await expect(page.getByTestId('results-score')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('results-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('results-accuracy')).toHaveText(originalAccuracyText!)
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '4')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
