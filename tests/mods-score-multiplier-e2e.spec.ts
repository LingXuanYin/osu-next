// 22b 号票验收条件 4：从真实入口出发——选歌页勾 DT，开始，精确点满全部圆圈，结算页分数与本地
// 排行榜记录都等于「同谱 nomod 分数 × 官方倍率」。倍率数值取自 `src/scoring/modScoreMultiplier.test.mts`
// 的 11 号票 golden 表（osu! DT = 1.23，speedChange 默认 1.5），不自己再算一遍。
//
// 精确点击手法照抄 `tests/local-scores.spec.ts` 的 `playOnePerfectRound`：用
// `__owCurrentTrackTimeMs()`（谱面时间）调度点击，DT 只改音频/时钟播放速率、不改谱面时间轴，
// 因此同一份「按谱面时间调度的点击序列」在 nomod 与 DT 两局都能打出满连击、零失误——分数差异
// 只可能来自倍率是否真的接进了 `ScoreProcessor`，不会被点击精度的误差污染。
//
// 这条在接线被拔掉时必须红：若 `Gameplay.svelte` 不再把 `mods` 传给 `ruleset.loadBeatmap()`，
// 或某个 ruleset 不再调用 `setScoreMultiplier`，DT 局分数会退化成与 nomod 相同——直接撞上
// 下面「DT 分数不等于 nomod 分数」与「DT 分数 = nomod × 1.23（四舍五入到偶数取整）」两条断言。
//
// 43o 改动（原因码 C2：按导入文件名定位 `beatmap-row`；见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// 默认结构下集内难度面板不显示文件名，库里的谱面先是集合面板。「这份文件导入出来的那一条已经进列表」改成按集合标题等集合面板出现
// （两份谱面的标题互不相同，见 `buildOsu` 的 Title），开局改成 `selectDifficulty` 选中那个难度之后再开。
// 防「开错另一份谱面」的目的不变（02c / DEBTS D78）：开的是刚选中的、标题与难度名都唯一的那一行。
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { difficultyRow, selectDifficulty, setPanel } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

// osu! TestMultipliers 官方 golden：DT 默认 speedChange=1.5 → 1.23x（`modScoreMultiplier.test.mts:103`）。
const DT_MULTIPLIER = 1.23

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

