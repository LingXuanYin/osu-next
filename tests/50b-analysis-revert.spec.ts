// 50b：回放面板「分析设置」组的五个条目（四个开关 + 显示长度）各挂一个 player 样式的「恢复默认」钮。
//
// 票面 `.scratch/rebuild/issues/50b-reset-button-coverage.md` 的 Agent Brief：官方 `ReplayAnalysisSettings`（`osu.Game.Rulesets.Osu/UI/ReplayAnalysisSettings.cs:17-34`）用 `PlayerCheckbox` / `PlayerSliderBar`，
// 两者都是 `SettingsItem`（`PlayerCheckbox.cs:12`、`PlayerSliderBar.cs:13`），自带 `RevertToDefaultButton`。值等于默认时隐藏，改了就出现，点它写回默认并持久化。
// 默认值：四个开关 false，显示长度 800（`OsuRulesetConfigManager.cs:26-30`，精度 200 → |值 − 800| ≤ 100 算默认，`BindableNumber.IsDefault`）。
//
// 流程（真实入口、真实持久化）：回放一局 osu! → 展开面板 → 五个钮都隐藏 → 逐个改值，对应的钮出现、其它不变 →
// 刷新页面（持久化的是改过的值，钮仍在）→ 点钮：值回默认、钮隐藏、叠层随之更新 → 再刷新，仍是默认、钮仍隐藏。
//
// 运行：node tools/local/e2e.mjs c-watch 42614 --gpu tests/50b-analysis-revert.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, openWatch, pressFrames } from './helpers/watch27'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import type { OsuReplayAnalysisReading } from '../src/modes/osu/replayAnalysisLayer.ts'

test.setTimeout(240_000)

const TIMES = evenTimes(1000, 200, 60)

/** 五个条目：开关的 testid 与它的恢复钮、显示长度的滑块与它的恢复钮。 */
const TOGGLES = [
  { id: 'watch-analysis-click-markers', revert: 'watch-analysis-click-markers-revert' },
  { id: 'watch-analysis-frame-markers', revert: 'watch-analysis-frame-markers-revert' },
  { id: 'watch-analysis-cursor-path', revert: 'watch-analysis-cursor-path-revert' },
  { id: 'watch-analysis-hide-cursor', revert: 'watch-analysis-hide-cursor-revert' },
] as const
const LENGTH = { id: 'watch-analysis-length-slider', revert: 'watch-analysis-length-revert' } as const
const ALL_REVERTS = [...TOGGLES.map((t) => t.revert), LENGTH.revert]

async function states(page: Page): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const id of ALL_REVERTS) {
    await expect(page.getByTestId(id), `${id} 挂在分析组里`).toHaveCount(1)
    out[id] = await page.getByTestId(id).getAttribute('data-state')
  }
  return out
}

function expectStates(actual: Record<string, string | null>, shown: readonly string[], note: string): void {
  const expected: Record<string, string> = {}
  for (const id of ALL_REVERTS) expected[id] = shown.includes(id) ? 'shown' : 'hidden'
  expect(actual, note).toEqual(expected)
}

/** 把指针移到右缘展开回放面板，等宽度动画走完（连续两次读数相同）。不依赖面板的具体宽度（那是 50a 的事）。 */
async function expandWatchPanel(page: Page): Promise<void> {
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('没有视口尺寸')
  await page.mouse.move(viewport.width - 4, viewport.height / 2)
  await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'true')
  let last = -1
  await expect
    .poll(async () => {
      const w = (await page.getByTestId('watch-controls').boundingBox())?.width ?? 0
      const stable = Math.abs(w - last) < 0.1 && w > 200
      last = w
      return stable
    })
    .toBe(true)
}

const readAnalysis = (page: Page): Promise<OsuReplayAnalysisReading | null> =>
  page.evaluate(() => (window as unknown as { __owOsuReplayAnalysis?: () => unknown }).__owOsuReplayAnalysis?.() ?? null) as Promise<OsuReplayAnalysisReading | null>

/** 刷新回选歌页，重新从排行榜打开同一条回放（导入的谱面、播种的成绩、设置都在 IndexedDB 里）。 */
async function reopenWatch(page: Page): Promise<void> {
  // 设置写回 IndexedDB 按键防抖 100 ms，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释，同 `05b-menu-tips.spec.ts:34`）：改完马上刷新，最后一次改动可能丢。多等 500 ms。
  await page.waitForTimeout(500)
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.keyboard.press('Space')
  await expandWatchPanel(page)
}

