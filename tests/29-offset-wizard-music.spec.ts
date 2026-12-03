// 29：偏移向导打开时，正在响的音乐必须让位、关闭时恢复；向导里的点击与敲击不能把它重新叫起来。
//
// 读的是真实的音频状态：点唱机的 `<audio>` 元素（`tests/helpers/jukeboxLoadWindow.ts` 的探针，页面里包 `window.Audio` 与 `HTMLMediaElement.prototype.play`）的 `paused` 与 `play()` 次数，
// 不读 DOM 文字、不读点唱机的内部状态。入口：主菜单上的设置、选歌页上的设置、游玩暂停中的设置。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { clickStart, importSets, openJukeboxPopover, closeJukeboxPopover, rowOf, type TestSet } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installJukeboxAudioProbe, readJukeboxAudioProbe, type JukeboxAudioElementSeen } from './helpers/jukeboxLoadWindow'
import { collectPageErrors } from './helpers/pageErrors'

// -------------------- merged from tests/29-offset-wizard-music.spec.ts --------------------
test.describe('29-offset-wizard-music', () => {
  test.setTimeout(120_000)

  const SET_A: TestSet = { setId: 290001, title: '29 甲', audioSeconds: 60, lastObjectMs: 30_000 }

  /** 点唱机此刻唯一的那个元素（持有 blob、没被释放）。 */
  async function jukeboxElement(page: Page): Promise<JukeboxAudioElementSeen> {
    const live = (await readJukeboxAudioProbe(page)).filter((e) => e.src !== null)
    expect(live, '点唱机应当只有一个活着的元素').toHaveLength(1)
    return live[0]!
  }

  /** 起点：选歌页上导入一份谱面、选中它，点唱机开始出声。 */
  async function songSelectWithMusic(page: Page): Promise<void> {
    await page.addInitScript(installJukeboxAudioProbe)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_A])
    await rowOf(rows, SET_A).click()
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：点唱机在响' }).toBe(false)
  }

  async function openWizardFromToolbar(page: Page): Promise<void> {
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-audio-offset-wizard').click()
    await expect(page.getByTestId('offset-wizard')).toBeVisible()
  }

  /** 向导里点「开始」并敲几下：真实的指针与键盘事件，都会落到 window 级监听上。 */
  async function pokeWizard(page: Page): Promise<void> {
    await page.getByTestId('offset-wizard-start').click()
    await expect(page.getByTestId('offset-wizard')).toHaveAttribute('data-phase', 'running', { timeout: 10_000 })
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('z')
      await page.waitForTimeout(150)
    }
    await page.waitForTimeout(800)
  }

  /** 元素停着。 */
  async function expectSilent(page: Page, label: string): Promise<JukeboxAudioElementSeen> {
    const el = await jukeboxElement(page)
    expect(el.paused, `${label}：点唱机的元素应当停着`).toBe(true)
    return el
  }

  async function closeWizard(page: Page): Promise<void> {
    await page.getByTestId('offset-wizard-cancel').click()
    await expect(page.getByTestId('offset-wizard')).toBeHidden()
  }

  test('29 主菜单上的设置 → 偏移向导：音乐让位，点「开始」与敲击都不会把它叫回来，关闭后恢复', async ({ page }) => {
    await songSelectWithMusic(page)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：主菜单上点唱机在响' }).toBe(false)
    await revealToolbar(page)

    await openWizardFromToolbar(page)
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导打开后音乐停下' }).toBe(true)
    const afterOpen = await jukeboxElement(page)

    await pokeWizard(page)
    const afterPoke = await expectSilent(page, '点「开始」并敲击之后')
    expect(afterPoke.playCalls, '向导开着时点唱机没有再 play()').toBe(afterOpen.playCalls)

    await closeWizard(page)
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导关闭后音乐恢复' }).toBe(false)
  })

  test('29 选歌页上的设置 → 偏移向导：音乐让位，点「开始」与敲击之后仍然是停的，关闭后恢复', async ({ page }) => {
    await songSelectWithMusic(page)
    await openWizardFromToolbar(page)
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导打开后音乐停下' }).toBe(true)
    const afterOpen = await jukeboxElement(page)

    await pokeWizard(page)
    const afterPoke = await expectSilent(page, '点「开始」并敲击之后')
    expect(afterPoke.playCalls).toBe(afterOpen.playCalls)

    await closeWizard(page)
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导关闭后音乐恢复' }).toBe(false)
  })

  test('29 游玩暂停中的设置 → 偏移向导：点唱机一直是停的，向导关闭后也不会冒出声音', async ({ page }) => {
    await songSelectWithMusic(page)
    const rows = page.getByTestId('beatmap-set')
    await clickStart(page, rows, SET_A)
    await waitForGameplayPlaying(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expectSilent(page, '游玩暂停中')
    await revealToolbar(page)

    await openWizardFromToolbar(page)
    await pokeWizard(page)
    await expectSilent(page, '向导里点「开始」并敲击之后')

    await closeWizard(page)
    await page.waitForTimeout(1000)
    await expectSilent(page, '向导关闭之后（游玩还停着，点唱机本来就不该响）')
  })

  test('29 用户先把音乐暂停了：开向导、点「开始」、关向导，都不会让它自己响起来', async ({ page }) => {
    await songSelectWithMusic(page)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect.poll(async () => (await jukeboxElement(page)).paused).toBe(false)

    const popover = await openJukeboxPopover(page)
    await popover.getByTestId('jukebox-play-pause').click()
    await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：用户已把音乐暂停' }).toBe(true)
    await closeJukeboxPopover(page)
    await revealToolbar(page)

    await openWizardFromToolbar(page)
    await pokeWizard(page)
    await expectSilent(page, '向导里点「开始」并敲击之后')
    await closeWizard(page)
    await page.waitForTimeout(1200)
    await expectSilent(page, '向导关闭之后：本来就没在响，不能被向导带起来')
  })
})

// -------------------- merged from tests/09b-audio-offset.spec.ts --------------------
test.describe('09b-audio-offset', () => {
  // 09b 乙段：音频偏移——票面验收条件 3 的端到端（E2），从真实入口出发（工具栏 → 设置抽屉 → 音频 → 偏移调整）。
  //
  //   E2  从设置进向导、跟着节拍敲 16 次、得到一个偏移、点「应用」后回填到设置里（走完整往返）；取消不写。
  //
  // 读的都是真实状态：`window.__owGameplayClockOffsets`（游玩屏里那个真 `AudioClock` 的 userOffsetMs 与 totalOffsetMs）、
  // `window.__owOffsetWizard`（向导此刻的阶段与结果）、设置页的滑条值与提示文字。击键走真实的 KeyboardEvent，经向导的 keydown 监听器。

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
})
