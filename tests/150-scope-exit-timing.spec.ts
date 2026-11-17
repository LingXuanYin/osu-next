// 150：「仅看这一集」的进出时序——限定本身（横幅、色块条可点性、进入前选中项的恢复）立即变，只有列表重新筛选走 250 ms 防抖。
//
// 官方（`pinned-b11b274d`，`osu.Game/Screens/Select/`）：
//   `FilterControl.cs:328-338`（`updateCriteria`）：任一控件改动 → 先 `UnscopeBeatmapSet()`（立即）并 return；`:281`：`ScopedBeatmapSet` 变化再 `updateCriteria(false)` → `CriteriaChanged`。
//   `SongSelect.cs:870-885`（`criteriaChanged`）：只有 `carousel.Filter` 被防抖 250 ms。`:1272-1282`（`UnscopeBeatmapSet`）：立即 `queueBeatmapSelection(beforeScopedSelection)` 并清掉集合。
//   进入同理：`ScopeToBeatmapSet` 立即设 `ScopedBeatmapSet`（横幅立即出现），经 `:281` → `criteriaChanged`，列表 250 ms 之后才收窄。
//
// 量法：页内 rAF 采样器，从触发事件起记每一帧的（时间、行数、色块条是否可点、横幅是否在场），读数写进 annotation。
//
// 拔线：`scopeFilterSignature` 改回读 `appliedFilters`（防抖之后）⇒ 退出用例里「色块条可点」要等 250 ms 才出现，红；
//       `filteredRows` 改回读实时的 `scope` ⇒ 进入用例里列表在 250 ms 之前就收窄，红；退出用例里列表与限定同帧变，不再「250 ms 前仍是限定态」，红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { setPanel, difficultyRow } from './helpers/songSelect43o'
import { selectedVersion } from './helpers/songSelect43m'
import { ASH, clickAtRest, dismissNotifications, ensureExpanded, openPanelLibrary, selectAtRest } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

interface Sample {
  readonly t: number
  readonly sets: number
  readonly rows: number
  readonly stripActionable: boolean
  readonly banner: boolean
}

/** 装一个 rAF 采样器；`trigger` 在页内由 `window.__t0` 标记起点（输入事件 / 点击事件的 `performance.now()`）。 */
async function installSampler(page: Page, triggerEvent: 'input' | 'click', target: string): Promise<void> {
  await page.evaluate(
    ({ triggerEvent: evt, target: selector }) => {
      const w = window as unknown as { __samples: unknown[]; __t0: number | null; __stop: boolean }
      w.__samples = []
      w.__t0 = null
      w.__stop = false
      document.querySelector(selector)!.addEventListener(
        evt,
        () => {
          w.__t0 = performance.now()
        },
        { capture: true, once: true },
      )
      const tick = () => {
        if (w.__stop) return
        if (w.__t0 !== null) {
          const strip = document.querySelector('[data-testid="beatmap-set"] [data-testid="set-spread"]')
          w.__samples.push({
            t: performance.now() - w.__t0,
            sets: document.querySelectorAll('[data-testid="beatmap-set"]').length,
            rows: document.querySelectorAll('[data-testid="beatmap-row"]').length,
            stripActionable: !!strip && strip.classList.contains('is-actionable'),
            banner: document.querySelector('[data-testid="scope-banner"]') !== null,
          })
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    { triggerEvent, target },
  )
}

async function stopSampler(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __samples: Sample[]; __stop: boolean }
    w.__stop = true
    return w.__samples
  })
}

const firstWhere = (samples: readonly Sample[], pick: (s: Sample) => boolean): number => samples.find(pick)?.t ?? Number.POSITIVE_INFINITY

test('退出：搜索框一输入，色块条立刻恢复可点、横幅开始收起，列表仍是限定态到 250 ms 才换成新条件；选中项回到进入前的那一行', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await dismissNotifications(page)
  await ensureExpanded(page, ASH.title)
  await selectAtRest(page, 'Ash-N')
  const strip = setPanel(page, ASH.title).first().getByTestId('set-spread')
  await clickAtRest(page, strip)
  await expect(page.getByTestId('scope-banner')).toBeVisible()
  await expect(page.getByTestId('beatmap-set'), '进入后（防抖到点之后）列表只剩这一集').toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(3)
  // 限定期间换选 Ash-E，退出后应回到进入前的 Ash-N。
  await selectAtRest(page, 'Ash-E')
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await expect(strip).not.toHaveClass(/is-actionable/)

  await installSampler(page, 'input', '[data-testid="search-input"]')
  await page.getByTestId('search-input').fill('Ash-N')
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await expect(page.getByTestId('scope-banner')).toHaveCount(0)
  const samples = await stopSampler(page)

  const tActionable = firstWhere(samples, (s) => s.stripActionable)
  const tBannerGone = firstWhere(samples, (s) => !s.banner)
  const tListChanged = firstWhere(samples, (s) => s.rows === 1)
  testInfo.annotations.push({ type: '150 退出读数', description: JSON.stringify({ tActionable, tBannerGone, tListChanged, frames: samples.length }) })
  expect(tActionable, '色块条在 50 ms 量级内恢复可点（官方 FilterControl.cs:328-338 立即退出）').toBeLessThan(150)
  expect(tBannerGone, '横幅 300 ms 的收起动画结束前元素仍在场，所以只看「退出已开始」：色块条先于横幅消失').toBeGreaterThanOrEqual(tActionable)
  expect(tListChanged, '列表是防抖到点才换（官方 SongSelect.cs:870 的 250 ms）').toBeGreaterThanOrEqual(240)
  const early = samples.filter((s) => s.t < 230)
  expect(early.length, '前 230 ms 里采到足够多的帧').toBeGreaterThan(5)
  for (const s of early) {
    expect({ t: Math.round(s.t), sets: s.sets, rows: s.rows }, '250 ms 前列表仍是限定态（只有 Ash 一集三个难度），没有「旧条件 + 全库」的中间帧').toEqual({ t: Math.round(s.t), sets: 1, rows: 3 })
  }

  await expect(selectedVersion(page)).toHaveText('Ash-N')
  await expect(difficultyRow(page, 'Ash-N')).toHaveClass(/\bactive\b/)
  expect(errors).toEqual([])
})

test('进入：点色块条，横幅立刻出现，列表 250 ms 之后才收窄到这一集（官方 FilterControl.cs:281 → criteriaChanged）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await openPanelLibrary(page)
  await dismissNotifications(page)
  await ensureExpanded(page, ASH.title)
  await selectAtRest(page, 'Ash-N')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  const strip = setPanel(page, ASH.title).first().getByTestId('set-spread')
  await expect(strip).toHaveClass(/is-actionable/)

  await installSampler(page, 'click', '[data-testid="beatmap-set"] [data-testid="set-spread"]')
  await clickAtRest(page, strip)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  const samples = await stopSampler(page)

  const tBanner = firstWhere(samples, (s) => s.banner)
  const tNarrow = firstWhere(samples, (s) => s.sets === 1)
  testInfo.annotations.push({ type: '150 进入读数', description: JSON.stringify({ tBanner, tNarrow, frames: samples.length }) })
  expect(tBanner, '横幅立刻出现').toBeLessThan(150)
  expect(tNarrow, '列表收窄是防抖到点才发生').toBeGreaterThanOrEqual(240)
  for (const s of samples.filter((x) => x.t < 230)) expect({ t: Math.round(s.t), sets: s.sets }, '250 ms 前列表还是全库').toEqual({ t: Math.round(s.t), sets: 3 })
  await expect(selectedVersion(page)).toHaveText('Ash-N')
  expect(errors).toEqual([])
})
