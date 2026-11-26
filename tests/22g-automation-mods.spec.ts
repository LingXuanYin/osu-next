// 22g：自动化类 mod（RX / SO / AT / CN）与 Autoplay 的产品入口的端到端。Cinema 是 CN mod（298），效果细项见 47s spec。
//
// 真实入口：选歌页 → Ctrl+Enter / 面板里的 AT / RX / SO 芯片 → 过渡屏 → 游玩 → 结算页。不改屏幕状态，不给 `Gameplay` 直接塞属性。
//
// 运行：node tools/local/e2e.mjs 22g 42159 --gpu tests/22g-automation-mods.spec.ts
//
// 覆盖：
//   1. Ctrl+Enter：过渡屏仍是实况入口、mod 里带 AT（不兼容的 AP 被去掉，其余的 HD 保留）；游玩是 autoplay（有观看面板、1.00x、谱面时间按墙钟走）；
//      Esc 回选歌页后，选中的 mod 与进入前完全一样（官方只对这一局追加 Autoplay，`SoloSongSelect.cs:97-127`）。
//   2. 面板里选 AT：与 Ctrl+Enter 同一条路；跑完进结算页：准确率 100%、第一帧就是终态（D296，官方 `ResultsScreen.cs:184-187`）、
//      不写成绩、不写最近游玩（官方 `ReplayPlayer` 不是 `SubmittingPlayer`）。
//   2b. 面板里选 CN（298）：同样是 autoplay 局（官方 `OfType<ModAutoplay>()`），结算页 mods 是 CN、准确率 100%、不写成绩、不写最近游玩；
//      结算页「回放」重开的仍是 CN 局（`lastPlay.mods` 带 CN）。
//   3. RX（osu!）：光标停在圆上、玩家一下不按，全部 Great（`OsuModRelax.cs`）；对照：真人局的分数在结算页时钟 0 时不透明度是 0，
//      证明 2 里「第一帧不透明度 1」不是时钟没动。
//   4. SO：只有一个转盘、玩家不输入，准确率 100%（`OsuModSpunOut.cs`）。
//   5. RX（catch）：接盘位置跟着鼠标横坐标（`CatchModRelax.cs`）：果实在 x=100，鼠标把接盘带到那里才接得住。
//   6. AT + HT（47v 的后续）：游玩屏把这一局的 mod 速率交给 autoplay 生成器，OD 10 的转盘在 HT 下吃满 8 个 bonus
//      （`OsuAutoGenerator.cs:361-373` 的帧角度先除以速率，ruleset 再乘回去，`SpinnerRotationTracker.cs:106-107`）。
//
// 预期值全部手写（谱面里的时刻 / 位置、官方的行为），不 import 产品里的计算函数；只借用 `createOsuPlayfieldTransform` 把谱面坐标换成屏幕坐标
// （46g 同款）；catch 的坐标映射由用例自己用两次鼠标移动标定，不读产品常数。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { advanceToAssembled, advanceToRelease, installFocusStub, installLoaderClock, loaderRoot, nextFrames } from './helpers/loader16b'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

test.setTimeout(120_000)

const circle = (x: number, y: number, t: number): string => `${x},${y},${t},1,0,0:0:0:0:`

/** 8 个圆，2000 起每 1000 ms 一个（间隔大于叠放阈值，不会叠在一起）。 */
const CIRCLE_TIMES = [2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000]
const CIRCLES_OSZ = (setId: number): Buffer => mapOsz25e({ mode: 0, setId, objects: CIRCLE_TIMES.map((t, i) => circle(i % 2 === 0 ? 128 : 384, 192, t)), audioMs: 11_000 })

/** 全部叠在 (256,192) 的 6 个圆：光标停一个点就够。2000 起每 1000 ms。 */
const STACKED_OSZ = (setId: number): Buffer => mapOsz25e({ mode: 0, setId, objects: [2000, 3000, 4000, 5000, 6000, 7000].map((t) => circle(256, 192, t)), audioMs: 9000 })

async function open(page: Page, osz: Buffer): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importMap25e(page, osz)
}

