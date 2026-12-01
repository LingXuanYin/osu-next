// 21b-1 第二阶段 b1 段的端到端（a 段写下，b1 段跑过）。
// 全部从真实入口开始：导入谱面 → 选难度 → 开始（夹具在 `tests/helpers/failFixtures.ts`）。
// 覆盖：失败层（血量归零后的失败层、重试与退出）。
// 「需核对」的老 spec（满血条 5、全部不按、等结算页的那几个）不在这里，见 21b-1 第二阶段 a 段报告的 b 段清单。

import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { collectPageErrors } from './helpers/pageErrors'
import { failerOsz } from './helpers/failFixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

type OszUpload = { name: string; mimeType: string; buffer: Buffer }

/** 实况失败音效的计数（`window.__owLiveFailProbe`，见 `Gameplay.svelte`）。`lowpassHz` 是低通的读数（null 为读不到）；`clockPlaying` 为 1 时钟还在播、0 已停。 */
interface LiveFailProbe {
  soundStarts: number
  soundStops: number
  soundCalledAtMs: number | null
  sequenceStartedAtMs: number | null
  clockPlaying: number | null
  lowpassHz: number | null
}

/** 从选歌页导入谱面、选中难度，可选地先开一个 mod（`ac`），然后开始，等到 `playing`。
 *  暂停层的用例不开 mod：NF 不在本构建的 mod 面板里（`src/mods/catalogue.ts`，本批不暴露没有实现的 mod），失败夹具照用。 */
async function startFromSongSelect(page: Page, osz: OszUpload, mod?: 'ac'): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  if (mod) {
    await openSongSelectMods(page)
    await page.getByTestId(`mod-chip-${mod}`).click()
    await expect(page.getByTestId(`mod-chip-${mod}`)).toHaveClass(/active/)
    await closeSongSelectMods(page)
  }
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
}

/** 等到演出中（`failing`，2.5 秒的失败演出）。 */
async function waitForFailing(page: Page): Promise<void> {
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
}

/** 等到失败层露出（演出播完，或者演出中按了返回键）。 */
async function waitForFailMenu(page: Page): Promise<void> {
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
}

async function liveFailProbe(page: Page): Promise<LiveFailProbe> {
  return page.evaluate(() => (window as unknown as { __owLiveFailProbe: () => LiveFailProbe }).__owLiveFailProbe())
}

/** 本地成绩库（`osu-web-scores` 的 `records`）里的记录数。照 `local-scores.spec.ts` 的 `openWithStore`：版本 1，缺 store 就建。 */
async function localScoreCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const count = db.transaction('records', 'readonly').objectStore('records').count()
          count.onerror = () => reject(count.error)
          count.onsuccess = () => {
            db.close()
            resolve(count.result)
          }
        }
      }),
  )
}

/** 斜切色块的颜色：`::after` 的 background-color，即按钮的角色色（`currentColor`）。 */
function blockColour(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)
}

/** 令牌的计算值（`rgb(...)`）：借一个临时元素让浏览器把 `var()` 解成颜色再读，读完即删。断言里用它，不写死 rgb。 */
function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const rgb = getComputedStyle(probe).color
    probe.remove()
    return rgb
  }, token)
}

test.describe('21b-1 第二阶段 a 段：失败层与暂停层（b 段端到端）', () => {
  test.setTimeout(120_000)

  test('血量归零：不按，失败层出现、结算页不出现；失败音效不晚于演出；点重试回到游玩、重试次数为 1；点退出回到选歌页、本地成绩库没有新记录', { tag: '@gpu' }, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startFromSongSelect(page, failerOsz())
    const scoresBefore = await localScoreCount(page)

    await waitForFailing(page)
    const atFailing = await liveFailProbe(page)
    expect(atFailing.soundStarts).toBe(1)
    expect(atFailing.soundCalledAtMs).not.toBeNull()
    // 失败音效在同一批效果里先于频率补间（`playFailSound` 先于 `startFailSequence`），起播调用不晚于演出开始。
    expect(atFailing.soundCalledAtMs!).toBeLessThanOrEqual(atFailing.sequenceStartedAtMs!)

    await waitForFailMenu(page)
    await expect(page.getByTestId('results')).toHaveCount(0)
    // 失败层露出时音效没有被停（只在重试、退出、卸载时停）。
    expect((await liveFailProbe(page)).soundStops).toBe(atFailing.soundStops)
    // 失败层的按钮色：重试读令牌 `--dialog-button-retry`（偏离官方 `YellowDark`，理由见 app.css）；退出照官方 `#aa1b27`（GameplayMenuOverlay.cs:150）。
    expect(await blockColour(page.getByTestId('fail-retry'))).toBe(await tokenColour(page, '--dialog-button-retry'))
    expect(await blockColour(page.getByTestId('fail-quit'))).toBe('rgb(170, 27, 39)')

    // 16d：重试经过过渡屏、每次新建一局，计数器是每个游玩屏实例自己的（`__owLiveFailProbe` 换成新实例的闭包）。
    // 点之前先把第一局的探针函数留下来（它闭包着第一局的计数，旧一局卸载之后仍可读），「重试时失败音被停掉」读它。
    await page.evaluate(() => {
      const w = window as unknown as { __owLiveFailProbe: () => unknown; __ow21bFirstRunProbe?: () => unknown }
      w.__ow21bFirstRunProbe = w.__owLiveFailProbe
    })
    await page.getByTestId('fail-retry').click()
    await expect(page.getByTestId('fail-menu')).toHaveCount(0)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
    const afterRetry = await page.evaluate(() => (window as unknown as { __ow21bFirstRunProbe: () => LiveFailProbe }).__ow21bFirstRunProbe())
    expect(afterRetry.soundStops).toBeGreaterThan(atFailing.soundStops)
    expect((await liveFailProbe(page)).soundStarts, '新一局的计数从 0 起（新建的游玩屏）').toBe(0)

    await waitForFailing(page)
    await waitForFailMenu(page)
    await expect(page.getByTestId('fail-retry-count')).toHaveText('1')
    const atSecondFailMenu = await liveFailProbe(page)

    await page.getByTestId('fail-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('playfield-stage')).not.toBeVisible()
    expect(await localScoreCount(page)).toBe(scoresBefore)
    expect((await liveFailProbe(page)).soundStops).toBeGreaterThan(atSecondFailMenu.soundStops)
    expect(errors).toEqual([])
  })

})
