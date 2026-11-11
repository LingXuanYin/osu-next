// 09b 乙段：音频偏移——票面验收条件 3 的四条端到端（E1–E4），每条从真实入口出发（工具栏 → 设置抽屉 → 音频 → 偏移调整）。
//
//   E1  改全局偏移后，游玩时钟（`AudioClock`）实际在用的偏移跟着变，符号照官方换号（设置 +20 → 时钟 userOffsetMs −20）。
//   E2  从设置进向导、跟着节拍敲 16 次、得到一个偏移、点「应用」后回填到设置里（走完整往返）；取消不写。
//   E3  一局之后建议值出现，不点「应用建议偏移」直接开下一局，时钟偏移仍是旧值（没有自动生效）；点了之后下一局才变。
//   E4  变速 mod（DT）的局不进建议值：只有一局 DT → 仍是「玩几张图…」；再打一局无 mod 的 → 才出现建议。
//
// 读的都是真实状态：`window.__owGameplayClockOffsets`（游玩屏里那个真 `AudioClock` 的 userOffsetMs 与 totalOffsetMs）、
// `window.__owOffsetWizard`（向导此刻的阶段与结果）、设置页的滑条值与提示文字。击键走真实的 KeyboardEvent，经向导的 keydown 监听器。
// 这一局的命中误差来自 `__owLastHitEvents`（23b 钩子），建议值的期望由测试自己用误差序列算（独立于产品里的 `offsetSuggestion.ts`）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(120_000)

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** 56 个圆，间隔 100 ms：一局的判定事件数 ≥ 50（官方样本门，`SessionAverageHitErrorTracker.cs:43`）。 */
const CIRCLES: CircleFixture[] = Array.from({ length: 56 }, (_, i) => ({ x: 100 + (i % 8) * 45, y: 100 + (i % 5) * 50, timeMs: 1000 + i * 100 }))

function buildOsz(title: string): Buffer {
  const objects = CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:09b-agent
ArtistUnicode:09b-agent
Creator:09b-agent
Version:Offset
Tags:
BeatmapID:0
BeatmapSetID:0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const wavDataUri = synthSoundDataUri({ durationMs: 12000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '09b-offset.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

interface ClockOffsets {
  userOffsetMs: number
  outputLatencyMs: number
  totalOffsetMs: number
}

async function importMap(page: Page, title: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: '09b-offset.osz', mimeType: 'application/octet-stream', buffer: buildOsz(title) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function startPlay(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

async function clockOffsets(page: Page): Promise<ClockOffsets> {
  const offsets = await page.evaluate(() => (window as unknown as { __owGameplayClockOffsets?: () => unknown }).__owGameplayClockOffsets?.() ?? null)
  expect(offsets, '游玩屏应该暴露时钟偏移钩子').not.toBeNull()
  return offsets as ClockOffsets
}

async function quitPlay(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owGameplayQuit: () => void }).__owGameplayQuit())
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 15000 })
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-subsection-audio-offset')).toBeAttached()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

async function setOffsetSlider(page: Page, value: number): Promise<void> {
  const slider = page.getByTestId('settings-audio-offset')
  await slider.fill(String(value))
  await expect(slider).toHaveValue(String(value))
}

/** 逐个圆：seek 到「圆的时刻 + lateMs」再点一下，命中误差 ≈ +lateMs（晚）。点完最后一个，一局自然结束进结算页。 */
async function hitAllCircles(page: Page, lateMs: number): Promise<void> {
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const targets = CIRCLES.map((c) => {
    const p = transform.toCanvas(c.x, c.y)
    return { clientX: box.left + p.x, clientY: box.top + p.y, timeMs: c.timeMs + lateMs }
  })
  for (const t of targets) {
    // seek 与点击在同一次 evaluate 里：两次往返之间的几十毫秒会算进命中误差。
    await page.evaluate(({ clientX, clientY, timeMs }) => {
      ;(window as unknown as { __owRequestSeek: (targetMs: number) => void }).__owRequestSeek(timeMs)
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const init = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
    }, t)
  }
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })
}

/** 这一局的命中误差中位数（只取有判定窗、判为命中的事件）。独立于产品里的实现：排序、偶数个取中间两个的平均。 */
async function lastRunMedianHitError(page: Page): Promise<{ median: number; eventCount: number }> {
  const events = await page.evaluate(
    () => (window as unknown as { __owLastHitEvents?: readonly { timeOffsetMs: number; hasHitWindows: boolean; result: number }[] }).__owLastHitEvents ?? [],
  )
  // 判定结果枚举里 Miss = 1、None = 0（`src/scoring/hitResult.ts`），命中都在其上；这里只需要排除这两个。
  const hits = events.filter((e) => e.hasHitWindows && e.result > 1).map((e) => e.timeOffsetMs).sort((a, b) => a - b)
  expect(hits.length).toBeGreaterThan(0)
  const mid = Math.floor(hits.length / 2)
  const median = hits.length % 2 === 0 ? (hits[mid - 1]! + hits[mid]!) / 2 : hits[mid]!
  return { median, eventCount: events.length }
}

