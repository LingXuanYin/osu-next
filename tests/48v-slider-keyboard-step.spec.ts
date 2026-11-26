// 48v：过渡屏右栏、回放设置面板的三条百分比滑条（背景压暗、背景模糊、连击色归一化）与设置页「连击色归一化」，键盘 ←/→ 每次调 5%。
//
// 官方（`pinned-b11b274d`）：`VisualSettings.cs:25-44` 三条 `PlayerSliderBar`、`BeatmapSettings.cs:53-58` 的 `FormSliderBar` 都没设 `KeyboardStep`；
// osu-framework `SliderBar.cs:190-193` 未设时步长 = (Max − Min) / 20 = 5%。设置页「背景压暗 / 背景模糊」官方显式 0.01（`BackgroundSettings.cs:26`、`:33`），仍是 1%。
// 结果截在 [0, 100]、按 1% 精度存（`OsuConfigManager.cs:142-143`、`:218`），不对齐到 5 的倍数（37% → 42%）；鼠标拖动精度保持 1%。
//
// 拔线：右栏滑条的 keydown 步进不接（回到原生 1 步）→ 37 → 38，第一条与回放那条红；设置页连击色归一化不接 → 设置页那条红；
// 把 5 改成对齐到 5 的倍数（Math.round(v / 5) * 5）→ 37 → 40，红；把滑条 step 改成 5 → 拖动停不到 43，红。
//
// 运行：node tools/local/e2e.mjs c-set2 42710 --gpu tests/48v-slider-keyboard-step.spec.ts

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { evenTimes, expandWatchPanel, openWatch, playState, pressFrames, readTrackTime, requestSeekHook } from './helpers/watch27'
import { clearUiSounds, waitForUiSounds } from './helpers/uiSounds44'
import {
  DEFAULT_FIXTURE,
  advanceToAssembled,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  openLibraryWith,
  setLoaderElapsed,
  startFromSelect,
} from './helpers/loader16b'

test.setTimeout(150_000)

const SLIDERS = ['background-dim', 'background-blur', 'combo-colour-normalisation'] as const

async function clearNotifications(page: Page): Promise<void> {
  const items = page.getByTestId('notification-item')
  const deadline = Date.now() + 15_000
  while ((await items.count()) > 0) {
    if (Date.now() > deadline) throw new Error('通知点不完')
    await page.getByTestId('notification-dismiss').first().click()
    await page.waitForTimeout(300)
  }
}

async function toStable(page: Page): Promise<void> {
  await installLoaderClock(page)
  await installFocusStub(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await advanceToAssembled(page)
  await page.getByTestId('notification-item').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  await clearNotifications(page)
  await setLoaderElapsed(page, 1300)
}

/** 走真实的 `input` 事件把滑条设成某个百分比（与 16e 同款）。 */
async function setPercent(page: Page, testid: string, percent: number): Promise<void> {
  await page.getByTestId(testid).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, percent)
}

const valueOf = async (page: Page, testid: string): Promise<number> => Number(await page.getByTestId(testid).inputValue())

/** 聚焦后按一次方向键，返回读到的值。 */
async function pressArrow(page: Page, testid: string, key: 'ArrowLeft' | 'ArrowRight'): Promise<number> {
  await page.getByTestId(testid).focus()
  await page.keyboard.press(key)
  return valueOf(page, testid)
}

/** 一条滑条上：37 → 42 → 32、98 → 100（封顶）、3 → 0（封底）。 */
async function expectFivePercentSteps(page: Page, testid: string, label: string): Promise<void> {
  await setPercent(page, testid, 37)
  expect(await pressArrow(page, testid, 'ArrowRight'), `${label}：37% 按 → 一次`).toBe(42)
  expect(await pressArrow(page, testid, 'ArrowLeft'), `${label}：再按 ← 一次`).toBe(37)
  expect(await pressArrow(page, testid, 'ArrowLeft'), `${label}：再按 ← 一次`).toBe(32)
  await setPercent(page, testid, 98)
  expect(await pressArrow(page, testid, 'ArrowRight'), `${label}：98% 按 → 封顶 100`).toBe(100)
  expect(await pressArrow(page, testid, 'ArrowRight'), `${label}：100% 再按 → 仍是 100`).toBe(100)
  await setPercent(page, testid, 3)
  expect(await pressArrow(page, testid, 'ArrowLeft'), `${label}：3% 按 ← 封底 0`).toBe(0)
  expect(await pressArrow(page, testid, 'ArrowLeft'), `${label}：0% 再按 ← 仍是 0`).toBe(0)
}