function buildOsu(version: string, setId: number): string {
  const objects = CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  // Title 按 version 区分（不是共享同一首歌的两份难度）：本地排行榜按歌曲分组，
  // nomod/DT 两局要落进互不相干的两条记录，同 Title 会把它们并进同一组，score-row 数量就分不清。
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:22b 号票 分数倍率端到端 ${version}
TitleUnicode:22b 号票 分数倍率端到端 ${version}
Artist:22b-agent
ArtistUnicode:22b-agent
Creator:22b-agent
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

function buildOsz(osuText: string, fileName: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 每份导入文件对应的集合标题与难度名（`buildOsu` 里 Title 带 version，所以两份互不相同）。 */
const FIXTURE_OF: Record<string, { set: string; version: string }> = {
  'nomod.osz': { set: '22b 号票 分数倍率端到端 Nomod', version: 'Nomod' },
  'dt.osz': { set: '22b 号票 分数倍率端到端 DT', version: 'DT' },
}

/**
 * 某份导入文件对应的集合面板（标题唯一）。不用 `getByTestId('start-difficulty').first()`：库里已有别的谱面时，它在新导入的这一份进列表之前
 * 指的是旧的那一份。
 */
function setImportedFrom(page: import('@playwright/test').Page, filename: string) {
  return setPanel(page, FIXTURE_OF[filename]!.set)
}

/** 按谱面时间精确点满全部圆圈；照抄 `tests/local-scores.spec.ts` 的 `playOnePerfectRound`。 */
async function playOnePerfectRound(page: import('@playwright/test').Page, filename: string): Promise<void> {
  // `installTrackTimeCapture` 的闩锁只记第一次 `start()`——多局测试必须在每局开始前重新武装，
  // 否则第二局读到的 track time 早已越过整张谱，点击全部落空（见 `tests/helpers/trackTime.ts`
  // 头注释与 `tests/results-screen.spec.ts` 的用法）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())

  await closeSongSelectMods(page) // 模组浮层开着会盖住列表，先收起再选难度（勾选的模组保留）
  await selectDifficulty(page, FIXTURE_OF[filename]!)
  const startButton = difficultyRow(page, FIXTURE_OF[filename]!.version).getByTestId('start-difficulty')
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
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  await page.evaluate(async (scheduledTargets) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          const now = (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
          if (now >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      const eventInit = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    }
  }, targets)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
}

function parseScoreText(text: string): number {
  return Number(text.replace(/[^0-9]/g, ''))
}

test('DT 结算分数 = nomod 结算分数 × 1.23（官方 golden 倍率），且写进本地排行榜', { tag: '@gpu' }, async ({ page }) => {
  // #17 PR-1：结算页数字要滚 3 s 多才到终值，每次等滚完（`waitForResultsSettled`）都加这一段；原来的 30 s 总时限不够。
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 两份 BeatmapSetID 不同的谱面（同一物件布局）：一份 nomod 打，一份开 DT 打，
  // 分属两条排行榜记录，互不覆盖。
  const oszNomod = buildOsz(buildOsu('Nomod', 822001), 'nomod.osu')
  const oszDt = buildOsz(buildOsu('DT', 822002), 'dt.osu')

  await page.getByTestId('osz-file-input').setInputFiles({ name: 'nomod.osz', mimeType: 'application/octet-stream', buffer: oszNomod })
  // 与第二轮对称：等的是这份文件对应的那一行。
  await expect(setImportedFrom(page, 'nomod.osz')).toHaveCount(1, { timeout: 20000 })
  await playOnePerfectRound(page, 'nomod.osz')
  // #17 PR-1：总分从 0 滚到终值，等滚完再读。
  await waitForResultsSettled(page)
  const nomodScoreText = await page.getByTestId('results-score').textContent()
  const nomodScore = parseScoreText(nomodScoreText!)
  expect(nomodScore, `nomod 结算分数应该 > 0，实际文本=${nomodScoreText}`).toBeGreaterThan(0)

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()

  await page.getByTestId('osz-file-input').setInputFiles({ name: 'dt.osz', mimeType: 'application/octet-stream', buffer: oszDt })
  // 前置条件是「dt.osz 导入出来的那一行已经进列表」，不是「某个可开局的行可见」：库里已有 nomod 那一行，
  // 它在导入完成前就可见；导入慢时这一轮的开局会开在 nomod 那一行上——DT 倍率算到 nomod 谱面
  // 头上，nomod 的排行榜多出一条 1,230,000，DT 谱面没打过（02c / DEBTS D78）。
  await expect(setImportedFrom(page, 'dt.osz')).toHaveCount(1, { timeout: 20000 })

  await openSongSelectMods(page)
  const dtChip = page.getByTestId('mod-chip-dt')
  await dtChip.click()
  await expect(dtChip).toHaveClass(/active/)

  await playOnePerfectRound(page, 'dt.osz')
  await waitForResultsSettled(page)
  const dtScoreText = await page.getByTestId('results-score').textContent()
  const dtScore = parseScoreText(dtScoreText!)

  const expectedDtScore = Math.round(nomodScore * DT_MULTIPLIER)
  expect(dtScore, `DT 局分数不应等于 nomod 局分数——若相等说明 mods 没有传到 ruleset（接线被拔掉时的表征）`).not.toBe(nomodScore)
  expect(
    dtScore,
    `DT 局结算分数应等于 nomod(${nomodScore}) × ${DT_MULTIPLIER} = ${expectedDtScore}，实际=${dtScore}`,
  ).toBe(expectedDtScore)

  // 本地排行榜同样要落这个已经乘过倍率的分数，而不是 nomod 分数。
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  const leaderboardScoreText = await page.getByTestId('score-total').first().textContent()
  expect(parseScoreText(leaderboardScoreText!), `排行榜记录的分数应与结算页一致=${dtScore}，实际=${leaderboardScoreText}`).toBe(dtScore)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