async function setLength(page: Page, value: number): Promise<void> {
  await page.getByTestId(LENGTH.id).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

test('分析组五个恢复钮：初始全隐藏；改值才出现；点它回默认并持久化，叠层随之更新', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, { mode: 'osu', setId: 505101, label: '50b revert', objectTimes: TIMES, audioMs: 16000 }, pressFrames('osu', TIMES))
  await page.keyboard.press('Space')
  await expandWatchPanel(page)

  // 初始：五个钮都在、都隐藏（官方 `RevertToDefaultButton` 等于默认时 alpha 0）。
  expectStates(await states(page), [], '初始值都是默认：五个恢复钮都隐藏')
  for (const t of TOGGLES) await expect(page.getByTestId(t.id)).not.toBeChecked()
  await expect(page.getByTestId(LENGTH.id)).toHaveValue('800')

  // 逐个改值：对应的钮出现，别的不变。
  for (const t of TOGGLES) {
    await page.getByTestId(t.id).click()
    await expect(page.getByTestId(t.revert), `${t.id} 改了值：恢复钮出现`).toHaveAttribute('data-state', 'shown')
    expectStates(await states(page), [t.revert], `只有 ${t.id} 的钮出现`)
    await page.getByTestId(t.id).click()
    await expect(page.getByTestId(t.revert), `${t.id} 手动改回默认：恢复钮隐藏`).toHaveAttribute('data-state', 'hidden')
  }
  // 显示长度：精度 200，默认 800；1000 与默认差 200 > 100，算改过。
  await setLength(page, 1000)
  await expect(page.getByTestId(LENGTH.revert)).toHaveAttribute('data-state', 'shown')
  expectStates(await states(page), [LENGTH.revert], '只有显示长度的钮出现')
  await setLength(page, 800)
  await expect(page.getByTestId(LENGTH.revert)).toHaveAttribute('data-state', 'hidden')

  // 全部改一遍，五个钮都出现；叠层读到点击标记开着。
  for (const t of TOGGLES) await page.getByTestId(t.id).click()
  await setLength(page, 1200)
  expectStates(await states(page), ALL_REVERTS, '五个条目都改过：五个钮都出现')
  await expect.poll(async () => (await readAnalysis(page))?.clicks.visible, '点击标记开着，叠层可见').toBe(true)

  // 刷新：改过的值是持久化的，钮还在。
  await reopenWatch(page)
  for (const t of TOGGLES) await expect(page.getByTestId(t.id), `${t.id} 刷新后仍是勾上的`).toBeChecked()
  await expect(page.getByTestId(LENGTH.id)).toHaveValue('1200')
  expectStates(await states(page), ALL_REVERTS, '刷新后五个钮仍在')

  // 点钮：值回默认、钮隐藏。先点点击标记的，看叠层随之更新。
  await page.getByTestId(TOGGLES[0].revert).click()
  await expect(page.getByTestId(TOGGLES[0].revert), '鼠标点过恢复钮之后焦点不留在钮上（Space 还是回放的暂停键）').not.toBeFocused()
  await expect(page.getByTestId(TOGGLES[0].id)).not.toBeChecked()
  await expect(page.getByTestId(TOGGLES[0].revert)).toHaveAttribute('data-state', 'hidden')
  await expect.poll(async () => (await readAnalysis(page))?.clicks.visible, '恢复默认后点击标记关了，叠层随之更新').toBe(false)
  for (const t of TOGGLES.slice(1)) {
    await page.getByTestId(t.revert).click()
    await expect(page.getByTestId(t.id)).not.toBeChecked()
    await expect(page.getByTestId(t.revert)).toHaveAttribute('data-state', 'hidden')
  }
  await page.getByTestId(LENGTH.revert).click()
  await expect(page.getByTestId(LENGTH.id)).toHaveValue('800')
  await expect(page.getByTestId('watch-analysis-length-text')).toHaveText('800 ms')
  await expect(page.getByTestId(LENGTH.revert)).toHaveAttribute('data-state', 'hidden')
  expectStates(await states(page), [], '全部点过之后：五个钮都隐藏')

  // 再刷新：持久化的是默认值。
  await reopenWatch(page)
  for (const t of TOGGLES) await expect(page.getByTestId(t.id), `${t.id} 刷新后是默认（没勾）`).not.toBeChecked()
  await expect(page.getByTestId(LENGTH.id)).toHaveValue('800')
  expectStates(await states(page), [], '刷新后五个钮仍隐藏')
  expect(errors).toEqual([])
})