test('48v 过渡屏右栏：三条百分比滑条键盘 ←/→ 每次 5%（37 → 42 → 32，98 → 100），存 1% 精度；拖动仍停在 1% 粒度；写存储、响刻度音、恢复默认钮亮起', async ({ page }) => {
  const errors = collectPageErrors(page)
  await toStable(page)

  for (const id of SLIDERS) await expectFivePercentSteps(page, `loader-setting-${id}-input`, `右栏 ${id}`)

  // 写的是存储，不是本地假值：右栏的数字提示、设置页同一个键都读到 42。
  const dim = 'loader-setting-background-dim-input'
  await setPercent(page, dim, 37)
  expect(await pressArrow(page, dim, 'ArrowRight')).toBe(42)
  await expect(page.getByTestId('loader-setting-background-dim-value'), '提示读数与键盘改的值一致').toHaveText('42%')
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-background-dim'), '存储里是 42%（1% 精度，不对齐 5 的倍数）').toHaveValue('42')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()

  // 键盘改值与拖动同一条路：刻度音（官方 `OsuSliderBar` 用户改值才响，距上次 > 30 ms）、恢复默认钮（压暗缺省 70%，42% ≠ 缺省 → 显示）。
  await expect(page.getByTestId('loader-setting-background-dim-revert')).toHaveAttribute('data-state', 'shown')
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  expect(await pressArrow(page, dim, 'ArrowRight')).toBe(47)
  const ticks = await waitForUiSounds(page, (e) => e.tag === 'loader-slider:background-dim' && e.sample === 'notchTick')
  expect(ticks.length, '键盘改值响一次刻度音').toBe(1)
  await setPercent(page, dim, 70)
  await expect(page.getByTestId('loader-setting-background-dim-revert'), '回到缺省 70% → 恢复钮收起').toHaveAttribute('data-state', 'hidden')
  expect(await pressArrow(page, dim, 'ArrowRight')).toBe(75)
  await expect(page.getByTestId('loader-setting-background-dim-revert'), '键盘改离缺省 → 恢复钮亮起').toHaveAttribute('data-state', 'shown')

  // 拖动精度保持 1%：鼠标落在 43% 的位置，读到 43，不是 45。
  const input = page.getByTestId(dim)
  await input.scrollIntoViewIfNeeded()
  const box = (await input.boundingBox())!
  // 拇指是 UA 影子节点，`getComputedStyle(el, '::-webkit-slider-thumb')` 读到的是输入框自己的宽；拇指宽取令牌 `--settings-nub-width`，在同一个继承链里放探针量出来。
  const nub = await input.evaluate((el) => {
    const probe = document.createElement('div')
    probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--settings-nub-width)'
    el.parentElement!.append(probe)
    const w = probe.getBoundingClientRect().width
    probe.remove()
    return w
  })
  expect(nub, '拇指宽读到了令牌（不是输入框自己的宽）').toBeLessThan(box.width / 2)
  const x43 = box.x + nub / 2 + (box.width - nub) * 0.43
  const y = box.y + box.height / 2
  await page.mouse.move(x43, y)
  await page.mouse.down()
  await page.mouse.up()
  expect(await valueOf(page, dim), '拖动 / 点击落在 43% 处，读到 43').toBe(43)
  expect(await pressArrow(page, dim, 'ArrowRight'), '拖到 43 之后键盘 → 48').toBe(48)
  expect(errors).toEqual([])
})

test('48v 设置页：「连击色归一化」键盘 ←/→ 每次 5%；「背景压暗」「背景模糊」仍是 1%', async ({ page }) => {
  const errors = collectPageErrors(page)
  await toStable(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  await expectFivePercentSteps(page, 'settings-combo-colour-normalisation', '设置页 连击色归一化')
  await setPercent(page, 'settings-combo-colour-normalisation', 37)
  await expect(page.getByTestId('settings-combo-colour-normalisation-value')).toHaveText('37%')
  expect(await pressArrow(page, 'settings-combo-colour-normalisation', 'ArrowRight')).toBe(42)
  await expect(page.getByTestId('settings-combo-colour-normalisation-value'), '读数跟着键盘改的值').toHaveText('42%')
  // 刻度音：设置页的委托 action 同样在 `input` 事件上响。
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  expect(await pressArrow(page, 'settings-combo-colour-normalisation', 'ArrowRight')).toBe(47)
  await waitForUiSounds(page, (e) => e.sample === 'notchTick' && e.tag === 'slider:settings-combo-colour-normalisation')
  // 右栏（过渡屏仍挂着）同步到同一个值。
  await expect(page.getByTestId('loader-setting-combo-colour-normalisation-input')).toHaveValue('47')

  for (const id of ['settings-background-dim', 'settings-background-blur']) {
    await setPercent(page, id, 37)
    expect(await pressArrow(page, id, 'ArrowRight'), `${id}：官方显式 0.01，→ 一次 = 1%`).toBe(38)
    expect(await pressArrow(page, id, 'ArrowLeft'), `${id}：← 一次回 37`).toBe(37)
  }
  expect(errors).toEqual([])
})

test('48v 回放设置面板：同一组件，三条滑条键盘 ←/→ 每次 5%，回放键不被抢', async ({ page }) => {
  const errors = collectPageErrors(page)
  const times = evenTimes(1000, 200, 60)
  await openWatch(page, { mode: 'osu', setId: 48501, label: '48v-replay', objectTimes: times, audioMs: 16000 }, pressFrames('osu', times))
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await requestSeekHook(page, 0)
  await expect.poll(() => readTrackTime(page)).toBe(0)
  await expandWatchPanel(page)

  for (const id of SLIDERS) {
    const testid = `replay-setting-${id}-input`
    await page.getByTestId(testid).scrollIntoViewIfNeeded()
    await expectFivePercentSteps(page, testid, `回放面板 ${id}`)
  }
  expect(await readTrackTime(page), '滑条上的方向键没有 seek').toBe(0)
  expect(errors).toEqual([])
})
