// 46e 第一阶段：结算页照官方结构（DEBTS D253、D271，票 46e 验收第 1–3 条）。
//
// ⚠️ 本文件在第一阶段只写、不跑：浏览器通道此时归别的票。第二阶段由 leader 放行后，在本机这样跑（前台加 `--global-timeout`，取值低于 Bash 超时）：
//   node tools/local/e2e.mjs 46e 42290 --gpu --trace off --global-timeout <毫秒> tests/46e-results-structure.spec.ts
//
// 夹具：单滑条（头 256,192 → 336,192，SliderMultiplier 0.4，SliderTickRate 1，头 2000ms、唯一 tick 4000ms、尾 6000ms，
// 几何与 `tests/24e-replay-fidelity.spec.ts` 相同）。按键：Z 在头前 60ms 按下打头，一路按住越过 tick 与尾，6300ms 松开；不用 X。
// 不照抄 24e 的 X 早按：那条时间线里 Z 松开后 X 一路按住，tick 判 miss（24e 的修复检测器）；这里要的是 tick 与尾判命中。
// 全程真实等待，不 seek——录制、结算、重看依赖真实的 IndexedDB 写入时机（24e 同一理由）。
// mods 用 EZ：它不改谱面几何（不镜像、不变速），24e 的时间线与坐标在 EZ 下仍然成立。
//
// 断言对应票面验收：
//   第 1 条（两种视口）：成绩卡读得到谱面标题、难度名、星级、mods；回放、重试、返回三个按钮在视口内；「判定次数」x / y 在成绩卡上，本局全中时 x = y（裁定 11：页脚已删）。
//   第 2 条：回放按钮进入的是本局刚录下的回放；重试开的是同一张谱面、同一组 mods，并更新这张谱面的最近游玩时间（裁定 3）；重看后的结算页回放钮仍可用，再点是同一份回放（裁定 8）；重看局的重试再看同一份回放、不更新最近游玩时间（裁定 10）。
//   第 3 条的拔线由第二阶段用 `node tools/local/mut-copy.mjs` 的副本跑（不在本文件里）：
//     · 判定明细去掉滑条尾一项 → 「全中的局，各显示行之和应等于 x」红；
//     · 底栏挪回页面底部（不在视口内）→ 「视口内」那条断言红；
//     · 回放按钮改成进别的回放 → 「回放的分数 = 本局分数」红；
//     · 重试丢掉 mods → 「重试后 mods = EZ」红；
//     · 重试时不调标记函数（裁定的新拔线）→ 「重试之后最近游玩时间应当有更新」红；
//     · 判定次数 x 改回显示行之和（不加隐藏的 tick miss）→ tick miss 通过局的「各显示行之和 + 隐藏的 tick miss = x」红；
//     · 重看局的回放钮改回 `recordedReplay !== undefined` → 「重看后回放钮可用」红。
//     · 重看局的重试改成写最近游玩时间（调 `markPlayed`）→ 「重看局的重试不应当更新最近游玩时间」红。
// 第 4 条（回归）：`results-screen`、`local-scores`、`22h4-silver-rank` 与结算相关的其余 spec，由第二阶段跑全（清单见交付报告）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

const TITLE = '46e results structure'
const VERSION = '46e slider'
const HEAD_TIME_MS = 2000
const FINAL_READ_MS = 6300

const VIEWPORTS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]

/** 底栏与成绩卡头部里必须落在视口内的读数（票面验收第 1 条）。 */
const IN_VIEWPORT_TESTIDS: readonly string[] = [
  'results-title',
  'results-difficulty',
  'results-stars',
  'results-mods',
  'results-replay',
  'results-retry',
  'results-back',
]

