// 48o（所有者 2026-11-14 裁定 C）：成绩记录照官方存判定计数，详情页的判定计数一律读存档值（端到端）。
//
// 官方：`ScoreInfo.Statistics` / `MaximumStatistics` 存库，任何成绩的结算页都能显示判定计数（`ExpandedPanelMiddleContent.cs:29` 的 `score.GetStatisticsForDisplay()`）。
// 命中事件相关的统计（分布、UR、平均偏差、热力图）仍由回放当场算出（spec 故事 251、253），沿用现有 `statsUnavailable` 的说明。
//
// 运行：node tools/local/e2e.mjs c-res 42670 --gpu tests/48o-score-detail-stored-counts.spec.ts
//
// 用例 1（真实打一局 → 直接进详情页 → 判定计数 = 当局结算页的计数；IndexedDB 里那条记录带 `statistics` / `maximumStatistics`）：证明新成绩落库时存了计数。
//   拔线：`handleFinish` 的 `saveScore` 不带 `scoreResultCounts` → 记录里没有这两个字段，红。
//   （「读的是存档、不是重算」由用例 2 证明：存档计数故意与重算值不同。）
// 用例 2（能重新模拟的成绩，存档计数故意与重算值不同）：证明详情页读的是存档、不是重算；命中事件的统计仍是回放算出的。
//   拔线：`loadScoreDetail` 不换存档计数 → 显示重算值 3，红。

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz as buildSliderOsz, playSliderRound } from './helpers/results46'
import { openLibraryWith, startFromSelect, loaderOsz, DEFAULT_FIXTURE } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { ScoreRank } from '../src/scoring/rank.ts'

test.setTimeout(180_000)

/** 结算页 / 详情页上所有判定计数格：testid（去掉前缀）→ 文本。 */
async function readBreakdown(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {}
    for (const el of document.querySelectorAll('[data-testid^="results-breakdown-count-"]')) {
      out[(el.getAttribute('data-testid') ?? '').replace('results-breakdown-count-', '')] = (el.textContent ?? '').trim()
    }
    return out
  })
}

async function readMaxCombo(page: Page): Promise<{ count: string | null; max: string | null; text: string }> {
  const el = page.getByTestId('results-max-combo')
  return { count: await el.getAttribute('data-count'), max: await el.getAttribute('data-max'), text: ((await el.textContent()) ?? '').trim() }
}

test('真实打一局，存档；详情页的判定计数等于当局结算页的计数；成绩记录里存了判定计数与满数', async ({ page }) => {
  const errors = collectPageErrors(page)
  const SET_ID = 948101
  await installTrackTimeCapture(page)
  await openLibraryWith(page, { name: '48o-play.osz', mimeType: 'application/octet-stream', buffer: buildSliderOsz(SET_ID) })
  await startFromSelect(page)
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'hold')

  // 当局结算页的计数（真实模拟出来的）。
  const live = await readBreakdown(page)
  const liveCombo = await readMaxCombo(page)
  expect(Object.keys(live).length, '前提：结算页有判定计数格').toBeGreaterThan(0)
  expect(Number(live['great']), '前提：头判 Great').toBeGreaterThanOrEqual(1)
  expect(liveCombo.max, '前提：结算页有最大连击的满数').not.toBeNull()

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  // 判定计数与最大连击的满数，等于当局结算页的。
  expect(await readBreakdown(page), '详情页的判定计数 = 当局结算页的计数').toEqual(live)
  const detailCombo = await readMaxCombo(page)
  expect(detailCombo.count).toBe(liveCombo.count)
  expect(detailCombo.max).toBe(liveCombo.max)

  // 落库的记录带判定计数与满数（官方 `ScoreInfo.Statistics` / `MaximumStatistics`，键是 `HitResult` 的名字）。
  const stored = await page.evaluate(
    () =>
      new Promise<Array<{ statistics?: Record<string, number>; maximumStatistics?: Record<string, number> }>>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores')
        req.onsuccess = () => {
          const read = req.result.transaction('records', 'readonly').objectStore('records').getAll()
          read.onsuccess = () => resolve(read.result)
          read.onerror = () => reject(read.error)
        }
        req.onerror = () => reject(req.error)
      }),
  )
  expect(stored).toHaveLength(1)
  expect(stored[0]!.statistics, '记录里存了判定计数').toBeDefined()
  expect(stored[0]!.maximumStatistics, '记录里存了满数').toBeDefined()
  expect(stored[0]!.statistics!['Great'], '存下的 Great 计数 = 当局结算页的').toBe(Number(live['great']))
  expect(Object.keys(stored[0]!.maximumStatistics!).length).toBeGreaterThan(0)
  expect(errors).toEqual([])
})

/** 往成绩库写一条带存档计数的成绩（回放是手写的三个圆圈，三个 Great）。 */
async function seedWithStoredCounts(page: Page, statistics: Record<string, number>, maximumStatistics: Record<string, number>): Promise<void> {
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
    async ({ meta, statistics, maximumStatistics, rankD }) => {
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
      await putKv(recordsDb, 'records', 'seed-48o', {
        id: 'seed-48o',
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        totalScore: 123_456,
        accuracy: 0.5,
        highestCombo: 1,
        rank: rankD,
        mods: [],
        playedAt: Date.parse('2026-03-15T12:34:00'),
        statistics,
        maximumStatistics,
      })
      // 回放：loaderOsz 默认夹具的第一个圆圈在 20 s，回放不按任何键 ⇒ 重新模拟出的判定全是 Miss（与存档计数故意不同）。
      await putKv(replaysDb, 'replays', 'seed-48o', { formatVersion: 1, mode: 'osu', mods: [], frames: [] })
    },
    { meta, statistics, maximumStatistics, rankD: ScoreRank.D },
  )
}

test('能重新模拟的成绩：存档计数与重算值不同时，详情页显示存档值；命中事件的统计仍由回放算出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz({ ...DEFAULT_FIXTURE, setId: 948102, objectMs: 1000, objectCount: 3, objectGapMs: 500, audioSeconds: 6 }))
  // 存档：Great 99 / Miss 4，满数 Great 103。重算（空回放，三个圆圈全漏）是 Miss 3、Great 0。
  await seedWithStoredCounts(page, { Great: 99, Miss: 4 }, { Great: 103 })
  await reloadToSongSelect(page)
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('results-breakdown-count-great'), '读的是存档值 99，不是重算的 0').toHaveText('99')
  await expect(page.getByTestId('results-breakdown-count-miss'), '读的是存档值 4，不是重算的 3').toHaveText('4')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-max', '103')
  // 能重新模拟：没有「算不出来」的说明，命中事件的统计组件照常在（空回放没有命中，直方图显示空态）。
  await expect(page.getByTestId('results-stats-unavailable')).toHaveCount(0)
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel.StartHidden`，`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-timing-stats')).toBeVisible()
  await expect(page.getByTestId('results-replay')).toBeEnabled()
  expect(errors).toEqual([])
})
