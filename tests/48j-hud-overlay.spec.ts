// 48j：游玩 HUD 照官方 `HUDOverlay` 补齐（E2E）。合同：`.scratch/rebuild/issues/48j-leaderboard-hud-leftovers.md` 文末 Agent Brief 与 leader 追加。
// 官方（pinned-b11b274d）：
//   osu.Game/Screens/Play/HUDOverlay.cs:333-359  `updateVisibility()`：Cinema 锁定（`ShowHud.Disabled`）不动；按住显示 HUD 恒显示；否则按模式
//                                         :389-434  `OnPressed` / `OnReleased`：Shift+Tab 轮换 Never → HideDuringGameplay → Always → Never；按住 / 松开 Ctrl
//                                         :37-39、:220  主件层显隐是 300 ms OutQuint 的淡入淡出
//                                         :178-183  游玩区层（`PlayfieldSkinLayer`）不在 hideTargets 里，不随 HUD 隐藏；Cinema 单独 `Hide()` 它（`ModCinema.cs:40`）
//   osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboardScore.cs:37-38、:383-406  行内文字按右层此刻的宽度逐帧显隐（< 150 准确率与连击、< 50 名字与分数）
//   osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboard.cs:74-75  重排 450 ms OutQuint；HUD 在参考画布里，视口缩放不触发这些过渡
// 期望值是官方常量手算的（一个官方单位 u = min(宽 / 1024, 高 / 768) 个屏幕像素），不 import 被测模块里的常量。
//
// 运行：node tools/local/e2e.mjs c-play4 42941 --gpu tests/48j-hud-overlay.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { seekToTrackTime, waitForGameplayPlaying } from './helpers/gameplayReady'
import { evenTimes, importWatchFixture, pressFrames, type WatchFixture } from './helpers/watch27'
import { seedScores, type SeedScore } from './helpers/leaderboardSeed40'
import { reloadAndSelectFirst } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { expectDropdownValue, selectOption } from './helpers/dropdown'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { importSkinViaSettings } from './helpers/skinImport'
import { buildOsk, layoutJson, osuMap, solidPng } from './helpers/skin39i'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/** 首个物件 20000 ⇒ 开场时刻 18000 之前是 break；seek 到 19000 之后一直是 playing（物件每 2 s 一个铺到 42000）。 */
const FIXTURE_LIVE: WatchFixture = { mode: 'osu', setId: 948001, label: '48j live', objectTimes: evenTimes(20_000, 2_000, 12), audioMs: 60_000 }

const HISTORY: SeedScore[] = [
  { id: 'hist-b', totalScore: 700_000, accuracy: 0.5, highestCombo: 80, playedAt: Date.now() - 2 * DAY_MS },
  { id: 'hist-a', totalScore: 900_000, accuracy: 0.75, highestCombo: 120, playedAt: Date.now() - 3 * DAY_MS },
  { id: 'hist-c', totalScore: 500_000, accuracy: 0.25, highestCombo: 40, playedAt: Date.now() - 4 * DAY_MS },
]

async function storedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (k) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const req = db.transaction('kv', 'readonly').objectStore('kv').get(k)
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      }),
    key,
  )
}

async function setHudVisibility(page: Page, mode: 'never' | 'hideDuringGameplay' | 'always'): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await selectOption(page.getByTestId('settings-hud-visibility-mode'), mode)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 从选歌页点「开始」，等游玩真的开始（HUD 可能是隐藏的：不用共享的 `startGameplay`，它断言血条可见）。 */
async function startFromSongSelect(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

/** HUD 入场动画（缩放 0.7 → 1、淡入）走完：`.hud` 的 transform 回到 none、不透明度 1。 */
async function waitHudEntrySettled(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByTestId('hud').evaluate((el) => getComputedStyle(el).transform === 'none' && Number(getComputedStyle(el).opacity) === 1), { timeout: 15_000 })
    .toBe(true)
}

/** 主件层此刻是否看得见：`visibility` 与 `opacity`（淡出走完之后 hidden 0，显示时 visible 1）。 */
async function hudMainLook(page: Page): Promise<string> {
  return page.getByTestId('hud-main').evaluate((el) => `${getComputedStyle(el).visibility} ${Number(getComputedStyle(el).opacity).toFixed(2)}`)
}

interface FadeSample {
  t: number
  shown: boolean
  opacity: number
  visibility: string
}