function buildOsu(setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:${TITLE}
TitleUnicode:${TITLE}
Artist:46e-artist
ArtistUnicode:46e-artist
Creator:46e-mapper
Version:${VERSION}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
256,192,${HEAD_TIME_MS},2,0,L|336:192,1,80
`
}

function buildOsz(setId: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '46e.osu': new TextEncoder().encode(buildOsu(setId)), 'audio.wav': wavBytes }))
}

/** 导入夹具、勾上 EZ、回到可开始的状态（不开局）。 */
async function importAndPickEz(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '46e.osz', mimeType: 'application/octet-stream', buffer: buildOsz(946001) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)
  const ez = page.getByTestId('mod-chip-ez')
  await ez.click()
  await expect(ez).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

async function resetTrackTimeCapture(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
}

/** 曲库里这份谱面的 beatmapMd5（meta 库里唯一的一份难度；读法与 `tests/library-management.spec.ts` 相同）。 */
async function readBeatmapMd5(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const tx = req.result.transaction('meta', 'readonly')
          tx.objectStore('meta').getAll().onsuccess = (e) => {
            const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ beatmapMd5: string }> }>
            req.result.close()
            resolve(sets[0].sets[0].beatmapMd5)
          }
        }
      }),
  )
}

/** 这份谱面的最近游玩时间（epoch ms），读的是 `lastPlayedStore`（`src/storage/libraryFlags.ts`）里的那条记录；没有记录时返回 undefined。 */
async function readLastPlayedMs(page: Page, beatmapMd5: string): Promise<number | undefined> {
  return page.evaluate(
    (md5: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const req = indexedDB.open('osu-web-library-lastplayed')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const get = req.result.transaction('lastplayed', 'readonly').objectStore('lastplayed').get(md5)
          get.onsuccess = () => {
            req.result.close()
            resolve(get.result as number | undefined)
          }
        }
      }),
    beatmapMd5,
  )
}

/** 「判定次数」的 x 与 y，读的是 `results-judged`（"x / y"）。 */
async function readJudged(page: Page): Promise<{ judged: number; max: number }> {
  const text = (await page.getByTestId('results-judged').textContent()) ?? ''
  const [judged = NaN, max = NaN] = text.split('/').map((s) => Number(s.trim()))
  return { judged, max }
}

/** 显示行的计数之和（每行 `data-count`）。不含被隐藏的 tick miss。 */
async function readDisplayRowSum(page: Page): Promise<number> {
  return page.locator('[data-testid^="results-breakdown-count-"]').evaluateAll((cells) =>
    cells.reduce((s, cell) => s + Number(cell.getAttribute('data-count')), 0),
  )
}

/** 本地成绩库（`osu-web-scores` / `records`，`src/scores/scoreStore.ts`）的条数。 */
async function countScoreRecords(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const count = req.result.transaction('records', 'readonly').objectStore('records').count()
          count.onsuccess = () => {
            req.result.close()
            resolve(count.result)
          }
        }
      }),
  )
}

/**
 * 打一局滑条。三种打法（都是真实按键，不 seek）：
 *   · `hold`：Z 在头前 60ms 按下打头，一路按住越过 tick（4000ms）与尾（6000ms），6300ms 松开。头键不松开，tick 与尾判命中。
 *   · `tickMiss`：24e 的时间线。X 在头外早按（1500ms），Z 在头前 60ms 打头，Z 在 2800ms 单独松开、X 一路按住到 6300ms。
 *     24e 的修复检测器：头键松开后另一键从未松开过 ⇒ tick miss。头判 Great、尾判命中，所以这是一局通过、tick 没中的局。
 *   · `none`：什么都不按，三个判定全部 miss。第二局故意打得不一样，让「回放的分数 = 本局分数」能分辨出「回放进了别的回放」。
 */
type SliderScript = 'hold' | 'tickMiss' | 'none'

async function playSliderRound(page: Page, script: SliderScript): Promise<void> {
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)

  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const head = transform.toCanvas(256, 192)

  if (script === 'tickMiss') {
    const away = transform.toCanvas(256, 360) // 头外：X 的早按落在这里，不会被记成 headHitAction（24e 同一理由）
    await page.mouse.move(box.left + away.x, box.top + away.y)
    await waitUntilTrackTime(page, HEAD_TIME_MS - 500)
    await page.keyboard.down('x')
  }

  await page.mouse.move(box.left + head.x, box.top + head.y)
  await waitUntilTrackTime(page, HEAD_TIME_MS - 60)
  if (script !== 'none') await page.keyboard.down('z')

  if (script === 'tickMiss') {
    await waitUntilTrackTime(page, HEAD_TIME_MS + 800)
    await page.keyboard.up('z')
    await waitUntilTrackTime(page, FINAL_READ_MS)
    await page.keyboard.up('x')
  } else {
    await waitUntilTrackTime(page, FINAL_READ_MS)
    if (script === 'hold') await page.keyboard.up('z')
  }

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
}

/** 断言元素的整个包围盒落在视口之内（CSS 像素，相对视口左上角）。 */
async function expectInViewport(page: Page, testid: string, viewport: { width: number; height: number }): Promise<void> {
  const box = await page.getByTestId(testid).boundingBox()
  expect(box, `${testid} 应当有几何（可见）`).not.toBeNull()
  const b = box!
  const inside = b.x >= 0 && b.y >= 0 && b.x + b.width <= viewport.width && b.y + b.height <= viewport.height
  expect(inside, `${testid} 不在 ${viewport.width}×${viewport.height} 视口内：${JSON.stringify(b)}`).toBe(true)
}

for (const viewport of VIEWPORTS) {
  test.describe(`视口 ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('成绩卡读得到谱面标题、难度名、星级、mods；底栏三个按钮在视口内；判定次数 x = y，三判定全中时各显示行之和等于 x，滑条尾与 tick 以「x / 满数」出现', async ({ page }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      await installTrackTimeCapture(page)
      await importAndPickEz(page)
      await resetTrackTimeCapture(page)
      await page.getByTestId('start-difficulty').first().click()
      await playSliderRound(page, 'hold')

      // 票面验收第 1 条：成绩卡的谱面信息与 mods。
      await expect(page.getByTestId('results-title')).toHaveText(TITLE)
      await expect(page.getByTestId('results-difficulty')).toHaveText(VERSION)
      await expect(page.getByTestId('results-creator')).toHaveText('46e-mapper')
      await expect(page.getByTestId('results-stars')).toContainText(/★\s*\d+\.\d{2}/)
      await expect(page.getByTestId('results-mods')).toHaveText('EZ')
      for (const testid of IN_VIEWPORT_TESTIDS) await expectInViewport(page, testid, viewport)

      // 通过的局（成绩卡不是 F；`resultsRank.ts` 的 computeRankDisplay：hasFailed 时才显示 F）。
      await expect(page.getByTestId('results-rank')).not.toHaveText('F')

      // 判定次数（裁定 11）：x 与 y 都读 `results-judged`。本局三个判定全中、全部判完，所以 x = y。
      const { judged, max } = await readJudged(page)
      expect(Number.isFinite(max) && max > 0, `判定次数的 y（满数）应当是正整数，实际读到 ${max}`).toBe(true)
      expect(judged, '三个判定全中、全部判完：x = y').toBe(max)
      // 各显示行之和 + 被隐藏的判定 = x。全中的局没有隐藏的判定，所以显示行之和等于 x。
      expect(await readDisplayRowSum(page), `全中的局，各显示行之和应等于 x（${judged}）`).toBe(judged)

      // 滑条尾与 tick 带满数，写成「x / 满数」（满数各为 1）。
      await expect(page.getByTestId('results-breakdown-count-slider-tail-hit')).toHaveText('1 / 1')
      await expect(page.getByTestId('results-breakdown-count-large-tick-hit')).toHaveText('1 / 1')
      // 满数为 0 的滑条小 tick 与奖励分不出现；基础判定 Miss 恒在。
      await expect(page.getByTestId('results-breakdown-row-small-tick-hit')).toHaveCount(0)
      await expect(page.getByTestId('results-breakdown-row-large-bonus')).toHaveCount(0)
      await expect(page.getByTestId('results-breakdown-row-small-bonus')).toHaveCount(0)
      await expect(page.getByTestId('results-breakdown-row-miss')).toBeVisible()

      // 统计项用官方全称做标题（英文取自 MIT 源码的 UnstableRateTitle / AverageHitErrorTitle）。
      await expect(page.getByText('Unstable Rate', { exact: false })).toBeVisible()
      await expect(page.getByText('Average Hit Error', { exact: false })).toBeVisible()

      expect(errors).toEqual([])
    })
  })
}

