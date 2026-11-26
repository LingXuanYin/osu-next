// 30 号票：成绩详情页（重放驱动）。从排行榜点开一条历史成绩，看判定分布 / UR / mods / 回放入口。
//
// 覆盖票面四条验收：
//   1. 从排行榜点进详情页，判定分布 / UR / mods 正确           → 用例 1、2
//   2. 统计数字由重放重新算出，与原局结算页一致               → 用例 1（存档里的数故意写错，页面上的仍是对的）、用例 3（回放结算页与详情页同值）
//   3. 重模拟不需要真实渲染上下文                              → 单测 `src/replay/resimulate.test.mts`（node 里没有 document / window）；这里用例 1 再断言详情页期间没有游玩屏、没有 ruleset
//   4. 回放缺失时点进详情页有合理行为（不崩、说明为什么无法重新模拟） → 「回放数据找不到」那条用例
//
// 期望值的来源（不从被测代码推）：
//   - 谱面是三个圆圈（1000 / 1500 / 2000 ms），OD5；回放是手写的三次按下，偏差 +12 / −9 / +4 ms，全在 Great 窗内 ⇒ 判定 Great ×3、最大连击 3、
//     标准化计分满分 1,000,000、准确率 100.00%、评级 SS；UR = 10 × 偏差的总体标准差 = 10 × √(((12−7/3)² + (−9−7/3)² + (4−7/3)²)/3) = 86.54，平均偏差 7/3 = 2.33 ms。
//   - DT 下 UR 逐事件除以速率 1.5（官方 `HitEventExtensions.cs`）⇒ 86.539 / 1.5 = 57.693，显示 57.69（先取整再除会得到 57.70，那是舍入顺序的错，不是实现的错）；平均偏差不换算，仍是 2.33。
//   - 存档里的数（总分 123,456、准确率 50%、连击 1、评级 D）故意与重新模拟的不同：页面若读了存档，断言就红。
//
// 种子直接写 IndexedDB（与生产相同的 idb-keyval 无 keyPath 约定，`src/storage/kvStore.ts`），同 `tests/local-scores.spec.ts` 的排序用例：
// 这样回放的内容是手写的，期望值才独立于「打一局」的计时抖动。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { ScoreRank } from '../src/scoring/rank.ts'

const CIRCLES = [
  { x: 256, y: 192, t: 1000 },
  { x: 100, y: 100, t: 1500 },
  { x: 300, y: 300, t: 2000 },
]
const OFFSETS = [12, -9, 4]

function buildOsu(version: string, setId: number): string {
  const objects = CIRCLES.map((c, i) => `${c.x},${c.y},${c.t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:30 score detail
TitleUnicode:30 score detail
Artist:30-agent
ArtistUnicode:30-agent
Creator:30-creator
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects}
`
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'song.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 手写的回放：三个圆圈各按在 +12 / −9 / +4 ms，每次按下 1 ms 后松开。 */
function buildReplay(mods: readonly string[]) {
  const frames = CIRCLES.flatMap((c, i) => {
    const t = c.t + OFFSETS[i]!
    return [
      { timeMs: t, action: { kind: 'down', x: c.x, y: c.y, timeMs: t } },
      { timeMs: t + 1, action: { kind: 'up', x: c.x, y: c.y, timeMs: t + 1 } },
    ]
  })
  return { formatVersion: 1, mode: 'osu', mods, frames }
}

interface SeedScore {
  id: string
  mods?: readonly string[]
  /** `false` = 只有记录、没有回放数据。 */
  withReplay?: boolean
  playedAt: number
}

/** 导入谱面、选中难度、写入种子成绩、重新进选歌页、选中难度、切到排行榜。 */
async function openRankingWith(page: Page, name: string, setId: number, seeds: readonly SeedScore[]): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: buildOsz(buildOsu(name, setId)) })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })

  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string }>((resolve) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onsuccess = () => {
          const tx = req.result.transaction('meta', 'readonly')
          tx.objectStore('meta').getAll().onsuccess = (e) => {
            const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
            resolve(sets[0]!.sets[0]!)
          }
        }
      }),
  )

  await page.evaluate(
    async ({ meta, seeds, replays }) => {
      const openWithStore = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const putKv = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await openWithStore('osu-web-scores', 'records')
      const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
      for (const seed of seeds) {
        // 存档里的数故意与重新模拟的不同：总分 123,456、准确率 50%、连击 1、评级 D。
        await putKv(recordsDb, 'records', seed.id, {
          id: seed.id,
          beatmapMd5: meta.beatmapMd5,
          mode: 'osu',
          title: meta.title,
          artist: meta.artist,
          version: meta.version,
          totalScore: 123_456,
          accuracy: 0.5,
          highestCombo: 1,
          rank: replays.rankD,
          mods: seed.mods ?? [],
          playedAt: seed.playedAt,
        })
        if (seed.withReplay !== false) await putKv(replaysDb, 'replays', seed.id, replays.byMods[(seed.mods ?? []).join('+')] ?? replays.byMods[''])
      }
    },
    {
      meta,
      seeds,
      replays: {
        rankD: ScoreRank.D,
        byMods: { '': buildReplay([]), DT: buildReplay(['DT']) } as Record<string, unknown>,
      },
    },
  )

  await reloadToSongSelect(page)
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(seeds.length)
}

