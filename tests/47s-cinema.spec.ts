// 47s：Cinema 是官方的 CN mod（`MultiMod(AT, CN)` 展开后 Mods 面板 Automation 栏的第二张卡）。
// 官方 `osu.Game/Rulesets/Mods/ModCinema.cs`（pinned-b11b274d），随局开始施加（`Player.cs:1148-1149`）：
//   :20-22  游玩区 `Hide()`（`AlwaysPresent` 保住打击音）            → 渲染读数 `__owPlayfieldRoot` 从第一帧起不画 + 画面像素 + `__owHitSoundLog` 仍在涨
//   :37-38  `ShowHud = false` 且锁定（`HUDOverlay.updateVisibility` 先查 `Disabled`，`HUDOverlay.cs:335-336`） → `data-hud-visible`，按住 Ctrl（HoldForHUD）、Shift+Tab 叫不回
//   :45-46  背景与故事板 `IgnoreUserSettings`                         → 用户压暗 1、模糊 1 时背景走到 Cinema 的压暗 0.1、σ 0（`gameplayVisual.ts` 的 `CINEMA_BACKDROP_DIM`）
//   :48     `BreakOverlay.Hide()`                                     → 休息段里 `break-overlay` 不显示（AT 局对照：显示）
//   :49     `ReplayOverlay.Hide()`                                    → 浮层从头到尾收起；Ctrl+H 叫不回，设置也不翻（外层透明后不在场，不收按键）
//   回放的播放键（Space）不在 `ReplayOverlay` 里（`ReplayPlayer.OnPressed`），照常生效。
// 第二条：CN 是每一局的 mod，选 CN 全部收起，取消 CN 选 AT 一切恢复。
// 第三条：已选 CN 时按 Ctrl+Enter，CN 与追加的 AT 互斥、双双被去掉再追加 AT（`SoloSongSelect.cs:117-120`、`ModUtils.cs:76-84`）：开出来是普通 Autoplay。
//
// 夹具全是脚本生成的（谱面文本、纯灰 PNG 背景、合成 WAV）。
// 运行：node tools/local/e2e.mjs 47s 42970 --gpu tests/47s-cinema.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { backdropState, buildFixtureOsz, grayPng, shotRegion, stageBox, waitBackdropSettled } from './helpers/framebuffer36c'
import { evenTimes, openWatch, playState, pressFrames, readTrackTime, readWatchProbe, type WatchFixture } from './helpers/watch27'
import { advanceToAssembled, advanceToRelease, installFocusStub, installLoaderClock, loaderRoot } from './helpers/loader16b'

test.setTimeout(150_000)

const BG_GRAY = 200
/** 圆圈每 300 ms 一个、AR9（预显 600 ms）：画面中央任何时刻都至少有两个圆圈。 */
const CIRCLE_TIMES = evenTimes(1000, 300, 50)

/** 左右交替放在正中两侧（x 226 / 286）。全放在同一点会被堆叠（`StackLeniency` 0.7 × 预显 600 = 420 ms > 间隔 300 ms），
 *  前面的圆圈一路往左上偏出画面中央；交替之后相邻两个隔 60 px、同位置的隔 600 ms，都不堆。 */
function cinemaOsz(title: string): Buffer {
  return buildFixtureOsz({
    title,
    background: grayPng(BG_GRAY),
    hitObjects: CIRCLE_TIMES.map((t, i) => `${i % 2 === 0 ? 226 : 286},192,${t},1,0,0:0:0:0:`),
    audioMs: 18_000,
  })
}