test('底栏「重试」开同一张谱面、同一组 mods，并更新最近游玩时间；底栏「回放」进入本局刚录下的回放（分数与本局一致）', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importAndPickEz(page)
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'hold')
  await expect(page.getByTestId('results-mods')).toHaveText('EZ')

  // 第一局开始时写下的最近游玩时间（选歌页 start() 调的 markPlayed，写的是同一条 lastPlayedStore 记录）。
  const md5 = await readBeatmapMd5(page)
  const firstPlayedMs = await readLastPlayedMs(page, md5)
  expect(typeof firstPlayedMs, '第一局开始时应当写下最近游玩时间').toBe('number')

  // 重试：同一张谱面、同一组 mods，走选歌页的同一条开局路径（`App.svelte` 的 `handleStart`）。第二局不按 Z，与第一局分数不同。
  await resetTrackTimeCapture(page)
  await page.getByTestId('results-retry').click()
  await playSliderRound(page, 'none')
  await expect(page.getByTestId('results-title')).toHaveText(TITLE)
  await expect(page.getByTestId('results-difficulty')).toHaveText(VERSION)
  await expect(page.getByTestId('results-mods')).toHaveText('EZ')
  const secondScore = await page.getByTestId('results-score').textContent()
  expect(secondScore, '第二局的分数应当读得到').not.toBeNull()

  // 重试也是一次游玩：最近游玩时间必须比第一局的更新（官方每次进入游玩循环都写 LastPlayed，`SubmittingPlayer.cs:205-216`）。
  expect(await readLastPlayedMs(page, md5), '重试之后这张谱面的最近游玩时间应当有更新').toBeGreaterThan(firstPlayedMs!)

  // 回放：进入本局（第二局）刚录下的回放。重放结束后回到结算页，分数必须与第二局一致。
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(secondScore!)

  expect(errors).toEqual([])
})

