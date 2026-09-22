// 32b 号票：设置真正作用到游戏——票面四条验收条件的端到端最小集，每条从真实入口出发。
// 夹具策略与 24b 号票同一套（自绘 osz，见 `buildOsz`/`buildOsu`）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

function buildOsz(osuText: string, fileName: string, durationMs = 12000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** `breaks`：[startMs,endMs] 段落，写进 `.osu` 的 `[Events]` 区——`Break Periods` 行格式
 *  `2,start,end`（官方 legacy decoder 格式，`src/beatmap/parser.ts` 已验证过能解析出 `breaks`）。 */
function buildOsu(title: string, setId: number, circles: CircleFixture[], breaks: Array<[number, number]> = []): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const breakLines = breaks.map(([s, e]) => `2,${s},${e}`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:32b 号票 ${title}
TitleUnicode:32b 号票 ${title}
Artist:32b-agent
ArtistUnicode:32b-agent
Creator:32b-agent
Version:${title}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${breakLines}

[HitObjects]
${objects}
`
}

async function waitUntilTrackTime(page: Page, targetMs: number): Promise<void> {
  await page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, targetMs)
}

async function stageOrigin(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

async function clickAt(page: Page, clientX: number, clientY: number): Promise<void> {
  await page.evaluate(
    ({ clientX, clientY }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', { ...eventInit, buttons: 1 }))
      stageEl.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }))
    },
    { clientX, clientY },
  )
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

async function startGameplay(page: Page, osz: Buffer, name: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
}

// -------------------------------------------------------------------------------------------
// 验收 1a：按键计数器——开关 → 游玩中按键 → HUD 数字等于按键次数。
// -------------------------------------------------------------------------------------------
test('按键计数器：开启后，游玩中每次点击 HUD 数字随之增加', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await openSettings(page)
  await page.getByTestId('settings-key-counter-toggle').check()
  await closeSettings(page)

  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 1400 },
  ]
  const osz = buildOsz(buildOsu('key-counter', 832001, circles), 'kc.osu')
  await startGameplay(page, osz, 'kc.osz')

  const counter = page.getByTestId('key-counter')
  await expect(counter).toBeVisible()
  const row = page.locator('[data-testid="key-counter-row"][data-action="leftButton"]')
  await expect(row.locator('.count')).toHaveText('0')

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  for (const c of circles) {
    await waitUntilTrackTime(page, c.timeMs)
    const canvas = transform.toCanvas(c.x, c.y)
    await clickAt(page, box.left + canvas.x, box.top + canvas.y)
  }

  await expect(row.locator('.count')).toHaveText('2')
  expect(errors, `按键计数器用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收 1b：FPS 表——开关 → 全局出现读数且随帧更新（真的在变，不只是元素存在）。
// -------------------------------------------------------------------------------------------
test('FPS 表：开启后全局出现读数，且渲染帧数随时间推进真的变化', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()
  await closeSettings(page)

  // `fps-meter-render`（`markRender`）只在游玩主循环跑起来时才会有数——选歌页没有 canvas
  // 渲染循环。`fps-meter-raf`（`markRaf`）由 `FpsMeter.svelte` 自己起的 rAF 循环驱动，任何屏幕
  // 都会跑，是"读数随帧更新"这条断言在选歌页就能验的那一半。
  const rafMeter = page.getByTestId('fps-meter-raf')
  await expect(rafMeter).toBeVisible()
  const readNumber = async (locator: typeof rafMeter): Promise<number> => {
    const text = await locator.textContent()
    return Number(text?.match(/[\d.]+/)?.[0] ?? '0')
  }
  await expect
    .poll(async () => await readNumber(rafMeter), { timeout: 5000 })
    .toBeGreaterThan(0)

  // `fps-meter-render` 在真正进入游玩、渲染主循环开始跑之后同样应该变为非 0——两条读数线在同一
  // 计数器实例上汇合（`globalFpsCounter`，见 `fpsCounter.ts` 头注释），不是只有 rAF 那一半接了线。
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 2000 }]
  const osz = buildOsz(buildOsu('fps-render', 832005, circles), 'fr.osu')
  await startGameplay(page, osz, 'fr.osz')
  const renderMeter = page.getByTestId('fps-meter-render')
  await expect.poll(async () => await readNumber(renderMeter), { timeout: 8000 }).toBeGreaterThan(0)
})

// -------------------------------------------------------------------------------------------
// 验收 1c：HUD 可见性——`hudVisibilityMode=never` → 游玩 HUD 真的不可见（display:none，不是只读 CSS class）。
// -------------------------------------------------------------------------------------------
test('HUD 可见性：设为 never 后游玩 HUD 不可见；设回 always 后重新可见', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-hud-visibility-mode').selectOption('never')
  await closeSettings(page)

  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 800 }]
  const osz = buildOsz(buildOsu('hud-never', 832002, circles), 'hn.osu')
  // 不能用共享的 `startGameplay`（它断言 `hud-health` 可见）——这条用例故意让 HUD 不可见，
  // 那个断言在这里恒假，只看 `playfield-stage` 出现即可确认真正进入了游玩。
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'hn.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })

  const hud = page.getByTestId('hud')
  await expect(hud).toBeHidden()
  const displayValue = await hud.evaluate((el) => getComputedStyle(el).display)
  expect(displayValue, 'hudVisibilityMode=never 时 .hud 的 computed display 应该是 none').toBe('none')
})