async function chooseMods(page: Page, acronyms: readonly string[]): Promise<void> {
  await openSongSelectMods(page)
  for (const acronym of acronyms) await page.getByTestId(`mod-chip-${acronym.toLowerCase()}`).click()
  await closeSongSelectMods(page)
}

async function footerMods(page: Page): Promise<string[]> {
  const text = (await page.getByTestId('footer-mods-summary-mods').textContent()) ?? ''
  return text.split(/\s+/).filter((s) => s !== '')
}

async function pressedChips(page: Page): Promise<string[]> {
  await openSongSelectMods(page)
  const pressed = await page.locator('[data-testid^="mod-chip-"][aria-pressed="true"]').evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('mod-chip-', '').toUpperCase()))
  await closeSongSelectMods(page)
  return pressed.sort()
}

async function stageBox(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: el.clientWidth, height: el.clientHeight }
  })
}

/** 结算页的手动时钟冻结在 0（`window.__owResultsClock`，46g 同款）：真人局的时间线停在第一帧，autoplay 的则直接是终态。 */
async function freezeResultsClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { t: 0 }
    const w = window as unknown as { __owResultsClockState: { t: number }; __owResultsClock: { now(): number } }
    w.__owResultsClockState = state
    w.__owResultsClock = { now: () => state.t }
  })
}

async function waitForResults(page: Page): Promise<void> {
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await nextFrames(page, 3)
}

async function readOpacity(page: Page, testId: string): Promise<number> {
  return page.getByTestId(testId).evaluate((el) => Number(getComputedStyle(el).opacity))
}

/** 某个 IndexedDB 库里某个对象仓的条数；库或仓不存在返回 null。 */
async function idbCount(page: Page, dbName: string, storeName: string): Promise<number | null> {
  return page.evaluate(
    ({ dbName, storeName }) =>
      new Promise<number | null>((resolve, reject) => {
        const req = indexedDB.open(dbName)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.close()
            resolve(null)
            return
          }
          const count = db.transaction(storeName, 'readonly').objectStore(storeName).count()
          count.onsuccess = () => {
            db.close()
            resolve(count.result)
          }
        }
      }),
    { dbName, storeName },
  )
}

async function trackTimeMs(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number | null }).__owCurrentTrackTimeMs?.() ?? Number.NaN)
}

test('Ctrl+Enter：过渡屏带 AT（不兼容的 AP 去掉、HD 保留），autoplay 以 1.00x 演出；回选歌页后选中的 mod 不变', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installLoaderClock(page)
  await installFocusStub(page)
  await open(page, CIRCLES_OSZ(922001))

  await chooseMods(page, ['HD', 'AP'])
  expect(await footerMods(page), '前提：选中的是 HD、AP').toEqual(['HD', 'AP'])

  await page.keyboard.press('Control+Enter')

  const loader = loaderRoot(page)
  await expect(loader).toBeVisible({ timeout: 15_000 })
  await expect(loader, 'autoplay 入口仍是实况过渡屏（官方 `SoloSongSelect.createPlayer` 走普通 PlayerLoader）').toHaveAttribute('data-loader-entry', 'live')
  await expect(page.getByTestId('loader-mod-at')).toBeVisible()
  await expect(page.getByTestId('loader-mod-hd')).toBeVisible()
  await expect(page.getByTestId('loader-mod-ap'), '与 AT 不兼容的 AP 只在这一局被去掉').toHaveCount(0)

  await advanceToAssembled(page)
  await advanceToRelease(page)
  await waitForGameplayPlaying(page)

  // autoplay 就是观看局：有回放面板；速率 1.00x；谱面时间按墙钟走（正常速率演出）。
  await expect(page.getByTestId('watch-overlay')).toHaveCount(1)
  await expect(page.getByTestId('watch-rate-text')).toHaveText('1.00x')
  const t0 = await trackTimeMs(page)
  const w0 = Date.now()
  await page.waitForTimeout(1000)
  const dTrack = (await trackTimeMs(page)) - t0
  const dWall = Date.now() - w0
  expect(dTrack / dWall, `1 s 墙钟里谱面时间走了 ${dTrack} ms`).toBeGreaterThan(0.9)
  expect(dTrack / dWall).toBeLessThan(1.1)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  expect(await footerMods(page), '离开之后选中的 mod 与进入前一样（AT 没有写进选中状态）').toEqual(['HD', 'AP'])
  expect(await pressedChips(page)).toEqual(['AP', 'HD'])
  expect(errors).toEqual([])
})