test('tick miss 的通过局：判定次数 x = y（tick miss 也算已判）；各显示行之和 + 隐藏的 tick miss = x；tick 行以「0 / 1」出现', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importAndPickEz(page)
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'tickMiss')

  // 头 Great、尾命中、tick 没中：这一局仍然通过。
  await expect(page.getByTestId('results-rank')).not.toHaveText('F')
  await expect(page.getByTestId('results-breakdown-count-large-tick-hit')).toHaveText('0 / 1')

  // 三个判定都已判（tick miss 也是已判的一次）：通过且全部判完，所以 x = y。
  const { judged, max } = await readJudged(page)
  expect(judged, '三个判定都已判、通过：x = y').toBe(max)
  // 各显示行之和 + 被隐藏的 tick miss = x。本夹具只有这一个 tick miss，它不进任何显示行。
  const hiddenTickMisses = 1
  expect(await readDisplayRowSum(page) + hiddenTickMisses, '各显示行之和 + 隐藏的 tick miss = x').toBe(judged)

  expect(errors).toEqual([])
})

test('重看后的结算页：回放钮可用，再点一次是同一份回放（分数与本局一致）；重看不在本地成绩库里多存一条；重看局的重试再看同一份回放，最近游玩时间不变', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importAndPickEz(page)
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'hold')
  const liveScore = await page.getByTestId('results-score').textContent()
  expect(liveScore, '本局分数应当读得到').not.toBeNull()
  // 真人局通过、录了回放：落库一条（保存守卫只认真人录制）。
  await expect.poll(async () => countScoreRecords(page)).toBe(1)

  // 第一次重看：进入本局刚录下的回放。
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  // 重看后的结算页：回放钮可用（裁定 8），分数与本局一致。
  await expect(page.getByTestId('results-replay')).toBeEnabled()
  await expect(page.getByTestId('results-score')).toHaveText(liveScore!)

  // 再点一次：仍是同一份回放，分数不变。
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(liveScore!)

  // 重看局不写本地成绩：条数仍是 1。
  expect(await countScoreRecords(page), '重看不应当在本地成绩库里多存一条').toBe(1)

  // 重看局的重试：照官方重开同一类局，也就是再看同一份回放（裁定 10，`RetryButton.cs:50-51`）。分数与本局一致；
  // 重看不写最近游玩时间，所以重试前后读到的值相同；成绩库条数仍是 1。
  const md5 = await readBeatmapMd5(page)
  const playedBeforeRetry = await readLastPlayedMs(page, md5)
  expect(typeof playedBeforeRetry, '真人局开始时应当写下最近游玩时间').toBe('number')
  await page.getByTestId('results-retry').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(liveScore!)
  expect(await readLastPlayedMs(page, md5), '重看局的重试不应当更新最近游玩时间').toBe(playedBeforeRetry)
  expect(await countScoreRecords(page), '重看局的重试不应当在本地成绩库里多存一条').toBe(1)
  expect(errors).toEqual([])
})