const PLAYED_AT = Date.parse('2026-03-15T12:34:00')

test('点进详情页：统计由回放重新算出（存档里写错的数不影响页面），判定分布 / UR / 平均偏差 / mods 正确，没有「重试」，没有游玩屏', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWith(page, 'detail-nomod', 930001, [{ id: 'seed-nomod', playedAt: PLAYED_AT }])

  // 排行榜上显示的是存档里的数（卡片读存档）。
  await expect(page.getByTestId('score-total')).toHaveText('123,456')

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('results-score')).toHaveText('1,000,000')
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  await expect(page.getByTestId('results-rank')).toHaveText('SS')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '3')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-max', '3')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('3')
  await expect(page.getByTestId('results-breakdown-count-ok')).toHaveText('0')
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveText('0')
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel` 的 `StartHidden`，`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText('86.54')
  await expect(page.getByTestId('results-average-error')).toHaveText('落后 2.33ms')
  await expect(page.getByTestId('results-histogram')).toBeVisible()
  await expect(page.getByTestId('results-heatmap')).toBeVisible()
  await expect(page.getByTestId('results-mods')).toHaveText('无 Mod')
  await expect(page.getByTestId('results-title')).toHaveText('30 score detail')
  await expect(page.getByTestId('results-creator')).toHaveText('30-creator')
  await expect(page.getByTestId('results-played-on')).toHaveText('游玩于 2026年3月15日 12:34')
  await expect(page.getByTestId('results-stats-unavailable')).toHaveCount(0)

  // 详情页没有「重试」（官方没有 player 就没有这个按钮），「回放」可用。
  await expect(page.getByTestId('results-retry')).toHaveCount(0)
  await expect(page.getByTestId('results-replay')).toBeEnabled()

  // 打开一条历史成绩不该启动游玩与图形引擎：没有游玩屏、没有 ruleset。
  await expect(page.getByTestId('playfield-stage')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __owGameplayRuleset?: unknown }).__owGameplayRuleset)).toBeUndefined()

  expect(errors, '页面报错').toEqual([])
})

test('mods 跟着回放重新施加：DT 的成绩，详情页显示 DT，UR 逐事件按速率 1.5 换算，平均偏差不换算', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWith(page, 'detail-dt', 930002, [{ id: 'seed-dt', mods: ['DT'], playedAt: PLAYED_AT }])

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('results-mods')).toHaveText('DT')
  // 303：先点卡展开统计面板（原值：统计随结算页出现即可见 → 新值：先点卡；理由同上，`StatisticsPanel.cs:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText('57.69')
  await expect(page.getByTestId('results-average-error')).toHaveText('落后 2.33ms')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('3')

  expect(errors, '页面报错').toEqual([])
})

test('详情页的「回放」：进回放，看完的结算页与详情页同值；返回回到选歌页', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await openRankingWith(page, 'detail-watch', 930003, [{ id: 'seed-watch', playedAt: PLAYED_AT }])

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  // 回放放完进结算页：同一份回放、同一套核心，数与详情页一致（排行榜上存的 123,456 不会出现）。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
  await expect(page.getByTestId('results-score')).toHaveText('1,000,000')
  // 303：回放看完的结算页是新实例，统计面板默认隐藏：先点卡展开再读（原值：随页出现即可见 → 新值：先点卡）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText('86.54')

  // 303：返回键先收统计面板（官方 `OnBackButton`），面板开着，先点卡收起，再返回选歌页。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeHidden()
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(errors, '页面报错').toEqual([])
})

test('回放数据找不到（有记录没回放）：详情页不崩，说明原因，存档字段照常显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWith(page, 'detail-noreplay', 930005, [{ id: 'seed-noreplay', withReplay: false, playedAt: PLAYED_AT }])

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('results-score')).toHaveText('123,456')
  // 303：统计面板默认隐藏，先点卡展开（原值：说明随页出现即可见 → 新值：先点卡；理由同上）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-stats-unavailable')).toContainText('回放数据找不到了')
  await expect(page.getByTestId('results-breakdown')).toHaveCount(0)
  await expect(page.getByTestId('results-replay')).toBeDisabled()
  // 谱面还在，所以谱面信息照常显示。
  await expect(page.getByTestId('results-creator')).toHaveText('30-creator')

  expect(errors, '页面报错').toEqual([])
})