/** 在页面里逐帧采样主件层，`ms` 毫秒后返回。先起采样、再在测试里按键，按键那一刻落在采样里（`shown` 翻转的那一帧）。 */
function sampleHudMain(page: Page, ms: number): Promise<FadeSample[]> {
  return page.evaluate(
    (duration) =>
      new Promise<FadeSample[]>((resolve) => {
        const el = document.querySelector<HTMLElement>('[data-testid="hud-main"]')!
        const out: FadeSample[] = []
        const t0 = performance.now()
        const frame = (): void => {
          const cs = getComputedStyle(el)
          out.push({ t: performance.now() - t0, shown: el.dataset.shown === 'true', opacity: Number(cs.opacity), visibility: cs.visibility })
          if (performance.now() - t0 < duration) requestAnimationFrame(frame)
          else resolve(out)
        }
        requestAnimationFrame(frame)
      }),
    ms,
  )
}

test.describe('48j：HUD 显隐与 HUD 键', () => {
  test('按住 Ctrl 叫出整份 HUD（从不显示 / 游玩中隐藏），松开 300 ms 淡出；Shift+Tab 依次轮换可见性、每次弹提示条、存下、刷新后保持', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await setHudVisibility(page, 'never')
    await importWatchFixture(page, FIXTURE_LIVE)
    await startFromSongSelect(page)
    await seekToTrackTime(page, 19_000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    await waitHudEntrySettled(page)

    const hud = page.getByTestId('hud')
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')
    await expect(page.getByTestId('hud-health')).toBeHidden()

    // 从不显示：按住 Ctrl 显示，松开隐藏（淡出 300 ms OutQuint，走完才 visibility: hidden）。
    await page.keyboard.down('Control')
    await expect(hud).toHaveAttribute('data-hud-visible', 'true')
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await expect.poll(() => hudMainLook(page)).toBe('visible 1.00')
    const fadeOut = sampleHudMain(page, 900)
    await page.waitForTimeout(150)
    await page.keyboard.up('Control')
    const samples = await fadeOut
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')
    const releasedAt = samples.find((s) => !s.shown)?.t
    expect(releasedAt, `采样里有松开的那一帧：${JSON.stringify(samples.slice(0, 8))}`).toBeDefined()
    const after = samples.filter((s) => s.t >= releasedAt!).map((s) => ({ ...s, t: s.t - releasedAt! }))
    expect(after.some((s) => s.opacity > 0.05 && s.opacity < 0.95), `松开后有中间的不透明度（淡出，不是瞬时）：${JSON.stringify(after.slice(0, 6))}`).toBe(true)
    const hiddenAt = after.find((s) => s.visibility === 'hidden')?.t
    expect(hiddenAt, `淡出走完之后 visibility: hidden：${JSON.stringify(after)}`).toBeDefined()
    expect(hiddenAt!, '300 ms 的淡出走完之前不收起').toBeGreaterThanOrEqual(250)
    expect(hiddenAt!, '300 ms 的淡出走完就收起（容差两帧）').toBeLessThanOrEqual(400)
    await expect(page.getByTestId('hud-health')).toBeHidden()

    // Shift+Tab 第一次：从不显示 → 游玩中隐藏（判定中仍隐藏），提示条、存下；按住 Ctrl 同样叫得出。
    const toastValue = page.getByTestId('osd-toast-value')
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('osd-toast')).toBeVisible()
    await expect(toastValue).toHaveText('游玩中隐藏')
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('hideDuringGameplay')
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')
    await page.keyboard.down('Control')
    await expect(hud).toHaveAttribute('data-hud-visible', 'true')
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await page.keyboard.up('Control')
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')
    await expect(page.getByTestId('hud-health')).toBeHidden()

    // 第二次：总是显示。
    await page.keyboard.press('Shift+Tab')
    await expect(toastValue).toHaveText('总是显示')
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('always')
    await expect(hud).toHaveAttribute('data-hud-visible', 'true')
    await expect(page.getByTestId('hud-health')).toBeVisible()

    // 第三次：从不显示。
    await page.keyboard.press('Shift+Tab')
    await expect(toastValue).toHaveText('从不显示')
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('never')
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')
    await expect(page.getByTestId('hud-health')).toBeHidden()

    // 刷新：设置页读到的就是最后那一次。
    await page.reload()
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expectDropdownValue(page.getByTestId('settings-hud-visibility-mode'), 'never')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('改键：把「切换游戏内界面」改到 F8 之后，Shift+Tab 不再轮换，F8 轮换', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-global').click()
    await selectOption(page.getByTestId('keybinds-global-category-select'), 'inGame')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="toggleInGameInterface"][data-slot-index="0"]')
    await slot.click()
    await page.keyboard.press('F8')
    await expect(slot).toHaveText('F8')
    await page.getByTestId('settings-keybinds-subpanel-back').click()
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()

    await importWatchFixture(page, FIXTURE_LIVE)
    await startFromSongSelect(page)
    await seekToTrackTime(page, 19_000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    const hud = page.getByTestId('hud')
    await expect(hud).toHaveAttribute('data-hud-visible', 'true')

    await page.keyboard.press('F8')
    await expect(page.getByTestId('osd-toast-value')).toHaveText('从不显示')
    await expect.poll(() => storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key)).toBe('never')
    await expect(hud).toHaveAttribute('data-hud-visible', 'false')

    // 旧键放在最后按：没人接的 Shift+Tab 走浏览器的焦点后退，游玩屏里没有可聚焦的元素，焦点离开页面、窗口失焦即暂停（本仓 `onWindowBlur`），之后的按键不再归 HUD。
    await page.keyboard.press('Shift+Tab')
    await page.waitForTimeout(300)
    expect(await storedSetting(page, SETTINGS_SCHEMA.hudVisibilityMode.key), '旧键不再轮换（设置仍是从不显示）').toBe('never')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('皮肤的游玩区层不随 HUD 隐藏（从不显示时照常显示）；CN 局里它收起', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(
      page,
      buildOsk({
        'fixture-48j.png': solidPng(64, 32, [255, 0, 0]),
        'Playfield.json': layoutJson([{ type: 'SkinnableSprite', x: 0, y: 0, anchor: 18, origin: 18, settings: { sprite_name: 'fixture-48j.png' } }], 'osu'),
      }),
    )
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await setHudVisibility(page, 'never')
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-48j.osz', mimeType: 'application/octet-stream', buffer: osuMap(948003) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    // AT 观看：HUD 设为从不显示，游玩区层照常显示。
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-at').click()
    await closeSongSelectMods(page)
    await startFromSongSelect(page)
    await expect(page.getByTestId('watch-overlay'), '这是观看局').toHaveCount(1)
    await waitHudEntrySettled(page)

    const sprite = page.locator('[data-testid="skin-layer-Playfield"] [data-testid="skin-sprite"]')
    await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
    await expect(sprite, 'HUD 隐藏（从不显示），游玩区层照常显示').toBeVisible()
    await expect.poll(() => hudMainLook(page)).toBe('hidden 0.00')

    // 退出，选 CN（顶掉 AT）再开一局：游玩区层收起（`ModCinema.cs:40` 的 `PlayfieldSkinLayer.Hide()`）。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await openSongSelectMods(page)
    await page.getByTestId('mod-chip-cn').click()
    await closeSongSelectMods(page)
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
    await startFromSongSelect(page)
    await expect(page.getByTestId('watch-overlay'), '这是观看局').toHaveCount(1)
    await expect(page.getByTestId('hud-playfield-layer')).toHaveAttribute('data-shown', 'false')
    await expect(sprite, 'CN：游玩区层收起').toBeHidden()
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

/** 导入夹具、播种成绩、重载选歌页并选中、点「开始」，等游玩真的开始。 */
async function startLive(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, FIXTURE_LIVE)
  await seedScores(page, HISTORY)
  await reloadAndSelectFirst(page)
  await startFromSongSelect(page)
  await waitHudEntrySettled(page)
}

interface TextSample {
  t: number
  /** 右层此刻的宽（官方单位）：布局宽（不含斜切）÷ u。 */
  width: number
  accuracy: boolean
  name: boolean
}

/** 逐帧采样第一行：右层宽与行内两段文字是否显示（`display` 不是 none）。 */
function sampleRowText(page: Page, ms: number): Promise<TextSample[]> {
  return page.evaluate(
    (duration) =>
      new Promise<TextSample[]>((resolve) => {
        const u = Math.min(window.innerWidth / 1024, window.innerHeight / 768)
        const row = document.querySelector<HTMLElement>('[data-testid="gameplay-leaderboard-row"]')!
        const right = row.querySelector<HTMLElement>('.gl-right')!
        const shown = (id: string): boolean => getComputedStyle(row.querySelector(`[data-testid="${id}"]`)!).display !== 'none'
        const out: TextSample[] = []
        const t0 = performance.now()
        const frame = (): void => {
          out.push({ t: performance.now() - t0, width: parseFloat(getComputedStyle(right).width) / u, accuracy: shown('gameplay-leaderboard-accuracy'), name: shown('gameplay-leaderboard-name') })
          if (performance.now() - t0 < duration) requestAnimationFrame(frame)
          else resolve(out)
        }
        requestAnimationFrame(frame)
      }),
    ms,
  )
}

/** 每一帧的文字显隐都与那一帧右层的宽一致（阈值 150 / 50，`DrawableGameplayLeaderboardScore.cs:37-38`）；离阈值 1.5 单位以内的帧不判（宽度读数取整）。 */
function expectTextFollowsWidth(samples: TextSample[], label: string): void {
  const wrong = samples.filter((s) => (Math.abs(s.width - 150) > 1.5 && s.accuracy !== s.width >= 150) || (Math.abs(s.width - 50) > 1.5 && s.name !== s.width >= 50))
  expect(wrong, `${label}：文字显隐与右层宽不一致的帧`).toEqual([])
}

test.describe('48j：游玩排行榜的行内文字与视口缩放', () => {
  test('展开 / 折叠途中，行内文字按右层此刻的宽逐帧显隐：中途有「名字在、准确率不在」的帧', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await startLive(page)
    await seekToTrackTime(page, 19_000)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')
    await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-expanded', 'false')
    await page.waitForTimeout(700) // 折叠的 500 ms 走完

    const expanding = sampleRowText(page, 800)
    await page.waitForTimeout(100)
    await page.keyboard.down('Control')
    const up = await expanding
    expectTextFollowsWidth(up, '展开')
    expect(up[0]!.width, '起点是折叠宽 19').toBeLessThan(20)
    expect(up[up.length - 1]!.width, '终点是展开宽 181.6').toBeGreaterThan(180)
    expect(up.some((s) => s.name && !s.accuracy), `展开途中名字先出现、准确率后出现：${JSON.stringify(up.map((s) => [Math.round(s.t), Math.round(s.width), s.name, s.accuracy]))}`).toBe(true)

    const collapsing = sampleRowText(page, 800)
    await page.waitForTimeout(100)
    await page.keyboard.up('Control')
    const down = await collapsing
    expectTextFollowsWidth(down, '折叠')
    expect(down.some((s) => s.name && !s.accuracy), `折叠途中准确率先隐藏、名字后隐藏：${JSON.stringify(down.map((s) => [Math.round(s.t), Math.round(s.width), s.name, s.accuracy]))}`).toBe(true)
    expect(down[down.length - 1]!.width).toBeLessThan(20)
    expect(down[down.length - 1]!.name || down[down.length - 1]!.accuracy, '折叠之后两段文字都不显示').toBe(false)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('视口缩放：下一帧起行的位置与面板宽就是新单位下的终值，不走过渡', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await startLive(page)
    // 开场之前（break）：展开，4 行（3 条历史 + 本局）。
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
    await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-expanded', 'true')
    await expect(page.getByTestId('gameplay-leaderboard')).toHaveAttribute('data-row-count', '4')
    await page.waitForTimeout(700)

    for (const size of [
      { width: 1024, height: 768 },
      { width: 1600, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size)
      const read = await page.evaluate(
        () =>
          new Promise<{ u: number; tops: number[]; widths: number[] }>((resolve) => {
            requestAnimationFrame(() => {
              const u = Math.min(window.innerWidth / 1024, window.innerHeight / 768)
              const board = document.querySelector('[data-testid="gameplay-leaderboard"]')!.getBoundingClientRect()
              const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="gameplay-leaderboard-row"]')]
              const tops = rows.map((r) => r.getBoundingClientRect().top - board.top).sort((a, b) => a - b)
              const widths = rows.map((r) => parseFloat(getComputedStyle(r.querySelector('.gl-panel')!).width))
              resolve({ u, tops, widths })
            })
          }),
      )
      const label = `${size.width}×${size.height}`
      read.tops.forEach((top, i) => expect(Math.abs(top - i * 40.5 * read.u), `${label} 第 ${i + 1} 行的位置：期望 ${(i * 40.5 * read.u).toFixed(2)}，实测 ${top.toFixed(2)}`).toBeLessThan(1))
      // 展开时面板宽 = 左层 + 右层：加宽的行（第 1 名、本局）77 + 181.6，其余 57 + 181.6。
      const extended = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="gameplay-leaderboard-row"]')].map((r) => r.dataset.extended === 'true'))
      extended.forEach((ext, i) => expect(Math.abs(read.widths[i]! - (ext ? 258.6 : 238.6) * read.u), `${label} 第 ${i + 1} 个面板宽（实测 ${read.widths[i]!.toFixed(2)}）`).toBeLessThan(1))
    }
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

// 名次变化的重排照旧走 450 ms OutQuint（48j 只把视口缩放从过渡里拿掉）。看回放：本局从 0 分往上爬，越过两条历史成绩。
const CLIMB_TIMES = evenTimes(1000, 600, 12)
const CLIMB_FIXTURE: WatchFixture = { mode: 'osu', setId: 948002, label: '48j climb', objectTimes: CLIMB_TIMES, audioMs: 14_000 }
const CLIMB_HISTORY: SeedScore[] = [
  { id: 'replay', totalScore: 1_000_000, accuracy: 1, highestCombo: 12, playedAt: Date.now() - DAY_MS, frames: pressFrames('osu', CLIMB_TIMES) },
  { id: 'h300', totalScore: 300_000, accuracy: 0.9, highestCombo: 5, playedAt: Date.now() - 2 * DAY_MS },
  { id: 'h100', totalScore: 100_000, accuracy: 0.9, highestCombo: 3, playedAt: Date.now() - 3 * DAY_MS },
]

test('名次变化的重排仍有 450 ms 过渡：本局那一行在两个位置之间有中间值，约 450 ms 走完', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWatchFixture(page, CLIMB_FIXTURE)
  await seedScores(page, CLIMB_HISTORY)
  await reloadAndSelectFirst(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3, { timeout: 20_000 })
  await page.locator('[data-testid="score-row"][data-score-id="replay"]').click()
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)

  const samples = await page.evaluate(async (maxMs) => {
    const out: { t: number; position: number; top: number }[] = []
    const t0 = performance.now()
    await new Promise<void>((resolve) => {
      const frame = (): void => {
        const row = document.querySelector<HTMLElement>('[data-testid="gameplay-leaderboard-row"][data-tracked="true"]')
        const board = document.querySelector('[data-testid="gameplay-leaderboard"]')
        if (row && board) out.push({ t: performance.now() - t0, position: Number(row.dataset.position), top: row.getBoundingClientRect().top - board.getBoundingClientRect().top })
        if (performance.now() - t0 < maxMs) requestAnimationFrame(frame)
        else resolve()
      }
      requestAnimationFrame(frame)
    })
    return out
  }, 9_000)
  const u = await page.evaluate(() => Math.min(window.innerWidth / 1024, window.innerHeight / 768))

  const changes = samples.map((s, i) => ({ s, i })).filter(({ s, i }) => i > 0 && s.position !== samples[i - 1]!.position)
  expect(changes.length, `本局名次至少变了一次：${JSON.stringify(samples.filter((_, i) => i % 10 === 0).map((s) => [Math.round(s.t), s.position]))}`).toBeGreaterThanOrEqual(1)
  for (const { s, i } of changes) {
    const fromTop = (samples[i - 1]!.position - 1) * 40.5 * u
    const toTop = (s.position - 1) * 40.5 * u
    const window450 = samples.filter((x) => x.t >= s.t && x.t <= s.t + 450 && x.position === s.position)
    const between = window450.filter((x) => Math.abs(x.top - fromTop) > 1 && Math.abs(x.top - toTop) > 1)
    expect(between.length, `名次 ${samples[i - 1]!.position} → ${s.position}：450 ms 里有中间位置（${JSON.stringify(window450.map((x) => [Math.round(x.t - s.t), Math.round(x.top)]))}）`).toBeGreaterThanOrEqual(1)
    const settled = samples.find((x) => x.t >= s.t + 520 && x.position === s.position)
    if (settled) expect(Math.abs(settled.top - toTop), `名次 ${s.position} 约 450 ms 之后落定`).toBeLessThan(1)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