/** 设置页：背景压暗、模糊（同 37b 的 `applySettings`）。 */
async function applyDimBlur(page: Page, dim: number, blur: number): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  for (const [testid, level] of [['settings-background-dim', dim], ['settings-background-blur', blur]] as const) {
    await page.getByTestId(testid).evaluate((el, v) => {
      const input = el as HTMLInputElement
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, Math.round(level * 100))
  }
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 面板里点 AT 或 CN 的卡片。两者互斥（`ModAutoplay.cs:26`、`ModCinema.cs:33`）：点一个会顶掉另一个。 */
async function chooseAutomation(page: Page, acronym: 'AT' | 'CN'): Promise<void> {
  const other = acronym === 'AT' ? 'cn' : 'at'
  await openSongSelectMods(page)
  await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
  await expect(page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId(`mod-chip-${other}`), `点 ${acronym} 顶掉 ${other.toUpperCase()}`).toHaveAttribute('aria-pressed', 'false')
  await closeSongSelectMods(page)
}

async function startWatch(page: Page): Promise<void> {
  // 每一局开始前重置主音轨捕获（跨局不重置，装配时会报「捕获仍认定上一局的 buffer 是主音轨」，同 44d / 46e）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay'), '这是观看局').toHaveCount(1)
}

async function backToSongSelect(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
}

interface PlayfieldRootReading {
  /** 玩法根与它的全部祖先都 `visible && renderable`（Pixi 会不会画它）。 */
  drawn: boolean
  /** 渲染器挂在玩法根下的子节点数（物件、光标都在里面：不画 ≠ 没有）。 */
  childCount: number
}

async function playfieldRoot(page: Page): Promise<PlayfieldRootReading | null> {
  return page.evaluate(() => (window as unknown as { __owPlayfieldRoot?: () => PlayfieldRootReading | null }).__owPlayfieldRoot?.() ?? null)
}

async function hitSoundCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owHitSoundLog?: { kind: string }[] }).__owHitSoundLog?.filter((e) => e.kind === 'judgement').length ?? -1)
}

/** 画面正中一块（宽高各 30%）的亮度：均值与标准差。圆圈在 (226,192) / (286,192)，正落在这块里；HUD、浮层都在四周。 */
async function centreLuma(page: Page): Promise<{ mean: number; spread: number }> {
  const b = await stageBox(page)
  const png = await shotRegion(page, { x: b.x + b.width * 0.35, y: b.y + b.height * 0.35, width: b.width * 0.3, height: b.height * 0.3 })
  const luma: number[] = []
  for (let y = 2; y < png.height; y += 4) {
    for (let x = 2; x < png.width; x += 4) {
      const [r, g, bl] = png.getPixel(x, y)
      luma.push(0.2126 * r + 0.7152 * g + 0.0722 * bl)
    }
  }
  const mean = luma.reduce((a, v) => a + v, 0) / luma.length
  const spread = Math.sqrt(luma.reduce((a, v) => a + (v - mean) ** 2, 0) / luma.length)
  return { mean, spread }
}

