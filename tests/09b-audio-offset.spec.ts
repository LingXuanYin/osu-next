// 09b 乙段：音频偏移——票面验收条件 3 的端到端（E2），从真实入口出发（工具栏 → 设置抽屉 → 音频 → 偏移调整）。
//
//   E2  从设置进向导、跟着节拍敲 16 次、得到一个偏移、点「应用」后回填到设置里（走完整往返）；取消不写。
//
// 读的都是真实状态：`window.__owGameplayClockOffsets`（游玩屏里那个真 `AudioClock` 的 userOffsetMs 与 totalOffsetMs）、
// `window.__owOffsetWizard`（向导此刻的阶段与结果）、设置页的滑条值与提示文字。击键走真实的 KeyboardEvent，经向导的 keydown 监听器。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(120_000)

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-subsection-audio-offset')).toBeAttached()
}

async function setOffsetSlider(page: Page, value: number): Promise<void> {
  const slider = page.getByTestId('settings-audio-offset')
  await slider.fill(String(value))
  await expect(slider).toHaveValue(String(value))
}

// -------------------------------------------------------------------------------------------
// E2
// -------------------------------------------------------------------------------------------

/** 页内击键器：每拍在「拍的时刻 + biasMs」那一刻（按向导时钟的读数）派发一次真实的 keydown，直到向导离开 running。 */
async function tapAlongInPage(page: Page, biasMs: number): Promise<void> {
  await page.evaluate(
    (bias) =>
      new Promise<void>((resolve) => {
        const hook = (window as unknown as { __owOffsetWizard: () => { phase: string; readingMs: number | null; beatTimesMs: number[] | null } }).__owOffsetWizard
        const fired = new Set<number>()
        const timer = setInterval(() => {
          const state = hook()
          if (state.phase !== 'running') {
            clearInterval(timer)
            resolve()
            return
          }
          if (state.readingMs === null || state.beatTimesMs === null) return
          state.beatTimesMs.forEach((beat, k) => {
            if (fired.has(k) || state.readingMs! < beat + bias) return
            fired.add(k)
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true, cancelable: true }))
          })
        }, 3)
      }),
    biasMs,
  )
}

interface WizardState {
  phase: string
  startOffsetMs: number
  validTapCount: number
  clockUserOffsetMs: number | null
  result: { suggestedOffsetMs: number; medianErrorMs: number; errorsMs: number[] } | null
}

async function wizardState(page: Page): Promise<WizardState> {
  return (await page.evaluate(() => (window as unknown as { __owOffsetWizard: () => unknown }).__owOffsetWizard())) as WizardState
}

test('E2：设置 → 偏移向导 → 跟着节拍敲 16 次 → 得到偏移 → 应用 → 回填到设置（完整往返）；取消不写', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 先把设置里的偏移放在 10：结果要以它为基准（o′ = o − 中位数），不是从 0 算。
  await openSettings(page)
  await setOffsetSlider(page, 10)

  // 入口：设置里的「偏移向导」按钮。向导是整屏，抽屉收起。
  await page.getByTestId('settings-audio-offset-wizard').click()
  await expect(page.getByTestId('offset-wizard')).toBeVisible()
  await expect(page.getByTestId('offset-wizard')).toHaveAttribute('data-phase', 'intro')
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  // 取消不写：按 Esc 回到设置，值还是 10。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('offset-wizard')).not.toBeVisible()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue('10')

  // 再进一次，开始。
  await page.getByTestId('settings-audio-offset-wizard').click()
  await page.getByTestId('offset-wizard-start').click()
  await expect(page.getByTestId('offset-wizard')).toHaveAttribute('data-phase', 'running', { timeout: 15000 })
  const running = await wizardState(page)
  expect(running.startOffsetMs).toBe(10)
  expect(running.clockUserOffsetMs, '向导的时钟按当前偏移配好（用户偏移 = −设置值）').toBe(-10)

  // 每拍在拍后 40 ms 敲一下：16 次有效敲击后结束（约 12 秒）。
  await tapAlongInPage(page, 40)
  await expect(page.getByTestId('offset-wizard')).toHaveAttribute('data-phase', 'result', { timeout: 15000 })
  const done = await wizardState(page)
  expect(done.validTapCount).toBe(16)
  expect(done.result).not.toBeNull()
  const result = done.result!
  // 敲得比拍晚 40 ms 上下（定时器抖动让它在 40–60 之间）：中位数在这个范围里，结果 = 10 − 中位数（取整）。
  expect(result.medianErrorMs).toBeGreaterThan(38)
  expect(result.medianErrorMs).toBeLessThan(75)
  expect(Math.abs(result.suggestedOffsetMs - (10 - result.medianErrorMs))).toBeLessThanOrEqual(0.5)
  await expect(page.getByTestId('offset-wizard-result')).toContainText(`${result.suggestedOffsetMs} ms`)

  // 结果出来了，设置还没动：回填要点「应用」。
  // （向导是整屏、抽屉收着，所以这里只能在应用之后读设置；应用之前设置值没有被写过由下面「应用后恰好等于结果」间接排除：
  //  若向导提前写了，值会在敲击途中变成别的数。）
  await page.getByTestId('offset-wizard-apply').click()
  await expect(page.getByTestId('offset-wizard')).not.toBeVisible()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue(String(result.suggestedOffsetMs))
  await expect(page.getByTestId('settings-audio-offset-value')).toContainText(`${result.suggestedOffsetMs} ms`)

  expect(errors).toEqual([])
})
