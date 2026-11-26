// 47t：观看时点过回放面板里的复选框之后，回放键（Space / 方向键 / Ctrl+H）照常生效，Space 不改复选框的状态。
//
// 票面 `.scratch/rebuild/issues/47t-watch-checkbox-focus-keys.md` 的 Agent Brief：回放键的键盘处理对任何 `HTMLInputElement` 目标一律返回（原意是倍速滑块有焦点时方向键归滑块），
// 点了复选框焦点就留在它上面：Ctrl+H 失效、Space 反而切换复选框、方向键不 seek。官方复选框不取键盘焦点（framework 的 `Checkbox` 没有覆盖 `AcceptsFocus`），
// 回放键由 `ReplayPlayer.OnPressed`（`ReplayPlayer.cs:167-200`）与 `ReplayOverlay.OnPressed`（`HUD/ReplayOverlay.cs:62-72`）处理。
//
// 入口：选歌页 → 本地成绩 → 观看（`tests/helpers/watch27.ts`）。逐个点面板里的六个复选框（分析四项、视觉组的「播放故事板」、音频组的「谱面打击音」），
// 每次点完：Space 暂停 / 继续（复选框勾选状态不变）、→ seek 向前 5 s、Ctrl+H 开关面板。另一条：倍速滑块有焦点时方向键调滑块、不 seek（保持现状）。
//
// 运行：node tools/local/e2e.mjs c-watch 42610 --gpu tests/47t-watch-checkbox-keys.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, expandWatchPanel, openWatch, playState, pressFrames, readTrackTime, requestSeekHook, type WatchFixture } from './helpers/watch27'

test.setTimeout(150_000)

const TIMES = evenTimes(1000, 200, 60)

function fixture(setId: number, label: string): WatchFixture {
  return { mode: 'osu', setId, label, objectTimes: TIMES, audioMs: 16000 }
}

/** 面板里的复选框：分析组的四个开关、视觉组的故事板、音频组的谱面打击音。CN 局里 Space 照常暂停回放由 47s spec 验。 */
const CHECKBOXES = [
  'watch-analysis-click-markers',
  'watch-analysis-frame-markers',
  'watch-analysis-cursor-path',
  'watch-analysis-hide-cursor',
  'replay-setting-storyboard-video-input',
  'replay-setting-beatmap-hitsounds-input',
] as const

async function expectPaused(page: Page): Promise<void> {
  await expect.poll(() => playState(page)).toBe('replayPaused')
}

test('点过面板里的复选框之后：Space 暂停 / 继续、→ 向前 seek、Ctrl+H 开关面板，复选框的勾选状态不被 Space 改动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, fixture(473001, '47t checkbox'), pressFrames('osu', TIMES))
  await page.keyboard.press('Space')
  await expectPaused(page)

  for (const testid of CHECKBOXES) {
    const box = page.getByTestId(testid)
    await expandWatchPanel(page)
    const before = await box.isChecked()
    await box.click()
    const clicked = await box.isChecked()
    expect(clicked, `${testid}：点一下切换了勾选`).toBe(!before)

    // Space：回放继续，再按暂停；复选框的状态始终是点完之后的那个值。
    await page.keyboard.press('Space')
    await expect.poll(() => playState(page), `${testid}：点过之后 Space 让回放继续`).toBe('playing')
    expect(await box.isChecked(), `${testid}：Space 没有改勾选状态`).toBe(clicked)
    await page.keyboard.press('Space')
    await expectPaused(page)
    expect(await box.isChecked(), `${testid}：Space 没有改勾选状态（第二次）`).toBe(clicked)

    // →：+5 s × 倍速 1.00（`ReplayPlayer.cs:182-188`）；暂停着读，读数是精确值。
    await requestSeekHook(page, 0)
    await expect.poll(() => readTrackTime(page)).toBe(0)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => readTrackTime(page), `${testid}：点过之后 → 向前 seek 5 s`).toBe(5000)
    expect(await box.isChecked(), `${testid}：方向键没有改勾选状态`).toBe(clicked)

    // Ctrl+H：面板（连横幅）隐藏，再按一次回来（`ReplayOverlay.cs:62-72`）。
    await page.keyboard.press('Control+KeyH')
    await expect(page.getByTestId('watch-overlay'), `${testid}：点过之后 Ctrl+H 隐藏面板`).toHaveAttribute('data-visible', 'false')
    await page.keyboard.press('Control+KeyH')
    await expect(page.getByTestId('watch-overlay'), `${testid}：再按一次面板回来`).toHaveAttribute('data-visible', 'true')

    // 还原，下一轮从同一状态出发（点一下，不是键盘）。
    await expandWatchPanel(page)
    await box.click()
    expect(await box.isChecked(), `${testid}：还原`).toBe(before)
  }
  expect(errors).toEqual([])
})

test('键盘用户：Tab / focus 进复选框再按 Space，切换的是复选框（焦点不被抢走），回放不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, fixture(473003, '47t keyboard'), pressFrames('osu', TIMES))
  await page.keyboard.press('Space')
  await expectPaused(page)
  await expandWatchPanel(page)
  const box = page.getByTestId('watch-analysis-click-markers')
  const before = await box.isChecked()
  await box.focus()
  await expect(box).toBeFocused()
  await page.keyboard.press('Space')
  await expect.poll(() => box.isChecked(), '键盘聚焦的复选框，Space 切换它').toBe(!before)
  await expect(box, '键盘切换之后焦点还在').toBeFocused()
  expect(await playState(page), '回放没有被 Space 继续').toBe('replayPaused')
  expect(errors).toEqual([])
})

test('倍速滑块有焦点时，方向键调滑块、不 seek（保持现状）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openWatch(page, fixture(473002, '47t slider'), pressFrames('osu', TIMES))
  await page.keyboard.press('Space')
  await expectPaused(page)
  await requestSeekHook(page, 0)
  await expect.poll(() => readTrackTime(page)).toBe(0)

  await expandWatchPanel(page)
  const slider = page.getByTestId('watch-rate-slider')
  await slider.focus()
  await expect(slider).toBeFocused()
  const before = Number(await slider.inputValue())
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => Number(await slider.inputValue()), '方向键调了滑块').toBeGreaterThan(before)
  expect(await readTrackTime(page), '方向键没有 seek').toBe(0)
  expect(await playState(page)).toBe('replayPaused')
  expect(errors).toEqual([])
})