test('选 CN 开局：从第一帧起游玩区不画、打击音照发；HUD、回放浮层收起，Ctrl+H 与 HUD 键叫不回；用户压暗 1 时背景按 Cinema 的 0.1 显示、不模糊（AT 局作对照）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await applyDimBlur(page, 1, 1)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-47s.osz', mimeType: 'application/octet-stream', buffer: cinemaOsz('47s Cinema') })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })

  // 对照：AT 局。用户设置生效（压暗 1、σ 25），物件在画，HUD 与横幅在。
  await chooseAutomation(page, 'AT')
  await startWatch(page)
  await waitBackdropSettled(page, { dim: 1, blurSigma: 25 })
  await expect.poll(() => hitSoundCount(page), { message: 'autoplay 在判定、在发打击音' }).toBeGreaterThan(0)
  const atRoot = await playfieldRoot(page)
  expect(atRoot, '缺少 __owPlayfieldRoot 钩子').not.toBeNull()
  expect(atRoot!.drawn).toBe(true)
  const pxAt = await centreLuma(page)
  expect(pxAt.spread, `AT 局画面中央有圆圈（背景全黑，亮度不均匀），实测 σ ${pxAt.spread.toFixed(1)}`).toBeGreaterThan(8)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'true')
  await expect(page.getByTestId('watch-banner')).toBeVisible()
  await backToSongSelect(page)

  // CN 局：放行之后的第一次读数就已经不画（不是开局之后才收起）。
  await chooseAutomation(page, 'CN')
  await startWatch(page)
  const first = await playfieldRoot(page)
  expect(first, '缺少 __owPlayfieldRoot 钩子').not.toBeNull()
  expect(first!.drawn, 'CN 局从第一帧起玩法根不画（ModCinema.cs:20-22，随局施加）').toBe(false)
  expect(first!.childCount, '物件与光标都还在，只是不画').toBeGreaterThan(0)
  expect(await page.getByTestId('hud').getAttribute('data-hud-visible'), 'HUD 从第一帧起收起').toBe('false')
  expect(await page.getByTestId('watch-overlay').getAttribute('data-visible'), '回放浮层从第一帧起收起').toBe('false')
  const soundsAtStart = await hitSoundCount(page)
  await expect.poll(() => hitSoundCount(page), { timeout: 5000, message: '打击音照发' }).toBeGreaterThan(soundsAtStart + 2)
  await expect(page.getByTestId('watch-banner')).toBeHidden()
  await expect(page.getByTestId('watch-controls')).toBeHidden()

  // 背景：无视用户的压暗与模糊（Cinema 的值）。像素：中央是背景灰 × (1 − 0.1)，均匀。
  await waitBackdropSettled(page, { dim: 0.1, blurSigma: 0 })
  expect((await backdropState(page))!.blurTarget).toBe(0)
  await expect
    .poll(async () => (await centreLuma(page)).spread, { timeout: 5000, message: '画面中央没有圆圈：亮度均匀' })
    .toBeLessThan(2)
  const pxCn = await centreLuma(page)
  expect(Math.abs(pxCn.mean - BG_GRAY * 0.9), `背景按压暗 0.1 显示（期望 ${BG_GRAY * 0.9}，实测 ${pxCn.mean.toFixed(1)}）`).toBeLessThan(4)

  // 叫不回：Ctrl+H（浮层的设置也不翻）、按住 Ctrl（HoldForHUD）、Shift+Tab（ToggleInGameInterface，48j 接上；设置照样轮换，`HUDOverlay.cs:400-416`，HUD 仍锁着，`:335`）、
  // 指针移到右缘（面板不因指针展开）。
  await page.keyboard.press('Control+KeyH')
  await page.waitForTimeout(300)
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'false')
  await expect(page.getByTestId('watch-banner')).toBeHidden()
  expect((await readWatchProbe(page)).overlayVisible, 'Ctrl+H 不翻「显示回放设置浮层」').toBe(true)
  await page.keyboard.down('Control')
  await page.waitForTimeout(300)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  await page.keyboard.up('Control')
  for (const value of ['从不显示', '游玩中隐藏', '总是显示']) {
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('osd-toast-value'), 'Shift+Tab 照样轮换可见性设置').toHaveText(value)
    await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  }
  const vp = page.viewportSize()!
  await page.mouse.move(vp.width - 4, vp.height / 2)
  await page.waitForTimeout(300)
  await expect(page.getByTestId('watch-controls')).toBeHidden()
  expect((await playfieldRoot(page))!.drawn).toBe(false)

  // 回放的播放键照常（Space 暂停 / 继续，`ReplayPlayer.OnPressed`）。
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('playing')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

const REPLAY_TIMES = evenTimes(1000, 300, 40)

function replayFixture(): WatchFixture {
  return { mode: 'osu', setId: 470472, label: '47s replay', objectTimes: REPLAY_TIMES, audioMs: 16_000 }
}