/** 提示文字里的建议值（「…建议偏移为 -23 ms。」）；不是这一态就返回 null。 */
async function suggestedFromHint(page: Page): Promise<number | null> {
  const text = (await page.getByTestId('settings-audio-offset-hint').textContent()) ?? ''
  const match = /建议偏移为 (-?\d+) ms/.exec(text)
  return match ? Number(match[1]) : null
}

// -------------------------------------------------------------------------------------------
// E1
// -------------------------------------------------------------------------------------------
test('E1：设置里改全局偏移，游玩时钟实际用的偏移跟着变，符号照官方换号（设置 +20 → 时钟 −20；再改 −35 → 时钟 +35）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importMap(page, '09b E1')

  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue('0')
  await setOffsetSlider(page, 20)
  await expect(page.getByTestId('settings-audio-offset-value')).toContainText('20 ms')
  await closeSettings(page)

  await startPlay(page)
  const first = await clockOffsets(page)
  expect(first.userOffsetMs).toBe(-20)
  expect(first.totalOffsetMs - first.outputLatencyMs).toBe(-20)

  await quitPlay(page)
  await openSettings(page)
  await setOffsetSlider(page, -35)
  await closeSettings(page)
  await startPlay(page)
  const second = await clockOffsets(page)
  expect(second.userOffsetMs).toBe(35)
  expect(second.totalOffsetMs - second.outputLatencyMs).toBe(35)

  expect(errors).toEqual([])
})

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

// -------------------------------------------------------------------------------------------
// E3
// -------------------------------------------------------------------------------------------
test('E3：一局之后出现建议值，不点「应用」直接开下一局，时钟偏移仍是旧值；点了之后下一局才变', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importMap(page, '09b E3')

  // 没打过：没有建议，按钮禁用。
  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'none')
  await expect(page.getByTestId('settings-audio-offset-apply')).toBeDisabled()
  await closeSettings(page)

  // 打一局：每个圆晚 25 ms 命中，中位数 ≈ +25。
  await startPlay(page)
  expect((await clockOffsets(page)).userOffsetMs).toBe(0)
  await hitAllCircles(page, 25)
  const { median, eventCount } = await lastRunMedianHitError(page)
  expect(eventCount).toBeGreaterThanOrEqual(50)
  expect(median).toBeGreaterThan(20)
  expect(median).toBeLessThan(60)

  // 建议值出现：o = 0，建议 = −中位数（取整）；设置里的值还是 0。
  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'suggest')
  const suggested = await suggestedFromHint(page)
  expect(suggested).not.toBeNull()
  expect(Math.abs(suggested! - -median)).toBeLessThanOrEqual(0.5)
  await expect(page.getByTestId('settings-audio-offset-apply')).toBeEnabled()
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue('0')
  expect(await page.getByTestId('settings-audio-offset-tick').count()).toBe(1)
  await closeSettings(page)

  // 不点按钮，直接再开一局：时钟偏移仍是旧值 0；设置里的值也还是 0。
  await page.getByTestId('results-retry').click()
  await waitForGameplayPlaying(page)
  expect((await clockOffsets(page)).userOffsetMs).toBe(0)
  await quitPlay(page)
  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue('0')

  // 正对照：点「应用建议偏移」之后，设置值变成建议值，历史清空，下一局时钟用新值（符号换号）。
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'suggest')
  await page.getByTestId('settings-audio-offset-apply').click()
  await expect(page.getByTestId('settings-audio-offset')).toHaveValue(String(suggested))
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'none')
  expect(await page.getByTestId('settings-audio-offset-tick').count()).toBe(0)
  await closeSettings(page)
  await startPlay(page)
  expect((await clockOffsets(page)).userOffsetMs).toBe(0 - suggested!)

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// E4
// -------------------------------------------------------------------------------------------
test('E4：DT 的局不进建议值（仍是「玩几张图…」）；再打一局无 mod 的才出现建议', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importMap(page, '09b E4')

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await expect(page.getByTestId('mod-chip-dt')).toHaveClass(/active/)
  await closeSongSelectMods(page)

  await startPlay(page)
  await hitAllCircles(page, 25)
  expect((await lastRunMedianHitError(page)).eventCount).toBeGreaterThanOrEqual(50)

  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'none')
  await expect(page.getByTestId('settings-audio-offset-apply')).toBeDisabled()
  await closeSettings(page)

  // 回选歌页、取消 DT，再打一局：这一局才产生点。
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 15000 })
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await expect(page.getByTestId('mod-chip-dt')).not.toHaveClass(/active/)
  await closeSongSelectMods(page)
  await startPlay(page)
  await hitAllCircles(page, 25)

  await openSettings(page)
  await expect(page.getByTestId('settings-audio-offset-hint')).toHaveAttribute('data-hint-kind', 'suggest')
  await expect(page.getByTestId('settings-audio-offset-apply')).toBeEnabled()

  expect(errors).toEqual([])
})