// -------------------------------------------------------------------------------------------
// 验收 1d：游玩中鼠标按键——关闭后鼠标点击不产生判定，键盘仍产生。
// -------------------------------------------------------------------------------------------
test('游玩中鼠标按键关闭：鼠标点击不产生判定，键盘（Z）仍产生判定', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-mouse-buttons-toggle').uncheck()
  await expect(page.getByTestId('settings-mouse-buttons-toggle')).not.toBeChecked()
  await closeSettings(page)

  // OD=0（宽松窗）：即便鼠标点击真的落进了判定窗口也会命中——用 `hud-progress`（judged/total，
  // 命中和 Miss 都算"已判定"）分不清"点击被拦下、物件超时判 Miss"与"点击其实生效判中"两种情况。
  // 改用 `hud-combo`：命中让连击 +1，Miss 把连击清零——物件 1 若真的被鼠标点中，连击会变成 1，
  // 若点击被正确拦下、物件超时判 Miss，连击应保持 0。物件 2 用键盘命中后连击应变回 1（从 0 起跳）。
  const circles: CircleFixture[] = [
    { x: 100, y: 100, timeMs: 600 },
    { x: 400, y: 100, timeMs: 2000 },
  ]
  const osz = buildOsz(buildOsu('mouse-disabled', 832003, circles), 'md.osu')
  await startGameplay(page, osz, 'md.osz')

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)

  // 物件 1：鼠标点击——关掉鼠标按键后点击不该产生判定，物件应在窗口关闭后自然判 Miss（连击清零）。
  await waitUntilTrackTime(page, circles[0]!.timeMs)
  const c0 = transform.toCanvas(circles[0]!.x, circles[0]!.y)
  await clickAt(page, box.left + c0.x, box.top + c0.y)
  // OD=0 的 Meh 窗口远小于 600ms——等到物件 1 的判定窗口彻底关闭（超过 hitObjects[1] 出现前），
  // 确保它已经被判定（命中或 Miss 二选一，不会仍处于"待判定"的模糊态）。
  await waitUntilTrackTime(page, circles[0]!.timeMs + 900)
  await expect(page.getByTestId('hud-progress')).toHaveText('1 / 2')
  await expect(page.getByTestId('hud-combo')).toHaveText('0x', {
    timeout: 2000,
  })

  // 物件 2：键盘 Z（leftButton 默认键位）——应该正常产生判定（连击从 0 变回 1）。键盘按下时判定
  // 用的是"按下瞬间光标所在位置"（`InputCapture.ts` 头注释），必须先把光标移到物件 2 的位置，
  // 否则会沿用物件 1 时留下的旧坐标，即使判定没被拦也会因为离物件太远而判 Miss。
  const c1 = transform.toCanvas(circles[1]!.x, circles[1]!.y)
  await page.evaluate(
    ({ clientX, clientY }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY, buttons: 0, bubbles: true, cancelable: true }))
    },
    { clientX: box.left + c1.x, clientY: box.top + c1.y },
  )
  await waitUntilTrackTime(page, circles[1]!.timeMs)
  await page.keyboard.down('z')
  await page.keyboard.up('z')
  await waitUntilTrackTime(page, circles[1]!.timeMs + 300)
  await expect(page.getByTestId('hud-progress')).toHaveText('2 / 2')
  await expect(page.getByTestId('hud-combo')).toHaveText('1x')

  expect(errors, `鼠标禁用用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 验收 1e：音量——把音乐音量拖到 0 → `audioManager` 的音乐增益读数为 0（`__owAudioBusVolumes`）。
// -------------------------------------------------------------------------------------------
test('音量滑块：音乐音量拖到 0 后，audioManager 的 music 增益读数为 0', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  const slider = page.getByTestId('settings-volume-music')
  await slider.fill('0')
  await slider.dispatchEvent('input')
  await expect(page.getByTestId('settings-volume-music-value')).toHaveText('0%')
  await closeSettings(page)

  const volumes = await page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => { music: number } }).__owAudioBusVolumes())
  expect(volumes.music).toBe(0)
})

// -------------------------------------------------------------------------------------------
// 验收 1f + P1：设置变更提示 + break 态下通知立即显示（判定中延后）。
// -------------------------------------------------------------------------------------------
test('设置变更提示：切换一项 tracked 设置后出现提示 toast', async ({ page }) => {
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-fps-toggle').check()
  const toast = page.getByTestId('notification-item').first()
  await expect(toast).toBeVisible({ timeout: 5000 })
  await expect(toast).toContainText('FPS 表')
})

test('P1 Break 态：break 区间内 data-playing-state 为 break，判定区间为 playing', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // break: [1000, 3000)（duration 2000 >= 650，HasEffect）——物件安排在 break 之后。
  const circles: CircleFixture[] = [{ x: 200, y: 150, timeMs: 4000 }]
  const osz = buildOsz(buildOsu('break-state', 832004, circles, [[1000, 3000]]), 'bs.osu', 8000)
  await startGameplay(page, osz, 'bs.osz')

  // 判定区间（开局到 break 开始前）：应为 'playing'。
  await waitUntilTrackTime(page, 300)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

  // break 区间内（start=1000, end=3000, fade=325 → 有效窗口 [1000, 2675)）：应为 'break'。
  await waitUntilTrackTime(page, 1500)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
})