test('CN 是每一局的 mod：选 CN 全部收起，取消 CN 选回 AT 一切恢复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await openWatch(page, replayFixture(), pressFrames('osu', REPLAY_TIMES))
  await backToSongSelect(page)

  // 同一张谱面选 AT：玩法根在画、HUD 可见。
  await chooseAutomation(page, 'AT')
  await startWatch(page)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'true')
  await expect.poll(async () => (await playfieldRoot(page))?.drawn, { message: 'AT 局玩法根在画（入场层淡入之后）' }).toBe(true)
  await backToSongSelect(page)

  // 选 CN：全部收起。
  await chooseAutomation(page, 'CN')
  await startWatch(page)
  expect((await playfieldRoot(page))?.drawn).toBe(false)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'false')
  await backToSongSelect(page)

  // 取消 CN、选回 AT（点 AT 顶掉 CN）：一切恢复。
  await chooseAutomation(page, 'AT')
  await startWatch(page)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'true')
  await expect.poll(async () => (await playfieldRoot(page))?.drawn, { message: 'AT 局玩法根在画（入场层淡入之后）' }).toBe(true)
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'true')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('已选 CN 时按 Ctrl+Enter：开出来是普通 AT 局（CN 被去掉），HUD 可见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installLoaderClock(page)
  await installFocusStub(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-47s-ctrl.osz', mimeType: 'application/octet-stream', buffer: cinemaOsz('47s Cinema Ctrl') })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await chooseAutomation(page, 'CN')

  await page.keyboard.press('Control+Enter')
  const loader = loaderRoot(page)
  await expect(loader).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('loader-mod-at')).toBeVisible()
  await expect(page.getByTestId('loader-mod-cn'), 'CN 与追加的 AT 互斥，被去掉').toHaveCount(0)
  await advanceToAssembled(page)
  await advanceToRelease(page)
  await waitForGameplayPlaying(page)

  await expect(page.getByTestId('watch-overlay')).toHaveCount(1)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'true')
  // 这条用手动的过渡屏时钟，入场层停在淡入之前，所以不读含祖先的 `drawn`；改看 CN 才会收起的回放浮层，以及物件在玩法根下。
  expect((await playfieldRoot(page))?.childCount ?? 0).toBeGreaterThan(0)
  await expect(page.getByTestId('watch-overlay'), '不是 CN 局：回放浮层在').toHaveAttribute('data-visible', 'true')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 休息段 [3000, 8000]（`2,3000,8000`）前后各有圆圈：AR9 下休息段收窄后仍覆盖 4500–6500。 */
const BREAK_CIRCLES = [...evenTimes(1000, 300, 6), ...evenTimes(9000, 300, 6)]

function breakOsz(): Buffer {
  return buildFixtureOsz({
    title: '47s Cinema break',
    hitObjects: BREAK_CIRCLES.map((t, i) => `${i % 2 === 0 ? 226 : 286},192,${t},1,0,0:0:0:0:`),
    events: '2,3000,8000',
    audioMs: 12_000,
  })
}

async function waitTrackTime(page: Page, ms: number): Promise<void> {
  await expect.poll(() => readTrackTime(page), { timeout: 15_000 }).toBeGreaterThan(ms)
}

test('休息层：AT 局里休息段照常显示，CN 局里不显示（ModCinema.cs:48 `BreakOverlay.Hide()`）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-47s-break.osz', mimeType: 'application/octet-stream', buffer: breakOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })

  await chooseAutomation(page, 'AT')
  await startWatch(page)
  await waitTrackTime(page, 4500)
  await expect(page.getByTestId('break-overlay'), 'AT 局：休息段里显示').toHaveAttribute('data-visible', 'true')
  await backToSongSelect(page)

  await chooseAutomation(page, 'CN')
  await startWatch(page)
  await waitTrackTime(page, 4500)
  // 休息段 4500–6500 之间每 250 ms 读一次，都不显示。
  let readings = 0
  for (let i = 0; i < 8; i++) {
    const t = await readTrackTime(page)
    if (t > 6500) break
    expect(await page.getByTestId('break-overlay').getAttribute('data-visible'), `CN 局 ${Math.round(t)} ms：休息层不显示`).toBe('false')
    readings++
    await page.waitForTimeout(250)
  }
  expect(readings, '休息段里至少读到三次').toBeGreaterThanOrEqual(3)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
