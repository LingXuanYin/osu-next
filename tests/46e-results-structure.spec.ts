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
//   第 1 条（两种视口）：成绩卡读得到谱面标题、难度名、星级、mods；回放、重试、返回三个按钮在视口内；「判定次数」x / y 在成绩卡上，本局全中时 x = y（裁定 11：页脚已删）；歌名框的中心点命中歌名自己，框在工具栏下沿与底栏上沿之间（第 6 轮）。
//   第 2 条：回放按钮进入的是本局刚录下的回放；重试开的是同一张谱面、同一组 mods，并更新这张谱面的最近游玩时间（裁定 3）；重看后的结算页回放钮仍可用，再点是同一份回放（裁定 8）；重看局的重试再看同一份回放、不更新最近游玩时间（裁定 10）。
//   第 3 条的拔线由第二阶段用 `node tools/local/mut-copy.mjs` 的副本跑（不在本文件里）：
//     · 判定明细去掉滑条尾一项 → 「全中的局，各显示行之和应等于 x」红；
//     · 底栏挪回页面底部（不在视口内）→ 「视口内」那条断言红；
//     · 回放按钮改成进别的回放 → 「回放的分数 = 本局分数」红；
//     · 重试丢掉 mods → 「重试后 mods = EZ」红；
//     · 重试时不调标记函数（裁定的新拔线）→ 「重试之后最近游玩时间应当有更新」红；
//     · 判定次数 x 改回显示行之和（不加隐藏的 tick miss）→ tick miss 通过局的「各显示行之和 + 隐藏的 tick miss = x」红；
//     · 重看局的回放钮改回 `recordedReplay !== undefined` → 「重看后回放钮可用」红。
//     · 重看局的重试写最近游玩时间（副本里把直播局的 md5 带进重看局，重试时再调 `markPlayed`）→ 「重看局的重试不应当更新最近游玩时间」红（第二阶段实测）。
//       产品里重看局没有 md5（`handleWatch` 不带），所以产品不写。第二阶段先跑过一版空变异（只加 `markPlayed`，md5 是 undefined，断言绿，读数留在报告里）。
// 第 4 条（回归）：`results-screen`、`local-scores`、`22h4-silver-rank` 与结算相关的其余 spec，由第二阶段跑全（清单见交付报告）。

import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
 *     实测（2026-10-27 第一次实跑）：tick 与尾都判 miss（24e 的 tick miss 时间线，尾同样没中），头判 Great，所以这是一局通过。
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

    test('成绩卡读得到谱面标题、难度名、星级、mods；底栏三个按钮在视口内；判定次数 x = y，三判定全中时各显示行之和等于 x，滑条尾与 tick 以「x / 满数」出现', async ({ page }, testInfo) => {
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
      // 46f：星号不再是文字，是 `Icon`（star）；这里只改字符，读的仍是「两位小数的星级」。
      await expect(page.getByTestId('results-stars')).toHaveText(/^\d+\.\d{2}$/)
      await expect(page.getByTestId('results-stars').locator('svg[data-icon="star"]')).toHaveCount(1)
      await expect(page.getByTestId('results-mods')).toHaveText('EZ')
      for (const testid of IN_VIEWPORT_TESTIDS) await expectInViewport(page, testid, viewport)

      // 歌名不被顶栏压住（46e 第 6 轮）：歌名框的中心点，最上层的元素必须是歌名自己，不是工具栏；框的上沿在工具栏下沿之下，
      // 下沿在底栏上沿之上——顶部截图的那一刻，底栏也不能盖住它。等入场动画（`.enter`，600 ms）走完再量。
      await page.waitForTimeout(800)
      const titleGeometry = await page.evaluate(() => {
        const title = document.querySelector<HTMLElement>('[data-testid="results-title"]')
        const toolbar = document.querySelector<HTMLElement>('[data-testid="toolbar"]')
        const bar = document.querySelector<HTMLElement>('[data-testid="results-bottom-bar"]')
        if (!title || !toolbar || !bar) return null
        const t = title.getBoundingClientRect()
        const tb = toolbar.getBoundingClientRect()
        const bb = bar.getBoundingClientRect()
        const hit = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)
        const hitTid = hit ? hit.getAttribute('data-testid') : null
        return {
          hitIsTitle: hit !== null && title.contains(hit),
          hitDescribe: hit ? `${hit.tagName.toLowerCase()}${hitTid ? `[${hitTid}]` : ''}` : null,
          titleTop: t.top,
          titleBottom: t.bottom,
          toolbarBottom: tb.bottom,
          barTop: bb.top,
        }
      })
      expect(titleGeometry, '结算页应有歌名框、工具栏与底栏').not.toBeNull()
      const tg = titleGeometry!
      testInfo.annotations.push({ type: 'title-geometry', description: JSON.stringify({ viewport: `${viewport.width}x${viewport.height}`, ...tg }) })
      expect(tg.hitIsTitle, `歌名框中心点被别的元素盖住：最上层是 ${tg.hitDescribe}`).toBe(true)
      expect(tg.titleTop, `歌名框上沿（${tg.titleTop}）应在工具栏下沿（${tg.toolbarBottom}）之下`).toBeGreaterThanOrEqual(tg.toolbarBottom)
      expect(tg.titleBottom, `歌名框下沿（${tg.titleBottom}）应在底栏上沿（${tg.barTop}）之上`).toBeLessThanOrEqual(tg.barTop)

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
  await resetTrackTimeCapture(page) // 重看也是一局开始：先重置主音轨捕获（跨局边界不重置，装配时会报「捕获仍认定上一局的 buffer」）
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(secondScore!)

  expect(errors).toEqual([])
})

