// 249：catch Autoplay 遇到超级冲刺要接得住。演示谱面 `suwebo-demo-catch.osz`（测试运行时合成，`src/testing/demoBeatmaps.ts`）在 16 429 ms 有一个超级冲刺，改前 Autoplay 从 17 000 ms 起连丢 12 个果实、
// 20.5 s 判失败、画面停在 21.5 s（`.scratch/rebuild/issues/249-catch-autoplay-hyperdash.md`）。
//
// 真实入口：导入演示 .osz → 面板里选 AT → 开始 → 游玩（Autoplay）→ 结算页。官方 `ReplayPlayer.cs:55-59`：Autoplay 只在谱面人类不可能通过时才失败。
//
// 运行：node tools/local/e2e.mjs 249 42690 --gpu tests/249-catch-autoplay-hyperdash.spec.ts
//
// 断言（预期值全部手写）：谱面时间越过 22 000 ms（改前 20.5 s 失败）时没有失败指示、`hasFailed` 为假、miss 数为 0；整局走完进结算页，准确率 100.00%。

import { test, expect, type Page } from '@playwright/test'
import { demoOszBuffer } from './helpers/demoOsz'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e } from './helpers/input25e'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

test.setTimeout(180_000)

const DEMO_CATCH_OSZ = demoOszBuffer('catch')

async function trackTimeMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number | null }).__owCurrentTrackTimeMs?.() ?? Number.NaN)
}

async function rulesetState(page: Page): Promise<{ hasFailed: boolean; judged: number; misses: number } | null> {
  return page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset?: () => { getScoreState(): { hasFailed: boolean; judgedCount: number }; objectStates: ReadonlyArray<{ result: unknown; maxResult: unknown }> } | null }).__owGameplayRuleset?.()
    if (!ruleset) return null
    const state = ruleset.getScoreState()
    return { hasFailed: state.hasFailed, judged: state.judgedCount, misses: ruleset.objectStates.filter((o) => o.result !== null && o.result !== o.maxResult).length }
  })
}

test('演示 catch 谱面的 Autoplay：越过 16.4 s 的超级冲刺与 21.5 s 之后仍不失败，整局走完、准确率 100%', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importMap25e(page, DEMO_CATCH_OSZ)

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-at').click()
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay')).toHaveCount(1)

  // 改前：17 000 ms 起连丢 12 个果实，20.5 s 判失败，画面停在 21.5 s。等谱面时间走过 22 s（正常速率约 22 s 墙钟）。
  await expect.poll(async () => trackTimeMs(page), { timeout: 60_000, intervals: [500] }).toBeGreaterThan(22_000)
  const mid = await rulesetState(page)
  expect(mid, '游玩中应取得到 ruleset').not.toBeNull()
  expect(mid!.hasFailed, '22 s 时不应失败').toBe(false)
  expect(mid!.misses, '22 s 之前没有任何物件被漏接').toBe(0)
  expect(mid!.judged, '已经判过超级冲刺之后的物件').toBeGreaterThan(40)
  await expect(page.getByTestId('replay-fail-indicator')).toHaveCount(0)

  // 整局走完进结算页（演示谱面 43.5 s）。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  expect(errors).toEqual([])
})