test('面板里选 AT：autoplay 局；跑完进结算页——准确率 100%、第一帧即终态、不写成绩、不写最近游玩', async ({ page }) => {
  const errors = collectPageErrors(page)
  await freezeResultsClock(page)
  await open(page, CIRCLES_OSZ(922002))
  await chooseMods(page, ['AT'])
  expect(await footerMods(page)).toEqual(['AT'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay')).toHaveCount(1)

  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'true')

  await waitForResults(page)
  await expect(page.getByTestId('results-mods')).toHaveText('AT')
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  // D296：autoplay 不播入场时间线。时钟冻结在 0：圈的 data-elapsed 直接是终态，分数的不透明度第一帧就是 1。
  await expect(page.getByTestId('results-accuracy-circle')).toHaveAttribute('data-elapsed', 'Infinity')
  expect(await readOpacity(page, 'results-score')).toBe(1)
  await expect(page.getByTestId('results-replay')).toBeVisible()

  // 官方 `ReplayPlayer` 不是 `SubmittingPlayer`：不落成绩、不记最近游玩。
  expect(await idbCount(page, 'osu-web-scores', 'records') ?? 0, 'autoplay 不写成绩').toBe(0)
  expect(await idbCount(page, 'osu-web-library-lastplayed', 'lastplayed') ?? 0, 'autoplay 不写最近游玩').toBe(0)
  expect(errors).toEqual([])
})

test('面板里选 CN：autoplay 局；结算页 mods 是 CN、准确率 100%、不写成绩、不写最近游玩；「回放」重开的仍是 CN 局', async ({ page }) => {
  const errors = collectPageErrors(page)
  await freezeResultsClock(page)
  await open(page, CIRCLES_OSZ(922007))
  await chooseMods(page, ['CN'])
  expect(await footerMods(page)).toEqual(['CN'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay'), 'CN 局是观看局（ReplayPlayer）').toHaveCount(1)
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')

  await waitForResults(page)
  await expect(page.getByTestId('results-mods')).toHaveText('CN')
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  // 官方 `ReplayPlayer` 不是 `SubmittingPlayer`：CN 局与 AT 局一样不落成绩、不记最近游玩（`SongSelect.svelte` 的 `hasAutoplayMod(startMods)`）。
  expect(await idbCount(page, 'osu-web-scores', 'records') ?? 0, 'CN 局不写成绩').toBe(0)
  expect(await idbCount(page, 'osu-web-library-lastplayed', 'lastplayed') ?? 0, 'CN 局不写最近游玩').toBe(0)

  // 结算页「回放」：重开 autoplay 局，mods 原样带回（`lastPlay.mods`），仍是 CN（HUD 锁着隐藏、浮层收起）。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'false')
  await expect(page.getByTestId('hud')).toHaveAttribute('data-hud-visible', 'false')
  expect(errors).toEqual([])
})

test('RX（osu!）：光标停在圆上、玩家一下不按，全部 Great；真人局的结算页在时钟 0 时分数还没出现（对照上一条）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await freezeResultsClock(page)
  await open(page, STACKED_OSZ(922003))
  await chooseMods(page, ['RX'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(300)

  const stage = await stageBox(page)
  const target = createOsuPlayfieldTransform(stage.width, stage.height).toCanvas(256, 192)
  await page.mouse.move(stage.left + target.x - 40, stage.top + target.y - 40)
  await page.mouse.move(stage.left + target.x, stage.top + target.y, { steps: 4 })

  await waitForResults(page)
  await expect(page.getByTestId('results-mods')).toHaveText('RX')
  await expect(page.getByTestId('results-accuracy'), '6 个圆全中、玩家没按过任何键').toHaveText('100.00%')
  expect(await readOpacity(page, 'results-score'), '真人局：时钟冻结在 0 时分数还没出现').toBe(0)
  expect(errors).toEqual([])
})

test('SO：只有一个转盘、玩家不输入，转盘自己转满，准确率 100%', async ({ page }) => {
  const errors = collectPageErrors(page)
  await freezeResultsClock(page)
  await open(page, mapOsz25e({ mode: 0, setId: 922004, objects: ['256,192,2000,12,0,6000,0:0:0:0:'], audioMs: 8000 }))
  await chooseMods(page, ['SO'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)

  await waitForResults(page)
  await expect(page.getByTestId('results-mods')).toHaveText('SO')
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  expect(errors).toEqual([])
})

test('RX（catch）：接盘位置跟着鼠标横坐标，果实在 x=100，鼠标把接盘带到那里才接得住', async ({ page }) => {
  const errors = collectPageErrors(page)
  await freezeResultsClock(page)
  await open(page, mapOsz25e({ mode: 2, setId: 922005, objects: [2500, 3300, 4100, 4900].map((t) => circle(100, 100, t)), audioMs: 7000 }))
  await chooseMods(page, ['RX'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(300)

  const catcherX = async (): Promise<number> => {
    await nextFrames(page, 2)
    return page.evaluate(() => (window as unknown as { __owGameplayRuleset?: () => { catcherX: number } | null }).__owGameplayRuleset?.()?.catcherX ?? Number.NaN)
  }
  // 标定「屏幕 x → 接盘位置」：在舞台中央附近各移一次鼠标，读两次接盘位置，解出线性映射（不读产品常数）。
  const stage = await stageBox(page)
  const y = stage.top + stage.height / 2
  const cx1 = stage.left + stage.width / 2
  const cx2 = cx1 + 60
  await page.mouse.move(cx1, y)
  const x1 = await catcherX()
  await page.mouse.move(cx2, y)
  const x2 = await catcherX()
  expect(x2, '鼠标往右 60 px，接盘位置应当变大').toBeGreaterThan(x1)
  const pxPerUnit = (cx2 - cx1) / (x2 - x1)
  const parkX = cx1 + (100 - x1) * pxPerUnit
  await page.mouse.move(parkX, y, { steps: 4 })
  expect(Math.abs((await catcherX()) - 100), '接盘停在 x=100').toBeLessThan(1)

  await waitForResults(page)
  await expect(page.getByTestId('results-mods')).toHaveText('RX')
  await expect(page.getByTestId('results-accuracy'), '4 个果实全接').toHaveText('100.00%')
  expect(errors).toEqual([])
})

test('AT + HT：OD 10 的转盘 autoplay 吃满 8 个 bonus（游玩屏把 mod 速率交给生成器）', async ({ page }) => {
  const errors = collectPageErrors(page)
  // OD 10、3 秒的转盘：官方 `Spinner.cs:66-77` 给 SpinsRequired = trunc(225 / 60 × 3) = 11、bonus = trunc(430 / 60 × 3) − 11 − 2 = 8。
  await open(page, mapOsz25e({ mode: 0, setId: 922006, objects: ['256,192,2000,12,0,5000,0:0:0:0:'], audioMs: 7000, od: 10 }))
  await chooseMods(page, ['AT', 'HT'])
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)

  // 转盘判完（`result` 不再是 null）之后数 bonus。12 是官方 `HitResult.LargeBonus` 的枚举序号。
  const readBonus = (): Promise<{ total: number; hit: number } | null> =>
    page.evaluate(() => {
      type Spinner = { result: number | null; ticks: { kind: string; result: number | null }[] }
      const sp = (window as unknown as { __owGameplayRuleset?: () => { spinnerStates: Spinner[] } | null }).__owGameplayRuleset?.()?.spinnerStates[0]
      if (!sp || sp.result === null) return null
      const bonus = sp.ticks.filter((t) => t.kind === 'bonus')
      return { total: bonus.length, hit: bonus.filter((t) => t.result === 12).length }
    })
  await expect.poll(readBonus, { timeout: 30_000, intervals: [100] }).not.toBeNull()
  expect(await readBonus(), '官方 `OsuAutoGenerator.cs:361-373` 的帧角度先除以速率，计入量与速率无关，HT 下也吃满').toEqual({ total: 8, hit: 8 })
  expect(errors).toEqual([])
})