// 视觉取证用的失败谱面：HP 10，每个 Miss 扣血，不按键就约 5 个圆之后失败，结算页显示 F（与 46a 的 failerOsz 同一原理）。
function buildFailOsz(setId: number): Buffer {
  const circles: string[] = []
  for (let i = 0; i < 12; i++) circles.push(`${100 + (i % 4) * 100},${150 + (i % 3) * 100},${1000 + i * 500},1,0,0:0:0:0:`)
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:46e fail
TitleUnicode:46e fail
Artist:46e-artist
ArtistUnicode:46e-artist
Creator:46e-mapper
Version:46e fail
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${circles.join('\n')}
`
  const wavDataUri = synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '46e-fail.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

/** 视觉取证的几何探针（只读 DOM，不改页面）：标题、顶栏、底栏、滚动区的矩形；标题中心与顶边上面是哪个元素；滚动区底边上面是谁。写进 `<名字>.probe.json`。 */
const writeGeometryProbe = async (page: Page, dir: string, name: string): Promise<void> => {
  const probe = await page.evaluate(() => {
    const rect = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    }
    const nameOf = (el: Element | null): string | null => {
      if (!el) return null
      const tid = el.getAttribute('data-testid')
      return tid ? `${el.tagName.toLowerCase()}[${tid}]` : el.tagName.toLowerCase()
    }
    const inside = (hit: Element | null, sel: string): boolean | null => (hit ? hit.closest(sel) !== null : null)
    const q = (sel: string): Element | null => document.querySelector(sel)
    const title = q('[data-testid="results-title"]')
    const scroll = q('[data-testid="results-scroll"]')
    let centreHit: Element | null = null
    let topHit: Element | null = null
    if (title) {
      const r = title.getBoundingClientRect()
      centreHit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      topHit = document.elementFromPoint(r.left + r.width / 2, r.top + 0.5)
    }
    let edgeHit: Element | null = null
    if (scroll) {
      const r = scroll.getBoundingClientRect()
      edgeHit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 2)
    }
    const lastChild = scroll ? scroll.lastElementChild : null
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      toolbar: rect(q('[data-testid="toolbar"]')),
      title: rect(title),
      titleCentreHit: nameOf(centreHit),
      titleCentreInToolbar: inside(centreHit, '[data-testid="toolbar"]'),
      titleTopHit: nameOf(topHit),
      titleTopInToolbar: inside(topHit, '[data-testid="toolbar"]'),
      card: rect(q('[data-testid="results-card"]')),
      scroll: scroll
        ? { ...rect(scroll), scrollTop: scroll.scrollTop, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight }
        : null,
      scrollEdgeHit: nameOf(edgeHit),
      scrollEdgeInBottomBar: inside(edgeHit, '[data-testid="results-bottom-bar"]'),
      lastChild: nameOf(lastChild),
      lastChildBottom: lastChild ? lastChild.getBoundingClientRect().bottom : null,
      bottomBar: rect(q('[data-testid="results-bottom-bar"]')),
      breakdownPanel: rect(q('[data-testid="results-breakdown"]')),
      greatRow: rect(q('[data-testid="results-breakdown-row-great"]')),
      missRow: rect(q('[data-testid="results-breakdown-row-miss"]')),
      sliderEndRow: rect(q('[data-testid="results-breakdown-row-slider-tail-hit"]')),
    }
  })
  writeFileSync(join(dir, `${name}.probe.json`), JSON.stringify(probe, null, 2))
}

// 视觉取证（只在设了 OW_46E_SHOTS 时跑）：一局失败，结算页评级为 F，两种视口各一张。
test('视觉取证 F：失败的一局，结算页评级字母为 F（1280×720 与 1920×1080）', async ({ page }) => {
  test.skip(!process.env.OW_46E_SHOTS, '视觉取证只在 OW_46E_SHOTS 设了时跑')
  test.setTimeout(300_000)
  const dir = process.env.OW_SHOT_DIR ?? '.tmp/46e-shots'
  mkdirSync(dir, { recursive: true })
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '46e-fail.osz', mimeType: 'application/octet-stream', buffer: buildFailOsz(946002) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('results-rank')).toHaveText('F')
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(dir, 'f-fail-1280-top.png'), animations: 'disabled' })
  await writeGeometryProbe(page, dir, 'f-fail-1280-top')
  await page.getByTestId('results-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(dir, 'f-fail-1280-bottom.png'), animations: 'disabled' })
  await writeGeometryProbe(page, dir, 'f-fail-1280-bottom')
  await page.getByTestId('results-scroll').evaluate((el) => { el.scrollTop = 0 })
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(dir, 'f-fail-1920-top.png'), animations: 'disabled' })
  await writeGeometryProbe(page, dir, 'f-fail-1920-top')
  await page.getByTestId('results-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(dir, 'f-fail-1920-bottom.png'), animations: 'disabled' })
  await writeGeometryProbe(page, dir, 'f-fail-1920-bottom')
})

// 视觉取证（只在设了 OW_46E_SHOTS 时跑）：两种视口的结算页截图（全中 SS、底部）。
test('视觉取证：1280×720 与 1920×1080 的结算页截图（全中 SS、底部）', async ({ page }) => {
  test.skip(!process.env.OW_46E_SHOTS, '视觉取证只在 OW_46E_SHOTS 设了时跑')
  test.setTimeout(600_000)
  const dir = process.env.OW_SHOT_DIR ?? '.tmp/46e-shots'
  mkdirSync(dir, { recursive: true })
  const shot = async (name: string): Promise<void> => {
    await page.waitForTimeout(800) // 入场动画与评级的节拍光晕稳定后再截
    await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' })
    await writeGeometryProbe(page, dir, name)
  }
  const scrollTo = async (where: 'top' | 'bottom'): Promise<void> => {
    await page.getByTestId('results-scroll').evaluate((el, w) => {
      el.scrollTop = w === 'top' ? 0 : el.scrollHeight
    }, where)
  }

  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)
  await importAndPickEz(page)
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'hold')
  await shot('ss-1280-top')
  await scrollTo('bottom')
  await shot('ss-1280-bottom')
  await scrollTo('top')

  await resetTrackTimeCapture(page)
  await page.getByTestId('results-retry').click()
  await playSliderRound(page, 'none')
  await shot('f-1280-top')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await shot('f-1920-top')
  await scrollTo('bottom')
  await shot('f-1920-bottom')
  await scrollTo('top')

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'hold')
  await shot('ss-1920-top')
  await scrollTo('bottom')
  await shot('ss-1920-bottom')
})

test('tick miss 的通过局：判定次数 x = y（tick miss 与尾都算已判）；各显示行之和 + 隐藏的判定 = x；tick 行与尾行都以「0 / 1」出现', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await importAndPickEz(page)
  await resetTrackTimeCapture(page)
  await page.getByTestId('start-difficulty').first().click()
  await playSliderRound(page, 'tickMiss')

  // 头 Great，tick 与尾都没中：这一局仍然通过。
  await expect(page.getByTestId('results-rank')).not.toHaveText('F')
  await expect(page.getByTestId('results-breakdown-count-large-tick-hit')).toHaveText('0 / 1')
  await expect(page.getByTestId('results-breakdown-count-slider-tail-hit')).toHaveText('0 / 1')

  // 三个判定都已判（tick miss 也是已判的一次）：通过且全部判完，所以 x = y。
  const { judged, max } = await readJudged(page)
  expect(judged, '三个判定都已判、通过：x = y').toBe(max)
  // 各显示行之和 + 隐藏的判定 = x。本夹具隐藏的判定有两个，都不进任何显示行：没中的 tick（LargeTickMiss），与没中的尾（不进明细的一类）。
  const hiddenJudgements = 2
  expect(await readDisplayRowSum(page) + hiddenJudgements, '各显示行之和 + 隐藏的判定 = x').toBe(judged)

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
  await resetTrackTimeCapture(page) // 重看也是一局开始：先重置主音轨捕获（跨局边界不重置，装配时会报「捕获仍认定上一局的 buffer」）
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  // 重看后的结算页：回放钮可用（裁定 8），分数与本局一致。
  await expect(page.getByTestId('results-replay')).toBeEnabled()
  await expect(page.getByTestId('results-score')).toHaveText(liveScore!)

  // 再点一次：仍是同一份回放，分数不变。
  await resetTrackTimeCapture(page) // 重看也是一局开始：先重置主音轨捕获（跨局边界不重置，装配时会报「捕获仍认定上一局的 buffer」）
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
  await resetTrackTimeCapture(page) // 重看局的重试也是一局开始：先重置主音轨捕获
  await page.getByTestId('results-retry').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(liveScore!)
  expect(await readLastPlayedMs(page, md5), '重看局的重试不应当更新最近游玩时间').toBe(playedBeforeRetry)
  expect(await countScoreRecords(page), '重看局的重试不应当在本地成绩库里多存一条').toBe(1)
  expect(errors).toEqual([])
})
